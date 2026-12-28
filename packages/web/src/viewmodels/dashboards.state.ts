import {
	type DatasetCatalogEntry,
	type EvalMode,
	type ProviderDescriptor,
	resolvePrimarySliceMer,
	type RunSummaryItem,
	type SliceExtMetrics,
	type UmerWeightConfig,
	type VocabVersionRecord,
	type WeightedUmerResult,
} from '@speedo/shared'

import { type Locale, translate } from '../i18n/index.ts'
import {
	matchesParamVariantFilter,
	matchesVocabAxis,
	resolvePrimaryMerForConfig,
	type VocabAxisMode,
} from './four-axis.state.ts'
import { computeRevisionLagMs, evaluateRedlines } from './leaderboard-compare.state.ts'
import { isFullSuiteRun } from './leaderboard-insights.state.ts'
import { resolveModelIdentity } from './model-identity.state.ts'
import { computeModelScorecard, type DualTrackModelScorecard } from './model-scorecard.state.ts'
import {
	formatRunTimestamp,
	getRunSwatch,
	getRunVocabInfo,
	matchesVocabFilter,
	type VocabFilterMode,
} from './run-identity.state.ts'

export type HeatmapMetricMode = 'norm_mer' | 'score5' | 'speed' | 'alignment'
export type HeatmapVocabMode = VocabFilterMode | 'vocab_delta'

export interface HeatmapCell {
	status: 'measured' | 'missing' | 'unsupported'
	datasetId: string
	providerId: string
	runId: string | null
	rawValue: number | null
	displayValue: string
	subLabel: string | null
	heat: number | null
	redlinePassed: boolean
	sampleCount: number
	hasVocab: boolean
	hotwordCount: number
	vocabVersionLabel?: string | null
	umerStatus?: WeightedUmerResult['status']
	provisionalDisplayValue?: string | null
	vocabDeltaPp?: number | null
}

export interface HeatmapModelRow {
	providerId: string
	canonicalName: string
	vendorId: string
	vendorName: string
	measuredCount: number
	avgRawValue: number | null
	avgDisplayValue: string
	avgSortScore: number
	cells: Record<string, HeatmapCell>
}

export interface ModelSuiteHeatmapData {
	trackMode: EvalMode
	metric: HeatmapMetricMode
	suites: DatasetCatalogEntry[]
	rows: HeatmapModelRow[]
	measuredCells: number
	totalCells: number
}

