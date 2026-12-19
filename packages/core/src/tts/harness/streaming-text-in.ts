import type { TtsSynthesisRequest, TtsSynthesisResult } from '@speedo/shared'

import { buildPcm16Wav, parseNativeRiffWav } from '../../audio/wav.ts'
import type { TtsInvokeConfig, TtsModelAdapter } from '../adapters/types.ts'

export interface SplitTextChunksOptions {
	maxChunkChars?: number
}

export function splitTextIntoLlmChunks(text: string, options?: SplitTextChunksOptions): string[] {
	const maxChunkChars = Math.max(12, options?.maxChunkChars ?? 48)
	const trimmed = text.trim()
	if (!trimmed) return []

	// Split at strong CJK/English sentence and paragraph boundaries (preserve decimals/URLs)
	const primaryParts = trimmed
		.split(/(?<=[。！？!?；;\n])|(?<=\.)(?=\s|$)/)
		.map((s) => s.trim())
		.filter(Boolean)

	const chunks: string[] = []
	for (const part of primaryParts) {
		if (part.length <= maxChunkChars) {
			chunks.push(part)
			continue
		}
		// Break oversized clauses along comma boundaries
		const subParts = part
			.split(/(?<=[，,、：:])/)
			.map((s) => s.trim())
			.filter(Boolean)
		let acc = ''
		for (const sub of subParts) {
			if (acc && acc.length + sub.length > maxChunkChars) {
				chunks.push(acc.trim())
				acc = sub
			} else {
				acc = acc ? `${acc} ${sub}` : sub
			}
		}
		if (acc.trim()) chunks.push(acc.trim())
	}

	return chunks
}

function linearResampleFloat(src: Float32Array, fromRate: number, toRate: number): Float32Array {
	if (fromRate === toRate || src.length === 0) return src
	const outLen = Math.max(1, Math.round((src.length * toRate) / fromRate))
	const out = new Float32Array(outLen)
	const ratio = fromRate / toRate
	for (let i = 0; i < outLen; i++) {
		const pos = i * ratio
		const idx0 = Math.min(src.length - 1, Math.floor(pos))
		const idx1 = Math.min(src.length - 1, idx0 + 1)
		const frac = pos - idx0
		const a = src[idx0] ?? 0
		const b = src[idx1] ?? 0
		out[i] = a + (b - a) * frac
	}
	return out
}

export function stitchPcm16MonoWavs(wavChunks: readonly Uint8Array[]): {
	wavBytes: Uint8Array
	sampleRate: number
	totalDurationMs: number
} {
	if (wavChunks.length === 0) {
		throw new Error('Cannot stitch 0 WAV chunks')
	}

	const parsed = wavChunks.map((bytes) => parseNativeRiffWav(bytes))
	const targetRate = parsed[0]?.sampleRate ?? 24000
	const resampled = parsed.map((p) => linearResampleFloat(p.mono, p.sampleRate, targetRate))
	const rampSamples = Math.min(Math.round((targetRate * 5) / 1000), 256)

	let totalFrames = 0
	for (const chunk of resampled) totalFrames += chunk.length

	const stitched = new Float32Array(totalFrames)
	let cursor = 0
	for (let idx = 0; idx < resampled.length; idx++) {
		const chunk = resampled[idx]
		if (!chunk) continue
		const copy = new Float32Array(chunk)
		const edge = Math.min(rampSamples, Math.floor(copy.length / 4))
		if (idx > 0 && edge > 0) {
			for (let i = 0; i < edge; i++) {
				copy[i] = (copy[i] ?? 0) * ((i + 1) / edge)
			}
		}
		if (idx < resampled.length - 1 && edge > 0) {
			for (let i = 0; i < edge; i++) {
				const tailIdx = copy.length - 1 - i
				copy[tailIdx] = (copy[tailIdx] ?? 0) * ((i + 1) / edge)
			}
		}
		stitched.set(copy, cursor)
		cursor += copy.length
	}

	return {
		wavBytes: buildPcm16Wav(stitched, targetRate),
		sampleRate: targetRate,
		totalDurationMs: Number(((totalFrames / targetRate) * 1000).toFixed(2)),
	}
}

