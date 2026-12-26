---
name: speedo-vocab-craft
description: "Design, iterate, red-team, lint, persist, and cross-model verify high-precision ASR suite glossaries (glossary.json) with strict Holdout anti-overfitting discipline."
---

# Speedo Suite Vocabulary Crafting (`glossary.json`)

Build and upgrade per-suite fixed vocabularies (`<suiteDir>/glossary.json`, auto-synced to `~/.speedo/eval.sqlite`) that deliver statistically significant accuracy and entity-recall gains across ASR models without overfitting the evaluation set or diluting contextual biasing.

## Core Architecture & Contracts

1. **Authoritative Source of Truth**: `<suiteDir>/glossary.json` (checked into Speedo for built-in suites `suites/`, or into the external suite repo such as `teams-eval-cases/suites/`). Speedo auto-syncs `glossary.json` into `~/.speedo/eval.sqlite` on `datasets`, `suite-glossary`, `run --use-suite-glossary`, and Web API reads.
2. **Hard Ceiling & Prefix Ordering**: `SUITE_GLOSSARY_MAX_TERMS = 1000` is a **ceiling**, never a filler target. Order `entries` strictly from highest to lowest value (`P0` → `P1` → `P2` → `P3`) because capacity-bounded adapters take a prefix:
   - `P0` (Top 1–80): highest-value proper nouns, rare personal/brand names, acronyms, and domain terms. Automatically captured by `local-whisper-http` (safe prefix `<= 35` terms / `<= 300` chars) and `fun-asr-realtime` (`weight=5` for Top 50).
   - `P1` (81–200): secondary attested entities (`azure-mai-2` 200-term cap; `fun-asr-realtime` `weight=3` for 51–150).
   - `P2` (201–500): long-tail attested domain entities (`fun-asr-realtime` `weight=2` for 151–500).
   - `P3` (501–1,000): reserved for very large suites (`>= 500` cases) only when size ablation proves net positive gain.
3. **Per-Language & Non-Speech Bucketing**:
   - Single-language suites omit `lang` (flat list).
   - Multilingual suites (`>= 2` language buckets) **must** tag every entry with `lang` (`en`, `zh-CN`, `zh-TW`, `ja`, `ko`, `fr`, `de`, `es`, `it`, `yue`, `ar`, `fa`, comma-separated pairs like `zh-TW,en`, or `all` for genuinely shared cross-script tokens). Keep Simplified (`zh-CN`/`zh-Hans`) and Traditional (`zh-TW`/`zh-Hant`) strictly isolated.
   - `EvalRunner` automatically strips hotwords (`hotwords: undefined`) for every `isNonSpeechFixture: true` clip and executes each language bucket contiguously so single-slot vocab adapters (DashScope) never race across languages.

## Workflow (Anchor → Firewall → `hc` 3-Role Iteration → Cross-Model Verify)

### Step 1 — Anchor Baseline & Deterministic 70/30 Speaker Split

1. Verify provider readiness on the anchor model (`azure-mai-2.5`):
   ```sh
   bun run speedo -- probe azure-mai-2.5 --json
   ```
2. Check existing baseline (`hw=0`) and legacy glossary runs in `~/.speedo/eval.sqlite`; run any missing baseline on `azure-mai-2.5`.
3. Create a deterministic, speaker-isolated **Dev 70% / Holdout 30%** split stratified by `(slice, language)` (`split.json` in temporary scratch outside Git). Verify **0 speaker overlap** between Dev and Holdout.

### Step 2 — `hc` 3-Role Anti-Overfitting Iteration

Never let the drafting agent see Holdout transcripts, Holdout bad cases, or Holdout scores:

- **`steering` (caller)**: Owns `split.json`, executes all `speedo run` / `suite-glossary --lint` / paired bootstrap evaluations, enforces the Holdout firewall, and makes final selection.
- **`coding` (`hc` Codex terminal `vocab-coder`)**: Receives **Dev-only** transcripts, Dev bad cases, Dev slice coverage, and legacy glossary terms (if upgrading). Produces candidate `glossary.json` with `tier`, `category`, `lang` (if multilingual), and `rationale`.
- **`reviewing` (`hc` Codex terminal `vocab-reviewer`)**: Red-teams candidate terms against the 5 Veto Red Lines + 3 Empirical Laws below, returning structured `APPROVE` / `REQUEST_CHANGES` with P0/P1 findings. From Round 2 onward, review only incremental diffs and open P0 items; converge within `<= 4` rounds.

### Step 3 — Mandatory 5 Veto Red Lines & 3 Empirical Laws

Reject (`P0`) any term violating these rules:

1. **No Common/Generic Words**: Everyday nouns/verbs and common technical generics (`bug`, `debug`, `agile`, `mobile app`, `code review`, `update`, `release`, `长镜头`, `瘫痪`, `气喘`) are banned even if misrecognized.
2. **No Sentence Fragments**: Reject phrases `> 4` English words or `> 8` CJK characters (unless a verified official title/organization name) and any term with sentence punctuation.
3. **No Dirty-GT Overfitting**: Never add misspelled ground truth or speaker slips; tag those via `speedo audit` instead.
4. **No Dead Terms or Redundant Substring Stacking**: Every term must be attested in transcripts (0 zero-hit dead terms) without stacking overlapping parent/child variants (e.g. avoid four `Chase Sapphire*` variants).
5. **No Cross-Script / Cross-Language Pollution**: Tag multilingual entries with exact `lang` buckets; never mix Simplified and Traditional forms inside the same Chinese bucket.

