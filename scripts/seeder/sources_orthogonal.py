from __future__ import annotations

import json
import re
from typing import Any

import httpx
import numpy as np

from seeder.common import (
    TARGET_SR,
    SampleRecord,
    concatenate_pcm_wavs,
    download_row_audio_wav,
    iter_hf_rows,
    log,
    pcm16_to_canonical_wav,
    strip_basic_punctuation,
    wav_duration_ms,
)


def _make_room_tone_wav(duration_sec: float, seed: int, amplitude: float = 0.0008) -> bytes:
    """Generate low-level -62 dBFS room-tone silence WAV so VAD/ASR pipelines cannot short-circuit on pure zeros."""
    rng = np.random.default_rng(seed)
    n_samples = int(TARGET_SR * duration_sec)
    noise = rng.normal(0.0, amplitude, size=n_samples)
    pcm = np.clip(noise * 32767.0, -32768, 32767).astype(np.int16).tobytes()
    return pcm16_to_canonical_wav(pcm)


def _parse_perle_hard_tokens(raw: Any) -> list[str]:
    if not raw or not isinstance(raw, str):
        return []
    try:
        items = json.loads(raw)
        if isinstance(items, list):
            out = []
            for item in items:
                tok = str(item.get("token") or "").strip() if isinstance(item, dict) else ""
                if tok and tok not in out:
                    out.append(tok)
            return out[:8]
    except Exception:
        return []
    return []


def harvest_reazonspeech_ja(target_count: int, client: httpx.Client, start_offset: int = 0) -> list[SampleRecord]:
    log(f"[Global 1/5] Fetching japanese-asr/ja_asr.reazonspeech_test (target={target_count})...")
    records: list[SampleRecord] = []
    for off in range(start_offset, start_offset + 2500, 150):
        if len(records) >= target_count:
            break
        for row in iter_hf_rows(
            client, "japanese-asr/ja_asr.reazonspeech_test", "default", "test",
            page_size=50, max_rows=100, start_offset=off,
        ):
            if len(records) >= target_count:
                break
            txt = str(row.get("transcription") or row.get("text") or "").strip()
            if len(txt) < 12 or len(txt) > 120:
                continue
            wav_bytes = download_row_audio_wav(client, row["audio"])
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 2500 or dur_ms > 25000:
                continue
            idx = len(records) + 1
            records.append(
                SampleRecord(
                    sample_id=f"ja_reazon_{idx:03d}",
                    tier="tier1_golden",
                    slice_id="ja_reazonspeech_tv",
                    subslice_id="reazonspeech_broadcast",
                    wav_bytes=wav_bytes,
                    language="ja",
                    ref_formatted=txt,
                    ref_spoken=strip_basic_punctuation(txt),
                    domain="tv_broadcast_spontaneous",
                    acoustic="broadcast_real",
                    phenomena=["spontaneous_ja", "broadcast_audio", "formatted_punctuation"],
                    speaker_id=f"reazon_{off}_{idx:03d}",
                    source_dataset="japanese-asr/ja_asr.reazonspeech_test",
                )
            )
    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} ReazonSpeech JA samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} Japanese TV broadcast samples.")
    return records


def harvest_zeroth_korean(target_count: int, client: httpx.Client, start_offset: int = 0) -> list[SampleRecord]:
    log(f"[Global 2/5] Fetching kresnik/zeroth_korean test (target={target_count})...")
    records: list[SampleRecord] = []
    spk_counts: dict[str, int] = {}
    for row in iter_hf_rows(
        client, "kresnik/zeroth_korean", "default", "test",
        page_size=50, max_rows=450, start_offset=start_offset,
    ):
        if len(records) >= target_count:
            break
        txt = str(row.get("text") or "").strip()
        if len(txt) < 12:
            continue
        spk = str(row.get("speaker_id") or "ko_spk")
        if spk_counts.get(spk, 0) >= 3:
            continue
        wav_bytes = download_row_audio_wav(client, row["audio"])
        dur_ms = wav_duration_ms(wav_bytes)
        if dur_ms < 3000 or dur_ms > 25000:
            continue
        spk_counts[spk] = spk_counts.get(spk, 0) + 1
        idx = len(records) + 1
        records.append(
            SampleRecord(
                sample_id=f"ko_zeroth_{idx:03d}",
                tier="tier1_golden",
                slice_id="ko_zeroth_real",
                subslice_id="zeroth_korean_test",
                wav_bytes=wav_bytes,
                language="ko",
                ref_formatted=txt,
                ref_spoken=strip_basic_punctuation(txt),
                domain="korean_general_speech",
                acoustic="clean_nearfield",
                phenomena=["korean_hangul", "multi_speaker"],
                speaker_id=f"zeroth_{spk}",
                source_dataset="kresnik/zeroth_korean:test",
            )
        )
    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} Zeroth-Korean samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} Korean samples across {len(spk_counts)} speakers.")
    return records


