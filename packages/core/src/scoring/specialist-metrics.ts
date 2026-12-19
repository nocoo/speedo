import type {
	AlignmentStep,
	ManifestSample,
	ReportedWordTiming,
	SampleScoreRecord,
	SpeakerTurnSegment,
	WordAlignment,
} from '@speedo/shared'

import { alignMerUnits } from './mer.ts'
import { normalizeFormatted, normalizeSpoken, tokenizeMerUnits } from './normalizer.ts'

export interface BiasingWerResult {
	bWer: number | null
	uWer: number | null
	bErrors: number
	bTotal: number
	uErrors: number
	uTotal: number
}

export interface PunctuationF1Result {
	punctF1: number | null
	tp: number
	fp: number
	fn: number
}

export interface ItnFsprResult {
	itnFspr: number | null
	hits: number
	total: number
}

export interface WordTimestampAccuracyResult {
	wbeMaeMs: number | null
	wbeSumMs: number
	wbeCount: number
	wtsRefCount: number
	wtsHypCount: number
	wtsTp20ms: number
	wtsTp50ms: number
	wtsTp100ms: number
	wtsF1_20ms: number | null
	wtsF1_50ms: number | null
	wtsF1_100ms: number | null
}

export interface MeetingCpWerResult {
	cpWer: number | null
	tcpWer: number | null
}

const KEY_PUNCT_SET = new Set(['.', ',', '?', '!', ':', ';', '。', '，', '？', '！', '：', '；'])

export function computeBiasingWer(
	normSteps: readonly AlignmentStep[],
	biasPhrases: readonly string[],
	language = 'en',
): BiasingWerResult {
	const phrases = biasPhrases
		.map((p) => tokenizeMerUnits(normalizeSpoken(p, language, { stripFillers: false }), false))
		.filter((units) => units.length > 0)
	if (phrases.length === 0) {
		return { bWer: null, uWer: null, bErrors: 0, bTotal: 0, uErrors: 0, uTotal: 0 }
	}

	const refUnits: string[] = []
	const refStepIdx: number[] = []
	for (let i = 0; i < normSteps.length; i++) {
		const step = normSteps[i]
		if (step && step.op !== 'ins' && step.ref !== undefined) {
			refUnits.push(step.ref)
			refStepIdx.push(i)
		}
	}
	if (refUnits.length === 0) {
		return { bWer: null, uWer: null, bErrors: 0, bTotal: 0, uErrors: 0, uTotal: 0 }
	}

	const isBiasedRef = new Uint8Array(refUnits.length)
	const biasTokenSet = new Set<string>()
	for (const phrase of phrases) {
		for (const u of phrase) biasTokenSet.add(u)
		const len = phrase.length
		for (let i = 0; i <= refUnits.length - len; i++) {
			let match = true
			for (let k = 0; k < len; k++) {
				if (refUnits[i + k] !== phrase[k]) {
					match = false
					break
				}
			}
			if (match) {
				for (let k = 0; k < len; k++) isBiasedRef[i + k] = 1
			}
		}
	}

	let bTotal = 0
	let bErrors = 0
	let uTotal = 0
	let uErrors = 0
	for (let r = 0; r < refUnits.length; r++) {
		const step = normSteps[refStepIdx[r] ?? -1]
		const err = step && step.op !== 'eq' ? 1 : 0
		if (isBiasedRef[r] === 1) {
			bTotal++
			bErrors += err
		} else {
			uTotal++
			uErrors += err
		}
	}

	for (const step of normSteps) {
		if (step.op !== 'ins') continue
		if (step.hyp && biasTokenSet.has(step.hyp)) bErrors++
		else uErrors++
	}

	return {
		bWer: bTotal > 0 ? bErrors / bTotal : null,
		uWer: uTotal > 0 ? uErrors / uTotal : null,
		bErrors,
		bTotal,
		uErrors,
		uTotal,
	}
}

