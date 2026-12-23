import {
	type DatasetCatalogEntry,
	type EvalMode,
	resolvePrimarySliceMer,
	type RunSummaryItem,
} from '@speedo/shared'

import type { Locale } from '../i18n/index.ts'
import { evaluateRedlines } from './leaderboard-compare.state.ts'
import { computeRunQualityScore5 } from './models.state.ts'
import {
	getRunVocabInfo,
	hasHotwordsConfig,
	matchesVocabFilter,
	type RunVocabInfo,
	type VocabFilterMode,
} from './run-identity.state.ts'

export type SuiteCategory = 'focus' | 'core' | 'realworld' | 'synthetic'
export type SuiteSizeBucket = 'all' | 'compact' | 'medium' | 'large'
export type SuiteStatusFilter = 'all' | 'tested' | 'untested' | 'linked' | 'glossary'

export const SUITE_CATEGORY_ORDER: Record<SuiteCategory, number> = {
	focus: 0,
	core: 1,
	realworld: 2,
	synthetic: 3,
}

export interface SuiteDirectoryFilter {
	query: string
	category: 'all' | SuiteCategory
	language: string
	size: SuiteSizeBucket
	status: SuiteStatusFilter
}

export function defaultSuiteDirectoryFilter(): SuiteDirectoryFilter {
	return {
		query: '',
		category: 'all',
		language: 'all',
		size: 'all',
		status: 'all',
	}
}

export function hasActiveSuiteDirectoryFilter(filter: SuiteDirectoryFilter): boolean {
	return (
		filter.query.trim().length > 0 ||
		filter.category !== 'all' ||
		filter.language !== 'all' ||
		filter.size !== 'all' ||
		filter.status !== 'all'
	)
}

export function classifySuiteCategory(ds: DatasetCatalogEntry): SuiteCategory {
	const id = ds.datasetId.toLowerCase()
	if (id.startsWith('focus-') || (ds.composedFrom?.length ?? 0) > 0) return 'focus'
	if (id.startsWith('synth-')) return 'synthetic'
	if (ds.sourceKind === 'builtin' || id.startsWith('smoke-') || id.startsWith('baseline-')) {
		return 'core'
	}
	return 'realworld'
}

export interface SuiteRowSummary extends DatasetCatalogEntry {
	category: SuiteCategory
	isLinked: boolean
	durationMinutes: number
	avgSampleSec: number
	mfaPct: number
	sliceCount: number
	languageCount: number
	runCount: number
	bestNormMerPct: number | null
	latestRunAt: string | null
	modelCount: number
	bestModelProviderId: string | null
	testedProviderIds: string[]
}

export interface SuiteModelPerformanceRow {
	key: string
	providerId: string
	mode: EvalMode
	runCount: number
	completedRunCount: number
	bestNormMerPct: number | null
	avgNormMerPct: number | null
	avgSemMerPct: number | null
	avgCerPct: number | null
	bestFmtMerPct: number | null
	avgScore5: number | null
	bestScore5: number | null
	medianRtfx: number | null
	bestTtftP50Ms: number | null
	avgNeRatio: number | null
	redlinePassCount: number
	redlinePassRatePct: number | null
	baselineRunCount: number
	vocabRunCount: number
	vocabLiftPct: number | null
	latestRunAt: string
	bestRunId: string
	latestRunId: string
}

export interface SuiteRunHistoryRow {
	item: RunSummaryItem
	normMerPct: number | null
	ruleMerPct: number | null
	semMerPct: number | null
	cerPct: number | null
	fmtMerPct: number | null
	score5: number | null
	redlinePassed: boolean
	redlineReasons: string[]
	vocab: RunVocabInfo
}

export interface SuiteOverviewStats {
	totalSuites: number
	evaluatedSuites: number
	annotatedSuites: number
	glossarySuites: number
	totalCases: number
	totalSpeech: number
	totalNonSpeech: number
	totalMfa: number
	totalDurationMs: number
	avgSampleSec: number
	distinctLanguages: number
	totalSlices: number
}