def harvest_perle_codeswitch(target_count: int, client: httpx.Client) -> list[SampleRecord]:
    log(f"[Global 3/5] Fetching Perle-ai/ASR_Code_Switch multilingual CS (target={target_count})...")
    records: list[SampleRecord] = []
    pair_counts: dict[str, int] = {}
    max_per_pair = max(6, (target_count + 3) // 4)

    for off in range(0, 1200, 100):
        if len(records) >= target_count:
            break
        for row in iter_hf_rows(
            client, "Perle-ai/ASR_Code_Switch", "default", "train",
            page_size=50, max_rows=100, start_offset=off,
        ):
            if len(records) >= target_count:
                break
            txt = str(row.get("transcript") or "").strip()
            if len(txt.split()) < 6:
                continue
            pair = str(row.get("language_pair") or "Unknown").strip()
            if pair_counts.get(pair, 0) >= max_per_pair:
                continue
            wav_bytes = download_row_audio_wav(client, row["audio"])
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 2500 or dur_ms > 30000:
                continue

            pair_counts[pair] = pair_counts.get(pair, 0) + 1
            pair_slug = re.sub(r"[^a-z0-9]+", "_", pair.lower()).strip("_") or "cs"
            iso_list = row.get("iso_codes") or []
            lang_tag = "-".join(str(x).lower() for x in iso_list[:2]) if isinstance(iso_list, list) and iso_list else "multi-cs"
            entities = _parse_perle_hard_tokens(row.get("gpt_hard_tokens"))
            idx = len(records) + 1
            records.append(
                SampleRecord(
                    sample_id=f"cs_perle_{idx:03d}",
                    tier="tier2_stress",
                    slice_id="multi_codeswitch_perle",
                    subslice_id=f"perle_{pair_slug[:28]}",
                    wav_bytes=wav_bytes,
                    language=lang_tag,
                    ref_formatted=txt,
                    ref_spoken=strip_basic_punctuation(txt).lower(),
                    entities=entities,
                    domain="multilingual_codeswitch",
                    acoustic="spontaneous_real",
                    phenomena=["intra_sentential_cs", "morphological_blending", "hard_tokens"],
                    speaker_id=f"perle_{pair_slug}_{idx:03d}",
                    source_dataset=f"Perle-ai/ASR_Code_Switch:{pair}",
                )
            )
    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} Perle Code-Switch samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} code-switching samples across {dict(pair_counts)}.")
    return records


def harvest_mls_eu(per_lang: int, client: httpx.Client) -> list[SampleRecord]:
    log(f"[Global 4/5] Fetching facebook/multilingual_librispeech EU languages (per_lang={per_lang})...")
    specs = [
        ("german", "de"),
        ("french", "fr"),
        ("spanish", "es"),
        ("italian", "it"),
    ]
    records: list[SampleRecord] = []
    for cfg, iso in specs:
        picked = 0
        spk_counts: dict[str, int] = {}
        for row in iter_hf_rows(
            client, "facebook/multilingual_librispeech", cfg, "test",
            page_size=40, max_rows=160, start_offset=0,
        ):
            if picked >= per_lang:
                break
            txt = str(row.get("transcript") or "").strip()
            if len(txt.split()) < 8:
                continue
            spk = str(row.get("speaker_id") or f"mls_{iso}_{picked}")
            if spk_counts.get(spk, 0) >= 2:
                continue
            wav_bytes = download_row_audio_wav(client, row["audio"])
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 5000 or dur_ms > 22000:
                continue
            spk_counts[spk] = spk_counts.get(spk, 0) + 1
            picked += 1
            records.append(
                SampleRecord(
                    sample_id=f"eu_mls_{iso}_{picked:02d}",
                    tier="tier1_golden",
                    slice_id="eu_mls_real",
                    subslice_id=f"mls_{iso}",
                    wav_bytes=wav_bytes,
                    language=iso,
                    ref_formatted=txt,
                    ref_spoken=strip_basic_punctuation(txt).lower(),
                    domain="eu_audiobook_speech",
                    acoustic="clean_nearfield",
                    phenomena=["eu_multilingual", "spoken_only_gt"],
                    speaker_id=f"mls_{iso}_{spk}",
                    source_dataset=f"facebook/multilingual_librispeech:{cfg}",
                )
            )
        if picked != per_lang:
            raise RuntimeError(f"Expected {per_lang} MLS {cfg} samples, got {picked}")
    log(f"  -> Collected {len(records)}/{per_lang * len(specs)} MLS European speech samples.")
    return records