export function computePunctuationF1(
	refFormatted: string,
	hypFormatted: string,
): PunctuationF1Result {
	const refTokens = tokenizeMerUnits(normalizeFormatted(refFormatted), true)
	const hypTokens = tokenizeMerUnits(normalizeFormatted(hypFormatted), true)
	const refPunct = refTokens.filter((t) => KEY_PUNCT_SET.has(t))
	const hypPunct = hypTokens.filter((t) => KEY_PUNCT_SET.has(t))

	if (refPunct.length === 0 && hypPunct.length === 0) {
		return { punctF1: null, tp: 0, fp: 0, fn: 0 }
	}

	const aligned = alignMerUnits(refPunct, hypPunct)
	let tp = 0
	for (const step of aligned.steps) {
		if (step.op === 'eq') tp++
	}
	const fp = Math.max(0, hypPunct.length - tp)
	const fn = Math.max(0, refPunct.length - tp)
	const denom = 2 * tp + fp + fn
	return {
		punctF1: denom > 0 ? (2 * tp) / denom : null,
		tp,
		fp,
		fn,
	}
}

const ITN_SPAN_RE =
	/(?:[$¥€£]\s*\d[\d,]*(?:\.\d+)?|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}:\d{2}(?::\d{2})?|\d+(?:\.\d+)?%|\b\d+(?:st|nd|rd|th)\b|\b[A-Z]{2,}(?:-\d+)?\b|\b\d[\d,]*(?:\.\d+)?\b)/g

export function computeItnFspr(refFormatted: string, hypFormatted: string): ItnFsprResult {
	const refNorm = normalizeFormatted(refFormatted)
	const hypNorm = normalizeFormatted(hypFormatted)
	const spans = [...refNorm.matchAll(ITN_SPAN_RE)].map((m) => m[0].trim()).filter(Boolean)
	if (spans.length === 0) {
		return { itnFspr: null, hits: 0, total: 0 }
	}

	const hypCompact = hypNorm.replace(/\s+/g, '')
	let hits = 0
	for (const span of spans) {
		if (hypNorm.includes(span) || hypCompact.includes(span.replace(/\s+/g, ''))) {
			hits++
		}
	}
	return {
		itnFspr: hits / spans.length,
		hits,
		total: spans.length,
	}
}

function f1FromCounts(tp: number, refCount: number, hypCount: number): number | null {
	const denom = refCount + hypCount
	return denom > 0 ? (2 * tp) / denom : null
}

export function computeWordTimestampAccuracy(
	refAlignments: readonly WordAlignment[],
	hypWords: readonly ReportedWordTiming[],
	language = 'en',
): WordTimestampAccuracyResult {
	if (refAlignments.length === 0 || hypWords.length === 0) {
		return {
			wbeMaeMs: null,
			wbeSumMs: 0,
			wbeCount: 0,
			wtsRefCount: 0,
			wtsHypCount: 0,
			wtsTp20ms: 0,
			wtsTp50ms: 0,
			wtsTp100ms: 0,
			wtsF1_20ms: null,
			wtsF1_50ms: null,
			wtsF1_100ms: null,
		}
	}

	const refNorm = refAlignments.map((w) =>
		normalizeSpoken(w.unit, language, { stripFillers: false }).replace(/\s+/g, ''),
	)
	const hypNorm = hypWords.map((w) =>
		normalizeSpoken(w.word, language, { stripFillers: false }).replace(/\s+/g, ''),
	)
	const aligned = alignMerUnits(refNorm, hypNorm)

	let rIdx = 0
	let hIdx = 0
	let wbeSumMs = 0
	let wbeCount = 0
	let tp20 = 0
	let tp50 = 0
	let tp100 = 0

	for (const step of aligned.steps) {
		if (step.op === 'eq') {
			const r = refAlignments[rIdx]
			const h = hypWords[hIdx]
			if (r && h) {
				const errMs = (Math.abs(h.startMs - r.startMs) + Math.abs(h.endMs - r.endMs)) / 2
				wbeSumMs += errMs
				wbeCount++
				if (errMs <= 20) tp20++
				if (errMs <= 50) tp50++
				if (errMs <= 100) tp100++
			}
			rIdx++
			hIdx++
		} else if (step.op === 'sub') {
			rIdx++
			hIdx++
		} else if (step.op === 'del') {
			rIdx++
		} else {
			hIdx++
		}
	}

	return {
		wbeMaeMs: wbeCount > 0 ? Number((wbeSumMs / wbeCount).toFixed(2)) : null,
		wbeSumMs,
		wbeCount,
		wtsRefCount: refAlignments.length,
		wtsHypCount: hypWords.length,
		wtsTp20ms: tp20,
		wtsTp50ms: tp50,
		wtsTp100ms: tp100,
		wtsF1_20ms: f1FromCounts(tp20, refAlignments.length, hypWords.length),
		wtsF1_50ms: f1FromCounts(tp50, refAlignments.length, hypWords.length),
		wtsF1_100ms: f1FromCounts(tp100, refAlignments.length, hypWords.length),
	}
}

