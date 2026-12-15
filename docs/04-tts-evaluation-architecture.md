# 04 · TTS Evaluation Architecture, Podcast Acoustic Diagnostics & Dual-Domain Symmetry

> This document specifies the complete architecture for adding **Text-to-Speech (TTS) Model Evaluation** to `speedo`, physically isolated from STT evaluation while establishing symmetric `/api/stt/*` and `/api/tts/*` APIs and `/stt/*` and `/tts/*` frontend routes. It synthesizes industry TTS benchmarks (`Seed-TTS-Eval`, `ZTTS2-Eval`, `EmergentTTS-Eval`, `VERSA`, `UTMOSv2`, `DNSMOS`, `TTS-Arena`), local Kiwy loopback runtimes (`127.0.0.1:37070`), and real-world podcast production diagnostics distilled from `his.fm`.

---

## 1. Design Decisions & Architectural Invariants

All core architectural choices are finalized as follows:

1. **Strict STT / TTS Physical Isolation & Symmetry (No Legacy Aliases)**:
   - Migrate all existing STT domain HTTP endpoints directly to `/api/stt/*` and delete root-level STT routes without backward-compatibility shims.
   - Mirror all TTS domain HTTP endpoints under `/api/tts/*`.
   - Keep only cross-domain system infrastructure directly under `/api/*` (`/api/live`, `/api/settings*`, `/api/suite-sources/browse`, `/api/suite-sources/pick-native`).
   - Align Web URLs symmetrically as `/stt/*` (10 STT views), `/tts/*` (6 focused TTS views), and shared `/settings`, toggled via a top-level `STT | TTS` domain switcher in `AppFrame`.
   - Separate built-in public suites (`suites/` vs `tts-suites/`), runtime artifacts (`~/.speedo/runs/` & `~/.speedo/playground/` vs `~/.speedo/tts/runs/` & `~/.speedo/tts/playground/`), and SQLite tables (STT tables vs Schema v6 `tts_*` tables in `~/.speedo/eval.sqlite`).

2. **Immutable Capture & Zero-Cost Rescore with Human-Rating Protection**:
   - Synthesis runners persist raw native-sample-rate audio (`24000 Hz`, `44100 Hz`, etc.; never downsample stored TTS outputs to 16 kHz) and monotonic `performance.now()` capture traces (`.tts.json`).
   - Pure-TS acoustic DSP diagnostics, frozen STT round-trip normalization, neural MOS/speaker scoring, and run-level aggregations can be recomputed offline via `Rescore` at zero TTS API cost.
   - Human ratings (`0.0–5.0` in `0.5` steps, defect tags, notes) live in a dedicated `tts_human_ratings` table and are preserved verbatim across every `Rescore`.

3. **Three-Track Evaluation Without Black-Box Blending**:
   - **Track 1 (Deterministic Physical DSP + Frozen STT Round-Trip + Lightweight Neural Quality/Speaker)**
   - **Track 2 (Audio-LLM Listening Judge: 5-Axis Pointwise + Debiased Pairwise A/B)**
   - **Track 3 (Human 0–5 Rating Studio with Real-Podcast Anchor + Loudness-Matched Blind A/B Elo)**
   - Leaderboards display `Auto Score`, `Human MOS (n)`, `Blind A/B Elo (95% CI)`, loudness stability (`LUFS ± σ`), and podcast defect guardrail rates side by side; never collapse human and automated scores into one opaque scalar.

4. **Initial Provider Matrix & Judge Routing**:
   - **Local Kiwy (`http://127.0.0.1:37070`)**: `kiwy-fish-drama-3` (`tts/default`, ~44 GiB exclusive) and `kiwy-fish-s2-pro` (`tts/fast`, ~7.5 GiB), using Kiwy `/api/voices` cloned reference voices.
   - **Cloud (Reusing Existing Credentials)**: `spero-tts` (Spero API key), `gemini-tts` (`gemini-2.5-flash-preview-tts` / `gemini-2.5-pro-preview-tts`, 30 `his.fm` preset voices), and `larky-mai-voice` (`MAI-Voice-2.1` via Larky Gateway; never Flash).
   - **Audio-LLM Dual Routing**: clips `<= 30s` default to local Kiwy `qwen-audio-3.1-jev-4bit` (`POST /v1/audio/decisions`); longform clips `> 30s` automatically route to cloud `Gemini Audio` (with an optional override to force Gemini Audio across all clips for unified scale).

5. **Explicit Non-Goals (Avoid Academic Over-Engineering)**:
   - Do **not** implement `TTSDS2` Wasserstein/FID distribution distances (unstable on 10–50 curated podcast samples and opaque for debugging).
   - Do **not** implement reference-aligned frame-level metrics (`MCD`, `PESQ`, `STOI`, `F0-RMSE`), which penalize expressive podcast pacing and prosody.
   - Do **not** build multi-tenant crowdsourcing anti-cheat or Krippendorff's alpha governance (Speedo is a single-operator / small-team local precision workbench).

---

## 2. Dual-Domain Topology & Route Symmetry

