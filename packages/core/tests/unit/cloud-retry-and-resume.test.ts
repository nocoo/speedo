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
import { GeminiSttAdapter } from '../../src/adapters/gemini-stt.ts'
import { GeminiTranscribeBatchAdapter } from '../../src/adapters/gemini-transcribe-batch.ts'
import {
	fetchWithRetry,
	isAbortError,
	isRetryableHttpStatus,
	parseRetryAfterMs,
	sleepWithAbort,
} from '../../src/adapters/http-retry.ts'
import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import { runSpeedoCli } from '../../src/cli/commands.ts'
import { sha256Hex } from '../../src/dataset/loader.ts'
import { EvalDatabase } from '../../src/db/eval-db.ts'
import { executeEvaluationRun, hasReusableSampleTrace } from '../../src/harness/runner.ts'

function makeToneWav(durationMs = 300): Uint8Array {
	const count = Math.floor((16000 * durationMs) / 1000)
	const pcm = new Int16Array(count)
	for (let i = 0; i < count; i++) {
		pcm[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * 6000)
	}
	return buildCanonicalPcm16MonoWav(new Uint8Array(pcm.buffer), 16000)
}

function seedTwoSampleDataset(root: string) {
	const datasetsRoot = join(root, 'datasets')
	const runsRoot = join(root, 'runs')
	const dsDir = join(datasetsRoot, 'resume-ds')
	mkdirSync(join(dsDir, 'audio'), { recursive: true })
	const wav = makeToneWav(250)
	writeFileSync(join(dsDir, 'audio/s1.wav'), wav)
	writeFileSync(join(dsDir, 'audio/s2.wav'), wav)
	const hash = sha256Hex(wav)

	const s1: ManifestSample = {
		sampleId: 's1',
		tier: 'tier0_smoke',
		audio: {
			relativePath: 'audio/s1.wav',
			sha256: hash,
			durationMs: 250,
			sampleRate: 16000,
			speechOnsetMs: 0,
			speechOffsetMs: 250,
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
			slice: 'en_clean',
			subslice: 'sub1',
			domain: 'general',
			acoustic: 'clean',
			phenomena: [],
			speakerId: 'spk1',
			source: 'unit',
			hasWordAlignments: false,
		},
	}
	const s2: ManifestSample = {
		sampleId: 's2',
		tier: 'tier0_smoke',
		audio: {
			relativePath: 'audio/s2.wav',
			sha256: hash,
			durationMs: 250,
			sampleRate: 16000,
			speechOnsetMs: 0,
			speechOffsetMs: 250,
		},
		groundTruth: {
			language: 'en',
			refFormatted: 'Second clip.',
			refSpoken: 'second clip',
			entities: [],
			isNonSpeechFixture: false,
		},
		wordAlignments: [],
		tags: {
			slice: 'en_clean',
			subslice: 'sub1',
			domain: 'general',
			acoustic: 'clean',
			phenomena: [],
			speakerId: 'spk1',
			source: 'unit',
			hasWordAlignments: false,
		},
	}
	const samples: [ManifestSample, ManifestSample] = [s1, s2]

	const manifestText = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	const card: DatasetCard = {
		datasetId: 'resume-ds',
		name: 'Resume Unit Dataset',
		version: '1.0.0',
		description: 'Two-sample fixture for resume tests',
		manifestFile: 'manifest.jsonl',
		manifestSha256: sha256Hex(manifestText),
		createdAt: '2026-12-12T00:00:00.000Z',
		sampleCount: 2,
		speechSampleCount: 2,
		nonSpeechCount: 0,
		mfaWordAlignedSamples: 0,
		totalDurationMs: 500,
		audioFormat: '16kHz mono PCM16 WAV',
		alignerInfo: 'none',
		tierBreakdown: { tier0_smoke: 2 },
		sliceBreakdown: { en_clean: 2 },
		languageBreakdown: { en: 2 },
	}
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card))
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifestText)
	writeFileSync(
		join(datasetsRoot, 'catalog.json'),
		JSON.stringify({
			version: 1,
			updatedAt: card.createdAt,
			datasets: [
				{
					datasetId: card.datasetId,
					name: card.name,
					version: card.version,
					description: card.description,
					relativeDir: 'resume-ds',
					sampleCount: 2,
					totalDurationMs: 500,
					tiers: { tier0_smoke: 2 },
					slices: { en_clean: 2 },
					languages: { en: 2 },
					createdAt: card.createdAt,
				},
			],
		}),
	)
	const evalDb = new EvalDatabase(join(root, 'eval.sqlite'))
	return { datasetsRoot, runsRoot, evalDb, samples }
}

