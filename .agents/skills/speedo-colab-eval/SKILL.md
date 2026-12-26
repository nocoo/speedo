---
name: speedo-colab-eval
description: "Evaluate open-source ASR models across Speedo's specified or full 26-suite matrix on Google Colab GPUs via colab-fleet official remote MCP and least-privilege Google Drive sync, then import immutable traces for native pure-TS scoring."
---

# Speedo Colab GPU Open-Source ASR Evaluation

Evaluates any HuggingFace / open-source Batch ASR model on Google Colab GPUs by pairing this skill's domain orchestrator ([`scripts/colab_eval.py`](../../../scripts/colab_eval.py)) with the external `colab-fleet` official remote MCP skill (`~/workspace/personal/system/system2/antigravity/skills/colab-fleet/SKILL.md`), then importing immutable `BatchTraceFile` archives into Speedo's native pure-TS `ScoringEngine` and `~/.speedo/eval.sqlite`.

## Architecture & Skill Pairing Boundary

| Layer | Location | Ownership |
| --- | --- | --- |
| **Compute Infra (`colab-fleet`)** | `~/workspace/personal/system/system2/antigravity/skills/colab-fleet/` | Official remote Colab MCP (`https://colaboratory.googleapis.com/mcp`, GCP `hexly-ai`), GPU fallback chain (`g4,h100,a100,l4,t4`), idempotent `requestId`, 429 circuit breaker, CU balance guard, ephemeral `/content/.colab_fleet_env.json` injection, and owned-only `delete_runtime` + `list_runtimes` verification. **Never duplicate or bypass it with local browser `colab-mcp` or raw `colab new`.** |
| **Speedo Eval Orchestrator** | [`scripts/colab_eval.py`](../../../scripts/colab_eval.py) (PEP 723 `uv`) | Pre-flight slot conflict check, Option A GDrive short-lived read-only token minting, 4-way parallel `.tar.zst` staging + SHA-256 verification, `(audio.sha256, lang)` dedup, strict wall-clock & 240s stall watchdogs, CTranslate2/HF/vLLM/NeMo/FunASR/custom inference, and pure `BatchTraceFile` + `run_manifest.json` emission. |
| **Speedo Pure-TS Ingestion** | `bun run speedo -- import-traces` ([`import-traces.ts`](../../../packages/core/src/harness/import-traces.ts)) | Validates `manifestSha256`, unpacks immutable traces into `~/.speedo/runs/<runId>/traces/`, scores with native pure-TS `ScoringEngine`, derives all 5 zero-copy `focus-*` suites across single or multiple waves (`--derive-composed`), skips duplicates (`--skip-existing`), and auto-surfaces imported models in Web UI (`/api/stt/overview`, `/api/stt/compare`, Leaderboard, Pareto, Audio Diff, `rescore --all`) without editing `registry.ts`. |

## 1. Prerequisites & Pre-Flight Checks

Always run all three read-only checks before launching a cloud evaluation:

```sh
# 1) Verify colab-fleet official remote MCP + CU balance
python3.14 ~/workspace/personal/system/system2/antigravity/skills/colab-fleet/scripts/colab_fleet.py doctor

# 2) Verify Option A least-privilege GDrive Service Account (21/21 bundles locked)
uv run scripts/colab_eval.py check-gdrive

# 3) Verify Colab account GPU slot is free (exit 0 = FREE, exit 75 = BUSY)
uv run scripts/colab_eval.py check-slot
```

### One-Time Option A Setup (Least-Privilege GDrive Read Access)

- Enable `drive.googleapis.com` in GCP project `hexly-ai`.
- Create a zero-IAM-role Service Account (`speedo-colab-reader@hexly-ai.iam.gserviceaccount.com`) and save its JSON key at `~/.config/speedo/colab-gdrive-reader.json` (`chmod 600`; outside Git, never committed, never uploaded to Colab).
- Share **only** `<My Drive>/speedo/datasets` (Viewer role; folder ID `1AfbFFhmJMdbM2pdqYlNwExSiXR_I5XTe`) with that Service Account — never share `<My Drive>/speedo/state` or root Drive.
- At runtime, `colab_eval.py` mints a **1-hour read-only `access_token`** locally, passes it via `colab_fleet.py --env GDRIVE_ACCESS_TOKEN=...` (ephemeral `/content/.colab_fleet_env.json`, deleted on remote boot and wiped from `queue.db`), and immediately calls `os.environ.pop("GDRIVE_ACCESS_TOKEN", None)` once `.tar.zst` bundles finish downloading.

## 2. Account Conflict / Slot Occupancy Policy (Mandatory)

Colab's official remote MCP enforces concurrent GPU runtime limits per account. If another machine, workflow (e.g. `hisfm-podcast`), or manual notebook already has an active GPU runtime, calling `create_runtime` will immediately fail in ~2s with `Precondition check failed` across every GPU type and quickly exhaust the per-minute `Create Runtime requests` 429 quota.

**Hard rules whenever `check-slot` or `colab_eval.py run` detects active external runtime(s) (exit code `75`):**

