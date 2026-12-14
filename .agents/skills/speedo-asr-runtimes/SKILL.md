---
name: speedo-asr-runtimes
description: "Manage local ASR runtimes via the unified Kiwy loopback gateway and onboard new local ASR models into Speedo."
---

# Speedo Local ASR Runtimes (via Kiwy) & Model Onboarding

Speedo keeps heavy inference servers, isolated Python virtual environments (`uv`, `mlx-whisper`, `mlx-audio`), and multi-GB model weights outside this repository under **Kiwy** (`~/workspace/personal/kiwy`, unified loopback gateway at `http://127.0.0.1:37070/v1`), while Speedo itself stays pure TypeScript communicating over loopback OpenAI-compatible HTTP.

## Boundary & Architecture

- **Outside Speedo (Kiwy — `http://127.0.0.1:37070/v1`, UI `https://kiwy.dev.hexly.ai`)**: Unified weight store (`~/.kiwy/weights/`), isolated per-backend `uv` workers (`~/.kiwy/runtimes/`), OpenAI-compatible data plane (`/v1/models`, `/v1/audio/transcriptions`), and usage/memory governance. Never reference host weight paths or `.venv/` inside Speedo.
- **Inside Speedo (`packages/core`, `packages/shared`, `packages/web`)**: Pure-TypeScript adapter (`OpenAiWhisperHttpAdapter`, sending `X-Kiwy-Caller: speedo`), provider registry, persistent `~/.speedo/app.sqlite` integration settings (`localWhisper` + generic `localEngines`), and MVVM catalog/inspector UI.

## Unified Kiwy Endpoint & Model Registry

All local ASR engines in Speedo route through the single Kiwy loopback gateway (`http://127.0.0.1:37070/v1`) and identify models strictly by Kiwy logical model ID:

| Speedo `providerId` | Default Endpoint | Kiwy Logical Model ID | `WordTimestamps` |
| --- | --- | --- | :---: |
| `local-whisper-http` | `http://127.0.0.1:37070/v1` | `whisper-large-v3-turbo` | `true` |
| `qwen3-asr` | `http://127.0.0.1:37070/v1` | `qwen3-asr-1.7b` | `false` |
| `cohere-transcribe-2` | `http://127.0.0.1:37070/v1` | `cohere-transcribe-2.0` | `true` |
| `cohere-transcribe-2-nano` | `http://127.0.0.1:37070/v1` | `cohere-transcribe-2.0-nano` | `true` |
| _aligner_ (`speedo align`) | `http://127.0.0.1:37070/v1` | `alignment/default` (`qwen3-forced-aligner-0.6b`) | `80ms grid` |
| _future_ | `http://127.0.0.1:37070/v1` | Logical model ID from `GET /v1/models` | Honest per model |

## Daily Runtime Operations (Kiwy)

Run from `~/workspace/personal/kiwy/` or manage visually at `https://kiwy.dev.hexly.ai`:

```sh
bun run dev                        # Start Kiwy daemon (:37070) + Web UI (https://kiwy.dev.hexly.ai)
bun run kiwy -- status             # Inspect managed models, weights, voices, and disk usage
bun run kiwy -- models             # List registered local models and runtime status
bun run kiwy -- smoke              # Run end-to-end local MLX inference smoke check
```

Discover live models and capability metadata over HTTP:

```sh
curl -s http://127.0.0.1:37070/v1/models | jq '.data[] | {id, task: .kiwy.task, status: .kiwy.runtimeStatus, capabilities: .kiwy.capabilities}'
```

## Unified HTTP Contract & Capability Honesty

Kiwy exposes OpenAI-compatible loopback endpoints with caller attribution and honest capability reporting:

- `GET /v1/models` -> `{ "object": "list", "data": [{ "id": "...", "kiwy": { "task", "runtimeStatus", "capabilities" } }] }`
- `POST /v1/audio/transcriptions` -> `multipart/form-data` (`file`, `model`, optional `language`, optional `prompt`, `response_format=verbose_json`), with header `X-Kiwy-Caller: speedo`, returning `{ text, language, duration, words: [{ word, start, end }] }` and headers `X-Decode-Ms` (engine decode latency for `RTFx_engine`) and optional `X-Kiwy-Warnings`.
- `POST /v1/audio/alignments` -> `multipart/form-data` (`file`, `model=alignment/default`, `units` JSON `string[]` of Speedo pre-tokenized `refNormUnits`), with header `X-Kiwy-Caller: speedo`, returning `{ model, resolutionMs: 80, speechOnsetMs, speechOffsetMs, words: [{ unit, startMs, endMs }], diagnostics: { unitCount, zeroDurationCount, clampedCount, monotonicRepaired, healthScore } }` + `X-Decode-Ms`. Consumed offline via `bun run speedo -- align --all --rescore` (preserves `mfa_gold` samples, chunks `>280s` audio at lowest-RMS silence valleys, and gates `WTS@20ms/50ms` to `mfa_gold` while unlocking `WFC`, `Stable Latency`, `TTFT`, `Endpoint`, `WBE`, and `WTS@100ms`).

Strict capability rules in Speedo:
- Never fake streaming via sliding windows on batch-only models (`supportsStreaming: false`, `supportsPartials: false`).
- Set `supportsWordTimestamps: true` only when the model actually emits populated word timings; set `false` when `words` is unsupported (like `qwen3-asr`).
- Always attach `X-Kiwy-Caller: speedo` on requests to Kiwy.

## SOP 1 — Add a New Local Model in Kiwy

1. Register/import the model weights and worker in `~/workspace/personal/kiwy` (or via `https://kiwy.dev.hexly.ai/models`).
2. Verify availability and capability flags via:
   ```sh
   cd ~/workspace/personal/kiwy && bun run kiwy -- models && bun run kiwy -- smoke
   ```

## SOP 2 — Onboard a Kiwy Model into Speedo

1. **Settings default ([`app-settings.ts`](../../../packages/core/src/db/app-settings.ts))**: Add `<providerId>: { baseUrl: DEFAULT_KIWY_BASE_URL, model }` under `defaultSpeedoSettings().localEngines`.
2. **Provider registry ([`registry.ts`](../../../packages/core/src/adapters/registry.ts))**: Register via `makeLocalOpenAiHttpRegistration({ providerId, ..., configGroup: 'localEngine' })` with honest `capabilities`, `pricing` (`local_free`), `vendorId`, and `pickConfig` falling back to `DEFAULT_KIWY_BASE_URL`.
3. **Model identity ([`model-identity.state.ts`](../../../packages/web/src/viewmodels/model-identity.state.ts))**: Add canonical fallback display name in `CANONICAL_FALLBACK_NAMES` and local vendor/family inference in `inferVendorFromProviderId`. Only add SVG branding to `VendorLogo.tsx` and `ModelChip.tsx` if introducing a brand-new vendor.
4. **CLI & tests**: Update `--provider` help in [`cli/index.ts`](../../../packages/core/src/cli/index.ts) and add unit coverage in `adapters-and-badcases.test.ts`, `db-and-server.test.ts`, and `models-and-scorecard.state.test.ts`.
   - `ModelInspectorPanel`, `ModelDetailView`, and `api-client` require zero changes because `configGroup: 'localEngine'` manages `settings.localEngines[providerId]` generically.
5. **Verify**:
   ```sh
   bun run check && bun run test:unit && bun run test:integration
   curl -sf -X POST http://127.0.0.1:37069/api/providers/<providerId>/probe
   ```

## Pitfalls & Rules

- **Zero host-path leakage**: Never reference `~/.kiwy/`, `~/workspace/references/`, or absolute weight paths in Speedo code or configs; always use Kiwy logical model IDs.
- **Omit `language` for bilingual/auto samples**: Do not send `language=zh-en` or `language=multi` to local HTTP servers so bilingual code-switching auto-detects cleanly.
- **Zero repo leakage**: Keep weights, logs, and `.venv/` strictly outside Speedo's Git tree.