export interface SuiteVolumeDatum {
	datasetId: string
	shortLabel: string
	name: string
	cases: number
	speech: number
	nonSpeech: number
	durationMinutes: number
	mfa: number
	tier0: number
	tier1: number
	tier2: number
}

export interface CorpusLanguageDatum {
	language: string
	cases: number
	suiteCount: number
	sharePct: number
}

export interface SuiteSliceDatum {
	name: string
	cases: number
	sharePct: number
}

export function formatHoursCompact(ms: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return '0s'
	const totalSec = ms / 1000
	if (totalSec < 60) return `${totalSec.toFixed(1)}s`
	const totalMin = totalSec / 60
	if (totalMin < 60) return `${totalMin.toFixed(1)}m`
	return `${(totalMin / 60).toFixed(1)}h`
}

function compactSuiteLabel(datasetId: string): string {
	return datasetId.replace(/-v\d+(?:\.\d+)*$/i, '')
}

function medianPositive(values: readonly number[]): number | null {
	const sorted = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b)
	if (sorted.length === 0) return null
	const mid = Math.floor(sorted.length / 2)
	if (sorted.length % 2 === 1) return sorted[mid] ?? null
	const left = sorted[mid - 1] ?? 0
	const right = sorted[mid] ?? 0
	return (left + right) / 2
}

export function buildSuiteRows(
	datasets: readonly DatasetCatalogEntry[],
	runs: readonly RunSummaryItem[],
): SuiteRowSummary[] {
	const runsByDataset = new Map<string, RunSummaryItem[]>()
	for (const r of runs) {
		const list = runsByDataset.get(r.run.datasetId) ?? []
		list.push(r)
		runsByDataset.set(r.run.datasetId, list)
	}

	return [...datasets]
		.map((ds) => {
			const dsRuns = runsByDataset.get(ds.datasetId) ?? []
			const completedWithMer = dsRuns
				.filter((r) => {
					const mer = resolvePrimarySliceMer(r.overall)
					return r.run.status === 'completed' && mer !== null && Number.isFinite(mer)
				})
				.sort(
					(a, b) =>
						(resolvePrimarySliceMer(a.overall) ?? 0) - (resolvePrimarySliceMer(b.overall) ?? 0) ||
						b.run.startedAt.localeCompare(a.run.startedAt),
				)
			const bestCompletedRun = completedWithMer[0] ?? null
			const bestMer = resolvePrimarySliceMer(bestCompletedRun?.overall)
			const bestNormMerPct = bestMer !== null ? Number((bestMer * 100).toFixed(2)) : null
			const latestRunAt =
				dsRuns
					.map((r) => r.run.startedAt)
					.sort((a, b) => b.localeCompare(a))
					.at(0) ?? null

			const providerPerf = new Map<string, { bestMer: number; latestAt: string }>()
			for (const r of dsRuns) {
				const resolved = r.run.status === 'completed' ? resolvePrimarySliceMer(r.overall) : null
				const mer =
					resolved !== null && Number.isFinite(resolved) ? resolved : Number.POSITIVE_INFINITY
				const prev = providerPerf.get(r.run.providerId)
				if (!prev) {
					providerPerf.set(r.run.providerId, { bestMer: mer, latestAt: r.run.startedAt })
				} else {
					providerPerf.set(r.run.providerId, {
						bestMer: Math.min(prev.bestMer, mer),
						latestAt:
							r.run.startedAt.localeCompare(prev.latestAt) > 0 ? r.run.startedAt : prev.latestAt,
					})
				}
			}
			const testedProviderIds = [...providerPerf.entries()]
				.sort((a, b) => {
					const merDiff = a[1].bestMer - b[1].bestMer
					if (merDiff !== 0) return merDiff
					return b[1].latestAt.localeCompare(a[1].latestAt) || a[0].localeCompare(b[0])
				})
				.map(([providerId]) => providerId)

			const durationMinutes = Number((ds.totalDurationMs / 60_000).toFixed(1))
			const avgSampleSec =
				ds.sampleCount > 0 ? Number((ds.totalDurationMs / 1000 / ds.sampleCount).toFixed(1)) : 0
			const mfaPct =
				ds.sampleCount > 0
					? Number(((ds.mfaWordAlignedSamples / ds.sampleCount) * 100).toFixed(1))
					: 0

			const category = classifySuiteCategory(ds)
			const isLinked = (ds.composedFrom?.length ?? 0) > 0

			return {
				...ds,
				category,
				isLinked,
				durationMinutes,
				avgSampleSec,
				mfaPct,
				sliceCount: Object.keys(ds.slices).length,
				languageCount: Object.keys(ds.languages).length,
				runCount: dsRuns.length,
				bestNormMerPct,
				latestRunAt,
				modelCount: testedProviderIds.length,
				bestModelProviderId: bestCompletedRun?.run.providerId ?? testedProviderIds[0] ?? null,
				testedProviderIds,
			}
		})
		.sort((a, b) => b.sampleCount - a.sampleCount || a.datasetId.localeCompare(b.datasetId))
}

