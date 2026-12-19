import {
	computeUnifiedAccuracyPct,
	computeUnifiedMer,
	type EvalMode,
	resolvePrimarySliceMer,
	type RunSummaryItem,
	type SliceAggregateRecord,
	type SliceExtMetrics,
} from '@speedo/shared'

import { type Locale, type MessageKey, translate } from '../i18n/index.ts'

export type AsrScoreDimensionId =
	| 'accuracy'
	| 'format_itn'
	| 'completeness'
	| 'tail_integrity'
	| 'entity'
	| 'hallucination'
	| 'stability'
	| 'speed'

export interface AsrScoreDimensionSpec {
	id: AsrScoreDimensionId
	label: string
	shortLabel: string
	weight: number
	formulaSummary: string
}

export interface AsrDimensionScore extends AsrScoreDimensionSpec {
	score5: number | null
	rawLabel: string
}

export interface UnexpectedBehaviorItem {
	id:
		| 'empty_output'
		| 'api_failure'
		| 'silence_hallucination'
		| 'looping'
		| 'premature_cutoff'
		| 'critical_semantic'
	label: string
	description: string
	ratePct: number
	measured: boolean
}

export interface NeFlickerBreakdown {
	semanticPct: number
	formatChurnPct: number
	formattedPct: number
}

export interface ModelScorecard {
	track: EvalMode
	overallScore5: number | null
	dimensions: AsrDimensionScore[]
	unexpectedBehaviors: UnexpectedBehaviorItem[]
	totalAffectedPct: number
	evaluatedRunCount: number
	mfaDisclosure: string | null
	neBreakdown: NeFlickerBreakdown | null
}

export interface StreamingDegradationGap {
	normMerDeltaPct: number
	score5Delta: number | null
	matchedDatasetIds: string[]
}

export interface DualTrackModelScorecard {
	primaryTrack: EvalMode
	primary: ModelScorecard
	batch: ModelScorecard | null
	streaming: ModelScorecard | null
	streamingGap: StreamingDegradationGap | null
}

export interface ScorecardRadarPoint {
	id: AsrScoreDimensionId
	dimension: string
	shortLabel: string
	weight: number
	formulaSummary: string
	primary: number
	primaryRaw: string
	compare?: number
	compareRaw?: string
	fullMark: number
}

export const ASR_BATCH_SCORE_DIMENSIONS: readonly AsrScoreDimensionSpec[] = [
	{
		id: 'accuracy',
		label: 'Unified Accuracy',
		shortLabel: 'Accuracy',
		weight: 0.24,
		formulaSummary: '5 * (1 - Unified MER * 2.5); 40% Rule MER + 60% Sem-MER (fallback: Rule MER)',
	},
	{
		id: 'format_itn',
		label: 'Format & ITN',
		shortLabel: 'Format & ITN',
		weight: 0.14,
		formulaSummary: '5 * (1 - Fmt MER * 2.0); measures casing, punctuation & ITN fidelity',
	},
	{
		id: 'completeness',
		label: 'Completeness',
		shortLabel: 'Completeness',
		weight: 0.12,
		formulaSummary: '5 * (1 - (Del Rate * 3.0 + Premature Cutoff * 2.5))',
	},
	{
		id: 'tail_integrity',
		label: 'Tail Integrity',
		shortLabel: 'Tail',
		weight: 0.1,
		formulaSummary: '5 * Tail-3 Exact Match Rate (fallback: 5 * (1 - Cutoff * 2.5))',
	},
	{
		id: 'entity',
		label: 'Entity Recall',
		shortLabel: 'Entity',
		weight: 0.12,
		formulaSummary: '5 * (1 - Entity FNR * 1.5); named-entity & hotword preservation',
	},
	{
		id: 'hallucination',
		label: 'Anti-Hallucination',
		shortLabel: 'Hallucination',
		weight: 0.1,
		formulaSummary: '5 * (1 - (False Emission * 2.0 + Looping * 3.0 + excess Ins Rate * 3.0))',
	},
	{
		id: 'stability',
		label: 'System Stability',
		shortLabel: 'Stability',
		weight: 0.1,
		formulaSummary: '5 * (1 - (Failure Rate * 4.0 + Empty Rate * 2.5))',
	},
	{
		id: 'speed',
		label: 'Throughput (RTFx)',
		shortLabel: 'Speed',
		weight: 0.08,
		formulaSummary: 'Batch throughput: log-scaled RTFx (25x -> 5.0)',
	},
]

