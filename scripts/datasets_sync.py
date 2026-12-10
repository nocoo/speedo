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

Mirrors local Git-ignored `data/datasets/` into Google Drive (`<My Drive>/speedo/datasets/`)
using deterministic per-dataset `.tar.zst` bundles, human-readable manifests, SHA-256
verification, and POSIX hard-link deduplication in `_audio_pool/`.

Usage:
  uv run scripts/datasets_sync.py status
  uv run scripts/datasets_sync.py backup
  uv run scripts/datasets_sync.py restore
  uv run scripts/datasets_sync.py verify
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import shutil
import sys
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import zstandard as zstd

sys.path.insert(0, str(Path(__file__).resolve().parent))

from seeder.common import log, update_datasets_catalog, verify_dataset_directory

SCHEMA_VERSION = "1.0.0"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def atomic_write_bytes(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
        tmp.write(data)
        tmp_path = Path(tmp.name)
    os.replace(tmp_path, target)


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
            "pass --gdrive-root, set SPEEDO_GDRIVE_ROOT, or use `uv run scripts/seed_dataset.py`."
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

    with tempfile.NamedTemporaryFile(
        dir=target_bundle.parent, prefix=f".{target_bundle.name}.", delete=False
    ) as tmp:
        tmp_path = Path(tmp.name)

    try:
        cctx = zstd.ZstdCompressor(level=6)
        with tmp_path.open("wb") as raw_out:
            with cctx.stream_writer(raw_out, closefd=False) as zstream:
                with tarfile.open(fileobj=zstream, mode="w|") as tf:
                    for meta_name in ("dataset.json", "manifest.jsonl", "slices.json"):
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

        os.replace(tmp_path, target_bundle)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    return sha256_file(target_bundle), target_bundle.stat().st_size


def build_drive_readme(records_by_id: dict[str, dict[str, Any]]) -> str:
    lines = [
        "# Speedo Evaluation Datasets Mirror",
        "",
        "> Automated cold/portable mirror of Speedo local ASR evaluation suites (`16kHz PCM16 Mono WAV` + `manifest.jsonl` + 8-axis `slices.json`).",
        "",
        "## Quick Restore",
        "",
        "```sh",
        "bun run datasets:restore",
        "bun run datasets:verify",
        "bun run speedo -- datasets",
        "```",
        "",
        "## Registered Bundles",
        "",
        "| Dataset ID | Samples | Speech / Non-Speech | Aligned | Duration | Bundle Size | Manifest SHA-256 |",
        "| --- | ---: | :---: | ---: | ---: | ---: | --- |",
    ]
    for did in sorted(records_by_id):
        rec = records_by_id[did]
        dur_min = rec["totalDurationMs"] / 60_000.0
        size_mib = rec["bundleBytes"] / (1024 * 1024)
        lines.append(
            f"| `{did}` | {rec['sampleCount']} | {rec['speechSampleCount']} / {rec['nonSpeechCount']} "
            f"| {rec['mfaWordAlignedSamples']} | {dur_min:.1f} min | {size_mib:.2f} MiB | `{rec['manifestSha256'][:12]}` |"
        )
    lines.append("")
    return "\n".join(lines)


def build_lock_record(card: dict[str, Any], bundle_sha: str, bundle_bytes: int) -> dict[str, Any]:
    return {
        "datasetId": card["datasetId"],
        "name": card["name"],
        "version": card["version"],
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


def cmd_backup(args: argparse.Namespace) -> None:
    datasets_root = args.datasets_root.resolve()
    local_catalog = load_json_if_exists(datasets_root / "catalog.json")
    if not local_catalog or not local_catalog.get("datasets"):
        raise FileNotFoundError(f"No local datasets found in {datasets_root / 'catalog.json'}")

    gdrive_dir = resolve_gdrive_datasets_dir(args.gdrive_root, required=True)
    assert gdrive_dir is not None
    bundles_dir = gdrive_dir / "bundles"
    manifests_dir = gdrive_dir / "manifests"
    bundles_dir.mkdir(parents=True, exist_ok=True)
    manifests_dir.mkdir(parents=True, exist_ok=True)

    filter_ids = parse_csv_set(args.datasets)
    remote_checksums = load_json_if_exists(gdrive_dir / "checksums.json") or {
        "schemaVersion": SCHEMA_VERSION,
        "updatedAt": "",
        "datasets": {},
    }
    remote_map: dict[str, dict[str, Any]] = dict(remote_checksums.get("datasets", {}))

    selected_entries = [
        d for d in local_catalog["datasets"]
        if filter_ids is None or d["datasetId"] in filter_ids
    ]
    if not selected_entries:
        raise ValueError(f"No matching local datasets for filter={sorted(filter_ids or [])}")

    if filter_ids is not None:
        missing = filter_ids - {d["datasetId"] for d in selected_entries}
        if missing:
            raise ValueError(f"Requested dataset(s) missing locally: {sorted(missing)}")

    summary: list[dict[str, Any]] = []
    for entry in selected_entries:
        did = entry["datasetId"]
        ds_dir = datasets_root / entry["relativeDir"]
        verify_dataset_directory(ds_dir)
        card = json.loads((ds_dir / "dataset.json").read_text(encoding="utf-8"))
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
        else:
            log(f"[backup] Packing {did} -> {bundle_path.name}...")
            bundle_sha, bundle_bytes = pack_deterministic_bundle(ds_dir, bundle_path)
            ds_manifest_dir = manifests_dir / did
            for meta_name in ("dataset.json", "manifest.jsonl", "slices.json"):
                atomic_write_bytes(
                    ds_manifest_dir / meta_name, (ds_dir / meta_name).read_bytes()
                )
            action = "packed"

        record = build_lock_record(card, bundle_sha, bundle_bytes)
        remote_map[did] = record
        summary.append(
            {
                "datasetId": did,
                "action": action,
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
        local_ids = {d["datasetId"] for d in local_catalog["datasets"]}
        stale_ids = sorted(set(remote_map.keys()) - local_ids)
        for stale_id in stale_ids:
            remote_map.pop(stale_id, None)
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

    remote_catalog = dict(local_catalog)
    if (gdrive_dir / "catalog.json").is_file():
        old_cat = json.loads((gdrive_dir / "catalog.json").read_text(encoding="utf-8"))
        merged = {
            d["datasetId"]: d
            for d in old_cat.get("datasets", [])
            if d["datasetId"] in sorted_remote
        }
        for d in local_catalog.get("datasets", []):
            if filter_ids is None or d["datasetId"] in filter_ids:
                merged[d["datasetId"]] = d
        remote_catalog = {
            "schemaVersion": local_catalog.get("schemaVersion", SCHEMA_VERSION),
            "updatedAt": now_iso,
            "datasets": [merged[k] for k in sorted(merged)],
        }
    atomic_write_json(gdrive_dir / "catalog.json", remote_catalog)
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
                "gdriveTarget": redact_drive_label(gdrive_dir),
                "lockFile": str(args.lock_file) if lock_written else None,
                "pruned": pruned_ids,
                "datasets": summary,
            },
            indent=2,
            ensure_ascii=False,
        )
    )


def validate_tar_member_path(name: str) -> Path:
    rel = Path(name)
    if rel.is_absolute() or ".." in rel.parts or not rel.parts:
        raise ValueError(f"Unsafe tar member path: {name}")
    if rel.parts[0] not in ("meta", "pool"):
        raise ValueError(f"Unexpected tar member root directory: {name}")
    return rel


def cmd_restore(args: argparse.Namespace) -> None:
    datasets_root = args.datasets_root.resolve()
    datasets_root.mkdir(parents=True, exist_ok=True)
    pool_root = datasets_root / "_audio_pool"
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

        ds_dir = datasets_root / did
        if not args.force and (ds_dir / "dataset.json").is_file():
            try:
                verified = verify_dataset_directory(ds_dir)
                if verified["manifestSha256"] == expected_manifest_sha:
                    card = json.loads((ds_dir / "dataset.json").read_text(encoding="utf-8"))
                    taxonomy = json.loads((ds_dir / "slices.json").read_text(encoding="utf-8"))
                    update_datasets_catalog(datasets_root, ds_dir, card, taxonomy)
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
        update_datasets_catalog(datasets_root, ds_dir, card, taxonomy)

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
                "datasetsRoot": str(datasets_root),
                "gdriveSource": redact_drive_label(gdrive_dir),
                "results": results,
            },
            indent=2,
            ensure_ascii=False,
        )
    )


