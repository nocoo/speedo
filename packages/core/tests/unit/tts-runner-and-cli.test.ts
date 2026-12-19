import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { TtsDatasetCard, TtsManifestSample } from '@speedo/shared'

import { buildPcm16Wav, parseNativeRiffWav } from '../../src/audio/wav.ts'
import { runSpeedoCli } from '../../src/cli/commands.ts'
import {
	parseEnvTtsSuitePaths,
	resolveBuiltinTtsSuitesDir,
	resolveTtsRunArtifactDir,
} from '../../src/config/paths.ts'
import { AppSettingsStore, EvalDatabase, sha256Hex } from '../../src/index.ts'
import {
	estimateTtsTokens,
	fetchKiwyVoices,
	KiwyTtsAdapter,
} from '../../src/tts/adapters/kiwy-tts.ts'
import { MockTtsAdapter } from '../../src/tts/adapters/mock-tts.ts'
import {
	listTtsProviderDescriptors,
	listTtsVoicesForProvider,
	probeTtsProviderConnection,
	resolveKiwyTtsBaseUrl,
	resolveTtsProviderAdapter,
} from '../../src/tts/adapters/registry.ts'
import {
	buildActiveTtsSuiteSources,
	loadTtsDatasetBundle,
	loadTtsDatasetCatalog,
	loadTtsDatasetCatalogFromSources,
	resolveTtsSuiteSourceRoot,
	selectTtsDatasetSamples,
} from '../../src/tts/dataset/loader.ts'
import {
	isDualSttAmbiguous,
	runFrozenSttRoundTrip,
	selectFrozenSttModels,
} from '../../src/tts/harness/frozen-stt.ts'
import {
	executeTtsEvaluationRun,
	rescoreAllTtsRuns,
	rescoreTtsRun,
} from '../../src/tts/harness/runner.ts'

const cleanupDirs: string[] = []
const REPO_TTS_SUITES_DIR = resolve(import.meta.dir, '../../../../tts-suites')

afterEach(() => {
	for (;;) {
		const dir = cleanupDirs.pop()
		if (!dir) break
		rmSync(dir, { recursive: true, force: true })
	}
})

function makeTempDir(prefix = 'speedo-tts-unit-'): string {
	const dir = mkdtempSync(join(tmpdir(), prefix))
	cleanupDirs.push(dir)
	return dir
}

function makeTestWav(durationMs = 600, sampleRate = 44100): Uint8Array {
	const count = Math.round((durationMs / 1000) * sampleRate)
	const samples = new Float32Array(count)
	for (let i = 0; i < count; i++) {
		samples[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / sampleRate)
	}
	return buildPcm16Wav(samples, sampleRate)
}

function createExternalTtsSuiteDir(root: string, datasetId = 'ext-tts-v1'): string {
	const dsDir = join(root, 'tts-suites', datasetId)
	mkdirSync(dsDir, { recursive: true })
	const samples: TtsManifestSample[] = [
		{
			sampleId: 'ext_zh_1',
			text: '你好，这是一条外部扩展集测试用例。',
			language: 'zh',
			slice: 'clean_zh',
			expectedSpeakers: 1,
			tags: ['ext'],
		},
		{
			sampleId: 'ext_en_2',
			text: 'External dataset second sample for filtering.',
			language: 'en',
			slice: 'clean_en',
			expectedSpeakers: 2,
			speakers: [
				{ speakerTag: 'Host', text: 'External dataset second' },
				{ speakerTag: 'Oracle', text: 'sample for filtering.' },
			],
			tags: ['ext', 'duo'],
		},
	]
	const manifestRaw = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifestRaw)
	const sha = sha256Hex(Buffer.from(manifestRaw, 'utf8'))
	const card: TtsDatasetCard = {
		datasetId,
		name: 'External TTS Suite',
		version: '1.0.0',
		description: 'Test external suite',
		manifestFile: 'manifest.jsonl',
		manifestSha256: sha,
		sampleCount: samples.length,
		sliceBreakdown: { clean_zh: 1, clean_en: 1 },
		languageBreakdown: { zh: 1, en: 1 },
		createdAt: '2026-12-15T00:00:00.000Z',
	}
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card, null, 2))
	return dsDir
}