export const ASR_STREAMING_SCORE_DIMENSIONS: readonly AsrScoreDimensionSpec[] = [
	{
		id: 'accuracy',
		label: 'Unified Accuracy',
		shortLabel: 'Accuracy',
		weight: 0.21,
		formulaSummary: '5 * (1 - Unified MER * 2.5); 40% Rule MER + 60% Sem-MER (fallback: Rule MER)',
	},
	{
		id: 'format_itn',
		label: 'Format & ITN',
		shortLabel: 'Format & ITN',
		weight: 0.1,
		formulaSummary: '5 * (1 - Fmt MER * 2.0); casing, punctuation & ITN fidelity',
	},
	{
		id: 'completeness',
		label: 'Completeness',
		shortLabel: 'Completeness',
		weight: 0.1,
		formulaSummary: '5 * (1 - (Del Rate * 3.0 + Premature Cutoff * 2.5))',
	},
	{
		id: 'tail_integrity',
		label: 'Tail & Cutoff',
		shortLabel: 'Tail',
		weight: 0.1,
		formulaSummary: '5 * Tail-3 Exact Match Rate (fallback: 5 * (1 - Premature Cutoff * 2.5))',
	},
	{
		id: 'entity',
		label: 'Entity Recall',
		shortLabel: 'Entity',
		weight: 0.1,
		formulaSummary: '5 * (1 - Entity FNR * 1.5); named-entity preservation in live stream',
	},
	{
		id: 'hallucination',
		label: 'Anti-Hallucination',
		shortLabel: 'Hallucination',
		weight: 0.08,
		formulaSummary: '5 * (1 - (False Emission * 2.0 + Looping * 3.0 + excess Ins Rate * 3.0))',
	},
	{
		id: 'stability',
		label: 'Stream Stability',
		shortLabel: 'Stability',
		weight: 0.11,
		formulaSummary:
			'Blends API/empty reliability (55%) + Low Semantic Flicker NE (45%; 0% -> 5.0, >=50% -> 0)',
	},
	{
		id: 'speed',
		label: 'Real-Time Latency',
		shortLabel: 'Latency',
		weight: 0.2,
		formulaSummary:
			'Streaming UX latency: TTFT P50 (25%) + MFA Stable P90 (45%) + Endpoint EoT P95/P50 (30%)',
	},
]

export const ASR_SCORE_DIMENSIONS: readonly AsrScoreDimensionSpec[] = ASR_BATCH_SCORE_DIMENSIONS

const BATCH_DIM_KEYS: Record<
	AsrScoreDimensionId,
	{ label: MessageKey; shortLabel: MessageKey; formula: MessageKey }
> = {
	accuracy: {
		label: 'models.scorecard.dim.accuracy.label',
		shortLabel: 'models.scorecard.dim.accuracy.shortLabel',
		formula: 'models.scorecard.dim.accuracy.formula',
	},
	format_itn: {
		label: 'models.scorecard.dim.format_itn.label',
		shortLabel: 'models.scorecard.dim.format_itn.shortLabel',
		formula: 'models.scorecard.dim.format_itn.formulaBatch',
	},
	completeness: {
		label: 'models.scorecard.dim.completeness.label',
		shortLabel: 'models.scorecard.dim.completeness.shortLabel',
		formula: 'models.scorecard.dim.completeness.formula',
	},
	tail_integrity: {
		label: 'models.scorecard.dim.tail_integrity.labelBatch',
		shortLabel: 'models.scorecard.dim.tail_integrity.shortLabel',
		formula: 'models.scorecard.dim.tail_integrity.formulaBatch',
	},
	entity: {
		label: 'models.scorecard.dim.entity.label',
		shortLabel: 'models.scorecard.dim.entity.shortLabel',
		formula: 'models.scorecard.dim.entity.formulaBatch',
	},
	hallucination: {
		label: 'models.scorecard.dim.hallucination.label',
		shortLabel: 'models.scorecard.dim.hallucination.shortLabel',
		formula: 'models.scorecard.dim.hallucination.formula',
	},
	stability: {
		label: 'models.scorecard.dim.stability.labelBatch',
		shortLabel: 'models.scorecard.dim.stability.shortLabel',
		formula: 'models.scorecard.dim.stability.formulaBatch',
	},
	speed: {
		label: 'models.scorecard.dim.speed.labelBatch',
		shortLabel: 'models.scorecard.dim.speed.shortLabelBatch',
		formula: 'models.scorecard.dim.speed.formulaBatch',
	},
}

