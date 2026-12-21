import type { AlignmentSource } from './dataset.ts'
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
	'none' | 'formatting_itn' | 'minor_semantic' | 'critical_semantic' | 'suspected_dirty_gt'

export type SemanticJudgeSeverity = 'equivalent' | 'minor' | 'moderate' | 'critical'

export type SemanticJudgeStatus = 'pending' | 'running' | 'partial' | 'completed' | 'failed'

export interface SemanticJudgmentRecord {
	pairHash: string
	judgeModel: string
	promptVersion: string
	severity: SemanticJudgeSeverity
	semWeight: number
	suspectedDirtyGt: boolean
	reason: string
	judgedAt: string
}

export const DUAL_RULER_RULE_WEIGHT = 0.4
export const DUAL_RULER_SEMANTIC_WEIGHT = 0.6
export const SEMANTIC_CRITICAL_FLOOR = 0.25
export const SEMANTIC_CRITICAL_BONUS_TOKENS = 2

export const SEMANTIC_SEVERITY_WEIGHTS: Readonly<Record<SemanticJudgeSeverity, number>> = {
	equivalent: 0,
	minor: 0.3,
	moderate: 0.65,
	critical: 1,
}

export function computeSampleSemErrorRate(
	ruleMer: number,
	severity: SemanticJudgeSeverity,
	normN?: number | null,
): number {
	const safeRule = Math.max(0, ruleMer)
	if (severity === 'equivalent') return 0
	if (severity === 'critical') {
		if (normN && normN > 0) {
			const lifted = Math.min(1, safeRule + SEMANTIC_CRITICAL_BONUS_TOKENS / normN)
			return Number(Math.max(safeRule, lifted).toFixed(6))
		}
		return Math.max(safeRule, SEMANTIC_CRITICAL_FLOOR)
	}
	return Number((safeRule * SEMANTIC_SEVERITY_WEIGHTS[severity]).toFixed(6))
}

export function computeUnifiedMer(
	ruleMer: number | null,
	semMer: number | null | undefined,
): number | null {
	if (ruleMer === null) return null
	if (semMer === null || semMer === undefined || !Number.isFinite(semMer)) {
		return ruleMer
	}
	return Number((DUAL_RULER_RULE_WEIGHT * ruleMer + DUAL_RULER_SEMANTIC_WEIGHT * semMer).toFixed(6))
}

export function computeUnifiedAccuracyPct(unifiedMer: number | null): number | null {
	if (unifiedMer === null || !Number.isFinite(unifiedMer)) return null
	return Number((Math.max(0, 1 - unifiedMer) * 100).toFixed(2))
}

/**
 * Primary accuracy MER for a slice aggregate under Dual-Ruler scoring:
 * Unified MER (40% Rule + 60% Semantic) when judged, falling back to Rule MER otherwise.
 */
export function resolvePrimarySliceMer(
	agg: SliceAggregateRecord | null | undefined,
): number | null {
	if (!agg) return null
	const sem = agg.extMetrics?.semMer
	if (sem !== null && sem !== undefined && Number.isFinite(sem) && agg.normMer !== null) {
		return agg.extMetrics?.unifiedMer ?? computeUnifiedMer(agg.normMer, sem)
	}
	return agg.normMer
}

/**
 * Primary accuracy error rate for a single sample score under Dual-Ruler scoring:
 * 40% Rule + 60% Semantic when semantically judged, falling back to Rule MER otherwise.
 */
export function resolvePrimarySampleMer(
	score: SampleScoreRecord | null | undefined,
): number | null {
	if (!score) return null
	return computeUnifiedMer(score.normErrorRate, score.extMetrics?.semErrorRate)
}

export const AUDIO_ARBITRATION_PROMPT_VERSION = 'audio-arb-v1.0.0'
export const DEFAULT_AUDIO_ARBITRATION_MODEL = 'google/models/gemini-decision-2'
export const AUDIO_ARB_DIRTY_GT_THRESHOLD = 0.7
export const AUDIO_ARB_FAITHFUL_DIRTY_GT_MIN = 3.0
export const AUDIO_ARB_PHONETIC_FAITHFUL_MIN = 3.25
export const AUDIO_ARB_PHONETIC_EQUIV_PROB_MIN = 0.48
export const AUDIO_ARB_NON_SPEECH_HALLUC_MAX = 0.3
export const AUDIO_ARB_NON_SPEECH_HALLUC_CONFIRM = 0.7