```mermaid
flowchart LR
    Shell["AppFrame (STT | TTS Switch)"] -->|/stt/*| SttUI["STT Views (10)"]
    Shell -->|/tts/*| TtsUI["TTS Views (6)"]
    Shell -->|/settings| SettingsUI["Shared Settings"]

    SttUI -->|/api/stt/*| SttApi["STT Server Routes"]
    TtsUI -->|/api/tts/*| TtsApi["TTS Server Routes"]
    SettingsUI -->|/api/settings| InfraApi["Shared System Routes"]

    SttApi --> SttStore["suites/ + ~/.speedo/{runs,playground}/ + STT Tables"]
    TtsApi --> TtsStore["tts-suites/ + ~/.speedo/tts/{runs,playground}/ + tts_* Tables"]
    TtsApi --> Kiwy["Kiwy Loopback :37070\n(Fish TTS, Voices, Qwen3-ASR, Whisper, Aligner, Diarizer, Jev, DNSMOS/UTMOS)"]
    TtsApi --> Cloud["Cloud TTS & Judges\n(Spero, Gemini TTS/Audio, Larky MAI-Voice, Magpie)"]
```

### 2.1 Symmetric HTTP API Contract

Legacy root STT endpoints (`/api/overview`, `/api/datasets*`, `/api/runs*`, `/api/playground*`, `/api/groups*`, `/api/compare`, `/api/ai-evaluations*`, `/api/providers*`, `/api/semantic-judge*`, `/api/suite-sources` CRUD) are removed directly when moving to `/api/stt/*`.

| Shared Infra (`/api/*`) | STT Domain (`/api/stt/*`) | TTS Domain (`/api/tts/*`) |
| :--- | :--- | :--- |
| `GET /api/live` | `GET /api/stt/overview` | `GET /api/tts/overview` |
| `GET\|PUT /api/settings` | `GET /api/stt/datasets`, `/:id`, `/:id/slices`, `/:id/cases/:sid/history`, `/:id/audio/:sid`, `/:id/note`, `/:id/glossary*`, `/preview-selector` | `GET /api/tts/datasets`, `/:id`, `/:id/ref-audio/:vid`, `/preview-selector` |
| `POST /api/settings/sync-roso` | `GET\|POST /api/stt/suite-sources`, `/reload`, `PATCH\|DELETE /:id` | `GET\|POST /api/tts/suite-sources`, `/reload`, `PATCH\|DELETE /:id` |
| `POST /api/suite-sources/browse` | `POST /api/stt/providers/:id/probe` | `GET /api/tts/providers`, `POST /api/tts/providers/:id/probe`, `GET /api/tts/voices` |
| `POST /api/suite-sources/pick-native` | `GET /api/stt/playground`, `POST /run`, `GET\|HEAD /:id/audio` | `GET /api/tts/playground`, `POST /run`, `GET\|HEAD /:id/audio/:targetKey` |
| — | `GET /api/stt/runs/events` (SSE), `POST /runs`, `POST /runs/rescore`, `GET /runs/:id`, `/samples`, `/samples/:sid`, `/traces/:sid`, `/bad-cases`, `PATCH /samples/:sid/audit`, `PUT /exclude`, `POST /semantic-judge`, `GET /semantic-judge/stats` | `GET /api/tts/runs/events` (SSE), `POST /runs`, `POST /runs/rescore`, `GET /runs/:id`, `/samples`, `/samples/:sid`, `GET\|HEAD /samples/:sid/audio`, `/traces/:sid`, `PUT /exclude`, `POST /audio-judge`, `PUT /samples/:sid/human-rating` |
| — | `POST /api/stt/groups`, `/groups/from-runs`, `POST /api/stt/compare`, `GET\|POST /api/stt/ai-evaluations*` | `POST /api/tts/groups`, `POST /api/tts/compare` (incl. Pairwise Audio-LLM & Paired Bootstrap), `GET\|POST /api/tts/ab-votes`, `GET\|POST /api/tts/ai-evaluations*` |

### 2.2 Storage Layout

```text
speedo/
├── suites/                         # Built-in STT suites (unchanged)
└── tts-suites/                     # Built-in TTS suites (checked into Git, text + tiny ref metadata)
    ├── catalog.json                # TtsDatasetCatalog v1.0.0
    ├── tts-smoke-v1.0/             # 12 fast bilingual, TN, entity, punctuation cases (<=30s each)
    │   ├── dataset.json
    │   └── manifest.jsonl
    └── tts-podcast-hisfm-v1.0/     # Derived from his.fm voice-preview-sample.md + expressive & 2-speaker cases
        ├── dataset.json
        └── manifest.jsonl

~/.speedo/                          # Runtime state outside Git
├── app.sqlite (0600)               # Shared credentials + sttSuiteSources + ttsSuiteSources + ttsJudgeConfig
├── eval.sqlite (WAL, Schema v6)    # STT tables + isolated tts_* tables
├── runs/                           # STT runs
├── playground/                     # STT playground sessions
├── evaluations/                    # AI reports
└── tts/
    ├── runs/<run_id>/
    │   ├── audio/<sample_id>[__r<k>].wav     # Native sample rate PCM16 WAV
    │   └── traces/<sample_id>[__r<k>].tts.json
    ├── playground/<session_id>/<target>.wav
    └── anchors/                    # Optional user-pinned real-podcast 5.0 reference anchor clips
```

---

## 3. Podcast Acoustic Diagnostics (Pure-TS DSP + Neural Complement)

Every generated WAV clip passes through a deterministic pure-TypeScript acoustic analyzer (`packages/core/src/tts/dsp/acoustic-analyzer.ts`, `< 15 ms` per clip, zero external binary runtime requirement) targeting the four primary failure modes observed in `his.fm` podcast production:

