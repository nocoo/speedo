import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, freemem, hostname, platform, release, totalmem } from 'node:os'
import { join, resolve } from 'node:path'

import type {
	AsrModelAdapter,
	BatchTraceFile,
	DatasetRunSelector,
	EvalInvokeConfig,
	EvalMode,
	EvalRunRecord,
	EvalRunStatus,
	ManifestSample,
	SampleCallStatus,
	StreamTraceRecord,
	SuiteGlossaryEntry,
} from '@speedo/shared'
import {
	AUDIO_ARBITRATION_PROMPT_VERSION,
	extractModelParams,
	VOCAB_NONE_ID,
	type VocabKind,
	type VocabProvenance,
} from '@speedo/shared'

import { parseRiffPcm16MonoWav } from '../audio/wav.ts'
import { resolveRunTraceDir } from '../config/paths.ts'
import { loadSuiteGlossaryFile, resolveSampleHotwords } from '../dataset/glossary.ts'
import {
	loadDatasetBundle,
	selectDatasetSamples,
	sha256Hex,
	type SuiteSourceInput,
} from '../dataset/loader.ts'
import type { EvalDatabase } from '../db/eval-db.ts'
import { computeRunDimensions } from '../scoring/dimensions.ts'
import {
	type ScoredRunOutput,
	scoreRunFromTraces,
	scoreSingleStreamOrBatchSample,
} from '../scoring/engine.ts'
import { NORMALIZER_VERSION } from '../scoring/normalizer.ts'
import { SEMANTIC_JUDGE_PROMPT_VERSION } from '../scoring/semantic.ts'
import { LoopLagProbe } from './loop-lag-probe.ts'

export interface SampleStartEvent {
	runId: string
	groupId: string | null
	orderIndex: number
	total: number
	sample: ManifestSample
	startedAt: string
}

export interface SampleProgressEvent {
	runId: string
	groupId: string | null
	index: number
	total: number
	sample: ManifestSample
	callStatus: SampleCallStatus
	elapsedMs: number
	previewText: string
	normErrorRate: number | null
	fmtErrorRate: number | null
	ttftMs: number | null
	errorMessage?: string
	resumed?: boolean
}

export interface RunEvaluationOptions {
	datasetsRoot: string | readonly string[] | readonly SuiteSourceInput[]
	runsRoot: string
	evalDb: EvalDatabase
	adapter: AsrModelAdapter
	mode: EvalMode
	groupId?: string | null
	selector: DatasetRunSelector
	invokeConfig?: EvalInvokeConfig
	skipWarmup?: boolean
	resumeRunId?: string
	onRunCreated?: (run: EvalRunRecord) => void
	onSampleStart?: (ev: SampleStartEvent) => void
	onProgress?: (ev: SampleProgressEvent) => void
}

export interface RunEvaluationResult {
	run: EvalRunRecord
	scored: ScoredRunOutput
	resumeStats?: {
		reused: number
		executed: number
	}
}

export function hasReusableSampleTrace(
	traceDir: string,
	mode: EvalMode,
	sample: ManifestSample,
): boolean {
	if (mode === 'batch') {
		const tracePath = join(traceDir, `${sample.sampleId}.batch.json`)
		if (!existsSync(tracePath)) return false
		try {
			const parsed = JSON.parse(readFileSync(tracePath, 'utf8')) as Partial<BatchTraceFile>
			if (parsed.callStatus === 'ok') return true
			return parsed.callStatus === 'empty' && sample.groundTruth.isNonSpeechFixture
		} catch {
			return false
		}
	}

	const tracePath = join(traceDir, `${sample.sampleId}.stream.jsonl`)
	if (!existsSync(tracePath)) return false
	try {
		const lines = readFileSync(tracePath, 'utf8')
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean)
		const lastLine = lines[lines.length - 1]
		if (!lastLine) return false
		const last = JSON.parse(lastLine) as Partial<StreamTraceRecord>
		if (last.kind !== 'session_close') return false
		if (last.callStatus === 'ok') return true
		return last.callStatus === 'empty' && sample.groundTruth.isNonSpeechFixture
	} catch {
		return false
	}
}

