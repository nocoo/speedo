import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
	applyAudioArbitrationToExtMetrics,
	AUDIO_ARBITRATION_PROMPT_VERSION,
	type AudioArbitrationRecord,
	type BatchTraceFile,
	computeSampleSemErrorRate,
	computeUnifiedAccuracyPct,
	computeUnifiedMer,
	DEFAULT_AUDIO_ARBITRATION_MODEL,
	type EvalMode,
	type ManifestSample,
	type ProviderCapabilities,
	type ReportedWordTiming,
	type SampleExtMetrics,
	type SampleScoreRecord,
	type SemanticJudgmentRecord,
	type SliceAggregateRecord,
	type SliceExtMetrics,
	type SpeakerTurnSegment,
	type StreamTraceRecord,
	type WordAlignment,
} from '@speedo/shared'

import { alignMerUnits, checkTail3ExactMatch, countEntityHits, detect5GramLooping } from './mer.ts'
import {
	countTradSimpVariantSubs,
	normalizeFormatted,
	NORMALIZER_VERSION,
	normalizeSpoken,
	tokenizeMerUnits,
} from './normalizer.ts'
import {
	computeAudioArbitrationHash,
	computeSemanticPairHash,
	SEMANTIC_JUDGE_PROMPT_VERSION,
} from './semantic.ts'
import {
	computeBiasingWer,
	computeItnFspr,
	computeLongformMerDegradation,
	computeMeetingCpWer,
	computePunctuationF1,
	computeScriptFoldedErrorRate,
	computeWordTimestampAccuracy,
	containsBoundedTerm,
	evaluateProbeContract,
} from './specialist-metrics.ts'
import { analyzeStreamTrace, quantile } from './stream-analyzer.ts'

export interface ScoredRunOutput {
	normalizerVersion: string
	sampleScores: SampleScoreRecord[]
	sliceAggregates: SliceAggregateRecord[]
}

export function scoreRunFromTraces(options: {
	runId: string
	datasetId?: string
	mode: EvalMode
	traceDir: string
	samples: readonly ManifestSample[]
	capabilities: ProviderCapabilities
	batchWallMs: number | null
	hotwords?: readonly string[]
	semanticJudgments?: ReadonlyMap<string, SemanticJudgmentRecord>
	semanticPromptVersion?: string
	audioArbitrations?: ReadonlyMap<string, AudioArbitrationRecord>
	audioArbModel?: string
	audioArbPromptVersion?: string
}): ScoredRunOutput {
	const sampleScores: SampleScoreRecord[] = []
	const samplesById = new Map(options.samples.map((s) => [s.sampleId, s]))

	for (const sample of options.samples) {
		if (options.mode === 'batch') {
			sampleScores.push(
				scoreSingleBatchSample(
					options.runId,
					options.traceDir,
					sample,
					options.hotwords,
					options.semanticJudgments,
					options.semanticPromptVersion,
					options.datasetId,
					options.audioArbitrations,
					options.audioArbModel,
					options.audioArbPromptVersion,
				),
			)
		} else {
			sampleScores.push(
				scoreSingleStreamSample(
					options.runId,
					options.traceDir,
					sample,
					options.capabilities.supportsPartials,
					options.hotwords,
					options.semanticJudgments,
					options.semanticPromptVersion,
					options.datasetId,
					options.audioArbitrations,
					options.audioArbModel,
					options.audioArbPromptVersion,
				),
			)
		}
	}

	const sliceAggregates = buildSliceAggregatesForRun({
		runId: options.runId,
		sampleScores,
		samplesById,
		batchWallMs: options.batchWallMs,
		semanticPromptVersion: options.semanticPromptVersion,
	})

	return {
		normalizerVersion: NORMALIZER_VERSION,
		sampleScores,
		sliceAggregates,
	}
}

export function buildSliceAggregatesForRun(options: {
	runId: string
	sampleScores: readonly SampleScoreRecord[]
	samplesById: ReadonlyMap<string, ManifestSample>
	batchWallMs: number | null
	semanticPromptVersion?: string
}): SliceAggregateRecord[] {
	const sliceGroups = new Map<string, SampleScoreRecord[]>()
	const pushGroup = (key: string, score: SampleScoreRecord) => {
		const list = sliceGroups.get(key)
		if (list) list.push(score)
		else sliceGroups.set(key, [score])
	}

	for (const score of options.sampleScores) {
		const meta = options.samplesById.get(score.sampleId)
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
				options.samplesById,
				sliceKey === 'ALL' ? options.batchWallMs : null,
				options.semanticPromptVersion,
			),
		)
	}

	sliceAggregates.sort((a, b) => {
		if (a.sliceKey === 'ALL') return -1
		if (b.sliceKey === 'ALL') return 1
		return a.sliceKey.localeCompare(b.sliceKey)
	})

	return sliceAggregates
}

