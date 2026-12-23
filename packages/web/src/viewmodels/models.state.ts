import {
	type EvalMode,
	type ProviderDescriptor,
	resolvePrimarySliceMer,
	type RunSummaryItem,
} from '@speedo/shared'

import type { Locale } from '../i18n/index.ts'
import { evaluateRedlines } from './leaderboard-compare.state.ts'
import {
	computeDualTrackModelScorecard,
	computeRunScorecard,
	type DualTrackModelScorecard,
	type ModelScorecard,
} from './model-scorecard.state.ts'

export type ModelLocationFilter = 'all' | 'cloud' | 'local'

export type ModelTrackFilter = 'all' | 'batch' | 'streaming'

export type ModelFeatureFilter =
	'diarization' | 'wordTimestamps' | 'hotwords' | 'codeSwitching' | 'cleanMode' | 'telephony8k'

export type ModelStatusFilter = 'all' | 'ready' | 'setup' | 'evaluated'

export type ModelCatalogSort =
	'vendor' | 'best-mer' | 'fastest' | 'lowest-ttft' | 'cheapest' | 'most-runs'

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
	location: ModelLocationFilter
	track: ModelTrackFilter
	features: ModelFeatureFilter[]
	language: string
	status: ModelStatusFilter
	sortBy: ModelCatalogSort
}

export interface VendorFacet {
	vendorId: string
	vendorName: string
	count: number
	readyCount: number
}

export interface LanguageFacet {
	language: string
	count: number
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
	diarizationCount: number
	wordTimestampsCount: number
	codeSwitchingCount: number
	telephony8kCount: number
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
		location: 'all',
		track: 'all',
		features: [],
		language: 'all',
		status: 'all',
		sortBy: 'vendor',
	}
}

export function toggleModelFeatureFilter(
	current: readonly ModelFeatureFilter[],
	feature: ModelFeatureFilter,
): ModelFeatureFilter[] {
	return current.includes(feature) ? current.filter((f) => f !== feature) : [...current, feature]
}

