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