describe('paths & built-in TTS suites + multi-source loader', () => {
	test('resolves builtin tts-suites path, env paths, and run artifact fallback', () => {
		const tmp = makeTempDir()
		expect(resolveBuiltinTtsSuitesDir({}, REPO_TTS_SUITES_DIR)).toBe(REPO_TTS_SUITES_DIR)
		expect(resolveBuiltinTtsSuitesDir({}, null)).toBeNull()
		expect(resolveBuiltinTtsSuitesDir({}, '   ')).toBeNull()
		expect(
			resolveBuiltinTtsSuitesDir({ SPEEDO_BUILTIN_TTS_SUITES_DIR: '~/custom-tts' }, undefined, tmp),
		).toBe(join(tmp, 'custom-tts'))
		expect(
			resolveBuiltinTtsSuitesDir({ SPEEDO_BUILTIN_TTS_SUITES_DIR: '  ' }, undefined),
		).toBeNull()
		expect(resolveBuiltinTtsSuitesDir({})).toBe(REPO_TTS_SUITES_DIR)

		expect(parseEnvTtsSuitePaths({})).toEqual([])
		expect(parseEnvTtsSuitePaths({ SPEEDO_TTS_SUITE_PATHS: '~/a:~/b' }, tmp)).toEqual([
			join(tmp, 'a'),
			join(tmp, 'b'),
		])

		const fallbackRoot = join(tmp, 'runs')
		const fallbackRunDir = join(fallbackRoot, 'tts_1')
		mkdirSync(fallbackRunDir, { recursive: true })
		expect(resolveTtsRunArtifactDir(join(tmp, 'missing-dir'), fallbackRoot, 'tts_1')).toBe(
			fallbackRunDir,
		)
		expect(resolveTtsRunArtifactDir(fallbackRunDir, fallbackRoot, 'tts_1')).toBe(fallbackRunDir)
		expect(resolveTtsRunArtifactDir(join(tmp, 'nowhere'), fallbackRoot, 'tts_2')).toBe(
			join(tmp, 'nowhere'),
		)
	})

	test('loads built-in tts-smoke-v1.0 (12) and tts-podcast-longform-v1.0 (16) and external roots', () => {
		const smoke = loadTtsDatasetBundle(REPO_TTS_SUITES_DIR, 'tts-smoke-v1.0')
		expect(smoke.samples).toHaveLength(12)
		expect(smoke.card.sampleCount).toBe(12)

		const podcast = loadTtsDatasetBundle(REPO_TTS_SUITES_DIR, 'tts-podcast-longform-v1.0')
		expect(podcast.samples).toHaveLength(16)
		expect(podcast.samples.filter((s) => s.expectedSpeakers === 2)).toHaveLength(2)

		const sliceRes = selectTtsDatasetSamples(podcast, {
			datasetId: 'tts-podcast-longform-v1.0',
			slices: ['podcast_segment'],
			languages: ['zh-en'],
			maxSamples: 2,
		})
		expect(sliceRes.samples.map((s) => s.sampleId)).toEqual([
			'podcast_seg_p1_01',
			'podcast_seg_p2_02',
		])
		expect(() => selectTtsDatasetSamples(podcast, { datasetId: 'wrong-id' })).toThrow(
			/does not match/,
		)

		// Multi-source resolution: nested tts-suites/, single suite dir, disabled source, missing source
		const extRoot = makeTempDir()
		const singleDsDir = createExternalTtsSuiteDir(extRoot, 'ext-tts-v1')
		const emptyRoot = makeTempDir()
		expect(resolveTtsSuiteSourceRoot(join(extRoot, 'missing')).exists).toBe(false)
		expect(resolveTtsSuiteSourceRoot(emptyRoot).mode).toBe('empty')
		expect(resolveTtsSuiteSourceRoot(extRoot).mode).toBe('collection')
		expect(resolveTtsSuiteSourceRoot(singleDsDir).mode).toBe('single')
		expect(loadTtsDatasetCatalog(join(extRoot, 'missing')).datasets).toEqual([])
		expect(loadTtsDatasetCatalog(singleDsDir).datasets).toHaveLength(1)
		expect(loadTtsDatasetCatalog(extRoot).datasets).toHaveLength(1)
		expect(loadTtsDatasetBundle(singleDsDir, 'ext-tts-v1').samples).toHaveLength(2)
		expect(
			loadTtsDatasetBundle([REPO_TTS_SUITES_DIR, singleDsDir], 'ext-tts-v1').samples,
		).toHaveLength(2)

		const sources = buildActiveTtsSuiteSources({
			builtinTtsSuitesDir: REPO_TTS_SUITES_DIR,
			configuredSources: [
				{
					id: 's1',
					path: extRoot,
					label: 'Ext',
					enabled: true,
					addedAt: '2026-12-15T00:00:00.000Z',
				},
				{
					id: 's2',
					path: emptyRoot,
					label: 'Disabled',
					enabled: false,
					addedAt: '2026-12-15T00:00:00.000Z',
				},
				{
					id: 's3',
					path: join(extRoot, 'not-here'),
					label: 'Missing',
					enabled: true,
					addedAt: '2026-12-15T00:00:00.000Z',
				},
			],
			envTtsSuitePaths: [extRoot, emptyRoot],
		})
		const multi = loadTtsDatasetCatalogFromSources(sources)
		expect(multi.catalog.datasets.map((d) => d.datasetId).sort()).toEqual([
			'ext-tts-v1',
			'tts-podcast-longform-v1.0',
			'tts-smoke-v1.0',
		])
		expect(multi.statuses.some((s) => !s.enabled)).toBe(true)
		expect(multi.statuses.some((s) => !s.exists)).toBe(true)
		expect(() => loadTtsDatasetBundle(sources, 'no-such-suite')).toThrow(/not found/)
	})

	test('verifies manifest sha256 and sampleCount integrity errors', () => {
		const dir = makeTempDir()
		const dsDir = createExternalTtsSuiteDir(dir, 'corrupt-tts')
		writeFileSync(join(dsDir, 'manifest.jsonl'), '{"sampleId":"x"}\n')
		expect(() => loadTtsDatasetBundle(dsDir, 'corrupt-tts')).toThrow(/SHA-256 mismatch/)

		const badCountDir = makeTempDir()
		mkdirSync(badCountDir, { recursive: true })
		const raw =
			'{"sampleId":"a","text":"hi","language":"en","slice":"s","expectedSpeakers":1,"tags":[]}\n'
		writeFileSync(join(badCountDir, 'manifest.jsonl'), raw)
		writeFileSync(
			join(badCountDir, 'dataset.json'),
			JSON.stringify({
				datasetId: 'bad-count',
				name: 'Bad',
				version: '1.0.0',
				description: '',
				manifestFile: 'manifest.jsonl',
				manifestSha256: sha256Hex(Buffer.from(raw, 'utf8')),
				sampleCount: 5,
				sliceBreakdown: {},
				languageBreakdown: {},
				createdAt: '2026-12-15T00:00:00.000Z',
			}),
		)
		expect(() => loadTtsDatasetBundle(badCountDir, 'bad-count')).toThrow(/sampleCount mismatch/)
		expect(() => loadTtsDatasetBundle(makeTempDir(), 'missing')).toThrow(/not found/)
	})
})

