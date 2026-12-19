import type { AlignmentStep, AlignOp, WordLatencyPoint } from '@speedo/shared'

type PackedStep =
	| string
	| [0, string, number, number]
	| [1, string, string]
	| [1, string, string, number, number]
	| [2, string]
	| [2, string, number, number]
	| [3, string]

interface SampleScoreBlobPayload {
	normAlignment: AlignmentStep[]
	fmtAlignment: AlignmentStep[]
	wordTimings: WordLatencyPoint[]
}

const textDecoder = new TextDecoder()

function packAlignmentSteps(steps: readonly AlignmentStep[]): PackedStep[] {
	const out: PackedStep[] = new Array(steps.length)
	for (let i = 0; i < steps.length; i++) {
		const s = steps[i] as AlignmentStep
		const hasTiming = s.startMs !== undefined && s.endMs !== undefined
		if (s.op === 'eq') {
			out[i] = hasTiming ? [0, s.ref ?? '', s.startMs as number, s.endMs as number] : (s.ref ?? '')
		} else if (s.op === 'sub') {
			out[i] = hasTiming
				? [1, s.ref ?? '', s.hyp ?? '', s.startMs as number, s.endMs as number]
				: [1, s.ref ?? '', s.hyp ?? '']
		} else if (s.op === 'del') {
			out[i] = hasTiming
				? [2, s.ref ?? '', s.startMs as number, s.endMs as number]
				: [2, s.ref ?? '']
		} else {
			out[i] = [3, s.hyp ?? '']
		}
	}
	return out
}

function unpackAlignmentSteps(packed: readonly PackedStep[]): AlignmentStep[] {
	const out: AlignmentStep[] = new Array(packed.length)
	for (let i = 0; i < packed.length; i++) {
		const item = packed[i]
		if (typeof item === 'string') {
			out[i] = { op: 'eq', ref: item, hyp: item }
			continue
		}
		if (!Array.isArray(item)) {
			out[i] = { op: 'eq' as AlignOp }
			continue
		}
		const code = item[0]
		if (code === 0) {
			out[i] = { op: 'eq', ref: item[1], hyp: item[1], startMs: item[2], endMs: item[3] }
		} else if (code === 1) {
			out[i] =
				item.length >= 5
					? { op: 'sub', ref: item[1], hyp: item[2], startMs: item[3], endMs: item[4] }
					: { op: 'sub', ref: item[1], hyp: item[2] }
		} else if (code === 2) {
			out[i] =
				item.length >= 4
					? { op: 'del', ref: item[1], startMs: item[2], endMs: item[3] }
					: { op: 'del', ref: item[1] }
		} else {
			out[i] = { op: 'ins', hyp: item[1] }
		}
	}
	return out
}

export function encodeSampleScoreBlob(payload: SampleScoreBlobPayload): Uint8Array {
	const packed = JSON.stringify([
		packAlignmentSteps(payload.normAlignment),
		packAlignmentSteps(payload.fmtAlignment),
		payload.wordTimings,
	])
	return Bun.zstdCompressSync(Buffer.from(packed))
}

export function decodeSampleScoreBlob(
	blob: Uint8Array | ArrayBufferLike | null | undefined,
): SampleScoreBlobPayload {
	if (!blob) {
		return { normAlignment: [], fmtAlignment: [], wordTimings: [] }
	}
	const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(blob)
	if (bytes.byteLength === 0) {
		return { normAlignment: [], fmtAlignment: [], wordTimings: [] }
	}
	const raw = textDecoder.decode(Bun.zstdDecompressSync(bytes))
	const parsed = JSON.parse(raw) as [PackedStep[], PackedStep[], WordLatencyPoint[]]
	return {
		normAlignment: unpackAlignmentSteps(parsed[0] ?? []),
		fmtAlignment: unpackAlignmentSteps(parsed[1] ?? []),
		wordTimings: parsed[2] ?? [],
	}
}
