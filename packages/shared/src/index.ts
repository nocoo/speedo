export type DatasetTier = 'tier0_smoke' | 'tier1_golden' | 'tier2_stress'
export type DeploymentLocation = 'cloud' | 'local'
export type EvalMode = 'batch' | 'streaming'
export type EvalRunStatus = 'running' | 'completed' | 'failed' | 'aborted' | 'harness_saturated'
export type SampleCallStatus = 'ok' | 'empty' | 'timeout' | 'error'
export type AuditTag = 'dirty_ground_truth' | 'norm_missing_rule' | 'confirmed_model_bug'

export interface WordAlignment {
	unit: string
	startMs: number
	endMs: number
}

export interface ManifestSample {
	sampleId: string
	tier: DatasetTier
	audio: {
		relativePath: string
		sha256: string
		durationMs: number
		sampleRate: 8000 | 16000
		speechOnsetMs: number | null
		speechOffsetMs: number | null
	}
	groundTruth: {
		language: string
		refFormatted: string
		refSpoken: string
		entities: string[]
		itnSpans?: {
			requireItn: string[]
			forbidItn: string[]
		}
		isNonSpeechFixture: boolean
	}
	wordAlignments: WordAlignment[]
	tags: {
		slice: string
		subslice: string
		domain: string
		acoustic: string
		phenomena: string[]
		speakerId: string
		source: string
		hasWordAlignments: boolean
	}
}

export interface DatasetCard {
	datasetId: string
	name: string
	version: string
	description: string
	manifestFile: string
	slicesIndexFile?: string
	manifestSha256: string
	sampleCount: number
	speechSampleCount: number
	nonSpeechCount: number
	mfaWordAlignedSamples: number
	totalDurationMs: number
	audioFormat: string
	alignerInfo: string
	tierBreakdown: Record<string, number>
	sliceBreakdown: Record<string, number>
	subsliceBreakdown?: Record<string, number>
	languageBreakdown: Record<string, number>
	createdAt: string
}

export interface DatasetCatalogEntry {
	datasetId: string
	name: string
	description?: string
	version: string
	relativeDir: string
	manifestSha256: string
	sampleCount: number
	speechSampleCount: number
	nonSpeechCount: number
	mfaWordAlignedSamples: number
	totalDurationMs: number
	tiers: Record<string, number>
	slices: Record<string, number>
	languages: Record<string, number>
	createdAt: string
	note?: string
	noteUpdatedAt?: string | null
}

export interface DatasetCatalog {
	schemaVersion: string
	updatedAt: string
	datasets: DatasetCatalogEntry[]
}

export interface DatasetRunSelector {
	datasetId: string
	tiers?: DatasetTier[]
	slices?: string[]
	subslices?: string[]
	languages?: string[]
	domains?: string[]
	acoustics?: string[]
	phenomena?: string[]
	requireWordAlignments?: boolean
	fixtureMode?: 'include' | 'exclude' | 'only'
	sampleIds?: string[]
	limitPerSlice?: number
	maxSamples?: number
}

export interface ProviderCapabilities {
	supportsBatch: boolean
	supportsStreaming: boolean
	supportsPartials: boolean
	supportsWordTimestamps: boolean
	supportsContextualBiasing: boolean
	outputsFormattedText: boolean
}

export interface EvalInvokeConfig {
	language?: string
	hotwords?: string[]
	enableItn?: boolean
	concurrency?: number
	chunkMs?: number
	timeoutMs?: number
	extraParams?: Record<string, string | number | boolean>
}

export interface ReportedWordTiming {
	word: string
	startMs: number
	endMs: number
	confidence?: number
}

export interface BatchRawOutput {
	text: string
	words?: ReportedWordTiming[]
	engineReportedDecodeMs?: number
	rawPayload: unknown
}

export type StreamEventType = 'partial' | 'final' | 'endpoint' | 'error'

export interface StreamNormalizedEvent {
	type: StreamEventType
	cumulativeText: string
	segmentText?: string
	segmentId?: string
	isFinal: boolean
	words?: ReportedWordTiming[]
	receivedAtMonoMs: number
	rawPayload: unknown
}

export interface StreamSessionHandle {
	sendAudioChunk(pcmChunk: Uint8Array, seq: number): Promise<void>
	finishAudio(): Promise<void>
	abort(): Promise<void>
	events(): AsyncIterable<StreamNormalizedEvent>
}

export interface SampleInvokeMeta {
	sampleId: string
	durationMs: number
	sampleRate: 8000 | 16000
}

