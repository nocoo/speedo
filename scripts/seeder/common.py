from __future__ import annotations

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
import urllib.request
import wave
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
    tier: str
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


def get_with_retry(
    client: httpx.Client,
    url: str,
    headers: dict[str, str] | None = None,
    retries: int = 6,
) -> httpx.Response:
    last_exc: Exception | None = None
    for attempt in range(retries):
        try:
            resp = client.get(url, headers=headers)
            if resp.status_code in (200, 206):
                return resp
            if resp.status_code == 404:
                return resp
            if resp.status_code == 429:
                retry_after = float(resp.headers.get("Retry-After") or (3.0 * (2**attempt)))
                time.sleep(min(30.0, retry_after))
                continue
            resp.raise_for_status()
        except Exception as exc:
            last_exc = exc
            time.sleep(min(20.0, 1.5 * (2**attempt)))
    raise RuntimeError(f"GET failed after {retries} retries for {url}: {last_exc}")


def iter_hf_rows(
    client: httpx.Client,
    dataset: str,
    config: str,
    split: str,
    page_size: int = 50,
    max_rows: int = 600,
    start_offset: int = 0,
) -> Iterator[dict[str, Any]]:
    offset = start_offset
    end_offset = start_offset + max_rows
    while offset < end_offset:
        length = min(page_size, end_offset - offset)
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


def stream_tar_members(
    url: str, timeout: float = 120.0
) -> Iterator[tuple[str, bytes]]:
    req = urllib.request.Request(url, headers={"User-Agent": "speedo-seeder/1.0"})
    resp = urllib.request.urlopen(req, timeout=timeout)
    try:
        with tarfile.open(fileobj=resp, mode="r|*") as tf:
            for member in tf:
                if not member.isfile():
                    continue
                extracted = tf.extractfile(member)
                if extracted is None:
                    continue
                yield member.name, extracted.read()
    finally:
        resp.close()


def ensure_ffmpeg() -> None:
    if shutil.which("ffmpeg") is None:
        raise RuntimeError("ffmpeg not found in PATH. Install via `brew install ffmpeg`.")


def pcm16_to_canonical_wav(pcm_bytes: bytes) -> bytes:
    # ffmpeg `-f wav pipe:1` writes 0xFFFFFFFF placeholder chunk sizes on non-seekable pipes;
    # emitting raw s16le and wrapping via `wave` guarantees exact RIFF/data sizes.
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(TARGET_SR)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


def transcode_to_16k_mono_pcm(
    raw_input_bytes: bytes, telephony_8k: bool = False
) -> bytes:
    af_args = ["-af", "aresample=8000,aresample=16000"] if telephony_8k else []
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        *af_args,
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


def download_row_audio_wav(
    client: httpx.Client, audio_field: Any, telephony_8k: bool = False
) -> bytes:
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
    return transcode_to_16k_mono_pcm(resp.content, telephony_8k=telephony_8k)


def wav_duration_ms(wav_bytes: bytes) -> int:
    with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
        frames = wf.getnframes()
        rate = wf.getframerate()
        return round(frames * 1000.0 / rate)


def trim_wav_bytes(wav_bytes: bytes, max_duration_ms: int) -> bytes:
    pcm, sr = sf.read(io.BytesIO(wav_bytes), dtype="int16")
    if pcm.ndim > 1:
        pcm = pcm[:, 0]
    max_frames = int(sr * max_duration_ms / 1000)
    if len(pcm) <= max_frames:
        return wav_bytes
    return pcm16_to_canonical_wav(pcm[:max_frames].astype(np.int16).tobytes())


def concatenate_pcm_wavs(wav_list: list[bytes], pause_ms: int = 200) -> bytes:
    pause_samples = (
        np.zeros(int(TARGET_SR * pause_ms / 1000), dtype=np.int16) if pause_ms > 0 else None
    )
    segments: list[np.ndarray] = []
    for idx, wb in enumerate(wav_list):
        pcm, _ = sf.read(io.BytesIO(wb), dtype="int16")
        if pcm.ndim > 1:
            pcm = pcm[:, 0]
        segments.append(pcm)
        if pause_samples is not None and idx < len(wav_list) - 1:
            segments.append(pause_samples)
    merged = np.concatenate(segments)
    return pcm16_to_canonical_wav(merged.astype(np.int16).tobytes())


def mix_audio_with_noise_snr(clean_wav: bytes, noise_wav: bytes, snr_db: float) -> bytes:
    clean_f, sr_c = sf.read(io.BytesIO(clean_wav), dtype="float32")
    noise_f, _ = sf.read(io.BytesIO(noise_wav), dtype="float32")
    if clean_f.ndim > 1:
        clean_f = clean_f.mean(axis=1)
    if noise_f.ndim > 1:
        noise_f = noise_f.mean(axis=1)
    if len(noise_f) == 0:
        return clean_wav
    if len(noise_f) < len(clean_f):
        repeats = (len(clean_f) // len(noise_f)) + 1
        noise_f = np.tile(noise_f, repeats)
    noise_f = noise_f[: len(clean_f)]

    rms_clean = float(np.sqrt(np.mean(np.square(clean_f)) + 1e-12))
    rms_noise = float(np.sqrt(np.mean(np.square(noise_f)) + 1e-12))
    target_noise_rms = rms_clean / (10.0 ** (snr_db / 20.0))
    scaled_noise = noise_f * (target_noise_rms / rms_noise)
    mixed = clean_f + scaled_noise
    peak = float(np.max(np.abs(mixed)))
    if peak > 0.98:
        mixed = mixed * (0.98 / peak)
    pcm16 = np.clip(np.round(mixed * 32767.0), -32768, 32767).astype(np.int16)
    return pcm16_to_canonical_wav(pcm16.tobytes())


def parse_wordvoice_alignments(
    raw_words: list[dict[str, Any]], duration_ms: int
) -> list[WordUnit]:
    units: list[WordUnit] = []
    prev_start = 0
    for item in raw_words:
        token = str(item.get("word") or "").strip()
        if not token:
            continue
        start_ms = max(prev_start, min(duration_ms, round(float(item["start"]) * 1000)))
        end_ms = max(start_ms, min(duration_ms, round(float(item["end"]) * 1000)))
        prev_start = start_ms
        units.append(WordUnit(unit=token, start_ms=start_ms, end_ms=end_ms))
    return units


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
    aligner_info: str = "Holger1997/LibriSpeech-Alignments (MFA) + 20ms RMS energy VAD",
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
        "alignerInfo": aligner_info,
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
