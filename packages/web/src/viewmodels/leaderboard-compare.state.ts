import {
	buildDimensionsFromSliceAggregate,
	classifyRunHealth,
	computeWeightedUmer,
	DEFAULT_UMER_WEIGHT_CONFIG,
	type EvalMode,
	type HotwordSource,
	type RunHealthStatus,
	type RunSummaryItem,
	type SampleDiffOutcome,
	type SliceAggregateRecord,
	type UmerWeightConfig,
	type VocabProvenance,
	type VocabVersionRecord,
	type WeightedUmerResult,
} from '@speedo/shared'

import { type Locale, type MessageKey, translate } from '../i18n/index.ts'
import {
	getRunModelParamsInfo,
	matchesParamVariantFilter,
	matchesVocabAxis,
	resolvePrimaryMerForConfig,
	type VocabAxisMode,
} from './four-axis.state.ts'
import { resolveModelIdentity } from './model-identity.state.ts'
import {
	type AsrScoreDimensionId,
	buildScorecardRadarData,
	computeRunScorecard,
} from './model-scorecard.state.ts'
import { getRunVocabInfo, matchesVocabFilter, type VocabFilterMode } from './run-identity.state.ts'

export type MetricTrack = 'normalized' | 'formatted'
export type LeaderboardScope = 'all' | 'best_per_model' | 'latest_per_model'
export type LeaderboardXMetric = 'decode_cost' | 'hourly_price' | 'stable_p90' | 'ttft_p50'
export type FrontierScaleMode = 'focused' | 'full'

export interface FrontierAxisRange {
	domain: [number, number]
	clampMax: number | null
	clippedCount: number
	median: number | null
}

export interface LeaderboardFilterSummary {
	datasets: string[]
	providers: Array<{ providerId: string; count: number }>
	totalInTrack: number
}

export interface RedlineCheckResult {
	passed: boolean
	reasons: string[]
}

export function computeRevisionLagMs(
	wfcMs: number | null | undefined,
	stableMs: number | null | undefined,
): number | null {
	if (
		wfcMs === null ||
		wfcMs === undefined ||
		stableMs === null ||
		stableMs === undefined ||
		!Number.isFinite(wfcMs) ||
		!Number.isFinite(stableMs)
	) {
		return null
	}
	return Math.max(0, Math.round(stableMs - wfcMs))
}

export interface LeaderboardRow {
	runId: string
	providerId: string
	vendorId: string
	displayName: string
	mode: EvalMode
	datasetId: string
	groupId: string | null
	sampleCount: number
	merPct: number | null
	overallScore5: number | null
	normMerPct: number | null
	semMerPct: number | null
	unifiedMerPct: number | null
	provisionalMerPct: number | null
	umerStatus: WeightedUmerResult['status']
	missingDimensions: string[]
	usedAudioArb: boolean
	health: RunHealthStatus
	modelParamsLabel: string
	isDefaultParams: boolean
	criticalErrorRatePct: number | null
	semanticStatus: 'completed' | 'pending'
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
	hourlyPriceUsd: number | null
	ttftP50Ms: number | null
	ttftP90Ms: number | null
	wfcP50Ms: number | null
	wfcP90Ms: number | null
	stableLatencyP50Ms: number | null
	stableLatencyP90Ms: number | null
	revisionLagP50Ms: number | null
	revisionLagP90Ms: number | null
	wbeMaeMs: number | null
	wtsF1_100msPct: number | null
	wtsF1_50msPct: number | null
	endpointP50Ms: number | null
	neMean: number | null
	prematureCutoffPct: number | null
	paretoX: number | null
	isParetoOptimal: boolean
	redline: RedlineCheckResult
	hasVocab: boolean
	hotwordCount: number
	hotwordSource: HotwordSource
	vocabShortLabel: string
	vocabId: string
	vocabVersionLabel: string | null
	vocabIsActive: boolean
	vocabProvenance: VocabProvenance
	bWerPct: number | null
	uWerPct: number | null
	startedAt: string
}

