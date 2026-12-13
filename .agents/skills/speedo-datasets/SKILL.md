---
name: speedo-datasets
description: "Manage, backup, restore, and verify Speedo's Git-ignored datasets and eval runtime state against Google Drive."
---

# Speedo Git-Ignored Data & Google Drive Sync

All runtime data under `data/` and local secrets live outside Git. This skill defines the ownership, backup boundary, and recovery workflow for every Git-ignored asset in Speedo.

## Git-Ignored Asset Matrix

| Local Path (Git-ignored) | Backed Up to Google Drive? | Command / Sync Tool | Notes |
| --- | :---: | --- | --- |
| `data/datasets/` | Yes (`<My Drive>/speedo/datasets/`) | `bun run datasets:{status,backup,restore,verify}` | Per-dataset `.tar.zst` + `_audio_pool/` hard-links; integrity anchored in [datasets.lock.json](../../../scripts/datasets.lock.json). |
| `data/eval.sqlite`, `data/runs/`, `data/evaluations/`, `data/playground/` | Yes (`<My Drive>/speedo/state/`) | `bun run state:{status,backup,restore}` | Single verified `latest.tar.zst`; uses SQLite Online Backup API for WAL-safe `eval.sqlite` snapshots. |
| `data/app.sqlite` (`0600`) | **No** | `bun run speedo -- sync-roso` | Contains local Larky MAI gateway settings; rebuild per machine, never upload to Drive. |
| `.env` / `.env.*` | **No** | Copy from [`.env.example`](../../../.env.example) | Local seeding tokens and overrides; never commit or upload to Drive. |
| `node_modules/`, `dist/`, `coverage/`, `playwright-report/`, `test-results/`, `.tmp/` | **No** | `bun install` / `bun run build` | Ephemeral build and test caches; regenerate locally. |

## Storage Layout

- **Local (`data/datasets/`)**:
  - `catalog.json`: Registered dataset registry.
  - `_audio_pool/<sha[:2]>/<sha>.wav`: Content-addressed `16kHz 16-bit Mono PCM WAV` pool.
  - `<dataset_id>/`: `dataset.json`, `manifest.jsonl`, `slices.json`, and `audio/` hard-linked (`os.link`) to `_audio_pool/`.
- **Google Drive (`<My Drive>/speedo/`)**:
  - `datasets/bundles/<dataset_id>.tar.zst`: Deterministic `meta/` + unique `pool/<sha[:2]>/<sha>.wav` archive.
  - `datasets/manifests/<dataset_id>/`: Direct inspectable copies of `dataset.json`, `manifest.jsonl`, and `slices.json`.
  - `datasets/{checksums.json,catalog.json,README.md}`: Remote registry and SHA-256 index.
  - `state/{latest.tar.zst,manifest.json,README.md}`: Latest eval runtime state snapshot (`eval.sqlite`, `runs/`, `evaluations/`, `playground/`).
- **Git-tracked integrity lock**: [scripts/datasets.lock.json](../../../scripts/datasets.lock.json) records dataset sample counts, `manifestSha256`, `bundleSha256`, and `bundleBytes` without storing audio or transcripts.

## Workflows

### 1. Fresh Clone / New Machine Restore

1. Check Google Drive visibility and drift:
   ```sh
   bun run datasets:status
   bun run state:status
   ```
2. Restore all locked datasets (or `-- --datasets <id1,id2>` for a subset):
   ```sh
   bun run datasets:restore
   ```
   - Extracts `pool/` into `data/datasets/_audio_pool/`, hard-links `data/datasets/<id>/audio/`, restores manifests, rebuilds `catalog.json`, and verifies SHA-256 against `scripts/datasets.lock.json`.
   - Override non-default Drive mount via `-- --gdrive-root "/path/to/My Drive"` or `SPEEDO_GDRIVE_ROOT`.
   - If Google Drive is unreachable, re-seed open-source suites:
     ```sh
     uv run scripts/seed_dataset.py --preset baseline-100
     uv run scripts/seed_dataset.py --preset all-extended
     ```
3. Restore evaluation history (`eval.sqlite`, `runs/`, `evaluations/`, `playground/`):
   ```sh
   bun run state:restore
   ```
   - Refuses to overwrite existing local state unless `-- --force` is passed.
4. Rebuild local provider settings (`data/app.sqlite`):
   ```sh
   bun run speedo -- sync-roso
   ```
5. Verify restored audio headers and registry:
   ```sh
   bun run datasets:verify
   bun run speedo -- datasets
   ```

### 2. Incremental Backup & Rename/Delete Cleanup

1. Backup new or updated datasets (already up-to-date bundles are skipped):
   ```sh
   bun run datasets:backup
   ```
   - After renaming or removing local datasets, pass `-- --prune` so stale remote bundles, manifests, and `scripts/datasets.lock.json` entries are removed cleanly:
     ```sh
     bun run datasets:backup -- --prune
     ```
2. Snapshot eval runtime state (`eval.sqlite`, `runs/`, `evaluations/`, `playground/`):
   ```sh
   bun run state:backup
   ```
3. Review `git diff scripts/datasets.lock.json` and commit the updated lockfile if hashes or dataset IDs changed.

### 3. Integrity & Drift Audit

Run before formal benchmark evaluations or after modifying local datasets:
```sh
bun run datasets:status
bun run datasets:verify
bun run state:status
```

## Rules

- Never commit `data/`, `.env`, or loose `.wav` / `manifest.jsonl` files into Git; only `scripts/datasets.lock.json` is tracked.
- Never upload `data/app.sqlite` or `.env` to Google Drive; rebuild machine-local settings via `sync-roso` or `.env.example`.
- Never hardcode personal Google account emails or host-specific mount paths in docs, scripts, or `README.md` (use `SPEEDO_GDRIVE_ROOT` or `--gdrive-root`).
- Keep `scripts/datasets.lock.json` and Google Drive aligned with local `data/datasets/catalog.json`; fix any naming drift immediately with `bun run datasets:backup -- --prune`.
- Only pass `--skip-lock-check` on `datasets:restore` when intentionally restoring an unlocked experimental archive.
