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
Speedo Colab GPU ASR Evaluation Orchestrator.

Dispatches open-source ASR model inference to Google Colab GPUs via the
`colab-fleet` official remote MCP provisioner, stages Speedo suites via either
direct upload (<75 MiB small suites) or short-lived least-privilege Google Drive
Service Account tokens (for large/full suites up to all 21 canonical suites /
3.0 GiB), enforces strict wall-clock and stall watchdogs to prevent quota burn,
collects pure Speedo `BatchTraceFile` archives, and imports them locally via
`bun run speedo -- import-traces [--derive-composed]`.

Usage:
  uv run scripts/colab_eval.py check-gdrive
  uv run scripts/colab_eval.py run \
    --model Systran/faster-whisper-large-v3 \
    --backend faster-whisper \
    --suites all \
    --accel g4,h100,a100,l4 \
    --max-wall-minutes 55 \
    --async
  uv run scripts/colab_eval.py import --job-id 26 --derive-composed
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
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent
LOCK_FILE = REPO_ROOT / "scripts" / "datasets.lock.json"
DEFAULT_GDRIVE_SA_KEY = Path.home() / ".config" / "speedo" / "colab-gdrive-reader.json"
DEFAULT_GDRIVE_DATASETS_FOLDER_ID = "1AfbFFhmJMdbM2pdqYlNwExSiXR_I5XTe"
DEFAULT_COLAB_FLEET_STATE = Path.home() / ".local" / "state" / "colab-fleet"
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
DEFAULT_MCP_PROJECT = "hexly-ai"
DEFAULT_CONFLICT_WAIT_SEC = 600
DEFAULT_CONFLICT_RETRIES = 3
ACCOUNT_CONFLICT_EXIT_CODE = 75
SUPPORTED_BACKENDS = (
    "faster-whisper",
    "hf-asr",
    "vllm-audio",
    "nemo",
    "funasr",
    "custom",
)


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
        if child.is_dir()
        and not child.name.startswith((".", "_"))
        and (child / "dataset.json").is_file()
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
            row = conn.execute(
                "SELECT value_json FROM app_settings WHERE key = 'primary'"
            ).fetchone()
            if row:
                for src in json.loads(row[0]).get("suiteSources") or []:
                    if (
                        isinstance(src, dict)
                        and src.get("enabled", True)
                        and str(src.get("path") or "").strip()
                    ):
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


def list_completed_suites_for_provider(data_root: Path, provider_id: str) -> set[str]:
    eval_db = data_root / "eval.sqlite"
    if not eval_db.is_file():
        return set()
    conn = sqlite3.connect(f"file:{eval_db}?mode=ro", uri=True)
    try:
        rows = conn.execute(
            "SELECT DISTINCT dataset_id FROM eval_runs WHERE provider_id = ? AND status = 'completed'",
            (provider_id,),
        ).fetchall()
        return {str(r[0]) for r in rows}
    except sqlite3.Error:
        return set()
    finally:
        conn.close()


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


def resolve_tool_python() -> str:
    override = os.environ.get("COLAB_FLEET_TOOL_PYTHON", "").strip()
    if override:
        return override
    uv_py = (
        Path.home()
        / ".local"
        / "share"
        / "uv"
        / "tools"
        / "google-colab-cli"
        / "bin"
        / "python"
    )
    if uv_py.is_file():
        return str(uv_py)
    return sys.executable


def resolve_colab_bin() -> str:
    override = os.environ.get("COLAB_FLEET_BIN", "").strip()
    if override:
        return override
    local_bin = Path.home() / ".local" / "bin" / "colab"
    if local_bin.is_file():
        return str(local_bin)
    return shutil.which("colab") or "colab"


def list_active_mcp_runtimes(colab_fleet_script: Path, mcp_project: str) -> list[dict[str, Any]]:
    provisioner = colab_fleet_script.with_name("colab_mcp_provisioner.py")
    if not provisioner.is_file():
        raise FileNotFoundError(f"colab_mcp_provisioner.py not found next to {colab_fleet_script}")
    proc = subprocess.run(
        [resolve_tool_python(), str(provisioner), "--project", mcp_project, "runtimes"],
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
        timeout=60,
    )
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()[:400]
        raise RuntimeError(f"MCP list_runtimes failed (exit {proc.returncode}): {detail}")
    payload = json.loads(proc.stdout.strip().splitlines()[-1])
    if not payload.get("ok"):
        raise RuntimeError(f"MCP list_runtimes returned error: {payload}")
    return list(payload.get("runtimes") or [])


def format_runtime_brief(rt: dict[str, Any]) -> str:
    spec = rt.get("runtimeSpec") or {}
    return (
        f"{rt.get('name', '?')} "
        f"({spec.get('accelerator', '?')}/{spec.get('shape', '?')}, {spec.get('variant', '?')})"
    )


