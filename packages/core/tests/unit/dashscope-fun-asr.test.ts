import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { StreamNormalizedEvent } from '@speedo/shared'

import type { StreamSocketLike } from '../../src/adapters/azure-mai-stream.ts'
import {
	buildDashScopeWsUrl,
	DashScopeFunAsrAdapter,
	mergeDashScopeWords,
	resolveDashScopeLanguageHints,
	sanitizeDashScopeHotword,
} from '../../src/adapters/dashscope-fun-asr.ts'
import {
	listProviderDescriptors,
	probeProviderConnection,
	resolveProviderAdapter,
} from '../../src/adapters/registry.ts'
import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import {
	AppSettingsStore,
	defaultSpeedoSettings,
	redactSpeedoSettings,
	resolveDashScopeCredentials,
} from '../../src/db/app-settings.ts'

const mockFetch = (fn: (url: string, init?: RequestInit) => Promise<Response>): typeof fetch =>
	Object.assign(fn, { preconnect: () => {} }) as typeof fetch

function createFakeDashScopeSocket(options?: {
	failOnStart?: boolean
	failMidStream?: boolean
	closeBeforeStart?: boolean
	errorOnOpen?: boolean
	skipTaskFinished?: boolean
	finals?: Array<{ text: string; words?: Array<Record<string, unknown>> }>
	partials?: string[]
}): {
	socket: StreamSocketLike
	sentFrames: Array<Record<string, unknown>>
	sentBinaryLens: number[]
	emit: (type: string, ev?: { data?: unknown; message?: unknown }) => void
} {
	const sentFrames: Array<Record<string, unknown>> = []
	const sentBinaryLens: number[] = []
	const listeners = new Map<string, Array<(ev: { data?: unknown; message?: unknown }) => void>>()
	const emit = (type: string, ev: { data?: unknown; message?: unknown } = {}) => {
		for (const fn of listeners.get(type) ?? []) fn(ev)
	}

	const socket: StreamSocketLike = {
		readyState: 1,
		send(data: unknown) {
			if (data instanceof Uint8Array) {
				sentBinaryLens.push(data.byteLength)
				return
			}
			const frame = JSON.parse(String(data)) as Record<string, unknown>
			sentFrames.push(frame)
			const header = (frame.header ?? {}) as { action?: string; task_id?: string }
			if (header.action === 'run-task') {
				queueMicrotask(() => {
					if (options?.failOnStart) {
						emit('message', {
							data: JSON.stringify({
								header: {
									event: 'task-failed',
									error_code: 'InvalidModel',
									error_message: 'model denied',
								},
							}),
						})
						return
					}
					emit('message', {
						data: JSON.stringify({
							header: { event: 'task-started', task_id: header.task_id },
						}),
					})
				})
			} else if (header.action === 'finish-task') {
				queueMicrotask(() => {
					if (options?.failMidStream) {
						emit('message', {
							data: JSON.stringify({
								header: {
									event: 'task-failed',
									error_code: 'StreamBroken',
									error_message: 'backend dropped',
								},
							}),
						})
						return
					}
					for (const p of options?.partials ?? []) {
						emit('message', {
							data: JSON.stringify({
								header: { event: 'result-generated' },
								payload: { output: { sentence: { text: p, sentence_end: false } } },
							}),
						})
					}
					emit('message', {
						data: JSON.stringify({
							header: { event: 'result-generated' },
							payload: { output: { sentence: { text: 'hb', heartbeat: true } } },
						}),
					})
					for (const f of options?.finals ?? [{ text: 'Hello Fun-ASR.' }]) {
						emit('message', {
							data: JSON.stringify({
								header: { event: 'result-generated' },
								payload: {
									output: {
										sentence: {
											text: f.text,
											sentence_end: true,
											words: f.words ?? [],
										},
									},
								},
							}),
						})
					}
					if (!options?.skipTaskFinished) {
						emit('message', {
							data: JSON.stringify({ header: { event: 'task-finished' } }),
						})
					}
				})
			}
		},
		close() {
			emit('close')
		},
		addEventListener(type, listener) {
			const arr = listeners.get(type) ?? []
			arr.push(listener)
			listeners.set(type, arr)
			if (type === 'open') {
				queueMicrotask(() => {
					if (options?.errorOnOpen) {
						emit('error', { message: 'ECONNREFUSED' })
					} else if (options?.closeBeforeStart) {
						emit('close')
					} else {
						emit('open')
					}
				})
			}
		},
	}

	return { socket, sentFrames, sentBinaryLens, emit }
}