### 3.1 Background Noise Floor (`noisy_floor`)
- **Problem**: Cloned voices and autoregressive vocoders leak room hiss, electrical hum, or static noise during inter-word pauses and underneath speech. Digital zero-padding (`0x0000`) at clip edges masks naive global noise-floor calculations.
- **Pure-TS Algorithm (20 ms frame / 10 ms hop)**:
  1. Compute per-frame RMS in dBFS across the active speech envelope `[leadingSilenceMs, durationMs - trailingSilenceMs]`.
  2. Exclude digital-zero frames (`RMS <= -90 dBFS`) before taking the **10th percentile RMS (`noiseFloorDbfs`)** so zero-padding cannot hide real inter-word hiss.
  3. Take the **75th percentile active-speech RMS (`speechRmsDbfs`)** and compute `snrDb = speechRmsDbfs - noiseFloorDbfs`.
  4. On pause frames (`RMS < speechRmsDbfs - 18 dB` and `> -90 dBFS`), run FFT to compute **`hfNoiseRatio`** (energy fraction above `4 kHz`) to isolate vocoder hiss / metallic buzz.
- **Neural Complement (Gap G4)**: Kiwy `DNSMOS (P.835)` ONNX scores **`dnsmos_bak`** (background cleanliness during active speech, catching continuous background noise overlapping speech where pause-only SNR underestimates) plus `dnsmos_sig` / `dnsmos_ovrl` and `utmosv2`.
- **Thresholds**:
  - Clean: `noiseFloorDbfs <= -55 dBFS` and `snrDb >= 35 dB`
  - Warning: `noiseFloorDbfs > -48 dBFS` or `snrDb < 28 dB`
  - Hard Flag (`noisy_floor`): `noiseFloorDbfs > -40 dBFS` or `snrDb < 22 dB` (or `dnsmos_bak < 3.2`)

### 3.2 Intra-Sentence Abnormal Pauses (`abnormal_pause`)
- **Problem**: Mid-clause dead air (`> 600 ms`) where no punctuation exists breaks podcast listening flow.
- **Pure-TS VAD + Alignment Attribution**:
  1. Scan 10 ms energy frames inside `[speechOnsetMs, speechOffsetMs]` using adaptive threshold `max(-45 dBFS, noiseFloorDbfs + 12 dB)` to enumerate all internal silence spans `[startMs, endMs]`.
  2. When word timings are available (from Track 1 frozen STT or Kiwy `Qwen3-ForcedAligner-0.6B`), classify each internal gap against source text punctuation:
     - **Sentence/paragraph boundary** (`.`, `。`, `?`, `？`, `!`, `！`, `\n`): expected pause up to `1200 ms` (paragraph up to `1800 ms`).
     - **Mid-clause (no terminal punctuation)**: flag any gap `> 600 ms` as `abnormal_pause` and store exact `{ startMs, endMs, durationMs, kind: 'abnormal_pause', surroundingText }` in `anomaly_spans_json`.
  3. Pure-DSP fallback (without alignments): flag any internal gap `> 900 ms` on single-sentence cases or `> 1500 ms` on multi-paragraph cases.

### 3.3 Mid-Utterance Timbre & Recording-Environment Shift (`timbre_shift`, `env_shift`, `spurious_speaker_swap`)
- **Problem**: Autoregressive TTS occasionally drifts mid-sentence or across chunk seams, sounding as if a different person took over or the microphone/room acoustics abruptly changed.
- **Three-Layer Detection**:
  1. **Layer 1 — Pure-TS Sliding-Window Acoustic Drift (`< 15 ms`, runs on every clip)**:
     - Segment voiced speech into `1.0 s` windows (`0.5 s` hop) and also compare voiced segments immediately before vs after every pause `>= 150 ms` (where chunk/attention shifts concentrate).
     - Extract **13-dim MFCC vectors** (Hann window -> radix-2 FFT -> 26-band Mel filterbank -> log -> DCT-II), **YIN fundamental frequency (`F0`) median** (in semitones), **spectral centroid & tilt** (distinguishing close-mic warm vs muffled/tinny/roomy), and **local pause noise floor**.
     - Compute adjacent cosine distance (`maxTimbreJump`, plus within-clip z-score), sustained F0 jump (`maxPitchJumpSt` sustained `> 0.8 s`), and adjacent pause floor delta (`envFloorJumpDb`).
     - Emit exact anomaly markers `{ startMs, endMs, kind: 'timbre_shift' | 'env_shift', value }` whenever:
       - `MFCC z-score > 2.8` and `cosDist > 0.25`, OR
       - sustained `maxPitchJumpSt > 4.0 semitones`, OR
       - `envFloorJumpDb > 8.0 dB` (room tone suddenly jumps).
  2. **Layer 2 — Kiwy Neural Speaker Purity & Reference Similarity (Gap G3)**:
     - On **single-speaker cases** (`expectedSpeakers === 1`), invoke Kiwy `POST /v1/audio/diarization` (`nemotron-3-diarization-8bit`). Any detected secondary speaker segment `> 0.8 s` sets `spurious_speaker_count = speakers.length - 1` and flags `spurious_speaker_swap` with exact timestamps.
     - On **two-speaker podcast dialogue cases** (`expectedSpeakers === 2`), invert the check: verify `speakers.length === 2` and flag speaker bleed/collapse if only 1 speaker is detected.
     - For **voice-cloned cases**, compute **`speaker_sim_ref` (`SIM-o`)** (cosine similarity between generated clip embedding and reference voice WAV embedding) AND **`speaker_sim_intra_min`** (minimum cosine similarity between sliding 3 s chunks inside the clip), catching both whole-clip identity drift and mid-sentence voice swaps.
  3. **Layer 3 — Audio-LLM Dedicated 5th Axis (`Consistency`)**:
     - Explicitly scores `1–5` on *"Did speaker identity, age/gender, mic proximity, or room ambience shift abruptly mid-clip?"*.