def ensure_account_slot_free(
    colab_fleet_script: Path,
    *,
    mcp_project: str,
    mode: str,
    wait_sec: int,
    max_retries: int,
) -> tuple[bool, list[dict[str, Any]]]:
    """Check whether another runtime occupies the Colab account slot before provisioning.

    Never deletes external runtimes. In 'wait' mode, waits `wait_sec` (default 600s = 10m)
    and retries up to `max_retries` (default 3) times. In 'fail' mode, returns immediately
    so an Agent can schedule a non-blocking 10-minute timer instead of shell-sleeping.
    """
    runtimes = list_active_mcp_runtimes(colab_fleet_script, mcp_project)
    if not runtimes:
        return True, []

    briefs = "; ".join(format_runtime_brief(r) for r in runtimes)
    if mode == "fail" or max_retries <= 0:
        print(
            f"[colab_eval] ACCOUNT_CONFLICT: {len(runtimes)} active external runtime(s) on account: {briefs}",
            file=sys.stderr,
        )
        print(
            f"[colab_eval] Policy: never delete external runtimes; wait {wait_sec}s (10m) and retry up to {max_retries} times.",
            file=sys.stderr,
        )
        return False, runtimes

    for attempt in range(1, max_retries + 1):
        now_s = datetime.now(timezone.utc).strftime("%H:%M:%SZ")
        print(
            f"[colab_eval {now_s}] ACCOUNT_CONFLICT ({len(runtimes)} active: {briefs}). "
            f"Waiting {wait_sec}s before retry {attempt}/{max_retries}...",
            flush=True,
        )
        time.sleep(max(1, wait_sec))
        runtimes = list_active_mcp_runtimes(colab_fleet_script, mcp_project)
        if not runtimes:
            print(f"[colab_eval] Account GPU slot is now free (after retry {attempt}/{max_retries}).", flush=True)
            return True, []
        briefs = "; ".join(format_runtime_brief(r) for r in runtimes)

    print(
        f"[colab_eval] ACCOUNT_CONFLICT persisted after {max_retries} retries ({max_retries * wait_sec // 60}m): {briefs}",
        file=sys.stderr,
    )
    return False, runtimes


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
                    "totalDurationMs": card.get("totalDurationMs", 0),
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
import json
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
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


class WatchdogState:
    def __init__(self, phase_timeout_s: float, stall_timeout_s: float) -> None:
        self._lock = threading.Lock()
        self.phase = "init"
        self.last_touch = time.monotonic()
        self.done_tasks = 0
        self.total_tasks = 0
        self.phase_timeout_s = max(120.0, float(phase_timeout_s))
        self.stall_timeout_s = max(60.0, float(stall_timeout_s))
        self.stop_event = threading.Event()

    def set_phase(self, phase: str) -> None:
        with self._lock:
            self.phase = phase
            self.last_touch = time.monotonic()

    def touch(self, done: int | None = None, total: int | None = None) -> None:
        with self._lock:
            self.last_touch = time.monotonic()
            if done is not None:
                self.done_tasks = done
            if total is not None:
                self.total_tasks = total

    def start(self) -> None:
        def _loop() -> None:
            while not self.stop_event.wait(10.0):
                with self._lock:
                    phase = self.phase
                    idle = time.monotonic() - self.last_touch
                    done = self.done_tasks
                    total = self.total_tasks
                limit = self.stall_timeout_s if phase == "inference" else self.phase_timeout_s
                if idle > limit:
                    print(
                        f"[WATCHDOG_STALL] phase={{phase}} idle={{idle:.1f}}s > limit={{limit:.1f}}s "
                        f"(done={{done}}/{{total}}). Aborting immediately to protect Colab quota.",
                        file=sys.stderr,
                        flush=True,
                    )
                    os._exit(2)

        t = threading.Thread(target=_loop, name="speedo-watchdog", daemon=True)
        t.start()

    def stop(self) -> None:
        self.stop_event.set()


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
    os.environ.setdefault("HF_XET_HIGH_PERFORMANCE", "1")
    base_pkgs = ["soundfile"]
    if transport == "gdrive":
        base_pkgs.append("zstandard")
    if backend == "faster-whisper":
        base_pkgs.extend(["faster-whisper>=1.1.0", "nvidia-cublas-cu12", "nvidia-cudnn-cu12"])
    elif backend == "hf-asr":
        base_pkgs.extend(["transformers>=4.49.0", "accelerate>=1.0.0"])
    elif backend == "vllm-audio":
        base_pkgs.extend(["vllm>=0.8.0", "librosa"])
    elif backend == "nemo":
        base_pkgs.extend(["nemo_toolkit[asr]", "omegaconf"])
    elif backend == "funasr":
        base_pkgs.extend(["funasr>=1.1.0", "modelscope"])
    elif backend == "custom":
        pass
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


def resolve_gpu_workers(backend: str, hw: dict[str, Any]) -> int:
    req = JOB_SPEC.get("gpuWorkers")
    if isinstance(req, int) and req >= 1:
        return req
    if backend != "faster-whisper" or not hw.get("cudaAvailable"):
        return 1
    vram = float(hw.get("vramGb") or 0.0)
    if vram >= 40.0:
        return 4
    if vram >= 20.0:
        return 3
    if vram >= 12.0:
        return 2
    return 1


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


