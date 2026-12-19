import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import type {
	TtsCallStatus,
	TtsDefectFlag,
	TtsManifestSample,
	TtsMode,
	TtsRunRecord,
	TtsRunSelector,
	TtsRunSliceAggregateRecord,
	TtsRunStatus,
	TtsSampleScoreRecord,
	WordAlignment,
} from '@speedo/shared'

import { parseNativeRiffWav } from '../../audio/wav.ts'
import { resolveTtsRunArtifactDir } from '../../config/paths.ts'
import type { SuiteSourceInput } from '../../dataset/loader.ts'
import type { EvalDatabase } from '../../db/eval-db.ts'
import type { TtsInvokeConfig, TtsModelAdapter } from '../adapters/types.ts'
import { loadTtsDatasetBundle, selectTtsDatasetSamples } from '../dataset/loader.ts'
import { analyzeTtsAudio } from '../dsp/acoustic-analyzer.ts'
import { aggregateTtsRunSlices } from '../dsp/run-aggregator.ts'
import {
	getReferenceSpeechText,
	isDualSttAmbiguous,
	NORMALIZER_VERSION,
	runFrozenSttRoundTrip,
	scoreTtsTranscript,
} from './frozen-stt.ts'
import { synthesizeTextInStreaming } from './streaming-text-in.ts'

export interface TtsSampleTraceArtifact {
	schemaVersion: '1.0.0'
	runId: string
	sampleId: string
	repeatIndex: number
	providerId: string
	modelVersion: string
	voiceId: string
	mode: TtsMode
	language: string
	slice: string
	expectedSpeakers: 1 | 2
	referenceText: string
	isMultiParagraph: boolean
	callStatus: TtsCallStatus
	errorMessage: string | null
	audioRelPath: string | null
	sampleRate: number | null
	audioDurationMs: number | null
	wallElapsedMs: number | null
	ttfaMs: number | null
	engineDecodeMs: number | null
	warnings: string[]
	sttModelUsed: string | null
	sttHypRaw: string | null
	sttWords: WordAlignment[]
	secondarySttModel: string | null
	secondarySttHypRaw: string | null
	normalizerVersion: string
	recordedAt: string
}

export interface ExecuteTtsRunOptions {
	evalDb: EvalDatabase
	ttsSuiteSources: string | readonly string[] | readonly SuiteSourceInput[]
	ttsRunsRoot: string
	adapter: TtsModelAdapter
	selector: TtsRunSelector
	voiceId: string
	mode?: TtsMode
	repeatCount?: number
	concurrency?: number
	dualStt?: boolean
	skipStt?: boolean
	invokeConfig?: TtsInvokeConfig
	kiwyBaseUrl: string
	mockEnabled: boolean
	fetchImpl?: typeof globalThis.fetch
	signal?: AbortSignal
	onRunCreated?: (run: TtsRunRecord) => void
	onSampleCompleted?: (ev: {
		runId: string
		completed: number
		total: number
		score: TtsSampleScoreRecord
	}) => void
}

export interface ExecuteTtsRunResult {
	run: TtsRunRecord
	scores: TtsSampleScoreRecord[]
	slices: TtsRunSliceAggregateRecord[]
	loudnessInconsistent: boolean
}

function classifyErrorStatus(err: unknown, wavPresent: boolean): TtsCallStatus {
	const msg = err instanceof Error ? err.message : String(err)
	if (/abort|timeout|timed out/i.test(msg)) return 'timeout'
	if (wavPresent || /RIFF|WAVE|fmt chunk|data chunk|WAV buffer/i.test(msg)) return 'corrupt_audio'
	return 'error'
}

