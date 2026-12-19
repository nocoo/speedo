import type {
	DeploymentLocation,
	TtsProviderDescriptor,
	TtsRunSliceAggregateRecord,
	TtsRunSummaryItem,
} from '@speedo/shared'

import { resolveModelIdentity } from './model-identity.state.ts'
import type { TtsEloStanding } from './tts-ab-elo.state.ts'

export type TtsLeaderboardSortKey =
	| 'autoScore'
	| 'humanMos'
	| 'elo'
	| 'sttNormMer'
	| 'audioJudge'
	| 'snrP10'
	| 'ttfaP50'
	| 'rtfP50'
	| 'defectTotal'

export interface TtsLeaderboardFilter {
	datasetId: string | 'all'
	location: DeploymentLocation | 'all'
	search: string
	includeExcluded: boolean
}

export interface TtsLeaderboardRow {
	runId: string
	datasetId: string
	providerId: string
	displayName: string
	vendorId: string
	vendorName: string
	location: DeploymentLocation
	voiceId: string
	mode: string
	repeatCount: number
	excluded: boolean
	autoScore: number | null
	sttNormMerPct: number | null
	audioJudgeMean: number | null
	humanMosMean: number | null
	humanRatedCount: number
	elo: number | null
	eloCi95Low: number | null
	eloCi95High: number | null
	eloMatches: number
	lufsMean: number | null
	lufsStdLu: number | null
	snrP10Db: number | null
	ttfaP50Ms: number | null
	rtfP50: number | null
	noisyFloorRatePct: number | null
	abnormalPauseRatePct: number | null
	timbreShiftRatePct: number | null
	edgeSilenceFailRatePct: number | null
	totalDefectRatePct: number | null
	startedAt: string
}

export interface TtsParetoPoint {
	runId: string
	datasetId: string
	label: string
	vendorId: string
	vendorName: string
	providerId: string
	voiceId: string
	x: number
	y: number
	sttNormMerPct: number | null
	lufsMean: number | null
	snrP10Db: number | null
	startedAt: string
	paretoOptimal: boolean
}

export function defaultTtsLeaderboardFilter(): TtsLeaderboardFilter {
	return {
		datasetId: 'all',
		location: 'all',
		search: '',
		includeExcluded: false,
	}
}

/**
 * Pure objective 0–100 score from STT intelligibility, Audio-LLM score, and acoustic guardrails.
 * Never blends human MOS or Blind A/B Elo so human judgment remains cleanly separated.
 */
export function computeTtsAutoScore(overall: TtsRunSliceAggregateRecord | null): number | null {
	if (!overall || overall.sampleCount === 0) return null

	let weightedSum = 0
	let weightTotal = 0

	if (overall.sttNormMer !== null && Number.isFinite(overall.sttNormMer)) {
		const intel = Math.max(0, Math.min(100, (1 - overall.sttNormMer) * 100))
		weightedSum += intel * 0.35
		weightTotal += 0.35
	}

	if (overall.audioJudgeMean !== null && Number.isFinite(overall.audioJudgeMean)) {
		const judgePct = Math.max(0, Math.min(100, ((overall.audioJudgeMean - 1) / 4) * 100))
		weightedSum += judgePct * 0.35
		weightTotal += 0.35
	}

	const hasAcousticDefects =
		overall.noisyFloorRate !== null ||
		overall.abnormalPauseRate !== null ||
		overall.timbreShiftRate !== null ||
		overall.edgeSilenceFailRate !== null
	if (hasAcousticDefects) {
		const noisy = overall.noisyFloorRate ?? 0
		const pause = overall.abnormalPauseRate ?? 0
		const timbre = overall.timbreShiftRate ?? 0
		const edge = overall.edgeSilenceFailRate ?? 0
		const penalty = 100 * (0.3 * noisy + 0.3 * pause + 0.25 * timbre + 0.15 * edge)
		const clean = Math.max(0, Math.min(100, 100 - penalty))
		weightedSum += clean * 0.3
		weightTotal += 0.3
	}

	if (weightTotal === 0) return null
	return Number((weightedSum / weightTotal).toFixed(1))
}

function toPct(rate: number | null | undefined, digits = 1): number | null {
	if (rate === null || rate === undefined || !Number.isFinite(rate)) return null
	return Number((rate * 100).toFixed(digits))
}

export function formatTtsDefectRate(ratePct: number | null): string {
	if (ratePct === null || !Number.isFinite(ratePct)) return 'N/A'
	return `${ratePct.toFixed(1)}%`
}

export function getTtsDefectTone(
	ratePct: number | null,
): 'neutral' | 'success' | 'warning' | 'danger' {
	if (ratePct === null || !Number.isFinite(ratePct)) return 'neutral'
	if (ratePct <= 5) return 'success'
	if (ratePct <= 20) return 'warning'
	return 'danger'
}