function percentile95(values: readonly number[]): number | null {
	if (values.length === 0) return null
	const sorted = [...values].sort((a, b) => a - b)
	const idx = Math.min(sorted.length - 1, Math.ceil((sorted.length - 1) * 0.95))
	return sorted[idx] ?? null
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
	if (ms <= 0) return Promise.resolve()
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'))
			return
		}
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', onAbort)
			resolve()
		}, ms)
		const onAbort = () => {
			clearTimeout(timer)
			reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'))
		}
		signal.addEventListener('abort', onAbort, { once: true })
	})
}

export async function synthesizeTextInStreaming(params: {
	adapter: TtsModelAdapter
	request: TtsSynthesisRequest
	config: TtsInvokeConfig
	signal: AbortSignal
	chunkCadenceMs?: number
	maxChunkChars?: number
}): Promise<TtsSynthesisResult> {
	const { adapter, request, config, signal } = params
	const caps = adapter.capabilities
	if (!caps.supportsStreamingTextIn && !caps.supportsStreamingAudio) {
		throw new Error(`Provider '${adapter.providerId}' does not support streaming TTS`)
	}

	const chunks = splitTextIntoLlmChunks(request.text, { maxChunkChars: params.maxChunkChars })
	const effectiveChunks = chunks.length > 0 ? chunks : [request.text.trim()]
	const cadenceMs = Math.max(0, params.chunkCadenceMs ?? 0)

	const runStartedMono = performance.now()
	let firstAudioAtMono: number | null = null
	let prevCompleteMono: number | null = null
	const interChunkGapsMs: number[] = []
	const wavParts: Uint8Array[] = []
	const warnings: string[] = []
	let totalDecodeMs = 0

	for (let i = 0; i < effectiveChunks.length; i++) {
		const chunkText = effectiveChunks[i]
		if (!chunkText) continue
		if (i > 0 && cadenceMs > 0) {
			await sleepWithAbort(cadenceMs, signal)
		}
		const chunkRes = await adapter.synthesize(
			{
				...request,
				sampleId: `${request.sampleId}_c${i}`,
				text: chunkText,
			},
			config,
			signal,
		)
		const doneMono = performance.now()
		if (firstAudioAtMono === null) {
			const internalTtfa = chunkRes.ttfaMs ?? chunkRes.wallElapsedMs
			firstAudioAtMono = Math.min(doneMono, runStartedMono + internalTtfa)
		}
		if (prevCompleteMono !== null) {
			interChunkGapsMs.push(Number((doneMono - prevCompleteMono).toFixed(2)))
		}
		prevCompleteMono = doneMono
		wavParts.push(chunkRes.wavBytes)
		totalDecodeMs += chunkRes.engineDecodeMs ?? 0
		for (const w of chunkRes.warnings) warnings.push(w)
	}

	const stitched = stitchPcm16MonoWavs(wavParts)
	const wallElapsedMs = Number((performance.now() - runStartedMono).toFixed(2))
	const ttfaMs =
		firstAudioAtMono !== null
			? Number((firstAudioAtMono - runStartedMono).toFixed(2))
			: wallElapsedMs
	const interChunkGapP95Ms = percentile95(interChunkGapsMs)
	const streamingMechanism = caps.supportsStreamingTextIn ? 'native_text_in' : 'clause_pipelined'

	return {
		wavBytes: stitched.wavBytes,
		sampleRate: stitched.sampleRate,
		durationMs: stitched.totalDurationMs,
		wallElapsedMs,
		ttfaMs,
		...(totalDecodeMs > 0 ? { engineDecodeMs: Number(totalDecodeMs.toFixed(2)) } : {}),
		warnings: [...new Set(warnings)],
		rawMetadata: {
			streamingMechanism,
			chunkCount: wavParts.length,
			interChunkGapP95Ms,
		},
	}
}