function pickBestRunForCell(
	candidates: readonly RunSummaryItem[],
	metric: HeatmapMetricMode,
	trackMode: EvalMode,
	datasetSampleCount = 0,
	umerConfig?: UmerWeightConfig,
): {
	run: RunSummaryItem
	value: number | null
	display: string
	sub: string | null
	umerStatus?: WeightedUmerResult['status']
	provisionalDisplayValue?: string | null
} | null {
	if (candidates.length === 0) return null
	const pool =
		datasetSampleCount > 0
			? candidates.filter((r) => isFullSuiteRun(r, datasetSampleCount))
			: candidates
	if (pool.length === 0) return null
	const scored = pool.map((item) => {
		const ov = item.overall
		const umerRes = resolvePrimaryMerForConfig(item, umerConfig)
		const primaryMer = umerRes.value
		const provPct =
			umerRes.provisionalEstimate !== null
				? `${(umerRes.provisionalEstimate * 100).toFixed(1)}%`
				: null
		if (metric === 'norm_mer') {
			const val = primaryMer !== null ? primaryMer * 100 : null
			return {
				run: item,
				value: val,
				display: val !== null ? `${val.toFixed(1)}%` : provPct ? `~${provPct}` : '—',
				sub:
					val === null && umerRes.status === 'missing_dimension'
						? 'No Sem'
						: ov?.sampleCount
							? `${ov.sampleCount}c`
							: null,
				umerStatus: umerRes.status,
				provisionalDisplayValue: val === null ? provPct : null,
				higherBetter: false,
			}
		}
		if (metric === 'score5') {
			const sc = computeModelScorecard([item], trackMode)
			const val = sc.overallScore5
			return {
				run: item,
				value: val,
				display: val !== null ? val.toFixed(2) : '—',
				sub: primaryMer !== null ? `${(primaryMer * 100).toFixed(1)}%` : null,
				higherBetter: true,
			}
		}
		if (metric === 'alignment') {
			if (trackMode === 'streaming') {
				const lag = computeRevisionLagMs(ov?.wfcP50Ms, ov?.stableLatencyP50Ms)
				return {
					run: item,
					value: lag,
					display: lag !== null ? `+${lag}ms` : '—',
					sub:
						ov?.wfcP50Ms !== null &&
						ov?.wfcP50Ms !== undefined &&
						ov?.stableLatencyP50Ms !== null &&
						ov?.stableLatencyP50Ms !== undefined
							? `WFC ${Math.round(ov.wfcP50Ms)}→${Math.round(ov.stableLatencyP50Ms)}`
							: null,
					higherBetter: false,
				}
			}
			const mae = ov?.extMetrics?.wbeMaeMs ?? null
			return {
				run: item,
				value: mae,
				display: mae !== null ? `${Math.round(mae)}ms` : '—',
				sub:
					ov?.extMetrics?.wtsF1_100ms !== null && ov?.extMetrics?.wtsF1_100ms !== undefined
						? `WTS100 ${(ov.extMetrics.wtsF1_100ms * 100).toFixed(0)}%`
						: null,
				higherBetter: false,
			}
		}
		// metric === 'speed'
		if (trackMode === 'streaming') {
			const lat = ov?.stableLatencyP90Ms ?? ov?.endpointP95Ms ?? ov?.ttftP50Ms ?? null
			return {
				run: item,
				value: lat,
				display: lat !== null ? `${Math.round(lat)}ms` : '—',
				sub:
					ov?.ttftP50Ms !== null && ov?.ttftP50Ms !== undefined
						? `TTFT ${Math.round(ov.ttftP50Ms)}`
						: null,
				higherBetter: false,
			}
		}
		const rtfx = ov?.rtfxThroughput ?? ov?.rtfxSampleP50 ?? null
		return {
			run: item,
			value: rtfx,
			display: rtfx !== null ? `${rtfx.toFixed(1)}x` : '—',
			sub: primaryMer !== null ? `${(primaryMer * 100).toFixed(1)}%` : null,
			higherBetter: true,
		}
	})

	const withVal = scored.filter((s) => s.value !== null)
	if (withVal.length === 0) {
		const latest = [...scored].sort((a, b) =>
			b.run.run.startedAt.localeCompare(a.run.run.startedAt),
		)[0]
		return latest
			? {
					run: latest.run,
					value: null,
					display: latest.display,
					sub: latest.sub,
					umerStatus: 'umerStatus' in latest ? latest.umerStatus : undefined,
					provisionalDisplayValue:
						'provisionalDisplayValue' in latest ? latest.provisionalDisplayValue : undefined,
				}
			: null
	}
	withVal.sort((a, b) => {
		const av = a.value as number
		const bv = b.value as number
		return a.higherBetter ? bv - av : av - bv
	})
	const best = withVal[0]
	return best
		? {
				run: best.run,
				value: best.value,
				display: best.display,
				sub: best.sub,
				umerStatus: 'umerStatus' in best ? best.umerStatus : undefined,
				provisionalDisplayValue:
					'provisionalDisplayValue' in best ? best.provisionalDisplayValue : undefined,
			}
		: null
}