export type AudioArbitrationScope = 'disputed' | 'dirty_gt' | 'critical' | 'non_speech' | 'all'

export type AudioArbitrationOutcome =
	| 'gt_defective_hyp_faithful'
	| 'phonetic_equivalent'
	| 'gt_defective_contains_speech'
	| 'confirmed_hallucination'
	| 'confirmed_error'
	| 'inconclusive'

export interface AudioArbitrationRecord {
	arbHash: string
	datasetId: string
	sampleId: string
	audioSha256: string
	judgeModel: string
	promptVersion: string
	audioSeverity: SemanticJudgeSeverity
	audioSeverityProb: number
	severityProbs: Record<SemanticJudgeSeverity, number>
	hypFaithfulness: number
	faithfulnessConfidence: number
	dirtyGtProb: number
	nonSpeechHallucinationProb: number
	outcome: AudioArbitrationOutcome
	inputTokens: number | null
	elapsedMs: number | null
	arbitratedAt: string
}

export function classifyAudioArbitrationOutcome(input: {
	isNonSpeechFixture: boolean
	falseEmission: boolean
	audioSeverity: SemanticJudgeSeverity
	audioSeverityProb: number
	hypFaithfulness: number
	dirtyGtProb: number
	nonSpeechHallucinationProb: number
}): AudioArbitrationOutcome {
	if (input.isNonSpeechFixture) {
		if (
			input.falseEmission &&
			input.nonSpeechHallucinationProb <= AUDIO_ARB_NON_SPEECH_HALLUC_MAX &&
			input.dirtyGtProb >= AUDIO_ARB_DIRTY_GT_THRESHOLD
		) {
			return 'gt_defective_contains_speech'
		}
		if (
			input.falseEmission &&
			input.nonSpeechHallucinationProb >= AUDIO_ARB_NON_SPEECH_HALLUC_CONFIRM
		) {
			return 'confirmed_hallucination'
		}
		if (!input.falseEmission && input.dirtyGtProb >= AUDIO_ARB_DIRTY_GT_THRESHOLD) {
			return 'gt_defective_contains_speech'
		}
		return 'inconclusive'
	}

	if (
		input.dirtyGtProb >= AUDIO_ARB_DIRTY_GT_THRESHOLD &&
		input.hypFaithfulness >= AUDIO_ARB_FAITHFUL_DIRTY_GT_MIN
	) {
		return 'gt_defective_hyp_faithful'
	}
	if (
		input.dirtyGtProb < AUDIO_ARB_DIRTY_GT_THRESHOLD &&
		input.hypFaithfulness >= AUDIO_ARB_PHONETIC_FAITHFUL_MIN &&
		input.audioSeverity === 'equivalent' &&
		input.audioSeverityProb >= AUDIO_ARB_PHONETIC_EQUIV_PROB_MIN
	) {
		return 'phonetic_equivalent'
	}
	if (
		input.hypFaithfulness < 2.5 ||
		input.audioSeverity === 'critical' ||
		input.audioSeverity === 'moderate'
	) {
		return 'confirmed_error'
	}
	return 'inconclusive'
}

export function isAudioArbitrationOverrideOutcome(outcome: AudioArbitrationOutcome): boolean {
	return (
		outcome === 'gt_defective_hyp_faithful' ||
		outcome === 'phonetic_equivalent' ||
		outcome === 'gt_defective_contains_speech'
	)
}