export async function executeEvaluationRun(
	options: RunEvaluationOptions,
): Promise<RunEvaluationResult> {
	const mode = options.mode
	if (
		mode === 'batch' &&
		(!options.adapter.capabilities.supportsBatch || !options.adapter.transcribeBatch)
	) {
		throw new Error(`Provider '${options.adapter.providerId}' does not support batch evaluation`)
	}
	if (
		mode === 'streaming' &&
		(!options.adapter.capabilities.supportsStreaming || !options.adapter.openStreamSession)
	) {
		throw new Error(
			`Provider '${options.adapter.providerId}' does not support streaming evaluation`,
		)
	}

	const bundle = loadDatasetBundle(options.datasetsRoot, options.selector.datasetId)
	const { samples, selectedSamplesSha256 } = selectDatasetSamples(bundle, options.selector)
	if (samples.length === 0) {
		throw new Error(`Selector matched 0 samples in dataset '${bundle.card.datasetId}'`)
	}

	const manifestPath = join(bundle.datasetDir, bundle.card.manifestFile || 'manifest.jsonl')
	options.evalDb.upsertDataset(bundle.card, manifestPath, bundle.samples)
	options.evalDb.upsertProvider(options.adapter, options.invokeConfig ?? {})

	const requestedConcurrency = options.invokeConfig?.concurrency
	const resolvedConcurrency =
		mode === 'batch'
			? Math.max(1, Math.round(requestedConcurrency ?? 2))
			: Math.max(1, Math.min(8, Math.round(requestedConcurrency ?? 1)))

	const invokeConfig: EvalInvokeConfig = {
		concurrency: resolvedConcurrency,
		chunkMs: mode === 'streaming' ? (options.invokeConfig?.chunkMs ?? 100) : undefined,
		...(mode === 'streaming' && options.invokeConfig?.vadMode
			? { vadMode: options.invokeConfig.vadMode }
			: {}),
		timeoutMs: options.invokeConfig?.timeoutMs ?? 90_000,
		...(options.invokeConfig?.language ? { language: options.invokeConfig.language } : {}),
		...(options.invokeConfig?.forceSampleLocale ? { forceSampleLocale: true } : {}),
		...(options.invokeConfig?.hotwords ? { hotwords: options.invokeConfig.hotwords } : {}),
		...(options.invokeConfig?.hotwordSource
			? { hotwordSource: options.invokeConfig.hotwordSource }
			: {}),
		...(options.invokeConfig?.enableItn !== undefined
			? { enableItn: options.invokeConfig.enableItn }
			: {}),
		...(options.invokeConfig?.transcribeStyle
			? { transcribeStyle: options.invokeConfig.transcribeStyle }
			: {}),
		...(options.invokeConfig?.extraParams ? { extraParams: options.invokeConfig.extraParams } : {}),
	}

	const configFingerprint = sha256Hex(
		JSON.stringify({
			selectedSamplesSha256,
			providerId: options.adapter.providerId,
			modelVersion: options.adapter.modelVersion,
			mode,
			invokeConfig,
			normalizerVersion: NORMALIZER_VERSION,
		}),
	)

	const existingRun = options.resumeRunId ? options.evalDb.getRun(options.resumeRunId) : null
	if (options.resumeRunId) {
		if (!existingRun) {
			throw new Error(`Resume target run '${options.resumeRunId}' not found in eval.sqlite`)
		}
		if (existingRun.providerId !== options.adapter.providerId) {
			throw new Error(
				`Resume run '${existingRun.runId}' belongs to provider '${existingRun.providerId}', not '${options.adapter.providerId}'`,
			)
		}
		if (existingRun.datasetId !== bundle.card.datasetId || existingRun.mode !== mode) {
			throw new Error(
				`Resume run '${existingRun.runId}' (${existingRun.datasetId}/${existingRun.mode}) does not match requested (${bundle.card.datasetId}/${mode})`,
			)
		}
		if (existingRun.selectedSamplesSha256 !== selectedSamplesSha256) {
			throw new Error(
				`Resume run '${existingRun.runId}' sample selection/manifest hash (${existingRun.selectedSamplesSha256}) does not match current dataset state (${selectedSamplesSha256})`,
			)
		}
	}

	const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
	const runId = existingRun ? existingRun.runId : `run_${stamp}_${randomBytes(3).toString('hex')}`
	const traceDir = existingRun
		? existingRun.traceDir
		: join(resolve(options.runsRoot, runId), 'traces')
	const runDir = resolve(traceDir, '..')
	mkdirSync(traceDir, { recursive: true })

	const baseEnvSnapshot: Record<string, unknown> = {
		hostname: hostname(),
		platform: platform(),
		release: release(),
		cpuModel: cpus()[0]?.model ?? 'unknown',
		cpuLogicalCores: cpus().length,
		totalMemBytes: totalmem(),
		freeMemBytes: freemem(),
		bunVersion: Bun.version,
	}

	const diskGlossaryFile =
		invokeConfig.hotwords &&
		invokeConfig.hotwords.length > 0 &&
		(invokeConfig.hotwordSource === 'suite_glossary' ||
			invokeConfig.hotwordSource === 'suite_glossary+custom')
			? loadSuiteGlossaryFile(bundle.datasetDir)
			: null
	const suiteGlossaryEntries = diskGlossaryFile?.entries

	const modelParams = extractModelParams(invokeConfig, mode)
	let resolvedVocabId = VOCAB_NONE_ID
	let resolvedVocabProvenance: VocabProvenance = 'none'
	if (!existingRun && invokeConfig.hotwords && invokeConfig.hotwords.length > 0) {
		const kind: VocabKind =
			invokeConfig.hotwordSource === 'suite_glossary'
				? 'suite_glossary'
				: invokeConfig.hotwordSource === 'suite_glossary+custom'
					? 'suite_glossary_plus_custom'
					: 'custom'
		const savedVocab = options.evalDb.upsertVocabVersion({
			datasetId: kind === 'custom' ? null : bundle.card.datasetId,
			kind,
			terms: invokeConfig.hotwords,
			entries: suiteGlossaryEntries,
			versionLabel:
				kind === 'suite_glossary' && diskGlossaryFile ? `v${diskGlossaryFile.version}` : undefined,
			source: diskGlossaryFile?.source ?? 'manual',
			summary: diskGlossaryFile?.summary,
			modelUsed: diskGlossaryFile ? `glossary.json@${diskGlossaryFile.version}` : '',
			setActive: false,
		})
		resolvedVocabId = savedVocab.vocabId
		resolvedVocabProvenance = 'exact'
	}
	const isFullSuite =
		bundle.card.sampleCount <= 0 || samples.length >= Math.ceil(bundle.card.sampleCount * 0.9)

	const startedAt = existingRun ? existingRun.startedAt : new Date().toISOString()
	const initialRun: EvalRunRecord = existingRun
		? { ...existingRun, status: 'running' }
		: {
				runId,
				datasetId: bundle.card.datasetId,
				providerId: options.adapter.providerId,
				mode,
				groupId: options.groupId ?? null,
				selector: options.selector,
				selectedSampleCount: samples.length,
				selectedSamplesSha256,
				status: 'running',
				configFingerprint,
				invokeConfig,
				normalizerVersion: NORMALIZER_VERSION,
				envSnapshot: baseEnvSnapshot,
				batchWallMs: null,
				traceDir,
				startedAt,
				completedAt: null,
				scoredAt: null,
				modelParamsKey: modelParams.key,
				modelParams: modelParams.params,
				vocabId: resolvedVocabId,
				vocabProvenance: resolvedVocabProvenance,
				isFullSuite,
			}
	if (existingRun) {
		options.evalDb.updateRunExecutionState(
			runId,
			'running',
			existingRun.batchWallMs,
			existingRun.envSnapshot,
		)
	} else {
		options.evalDb.insertRun(initialRun)
	}
	options.onRunCreated?.(initialRun)

	if (!options.skipWarmup && options.adapter.warmup) {
		const warmupSample =
			samples.find((s) => !s.groundTruth.isNonSpeechFixture && s.audio.durationMs <= 12_000) ??
			samples[0]
		if (warmupSample) {
			const warmupBytes = new Uint8Array(
				readFileSync(join(bundle.datasetDir, warmupSample.audio.relativePath)),
			)
			const warmupResolved = resolveSampleHotwords({
				sample: warmupSample,
				hotwords: invokeConfig.hotwords,
				entries: suiteGlossaryEntries,
			})
			const warmupConfig: EvalInvokeConfig = {
				...invokeConfig,
				hotwords: warmupResolved.hotwords.length > 0 ? warmupResolved.hotwords : undefined,
			}
			try {
				await options.adapter.warmup(warmupBytes, warmupConfig)
			} catch {
				// Non-fatal warmup failure; real sample calls will capture concrete invocation errors
			}
		}
	}

	let finalStatus: EvalRunStatus = 'completed'
	let batchWallMs: number | null = null
	let enrichedEnv = { ...baseEnvSnapshot }
	let resumeStats: { reused: number; executed: number } | undefined

	if (mode === 'batch') {
		const batchStart = performance.now()
		const batchStats = await runBatchTrack({
			runId,
			groupId: options.groupId ?? null,
			datasetDir: bundle.datasetDir,
			traceDir,
			samples,
			adapter: options.adapter,
			invokeConfig,
			glossaryEntries: suiteGlossaryEntries,
			resume: Boolean(existingRun),
			onSampleStart: options.onSampleStart,
			onProgress: options.onProgress,
		})
		const elapsedBatchMs = Number((performance.now() - batchStart).toFixed(3))
		batchWallMs = existingRun
			? Number(
					((existingRun.batchWallMs ?? 0) + (batchStats.executed > 0 ? elapsedBatchMs : 0)).toFixed(
						3,
					),
				)
			: elapsedBatchMs
		if (existingRun) resumeStats = batchStats
	} else {
		const streamSummary = await runStreamingTrack({
			runId,
			groupId: options.groupId ?? null,
			datasetDir: bundle.datasetDir,
			traceDir,
			samples,
			adapter: options.adapter,
			invokeConfig,
			glossaryEntries: suiteGlossaryEntries,
			resume: Boolean(existingRun),
			onSampleStart: options.onSampleStart,
			onProgress: options.onProgress,
		})
		if (existingRun) {
			resumeStats = {
				reused: streamSummary.reused,
				executed: streamSummary.executed,
			}
		}
		enrichedEnv = {
			...enrichedEnv,
			streamConcurrency: resolvedConcurrency,
			loopLag: streamSummary.loopLag,
			totalSentChunks: streamSummary.totalSentChunks,
			totalLateChunks: streamSummary.totalLateChunks,
			lateChunkPct: streamSummary.lateChunkPct,
		}
		if (
			streamSummary.totalSentChunks > 0 &&
			(streamSummary.loopLag.p99Ms > 5.0 || streamSummary.lateChunkPct > 0.02)
		) {
			finalStatus = 'harness_saturated'
		}
	}

	writeFileSync(join(runDir, 'env_snapshot.json'), `${JSON.stringify(enrichedEnv, null, 2)}\n`)
	options.evalDb.updateRunExecutionState(runId, finalStatus, batchWallMs, enrichedEnv)

	const semanticJudgments = options.evalDb.getSemanticJudgmentMap(SEMANTIC_JUDGE_PROMPT_VERSION)
	const audioArbitrations = options.evalDb.getAudioArbitrationMap(AUDIO_ARBITRATION_PROMPT_VERSION)
	const scored = scoreRunFromTraces({
		runId,
		datasetId: bundle.card.datasetId,
		mode,
		traceDir,
		samples,
		capabilities: options.adapter.capabilities,
		batchWallMs,
		hotwords: invokeConfig.hotwords,
		semanticJudgments,
		semanticPromptVersion: SEMANTIC_JUDGE_PROMPT_VERSION,
		audioArbitrations,
	})
	const samplesById = new Map(samples.map((s) => [s.sampleId, s]))
	const runDims = computeRunDimensions({
		runId,
		sampleScores: scored.sampleScores,
		samplesById,
		normalizerVersion: scored.normalizerVersion,
		semanticPromptVersion: SEMANTIC_JUDGE_PROMPT_VERSION,
	})
	options.evalDb.replaceRunScores(
		runId,
		scored.normalizerVersion,
		scored.sampleScores,
		scored.sliceAggregates,
		undefined,
		runDims,
	)

	const updatedRun = options.evalDb.getRun(runId) ?? initialRun
	return {
		run: updatedRun,
		scored,
		...(resumeStats ? { resumeStats } : {}),
	}
}

