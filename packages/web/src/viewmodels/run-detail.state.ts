import {
	type DatasetRunSelector,
	type EvalRunRecord,
	type EvaluatedSampleDetail,
	isDisputedForAudioArbitration,
	resolvePrimarySampleMer,
	resolvePrimarySliceMer,
	type RunSummaryItem,
	type SliceAggregateRecord,
} from '@speedo/shared'

import { type Locale, translate } from '../i18n/index.ts'
import { computeRevisionLagMs } from './leaderboard-compare.state.ts'

export type RunCaseFilter = 'all' | 'ok' | 'issues' | 'high-mer' | 'audited'

export type RunCaseSort = 'order' | 'worst-mer' | 'slowest'

export interface RunEnvFacts {
	hostname: string | null
	platform: string | null
	cpuModel: string | null
	cpuCores: number | null
	bunVersion: string | null
	loopLagP50Ms: number | null
	loopLagP99Ms: number | null
	loopLagMaxMs: number | null
	totalSentChunks: number | null
	totalLateChunks: number | null
	lateChunkPct: number | null
}

export interface RunExecutionStats {
	totalCases: number
	okCount: number
	emptyCount: number
	errorCount: number
	auditedCount: number
	redlineBreachCount: number
	wallDurationMs: number | null
	totalAudioMs: number
	avgCaseMs: number | null
}

export interface RunSliceBreakdownRow {
	sliceKey: string
	sliceLabel: string
	sampleCount: number
	speechSampleCount: number
	normMerPct: number | null
	ruleMerPct: number | null
	semMerPct: number | null
	cerPct: number | null
	fmtMerPct: number | null
	subRatePct: number | null
	delRatePct: number | null
	insRatePct: number | null
	entityFnrPct: number | null
	failureRatePct: number
	emptyRatePct: number
	rtfxThroughput: number | null
	ttftP50Ms: number | null
	wfcP50Ms: number | null
	stableLatencyP50Ms: number | null
	stableLatencyP90Ms: number | null
	revisionLagP50Ms: number | null
	wbeMaeMs: number | null
	wtsF1_100msPct: number | null
	wtsF1_50msPct: number | null
	falseEmissionRatePct: number | null
}

function readString(obj: Record<string, unknown>, key: string): string | null {
	const v = obj[key]
	return typeof v === 'string' && v.trim() ? v : null
}

function readFiniteNumber(obj: Record<string, unknown>, key: string): number | null {
	const v = obj[key]
	return typeof v === 'number' && Number.isFinite(v) ? v : null
}

export function extractRunEnvFacts(envSnapshot: Record<string, unknown>): RunEnvFacts {
	const rawLoopLag = envSnapshot.loopLag
	const loopLag =
		rawLoopLag && typeof rawLoopLag === 'object' ? (rawLoopLag as Record<string, unknown>) : null

	return {
		hostname: readString(envSnapshot, 'hostname'),
		platform: readString(envSnapshot, 'platform'),
		cpuModel: readString(envSnapshot, 'cpuModel'),
		cpuCores: readFiniteNumber(envSnapshot, 'cpuLogicalCores'),
		bunVersion: readString(envSnapshot, 'bunVersion'),
		loopLagP50Ms: loopLag ? readFiniteNumber(loopLag, 'p50Ms') : null,
		loopLagP99Ms: loopLag ? readFiniteNumber(loopLag, 'p99Ms') : null,
		loopLagMaxMs: loopLag ? readFiniteNumber(loopLag, 'maxMs') : null,
		totalSentChunks: readFiniteNumber(envSnapshot, 'totalSentChunks'),
		totalLateChunks: readFiniteNumber(envSnapshot, 'totalLateChunks'),
		lateChunkPct: readFiniteNumber(envSnapshot, 'lateChunkPct'),
	}
}

