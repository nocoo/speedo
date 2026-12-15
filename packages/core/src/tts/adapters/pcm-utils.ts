export function wrapRawPcm16MonoWav(pcmBytes: Uint8Array, sampleRate: number): Uint8Array {
	const sr = Math.max(8000, Math.round(sampleRate))
	const out = new Uint8Array(44 + pcmBytes.byteLength)
	const view = new DataView(out.buffer)
	const writeAscii = (offset: number, str: string) => {
		for (let i = 0; i < str.length; i++) out[offset + i] = str.charCodeAt(i)
	}
	writeAscii(0, 'RIFF')
	view.setUint32(4, 36 + pcmBytes.byteLength, true)
	writeAscii(8, 'WAVE')
	writeAscii(12, 'fmt ')
	view.setUint32(16, 16, true)
	view.setUint16(20, 1, true)
	view.setUint16(22, 1, true)
	view.setUint32(24, sr, true)
	view.setUint32(28, sr * 2, true)
	view.setUint16(32, 2, true)
	view.setUint16(34, 16, true)
	writeAscii(36, 'data')
	view.setUint32(40, pcmBytes.byteLength, true)
	out.set(pcmBytes, 44)
	return out
}

export function parseSampleRateFromMime(mimeType: string, fallback = 24000): number {
	const match = /\brate=(\d+)/i.exec(mimeType)
	if (!match?.[1]) return fallback
	const parsed = Number.parseInt(match[1], 10)
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export async function readResponseBytesWithTtfa(
	res: Response,
	startMonoMs: number,
	headerBytes = 44,
): Promise<{ bytes: Uint8Array; ttfaMs: number | null }> {
	if (!res.body || typeof res.body.getReader !== 'function') {
		const buf = new Uint8Array(await res.arrayBuffer())
		return {
			bytes: buf,
			ttfaMs:
				buf.byteLength > headerBytes ? Number((performance.now() - startMonoMs).toFixed(2)) : null,
		}
	}
	const reader = res.body.getReader()
	const chunks: Uint8Array[] = []
	let totalBytes = 0
	let ttfaMs: number | null = null
	try {
		for (;;) {
			const { done, value } = await reader.read()
			if (done) break
			if (value && value.byteLength > 0) {
				chunks.push(value)
				totalBytes += value.byteLength
				if (ttfaMs === null && totalBytes > headerBytes) {
					ttfaMs = Number((performance.now() - startMonoMs).toFixed(2))
				}
			}
		}
	} finally {
		reader.releaseLock()
	}
	const merged = new Uint8Array(totalBytes)
	let offset = 0
	for (const chunk of chunks) {
		merged.set(chunk, offset)
		offset += chunk.byteLength
	}
	return { bytes: merged, ttfaMs }
}
