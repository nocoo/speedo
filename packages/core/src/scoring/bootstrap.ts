import {
	type BootstrapCompareResult,
	type ManifestSample,
	resolvePrimarySampleMer,
	type SampleScoreRecord,
} from '@speedo/shared'

export function compareRunsClusteredBootstrap(options: {
	baselineRunId: string
	candidateRunId: string
	baselineScores: readonly SampleScoreRecord[]
	candidateScores: readonly SampleScoreRecord[]
	samplesById: ReadonlyMap<string, ManifestSample>
	sliceKey?: string
	metric?: 'norm' | 'fmt'
	iterations?: number
}): BootstrapCompareResult {
	const sliceKey = options.sliceKey ?? 'ALL'
	const metric = options.metric ?? 'norm'
	const iterations = options.iterations ?? 2000

	const baseById = new Map(options.baselineScores.map((s) => [s.sampleId, s]))
	const candById = new Map(options.candidateScores.map((s) => [s.sampleId, s]))

	interface ClusterTotals {
		errA: number
		errB: number
		refN: number
	}
	const clusters = new Map<string, ClusterTotals>()
	let pairedSamples = 0
	let sumErrA = 0
	let sumErrB = 0
	let sumN = 0

	const paired: Array<{
		sampleId: string
		sample: ManifestSample
		base: SampleScoreRecord
		cand: SampleScoreRecord
		baseN: number
		candN: number
		bothHaveSem: boolean
	}> = []

	for (const [sampleId, base] of baseById) {
		const cand = candById.get(sampleId)
		const sample = options.samplesById.get(sampleId)
		if (!cand || !sample || sample.groundTruth.isNonSpeechFixture) continue
		const baseN = metric === 'fmt' ? base.fmtN : base.normN
		const candN = metric === 'fmt' ? cand.fmtN : cand.normN
		if (baseN === null || baseN <= 0 || candN === null || candN <= 0) continue
		if (base.callStatus === 'timeout' || base.callStatus === 'error') continue
		if (cand.callStatus === 'timeout' || cand.callStatus === 'error') continue
		const bothHaveSem =
			base.extMetrics?.semErrorRate !== undefined &&
			base.extMetrics?.semErrorRate !== null &&
			cand.extMetrics?.semErrorRate !== undefined &&
			cand.extMetrics?.semErrorRate !== null
		paired.push({ sampleId, sample, base, cand, baseN, candN, bothHaveSem })
	}

	// Only blend semantic MER when both arms are fully semantically judged; never mix semantic vs rule MER.
	const useSemantic =
		metric !== 'fmt' && paired.length > 0 && paired.every((entry) => entry.bothHaveSem)

	for (const { sampleId, sample, base, cand, baseN, candN } of paired) {
		const errA =
			metric === 'fmt'
				? (base.fmtS ?? 0) + (base.fmtD ?? 0) + (base.fmtI ?? 0)
				: useSemantic
					? (resolvePrimarySampleMer(base) ?? 0) * baseN
					: (base.normS ?? 0) + (base.normD ?? 0) + (base.normI ?? 0)
		const errB =
			metric === 'fmt'
				? (cand.fmtS ?? 0) + (cand.fmtD ?? 0) + (cand.fmtI ?? 0)
				: useSemantic
					? (resolvePrimarySampleMer(cand) ?? 0) * candN
					: (cand.normS ?? 0) + (cand.normD ?? 0) + (cand.normI ?? 0)
		const n = baseN

		const spk = sample.tags.speakerId || sampleId
		const cur = clusters.get(spk) ?? { errA: 0, errB: 0, refN: 0 }
		cur.errA += errA
		cur.errB += errB
		cur.refN += n
		clusters.set(spk, cur)

		sumErrA += errA
		sumErrB += errB
		sumN += n
		pairedSamples++
	}

	if (clusters.size === 0 || sumN === 0) {
		throw new Error(
			`No paired valid speech samples available for bootstrap comparison (${sliceKey})`,
		)
	}

	const baselineMer = sumErrA / sumN
	const candidateMer = sumErrB / sumN
	const deltaMer = candidateMer - baselineMer

	const clusterArr = [...clusters.values()]
	const g = clusterArr.length
	const rng = createSeededPrng(
		`${options.baselineRunId}:${options.candidateRunId}:${sliceKey}:${metric}`,
	)
	const deltas = new Float64Array(iterations)

	for (let b = 0; b < iterations; b++) {
		let bErrA = 0
		let bErrB = 0
		let bN = 0
		for (let t = 0; t < g; t++) {
			const pick = clusterArr[rng(g)]
			if (!pick) continue
			bErrA += pick.errA
			bErrB += pick.errB
			bN += pick.refN
		}
		deltas[b] = bN > 0 ? (bErrB - bErrA) / bN : 0
	}

	deltas.sort()
	const lowIdx = Math.floor(0.025 * (iterations - 1))
	const highIdx = Math.ceil(0.975 * (iterations - 1))
	const ci95Low = deltas[lowIdx] ?? deltaMer
	const ci95High = deltas[highIdx] ?? deltaMer

	let nonImproveCount = 0
	let nonDegradeCount = 0
	for (let b = 0; b < iterations; b++) {
		const d = deltas[b] ?? 0
		if (d >= 0) nonImproveCount++
		if (d <= 0) nonDegradeCount++
	}

	let verdict: BootstrapCompareResult['verdict'] = 'inconclusive_noise'
	let pValueOneSided = Math.min(nonImproveCount, nonDegradeCount) / iterations
	if (ci95High < 0) {
		verdict = 'statistically_better'
		pValueOneSided = nonImproveCount / iterations
	} else if (ci95Low > 0) {
		verdict = 'statistically_worse'
		pValueOneSided = nonDegradeCount / iterations
	}

	return {
		baselineRunId: options.baselineRunId,
		candidateRunId: options.candidateRunId,
		sliceKey,
		clusterCount: g,
		sampleCount: pairedSamples,
		baselineMer,
		candidateMer,
		deltaMer,
		ci95Low,
		ci95High,
		pValueOneSided,
		verdict,
	}
}

function createSeededPrng(seedText: string): (bound: number) => number {
	let h = 2166136261 >>> 0
	for (let i = 0; i < seedText.length; i++) {
		h ^= seedText.charCodeAt(i)
		h = Math.imul(h, 16777619) >>> 0
	}
	let state = h || 0x9e3779b9
	return (bound: number) => {
		state ^= state << 13
		state ^= state >>> 17
		state ^= state << 5
		return (state >>> 0) % bound
	}
}
