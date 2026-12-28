# 06 · Orthogonal 4D Evaluation Cube: Model × Suite × Vocab × Dimension

> **Status:** Approved Architecture Specification — Revision 5 (Signed Off via 5-Round Independent `hc` Review, 0 P0 / 0 P1)
> **Scope:** STT Evaluation Data Model, Provenance-Gated Capture Reuse, Independent Dimension Evaluators, Weighted UMER & Scorecard Composites, WAL-Safe Clone-and-Swap Migration (`eval.sqlite` v7 → v8), Cross-Process Single-Flight Sparse Planner, API/CLI Contracts, and Web UI Architecture.

---

## 1. Executive Summary & Baseline Audit

Speedo's Schema v7 persists evaluations as monolithic **`EvalRun`** records (`eval_runs` → `sample_scores` + `sample_score_blobs` + `run_slice_aggregates`), coupling four independent experimental variables inside every run. This causes silent comparability drift, redundant ASR calls on shared audio, and rigid scoring.

### 1.1 Observational Baseline Audit (`~/.speedo/eval.sqlite`, Schema v7, `2026-12-28T03:40Z`)

> **Snapshot Scope Note:** All counts below were measured read-only against `~/.speedo/eval.sqlite` at `2026-12-28T03:40Z` purely to ground architectural decisions. Acceptance gates in §6 & §8 are defined **relative to the live database snapshot at migration start** (100% of runs/slices), never hardcoded to these historical counts.

| Observed Metric (`2026-12-28T03:40Z`) | Measured Value | Architectural Implication |
| :--- | ---: | :--- |
| `eval_runs` (total / completed / active completed) | `629` / `625` / `543` | Duplicate runs per `(model, suite, vocab_arm)` force 6 UI ViewModels into ad-hoc dedup logic |
| `model_excluded_runs` / orphan exclusion records | `85` / `1` orphan | Missing FK allowed orphan exclusion; v8 enforces `REFERENCES eval_runs(run_id) ON DELETE CASCADE` |
| Active runs: `harness_saturated` / partial errors / 100% failed / speech `empty` | `2` / `8` / `2` (`0/557`) / `58` | Selection count ≠ capture health; speech `empty` is a valid observation and must NOT trigger re-ASR on dim backfill |
| Sample trace files (active vs excluded) | Active `122,995 / 122,995` (0 missing); Excluded `12,299` present / **`1,668` missing** (1 failed streaming run) | Historical evidence model must explicitly represent `missing_trace` rather than assuming every legacy sample has a trace file |
| Runs matching current `config_fingerprint` reconstruction | `297 / 629` (`332` differ) | Legacy model/config provenance cannot be assumed from mutable `providers.model_version` |
| `dataset_samples` vs unique `audio_sha256` (duplicate audio within same suite) | `5,367` / `4,480` (`61` within-suite duplicate audio groups) | Cross-suite reuse has large upside; cross-revision audio pairing must handle duplicate audio multiplicity deterministically |
| Suites with >1 distinct hotword hash; flat-term overlap with current no-lang disk glossary | `15 / 23` glossary suites; `25` legacy runs match current no-lang disk terms | Run-level `vocab_bucket_provenance` MUST NOT live as a single mutable column on content-keyed `vocab_versions` |
| Historical `derivedComposed` runs; v7 hotword-fallback B-WER samples | `5` derived runs; `17,648` fallback B-WER samples | Legacy estimated throughput and legacy hotword-fallback B-WER must stay explicitly version-tagged, never masquerading as v8 canonical metrics |
| Judged runs (all / active) & `norm_mer IS NULL` runs | `379` all / `309` active; `5` `NULL` MER | Migration parity covers **100% of runs & slices** (all `379` judged + all `5` `NULL` MER + all excluded/failed/derived) |
| Signed latencies & unbounded MER in live data | `64` neg `ttft`, `3` neg `stable`, `1` neg `wfc`; `1,006` samples `Rule MER > 100%` (max `19,270.59%`, max UMER `194.99%`) | MER domain is **`[0, +∞)`** (never clipped in UMER); streaming latencies live on **`(-∞, +∞)`** |
| Table footprint (`sample_score_blobs` / `sample_scores` / `ext_metrics_json`) | `289 MB` / `253 MB` (`73.4 MB` ext JSON) | Independent dim updates must stay 1-row-per-sample and never rewrite `289 MB` blobs unnecessarily |

### 1.2 Tiered Historical Reuse Guarantees & Three Architectural Planes

We separate historical reuse into **two strictly distinct guarantees** so maximizing ASR reuse never compromises evaluation honesty:

1. **Guarantee A — Same-Run Evidence Preservation & Re-Evaluation (Three Explicit Tiers):**
   - **Tier A1 (100% Always Preserved):** All historical persisted scores, slice metrics, failure/reliability records, `audit_tag`/`audit_note`, exclusions, and glossary metadata are preserved losslessly (including the `1,668` excluded `missing_trace` rows!).
   - **Tier A2 (Trace Replay):** Guaranteed for every bound sample whose immutable trace file exists and passes `trace_sha256` verification.
   - **Tier A3 (Independent Dimension Recomputation, 0 ASR):** Guaranteed for every dimension whose required bound inputs (trace capture, suite revision GT/alignment/entities) are present. Missing legacy inputs (e.g. `missing_trace` or unresolvable `drifted_legacy` GT) are explicitly represented as `missing_historical_input` rather than silently fabricating data or re-calling ASR.
2. **Guarantee B — Cross-Run / Cross-Suite Automatic Capture Reuse (Strictly Provenance-Gated):**
   - Reusing an existing capture inside a **new** run/cell is permitted **only when** `canReuseCaptureForNewRun()` passes all provenance, wire-identity, trace-integrity, and raw-outcome checks (§2.2 & §5.2).

```
┌─────────────────────────────────────────────────────────────────────────┐
│  PLANE 3: COMPOSITE & PROJECTION PLANE (Shared Pure TS, Zero-Cost)      │
│    • UMER (Weighted Error %, domain [0,+∞)): unclipped error weights    │
│    • Quality Scorecard (0–100 / 0–5): explicit monotonic curves         │
│    • Fixed Cohort Evaluation Masks (zero silent apples-to-oranges)      │
└───────────────────────────────────▲─────────────────────────────────────┘
                                    │ reads atomic MetricIds
┌───────────────────────────────────┴─────────────────────────────────────┐
│  PLANE 2: EVALUATION PLANE — Axis 4: Shared Facts (F1–F3) + 14 Dims     │
│    • Keyed by (run_id, dimension_id, slice_key) + input_fingerprint     │
│      + result_digest (detects upstream verdict flips automatically!)    │
│    • Non-mutating audio_arbitration overlay + strict reducer catalog    │
└───────────────────────────────────▲─────────────────────────────────────┘
                                    │ reads via unified TraceResolver
┌───────────────────────────────────┴─────────────────────────────────────┐
│  PLANE 1: CAPTURE PLANE — Axes 1–3: ModelVariant × SuiteRev × VocabVer │
│    • Axis 1: model_variants (behavioral knobs) + revision provenance    │
│    • Axis 2: immutable suite_revisions (logical ID + expanded digest)   │
│    • Axis 3: content-addressed vocab_versions (provenance per run!)     │
│    • Immutable write-once captures + run_sample_captures (RESTRICT FK)  │
│    • Canonical 3D pointer: eval_cells -> active_run_id (composite FK)   │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. The Four Orthogonal Axes & Exact Identity Contracts

### 2.1 Axis 1 — Model Variant (`model_variants`) & Revision Provenance

We strictly separate **experimental profile identity (`model_variant_id`)** from **model revision provenance**:

1. **Axis 1 Behavioral Profile (`model_variants`):**
   - `provider_id`, `mode` (`batch | streaming`), `transcribeStyle` (`default | clean | verbatim`), `enableItn`, `vadMode` (streaming), `chunkMs` (streaming, non-100ms), `localePolicy` (`auto | force_sample | fixed:<lang>`), `extraParams`.
   - **Excluded:** `hotwords` / `hotwordSource` (Axis 3); `concurrency` / `timeoutMs` / `envSnapshot` (Run provenance only).
   - Canonical default (`is_default_variant = 1`): `<provider_id>::<mode>`; non-default profiles append sorted modifiers (e.g. `azure-mai-2.5::batch::style=verbatim`).
2. **Three Distinct Model Revision Fields (Solving Floating Alias Ambiguity):**
   Existing adapters (e.g. `gemini-stt.ts`, `dashscope-fun-asr.ts`, `openai-whisper-http.ts`) often copy floating `modelName` into `modelVersion` (e.g. `payload.modelVersion || this.modelVersion`). Every capture/run therefore strictly separates:
   - `requested_model_alias`: configured model alias (e.g. `gemini-2.5-flash`, `fun-asr-realtime`, `qwen3-asr-1.7b`).
   - `pinned_model_revision`: explicit dated/pinned version when configured or pre-resolved from Kiwy local weight manifest (e.g. `MAI-Transcribe-2.5@2025-10-15`, `qwen3-asr-1.7b@<sha>`), else `NULL`.
   - `observed_model_revision`: **ONLY** populated from an actual provider response payload field (`payload.modelVersion` — NEVER falling back to `this.modelVersion` alias!). When absent from the response, `observed_model_revision = NULL`. If samples within a single run observe multiple distinct non-null revisions, `eval_runs.observed_revision_state = 'mixed'` (with `observed_revisions_json`) and the run is NEVER reported as a single exact revision.
3. **Separating Capture Trust (`identity_trust`) from Target Revision Match (`RevisionMatch`):**
   - **`identity_trust` (`'verified' | 'inferred' | 'unverified'`)** describes the capture's own provenance:
     - `'verified'`: all wire-affecting fields of `CaptureWireIdentity` come from trusted v8 runtime provenance AND `(pinned_model_revision IS NOT NULL OR observed_model_revision IS NOT NULL)`.
     - `'inferred'`: new v8 captures on unpinned floating aliases with `observed_model_revision = NULL`, OR migrated v7 runs corroborated by `config_fingerprint` / `rawPayload` / `env_snapshot` (v7 runs NEVER auto-promote to `'verified'`).
     - `'unverified'`: uncorroborated legacy runs (preserved 100% under Guarantee A; permanently excluded from automatic cross-run reuse).
   - **`RevisionMatch` (`'exact' | 'floating_unresolved' | 'mismatch'`)** compares a candidate capture against the **new target request's resolved revision**:
     - When the target has a concrete `targetRevision` (via `pinned_model_revision` or trusted pre-resolved local weight SHA):
       - `'exact'` **iff** `(capture.observed_model_revision ?? capture.pinned_model_revision) === targetRevision` (and capture does not belong to a `'mixed'` revision mismatch).
       - `'mismatch'` whenever capture's observed/pinned revision differs from `targetRevision` (e.g. historical observed `A` vs target pinned/pre-resolved `B`) → **mandatory cache miss!**
     - When the target is an unresolvable floating cloud alias (`targetRevision === NULL`):
       - `'floating_unresolved'` → **NEVER enters default strict cross-run reuse!** Allowed ONLY under explicit opt-in floating/inferred cache policy (`--allow-floating-cache` / `--allow-inferred-cache`, optionally bounded by `--max-inferred-age-days`), preventing silent alias drift from hiding behind an older observed revision.
     - Same-run `evaluate` (`Guarantee A`) always incurs **0 ASR** regardless of `RevisionMatch`.

---

### 2.2 Axis 2 — Immutable Suite Revisions (`suite_revisions`) & Write-Once Capture Lineage

#### 2.2.1 Immutable Suite Revisions (Collision-Free Logical + Content Identity)

Two different suites or external repos may share identical expanded sample contents. Therefore `suite_revisions` separates **logical revision identity** from **shared content digest**:
- `expanded_content_digest`: full SHA-256 of the recursively expanded canonical sample list (incorporating every `sourceRef` target's audio, GT, alignments, entities, probe contracts, and tags).
- `suite_revision_id` (PK): full SHA-256 of `canonicalJson({ datasetId, sourceOriginId, expandedContentDigest })` — **two suites with different `dataset_id` or `source_origin_id` NEVER collide even when their sample content is identical!**
- **Decomposed Sub-Digests** stored on every `suite_revisions` row: `audio_digest`, `invoke_gt_digest` (`language`, `is_non_speech`, `expectedScript`), `text_gt_digest` (`ref_formatted`, `ref_spoken`, `probe_contract`), `entity_itn_digest` (`entities`, `itn_spans`), `alignment_digest` (`word_alignments`, `alignment_meta`, `speech_onset_ms`, `speech_offset_ms`), `diarization_gt_digest` (`speaker_turns`), `slice_meta_digest` (`tier`, `tags.*`), plus `source_revisions_json` (`composedFrom` map).
- **Deduplicated Sample Snapshots:** `sample_snapshots(sample_snapshot_sha256 PK, payload_zstd BLOB)` + `suite_revision_samples(suite_revision_id, sample_id, ordinal, audio_sha256, is_non_speech, sample_snapshot_sha256)`.
- **Historical Revision Recovery (`historical_revision_verified` vs `legacy_selection_only` vs `drifted_legacy`):**
  Because v7's `selected_samples_sha256` (`sha256(datasetId:manifestSha256:orderedIds)`, `loader.ts:625`) did NOT cover expanded `sourceRef` targets, canonical source revisions, raw WAV hashes, external `source_origin_id`, or immutable GT (and could be rewritten by `rescore`), matching v7 `selected_samples_sha256` alone **NEVER** proves historical revision identity! Migration therefore distinguishes three `suite_provenance` states:
  - `'exact'` (`historical_revision_verified`): all new v8 runs, plus any legacy run whose historical audio hashes, effective GT, and (for composed/focus suites) recursive canonical source revisions are cryptographically verified.
  - `'legacy_selection_only'`: v7 `selected_samples_sha256` matches current suite selection (including the `69` legacy Focus runs), but expanded `sourceRef` / WAV / historical GT invariance cannot be proven. Binds `suite_revision_id = NULL` (recording `advisory_suite_revision_id` only), preserves all v7 persisted scores & traces for replay, blocks automatic cross-run cache reuse, and reports `missing_historical_input` for historical GT-dependent recomputation unless the user explicitly runs revision-aware re-evaluation against the current `suite_revision_id` (§5.1).
  - `'drifted_legacy'`: v7 `selected_samples_sha256` does not match current suite (`3` runs in baseline audit); `suite_revision_id = NULL`, all v7 scores & traces preserved losslessly.

#### 2.2.2 Adapter Wire Identity (`ResolvedCaptureRequest`) — Separating Audit vs Cache Key

Each `AsrModelAdapter` implements a pure method `resolveCaptureRequest(sampleMeta, invokeConfig, effectiveHotwords)` returning **two cleanly separated structures**:

```ts
/** Fields that actually affect the ASR provider's wire request / output. Hashed into request_fingerprint! */
export interface CaptureWireIdentity {
  schemaVersion: 'capture-wire-v1'
  providerId: string
  requestedModelAlias: string
  pinnedModelRevision: string | null
  adapterRevision: string
  mode: EvalMode
  audioSha256: string
  sampleRate: 8000 | 16000
  effectiveLanguage: string | null            // per-sample resolved lang (incl. forceSampleLocale & non-speech branch)
  effectiveBiasPayloadHash: string            // 'none' or sha256(adapter-canonicalized/truncated wire bias payload!)
  effectiveOptionsHash: string                // style, itn, vadMode, chunkMs, extraParams (no concurrency/timeout)
  requestedOutputFeatures: readonly string[]  // sorted, e.g. ['diarization', 'word_timestamps'] (respects mutual exclusions!)
  replayProtocolVersion: string               // 'batch-v1' | 'stream-v1'
}