export function rescoreExistingRun(options: {
	datasetsRoot: string | readonly string[] | readonly SuiteSourceInput[]
	runsRoot?: string
	evalDb: EvalDatabase
	runId: string
	audioArbModel?: string
}): ScoredRunOutput {
	const run = options.evalDb.getRun(options.runId)
	if (!run) {
		throw new Error(`Run '${options.runId}' not found in eval.sqlite`)
	}
	const bundle = loadDatasetBundle(options.datasetsRoot, run.datasetId)
	if (options.evalDb.getDatasetManifestSha256(bundle.card.datasetId) !== bundle.manifestSha256) {
		options.evalDb.upsertDataset(
			bundle.card,
			join(bundle.datasetDir, bundle.card.manifestFile || 'manifest.jsonl'),
			bundle.samples,
		)
	}
	const { samples, selectedSamplesSha256 } = selectDatasetSamples(bundle, run.selector)

	const providerRow = options.evalDb.db
		.query<{ capabilities_json: string }, [string]>(
			'SELECT capabilities_json FROM providers WHERE provider_id = ?',
		)
		.get(run.providerId)
	const capabilities = providerRow
		? JSON.parse(providerRow.capabilities_json)
		: {
				supportsBatch: true,
				supportsStreaming: false,
				supportsPartials: false,
				supportsWordTimestamps: false,
				supportsContextualBiasing: false,
				outputsFormattedText: true,
			}

	const semanticJudgments = options.evalDb.getSemanticJudgmentMap(SEMANTIC_JUDGE_PROMPT_VERSION)
	const audioArbitrations = options.evalDb.getAudioArbitrationMap(AUDIO_ARBITRATION_PROMPT_VERSION)
	const effectiveTraceDir = options.runsRoot
		? resolveRunTraceDir(run.traceDir, options.runsRoot, run.runId)
		: run.traceDir
	const scored = scoreRunFromTraces({
		runId: run.runId,
		datasetId: run.datasetId,
		mode: run.mode,
		traceDir: effectiveTraceDir,
		samples,
		capabilities,
		batchWallMs: run.batchWallMs,
		hotwords: run.invokeConfig.hotwords,
		semanticJudgments,
		semanticPromptVersion: SEMANTIC_JUDGE_PROMPT_VERSION,
		audioArbitrations,
		audioArbModel: options.audioArbModel,
	})
	const samplesById = new Map(samples.map((s) => [s.sampleId, s]))
	const runDims = computeRunDimensions({
		runId: run.runId,
		sampleScores: scored.sampleScores,
		samplesById,
		normalizerVersion: scored.normalizerVersion,
		semanticPromptVersion: SEMANTIC_JUDGE_PROMPT_VERSION,
	})
	options.evalDb.replaceRunScores(
		run.runId,
		scored.normalizerVersion,
		scored.sampleScores,
		scored.sliceAggregates,
		selectedSamplesSha256,
		runDims,
	)
	return scored
}

