from __future__ import annotations

import hashlib
import json
import wave
from pathlib import Path
from typing import Any

import numpy as np

from seeder.common import SampleRecord, WordUnit, log


def analyze_wav_acoustics(wav_bytes: bytes) -> tuple[str, list[str]]:
    """Compute lightweight acoustic profile (SNR estimate, speech ratio, duration bucket) from 16kHz PCM16 WAV."""
    import io

    with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
        sr = wf.getframerate()
        nframes = wf.getnframes()
        raw = wf.readframes(nframes)

    samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    dur_s = len(samples) / max(1, sr)

    frame_len = max(1, int(sr * 0.03))
    n_blocks = len(samples) // frame_len
    if n_blocks >= 4:
        blocks = samples[: n_blocks * frame_len].reshape(n_blocks, frame_len)
        rms = np.sqrt(np.mean(blocks * blocks, axis=1) + 1e-12)
        noise_floor = float(np.percentile(rms, 15))
        speech_level = float(np.percentile(rms, 85))
        snr_db = 20.0 * float(np.log10(max(speech_level, 1e-6) / max(noise_floor, 1e-6)))
        active_thresh = max(0.012, noise_floor * 2.5)
        speech_ratio = float(np.mean(rms > active_thresh))
    else:
        snr_db = 20.0
        speech_ratio = 1.0

    if speech_ratio < 0.35:
        acoustic = "real_sparse_silence"
    elif snr_db < 10.0:
        acoustic = "real_noisy_environment"
    elif snr_db < 18.0:
        acoustic = "real_moderate_noise"
    else:
        acoustic = "real_clean_speech"

    extra_phenomena: list[str] = []
    if dur_s < 5.0:
        extra_phenomena.append("dur_short_lt5s")
    elif dur_s < 15.0:
        extra_phenomena.append("dur_turn_5_15s")
    elif dur_s < 30.0:
        extra_phenomena.append("dur_turn_15_30s")
    elif dur_s < 60.0:
        extra_phenomena.append("dur_boundary_30_60s")
        extra_phenomena.append("over_30s")
    else:
        extra_phenomena.append("dur_longform_gt60s")
        extra_phenomena.append("over_30s")

    if snr_db < 10.0:
        extra_phenomena.append("low_snr_real")
    if speech_ratio < 0.35:
        extra_phenomena.append("high_silence_ratio")

    return acoustic, extra_phenomena


def _dur_bucket(dur_ms: int) -> int:
    if dur_ms < 5000:
        return 0
    if dur_ms < 15000:
        return 1
    if dur_ms < 30000:
        return 2
    if dur_ms < 60000:
        return 3
    return 4


