import type { SpeakerTurnSegment } from './provider.ts'
import type { AuditTag, SampleCallStatus } from './run.ts'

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

export type SemanticErrorSeverity =
	| 'none'
	| 'formatting_itn'
	| 'minor_semantic'
	| 'critical_semantic'
	| 'suspected_dirty_gt'

export interface SampleExtMetrics {
	bWer?: number | null
	uWer?: number | null
	biasedErr?: number | null
	biasedN?: number | null
	unbiasedErr?: number | null
	unbiasedN?: number | null
	punctF1?: number | null
	punctTp?: number | null
	punctFp?: number | null
	punctFn?: number | null
	itnFspr?: number | null
	itnForbidTotal?: number | null
	itnForbidPreserved?: number | null
	wbeMaeMs?: number | null
	wbeAbsErrSumMs?: number | null
	wbeMatchedCount?: number | null
	wtsRefCount?: number | null
	wtsHypCount?: number | null
	wtsTp20ms?: number | null
	wtsTp50ms?: number | null
	wtsTp100ms?: number | null
	speakerTurns?: SpeakerTurnSegment[] | null
	cpWer?: number | null
	tcpWer?: number | null
	semanticSeverity?: SemanticErrorSeverity | null
}

export interface SliceExtMetrics {
	bWer?: number | null
	uWer?: number | null
	punctF1?: number | null
	itnFspr?: number | null
	wbeMaeMs?: number | null
	wtsF1_20ms?: number | null
	wtsF1_50ms?: number | null
	wtsF1_100ms?: number | null
	longformMerDegradation?: number | null
	cpWer?: number | null
	tcpWer?: number | null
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
	extMetrics?: SampleExtMetrics | null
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
	extMetrics?: SliceExtMetrics | null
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
