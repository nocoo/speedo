import {
	type DatasetCatalogEntry,
	type EvalMode,
	type ProviderDescriptor,
	type RunSummaryItem,
	resolvePrimarySliceMer,
} from '@speedo/shared'
import { formatHotwordCapacityShort } from './badge-format.state.ts'
import { evaluateRedlines } from './leaderboard-compare.state.ts'
import { resolveModelIdentity } from './model-identity.state.ts'
import { computeModelScorecard } from './model-scorecard.state.ts'
import {
	type VocabFilterMode,
	getRunVocabInfo,
	hasHotwordsConfig,
	matchesVocabFilter,
} from './run-identity.state.ts'
import { formatShortSuiteName } from './suite-identity.state.ts'

export type LeaderboardSuiteScope = 'core_small' | 'large' | 'all'

export const LARGE_SUITE_THRESHOLD = 300
export const FULL_SUITE_MIN_COVERAGE = 0.9

export function isFullSuiteRun(item: RunSummaryItem, datasetSampleCount: number): boolean {
	if (datasetSampleCount <= 0) return true
	const minRequired = Math.ceil(datasetSampleCount * FULL_SUITE_MIN_COVERAGE)
	return item.run.selectedSampleCount >= minRequired
}

export function hasMixedSuiteSizes(datasets: readonly DatasetCatalogEntry[]): boolean {
	return (
		datasets.some((d) => d.sampleCount < LARGE_SUITE_THRESHOLD) &&
		datasets.some((d) => d.sampleCount >= LARGE_SUITE_THRESHOLD)
	)
}

export function filterDatasetsByScope(
	datasets: readonly DatasetCatalogEntry[],
	scope: LeaderboardSuiteScope,
): DatasetCatalogEntry[] {
	if (scope === 'core_small') {
		return datasets.filter((d) => d.sampleCount < LARGE_SUITE_THRESHOLD)
	}
	if (scope === 'large') {
		return datasets.filter((d) => d.sampleCount >= LARGE_SUITE_THRESHOLD)
	}
	return [...datasets]
}

export function resolveDefaultLeaderboardScope(
	datasets: readonly DatasetCatalogEntry[],
	focusDatasetId?: string | null,
): LeaderboardSuiteScope {
	if (!hasMixedSuiteSizes(datasets)) return 'all'
	if (focusDatasetId && focusDatasetId !== 'all') {
		const target = datasets.find((d) => d.datasetId === focusDatasetId)
		if (target) {
			return target.sampleCount >= LARGE_SUITE_THRESHOLD ? 'large' : 'core_small'
		}
	}
	return 'core_small'
}

export function filterRunsByDatasets(
	runs: readonly RunSummaryItem[],
	datasets: readonly DatasetCatalogEntry[],
): RunSummaryItem[] {
	if (datasets.length === 0) return [...runs]
	const allowed = new Set(datasets.map((d) => d.datasetId))
	return runs.filter((r) => allowed.has(r.run.datasetId))
}

export type OperatingRegimeId =
	| 'en_realworld'
	| 'zh_bilingual'
	| 'multilingual_global'
	| 'meetings_baseline'
	| 'meetings_vocab'
	| 'noise_redline'

export interface OperatingRegimeDefinition {
	id: OperatingRegimeId
	label: string
	shortLabel: string
	description: string
	vocabMode: VocabFilterMode
	datasetIds: readonly string[]
}

export const OPERATING_REGIMES: readonly OperatingRegimeDefinition[] = [
	{
		id: 'en_realworld',
		label: 'English Real-World',
		shortLabel: 'EN Real',
		description: 'Spontaneous English podcasts, conversational speech, and everyday accents.',
		vocabMode: 'baseline',
		datasetIds: ['en-realworld-120-v1.0', 'smoke-v1.0'],
	},
	{
		id: 'zh_bilingual',
		label: 'Chinese & Code-Switch',
		shortLabel: 'ZH / Mix',
		description: 'Mandarin real-world speech and ZH-EN mixed-language code-switching benchmarks.',
		vocabMode: 'baseline',
		datasetIds: ['zh-realworld-120-v1.0', 'baseline-100-v1.0'],
	},
	{
		id: 'multilingual_global',
		label: 'Global Multilingual',
		shortLabel: 'Global Multi',
		description: '10+ language global FLEURS/CommonVoice and multilingual name-adaptation suites.',
		vocabMode: 'baseline',
		datasetIds: ['global-open-120-v1.0', 'multilingual-migration-v1.0'],
	},
	{
		id: 'meetings_baseline',
		label: 'Meetings & Enterprise (Base)',
		shortLabel: 'Meetings Base',
		description: 'Corporate meetings & enterprise jargon evaluated without external vocabulary.',
		vocabMode: 'baseline',
		datasetIds: ['golden-meetings-v1.0', 'enterprise-core-150-v1.0', 'acs-teams-meetings-v1.0'],
	},
	{
		id: 'meetings_vocab',
		label: 'Meetings & Finance (+Vocab)',
		shortLabel: 'Meetings +Vocab',
		description: 'Domain-heavy meetings, enterprise & earnings suites boosted with Suite Glossary.',
		vocabMode: 'vocab',
		datasetIds: [
			'golden-meetings-v1.0',
			'enterprise-core-150-v1.0',
			'hallucination-earnings-80-v1.0',
			'multilingual-migration-v1.0',
		],
	},
	{
		id: 'noise_redline',
		label: 'Noise & Hallucination Stress',
		shortLabel: 'Noise / Guard',
		description:
			'Low-SNR telephony, far-field acoustics, non-speech silence, and earnings redlines.',
		vocabMode: 'baseline',
		datasetIds: ['acoustic-redline-80-v1.0', 'hallucination-earnings-80-v1.0'],
	},
]

export interface ModelVerdictBullet {
	label: string
	detail: string
	tone: 'strength' | 'weakness' | 'neutral'
}

