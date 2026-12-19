import type {
	TtsHumanRatingRecord,
	TtsRunSliceAggregateRecord,
	TtsSampleScoreRecord,
} from '@speedo/shared'

import { quantile } from '../../scoring/stream-analyzer.ts'

export interface TtsRunAggregationSummary {
	slices: TtsRunSliceAggregateRecord[]
	repeatLufsSpreadLu: number | null
	loudnessInconsistent: boolean
}

function mean(values: readonly number[]): number | null {
	if (values.length === 0) return null
	return values.reduce((a, b) => a + b, 0) / values.length
}

function sampleStd(values: readonly number[]): number | null {
	if (values.length < 2) return values.length === 1 ? 0 : null
	const m = values.reduce((a, b) => a + b, 0) / values.length
	const variance = values.reduce((a, v) => a + (v - m) ** 2, 0) / values.length
	return Math.sqrt(variance)
}

function computeSliceAggregate(
	runId: string,
	sliceKey: string,
	rows: readonly TtsSampleScoreRecord[],
	humanRatingsByKey: ReadonlyMap<string, TtsHumanRatingRecord>,
): TtsRunSliceAggregateRecord {
	const total = rows.length
	const okRows = rows.filter((r) => r.callStatus === 'ok')
	const okCount = okRows.length
	const failureRate = total > 0 ? (total - okCount) / total : 0

	const ttfas = okRows.map((r) => r.ttfaMs).filter((v): v is number => v !== null)
	const rtfs = okRows.map((r) => r.rtf).filter((v): v is number => v !== null)
	const normMers = okRows.map((r) => r.sttNormMer).filter((v): v is number => v !== null)
	const fmtMers = okRows.map((r) => r.sttFmtMer).filter((v): v is number => v !== null)
	const lufsValues = okRows.map((r) => r.lufsIntegrated).filter((v): v is number => v !== null)
	const noiseFloors = okRows.map((r) => r.noiseFloorDbfs).filter((v): v is number => v !== null)
	const snrs = okRows.map((r) => r.snrDb).filter((v): v is number => v !== null)
	const dnsmosOvrls = okRows.map((r) => r.dnsmosOvrl).filter((v): v is number => v !== null)
	const dnsmosBaks = okRows.map((r) => r.dnsmosBak).filter((v): v is number => v !== null)
	const utmosValues = okRows.map((r) => r.utmosScore).filter((v): v is number => v !== null)
	const simRefs = okRows.map((r) => r.speakerSimRef).filter((v): v is number => v !== null)
	const audioJudges = okRows.map((r) => r.audioJudgeOverall).filter((v): v is number => v !== null)
	const audioConsistencies = okRows
		.map((r) => r.audioJudgeConsistency)
		.filter((v): v is number => v !== null)

	const lufsMean = mean(lufsValues)
	const lufsStdLu = sampleStd(lufsValues)
	const lufsSpreadLu =
		lufsValues.length >= 2 ? Math.max(...lufsValues) - Math.min(...lufsValues) : null
	const lufsP95 = quantile(lufsValues, 0.95)
	const lufsP05 = quantile(lufsValues, 0.05)
	const lufsP95P05Lu =
		lufsValues.length >= 2 && lufsP95 !== null && lufsP05 !== null ? lufsP95 - lufsP05 : null

	const rateOf = (flag: string): number | null => {
		if (okCount === 0) return null
		const hits = okRows.filter((r) => r.defectFlags.includes(flag as never)).length
		return hits / okCount
	}

	const humanScores: number[] = []
	for (const r of rows) {
		const hr = humanRatingsByKey.get(`${r.sampleId}::${r.repeatIndex}`)
		if (hr) humanScores.push(hr.score05)
	}

	return {
		runId,
		sliceKey,
		sampleCount: total,
		failureRate,
		ttfaP50Ms: quantile(ttfas, 0.5),
		ttfaP95Ms: quantile(ttfas, 0.95),
		rtfP50: quantile(rtfs, 0.5),
		rtfP95: quantile(rtfs, 0.95),
		sttNormMer: mean(normMers),
		sttFmtMer: mean(fmtMers),
		lufsMean,
		lufsStdLu,
		lufsSpreadLu,
		lufsP95P05Lu,
		clippingRate: rateOf('clipping'),
		noiseFloorP90Dbfs: quantile(noiseFloors, 0.9),
		snrP10Db: quantile(snrs, 0.1),
		noisyFloorRate: rateOf('noisy_floor'),
		edgeSilenceFailRate: rateOf('excessive_edge_silence'),
		abnormalPauseRate: rateOf('abnormal_pause'),
		timbreShiftRate: rateOf('timbre_shift'),
		dnsmosOvrlMean: mean(dnsmosOvrls),
		dnsmosBakMean: mean(dnsmosBaks),
		utmosMean: mean(utmosValues),
		speakerSimRefMean: mean(simRefs),
		audioJudgeMean: mean(audioJudges),
		audioJudgeConsistencyMean: mean(audioConsistencies),
		humanMosMean: mean(humanScores),
		humanRatedCount: humanScores.length,
	}
}

export function aggregateTtsRunSlices(
	runId: string,
	scores: readonly TtsSampleScoreRecord[],
	sliceLookup?: (sampleId: string) => readonly string[],
	humanRatings: readonly TtsHumanRatingRecord[] = [],
): TtsRunAggregationSummary {
	const humanRatingsByKey = new Map<string, TtsHumanRatingRecord>()
	for (const hr of humanRatings) {
		humanRatingsByKey.set(`${hr.sampleId}::${hr.repeatIndex}`, hr)
	}

	const overall = computeSliceAggregate(runId, 'ALL', scores, humanRatingsByKey)
	const buckets = new Map<string, TtsSampleScoreRecord[]>()
	if (sliceLookup) {
		for (const row of scores) {
			for (const sliceKey of sliceLookup(row.sampleId)) {
				const list = buckets.get(sliceKey) ?? []
				list.push(row)
				buckets.set(sliceKey, list)
			}
		}
	}

	const slices: TtsRunSliceAggregateRecord[] = [overall]
	for (const key of [...buckets.keys()].sort()) {
		const rows = buckets.get(key)
		if (rows && rows.length > 0) {
			slices.push(computeSliceAggregate(runId, key, rows, humanRatingsByKey))
		}
	}

	const lufsBySample = new Map<string, number[]>()
	for (const row of scores) {
		if (row.callStatus === 'ok' && row.lufsIntegrated !== null) {
			const list = lufsBySample.get(row.sampleId) ?? []
			list.push(row.lufsIntegrated)
			lufsBySample.set(row.sampleId, list)
		}
	}
	let repeatLufsSpreadLu: number | null = null
	for (const vals of lufsBySample.values()) {
		if (vals.length < 2) continue
		const spread = Math.max(...vals) - Math.min(...vals)
		if (repeatLufsSpreadLu === null || spread > repeatLufsSpreadLu) {
			repeatLufsSpreadLu = spread
		}
	}

	const loudnessInconsistent =
		(overall.lufsStdLu !== null && overall.lufsStdLu > 2.5) ||
		(overall.lufsSpreadLu !== null && overall.lufsSpreadLu > 6.0)

	return { slices, repeatLufsSpreadLu, loudnessInconsistent }
}
