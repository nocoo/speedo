import {
	type EvalMode,
	type ProviderDescriptor,
	type RunSummaryItem,
	resolvePrimarySliceMer,
} from '@speedo/shared'
import { evaluateRedlines } from './leaderboard-compare.state.ts'
import {
	type DualTrackModelScorecard,
	type ModelScorecard,
	computeDualTrackModelScorecard,
	computeRunScorecard,
} from './model-scorecard.state.ts'

export type ModelCapabilityFilter = 'all' | 'batch' | 'streaming' | 'hotwords' | 'local' | 'cloud'

export type ModelStatusFilter = 'all' | 'ready' | 'setup' | 'evaluated'

export type ModelCatalogSort = 'vendor' | 'best-mer' | 'fastest' | 'cheapest' | 'most-runs'

export interface ModelSuitePerfRow {
	suiteId: string
	runCount: number
	avgNormMerPct: number | null
	bestNormMerPct: number | null
	avgSemMerPct: number | null
	avgCerPct: number | null
	avgScore5: number | null
	medianRtfx: number | null
	bestTtftP50Ms: number | null
}

export interface ModelCatalogEntry {
	provider: ProviderDescriptor
	runCount: number
	includedRunCount: number
	excludedRunCount: number
	completedRunCount: number
	bestNormMerPct: number | null
	avgNormMerPct: number | null
	avgRuleMerPct: number | null
	avgSemMerPct: number | null
	avgCerPct: number | null
	bestFmtMerPct: number | null
	avgFmtMerPct: number | null
	avgScore5: number | null
	medianRtfx: number | null
	bestTtftP50Ms: number | null
	avgStableP90Ms: number | null
	redlinePassRatePct: number | null
	scorecard: ModelScorecard
	dualTrackScorecard: DualTrackModelScorecard
	latestRunId: string | null
	latestRunAt: string | null
	recentRuns: RunSummaryItem[]
	allRuns: RunSummaryItem[]
	suiteBreakdown: ModelSuitePerfRow[]
}

export interface ModelCatalogFilter {
	query: string
	vendorId: string
	capability: ModelCapabilityFilter
	status: ModelStatusFilter
	sortBy: ModelCatalogSort
}

export interface VendorFacet {
	vendorId: string
	vendorName: string
	count: number
	readyCount: number
}

export interface ModelCatalogStats {
	totalModels: number
	vendorCount: number
	readyCount: number
	setupCount: number
	batchCount: number
	streamingCount: number
	localCount: number
	cloudCount: number
	evaluatedCount: number
	totalRuns: number
	freeCount: number
	minCloudRatePerHour: number | null
	maxCloudRatePerHour: number | null
}

export function defaultModelCatalogFilter(): ModelCatalogFilter {
	return {
		query: '',
		vendorId: 'all',
		capability: 'all',
		status: 'all',
		sortBy: 'vendor',
	}
}

function medianNumber(values: number[]): number | null {
	const sorted = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b)
	if (sorted.length === 0) return null
	const mid = Math.floor(sorted.length / 2)
	if (sorted.length % 2 === 1) return sorted[mid] ?? null
	const left = sorted[mid - 1] ?? 0
	const right = sorted[mid] ?? 0
	return (left + right) / 2
}

export function computeRunQualityScore5(item: RunSummaryItem): number | null {
	return computeRunScorecard(item).overallScore5
}

function aggregateRunsMetrics(completed: readonly RunSummaryItem[]) {
	const primaryMers = completed
		.map((r) => resolvePrimarySliceMer(r.overall))
		.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
	const ruleMers = completed
		.map((r) => r.overall?.normMer)
		.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
	const semMers = completed
		.map((r) => r.overall?.extMetrics?.semMer)
		.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
	const cerVals = completed
		.map((r) => r.overall?.extMetrics?.criticalErrorRate)
		.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
	const fmtMers = completed
		.map((r) => r.overall?.fmtMer)
		.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
	const score5Vals = completed
		.map((r) => computeRunQualityScore5(r))
		.filter((v): v is number => v !== null)
	const rtfxVals = completed
		.map((r) => r.overall?.rtfxThroughput)
		.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v) && v > 0)
	const ttftVals = completed
		.map((r) => r.overall?.ttftP50Ms)
		.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v) && v >= 0)
	const stableP90Vals = completed
		.map((r) => r.overall?.stableLatencyP90Ms)
		.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v) && v >= 0)

	const redlinePassed = completed.filter((r) => evaluateRedlines(r, r.overall).passed).length

	const avgPct = (vals: number[]) =>
		vals.length > 0
			? Number(((vals.reduce((a, b) => a + b, 0) / vals.length) * 100).toFixed(2))
			: null

	const bestNormMerPct =
		primaryMers.length > 0 ? Number((Math.min(...primaryMers) * 100).toFixed(2)) : null
	const avgNormMerPct = avgPct(primaryMers)
	const avgRuleMerPct = avgPct(ruleMers)
	const avgSemMerPct = avgPct(semMers)
	const avgCerPct = avgPct(cerVals)
	const bestFmtMerPct = fmtMers.length > 0 ? Number((Math.min(...fmtMers) * 100).toFixed(2)) : null
	const avgFmtMerPct = avgPct(fmtMers)
	const avgScore5 =
		score5Vals.length > 0
			? Number((score5Vals.reduce((a, b) => a + b, 0) / score5Vals.length).toFixed(2))
			: null
	const medianRtfxRaw = medianNumber(rtfxVals)
	const medianRtfx = medianRtfxRaw !== null ? Number(medianRtfxRaw.toFixed(1)) : null
	const bestTtftP50Ms = ttftVals.length > 0 ? Math.round(Math.min(...ttftVals)) : null
	const avgStableP90Ms =
		stableP90Vals.length > 0
			? Math.round(stableP90Vals.reduce((a, b) => a + b, 0) / stableP90Vals.length)
			: null
	const redlinePassRatePct =
		completed.length > 0 ? Math.round((redlinePassed / completed.length) * 100) : null

	return {
		bestNormMerPct,
		avgNormMerPct,
		avgRuleMerPct,
		avgSemMerPct,
		avgCerPct,
		bestFmtMerPct,
		avgFmtMerPct,
		avgScore5,
		medianRtfx,
		bestTtftP50Ms,
		avgStableP90Ms,
		redlinePassRatePct,
	}
}

