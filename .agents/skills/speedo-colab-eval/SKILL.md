---
name: speedo-colab-eval
description: "Evaluate open-source ASR models across Speedo's specified or full 26-suite matrix on Google Colab GPUs via colab-fleet official remote MCP and least-privilege Google Drive sync, then import immutable traces for native pure-TS scoring."
---

# Speedo Colab GPU Open-Source ASR Evaluation

Runs any HuggingFace / open-source Batch ASR model on Google Colab GPUs via `colab-fleet` (official remote Colab MCP at `https://colaboratory.googleapis.com/mcp`) and imports immutable `BatchTraceFile` archives back into Speedo's native pure-TS `ScoringEngine` and `~/.speedo/eval.sqlite`.

## Architecture & Boundary

- **Infra layer (external, do not duplicate)**: `~/workspace/personal/system/system2/antigravity/skills/colab-fleet/scripts/colab_fleet.py` handles headless MCP provisioning (`g4/h100/a100/l4/t4`), idempotent `requestId`, 429 circuit breakers, CU balance guards, ephemeral env injection (`/content/.colab_fleet_env.json`), and leak-free `delete_runtime` + `list_runtimes` verification.
- **Domain orchestrator (PEP 723 `uv`, zero TS core pollution)**: [`scripts/colab_eval.py`](../../../scripts/colab_eval.py) stages datasets, enforces hard wall-clock & stall watchdogs, runs deduplicated `(audio.sha256, lang)` GPU inference, and emits Speedo `BatchTraceFile` + `run_manifest.json` in `/content/traces_bundle.tar.gz` (~1–4 MB even for all 21 suites).
- **Speedo pure-TS ingestion**: `bun run speedo -- import-traces <bundle.tar.gz> [--derive-composed] [--skip-existing]` verifies `manifestSha256`, unpacks immutable traces into `~/.speedo/runs/<runId>/traces/`, scores with native `ScoringEngine`, derives all 5 zero-copy `focus-*` suites locally at zero GPU cost, and surfaces imported models dynamically in Web UI (`/api/stt/overview`, `/api/stt/compare`, Leaderboard, Pareto, Audio Diff Inspector, `rescore --all`) without editing `registry.ts`.

## Prerequisites (One-Time Machine Setup)

1. **`colab-fleet` official remote MCP**: verify via:
   ```sh
   python3.14 ~/workspace/personal/system/system2/antigravity/skills/colab-fleet/scripts/colab_fleet.py doctor
   ```
   Expect `auth state: OK` and `remote MCP: OK (11 eligible specs)`.
2. **Option A Least-Privilege Google Drive Read Access** (for suites `>= 75 MiB` or multi-suite/full-matrix runs):
   - Enable `drive.googleapis.com` in GCP project `hexly-ai`.
   - Create a zero-IAM-role Service Account (`speedo-colab-reader@hexly-ai.iam.gserviceaccount.com`) and store its JSON key at `~/.config/speedo/colab-gdrive-reader.json` (`chmod 600`; never commit or upload to Colab).
   - Share **only** `<My Drive>/speedo/datasets` (Viewer role) with that Service Account.
   - Verify `21/21` lock parity:
     ```sh
     uv run scripts/colab_eval.py check-gdrive
     ```

## Model Backends & GPU Tiering

| `--backend` | Covered Open-Source ASR Models | Recommended `--accel` |
| --- | --- | --- |
| `faster-whisper` | Whisper Large v3 / Turbo / Distil-Whisper (CTranslate2 CUDA float16, native word timestamps, auto `num_workers` multi-replica, `soundfile` decode bypassing Colab PyAV bug) | `g4,h100,a100,l4` (full matrix) or `l4,t4,g4,a100` (smoke) |
| `hf-asr` | `transformers` `AutoModelForSpeechSeq2Seq` / pipeline (Whisper, Moonshine, Wav2Vec2, Seamless, Cohere) | `g4,h100,a100,l4` |
| `vllm-audio` | Multimodal LLM-ASR (Qwen3-ASR, Qwen2-Audio, Voxtral, Phi-4-Multimodal) | `g4,h100,a100` (80–96 GB VRAM) |
| `nemo` | NVIDIA Parakeet-TDT-0.6B-v2/v3, Canary-1B-v2 | `g4,h100,a100,l4` |
| `funasr` | SenseVoice-Small, Paraformer-v2, FireRedASR | `l4,g4,a100,t4` |
| `custom` | Brand-new / `trust_remote_code` models via `--adapter-file <py>` defining `load_adapter(model_id, device, dtype) -> (transcribe_fn, capabilities)` | Per model VRAM |

