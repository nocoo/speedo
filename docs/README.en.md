<h1 align="center">Speedo</h1>
<p align="center">Local-first dual-track (Batch & Streaming) evaluation, statistical comparison, and audio diagnostic workbench for cloud and local ASR models.</p>
<p align="center"><a href="../README.md">简体中文</a></p>

## What It Does

`speedo` is a local-first, backend-neutral speech-recognition evaluation and bad-case diagnostic platform built with **Bun, `bun:sqlite` (WAL), React 19, and `@nocoo/basalt`**:

- **Multi-Dataset Taxonomy & Arbitrary-Granularity Runs**: `data/datasets/catalog.json` manages multiple independent datasets over a hard-linked `_audio_pool/`, backed by an 8-axis `slices.json` index for running full suites, tiers, slices, languages, phenomena tags, or individual `sampleIds` under dual-track (`BatchRunner` / `StreamingRunner`) isolation.
- **Immutable Raw Trace & Zero-Cost Rescore**: Runners never compute business scores; they persist microsecond monotonic `Trace` logs (`.batch.json` / `.stream.jsonl`). A pure-TypeScript dual-track (`Normalized` acoustic / `Formatted` written) `ScoringEngine` scores traces offline, enabling full-history **Zero-Cost Rescore** in seconds after normalizer or ground-truth updates.
- **External Acoustic Anchoring & Anti-Gaming Streaming Metrics**: Anchors all streaming latencies to offline forced-alignment word boundaries (`wordAlignments`), jointly measuring `TTFT`, `WFC`, **`Stable Latency` (prefix-locked finalization delay)**, and dual-track Normalized Erasure (`NE`) flicker attribution.
- **Statistical Rigor & Listening Loop**: Computes 2,000-iteration speaker-clustered Paired Bootstrap 95% confidence intervals and pairs red/green token diffs with instant `±1.5s` Web Audio slice playback plus a millisecond stream timeline scrubber.

> Current repository status: **Architecture Design Baseline**. System specifications, contracts, full SQLite schemas, metric definitions, and the three-milestone roadmap are finalized in `docs/01`–`03` ahead of Milestone 1 implementation.

## Features

- **Planned Milestones (detailed in numbered docs `01`–`03`)**:
  - **Milestone 1 (Core Engine, Reference Adapters & CLI)**: Bun monorepo scaffold, Git-ignored repo-local `data/` dual-SQLite storage, standard RIFF WAV parser, pure-TS dual-track normalizer and pooled `MER` scorer, streaming latency & Bootstrap analyzers, zero-secret Azure AI Foundry (`MAI-Transcribe-2.5` + `MAI-Transcribe-2-Streaming`) and local Whisper (`mlx-whisper` / `faster-whisper` / `whisper.cpp`, explicitly non-streaming) adapters, and `tier0_smoke` dataset CLI.
  - **Milestone 2 (Web Diagnostic Workbench & Quality Gates)**: MVVM workbench on `@nocoo/basalt` across five core views (Leaderboard & Pareto, Head-to-Head Compare, Audio Diff Inspector & Stream Timeline Scrubber, Runs & Rescore Manager, Providers & Settings) plus `system1-quality` 12-slot gates.
  - **Milestone 3 (Offline Forced Alignment & Golden Benchmark)**: Integration with `~/workspace/references/` local forced-alignment tooling and `roso` meeting audio import to seal a 250+ sample `tier1_golden` benchmark via blind-listening truth cleanup.

## Usage

The PEP 723 multi-dataset seeder is active today; once Milestone 1 lands, run arbitrary-granularity evaluations and offline rescoring with Bun:

```sh
# 1. Stream, normalize, index, and verify baseline-100-v1.0 (100 samples) + smoke-v1.0 (16 samples)
uv run scripts/seed_dataset.py --preset baseline-100

# 2. Milestone 1+: install workspace and run evaluations at any granularity (dataset / tier / slice / sampleIds)
bun install --frozen-lockfile
bun run speedo -- run --provider azure-mai-2.5-batch --dataset baseline-100-v1.0 --slice zhen_codeswitch --mode batch
bun run speedo -- rescore --all
```

## Development

- All local SQLite databases (`data/app.sqlite`, `data/eval.sqlite`), WAV datasets, execution traces, and `.env` live inside the repository under `data/` and `.env`, strictly excluded by `.gitignore`.
- External open-source inference servers, forced aligners, and model weights are installed outside the repository under `~/workspace/references/`.
- Once Milestone 2 starts the web workbench, access it via the local Caddy HTTPS domain `https://speedo.dev.hexly.ai` (`127.0.0.1:7068`, daemon `127.0.0.1:37068`).

## Tests

Follows the `system1-quality` 12-slot quality model (enforced progressively across Milestones 1–2):

- **Static Checks**: `git diff --check` during the documentation baseline; `Biome` (0 warnings) and `tsc --noEmit` once TypeScript packages land.
- **Isolated Test Lanes**: `L1 Unit` covers pure-TS scoring and ViewModel state machines (`v8` `>= 90% lines / 85% branches`, zero DOM dependency); `L3 Integration` verifies full dual-track trace persistence and Rescore on `mkdtempSync` temp dirs and port `0`; `L4 E2E` runs a single Desktop Chromium smoke suite on isolated port `27068`.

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
