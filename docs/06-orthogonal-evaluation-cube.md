# 06 · Simplified 4-Axis Evaluation Architecture (Model × Suite × Vocab × Dimension)

> **Status:** Simplified Plan (Pending User Sign-Off)
> **Goal:** Cleanly separate Speedo's 4 orthogonal evaluation axes in storage, scoring, migration, and UI—without speculative abstractions or re-running existing ASR captures—while fixing every concrete correctness bug verified in the live database (`~/.speedo/eval.sqlite`) and codebase.

---

## 1. The 4 Orthogonal Axes (Plain Model, Zero Invented Jargon)

Every evaluation result in Speedo is uniquely explained by **4 independent axes**:

| Axis | What It Controls | Today's Problem (Verified in `~/.speedo/eval.sqlite`) | Target Design |
| :--- | :--- | :--- | :--- |
| **1. Model & Params** | Which model ran, in what track (`batch`/`streaming`), and with what inference params (`transcribeStyle`, `vadMode`, `enableItn`, `forceSampleLocale`). | `16` runs with `clean`/`verbatim`/`vad`/`forceSampleLocale` share the same `provider_id` as default runs and collide in Leaderboard. | Store explicit `model_params_key` (e.g. `default` vs `style=verbatim`, `vad=client_rms`) + `model_version` on each run; separate from harness `concurrency`/`timeout` and from Axis 3 hotwords. |
| **2. Eval Dimension** | Independent atomic metric computed from the run's saved outputs (e.g. `rule_mer`, `sem_mer`, and future dimensions like `fmt_mer`, `entity`, `hallucination`). | `unifiedMer = 0.4 * Rule + 0.6 * Sem` is hardcoded & saved in DB; `233 / 543` active runs lack `sem_mer` and silently fall back to `rule_mer` in the same ranking table. | **Phase 1 splits UMER into 2 independent stored dimensions (`rule_mer`, `sem_mer`)** in a clean `run_dimensions` table ready for future dimensions. **UMER becomes a dynamic weighted formula** (default `40% Rule + 60% Sem`, tunable at query/UI time—changes ranking only, never mutates stored dimensions!). |
| **3. Suite** | Which test dataset was evaluated (`dataset_id`, `manifest_sha256`, full suite vs partial subset). | `3` partial subset runs (`40/260`, `34/200`, `68/108`), `2` failed `0/557` runs, and `2` `harness_saturated` runs sit in the same `eval_runs` pool; UI ViewModels duplicate ad-hoc dedup logic. | Record `is_full_suite` and explicit run health (`ok` / `has_errors` / `failed` / `saturated` / `partial`) clearly so partial, saturated, and failed runs are visible with true status and never pollute default rankings. |
| **4. Vocab Version** | Exact vocabulary snapshot sent to the model (`none`, `glossary v1`, `glossary v2`, `custom`). | `dataset_glossaries` keeps only 1 mutable row per suite; `15 / 23` suites have `2–6` different historical hotword lists collapsed into a binary `baseline \| vocab` toggle. | Immutable **`vocab_versions`** table storing every glossary/custom snapshot (`none`, `v1`, `v2`, `custom`) with ordered terms, language tags, and `model_used`; every run stores its exact `vocab_id`. |

---

## 2. Minimal Database Schema (`EVAL_DB_SCHEMA_VERSION = 8`)

Only **2 new tables** + **4 clean columns on `eval_runs`** (no 14× sample row explosion, no touching `289 MB` `sample_score_blobs` when computing non-alignment dimensions):

### 2.1 New Table: `vocab_versions` (Replaces Mutable `dataset_glossaries`)

