import {
	type DatasetCatalogEntry,
	type EvalMode,
	type ProviderDescriptor,
	type RunSummaryItem,
	type UmerWeightConfig,
	type VocabVersionRecord,
} from '@speedo/shared'

import { type Locale, translate } from '../i18n/index.ts'
import { formatHotwordCapacityShort } from './badge-format.state.ts'
import {
	matchesParamVariantFilter,
	matchesVocabAxis,
	resolvePrimaryMerForConfig,
	type VocabAxisMode,
} from './four-axis.state.ts'
import { computeRevisionLagMs, evaluateRedlines } from './leaderboard-compare.state.ts'
import type { FocusLensId } from './leaderboard-lens.state.ts'
import { resolveModelIdentity } from './model-identity.state.ts'
import { computeModelScorecard } from './model-scorecard.state.ts'
import {
	hasHotwordsConfig,
	matchesVocabFilter,
	type VocabFilterMode,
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
	| `focus_${FocusLensId}`

export type RegimePrimaryMetric = 'mer' | 'false_emission'

export interface OperatingRegimeDefinition {
	id: OperatingRegimeId
	label: string
	shortLabel: string
	description: string
	vocabMode: VocabFilterMode
	datasetIds: readonly string[]
	primaryMetric?: RegimePrimaryMetric
	lensId?: FocusLensId
}

export function getOperatingRegimes(locale: Locale = 'en'): readonly OperatingRegimeDefinition[] {
	return [
		{
			id: 'en_realworld',
			label: translate(locale, 'leaderboard.regime.en_realworld.label'),
			shortLabel: translate(locale, 'leaderboard.regime.en_realworld.short'),
			description: translate(locale, 'leaderboard.regime.en_realworld.desc'),
			vocabMode: 'baseline',
			datasetIds: ['en-realworld-120-v1.0', 'smoke-v1.0'],
		},
		{
			id: 'zh_bilingual',
			label: translate(locale, 'leaderboard.regime.zh_bilingual.label'),
			shortLabel: translate(locale, 'leaderboard.regime.zh_bilingual.short'),
			description: translate(locale, 'leaderboard.regime.zh_bilingual.desc'),
			vocabMode: 'baseline',
			datasetIds: ['zh-realworld-120-v1.0', 'baseline-100-v1.0'],
		},
		{
			id: 'multilingual_global',
			label: translate(locale, 'leaderboard.regime.multilingual_global.label'),
			shortLabel: translate(locale, 'leaderboard.regime.multilingual_global.short'),
			description: translate(locale, 'leaderboard.regime.multilingual_global.desc'),
			vocabMode: 'baseline',
			datasetIds: ['global-open-120-v1.0', 'multilingual-migration-v1.0'],
		},
		{
			id: 'meetings_baseline',
			label: translate(locale, 'leaderboard.regime.meetings_baseline.label'),
			shortLabel: translate(locale, 'leaderboard.regime.meetings_baseline.short'),
			description: translate(locale, 'leaderboard.regime.meetings_baseline.desc'),
			vocabMode: 'baseline',
			datasetIds: ['golden-meetings-v1.0', 'enterprise-core-150-v1.0', 'acs-teams-meetings-v1.0'],
		},
		{
			id: 'meetings_vocab',
			label: translate(locale, 'leaderboard.regime.meetings_vocab.label'),
			shortLabel: translate(locale, 'leaderboard.regime.meetings_vocab.short'),
			description: translate(locale, 'leaderboard.regime.meetings_vocab.desc'),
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
			label: translate(locale, 'leaderboard.regime.noise_redline.label'),
			shortLabel: translate(locale, 'leaderboard.regime.noise_redline.short'),
			description: translate(locale, 'leaderboard.regime.noise_redline.desc'),
			vocabMode: 'baseline',
			datasetIds: ['acoustic-redline-80-v1.0', 'hallucination-earnings-80-v1.0'],
		},
	]
}

export const OPERATING_REGIMES: readonly OperatingRegimeDefinition[] = getOperatingRegimes('en')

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
	provisionalAvgMerPct: number | null
	missingSemCount: number
	pendingSemRunIds: string[]
	usedAudioArbCount: number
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
	medianWfcP50Ms: number | null
	medianStableP50Ms: number | null
	medianRevisionLagP50Ms: number | null
	avgWbeMaeMs: number | null
	avgWts100Pct: number | null
	avgWts50Pct: number | null
	bestStableP90Ms: number | null
	bestTtftP50Ms: number | null
	avgNePct: number | null
	avgFalseEmissionPct: number | null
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
	falseEmissionPct: number | null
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

function medianNonNegative(values: readonly number[]): number | null {
	const sorted = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b)
	if (sorted.length === 0) return null
	const mid = Math.floor(sorted.length / 2)
	const med =
		sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
	return Math.round(med)
}

function isValidCompletedRun(
	item: RunSummaryItem,
	trackMode: EvalMode,
	excluded: Set<string>,
	includeParamVariants = true,
	umerConfig?: UmerWeightConfig,
): boolean {
	if (item.run.mode !== trackMode) return false
	if (excluded.has(item.run.runId)) return false
	if (item.run.status !== 'completed') return false
	if (!item.overall) return false
	if (item.overall.failureRate >= 0.5) return false
	if (!includeParamVariants && !matchesParamVariantFilter(item.run, false)) return false
	const res = resolvePrimaryMerForConfig(item, umerConfig)
	return res.value !== null || res.provisionalEstimate !== null
}

