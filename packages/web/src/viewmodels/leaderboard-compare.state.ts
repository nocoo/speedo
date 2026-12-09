import type {
	EvalMode,
	RunSummaryItem,
	SampleDiffOutcome,
	SliceAggregateRecord,
} from '@speedo/shared'

export type MetricTrack = 'normalized' | 'formatted'

export interface RedlineCheckResult {
	passed: boolean
	reasons: string[]
}

export interface LeaderboardRow {
	runId: string
	providerId: string
	displayName: string
	mode: EvalMode
	datasetId: string
	groupId: string | null
	sampleCount: number
	merPct: number | null
	overallScore5: number | null
	normMerPct: number | null
	fmtMerPct: number | null
	fmtGapPct: number | null
	subRatePct: number | null
	delRatePct: number | null
	insRatePct: number | null
	tail3ExactPct: number | null
	entityFnrPct: number | null
	falseEmissionPct: number | null
	rtfxThroughput: number | null
	decodeCostMsPerSec: number | null
	ttftP50Ms: number | null
	ttftP90Ms: number | null
	wfcP50Ms: number | null
	wfcP90Ms: number | null
	stableLatencyP50Ms: number | null
	stableLatencyP90Ms: number | null
	endpointP50Ms: number | null
	neMean: number | null
	prematureCutoffPct: number | null
	paretoX: number | null
	isParetoOptimal: boolean
	redline: RedlineCheckResult
	startedAt: string
}

export function evaluateRedlines(
	runSummary: RunSummaryItem,
	overall: SliceAggregateRecord | null,
): RedlineCheckResult {
	const reasons: string[] = []
	if (runSummary.run.status === 'harness_saturated') {
		reasons.push('Harness Saturated (P99 Lag)')
	} else if (runSummary.run.status === 'failed' || runSummary.run.status === 'aborted') {
		reasons.push(`Status: ${runSummary.run.status}`)
	}

	if (overall) {
		if (overall.failureRate > 0.005) {
			reasons.push(`Failure Rate ${(overall.failureRate * 100).toFixed(1)}% > 0.5%`)
		}
		if (overall.falseEmissionRate !== null && overall.falseEmissionRate > 0) {
			reasons.push(`False Emission ${(overall.falseEmissionRate * 100).toFixed(1)}%`)
		}
		if (overall.loopingRate !== null && overall.loopingRate > 0) {
			reasons.push(`Looping ${(overall.loopingRate * 100).toFixed(1)}%`)
		}
		if (overall.prematureCutoffRate !== null && overall.prematureCutoffRate > 0.02) {
			reasons.push(`Cutoff ${(overall.prematureCutoffRate * 100).toFixed(1)}% > 2%`)
		}
	}

	return {
		passed: reasons.length === 0,
		reasons,
	}
}