def load_backend(
    backend: str, model_id: str, dtype: str, gpu_workers: int
) -> tuple[Any, dict[str, Any]]:
    import torch

    has_cuda = torch.cuda.is_available()
    device = "cuda" if has_cuda else "cpu"

    if backend == "faster-whisper":
        if has_cuda:
            preload_cuda12_libs()
        from faster_whisper import BatchedInferencePipeline, WhisperModel

        compute_type = dtype if has_cuda else "int8"
        if compute_type == "bfloat16":
            compute_type = "float16"
        batch_size = int(JOB_SPEC.get("batchSize") or 0)
        log(
            f"Loading faster-whisper model={{model_id}} device={{device}} "
            f"compute_type={{compute_type}} num_workers={{gpu_workers}} batch_size={{batch_size}}"
        )
        base_model = WhisperModel(
            model_id,
            device=device,
            compute_type=compute_type,
            num_workers=max(1, gpu_workers),
        )
        runner_model = (
            BatchedInferencePipeline(model=base_model) if batch_size > 1 else base_model
        )

        def transcribe(wav_path: str, language: str | None) -> dict[str, Any]:
            audio_16k = load_audio_16k_f32(wav_path)
            kwargs: dict[str, Any] = {{
                "word_timestamps": True,
                "beam_size": int(JOB_SPEC.get("beamSize", 5)),
            }}
            if batch_size > 1:
                kwargs["batch_size"] = batch_size
            else:
                kwargs["vad_filter"] = bool(JOB_SPEC.get("vadFilter", False))
            if language:
                kwargs["language"] = language
            if gpu_workers == 1:
                cuda_sync()
            t0 = time.perf_counter()
            segments_iter, info = runner_model.transcribe(audio_16k, **kwargs)
            segments = list(segments_iter)
            if gpu_workers == 1:
                cuda_sync()
            decode_ms = round((time.perf_counter() - t0) * 1000.0, 3)

            text = " ".join(
                (seg.text or "").strip() for seg in segments if (seg.text or "").strip()
            ).strip()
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
            batch_size=max(1, int(JOB_SPEC.get("batchSize") or 8)),
        )

        def transcribe(wav_path: str, language: str | None) -> dict[str, Any]:
            audio_16k = load_audio_16k_f32(wav_path)
            gen_kwargs: dict[str, Any] = {{}}
            if language:
                gen_kwargs["language"] = language
            cuda_sync()
            t0 = time.perf_counter()
            out = asr_pipe({{"array": audio_16k, "sampling_rate": 16000}}, generate_kwargs=gen_kwargs or None)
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

    if backend == "nemo":
        import nemo.collections.asr as nemo_asr

        log(f"Loading NeMo ASR model={{model_id}} device={{device}}")
        model = nemo_asr.models.ASRModel.from_pretrained(model_name=model_id)
        if has_cuda:
            model = model.to(device)
        model.eval()

        def transcribe(wav_path: str, _language: str | None) -> dict[str, Any]:
            cuda_sync()
            t0 = time.perf_counter()
            hyps = model.transcribe([wav_path], timestamps=True, verbose=False)
            cuda_sync()
            decode_ms = round((time.perf_counter() - t0) * 1000.0, 3)
            first = hyps[0] if hyps else ""
            text = str(getattr(first, "text", first) or "").strip()
            words = []
            ts = getattr(first, "timestamp", None) or {{}}
            for w in ts.get("word") or []:
                token = str(w.get("word") or "").strip()
                if token:
                    words.append(
                        {{
                            "word": token,
                            "startMs": round(float(w.get("start", 0.0)) * 1000.0, 1),
                            "endMs": round(float(w.get("end", 0.0)) * 1000.0, 1),
                        }}
                    )
            return {{
                "text": text,
                **({{"words": words}} if words else {{}}),
                "engineReportedDecodeMs": decode_ms,
                "rawPayload": {{"backend": "nemo"}},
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

    if backend == "funasr":
        from funasr import AutoModel

        log(f"Loading FunASR model={{model_id}} device={{device}}")
        model = AutoModel(
            model=model_id,
            device=device,
            trust_remote_code=bool(JOB_SPEC.get("trustRemoteCode", True)),
            disable_update=True,
        )

        def transcribe(wav_path: str, language: str | None) -> dict[str, Any]:
            cuda_sync()
            t0 = time.perf_counter()
            res = model.generate(input=wav_path, language=language or "auto", use_itn=True)
            cuda_sync()
            decode_ms = round((time.perf_counter() - t0) * 1000.0, 3)
            raw_text = str((res[0] or {{}}).get("text") or "") if res else ""
            # Strip FunASR emotion/event special tokens like <|zh|><|NEUTRAL|><|Speech|>
            import re as _re

            clean_text = _re.sub(r"<\\|[^|]+\\|>", "", raw_text).strip()
            return {{
                "text": clean_text,
                "engineReportedDecodeMs": decode_ms,
                "rawPayload": {{"backend": "funasr", "rawText": raw_text}},
            }}

        caps = {{
            "supportsBatch": True,
            "supportsStreaming": False,
            "supportsPartials": False,
            "supportsDiarization": False,
            "supportsWordTimestamps": False,
            "supportsContextualBiasing": False,
            "outputsFormattedText": True,
            "itnToggleable": True,
            "supportsCleanMode": False,
            "supportsCodeSwitching": True,
            "supportsAutoLid": True,
            "supportedSampleRates": [16000],
        }}
        return transcribe, caps

    if backend == "vllm-audio":
        from vllm import LLM, SamplingParams

        log(f"Loading vllm-audio model={{model_id}} dtype={{dtype}}")
        llm = LLM(
            model=model_id,
            dtype=dtype,
            trust_remote_code=bool(JOB_SPEC.get("trustRemoteCode", True)),
            limit_mm_per_prompt={{"audio": 1}},
        )
        sampling = SamplingParams(temperature=0.0, max_tokens=2048)

        def transcribe(wav_path: str, language: str | None) -> dict[str, Any]:
            audio_16k = load_audio_16k_f32(wav_path)
            prompt = (
                f"Transcribe the audio accurately in {{language}}. Output only the transcript."
                if language
                else "Transcribe the audio accurately in its original spoken language(s). Output only the transcript."
            )
            cuda_sync()
            t0 = time.perf_counter()
            outputs = llm.generate(
                [{{"prompt": prompt, "multi_modal_data": {{"audio": (audio_16k, 16000)}}}}],
                sampling_params=sampling,
                use_tqdm=False,
            )
            cuda_sync()
            decode_ms = round((time.perf_counter() - t0) * 1000.0, 3)
            text = str(outputs[0].outputs[0].text if outputs and outputs[0].outputs else "").strip()
            return {{
                "text": text,
                "engineReportedDecodeMs": decode_ms,
                "rawPayload": {{"backend": "vllm-audio"}},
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


def stage_suites_from_gdrive(
    watchdog: WatchdogState,
) -> tuple[dict[str, tuple[dict[str, Any], list[dict[str, Any]]]], float]:
    import requests
    import zstandard as zstd

    token = os.environ.get("GDRIVE_ACCESS_TOKEN", "").strip()
    if not token:
        raise RuntimeError("GDRIVE_ACCESS_TOKEN missing in remote environment")
    headers = {{"Authorization": f"Bearer {{token}}"}}
    pool_lock = threading.Lock()
    loaded: dict[str, tuple[dict[str, Any], list[dict[str, Any]]]] = {{}}
    t_dl0 = time.perf_counter()

    def _download_and_extract_one(item: dict[str, Any]) -> tuple[str, dict[str, Any], list[dict[str, Any]]]:
        did = item["datasetId"]
        file_id = item["gdriveFileId"]
        expected_bundle_sha = item["bundleSha256"]
        url = f"https://www.googleapis.com/drive/v3/files/{{file_id}}?alt=media"
        tmp_bundle = WORK_ROOT / f"{{did}}.tar.zst"
        tmp_bundle.parent.mkdir(parents=True, exist_ok=True)

        last_err: Exception | None = None
        total_bytes = 0
        dl_s = 0.0
        for attempt in range(1, 4):
            h = hashlib.sha256()
            total_bytes = 0
            t0 = time.perf_counter()
            try:
                with requests.get(url, headers=headers, stream=True, timeout=300) as resp:
                    if resp.status_code >= 400:
                        raise RuntimeError(f"HTTP {{resp.status_code}}")
                    with tmp_bundle.open("wb") as out_f:
                        for chunk in resp.iter_content(chunk_size=8 * 1024 * 1024):
                            if chunk:
                                out_f.write(chunk)
                                h.update(chunk)
                                total_bytes += len(chunk)
                                watchdog.touch()
                dl_s = time.perf_counter() - t0
                got_sha = h.hexdigest()
                if expected_bundle_sha and got_sha != expected_bundle_sha:
                    raise ValueError(f"Bundle SHA mismatch: {{got_sha}} != {{expected_bundle_sha}}")
                last_err = None
                break
            except Exception as exc:
                last_err = exc
                tmp_bundle.unlink(missing_ok=True)
                if attempt < 3:
                    time.sleep(2.0 * attempt)
        if last_err is not None:
            raise RuntimeError(f"GDrive download failed for {{did}} after 3 attempts: {{last_err}}")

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
                                with pool_lock:
                                    if not dst.exists():
                                        dst.parent.mkdir(parents=True, exist_ok=True)
                                        dst.write_bytes(data)
        tmp_bundle.unlink(missing_ok=True)
        watchdog.touch()

        manifest_bytes = (ds_dir / "manifest.jsonl").read_bytes()
        m_sha = hashlib.sha256(manifest_bytes).hexdigest()
        if m_sha != item["manifestSha256"]:
            raise ValueError(f"Manifest SHA mismatch for {{did}}: {{m_sha}} != {{item['manifestSha256']}}")
        card = json.loads((ds_dir / "dataset.json").read_text(encoding="utf-8"))
        samples = [json.loads(line) for line in manifest_bytes.decode("utf-8").splitlines() if line.strip()]
        return did, card, samples

    max_dl_workers = min(4, max(1, len(JOB_SPEC["suites"])))
    try:
        with ThreadPoolExecutor(max_workers=max_dl_workers) as pool:
            futs = [pool.submit(_download_and_extract_one, item) for item in JOB_SPEC["suites"]]
            for fut in as_completed(futs):
                did, card, samples = fut.result()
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
    max_wall_sec = max(300.0, float(JOB_SPEC.get("maxWallMinutes", 55.0)) * 60.0)
    # Reserve 150s for graceful tar packing & clean exit before hard deadline
    soft_deadline = t_all0 + max(180.0, max_wall_sec - 150.0)
    stall_timeout_s = float(JOB_SPEC.get("stallTimeoutSec", 240.0))

    watchdog = WatchdogState(phase_timeout_s=600.0, stall_timeout_s=stall_timeout_s)
    watchdog.start()

    try:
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

        watchdog.set_phase("deps")
        ensure_deps(backend, transport)
        hw = gpu_info()
        gpu_workers = resolve_gpu_workers(backend, hw)
        log(
            f"Hardware: {{json.dumps(hw)}} | gpu_workers={{gpu_workers}} | "
            f"max_wall={{max_wall_sec/60:.1f}}m | stall_limit={{stall_timeout_s:.0f}}s"
        )

        # 1. Pre-flight: download & load model + warmup BEFORE fetching datasets
        watchdog.set_phase("model_load")
        t_load0 = time.perf_counter()
        transcribe_fn, capabilities = load_backend(backend, model_id, dtype, gpu_workers)
        warmup_wav = WORK_ROOT / "warmup.wav"
        make_silence_wav(warmup_wav)
        _ = transcribe_fn(str(warmup_wav), None)
        load_s = round(time.perf_counter() - t_load0, 2)
        log(f"Model loaded & warmed up in {{load_s:.2f}}s")

        # 2. Stage datasets
        watchdog.set_phase("stage_datasets")
        if transport == "upload":
            t_st0 = time.perf_counter()
            loaded_suites = stage_suites_from_upload()
            stage_s = round(time.perf_counter() - t_st0, 2)
        elif transport == "gdrive":
            loaded_suites, stage_s = stage_suites_from_gdrive(watchdog)
        else:
            raise ValueError(f"Unknown transport: {{transport}}")
        log(f"Staged {{len(loaded_suites)}} suite(s) in {{stage_s:.2f}}s")

        # 3. Suite-ordered, content-addressed deduplicated inference with strict deadline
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

        # Order suites smallest duration first so partial deadline hits maximize completed suites
        ordered_items = sorted(
            JOB_SPEC["suites"],
            key=lambda it: (
                int(loaded_suites[it["datasetId"]][0].get("totalDurationMs") or 0),
                it["datasetId"],
            ),
        )

        all_unique_keys: set[tuple[str, str | None]] = set()
        total_refs_planned = 0
        for it in ordered_items:
            for s in loaded_suites[it["datasetId"]][1]:
                total_refs_planned += 1
                all_unique_keys.add((s["audio"]["sha256"], effective_lang_for(s)))
        log(
            f"Execution plan: {{len(ordered_items)}} suite(s), {{total_refs_planned}} samples -> "
            f"{{len(all_unique_keys)}} unique tasks (workers={{gpu_workers}})"
        )

        watchdog.set_phase("inference")
        watchdog.touch(done=0, total=len(all_unique_keys))

        cache_results: dict[tuple[str, str | None], dict[str, Any]] = {{}}
        manifest_runs: list[dict[str, Any]] = []
        skipped_due_to_budget: list[str] = []
        t_inf0 = time.perf_counter()
        global_done = 0
        global_errors = 0
        global_audio_s = 0.0
        progress_lock = threading.Lock()
        budget_exceeded = False

        def _run_one(key: tuple[str, str | None], wav_path: Path, dur_ms: float) -> tuple[tuple[str, str | None], dict[str, Any], float]:
            started_iso = datetime.now(timezone.utc).isoformat()
            t0 = time.perf_counter()
            try:
                out = transcribe_fn(str(wav_path), key[1])
                wall_ms = round((time.perf_counter() - t0) * 1000.0, 3)
                return key, {{
                    "ok": True,
                    "startedAtIso": started_iso,
                    "wallElapsedMs": wall_ms,
                    "output": out,
                }}, dur_ms / 1000.0
            except Exception as exc:
                wall_ms = round((time.perf_counter() - t0) * 1000.0, 3)
                return key, {{
                    "ok": False,
                    "startedAtIso": started_iso,
                    "wallElapsedMs": wall_ms,
                    "errorMessage": f"{{type(exc).__name__}}: {{exc}}",
                }}, dur_ms / 1000.0

        for s_idx, item in enumerate(ordered_items, 1):
            did = item["datasetId"]
            card, samples = loaded_suites[did]
            if time.perf_counter() >= soft_deadline:
                budget_exceeded = True
                skipped_due_to_budget.append(did)
                continue

            suite_started_iso = datetime.now(timezone.utc).isoformat()
            t_suite0 = time.perf_counter()
            pending_tasks: list[tuple[tuple[str, str | None], Path, float]] = []
            seen_in_suite: set[tuple[str, str | None]] = set()
            for s in samples:
                sha = s["audio"]["sha256"]
                key = (sha, effective_lang_for(s))
                if key not in cache_results and key not in seen_in_suite:
                    seen_in_suite.add(key)
                    pending_tasks.append((key, POOL_ROOT / sha[:2] / f"{{sha}}.wav", float(s["audio"]["durationMs"])))

            suite_aborted = False
            if pending_tasks:
                if gpu_workers <= 1:
                    for key, wav_path, dur_ms in pending_tasks:
                        if time.perf_counter() >= soft_deadline:
                            suite_aborted = True
                            budget_exceeded = True
                            break
                        k, res, a_s = _run_one(key, wav_path, dur_ms)
                        cache_results[k] = res
                        global_done += 1
                        global_audio_s += a_s
                        if not res["ok"]:
                            global_errors += 1
                        watchdog.touch(done=global_done)
                        if global_done % 50 == 0 or global_done == len(all_unique_keys):
                            el = time.perf_counter() - t_inf0
                            rtfx = global_audio_s / max(el, 0.001)
                            rem_s = (el / max(global_done, 1)) * (len(all_unique_keys) - global_done)
                            log(
                                f"Progress: {{global_done}}/{{len(all_unique_keys)}} "
                                f"(suite={{did}}, err={{global_errors}}, RTFx={{rtfx:.1f}}x, "
                                f"elapsed={{el/60:.1f}}m, eta={{rem_s/60:.1f}}m)"
                            )
                else:
                    # Submit in small waves so deadline checks abort promptly without queuing thousands
                    wave_size = max(gpu_workers * 8, 24)
                    with ThreadPoolExecutor(max_workers=gpu_workers) as pool:
                        for off in range(0, len(pending_tasks), wave_size):
                            if time.perf_counter() >= soft_deadline:
                                suite_aborted = True
                                budget_exceeded = True
                                break
                            batch = pending_tasks[off : off + wave_size]
                            futs = [pool.submit(_run_one, k, wp, dm) for k, wp, dm in batch]
                            for fut in as_completed(futs):
                                k, res, a_s = fut.result()
                                with progress_lock:
                                    cache_results[k] = res
                                    global_done += 1
                                    global_audio_s += a_s
                                    if not res["ok"]:
                                        global_errors += 1
                                    done_now = global_done
                                    err_now = global_errors
                                    aud_now = global_audio_s
                                watchdog.touch(done=done_now)
                                if done_now % 50 == 0 or done_now == len(all_unique_keys):
                                    el = time.perf_counter() - t_inf0
                                    rtfx = aud_now / max(el, 0.001)
                                    rem_s = (el / max(done_now, 1)) * (len(all_unique_keys) - done_now)
                                    log(
                                        f"Progress: {{done_now}}/{{len(all_unique_keys)}} "
                                        f"(suite={{did}}, err={{err_now}}, RTFx={{rtfx:.1f}}x, "
                                        f"elapsed={{el/60:.1f}}m, eta={{rem_s/60:.1f}}m)"
                                    )

            if suite_aborted:
                log(f"Wall-clock budget reached mid-suite '{{did}}'; stopping cleanly to preserve completed suites.")
                skipped_due_to_budget.append(did)
                continue

            suite_wall_ms = round((time.perf_counter() - t_suite0) * 1000.0, 3)
            # If all samples in this suite were cache hits (0 new inference), estimate proportional wall time
            if not pending_tasks:
                sum_sample_ms = sum(float(cache_results[(s["audio"]["sha256"], effective_lang_for(s))]["wallElapsedMs"]) for s in samples)
                suite_wall_ms = round(sum_sample_ms / max(gpu_workers, 1), 3)

            suite_trace_dir = TRACES_ROOT / did / "traces"
            suite_trace_dir.mkdir(parents=True, exist_ok=True)
            for s in samples:
                sid = s["sampleId"]
                sha = s["audio"]["sha256"]
                is_ns = bool((s.get("groundTruth") or {{}}).get("isNonSpeechFixture", False))
                res = cache_results[(sha, effective_lang_for(s))]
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
                    "batchWallMs": suite_wall_ms,
                    "startedAt": suite_started_iso,
                    "completedAt": datetime.now(timezone.utc).isoformat(),
                    "tracesDir": f"{{did}}/traces",
                }}
            )
            dur_s = float(card.get("totalDurationMs") or 0) / 1000.0
            suite_rtfx = dur_s / max(suite_wall_ms / 1000.0, 0.001)
            log(
                f"Completed suite {{s_idx}}/{{len(ordered_items)}}: {{did}} "
                f"({{len(samples)}} samples, new={{len(pending_tasks)}}, wall={{suite_wall_ms/1000:.1f}}s, RTFx={{suite_rtfx:.1f}}x)"
            )

        total_inf_s = round(time.perf_counter() - t_inf0, 2)
        if not manifest_runs:
            raise RuntimeError("No suite completed within wall-clock budget")

        watchdog.set_phase("pack")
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
                "gpuWorkers": gpu_workers,
                "batchSize": int(JOB_SPEC.get("batchSize") or 0),
                "transport": transport,
                "modelLoadSeconds": load_s,
                "datasetStageSeconds": stage_s,
                "inferenceSeconds": total_inf_s,
                "uniqueInferenceTasks": global_done,
                "totalPlannedUniqueTasks": len(all_unique_keys),
                "inferenceErrors": global_errors,
                "budgetExceeded": budget_exceeded,
                "skippedDueToBudget": skipped_due_to_budget,
            }},
            "invokeConfig": {{
                "concurrency": gpu_workers,
                **({{"language": explicit_lang}} if explicit_lang else {{}}),
                **({{"forceSampleLocale": True}} if force_locale else {{}}),
                "extraParams": {{
                    "backend": backend,
                    "dtype": dtype,
                    "gpu": hw.get("gpu", "unknown"),
                    "gpuWorkers": gpu_workers,
                    **({{"batchSize": int(JOB_SPEC["batchSize"])}} if JOB_SPEC.get("batchSize") else {{}}),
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
            "partial": budget_exceeded,
            "providerId": JOB_SPEC["providerId"],
            "model": model_id,
            "backend": backend,
            "transport": transport,
            "hardware": hw,
            "gpuWorkers": gpu_workers,
            "completedSuites": [r["datasetId"] for r in manifest_runs],
            "skippedSuites": skipped_due_to_budget,
            "uniqueTasksCompleted": global_done,
            "uniqueTasksPlanned": len(all_unique_keys),
            "errors": global_errors,
            "overallRtfx": round(global_audio_s / max(total_inf_s, 0.001), 2),
            "timingsSec": {{
                "modelLoad": load_s,
                "datasetStage": stage_s,
                "inference": total_inf_s,
                "total": round(time.perf_counter() - t_all0, 2),
            }},
            "tracesBundleBytes": OUT_TAR_GZ.stat().st_size,
        }}
        OUT_RESULT.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\\n", encoding="utf-8")
        log(
            f"Done! completed={{len(manifest_runs)}}/{{len(ordered_items)}} suites, "
            f"overallRTFx={{summary['overallRtfx']}}x, bundle={{summary['tracesBundleBytes']}} bytes, "
            f"total={{summary['timingsSec']['total']}}s"
        )
        return 0
    finally:
        watchdog.stop()


if __name__ == "__main__":
    raise SystemExit(main())
'''


def run_speedo_import(
    traces_bundle: Path,
    *,
    data_root: Path | None,
    derive_composed: bool,
    skip_existing: bool,
) -> int:
    import_env = dict(os.environ)
    if data_root is not None:
        import_env["SPEEDO_DATA_DIR"] = str(data_root)
    cmd = ["bun", "run", "speedo", "--", "import-traces", str(traces_bundle)]
    if derive_composed:
        cmd.append("--derive-composed")
    if skip_existing:
        cmd.append("--skip-existing")
    print(f"\n[colab_eval] Importing traces into Speedo ({' '.join(cmd)})...")
    proc = subprocess.run(cmd, cwd=str(REPO_ROOT), env=import_env, stdin=subprocess.DEVNULL)
    return proc.returncode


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


def cmd_check_slot(args: argparse.Namespace) -> int:
    colab_fleet = resolve_colab_fleet_script(args.colab_fleet_script)
    runtimes = list_active_mcp_runtimes(colab_fleet, args.mcp_project)
    if args.json:
        print(json.dumps({"free": len(runtimes) == 0, "runtimes": runtimes}, ensure_ascii=False, indent=2))
    elif not runtimes:
        print(f"Colab Slot (project={args.mcp_project}): FREE (0 active runtimes)")
    else:
        print(f"Colab Slot (project={args.mcp_project}): BUSY ({len(runtimes)} active runtime(s))")
        for rt in runtimes:
            print(f"  - {format_runtime_brief(rt)}")
    return 0 if not runtimes else ACCOUNT_CONFLICT_EXIT_CODE


def cmd_progress(args: argparse.Namespace) -> int:
    colab_fleet = resolve_colab_fleet_script(args.colab_fleet_script)
    jid = int(args.job_id)
    st = subprocess.run(
        [sys.executable, str(colab_fleet), "status", "--job-id", str(jid)],
        text=True,
        stdin=subprocess.DEVNULL,
    )
    sessions_file = DEFAULT_COLAB_FLEET_STATE / "sessions.json"
    print("\n=== Completed Suites on Remote (read-only Jupyter ls) ===")
    ls_proc = subprocess.run(
        [
            resolve_colab_bin(),
            "--config",
            str(sessions_file),
            "ls",
            "-s",
            f"cf-{jid}",
            "/content/speedo_colab_work/traces_out",
        ],
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
        timeout=30,
    )
    if ls_proc.returncode == 0 and ls_proc.stdout.strip():
        suites = [ln.strip().rstrip("/") for ln in ls_proc.stdout.splitlines() if ln.strip()]
        print(f"count={len(suites)}")
        for s in suites:
            print(f"  - {s}")
    else:
        print("(session not active or traces_out not created yet)")

    print("\n=== CU Usage & Active MCP Runtimes ===")
    subprocess.run(
        [sys.executable, str(colab_fleet), "usage"],
        text=True,
        stdin=subprocess.DEVNULL,
    )
    runtimes = list_active_mcp_runtimes(colab_fleet, args.mcp_project)
    print(f"active_mcp_runtimes={len(runtimes)}")
    for rt in runtimes:
        print(f"  - {format_runtime_brief(rt)}")
    return st.returncode


def cmd_import(args: argparse.Namespace) -> int:
    if args.bundle:
        bundle_path = Path(args.bundle).expanduser().resolve()
    elif args.job_id:
        art_dir = DEFAULT_COLAB_FLEET_STATE / "jobs" / f"job-{args.job_id}"
        bundle_path = art_dir / "traces_bundle.tar.gz"
        result_json = art_dir / "result.json"
        if result_json.is_file():
            print("[colab_eval] Remote summary:")
            print(result_json.read_text(encoding="utf-8").strip())
    else:
        raise ValueError("Pass --job-id <N> or --bundle <path>")
    if not bundle_path.exists():
        raise FileNotFoundError(f"Traces bundle not found: {bundle_path}")
    data_root = Path(args.data_dir).expanduser().resolve() if args.data_dir else None
    return run_speedo_import(
        bundle_path,
        data_root=data_root,
        derive_composed=bool(args.derive_composed),
        skip_existing=bool(args.skip_existing),
    )


def cmd_run(args: argparse.Namespace) -> int:
    colab_fleet = resolve_colab_fleet_script(args.colab_fleet_script)
    data_root = (
        Path(args.data_dir).expanduser().resolve()
        if args.data_dir
        else resolve_default_speedo_home()
    )
    discovered = discover_local_datasets(data_root)
    lock = load_datasets_lock()

    is_all = args.suites.strip().lower() == "all"
    if is_all:
        target_suites = sorted(lock.keys())
    else:
        target_suites = [s.strip() for s in args.suites.split(",") if s.strip()]
    if not target_suites:
        raise ValueError("No suites selected. Pass --suites <id1,id2|all>")

    provider_id = args.provider_id or slugify_provider_id(args.model)
    display_name = args.display_name or f"{args.model.split('/')[-1]} (Colab GPU)"

    if args.skip_imported:
        already = list_completed_suites_for_provider(data_root, provider_id)
        remaining = [s for s in target_suites if s not in already]
        if len(remaining) < len(target_suites):
            print(
                f"[colab_eval] --skip-imported: skipping {len(target_suites) - len(remaining)} "
                f"already-completed suite(s) for '{provider_id}'"
            )
        target_suites = remaining
        if not target_suites:
            print(f"[colab_eval] All requested suites are already completed for '{provider_id}'.")
            return 0

    sa_key = resolve_sa_key_path(args.gdrive_sa_key)
    folder_id = resolve_gdrive_folder_id(args.gdrive_folder_id)

    est_bytes = sum(int((lock.get(did) or {}).get("bundleBytes", 0)) for did in target_suites)
    transport = args.transport
    if transport == "auto":
        if est_bytes > 0 and est_bytes < UPLOAD_MAX_BYTES and not sa_key.is_file():
            transport = "upload"
        elif sa_key.is_file() and (est_bytes >= UPLOAD_MAX_BYTES or len(target_suites) > 1):
            transport = "gdrive"
        elif est_bytes > 0 and est_bytes < UPLOAD_MAX_BYTES:
            transport = "upload"
        else:
            transport = "gdrive"

    custom_code: str | None = None
    if args.backend == "custom":
        if not args.adapter_file:
            raise ValueError("--backend custom requires --adapter-file")
        custom_code = Path(args.adapter_file).expanduser().read_text(encoding="utf-8")

    # Enforce strict hierarchy: remote soft wall-clock deadline < colab_fleet exec timeout
    exec_timeout_sec = max(600, int(args.timeout))
    max_wall_minutes = float(args.max_wall_minutes)
    max_allowed_minutes = max(5.0, (exec_timeout_sec - 300) / 60.0)
    if max_wall_minutes > max_allowed_minutes:
        max_wall_minutes = max_allowed_minutes

    gpu_workers_spec: int | None = None
    if args.gpu_workers and str(args.gpu_workers).strip().lower() != "auto":
        gpu_workers_spec = max(1, int(args.gpu_workers))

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
                    raise KeyError(
                        f"Suite '{did}.tar.zst' not found in GDrive folder '{folder_id}'"
                    )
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
                f"[colab_eval] transport=gdrive (SA={email}, {est_bytes / (1024*1024):.1f} MiB, "
                f"max_wall={max_wall_minutes:.1f}m, stall={args.stall_timeout_sec}s) "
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
            "batchSize": int(args.batch_size),
            "gpuWorkers": gpu_workers_spec,
            "maxWallMinutes": max_wall_minutes,
            "stallTimeoutSec": float(args.stall_timeout_sec),
            "trustRemoteCode": bool(args.trust_remote_code),
            "extraDeps": [x.strip() for x in (args.extra_deps or "").split(",") if x.strip()],
            "suites": suite_entries,
        }
        worker_path = staging_dir / "worker.py"
        worker_path.write_text(
            build_remote_worker_source(job_spec, custom_code), encoding="utf-8"
        )

        label = args.label or f"speedo-{provider_id[:24]}-{'all21' if is_all else target_suites[0][:16]}"
        cmd = [
            sys.executable,
            str(colab_fleet),
            "run-script",
            str(worker_path),
            "--accel",
            args.accel,
            "--mcp-project",
            args.mcp_project,
            "--outputs",
            "/content/traces_bundle.tar.gz,/content/result.json",
            "--timeout",
            str(exec_timeout_sec),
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

        if not args.skip_slot_check:
            eff_mode = args.conflict_mode
            if eff_mode == "auto":
                eff_mode = "fail" if args.async_mode else "wait"
            slot_ok, _ = ensure_account_slot_free(
                colab_fleet,
                mcp_project=args.mcp_project,
                mode=eff_mode,
                wait_sec=int(args.conflict_wait_sec),
                max_retries=int(args.conflict_retries),
            )
            if not slot_ok:
                return ACCOUNT_CONFLICT_EXIT_CODE

        proc = subprocess.run(cmd, capture_output=True, text=True, stdin=subprocess.DEVNULL)
        sys.stdout.write(proc.stdout)
        sys.stderr.write(proc.stderr)
        if proc.returncode != 0:
            return proc.returncode

        if args.async_mode:
            # Keep worker_path in persistent staging dir? colab_fleet copies/reads script when dispatched,
            # so for --async we MUST persist worker.py outside deleted tempdir!
            print("[colab_eval] Async job enqueued. Monitor via colab_fleet status/logs and import via:")
            print("  uv run scripts/colab_eval.py import --job-id <ID> --derive-composed")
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

        derive = bool(args.derive_composed or (is_all and not args.no_derive_composed))
        return run_speedo_import(
            traces_bundle,
            data_root=data_root if args.data_dir else None,
            derive_composed=derive,
            skip_existing=True,
        )
    finally:
        # IMPORTANT: Do NOT delete staging_dir when --async is active because the detached
        # colab_fleet worker process still needs to read worker.py (and optional upload tarball)!
        if not args.dry_run and not args.async_mode:
            shutil.rmtree(staging_dir, ignore_errors=True)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="colab_eval.py")
    sub = p.add_subparsers(dest="command", required=True)

    p_chk = sub.add_parser("check-gdrive", help="Verify Option A read-only Service Account access")
    p_chk.add_argument("--gdrive-sa-key", default=None)
    p_chk.add_argument("--gdrive-folder-id", default=None)
    p_chk.set_defaults(func=cmd_check_gdrive)

    p_slot = sub.add_parser(
        "check-slot",
        help="Check whether Colab account GPU slot is free (exit 0=FREE, 75=BUSY)",
    )
    p_slot.add_argument("--mcp-project", default=DEFAULT_MCP_PROJECT)
    p_slot.add_argument("--colab-fleet-script", default=None)
    p_slot.add_argument("--json", action="store_true", default=False)
    p_slot.set_defaults(func=cmd_check_slot)

    p_prog = sub.add_parser(
        "progress",
        help="Read-only live progress check (status, completed remote suites, CU usage, runtimes)",
    )
    p_prog.add_argument("--job-id", type=int, required=True)
    p_prog.add_argument("--mcp-project", default=DEFAULT_MCP_PROJECT)
    p_prog.add_argument("--colab-fleet-script", default=None)
    p_prog.set_defaults(func=cmd_progress)

    p_imp = sub.add_parser("import", help="Import completed Colab job traces into Speedo")
    p_imp.add_argument("--job-id", type=int, default=None, help="colab-fleet job ID")
    p_imp.add_argument("--bundle", default=None, help="Direct path to traces_bundle.tar.gz")
    p_imp.add_argument("--derive-composed", action="store_true", default=True)
    p_imp.add_argument("--no-derive-composed", dest="derive_composed", action="store_false")
    p_imp.add_argument("--skip-existing", action="store_true", default=True)
    p_imp.add_argument("--data-dir", default=None)
    p_imp.set_defaults(func=cmd_import)

    p_run = sub.add_parser("run", help="Run open-source ASR evaluation on Colab GPU")
    p_run.add_argument("--model", required=True, help="HuggingFace repo or model ID")
    p_run.add_argument(
        "--backend",
        choices=list(SUPPORTED_BACKENDS),
        default="faster-whisper",
    )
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
    p_run.add_argument("--batch-size", type=int, default=0, help=">1 enables batched inference")
    p_run.add_argument("--gpu-workers", default="auto", help="Concurrent GPU workers ('auto' or int)")
    p_run.add_argument("--max-wall-minutes", type=float, default=55.0, help="Hard remote wall-clock cap")
    p_run.add_argument("--stall-timeout-sec", type=float, default=240.0, help="Abort if stalled N seconds")
    p_run.add_argument("--trust-remote-code", action="store_true", default=False)
    p_run.add_argument("--extra-deps", default="")
    p_run.add_argument("--hf-token", default=None)
    p_run.add_argument("--gdrive-sa-key", default=None)
    p_run.add_argument("--gdrive-folder-id", default=None)
    p_run.add_argument("--colab-fleet-script", default=None)
    p_run.add_argument("--mcp-project", default=DEFAULT_MCP_PROJECT)
    p_run.add_argument(
        "--conflict-mode",
        choices=["auto", "wait", "fail"],
        default="auto",
        help="On active external runtime: 'fail' (exit 75 for Agent schedule, default on --async) or 'wait' (sleep 10m x 3)",
    )
    p_run.add_argument("--conflict-wait-sec", type=int, default=DEFAULT_CONFLICT_WAIT_SEC)
    p_run.add_argument("--conflict-retries", type=int, default=DEFAULT_CONFLICT_RETRIES)
    p_run.add_argument("--skip-slot-check", action="store_true", default=False)
    p_run.add_argument("--timeout", type=int, default=3900)
    p_run.add_argument("--provision-rounds", type=int, default=5)
    p_run.add_argument("--min-ccu", type=float, default=10.0)
    p_run.add_argument("--label", default=None)
    p_run.add_argument("--skip-imported", action="store_true", default=False)
    p_run.add_argument("--derive-composed", action="store_true", default=False)
    p_run.add_argument("--no-derive-composed", action="store_true", default=False)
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