export interface ModelStandingRow {
	rank: number
	providerId: string
	canonicalName: string
	vendorId: string
	vendorName: string
	family: string
	location: 'cloud' | 'local'
	hourlyPriceUsd: number | null
	priceLabel: string
	supportsVocab: boolean
	vocabCapShort: string
	supportsWordTimestamps: boolean
	evaluatedSuiteCount: number
	totalSuiteCount: number
	avgUnifiedMerPct: number | null
	avgRuleMerPct: number | null
	avgSemMerPct: number | null
	avgCerPct: number | null
	avgFmtMerPct: number | null
	avgScore5: number | null
	baselineAvgMerPct: number | null
	vocabAvgMerPct: number | null
	pairedBaselineAvgMerPct: number | null
	pairedVocabAvgMerPct: number | null
	avgVocabLiftPct: number | null
	vocabPairedSuites: number
	medianRtfx: number | null
	bestStableP90Ms: number | null
	bestTtftP50Ms: number | null
	avgNePct: number | null
	redlinePassRatePct: number | null
	bestSuite: { datasetId: string; shortName: string; merPct: number; runId: string } | null
	worstSuite: { datasetId: string; shortName: string; merPct: number; runId: string } | null
	bestRunId: string | null
	roleTag: string
	strengths: ModelVerdictBullet[]
	weaknesses: ModelVerdictBullet[]
}

export interface ScenarioChampionCard {
	id: string
	title: string
	subtitle: string
	accent: 'emerald' | 'violet' | 'sky' | 'amber' | 'teal' | 'rose'
	providerId: string
	canonicalName: string
	vendorId: string
	vendorName: string
	primaryMetricLabel: string
	primaryMetricValue: string
	secondaryNote: string
	runnerUpText: string | null
	runId: string | null
	vocabBoosted: boolean
}

export interface OperatingRegimeCell {
	regimeId: OperatingRegimeId
	providerId: string
	status: 'measured' | 'missing' | 'unsupported'
	merPct: number | null
	displayValue: string
	subLabel: string | null
	suiteCount: number
	heat: number | null
	isBest: boolean
	bestRunId: string | null
	hasVocab: boolean
}

export interface OperatingRegimeRow {
	providerId: string
	canonicalName: string
	vendorId: string
	vendorName: string
	location: 'cloud' | 'local'
	measuredRegimes: number
	avgMerPct: number | null
	cells: Record<OperatingRegimeId, OperatingRegimeCell>
}

export interface OperatingRegimeMatrix {
	regimes: OperatingRegimeDefinition[]
	rows: OperatingRegimeRow[]
}

function conciseSuitePillName(datasetId: string, name?: string | null): string {
	const id = datasetId.toLowerCase()
	if (id.includes('global-open')) return 'Global Multi 120'
	if (id.includes('acoustic-redline')) return 'Acoustic Redline'
	if (id.includes('golden-meetings')) return 'Golden Meetings'
	if (id.includes('enterprise-core')) return 'Enterprise Core'
	if (id.includes('hallucination-earnings')) return 'Earnings Halluc.'
	if (id.includes('zh-realworld')) return 'ZH Realworld'
	if (id.includes('en-realworld')) return 'EN Realworld'
	const raw = formatShortSuiteName(datasetId, name)
		.replace(/\s*\([^)]*\)\s*/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
	return raw.length > 20 ? `${raw.slice(0, 19).trim()}…` : raw
}

function meanOf(values: readonly number[]): number | null {
	if (values.length === 0) return null
	return Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2))
}

function medianPositive(values: readonly number[]): number | null {
	const sorted = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b)
	if (sorted.length === 0) return null
	const mid = Math.floor(sorted.length / 2)
	const med =
		sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
	return Number(med.toFixed(1))
}

function isValidCompletedRun(
	item: RunSummaryItem,
	trackMode: EvalMode,
	excluded: Set<string>,
): boolean {
	if (item.run.mode !== trackMode) return false
	if (excluded.has(item.run.runId)) return false
	if (item.run.status !== 'completed') return false
	if (!item.overall) return false
	if (item.overall.failureRate >= 0.5) return false
	return resolvePrimarySliceMer(item.overall) !== null
}

function pickBestRunPerSuite(
	runs: readonly RunSummaryItem[],
	datasets: readonly DatasetCatalogEntry[],
): Map<string, RunSummaryItem> {
	const sizeByDataset = new Map(datasets.map((d) => [d.datasetId, d.sampleCount]))
	const bySuite = new Map<string, RunSummaryItem[]>()
	for (const r of runs) {
		const list = bySuite.get(r.run.datasetId)
		if (list) list.push(r)
		else bySuite.set(r.run.datasetId, [r])
	}

	const picked = new Map<string, RunSummaryItem>()
	for (const [datasetId, cands] of bySuite.entries()) {
		const fullSize = sizeByDataset.get(datasetId) ?? 0
		const pool = fullSize > 0 ? cands.filter((r) => isFullSuiteRun(r, fullSize)) : cands
		if (pool.length === 0) continue
		const sorted = [...pool].sort((a, b) => {
			const aMer = resolvePrimarySliceMer(a.overall) ?? Number.POSITIVE_INFINITY
			const bMer = resolvePrimarySliceMer(b.overall) ?? Number.POSITIVE_INFINITY
			if (aMer !== bMer) return aMer - bMer
			return b.run.startedAt.localeCompare(a.run.startedAt)
		})
		const best = sorted[0]
		if (best) picked.set(datasetId, best)
	}
	return picked
}

