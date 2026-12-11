import {
	type AiEvaluationRecord,
	type AiEvaluationScope,
	type AiEvaluationTrack,
	type CaseCrossRunOutcome,
	resolvePrimarySampleMer,
} from '@speedo/shared'

export type AiFreshnessState = 'fresh' | 'outdated' | 'running' | 'failed' | 'missing'

export interface CaseCrossRunSpreadSummary {
	evaluatedCount: number
	bestProviderId: string | null
	bestNormMerPct: number | null
	worstProviderId: string | null
	worstNormMerPct: number | null
	spreadPct: number | null
	suspectedDirtyGt: boolean
}

export function buildCaseTargetId(datasetId: string, sampleId: string): string {
	return `${datasetId}::${sampleId}`
}

export function parseCaseTargetId(
	targetId: string,
): { datasetId: string; sampleId: string } | null {
	const sepIdx = targetId.indexOf('::')
	if (sepIdx <= 0 || sepIdx >= targetId.length - 2) return null
	return {
		datasetId: targetId.slice(0, sepIdx),
		sampleId: targetId.slice(sepIdx + 2),
	}
}

export function findLatestAiEvalForTarget(
	evaluations: readonly AiEvaluationRecord[],
	scope: AiEvaluationScope,
	targetId: string,
	track?: AiEvaluationTrack | null,
): AiEvaluationRecord | null {
	const matches = evaluations.filter((item) => {
		if (item.scope !== scope || item.targetId !== targetId) return false
		if (track !== undefined && track !== null && item.track !== track) return false
		return true
	})
	if (matches.length === 0) return null
	matches.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
	return matches[0] ?? null
}

export function computeAiFreshness(
	evaluation: AiEvaluationRecord | null,
	latestRelatedRunAt: string | null | undefined,
): AiFreshnessState {
	if (!evaluation) return 'missing'
	if (evaluation.status === 'running') return 'running'
	if (evaluation.status === 'failed') return 'failed'
	if (latestRelatedRunAt && latestRelatedRunAt > evaluation.createdAt) {
		return 'outdated'
	}
	return 'fresh'
}

export function summarizeCaseCrossRunSpread(
	outcomes: readonly CaseCrossRunOutcome[],
): CaseCrossRunSpreadSummary {
	const scored = outcomes
		.map((o) => ({ outcome: o, mer: resolvePrimarySampleMer(o.score) }))
		.filter(
			(item): item is { outcome: CaseCrossRunOutcome; mer: number } =>
				item.mer !== null && Number.isFinite(item.mer),
		)
	if (scored.length === 0) {
		return {
			evaluatedCount: outcomes.length,
			bestProviderId: null,
			bestNormMerPct: null,
			worstProviderId: null,
			worstNormMerPct: null,
			spreadPct: null,
			suspectedDirtyGt: false,
		}
	}

	const sorted = [...scored].sort((a, b) => a.mer - b.mer)
	const best = sorted[0]
	const worst = sorted[sorted.length - 1]
	const bestPct = best ? Number((best.mer * 100).toFixed(2)) : null
	const worstPct = worst ? Number((worst.mer * 100).toFixed(2)) : null
	const spreadPct =
		bestPct !== null && worstPct !== null ? Number((worstPct - bestPct).toFixed(2)) : null

	const distinctProviders = new Set(scored.map((s) => s.outcome.run.providerId))
	const suspectedDirtyGt =
		(distinctProviders.size >= 2 && best !== undefined && best.mer >= 0.35) ||
		scored.some((s) => Boolean(s.outcome.score.extMetrics?.suspectedDirtyGt))

	return {
		evaluatedCount: outcomes.length,
		bestProviderId: best?.outcome.run.providerId ?? null,
		bestNormMerPct: bestPct,
		worstProviderId: worst?.outcome.run.providerId ?? null,
		worstNormMerPct: worstPct,
		spreadPct,
		suspectedDirtyGt,
	}
}
