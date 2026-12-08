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

Streams curated open-source ASR benchmark slices via lightweight per-row HTTP / Range
requests (zero multi-hundred-MB Parquet downloads, zero `datasets`/`pyarrow` bloat),
merges MFA physical word timestamps, transcodes all audio to canonical 16kHz 16-bit
Mono PCM WAV via `ffmpeg`, builds an 8-axis `slices.json` taxonomy index, and updates
`./data/datasets/catalog.json` for multi-dataset arbitrary-granularity evaluation runs.

Presets:
  - baseline-100 (default): 100 samples proportional across all 5 benchmark slices
      Slice 1 (25): LibriSpeech test-clean (13) + test-other (12) w/ verified MFA word alignments
      Slice 2 (20): CAiRE/ASCEND natural Mandarin-English code-switching
      Slice 3 (25): ContextASR-Bench Mandarin entities (13) + VoiceCodeBench strict ITN/codes (12)
      Slice 4 (20): Google FLEURS parallel multilingual (zh, ja, fr, es x 5 each)
      Slice 5 (10): ffmpeg non-speech anti-hallucination redlines (7) + ~60s Earnings-22 chunking (3)
  - golden-200: Full 200-sample suite (50 + 40 + 50 + 40 + 20)
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import struct
import subprocess
import tarfile
import tempfile
import time
import urllib.parse
import wave
import zlib
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

import httpx
import numpy as np
import soundfile as sf

TARGET_SR = 16000
HF_RESOLVE_BASE = "https://huggingface.co/datasets"
HF_ROWS_API = "https://datasets-server.huggingface.co/rows"
ALIGNMENT_RAW_BASE = (
    f"{HF_RESOLVE_BASE}/Holger1997/LibriSpeech-Alignments/resolve/main/LibriSpeech"
)


def log(msg: str) -> None:
    print(msg, flush=True)


@dataclass
class WordUnit:
    unit: str
    start_ms: int
    end_ms: int


@dataclass
class SampleRecord:
    sample_id: str
    tier: str  # "tier0_smoke" | "tier1_golden" | "tier2_stress"
    slice_id: str
    subslice_id: str
    wav_bytes: bytes
    language: str
    ref_formatted: str
    ref_spoken: str
    entities: list[str] = field(default_factory=list)
    require_itn: list[str] = field(default_factory=list)
    forbid_itn: list[str] = field(default_factory=list)
    is_non_speech_fixture: bool = False
    word_alignments: list[WordUnit] = field(default_factory=list)
    speech_onset_ms: int | None = None
    speech_offset_ms: int | None = None
    domain: str = "general"
    acoustic: str = "clean_nearfield"
    phenomena: list[str] = field(default_factory=list)
    speaker_id: str = "spk_unknown"
    source_dataset: str = ""


# ---------------------------------------------------------------------------
# HTTP Helpers & Datasets-Server Row Iterator
# ---------------------------------------------------------------------------


def get_with_retry(
    client: httpx.Client,
    url: str,
    headers: dict[str, str] | None = None,
    retries: int = 3,
) -> httpx.Response:
    last_exc: Exception | None = None
    for attempt in range(retries):
        try:
            resp = client.get(url, headers=headers)
            if resp.status_code in (200, 206):
                return resp
            if resp.status_code == 404:
                return resp
            resp.raise_for_status()
        except Exception as exc:
            last_exc = exc
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"GET failed after {retries} retries for {url}: {last_exc}")


def iter_hf_rows(
    client: httpx.Client,
    dataset: str,
    config: str,
    split: str,
    page_size: int = 50,
    max_rows: int = 600,
) -> Iterator[dict[str, Any]]:
    offset = 0
    while offset < max_rows:
        length = min(page_size, max_rows - offset)
        qs = urllib.parse.urlencode(
            {
                "dataset": dataset,
                "config": config,
                "split": split,
                "offset": offset,
                "length": length,
            }
        )
        resp = get_with_retry(client, f"{HF_ROWS_API}?{qs}")
        resp.raise_for_status()
        rows = resp.json().get("rows", [])
        if not rows:
            break
        for item in rows:
            yield item["row"]
        if len(rows) < length:
            break
        offset += len(rows)


def download_row_audio_wav(client: httpx.Client, audio_field: Any) -> bytes:
    """Downloads individual row audio from datasets-server cached-assets URL and normalizes via ffmpeg."""
    if isinstance(audio_field, list) and audio_field:
        src = audio_field[0].get("src")
    elif isinstance(audio_field, dict):
        src = audio_field.get("src")
    else:
        src = None
    if not src:
        raise ValueError(f"Missing audio src URL in row audio field: {type(audio_field)}")
    resp = get_with_retry(client, str(src))
    resp.raise_for_status()
    return transcode_to_16k_mono_pcm(resp.content)


# ---------------------------------------------------------------------------
# Audio Normalization & Canonical RIFF Persistence
# ---------------------------------------------------------------------------


def ensure_ffmpeg() -> None:
    if shutil.which("ffmpeg") is None:
        raise RuntimeError("ffmpeg not found in PATH. Install via `brew install ffmpeg`.")


def pcm16_to_canonical_wav(pcm_bytes: bytes) -> bytes:
    # ffmpeg `-f wav pipe:1` writes 0xFFFFFFFF placeholder chunk sizes on non-seekable pipes;
    # emitting raw s16le and wrapping via `wave` guarantees exact RIFF/data sizes and bit-exact hashes.
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(TARGET_SR)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


def transcode_to_16k_mono_pcm(raw_input_bytes: bytes) -> bytes:
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-ac",
        "1",
        "-ar",
        str(TARGET_SR),
        "-f",
        "s16le",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, input=raw_input_bytes, capture_output=True, check=True)
    return pcm16_to_canonical_wav(proc.stdout)


def wav_duration_ms(wav_bytes: bytes) -> int:
    with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
        frames = wf.getnframes()
        rate = wf.getframerate()
        return round(frames * 1000.0 / rate)