def cmd_verify(args: argparse.Namespace) -> None:
    datasets_root = args.datasets_root.resolve()
    local_catalog = load_json_if_exists(datasets_root / "catalog.json")
    if not local_catalog or not local_catalog.get("datasets"):
        raise FileNotFoundError(f"No local datasets registered in {datasets_root / 'catalog.json'}")

    lock_data = None if args.no_lock else load_json_if_exists(args.lock_file.resolve())
    lock_map: dict[str, dict[str, Any]] = (lock_data or {}).get("datasets", {})
    filter_ids = parse_csv_set(args.datasets)

    verified_list: list[dict[str, Any]] = []
    seen: set[str] = set()
    for entry in local_catalog["datasets"]:
        did = entry["datasetId"]
        if filter_ids is not None and did not in filter_ids:
            continue
        seen.add(did)
        res = verify_dataset_directory(datasets_root / entry["relativeDir"])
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

    log(json.dumps({"verified": verified_list}, indent=2, ensure_ascii=False))


def cmd_status(args: argparse.Namespace) -> None:
    datasets_root = args.datasets_root.resolve()
    local_cat = load_json_if_exists(datasets_root / "catalog.json") or {"datasets": []}
    local_map = {d["datasetId"]: d for d in local_cat.get("datasets", [])}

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
        bundle_exists = bool(gdrive_dir and (gdrive_dir / "bundles" / f"{did}.tar.zst").is_file())
        ref_sha = k_sha or l_sha or r_sha
        in_sync = bool(l_sha == ref_sha and k_sha == ref_sha and r_sha == ref_sha and bundle_exists)
        rows.append(
            {
                "datasetId": did,
                "local": "ok" if l_sha == ref_sha else ("drift" if l_sha else "missing"),
                "lock": "ok" if k_sha == ref_sha else ("drift" if k_sha else "missing"),
                "gdrive": "ok" if (r_sha == ref_sha and bundle_exists) else ("drift" if r_sha else "missing"),
                "synced": in_sync,
            }
        )

    log(
        json.dumps(
            {
                "datasetsRoot": str(datasets_root),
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

    for cmd_name in ("status", "backup", "restore", "verify"):
        p = sub.add_parser(cmd_name)
        p.add_argument("--datasets-root", type=Path, default=Path("./data/datasets"))
        p.add_argument("--lock-file", type=Path, default=Path("./scripts/datasets.lock.json"))
        p.add_argument("--datasets", type=str, default=None, help="Optional comma-separated datasetId filter.")
        if cmd_name != "verify":
            p.add_argument("--gdrive-root", type=Path, default=None)
        if cmd_name == "backup":
            p.add_argument("--no-lock", action="store_true", help="Do not update scripts/datasets.lock.json.")
            p.add_argument("--force", action="store_true", help="Re-pack bundles even if SHAs match.")
            p.add_argument(
                "--prune",
                action="store_true",
                help="Remove remote bundles, manifests, and lock entries absent from local catalog.json.",
            )
        if cmd_name == "restore":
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
