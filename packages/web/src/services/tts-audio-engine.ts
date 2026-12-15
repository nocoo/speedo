let currentAudio: HTMLAudioElement | null = null
let currentPauseCb: (() => void) | null = null
let sharedCtx: AudioContext | null = null

const gainNodes = new WeakMap<HTMLAudioElement, GainNode>()
const peakCache = new Map<string, number[]>()

function getAudioContext(): AudioContext | null {
	if (typeof window === 'undefined' || typeof window.AudioContext !== 'function') {
		return null
	}
	if (!sharedCtx || sharedCtx.state === 'closed') {
		sharedCtx = new window.AudioContext()
	}
	return sharedCtx
}

export function registerActiveTtsAudio(audio: HTMLAudioElement, onForcedPause?: () => void): void {
	if (currentAudio && currentAudio !== audio && !currentAudio.paused) {
		currentAudio.pause()
		currentPauseCb?.()
	}
	currentAudio = audio
	currentPauseCb = onForcedPause ?? null
}

export function releaseTtsAudio(audio: HTMLAudioElement): void {
	if (currentAudio === audio) {
		currentAudio = null
		currentPauseCb = null
	}
}

export function pauseActiveTtsAudio(): void {
	if (currentAudio && !currentAudio.paused) {
		currentAudio.pause()
		currentPauseCb?.()
	}
}

export function applyElementLoudnessGain(
	audio: HTMLAudioElement,
	linearGain: number,
	enabled: boolean,
): void {
	const targetGain =
		enabled && Number.isFinite(linearGain) ? Math.max(0.1, Math.min(8, linearGain)) : 1
	const existing = gainNodes.get(audio)
	if (existing) {
		existing.gain.value = targetGain
		if (sharedCtx?.state === 'suspended') {
			void sharedCtx.resume()
		}
		return
	}

	// Only wire Web Audio MediaElementSourceNode when compensation is non-trivial or already attached
	if (Math.abs(targetGain - 1) < 0.01) {
		return
	}

	const ctx = getAudioContext()
	if (!ctx) return
	try {
		if (ctx.state === 'suspended') {
			void ctx.resume()
		}
		const source = ctx.createMediaElementSource(audio)
		const gain = ctx.createGain()
		gain.gain.value = targetGain
		source.connect(gain)
		gain.connect(ctx.destination)
		gainNodes.set(audio, gain)
	} catch {
		// Fallback to unity playback if element cannot be attached to MediaElementSource
	}
}

function buildFallbackPeaks(barCount: number): number[] {
	return Array.from({ length: barCount }, (_, idx) =>
		Number((0.18 + 0.28 * Math.abs(Math.sin((idx + 1) * 0.45))).toFixed(3)),
	)
}

export async function decodeAudioWaveformPeaks(url: string, barCount = 96): Promise<number[]> {
	const cacheKey = `${url}::${barCount}`
	const cached = peakCache.get(cacheKey)
	if (cached) return cached

	const ctx = getAudioContext()
	if (!ctx) {
		const fallback = buildFallbackPeaks(barCount)
		peakCache.set(cacheKey, fallback)
		return fallback
	}

	try {
		const res = await fetch(url)
		if (!res.ok) throw new Error(`HTTP ${res.status}`)
		const buf = await res.arrayBuffer()
		const audioBuf = await ctx.decodeAudioData(buf.slice(0))
		const channel = audioBuf.getChannelData(0)
		const step = Math.max(1, Math.floor(channel.length / barCount))
		const peaks: number[] = []
		let globalMax = 0

		for (let i = 0; i < barCount; i++) {
			const start = i * step
			const end = Math.min(channel.length, start + step)
			let maxVal = 0
			for (let j = start; j < end; j++) {
				const abs = Math.abs(channel[j] ?? 0)
				if (abs > maxVal) maxVal = abs
			}
			if (maxVal > globalMax) globalMax = maxVal
			peaks.push(maxVal)
		}

		const denom = globalMax > 1e-4 ? globalMax : 1
		const normalized = peaks.map((p) => Number(Math.max(0.06, Math.min(1, p / denom)).toFixed(3)))
		peakCache.set(cacheKey, normalized)
		return normalized
	} catch {
		const fallback = buildFallbackPeaks(barCount)
		peakCache.set(cacheKey, fallback)
		return fallback
	}
}