export function buildModelSuiteHeatmap(
	providers: readonly ProviderDescriptor[],
	datasets: readonly DatasetCatalogEntry[],
	runs: readonly RunSummaryItem[],
	excludedRunIds: readonly string[],
	trackMode: EvalMode,
	metric: HeatmapMetricMode,
	vocabFilter: HeatmapVocabMode = 'baseline',
	locale: Locale = 'en',
	axisOptions?: {
		umerConfig?: UmerWeightConfig
		vocabAxisMode?: VocabAxisMode
		activeVocabByDataset?: ReadonlyMap<string, VocabVersionRecord>
		pinnedVocabId?: string | null
		includeParamVariants?: boolean
	},
): ModelSuiteHeatmapData {
	const excluded = new Set(excludedRunIds)
	const providerMap = new Map(providers.map((p) => [p.providerId, p]))
	const includeParams = axisOptions?.includeParamVariants ?? true
	const umerConfig = axisOptions?.umerConfig
	const trackRuns = runs.filter(
		(r) =>
			r.run.mode === trackMode &&
			!excluded.has(r.run.runId) &&
			r.run.status === 'completed' &&
			(r.overall?.failureRate ?? 0) < 0.5 &&
			matchesParamVariantFilter(r.run, includeParams),
	)
	const isDeltaMode = vocabFilter === 'vocab_delta'
	const eligibleRuns = isDeltaMode
		? trackRuns
		: axisOptions?.vocabAxisMode
			? trackRuns.filter((r) =>
					matchesVocabAxis(
						r,
						axisOptions.vocabAxisMode,
						axisOptions.activeVocabByDataset,
						axisOptions.pinnedVocabId,
					),
				)
			: trackRuns.filter((r) => matchesVocabFilter(r.run, vocabFilter))
	const providerIds = new Set<string>()
	for (const p of providers) {
		if (trackMode === 'batch' ? p.capabilities.supportsBatch : p.capabilities.supportsStreaming) {
			providerIds.add(p.providerId)
		}
	}
	for (const r of eligibleRuns) providerIds.add(r.run.providerId)

	const suites = isDeltaMode
		? datasets.filter(
				(ds) =>
					(ds.glossary?.terms.length ?? 0) > 0 ||
					trackRuns.some(
						(r) => r.run.datasetId === ds.datasetId && getRunVocabInfo(r.run).hasVocab,
					),
			)
		: [...datasets]
	const higherBetter =
		!isDeltaMode && (metric === 'score5' || (metric === 'speed' && trackMode === 'batch'))

	// First pass: pick best run (or paired vocab delta) per (provider, suite)
	const rawMatrix = new Map<
		string,
		Map<
			string,
			{
				run: RunSummaryItem
				value: number | null
				display: string
				sub: string | null
				umerStatus?: WeightedUmerResult['status']
				provisionalDisplayValue?: string | null
				vocabDeltaPp?: number | null
			}
		>
	>()
	for (const pid of providerIds) {
		const rowMap = new Map<
			string,
			{
				run: RunSummaryItem
				value: number | null
				display: string
				sub: string | null
				umerStatus?: WeightedUmerResult['status']
				provisionalDisplayValue?: string | null
				vocabDeltaPp?: number | null
			}
		>()
		for (const ds of suites) {
			if (isDeltaMode) {
				const baseCands = trackRuns.filter(
					(r) =>
						r.run.providerId === pid &&
						r.run.datasetId === ds.datasetId &&
						!getRunVocabInfo(r.run, r.vocab).hasVocab,
				)
				const vocabCands = trackRuns.filter(
					(r) =>
						r.run.providerId === pid &&
						r.run.datasetId === ds.datasetId &&
						(axisOptions?.vocabAxisMode === 'active_latest'
							? matchesVocabAxis(r, 'active_latest', axisOptions.activeVocabByDataset)
							: getRunVocabInfo(r.run, r.vocab).hasVocab),
				)
				const bestBase = pickBestRunForCell(
					baseCands,
					'norm_mer',
					trackMode,
					ds.sampleCount,
					umerConfig,
				)
				const bestVocab = pickBestRunForCell(
					vocabCands,
					'norm_mer',
					trackMode,
					ds.sampleCount,
					umerConfig,
				)
				if (bestBase && bestVocab && bestBase.value !== null && bestVocab.value !== null) {
					const delta = Number((bestVocab.value - bestBase.value).toFixed(2))
					const sign = delta > 0 ? '+' : ''
					rowMap.set(ds.datasetId, {
						run: bestVocab.run,
						value: delta,
						display: `${sign}${delta.toFixed(1)}pp`,
						sub: `${bestBase.value.toFixed(1)}→${bestVocab.value.toFixed(1)}%`,
						vocabDeltaPp: delta,
					})
				}
				continue
			}
			const cands = eligibleRuns.filter(
				(r) => r.run.providerId === pid && r.run.datasetId === ds.datasetId,
			)
			const picked = pickBestRunForCell(cands, metric, trackMode, ds.sampleCount, umerConfig)
			if (picked) rowMap.set(ds.datasetId, picked)
		}
		rawMatrix.set(pid, rowMap)
	}

	// Second pass: compute per-suite min/max to normalize heat in [0 = best, 1 = worst]
	const suiteRanges = new Map<string, { min: number; max: number }>()
	for (const ds of suites) {
		const vals: number[] = []
		for (const rowMap of rawMatrix.values()) {
			const entry = rowMap.get(ds.datasetId)
			if (entry && entry.value !== null) vals.push(entry.value)
		}
		if (vals.length > 0) {
			suiteRanges.set(ds.datasetId, { min: Math.min(...vals), max: Math.max(...vals) })
		}
	}

	let measuredCells = 0
	const rows: HeatmapModelRow[] = []
	for (const pid of providerIds) {
		const provider = providerMap.get(pid)
		const identity = resolveModelIdentity(pid, providers)
		const rowMap = rawMatrix.get(pid) ?? new Map()
		const cells: Record<string, HeatmapCell> = {}
		let measuredCount = 0
		const rawVals: number[] = []

		for (const ds of suites) {
			const picked = rowMap.get(ds.datasetId)
			if (!picked) {
				const unsupportedVocab =
					(isDeltaMode || vocabFilter === 'vocab') &&
					provider !== undefined &&
					!provider.capabilities.supportsContextualBiasing
				const unsupportedTimestamps =
					metric === 'alignment' &&
					trackMode === 'batch' &&
					provider !== undefined &&
					!provider.capabilities.supportsWordTimestamps
				const unsupported = unsupportedVocab || unsupportedTimestamps
				cells[ds.datasetId] = {
					status: unsupported ? 'unsupported' : 'missing',
					datasetId: ds.datasetId,
					providerId: pid,
					runId: null,
					rawValue: null,
					displayValue: unsupported ? 'N/A' : '—',
					subLabel: unsupportedTimestamps
						? translate(locale, 'leaderboard.matrix.noTimestamps')
						: unsupportedVocab
							? translate(locale, 'leaderboard.vocab.noVocab')
							: null,
					heat: null,
					redlinePassed: true,
					sampleCount: 0,
					hasVocab: false,
					hotwordCount: 0,
					vocabDeltaPp: null,
				}
				continue
			}
			measuredCount++
			measuredCells++
			if (picked.value !== null) rawVals.push(picked.value)
			const range = suiteRanges.get(ds.datasetId)
			let heat: number | null = null
			if (picked.value !== null) {
				if (isDeltaMode) {
					heat =
						picked.value <= -1.0 ? 0.1 : picked.value < 0 ? 0.35 : picked.value <= 0.5 ? 0.6 : 0.9
				} else if (range) {
					const span = range.max - range.min
					if (span <= 0) {
						heat = 0.15
					} else {
						const norm = (picked.value - range.min) / span
						heat = Number((higherBetter ? 1 - norm : norm).toFixed(3))
					}
				}
			}
			const redline = evaluateRedlines(picked.run, picked.run.overall, locale)
			const vocab = getRunVocabInfo(picked.run.run, picked.run.vocab)
			cells[ds.datasetId] = {
				status: 'measured',
				datasetId: ds.datasetId,
				providerId: pid,
				runId: picked.run.run.runId,
				rawValue: picked.value,
				displayValue: picked.display,
				subLabel: picked.sub,
				heat,
				redlinePassed: redline.passed,
				sampleCount: picked.run.overall?.sampleCount ?? picked.run.run.selectedSampleCount,
				hasVocab: vocab.hasVocab,
				hotwordCount: vocab.count,
				vocabVersionLabel: vocab.versionLabel,
				umerStatus: picked.umerStatus,
				provisionalDisplayValue: picked.provisionalDisplayValue,
				vocabDeltaPp: picked.vocabDeltaPp ?? null,
			}
		}

		const avgRawValue =
			rawVals.length > 0
				? Number((rawVals.reduce((a, b) => a + b, 0) / rawVals.length).toFixed(2))
				: null
		const avgDisplayValue =
			avgRawValue === null
				? '—'
				: isDeltaMode
					? `${avgRawValue > 0 ? '+' : ''}${avgRawValue.toFixed(1)}pp`
					: metric === 'norm_mer'
						? `${avgRawValue.toFixed(1)}%`
						: metric === 'score5'
							? avgRawValue.toFixed(2)
							: metric === 'alignment'
								? trackMode === 'streaming'
									? `+${Math.round(avgRawValue)}ms`
									: `${Math.round(avgRawValue)}ms`
								: trackMode === 'streaming'
									? `${Math.round(avgRawValue)}ms`
									: `${avgRawValue.toFixed(1)}x`

		const avgSortScore =
			avgRawValue === null ? Number.POSITIVE_INFINITY : higherBetter ? -avgRawValue : avgRawValue
		rows.push({
			providerId: pid,
			canonicalName: identity.canonicalName,
			vendorId: identity.vendorId,
			vendorName: identity.vendorName,
			measuredCount,
			avgRawValue,
			avgDisplayValue,
			avgSortScore,
			cells,
		})
	}

	rows.sort((a, b) => {
		if (a.measuredCount === 0 && b.measuredCount > 0) return 1
		if (b.measuredCount === 0 && a.measuredCount > 0) return -1
		if (a.avgSortScore !== b.avgSortScore) return a.avgSortScore - b.avgSortScore
		return b.measuredCount - a.measuredCount
	})

	return {
		trackMode,
		metric,
		suites,
		rows,
		measuredCells,
		totalCells: rows.length * suites.length,
	}
}

