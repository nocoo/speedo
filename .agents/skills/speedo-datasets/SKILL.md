---
name: speedo-datasets
description: "Manage Speedo's built-in suites, configurable external suite repos (e.g. teams-eval-cases), ~/.speedo runtime state, and Google Drive secondary backups."
---

# Speedo Suites, Runtime State & Google Drive Backup

Speedo has **no `./data/` directory** inside the repository. Assets are strictly separated into three layers:

1. **Built-in Public Suites (Git-tracked in Speedo)**: `suites/` (`smoke-v1.0`, `baseline-100-v1.0` — 100% open-source public benchmarks, always loaded automatically).
2. **External / Private Suite Repositories (Configurable Local Paths)**: Independent Git repos or folders (such as `~/workspace/work/teams/teams-eval-cases` for the 10 extended & Teams private suites) mounted dynamically via Web UI (**Suites → Suite Folders** / **Settings → Suite Folders**), CLI (`bun run speedo -- sources add <path>`), or `SPEEDO_SUITE_PATHS`.
3. **Machine-Local Runtime State (`~/.speedo/`)**: `app.sqlite` (`0600`), `eval.sqlite` (WAL), `runs/`, `evaluations/`, and `playground/` (override via `SPEEDO_DATA_DIR` or `SPEEDO_HOME`).

## Asset Ownership & Backup Matrix

| Asset / Path | Source of Truth | Backed Up to Google Drive? | Command / Management |
| --- | --- | :---: | --- |
| `suites/` (`smoke-v1.0`, `baseline-100-v1.0`) | Speedo Git repo | Yes (`<My Drive>/speedo/datasets/`) | Always loaded as `builtin`; verified via `bun run datasets:verify` |
| External suites (e.g. `teams-eval-cases/suites/`) | Private Git repo (per-suite commits) | Yes (`<My Drive>/speedo/datasets/`) | Mount via UI or `bun run speedo -- sources add <path>`; secondary backup via `bun run datasets:backup` |
| `~/.speedo/eval.sqlite`, `runs/`, `evaluations/`, `playground/` | Local `~/.speedo/` | Yes (`<My Drive>/speedo/state/`) | `bun run state:{status,backup,restore}` (WAL-safe SQLite Online Backup API) |
| `~/.speedo/app.sqlite` (`0600`) | Local machine only | **No** | Holds Larky/API keys & `suiteSources`; rebuild via `bun run speedo -- sync-roso` + `sources add` |
| `.env` / `.env.*` | Local machine only | **No** | Copy from [`.env.example`](../../../.env.example); never commit or upload |

## Standardized Suite Collection Contract

Both Speedo's built-in `suites/` and any external suite repo (e.g. `teams-eval-cases`) share the exact same layout:

```text
<repo-or-suite-root>/
├── README.md                     # Human/agent overview, inventory table & verification guide
└── suites/                       # Optional wrapper; Speedo auto-resolves <root>/suites/, <root>/, or single <suite>/
    ├── catalog.json              # Speedo DatasetCatalog v1.0.0
    ├── registry.json             # Collection-level schema & summary metadata
    └── <dataset_id>/
        ├── README.md             # Per-suite summary, slice & language breakdown
        ├── dataset.json          # Authoritative DatasetCard + manifestSha256
        ├── manifest.jsonl        # Line-delimited ManifestSample records (GT + tags + wordAlignments)
        ├── slices.json           # Precomputed 8-axis slice index
        └── audio/<sha[:2]>/<sha>.wav  # Self-contained 16kHz 16-bit Mono PCM WAV
```

Smart path discovery in Speedo accepts any of:
- A repository root containing `suites/` (e.g. `~/workspace/work/teams/teams-eval-cases`)
- A direct suite collection folder containing `catalog.json` or `<dataset_id>/dataset.json`
- A single standalone suite directory containing `dataset.json`

## Google Drive Secondary Backup Layout (`<My Drive>/speedo/`)

