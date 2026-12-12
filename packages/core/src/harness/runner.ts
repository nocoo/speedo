import { randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
} from '@speedo/shared'
import { parseRiffPcm16MonoWav } from '../audio/wav.ts'
import { loadDatasetBundle, selectDatasetSamples, sha256Hex } from '../dataset/loader.ts'
import type { EvalDatabase } from '../db/eval-db.ts'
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
}

export interface RunEvaluationOptions {
	datasetsRoot: string
	runsRoot: string
	evalDb: EvalDatabase
	adapter: AsrModelAdapter
	mode: EvalMode
	groupId?: string | null
	selector: DatasetRunSelector
	invokeConfig?: EvalInvokeConfig
	skipWarmup?: boolean
	onRunCreated?: (run: EvalRunRecord) => void
	onSampleStart?: (ev: SampleStartEvent) => void
	onProgress?: (ev: SampleProgressEvent) => void
}

export interface RunEvaluationResult {
	run: EvalRunRecord
	scored: ScoredRunOutput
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
		...(options.invokeConfig?.hotwords ? { hotwords: options.invokeConfig.hotwords } : {}),
		...(options.invokeConfig?.hotwordSource
			? { hotwordSource: options.invokeConfig.hotwordSource }
			: {}),
		...(options.invokeConfig?.enableItn !== undefined
			? { enableItn: options.invokeConfig.enableItn }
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

	const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
	const runId = `run_${stamp}_${randomBytes(3).toString('hex')}`
	const runDir = resolve(options.runsRoot, runId)
	const traceDir = join(runDir, 'traces')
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

	const startedAt = new Date().toISOString()
	const initialRun: EvalRunRecord = {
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
	}
	options.evalDb.insertRun(initialRun)
	options.onRunCreated?.(initialRun)

	if (!options.skipWarmup && options.adapter.warmup) {
		const warmupSample =
			samples.find((s) => !s.groundTruth.isNonSpeechFixture && s.audio.durationMs <= 12_000) ??
			samples[0]
		if (warmupSample) {
			const warmupBytes = new Uint8Array(
				readFileSync(join(bundle.datasetDir, warmupSample.audio.relativePath)),
			)
			try {
				await options.adapter.warmup(warmupBytes, invokeConfig)
			} catch {
				// Non-fatal warmup failure; real sample calls will capture concrete invocation errors
			}
		}
	}

	let finalStatus: EvalRunStatus = 'completed'
	let batchWallMs: number | null = null
	let enrichedEnv = { ...baseEnvSnapshot }

	if (mode === 'batch') {
		const batchStart = performance.now()
		await runBatchTrack({
			runId,
			groupId: options.groupId ?? null,
			datasetDir: bundle.datasetDir,
			traceDir,
			samples,
			adapter: options.adapter,
			invokeConfig,
			onSampleStart: options.onSampleStart,
			onProgress: options.onProgress,
		})
		batchWallMs = Number((performance.now() - batchStart).toFixed(3))
	} else {
		const streamSummary = await runStreamingTrack({
			runId,
			groupId: options.groupId ?? null,
			datasetDir: bundle.datasetDir,
			traceDir,
			samples,
			adapter: options.adapter,
			invokeConfig,
			onSampleStart: options.onSampleStart,
			onProgress: options.onProgress,
		})
		enrichedEnv = {
			...enrichedEnv,
			streamConcurrency: resolvedConcurrency,
			loopLag: streamSummary.loopLag,
			totalSentChunks: streamSummary.totalSentChunks,
			totalLateChunks: streamSummary.totalLateChunks,
			lateChunkPct: streamSummary.lateChunkPct,
		}
		if (streamSummary.loopLag.p99Ms > 5.0 || streamSummary.lateChunkPct > 0.02) {
			finalStatus = 'harness_saturated'
		}
	}

	writeFileSync(join(runDir, 'env_snapshot.json'), `${JSON.stringify(enrichedEnv, null, 2)}\n`)
	options.evalDb.updateRunExecutionState(runId, finalStatus, batchWallMs, enrichedEnv)

	const semanticJudgments = options.evalDb.getSemanticJudgmentMap(SEMANTIC_JUDGE_PROMPT_VERSION)
	const scored = scoreRunFromTraces({
		runId,
		mode,
		traceDir,
		samples,
		capabilities: options.adapter.capabilities,
		batchWallMs,
		hotwords: invokeConfig.hotwords,
		semanticJudgments,
		semanticPromptVersion: SEMANTIC_JUDGE_PROMPT_VERSION,
	})
	options.evalDb.replaceRunScores(
		runId,
		scored.normalizerVersion,
		scored.sampleScores,
		scored.sliceAggregates,
	)

	const updatedRun = options.evalDb.getRun(runId) ?? initialRun
	return { run: updatedRun, scored }
}

export function rescoreExistingRun(options: {
	datasetsRoot: string
	evalDb: EvalDatabase
	runId: string
}): ScoredRunOutput {
	const run = options.evalDb.getRun(options.runId)
	if (!run) {
		throw new Error(`Run '${options.runId}' not found in eval.sqlite`)
	}
	const bundle = loadDatasetBundle(options.datasetsRoot, run.datasetId)
	const { samples } = selectDatasetSamples(bundle, run.selector)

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
	const scored = scoreRunFromTraces({
		runId: run.runId,
		mode: run.mode,
		traceDir: run.traceDir,
		samples,
		capabilities,
		batchWallMs: run.batchWallMs,
		hotwords: run.invokeConfig.hotwords,
		semanticJudgments,
		semanticPromptVersion: SEMANTIC_JUDGE_PROMPT_VERSION,
	})
	options.evalDb.replaceRunScores(
		run.runId,
		scored.normalizerVersion,
		scored.sampleScores,
		scored.sliceAggregates,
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

async function runBatchTrack(params: {
	runId: string
	groupId: string | null
	datasetDir: string
	traceDir: string
	samples: readonly ManifestSample[]
	adapter: AsrModelAdapter
	invokeConfig: EvalInvokeConfig
	onSampleStart?: (ev: SampleStartEvent) => void
	onProgress?: (ev: SampleProgressEvent) => void
}): Promise<void> {
	const concurrency = Math.max(1, params.invokeConfig.concurrency ?? 2)
	const timeoutMs = params.invokeConfig.timeoutMs ?? 90_000
	let cursor = 0
	let finished = 0

	const transcribeBatchFn = params.adapter.transcribeBatch
	if (!transcribeBatchFn) {
		throw new Error(`Adapter '${params.adapter.providerId}' does not implement transcribeBatch`)
	}

	const worker = async () => {
		for (;;) {
			const idx = cursor++
			const sample = params.samples[idx]
			if (!sample) return
			const wavPath = join(params.datasetDir, sample.audio.relativePath)
			const wavBytes = new Uint8Array(readFileSync(wavPath))
			const parsed = parseRiffPcm16MonoWav(wavBytes)

			const startedAtIso = new Date().toISOString()
			params.onSampleStart?.({
				runId: params.runId,
				groupId: params.groupId,
				orderIndex: idx + 1,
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
				const sampleConfig: EvalInvokeConfig = {
					...params.invokeConfig,
					timeoutMs: sampleTimeoutMs,
					...(params.invokeConfig.hotwords ? { hotwords: params.invokeConfig.hotwords } : {}),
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

	const poolSize = Math.min(concurrency, params.samples.length)
	await Promise.all(Array.from({ length: poolSize }, () => worker()))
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
	onSampleStart?: (ev: SampleStartEvent) => void
	onProgress?: (ev: SampleProgressEvent) => void
}): Promise<{
	loopLag: ReturnType<LoopLagProbe['stop']>
	totalSentChunks: number
	totalLateChunks: number
	lateChunkPct: number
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
	let cursor = 0
	let finished = 0

	const worker = async () => {
		for (;;) {
			const idx = cursor++
			const sample = params.samples[idx]
			if (!sample) return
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
				orderIndex: idx + 1,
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
				const session = await openStreamFn.call(
					params.adapter,
					{
						sampleId: sample.sampleId,
						durationMs: parsed.durationMs,
						sampleRate: parsed.sampleRate,
					},
					params.invokeConfig,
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
				const audioChunks: Array<{ bytes: Uint8Array; audioEndMs: number; isTail: boolean }> = []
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

	const poolSize = Math.min(concurrency, params.samples.length)
	await Promise.all(Array.from({ length: poolSize }, () => worker()))

	const loopLag = probe.stop()
	const lateChunkPct = totalSentChunks > 0 ? totalLateChunks / totalSentChunks : 0
	return {
		loopLag,
		totalSentChunks,
		totalLateChunks,
		lateChunkPct,
	}
}