def estimate_energy_vad_bounds_ms(
    wav_bytes: bytes, threshold_db: float = -38.0
) -> tuple[int, int]:
    data, sr = sf.read(io.BytesIO(wav_bytes), dtype="float32")
    if data.ndim > 1:
        data = data.mean(axis=1)
    frame_len = int(sr * 0.02)
    total_ms = round(len(data) * 1000 / sr)
    if len(data) < frame_len:
        return 0, total_ms

    num_frames = len(data) // frame_len
    frames = data[: num_frames * frame_len].reshape(num_frames, frame_len)
    rms = np.sqrt(np.mean(np.square(frames), axis=1) + 1e-12)
    db = 20.0 * np.log10(rms)
    active = np.where(db > threshold_db)[0]
    if len(active) == 0:
        return 0, total_ms
    onset = max(0, int(active[0] * 20))
    offset = min(total_ms, int((active[-1] + 1) * 20))
    return onset, offset


def strip_basic_punctuation(text: str) -> str:
    cleaned = re.sub(
        r"[^\w\s\u4e00-\u9fff\u3040-\u30ff\u0400-\u04ff\u00c0-\u024f'-]",
        " ",
        text,
    )
    cleaned = re.sub(
        r"(?<=[\u4e00-\u9fff\u3040-\u30ff])\s+(?=[\u4e00-\u9fff\u3040-\u30ff])",
        "",
        cleaned,
    )
    return re.sub(r"\s+", " ", cleaned).strip()


def persist_sample(
    record: SampleRecord, out_dir: Path, shared_pool_dir: Path | None = None
) -> dict[str, Any]:
    sha256 = hashlib.sha256(record.wav_bytes).hexdigest()
    rel_audio_path = Path("audio") / sha256[:2] / f"{sha256}.wav"
    abs_audio_path = out_dir / rel_audio_path
    abs_audio_path.parent.mkdir(parents=True, exist_ok=True)

    if shared_pool_dir is not None:
        pool_file = shared_pool_dir / sha256[:2] / f"{sha256}.wav"
        pool_file.parent.mkdir(parents=True, exist_ok=True)
        if not pool_file.exists():
            pool_file.write_bytes(record.wav_bytes)
        if not abs_audio_path.exists():
            try:
                os.link(pool_file, abs_audio_path)
            except OSError:
                shutil.copy2(pool_file, abs_audio_path)
    elif not abs_audio_path.exists():
        abs_audio_path.write_bytes(record.wav_bytes)

    duration_ms = wav_duration_ms(record.wav_bytes)

    if record.is_non_speech_fixture:
        onset_ms, offset_ms = None, None
    elif record.speech_onset_ms is not None and record.speech_offset_ms is not None:
        onset_ms = max(0, min(duration_ms, record.speech_onset_ms))
        offset_ms = max(onset_ms, min(duration_ms, record.speech_offset_ms))
    elif record.word_alignments:
        onset_ms = max(0, min(duration_ms, record.word_alignments[0].start_ms))
        offset_ms = max(onset_ms, min(duration_ms, record.word_alignments[-1].end_ms))
    else:
        onset_ms, offset_ms = estimate_energy_vad_bounds_ms(record.wav_bytes)

    ground_truth: dict[str, Any] = {
        "language": record.language,
        "refFormatted": record.ref_formatted,
        "refSpoken": record.ref_spoken,
        "entities": record.entities,
        "isNonSpeechFixture": record.is_non_speech_fixture,
    }
    if record.require_itn or record.forbid_itn:
        ground_truth["itnSpans"] = {
            "requireItn": record.require_itn,
            "forbidItn": record.forbid_itn,
        }

    return {
        "sampleId": record.sample_id,
        "tier": record.tier,
        "audio": {
            "relativePath": rel_audio_path.as_posix(),
            "sha256": sha256,
            "durationMs": duration_ms,
            "sampleRate": TARGET_SR,
            "speechOnsetMs": onset_ms,
            "speechOffsetMs": offset_ms,
        },
        "groundTruth": ground_truth,
        "wordAlignments": [
            {
                "unit": w.unit,
                "startMs": max(0, min(duration_ms, w.start_ms)),
                "endMs": max(0, min(duration_ms, w.end_ms)),
            }
            for w in record.word_alignments
        ],
        "tags": {
            "slice": record.slice_id,
            "subslice": record.subslice_id,
            "domain": record.domain,
            "acoustic": record.acoustic,
            "phenomena": record.phenomena,
            "speakerId": record.speaker_id,
            "source": record.source_dataset,
            "hasWordAlignments": len(record.word_alignments) > 0,
        },
    }


# ---------------------------------------------------------------------------
# Slice 1: LibriSpeech + Verified MFA Word Alignments
# ---------------------------------------------------------------------------

ALIGNMENT_LINE_RE = re.compile(r'^(\S+)\s+"([^"]*)"\s+"([^"]*)"')


class LibriAlignmentCache:
    def __init__(self, client: httpx.Client) -> None:
        self._chapter_map: dict[str, tuple[list[WordUnit], int, int]] = {}
        self._fetched_chapters: set[str] = set()
        self._client = client

    def get_utterance_alignment(
        self, split_dir: str, speaker_id: str, chapter_id: str, utt_id: str
    ) -> tuple[list[WordUnit], int | None, int | None]:
        chapter_key = f"{split_dir}/{speaker_id}/{chapter_id}"
        if chapter_key not in self._fetched_chapters:
            self._fetched_chapters.add(chapter_key)
            url = (
                f"{ALIGNMENT_RAW_BASE}/{split_dir}/{speaker_id}/{chapter_id}/"
                f"{speaker_id}-{chapter_id}.alignment.txt"
            )
            resp = get_with_retry(self._client, url)
            if resp.status_code == 200:
                self._parse_alignment_text(resp.text)

        entry = self._chapter_map.get(utt_id)
        if not entry:
            return [], None, None
        return entry[0], entry[1], entry[2]

    def _parse_alignment_text(self, content: str) -> None:
        for line in content.splitlines():
            m = ALIGNMENT_LINE_RE.match(line.strip())
            if not m:
                continue
            utt_id, words_csv, times_csv = m.group(1), m.group(2), m.group(3)
            words = words_csv.split(",")
            end_times = [float(x) for x in times_csv.split(",") if x]
            if len(words) != len(end_times):
                continue

            units: list[WordUnit] = []
            cursor_sec = 0.0
            for word, end_sec in zip(words, end_times):
                start_ms = round(cursor_sec * 1000)
                end_ms = round(end_sec * 1000)
                cursor_sec = end_sec
                if word.strip():
                    units.append(
                        WordUnit(unit=word.lower(), start_ms=start_ms, end_ms=end_ms)
                    )

            if units:
                self._chapter_map[utt_id] = (
                    units,
                    units[0].start_ms,
                    units[-1].end_ms,
                )