export function computeSuiteCategoryCounts(
	rows: readonly SuiteRowSummary[],
): Record<'all' | SuiteCategory, number> {
	const counts: Record<'all' | SuiteCategory, number> = {
		all: rows.length,
		focus: 0,
		core: 0,
		realworld: 0,
		synthetic: 0,
	}
	for (const r of rows) {
		counts[r.category]++
	}
	return counts
}

export function collectSuiteLanguages(
	rows: readonly SuiteRowSummary[],
): Array<{ language: string; suiteCount: number }> {
	const counts = new Map<string, number>()
	for (const r of rows) {
		for (const lang of Object.keys(r.languages)) {
			counts.set(lang, (counts.get(lang) ?? 0) + 1)
		}
	}
	return [...counts.entries()]
		.map(([language, suiteCount]) => ({ language, suiteCount }))
		.sort((a, b) => b.suiteCount - a.suiteCount || a.language.localeCompare(b.language))
}

export function filterSuiteRows(
	rows: readonly SuiteRowSummary[],
	queryOrFilter: string | SuiteDirectoryFilter,
): SuiteRowSummary[] {
	const filter: SuiteDirectoryFilter =
		typeof queryOrFilter === 'string'
			? { ...defaultSuiteDirectoryFilter(), query: queryOrFilter }
			: queryOrFilter
	const q = filter.query.trim().toLowerCase()
	return rows.filter((row) => {
		if (filter.category !== 'all' && row.category !== filter.category) return false
		if (filter.language !== 'all' && !(filter.language in row.languages)) return false
		if (filter.size === 'compact' && row.sampleCount >= 150) return false
		if (filter.size === 'medium' && (row.sampleCount < 150 || row.sampleCount > 300)) return false
		if (filter.size === 'large' && row.sampleCount <= 300) return false
		if (filter.status === 'tested' && row.runCount === 0) return false
		if (filter.status === 'untested' && row.runCount > 0) return false
		if (filter.status === 'linked' && !row.isLinked) return false
		if (filter.status === 'glossary' && (row.glossary?.terms.length ?? 0) === 0) return false
		if (!q) return true
		if (row.datasetId.toLowerCase().includes(q)) return true
		if (row.name.toLowerCase().includes(q)) return true
		if ((row.description ?? '').toLowerCase().includes(q)) return true
		if ((row.note ?? '').toLowerCase().includes(q)) return true
		if ((row.glossary?.terms ?? []).some((t) => t.toLowerCase().includes(q))) return true
		if (Object.keys(row.slices).some((s) => s.toLowerCase().includes(q))) return true
		if (Object.keys(row.languages).some((l) => l.toLowerCase().includes(q))) return true
		if (row.testedProviderIds.some((p) => p.toLowerCase().includes(q))) return true
		return false
	})
}