def _stratified_pick(
    rows: list[dict[str, Any]],
    target_n: int,
    seen_shas: set[str],
    group_key_fn: Any,
) -> list[dict[str, Any]]:
    """Deterministic round-robin stratified selection across source/language/duration buckets with SHA-256 dedup."""
    # Deduplicate by audio sha256 deterministically (stable by sampleId)
    unique_rows: list[dict[str, Any]] = []
    local_shas: set[str] = set()
    for row in sorted(rows, key=lambda r: (r.get("sampleId", ""), r["audio"]["sha256"])):
        sha = row["audio"]["sha256"]
        if sha in seen_shas or sha in local_shas:
            continue
        local_shas.add(sha)
        unique_rows.append(row)

    if len(unique_rows) < target_n:
        raise RuntimeError(
            f"Not enough unique samples to pick {target_n} (available={len(unique_rows)})"
        )

    buckets: dict[str, list[dict[str, Any]]] = {}
    for row in unique_rows:
        gkey = str(group_key_fn(row))
        buckets.setdefault(gkey, []).append(row)

    # Inside each bucket, spread evenly across duration
    for b_rows in buckets.values():
        b_rows.sort(key=lambda r: (_dur_bucket(int(r["audio"]["durationMs"])), int(r["audio"]["durationMs"]), r["sampleId"]))

    picked: list[dict[str, Any]] = []
    bucket_keys = sorted(buckets.keys())
    cursors = {k: 0 for k in bucket_keys}

    while len(picked) < target_n:
        progressed = False
        for k in bucket_keys:
            if len(picked) >= target_n:
                break
            b_rows = buckets[k]
            idx = cursors[k]
            if idx < len(b_rows):
                # Spread across the bucket rather than taking only the shortest head
                step = max(1, len(b_rows) // max(1, (target_n // max(1, len(bucket_keys)))))
                pos = (idx * step) % len(b_rows)
                candidate = b_rows[pos]
                # Fallback linear scan if collided
                while candidate["audio"]["sha256"] in seen_shas:
                    pos = (pos + 1) % len(b_rows)
                    candidate = b_rows[pos]
                picked.append(candidate)
                seen_shas.add(candidate["audio"]["sha256"])
                cursors[k] = idx + 1
                progressed = True
        if not progressed:
            break

    return picked


def _row_to_sample_record(
    row: dict[str, Any],
    source_dataset_dir: Path,
    source_suite_id: str,
    new_sample_id: str,
    new_slice_id: str,
    new_subslice_id: str,
    domain_override: str,
) -> SampleRecord:
    wav_path = source_dataset_dir / row["audio"]["relativePath"]
    wav_bytes = wav_path.read_bytes()
    actual_sha = hashlib.sha256(wav_bytes).hexdigest()
    if actual_sha != row["audio"]["sha256"]:
        raise ValueError(f"Audio SHA mismatch in {wav_path}")

    acoustic, extra_phenomena = analyze_wav_acoustics(wav_bytes)
    gt = row["groundTruth"]
    itn = gt.get("itnSpans") or {}
    tags = row["tags"]

    phenomena = list(tags.get("phenomena") or [])
    for p in (*extra_phenomena, "dedup_stratified", f"derived_from:{source_suite_id}"):
        if p not in phenomena:
            phenomena.append(p)

    word_units = [
        WordUnit(unit=w["unit"], start_ms=int(w["startMs"]), end_ms=int(w["endMs"]))
        for w in (row.get("wordAlignments") or [])
    ]

    return SampleRecord(
        sample_id=new_sample_id,
        tier=row.get("tier", "tier1_golden"),
        slice_id=new_slice_id,
        subslice_id=new_subslice_id,
        wav_bytes=wav_bytes,
        language=gt["language"],
        ref_formatted=gt["refFormatted"],
        ref_spoken=gt["refSpoken"],
        entities=list(gt.get("entities") or []),
        require_itn=list(itn.get("requireItn") or []),
        forbid_itn=list(itn.get("forbidItn") or []),
        is_non_speech_fixture=bool(gt.get("isNonSpeechFixture", False)),
        word_alignments=word_units,
        speech_onset_ms=row["audio"].get("speechOnsetMs"),
        speech_offset_ms=row["audio"].get("speechOffsetMs"),
        domain=domain_override,
        acoustic=acoustic,
        phenomena=phenomena,
        speaker_id=str(tags.get("speakerId") or "spk_unknown"),
        source_dataset=f"{source_suite_id}::{tags.get('source', 'unknown')}",
    )


def build_enterprise_core_150(datasets_root: Path) -> list[SampleRecord]:
    """
    Non-destructively extract a 150-sample deduplicated, acoustically profiled orthogonal
    regression suite from the 4 existing real-world enterprise suites without modifying them.
    """
    log("[Phase 1] Extracting enterprise-core-150-v1.0 (read-only from existing 4 suites)...")
    seen_shas: set[str] = set()
    records: list[SampleRecord] = []

    def load_manifest(suite_id: str) -> tuple[Path, list[dict[str, Any]]]:
        suite_dir = datasets_root / suite_id
        mpath = suite_dir / "manifest.jsonl"
        if not mpath.is_file():
            raise FileNotFoundError(f"Required source suite missing: {mpath}")
        rows = [json.loads(line) for line in mpath.read_text(encoding="utf-8").splitlines() if line.strip()]
        return suite_dir, rows

    # 1. ACS & Teams Shiproom Meetings -> 40 samples
    acs_dir, acs_rows = load_manifest("acs-teams-meetings-v1.0")
    acs_plan = [
        ("acs_original_en", "ent_teams_meetings", "teams_original_en", "enterprise_meeting", 10),
        ("acs_segmented_en", "ent_teams_meetings", "teams_segmented_en", "enterprise_meeting", 8),
        ("acs_segmented_zh", "ent_teams_meetings", "teams_segmented_zh", "enterprise_meeting", 10),
        ("acs_segmented_ja", "ent_teams_meetings", "teams_segmented_ja", "enterprise_meeting", 6),
        ("acs_longturn_en", "ent_teams_meetings", "teams_longturn_en", "enterprise_meeting", 6),
    ]
    for src_slice, new_slice, new_sub, dom, quota in acs_plan:
        subset = [r for r in acs_rows if r["tags"]["slice"] == src_slice]
        picked = _stratified_pick(subset, quota, seen_shas, lambda r: r["tags"].get("source", "acs"))
        for idx, row in enumerate(picked, 1):
            records.append(
                _row_to_sample_record(
                    row, acs_dir, "acs-teams-meetings-v1.0",
                    f"ent_{new_sub}_{idx:02d}", new_slice, new_sub, dom,
                )
            )
    log(f"  -> Extracted 40 deduplicated samples from acs-teams-meetings-v1.0.")

    # 2. Golden Meetings (6 languages) -> 36 samples (6 per language slice)
    gm_dir, gm_rows = load_manifest("golden-meetings-v1.0")
    for src_slice in ("golden_en", "golden_zh_cn", "golden_zh_tw", "golden_ja", "golden_de", "golden_es"):
        subset = [r for r in gm_rows if r["tags"]["slice"] == src_slice]
        picked = _stratified_pick(subset, 6, seen_shas, lambda r: r["tags"].get("source", "gm"))
        for idx, row in enumerate(picked, 1):
            records.append(
                _row_to_sample_record(
                    row, gm_dir, "golden-meetings-v1.0",
                    f"ent_{src_slice}_{idx:02d}", "ent_golden_multilingual", src_slice, "corporate_meeting",
                )
            )
    log(f"  -> Extracted 36 deduplicated samples from golden-meetings-v1.0.")

    # 3. Field Cases, Bug Repros & Keynotes -> 44 samples
    fk_dir, fk_rows = load_manifest("field-keynotes-repro-v1.0")
    fk_plan = [
        ("pqmt_bug_repro", "ent_bug_repro_redline", "pqmt_bug_repro", "production_repro", 10),
        ("field_user_real", "ent_field_real", "field_user_real", "user_field_recording", 8),
        ("field_bilingual_terms", "ent_field_real", "field_bilingual_terms", "bilingual_tech_terms", 8),
        ("field_numeric_idioms", "ent_field_real", "field_numeric_idioms", "numeric_idioms", 6),
        ("field_internal_meetings", "ent_field_real", "field_internal_meetings", "internal_meeting", 4),
        ("field_german_enterprise", "ent_field_real", "field_german_enterprise", "german_enterprise", 4),
        ("events_keynotes", "ent_keynotes", "events_keynotes", "public_keynote", 4),
    ]
    for src_slice, new_slice, new_sub, dom, quota in fk_plan:
        subset = [r for r in fk_rows if r["tags"]["slice"] == src_slice]
        picked = _stratified_pick(
            subset, quota, seen_shas,
            lambda r: f"{r['groundTruth']['language']}:{r['tags'].get('source', 'fk')}",
        )
        for idx, row in enumerate(picked, 1):
            records.append(
                _row_to_sample_record(
                    row, fk_dir, "field-keynotes-repro-v1.0",
                    f"ent_{new_sub}_{idx:02d}", new_slice, new_sub, dom,
                )
            )
    log(f"  -> Extracted 44 deduplicated samples from field-keynotes-repro-v1.0.")

    # 4. Multilingual Migration & Name Adaptation -> 30 samples
    mm_dir, mm_rows = load_manifest("multilingual-migration-v1.0")
    mm_plan = [
        ("mig_name_adaptation", "ent_name_adaptation", "mig_name_adaptation", "name_adaptation", 6),
        ("mig_ko", "ent_multilingual_balanced", "mig_ko", "multilingual_migration", 4),
        ("mig_ja", "ent_multilingual_balanced", "mig_ja", "multilingual_migration", 4),
        ("mig_en", "ent_multilingual_balanced", "mig_en", "multilingual_migration", 4),
        ("mig_zh_cn", "ent_multilingual_balanced", "mig_zh_cn", "multilingual_migration", 3),
        ("mig_zh_tw", "ent_multilingual_balanced", "mig_zh_tw", "multilingual_migration", 3),
        ("mig_eu_west", "ent_multilingual_balanced", "mig_eu_west", "multilingual_migration", 6),
    ]
    for src_slice, new_slice, new_sub, dom, quota in mm_plan:
        subset = [r for r in mm_rows if r["tags"]["slice"] == src_slice]
        picked = _stratified_pick(
            subset, quota, seen_shas,
            lambda r: f"{r['groundTruth']['language']}:{r['tags'].get('source', 'mm')}",
        )
        for idx, row in enumerate(picked, 1):
            records.append(
                _row_to_sample_record(
                    row, mm_dir, "multilingual-migration-v1.0",
                    f"ent_{new_sub}_{idx:02d}", new_slice, new_sub, dom,
                )
            )
    log(f"  -> Extracted 30 deduplicated samples from multilingual-migration-v1.0 (total={len(records)}).")

    if len(records) != 150:
        raise RuntimeError(f"Expected 150 enterprise-core samples, got {len(records)}")
    return records
