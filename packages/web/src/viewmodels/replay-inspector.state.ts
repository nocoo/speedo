import type {
	AlignmentStep,
	ManifestSample,
	StreamTraceRecord,
	WordAlignment,
	WordLatencyPoint,
} from '@speedo/shared'
import { computeRevisionLagMs } from './leaderboard-compare.state.ts'

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/
const WORD_CHAR_RE = /[\p{L}\p{N}]/u
const NON_WORD_CLEAN_RE = /[^\p{L}\p{N}]/gu
const PUNCT_ONLY_RE = /^[^\p{L}\p{N}]+$/u

export interface InteractiveDiffToken {
	index: number
	op: AlignmentStep['op']
	label: string
	ref?: string
	hyp?: string
	tokenStartMs: number
	tokenEndMs: number
	clipStartMs: number
	clipEndMs: number
	hasPhysicalAlignment: boolean
	wfcMs: number | null
	stableLatencyMs: number | null
	revisionLagMs: number | null
}

export interface TextHighlightSpan {
	start: number
	end: number
}

export interface StepTextMapping {
	stepIndex: number
	op: AlignmentStep['op']
	spans: TextHighlightSpan[]
	caretOffset: number | null
}

export interface ActivePlaybackHighlight {
	activeIndex: number | null
	approxNeighborIndices: number[]
	isApproximate: boolean
}

export interface StreamTimelineState {
	maxOffsetMs: number
	cursorMs: number
	sentAudioEndMs: number
	activeWords: Array<{
		unit: string
		startMs: number
		endMs: number
		spoken: boolean
		current: boolean
		wfcMs: number | null
		stableLatencyMs: number | null
		revisionLagMs: number | null
	}>
	currentText: string
	lastEventType: string | null
	partialRevisions: number
	erasedCharsCount: number
	eventMarkers: Array<{ offsetMs: number; eventType: string; preview: string }>
}

function normalizeTokenClean(raw: string): string {
	const normalized = raw.normalize('NFKC').toLowerCase()
	const stripped = normalized.replace(NON_WORD_CLEAN_RE, '')
	return stripped || normalized.trim()
}

function estimateAcousticWeight(step: AlignmentStep): number {
	const text = (step.ref ?? step.hyp ?? '').trim()
	if (!text) return 0.5
	if (PUNCT_ONLY_RE.test(text)) return 0.25
	if (CJK_CHAR_RE.test(text)) return 1.6
	return Math.max(1, Math.min(8, Math.sqrt(text.length) * 1.4))
}

function formatDiffTokenLabel(step: AlignmentStep): string {
	if (step.op === 'sub') return `${step.ref ?? ''} → ${step.hyp ?? ''}`
	if (step.op === 'ins') return `+${step.hyp ?? ''}`
	return step.ref ?? step.hyp ?? ''
}

function recoverAnchorsFromWordAlignments(
	steps: readonly AlignmentStep[],
	wordAlignments: readonly WordAlignment[],
): Array<{ startMs: number; endMs: number } | null> {
	const anchors: Array<{ startMs: number; endMs: number } | null> = steps.map(() => null)
	if (wordAlignments.length === 0) return anchors

	let alignCursor = 0
	const lookahead = 6
	for (let i = 0; i < steps.length; i++) {
		const step = steps[i]
		if (!step || step.op === 'ins' || !step.ref) continue
		const cleanRef = normalizeTokenClean(step.ref)
		if (!cleanRef || PUNCT_ONLY_RE.test(step.ref)) continue

		const maxSearch = Math.min(wordAlignments.length, alignCursor + lookahead)
		for (let j = alignCursor; j < maxSearch; j++) {
			const wa = wordAlignments[j]
			if (!wa) continue
			if (normalizeTokenClean(wa.unit) === cleanRef) {
				anchors[i] = { startMs: wa.startMs, endMs: wa.endMs }
				alignCursor = j + 1
				break
			}
		}
	}
	return anchors
}