describe('KiwyTtsAdapter, MockTtsAdapter, and Registry', () => {
	test('handles sync streaming TTFA, headers, auto-fallback on 400, async SSE & voices', async () => {
		const wav = makeTestWav(500, 44100)
		const seenUrls: string[] = []
		const seenBodies: Record<string, unknown>[] = []
		let jobPollCount = 0

		const mockFetch: typeof globalThis.fetch = (async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			const url =
				typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
			seenUrls.push(url)
			if (init?.body && typeof init.body === 'string') {
				seenBodies.push(JSON.parse(init.body) as Record<string, unknown>)
			}

			if (url.endsWith('/api/live')) {
				return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
			}
			if (url.endsWith('/v1/models')) {
				return new Response(JSON.stringify({ data: [{ id: 'fish-s2-pro' }] }), { status: 200 })
			}
			if (url.endsWith('/api/voices')) {
				return new Response(
					JSON.stringify({
						voices: [
							{
								id: 'liufei',
								displayName: 'Liufei',
								language: 'zh',
								gender: 'female',
								transcriptVerified: true,
								compatibleFamilies: ['Fish Drama'],
								audioSha256: 'abc123',
								referenceText: 'hello ref',
							},
						],
					}),
					{ status: 200 },
				)
			}
			if (url.endsWith('/v1/audio/speech')) {
				const bodyText = typeof init?.body === 'string' ? init.body : ''
				if (bodyText.includes('TRIGGER_SYNC_GUARD')) {
					return new Response('{"error":{"code":"input_too_long_for_sync"}}', { status: 400 })
				}
				const half = Math.floor(wav.byteLength / 2)
				const stream = new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(wav.subarray(0, half))
						controller.enqueue(wav.subarray(half))
						controller.close()
					},
				})
				return new Response(stream, {
					status: 200,
					headers: {
						'content-type': 'audio/wav',
						'x-decode-ms': '142.5',
						'x-kiwy-queue-ms': '12.3',
						'x-kiwy-warnings': 'instruct_ignored, seed_set',
					},
				})
			}
			if (url.endsWith('/api/jobs/tts')) {
				return new Response(JSON.stringify({ job: { id: 'job_1', status: 'queued' } }), {
					status: 202,
				})
			}
			if (url.endsWith('/api/jobs/job_1/events')) {
				const sse =
					'data: {"id":"job_1","status":"running"}\n\n' +
					'data: {"id":"job_1","status":"completed","decodeMs":980,"warnings":["chunked"]}\n\n'
				return new Response(sse, {
					status: 200,
					headers: { 'content-type': 'text/event-stream' },
				})
			}
			if (url.endsWith('/api/jobs/job_1')) {
				jobPollCount++
				return new Response(
					JSON.stringify({ job: { id: 'job_1', status: 'completed', decodeMs: 500 } }),
					{ status: 200 },
				)
			}
			if (url.endsWith('/api/jobs/job_1/artifacts/master.wav')) {
				return new Response(wav.slice().buffer, { status: 200 })
			}
			return new Response('not found', { status: 404 })
		}) as typeof globalThis.fetch

		expect(estimateTtsTokens('hello')).toBe(2)
		expect(estimateTtsTokens('你好世界'.repeat(50))).toBeGreaterThan(160)

		const adapter = new KiwyTtsAdapter({
			providerId: 'kiwy-fish-s2-pro',
			displayName: 'Fish S2 Pro',
			modelName: 'fish-s2-pro',
			baseUrl: 'http://127.0.0.1:37070/v1',
			fetchImpl: mockFetch,
		})

		const probeRes = await adapter.probe()
		expect(probeRes.ok).toBe(true)

		const voices = await adapter.listVoices()
		expect(voices[0]?.voiceId).toBe('liufei')
		expect(voices[0]?.traits).toContain('verified')

		// Sync call
		const syncRes = await adapter.synthesize(
			{
				sampleId: 's1',
				text: 'Short hello.',
				language: 'en',
				voiceId: 'liufei',
				instruct: 'warm',
				seed: 42,
			},
			{ mode: 'sync' },
			new AbortController().signal,
		)
		expect(syncRes.sampleRate).toBe(44100)
		expect(syncRes.ttfaMs).not.toBeNull()
		expect(syncRes.engineDecodeMs).toBe(142.5)
		expect(syncRes.kiwyQueueMs).toBe(12.3)
		expect(syncRes.warnings).toEqual(['instruct_ignored', 'seed_set'])

		// 400 input_too_long_for_sync -> automatic async longform fallback with preset='raw'
		const fallbackRes = await adapter.synthesize(
			{ sampleId: 's2', text: 'TRIGGER_SYNC_GUARD', language: 'en', voiceId: 'liufei' },
			{ mode: 'sync' },
			new AbortController().signal,
		)
		expect(fallbackRes.ttfaMs).toBeNull()
		expect(fallbackRes.engineDecodeMs).toBe(980)
		expect(fallbackRes.warnings).toEqual(['fallback_async_longform', 'chunked'])
		const jobSubmitBody = seenBodies.find((b) => 'verifySttModel' in b)
		expect(jobSubmitBody?.preset).toBe('raw')
		expect(jobSubmitBody?.verifySttModel).toBeNull()
		expect(jobPollCount).toBe(0)
		expect(seenUrls.some((u) => u.endsWith('/api/jobs/tts'))).toBe(true)

		// Polling fallback when SSE closes early + longform failed job error branch
		let multiPollHits = 0
		const earlySseFetch: typeof globalThis.fetch = (async (input: string | URL | Request) => {
			const url =
				typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
			if (url.endsWith('/api/jobs/tts')) {
				return new Response(JSON.stringify({ job: { id: 'job_2', status: 'queued' } }), {
					status: 202,
				})
			}
			if (url.endsWith('/api/jobs/job_2/events')) {
				return new Response('data: {"id":"job_2","status":"running"}\n\n', { status: 200 })
			}
			if (url.endsWith('/api/jobs/job_2')) {
				multiPollHits += 1
				const st = multiPollHits >= 3 ? 'completed' : 'running'
				return new Response(JSON.stringify({ job: { id: 'job_2', status: st, decodeMs: 320 } }), {
					status: 200,
				})
			}
			if (url.endsWith('/api/jobs/job_2/artifacts/master.wav')) {
				return new Response(wav.slice().buffer, { status: 200 })
			}
			return new Response(JSON.stringify({ voices: [] }), { status: 200 })
		}) as typeof globalThis.fetch
		const pollAdapter = new KiwyTtsAdapter({
			providerId: 'kiwy-fish-drama-3',
			displayName: 'Fish Drama 3',
			modelName: 'fish-drama-3',
			baseUrl: 'http://127.0.0.1:37070/v1',
			fetchImpl: earlySseFetch,
			pollIntervalMs: 5,
		})
		const pollRes = await pollAdapter.synthesize(
			{ sampleId: 's3', text: 'force async', language: 'en', voiceId: 'lizheng' },
			{ mode: 'async_longform', kiwyPreset: 'podcast-target-v2' },
			new AbortController().signal,
		)
		expect(multiPollHits).toBe(3)
		expect(pollRes.engineDecodeMs).toBe(320)

		const errVoicesFetch = (async () =>
			new Response('boom', { status: 503 })) as unknown as typeof globalThis.fetch
		await expect(
			fetchKiwyVoices('http://127.0.0.1:37070/v1', 'kiwy-fish-s2-pro', errVoicesFetch),
		).rejects.toThrow(/503/)
		const badProbeAdapter = new KiwyTtsAdapter({
			providerId: 'kiwy-fish-s2-pro',
			displayName: 'Fish',
			modelName: 'fish-s2-pro',
			baseUrl: 'http://127.0.0.1:37070/v1',
			fetchImpl: errVoicesFetch,
		})
		expect((await badProbeAdapter.probe()).ok).toBe(false)
	})

	test('registry resolves descriptors, mock-tts gate, voices, and probes', async () => {
		const settingsStore = new AppSettingsStore(join(makeTempDir(), 'app.sqlite'))
		const settings = settingsStore.get()
		settingsStore.close()
		expect(
			resolveKiwyTtsBaseUrl(settings, { SPEEDO_KIWY_BASE_URL: 'http://127.0.0.1:39999/v1/' }),
		).toBe('http://127.0.0.1:39999/v1')
		expect(listTtsProviderDescriptors(settings, false).map((d) => d.providerId)).toEqual([
			'kiwy-fish-s2-pro',
			'kiwy-fish-drama-3',
			'larky-mai-voice',
			'gemini-tts',
			'gemini-tts-pro',
			'spero-tts',
		])
		expect(listTtsProviderDescriptors(settings, true).map((d) => d.providerId)).toEqual([
			'kiwy-fish-s2-pro',
			'kiwy-fish-drama-3',
			'larky-mai-voice',
			'gemini-tts',
			'gemini-tts-pro',
			'spero-tts',
			'mock-tts',
		])
		expect(() => resolveTtsProviderAdapter('mock-tts', settings, false)).toThrow(
			/SPEEDO_MOCK_PROVIDERS=1/,
		)
		expect(() => resolveTtsProviderAdapter('unknown-tts', settings, true)).toThrow(
			/Unknown TTS provider/,
		)

		const mockAdapter = resolveTtsProviderAdapter('mock-tts', settings, true)
		expect(mockAdapter.providerId).toBe('mock-tts')
		expect(
			(await listTtsVoicesForProvider('mock-tts', settings, true)).length,
		).toBeGreaterThanOrEqual(8)
		expect((await probeTtsProviderConnection('mock-tts', settings, true)).ok).toBe(true)

		// Also resolve kiwy adapters cleanly
		expect(resolveTtsProviderAdapter('kiwy-fish-s2-pro', settings, false).modelName).toBe(
			'fish-s2-pro',
		)
		expect(
			resolveTtsProviderAdapter('kiwy-fish-drama-3', settings, false).capabilities
				.supportsMultiSpeaker,
		).toBe(true)
	})

	test('MockTtsAdapter injects requested acoustic defects', async () => {
		const mock = new MockTtsAdapter()
		const clean = await mock.synthesize(
			{ sampleId: 'm0', text: 'hello', language: 'en', voiceId: 'mock-clean' },
			{ mode: 'sync' },
			new AbortController().signal,
		)
		expect(clean.sampleRate).toBe(24000)
		expect(clean.ttfaMs).toBe(18)

		for (const voiceId of [
			'mock-noisy',
			'mock-pause',
			'mock-timbre-shift',
			'mock-env-shift',
			'mock-eos-hang',
			'mock-clipping',
		]) {
			const res = await mock.synthesize(
				{ sampleId: voiceId, text: 'hello', language: 'en', voiceId },
				{ mode: 'async_longform' },
				new AbortController().signal,
			)
			expect(res.ttfaMs).toBeNull()
			expect(parseNativeRiffWav(res.wavBytes).sampleRate).toBe(24000)
		}

		const aborted = new AbortController()
		aborted.abort()
		await expect(
			mock.synthesize(
				{ sampleId: 'x', text: 'x', language: 'en', voiceId: 'mock-clean' },
				{},
				aborted.signal,
			),
		).rejects.toThrow(/aborted/)
		expect((await mock.listVoices()).length).toBeGreaterThan(0)
		expect((await mock.probe()).ok).toBe(true)
	})
})