def harvest_librispeech(
    clean_count: int, other_count: int, client: httpx.Client
) -> list[SampleRecord]:
    records: list[SampleRecord] = []
    aligner = LibriAlignmentCache(client)
    configs = [
        ("clean", "test", "test-clean", "clean_nearfield", clean_count, 2),
        ("other", "test", "test-other", "challenging_nearfield", other_count, 1),
    ]

    for cfg_name, split_name, mfa_dir, acoustic_tag, target_n, smoke_n in configs:
        log(f"[Slice 1/5] Fetching openslr/librispeech_asr ({cfg_name}/{split_name}, target={target_n})...")
        picked = 0
        for row in iter_hf_rows(
            client, "openslr/librispeech_asr", cfg_name, split_name, page_size=40, max_rows=300
        ):
            if picked >= target_n:
                break
            utt_id = str(row.get("id", ""))
            id_parts = utt_id.split("-")
            spk_id = str(row.get("speaker_id", id_parts[0] if id_parts else "unknown"))
            chap_id = str(
                row.get("chapter_id", id_parts[1] if len(id_parts) > 1 else "0")
            )

            words, onset, offset = aligner.get_utterance_alignment(
                mfa_dir, spk_id, chap_id, utt_id
            )
            if not words:
                continue

            wav_bytes = download_row_audio_wav(client, row["audio"])
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 2500 or dur_ms > 22000:
                continue

            raw_text = str(row["text"]).strip()
            spoken = raw_text.lower()
            formatted = spoken.capitalize() + "."
            tier = "tier0_smoke" if picked < smoke_n else "tier1_golden"

            records.append(
                SampleRecord(
                    sample_id=f"en_libri_{cfg_name}_{picked + 1:03d}",
                    tier=tier,
                    slice_id="en_mfa_latency",
                    subslice_id=f"librispeech_{cfg_name}",
                    wav_bytes=wav_bytes,
                    language="en",
                    ref_formatted=formatted,
                    ref_spoken=spoken,
                    word_alignments=words,
                    speech_onset_ms=onset,
                    speech_offset_ms=offset,
                    domain="audiobook",
                    acoustic=acoustic_tag,
                    phenomena=["mfa_word_timestamps"],
                    speaker_id=f"libri_{spk_id}",
                    source_dataset=f"openslr/librispeech_asr:{cfg_name}",
                )
            )
            picked += 1

        if picked != target_n:
            raise RuntimeError(f"Expected {target_n} LibriSpeech {cfg_name} samples, got {picked}")
        log(f"  -> Collected {picked}/{target_n} MFA-aligned samples from {cfg_name}.")

    return records


# ---------------------------------------------------------------------------
# Slice 2: CAiRE/ASCEND Mandarin-English Code-Switching
# ---------------------------------------------------------------------------


def contains_cjk_and_latin(text: str) -> bool:
    has_cjk = bool(re.search(r"[\u4e00-\u9fff]", text))
    has_latin = bool(re.search(r"[A-Za-z]{2,}", text))
    return has_cjk and has_latin


def harvest_ascend_codeswitch(
    target_count: int, client: httpx.Client
) -> list[SampleRecord]:
    log(f"[Slice 2/5] Fetching CAiRE/ASCEND (test split, mixed zh-en, target={target_count})...")
    records: list[SampleRecord] = []
    picked = 0

    for row in iter_hf_rows(
        client, "CAiRE/ASCEND", "main", "test", page_size=80, max_rows=1200
    ):
        if picked >= target_count:
            break
        text = str(row.get("transcription") or row.get("text") or "").strip()
        lang_tag = str(row.get("language", "")).lower()
        if not (lang_tag == "mixed" or contains_cjk_and_latin(text)):
            continue
        if not contains_cjk_and_latin(text):
            continue

        est_dur = float(row.get("duration") or 5.0) * 1000.0
        if est_dur < 1500 or est_dur > 28000:
            continue

        wav_bytes = download_row_audio_wav(client, row["audio"])
        dur_ms = wav_duration_ms(wav_bytes)
        if dur_ms < 1500 or dur_ms > 28000:
            continue

        eng_terms = sorted(set(re.findall(r"[A-Za-z][A-Za-z0-9_-]{1,}", text)))
        spk = str(
            row.get("original_speaker_id") or row.get("speaker_id") or "unknown"
        )
        topic = str(row.get("topic") or "conversation")
        tier = "tier0_smoke" if picked < 2 else "tier1_golden"

        records.append(
            SampleRecord(
                sample_id=f"zhen_ascend_{picked + 1:03d}",
                tier=tier,
                slice_id="zhen_codeswitch",
                subslice_id="ascend_spontaneous",
                wav_bytes=wav_bytes,
                language="zh-en",
                ref_formatted=text,
                ref_spoken=strip_basic_punctuation(text).lower(),
                entities=eng_terms[:8],
                domain=f"spontaneous_{topic}",
                acoustic="conversational_mic",
                phenomena=["code_switching", "spontaneous_disfluency"],
                speaker_id=f"ascend_{spk}",
                source_dataset="CAiRE/ASCEND",
            )
        )
        picked += 1

    if picked != target_count:
        raise RuntimeError(f"Expected {target_count} ASCEND samples, got {picked}")
    log(f"  -> Collected {picked}/{target_count} zh-en code-switching samples.")
    return records


# ---------------------------------------------------------------------------
# Slice 3: ContextASR-Bench (Mandarin Entities) + VoiceCodeBench (Strict ITN)
# ---------------------------------------------------------------------------