export function buildModelStandings(params: {
	providers: readonly ProviderDescriptor[]
	datasets: readonly DatasetCatalogEntry[]
	runs: readonly RunSummaryItem[]
	excludedRunIds: readonly string[]
	trackMode: EvalMode
	vocabFilter?: VocabFilterMode
}): ModelStandingRow[] {
	const { providers, datasets, runs, excludedRunIds, trackMode, vocabFilter = 'baseline' } = params
	const excluded = new Set(excludedRunIds)
	const scopedRuns = filterRunsByDatasets(runs, datasets)
	const eligible = scopedRuns.filter((r) => isValidCompletedRun(r, trackMode, excluded))

	const providerMap = new Map(providers.map((p) => [p.providerId, p]))
	const datasetMap = new Map(datasets.map((d) => [d.datasetId, d]))
	const glossaryDatasets = datasets.filter((d) => (d.glossary?.terms.length ?? 0) > 0)
	const glossaryDatasetIds = new Set(glossaryDatasets.map((d) => d.datasetId))
	const useGlossaryScope = vocabFilter === 'vocab' && glossaryDatasets.length > 0
	const activeDatasets = useGlossaryScope ? glossaryDatasets : datasets
	const evaluatedSuitePool = new Set(eligible.map((r) => r.run.datasetId))
	const totalSuiteCount =
		activeDatasets.length > 0 ? activeDatasets.length : evaluatedSuitePool.size

	const providerIds = new Set<string>()
	for (const p of providers) {
		if (trackMode === 'batch' ? p.capabilities.supportsBatch : p.capabilities.supportsStreaming) {
			providerIds.add(p.providerId)
		}
	}
	const eligibleByProvider = new Map<string, RunSummaryItem[]>()
	for (const r of eligible) {
		providerIds.add(r.run.providerId)
		const list = eligibleByProvider.get(r.run.providerId)
		if (list) list.push(r)
		else eligibleByProvider.set(r.run.providerId, [r])
	}

	const baseBestByProvider = new Map<string, Map<string, RunSummaryItem>>()
	const suiteBestBaselineMer = new Map<string, { providerId: string; merPct: number }>()
	for (const pid of providerIds) {
		const modelRuns = eligibleByProvider.get(pid) ?? []
		const baseBest = pickBestRunPerSuite(
			modelRuns.filter((r) => !hasHotwordsConfig(r.run)),
			datasets,
		)
		baseBestByProvider.set(pid, baseBest)
		for (const [dsId, item] of baseBest.entries()) {
			const mer = resolvePrimarySliceMer(item.overall)
			if (mer === null) continue
			const merPct = Number((mer * 100).toFixed(2))
			const cur = suiteBestBaselineMer.get(dsId)
			if (!cur || merPct < cur.merPct) {
				suiteBestBaselineMer.set(dsId, { providerId: pid, merPct })
			}
		}
	}

	const rawRows: Omit<ModelStandingRow, 'rank' | 'roleTag' | 'strengths' | 'weaknesses'>[] = []
	const perModelSuiteMers = new Map<string, Map<string, number>>()

	for (const pid of providerIds) {
		const provider = providerMap.get(pid)
		const identity = resolveModelIdentity(pid, providers)
		const modelRuns = eligibleByProvider.get(pid) ?? []
		const filteredRuns = modelRuns.filter(
			(r) =>
				matchesVocabFilter(r.run, vocabFilter) &&
				(!useGlossaryScope || glossaryDatasetIds.has(r.run.datasetId)),
		)
		const bestBySuite = pickBestRunPerSuite(filteredRuns, activeDatasets)
		const baseBySuite = baseBestByProvider.get(pid) ?? new Map<string, RunSummaryItem>()
		const vocabRunsForPair = modelRuns.filter(
			(r) =>
				hasHotwordsConfig(r.run) &&
				(glossaryDatasetIds.size === 0 || glossaryDatasetIds.has(r.run.datasetId)),
		)
		const vocabBySuite = pickBestRunPerSuite(vocabRunsForPair, datasets)

		const suiteItems = [...bestBySuite.values()]
		const uniVals: number[] = []
		const ruleVals: number[] = []
		const semVals: number[] = []
		const cerVals: number[] = []
		const fmtVals: number[] = []
		const score5Vals: number[] = []
		const rtfxVals: number[] = []
		const stableVals: number[] = []
		const ttftVals: number[] = []
		const neVals: number[] = []
		let redlinePassedCount = 0

		let bestSuite: ModelStandingRow['bestSuite'] = null
		let worstSuite: ModelStandingRow['worstSuite'] = null
		let bestRunId: string | null = null
		let bestRunMer = Number.POSITIVE_INFINITY

		const suiteMerMap = new Map<string, number>()

		for (const item of suiteItems) {
			const ov = item.overall
			if (!ov) continue
			const primary = resolvePrimarySliceMer(ov)
			if (primary !== null) {
				const pct = Number((primary * 100).toFixed(2))
				uniVals.push(pct)
				suiteMerMap.set(item.run.datasetId, pct)
				const ds = datasetMap.get(item.run.datasetId)
				const shortName = formatShortSuiteName(item.run.datasetId, ds?.name)
				if (!bestSuite || pct < bestSuite.merPct) {
					bestSuite = {
						datasetId: item.run.datasetId,
						shortName,
						merPct: pct,
						runId: item.run.runId,
					}
				}
				if (!worstSuite || pct > worstSuite.merPct) {
					worstSuite = {
						datasetId: item.run.datasetId,
						shortName,
						merPct: pct,
						runId: item.run.runId,
					}
				}
				if (pct < bestRunMer) {
					bestRunMer = pct
					bestRunId = item.run.runId
				}
			}
			if (ov.normMer !== null) ruleVals.push(ov.normMer * 100)
			if (ov.extMetrics?.semMer !== null && ov.extMetrics?.semMer !== undefined) {
				semVals.push(ov.extMetrics.semMer * 100)
			}
			if (
				ov.extMetrics?.criticalErrorRate !== null &&
				ov.extMetrics?.criticalErrorRate !== undefined
			) {
				cerVals.push(ov.extMetrics.criticalErrorRate * 100)
			}
			if (ov.fmtMer !== null) fmtVals.push(ov.fmtMer * 100)
			const sc = computeModelScorecard([item], trackMode)
			if (sc.overallScore5 !== null) score5Vals.push(sc.overallScore5)
			const rtfx = ov.rtfxThroughput ?? ov.rtfxSampleP50
			if (rtfx !== null && rtfx > 0) rtfxVals.push(rtfx)
			if (ov.stableLatencyP90Ms !== null && ov.stableLatencyP90Ms > 0) {
				stableVals.push(ov.stableLatencyP90Ms)
			}
			if (ov.ttftP50Ms !== null && ov.ttftP50Ms > 0) ttftVals.push(ov.ttftP50Ms)
			if (ov.neNormalizedMean !== null) neVals.push(ov.neNormalizedMean * 100)
			if (evaluateRedlines(item, ov).passed) redlinePassedCount++
		}

		perModelSuiteMers.set(pid, suiteMerMap)

		const baseMers = [...baseBySuite.values()]
			.map((r) => resolvePrimarySliceMer(r.overall))
			.filter((v): v is number => v !== null)
			.map((v) => v * 100)
		const vocabMers = [...vocabBySuite.values()]
			.map((r) => resolvePrimarySliceMer(r.overall))
			.filter((v): v is number => v !== null)
			.map((v) => v * 100)

		const pairedBaseMers: number[] = []
		const pairedVocabMers: number[] = []
		const pairedDeltas: number[] = []
		for (const [dsId, vItem] of vocabBySuite.entries()) {
			const bItem = baseBySuite.get(dsId)
			if (!bItem) continue
			if (bItem.run.selectedSamplesSha256 !== vItem.run.selectedSamplesSha256) continue
			const bMer = resolvePrimarySliceMer(bItem.overall)
			const vMer = resolvePrimarySliceMer(vItem.overall)
			if (bMer !== null && vMer !== null) {
				pairedBaseMers.push(bMer * 100)
				pairedVocabMers.push(vMer * 100)
				pairedDeltas.push((vMer - bMer) * 100)
			}
		}

		const hourlyPriceUsd = provider ? provider.pricing.ratePerHourUsd : null
		const priceLabel =
			hourlyPriceUsd === null
				? '—'
				: hourlyPriceUsd <= 0
					? 'Local ($0)'
					: `$${hourlyPriceUsd.toFixed(2)}/hr`

		rawRows.push({
			providerId: pid,
			canonicalName: identity.canonicalName,
			vendorId: identity.vendorId,
			vendorName: identity.vendorName,
			family: identity.family,
			location: provider?.location ?? identity.location,
			hourlyPriceUsd,
			priceLabel,
			supportsVocab: provider?.capabilities.supportsContextualBiasing ?? false,
			vocabCapShort: provider ? formatHotwordCapacityShort(provider.capabilities) : 'No Vocab',
			supportsWordTimestamps: provider?.capabilities.supportsWordTimestamps ?? false,
			evaluatedSuiteCount: suiteItems.length,
			totalSuiteCount,
			avgUnifiedMerPct: meanOf(uniVals),
			avgRuleMerPct: meanOf(ruleVals),
			avgSemMerPct: meanOf(semVals),
			avgCerPct: meanOf(cerVals),
			avgFmtMerPct: meanOf(fmtVals),
			avgScore5: meanOf(score5Vals),
			baselineAvgMerPct: meanOf(baseMers),
			vocabAvgMerPct: meanOf(vocabMers),
			pairedBaselineAvgMerPct: meanOf(pairedBaseMers),
			pairedVocabAvgMerPct: meanOf(pairedVocabMers),
			avgVocabLiftPct: meanOf(pairedDeltas),
			vocabPairedSuites: pairedDeltas.length,
			medianRtfx: medianPositive(rtfxVals),
			bestStableP90Ms: stableVals.length > 0 ? Math.round(Math.min(...stableVals)) : null,
			bestTtftP50Ms: ttftVals.length > 0 ? Math.round(Math.min(...ttftVals)) : null,
			avgNePct: meanOf(neVals),
			redlinePassRatePct:
				suiteItems.length > 0 ? Math.round((redlinePassedCount / suiteItems.length) * 100) : null,
			bestSuite,
			worstSuite,
			bestRunId,
		})
	}

	rawRows.sort((a, b) => {
		if (a.avgUnifiedMerPct === null && b.avgUnifiedMerPct === null) {
			return a.canonicalName.localeCompare(b.canonicalName)
		}
		if (a.avgUnifiedMerPct === null) return 1
		if (b.avgUnifiedMerPct === null) return -1
		if (a.avgUnifiedMerPct !== b.avgUnifiedMerPct) return a.avgUnifiedMerPct - b.avgUnifiedMerPct
		return b.evaluatedSuiteCount - a.evaluatedSuiteCount
	})

	const maxRtfx = Math.max(0, ...rawRows.map((r) => r.medianRtfx ?? 0))
	const measuredRows = rawRows.filter((r) => r.avgUnifiedMerPct !== null)
	const cohortBestMer = measuredRows[0]?.avgUnifiedMerPct ?? null
	const cerSamples = measuredRows.map((r) => r.avgCerPct).filter((v): v is number => v !== null)
	const cohortBestCer = cerSamples.length > 0 ? Math.min(...cerSamples) : null

	return rawRows.map((row, idx): ModelStandingRow => {
		const rank = idx + 1
		const strengths: ModelVerdictBullet[] = []
		const weaknesses: ModelVerdictBullet[] = []

		// Accuracy leadership
		if (row.avgUnifiedMerPct !== null) {
			if (rank === 1) {
				strengths.push({
					label: '#1 Accuracy',
					detail: `${row.avgUnifiedMerPct.toFixed(2)}% avg Unified MER across ${row.evaluatedSuiteCount} suites`,
					tone: 'strength',
				})
			} else if (cohortBestMer !== null && row.avgUnifiedMerPct - cohortBestMer <= 1.2) {
				strengths.push({
					label: 'Top-Tier Accuracy',
					detail: `Within +${(row.avgUnifiedMerPct - cohortBestMer).toFixed(2)}pp of #1 (${row.avgUnifiedMerPct.toFixed(2)}%)`,
					tone: 'strength',
				})
			} else if (cohortBestMer !== null && row.avgUnifiedMerPct - cohortBestMer >= 4.0) {
				weaknesses.push({
					label: 'Higher Error Rate',
					detail: `${row.avgUnifiedMerPct.toFixed(2)}% avg MER (+${(row.avgUnifiedMerPct - cohortBestMer).toFixed(1)}pp behind #1)`,
					tone: 'weakness',
				})
			}
		}

		// Suite-specific #1 wins
		const wonSuites: string[] = []
		for (const [dsId, best] of suiteBestBaselineMer.entries()) {
			if (best.providerId === row.providerId) {
				wonSuites.push(formatShortSuiteName(dsId, datasetMap.get(dsId)?.name))
			}
		}
		if (wonSuites.length > 0 && strengths.length < 3) {
			strengths.push({
				label: `#1 on ${wonSuites.length} Suite${wonSuites.length > 1 ? 's' : ''}`,
				detail: wonSuites.slice(0, 3).join(', '),
				tone: 'strength',
			})
		}

		// Vocab lift / capability
		if (row.avgVocabLiftPct !== null && row.avgVocabLiftPct <= -0.5) {
			strengths.push({
				label: `Vocab ${row.avgVocabLiftPct.toFixed(2)}pp`,
				detail: `Glossary reduces MER across ${row.vocabPairedSuites} paired suites`,
				tone: 'strength',
			})
		} else if (row.avgVocabLiftPct !== null && row.avgVocabLiftPct >= 0.5) {
			weaknesses.push({
				label: `Vocab +${row.avgVocabLiftPct.toFixed(2)}pp`,
				detail: `Glossary prompt hurt accuracy across ${row.vocabPairedSuites} suites`,
				tone: 'weakness',
			})
		} else if (!row.supportsVocab) {
			weaknesses.push({
				label: 'No Vocab Biasing',
				detail: 'Cannot inject domain glossary or custom hotwords',
				tone: 'weakness',
			})
		}

		// Critical Semantic Error & Redline guardrails (cohort-calibrated utterance CER)
		const highCer =
			row.avgCerPct !== null &&
			(row.avgCerPct >= 30 ||
				(cohortBestCer !== null && row.avgCerPct - cohortBestCer >= 7.0 && row.avgCerPct >= 6.0))
		if (highCer && row.avgCerPct !== null) {
			weaknesses.push({
				label: `CER ${row.avgCerPct.toFixed(1)}%`,
				detail: 'Elevated critical meaning/entity distortions vs cohort',
				tone: 'weakness',
			})
		} else if (row.redlinePassRatePct !== null && row.redlinePassRatePct < 75) {
			weaknesses.push({
				label: `Redline ${row.redlinePassRatePct}%`,
				detail: 'Frequent hallucination or empty/cutoff guardrail triggers',
				tone: 'weakness',
			})
		}

		// Local / Cost / Speed
		if (row.location === 'local') {
			strengths.push({
				label: 'Zero Cost · Local',
				detail:
					row.medianRtfx !== null
						? `Offline Apple Silicon MLX (${row.medianRtfx.toFixed(1)}x RTFx)`
						: 'Offline Apple Silicon MLX ($0/hr)',
				tone: 'strength',
			})
		} else if (row.hourlyPriceUsd !== null && row.hourlyPriceUsd <= 0.2) {
			strengths.push({
				label: `Low Cost (${row.priceLabel})`,
				detail: 'Budget-friendly cloud transcription rate',
				tone: 'strength',
			})
		} else if (row.hourlyPriceUsd !== null && row.hourlyPriceUsd >= 0.8) {
			weaknesses.push({
				label: `Premium Rate (${row.priceLabel})`,
				detail: 'Highest cloud hourly pricing tier',
				tone: 'weakness',
			})
		}

		if (
			trackMode === 'batch' &&
			row.medianRtfx !== null &&
			row.medianRtfx >= 40 &&
			row.medianRtfx >= maxRtfx * 0.7 &&
			!strengths.some((s) => s.detail.includes('RTFx'))
		) {
			strengths.push({
				label: `Fast ${row.medianRtfx.toFixed(0)}x RTFx`,
				detail: 'High batch decoding throughput',
				tone: 'strength',
			})
		} else if (trackMode === 'batch' && row.medianRtfx !== null && row.medianRtfx < 12) {
			weaknesses.push({
				label: `Slow (${row.medianRtfx.toFixed(1)}x)`,
				detail: 'Slower batch throughput vs peers',
				tone: 'weakness',
			})
		}

		if (
			row.redlinePassRatePct === 100 &&
			row.evaluatedSuiteCount >= 3 &&
			!highCer &&
			strengths.length < 3
		) {
			strengths.push({
				label: '100% Redline Pass',
				detail: 'Zero failure/hallucination guardrail breaches',
				tone: 'strength',
			})
		}

		// Worst suite gap warning
		if (row.worstSuite && weaknesses.length < 3) {
			const suiteBest = suiteBestBaselineMer.get(row.worstSuite.datasetId)
			if (suiteBest && row.worstSuite.merPct - suiteBest.merPct >= 3.0) {
				weaknesses.push({
					label: `Weak: ${conciseSuitePillName(row.worstSuite.datasetId, datasetMap.get(row.worstSuite.datasetId)?.name)}`,
					detail: `${row.worstSuite.merPct.toFixed(1)}% MER (+${(row.worstSuite.merPct - suiteBest.merPct).toFixed(1)}pp vs #1)`,
					tone: 'weakness',
				})
			}
		}

		// Streaming-specific signals
		if (trackMode === 'streaming') {
			if (row.bestTtftP50Ms !== null && row.bestTtftP50Ms <= 450 && strengths.length < 3) {
				strengths.push({
					label: `TTFT ${row.bestTtftP50Ms}ms`,
					detail: 'Responsive first-token streaming latency',
					tone: 'strength',
				})
			}
			if (row.avgNePct !== null && row.avgNePct >= 15 && weaknesses.length < 3) {
				weaknesses.push({
					label: `Flicker ${row.avgNePct.toFixed(1)}%`,
					detail: 'High partial-text revision churn (NE)',
					tone: 'weakness',
				})
			}
		}

		// Assign concise Role Tag
		let roleTag = 'Evaluated'
		if (row.evaluatedSuiteCount === 0) {
			roleTag = 'Not Evaluated'
		} else if (trackMode === 'streaming') {
			roleTag = rank === 1 ? 'Top Streamer' : 'Realtime Track'
		} else if (rank === 1) {
			roleTag = row.location === 'local' ? 'Local Overall #1' : 'Overall #1'
		} else if (row.location === 'local' && row.medianRtfx !== null && row.medianRtfx >= 60) {
			roleTag = 'Local Speedster'
		} else if (row.location === 'local') {
			roleTag = 'Best Local Value'
		} else if (row.avgVocabLiftPct !== null && row.avgVocabLiftPct <= -1.0) {
			roleTag = 'Vocab Powerhouse'
		} else if (row.hourlyPriceUsd !== null && row.hourlyPriceUsd <= 0.2) {
			roleTag = 'Low-Cost Cloud'
		} else if (row.supportsVocab && row.vocabCapShort.includes('10k')) {
			roleTag = 'Enterprise 10k Vocab'
		} else {
			roleTag = 'Balanced Cloud'
		}

		return {
			...row,
			rank,
			roleTag,
			strengths: strengths.slice(0, 3),
			weaknesses: weaknesses.slice(0, 3),
		}
	})
}