export function hasActiveModelCatalogFilter(filter: ModelCatalogFilter): boolean {
	return (
		filter.query.trim().length > 0 ||
		filter.vendorId !== 'all' ||
		filter.location !== 'all' ||
		filter.track !== 'all' ||
		filter.features.length > 0 ||
		filter.language !== 'all' ||
		filter.status !== 'all'
	)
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

export function computeRunQualityScore5(
	item: RunSummaryItem,
	locale: Locale = 'en',
): number | null {
	return computeRunScorecard(item, locale).overallScore5
}

function aggregateRunsMetrics(completed: readonly RunSummaryItem[], locale: Locale = 'en') {
	let primarySum = 0
	let primaryCount = 0
	let bestPrimary = Number.POSITIVE_INFINITY
	let ruleSum = 0
	let ruleCount = 0
	let semSum = 0
	let semCount = 0
	let cerSum = 0
	let cerCount = 0
	let fmtSum = 0
	let fmtCount = 0
	let bestFmt = Number.POSITIVE_INFINITY
	let score5Sum = 0
	let score5Count = 0
	const rtfxVals: number[] = []
	let bestTtft = Number.POSITIVE_INFINITY
	let hasTtft = false
	let stableSum = 0
	let stableCount = 0
	let redlinePassed = 0

	for (const r of completed) {
		const ov = r.overall
		const primary = resolvePrimarySliceMer(ov)
		if (primary !== null && Number.isFinite(primary)) {
			primarySum += primary
			primaryCount++
			if (primary < bestPrimary) bestPrimary = primary
		}
		if (ov) {
			if (ov.normMer !== null && Number.isFinite(ov.normMer)) {
				ruleSum += ov.normMer
				ruleCount++
			}
			const sem = ov.extMetrics?.semMer
			if (sem !== null && sem !== undefined && Number.isFinite(sem)) {
				semSum += sem
				semCount++
			}
			const cer = ov.extMetrics?.criticalErrorRate
			if (cer !== null && cer !== undefined && Number.isFinite(cer)) {
				cerSum += cer
				cerCount++
			}
			if (ov.fmtMer !== null && Number.isFinite(ov.fmtMer)) {
				fmtSum += ov.fmtMer
				fmtCount++
				if (ov.fmtMer < bestFmt) bestFmt = ov.fmtMer
			}
			if (
				ov.rtfxThroughput !== null &&
				Number.isFinite(ov.rtfxThroughput) &&
				ov.rtfxThroughput > 0
			) {
				rtfxVals.push(ov.rtfxThroughput)
			}
			if (ov.ttftP50Ms !== null && Number.isFinite(ov.ttftP50Ms) && ov.ttftP50Ms >= 0) {
				if (ov.ttftP50Ms < bestTtft) bestTtft = ov.ttftP50Ms
				hasTtft = true
			}
			if (
				ov.stableLatencyP90Ms !== null &&
				Number.isFinite(ov.stableLatencyP90Ms) &&
				ov.stableLatencyP90Ms >= 0
			) {
				stableSum += ov.stableLatencyP90Ms
				stableCount++
			}
		}
		const sc = computeRunQualityScore5(r, locale)
		if (sc !== null) {
			score5Sum += sc
			score5Count++
		}
		if (evaluateRedlines(r, ov, locale).passed) redlinePassed++
	}

	const avgPct = (sum: number, count: number) =>
		count > 0 ? Number(((sum / count) * 100).toFixed(2)) : null

	const bestNormMerPct = primaryCount > 0 ? Number((bestPrimary * 100).toFixed(2)) : null
	const avgNormMerPct = avgPct(primarySum, primaryCount)
	const avgRuleMerPct = avgPct(ruleSum, ruleCount)
	const avgSemMerPct = avgPct(semSum, semCount)
	const avgCerPct = avgPct(cerSum, cerCount)
	const bestFmtMerPct = fmtCount > 0 ? Number((bestFmt * 100).toFixed(2)) : null
	const avgFmtMerPct = avgPct(fmtSum, fmtCount)
	const avgScore5 = score5Count > 0 ? Number((score5Sum / score5Count).toFixed(2)) : null
	const medianRtfxRaw = medianNumber(rtfxVals)
	const medianRtfx = medianRtfxRaw !== null ? Number(medianRtfxRaw.toFixed(1)) : null
	const bestTtftP50Ms = hasTtft ? Math.round(bestTtft) : null
	const avgStableP90Ms = stableCount > 0 ? Math.round(stableSum / stableCount) : null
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
	locale: Locale = 'en',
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

		const agg = aggregateRunsMetrics(completedIncluded, locale)
		const dualTrackScorecard = computeDualTrackModelScorecard(completedIncluded, locale)
		const scorecard = dualTrackScorecard.primary

		const bySuite = new Map<string, RunSummaryItem[]>()
		for (const item of completedIncluded) {
			const list = bySuite.get(item.run.datasetId) ?? []
			list.push(item)
			bySuite.set(item.run.datasetId, list)
		}
		const suiteBreakdown: ModelSuitePerfRow[] = [...bySuite.entries()]
			.map(([suiteId, suiteRuns]) => {
				const sAgg = aggregateRunsMetrics(suiteRuns, locale)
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

export function buildLanguageFacets(entries: readonly ModelCatalogEntry[]): LanguageFacet[] {
	const counts = new Map<string, number>()
	for (const entry of entries) {
		for (const raw of entry.provider.supportedLanguages) {
			const lang = raw.trim()
			if (!lang || lang === 'none') continue
			counts.set(lang, (counts.get(lang) ?? 0) + 1)
		}
	}
	return [...counts.entries()]
		.map(([language, count]) => ({ language, count }))
		.sort((a, b) => b.count - a.count || a.language.localeCompare(b.language))
}

export function computeModelCatalogStats(entries: readonly ModelCatalogEntry[]): ModelCatalogStats {
	const vendors = new Set<string>()
	let readyCount = 0
	let batchCount = 0
	let streamingCount = 0
	let localCount = 0
	let cloudCount = 0
	let diarizationCount = 0
	let wordTimestampsCount = 0
	let codeSwitchingCount = 0
	let telephony8kCount = 0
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
		if (provider.capabilities.supportsDiarization) diarizationCount++
		if (provider.capabilities.supportsWordTimestamps) wordTimestampsCount++
		if (provider.capabilities.supportsCodeSwitching) codeSwitchingCount++
		if (provider.capabilities.supportedSampleRates.includes(8000)) telephony8kCount++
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
		diarizationCount,
		wordTimestampsCount,
		codeSwitchingCount,
		telephony8kCount,
		evaluatedCount,
		totalRuns,
		freeCount,
		minCloudRatePerHour: cloudRates.length > 0 ? Math.min(...cloudRates) : null,
		maxCloudRatePerHour: cloudRates.length > 0 ? Math.max(...cloudRates) : null,
	}
}

function matchesFeatureFilter(provider: ProviderDescriptor, feature: ModelFeatureFilter): boolean {
	const caps = provider.capabilities
	switch (feature) {
		case 'diarization':
			return caps.supportsDiarization
		case 'wordTimestamps':
			return caps.supportsWordTimestamps
		case 'hotwords':
			return caps.supportsContextualBiasing
		case 'codeSwitching':
			return caps.supportsCodeSwitching
		case 'cleanMode':
			return caps.supportsCleanMode
		case 'telephony8k':
			return caps.supportedSampleRates.includes(8000)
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
		if (filter.location !== 'all' && provider.location !== filter.location) return false
		if (filter.track === 'batch' && !provider.capabilities.supportsBatch) return false
		if (filter.track === 'streaming' && !provider.capabilities.supportsStreaming) return false

		for (const feat of filter.features) {
			if (!matchesFeatureFilter(provider, feat)) return false
		}

		if (filter.language !== 'all' && !provider.supportedLanguages.includes(filter.language)) {
			return false
		}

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
			case 'lowest-ttft': {
				const av = a.bestTtftP50Ms ?? Number.POSITIVE_INFINITY
				const bv = b.bestTtftP50Ms ?? Number.POSITIVE_INFINITY
				if (av !== bv) return av - bv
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
