#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "httpx>=0.27.0",
#   "numpy>=1.26.0",
#   "soundfile>=0.12.1",
#   "zstandard>=0.23.0",
# ]
# ///
"""
Speedo Eval Datasets Backup, Integrity Lock & Fast Restore CLI.

Mirrors Speedo's built-in (`suites/`) and configured external suite roots
(from `~/.speedo/app.sqlite`, `SPEEDO_SUITE_PATHS`, or `--suites-root`) into
Google Drive (`<My Drive>/speedo/datasets/`) as deterministic `.tar.zst`
bundles plus human-readable JSON manifests (`dataset.json`, `manifest.jsonl`,
`slices.json`, `catalog.json`, `registry.json`, `checksums.json`).

Usage:
  uv run scripts/datasets_sync.py status
  uv run scripts/datasets_sync.py backup [--archive-existing]
  uv run scripts/datasets_sync.py restore --target-root <dir>
  uv run scripts/datasets_sync.py verify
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

sys.path.insert(0, str(Path(__file__).resolve().parent))

from seeder.common import log, update_datasets_catalog, verify_dataset_directory

SCHEMA_VERSION = "1.0.0"
REPO_ROOT = Path(__file__).resolve().parent.parent


def resolve_default_speedo_home() -> Path:
    for env_key in ("SPEEDO_DATA_DIR", "SPEEDO_HOME"):
        val = os.environ.get(env_key, "").strip()
        if val:
            return Path(val).expanduser().resolve()
    return (Path.home() / ".speedo").resolve()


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
        log(f"[backup] WARNING: Google Drive sync is paused; {path.name} is queued locally only.")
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
            log(f"[backup] WARNING: Google Drive sync paused while uploading {path.name}.")
            return "paused"
        if time.monotonic() - last_log >= 15:
            state_lbl = "uploading" if status["uploading"] else "queued"
            log(f"[backup] Waiting for Google Drive cloud upload of {path.name} ({state_lbl})...")
            last_log = time.monotonic()
    log(
        f"[backup] WARNING: Timed out after {timeout_seconds}s waiting for {path.name} to upload to Google Drive. "
        "DriveFS may be stalling on large multipart uploads; consider wired LAN or uploading via `gdrive mutate upload`."
    )
    return "pending"


def atomic_write_json(target: Path, payload: Any, tab_indent: bool = False) -> None:
    text = json.dumps(payload, indent="\t" if tab_indent else 2, ensure_ascii=False) + "\n"
    atomic_write_bytes(target, text.encode("utf-8"))


def normalize_drive_datasets_path(candidate: Path) -> Path:
    resolved = candidate.expanduser().resolve()
    if resolved.name == "datasets" and resolved.parent.name == "speedo":
        return resolved
    if resolved.name == "speedo":
        return resolved / "datasets"
    return resolved / "speedo" / "datasets"


def resolve_gdrive_datasets_dir(cli_root: Path | None, required: bool = True) -> Path | None:
    if cli_root is not None:
        return normalize_drive_datasets_path(cli_root)

    env_root = os.environ.get("SPEEDO_GDRIVE_ROOT", "").strip()
    if env_root:
        return normalize_drive_datasets_path(Path(env_root))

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
        return normalize_drive_datasets_path(candidates[0])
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


def redact_drive_label(datasets_dir: Path) -> str:
    parts = list(datasets_dir.parts)
    safe_parts = [
        "GoogleDrive-<account>" if p.startswith("GoogleDrive-") else p for p in parts
    ]
    return str(Path(*safe_parts))


def parse_csv_set(raw: str | None) -> set[str] | None:
    if not raw or not raw.strip():
        return None
    items = {x.strip() for x in raw.split(",") if x.strip()}
    return items or None


def load_json_if_exists(path: Path) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def list_suite_subdirs(directory: Path) -> list[Path]:
    if not directory.is_dir():
        return []
    out: list[Path] = []
    for child in sorted(directory.iterdir()):
        if not child.is_dir() or child.name.startswith((".", "_")):
            continue
        if (child / "dataset.json").is_file():
            out.append(child)
    return out


def resolve_suite_root(raw_path: Path) -> tuple[str, Path | None, list[Path]]:
    root = raw_path.expanduser().resolve()
    if not root.is_dir():
        return ("missing", None, [])
    nested = root / "suites"
    if nested.is_dir():
        nested_suites = list_suite_subdirs(nested)
        if nested_suites or (nested / "catalog.json").is_file():
            return ("collection", nested, nested_suites)
    direct_suites = list_suite_subdirs(root)
    if direct_suites or (root / "catalog.json").is_file():
        return ("collection", root, direct_suites)
    if (root / "dataset.json").is_file():
        return ("single", root, [root])
    return ("empty", root, [])


def read_configured_suite_sources(data_root: Path) -> list[tuple[str, Path]]:
    app_db = data_root / "app.sqlite"
    if not app_db.is_file():
        return []
    conn = sqlite3.connect(f"file:{app_db}?mode=ro", uri=True)
    try:
        row = conn.execute(
            "SELECT value_json FROM app_settings WHERE key = 'primary'"
        ).fetchone()
        if not row:
            return []
        parsed = json.loads(row[0])
        sources = parsed.get("suiteSources") or []
        out: list[tuple[str, Path]] = []
        for src in sources:
            if not isinstance(src, dict) or not src.get("enabled", True):
                continue
            raw_path = str(src.get("path") or "").strip()
            if not raw_path:
                continue
            label = str(src.get("label") or Path(raw_path).name or raw_path)
            out.append((label, Path(raw_path).expanduser().resolve()))
        return out
    finally:
        conn.close()


def discover_local_datasets(
    explicit_roots: list[Path] | None,
    data_root: Path,
) -> tuple[list[dict[str, Any]], dict[str, tuple[Path, dict[str, Any], str]]]:
    candidate_roots: list[tuple[str, str, Path]] = []
    seen_paths: set[Path] = set()

    def push_root(kind: str, label: str, path: Path) -> None:
        resolved = path.expanduser().resolve()
        if resolved in seen_paths:
            return
        seen_paths.add(resolved)
        candidate_roots.append((kind, label, resolved))

    if explicit_roots:
        for idx, p in enumerate(explicit_roots):
            push_root("explicit", p.name or f"root-{idx}", p)
    else:
        builtin_env = os.environ.get("SPEEDO_BUILTIN_SUITES_DIR")
        if builtin_env is not None:
            if builtin_env.strip():
                push_root("builtin", "Built-in Suites", Path(builtin_env.strip()))
        else:
            default_builtin = REPO_ROOT / "suites"
            if default_builtin.is_dir():
                push_root("builtin", "Built-in Suites", default_builtin)

        for label, ext_path in read_configured_suite_sources(data_root):
            push_root("external", label, ext_path)

        env_paths = os.environ.get("SPEEDO_SUITE_PATHS", "").strip()
        if env_paths:
            for item in env_paths.split(os.pathsep):
                if item.strip():
                    p = Path(item.strip())
                    push_root("external", p.name or item.strip(), p)

    source_summaries: list[dict[str, Any]] = []
    discovered: dict[str, tuple[Path, dict[str, Any], str]] = {}

    for kind, label, root_path in candidate_roots:
        mode, resolved_path, suite_dirs = resolve_suite_root(root_path)
        found_ids: list[str] = []
        for ds_dir in suite_dirs:
            card = json.loads((ds_dir / "dataset.json").read_text(encoding="utf-8"))
            did = card["datasetId"]
            discovered[did] = (ds_dir, card, kind)
            found_ids.append(did)
        source_summaries.append(
            {
                "kind": kind,
                "label": label,
                "path": str(root_path),
                "resolvedPath": str(resolved_path) if resolved_path else None,
                "mode": mode,
                "suiteCount": len(found_ids),
                "datasetIds": sorted(found_ids),
            }
        )

    return source_summaries, discovered


def collect_dataset_audio_shas(manifest_path: Path) -> list[str]:
    shas: set[str] = set()
    for line in manifest_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        sha = str(row["audio"]["sha256"]).strip()
        if len(sha) != 64:
            raise ValueError(f"Invalid sha256 in {manifest_path}: {sha}")
        shas.add(sha)
    return sorted(shas)


def pack_deterministic_bundle(dataset_dir: Path, target_bundle: Path) -> tuple[str, int]:
    target_bundle.parent.mkdir(parents=True, exist_ok=True)
    manifest_path = dataset_dir / "manifest.jsonl"
    audio_shas = collect_dataset_audio_shas(manifest_path)

    with tempfile.TemporaryDirectory(prefix="speedo-bundle-pack-") as stage_dir_raw:
        staged_bundle = Path(stage_dir_raw) / target_bundle.name
        cctx = zstd.ZstdCompressor(level=6)
        with staged_bundle.open("wb") as raw_out:
            with cctx.stream_writer(raw_out, closefd=False) as zstream:
                with tarfile.open(fileobj=zstream, mode="w|") as tf:
                    meta_names = ["dataset.json", "manifest.jsonl", "slices.json"]
                    if (dataset_dir / "README.md").is_file():
                        meta_names.append("README.md")
                    for meta_name in meta_names:
                        src = dataset_dir / meta_name
                        if not src.is_file():
                            raise FileNotFoundError(f"Missing required metadata file: {src}")
                        data = src.read_bytes()
                        ti = tarfile.TarInfo(name=f"meta/{meta_name}")
                        ti.size = len(data)
                        ti.mode = 0o644
                        ti.mtime = 0
                        ti.uid = 0
                        ti.gid = 0
                        ti.uname = "speedo"
                        ti.gname = "speedo"
                        tf.addfile(ti, io.BytesIO(data))

                    for sha in audio_shas:
                        wav_src = dataset_dir / "audio" / sha[:2] / f"{sha}.wav"
                        if not wav_src.is_file():
                            raise FileNotFoundError(f"Missing audio file referenced in manifest: {wav_src}")
                        data = wav_src.read_bytes()
                        if hashlib.sha256(data).hexdigest() != sha:
                            raise ValueError(f"Audio SHA mismatch while packing {wav_src}")
                        ti = tarfile.TarInfo(name=f"pool/{sha[:2]}/{sha}.wav")
                        ti.size = len(data)
                        ti.mode = 0o644
                        ti.mtime = 0
                        ti.uid = 0
                        ti.gid = 0
                        ti.uname = "speedo"
                        ti.gname = "speedo"
                        tf.addfile(ti, io.BytesIO(data))

        bundle_sha = sha256_file(staged_bundle)
        bundle_bytes = staged_bundle.stat().st_size
        publish_staged_file(staged_bundle, target_bundle)

    return bundle_sha, bundle_bytes


def build_drive_readme(records_by_id: dict[str, dict[str, Any]]) -> str:
    lines = [
        "# Speedo Evaluation Datasets Mirror",
        "",
        "> Secondary backup mirror of all Speedo ASR evaluation suites (built-in `suites/` + external repos such as `teams-eval-cases`).",
        "",
        "## Quick Restore",
        "",
        "```sh",
        "bun run datasets:restore -- --target-root /path/to/restore/suites",
        "bun run datasets:verify",
        "bun run speedo -- datasets",
        "```",
        "",
        "## Registered Bundles",
        "",
        "| Dataset ID | Source | Samples | Speech / Non-Speech | Aligned | Duration | Bundle Size | Manifest SHA-256 |",
        "| --- | :---: | ---: | :---: | ---: | ---: | ---: | --- |",
    ]
    for did in sorted(records_by_id):
        rec = records_by_id[did]
        dur_min = rec["totalDurationMs"] / 60_000.0
        size_mib = rec["bundleBytes"] / (1024 * 1024)
        src_kind = rec.get("sourceKind", "external")
        lines.append(
            f"| `{did}` | `{src_kind}` | {rec['sampleCount']} | {rec['speechSampleCount']} / {rec['nonSpeechCount']} "
            f"| {rec['mfaWordAlignedSamples']} | {dur_min:.1f} min | {size_mib:.2f} MiB | `{rec['manifestSha256'][:12]}` |"
        )
    lines.append("")
    return "\n".join(lines)


def build_catalog_entry(card: dict[str, Any]) -> dict[str, Any]:
    return {
        "datasetId": card["datasetId"],
        "name": card["name"],
        **({"description": card["description"]} if card.get("description") else {}),
        "version": card["version"],
        "relativeDir": card["datasetId"],
        "manifestSha256": card["manifestSha256"],
        "sampleCount": card["sampleCount"],
        "speechSampleCount": card["speechSampleCount"],
        "nonSpeechCount": card["nonSpeechCount"],
        "mfaWordAlignedSamples": card["mfaWordAlignedSamples"],
        "totalDurationMs": card["totalDurationMs"],
        "tiers": card.get("tierBreakdown", {}),
        "slices": card.get("sliceBreakdown", {}),
        "languages": card.get("languageBreakdown", {}),
        "createdAt": card["createdAt"],
    }


def build_lock_record(
    card: dict[str, Any], bundle_sha: str, bundle_bytes: int, source_kind: str
) -> dict[str, Any]:
    return {
        "datasetId": card["datasetId"],
        "name": card["name"],
        "version": card["version"],
        "sourceKind": source_kind,
        "sampleCount": card["sampleCount"],
        "speechSampleCount": card["speechSampleCount"],
        "nonSpeechCount": card["nonSpeechCount"],
        "mfaWordAlignedSamples": card["mfaWordAlignedSamples"],
        "totalDurationMs": card["totalDurationMs"],
        "manifestSha256": card["manifestSha256"],
        "bundleSha256": bundle_sha,
        "bundleBytes": bundle_bytes,
        "slices": card.get("sliceBreakdown", {}),
        "languages": card.get("languageBreakdown", {}),
    }


def archive_existing_remote_metadata(gdrive_dir: Path, tag: str) -> Path | None:
    if not (gdrive_dir / "checksums.json").is_file():
        return None
    snap_dir = gdrive_dir.parent / "snapshots" / tag / "datasets"
    if snap_dir.exists():
        return snap_dir
    snap_dir.mkdir(parents=True, exist_ok=True)
    for fname in ("checksums.json", "catalog.json", "registry.json", "README.md"):
        src = gdrive_dir / fname
        if src.is_file():
            shutil.copy2(src, snap_dir / fname)
    manifests_src = gdrive_dir / "manifests"
    if manifests_src.is_dir():
        shutil.copytree(manifests_src, snap_dir / "manifests", dirs_exist_ok=True)
    return snap_dir


def cmd_backup(args: argparse.Namespace) -> None:
    sources, discovered = discover_local_datasets(args.suites_root, args.data_root.resolve())
    if not discovered:
        raise FileNotFoundError(
            f"No local suites discovered across built-in suites/ and configured sources (dataRoot={args.data_root})."
        )

    gdrive_dir = resolve_gdrive_datasets_dir(args.gdrive_root, required=True)
    assert gdrive_dir is not None
    bundles_dir = gdrive_dir / "bundles"
    manifests_dir = gdrive_dir / "manifests"
    bundles_dir.mkdir(parents=True, exist_ok=True)
    manifests_dir.mkdir(parents=True, exist_ok=True)

    archived_to: Path | None = None
    if args.archive_existing:
        stamp = args.archive_tag or datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        archived_to = archive_existing_remote_metadata(gdrive_dir, stamp)

    filter_ids = parse_csv_set(args.datasets)
    remote_checksums = load_json_if_exists(gdrive_dir / "checksums.json") or {
        "schemaVersion": SCHEMA_VERSION,
        "updatedAt": "",
        "datasets": {},
    }
    remote_map: dict[str, dict[str, Any]] = dict(remote_checksums.get("datasets", {}))

    target_ids = sorted(
        did for did in discovered if filter_ids is None or did in filter_ids
    )
    if not target_ids:
        raise ValueError(f"No matching local datasets for filter={sorted(filter_ids or [])}")
    if filter_ids is not None:
        missing = filter_ids - set(target_ids)
        if missing:
            raise ValueError(f"Requested dataset(s) missing locally: {sorted(missing)}")

    summary: list[dict[str, Any]] = []
    catalog_entries_by_id: dict[str, dict[str, Any]] = {}
    if (gdrive_dir / "catalog.json").is_file():
        old_cat = json.loads((gdrive_dir / "catalog.json").read_text(encoding="utf-8"))
        for d in old_cat.get("datasets", []):
            catalog_entries_by_id[d["datasetId"]] = d

    wait_timeout = 0 if args.no_wait_upload else args.upload_wait_seconds
    pending_uploads: list[str] = []

    for did in target_ids:
        ds_dir, card, source_kind = discovered[did]
        verify_dataset_directory(ds_dir)
        manifest_sha = card["manifestSha256"]

        bundle_path = bundles_dir / f"{did}.tar.zst"
        existing = remote_map.get(did)
        if (
            not args.force
            and existing
            and existing.get("manifestSha256") == manifest_sha
            and bundle_path.is_file()
            and sha256_file(bundle_path) == existing.get("bundleSha256")
            and (manifests_dir / did / "manifest.jsonl").is_file()
        ):
            bundle_sha = existing["bundleSha256"]
            bundle_bytes = existing["bundleBytes"]
            action = "up-to-date"
            cloud_sync = wait_for_cloud_upload(bundle_path, wait_timeout)
        else:
            log(f"[backup] Packing {did} ({source_kind}) -> {bundle_path.name}...")
            bundle_sha, bundle_bytes = pack_deterministic_bundle(ds_dir, bundle_path)
            ds_manifest_dir = manifests_dir / did
            for meta_name in ("dataset.json", "manifest.jsonl", "slices.json"):
                atomic_write_bytes(
                    ds_manifest_dir / meta_name, (ds_dir / meta_name).read_bytes()
                )
            if (ds_dir / "README.md").is_file():
                atomic_write_bytes(
                    ds_manifest_dir / "README.md", (ds_dir / "README.md").read_bytes()
                )
            action = "packed"
            cloud_sync = wait_for_cloud_upload(bundle_path, wait_timeout)

        if cloud_sync in ("pending", "paused"):
            pending_uploads.append(bundle_path.name)

        record = build_lock_record(card, bundle_sha, bundle_bytes, source_kind)
        remote_map[did] = record
        catalog_entries_by_id[did] = build_catalog_entry(card)
        summary.append(
            {
                "datasetId": did,
                "sourceKind": source_kind,
                "action": action,
                "cloudSync": cloud_sync,
                "samples": card["sampleCount"],
                "bundleMiB": round(bundle_bytes / (1024 * 1024), 2),
                "manifestSha256": manifest_sha,
                "bundleSha256": bundle_sha,
            }
        )

    now_iso = datetime.now(timezone.utc).isoformat()
    pruned_ids: list[str] = []
    if args.prune:
        if filter_ids is not None:
            raise ValueError("--prune cannot be combined with --datasets filter.")
        local_ids = set(discovered.keys())
        stale_ids = sorted(set(remote_map.keys()) - local_ids)
        for stale_id in stale_ids:
            remote_map.pop(stale_id, None)
            catalog_entries_by_id.pop(stale_id, None)
            stale_bundle = bundles_dir / f"{stale_id}.tar.zst"
            if stale_bundle.exists():
                stale_bundle.unlink()
            stale_manifest_dir = manifests_dir / stale_id
            if stale_manifest_dir.is_dir():
                shutil.rmtree(stale_manifest_dir)
            pruned_ids.append(stale_id)
            log(f"[backup] Pruned stale remote dataset '{stale_id}'.")

    sorted_remote = {k: remote_map[k] for k in sorted(remote_map)}
    atomic_write_json(
        gdrive_dir / "checksums.json",
        {"schemaVersion": SCHEMA_VERSION, "updatedAt": now_iso, "datasets": sorted_remote},
    )

    remote_catalog = {
        "schemaVersion": SCHEMA_VERSION,
        "updatedAt": now_iso,
        "datasets": [catalog_entries_by_id[k] for k in sorted(catalog_entries_by_id) if k in sorted_remote],
    }
    atomic_write_json(gdrive_dir / "catalog.json", remote_catalog)
    atomic_write_json(
        gdrive_dir / "registry.json",
        {
            "schemaVersion": SCHEMA_VERSION,
            "updatedAt": now_iso,
            "suiteCount": len(sorted_remote),
            "totalSamples": sum(r["sampleCount"] for r in sorted_remote.values()),
            "totalDurationMs": sum(r["totalDurationMs"] for r in sorted_remote.values()),
            "totalBundleBytes": sum(r["bundleBytes"] for r in sorted_remote.values()),
            "datasets": sorted_remote,
        },
    )
    atomic_write_bytes(gdrive_dir / "README.md", build_drive_readme(sorted_remote).encode("utf-8"))

    lock_written = False
    if not args.no_lock:
        lock_payload = {
            "schemaVersion": SCHEMA_VERSION,
            "updatedAt": now_iso,
            "datasets": sorted_remote,
        }
        atomic_write_json(args.lock_file.resolve(), lock_payload, tab_indent=True)
        lock_written = True

    log(
        json.dumps(
            {
                "sources": sources,
                "gdriveTarget": redact_drive_label(gdrive_dir),
                "archivedPreviousTo": redact_drive_label(archived_to) if archived_to else None,
                "lockFile": str(args.lock_file) if lock_written else None,
                "pruned": pruned_ids,
                "pendingCloudUploads": pending_uploads,
                "datasets": summary,
            },
            indent=2,
            ensure_ascii=False,
        )
    )
    if pending_uploads and not args.no_wait_upload:
        print(
            f"[backup] ERROR: {len(pending_uploads)} bundle(s) have not finished uploading to Google Drive: "
            f"{', '.join(pending_uploads)}",
            file=sys.stderr,
        )
        sys.exit(2)


def validate_tar_member_path(name: str) -> Path:
    rel = Path(name)
    if rel.is_absolute() or ".." in rel.parts or not rel.parts:
        raise ValueError(f"Unsafe tar member path: {name}")
    if rel.parts[0] not in ("meta", "pool"):
        raise ValueError(f"Unexpected tar member root directory: {name}")
    return rel


def cmd_restore(args: argparse.Namespace) -> None:
    target_root = args.target_root.expanduser().resolve()
    target_root.mkdir(parents=True, exist_ok=True)
    pool_root = target_root / "_audio_pool"
    pool_root.mkdir(parents=True, exist_ok=True)

    gdrive_dir = resolve_gdrive_datasets_dir(args.gdrive_root, required=True)
    assert gdrive_dir is not None
    remote_checksums = load_json_if_exists(gdrive_dir / "checksums.json")
    if not remote_checksums or not remote_checksums.get("datasets"):
        raise FileNotFoundError(
            f"Missing remote checksums.json in {redact_drive_label(gdrive_dir)}; run backup first."
        )
    remote_map: dict[str, dict[str, Any]] = remote_checksums["datasets"]

    lock_data = (
        None if args.skip_lock_check else load_json_if_exists(args.lock_file.resolve())
    )
    lock_map: dict[str, dict[str, Any]] = (lock_data or {}).get("datasets", {})

    filter_ids = parse_csv_set(args.datasets)
    if filter_ids is not None:
        missing = filter_ids - set(remote_map.keys())
        if missing:
            raise KeyError(f"Requested dataset(s) missing in remote backup: {sorted(missing)}")
        target_ids = sorted(filter_ids)
    elif lock_map:
        missing = set(lock_map.keys()) - set(remote_map.keys())
        if missing:
            raise KeyError(f"Locked dataset(s) missing in remote backup: {sorted(missing)}")
        target_ids = sorted(lock_map.keys())
    else:
        target_ids = sorted(remote_map.keys())

    results: list[dict[str, Any]] = []
    for did in target_ids:
        rem = remote_map[did]
        lock_entry = lock_map.get(did)
        expected_manifest_sha = (lock_entry or rem)["manifestSha256"]
        expected_bundle_sha = (lock_entry or rem)["bundleSha256"]

        if lock_entry and (
            rem.get("manifestSha256") != lock_entry.get("manifestSha256")
            or rem.get("bundleSha256") != lock_entry.get("bundleSha256")
        ):
            raise ValueError(
                f"Lock mismatch for {did}: lock={lock_entry.get('bundleSha256')} vs remote={rem.get('bundleSha256')}"
            )

        ds_dir = target_root / did
        if not args.force and (ds_dir / "dataset.json").is_file():
            try:
                verified = verify_dataset_directory(ds_dir)
                if verified["manifestSha256"] == expected_manifest_sha:
                    card = json.loads((ds_dir / "dataset.json").read_text(encoding="utf-8"))
                    taxonomy = json.loads((ds_dir / "slices.json").read_text(encoding="utf-8"))
                    update_datasets_catalog(target_root, ds_dir, card, taxonomy)
                    results.append(
                        {
                            "datasetId": did,
                            "action": "already-synced",
                            "samples": verified["verifiedSamples"],
                        }
                    )
                    continue
            except Exception:
                pass

        bundle_path = gdrive_dir / "bundles" / f"{did}.tar.zst"
        if not bundle_path.is_file():
            raise FileNotFoundError(f"Missing remote bundle: {bundle_path}")
        actual_bundle_sha = sha256_file(bundle_path)
        if actual_bundle_sha != expected_bundle_sha:
            raise ValueError(
                f"Bundle SHA mismatch for {did}: expected {expected_bundle_sha}, got {actual_bundle_sha}"
            )

        log(f"[restore] Unpacking {did} from {bundle_path.name}...")
        ds_dir.mkdir(parents=True, exist_ok=True)
        meta_blobs: dict[str, bytes] = {}
        dctx = zstd.ZstdDecompressor()
        with bundle_path.open("rb") as raw_in:
            with dctx.stream_reader(raw_in) as zstream:
                with tarfile.open(fileobj=zstream, mode="r|") as tf:
                    for member in tf:
                        if not member.isfile():
                            raise ValueError(f"Unsupported non-file entry in bundle: {member.name}")
                        rel = validate_tar_member_path(member.name)
                        extracted = tf.extractfile(member)
                        if extracted is None:
                            continue
                        payload = extracted.read()
                        if rel.parts[0] == "meta":
                            meta_blobs[rel.name] = payload
                        else:
                            sha_stem = rel.stem
                            if hashlib.sha256(payload).hexdigest() != sha_stem:
                                raise ValueError(f"Corrupt pool WAV inside bundle: {member.name}")
                            pool_file = pool_root / sha_stem[:2] / f"{sha_stem}.wav"
                            if not pool_file.exists():
                                atomic_write_bytes(pool_file, payload)

        for req_meta in ("dataset.json", "manifest.jsonl", "slices.json"):
            if req_meta not in meta_blobs:
                raise ValueError(f"Bundle for {did} missing meta/{req_meta}")
            atomic_write_bytes(ds_dir / req_meta, meta_blobs[req_meta])
        if "README.md" in meta_blobs:
            atomic_write_bytes(ds_dir / "README.md", meta_blobs["README.md"])

        for line in meta_blobs["manifest.jsonl"].decode("utf-8").splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
            sha = row["audio"]["sha256"]
            pool_file = pool_root / sha[:2] / f"{sha}.wav"
            dest_file = ds_dir / row["audio"]["relativePath"]
            dest_file.parent.mkdir(parents=True, exist_ok=True)
            if dest_file.exists():
                dest_file.unlink()
            try:
                os.link(pool_file, dest_file)
            except OSError:
                shutil.copy2(pool_file, dest_file)

        verified = verify_dataset_directory(ds_dir)
        if verified["manifestSha256"] != expected_manifest_sha:
            raise ValueError(
                f"Restored manifest SHA mismatch for {did}: expected {expected_manifest_sha}, got {verified['manifestSha256']}"
            )
        card = json.loads((ds_dir / "dataset.json").read_text(encoding="utf-8"))
        taxonomy = json.loads((ds_dir / "slices.json").read_text(encoding="utf-8"))
        update_datasets_catalog(target_root, ds_dir, card, taxonomy)

        results.append(
            {
                "datasetId": did,
                "action": "restored",
                "samples": verified["verifiedSamples"],
                "audioMiB": verified["verifiedAudioMiB"],
            }
        )

    log(
        json.dumps(
            {
                "targetRoot": str(target_root),
                "gdriveSource": redact_drive_label(gdrive_dir),
                "results": results,
            },
            indent=2,
            ensure_ascii=False,
        )
    )


def cmd_verify(args: argparse.Namespace) -> None:
    sources, discovered = discover_local_datasets(args.suites_root, args.data_root.resolve())
    if not discovered:
        raise FileNotFoundError(
            f"No local suites discovered across built-in suites/ and configured sources (dataRoot={args.data_root})."
        )

    lock_data = None if args.no_lock else load_json_if_exists(args.lock_file.resolve())
    lock_map: dict[str, dict[str, Any]] = (lock_data or {}).get("datasets", {})
    filter_ids = parse_csv_set(args.datasets)

    verified_list: list[dict[str, Any]] = []
    seen: set[str] = set()
    for did in sorted(discovered):
        if filter_ids is not None and did not in filter_ids:
            continue
        ds_dir, _, source_kind = discovered[did]
        seen.add(did)
        res = verify_dataset_directory(ds_dir)
        res["sourceKind"] = source_kind
        if did in lock_map:
            if res["manifestSha256"] != lock_map[did]["manifestSha256"]:
                raise ValueError(
                    f"Lock manifestSha256 mismatch for {did}: "
                    f"local={res['manifestSha256']} vs lock={lock_map[did]['manifestSha256']}"
                )
            res["lockStatus"] = "matched"
        else:
            res["lockStatus"] = "unlocked"
        verified_list.append(res)

    if lock_map:
        expected_ids = set(lock_map.keys()) if filter_ids is None else (filter_ids & set(lock_map.keys()))
        missing = expected_ids - seen
        if missing:
            raise FileNotFoundError(f"Locked dataset(s) missing locally: {sorted(missing)}")

    log(json.dumps({"sources": sources, "verified": verified_list}, indent=2, ensure_ascii=False))


def cmd_status(args: argparse.Namespace) -> None:
    sources, discovered = discover_local_datasets(args.suites_root, args.data_root.resolve())
    local_map = {did: card for did, (_, card, _) in discovered.items()}

    lock_data = load_json_if_exists(args.lock_file.resolve()) or {"datasets": {}}
    lock_map = lock_data.get("datasets", {})

    gdrive_dir = resolve_gdrive_datasets_dir(args.gdrive_root, required=False)
    remote_checksums = (
        load_json_if_exists(gdrive_dir / "checksums.json") if gdrive_dir is not None else None
    )
    remote_map = (remote_checksums or {}).get("datasets", {})

    all_ids = sorted(set(local_map) | set(lock_map) | set(remote_map))
    rows: list[dict[str, Any]] = []
    for did in all_ids:
        l_sha = (local_map.get(did) or {}).get("manifestSha256")
        k_sha = (lock_map.get(did) or {}).get("manifestSha256")
        r_sha = (remote_map.get(did) or {}).get("manifestSha256")
        bundle_path = gdrive_dir / "bundles" / f"{did}.tar.zst" if gdrive_dir else None
        bundle_exists = bool(bundle_path and bundle_path.is_file())
        fp_status = probe_fileprovider_upload(bundle_path) if bundle_path and bundle_exists else None
        cloud_uploaded = None if fp_status is None else fp_status["uploaded"]
        ref_sha = k_sha or l_sha or r_sha
        if r_sha == ref_sha and bundle_exists:
            if cloud_uploaded is False:
                gdrive_state = "paused" if fp_status and fp_status["paused"] else "pending_upload"
            else:
                gdrive_state = "ok"
        elif r_sha:
            gdrive_state = "drift"
        else:
            gdrive_state = "missing"
        in_sync = bool(
            l_sha == ref_sha
            and k_sha == ref_sha
            and gdrive_state == "ok"
        )
        rows.append(
            {
                "datasetId": did,
                "sourceKind": discovered[did][2] if did in discovered else (lock_map.get(did) or {}).get("sourceKind"),
                "local": "ok" if l_sha == ref_sha else ("drift" if l_sha else "missing"),
                "lock": "ok" if k_sha == ref_sha else ("drift" if k_sha else "missing"),
                "gdrive": gdrive_state,
                "cloudUploaded": cloud_uploaded,
                "synced": in_sync,
            }
        )

    log(
        json.dumps(
            {
                "sources": sources,
                "gdriveTarget": redact_drive_label(gdrive_dir) if gdrive_dir else "unavailable",
                "datasets": rows,
            },
            indent=2,
            ensure_ascii=False,
        )
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Speedo dataset backup, restore & verify CLI.")
    sub = parser.add_subparsers(dest="command", required=True)
    default_home = resolve_default_speedo_home()

    for cmd_name in ("status", "backup", "restore", "verify"):
        p = sub.add_parser(cmd_name)
        p.add_argument("--data-root", type=Path, default=default_home)
        p.add_argument(
            "--suites-root",
            type=Path,
            action="append",
            default=None,
            help="Explicit suite root(s) to scan (repeatable; defaults to builtin suites/ + ~/.speedo/app.sqlite suiteSources).",
        )
        p.add_argument("--lock-file", type=Path, default=Path("./scripts/datasets.lock.json"))
        p.add_argument("--datasets", type=str, default=None, help="Optional comma-separated datasetId filter.")
        if cmd_name != "verify":
            p.add_argument("--gdrive-root", type=Path, default=None)
        if cmd_name == "backup":
            p.add_argument("--no-lock", action="store_true", help="Do not update scripts/datasets.lock.json.")
            p.add_argument("--force", action="store_true", help="Re-pack bundles even if SHAs match.")
            p.add_argument(
                "--archive-existing",
                action="store_true",
                help="Archive existing remote JSON manifests/checksums into <My Drive>/speedo/snapshots/<tag>/datasets before updating.",
            )
            p.add_argument("--archive-tag", type=str, default=None, help="Optional snapshot folder tag.")
            p.add_argument(
                "--prune",
                action="store_true",
                help="Remove remote bundles, manifests, and lock entries absent from active local suite sources.",
            )
            p.add_argument(
                "--upload-wait-seconds",
                type=int,
                default=300,
                help="Seconds to wait per bundle for macOS FileProvider cloud upload before writing the next bundle (0 disables waiting).",
            )
            p.add_argument(
                "--no-wait-upload",
                action="store_true",
                help="Skip waiting for macOS FileProvider cloud upload confirmation after writing bundles.",
            )
        if cmd_name == "restore":
            p.add_argument(
                "--target-root",
                type=Path,
                default=default_home / "restored-suites",
                help="Target directory where restored suites are unpacked.",
            )
            p.add_argument("--skip-lock-check", action="store_true", help="Allow restoring without lockfile check.")
            p.add_argument("--force", action="store_true", help="Overwrite existing valid local dataset.")
        if cmd_name == "verify":
            p.add_argument("--no-lock", action="store_true", help="Skip comparing against scripts/datasets.lock.json.")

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
    elif args.command == "verify":
        cmd_verify(args)


if __name__ == "__main__":
    main()
