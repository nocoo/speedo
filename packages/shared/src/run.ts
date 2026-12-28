import type { DatasetRunSelector, ManifestSample } from './dataset.ts'
import type { RunDimensionRecord, VocabProvenance, VocabVersionRecord } from './dimensions.ts'
import type {
	BatchRawOutput,
	EvalInvokeConfig,
	EvalMode,
	ProviderDescriptor,
	ReportedWordTiming,
	StreamEventType,
} from './provider.ts'
import type { AlignmentStep, SampleScoreRecord, SliceAggregateRecord } from './scoring.ts'

export type EvalRunStatus = 'running' | 'completed' | 'failed' | 'aborted' | 'harness_saturated'
export type SampleCallStatus = 'ok' | 'empty' | 'timeout' | 'error'
export type AuditTag = 'dirty_ground_truth' | 'norm_missing_rule' | 'confirmed_model_bug'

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
	semanticJudgeVersion?: string | null
	envSnapshot: Record<string, unknown>
	batchWallMs: number | null
	traceDir: string
	startedAt: string
	completedAt: string | null
	scoredAt: string | null
	modelParamsKey?: string
	modelParams?: Record<string, string | number | boolean>
	vocabId?: string
	vocabProvenance?: VocabProvenance
	isFullSuite?: boolean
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
	dimensions?: Record<string, RunDimensionRecord>
	vocab?: VocabVersionRecord | null
}

export interface EvaluatedSampleDetail {
	score: SampleScoreRecord
	sample: ManifestSample
}

export interface CaseCrossRunOutcome {
	run: EvalRunRecord
	score: SampleScoreRecord
}

export type SampleTracePayload =
	{ kind: 'batch'; trace: BatchTraceFile } | { kind: 'streaming'; records: StreamTraceRecord[] }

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