export function evaluateRedlines(
	runSummary: RunSummaryItem,
	overall: SliceAggregateRecord | null,
	locale: Locale = 'en',
): RedlineCheckResult {
	const reasons: string[] = []
	if (runSummary.run.status === 'harness_saturated') {
		reasons.push(translate(locale, 'leaderboard.redline.harnessSaturated'))
	} else if (runSummary.run.status === 'failed' || runSummary.run.status === 'aborted') {
		reasons.push(translate(locale, 'leaderboard.redline.status', { status: runSummary.run.status }))
	}

	if (overall) {
		if (overall.failureRate > 0.005) {
			reasons.push(
				translate(locale, 'leaderboard.redline.failureRate', {
					pct: (overall.failureRate * 100).toFixed(1),
				}),
			)
		}
		if (overall.falseEmissionRate !== null && overall.falseEmissionRate > 0) {
			reasons.push(
				translate(locale, 'leaderboard.redline.falseEmission', {
					pct: (overall.falseEmissionRate * 100).toFixed(1),
				}),
			)
		}
		if (overall.loopingRate !== null && overall.loopingRate > 0) {
			reasons.push(
				translate(locale, 'leaderboard.redline.looping', {
					pct: (overall.loopingRate * 100).toFixed(1),
				}),
			)
		}
		if (overall.prematureCutoffRate !== null && overall.prematureCutoffRate > 0.02) {
			reasons.push(
				translate(locale, 'leaderboard.redline.cutoff', {
					pct: (overall.prematureCutoffRate * 100).toFixed(1),
				}),
			)
		}
		if (runSummary.run.mode === 'streaming') {
			if (overall.neNormalizedMean !== null && overall.neNormalizedMean > 0.25) {
				reasons.push(
					translate(locale, 'leaderboard.redline.flickerNe', {
						pct: (overall.neNormalizedMean * 100).toFixed(1),
					}),
				)
			}
			if (overall.endpointP95Ms !== null && overall.endpointP95Ms > 1800) {
				reasons.push(
					translate(locale, 'leaderboard.redline.endpointP95', {
						ms: Math.round(overall.endpointP95Ms),
					}),
				)
			}
		}
	}

	return {
		passed: reasons.length === 0,
		reasons,
	}
}

export function summarizeLeaderboardFilterOptions(
	runs: readonly RunSummaryItem[],
	mode: EvalMode,
): LeaderboardFilterSummary {
	const datasets = new Set<string>()
	const providerCounts = new Map<string, number>()
	let totalInTrack = 0
	for (const item of runs) {
		if (item.run.mode !== mode) continue
		totalInTrack += 1
		datasets.add(item.run.datasetId)
		providerCounts.set(item.run.providerId, (providerCounts.get(item.run.providerId) ?? 0) + 1)
	}
	return {
		datasets: [...datasets].sort(),
		providers: [...providerCounts.entries()]
			.map(([providerId, count]) => ({ providerId, count }))
			.sort((a, b) => b.count - a.count || a.providerId.localeCompare(b.providerId)),
		totalInTrack,
	}
}