function pickBestRunPerSuite(
	runs: readonly RunSummaryItem[],
	datasets: readonly DatasetCatalogEntry[],
	umerConfig?: UmerWeightConfig,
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
			const aRes = resolvePrimaryMerForConfig(a, umerConfig)
			const bRes = resolvePrimaryMerForConfig(b, umerConfig)
			const aComplete = aRes.value !== null
			const bComplete = bRes.value !== null
			if (aComplete !== bComplete) return aComplete ? -1 : 1
			const aMer = aRes.value ?? aRes.provisionalEstimate ?? Number.POSITIVE_INFINITY
			const bMer = bRes.value ?? bRes.provisionalEstimate ?? Number.POSITIVE_INFINITY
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
	vocabAxisMode?: VocabAxisMode
	activeVocabByDataset?: ReadonlyMap<string, VocabVersionRecord>
	pinnedVocabId?: string | null
	includeParamVariants?: boolean
	umerConfig?: UmerWeightConfig
	rankBy?: RegimePrimaryMetric
	locale?: Locale
}): ModelStandingRow[] {
	const {
		providers,
		datasets,
		runs,
		excludedRunIds,
		trackMode,
		vocabFilter = 'baseline',
		vocabAxisMode,
		activeVocabByDataset,
		pinnedVocabId,
		includeParamVariants = true,
		umerConfig,
		rankBy = 'mer',
		locale = 'en',
	} = params
	const excluded = new Set(excludedRunIds)
	const scopedRuns = filterRunsByDatasets(runs, datasets)
	const eligible = scopedRuns.filter((r) =>
		isValidCompletedRun(r, trackMode, excluded, includeParamVariants, umerConfig),
	)

	const providerMap = new Map(providers.map((p) => [p.providerId, p]))
	const datasetMap = new Map(datasets.map((d) => [d.datasetId, d]))
	const glossaryDatasets = datasets.filter((d) => (d.glossary?.terms.length ?? 0) > 0)
	const glossaryDatasetIds = new Set(glossaryDatasets.map((d) => d.datasetId))
	const effectiveVocabOnly =
		vocabAxisMode === 'active_latest' ||
		vocabAxisMode === 'any_vocab' ||
		(!vocabAxisMode && vocabFilter === 'vocab')
	const useGlossaryScope = effectiveVocabOnly && glossaryDatasets.length > 0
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
			umerConfig,
		)
		baseBestByProvider.set(pid, baseBest)
		for (const [dsId, item] of baseBest.entries()) {
			const mer = resolvePrimaryMerForConfig(item, umerConfig).value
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
		const filteredRuns = modelRuns.filter((r) => {
			if (useGlossaryScope && !glossaryDatasetIds.has(r.run.datasetId)) return false
			if (vocabAxisMode) {
				return matchesVocabAxis(r, vocabAxisMode, activeVocabByDataset, pinnedVocabId)
			}
			return matchesVocabFilter(r.run, vocabFilter)
		})
		const bestBySuite = pickBestRunPerSuite(filteredRuns, activeDatasets, umerConfig)
		const baseBySuite = baseBestByProvider.get(pid) ?? new Map<string, RunSummaryItem>()
		const vocabRunsForPair = modelRuns.filter(
			(r) =>
				(vocabAxisMode === 'active_latest'
					? matchesVocabAxis(r, 'active_latest', activeVocabByDataset)
					: hasHotwordsConfig(r.run)) &&
				(glossaryDatasetIds.size === 0 || glossaryDatasetIds.has(r.run.datasetId)),
		)
		const vocabBySuite = pickBestRunPerSuite(vocabRunsForPair, datasets, umerConfig)

		const suiteItems = [...bestBySuite.values()]
		const uniVals: number[] = []
		const provisionalVals: number[] = []
		const pendingSemRunIds: string[] = []
		let usedAudioArbCount = 0
		const ruleVals: number[] = []
		const semVals: number[] = []
		const cerVals: number[] = []
		const fmtVals: number[] = []
		const score5Vals: number[] = []
		const rtfxVals: number[] = []
		const wfcP50Vals: number[] = []
		const stableP50Vals: number[] = []
		const revisionLagVals: number[] = []
		const wbeVals: number[] = []
		const wts100Vals: number[] = []
		const wts50Vals: number[] = []
		const stableVals: number[] = []
		const ttftVals: number[] = []
		const neVals: number[] = []
		const feVals: number[] = []
		let redlinePassedCount = 0

		let bestSuite: ModelStandingRow['bestSuite'] = null
		let worstSuite: ModelStandingRow['worstSuite'] = null
		let bestRunId: string | null = null
		let bestRunMer = Number.POSITIVE_INFINITY

		const suiteMerMap = new Map<string, number>()

		for (const item of suiteItems) {
			const ov = item.overall
			if (!ov) continue
			const umerRes = resolvePrimaryMerForConfig(item, umerConfig)
			if (umerRes.usedAudioArb) usedAudioArbCount++
			if (umerRes.status === 'missing_dimension' && umerRes.missingDimensions.includes('sem_mer')) {
				pendingSemRunIds.push(item.run.runId)
			}
			if (umerRes.provisionalEstimate !== null) {
				provisionalVals.push(Number((umerRes.provisionalEstimate * 100).toFixed(2)))
			}
			const primary = umerRes.value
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
			} else if (!bestRunId) {
				bestRunId = item.run.runId
			}
			if (umerRes.ruleMer !== null) ruleVals.push(umerRes.ruleMer * 100)
			if (umerRes.semMer !== null) {
				semVals.push(umerRes.semMer * 100)
			}
			if (
				ov.extMetrics?.criticalErrorRate !== null &&
				ov.extMetrics?.criticalErrorRate !== undefined
			) {
				cerVals.push(ov.extMetrics.criticalErrorRate * 100)
			}
			if (ov.fmtMer !== null) fmtVals.push(ov.fmtMer * 100)
			const sc = computeModelScorecard([item], trackMode, locale)
			if (sc.overallScore5 !== null) score5Vals.push(sc.overallScore5)
			const rtfx = ov.rtfxThroughput ?? ov.rtfxSampleP50
			if (rtfx !== null && rtfx > 0) rtfxVals.push(rtfx)
			if (ov.wfcP50Ms !== null && ov.wfcP50Ms >= 0) wfcP50Vals.push(ov.wfcP50Ms)
			if (ov.stableLatencyP50Ms !== null && ov.stableLatencyP50Ms >= 0) {
				stableP50Vals.push(ov.stableLatencyP50Ms)
			}
			const revLag = computeRevisionLagMs(ov.wfcP50Ms, ov.stableLatencyP50Ms)
			if (revLag !== null) revisionLagVals.push(revLag)
			if (ov.extMetrics?.wbeMaeMs !== null && ov.extMetrics?.wbeMaeMs !== undefined) {
				wbeVals.push(ov.extMetrics.wbeMaeMs)
			}
			if (ov.extMetrics?.wtsF1_100ms !== null && ov.extMetrics?.wtsF1_100ms !== undefined) {
				wts100Vals.push(ov.extMetrics.wtsF1_100ms * 100)
			}
			if (ov.extMetrics?.wtsF1_50ms !== null && ov.extMetrics?.wtsF1_50ms !== undefined) {
				wts50Vals.push(ov.extMetrics.wtsF1_50ms * 100)
			}
			if (ov.stableLatencyP90Ms !== null && ov.stableLatencyP90Ms > 0) {
				stableVals.push(ov.stableLatencyP90Ms)
			}
			if (ov.ttftP50Ms !== null && ov.ttftP50Ms > 0) ttftVals.push(ov.ttftP50Ms)
			if (ov.neNormalizedMean !== null) neVals.push(ov.neNormalizedMean * 100)
			if (ov.falseEmissionRate !== null) feVals.push(ov.falseEmissionRate * 100)
			if (evaluateRedlines(item, ov, locale).passed) redlinePassedCount++
		}

		perModelSuiteMers.set(pid, suiteMerMap)

		const baseMers = [...baseBySuite.values()]
			.map((r) => resolvePrimaryMerForConfig(r, umerConfig).value)
			.filter((v): v is number => v !== null)
			.map((v) => v * 100)
		const vocabMers = [...vocabBySuite.values()]
			.map((r) => resolvePrimaryMerForConfig(r, umerConfig).value)
			.filter((v): v is number => v !== null)
			.map((v) => v * 100)

		const pairedBaseMers: number[] = []
		const pairedVocabMers: number[] = []
		const pairedDeltas: number[] = []
		for (const [dsId, vItem] of vocabBySuite.entries()) {
			const bItem = baseBySuite.get(dsId)
			if (!bItem) continue
			if (bItem.run.selectedSamplesSha256 !== vItem.run.selectedSamplesSha256) continue
			const bMer = resolvePrimaryMerForConfig(bItem, umerConfig).value
			const vMer = resolvePrimaryMerForConfig(vItem, umerConfig).value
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
					? translate(locale, 'leaderboard.standings.priceLocal')
					: translate(locale, 'leaderboard.standings.priceHourly', {
							price: hourlyPriceUsd.toFixed(2),
						})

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
			vocabCapShort: provider
				? formatHotwordCapacityShort(provider.capabilities, locale)
				: translate(locale, 'leaderboard.vocab.noVocab'),
			supportsWordTimestamps: provider?.capabilities.supportsWordTimestamps ?? false,
			evaluatedSuiteCount: suiteItems.length,
			totalSuiteCount,
			avgUnifiedMerPct: meanOf(uniVals),
			provisionalAvgMerPct: meanOf(provisionalVals),
			missingSemCount: pendingSemRunIds.length,
			pendingSemRunIds,
			usedAudioArbCount,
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
			medianWfcP50Ms: medianNonNegative(wfcP50Vals),
			medianStableP50Ms: medianNonNegative(stableP50Vals),
			medianRevisionLagP50Ms: medianNonNegative(revisionLagVals),
			avgWbeMaeMs: meanOf(wbeVals),
			avgWts100Pct: meanOf(wts100Vals),
			avgWts50Pct: meanOf(wts50Vals),
			bestStableP90Ms: stableVals.length > 0 ? Math.round(Math.min(...stableVals)) : null,
			bestTtftP50Ms: ttftVals.length > 0 ? Math.round(Math.min(...ttftVals)) : null,
			avgNePct: meanOf(neVals),
			avgFalseEmissionPct: meanOf(feVals),
			redlinePassRatePct:
				suiteItems.length > 0 ? Math.round((redlinePassedCount / suiteItems.length) * 100) : null,
			bestSuite,
			worstSuite,
			bestRunId,
		})
	}

	rawRows.sort((a, b) => {
		if (a.avgUnifiedMerPct === null && b.avgUnifiedMerPct === null) {
			if (a.provisionalAvgMerPct !== null && b.provisionalAvgMerPct !== null) {
				return a.provisionalAvgMerPct - b.provisionalAvgMerPct
			}
			if (a.provisionalAvgMerPct !== null) return -1
			if (b.provisionalAvgMerPct !== null) return 1
			return a.canonicalName.localeCompare(b.canonicalName)
		}
		if (a.avgUnifiedMerPct === null) return 1
		if (b.avgUnifiedMerPct === null) return -1
		if (rankBy === 'false_emission') {
			const aFe = a.avgFalseEmissionPct ?? Number.POSITIVE_INFINITY
			const bFe = b.avgFalseEmissionPct ?? Number.POSITIVE_INFINITY
			if (aFe !== bFe) return aFe - bFe
		}
		if (a.avgUnifiedMerPct !== b.avgUnifiedMerPct) return a.avgUnifiedMerPct - b.avgUnifiedMerPct
		return b.evaluatedSuiteCount - a.evaluatedSuiteCount
	})

	const maxRtfx = Math.max(0, ...rawRows.map((r) => r.medianRtfx ?? 0))
	const measuredRows = rawRows.filter((r) => r.avgUnifiedMerPct !== null)
	const measuredMers = measuredRows
		.map((r) => r.avgUnifiedMerPct)
		.filter((v): v is number => v !== null)
	const cohortBestMer = measuredMers.length > 0 ? Math.min(...measuredMers) : null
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
					label: translate(locale, 'leaderboard.standings.strength.top1Label'),
					detail: translate(locale, 'leaderboard.standings.strength.top1Detail', {
						mer: row.avgUnifiedMerPct.toFixed(2),
						count: row.evaluatedSuiteCount,
					}),
					tone: 'strength',
				})
			} else if (cohortBestMer !== null && row.avgUnifiedMerPct - cohortBestMer <= 1.2) {
				strengths.push({
					label: translate(locale, 'leaderboard.standings.strength.topTierLabel'),
					detail: translate(locale, 'leaderboard.standings.strength.topTierDetail', {
						delta: (row.avgUnifiedMerPct - cohortBestMer).toFixed(2),
						mer: row.avgUnifiedMerPct.toFixed(2),
					}),
					tone: 'strength',
				})
			} else if (cohortBestMer !== null && row.avgUnifiedMerPct - cohortBestMer >= 4.0) {
				weaknesses.push({
					label: translate(locale, 'leaderboard.standings.weakness.higherErrLabel'),
					detail: translate(locale, 'leaderboard.standings.weakness.higherErrDetail', {
						mer: row.avgUnifiedMerPct.toFixed(2),
						delta: (row.avgUnifiedMerPct - cohortBestMer).toFixed(1),
					}),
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
				label: translate(
					locale,
					wonSuites.length > 1
						? 'leaderboard.standings.strength.wonSuiteMany'
						: 'leaderboard.standings.strength.wonSuiteOne',
					{ count: wonSuites.length },
				),
				detail: wonSuites.slice(0, 3).join(', '),
				tone: 'strength',
			})
		}

		// Vocab lift / capability
		if (row.avgVocabLiftPct !== null && row.avgVocabLiftPct <= -0.5) {
			strengths.push({
				label: translate(locale, 'leaderboard.standings.strength.vocabLiftLabel', {
					delta: row.avgVocabLiftPct.toFixed(2),
				}),
				detail: translate(locale, 'leaderboard.standings.strength.vocabLiftDetail', {
					count: row.vocabPairedSuites,
				}),
				tone: 'strength',
			})
		} else if (row.avgVocabLiftPct !== null && row.avgVocabLiftPct >= 0.5) {
			weaknesses.push({
				label: translate(locale, 'leaderboard.standings.weakness.vocabHurtLabel', {
					delta: row.avgVocabLiftPct.toFixed(2),
				}),
				detail: translate(locale, 'leaderboard.standings.weakness.vocabHurtDetail', {
					count: row.vocabPairedSuites,
				}),
				tone: 'weakness',
			})
		} else if (!row.supportsVocab) {
			weaknesses.push({
				label: translate(locale, 'leaderboard.standings.weakness.noVocabLabel'),
				detail: translate(locale, 'leaderboard.standings.weakness.noVocabDetail'),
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
				label: translate(locale, 'leaderboard.standings.weakness.cerLabel', {
					cer: row.avgCerPct.toFixed(1),
				}),
				detail: translate(locale, 'leaderboard.standings.weakness.cerDetail'),
				tone: 'weakness',
			})
		} else if (row.redlinePassRatePct !== null && row.redlinePassRatePct < 75) {
			weaknesses.push({
				label: translate(locale, 'leaderboard.standings.weakness.redlineLabel', {
					pct: row.redlinePassRatePct,
				}),
				detail: translate(locale, 'leaderboard.standings.weakness.redlineDetail'),
				tone: 'weakness',
			})
		}

		// Local / Cost / Speed
		if (row.location === 'local') {
			strengths.push({
				label: translate(locale, 'leaderboard.standings.strength.localLabel'),
				detail:
					row.medianRtfx !== null
						? translate(locale, 'leaderboard.standings.strength.localDetailRtfx', {
								rtfx: row.medianRtfx.toFixed(1),
							})
						: translate(locale, 'leaderboard.standings.strength.localDetailFree'),
				tone: 'strength',
			})
		} else if (row.hourlyPriceUsd !== null && row.hourlyPriceUsd <= 0.2) {
			strengths.push({
				label: translate(locale, 'leaderboard.standings.strength.lowCostLabel', {
					price: row.priceLabel,
				}),
				detail: translate(locale, 'leaderboard.standings.strength.lowCostDetail'),
				tone: 'strength',
			})
		} else if (row.hourlyPriceUsd !== null && row.hourlyPriceUsd >= 0.8) {
			weaknesses.push({
				label: translate(locale, 'leaderboard.standings.weakness.premiumLabel', {
					price: row.priceLabel,
				}),
				detail: translate(locale, 'leaderboard.standings.weakness.premiumDetail'),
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
				label: translate(locale, 'leaderboard.standings.strength.fastRtfxLabel', {
					rtfx: row.medianRtfx.toFixed(0),
				}),
				detail: translate(locale, 'leaderboard.standings.strength.fastRtfxDetail'),
				tone: 'strength',
			})
		} else if (trackMode === 'batch' && row.medianRtfx !== null && row.medianRtfx < 12) {
			weaknesses.push({
				label: translate(locale, 'leaderboard.standings.weakness.slowRtfxLabel', {
					rtfx: row.medianRtfx.toFixed(1),
				}),
				detail: translate(locale, 'leaderboard.standings.weakness.slowRtfxDetail'),
				tone: 'weakness',
			})
		}

		if (trackMode === 'batch' && row.avgWbeMaeMs !== null) {
			if (row.avgWbeMaeMs <= 110 && strengths.length < 3) {
				strengths.push({
					label: translate(locale, 'leaderboard.standings.strength.tightTimestampsLabel', {
						ms: Math.round(row.avgWbeMaeMs),
					}),
					detail: translate(locale, 'leaderboard.standings.strength.tightTimestampsDetail'),
					tone: 'strength',
				})
			} else if (row.avgWbeMaeMs >= 200 && weaknesses.length < 3) {
				weaknesses.push({
					label: translate(locale, 'leaderboard.standings.weakness.looseTimestampsLabel', {
						ms: Math.round(row.avgWbeMaeMs),
					}),
					detail: translate(locale, 'leaderboard.standings.weakness.looseTimestampsDetail'),
					tone: 'weakness',
				})
			}
		}

		if (
			row.redlinePassRatePct === 100 &&
			row.evaluatedSuiteCount >= 3 &&
			!highCer &&
			strengths.length < 3
		) {
			strengths.push({
				label: translate(locale, 'leaderboard.standings.strength.redlinePassLabel'),
				detail: translate(locale, 'leaderboard.standings.strength.redlinePassDetail'),
				tone: 'strength',
			})
		}

		// Worst suite gap warning
		if (row.worstSuite && weaknesses.length < 3) {
			const suiteBest = suiteBestBaselineMer.get(row.worstSuite.datasetId)
			if (suiteBest && row.worstSuite.merPct - suiteBest.merPct >= 3.0) {
				weaknesses.push({
					label: translate(locale, 'leaderboard.standings.weakness.weakSuiteLabel', {
						suite: conciseSuitePillName(
							row.worstSuite.datasetId,
							datasetMap.get(row.worstSuite.datasetId)?.name,
						),
					}),
					detail: translate(locale, 'leaderboard.standings.weakness.weakSuiteDetail', {
						mer: row.worstSuite.merPct.toFixed(1),
						delta: (row.worstSuite.merPct - suiteBest.merPct).toFixed(1),
					}),
					tone: 'weakness',
				})
			}
		}

		// Streaming-specific signals
		if (trackMode === 'streaming') {
			if (row.bestTtftP50Ms !== null && row.bestTtftP50Ms <= 450 && strengths.length < 3) {
				strengths.push({
					label: translate(locale, 'leaderboard.standings.strength.ttftLabel', {
						ms: row.bestTtftP50Ms,
					}),
					detail: translate(locale, 'leaderboard.standings.strength.ttftDetail'),
					tone: 'strength',
				})
			}
			if (
				row.medianRevisionLagP50Ms !== null &&
				row.medianRevisionLagP50Ms <= 150 &&
				strengths.length < 3
			) {
				strengths.push({
					label: translate(locale, 'leaderboard.standings.strength.lowRevLagLabel', {
						ms: row.medianRevisionLagP50Ms,
					}),
					detail: translate(locale, 'leaderboard.standings.strength.lowRevLagDetail'),
					tone: 'strength',
				})
			} else if (
				row.medianRevisionLagP50Ms !== null &&
				row.medianRevisionLagP50Ms >= 800 &&
				weaknesses.length < 3
			) {
				weaknesses.push({
					label: translate(locale, 'leaderboard.standings.weakness.highRevLagLabel', {
						ms: row.medianRevisionLagP50Ms,
					}),
					detail: translate(locale, 'leaderboard.standings.weakness.highRevLagDetail'),
					tone: 'weakness',
				})
			}
			if (row.avgNePct !== null && row.avgNePct >= 15 && weaknesses.length < 3) {
				weaknesses.push({
					label: translate(locale, 'leaderboard.standings.weakness.flickerLabel', {
						pct: row.avgNePct.toFixed(1),
					}),
					detail: translate(locale, 'leaderboard.standings.weakness.flickerDetail'),
					tone: 'weakness',
				})
			}
		}

		// Assign concise Role Tag
		let roleTag: string
		if (row.evaluatedSuiteCount === 0) {
			roleTag = translate(locale, 'leaderboard.standings.role.notEvaluated')
		} else if (trackMode === 'streaming') {
			roleTag = translate(
				locale,
				rank === 1
					? 'leaderboard.standings.role.topStreamer'
					: 'leaderboard.standings.role.realtimeTrack',
			)
		} else if (rank === 1) {
			roleTag = translate(
				locale,
				row.location === 'local'
					? 'leaderboard.standings.role.localTop1'
					: 'leaderboard.standings.role.overallTop1',
			)
		} else if (row.location === 'local' && row.medianRtfx !== null && row.medianRtfx >= 60) {
			roleTag = translate(locale, 'leaderboard.standings.role.localSpeedster')
		} else if (row.location === 'local') {
			roleTag = translate(locale, 'leaderboard.standings.role.bestLocalValue')
		} else if (row.avgVocabLiftPct !== null && row.avgVocabLiftPct <= -1.0) {
			roleTag = translate(locale, 'leaderboard.standings.role.vocabPowerhouse')
		} else if (row.hourlyPriceUsd !== null && row.hourlyPriceUsd <= 0.2) {
			roleTag = translate(locale, 'leaderboard.standings.role.lowCostCloud')
		} else if (row.supportsVocab && row.vocabCapShort.includes('10k')) {
			roleTag = translate(locale, 'leaderboard.standings.role.enterprise10kVocab')
		} else {
			roleTag = translate(locale, 'leaderboard.standings.role.balancedCloud')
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
	regimes?: readonly OperatingRegimeDefinition[]
	umerConfig?: UmerWeightConfig
	includeParamVariants?: boolean
	locale?: Locale
}): OperatingRegimeMatrix {
	const {
		providers,
		datasets,
		runs,
		excludedRunIds,
		trackMode,
		regimes: regimeOverride,
		umerConfig,
		includeParamVariants = true,
		locale = 'en',
	} = params
	const excluded = new Set(excludedRunIds)
	const eligible = filterRunsByDatasets(runs, datasets).filter((r) =>
		isValidCompletedRun(r, trackMode, excluded, includeParamVariants, umerConfig),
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
	const localizedRegimes = regimeOverride ? [...regimeOverride] : getOperatingRegimes(locale)
	const activeRegimes = localizedRegimes.filter((reg) =>
		reg.datasetIds.some((id) => catalogIds.has(id)),
	)
	const regimes = activeRegimes.length > 0 ? activeRegimes : [...localizedRegimes]

	type RawCell = {
		merPct: number
		fePct: number | null
		suiteCount: number
		bestRunId: string
		hasVocab: boolean
	}
	const rankValue = (reg: OperatingRegimeDefinition, entry: RawCell): number =>
		reg.primaryMetric === 'false_emission' && entry.fePct !== null ? entry.fePct : entry.merPct

	const rawCellMap = new Map<string, Map<OperatingRegimeId, RawCell>>()

	for (const pid of providerIds) {
		const modelRuns = eligibleByProvider.get(pid) ?? []
		const map = new Map<OperatingRegimeId, RawCell>()
		for (const reg of regimes) {
			const regRuns = modelRuns.filter(
				(r) => reg.datasetIds.includes(r.run.datasetId) && matchesVocabFilter(r.run, reg.vocabMode),
			)
			const bestBySuite = pickBestRunPerSuite(regRuns, datasets, umerConfig)
			const mers: number[] = []
			const fes: number[] = []
			let bestRunId = ''
			let bestRunMer = Number.POSITIVE_INFINITY
			let anyVocab = false
			for (const item of bestBySuite.values()) {
				const m = resolvePrimaryMerForConfig(item, umerConfig).value
				if (m === null) continue
				const pct = m * 100
				mers.push(pct)
				const fe = item.overall?.falseEmissionRate ?? null
				if (fe !== null) fes.push(fe * 100)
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
					fePct: meanOf(fes),
					suiteCount: mers.length,
					bestRunId,
					hasVocab: anyVocab,
				})
			}
		}
		rawCellMap.set(pid, map)
	}

	const regimeBounds = new Map<OperatingRegimeId, { min: number; max: number }>()
	for (const reg of regimes) {
		const vals: number[] = []
		for (const m of rawCellMap.values()) {
			const entry = m.get(reg.id)
			if (entry) vals.push(rankValue(reg, entry))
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
					falseEmissionPct: null,
					displayValue: unsupported ? 'N/A' : '—',
					subLabel: unsupported ? translate(locale, 'leaderboard.vocab.noVocab') : null,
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
			const value = rankValue(reg, entry)
			const feFirst = reg.primaryMetric === 'false_emission' && entry.fePct !== null
			let heat: number | null = null
			let isBest = false
			if (bounds) {
				const span = bounds.max - bounds.min
				heat = span <= 0 ? 0.1 : Number(((value - bounds.min) / span).toFixed(3))
				isBest = Math.abs(value - bounds.min) < 0.005
			}
			cells[reg.id] = {
				regimeId: reg.id,
				providerId: pid,
				status: 'measured',
				merPct: entry.merPct,
				falseEmissionPct: entry.fePct,
				displayValue: `${value.toFixed(1)}%`,
				subLabel: feFirst
					? translate(locale, 'leaderboard.matrix.merSub', { pct: entry.merPct.toFixed(1) })
					: translate(locale, 'leaderboard.matrix.suiteCountShort', {
							count: entry.suiteCount,
						}),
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
	umerConfig?: UmerWeightConfig
	includeParamVariants?: boolean
	locale?: Locale
}): ScenarioChampionCard[] {
	const {
		providers,
		datasets,
		runs,
		excludedRunIds,
		trackMode,
		umerConfig,
		includeParamVariants = true,
		locale = 'en',
	} = params
	const baseStandings = buildModelStandings({
		providers,
		datasets,
		runs,
		excludedRunIds,
		trackMode,
		vocabFilter: 'baseline',
		umerConfig,
		includeParamVariants,
		locale,
	})
	const vocabStandings = buildModelStandings({
		providers,
		datasets,
		runs,
		excludedRunIds,
		trackMode,
		vocabFilter: 'vocab',
		umerConfig,
		includeParamVariants,
		locale,
	})
	const regimeMatrix = buildOperatingRegimeMatrix({
		providers,
		datasets,
		runs,
		excludedRunIds,
		trackMode,
		umerConfig,
		includeParamVariants,
		locale,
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
				? translate(locale, 'leaderboard.champions.runnerUpMer', {
						name: second.row.canonicalName,
						delta: (second.cell.merPct - top.cell.merPct).toFixed(1),
					})
				: null
		return {
			...meta,
			providerId: top.row.providerId,
			canonicalName: top.row.canonicalName,
			vendorId: top.row.vendorId,
			vendorName: top.row.vendorName,
			primaryMetricLabel: translate(locale, 'leaderboard.champions.metric.unifiedMer'),
			primaryMetricValue: `${top.cell.merPct.toFixed(2)}%`,
			secondaryNote: translate(
				locale,
				top.cell.suiteCount > 1
					? 'leaderboard.champions.suitesMeasuredMany'
					: 'leaderboard.champions.suitesMeasuredOne',
				{ count: top.cell.suiteCount },
			),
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
				title: translate(locale, 'leaderboard.champions.overall.title'),
				subtitle: translate(locale, 'leaderboard.champions.overall.subtitle'),
				accent: 'emerald',
				providerId: topBase.providerId,
				canonicalName: topBase.canonicalName,
				vendorId: topBase.vendorId,
				vendorName: topBase.vendorName,
				primaryMetricLabel: translate(locale, 'leaderboard.champions.metric.avgUnifiedMer'),
				primaryMetricValue: `${topBase.avgUnifiedMerPct.toFixed(2)}%`,
				secondaryNote: translate(locale, 'leaderboard.champions.overall.note', {
					count: topBase.evaluatedSuiteCount,
					price: topBase.priceLabel,
				}),
				runnerUpText:
					second && second.avgUnifiedMerPct !== null
						? translate(locale, 'leaderboard.champions.runnerUpMer', {
								name: second.canonicalName,
								delta: (second.avgUnifiedMerPct - topBase.avgUnifiedMerPct).toFixed(2),
							})
						: null,
				runId: topBase.bestRunId,
				vocabBoosted: false,
			})
		}

		// 2. Best with Vocabulary (+Glossary)
		const vocabRegimeCard = pickRegimeChamp('meetings_vocab', {
			id: 'best_vocab',
			title: translate(locale, 'leaderboard.champions.vocab.title'),
			subtitle: translate(locale, 'leaderboard.champions.vocab.subtitle'),
			accent: 'violet',
		})
		if (vocabRegimeCard) {
			const st = vocabStandings.find((s) => s.providerId === vocabRegimeCard.providerId)
			if (st?.avgVocabLiftPct !== null && st?.avgVocabLiftPct !== undefined) {
				const sign = st.avgVocabLiftPct > 0 ? '+' : ''
				vocabRegimeCard.secondaryNote = translate(locale, 'leaderboard.champions.vocab.note', {
					sign,
					delta: st.avgVocabLiftPct.toFixed(2),
				})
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
				title: translate(locale, 'leaderboard.champions.local.title'),
				subtitle: translate(locale, 'leaderboard.champions.local.subtitle'),
				accent: 'teal',
				providerId: topLocal.providerId,
				canonicalName: topLocal.canonicalName,
				vendorId: topLocal.vendorId,
				vendorName: topLocal.vendorName,
				primaryMetricLabel: translate(locale, 'leaderboard.champions.metric.avgUnifiedMer'),
				primaryMetricValue: `${topLocal.avgUnifiedMerPct.toFixed(2)}%`,
				secondaryNote:
					topLocal.medianRtfx !== null
						? translate(locale, 'leaderboard.champions.local.noteRtfx', {
								rtfx: topLocal.medianRtfx.toFixed(1),
								count: topLocal.evaluatedSuiteCount,
							})
						: translate(locale, 'leaderboard.champions.local.noteOffline', {
								count: topLocal.evaluatedSuiteCount,
							}),
				runnerUpText:
					secondLocal && secondLocal.avgUnifiedMerPct !== null
						? translate(locale, 'leaderboard.champions.runnerUpMer', {
								name: secondLocal.canonicalName,
								delta: (secondLocal.avgUnifiedMerPct - topLocal.avgUnifiedMerPct).toFixed(2),
							})
						: null,
				runId: topLocal.bestRunId,
				vocabBoosted: false,
			})
		}

		// 4. Chinese & Bilingual Leader
		const zhCard = pickRegimeChamp('zh_bilingual', {
			id: 'best_zh',
			title: translate(locale, 'leaderboard.champions.zh.title'),
			subtitle: translate(locale, 'leaderboard.champions.zh.subtitle'),
			accent: 'sky',
		})
		if (zhCard) cards.push(zhCard)

		// 5. Noise & Hallucination Guard Leader
		const noiseCard = pickRegimeChamp('noise_redline', {
			id: 'best_noise',
			title: translate(locale, 'leaderboard.champions.noise.title'),
			subtitle: translate(locale, 'leaderboard.champions.noise.subtitle'),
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
				title: translate(locale, 'leaderboard.champions.fastest.title'),
				subtitle: translate(locale, 'leaderboard.champions.fastest.subtitle'),
				accent: 'amber',
				providerId: topSpeed.providerId,
				canonicalName: topSpeed.canonicalName,
				vendorId: topSpeed.vendorId,
				vendorName: topSpeed.vendorName,
				primaryMetricLabel: translate(locale, 'leaderboard.champions.metric.medianRtfx'),
				primaryMetricValue: `${topSpeed.medianRtfx.toFixed(1)}x`,
				secondaryNote:
					topSpeed.avgUnifiedMerPct !== null
						? translate(locale, 'leaderboard.champions.fastest.noteMer', {
								mer: topSpeed.avgUnifiedMerPct.toFixed(2),
								price: topSpeed.priceLabel,
							})
						: topSpeed.priceLabel,
				runnerUpText:
					secondSpeed && secondSpeed.medianRtfx !== null
						? translate(locale, 'leaderboard.champions.runnerUpSpeed', {
								name: secondSpeed.canonicalName,
								val: `${secondSpeed.medianRtfx.toFixed(1)}x`,
							})
						: null,
				runId: topSpeed.bestRunId,
				vocabBoosted: false,
			})
		}

		// 7. Tightest Word Timestamps Champion (WBE MAE)
		const wbeCands = measuredBase
			.filter((r) => r.avgWbeMaeMs !== null)
			.sort((a, b) => (a.avgWbeMaeMs ?? 99_999) - (b.avgWbeMaeMs ?? 99_999))
		const topWbe = wbeCands[0]
		if (topWbe && topWbe.avgWbeMaeMs !== null) {
			const secondWbe = wbeCands[1]
			cards.push({
				id: 'best_timestamps',
				title: translate(locale, 'leaderboard.champions.timestamps.title'),
				subtitle: translate(locale, 'leaderboard.champions.timestamps.subtitle'),
				accent: 'sky',
				providerId: topWbe.providerId,
				canonicalName: topWbe.canonicalName,
				vendorId: topWbe.vendorId,
				vendorName: topWbe.vendorName,
				primaryMetricLabel: translate(locale, 'leaderboard.champions.metric.wbeMae'),
				primaryMetricValue: `${topWbe.avgWbeMaeMs.toFixed(0)}ms`,
				secondaryNote:
					topWbe.avgWts100Pct !== null
						? translate(locale, 'leaderboard.champions.timestamps.noteWts', {
								wts: topWbe.avgWts100Pct.toFixed(1),
							})
						: translate(
								locale,
								topWbe.evaluatedSuiteCount > 1
									? 'leaderboard.champions.suitesMeasuredMany'
									: 'leaderboard.champions.suitesMeasuredOne',
								{ count: topWbe.evaluatedSuiteCount },
							),
				runnerUpText:
					secondWbe && secondWbe.avgWbeMaeMs !== null
						? translate(locale, 'leaderboard.champions.runnerUpSpeed', {
								name: secondWbe.canonicalName,
								val: `${secondWbe.avgWbeMaeMs.toFixed(0)}ms`,
							})
						: null,
				runId: topWbe.bestRunId,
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
			title: translate(locale, 'leaderboard.champions.streamAcc.title'),
			subtitle: translate(locale, 'leaderboard.champions.streamAcc.subtitle'),
			accent: 'emerald',
			providerId: topStreamAcc.providerId,
			canonicalName: topStreamAcc.canonicalName,
			vendorId: topStreamAcc.vendorId,
			vendorName: topStreamAcc.vendorName,
			primaryMetricLabel: translate(locale, 'leaderboard.champions.metric.avgUnifiedMer'),
			primaryMetricValue: `${topStreamAcc.avgUnifiedMerPct.toFixed(2)}%`,
			secondaryNote: translate(locale, 'leaderboard.champions.overall.note', {
				count: topStreamAcc.evaluatedSuiteCount,
				price: topStreamAcc.priceLabel,
			}),
			runnerUpText:
				second && second.avgUnifiedMerPct !== null
					? translate(locale, 'leaderboard.champions.runnerUpMer', {
							name: second.canonicalName,
							delta: (second.avgUnifiedMerPct - topStreamAcc.avgUnifiedMerPct).toFixed(2),
						})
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
			title: translate(locale, 'leaderboard.champions.streamStable.title'),
			subtitle: translate(locale, 'leaderboard.champions.streamStable.subtitle'),
			accent: 'sky',
			providerId: top.providerId,
			canonicalName: top.canonicalName,
			vendorId: top.vendorId,
			vendorName: top.vendorName,
			primaryMetricLabel: translate(locale, 'leaderboard.champions.metric.bestStableP90'),
			primaryMetricValue: `${top.bestStableP90Ms}ms`,
			secondaryNote:
				top.avgUnifiedMerPct !== null
					? translate(locale, 'leaderboard.champions.streamStable.noteMer', {
							mer: top.avgUnifiedMerPct.toFixed(2),
						})
					: '',
			runnerUpText:
				second && second.bestStableP90Ms !== null
					? translate(locale, 'leaderboard.champions.runnerUpSpeed', {
							name: second.canonicalName,
							val: `${second.bestStableP90Ms}ms`,
						})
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
			title: translate(locale, 'leaderboard.champions.streamTtft.title'),
			subtitle: translate(locale, 'leaderboard.champions.streamTtft.subtitle'),
			accent: 'amber',
			providerId: top.providerId,
			canonicalName: top.canonicalName,
			vendorId: top.vendorId,
			vendorName: top.vendorName,
			primaryMetricLabel: translate(locale, 'leaderboard.champions.metric.bestTtftP50'),
			primaryMetricValue: `${top.bestTtftP50Ms}ms`,
			secondaryNote: top.priceLabel,
			runnerUpText:
				second && second.bestTtftP50Ms !== null
					? translate(locale, 'leaderboard.champions.runnerUpSpeed', {
							name: second.canonicalName,
							val: `${second.bestTtftP50Ms}ms`,
						})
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
			title: translate(locale, 'leaderboard.champions.streamNe.title'),
			subtitle: translate(locale, 'leaderboard.champions.streamNe.subtitle'),
			accent: 'teal',
			providerId: topNe.providerId,
			canonicalName: topNe.canonicalName,
			vendorId: topNe.vendorId,
			vendorName: topNe.vendorName,
			primaryMetricLabel: translate(locale, 'leaderboard.champions.metric.avgNeFlicker'),
			primaryMetricValue: `${topNe.avgNePct.toFixed(2)}%`,
			secondaryNote: translate(locale, 'leaderboard.champions.streamNe.note', {
				count: topNe.evaluatedSuiteCount,
			}),
			runnerUpText:
				second && second.avgNePct !== null
					? translate(locale, 'leaderboard.champions.runnerUpSpeed', {
							name: second.canonicalName,
							val: `${second.avgNePct.toFixed(2)}%`,
						})
					: null,
			runId: topNe.bestRunId,
			vocabBoosted: false,
		})
	}

	const revLagCands = measuredStream
		.filter((r) => r.medianRevisionLagP50Ms !== null)
		.sort((a, b) => (a.medianRevisionLagP50Ms ?? 99_999) - (b.medianRevisionLagP50Ms ?? 99_999))
	const topRevLag = revLagCands[0]
	if (topRevLag && topRevLag.medianRevisionLagP50Ms !== null) {
		const second = revLagCands[1]
		cards.push({
			id: 'stream_revision_lag',
			title: translate(locale, 'leaderboard.champions.streamRevLag.title'),
			subtitle: translate(locale, 'leaderboard.champions.streamRevLag.subtitle'),
			accent: 'violet',
			providerId: topRevLag.providerId,
			canonicalName: topRevLag.canonicalName,
			vendorId: topRevLag.vendorId,
			vendorName: topRevLag.vendorName,
			primaryMetricLabel: translate(locale, 'leaderboard.champions.metric.revisionLagP50'),
			primaryMetricValue: `+${topRevLag.medianRevisionLagP50Ms}ms`,
			secondaryNote: translate(locale, 'leaderboard.champions.streamRevLag.note', {
				wfc: topRevLag.medianWfcP50Ms !== null ? `${topRevLag.medianWfcP50Ms}ms` : '—',
				stable: topRevLag.medianStableP50Ms !== null ? `${topRevLag.medianStableP50Ms}ms` : '—',
			}),
			runnerUpText:
				second && second.medianRevisionLagP50Ms !== null
					? translate(locale, 'leaderboard.champions.runnerUpSpeed', {
							name: second.canonicalName,
							val: `+${second.medianRevisionLagP50Ms}ms`,
						})
					: null,
			runId: topRevLag.bestRunId,
			vocabBoosted: false,
		})
	}

	return cards
}