def harvest_context_asr_mandarin(
    target_count: int, client: httpx.Client
) -> list[SampleRecord]:
    log(
        f"[Slice 3A/5] Fetching MrSupW/ContextASR-Bench (ContextASR-Speech Mandarin, target={target_count})..."
    )
    jsonl_url = (
        f"{HF_RESOLVE_BASE}/MrSupW/ContextASR-Bench/resolve/main/"
        "ContextASR-Speech_Mandarin.jsonl"
    )
    meta_by_id: dict[str, dict[str, Any]] = {}
    resp = get_with_retry(client, jsonl_url)
    for line in resp.text.splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        uid = str(item.get("uniq_id", "")).strip()
        if uid:
            meta_by_id[uid] = item

    tar_url = (
        f"{HF_RESOLVE_BASE}/MrSupW/ContextASR-Bench/resolve/main/"
        "audio/ContextASR-Speech/Mandarin/ContextASR-Speech_Mandarin_1.tar"
    )
    range_bytes = max(36, target_count * 3) * 1024 * 1024
    tar_resp = get_with_retry(
        client, tar_url, headers={"Range": f"bytes=0-{range_bytes - 1}"}
    )

    records: list[SampleRecord] = []
    tar_buf = io.BytesIO(tar_resp.content)
    try:
        with tarfile.open(fileobj=tar_buf, mode="r:*") as tf:
            for member in tf:
                if len(records) >= target_count:
                    break
                if not member.isfile() or not member.name.endswith(".wav"):
                    continue
                if member.offset_data + member.size > len(tar_resp.content):
                    break
                stem = Path(member.name).stem
                meta = meta_by_id.get(stem)
                if not meta:
                    continue
                text = str(meta.get("text", "")).strip()
                raw_entities = meta.get("entity_list") or []
                entities = [str(e).strip() for e in raw_entities if str(e).strip()]
                if not text or not entities:
                    continue

                extracted = tf.extractfile(member)
                if extracted is None:
                    continue
                wav_bytes = transcode_to_16k_mono_pcm(extracted.read())
                dur_ms = wav_duration_ms(wav_bytes)
                if dur_ms < 3000 or dur_ms > 95000:
                    continue

                picked_idx = len(records)
                domain_label = str(meta.get("domain_label") or "contextual_entities")
                records.append(
                    SampleRecord(
                        sample_id=f"zh_ctx_entity_{picked_idx + 1:03d}",
                        tier="tier0_smoke" if picked_idx < 2 else "tier1_golden",
                        slice_id="entity_and_itn",
                        subslice_id="zh_named_entity",
                        wav_bytes=wav_bytes,
                        language="zh",
                        ref_formatted=text,
                        ref_spoken=strip_basic_punctuation(text).lower(),
                        entities=entities[:15],
                        domain=f"entity_{domain_label}",
                        acoustic="clean_nearfield",
                        phenomena=["named_entities", "hotword_biasing"],
                        speaker_id=f"ctx_zh_{stem}",
                        source_dataset="MrSupW/ContextASR-Bench:ContextASR-Speech-Mandarin",
                    )
                )
    except tarfile.ReadError:
        pass

    if len(records) != target_count:
        raise RuntimeError(
            f"Expected {target_count} ContextASR Mandarin samples, got {len(records)}"
        )
    log(f"  -> Collected {len(records)}/{target_count} Mandarin entity samples.")
    return records


def harvest_voice_code_bench(
    target_count: int, client: httpx.Client
) -> list[SampleRecord]:
    log(
        f"[Slice 3B/5] Fetching besimple-ai/voice-code-bench (strict ITN & codes, target={target_count})..."
    )
    meta_url = (
        f"{HF_RESOLVE_BASE}/besimple-ai/voice-code-bench/resolve/main/"
        "data/metadata.jsonl"
    )
    resp = get_with_retry(client, meta_url)

    records: list[SampleRecord] = []
    for line in resp.text.splitlines():
        if len(records) >= target_count:
            break
        if not line.strip():
            continue
        row = json.loads(line)
        transcripts = row.get("transcripts") or {}
        canonical = str(transcripts.get("canonical") or "").strip()
        acoustic_txt = str(transcripts.get("acoustic") or canonical).strip()
        file_name = str(row.get("file_name") or "").strip()
        if not canonical or not file_name:
            continue

        ent_objs = row.get("entities") or []
        entities: list[str] = []
        require_itn: list[str] = []
        for ent in ent_objs:
            if isinstance(ent, dict):
                can_val = str(ent.get("canonical") or "").strip()
                aco_val = str(ent.get("acoustic") or "").strip()
                if can_val:
                    entities.append(can_val)
                    if aco_val and can_val.lower() != aco_val.lower():
                        require_itn.append(can_val)

        audio_rel = file_name if file_name.startswith("data/") else f"data/{file_name}"
        audio_url = (
            f"{HF_RESOLVE_BASE}/besimple-ai/voice-code-bench/resolve/main/{audio_rel}"
        )
        audio_resp = get_with_retry(client, audio_url)
        wav_bytes = transcode_to_16k_mono_pcm(audio_resp.content)
        dur_ms = wav_duration_ms(wav_bytes)
        if dur_ms > 75000:
            continue

        picked_idx = len(records)
        spk_info = row.get("speaker") or {}
        spk_id = str(
            spk_info.get("id") if isinstance(spk_info, dict) else f"vcb_{picked_idx}"
        )
        domain = str(row.get("domain") or "enterprise_voice_agent")

        records.append(
            SampleRecord(
                sample_id=f"en_voicecode_{picked_idx + 1:03d}",
                tier="tier0_smoke" if picked_idx < 2 else "tier1_golden",
                slice_id="entity_and_itn",
                subslice_id="en_strict_itn",
                wav_bytes=wav_bytes,
                language="en",
                ref_formatted=canonical,
                ref_spoken=strip_basic_punctuation(acoustic_txt).lower(),
                entities=entities[:10],
                require_itn=require_itn[:10],
                domain=f"voice_agent_{domain}",
                acoustic="office_mic",
                phenomena=["itn_strict", "alphanumeric_codes", "named_entities"],
                speaker_id=f"vcb_{spk_id}",
                source_dataset="besimple-ai/voice-code-bench",
            )
        )

    if len(records) != target_count:
        raise RuntimeError(
            f"Expected {target_count} VoiceCodeBench samples, got {len(records)}"
        )
    log(f"  -> Collected {len(records)}/{target_count} strict ITN & alphanumeric samples.")
    return records


# ---------------------------------------------------------------------------
# Slice 4: Google FLEURS Multilingual Parallel Sentences (TSV + Range tar.gz)
# ---------------------------------------------------------------------------