**Four Empirical Laws (Verified on Pilots & Wave 2):**

- **Anti-Dilution Law**: Unspoken zero-hit "domain sibling" terms actively dilute contextual biasing on `MAI-2.5` and degrade blind Holdout. Always run a size/prefix ablation if expanding beyond core attested entities.
- **Brand/Verb Homograph Rule**: Block brand names that double as high-frequency everyday words (e.g. `Discover` as an English verb) unless disambiguated as a multi-word proper noun (`Discover It`).
- **Episodic Legacy Preservation**: When upgrading an existing glossary on a suite composed of independent episodes/films/speakers split into Dev/Holdout, do **not** blindly drop clean, non-generic proper nouns from the legacy glossary just because they have 0 Dev hits—verify full-suite attestation (via `steering`) and prune only dead/generic/misspelled terms.
- **Non-Latin & Japanese Script Purity Law**: In Japanese (`ja`) suites, exclude Katakana transliterations of English software brands (e.g. `エクセル`, `パワーポイント`), fullwidth ASCII (`ＴＥＬＡＳＡ`), and mixed Latin tokens inside a Japanese `phrase_list`—both induce cross-script destabilization and blind Holdout regression (`+0.36pp`–`+0.39pp` on `focus-ja-100`; `+0.17pp` on `golden-meetings`); when a Japanese meeting bucket has minimal clean proper-noun headroom, leave `lang: "ja"` empty so Japanese clips run unperturbed. Likewise, never inject Latin hotwords (e.g. `Azure`, `Kubernetes`) into low-resource non-Latin language buckets (`ur`, `as`, `bn`, `or`, etc.), which flips Auto-LID scripts (e.g. Urdu Perso-Arabic → Hindi Devanagari, `+7.45pp` on `synth-p2-expansion`).

### Step 4 — Quantitative Acceptance Gates (Anchor Model)

All 4 gates must pass before freezing `<suiteDir>/glossary.json`:

- **4a Anti-Overfitting**: Blind Holdout 30% MER improves or stays non-regressing, `U-WER` degradation `<= +0.2pp`, `Win/Loss >= 2.0`, `reviewing` verdict `APPROVE` (`0 P0`), `looping_rate` / `false_emission_rate` non-increasing.
- **4b Completeness & Hygiene**: `bun run speedo -- suite-glossary <datasetId> --from-file <path> --lint --json` passes with `ok: true` (`0` errors, `0` dead terms, balanced slice coverage, `0` `unbucketed_multilingual` warnings on multilingual suites).
- **4c Statistical Improvement**: Speaker-clustered Paired Bootstrap (`compareRunsClusteredBootstrap`, pure Rule Norm MER when unjudged) reaches `statistically_better` (`p < 0.05`) vs no-vocab baseline (and improves on or beats legacy glossary).
- **4d Ceiling & Prefix Order**: Total terms `<= 1,000`, strictly `P0 -> P1 -> P2 -> P3` ordered, with prefix-budget check verified.

### Step 5 — Persist, Sync & Cross-Model Verification

1. Import and write authoritative `<suiteDir>/glossary.json` + sync DB:
   ```sh
   bun run speedo -- suite-glossary <datasetId> --from-file <candidate.json> --json
   bun run speedo -- suite-glossary <datasetId> --lint --json
   ```
2. Cross-model verify with `--use-suite-glossary` across core non-Gemini models (**skip Gemini series by default** unless explicitly requested by user):
   - Dedicated biasing: `azure-mai-2.5` (anchor), `azure-mai-2` (200 cap), `fun-asr-realtime` (500 cap, tiered 5/3/2 weights)
   - Local Kiwy MLX (run sequentially at `--concurrency 1`): `qwen3-asr`, `local-whisper-http` (auto-bounded P0 `<= 35` terms / `<= 300` chars)
3. Clean up all `hc` terminals and temporary scratch files, then commit `<suiteDir>/glossary.json` as an atomic commit (`feat(vocab): add curated glossary for <suite>`) without pushing.

## Model Biasing Profiles Reference

| Provider | Mechanism | Effective Capacity / Safeguard | Notes |
| --- | --- | --- | --- |
| `azure-mai-2.5` | `phrase_list` | 10,000 terms (anti-dilution applies) | Primary anchor model |
| `azure-mai-2` | `phrase_list` | 200 terms (`P0 + P1` prefix) | Strong transfer from MAI-2.5 P0 |
| `fun-asr-realtime` | `custom_vocabulary` | 500 terms (tiered weights `5 / 3 / 2`) | Diacritics auto-stripped; runner groups by lang bucket |
| `qwen3-asr` | `prompt` | Context prompt (per-lang bucketed) | Watch incomplete EN lists for prompt recitation |
| `local-whisper-http` | `initial_prompt` | Safe P0 prefix (`<= 35` terms / `<= 300` chars) | Adapter-enforced to prevent 224-token looping |