const STREAMING_DIM_KEYS: Record<
	AsrScoreDimensionId,
	{ label: MessageKey; shortLabel: MessageKey; formula: MessageKey }
> = {
	accuracy: BATCH_DIM_KEYS.accuracy,
	format_itn: {
		...BATCH_DIM_KEYS.format_itn,
		formula: 'models.scorecard.dim.format_itn.formulaStreaming',
	},
	completeness: BATCH_DIM_KEYS.completeness,
	tail_integrity: {
		label: 'models.scorecard.dim.tail_integrity.labelStreaming',
		shortLabel: 'models.scorecard.dim.tail_integrity.shortLabel',
		formula: 'models.scorecard.dim.tail_integrity.formulaStreaming',
	},
	entity: {
		...BATCH_DIM_KEYS.entity,
		formula: 'models.scorecard.dim.entity.formulaStreaming',
	},
	hallucination: BATCH_DIM_KEYS.hallucination,
	stability: {
		label: 'models.scorecard.dim.stability.labelStreaming',
		shortLabel: 'models.scorecard.dim.stability.shortLabel',
		formula: 'models.scorecard.dim.stability.formulaStreaming',
	},
	speed: {
		label: 'models.scorecard.dim.speed.labelStreaming',
		shortLabel: 'models.scorecard.dim.speed.shortLabelStreaming',
		formula: 'models.scorecard.dim.speed.formulaStreaming',
	},
}

export function getScoreDimensionsForMode(
	mode: EvalMode,
	locale: Locale = 'en',
): readonly AsrScoreDimensionSpec[] {
	const base = mode === 'streaming' ? ASR_STREAMING_SCORE_DIMENSIONS : ASR_BATCH_SCORE_DIMENSIONS
	const keysMap = mode === 'streaming' ? STREAMING_DIM_KEYS : BATCH_DIM_KEYS
	return base.map((dim) => {
		const keys = keysMap[dim.id]
		return {
			...dim,
			label: translate(locale, keys.label),
			shortLabel: translate(locale, keys.shortLabel),
			formulaSummary: translate(locale, keys.formula),
		}
	})
}

function clamp05(value: number): number {
	return Number(Math.max(0, Math.min(5, value)).toFixed(2))
}

function pctLabel(rate: number | null | undefined, digits = 1): string {
	if (rate === null || rate === undefined || !Number.isFinite(rate)) return 'N/A'
	return `${(rate * 100).toFixed(digits)}%`
}

function meanDefined(values: ReadonlyArray<number | null | undefined>): number | null {
	const valid = values.filter(
		(v): v is number => v !== null && v !== undefined && Number.isFinite(v),
	)
	if (valid.length === 0) return null
	return valid.reduce((a, b) => a + b, 0) / valid.length
}

function computeNeBreakdown(agg: SliceAggregateRecord | null): NeFlickerBreakdown | null {
	if (!agg) return null
	const sem = agg.neNormalizedMean
	const fmt = agg.neFormattedMean
	if (sem === null || sem === undefined || !Number.isFinite(sem)) return null
	const fmtVal = fmt !== null && fmt !== undefined && Number.isFinite(fmt) ? fmt : sem
	const semanticPct = Number((Math.max(0, sem) * 100).toFixed(2))
	const formattedPct = Number((Math.max(0, fmtVal) * 100).toFixed(2))
	const formatChurnPct = Number(Math.max(0, formattedPct - semanticPct).toFixed(2))
	return { semanticPct, formatChurnPct, formattedPct }
}