export function buildSuiteModelPerformance(
	datasetId: string,
	runs: readonly RunSummaryItem[],
	vocabFilter: VocabFilterMode = 'all',
	locale: Locale = 'en',
): SuiteModelPerformanceRow[] {
	const dsRuns = runs.filter(
		(r) => r.run.datasetId === datasetId && matchesVocabFilter(r.run, vocabFilter),
	)
	const allDatasetRuns = runs.filter((r) => r.run.datasetId === datasetId)
	const groups = new Map<string, RunSummaryItem[]>()
	for (const item of dsRuns) {
		const key = `${item.run.providerId}:${item.run.mode}`
		const list = groups.get(key) ?? []
		list.push(item)
		groups.set(key, list)
	}

	const rows: SuiteModelPerformanceRow[] = []
	for (const [key, groupRuns] of groups.entries()) {
		const sortedByDate = [...groupRuns].sort((a, b) =>
			b.run.startedAt.localeCompare(a.run.startedAt),
		)
		const latestRun = sortedByDate[0]
		if (!latestRun) continue

		const completed = sortedByDate.filter((r) => r.run.status === 'completed')
		const completedWithMer = completed
			.filter((r) => {
				const mer = resolvePrimarySliceMer(r.overall)
				return mer !== null && Number.isFinite(mer)
			})
			.sort(
				(a, b) =>
					(resolvePrimarySliceMer(a.overall) ?? 0) - (resolvePrimarySliceMer(b.overall) ?? 0) ||
					b.run.startedAt.localeCompare(a.run.startedAt),
			)
		const bestRun = completedWithMer[0] ?? completed[0] ?? latestRun

		const normMerPcts = completedWithMer.map((r) => (resolvePrimarySliceMer(r.overall) ?? 0) * 100)
		const semMerPcts = completed
			.map((r) => r.overall?.extMetrics?.semMer)
			.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
			.map((v) => v * 100)
		const cerPcts = completed
			.map((r) => r.overall?.extMetrics?.criticalErrorRate)
			.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
			.map((v) => v * 100)
		const fmtMerPcts = completed
			.map((r) => r.overall?.fmtMer)
			.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
			.map((v) => v * 100)
		const score5Vals = completed
			.map((r) => computeRunQualityScore5(r))
			.filter((v): v is number => v !== null && Number.isFinite(v))
		const rtfxVals = completed
			.map((r) => r.overall?.rtfxThroughput)
			.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v) && v > 0)
		const ttftVals = completed
			.map((r) => r.overall?.ttftP50Ms)
			.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v) && v >= 0)
		const neVals = completed
			.map((r) => r.overall?.neNormalizedMean)
			.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))

		const redlinePassCount = completed.filter(
			(r) => evaluateRedlines(r, r.overall ?? null, locale).passed,
		).length
		const redlinePassRatePct =
			completed.length > 0 ? Math.round((redlinePassCount / completed.length) * 100) : null

		const modelAllCompleted = allDatasetRuns.filter(
			(r) =>
				r.run.providerId === latestRun.run.providerId &&
				r.run.mode === latestRun.run.mode &&
				r.run.status === 'completed',
		)
		const baselineRuns = modelAllCompleted.filter((r) => !hasHotwordsConfig(r.run))
		const vocabRuns = modelAllCompleted.filter((r) => hasHotwordsConfig(r.run))
		// Compute paired lift strictly on matching sample SHA256 when both baseline and vocab runs exist.
		let vocabLiftPct: number | null = null
		for (const vr of vocabRuns) {
			const vMer = resolvePrimarySliceMer(vr.overall)
			if (vMer === null) continue
			const matchBase = baselineRuns.find(
				(br) =>
					br.run.selectedSamplesSha256 === vr.run.selectedSamplesSha256 &&
					resolvePrimarySliceMer(br.overall) !== null,
			)
			const bMer = matchBase ? resolvePrimarySliceMer(matchBase.overall) : null
			if (bMer !== null) {
				vocabLiftPct = Number(((vMer - bMer) * 100).toFixed(2))
				break
			}
		}

		rows.push({
			key,
			providerId: latestRun.run.providerId,
			mode: latestRun.run.mode,
			runCount: sortedByDate.length,
			completedRunCount: completed.length,
			bestNormMerPct: normMerPcts.length > 0 ? Number(Math.min(...normMerPcts).toFixed(2)) : null,
			avgNormMerPct:
				normMerPcts.length > 0
					? Number((normMerPcts.reduce((a, b) => a + b, 0) / normMerPcts.length).toFixed(2))
					: null,
			avgSemMerPct:
				semMerPcts.length > 0
					? Number((semMerPcts.reduce((a, b) => a + b, 0) / semMerPcts.length).toFixed(2))
					: null,
			avgCerPct:
				cerPcts.length > 0
					? Number((cerPcts.reduce((a, b) => a + b, 0) / cerPcts.length).toFixed(2))
					: null,
			bestFmtMerPct: fmtMerPcts.length > 0 ? Number(Math.min(...fmtMerPcts).toFixed(2)) : null,
			avgScore5:
				score5Vals.length > 0
					? Number((score5Vals.reduce((a, b) => a + b, 0) / score5Vals.length).toFixed(2))
					: null,
			bestScore5: score5Vals.length > 0 ? Number(Math.max(...score5Vals).toFixed(2)) : null,
			medianRtfx: medianPositive(rtfxVals),
			bestTtftP50Ms: ttftVals.length > 0 ? Math.round(Math.min(...ttftVals)) : null,
			avgNeRatio: neVals.length > 0 ? neVals.reduce((a, b) => a + b, 0) / neVals.length : null,
			redlinePassCount,
			redlinePassRatePct,
			baselineRunCount: baselineRuns.length,
			vocabRunCount: vocabRuns.length,
			vocabLiftPct,
			latestRunAt: latestRun.run.startedAt,
			bestRunId: bestRun.run.runId,
			latestRunId: latestRun.run.runId,
		})
	}

	return rows.sort((a, b) => {
		const aMer = a.bestNormMerPct ?? Number.POSITIVE_INFINITY
		const bMer = b.bestNormMerPct ?? Number.POSITIVE_INFINITY
		if (aMer !== bMer) return aMer - bMer
		const aScore = a.avgScore5 ?? -1
		const bScore = b.avgScore5 ?? -1
		if (aScore !== bScore) return bScore - aScore
		return b.latestRunAt.localeCompare(a.latestRunAt) || a.key.localeCompare(b.key)
	})
}