function buildFailedScore(
	runId: string,
	sampleId: string,
	repeatIndex: number,
	callStatus: TtsCallStatus,
	errorMessage: string,
	wallElapsedMs: number | null,
): TtsSampleScoreRecord {
	return {
		runId,
		sampleId,
		repeatIndex,
		callStatus,
		errorMessage,
		audioRelPath: null,
		sampleRate: null,
		audioDurationMs: null,
		wallElapsedMs,
		ttfaMs: null,
		rtf: null,
		engineDecodeMs: null,
		lufsIntegrated: null,
		truePeakDbtp: null,
		intraClipLufsRangeLu: null,
		noiseFloorDbfs: null,
		speechRmsDbfs: null,
		snrDb: null,
		hfNoiseRatio: null,
		leadingSilenceMs: null,
		trailingSilenceMs: null,
		silenceRatio: null,
		maxInternalPauseMs: null,
		abnormalPauseCount: 0,
		timbreShiftCount: 0,
		maxTimbreJump: null,
		maxPitchJumpSt: null,
		envFloorJumpDb: null,
		dnsmosSig: null,
		dnsmosBak: null,
		dnsmosOvrl: null,
		utmosScore: null,
		speakerSimRef: null,
		speakerSimIntraMin: null,
		spuriousSpeakerCount: null,
		detectedSpeakerCount: null,
		anomalySpans: [],
		defectFlags: [],
		sttModelUsed: null,
		sttHypRaw: null,
		sttHypNormalized: null,
		sttNormMer: null,
		sttFmtMer: null,
		sttAlignment: null,
		sttSemanticSeverity: null,
		sttAmbiguous: false,
		audioJudgeBackend: null,
		audioJudgeModel: null,
		audioJudgeOverall: null,
		audioJudgeConsistency: null,
		audioJudge: null,
	}
}

function scoreArtifactFromWavAndTrace(
	runId: string,
	artifactDir: string,
	trace: TtsSampleTraceArtifact,
	existing?: TtsSampleScoreRecord,
): TtsSampleScoreRecord {
	if (trace.callStatus !== 'ok' || !trace.audioRelPath) {
		return buildFailedScore(
			runId,
			trace.sampleId,
			trace.repeatIndex,
			trace.callStatus,
			trace.errorMessage ?? 'TTS call failed',
			trace.wallElapsedMs,
		)
	}

	const wavPath = join(artifactDir, trace.audioRelPath)
	const wavBytes = new Uint8Array(readFileSync(wavPath))
	const acoustic = analyzeTtsAudio(wavBytes, {
		text: trace.referenceText,
		wordTimings: trace.sttWords.length > 0 ? trace.sttWords : undefined,
		isMultiParagraph: trace.isMultiParagraph,
	})

	const primaryScored =
		trace.sttHypRaw !== null
			? scoreTtsTranscript(trace.referenceText, trace.sttHypRaw, trace.language)
			: null
	const secondaryMer =
		trace.secondarySttHypRaw !== null
			? scoreTtsTranscript(trace.referenceText, trace.secondarySttHypRaw, trace.language).normMer
			: null
	const sttAmbiguous =
		primaryScored !== null && isDualSttAmbiguous(primaryScored.normMer, secondaryMer)

	const flags = new Set<TtsDefectFlag>(acoustic.defectFlags)
	if (sttAmbiguous) flags.add('stt_ambiguous')
	if (existing?.defectFlags.includes('spurious_speaker_swap')) {
		flags.add('spurious_speaker_swap')
	}

	const rtf =
		trace.wallElapsedMs !== null && acoustic.durationMs > 0
			? Number((trace.wallElapsedMs / acoustic.durationMs).toFixed(4))
			: null

	return {
		runId,
		sampleId: trace.sampleId,
		repeatIndex: trace.repeatIndex,
		callStatus: 'ok',
		errorMessage: null,
		audioRelPath: trace.audioRelPath,
		sampleRate: acoustic.sampleRate,
		audioDurationMs: acoustic.durationMs,
		wallElapsedMs: trace.wallElapsedMs,
		ttfaMs: trace.ttfaMs,
		rtf,
		engineDecodeMs: trace.engineDecodeMs,
		lufsIntegrated: acoustic.lufsIntegrated,
		truePeakDbtp: acoustic.truePeakDbtp,
		intraClipLufsRangeLu: acoustic.intraClipLufsRangeLu,
		noiseFloorDbfs: acoustic.noiseFloorDbfs,
		speechRmsDbfs: acoustic.speechRmsDbfs,
		snrDb: acoustic.snrDb,
		hfNoiseRatio: acoustic.hfNoiseRatio,
		leadingSilenceMs: acoustic.leadingSilenceMs,
		trailingSilenceMs: acoustic.trailingSilenceMs,
		silenceRatio: acoustic.silenceRatio,
		maxInternalPauseMs: acoustic.maxInternalPauseMs,
		abnormalPauseCount: acoustic.abnormalPauseCount,
		timbreShiftCount: acoustic.timbreShiftCount,
		maxTimbreJump: acoustic.maxTimbreJump,
		maxPitchJumpSt: acoustic.maxPitchJumpSt,
		envFloorJumpDb: acoustic.envFloorJumpDb,
		dnsmosSig: existing?.dnsmosSig ?? null,
		dnsmosBak: existing?.dnsmosBak ?? null,
		dnsmosOvrl: existing?.dnsmosOvrl ?? null,
		utmosScore: existing?.utmosScore ?? null,
		speakerSimRef: existing?.speakerSimRef ?? null,
		speakerSimIntraMin: existing?.speakerSimIntraMin ?? null,
		spuriousSpeakerCount: existing?.spuriousSpeakerCount ?? null,
		detectedSpeakerCount: existing?.detectedSpeakerCount ?? null,
		anomalySpans: acoustic.anomalySpans,
		defectFlags: [...flags],
		sttModelUsed: trace.sttModelUsed,
		sttHypRaw: trace.sttHypRaw,
		sttHypNormalized: primaryScored?.hypNormalized ?? null,
		sttNormMer: primaryScored?.normMer ?? null,
		sttFmtMer: primaryScored?.fmtMer ?? null,
		sttAlignment: primaryScored?.alignment ?? null,
		sttSemanticSeverity: existing?.sttSemanticSeverity ?? null,
		sttAmbiguous,
		audioJudgeBackend: existing?.audioJudgeBackend ?? null,
		audioJudgeModel: existing?.audioJudgeModel ?? null,
		audioJudgeOverall: existing?.audioJudgeOverall ?? null,
		audioJudgeConsistency: existing?.audioJudgeConsistency ?? null,
		audioJudge: existing?.audioJudge ?? null,
	}
}