export interface AsrModelAdapter {
	readonly providerId: string
	readonly adapterKind: string
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location: DeploymentLocation
	readonly capabilities: ProviderCapabilities
	warmup?(sampleWavBuffer: Uint8Array, config: EvalInvokeConfig): Promise<void>
	transcribeBatch?(
		wavBuffer: Uint8Array,
		sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<BatchRawOutput>
	openStreamSession?(
		sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<StreamSessionHandle>
}

export interface BatchTraceFile {
	kind: 'batch_trace'
	sampleId: string
	startedAtIso: string
	wallElapsedMs: number
	callStatus: SampleCallStatus
	errorMessage?: string
	output?: BatchRawOutput
}

export type StreamTraceRecord =
	| {
			kind: 'session_open'
			sampleId: string
			t0MonoMs: number
			sampleRate: 8000 | 16000
			chunkMs: number
	  }
	| {
			kind: 'chunk_sent'
			seq: number
			audioEndMs: number
			dueOffsetMs: number
			sentOffsetMs: number
			lagMs: number
			isTailSilence: boolean
	  }
	| {
			kind: 'event_recv'
			seq: number
			recvOffsetMs: number
			eventType: StreamEventType
			isFinal: boolean
			segmentId?: string
			cumulativeText: string
			words?: ReportedWordTiming[]
			rawPayload: unknown
	  }
	| {
			kind: 'eos_sent'
			sentOffsetMs: number
	  }
	| {
			kind: 'session_close'
			callStatus: SampleCallStatus
			errorMessage?: string
			totalSentChunks: number
			lateChunks: number
	  }

export type AlignOp = 'eq' | 'sub' | 'del' | 'ins'

export interface AlignmentStep {
	op: AlignOp
	ref?: string
	hyp?: string
	startMs?: number
	endMs?: number
}

export interface WordLatencyPoint {
	unit: string
	endMs: number
	wfcMs: number | null
	stableLatencyMs: number | null
}

export interface SampleScoreRecord {
	runId: string
	sampleId: string
	callStatus: SampleCallStatus
	errorMessage: string | null
	hypRaw: string | null
	hypNormalized: string | null
	normAlignment: AlignmentStep[]
	fmtAlignment: AlignmentStep[]
	normS: number | null
	normD: number | null
	normI: number | null
	normN: number | null
	normErrorRate: number | null
	fmtS: number | null
	fmtD: number | null
	fmtI: number | null
	fmtN: number | null
	fmtErrorRate: number | null
	entityTotal: number
	entityHits: number
	tail3ExactMatch: number | null
	falseEmission: number
	hasLooping: number
	wallElapsedMs: number | null
	engineDecodeMs: number | null
	ttftMs: number | null
	wfcMedianMs: number | null
	stableLatencyMedianMs: number | null
	endpointLatencyMs: number | null
	prematureCutoff: number
	neFormatted: number | null
	neNormalized: number | null
	wordTimings: WordLatencyPoint[]
	auditTag?: AuditTag | null
	auditNote?: string | null
}

export interface SliceAggregateRecord {
	runId: string
	sliceKey: string
	sampleCount: number
	speechSampleCount: number
	failureRate: number
	emptyRate: number
	normMer: number | null
	fmtMer: number | null
	subRate: number | null
	delRate: number | null
	insRate: number | null
	entityFnr: number | null
	tail3ExactMatchRate: number | null
	falseEmissionRate: number | null
	loopingRate: number | null
	rtfxThroughput: number | null
	rtfxSampleP50: number | null
	rtfxSampleP95: number | null
	rtfxEngine: number | null
	ttftP50Ms: number | null
	ttftP90Ms: number | null
	ttftP95Ms: number | null
	ttftP99Ms: number | null
	wfcP50Ms: number | null
	wfcP90Ms: number | null
	wfcP95Ms: number | null
	stableLatencyP50Ms: number | null
	stableLatencyP90Ms: number | null
	stableLatencyP95Ms: number | null
	stableLatencyP99Ms: number | null
	endpointP50Ms: number | null
	endpointP95Ms: number | null
	prematureCutoffRate: number | null
	neFormattedMean: number | null
	neNormalizedMean: number | null
}

export interface EvalRunRecord {
	runId: string
	datasetId: string
	providerId: string
	mode: EvalMode
	groupId?: string | null
	selector: DatasetRunSelector
	selectedSampleCount: number
	selectedSamplesSha256: string
	status: EvalRunStatus
	configFingerprint: string
	invokeConfig: EvalInvokeConfig
	normalizerVersion: string
	envSnapshot: Record<string, unknown>
	batchWallMs: number | null
	traceDir: string
	startedAt: string
	completedAt: string | null
	scoredAt: string | null
}

export interface BootstrapCompareResult {
	baselineRunId: string
	candidateRunId: string
	sliceKey: string
	clusterCount: number
	sampleCount: number
	baselineMer: number
	candidateMer: number
	deltaMer: number
	ci95Low: number
	ci95High: number
	pValueOneSided: number
	verdict: 'statistically_better' | 'statistically_worse' | 'inconclusive_noise'
}

export interface LocalEngineSettings {
	baseUrl: string
	model: string
}

export interface SpeedoAppSettings {
	azureMai: {
		host: string
		tenantId: string
		fastModel: string
		mai2Model: string
		streamingDeployment: string
	}
	gemini: {
		baseUrl: string
		flashModel: string
		latestModel: string
		apiKey: string
	}
	localWhisper: {
		baseUrl: string
		model: string
	}
	localEngines: Record<string, LocalEngineSettings>
	magpie: {
		baseUrl: string
		model: string
		apiKey: string
	}
}

export interface RedactedAppSettings {
	azureMai: {
		host: string
		tenantIdMasked: string
		hasTenantId: boolean
		fastModel: string
		mai2Model: string
		streamingDeployment: string
	}
	gemini: {
		baseUrl: string
		flashModel: string
		latestModel: string
		hasApiKey: boolean
		keySource: 'settings' | 'env' | 'magpie' | 'none'
	}
	localWhisper: {
		baseUrl: string
		model: string
	}
	localEngines: Record<string, LocalEngineSettings>
	magpie: {
		baseUrl: string
		model: string
		hasApiKey: boolean
	}
}

export interface ProviderPricingInfo {
	ratePerHourUsd: number
	unitLabel: string
	billingModel: 'per_hour' | 'per_audio_token' | 'local_free'
	notes: string
}

export type ProviderConfigGroup = 'azureMai' | 'gemini' | 'localWhisper' | 'localEngine' | 'none'

export interface ProviderIntegrationSpec {
	vendorId: string
	vendorName: string
	family: string
	protocol: string
	authMethod: string
	configGroup: ProviderConfigGroup
	endpointSummary: string
	docsUrl?: string
}

export interface ProviderDescriptor {
	providerId: string
	adapterKind: string
	displayName: string
	modelName: string
	modelVersion: string
	location: DeploymentLocation
	capabilities: ProviderCapabilities
	configured: boolean
	statusNote: string
	description: string
	tags: string[]
	supportedLanguages: string[]
	pricing: ProviderPricingInfo
	integration: ProviderIntegrationSpec
}

export interface ProviderProbeResult {
	providerId: string
	ok: boolean
	latencyMs: number
	detail: string
}

export interface EvalGroupRecord {
	groupId: string
	name: string
	description: string
	datasetId: string
	selector: DatasetRunSelector
	selectedSamplesSha256: string
	baselineRunId: string | null
	runIds: string[]
	status: 'running' | 'completed' | 'partial_failed'
	createdAt: string
	completedAt: string | null
}

export interface RunSummaryItem {
	run: EvalRunRecord
	provider?: ProviderDescriptor
	overall: SliceAggregateRecord | null
	slices: SliceAggregateRecord[]
}

export interface EvaluatedSampleDetail {
	score: SampleScoreRecord
	sample: ManifestSample
}

export type SampleTracePayload =
	| { kind: 'batch'; trace: BatchTraceFile }
	| { kind: 'streaming'; records: StreamTraceRecord[] }

export interface BadCaseRedlineBreach {
	sampleId: string
	slice: string
	language: string
	reasons: string[]
	hypRaw: string | null
	refFormatted: string
	auditTag: AuditTag | null
}

export interface BadCaseFormatDivergence {
	sampleId: string
	slice: string
	language: string
	fmtErrorRate: number
	refFormatted: string
	refSpoken: string
	hypRaw: string
	auditTag: AuditTag | null
}

export interface BadCaseEntityMiss {
	entity: string
	total: number
	missed: number
	missRate: number
	sampleIds: string[]
}

export interface BadCaseConfusionPair {
	op: 'sub' | 'del' | 'ins'
	refToken: string
	hypToken: string
	count: number
	sampleIds: string[]
}

export type UnexpectedBehaviorKey =
	| 'RepeatingInput'
	| 'NoMeaningfulOutput'
	| 'Hallucination'
	| 'IncorrectLanguage'
	| 'PrematureCutoff'

export interface UnexpectedBehaviorBucket {
	key: UnexpectedBehaviorKey
	label: string
	count: number
	ratePct: number
	sampleIds: string[]
}

export interface BadCaseEditBreakdown {
	substitutions: number
	deletions: number
	insertions: number
	totalEdits: number
	referenceUnits: number
}

export interface BadCaseDiagnostics {
	overallScore5: number | null
	normMer: number | null
	cer: number | null
	ser: number | null
	isCharModeDominant: boolean
	editBreakdown: BadCaseEditBreakdown
	unexpectedBehaviors: UnexpectedBehaviorBucket[]
}

export interface BadCaseAnalysisReport {
	runId: string
	summary: {
		totalSamples: number
		speechSamples: number
		nonSpeechSamples: number
		redlineCount: number
		trueAcousticErrorCount: number
		formatOnlyDivergenceCount: number
		entityTotalOccurrences: number
		entityMissOccurrences: number
		auditedCount: number
	}
	diagnostics?: BadCaseDiagnostics
	redlineBreaches: BadCaseRedlineBreach[]
	formatDivergences: BadCaseFormatDivergence[]
	entityMisses: BadCaseEntityMiss[]
	topConfusions: BadCaseConfusionPair[]
}

export type PlaygroundSourceKind = 'dataset_sample' | 'upload_wav' | 'mic_recording'

export interface PlaygroundTargetSpec {
	providerId: string
	mode: EvalMode
}

export interface PlaygroundTargetResult {
	providerId: string
	displayName: string
	mode: EvalMode
	callStatus: SampleCallStatus
	wallElapsedMs: number
	ttftMs: number | null
	neCount: number | null
	text: string
	hypNormalized: string
	normErrorRate: number | null
	fmtErrorRate: number | null
	normAlignment: AlignmentStep[]
	fmtAlignment: AlignmentStep[]
	streamRecords: StreamTraceRecord[]
	errorMessage?: string
}

export interface PlaygroundSessionRecord {
	sessionId: string
	title: string
	sourceKind: PlaygroundSourceKind
	datasetId: string | null
	sampleId: string | null
	durationMs: number
	sampleRate: 8000 | 16000
	refFormatted: string | null
	refSpoken: string | null
	hotwords: string[]
	outputs: PlaygroundTargetResult[]
	createdAt: string
}

export interface AiEvaluationRootCause {
	category: string
	severity: 'high' | 'medium' | 'low'
	summary: string
	sampleIds: string[]
}

export interface AiEvaluationScenarioRoute {
	scenario: string
	recommendedProvider: string
	rationale: string
}

export interface AiEvaluationRubricScores {
	overall: number
	accuracy: number
	terminology?: number | null
	formatting?: number | null
	entity?: number | null
	number?: number | null
	stability?: number | null
}

export interface AiEvaluationUnexpectedBehavior {
	behavior: UnexpectedBehaviorKey
	ratePct: number
	assessment: string
	sampleIds: string[]
}

export interface AiEvaluationStructured {
	verdictLevel: 'pass' | 'conditional' | 'fail' | 'comparative'
	headline: string
	strengths: string[]
	rootCauses: AiEvaluationRootCause[]
	recommendations: string[]
	recommendedRunId?: string | null
	scenarioRouting?: AiEvaluationScenarioRoute[]
	rubricScores?: AiEvaluationRubricScores
	unexpectedBehaviors?: AiEvaluationUnexpectedBehavior[]
}

export interface AiEvaluationRecord {
	evalId: string
	scope: 'run' | 'group'
	targetId: string
	title: string
	judgeModel: string
	status: 'running' | 'completed' | 'failed'
	verdictLevel: string | null
	headline: string | null
	structured: AiEvaluationStructured | null
	markdownReport: string | null
	errorMessage: string | null
	elapsedMs: number | null
	createdAt: string
}

export interface ComparabilityCheck {
	comparable: boolean
	hardBlocks: string[]
	disclosures: string[]
}

export interface SampleDiffOutcome {
	sampleId: string
	slice: string
	language: string
	baselineErr: number
	candidateErr: number
	deltaErr: number
	verdict: 'win' | 'tie' | 'loss'
}

export interface CompareRunsResponse {
	guard: ComparabilityCheck
	metric: 'norm' | 'fmt'
	overall: BootstrapCompareResult | null
	bySlice: BootstrapCompareResult[]
	sampleOutcomes: SampleDiffOutcome[]
	summary: {
		wins: number
		ties: number
		losses: number
	}
}

export interface ActiveSampleProgress {
	sampleId: string
	orderIndex: number
	slice: string
	language: string
	durationMs: number
	startedAt: string
}

export interface GroupStepProgress {
	stepIndex: number
	providerId: string
	mode: EvalMode
	status: 'pending' | 'running' | 'completed' | 'failed'
	runId: string | null
	completed: number
	total: number
}

export interface LiveSampleFeedItem {
	runId: string
	groupId: string | null
	index: number
	total: number
	sampleId: string
	slice: string
	language: string
	callStatus: SampleCallStatus
	elapsedMs: number
	refFormatted: string
	previewText: string
	normErrorRate: number | null
	fmtErrorRate: number | null
	ttftMs: number | null
	errorMessage?: string
}

export interface ActiveRunSnapshot {
	groupId: string | null
	groupName: string | null
	runId: string
	providerId: string
	mode: EvalMode
	datasetId: string
	completed: number
	total: number
	loopLagP99Ms: number | null
	startedAt: string
	activeSamples: ActiveSampleProgress[]
	recentFeed: LiveSampleFeedItem[]
	groupSteps: GroupStepProgress[]
	currentStepIndex: number
}

export interface SelectorPreviewCaseItem {
	sampleId: string
	slice: string
	language: string
	durationMs: number
	isNonSpeech: boolean
	hasWordAlignments: boolean
}

export interface SelectorPreviewResponse {
	matchedCount: number
	speechCount: number
	nonSpeechCount: number
	mfaAlignedCount: number
	totalDurationMs: number
	minDurationMs: number
	maxDurationMs: number
	avgDurationMs: number
	sliceCounts: Record<string, number>
	languageCounts: Record<string, number>
	selectedSamplesSha256: string
	sampleIds: string[]
	cases: SelectorPreviewCaseItem[]
}

export interface DatasetDetailResponse {
	card: DatasetCard
	facets: {
		tiers: string[]
		slices: string[]
		subslices: string[]
		languages: string[]
		domains: string[]
		acoustics: string[]
		phenomena: string[]
	}
	samples: ManifestSample[]
}

export interface OverviewResponse {
	datasets: DatasetCatalogEntry[]
	providers: ProviderDescriptor[]
	runs: RunSummaryItem[]
	groups: EvalGroupRecord[]
	aiEvaluations: AiEvaluationRecord[]
	playgroundSessions: PlaygroundSessionRecord[]
	normalizerVersion: string
	activeRun: ActiveRunSnapshot | null
	excludedRunIds: string[]
}

export type RunStreamSseEvent =
	| {
			type: 'snapshot'
			activeRun: ActiveRunSnapshot | null
	  }
	| {
			type: 'group_started'
			group: EvalGroupRecord
			steps?: GroupStepProgress[]
	  }
	| {
			type: 'run_started'
			run: EvalRunRecord
			total: number
			stepIndex?: number
			totalSteps?: number
			groupSteps?: GroupStepProgress[]
	  }
	| {
			type: 'sample_started'
			runId: string
			groupId: string | null
			orderIndex: number
			total: number
			sampleId: string
			slice: string
			language: string
			durationMs: number
			startedAt: string
	  }
	| {
			type: 'sample_progress'
			runId: string
			groupId: string | null
			index: number
			total: number
			sampleId: string
			slice: string
			language: string
			callStatus: SampleCallStatus
			elapsedMs: number
			refFormatted: string
			previewText: string
			normErrorRate: number | null
			fmtErrorRate: number | null
			ttftMs: number | null
			errorMessage?: string
	  }
	| {
			type: 'loop_lag'
			runId: string
			p50Ms: number
			p99Ms: number
			maxMs: number
	  }
	| {
			type: 'run_completed'
			runId: string
			groupId: string | null
			status: EvalRunStatus
			summary: RunSummaryItem
	  }
	| {
			type: 'group_completed'
			group: EvalGroupRecord
	  }
	| {
			type: 'run_failed'
			runId: string | null
			groupId: string | null
			error: string
	  }
	| {
			type: 'rescore_completed'
			runIds: string[]
			elapsedMs: number
			normalizerVersion: string
	  }
	| {
			type: 'ai_eval_delta'
			evalId: string
			scope: 'run' | 'group'
			targetId: string
			delta: string
	  }
	| {
			type: 'ai_eval_completed'
			evaluation: AiEvaluationRecord
	  }
