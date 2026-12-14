import { computeClipByteRange, wrapPcm16SliceAsWav } from '../viewmodels/wav-encoder.state.ts'

let activeContext: AudioContext | null = null
let activeSource: AudioBufferSourceNode | null = null
let activeHtmlAudio: HTMLAudioElement | null = null
let activeRafId: number | null = null
let activeFullOnProgress: ((currentMs: number, durationMs: number) => void) | null = null

function cancelProgressLoop(): void {
	if (activeRafId !== null) {
		cancelAnimationFrame(activeRafId)
		activeRafId = null
	}
}

function startFullAudioProgressLoop(audio: HTMLAudioElement): void {
	cancelProgressLoop()
	const tick = () => {
		if (activeHtmlAudio !== audio || audio.paused || audio.ended) {
			activeRafId = null
			return
		}
		const durationMs =
			Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : 0
		activeFullOnProgress?.(audio.currentTime * 1000, durationMs)
		activeRafId = requestAnimationFrame(tick)
	}
	activeRafId = requestAnimationFrame(tick)
}

export function stopAudioPlayback(): void {
	cancelProgressLoop()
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
	activeFullOnProgress = null
}

export function isFullAudioActive(): boolean {
	return activeHtmlAudio !== null
}

export function pauseFullAudio(): void {
	cancelProgressLoop()
	if (activeHtmlAudio && !activeHtmlAudio.paused) {
		activeHtmlAudio.pause()
	}
}

export async function resumeFullAudio(): Promise<void> {
	if (!activeHtmlAudio) return
	const audio = activeHtmlAudio
	await audio.play()
	startFullAudioProgressLoop(audio)
}

export function seekFullAudio(targetMs: number): void {
	if (!activeHtmlAudio) return
	const audio = activeHtmlAudio
	const clampedSec = Math.max(0, targetMs / 1000)
	const durationSec = Number.isFinite(audio.duration) ? audio.duration : clampedSec
	audio.currentTime = Math.min(durationSec, clampedSec)
	const durationMs =
		Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : 0
	activeFullOnProgress?.(audio.currentTime * 1000, durationMs)
}

export async function playWavSliceRange(params: {
	url: string
	clipStartMs: number
	clipEndMs: number
	sampleRate: 8000 | 16000
	totalDurationMs: number
	onEnded?: () => void
	onProgress?: (currentAudioMs: number) => void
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
		if (activeSource === source) {
			activeSource = null
			cancelProgressLoop()
		}
		params.onEnded?.()
	}
	activeSource = source
	const ctx = activeContext
	const startedAtCtxSec = ctx.currentTime
	source.start(0)
	params.onProgress?.(range.clippedStartMs)

	if (params.onProgress) {
		const reportSliceProgress = () => {
			if (activeSource !== source) {
				activeRafId = null
				return
			}
			const elapsedMs = Math.max(0, (ctx.currentTime - startedAtCtxSec) * 1000)
			const currentAudioMs = Math.min(range.clippedEndMs, range.clippedStartMs + elapsedMs)
			params.onProgress?.(currentAudioMs)
			activeRafId = requestAnimationFrame(reportSliceProgress)
		}
		activeRafId = requestAnimationFrame(reportSliceProgress)
	}

	return {
		clippedStartMs: range.clippedStartMs,
		clippedEndMs: range.clippedEndMs,
		byteStart: range.byteStart,
		byteEnd: range.byteEnd,
	}
}

export async function playFullAudioUrl(
	url: string,
	onEnded?: () => void,
	options?: {
		onProgress?: (currentMs: number, durationMs: number) => void
		startAtMs?: number
	},
): Promise<void> {
	stopAudioPlayback()
	const audio = new Audio(url)
	activeHtmlAudio = audio
	activeFullOnProgress = options?.onProgress ?? null

	if (options?.startAtMs && options.startAtMs > 0) {
		const targetSec = options.startAtMs / 1000
		if (audio.readyState >= 1) {
			audio.currentTime = targetSec
		} else {
			audio.addEventListener(
				'loadedmetadata',
				() => {
					if (activeHtmlAudio === audio) {
						const dur = Number.isFinite(audio.duration) ? audio.duration : targetSec
						audio.currentTime = Math.min(dur, targetSec)
					}
				},
				{ once: true },
			)
		}
	}

	audio.addEventListener(
		'ended',
		() => {
			if (activeHtmlAudio === audio) {
				cancelProgressLoop()
				const durMs =
					Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : 0
				activeFullOnProgress?.(durMs, durMs)
				activeHtmlAudio = null
				activeFullOnProgress = null
			}
			onEnded?.()
		},
		{ once: true },
	)

	await audio.play()
	startFullAudioProgressLoop(audio)
}