function finalizeRunScoresAndSlices(
	runId: string,
	rawScores: TtsSampleScoreRecord[],
	sampleMetaById: ReadonlyMap<string, TtsManifestSample>,
	evalDb: EvalDatabase,
): {
	scores: TtsSampleScoreRecord[]
	slices: TtsRunSliceAggregateRecord[]
	loudnessInconsistent: boolean
} {
	const humanRatings = evalDb.tts.listHumanRatingsForRun(runId)
	const sliceLookup = (sampleId: string): string[] => {
		const sample = sampleMetaById.get(sampleId)
		if (!sample) return []
		return [
			`slice:${sample.slice}`,
			`lang:${sample.language}`,
			`speakers:${sample.expectedSpeakers}`,
		]
	}

	const initialAgg = aggregateTtsRunSlices(runId, rawScores, sliceLookup, humanRatings)
	if (!initialAgg.loudnessInconsistent) {
		return {
			scores: rawScores,
			slices: initialAgg.slices,
			loudnessInconsistent: false,
		}
	}

	const lufsMean = initialAgg.slices.find((s) => s.sliceKey === 'ALL')?.lufsMean ?? null
	const updatedScores = rawScores.map((s) => {
		if (s.callStatus !== 'ok' || s.lufsIntegrated === null) return s
		const isOutlier =
			(lufsMean !== null && Math.abs(s.lufsIntegrated - lufsMean) > 3.0) ||
			(initialAgg.repeatLufsSpreadLu !== null && initialAgg.repeatLufsSpreadLu > 3.0)
		if (!isOutlier || s.defectFlags.includes('loudness_inconsistent')) return s
		return {
			...s,
			defectFlags: [...s.defectFlags, 'loudness_inconsistent'] as TtsDefectFlag[],
		}
	})

	const finalAgg = aggregateTtsRunSlices(runId, updatedScores, sliceLookup, humanRatings)
	return {
		scores: updatedScores,
		slices: finalAgg.slices,
		loudnessInconsistent: true,
	}
}

