export interface ClipByteRange {
	clippedStartMs: number
	clippedEndMs: number
	byteStart: number
	byteEnd: number
	pcmByteLength: number
}

export function computeClipByteRange(params: {
	clipStartMs: number
	clipEndMs: number
	sampleRate: 8000 | 16000
	totalDurationMs: number
	dataOffsetBytes?: number
}): ClipByteRange {
	const dataOffset = params.dataOffsetBytes ?? 44
	const clampedStartMs = Math.max(0, Math.min(params.totalDurationMs, params.clipStartMs))
	const clampedEndMs = Math.max(
		clampedStartMs + 50,
		Math.min(params.totalDurationMs, params.clipEndMs),
	)

	const startFrame = Math.floor((clampedStartMs * params.sampleRate) / 1000)
	const endFrame = Math.max(startFrame + 1, Math.ceil((clampedEndMs * params.sampleRate) / 1000))
	const byteStart = dataOffset + startFrame * 2
	const byteEnd = dataOffset + endFrame * 2 - 1

	return {
		clippedStartMs: clampedStartMs,
		clippedEndMs: clampedEndMs,
		byteStart,
		byteEnd,
		pcmByteLength: byteEnd - byteStart + 1,
	}
}

export function wrapPcm16SliceAsWav(pcmBytes: Uint8Array, sampleRate: 8000 | 16000): Uint8Array {
	const evenLength = pcmBytes.byteLength - (pcmBytes.byteLength % 2)
	const out = new Uint8Array(44 + evenLength)
	const view = new DataView(out.buffer)
	const writeAscii = (offset: number, value: string) => {
		for (let i = 0; i < value.length; i++) out[offset + i] = value.charCodeAt(i)
	}
	writeAscii(0, 'RIFF')
	view.setUint32(4, 36 + evenLength, true)
	writeAscii(8, 'WAVE')
	writeAscii(12, 'fmt ')
	view.setUint32(16, 16, true)
	view.setUint16(20, 1, true)
	view.setUint16(22, 1, true)
	view.setUint32(24, sampleRate, true)
	view.setUint32(28, sampleRate * 2, true)
	view.setUint16(32, 2, true)
	view.setUint16(34, 16, true)
	writeAscii(36, 'data')
	view.setUint32(40, evenLength, true)
	out.set(pcmBytes.subarray(0, evenLength), 44)
	return out
}

export function encodeFloat32ChunksTo16kMonoWav(
	chunks: readonly Float32Array[],
	inputSampleRate: number,
): Uint8Array {
	const totalInputFrames = chunks.reduce((sum, c) => sum + c.length, 0)
	const targetRate = 16000
	if (totalInputFrames === 0) {
		return wrapPcm16SliceAsWav(new Uint8Array(0), targetRate)
	}

	const merged = new Float32Array(totalInputFrames)
	let cursor = 0
	for (const chunk of chunks) {
		merged.set(chunk, cursor)
		cursor += chunk.length
	}

	const outFrames = Math.max(1, Math.round((totalInputFrames * targetRate) / inputSampleRate))
	const pcmBytes = new Uint8Array(outFrames * 2)
	const outView = new DataView(pcmBytes.buffer)
	const ratio = inputSampleRate / targetRate

	for (let i = 0; i < outFrames; i++) {
		const pos = i * ratio
		const idx0 = Math.min(totalInputFrames - 1, Math.floor(pos))
		const idx1 = Math.min(totalInputFrames - 1, idx0 + 1)
		const frac = pos - idx0
		const s0 = merged[idx0] ?? 0
		const s1 = merged[idx1] ?? 0
		const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac))
		outView.setInt16(
			i * 2,
			sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767),
			true,
		)
	}

	return wrapPcm16SliceAsWav(pcmBytes, targetRate)
}
