import { quantile } from '../../scoring/stream-analyzer.ts'

export interface Bs1770LoudnessResult {
	lufsIntegrated: number | null
	truePeakDbtp: number | null
	intraClipLufsRangeLu: number | null
}

interface BiquadCoeffs {
	b0: number
	b1: number
	b2: number
	a1: number
	a2: number
}

// ITU-R BS.1770-4 Stage 1 (high-shelf) & Stage 2 (RLB high-pass, unnormalized RLB numerator matching ffmpeg ebur128 within ±0.06 LU)
function buildKWeightingStages(fs: number): [BiquadCoeffs, BiquadCoeffs] {
	const f0 = 1681.974450955533
	const gainDb = 3.999843853973347
	const q1 = 0.7071752369554196
	const k1 = Math.tan((Math.PI * f0) / fs)
	const vh = 10 ** (gainDb / 20)
	const vb = vh ** 0.4996667741545416
	const a0_1 = 1 + k1 / q1 + k1 * k1
	const stage1: BiquadCoeffs = {
		b0: (vh + (vb * k1) / q1 + k1 * k1) / a0_1,
		b1: (2 * (k1 * k1 - vh)) / a0_1,
		b2: (vh - (vb * k1) / q1 + k1 * k1) / a0_1,
		a1: (2 * (k1 * k1 - 1)) / a0_1,
		a2: (1 - k1 / q1 + k1 * k1) / a0_1,
	}

	const f0_2 = 38.13547087602444
	const q2 = 0.5003270373238773
	const k2 = Math.tan((Math.PI * f0_2) / fs)
	const a0_2 = 1 + k2 / q2 + k2 * k2
	const stage2: BiquadCoeffs = {
		b0: 1,
		b1: -2,
		b2: 1,
		a1: (2 * (k2 * k2 - 1)) / a0_2,
		a2: (1 - k2 / q2 + k2 * k2) / a0_2,
	}
	return [stage1, stage2]
}

function applyKWeightingSquared(samples: Float32Array, fs: number): Float64Array {
	const [s1, s2] = buildKWeightingStages(fs)
	const outSq = new Float64Array(samples.length)
	let x1_1 = 0
	let x2_1 = 0
	let y1_1 = 0
	let y2_1 = 0
	let x1_2 = 0
	let x2_2 = 0
	let y1_2 = 0
	let y2_2 = 0

	for (let i = 0; i < samples.length; i++) {
		const x0 = samples[i] ?? 0
		const y0_1 = s1.b0 * x0 + s1.b1 * x1_1 + s1.b2 * x2_1 - s1.a1 * y1_1 - s1.a2 * y2_1
		x2_1 = x1_1
		x1_1 = x0
		y2_1 = y1_1
		y1_1 = y0_1

		const y0_2 = s2.b0 * y0_1 + s2.b1 * x1_2 + s2.b2 * x2_2 - s2.a1 * y1_2 - s2.a2 * y2_2
		x2_2 = x1_2
		x1_2 = y0_1
		y2_2 = y1_2
		y1_2 = y0_2

		outSq[i] = y0_2 * y0_2
	}
	return outSq
}

const SINC_HALF_TAPS = 6
const SINC_TAPS = SINC_HALF_TAPS * 2

function buildTruePeakKernels(): [Float64Array, Float64Array, Float64Array] {
	const makePhase = (phaseFrac: number): Float64Array => {
		const k = new Float64Array(SINC_TAPS)
		let sum = 0
		for (let m = 0; m < SINC_TAPS; m++) {
			const tapOffset = m - (SINC_HALF_TAPS - 1) - phaseFrac
			const x = Math.PI * tapOffset
			const sinc = Math.abs(x) < 1e-12 ? 1 : Math.sin(x) / x
			const winArg = (tapOffset + SINC_HALF_TAPS) / SINC_TAPS
			const hann = 0.5 * (1 - Math.cos(2 * Math.PI * Math.max(0, Math.min(1, winArg))))
			const val = sinc * hann
			k[m] = val
			sum += val
		}
		if (sum !== 0) {
			for (let m = 0; m < SINC_TAPS; m++) {
				k[m] = (k[m] ?? 0) / sum
			}
		}
		return k
	}
	return [makePhase(0.25), makePhase(0.5), makePhase(0.75)]
}

const TRUE_PEAK_KERNELS = buildTruePeakKernels()