function matchStepWordTimings(
	steps: readonly AlignmentStep[],
	resolvedBounds: ReadonlyArray<{ tokenStartMs: number; tokenEndMs: number; hasPhysical: boolean }>,
	wordTimings: readonly WordLatencyPoint[] | undefined,
): Array<WordLatencyPoint | null> {
	const matched: Array<WordLatencyPoint | null> = steps.map(() => null)
	if (!wordTimings || wordTimings.length === 0) return matched

	let wtCursor = 0
	const lookahead = 6
	for (let i = 0; i < steps.length; i++) {
		const step = steps[i]
		const bounds = resolvedBounds[i]
		if (!step || !bounds || step.op === 'ins') continue
		const cleanRef = step.ref ? normalizeTokenClean(step.ref) : ''
		if (!cleanRef && !bounds.hasPhysical) continue

		const maxSearch = Math.min(wordTimings.length, wtCursor + lookahead)
		for (let j = wtCursor; j < maxSearch; j++) {
			const wt = wordTimings[j]
			if (!wt) continue
			const unitMatch = cleanRef.length > 0 && normalizeTokenClean(wt.unit) === cleanRef
			const endMatch = bounds.hasPhysical && Math.abs(wt.endMs - bounds.tokenEndMs) <= 80
			if (unitMatch || endMatch) {
				matched[i] = wt
				wtCursor = j + 1
				break
			}
		}
	}
	return matched
}

export function buildInteractiveDiffTokens(
	steps: readonly AlignmentStep[],
	sample: ManifestSample,
	paddingMs = 1500,
	wordTimings?: readonly WordLatencyPoint[],
): InteractiveDiffToken[] {
	if (steps.length === 0) return []

	const durationMs = Math.max(100, sample.audio.durationMs)
	const onset = sample.audio.speechOnsetMs ?? 0
	const offset = Math.max(onset + 100, sample.audio.speechOffsetMs ?? durationMs)

	const directPhysical = steps.map((step) => {
		if (
			typeof step.startMs === 'number' &&
			typeof step.endMs === 'number' &&
			step.endMs >= step.startMs
		) {
			return { startMs: step.startMs, endMs: step.endMs }
		}
		return null
	})

	const hasDirectPhysical = directPhysical.some((a) => a !== null)
	const recovered = hasDirectPhysical
		? directPhysical
		: recoverAnchorsFromWordAlignments(steps, sample.wordAlignments)

	const resolvedBounds: Array<{ tokenStartMs: number; tokenEndMs: number; hasPhysical: boolean }> =
		new Array(steps.length)

	let i = 0
	while (i < steps.length) {
		const anchor = recovered[i]
		if (anchor) {
			resolvedBounds[i] = {
				tokenStartMs: Math.round(anchor.startMs),
				tokenEndMs: Math.round(anchor.endMs),
				hasPhysical: true,
			}
			i++
			continue
		}

		const gapStart = i
		while (i < steps.length && !recovered[i]) {
			i++
		}
		const gapEnd = i - 1

		const prevAnchor = gapStart > 0 ? resolvedBounds[gapStart - 1] : null
		const nextAnchor = i < steps.length ? recovered[i] : null

		const windowStart = prevAnchor ? prevAnchor.tokenEndMs : onset
		const rawWindowEnd = nextAnchor ? nextAnchor.startMs : offset
		const windowEnd = Math.max(windowStart + 50, rawWindowEnd)
		const span = windowEnd - windowStart

		let totalWeight = 0
		const weights: number[] = []
		for (let k = gapStart; k <= gapEnd; k++) {
			const w = estimateAcousticWeight(steps[k] as AlignmentStep)
			weights.push(w)
			totalWeight += w
		}
		const denom = Math.max(0.1, totalWeight)
		let acc = 0
		for (let k = gapStart; k <= gapEnd; k++) {
			const w = weights[k - gapStart] ?? 1
			const tStart = Math.round(windowStart + (acc / denom) * span)
			acc += w
			const tEnd = Math.round(windowStart + (acc / denom) * span)
			resolvedBounds[k] = {
				tokenStartMs: tStart,
				tokenEndMs: Math.max(tStart, tEnd),
				hasPhysical: false,
			}
		}
	}

	const matchedTimings = matchStepWordTimings(steps, resolvedBounds, wordTimings)

	return steps.map((step, index) => {
		const bounds = resolvedBounds[index] ?? {
			tokenStartMs: onset,
			tokenEndMs: offset,
			hasPhysical: false,
		}
		const clipStartMs = Math.max(0, bounds.tokenStartMs - paddingMs)
		const clipEndMs = Math.min(durationMs, bounds.tokenEndMs + paddingMs)
		const wt = matchedTimings[index] ?? null
		const wfcMs = wt && wt.wfcMs !== null ? Math.round(wt.wfcMs) : null
		const stableLatencyMs =
			wt && wt.stableLatencyMs !== null ? Math.round(wt.stableLatencyMs) : null

		return {
			index,
			op: step.op,
			label: formatDiffTokenLabel(step),
			ref: step.ref,
			hyp: step.hyp,
			tokenStartMs: bounds.tokenStartMs,
			tokenEndMs: bounds.tokenEndMs,
			clipStartMs,
			clipEndMs,
			hasPhysicalAlignment: bounds.hasPhysical,
			wfcMs,
			stableLatencyMs,
			revisionLagMs: computeRevisionLagMs(wfcMs, stableLatencyMs),
		}
	})
}