export function buildSuiteRunHistory(
	datasetId: string,
	runs: readonly RunSummaryItem[],
	vocabFilter: VocabFilterMode = 'all',
	locale: Locale = 'en',
): SuiteRunHistoryRow[] {
	return runs
		.filter((r) => r.run.datasetId === datasetId && matchesVocabFilter(r.run, vocabFilter))
		.sort((a, b) => b.run.startedAt.localeCompare(a.run.startedAt))
		.map((item) => {
			const primaryMer = resolvePrimarySliceMer(item.overall)
			const ruleMer = item.overall?.normMer
			const semMer = item.overall?.extMetrics?.semMer
			const cer = item.overall?.extMetrics?.criticalErrorRate
			const fmtMer = item.overall?.fmtMer
			const score5 = item.run.status === 'completed' ? computeRunQualityScore5(item, locale) : null
			const redline = evaluateRedlines(item, item.overall ?? null, locale)
			const pct = (v: number | null | undefined) =>
				v !== null && v !== undefined && Number.isFinite(v) ? Number((v * 100).toFixed(2)) : null
			return {
				item,
				normMerPct: pct(primaryMer),
				ruleMerPct: pct(ruleMer),
				semMerPct: pct(semMer),
				cerPct: pct(cer),
				fmtMerPct: pct(fmtMer),
				score5: score5 !== null ? Number(score5.toFixed(2)) : null,
				redlinePassed: redline.passed,
				redlineReasons: redline.reasons,
				vocab: getRunVocabInfo(item.run),
			}
		})
}