export async function executeTtsEvaluationRun(
	options: ExecuteTtsRunOptions,
): Promise<ExecuteTtsRunResult> {
	const bundle = loadTtsDatasetBundle(options.ttsSuiteSources, options.selector.datasetId)
	const { samples, selectedSamplesSha256 } = selectTtsDatasetSamples(bundle, options.selector)
	if (samples.length === 0) {
		throw new Error(`TTS selector matched 0 samples in dataset '${bundle.card.datasetId}'`)
	}

	const manifestPath = join(bundle.datasetDir, bundle.card.manifestFile || 'manifest.jsonl')
	options.evalDb.tts.upsertDataset({
		datasetId: bundle.card.datasetId,
		name: bundle.card.name,
		version: bundle.card.version,
		manifestSha256: bundle.manifestSha256,
		sampleCount: bundle.card.sampleCount,
		manifestPath,
		createdAt: bundle.card.createdAt,
	})

	const mode: TtsMode = options.mode ?? 'sync'
	const repeatCount = Math.max(1, Math.min(5, Math.floor(options.repeatCount ?? 1)))
	const concurrency = Math.max(
		1,
		Math.min(4, Math.floor(options.concurrency ?? options.adapter.defaultConcurrency ?? 1)),
	)
	const dualStt = Boolean(options.dualStt)
	const skipStt = Boolean(options.skipStt)

	const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
	const runId = `tts_${stamp}_${randomBytes(3).toString('hex')}`
	const artifactDir = resolve(options.ttsRunsRoot, runId)
	const audioDir = join(artifactDir, 'audio')
	const tracesDir = join(artifactDir, 'traces')
	mkdirSync(audioDir, { recursive: true })
	mkdirSync(tracesDir, { recursive: true })

	const invokeConfig: TtsInvokeConfig = {
		...(options.invokeConfig ?? {}),
		mode,
		kiwyPreset: options.invokeConfig?.kiwyPreset ?? 'raw',
		timeoutMs: options.invokeConfig?.timeoutMs ?? 180_000,
	}
	const sttJudgePolicy = skipStt ? 'none' : dualStt ? 'frozen_dual' : 'frozen_primary'
	const startedAt = new Date().toISOString()

	const initialRun: TtsRunRecord = {
		runId,
		datasetId: bundle.card.datasetId,
		providerId: options.adapter.providerId,
		voiceId: options.voiceId,
		mode,
		selector: options.selector,
		selectedSampleCount: samples.length,
		selectedSamplesSha256,
		repeatCount,
		sttJudgePolicy,
		audioJudgePolicy: 'none',
		status: 'running',
		invokeConfig,
		artifactDir,
		startedAt,
		completedAt: null,
		scoredAt: null,
	}
	options.evalDb.tts.upsertRun(initialRun)
	options.onRunCreated?.(initialRun)

	const tasks: Array<{ sample: TtsManifestSample; repeatIndex: number }> = []
	for (const sample of samples) {
		for (let r = 0; r < repeatCount; r++) {
			tasks.push({ sample, repeatIndex: r })
		}
	}

	const sampleMetaById = new Map(samples.map((s) => [s.sampleId, s]))
	const collectedScores = new Array<TtsSampleScoreRecord>(tasks.length)
	let cursor = 0
	let completedCount = 0

	const runOneTask = async (idx: number): Promise<void> => {
		const task = tasks[idx]
		if (!task) return
		const { sample, repeatIndex } = task
		const refText = getReferenceSpeechText(sample)
		const timeoutMs = Number(invokeConfig.timeoutMs ?? 360_000)
		const taskController = new AbortController()
		const timer = setTimeout(
			() => taskController.abort(new Error('TTS request timeout')),
			timeoutMs,
		)
		const onOuterAbort = () => taskController.abort(options.signal?.reason)
		if (options.signal) {
			if (options.signal.aborted) taskController.abort(options.signal.reason)
			else options.signal.addEventListener('abort', onOuterAbort, { once: true })
		}

		const startedMono = performance.now()
		let wavCaptured = false
		let trace: TtsSampleTraceArtifact

		try {
			const reqPayload = {
				sampleId: sample.sampleId,
				text: sample.text,
				language: sample.language,
				voiceId: options.voiceId,
				instruct: sample.instruct,
			}
			const cfgPayload = { ...invokeConfig, repeatIndex }
			const synth =
				mode === 'streaming'
					? await synthesizeTextInStreaming({
							adapter: options.adapter,
							request: reqPayload,
							config: cfgPayload,
							signal: taskController.signal,
							chunkCadenceMs:
								typeof invokeConfig.chunkCadenceMs === 'number' ? invokeConfig.chunkCadenceMs : 0,
						})
					: await options.adapter.synthesize(reqPayload, cfgPayload, taskController.signal)

			if (synth.wavBytes.byteLength <= 44) {
				throw new Error('Synthesized WAV buffer is empty')
			}
			// Validate native WAV geometry without mutating sample rate
			const parsedWav = parseNativeRiffWav(synth.wavBytes)
			wavCaptured = true

			const audioRelPath = `audio/${sample.sampleId}__r${repeatIndex}.wav`
			writeFileSync(join(artifactDir, audioRelPath), synth.wavBytes)

			const sttResult = skipStt
				? null
				: await runFrozenSttRoundTrip({
						wavBytes: synth.wavBytes,
						sample,
						kiwyBaseUrl: options.kiwyBaseUrl,
						dualStt,
						mockEnabled: options.mockEnabled,
						mockSttHyp: invokeConfig.mockSttHyp,
						mockDualSttDisagree: invokeConfig.mockDualSttDisagree,
						fetchImpl: options.fetchImpl,
						signal: taskController.signal,
					})

			trace = {
				schemaVersion: '1.0.0',
				runId,
				sampleId: sample.sampleId,
				repeatIndex,
				providerId: options.adapter.providerId,
				modelVersion: options.adapter.modelVersion,
				voiceId: options.voiceId,
				mode,
				language: sample.language,
				slice: sample.slice,
				expectedSpeakers: sample.expectedSpeakers,
				referenceText: refText,
				isMultiParagraph: sample.text.includes('\n\n'),
				callStatus: 'ok',
				errorMessage: null,
				audioRelPath,
				sampleRate: parsedWav.sampleRate,
				audioDurationMs: Math.round(parsedWav.durationMs),
				wallElapsedMs: synth.wallElapsedMs,
				ttfaMs: synth.ttfaMs,
				engineDecodeMs: synth.engineDecodeMs ?? null,
				warnings: synth.warnings,
				sttModelUsed: sttResult?.sttModelUsed ?? null,
				sttHypRaw: sttResult?.hypRaw ?? null,
				sttWords: sttResult?.words ?? [],
				secondarySttModel: sttResult?.secondaryModelUsed ?? null,
				secondarySttHypRaw: sttResult?.secondaryHypRaw ?? null,
				normalizerVersion: NORMALIZER_VERSION,
				recordedAt: new Date().toISOString(),
			}
		} catch (err) {
			const wallElapsedMs = Number((performance.now() - startedMono).toFixed(2))
			const msg = err instanceof Error ? err.message : String(err)
			const callStatus: TtsCallStatus = /empty/i.test(msg)
				? 'empty'
				: classifyErrorStatus(err, wavCaptured)
			trace = {
				schemaVersion: '1.0.0',
				runId,
				sampleId: sample.sampleId,
				repeatIndex,
				providerId: options.adapter.providerId,
				modelVersion: options.adapter.modelVersion,
				voiceId: options.voiceId,
				mode,
				language: sample.language,
				slice: sample.slice,
				expectedSpeakers: sample.expectedSpeakers,
				referenceText: refText,
				isMultiParagraph: sample.text.includes('\n\n'),
				callStatus,
				errorMessage: msg,
				audioRelPath: null,
				sampleRate: null,
				audioDurationMs: null,
				wallElapsedMs,
				ttfaMs: null,
				engineDecodeMs: null,
				warnings: [],
				sttModelUsed: null,
				sttHypRaw: null,
				sttWords: [],
				secondarySttModel: null,
				secondarySttHypRaw: null,
				normalizerVersion: NORMALIZER_VERSION,
				recordedAt: new Date().toISOString(),
			}
		} finally {
			clearTimeout(timer)
			if (options.signal) {
				options.signal.removeEventListener('abort', onOuterAbort)
			}
		}

		writeFileSync(
			join(tracesDir, `${sample.sampleId}__r${repeatIndex}.tts.json`),
			JSON.stringify(trace, null, 2),
		)

		const score = scoreArtifactFromWavAndTrace(runId, artifactDir, trace)
		options.evalDb.tts.upsertSampleScore(score)
		collectedScores[idx] = score
		completedCount++
		options.onSampleCompleted?.({
			runId,
			completed: completedCount,
			total: tasks.length,
			score,
		})
	}

	const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
		for (;;) {
			if (options.signal?.aborted) break
			const idx = cursor
			cursor++
			if (idx >= tasks.length) break
			await runOneTask(idx)
		}
	})
	await Promise.all(workers)

	const finalScores = collectedScores.filter(Boolean)
	const finalized = finalizeRunScoresAndSlices(runId, finalScores, sampleMetaById, options.evalDb)
	options.evalDb.tts.replaceRunSampleScores(runId, finalized.scores)
	options.evalDb.tts.replaceRunSliceAggregates(runId, finalized.slices)

	const completedAt = new Date().toISOString()
	const finalStatus: TtsRunStatus = options.signal?.aborted ? 'aborted' : 'completed'
	const completedRun: TtsRunRecord = {
		...initialRun,
		status: finalStatus,
		completedAt,
		scoredAt: completedAt,
	}
	options.evalDb.tts.upsertRun(completedRun)

	return {
		run: completedRun,
		scores: finalized.scores,
		slices: finalized.slices,
		loudnessInconsistent: finalized.loudnessInconsistent,
	}
}