export interface StreamingTrianglePoint {
	runId: string
	providerId: string
	canonicalName: string
	vendorId: string
	vendorName: string
	datasetId: string
	timestamp: string
	color: string
	latencyMs: number
	latencySource: 'stable_p90' | 'endpoint_p95' | 'ttft_p50'
	wfcP50Ms: number | null
	stableP50Ms: number | null
	revisionLagP50Ms: number | null
	normMerPct: number
	ruleMerPct: number
	semMerPct: number | null
	cerPct: number | null
	semanticNePct: number
	formatChurnPct: number
	bubbleSize: number
	vadMode: string
	pareto: boolean
	redlinePassed: boolean
}

export function buildStreamingTrianglePoints(
	runs: readonly RunSummaryItem[],
	providers: readonly ProviderDescriptor[],
	excludedRunIds: readonly string[],
	locale: Locale = 'en',
): StreamingTrianglePoint[] {
	const excluded = new Set(excludedRunIds)
	const streamRuns = runs.filter(
		(r) =>
			r.run.mode === 'streaming' &&
			!excluded.has(r.run.runId) &&
			r.run.status !== 'failed' &&
			r.run.status !== 'running',
	)

	const points: StreamingTrianglePoint[] = []
	for (const item of streamRuns) {
		const ov = item.overall
		const primaryMer = resolvePrimarySliceMer(ov)
		if (!ov || primaryMer === null) continue
		let latencyMs: number | null = null
		let latencySource: StreamingTrianglePoint['latencySource'] = 'stable_p90'
		if (ov.stableLatencyP90Ms !== null) {
			latencyMs = ov.stableLatencyP90Ms
			latencySource = 'stable_p90'
		} else if (ov.endpointP95Ms !== null) {
			latencyMs = ov.endpointP95Ms
			latencySource = 'endpoint_p95'
		} else if (ov.ttftP50Ms !== null) {
			latencyMs = ov.ttftP50Ms
			latencySource = 'ttft_p50'
		}
		if (latencyMs === null) continue

		const identity = resolveModelIdentity(item.run.providerId, providers)
		const semanticNePct = Number(((ov.neNormalizedMean ?? 0) * 100).toFixed(2))
		const formattedNePct = Number(((ov.neFormattedMean ?? 0) * 100).toFixed(2))
		const formatChurnPct = Number(Math.max(0, formattedNePct - semanticNePct).toFixed(2))
		const redline = evaluateRedlines(item, ov, locale)
		// Higher flicker -> larger bubble radius to highlight instability visually
		const bubbleSize = Math.round(180 + Math.min(40, semanticNePct) * 14)

		points.push({
			runId: item.run.runId,
			providerId: item.run.providerId,
			canonicalName: identity.canonicalName,
			vendorId: identity.vendorId,
			vendorName: identity.vendorName,
			datasetId: item.run.datasetId,
			timestamp: formatRunTimestamp(item.run.startedAt),
			color: getRunSwatch(item.run.runId).cssColor,
			latencyMs: Number(latencyMs.toFixed(1)),
			latencySource,
			wfcP50Ms: ov.wfcP50Ms !== null ? Math.round(ov.wfcP50Ms) : null,
			stableP50Ms: ov.stableLatencyP50Ms !== null ? Math.round(ov.stableLatencyP50Ms) : null,
			revisionLagP50Ms: computeRevisionLagMs(ov.wfcP50Ms, ov.stableLatencyP50Ms),
			normMerPct: Number((primaryMer * 100).toFixed(2)),
			ruleMerPct: Number(((ov.normMer ?? primaryMer) * 100).toFixed(2)),
			semMerPct:
				ov.extMetrics?.semMer !== undefined && ov.extMetrics.semMer !== null
					? Number((ov.extMetrics.semMer * 100).toFixed(2))
					: null,
			cerPct:
				ov.extMetrics?.criticalErrorRate !== undefined && ov.extMetrics.criticalErrorRate !== null
					? Number((ov.extMetrics.criticalErrorRate * 100).toFixed(1))
					: null,
			semanticNePct,
			formatChurnPct,
			bubbleSize,
			vadMode: item.run.invokeConfig.vadMode ?? 'client_rms',
			pareto: false,
			redlinePassed: redline.passed,
		})
	}

	// Mark Pareto-optimal points (minimizing latencyMs, normMerPct, and semanticNePct)
	for (let i = 0; i < points.length; i++) {
		const p = points[i]
		if (!p) continue
		let dominated = false
		for (let j = 0; j < points.length; j++) {
			if (i === j) continue
			const q = points[j]
			if (!q) continue
			const allLeq =
				q.latencyMs <= p.latencyMs &&
				q.normMerPct <= p.normMerPct &&
				q.semanticNePct <= p.semanticNePct
			const strict =
				q.latencyMs < p.latencyMs ||
				q.normMerPct < p.normMerPct ||
				q.semanticNePct < p.semanticNePct
			if (allLeq && strict) {
				dominated = true
				break
			}
		}
		p.pareto = !dominated
	}

	return points
}