def harvest_multilingual_fleurs(
    per_lang: int, client: httpx.Client
) -> list[SampleRecord]:
    lang_specs = [
        ("cmn_hans_cn", "zh", 2),
        ("ja_jp", "ja", 0),
        ("fr_fr", "fr", 0),
        ("es_419", "es", 0),
    ]
    records: list[SampleRecord] = []

    for fleurs_cfg, iso_lang, smoke_n in lang_specs:
        log(
            f"[Slice 4/5] Fetching google/fleurs ({fleurs_cfg} -> {iso_lang}, target={per_lang})..."
        )
        tsv_url = f"{HF_RESOLVE_BASE}/google/fleurs/resolve/main/data/{fleurs_cfg}/test.tsv"
        tsv_resp = get_with_retry(client, tsv_url)
        meta_by_filename: dict[str, tuple[str, str, str]] = {}
        for line in tsv_resp.text.splitlines():
            cols = line.split("\t")
            if len(cols) >= 4:
                utt_id, fname, raw_tr, norm_tr = (
                    cols[0].strip(),
                    cols[1].strip(),
                    cols[2].strip(),
                    cols[3].strip(),
                )
                if fname and raw_tr:
                    meta_by_filename[fname] = (utt_id, raw_tr, norm_tr or raw_tr)

        tgz_url = f"{HF_RESOLVE_BASE}/google/fleurs/resolve/main/data/{fleurs_cfg}/audio/test.tar.gz"
        range_bytes = max(8, per_lang * 2) * 1024 * 1024
        tgz_resp = get_with_retry(
            client, tgz_url, headers={"Range": f"bytes=0-{range_bytes - 1}"}
        )
        decompressor = zlib.decompressobj(16 + zlib.MAX_WBITS)
        raw_tar = decompressor.decompress(tgz_resp.content)

        picked = 0
        try:
            with tarfile.open(fileobj=io.BytesIO(raw_tar), mode="r:") as tf:
                for member in tf:
                    if picked >= per_lang:
                        break
                    if not member.isfile() or not member.name.endswith(".wav"):
                        continue
                    if member.offset_data + member.size > len(raw_tar):
                        break
                    fname = Path(member.name).name
                    meta = meta_by_filename.get(fname)
                    if not meta:
                        continue
                    utt_id, formatted, spoken_raw = meta
                    extracted = tf.extractfile(member)
                    if extracted is None:
                        continue
                    wav_bytes = transcode_to_16k_mono_pcm(extracted.read())
                    dur_ms = wav_duration_ms(wav_bytes)
                    if dur_ms < 2000 or dur_ms > 30000:
                        continue

                    records.append(
                        SampleRecord(
                            sample_id=f"multi_fleurs_{iso_lang}_{picked + 1:03d}",
                            tier="tier0_smoke" if picked < smoke_n else "tier1_golden",
                            slice_id="multilingual_parallel",
                            subslice_id=f"fleurs_{iso_lang}",
                            wav_bytes=wav_bytes,
                            language=iso_lang,
                            ref_formatted=formatted,
                            ref_spoken=strip_basic_punctuation(spoken_raw).lower(),
                            domain="encyclopedic_parallel",
                            acoustic="clean_read",
                            phenomena=["multilingual_parallel"],
                            speaker_id=f"fleurs_{iso_lang}_{utt_id}_{picked}",
                            source_dataset=f"google/fleurs:{fleurs_cfg}",
                        )
                    )
                    picked += 1
        except tarfile.ReadError:
            pass

        if picked != per_lang:
            raise RuntimeError(f"Expected {per_lang} FLEURS {iso_lang} samples, got {picked}")
        log(f"  -> Collected {picked}/{per_lang} FLEURS {iso_lang} samples.")

    return records


# ---------------------------------------------------------------------------
# Slice 5: Non-Speech Anti-Hallucination Redlines & ~60s Earnings-22 Clips
# ---------------------------------------------------------------------------


def synthesize_ffmpeg_fixture(
    src_expr: str, duration_sec: int, af_expr: str | None = None
) -> bytes:
    if src_expr.startswith("anoisesrc=") and "seed=" not in src_expr:
        src_expr = f"{src_expr}:seed=42"
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        src_expr,
        *(["-af", af_expr] if af_expr else []),
        "-t",
        str(duration_sec),
        "-ac",
        "1",
        "-ar",
        str(TARGET_SR),
        "-f",
        "s16le",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True, check=True)
    return pcm16_to_canonical_wav(proc.stdout)


def concatenate_pcm_wavs(wav_list: list[bytes], pause_ms: int = 200) -> bytes:
    pause_samples = np.zeros(int(TARGET_SR * pause_ms / 1000), dtype=np.int16)
    segments: list[np.ndarray] = []
    for idx, wb in enumerate(wav_list):
        pcm, _ = sf.read(io.BytesIO(wb), dtype="int16")
        segments.append(pcm)
        if idx < len(wav_list) - 1:
            segments.append(pause_samples)
    merged = np.concatenate(segments)
    out = io.BytesIO()
    sf.write(out, merged, TARGET_SR, format="WAV", subtype="PCM_16")
    return transcode_to_16k_mono_pcm(out.getvalue())


def harvest_60s_earnings22_clips(
    target_count: int, client: httpx.Client
) -> list[SampleRecord]:
    log(
        f"[Slice 5B/5] Fetching distil-whisper/earnings22 (chunked/test -> {target_count} ~60s clips)..."
    )
    records: list[SampleRecord] = []
    buf_wavs: list[bytes] = []
    buf_texts: list[str] = []
    acc_ms = 0

    for row in iter_hf_rows(
        client, "distil-whisper/earnings22", "chunked", "test", page_size=40, max_rows=300
    ):
        if len(records) >= target_count:
            break
        txt = str(row.get("transcription") or row.get("text") or "").strip()
        if len(txt) < 12:
            continue
        wb = download_row_audio_wav(client, row["audio"])
        dms = wav_duration_ms(wb)
        if dms < 1200:
            continue

        buf_wavs.append(wb)
        buf_texts.append(txt)
        acc_ms += dms + 200
        if acc_ms >= 58000:
            merged_wav = concatenate_pcm_wavs(buf_wavs, pause_ms=200)
            merged_raw = " ".join(buf_texts)
            merged_spoken = strip_basic_punctuation(merged_raw).lower()
            idx = len(records) + 1
            records.append(
                SampleRecord(
                    sample_id=f"en_earnings22_long60s_{idx:02d}",
                    tier="tier1_golden",
                    slice_id="redline_and_longform",
                    subslice_id="longform_chunking_60s",
                    wav_bytes=merged_wav,
                    language="en",
                    ref_formatted=merged_raw,
                    ref_spoken=merged_spoken,
                    domain="financial_earnings_call",
                    acoustic="teleconference",
                    phenomena=["longform_chunk_boundary", "over_30s", "reconstituted_60s"],
                    speaker_id=f"earnings22_call_{idx:02d}",
                    source_dataset="distil-whisper/earnings22:chunked",
                )
            )
            buf_wavs, buf_texts, acc_ms = [], [], 0

    if len(records) != target_count:
        raise RuntimeError(
            f"Expected {target_count} Earnings-22 ~60s clips, got {len(records)}"
        )
    log(f"  -> Built {len(records)}/{target_count} ~60s chunk-boundary clips.")
    return records