export function buildLeaderboardRows(params: {
	runs: readonly RunSummaryItem[]
	mode: EvalMode
	track: MetricTrack
	datasetId?: string
	sliceKey?: string
}): LeaderboardRow[] {
	const targetSlice = params.sliceKey && params.sliceKey !== 'ALL' ? params.sliceKey : 'ALL'
	const filtered = params.runs.filter((item) => {
		if (item.run.mode !== params.mode) return false
		if (params.datasetId && params.datasetId !== 'all' && item.run.datasetId !== params.datasetId) {
			return false
		}
		return true
	})

	const rows: LeaderboardRow[] = filtered.map((item) => {
		const sliceAgg = item.slices.find((s) => s.sliceKey === targetSlice) ?? item.overall
		const overall = item.overall
		const merVal =
			params.track === 'formatted' ? (sliceAgg?.fmtMer ?? null) : (sliceAgg?.normMer ?? null)
		const rtfx = sliceAgg?.rtfxThroughput ?? overall?.rtfxThroughput ?? null
		const decodeCostMsPerSec = rtfx && rtfx > 0 ? Number((1000 / rtfx).toFixed(1)) : null
		const latencyX =
			params.mode === 'batch'
				? decodeCostMsPerSec
				: (sliceAgg?.stableLatencyP90Ms ??
					sliceAgg?.ttftP90Ms ??
					overall?.stableLatencyP90Ms ??
					overall?.ttftP90Ms ??
					null)

		const normMerPct =
			sliceAgg?.normMer !== null && sliceAgg?.normMer !== undefined
				? Number((sliceAgg.normMer * 100).toFixed(2))
				: null
		const fmtMerPct =
			sliceAgg?.fmtMer !== null && sliceAgg?.fmtMer !== undefined
				? Number((sliceAgg.fmtMer * 100).toFixed(2))
				: null
		const pctOrNull = (v: number | null | undefined) =>
			v !== null && v !== undefined ? Number((v * 100).toFixed(2)) : null

		const merPct = merVal !== null ? Number((merVal * 100).toFixed(2)) : null
		const overallScore5 =
			merPct !== null ? Number((Math.max(0, 1 - merPct / 100) * 5).toFixed(2)) : null

		return {
			runId: item.run.runId,
			providerId: item.run.providerId,
			displayName: item.provider?.displayName ?? item.run.providerId,
			mode: item.run.mode,
			datasetId: item.run.datasetId,
			groupId: item.run.groupId ?? null,
			sampleCount: sliceAgg?.sampleCount ?? item.run.selectedSampleCount,
			merPct,
			overallScore5,
			normMerPct,
			fmtMerPct,
			fmtGapPct:
				normMerPct !== null && fmtMerPct !== null
					? Number(Math.max(0, fmtMerPct - normMerPct).toFixed(2))
					: null,
			subRatePct: pctOrNull(sliceAgg?.subRate),
			delRatePct: pctOrNull(sliceAgg?.delRate),
			insRatePct: pctOrNull(sliceAgg?.insRate),
			tail3ExactPct: pctOrNull(sliceAgg?.tail3ExactMatchRate),
			entityFnrPct: pctOrNull(sliceAgg?.entityFnr),
			falseEmissionPct: pctOrNull(overall?.falseEmissionRate),
			rtfxThroughput: rtfx !== null ? Number(rtfx.toFixed(2)) : null,
			decodeCostMsPerSec,
			ttftP50Ms: sliceAgg?.ttftP50Ms ?? overall?.ttftP50Ms ?? null,
			ttftP90Ms: sliceAgg?.ttftP90Ms ?? overall?.ttftP90Ms ?? null,
			wfcP50Ms: sliceAgg?.wfcP50Ms ?? overall?.wfcP50Ms ?? null,
			wfcP90Ms: sliceAgg?.wfcP90Ms ?? overall?.wfcP90Ms ?? null,
			stableLatencyP50Ms: sliceAgg?.stableLatencyP50Ms ?? overall?.stableLatencyP50Ms ?? null,
			stableLatencyP90Ms: sliceAgg?.stableLatencyP90Ms ?? overall?.stableLatencyP90Ms ?? null,
			endpointP50Ms: sliceAgg?.endpointP50Ms ?? overall?.endpointP50Ms ?? null,
			neMean: sliceAgg?.neNormalizedMean ?? overall?.neNormalizedMean ?? null,
			prematureCutoffPct:
				sliceAgg?.prematureCutoffRate !== null && sliceAgg?.prematureCutoffRate !== undefined
					? Number((sliceAgg.prematureCutoffRate * 100).toFixed(2))
					: null,
			paretoX: latencyX,
			isParetoOptimal: false,
			redline: evaluateRedlines(item, overall),
			startedAt: item.run.startedAt,
		}
	})

	// Mark Pareto-optimal runs (no other run achieves <= X AND <= MER with at least one strict improvement)
	for (const candidate of rows) {
		if (candidate.merPct === null || candidate.paretoX === null) continue
		const dominated = rows.some(
			(other) =>
				other.runId !== candidate.runId &&
				other.merPct !== null &&
				other.paretoX !== null &&
				other.paretoX <= (candidate.paretoX ?? Number.POSITIVE_INFINITY) &&
				other.merPct <= (candidate.merPct ?? Number.POSITIVE_INFINITY) &&
				(other.paretoX < (candidate.paretoX ?? Number.POSITIVE_INFINITY) ||
					other.merPct < (candidate.merPct ?? Number.POSITIVE_INFINITY)),
		)
		candidate.isParetoOptimal = !dominated
	}

	rows.sort((a, b) => {
		if (a.merPct === null && b.merPct === null) return b.startedAt.localeCompare(a.startedAt)
		if (a.merPct === null) return 1
		if (b.merPct === null) return -1
		return a.merPct - b.merPct
	})

	return rows
}

