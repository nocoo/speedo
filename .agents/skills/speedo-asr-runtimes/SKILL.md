---
name: speedo-asr-runtimes
description: "Manage external local ASR runtimes under ~/workspace/references/asr-study and onboard new models into Speedo."
---

# Speedo External ASR Runtimes & Model Onboarding

Speedo keeps heavy inference servers, Python virtual environments (`uv`, `mlx-whisper`, `mlx-audio`), and multi-GB model weights outside this repository under `~/workspace/references/asr-study/`, while Speedo itself stays pure TypeScript communicating over loopback OpenAI-compatible HTTP.

## Boundary & Architecture

- **Outside Speedo (`~/workspace/references/asr-study/`)**: Isolated per-engine Python/MLX runtimes, downloaded Hugging Face / GGUF / ONNX caches, daemon PID files, and server logs. Never copy `.venv/`, weights, or inference servers into Speedo.
- **Inside Speedo (`packages/core`, `packages/shared`, `packages/web`)**: Pure-TypeScript adapters (`OpenAiWhisperHttpAdapter`), provider registry, persistent `data/app.sqlite` integration settings (`localWhisper` + generic `localEngines`), and MVVM catalog/inspector UI.

## Runtime Layout & Port Registry

```text
~/workspace/references/asr-study/
├── asrctl                     # Auto-discovers engines/*/engine.env + run.sh
├── engines/
│   ├── whisper/               # 127.0.0.1:18080 (mlx-whisper)
│   ├── qwen3-asr/             # 127.0.0.1:18081 (mlx-audio)
│   └── cohere-transcribe/     # 127.0.0.1:18082 (mlx-audio: 2B & Nano 450M)
├── weights/                   # Shared caches (gitignored)
│   └── hf/                    # Shared HF_HOME across HF-based engines
└── logs/                      # Runtime <engine>.pid and <engine>.log
```

| Engine ID | Speedo `providerId` | Default Endpoint | Default Model | `WordTimestamps` |
| --- | --- | --- | --- | :---: |
| `whisper` | `local-whisper-http` | `http://127.0.0.1:18080/v1` | `whisper-large-v3-turbo` | `true` |
| `qwen3-asr` | `qwen3-asr` | `http://127.0.0.1:18081/v1` | `qwen3-asr-1.7b` | `false` |
| `cohere-transcribe` | `cohere-transcribe-2` | `http://127.0.0.1:18082/v1` | `cohere-transcribe-2.0` | `true` |
| `cohere-transcribe` | `cohere-transcribe-2-nano` | `http://127.0.0.1:18082/v1` | `cohere-transcribe-2.0-nano` | `true` |
| _future_ | `<engine-id>` | `http://127.0.0.1:18083+/v1` | Declared in `engine.env` | Honest per engine |

## Daily Runtime Operations

Run from `~/workspace/references/asr-study/`:

```sh
./asrctl list                  # Discover engines, ports, PIDs, and default models
./asrctl start <engine|all>    # Launch background daemon and wait for /health
./asrctl start <engine> --fg   # Foreground mode for launchd / tmux / IDE daemon
./asrctl status [engine]       # Show PID, URL, and live /health JSON
./asrctl health [engine]       # Query /health and /v1/models
./asrctl smoke <engine> [wav]  # POST 0.5s 16kHz WAV (or custom path) + print X-Decode-Ms
./asrctl logs <engine> [-f]    # Tail runtime logs
./asrctl restart <engine|all>  # Stop + start
./asrctl stop <engine|all>     # Graceful SIGTERM -> SIGKILL fallback
```

## Unified HTTP Contract & Capability Honesty

Every external engine exposes three loopback endpoints:

- `GET /health` -> `{ "status": "ok", "engine": "<id>", "model": "<default>", "hf_home": "..." }`
- `GET /v1/models` -> `{ "object": "list", "data": [{ "id": "...", "object": "model", "owned_by": "..." }] }`
- `POST /v1/audio/transcriptions` -> `multipart/form-data` (`file`, `model`, optional `language`, optional `prompt`, `response_format=verbose_json`), returning `{ text, language, duration, words: [{ word, start, end }] }` and header `X-Decode-Ms`.

