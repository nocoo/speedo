from __future__ import annotations

import httpx

from seeder.common import (
    SampleRecord,
    concatenate_pcm_wavs,
    download_row_audio_wav,
    iter_hf_rows,
    log,
    mix_audio_with_noise_snr,
    strip_basic_punctuation,
    trim_wav_bytes,
    wav_duration_ms,
)
from seeder.sources_baseline import harvest_60s_earnings22_clips
from seeder.sources_zh import harvest_context_asr_generic, harvest_wordvoice_human


def harvest_minds14_telephony(client: httpx.Client) -> list[SampleRecord]:
    log("[Acoustic 1/4] Fetching PolyAI/minds14 8kHz call-center telephony...")
    specs = [
        ("zh-CN", "zh", 12),
        ("en-US", "en", 4),
        ("en-GB", "en", 4),
        ("en-AU", "en", 4),
    ]
    records: list[SampleRecord] = []

    for cfg_name, iso_lang, target_n in specs:
        picked = 0
        for row in iter_hf_rows(client, "PolyAI/minds14", cfg_name, "train", page_size=40, max_rows=120):
            if picked >= target_n:
                break
            txt = str(row.get("transcription") or "").strip()
            if len(txt) < 4:
                continue
            wav_bytes = download_row_audio_wav(client, row["audio"], telephony_8k=True)
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 1200 or dur_ms > 30000:
                continue

            picked += 1
            cfg_slug = cfg_name.lower().replace("-", "_")
            records.append(
                SampleRecord(
                    sample_id=f"tel8k_{cfg_slug}_{picked:02d}",
                    tier="tier1_golden",
                    slice_id="telephony_8khz",
                    subslice_id=f"minds14_{cfg_slug}",
                    wav_bytes=wav_bytes,
                    language=iso_lang,
                    ref_formatted=txt,
                    ref_spoken=strip_basic_punctuation(txt).lower(),
                    domain="banking_call_center",
                    acoustic="telephony_8khz",
                    phenomena=["narrowband_8k", "call_center", "spoken_only_gt"],
                    speaker_id=f"minds14_{cfg_slug}_{picked:03d}",
                    source_dataset=f"PolyAI/minds14:{cfg_name}",
                )
            )
        if picked != target_n:
            raise RuntimeError(f"Expected {target_n} MINDS-14 {cfg_name} samples, got {picked}")

    log(f"  -> Collected {len(records)}/24 narrowband 8kHz telephony samples.")
    return records


def harvest_musan_nonspeech_and_pool(
    native_count: int, over30s_count: int, client: httpx.Client
) -> tuple[list[SampleRecord], list[bytes]]:
    log(
        f"[Acoustic 2/4] Fetching FluidInference/musan real non-speech clips "
        f"(native={native_count}, over30s={over30s_count})..."
    )
    raw_clips: list[tuple[bytes, str]] = []
    for off in (0, 200, 450):
        if len(raw_clips) >= 34:
            break
        for row in iter_hf_rows(
            client, "FluidInference/musan", "default", "train",
            page_size=40, max_rows=80, start_offset=off,
        ):
            if len(raw_clips) >= 34:
                break
            wav_bytes = download_row_audio_wav(client, row["audio"])
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 3000:
                continue
            label_tag = "sound_bible" if str(row.get("label")) == "1" else "free_sound"
            raw_clips.append((wav_bytes, label_tag))

    if len(raw_clips) < native_count + 10:
        raise RuntimeError(f"Insufficient MUSAN clips collected: {len(raw_clips)}")

    records: list[SampleRecord] = []
    for i in range(native_count):
        wb_raw, label_tag = raw_clips[i]
        wb = trim_wav_bytes(wb_raw, 22000)
        records.append(
            SampleRecord(
                sample_id=f"musan_native_{i + 1:02d}",
                tier="tier2_stress",
                slice_id="real_nonspeech_redline",
                subslice_id="musan_native",
                wav_bytes=wb,
                language="none",
                ref_formatted="",
                ref_spoken="",
                is_non_speech_fixture=True,
                domain="adversarial_real_noise",
                acoustic=f"musan_{label_tag}",
                phenomena=["hallucination_guard", "real_env_noise"],
                speaker_id="__fixture__",
                source_dataset=f"FluidInference/musan:{label_tag}",
            )
        )

    cursor = native_count
    for j in range(over30s_count):
        parts: list[bytes] = []
        acc_ms = 0
        while acc_ms < 34000:
            wb_part, _ = raw_clips[cursor % len(raw_clips)]
            parts.append(wb_part)
            acc_ms += wav_duration_ms(wb_part)
            cursor += 1
        stitched = trim_wav_bytes(concatenate_pcm_wavs(parts, pause_ms=0), 38000)
        records.append(
            SampleRecord(
                sample_id=f"musan_over30s_{j + 1:02d}",
                tier="tier2_stress",
                slice_id="real_nonspeech_redline",
                subslice_id="musan_over30s",
                wav_bytes=stitched,
                language="none",
                ref_formatted="",
                ref_spoken="",
                is_non_speech_fixture=True,
                domain="adversarial_real_noise",
                acoustic="musan_over30s_stitched",
                phenomena=["hallucination_guard", "real_env_noise", "over_30s"],
                speaker_id="__fixture__",
                source_dataset="FluidInference/musan:stitched_over30s",
            )
        )

    noise_pool = [wb for wb, _ in raw_clips[-12:]]
    log(f"  -> Built {len(records)} real MUSAN non-speech redline fixtures + {len(noise_pool)} SNR noise beds.")
    return records, noise_pool