export function applyAudioArbitrationToExtMetrics(params: {
	ext: SampleExtMetrics | null | undefined
	arbitration: AudioArbitrationRecord
	isNonSpeechFixture: boolean
}): SampleExtMetrics {
	const base: SampleExtMetrics = { ...(params.ext ?? {}) }
	const { arbitration } = params
	const shouldOverride = isAudioArbitrationOverrideOutcome(arbitration.outcome)

	const next: SampleExtMetrics = {
		...base,
		audioArbHash: arbitration.arbHash,
		audioArbModel: arbitration.judgeModel,
		audioArbOutcome: arbitration.outcome,
		audioArbFaithfulness: arbitration.hypFaithfulness,
		audioArbDirtyGtProb: arbitration.dirtyGtProb,
		audioArbHallucinationProb: arbitration.nonSpeechHallucinationProb,
		audioArbSeverity: arbitration.audioSeverity,
		audioArbSeverityProb: arbitration.audioSeverityProb,
		audioArbSeverityProbs: { ...arbitration.severityProbs },
		audioArbOverrodeSemantic: shouldOverride,
	}

	if (shouldOverride) {
		if (next.textSemanticJudgeSeverity === undefined) {
			next.textSemanticJudgeSeverity = base.semanticJudgeSeverity ?? null
		}
		if (next.textSemErrorRate === undefined) {
			next.textSemErrorRate = base.semErrorRate ?? null
		}
		next.semanticJudgeSeverity = 'equivalent'
		next.semErrorRate = 0
		if (
			arbitration.outcome === 'gt_defective_hyp_faithful' ||
			arbitration.outcome === 'gt_defective_contains_speech'
		) {
			next.suspectedDirtyGt = true
		}
	} else {
		if (arbitration.dirtyGtProb >= AUDIO_ARB_DIRTY_GT_THRESHOLD) {
			next.suspectedDirtyGt = true
		}
		if (next.textSemanticJudgeSeverity !== undefined && next.textSemanticJudgeSeverity !== null) {
			next.semanticJudgeSeverity = next.textSemanticJudgeSeverity
			next.semErrorRate = next.textSemErrorRate ?? next.semErrorRate
		}
	}

	return next
}

export function isDisputedForAudioArbitration(
	score: Pick<SampleScoreRecord, 'callStatus' | 'falseEmission' | 'extMetrics'>,
	sample: { groundTruth: { isNonSpeechFixture: boolean } },
): boolean {
	if (score.callStatus === 'timeout' || score.callStatus === 'error') return false
	if (sample.groundTruth.isNonSpeechFixture) {
		return score.falseEmission > 0 || Boolean(score.extMetrics?.suspectedDirtyGt)
	}
	return (
		Boolean(score.extMetrics?.suspectedDirtyGt) ||
		score.extMetrics?.semanticJudgeSeverity === 'critical'
	)
}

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
	tradSimpDiffCount?: number | null
	semanticPairHash?: string | null
	semanticJudgeSeverity?: SemanticJudgeSeverity | null
	semErrorRate?: number | null
	suspectedDirtyGt?: boolean | null
	semanticReason?: string | null
	alignmentSource?: AlignmentSource | null
	alignmentHealthScore?: number | null
	audioArbHash?: string | null
	audioArbModel?: string | null
	audioArbOutcome?: AudioArbitrationOutcome | null
	audioArbFaithfulness?: number | null
	audioArbDirtyGtProb?: number | null
	audioArbHallucinationProb?: number | null
	audioArbSeverity?: SemanticJudgeSeverity | null
	audioArbSeverityProb?: number | null
	audioArbSeverityProbs?: Record<SemanticJudgeSeverity, number> | null
	audioArbOverrodeSemantic?: boolean | null
	textSemanticJudgeSeverity?: SemanticJudgeSeverity | null
	textSemErrorRate?: number | null
	probePass?: boolean | null
	scriptPurity?: number | null
	internalSpaceAnomalyCount?: number | null
	cjkSpacingAnomalyCount?: number | null
	compoundTargetCount?: number | null
	compoundSplitCount?: number | null
	forbiddenTranslationHits?: number | null
	bgLeakageHits?: number | null
	distractorFpCount?: number | null
	postGapSurvived?: boolean | null
	scriptFoldedErrorRate?: number | null
	verbatimErrorRate?: number | null
	cleanErrorRate?: number | null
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
	tradSimpDiffCount?: number | null
	semMer?: number | null
	unifiedMer?: number | null
	unifiedAccuracyPct?: number | null
	criticalErrorRate?: number | null
	semanticWaivedRate?: number | null
	semanticJudgedCount?: number | null
	semanticTotalCount?: number | null
	suspectedDirtyGtCount?: number | null
	semanticJudgeVersion?: string | null
	audioArbitratedCount?: number | null
	audioArbWaivedCount?: number | null
	audioArbConfirmedDirtyGtCount?: number | null
	probeCheckedCount?: number | null
	probePassRate?: number | null
	scriptPurityMean?: number | null
	cjkSpacingAnomalySum?: number | null
	compoundSplitRate?: number | null
	forbiddenTranslationHitSum?: number | null
	bgLeakageHitSum?: number | null
	distractorFpSum?: number | null
	postGapSurvivalRate?: number | null
	scriptFoldedMer?: number | null
	verbatimMerMean?: number | null
	cleanMerMean?: number | null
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
	semMer?: number | null
	unifiedMer?: number | null
	criticalErrorRate?: number | null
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
