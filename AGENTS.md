# Speedo

Local-first dual-track (Batch & Streaming) ASR evaluation and audio diagnostic workbench built on Bun, `bun:sqlite` (WAL), React 19, Vite, and `@nocoo/basalt`.
Docs: [README.md](README.md) · [Architecture](docs/01-architecture.md) · [Providers, Harness & Scoring](docs/02-providers-harness-and-scoring.md) · [Dataset, Quality & Roadmap](docs/03-dataset-pipeline-quality-and-roadmap.md) · [Retrospective](Retrospective.md)

## Commands

Repository is currently at the finalized architecture design stage; Milestone 1 scaffolds the Bun workspace (`>= 1.4`) with the commands below:

```sh
git diff --check                 # whitespace and conflict marker hygiene (active now)
uv run scripts/seed_dataset.py --preset baseline-100 # build baseline-100-v1.0 & smoke-v1.0 (active now)
bun install --frozen-lockfile    # M1+: lockfile-deterministic workspace install
bun run hooks:install            # M1+: point core.hooksPath to .githooks/
bun run dev                      # M2+: https://speedo.dev.hexly.ai -> 127.0.0.1:7068 (daemon 37068)
bun run speedo -- --help         # M1+: CLI runner, arbitrary-granularity selector, and rescore
bun run check                    # M1+: S2 Biome (0 warnings) + S1 tsc --noEmit
bun run test:unit                # M1+: L1 unit tests + v8 coverage (>= 90% lines, 85% branches)
bun run test:integration         # M1+: L3 isolated daemon HTTP/SSE/Range + SQLite rescore
bun run build                    # M2+: B1 production web & CLI bundle
bun run test:e2e                 # M2+: L4 Desktop Chromium smoke on 127.0.0.1:27068
```

## Invariants

- Keep capture and scoring decoupled: runners emit immutable monotonic `performance.now()` traces under `data/runs/<id>/traces/`; `ScoringEngine` rescores offline in pure TypeScript (zero Python dependency).
- Declare `ProviderCapabilities` honestly: local Whisper (`mlx-whisper` / `faster-whisper` / `whisper.cpp`) sets `supportsBatch: true, supportsStreaming: false`; never fake streaming via external sliding windows.
- Anchor streaming latencies (`TTFT`, `WFC`, `Stable Latency`, `Endpoint`) to external forced-alignment ground truth (`wordAlignments`, `speechOnsetMs`, `speechOffsetMs`) and parse WAV via RIFF chunks (not fixed 44B).
- Store all SQLite DBs (`data/app.sqlite` at `0600`, `data/eval.sqlite` in WAL), datasets, traces, and `.env` inside repo-local Git-ignored `data/` and `.env`; never commit audio, traces, tenant GUIDs, or secrets.
- Support multi-dataset coexistence (`data/datasets/catalog.json`, hard-linked `_audio_pool/`) and arbitrary-granularity runs (`DatasetRunSelector`: dataset, tier, slice, language, tag, or `sampleIds`).
- Install external inference servers, forced aligners, and model weights under `~/workspace/references/`; offline seeding uses PEP 723 `uv run scripts/seed_dataset.py` while evaluation stays pure TS.
- Enforce MVVM in `packages/web` with `@nocoo/basalt` (`>= 3.6.3`): pure TS `*.state.ts` ViewModels (no DOM in `L1`), token-driven `.tsx` Views (no raw HTML controls, text `>= 11px`, no direct `fetch`/`EventSource`).
- Isolate automated tests from `./data/` and daily ports (`7068`/`37068`): unit/integration suites use `mkdtempSync` and port `0`; Playwright uses `127.0.0.1:27068` (`SPEEDO_MOCK_PROVIDERS=1`).

## Quality & Local Gates

Follows `system1-quality`; CI slot definitions will live in `.github/workflows/quality-slots.yml` (`quality / Z1: Gate` required on `main`, pure local workbench with no remote CD). Status vocabulary: `enforced`, `planned`, `manual`, `N/A`.

- **Current status**: `L2 Runtime` is `N/A` (local Bun); `S1`–`S3`, `G1`–`G2`, `L1`, `L3`, `P1`, `Z1` are `planned` (M1); `B1` and `L4` are `planned` (M2); live Azure MAI and local Whisper runs are `manual`.
- **Local hooks**: Milestone 1 installs `.githooks/` via `bun run hooks:install` (`pre-commit` runs `S2/S1/G1/L1` on staged index; `pre-push` runs `G2/B1/L3/L4/P1` on pushed OIDs).

## Resources & Isolation

| Lane | Endpoint / State | Boundary |
| --- | --- | --- |
| Dev | `https://speedo.dev.hexly.ai` -> `127.0.0.1:7068`, daemon `127.0.0.1:37068`, `./data/` | Daily evaluation DBs, datasets, and traces (Git-ignored) |
| External Refs | `~/workspace/references/` (`whisper-local`, `forced-aligner`) | Local inference servers, weights, and offline aligner |
| Tests | Unit/L3: port `0` + `mkdtempSync`; L4 Playwright: `127.0.0.1:27068` (`SPEEDO_MOCK_PROVIDERS=1`) | Synthetic WAV fixtures & deterministic mock adapter only |

## Retrospective

Record incident narratives in [Retrospective.md](Retrospective.md); promote recurring project constraints to `Invariants` above and enforceable safeguards to tests/hooks.