export function buildLeaderboardRows(params: {
	runs: readonly RunSummaryItem[]
	mode: EvalMode
	track: MetricTrack
	datasetId?: string
	sliceKey?: string
	providerIds?: readonly string[]
	scope?: LeaderboardScope
	minSamples?: number
	redlineOnly?: boolean
	excludedRunIds?: readonly string[]
	hideExcluded?: boolean
	vocabFilter?: VocabFilterMode
	vocabAxisMode?: VocabAxisMode
	activeVocabByDataset?: ReadonlyMap<string, VocabVersionRecord>
	pinnedVocabId?: string | null
	includeParamVariants?: boolean
	umerConfig?: UmerWeightConfig
	xMetric?: LeaderboardXMetric
	providerPricingMap?: Readonly<Record<string, number>>
	locale?: Locale
}): LeaderboardRow[] {
	const targetSlice = params.sliceKey && params.sliceKey !== 'ALL' ? params.sliceKey : 'ALL'
	const selectedProviders =
		params.providerIds && params.providerIds.length > 0 ? new Set(params.providerIds) : null
	const excludedSet =
		params.hideExcluded && params.excludedRunIds && params.excludedRunIds.length > 0
			? new Set(params.excludedRunIds)
			: null
	const minSamples = params.minSamples ?? 0
	const xMetric: LeaderboardXMetric =
		params.xMetric ?? (params.mode === 'batch' ? 'decode_cost' : 'stable_p90')

	const filtered = params.runs.filter((item) => {
		if (item.run.mode !== params.mode) return false
		if (params.datasetId && params.datasetId !== 'all' && item.run.datasetId !== params.datasetId) {
			return false
		}
		if (selectedProviders && !selectedProviders.has(item.run.providerId)) {
			return false
		}
		if (excludedSet?.has(item.run.runId)) {
			return false
		}
		if (params.includeParamVariants === false && !matchesParamVariantFilter(item.run, false)) {
			return false
		}
		if (params.vocabAxisMode) {
			if (
				!matchesVocabAxis(
					item,
					params.vocabAxisMode,
					params.activeVocabByDataset,
					params.pinnedVocabId,
				)
			) {
				return false
			}
		} else if (!matchesVocabFilter(item.run, params.vocabFilter)) {
			return false
		}
		return true
	})

	let rows: LeaderboardRow[] = filtered.map((item) => {
		const sliceAgg = item.slices.find((s) => s.sliceKey === targetSlice) ?? item.overall
		const overall = item.overall
		const effectiveUmerCfg: UmerWeightConfig = params.umerConfig ?? {
			...DEFAULT_UMER_WEIGHT_CONFIG,
			missingPolicy: 'provisional',
		}
		const umerRes =
			targetSlice === 'ALL'
				? resolvePrimaryMerForConfig(item, params.umerConfig)
				: (() => {
						const dims = buildDimensionsFromSliceAggregate(sliceAgg, item.run.normalizerVersion)
						const u = computeWeightedUmer(dims, effectiveUmerCfg)
						return {
							value: u.value,
							provisionalEstimate: u.provisionalEstimate,
							status: u.status,
							missingDimensions: u.missingDimensions,
							ruleMer: sliceAgg?.normMer ?? null,
							semMer: sliceAgg?.extMetrics?.semMer ?? null,
							usedAudioArb: u.appliedTerms.some(
								(t) => t.dimensionId === 'sem_mer' && t.usedAudioArb === true,
							),
						}
					})()
		const semMerVal = umerRes.semMer
		const unifiedMerVal = umerRes.value
		const merVal =
			params.track === 'formatted'
				? (sliceAgg?.fmtMer ?? null)
				: params.umerConfig
					? unifiedMerVal
					: (unifiedMerVal ?? sliceAgg?.normMer ?? null)
		const rtfx = sliceAgg?.rtfxThroughput ?? overall?.rtfxThroughput ?? null
		const decodeCostMsPerSec = rtfx && rtfx > 0 ? Number((1000 / rtfx).toFixed(1)) : null
		const hourlyPriceUsd =
			params.providerPricingMap?.[item.run.providerId] ??
			item.provider?.pricing.ratePerHourUsd ??
			null
		const ttftP50Ms = sliceAgg?.ttftP50Ms ?? overall?.ttftP50Ms ?? null
		const stableLatencyP90Ms = sliceAgg?.stableLatencyP90Ms ?? overall?.stableLatencyP90Ms ?? null

		let latencyX: number | null
		if (params.mode === 'batch') {
			latencyX = xMetric === 'hourly_price' ? hourlyPriceUsd : decodeCostMsPerSec
		} else {
			latencyX =
				xMetric === 'ttft_p50'
					? ttftP50Ms
					: (stableLatencyP90Ms ?? sliceAgg?.ttftP90Ms ?? overall?.ttftP90Ms ?? null)
		}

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
		const semMerPct = pctOrNull(semMerVal)
		const unifiedMerPct = pctOrNull(unifiedMerVal)
		const provisionalMerPct = pctOrNull(umerRes.provisionalEstimate)
		const criticalErrorRatePct = pctOrNull(sliceAgg?.extMetrics?.criticalErrorRate)
		const overallScore5 = computeRunScorecard(item, params.locale ?? 'en').overallScore5
		const vocab = getRunVocabInfo(item.run, item.vocab)
		const paramInfo = getRunModelParamsInfo(item.run)
		const health = classifyRunHealth(item.run, overall)
		const identity = resolveModelIdentity(
			item.run.providerId,
			item.provider ? [item.provider] : undefined,
		)

		const wfcP50Ms = sliceAgg?.wfcP50Ms ?? overall?.wfcP50Ms ?? null
		const wfcP90Ms = sliceAgg?.wfcP90Ms ?? overall?.wfcP90Ms ?? null
		const stableLatencyP50Ms = sliceAgg?.stableLatencyP50Ms ?? overall?.stableLatencyP50Ms ?? null
		const wbeMaeMs = sliceAgg?.extMetrics?.wbeMaeMs ?? overall?.extMetrics?.wbeMaeMs ?? null
		const wtsF1_100msPct = pctOrNull(
			sliceAgg?.extMetrics?.wtsF1_100ms ?? overall?.extMetrics?.wtsF1_100ms,
		)
		const wtsF1_50msPct = pctOrNull(
			sliceAgg?.extMetrics?.wtsF1_50ms ?? overall?.extMetrics?.wtsF1_50ms,
		)

		return {
			runId: item.run.runId,
			providerId: item.run.providerId,
			vendorId: identity.vendorId,
			displayName: item.provider?.displayName ?? identity.canonicalName,
			mode: item.run.mode,
			datasetId: item.run.datasetId,
			groupId: item.run.groupId ?? null,
			sampleCount: sliceAgg?.sampleCount ?? item.run.selectedSampleCount,
			merPct,
			overallScore5,
			normMerPct,
			semMerPct,
			unifiedMerPct,
			provisionalMerPct,
			umerStatus: umerRes.status,
			missingDimensions: umerRes.missingDimensions,
			usedAudioArb: umerRes.usedAudioArb,
			health,
			modelParamsLabel: paramInfo.label,
			isDefaultParams: paramInfo.isDefault,
			criticalErrorRatePct,
			semanticStatus: semMerVal !== null ? 'completed' : 'pending',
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
			hourlyPriceUsd,
			ttftP50Ms,
			ttftP90Ms: sliceAgg?.ttftP90Ms ?? overall?.ttftP90Ms ?? null,
			wfcP50Ms,
			wfcP90Ms,
			stableLatencyP50Ms,
			stableLatencyP90Ms,
			revisionLagP50Ms: computeRevisionLagMs(wfcP50Ms, stableLatencyP50Ms),
			revisionLagP90Ms: computeRevisionLagMs(wfcP90Ms, stableLatencyP90Ms),
			wbeMaeMs,
			wtsF1_100msPct,
			wtsF1_50msPct,
			endpointP50Ms: sliceAgg?.endpointP50Ms ?? overall?.endpointP50Ms ?? null,
			neMean: sliceAgg?.neNormalizedMean ?? overall?.neNormalizedMean ?? null,
			prematureCutoffPct:
				sliceAgg?.prematureCutoffRate !== null && sliceAgg?.prematureCutoffRate !== undefined
					? Number((sliceAgg.prematureCutoffRate * 100).toFixed(2))
					: null,
			paretoX: latencyX,
			isParetoOptimal: false,
			redline: evaluateRedlines(item, overall, params.locale ?? 'en'),
			hasVocab: vocab.hasVocab,
			hotwordCount: vocab.count,
			hotwordSource: vocab.source,
			vocabShortLabel: vocab.shortLabel,
			vocabId: vocab.vocabId ?? 'none',
			vocabVersionLabel: vocab.versionLabel ?? null,
			vocabIsActive: vocab.isActive ?? false,
			vocabProvenance: vocab.provenance ?? 'none',
			bWerPct: pctOrNull(sliceAgg?.extMetrics?.bWer),
			uWerPct: pctOrNull(sliceAgg?.extMetrics?.uWer),
			startedAt: item.run.startedAt,
		}
	})

	if (minSamples > 0) {
		rows = rows.filter((r) => r.sampleCount >= minSamples)
	}
	if (params.redlineOnly) {
		rows = rows.filter((r) => r.redline.passed)
	}

	if (params.scope === 'best_per_model') {
		const bestByModel = new Map<string, LeaderboardRow>()
		for (const row of rows) {
			const cur = bestByModel.get(row.providerId)
			if (!cur) {
				bestByModel.set(row.providerId, row)
				continue
			}
			const rowMer = row.merPct ?? Number.POSITIVE_INFINITY
			const curMer = cur.merPct ?? Number.POSITIVE_INFINITY
			if (rowMer < curMer || (rowMer === curMer && row.startedAt > cur.startedAt)) {
				bestByModel.set(row.providerId, row)
			}
		}
		rows = [...bestByModel.values()]
	} else if (params.scope === 'latest_per_model') {
		const latestByModel = new Map<string, LeaderboardRow>()
		for (const row of rows) {
			const cur = latestByModel.get(row.providerId)
			if (!cur || row.startedAt > cur.startedAt) {
				latestByModel.set(row.providerId, row)
			}
		}
		rows = [...latestByModel.values()]
	}

	// Mark Pareto-optimal runs in O(N log N) across the active filtered set
	const validPareto = rows
		.filter((r) => r.merPct !== null && r.paretoX !== null)
		.sort(
			(a, b) =>
				(a.paretoX as number) - (b.paretoX as number) ||
				(a.merPct as number) - (b.merPct as number),
		)

	let bestMerSoFar = Number.POSITIVE_INFINITY
	let idx = 0
	while (idx < validPareto.length) {
		const groupX = validPareto[idx]?.paretoX as number
		const groupMinMer = validPareto[idx]?.merPct as number
		let end = idx + 1
		while (end < validPareto.length && (validPareto[end]?.paretoX as number) === groupX) {
			end++
		}
		for (let k = idx; k < end; k++) {
			const row = validPareto[k]
			if (!row) continue
			const mer = row.merPct as number
			row.isParetoOptimal = mer < bestMerSoFar && mer === groupMinMer
		}
		if (groupMinMer < bestMerSoFar) {
			bestMerSoFar = groupMinMer
		}
		idx = end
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

const RADAR_DIM_KEYS: Record<AsrScoreDimensionId, MessageKey> = {
	accuracy: 'replay.radar.dim.accuracy',
	format_itn: 'replay.radar.dim.format_itn',
	completeness: 'replay.radar.dim.completeness',
	tail_integrity: 'replay.radar.dim.tail_integrity',
	entity: 'replay.radar.dim.entity',
	hallucination: 'replay.radar.dim.hallucination',
	stability: 'replay.radar.dim.stability',
	speed: 'replay.radar.dim.speed',
}

export function buildAsrRadarData(
	baseline: RunSummaryItem,
	candidate?: RunSummaryItem | null,
	locale: Locale = 'en',
): AsrRadarPoint[] {
	const baseScorecard = computeRunScorecard(baseline, locale)
	const candScorecard = candidate ? computeRunScorecard(candidate, locale) : null
	const isStreaming = baseline.run.mode === 'streaming'
	return buildScorecardRadarData(baseScorecard, candScorecard).map((pt) => {
		const key: MessageKey =
			pt.id === 'speed' && isStreaming ? 'replay.radar.dim.latency' : RADAR_DIM_KEYS[pt.id]
		return {
			dimension: translate(locale, key),
			baseline: pt.primary,
			...(pt.compare !== undefined ? { candidate: pt.compare } : {}),
			fullMark: 5,
		}
	})
}

function sortedQuantile(sorted: readonly number[], p: number): number {
	if (sorted.length === 0) return 0
	const idx = (sorted.length - 1) * p
	const lo = Math.floor(idx)
	const hi = Math.ceil(idx)
	const loVal = sorted[lo] ?? 0
	const hiVal = sorted[hi] ?? loVal
	return lo === hi ? loVal : loVal + (hiVal - loVal) * (idx - lo)
}

function computePaddedExtent(
	sorted: readonly number[],
	minSpan: number,
	allowZeroExact: boolean,
): [number, number] {
	const rawMin = sorted[0] ?? 0
	const rawMax = sorted[sorted.length - 1] ?? 0
	const span = rawMax - rawMin
	const pad = span > 0 ? span * 0.2 : Math.max(minSpan * 0.45, Math.abs(rawMax) * 0.25)
	const lo = allowZeroExact && rawMin === 0 ? 0 : Math.max(0, Number((rawMin - pad).toFixed(2)))
	const hi = Number((rawMax + pad).toFixed(2))
	return [lo, hi > lo ? hi : lo + minSpan]
}

export function computeFrontierAxisRange(
	values: readonly number[],
	options: {
		minSpan: number
		scaleMode: FrontierScaleMode
		allowZeroExact?: boolean
		allowClamp?: boolean
	},
): FrontierAxisRange {
	const { minSpan, scaleMode, allowZeroExact = false, allowClamp = true } = options
	if (values.length === 0) {
		return { domain: [0, minSpan], clampMax: null, clippedCount: 0, median: null }
	}
	const sorted = [...values].sort((a, b) => a - b)
	const median = Number(sortedQuantile(sorted, 0.5).toFixed(2))
	const rawMax = sorted[sorted.length - 1] ?? 0

	if (scaleMode === 'focused' && allowClamp && sorted.length >= 5) {
		const q1 = sortedQuantile(sorted, 0.25)
		const q3 = sortedQuantile(sorted, 0.75)
		const iqr = q3 - q1
		const fence = q3 + Math.max(iqr * 3, minSpan)
		if (rawMax > fence * 1.15) {
			const inliers = sorted.filter((v) => v <= fence)
			if (inliers.length >= 3 && inliers.length < sorted.length) {
				const [lo, inlierHi] = computePaddedExtent(inliers, minSpan, allowZeroExact)
				const hi = Number(inlierHi.toFixed(2))
				return {
					domain: [lo, hi],
					clampMax: hi,
					clippedCount: sorted.length - inliers.length,
					median,
				}
			}
		}
	}

	return {
		domain: computePaddedExtent(sorted, minSpan, allowZeroExact),
		clampMax: null,
		clippedCount: 0,
		median,
	}
}