interface DisplayUnitSpan {
	raw: string
	rawLower: string
	clean: string
	start: number
	end: number
}

function tokenizeDisplayUnitsWithOffsets(
	text: string,
	includePunctuation: boolean,
): DisplayUnitSpan[] {
	const units: DisplayUnitSpan[] = []
	let latinStart = -1
	let latinEnd = -1

	const flushLatin = () => {
		if (latinStart >= 0 && latinEnd > latinStart) {
			const raw = text.slice(latinStart, latinEnd)
			units.push({
				raw,
				rawLower: raw.normalize('NFKC').toLowerCase(),
				clean: normalizeTokenClean(raw),
				start: latinStart,
				end: latinEnd,
			})
		}
		latinStart = -1
		latinEnd = -1
	}

	let pos = 0
	while (pos < text.length) {
		const cp = text.codePointAt(pos) as number
		const charLen = cp > 0xffff ? 2 : 1
		const ch = text.slice(pos, pos + charLen)

		if (/\s/u.test(ch)) {
			flushLatin()
			pos += charLen
			continue
		}

		if (CJK_CHAR_RE.test(ch)) {
			flushLatin()
			units.push({
				raw: ch,
				rawLower: ch.normalize('NFKC').toLowerCase(),
				clean: normalizeTokenClean(ch),
				start: pos,
				end: pos + charLen,
			})
			pos += charLen
			continue
		}

		const prev = pos > 0 ? text.slice(Math.max(0, pos - 1), pos) : ''
		const next = pos + charLen < text.length ? text.slice(pos + charLen, pos + charLen + 1) : ''
		const isDecimalDot = ch === '.' && /\d/.test(prev) && /\d/.test(next)
		if (WORD_CHAR_RE.test(ch) || isDecimalDot || (latinStart >= 0 && (ch === "'" || ch === '-'))) {
			if (latinStart < 0) latinStart = pos
			latinEnd = pos + charLen
			pos += charLen
			continue
		}

		flushLatin()
		if (includePunctuation) {
			units.push({
				raw: ch,
				rawLower: ch.normalize('NFKC').toLowerCase(),
				clean: normalizeTokenClean(ch),
				start: pos,
				end: pos + charLen,
			})
		}
		pos += charLen
	}

	flushLatin()
	return units
}

function displayUnitsMatch(stepLower: string, stepClean: string, disp: DisplayUnitSpan): boolean {
	if (stepLower === disp.rawLower) return true
	if (stepClean.length > 0 && disp.clean.length > 0 && stepClean === disp.clean) return true
	return false
}