def harvest_minds14_global_telephony(per_lang: int, client: httpx.Client) -> list[SampleRecord]:
    log(f"[Global 5/5] Fetching PolyAI/minds14 non-EN/ZH 8kHz telephony (per_lang={per_lang})...")
    specs = [
        ("de-DE", "de"),
        ("fr-FR", "fr"),
        ("es-ES", "es"),
        ("ko-KR", "ko"),
    ]
    records: list[SampleRecord] = []
    for cfg, iso in specs:
        picked = 0
        for row in iter_hf_rows(client, "PolyAI/minds14", cfg, "train", page_size=40, max_rows=120):
            if picked >= per_lang:
                break
            txt = str(row.get("transcription") or "").strip()
            if len(txt) < 6:
                continue
            wav_bytes = download_row_audio_wav(client, row["audio"], telephony_8k=True)
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 1500 or dur_ms > 25000:
                continue
            picked += 1
            cfg_slug = cfg.lower().replace("-", "_")
            records.append(
                SampleRecord(
                    sample_id=f"tel8k_global_{iso}_{picked:02d}",
                    tier="tier2_stress",
                    slice_id="eu_ko_telephony_8khz",
                    subslice_id=f"minds14_{cfg_slug}",
                    wav_bytes=wav_bytes,
                    language=iso,
                    ref_formatted=txt,
                    ref_spoken=strip_basic_punctuation(txt).lower(),
                    domain="banking_call_center",
                    acoustic="telephony_8khz",
                    phenomena=["narrowband_8k", "call_center", "non_en_telephony"],
                    speaker_id=f"minds14_{cfg_slug}_{picked:03d}",
                    source_dataset=f"PolyAI/minds14:{cfg}",
                )
            )
        if picked != per_lang:
            raise RuntimeError(f"Expected {per_lang} MINDS-14 {cfg} samples, got {picked}")
    log(f"  -> Collected {len(records)}/{per_lang * len(specs)} non-EN/ZH telephony samples.")
    return records


def build_global_open_120(client: httpx.Client) -> list[SampleRecord]:
    """120-sample open multilingual, code-switching, and non-EN telephony suite."""
    records: list[SampleRecord] = []
    records.extend(harvest_reazonspeech_ja(25, client))
    records.extend(harvest_zeroth_korean(25, client))
    records.extend(harvest_perle_codeswitch(30, client))
    records.extend(harvest_mls_eu(5, client))
    records.extend(harvest_minds14_global_telephony(5, client))
    return records


def harvest_earnings22_turns(target_count: int, client: httpx.Client, start_offset: int = 1200) -> list[SampleRecord]:
    log(f"[HalEarn 1/3] Fetching distil-whisper/earnings22 finance turns (target={target_count})...")
    records: list[SampleRecord] = []
    file_counts: dict[str, int] = {}

    for off in range(start_offset, start_offset + 12000, 800):
        if len(records) >= target_count:
            break
        for row in iter_hf_rows(
            client, "distil-whisper/earnings22", "chunked", "test",
            page_size=50, max_rows=100, start_offset=off,
        ):
            if len(records) >= target_count:
                break
            txt = str(row.get("transcription") or row.get("text") or "").strip()
            if len(txt.split()) < 10:
                continue
            fid = str(row.get("file_id") or "earn")
            if file_counts.get(fid, 0) >= 2:
                continue
            wav_bytes = download_row_audio_wav(client, row["audio"])
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 4000 or dur_ms > 28000:
                continue

            file_counts[fid] = file_counts.get(fid, 0) + 1
            idx = len(records) + 1
            records.append(
                SampleRecord(
                    sample_id=f"earn22_turn_{idx:03d}",
                    tier="tier1_golden",
                    slice_id="earnings22_finance_turns",
                    subslice_id="earnings22_call",
                    wav_bytes=wav_bytes,
                    language="en",
                    ref_formatted=txt,
                    ref_spoken=strip_basic_punctuation(txt).lower(),
                    domain="financial_earnings_call",
                    acoustic="teleconference",
                    phenomena=["finance_terminology", "global_corporate_accent", "disfluency"],
                    speaker_id=f"earn22_{fid}",
                    source_dataset=f"distil-whisper/earnings22:{fid}",
                )
            )
    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} Earnings-22 samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} Earnings-22 turns across {len(file_counts)} calls.")
    return records