1. **NEVER delete or stop external runtimes** — `colab-fleet` strictly respects ownership isolation (`runtimes` not owned by this machine's `queue.db` are off-limits unless the user explicitly instructs deletion).
2. **Wait 10 minutes and retry, maximum 3 retries (30 minutes total)**:
   - **Agent mode (`--async` / `--conflict-mode fail`, default on `--async`)**: `colab_eval.py run` exits immediately with code `75` and prints the active runtime(s). **Do NOT shell-sleep** — call the `schedule` tool with `DurationSeconds: 600`, re-run `uv run scripts/colab_eval.py check-slot` (or re-submit `run`), and repeat at most **3 times**.
   - **Unattended human CLI mode (`--conflict-mode wait`, default when synchronous)**: `colab_eval.py run` automatically waits `600s` (`--conflict-wait-sec 600`) and retries up to `3` times (`--conflict-retries 3`).
3. **Hard stop after 3 retries**: if the account slot is still occupied after the 3rd retry, stop cleanly and report the occupying `runtime` ID, hardware spec, and hourly CU burn rate (`colab_fleet.py usage`) to the user.

## 3. Model Backends & GPU Tier Selection

| `--backend` | Covered Open-Source ASR Models | Recommended `--accel` | Notes |
| --- | --- | --- | --- |
| `faster-whisper` | Whisper Large v3 / Turbo / Distil-Whisper | `g4,h100,a100,l4` (matrix) · `l4,t4,g4,a100` (smoke) | CTranslate2 CUDA float16, native word timestamps, auto `num_workers` (`4` on ≥40 GB, `3` on L4, `2` on T4), `soundfile` 16kHz decode bypassing Colab PyAV bug, CUDA 12/cuDNN 9 auto-preload. |
| `hf-asr` | `transformers` `AutoModelForSpeechSeq2Seq` / pipeline (Whisper, Moonshine, Wav2Vec2, Seamless, Cohere) | `g4,h100,a100,l4` | Uses `chunk_length_s=30` + `batch_size` (default `8`) + `soundfile` array input. |
| `vllm-audio` | Multimodal LLM-ASR (Qwen3-ASR, Qwen2-Audio, Voxtral, Phi-4-Multimodal) | `g4,h100,a100` | Requires 80–96 GB VRAM; set `--max-wall-minutes` conservatively and split large matrices into waves. |
| `nemo` | NVIDIA Parakeet-TDT-0.6B-v2/v3, Canary-1B-v2 | `g4,h100,a100,l4` | Native word timestamps (`timestamps=True`). Note: Parakeet v3 covers 25 EU languages (filter `--suites` accordingly). |
| `funasr` | SenseVoice-Small, Paraformer-v2, FireRedASR | `l4,g4,a100,t4` | Strips `<\|...\|>` event/emotion tags while keeping `rawText` in `rawPayload`. |
| `custom` | Brand-new / `trust_remote_code` models | Per model VRAM | Pass `--adapter-file <py>` defining `load_adapter(model_id, device, dtype) -> (transcribe_fn, capabilities)`. |

## 4. End-to-End Evaluation Workflow (SOP)

### Stage 1 — Fast Smoke Canary (`smoke-v1.0`, ~2 min, <0.1 CU)

Always validate a new model, backend, or custom adapter on `smoke-v1.0` (16 samples, 6.4 MiB direct upload) before launching a full matrix:

```sh
uv run scripts/colab_eval.py run \
  --model Systran/faster-whisper-large-v3 \
  --backend faster-whisper \
  --provider-id colab-whisper-large-v3 \
  --display-name "Whisper Large v3 (Colab GPU)" \
  --suites smoke-v1.0 \
  --accel l4,t4,g4,a100 \
  --max-wall-minutes 15 \
  --timeout 1200 \
  --data-dir /tmp/speedo-smoke-check
```

Verify 0 errors, sensible transcript quality, honest non-speech handling, and `runtimes: []`.

### Stage 2 — Full 21-Suite Matrix (or Specified Suites) with Strict Timing

Cross-suite deduplication collapses 4,827 samples across the 21 canonical suites into **4,480 unique `(audio.sha256, lang)` tasks (33.12h)**, executed smallest-suite-first so any wall-clock cutoff maximizes completed suites:

```sh
uv run scripts/colab_eval.py run \
  --model Systran/faster-whisper-large-v3 \
  --backend faster-whisper \
  --provider-id colab-whisper-large-v3 \
  --display-name "Whisper Large v3 (Colab GPU)" \
  --suites all \
  --transport gdrive \
  --accel g4,h100,a100,l4 \
  --gpu-workers auto \
  --max-wall-minutes 70 \
  --stall-timeout-sec 240 \
  --timeout 4500 \
  --min-ccu 20 \
  --skip-imported \
  --async
```

- For specific subsets (e.g. English/EU-only models like Parakeet), pass `--suites baseline-100-v1.0,en-realworld-120-v1.0,...`.
- Pass `--hf-token <tok>` for gated HuggingFace repos (transferred securely via `/content/.colab_fleet_env.json`, never logged).

### Stage 3 — Strict Monitoring & Hang Prevention (Zero Shell `sleep`)

1. **Schedule periodic wakes** using the `schedule` tool (`DurationSeconds: 120` right after submit to verify GPU boot, then `300`–`900` during inference, plus a wake right after `max-wall-minutes + 2m`).
2. On every wake, run the single read-only progress probe (uses Jupyter Contents REST API `ls`, zero interference with the busy GPU kernel):
   ```sh
   uv run scripts/colab_eval.py progress --job-id <ID>
   ```
3. **Verify forward motion**: confirm completed remote suite count is advancing and CU burn rate matches the allocated GPU (`L4 ~2.73/hr`, `T4 ~2.17/hr`, `G4 ~10.05/hr`, `A100 ~13.10/hr`).
4. **Triple-layer anti-hang protection**:
   - **In-worker stall watchdog (`--stall-timeout-sec 240`)**: daemon thread calls `os._exit(2)` if no inference completes for 240s, immediately triggering `colab-fleet`'s `finally` GPU teardown.
   - **In-worker soft wall-clock deadline (`--max-wall-minutes 70`)**: reserves 150s before the cap to gracefully stop mid-matrix, pack every completed suite into `/content/traces_bundle.tar.gz`, exit `0`, download traces, and delete the runtime. Always keep `--max-wall-minutes <= timeout/60 - 5`.
   - **Outer `colab-fleet` exec timeout (`--timeout 4500`)**: hard kill + `colab stop` + MCP `delete_runtime(allowMissing=True)` + `list_runtimes` verification.

### Stage 4 — Import, Cross-Wave Resume (26/26), Cleanup Audit & Compare

1. **Import traces & derive `focus-*` suites** (supports cross-wave backfill from prior completed runs of the same `providerId` in `~/.speedo/eval.sqlite`):
   ```sh
   uv run scripts/colab_eval.py import --job-id <ID> --derive-composed
   ```
2. **If `result.json` reports `"partial": true`** (wall-clock cap hit on a slower GPU like L4), simply re-run the Stage 2 command with **`--skip-imported`** — it skips all already-imported suites, downloads only the remaining suites, and importing Wave 2 with `--derive-composed` automatically completes all **21 canonical + 5 `focus-*` = 26/26 suites**.
3. **Mandatory cleanup verification**:
   ```sh
   uv run scripts/colab_eval.py check-slot
   python3.14 ~/workspace/personal/system/system2/antigravity/skills/colab-fleet/scripts/colab_fleet.py usage
   ```
   Confirm this job's `runtime=runtimes/...` is gone and billing rate dropped back to `0.00/hr` (if no external job is running).
4. **Inspect & compare in Speedo**:
   ```sh
   bun run speedo -- runs --provider <providerId>
   bun run speedo -- compare --dataset baseline-100-v1.0 --mode batch
   bun run speedo -- compare --dataset enterprise-core-150-v1.0 --mode batch
   ```

## 5. Verified Benchmark Baseline & Hard-Won Pitfalls

- **Real L4 Full-Matrix Reference (`job #27`, `Systran/faster-whisper-large-v3`)**:
  - `NVIDIA L4 (22.03 GB, CUDA 13.0, 3-worker)` @ `2.73 CU/hr`: model load `26.5s`, 4-way parallel GDrive download + SHA-256 + zstd extract of all 21 suites (`3,040.6 MiB`) in **`121.4s`** (~25 MiB/s), completed **18/21 canonical suites + 1 derived `focus-redline-80` = 19 suites** (`2,185` unique tasks, `0` errors, `12.81x` wall RTFx) in `68.5m` for **`3.12 CU`** total; `traces_bundle.tar.gz` was `1.74 MiB`.
  - Remaining 3 giant meeting suites (`field-keynotes-repro`, `acs-teams-meetings`, `multilingual-migration` = 23.4h) finish in Wave 2 via `--skip-imported`.
- **Never duplicate Speedo scoring in Python**: remote workers emit raw `BatchTraceFile` JSON only; Speedo pure-TS `ScoringEngine` handles normalization, MER, specialist metrics, Bootstrap CI, and `rescore --all`.
- **Omit `language` by default**: do not pass `--force-sample-locale` on bilingual/auto-LID benchmarks; let models auto-detect code-switching honestly.
- **Colab runtime compatibility**:
  - Load WAVs with `soundfile` (16kHz float32 ndarray) to bypass Colab's PyAV `metadata_errors` break in `faster-whisper`.
  - Preload `nvidia-cublas-cu12` / `nvidia-cudnn-cu12` via `ctypes.CDLL(..., RTLD_GLOBAL)` on CUDA 13.0 images.
  - Use `HF_XET_HIGH_PERFORMANCE=1` (not deprecated `HF_HUB_ENABLE_HF_TRANSFER=1`).
- **Return path stays on `colab download`**: pure JSON traces for thousands of samples compress to `~1–4 MiB`, so never grant Colab any Google Drive write permission.