export function resolveBatchSampleTimeoutMs(
	configuredTimeoutMs: number,
	audioDurationMs: number,
): number {
	if (configuredTimeoutMs < 10_000) return configuredTimeoutMs
	return Math.max(configuredTimeoutMs, Math.ceil(audioDurationMs * 0.6) + 60_000)
}

interface HotwordExecutionBucket {
	bucketKey: string
	hotwords: string[] | undefined
	items: Array<{ sample: ManifestSample; orderIndex: number }>
}

function groupSamplesByHotwordBucket(
	samples: readonly ManifestSample[],
	hotwords: readonly string[] | undefined,
	entries: readonly SuiteGlossaryEntry[] | undefined,
): HotwordExecutionBucket[] {
	const buckets = new Map<string, HotwordExecutionBucket>()
	for (let i = 0; i < samples.length; i++) {
		const sample = samples[i]
		if (!sample) continue
		const resolved = resolveSampleHotwords({ sample, hotwords, entries })
		const existing = buckets.get(resolved.bucketKey)
		if (existing) {
			existing.items.push({ sample, orderIndex: i + 1 })
		} else {
			buckets.set(resolved.bucketKey, {
				bucketKey: resolved.bucketKey,
				hotwords: resolved.hotwords.length > 0 ? resolved.hotwords : undefined,
				items: [{ sample, orderIndex: i + 1 }],
			})
		}
	}
	return [...buckets.values()]
}

