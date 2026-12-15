import type {
	TtsAbVoteRecord,
	TtsAnomalySpan,
	TtsAnomalySpanKind,
	TtsDefectFlag,
	TtsHumanRatingRecord,
	TtsManifestSample,
	TtsRunDetailResponse,
	TtsSampleScoreRecord,
} from '@speedo/shared'

export interface TtsWaveformMarker {
	id: string
	kind: TtsAnomalySpanKind
	severity: 'warning' | 'flag'
	leftPct: number
	widthPct: number
	startMs: number
	endMs: number
	seekStartSec: number
	seekEndSec: number
	tone: 'warning' | 'danger' | 'info'
	detail?: string
}

export type TtsSampleSortBy =
	| 'defects'
	| 'lufs_drift'
	| 'snr_asc'
	| 'mer_desc'
	| 'human_asc'
	| 'sample_id'

export interface TtsSampleFilterState {
	search: string
	slice: string | 'all'
	defectFlag: TtsDefectFlag | 'all'
	onlyDefects: boolean
	onlyUnrated: boolean
	sortBy: TtsSampleSortBy
}

export interface TtsEvaluatedSampleRow {
	sample: TtsManifestSample
	score: TtsSampleScoreRecord
	humanRating: TtsHumanRatingRecord | null
	lufsDriftFromTarget: number | null
}

export interface TtsBlindAbItem {
	sampleId: string
	text: string
	language: string
	slice: string
	leftRunId: string
	rightRunId: string
	leftLufs: number | null
	rightLufs: number | null
	leftDurationMs: number | null
	rightDurationMs: number | null
	swapped: boolean
}

export function defaultTtsSampleFilter(): TtsSampleFilterState {
	return {
		search: '',
		slice: 'all',
		defectFlag: 'all',
		onlyDefects: false,
		onlyUnrated: false,
		sortBy: 'defects',
	}
}

function classifyMarkerTone(kind: TtsAnomalySpanKind): 'warning' | 'danger' | 'info' {
	switch (kind) {
		case 'leading_silence':
		case 'trailing_silence':
			return 'warning'
		case 'abnormal_pause':
		case 'clipping':
			return 'danger'
		case 'timbre_shift':
		case 'env_shift':
		case 'spurious_speaker_swap':
			return 'info'
	}
}

export function projectAnomalySpans(
	spans: readonly TtsAnomalySpan[],
	durationMs: number,
): TtsWaveformMarker[] {
	if (!Number.isFinite(durationMs) || durationMs <= 0) return []
	const durSec = durationMs / 1000
	return spans.map((span, idx) => {
		const start = Math.max(0, Math.min(durationMs, span.startMs))
		const end = Math.max(start, Math.min(durationMs, span.endMs))
		const leftPct = Number(((start / durationMs) * 100).toFixed(2))
		const rawWidthPct = ((end - start) / durationMs) * 100
		const widthPct = Number(Math.max(1.5, Math.min(100 - leftPct, rawWidthPct)).toFixed(2))
		const seekStartSec = Number(Math.max(0, start / 1000 - 1.5).toFixed(2))
		const seekEndSec = Number(Math.min(durSec, end / 1000 + 1.5).toFixed(2))
		return {
			id: `${span.kind}_${idx}_${Math.round(start)}`,
			kind: span.kind,
			severity: span.severity,
			leftPct,
			widthPct,
			startMs: start,
			endMs: end,
			seekStartSec,
			seekEndSec,
			tone: classifyMarkerTone(span.kind),
			...(span.detail ? { detail: span.detail } : {}),
		}
	})
}