def build_snr_noise_ladder(noise_pool: list[bytes], client: httpx.Client) -> list[SampleRecord]:
    log("[Acoustic 3/4] Building 24-sample Clean / SNR 10dB / SNR 0dB aligned ladder...")
    zh_clean = harvest_wordvoice_human(
        lang="zh",
        target_count=4,
        client=client,
        slice_id="snr_noise_ladder",
        subslice_id="snr_clean",
        sample_prefix="snr_base_zh",
    )
    en_clean = harvest_wordvoice_human(
        lang="en",
        target_count=4,
        client=client,
        slice_id="snr_noise_ladder",
        subslice_id="snr_clean",
        sample_prefix="snr_base_en",
    )
    base_items = zh_clean + en_clean
    records: list[SampleRecord] = []

    for idx, base in enumerate(base_items):
        noise_wav = noise_pool[idx % len(noise_pool)]
        base_id = f"snr_{idx + 1:02d}_{base.language}"
        variants: list[tuple[str, float | None, str, str, str]] = [
            ("clean", None, "tier1_golden", "snr_clean", "clean_baseline"),
            ("10db", 10.0, "tier2_stress", "snr_10db", "noisy_snr_10db"),
            ("0db", 0.0, "tier2_stress", "snr_0db", "noisy_snr_0db"),
        ]
        for suffix, snr_db, tier, subslice_id, acoustic_tag in variants:
            wav_bytes = (
                base.wav_bytes
                if snr_db is None
                else mix_audio_with_noise_snr(base.wav_bytes, noise_wav, snr_db)
            )
            records.append(
                SampleRecord(
                    sample_id=f"{base_id}_{suffix}",
                    tier=tier,
                    slice_id="snr_noise_ladder",
                    subslice_id=subslice_id,
                    wav_bytes=wav_bytes,
                    language=base.language,
                    ref_formatted=base.ref_formatted,
                    ref_spoken=base.ref_spoken,
                    word_alignments=base.word_alignments,
                    speech_onset_ms=base.speech_onset_ms,
                    speech_offset_ms=base.speech_offset_ms,
                    domain="snr_ablation",
                    acoustic=acoustic_tag,
                    phenomena=["snr_ladder", "mfa_word_timestamps", f"snr_{suffix}"],
                    speaker_id=base.speaker_id,
                    source_dataset=f"{base.source_dataset}+MUSAN({suffix})",
                )
            )

    log(f"  -> Built {len(records)}/24 SNR ladder samples.")
    return records


def harvest_longform_stress(client: httpx.Client) -> list[SampleRecord]:
    log("[Acoustic 4/4] Building 12-sample 60s-180s bilingual longform stress set...")
    records: list[SampleRecord] = []
    records.extend(
        harvest_60s_earnings22_clips(
            target_count=6,
            client=client,
            start_offset=120,
            target_acc_ms=68000,
            slice_id="longform_stress",
            subslice_id="earnings22_75s",
            tier="tier2_stress",
            sample_prefix="long_e22_en",
        )
    )
    records.extend(
        harvest_context_asr_generic(
            subset="Dialogue",
            lang_name="Mandarin",
            target_count=6,
            client=client,
            slice_id="longform_stress",
            subslice_id="contextasr_dialogue_zh_long",
            sample_prefix="long_ctx_zh",
            min_dur_ms=60000,
            max_dur_ms=180000,
            skip_count=20,
            tier="tier2_stress",
            extra_phenomena=["continuous_longform_dialogue"],
        )
    )
    return records


def build_acoustic_redline_80(client: httpx.Client) -> list[SampleRecord]:
    records: list[SampleRecord] = []
    records.extend(harvest_minds14_telephony(client))
    musan_redlines, noise_pool = harvest_musan_nonspeech_and_pool(14, 6, client)
    records.extend(musan_redlines)
    records.extend(build_snr_noise_ladder(noise_pool, client))
    records.extend(harvest_longform_stress(client))
    return records