export function buildSuiteOverviewStats(rows: readonly SuiteRowSummary[]): SuiteOverviewStats {
	const langs = new Set<string>()
	let totalCases = 0
	let totalSpeech = 0
	let totalNonSpeech = 0
	let totalMfa = 0
	let totalDurationMs = 0
	let totalSlices = 0
	let evaluatedSuites = 0
	let annotatedSuites = 0
	let glossarySuites = 0

	for (const row of rows) {
		totalCases += row.sampleCount
		totalSpeech += row.speechSampleCount
		totalNonSpeech += row.nonSpeechCount
		totalMfa += row.mfaWordAlignedSamples
		totalDurationMs += row.totalDurationMs
		totalSlices += row.sliceCount
		if (row.runCount > 0) evaluatedSuites += 1
		if (row.note?.trim()) annotatedSuites += 1
		if ((row.glossary?.terms.length ?? 0) > 0) glossarySuites += 1
		for (const lang of Object.keys(row.languages)) {
			if (lang !== 'none') langs.add(lang)
		}
	}

	const avgSampleSec = totalCases > 0 ? Number((totalDurationMs / 1000 / totalCases).toFixed(1)) : 0

	return {
		totalSuites: rows.length,
		evaluatedSuites,
		annotatedSuites,
		glossarySuites,
		totalCases,
		totalSpeech,
		totalNonSpeech,
		totalMfa,
		totalDurationMs,
		avgSampleSec,
		distinctLanguages: langs.size,
		totalSlices,
	}
}

export function buildSuiteVolumeChartData(rows: readonly SuiteRowSummary[]): SuiteVolumeDatum[] {
	return [...rows]
		.sort((a, b) => b.sampleCount - a.sampleCount || a.datasetId.localeCompare(b.datasetId))
		.map((row) => ({
			datasetId: row.datasetId,
			shortLabel: compactSuiteLabel(row.datasetId),
			name: row.name,
			cases: row.sampleCount,
			speech: row.speechSampleCount,
			nonSpeech: row.nonSpeechCount,
			durationMinutes: row.durationMinutes,
			mfa: row.mfaWordAlignedSamples,
			tier0: row.tiers.tier0_smoke ?? 0,
			tier1: row.tiers.tier1_golden ?? 0,
			tier2: row.tiers.tier2_stress ?? 0,
		}))
}

export function buildCorpusLanguageChartData(
	rows: readonly SuiteRowSummary[],
): CorpusLanguageDatum[] {
	const counts = new Map<string, { cases: number; suiteCount: number }>()
	let total = 0
	for (const row of rows) {
		for (const [lang, cnt] of Object.entries(row.languages)) {
			total += cnt
			const cur = counts.get(lang) ?? { cases: 0, suiteCount: 0 }
			cur.cases += cnt
			cur.suiteCount += 1
			counts.set(lang, cur)
		}
	}
	return [...counts.entries()]
		.map(([language, stats]) => ({
			language,
			cases: stats.cases,
			suiteCount: stats.suiteCount,
			sharePct: total > 0 ? Number(((stats.cases / total) * 100).toFixed(1)) : 0,
		}))
		.sort((a, b) => b.cases - a.cases || a.language.localeCompare(b.language))
}

export function buildSelectedSuiteCharts(suite: SuiteRowSummary | null): {
	slices: SuiteSliceDatum[]
	languages: CorpusLanguageDatum[]
} {
	if (!suite) return { slices: [], languages: [] }
	const slices = Object.entries(suite.slices)
		.map(([name, cases]) => ({
			name,
			cases,
			sharePct: suite.sampleCount > 0 ? Number(((cases / suite.sampleCount) * 100).toFixed(1)) : 0,
		}))
		.sort((a, b) => b.cases - a.cases || a.name.localeCompare(b.name))
	const languages = Object.entries(suite.languages)
		.map(([language, cases]) => ({
			language,
			cases,
			suiteCount: 1,
			sharePct: suite.sampleCount > 0 ? Number(((cases / suite.sampleCount) * 100).toFixed(1)) : 0,
		}))
		.sort((a, b) => b.cases - a.cases || a.language.localeCompare(b.language))
	return { slices, languages }
}