export function buildOperatingRegimeMatrix(params: {
	providers: readonly ProviderDescriptor[]
	datasets: readonly DatasetCatalogEntry[]
	runs: readonly RunSummaryItem[]
	excludedRunIds: readonly string[]
	trackMode: EvalMode
}): OperatingRegimeMatrix {
	const { providers, datasets, runs, excludedRunIds, trackMode } = params
	const excluded = new Set(excludedRunIds)
	const eligible = filterRunsByDatasets(runs, datasets).filter((r) =>
		isValidCompletedRun(r, trackMode, excluded),
	)
	const providerMap = new Map(providers.map((p) => [p.providerId, p]))

	const providerIds = new Set<string>()
	for (const p of providers) {
		if (trackMode === 'batch' ? p.capabilities.supportsBatch : p.capabilities.supportsStreaming) {
			providerIds.add(p.providerId)
		}
	}
	const eligibleByProvider = new Map<string, RunSummaryItem[]>()
	for (const r of eligible) {
		providerIds.add(r.run.providerId)
		const list = eligibleByProvider.get(r.run.providerId)
		if (list) list.push(r)
		else eligibleByProvider.set(r.run.providerId, [r])
	}

	// Keep regimes that have at least 1 dataset present in the catalog (or fallback to all)
	const catalogIds = new Set(datasets.map((d) => d.datasetId))
	const activeRegimes = OPERATING_REGIMES.filter((reg) =>
		reg.datasetIds.some((id) => catalogIds.has(id)),
	)
	const regimes = activeRegimes.length > 0 ? activeRegimes : [...OPERATING_REGIMES]

	// Pass 1: compute raw avg MER per (provider, regime)
	const rawCellMap = new Map<
		string,
		Map<
			OperatingRegimeId,
			{ merPct: number; suiteCount: number; bestRunId: string; hasVocab: boolean }
		>
	>()

	for (const pid of providerIds) {
		const modelRuns = eligibleByProvider.get(pid) ?? []
		const map = new Map<
			OperatingRegimeId,
			{ merPct: number; suiteCount: number; bestRunId: string; hasVocab: boolean }
		>()
		for (const reg of regimes) {
			const regRuns = modelRuns.filter(
				(r) => reg.datasetIds.includes(r.run.datasetId) && matchesVocabFilter(r.run, reg.vocabMode),
			)
			const bestBySuite = pickBestRunPerSuite(regRuns, datasets)
			const mers: number[] = []
			let bestRunId = ''
			let bestRunMer = Number.POSITIVE_INFINITY
			let anyVocab = false
			for (const item of bestBySuite.values()) {
				const m = resolvePrimarySliceMer(item.overall)
				if (m === null) continue
				const pct = m * 100
				mers.push(pct)
				if (hasHotwordsConfig(item.run)) anyVocab = true
				if (pct < bestRunMer) {
					bestRunMer = pct
					bestRunId = item.run.runId
				}
			}
			const avg = meanOf(mers)
			if (avg !== null && bestRunId) {
				map.set(reg.id, {
					merPct: avg,
					suiteCount: mers.length,
					bestRunId,
					hasVocab: anyVocab,
				})
			}
		}
		rawCellMap.set(pid, map)
	}

	// Pass 2: compute min/max per regime
	const regimeBounds = new Map<OperatingRegimeId, { min: number; max: number }>()
	for (const reg of regimes) {
		const vals: number[] = []
		for (const m of rawCellMap.values()) {
			const entry = m.get(reg.id)
			if (entry) vals.push(entry.merPct)
		}
		if (vals.length > 0) {
			regimeBounds.set(reg.id, { min: Math.min(...vals), max: Math.max(...vals) })
		}
	}

	const rows: OperatingRegimeRow[] = []
	for (const pid of providerIds) {
		const provider = providerMap.get(pid)
		const identity = resolveModelIdentity(pid, providers)
		const m = rawCellMap.get(pid) ?? new Map()
		const cells = {} as Record<OperatingRegimeId, OperatingRegimeCell>
		const measuredMers: number[] = []

		for (const reg of regimes) {
			const entry = m.get(reg.id)
			if (!entry) {
				const unsupported =
					reg.vocabMode === 'vocab' &&
					provider !== undefined &&
					!provider.capabilities.supportsContextualBiasing
				cells[reg.id] = {
					regimeId: reg.id,
					providerId: pid,
					status: unsupported ? 'unsupported' : 'missing',
					merPct: null,
					displayValue: unsupported ? 'N/A' : '—',
					subLabel: unsupported ? 'No Vocab' : null,
					suiteCount: 0,
					heat: null,
					isBest: false,
					bestRunId: null,
					hasVocab: false,
				}
				continue
			}
			measuredMers.push(entry.merPct)
			const bounds = regimeBounds.get(reg.id)
			let heat: number | null = null
			let isBest = false
			if (bounds) {
				const span = bounds.max - bounds.min
				heat = span <= 0 ? 0.1 : Number(((entry.merPct - bounds.min) / span).toFixed(3))
				isBest = Math.abs(entry.merPct - bounds.min) < 0.005
			}
			cells[reg.id] = {
				regimeId: reg.id,
				providerId: pid,
				status: 'measured',
				merPct: entry.merPct,
				displayValue: `${entry.merPct.toFixed(1)}%`,
				subLabel: `${entry.suiteCount}s`,
				suiteCount: entry.suiteCount,
				heat,
				isBest,
				bestRunId: entry.bestRunId,
				hasVocab: entry.hasVocab,
			}
		}

		rows.push({
			providerId: pid,
			canonicalName: identity.canonicalName,
			vendorId: identity.vendorId,
			vendorName: identity.vendorName,
			location: provider?.location ?? identity.location,
			measuredRegimes: measuredMers.length,
			avgMerPct: meanOf(measuredMers),
			cells,
		})
	}

	rows.sort((a, b) => {
		if (a.avgMerPct === null && b.avgMerPct === null) {
			return a.canonicalName.localeCompare(b.canonicalName)
		}
		if (a.avgMerPct === null) return 1
		if (b.avgMerPct === null) return -1
		return a.avgMerPct - b.avgMerPct
	})

	return { regimes, rows }
}