describe('Frozen STT round-trip, TtsRunner, and zero-cost Rescore', () => {
	test('routes zh/zh-en -> qwen3-asr-1.7b and en -> whisper-large-v3-turbo with 16k in-memory resample', async () => {
		expect(selectFrozenSttModels('zh', false).primaryModel).toBe('qwen3-asr-1.7b')
		expect(selectFrozenSttModels('zh-en', true)).toEqual({
			primaryModel: 'qwen3-asr-1.7b',
			secondaryModel: 'whisper-large-v3-turbo',
		})
		expect(selectFrozenSttModels('en', true)).toEqual({
			primaryModel: 'whisper-large-v3-turbo',
			secondaryModel: 'qwen3-asr-1.7b',
			apiLanguage: 'en',
		})
		expect(isDualSttAmbiguous(0, 0.08)).toBe(true)
		expect(isDualSttAmbiguous(0, 0)).toBe(false)
		expect(isDualSttAmbiguous(null, 0)).toBe(false)

		const postedModels: string[] = []
		let uploadedWavRate = 0
		const sttFetch: typeof globalThis.fetch = (async (
			_url: string | URL | Request,
			init?: RequestInit,
		) => {
			const form = init?.body as FormData
			const model = String(form.get('model') ?? '')
			postedModels.push(model)
			const file = form.get('file') as File
			const bytes = new Uint8Array(await file.arrayBuffer())
			uploadedWavRate = parseNativeRiffWav(bytes).sampleRate
			return new Response(
				JSON.stringify({
					text: model === 'whisper-large-v3-turbo' ? 'Hello world.' : 'wrong transcript',
					words: [
						{ word: 'Hello', start: 0.1, end: 0.4 },
						{ word: 'world', start: 0.5, end: 0.9 },
					],
				}),
				{ status: 200 },
			)
		}) as typeof globalThis.fetch

		const native44kWav = makeTestWav(1000, 44100)
		const res = await runFrozenSttRoundTrip({
			wavBytes: native44kWav,
			sample: {
				sampleId: 'stt_en_1',
				text: 'Hello world.',
				language: 'en',
				slice: 'clean_en',
				expectedSpeakers: 2,
				speakers: [
					{ speakerTag: 'Host', text: 'Hello' },
					{ speakerTag: 'Oracle', text: 'world.' },
				],
				tags: [],
			},
			kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
			dualStt: true,
			mockEnabled: false,
			fetchImpl: sttFetch,
			signal: new AbortController().signal,
		})
		expect(isDualSttAmbiguous(0.01, 0.08)).toBe(true)

		expect(postedModels).toEqual(['whisper-large-v3-turbo', 'qwen3-asr-1.7b'])
		expect(uploadedWavRate).toBe(16000)
		// Native 44.1 kHz caller buffer remains untouched
		expect(parseNativeRiffWav(native44kWav).sampleRate).toBe(44100)
		expect(res.sttModelUsed).toBe('whisper-large-v3-turbo')
		expect(res.normMer).toBe(0)
		expect(res.words).toHaveLength(2)
		expect(res.sttAmbiguous).toBe(true)
	})

	test('executes MockTts run with repeat=3, detects defects, preserves human ratings across rescore', async () => {
		const dataDir = makeTempDir()
		const evalDb = new EvalDatabase(join(dataDir, 'eval.sqlite'))
		const ttsRunsRoot = join(dataDir, 'tts-runs')
		try {
			const adapter = new MockTtsAdapter()
			const runRes = await executeTtsEvaluationRun({
				evalDb,
				ttsSuiteSources: REPO_TTS_SUITES_DIR,
				ttsRunsRoot,
				adapter,
				selector: {
					datasetId: 'tts-smoke-v1.0',
					sampleIds: ['smoke_zh_01', 'smoke_en_01'],
				},
				voiceId: 'mock-loudness-drift',
				mode: 'sync',
				repeatCount: 3,
				concurrency: 2,
				dualStt: true,
				invokeConfig: { mockDefects: ['noisy_floor'] },
				kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
				mockEnabled: true,
			})

			expect(runRes.run.status).toBe('completed')
			expect(runRes.scores).toHaveLength(6)
			expect(runRes.loudnessInconsistent).toBe(true)
			expect(runRes.scores[0]?.sampleRate).toBe(24000)
			expect(runRes.scores[0]?.defectFlags).toContain('noisy_floor')
			expect(runRes.scores[0]?.defectFlags).toContain('loudness_inconsistent')

			const wavFile = join(runRes.run.artifactDir, runRes.scores[0]?.audioRelPath ?? '')
			expect(existsSync(wavFile)).toBe(true)
			expect(parseNativeRiffWav(readFileSync(wavFile)).sampleRate).toBe(24000)

			// Seed human rating + simulated Phase 2 fields and verify rescore preserves both
			evalDb.tts.upsertHumanRating({
				runId: runRes.run.runId,
				sampleId: 'smoke_zh_01',
				repeatIndex: 0,
				score05: 4.5,
				defectTags: ['noisy_floor'],
				note: 'Hiss audible',
				ratedAt: '2026-12-15T01:00:00.000Z',
			})

			const rescored = rescoreTtsRun({
				evalDb,
				ttsSuiteSources: REPO_TTS_SUITES_DIR,
				ttsRunsRoot,
				runId: runRes.run.runId,
			})
			expect(rescored.scores).toHaveLength(6)
			const allAgg = rescored.slices.find((s) => s.sliceKey === 'ALL')
			expect(allAgg?.humanRatedCount).toBe(1)
			expect(allAgg?.humanMosMean).toBe(4.5)
			expect(evalDb.tts.getHumanRating(runRes.run.runId, 'smoke_zh_01', 0)?.note).toBe(
				'Hiss audible',
			)

			expect(
				rescoreAllTtsRuns({ evalDb, ttsSuiteSources: REPO_TTS_SUITES_DIR, ttsRunsRoot }),
			).toHaveLength(1)
		} finally {
			evalDb.close()
		}
	})

	test('handles runner error statuses (empty, corrupt_audio, timeout, error), callbacks, skipStt, and validation guards', async () => {
		const dataDir = makeTempDir()
		const evalDb = new EvalDatabase(join(dataDir, 'eval.sqlite'))
		const ttsRunsRoot = join(dataDir, 'tts-runs')
		try {
			let createdId = ''
			let progressCount = 0
			const failingAdapter = new MockTtsAdapter()
			const customAdapter = {
				...failingAdapter,
				providerId: 'mock-tts',
				capabilities: failingAdapter.capabilities,
				defaultConcurrency: 1,
				synthesize: async (
					req: Parameters<MockTtsAdapter['synthesize']>[0],
					cfg: Parameters<MockTtsAdapter['synthesize']>[1],
					sig: AbortSignal,
				) => {
					if (req.sampleId === 'smoke_zh_01') {
						return {
							wavBytes: new Uint8Array(12),
							sampleRate: 24000,
							durationMs: 0,
							wallElapsedMs: 5,
							ttfaMs: null,
							warnings: [],
						}
					}
					if (req.sampleId === 'smoke_zh_02') {
						throw new Error('Request timed out')
					}
					if (req.sampleId === 'smoke_en_01') {
						throw new Error('Invalid RIFF header')
					}
					return failingAdapter.synthesize(req, cfg, sig)
				},
			}

			const res = await executeTtsEvaluationRun({
				evalDb,
				ttsSuiteSources: REPO_TTS_SUITES_DIR,
				ttsRunsRoot,
				adapter: customAdapter,
				selector: {
					datasetId: 'tts-smoke-v1.0',
					sampleIds: ['smoke_zh_01', 'smoke_zh_02', 'smoke_en_01', 'smoke_en_02'],
				},
				voiceId: 'mock-clean',
				skipStt: true,
				kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
				mockEnabled: true,
				onRunCreated: (r) => {
					createdId = r.runId
				},
				onSampleCompleted: () => {
					progressCount++
				},
			})

			expect(createdId).toBe(res.run.runId)
			expect(progressCount).toBe(4)
			expect(res.scores.find((s) => s.sampleId === 'smoke_zh_01')?.callStatus).toBe('empty')
			expect(res.scores.find((s) => s.sampleId === 'smoke_zh_02')?.callStatus).toBe('timeout')
			expect(res.scores.find((s) => s.sampleId === 'smoke_en_01')?.callStatus).toBe('corrupt_audio')
			expect(res.scores.find((s) => s.sampleId === 'smoke_en_02')?.callStatus).toBe('ok')
			expect(res.scores.find((s) => s.sampleId === 'smoke_en_02')?.sttModelUsed).toBeNull()

			const rescored = rescoreTtsRun({
				evalDb,
				ttsSuiteSources: REPO_TTS_SUITES_DIR,
				ttsRunsRoot,
				runId: res.run.runId,
			})
			expect(rescored.scores.find((s) => s.sampleId === 'smoke_zh_01')?.callStatus).toBe('empty')

			await expect(
				executeTtsEvaluationRun({
					evalDb,
					ttsSuiteSources: REPO_TTS_SUITES_DIR,
					ttsRunsRoot,
					adapter: customAdapter,
					selector: { datasetId: 'tts-smoke-v1.0', sampleIds: ['nonexistent'] },
					voiceId: 'mock-clean',
					kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
					mockEnabled: true,
				}),
			).rejects.toThrow(/matched 0 samples/)

			expect(() =>
				rescoreTtsRun({
					evalDb,
					ttsSuiteSources: REPO_TTS_SUITES_DIR,
					ttsRunsRoot,
					runId: 'missing-run',
				}),
			).toThrow(/not found/)
		} finally {
			evalDb.close()
		}
	})
})

