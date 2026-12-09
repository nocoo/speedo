import type { DatasetCatalogEntry, RunSummaryItem } from '@speedo/shared'

export interface SuiteRowSummary extends DatasetCatalogEntry {
	durationMinutes: number
	avgSampleSec: number
	mfaPct: number
	sliceCount: number
	languageCount: number
	runCount: number
	bestNormMerPct: number | null
	latestRunAt: string | null
}

export interface SuiteOverviewStats {
	totalSuites: number
	evaluatedSuites: number
	annotatedSuites: number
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
			const completedMers = dsRuns
				.filter((r) => r.run.status === 'completed' && r.overall?.normMer !== null)
				.map((r) => (r.overall?.normMer ?? 0) * 100)
			const bestNormMerPct =
				completedMers.length > 0 ? Number(Math.min(...completedMers).toFixed(2)) : null
			const latestRunAt =
				dsRuns
					.map((r) => r.run.startedAt)
					.sort((a, b) => b.localeCompare(a))
					.at(0) ?? null

			const durationMinutes = Number((ds.totalDurationMs / 60_000).toFixed(1))
			const avgSampleSec =
				ds.sampleCount > 0 ? Number((ds.totalDurationMs / 1000 / ds.sampleCount).toFixed(1)) : 0
			const mfaPct =
				ds.sampleCount > 0
					? Number(((ds.mfaWordAlignedSamples / ds.sampleCount) * 100).toFixed(1))
					: 0

			return {
				...ds,
				durationMinutes,
				avgSampleSec,
				mfaPct,
				sliceCount: Object.keys(ds.slices).length,
				languageCount: Object.keys(ds.languages).length,
				runCount: dsRuns.length,
				bestNormMerPct,
				latestRunAt,
			}
		})
		.sort((a, b) => b.sampleCount - a.sampleCount || a.datasetId.localeCompare(b.datasetId))
}

export function filterSuiteRows(
	rows: readonly SuiteRowSummary[],
	query: string,
): SuiteRowSummary[] {
	const q = query.trim().toLowerCase()
	if (!q) return [...rows]
	return rows.filter((row) => {
		if (row.datasetId.toLowerCase().includes(q)) return true
		if (row.name.toLowerCase().includes(q)) return true
		if ((row.description ?? '').toLowerCase().includes(q)) return true
		if ((row.note ?? '').toLowerCase().includes(q)) return true
		if (Object.keys(row.slices).some((s) => s.toLowerCase().includes(q))) return true
		if (Object.keys(row.languages).some((l) => l.toLowerCase().includes(q))) return true
		return false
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

	for (const row of rows) {
		totalCases += row.sampleCount
		totalSpeech += row.speechSampleCount
		totalNonSpeech += row.nonSpeechCount
		totalMfa += row.mfaWordAlignedSamples
		totalDurationMs += row.totalDurationMs
		totalSlices += row.sliceCount
		if (row.runCount > 0) evaluatedSuites += 1
		if (row.note?.trim()) annotatedSuites += 1
		for (const lang of Object.keys(row.languages)) {
			if (lang !== 'none') langs.add(lang)
		}
	}

	const avgSampleSec = totalCases > 0 ? Number((totalDurationMs / 1000 / totalCases).toFixed(1)) : 0

	return {
		totalSuites: rows.length,
		evaluatedSuites,
		annotatedSuites,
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
