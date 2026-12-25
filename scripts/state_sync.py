#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "zstandard>=0.23.0",
# ]
# ///
"""
Speedo Eval Runtime State Backup & Restore CLI.

Mirrors local evaluation state under `~/.speedo/` (`SPEEDO_DATA_DIR` / `SPEEDO_HOME`)
into Google Drive (`<My Drive>/speedo/state/`) as a verified `.tar.zst` archive:
  - `eval.sqlite` (consistent snapshot via SQLite Online Backup API)
  - `runs/` (immutable traces & env snapshots for Zero-Cost Rescore)
  - `evaluations/` (AI evaluation report JSONs)
  - `playground/` (playground audio diagnostics)

Explicitly excludes:
  - `app.sqlite` (0600 local provider/gateway secrets; rebuild via `sync-roso` or `~/.config/larky/keys/speedo.env`)
  - `.env` / `.env.*` (local secrets)

Usage:
  uv run scripts/state_sync.py status
  uv run scripts/state_sync.py backup [--archive-existing]
  uv run scripts/state_sync.py restore [--force]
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

import zstandard as zstd

SCHEMA_VERSION = "1.0.0"
STATE_DIRS = ("runs", "evaluations", "playground")
ALLOWED_ROOTS = ("eval.sqlite", *STATE_DIRS)


def resolve_default_speedo_home() -> Path:
    for env_key in ("SPEEDO_DATA_DIR", "SPEEDO_HOME"):
        val = os.environ.get(env_key, "").strip()
        if val:
            return Path(val).expanduser().resolve()
    return (Path.home() / ".speedo").resolve()


def log(msg: str) -> None:
    print(msg, flush=True)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def is_cloud_storage_path(path: Path) -> bool:
    return "CloudStorage" in path.expanduser().resolve().parts


def write_bytes_in_place(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def atomic_write_bytes(target: Path, data: bytes) -> None:
    if is_cloud_storage_path(target):
        # macOS FileProvider (FPFS) can miss FSEvents for temp-file + os.replace() inside CloudStorage.
        write_bytes_in_place(target, data)
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
        tmp.write(data)
        tmp_path = Path(tmp.name)
    os.replace(tmp_path, target)


def publish_staged_file(src: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if is_cloud_storage_path(target):
        with src.open("rb") as fin, target.open("wb") as fout:
            shutil.copyfileobj(fin, fout, 4 * 1024 * 1024)
            fout.flush()
            os.fsync(fout.fileno())
        return
    with tempfile.NamedTemporaryFile(
        dir=target.parent, prefix=f".{target.name}.", delete=False
    ) as tmp_out:
        tmp_path = Path(tmp_out.name)
    try:
        with src.open("rb") as fin, tmp_path.open("wb") as fout:
            shutil.copyfileobj(fin, fout, 4 * 1024 * 1024)
            fout.flush()
            os.fsync(fout.fileno())
        os.replace(tmp_path, target)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def probe_fileprovider_upload(path: Path) -> dict[str, bool] | None:
    if (
        sys.platform != "darwin"
        or not is_cloud_storage_path(path)
        or not path.is_file()
        or shutil.which("fileproviderctl") is None
    ):
        return None
    try:
        proc = subprocess.run(
            ["fileproviderctl", "evaluate", str(path)],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if proc.returncode != 0:
        return None
    m_up = re.search(r"\bisUploaded\s*=\s*([01])\b", proc.stdout)
    if not m_up:
        return None
    m_ing = re.search(r"\bisUploading\s*=\s*([01])\b", proc.stdout)
    m_paused = re.search(r"\bisSyncPaused\s*=\s*([01])\b", proc.stdout)
    return {
        "uploaded": m_up.group(1) == "1",
        "uploading": bool(m_ing and m_ing.group(1) == "1"),
        "paused": bool(m_paused and m_paused.group(1) == "1"),
    }


def wait_for_cloud_upload(path: Path, timeout_seconds: int) -> str:
    status = probe_fileprovider_upload(path)
    if status is None:
        return "not-applicable"
    if status["uploaded"]:
        return "uploaded"
    if status["paused"]:
        log(f"[state] WARNING: Google Drive sync is paused; {path.name} is queued locally only.")
        return "paused"
    if timeout_seconds <= 0:
        return "pending"

    deadline = time.monotonic() + timeout_seconds
    last_log = time.monotonic()
    while time.monotonic() < deadline:
        time.sleep(3)
        status = probe_fileprovider_upload(path)
        if status is None:
            return "not-applicable"
        if status["uploaded"]:
            return "uploaded"
        if status["paused"]:
            log(f"[state] WARNING: Google Drive sync paused while uploading {path.name}.")
            return "paused"
        if time.monotonic() - last_log >= 15:
            state_lbl = "uploading" if status["uploading"] else "queued"
            log(f"[state] Waiting for Google Drive cloud upload of {path.name} ({state_lbl})...")
            last_log = time.monotonic()
    log(
        f"[state] WARNING: Timed out after {timeout_seconds}s waiting for {path.name} to upload to Google Drive."
    )
    return "pending"


def atomic_write_json(target: Path, payload: Any) -> None:
    text = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    atomic_write_bytes(target, text.encode("utf-8"))


def normalize_drive_state_path(candidate: Path) -> Path:
    resolved = candidate.expanduser().resolve()
    if resolved.name == "state" and resolved.parent.name == "speedo":
        return resolved
    if resolved.name == "datasets" and resolved.parent.name == "speedo":
        return resolved.parent / "state"
    if resolved.name == "speedo":
        return resolved / "state"
    return resolved / "speedo" / "state"


def resolve_gdrive_state_dir(cli_root: Path | None, required: bool = True) -> Path | None:
    if cli_root is not None:
        return normalize_drive_state_path(cli_root)

    env_root = os.environ.get("SPEEDO_GDRIVE_ROOT", "").strip()
    if env_root:
        return normalize_drive_state_path(Path(env_root))

    cloud_root = Path.home() / "Library" / "CloudStorage"
    candidates: list[Path] = []
    if cloud_root.is_dir():
        for mount in sorted(cloud_root.glob("GoogleDrive-*")):
            if not mount.is_dir():
                continue
            for drive_name in ("My Drive", "我的云端硬盘"):
                sub = mount / drive_name
                if sub.is_dir():
                    candidates.append(sub)
                    break

    if len(candidates) == 1:
        return normalize_drive_state_path(candidates[0])
    if len(candidates) > 1:
        raise RuntimeError(
            f"Multiple Google Drive mounts detected ({len(candidates)}); "
            "specify --gdrive-root or SPEEDO_GDRIVE_ROOT."
        )
    if required:
        raise RuntimeError(
            "No Google Drive mount found under ~/Library/CloudStorage/GoogleDrive-*; "
            "pass --gdrive-root or set SPEEDO_GDRIVE_ROOT."
        )
    return None


def redact_drive_label(target_dir: Path) -> str:
    parts = list(target_dir.parts)
    safe_parts = [
        "GoogleDrive-<account>" if p.startswith("GoogleDrive-") else p for p in parts
    ]
    return str(Path(*safe_parts))


def load_json_if_exists(path: Path) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def snapshot_sqlite(src_db: Path, dst_db: Path) -> int:
    src_conn = sqlite3.connect(f"file:{src_db}?mode=ro", uri=True)
    try:
        dst_conn = sqlite3.connect(dst_db)
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
    finally:
        src_conn.close()
    return dst_db.stat().st_size


def iter_state_files(base_dir: Path) -> list[Path]:
    if not base_dir.is_dir():
        return []
    files = [
        p
        for p in base_dir.rglob("*")
        if p.is_file() and p.name != ".DS_Store" and not p.name.startswith("._")
    ]
    return sorted(files)


def collect_local_stats(data_root: Path) -> dict[str, Any]:
    eval_db = data_root / "eval.sqlite"
    runs_dir = data_root / "runs"
    evals_dir = data_root / "evaluations"
    play_dir = data_root / "playground"

    runs_files = iter_state_files(runs_dir)
    evals_files = iter_state_files(evals_dir)
    play_files = iter_state_files(play_dir)

    return {
        "hasEvalSqlite": eval_db.is_file(),
        "evalSqliteBytes": eval_db.stat().st_size if eval_db.is_file() else 0,
        "runsDirs": len([p for p in runs_dir.iterdir() if p.is_dir()]) if runs_dir.is_dir() else 0,
        "runsFiles": len(runs_files),
        "runsBytes": sum(p.stat().st_size for p in runs_files),
        "evaluationsFiles": len(evals_files),
        "evaluationsBytes": sum(p.stat().st_size for p in evals_files),
        "playgroundDirs": len([p for p in play_dir.iterdir() if p.is_dir()]) if play_dir.is_dir() else 0,
        "playgroundFiles": len(play_files),
        "playgroundBytes": sum(p.stat().st_size for p in play_files),
    }


def add_tar_bytes(tf: tarfile.TarFile, arcname: str, data: bytes) -> None:
    ti = tarfile.TarInfo(name=arcname)
    ti.size = len(data)
    ti.mode = 0o644
    ti.mtime = 0
    ti.uid = 0
    ti.gid = 0
    ti.uname = "speedo"
    ti.gname = "speedo"
    tf.addfile(ti, io.BytesIO(data))


def build_state_readme(manifest: dict[str, Any]) -> str:
    stats = manifest["stats"]
    size_mib = manifest["bundleBytes"] / (1024 * 1024)
    return "\n".join(
        [
            "# Speedo Eval Runtime State Backup",
            "",
            "> Snapshot of local Speedo evaluation history under `~/.speedo/` (`eval.sqlite`, `runs/`, `evaluations/`, `playground/`). Excludes `app.sqlite` and `.env`.",
            "",
            "## Quick Restore",
            "",
            "```sh",
            "bun run state:restore",
            "```",
            "",
            "## Latest Snapshot",
            "",
            f"- **Updated**: `{manifest['updatedAt']}`",
            f"- **Bundle Size**: `{size_mib:.2f} MiB` (`latest.tar.zst`)",
            f"- **SHA-256**: `{manifest['bundleSha256']}`",
            f"- **Runs**: `{stats['runsDirs']}` dirs (`{stats['runsFiles']}` files)",
            f"- **AI Evaluations**: `{stats['evaluationsFiles']}` files",
            f"- **Playground Sessions**: `{stats['playgroundDirs']}` dirs (`{stats['playgroundFiles']}` files)",
            "",
        ]
    )


def archive_existing_state(gdrive_dir: Path, tag: str) -> Path | None:
    bundle = gdrive_dir / "latest.tar.zst"
    if not bundle.is_file():
        return None
    snap_dir = gdrive_dir.parent / "snapshots" / tag / "state"
    snap_dir.mkdir(parents=True, exist_ok=True)
    for fname in ("latest.tar.zst", "manifest.json", "README.md"):
        src = gdrive_dir / fname
        if src.is_file() and not (snap_dir / fname).exists():
            shutil.copy2(src, snap_dir / fname)
    return snap_dir


def cmd_status(args: argparse.Namespace) -> None:
    data_root = args.data_root.expanduser().resolve()
    gdrive_dir = resolve_gdrive_state_dir(args.gdrive_root, required=False)
    remote_manifest = (
        load_json_if_exists(gdrive_dir / "manifest.json") if gdrive_dir is not None else None
    )
    bundle_path = gdrive_dir / "latest.tar.zst" if gdrive_dir is not None else None
    bundle_exists = bool(bundle_path and bundle_path.is_file())
    fp_status = probe_fileprovider_upload(bundle_path) if bundle_path and bundle_exists else None
    cloud_uploaded = None if fp_status is None else fp_status["uploaded"]
    log(
        json.dumps(
            {
                "dataRoot": str(data_root),
                "gdriveTarget": redact_drive_label(gdrive_dir) if gdrive_dir else "unavailable",
                "local": collect_local_stats(data_root),
                "remote": {
                    "present": bool(remote_manifest and bundle_exists),
                    "cloudUploaded": cloud_uploaded,
                    "updatedAt": (remote_manifest or {}).get("updatedAt"),
                    "bundleBytes": (remote_manifest or {}).get("bundleBytes"),
                    "bundleSha256": (remote_manifest or {}).get("bundleSha256"),
                    "stats": (remote_manifest or {}).get("stats"),
                },
            },
            indent=2,
            ensure_ascii=False,
        )
    )


def cmd_backup(args: argparse.Namespace) -> None:
    data_root = args.data_root.expanduser().resolve()
    gdrive_dir = resolve_gdrive_state_dir(args.gdrive_root, required=True)
    assert gdrive_dir is not None
    gdrive_dir.mkdir(parents=True, exist_ok=True)

    archived_to: Path | None = None
    if args.archive_existing:
        stamp = args.archive_tag or datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        archived_to = archive_existing_state(gdrive_dir, stamp)

    eval_db = data_root / "eval.sqlite"
    stats = collect_local_stats(data_root)
    if (
        not stats["hasEvalSqlite"]
        and stats["runsFiles"] == 0
        and stats["evaluationsFiles"] == 0
        and stats["playgroundFiles"] == 0
    ):
        raise FileNotFoundError(f"No local evaluation state found under {data_root}")

    target_bundle = gdrive_dir / "latest.tar.zst"
    with tempfile.TemporaryDirectory(prefix="speedo-state-pack-") as tmp_dir_raw:
        tmp_dir = Path(tmp_dir_raw)
        sqlite_snapshot_bytes: bytes | None = None
        if eval_db.is_file():
            snap_path = tmp_dir / "eval.sqlite"
            snapshot_sqlite(eval_db, snap_path)
            sqlite_snapshot_bytes = snap_path.read_bytes()
            stats["evalSqliteBytes"] = len(sqlite_snapshot_bytes)

        staged_bundle = tmp_dir / target_bundle.name
        cctx = zstd.ZstdCompressor(level=6)
        with staged_bundle.open("wb") as raw_out:
            with cctx.stream_writer(raw_out, closefd=False) as zstream:
                with tarfile.open(fileobj=zstream, mode="w|") as tf:
                    if sqlite_snapshot_bytes is not None:
                        add_tar_bytes(tf, "eval.sqlite", sqlite_snapshot_bytes)
                    for sub_name in STATE_DIRS:
                        sub_dir = data_root / sub_name
                        for src_file in iter_state_files(sub_dir):
                            rel = src_file.relative_to(data_root).as_posix()
                            add_tar_bytes(tf, rel, src_file.read_bytes())

        bundle_sha = sha256_file(staged_bundle)
        bundle_bytes = staged_bundle.stat().st_size
        publish_staged_file(staged_bundle, target_bundle)

    wait_timeout = 0 if args.no_wait_upload else args.upload_wait_seconds
    cloud_sync = wait_for_cloud_upload(target_bundle, wait_timeout)

    now_iso = datetime.now(timezone.utc).isoformat()
    manifest = {
        "schemaVersion": SCHEMA_VERSION,
        "updatedAt": now_iso,
        "bundleFile": "latest.tar.zst",
        "bundleSha256": bundle_sha,
        "bundleBytes": bundle_bytes,
        "stats": stats,
    }
    atomic_write_json(gdrive_dir / "manifest.json", manifest)
    atomic_write_bytes(gdrive_dir / "README.md", build_state_readme(manifest).encode("utf-8"))

    log(
        json.dumps(
            {
                "dataRoot": str(data_root),
                "gdriveTarget": redact_drive_label(gdrive_dir),
                "archivedPreviousTo": redact_drive_label(archived_to) if archived_to else None,
                "bundleMiB": round(bundle_bytes / (1024 * 1024), 2),
                "bundleSha256": bundle_sha,
                "cloudSync": cloud_sync,
                "stats": stats,
            },
            indent=2,
            ensure_ascii=False,
        )
    )
    if cloud_sync in ("pending", "paused") and not args.no_wait_upload:
        print(
            f"[state] ERROR: {target_bundle.name} has not finished uploading to Google Drive (state={cloud_sync})",
            file=sys.stderr,
        )
        sys.exit(2)


def validate_state_tar_path(name: str) -> Path:
    rel = Path(name)
    if rel.is_absolute() or ".." in rel.parts or not rel.parts:
        raise ValueError(f"Unsafe tar member path: {name}")
    if rel.parts[0] not in ALLOWED_ROOTS:
        raise ValueError(f"Unexpected state tar root: {name}")
    if rel.parts[0] == "eval.sqlite" and len(rel.parts) != 1:
        raise ValueError(f"Unexpected nested path under eval.sqlite: {name}")
    return rel


def cmd_restore(args: argparse.Namespace) -> None:
    data_root = args.data_root.expanduser().resolve()
    data_root.mkdir(parents=True, exist_ok=True)

    gdrive_dir = resolve_gdrive_state_dir(args.gdrive_root, required=True)
    assert gdrive_dir is not None
    manifest = load_json_if_exists(gdrive_dir / "manifest.json")
    bundle_path = gdrive_dir / "latest.tar.zst"
    if not manifest or not bundle_path.is_file():
        raise FileNotFoundError(
            f"Missing remote state backup in {redact_drive_label(gdrive_dir)}; run `bun run state:backup` first."
        )

    actual_sha = sha256_file(bundle_path)
    expected_sha = manifest.get("bundleSha256")
    if expected_sha and actual_sha != expected_sha:
        raise ValueError(
            f"State bundle SHA mismatch: expected {expected_sha}, got {actual_sha}"
        )

    existing_local = collect_local_stats(data_root)
    has_existing = bool(
        existing_local["hasEvalSqlite"]
        or existing_local["runsFiles"] > 0
        or existing_local["evaluationsFiles"] > 0
        or existing_local["playgroundFiles"] > 0
    )
    if has_existing and not args.force:
        raise FileExistsError(
            f"Local state already exists under {data_root}; re-run with `-- --force` to overwrite."
        )

    restored_files = 0
    with tempfile.TemporaryDirectory(prefix="speedo-state-restore-") as tmp_dir_raw:
        tmp_dir = Path(tmp_dir_raw)
        dctx = zstd.ZstdDecompressor()
        with bundle_path.open("rb") as raw_in:
            with dctx.stream_reader(raw_in) as zstream:
                with tarfile.open(fileobj=zstream, mode="r|") as tf:
                    for member in tf:
                        if not member.isfile():
                            raise ValueError(f"Unsupported non-file entry in bundle: {member.name}")
                        rel = validate_state_tar_path(member.name)
                        extracted = tf.extractfile(member)
                        if extracted is None:
                            continue
                        dest = tmp_dir / rel
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        dest.write_bytes(extracted.read())
                        restored_files += 1

        restored_db = tmp_dir / "eval.sqlite"
        if restored_db.is_file():
            for suffix in ("-wal", "-shm"):
                (data_root / f"eval.sqlite{suffix}").unlink(missing_ok=True)
            atomic_write_bytes(data_root / "eval.sqlite", restored_db.read_bytes())

        for sub_name in STATE_DIRS:
            src_sub = tmp_dir / sub_name
            dst_sub = data_root / sub_name
            if dst_sub.is_dir():
                shutil.rmtree(dst_sub)
            if src_sub.is_dir():
                shutil.copytree(src_sub, dst_sub)

    log(
        json.dumps(
            {
                "dataRoot": str(data_root),
                "gdriveSource": redact_drive_label(gdrive_dir),
                "restoredFiles": restored_files,
                "bundleSha256": actual_sha,
                "local": collect_local_stats(data_root),
            },
            indent=2,
            ensure_ascii=False,
        )
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Speedo eval runtime state backup & restore CLI.")
    sub = parser.add_subparsers(dest="command", required=True)
    default_home = resolve_default_speedo_home()
    for cmd_name in ("status", "backup", "restore"):
        p = sub.add_parser(cmd_name)
        p.add_argument("--data-root", type=Path, default=default_home)
        p.add_argument("--gdrive-root", type=Path, default=None)
        if cmd_name == "backup":
            p.add_argument(
                "--archive-existing",
                action="store_true",
                help="Archive existing remote state snapshot into <My Drive>/speedo/snapshots/<tag>/state before overwriting.",
            )
            p.add_argument("--archive-tag", type=str, default=None, help="Optional snapshot folder tag.")
            p.add_argument(
                "--upload-wait-seconds",
                type=int,
                default=300,
                help="Seconds to wait for macOS FileProvider cloud upload confirmation (0 disables waiting).",
            )
            p.add_argument(
                "--no-wait-upload",
                action="store_true",
                help="Skip waiting for macOS FileProvider cloud upload confirmation after writing latest.tar.zst.",
            )
        if cmd_name == "restore":
            p.add_argument("--force", action="store_true", help="Overwrite existing local state under ~/.speedo/.")
    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    if args.command == "status":
        cmd_status(args)
    elif args.command == "backup":
        cmd_backup(args)
    elif args.command == "restore":
        cmd_restore(args)


if __name__ == "__main__":
    main()
