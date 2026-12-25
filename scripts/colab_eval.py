#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "google-auth>=2.35.0",
#   "httpx>=0.27.0",
#   "requests>=2.32.0",
#   "zstandard>=0.23.0",
# ]
# ///
"""
Speedo Colab GPU ASR Evaluation Orchestrator (MVP).

Dispatches open-source ASR model inference to Google Colab GPUs via the
`colab-fleet` official remote MCP provisioner, stages Speedo suites via either
direct upload (<75 MiB small suites) or short-lived least-privilege Google Drive
Service Account tokens (for large/full suites up to all 21 suites / 2.97 GiB),
collects pure Speedo `BatchTraceFile` archives, and imports them locally via
`bun run speedo -- import-traces`.

Usage:
  uv run scripts/colab_eval.py check-gdrive
  uv run scripts/colab_eval.py run \
    --model Systran/faster-whisper-large-v3 \
    --backend faster-whisper \
    --suites smoke-v1.0 \
    --accel g4,h100,a100
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent
LOCK_FILE = REPO_ROOT / "scripts" / "datasets.lock.json"
DEFAULT_GDRIVE_SA_KEY = Path.home() / ".config" / "speedo" / "colab-gdrive-reader.json"
DEFAULT_GDRIVE_DATASETS_FOLDER_ID = "1AfbFFhmJMdbM2pdqYlNwExSiXR_I5XTe"
DEFAULT_COLAB_FLEET_CANDIDATES = (
    Path.home()
    / "workspace"
    / "personal"
    / "system"
    / "system2"
    / "antigravity"
    / "skills"
    / "colab-fleet"
    / "scripts"
    / "colab_fleet.py",
)
UPLOAD_MAX_BYTES = 75 * 1024 * 1024
DRIVE_READONLY_SCOPES = ["https://www.googleapis.com/auth/drive.readonly"]


def resolve_default_speedo_home() -> Path:
    for env_key in ("SPEEDO_DATA_DIR", "SPEEDO_HOME"):
        val = os.environ.get(env_key, "").strip()
        if val:
            return Path(val).expanduser().resolve()
    return (Path.home() / ".speedo").resolve()


def _list_suite_subdirs(directory: Path) -> list[Path]:
    if not directory.is_dir():
        return []
    return [
        child
        for child in sorted(directory.iterdir())
        if child.is_dir() and not child.name.startswith((".", "_")) and (child / "dataset.json").is_file()
    ]


def _resolve_suite_dirs(raw_path: Path) -> list[Path]:
    root = raw_path.expanduser().resolve()
    if not root.is_dir():
        return []
    nested = root / "suites"
    if nested.is_dir():
        nested_suites = _list_suite_subdirs(nested)
        if nested_suites or (nested / "catalog.json").is_file():
            return nested_suites
    direct = _list_suite_subdirs(root)
    if direct or (root / "catalog.json").is_file():
        return direct
    if (root / "dataset.json").is_file():
        return [root]
    return []


def discover_local_datasets(
    data_root: Path,
) -> dict[str, tuple[Path, dict[str, Any], str]]:
    roots: list[tuple[str, Path]] = []
    seen: set[Path] = set()

    def push(kind: str, p: Path) -> None:
        r = p.expanduser().resolve()
        if r not in seen:
            seen.add(r)
            roots.append((kind, r))

    builtin = REPO_ROOT / "suites"
    if builtin.is_dir():
        push("builtin", builtin)

    app_db = data_root / "app.sqlite"
    if app_db.is_file():
        conn = sqlite3.connect(f"file:{app_db}?mode=ro", uri=True)
        try:
            row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'primary'").fetchone()
            if row:
                for src in (json.loads(row[0]).get("suiteSources") or []):
                    if isinstance(src, dict) and src.get("enabled", True) and str(src.get("path") or "").strip():
                        push("external", Path(str(src["path"]).strip()))
        finally:
            conn.close()

    env_paths = os.environ.get("SPEEDO_SUITE_PATHS", "").strip()
    if env_paths:
        for item in env_paths.split(os.pathsep):
            if item.strip():
                push("external", Path(item.strip()))

    discovered: dict[str, tuple[Path, dict[str, Any], str]] = {}
    for kind, root_path in roots:
        for ds_dir in _resolve_suite_dirs(root_path):
            card = json.loads((ds_dir / "dataset.json").read_text(encoding="utf-8"))
            discovered[card["datasetId"]] = (ds_dir, card, kind)
    return discovered


def resolve_colab_fleet_script(explicit: str | None) -> Path:
    candidates = []
    if explicit:
        candidates.append(Path(explicit).expanduser())
    env_val = os.environ.get("COLAB_FLEET_SCRIPT", "").strip()
    if env_val:
        candidates.append(Path(env_val).expanduser())
    candidates.extend(DEFAULT_COLAB_FLEET_CANDIDATES)
    for cand in candidates:
        if cand.is_file():
            return cand.resolve()
    raise FileNotFoundError(
        "colab_fleet.py not found. Pass --colab-fleet-script or set COLAB_FLEET_SCRIPT."
    )


def resolve_sa_key_path(explicit: str | None) -> Path:
    if explicit:
        return Path(explicit).expanduser().resolve()
    env_val = os.environ.get("SPEEDO_GDRIVE_SA_KEY", "").strip()
    if env_val:
        return Path(env_val).expanduser().resolve()
    return DEFAULT_GDRIVE_SA_KEY.resolve()


def resolve_gdrive_folder_id(explicit: str | None) -> str:
    if explicit:
        return explicit.strip()
    env_val = os.environ.get("SPEEDO_GDRIVE_DATASETS_FOLDER_ID", "").strip()
    if env_val:
        return env_val
    return DEFAULT_GDRIVE_DATASETS_FOLDER_ID


def slugify_provider_id(model: str) -> str:
    raw = re.sub(r"[^a-zA-Z0-9._-]+", "-", model.strip().lower()).strip("-._")
    if not raw.startswith("colab-"):
        raw = f"colab-{raw}"
    return raw[:64]


def load_datasets_lock() -> dict[str, dict[str, Any]]:
    if not LOCK_FILE.is_file():
        return {}
    data = json.loads(LOCK_FILE.read_text(encoding="utf-8"))
    return dict(data.get("datasets") or {})


def mint_gdrive_readonly_token(sa_key_path: Path) -> tuple[str, str]:
    from google.auth.transport.requests import Request
    from google.oauth2 import service_account

    if not sa_key_path.is_file():
        raise FileNotFoundError(
            f"Google Drive Service Account key not found at {sa_key_path}. "
            "Set --gdrive-sa-key / SPEEDO_GDRIVE_SA_KEY or follow Option A setup."
        )
    creds = service_account.Credentials.from_service_account_file(
        str(sa_key_path), scopes=DRIVE_READONLY_SCOPES
    )
    creds.refresh(Request())
    if not creds.token:
        raise RuntimeError("Failed to mint short-lived Google Drive access token from SA key")
    return str(creds.token), str(creds.service_account_email or "")


def drive_list_children(token: str, folder_id: str) -> list[dict[str, Any]]:
    headers = {"Authorization": f"Bearer {token}"}
    out: list[dict[str, Any]] = []
    page_token: str | None = None
    with httpx.Client(timeout=30.0) as client:
        while True:
            params: dict[str, Any] = {
                "q": f"'{folder_id}' in parents and trashed = false",
                "fields": "nextPageToken,files(id,name,mimeType,size)",
                "pageSize": 200,
                "supportsAllDrives": "true",
                "includeItemsFromAllDrives": "true",
            }
            if page_token:
                params["pageToken"] = page_token
            resp = client.get(
                "https://www.googleapis.com/drive/v3/files",
                headers=headers,
                params=params,
            )
            if resp.status_code >= 400:
                raise RuntimeError(
                    f"Google Drive API list failed (HTTP {resp.status_code}): {resp.text[:400]}"
                )
            payload = resp.json()
            out.extend(payload.get("files") or [])
            page_token = payload.get("nextPageToken")
            if not page_token:
                break
    return out


def resolve_gdrive_bundle_files(
    token: str, datasets_folder_id: str
) -> dict[str, dict[str, Any]]:
    top = drive_list_children(token, datasets_folder_id)
    bundles_folder = next(
        (
            f
            for f in top
            if f.get("name") == "bundles"
            and f.get("mimeType") == "application/vnd.google-apps.folder"
        ),
        None,
    )
    if not bundles_folder:
        raise RuntimeError(
            f"Folder '{datasets_folder_id}' does not contain a 'bundles' subfolder. "
            "Verify you shared <My Drive>/speedo/datasets with the Service Account."
        )
    bundle_entries = drive_list_children(token, str(bundles_folder["id"]))
    by_dataset: dict[str, dict[str, Any]] = {}
    for item in bundle_entries:
        name = str(item.get("name") or "")
        if not name.endswith(".tar.zst"):
            continue
        did = name[: -len(".tar.zst")]
        by_dataset[did] = {
            "fileId": str(item["id"]),
            "name": name,
            "size": int(item.get("size") or 0),
        }
    return by_dataset


def pack_local_upload_bundle(
    target_suites: list[str],
    discovered: dict[str, tuple[Path, dict[str, Any], str]],
    out_tar_gz: Path,
) -> tuple[int, list[dict[str, Any]]]:
    suite_metas: list[dict[str, Any]] = []
    seen_wavs: set[str] = set()
    with tarfile.open(out_tar_gz, "w:gz") as tf:
        for did in target_suites:
            if did not in discovered:
                raise KeyError(f"Suite '{did}' not found in local Speedo suite sources")
            ds_dir, card, _ = discovered[did]
            manifest_path = ds_dir / (card.get("manifestFile") or "manifest.jsonl")
            manifest_bytes = manifest_path.read_bytes()
            manifest_sha = hashlib.sha256(manifest_bytes).hexdigest()
            if manifest_sha != card["manifestSha256"]:
                raise ValueError(f"Local manifest SHA mismatch for '{did}'")

            suite_metas.append(
                {
                    "datasetId": did,
                    "manifestSha256": manifest_sha,
                    "sampleCount": card["sampleCount"],
                }
            )
            for fname in ("dataset.json", "manifest.jsonl"):
                src = ds_dir / fname
                data = src.read_bytes()
                ti = tarfile.TarInfo(name=f"suites/{did}/{fname}")
                ti.size = len(data)
                tf.addfile(ti, io.BytesIO(data))

            for line in manifest_bytes.decode("utf-8").splitlines():
                if not line.strip():
                    continue
                row = json.loads(line)
                sha = str(row["audio"]["sha256"])
                if sha in seen_wavs:
                    continue
                seen_wavs.add(sha)
                wav_src = ds_dir / row["audio"]["relativePath"]
                if not wav_src.is_file():
                    raise FileNotFoundError(f"Missing WAV file: {wav_src}")
                data = wav_src.read_bytes()
                ti = tarfile.TarInfo(name=f"pool/{sha[:2]}/{sha}.wav")
                ti.size = len(data)
                tf.addfile(ti, io.BytesIO(data))

    return out_tar_gz.stat().st_size, suite_metas


def build_remote_worker_source(job_spec: dict[str, Any], custom_adapter_code: str | None) -> str:
    spec_json = json.dumps(job_spec, ensure_ascii=False, indent=2)
    custom_literal = json.dumps(custom_adapter_code or "")
    return f'''#!/usr/bin/env python3
"""Speedo Colab GPU ASR remote worker (generated by scripts/colab_eval.py)."""
from __future__ import annotations

import hashlib
import io
import json
import os
import platform
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

JOB_SPEC = json.loads({json.dumps(spec_json)})
CUSTOM_ADAPTER_CODE = {custom_literal}

WORK_ROOT = Path("/content/speedo_colab_work")
POOL_ROOT = WORK_ROOT / "pool"
SUITES_ROOT = WORK_ROOT / "suites"
TRACES_ROOT = WORK_ROOT / "traces_out"
OUT_TAR_GZ = Path("/content/traces_bundle.tar.gz")
OUT_RESULT = Path("/content/result.json")


def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%H:%M:%S")
    print(f"[speedo-colab {{ts}}] {{msg}}", flush=True)


def run_pip(packages: list[str], extra_args: list[str] | None = None) -> None:
    if not packages:
        return
    cmd = [sys.executable, "-m", "pip", "install", "-q", "--disable-pip-version-check"]
    if extra_args:
        cmd.extend(extra_args)
    cmd.extend(packages)
    log(f"pip install: {{' '.join(packages)}}")
    subprocess.run(cmd, check=True, stdin=subprocess.DEVNULL)


def ensure_deps(backend: str, transport: str) -> None:
    os.environ.setdefault("HF_HUB_ENABLE_HF_TRANSFER", "1")
    base_pkgs = ["hf_transfer", "soundfile"]
    if transport == "gdrive":
        base_pkgs.append("zstandard")
    if backend == "faster-whisper":
        base_pkgs.extend(["faster-whisper>=1.1.0", "nvidia-cublas-cu12", "nvidia-cudnn-cu12"])
    elif backend == "hf-asr":
        base_pkgs.extend(["transformers>=4.49.0", "accelerate>=1.0.0"])
    elif backend == "custom":
        for pkg in JOB_SPEC.get("extraDeps") or []:
            base_pkgs.append(pkg)
    run_pip(base_pkgs)


def preload_cuda12_libs() -> None:
    import ctypes
    import glob
    import site

    roots = list(site.getsitepackages())
    user_site = site.getusersitepackages()
    if user_site:
        roots.append(user_site)
    patterns = (
        "nvidia/cublas/lib/libcublas.so.12",
        "nvidia/cublas/lib/libcublasLt.so.12",
        "nvidia/cudnn/lib/libcudnn.so.9",
        "nvidia/cudnn/lib/libcudnn_ops.so.9",
        "nvidia/cudnn/lib/libcudnn_cnn.so.9",
    )
    for root in roots:
        for rel in patterns:
            for path in glob.glob(os.path.join(root, rel)):
                try:
                    ctypes.CDLL(path, mode=ctypes.RTLD_GLOBAL)
                except OSError:
                    pass


def gpu_info() -> dict[str, Any]:
    import torch

    if not torch.cuda.is_available():
        return {{"cudaAvailable": False, "gpu": "CPU", "vramGb": 0.0, "torch": torch.__version__}}
    props = torch.cuda.get_device_properties(0)
    return {{
        "cudaAvailable": True,
        "gpu": props.name,
        "vramGb": round(props.total_memory / (1024**3), 2),
        "cudaVersion": torch.version.cuda,
        "torch": torch.__version__,
        "python": platform.python_version(),
    }}


def cuda_sync() -> None:
    import torch

    if torch.cuda.is_available():
        torch.cuda.synchronize()


def make_silence_wav(path: Path, duration_s: float = 0.5, sr: int = 16000) -> None:
    import wave

    path.parent.mkdir(parents=True, exist_ok=True)
    nframes = int(duration_s * sr)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(b"\\x00\\x00" * nframes)


def load_audio_16k_f32(wav_path: str) -> Any:
    import numpy as np
    import soundfile as sf

    audio, sr = sf.read(wav_path, dtype="float32", always_2d=False)
    if audio.ndim > 1:
        audio = audio.mean(axis=1).astype(np.float32)
    if sr != 16000 and len(audio) > 0:
        n_out = max(1, int(round(len(audio) * 16000 / sr)))
        x_old = np.linspace(0.0, 1.0, len(audio), endpoint=False)
        x_new = np.linspace(0.0, 1.0, n_out, endpoint=False)
        audio = np.interp(x_new, x_old, audio).astype(np.float32)
    return np.ascontiguousarray(audio, dtype=np.float32)


def load_backend(backend: str, model_id: str, dtype: str) -> tuple[Any, dict[str, Any]]:
    import torch

    has_cuda = torch.cuda.is_available()
    device = "cuda" if has_cuda else "cpu"

    if backend == "faster-whisper":
        if has_cuda:
            preload_cuda12_libs()
        from faster_whisper import WhisperModel

        compute_type = dtype if has_cuda else "int8"
        if compute_type == "bfloat16":
            compute_type = "float16"
        log(f"Loading faster-whisper model={{model_id}} device={{device}} compute_type={{compute_type}}")
        model = WhisperModel(model_id, device=device, compute_type=compute_type)

        def transcribe(wav_path: str, language: str | None) -> dict[str, Any]:
            audio_16k = load_audio_16k_f32(wav_path)
            kwargs: dict[str, Any] = {{
                "word_timestamps": True,
                "vad_filter": bool(JOB_SPEC.get("vadFilter", False)),
                "beam_size": int(JOB_SPEC.get("beamSize", 5)),
            }}
            if language:
                kwargs["language"] = language
            cuda_sync()
            t0 = time.perf_counter()
            segments_iter, info = model.transcribe(audio_16k, **kwargs)
            segments = list(segments_iter)
            cuda_sync()
            decode_ms = round((time.perf_counter() - t0) * 1000.0, 3)

            text = " ".join((seg.text or "").strip() for seg in segments if (seg.text or "").strip()).strip()
            words = []
            for seg in segments:
                for w in getattr(seg, "words", None) or []:
                    token = (w.word or "").strip()
                    if not token:
                        continue
                    words.append(
                        {{
                            "word": token,
                            "startMs": round(float(w.start) * 1000.0, 1),
                            "endMs": round(float(w.end) * 1000.0, 1),
                            "confidence": round(float(w.probability), 4)
                            if getattr(w, "probability", None) is not None
                            else None,
                        }}
                    )
            return {{
                "text": text,
                "words": words,
                "engineReportedDecodeMs": decode_ms,
                "rawPayload": {{
                    "language": getattr(info, "language", None),
                    "languageProbability": getattr(info, "language_probability", None),
                    "duration": getattr(info, "duration", None),
                }},
            }}

        caps = {{
            "supportsBatch": True,
            "supportsStreaming": False,
            "supportsPartials": False,
            "supportsDiarization": False,
            "supportsWordTimestamps": True,
            "supportsContextualBiasing": False,
            "outputsFormattedText": True,
            "itnToggleable": False,
            "supportsCleanMode": False,
            "supportsCodeSwitching": True,
            "supportsAutoLid": True,
            "supportedSampleRates": [16000],
        }}
        return transcribe, caps

    if backend == "hf-asr":
        from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline

        torch_dtype = (
            torch.bfloat16
            if (has_cuda and dtype == "bfloat16")
            else (torch.float16 if has_cuda else torch.float32)
        )
        log(f"Loading hf-asr model={{model_id}} device={{device}} dtype={{torch_dtype}}")
        model = AutoModelForSpeechSeq2Seq.from_pretrained(
            model_id,
            torch_dtype=torch_dtype,
            low_cpu_mem_usage=True,
            trust_remote_code=bool(JOB_SPEC.get("trustRemoteCode", False)),
        )
        model.to(device)
        processor = AutoProcessor.from_pretrained(
            model_id,
            trust_remote_code=bool(JOB_SPEC.get("trustRemoteCode", False)),
        )
        asr_pipe = pipeline(
            "automatic-speech-recognition",
            model=model,
            tokenizer=processor.tokenizer,
            feature_extractor=processor.feature_extractor,
            torch_dtype=torch_dtype,
            device=0 if has_cuda else -1,
            chunk_length_s=30,
        )

        def transcribe(wav_path: str, language: str | None) -> dict[str, Any]:
            gen_kwargs: dict[str, Any] = {{}}
            if language:
                gen_kwargs["language"] = language
            cuda_sync()
            t0 = time.perf_counter()
            out = asr_pipe(wav_path, generate_kwargs=gen_kwargs or None)
            cuda_sync()
            decode_ms = round((time.perf_counter() - t0) * 1000.0, 3)
            text = str(out.get("text") or "").strip() if isinstance(out, dict) else str(out).strip()
            return {{
                "text": text,
                "engineReportedDecodeMs": decode_ms,
                "rawPayload": {{"backend": "hf-asr"}},
            }}

        caps = {{
            "supportsBatch": True,
            "supportsStreaming": False,
            "supportsPartials": False,
            "supportsDiarization": False,
            "supportsWordTimestamps": False,
            "supportsContextualBiasing": False,
            "outputsFormattedText": True,
            "itnToggleable": False,
            "supportsCleanMode": False,
            "supportsCodeSwitching": True,
            "supportsAutoLid": True,
            "supportedSampleRates": [16000],
        }}
        return transcribe, caps

    if backend == "custom":
        ns: dict[str, Any] = {{}}
        exec(compile(CUSTOM_ADAPTER_CODE, "<custom_adapter>", "exec"), ns)
        if "load_adapter" not in ns:
            raise RuntimeError("Custom adapter must define load_adapter(model_id, device, dtype)")
        fn, caps = ns["load_adapter"](model_id, device, dtype)
        return fn, caps

    raise ValueError(f"Unsupported backend: {{backend}}")


def stage_suites_from_upload() -> dict[str, tuple[dict[str, Any], list[dict[str, Any]]]]:
    bundle_path = Path("/content/speedo_upload_bundle.tar.gz")
    if not bundle_path.is_file():
        raise FileNotFoundError(f"Uploaded suite bundle missing: {{bundle_path}}")
    log(f"Extracting uploaded suite bundle ({{bundle_path.stat().st_size / (1024*1024):.2f}} MiB)...")
    with tarfile.open(bundle_path, "r:gz") as tf:
        tf.extractall(WORK_ROOT, filter="data")

    loaded: dict[str, tuple[dict[str, Any], list[dict[str, Any]]]] = {{}}
    for item in JOB_SPEC["suites"]:
        did = item["datasetId"]
        ds_dir = SUITES_ROOT / did
        manifest_bytes = (ds_dir / "manifest.jsonl").read_bytes()
        sha = hashlib.sha256(manifest_bytes).hexdigest()
        if sha != item["manifestSha256"]:
            raise ValueError(f"Manifest SHA mismatch for {{did}}: {{sha}} != {{item['manifestSha256']}}")
        card = json.loads((ds_dir / "dataset.json").read_text(encoding="utf-8"))
        samples = [json.loads(line) for line in manifest_bytes.decode("utf-8").splitlines() if line.strip()]
        loaded[did] = (card, samples)
    return loaded


def stage_suites_from_gdrive() -> tuple[dict[str, tuple[dict[str, Any], list[dict[str, Any]]]], float]:
    import requests
    import zstandard as zstd

    token = os.environ.get("GDRIVE_ACCESS_TOKEN", "").strip()
    if not token:
        raise RuntimeError("GDRIVE_ACCESS_TOKEN missing in remote environment")
    headers = {{"Authorization": f"Bearer {{token}}"}}
    loaded: dict[str, tuple[dict[str, Any], list[dict[str, Any]]]] = {{}}
    t_dl0 = time.perf_counter()
    try:
        for item in JOB_SPEC["suites"]:
            did = item["datasetId"]
            file_id = item["gdriveFileId"]
            expected_bundle_sha = item["bundleSha256"]
            url = f"https://www.googleapis.com/drive/v3/files/{{file_id}}?alt=media"
            log(f"Downloading {{did}}.tar.zst from Google Drive (file_id={{file_id}})...")
            tmp_bundle = WORK_ROOT / f"{{did}}.tar.zst"
            tmp_bundle.parent.mkdir(parents=True, exist_ok=True)
            h = hashlib.sha256()
            total_bytes = 0
            t0 = time.perf_counter()
            with requests.get(url, headers=headers, stream=True, timeout=300) as resp:
                if resp.status_code >= 400:
                    raise RuntimeError(f"GDrive download failed for {{did}}: HTTP {{resp.status_code}}")
                with tmp_bundle.open("wb") as out_f:
                    for chunk in resp.iter_content(chunk_size=8 * 1024 * 1024):
                        if chunk:
                            out_f.write(chunk)
                            h.update(chunk)
                            total_bytes += len(chunk)
            dl_s = time.perf_counter() - t0
            got_sha = h.hexdigest()
            if expected_bundle_sha and got_sha != expected_bundle_sha:
                raise ValueError(f"Bundle SHA mismatch for {{did}}: {{got_sha}} != {{expected_bundle_sha}}")
            mbps = (total_bytes / (1024 * 1024)) / max(dl_s, 0.001)
            log(f"Downloaded {{did}}.tar.zst ({{total_bytes / (1024*1024):.1f}} MiB in {{dl_s:.2f}}s, {{mbps:.1f}} MiB/s)")

            ds_dir = SUITES_ROOT / did
            ds_dir.mkdir(parents=True, exist_ok=True)
            dctx = zstd.ZstdDecompressor()
            with tmp_bundle.open("rb") as raw_in:
                with dctx.stream_reader(raw_in) as zstream:
                    with tarfile.open(fileobj=zstream, mode="r|") as tf:
                        for member in tf:
                            if not member.isfile():
                                continue
                            rel = member.name.lstrip("./")
                            fobj = tf.extractfile(member)
                            if fobj is None:
                                continue
                            data = fobj.read()
                            if rel.startswith("meta/"):
                                dst = ds_dir / rel[len("meta/"):]
                                dst.parent.mkdir(parents=True, exist_ok=True)
                                dst.write_bytes(data)
                            elif rel.startswith("pool/"):
                                dst = POOL_ROOT / rel[len("pool/"):]
                                if not dst.exists():
                                    dst.parent.mkdir(parents=True, exist_ok=True)
                                    dst.write_bytes(data)
            tmp_bundle.unlink(missing_ok=True)

            manifest_bytes = (ds_dir / "manifest.jsonl").read_bytes()
            m_sha = hashlib.sha256(manifest_bytes).hexdigest()
            if m_sha != item["manifestSha256"]:
                raise ValueError(f"Manifest SHA mismatch for {{did}}: {{m_sha}} != {{item['manifestSha256']}}")
            card = json.loads((ds_dir / "dataset.json").read_text(encoding="utf-8"))
            samples = [json.loads(line) for line in manifest_bytes.decode("utf-8").splitlines() if line.strip()]
            loaded[did] = (card, samples)
    finally:
        # Discard short-lived Drive token immediately after staging completes
        os.environ.pop("GDRIVE_ACCESS_TOKEN", None)

    return loaded, round(time.perf_counter() - t_dl0, 2)


def normalize_lang_hint(raw_lang: str | None) -> str | None:
    if not raw_lang:
        return None
    low = raw_lang.strip().lower()
    if not low or low in ("none", "multi", "auto", "zh-en") or "-" in low:
        return low.split("-")[0] if low in ("zh-tw", "en-us", "en-gb", "en-in", "en-au") else None
    return low


def main() -> int:
    t_all0 = time.perf_counter()
    if WORK_ROOT.exists():
        shutil.rmtree(WORK_ROOT)
    WORK_ROOT.mkdir(parents=True, exist_ok=True)
    POOL_ROOT.mkdir(parents=True, exist_ok=True)
    SUITES_ROOT.mkdir(parents=True, exist_ok=True)
    TRACES_ROOT.mkdir(parents=True, exist_ok=True)

    backend = JOB_SPEC["backend"]
    transport = JOB_SPEC["transport"]
    model_id = JOB_SPEC["model"]
    dtype = JOB_SPEC["dtype"]

    ensure_deps(backend, transport)
    hw = gpu_info()
    log(f"Hardware: {{json.dumps(hw)}}")

    # 1. Pre-flight: download & load model + warmup BEFORE fetching datasets
    t_load0 = time.perf_counter()
    transcribe_fn, capabilities = load_backend(backend, model_id, dtype)
    load_s = round(time.perf_counter() - t_load0, 2)
    warmup_wav = WORK_ROOT / "warmup.wav"
    make_silence_wav(warmup_wav)
    _ = transcribe_fn(str(warmup_wav), None)
    log(f"Model loaded & warmed up in {{load_s:.2f}}s")

    # 2. Stage datasets
    if transport == "upload":
        t_st0 = time.perf_counter()
        loaded_suites = stage_suites_from_upload()
        stage_s = round(time.perf_counter() - t_st0, 2)
    elif transport == "gdrive":
        loaded_suites, stage_s = stage_suites_from_gdrive()
    else:
        raise ValueError(f"Unknown transport: {{transport}}")

    # 3. Content-addressed deduplicated inference
    force_locale = bool(JOB_SPEC.get("forceSampleLocale", False))
    explicit_lang = JOB_SPEC.get("language") or None

    def effective_lang_for(sample: dict[str, Any]) -> str | None:
        if explicit_lang:
            return explicit_lang
        if not force_locale:
            return None
        gt = sample.get("groundTruth") or {{}}
        if gt.get("isNonSpeechFixture"):
            return None
        return normalize_lang_hint(gt.get("language"))

    unique_tasks: dict[tuple[str, str | None], Path] = {{}}
    total_refs = 0
    for did, (_card, samples) in loaded_suites.items():
        for s in samples:
            total_refs += 1
            sha = s["audio"]["sha256"]
            lang_key = effective_lang_for(s)
            key = (sha, lang_key)
            if key not in unique_tasks:
                unique_tasks[key] = POOL_ROOT / sha[:2] / f"{{sha}}.wav"

    log(
        f"Prepared {{len(loaded_suites)}} suite(s), {{total_refs}} total samples -> "
        f"{{len(unique_tasks)}} unique (audio_sha, lang) inference tasks"
    )

    cache_results: dict[tuple[str, str | None], dict[str, Any]] = {{}}
    t_inf0 = time.perf_counter()
    done_cnt = 0
    err_cnt = 0
    for key, wav_path in unique_tasks.items():
        sha, lang_key = key
        started_iso = datetime.now(timezone.utc).isoformat()
        t0 = time.perf_counter()
        try:
            out = transcribe_fn(str(wav_path), lang_key)
            wall_ms = round((time.perf_counter() - t0) * 1000.0, 3)
            cache_results[key] = {{
                "ok": True,
                "startedAtIso": started_iso,
                "wallElapsedMs": wall_ms,
                "output": out,
            }}
        except Exception as exc:
            err_cnt += 1
            wall_ms = round((time.perf_counter() - t0) * 1000.0, 3)
            cache_results[key] = {{
                "ok": False,
                "startedAtIso": started_iso,
                "wallElapsedMs": wall_ms,
                "errorMessage": f"{{type(exc).__name__}}: {{exc}}",
            }}
        done_cnt += 1
        if done_cnt % 25 == 0 or done_cnt == len(unique_tasks):
            elapsed = time.perf_counter() - t_inf0
            log(f"Inference progress: {{done_cnt}}/{{len(unique_tasks)}} (errors={{err_cnt}}, elapsed={{elapsed:.1f}}s)")

    total_inf_s = round(time.perf_counter() - t_inf0, 2)

    # 4. Materialize per-suite Speedo BatchTraceFile artifacts + run_manifest.json
    manifest_runs: list[dict[str, Any]] = []
    now_iso = datetime.now(timezone.utc).isoformat()
    for item in JOB_SPEC["suites"]:
        did = item["datasetId"]
        card, samples = loaded_suites[did]
        suite_trace_dir = TRACES_ROOT / did / "traces"
        suite_trace_dir.mkdir(parents=True, exist_ok=True)
        suite_wall_ms = 0.0
        for s in samples:
            sid = s["sampleId"]
            sha = s["audio"]["sha256"]
            is_ns = bool((s.get("groundTruth") or {{}}).get("isNonSpeechFixture", False))
            key = (sha, effective_lang_for(s))
            res = cache_results[key]
            suite_wall_ms += float(res["wallElapsedMs"])
            if not res["ok"]:
                trace = {{
                    "kind": "batch_trace",
                    "sampleId": sid,
                    "startedAtIso": res["startedAtIso"],
                    "wallElapsedMs": res["wallElapsedMs"],
                    "callStatus": "error",
                    "errorMessage": res["errorMessage"],
                }}
            else:
                out = res["output"]
                text = str(out.get("text") or "")
                call_status = "empty" if (not is_ns and not text.strip()) else "ok"
                trace = {{
                    "kind": "batch_trace",
                    "sampleId": sid,
                    "startedAtIso": res["startedAtIso"],
                    "wallElapsedMs": res["wallElapsedMs"],
                    "callStatus": call_status,
                    "output": {{
                        "text": text,
                        **({{"words": out["words"]}} if out.get("words") is not None else {{}}),
                        "engineReportedDecodeMs": out.get("engineReportedDecodeMs"),
                        "rawPayload": out.get("rawPayload"),
                    }},
                }}
            (suite_trace_dir / f"{{sid}}.batch.json").write_text(
                json.dumps(trace, ensure_ascii=False) + "\\n", encoding="utf-8"
            )

        manifest_runs.append(
            {{
                "datasetId": did,
                "manifestSha256": item["manifestSha256"],
                "batchWallMs": round(suite_wall_ms, 3),
                "startedAt": now_iso,
                "completedAt": datetime.now(timezone.utc).isoformat(),
                "tracesDir": f"{{did}}/traces",
            }}
        )

    run_manifest = {{
        "schemaVersion": "1.0.0",
        "provider": {{
            "providerId": JOB_SPEC["providerId"],
            "adapterKind": f"colab-{{backend}}",
            "displayName": JOB_SPEC["displayName"],
            "modelName": model_id,
            "modelVersion": f"{{model_id}} ({{dtype}})",
            "location": "local",
            "capabilities": capabilities,
        }},
        "envSnapshot": {{
            **hw,
            "backend": backend,
            "dtype": dtype,
            "transport": transport,
            "modelLoadSeconds": load_s,
            "datasetStageSeconds": stage_s,
            "inferenceSeconds": total_inf_s,
            "uniqueInferenceTasks": len(unique_tasks),
            "totalSuiteSamples": total_refs,
            "inferenceErrors": err_cnt,
        }},
        "invokeConfig": {{
            "concurrency": 1,
            **({{"language": explicit_lang}} if explicit_lang else {{}}),
            **({{"forceSampleLocale": True}} if force_locale else {{}}),
            "extraParams": {{
                "backend": backend,
                "dtype": dtype,
                "gpu": hw.get("gpu", "unknown"),
            }},
        }},
        "runs": manifest_runs,
    }}
    (TRACES_ROOT / "run_manifest.json").write_text(
        json.dumps(run_manifest, ensure_ascii=False, indent=2) + "\\n", encoding="utf-8"
    )

    with tarfile.open(OUT_TAR_GZ, "w:gz") as tf:
        for fpath in sorted(TRACES_ROOT.rglob("*")):
            if fpath.is_file():
                tf.add(fpath, arcname=str(fpath.relative_to(TRACES_ROOT)))

    summary = {{
        "ok": True,
        "providerId": JOB_SPEC["providerId"],
        "model": model_id,
        "backend": backend,
        "transport": transport,
        "hardware": hw,
        "suites": [r["datasetId"] for r in manifest_runs],
        "totalSamples": total_refs,
        "uniqueTasks": len(unique_tasks),
        "errors": err_cnt,
        "timingsSec": {{
            "modelLoad": load_s,
            "datasetStage": stage_s,
            "inference": total_inf_s,
            "total": round(time.perf_counter() - t_all0, 2),
        }},
        "tracesBundleBytes": OUT_TAR_GZ.stat().st_size,
    }}
    OUT_RESULT.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\\n", encoding="utf-8")
    log(f"Done! traces_bundle.tar.gz={{summary['tracesBundleBytes']}} bytes, total={{summary['timingsSec']['total']}}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
'''


def cmd_check_gdrive(args: argparse.Namespace) -> int:
    sa_key = resolve_sa_key_path(args.gdrive_sa_key)
    folder_id = resolve_gdrive_folder_id(args.gdrive_folder_id)
    token, email = mint_gdrive_readonly_token(sa_key)
    bundles = resolve_gdrive_bundle_files(token, folder_id)
    lock = load_datasets_lock()
    missing_remote = sorted(set(lock) - set(bundles))
    total_mib = sum(b["size"] for b in bundles.values()) / (1024 * 1024)
    print(f"Service Account : {email}")
    print(f"Key Path        : {sa_key}")
    print(f"Shared Folder   : {folder_id}")
    print(f"Remote Bundles  : {len(bundles)} ({total_mib:.1f} MiB)")
    print(f"Lock Match      : {len(lock) - len(missing_remote)}/{len(lock)}")
    if missing_remote:
        print(f"Missing Remote  : {', '.join(missing_remote)}")
        return 1
    print("GDrive Option A : OK (ready for headless Colab downloads)")
    return 0


def cmd_run(args: argparse.Namespace) -> int:
    colab_fleet = resolve_colab_fleet_script(args.colab_fleet_script)
    data_root = Path(args.data_dir).expanduser().resolve() if args.data_dir else resolve_default_speedo_home()
    discovered = discover_local_datasets(data_root)
    lock = load_datasets_lock()

    if args.suites.strip().lower() == "all":
        target_suites = sorted(lock.keys())
    else:
        target_suites = [s.strip() for s in args.suites.split(",") if s.strip()]
    if not target_suites:
        raise ValueError("No suites selected. Pass --suites <id1,id2|all>")

    sa_key = resolve_sa_key_path(args.gdrive_sa_key)
    folder_id = resolve_gdrive_folder_id(args.gdrive_folder_id)

    # Determine transport: upload (<75 MiB) vs gdrive
    est_bytes = sum(int((lock.get(did) or {}).get("bundleBytes", 0)) for did in target_suites)
    transport = args.transport
    if transport == "auto":
        if est_bytes > 0 and est_bytes < UPLOAD_MAX_BYTES and not sa_key.is_file():
            transport = "upload"
        elif sa_key.is_file() and est_bytes >= UPLOAD_MAX_BYTES:
            transport = "gdrive"
        elif est_bytes > 0 and est_bytes < UPLOAD_MAX_BYTES:
            transport = "upload"
        else:
            transport = "gdrive"

    provider_id = args.provider_id or slugify_provider_id(args.model)
    display_name = args.display_name or f"{args.model.split('/')[-1]} (Colab)"
    custom_code: str | None = None
    if args.backend == "custom":
        if not args.adapter_file:
            raise ValueError("--backend custom requires --adapter-file")
        custom_code = Path(args.adapter_file).expanduser().read_text(encoding="utf-8")

    staging_dir = Path(tempfile.mkdtemp(prefix="speedo-colab-eval-"))
    try:
        suite_entries: list[dict[str, Any]] = []
        extra_inputs: list[str] = []
        extra_env: list[str] = []

        if transport == "upload":
            upload_tar = staging_dir / "speedo_upload_bundle.tar.gz"
            size_bytes, metas = pack_local_upload_bundle(target_suites, discovered, upload_tar)
            if size_bytes >= UPLOAD_MAX_BYTES:
                raise RuntimeError(
                    f"Packed upload bundle is {size_bytes / (1024*1024):.1f} MiB (>= 75 MiB). "
                    "Use --transport gdrive with Option A Service Account instead."
                )
            suite_entries = metas
            extra_inputs.append(str(upload_tar))
            print(
                f"[colab_eval] transport=upload ({size_bytes / (1024*1024):.2f} MiB) "
                f"for {len(target_suites)} suite(s): {', '.join(target_suites)}"
            )
        elif transport == "gdrive":
            token, email = mint_gdrive_readonly_token(sa_key)
            remote_bundles = resolve_gdrive_bundle_files(token, folder_id)
            for did in target_suites:
                if did not in remote_bundles:
                    raise KeyError(f"Suite '{did}.tar.zst' not found in GDrive folder '{folder_id}'")
                lock_rec = lock.get(did)
                if not lock_rec:
                    raise KeyError(f"Suite '{did}' not found in scripts/datasets.lock.json")
                suite_entries.append(
                    {
                        "datasetId": did,
                        "manifestSha256": lock_rec["manifestSha256"],
                        "bundleSha256": lock_rec["bundleSha256"],
                        "bundleBytes": lock_rec["bundleBytes"],
                        "gdriveFileId": remote_bundles[did]["fileId"],
                    }
                )
            extra_env.append(f"GDRIVE_ACCESS_TOKEN={token}")
            print(
                f"[colab_eval] transport=gdrive (SA={email}, {est_bytes / (1024*1024):.1f} MiB) "
                f"for {len(target_suites)} suite(s)"
            )
        else:
            raise ValueError(f"Unsupported transport: {transport}")

        job_spec = {
            "providerId": provider_id,
            "displayName": display_name,
            "model": args.model,
            "backend": args.backend,
            "dtype": args.dtype,
            "transport": transport,
            "language": args.language,
            "forceSampleLocale": bool(args.force_sample_locale),
            "vadFilter": bool(args.vad_filter),
            "beamSize": int(args.beam_size),
            "trustRemoteCode": bool(args.trust_remote_code),
            "extraDeps": [x.strip() for x in (args.extra_deps or "").split(",") if x.strip()],
            "suites": suite_entries,
        }
        worker_path = staging_dir / "worker.py"
        worker_path.write_text(
            build_remote_worker_source(job_spec, custom_code), encoding="utf-8"
        )

        label = args.label or f"speedo-{provider_id[:24]}-{target_suites[0][:16]}"
        cmd = [
            sys.executable,
            str(colab_fleet),
            "run-script",
            str(worker_path),
            "--accel",
            args.accel,
            "--outputs",
            "/content/traces_bundle.tar.gz,/content/result.json",
            "--timeout",
            str(args.timeout),
            "--retries",
            "0",
            "--provision-rounds",
            str(args.provision_rounds),
            "--min-ccu",
            str(args.min_ccu),
            "--label",
            label,
        ]
        if args.no_high_mem:
            cmd.append("--no-high-mem")
        if extra_inputs:
            cmd.extend(["--inputs", ",".join(extra_inputs)])
        if args.hf_token:
            extra_env.append(f"HF_TOKEN={args.hf_token}")
        for kv in extra_env:
            cmd.extend(["--env", kv])
        if args.async_mode:
            cmd.append("--async")

        if args.dry_run:
            safe_cmd = [
                (
                    f"{c.split('=', 1)[0]}=<REDACTED>"
                    if c.startswith(("GDRIVE_ACCESS_TOKEN=", "HF_TOKEN="))
                    else c
                )
                for c in cmd
            ]
            print("[colab_eval] DRY-RUN command:")
            print("  " + " ".join(safe_cmd))
            print(f"[colab_eval] worker script written to: {worker_path}")
            return 0

        proc = subprocess.run(cmd, capture_output=True, text=True, stdin=subprocess.DEVNULL)
        sys.stdout.write(proc.stdout)
        sys.stderr.write(proc.stderr)
        if proc.returncode != 0:
            return proc.returncode

        if args.async_mode:
            print("[colab_eval] Async job enqueued. After completion, import traces with:")
            print("  bun run speedo -- import-traces <artifacts>/traces_bundle.tar.gz")
            return 0

        art_match = re.search(r"artifacts=(\S+)", proc.stdout)
        if not art_match:
            raise RuntimeError("Could not parse artifacts=<dir> from colab_fleet.py output")
        art_dir = Path(art_match.group(1))
        traces_bundle = art_dir / "traces_bundle.tar.gz"
        result_json = art_dir / "result.json"
        if not traces_bundle.is_file():
            raise FileNotFoundError(f"Expected traces bundle missing: {traces_bundle}")
        if result_json.is_file():
            print("\n[colab_eval] Remote summary:")
            print(result_json.read_text(encoding="utf-8").strip())

        if args.no_import:
            print(f"\n[colab_eval] --no-import set. Trace bundle saved at: {traces_bundle}")
            return 0

        import_env = dict(os.environ)
        if args.data_dir:
            import_env["SPEEDO_DATA_DIR"] = str(data_root)
        imp_cmd = ["bun", "run", "speedo", "--", "import-traces", str(traces_bundle)]
        print(f"\n[colab_eval] Importing traces into Speedo (dataDir={data_root})...")
        imp = subprocess.run(imp_cmd, cwd=str(REPO_ROOT), env=import_env, stdin=subprocess.DEVNULL)
        return imp.returncode
    finally:
        if not args.dry_run:
            shutil.rmtree(staging_dir, ignore_errors=True)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="colab_eval.py")
    sub = p.add_subparsers(dest="command", required=True)

    p_chk = sub.add_parser("check-gdrive", help="Verify Option A read-only Service Account access")
    p_chk.add_argument("--gdrive-sa-key", default=None)
    p_chk.add_argument("--gdrive-folder-id", default=None)
    p_chk.set_defaults(func=cmd_check_gdrive)

    p_run = sub.add_parser("run", help="Run open-source ASR evaluation on Colab GPU")
    p_run.add_argument("--model", required=True, help="HuggingFace repo or model ID")
    p_run.add_argument("--backend", choices=["faster-whisper", "hf-asr", "custom"], default="faster-whisper")
    p_run.add_argument("--adapter-file", default=None, help="Python file for --backend custom")
    p_run.add_argument("--provider-id", default=None)
    p_run.add_argument("--display-name", default=None)
    p_run.add_argument("--suites", required=True, help="Comma-separated dataset IDs or 'all'")
    p_run.add_argument("--transport", choices=["auto", "upload", "gdrive"], default="auto")
    p_run.add_argument("--accel", default="l4,g4,a100,t4")
    p_run.add_argument("--no-high-mem", action="store_true", default=False)
    p_run.add_argument("--dtype", default="float16")
    p_run.add_argument("--language", default=None)
    p_run.add_argument("--force-sample-locale", action="store_true", default=False)
    p_run.add_argument("--vad-filter", action="store_true", default=False)
    p_run.add_argument("--beam-size", type=int, default=5)
    p_run.add_argument("--trust-remote-code", action="store_true", default=False)
    p_run.add_argument("--extra-deps", default="")
    p_run.add_argument("--hf-token", default=None)
    p_run.add_argument("--gdrive-sa-key", default=None)
    p_run.add_argument("--gdrive-folder-id", default=None)
    p_run.add_argument("--colab-fleet-script", default=None)
    p_run.add_argument("--timeout", type=int, default=3600)
    p_run.add_argument("--provision-rounds", type=int, default=5)
    p_run.add_argument("--min-ccu", type=float, default=5.0)
    p_run.add_argument("--label", default=None)
    p_run.add_argument("--async", dest="async_mode", action="store_true", default=False)
    p_run.add_argument("--dry-run", action="store_true", default=False)
    p_run.add_argument("--no-import", action="store_true", default=False)
    p_run.add_argument("--data-dir", default=None, help="Override SPEEDO_DATA_DIR for isolated testing")
    p_run.set_defaults(func=cmd_run)
    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