```sql
CREATE TABLE vocab_versions (
  vocab_id TEXT PRIMARY KEY,             -- 'none' | 'glos:<dataset_id>:<sha256>' | 'custom:<sha256>' | 'mix:<dataset_id>:<sha256>'
  dataset_id TEXT,                       -- NULL for custom lists
  kind TEXT NOT NULL CHECK (kind IN ('none', 'suite_glossary', 'custom', 'suite_glossary_plus_custom')),
  version_label TEXT NOT NULL,           -- e.g. 'Baseline', 'v2.0.0', 'hist-1', 'Custom 500t'
  content_sha256 TEXT NOT NULL,          -- full SHA-256 of ordered terms[] + normalized lang tags
  term_count INTEGER NOT NULL,
  terms_json TEXT NOT NULL,
  entries_json TEXT,                     -- SuiteGlossaryEntry[] (with lang/tier/category when available)
  source TEXT NOT NULL CHECK (source IN ('none', 'manual', 'ai', 'legacy_inferred')),
  model_used TEXT NOT NULL DEFAULT '',   -- preserves all 23 existing dataset_glossaries.model_used rows
  summary TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)), -- current disk glossary.json pointer per suite
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_vocab_active_suite
  ON vocab_versions(dataset_id) WHERE is_active = 1 AND dataset_id IS NOT NULL;
CREATE INDEX idx_vocab_dataset_created ON vocab_versions(dataset_id, created_at DESC);
```

- **Why full SHA-256 + ordered terms + lang tags?** Prefix order matters for capped providers (Whisper 224 tok, MAI-2 200t, Odesa 1000 chars), and `entries[].lang` affects per-sample hotword bucketing.
- **No PK collision on legacy runs (`hc` finding fixed):** `vocab_versions` holds pure content; whether a historical run's language bucketing was verified or inferred from flat `hotwords[]` lives on `eval_runs.vocab_provenance` (`'none' | 'exact' | 'legacy_flat'`). The `25` legacy runs sharing flat terms with current disk glossaries migrate with zero PK collision.

### 2.2 New Table: `run_dimensions` (Independent Per-Dimension Storage)

```sql
CREATE TABLE run_dimensions (
  run_id TEXT NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
  dimension_id TEXT NOT NULL,            -- Phase 1: 'rule_mer' | 'sem_mer'; extensible to 'fmt_mer', 'entity', 'hallucination', ...
  slice_key TEXT NOT NULL,               -- 'ALL' | 'lang:*' | 'slice:*' | 'tier:*' | ...
  status TEXT NOT NULL CHECK (status IN ('computed', 'pending', 'not_applicable', 'stale', 'failed')),
  value REAL,                            -- primary numeric score (unbounded [0, +∞) for MER, NULL if pending/failed/empty denom)
  evaluator_version TEXT NOT NULL,       -- e.g. 'norm-ts-v3.0.0' or 'sem-judge-v1.0.0@gpt-5.4'
  evaluated_count INTEGER NOT NULL DEFAULT 0,
  eligible_count INTEGER NOT NULL DEFAULT 0,
  details_json TEXT NOT NULL DEFAULT '{}', -- sub-metrics & additive counts (sumS/D/I/N, weightedErr/N, arb_sem_mer, critical_error_rate, ...)
  computed_at TEXT NOT NULL,
  PRIMARY KEY (run_id, dimension_id, slice_key)
);
CREATE INDEX idx_run_dims_all ON run_dimensions(dimension_id, run_id, status, value) WHERE slice_key = 'ALL';
```

### 2.3 Columns Added to `eval_runs` & Safe Writes

- Add to `eval_runs`:
  - `model_params_key TEXT NOT NULL` (`'default'` or sorted non-default inference params like `'style=verbatim'`, `'vad=client_rms'`, `'locale=force'`)
  - `model_params_json TEXT NOT NULL`
  - `vocab_id TEXT NOT NULL REFERENCES vocab_versions(vocab_id)`
  - `vocab_provenance TEXT NOT NULL CHECK (vocab_provenance IN ('none', 'exact', 'legacy_flat'))`
  - `is_full_suite INTEGER NOT NULL CHECK (is_full_suite IN (0, 1))`
- Clean up `model_excluded_runs` (remove the `1` orphan record and add `FOREIGN KEY (run_id) REFERENCES eval_runs(run_id) ON DELETE CASCADE`).
- **Fix `replaceRunScores()` overwrite bug (`hc` finding fixed):**
  - Currently `eval-db.ts:1131` deletes all `sample_scores`, `sample_score_blobs`, and `run_slice_aggregates` across 5 callers (`runner.ts` execute/rescore, `import-traces.ts`, `semantic-judge.ts`, `audio-arbitrator.ts`).
  - Introduce **`upsertRunDimension(runId, dimensionId, sliceRows)`** so computing or refreshing `sem_mer` (or any future dimension) writes ONLY its own rows in `run_dimensions` + updates `sample_scores.ext_metrics_json` in place, **never deleting other dimensions, never wiping `audit_tag`/`audit_note`, and never rewriting `289 MB` of `sample_score_blobs`**!

