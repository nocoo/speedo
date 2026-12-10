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
Speedo Multi-Dataset Seeder, Taxonomy Indexer & RIFF Integrity Verifier.

Preserves local `_audio_pool/` deduplicated hard-links and `catalog.json` entries
across all benchmark suites.

Presets:
  - baseline-100:          100-sample 5-slice baseline + derived 16-sample smoke-v1.0
  - golden-200:            200-sample expanded baseline suite
  - zh-realworld-120:      120-sample Chinese real-world suite (SpeechIO, WordVoice-5A zh, KeSpeech, ContextASR-Dialogue, MultiMed)
  - en-realworld-120:      120-sample English real-world suite (AMI IHM/SDM, EdAcc accents, ContextASR-Speech en, MultiMed, WordVoice-5A en + Meanwhile)
  - acoustic-redline-80:   80-sample extreme acoustic suite (MINDS-14 8kHz, MUSAN redlines, 24-sample SNR ladder, 60-180s longform)
  - all-extended:          Builds zh-realworld-120 + en-realworld-120 + acoustic-redline-80 together
  - enterprise-core-150:   150-sample deduplicated, acoustically profiled suite extracted read-only from the 4 enterprise suites
  - global-open-120:       120-sample open multilingual suite (ReazonSpeech JA, Zeroth-KO, Perle Code-Switch, MLS EU, MINDS-14 EU/KO 8kHz)
  - hallucination-earnings-80: 80-sample Earnings-22 finance turns, AISHELL-1 clean ZH anchor, and speech+silence hallucination traps
  - all-orthogonal:        Builds enterprise-core-150 + global-open-120 + hallucination-earnings-80 together
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent))

from seeder.common import ensure_ffmpeg, log, verify_dataset_directory, write_dataset_bundle
from seeder.sources_acoustic import build_acoustic_redline_80
from seeder.sources_baseline import (
    build_redline_and_longform_fixtures,
    harvest_ascend_codeswitch,
    harvest_context_asr_mandarin,
    harvest_librispeech,
    harvest_multilingual_fleurs,
    harvest_voice_code_bench,
)
from seeder.sources_en import build_en_realworld_120
from seeder.sources_enterprise import build_enterprise_core_150
from seeder.sources_orthogonal import build_global_open_120, build_hallucination_earnings_80
from seeder.sources_zh import build_zh_realworld_120


