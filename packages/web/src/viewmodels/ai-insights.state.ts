import type {
	AiEvaluationRecord,
	AiEvaluationScope,
	AiEvaluationTrack,
	CaseCrossRunOutcome,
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
	const valid = outcomes.filter(
		(
			o,
		): o is CaseCrossRunOutcome & {
			score: CaseCrossRunOutcome['score'] & { normErrorRate: number }
		} => o.score.normErrorRate !== null && Number.isFinite(o.score.normErrorRate),
	)
	if (valid.length === 0) {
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

	const sorted = [...valid].sort((a, b) => a.score.normErrorRate - b.score.normErrorRate)
	const best = sorted[0]
	const worst = sorted[sorted.length - 1]
	const bestPct = best ? Number((best.score.normErrorRate * 100).toFixed(2)) : null
	const worstPct = worst ? Number((worst.score.normErrorRate * 100).toFixed(2)) : null
	const spreadPct =
		bestPct !== null && worstPct !== null ? Number((worstPct - bestPct).toFixed(2)) : null

	const distinctProviders = new Set(valid.map((o) => o.run.providerId))
	const suspectedDirtyGt =
		distinctProviders.size >= 2 && best !== undefined && best.score.normErrorRate >= 0.35

	return {
		evaluatedCount: outcomes.length,
		bestProviderId: best?.run.providerId ?? null,
		bestNormMerPct: bestPct,
		worstProviderId: worst?.run.providerId ?? null,
		worstNormMerPct: worstPct,
		spreadPct,
		suspectedDirtyGt,
	}
}