describe('DashScopeFunAsrAdapter & Integration', () => {
	test('builds wss URL, resolves language hints, and merges BPE word timings', () => {
		expect(
			buildDashScopeWsUrl('https://ws-b3jsh40k1dtc1413.cn-beijing.maas.aliyuncs.com/api/v1'),
		).toBe('wss://ws-b3jsh40k1dtc1413.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference')
		expect(buildDashScopeWsUrl('http://127.0.0.1:9000/api/v1/')).toBe(
			'ws://127.0.0.1:9000/api-ws/v1/inference',
		)

		expect(resolveDashScopeLanguageHints(undefined)).toBeUndefined()
		expect(resolveDashScopeLanguageHints('zh-en')).toBeUndefined()
		expect(resolveDashScopeLanguageHints('multi')).toBeUndefined()
		expect(resolveDashScopeLanguageHints('en-US')).toEqual(['en'])
		expect(resolveDashScopeLanguageHints('zh-CN')).toEqual(['zh'])
		expect(sanitizeDashScopeHotword('  Solange Rodríguez   Pappe ')).toBe('Solange Rodriguez Pappe')
		expect(sanitizeDashScopeHotword('Kermack-McKendrick')).toBe('Kermack-McKendrick')
		expect(sanitizeDashScopeHotword('极速借呗')).toBe('极速借呗')
		expect(sanitizeDashScopeHotword('バルセロナ')).toBe('バルセロナ')
		expect(sanitizeDashScopeHotword('반도체 수율')).toBe('반도체 수율')
		expect(sanitizeDashScopeHotword('الحوسبة السحابية')).toBe('')
		expect(sanitizeDashScopeHotword('الرياض')).toBe('')
		expect(sanitizeDashScopeHotword('Москва')).toBe('')
		expect(sanitizeDashScopeHotword('一二三四五六七八九十十一十二十三')).toBe('')
		expect(sanitizeDashScopeHotword('one two three four five six seven eight')).toBe('')

		expect(mergeDashScopeWords([])).toEqual([])
		expect(
			mergeDashScopeWords([
				{ begin_time: 600, end_time: 880, text: 'Con', punctuation: '', speaker_id: 0 },
				{ begin_time: 880, end_time: 1360, text: 'cord', punctuation: '' },
				{ begin_time: 1360, end_time: 1680, text: ' returned', punctuation: '.' },
				{ begin_time: 1680, end_time: 1700, text: ' ', punctuation: '' },
				{ begin_time: 1800, end_time: 2000, text: '你好', punctuation: '' },
				{ begin_time: 2000, end_time: 2200, text: '世界', punctuation: '。' },
			]),
		).toEqual([
			{ word: 'Concord', startMs: 600, endMs: 1360, speaker: 'spk_0' },
			{ word: 'returned.', startMs: 1360, endMs: 1680 },
			{ word: '你好', startMs: 1800, endMs: 2000 },
			{ word: '世界。', startMs: 2000, endMs: 2200 },
		])
	})

	test('transcribeBatch streams RIFF PCM over WS, manages reusable vocabulary_id, and merges words', async () => {
		const vocabActions: string[] = []
		let wsUrlCaptured = ''
		let wsAuthCaptured = ''
		let fakeRef: ReturnType<typeof createFakeDashScopeSocket> | null = null

		const adapter = new DashScopeFunAsrAdapter({
			baseUrl: 'https://ws-demo.cn-beijing.maas.aliyuncs.com/api/v1',
			apiKey: 'sk-test-fun-asr',
			fetchImpl: mockFetch(async (_url, init) => {
				const body = JSON.parse(String(init?.body)) as { input?: { action?: string } }
				const action = body.input?.action ?? ''
				vocabActions.push(action)
				if (action === 'list_vocabulary') {
					return new Response(JSON.stringify({ output: { vocabulary_list: [] } }), { status: 200 })
				}
				if (action === 'create_vocabulary') {
					return new Response(JSON.stringify({ output: { vocabulary_id: 'vocab-speedo-001' } }), {
						status: 200,
					})
				}
				if (action === 'update_vocabulary') {
					return new Response(JSON.stringify({ output: {} }), { status: 200 })
				}
				return new Response('unexpected', { status: 400 })
			}),
			wsFactory: (url, headers) => {
				wsUrlCaptured = url
				wsAuthCaptured = headers.Authorization ?? ''
				fakeRef = createFakeDashScopeSocket({
					partials: ['Con'],
					finals: [
						{
							text: 'Concord returned.',
							words: [
								{ begin_time: 100, end_time: 300, text: 'Con' },
								{ begin_time: 300, end_time: 500, text: 'cord' },
								{ begin_time: 500, end_time: 800, text: ' returned', punctuation: '.' },
							],
						},
					],
				})
				return fakeRef.socket
			},
		})

		const wav = buildCanonicalPcm16MonoWav(new Uint8Array(6400), 16000)
		const out1 = await adapter.transcribeBatch(
			wav,
			{ sampleId: 's1', durationMs: 200, sampleRate: 16000 },
			{ language: 'en', hotwords: ['Concord', 'concord', 'Speedo'], transcribeStyle: 'clean' },
			new AbortController().signal,
		)

		expect(wsUrlCaptured).toBe('wss://ws-demo.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference')
		expect(wsAuthCaptured).toBe('Bearer sk-test-fun-asr')
		expect(vocabActions).toEqual(['list_vocabulary', 'create_vocabulary'])
		expect(out1.text).toBe('Concord returned.')
		expect(out1.words).toEqual([
			{ word: 'Concord', startMs: 100, endMs: 500 },
			{ word: 'returned.', startMs: 500, endMs: 800 },
		])
		const capturedFake = fakeRef as ReturnType<typeof createFakeDashScopeSocket> | null
		const runTaskPayload = (capturedFake?.sentFrames[0]?.payload ?? {}) as {
			model?: string
			parameters?: Record<string, unknown>
		}
		expect(runTaskPayload.model).toBe('fun-asr-realtime')
		expect(runTaskPayload.parameters).toEqual({
			format: 'pcm',
			sample_rate: 16000,
			language_hints: ['en'],
			vocabulary_id: 'vocab-speedo-001',
			disfluency_removal_enabled: true,
		})

		// Second call with identical hotwords hits cache without extra HTTP calls
		await adapter.transcribeBatch(
			wav,
			{ sampleId: 's2', durationMs: 200, sampleRate: 16000 },
			{ hotwords: ['Concord', 'Speedo'] },
			new AbortController().signal,
		)
		expect(vocabActions).toEqual(['list_vocabulary', 'create_vocabulary'])

		// Third call with different hotwords updates existing vocabulary slot in-place
		await adapter.transcribeBatch(
			wav,
			{ sampleId: 's3', durationMs: 200, sampleRate: 16000 },
			{ hotwords: ['Bailian'] },
			new AbortController().signal,
		)
		expect(vocabActions).toEqual(['list_vocabulary', 'create_vocabulary', 'update_vocabulary'])

		// Fourth call with only unsupported-script hotwords skips vocabulary sync and omits vocabulary_id
		await adapter.transcribeBatch(
			wav,
			{ sampleId: 's4', durationMs: 200, sampleRate: 16000 },
			{ language: 'ar', hotwords: ['الحوسبة السحابية', 'الرياض'] },
			new AbortController().signal,
		)
		expect(vocabActions).toEqual(['list_vocabulary', 'create_vocabulary', 'update_vocabulary'])
		const arParams = (
			(fakeRef as ReturnType<typeof createFakeDashScopeSocket> | null)?.sentFrames[0]?.payload as {
				parameters?: Record<string, unknown>
			}
		)?.parameters
		expect(arParams?.vocabulary_id).toBeUndefined()

		// Warmup runs cleanly
		await adapter.warmup(wav, {})
	})

	test('openStreamSession supports 8kHz streaming, partials, finals, endpoint, errors, and abort', async () => {
		const fake = createFakeDashScopeSocket({
			finals: [{ text: 'world.' }],
		})
		const adapter = new DashScopeFunAsrAdapter({
			apiKey: 'sk-stream-test',
			wsFactory: () => fake.socket,
		})

		const session = await adapter.openStreamSession(
			{ sampleId: 's_8k', durationMs: 200, sampleRate: 8000 },
			{},
			new AbortController().signal,
		)

		const events: StreamNormalizedEvent[] = []
		const consumer = (async () => {
			for await (const ev of session.events()) {
				events.push(ev)
			}
		})()

		await session.sendAudioChunk(new Uint8Array(1600), 0)
		fake.emit('message', {
			data: JSON.stringify({
				header: { event: 'result-generated' },
				payload: { output: { sentence: { text: 'Hello', sentence_end: false } } },
			}),
		})
		fake.emit('message', {
			data: JSON.stringify({
				header: { event: 'result-generated' },
				payload: { output: { sentence: { text: 'Hello', sentence_end: true } } },
			}),
		})
		await session.finishAudio()
		await consumer

		expect(fake.sentBinaryLens).toEqual([1600])
		expect(events.map((e) => [e.type, e.cumulativeText])).toEqual([
			['partial', 'Hello'],
			['final', 'Hello'],
			['final', 'Hello world.'],
			['endpoint', 'Hello world.'],
		])

		// Missing API key throws clearly
		const noKey = new DashScopeFunAsrAdapter({ apiKey: '' })
		const wav = buildCanonicalPcm16MonoWav(new Uint8Array(320), 16000)
		await expect(
			noKey.transcribeBatch(
				wav,
				{ sampleId: 's0', durationMs: 10, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow('DashScope API key is not configured')
		await expect(
			noKey.openStreamSession(
				{ sampleId: 's0', durationMs: 10, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow('DashScope API key is not configured')

		// Task failed during handshake
		const failStart = new DashScopeFunAsrAdapter({
			apiKey: 'sk-err',
			wsFactory: () => createFakeDashScopeSocket({ failOnStart: true }).socket,
		})
		await expect(
			failStart.openStreamSession(
				{ sampleId: 's_err', durationMs: 100, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow('InvalidModel: model denied')

		// Task failed mid-stream surfaces in batch
		const failMid = new DashScopeFunAsrAdapter({
			apiKey: 'sk-err',
			wsFactory: () => createFakeDashScopeSocket({ failMidStream: true }).socket,
		})
		await expect(
			failMid.transcribeBatch(
				wav,
				{ sampleId: 's_mid', durationMs: 10, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow('DashScope Fun-ASR error: StreamBroken: backend dropped')

		// Socket error/close before start
		const errOpen = new DashScopeFunAsrAdapter({
			apiKey: 'sk-err',
			wsFactory: () => createFakeDashScopeSocket({ errorOnOpen: true }).socket,
		})
		await expect(
			errOpen.openStreamSession(
				{ sampleId: 's_open', durationMs: 10, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow('ECONNREFUSED')

		const closeEarly = new DashScopeFunAsrAdapter({
			apiKey: 'sk-err',
			wsFactory: () => createFakeDashScopeSocket({ closeBeforeStart: true }).socket,
		})
		await expect(
			closeEarly.openStreamSession(
				{ sampleId: 's_close', durationMs: 10, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow('DashScope WebSocket closed before task-started')

		// Abort cleans up session cleanly
		const abortFake = createFakeDashScopeSocket({ skipTaskFinished: true })
		const abortAdapter = new DashScopeFunAsrAdapter({
			apiKey: 'sk-abort',
			finishTimeoutMs: 50,
			wsFactory: () => abortFake.socket,
		})
		const abortSession = await abortAdapter.openStreamSession(
			{ sampleId: 's_ab', durationMs: 10, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		await abortSession.abort()

		// Idle drain timer resets on incoming result-generated events instead of truncating long clips
		const slowDrainFake = createFakeDashScopeSocket({ skipTaskFinished: true })
		const slowDrainAdapter = new DashScopeFunAsrAdapter({
			apiKey: 'sk-drain',
			finishTimeoutMs: 40,
			wsFactory: () => slowDrainFake.socket,
		})
		const drainSession = await slowDrainAdapter.openStreamSession(
			{ sampleId: 's_long', durationMs: 5000, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		const drainEvents: StreamNormalizedEvent[] = []
		const drainConsumer = (async () => {
			for await (const ev of drainSession.events()) drainEvents.push(ev)
		})()
		const finishPromise = drainSession.finishAudio()
		await Bun.sleep(25)
		slowDrainFake.emit('message', {
			data: JSON.stringify({
				header: { event: 'result-generated' },
				payload: { output: { sentence: { text: 'part two.', sentence_end: true } } },
			}),
		})
		await Bun.sleep(25)
		slowDrainFake.emit('message', {
			data: JSON.stringify({ header: { event: 'task-finished' } }),
		})
		await finishPromise
		await drainConsumer
		expect(drainEvents.some((e) => e.type === 'final' && e.segmentText === 'part two.')).toBe(true)

		// Vocabulary creation error propagates cleanly
		const vocabErrAdapter = new DashScopeFunAsrAdapter({
			apiKey: 'sk-vocab-err',
			fetchImpl: mockFetch(async (_url, init) => {
				const body = JSON.parse(String(init?.body)) as { input?: { action?: string } }
				if (body.input?.action === 'list_vocabulary') {
					return new Response(JSON.stringify({ output: { vocabulary_list: [] } }), { status: 200 })
				}
				return new Response('quota exceeded', { status: 429 })
			}),
			wsFactory: () => createFakeDashScopeSocket().socket,
		})
		await expect(
			vocabErrAdapter.transcribeBatch(
				wav,
				{ sampleId: 's_ve', durationMs: 10, sampleRate: 16000 },
				{ hotwords: ['TermA'] },
				new AbortController().signal,
			),
		).rejects.toThrow('DashScope vocabulary HTTP 429')
	})

	test('AppSettingsStore, registry descriptor, and probe support dashscope credentials', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'speedo-dashscope-'))
		try {
			const store = new AppSettingsStore(join(dir, 'app.sqlite'), {
				DASHSCOPE_BASE_URL: 'https://ws-unit.cn-beijing.maas.aliyuncs.com/api/v1',
				DASHSCOPE_API_KEY: 'sk-env-secret',
			})
			expect(store.getRedacted().dashscope).toEqual({
				baseUrl: 'https://ws-unit.cn-beijing.maas.aliyuncs.com/api/v1',
				model: 'fun-asr-realtime',
				hasApiKey: true,
				keySource: 'settings',
			})

			const emptySettings = defaultSpeedoSettings({})
			expect(
				resolveDashScopeCredentials(emptySettings, { DASHSCOPE_API_KEY: 'sk-env-only' }).source,
			).toBe('env')
			expect(redactSpeedoSettings(emptySettings, {}).dashscope.hasApiKey).toBe(false)

			store.update({
				dashscope: {
					apiKey: 'sk-saved-key',
					model: 'fun-asr-realtime-2026-02-28',
				},
			})
			const resolved = resolveDashScopeCredentials(store.get(), {})
			expect(resolved.source).toBe('settings')
			expect(resolved.model).toBe('fun-asr-realtime-2026-02-28')

			const descriptors = listProviderDescriptors(store.get(), false)
			const desc = descriptors.find((d) => d.providerId === 'fun-asr-realtime')
			expect(desc?.integration.configGroup).toBe('dashscope')
			expect(desc?.capabilities.supportsBatch).toBe(true)
			expect(desc?.capabilities.supportsStreaming).toBe(true)
			expect(desc?.capabilities.supportsWordTimestamps).toBe(true)
			expect(desc?.capabilities.hotwordMaxTerms).toBe(500)

			const adapter = resolveProviderAdapter('fun-asr-realtime', store.get(), {
				mockEnabled: false,
			})
			expect(adapter.adapterKind).toBe('dashscope-fun-asr')

			const probeOk = await probeProviderConnection(
				'fun-asr-realtime',
				store.get(),
				false,
				mockFetch(
					async () => new Response(JSON.stringify({ output: { total: 1 } }), { status: 200 }),
				),
			)
			expect(probeOk.ok).toBe(true)

			const probeErr = await probeProviderConnection(
				'fun-asr-realtime',
				store.get(),
				false,
				mockFetch(async () => new Response('unauthorized', { status: 401 })),
			)
			expect(probeErr.ok).toBe(false)

			const prevDashKey = process.env.DASHSCOPE_API_KEY
			try {
				delete process.env.DASHSCOPE_API_KEY
				const probeNoKey = await probeProviderConnection(
					'fun-asr-realtime',
					emptySettings,
					false,
					mockFetch(async () => new Response('ok', { status: 200 })),
				)
				expect(probeNoKey.ok).toBe(false)
			} finally {
				if (prevDashKey !== undefined) {
					process.env.DASHSCOPE_API_KEY = prevDashKey
				}
			}
			store.close()
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	})
})