function scoreSpeedDimension(
	agg: SliceAggregateRecord,
	mode: EvalMode,
	locale: Locale,
): { score5: number | null; rawLabel: string; mfaDisclosure: string | null } {
	const isStreaming =
		mode === 'streaming' ||
		(agg.ttftP50Ms !== null && agg.ttftP50Ms !== undefined) ||
		(agg.stableLatencyP90Ms !== null && agg.stableLatencyP90Ms !== undefined) ||
		(agg.endpointP95Ms !== null && agg.endpointP95Ms !== undefined)

	if (isStreaming) {
		const weightedParts: Array<{ score: number; weight: number }> = []
		const labels: string[] = []
		if (agg.ttftP50Ms !== null && agg.ttftP50Ms !== undefined && Number.isFinite(agg.ttftP50Ms)) {
			weightedParts.push({
				score: clamp05(5 - Math.max(0, agg.ttftP50Ms - 200) / 360),
				weight: 0.25,
			})
			labels.push(`TTFT ${Math.round(agg.ttftP50Ms)}ms`)
		}
		const hasStableP90 =
			agg.stableLatencyP90Ms !== null &&
			agg.stableLatencyP90Ms !== undefined &&
			Number.isFinite(agg.stableLatencyP90Ms)
		if (hasStableP90 && agg.stableLatencyP90Ms !== null) {
			weightedParts.push({
				score: clamp05(5 - Math.max(0, agg.stableLatencyP90Ms - 400) / 500),
				weight: 0.45,
			})
			labels.push(`P90 ${Math.round(agg.stableLatencyP90Ms)}ms`)
		}
		const endpointMs =
			agg.endpointP95Ms !== null &&
			agg.endpointP95Ms !== undefined &&
			Number.isFinite(agg.endpointP95Ms)
				? agg.endpointP95Ms
				: agg.endpointP50Ms !== null &&
					  agg.endpointP50Ms !== undefined &&
					  Number.isFinite(agg.endpointP50Ms)
					? agg.endpointP50Ms
					: null
		if (endpointMs !== null) {
			weightedParts.push({
				score: clamp05(5 - Math.max(0, endpointMs - 450) / 400),
				weight: 0.3,
			})
			labels.push(`EoT ${Math.round(endpointMs)}ms`)
		}
		const mfaDisclosure =
			mode === 'streaming' && !hasStableP90
				? translate(locale, 'models.scorecard.mfaDisclosure')
				: null
		if (weightedParts.length > 0) {
			const wSum = weightedParts.reduce((s, p) => s + p.weight, 0)
			const score = weightedParts.reduce((s, p) => s + p.score * p.weight, 0) / wSum
			if (mfaDisclosure) labels.push(translate(locale, 'models.scorecard.raw.stableNaNoMfa'))
			return { score5: clamp05(score), rawLabel: labels.join(' · '), mfaDisclosure }
		}
		return { score5: null, rawLabel: mfaDisclosure ?? 'N/A', mfaDisclosure }
	}

	if (agg.rtfxThroughput !== null && agg.rtfxThroughput !== undefined && agg.rtfxThroughput > 0) {
		const score5 = clamp05(5 * Math.min(1, Math.log10(1 + agg.rtfxThroughput) / Math.log10(26)))
		return { score5, rawLabel: `${agg.rtfxThroughput.toFixed(1)}x RTFx`, mfaDisclosure: null }
	}

	return { score5: null, rawLabel: 'N/A', mfaDisclosure: null }
}

function scoreStabilityDimension(
	agg: SliceAggregateRecord,
	mode: EvalMode,
	locale: Locale,
): { score5: number; rawLabel: string } {
	const reliabilityScore = clamp05(5 * (1 - (agg.failureRate * 4.0 + agg.emptyRate * 2.5)))
	if (
		mode === 'streaming' &&
		agg.neNormalizedMean !== null &&
		agg.neNormalizedMean !== undefined &&
		Number.isFinite(agg.neNormalizedMean)
	) {
		const flickerScore = clamp05(5 * (1 - agg.neNormalizedMean * 2.0))
		const blended = clamp05(reliabilityScore * 0.55 + flickerScore * 0.45)
		return {
			score5: blended,
			rawLabel: translate(locale, 'models.scorecard.raw.stabilityStreaming', {
				fail: pctLabel(agg.failureRate),
				ne: pctLabel(agg.neNormalizedMean, 1),
			}),
		}
	}
	return {
		score5: reliabilityScore,
		rawLabel: translate(locale, 'models.scorecard.raw.stabilityBatch', {
			fail: pctLabel(agg.failureRate),
			empty: pctLabel(agg.emptyRate),
		}),
	}
}

