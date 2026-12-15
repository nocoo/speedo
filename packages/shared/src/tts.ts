import type { SuiteSourceKind, SuiteSourceStatus } from './dataset.ts'
import type { DeploymentLocation } from './provider.ts'
import type { AlignmentStep } from './scoring.ts'

export type TtsMode = 'sync' | 'async_longform' | 'streaming'
export type TtsCallStatus = 'ok' | 'empty' | 'timeout' | 'error' | 'corrupt_audio'
export type TtsRunStatus = 'running' | 'completed' | 'failed' | 'aborted'

export type TtsDefectFlag =
	| 'noisy_floor'
	| 'abnormal_pause'
	| 'timbre_shift'
	| 'env_shift'
	| 'spurious_speaker_swap'
	| 'excessive_edge_silence'
	| 'eos_hang'
	| 'loudness_inconsistent'
	| 'clipping'
	| 'stt_ambiguous'

export type TtsHumanDefectTag =
	| 'noisy_floor'
	| 'abnormal_pause'
	| 'timbre_shift'
	| 'env_shift'
	| 'edge_silence'
	| 'loudness_jump'
	| 'mispronunciation'
	| 'robotic'

export type TtsAnomalySpanKind =
	| 'leading_silence'
	| 'trailing_silence'
	| 'abnormal_pause'
	| 'timbre_shift'
	| 'env_shift'
	| 'spurious_speaker_swap'
	| 'clipping'

export interface TtsAnomalySpan {
	startMs: number
	endMs: number
	durationMs: number
	kind: TtsAnomalySpanKind
	severity: 'warning' | 'flag'
	value?: number
	surroundingText?: string
	detail?: string
}

export interface TtsAcousticMetrics {
	sampleRate: number
	channels: number
	durationMs: number
	lufsIntegrated: number | null
	truePeakDbtp: number | null
	intraClipLufsRangeLu: number | null
	noiseFloorDbfs: number | null
	speechRmsDbfs: number | null
	snrDb: number | null
	hfNoiseRatio: number | null
	leadingSilenceMs: number
	trailingSilenceMs: number
	silenceRatio: number
	maxInternalPauseMs: number
	abnormalPauseCount: number
	timbreShiftCount: number
	maxTimbreJump: number | null
	maxPitchJumpSt: number | null
	envFloorJumpDb: number | null
	anomalySpans: TtsAnomalySpan[]
	defectFlags: TtsDefectFlag[]
}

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

export interface TtsVoiceDescriptor {
	voiceId: string
	providerId: string
	displayName: string
	gender?: 'female' | 'male' | 'neutral' | 'unknown'
	languages: string[]
	traits: string[]
	isCloned: boolean
	referenceAudioRelPath?: string
	referenceText?: string
	sha256?: string
}

export interface TtsProviderDescriptor {
	providerId: string
	adapterKind: string
	displayName: string
	modelName: string
	modelVersion: string
	location: DeploymentLocation
	capabilities: TtsProviderCapabilities
	configured: boolean
	statusNote: string
	description: string
	tags: string[]
	supportedLanguages: string[]
	voices: TtsVoiceDescriptor[]
	pricing: {
		ratePer1kCharsUsd: number
		unitLabel: string
		billingModel: 'local_free' | 'per_char' | 'per_audio_min'
		notes: string
	}
	integration: {
		vendorId: string
		vendorName: string
		family: string
		protocol: string
		authMethod: string
		configGroup: string
		endpointSummary: string
	}
}

export interface TtsManifestSample {
	sampleId: string
	text: string
	language: string
	slice: string
	subslice?: string
	expectedSpeakers: 1 | 2
	instruct?: string
	speakers?: Array<{ speakerTag: string; text: string }>
	referenceVoiceId?: string
	referenceAudioRelPath?: string
	referenceText?: string
	repeatGroupTag?: string
	tags: string[]
}

export interface TtsDatasetCard {
	datasetId: string
	name: string
	version: string
	description: string
	manifestFile: string
	manifestSha256: string
	sampleCount: number
	sliceBreakdown: Record<string, number>
	languageBreakdown: Record<string, number>
	createdAt: string
}

export interface TtsDatasetCatalogEntry {
	datasetId: string
	name: string
	description?: string
	version: string
	relativeDir: string
	manifestSha256: string
	sampleCount: number
	slices: Record<string, number>
	languages: Record<string, number>
	createdAt: string
	sourceKind?: SuiteSourceKind
	sourceId?: string
	sourceLabel?: string
	sourcePath?: string
}