export function computeLongformMerDegradation(
	scores: readonly SampleScoreRecord[],
	samplesById: ReadonlyMap<string, ManifestSample>,
): number | null {
	const shortMers: number[] = []
	const longMers: number[] = []
	for (const sc of scores) {
		if (sc.normErrorRate === null || sc.callStatus === 'error' || sc.callStatus === 'timeout') {
			continue
		}
		const meta = samplesById.get(sc.sampleId)
		if (!meta || meta.groundTruth.isNonSpeechFixture) continue
		if (meta.audio.durationMs < 30_000) shortMers.push(sc.normErrorRate)
		else if (meta.audio.durationMs >= 60_000) longMers.push(sc.normErrorRate)
	}
	if (shortMers.length === 0 || longMers.length === 0) return null
	const shortMean = shortMers.reduce((a, b) => a + b, 0) / shortMers.length
	const longMean = longMers.reduce((a, b) => a + b, 0) / longMers.length
	return Number((longMean - shortMean).toFixed(4))
}

function generatePermutations(n: number): number[][] {
	const result: number[][] = []
	const arr = Array.from({ length: n }, (_, i) => i)
	const permute = (start: number) => {
		if (start === n) {
			result.push([...arr])
			return
		}
		for (let i = start; i < n; i++) {
			const tmp = arr[start] as number
			arr[start] = arr[i] as number
			arr[i] = tmp
			permute(start + 1)
			arr[i] = arr[start] as number
			arr[start] = tmp
		}
	}
	permute(0)
	return result
}

function bestSpeakerAssignmentCost(costMatrix: readonly (readonly number[])[]): number {
	const size = costMatrix.length
	if (size === 0) return 0
	if (size <= 6) {
		let best = Number.POSITIVE_INFINITY
		for (const perm of generatePermutations(size)) {
			let sum = 0
			for (let r = 0; r < size; r++) {
				sum += costMatrix[r]?.[perm[r] ?? 0] ?? 0
			}
			if (sum < best) best = sum
		}
		return best
	}
	// Greedy minimum assignment fallback for >6 speakers
	const usedCols = new Set<number>()
	let total = 0
	for (let r = 0; r < size; r++) {
		let bestCol = -1
		let bestCost = Number.POSITIVE_INFINITY
		for (let c = 0; c < size; c++) {
			if (usedCols.has(c)) continue
			const cost = costMatrix[r]?.[c] ?? 0
			if (cost < bestCost) {
				bestCost = cost
				bestCol = c
			}
		}
		if (bestCol >= 0) {
			usedCols.add(bestCol)
			total += bestCost
		}
	}
	return total
}

function editDistanceUnits(a: readonly string[], b: readonly string[]): number {
	const res = alignMerUnits(a, b)
	return res.s + res.d + res.i
}