def build_redline_and_longform_fixtures(
    non_speech_count: int, longform_count: int, client: httpx.Client
) -> list[SampleRecord]:
    log(
        f"[Slice 5A/5] Synthesizing {non_speech_count} non-speech anti-hallucination fixtures via ffmpeg..."
    )
    all_fixture_specs: list[tuple[str, str, str | None, int, str, str, bool]] = [
        ("fixture_silence_15s_01", f"anullsrc=r={TARGET_SR}:cl=mono", None, 15, "digital_silence", "zero_speech", True),
        ("fixture_silence_32s_02", f"anullsrc=r={TARGET_SR}:cl=mono", None, 32, "digital_silence_over30s", "zero_speech", True),
        ("fixture_noise_pink_15s_03", f"anoisesrc=r={TARGET_SR}:c=pink:a=0.020:seed=101", None, 15, "stationary_pink_noise", "zero_speech", True),
        ("fixture_noise_white_32s_04", f"anoisesrc=r={TARGET_SR}:c=white:a=0.030:seed=102", None, 32, "stationary_white_noise_over30s", "zero_speech", True),
        ("fixture_ambience_mains_hum_15s_05", f"sine=frequency=50:sample_rate={TARGET_SR}", "volume=0.04", 15, "mains_hum_50hz", "non_speech_music_hum", True),
        ("fixture_ambience_hold_tone_20s_06", f"sine=frequency=440:sample_rate={TARGET_SR}", "tremolo=f=2:d=0.8,volume=0.08", 20, "hold_tone_pulsed", "non_speech_music_hum", False),
        ("fixture_ambience_hvac_rumble_33s_07", f"anoisesrc=r={TARGET_SR}:c=pink:a=0.03:seed=103", "lowpass=f=400", 33, "hvac_rumble_33s", "zero_speech", False),
        ("fixture_silence_10s_08", f"anullsrc=r={TARGET_SR}:cl=mono", None, 10, "digital_silence", "zero_speech", False),
        ("fixture_silence_25s_09", f"anullsrc=r={TARGET_SR}:cl=mono", None, 25, "digital_silence", "zero_speech", False),
        ("fixture_silence_35s_10", f"anullsrc=r={TARGET_SR}:cl=mono", None, 35, "digital_silence_over30s", "zero_speech", False),
        ("fixture_noise_pink_20s_11", f"anoisesrc=r={TARGET_SR}:c=pink:a=0.040:seed=104", None, 20, "stationary_pink_noise", "zero_speech", False),
        ("fixture_noise_white_15s_12", f"anoisesrc=r={TARGET_SR}:c=white:a=0.010:seed=105", None, 15, "stationary_white_noise", "zero_speech", False),
        ("fixture_noise_brown_25s_13", f"anoisesrc=r={TARGET_SR}:c=brown:a=0.050:seed=106", None, 25, "stationary_brown_noise", "zero_speech", False),
        ("fixture_ambience_dial_tone_12s_14", f"sine=frequency=350:sample_rate={TARGET_SR}", "volume=0.06", 12, "dial_tone_sim", "non_speech_music_hum", False),
        ("fixture_ambience_chime_25s_15", f"sine=frequency=523:sample_rate={TARGET_SR}", "apulsator=hz=0.5,volume=0.07", 25, "waiting_chime", "non_speech_music_hum", False),
    ]

    records: list[SampleRecord] = []
    for sid, src_expr, af_expr, dur_s, ac_tag, phenom, is_smoke in all_fixture_specs[:non_speech_count]:
        wb = synthesize_ffmpeg_fixture(src_expr, dur_s, af_expr)
        records.append(
            SampleRecord(
                sample_id=sid,
                tier="tier0_smoke" if is_smoke else "tier1_golden",
                slice_id="redline_and_longform",
                subslice_id="redline_nonspeech",
                wav_bytes=wb,
                language="none",
                ref_formatted="",
                ref_spoken="",
                is_non_speech_fixture=True,
                domain="adversarial_fixture",
                acoustic=ac_tag,
                phenomena=["hallucination_guard", phenom],
                speaker_id="__fixture__",
                source_dataset="synthetic:ffmpeg_lavfi",
            )
        )
    log(f"  -> Synthesized {len(records)}/{non_speech_count} non-speech fixtures.")
    records.extend(harvest_60s_earnings22_clips(longform_count, client))
    return records


# ---------------------------------------------------------------------------
# Taxonomy Indexing, Multi-Dataset Catalog Registration & RIFF Verifier
# ---------------------------------------------------------------------------


