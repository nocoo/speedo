import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type {
	AsrModelAdapter,
	DatasetCard,
	ManifestSample,
	StreamSessionHandle,
} from '@speedo/shared'

import { AzureMaiBatchAdapter } from '../../src/adapters/azure-mai-batch.ts'
import {
	AzureMaiStreamAdapter,
	type StreamSocketLike,
} from '../../src/adapters/azure-mai-stream.ts'
import { GeminiSttAdapter } from '../../src/adapters/gemini-stt.ts'
import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import { sha256Hex } from '../../src/dataset/loader.ts'
import { EvalDatabase } from '../../src/db/eval-db.ts'
import {
	executeEvaluationRun,
	rescoreExistingRun,
	resolveBatchSampleTimeoutMs,
	resolveStreamingSampleTimeoutMs,
} from '../../src/harness/runner.ts'
import { normalizeSpoken } from '../../src/scoring/normalizer.ts'

function makeToneWav(durationMs = 300): Uint8Array {
	const count = Math.floor((16000 * durationMs) / 1000)
	const pcm = new Int16Array(count)
	for (let i = 0; i < count; i++) {
		pcm[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * 8000)
	}
	return buildCanonicalPcm16MonoWav(new Uint8Array(pcm.buffer), 16000)
}

function seedTinyDataset(root: string): {
	datasetsRoot: string
	runsRoot: string
	evalDb: EvalDatabase
} {
	const datasetsRoot = join(root, 'datasets')
	const runsRoot = join(root, 'runs')
	const dsDir = join(datasetsRoot, 'hardening-ds')
	mkdirSync(join(dsDir, 'audio'), { recursive: true })
	mkdirSync(runsRoot, { recursive: true })
	const wav = makeToneWav(200)
	writeFileSync(join(dsDir, 'audio', 's1.wav'), wav)
	const sample: ManifestSample = {
		sampleId: 's1',
		tier: 'tier0_smoke',
		audio: {
			relativePath: 'audio/s1.wav',
			sha256: sha256Hex(wav),
			durationMs: 200,
			sampleRate: 16000,
			speechOnsetMs: 0,
			speechOffsetMs: 200,
		},
		groundTruth: {
			language: 'en',
			refFormatted: 'Hello world.',
			refSpoken: 'hello world',
			entities: [],
			isNonSpeechFixture: false,
		},
		wordAlignments: [],
		tags: {
			slice: 'en_smoke',
			subslice: 's',
			domain: 'general',
			acoustic: 'clean',
			phenomena: [],
			speakerId: 'spk1',
			source: 'unit',
			hasWordAlignments: false,
		},
	}
	const manifest = `${JSON.stringify(sample)}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifest)
	const card: DatasetCard = {
		datasetId: 'hardening-ds',
		name: 'Hardening DS',
		description: 'Unit hardening suite',
		version: '1.0',
		manifestFile: 'manifest.jsonl',
		manifestSha256: sha256Hex(manifest),
		createdAt: '2026-01-01T00:00:00.000Z',
		sampleCount: 1,
		speechSampleCount: 1,
		nonSpeechCount: 0,
		mfaWordAlignedSamples: 0,
		totalDurationMs: 200,
		audioFormat: '16kHz mono PCM16 WAV',
		alignerInfo: 'none',
		tierBreakdown: { tier0_smoke: 1 },
		sliceBreakdown: { en_smoke: 1 },
		languageBreakdown: { en: 1 },
	}
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card))
	const evalDb = new EvalDatabase(join(root, 'eval.sqlite'))
	return { datasetsRoot, runsRoot, evalDb }
}

function makeFakeWs(): {
	socket: StreamSocketLike
	sent: string[]
	closeCount: () => number
	emit: (type: string, event?: { data?: unknown; message?: unknown }) => void
} {
	const listeners = new Map<string, Array<(ev: { data?: unknown; message?: unknown }) => void>>()
	const sent: string[] = []
	let closes = 0
	const socket: StreamSocketLike = {
		readyState: 1,
		send(data) {
			sent.push(data)
		},
		close() {
			closes++
		},
		addEventListener(type, fn) {
			const arr = listeners.get(type) ?? []
			arr.push(fn)
			listeners.set(type, arr)
		},
	}
	return {
		socket,
		sent,
		closeCount: () => closes,
		emit(type, ev = {}) {
			for (const fn of listeners.get(type) ?? []) fn(ev)
		},
	}
}

describe('Phase 0C Core Adapters, Runner & Normalizer Hardening', () => {
	test('AzureMaiBatchAdapter & GeminiSttAdapter enforce warmup timeout aborts', async () => {
		const hangFetch = ((_url: string, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => {
					reject(new DOMException('Aborted', 'AbortError'))
				})
			})) as typeof globalThis.fetch

		const wav = makeToneWav(100)
		const mai = new AzureMaiBatchAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			fetchImpl: hangFetch,
		})
		await expect(mai.warmup(wav, { timeoutMs: 15 })).rejects.toThrow(/Aborted|AbortError/i)

		const gemini = new GeminiSttAdapter({
			providerId: 'gemini-2.5-flash',
			model: 'gemini-2.5-flash',
			apiKey: 'AIza-unit-test',
			fetchImpl: hangFetch,
		})
		await expect(gemini.warmup(wav, { timeoutMs: 15 })).rejects.toThrow(/Aborted|AbortError/i)
	})

	test('AzureMaiStreamAdapter handles post-handshake abort signal and explicit session.abort()', async () => {
		const fake1 = makeFakeWs()
		const adapter1 = new AzureMaiStreamAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			wsFactory: () => fake1.socket,
		})
		const ac1 = new AbortController()
		const sessionPromise1 = adapter1.openStreamSession(
			{ sampleId: 's1', durationMs: 200, sampleRate: 16000 },
			{},
			ac1.signal,
		)
		await Bun.sleep(5)
		fake1.emit('open')
		fake1.emit('message', {
			data: JSON.stringify({ type: 'session.updated' }),
		})
		const session1 = await sessionPromise1
		ac1.abort()
		const drained1: unknown[] = []
		for await (const ev of session1.events()) drained1.push(ev)
		expect(drained1).toEqual([])
		expect(fake1.closeCount()).toBeGreaterThanOrEqual(1)

		const fake2 = makeFakeWs()
		const adapter2 = new AzureMaiStreamAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			wsFactory: () => ({
				...fake2.socket,
				close() {
					throw new Error('socket already closed')
				},
			}),
		})
		const ac2 = new AbortController()
		const sessionPromise2 = adapter2.openStreamSession(
			{ sampleId: 's2', durationMs: 200, sampleRate: 16000 },
			{},
			ac2.signal,
		)
		await Bun.sleep(5)
		fake2.emit('open')
		fake2.emit('message', {
			data: JSON.stringify({ type: 'session.updated' }),
		})
		const session2 = await sessionPromise2
		await session2.abort()
		const drained2: unknown[] = []
		for await (const ev of session2.events()) drained2.push(ev)
		expect(drained2).toEqual([])

		// Mid-stream unexpected socket drop emits error event & sendAudioChunk rejects non-open socket
		let mutableState = 1
		const fake3 = makeFakeWs()
		const adapter3 = new AzureMaiStreamAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			wsFactory: () => ({
				...fake3.socket,
				get readyState() {
					return mutableState
				},
			}),
		})
		const ac3 = new AbortController()
		const sessionPromise3 = adapter3.openStreamSession(
			{ sampleId: 's3', durationMs: 200, sampleRate: 16000 },
			{},
			ac3.signal,
		)
		await Bun.sleep(5)
		fake3.emit('open')
		fake3.emit('message', {
			data: JSON.stringify({ type: 'session.updated' }),
		})
		const session3 = await sessionPromise3
		mutableState = 3
		await expect(session3.sendAudioChunk(new Uint8Array(320), 0)).rejects.toThrow(/not open/i)
		fake3.emit('close')
		const drained3: Array<{ type?: string }> = []
		for await (const ev of session3.events()) drained3.push(ev)
		expect(drained3.some((e) => e.type === 'error')).toBe(true)
	})

	test('executeEvaluationRun & rescoreExistingRun enforce capability guards, empty selector, missing run, and timeouts', async () => {
		const root = mkdtempSync(join(tmpdir(), 'speedo-hardening-'))
		const { datasetsRoot, runsRoot, evalDb } = seedTinyDataset(root)

		try {
			const batchOnly: AsrModelAdapter = {
				providerId: 'batch-only',
				adapterKind: 'test',
				displayName: 'Batch Only',
				modelName: 'b1',
				modelVersion: '1',
				location: 'local',
				capabilities: {
					supportsBatch: true,
					supportsStreaming: false,
					supportsPartials: false,
					supportsDiarization: false,
					supportsWordTimestamps: false,
					supportsContextualBiasing: false,
					outputsFormattedText: true,
					itnToggleable: false,
					supportsCleanMode: false,
					supportsCodeSwitching: true,
					supportsAutoLid: true,
					supportedSampleRates: [16000],
				},
				async transcribeBatch(_wav, _meta, _cfg, signal) {
					return new Promise((_resolve, reject) => {
						signal.addEventListener('abort', () =>
							reject(new DOMException('Aborted', 'AbortError')),
						)
					})
				},
			}

			const streamOnly: AsrModelAdapter = {
				providerId: 'stream-only',
				adapterKind: 'test',
				displayName: 'Stream Only',
				modelName: 's1',
				modelVersion: '1',
				location: 'local',
				capabilities: {
					supportsBatch: false,
					supportsStreaming: true,
					supportsPartials: true,
					supportsDiarization: false,
					supportsWordTimestamps: false,
					supportsContextualBiasing: false,
					outputsFormattedText: true,
					itnToggleable: false,
					supportsCleanMode: false,
					supportsCodeSwitching: true,
					supportsAutoLid: true,
					supportedSampleRates: [16000],
				},
				async openStreamSession(_meta, _cfg, signal): Promise<StreamSessionHandle> {
					return new Promise((_resolve, reject) => {
						signal.addEventListener('abort', () =>
							reject(new DOMException('Aborted', 'AbortError')),
						)
					})
				},
			}

			await expect(
				executeEvaluationRun({
					datasetsRoot,
					runsRoot,
					evalDb,
					adapter: streamOnly,
					mode: 'batch',
					selector: { datasetId: 'hardening-ds' },
					skipWarmup: true,
				}),
			).rejects.toThrow(/does not support batch/)

			await expect(
				executeEvaluationRun({
					datasetsRoot,
					runsRoot,
					evalDb,
					adapter: batchOnly,
					mode: 'streaming',
					selector: { datasetId: 'hardening-ds' },
					skipWarmup: true,
				}),
			).rejects.toThrow(/does not support streaming/)

			await expect(
				executeEvaluationRun({
					datasetsRoot,
					runsRoot,
					evalDb,
					adapter: batchOnly,
					mode: 'batch',
					selector: { datasetId: 'hardening-ds', slices: ['nonexistent'] },
					skipWarmup: true,
				}),
			).rejects.toThrow(/matched 0 samples/)

			const batchTimeoutRun = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter: batchOnly,
				mode: 'batch',
				selector: { datasetId: 'hardening-ds' },
				invokeConfig: { timeoutMs: 15 },
				skipWarmup: true,
			})
			expect(batchTimeoutRun.scored.sampleScores[0]?.callStatus).toBe('timeout')

			const streamTimeoutRun = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter: streamOnly,
				mode: 'streaming',
				selector: { datasetId: 'hardening-ds' },
				invokeConfig: { timeoutMs: 15, chunkMs: 100 },
				skipWarmup: true,
			})
			expect(streamTimeoutRun.scored.sampleScores[0]?.callStatus).toBe('timeout')

			// Regression: mid-stream timeout during chunk pacing must abort & mark timeout, never silently 'ok'
			expect(resolveBatchSampleTimeoutMs(15, 390_000)).toBe(15)
			expect(resolveBatchSampleTimeoutMs(90_000, 30_000)).toBe(90_000)
			expect(resolveBatchSampleTimeoutMs(90_000, 390_400)).toBeGreaterThanOrEqual(294_000)
			expect(resolveStreamingSampleTimeoutMs(15, 160_000)).toBe(15)
			expect(resolveStreamingSampleTimeoutMs(90_000, 15_000)).toBe(90_000)
			expect(resolveStreamingSampleTimeoutMs(90_000, 167_500)).toBeGreaterThanOrEqual(270_000)
			expect(resolveStreamingSampleTimeoutMs(90_000, 390_400)).toBeGreaterThanOrEqual(570_000)

			let midStreamAborted = false
			const midStreamSlowAdapter: AsrModelAdapter = {
				...streamOnly,
				providerId: 'stream-mid-timeout',
				async openStreamSession() {
					return {
						async sendAudioChunk() {},
						async finishAudio() {},
						async abort() {
							midStreamAborted = true
						},
						async *events() {
							yield {
								type: 'partial',
								receivedAtMonoMs: performance.now(),
								cumulativeText: 'partial only',
								isFinal: false,
								rawPayload: {},
							}
						},
					}
				},
			}
			const midStreamTimeoutRun = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter: midStreamSlowAdapter,
				mode: 'streaming',
				selector: { datasetId: 'hardening-ds' },
				invokeConfig: { timeoutMs: 30, chunkMs: 100 },
				skipWarmup: true,
			})
			expect(midStreamAborted).toBe(true)
			expect(midStreamTimeoutRun.scored.sampleScores[0]?.callStatus).toBe('timeout')

			expect(() =>
				rescoreExistingRun({
					datasetsRoot,
					evalDb,
					runId: 'run_does_not_exist',
				}),
			).toThrow(/not found/)

			const rescored = rescoreExistingRun({
				datasetsRoot,
				evalDb,
				runId: batchTimeoutRun.run.runId,
			})
			expect(rescored.sampleScores).toHaveLength(1)
			expect(rescored.sampleScores[0]?.callStatus).toBe('timeout')

			// Resume rejects if dataset manifest / selectedSamplesSha256 changed since initial run
			const dsDir = join(datasetsRoot, 'hardening-ds')
			const driftedSample = {
				...JSON.parse(
					await Bun.file(join(dsDir, 'manifest.jsonl'))
						.text()
						.then((t) => t.trim()),
				),
				groundTruth: {
					language: 'en',
					refFormatted: 'Hello drifted world.',
					refSpoken: 'hello drifted world',
					entities: [],
					isNonSpeechFixture: false,
				},
			}
			const driftedManifest = `${JSON.stringify(driftedSample)}\n`
			writeFileSync(join(dsDir, 'manifest.jsonl'), driftedManifest)
			const prevCard = JSON.parse(await Bun.file(join(dsDir, 'dataset.json')).text()) as DatasetCard
			writeFileSync(
				join(dsDir, 'dataset.json'),
				JSON.stringify({
					...prevCard,
					manifestSha256: sha256Hex(driftedManifest),
				}),
			)
			await expect(
				executeEvaluationRun({
					datasetsRoot,
					runsRoot,
					evalDb,
					adapter: batchOnly,
					mode: 'batch',
					selector: { datasetId: 'hardening-ds' },
					resumeRunId: batchTimeoutRun.run.runId,
					skipWarmup: true,
				}),
			).rejects.toThrow(/does not match current dataset state/i)
		} finally {
			evalDb.close()
			rmSync(root, { recursive: true, force: true })
		}
	})

	test('normalizer handles large integer and decimal readings in Chinese and canonical numerals in English', () => {
		expect(normalizeSpoken('订单号 123456', 'zh')).toBe('订单号一二三四五六')
		expect(normalizeSpoken('金额 123456.5 元', 'zh')).toBe('金额十二万三千四百五十六点五元')
		expect(normalizeSpoken('编号 100000000', 'zh')).toBe('编号一零零零零零零零零')
		expect(normalizeSpoken('Ticket 1,234,567 received', 'en')).toBe('ticket 1234567 received')
		expect(normalizeSpoken('Balance $1,234,567.50', 'en')).toBe('balance 1234567.5 dollars')
	})
})