export function buildScenarioChampions(params: {
	providers: readonly ProviderDescriptor[]
	datasets: readonly DatasetCatalogEntry[]
	runs: readonly RunSummaryItem[]
	excludedRunIds: readonly string[]
	trackMode: EvalMode
}): ScenarioChampionCard[] {
	const { providers, datasets, runs, excludedRunIds, trackMode } = params
	const baseStandings = buildModelStandings({
		providers,
		datasets,
		runs,
		excludedRunIds,
		trackMode,
		vocabFilter: 'baseline',
	})
	const vocabStandings = buildModelStandings({
		providers,
		datasets,
		runs,
		excludedRunIds,
		trackMode,
		vocabFilter: 'vocab',
	})
	const regimeMatrix = buildOperatingRegimeMatrix({
		providers,
		datasets,
		runs,
		excludedRunIds,
		trackMode,
	})

	const cards: ScenarioChampionCard[] = []

	const pickRegimeChamp = (
		regimeId: OperatingRegimeId,
		meta: {
			id: string
			title: string
			subtitle: string
			accent: ScenarioChampionCard['accent']
		},
	): ScenarioChampionCard | null => {
		const cands = regimeMatrix.rows
			.map((row) => ({ row, cell: row.cells[regimeId] }))
			.filter((x) => x.cell?.status === 'measured' && x.cell.merPct !== null)
			.sort((a, b) => (a.cell.merPct ?? 999) - (b.cell.merPct ?? 999))
		const top = cands[0]
		if (!top || top.cell.merPct === null) return null
		const second = cands[1]
		const runnerUpText =
			second && second.cell.merPct !== null
				? `vs #2 ${second.row.canonicalName} (+${(second.cell.merPct - top.cell.merPct).toFixed(1)}pp)`
				: null
		return {
			...meta,
			providerId: top.row.providerId,
			canonicalName: top.row.canonicalName,
			vendorId: top.row.vendorId,
			vendorName: top.row.vendorName,
			primaryMetricLabel: 'Unified MER',
			primaryMetricValue: `${top.cell.merPct.toFixed(2)}%`,
			secondaryNote: `${top.cell.suiteCount} suite${top.cell.suiteCount > 1 ? 's' : ''} measured`,
			runnerUpText,
			runId: top.cell.bestRunId,
			vocabBoosted: top.cell.hasVocab,
		}
	}

	if (trackMode === 'batch') {
		// 1. Overall Baseline Leader
		const measuredBase = baseStandings.filter((r) => r.avgUnifiedMerPct !== null)
		const topBase = measuredBase[0]
		if (topBase && topBase.avgUnifiedMerPct !== null) {
			const second = measuredBase[1]
			cards.push({
				id: 'overall_baseline',
				title: 'Overall Baseline #1',
				subtitle: 'Lowest macro Unified MER without vocabulary hints',
				accent: 'emerald',
				providerId: topBase.providerId,
				canonicalName: topBase.canonicalName,
				vendorId: topBase.vendorId,
				vendorName: topBase.vendorName,
				primaryMetricLabel: 'Avg Unified MER',
				primaryMetricValue: `${topBase.avgUnifiedMerPct.toFixed(2)}%`,
				secondaryNote: `${topBase.evaluatedSuiteCount} suites · ${topBase.priceLabel}`,
				runnerUpText:
					second && second.avgUnifiedMerPct !== null
						? `vs #2 ${second.canonicalName} (+${(second.avgUnifiedMerPct - topBase.avgUnifiedMerPct).toFixed(2)}pp)`
						: null,
				runId: topBase.bestRunId,
				vocabBoosted: false,
			})
		}

		// 2. Best with Vocabulary (+Glossary)
		const vocabRegimeCard = pickRegimeChamp('meetings_vocab', {
			id: 'best_vocab',
			title: 'Best with Vocabulary',
			subtitle: 'Glossary-boosted Meetings, Enterprise & Earnings',
			accent: 'violet',
		})
		if (vocabRegimeCard) {
			const st = vocabStandings.find((s) => s.providerId === vocabRegimeCard.providerId)
			if (st?.avgVocabLiftPct !== null && st?.avgVocabLiftPct !== undefined) {
				const sign = st.avgVocabLiftPct > 0 ? '+' : ''
				vocabRegimeCard.secondaryNote = `Paired Δ ${sign}${st.avgVocabLiftPct.toFixed(2)}pp vs Baseline`
			}
			cards.push(vocabRegimeCard)
		}

		// 3. Best Local (Zero-Cost MLX)
		const localCands = measuredBase.filter((r) => r.location === 'local')
		const topLocal = localCands[0]
		if (topLocal && topLocal.avgUnifiedMerPct !== null) {
			const secondLocal = localCands[1]
			cards.push({
				id: 'best_local',
				title: 'Best Local & Free',
				subtitle: 'On-device Apple Silicon MLX · $0/hr privacy',
				accent: 'teal',
				providerId: topLocal.providerId,
				canonicalName: topLocal.canonicalName,
				vendorId: topLocal.vendorId,
				vendorName: topLocal.vendorName,
				primaryMetricLabel: 'Avg Unified MER',
				primaryMetricValue: `${topLocal.avgUnifiedMerPct.toFixed(2)}%`,
				secondaryNote:
					topLocal.medianRtfx !== null
						? `${topLocal.medianRtfx.toFixed(1)}x RTFx · ${topLocal.evaluatedSuiteCount} suites`
						: `${topLocal.evaluatedSuiteCount} suites · Offline`,
				runnerUpText:
					secondLocal && secondLocal.avgUnifiedMerPct !== null
						? `vs #2 ${secondLocal.canonicalName} (+${(secondLocal.avgUnifiedMerPct - topLocal.avgUnifiedMerPct).toFixed(2)}pp)`
						: null,
				runId: topLocal.bestRunId,
				vocabBoosted: false,
			})
		}

		// 4. Chinese & Bilingual Leader
		const zhCard = pickRegimeChamp('zh_bilingual', {
			id: 'best_zh',
			title: 'Chinese & Bilingual',
			subtitle: 'Mandarin real-world + ZH-EN code-switching',
			accent: 'sky',
		})
		if (zhCard) cards.push(zhCard)

		// 5. Noise & Hallucination Guard Leader
		const noiseCard = pickRegimeChamp('noise_redline', {
			id: 'best_noise',
			title: 'Noise & Redline Guard',
			subtitle: 'Acoustic stress, telephony & hallucination resistance',
			accent: 'rose',
		})
		if (noiseCard) cards.push(noiseCard)

		// 6. Fastest Throughput Champion
		const speedCands = measuredBase
			.filter((r) => r.medianRtfx !== null)
			.sort((a, b) => (b.medianRtfx ?? 0) - (a.medianRtfx ?? 0))
		const topSpeed = speedCands[0]
		if (topSpeed && topSpeed.medianRtfx !== null) {
			const secondSpeed = speedCands[1]
			cards.push({
				id: 'fastest_batch',
				title: 'Throughput Champion',
				subtitle: 'Highest median real-time decoding speed (RTFx)',
				accent: 'amber',
				providerId: topSpeed.providerId,
				canonicalName: topSpeed.canonicalName,
				vendorId: topSpeed.vendorId,
				vendorName: topSpeed.vendorName,
				primaryMetricLabel: 'Median RTFx',
				primaryMetricValue: `${topSpeed.medianRtfx.toFixed(1)}x`,
				secondaryNote:
					topSpeed.avgUnifiedMerPct !== null
						? `${topSpeed.avgUnifiedMerPct.toFixed(2)}% avg MER · ${topSpeed.priceLabel}`
						: topSpeed.priceLabel,
				runnerUpText:
					secondSpeed && secondSpeed.medianRtfx !== null
						? `vs #2 ${secondSpeed.canonicalName} (${secondSpeed.medianRtfx.toFixed(1)}x)`
						: null,
				runId: topSpeed.bestRunId,
				vocabBoosted: false,
			})
		}
		return cards
	}

	// Streaming track champions
	const measuredStream = baseStandings.filter((r) => r.avgUnifiedMerPct !== null)
	const topStreamAcc = measuredStream[0]
	if (topStreamAcc && topStreamAcc.avgUnifiedMerPct !== null) {
		const second = measuredStream[1]
		cards.push({
			id: 'stream_accuracy',
			title: 'Streaming Accuracy #1',
			subtitle: 'Lowest macro Unified MER on real-time track',
			accent: 'emerald',
			providerId: topStreamAcc.providerId,
			canonicalName: topStreamAcc.canonicalName,
			vendorId: topStreamAcc.vendorId,
			vendorName: topStreamAcc.vendorName,
			primaryMetricLabel: 'Avg Unified MER',
			primaryMetricValue: `${topStreamAcc.avgUnifiedMerPct.toFixed(2)}%`,
			secondaryNote: `${topStreamAcc.evaluatedSuiteCount} suites · ${topStreamAcc.priceLabel}`,
			runnerUpText:
				second && second.avgUnifiedMerPct !== null
					? `vs #2 ${second.canonicalName} (+${(second.avgUnifiedMerPct - topStreamAcc.avgUnifiedMerPct).toFixed(2)}pp)`
					: null,
			runId: topStreamAcc.bestRunId,
			vocabBoosted: false,
		})
	}

	const stableCands = measuredStream
		.filter((r) => r.bestStableP90Ms !== null)
		.sort((a, b) => (a.bestStableP90Ms ?? 99_999) - (b.bestStableP90Ms ?? 99_999))
	if (stableCands[0] && stableCands[0].bestStableP90Ms !== null) {
		const top = stableCands[0]
		const second = stableCands[1]
		cards.push({
			id: 'stream_stable',
			title: 'Lowest Stable P90',
			subtitle: 'Fastest finalization under anti-flicker measurement',
			accent: 'sky',
			providerId: top.providerId,
			canonicalName: top.canonicalName,
			vendorId: top.vendorId,
			vendorName: top.vendorName,
			primaryMetricLabel: 'Best Stable P90',
			primaryMetricValue: `${top.bestStableP90Ms}ms`,
			secondaryNote:
				top.avgUnifiedMerPct !== null ? `${top.avgUnifiedMerPct.toFixed(2)}% avg MER` : '',
			runnerUpText:
				second && second.bestStableP90Ms !== null
					? `vs #2 ${second.canonicalName} (${second.bestStableP90Ms}ms)`
					: null,
			runId: top.bestRunId,
			vocabBoosted: false,
		})
	}

	const ttftCands = measuredStream
		.filter((r) => r.bestTtftP50Ms !== null)
		.sort((a, b) => (a.bestTtftP50Ms ?? 99_999) - (b.bestTtftP50Ms ?? 99_999))
	if (ttftCands[0] && ttftCands[0].bestTtftP50Ms !== null) {
		const top = ttftCands[0]
		const second = ttftCands[1]
		cards.push({
			id: 'stream_ttft',
			title: 'Fastest First Token',
			subtitle: 'Lowest median TTFT after speech onset',
			accent: 'amber',
			providerId: top.providerId,
			canonicalName: top.canonicalName,
			vendorId: top.vendorId,
			vendorName: top.vendorName,
			primaryMetricLabel: 'Best TTFT P50',
			primaryMetricValue: `${top.bestTtftP50Ms}ms`,
			secondaryNote: top.priceLabel,
			runnerUpText:
				second && second.bestTtftP50Ms !== null
					? `vs #2 ${second.canonicalName} (${second.bestTtftP50Ms}ms)`
					: null,
			runId: top.bestRunId,
			vocabBoosted: false,
		})
	}

	const neCands = measuredStream
		.filter((r) => r.avgNePct !== null)
		.sort((a, b) => (a.avgNePct ?? 999) - (b.avgNePct ?? 999))
	const topNe = neCands[0]
	if (topNe && topNe.avgNePct !== null) {
		const second = neCands[1]
		cards.push({
			id: 'stream_stability',
			title: 'Most Stable Partials',
			subtitle: 'Lowest Normalized Erasure (partial flicker rate)',
			accent: 'teal',
			providerId: topNe.providerId,
			canonicalName: topNe.canonicalName,
			vendorId: topNe.vendorId,
			vendorName: topNe.vendorName,
			primaryMetricLabel: 'Avg NE Flicker',
			primaryMetricValue: `${topNe.avgNePct.toFixed(2)}%`,
			secondaryNote: `${topNe.evaluatedSuiteCount} suites`,
			runnerUpText:
				second && second.avgNePct !== null
					? `vs #2 ${second.canonicalName} (${second.avgNePct.toFixed(2)}%)`
					: null,
			runId: topNe.bestRunId,
			vocabBoosted: false,
		})
	}

	return cards
}