---

## 3. Dimension Calculation & Weighted UMER (Fixing Every Real Math Bug)

### 3.1 Independent Dimensions (2-Axis Start, Plug-In Extensible)

1. **`rule_mer`** (Local CPU, ~ms, deterministic):
   - Computes `norm_mer = (sumS + sumD + sumI) / sumN` over valid speech samples (`norm_n > 0`), plus `sub_rate`, `del_rate`, `ins_rate`, `trad_simp_diff_count`, `script_folded_mer`.
   - Domain is strictly **`[0, +∞)`** (live DB has `1,006` samples with `Rule MER > 100%`, max `19,270.59%`). If `sumN === 0` (e.g. pure non-speech suite or `0/557` failed run), `value = NULL`.
2. **`sem_mer`** (LLM Semantic Judge, cached by `(pair_hash, judge_model)`):
   - Zero-cost gate skips `rule_mer === 0` and empty speech outputs; evaluates remaining speech clips and aggregates token-weighted `sem_mer_text = sum(sem_err_i * N_i) / sum(N_i)`, plus `critical_error_rate` (explicitly named `critical_error_rate`, not `CER`), `semantic_waived_rate`, and `suspected_dirty_gt_count`.
   - **Audio Arbitration non-mutation (`hc` finding fixed):** `details_json` keeps pure text `sem_mer_text` permanently intact, and stores `arb_sem_mer` (full speech population with `gemini-decision-2` overrides applied) alongside it when audio arbitration has run—never overwriting pure text scores.
   - Runs without completed semantic judging are explicitly recorded as `status = 'pending'` (`evaluated_count / eligible_count`), never hidden.
3. **Adding Future Dimensions (`fmt_mer`, `entity`, `hallucination`, `streaming_latency`, `diarization`, ...):**
   - Implement one small evaluator function `(run, samples, traces) -> sliceRows` and register its `dimension_id`.
   - Run `speedo eval-dim <dimension_id> [--run <id> | --suite <id>]` — computes purely from existing saved traces/outputs (**0 ASR calls**) and writes rows into `run_dimensions` without touching `rule_mer`, `sem_mer`, or `sample_score_blobs`.

### 3.2 Dynamic Weighted UMER (Computed at Read/UI Time, Never Hardcoded in DB)

$$\text{UMER}(w) = \text{round}_6\!\left(\frac{\sum_{d} w_d \cdot v_d}{\sum_{d} w_d}\right), \qquad \text{Accuracy \%} = \text{round}_2(\max(0, 1 - \text{UMER}) \times 100)$$

- **Default formula:** `0.40 × rule_mer + 0.60 × sem_mer` (using `arb_sem_mer` when available by default, matching all `379` historical judged runs within `1e-6`, with an option to switch to pure text `sem_mer_text`).
- **No per-term clipping (`hc` finding fixed):** Edit-distance error rates stay unclipped `[0, +∞)` inside the weighted sum (matching live max UMER `194.9902%`); clipping applies ONLY to display Accuracy.
- **Weight changes only affect final ranking:** Stored `rule_mer` and `sem_mer` never change when the user switches presets (`40/60 Standard`, `100/0 Literal Rule`, `20/80 Semantic`, `0/100 Pure Sem`, or custom sliders persisted in `app.sqlite`).
- **Honest Missingness (No Silent Apples-to-Oranges):**
  - If a weighted formula needs `sem_mer` (weight `> 0`) and a run has `sem_mer.status = 'pending'`, default strict mode marks the cell **`Incomplete (Missing Sem MER)`**, shows a dimmed `~Rule MER` reference value + a 1-click **"Compute Sem MER"** button, and separates it from complete runs in rankings!
  - Adding `sem_mer` (or any future dimension) to an existing run—including the `58` active runs containing speech `empty` outputs—**ALWAYS invokes 0 ASR calls**.

---

## 4. Zero-Re-Run Data Migration (`eval.sqlite` v7 → v8)

### 4.1 Safe Offline Clone-and-Swap (`speedo migrate-v8`)

Addresses the WAL concurrency & legacy-writer findings cleanly without complex runtime machinery:

