import type {
	AlignmentStep,
	ManifestSample,
	StreamTraceRecord,
	WordAlignment,
} from '@speedo/shared'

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
	}>
	currentText: string
	lastEventType: string | null
	partialRevisions: number
	erasedCharsCount: number
	eventMarkers: Array<{ offsetMs: number; eventType: string; preview: string }>
}

export function buildInteractiveDiffTokens(
	steps: readonly AlignmentStep[],
	sample: ManifestSample,
	paddingMs = 1500,
): InteractiveDiffToken[] {
	const durationMs = Math.max(100, sample.audio.durationMs)
	const onset = sample.audio.speechOnsetMs ?? 0
	const offset = sample.audio.speechOffsetMs ?? durationMs
	const span = Math.max(100, offset - onset)
	const count = Math.max(1, steps.length)

	return steps.map((step, index) => {
		const hasPhysical =
			typeof step.startMs === 'number' &&
			typeof step.endMs === 'number' &&
			step.endMs >= step.startMs
		const fallbackStart = Math.round(onset + (index / count) * span)
		const fallbackEnd = Math.round(onset + ((index + 1) / count) * span)
		const tokenStartMs = hasPhysical ? Math.round(step.startMs ?? fallbackStart) : fallbackStart
		const tokenEndMs = hasPhysical ? Math.round(step.endMs ?? fallbackEnd) : fallbackEnd

		const clipStartMs = Math.max(0, tokenStartMs - paddingMs)
		const clipEndMs = Math.min(durationMs, tokenEndMs + paddingMs)

		let label = step.ref ?? step.hyp ?? ''
		if (step.op === 'sub') {
			label = `${step.ref ?? ''} → ${step.hyp ?? ''}`
		} else if (step.op === 'ins') {
			label = `+${step.hyp ?? ''}`
		}

		return {
			index,
			op: step.op,
			label,
			ref: step.ref,
			hyp: step.hyp,
			tokenStartMs,
			tokenEndMs,
			clipStartMs,
			clipEndMs,
			hasPhysicalAlignment: hasPhysical,
		}
	})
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

	const activeWords = wordAlignments.map((w) => ({
		unit: w.unit,
		startMs: w.startMs,
		endMs: w.endMs,
		spoken: w.startMs <= clampedCursor,
		current: clampedCursor >= w.startMs && clampedCursor <= w.endMs,
	}))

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
