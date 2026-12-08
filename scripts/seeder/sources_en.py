from __future__ import annotations

import re
from typing import Any

import httpx

from seeder.common import (
    SampleRecord,
    download_row_audio_wav,
    iter_hf_rows,
    log,
    strip_basic_punctuation,
    wav_duration_ms,
)
from seeder.sources_zh import (
    harvest_context_asr_generic,
    harvest_multimed,
    harvest_wordvoice_human,
)


def harvest_ami_meetings(ihm_count: int, sdm_count: int, client: httpx.Client) -> list[SampleRecord]:
    log(f"[EN 1/5] Fetching edinburghcstr/ami (ihm={ihm_count}, sdm={sdm_count})...")
    records: list[SampleRecord] = []
    specs = [
        ("ihm", "ami_ihm_nearfield", "meeting_nearfield", "nearfield", ihm_count),
        ("sdm", "ami_sdm_farfield", "meeting_farfield", "farfield", sdm_count),
    ]

    for cfg_name, subslice_id, acoustic_tag, field_phenom, target_n in specs:
        picked = 0
        meeting_counts: dict[str, int] = {}
        for off in (0, 2000, 5000, 8000):
            if picked >= target_n:
                break
            for row in iter_hf_rows(
                client, "edinburghcstr/ami", cfg_name, "test",
                page_size=100, max_rows=200, start_offset=off,
            ):
                if picked >= target_n:
                    break
                text = str(row.get("text") or "").strip()
                if len(text.split()) < 5:
                    continue
                meeting_id = str(row.get("meeting_id") or "ami")
                if meeting_counts.get(meeting_id, 0) >= 4:
                    continue
                wav_bytes = download_row_audio_wav(client, row["audio"])
                dur_ms = wav_duration_ms(wav_bytes)
                if dur_ms < 2500 or dur_ms > 35000:
                    continue

                meeting_counts[meeting_id] = meeting_counts.get(meeting_id, 0) + 1
                spk = str(row.get("speaker_id") or f"spk_{picked}")
                picked += 1
                records.append(
                    SampleRecord(
                        sample_id=f"en_ami_{cfg_name}_{picked:03d}",
                        tier="tier2_stress" if cfg_name == "sdm" else "tier1_golden",
                        slice_id="en_meeting_ihm_sdm",
                        subslice_id=subslice_id,
                        wav_bytes=wav_bytes,
                        language="en",
                        ref_formatted=text,
                        ref_spoken=strip_basic_punctuation(text).lower(),
                        domain=f"meeting_{meeting_id}",
                        acoustic=acoustic_tag,
                        phenomena=["meeting_spontaneous", "spoken_only_gt", field_phenom],
                        speaker_id=f"ami_{spk}",
                        source_dataset=f"edinburghcstr/ami:{cfg_name}",
                    )
                )

        if picked != target_n:
            raise RuntimeError(f"Expected {target_n} AMI {cfg_name} samples, got {picked}")
        log(f"  -> Collected {picked}/{target_n} AMI {cfg_name} meeting samples.")

    return records


