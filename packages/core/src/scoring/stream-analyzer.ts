import type { ManifestSample, StreamTraceRecord, WordLatencyPoint } from '@speedo/shared'

import { alignMerUnits } from './mer.ts'
import { normalizeFormatted, normalizeSpoken, tokenizeMerUnits } from './normalizer.ts'

export interface StreamAnalysisMetrics {
	finalText: string
	ttftMs: number | null
	wfcMedianMs: number | null
	stableLatencyMedianMs: number | null
	endpointLatencyMs: number | null
	prematureCutoff: number
	neFormatted: number | null
	neNormalized: number | null
	wordTimings: WordLatencyPoint[]
}

interface SnapshotView {
	recvOffsetMs: number
	isFinal: boolean
	eventType: string
	rawText: string
	normUnits: string[]
	fmtUnits: string[]
}

export function analyzeStreamTrace(
	sample: ManifestSample,
	records: readonly StreamTraceRecord[],
	supportsPartials: boolean,
): StreamAnalysisMetrics {
	const snapshots: SnapshotView[] = []
	const lang = sample.groundTruth.language

	for (const rec of records) {
		if (rec.kind !== 'event_recv' || rec.eventType === 'error') continue
		const fmtText = normalizeFormatted(rec.cumulativeText)
		const normText = normalizeSpoken(rec.cumulativeText, lang)
		snapshots.push({
			recvOffsetMs: rec.recvOffsetMs,
			isFinal: rec.isFinal || rec.eventType === 'final' || rec.eventType === 'endpoint',
			eventType: rec.eventType,
			rawText: fmtText,
			normUnits: tokenizeMerUnits(normText, false),
			fmtUnits: tokenizeMerUnits(fmtText, true),
		})
	}

	if (snapshots.length === 0) {
		return {
			finalText: '',
			ttftMs: null,
			wfcMedianMs: null,
			stableLatencyMedianMs: null,
			endpointLatencyMs: null,
			prematureCutoff: 0,
			neFormatted: null,
			neNormalized: null,
			wordTimings: [],
		}
	}

	const finalSnap = snapshots[snapshots.length - 1]
	if (!finalSnap) {
		return {
			finalText: '',
			ttftMs: null,
			wfcMedianMs: null,
			stableLatencyMedianMs: null,
			endpointLatencyMs: null,
			prematureCutoff: 0,
			neFormatted: null,
			neNormalized: null,
			wordTimings: [],
		}
	}
	const isSpeech = !sample.groundTruth.isNonSpeechFixture

	let ttftMs: number | null = null
	if (supportsPartials && isSpeech && sample.audio.speechOnsetMs !== null) {
		const firstNonEmpty = snapshots.find((s) => s.normUnits.length > 0 || s.fmtUnits.length > 0)
		if (firstNonEmpty) {
			ttftMs = firstNonEmpty.recvOffsetMs - sample.audio.speechOnsetMs
		}
	}

	let endpointLatencyMs: number | null = null
	let prematureCutoff = 0
	if (isSpeech && sample.audio.speechOffsetMs !== null && finalSnap.normUnits.length > 0) {
		let lastChangeSnap = finalSnap
		for (let i = snapshots.length - 1; i > 0; i--) {
			const cur = snapshots[i]
			const prev = snapshots[i - 1]
			if (!cur || !prev) continue
			if (cur.rawText !== prev.rawText) {
				lastChangeSnap = cur
				break
			}
			lastChangeSnap = prev
		}
		const firstFinalAtEnd =
			snapshots.find((s) => s.isFinal && s.rawText === finalSnap.rawText) ?? lastChangeSnap
		const tauFinal = firstFinalAtEnd.recvOffsetMs

		if (tauFinal < sample.audio.speechOffsetMs - 50) {
			prematureCutoff = 1
		} else {
			endpointLatencyMs = tauFinal - sample.audio.speechOffsetMs
		}
	}

	const neFormatted = computeNormalizedErasure(snapshots.map((s) => s.fmtUnits))
	const neNormalized = computeNormalizedErasure(snapshots.map((s) => s.normUnits))

	const wordTimings: WordLatencyPoint[] = []
	if (isSpeech && sample.wordAlignments.length > 0 && finalSnap.normUnits.length > 0) {
		const refUnits = sample.wordAlignments.map((w) =>
			normalizeSpoken(w.unit, lang).replace(/\s+/g, ''),
		)
		const finalAlign = alignMerUnits(refUnits, finalSnap.normUnits)

		// Map matched reference word index j -> aligned hypothesis index kHat in O_M
		const matchedPairs: Array<{ refIdx: number; hypIdx: number }> = []
		let rCursor = 0
		let hCursor = 0
		for (const step of finalAlign.steps) {
			if (step.op === 'eq') {
				matchedPairs.push({ refIdx: rCursor, hypIdx: hCursor })
				rCursor++
				hCursor++
			} else if (step.op === 'sub') {
				rCursor++
				hCursor++
			} else if (step.op === 'del') {
				rCursor++
			} else {
				hCursor++
			}
		}

		// Resolve first snapshot m where each matched refIdx appears as `eq` for WFC.
		// Deduplicates unchanged partial normUnits, slices refUnits to a bounded prefix proportional
		// to the partial length (preventing quadratic blowup on 5-min utterances and false late matches),
		// and exits early once every matched reference word has its WFC timestamp.
		const firstSnapIdxByRef = new Map<number, number>()
		const targetRefSet = new Set(matchedPairs.map((p) => p.refIdx))
		let prevNormUnits: readonly string[] | null = null

		for (let m = 0; m < snapshots.length && firstSnapIdxByRef.size < targetRefSet.size; m++) {
			const snap = snapshots[m]
			if (!snap || snap.normUnits.length === 0) continue
			if (
				prevNormUnits &&
				prevNormUnits.length === snap.normUnits.length &&
				hasIdenticalPrefix(prevNormUnits, snap.normUnits, prevNormUnits.length)
			) {
				continue
			}
			prevNormUnits = snap.normUnits

			const prefixLen = Math.min(
				refUnits.length,
				Math.max(snap.normUnits.length + 24, Math.ceil(snap.normUnits.length * 1.25)),
			)
			const refSlice = prefixLen < refUnits.length ? refUnits.slice(0, prefixLen) : refUnits
			const al = alignMerUnits(refSlice, snap.normUnits)
			let rc = 0
			for (const st of al.steps) {
				if (st.op === 'eq') {
					if (targetRefSet.has(rc) && !firstSnapIdxByRef.has(rc)) {
						firstSnapIdxByRef.set(rc, m)
					}
					rc++
				} else if (st.op === 'sub' || st.op === 'del') {
					rc++
				}
			}
		}

		for (const { refIdx, hypIdx } of matchedPairs) {
			const alignment = sample.wordAlignments[refIdx]
			if (!alignment) continue

			const firstIdx = firstSnapIdxByRef.get(refIdx) ?? -1
			const firstSnap = firstIdx >= 0 ? snapshots[firstIdx] : undefined
			const wfcMs = firstSnap ? firstSnap.recvOffsetMs - alignment.endMs : null

			let stableIdx = snapshots.length - 1
			for (let m = snapshots.length - 1; m >= 0; m--) {
				const cand = snapshots[m]?.normUnits
				if (!cand || !hasIdenticalPrefix(cand, finalSnap.normUnits, hypIdx + 1)) {
					break
				}
				stableIdx = m
			}
			const stableSnap = snapshots[stableIdx] ?? finalSnap
			const stableLatencyMs = stableSnap.recvOffsetMs - alignment.endMs

			wordTimings.push({
				unit: alignment.unit,
				endMs: alignment.endMs,
				wfcMs,
				stableLatencyMs,
			})
		}
	}

	const wfcVals = wordTimings.map((w) => w.wfcMs).filter((v): v is number => v !== null)
	const stableVals = wordTimings
		.map((w) => w.stableLatencyMs)
		.filter((v): v is number => v !== null)

	return {
		finalText: finalSnap.rawText,
		ttftMs,
		wfcMedianMs: quantile(wfcVals, 0.5),
		stableLatencyMedianMs: quantile(stableVals, 0.5),
		endpointLatencyMs,
		prematureCutoff,
		neFormatted,
		neNormalized,
		wordTimings,
	}
}

