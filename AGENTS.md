# Speedo

Local-first dual-track (Batch & Streaming) ASR evaluation and audio diagnostic workbench on Bun, `bun:sqlite` (WAL), React 19, Vite, and `@nocoo/basalt`.
Docs: [README](README.md) · [Architecture](docs/01-architecture.md) · [Providers & Scoring](docs/02-providers-harness-and-scoring.md) · [Datasets & Roadmap](docs/03-dataset-pipeline-quality-and-roadmap.md) · [Retrospective](Retrospective.md)

## Commands & Pitfalls

- Dev: `bun run dev` starts daemon (`127.0.0.1:37069`) + Vite UI (`127.0.0.1:7069` -> `https://speedo.dev.hexly.ai`); MAI Transcribe routes exclusively through Larky Gateway (`LARKY_MAI_BASE_URL` / `LARKY_API_KEY`, falling back to `~/.config/larky/keys/speedo.env` outside tests).
- CLI: `bun run speedo -- <datasets|sync-roso|run|rescore --all>` (`sync-roso` imports Larky MAI gateway config from `~/.roso/app.sqlite` into `data/app.sqlite`).
- Seeding: `uv run scripts/seed_dataset.py --preset <baseline-100|all-extended>`; seed env names live in `.env.example`.
- Tests: `bun run test:e2e` runs Chromium on `127.0.0.1:27069` against prebuilt `packages/web/dist` (`bun run build` first; `SPEEDO_MOCK_PROVIDERS=1`).
- Hooks: `bun run hooks:install` points `core.hooksPath` to `.githooks/` (`pre-push` runs L4 on port `27169`).

## Invariants

- Decouple capture from scoring: runners emit monotonic `performance.now()` traces under `data/runs/<id>/traces/`; `ScoringEngine` rescores in pure TS.
- Declare `ProviderCapabilities` honestly: local Whisper (`mlx-whisper`/`faster-whisper`/`whisper.cpp`) sets `supportsStreaming: false`; never fake streaming.
- Anchor streaming latencies (`TTFT`/`WFC`/`Stable`/`Endpoint`) to forced-alignment ground truth; parse WAV via RIFF chunks, never fixed 44B offsets.
- Keep SQLite DBs (`data/app.sqlite` `0600`, `data/eval.sqlite` WAL), datasets, traces, and `.env` Git-ignored; never commit audio, traces, or GUIDs.
- Preserve multi-dataset coexistence (`data/datasets/catalog.json`, hard-linked `_audio_pool/`) and arbitrary-granularity `DatasetRunSelector` execution.
- Route local ASR runtimes through Kiwy (`http://127.0.0.1:37070/v1`) and keep the offline forced aligner under `~/workspace/references/forced-aligner`; offline seeding uses `uv`, while evaluation stays pure TS.
- Enforce MVVM in `packages/web` (`@nocoo/basalt`): read-only Cases Explorer, zero-DOM `*.state.ts` ViewModels, and Views without raw controls or `fetch`.
- Keep all user-visible UI strings in `packages/web/src/i18n/messages/` (co-located `en` + `zh` per domain); when adding, renaming, or removing UI features, update both locales and pass `i18n.state.test.ts` (key parity, `{param}` match, and unused-key check).
- Isolate tests from `./data/` and dev ports (`7069`/`37069`): unit/L3 use `mkdtempSync` + port `0`; L4 uses `127.0.0.1:27069` (`SPEEDO_MOCK_PROVIDERS=1`).

## Quality Exceptions

Follows `system1-quality` ([quality-slots.yml](.github/workflows/quality-slots.yml); pure local workbench, no remote CD).

- `L1 Unit`: enforces `90/85` per-file coverage thresholds across core and web ViewModels.
- `L2 Runtime`: `N/A` (pure-Bun local workbench); live MAI/Whisper/Magpie runs are `manual`.

## Skills

- `speedo-datasets` ([SKILL.md](.agents/skills/speedo-datasets/SKILL.md)): backup, restore, and verify Git-ignored datasets and eval state on Google Drive.
- `speedo-asr-runtimes` ([SKILL.md](.agents/skills/speedo-asr-runtimes/SKILL.md)): manage local ASR runtimes via Kiwy (`http://127.0.0.1:37070/v1`) and onboard new local ASR models.

## Resources & Isolation

| Lane | Endpoint / State | Boundary |
| --- | --- | --- |
| Dev | `https://speedo.dev.hexly.ai` (`:7069`), daemon `:37069`, `./data/` | Daily evaluation DBs, datasets, and traces (Git-ignored) |
| Local ASR / Refs | Kiwy (`127.0.0.1:37070/v1`, `kiwy.dev.hexly.ai`), `~/workspace/references/forced-aligner` | Unified local ASR gateway and offline aligner |
| Tests | Unit/L3: port `0` + `mkdtempSync`; L4: `127.0.0.1:27069` | Synthetic WAV fixtures & deterministic mock adapter only |