def harvest_edacc_accents(target_count: int, client: httpx.Client) -> list[SampleRecord]:
    log(f"[EN 2/5] Fetching edinburghcstr/edacc global English accents (target={target_count})...")
    records: list[SampleRecord] = []
    accent_counts: dict[str, int] = {}

    for off in range(0, 9000, 600):
        if len(records) >= target_count:
            break
        for row in iter_hf_rows(
            client, "edinburghcstr/edacc", "default", "test",
            page_size=100, max_rows=100, start_offset=off,
        ):
            if len(records) >= target_count:
                break
            text = str(row.get("text") or "").strip()
            if len(text.split()) < 5:
                continue
            accent = str(row.get("accent") or "Unknown").strip()
            if accent_counts.get(accent, 0) >= 4:
                continue
            wav_bytes = download_row_audio_wav(client, row["audio"])
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 2500 or dur_ms > 35000:
                continue

            accent_counts[accent] = accent_counts.get(accent, 0) + 1
            accent_slug = re.sub(r"[^a-z0-9]+", "_", accent.lower()).strip("_") or "accent"
            idx = len(records) + 1
            spk = str(row.get("speaker") or f"edacc_{idx}")
            records.append(
                SampleRecord(
                    sample_id=f"en_edacc_{idx:03d}",
                    tier="tier1_golden",
                    slice_id="en_global_accents",
                    subslice_id=f"edacc_{accent_slug[:28]}",
                    wav_bytes=wav_bytes,
                    language="en",
                    ref_formatted=text,
                    ref_spoken=strip_basic_punctuation(text).lower(),
                    domain="global_accents",
                    acoustic="conversational_accented",
                    phenomena=["global_accent", "spontaneous_dialogue", "spoken_only_gt"],
                    speaker_id=f"edacc_{spk}",
                    source_dataset=f"edinburghcstr/edacc:{accent}",
                )
            )

    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} EdAcc accent samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} EdAcc samples across {len(accent_counts)} accents.")
    return records


def harvest_meanwhile_monologues(target_count: int, client: httpx.Client) -> list[SampleRecord]:
    log(f"[EN 5B/5] Fetching distil-whisper/meanwhile monologues (target={target_count})...")
    records: list[SampleRecord] = []

    for row in iter_hf_rows(client, "distil-whisper/meanwhile", "default", "test", page_size=32, max_rows=64):
        if len(records) >= target_count:
            break
        text = str(row.get("text") or "").strip()
        if len(text.split()) < 10:
            continue
        wav_bytes = download_row_audio_wav(client, row["audio"])
        dur_ms = wav_duration_ms(wav_bytes)
        if dur_ms < 8000 or dur_ms > 120000:
            continue

        idx = len(records) + 1
        records.append(
            SampleRecord(
                sample_id=f"en_meanwhile_{idx:03d}",
                tier="tier2_stress" if dur_ms > 30000 else "tier1_golden",
                slice_id="en_word_aligned_monologue",
                subslice_id="meanwhile_monologue",
                wav_bytes=wav_bytes,
                language="en",
                ref_formatted=text,
                ref_spoken=strip_basic_punctuation(text).lower(),
                domain="late_night_monologue",
                acoustic="live_stage_audience",
                phenomena=["audience_laughter", "longform_monologue", "spoken_only_gt"],
                speaker_id=f"meanwhile_host_{idx:03d}",
                source_dataset="distil-whisper/meanwhile",
            )
        )

    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} Meanwhile samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} Meanwhile live monologue samples.")
    return records


def build_en_realworld_120(client: httpx.Client) -> list[SampleRecord]:
    records: list[SampleRecord] = []
    records.extend(harvest_ami_meetings(15, 15, client))
    records.extend(harvest_edacc_accents(30, client))
    records.extend(
        harvest_context_asr_generic(
            subset="Speech",
            lang_name="English",
            target_count=20,
            client=client,
            slice_id="en_entity_hotwords",
            subslice_id="contextasr_speech_en",
            sample_prefix="en_ctx_ent",
            min_dur_ms=3000,
            max_dur_ms=95000,
            tier="tier1_golden",
        )
    )
    records.extend(
        harvest_multimed(
            lang_cfg="English",
            iso_lang="en",
            target_count=20,
            client=client,
            slice_id="en_medical",
            subslice_id="multimed_en",
            sample_prefix="en_multimed",
        )
    )
    records.extend(
        harvest_wordvoice_human(
            lang="en",
            target_count=10,
            client=client,
            slice_id="en_word_aligned_monologue",
            subslice_id="wordvoice_5a_en",
            sample_prefix="en_wv5a",
            tier="tier1_golden",
        )
    )
    records.extend(harvest_meanwhile_monologues(10, client))
    return records
