import {
	type BootstrapCompareResult,
	type ComparabilityCheck,
	type CompareRunsResponse,
	type EvalRunRecord,
	type ManifestSample,
	type ProviderCapabilities,
	resolvePrimarySampleMer,
	type SampleDiffOutcome,
	type SampleScoreRecord,
} from '@speedo/shared'

import { compareRunsClusteredBootstrap } from './bootstrap.ts'

export function evaluateComparabilityGuard(params: {
	baseline: EvalRunRecord
	candidate: EvalRunRecord
	baselineCapabilities?: ProviderCapabilities
	candidateCapabilities?: ProviderCapabilities
}): ComparabilityCheck {
	const hardBlocks: string[] = []
	const disclosures: string[] = []
	const { baseline, candidate } = params

	if (baseline.datasetId !== candidate.datasetId) {
		hardBlocks.push(`Dataset mismatch: ${baseline.datasetId} vs ${candidate.datasetId}`)
	}
	if (baseline.selectedSamplesSha256 !== candidate.selectedSamplesSha256) {
		hardBlocks.push(
			`Selected sample set hash mismatch (${baseline.selectedSamplesSha256.slice(0, 8)} vs ${candidate.selectedSamplesSha256.slice(0, 8)})`,
		)
	}
	if (baseline.normalizerVersion !== candidate.normalizerVersion) {
		hardBlocks.push(
			`Normalizer version mismatch (${baseline.normalizerVersion} vs ${candidate.normalizerVersion}); run Zero-Cost Rescore first`,
		)
	}

	if (baseline.mode !== candidate.mode) {
		disclosures.push(`Cross-track comparison: ${baseline.mode} vs ${candidate.mode}`)
	}

	const baseHot = [...(baseline.invokeConfig.hotwords ?? [])].sort().join(',')
	const candHot = [...(candidate.invokeConfig.hotwords ?? [])].sort().join(',')
	if (baseHot !== candHot) {
		disclosures.push('Contextual biasing hotwords differ between baseline and candidate')
	}

	if ((baseline.invokeConfig.enableItn ?? true) !== (candidate.invokeConfig.enableItn ?? true)) {
		disclosures.push('ITN configuration differs between baseline and candidate')
	}

	if (baseline.invokeConfig.transcribeStyle !== candidate.invokeConfig.transcribeStyle) {
		disclosures.push(
			`Transcribe style differs between baseline (${baseline.invokeConfig.transcribeStyle ?? 'default'}) and candidate (${candidate.invokeConfig.transcribeStyle ?? 'default'})`,
		)
	}

	if (
		params.baselineCapabilities &&
		params.candidateCapabilities &&
		params.baselineCapabilities.outputsFormattedText !==
			params.candidateCapabilities.outputsFormattedText
	) {
		disclosures.push('Formatted text capability differs between baseline and candidate')
	}

	return {
		comparable: hardBlocks.length === 0,
		hardBlocks,
		disclosures,
	}
}

export function buildCompareRunsResponse(params: {
	baseline: EvalRunRecord
	candidate: EvalRunRecord
	baselineScores: readonly SampleScoreRecord[]
	candidateScores: readonly SampleScoreRecord[]
	samples: readonly ManifestSample[]
	metric: 'norm' | 'fmt'
	baselineCapabilities?: ProviderCapabilities
	candidateCapabilities?: ProviderCapabilities
}): CompareRunsResponse {
	const guard = evaluateComparabilityGuard(params)
	if (!guard.comparable) {
		return {
			guard,
			metric: params.metric,
			overall: null,
			bySlice: [],
			sampleOutcomes: [],
			summary: { wins: 0, ties: 0, losses: 0 },
		}
	}

	const samplesById = new Map(params.samples.map((s) => [s.sampleId, s]))
	const safeBootstrap = (
		sliceKey: string,
		baseSlice: readonly SampleScoreRecord[],
		candSlice: readonly SampleScoreRecord[],
	): BootstrapCompareResult | null => {
		try {
			return compareRunsClusteredBootstrap({
				baselineRunId: params.baseline.runId,
				candidateRunId: params.candidate.runId,
				baselineScores: baseSlice,
				candidateScores: candSlice,
				samplesById,
				sliceKey,
				metric: params.metric,
				iterations: 2000,
			})
		} catch {
			return null
		}
	}

	const overall = safeBootstrap('ALL', params.baselineScores, params.candidateScores)

	const sliceNames = [...new Set(params.samples.map((s) => s.tags.slice))].sort()
	const bySlice: BootstrapCompareResult[] = []
	for (const sliceName of sliceNames) {
		const sliceIds = new Set(
			params.samples.filter((s) => s.tags.slice === sliceName).map((s) => s.sampleId),
		)
		const baseSub = params.baselineScores.filter((s) => sliceIds.has(s.sampleId))
		const candSub = params.candidateScores.filter((s) => sliceIds.has(s.sampleId))
		const res = safeBootstrap(`slice:${sliceName}`, baseSub, candSub)
		if (res) bySlice.push(res)
	}

	const baseById = new Map(params.baselineScores.map((s) => [s.sampleId, s]))
	const candById = new Map(params.candidateScores.map((s) => [s.sampleId, s]))
	const sampleOutcomes: SampleDiffOutcome[] = []
	let wins = 0
	let ties = 0
	let losses = 0

	for (const sample of params.samples) {
		if (sample.groundTruth.isNonSpeechFixture) continue
		const base = baseById.get(sample.sampleId)
		const cand = candById.get(sample.sampleId)
		if (!base || !cand) continue
		const baseErr =
			(params.metric === 'fmt' ? base.fmtErrorRate : resolvePrimarySampleMer(base)) ?? 0
		const candErr =
			(params.metric === 'fmt' ? cand.fmtErrorRate : resolvePrimarySampleMer(cand)) ?? 0
		const deltaErr = candErr - baseErr
		let verdict: SampleDiffOutcome['verdict'] = 'tie'
		if (deltaErr < -1e-6) {
			verdict = 'win'
			wins++
		} else if (deltaErr > 1e-6) {
			verdict = 'loss'
			losses++
		} else {
			ties++
		}
		sampleOutcomes.push({
			sampleId: sample.sampleId,
			slice: sample.tags.slice,
			language: sample.groundTruth.language,
			baselineErr: baseErr,
			candidateErr: candErr,
			deltaErr,
			verdict,
		})
	}

	sampleOutcomes.sort((a, b) => Math.abs(b.deltaErr) - Math.abs(a.deltaErr))

	return {
		guard,
		metric: params.metric,
		overall,
		bySlice,
		sampleOutcomes,
		summary: { wins, ties, losses },
	}
}