function scoreFromAggregate(
	agg: SliceAggregateRecord | null,
	mode: EvalMode,
	evaluatedRunCount: number,
	locale: Locale,
): ModelScorecard {
	const dimSpecs = getScoreDimensionsForMode(mode, locale)
	if (!agg) {
		return {
			track: mode,
			overallScore5: null,
			dimensions: dimSpecs.map((spec) => ({
				...spec,
				score5: null,
				rawLabel: 'N/A',
			})),
			unexpectedBehaviors: buildUnexpectedBehaviors(null, locale),
			totalAffectedPct: 0,
			evaluatedRunCount,
			mfaDisclosure: null,
			neBreakdown: null,
		}
	}

	const speed = scoreSpeedDimension(agg, mode, locale)
	const stability = scoreStabilityDimension(agg, mode, locale)
	const semMer = agg.extMetrics?.semMer ?? null
	const unifiedMer = computeUnifiedMer(agg.normMer, semMer)

	const computed: Record<AsrScoreDimensionId, { score5: number | null; rawLabel: string }> = {
		accuracy:
			unifiedMer !== null
				? {
						score5: clamp05(5 * (1 - unifiedMer * 2.5)),
						rawLabel:
							semMer !== null
								? `Uni ${pctLabel(unifiedMer, 2)} (Rule ${pctLabel(agg.normMer, 1)} · Sem ${pctLabel(semMer, 1)})`
								: translate(locale, 'models.scorecard.raw.accuracyRuleOnly', {
										rule: pctLabel(agg.normMer, 2),
									}),
					}
				: { score5: null, rawLabel: 'N/A' },
		format_itn:
			agg.fmtMer !== null
				? {
						score5: clamp05(5 * (1 - agg.fmtMer * 2.0)),
						rawLabel: `Fmt ${pctLabel(agg.fmtMer, 2)}`,
					}
				: { score5: null, rawLabel: 'N/A' },
		completeness:
			agg.delRate !== null || agg.prematureCutoffRate !== null
				? {
						score5: clamp05(
							5 * (1 - ((agg.delRate ?? 0) * 3.0 + (agg.prematureCutoffRate ?? 0) * 2.5)),
						),
						rawLabel: `Del ${pctLabel(agg.delRate ?? 0)}`,
					}
				: { score5: null, rawLabel: 'N/A' },
		tail_integrity:
			agg.tail3ExactMatchRate !== null
				? {
						score5: clamp05(5 * agg.tail3ExactMatchRate),
						rawLabel: `Tail-3 ${pctLabel(agg.tail3ExactMatchRate)}`,
					}
				: agg.prematureCutoffRate !== null
					? {
							score5: clamp05(5 * (1 - agg.prematureCutoffRate * 2.5)),
							rawLabel: translate(locale, 'models.scorecard.raw.cutoff', {
								rate: pctLabel(agg.prematureCutoffRate),
							}),
						}
					: { score5: null, rawLabel: 'N/A' },
		entity:
			agg.entityFnr !== null
				? {
						score5: clamp05(5 * (1 - agg.entityFnr * 1.5)),
						rawLabel: `FNR ${pctLabel(agg.entityFnr)}`,
					}
				: { score5: null, rawLabel: 'N/A' },
		hallucination: {
			score5: clamp05(
				5 *
					(1 -
						((agg.falseEmissionRate ?? 0) * 2.0 +
							(agg.loopingRate ?? 0) * 3.0 +
							Math.max(0, (agg.insRate ?? 0) - 0.01) * 3.0)),
			),
			rawLabel: `Ins ${pctLabel(agg.insRate ?? 0)}`,
		},
		stability,
		speed: { score5: speed.score5, rawLabel: speed.rawLabel },
	}

	const dimensions: AsrDimensionScore[] = dimSpecs.map((spec) => ({
		...spec,
		score5: computed[spec.id].score5,
		rawLabel: computed[spec.id].rawLabel,
	}))

	let weightSum = 0
	let weightedScoreSum = 0
	for (const dim of dimensions) {
		if (dim.score5 !== null) {
			weightSum += dim.weight
			weightedScoreSum += dim.score5 * dim.weight
		}
	}

	const overallScore5 = weightSum > 0 ? Number((weightedScoreSum / weightSum).toFixed(2)) : null

	const unexpectedBehaviors = buildUnexpectedBehaviors(agg, locale)
	const totalAffectedPct = Number(
		Math.min(
			100,
			unexpectedBehaviors.reduce((acc, item) => acc + (item.measured ? item.ratePct : 0), 0),
		).toFixed(1),
	)

	return {
		track: mode,
		overallScore5,
		dimensions,
		unexpectedBehaviors,
		totalAffectedPct,
		evaluatedRunCount,
		mfaDisclosure: speed.mfaDisclosure,
		neBreakdown: mode === 'streaming' ? computeNeBreakdown(agg) : null,
	}
}

