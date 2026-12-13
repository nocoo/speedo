<p align="center">
  <img src="../assets/brand/icon-rounded.png" width="128" height="128" alt="Speedo" />
</p>
<h1 align="center">Speedo</h1>
<p align="center">Local-first dual-track (Batch & Streaming) evaluation, statistical comparison, and audio diagnostic workbench for cloud and local ASR models.</p>
<p align="center"><a href="../README.md">简体中文</a></p>

## What It Does

`speedo` is a local-first, backend-neutral speech-recognition evaluation and bad-case diagnostic platform built with **Bun, `bun:sqlite` (WAL), React 19, and `@nocoo/basalt`**:

- **Multi-Dataset Taxonomy & Arbitrary-Granularity Runs**: `data/datasets/catalog.json` manages multiple independent datasets over a hard-linked `_audio_pool/`, backed by an 8-axis `slices.json` index for running full suites, tiers, slices, languages, phenomena tags, or individual `sampleIds` under dual-track (`BatchRunner` / `StreamingRunner`) isolation.
- **Immutable Raw Trace & Zero-Cost Rescore**: Runners never compute business scores; they persist microsecond monotonic `Trace` logs (`.batch.json` / `.stream.jsonl`). A pure-TypeScript dual-track (`Normalized` acoustic / `Formatted` written) `ScoringEngine` scores traces offline, enabling full-history **Zero-Cost Rescore** in seconds after normalizer or ground-truth updates.
- **External Acoustic Anchoring & Anti-Gaming Streaming Metrics**: Anchors all streaming latencies to offline forced-alignment word boundaries (`wordAlignments`), jointly measuring `TTFT`, `WFC`, **`Stable Latency` (prefix-locked finalization delay)**, and dual-track Normalized Erasure (`NE`) flicker attribution.
- **Statistical Rigor & Listening Loop**: Computes 2,000-iteration speaker-clustered Paired Bootstrap 95% confidence intervals and pairs red/green token diffs with instant `±1.5s` Web Audio slice playback plus a millisecond stream timeline scrubber.

> Current repository status: **Milestones 1–2 Operational End-to-End**. Local 100-sample benchmark datasets, live dual-engine Azure `MAI-Transcribe-2.5` (Batch) + `MAI-Transcribe-2-Streaming` (WebSocket) evaluations, the 6-workspace `@nocoo/basalt` Web Dashboard, and persisted **Magpie `group/workflow`** AI diagnostic reports are live.

## Features

- **Operational Capabilities (Milestones 1–2)**:
  - **Hierarchical Cases Explorer (Read-Only)**: Browse datasets, tiers, slices, subslices, and languages backed by `data/datasets/catalog.json`, with `HTTP 206 Range` playback and clickable MFA word-boundary chips (dataset mutations stay on disk via CLI/skills).
  - **Model Hub & Multi-Target Playground**: Compare models live against dataset cases, uploaded WAVs, or browser microphone audio (pure-TS 16kHz mono PCM16 downsampling) with every session saved for replay.
  - **Live & Runs Orchestrator**: Launch single runs or sequential multi-run `EvalGroups` over arbitrary `DatasetRunSelectors`, streaming per-sample diffs, `LoopLagProbe` health, and millisecond pure-TS `Zero-Cost Rescore`.
  - **Replay & Compare · Bad Case Studio**: Pareto efficiency scatter charts, 2,000-resample speaker-clustered Paired Bootstrap 95% CIs, clickable `±1.5s` `HTTP 206` token audio slices, millisecond `.stream.jsonl` timeline scrubbing, and 4-bucket Bad Case clustering with persistent audit tags.
  - **Magpie `group/workflow` AI Reports**: Analyze single runs or entire groups against local `http://127.0.0.1:3425/v1`, archiving structured verdicts, sample citations, and Markdown reports in SQLite + JSON for permanent replay.
- **Planned Capabilities (Milestone 3)**:
  - `roso` dual-track meeting audio importer and expanded domain benchmarks.

## Usage

```sh
# 1. Install workspace dependencies and enable local Git hooks
bun install --frozen-lockfile
bun run hooks:install

# 2. Build 100-sample baseline-100-v1.0 & 16-sample smoke-v1.0 locally (skip if already seeded)
uv run scripts/seed_dataset.py --preset baseline-100

# 3. Sync Larky MAI / Magpie settings from roso (or rely on ~/.config/larky/keys/speedo.env) and launch the local Web Dashboard (https://speedo.dev.hexly.ai)
bun run speedo -- sync-roso
bun run dev

# 4. Or invoke Batch / Streaming CLI evaluations and offline rescore directly
bun run speedo -- run --provider azure-mai-2-stream --dataset smoke-v1.0 --mode streaming
bun run speedo -- rescore --all
```

## Development

- All local SQLite databases (`data/app.sqlite` at `0600`, `data/eval.sqlite` in WAL), WAV datasets, execution traces, and `.env` live inside repo-local `data/` and `.env`, strictly excluded by `.gitignore`.
- External open-source inference servers, forced aligners, and model weights are installed outside the repository under `~/workspace/references/`.
- Once Milestone 2 starts the web workbench, access it via the local Caddy HTTPS domain `https://speedo.dev.hexly.ai` (`127.0.0.1:7069`, daemon `127.0.0.1:37069`).

## Tests

Follows the `system1-quality` 12-slot quality model (enforced progressively across Milestones 1–2):

- **Static Checks & Build**: `bun run check` enforces `Biome` (0 warnings) and `tsc --noEmit`; `bun run build` outputs the production Vite bundle.
- **Isolated Test Lanes**: `bun run test:unit` tests core scoring and pure-TS web ViewModels; `bun run test:integration` tests the HTTP/SSE/`HTTP 206` Range server; `bun run test:e2e` runs Desktop Chromium Playwright smoke tests on port `27069` against isolated `mkdtempSync` storage.

## Stack

- **Runtime & Storage**: Bun (`>= 1.4`) · TypeScript (Strict Mode) · `bun:sqlite` (WAL Mode) · Biome
- **Frontend Workbench**: React 19 · Vite · Tailwind CSS v4 · `@nocoo/basalt` (`>= 3.6.3`) · Recharts · Web Audio API
- **Models & Asset Pipeline**: Azure MAI dual engines via Larky Gateway (`api-key`) · Local Whisper HTTP servers · `ffmpeg`

## Documentation

- [01 · Architecture, Layered Contracts & Local Storage](01-architecture.md)
- [02 · Provider Adapters, Dual-Track Harness & Dual-Mode Scoring](02-providers-harness-and-scoring.md)
- [03 · Dataset Pipeline, 12-Slot Quality Gates & Roadmap](03-dataset-pipeline-quality-and-roadmap.md)
- [AI Agent Project Handbook (`AGENTS.md`)](../AGENTS.md)
- [Incident Retrospective (`Retrospective.md`)](../Retrospective.md)

## License

Released under the [MIT License](../LICENSE).