describe('P0 Cloud HTTP Retry, Token Refresh & Sample-Level Resume (TDD)', () => {
	test('http-retry helpers parse Retry-After, retry 429/5xx/network, refresh 401, and honor AbortSignal', async () => {
		expect(isRetryableHttpStatus(429)).toBe(true)
		expect(isRetryableHttpStatus(503)).toBe(true)
		expect(isRetryableHttpStatus(400)).toBe(false)
		expect(parseRetryAfterMs(null)).toBeNull()
		expect(parseRetryAfterMs('  ')).toBeNull()
		expect(parseRetryAfterMs('2.5')).toBe(2500)
		expect(parseRetryAfterMs('not-a-date')).toBeNull()
		const baseNow = Date.parse('2026-12-12T10:00:00.000Z')
		expect(parseRetryAfterMs('Sat, 12 Dec 2026 10:00:04 GMT', baseNow)).toBe(4000)

		expect(isAbortError(new DOMException('Aborted', 'AbortError'))).toBe(true)
		const namedErr = new Error('aborted')
		namedErr.name = 'AbortError'
		expect(isAbortError(namedErr)).toBe(true)
		expect(isAbortError(new Error('network'))).toBe(false)

		await sleepWithAbort(0)
		await sleepWithAbort(5)
		const aborted = new AbortController()
		aborted.abort()
		await expect(sleepWithAbort(50, aborted.signal)).rejects.toThrow(/Aborted/i)

		const midAbort = new AbortController()
		setTimeout(() => midAbort.abort(), 5)
		await expect(sleepWithAbort(200, midAbort.signal)).rejects.toThrow(/Aborted/i)

		const sleeps: number[] = []
		let calls = 0
		const res = await fetchWithRetry(
			async () => {
				calls++
				if (calls === 1) {
					return new Response('rate limited', { status: 429, headers: { 'Retry-After': '1.5' } })
				}
				if (calls === 2) {
					throw new Error('ECONNRESET transient')
				}
				return new Response('ok', { status: 200 })
			},
			{
				maxAttempts: 4,
				baseDelayMs: 100,
				maxDelayMs: 5000,
				randomFn: () => 0.5,
				sleepFn: async (ms) => {
					sleeps.push(ms)
				},
			},
		)
		expect(res.status).toBe(200)
		expect(calls).toBe(3)
		expect(sleeps).toEqual([1500, 200])

		// Exhausted retries return the final 429 response
		let exhaustedCalls = 0
		const exhausted = await fetchWithRetry(
			async () => {
				exhaustedCalls++
				return new Response('still 429', { status: 429 })
			},
			{
				maxAttempts: 2,
				baseDelayMs: 10,
				sleepFn: async () => {},
			},
		)
		expect(exhausted.status).toBe(429)
		expect(exhaustedCalls).toBe(2)

		// 401 refresh callback hook in fetchWithRetry
		let authRefreshCalls = 0
		let authAttempt = 0
		const authRes = await fetchWithRetry(
			async () => {
				authAttempt++
				if (authAttempt === 1) return new Response('unauthorized', { status: 401 })
				return new Response('ok', { status: 200 })
			},
			{
				maxAttempts: 3,
				baseDelayMs: 5,
				sleepFn: async () => {},
				onAuthExpired: () => {
					authRefreshCalls++
				},
			},
		)
		expect(authRes.status).toBe(200)
		expect(authRefreshCalls).toBe(1)

		// Exhausted network errors throw
		await expect(
			fetchWithRetry(
				async () => {
					throw new Error('socket closed')
				},
				{ maxAttempts: 2, baseDelayMs: 10, sleepFn: async () => {} },
			),
		).rejects.toThrow('socket closed')
	})

	test('cloud Batch adapters retry 429/503 and AzureMaiBatchAdapter routes via Larky with api-key header', async () => {
		const wav = makeToneWav(120)
		const seenUrls: string[] = []
		const apiKeyHeaders: string[] = []
		let azCalls = 0
		const mai2 = new AzureMaiBatchAdapter({
			providerId: 'azure-mai-2',
			model: 'MAI-Transcribe-2',
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			retryOptions: { maxAttempts: 4, baseDelayMs: 5, sleepFn: async () => {} },
			fetchImpl: (async (url: string, init?: RequestInit) => {
				azCalls++
				seenUrls.push(String(url))
				expect(init?.redirect).toBe('manual')
				const h = (init?.headers as Record<string, string>)?.['api-key'] ?? ''
				apiKeyHeaders.push(h)
				if (azCalls === 1)
					return new Response('throttled', { status: 429, headers: { 'Retry-After': '0' } })
				return Response.json({ combinedPhrases: [{ text: 'hello recovered' }] })
			}) as unknown as typeof globalThis.fetch,
		})
		const azOut = await mai2.transcribeBatch(
			wav,
			{ sampleId: 's1', durationMs: 120, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		expect(azOut.text).toBe('hello recovered')
		expect(seenUrls).toEqual([
			'https://larky.example.com/mai/speechtotext/transcriptions:transcribe?api-version=2025-10-15',
			'https://larky.example.com/mai/speechtotext/transcriptions:transcribe?api-version=2025-10-15',
		])
		expect(apiKeyHeaders).toEqual(['lky_test_secret', 'lky_test_secret'])

		// Rejects missing API key and disallowed URL
		const noKeyMai = new AzureMaiBatchAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: '',
		})
		await expect(
			noKeyMai.transcribeBatch(
				wav,
				{ sampleId: 's1', durationMs: 120, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/Larky API key is not configured/)

		const badUrlMai = new AzureMaiBatchAdapter({
			baseUrl: 'http://169.254.169.254/latest',
			apiKey: 'lky_test_secret',
		})
		await expect(
			badUrlMai.transcribeBatch(
				wav,
				{ sampleId: 's1', durationMs: 120, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/Invalid or unconfigured Larky MAI gateway URL/)

		// Error message uses actual modelName (MAI-Transcribe-2, not hardcoded 2.5)
		const mai2Err = new AzureMaiBatchAdapter({
			providerId: 'azure-mai-2',
			model: 'MAI-Transcribe-2',
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			retryOptions: { maxAttempts: 1, baseDelayMs: 5, sleepFn: async () => {} },
			fetchImpl: (async () =>
				new Response('bad req', { status: 400 })) as unknown as typeof globalThis.fetch,
		})
		await expect(
			mai2Err.transcribeBatch(
				wav,
				{ sampleId: 's1', durationMs: 120, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/MAI-Transcribe-2 HTTP 400/)

		// GeminiTranscribeBatchAdapter retries 429 -> 200
		let gtCalls = 0
		const gt = new GeminiTranscribeBatchAdapter({
			providerId: 'gemini-transcribe-1',
			model: 'gemini-transcribe-1',
			apiKey: 'AIza-test',
			retryOptions: { maxAttempts: 3, baseDelayMs: 5, sleepFn: async () => {} },
			fetchImpl: (async () => {
				gtCalls++
				if (gtCalls === 1) return new Response('quota', { status: 429 })
				return Response.json({
					candidates: [{ content: { parts: [{ audioTranscription: { text: 'gemini ok' } }] } }],
				})
			}) as unknown as typeof globalThis.fetch,
		})
		const gtOut = await gt.transcribeBatch(
			wav,
			{ sampleId: 's1', durationMs: 120, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		expect(gtOut.text).toBe('gemini ok')
		expect(gtCalls).toBe(2)

		// GeminiSttAdapter retries 503 -> 200
		let gsCalls = 0
		const gs = new GeminiSttAdapter({
			providerId: 'gemini-2.5-flash',
			model: 'gemini-2.5-flash',
			apiKey: 'AIza-test',
			retryOptions: { maxAttempts: 3, baseDelayMs: 5, sleepFn: async () => {} },
			fetchImpl: (async () => {
				gsCalls++
				if (gsCalls === 1) return new Response('unavailable', { status: 503 })
				return Response.json({
					candidates: [{ content: { parts: [{ text: 'stt ok' }] } }],
				})
			}) as unknown as typeof globalThis.fetch,
		})
		const gsOut = await gs.transcribeBatch(
			wav,
			{ sampleId: 's1', durationMs: 120, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		expect(gsOut.text).toBe('stt ok')
		expect(gsCalls).toBe(2)
	})

	test('executeEvaluationRun resumeRunId & CLI --resume skip OK traces and retry only failed samples (Batch & Streaming)', async () => {
		const root = mkdtempSync(join(tmpdir(), 'speedo-resume-'))
		const { datasetsRoot, runsRoot, evalDb, samples } = seedTwoSampleDataset(root)
		try {
			let failS2Once = true
			const batchCalls: string[] = []
			const flakyBatchAdapter: AsrModelAdapter = {
				providerId: 'flaky-batch',
				adapterKind: 'test',
				displayName: 'Flaky Batch',
				modelName: 'flaky-1',
				modelVersion: '1.0',
				location: 'cloud',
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
				async transcribeBatch(_wav, meta) {
					batchCalls.push(meta.sampleId)
					if (meta.sampleId === 's2' && failS2Once) {
						failS2Once = false
						throw new Error('HTTP 429 simulated failure')
					}
					return { text: meta.sampleId === 's1' ? 'Hello world.' : 'Second clip.', rawPayload: {} }
				},
			}

			const first = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter: flakyBatchAdapter,
				mode: 'batch',
				selector: { datasetId: 'resume-ds' },
				invokeConfig: { concurrency: 1 },
				skipWarmup: true,
			})
			expect(first.scored.sampleScores.find((s) => s.sampleId === 's1')?.callStatus).toBe('ok')
			expect(first.scored.sampleScores.find((s) => s.sampleId === 's2')?.callStatus).toBe('error')
			const [s1, s2] = samples
			expect(hasReusableSampleTrace(first.run.traceDir, 'batch', s1)).toBe(true)
			expect(hasReusableSampleTrace(first.run.traceDir, 'batch', s2)).toBe(false)

			batchCalls.length = 0
			const resumed = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter: flakyBatchAdapter,
				mode: 'batch',
				selector: { datasetId: 'resume-ds' },
				resumeRunId: first.run.runId,
				invokeConfig: { concurrency: 1 },
				skipWarmup: true,
			})
			expect(resumed.run.runId).toBe(first.run.runId)
			expect(resumed.resumeStats).toEqual({ reused: 1, executed: 1 })
			expect(batchCalls).toEqual(['s2'])
			expect(resumed.scored.sampleScores.every((s) => s.callStatus === 'ok')).toBe(true)

			// Validation guards on bad resume target & malformed / non-speech traces
			writeFileSync(join(first.run.traceDir, 'corrupt.batch.json'), '{not-json')
			expect(
				hasReusableSampleTrace(first.run.traceDir, 'batch', {
					...s1,
					sampleId: 'corrupt',
				}),
			).toBe(false)
			writeFileSync(
				join(first.run.traceDir, 'nonspeech.batch.json'),
				JSON.stringify({ callStatus: 'empty', text: '' }),
			)
			expect(
				hasReusableSampleTrace(first.run.traceDir, 'batch', {
					...s1,
					sampleId: 'nonspeech',
					groundTruth: { ...s1.groundTruth, isNonSpeechFixture: true },
				}),
			).toBe(true)
			expect(
				hasReusableSampleTrace(first.run.traceDir, 'batch', {
					...s1,
					sampleId: 'missing-file',
				}),
			).toBe(false)

			await expect(
				executeEvaluationRun({
					datasetsRoot,
					runsRoot,
					evalDb,
					adapter: flakyBatchAdapter,
					mode: 'batch',
					selector: { datasetId: 'resume-ds' },
					resumeRunId: 'run_missing',
					skipWarmup: true,
				}),
			).rejects.toThrow(/not found/)
			await expect(
				executeEvaluationRun({
					datasetsRoot,
					runsRoot,
					evalDb,
					adapter: { ...flakyBatchAdapter, providerId: 'other-provider' },
					mode: 'batch',
					selector: { datasetId: 'resume-ds' },
					resumeRunId: first.run.runId,
					skipWarmup: true,
				}),
			).rejects.toThrow(/belongs to provider/)
			await expect(
				executeEvaluationRun({
					datasetsRoot,
					runsRoot,
					evalDb,
					adapter: {
						...flakyBatchAdapter,
						capabilities: { ...flakyBatchAdapter.capabilities, supportsStreaming: true },
						async openStreamSession(): Promise<StreamSessionHandle> {
							throw new Error('should not be called')
						},
					},
					mode: 'streaming',
					selector: { datasetId: 'resume-ds' },
					resumeRunId: first.run.runId,
					skipWarmup: true,
				}),
			).rejects.toThrow(/does not match requested/)

			// Streaming resume skips s1 and re-runs failed s2
			let failStreamS2 = true
			const streamCalls: string[] = []
			const flakyStreamAdapter: AsrModelAdapter = {
				...flakyBatchAdapter,
				providerId: 'flaky-stream',
				capabilities: {
					...flakyBatchAdapter.capabilities,
					supportsBatch: false,
					supportsStreaming: true,
					supportsPartials: true,
				},
				transcribeBatch: undefined,
				async openStreamSession(meta): Promise<StreamSessionHandle> {
					streamCalls.push(meta.sampleId)
					if (meta.sampleId === 's2' && failStreamS2) {
						failStreamS2 = false
						throw new Error('WS handshake 503')
					}
					return {
						async sendAudioChunk() {},
						async finishAudio() {},
						async abort() {},
						async *events() {
							yield {
								type: 'final',
								receivedAtMonoMs: performance.now(),
								cumulativeText: meta.sampleId === 's1' ? 'Hello world.' : 'Second clip.',
								isFinal: true,
								rawPayload: {},
							}
						},
					}
				},
			}

			const firstStream = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter: flakyStreamAdapter,
				mode: 'streaming',
				selector: { datasetId: 'resume-ds' },
				invokeConfig: { concurrency: 1, chunkMs: 100 },
				skipWarmup: true,
			})
			expect(hasReusableSampleTrace(firstStream.run.traceDir, 'streaming', s1)).toBe(true)
			expect(hasReusableSampleTrace(firstStream.run.traceDir, 'streaming', s2)).toBe(false)
			writeFileSync(join(firstStream.run.traceDir, 'corrupt.stream.jsonl'), '{bad')
			expect(
				hasReusableSampleTrace(firstStream.run.traceDir, 'streaming', {
					...s1,
					sampleId: 'corrupt',
				}),
			).toBe(false)
			writeFileSync(
				join(firstStream.run.traceDir, 'empty.stream.jsonl'),
				`${JSON.stringify({ kind: 'session_close', callStatus: 'empty' })}\n`,
			)
			expect(
				hasReusableSampleTrace(firstStream.run.traceDir, 'streaming', {
					...s1,
					sampleId: 'empty',
					groundTruth: { ...s1.groundTruth, isNonSpeechFixture: true },
				}),
			).toBe(true)
			expect(
				hasReusableSampleTrace(firstStream.run.traceDir, 'streaming', {
					...s1,
					sampleId: 'missing-stream',
				}),
			).toBe(false)

			streamCalls.length = 0
			const resumedStream = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter: flakyStreamAdapter,
				mode: 'streaming',
				selector: { datasetId: 'resume-ds' },
				resumeRunId: firstStream.run.runId,
				invokeConfig: { concurrency: 1, chunkMs: 100 },
				skipWarmup: true,
			})
			expect(resumedStream.resumeStats).toEqual({ reused: 1, executed: 1 })
			expect(streamCalls).toEqual(['s2'])
			expect(resumedStream.scored.sampleScores.every((s) => s.callStatus === 'ok')).toBe(true)

			// CLI --resume round-trip in mock mode (isolated via dataDir)
			const cliOut1: string[] = []
			await runSpeedoCli(
				['run', '--provider', 'azure-mai-2.5', '--dataset', 'resume-ds', '--json'],
				{
					dataDir: root,
					builtinSuitesDir: datasetsRoot,
					rosoDbPath: join(root, 'missing-roso.sqlite'),
					larkyConfigPath: join(root, 'missing-speedo.env'),
					env: { SPEEDO_MOCK_PROVIDERS: '1' },
					write: (s) => cliOut1.push(s),
				},
			)
			const run1Obj = JSON.parse(cliOut1.join('\n')).run as { runId: string; traceDir: string }
			const run1 = run1Obj.runId
			// Mark s1 trace as OK while leaving s2 empty so CLI --resume reuses s1 and re-runs s2
			writeFileSync(
				join(run1Obj.traceDir, 's1.batch.json'),
				JSON.stringify({
					kind: 'batch_trace',
					sampleId: 's1',
					startedAtIso: '2026-12-12T00:00:00.000Z',
					wallElapsedMs: 12,
					callStatus: 'ok',
					output: { text: 'Hello world.' },
				}),
			)
			const cliOut2: string[] = []
			await runSpeedoCli(['run', '--resume', run1, '--json'], {
				dataDir: root,
				builtinSuitesDir: datasetsRoot,
				rosoDbPath: join(root, 'missing-roso.sqlite'),
				larkyConfigPath: join(root, 'missing-speedo.env'),
				env: { SPEEDO_MOCK_PROVIDERS: '1' },
				write: (s) => cliOut2.push(s),
			})
			const resumedCli = JSON.parse(cliOut2.join('\n'))
			expect(resumedCli.run.runId).toBe(run1)
			expect(resumedCli.resumeStats).toEqual({ reused: 1, executed: 1 })

			// Also test non-JSON CLI resume output path & missing resume target error
			const cliOut3: string[] = []
			await runSpeedoCli(['run', '--resume', run1], {
				dataDir: root,
				builtinSuitesDir: datasetsRoot,
				rosoDbPath: join(root, 'missing-roso.sqlite'),
				larkyConfigPath: join(root, 'missing-speedo.env'),
				env: { SPEEDO_MOCK_PROVIDERS: '1' },
				write: (s) => cliOut3.push(s),
			})
			expect(cliOut3.some((l) => l.includes('reused=1, executed=1'))).toBe(true)
			expect(cliOut3.some((l) => l.includes('REUSED'))).toBe(true)
			await expect(
				runSpeedoCli(['run', '--resume', 'run_nonexistent'], {
					dataDir: root,
					builtinSuitesDir: datasetsRoot,
					rosoDbPath: join(root, 'missing-roso.sqlite'),
					larkyConfigPath: join(root, 'missing-speedo.env'),
					env: { SPEEDO_MOCK_PROVIDERS: '1' },
					write: () => {},
				}),
			).rejects.toThrow(/not found/)
		} finally {
			evalDb.close()
			rmSync(root, { recursive: true, force: true })
		}
	})
})
