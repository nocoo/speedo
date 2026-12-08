import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
	BatchTraceFile,
	EvalMode,
	ManifestSample,
	ProviderCapabilities,
	SampleScoreRecord,
	SliceAggregateRecord,
	StreamTraceRecord,
} from '@speedo/shared'
import { alignMerUnits, checkTail3ExactMatch, countEntityHits, detect5GramLooping } from './mer.ts'
import {
	NORMALIZER_VERSION,
	normalizeFormatted,
	normalizeSpoken,
	tokenizeMerUnits,
} from './normalizer.ts'
import { analyzeStreamTrace, quantile } from './stream-analyzer.ts'

export interface ScoredRunOutput {
	normalizerVersion: string
	sampleScores: SampleScoreRecord[]
	sliceAggregates: SliceAggregateRecord[]
}

export function scoreRunFromTraces(options: {
	runId: string
	mode: EvalMode
	traceDir: string
	samples: readonly ManifestSample[]
	capabilities: ProviderCapabilities
	batchWallMs: number | null
}): ScoredRunOutput {
	const sampleScores: SampleScoreRecord[] = []
	const samplesById = new Map(options.samples.map((s) => [s.sampleId, s]))

	for (const sample of options.samples) {
		if (options.mode === 'batch') {
			sampleScores.push(scoreSingleBatchSample(options.runId, options.traceDir, sample))
		} else {
			sampleScores.push(
				scoreSingleStreamSample(
					options.runId,
					options.traceDir,
					sample,
					options.capabilities.supportsPartials,
				),
			)
		}
	}

	const sliceGroups = new Map<string, SampleScoreRecord[]>()
	const pushGroup = (key: string, score: SampleScoreRecord) => {
		const list = sliceGroups.get(key)
		if (list) list.push(score)
		else sliceGroups.set(key, [score])
	}

	for (const score of sampleScores) {
		const meta = samplesById.get(score.sampleId)
		if (!meta) continue
		pushGroup('ALL', score)
		pushGroup(`tier:${meta.tier}`, score)
		pushGroup(`slice:${meta.tags.slice}`, score)
		pushGroup(`subslice:${meta.tags.subslice}`, score)
		pushGroup(`lang:${meta.groundTruth.language}`, score)
	}

	const sliceAggregates: SliceAggregateRecord[] = []
	for (const [sliceKey, groupScores] of sliceGroups) {
		sliceAggregates.push(
			aggregateSlice(
				options.runId,
				sliceKey,
				groupScores,
				samplesById,
				sliceKey === 'ALL' ? options.batchWallMs : null,
			),
		)
	}

	sliceAggregates.sort((a, b) => {
		if (a.sliceKey === 'ALL') return -1
		if (b.sliceKey === 'ALL') return 1
		return a.sliceKey.localeCompare(b.sliceKey)
	})

	return {
		normalizerVersion: NORMALIZER_VERSION,
		sampleScores,
		sliceAggregates,
	}
}

function scoreSingleBatchSample(
	runId: string,
	traceDir: string,
	sample: ManifestSample,
): SampleScoreRecord {
	const tracePath = join(traceDir, `${sample.sampleId}.batch.json`)
	if (!existsSync(tracePath)) {
		return buildFailedScore(runId, sample.sampleId, 'error', 'Missing batch trace file')
	}

	const trace = JSON.parse(readFileSync(tracePath, 'utf8')) as BatchTraceFile
	if (trace.callStatus === 'timeout' || trace.callStatus === 'error') {
		return buildFailedScore(
			runId,
			sample.sampleId,
			trace.callStatus,
			trace.errorMessage ?? 'Invocation failed',
			trace.wallElapsedMs,
		)
	}

	const rawText = trace.output?.text ?? ''
	return computeTextAndGuardrailMetrics({
		runId,
		sample,
		rawText,
		wallElapsedMs: trace.wallElapsedMs,
		engineDecodeMs: trace.output?.engineReportedDecodeMs ?? null,
		streamMetrics: null,
	})
}

