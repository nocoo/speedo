---
name: speedo-synth-cases
description: "Design, compile, gate, align, and seal deterministic TTS synthetic ASR readiness suites from declarative blueprints."
---

# Speedo Synthetic ASR Readiness Suites (`speedo-synth-cases`)

Build and maintain controllable synthetic STT/ASR evaluation probes (multilingual surface contracts, code-switching anti-translation, accent × domain terminology adaptation ladders, disfluency dual-reference, foreground/background SIR chatter, and streaming integration contracts) without ad-hoc LLM scripting drift.

## Core Principles

1. **Spec-as-Data, Zero Ad-Hoc Scripts**: Never write one-off TTS scripts or hand-edit `manifest.jsonl`. Author declarative JSON under `<suite-repo>/blueprints/` (`personas.json`, `domains/*.json`, `suites/*.json`) and compile via [`scripts/synth_suite.py`](../../../scripts/synth_suite.py).
2. **`text` vs `style` Separation**: Keep `text` (`refFormatted`) 100% pure ground truth. Place accent profiles, speaking rate, micro-pauses, and domain `pronunciationHint` notes exclusively into TTS `style` (auto-assembled by `synth_suite.py` for `system0-speech-generation-gemini`).
3. **Immutable Take Lock & Suite Versioning**: Dry TTS takes are cached content-addressed in `~/.speedo/synth-cache/` and locked via `<blueprints>/takes.lock.json` (`requestDigest -> wavSha256`). Reroll only in staging; once a `-v1.0` suite is sealed, publish changes as `-v1.1`.
4. **Physical Isolation from Real-World Suites**: Synthetic suites use the `synth-*` prefix, live in the external suite repo (`~/workspace/work/teams/teams-eval-cases/suites/`), and carry `"synthetic_probe"` in `tags.phenomena` so synthetic results are never blended into real-recording leaderboards.

## Declarative Blueprint Layout (`<target-repo>/blueprints/`)

```text
<target-repo>/
├── blueprints/
│   ├── personas.json                 # Stable personaId -> Gemini voice + baseStyle accent/cadence card
│   ├── domains/
│   │   ├── semiconductor_tw.json     # canonical + pronunciationHint + phoneticDistractors
│   │   ├── cloud_ai_infra.json
│   │   ├── biopharma.json
│   │   └── global_finance.json
│   ├── suites/
│   │   ├── synth-comprehensive-200-v1.0.json
│   │   ├── synth-integration-32-v1.0.json
│   │   └── synth-locale-canary-260-v1.0.json
│   └── takes.lock.json               # Locked requestDigest -> chosen dry WAV SHA-256
└── suites/                           # Compiled Speedo suites + catalog.json + registry.json
```

## Deterministic 6-Step Pipeline (`scripts/synth_suite.py`)

Run from the Speedo repo root:

```sh
# 1. Static schema, entity-substring, pronunciation-leak & quota check (offline, 0 cost)
uv run scripts/synth_suite.py validate --repo ~/workspace/work/teams/teams-eval-cases

# 2. Plan dry TTS cache hits (reuse) vs new Gemini 3.8 TTS requests (generate) vs local mixes
uv run scripts/synth_suite.py plan --repo ~/workspace/work/teams/teams-eval-cases

# 3. Render missing dry stems via Gemini 3.8 TTS + run deterministic DSP recipes & acoustic gate
uv run scripts/synth_suite.py build --repo ~/workspace/work/teams/teams-eval-cases --workers 6

# 4. Optional word-level forced alignment on supported languages via Kiwy (:37070)
bun run speedo -- align --dataset synth-comprehensive-200-v1.0

# 5. Verify RIFF headers, SHA-256, lockfiles, and Speedo loader compatibility
uv run scripts/synth_suite.py verify --repo ~/workspace/work/teams/teams-eval-cases
bun run speedo -- datasets
```

### Supported Deterministic Acoustic Recipes (`recipe.kind`)

- `clean_dry`: Single stem loudness-normalized to `-16 LUFS` (`16kHz 16-bit Mono PCM WAV`).
- `meeting_bandpass`: `200 Hz–7.6 kHz` conference bandpass + subtle early reflection.
- `bg_speech_sir`: Active-overlap RMS calibrated mix of foreground stem (`0 dB`) and `bgStemId` attenuated to `sirDb` (`18`, `12`, or `6`), populating `probeContract.bgForbiddenTerms`.
- `silence_keepalive`: Two-part utterance (`partAStemId` + `gapSeconds` of `-62 dBFS` seeded room-tone + `partBStemId`), populating `probeContract.postGapRequiredTerms`.
- `multi_speaker_turns`: Ordered `turns[]` (`speaker`, `stemId`, `gapBeforeMs` supporting positive pauses or negative overlaps), computing exact `[startMs, endMs]` `groundTruth.speakerTurns`.

## How to Extend Safely

- **Add a new language or locale**: Add a 4-sample block to `suites/synth-locale-canary-*.json` (with `probeContract.expectedScript` and `noInternalScriptSpaces`), bump version if prior version was sealed, and run `validate -> plan -> build`. Existing locked stems are 100% reused (`0` TTS calls).
- **Add a new industry domain**: Add `blueprints/domains/<domain>.json` with `canonical`, `pronunciationHint`, and `phoneticDistractors`; reference `domainId` in suite samples so hints auto-attach to TTS `--style` and compile into `glossaries/vocab_{0,50,1000,10000}.json`.
- **Run 4-Arm Adaptation Scaling on `MAI-2.5` Batch**:
  ```sh
  SUITE_DIR=~/workspace/work/teams/teams-eval-cases/suites/synth-comprehensive-200-v1.0
  bun run speedo -- run --provider azure-mai-2.5 --dataset synth-comprehensive-200-v1.0 --mode batch
  bun run speedo -- run --provider azure-mai-2.5 --dataset synth-comprehensive-200-v1.0 --mode batch --hotwords-file "$SUITE_DIR/glossaries/vocab_50.json"
  bun run speedo -- run --provider azure-mai-2.5 --dataset synth-comprehensive-200-v1.0 --mode batch --hotwords-file "$SUITE_DIR/glossaries/vocab_1000.json"
  bun run speedo -- run --provider azure-mai-2.5 --dataset synth-comprehensive-200-v1.0 --mode batch --hotwords-file "$SUITE_DIR/glossaries/vocab_10000.json"
  ```

## Rules

- Never place pronunciation hints or stage directions inside `text`; `validate` rejects bracketed directions or leaked hints.
- Never run 1k/10k hotword files against `azure-mai-2-stream` (streaming has no contextual biasing) or 200-cap `azure-mai-2`; `--hotwords-file` fails closed on capacity violations.
- After sealing new suites in `teams-eval-cases`, follow [`speedo-datasets`](../speedo-datasets/SKILL.md) to commit per suite and sync secondary backups (`bun run datasets:backup`).