def run_preset(
    preset: str, datasets_root: Path, custom_dataset_id: str | None = None
) -> dict[str, Any]:
    with httpx.Client(timeout=30.0, follow_redirects=True) as client:
        if preset in ("baseline-100", "golden-200"):
            if preset == "baseline-100":
                dataset_id = custom_dataset_id or "baseline-100-v1.0"
                name = "Speedo Baseline-100 Multi-Slice Benchmark"
                desc = (
                    "100-sample proportional baseline across LibriSpeech+MFA (25), ASCEND zh-en (20), "
                    "ContextASR+VoiceCodeBench (25), FLEURS zh/ja/fr/es (20), and Redline/60s-Chunking (10)."
                )
                cfg = {
                    "libri_clean": 13,
                    "libri_other": 12,
                    "ascend": 20,
                    "ctx_zh": 13,
                    "vcb_en": 12,
                    "fleurs_per_lang": 5,
                    "non_speech": 7,
                    "longform": 3,
                }
            else:
                dataset_id = custom_dataset_id or "golden-200-v1.0"
                name = "Speedo Golden-200 Core Regression & Red-Line Suite"
                desc = (
                    "200-sample golden suite across LibriSpeech+MFA (50), ASCEND zh-en (40), "
                    "ContextASR+VoiceCodeBench (50), FLEURS zh/ja/fr/es (40), and Redline/60s-Chunking (20)."
                )
                cfg = {
                    "libri_clean": 25,
                    "libri_other": 25,
                    "ascend": 40,
                    "ctx_zh": 25,
                    "vcb_en": 25,
                    "fleurs_per_lang": 10,
                    "non_speech": 15,
                    "longform": 5,
                }

            all_records = []
            all_records.extend(harvest_librispeech(cfg["libri_clean"], cfg["libri_other"], client))
            all_records.extend(harvest_ascend_codeswitch(cfg["ascend"], client))
            all_records.extend(harvest_context_asr_mandarin(cfg["ctx_zh"], client))
            all_records.extend(harvest_voice_code_bench(cfg["vcb_en"], client))
            all_records.extend(harvest_multilingual_fleurs(cfg["fleurs_per_lang"], client))
            all_records.extend(build_redline_and_longform_fixtures(cfg["non_speech"], cfg["longform"], client))

            primary_res = write_dataset_bundle(
                records=all_records,
                datasets_root=datasets_root,
                dataset_id=dataset_id,
                name=name,
                version="1.0.0",
                description=desc,
                use_shared_pool=True,
            )
            smoke_records = [r for r in all_records if r.tier == "tier0_smoke"]
            log(f"Materializing standalone smoke dataset 'smoke-v1.0' ({len(smoke_records)} hard-linked samples)...")
            write_dataset_bundle(
                records=smoke_records,
                datasets_root=datasets_root,
                dataset_id="smoke-v1.0",
                name="Speedo Tier-0 Fast Smoke & Red-Line Suite",
                version="1.0.0",
                description="Fast 20-second connectivity, code-switching, ITN, MFA latency, and silence/noise red-line suite.",
                use_shared_pool=True,
            )
            return primary_res

        if preset == "zh-realworld-120":
            dataset_id = custom_dataset_id or "zh-realworld-120-v1.0"
            records = build_zh_realworld_120(client)
            return write_dataset_bundle(
                records=records,
                datasets_root=datasets_root,
                dataset_id=dataset_id,
                name="Speedo ZH Real-World 120 Suite",
                version="1.0.0",
                description="120-sample Chinese suite across SpeechIO (30), WordVoice-5A human-aligned (25), KeSpeech dialects (25), ContextASR dialogue entities (20), and MultiMed medical (20).",
                use_shared_pool=True,
                aligner_info="XXH333/WordVoice-5A (MFA+Qwen3FA human-calibrated) + 20ms RMS energy VAD",
            )

        if preset == "en-realworld-120":
            dataset_id = custom_dataset_id or "en-realworld-120-v1.0"
            records = build_en_realworld_120(client)
            return write_dataset_bundle(
                records=records,
                datasets_root=datasets_root,
                dataset_id=dataset_id,
                name="Speedo EN Real-World 120 Suite",
                version="1.0.0",
                description="120-sample English suite across AMI IHM/SDM meetings (30), EdAcc global accents (30), ContextASR entities (20), MultiMed medical (20), and WordVoice-5A + Meanwhile monologues (20).",
                use_shared_pool=True,
                aligner_info="XXH333/WordVoice-5A (MFA+Qwen3FA human-calibrated) + 20ms RMS energy VAD",
            )

        if preset == "acoustic-redline-80":
            dataset_id = custom_dataset_id or "acoustic-redline-80-v1.0"
            records = build_acoustic_redline_80(client)
            return write_dataset_bundle(
                records=records,
                datasets_root=datasets_root,
                dataset_id=dataset_id,
                name="Speedo Acoustic & Redline 80 Stress Suite",
                version="1.0.0",
                description="80-sample extreme acoustic suite covering MINDS-14 8kHz telephony (24), MUSAN real non-speech redlines (20), Clean/10dB/0dB aligned SNR ladder (24), and 60s-180s bilingual longform (12).",
                use_shared_pool=True,
                aligner_info="XXH333/WordVoice-5A preserved across MUSAN SNR ladder + 20ms RMS energy VAD",
            )

        if preset == "enterprise-core-150":
            dataset_id = custom_dataset_id or "enterprise-core-150-v1.0"
            records = build_enterprise_core_150(datasets_root)
            return write_dataset_bundle(
                records=records,
                datasets_root=datasets_root,
                dataset_id=dataset_id,
                name="Enterprise Core 150 Stratified Suite",
                version="1.0.0",
                description="150-sample deduplicated, acoustically profiled core suite hard-linked read-only from ACS/Teams (40), Golden Meetings (36), Field/Keynotes/Repro (44), and Multilingual Migration (30).",
                use_shared_pool=True,
                aligner_info="Preserved from source manifests + automated SNR/silence acoustic profiling",
            )

        if preset == "global-open-120":
            dataset_id = custom_dataset_id or "global-open-120-v1.0"
            records = build_global_open_120(client)
            return write_dataset_bundle(
                records=records,
                datasets_root=datasets_root,
                dataset_id=dataset_id,
                name="Global Open Multilingual & Code-Switch 120 Suite",
                version="1.0.0",
                description="120-sample open multilingual suite covering ReazonSpeech JA TV (25), Zeroth-Korean (25), Perle multilingual code-switching (30), MLS DE/FR/ES/IT (20), and MINDS-14 DE/FR/ES/KO 8kHz telephony (20).",
                use_shared_pool=True,
                aligner_info="20ms RMS energy VAD",
            )

        if preset == "hallucination-earnings-80":
            dataset_id = custom_dataset_id or "hallucination-earnings-80-v1.0"
            records = build_hallucination_earnings_80(client)
            return write_dataset_bundle(
                records=records,
                datasets_root=datasets_root,
                dataset_id=dataset_id,
                name="Finance, Clean Anchor & Speech+Silence Hallucination 80 Suite",
                version="1.0.0",
                description="80-sample orthogonal suite covering Earnings-22 financial teleconference turns (30), AISHELL-1 clean Mandarin anchor (20), and speech+long-silence hallucination traps across EN/ZH/JA/KO (30).",
                use_shared_pool=True,
                aligner_info="Exact onset/offset bounds on silence-padded clips + 20ms RMS energy VAD",
            )

        raise ValueError(f"Unsupported preset: {preset}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build, index, and verify local multi-tier ASR benchmark datasets."
    )
    parser.add_argument(
        "--preset",
        choices=[
            "baseline-100",
            "golden-200",
            "zh-realworld-120",
            "en-realworld-120",
            "acoustic-redline-80",
            "all-extended",
            "enterprise-core-150",
            "global-open-120",
            "hallucination-earnings-80",
            "all-orthogonal",
        ],
        default="baseline-100",
    )
    parser.add_argument("--datasets-root", type=Path, default=Path("./data/datasets"))
    parser.add_argument("--dataset-id", type=str, default=None)
    parser.add_argument("--verify-only", type=Path, default=None)
    args = parser.parse_args()

    if args.verify_only is not None:
        res = verify_dataset_directory(args.verify_only.resolve())
        log(json.dumps(res, indent=2, ensure_ascii=False))
        return

    ensure_ffmpeg()
    datasets_root = args.datasets_root.resolve()
    datasets_root.mkdir(parents=True, exist_ok=True)

    if args.preset == "all-extended":
        targets = ["zh-realworld-120", "en-realworld-120", "acoustic-redline-80"]
    elif args.preset == "all-orthogonal":
        targets = ["enterprise-core-150", "global-open-120", "hallucination-earnings-80"]
    else:
        targets = [args.preset]
    results = []
    for preset_name in targets:
        log(f"\n=== Building preset: {preset_name} ===")
        results.append(
            run_preset(
                preset_name,
                datasets_root,
                custom_dataset_id=args.dataset_id if len(targets) == 1 else None,
            )
        )

    log("\n=== Dataset Build & Verification Summary ===")
    log(json.dumps(results if len(results) > 1 else results[0], indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
