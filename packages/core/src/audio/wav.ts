export interface ParsedCanonicalWav {
	sampleRate: 8000 | 16000
	channels: 1
	bitsPerSample: 16
	dataOffset: number
	dataByteLength: number
	durationMs: number
	pcmBytes: Uint8Array
}

export function parseRiffPcm16MonoWav(wavBuffer: Uint8Array): ParsedCanonicalWav {
	if (wavBuffer.byteLength < 44) {
		throw new Error(`WAV buffer too small (${wavBuffer.byteLength} bytes)`)
	}
	const view = new DataView(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength)
	const riff = readAscii4(wavBuffer, 0)
	const wave = readAscii4(wavBuffer, 8)
	if (riff !== 'RIFF' || wave !== 'WAVE') {
		throw new Error(`Invalid RIFF/WAVE magic: ${riff}/${wave}`)
	}

	let offset = 12
	let sampleRate: 8000 | 16000 | null = null
	let fmtFound = false

	while (offset + 8 <= wavBuffer.byteLength) {
		const chunkId = readAscii4(wavBuffer, offset)
		const chunkSize = view.getUint32(offset + 4, true)
		const bodyStart = offset + 8

		if (chunkSize === 0xffffffff || bodyStart + chunkSize > wavBuffer.byteLength) {
			throw new Error(`Malformed or unfinalized RIFF chunk '${chunkId}' (size=${chunkSize})`)
		}

		if (chunkId === 'fmt ') {
			if (chunkSize < 16) {
				throw new Error(`fmt chunk too short (${chunkSize} bytes)`)
			}
			const audioFormat = view.getUint16(bodyStart, true)
			const channels = view.getUint16(bodyStart + 2, true)
			const rate = view.getUint32(bodyStart + 4, true)
			const bitsPerSample = view.getUint16(bodyStart + 14, true)
			if (audioFormat !== 1) {
				throw new Error(`Unsupported WAV audioFormat=${audioFormat}; expected linear PCM (1)`)
			}
			if (channels !== 1) {
				throw new Error(`Unsupported WAV channels=${channels}; expected Mono (1)`)
			}
			if (bitsPerSample !== 16) {
				throw new Error(`Unsupported WAV bitsPerSample=${bitsPerSample}; expected 16-bit`)
			}
			if (rate !== 16000 && rate !== 8000) {
				throw new Error(`Unsupported WAV sampleRate=${rate}; expected 16000 or 8000`)
			}
			sampleRate = rate
			fmtFound = true
		} else if (chunkId === 'data') {
			if (!fmtFound || sampleRate === null) {
				throw new Error('Encountered data chunk before fmt chunk')
			}
			const pcmBytes = wavBuffer.subarray(bodyStart, bodyStart + chunkSize)
			const durationMs = Math.round((chunkSize / (sampleRate * 2)) * 1000)
			return {
				sampleRate,
				channels: 1,
				bitsPerSample: 16,
				dataOffset: bodyStart,
				dataByteLength: chunkSize,
				durationMs,
				pcmBytes,
			}
		}

		offset = bodyStart + chunkSize + (chunkSize % 2)
	}

	throw new Error('Missing data chunk in WAV buffer')
}

function readAscii4(buf: Uint8Array, offset: number): string {
	return String.fromCharCode(
		buf[offset] ?? 0,
		buf[offset + 1] ?? 0,
		buf[offset + 2] ?? 0,
		buf[offset + 3] ?? 0,
	)
}

export function buildCanonicalPcm16MonoWav(
	pcmBytes: Uint8Array,
	sampleRate: 8000 | 16000 = 16000,
): Uint8Array {
	const out = new Uint8Array(44 + pcmBytes.byteLength)
	const view = new DataView(out.buffer)
	const writeAscii = (offset: number, s: string) => {
		for (let i = 0; i < s.length; i++) out[offset + i] = s.charCodeAt(i)
	}
	writeAscii(0, 'RIFF')
	view.setUint32(4, 36 + pcmBytes.byteLength, true)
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
	view.setUint32(40, pcmBytes.byteLength, true)
	out.set(pcmBytes, 44)
	return out
}