export function computeRunExecutionStats(
	run: EvalRunRecord,
	details: readonly EvaluatedSampleDetail[],
): RunExecutionStats {
	let okCount = 0
	let emptyCount = 0
	let errorCount = 0
	let auditedCount = 0
	let redlineBreachCount = 0
	let totalAudioMs = 0
	let latencySum = 0
	let latencyCount = 0

	for (const { score, sample } of details) {
		if (score.callStatus === 'ok') okCount++
		else if (score.callStatus === 'empty') emptyCount++
		else errorCount++

		if (score.auditTag) auditedCount++
		if (
			score.callStatus !== 'ok' ||
			score.falseEmission > 0 ||
			score.hasLooping > 0 ||
			score.prematureCutoff > 0
		) {
			redlineBreachCount++
		}
		totalAudioMs += sample.audio.durationMs
		if (score.wallElapsedMs !== null && Number.isFinite(score.wallElapsedMs)) {
			latencySum += score.wallElapsedMs
			latencyCount++
		}
	}

	let wallDurationMs: number | null =
		run.batchWallMs !== null && Number.isFinite(run.batchWallMs) ? run.batchWallMs : null
	if (wallDurationMs === null && run.completedAt) {
		const startMs = Date.parse(run.startedAt)
		const endMs = Date.parse(run.completedAt)
		if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
			wallDurationMs = endMs - startMs
		}
	}

	return {
		totalCases: details.length > 0 ? details.length : run.selectedSampleCount,
		okCount,
		emptyCount,
		errorCount,
		auditedCount,
		redlineBreachCount,
		wallDurationMs,
		totalAudioMs,
		avgCaseMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : null,
	}
}

function toPct(rate: number | null | undefined): number | null {
	if (rate === null || rate === undefined || !Number.isFinite(rate)) return null
	return Number((rate * 100).toFixed(2))
}

export function buildRunSliceBreakdown(
	slices: readonly SliceAggregateRecord[],
): RunSliceBreakdownRow[] {
	return slices
		.filter((s) => s.sliceKey !== 'ALL')
		.map((s) => ({
			sliceKey: s.sliceKey,
			sliceLabel: s.sliceKey.replace(/^slice:/, ''),
			sampleCount: s.sampleCount,
			speechSampleCount: s.speechSampleCount,
			normMerPct: toPct(resolvePrimarySliceMer(s)),
			ruleMerPct: toPct(s.normMer),
			semMerPct: toPct(s.extMetrics?.semMer),
			cerPct: toPct(s.extMetrics?.criticalErrorRate),
			fmtMerPct: toPct(s.fmtMer),
			subRatePct: toPct(s.subRate),
			delRatePct: toPct(s.delRate),
			insRatePct: toPct(s.insRate),
			entityFnrPct: toPct(s.entityFnr),
			failureRatePct: Number((s.failureRate * 100).toFixed(1)),
			emptyRatePct: Number((s.emptyRate * 100).toFixed(1)),
			rtfxThroughput: s.rtfxThroughput,
			ttftP50Ms: s.ttftP50Ms,
			wfcP50Ms: s.wfcP50Ms,
			stableLatencyP50Ms: s.stableLatencyP50Ms,
			stableLatencyP90Ms: s.stableLatencyP90Ms,
			revisionLagP50Ms: computeRevisionLagMs(s.wfcP50Ms, s.stableLatencyP50Ms),
			wbeMaeMs: s.extMetrics?.wbeMaeMs ?? null,
			wtsF1_100msPct: toPct(s.extMetrics?.wtsF1_100ms),
			wtsF1_50msPct: toPct(s.extMetrics?.wtsF1_50ms),
			falseEmissionRatePct: toPct(s.falseEmissionRate),
		}))
		.sort((a, b) => {
			if (a.normMerPct !== null && b.normMerPct !== null && a.normMerPct !== b.normMerPct) {
				return b.normMerPct - a.normMerPct
			}
			if (a.normMerPct !== null && b.normMerPct === null) return -1
			if (a.normMerPct === null && b.normMerPct !== null) return 1
			return b.sampleCount - a.sampleCount
		})
}

