# Speedo

Local-first dual-track (Batch & Streaming) ASR evaluation and audio diagnostic workbench on Bun, `bun:sqlite` (WAL), React 19, Vite, and `@nocoo/basalt`.
Docs: [README](README.md) · [Architecture](docs/01-architecture.md) · [Providers & Scoring](docs/02-providers-harness-and-scoring.md) · [Datasets & Roadmap](docs/03-dataset-pipeline-quality-and-roadmap.md) · [TTS Eval](docs/04-tts-evaluation-architecture.md) · [Model Profile](docs/05-stt-model-profile-taxonomy.md) · [4-Axis Eval](docs/06-orthogonal-evaluation-cube.md) · [Retrospective](Retrospective.md)

## Commands & Pitfalls

- Dev / Prod: `bun run dev` starts daemon (`127.0.0.1:37069`) + Vite UI (`127.0.0.1:7069` -> `https://speedo.dev.hexly.ai`); `bun run start` builds `packages/web/dist` and serves API + SPA in a single low-memory Bun process on `127.0.0.1:7069` (same Caddy route). MAI Transcribe routes exclusively through Larky Gateway (`LARKY_MAI_BASE_URL` / `LARKY_API_KEY`, falling back to `~/.config/larky/keys/speedo.env` outside tests).
- CLI: `bun run speedo -- <sources|datasets|sync-roso|run|import-traces|align|rescore --all|migrate-v8|vocab|eval-dim>` (`sync-roso` imports Larky MAI gateway config from `~/.roso/app.sqlite` into `~/.speedo/app.sqlite`; `sources add <path>` mounts external suite repos; `import-traces <bundle> --derive-composed` ingests remote Colab GPU trace bundles; `migrate-v8` upgrades/reconciles `~/.speedo/eval.sqlite` safely with backup; `vocab ls` / `eval-dim` inspect vocab versions and recompute dimensions with 0 ASR).
- Seeding: `uv run scripts/seed_dataset.py --preset <baseline-100|all-extended> --datasets-root <dir>`; seed env names live in `.env.example`.
- Tests: `bun run test:e2e` runs Chromium on `127.0.0.1:27069` against prebuilt `packages/web/dist` (`bun run build` first; `SPEEDO_MOCK_PROVIDERS=1`).
- Hooks: `bun run hooks:install` points `core.hooksPath` to `.githooks/` (`pre-push` runs L4 on port `27169`).

## Invariants

- Decouple capture from scoring: runners emit monotonic `performance.now()` traces under `~/.speedo/runs/<id>/traces/`; `ScoringEngine` rescores in pure TS.
- Declare `ProviderCapabilities` honestly: local Whisper (`mlx-whisper`/`faster-whisper`/`whisper.cpp`) sets `supportsStreaming: false`; never fake streaming.
- Anchor streaming latencies (`TTFT`/`WFC`/`Stable`/`Endpoint`) to forced-alignment ground truth; parse WAV via RIFF chunks, never fixed 44B offsets.
- Separate built-in public suites from runtime state and private suites: `suites/` (`smoke-v1.0`, `baseline-100-v1.0`) is checked into Speedo; private suites live in external Git checkouts (e.g. `~/workspace/work/teams/teams-eval-cases`) mounted via `sources` / UI; runtime state (`~/.speedo/app.sqlite` `0600`, `~/.speedo/eval.sqlite` WAL, `runs/`, `evaluations/`, `playground/`) and `.env` stay outside Git.
- Preserve multi-source suite coexistence (built-in `suites/` + configured external `suiteSources` in `app.sqlite` / `SPEEDO_SUITE_PATHS`) and arbitrary-granularity `DatasetRunSelector` execution.
- Route local ASR and forced-alignment runtimes through Kiwy (`http://127.0.0.1:37070/v1`); offline seeding/backup uses `uv`, while evaluation and alignment client stay pure TS.
- Enforce MVVM in `packages/web` (`@nocoo/basalt`): read-only Cases Explorer, zero-DOM `*.state.ts` ViewModels, and Views without raw controls or `fetch`.
- Keep all user-visible UI strings in `packages/web/src/i18n/messages/` (co-located `en` + `zh` per domain); when adding, renaming, or removing UI features, update both locales and pass `i18n.state.test.ts` (key parity, `{param}` match, and unused-key check).
- Isolate tests from `~/.speedo/`, built-in `suites/`, and dev ports (`7069`/`37069`): unit/L3 use `mkdtempSync` + explicit `builtinSuitesDir` + port `0`; L4 uses `127.0.0.1:27069` (`SPEEDO_MOCK_PROVIDERS=1`).