- `datasets/bundles/<dataset_id>.tar.zst`: Deterministic `meta/` + `pool/<sha[:2]>/<sha>.wav` archive for **all** active suites (built-in + external).
- `datasets/manifests/<dataset_id>/`: Direct inspectable JSON copies (`dataset.json`, `manifest.jsonl`, `slices.json`, `README.md`).
- `datasets/{catalog.json,registry.json,checksums.json,README.md}`: Remote index & SHA-256 checksums.
- `state/{latest.tar.zst,manifest.json,README.md}`: Latest verified runtime state snapshot (`eval.sqlite`, `runs/`, `evaluations/`, `playground/`).
- `snapshots/<tag>/{datasets,state}/`: Archived previous snapshots preserved before major refreshes (`--archive-existing`).
- Git-tracked integrity lock: [scripts/datasets.lock.json](../../../scripts/datasets.lock.json) anchors `manifestSha256`, `bundleSha256`, and `bundleBytes` across all backed-up suites.

## Workflows

### 1. Mount or Manage External Suite Repos

- **Web UI**: Open **Suites → Suite Folders** (or **Settings → Suite Folders**), click **Choose Folder** (native macOS Finder) or **Browse** (built-in folder browser), and click **Load Folder**.
- **CLI**:
  ```sh
  bun run speedo -- sources add /path/to/teams-eval-cases --label "Teams Eval Cases"
  bun run speedo -- sources --json
  bun run speedo -- datasets
  bun run speedo -- sources disable <sourceId>
  bun run speedo -- sources remove <sourceId>
  ```

### 2. New Machine Setup / Full Recovery

1. Built-in `smoke-v1.0` and `baseline-100-v1.0` are already present in `suites/`.
2. Clone private suites repo and mount it:
   ```sh
   git clone https://github.com/nocoli_microsoft/teams-eval-cases.git ~/workspace/work/teams/teams-eval-cases
   bun run speedo -- sources add ~/workspace/work/teams/teams-eval-cases --label "Teams Eval Cases"
   ```
   *(Fallback if private Git is unavailable: restore from Google Drive secondary backup via `bun run datasets:restore -- --target-root ~/workspace/eval-suites` and mount that folder.)*
3. Restore evaluation history into `~/.speedo/`:
   ```sh
   bun run state:restore
   ```
4. Rebuild machine-local provider config (`~/.speedo/app.sqlite`):
   ```sh
   bun run speedo -- sync-roso
   ```
5. Verify integrity across all active suite roots:
   ```sh
   bun run datasets:status
   bun run datasets:verify
   bun run state:status
   ```

### 3. Add a New Suite to `teams-eval-cases` & Sync Secondary Backup

1. Build or align the suite under `teams-eval-cases/suites/<dataset_id>/` (canonical 16kHz PCM16 Mono WAV + `dataset.json` + `manifest.jsonl` + `slices.json` + `README.md`), update `suites/catalog.json`, `suites/registry.json`, and root `README.md`.
2. Commit each suite as its own atomic commit in `teams-eval-cases` (`feat(suites): add <dataset_id>`) so every push stays well below GitHub's 2 GiB single-push ceiling.
3. Run secondary backup to Google Drive (covers both built-in `suites/` and all enabled external suite roots in `~/.speedo/app.sqlite`):
   ```sh
   bun run datasets:backup
   bun run state:backup
   ```
   Pass `-- --archive-existing --archive-tag YYYY-MM-DD` before large refreshes to preserve the prior Drive snapshot under `snapshots/<tag>/`, and `-- --prune` when retiring a suite.
4. Review and commit [scripts/datasets.lock.json](../../../scripts/datasets.lock.json) in Speedo if SHAs changed.

## Rules

- Never recreate `./data/` inside the Speedo repository; runtime state belongs in `~/.speedo/` (or `SPEEDO_DATA_DIR` / `SPEEDO_HOME` for tests).
- Never check private/Teams suites or SQLite/trace files into the Speedo repo; only `suites/smoke-v1.0` and `suites/baseline-100-v1.0` belong in Speedo Git.
- Never upload `~/.speedo/app.sqlite` or `.env` to Google Drive.
- Never hardcode personal Google Drive account emails or host-specific mount paths in scripts or docs (use `SPEEDO_GDRIVE_ROOT` or `--gdrive-root`).
- Always verify `manifestSha256` and WAV integrity (`bun run datasets:verify`) after modifying or aligning any suite.
