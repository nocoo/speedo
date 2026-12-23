# 05 · STT Model Profile Taxonomy, Speaker Diarization Identity & Multi-Facet Filtering

> This specification upgrades `speedo`'s STT Model Profile (`ProviderCapabilities` & `ProviderDescriptor`) and `/stt/models` filtering/display architecture so models can be accurately compared and filtered across speaker diarization, word timestamps, language/code-switching, audio input formats, formatting controls, resource footprint, and privacy/licensing.

---

## 1. Design Principles & Non-Legacy Rule

1. **Promote Speaker Diarization (`supportsDiarization` + `diarization`) to First-Class Identity**:
   - Speedo's scoring engine already consumes `speakerTurns` and computes `cpWER` / `tcpWER` (`packages/core/src/scoring/specialist-metrics.ts`), and `azure-mai-2.5`, `azure-mai-2`, and `gemini-transcribe-1` already emit `speakerTurns`.
   - Declare diarization explicitly in `ProviderCapabilities` while distinguishing **native model capability** vs **absent/external pairing** (strictly honoring Invariant P3: never mislabel a standalone STT model as native diarization):
     - `'none'`: model does not emit speaker labels.
     - `'native_batch'`: emits speaker attribution during batch transcription (`azure-mai-2.5`, `azure-mai-2`, `gemini-transcribe-1`).
     - `'native_streaming'`: emits live speaker labels in streaming mode.
     - `'native_both'`: emits speaker labels in both batch and streaming (`Speechmatics`, `Deepgram Nova-3` when added).
     - `'paired_local'`: reserved for explicit hybrid local fusion (`Whisper/Cohere + Kiwy nemotron-3-diarization-8bit`).
   - Boolean `supportsDiarization` is `true` only when `mode !== 'none' && mode !== 'paired_local'` (paired pipelines declare `diarization.mode = 'paired_local'` with `pairedDiarizerId` instead of faking native support).
   - Expose **hard limits and mutual exclusions** directly in `diarization` (e.g., `gemini-transcribe-1` supports `<= 8` speakers, `<= 15m` audio, and is mutually exclusive with `customVocabulary` hotwords).

2. **Orthogonal Multi-Facet Filtering (Delete Single-Select `capability` Field)**:
   - Replace `ModelCatalogFilter.capability: 'all' | 'batch' | 'streaming' | 'hotwords' | 'local' | 'cloud'` directly with orthogonal filter facets—no backward-compatibility alias:
     - `location`: `'all' | 'cloud' | 'local'`
     - `track`: `'all' | 'batch' | 'streaming'`
     - `features`: multi-select AND chips (`'diarization' | 'wordTimestamps' | 'hotwords' | 'codeSwitching' | 'cleanMode' | 'telephony8k'`)
     - `language`: `'all'` or language code (`'zh'`, `'en'`, `'zh-en'`, `'ja'`, ...)
     - `status`: `'all' | 'ready' | 'setup' | 'evaluated'`
     - `sortBy`: `'vendor' | 'best-mer' | 'fastest' | 'lowest-ttft' | 'cheapest' | 'most-runs'`

3. **Three-Tier Progressive UI Disclosure (Zero Card Bloat)**:
   - **Cards**: Keep strictly 2 compact badge rows + metrics bar (no 12-badge clutter).
   - **Table**: Horizontal technical spec comparison matrix fitting cleanly at `1280px` width.
   - **Detail `Specs` Tab**: Four structured `DescriptionList` groups + explicit mutual-exclusion warning banner when applicable.

---

## 2. Shared Schema Extension (`packages/shared/src/provider.ts`)