def harvest_aishell1_clean_zh(target_count: int, client: httpx.Client, start_offset: int = 0) -> list[SampleRecord]:
    log(f"[HalEarn 2/3] Fetching TwinkStart/AISHELL-1 clean ZH anchor (target={target_count})...")
    records: list[SampleRecord] = []
    spk_counts: dict[str, int] = {}

    end_off = min(7100, start_offset + 3800)
    for off in range(start_offset, end_off, 250):
        if len(records) >= target_count:
            break
        for row in iter_hf_rows(
            client, "TwinkStart/AISHELL-1", "default", "test",
            page_size=50, max_rows=100, start_offset=off,
        ):
            if len(records) >= target_count:
                break
            raw_txt = str(row.get("text") or "").strip()
            txt = re.sub(r"\s+", "", raw_txt)
            if len(txt) < 8:
                continue
            name = str(row.get("name") or f"aishell_{len(records)}")
            spk = name[:11] if len(name) >= 11 else name
            if spk_counts.get(spk, 0) >= 3:
                continue
            wav_bytes = download_row_audio_wav(client, row["audio"])
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 2500 or dur_ms > 18000:
                continue

            spk_counts[spk] = spk_counts.get(spk, 0) + 1
            idx = len(records) + 1
            records.append(
                SampleRecord(
                    sample_id=f"zh_aishell1_{idx:03d}",
                    tier="tier1_golden",
                    slice_id="zh_aishell1_clean_anchor",
                    subslice_id="aishell1_test",
                    wav_bytes=wav_bytes,
                    language="zh",
                    ref_formatted=txt,
                    ref_spoken=strip_basic_punctuation(txt),
                    domain="mandarin_clean_anchor",
                    acoustic="clean_nearfield",
                    phenomena=["clean_reference_anchor", "multi_speaker"],
                    speaker_id=f"aishell1_{spk}",
                    source_dataset="TwinkStart/AISHELL-1:test",
                )
            )
    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} AISHELL-1 samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} AISHELL-1 clean ZH anchor samples.")
    return records


