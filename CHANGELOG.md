# Changelog

All notable changes to Speedo are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [v0.3.0] - 2026-12-24

### Added

- **STT Model Profile Taxonomy & Multi-Facet Filtering**: Promoted speaker diarization (`supportsDiarization` + `DiarizationSpec`) and structured capability/runtime/governance metadata across all 13 providers, replaced single-select capability filters with orthogonal Location × Track × Multi-Select Features × Language × Status facets, fitted the 1280px comparison table with zero horizontal overflow, and upgraded Model Detail `Specs` into 4 structured cards with mutual-exclusion warnings (`2edd6b2`, `a28e5f8`, `2d7cde7`).
- **Leaderboard Focus Lenses & Dimension Matrix**: Added per-dimension focus lenses (`Overall`, `English`, `Chinese`, `Japanese`, `Meetings`, `Hallucination Redline`) with false-emission-first redline ranking, clickable dimension matrix headers, capped Error Anatomy axes, and `Run Explorer` layout refinements (`5386cc2`).
- **Zero-Copy `sourceRef` Suites & Suite Directory Filters**: Added composable `sourceRef` manifests and suite descriptions (`b985a36`), plus category/language/size/status filters and sortable columns in Suites (`6cd63e2`).
- **Alibaba Fun-ASR Realtime & MAI `transcribeStyle`**: Onboarded DashScope `fun-asr-realtime` (`df5ba70`), added `transcribeStyle` (`clean` / `verbatim`) support for MAI-Transcribe (`0f3fad7`), and refreshed evaluation tooling (`c380175`, `8427bef`).
- **Deterministic Synthetic Suite Compiler & Production Start**: Added synthetic TTS-to-ASR suite compiler and `speedo-synth-cases` skill (`4941032`, `4883fee`), and `bun run start` low-memory production entrypoint (`73ba63f`).

### Fixed

- **Fun-ASR Long-Clip Drain & UI Contrast**: Fixed idle drain timeout and DashScope diacritic hotwords (`e1d510d`), expanded Models catalog page size to 18 (`53ceb39`), and aligned badge label contrast with Basalt tokens (`18e24ba`).

## [v0.2.3] - 2026-12-20

### Changed

- Upgrade `@nocoo/basalt` to `3.7.0` and adopt structured `SidebarItem` controls in `AppFrame`.

## [v0.2.2] - 2026-12-19

### Changed

- **Bun 1.5.0 Tooling Migration**: Migrated formatting, linting, and typechecking from Biome and `tsc` to native Bun 1.5.0 (`bun fmt`, `bun lint`, `bun check`), removed `biome.json`, `@biomejs/biome`, and `typescript` devDependencies, updated `bunfig.toml`, `.githooks/pre-commit`, and `tsconfig.json`, and updated `AGENTS.md` (`d472cfd`).
- **CI Actions Upgrade**: Bumped `nocoo/base-ci` pinned actions to `v2026.28` (`75d55d94f2e5`) with `BUN_VERSION: "1.5.0"`, adopting `bun-check`, `bun-lint-fmt`, and `bun-test` (`lcov_gate.ts`, aggregate `>=90%` lines and functions) in `quality-slots.yml` (`d472cfd`).

## [v0.2.1] - 2026-12-19

### Changed

- **CI Security Maintenance**: Bumped pinned `nocoo/base-ci` actions to `v2026.27` (`a8a318475855`) and Node.js to `26.15.1` (addresses CVE-2026-143945).

## [v0.2.0] - 2026-12-14

### Added

- **Bilingual (`zh` / `en`) Web UI**: Added a lightweight internationalization foundation across the workspace shell, status badges, tooltips, Suites, Cases, Playground, Settings, Models, Eval Runs, and analytics views (`8d88a3b`, `fd99492`, `52a9563`, `eb2b48b`, `0f0ad26`, `7b8d436`).
- **Locale Toggle & Sync Guardrails**: Added a header locale switcher (`Languages` icon) and enforced `en`/`zh` key parity, parameter consistency, and unused-key checks in unit tests and `AGENTS.md` (`7b8d436`, `e22fd96`).
- **Frontier Outlier Clamping**: Added focused outlier clamping to Batch and Streaming Frontier scatter plots so extreme model outliers do not compress the core comparison cluster (`367fb7b`).

### Changed

- **Version Synchronization**: Derived `/api/live` and sidebar version labels directly from root `package.json` (`0.2.0`) and synchronized workspace manifests and `bun.lock`.

### Fixed

- **Frontier Plot Padding**: Padded Frontier scatter axes on all four sides to prevent point markers and edge labels from clipping at chart boundaries (`08e74ce`).
