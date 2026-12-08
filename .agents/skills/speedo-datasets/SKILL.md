---
name: speedo-datasets
description: >-
  Manage Speedo's Git-ignored ASR evaluation datasets across local `data/datasets/`
  and Google Drive (`<My Drive>/speedo/datasets/`). Use when backing up evaluation
  suites to Google Drive, restoring identical datasets onto a fresh workspace or
  machine, verifying SHA-256 and RIFF integrity against `scripts/datasets.lock.json`,
  or auditing dataset sync drift.
---

# Speedo Evaluation Datasets Sync & Recovery

Speedo's audio and dataset manifests live inside Git-ignored `data/datasets/` and are anchored in Git by [scripts/datasets.lock.json](../../../scripts/datasets.lock.json). Cold backups mirror into `<My Drive>/speedo/datasets/` as deterministic per-dataset `.tar.zst` bundles plus readable manifests.

## Layout

- **Local (`data/datasets/`, Git-ignored)**:
  - `catalog.json`: Registered dataset registry.
  - `_audio_pool/<sha[:2]>/<sha>.wav`: Content-addressed `16kHz 16-bit Mono PCM WAV` pool.
  - `<dataset_id>/`: `dataset.json`, `manifest.jsonl`, `slices.json`, and `audio/` hard-linked (`os.link`) to `_audio_pool/`.
- **Google Drive (`<My Drive>/speedo/datasets/`)**:
  - `bundles/<dataset_id>.tar.zst`: Deterministic `meta/` + unique `pool/<sha[:2]>/<sha>.wav` archive.
  - `manifests/<dataset_id>/`: Direct inspectable copies of `dataset.json`, `manifest.jsonl`, and `slices.json`.
  - `checksums.json`, `catalog.json`, `README.md`.
- **Git-tracked integrity lock (`scripts/datasets.lock.json`)**: Records sample counts, `manifestSha256`, `bundleSha256`, and `bundleBytes` without storing audio or transcripts.

## Workflows

### 1. Fast Restore (Fresh Clone / New Machine)

1. Check Google Drive mount visibility and lock drift:
   ```sh
   bun run datasets:status
   ```
2. Restore all locked datasets (or pass `-- --datasets zh-realworld-120-v1.0` for a subset):
   ```sh
   bun run datasets:restore
   ```
   - Extracts `pool/` into `data/datasets/_audio_pool/`, hard-links `data/datasets/<id>/audio/`, restores manifests, rebuilds `catalog.json`, and checks SHA-256 against `scripts/datasets.lock.json`.
   - If the Google Drive mount lives at a non-default path, pass `-- --gdrive-root "/path/to/My Drive"` or set `SPEEDO_GDRIVE_ROOT`.
   - If Google Drive is unreachable on that machine, fall back to re-seeding from upstream open-source sources:
     ```sh
     uv run scripts/seed_dataset.py --preset baseline-100
     uv run scripts/seed_dataset.py --preset all-extended
     ```
3. Verify restored audio headers and registry:
   ```sh
   bun run datasets:verify
   bun run speedo -- datasets
   ```

### 2. Incremental Backup (After Creating or Updating Datasets)

1. Verify local data and mirror unchanged/new suites to Google Drive (already up-to-date bundles are skipped cleanly):
   ```sh
   bun run datasets:backup
   ```
2. Review `git diff scripts/datasets.lock.json` and commit the updated lockfile if hashes changed.

### 3. Integrity & Drift Audit

Run before starting formal benchmark evaluations:
```sh
bun run datasets:status
bun run datasets:verify
```

## Rules

- Never commit `data/` or loose `.wav` / `manifest.jsonl` files into Git; only `scripts/datasets.lock.json` is tracked.
- Never hardcode personal Google account emails or host-specific mount paths in docs, scripts, or `README.md` (override via `SPEEDO_GDRIVE_ROOT` or `--gdrive-root`).
- Always rely on `verify_dataset_directory` + `scripts/datasets.lock.json` checks; only pass `--skip-lock-check` when intentionally restoring an un-locked experimental archive.
