#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "httpx>=0.27.0",
#   "numpy>=1.26.0",
#   "soundfile>=0.12.1",
# ]
# ///
"""
Import ALL real-recording evaluation suites from the legacy Eval Management System
into canonical Speedo datasets under `data/datasets/` (16kHz 16-bit mono PCM WAV).

Reads exported dataset metadata JSON + downloads raw 24kHz PCM16 audio via MSAL
bearer token in `LEGACY_EVAL_BEARER_TOKEN` with resumable local disk caching.

Usage:
  LEGACY_EVAL_BEARER_TOKEN=... uv run scripts/import_legacy_eval.py \
    --source-json /path/to/datasets.json \
    --pcm-cache /path/to/pcm-cache
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent))

from seeder.common import (
    SampleRecord,
    ensure_ffmpeg,
    estimate_energy_vad_bounds_ms,
    log,
    pcm16_to_canonical_wav,
    write_dataset_bundle,
)

DEFAULT_API_BASE = (
    "https://evaluation-backend-dev-c8ajgrdghacefvdw.centralus-01.azurewebsites.net/api"
)

SYNTHETIC_SOURCES = {
    "Ai",
    "Ai_NameAdaptation",
    "AI-Filler-Repetition",
    "Synthetic TTS - angry/frustrated customer complaint with mild profanity, ~1 min",
    "Recap",
}

EVENT_SOURCES = {
    "Build Opening Keynote 2026",
    "Microsoft Employee Town Hall, April 2 2026",
    "Microsoft Company Strategy Series, October 16 2024",
    "Microsoft Experiences + Devices, October 13 2025",
}

TRADITIONAL_ONLY_RE = re.compile(r"[這說會對點時間機國灣為經與開關無現體區學實總這麼]")
SIMPLIFIED_ONLY_RE = re.compile(r"[这说会对点时间机国湾为经与开关无现体区学实总这么]")
STAGE_MARKER_RE = re.compile(r"\[\s*(?:Music|Applause|Laughter|Silence|Inaudible)\s*\]", re.IGNORECASE)


def detect_segment_language(text: str, dataset_lang_pair: str, source: str) -> str:
    src_part = dataset_lang_pair.split("-")[0].strip().lower()
    han = len(re.findall(r"[\u4e00-\u9fff]", text))
    kana = len(re.findall(r"[\u3040-\u30ff]", text))
    hangul = len(re.findall(r"[\uac00-\ud7af]", text))
    latin = len(re.findall(r"[A-Za-z]", text))

    if kana >= 2:
        return "ja"
    if hangul >= 2:
        return "ko"
    if han >= 2 and latin >= 6:
        return "zh-en"
    if han >= 2:
        if "taiwan" in src_part or "traditional" in src_part or (
            TRADITIONAL_ONLY_RE.search(text) and not SIMPLIFIED_ONLY_RE.search(text)
        ):
            return "zh-tw"
        return "zh"

    lang_map = {
        "english": "en",
        "german": "de",
        "spanish": "es",
        "french": "fr",
        "italian": "it",
        "portuguese": "pt",
        "japanese": "ja",
        "korean": "ko",
        "chinese(taiwan)": "zh-tw",
        "chinese (traditional)": "zh-tw",
        "chinese": "zh",
        "chinese (china)": "zh",
        "chinese (simplified)": "zh",
    }
    if src_part in lang_map and latin < 4:
        return lang_map[src_part]
    if src_part in {"german", "spanish", "french", "italian", "portuguese"}:
        return lang_map[src_part]
    if source == "German":
        return "de"
    return "en"


def clean_ref_spoken(text: str) -> tuple[str, bool]:
    has_stage = bool(STAGE_MARKER_RE.search(text))
    no_stage = STAGE_MARKER_RE.sub(" ", text)
    cleaned = re.sub(
        r"[^\w\s\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u00c0-\u024f'-]",
        " ",
        no_stage,
    )
    cleaned = re.sub(
        r"(?<=[\u4e00-\u9fff\u3040-\u30ff])\s+(?=[\u4e00-\u9fff\u3040-\u30ff])",
        "",
        cleaned,
    )
    return re.sub(r"\s+", " ", cleaned).strip(), has_stage


def slugify_token(raw: str, max_len: int = 36) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "_", raw).strip("_").lower()
    return (slug[:max_len] or "legacy").strip("_")


def classify_suite_and_slice(ds: dict[str, Any], seg_lang: str) -> tuple[str, str, str, str, list[str]]:
    source = str(ds.get("Source") or "").strip()
    topic = str(ds.get("Topic") or "").strip()

    if source == "Golden datasets":
        lang_slice = {
            "en": "golden_en",
            "zh": "golden_zh_cn",
            "zh-en": "golden_zh_cn",
            "zh-tw": "golden_zh_tw",
            "ja": "golden_ja",
            "de": "golden_de",
            "es": "golden_es",
        }.get(seg_lang, f"golden_{slugify_token(seg_lang, 12)}")
        phenomena = ["real_meeting", "longform_legacy"]
        if seg_lang == "zh-tw":
            phenomena.append("zh_traditional")
        return (
            "legacy-golden-meetings-v1.0",
            "tier1_golden",
            lang_slice,
            slugify_token(topic, 28),
            phenomena,
        )

    if source in {"ACS segmented", "ACS_Original", "ACS"}:
        if source == "ACS segmented":
            sl = {
                "en": "acs_segmented_en",
                "zh": "acs_segmented_zh",
                "zh-en": "acs_segmented_zh",
                "ja": "acs_segmented_ja",
            }.get(seg_lang, "acs_segmented_other")
            return (
                "legacy-acs-teams-v1.0",
                "tier1_golden",
                sl,
                slugify_token(topic, 28),
                ["real_meeting", "teams_segmented"],
            )
        if source == "ACS_Original":
            return (
                "legacy-acs-teams-v1.0",
                "tier1_golden",
                "acs_original_en",
                slugify_token(topic, 28),
                ["real_meeting", "teams_shiproom"],
            )
        return (
            "legacy-acs-teams-v1.0",
            "tier2_stress",
            "acs_longturn_en",
            slugify_token(topic, 28),
            ["real_meeting", "longform_legacy"],
        )

    if source in {"MigrationV1", "MigrationV1_NameAdaptation"}:
        if source == "MigrationV1_NameAdaptation":
            sl = "mig_name_adaptation"
            phenomena = ["real_meeting", "name_adaptation", "historical_stt_baseline"]
        else:
            sl = {
                "en": "mig_en",
                "zh": "mig_zh_cn",
                "zh-tw": "mig_zh_tw",
                "ja": "mig_ja",
                "ko": "mig_ko",
                "de": "mig_eu_west",
                "fr": "mig_eu_west",
                "es": "mig_eu_west",
                "it": "mig_eu_west",
                "pt": "mig_eu_west",
            }.get(seg_lang, "mig_other")
            phenomena = ["real_meeting", "historical_stt_baseline"]
            if seg_lang == "zh-tw":
                phenomena.append("zh_traditional")
        return (
            "legacy-migration-multilingual-v1.0",
            "tier1_golden",
            sl,
            slugify_token(topic, 28),
            phenomena,
        )

    # Remaining real/event/field/bug-repro suites -> legacy-field-events-v1.0
    if source in EVENT_SOURCES:
        return (
            "legacy-field-events-v1.0",
            "tier2_stress",
            "events_keynotes",
            slugify_token(source, 28),
            ["public_keynote", "longform_legacy"],
        )
    if source == "PQMT":
        return (
            "legacy-field-events-v1.0",
            "tier2_stress",
            "pqmt_bug_repro",
            slugify_token(topic, 28),
            ["production_bug_repro"],
        )
    if source == "User":
        return (
            "legacy-field-events-v1.0",
            "tier1_golden",
            "field_user_real",
            slugify_token(topic, 28),
            ["field_real_recording"],
        )
    if source in {"sunny", "Sunny"}:
        return (
            "legacy-field-events-v1.0",
            "tier2_stress",
            "field_numeric_idioms",
            slugify_token(topic, 28),
            ["numeric_precision", "idioms"],
        )
    if source == "Internal":
        return (
            "legacy-field-events-v1.0",
            "tier2_stress",
            "field_internal_meetings",
            slugify_token(topic, 28),
            ["real_meeting", "internal_confidential"],
        )
    if source == "German":
        return (
            "legacy-field-events-v1.0",
            "tier1_golden",
            "field_german_enterprise",
            slugify_token(topic, 28),
            ["real_enterprise_audio"],
        )
    return (
        "legacy-field-events-v1.0",
        "tier1_golden",
        "field_bilingual_terms",
        slugify_token(f"{source}_{topic}", 28),
        ["bilingual_or_terms"],
    )


SUITE_META: dict[str, tuple[str, str]] = {
    "legacy-golden-meetings-v1.0": (
        "Legacy Golden Meetings (42 Sets / 6 Languages)",
        "Imported real corporate meetings & Taiwan Mandarin recordings from legacy Golden datasets.",
    ),
    "legacy-acs-teams-v1.0": (
        "Legacy ACS & Teams Shiproom Meetings",
        "Imported real Teams/ACS segmented, original, and long-turn meeting recordings.",
    ),
    "legacy-migration-multilingual-v1.0": (
        "Legacy Migration Multilingual & Name Adaptation",
        "Imported 10-language MigrationV1 & NameAdaptation benchmarks with historical AzureSTT/MAI WER baselines.",
    ),
    "legacy-field-events-v1.0": (
        "Legacy Field Cases, Bug Repros & Keynotes",
        "Imported Microsoft Keynotes/Town Halls, PQMT bug repros, real user clips, idioms, and professional terms.",
    ),
}


def download_pcm_if_missing(
    rel_file: str,
    cache_root: Path,
    api_base: str,
    token: str,
) -> Path:
    cache_path = cache_root / rel_file
    if cache_path.is_file() and cache_path.stat().st_size > 0:
        return cache_path

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    url = f"{api_base.rstrip('/')}/files/{rel_file.lstrip('/')}"
    with httpx.Client(timeout=60.0) as client:
        resp = client.get(url, headers={"Authorization": f"Bearer {token}"})
        if resp.status_code == 401:
            raise PermissionError("HTTP 401 Unauthorized (MSAL bearer token expired)")
        resp.raise_for_status()
        data = resp.content

    if len(data) < 320:
        raise ValueError(f"Empty or truncated PCM payload ({len(data)} bytes) for {rel_file}")

    with tempfile.NamedTemporaryFile(dir=cache_path.parent, delete=False) as tmp:
        tmp.write(data)
        tmp_path = Path(tmp.name)
    os.replace(tmp_path, cache_path)
    return cache_path


def transcode_pcm24k_to_wav16k(pcm_bytes: bytes) -> bytes:
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "s16le",
        "-ar",
        "24000",
        "-ac",
        "1",
        "-i",
        "pipe:0",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "s16le",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, input=pcm_bytes, capture_output=True, check=True)
    return pcm16_to_canonical_wav(proc.stdout)


def build_sample_record(item_spec: dict[str, Any]) -> SampleRecord | None:
    pcm_path: Path = item_spec["pcm_path"]
    raw_pcm = pcm_path.read_bytes()
    if len(raw_pcm) < 320:
        return None
    wav_bytes = transcode_pcm24k_to_wav16k(raw_pcm)
    onset_ms, offset_ms = estimate_energy_vad_bounds_ms(wav_bytes)
    text_fmt: str = item_spec["text_fmt"]
    ref_spoken, has_stage = clean_ref_spoken(text_fmt)
    if not ref_spoken:
        ref_spoken = text_fmt
    phenomena = list(item_spec["phenomena"])
    if has_stage and "stage_markers" not in phenomena:
        phenomena.append("stage_markers")

    return SampleRecord(
        sample_id=item_spec["sample_id"],
        tier=item_spec["tier"],
        slice_id=item_spec["slice_id"],
        subslice_id=item_spec["subslice_id"],
        wav_bytes=wav_bytes,
        language=item_spec["language"],
        ref_formatted=text_fmt,
        ref_spoken=ref_spoken,
        entities=[],
        word_alignments=[],
        speech_onset_ms=onset_ms,
        speech_offset_ms=offset_ms,
        domain="enterprise_meeting" if "acs" in item_spec["slice_id"] or "golden" in item_spec["slice_id"] else "legacy_field",
        acoustic="real_recording",
        phenomena=phenomena,
        speaker_id=item_spec["speaker_id"],
        source_dataset=item_spec["source_dataset"],
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Import real-recording legacy eval cases into Speedo")
    parser.add_argument("--source-json", type=Path, required=True)
    parser.add_argument("--pcm-cache", type=Path, required=True)
    parser.add_argument("--datasets-root", type=Path, default=Path("data/datasets"))
    parser.add_argument("--api-base", type=str, default=DEFAULT_API_BASE)
    parser.add_argument("--workers", type=int, default=10)
    args = parser.parse_args()

    ensure_ffmpeg()
    token = os.environ.get("LEGACY_EVAL_BEARER_TOKEN", "").strip()
    raw_datasets: list[dict[str, Any]] = json.loads(args.source_json.read_text(encoding="utf-8"))

    # 1. Plan all unique items across the 4 real-recording suites
    planned_by_suite: dict[str, list[dict[str, Any]]] = {k: [] for k in SUITE_META}
    seen_files_per_suite: dict[str, set[str]] = {k: set() for k in SUITE_META}
    skipped_duplicates = 0
    skipped_empty = 0

    for ds in raw_datasets:
        source = str(ds.get("Source") or "").strip()
        if source in SYNTHETIC_SOURCES:
            continue
        items = ds.get("Data")
        if not isinstance(items, list):
            continue
        ds_id = int(ds["Id"])
        lang_pair = str(ds.get("LanguagePair") or "English-X")

        for idx, item in enumerate(items):
            rel_file = str(item.get("file") or "").strip()
            text_fmt = str(item.get("text") or "").strip()
            if not rel_file or not text_fmt:
                skipped_empty += 1
                continue

            seg_lang = detect_segment_language(text_fmt, lang_pair, source)
            suite_id, tier, slice_id, subslice_id, phenomena = classify_suite_and_slice(ds, seg_lang)
            if rel_file in seen_files_per_suite[suite_id]:
                skipped_duplicates += 1
                continue
            seen_files_per_suite[suite_id].add(rel_file)

            short_prefix = suite_id.split("-")[1]
            sample_id = f"{short_prefix}_{ds_id:03d}_{idx:03d}"
            spk_hash = hashlib.sha1(f"{ds_id}_{source}".encode()).hexdigest()[:8]
            planned_by_suite[suite_id].append(
                {
                    "suite_id": suite_id,
                    "sample_id": sample_id,
                    "rel_file": rel_file,
                    "text_fmt": text_fmt,
                    "language": seg_lang,
                    "tier": tier,
                    "slice_id": slice_id,
                    "subslice_id": subslice_id,
                    "phenomena": phenomena,
                    "speaker_id": f"spk_{spk_hash}",
                    "source_dataset": f"legacy:{source}#ds{ds_id}",
                }
            )

    all_items = [it for items in planned_by_suite.values() for it in items]
    log(
        f"Planned {len(all_items)} unique real-recording items across 4 suites "
        f"(deduped={skipped_duplicates}, empty={skipped_empty})."
    )

    # 2. Download missing .pcm payloads concurrently with resumable cache
    missing = [
        it for it in all_items
        if not ((args.pcm_cache / it["rel_file"]).is_file() and (args.pcm_cache / it["rel_file"]).stat().st_size > 0)
    ]
    log(f"Downloading {len(missing)} uncached .pcm audio files (cached={len(all_items) - len(missing)})...")
    if missing and not token:
        raise RuntimeError("LEGACY_EVAL_BEARER_TOKEN env var is required to download uncached audio.")

    failed_downloads: list[tuple[str, str]] = []
    if missing:
        completed = 0
        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            futs = {
                pool.submit(
                    download_pcm_if_missing,
                    it["rel_file"],
                    args.pcm_cache,
                    args.api_base,
                    token,
                ): it
                for it in missing
            }
            for fut in as_completed(futs):
                it = futs[fut]
                try:
                    fut.result()
                except PermissionError:
                    for pending in futs:
                        pending.cancel()
                    raise
                except Exception as exc:
                    failed_downloads.append((it["rel_file"], str(exc)))
                completed += 1
                if completed % 250 == 0 or completed == len(missing):
                    log(f"  download progress: {completed}/{len(missing)} (errors={len(failed_downloads)})")

    if failed_downloads:
        log(f"WARNING: {len(failed_downloads)} files failed download; first 5: {failed_downloads[:5]}")

    # 3. Transcode & persist each of the 4 suites cleanly
    for suite_id, specs in planned_by_suite.items():
        ready_specs = []
        for sp in specs:
            pcm_path = args.pcm_cache / sp["rel_file"]
            if pcm_path.is_file() and pcm_path.stat().st_size >= 320:
                sp["pcm_path"] = pcm_path
                ready_specs.append(sp)

        log(f"\nBuilding suite {suite_id} ({len(ready_specs)} clips)...")
        records: list[SampleRecord] = []
        skipped_transcode = 0
        with ThreadPoolExecutor(max_workers=8) as pool:
            futs = [pool.submit(build_sample_record, sp) for sp in ready_specs]
            for fut in as_completed(futs):
                try:
                    rec = fut.result()
                    if rec is not None:
                        records.append(rec)
                    else:
                        skipped_transcode += 1
                except Exception as exc:
                    skipped_transcode += 1
                    log(f"  WARN transcode skipped: {exc}")

        records.sort(key=lambda r: r.sample_id)
        title, desc = SUITE_META[suite_id]
        result = write_dataset_bundle(
            records=records,
            datasets_root=args.datasets_root,
            dataset_id=suite_id,
            name=title,
            version="1.0.0",
            description=desc,
            use_shared_pool=True,
            aligner_info="Legacy 24kHz PCM16 -> 16kHz PCM16 Mono WAV + 20ms RMS energy VAD",
        )
        log(
            f"Suite {suite_id} verified OK: samples={result['verification']['verifiedSamples']}, "
            f"audioMiB={result['verification']['verifiedAudioMiB']}, skipped={skipped_transcode}"
        )


if __name__ == "__main__":
    main()
