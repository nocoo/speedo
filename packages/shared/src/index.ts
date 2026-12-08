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

export interface SpeedoAppSettings {
	azureMai: {
		host: string
		tenantId: string
		fastModel: string
		streamingDeployment: string
	}
	localWhisper: {
		baseUrl: string
		model: string
	}
}