function alignStepUnitsToDisplayLcs(
	sideUnits: ReadonlyArray<{ rawLower: string; clean: string }>,
	displayUnits: readonly DisplayUnitSpan[],
): Array<number | null> {
	const n = sideUnits.length
	const m = displayUnits.length
	const matchedDisplayIdx: Array<number | null> = new Array(n).fill(null)
	if (n === 0 || m === 0) return matchedDisplayIdx

	if (n * m > 60_000) {
		let dCursor = 0
		for (let i = 0; i < n; i++) {
			const su = sideUnits[i]
			if (!su) continue
			const limit = Math.min(m, dCursor + 24)
			for (let j = dCursor; j < limit; j++) {
				const du = displayUnits[j]
				if (du && displayUnitsMatch(su.rawLower, su.clean, du)) {
					matchedDisplayIdx[i] = j
					dCursor = j + 1
					break
				}
			}
		}
		return matchedDisplayIdx
	}

	const cols = m + 1
	const dp = new Int32Array((n + 1) * cols)
	for (let i = n - 1; i >= 0; i--) {
		const su = sideUnits[i] as { rawLower: string; clean: string }
		for (let j = m - 1; j >= 0; j--) {
			const du = displayUnits[j] as DisplayUnitSpan
			if (displayUnitsMatch(su.rawLower, su.clean, du)) {
				dp[i * cols + j] = (dp[(i + 1) * cols + (j + 1)] ?? 0) + 1
			} else {
				const skipStep = dp[(i + 1) * cols + j] ?? 0
				const skipDisp = dp[i * cols + (j + 1)] ?? 0
				dp[i * cols + j] = skipStep >= skipDisp ? skipStep : skipDisp
			}
		}
	}

	let r = 0
	let c = 0
	while (r < n && c < m) {
		const su = sideUnits[r] as { rawLower: string; clean: string }
		const du = displayUnits[c] as DisplayUnitSpan
		if (displayUnitsMatch(su.rawLower, su.clean, du)) {
			matchedDisplayIdx[r] = c
			r++
			c++
		} else if ((dp[(r + 1) * cols + c] ?? 0) >= (dp[r * cols + (c + 1)] ?? 0)) {
			r++
		} else {
			c++
		}
	}

	return matchedDisplayIdx
}

function trimTextRange(text: string, start: number, end: number): TextHighlightSpan | null {
	let s = Math.max(0, start)
	let e = Math.min(text.length, end)
	while (s < e && /\s/u.test(text[s] ?? '')) s++
	while (e > s && /\s/u.test(text[e - 1] ?? '')) e--
	return e > s ? { start: s, end: e } : null
}

export function mapAlignmentStepsToText(
	text: string,
	steps: readonly AlignmentStep[],
	side: 'ref' | 'hyp',
	includePunctuation: boolean,
): StepTextMapping[] {
	const result: StepTextMapping[] = steps.map((step, stepIndex) => ({
		stepIndex,
		op: step.op,
		spans: [],
		caretOffset: null,
	}))
	if (steps.length === 0) return result

	const displayUnits = tokenizeDisplayUnitsWithOffsets(text, includePunctuation)

	const presentEntries: Array<{ stepIndex: number; rawLower: string; clean: string }> = []
	for (let i = 0; i < steps.length; i++) {
		const step = steps[i]
		if (!step) continue
		const raw =
			side === 'ref'
				? step.op === 'ins'
					? undefined
					: step.ref
				: step.op === 'del'
					? undefined
					: step.hyp
		if (!raw) continue
		presentEntries.push({
			stepIndex: i,
			rawLower: raw.normalize('NFKC').toLowerCase(),
			clean: normalizeTokenClean(raw),
		})
	}

	const matchedDispIndices = alignStepUnitsToDisplayLcs(presentEntries, displayUnits)

	// Assign direct display spans for exact LCS matches, and gap spans for normalized/expanded tokens.
	let p = 0
	while (p < presentEntries.length) {
		const dispIdx = matchedDispIndices[p]
		const entry = presentEntries[p]
		if (dispIdx !== null && dispIdx !== undefined && entry) {
			const disp = displayUnits[dispIdx]
			if (disp) {
				result[entry.stepIndex] = {
					stepIndex: entry.stepIndex,
					op: steps[entry.stepIndex]?.op ?? 'eq',
					spans: [{ start: disp.start, end: disp.end }],
					caretOffset: null,
				}
			}
			p++
			continue
		}

		const gapStartP = p
		while (
			p < presentEntries.length &&
			(matchedDispIndices[p] === null || matchedDispIndices[p] === undefined)
		) {
			p++
		}
		const gapEndP = p - 1

		const prevDispIdx = gapStartP > 0 ? matchedDispIndices[gapStartP - 1] : null
		const nextDispIdx = p < presentEntries.length ? matchedDispIndices[p] : null
		const rangeStart =
			prevDispIdx !== null && prevDispIdx !== undefined ? (displayUnits[prevDispIdx]?.end ?? 0) : 0
		const rangeEnd =
			nextDispIdx !== null && nextDispIdx !== undefined
				? (displayUnits[nextDispIdx]?.start ?? text.length)
				: text.length

		const trimmed = trimTextRange(text, rangeStart, rangeEnd)
		for (let k = gapStartP; k <= gapEndP; k++) {
			const gapEntry = presentEntries[k]
			if (!gapEntry) continue
			result[gapEntry.stepIndex] = {
				stepIndex: gapEntry.stepIndex,
				op: steps[gapEntry.stepIndex]?.op ?? 'eq',
				spans: trimmed ? [trimmed] : [],
				caretOffset: trimmed ? null : Math.max(0, Math.min(text.length, rangeStart)),
			}
		}
	}

	// Assign caret offsets for opposite-side missing tokens (del on hyp side, ins on ref side)
	let lastMappedEnd = 0
	for (let i = 0; i < result.length; i++) {
		const item = result[i]
		if (!item) continue
		const lastSpan = item.spans[item.spans.length - 1]
		if (lastSpan) {
			lastMappedEnd = lastSpan.end
			continue
		}
		if (item.caretOffset === null) {
			let nextMappedStart: number | null = null
			for (let j = i + 1; j < result.length; j++) {
				const nextSpan = result[j]?.spans[0]
				if (nextSpan) {
					nextMappedStart = nextSpan.start
					break
				}
			}
			item.caretOffset =
				lastMappedEnd > 0 ? lastMappedEnd : (nextMappedStart ?? displayUnits[0]?.start ?? 0)
		}
	}

	return result
}