export function rescoreTtsRun(options: {
	evalDb: EvalDatabase
	ttsSuiteSources: string | readonly string[] | readonly SuiteSourceInput[]
	ttsRunsRoot: string
	runId: string
}): ExecuteTtsRunResult {
	const existingRun = options.evalDb.tts.getRun(options.runId)
	if (!existingRun) {
		throw new Error(`TTS run '${options.runId}' not found in eval.sqlite`)
	}

	const bundle = loadTtsDatasetBundle(options.ttsSuiteSources, existingRun.datasetId)
	const { samples } = selectTtsDatasetSamples(bundle, existingRun.selector)
	const sampleMetaById = new Map(samples.map((s) => [s.sampleId, s]))

	const artifactDir = resolveTtsRunArtifactDir(
		existingRun.artifactDir,
		options.ttsRunsRoot,
		existingRun.runId,
	)
	const tracesDir = join(artifactDir, 'traces')
	if (!existsSync(tracesDir)) {
		throw new Error(`TTS traces directory missing for run '${existingRun.runId}': ${tracesDir}`)
	}

	const existingScores = options.evalDb.tts.listSampleScores(existingRun.runId)
	const existingByKey = new Map(existingScores.map((s) => [`${s.sampleId}::${s.repeatIndex}`, s]))

	const rescoredList: TtsSampleScoreRecord[] = []
	for (const sample of samples) {
		for (let r = 0; r < existingRun.repeatCount; r++) {
			const tracePath = join(tracesDir, `${sample.sampleId}__r${r}.tts.json`)
			if (!existsSync(tracePath)) continue
			const trace = JSON.parse(readFileSync(tracePath, 'utf8')) as TtsSampleTraceArtifact
			const prev = existingByKey.get(`${sample.sampleId}::${r}`)
			rescoredList.push(scoreArtifactFromWavAndTrace(existingRun.runId, artifactDir, trace, prev))
		}
	}

	const finalized = finalizeRunScoresAndSlices(
		existingRun.runId,
		rescoredList,
		sampleMetaById,
		options.evalDb,
	)
	options.evalDb.tts.replaceRunSampleScores(existingRun.runId, finalized.scores)
	options.evalDb.tts.replaceRunSliceAggregates(existingRun.runId, finalized.slices)

	const scoredAt = new Date().toISOString()
	const updatedRun: TtsRunRecord = {
		...existingRun,
		scoredAt,
	}
	options.evalDb.tts.upsertRun(updatedRun)

	return {
		run: updatedRun,
		scores: finalized.scores,
		slices: finalized.slices,
		loudnessInconsistent: finalized.loudnessInconsistent,
	}
}

export function rescoreAllTtsRuns(options: {
	evalDb: EvalDatabase
	ttsSuiteSources: string | readonly string[] | readonly SuiteSourceInput[]
	ttsRunsRoot: string
}): ExecuteTtsRunResult[] {
	const runs = options.evalDb.tts.listRuns()
	return runs.map((r) =>
		rescoreTtsRun({
			evalDb: options.evalDb,
			ttsSuiteSources: options.ttsSuiteSources,
			ttsRunsRoot: options.ttsRunsRoot,
			runId: r.runId,
		}),
	)
}