### 3.4 Excessive Leading & Trailing Silence (`excessive_edge_silence`)
- **Problem**: Long dead air at clip start or EOS hangs (`1.5–4 s`) at clip end ruin turn-taking and podcast pacing.
- **Pure-TS Algorithm (10 ms frames)**:
  - Scan forward from `0 ms` to first `>= 30 ms` contiguous active speech (`> max(-45 dBFS, noiseFloorDbfs + 12 dB)`) -> `leadingSilenceMs`.
  - Scan backward from `durationMs` to last `>= 30 ms` contiguous active speech -> `trailingSilenceMs`.
- **Thresholds**:
  - Clean: `leadingSilenceMs <= 250 ms` and `trailingSilenceMs <= 500 ms`
  - Warning: `leadingSilenceMs > 300 ms` or `trailingSilenceMs > 600 ms`
  - Hard Flag (`excessive_edge_silence`): `leadingSilenceMs > 500 ms` or `trailingSilenceMs > 1000 ms` (`> 2000 ms` tagged `eos_hang`).

### 3.5 Cross-Generation & Intra-Clip Loudness Consistency (`loudness_inconsistent`, `clipping`)
- **Problem**: Different generations from the same model/voice swing wildly in perceived loudness (e.g., `-14 LUFS` vs `-23 LUFS`), and long paragraphs drift internally. Benchmark target follows Apple Podcasts / `his.fm` mastering standard: **`-16 LUFS ± 1 LU`, True Peak `<= -1.0 dBTP`**.
- **Pure-TS ITU-R BS.1770-4 Loudness Meter**:
  - Two cascaded biquad IIR filters (Stage 1 pre-filter high-shelf + Stage 2 RLB high-pass, bilinear-transformed cleanly for any native sample rate: `16k / 22.05k / 24k / 44.1k / 48k`), 400 ms overlapping blocks (75% overlap), `-70 LKFS` absolute gate and `-10 LU` relative gate -> `lufsIntegrated`.
  - 4× polyphase-interpolated true peak -> `truePeakDbtp`.
  - 3 s sliding short-term loudness P90–P10 -> `intraClipLufsRangeLu` (detects volume swelling/fading *inside* one clip).
  - Unit tests cross-validate pure-TS BS.1770-4 output against local `ffmpeg -af ebur128` within `±0.1 LU` across `16k / 24k / 44.1k / 48k` fixtures.
- **Run-Level Cross-Generation Aggregation (`tts_run_slice_aggregates`)**:
  - `lufsMean`, **`lufsStdLu`** (standard deviation across clips in the run), **`lufsSpreadLu`** (`max - min` and `P95 - P05`).
  - Supports `repeatCount` (`1–5`) to synthesize the exact same prompt multiple times and directly measure **same-prompt loudness jitter (`repeatLufsSpreadLu`)**.
- **Thresholds**:
  - Clean: `lufsStdLu <= 1.0 LU`, `lufsSpreadLu <= 3.0 LU`, `truePeakDbtp <= -1.0 dBTP`
  - Warning: `lufsStdLu > 1.5 LU` or `lufsSpreadLu > 4.5 LU`
  - Hard Flag: `lufsStdLu > 2.5 LU` or `lufsSpreadLu > 6.0 LU` (`loudness_inconsistent`), or `truePeakDbtp > -0.3 dBTP` (`clipping`).

---

## 4. Three-Track Scoring & Benchmark Calibration (Gaps G1–G6 Integrated)

### 4.1 Track 1: Deterministic Physical + Multi-STT Round-Trip + Lightweight Neural Quality
- **Timing Metrics**:
  - **True `TTFA` (`ttfa_ms`)**: monotonic time from synthesis request start to receipt of the **first playable audio frame** (explicitly skipping RIFF WAV headers or MP3 ID3/Xing headers).
  - **`RTF` (`rtf`)**: `wallElapsedMs / audioDurationMs` (and `engineRtf` from Kiwy `X-Decode-Ms` when provided).
- **Language-Routed Frozen STT Round-Trip (Gap G2)**:
  - Avoid single-Whisper bias on Chinese homophones and zh-en code-switching by routing via local Kiwy:
    - `zh` / `zh-en` samples -> default frozen judge **`qwen3-asr-1.7b`** (pinned `temperature = 0`).
    - Pure `en` samples -> default frozen judge **`whisper-large-v3-turbo`** (`temperature = 0`).
    - Optional **Dual-STT Cross-Check mode**: run both `qwen3-asr-1.7b` and `whisper-large-v3-turbo`; errors confirmed by both mark definite TTS pronunciation/omission bugs, whereas disagreement flags `stt_ambiguous` for human verification.
  - Reuse Speedo's pure-TS `norm-ts-v3.0.0` MER/WER/CER engine, entity/TN accuracy, and existing `semantic-judge` (`pair_hash` cached) on `(promptRef, sttHyp)`.
- **Lightweight Neural Quality & Speaker Metrics via Kiwy (Gaps G3 & G4)**:
  - `POST /v1/audio/quality` (Kiwy lightweight ONNX worker: `DNSMOS P.835` ~5 MB + `UTMOSv2` / `NISQA`) -> `dnsmos_sig`, `dnsmos_bak`, `dnsmos_ovrl`, `utmos_score`.
  - `POST /v1/audio/speaker-similarity` (Kiwy speaker embedding worker: `nemotron-3-diarization-8bit` / `ReDimNet` / `WeSpeaker`) -> `speaker_sim_ref` (`SIM-o`), `speaker_sim_intra_min`.

