import type { EvalMode, ProviderDescriptor, RunSummaryItem } from '@speedo/shared'
import { evaluateRedlines } from './leaderboard-compare.state.ts'

export type ModelCapabilityFilter = 'all' | 'batch' | 'streaming' | 'hotwords' | 'local' | 'cloud'

export type ModelStatusFilter = 'all' | 'ready' | 'setup' | 'evaluated'

export type ModelCatalogSort = 'vendor' | 'best-mer' | 'fastest' | 'cheapest' | 'most-runs'

export interface ModelCatalogEntry {
	provider: ProviderDescriptor
	runCount: number
	completedRunCount: number
	bestNormMerPct: number | null
	avgNormMerPct: number | null
	bestFmtMerPct: number | null
	medianRtfx: number | null
	bestTtftP50Ms: number | null
	redlinePassRatePct: number | null
	latestRunId: string | null
	latestRunAt: string | null
	recentRuns: RunSummaryItem[]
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
	minCloudRatePerMin: number | null
	maxCloudRatePerMin: number | null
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

export function buildModelCatalogEntries(
	providers: readonly ProviderDescriptor[],
	runs: readonly RunSummaryItem[],
): ModelCatalogEntry[] {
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
		const completed = providerRuns.filter((r) => r.run.status !== 'failed')
		const normMers = completed
			.map((r) => r.overall?.normMer)
			.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
		const fmtMers = completed
			.map((r) => r.overall?.fmtMer)
			.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
		const rtfxVals = completed
			.map((r) => r.overall?.rtfxThroughput)
			.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v) && v > 0)
		const ttftVals = completed
			.map((r) => r.overall?.ttftP50Ms)
			.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v) && v >= 0)

		const redlinePassed = completed.filter((r) => evaluateRedlines(r, r.overall).passed).length
		const bestNormMerPct =
			normMers.length > 0 ? Number((Math.min(...normMers) * 100).toFixed(2)) : null
		const avgNormMerPct =
			normMers.length > 0
				? Number(((normMers.reduce((a, b) => a + b, 0) / normMers.length) * 100).toFixed(2))
				: null
		const bestFmtMerPct =
			fmtMers.length > 0 ? Number((Math.min(...fmtMers) * 100).toFixed(2)) : null
		const medianRtfxRaw = medianNumber(rtfxVals)
		const medianRtfx = medianRtfxRaw !== null ? Number(medianRtfxRaw.toFixed(1)) : null
		const bestTtftP50Ms = ttftVals.length > 0 ? Math.round(Math.min(...ttftVals)) : null
		const redlinePassRatePct =
			completed.length > 0 ? Math.round((redlinePassed / completed.length) * 100) : null

		return {
			provider,
			runCount: providerRuns.length,
			completedRunCount: completed.length,
			bestNormMerPct,
			avgNormMerPct,
			bestFmtMerPct,
			medianRtfx,
			bestTtftP50Ms,
			redlinePassRatePct,
			latestRunId: providerRuns[0]?.run.runId ?? null,
			latestRunAt: providerRuns[0]?.run.startedAt ?? null,
			recentRuns: providerRuns.slice(0, 5),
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
		if (entry.runCount > 0) evaluatedCount++
		totalRuns += entry.runCount
		if (provider.pricing.ratePerMinUsd <= 0) {
			freeCount++
		} else {
			cloudRates.push(provider.pricing.ratePerMinUsd)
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
		minCloudRatePerMin: cloudRates.length > 0 ? Math.min(...cloudRates) : null,
		maxCloudRatePerMin: cloudRates.length > 0 ? Math.max(...cloudRates) : null,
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
		if (filter.status === 'evaluated' && entry.runCount === 0) return false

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
				const av = a.bestNormMerPct ?? Number.POSITIVE_INFINITY
				const bv = b.bestNormMerPct ?? Number.POSITIVE_INFINITY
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
				const av = a.provider.pricing.ratePerMinUsd
				const bv = b.provider.pricing.ratePerMinUsd
				if (av !== bv) return av - bv
				return a.provider.displayName.localeCompare(b.provider.displayName)
			}
			case 'most-runs':
				if (a.runCount !== b.runCount) return b.runCount - a.runCount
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