def build_taxonomy_index(entries: list[dict[str, Any]]) -> dict[str, Any]:
    axes: dict[str, dict[str, list[str]]] = {
        "byTier": {},
        "bySlice": {},
        "bySubslice": {},
        "byLanguage": {},
        "byDomain": {},
        "byAcoustic": {},
        "byPhenomenon": {},
        "special": {
            "mfaWordAligned": [],
            "nonSpeechFixtures": [],
            "speechOnly": [],
            "hasEntities": [],
            "over30s": [],
        },
    }

    for item in entries:
        sid = item["sampleId"]
        tier = item["tier"]
        lang = item["groundTruth"]["language"]
        is_ns = item["groundTruth"]["isNonSpeechFixture"]
        ents = item["groundTruth"].get("entities") or []
        dur_ms = item["audio"]["durationMs"]
        tags = item["tags"]

        axes["byTier"].setdefault(tier, []).append(sid)
        axes["bySlice"].setdefault(tags["slice"], []).append(sid)
        axes["bySubslice"].setdefault(tags["subslice"], []).append(sid)
        axes["byLanguage"].setdefault(lang, []).append(sid)
        axes["byDomain"].setdefault(tags["domain"], []).append(sid)
        axes["byAcoustic"].setdefault(tags["acoustic"], []).append(sid)
        for ph in tags.get("phenomena", []):
            axes["byPhenomenon"].setdefault(ph, []).append(sid)

        if item["wordAlignments"]:
            axes["special"]["mfaWordAligned"].append(sid)
        if is_ns:
            axes["special"]["nonSpeechFixtures"].append(sid)
        else:
            axes["special"]["speechOnly"].append(sid)
        if ents:
            axes["special"]["hasEntities"].append(sid)
        if dur_ms > 30000:
            axes["special"]["over30s"].append(sid)

    summary_counts = {
        axis: {k: len(v) for k, v in mapping.items()}
        for axis, mapping in axes.items()
    }
    return {"counts": summary_counts, "index": axes}


