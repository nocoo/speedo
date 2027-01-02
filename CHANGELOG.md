# Changelog

All notable changes to Speedo are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [v0.4.1] - 2027-01-02

### Changed

- **Basalt 3.10.5 Upgrade & Mobile Safari Responsive Shell**: Upgraded `@nocoo/basalt` from `^3.10.0` to `^3.10.5`, added light/dark `theme-color` (`#f2f2f2`/`#131313`) and L0 root `html` immersion styling (`min-height: 100%`), migrated `AppFrame` from `layout="workspace"` to default responsive `<AppShell>` with mobile `<SidebarDrawer>`, `<AppHeaderMenuButton>`, `<SidebarToggle mode="dismiss" />` (`en`/`zh` i18n parity), direct-child `<ContentIsland>`, and dual desktop/mobile scroll restoration (`af795bb`).
- **SheetBody & 6-Zone Polish**: Migrated `ModelsView` right inspector drawer to `<SheetBody>` without `p-0` overrides, stripped 29 redundant `shrink-0 whitespace-nowrap` classes while adding `shrink whitespace-normal` to multi-line card/list buttons, snapped off-4px spacing tokens to the 4px ladder, lifted `LayerCard.Empty` out of `LayerCard.Body` to avoid double padding, added `grid-cols-1` + `min-w-0` across all responsive/bare grids and `col-span-*` items, and wrapped wide multi-option `ToggleGroup` toolbars in `ScrollableControl` so all 16 STT/TTS routes pass WebKit zero-overflow verification down to `320x568` (`af795bb`).

## [v0.4.0] - 2026-12-29

### Added

- **4-Axis Orthogonal Evaluation & Schema v8**: Separated Model Params (`model_params_key`), Eval Dimensions (`run_dimensions`: independent `rule_mer` and `sem_mer`), Suite health (`is_full_suite`), and immutable content-addressed Vocab Versions (`vocab_versions`) with WAL-safe `speedo migrate-v8`, `vocab ls`, and `eval-dim` CLI commands (`db28bd9`, `4093a2b`, `ac2378b`).
- **Live UMER Weight Formula & 4-Axis UI**: Added a unified 4-Axis Control Bar on Leaderboard, live UMER Weight Popover (built-in & custom presets, Rule/Sem slider, `Prefer Audio Arb` vs `Text Sem Only`, `Strict` vs `Provisional` missing-dimension handling), honest `Missing Sem MER` and run-health badges with 1-click compute, Suite Glossary Version History with active diffs, and live weighted UMER formulas in Replay (`f37e797`, `855597d`).
- **Versioned Suite Glossaries & Language Bucketing**: Added disk-authoritative `glossary.json` sync and linter, per-language and non-speech hotword bucketing, adapter script-purity guards, `speedo-vocab-craft` skill, and curated glossaries for `baseline-100-v1.0` and `smoke-v1.0` (`24e60ba`, `e89d23d`, `56938f4`, `361797c`, `71f0b0e`, `c2f616a`, `245f80d`, `55b820f`, `373dfda`).
- **Colab GPU Trace Import & Workflow**: Added `speedo import-traces` with `--derive-composed` and the `speedo-colab-eval` runner/skill for remote GPU open-source ASR sweeps (`9684a65`, `dbc0249`, `570f5c2`).

### Changed

- **Basalt 3.10 Alignment & Dependency Upgrades**: Upgraded `@nocoo/basalt` to `^3.10.0`, replaced bare HTML controls with Basalt primitives, normalized 4px spacing and `LayerCard` slots, and upgraded Vite 8.4.5, Playwright 1.66.1, `@types/bun` 1.5.0, and `base-ci v2026.29` (`9ed98b7`, `ec0493d`, `0cc4733`, `f7b0925`, `5d2161c`, `ac62335`, `213a4da`, `f3860c0`).

### Fixed

- **Non-Destructive Scoring & CloudStorage Sync**: Replaced full `sample_scores` deletion on semantic-judge/audio-arbitration passes with in-place patches preserving `sample_score_blobs` and `audit_tag` (`ac2378b`), and fixed CloudStorage sync rename drops (`5154918`).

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