1. **Pre-Flight Check:** Stop running Speedo server/CLI writers; check no other process holds `eval.sqlite` open.
2. **Consistent Backup:** Open production DB with `PRAGMA locking_mode = EXCLUSIVE`, run `BEGIN EXCLUSIVE; COMMIT;` + `PRAGMA wal_checkpoint(TRUNCATE)` (verifying `busy === 0 && log === checkpointed`), and snapshot via `VACUUM INTO '~/.speedo/backups/eval.v7.<timestamp>.sqlite'` (verified on `bun:sqlite`: blocks any uncooperative v7 writer with `database is locked`).
3. **Backfill on Staging Clone (`eval.sqlite.v8.staging`):**
   - **Vocab backfill:** Insert `'none'`, sync all on-disk `glossary.json` (`is_active = 1`) + all `23` `dataset_glossaries` rows (preserving `model_used` and any DB-only glossaries), and group all historical `eval_runs.invoke_config_json.hotwords` chronologically into immutable `vocab_versions` (`v2.0.0`, `hist-1`, `hist-2`, `custom`) with `eval_runs.vocab_provenance = 'none' | 'legacy_flat'`.
   - **Model params & health backfill:** Extract `model_params_key` (separating the `16` `clean`/`verbatim`/`vad`/`locale` runs cleanly from `default`) and `is_full_suite` (separating the `3` partial runs `40/260`, `34/200`, `68/108`). Prune the `1` orphan row in `model_excluded_runs` and add FK.
   - **Dimension backfill (`100%` of all `629` runs & all `21,675` slices — 0 ASR calls, 0 LLM calls):**
     - Copy every slice's `norm_mer` (+ `sub/del/ins`, `sumS/D/I/N`) into `run_dimensions(dimension_id = 'rule_mer')` — explicitly preserving `NULL` for the `5` `NULL`-MER runs (including the two `0/557` failed runs) and preserving all `1,668` excluded `missing_trace` rows untouched.
     - Copy every judged slice's `semMer` (separating pure `textSemErrorRate` vs audio override `arb_sem_mer`) into `run_dimensions(dimension_id = 'sem_mer', status = 'computed')`, and mark unjudged runs (`233` active) explicitly as `status = 'pending'`.
   - Set **`PRAGMA user_version = 8`** (never `schema_version`).
4. **Verification Gate Before Swap:** Checkpoint staging (`wal_checkpoint(TRUNCATE)` → `journal_mode = DELETE`), reopen standalone, assert:
   - `PRAGMA user_version === 8`, `integrity_check === 'ok'`, `foreign_key_check` empty;
   - **100% run & slice `rule_mer` parity** (within `1e-6`, plus exact `NULL === NULL`);
   - **100% judged run UMER parity** across all `379` historical judged runs (active + excluded, including audio overrides) within `1e-6`;
   - **100% `audit_tag`, `audit_note`, and `dataset_glossaries.model_used` preserved**.
5. **Atomic Swap:** Verify production DB unchanged since backup, close handle, remove stale `-wal`/`-shm`, `rename(staging, eval.sqlite)`, reopen in WAL mode, and re-verify `user_version = 8`. Provide `--dry-run` (strictly read-only preview).

---

## 5. Simplified UI & UX (`packages/web`, `@nocoo/basalt` + MVVM + EN/ZH)

The UI shifts from cluttered, overlapping cards to **one consistent 4-Axis Filter Bar** and **honest real-time state display**:

### 5.1 Unified 4-Axis Filter Bar (Leaderboard & Runs)

| Control | Options | Purpose |
| :--- | :--- | :--- |
| **1. 模型 & 参数** (`Model & Params`) | Track (`Batch` / `Streaming`) · Model multi-filter · Toggle `显示参数变体` (`Clean` / `Verbatim` / `Client RMS`) | Compare default models cleanly, or inspect parameter variants side-by-side without polluting defaults. |
| **2. 评测集** (`Suite`) | Focus Lens (`Overall` / `EN` / `ZH` / `JA` / `Meetings` / `Redline`) · Single Suite picker · Size scope (`<300` / `≥300` / `All`) | One clean place to pick which suite(s) you're looking at. |
| **3. 词表版本** (`Vocab Version`) | `无词表 (Baseline)` · `当前最新词表` · `指定版本 (v1 / v2 / Custom)` · `对比：无词表 vs 词表` | Clearly shows and filters exact vocab version on every run—never silently mixing `v1` and `v2`. |
| **4. 评测维度 & UMER 权重** (`Dimension & Weights`) | `UMER (40/60 默认)` · `Rule MER` · `Sem MER` · *(future dims)* · **权重调节 Popover** (drag sliders, instant 60fps re-rank!) | Clearly separates independent dimension values from weighted ranking formula. |