function buildUnexpectedBehaviors(
	agg: SliceAggregateRecord | null,
	locale: Locale,
): UnexpectedBehaviorItem[] {
	const toPct = (rate: number | null | undefined) =>
		rate !== null && rate !== undefined && Number.isFinite(rate)
			? Number((Math.max(0, rate) * 100).toFixed(1))
			: 0

	return [
		{
			id: 'empty_output',
			label: translate(locale, 'models.scorecard.behavior.empty_output.label'),
			description: translate(locale, 'models.scorecard.behavior.empty_output.desc'),
			ratePct: toPct(agg?.emptyRate),
			measured: agg !== null,
		},
		{
			id: 'api_failure',
			label: translate(locale, 'models.scorecard.behavior.api_failure.label'),
			description: translate(locale, 'models.scorecard.behavior.api_failure.desc'),
			ratePct: toPct(agg?.failureRate),
			measured: agg !== null,
		},
		{
			id: 'silence_hallucination',
			label: translate(locale, 'models.scorecard.behavior.silence_hallucination.label'),
			description: translate(locale, 'models.scorecard.behavior.silence_hallucination.desc'),
			ratePct: toPct(agg?.falseEmissionRate),
			measured: agg?.falseEmissionRate !== null && agg?.falseEmissionRate !== undefined,
		},
		{
			id: 'looping',
			label: translate(locale, 'models.scorecard.behavior.looping.label'),
			description: translate(locale, 'models.scorecard.behavior.looping.desc'),
			ratePct: toPct(agg?.loopingRate),
			measured: agg?.loopingRate !== null && agg?.loopingRate !== undefined,
		},
		{
			id: 'premature_cutoff',
			label: translate(locale, 'models.scorecard.behavior.premature_cutoff.label'),
			description: translate(locale, 'models.scorecard.behavior.premature_cutoff.desc'),
			ratePct: toPct(agg?.prematureCutoffRate),
			measured: agg?.prematureCutoffRate !== null && agg?.prematureCutoffRate !== undefined,
		},
		{
			id: 'critical_semantic',
			label: translate(locale, 'models.scorecard.behavior.critical_semantic.label'),
			description: translate(locale, 'models.scorecard.behavior.critical_semantic.desc'),
			ratePct: toPct(agg?.extMetrics?.criticalErrorRate),
			measured:
				agg?.extMetrics?.criticalErrorRate !== null &&
				agg?.extMetrics?.criticalErrorRate !== undefined,
		},
	]
}

