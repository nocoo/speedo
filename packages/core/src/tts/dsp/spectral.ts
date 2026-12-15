export function fftRadix2(re: Float64Array, im: Float64Array): void {
	const n = re.length
	if (n <= 1 || (n & (n - 1)) !== 0 || im.length !== n) {
		throw new Error(`FFT size must be a power of 2 >= 2 (got ${n})`)
	}

	let j = 0
	for (let i = 1; i < n; i++) {
		let bit = n >> 1
		while (j & bit) {
			j ^= bit
			bit >>= 1
		}
		j ^= bit
		if (i < j) {
			const tr = re[i] ?? 0
			const ti = im[i] ?? 0
			re[i] = re[j] ?? 0
			im[i] = im[j] ?? 0
			re[j] = tr
			im[j] = ti
		}
	}

	for (let size = 2; size <= n; size <<= 1) {
		const half = size >> 1
		const theta = (-2 * Math.PI) / size
		const wStepRe = Math.cos(theta)
		const wStepIm = Math.sin(theta)
		for (let start = 0; start < n; start += size) {
			let wRe = 1
			let wIm = 0
			for (let k = 0; k < half; k++) {
				const even = start + k
				const odd = even + half
				const oddRe = re[odd] ?? 0
				const oddIm = im[odd] ?? 0
				const tRe = wRe * oddRe - wIm * oddIm
				const tIm = wRe * oddIm + wIm * oddRe
				re[odd] = (re[even] ?? 0) - tRe
				im[odd] = (im[even] ?? 0) - tIm
				re[even] = (re[even] ?? 0) + tRe
				im[even] = (im[even] ?? 0) + tIm
				const nextWRe = wRe * wStepRe - wIm * wStepIm
				wIm = wRe * wStepIm + wIm * wStepRe
				wRe = nextWRe
			}
		}
	}
}

function nextPow2(n: number): number {
	let p = 2
	while (p < n) p <<= 1
	return p
}

export function computePowerSpectrum(
	frame: Float32Array,
	applyHann = true,
): { power: Float64Array; fftSize: number } {
	const fftSize = nextPow2(Math.max(2, frame.length))
	const re = new Float64Array(fftSize)
	const im = new Float64Array(fftSize)
	const denom = Math.max(1, frame.length - 1)
	for (let i = 0; i < frame.length; i++) {
		const win = applyHann ? 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom)) : 1
		re[i] = (frame[i] ?? 0) * win
	}
	fftRadix2(re, im)
	const bins = (fftSize >> 1) + 1
	const power = new Float64Array(bins)
	for (let k = 0; k < bins; k++) {
		const rk = re[k] ?? 0
		const ik = im[k] ?? 0
		power[k] = rk * rk + ik * ik
	}
	return { power, fftSize }
}

function hzToMel(hz: number): number {
	return 2595 * Math.log10(1 + hz / 700)
}

function melToHz(mel: number): number {
	return 700 * (10 ** (mel / 2595) - 1)
}

export function extractMfcc13(frame: Float32Array, sampleRate: number): number[] {
	const { power, fftSize } = computePowerSpectrum(frame, true)
	const numFilters = 26
	const lowMel = hzToMel(80)
	const highMel = hzToMel(Math.min(8000, sampleRate / 2))
	const binPoints = new Int32Array(numFilters + 2)
	for (let m = 0; m < numFilters + 2; m++) {
		const mel = lowMel + ((highMel - lowMel) * m) / (numFilters + 1)
		const hz = melToHz(mel)
		binPoints[m] = Math.min(
			power.length - 1,
			Math.max(0, Math.floor(((fftSize + 1) * hz) / sampleRate)),
		)
	}

	const logEnergies = new Float64Array(numFilters)
	for (let m = 1; m <= numFilters; m++) {
		const left = binPoints[m - 1] ?? 0
		const center = binPoints[m] ?? 0
		const right = binPoints[m + 1] ?? 0
		let energy = 0
		if (center > left) {
			for (let k = left; k < center; k++) {
				energy += ((k - left) / (center - left)) * (power[k] ?? 0)
			}
		}
		if (right > center) {
			for (let k = center; k <= right; k++) {
				energy += ((right - k) / (right - center)) * (power[k] ?? 0)
			}
		} else if (center < power.length) {
			energy += power[center] ?? 0
		}
		logEnergies[m - 1] = Math.log(Math.max(energy, 1e-12))
	}

	const mfcc: number[] = []
	for (let c = 1; c <= 13; c++) {
		let sum = 0
		for (let m = 0; m < numFilters; m++) {
			sum += (logEnergies[m] ?? 0) * Math.cos((Math.PI * c * (m + 0.5)) / numFilters)
		}
		mfcc.push(sum)
	}
	return mfcc
}