function scoreSingleBatchSample(
	runId: string,
	traceDir: string,
	sample: ManifestSample,
	hotwords?: readonly string[],
	semanticJudgments?: ReadonlyMap<string, SemanticJudgmentRecord>,
	semanticPromptVersion?: string,
	datasetId?: string,
	audioArbitrations?: ReadonlyMap<string, AudioArbitrationRecord>,
	audioArbModel?: string,
	audioArbPromptVersion?: string,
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
	const payloadBody = (
		trace.output?.rawPayload as {
			body?: { combinedPhrases?: Array<{ text?: string }> }
		} | null
	)?.body
	const untouchedRawText = payloadBody?.combinedPhrases?.[0]?.text ?? rawText
	return computeTextAndGuardrailMetrics({
		runId,
		datasetId,
		sample,
		rawText,
		untouchedRawText,
		wallElapsedMs: trace.wallElapsedMs,
		engineDecodeMs: trace.output?.engineReportedDecodeMs ?? null,
		streamMetrics: null,
		reportedWords: trace.output?.words,
		speakerTurns: trace.output?.speakerTurns,
		hotwords,
		semanticJudgments,
		semanticPromptVersion,
		audioArbitrations,
		audioArbModel,
		audioArbPromptVersion,
	})
}

function scoreSingleStreamSample(
	runId: string,
	traceDir: string,
	sample: ManifestSample,
	supportsPartials: boolean,
	hotwords?: readonly string[],
	semanticJudgments?: ReadonlyMap<string, SemanticJudgmentRecord>,
	semanticPromptVersion?: string,
	datasetId?: string,
	audioArbitrations?: ReadonlyMap<string, AudioArbitrationRecord>,
	audioArbModel?: string,
	audioArbPromptVersion?: string,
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
	const lastRecv = [...records]
		.reverse()
		.find((r): r is Extract<StreamTraceRecord, { kind: 'event_recv' }> => r.kind === 'event_recv')
	const untouchedRawText = lastRecv?.cumulativeText ?? streamMetrics.finalText
	return computeTextAndGuardrailMetrics({
		runId,
		datasetId,
		sample,
		rawText: streamMetrics.finalText,
		untouchedRawText,
		wallElapsedMs: null,
		engineDecodeMs: null,
		streamMetrics,
		hotwords,
		semanticJudgments,
		semanticPromptVersion,
		audioArbitrations,
		audioArbModel,
		audioArbPromptVersion,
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

function resolveRefUnitTimings(
	refNormUnits: readonly string[],
	wordAlignments: readonly WordAlignment[],
	language: string,
): Array<WordAlignment | undefined> | undefined {
	if (wordAlignments.length === 0 || refNormUnits.length === 0) return undefined
	if (wordAlignments.length === refNormUnits.length) return [...wordAlignments]

	const alignNormUnits = wordAlignments.map((w) =>
		normalizeSpoken(w.unit, language, { stripFillers: false }).replace(/\s+/g, ''),
	)
	const mapped = alignMerUnits(refNormUnits, alignNormUnits)
	const resolved: Array<WordAlignment | undefined> = new Array(refNormUnits.length)
	let rIdx = 0
	let aIdx = 0
	let matched = 0
	for (const step of mapped.steps) {
		if (step.op === 'eq') {
			resolved[rIdx] = wordAlignments[aIdx]
			matched++
			rIdx++
			aIdx++
		} else if (step.op === 'sub') {
			rIdx++
			aIdx++
		} else if (step.op === 'del') {
			rIdx++
		} else {
			aIdx++
		}
	}
	return matched > 0 ? resolved : undefined
}

function lookupCachedAudioArbitration(params: {
	audioArbitrations?: ReadonlyMap<string, AudioArbitrationRecord>
	datasetId?: string
	sample: ManifestSample
	hypRaw: string
	judgeModel?: string
	promptVersion?: string
}): AudioArbitrationRecord | undefined {
	if (!params.audioArbitrations || params.audioArbitrations.size === 0 || !params.datasetId) {
		return undefined
	}
	const audioSha256 = params.sample.audio.sha256.trim()
	if (!audioSha256) return undefined
	const hash = computeAudioArbitrationHash({
		datasetId: params.datasetId,
		sampleId: params.sample.sampleId,
		audioSha256,
		refFormatted: normalizeFormatted(params.sample.groundTruth.refFormatted),
		hypRaw: params.hypRaw,
		judgeModel: params.judgeModel?.trim() || DEFAULT_AUDIO_ARBITRATION_MODEL,
		promptVersion: params.promptVersion ?? AUDIO_ARBITRATION_PROMPT_VERSION,
	})
	return params.audioArbitrations.get(hash)
}

function computeTextAndGuardrailMetrics(params: {
	runId: string
	datasetId?: string
	sample: ManifestSample
	rawText: string
	untouchedRawText?: string
	wallElapsedMs: number | null
	engineDecodeMs: number | null
	streamMetrics: ReturnType<typeof analyzeStreamTrace> | null
	reportedWords?: readonly ReportedWordTiming[]
	speakerTurns?: readonly SpeakerTurnSegment[]
	hotwords?: readonly string[]
	semanticJudgments?: ReadonlyMap<string, SemanticJudgmentRecord>
	semanticPromptVersion?: string
	audioArbitrations?: ReadonlyMap<string, AudioArbitrationRecord>
	audioArbModel?: string
	audioArbPromptVersion?: string
}): SampleScoreRecord {
	const {
		runId,
		datasetId,
		sample,
		rawText,
		untouchedRawText,
		wallElapsedMs,
		engineDecodeMs,
		streamMetrics,
		reportedWords,
		speakerTurns,
		hotwords,
		semanticJudgments,
		semanticPromptVersion,
		audioArbitrations,
		audioArbModel,
		audioArbPromptVersion,
	} = params
	const lang = sample.groundTruth.language
	const hypFormatted = normalizeFormatted(rawText)
	const hypNormalized = normalizeSpoken(rawText, lang)
	const hypNormUnits = tokenizeMerUnits(hypNormalized, false)
	const hypFmtUnits = tokenizeMerUnits(hypFormatted, true)

	const hasLooping = detect5GramLooping(hypNormUnits) ? 1 : 0

	if (sample.groundTruth.isNonSpeechFixture) {
		const falseEmission = hypNormUnits.length > 0 ? 1 : 0
		let nonSpeechExt: SampleExtMetrics =
			falseEmission > 0
				? {
						semanticJudgeSeverity: 'critical',
						semErrorRate: 1,
						suspectedDirtyGt: false,
						semanticReason: 'Hallucinated text on non-speech audio.',
					}
				: {
						semanticJudgeSeverity: 'equivalent',
						semErrorRate: 0,
						suspectedDirtyGt: false,
					}
		const cachedArb = lookupCachedAudioArbitration({
			audioArbitrations,
			datasetId,
			sample,
			hypRaw: hypFormatted,
			judgeModel: audioArbModel,
			promptVersion: audioArbPromptVersion,
		})
		if (cachedArb) {
			nonSpeechExt = applyAudioArbitrationToExtMetrics({
				ext: nonSpeechExt,
				arbitration: cachedArb,
				isNonSpeechFixture: true,
			})
		}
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
			extMetrics: nonSpeechExt,
		}
	}

	const refNorm = normalizeSpoken(sample.groundTruth.refSpoken, lang)
	const refFmt = normalizeFormatted(sample.groundTruth.refFormatted)
	const refNormUnits = tokenizeMerUnits(refNorm, false)
	const refFmtUnits = tokenizeMerUnits(refFmt, true)

	const timingsForNorm = resolveRefUnitTimings(refNormUnits, sample.wordAlignments, lang)
	const normAlign = alignMerUnits(refNormUnits, hypNormUnits, timingsForNorm)
	const fmtAlign = alignMerUnits(refFmtUnits, hypFmtUnits)
	const tradSimpDiffCount = countTradSimpVariantSubs(normAlign.steps)
	const entities = countEntityHits(hypFormatted, sample.groundTruth.entities)
	const tail3 = checkTail3ExactMatch(normAlign.steps, refNormUnits.length)
	const callStatus = hypNormUnits.length === 0 && hypFmtUnits.length === 0 ? 'empty' : 'ok'

	// Dual-Ruler zero-cost gate + cached semantic verdict re-attachment
	let semanticExt: Partial<SampleExtMetrics>
	if (normAlign.n > 0 && normAlign.errorRate === 0) {
		semanticExt = {
			semanticJudgeSeverity: 'equivalent',
			semErrorRate: 0,
			suspectedDirtyGt: false,
		}
	} else if (callStatus === 'empty') {
		semanticExt = {
			semanticJudgeSeverity: 'critical',
			semErrorRate: 1,
			suspectedDirtyGt: false,
			semanticReason: 'Empty transcript on speech audio.',
		}
	} else {
		const pairHash = computeSemanticPairHash({
			language: lang,
			normalizerVersion: NORMALIZER_VERSION,
			promptVersion: semanticPromptVersion ?? SEMANTIC_JUDGE_PROMPT_VERSION,
			refFormatted: refFmt,
			hypRaw: hypFormatted,
		})
		const cached = semanticJudgments?.get(pairHash)
		semanticExt = cached
			? {
					semanticPairHash: pairHash,
					semanticJudgeSeverity: cached.severity,
					semErrorRate: computeSampleSemErrorRate(
						normAlign.errorRate ?? 0,
						cached.severity,
						normAlign.n,
					),
					suspectedDirtyGt: cached.suspectedDirtyGt,
					semanticReason: cached.reason,
				}
			: { semanticPairHash: pairHash }
	}

	// Fixed B-WER / U-WER ruler: when a sample declares authoritative ground-truth entities,
	// never mutate B/U membership across adaptation arms by unioning requested hotwords.
	const biasList =
		sample.groundTruth.entities.length > 0 ? sample.groundTruth.entities : [...(hotwords ?? [])]
	const bias = computeBiasingWer(normAlign.steps, biasList, lang)
	const probeEval = evaluateProbeContract(
		untouchedRawText ?? rawText,
		sample.groundTruth.probeContract,
		lang,
		sample.groundTruth.entities,
	)
	const shouldComputeFolded =
		tradSimpDiffCount > 0 ||
		/^zh[-_]?(tw|hk|hant)/i.test(lang) ||
		Boolean(sample.groundTruth.probeContract?.acceptedEquivalents?.length)
	const scriptFoldedErrorRate = shouldComputeFolded
		? computeScriptFoldedErrorRate(
				sample.groundTruth.refSpoken,
				rawText,
				lang,
				sample.groundTruth.probeContract?.acceptedEquivalents,
			)
		: null
	let invokedDistractorFp = 0
	if (hotwords && hotwords.length > 0 && !sample.groundTruth.probeContract?.distractorTerms) {
		const refCheck = `${sample.groundTruth.refFormatted} ${sample.groundTruth.refSpoken}`
		for (const hw of hotwords) {
			if (
				!containsBoundedTerm(refCheck, hw) &&
				containsBoundedTerm(untouchedRawText ?? rawText, hw)
			) {
				invokedDistractorFp++
			}
		}
	}
	const totalDistractorFp = (probeEval?.distractorFpCount ?? 0) + invokedDistractorFp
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

	const alignmentSource =
		sample.alignmentMeta?.source ?? (sample.wordAlignments.length > 0 ? 'mfa_gold' : null)
	const alignmentResolutionMs =
		sample.alignmentMeta?.resolutionMs ?? (sample.wordAlignments.length > 0 ? 10 : null)
	const supportsSub50msWts = alignmentResolutionMs !== null && alignmentResolutionMs <= 20

	let extMetrics: SampleExtMetrics = {
		...(tradSimpDiffCount > 0 ? { tradSimpDiffCount } : {}),
		...(scriptFoldedErrorRate !== null ? { scriptFoldedErrorRate } : {}),
		...semanticExt,
		...(alignmentSource ? { alignmentSource } : {}),
		...(sample.alignmentMeta ? { alignmentHealthScore: sample.alignmentMeta.healthScore } : {}),
		...(bias.bTotal > 0 ? { bWer: bias.bWer, biasedErr: bias.bErrors, biasedN: bias.bTotal } : {}),
		...(bias.uTotal > 0 && (bias.bTotal > 0 || biasList.length > 0)
			? { uWer: bias.uWer, unbiasedErr: bias.uErrors, unbiasedN: bias.uTotal }
			: {}),
		...(totalDistractorFp > 0 ? { distractorFpCount: totalDistractorFp } : {}),
		...(probeEval
			? {
					probePass: probeEval.probePass,
					...(probeEval.scriptPurity !== null ? { scriptPurity: probeEval.scriptPurity } : {}),
					...(probeEval.internalSpaceAnomalyCount > 0
						? { internalSpaceAnomalyCount: probeEval.internalSpaceAnomalyCount }
						: {}),
					...(probeEval.cjkSpacingAnomalyCount > 0
						? { cjkSpacingAnomalyCount: probeEval.cjkSpacingAnomalyCount }
						: {}),
					...(probeEval.compoundTargetCount > 0
						? {
								compoundTargetCount: probeEval.compoundTargetCount,
								compoundSplitCount: probeEval.compoundSplitCount,
							}
						: {}),
					...(probeEval.forbiddenTranslationHits > 0
						? { forbiddenTranslationHits: probeEval.forbiddenTranslationHits }
						: {}),
					...(probeEval.bgLeakageHits > 0 ? { bgLeakageHits: probeEval.bgLeakageHits } : {}),
					...(probeEval.postGapSurvived !== null
						? { postGapSurvived: probeEval.postGapSurvived }
						: {}),
					...(probeEval.verbatimErrorRate !== null
						? { verbatimErrorRate: probeEval.verbatimErrorRate }
						: {}),
					...(probeEval.cleanErrorRate !== null
						? { cleanErrorRate: probeEval.cleanErrorRate }
						: {}),
				}
			: {}),
		...(punct.punctF1 !== null
			? {
					punctF1: punct.punctF1,
					punctTp: punct.tp,
					punctFp: punct.fp,
					punctFn: punct.fn,
				}
			: {}),
		...(itn.total > 0
			? {
					itnFspr: itn.itnFspr,
					itnForbidPreserved: itn.hits,
					itnForbidTotal: itn.total,
				}
			: {}),
		...(tsAcc && tsAcc.wbeCount > 0
			? {
					wbeMaeMs: tsAcc.wbeMaeMs,
					wbeAbsErrSumMs: tsAcc.wbeSumMs,
					wbeMatchedCount: tsAcc.wbeCount,
					wtsRefCount: tsAcc.wtsRefCount,
					wtsHypCount: tsAcc.wtsHypCount,
					wtsTp20ms: supportsSub50msWts ? tsAcc.wtsTp20ms : null,
					wtsTp50ms: supportsSub50msWts ? tsAcc.wtsTp50ms : null,
					wtsTp100ms: tsAcc.wtsTp100ms,
				}
			: {}),
		...(speakerTurns && speakerTurns.length > 0 ? { speakerTurns: [...speakerTurns] } : {}),
		...(meeting && meeting.cpWer !== null ? { cpWer: meeting.cpWer, tcpWer: meeting.tcpWer } : {}),
	}
	const cachedArb = lookupCachedAudioArbitration({
		audioArbitrations,
		datasetId,
		sample,
		hypRaw: hypFormatted,
		judgeModel: audioArbModel,
		promptVersion: audioArbPromptVersion,
	})
	if (cachedArb) {
		extMetrics = applyAudioArbitrationToExtMetrics({
			ext: extMetrics,
			arbitration: cachedArb,
			isNonSpeechFixture: false,
		})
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
	semanticPromptVersion?: string,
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
	let wtsFineRefSum = 0
	let wtsFineHypSum = 0
	let wtsTp20Sum = 0
	let wtsTp50Sum = 0
	let wtsTp100Sum = 0
	const cpWerVals: number[] = []
	const tcpWerVals: number[] = []
	let probeCheckedCount = 0
	let probePassCount = 0
	const scriptPurityVals: number[] = []
	let cjkSpacingAnomalySum = 0
	let compoundTargetSum = 0
	let compoundSplitSum = 0
	let forbiddenTransSum = 0
	let bgLeakageSum = 0
	let distractorFpSum = 0
	let postGapTotal = 0
	let postGapPass = 0
	let foldedWeightedErr = 0
	let foldedWeightedN = 0
	const verbatimVals: number[] = []
	const cleanVals: number[] = []
	let tradSimpDiffSum = 0
	let semTotalEligible = 0
	let semJudgedCount = 0
	let semWeightedErrSum = 0
	let semWeightedNSum = 0
	let semCriticalCount = 0
	let semNonzeroJudged = 0
	let semWaivedCount = 0
	let semDirtyGtCount = 0
	let audioArbitratedCount = 0
	let audioArbWaivedCount = 0
	let audioArbConfirmedDirtyGtCount = 0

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

		if (s.extMetrics?.audioArbOutcome) {
			audioArbitratedCount++
			if (s.extMetrics.audioArbOverrodeSemantic) audioArbWaivedCount++
			if (
				s.extMetrics.audioArbOutcome === 'gt_defective_hyp_faithful' ||
				s.extMetrics.audioArbOutcome === 'gt_defective_contains_speech'
			) {
				audioArbConfirmedDirtyGtCount++
			}
		}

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
		if (s.normN !== null && s.normN > 0) {
			semTotalEligible++
			if (
				ext?.semanticJudgeSeverity !== undefined &&
				ext.semanticJudgeSeverity !== null &&
				ext.semErrorRate !== undefined &&
				ext.semErrorRate !== null
			) {
				semJudgedCount++
				semWeightedErrSum += ext.semErrorRate * s.normN
				semWeightedNSum += s.normN
				if (ext.semanticJudgeSeverity === 'critical') semCriticalCount++
				if ((s.normErrorRate ?? 0) > 0) {
					semNonzeroJudged++
					if (ext.semanticJudgeSeverity === 'equivalent') semWaivedCount++
				}
				if (ext.suspectedDirtyGt) semDirtyGtCount++
			}
		}
		if (ext) {
			if (ext.tradSimpDiffCount && ext.tradSimpDiffCount > 0) {
				tradSimpDiffSum += ext.tradSimpDiffCount
			}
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
				wtsTp100Sum += ext.wtsTp100ms ?? 0
				if (ext.wtsTp20ms !== null && ext.wtsTp20ms !== undefined) {
					wtsFineRefSum += ext.wtsRefCount ?? 0
					wtsFineHypSum += ext.wtsHypCount ?? 0
					wtsTp20Sum += ext.wtsTp20ms
					wtsTp50Sum += ext.wtsTp50ms ?? 0
				}
			}
			if (ext.cpWer !== undefined && ext.cpWer !== null) cpWerVals.push(ext.cpWer)
			if (ext.tcpWer !== undefined && ext.tcpWer !== null) tcpWerVals.push(ext.tcpWer)
			if (ext.probePass !== undefined && ext.probePass !== null) {
				probeCheckedCount++
				if (ext.probePass) probePassCount++
			}
			if (ext.scriptPurity !== undefined && ext.scriptPurity !== null) {
				scriptPurityVals.push(ext.scriptPurity)
			}
			if (ext.cjkSpacingAnomalyCount) cjkSpacingAnomalySum += ext.cjkSpacingAnomalyCount
			if (ext.compoundTargetCount) {
				compoundTargetSum += ext.compoundTargetCount
				compoundSplitSum += ext.compoundSplitCount ?? 0
			}
			if (ext.forbiddenTranslationHits) forbiddenTransSum += ext.forbiddenTranslationHits
			if (ext.bgLeakageHits) bgLeakageSum += ext.bgLeakageHits
			if (ext.distractorFpCount) distractorFpSum += ext.distractorFpCount
			if (ext.postGapSurvived !== undefined && ext.postGapSurvived !== null) {
				postGapTotal++
				if (ext.postGapSurvived) postGapPass++
			}
			if (
				ext.scriptFoldedErrorRate !== undefined &&
				ext.scriptFoldedErrorRate !== null &&
				s.normN &&
				s.normN > 0
			) {
				foldedWeightedErr += ext.scriptFoldedErrorRate * s.normN
				foldedWeightedN += s.normN
			}
			if (ext.verbatimErrorRate !== undefined && ext.verbatimErrorRate !== null) {
				verbatimVals.push(ext.verbatimErrorRate)
			}
			if (ext.cleanErrorRate !== undefined && ext.cleanErrorRate !== null) {
				cleanVals.push(ext.cleanErrorRate)
			}
		}
	}

	const normMer = sumNormN > 0 ? (sumNormS + sumNormD + sumNormI) / sumNormN : null
	const fmtMer = sumFmtN > 0 ? sumFmtErr / sumFmtN : null

	const punctDenom = 2 * punctTpSum + punctFpSum + punctFnSum
	const wtsDenom = wtsRefSum + wtsHypSum
	const wtsFineDenom = wtsFineRefSum + wtsFineHypSum
	const longformDeg = computeLongformMerDegradation(scores, samplesById)
	const semanticComplete = semTotalEligible > 0 && semJudgedCount === semTotalEligible
	const semMer =
		semanticComplete && semWeightedNSum > 0 ? semWeightedErrSum / semWeightedNSum : null
	const unifiedMer = semanticComplete ? computeUnifiedMer(normMer, semMer) : null
	const unifiedAccuracyPct = unifiedMer !== null ? computeUnifiedAccuracyPct(unifiedMer) : null
	const sliceExtMetrics: SliceExtMetrics = {
		...(tradSimpDiffSum > 0 ? { tradSimpDiffCount: tradSimpDiffSum } : {}),
		...(semTotalEligible > 0 && semJudgedCount > 0
			? {
					semanticJudgedCount: semJudgedCount,
					semanticTotalCount: semTotalEligible,
				}
			: {}),
		...(semanticComplete && semMer !== null
			? {
					semMer: Number(semMer.toFixed(6)),
					unifiedMer,
					unifiedAccuracyPct,
					criticalErrorRate: Number((semCriticalCount / semTotalEligible).toFixed(6)),
					...(semNonzeroJudged > 0
						? {
								semanticWaivedRate: Number((semWaivedCount / semNonzeroJudged).toFixed(6)),
							}
						: { semanticWaivedRate: 0 }),
					...(semDirtyGtCount > 0 ? { suspectedDirtyGtCount: semDirtyGtCount } : {}),
					semanticJudgeVersion: semanticPromptVersion ?? SEMANTIC_JUDGE_PROMPT_VERSION,
				}
			: {}),
		...(bTotalSum > 0 ? { bWer: bErrorsSum / bTotalSum } : {}),
		...(uTotalSum > 0 ? { uWer: uErrorsSum / uTotalSum } : {}),
		...(punctDenom > 0 ? { punctF1: (2 * punctTpSum) / punctDenom } : {}),
		...(itnTotalSum > 0 ? { itnFspr: itnHitsSum / itnTotalSum } : {}),
		...(wbeCountSum > 0 ? { wbeMaeMs: Number((wbeSumMs / wbeCountSum).toFixed(2)) } : {}),
		...(wtsDenom > 0
			? {
					...(wtsFineDenom > 0
						? {
								wtsF1_20ms: (2 * wtsTp20Sum) / wtsFineDenom,
								wtsF1_50ms: (2 * wtsTp50Sum) / wtsFineDenom,
							}
						: {}),
					wtsF1_100ms: (2 * wtsTp100Sum) / wtsDenom,
				}
			: {}),
		...(longformDeg !== null ? { longformMerDegradation: longformDeg } : {}),
		...(cpWerVals.length > 0 ? { cpWer: mean(cpWerVals) } : {}),
		...(tcpWerVals.length > 0 ? { tcpWer: mean(tcpWerVals) } : {}),
		...(audioArbitratedCount > 0
			? {
					audioArbitratedCount,
					audioArbWaivedCount,
					audioArbConfirmedDirtyGtCount,
				}
			: {}),
		...(probeCheckedCount > 0
			? {
					probeCheckedCount,
					probePassRate: Number((probePassCount / probeCheckedCount).toFixed(4)),
				}
			: {}),
		...(scriptPurityVals.length > 0 ? { scriptPurityMean: mean(scriptPurityVals) } : {}),
		...(cjkSpacingAnomalySum > 0 ? { cjkSpacingAnomalySum } : {}),
		...(compoundTargetSum > 0
			? {
					compoundSplitRate: Number((compoundSplitSum / compoundTargetSum).toFixed(4)),
				}
			: {}),
		...(forbiddenTransSum > 0 ? { forbiddenTranslationHitSum: forbiddenTransSum } : {}),
		...(bgLeakageSum > 0 ? { bgLeakageHitSum: bgLeakageSum } : {}),
		...(distractorFpSum > 0 ? { distractorFpSum } : {}),
		...(postGapTotal > 0
			? { postGapSurvivalRate: Number((postGapPass / postGapTotal).toFixed(4)) }
			: {}),
		...(foldedWeightedN > 0
			? { scriptFoldedMer: Number((foldedWeightedErr / foldedWeightedN).toFixed(6)) }
			: {}),
		...(verbatimVals.length > 0 ? { verbatimMerMean: mean(verbatimVals) } : {}),
		...(cleanVals.length > 0 ? { cleanMerMean: mean(cleanVals) } : {}),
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