export function resolvePlaybackHighlight(
	tokens: readonly InteractiveDiffToken[],
	playbackMs: number | null,
): ActivePlaybackHighlight {
	if (playbackMs === null || !Number.isFinite(playbackMs) || tokens.length === 0) {
		return { activeIndex: null, approxNeighborIndices: [], isApproximate: false }
	}

	let bestIndex: number | null = null
	let bestDist = Number.POSITIVE_INFINITY

	for (let i = 0; i < tokens.length; i++) {
		const tok = tokens[i]
		if (!tok) continue
		if (playbackMs >= tok.tokenStartMs && playbackMs <= tok.tokenEndMs) {
			bestIndex = i
			bestDist = 0
			break
		}
		const dist =
			playbackMs < tok.tokenStartMs ? tok.tokenStartMs - playbackMs : playbackMs - tok.tokenEndMs
		if (dist <= 300 && dist < bestDist) {
			bestDist = dist
			bestIndex = i
		}
	}

	if (bestIndex === null) {
		return { activeIndex: null, approxNeighborIndices: [], isApproximate: false }
	}

	const activeTok = tokens[bestIndex]
	const isApproximate = activeTok ? !activeTok.hasPhysicalAlignment : false
	const approxNeighborIndices: number[] = []
	if (isApproximate) {
		for (const neighborIdx of [bestIndex - 1, bestIndex + 1]) {
			const neighbor = tokens[neighborIdx]
			if (!neighbor) continue
			const dist =
				playbackMs >= neighbor.tokenStartMs && playbackMs <= neighbor.tokenEndMs
					? 0
					: playbackMs < neighbor.tokenStartMs
						? neighbor.tokenStartMs - playbackMs
						: playbackMs - neighbor.tokenEndMs
			if (dist <= 350) {
				approxNeighborIndices.push(neighborIdx)
			}
		}
	}

	return {
		activeIndex: bestIndex,
		approxNeighborIndices,
		isApproximate,
	}
}

export function formatPlaybackTime(ms: number): string {
	const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0
	const totalSecs = safeMs / 1000
	if (totalSecs < 60) {
		return `${totalSecs.toFixed(1)}s`
	}
	const mins = Math.floor(totalSecs / 60)
	const remSecs = totalSecs - mins * 60
	return `${mins}:${remSecs.toFixed(1).padStart(4, '0')}`
}