export interface TtsDatasetCatalog {
	schemaVersion: string
	updatedAt: string
	datasets: TtsDatasetCatalogEntry[]
}

export interface TtsRunSelector {
	datasetId: string
	slices?: string[]
	languages?: string[]
	expectedSpeakers?: Array<1 | 2>
	sampleIds?: string[]
	maxSamples?: number
}

export interface TtsAudioJudgeAxisScores {
	naturalness: number
	prosody: number
	acousticCleanliness: number
	consistency: number
	pronunciationTn: number
	overall: number
	notes?: string
	defectSpans?: Array<{ startMs: number; endMs: number; axis: string; note: string }>
}

export interface TtsDatasetRecord {
	datasetId: string
	name: string
	version: string
	manifestSha256: string
	sampleCount: number
	manifestPath: string
	createdAt: string
}

export interface TtsRunRecord {
	runId: string
	datasetId: string
	providerId: string
	voiceId: string
	mode: TtsMode
	selector: TtsRunSelector
	selectedSampleCount: number
	selectedSamplesSha256: string
	repeatCount: number
	sttJudgePolicy: string
	audioJudgePolicy: string
	status: TtsRunStatus
	invokeConfig: Record<string, unknown>
	artifactDir: string
	startedAt: string
	completedAt: string | null
	scoredAt: string | null
}

export interface TtsSampleScoreRecord {
	runId: string
	sampleId: string
	repeatIndex: number
	callStatus: TtsCallStatus
	errorMessage: string | null
	audioRelPath: string | null
	sampleRate: number | null
	audioDurationMs: number | null
	wallElapsedMs: number | null
	ttfaMs: number | null
	rtf: number | null
	engineDecodeMs: number | null
	lufsIntegrated: number | null
	truePeakDbtp: number | null
	intraClipLufsRangeLu: number | null
	noiseFloorDbfs: number | null
	speechRmsDbfs: number | null
	snrDb: number | null
	hfNoiseRatio: number | null
	leadingSilenceMs: number | null
	trailingSilenceMs: number | null
	silenceRatio: number | null
	maxInternalPauseMs: number | null
	abnormalPauseCount: number
	timbreShiftCount: number
	maxTimbreJump: number | null
	maxPitchJumpSt: number | null
	envFloorJumpDb: number | null
	dnsmosSig: number | null
	dnsmosBak: number | null
	dnsmosOvrl: number | null
	utmosScore: number | null
	speakerSimRef: number | null
	speakerSimIntraMin: number | null
	spuriousSpeakerCount: number | null
	detectedSpeakerCount: number | null
	anomalySpans: TtsAnomalySpan[]
	defectFlags: TtsDefectFlag[]
	sttModelUsed: string | null
	sttHypRaw: string | null
	sttHypNormalized: string | null
	sttNormMer: number | null
	sttFmtMer: number | null
	sttAlignment: AlignmentStep[] | null
	sttSemanticSeverity: string | null
	sttAmbiguous: boolean
	audioJudgeBackend: string | null
	audioJudgeModel: string | null
	audioJudgeOverall: number | null
	audioJudgeConsistency: number | null
	audioJudge: TtsAudioJudgeAxisScores | null
}

export interface TtsRunSliceAggregateRecord {
	runId: string
	sliceKey: string
	sampleCount: number
	failureRate: number
	ttfaP50Ms: number | null
	ttfaP95Ms: number | null
	rtfP50: number | null
	rtfP95: number | null
	sttNormMer: number | null
	sttFmtMer: number | null
	lufsMean: number | null
	lufsStdLu: number | null
	lufsSpreadLu: number | null
	lufsP95P05Lu: number | null
	clippingRate: number | null
	noiseFloorP90Dbfs: number | null
	snrP10Db: number | null
	noisyFloorRate: number | null
	edgeSilenceFailRate: number | null
	abnormalPauseRate: number | null
	timbreShiftRate: number | null
	dnsmosOvrlMean: number | null
	dnsmosBakMean: number | null
	utmosMean: number | null
	speakerSimRefMean: number | null
	audioJudgeMean: number | null
	audioJudgeConsistencyMean: number | null
	humanMosMean: number | null
	humanRatedCount: number
}

export interface TtsHumanRatingRecord {
	runId: string
	sampleId: string
	repeatIndex: number
	score05: number
	defectTags: TtsHumanDefectTag[]
	note: string | null
	ratedAt: string
}