export function estimatePitchYin(
	frame: Float32Array,
	sampleRate: number,
	minHz = 65,
	maxHz = 500,
): { f0Hz: number | null; periodicity: number } {
	const halfLen = Math.floor(frame.length / 2)
	const tauMin = Math.max(2, Math.floor(sampleRate / maxHz))
	const tauMax = Math.min(halfLen - 1, Math.ceil(sampleRate / minHz))
	if (tauMax <= tauMin + 2) {
		return { f0Hz: null, periodicity: 0 }
	}

	let energy = 0
	for (let i = 0; i < frame.length; i++) {
		const v = frame[i] ?? 0
		energy += v * v
	}
	if (energy / frame.length <= 1e-8) {
		return { f0Hz: null, periodicity: 0 }
	}

	const diff = new Float64Array(tauMax + 1)
	for (let tau = 1; tau <= tauMax; tau++) {
		let sum = 0
		for (let i = 0; i < halfLen; i++) {
			const d = (frame[i] ?? 0) - (frame[i + tau] ?? 0)
			sum += d * d
		}
		diff[tau] = sum
	}

	const cmndf = new Float64Array(tauMax + 1)
	cmndf[0] = 1
	let runningSum = 0
	for (let tau = 1; tau <= tauMax; tau++) {
		runningSum += diff[tau] ?? 0
		cmndf[tau] = runningSum > 0 ? ((diff[tau] ?? 0) * tau) / runningSum : 1
	}

	let bestTau = -1
	for (let tau = tauMin; tau <= tauMax; tau++) {
		if ((cmndf[tau] ?? 1) < 0.2) {
			while (tau + 1 <= tauMax && (cmndf[tau + 1] ?? 1) < (cmndf[tau] ?? 1)) {
				tau++
			}
			bestTau = tau
			break
		}
	}

	if (bestTau < 0) {
		let minVal = Number.POSITIVE_INFINITY
		for (let tau = tauMin; tau <= tauMax; tau++) {
			const val = cmndf[tau] ?? 1
			if (val < minVal) {
				minVal = val
				bestTau = tau
			}
		}
	}

	const minCmndf = cmndf[bestTau] ?? 1
	const periodicity = Math.max(0, Math.min(1, 1 - minCmndf))
	if (bestTau < 0 || minCmndf >= 0.25) {
		return { f0Hz: null, periodicity }
	}

	let refinedTau = bestTau
	if (bestTau > tauMin && bestTau < tauMax) {
		const s0 = cmndf[bestTau - 1] ?? minCmndf
		const s1 = minCmndf
		const s2 = cmndf[bestTau + 1] ?? minCmndf
		const denom = 2 * (2 * s1 - s2 - s0)
		if (Math.abs(denom) > 1e-12) {
			refinedTau = bestTau + (s2 - s0) / denom
		}
	}

	const f0Hz = refinedTau > 0 ? sampleRate / refinedTau : null
	return { f0Hz, periodicity }
}

export function computeHfNoiseRatio(
	frame: Float32Array,
	sampleRate: number,
	cutoffHz = 4000,
): number {
	if (sampleRate / 2 <= cutoffHz) return 0
	const { power, fftSize } = computePowerSpectrum(frame, true)
	const cutoffBin = Math.ceil((cutoffHz * fftSize) / sampleRate)
	let total = 0
	let hf = 0
	for (let k = 1; k < power.length; k++) {
		const p = power[k] ?? 0
		total += p
		if (k >= cutoffBin) hf += p
	}
	return total > 1e-12 ? hf / total : 0
}

export function computeSpectralCentroidHz(frame: Float32Array, sampleRate: number): number {
	const { power, fftSize } = computePowerSpectrum(frame, true)
	let weighted = 0
	let total = 0
	for (let k = 1; k < power.length; k++) {
		const p = power[k] ?? 0
		const hz = (k * sampleRate) / fftSize
		weighted += hz * p
		total += p
	}
	return total > 1e-12 ? weighted / total : 0
}