function scoreSingleStreamSample(
	runId: string,
	traceDir: string,
	sample: ManifestSample,
	supportsPartials: boolean,
): SampleScoreRecord {
	const tracePath = join(traceDir, `${sample.sampleId}.stream.jsonl`)
	if (!existsSync(tracePath)) {
		return buildFailedScore(runId, sample.sampleId, 'error', 'Missing stream trace file')
	}

	const records = readFileSync(tracePath, 'utf8')
		.split('\n')
		.map((ln) => ln.trim())
		.filter(Boolean)
		.map((ln) => JSON.parse(ln) as StreamTraceRecord)

	const closeRec = [...records]
		.reverse()
		.find(
			(r): r is Extract<StreamTraceRecord, { kind: 'session_close' }> => r.kind === 'session_close',
		)

	if (closeRec && (closeRec.callStatus === 'timeout' || closeRec.callStatus === 'error')) {
		return buildFailedScore(
			runId,
			sample.sampleId,
			closeRec.callStatus,
			closeRec.errorMessage ?? 'Stream session failed',
		)
	}

	const streamMetrics = analyzeStreamTrace(sample, records, supportsPartials)
	return computeTextAndGuardrailMetrics({
		runId,
		sample,
		rawText: streamMetrics.finalText,
		wallElapsedMs: null,
		engineDecodeMs: null,
		streamMetrics,
	})
}

export function scoreSingleStreamOrBatchSample(params: {
	runId: string
	mode: EvalMode
	traceDir: string
	sample: ManifestSample
	supportsPartials: boolean
}): SampleScoreRecord {
	if (params.mode === 'batch') {
		return scoreSingleBatchSample(params.runId, params.traceDir, params.sample)
	}
	return scoreSingleStreamSample(
		params.runId,
		params.traceDir,
		params.sample,
		params.supportsPartials,
	)
}

export function scoreAdhocSampleText(params: {
	runId: string
	sample: ManifestSample
	rawText: string
	wallElapsedMs: number | null
	engineDecodeMs?: number | null
	streamRecords?: StreamTraceRecord[]
	supportsPartials?: boolean
}): SampleScoreRecord {
	const streamMetrics = params.streamRecords
		? analyzeStreamTrace(params.sample, params.streamRecords, params.supportsPartials ?? true)
		: null
	return computeTextAndGuardrailMetrics({
		runId: params.runId,
		sample: params.sample,
		rawText: streamMetrics ? streamMetrics.finalText : params.rawText,
		wallElapsedMs: params.wallElapsedMs,
		engineDecodeMs: params.engineDecodeMs ?? null,
		streamMetrics,
	})
}

function computeTextAndGuardrailMetrics(params: {
	runId: string
	sample: ManifestSample
	rawText: string
	wallElapsedMs: number | null
	engineDecodeMs: number | null
	streamMetrics: ReturnType<typeof analyzeStreamTrace> | null
}): SampleScoreRecord {
	const { runId, sample, rawText, wallElapsedMs, engineDecodeMs, streamMetrics } = params
	const lang = sample.groundTruth.language
	const hypFormatted = normalizeFormatted(rawText)
	const hypNormalized = normalizeSpoken(rawText, lang)
	const hypNormUnits = tokenizeMerUnits(hypNormalized, false)
	const hypFmtUnits = tokenizeMerUnits(hypFormatted, true)

	const hasLooping = detect5GramLooping(hypNormUnits) ? 1 : 0

	if (sample.groundTruth.isNonSpeechFixture) {
		const falseEmission = hypNormUnits.length > 0 ? 1 : 0
		return {
			runId,
			sampleId: sample.sampleId,
			callStatus: 'ok',
			errorMessage: null,
			hypRaw: hypFormatted,
			hypNormalized,
			normAlignment: [],
			fmtAlignment: [],
			normS: null,
			normD: null,
			normI: null,
			normN: 0,
			normErrorRate: null,
			fmtS: null,
			fmtD: null,
			fmtI: null,
			fmtN: 0,
			fmtErrorRate: null,
			entityTotal: 0,
			entityHits: 0,
			tail3ExactMatch: null,
			falseEmission,
			hasLooping,
			wallElapsedMs,
			engineDecodeMs,
			ttftMs: null,
			wfcMedianMs: null,
			stableLatencyMedianMs: null,
			endpointLatencyMs: null,
			prematureCutoff: 0,
			neFormatted: streamMetrics?.neFormatted ?? null,
			neNormalized: streamMetrics?.neNormalized ?? null,
			wordTimings: [],
		}
	}

	const refNorm = normalizeSpoken(sample.groundTruth.refSpoken, lang)
	const refFmt = normalizeFormatted(sample.groundTruth.refFormatted)
	const refNormUnits = tokenizeMerUnits(refNorm, false)
	const refFmtUnits = tokenizeMerUnits(refFmt, true)

	const timingsForNorm =
		sample.wordAlignments.length === refNormUnits.length ? sample.wordAlignments : undefined
	const normAlign = alignMerUnits(refNormUnits, hypNormUnits, timingsForNorm)
	const fmtAlign = alignMerUnits(refFmtUnits, hypFmtUnits)
	const entities = countEntityHits(hypFormatted, sample.groundTruth.entities)
	const tail3 = checkTail3ExactMatch(normAlign.steps, refNormUnits.length)
	const callStatus = hypNormUnits.length === 0 && hypFmtUnits.length === 0 ? 'empty' : 'ok'

	return {
		runId,
		sampleId: sample.sampleId,
		callStatus,
		errorMessage: null,
		hypRaw: hypFormatted,
		hypNormalized,
		normAlignment: normAlign.steps,
		fmtAlignment: fmtAlign.steps,
		normS: normAlign.s,
		normD: normAlign.d,
		normI: normAlign.i,
		normN: normAlign.n,
		normErrorRate: normAlign.errorRate,
		fmtS: fmtAlign.s,
		fmtD: fmtAlign.d,
		fmtI: fmtAlign.i,
		fmtN: fmtAlign.n,
		fmtErrorRate: fmtAlign.errorRate,
		entityTotal: entities.total,
		entityHits: entities.hits,
		tail3ExactMatch: tail3,
		falseEmission: 0,
		hasLooping,
		wallElapsedMs,
		engineDecodeMs,
		ttftMs: streamMetrics?.ttftMs ?? null,
		wfcMedianMs: streamMetrics?.wfcMedianMs ?? null,
		stableLatencyMedianMs: streamMetrics?.stableLatencyMedianMs ?? null,
		endpointLatencyMs: streamMetrics?.endpointLatencyMs ?? null,
		prematureCutoff: streamMetrics?.prematureCutoff ?? 0,
		neFormatted: streamMetrics?.neFormatted ?? null,
		neNormalized: streamMetrics?.neNormalized ?? null,
		wordTimings: streamMetrics?.wordTimings ?? [],
	}
}