### 4.2 Track 2: Dual-Backend Audio-LLM Judge (Pointwise 5-Axis + Debiased Pairwise)
- **Pointwise 5-Axis Scoring (`1–5` each + timestamped defect notes)**:
  1. `naturalness` (human-like delivery vs robotic synthesis)
  2. `prosody` (rhythm, emphasis, question/statement intonation, emotional instruction adherence)
  3. `acoustic_cleanliness` (absence of background hiss, hum, crackle, vocoder buzz, clipping)
  4. `consistency` (stable voice identity, timbre, mic proximity, and room ambience throughout the clip)
  5. `pronunciation_tn` (accurate reading of brand names, bilingual terms, URLs, currencies, dates, polyphones)
- **Backend Routing**:
  - Clips `<= 30 s` default to local Kiwy `qwen-audio-3.1-jev-4bit` (`POST /v1/audio/decisions`).
  - Clips `> 30 s` automatically route to cloud `Gemini Audio`.
  - Every score row records exact `audio_judge_backend` and `audio_judge_model` so cross-run comparability guards flag mismatched judge backends.
- **Pairwise Debiased Audio-LLM Judge (Gap G1 — `EmergentTTS-Eval` protocol)**:
  - In `POST /api/tts/compare`, optionally run head-to-head pairwise Gemini Audio judging on `(Run A, Run B)` for each sample.
  - To eliminate LALM position bias, either randomize `(T1, T2)` per sample or run **bidirectional `(A, B)` + `(B, A)`** swaps; contradictory flips are recorded as `position_tie` and excluded from directional win claims, yielding calibrated **AI Pairwise Win Rate + 95% Bootstrap CI**.

