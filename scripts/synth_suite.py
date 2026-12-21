#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "httpx>=0.27.0",
#   "numpy>=1.26.0",
#   "scipy>=1.13.0",
#   "soundfile>=0.12.1",
#   "websockets>=13.0",
# ]
# ///
"""
Deterministic Declarative Compiler for Speedo Synthetic ASR Readiness Suites.

Commands:
  uv run scripts/synth_suite.py validate --repo ~/workspace/work/teams/teams-eval-cases
  uv run scripts/synth_suite.py plan     --repo ~/workspace/work/teams/teams-eval-cases
  uv run scripts/synth_suite.py build    --repo ~/workspace/work/teams/teams-eval-cases --workers 6
  uv run scripts/synth_suite.py verify   --repo ~/workspace/work/teams/teams-eval-cases
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import http.client
import io
import json
import math
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import wave
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
import numpy as np
import soundfile as sf
import websockets.sync.client
from scipy import signal

sys.path.insert(0, str(Path(__file__).resolve().parent))
from seeder.common import (
    TARGET_SR,
    build_taxonomy_index,
    log,
    pcm16_to_canonical_wav,
    strip_basic_punctuation,
    update_datasets_catalog,
    verify_dataset_directory,
)

DEFAULT_TTS_MODEL = "gemini-3.8-flash-tts"
GEMINI_TTS_MODEL_POOL = (
    "gemini-3.8-flash-tts",
    "gemini-3.8-flash-lite-tts",
    "gemini-3.1-flash-tts-preview",
    "gemini-2.5-pro-preview-tts",
    "gemini-2.5-flash-preview-tts",
    "gemini-2.5-flash-native-audio-latest",
    "gemini-2.5-flash-native-audio-preview-12-2025",
)
SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{1,79}$")
BRACKET_DIRECTION_RE = re.compile(r"\[(?:pause|sigh|laugh|whisper|shout|music|applause)\]", re.I)


DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"


def load_gemini_api_endpoints() -> list[tuple[str, str, str]]:
    """Resolve configured Gemini endpoints aligned with Speedo resolveGeminiCredentials + system0."""
    candidates: list[tuple[str, str, str]] = []
    seen_keys: set[str] = set()

    def add_candidate(label: str, key: str, base_url: str | None = None) -> None:
        clean_key = key.strip()
        if not clean_key or clean_key in seen_keys:
            return
        seen_keys.add(clean_key)
        clean_url = (base_url or DEFAULT_GEMINI_BASE_URL).strip().rstrip("/") or DEFAULT_GEMINI_BASE_URL
        candidates.append((label, clean_key, clean_url))

    env_url = os.environ.get("GEMINI_BASE_URL", "").strip()
    add_candidate("env", os.environ.get("GEMINI_API_KEY", ""), env_url or None)

    speedo_home = os.environ.get("SPEEDO_DATA_DIR") or os.environ.get("SPEEDO_HOME")
    app_db = (Path(speedo_home).expanduser() if speedo_home else (Path.home() / ".speedo")) / "app.sqlite"
    if app_db.is_file():
        try:
            conn = sqlite3.connect(f"file:{app_db}?mode=ro", uri=True)
            try:
                row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'primary'").fetchone()
                if row and row[0]:
                    gem = (json.loads(row[0]) or {}).get("gemini") or {}
                    add_candidate("speedo", str(gem.get("apiKey") or ""), str(gem.get("baseUrl") or "") or env_url or None)
            finally:
                conn.close()
        except Exception:
            pass

    magpie_path = Path.home() / ".config/magpie/providers.json"
    if magpie_path.is_file():
        try:
            parsed = json.loads(magpie_path.read_text(encoding="utf-8"))
            items = parsed if isinstance(parsed, list) else (parsed.get("providers") or [] if isinstance(parsed, dict) else [])
            dict_items = [it for it in items if isinstance(it, dict) and isinstance(it.get("key"), str)]
            google_item = next(
                (it for it in dict_items if it.get("id") == "google"),
                next((it for it in dict_items if isinstance(it.get("gemini"), str)), None),
            )
            if google_item:
                add_candidate(
                    "magpie",
                    google_item["key"],
                    google_item.get("gemini") if isinstance(google_item.get("gemini"), str) else None,
                )
        except Exception:
            pass

    sys0_path = Path.home() / ".config/system0/image-generation.json"
    if sys0_path.is_file():
        try:
            nb = (json.loads(sys0_path.read_text(encoding="utf-8")) or {}).get("nanoBanana") or {}
            add_candidate("system0", str(nb.get("apiKey") or ""), env_url or None)
        except Exception:
            pass

    if not candidates:
        raise RuntimeError(
            "Missing Gemini API key across GEMINI_API_KEY, ~/.speedo/app.sqlite, "
            "~/.config/magpie/providers.json, and ~/.config/system0/image-generation.json"
        )
    return candidates


def default_cache_dir() -> Path:
    speedo_home = os.environ.get("SPEEDO_DATA_DIR") or os.environ.get("SPEEDO_HOME")
    base = Path(speedo_home).expanduser() if speedo_home else (Path.home() / ".speedo")
    return (base / "synth-cache").resolve()


def default_tts_script() -> Path:
    candidates = [
        Path.home() / ".agents/skills/system0-speech-generation-gemini/scripts/generate.py",
        Path.home() / "workspace/personal/system/system0/skills/system0-speech-generation-gemini/scripts/generate.py",
    ]
    for c in candidates:
        if c.is_file():
            return c.resolve()
    raise FileNotFoundError("Cannot locate system0-speech-generation-gemini/scripts/generate.py")


def atomic_write_bytes(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
        tmp.write(data)
        tmp_path = Path(tmp.name)
    os.replace(tmp_path, target)


def atomic_write_json(target: Path, payload: Any) -> None:
    text = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    atomic_write_bytes(target, text.encode("utf-8"))


def canonical_digest(payload: dict[str, Any]) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def load_blueprints(repo_root: Path, suite_filter: set[str] | None = None) -> dict[str, Any]:
    bp_dir = (repo_root / "blueprints").resolve()
    personas_path = bp_dir / "personas.json"
    if not personas_path.is_file():
        raise FileNotFoundError(f"Missing personas blueprint: {personas_path}")
    personas = json.loads(personas_path.read_text(encoding="utf-8")).get("personas", {})

    domains: dict[str, dict[str, Any]] = {}
    domains_dir = bp_dir / "domains"
    if domains_dir.is_dir():
        for p in sorted(domains_dir.glob("*.json")):
            d = json.loads(p.read_text(encoding="utf-8"))
            domains[d["domainId"]] = d

    suites: list[dict[str, Any]] = []
    suites_dir = bp_dir / "suites"
    if not suites_dir.is_dir():
        raise FileNotFoundError(f"Missing suites blueprint directory: {suites_dir}")
    for p in sorted(suites_dir.glob("*.json")):
        s = json.loads(p.read_text(encoding="utf-8"))
        if suite_filter and s["datasetId"] not in suite_filter:
            continue
        suites.append(s)

    if not suites:
        raise ValueError("No matching suite blueprints found.")

    lock_path = bp_dir / "takes.lock.json"
    takes_lock = (
        json.loads(lock_path.read_text(encoding="utf-8"))
        if lock_path.is_file()
        else {"schemaVersion": "1.0.0", "takes": {}}
    )

    return {
        "bpDir": bp_dir,
        "personas": personas,
        "domains": domains,
        "suites": suites,
        "lockPath": lock_path,
        "takesLock": takes_lock,
    }


def resolve_tts_style(
    persona: dict[str, Any],
    cue_style: str | None,
    text: str,
    domains: dict[str, dict[str, Any]],
    domain_id: str | None,
) -> str:
    parts: list[str] = []
    base = str(persona.get("baseStyle") or "").strip()
    if base:
        parts.append(base.rstrip(".") + ".")
    if cue_style and cue_style.strip():
        parts.append(cue_style.strip().rstrip(".") + ".")

    hints: list[str] = []
    candidate_domains = [domains[domain_id]] if (domain_id and domain_id in domains) else list(domains.values())
    text_lower = text.lower()
    seen_canon: set[str] = set()
    for dom in candidate_domains:
        for term in dom.get("terms", []):
            canon = str(term.get("canonical") or "").strip()
            hint = str(term.get("pronunciationHint") or "").strip()
            if canon and hint and canon.lower() not in seen_canon and canon.lower() in text_lower:
                seen_canon.add(canon.lower())
                hints.append(hint)
    if hints:
        parts.append("Pronunciation guide: " + "; ".join(hints[:8]) + ".")
    parts.append("Deliver natural, isolated human speech without background music.")
    return " ".join(parts)


def collect_dry_requests_for_suite(
    suite: dict[str, Any],
    personas: dict[str, Any],
    domains: dict[str, dict[str, Any]],
    tts_model: str,
) -> tuple[dict[str, dict[str, Any]], list[str]]:
    """Validate a suite blueprint and collect deduplicated dry TTS stem specs keyed by stemKey."""
    errors: list[str] = []
    did = suite.get("datasetId", "<missing>")
    if not SAFE_ID_RE.match(did):
        errors.append(f"Invalid datasetId '{did}'")

    stem_specs: dict[str, dict[str, Any]] = {}
    declared_stems: dict[str, dict[str, Any]] = {}

    for st in suite.get("stems", []):
        sid = st.get("stemId", "")
        if not SAFE_ID_RE.match(sid):
            errors.append(f"[{did}] Invalid stemId '{sid}'")
            continue
        if sid in declared_stems:
            errors.append(f"[{did}] Duplicate stemId '{sid}'")
            continue
        pid = st.get("personaId", "")
        if pid not in personas:
            errors.append(f"[{did}] Unknown personaId '{pid}' in stem '{sid}'")
            continue
        txt = str(st.get("text") or "").strip()
        if not txt or BRACKET_DIRECTION_RE.search(txt):
            errors.append(f"[{did}] Empty or stage-direction-polluted text in stem '{sid}'")
            continue
        dom_id = st.get("domainId")
        if dom_id and dom_id not in domains:
            errors.append(f"[{did}] Unknown domainId '{dom_id}' in stem '{sid}'")
        persona = personas[pid]
        style = resolve_tts_style(persona, st.get("cueStyle"), txt, domains, dom_id)
        req_payload = {
            "v": 1,
            "model": tts_model,
            "voice": persona["voice"],
            "style": style,
            "text": txt,
        }
        digest = canonical_digest(req_payload)
        spec = {**req_payload, "digest": digest, "label": f"{did}:stem:{sid}"}
        declared_stems[sid] = spec
        stem_specs[digest] = spec

    seen_sample_ids: set[str] = set()
    for sp in suite.get("samples", []):
        sid = sp.get("sampleId", "")
        if not SAFE_ID_RE.match(sid):
            errors.append(f"[{did}] Invalid sampleId '{sid}'")
            continue
        if sid in seen_sample_ids:
            errors.append(f"[{did}] Duplicate sampleId '{sid}'")
            continue
        seen_sample_ids.add(sid)

        if sp.get("tier") not in ("tier0_smoke", "tier1_golden", "tier2_stress"):
            errors.append(f"[{did}:{sid}] Invalid tier '{sp.get('tier')}'")

        txt = str(sp.get("text") or "").strip()
        if not txt or BRACKET_DIRECTION_RE.search(txt):
            errors.append(f"[{did}:{sid}] Empty or stage-direction-polluted text")

        for ent in sp.get("entities", []):
            if str(ent).lower() not in txt.lower():
                errors.append(f"[{did}:{sid}] Entity '{ent}' not found in sample text '{txt}'")

        dom_id = sp.get("domainId")
        if dom_id and dom_id not in domains:
            errors.append(f"[{did}:{sid}] Unknown domainId '{dom_id}'")
        elif dom_id:
            for term in domains[dom_id].get("terms", []):
                hint = str(term.get("pronunciationHint") or "").strip()
                if hint and len(hint) > 10 and hint.lower() in txt.lower():
                    errors.append(f"[{did}:{sid}] Pronunciation hint leaked into text: '{hint}'")

        probe_cfg = sp.get("probeContract") or {}
        for ft in probe_cfg.get("forbiddenTranslations") or []:
            ft_clean = str(ft).strip()
            if ft_clean and ft_clean.lower() in txt.lower():
                errors.append(
                    f"[{did}:{sid}] forbiddenTranslations term '{ft_clean}' appears verbatim in sample text"
                )

        recipe = sp.get("recipe") or {"kind": "clean_dry"}
        rkind = recipe.get("kind", "clean_dry")
        if rkind in ("clean_dry", "meeting_bandpass", "bg_speech_sir", "hard_acoustic"):
            fg_stem_id = recipe.get("fgStemId")
            if fg_stem_id:
                if fg_stem_id not in declared_stems:
                    errors.append(f"[{did}:{sid}] Missing fgStemId '{fg_stem_id}'")
            else:
                pid = sp.get("personaId", "")
                if pid not in personas:
                    errors.append(f"[{did}:{sid}] Unknown personaId '{pid}'")
                else:
                    persona = personas[pid]
                    style = resolve_tts_style(persona, sp.get("cueStyle"), txt, domains, dom_id)
                    req_payload = {
                        "v": 1,
                        "model": tts_model,
                        "voice": persona["voice"],
                        "style": style,
                        "text": txt,
                    }
                    digest = canonical_digest(req_payload)
                    sp["_inlineDigest"] = digest
                    stem_specs.setdefault(digest, {**req_payload, "digest": digest, "label": f"{did}:{sid}"})

            if rkind == "bg_speech_sir" or (rkind == "hard_acoustic" and recipe.get("bgStemId")):
                bg_id = recipe.get("bgStemId", "")
                if bg_id not in declared_stems:
                    errors.append(f"[{did}:{sid}] Missing bgStemId '{bg_id}'")
                if fg_stem_id and fg_stem_id == bg_id:
                    errors.append(f"[{did}:{sid}] fgStemId and bgStemId cannot be identical")
        elif rkind == "silence_keepalive":
            for k in ("partAStemId", "partBStemId"):
                ref_id = recipe.get(k, "")
                if ref_id not in declared_stems:
                    errors.append(f"[{did}:{sid}] Missing {k} '{ref_id}'")
        elif rkind == "multi_speaker_turns":
            turns = recipe.get("turns") or []
            if len(turns) < 2:
                errors.append(f"[{did}:{sid}] multi_speaker_turns requires >= 2 turns")
            for t in turns:
                ref_id = t.get("stemId", "")
                if ref_id not in declared_stems:
                    errors.append(f"[{did}:{sid}] Missing turn stemId '{ref_id}'")
        else:
            errors.append(f"[{did}:{sid}] Unsupported recipe kind '{rkind}'")

    for preset_name, preset_cfg in (suite.get("derivedSuites") or {}).items():
        pids = preset_cfg.get("sampleIds") or []
        if len(pids) != len(set(pids)):
            errors.append(f"[{did}] Duplicate sampleIds in derivedSuite '{preset_name}'")
        missing_pids = [x for x in pids if x not in seen_sample_ids]
        if missing_pids:
            errors.append(f"[{did}] Unknown sampleIds in derivedSuite '{preset_name}': {missing_pids[:5]}")

    suite["_declaredStems"] = declared_stems
    return stem_specs, errors


def decode_and_normalize_stem_16k(raw_wav_bytes: bytes) -> np.ndarray:
    """Decode arbitrary sample-rate WAV to 16kHz mono float32, trim dead edges, and normalize active speech RMS."""
    audio, sr = sf.read(io.BytesIO(raw_wav_bytes), dtype="float32", always_2d=True)
    mono = np.mean(audio, axis=1)
    if sr != TARGET_SR:
        g = math.gcd(int(sr), TARGET_SR)
        mono = signal.resample_poly(mono, TARGET_SR // g, int(sr) // g).astype(np.float32)

    # Remove DC offset
    mono = mono - float(np.mean(mono))

    # Frame energy edge trim (-48 dBFS threshold with 100ms margin)
    win = int(TARGET_SR * 0.02)
    if len(mono) > win * 4:
        n_frames = len(mono) // win
        frames = mono[: n_frames * win].reshape(n_frames, win)
        rms_db = 20.0 * np.log10(np.sqrt(np.mean(frames * frames, axis=1)) + 1e-9)
        active_idx = np.where(rms_db > -46.0)[0]
        if len(active_idx) > 0:
            pad_samples = int(TARGET_SR * 0.10)
            start_s = max(0, int(active_idx[0]) * win - pad_samples)
            end_s = min(len(mono), int(active_idx[-1] + 1) * win + pad_samples)
            mono = mono[start_s:end_s]

    # Active speech RMS normalization to -18.5 dBFS (~ -16 LUFS) with soft peak ceiling at -1.2 dBFS
    active_rms = active_speech_rms(mono)
    target_rms = 10.0 ** (-18.5 / 20.0)
    if active_rms > 1e-5:
        gain = min(6.0, target_rms / active_rms)
        mono = mono * gain

    peak = float(np.max(np.abs(mono))) if len(mono) > 0 else 0.0
    ceiling = 10.0 ** (-1.2 / 20.0)
    if peak > ceiling:
        mono = mono * (ceiling / peak)

    # 12ms cosine edge fades to prevent splice clicks
    fade_n = min(int(TARGET_SR * 0.012), len(mono) // 4)
    if fade_n > 4:
        ramp = np.linspace(0.0, 1.0, fade_n, dtype=np.float32)
        mono[:fade_n] *= ramp
        mono[-fade_n:] *= ramp[::-1]

    return mono.astype(np.float32)


def active_speech_rms(mono: np.ndarray) -> float:
    win = int(TARGET_SR * 0.02)
    n_frames = len(mono) // win
    if n_frames < 2:
        return float(np.sqrt(np.mean(mono * mono) + 1e-12))
    frames = mono[: n_frames * win].reshape(n_frames, win)
    f_rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    thresh = max(10.0 ** (-45.0 / 20.0), float(np.percentile(f_rms, 25)) * 1.5)
    voiced = f_rms[f_rms >= thresh]
    if len(voiced) == 0:
        return float(np.mean(f_rms))
    return float(np.sqrt(np.mean(voiced * voiced)))


def acoustic_gate_check(mono_16k: np.ndarray) -> tuple[bool, str]:
    dur_ms = round(len(mono_16k) / TARGET_SR * 1000.0)
    if dur_ms < 420:
        return False, f"too_short ({dur_ms}ms)"
    act_rms_db = 20.0 * math.log10(max(active_speech_rms(mono_16k), 1e-9))
    if act_rms_db < -42.0:
        return False, f"near_silent ({act_rms_db:.1f} dBFS)"
    return True, "ok"


def float_to_canonical_wav(mono_16k: np.ndarray) -> tuple[bytes, str, int]:
    peak = float(np.max(np.abs(mono_16k))) if len(mono_16k) > 0 else 0.0
    ceiling = 10.0 ** (-1.0 / 20.0)
    sig = mono_16k * (ceiling / peak) if peak > ceiling else mono_16k
    pcm16 = np.clip(np.round(sig * 32767.0), -32768, 32767).astype("<i2").tobytes()
    wav_bytes = pcm16_to_canonical_wav(pcm16)
    sha = hashlib.sha256(wav_bytes).hexdigest()
    dur_ms = round(len(mono_16k) / TARGET_SR * 1000.0)
    return wav_bytes, sha, dur_ms


def make_room_tone(seconds: float, seed_key: str, dbfs: float = -62.0) -> np.ndarray:
    seed_int = int(hashlib.sha256(seed_key.encode("utf-8")).hexdigest()[:8], 16)
    rng = np.random.default_rng(seed_int)
    amp = 10.0 ** (dbfs / 20.0)
    n = int(round(seconds * TARGET_SR))
    raw = rng.normal(0.0, amp, size=n).astype(np.float32)
    # Gentle low-pass so room tone sounds like natural HVAC air rather than white hiss
    b, a = signal.butter(2, 1800.0 / (TARGET_SR / 2.0), btype="low")
    filtered = signal.lfilter(b, a, raw).astype(np.float32)
    cur_rms = float(np.sqrt(np.mean(filtered * filtered) + 1e-12))
    return filtered * (amp / cur_rms)


def apply_meeting_bandpass(mono: np.ndarray) -> np.ndarray:
    b, a = signal.butter(4, [200.0 / (TARGET_SR / 2.0), 7500.0 / (TARGET_SR / 2.0)], btype="band")
    band = signal.lfilter(b, a, mono).astype(np.float32)
    # Subtle early room reflections at 19ms (-15dB) and 34ms (-21dB)
    out = band.copy()
    for delay_ms, atten_db in ((19, -15.0), (34, -21.0)):
        d = int(TARGET_SR * delay_ms / 1000)
        if d < len(band):
            out[d:] += band[:-d] * (10.0 ** (atten_db / 20.0))
    return out


def mix_bg_speech_sir(
    fg: np.ndarray,
    bg: np.ndarray,
    sir_db: float,
    offset_ratio: float = 0.08,
) -> np.ndarray:
    fg_len = len(fg)
    offset = min(int(TARGET_SR * 0.25), int(fg_len * max(0.0, min(0.5, offset_ratio))))
    avail = max(1, fg_len - offset)
    bg_seg = bg[:avail].copy()
    if len(bg_seg) < avail and len(bg) > 0:
        pad = make_room_tone((avail - len(bg_seg)) / TARGET_SR, f"bgpad:{sir_db}", -65.0)
        bg_seg = np.concatenate([bg_seg, pad])

    b, a = signal.butter(2, [220.0 / (TARGET_SR / 2.0), 5200.0 / (TARGET_SR / 2.0)], btype="band")
    bg_colored = signal.lfilter(b, a, bg_seg).astype(np.float32)

    overlap_len = min(len(bg), avail)
    fg_overlap_rms = active_speech_rms(fg[offset : offset + overlap_len])
    bg_overlap_rms = active_speech_rms(bg_colored[:overlap_len])
    gain_bg = (fg_overlap_rms / max(bg_overlap_rms, 1e-5)) * (10.0 ** (-float(sir_db) / 20.0))

    mixed = fg.copy()
    mixed[offset : offset + len(bg_colored)] += bg_colored * gain_bg
    return mixed


def apply_room_reverb(mono: np.ndarray, rt60_sec: float, seed_key: str) -> np.ndarray:
    if rt60_sec <= 0.05:
        return mono
    seed_int = int(hashlib.sha256(seed_key.encode("utf-8")).hexdigest()[:8], 16)
    rng = np.random.default_rng(seed_int)
    rir_len = max(64, int(round(rt60_sec * TARGET_SR)))
    t = np.arange(rir_len, dtype=np.float32) / float(TARGET_SR)
    decay = np.exp(-6.907755 * t / float(rt60_sec)).astype(np.float32)
    rir = rng.normal(0.0, 1.0, size=rir_len).astype(np.float32) * decay
    b, a = signal.butter(2, [180.0 / (TARGET_SR / 2.0), 5800.0 / (TARGET_SR / 2.0)], btype="band")
    rir = signal.lfilter(b, a, rir).astype(np.float32)
    rir[0] = 1.0
    wet = signal.fftconvolve(mono, rir, mode="full")[: len(mono)].astype(np.float32)
    in_rms = active_speech_rms(mono)
    wet_rms = active_speech_rms(wet)
    if wet_rms > 1e-6:
        wet = wet * (in_rms / wet_rms)
    return (0.65 * mono + 0.35 * wet).astype(np.float32)


def apply_telephony_8k(mono: np.ndarray) -> np.ndarray:
    down = signal.resample_poly(mono, 1, 2).astype(np.float32)
    b, a = signal.butter(4, [300.0 / 4000.0, 3400.0 / 4000.0], btype="band")
    band = signal.lfilter(b, a, down).astype(np.float32)
    return signal.resample_poly(band, 2, 1)[: len(mono)].astype(np.float32)


def apply_plc_dropout(mono: np.ndarray, loss_pct: float, seed_key: str) -> np.ndarray:
    if loss_pct <= 0.0:
        return mono
    seed_int = int(hashlib.sha256(seed_key.encode("utf-8")).hexdigest()[:8], 16)
    rng = np.random.default_rng(seed_int)
    out = mono.copy()
    frame_n = int(TARGET_SR * 0.025)
    fade_n = min(48, frame_n // 4)
    p = min(0.45, max(0.0, float(loss_pct) / 100.0))
    for start in range(frame_n * 2, len(out) - frame_n, frame_n):
        if rng.random() < p:
            end = min(len(out), start + frame_n)
            out[start:end] *= 0.05
            if fade_n > 2:
                out[start : start + fade_n] *= np.linspace(1.0, 0.2, fade_n, dtype=np.float32)
                out[end - fade_n : end] *= np.linspace(0.2, 1.0, fade_n, dtype=np.float32)
    return out


def invoke_kiwy_tts_http(base_url: str, model_id: str, voice: str, text: str) -> bytes:
    payload = {
        "model": model_id,
        "input": text,
        "voice": voice,
        "response_format": "wav",
    }
    url = f"{base_url.rstrip('/')}/audio/speech"
    timeout = httpx.Timeout(connect=10.0, read=120.0, write=10.0, pool=10.0)
    with httpx.Client(timeout=timeout) as client:
        resp = client.post(
            url,
            json=payload,
            headers={"Content-Type": "application/json", "X-Kiwy-Caller": "speedo"},
        )
    if resp.status_code >= 400:
        raise httpx.HTTPStatusError(f"Kiwy TTS HTTP {resp.status_code}", request=resp.request, response=resp)
    return resp.content


class GeminiModelBucket:
    """Per-(endpoint, model) rate pacer and daily quota circuit breaker."""

    def __init__(
        self,
        source_label: str,
        api_key: str,
        base_url: str,
        model_id: str,
        initial_interval_s: float = 4.2,
    ) -> None:
        self.source_label = source_label
        self.api_key = api_key
        self.base_url = base_url
        self.model_id = model_id
        self.slot_label = f"{source_label}:{model_id}"
        self.lock = threading.Lock()
        self.interval = initial_interval_s
        self.next_allowed = 0.0
        self.daily_exhausted = False
        self.success_count = 0

    def try_reserve(self) -> float | None:
        with self.lock:
            if self.daily_exhausted:
                return None
            now = time.monotonic()
            if now >= self.next_allowed:
                self.next_allowed = now + self.interval
                return 0.0
            return self.next_allowed - now

    def mark_success(self) -> None:
        with self.lock:
            self.success_count += 1

    def mark_429(self, body: str) -> None:
        lower = body.lower()
        with self.lock:
            if "per_day" in lower or "per_model_per_day" in lower or "limit: 0" in lower:
                if not self.daily_exhausted:
                    self.daily_exhausted = True
                    log(f"  [pool] Slot '{self.slot_label}' hit daily/zero quota cap; retiring from pool.")
                return
            self.interval = min(7.0, max(4.5, self.interval * 1.25))
            cooldown = 22.0
            now = time.monotonic()
            if self.next_allowed < now + cooldown:
                self.next_allowed = now + cooldown
                log(f"  [pool] Slot '{self.slot_label}' hit RPM 429; cooling 22s (pacing {60.0 / self.interval:.1f} RPM).")


class GeminiTtsPool:
    """Schedules dry-stem synthesis across configured Gemini endpoints and official TTS models."""

    def __init__(
        self,
        endpoints: list[tuple[str, str, str]],
        models: tuple[str, ...],
        initial_interval_s: float = 4.2,
    ) -> None:
        self.buckets = [
            GeminiModelBucket(src, key, url, m, initial_interval_s)
            for m in models
            for src, key, url in endpoints
        ]
        self._rr_lock = threading.Lock()
        self._rr = 0

    def acquire_model(self) -> GeminiModelBucket:
        while True:
            min_wait: float | None = None
            with self._rr_lock:
                start_idx = self._rr
                self._rr = (self._rr + 1) % len(self.buckets)

            for offset in range(len(self.buckets)):
                b = self.buckets[(start_idx + offset) % len(self.buckets)]
                wait_s = b.try_reserve()
                if wait_s is None:
                    continue
                if wait_s == 0.0:
                    return b
                if min_wait is None or wait_s < min_wait:
                    min_wait = wait_s

            if min_wait is None:
                raise RuntimeError("All Gemini TTS slots in pool have exhausted their daily request quota.")
            time.sleep(min(min_wait, 1.0))


def is_live_bidi_audio_model(model_id: str) -> bool:
    return "native-audio" in model_id or model_id.endswith("-live") or "-live-" in model_id


def invoke_gemini_live_bidi(
    api_key: str,
    base_url: str,
    model_id: str,
    voice: str,
    style: str,
    text: str,
) -> bytes:
    parsed = urllib.parse.urlsplit(base_url.strip() or DEFAULT_GEMINI_BASE_URL)
    ws_scheme = "ws" if parsed.scheme == "http" else "wss"
    host = parsed.netloc or "generativelanguage.googleapis.com"
    ws_url = (
        f"{ws_scheme}://{host}/ws/google.ai.generativelanguage.v1beta."
        f"GenerativeService.BidiGenerateContent?key={urllib.parse.quote(api_key, safe='')}"
    )
    sys_prompt = (
        "You are a deterministic text-to-speech voice synthesis engine, NOT a conversational assistant. "
        f"Voice and delivery profile: {style} "
        "Read the user's message aloud word-for-word in its exact original language and script, "
        "even if it is phrased as a question, command, or technical statement. "
        "Do NOT answer, reply, greet, translate, explain, or add any extra words."
    )
    pcm_chunks: list[bytes] = []
    rate = 24000
    deadline = time.monotonic() + 40.0

    with websockets.sync.client.connect(
        ws_url,
        open_timeout=12.0,
        close_timeout=3.0,
        max_size=16 * 1024 * 1024,
    ) as ws:
        ws.send(
            json.dumps(
                {
                    "setup": {
                        "model": f"models/{model_id}",
                        "generationConfig": {
                            "responseModalities": ["AUDIO"],
                            "speechConfig": {
                                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}
                            },
                        },
                        "outputAudioTranscription": {},
                        "systemInstruction": {"parts": [{"text": sys_prompt}]},
                    }
                },
                ensure_ascii=False,
            )
        )
        sent_turn = False
        while time.monotonic() < deadline:
            rem = max(1.0, deadline - time.monotonic())
            raw_msg = ws.recv(timeout=min(20.0, rem))
            msg = json.loads(raw_msg.decode("utf-8") if isinstance(raw_msg, (bytes, bytearray)) else raw_msg)
            if ("setupComplete" in msg or "setup_complete" in msg) and not sent_turn:
                sent_turn = True
                ws.send(
                    json.dumps(
                        {
                            "clientContent": {
                                "turns": [{"role": "user", "parts": [{"text": text}]}],
                                "turnComplete": True,
                            }
                        },
                        ensure_ascii=False,
                    )
                )
                continue
            sc = msg.get("serverContent") or msg.get("server_content") or {}
            mturn = sc.get("modelTurn") or sc.get("model_turn") or {}
            for p in mturn.get("parts") or []:
                inl = p.get("inlineData") or p.get("inline_data")
                if inl and inl.get("data"):
                    mime_str = str(inl.get("mimeType") or inl.get("mime_type") or "audio/pcm;rate=24000")
                    for tok in mime_str.lower().replace(" ", "").split(";")[1:]:
                        if tok.startswith("rate="):
                            rate = int(tok.split("=", 1)[1])
                    pcm_chunks.append(base64.b64decode(inl["data"]))
            if sc.get("turnComplete") or sc.get("turn_complete"):
                break

    raw_pcm = b"".join(pcm_chunks)
    if not raw_pcm:
        raise ValueError(f"Empty audio stream from Live model {model_id}")
    if raw_pcm.startswith(b"RIFF"):
        return raw_pcm
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(rate)
        wf.writeframes(raw_pcm)
    return buf.getvalue()


def invoke_gemini_tts_http(
    api_key: str,
    base_url: str,
    model_id: str,
    voice: str,
    style: str,
    text: str,
) -> bytes:
    if model_id.startswith("gemini-3.8-"):
        part: dict[str, Any] = {"text": text}
        if style:
            part["speech_metadata"] = {"style": style}
        payload = {
            "contents": [{"role": "user", "parts": [part]}],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {"voiceConfig": {"voice": voice}},
            },
        }
    else:
        prompt_text = f"Audio Profile: {style}\n\nTranscript: {text}" if style else text
        payload = {
            "contents": [{"parts": [{"text": prompt_text}]}],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {
                    "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}
                },
            },
        }

    url = f"{base_url.rstrip('/')}/models/{model_id}:generateContent"
    timeout = httpx.Timeout(connect=10.0, read=45.0, write=10.0, pool=10.0)
    with httpx.Client(timeout=timeout) as client:
        resp = client.post(
            url,
            json=payload,
            headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        )
    if resp.status_code >= 400:
        raise httpx.HTTPStatusError(
            f"HTTP {resp.status_code}",
            request=resp.request,
            response=resp,
        )
    reply = resp.json()

    candidates = reply.get("candidates") or []
    if not candidates:
        raise ValueError(f"Empty candidates from {model_id}")
    parts = (candidates[0].get("content") or {}).get("parts") or []
    audio_part = next((p["inlineData"] for p in parts if "inlineData" in p), None)
    if not audio_part:
        raise ValueError(f"Missing inlineData audio from {model_id}")

    raw = base64.b64decode(audio_part["data"])
    mime_tokens = str(audio_part.get("mimeType") or "audio/l16;rate=24000").lower().replace(" ", "").split(";")
    mime = mime_tokens[0]
    if raw.startswith(b"RIFF"):
        return raw
    opts = dict(tok.split("=", 1) for tok in mime_tokens[1:] if "=" in tok)
    rate = int(opts.get("rate", 24000))
    channels = int(opts.get("channels", 1))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)
        wf.setframerate(rate)
        wf.writeframes(raw)
    return buf.getvalue()


def synthesize_single_dry_take(
    spec: dict[str, Any],
    pool: GeminiTtsPool,
    cache_dir: Path,
    max_attempts: int = 12,
) -> dict[str, Any]:
    digest = spec["digest"]
    last_err = ""
    for attempt in range(1, max_attempts + 1):
        bucket = pool.acquire_model()
        style_arg = spec["style"] if attempt <= 2 else (spec["style"] + " Speak clearly at a steady pace.")
        try:
            if is_live_bidi_audio_model(bucket.model_id):
                raw_bytes = invoke_gemini_live_bidi(
                    bucket.api_key, bucket.base_url, bucket.model_id, spec["voice"], style_arg, spec["text"]
                )
            else:
                raw_bytes = invoke_gemini_tts_http(
                    bucket.api_key, bucket.base_url, bucket.model_id, spec["voice"], style_arg, spec["text"]
                )
        except httpx.HTTPStatusError as exc:
            err_body = exc.response.text
            last_err = f"{bucket.slot_label} HTTP {exc.response.status_code}: {err_body[:240]}"
            if exc.response.status_code == 429:
                bucket.mark_429(err_body)
            else:
                time.sleep(min(6.0, 1.5 * attempt))
            continue
        except Exception as exc:
            err_txt = str(exc)
            last_err = f"{bucket.slot_label} error: {err_txt[:240]}"
            if "429" in err_txt or "quota" in err_txt.lower():
                bucket.mark_429(err_txt)
            else:
                time.sleep(min(6.0, 1.5 * attempt))
            continue

        bucket.mark_success()
        mono_16k = decode_and_normalize_stem_16k(raw_bytes)
        ok, reason = acoustic_gate_check(mono_16k)
        if not ok:
            last_err = f"acoustic_gate_failed({bucket.model_id}):{reason}"
            continue

        # Guard against style-prompt acoustic leakage on non-3.8 models (reject wildly long clips)
        dur_s = len(mono_16k) / TARGET_SR
        max_reasonable_s = max(16.0, len(spec["text"]) * 0.45 + 8.0)
        if not bucket.model_id.startswith("gemini-3.8-") and dur_s > max_reasonable_s:
            last_err = f"suspected_style_leak({bucket.model_id}):dur={dur_s:.1f}s>max={max_reasonable_s:.1f}s"
            continue

        canon_bytes, wav_sha, dur_ms = float_to_canonical_wav(mono_16k)
        stem_dest = cache_dir / "stems" / wav_sha[:2] / f"{wav_sha}.wav"
        if not stem_dest.is_file():
            atomic_write_bytes(stem_dest, canon_bytes)

        return {
            "digest": digest,
            "wavSha256": wav_sha,
            "durationMs": dur_ms,
            "model": bucket.model_id,
            "voice": spec["voice"],
            "attempts": attempt,
        }

    raise RuntimeError(f"TTS failed after {max_attempts} attempts for {spec['label']}: {last_err}")


def build_adaptation_glossaries(
    suite: dict[str, Any],
    domains: dict[str, dict[str, Any]],
    suite_out_dir: Path,
) -> dict[str, int]:
    gloss_dir = suite_out_dir / "glossaries"
    gloss_dir.mkdir(parents=True, exist_ok=True)

    # 1. Collect target entities actually appearing in this suite
    target_entities: list[str] = []
    seen_lower: set[str] = set()

    def push_unique(bucket: list[str], term: str) -> bool:
        clean = " ".join(str(term).strip().split())
        if not clean or len(clean) > 60:
            return False
        k = clean.lower()
        if k in seen_lower:
            return False
        seen_lower.add(k)
        bucket.append(clean)
        return True

    for sp in suite.get("samples", []):
        for ent in sp.get("entities", []):
            push_unique(target_entities, ent)

    # Supplement from domain canonicals if suite has < 50 unique entities; otherwise take top 50
    for dom in domains.values():
        for t in dom.get("terms", []):
            if len(target_entities) >= 50:
                break
            push_unique(target_entities, t.get("canonical", ""))

    vocab_50 = target_entities[:50]
    seen_lower = {x.lower() for x in vocab_50}

    # 2. Build vocab_1000: vocab_50 + phonetic distractors + domain filler terms
    vocab_1000 = list(vocab_50)
    all_sample_text_lower = " ".join(str(s.get("text", "")) for s in suite.get("samples", [])).lower()

    for dom in domains.values():
        for t in dom.get("terms", []):
            for dist in t.get("phoneticDistractors", []):
                # Only include distractors absent from true sample text so hits are genuine false positives
                if str(dist).strip().lower() not in all_sample_text_lower:
                    push_unique(vocab_1000, dist)
        for ft in dom.get("fillerTerms", []):
            if len(vocab_1000) >= 1000:
                break
            push_unique(vocab_1000, ft)

    # Deterministic structured enterprise nomenclature generator to reach exact 1,000 and 10,000 caps
    prefixes = [
        "Kube", "Neuro", "Silicon", "Wafer", "Quantum", "Aero", "Bio", "Pharma", "Vector", "Tensor",
        "Omni", "Hyper", "Vertex", "Cortex", "Photonic", "Litho", "Fab", "Strata", "Chrono", "Helix",
        "Astra", "Zephyr", "Cobalt", "Basalt", "Larky", "Prisma", "Cipher", "Nexus", "Pulse", "Quark",
    ]
    roots = [
        "Mesh", "Fabric", "Bridge", "Router", "Kernel", " Lithography", "Interposer", "Reticle",
        " Kinase", " Assay", " Ledger", " Hedging", " Escrow", " Telemetry", " Pipeline", " Gateway",
        " Scheduler", " Codec", " Transducer", " Quantizer", " Dielectric", " Substrate", " Dopant",
        " SerDes", " Backplane", " Cluster", " Shard", " Quorum", " Sentinel", " Vault",
    ]
    suffixes = [
        "Pro", "Core", "Ultra", "Max", "Edge", "Cloud", "Node", " Engine", " Suite", " Matrix",
        " Flow", " Sync", " Link", " Guard", " Grid", " Stack", " Scale", " Frame", " Hub", " Spec",
    ]

    idx = 0
    while len(vocab_1000) < 1000:
        p = prefixes[idx % len(prefixes)]
        r = roots[(idx // len(prefixes)) % len(roots)].strip()
        s = suffixes[(idx // (len(prefixes) * len(roots))) % len(suffixes)].strip()
        ver = (idx % 97) + 101
        cand = f"{p}{r}-{s}{ver}"
        push_unique(vocab_1000, cand)
        idx += 1

    vocab_10000 = list(vocab_1000)
    while len(vocab_10000) < 10000:
        p = prefixes[idx % len(prefixes)]
        r = roots[(idx // len(prefixes)) % len(roots)].strip()
        s = suffixes[(idx // (len(prefixes) * len(roots))) % len(suffixes)].strip()
        ver = (idx % 899) + 100
        cand = f"{p}{r}-{s}-{ver}"
        push_unique(vocab_10000, cand)
        idx += 1

    vocab_200 = vocab_1000[:200]
    vocab_500 = vocab_1000[:500]
    atomic_write_json(gloss_dir / "vocab_0.json", [])
    atomic_write_json(gloss_dir / "vocab_50.json", vocab_50)
    atomic_write_json(gloss_dir / "vocab_200.json", vocab_200)
    atomic_write_json(gloss_dir / "vocab_500.json", vocab_500)
    atomic_write_json(gloss_dir / "vocab_1000.json", vocab_1000)
    atomic_write_json(gloss_dir / "vocab_10000.json", vocab_10000)
    return {
        "vocab_0": 0,
        "vocab_50": len(vocab_50),
        "vocab_200": len(vocab_200),
        "vocab_500": len(vocab_500),
        "vocab_1000": len(vocab_1000),
        "vocab_10000": len(vocab_10000),
    }


def write_suite_readme(card: dict[str, Any], out_dir: Path) -> None:
    dur_min = card["totalDurationMs"] / 60000.0
    lines = [
        f"# {card['name']} (`{card['datasetId']}`)",
        "",
        f"> {card['description']}",
        "",
        f"- **Version**: `{card['version']}`",
        f"- **Samples**: `{card['sampleCount']}` (`speech={card['speechSampleCount']}`, `nonSpeech={card['nonSpeechCount']}`, `aligned={card['mfaWordAlignedSamples']}`)",
        f"- **Total Duration**: `{dur_min:.1f} min` (`{card['audioFormat']}`)",
        f"- **Manifest SHA-256**: `{card['manifestSha256']}`",
        "",
        "## Slices",
        "",
        "| Slice | Samples |",
        "| --- | ---: |",
    ]
    for sl, cnt in sorted(card["sliceBreakdown"].items()):
        lines.append(f"| `{sl}` | {cnt} |")
    lines.extend(["", "## Languages", "", "| Language | Samples |", "| --- | ---: |"])
    for lg, cnt in sorted(card["languageBreakdown"].items()):
        lines.append(f"| `{lg}` | {cnt} |")
    lines.append("")
    atomic_write_bytes(out_dir / "README.md", "\n".join(lines).encode("utf-8"))


def update_collection_registry(suites_root: Path) -> None:
    catalog_path = suites_root / "catalog.json"
    if not catalog_path.is_file():
        return
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    reg_path = suites_root / "registry.json"
    existing_reg = (
        json.loads(reg_path.read_text(encoding="utf-8"))
        if reg_path.is_file()
        else {
            "schemaVersion": "1.0.0",
            "collectionId": suites_root.parent.name,
            "name": "Teams & Extended ASR Eval Cases",
            "description": "Private external Speedo evaluation suites including real-world recordings and deterministic synthetic readiness probes.",
            "visibility": "private",
            "audioFormat": "16000Hz_16bit_mono_pcm_wav",
            "requiredSuiteFiles": ["dataset.json", "manifest.jsonl", "slices.json", "README.md", "audio/"],
        }
    )

    suite_items: list[dict[str, Any]] = []
    total_samples = 0
    total_speech = 0
    total_nonspeech = 0
    total_aligned = 0
    total_dur = 0

    for entry in sorted(catalog.get("datasets", []), key=lambda d: d["datasetId"]):
        did = entry["datasetId"]
        card_file = suites_root / entry["relativeDir"] / "dataset.json"
        card = json.loads(card_file.read_text(encoding="utf-8")) if card_file.is_file() else entry
        total_samples += card["sampleCount"]
        total_speech += card["speechSampleCount"]
        total_nonspeech += card["nonSpeechCount"]
        total_aligned += card["mfaWordAlignedSamples"]
        total_dur += card["totalDurationMs"]
        suite_items.append(
            {
                "datasetId": did,
                "name": card["name"],
                "version": card["version"],
                "relativeDir": entry["relativeDir"],
                "sampleCount": card["sampleCount"],
                "speechSampleCount": card["speechSampleCount"],
                "nonSpeechCount": card["nonSpeechCount"],
                "alignedSamples": card["mfaWordAlignedSamples"],
                "totalDurationMs": card["totalDurationMs"],
                "manifestSha256": card["manifestSha256"],
                "alignerInfo": card.get("alignerInfo", ""),
                "languages": sorted((card.get("languageBreakdown") or entry.get("languages") or {}).keys()),
                "slices": sorted((card.get("sliceBreakdown") or entry.get("slices") or {}).keys()),
            }
        )

    existing_reg.update(
        suiteCount=len(suite_items),
        totalSamples=total_samples,
        totalSpeechSamples=total_speech,
        totalNonSpeechSamples=total_nonspeech,
        totalAlignedSamples=total_aligned,
        totalDurationMs=total_dur,
        updatedAt=datetime.now(timezone.utc).isoformat(),
        suites=suite_items,
    )
    atomic_write_json(reg_path, existing_reg)


def materialize_suite_entries(
    dataset_id: str,
    name: str,
    version: str,
    description: str,
    entries_with_wav: list[tuple[dict[str, Any], bytes]],
    suites_root: Path,
    created_at_iso: str,
    aligner_info: str = "Gemini 3.8 TTS deterministic stem synthesis + active speech VAD (ready for Kiwy Qwen3-ForcedAligner-0.6B)",
) -> dict[str, Any]:
    out_dir = (suites_root / dataset_id).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    manifest_entries: list[dict[str, Any]] = []
    total_dur_ms = 0
    for entry, wav_bytes in entries_with_wav:
        sha = entry["audio"]["sha256"]
        rel_audio = f"audio/{sha[:2]}/{sha}.wav"
        dest_wav = out_dir / rel_audio
        if not dest_wav.is_file():
            atomic_write_bytes(dest_wav, wav_bytes)
        entry["audio"]["relativePath"] = rel_audio
        manifest_entries.append(entry)
        total_dur_ms += int(entry["audio"]["durationMs"])

    manifest_lines = "\n".join(json.dumps(e, ensure_ascii=False) for e in manifest_entries) + "\n"
    manifest_bytes = manifest_lines.encode("utf-8")
    atomic_write_bytes(out_dir / "manifest.jsonl", manifest_bytes)
    manifest_sha = hashlib.sha256(manifest_bytes).hexdigest()

    taxonomy = build_taxonomy_index(manifest_entries)
    atomic_write_json(out_dir / "slices.json", taxonomy)

    speech_cnt = sum(1 for e in manifest_entries if not e["groundTruth"]["isNonSpeechFixture"])
    ns_cnt = len(manifest_entries) - speech_cnt
    aligned_cnt = sum(1 for e in manifest_entries if len(e["wordAlignments"]) > 0)

    card = {
        "datasetId": dataset_id,
        "name": name,
        "version": version,
        "description": description,
        "manifestFile": "manifest.jsonl",
        "slicesIndexFile": "slices.json",
        "manifestSha256": manifest_sha,
        "sampleCount": len(manifest_entries),
        "speechSampleCount": speech_cnt,
        "nonSpeechCount": ns_cnt,
        "nonSpeechFixtureSamples": ns_cnt,
        "mfaWordAlignedSamples": aligned_cnt,
        "totalDurationMs": total_dur_ms,
        "audioFormat": "16000Hz_16bit_mono_pcm_wav",
        "alignerInfo": aligner_info,
        "tierBreakdown": taxonomy["counts"]["byTier"],
        "sliceBreakdown": taxonomy["counts"]["bySlice"],
        "subsliceBreakdown": taxonomy["counts"]["bySubslice"],
        "languageBreakdown": taxonomy["counts"]["byLanguage"],
        "createdAt": created_at_iso,
    }
    atomic_write_json(out_dir / "dataset.json", card)
    write_suite_readme(card, out_dir)
    update_datasets_catalog(suites_root, out_dir, card, taxonomy)
    verified = verify_dataset_directory(out_dir)
    return {"card": card, "verification": verified}


def cmd_validate_or_plan(args: argparse.Namespace, is_plan: bool) -> dict[str, Any]:
    data = load_blueprints(args.repo, set(args.suites.split(",")) if args.suites else None)
    cache_dir = args.cache_dir.resolve()
    takes_map: dict[str, Any] = data["takesLock"].get("takes", {})

    all_errors: list[str] = []
    global_digests: dict[str, dict[str, Any]] = {}
    suite_summaries: list[dict[str, Any]] = []

    for suite in data["suites"]:
        specs, errs = collect_dry_requests_for_suite(
            suite, data["personas"], data["domains"], args.model
        )
        all_errors.extend(errs)
        global_digests.update(specs)

        reused = 0
        to_gen = 0
        for d in specs:
            locked = takes_map.get(d)
            if locked and (cache_dir / "stems" / locked["wavSha256"][:2] / f"{locked['wavSha256']}.wav").is_file():
                reused += 1
            else:
                to_gen += 1
        suite_summaries.append(
            {
                "datasetId": suite["datasetId"],
                "samples": len(suite.get("samples", [])),
                "uniqueDryStems": len(specs),
                "cacheReused": reused,
                "toGenerate": to_gen,
                "derivedSuites": list((suite.get("derivedSuites") or {}).keys()),
            }
        )

    if all_errors:
        raise ValueError("Blueprint validation failed:\n  - " + "\n  - ".join(all_errors))

    total_reuse = sum(
        1
        for d in global_digests
        if d in takes_map
        and (cache_dir / "stems" / takes_map[d]["wavSha256"][:2] / f"{takes_map[d]['wavSha256']}.wav").is_file()
    )
    total_gen = len(global_digests) - total_reuse
    # Conservative 9.5s average dry stem duration * 32 tok/s
    est_gen_sec = total_gen * 9.5 * 1.12
    est_usd_dec2026 = round(est_gen_sec * 32.0 * 9.0 / 1_000_000.0, 3)
    est_usd_2027 = round(est_gen_sec * 32.0 * 18.0 / 1_000_000.0, 3)

    report = {
        "status": "valid",
        "repo": str(args.repo.resolve()),
        "totalUniqueDryStems": len(global_digests),
        "cacheReused": total_reuse,
        "pendingTtsRequests": total_gen,
        "estimatedIncrementalUsd_9perM": est_usd_dec2026,
        "estimatedIncrementalUsd_18perM": est_usd_2027,
        "suites": suite_summaries,
    }
    if is_plan or args.command == "validate":
        log(json.dumps(report, indent=2, ensure_ascii=False))
    return report


def cmd_build(args: argparse.Namespace) -> None:
    data = load_blueprints(args.repo, set(args.suites.split(",")) if args.suites else None)
    cache_dir = args.cache_dir.resolve()
    cache_dir.mkdir(parents=True, exist_ok=True)
    tts_script = default_tts_script()

    all_errors: list[str] = []
    global_specs: dict[str, dict[str, Any]] = {}
    for suite in data["suites"]:
        specs, errs = collect_dry_requests_for_suite(
            suite, data["personas"], data["domains"], args.model
        )
        all_errors.extend(errs)
        global_specs.update(specs)
    if all_errors:
        raise ValueError("Blueprint validation failed:\n  - " + "\n  - ".join(all_errors))

    takes_lock = data["takesLock"]
    takes_map: dict[str, dict[str, Any]] = takes_lock.setdefault("takes", {})
    lock_path: Path = data["lockPath"]
    lock_mutex = threading.Lock()

    pending_specs: list[dict[str, Any]] = []
    for digest, spec in global_specs.items():
        locked = takes_map.get(digest)
        if locked and (cache_dir / "stems" / locked["wavSha256"][:2] / f"{locked['wavSha256']}.wav").is_file():
            continue
        pending_specs.append(spec)

    log(f"[synth] Dry stems: total={len(global_specs)}, cached={len(global_specs) - len(pending_specs)}, to_generate={len(pending_specs)}")

    if pending_specs:
        done_cnt = 0
        if args.tts_backend.startswith("kiwy:"):
            kiwy_model = args.tts_backend.split(":", 1)[1].strip() or "fish-s2-pro"
            for sp in pending_specs:
                raw_bytes = invoke_kiwy_tts_http(args.kiwy_url, kiwy_model, sp["voice"], sp["text"])
                mono_16k = decode_and_normalize_stem_16k(raw_bytes)
                ok, reason = acoustic_gate_check(mono_16k)
                if not ok:
                    raise RuntimeError(f"Kiwy TTS gate failed for {sp['label']}: {reason}")
                canon_bytes, wav_sha, dur_ms = float_to_canonical_wav(mono_16k)
                stem_dest = cache_dir / "stems" / wav_sha[:2] / f"{wav_sha}.wav"
                if not stem_dest.is_file():
                    atomic_write_bytes(stem_dest, canon_bytes)
                takes_map[sp["digest"]] = {
                    "wavSha256": wav_sha,
                    "durationMs": dur_ms,
                    "model": f"kiwy:{kiwy_model}",
                    "voice": sp["voice"],
                }
                done_cnt += 1
                takes_lock["updatedAt"] = datetime.now(timezone.utc).isoformat()
                atomic_write_json(lock_path, takes_lock)
                if done_cnt % 10 == 0 or done_cnt == len(pending_specs):
                    log(f"  -> Synthesized {done_cnt}/{len(pending_specs)} dry stems (kiwy:{kiwy_model})...")
        else:
            endpoints = load_gemini_api_endpoints()
            pool_models = (
                tuple(m.strip() for m in args.model_pool.split(",") if m.strip())
                if args.model_pool
                else GEMINI_TTS_MODEL_POOL
            )
            tts_pool = GeminiTtsPool(endpoints=endpoints, models=pool_models, initial_interval_s=args.min_interval)
            pool = ThreadPoolExecutor(max_workers=max(1, args.workers))
            try:
                fut_map = {
                    pool.submit(synthesize_single_dry_take, sp, tts_pool, cache_dir): sp
                    for sp in pending_specs
                }
                for fut in as_completed(fut_map):
                    res = fut.result()
                    with lock_mutex:
                        takes_map[res["digest"]] = {
                            "wavSha256": res["wavSha256"],
                            "durationMs": res["durationMs"],
                            "model": res["model"],
                            "voice": res["voice"],
                        }
                        done_cnt += 1
                        takes_lock["updatedAt"] = datetime.now(timezone.utc).isoformat()
                        atomic_write_json(lock_path, takes_lock)
                        if done_cnt % 10 == 0 or done_cnt == len(pending_specs):
                            counts_str = ", ".join(f"{b.slot_label}={b.success_count}" for b in tts_pool.buckets if b.success_count > 0)
                            log(f"  -> Synthesized {done_cnt}/{len(pending_specs)} dry stems ({counts_str})...")
            except Exception:
                pool.shutdown(wait=False, cancel_futures=True)
                raise
            else:
                pool.shutdown(wait=True)

    def load_stem_float(digest: str) -> np.ndarray:
        sha = takes_map[digest]["wavSha256"]
        wav_p = cache_dir / "stems" / sha[:2] / f"{sha}.wav"
        arr, _ = sf.read(wav_p, dtype="float32", always_2d=False)
        return arr.astype(np.float32)

    suites_root = (args.repo / "suites").resolve()
    suites_root.mkdir(parents=True, exist_ok=True)
    sealed_results: list[dict[str, Any]] = []

    for suite in data["suites"]:
        did = suite["datasetId"]
        log(f"[synth] Compiling acoustic recipes & sealing '{did}'...")
        declared_stems: dict[str, dict[str, Any]] = suite["_declaredStems"]
        created_at = suite.get("createdAt") or datetime.now(timezone.utc).isoformat()
        entries_with_wav: list[tuple[dict[str, Any], bytes]] = []
        by_sample_id: dict[str, tuple[dict[str, Any], bytes]] = {}

        for sp in suite["samples"]:
            sid = sp["sampleId"]
            recipe = sp.get("recipe") or {"kind": "clean_dry"}
            rkind = recipe.get("kind", "clean_dry")
            speaker_turns: list[dict[str, Any]] | None = None
            acoustic_tag = rkind
            onset_ms: int | None = 0
            offset_ms: int | None = None

            if rkind in ("clean_dry", "meeting_bandpass", "bg_speech_sir", "hard_acoustic"):
                fg_digest = (
                    declared_stems[recipe["fgStemId"]]["digest"]
                    if recipe.get("fgStemId")
                    else sp["_inlineDigest"]
                )
                fg_mono = load_stem_float(fg_digest)
                if rkind == "clean_dry":
                    final_mono = fg_mono
                elif rkind == "meeting_bandpass":
                    final_mono = apply_meeting_bandpass(fg_mono)
                elif rkind == "bg_speech_sir":
                    sir_db = float(recipe["sirDb"])
                    bg_mono = load_stem_float(declared_stems[recipe["bgStemId"]]["digest"])
                    final_mono = mix_bg_speech_sir(fg_mono, bg_mono, sir_db)
                    acoustic_tag = f"bg_speech_sir_{int(sir_db)}db"
                else:
                    final_mono = fg_mono.copy()
                    tags_parts: list[str] = []
                    if recipe.get("bgStemId") is not None and recipe.get("sirDb") is not None:
                        sir_db = float(recipe["sirDb"])
                        bg_mono = load_stem_float(declared_stems[recipe["bgStemId"]]["digest"])
                        final_mono = mix_bg_speech_sir(
                            final_mono,
                            bg_mono,
                            sir_db,
                            offset_ratio=float(recipe.get("bgOffsetRatio", 0.04)),
                        )
                        tags_parts.append(f"sir{int(sir_db)}db")
                    if float(recipe.get("rt60Sec") or 0) > 0:
                        rt60 = float(recipe["rt60Sec"])
                        final_mono = apply_room_reverb(final_mono, rt60, f"{did}:{sid}:rir")
                        tags_parts.append(f"rt60_{int(round(rt60 * 1000))}ms")
                    if recipe.get("telephony8k"):
                        final_mono = apply_telephony_8k(final_mono)
                        tags_parts.append("tel8k")
                    if float(recipe.get("plcLossPct") or 0) > 0:
                        loss = float(recipe["plcLossPct"])
                        final_mono = apply_plc_dropout(final_mono, loss, f"{did}:{sid}:plc")
                        tags_parts.append(f"plc{int(round(loss))}pct")
                    acoustic_tag = "_".join(tags_parts) if tags_parts else "hard_acoustic"
                offset_ms = round(len(final_mono) / TARGET_SR * 1000.0)

            elif rkind == "silence_keepalive":
                mono_a = load_stem_float(declared_stems[recipe["partAStemId"]]["digest"])
                mono_b = load_stem_float(declared_stems[recipe["partBStemId"]]["digest"])
                gap_s = float(recipe["gapSeconds"])
                gap_mono = make_room_tone(gap_s, f"{did}:{sid}:gap", dbfs=-62.0)
                final_mono = np.concatenate([mono_a, gap_mono, mono_b])
                acoustic_tag = f"silence_keepalive_{int(gap_s)}s"
                offset_ms = round(len(final_mono) / TARGET_SR * 1000.0)

            elif rkind == "multi_speaker_turns":
                turns_cfg = recipe["turns"]
                cursor = 0
                turn_arrays: list[tuple[int, np.ndarray]] = []
                speaker_turns = []
                max_len = 0
                for idx_t, tcfg in enumerate(turns_cfg):
                    t_mono = load_stem_float(declared_stems[tcfg["stemId"]]["digest"])
                    gap_ms = int(tcfg.get("gapBeforeMs", 220 if idx_t > 0 else 0))
                    start_sample = max(0, cursor + int(round(gap_ms * TARGET_SR / 1000.0))) if idx_t > 0 else 0
                    end_sample = start_sample + len(t_mono)
                    turn_arrays.append((start_sample, t_mono))
                    max_len = max(max_len, end_sample)
                    cursor = end_sample
                    t_text = declared_stems[tcfg["stemId"]]["text"]
                    speaker_turns.append(
                        {
                            "speaker": tcfg["speaker"],
                            "text": t_text,
                            "startMs": round(start_sample / TARGET_SR * 1000.0),
                            "endMs": round(end_sample / TARGET_SR * 1000.0),
                        }
                    )
                final_mono = make_room_tone(max_len / TARGET_SR, f"{did}:{sid}:room", dbfs=-64.0)
                for st_s, arr in turn_arrays:
                    final_mono[st_s : st_s + len(arr)] += arr
                acoustic_tag = "multi_speaker_dialogue"
                offset_ms = round(len(final_mono) / TARGET_SR * 1000.0)
            else:
                raise ValueError(f"Unknown recipe {rkind}")

            wav_bytes, wav_sha, dur_ms = float_to_canonical_wav(final_mono)
            lang = sp["language"]
            ref_fmt = sp["text"].strip()
            ref_spk = sp.get("refSpoken") or (
                strip_basic_punctuation(ref_fmt).lower()
                if re.search(r"[A-Za-z]", ref_fmt) and not re.search(r"[\u4e00-\u9fff\u3040-\u30ff]", ref_fmt)
                else strip_basic_punctuation(ref_fmt)
            )
            phenomena = list(sp.get("phenomena") or [])
            if "synthetic_probe" not in phenomena:
                phenomena.insert(0, "synthetic_probe")

            gt_obj: dict[str, Any] = {
                "language": lang,
                "refFormatted": ref_fmt,
                "refSpoken": ref_spk,
                "entities": list(sp.get("entities") or []),
                "isNonSpeechFixture": False,
            }
            if sp.get("itnSpans"):
                gt_obj["itnSpans"] = sp["itnSpans"]
            if speaker_turns:
                gt_obj["speakerTurns"] = speaker_turns
            if sp.get("probeContract"):
                gt_obj["probeContract"] = sp["probeContract"]

            speaker_id = sp.get("speakerId") or sp.get("personaId") or f"synth_{sid}"
            entry = {
                "sampleId": sid,
                "tier": sp["tier"],
                "audio": {
                    "relativePath": "",
                    "sha256": wav_sha,
                    "durationMs": dur_ms,
                    "sampleRate": TARGET_SR,
                    "speechOnsetMs": onset_ms,
                    "speechOffsetMs": min(dur_ms, offset_ms or dur_ms),
                },
                "groundTruth": gt_obj,
                "wordAlignments": [],
                "tags": {
                    "slice": sp["slice"],
                    "subslice": sp["subslice"],
                    "domain": sp.get("domain") or sp.get("domainId") or "general",
                    "acoustic": acoustic_tag,
                    "phenomena": phenomena,
                    "speakerId": speaker_id,
                    "source": f"synth:{args.model}:{sp.get('personaId', 'multi')}",
                    "hasWordAlignments": False,
                },
            }
            pair = (entry, wav_bytes)
            entries_with_wav.append(pair)
            by_sample_id[sid] = pair

        aligner_label = (
            f"{args.tts_backend} deterministic stem synthesis + active speech VAD (ready for Kiwy Qwen3-ForcedAligner-0.6B)"
            if args.tts_backend.startswith("kiwy:")
            else f"{args.model} deterministic stem synthesis + active speech VAD (ready for Kiwy Qwen3-ForcedAligner-0.6B)"
        )
        res = materialize_suite_entries(
            dataset_id=did,
            name=suite["name"],
            version=suite["version"],
            description=suite["description"],
            entries_with_wav=entries_with_wav,
            suites_root=suites_root,
            created_at_iso=created_at,
            aligner_info=aligner_label,
        )
        if suite.get("generateAdaptationGlossaries"):
            gloss_counts = build_adaptation_glossaries(suite, data["domains"], suites_root / did)
            res["glossaries"] = gloss_counts
        sealed_results.append(res)

        for d_id, d_cfg in (suite.get("derivedSuites") or {}).items():
            sub_pairs = [
                (json.loads(json.dumps(by_sample_id[x][0])), by_sample_id[x][1])
                for x in d_cfg["sampleIds"]
            ]
            d_res = materialize_suite_entries(
                dataset_id=d_id,
                name=d_cfg["name"],
                version=d_cfg.get("version", suite["version"]),
                description=d_cfg["description"],
                entries_with_wav=sub_pairs,
                suites_root=suites_root,
                created_at_iso=created_at,
            )
            sealed_results.append(d_res)

    update_collection_registry(suites_root)
    log(json.dumps({"sealed": sealed_results}, indent=2, ensure_ascii=False))


def cmd_verify(args: argparse.Namespace) -> None:
    suites_root = (args.repo / "suites").resolve()
    cat = json.loads((suites_root / "catalog.json").read_text(encoding="utf-8"))
    filter_set = set(args.suites.split(",")) if args.suites else None
    results = []
    for d in cat.get("datasets", []):
        did = d["datasetId"]
        if filter_set and did not in filter_set:
            continue
        if not did.startswith("synth-"):
            continue
        sdir = suites_root / d["relativeDir"]
        results.append(verify_dataset_directory(sdir))
        card = json.loads((sdir / "dataset.json").read_text(encoding="utf-8"))
        write_suite_readme(card, sdir)
    update_collection_registry(suites_root)
    log(json.dumps({"verifiedSynthSuites": results}, indent=2, ensure_ascii=False))


def main() -> None:
    parser = argparse.ArgumentParser(description="Speedo declarative synthetic suite compiler.")
    sub = parser.add_subparsers(dest="command", required=True)
    for cmd in ("validate", "plan", "build", "verify"):
        p = sub.add_parser(cmd)
        p.add_argument(
            "--repo",
            type=Path,
            default=Path.home() / "workspace/work/teams/teams-eval-cases",
            help="Target suite collection repo containing blueprints/ and suites/.",
        )
        p.add_argument("--suites", type=str, default=None, help="Comma-separated datasetId filter.")
        p.add_argument("--model", type=str, default=DEFAULT_TTS_MODEL)
        p.add_argument("--cache-dir", type=Path, default=default_cache_dir())
        if cmd == "build":
            p.add_argument("--workers", type=int, default=4)
            p.add_argument("--min-interval", type=float, default=4.2, help="Per-model pacing interval in seconds.")
            p.add_argument("--model-pool", type=str, default=None, help="Optional comma-separated Gemini TTS model IDs.")
            p.add_argument("--tts-backend", type=str, default="gemini", help="gemini (default) or kiwy:<model_id>.")
            p.add_argument("--kiwy-url", type=str, default="http://127.0.0.1:37070/v1")

    args = parser.parse_args()
    if args.command == "validate":
        cmd_validate_or_plan(args, is_plan=False)
    elif args.command == "plan":
        cmd_validate_or_plan(args, is_plan=True)
    elif args.command == "build":
        cmd_build(args)
    elif args.command == "verify":
        cmd_verify(args)


if __name__ == "__main__":
    main()
