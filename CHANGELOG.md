# Changelog

All notable changes to Speedo are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
