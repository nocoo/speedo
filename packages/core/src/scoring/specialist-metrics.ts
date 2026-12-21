import type {
	AlignmentStep,
	ManifestSample,
	ProbeContractSpec,
	ProbeScriptFamily,
	ReportedWordTiming,
	SampleScoreRecord,
	SpeakerTurnSegment,
	WordAlignment,
} from '@speedo/shared'

import { alignMerUnits } from './mer.ts'
import { normalizeFormatted, normalizeSpoken, tokenizeMerUnits } from './normalizer.ts'
import { foldTradToSimpText, TRAD_TO_SIMP_MAP } from './normalizer/zh-speechio.ts'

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
		return {
			bWer: null,
			uWer: null,
			bErrors: 0,
			bTotal: 0,
			uErrors: 0,
			uTotal: 0,
		}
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
		return {
			bWer: null,
			uWer: null,
			bErrors: 0,
			bTotal: 0,
			uErrors: 0,
			uTotal: 0,
		}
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

const SCRIPT_CHAR_REGEX: Readonly<Record<ProbeScriptFamily, RegExp>> = {
	Latn: /\p{Script=Latin}/u,
	Hans: /\p{Script=Han}/u,
	Hant: /\p{Script=Han}/u,
	Jpan: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u,
	Hang: /\p{Script=Hangul}/u,
	Arab: /\p{Script=Arabic}/u,
	Hebr: /\p{Script=Hebrew}/u,
	Cyrl: /\p{Script=Cyrillic}/u,
	Grek: /\p{Script=Greek}/u,
	Deva: /\p{Script=Devanagari}/u,
	Beng: /\p{Script=Bengali}/u,
	Gujr: /\p{Script=Gujarati}/u,
	Guru: /\p{Script=Gurmukhi}/u,
	Orya: /\p{Script=Oriya}/u,
	Taml: /\p{Script=Tamil}/u,
	Telu: /\p{Script=Telugu}/u,
	Knda: /\p{Script=Kannada}/u,
	Mlym: /\p{Script=Malayalam}/u,
	Sinh: /\p{Script=Sinhala}/u,
	Thai: /\p{Script=Thai}/u,
	Laoo: /\p{Script=Lao}/u,
	Khmr: /\p{Script=Khmer}/u,
	Mymr: /\p{Script=Myanmar}/u,
	Geor: /\p{Script=Georgian}/u,
	Armn: /\p{Script=Armenian}/u,
}