## Quality Exceptions

Follows `system1-quality` ([quality-slots.yml](.github/workflows/quality-slots.yml), `base-ci v2026.28`; pure local workbench, no remote CD).

- Tooling: Bun 1.5.0 native (`bun run check` runs `bun fmt --check --no-script && bun lint --no-script --max-warnings=0 && bun check --no-script`); `@types/bun` stays for `"types": ["bun"]`.
- `S2 Lint` gap vs Biome: `bun lint` does not cover `a11y/useMediaCaption` (stale `biome-ignore` removed from `TtsAudioPlayer.tsx`), CSS/HTML lint rules, `performance/noDelete`, or `security.noSecrets` (`gitleaks` G1 handles secrets).
- `L1 Unit`: enforces aggregate `>=90%` lines and `>=90%` functions (plus `source-globs` unimported-file gate) via `base-ci` `bun-test` (`lcov_gate.ts`); Bun 1.5 `lcov.info` omits `BRF/BRH` branch records.
- `L2 Runtime`: `N/A` (pure-Bun local workbench); live MAI/Whisper/Magpie runs are `manual`.

## Skills

- `speedo-datasets` ([SKILL.md](.agents/skills/speedo-datasets/SKILL.md)): manage built-in `suites/`, external suite repos (`teams-eval-cases`), `~/.speedo/` runtime state, and Google Drive secondary backups.
- `speedo-asr-runtimes` ([SKILL.md](.agents/skills/speedo-asr-runtimes/SKILL.md)): manage local ASR & forced-alignment runtimes via Kiwy (`http://127.0.0.1:37070/v1`) and onboard new local models.
- `speedo-colab-eval` ([SKILL.md](.agents/skills/speedo-colab-eval/SKILL.md)): evaluate open-source ASR models across Speedo's specified or full 26-suite matrix on Google Colab GPUs via `colab-fleet` + least-privilege GDrive sync and import immutable traces.
- `speedo-synth-cases` ([SKILL.md](.agents/skills/speedo-synth-cases/SKILL.md)): compile, gate, align, and seal deterministic TTS synthetic ASR readiness suites from declarative blueprints.
- `speedo-vocab-craft` ([SKILL.md](.agents/skills/speedo-vocab-craft/SKILL.md)): craft, red-team, lint, bucket, persist (`glossary.json`), and cross-model verify high-precision ASR suite glossaries without overfitting.

## Resources & Isolation

| Lane | Endpoint / State | Boundary |
| --- | --- | --- |
| Dev / Prod | `https://speedo.dev.hexly.ai` (`:7069`), dev daemon `:37069`, `~/.speedo/` | Runtime DBs & traces (`~/.speedo/`), built-in `suites/`, external mounted repos |
| Local ASR / Align | Kiwy (`127.0.0.1:37070/v1`, `kiwy.dev.hexly.ai`) | Unified local ASR & `Qwen3-ForcedAligner-0.6B` gateway |
| Tests | Unit/L3: port `0` + `mkdtempSync` + explicit `builtinSuitesDir`; L4: `127.0.0.1:27069` | Synthetic WAV fixtures & deterministic mock adapter only |
