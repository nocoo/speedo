import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
	BatchTraceFile,
	EvalMode,
	ManifestSample,
	ProviderCapabilities,
	ReportedWordTiming,
	SampleExtMetrics,
	SampleScoreRecord,
	SliceAggregateRecord,
	SliceExtMetrics,
	SpeakerTurnSegment,
	StreamTraceRecord,
} from '@speedo/shared'
import { alignMerUnits, checkTail3ExactMatch, countEntityHits, detect5GramLooping } from './mer.ts'
import {
	NORMALIZER_VERSION,
	normalizeFormatted,
	normalizeSpoken,
	tokenizeMerUnits,
} from './normalizer.ts'
import {
	computeBiasingWer,
	computeItnFspr,
	computeLongformMerDegradation,
	computeMeetingCpWer,
	computePunctuationF1,
	computeWordTimestampAccuracy,
} from './specialist-metrics.ts'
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
	hotwords?: readonly string[]
}): ScoredRunOutput {
	const sampleScores: SampleScoreRecord[] = []
	const samplesById = new Map(options.samples.map((s) => [s.sampleId, s]))

	for (const sample of options.samples) {
		if (options.mode === 'batch') {
			sampleScores.push(
				scoreSingleBatchSample(options.runId, options.traceDir, sample, options.hotwords),
			)
		} else {
			sampleScores.push(
				scoreSingleStreamSample(
					options.runId,
					options.traceDir,
					sample,
					options.capabilities.supportsPartials,
					options.hotwords,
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
	hotwords?: readonly string[],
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
		reportedWords: trace.output?.words,
		speakerTurns: trace.output?.speakerTurns,
		hotwords,
	})
}

function scoreSingleStreamSample(
	runId: string,
	traceDir: string,
	sample: ManifestSample,
	supportsPartials: boolean,
	hotwords?: readonly string[],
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
		hotwords,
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
	reportedWords?: readonly ReportedWordTiming[]
	speakerTurns?: readonly SpeakerTurnSegment[]
	hotwords?: readonly string[]
}): SampleScoreRecord {
	const {
		runId,
		sample,
		rawText,
		wallElapsedMs,
		engineDecodeMs,
		streamMetrics,
		reportedWords,
		speakerTurns,
		hotwords,
	} = params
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

	const biasList = [...sample.groundTruth.entities, ...(hotwords ?? [])]
	const bias = computeBiasingWer(normAlign.steps, biasList, lang)
	const punct = computePunctuationF1(refFmt, hypFormatted)
	const itn = computeItnFspr(refFmt, hypFormatted)
	const tsAcc =
		reportedWords && reportedWords.length > 0 && sample.wordAlignments.length > 0
			? computeWordTimestampAccuracy(sample.wordAlignments, reportedWords, lang)
			: null
	const meeting =
		sample.groundTruth.speakerTurns &&
		sample.groundTruth.speakerTurns.length > 0 &&
		speakerTurns &&
		speakerTurns.length > 0
			? computeMeetingCpWer(sample.groundTruth.speakerTurns, speakerTurns, lang)
			: null

	const extMetrics: SampleExtMetrics = {
		...(bias.bTotal > 0 ? { bWer: bias.bWer, biasedErr: bias.bErrors, biasedN: bias.bTotal } : {}),
		...(bias.uTotal > 0 && bias.bTotal > 0
			? { uWer: bias.uWer, unbiasedErr: bias.uErrors, unbiasedN: bias.uTotal }
			: {}),
		...(punct.punctF1 !== null
			? { punctF1: punct.punctF1, punctTp: punct.tp, punctFp: punct.fp, punctFn: punct.fn }
			: {}),
		...(itn.total > 0
			? { itnFspr: itn.itnFspr, itnForbidPreserved: itn.hits, itnForbidTotal: itn.total }
			: {}),
		...(tsAcc && tsAcc.wbeCount > 0
			? {
					wbeMaeMs: tsAcc.wbeMaeMs,
					wbeAbsErrSumMs: tsAcc.wbeSumMs,
					wbeMatchedCount: tsAcc.wbeCount,
					wtsRefCount: tsAcc.wtsRefCount,
					wtsHypCount: tsAcc.wtsHypCount,
					wtsTp20ms: tsAcc.wtsTp20ms,
					wtsTp50ms: tsAcc.wtsTp50ms,
					wtsTp100ms: tsAcc.wtsTp100ms,
				}
			: {}),
		...(speakerTurns && speakerTurns.length > 0 ? { speakerTurns: [...speakerTurns] } : {}),
		...(meeting && meeting.cpWer !== null ? { cpWer: meeting.cpWer, tcpWer: meeting.tcpWer } : {}),
	}
	const hasExtMetrics = Object.keys(extMetrics).length > 0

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
		...(hasExtMetrics ? { extMetrics } : {}),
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

	let bErrorsSum = 0
	let bTotalSum = 0
	let uErrorsSum = 0
	let uTotalSum = 0
	let punctTpSum = 0
	let punctFpSum = 0
	let punctFnSum = 0
	let itnHitsSum = 0
	let itnTotalSum = 0
	let wbeSumMs = 0
	let wbeCountSum = 0
	let wtsRefSum = 0
	let wtsHypSum = 0
	let wtsTp20Sum = 0
	let wtsTp50Sum = 0
	let wtsTp100Sum = 0
	const cpWerVals: number[] = []
	const tcpWerVals: number[] = []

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

		const ext = s.extMetrics
		if (ext) {
			if (ext.biasedN && ext.biasedN > 0) {
				bTotalSum += ext.biasedN
				bErrorsSum += ext.biasedErr ?? 0
			}
			if (ext.unbiasedN && ext.unbiasedN > 0) {
				uTotalSum += ext.unbiasedN
				uErrorsSum += ext.unbiasedErr ?? 0
			}
			if (ext.punctTp !== undefined && ext.punctTp !== null) {
				punctTpSum += ext.punctTp
				punctFpSum += ext.punctFp ?? 0
				punctFnSum += ext.punctFn ?? 0
			}
			if (ext.itnForbidTotal && ext.itnForbidTotal > 0) {
				itnTotalSum += ext.itnForbidTotal
				itnHitsSum += ext.itnForbidPreserved ?? 0
			}
			if (ext.wbeMatchedCount && ext.wbeMatchedCount > 0) {
				wbeCountSum += ext.wbeMatchedCount
				wbeSumMs += ext.wbeAbsErrSumMs ?? 0
				wtsRefSum += ext.wtsRefCount ?? 0
				wtsHypSum += ext.wtsHypCount ?? 0
				wtsTp20Sum += ext.wtsTp20ms ?? 0
				wtsTp50Sum += ext.wtsTp50ms ?? 0
				wtsTp100Sum += ext.wtsTp100ms ?? 0
			}
			if (ext.cpWer !== undefined && ext.cpWer !== null) cpWerVals.push(ext.cpWer)
			if (ext.tcpWer !== undefined && ext.tcpWer !== null) tcpWerVals.push(ext.tcpWer)
		}
	}

	const normMer = sumNormN > 0 ? (sumNormS + sumNormD + sumNormI) / sumNormN : null
	const fmtMer = sumFmtN > 0 ? sumFmtErr / sumFmtN : null

	const punctDenom = 2 * punctTpSum + punctFpSum + punctFnSum
	const wtsDenom = wtsRefSum + wtsHypSum
	const longformDeg = computeLongformMerDegradation(scores, samplesById)
	const sliceExtMetrics: SliceExtMetrics = {
		...(bTotalSum > 0 ? { bWer: bErrorsSum / bTotalSum } : {}),
		...(uTotalSum > 0 ? { uWer: uErrorsSum / uTotalSum } : {}),
		...(punctDenom > 0 ? { punctF1: (2 * punctTpSum) / punctDenom } : {}),
		...(itnTotalSum > 0 ? { itnFspr: itnHitsSum / itnTotalSum } : {}),
		...(wbeCountSum > 0 ? { wbeMaeMs: Number((wbeSumMs / wbeCountSum).toFixed(2)) } : {}),
		...(wtsDenom > 0
			? {
					wtsF1_20ms: (2 * wtsTp20Sum) / wtsDenom,
					wtsF1_50ms: (2 * wtsTp50Sum) / wtsDenom,
					wtsF1_100ms: (2 * wtsTp100Sum) / wtsDenom,
				}
			: {}),
		...(longformDeg !== null ? { longformMerDegradation: longformDeg } : {}),
		...(cpWerVals.length > 0 ? { cpWer: mean(cpWerVals) } : {}),
		...(tcpWerVals.length > 0 ? { tcpWer: mean(tcpWerVals) } : {}),
	}
	const hasSliceExt = Object.keys(sliceExtMetrics).length > 0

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
		...(hasSliceExt ? { extMetrics: sliceExtMetrics } : {}),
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