export function filterAndSortRunCases(
	details: readonly EvaluatedSampleDetail[],
	options: {
		filter: RunCaseFilter
		slice: string
		query: string
		sortBy: RunCaseSort
	},
): EvaluatedSampleDetail[] {
	const trimmed = options.query.trim().toLowerCase()
	const filtered = details.filter(({ score, sample }) => {
		if (options.slice !== 'all' && sample.tags.slice !== options.slice) return false
		if (options.filter === 'ok' && score.callStatus !== 'ok') return false
		if (options.filter === 'issues' && score.callStatus === 'ok') return false
		if (options.filter === 'high-mer') {
			const primaryErr = resolvePrimarySampleMer(score)
			if (primaryErr === null || primaryErr < 0.15) return false
		}
		if (options.filter === 'audited' && !score.auditTag) return false
		if (!trimmed) return true
		return (
			sample.sampleId.toLowerCase().includes(trimmed) ||
			sample.tags.slice.toLowerCase().includes(trimmed) ||
			sample.groundTruth.language.toLowerCase().includes(trimmed) ||
			sample.groundTruth.refFormatted.toLowerCase().includes(trimmed) ||
			(score.hypRaw?.toLowerCase().includes(trimmed) ?? false) ||
			(score.errorMessage?.toLowerCase().includes(trimmed) ?? false) ||
			(score.auditNote?.toLowerCase().includes(trimmed) ?? false)
		)
	})

	if (options.sortBy === 'worst-mer') {
		return [...filtered].sort((a, b) => {
			const av = resolvePrimarySampleMer(a.score) ?? -1
			const bv = resolvePrimarySampleMer(b.score) ?? -1
			return bv - av
		})
	}
	if (options.sortBy === 'slowest') {
		return [...filtered].sort((a, b) => {
			const av = a.score.wallElapsedMs ?? -1
			const bv = b.score.wallElapsedMs ?? -1
			return bv - av
		})
	}
	return filtered
}

export function pickBestComparePeer(
	targetRun: RunSummaryItem,
	allRuns: readonly RunSummaryItem[],
): string | null {
	const others = allRuns.filter((r) => r.run.runId !== targetRun.run.runId)
	if (others.length === 0) return null

	const exactHashPeer = others.find(
		(r) =>
			r.run.selectedSamplesSha256 === targetRun.run.selectedSamplesSha256 &&
			r.run.mode === targetRun.run.mode,
	)
	if (exactHashPeer) return exactHashPeer.run.runId

	const sameSuitePeer = others.find(
		(r) => r.run.datasetId === targetRun.run.datasetId && r.run.mode === targetRun.run.mode,
	)
	if (sameSuitePeer) return sameSuitePeer.run.runId

	return others[0]?.run.runId ?? null
}

export function summarizeRunSelector(
	selector: DatasetRunSelector,
	locale: Locale = 'en',
): string[] {
	const pills: string[] = []
	if (selector.slices && selector.slices.length > 0) {
		pills.push(
			translate(locale, 'runs.detail.selector.slices', { items: selector.slices.join(', ') }),
		)
	}
	if (selector.tiers && selector.tiers.length > 0) {
		pills.push(
			translate(locale, 'runs.detail.selector.tiers', { items: selector.tiers.join(', ') }),
		)
	}
	if (selector.languages && selector.languages.length > 0) {
		pills.push(
			translate(locale, 'runs.detail.selector.langs', { items: selector.languages.join(', ') }),
		)
	}
	if (selector.requireWordAlignments) {
		pills.push(translate(locale, 'runs.detail.selector.mfaOnly'))
	}
	if (selector.fixtureMode && selector.fixtureMode !== 'include') {
		pills.push(
			translate(
				locale,
				selector.fixtureMode === 'exclude'
					? 'runs.detail.selector.nonSpeechExclude'
					: 'runs.detail.selector.nonSpeechOnly',
			),
		)
	}
	if (selector.maxSamples !== undefined) {
		pills.push(translate(locale, 'runs.detail.selector.limit', { count: selector.maxSamples }))
	}
	if (pills.length === 0) pills.push(translate(locale, 'runs.detail.selector.fullSuite'))
	return pills
}

export function countDisputedArbitrationCandidates(
	details: readonly EvaluatedSampleDetail[],
): number {
	let count = 0
	for (const { score, sample } of details) {
		if (isDisputedForAudioArbitration(score, sample)) count++
	}
	return count
}

export function countAudioArbitratedSamples(details: readonly EvaluatedSampleDetail[]): {
	total: number
	waived: number
} {
	let total = 0
	let waived = 0
	for (const { score } of details) {
		if (!score.extMetrics?.audioArbOutcome) continue
		total++
		if (score.extMetrics.audioArbOverrodeSemantic) waived++
	}
	return { total, waived }
}