export function pickDefaultComparablePair(
	runs: readonly RunSummaryItem[],
): { baselineRunId: string; candidateRunId: string } | null {
	const byHash = new Map<string, RunSummaryItem[]>()
	for (const r of runs) {
		const list = byHash.get(r.run.selectedSamplesSha256)
		if (list) list.push(r)
		else byHash.set(r.run.selectedSamplesSha256, [r])
	}
	for (const list of byHash.values()) {
		if (list.length >= 2) {
			const sorted = [...list].sort((a, b) => a.run.startedAt.localeCompare(b.run.startedAt))
			const first = sorted[0]
			const second = sorted[1]
			if (first && second) {
				return { baselineRunId: first.run.runId, candidateRunId: second.run.runId }
			}
		}
	}
	const r0 = runs[0]
	const r1 = runs[1]
	return r0 && r1 ? { baselineRunId: r0.run.runId, candidateRunId: r1.run.runId } : null
}

export function filterSampleOutcomes(
	outcomes: readonly SampleDiffOutcome[],
	verdictFilter: 'all' | 'win' | 'loss' | 'tie',
): SampleDiffOutcome[] {
	if (verdictFilter === 'all') return [...outcomes]
	return outcomes.filter((o) => o.verdict === verdictFilter)
}

export interface AsrRadarPoint {
	dimension: string
	baseline: number
	candidate?: number
	fullMark: 5
}

function toScore5(rate: number | null | undefined): number {
	const clamped = Math.max(0, Math.min(1, rate ?? 0))
	return Number(((1 - clamped) * 5).toFixed(2))
}

function extractGuardrailScore5(overall: SliceAggregateRecord | null): number {
	if (!overall) return 5
	if (overall.entityFnr !== null) return toScore5(overall.entityFnr)
	if (overall.falseEmissionRate !== null) return toScore5(overall.falseEmissionRate)
	return toScore5(overall.loopingRate)
}

function extractTailIntegrityScore5(overall: SliceAggregateRecord | null): number {
	if (!overall) return 5
	if (overall.tail3ExactMatchRate !== null) {
		return Number((Math.max(0, Math.min(1, overall.tail3ExactMatchRate)) * 5).toFixed(2))
	}
	return toScore5(overall.prematureCutoffRate)
}

export function buildAsrRadarData(
	baseline: RunSummaryItem,
	candidate?: RunSummaryItem | null,
): AsrRadarPoint[] {
	const b = baseline.overall
	const c = candidate?.overall
	const rows: Array<{ dimension: string; base: number; cand: number | null }> = [
		{
			dimension: 'Word Accuracy',
			base: toScore5(b?.normMer),
			cand: c ? toScore5(c.normMer) : null,
		},
		{
			dimension: 'Format & ITN',
			base: toScore5(b?.fmtMer),
			cand: c ? toScore5(c.fmtMer) : null,
		},
		{
			dimension: 'System Stability',
			base: toScore5((b?.failureRate ?? 0) + (b?.emptyRate ?? 0)),
			cand: c ? toScore5(c.failureRate + c.emptyRate) : null,
		},
		{
			dimension: 'Tail Integrity',
			base: extractTailIntegrityScore5(b),
			cand: c ? extractTailIntegrityScore5(c) : null,
		},
		{
			dimension: 'Guardrail / Entity',
			base: extractGuardrailScore5(b),
			cand: c ? extractGuardrailScore5(c) : null,
		},
	]
	return rows.map((r) => ({
		dimension: r.dimension,
		baseline: r.base,
		...(r.cand !== null ? { candidate: r.cand } : {}),
		fullMark: 5,
	}))
}