def build_speech_silence_hallucination_30(client: httpx.Client) -> list[SampleRecord]:
    """
    Build 30 speech+long-silence interleaved hallucination triggers (10 leading 8s silence,
    10 trailing 10s silence, 10 mid-utterance 8s silence gap) across EN/ZH/JA/KO using
    real speech clips disjoint from other slices.
    """
    log("[HalEarn 3/3] Building 30 speech+silence hallucination induction samples...")
    # Pull disjoint real speech pools (40 clips total: 10 EN, 10 ZH, 10 JA, 10 KO)
    pools: list[tuple[str, str, str, bytes]] = []  # (lang, ref_fmt, src, wav)

    for rec in harvest_earnings22_turns(10, client, start_offset=20000):
        pools.append(("en", rec.ref_formatted, rec.source_dataset, rec.wav_bytes))
    for rec in harvest_aishell1_clean_zh(10, client, start_offset=4000):
        pools.append(("zh", rec.ref_formatted, rec.source_dataset, rec.wav_bytes))
    for rec in harvest_reazonspeech_ja(10, client, start_offset=3000):
        pools.append(("ja", rec.ref_formatted, rec.source_dataset, rec.wav_bytes))
    for rec in harvest_zeroth_korean(10, client, start_offset=260):
        pools.append(("ko", rec.ref_formatted, rec.source_dataset, rec.wav_bytes))

    # Interleave languages so every subslice covers EN/ZH/JA/KO
    interleaved: list[tuple[str, str, str, bytes]] = []
    for i in range(10):
        for lang_idx in range(4):
            interleaved.append(pools[lang_idx * 10 + i])

    records: list[SampleRecord] = []

    # 10 leading silence (8s room-tone + real speech)
    for i in range(10):
        lang, ref_fmt, src, speech_wav = interleaved[i]
        lead_wav = _make_room_tone_wav(8.0, seed=1000 + i)
        merged = concatenate_pcm_wavs([lead_wav, speech_wav], pause_ms=0)
        speech_ms = wav_duration_ms(speech_wav)
        records.append(
            SampleRecord(
                sample_id=f"hal_lead8s_{lang}_{i + 1:02d}",
                tier="tier2_stress",
                slice_id="speech_silence_hallucination",
                subslice_id="leading_silence_8s",
                wav_bytes=merged,
                language=lang,
                ref_formatted=ref_fmt,
                ref_spoken=strip_basic_punctuation(ref_fmt).lower() if lang == "en" else strip_basic_punctuation(ref_fmt),
                speech_onset_ms=8000,
                speech_offset_ms=8000 + speech_ms,
                domain="hallucination_stress",
                acoustic="speech_plus_long_silence",
                phenomena=["hallucination_guard", "leading_silence_8s", "endpoint_robustness"],
                speaker_id=f"hal_lead_{i + 1:02d}",
                source_dataset=f"speech_silence:leading_8s+{src}",
            )
        )

    # 10 trailing silence (real speech + 10s room-tone)
    for i in range(10):
        lang, ref_fmt, src, speech_wav = interleaved[10 + i]
        trail_wav = _make_room_tone_wav(10.0, seed=2000 + i)
        merged = concatenate_pcm_wavs([speech_wav, trail_wav], pause_ms=0)
        speech_ms = wav_duration_ms(speech_wav)
        records.append(
            SampleRecord(
                sample_id=f"hal_trail10s_{lang}_{i + 1:02d}",
                tier="tier2_stress",
                slice_id="speech_silence_hallucination",
                subslice_id="trailing_silence_10s",
                wav_bytes=merged,
                language=lang,
                ref_formatted=ref_fmt,
                ref_spoken=strip_basic_punctuation(ref_fmt).lower() if lang == "en" else strip_basic_punctuation(ref_fmt),
                speech_onset_ms=0,
                speech_offset_ms=speech_ms,
                domain="hallucination_stress",
                acoustic="speech_plus_long_silence",
                phenomena=["hallucination_guard", "trailing_silence_10s", "tail_loop_trap"],
                speaker_id=f"hal_trail_{i + 1:02d}",
                source_dataset=f"speech_silence:trailing_10s+{src}",
            )
        )

    # 10 mid-utterance silence gap (same-language speech A + 8s room-tone + speech B)
    by_lang: dict[str, list[tuple[str, str, bytes]]] = {"en": [], "zh": [], "ja": [], "ko": []}
    for lang, ref_fmt, src, wav in interleaved[20:40]:
        by_lang[lang].append((ref_fmt, src, wav))

    mid_pairs: list[tuple[str, tuple[str, str, bytes], tuple[str, str, bytes]]] = []
    for lang in ("en", "zh", "ja", "ko"):
        items = by_lang[lang]
        for k in range(0, len(items) - 1, 2):
            mid_pairs.append((lang, items[k], items[k + 1]))

    for i, (lang, (ref_a, src_a, wav_a), (ref_b, src_b, wav_b)) in enumerate(mid_pairs[:10]):
        gap_wav = _make_room_tone_wav(8.0, seed=3000 + i)
        merged = concatenate_pcm_wavs([wav_a, gap_wav, wav_b], pause_ms=0)
        sep = " " if lang in ("en", "ko") else ""
        ref_merged = f"{ref_a}{sep}{ref_b}".strip()
        total_ms = wav_duration_ms(merged)
        records.append(
            SampleRecord(
                sample_id=f"hal_mid8s_{lang}_{i + 1:02d}",
                tier="tier2_stress",
                slice_id="speech_silence_hallucination",
                subslice_id="mid_gap_silence_8s",
                wav_bytes=merged,
                language=lang,
                ref_formatted=ref_merged,
                ref_spoken=strip_basic_punctuation(ref_merged).lower() if lang == "en" else strip_basic_punctuation(ref_merged),
                speech_onset_ms=0,
                speech_offset_ms=total_ms,
                domain="hallucination_stress",
                acoustic="speech_plus_long_silence",
                phenomena=["hallucination_guard", "mid_silence_gap_8s", "premature_endpoint_trap"],
                speaker_id=f"hal_mid_{i + 1:02d}",
                source_dataset=f"speech_silence:mid_8s+{src_a}+{src_b}",
            )
        )

    log(f"  -> Built {len(records)}/30 speech+silence hallucination induction samples.")
    return records


def build_hallucination_earnings_80(client: httpx.Client) -> list[SampleRecord]:
    """80-sample finance teleconference, speech+silence hallucination, and clean ZH anchor suite."""
    records: list[SampleRecord] = []
    records.extend(harvest_earnings22_turns(30, client))
    records.extend(harvest_aishell1_clean_zh(20, client))
    records.extend(build_speech_silence_hallucination_30(client))
    return records