## Standard Operating Procedure (Two-Stage Gate)

### Stage 1 — Fast Smoke Canary (`smoke-v1.0`, ~2 min, <0.1 CU)

Always validate a new model/backend on `smoke-v1.0` (16 samples, 6.4 MiB direct upload) before committing to the full 21-suite matrix:

```sh
uv run scripts/colab_eval.py run \
  --model Systran/faster-whisper-large-v3 \
  --backend faster-whisper \
  --provider-id colab-whisper-large-v3 \
  --display-name "Whisper Large v3 (Colab GPU)" \
  --suites smoke-v1.0 \
  --accel l4,t4,g4,a100 \
  --max-wall-minutes 15 \
  --timeout 1200
```

Verify output quality, latency, non-speech hallucination behavior, and zero errors before proceeding.

### Stage 2 — Single-Machine Full Matrix (21 Canonical + 5 `focus-*` = 26 Suites)

Cross-suite deduplication reduces 4,827 samples across the 21 canonical suites to 4,480 unique audio files (33.12h). Launch asynchronously with strict wall-clock and stall caps:

```sh
uv run scripts/colab_eval.py run \
  --model Systran/faster-whisper-large-v3 \
  --backend faster-whisper \
  --provider-id colab-whisper-large-v3 \
  --display-name "Whisper Large v3 (Colab GPU)" \
  --suites all \
  --transport gdrive \
  --accel g4,h100,a100,l4 \
  --max-wall-minutes 55 \
  --stall-timeout-sec 240 \
  --timeout 3900 \
  --min-ccu 20 \
  --skip-imported \
  --async
```

### Stage 3 — Strict Monitoring, Import & Cleanup Verification

1. **Monitor without shell `sleep`**: use the agent `schedule` tool (`DurationSeconds: 180`), checking `colab_fleet.py status` and `colab_fleet.py logs --job-id <ID> --lines 40` on each wake.
2. **Import + zero-copy `focus-*` derivation**:
   ```sh
   uv run scripts/colab_eval.py import --job-id <ID> --derive-composed
   ```
   If the wall-clock cap ended the job partially (`partial: true`), import the completed suites first and re-run with `--skip-imported` to finish only the remaining suites.
3. **Verify zero leaked runtime**: confirm the job's `runtime=runtimes/...` is gone from `colab_mcp_provisioner.py --project hexly-ai runtimes` (never touch unrelated external runtimes).
4. **Compare in Speedo**:
   ```sh
   bun run speedo -- compare --dataset baseline-100-v1.0 --mode batch
   bun run speedo -- runs --provider <providerId>
   ```

## Guardrails & Pitfalls

- **Strict timing hierarchy**: always keep `--max-wall-minutes` at least 5 minutes below `--timeout / 60`. The worker reserves 150s before the soft deadline to pack all completed suites and exit cleanly, and aborts via `os._exit(2)` if stalled for `--stall-timeout-sec` (default `240s`) so `colab-fleet` destroys the GPU immediately.
- **Never duplicate Speedo scoring in Python**: remote workers emit raw `BatchTraceFile` JSONs only; all normalization, MER, specialist metrics, and Bootstrap CI run locally in pure TS.
- **Omit `language` by default**: do not pass `--force-sample-locale` for bilingual/auto-LID benchmarks; let models auto-detect code-switching honestly.
- **Secret hygiene**: never upload `~/.config/speedo/colab-gdrive-reader.json` to Colab; only mint a 1-hour read-only `access_token` locally via `colab-fleet --env`, and discard `GDRIVE_ACCESS_TOKEN` immediately after dataset staging completes.
- **Audio decode on Colab**: always load WAVs with `soundfile` (16kHz float32 ndarray) instead of `faster-whisper`'s PyAV `decode_audio`, and preload `nvidia-cublas-cu12` / `nvidia-cudnn-cu12` on CUDA 13.0 runtimes.