Strict capability rules in Speedo:
- Never fake streaming via sliding windows on batch-only models (`supportsStreaming: false`, `supportsPartials: false`).
- Set `supportsWordTimestamps: true` only when the engine actually emits populated word timings; set `false` when `words` is always empty (like `qwen3-asr`).

## SOP 1 — Add a New External Runtime to `asr-study`

1. Create `~/workspace/references/asr-study/engines/<id>/` with 4 required files:
   - `engine.env`: `ENGINE_ID`, `ENGINE_NAME`, `ENGINE_HOST="127.0.0.1"`, `ENGINE_PORT="1808N"`, `ENGINE_DEFAULT_MODEL`, `ENGINE_DESCRIPTION`.
   - `pyproject.toml`: isolated dependencies (`fastapi`, `uvicorn`, `python-multipart`, inference backend).
   - `server.py`: resolve `HF_HOME` to `../../weights/hf` before importing HF/MLX libs, protect Metal execution with `asyncio.Lock()`, warm up on FastAPI `lifespan`, emit `X-Decode-Ms`.
   - `run.sh` (`chmod +x`): source `engine.env`, export weight env vars, `exec uv run uvicorn server:app --host "${HOST}" --port "${PORT}"`.
2. Add a concise `engines/<id>/README.md`, then install inside the engine folder:
   ```sh
   cd ~/workspace/references/asr-study/engines/<id> && uv sync
   ```
3. Verify discovery and endpoints with `asrctl` (`list`, `start`, `health`, `smoke`), and register the port in `~/workspace/references/asr-study/README.md`.

## SOP 2 — Onboard a Runtime into Speedo

1. **Settings default ([`app-settings.ts`](../../../packages/core/src/db/app-settings.ts))**: Add `<providerId>: { baseUrl, model }` under `defaultSpeedoSettings().localEngines`.
2. **Provider registry ([`registry.ts`](../../../packages/core/src/adapters/registry.ts))**: Register via `makeLocalOpenAiHttpRegistration({ providerId, ..., configGroup: 'localEngine' })` with honest `capabilities`, `pricing` (`local_free`), `vendorId`, and `pickConfig`.
3. **Model identity ([`model-identity.state.ts`](../../../packages/web/src/viewmodels/model-identity.state.ts))**: Add canonical fallback display name in `CANONICAL_FALLBACK_NAMES` and local vendor/family inference in `inferVendorFromProviderId`. Only add SVG branding to `VendorLogo.tsx` and `ModelChip.tsx` if introducing a brand-new vendor.
4. **CLI & tests**: Update `--provider` help in [`cli/index.ts`](../../../packages/core/src/cli/index.ts) and add unit coverage in `adapters-and-badcases.test.ts`, `db-and-server.test.ts`, and `viewmodels.test.ts`.
   - `ModelInspectorPanel`, `ModelDetailView`, and `api-client` require zero changes because `configGroup: 'localEngine'` manages `settings.localEngines[providerId]` generically.
5. **Verify**:
   ```sh
   bun run check && bun run test:unit && bun run test:integration
   curl -sf -X POST http://127.0.0.1:37069/api/providers/<providerId>/probe
   ```

## Pitfalls & Rules

- **Never move `.venv/` across directories**: console script shebangs hardcode absolute paths; always rebuild with `uv sync` at the target path.
- **Serialize Apple Silicon MLX inference**: guard `mlx_whisper` / `mlx_audio` calls with `asyncio.Lock()` to prevent Metal command-buffer races.
- **Omit `language` for bilingual/auto samples**: do not send `language=zh-en` or `language=multi` to local HTTP servers so bilingual code-switching auto-detects cleanly.
- **Zero repo leakage**: keep `weights/`, `logs/`, and `.venv/` strictly outside Speedo's Git tree.