function computeTruePeakDbtp(channelData: readonly Float32Array[]): number | null {
	let maxPeak = 0
	const [k1, k2, k3] = TRUE_PEAK_KERNELS
	for (const ch of channelData) {
		const n = ch.length
		for (let i = 0; i < n; i++) {
			const direct = Math.abs(ch[i] ?? 0)
			if (direct > maxPeak) maxPeak = direct

			if (i < SINC_HALF_TAPS - 1 || i + SINC_HALF_TAPS >= n) continue
			let s1 = 0
			let s2 = 0
			let s3 = 0
			const base = i - (SINC_HALF_TAPS - 1)
			for (let m = 0; m < SINC_TAPS; m++) {
				const v = ch[base + m] ?? 0
				s1 += v * (k1[m] ?? 0)
				s2 += v * (k2[m] ?? 0)
				s3 += v * (k3[m] ?? 0)
			}
			const p = Math.max(Math.abs(s1), Math.abs(s2), Math.abs(s3))
			if (p > maxPeak) maxPeak = p
		}
	}
	return maxPeak > 1e-9 ? 20 * Math.log10(maxPeak) : null
}

function channelWeight(chIndex: number, totalChannels: number): number {
	if (totalChannels === 6 && chIndex === 3) return 0 // Skip LFE in 5.1
	return chIndex >= 3 ? 1.41 : 1.0
}

export function measureLoudnessBs1770(
	channelData: readonly Float32Array[],
	sampleRate: number,
): Bs1770LoudnessResult {
	const truePeakDbtp = computeTruePeakDbtp(channelData)
	const frameCount = channelData[0]?.length ?? 0
	if (channelData.length === 0 || frameCount === 0 || sampleRate <= 0) {
		return { lufsIntegrated: null, truePeakDbtp, intraClipLufsRangeLu: null }
	}

	const weightedSumSq = new Float64Array(frameCount)
	for (let ch = 0; ch < channelData.length; ch++) {
		const weight = channelWeight(ch, channelData.length)
		if (weight === 0) continue
		const buf = channelData[ch]
		if (!buf) continue
		const sq = applyKWeightingSquared(buf, sampleRate)
		for (let i = 0; i < frameCount; i++) {
			weightedSumSq[i] = (weightedSumSq[i] ?? 0) + weight * (sq[i] ?? 0)
		}
	}

	const prefix = new Float64Array(frameCount + 1)
	for (let i = 0; i < frameCount; i++) {
		prefix[i + 1] = (prefix[i] ?? 0) + (weightedSumSq[i] ?? 0)
	}

	const blockSamples = Math.max(1, Math.round(sampleRate * 0.4))
	const hopSamples = Math.max(1, Math.round(sampleRate * 0.1))

	const blockPowers: number[] = []
	if (frameCount < blockSamples) {
		const p = (prefix[frameCount] ?? 0) / frameCount
		if (p > 0 && -0.691 + 10 * Math.log10(p) > -70) {
			blockPowers.push(p)
		}
	} else {
		for (let start = 0; start + blockSamples <= frameCount; start += hopSamples) {
			const p = ((prefix[start + blockSamples] ?? 0) - (prefix[start] ?? 0)) / blockSamples
			if (p > 0 && -0.691 + 10 * Math.log10(p) > -70) {
				blockPowers.push(p)
			}
		}
	}

	let lufsIntegrated: number | null = null
	if (blockPowers.length > 0) {
		const avgAbs = blockPowers.reduce((a, b) => a + b, 0) / blockPowers.length
		const relThresh = -0.691 + 10 * Math.log10(avgAbs) - 10
		const relBlocks = blockPowers.filter((p) => -0.691 + 10 * Math.log10(p) > relThresh)
		const finalSet = relBlocks.length > 0 ? relBlocks : blockPowers
		const avgRel = finalSet.reduce((a, b) => a + b, 0) / finalSet.length
		if (avgRel > 0) {
			lufsIntegrated = -0.691 + 10 * Math.log10(avgRel)
		}
	}

	const shortWin = Math.max(1, Math.round(sampleRate * 3.0))
	const shortLufs: number[] = []
	if (frameCount >= shortWin) {
		for (let start = 0; start + shortWin <= frameCount; start += hopSamples) {
			const p = ((prefix[start + shortWin] ?? 0) - (prefix[start] ?? 0)) / shortWin
			if (p > 0) {
				const lkfs = -0.691 + 10 * Math.log10(p)
				if (lkfs > -70) shortLufs.push(lkfs)
			}
		}
	}
	const p90 = quantile(shortLufs, 0.9)
	const p10 = quantile(shortLufs, 0.1)
	const intraClipLufsRangeLu =
		shortLufs.length >= 2 && p90 !== null && p10 !== null ? p90 - p10 : null

	return {
		lufsIntegrated,
		truePeakDbtp,
		intraClipLufsRangeLu,
	}
}
