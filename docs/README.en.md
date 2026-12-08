<h1 align="center">Speedo</h1>
<p align="center">Local-first dual-track (Batch & Streaming) evaluation, statistical comparison, and audio diagnostic workbench for cloud and local ASR models.</p>
<p align="center"><a href="../README.md">简体中文</a></p>

## What It Does

`speedo` is a local-first, backend-neutral speech-recognition evaluation and bad-case diagnostic platform built with **Bun, `bun:sqlite` (WAL), React 19, and `@nocoo/basalt`**:

- **Multi-Dataset Taxonomy & Arbitrary-Granularity Runs**: `data/datasets/catalog.json` manages multiple independent datasets over a hard-linked `_audio_pool/`, backed by an 8-axis `slices.json` index for running full suites, tiers, slices, languages, phenomena tags, or individual `sampleIds` under dual-track (`BatchRunner` / `StreamingRunner`) isolation.
- **Immutable Raw Trace & Zero-Cost Rescore**: Runners never compute business scores; they persist microsecond monotonic `Trace` logs (`.batch.json` / `.stream.jsonl`). A pure-TypeScript dual-track (`Normalized` acoustic / `Formatted` written) `ScoringEngine` scores traces offline, enabling full-history **Zero-Cost Rescore** in seconds after normalizer or ground-truth updates.
- **External Acoustic Anchoring & Anti-Gaming Streaming Metrics**: Anchors all streaming latencies to offline forced-alignment word boundaries (`wordAlignments`), jointly measuring `TTFT`, `WFC`, **`Stable Latency` (prefix-locked finalization delay)**, and dual-track Normalized Erasure (`NE`) flicker attribution.
- **Statistical Rigor & Listening Loop**: Computes 2,000-iteration speaker-clustered Paired Bootstrap 95% confidence intervals and pairs red/green token diffs with instant `±1.5s` Web Audio slice playback plus a millisecond stream timeline scrubber.

> Current repository status: **Milestone 1 MVP & Live Azure `MAI-Transcribe-2.5` Evaluation Operational**. Local multi-dataset management (`baseline-100-v1.0` & `smoke-v1.0`), arbitrary-granularity selection, dual `bun:sqlite` stores, pure-TS dual-track scoring, and `~8ms` offline rescoring are verified; Milestone 2 Web UI follows `docs/01`–`03`.

## Features

- **Operational Capabilities (Milestone 1 MVP)**:
  - Multi-dataset catalog (`data/datasets/catalog.json` + hard-linked `_audio_pool/`) and 8-axis `DatasetRunSelector` (full dataset, tier, slice, subslice, language, phenomena, or `sampleIds`).
  - Dual-track isolated harness (`BatchRunner` concurrency pool + `StreamingRunner` monotonic absolute-clock pacer & `2ms LoopLagProbe`), RIFF chunk WAV parser, and immutable trace persistence.
  - 100% pure-TS dual-track normalizer (`norm-ts-v1.0.0`), left-greedy suffix-DP pooled `MER` aligner, streaming anti-gaming metrics (`TTFT` / `WFC` / `Stable Latency` / dual-track `NE`), 2,000-iteration speaker-clustered Paired Bootstrap, and millisecond `Zero-Cost Rescore`.
  - Zero-secret Entra ID (`az` CLI, with `sync-roso` one-command import from `~/.roso/app.sqlite`) Azure AI Foundry `MAI-Transcribe-2.5` adapter and `speedo` CLI.
- **Planned Capabilities (Milestones 2–3)**:
  - MVVM Web workbench on `@nocoo/basalt` (`±1.5s` Web Audio diff playback & stream timeline scrubber), local Whisper / streaming `MAI-2-Streaming` adapters, and `roso` meeting audio importer.

## Usage

```sh
# 1. Install workspace dependencies and enable local Git hooks
bun install --frozen-lockfile
bun run hooks:install

# 2. Build 100-sample baseline-100-v1.0 & 16-sample smoke-v1.0 locally (skip if already seeded)
uv run scripts/seed_dataset.py --preset baseline-100

# 3. Sync Azure MAI (az zero-secret) settings from roso, run live evaluation, and rescore offline
bun run speedo -- sync-roso
bun run speedo -- run --provider azure-mai-2.5 --dataset smoke-v1.0 --mode batch --concurrency 3
bun run speedo -- rescore --all
```

## Development

- All local SQLite databases (`data/app.sqlite` at `0600`, `data/eval.sqlite` in WAL), WAV datasets, execution traces, and `.env` live inside repo-local `data/` and `.env`, strictly excluded by `.gitignore`.
- External open-source inference servers, forced aligners, and model weights are installed outside the repository under `~/workspace/references/`.
- Once Milestone 2 starts the web workbench, access it via the local Caddy HTTPS domain `https://speedo.dev.hexly.ai` (`127.0.0.1:7069`, daemon `127.0.0.1:37069`).

## Tests

Follows the `system1-quality` 12-slot quality model (enforced progressively across Milestones 1–2):

- **Static Checks**: `bun run check` enforces `Biome` (0 warnings) and `tsc --noEmit` (gated by `.githooks/pre-commit`).
- **Isolated Test Lanes**: `bun run test:unit` covers RIFF parsing, pure-TS dual-track normalization, MER alignment, streaming latency, Bootstrap, and granular selectors; `bun run test:integration` verifies dual-track trace persistence and `audit_tag`-preserving `Zero-Cost Rescore` inside `mkdtempSync` temp directories.

## Stack

- **Runtime & Storage**: Bun (`>= 1.4`) · TypeScript (Strict Mode) · `bun:sqlite` (WAL Mode) · Biome
- **Frontend Workbench**: React 19 · Vite · Tailwind CSS v4 · `@nocoo/basalt` (`>= 3.6.3`) · Recharts · Web Audio API
- **Models & Asset Pipeline**: Azure AI Foundry (`@azure/identity` Entra ID zero-secret MAI dual engines) · Local Whisper HTTP servers · `ffmpeg`

## Documentation

- [01 · Architecture, Layered Contracts & Local Storage](01-architecture.md)
- [02 · Provider Adapters, Dual-Track Harness & Dual-Mode Scoring](02-providers-harness-and-scoring.md)
- [03 · Dataset Pipeline, 12-Slot Quality Gates & Roadmap](03-dataset-pipeline-quality-and-roadmap.md)
- [AI Agent Project Handbook (`AGENTS.md`)](../AGENTS.md)
- [Incident Retrospective (`Retrospective.md`)](../Retrospective.md)

## License

Released under the [MIT License](../LICENSE).