async function runBatchTrack(params: {
	runId: string
	groupId: string | null
	datasetDir: string
	traceDir: string
	samples: readonly ManifestSample[]
	adapter: AsrModelAdapter
	invokeConfig: EvalInvokeConfig
	glossaryEntries?: readonly SuiteGlossaryEntry[]
	resume?: boolean
	onSampleStart?: (ev: SampleStartEvent) => void
	onProgress?: (ev: SampleProgressEvent) => void
}): Promise<{ reused: number; executed: number }> {
	const concurrency = Math.max(1, params.invokeConfig.concurrency ?? 2)
	const timeoutMs = params.invokeConfig.timeoutMs ?? 90_000
	let finished = 0
	let reused = 0
	let executed = 0

	const transcribeBatchFn = params.adapter.transcribeBatch
	if (!transcribeBatchFn) {
		throw new Error(`Adapter '${params.adapter.providerId}' does not implement transcribeBatch`)
	}

	// Run each hotword bucket contiguously so single-slot vocab adapters (e.g. DashScope) never race across languages.
	const buckets = groupSamplesByHotwordBucket(
		params.samples,
		params.invokeConfig.hotwords,
		params.glossaryEntries,
	)

	for (const bucket of buckets) {
		let cursor = 0
		const worker = async () => {
			for (;;) {
				const item = bucket.items[cursor++]
				if (!item) return
				const { sample, orderIndex } = item
				if (params.resume && hasReusableSampleTrace(params.traceDir, 'batch', sample)) {
					reused++
					finished++
					const liveScore = scoreSingleStreamOrBatchSample({
						runId: params.runId,
						mode: 'batch',
						traceDir: params.traceDir,
						sample,
						supportsPartials: false,
					})
					params.onProgress?.({
						runId: params.runId,
						groupId: params.groupId,
						index: finished,
						total: params.samples.length,
						sample,
						callStatus: liveScore.callStatus,
						elapsedMs: 0,
						previewText: liveScore.hypRaw ?? '',
						normErrorRate: liveScore.normErrorRate,
						fmtErrorRate: liveScore.fmtErrorRate,
						ttftMs: null,
						resumed: true,
					})
					continue
				}
				executed++
				const wavPath = join(params.datasetDir, sample.audio.relativePath)
				const wavBytes = new Uint8Array(readFileSync(wavPath))
				const parsed = parseRiffPcm16MonoWav(wavBytes)

				const startedAtIso = new Date().toISOString()
				params.onSampleStart?.({
					runId: params.runId,
					groupId: params.groupId,
					orderIndex,
					total: params.samples.length,
					sample,
					startedAt: startedAtIso,
				})
				const t0 = performance.now()
				const sampleTimeoutMs = resolveBatchSampleTimeoutMs(timeoutMs, parsed.durationMs)
				const controller = new AbortController()
				let timedOut = false
				const timer = setTimeout(() => {
					timedOut = true
					controller.abort()
				}, sampleTimeoutMs)

				let trace: BatchTraceFile
				try {
					const sampleLang =
						params.invokeConfig.forceSampleLocale &&
						!sample.groundTruth.isNonSpeechFixture &&
						sample.groundTruth.language &&
						sample.groundTruth.language !== 'none'
							? sample.groundTruth.language
							: params.invokeConfig.language
					const { hotwords: _unusedHotwords, ...baseConfig } = params.invokeConfig
					const sampleConfig: EvalInvokeConfig = {
						...baseConfig,
						...(sampleLang ? { language: sampleLang } : {}),
						timeoutMs: sampleTimeoutMs,
						...(bucket.hotwords ? { hotwords: bucket.hotwords } : {}),
					}
					const output = await transcribeBatchFn.call(
						params.adapter,
						wavBytes,
						{
							sampleId: sample.sampleId,
							durationMs: sample.audio.durationMs,
							sampleRate: sample.audio.sampleRate,
						},
						sampleConfig,
						controller.signal,
					)
					const elapsed = Number((performance.now() - t0).toFixed(3))
					const hasText = output.text.trim().length > 0
					const callStatus: SampleCallStatus =
						!sample.groundTruth.isNonSpeechFixture && !hasText ? 'empty' : 'ok'
					trace = {
						kind: 'batch_trace',
						sampleId: sample.sampleId,
						startedAtIso,
						wallElapsedMs: elapsed,
						callStatus,
						output,
					}
				} catch (err) {
					const elapsed = Number((performance.now() - t0).toFixed(3))
					const isTimeout = timedOut || (err instanceof DOMException && err.name === 'AbortError')
					trace = {
						kind: 'batch_trace',
						sampleId: sample.sampleId,
						startedAtIso,
						wallElapsedMs: elapsed,
						callStatus: isTimeout ? 'timeout' : 'error',
						errorMessage: err instanceof Error ? err.message : String(err),
					}
				} finally {
					clearTimeout(timer)
				}

				writeFileSync(
					join(params.traceDir, `${sample.sampleId}.batch.json`),
					`${JSON.stringify(trace, null, 2)}\n`,
				)
				finished++
				const liveScore = scoreSingleStreamOrBatchSample({
					runId: params.runId,
					mode: 'batch',
					traceDir: params.traceDir,
					sample,
					supportsPartials: false,
				})
				params.onProgress?.({
					runId: params.runId,
					groupId: params.groupId,
					index: finished,
					total: params.samples.length,
					sample,
					callStatus: trace.callStatus,
					elapsedMs: trace.wallElapsedMs,
					previewText: trace.output?.text ?? '',
					normErrorRate: liveScore.normErrorRate,
					fmtErrorRate: liveScore.fmtErrorRate,
					ttftMs: null,
					errorMessage: trace.errorMessage,
				})
			}
		}

		const poolSize = Math.min(concurrency, bucket.items.length)
		await Promise.all(Array.from({ length: poolSize }, () => worker()))
	}
	return { reused, executed }
}