### 5.2 Honest Real State Badges (Zero Silent Pretending)

Every cell / run row displays its exact true state unambiguously:
- **Complete:** e.g. `6.82%` (hover/expand shows `Rule 9.1% · Sem 5.3% · Glossary v2.0 (54词)`).
- **Missing Dimension:** dimmed `~9.1%` + clear **`缺 Sem MER`** badge + 1-click **"补算 Sem"** (0 ASR calls), segregated below complete rows in default strict ranking.
- **Unhealthy / Partial:** explicit **`失败 (0/557)`**, **`流式过载`**, or **`部分样本 (40/260)`** badge—never mixed into default rankings.
- **Not Run / Unsupported:** explicit **`未跑`** or **`不支持词表`** (e.g. Cohere under vocab filter).

### 5.3 Targeted Improvements on Existing Pages (No Bloated New Pages)

- **Leaderboard (`/stt/leaderboard`):** Replace overlapping legacy filter strips with the clean 4-Axis Bar + live UMER Weight Popover; keep the core standings table + suite matrix cleanly synchronized on the same 4 filters; show vocab version badges directly on every run.
- **Suites (`/stt/suites`):** Add a compact **词表版本历史** drawer/tab per suite showing `Active` vs `hist-1..N`, term counts, and term diff.
- **Runs (`/stt/runs`) & Replay (`/stt/replay`):** Show `Model Params` badge + exact `Vocab Version` badge (`Baseline`, `v2.0.0 · 54词`, `hist-1 · 45词`) + independent `Rule MER` & `Sem MER` cards (`Text Sem` vs `Audio Arb Sem`) + live UMER weighting derivation formula (`w1 × Rule + w2 × Sem`).

---

## 6. Clean 3-Phase Delivery Plan

| Phase | Deliverables | Verification Gate |
| :--- | :--- | :--- |
| **Phase 1: Schema v8, Vocab Versions, 2-Dim Storage & Migration** | Shared `DimensionId` (`rule_mer`, `sem_mer`) + unbounded weighted UMER engine; `vocab_versions` & `run_dimensions` DDL + `eval_runs` columns; `upsertRunDimension()` replacing destructive `replaceRunScores()` across all 5 callers; `speedo migrate-v8 [--dry-run]`; new CLI `speedo eval-dim <dim>` & `speedo vocab ls`. | Fresh-vs-upgrade schema parity; live-clone dry-run & migration passes `user_version = 8`, `integrity_check`, `foreign_key_check`, 100% `rule_mer` (incl. `NULL`) & 100% `379` judged UMER parity (`1e-6`), zero `sample_score_blobs` rewrite on `sem_mer` update, 0 ASR calls on existing runs (incl. `58` speech-`empty` runs), legacy v7 writer blocked by `EXCLUSIVE` lock. |
| **Phase 2: API & Simplified 4-Axis UI** | Update `/api/overview`, `/api/runs`, `/api/vocabs`, `/api/profiles` to return `modelParamsKey`, `vocabVersion`, and independent `dimensions` (`rule_mer`, `sem_mer`, status); simplify Leaderboard into the unified 4-Axis Filter Bar + live UMER Weight Popover + honest state badges; add Vocab Version labels across Runs/Suites/Replay + Suite glossary history tab; EN+ZH i18n. | `bun run check`, `i18n.state.test.ts`, L1 `>=90%`, L3 + Playwright L4 E2E, Light/Dark & EN/ZH visual verification at `1280×800`. |
| **Phase 3: Legacy Cleanup & Extensibility Ready** | Drop deprecated `dataset_glossaries` and hardcoded `unifiedMer` persistence; verify adding a 3rd dimension (e.g. `fmt_mer`) plugs straight into `run_dimensions` + UMER weights with zero schema changes and zero ASR re-runs; update `AGENTS.md`. | Full CI quality gate green, zero legacy shims. |