export function buildTtsLeaderboardRows(
	runs: readonly TtsRunSummaryItem[],
	providers: readonly TtsProviderDescriptor[],
	eloStandings: readonly TtsEloStanding[],
	excludedRunIds: readonly string[],
	filter: TtsLeaderboardFilter,
	sortKey: TtsLeaderboardSortKey = 'autoScore',
	sortDir: 'asc' | 'desc' = 'desc',
): TtsLeaderboardRow[] {
	const excludedSet = new Set(excludedRunIds)
	const eloByRunId = new Map(eloStandings.map((e) => [e.runId, e]))
	const query = filter.search.trim().toLowerCase()

	const rows: TtsLeaderboardRow[] = []
	for (const item of runs) {
		if (item.run.status !== 'completed') continue
		const excluded = excludedSet.has(item.run.runId)
		if (excluded && !filter.includeExcluded) continue
		if (filter.datasetId !== 'all' && item.run.datasetId !== filter.datasetId) continue

		const identity = resolveModelIdentity(item.run.providerId, providers as never[])
		if (filter.location !== 'all' && identity.location !== filter.location) continue

		if (query) {
			const hay =
				`${identity.canonicalName} ${item.run.providerId} ${item.run.voiceId} ${item.run.datasetId}`.toLowerCase()
			if (!hay.includes(query)) continue
		}

		const o = item.overall
		const elo = eloByRunId.get(item.run.runId)
		const noisy = toPct(o?.noisyFloorRate)
		const pause = toPct(o?.abnormalPauseRate)
		const timbre = toPct(o?.timbreShiftRate)
		const edge = toPct(o?.edgeSilenceFailRate)
		const hasAnyDefect = noisy !== null || pause !== null || timbre !== null || edge !== null
		const totalDefectRatePct = hasAnyDefect
			? Number(((noisy ?? 0) + (pause ?? 0) + (timbre ?? 0) + (edge ?? 0)).toFixed(1))
			: null

		rows.push({
			runId: item.run.runId,
			datasetId: item.run.datasetId,
			providerId: item.run.providerId,
			displayName: identity.canonicalName,
			vendorId: identity.vendorId,
			vendorName: identity.vendorName,
			location: identity.location,
			voiceId: item.run.voiceId,
			mode: item.run.mode,
			repeatCount: item.run.repeatCount,
			excluded,
			autoScore: computeTtsAutoScore(o),
			sttNormMerPct: toPct(o?.sttNormMer, 2),
			audioJudgeMean: o?.audioJudgeMean ?? null,
			humanMosMean: o?.humanMosMean ?? null,
			humanRatedCount: o?.humanRatedCount ?? 0,
			elo: elo ? elo.elo : null,
			eloCi95Low: elo ? elo.ci95Low : null,
			eloCi95High: elo ? elo.ci95High : null,
			eloMatches: elo?.matches ?? 0,
			lufsMean: o?.lufsMean ?? null,
			lufsStdLu: o?.lufsStdLu ?? null,
			snrP10Db: o?.snrP10Db ?? null,
			ttfaP50Ms: o?.ttfaP50Ms ?? null,
			rtfP50: o?.rtfP50 ?? null,
			noisyFloorRatePct: noisy,
			abnormalPauseRatePct: pause,
			timbreShiftRatePct: timbre,
			edgeSilenceFailRatePct: edge,
			totalDefectRatePct,
			startedAt: item.run.startedAt,
		})
	}

	const getVal = (row: TtsLeaderboardRow): number | null => {
		switch (sortKey) {
			case 'autoScore':
				return row.autoScore
			case 'humanMos':
				return row.humanMosMean
			case 'elo':
				return row.elo
			case 'sttNormMer':
				return row.sttNormMerPct
			case 'audioJudge':
				return row.audioJudgeMean
			case 'snrP10':
				return row.snrP10Db
			case 'ttfaP50':
				return row.ttfaP50Ms
			case 'rtfP50':
				return row.rtfP50
			case 'defectTotal':
				return row.totalDefectRatePct
		}
	}

	return rows.sort((a, b) => {
		const va = getVal(a)
		const vb = getVal(b)
		if (va === null && vb === null) return b.startedAt.localeCompare(a.startedAt)
		if (va === null) return 1
		if (vb === null) return -1
		const diff = sortDir === 'asc' ? va - vb : vb - va
		return diff !== 0 ? diff : b.startedAt.localeCompare(a.startedAt)
	})
}

export function buildTtsParetoPoints(
	rows: readonly TtsLeaderboardRow[],
	xMetric: 'ttfa' | 'rtf',
	yMetric: 'auto' | 'human' | 'elo',
): TtsParetoPoint[] {
	const pts: TtsParetoPoint[] = []
	for (const row of rows) {
		const x = xMetric === 'ttfa' ? row.ttfaP50Ms : row.rtfP50
		const y = yMetric === 'auto' ? row.autoScore : yMetric === 'human' ? row.humanMosMean : row.elo
		if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) continue
		pts.push({
			runId: row.runId,
			datasetId: row.datasetId,
			label: `${row.displayName} (${row.voiceId})`,
			vendorId: row.vendorId,
			vendorName: row.vendorName,
			providerId: row.providerId,
			voiceId: row.voiceId,
			x,
			y,
			sttNormMerPct: row.sttNormMerPct,
			lufsMean: row.lufsMean,
			snrP10Db: row.snrP10Db,
			startedAt: row.startedAt,
			paretoOptimal: false,
		})
	}

	// Lower X (latency/RTF) and Higher Y (quality) is optimal
	for (let i = 0; i < pts.length; i++) {
		const a = pts[i]
		if (!a) continue
		let dominated = false
		for (let j = 0; j < pts.length; j++) {
			if (i === j) continue
			const b = pts[j]
			if (!b) continue
			if (b.x <= a.x && b.y >= a.y && (b.x < a.x || b.y > a.y)) {
				dominated = true
				break
			}
		}
		a.paretoOptimal = !dominated
	}

	return pts.sort((a, b) => a.x - b.x || b.y - a.y)
}