```ts
export type DiarizationMode =
	| 'none'
	| 'native_batch'
	| 'native_streaming'
	| 'native_both'
	| 'paired_local'

export type DiarizationGranularity = 'turn' | 'word'
export type VadModeCapability = 'server_vad' | 'client_rms' | 'server_eot'
export type CapabilityExclusionTarget = 'hotwords' | 'wordTimestamps' | 'diarization'

export interface DiarizationSpec {
	mode: DiarizationMode
	maxSpeakers?: number | null
	maxDurationSec?: number | null
	granularity?: DiarizationGranularity
	mutuallyExclusiveWith?: CapabilityExclusionTarget[]
	pairedDiarizerId?: string
	note?: string
}

export interface ProviderCapabilities {
	// Execution & Streaming
	supportsBatch: boolean
	supportsStreaming: boolean
	supportsPartials: boolean
	vadModes?: VadModeCapability[]
	maxAudioDurationSec?: number | null
	maxFileSizeMb?: number | null

	// Transcript & Attribution Features
	supportsDiarization: boolean
	diarization?: DiarizationSpec
	supportsWordTimestamps: boolean
	supportsContextualBiasing: boolean
	hotwordMaxTerms?: number | null
	hotwordLimitLabel?: string
	hotwordMechanism?: HotwordMechanism
	outputsFormattedText: boolean
	itnToggleable: boolean
	supportsCleanMode: boolean

	// Language & Audio Inputs
	supportsCodeSwitching: boolean
	supportsAutoLid: boolean
	supportedSampleRates: number[] // e.g. [8000, 16000] vs [16000]
	supportsMultichannel?: boolean
}

export interface ProviderRuntimeProfile {
	runner: string // e.g. 'Kiwy MLX', 'Managed Cloud', 'Larky Gateway'
	memoryFootprintMb?: number
	quantization?: string
}

export interface ProviderGovernanceProfile {
	license: string // e.g. 'MIT', 'Apache-2.0', 'Commercial API'
	zeroDataRetention: boolean
}
```

Add optional `runtime?: ProviderRuntimeProfile` and `governance?: ProviderGovernanceProfile` onto `ProviderDescriptor`.

---

## 3. Onboarded STT Model Profile Matrix (`packages/core/src/adapters/registry.ts`)

Every registered STT provider must declare exact capability metadata matching actual adapter behavior (verified in code/docs, never guessed):