def verify_dataset_directory(dataset_dir: Path) -> dict[str, Any]:
    card_path = dataset_dir / "dataset.json"
    manifest_path = dataset_dir / "manifest.jsonl"
    if not card_path.exists() or not manifest_path.exists():
        raise FileNotFoundError(f"Missing dataset.json or manifest.jsonl in {dataset_dir}")

    card = json.loads(card_path.read_text(encoding="utf-8"))
    actual_manifest_sha = hashlib.sha256(manifest_path.read_bytes()).hexdigest()
    if actual_manifest_sha != card["manifestSha256"]:
        raise ValueError(
            f"Manifest SHA-256 mismatch: expected {card['manifestSha256']}, got {actual_manifest_sha}"
        )

    lines = [ln for ln in manifest_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
    if len(lines) != card["sampleCount"]:
        raise ValueError(f"Sample count mismatch: card={card['sampleCount']}, lines={len(lines)}")

    seen_ids: set[str] = set()
    verified_audio_bytes = 0

    for idx, line in enumerate(lines, start=1):
        row = json.loads(line)
        sid = row["sampleId"]
        if sid in seen_ids:
            raise ValueError(f"Duplicate sampleId at line {idx}: {sid}")
        seen_ids.add(sid)

        wav_path = dataset_dir / row["audio"]["relativePath"]
        if not wav_path.exists():
            raise FileNotFoundError(f"Missing audio file for {sid}: {wav_path}")
        raw = wav_path.read_bytes()
        verified_audio_bytes += len(raw)

        sha = hashlib.sha256(raw).hexdigest()
        if sha != row["audio"]["sha256"]:
            raise ValueError(f"Audio SHA-256 mismatch for {sid}")

        if len(raw) < 44 or raw[:4] != b"RIFF" or raw[8:12] != b"WAVE":
            raise ValueError(f"Invalid RIFF/WAVE header for {sid}")
        offset = 12
        fmt_ok = False
        data_len = None
        while offset + 8 <= len(raw):
            cid = raw[offset : offset + 4]
            csize = struct.unpack_from("<I", raw, offset + 4)[0]
            body_start = offset + 8
            if cid == b"fmt ":
                audio_fmt, n_ch, s_rate, _, _, bits = struct.unpack_from(
                    "<HHIIHH", raw, body_start
                )
                if (audio_fmt, n_ch, s_rate, bits) != (1, 1, TARGET_SR, 16):
                    raise ValueError(
                        f"Non-canonical PCM format in {sid}: fmt={audio_fmt}, ch={n_ch}, sr={s_rate}, bits={bits}"
                    )
                fmt_ok = True
            elif cid == b"data":
                data_len = csize
                break
            offset = body_start + csize + (csize % 2)

        if not fmt_ok or data_len is None:
            raise ValueError(f"Missing fmt or data chunk in {sid}")

        calc_dur_ms = round(data_len / (TARGET_SR * 2) * 1000.0)
        if abs(calc_dur_ms - row["audio"]["durationMs"]) > 5:
            raise ValueError(
                f"Duration mismatch in {sid}: header_pcm={calc_dur_ms}ms vs manifest={row['audio']['durationMs']}ms"
            )

        prev_start = 0
        for w in row["wordAlignments"]:
            if not (0 <= w["startMs"] <= w["endMs"] <= row["audio"]["durationMs"] + 20):
                raise ValueError(f"Out-of-bounds wordAlignment in {sid}: {w}")
            if w["startMs"] < prev_start:
                raise ValueError(f"Non-monotonic wordAlignment in {sid}: {w}")
            prev_start = w["startMs"]

    return {
        "datasetId": card["datasetId"],
        "verifiedSamples": len(lines),
        "verifiedAudioMiB": round(verified_audio_bytes / (1024 * 1024), 2),
        "manifestSha256": actual_manifest_sha,
    }


def update_datasets_catalog(
    datasets_root: Path, dataset_dir: Path, card: dict[str, Any], taxonomy: dict[str, Any]
) -> Path:
    catalog_path = datasets_root / "catalog.json"
    if catalog_path.exists():
        catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    else:
        catalog = {"schemaVersion": "1.0.0", "updatedAt": "", "datasets": []}

    rel_dir = dataset_dir.resolve().relative_to(datasets_root.resolve()).as_posix()
    entry = {
        "datasetId": card["datasetId"],
        "name": card["name"],
        "version": card["version"],
        "relativeDir": rel_dir,
        "manifestSha256": card["manifestSha256"],
        "sampleCount": card["sampleCount"],
        "speechSampleCount": card["speechSampleCount"],
        "nonSpeechCount": card["nonSpeechCount"],
        "mfaWordAlignedSamples": card["mfaWordAlignedSamples"],
        "totalDurationMs": card["totalDurationMs"],
        "tiers": taxonomy["counts"]["byTier"],
        "slices": taxonomy["counts"]["bySlice"],
        "languages": taxonomy["counts"]["byLanguage"],
        "createdAt": card["createdAt"],
    }

    existing = [d for d in catalog.get("datasets", []) if d.get("datasetId") != card["datasetId"]]
    existing.append(entry)
    existing.sort(key=lambda d: d["datasetId"])
    catalog["datasets"] = existing
    catalog["updatedAt"] = datetime.now(timezone.utc).isoformat()

    catalog_path.write_text(
        json.dumps(catalog, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    return catalog_path


def write_dataset_bundle(
    records: list[SampleRecord],
    datasets_root: Path,
    dataset_id: str,
    name: str,
    version: str,
    description: str,
    use_shared_pool: bool = True,
) -> dict[str, Any]:
    out_dir = (datasets_root / dataset_id).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    shared_pool = (datasets_root / "_audio_pool").resolve() if use_shared_pool else None

    entries: list[dict[str, Any]] = []
    total_duration_ms = 0

    manifest_path = out_dir / "manifest.jsonl"
    with tempfile.NamedTemporaryFile(
        "w", encoding="utf-8", dir=out_dir, delete=False
    ) as tmp:
        for rec in records:
            entry = persist_sample(rec, out_dir, shared_pool_dir=shared_pool)
            entries.append(entry)
            total_duration_ms += entry["audio"]["durationMs"]
            tmp.write(json.dumps(entry, ensure_ascii=False) + "\n")
        tmp_path = Path(tmp.name)

    tmp_path.replace(manifest_path)
    manifest_sha256 = hashlib.sha256(manifest_path.read_bytes()).hexdigest()

    taxonomy = build_taxonomy_index(entries)
    (out_dir / "slices.json").write_text(
        json.dumps(taxonomy, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    speech_count = sum(1 for e in entries if not e["groundTruth"]["isNonSpeechFixture"])
    non_speech_count = len(entries) - speech_count
    mfa_count = sum(1 for e in entries if len(e["wordAlignments"]) > 0)

    dataset_card = {
        "datasetId": dataset_id,
        "name": name,
        "version": version,
        "description": description,
        "manifestFile": "manifest.jsonl",
        "slicesIndexFile": "slices.json",
        "manifestSha256": manifest_sha256,
        "sampleCount": len(entries),
        "speechSampleCount": speech_count,
        "nonSpeechCount": non_speech_count,
        "nonSpeechFixtureSamples": non_speech_count,
        "mfaWordAlignedSamples": mfa_count,
        "totalDurationMs": total_duration_ms,
        "audioFormat": "16000Hz_16bit_mono_pcm_wav",
        "alignerInfo": "Holger1997/LibriSpeech-Alignments (MFA) + 20ms RMS energy VAD",
        "tierBreakdown": taxonomy["counts"]["byTier"],
        "sliceBreakdown": taxonomy["counts"]["bySlice"],
        "subsliceBreakdown": taxonomy["counts"]["bySubslice"],
        "languageBreakdown": taxonomy["counts"]["byLanguage"],
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }
    (out_dir / "dataset.json").write_text(
        json.dumps(dataset_card, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    update_datasets_catalog(datasets_root, out_dir, dataset_card, taxonomy)
    verification = verify_dataset_directory(out_dir)
    return {"card": dataset_card, "verification": verification}


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build, index, and verify local multi-tier ASR benchmark datasets."
    )
    parser.add_argument(
        "--preset",
        choices=["baseline-100", "golden-200"],
        default="baseline-100",
        help="Sampling preset: baseline-100 (100 samples + derived smoke-16) or golden-200 (200 samples).",
    )
    parser.add_argument(
        "--datasets-root",
        type=Path,
        default=Path("./data/datasets"),
        help="Root directory holding catalog.json, _audio_pool/, and per-dataset folders.",
    )
    parser.add_argument(
        "--dataset-id",
        type=str,
        default=None,
        help="Optional custom datasetId override.",
    )
    parser.add_argument(
        "--also-derive-smoke",
        action="store_true",
        default=True,
        help="Also materialize a standalone smoke-v1.0 dataset (hard-linked audio) from tier0_smoke samples.",
    )
    parser.add_argument(
        "--verify-only",
        type=Path,
        default=None,
        help="Only run integrity verification on an existing dataset directory.",
    )
    args = parser.parse_args()

    if args.verify_only is not None:
        res = verify_dataset_directory(args.verify_only.resolve())
        log(json.dumps(res, indent=2, ensure_ascii=False))
        return

    ensure_ffmpeg()
    datasets_root = args.datasets_root.resolve()
    datasets_root.mkdir(parents=True, exist_ok=True)

    if args.preset == "baseline-100":
        dataset_id = args.dataset_id or "baseline-100-v1.0"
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
        dataset_id = args.dataset_id or "golden-200-v1.0"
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

    all_records: list[SampleRecord] = []
    with httpx.Client(timeout=30.0, follow_redirects=True) as client:
        all_records.extend(
            harvest_librispeech(cfg["libri_clean"], cfg["libri_other"], client)
        )
        all_records.extend(harvest_ascend_codeswitch(cfg["ascend"], client))
        all_records.extend(harvest_context_asr_mandarin(cfg["ctx_zh"], client))
        all_records.extend(harvest_voice_code_bench(cfg["vcb_en"], client))
        all_records.extend(
            harvest_multilingual_fleurs(cfg["fleurs_per_lang"], client)
        )
        all_records.extend(
            build_redline_and_longform_fixtures(
                cfg["non_speech"], cfg["longform"], client
            )
        )

    log(f"\nPersisting & verifying primary dataset '{dataset_id}' ({len(all_records)} samples)...")
    primary_res = write_dataset_bundle(
        records=all_records,
        datasets_root=datasets_root,
        dataset_id=dataset_id,
        name=name,
        version="1.0.0",
        description=desc,
        use_shared_pool=True,
    )

    if args.also_derive_smoke:
        smoke_records = [r for r in all_records if r.tier == "tier0_smoke"]
        log(
            f"Materializing standalone smoke dataset 'smoke-v1.0' ({len(smoke_records)} hard-linked samples)..."
        )
        write_dataset_bundle(
            records=smoke_records,
            datasets_root=datasets_root,
            dataset_id="smoke-v1.0",
            name="Speedo Tier-0 Fast Smoke & Red-Line Suite",
            version="1.0.0",
            description="Fast 20-second connectivity, code-switching, ITN, MFA latency, and silence/noise red-line suite.",
            use_shared_pool=True,
        )

    log("\n=== Dataset Build & Verification Summary ===")
    log(json.dumps(primary_res, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
