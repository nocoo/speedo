export function buildSpeedoCliSkillPrompt(): string {
	return `# Speedo CLI — Agent Skill & Control Plane Reference

You can inspect all data and control every capability of this local Speedo ASR evaluation workbench directly via CLI — **no SQLite schema knowledge required**.

- **Entrypoint**: \`bun run speedo -- <command> [args] [options]\`
- **Machine-readable output**: Pass \`--json\` to any read/write command for clean JSON on stdout.
- **State & Suites**: Runtime state defaults to \`~/.speedo\` (override \`SPEEDO_DATA_DIR\` or \`SPEEDO_HOME\`). Built-in suites (\`smoke-v1.0\`, \`baseline-100-v1.0\`) load from repo \`suites/\` (override \`SPEEDO_BUILTIN_SUITES_DIR\`); external suite folders load from \`app.sqlite\` (\`sources add <path>\`) or \`SPEEDO_SUITE_PATHS\`. Set \`SPEEDO_MOCK_PROVIDERS=1\` for deterministic offline testing.
- **Web UI**: \`https://speedo.dev.hexly.ai\` (\`bun run start\` serves API + SPA in one prod process on \`:7069\`; \`bun run dev\` runs Vite on \`:7069\` + dev daemon on \`:37069\`).

---

## 1. Discovery, Suite Sources & System Status
\`\`\`bash
bun run speedo -- status --json                  # Suites, providers, runs, groups, AI evals, normalizer version
bun run speedo -- sources --json                 # Built-in + configured external suite folders & health status
bun run speedo -- sources add /path/to/suites --label "Teams Eval Cases" --json
bun run speedo -- sources remove <sourceId> --json
bun run speedo -- datasets --json                # All Suites (sample counts, slices, langs, MFA, notes, run counts)
bun run speedo -- models --json                  # All ASR models (capabilities, pricing/hr, configured status)
bun run speedo -- models --mode streaming --json # Filter models by track (batch | streaming)
bun run speedo -- probe --all --json             # Live connectivity/auth probe for all models
bun run speedo -- probe gemini-transcribe-1 --json
\`\`\`

## 2. Suites & Cases Inspection (with Cross-Model History)
\`\`\`bash
# Filter cases in a Suite
bun run speedo -- cases baseline-100-v1.0 --slice zhen_codeswitch --limit 20 --json

# Inspect one exact case + its cross-model history across ALL historical runs
bun run speedo -- cases baseline-100-v1.0 --sample en_libri_clean_001 --json

# Read or update a Suite's persistent user note
bun run speedo -- suite-note baseline-100-v1.0 --set "Primary EN/ZH/multi benchmark" --json
bun run speedo -- suite-note baseline-100-v1.0 --clear --json

# Extract or manage a Suite's fixed vocabulary (hotwords / glossary)
bun run speedo -- suite-glossary golden-meetings-v1.0 --extract --json
bun run speedo -- suite-glossary golden-meetings-v1.0 --set "OneDrive,Copilot,Teams" --json
bun run speedo -- suite-glossary golden-meetings-v1.0 --clear --json
\`\`\`

## 3. Running Evaluations & Controlling Runs
\`\`\`bash
# Preview matched samples without calling any provider
bun run speedo -- run --dataset baseline-100-v1.0 --slice entity_and_itn --dry-run

# Execute a Batch evaluation (optionally injecting the Suite's curated glossary or MAI transcribeStyle)
bun run speedo -- run --provider gemini-transcribe-1 --dataset baseline-100-v1.0 --mode batch --concurrency 4 --json
bun run speedo -- run --provider azure-mai-2.5 --dataset golden-meetings-v1.0 --use-suite-glossary --concurrency 4 --json
bun run speedo -- run --provider azure-mai-2.5 --dataset enterprise-core-150-v1.0 --transcribe-style clean --concurrency 4 --json

# Execute a Streaming evaluation (server_vad | client_rms, concurrency 1..8)
bun run speedo -- run --provider gemini-transcribe-live-1 --dataset smoke-v1.0 --mode streaming --vad-mode server_vad --concurrency 2 --json

# Resume an interrupted or partially-failed run (reuses existing OK traces at zero API cost)
bun run speedo -- run --resume <runId> --concurrency 4 --json

# List & filter runs (includes normMer, fmtMer, entityFnr, falseEmissionRate, rtfx, latencies, extMetrics, excluded)
bun run speedo -- runs --dataset baseline-100-v1.0 --mode batch --json
bun run speedo -- runs --provider azure-mai-2.5 --limit 10 --json

# Inspect full run details, slice aggregates, specialist extMetrics, and worst N cases
bun run speedo -- show <runId> --worst 15 --json

# Zero-cost offline rescore from immutable traces (no API calls)
bun run speedo -- rescore --run-id <runId> --json
bun run speedo -- rescore --all --json

# Offline word-boundary forced alignment via Kiwy (Qwen3-ForcedAligner-0.6B, 80ms grid)
bun run speedo -- align --all --dry-run --json
bun run speedo -- align --dataset baseline-100-v1.0 --rescore --json
bun run speedo -- align --all --rescore --json

# Dual-Ruler semantic adjudication via Magpie group/workflow (cached globally by pair_hash)
bun run speedo -- judge-semantic --stats --json
bun run speedo -- judge-semantic --run-id <runId> --json
bun run speedo -- judge-semantic --dataset baseline-100-v1.0 --json
bun run speedo -- judge-semantic --all --json

# Decision 2 audio arbitration (multimodal listening adjudicator via Magpie /v1/systemone)
bun run speedo -- arbitrate --stats --json
bun run speedo -- arbitrate --run-id <runId> --json                      # disputed subset (dirty_gt | critical | non-speech false emission)
bun run speedo -- arbitrate --run-id <runId> --sample-id <id> --json     # single sample arbitration

# Exclude or re-include a run from scorecard/leaderboard averages
bun run speedo -- exclude <runId> --json
bun run speedo -- exclude <runId> --undo --json
\`\`\`

## 4. Multi-Model Comparison, Bad Cases & Auditing
\`\`\`bash
# Multi-model matrix on a Suite (overall + per-slice Norm MER + specialist extMetrics)
bun run speedo -- compare --dataset baseline-100-v1.0 --mode batch --json

# Paired 2-run statistical comparison (Bootstrap 95% CI, p-value, slice deltas, regressions/improvements)
bun run speedo -- compare <baselineRunId> <candidateRunId> --json

# Automated Bad-Case bucket analysis (redlines, format divergence, entity misses, confusions)
bun run speedo -- bad-cases <runId> --limit 15 --json

# Tag a sample for human/agent audit (preserved across rescore!)
# Valid tags: dirty_ground_truth | norm_missing_rule | confirmed_model_bug
bun run speedo -- audit <runId> <sampleId> --tag dirty_ground_truth --note "GT misses spoken filler" --json
\`\`\`

## 5. Eval Groups, Settings & AI Evaluations
\`\`\`bash
# Eval groups
bun run speedo -- groups --json
bun run speedo -- groups create --name "Gemini vs MAI" --runs <runId1>,<runId2> --json

# AI diagnostic reports (scopes: run | group | model | suite | case)
bun run speedo -- ai list --scope run --json
bun run speedo -- ai show <evalId> --json

# Settings (redacted read or dotted-path update)
bun run speedo -- settings --json
bun run speedo -- settings --set aiAutomation.autoAnalyzeRun=true --set aiAutomation.maxConcurrency=2 --json
bun run speedo -- sync-roso
\`\`\`

## 6. TTS Evaluation (\`speedo tts\`)
\`\`\`bash
bun run speedo -- tts datasets --json
bun run speedo -- tts models --json
bun run speedo -- tts voices --provider kiwy-fish-s2-pro --json
bun run speedo -- tts probe --all --json
bun run speedo -- tts run --provider kiwy-fish-s2-pro --voice liufei --dataset tts-smoke-v1.0 --mode sync --json
bun run speedo -- tts runs --dataset tts-smoke-v1.0 --json
bun run speedo -- tts show <ttsRunId> --samples --json
bun run speedo -- tts rescore <ttsRunId> --json
bun run speedo -- tts judge-audio <ttsRunId> --policy dual --json
bun run speedo -- tts compare <runA> <runB> --pairwise --json
\`\`\`

## 7. Recommended Agent Workflows
1. **Benchmark a new model against existing runs**:
   \`datasets --json\` -> \`runs --dataset <id> --json\` -> \`run --provider <p> --dataset <id> --json\` -> \`compare --dataset <id> --json\`.
2. **Root-cause why Model A loses to Model B**:
   \`compare <runA> <runB> --json\` -> \`bad-cases <runA> --json\` -> \`cases <datasetId> --sample <worstSampleId> --json\` -> \`audit <runA> <sampleId> --tag ...\`.
3. **Audit a Suite for dirty ground truth**:
   \`compare --dataset <id> --json\` -> \`cases <id> --sample <id> --json\` (if every model agrees against GT, tag \`dirty_ground_truth\`).
`
}
