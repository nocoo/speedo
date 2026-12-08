import { computeClipByteRange, wrapPcm16SliceAsWav } from '../viewmodels/wav-encoder.state.ts'

let activeContext: AudioContext | null = null
let activeSource: AudioBufferSourceNode | null = null
let activeHtmlAudio: HTMLAudioElement | null = null

export function stopAudioPlayback(): void {
	if (activeSource) {
		try {
			activeSource.stop()
		} catch {
			// Ignore if already stopped
		}
		activeSource.disconnect()
		activeSource = null
	}
	if (activeHtmlAudio) {
		activeHtmlAudio.pause()
		activeHtmlAudio.currentTime = 0
		activeHtmlAudio = null
	}
}

export async function playWavSliceRange(params: {
	url: string
	clipStartMs: number
	clipEndMs: number
	sampleRate: 8000 | 16000
	totalDurationMs: number
	onEnded?: () => void
}): Promise<{ clippedStartMs: number; clippedEndMs: number; byteStart: number; byteEnd: number }> {
	stopAudioPlayback()
	const range = computeClipByteRange({
		clipStartMs: params.clipStartMs,
		clipEndMs: params.clipEndMs,
		sampleRate: params.sampleRate,
		totalDurationMs: params.totalDurationMs,
	})

	const res = await fetch(params.url, {
		headers: {
			Range: `bytes=${range.byteStart}-${range.byteEnd}`,
		},
	})
	if (!res.ok && res.status !== 206) {
		throw new Error(`Range audio request failed (${res.status})`)
	}
	const buf = await res.arrayBuffer()
	const bytes = new Uint8Array(buf)
	const wavBytes =
		res.status === 200 && bytes.byteLength > 44
			? wrapPcm16SliceAsWav(bytes.subarray(range.byteStart, range.byteEnd + 1), params.sampleRate)
			: wrapPcm16SliceAsWav(bytes, params.sampleRate)

	const AudioCtx = window.AudioContext
	if (!activeContext || activeContext.state === 'closed') {
		activeContext = new AudioCtx()
	}
	if (activeContext.state === 'suspended') {
		await activeContext.resume()
	}

	const copy = new Uint8Array(wavBytes.byteLength)
	copy.set(wavBytes)
	const decoded = await activeContext.decodeAudioData(copy.buffer)
	const source = activeContext.createBufferSource()
	source.buffer = decoded
	source.connect(activeContext.destination)
	source.onended = () => {
		if (activeSource === source) activeSource = null
		params.onEnded?.()
	}
	activeSource = source
	source.start(0)

	return {
		clippedStartMs: range.clippedStartMs,
		clippedEndMs: range.clippedEndMs,
		byteStart: range.byteStart,
		byteEnd: range.byteEnd,
	}
}

export async function playFullAudioUrl(url: string, onEnded?: () => void): Promise<void> {
	stopAudioPlayback()
	const audio = new Audio(url)
	activeHtmlAudio = audio
	audio.addEventListener(
		'ended',
		() => {
			if (activeHtmlAudio === audio) activeHtmlAudio = null
			onEnded?.()
		},
		{ once: true },
	)
	await audio.play()
}