export function computeNormalizedErasure(
	sequenceOfUnits: ReadonlyArray<readonly string[]>,
): number | null {
	const finalUnits = sequenceOfUnits[sequenceOfUnits.length - 1]
	if (!finalUnits || finalUnits.length === 0) return null
	if (sequenceOfUnits.length === 1) return 0

	let erasedTotal = 0
	for (let m = 1; m < sequenceOfUnits.length; m++) {
		const prev = sequenceOfUnits[m - 1]
		const curr = sequenceOfUnits[m]
		if (!prev || !curr) continue
		const lcp = longestCommonPrefixLen(prev, curr)
		erasedTotal += prev.length - lcp
	}
	return erasedTotal / finalUnits.length
}

export function quantile(values: readonly number[], q: number): number | null {
	if (values.length === 0) return null
	const sorted = [...values].sort((a, b) => a - b)
	if (sorted.length === 1) return sorted[0] ?? null
	const pos = (sorted.length - 1) * q
	const lo = Math.floor(pos)
	const hi = Math.ceil(pos)
	const frac = pos - lo
	return (sorted[lo] ?? 0) * (1 - frac) + (sorted[hi] ?? 0) * frac
}

function longestCommonPrefixLen(a: readonly string[], b: readonly string[]): number {
	const limit = Math.min(a.length, b.length)
	let i = 0
	while (i < limit && a[i] === b[i]) i++
	return i
}

function hasIdenticalPrefix(
	candidate: readonly string[],
	target: readonly string[],
	prefixLen: number,
): boolean {
	if (candidate.length < prefixLen || target.length < prefixLen) return false
	for (let i = 0; i < prefixLen; i++) {
		if (candidate[i] !== target[i]) return false
	}
	return true
}