export function buildTtsSampleRows(
	detail: TtsRunDetailResponse,
	filter: TtsSampleFilterState,
): TtsEvaluatedSampleRow[] {
	const sampleById = new Map(detail.samples.map((s) => [s.sampleId, s]))
	const ratingByKey = new Map(
		detail.humanRatings.map((r) => [`${r.sampleId}::${r.repeatIndex}`, r]),
	)
	const q = filter.search.trim().toLowerCase()

	const rows: TtsEvaluatedSampleRow[] = []
	for (const score of detail.scores) {
		const sample = sampleById.get(score.sampleId)
		if (!sample) continue
		const humanRating = ratingByKey.get(`${score.sampleId}::${score.repeatIndex}`) ?? null
		if (filter.slice !== 'all' && sample.slice !== filter.slice) continue
		if (filter.defectFlag !== 'all' && !score.defectFlags.includes(filter.defectFlag)) continue
		if (filter.onlyDefects && score.defectFlags.length === 0) continue
		if (filter.onlyUnrated && humanRating !== null) continue
		if (q) {
			const hay =
				`${sample.sampleId} ${sample.text} ${score.sttHypRaw ?? ''} ${score.defectFlags.join(' ')}`.toLowerCase()
			if (!hay.includes(q)) continue
		}
		const lufsDriftFromTarget =
			score.lufsIntegrated !== null ? Number(Math.abs(score.lufsIntegrated + 16).toFixed(2)) : null
		rows.push({ sample, score, humanRating, lufsDriftFromTarget })
	}

	return rows.sort((a, b) => {
		switch (filter.sortBy) {
			case 'defects': {
				const diff = b.score.defectFlags.length - a.score.defectFlags.length
				return diff !== 0 ? diff : a.sample.sampleId.localeCompare(b.sample.sampleId)
			}
			case 'lufs_drift': {
				const da = a.lufsDriftFromTarget ?? -1
				const db = b.lufsDriftFromTarget ?? -1
				return db - da || a.sample.sampleId.localeCompare(b.sample.sampleId)
			}
			case 'snr_asc': {
				const sa = a.score.snrDb ?? Number.POSITIVE_INFINITY
				const sb = b.score.snrDb ?? Number.POSITIVE_INFINITY
				return sa - sb || a.sample.sampleId.localeCompare(b.sample.sampleId)
			}
			case 'mer_desc': {
				const ma = a.score.sttNormMer ?? -1
				const mb = b.score.sttNormMer ?? -1
				return mb - ma || a.sample.sampleId.localeCompare(b.sample.sampleId)
			}
			case 'human_asc': {
				const ha = a.humanRating?.score05 ?? Number.POSITIVE_INFINITY
				const hb = b.humanRating?.score05 ?? Number.POSITIVE_INFINITY
				return ha - hb || a.sample.sampleId.localeCompare(b.sample.sampleId)
			}
			case 'sample_id':
				return (
					a.sample.sampleId.localeCompare(b.sample.sampleId) ||
					a.score.repeatIndex - b.score.repeatIndex
				)
		}
	})
}

export function applyRatingHotkey(currentScore05: number | null, key: string): number | null {
	if (key >= '0' && key <= '5') {
		return Number(key)
	}
	if (key === '.') {
		const base = currentScore05 ?? 3
		const floored = Math.floor(base)
		if (floored >= 5) return 5
		return base === floored ? floored + 0.5 : floored
	}
	if (key === 'ArrowUp') {
		return Math.min(5, Math.round(((currentScore05 ?? 2.5) + 0.5) * 2) / 2)
	}
	if (key === 'ArrowDown') {
		return Math.max(0, Math.round(((currentScore05 ?? 3) - 0.5) * 2) / 2)
	}
	return null
}

function hashDeterministicPair(seed: string): number {
	let h = 2166136261
	for (let i = 0; i < seed.length; i++) {
		h ^= seed.charCodeAt(i)
		h = Math.imul(h, 16777619)
	}
	return h >>> 0
}

export function buildBlindAbDeck(
	detailA: TtsRunDetailResponse,
	detailB: TtsRunDetailResponse,
	seed = 'blind-ab-v1',
): TtsBlindAbItem[] {
	const scoreBMap = new Map(
		detailB.scores.filter((s) => s.repeatIndex === 0 && s.audioRelPath).map((s) => [s.sampleId, s]),
	)
	const sampleById = new Map(detailA.samples.map((s) => [s.sampleId, s]))

	const deck: TtsBlindAbItem[] = []
	for (const scoreA of detailA.scores) {
		if (scoreA.repeatIndex !== 0 || !scoreA.audioRelPath) continue
		const scoreB = scoreBMap.get(scoreA.sampleId)
		const sample = sampleById.get(scoreA.sampleId)
		if (!scoreB || !sample) continue

		const h = hashDeterministicPair(
			`${seed}::${detailA.run.runId}::${detailB.run.runId}::${sample.sampleId}`,
		)
		const swapped = (h & 1) === 1
		deck.push({
			sampleId: sample.sampleId,
			text: sample.text,
			language: sample.language,
			slice: sample.slice,
			leftRunId: swapped ? detailB.run.runId : detailA.run.runId,
			rightRunId: swapped ? detailA.run.runId : detailB.run.runId,
			leftLufs: swapped ? scoreB.lufsIntegrated : scoreA.lufsIntegrated,
			rightLufs: swapped ? scoreA.lufsIntegrated : scoreB.lufsIntegrated,
			leftDurationMs: swapped ? scoreB.audioDurationMs : scoreA.audioDurationMs,
			rightDurationMs: swapped ? scoreA.audioDurationMs : scoreB.audioDurationMs,
			swapped,
		})
	}

	return deck
}

export function resolveBlindVoteWinner(
	choice: 'left' | 'right' | 'tie' | 'both_bad',
	swapped: boolean,
): TtsAbVoteRecord['winner'] {
	if (choice === 'tie' || choice === 'both_bad') return choice
	if (choice === 'left') return swapped ? 'b' : 'a'
	return swapped ? 'a' : 'b'
}