function timeConstrainedEditDistance(
	refTurns: readonly SpeakerTurnSegment[],
	hypTurns: readonly SpeakerTurnSegment[],
	language: string,
	collarMs: number,
): number {
	const usedHyp = new Set<number>()
	let totalEdits = 0

	for (const rt of refTurns) {
		const refUnits = tokenizeMerUnits(normalizeSpoken(rt.text, language), false)
		const overlappingHypUnits: string[] = []
		const rtStart = rt.startMs
		const rtEnd = rt.endMs
		for (let hi = 0; hi < hypTurns.length; hi++) {
			const ht = hypTurns[hi]
			if (!ht) continue
			const htStart = ht.startMs
			const htEnd = ht.endMs
			const overlaps =
				rtStart === undefined ||
				rtEnd === undefined ||
				htStart === undefined ||
				htEnd === undefined ||
				(htEnd >= rtStart - collarMs && htStart <= rtEnd + collarMs)
			if (overlaps) {
				usedHyp.add(hi)
				overlappingHypUnits.push(...tokenizeMerUnits(normalizeSpoken(ht.text, language), false))
			}
		}
		totalEdits += editDistanceUnits(refUnits, overlappingHypUnits)
	}

	for (let hi = 0; hi < hypTurns.length; hi++) {
		if (usedHyp.has(hi)) continue
		const ht = hypTurns[hi]
		if (!ht) continue
		totalEdits += tokenizeMerUnits(normalizeSpoken(ht.text, language), false).length
	}
	return totalEdits
}

export function computeMeetingCpWer(
	refTurns: readonly SpeakerTurnSegment[],
	hypTurns: readonly SpeakerTurnSegment[],
	language = 'en',
	collarMs = 5000,
): MeetingCpWerResult {
	if (refTurns.length === 0) return { cpWer: null, tcpWer: null }

	const groupBySpeaker = (turns: readonly SpeakerTurnSegment[]) => {
		const map = new Map<string, SpeakerTurnSegment[]>()
		for (const t of turns) {
			const arr = map.get(t.speaker) ?? []
			arr.push(t)
			map.set(t.speaker, arr)
		}
		return [...map.values()]
	}

	const refGroups = groupBySpeaker(refTurns)
	const hypGroups = groupBySpeaker(hypTurns)
	const refUnitsByGroup = refGroups.map((grp) =>
		tokenizeMerUnits(normalizeSpoken(grp.map((t) => t.text).join(' '), language), false),
	)
	const hypUnitsByGroup = hypGroups.map((grp) =>
		tokenizeMerUnits(normalizeSpoken(grp.map((t) => t.text).join(' '), language), false),
	)
	const totalRefUnits = refUnitsByGroup.reduce((sum, u) => sum + u.length, 0)
	if (totalRefUnits === 0) return { cpWer: null, tcpWer: null }

	const size = Math.max(refGroups.length, hypGroups.length)
	const cpMatrix: number[][] = []
	const tcpMatrix: number[][] = []

	for (let r = 0; r < size; r++) {
		const cpRow: number[] = []
		const tcpRow: number[] = []
		const rUnits = refUnitsByGroup[r] ?? []
		const rTurns = refGroups[r] ?? []
		for (let c = 0; c < size; c++) {
			const hUnits = hypUnitsByGroup[c] ?? []
			const hTurns = hypGroups[c] ?? []
			cpRow.push(editDistanceUnits(rUnits, hUnits))
			tcpRow.push(timeConstrainedEditDistance(rTurns, hTurns, language, collarMs))
		}
		cpMatrix.push(cpRow)
		tcpMatrix.push(tcpRow)
	}

	return {
		cpWer: Number((bestSpeakerAssignmentCost(cpMatrix) / totalRefUnits).toFixed(4)),
		tcpWer: Number((bestSpeakerAssignmentCost(tcpMatrix) / totalRefUnits).toFixed(4)),
	}
}