| `providerId` | Diarization | Word TS | Hotwords | Format Controls | Language / Audio | Runtime / Governance |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `azure-mai-2.5` | `native_batch` (`turn`; omit `maxSpeakers`) | `false` | `phrase_list` (10k) | `itnToggleable: false`, `cleanMode: true` | `codeSwitch: true`, `autoLid: true`, `[16000]` | Cloud (Larky), Commercial |
| `azure-mai-2` | `native_batch` (`turn`) | `false` | `phrase_list` (200) | `itnToggleable: false`, `cleanMode: true` | `codeSwitch: true`, `autoLid: true`, `[16000]` | Cloud (Larky), Commercial |
| `azure-mai-2-stream` | `none` | `false` | `none` (0) | `itnToggleable: false`, `cleanMode: false` | `codeSwitch: true`, `autoLid: true`, `[16000]`, `vadModes: ['server_vad', 'client_rms']` | Cloud (Larky), Commercial |
| `gemini-transcribe-1` | `native_batch` (`turn`, `maxSpeakers: 8`, `maxDurationSec: 900`, `excl: ['hotwords']`) | `true` (`excl: ['hotwords']`) | `custom_vocabulary` (1,000) | `itnToggleable: false`, `cleanMode: false` | `codeSwitch: true`, `autoLid: false`, `[16000]`, `maxDur: 28800s` | Cloud, Commercial |
| `gemini-transcribe-live-1` | `none` | `false` | `custom_vocabulary` (1,000) | `itnToggleable: false`, `cleanMode: false` | `codeSwitch: true`, `autoLid: false`, `[8000, 16000]`, `vadModes: ['server_vad']` | Cloud, Commercial |
| `gemini-2.5-flash` | `none` (omitted in `GeminiSttAdapter`) | `false` | `prompt` (~500) | `itnToggleable: false`, `cleanMode: false` | `codeSwitch: true`, `autoLid: true`, `[16000]` | Cloud, Commercial |
| `gemini-3.8-flash` | `none` (omitted in `GeminiSttAdapter`) | `false` | `prompt` (~500) | `itnToggleable: false`, `cleanMode: false` | `codeSwitch: true`, `autoLid: true`, `[16000]` | Cloud, Commercial |
| `odesa-1-pro` | `none` | `false` | `prompt` (1,000 chars) | `itnToggleable: true`, `cleanMode: false` | `codeSwitch: true`, `autoLid: true`, `[16000]`, `vadModes: ['server_eot']`, `maxDur: 3600s`, `25MB` | Cloud, **Zero Data Retention**, Commercial |
| `fun-asr-realtime` | `none` (`speaker_id` parse only) | `true` | `custom_vocabulary` (500) | `itnToggleable: false`, `cleanMode: true` | `codeSwitch: true`, `autoLid: true`, `[8000, 16000]`, `vadModes: ['server_vad']` | Cloud (DashScope), Commercial |
| `local-whisper-http` | `none` | `true` | `initial_prompt` (224 tok) | `itnToggleable: false`, `cleanMode: false` | `codeSwitch: true`, `autoLid: true`, `[16000]` | Kiwy MLX (~1800 MB, fp16), **MIT / Local ZDR** |
| `qwen3-asr` | `none` | `false` | `prompt` (System) | `itnToggleable: false`, `cleanMode: false` | `codeSwitch: true`, `autoLid: true`, `[16000]` | Kiwy MLX (~4200 MB, bf16), **Apache-2.0 / Local ZDR** |
| `cohere-transcribe-2` | `none` | `true` | `none` (0) | `itnToggleable: false`, `cleanMode: false` | `codeSwitch: false`, `autoLid: true`, `[16000]` | Kiwy MLX (~4600 MB, bf16), **Apache-2.0 / Local ZDR** |
| `cohere-transcribe-2-nano` | `none` | `true` | `none` (0) | `itnToggleable: false`, `cleanMode: false` | `codeSwitch: false`, `autoLid: true`, `[16000]` | Kiwy MLX (~933 MB, bf16), **Apache-2.0 / Local ZDR** |

> Note: Check `mock` provider in `registry.ts` and test fixtures (`_fixtures.ts`) so all new required fields on `ProviderCapabilities` are explicitly populated.

---

## 4. ViewModel & UI Architecture (`packages/web`)

### 4.1 Pure-TS State (`packages/web/src/viewmodels/models.state.ts`)
- Replace `ModelCapabilityFilter` with:
  - `ModelLocationFilter = 'all' | 'cloud' | 'local'`
  - `ModelTrackFilter = 'all' | 'batch' | 'streaming'`
  - `ModelFeatureFilter = 'diarization' | 'wordTimestamps' | 'hotwords' | 'codeSwitching' | 'cleanMode' | 'telephony8k'`
- Replace `ModelCatalogFilter` cleanly:
  ```ts
  export interface ModelCatalogFilter {
    query: string
    vendorId: string
    location: ModelLocationFilter
    track: ModelTrackFilter
    features: ModelFeatureFilter[]
    language: string
    status: ModelStatusFilter
    sortBy: ModelCatalogSort
  }
  ```
- Extend `ModelCatalogStats` with `diarizationCount`, `wordTimestampsCount`, `codeSwitchingCount`, `telephony8kCount` and add `buildLanguageFacets(entries)` helper (counting non-`'none'` `supportedLanguages` across providers).
- Implement `toggleModelFeatureFilter(current, feature)` (pure helper) and update `filterAndSortModels()` to apply AND filtering across `features`, `location`, `track`, and `language`, plus `'lowest-ttft'` sort.
- Update `badge-format.state.ts` & `badge-tooltips.state.ts` with formatters/tooltips for diarization modes, sample rates (`8kHz`), runtime footprint (`MB`/`GB`), and mutual-exclusion descriptions.