function aggregateOveralls(overalls: readonly SliceAggregateRecord[]): SliceAggregateRecord {
	const normMer = meanDefined(overalls.map((o) => o.normMer))
	const semMer = meanDefined(overalls.map((o) => o.extMetrics?.semMer))
	const unifiedMer = semMer !== null ? computeUnifiedMer(normMer, semMer) : null
	const criticalErrorRate = meanDefined(overalls.map((o) => o.extMetrics?.criticalErrorRate))
	const semanticWaivedRate = meanDefined(overalls.map((o) => o.extMetrics?.semanticWaivedRate))
	const tradSimpTotal = overalls.reduce((sum, o) => sum + (o.extMetrics?.tradSimpDiffCount ?? 0), 0)
	const extMetrics: SliceExtMetrics = {
		...(tradSimpTotal > 0 ? { tradSimpDiffCount: tradSimpTotal } : {}),
		...(semMer !== null
			? { semMer, unifiedMer, unifiedAccuracyPct: computeUnifiedAccuracyPct(unifiedMer) }
			: {}),
		...(criticalErrorRate !== null ? { criticalErrorRate } : {}),
		...(semanticWaivedRate !== null ? { semanticWaivedRate } : {}),
	}
	const hasExt = Object.keys(extMetrics).length > 0

	return {
		runId: 'aggregate',
		sliceKey: 'ALL',
		sampleCount: overalls.reduce((sum, o) => sum + o.sampleCount, 0),
		speechSampleCount: overalls.reduce((sum, o) => sum + o.speechSampleCount, 0),
		failureRate: meanDefined(overalls.map((o) => o.failureRate)) ?? 0,
		emptyRate: meanDefined(overalls.map((o) => o.emptyRate)) ?? 0,
		normMer,
		fmtMer: meanDefined(overalls.map((o) => o.fmtMer)),
		subRate: meanDefined(overalls.map((o) => o.subRate)),
		delRate: meanDefined(overalls.map((o) => o.delRate)),
		insRate: meanDefined(overalls.map((o) => o.insRate)),
		entityFnr: meanDefined(overalls.map((o) => o.entityFnr)),
		tail3ExactMatchRate: meanDefined(overalls.map((o) => o.tail3ExactMatchRate)),
		falseEmissionRate: meanDefined(overalls.map((o) => o.falseEmissionRate)),
		loopingRate: meanDefined(overalls.map((o) => o.loopingRate)),
		rtfxThroughput: meanDefined(overalls.map((o) => o.rtfxThroughput)),
		rtfxSampleP50: meanDefined(overalls.map((o) => o.rtfxSampleP50)),
		rtfxSampleP95: meanDefined(overalls.map((o) => o.rtfxSampleP95)),
		rtfxEngine: meanDefined(overalls.map((o) => o.rtfxEngine)),
		ttftP50Ms: meanDefined(overalls.map((o) => o.ttftP50Ms)),
		ttftP90Ms: meanDefined(overalls.map((o) => o.ttftP90Ms)),
		ttftP95Ms: meanDefined(overalls.map((o) => o.ttftP95Ms)),
		ttftP99Ms: meanDefined(overalls.map((o) => o.ttftP99Ms)),
		wfcP50Ms: meanDefined(overalls.map((o) => o.wfcP50Ms)),
		wfcP90Ms: meanDefined(overalls.map((o) => o.wfcP90Ms)),
		wfcP95Ms: meanDefined(overalls.map((o) => o.wfcP95Ms)),
		stableLatencyP50Ms: meanDefined(overalls.map((o) => o.stableLatencyP50Ms)),
		stableLatencyP90Ms: meanDefined(overalls.map((o) => o.stableLatencyP90Ms)),
		stableLatencyP95Ms: meanDefined(overalls.map((o) => o.stableLatencyP95Ms)),
		stableLatencyP99Ms: meanDefined(overalls.map((o) => o.stableLatencyP99Ms)),
		endpointP50Ms: meanDefined(overalls.map((o) => o.endpointP50Ms)),
		endpointP95Ms: meanDefined(overalls.map((o) => o.endpointP95Ms)),
		prematureCutoffRate: meanDefined(overalls.map((o) => o.prematureCutoffRate)),
		neFormattedMean: meanDefined(overalls.map((o) => o.neFormattedMean)),
		neNormalizedMean: meanDefined(overalls.map((o) => o.neNormalizedMean)),
		...(hasExt ? { extMetrics } : {}),
	}
}

export function computeRunScorecard(item: RunSummaryItem, locale: Locale = 'en'): ModelScorecard {
	return scoreFromAggregate(item.overall, item.run.mode, item.overall ? 1 : 0, locale)
}

export function computeModelScorecard(
	runs: readonly RunSummaryItem[],
	modeFilter?: EvalMode,
	locale: Locale = 'en',
): ModelScorecard {
	const scoped = modeFilter ? runs.filter((r) => r.run.mode === modeFilter) : runs
	const scoredRuns = scoped.filter(
		(r): r is RunSummaryItem & { overall: SliceAggregateRecord } => r.overall !== null,
	)
	const fallbackMode: EvalMode = modeFilter ?? 'batch'
	if (scoredRuns.length === 0) {
		return scoreFromAggregate(null, fallbackMode, 0, locale)
	}
	if (scoredRuns.length === 1 && scoredRuns[0]) {
		return computeRunScorecard(scoredRuns[0], locale)
	}

	const aggregated = aggregateOveralls(scoredRuns.map((r) => r.overall))
	const primaryMode: EvalMode =
		modeFilter ?? (scoredRuns.some((r) => r.run.mode === 'streaming') ? 'streaming' : 'batch')

	return scoreFromAggregate(aggregated, primaryMode, scoredRuns.length, locale)
}