### 4.3 Track 3: Human 0–5 Rating Studio, Anchor Calibration & Fair Blind A/B (Gap G6)
- **0–5 Scale (0.5 Increments)**: Keyboard-first (`0`–`5`, `.` for `+0.5`, `Space` play/pause, `J`/`L` jump between anomaly markers, `N`/`P` next/prev sample) with one-click podcast defect checkboxes (`noisy_floor`, `abnormal_pause`, `timbre_shift`, `env_shift`, `edge_silence`, `loudness_jump`, `mispronunciation`, `robotic`).
- **Real-Podcast 5.0 Reference Anchor**: Pin any local real human podcast clip under `~/.speedo/tts/anchors/` inside the Replay header so the reviewer can re-anchor their ear to a 5.0 broadcast baseline during long rating sessions.
- **Loudness-Matched Blind A/B Arena**:
  - Hides model/voice identities and randomizes Left/Right presentation (`A`, `B`, `Tie`, `Both Bad`).
  - Uses Web Audio API `GainNode` to **default-normalize playback to `-16 LUFS`** using each clip's stored `lufsIntegrated`, preventing louder models from winning via psychoacoustic loudness bias.
  - Provides a single-click **"Raw Loudness"** toggle so the listener can immediately audit actual raw volume jumps.
  - Aggregates votes into **Bradley-Terry Elo ratings with 2,000-iteration Paired Bootstrap 95% confidence intervals** (reusing Speedo's existing bootstrap engine).

---

## 5. Providers, Voices & Built-In Podcast Suites

### 5.1 `TtsModelAdapter` Contract

```ts
export interface TtsProviderCapabilities {
	supportsSync: boolean
	supportsStreamingAudio: boolean
	supportsStreamingTextIn: boolean
	supportsAsyncLongform: boolean
	supportsVoiceCloning: boolean
	supportsPresetVoices: boolean
	supportsMultiSpeaker: boolean
	supportsInstruct: boolean
	nativeSampleRates: number[]
	maxSyncTokens: number | null
}

export interface TtsSynthesisRequest {
	sampleId: string
	text: string
	language: string
	voiceId: string
	referenceAudioPath?: string
	referenceText?: string
	instruct?: string
	speakers?: Array<{ speakerTag: string; voiceId: string }>
	format?: 'wav' | 'mp3' | 'pcm'
	seed?: number
}

export interface TtsSynthesisResult {
	wavBytes: Uint8Array
	sampleRate: number
	durationMs: number
	wallElapsedMs: number
	ttfaMs: number | null
	engineDecodeMs?: number
	kiwyQueueMs?: number
	warnings: string[]
	rawMetadata?: Record<string, unknown>
}
```

### 5.2 Initial Adapters
- **`kiwy-fish-drama-3` / `kiwy-fish-s2-pro`**: Calls `http://127.0.0.1:37070` with `X-Kiwy-Caller: speedo`. Auto-routes `<= 160` estimated tokens to `POST /v1/audio/speech` and longer podcast scripts to `POST /api/jobs/tts` + SSE `/api/jobs/:id/events` + `/api/jobs/:id/artifacts/master.wav`. Syncs managed voices from `GET /api/voices`. Defaults `concurrency = 1` for exclusive `fish-drama-3`.
- **`spero-tts`**: Reuses `settings.spero.apiKey`; declares exact sync/streaming/voice capabilities per Spero TTS API contract.
- **`gemini-tts`**: Reuses Gemini API key; supports `gemini-2.5-flash-preview-tts` & `gemini-2.5-pro-preview-tts` with the 30 `his.fm` voice catalog (`Kore`, `Puck`, `Aoede`, etc.) and multi-speaker dialogue config.
- **`larky-mai-voice`**: Reuses Larky Gateway (`LARKY_MAI_BASE_URL` / `LARKY_API_KEY`); targets `MAI-Voice-2.1` (matching `his.fm` rule: never Flash) and its 5 Chinese high-fidelity voices.
- **`mock-tts`**: Deterministic synthetic WAV generator capable of injecting controlled noise floor, leading/trailing silence, mid-sentence silence gaps, pitch/MFCC shift at arbitrary timestamps, and exact target LUFS offsets for L1/L3/L4 testing without network access.

### 5.3 Built-In Suites (`tts-suites/`) (Gap G5 Integrated)
1. **`tts-smoke-v1.0` (12 cases, all `<= 30 s`)**: Bilingual short utterances, currency/date/percentage/version TN (`$2.5`, `70%`, `v2.1.4`, `2026-12-15`), brand & tech entities (`his.fm`, `hi@his.fm`, `GPT-5`, `Qwen3`, `H100`, `fine-tuning`), Chinese polyphones, and clean punctuation cadence.
2. **`tts-podcast-hisfm-v1.0` (16 cases)**:
   - Full 4-paragraph bilingual tech podcast script directly adapted from `his.fm/apps/web/src/shared/data/voice-preview-sample.md` (~90 s longform stress test for mid-sentence voice/room shift, abnormal pauses, and intra-clip loudness drift).
   - Paragraph-split zh-en code-switching cases.
   - **Expressive & Edge-Case Slice (`EmergentTTS-Eval` inspired)**: URLs/emails/code identifiers, skeptical/rhetorical questions, emotional tone shifts, paralinguistic cues (sigh/laugh/hesitation).
   - **Two-Speaker Podcast Dialogue Slice (`his.fm` Host + Oracle format)**: tests multi-speaker turn-taking, pause handoff, and speaker separation (verified via Kiwy diarization).
   - **Repeatability Subset**: 3 core sentences tagged for `repeatCount = 3` loudness & timbre jitter testing.

---

## 6. SQLite Schema v6 (`tts_*` Isolated Tables)

Added cleanly as Schema version `6` in `packages/core/src/db/eval-db.ts` without modifying existing STT tables:

```sql
CREATE TABLE tts_datasets (
  dataset_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  manifest_sha256 TEXT NOT NULL,
  sample_count INTEGER NOT NULL,
  manifest_path TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE tts_runs (
  run_id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES tts_datasets(dataset_id),
  provider_id TEXT NOT NULL,
  voice_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('sync', 'async_longform', 'streaming')),
  selector_json TEXT NOT NULL,
  selected_sample_count INTEGER NOT NULL,
  selected_samples_sha256 TEXT NOT NULL,
  repeat_count INTEGER NOT NULL DEFAULT 1,
  stt_judge_policy TEXT NOT NULL,         -- e.g. 'auto:zh=qwen3-asr-1.7b,en=whisper-large-v3-turbo'
  audio_judge_policy TEXT NOT NULL,       -- e.g. 'dual:<=30s=kiwy-jev,>30s=gemini-audio'
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'aborted')),
  invoke_config_json TEXT NOT NULL,
  artifact_dir TEXT NOT NULL,             -- ~/.speedo/tts/runs/<run_id>
  started_at TEXT NOT NULL,
  completed_at TEXT,
  scored_at TEXT
);

CREATE TABLE tts_sample_scores (
  run_id TEXT NOT NULL REFERENCES tts_runs(run_id) ON DELETE CASCADE,
  sample_id TEXT NOT NULL,
  repeat_index INTEGER NOT NULL DEFAULT 0,
  call_status TEXT NOT NULL CHECK (call_status IN ('ok', 'empty', 'timeout', 'error', 'corrupt_audio')),
  error_message TEXT,
  audio_rel_path TEXT,
  sample_rate INTEGER,
  audio_duration_ms REAL,
  wall_elapsed_ms REAL,
  ttfa_ms REAL,
  rtf REAL,
  engine_decode_ms REAL,

  -- Pure-TS Podcast Acoustic DSP
  lufs_integrated REAL,
  true_peak_dbtp REAL,
  intra_clip_lufs_range_lu REAL,
  noise_floor_dbfs REAL,
  speech_rms_dbfs REAL,
  snr_db REAL,
  hf_noise_ratio REAL,
  leading_silence_ms REAL,
  trailing_silence_ms REAL,
  silence_ratio REAL,
  max_internal_pause_ms REAL,
  abnormal_pause_count INTEGER NOT NULL DEFAULT 0,
  timbre_shift_count INTEGER NOT NULL DEFAULT 0,
  max_timbre_jump REAL,
  max_pitch_jump_st REAL,
  env_floor_jump_db REAL,

  -- Kiwy Neural Quality & Speaker Purity / Similarity
  dnsmos_sig REAL,
  dnsmos_bak REAL,
  dnsmos_ovrl REAL,
  utmos_score REAL,
  speaker_sim_ref REAL,
  speaker_sim_intra_min REAL,
  spurious_speaker_count INTEGER,
  detected_speaker_count INTEGER,

  -- Timestamped Defect Spans & Guardrail Flags
  anomaly_spans_json TEXT NOT NULL DEFAULT '[]',
  defect_flags_json TEXT NOT NULL DEFAULT '[]',

  -- Track 1: Frozen STT Round-Trip
  stt_model_used TEXT,
  stt_hyp_raw TEXT,
  stt_hyp_normalized TEXT,
  stt_norm_mer REAL,
  stt_fmt_mer REAL,
  stt_alignment_json TEXT,
  stt_semantic_severity TEXT,
  stt_ambiguous INTEGER NOT NULL DEFAULT 0,

  -- Track 2: Audio-LLM 5-Axis Pointwise Judge
  audio_judge_backend TEXT,
  audio_judge_model TEXT,
  audio_judge_overall REAL,
  audio_judge_consistency REAL,
  audio_judge_json TEXT,

  PRIMARY KEY (run_id, sample_id, repeat_index)
);

CREATE TABLE tts_run_slice_aggregates (
  run_id TEXT NOT NULL REFERENCES tts_runs(run_id) ON DELETE CASCADE,
  slice_key TEXT NOT NULL,
  sample_count INTEGER NOT NULL,
  failure_rate REAL NOT NULL,
  ttfa_p50_ms REAL,
  ttfa_p95_ms REAL,
  rtf_p50 REAL,
  rtf_p95 REAL,
  stt_norm_mer REAL,
  stt_fmt_mer REAL,
  lufs_mean REAL,
  lufs_std_lu REAL,
  lufs_spread_lu REAL,
  lufs_p95_p05_lu REAL,
  clipping_rate REAL,
  noise_floor_p90_dbfs REAL,
  snr_p10_db REAL,
  noisy_floor_rate REAL,
  edge_silence_fail_rate REAL,
  abnormal_pause_rate REAL,
  timbre_shift_rate REAL,
  dnsmos_ovrl_mean REAL,
  dnsmos_bak_mean REAL,
  utmos_mean REAL,
  speaker_sim_ref_mean REAL,
  audio_judge_mean REAL,
  audio_judge_consistency_mean REAL,
  human_mos_mean REAL,
  human_rated_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (run_id, slice_key)
);

-- Protected across Rescore: never deleted or overwritten by rescore jobs
CREATE TABLE tts_human_ratings (
  run_id TEXT NOT NULL REFERENCES tts_runs(run_id) ON DELETE CASCADE,
  sample_id TEXT NOT NULL,
  repeat_index INTEGER NOT NULL DEFAULT 0,
  score_0_5 REAL NOT NULL CHECK (score_0_5 >= 0 AND score_0_5 <= 5),
  defect_tags_json TEXT NOT NULL DEFAULT '[]',
  note TEXT,
  rated_at TEXT NOT NULL,
  PRIMARY KEY (run_id, sample_id, repeat_index)
);

CREATE TABLE tts_ab_votes (
  vote_id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES tts_datasets(dataset_id),
  sample_id TEXT NOT NULL,
  run_a_id TEXT NOT NULL REFERENCES tts_runs(run_id) ON DELETE CASCADE,
  run_b_id TEXT NOT NULL REFERENCES tts_runs(run_id) ON DELETE CASCADE,
  winner TEXT NOT NULL CHECK (winner IN ('a', 'b', 'tie', 'both_bad')),
  source TEXT NOT NULL CHECK (source IN ('human', 'audio_llm_pairwise')),
  loudness_matched INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE tts_playground_sessions (
  session_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  prompt_text TEXT NOT NULL,
  language TEXT NOT NULL,
  instruct TEXT,
  outputs_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE tts_excluded_runs (
  run_id TEXT PRIMARY KEY REFERENCES tts_runs(run_id) ON DELETE CASCADE,
  excluded_at TEXT NOT NULL
);

CREATE INDEX idx_tts_runs_dataset ON tts_runs(dataset_id, started_at DESC);
CREATE INDEX idx_tts_runs_provider ON tts_runs(provider_id, voice_id, started_at DESC);
CREATE INDEX idx_tts_ab_dataset ON tts_ab_votes(dataset_id, source);
```

---

## 7. Frontend TTS Workbench (6 Focused Views, `@nocoo/basalt` MVVM)

Enforces Speedo's strict MVVM rules (zero-DOM `*.state.ts` ViewModels at `>= 90/85` coverage, no raw HTML controls or `fetch` inside `.tsx`, strict `en` + `zh` i18n parity in `i18n.state.test.ts`), while directly adopting proven `his.fm` UX patterns (`AudioPlayer.tsx` module-level single-instance playback mutual exclusion, `preload="none"`, speed/keyboard seeking; `VoicePreview.tsx` collapsible reference transcript, provider/gender/trait filter pills with counts, and default-hidden Technical Info switch):

1. **`/tts/suites` (Suites & Cases)**: Manage built-in `tts-suites/` and external mounted TTS suite repos; slice filter by language, podcast longform/short, expressive/TN, and two-speaker dialogue; inline collapsible script preview.
2. **`/tts/models` (Models & Voices)**: Unified Kiwy local + Cloud provider and voice matrix with `his.fm`-style provider/gender/trait chips, Technical Info toggle hiding raw `voiceId`/SHA by default, one-click connection probe, and Kiwy voice sync.
3. **`/tts/playground` (TTS Playground)**: Live prompt synthesis across multiple `(provider, voice)` targets simultaneously; each output card embeds the singleton audio player plus immediate `TTFA`, `LUFS`, `SNR`, `Lead/Trail ms`, and defect alert chips, with history persistence and one-click send to Blind A/B.
4. **`/tts/runs` (TTS Eval Runs)**: Granular `TtsRunSelector`, `repeatCount (1–5)` stability mode, frozen STT policy & Audio-LLM toggles, and dedicated `/api/tts/runs/events` SSE live feed displaying per-clip `LUFS`, `SNR`, and defect alerts in real time.
5. **`/tts/leaderboard` (TTS Leaderboard)**: Pareto frontier chart (`TTFA P50` or `RTF` vs `Auto Score` / `Human MOS` / `Elo`) and dense sortable table displaying **STT MER · DNSMOS/UTMOS · SIM-o · Audio-LLM 5-Axis · Human 0–5 (n) · Elo (95% CI) · Loudness (`LUFS ± σ`) · 4 Podcast Defect Rates**.
6. **`/tts/replay` (Replay, Rating & Blind A/B Studio)**:
   - **Run Detail tab**: Sort and filter samples by loudness offset, noise floor, abnormal pauses, timbre jump, or lowest human/auto score; launch Paired Bootstrap + Pairwise Audio-LLM comparison between two runs.
   - **Sample Replay tab**: Waveform canvas overlaying **amber/red leading & trailing trim zones**, **red mid-clause pause bands**, and **purple timbre/environment shift markers** — clicking any marker seeks immediately to `[t - 1.5s, t + 1.5s]`. Right pane hosts the pinned real-podcast 5.0 anchor player, keyboard-driven `0–5` (0.5 step) rating bar, and podcast defect checkboxes.
   - **Blind A/B tab**: Anonymous randomized left/right cards with `-16 LUFS` Web Audio `GainNode` loudness normalization enabled by default (plus one-click Raw Loudness toggle), feeding directly into `tts_ab_votes` and Bradley-Terry Elo.

---

## 8. Four-Phase Implementation & Verification Plan

| Phase | Scope & Atomic Commit Boundaries | Verification Gates |
| :--- | :--- | :--- |
| **Phase 1 (M1)**<br>*Symmetric Routes + DSP Kernel + Kiwy Local* | 1. **Commit 1 (`refactor`)**: Migrate all STT HTTP routes to `/api/stt/*`, Web routes to `/stt/*`, update `api-client.ts`, all unit/integration/E2E tests, delete legacy root STT routes.<br>2. **Commit 2 (`feat`)**: Add Schema v6 `tts_*` tables, pure-TS acoustic DSP (`BS.1770-4` LUFS, noise floor/SNR, edge silence, pause VAD, 13-dim MFCC + YIN F0 drift), cross-check unit tests against `ffmpeg ebur128`.<br>3. **Commit 3 (`feat`)**: Add `TtsRunner`, `KiwyTtsAdapter` (sync + longform async + `/api/voices`), language-routed frozen STT (`qwen3-asr-1.7b` / `whisper-large-v3-turbo`), `MockTtsAdapter`, built-in `tts-smoke-v1.0` + `tts-podcast-hisfm-v1.0`, and `speedo tts` CLI (`run`, `rescore`, `datasets`). | `bun run check`, `bun run test:unit` (90/85), `bun run test:integration`, `bun run build && bun run test:e2e`, plus live local Kiwy smoke run |
| **Phase 2 (M2)**<br>*Cloud TTS + Neural Quality/SIM + Audio-LLM + `/api/tts/*`* | 1. Add `SperoTtsAdapter`, `GeminiTtsAdapter`, `LarkyMaiVoiceAdapter`.<br>2. Integrate Kiwy `nemotron-3-diarization-8bit` purity check + Kiwy lightweight `DNSMOS (P.835)` / `UTMOSv2` / `SIM-ref` speaker similarity endpoints.<br>3. Implement Dual Audio-LLM 5-axis pointwise judge (`qwen-audio-3.1-jev-4bit <= 30s` / `Gemini Audio > 30s`) + debiased Pairwise Audio-LLM comparison + Paired Bootstrap 95% CI.<br>4. Implement complete `/api/tts/*` REST + SSE routes and Rescore-safe `tts_human_ratings` / `tts_ab_votes` APIs. | `L1 Unit` + `L3 Integration` on port `0` + `mkdtempSync` with `MockTtsAdapter` defect injection tests; live cloud probe verification |
| **Phase 3 (M3)**<br>*Independent 6-View TTS Workbench* | 1. Add `STT \| TTS` switcher in `AppFrame` + symmetric `/stt/*` & `/tts/*` navigation ViewModel.<br>2. Implement pure-TS TTS ViewModels (`tts-leaderboard.state.ts`, `tts-replay.state.ts`, `tts-playground.state.ts`, `tts-runs.state.ts`, `tts-models.state.ts`, `tts-ab-elo.state.ts`) at `>= 90/85` coverage.<br>3. Build 6 Basalt Views, `his.fm`-inspired singleton audio player, waveform defect markers with `±1.5s` jump, 0–5 hotkey studio with 5.0 anchor, `-16 LUFS` GainNode Blind A/B, and full `en`/`zh` i18n parity. | `bun run check`, `i18n.state.test.ts`, `L1 Unit` (90/85), `bun run build && bun run test:e2e` (Chromium STT + TTS smoke journeys) |
| **Phase 4 (M4)**<br>*Streaming Text-In & First Podcast Benchmark* | 1. Add optional Text-in-Streaming LLM chunk-feed `TTFA` harness for streaming-capable cloud TTS adapters.<br>2. Run full `tts-podcast-hisfm-v1.0` (`repeat=3` stability + longform 90 s script) across Kiwy `fish-drama-3`, `fish-s2-pro`, `spero-tts`, `gemini-tts`, and `larky-mai-voice`, publishing the inaugural local-vs-cloud podcast leaderboard. | Reproducible live benchmark report + `Zero-Cost Rescore` invariance verification |