export function normalizeAnyPcmWavTo16kMono(wavBuffer: Uint8Array): {
	wavBuffer: Uint8Array
	parsed: ParsedCanonicalWav
} {
	if (wavBuffer.byteLength < 44) {
		throw new Error(`WAV buffer too small (${wavBuffer.byteLength} bytes)`)
	}
	const view = new DataView(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength)
	if (readAscii4(wavBuffer, 0) !== 'RIFF' || readAscii4(wavBuffer, 8) !== 'WAVE') {
		throw new Error('Unsupported audio format: expected RIFF/WAVE PCM')
	}

	let offset = 12
	let audioFormat = 0
	let channels = 0
	let sampleRate = 0
	let bitsPerSample = 0
	let dataStart = -1
	let dataLength = 0

	while (offset + 8 <= wavBuffer.byteLength) {
		const chunkId = readAscii4(wavBuffer, offset)
		const chunkSize = view.getUint32(offset + 4, true)
		const bodyStart = offset + 8
		if (chunkSize === 0xffffffff || bodyStart + chunkSize > wavBuffer.byteLength) {
			break
		}
		if (chunkId === 'fmt ' && chunkSize >= 16) {
			audioFormat = view.getUint16(bodyStart, true)
			channels = view.getUint16(bodyStart + 2, true)
			sampleRate = view.getUint32(bodyStart + 4, true)
			bitsPerSample = view.getUint16(bodyStart + 14, true)
		} else if (chunkId === 'data') {
			dataStart = bodyStart
			dataLength = chunkSize
			break
		}
		offset = bodyStart + chunkSize + (chunkSize % 2)
	}

	if (
		audioFormat !== 1 ||
		bitsPerSample !== 16 ||
		channels < 1 ||
		sampleRate <= 0 ||
		dataStart < 0
	) {
		throw new Error(
			`Unsupported WAV header (format=${audioFormat}, bits=${bitsPerSample}, ch=${channels}, rate=${sampleRate})`,
		)
	}

	if (channels === 1 && (sampleRate === 16000 || sampleRate === 8000)) {
		const rawSlice = wavBuffer.subarray(dataStart, dataStart + dataLength)
		const canonical = buildCanonicalPcm16MonoWav(rawSlice, sampleRate)
		return { wavBuffer: canonical, parsed: parseRiffPcm16MonoWav(canonical) }
	}

	const frameBytes = channels * 2
	const frameCount = Math.floor(dataLength / frameBytes)
	const monoSrc = new Float32Array(frameCount)
	for (let i = 0; i < frameCount; i++) {
		let sum = 0
		for (let ch = 0; ch < channels; ch++) {
			sum += view.getInt16(dataStart + i * frameBytes + ch * 2, true)
		}
		monoSrc[i] = sum / (channels * 32768)
	}

	const targetRate = 16000
	const outFrames = Math.max(1, Math.round((frameCount * targetRate) / sampleRate))
	const pcm16Out = new Uint8Array(outFrames * 2)
	const outView = new DataView(pcm16Out.buffer)
	const ratio = sampleRate / targetRate
	for (let i = 0; i < outFrames; i++) {
		const pos = i * ratio
		const idx0 = Math.min(frameCount - 1, Math.floor(pos))
		const idx1 = Math.min(frameCount - 1, idx0 + 1)
		const frac = pos - idx0
		const s0 = monoSrc[idx0] ?? 0
		const s1 = monoSrc[idx1] ?? 0
		const interpolated = s0 + (s1 - s0) * frac
		const clamped = Math.max(-1, Math.min(1, interpolated))
		outView.setInt16(
			i * 2,
			clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767),
			true,
		)
	}

	const canonical = buildCanonicalPcm16MonoWav(pcm16Out, targetRate)
	return { wavBuffer: canonical, parsed: parseRiffPcm16MonoWav(canonical) }
}