export interface TtsAbVoteRecord {
	voteId: string
	datasetId: string
	sampleId: string
	runAId: string
	runBId: string
	winner: 'a' | 'b' | 'tie' | 'both_bad'
	source: 'human' | 'audio_llm_pairwise'
	loudnessMatched: boolean
	note: string | null
	createdAt: string
}

export interface TtsPlaygroundOutputItem {
	targetKey: string
	providerId: string
	voiceId: string
	mode: TtsMode
	callStatus: TtsCallStatus
	errorMessage?: string
	audioRelPath?: string
	sampleRate?: number
	durationMs?: number
	ttfaMs?: number | null
	wallElapsedMs?: number
	acoustic?: TtsAcousticMetrics
}

export interface TtsPlaygroundSessionRecord {
	sessionId: string
	title: string
	promptText: string
	language: string
	instruct: string | null
	outputs: TtsPlaygroundOutputItem[]
	createdAt: string
}

export interface TtsRunSummaryItem {
	run: TtsRunRecord
	overall: TtsRunSliceAggregateRecord | null
	slices: TtsRunSliceAggregateRecord[]
}

export interface TtsActiveRunFeedItem {
	sampleId: string
	repeatIndex: number
	callStatus: TtsCallStatus
	lufsIntegrated: number | null
	snrDb: number | null
	sttNormMer: number | null
	defectFlags: TtsDefectFlag[]
}

export interface TtsActiveRunSnapshot {
	runId: string
	datasetId: string
	providerId: string
	voiceId: string
	mode: TtsMode
	completed: number
	total: number
	startedAt: string
	recentItems: TtsActiveRunFeedItem[]
}

export interface TtsAnchorItem {
	filename: string
	sizeBytes: number
}

export interface TtsOverviewResponse {
	datasets: TtsDatasetCatalogEntry[]
	suiteSources: SuiteSourceStatus[]
	providers: TtsProviderDescriptor[]
	runs: TtsRunSummaryItem[]
	playgroundSessions: TtsPlaygroundSessionRecord[]
	excludedRunIds: string[]
	abVotesCount: number
	anchors: TtsAnchorItem[]
	activeRun: TtsActiveRunSnapshot | null
}

export interface TtsDatasetDetailResponse {
	card: TtsDatasetCard
	samples: TtsManifestSample[]
	facets: {
		slices: string[]
		languages: string[]
		expectedSpeakers: Array<1 | 2>
	}
}

export interface TtsRunDetailResponse {
	run: TtsRunRecord
	slices: TtsRunSliceAggregateRecord[]
	scores: TtsSampleScoreRecord[]
	humanRatings: TtsHumanRatingRecord[]
	samples: TtsManifestSample[]
}

export type TtsRunStreamSseEvent =
	| { type: 'tts_snapshot'; activeRun: TtsActiveRunSnapshot | null }
	| { type: 'tts_run_started'; run: TtsRunRecord; totalTasks: number }
	| {
			type: 'tts_sample_progress'
			runId: string
			completed: number
			total: number
			item: TtsActiveRunFeedItem
	  }
	| { type: 'tts_run_completed'; run: TtsRunRecord; overall: TtsRunSliceAggregateRecord | null }
	| {
			type: 'tts_judge_completed'
			runId: string
			judgedCount: number
			overall: TtsRunSliceAggregateRecord | null
	  }

export interface TtsSelectorPreviewResponse {
	matchedCount: number
	selectedSamplesSha256: string
	sliceCounts: Record<string, number>
	languageCounts: Record<string, number>
	sampleIds: string[]
}

export interface TtsPairedMetricCI {
	metric: string
	pairedCount: number
	meanA: number | null
	meanB: number | null
	delta: number | null
	ci95Low: number | null
	ci95High: number | null
	pValue: number | null
	significant: boolean
}

export interface TtsPairwiseAbResult {
	sampleId: string
	winner: TtsAbVoteRecord['winner']
	positionFlipped: boolean
	forwardWinner: TtsAbVoteRecord['winner']
	reverseWinner: TtsAbVoteRecord['winner'] | null
	rationale: string
}

export interface TtsRunCompareResponse {
	baselineRun: TtsRunRecord
	candidateRun: TtsRunRecord
	pairedSampleCount: number
	metrics: Record<string, TtsPairedMetricCI>
	abSummary: {
		totalVotes: number
		humanVotes: number
		aiPairwiseVotes: number
		winsA: number
		winsB: number
		ties: number
		bothBad: number
		winRateB: number | null
		winRateBCi95Low: number | null
		winRateBCi95High: number | null
	}
	pairwiseSamples?: TtsPairwiseAbResult[]
	warnings: string[]
}