export function buildModelCatalogEntries(
	providers: readonly ProviderDescriptor[],
	runs: readonly RunSummaryItem[],
	excludedRunIds: readonly string[] = [],
): ModelCatalogEntry[] {
	const excludedSet = new Set(excludedRunIds)
	const runsByProvider = new Map<string, RunSummaryItem[]>()
	for (const item of runs) {
		const list = runsByProvider.get(item.run.providerId) ?? []
		list.push(item)
		runsByProvider.set(item.run.providerId, list)
	}

	return providers.map((provider) => {
		const providerRuns = [...(runsByProvider.get(provider.providerId) ?? [])].sort((a, b) =>
			b.run.startedAt.localeCompare(a.run.startedAt),
		)
		const includedRuns = providerRuns.filter((r) => !excludedSet.has(r.run.runId))
		const excludedCount = providerRuns.length - includedRuns.length
		const completedIncluded = includedRuns.filter((r) => r.run.status !== 'failed')

		const agg = aggregateRunsMetrics(completedIncluded)
		const dualTrackScorecard = computeDualTrackModelScorecard(completedIncluded)
		const scorecard = dualTrackScorecard.primary

		const bySuite = new Map<string, RunSummaryItem[]>()
		for (const item of completedIncluded) {
			const list = bySuite.get(item.run.datasetId) ?? []
			list.push(item)
			bySuite.set(item.run.datasetId, list)
		}
		const suiteBreakdown: ModelSuitePerfRow[] = [...bySuite.entries()]
			.map(([suiteId, suiteRuns]) => {
				const sAgg = aggregateRunsMetrics(suiteRuns)
				return {
					suiteId,
					runCount: suiteRuns.length,
					avgNormMerPct: sAgg.avgNormMerPct,
					bestNormMerPct: sAgg.bestNormMerPct,
					avgSemMerPct: sAgg.avgSemMerPct,
					avgCerPct: sAgg.avgCerPct,
					avgScore5: sAgg.avgScore5,
					medianRtfx: sAgg.medianRtfx,
					bestTtftP50Ms: sAgg.bestTtftP50Ms,
				}
			})
			.sort((a, b) => b.runCount - a.runCount || a.suiteId.localeCompare(b.suiteId))

		return {
			provider,
			runCount: providerRuns.length,
			includedRunCount: includedRuns.length,
			excludedRunCount: excludedCount,
			completedRunCount: completedIncluded.length,
			bestNormMerPct: agg.bestNormMerPct,
			avgNormMerPct: agg.avgNormMerPct,
			avgRuleMerPct: agg.avgRuleMerPct,
			avgSemMerPct: agg.avgSemMerPct,
			avgCerPct: agg.avgCerPct,
			bestFmtMerPct: agg.bestFmtMerPct,
			avgFmtMerPct: agg.avgFmtMerPct,
			avgScore5: scorecard.overallScore5,
			medianRtfx: agg.medianRtfx,
			bestTtftP50Ms: agg.bestTtftP50Ms,
			avgStableP90Ms: agg.avgStableP90Ms,
			redlinePassRatePct: agg.redlinePassRatePct,
			scorecard,
			dualTrackScorecard,
			latestRunId: providerRuns[0]?.run.runId ?? null,
			latestRunAt: providerRuns[0]?.run.startedAt ?? null,
			recentRuns: includedRuns.slice(0, 5),
			allRuns: providerRuns,
			suiteBreakdown,
		}
	})
}