describe('speedo tts CLI integration (isolated mkdtempSync)', () => {
	test('runs help, --skill, datasets, models, voices, run --dry-run, run, runs, show, rescore in JSON & text', async () => {
		const dataDir = makeTempDir()
		const lines: string[] = []
		const runCli = async (args: string[]) => {
			lines.length = 0
			await runSpeedoCli(args, {
				dataDir,
				builtinTtsSuitesDir: REPO_TTS_SUITES_DIR,
				env: { ...process.env, SPEEDO_MOCK_PROVIDERS: '1' },
				write: (s) => lines.push(s),
			})
			return lines.join('\n')
		}

		expect(await runCli(['--skill'])).toContain('speedo tts')
		expect(await runCli(['tts', '--help'])).toContain('tts datasets')

		const dsJson = JSON.parse(await runCli(['tts', 'datasets', '--json'])) as {
			datasets: Array<{ datasetId: string; sampleCount: number }>
		}
		expect(dsJson.datasets.map((d) => d.datasetId)).toEqual([
			'tts-smoke-v1.0',
			'tts-podcast-longform-v1.0',
		])
		expect(await runCli(['tts', 'datasets'])).toContain('tts-smoke-v1.0')

		const modelsJson = JSON.parse(
			await runCli(['tts', 'models', '--configured-only', '--json']),
		) as {
			providers: Array<{ providerId: string }>
		}
		expect(modelsJson.providers.some((p) => p.providerId === 'mock-tts')).toBe(true)
		expect(await runCli(['tts', 'models'])).toContain('Registered TTS Models')

		const voicesJson = JSON.parse(
			await runCli(['tts', 'voices', '--provider', 'mock-tts', '--json']),
		) as {
			voices: Array<{ voiceId: string }>
		}
		expect(voicesJson.voices.length).toBeGreaterThanOrEqual(8)
		expect(await runCli(['tts', 'voices', '--provider', 'mock-tts'])).toContain('mock-clean')

		const dryRunJson = JSON.parse(
			await runCli([
				'tts',
				'run',
				'--provider',
				'mock-tts',
				'--dataset',
				'tts-podcast-longform-v1.0',
				'--speakers',
				'2',
				'--dry-run',
				'--json',
			]),
		) as { selectedSampleCount: number }
		expect(dryRunJson.selectedSampleCount).toBe(2)
		expect(
			await runCli([
				'tts',
				'run',
				'--provider',
				'mock-tts',
				'--dataset',
				'tts-smoke-v1.0',
				'--dry-run',
			]),
		).toContain('Dry run:')

		const runOut = JSON.parse(
			await runCli([
				'tts',
				'run',
				'--provider',
				'mock-tts',
				'--voice',
				'mock-pause',
				'--dataset',
				'tts-smoke-v1.0',
				'--sample',
				'smoke_zh_01,smoke_en_01',
				'--repeat',
				'2',
				'--json',
			]),
		) as { run: { runId: string }; scores: Array<{ defectFlags: string[] }> }
		expect(runOut.scores).toHaveLength(4)
		expect(runOut.scores[0]?.defectFlags).toContain('abnormal_pause')

		const runsText = await runCli(['tts', 'runs', '--dataset', 'tts-smoke-v1.0'])
		expect(runsText).toContain(runOut.run.runId)

		const showJson = JSON.parse(
			await runCli(['tts', 'show', runOut.run.runId, '--samples', '--json']),
		) as { samples: unknown[] }
		expect(showJson.samples).toHaveLength(4)
		expect(await runCli(['tts', 'show', runOut.run.runId, '--samples'])).toContain('smoke_zh_01')

		const rescoreOne = JSON.parse(await runCli(['tts', 'rescore', runOut.run.runId, '--json'])) as {
			rescoredCount: number
		}
		expect(rescoreOne.rescoredCount).toBe(1)
		expect(await runCli(['tts', 'rescore', '--all'])).toContain('Rescored TTS run')

		await expect(runCli(['tts', 'bogus'])).rejects.toThrow(/Unknown 'tts' subcommand/)
		await expect(runCli(['tts', 'show'])).rejects.toThrow(/Usage: speedo tts show/)
		await expect(runCli(['tts', 'rescore'])).rejects.toThrow(/Usage: speedo tts rescore/)
	})
})
