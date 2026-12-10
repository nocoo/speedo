import type { EvalMode, RunSummaryItem, SliceAggregateRecord } from '@speedo/shared'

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
	id: 'empty_output' | 'api_failure' | 'silence_hallucination' | 'looping' | 'premature_cutoff'
	label: string
	description: string
	ratePct: number
	measured: boolean
}

export interface ModelScorecard {
	overallScore5: number | null
	dimensions: AsrDimensionScore[]
	unexpectedBehaviors: UnexpectedBehaviorItem[]
	totalAffectedPct: number
	evaluatedRunCount: number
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

export const ASR_SCORE_DIMENSIONS: readonly AsrScoreDimensionSpec[] = [
	{
		id: 'accuracy',
		label: 'Word Accuracy',
		shortLabel: 'Accuracy',
		weight: 0.24,
		formulaSummary: '5 * (1 - Norm MER * 2.5); 0% -> 5.0, 20% -> 2.5, >=40% -> 0',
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
		label: 'Speed & Latency',
		shortLabel: 'Speed',
		weight: 0.08,
		formulaSummary: 'Batch: log-scaled RTFx (25x -> 5.0); Streaming: TTFT P50 + Stable P90',
	},
]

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

function scoreSpeedDimension(
	agg: SliceAggregateRecord,
	mode: EvalMode,
): { score5: number | null; rawLabel: string } {
	const isStreaming =
		mode === 'streaming' ||
		(agg.ttftP50Ms !== null && agg.ttftP50Ms !== undefined) ||
		(agg.stableLatencyP90Ms !== null && agg.stableLatencyP90Ms !== undefined)

	if (isStreaming) {
		const parts: number[] = []
		const labels: string[] = []
		if (agg.ttftP50Ms !== null && agg.ttftP50Ms !== undefined && Number.isFinite(agg.ttftP50Ms)) {
			parts.push(clamp05(5 - Math.max(0, agg.ttftP50Ms - 200) / 360))
			labels.push(`TTFT ${Math.round(agg.ttftP50Ms)}ms`)
		}
		if (
			agg.stableLatencyP90Ms !== null &&
			agg.stableLatencyP90Ms !== undefined &&
			Number.isFinite(agg.stableLatencyP90Ms)
		) {
			parts.push(clamp05(5 - Math.max(0, agg.stableLatencyP90Ms - 400) / 500))
			labels.push(`P90 ${Math.round(agg.stableLatencyP90Ms)}ms`)
		}
		if (parts.length > 0) {
			const avg = parts.reduce((a, b) => a + b, 0) / parts.length
			return { score5: clamp05(avg), rawLabel: labels.join(' · ') }
		}
	}

	if (agg.rtfxThroughput !== null && agg.rtfxThroughput !== undefined && agg.rtfxThroughput > 0) {
		const score5 = clamp05(5 * Math.min(1, Math.log10(1 + agg.rtfxThroughput) / Math.log10(26)))
		return { score5, rawLabel: `${agg.rtfxThroughput.toFixed(1)}x RTFx` }
	}

	return { score5: null, rawLabel: 'N/A' }
}

function scoreFromAggregate(
	agg: SliceAggregateRecord | null,
	mode: EvalMode,
	evaluatedRunCount: number,
): ModelScorecard {
	if (!agg) {
		return {
			overallScore5: null,
			dimensions: ASR_SCORE_DIMENSIONS.map((spec) => ({
				...spec,
				score5: null,
				rawLabel: 'N/A',
			})),
			unexpectedBehaviors: buildUnexpectedBehaviors(null),
			totalAffectedPct: 0,
			evaluatedRunCount,
		}
	}

	const speed = scoreSpeedDimension(agg, mode)

	const computed: Record<AsrScoreDimensionId, { score5: number | null; rawLabel: string }> = {
		accuracy:
			agg.normMer !== null
				? {
						score5: clamp05(5 * (1 - agg.normMer * 2.5)),
						rawLabel: `Norm ${pctLabel(agg.normMer, 2)}`,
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
							rawLabel: `Cutoff ${pctLabel(agg.prematureCutoffRate)}`,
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
		stability: {
			score5: clamp05(5 * (1 - (agg.failureRate * 4.0 + agg.emptyRate * 2.5))),
			rawLabel: `Fail ${pctLabel(agg.failureRate)} · Empty ${pctLabel(agg.emptyRate)}`,
		},
		speed,
	}

	const dimensions: AsrDimensionScore[] = ASR_SCORE_DIMENSIONS.map((spec) => ({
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

	const unexpectedBehaviors = buildUnexpectedBehaviors(agg)
	const totalAffectedPct = Number(
		Math.min(
			100,
			unexpectedBehaviors.reduce((acc, item) => acc + (item.measured ? item.ratePct : 0), 0),
		).toFixed(1),
	)

	return {
		overallScore5,
		dimensions,
		unexpectedBehaviors,
		totalAffectedPct,
		evaluatedRunCount,
	}
}

function buildUnexpectedBehaviors(agg: SliceAggregateRecord | null): UnexpectedBehaviorItem[] {
	const toPct = (rate: number | null | undefined) =>
		rate !== null && rate !== undefined && Number.isFinite(rate)
			? Number((Math.max(0, rate) * 100).toFixed(1))
			: 0

	return [
		{
			id: 'empty_output',
			label: 'No Meaningful Output',
			description: 'Empty transcript emitted on valid speech cases.',
			ratePct: toPct(agg?.emptyRate),
			measured: agg !== null,
		},
		{
			id: 'api_failure',
			label: 'API / Timeout Failure',
			description: 'Provider returned error, transport failure, or exceeded timeout.',
			ratePct: toPct(agg?.failureRate),
			measured: agg !== null,
		},
		{
			id: 'silence_hallucination',
			label: 'Silence Hallucination',
			description: 'Non-speech or ambient noise fixtures triggered fabricated words.',
			ratePct: toPct(agg?.falseEmissionRate),
			measured: agg?.falseEmissionRate !== null && agg?.falseEmissionRate !== undefined,
		},
		{
			id: 'looping',
			label: 'Repetitive Looping',
			description: 'Repeated 5-gram token loops detected in transcript output.',
			ratePct: toPct(agg?.loopingRate),
			measured: agg?.loopingRate !== null && agg?.loopingRate !== undefined,
		},
		{
			id: 'premature_cutoff',
			label: 'Premature Cutoff',
			description: 'Streaming finalization truncated tail audio before speech offset.',
			ratePct: toPct(agg?.prematureCutoffRate),
			measured: agg?.prematureCutoffRate !== null && agg?.prematureCutoffRate !== undefined,
		},
	]
}

export function computeRunScorecard(item: RunSummaryItem): ModelScorecard {
	return scoreFromAggregate(item.overall, item.run.mode, item.overall ? 1 : 0)
}

export function computeModelScorecard(runs: readonly RunSummaryItem[]): ModelScorecard {
	const scoredRuns = runs.filter(
		(r): r is RunSummaryItem & { overall: SliceAggregateRecord } => r.overall !== null,
	)
	if (scoredRuns.length === 0) {
		return scoreFromAggregate(null, 'batch', 0)
	}
	if (scoredRuns.length === 1 && scoredRuns[0]) {
		return computeRunScorecard(scoredRuns[0])
	}

	const overalls = scoredRuns.map((r) => r.overall)
	const aggregated: SliceAggregateRecord = {
		runId: 'aggregate',
		sliceKey: 'ALL',
		sampleCount: overalls.reduce((sum, o) => sum + o.sampleCount, 0),
		speechSampleCount: overalls.reduce((sum, o) => sum + o.speechSampleCount, 0),
		failureRate: meanDefined(overalls.map((o) => o.failureRate)) ?? 0,
		emptyRate: meanDefined(overalls.map((o) => o.emptyRate)) ?? 0,
		normMer: meanDefined(overalls.map((o) => o.normMer)),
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
	}

	const primaryMode: EvalMode = scoredRuns.some((r) => r.run.mode === 'streaming')
		? 'streaming'
		: 'batch'

	return scoreFromAggregate(aggregated, primaryMode, scoredRuns.length)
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