export function computeDualTrackModelScorecard(
	runs: readonly RunSummaryItem[],
	locale: Locale = 'en',
): DualTrackModelScorecard {
	const batchRuns = runs.filter((r) => r.run.mode === 'batch' && r.overall !== null)
	const streamingRuns = runs.filter((r) => r.run.mode === 'streaming' && r.overall !== null)

	const batch = batchRuns.length > 0 ? computeModelScorecard(batchRuns, 'batch', locale) : null
	const streaming =
		streamingRuns.length > 0 ? computeModelScorecard(streamingRuns, 'streaming', locale) : null

	const primaryTrack: EvalMode =
		batch && streaming
			? batchRuns.length >= streamingRuns.length
				? 'batch'
				: 'streaming'
			: streaming
				? 'streaming'
				: 'batch'
	const primary =
		(primaryTrack === 'streaming' ? streaming : batch) ??
		scoreFromAggregate(null, primaryTrack, 0, locale)

	let streamingGap: StreamingDegradationGap | null = null
	if (batch && streaming) {
		const batchByDs = new Map<string, number[]>()
		for (const r of batchRuns) {
			const mer = resolvePrimarySliceMer(r.overall)
			if (mer === null) continue
			const arr = batchByDs.get(r.run.datasetId) ?? []
			arr.push(mer)
			batchByDs.set(r.run.datasetId, arr)
		}
		const streamByDs = new Map<string, number[]>()
		for (const r of streamingRuns) {
			const mer = resolvePrimarySliceMer(r.overall)
			if (mer === null) continue
			const arr = streamByDs.get(r.run.datasetId) ?? []
			arr.push(mer)
			streamByDs.set(r.run.datasetId, arr)
		}
		const matchedDatasetIds = [...batchByDs.keys()].filter((ds) => streamByDs.has(ds)).sort()
		let normMerDeltaPct: number | null = null
		if (matchedDatasetIds.length > 0) {
			const deltas: number[] = []
			for (const ds of matchedDatasetIds) {
				const bMean = meanDefined(batchByDs.get(ds) ?? [])
				const sMean = meanDefined(streamByDs.get(ds) ?? [])
				if (bMean !== null && sMean !== null) deltas.push((sMean - bMean) * 100)
			}
			normMerDeltaPct = meanDefined(deltas)
		} else {
			const bMean = meanDefined(batchRuns.map((r) => resolvePrimarySliceMer(r.overall)))
			const sMean = meanDefined(streamingRuns.map((r) => resolvePrimarySliceMer(r.overall)))
			if (bMean !== null && sMean !== null) normMerDeltaPct = (sMean - bMean) * 100
		}

		if (normMerDeltaPct !== null) {
			const score5Delta =
				batch.overallScore5 !== null && streaming.overallScore5 !== null
					? Number((streaming.overallScore5 - batch.overallScore5).toFixed(2))
					: null
			streamingGap = {
				normMerDeltaPct: Number(normMerDeltaPct.toFixed(2)),
				score5Delta,
				matchedDatasetIds,
			}
		}
	}

	return { primaryTrack, primary, batch, streaming, streamingGap }
}

export function buildScorecardRadarData(
	primary: ModelScorecard,
	compare?: ModelScorecard | null,
): ScorecardRadarPoint[] {
	const points: ScorecardRadarPoint[] = []
	for (const dim of primary.dimensions) {
		const compDim = compare?.dimensions.find((d) => d.id === dim.id)
		if (dim.score5 === null && (!compDim || compDim.score5 === null)) {
			continue
		}
		points.push({
			id: dim.id,
			dimension: dim.label,
			shortLabel: dim.shortLabel,
			weight: dim.weight,
			formulaSummary: dim.formulaSummary,
			primary: dim.score5 ?? 0,
			primaryRaw: dim.rawLabel,
			...(compDim && compDim.score5 !== null
				? { compare: compDim.score5, compareRaw: compDim.rawLabel }
				: {}),
			fullMark: 5,
		})
	}
	return points
}