### 4.2 Views & Components (`@nocoo/basalt` + `en`/`zh` i18n)
1. **`ModelsView.tsx` — Filter Bar**:
   - Row 1: Search + Vendor Select + Language Quick Select (`All | zh | en | zh-en | ...`) + Sort Select (including `Lowest TTFT`) + `Cards | Table` Toggle.
   - Row 2: `Location` (`All / Cloud / Local`) + `Track` (`All / Batch / Streaming`) + Multi-select `Features` ToggleGroup (`type="multiple"`: `Diarization`, `Word TS`, `Hotwords`, `zh-en`, `Clean`, `8kHz`) + `Status` (`All / Ready / Setup / Evaluated`) + Count & Reset.
2. **`ModelsView.tsx` — Cards (Strictly Compact 2-Row Badges)**:
   - Row 1: `Cloud/Local` + `Batch` / `Streaming` + Price (`$0.36/hr` or `Free · ~933MB`).
   - Row 2: Up to 4 high-signal feature badges (only render positive differentiators + hotword capacity): `Spk` (with mode/limit tooltip), `Words`, `+HW (10k)`, `zh-en`, `8kHz` (cap cleanly to avoid clutter).
3. **`ModelsView.tsx` — Table (Horizontal Comparison Matrix)**:
   - Columns fit within `1280px` desktop viewport (`min-w` / `hidden xl:table-cell` or concise columns): `Model` · `Track` · `Diarization` · `Word TS` · `Hotwords` · `Languages` (`zh-en` indicator + count) · `Cost / Size` · `Avg MER` · `Speed` · `Status` · `Actions`.
4. **`ModelDetailView.tsx` — `Specs` Tab (4 Structured Cards)**:
   - Card 1: **Execution & Streaming** (`Batch`, `Streaming`, `Partials`, `VAD Modes`, `Max Duration / Size`).
   - Card 2: **Transcript & Speaker Features** (`Speaker Diarization` mode/speakers/granularity + Alert banner if `mutuallyExclusiveWith?.length`, `Word Timestamps`, `Contextual Biasing`, `ITN Control`, `Clean Disfluency Mode`).
   - Card 3: **Languages & Audio Inputs** (`Code-Switching`, `Auto-LID`, `Sample Rates`, `Supported Languages` badges).
   - Card 4: **Runtime, Cost & Governance** (`Deployment`, `Runner & Memory Footprint`, `Pricing`, `License & Zero Data Retention`, `Protocol`, `Endpoint`).
5. **`ModelChip.tsx` & `ModelInspectorPanel.tsx`**:
   - Surface `Spk` / `Words` / `8kHz` pills in `ModelChip` hover card capability line and `ModelInspectorPanel` overview badges.

---

## 5. Acceptance Gates

1. Zero TypeScript fallback gaps: `ProviderCapabilities` fields required across all adapters and `_fixtures.ts` (`bun run check` 0 warnings / 0 errors).
2. `models-and-scorecard.state.test.ts` covers multi-select feature AND logic, `location`/`track`/`language` combinations, `diarization` (`none` vs `native_batch` vs `paired_local`), `'lowest-ttft'` sort, `badge-format`, and `badge-tooltips`, achieving `>= 90/85` per-file coverage.
3. `i18n.state.test.ts` passes with full `en` + `zh` key parity and zero unused keys.
4. `bun run test:unit`, `bun run test:integration`, `bun run build && bun run test:e2e` pass completely.
5. Visual verification at `https://speedo.dev.hexly.ai/stt/models` (Cards, Table at `1280x800`, multi-select filters, and Detail `Specs` 4-card layout in Light & Dark themes, `en`/`zh`, 0 console/network errors).