export function computeCommonPrefixLength(a: string, b: string): number {
	const len = Math.min(a.length, b.length)
	let i = 0
	while (i < len && a[i] === b[i]) i++
	return i
}

export function computeStreamTimelineState(
	records: readonly StreamTraceRecord[],
	wordAlignments: readonly WordAlignment[],
	cursorMs: number,
	wordTimings?: readonly WordLatencyPoint[],
): StreamTimelineState {
	let maxOffsetMs = 0
	for (const rec of records) {
		if (rec.kind === 'chunk_sent' && rec.sentOffsetMs > maxOffsetMs) {
			maxOffsetMs = Math.max(rec.sentOffsetMs, rec.audioEndMs)
		} else if (rec.kind === 'event_recv' && rec.recvOffsetMs > maxOffsetMs) {
			maxOffsetMs = rec.recvOffsetMs
		} else if (rec.kind === 'eos_sent' && rec.sentOffsetMs > maxOffsetMs) {
			maxOffsetMs = rec.sentOffsetMs
		}
	}
	for (const w of wordAlignments) {
		if (w.endMs > maxOffsetMs) maxOffsetMs = w.endMs
	}
	maxOffsetMs = Math.max(100, Math.ceil(maxOffsetMs))
	const clampedCursor = Math.max(0, Math.min(maxOffsetMs, cursorMs))

	let sentAudioEndMs = 0
	let currentText = ''
	let prevHyp = ''
	let lastEventType: string | null = null
	let partialRevisions = 0
	let erasedCharsCount = 0
	const eventMarkers: StreamTimelineState['eventMarkers'] = []

	for (const rec of records) {
		if (rec.kind === 'chunk_sent' && rec.sentOffsetMs <= clampedCursor) {
			if (!rec.isTailSilence && rec.audioEndMs > sentAudioEndMs) {
				sentAudioEndMs = rec.audioEndMs
			}
		} else if (rec.kind === 'event_recv') {
			eventMarkers.push({
				offsetMs: Math.round(rec.recvOffsetMs),
				eventType: rec.eventType,
				preview: rec.cumulativeText,
			})
			if (rec.recvOffsetMs <= clampedCursor) {
				if (rec.eventType === 'partial') {
					partialRevisions++
				}
				const lcp = computeCommonPrefixLength(prevHyp, rec.cumulativeText)
				if (prevHyp.length > lcp) {
					erasedCharsCount += prevHyp.length - lcp
				}
				prevHyp = rec.cumulativeText
				currentText = rec.cumulativeText
				lastEventType = rec.eventType
			}
		}
	}

	let wtCursor = 0
	const activeWords = wordAlignments.map((w) => {
		let matchedWt: WordLatencyPoint | null = null
		if (wordTimings && wordTimings.length > 0) {
			const cleanUnit = normalizeTokenClean(w.unit)
			const maxSearch = Math.min(wordTimings.length, wtCursor + 6)
			for (let j = wtCursor; j < maxSearch; j++) {
				const wt = wordTimings[j]
				if (!wt) continue
				if (
					(cleanUnit.length > 0 && normalizeTokenClean(wt.unit) === cleanUnit) ||
					Math.abs(wt.endMs - w.endMs) <= 80
				) {
					matchedWt = wt
					wtCursor = j + 1
					break
				}
			}
		}
		const wfcMs = matchedWt && matchedWt.wfcMs !== null ? Math.round(matchedWt.wfcMs) : null
		const stableLatencyMs =
			matchedWt && matchedWt.stableLatencyMs !== null ? Math.round(matchedWt.stableLatencyMs) : null
		return {
			unit: w.unit,
			startMs: w.startMs,
			endMs: w.endMs,
			spoken: w.startMs <= clampedCursor,
			current: clampedCursor >= w.startMs && clampedCursor <= w.endMs,
			wfcMs,
			stableLatencyMs,
			revisionLagMs: computeRevisionLagMs(wfcMs, stableLatencyMs),
		}
	})

	return {
		maxOffsetMs,
		cursorMs: clampedCursor,
		sentAudioEndMs,
		activeWords,
		currentText,
		lastEventType,
		partialRevisions,
		erasedCharsCount,
		eventMarkers,
	}
}