export function buildVendorFacets(entries: readonly ModelCatalogEntry[]): VendorFacet[] {
	const map = new Map<string, VendorFacet>()
	for (const entry of entries) {
		const { vendorId, vendorName } = entry.provider.integration
		const existing = map.get(vendorId) ?? {
			vendorId,
			vendorName,
			count: 0,
			readyCount: 0,
		}
		existing.count++
		if (entry.provider.configured) existing.readyCount++
		map.set(vendorId, existing)
	}
	return [...map.values()].sort(
		(a, b) => b.count - a.count || a.vendorName.localeCompare(b.vendorName),
	)
}

export function computeModelCatalogStats(entries: readonly ModelCatalogEntry[]): ModelCatalogStats {
	const vendors = new Set<string>()
	let readyCount = 0
	let batchCount = 0
	let streamingCount = 0
	let localCount = 0
	let cloudCount = 0
	let evaluatedCount = 0
	let totalRuns = 0
	let freeCount = 0
	const cloudRates: number[] = []

	for (const entry of entries) {
		const { provider } = entry
		vendors.add(provider.integration.vendorId)
		if (provider.configured) readyCount++
		if (provider.capabilities.supportsBatch) batchCount++
		if (provider.capabilities.supportsStreaming) streamingCount++
		if (provider.location === 'local') localCount++
		else cloudCount++
		if (entry.includedRunCount > 0) evaluatedCount++
		totalRuns += entry.includedRunCount
		if (provider.pricing.ratePerHourUsd <= 0) {
			freeCount++
		} else {
			cloudRates.push(provider.pricing.ratePerHourUsd)
		}
	}

	return {
		totalModels: entries.length,
		vendorCount: vendors.size,
		readyCount,
		setupCount: Math.max(0, entries.length - readyCount),
		batchCount,
		streamingCount,
		localCount,
		cloudCount,
		evaluatedCount,
		totalRuns,
		freeCount,
		minCloudRatePerHour: cloudRates.length > 0 ? Math.min(...cloudRates) : null,
		maxCloudRatePerHour: cloudRates.length > 0 ? Math.max(...cloudRates) : null,
	}
}

export function filterAndSortModels(
	entries: readonly ModelCatalogEntry[],
	filter: ModelCatalogFilter,
): ModelCatalogEntry[] {
	const q = filter.query.trim().toLowerCase()
	const filtered = entries.filter((entry) => {
		const { provider } = entry
		if (filter.vendorId !== 'all' && provider.integration.vendorId !== filter.vendorId) {
			return false
		}
		if (filter.capability === 'batch' && !provider.capabilities.supportsBatch) return false
		if (filter.capability === 'streaming' && !provider.capabilities.supportsStreaming) return false
		if (filter.capability === 'hotwords' && !provider.capabilities.supportsContextualBiasing) {
			return false
		}
		if (filter.capability === 'local' && provider.location !== 'local') return false
		if (filter.capability === 'cloud' && provider.location !== 'cloud') return false

		if (filter.status === 'ready' && !provider.configured) return false
		if (filter.status === 'setup' && provider.configured) return false
		if (filter.status === 'evaluated' && entry.includedRunCount === 0) return false

		if (!q) return true
		const haystack = [
			provider.providerId,
			provider.displayName,
			provider.modelName,
			provider.description,
			provider.integration.vendorName,
			provider.integration.family,
			provider.integration.protocol,
			...provider.tags,
			...provider.supportedLanguages,
		]
			.join(' ')
			.toLowerCase()
		return haystack.includes(q)
	})

	return [...filtered].sort((a, b) => {
		switch (filter.sortBy) {
			case 'best-mer': {
				const av = a.avgNormMerPct ?? Number.POSITIVE_INFINITY
				const bv = b.avgNormMerPct ?? Number.POSITIVE_INFINITY
				if (av !== bv) return av - bv
				return a.provider.displayName.localeCompare(b.provider.displayName)
			}
			case 'fastest': {
				const av = a.medianRtfx ?? -1
				const bv = b.medianRtfx ?? -1
				if (av !== bv) return bv - av
				return a.provider.displayName.localeCompare(b.provider.displayName)
			}
			case 'cheapest': {
				const av = a.provider.pricing.ratePerHourUsd
				const bv = b.provider.pricing.ratePerHourUsd
				if (av !== bv) return av - bv
				return a.provider.displayName.localeCompare(b.provider.displayName)
			}
			case 'most-runs':
				if (a.includedRunCount !== b.includedRunCount) {
					return b.includedRunCount - a.includedRunCount
				}
				return a.provider.displayName.localeCompare(b.provider.displayName)
			default: {
				const vendorCmp = a.provider.integration.vendorName.localeCompare(
					b.provider.integration.vendorName,
				)
				if (vendorCmp !== 0) return vendorCmp
				return a.provider.displayName.localeCompare(b.provider.displayName)
			}
		}
	})
}

export function defaultModeForProvider(provider: ProviderDescriptor): EvalMode {
	return provider.capabilities.supportsBatch ? 'batch' : 'streaming'
}