export type DiagnosticTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral'

export interface SpecialistMetricCard {
	id: string
	label: string
	value: string
	subLabel: string
	tone: DiagnosticTone
	tooltip: string
}

export function buildSpecialistMetricsCards(
	ext: SliceExtMetrics | null | undefined,
	locale: Locale = 'en',
): SpecialistMetricCard[] {
	if (!ext) return []
	const cards: SpecialistMetricCard[] = []

	if (ext.unifiedMer !== undefined && ext.unifiedMer !== null) {
		const pct = ext.unifiedMer * 100
		const acc = ext.unifiedAccuracyPct ?? Number((Math.max(0, 1 - ext.unifiedMer) * 100).toFixed(1))
		cards.push({
			id: 'unifiedMer',
			label: translate(locale, 'leaderboard.specialist.unifiedMer.label'),
			value: `${pct.toFixed(2)}%`,
			subLabel: translate(locale, 'leaderboard.specialist.unifiedMer.sub', {
				acc: acc.toFixed(1),
			}),
			tone: pct <= 6 ? 'success' : pct <= 12 ? 'info' : pct <= 20 ? 'warning' : 'danger',
			tooltip: translate(locale, 'leaderboard.specialist.unifiedMer.tooltip'),
		})
	}
	if (ext.semMer !== undefined && ext.semMer !== null) {
		const pct = ext.semMer * 100
		const waived =
			ext.semanticWaivedRate !== undefined && ext.semanticWaivedRate !== null
				? translate(locale, 'leaderboard.specialist.semMer.waived', {
						pct: (ext.semanticWaivedRate * 100).toFixed(0),
					})
				: translate(locale, 'leaderboard.specialist.semMer.judge')
		cards.push({
			id: 'semMer',
			label: translate(locale, 'leaderboard.specialist.semMer.label'),
			value: `${pct.toFixed(2)}%`,
			subLabel: waived,
			tone: pct <= 5 ? 'success' : pct <= 12 ? 'info' : pct <= 20 ? 'warning' : 'danger',
			tooltip: translate(locale, 'leaderboard.specialist.semMer.tooltip'),
		})
	}
	if (ext.criticalErrorRate !== undefined && ext.criticalErrorRate !== null) {
		const pct = ext.criticalErrorRate * 100
		const dirty = ext.suspectedDirtyGtCount
			? translate(locale, 'leaderboard.specialist.cer.dirtyGt', {
					count: ext.suspectedDirtyGtCount,
				})
			: ''
		cards.push({
			id: 'criticalErrorRate',
			label: translate(locale, 'leaderboard.specialist.cer.label'),
			value: `${pct.toFixed(1)}%`,
			subLabel: `${translate(locale, 'leaderboard.specialist.cer.sub')}${dirty}`,
			tone: pct <= 3 ? 'success' : pct <= 10 ? 'warning' : 'danger',
			tooltip: translate(locale, 'leaderboard.specialist.cer.tooltip'),
		})
	}
	if (
		ext.tradSimpDiffCount !== undefined &&
		ext.tradSimpDiffCount !== null &&
		ext.tradSimpDiffCount > 0
	) {
		cards.push({
			id: 'tradSimpDiffs',
			label: translate(locale, 'leaderboard.specialist.tradSimp.label'),
			value: `${ext.tradSimpDiffCount}`,
			subLabel: translate(locale, 'leaderboard.specialist.tradSimp.sub'),
			tone: 'info',
			tooltip: translate(locale, 'leaderboard.specialist.tradSimp.tooltip'),
		})
	}

	if (ext.bWer !== undefined && ext.bWer !== null) {
		const pct = ext.bWer * 100
		cards.push({
			id: 'bwer',
			label: translate(locale, 'leaderboard.specialist.bwer.label'),
			value: `${pct.toFixed(1)}%`,
			subLabel: translate(locale, 'leaderboard.specialist.bwer.sub'),
			tone: pct <= 5 ? 'success' : pct <= 12 ? 'warning' : 'danger',
			tooltip: translate(locale, 'leaderboard.specialist.bwer.tooltip'),
		})
	}
	if (ext.uWer !== undefined && ext.uWer !== null) {
		const pct = ext.uWer * 100
		cards.push({
			id: 'uwer',
			label: translate(locale, 'leaderboard.specialist.uwer.label'),
			value: `${pct.toFixed(1)}%`,
			subLabel: translate(locale, 'leaderboard.specialist.uwer.sub'),
			tone: pct <= 6 ? 'success' : pct <= 14 ? 'warning' : 'danger',
			tooltip: translate(locale, 'leaderboard.specialist.uwer.tooltip'),
		})
	}
	if (ext.punctF1 !== undefined && ext.punctF1 !== null) {
		const pct = ext.punctF1 * 100
		cards.push({
			id: 'punctF1',
			label: translate(locale, 'leaderboard.specialist.punctF1.label'),
			value: `${pct.toFixed(1)}%`,
			subLabel: translate(locale, 'leaderboard.specialist.punctF1.sub'),
			tone: pct >= 85 ? 'success' : pct >= 70 ? 'info' : 'warning',
			tooltip: translate(locale, 'leaderboard.specialist.punctF1.tooltip'),
		})
	}
	if (ext.itnFspr !== undefined && ext.itnFspr !== null) {
		const pct = ext.itnFspr * 100
		cards.push({
			id: 'itnFspr',
			label: translate(locale, 'leaderboard.specialist.itnFspr.label'),
			value: `${pct.toFixed(1)}%`,
			subLabel: translate(locale, 'leaderboard.specialist.itnFspr.sub'),
			tone: pct >= 90 ? 'success' : pct >= 75 ? 'info' : 'warning',
			tooltip: translate(locale, 'leaderboard.specialist.itnFspr.tooltip'),
		})
	}
	if (ext.wbeMaeMs !== undefined && ext.wbeMaeMs !== null) {
		cards.push({
			id: 'wbeMae',
			label: translate(locale, 'leaderboard.specialist.wbeMae.label'),
			value: `${ext.wbeMaeMs.toFixed(1)}ms`,
			subLabel: translate(locale, 'leaderboard.specialist.wbeMae.sub'),
			tone: ext.wbeMaeMs <= 35 ? 'success' : ext.wbeMaeMs <= 75 ? 'info' : 'warning',
			tooltip: translate(locale, 'leaderboard.specialist.wbeMae.tooltip'),
		})
	}
	if (ext.wtsF1_50ms !== undefined && ext.wtsF1_50ms !== null) {
		const f50 = ext.wtsF1_50ms * 100
		const f20 =
			ext.wtsF1_20ms !== undefined && ext.wtsF1_20ms !== null ? ext.wtsF1_20ms * 100 : null
		const f100 =
			ext.wtsF1_100ms !== undefined && ext.wtsF1_100ms !== null ? ext.wtsF1_100ms * 100 : null
		cards.push({
			id: 'wtsF1',
			label: translate(locale, 'leaderboard.specialist.wtsF1.label'),
			value: `${f50.toFixed(1)}%`,
			subLabel:
				f20 !== null && f100 !== null
					? translate(locale, 'leaderboard.specialist.wtsF1.subAll', {
							f20: f20.toFixed(0),
							f100: f100.toFixed(0),
						})
					: translate(locale, 'leaderboard.specialist.wtsF1.sub50'),
			tone: f50 >= 85 ? 'success' : f50 >= 65 ? 'info' : 'warning',
			tooltip: translate(locale, 'leaderboard.specialist.wtsF1.tooltip'),
		})
	} else if (ext.wtsF1_100ms !== undefined && ext.wtsF1_100ms !== null) {
		const f100 = ext.wtsF1_100ms * 100
		cards.push({
			id: 'wtsF1',
			label: translate(locale, 'leaderboard.specialist.wtsF1_100.label'),
			value: `${f100.toFixed(1)}%`,
			subLabel: translate(locale, 'leaderboard.specialist.wtsF1.sub100Only'),
			tone: f100 >= 80 ? 'success' : f100 >= 60 ? 'info' : 'warning',
			tooltip: translate(locale, 'leaderboard.specialist.wtsF1_100.tooltip'),
		})
	}
	if (ext.longformMerDegradation !== undefined && ext.longformMerDegradation !== null) {
		const degPct = ext.longformMerDegradation * 100
		cards.push({
			id: 'longformDeg',
			label: translate(locale, 'leaderboard.specialist.longformDeg.label'),
			value: `${degPct >= 0 ? '+' : ''}${degPct.toFixed(1)}%`,
			subLabel: translate(locale, 'leaderboard.specialist.longformDeg.sub'),
			tone: degPct <= 2 ? 'success' : degPct <= 5 ? 'warning' : 'danger',
			tooltip: translate(locale, 'leaderboard.specialist.longformDeg.tooltip'),
		})
	}
	if (ext.cpWer !== undefined && ext.cpWer !== null) {
		const cp = ext.cpWer * 100
		const tcp = ext.tcpWer !== undefined && ext.tcpWer !== null ? ext.tcpWer * 100 : null
		cards.push({
			id: 'cpWer',
			label: translate(locale, 'leaderboard.specialist.cpWer.label'),
			value: tcp !== null ? `${cp.toFixed(1)}% / ${tcp.toFixed(1)}%` : `${cp.toFixed(1)}%`,
			subLabel: translate(locale, 'leaderboard.specialist.cpWer.sub'),
			tone: cp <= 12 ? 'success' : cp <= 22 ? 'warning' : 'danger',
			tooltip: translate(locale, 'leaderboard.specialist.cpWer.tooltip'),
		})
	}

	return cards
}