/** Audit / lineage fields stored alongside the capture, NOT hashed into request_fingerprint! */
export interface CaptureRequestProvenance {
  requestedVocabId: string
  requestedBiasHash: string                   // hash of pre-truncation sample-bucketed hotwords
  effectiveBiasTermCount: number
  truncatedTermCount: number
}
```

- **`request_fingerprint = sha256(canonicalJson(CaptureWireIdentity))`**.
- **Critical Reuse Win:** `requestedBiasHash` is stored for audit & UI transparency, **NOT hashed into `request_fingerprint`**! If Glossary v1 and Glossary v2 have identical first 200 terms and differ only at term #201 on a 200-term-capped provider (`azure-mai-2`), both produce the **exact same `effectiveBiasPayloadHash` → exact same `request_fingerprint` → 1 ASR capture reused across both cells**, while each target retains its own `requestedVocabId` & `requestedBiasHash` provenance!

#### 2.2.3 Write-Once Immutable Captures, Safe `--resume`, & Explicit Missing-Trace Support

1. **Write-Once Immutable Artifact Path Rule (Fixing `--resume` Overwrite Bug):**
   - Once published into `captures`, a trace file on disk is **permanently immutable (write-once)**.
   - New v8 captures write to an unshared staging temp path (`~/.speedo/runs/<run_id>/traces/.tmp/<sample_id>.<attempt_uuid>.tmp`) and atomically `rename()` on completion to an immutable capture-addressed path `~/.speedo/captures/<provider_id>/<capture_id>.(batch.json|stream.jsonl)` (or run-local `<sample_id>.<capture_id>.batch.json`).
   - Migrated legacy traces remain untouched in-place at `~/.speedo/runs/<run_id>/traces/<sample_id>.(batch.json|stream.jsonl)` and are treated as strictly read-only.
   - **`--resume` Semantics in v8:** Resuming an incomplete/failed run NEVER overwrites an existing published trace file! Already-bound valid captures stay linked; failed/missing samples write to a brand-new `capture_id` artifact and atomically rebind `run_sample_captures(run_id, sample_id) → new_capture_id`. Any other derived run B still pointing to an earlier `capture_id` keeps its exact original trace & `trace_sha256` 100% intact!
2. **Explicit Missing-Trace Evidence in `run_sample_captures`:**
   - `run_sample_captures` stores `evidence_status TEXT CHECK (evidence_status IN ('bound', 'missing_trace', 'missing_historical_input'))` and `capture_id TEXT NULL REFERENCES captures(capture_id) ON DELETE RESTRICT` (with `CHECK ((evidence_status = 'bound' AND capture_id IS NOT NULL) OR (evidence_status != 'bound' AND capture_id IS NULL))`).
   - This losslessly migrates all `1,668` missing-trace rows from the excluded streaming failed run without inventing fake capture records!
3. **FK-Safe Run Deletion, Capture Ownership & Frozen Provenance (`origin_run_id` + `owner_run_id`):**
   - `captures` separates `origin_run_id TEXT NOT NULL` (immutable audit string, no FK) from `owner_run_id TEXT REFERENCES eval_runs(run_id) ON DELETE SET NULL`, AND **freezes cross-run reuse provenance onto each capture at insert time** (`source_suite_provenance`, `source_vocab_bucket_provenance`) so `canReuseCaptureForNewRun()` NEVER needs to join back to a potentially deleted source run!
   - **Exact FK-Safe `BEGIN IMMEDIATE` Run-Deletion Sequence** (honoring non-deferred `PRAGMA foreign_keys = ON` on `eval_cells`!):
     1. Inspect affected `eval_cells`, `run_sample_captures`, and capture reference counts (`ref_count > 1` = shared). If shared captures exist and `--rehome-captures` is NOT passed → abort before mutating anything and list dependent derived `run_id`s.
     2. **FIRST** re-elect or delete affected `eval_cells` rows pointing to `active_run_id = runId` (releasing the composite FK to `eval_runs` before deleting the run!).
     3. `DELETE FROM run_sample_captures WHERE run_id = ?` (releasing `ON DELETE RESTRICT` on exclusive captures).
     4. Re-check remaining `run_sample_captures` ref counts for captures where `owner_run_id = runId`: delete exclusive captures (`ref_count === 0`) and enqueue their `trace_locator`s for retryable post-commit file GC; for shared captures (`ref_count > 0`), set `owner_run_id = NULL` (immutable file & frozen provenance stay intact for derived runs!).
     5. `DELETE FROM eval_runs WHERE run_id = ?` (cascades `run_dimension_results`, `sample_scores`, `sample_score_blobs`, `model_excluded_runs`).
     6. Commit (`PRAGMA foreign_key_check` clean), then execute retryable post-commit artifact file GC.
4. **Raw Outcome, Streaming Capture Admission & Throughput Honesty:**
   - `captures.raw_call_status` records provider transport outcome strictly: `'ok_text' | 'ok_empty' | 'timeout' | 'error'`.
   - **Streaming Capture Finalization & Cache Admission Sequence (Preventing Saturated-Run Pollution!):**
     ```
     capture persisted (is_cache_eligible = 0, pending finalization)
       → parent streaming run finishes all samples & evaluates loopLag.p99Ms (>5ms) & lateChunkPct (>2%)
       → parent run finalized (status = 'completed' vs 'harness_saturated')
       → per-capture streaming trace verified (session_open + eos_sent + session_close, monotonic recvOffsetMs, matching replayProtocolVersion, valid raw_call_status)
       → ONLY if parent status === 'completed' (NOT 'harness_saturated') AND trace verified → publish is_cache_eligible = 1!
     ```
     Migrated captures belonging to `harness_saturated` runs (including the `128` `ok` samples in the 2 live saturated runs) are permanently persisted with `is_cache_eligible = 0` — replayable under Guarantee A, **0 default cross-run cache hits**.
   - `speed_throughput.rtfx_throughput` is `NULL` (`throughput_provenance = 'not_measured_derived'`) on `derived_cache`/`hybrid_cache` runs; `rebound_same_experiment` inherits its parent run's exact `batch_wall_ms` & `throughput_provenance`; legacy `derivedComposed` runs retain their historical estimated value tagged `throughput_provenance = 'estimated_legacy'` (excluded from true throughput rankings).

---

### 2.3 Axis 3 — Content-Addressed `vocab_versions` & Per-Run Provenance

To eliminate the PK collision between `legacy_flat_inferred` and `exact` glossaries that happen to share identical ordered terms without language tags (25 real runs in baseline audit!):

1. **`vocab_versions` is Strictly Pure Content-Addressed (NO mutable provenance column!):**
   - `content_sha256` (full 64-hex SHA-256):
     ```ts
     sha256(JSON.stringify({
       schema: 'vocab-v1',
       terms: normalizedOrderedTerms,
       langBuckets: hasLangTags ? normalizedOrderedTerms.map((t) => [...sortedLangTagsFor(t)]) : null,
     }))
     ```
   - `vocab_id` (PK): `'none'` | `'glos:' + datasetId + ':' + contentSha256` | `'custom:' + contentSha256` | `'mix:' + datasetId + ':' + contentSha256`.
   - Preserves `version_tags_json` (multiple semver labels sharing identical content), `model_used` (all 23 legacy `dataset_glossaries` rows incl. DB-only glossaries!), `source`, `summary`, `terms_json`, `entries_json`, `has_lang_buckets`, `is_active_for_suite`.
2. **Bucket Provenance Lives on `eval_runs` (`vocab_bucket_provenance`), NOT `vocab_versions`:**
   - `eval_runs.vocab_bucket_provenance CHECK IN ('none', 'exact', 'legacy_flat_inferred')`:
     - `'none'` when `vocab_id = 'none'` (100% unambiguous).
     - `'exact'` ONLY on new v8 runs (which freeze the exact `vocab_versions` snapshot BEFORE invocation and record per-sample `effectiveBiasPayloadHash` in `captures`) — or legacy runs corroborated by BOTH Git history AND matching runtime evidence (Git commit timestamps alone NEVER unilaterally elevate a run to `'exact'` because working trees may contain uncommitted edits!).
     - `'legacy_flat_inferred'` on all migrated v7 runs with non-empty `hotwords[]`, even when flat terms happen to match today's no-lang disk glossary! Both historical and new v8 runs can safely reference the same `vocab_versions` row with **zero PK collision**, while `eval_runs.vocab_bucket_provenance` accurately gates reuse & comparability disclosures!
3. **Fixed Evaluation Target Lexicon for Paired Vocab Lift:**
   - Standalone `entity_biasing` (`entity_biasing@v2`) evaluates strictly against the suite revision's fixed `groundTruth.entities` + `probeContract.distractorTerms`.
   - Paired **Vocab Lift** (`POST /api/cube/vocab-lift`) evaluates BOTH Arm A (`none`) and Arm B (`V_target`) on the exact same fixed target lexicon `L = V_target.terms` (and distractors `V_target \ ref`) over existing bound captures — **0 ASR calls**, identical denominators!
4. **Unsupported Biasing:** When `!capabilities.supportsContextualBiasing`, `(model_variant, suite, vocab_id != 'none')` resolves as `captureState = 'not_applicable'` (`unsupported_vocab`).

---

### 2.4 Axis 4 — Shared Intermediate Facts (`F1–F3`), 14 Independent Dimensions & Normative Reducers

#### 2.4.1 Versioned Shared Intermediate Facts (`F1–F3`)

| Fact ID | Versioned Contents | Exact Fact Input Digest Dependencies | Artifact Ownership |
| :--- | :--- | :--- | :--- |
| **`F1` (`ParsedHypothesis`)** | `rawText`, `words[]`, `speakerTurns[]`, `rawCallStatus`, `wallElapsedMs`, `engineDecodeMs` | `capture_id`, `trace_sha256`, `f1_parser_version` | Read-only from `TraceResolver` |
| **`F2` (`NormalizedAlignment`)** | `refNormUnits`, `hypNormUnits`, `normAlign`, `fmtAlign`, `tradSimpDiffCount` | `F1.digest`, `normalizer_version`, `suite.text_gt_digest`, `suite.invoke_gt_digest`, `f2_version` | Owns `sample_score_blobs.alignment` |
| **`F3` (`StreamTimeline`)** | `ttftMs`, `wordTimings[] (wfc, stable)`, `endpointLatencyMs`, `prematureCutoff`, `neNorm`, `neFmt` | `F1.digest`, **`normalizer_version`** (used by `stream-analyzer.ts:34`!), `suite.alignment_digest`, `suite.invoke_gt_digest`, `f3_version` | Owns `sample_score_blobs.wordTimings` |

#### 2.4.2 Result Digest & Downstream Staleness (Fixing Non-Deterministic Judge Flips)

Every `run_dimension_results` row stores BOTH **`input_fingerprint`** AND **`result_digest`** (SHA-256 of canonical per-sample + slice outputs of that dimension):
- Downstream dimension `input_fingerprint` hashes:
  1. `capture_binding_digest` (sorted `(sample_id, capture_id, evidence_status)`)
  2. Required `F1/F2/F3` fact digests
  3. Required `suite_revisions` sub-digests
  4. **Upstream required dimensions' `result_digest`s** (NOT merely upstream `input_fingerprint`!)
  5. `evaluator_version` + `(judge_model, prompt_version)` + evaluator config hash
- **Consequence:** If a user force-recomputes `semantic_accuracy` with the same judge model/prompt and an LLM verdict flips `critical → equivalent`, `semantic_accuracy.result_digest` changes → `audio_arbitration` automatically detects mismatch and transitions to `stale`!

#### 2.4.3 Normative 14-Dimension & Sub-Metric Reducer Specification

> **Exact Eligibility Alignment With `engine.ts:834-890`:**
> - `valid_all`: `raw_call_status ∈ {'ok_text', 'ok_empty'}` (excludes `timeout`, `error`, `missing_trace`).
> - `valid_speech`: `valid_all AND is_non_speech = 0`.
> - `valid_speech_ok`: `raw_call_status === 'ok_text' AND is_non_speech = 0` (non-empty speech).
> - `valid_non_speech`: `valid_all AND is_non_speech = 1`.

| # | `DimensionId` | Cost | Deps (Facts; Dims; Suite Digests) | Sub-Metrics (`MetricId` key · Domain · Dir · Eligibility · Exact Reducer & Zero-Denom Rule) |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `rule_mer` | `cpu` | `F2`; —; `text_gt`, `invoke_gt` | `norm_mer` (`[0,+∞)↓`, `valid_speech & norm_n>0`, `ratio_of_sums (ΣS+ΣD+ΣI)/ΣN`, `NULL` if `ΣN=0`); `sub_rate`, `ins_rate` (`[0,+∞)↓`, `ratio_of_sums`); `del_rate` (`[0,1]↓`, `ratio_of_sums`); `script_folded_mer` (`[0,+∞)↓`, `ratio_of_sums`); `trad_simp_diff_count` (`[0,+∞)↓`, sum) |
| 2 | `semantic_accuracy` | `llm_text` | `F2`; `rule_mer`; `text_gt`, `invoke_gt` | `sem_mer_text` (`[0,+∞)↓`, `valid_speech & norm_n>0`, `ratio_of_sums Σ(sem_err_i·N_i)/ΣN_i`); `critical_error_rate` (`[0,1]↓`, `ratio_of_sums crit/elig`); `semantic_waived_rate` (`[0,1]↑`, `ratio_of_sums waived/nonzero_judged`); `suspected_dirty_gt_count` (`count`, pure text; legacy rows recover from `semantic_judgments` or tag `dirty_gt_provenance='legacy_mixed_with_arb'`) |
| 3 | `audio_arbitration` | `multimodal_audio` | `F1`; `semantic_accuracy`, `hallucination_safety`; `audio`, `text_gt`, `invoke_gt` | `arb_sem_mer` (`[0,+∞)↓`, **full `valid_speech & norm_n>0` population**: applies audio override on arbitrated speech clips and retains pure `semantic_accuracy` score on all un-arbitrated speech clips; equals `sem_mer_text` when `speech_candidate_count=0`); `arb_delta_sem_mer` (`(-∞,+∞)`); `arb_critical_error_rate` (`[0,1]↓`); `arb_false_emission_rate` (`[0,1]↓`, `valid_non_speech` with audio override); `arbitrated_count`, `candidate_count`, `candidate_sample_ids_digest` |
| 4 | `format_itn` | `cpu` | `F2`; —; `text_gt`, `entity_itn`, `invoke_gt` | `fmt_mer` (`[0,+∞)↓`, `valid_speech & fmt_n>0`, `ratio_of_sums`); `punct_f1` (`[0,1]↑`, `f1_counts 2tp/(2tp+fp+fn)`); `itn_fspr` (`[0,1]↑`, `ratio_of_sums itn_hits/itn_total`). Applicable when `capabilities.outputsFormattedText`. |
| 5 | `entity_biasing` | `cpu` | `F2`; `rule_mer`; `entity_itn`, `text_gt` | `entity_fnr` (`[0,1]↓`, `valid_speech & ent_total>0`, `ratio_of_sums`); `b_wer` (`[0,+∞)↓`, `valid_speech`, **strictly fixed `groundTruth.entities`**, `ratio_of_sums`); `u_wer` (`[0,+∞)↓`, `ratio_of_sums`); `distractor_fp_count` (`count`, **strictly fixed `probeContract.distractorTerms`**). *(Legacy v7 hotword-fallback B-WER preserved under `entity_biasing@legacy-v7-hotword-fallback` and marked `stale` under `entity_biasing@v2`!)* |
| 6 | `completeness_tail` | `cpu` | `F2`, `F3?`; `rule_mer`; `text_gt`, `alignment?` | `tail3_exact_match_rate` (`[0,1]↑`, `valid_speech & tail3_eligible`, `ratio_of_sums`); `del_rate` (`[0,1]↓`, `valid_speech & norm_n>0`, `ratio_of_sums`); `premature_cutoff_rate` (`[0,1]↓`, **numerator: `prematureCutoff > 0`; denominator: `endpoint_or_cutoff_observed`** i.e. `valid_speech_ok` streaming samples with `endpointLatencyMs !== null || prematureCutoff > 0`, matching `engine.ts:897`!, `NULL` if denom `0`); `post_gap_survival_rate` (`[0,1]↑`, `ratio_of_sums`) |
| 7 | `hallucination_safety` | `cpu` | `F1`, `F2`; `rule_mer`; `invoke_gt`, `text_gt` | `false_emission_rate` (`[0,1]↓`, `valid_non_speech`, `ratio_of_sums fe/non_speech_valid`, `NULL` if `0` non-speech); `looping_rate` (`[0,1]↓`, **`valid_all`** matching `engine.ts:839`, `ratio_of_sums`); `excess_ins_rate` (`[0,+∞)↓`, `max(0, ins_rate - 0.05)`); `bg_leakage_hits` (`count`) |
| 8 | `reliability_ops` | `cpu` | `F1`; —; `invoke_gt` | `failure_rate` (`[0,1]↓`, **numerator: `timeout + error + missing_trace`; denominator: `selected_all`**, `NULL` if `0`); `empty_rate` (`[0,1]↓`, **numerator: `empty_valid_speech` (`valid_speech & raw_call_status='ok_empty'`); denominator: `selected_speech`** matching `engine.ts:829, 1092`!, `NULL` on pure non-speech suites where `selected_speech = 0`) |
| 9 | `speed_throughput` | `cpu` | `F1`; —; `audio`, `invoke_gt` | `rtfx_sample_p50`, `rtfx_sample_p95`, `wall_p50_ms`, `wall_p95_ms` (`[0,+∞)`, **`valid_speech & wall_elapsed_ms > 0`** matching `engine.ts:869`, `exact_quantile_pool`); `rtfx_engine` (`[0,+∞)↑`, **`valid_speech & engine_decode_ms > 0`**, `ratio_of_sums Σengine_audio_dur_ms/Σengine_decode_ms`); `rtfx_throughput` (`[0,+∞)↑`, run-scoped `Σok_audio_dur_ms/batch_wall_ms`, `NULL` on derived/hybrid, tagged `throughput_provenance`) |
| 10 | `streaming_latency` | `cpu` | `F3`; —; `alignment`, `invoke_gt` | `stable_p50/p90/p95/p99_ms`, `wfc_p50/p90/p95_ms` (**`(-∞,+∞)↓`**, `valid_speech_ok` **word pool** matching `engine.ts:882`, `exact_quantile_pool`); `ttft_p50/p90/p95/p99_ms`, `endpoint_p50/p95_ms` (**`(-∞,+∞)↓`**, `valid_speech_ok` sample pools); `revision_lag_p50_ms` (`stable_p50 - wfc_p50`). Applicable on `mode === 'streaming'`. |
| 11 | `streaming_stability` | `cpu` | `F3`; —; `invoke_gt` | `ne_normalized_mean`, `ne_formatted_mean` (`[0,+∞)↓`, `valid_speech_ok`, `arithmetic_mean`); `format_churn_mean` (`(-∞,+∞)`, `ne_fmt - ne_norm`). Applicable on `mode === 'streaming'` & `capabilities.supportsPartials`. |
| 12 | `word_timestamps` | `cpu` | `F1`, `F2`; `rule_mer`; `alignment`, `text_gt` | `wbe_mae_ms` (`[0,+∞)↓`, `valid_speech`, `arithmetic_mean Σabs_err_ms/Σmatched`); `wts_f1_100ms` (`[0,1]↑`, `f1_counts {tp100, ref_all, hyp_all}`); `wts_f1_50ms`, `wts_f1_20ms` (`[0,1]↑`, **separate `f1_counts {tp20, tp50, ref_fine, hyp_fine}`** restricted to `mfa_gold` clips matching `engine.ts:942`). Per-sample check: `'word_timestamps' ∈ requestedOutputFeatures` & `wordAlignments.length > 0`. |
| 13 | `speaker_diarization` | `cpu` | `F1`; —; `diarization_gt`, **`invoke_gt`** (`language` per `engine.ts:601`!) | `cp_wer`, `tcp_wer` (`[0,+∞)↓`, `valid_speech`, `arithmetic_mean`). Per-sample check: `'diarization' ∈ requestedOutputFeatures` & `speakerTurns` GT present. |
| 14 | `script_contract` | `cpu` | `F1`, `F2`; `rule_mer`; `text_gt`, `audio`, `invoke_gt` | `probe_pass_rate` (`[0,1]↑`, `ratio_of_sums`); `script_purity_mean` (`[0,1]↑`, `arithmetic_mean`); `cjk_spacing_anomalies`, `forbidden_translation_hits` (`count`); `compound_split_rate` (`[0,1]↓`, `ratio_of_sums`); `verbatim_mer_mean`, `clean_mer_mean` (`[0,+∞)↓`, `arithmetic_mean`); `longform_mer_degradation` (`(-∞,+∞)`, `grouped_structural` matching `specialist-metrics.ts:284`). |

#### 2.4.4 Audio Arbitration Canonical Cache & Complete Overlay Semantics

- **Canonical Cache Key (`audio_arb_payload_hash`):** Hashes ALL inputs consumed by `buildDecision2SttPayload()` (`audio-arbitrator.ts:96`): `(audio_sha256, ref_gt_hash, hyp_raw_hash, language, is_non_speech_fixture, rule_norm_mer_pct_rounded, judge_model, prompt_version)`. Fixing `is_non_speech`, `language`, or `normalizer` automatically invalidates stale audio verdicts!
- **Partial & Complete Overlay Rules:**
  - `arb_sem_mer` ALWAYS aggregates over the full `valid_speech & norm_n > 0` population: arbitrated speech clips use the audio override; un-arbitrated clips (both non-disputed and pending-disputed) use their pure `semantic_accuracy` score.
  - `audioArbPolicy`:
    - `'prefer_available'` *(default on `umer_standard` — exact v7 parity)*: uses `arb_sem_mer` when `arbitrated_count > 0`, else `sem_mer_text`.
    - `'text_only'`: always uses `sem_mer_text`.
    - `'require_complete'`: verifies **exact set-membership coverage** (every `sampleId` in the current candidate set has a valid audio arbitration matching its current `audio_arb_payload_hash`!). When `candidate_set` is empty, resolves cleanly as complete with `arb_sem_mer = sem_mer_text`.
  - **Comparability Guard:** When comparing two runs under `prefer_available` and their arbitration coverage differs (e.g. Run A has partial audio overrides while Run B has none), `CompareRuns` emits an explicit comparability warning (and blocks strict statistical claim unless switched to `text_only` or both achieve `require_complete`).

---

## 3. Composite Weighting Engine: UMER, Scorecard & Generalized Bootstrap

### 3.1 Weighted Error Rate (`UMER`, `%`, domain **`[0, +∞)`**, lower is better)

$$\text{UMER}(P) = \text{round}_6\!\left(\frac{\sum_{m \in P_{\text{active}}} w_m \cdot e_m}{\sum_{m \in P_{\text{active}}} w_m}\right)$$

- **Zero per-term clipping** (unbounded `[0, +∞)` preserved through weighting; rounded once at final output to 6 decimals). Display accuracy clips solely at presentation: $\text{Acc \%} = \text{round}_2(\max(0, 1 - \text{UMER}) \times 100)$.
- Each term binds to ONE fixed `MetricId` (no silent `b_wer → entity_fnr` or `stable_p90 → ttft_p50` fallback!).
- Built-in UMER Presets: `umer_standard` (`0.40 rule_mer.norm_mer + 0.60 effective_sem_mer`, `prefer_available`), `umer_text_only` (`0.40 + 0.60`, `text_only`), `umer_literal` (`1.00 rule_mer.norm_mer`), `umer_semantic` (`0.20 + 0.80`), `umer_production` (`0.25 rule_mer.norm_mer + 0.45 effective_sem_mer + 0.15 format_itn.fmt_mer + 0.15 entity_biasing.entity_fnr`), plus user `custom:*`.

### 3.2 Normalized Quality Scorecard (`0–100` / `0–5`, higher is better)

Every component curve explicitly handles missingness (**never** silently coalescing `pending`/`failed` to `0`!) and signed latencies (`v <= bestTarget` clamps cleanly to `100`):

- **Curve Definitions (`0–100`; divide by `20` for `0–5`):**
  - `curve_umer`: `clamp(0, 100, (1 - v * 2.5) * 100)`
  - `curve_fmt_mer`: `clamp(0, 100, (1 - v * 2.0) * 100)`
  - `curve_del_rate`: `clamp(0, 100, (1 - v * 3.0) * 100)` · `curve_cutoff`: `clamp(0, 100, (1 - v * 2.5) * 100)` (separate terms so batch suites exclude `curve_cutoff` cleanly as `structural_na` without `?? 0`!)
  - `curve_tail`: `clamp(0, 100, v * 100)` · `curve_entity`: `clamp(0, 100, (1 - v * 1.5) * 100)`
  - `curve_false_emission`: `clamp(0, 100, (1 - v * 2.0) * 100)` · `curve_looping`: `clamp(0, 100, (1 - v * 3.0) * 100)` · `curve_excess_ins`: `clamp(0, 100, (1 - v * 3.0) * 100)` (separate sub-terms so suites with `0` non-speech clips cleanly mark `curve_false_emission` as `structural_na` instead of `?? 0`!)
  - `curve_failure_rate` (`reliability_ops.failure_rate`): `clamp(0, 100, (1 - fail * 4.0) * 100)` · `curve_empty_rate` (`reliability_ops.empty_rate`): `clamp(0, 100, (1 - empty * 2.5) * 100)` (split into two independent terms so pure non-speech suites mark `curve_empty_rate` cleanly as `structural_na` and renormalize via the cohort mask, while `curve_failure_rate` still scores normally!)
  - `curve_rtfx_sample`: `clamp(0, 100, (Math.log(1 + Math.max(0, v)) / Math.log(26)) * 100)`
  - `curve_ttft_p50`: `linear(v, <=250ms→100, >=2000ms→0)` · `curve_stable_p90`: `linear(v, <=500ms→100, >=3500ms→0)` · `curve_endpoint_p95`: `linear(v, <=600ms→100, >=3000ms→0)` (all accept signed `(-∞, +∞)` inputs!)
  - `curve_ne_norm`: `clamp(0, 100, (1 - v * 2.0) * 100)` · `curve_wbe_mae`: `clamp(0, 100, (1 - v / 250) * 100)` · `curve_cp_wer`: `clamp(0, 100, (1 - v * 2.0) * 100)` · `curve_probe_pass`: `clamp(0, 100, v * 100)`

- **Complete Built-In Scorecard Preset Weight Tables (Every Preset Sums Strictly to `1.00`, Max Nesting Depth 1, Acyclic):**

| Curve / Term | `scorecard_batch_default` | `scorecard_streaming_agent` | `scorecard_meetings` | `scorecard_redline` |
| :--- | :---: | :---: | :---: | :---: |
| `curve_umer` (`umer_standard`) | `0.24` | `0.20` | `0.25` | `0.25` |
| `curve_fmt_mer` | `0.12` | `0.06` | `0.12` | — |
| `curve_del_rate` / `curve_cutoff` | `0.10` / — | `0.06` / `0.06` | `0.08` / — | `0.10` / `0.05` |
| `curve_tail` | `0.08` | `0.06` | `0.05` | — |
| `curve_entity` | `0.12` | `0.08` | `0.16` | — |
| `curve_false_emission` / `curve_looping` / `curve_excess_ins` | `0.04` / `0.03` / `0.03` | `0.03` / `0.03` / `0.02` | `0.04` / `0.03` / `0.02` | `0.24` / `0.10` / `0.06` |
| `curve_failure_rate` / `curve_empty_rate` | `0.06` / `0.04` | `0.05` / `0.03` | `0.04` / `0.03` | `0.14` / `0.06` |
| `curve_rtfx_sample` | `0.08` | — | — | — |
| `curve_ttft_p50` / `curve_stable_p90` / `curve_endpoint_p95` | — | `0.06` / `0.10` / `0.06` | — | — |
| `curve_ne_norm` | — | `0.10` | — | — |
| `curve_cp_wer` (`unsupportedPolicy: 'penalize_zero'`) | — | — | `0.18` | — |
| `curve_probe_pass` | `0.06` | — | — | — |
| **Total** | **`1.00`** | **`1.00`** | **`1.00`** | **`1.00`** |

*(A separate test-only helper verifies v0.3 `model-scorecard.state.ts` regression without conflicting with the new v8 presets.)*

### 3.3 Cohort Comparability, Macro vs Micro Aggregation & Mixed-Eligibility Bootstrap

1. **Four Distinct Absence Causes:** `structural_na` (suite property, safely removed once into a fixed `cohort_effective_weights` shared by all models on that suite), `capability_unsupported` (`'exclude_from_strict_rank'` on UMER; `'penalize_zero'` on capability Scorecards like `scorecard_meetings`), `capture_incomplete`, and `dimension_pending_or_stale` (`strict` default segregates incomplete/stale cells; opt-in `allow_provisional` shows dimmed badges; zero remaining weight → `'unmeasured'`).
2. **Cross-Suite Order of Operations:**
   - **`macro_suite_equal` *(default)*:** Compute `Composite(suite)` per suite first (under each suite's fixed cohort mask), then take unweighted mean across all cohort suites (`cohortMode = 'full_cohort'` requires `100%` of active lens suites to enter primary standings; partial-coverage models appear below with `k/N` badge).
   - **`micro_pooled` *(opt-in)*:** Pool mergeable component reducers across cohort suites first (and read exact sample/word pools in `@speedo/core` for `exact_quantile_pool` metrics!), then apply composite formula.
3. **Mixed-Eligibility Paired Cluster Bootstrap (Fixing Speech + Non-Speech Composites!):**
   - **Never** intersect per-component sample eligibility! (e.g. `0.70 Rule MER + 0.30 False Emission Rate` has disjoint speech and non-speech subsets and MUST work cleanly!)
   - **Exact Algorithm:**
     1. Build the **paired full observation universe**: pair by `sample_id` when `suite_revision_id` matches; for cross-revision pairing with duplicate `audio_sha256` (61 groups in live DB), pair first by `(sourceRef || sample_id)`, then deterministically by `(audio_sha256, ordinal_within_audio_sha)` with explicit disclosure.
     2. Group paired observations into clusters by `speakerId` (falling back to `sample_id` for missing/singleton speakers), seeded deterministically from `sha256(runA + runB + targetSpec)`.
     3. For each replicate `b ∈ 1..2000`: resample `K` paired clusters with replacement → pass the resampled full observation list to **each component dimension's own `Reducer` filtered by that component's own eligibility mask** → combine component outputs via the composite formula → record `Δ_b = score_B - score_A`.
     4. Drop replicates where any active component has zero denominator in either arm; return `{ supported: false, reason: 'insufficient_support' }` if `>5%` drop or `K < 10`.
     5. **Mandatory Point-Estimate Invariant:** Running the identical pipeline on the unresampled paired universe MUST match the Compare page's displayed metric delta to `1e-12`!
   - Explicitly returns `{ supported: false, reason }` for `rtfx_throughput` (`n=1` run-level observation), unpaired cross-suite runs, and mismatched `audio_arbitration` coverage under `prefer_available`.

---

## 4. Storage Schema (`EVAL_DB_SCHEMA_VERSION = 8`) & Verification Plan

### 4.1 Canonical v8 DDL (`~/.speedo/eval.sqlite`)

Fresh installs and v7→v8 upgrades execute the **exact same table DDL** (asserted by automated `sqlite_master` equivalence tests):

```sql
CREATE TABLE model_variants (
  variant_id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers(provider_id),
  mode TEXT NOT NULL CHECK (mode IN ('batch', 'streaming')),
  is_default_variant INTEGER NOT NULL DEFAULT 1 CHECK (is_default_variant IN (0, 1)),
  profile_json TEXT NOT NULL,
  profile_sha256 TEXT NOT NULL,
  display_suffix TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE sample_snapshots (
  sample_snapshot_sha256 TEXT PRIMARY KEY,
  payload_zstd BLOB NOT NULL
) WITHOUT ROWID;

CREATE TABLE suite_revisions (
  suite_revision_id TEXT PRIMARY KEY,            -- sha256(dataset_id + source_origin_id + expanded_content_digest)
  dataset_id TEXT NOT NULL REFERENCES datasets(dataset_id),
  source_origin_id TEXT NOT NULL DEFAULT 'builtin',
  suite_kind TEXT NOT NULL CHECK (suite_kind IN ('canonical', 'composed')),
  raw_manifest_sha256 TEXT NOT NULL,
  expanded_content_digest TEXT NOT NULL,
  audio_digest TEXT NOT NULL,
  invoke_gt_digest TEXT NOT NULL,
  text_gt_digest TEXT NOT NULL,
  entity_itn_digest TEXT NOT NULL,
  alignment_digest TEXT NOT NULL,
  diarization_gt_digest TEXT NOT NULL,
  slice_meta_digest TEXT NOT NULL,
  source_revisions_json TEXT,
  sample_count INTEGER NOT NULL,
  speech_sample_count INTEGER NOT NULL,
  non_speech_count INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_suite_rev_dataset ON suite_revisions(dataset_id, created_at DESC);

CREATE TABLE suite_revision_samples (
  suite_revision_id TEXT NOT NULL REFERENCES suite_revisions(suite_revision_id) ON DELETE CASCADE,
  sample_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  audio_sha256 TEXT NOT NULL,
  is_non_speech INTEGER NOT NULL DEFAULT 0,
  sample_snapshot_sha256 TEXT NOT NULL REFERENCES sample_snapshots(sample_snapshot_sha256),
  PRIMARY KEY (suite_revision_id, sample_id)
) WITHOUT ROWID;

-- Pure content-addressed vocab snapshot (NO mutable per-run provenance column!)
CREATE TABLE vocab_versions (
  vocab_id TEXT PRIMARY KEY,                     -- 'none' | 'glos:<ds>:<sha64>' | 'custom:<sha64>' | 'mix:<ds>:<sha64>'
  dataset_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('none', 'suite_glossary', 'custom', 'suite_glossary_plus_custom')),
  semver TEXT NOT NULL DEFAULT '',
  version_tags_json TEXT NOT NULL DEFAULT '[]',
  label TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  term_count INTEGER NOT NULL,
  has_lang_buckets INTEGER NOT NULL DEFAULT 0 CHECK (has_lang_buckets IN (0, 1)),
  terms_json TEXT NOT NULL,
  entries_json TEXT,
  source TEXT NOT NULL CHECK (source IN ('none', 'manual', 'ai', 'legacy_inferred')),
  model_used TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  is_active_for_suite INTEGER NOT NULL DEFAULT 0 CHECK (is_active_for_suite IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_vocab_active_per_suite
  ON vocab_versions(dataset_id) WHERE is_active_for_suite = 1 AND dataset_id IS NOT NULL;
CREATE INDEX idx_vocab_dataset_created ON vocab_versions(dataset_id, created_at DESC);
CREATE INDEX idx_vocab_content_sha ON vocab_versions(content_sha256);

-- eval_runs (canonical v8 table rebuild adds NOT NULL axis & provenance columns):
--   model_variant_id TEXT NOT NULL REFERENCES model_variants(variant_id)
--   requested_model_alias TEXT NOT NULL
--   pinned_model_revision TEXT
--   observed_model_revision TEXT
--   observed_revision_state TEXT NOT NULL DEFAULT 'none' CHECK (observed_revision_state IN ('none', 'single', 'mixed'))
--   observed_revisions_json TEXT                 -- populated when observed_revision_state='mixed'
--   parent_run_id TEXT REFERENCES eval_runs(run_id) ON DELETE SET NULL -- lineage link for re_evaluate_revision runs
--   suite_revision_id TEXT REFERENCES suite_revisions(suite_revision_id) -- NULL for legacy_selection_only / drifted_legacy
--   advisory_suite_revision_id TEXT              -- optional advisory match for legacy_selection_only
--   suite_provenance TEXT NOT NULL CHECK (suite_provenance IN ('exact', 'legacy_selection_only', 'drifted_legacy'))
--   vocab_id TEXT NOT NULL REFERENCES vocab_versions(vocab_id)
--   vocab_bucket_provenance TEXT NOT NULL CHECK (vocab_bucket_provenance IN ('none', 'exact', 'legacy_flat_inferred'))
--   identity_trust TEXT NOT NULL CHECK (identity_trust IN ('verified', 'inferred', 'unverified'))
--   is_full_suite INTEGER NOT NULL CHECK (is_full_suite IN (0, 1))
--   capture_origin TEXT NOT NULL CHECK (capture_origin IN ('fresh', 'hybrid_cache', 'derived_cache', 'rebound_same_experiment', 'rebound_unverified_inputs'))
--   wire_equivalence TEXT CHECK (wire_equivalence IN ('verified_unchanged', 'verified_changed', 'unknown'))
--   invocation_snapshot_json TEXT
--   UNIQUE (run_id, model_variant_id, dataset_id, vocab_id)

-- Write-once immutable captures (supports multiple captures per request_fingerprint, frozen provenance & clean deletion!)
CREATE TABLE captures (
  capture_id TEXT PRIMARY KEY,
  request_fingerprint TEXT NOT NULL,             -- sha256(CaptureWireIdentity) — excludes requested_bias_hash!
  model_variant_id TEXT NOT NULL REFERENCES model_variants(variant_id),
  requested_model_alias TEXT NOT NULL,
  pinned_model_revision TEXT,
  observed_model_revision TEXT,                  -- ONLY actual provider response payload revision (NULL if omitted!)
  adapter_revision TEXT NOT NULL,
  audio_sha256 TEXT NOT NULL,
  audio_sha256_provenance TEXT NOT NULL CHECK (audio_sha256_provenance IN ('recorded_at_capture', 'inferred_from_current_disk')),
  sample_rate INTEGER NOT NULL CHECK (sample_rate IN (8000, 16000)),
  effective_language TEXT,
  effective_bias_payload_hash TEXT NOT NULL,
  requested_bias_hash TEXT NOT NULL,             -- audit metadata only
  requested_output_features_json TEXT NOT NULL,
  identity_trust TEXT NOT NULL CHECK (identity_trust IN ('verified', 'inferred', 'unverified')),
  source_suite_provenance TEXT NOT NULL CHECK (source_suite_provenance IN ('exact', 'legacy_selection_only', 'drifted_legacy')),
  source_vocab_bucket_provenance TEXT NOT NULL CHECK (source_vocab_bucket_provenance IN ('none', 'exact', 'legacy_flat_inferred')),
  origin_run_id TEXT NOT NULL,                   -- immutable audit string (no FK)
  owner_run_id TEXT REFERENCES eval_runs(run_id) ON DELETE SET NULL,
  source_sample_id TEXT NOT NULL,
  trace_locator TEXT NOT NULL,                   -- write-once immutable path relative to runsRoot/capturesRoot
  trace_sha256 TEXT NOT NULL,
  raw_call_status TEXT NOT NULL CHECK (raw_call_status IN ('ok_text', 'ok_empty', 'timeout', 'error')),
  wall_elapsed_ms REAL,
  engine_decode_ms REAL,
  is_cache_eligible INTEGER NOT NULL DEFAULT 0 CHECK (is_cache_eligible IN (0, 1)), -- 0 until streaming finalization passes!
  captured_at TEXT NOT NULL
);
CREATE INDEX idx_captures_lookup
  ON captures(request_fingerprint, is_cache_eligible, identity_trust, captured_at DESC);
CREATE INDEX idx_captures_owner_run ON captures(owner_run_id);

-- Run -> Sample -> Capture binding (allows explicit missing_trace & protects shared captures via RESTRICT!)
CREATE TABLE run_sample_captures (
  run_id TEXT NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
  sample_id TEXT NOT NULL,
  evidence_status TEXT NOT NULL CHECK (evidence_status IN ('bound', 'missing_trace', 'missing_historical_input')),
  capture_id TEXT REFERENCES captures(capture_id) ON DELETE RESTRICT,
  binding_kind TEXT CHECK (binding_kind IN ('captured', 'reused_cache')),
  requested_vocab_id TEXT REFERENCES vocab_versions(vocab_id),
  PRIMARY KEY (run_id, sample_id),
  CHECK ((evidence_status = 'bound' AND capture_id IS NOT NULL AND binding_kind IS NOT NULL)
      OR (evidence_status != 'bound' AND capture_id IS NULL))
) WITHOUT ROWID;
CREATE INDEX idx_rsc_capture ON run_sample_captures(capture_id) WHERE capture_id IS NOT NULL;

CREATE TABLE eval_cells (
  model_variant_id TEXT NOT NULL REFERENCES model_variants(variant_id),
  dataset_id TEXT NOT NULL REFERENCES datasets(dataset_id),
  vocab_id TEXT NOT NULL REFERENCES vocab_versions(vocab_id),
  active_run_id TEXT NOT NULL,
  pin_mode TEXT NOT NULL DEFAULT 'auto_latest' CHECK (pin_mode IN ('auto_latest', 'pinned')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (model_variant_id, dataset_id, vocab_id),
  FOREIGN KEY (active_run_id, model_variant_id, dataset_id, vocab_id)
    REFERENCES eval_runs(run_id, model_variant_id, dataset_id, vocab_id)
) WITHOUT ROWID;
CREATE INDEX idx_eval_cells_active_run ON eval_cells(active_run_id);
CREATE INDEX idx_eval_cells_dataset_vocab ON eval_cells(dataset_id, vocab_id);

CREATE TABLE run_dimension_results (
  run_id TEXT NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
  dimension_id TEXT NOT NULL,
  slice_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('computed', 'not_applicable', 'pending', 'stale', 'failed')),
  evaluator_version TEXT NOT NULL,
  input_fingerprint TEXT NOT NULL,
  result_digest TEXT NOT NULL,                   -- hash of actual outputs; consumed by downstream input_fingerprint!
  primary_value REAL,
  sample_count INTEGER NOT NULL DEFAULT 0,
  eligible_count INTEGER NOT NULL DEFAULT 0,
  evaluated_count INTEGER NOT NULL DEFAULT 0,
  na_reason TEXT,
  error_message TEXT,
  metrics_json TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  PRIMARY KEY (run_id, dimension_id, slice_key)
);
CREATE INDEX idx_dim_results_all_cover
  ON run_dimension_results(dimension_id, run_id, status, primary_value)
  WHERE slice_key = 'ALL';

-- Cross-process single-flight coordination leases with monotonic fencing generation!
CREATE TABLE execution_leases (
  lease_key TEXT PRIMARY KEY,                    -- 'capture:<fp>' | 'sem_judge:<pair>:<model>' | 'audio_arb:<payload>' | 'dim:<run>:<dim>'
  owner_id TEXT NOT NULL,                        -- '<hostname>:<pid>:<worker_uuid>'
  owner_token TEXT NOT NULL,                     -- unique random token per acquisition
  generation INTEGER NOT NULL DEFAULT 1,         -- monotonically incremented on every expired-lease takeover!
  acquired_at TEXT NOT NULL,
  heartbeat_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) WITHOUT ROWID;
```

- `model_excluded_runs` adds `FOREIGN KEY (run_id) REFERENCES eval_runs(run_id) ON DELETE CASCADE`.
- `sample_scores` stays 1 row per `(run_id, sample_id)` with `dimensions_json TEXT` patched atomically per dimension key (`audit_tag` & `audit_note` untouched).
- `semantic_judgments` upgrades cache key to `(pair_hash, judge_model)` while preserving all existing rows.
- `~/.speedo/app.sqlite` adds `composite_profiles(profile_id PK, kind, name, spec_json, created_at, updated_at)`.

### 4.2 Benchmark-Driven Storage & Query Gates (Zero Unmeasured Claims)

Phase 2 runs `speedo migrate-v8 --benchmark-clone` on a temporary clone of live `~/.speedo/eval.sqlite` and records measured: (1) v8 migration peak + WAL peak, (2) v8 steady-state DB size, (3) cold & warm `POST /api/cube/query` (`slice=ALL`) P50/P95 latency & JSON payload size, and (4) post-Phase-5 (`v9` + `VACUUM`) reclaimed size.

---

## 5. Sparse-Target Planner, Cross-Process Single-Flight & Cube DTOs

### 5.1 Three Orthogonal Predicates & Four Explicit Intents (Zero Unintended Re-ASR!)

To ensure adding a dimension to an existing run **NEVER** re-invokes ASR (even on the 58 active runs containing speech `empty` outputs or `unverified` legacy runs!), planner separates **three distinct predicates**:

1. **`canEvaluateBoundEvidence(run, dimension)` — ALWAYS 0 ASR calls:**
   - Returns `true` whenever the target run exists and the required inputs for `dimension` are bound (`evidence_status === 'bound'` for needed samples; `suite_revision_id !== null` for GT-dependent dims). Accepts `ok_text`, speech `ok_empty`, `timeout`/`error`, `excluded`, `unverified`, and `legacy_flat_inferred` — evaluating whatever bound evidence exists and explicitly reporting `missing_trace` / `missing_historical_input` gaps without touching any ASR adapter!
2. **`canReuseCaptureForNewRun(capture, targetWireIdentity, targetRevision, policy)` — Strict Cross-Run Cache Predicate:**
   - Used ONLY when assembling a **new** cross-experiment run (`fill`, `repair`, or composed suite derivation).
   - Evaluates `RevisionMatch` (§2.1) against `targetRevision` AND checks frozen capture provenance (requiring ZERO join back to `origin_run_id`!):
   - Passes **iff**: `capture.request_fingerprint === sha256(targetWireIdentity)` AND `capture.is_cache_eligible === 1` AND `RevisionMatch === 'exact'` (or `'floating_unresolved'` ONLY under explicit `--allow-floating-cache` / `--allow-inferred-cache`) AND `capture.identity_trust` satisfies `policy` AND `capture.source_suite_provenance === 'exact'` AND `capture.source_vocab_bucket_provenance ∈ {'none', 'exact'}` AND trace file passes `trace_sha256` AND `(raw_call_status === 'ok_text' || (raw_call_status === 'ok_empty' && target.is_non_speech))`. *(Speech `ok_empty` is never silently propagated across suites unless `--reuse-empty-speech` is explicitly enabled.)*
3. **`isRankingEligible(cell, profile, cohort)` — Strict Leaderboard Gate:**
   - Requires `is_full_suite === 1` AND `suite_revision_id === current_suite_revision_id` AND `capture_origin !== 'rebound_unverified_inputs'` AND `!excluded` AND `run.status === 'completed'` (excludes `harness_saturated`, `failed`, `running`) AND `missing_trace_count === 0` AND `failure_rate <= cohort.maxFailureRate` AND `measurement_complete` under `profile.missingPolicy` & `cohort.cohortMode`.

**Revision-Aware Target Resolution (`WireEquivalence` Orthogonal to `identity_trust`):**

Because v7 trace files (`BatchTraceFile`, `StreamTraceRecord`) did not embed `audio_sha256` or resolved wire invocation snapshots, comparing a disk-backfilled `audio_sha256` against current disk WAVs would be circular proof. Planner therefore evaluates three-state **`WireEquivalence`** (`'verified_unchanged' | 'verified_changed' | 'unknown'`) strictly independently of `identity_trust` (model/invocation provenance):

| Target Request | Revision & `WireEquivalence` State | Planner Resolution & ASR / Ranking Guarantee |
| :--- | :--- | :--- |
| `existing_run + evaluate` | Run's frozen original revision | Evaluates bound evidence directly (**0 ASR**, preserves original revision). |
| `cell + evaluate` | `active_run.suite_revision_id === current_suite_revision_id` | Evaluates missing/stale dimensions on `active_run` (**0 ASR**). |
| `cell + evaluate` / `re_evaluate_revision` | Revision changed; **`WireEquivalence === 'verified_unchanged'`** (every bound capture has `audio_sha256_provenance === 'recorded_at_capture'` or independently verified archival audio/wire proof AND unchanged `sample_rate`, `effectiveLanguage`, `effectiveBiasPayloadHash`, `requestedOutputFeatures` against `R2`) | **Same-Experiment Revision Re-Evaluation (`capture_origin = 'rebound_same_experiment'`, guaranteed 0 ASR!):** Creates child `eval_run` (`parent_run_id = active_run_id`, `suite_revision_id = R2`, `suite_provenance = 'exact'`, `wire_equivalence = 'verified_unchanged'`, preserving original `identity_trust` & `vocab_bucket_provenance` without elevating global cross-run cache trust!), binds 1:1 to `active_run`'s exact `capture_id`s, computes dims against `R2`, eligible for strict ranking if all other ranking gates pass, and advances `eval_cells.active_run_id` while keeping `R1` intact. Works even when `identity_trust === 'unverified'` (unverified model identity, independently verified unchanged sample inputs!). |
| `cell + evaluate` / `re_evaluate_revision` | Revision changed; **`WireEquivalence === 'verified_changed'`** (audio modified/added or wire-affecting GT changed) | Returns `revision_mismatch_wire_changed` listing exact affected `sample_id`s and routes explicitly to `fill` / `repair` (reusing unchanged captures, invoking ASR ONLY on wire-changed clips). |
| `cell + evaluate` / `re_evaluate_revision` | Revision changed; **`WireEquivalence === 'unknown'`** (e.g. `legacy_selection_only` / `audio_sha256_provenance === 'inferred_from_current_disk'` where historical WAV/language/vocab bucket invariance cannot be proven) | Preserves original historical results intact; allows explicit **0-ASR exploratory re-evaluation (`capture_origin = 'rebound_unverified_inputs'`, `wire_equivalence = 'unknown'`)** scoring historical hypotheses against current `R2` GT with prominent `Unverified Historical Inputs` disclosure — **barred from default strict comparable rankings** (`rankingEligible = false`) and **NEVER elevating global capture cache trust**! |
| `cell + fill` / `repair` / `fresh` | New cell / broken run repair / temporal drift probe | `fill` uses `canReuseCaptureForNewRun()` + ASR only on uncached clips; `repair` creates a new run preserving old failed run's `reliability_ops`; `fresh` bypasses cache with new write-once `capture_id`s. |

### 5.2 Sparse `targets[]`, Fenced Cross-Process Leases & Honest Cost Estimation

```ts
export type CubeTarget =
  | {
      kind: 'cell'
      intent: 'evaluate' | 're_evaluate_revision' | 'fill' | 'repair' | 'fresh'
      modelVariantId: string
      datasetId: string
      vocab: { kind: 'none' } | { kind: 'active_glossary' } | { kind: 'vocab_id'; vocabId: string }
      dimensions: readonly DimensionId[]
      selector?: DatasetRunSelector
      sliceKey?: string
    }
  | {
      kind: 'existing_run'
      intent: 'evaluate'                     // strictly 0 ASR!
      runId: string
      dimensions: readonly DimensionId[]
      sliceKey?: string
    }
```

- **Sparse Guarantee:** Selecting `N` targets (e.g. 2 diagonal cells) executes **strictly those `N` targets** and their required upstream DAG dependencies (`expandCartesianToTargets()` is convenience sugar only).
- **Fenced Cross-Process Single-Flight (`execution_leases` in `eval.sqlite`):**
  - Both daemon and CLI processes acquire leases via `BEGIN IMMEDIATE` in `execution_leases` (30s TTL + 10s heartbeat), receiving a unique `(owner_token, generation)` fencing pair (`generation` increments monotonically whenever an expired lease is stolen!).
  - Lease keys cover `capture:<request_fingerprint>`, `sem_judge:<pair_hash>:<judge_model>`, `audio_arb:<audio_arb_payload_hash>`, and `dim:<run_id>:<dim_id>`.
  - **Fenced Atomic Commit (Blocking Stale Workers!):** Every `heartbeat`, `release`, capture publish, and `publishDimensionResult()` executes inside `BEGIN IMMEDIATE` and asserts `lease_key` matches AND `owner_token === expected` AND `generation === expected` AND `expires_at > now` AND `expected_input_fingerprint` matches — committing `sample_scores.dimensions_json` patches, all slice `run_dimension_results`, and `result_digest` in the **same transaction**! If Worker A pauses past TTL and Worker B takes over and publishes, Worker A's stale commit fails fencing (`LeaseFencedError`) without modifying B's data or releasing B's lease.
  - Contending processes wait for lease release/expiry and **re-query persisted results before invoking any external API**. (Honest crash boundary: if a worker crashes *after* an external cloud provider accepts a request but *before* SQLite commit, takeover triggers at-least-once external call with fenced exactly-once DB persistence.)
- **Plan Revalidation & Honest Cost Breakdown:** `planCubeExecution()` returns `planId`, `planStateToken` (revalidated with `409 Conflict` on drift), exact unique uncached `asrClipsToInvoke` + USD, exact `cpuDimensionsToCompute`, and for LLM/Audio judges: exact deduplicated uncached pair/batch counts where captures exist, or explicit `'unknown_until_capture'` / `'unknown_until_semantic'` where upstream steps haven't run yet.

### 5.3 Shared `CubeQuery` / `CellViewState` DTOs (Supporting Instant Client Composites!)

`POST /api/cube/query` returns `CubeResponse` containing axis definitions, `stateToken`, `cohortSummary`, and `cells: CellViewState[]` for **both materialized and missing coordinates**:

```ts
export interface MetricValueState {
  value: number | null
  status: 'computed' | 'not_applicable' | 'pending' | 'stale' | 'failed'
  applicability: 'applicable' | 'structural_na' | 'capability_unsupported'
  coverage: { evaluated: number; eligible: number }
  naReason?: string
}

export interface CellViewState {
  coordinate: { modelVariantId: string; datasetId: string; vocabId: string; sliceKey: string }
  captureState: 'uncaptured' | 'derivable_0_asr' | 'partial_cache' | 'captured_with_errors' | 'captured_ok' | 'running' | 'queued' | 'not_applicable'
  captureCounts: { cached: number; valid: number; failed: number; missingTrace: number; total: number }
  dimensions: Partial<Record<DimensionId, { status: string; evaluated: number; eligible: number; naReason?: string; errorMessage?: string; inputFingerprint?: string }>>
  metrics: Partial<Record<MetricId, MetricValueState>>   // ALL sub-metrics needed by ANY UMER/Scorecard preset!
  composite: CompositeEvaluationResult | null
  governance: {
    activeRunId: string | null
    pinMode: 'auto_latest' | 'pinned' | null
    captureOrigin: 'fresh' | 'hybrid_cache' | 'derived_cache' | 'rebound_same_experiment' | 'rebound_unverified_inputs' | null
    wireEquivalence: 'verified_unchanged' | 'verified_changed' | 'unknown' | null
    suiteProvenance: 'exact' | 'legacy_selection_only' | 'drifted_legacy' | null
    identityTrust: 'verified' | 'inferred' | 'unverified' | null
    vocabBucketProvenance: 'none' | 'exact' | 'legacy_flat_inferred' | null
    rankingEligible: boolean
    comparability: 'comparable' | 'partial_capability' | 'provisional' | 'stale' | 'ineligible'
    newerRunAvailable: boolean
  }
}
```

- Because `CellViewState.metrics` includes all sub-metrics (`critical_error_rate`, `del_rate`, `premature_cutoff_rate`, `ttft_p50_ms`, `endpoint_p95_ms`, `b_wer`, `entity_fnr`, `false_emission_rate`, etc.), `@speedo/shared` `CompositeEngine` recomputes **any** UMER or Scorecard weight adjustment client-side at 60fps with zero round-trips, while `@speedo/core` handles cross-suite micro-quantiles, fixed-lexicon `POST /api/cube/vocab-lift`, and `POST /api/cube/compare` cluster bootstrap.

---

## 6. WAL-Safe Clone-and-Swap Migration (`v7 → v8`) & Coordinated Read/Write Cutover

### 6.1 Connection-Lifecycle Shared/Exclusive Lock + Zero-Lost-Write Clone-and-Swap Protocol

1. **Connection-Lifecycle Advisory `flock` Gate (Eliminating Check-Then-Open TOCTOU Races!):**
   - Every CLI and daemon `EvalDatabase` connection acquires an OS advisory **shared lock (`LOCK_SH`)** on `~/.speedo/eval.sqlite.lock` **BEFORE opening `eval.sqlite`** and holds it continuously until `db.close()`! (Never a one-shot file existence check!)
   - If a v8 binary opens an unmigrated DB (`PRAGMA user_version < 8`), it closes immediately, releases `LOCK_SH`, and fails fast (`Run 'speedo migrate-v8'`).
   - `speedo migrate-v8` exposes two cleanly separated non-mutating inspection modes:
     - `--dry-run`: opens production `eval.sqlite` strictly `{ readonly: true }`, zero disk writes, prints provenance (`verified`/`inferred`/`unverified`, `legacy_selection_only`/`drifted_legacy`), orphan exclusions, missing traces, DB-only glossaries, and legacy B-WER counts.
     - `--benchmark-clone`: clones production DB into a temp directory, executes full v8 migration + benchmarks disk/WAL/query P50/P95, then cleans up temp dir without touching production.
2. **Exact Atomic Cutover Steps (`speedo migrate-v8` — Controlled Offline Upgrade With Legacy Writer Quiescence):**
   - **Step 0 (Legacy v7 Writer Quiescence Pre-Flight — Protecting Against Uncooperative v7 Processes!):** Because legacy v7 `EvalDatabase` processes open `eval.sqlite` directly without acquiring `~/.speedo/eval.sqlite.lock`, `LOCK_EX` alone cannot stop an already-running v7 daemon or CLI! Therefore `speedo migrate-v8` enforces a controlled offline upgrade window before touching the DB:
     1. Stop any running Speedo daemon (`speedo stop`) and verify **zero** non-migrator processes hold open file descriptors on `eval.sqlite` / `-wal` / `-shm` (refusing cutover with clear PID/process diagnostic if any legacy v7 process is still attached!).
     2. Prohibit restarting legacy v7 entrypoints during migration.
   - **Step 1 (Acquire Exclusive Lifecycle Lock + SQLite Exclusive Locking Mode):** Acquire **`LOCK_EX`** on `~/.speedo/eval.sqlite.lock` (blocking all v8 processes before DB open) AND open production `eval.sqlite` with **`PRAGMA locking_mode = EXCLUSIVE`**, then execute `BEGIN EXCLUSIVE; COMMIT;` and verify `PRAGMA wal_checkpoint(TRUNCATE)` returns `(busy === 0 && log === checkpointed)` — which fails fast (`SQLITE_BUSY`) if any uncooperative legacy v7 writer holds an active transaction AND retains SQLite's connection-level exclusive file lock across subsequent statements (including `VACUUM INTO`, which must run outside an open transaction) until Step 5 close, preventing any uncooperative legacy v7 writer from committing writes (`database is locked`)! Hold `LOCK_EX` continuously through Step 5 verification.
   - **Step 2 (WAL-Safe Immutable Backup):** While holding `LOCK_EX` and `PRAGMA locking_mode = EXCLUSIVE` (outside an open transaction), execute `VACUUM INTO '~/.speedo/backups/eval.v7.<ISO>.sqlite'` (non-overwriting, transactionally consistent standalone snapshot), recording production DB's pre-swap `(size, mtime, wal_size === 0, data_version)`.
   - **Step 3 (Stage Migration on Same Filesystem):** Copy backup to `~/.speedo/eval.sqlite.v8.staging` and run all 6 backfill stages inside staging:
     - Stage 1: Seed `model_variants` (canonical + non-default profiles).
     - Stage 2: Seed `vocab_versions` (`'none'`, all on-disk `glossary.json`, **all `dataset_glossaries` rows preserving `model_used` & DB-only glossaries**, plus historical unique term sets; per-run `vocab_bucket_provenance` set to `'none'` or `'legacy_flat_inferred'` — zero PK collisions!).
     - Stage 3: Seed `suite_revisions` + `sample_snapshots`; rebuild `eval_runs` into canonical v8 DDL (preserving `derivedComposed → capture_origin='derived_cache'`, `identity_trust`, `suite_provenance` strictly distinguishing `'legacy_selection_only'` vs `'drifted_legacy'`, and `vocab_bucket_provenance`); log & prune orphan `model_excluded_runs` and attach FK.
     - Stage 4: Materialize `eval_cells` (latest non-excluded completed full-suite run with `failure_rate < 1.0`, `!harness_saturated`, `missing_trace_count === 0`).
     - Stage 5: Populate `captures` (setting `audio_sha256_provenance = 'inferred_from_current_disk'` on legacy runs without trace-embedded audio hash, frozen `source_suite_provenance` & `source_vocab_bucket_provenance`, and `is_cache_eligible = 0` on all `harness_saturated` runs including the `128` saturated `ok` samples!) + `run_sample_captures` for **100% of runs** (computing `trace_sha256`, recording `raw_call_status`, setting `evidence_status = 'missing_trace'` with `capture_id = NULL` for all `1,668` missing-trace rows!).
     - Stage 6: Decompose **100% of runs** (active, excluded, failed, saturated, partial, derived) and **100% of slices** into `run_dimension_results` + `sample_scores.dimensions_json`:
       - Preserves `audit_tag`/`audit_note` 100%.
       - Separates `textSemErrorRate` into `semantic_accuracy` (recovering pure `suspected_dirty_gt` from `semantic_judgments` where available) vs audio overrides into `audio_arbitration`.
       - Preserves legacy hotword-fallback B-WER tagged explicitly as `entity_biasing@legacy-v7-hotword-fallback` (`stale` under canonical `entity_biasing@v2`) and legacy estimated throughput tagged `throughput_provenance = 'estimated_legacy'`.
     - Set **`PRAGMA user_version = 8`** on staging DB.
   - **Step 4 (Verified Checkpoint & Standalone Staging Verification):** On staging DB: run `PRAGMA wal_checkpoint(TRUNCATE)` and assert return tuple `(busy === 0 && log === checkpointed)` (0 uncheckpointed WAL frames!) → switch `PRAGMA journal_mode = DELETE` → close connection → reopen standalone file → verify **`PRAGMA user_version === 8`**, `PRAGMA integrity_check === 'ok'`, `PRAGMA foreign_key_check` empty, **100% run/slice `norm_mer` parity (incl. explicit `NULL === NULL` parity)**, **100% judged-run UMER parity (`umer_standard`, `prefer_available`, within `1e-6` across all judged active+excluded runs)**, and **100% audit & glossary metadata parity** → close staging.
   - **Step 5 (Re-Verify Zero Legacy Writers & Atomic Same-Filesystem Swap):** Still holding `LOCK_EX`: re-verify zero non-migrator open handles on `eval.sqlite` AND assert production DB's `(size, mtime, wal_size === 0)` is unchanged since Step 2 (refusing swap if any uncooperative writer mutated the DB!), release production SQLite handle cleanly, remove stale `-wal`/`-shm`, `rename(eval.sqlite.v8.staging, eval.sqlite)`, reopen production DB in `WAL` mode, and re-verify **`PRAGMA user_version === 8`** + `integrity_check` + `foreign_key_check` + parity summary!
   - **Step 6 (Release `LOCK_EX` & Write Audit Report):** Write migration report JSON to `~/.speedo/backups/` and release `LOCK_EX`.
   - **Crash Recovery:** Crash before Step 5 rename → production v7 DB untouched, remove staging file. Crash after Step 5 rename → production DB is already complete standalone v8 (`user_version = 8`), reopen cleanly sets WAL.

### 6.2 Phase 2 End-to-End Read + Write Cutover (Zero Split-Brain!)

Phase 2 ships ALL of the following **together** before migrating any live DB:
1. `adapter.resolveCaptureRequest()` implemented across all 14 STT adapters (populating `observed_model_revision` strictly from actual provider responses, never aliasing fallback).
2. **New-Run Initialization & Fenced Transactional Dimension Publisher (`publishDimensionResult()`):**
   - (a) Freeze `suite_revision`, `vocab_version`, `model_variant`; (b) insert `eval_runs` (`running`); (c) write write-once `captures` (`is_cache_eligible = 0` for streaming until finalized!) + `run_sample_captures` + skeleton `sample_scores`; (d) publish CPU dimensions atomically via fenced `publishDimensionResult()` (verifying `(owner_token, generation, input_fingerprint)` inside `BEGIN IMMEDIATE`, patching ONLY `sample_scores.dimensions_json -> $.{dimId}`, updating `sample_score_blobs` ONLY from `F2`/`F3`, never wiping `audit_tag`/`audit_note`); (e) finalize `eval_runs.status`, verify streaming integrity before flipping `is_cache_eligible = 1`, and maintain `eval_cells` pointer.
3. **Cutover of ALL 5 Write Callers** (`runner.ts` execute & rescore, `import-traces.ts`, `semantic-judge.ts`, `audio-arbitrator.ts`) — deleting `replaceRunScores()`.
4. **Cutover of ALL Existing Read Paths** (`eval-db.ts` `listSliceAggregates`/`getRunSummary`, `app.ts`, `commands.ts`) via a clean v8 projection layer reading `run_dimension_results`, ensuring normal `run`, `import-traces`, `rescore`, `judge-semantic`, `audio-arb`, and `replay` all work seamlessly on both migrated and newly-created v8 runs!

---

## 7. Web UI & UX Architecture (`packages/web`, `@nocoo/basalt` + MVVM + EN/ZH)

- **Leaderboard (`/stt/leaderboard`):** 2-row 1280px-safe axis bar (Focus Lens + Suite Scope + Grouped Target Picker for UMER/Scorecards/Atomic Metrics; Vocab Selector `Baseline | Active Glossary | Δ Vocab Lift | Pinned` + Cohort/Strictness Popover). Live Weight Tuner Popover recalculates standings & Pareto charts client-side at 60fps from `CellViewState.metrics`. Incomplete/partial-coverage rows strictly segregated below full-cohort rankings with dimmed provisional preview (`~8.4%`) and 1-click **"Compute Missing"** launching the Plan Drawer.
- **Eval Matrix Workbench (`/stt/matrix`):** 2D projection (`Rows × Cols` from the 4 axes) engineered for `1280×800`: `180px` sticky left column (`bg-basalt-surface`, no `backdrop-blur`), sticky header, horizontal scroll, `88–96px` cells, filters in Basalt `Popover`, full lineage/errors/provenance in a right-hand **Cell Inspector Drawer**, keyboard grid navigation, and **3 orthogonal visual micro-signals** (Capture state + Dimension state + Governance tag, never color-only, covering all 11 real states). Multi-select builds sparse `targets[]` → Plan Preview Drawer → Execute.
- **Suites (`/stt/suites`), Models (`/stt/models`), Replay & Compare (`/stt/replay`):** Suites adds immutable Glossary Version Timeline (term diffs, `vocab_bucket_provenance`, paired `ΔUMER`/`ΔB-WER` lift) + 1-click verified zero-ASR derivation; Models adopts shared `CompositeEngine` Scorecards + Profile Variants (`Default`, `Clean`, `Verbatim`, `Client RMS`) + fixed-lexicon Vocab Lift; Replay upgrades `MerDerivationCard` with live UMER term breakdown + side-by-side `Text Sem-MER` vs `Audio Arb Sem-MER` + generalized any-axis `CompareRuns` bootstrap.

---

## 8. Phased Implementation Roadmap & Acceptance Gates

| Phase | Scope & Deliverables | Concrete Verification & Falsifiable Acceptance Gates |
| :--- | :--- | :--- |
| **Phase 1: Pure-TS Math, Reducers & DTOs** | `packages/shared/src/{dimensions,composite,cube}.ts`: `F1–F3` + 14 `DimensionId`s, `MetricId` reducer specs, unbounded `[0,+∞)` UMER, signed-latency Scorecard curves (incl. separate `curve_failure_rate` & `curve_empty_rate`) & 4 complete presets, cohort/missingness rules, `CaptureWireIdentity`, `RevisionMatch`, `CubeQuery`/`CellViewState` (`metrics` map). | Unit tests covering `MER > 1.0` (`1.970284`), negative `ttft`/`stable`, `N=0`, failed+empty (`9/100` vs `9/90`), no-endpoint cutoff denom, pure non-speech Scorecard, mixed speech+non-speech composite (`0.70 Rule + 0.30 FE`), `audioArbPolicy` (`prefer_available`/`text_only`/`require_complete`), legacy v0.3 UMER (`1e-6`) & v0.3 scorecard regression helpers; `bun run check` 0 warnings. |
| **Phase 2: Adapters, Schema v8, Read/Write Cutover & WAL-Safe Migration** | Implement `adapter.resolveCaptureRequest()` across all 14 adapters (strict `observed_model_revision`); decompose `engine.ts` into `F1–F3` + 14 evaluators + `TraceResolver`; implement fenced `publishDimensionResult()` & delete `replaceRunScores()`; cut over ALL 5 write callers AND all legacy read paths; implement canonical v8 DDL + connection-lifecycle `flock` + legacy v7 writer quiescence gate + `speedo migrate-v8 [--dry-run \| --benchmark-clone]` setting `PRAGMA user_version = 8`. | (1) Fresh install vs upgrade `sqlite_master` parity; (2) `--benchmark-clone` on live DB passes `PRAGMA user_version = 8`, `integrity_check`, `foreign_key_check`, **100% run/slice `norm_mer` parity (incl. `NULL` MER & 1,668 `missing_trace` rows)**, **100% judged-run UMER parity (all judged active+excluded incl. audio overrides)**, 100% audit & `model_used` preservation, modified-canonical-source focus suite classified `legacy_selection_only` (NOT `exact`), `128` saturated `ok` samples have `0` cross-run cache hits, and measured disk/WAL/query P50/P95 recorded; (3) paused v8 writer before DB open blocked cleanly until swap finishes AND real uncooperative legacy v7 writer (no advisory lock) causes migration to refuse cutover until legacy writer exits, with 100% of committed v7 writes preserved after successful migration; (4) mid-staging crash leaves production DB untouched; (5) single-dim update does NOT rewrite `sample_score_blobs`; (6) existing `run`, `import-traces`, `rescore`, `judge-semantic`, `audio-arb`, `replay` E2E regression green. |
| **Phase 3: Sparse Planner, Fenced Leases, Capture Reuse & CLI** | Implement `planCubeExecution()` / `executeCubePlan()` with sparse `targets[]`, 3 orthogonal predicates + `RevisionMatch` + 3-state `WireEquivalence` (`re_evaluate_revision`), fenced `execution_leases` (`owner_token` + `generation`), `planStateToken` revalidation, write-once `--resume`, FK-safe run deletion (`--rehome-captures`), fixed-lexicon `vocab_lift`, generalized mixed-eligibility cluster bootstrap, and CLI (`plan`, `eval`, `cube`, `vocab`). | Unit + L3 tests proving: (a) 2 diagonal targets run strictly 2 targets; (b) adding a dim to an existing run with speech `empty` or `unverified` provenance invokes **0 ASR**; (c) same alias/WAV with historical observed revision `A` vs target pinned/pre-resolved revision `B` produces mandatory cache miss; (d) two glossaries identical within provider truncation cap produce 1 ASR capture; (e1) editing reference text on an `unverified`-model legacy run with independently verified unchanged sample inputs (`WireEquivalence = 'verified_unchanged'`) re-evaluates `Rule MER` on `R2` with **0 ASR** while keeping `R1` intact; (e2) editing reference text on a `legacy_selection_only` run with unverified historical inputs (`WireEquivalence = 'unknown'`) allows 0-ASR exploratory evaluation (`rebound_unverified_inputs`) with explicit disclosure and bars it from default strict ranking & cache promotion; (f) Run A `--resume` or `--rehome-captures` delete after Run B derived from A leaves B's replay, `trace_sha256`, active pointer & `foreign_key_check` 100% intact; (g) paused Worker A past lease TTL fails fencing without overwriting or releasing Worker B's commit; (h) forcing `semantic_accuracy` with flipped verdict marks `audio_arbitration` `stale`; (i) mixed `0.70 Rule + 0.30 FE` composite bootstraps cleanly with `1e-12` point-estimate parity; (j) `0/557` failed run repaired via new run preserving failure history. |
| **Phase 4: Cube API & Web UI Upgrade** | Add `/api/cube/{query,plan,execute,compare,vocab-lift}`, `/api/vocabs`, `/api/profiles`, `/api/cells/pin`; upgrade Leaderboard, Eval Matrix (`/stt/matrix`), Suites, Models, and Replay/Compare with full EN+ZH i18n. | `i18n.state.test.ts` clean; L1 coverage `>=90%` lines/funcs; L3 + Playwright L4 E2E green; `1280×800` Light/Dark & EN/ZH visual verification (Leaderboard weight tuner + segregated cohort; Matrix 26-suite horizontal scroll + sticky col + 3-signal badges + drawer + keyboard nav). |
| **Phase 5: Legacy Drop (Schema v9) & Docs Sync** | Drop legacy `run_slice_aggregates`, `dataset_glossaries`, and `sample_scores.ext_metrics_json` + `VACUUM` (record final DB size); delete legacy UI dedup helpers; update `AGENTS.md`, `docs/01..03`, and skills. | Zero dead shims/legacy code paths; full CI quality gate green. |