function aggregateSlice(
	runId: string,
	sliceKey: string,
	scores: readonly SampleScoreRecord[],
	samplesById: ReadonlyMap<string, ManifestSample>,
	batchWallMs: number | null,
): SliceAggregateRecord {
	const total = scores.length
	let speechCount = 0
	let nonSpeechValid = 0
	let falseEmissions = 0
	let failCount = 0
	let emptySpeechCount = 0
	let loopingCount = 0
	let validCallCount = 0

	let sumNormS = 0
	let sumNormD = 0
	let sumNormI = 0
	let sumNormN = 0

	let sumFmtErr = 0
	let sumFmtN = 0

	let sumEntTotal = 0
	let sumEntHits = 0
	let tail3Total = 0
	let tail3Hits = 0

	let okAudioDurSumMs = 0
	let engineAudioDurSumMs = 0
	let engineDecodeSumMs = 0
	const sampleRtfxValues: number[] = []

	const ttftValues: number[] = []
	const wfcPoolValues: number[] = []
	const stablePoolValues: number[] = []
	const endpointValues: number[] = []
	let streamSpeechCount = 0
	let prematureCount = 0
	const neFmtValues: number[] = []
	const neNormValues: number[] = []

	for (const s of scores) {
		const meta = samplesById.get(s.sampleId)
		const isNonSpeech = meta?.groundTruth.isNonSpeechFixture ?? false
		if (!isNonSpeech) speechCount++

		if (s.callStatus === 'timeout' || s.callStatus === 'error') {
			failCount++
			continue
		}

		validCallCount++
		if (s.hasLooping > 0) loopingCount++

		if (isNonSpeech) {
			nonSpeechValid++
			if (s.falseEmission > 0) falseEmissions++
			continue
		}

		if (s.callStatus === 'empty') {
			emptySpeechCount++
		}

		if (s.normN !== null && s.normN > 0) {
			sumNormS += s.normS ?? 0
			sumNormD += s.normD ?? 0
			sumNormI += s.normI ?? 0
			sumNormN += s.normN
		}
		if (s.fmtN !== null && s.fmtN > 0) {
			sumFmtErr += (s.fmtS ?? 0) + (s.fmtD ?? 0) + (s.fmtI ?? 0)
			sumFmtN += s.fmtN
		}

		sumEntTotal += s.entityTotal
		sumEntHits += s.entityHits
		if (s.tail3ExactMatch !== null) {
			tail3Total++
			tail3Hits += s.tail3ExactMatch
		}

		if (meta && s.wallElapsedMs !== null && s.wallElapsedMs > 0) {
			okAudioDurSumMs += meta.audio.durationMs
			sampleRtfxValues.push(meta.audio.durationMs / s.wallElapsedMs)
		}
		if (meta && s.engineDecodeMs !== null && s.engineDecodeMs > 0) {
			engineAudioDurSumMs += meta.audio.durationMs
			engineDecodeSumMs += s.engineDecodeMs
		}

		if (s.callStatus === 'ok') {
			if (s.ttftMs !== null) ttftValues.push(s.ttftMs)
			for (const wt of s.wordTimings) {
				if (wt.wfcMs !== null) wfcPoolValues.push(wt.wfcMs)
				if (wt.stableLatencyMs !== null) stablePoolValues.push(wt.stableLatencyMs)
			}
			if (s.endpointLatencyMs !== null || s.prematureCutoff > 0) {
				streamSpeechCount++
				if (s.prematureCutoff > 0) prematureCount++
				else if (s.endpointLatencyMs !== null) endpointValues.push(s.endpointLatencyMs)
			}
			if (s.neFormatted !== null) neFmtValues.push(s.neFormatted)
			if (s.neNormalized !== null) neNormValues.push(s.neNormalized)
		}
	}

	const normMer = sumNormN > 0 ? (sumNormS + sumNormD + sumNormI) / sumNormN : null
	const fmtMer = sumFmtN > 0 ? sumFmtErr / sumFmtN : null

	return {
		runId,
		sliceKey,
		sampleCount: total,
		speechSampleCount: speechCount,
		failureRate: total > 0 ? failCount / total : 0,
		emptyRate: speechCount > 0 ? emptySpeechCount / speechCount : 0,
		normMer,
		fmtMer,
		subRate: sumNormN > 0 ? sumNormS / sumNormN : null,
		delRate: sumNormN > 0 ? sumNormD / sumNormN : null,
		insRate: sumNormN > 0 ? sumNormI / sumNormN : null,
		entityFnr: sumEntTotal > 0 ? 1 - sumEntHits / sumEntTotal : null,
		tail3ExactMatchRate: tail3Total > 0 ? tail3Hits / tail3Total : null,
		falseEmissionRate: nonSpeechValid > 0 ? falseEmissions / nonSpeechValid : null,
		loopingRate: validCallCount > 0 ? loopingCount / validCallCount : null,
		rtfxThroughput:
			batchWallMs !== null && batchWallMs > 0 && okAudioDurSumMs > 0
				? okAudioDurSumMs / batchWallMs
				: null,
		rtfxSampleP50: quantile(sampleRtfxValues, 0.5),
		rtfxSampleP95: quantile(sampleRtfxValues, 0.95),
		rtfxEngine: engineDecodeSumMs > 0 ? engineAudioDurSumMs / engineDecodeSumMs : null,
		ttftP50Ms: quantile(ttftValues, 0.5),
		ttftP90Ms: quantile(ttftValues, 0.9),
		ttftP95Ms: quantile(ttftValues, 0.95),
		ttftP99Ms: quantile(ttftValues, 0.99),
		wfcP50Ms: quantile(wfcPoolValues, 0.5),
		wfcP90Ms: quantile(wfcPoolValues, 0.9),
		wfcP95Ms: quantile(wfcPoolValues, 0.95),
		stableLatencyP50Ms: quantile(stablePoolValues, 0.5),
		stableLatencyP90Ms: quantile(stablePoolValues, 0.9),
		stableLatencyP95Ms: quantile(stablePoolValues, 0.95),
		stableLatencyP99Ms: quantile(stablePoolValues, 0.99),
		endpointP50Ms: quantile(endpointValues, 0.5),
		endpointP95Ms: quantile(endpointValues, 0.95),
		prematureCutoffRate: streamSpeechCount > 0 ? prematureCount / streamSpeechCount : null,
		neFormattedMean: mean(neFmtValues),
		neNormalizedMean: mean(neNormValues),
	}
}

function buildFailedScore(
	runId: string,
	sampleId: string,
	callStatus: 'timeout' | 'error',
	errorMessage: string,
	wallElapsedMs: number | null = null,
): SampleScoreRecord {
	return {
		runId,
		sampleId,
		callStatus,
		errorMessage,
		hypRaw: null,
		hypNormalized: null,
		normAlignment: [],
		fmtAlignment: [],
		normS: null,
		normD: null,
		normI: null,
		normN: null,
		normErrorRate: null,
		fmtS: null,
		fmtD: null,
		fmtI: null,
		fmtN: null,
		fmtErrorRate: null,
		entityTotal: 0,
		entityHits: 0,
		tail3ExactMatch: null,
		falseEmission: 0,
		hasLooping: 0,
		wallElapsedMs,
		engineDecodeMs: null,
		ttftMs: null,
		wfcMedianMs: null,
		stableLatencyMedianMs: null,
		endpointLatencyMs: null,
		prematureCutoff: 0,
		neFormatted: null,
		neNormalized: null,
		wordTimings: [],
	}
}

function mean(values: readonly number[]): number | null {
	if (values.length === 0) return null
	let sum = 0
	for (const v of values) sum += v
	return sum / values.length
}