const AMBIGUOUS_HAN_CHARS = new Set([
	'后',
	'台',
	'干',
	'里',
	'松',
	'面',
	'表',
	'范',
	'只',
	'复',
	'谷',
	'了',
	'于',
])
const DISTINCT_TRAD_HAN_SET: ReadonlySet<string> = new Set(
	[...TRAD_TO_SIMP_MAP.keys()].filter((ch) => !AMBIGUOUS_HAN_CHARS.has(ch)),
)
const DISTINCT_SIMP_HAN_SET: ReadonlySet<string> = new Set(
	[...TRAD_TO_SIMP_MAP.values()].filter(
		(ch) => !AMBIGUOUS_HAN_CHARS.has(ch) && !TRAD_TO_SIMP_MAP.has(ch),
	),
)

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function containsBoundedTerm(haystack: string, term: string): boolean {
	const cleanTerm = term.trim()
	if (!cleanTerm) return false
	const isAsciiWord = /^[A-Za-z0-9][A-Za-z0-9._+-]*[A-Za-z0-9]$|^[A-Za-z0-9]$/.test(cleanTerm)
	if (isAsciiWord) {
		const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(cleanTerm)}(?![A-Za-z0-9])`, 'iu')
		return re.test(haystack)
	}
	return haystack.toLowerCase().includes(cleanTerm.toLowerCase())
}

export function computeScriptFoldedErrorRate(
	refSpoken: string,
	rawHyp: string,
	language: string,
	acceptedEquivalents?: ReadonlyArray<{ source: string; variants: readonly string[] }>,
): number | null {
	const applyEquivalents = (txt: string): string => {
		let out = foldTradToSimpText(txt)
		if (acceptedEquivalents && acceptedEquivalents.length > 0) {
			for (const eq of acceptedEquivalents) {
				const target = eq.source.trim()
				if (!target) continue
				for (const variant of eq.variants) {
					const v = variant.trim()
					if (!v) continue
					out = out.replace(new RegExp(escapeRegExp(v), 'giu'), ` ${target} `)
				}
			}
		}
		return out
	}
	const refUnits = tokenizeMerUnits(normalizeSpoken(applyEquivalents(refSpoken), language), false)
	if (refUnits.length === 0) return null
	const hypUnits = tokenizeMerUnits(normalizeSpoken(applyEquivalents(rawHyp), language), false)
	return alignMerUnits(refUnits, hypUnits).errorRate
}

export interface ProbeContractEvaluation {
	probePass: boolean
	scriptPurity: number | null
	internalSpaceAnomalyCount: number
	cjkSpacingAnomalyCount: number
	compoundTargetCount: number
	compoundSplitCount: number
	forbiddenTranslationHits: number
	bgLeakageHits: number
	distractorFpCount: number
	postGapSurvived: boolean | null
	verbatimErrorRate: number | null
	cleanErrorRate: number | null
}

export function evaluateProbeContract(
	untouchedRawText: string,
	contract: ProbeContractSpec | undefined,
	language: string,
	allowedLatinTerms: readonly string[] = [],
): ProbeContractEvaluation | null {
	if (!contract) return null
	const raw = untouchedRawText ?? ''
	let pass = true

	// 1. Script purity on untouched output (ignoring allowed embedded Latin brand/entity tokens)
	let scriptPurity: number | null = null
	if (contract.expectedScript) {
		let stripped = raw
		for (const allowed of allowedLatinTerms) {
			if (allowed.trim()) {
				stripped = stripped.replace(new RegExp(escapeRegExp(allowed.trim()), 'giu'), '')
			}
		}
		const targetRe = SCRIPT_CHAR_REGEX[contract.expectedScript]
		const letters = [...stripped].filter((ch) => /\p{L}/u.test(ch))
		if (letters.length === 0) {
			scriptPurity = 0
			pass = false
		} else {
			let valid = 0
			for (const ch of letters) {
				if (!targetRe.test(ch)) continue
				if (contract.expectedScript === 'Hant' && DISTINCT_SIMP_HAN_SET.has(ch)) continue
				if (contract.expectedScript === 'Hans' && DISTINCT_TRAD_HAN_SET.has(ch)) continue
				valid++
			}
			scriptPurity = Number((valid / letters.length).toFixed(4))
			if (scriptPurity < 0.85) pass = false
		}
	}

	// 2. Unexpected internal spaces inside no-space scripts (CJK / Thai / Khmer / Lao / Myanmar)
	let internalSpaceAnomalyCount = 0
	if (contract.noInternalScriptSpaces) {
		const noSpaceMatches = raw.match(
			/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}][ \t]+[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu,
		)
		internalSpaceAnomalyCount = noSpaceMatches ? noSpaceMatches.length : 0
		if (internalSpaceAnomalyCount > 0) pass = false
	}

	// 3. CJK-Latin spacing anomalies (double spaces, fullwidth spaces, or shattered acronyms like "Co WoS" / "T S M C")
	let cjkSpacingAnomalyCount = 0
	if (contract.checkCjkLatinSpacing) {
		const multiSpaceHits = raw.match(/(?: {2,}|\u3000)/gu)
		cjkSpacingAnomalyCount += multiSpaceHits ? multiSpaceHits.length : 0
		for (const term of allowedLatinTerms) {
			const clean = term.trim()
			if (/^[A-Za-z0-9-]{3,}$/.test(clean) && !containsBoundedTerm(raw, clean)) {
				const chars = clean
					.replace(/-/g, '')
					.split('')
					.map((c) => escapeRegExp(c))
				const shatteredPattern = chars.join('\\s*')
				const re = new RegExp(`(?<![A-Za-z0-9])(${shatteredPattern})(?![A-Za-z0-9])`, 'iu')
				const m = raw.match(re)
				if (m?.[1] && /\s/.test(m[1])) {
					cjkSpacingAnomalyCount++
				}
			}
		}
		if (cjkSpacingAnomalyCount > 0) pass = false
	}

	// 4. Germanic / Nordic compound word cohesion (detect erroneously split compounds)
	const compounds = contract.compoundTargets ?? []
	const compoundTargetCount = compounds.length
	let compoundSplitCount = 0
	for (const comp of compounds) {
		const clean = comp.trim()
		if (!clean) continue
		const intact =
			containsBoundedTerm(raw, clean) ||
			containsBoundedTerm(raw.replace(/-/g, ''), clean.replace(/-/g, ''))
		if (!intact) {
			compoundSplitCount++
			pass = false
		}
	}

	// 5. Forbidden implicit translations & background chatter leakage & phonetic distractors
	let forbiddenTranslationHits = 0
	for (const ft of contract.forbiddenTranslations ?? []) {
		if (containsBoundedTerm(raw, ft)) forbiddenTranslationHits++
	}
	if (forbiddenTranslationHits > 0) pass = false

	let bgLeakageHits = 0
	for (const bg of contract.bgForbiddenTerms ?? []) {
		if (containsBoundedTerm(raw, bg)) bgLeakageHits++
	}
	if (bgLeakageHits > 0) pass = false

	let distractorFpCount = 0
	for (const dist of contract.distractorTerms ?? []) {
		if (containsBoundedTerm(raw, dist)) distractorFpCount++
	}

	// 6. Post-gap survival check for silence keep-alive probes.
	// Matches across raw, Traditional->Simplified folded, and spoken-normalized text,
	// and supports "|"-separated equivalent aliases so script/numeral style does not cause false drops.
	let postGapSurvived: boolean | null = null
	if (contract.postGapRequiredTerms && contract.postGapRequiredTerms.length > 0) {
		const rawFolded = foldTradToSimpText(raw)
		const hypSpokenFolded = foldTradToSimpText(
			normalizeSpoken(raw, language, { stripFillers: false }),
		)
		const matchesVariant = (term: string): boolean => {
			const clean = term.trim()
			if (!clean) return false
			const folded = foldTradToSimpText(clean)
			const termSpokenFolded = foldTradToSimpText(
				normalizeSpoken(clean, language, { stripFillers: false }),
			)
			return (
				containsBoundedTerm(raw, clean) ||
				containsBoundedTerm(rawFolded, folded) ||
				(termSpokenFolded.length > 0 && containsBoundedTerm(hypSpokenFolded, termSpokenFolded))
			)
		}
		postGapSurvived = contract.postGapRequiredTerms.every((group) =>
			group.split('|').some((alt) => matchesVariant(alt)),
		)
		if (!postGapSurvived) pass = false
	}

	// 7. Dual-reference Verbatim vs Clean diagnostics (preserving fillers!)
	let verbatimErrorRate: number | null = null
	if (contract.refVerbatim) {
		const refVerbUnits = tokenizeMerUnits(
			normalizeSpoken(contract.refVerbatim, language, { stripFillers: false }),
			false,
		)
		const hypVerbUnits = tokenizeMerUnits(
			normalizeSpoken(raw, language, { stripFillers: false }),
			false,
		)
		verbatimErrorRate = alignMerUnits(refVerbUnits, hypVerbUnits).errorRate
	}

	let cleanErrorRate: number | null = null
	if (contract.refClean) {
		const refCleanUnits = tokenizeMerUnits(
			normalizeSpoken(contract.refClean, language, { stripFillers: false }),
			false,
		)
		const hypCleanUnits = tokenizeMerUnits(
			normalizeSpoken(raw, language, { stripFillers: false }),
			false,
		)
		cleanErrorRate = alignMerUnits(refCleanUnits, hypCleanUnits).errorRate
	}

	return {
		probePass: pass,
		scriptPurity,
		internalSpaceAnomalyCount,
		cjkSpacingAnomalyCount,
		compoundTargetCount,
		compoundSplitCount,
		forbiddenTranslationHits,
		bgLeakageHits,
		distractorFpCount,
		postGapSurvived,
		verbatimErrorRate,
		cleanErrorRate,
	}
}