export function resolveStreamingSampleTimeoutMs(
	configuredTimeoutMs: number,
	audioDurationMs: number,
): number {
	if (configuredTimeoutMs < 10_000) return configuredTimeoutMs
	return Math.max(configuredTimeoutMs, Math.ceil(audioDurationMs * 1.35) + 45_000)
}

async function runStreamingTrack(params: {
	runId: string
	groupId: string | null
	datasetDir: string
	traceDir: string
	samples: readonly ManifestSample[]
	adapter: AsrModelAdapter
	invokeConfig: EvalInvokeConfig
	glossaryEntries?: readonly SuiteGlossaryEntry[]
	resume?: boolean
	onSampleStart?: (ev: SampleStartEvent) => void
	onProgress?: (ev: SampleProgressEvent) => void
}): Promise<{
	loopLag: ReturnType<LoopLagProbe['stop']>
	totalSentChunks: number
	totalLateChunks: number
	lateChunkPct: number
	reused: number
	executed: number
}> {
	const chunkMs = params.invokeConfig.chunkMs ?? 100
	const timeoutMs = params.invokeConfig.timeoutMs ?? 90_000
	const lateThresholdMs = Math.max(10, 0.1 * chunkMs)

	const probe = new LoopLagProbe(2)
	probe.start()

	const openStreamFn = params.adapter.openStreamSession
	if (!openStreamFn) {
		throw new Error(`Adapter '${params.adapter.providerId}' does not implement openStreamSession`)
	}

	const concurrency = Math.max(1, Math.min(8, Math.round(params.invokeConfig.concurrency ?? 1)))
	let totalSentChunks = 0
	let totalLateChunks = 0
	let finished = 0
	let reused = 0
	let executed = 0

	const buckets = groupSamplesByHotwordBucket(
		params.samples,
		params.invokeConfig.hotwords,
		params.glossaryEntries,
	)

	for (const bucket of buckets) {
		let cursor = 0
		const worker = async () => {
			for (;;) {
				const item = bucket.items[cursor++]
				if (!item) return
				const { sample, orderIndex } = item
				if (params.resume && hasReusableSampleTrace(params.traceDir, 'streaming', sample)) {
					reused++
					finished++
					const liveScore = scoreSingleStreamOrBatchSample({
						runId: params.runId,
						mode: 'streaming',
						traceDir: params.traceDir,
						sample,
						supportsPartials: params.adapter.capabilities.supportsPartials,
					})
					params.onProgress?.({
						runId: params.runId,
						groupId: params.groupId,
						index: finished,
						total: params.samples.length,
						sample,
						callStatus: liveScore.callStatus,
						elapsedMs: 0,
						previewText: liveScore.hypRaw ?? '',
						normErrorRate: liveScore.normErrorRate,
						fmtErrorRate: liveScore.fmtErrorRate,
						ttftMs: liveScore.ttftMs,
						resumed: true,
					})
					continue
				}
				executed++
				const wavBytes = new Uint8Array(
					readFileSync(join(params.datasetDir, sample.audio.relativePath)),
				)
				const parsed = parseRiffPcm16MonoWav(wavBytes)
				const tracePath = join(params.traceDir, `${sample.sampleId}.stream.jsonl`)
				writeFileSync(tracePath, '')
				const appendRecord = (rec: StreamTraceRecord) => {
					appendFileSync(tracePath, `${JSON.stringify(rec)}\n`)
				}

				const sampleTimeoutMs = resolveStreamingSampleTimeoutMs(timeoutMs, parsed.durationMs)
				const controller = new AbortController()
				let timedOut = false
				const timer = setTimeout(() => {
					timedOut = true
					controller.abort()
				}, sampleTimeoutMs)

				const sampleStart = performance.now()
				const startedAtIso = new Date().toISOString()
				params.onSampleStart?.({
					runId: params.runId,
					groupId: params.groupId,
					orderIndex,
					total: params.samples.length,
					sample,
					startedAt: startedAtIso,
				})
				let callStatus: SampleCallStatus = 'ok'
				let errorMessage: string | undefined
				let latestText = ''
				let sampleSent = 0
				let sampleLate = 0

				try {
					const streamLang =
						params.invokeConfig.forceSampleLocale &&
						!sample.groundTruth.isNonSpeechFixture &&
						sample.groundTruth.language &&
						sample.groundTruth.language !== 'none'
							? sample.groundTruth.language
							: params.invokeConfig.language
					const { hotwords: _unusedHotwords, ...baseConfig } = params.invokeConfig
					const sampleConfig: EvalInvokeConfig = {
						...baseConfig,
						...(streamLang ? { language: streamLang } : {}),
						...(bucket.hotwords ? { hotwords: bucket.hotwords } : {}),
					}
					const session = await openStreamFn.call(
						params.adapter,
						{
							sampleId: sample.sampleId,
							durationMs: parsed.durationMs,
							sampleRate: parsed.sampleRate,
						},
						sampleConfig,
						controller.signal,
					)

					const t0 = performance.now()
					appendRecord({
						kind: 'session_open',
						sampleId: sample.sampleId,
						t0MonoMs: Number(t0.toFixed(3)),
						sampleRate: parsed.sampleRate,
						chunkMs,
					})

					let recvSeq = 0
					const receiverPromise = (async () => {
						for await (const ev of session.events()) {
							recvSeq++
							latestText = ev.cumulativeText
							if (ev.type === 'error') {
								callStatus = 'error'
								errorMessage = 'Stream error event emitted by provider'
							}
							appendRecord({
								kind: 'event_recv',
								seq: recvSeq,
								recvOffsetMs: Number((ev.receivedAtMonoMs - t0).toFixed(3)),
								eventType: ev.type,
								isFinal: ev.isFinal,
								...(ev.segmentId ? { segmentId: ev.segmentId } : {}),
								cumulativeText: ev.cumulativeText,
								...(ev.words ? { words: ev.words } : {}),
								rawPayload: ev.rawPayload,
							})
						}
					})()

					const bytesPerChunk = Math.floor((parsed.sampleRate * 2 * chunkMs) / 1000)
					const audioChunks: Array<{
						bytes: Uint8Array
						audioEndMs: number
						isTail: boolean
					}> = []
					for (let off = 0; off < parsed.pcmBytes.byteLength; off += bytesPerChunk) {
						const slice = parsed.pcmBytes.subarray(
							off,
							Math.min(parsed.pcmBytes.byteLength, off + bytesPerChunk),
						)
						const endBytes = off + slice.byteLength
						const audioEndMs = Number(((endBytes / (parsed.sampleRate * 2)) * 1000).toFixed(3))
						audioChunks.push({ bytes: slice, audioEndMs, isTail: false })
					}

					const tailChunkCount = Math.ceil(1000 / chunkMs)
					const lastChunk = audioChunks[audioChunks.length - 1]
					const baseAudioEnd = lastChunk ? lastChunk.audioEndMs : 0
					for (let k = 1; k <= tailChunkCount; k++) {
						audioChunks.push({
							bytes: new Uint8Array(bytesPerChunk),
							audioEndMs: Number((baseAudioEnd + k * chunkMs).toFixed(3)),
							isTail: true,
						})
					}

					// Monotonic absolute-time pacing anchored strictly to t0
					for (let seq = 0; seq < audioChunks.length; seq++) {
						if (controller.signal.aborted) break
						const frame = audioChunks[seq]
						if (!frame) continue
						const dueMono = t0 + frame.audioEndMs
						const waitMs = dueMono - performance.now()
						if (waitMs > 0.5) {
							await Bun.sleep(waitMs)
						}
						await session.sendAudioChunk(frame.bytes, seq)
						const sentMono = performance.now()
						const lagMs = Math.max(0, sentMono - dueMono)
						sampleSent++
						if (lagMs > lateThresholdMs) sampleLate++
						appendRecord({
							kind: 'chunk_sent',
							seq,
							audioEndMs: frame.audioEndMs,
							dueOffsetMs: frame.audioEndMs,
							sentOffsetMs: Number((sentMono - t0).toFixed(3)),
							lagMs: Number(lagMs.toFixed(3)),
							isTailSilence: frame.isTail,
						})
					}

					if (timedOut) {
						await session.abort()
						throw new DOMException(
							`Streaming sample timed out after ${sampleTimeoutMs}ms`,
							'AbortError',
						)
					}

					await session.finishAudio()
					appendRecord({
						kind: 'eos_sent',
						sentOffsetMs: Number((performance.now() - t0).toFixed(3)),
					})
					await receiverPromise

					if (callStatus === 'ok' && !sample.groundTruth.isNonSpeechFixture && !latestText.trim()) {
						callStatus = 'empty'
					}
				} catch (err) {
					const isTimeout = timedOut || (err instanceof DOMException && err.name === 'AbortError')
					callStatus = isTimeout ? 'timeout' : 'error'
					errorMessage = err instanceof Error ? err.message : String(err)
				} finally {
					clearTimeout(timer)
				}

				totalSentChunks += sampleSent
				totalLateChunks += sampleLate
				appendRecord({
					kind: 'session_close',
					callStatus,
					...(errorMessage ? { errorMessage } : {}),
					totalSentChunks: sampleSent,
					lateChunks: sampleLate,
				})

				finished++
				const liveScore = scoreSingleStreamOrBatchSample({
					runId: params.runId,
					mode: 'streaming',
					traceDir: params.traceDir,
					sample,
					supportsPartials: params.adapter.capabilities.supportsPartials,
				})
				params.onProgress?.({
					runId: params.runId,
					groupId: params.groupId,
					index: finished,
					total: params.samples.length,
					sample,
					callStatus,
					elapsedMs: Number((performance.now() - sampleStart).toFixed(1)),
					previewText: latestText,
					normErrorRate: liveScore.normErrorRate,
					fmtErrorRate: liveScore.fmtErrorRate,
					ttftMs: liveScore.ttftMs,
					errorMessage,
				})
			}
		}

		const poolSize = Math.min(concurrency, bucket.items.length)
		await Promise.all(Array.from({ length: poolSize }, () => worker()))
	}

	const loopLag = probe.stop()
	const lateChunkPct = totalSentChunks > 0 ? totalLateChunks / totalSentChunks : 0
	return {
		loopLag,
		totalSentChunks,
		totalLateChunks,
		lateChunkPct,
		reused,
		executed,
	}
}