export interface DualTrackGapBarDatum {
	id: string
	axis: string
	batchScore: number
	streamingScore: number
	delta: number
}

export function buildDualTrackGapBars(dual: DualTrackModelScorecard): DualTrackGapBarDatum[] {
	if (!dual.batch || !dual.streaming) return []
	const streamById = new Map(dual.streaming.dimensions.map((d) => [d.id, d]))
	const bars: DualTrackGapBarDatum[] = []
	for (const bDim of dual.batch.dimensions) {
		const sDim = streamById.get(bDim.id)
		if (!sDim || bDim.score5 === null || sDim.score5 === null) continue
		bars.push({
			id: bDim.id,
			axis: bDim.shortLabel,
			batchScore: Number(bDim.score5.toFixed(2)),
			streamingScore: Number(sDim.score5.toFixed(2)),
			delta: Number((sDim.score5 - bDim.score5).toFixed(2)),
		})
	}
	return bars
}

export interface SuiteDiscriminationRow {
	sliceName: string
	sampleCount: number
	modelCount: number
	meanMerPct: number
	minMerPct: number
	maxMerPct: number
	spreadPct: number
	discrimination: 'high' | 'medium' | 'low'
}

export function buildSuiteDiscriminationData(
	datasetId: string,
	runs: readonly RunSummaryItem[],
	excludedRunIds: readonly string[],
): SuiteDiscriminationRow[] {
	const excluded = new Set(excludedRunIds)
	const suiteRuns = runs.filter(
		(r) =>
			r.run.datasetId === datasetId &&
			!excluded.has(r.run.runId) &&
			r.run.status !== 'failed' &&
			r.run.status !== 'running',
	)
	if (suiteRuns.length === 0) return []

	// Keep best MER per (sliceName, providerId) so repeated runs of one model don't skew spread
	const bySlice = new Map<string, { sampleCount: number; byModel: Map<string, number> }>()
	for (const item of suiteRuns) {
		for (const sl of item.slices) {
			const primaryMer = resolvePrimarySliceMer(sl)
			if (!sl.sliceKey.startsWith('slice:') || primaryMer === null) continue
			const sliceName = sl.sliceKey.slice('slice:'.length)
			let entry = bySlice.get(sliceName)
			if (!entry) {
				entry = { sampleCount: sl.sampleCount, byModel: new Map() }
				bySlice.set(sliceName, entry)
			}
			entry.sampleCount = Math.max(entry.sampleCount, sl.sampleCount)
			const pct = primaryMer * 100
			const prev = entry.byModel.get(item.run.providerId)
			if (prev === undefined || pct < prev) {
				entry.byModel.set(item.run.providerId, pct)
			}
		}
	}

	const rows: SuiteDiscriminationRow[] = []
	for (const [sliceName, info] of bySlice) {
		const vals = [...info.byModel.values()]
		if (vals.length === 0) continue
		const minMer = Math.min(...vals)
		const maxMer = Math.max(...vals)
		const meanMer = vals.reduce((a, b) => a + b, 0) / vals.length
		const spread = maxMer - minMer
		const discrimination: SuiteDiscriminationRow['discrimination'] =
			spread >= 8 ? 'high' : spread >= 3 ? 'medium' : 'low'
		rows.push({
			sliceName,
			sampleCount: info.sampleCount,
			modelCount: vals.length,
			meanMerPct: Number(meanMer.toFixed(2)),
			minMerPct: Number(minMer.toFixed(2)),
			maxMerPct: Number(maxMer.toFixed(2)),
			spreadPct: Number(spread.toFixed(2)),
			discrimination,
		})
	}

	rows.sort((a, b) => {
		if (b.spreadPct !== a.spreadPct) return b.spreadPct - a.spreadPct
		return b.meanMerPct - a.meanMerPct
	})
	return rows
}
