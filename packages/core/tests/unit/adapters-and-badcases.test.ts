import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ManifestSample, SampleScoreRecord } from '@speedo/shared'

import {
	AzureMaiStreamAdapter,
	dedupeHypothesis,
	joinStreamSegments,
	type StreamSocketLike,
} from '../../src/adapters/azure-mai-stream.ts'
import { buildGeminiSttPrompt, GeminiSttAdapter } from '../../src/adapters/gemini-stt.ts'
import {
	buildLarkyAuthHeaders,
	buildLarkyMaiBatchUrl,
	buildLarkyMaiStreamUrl,
	isAllowedLarkyGatewayUrl,
	maskLarkyApiKey,
	readLarkyConfigFromEnvFile,
	resolveDefaultLarkyConfigPath,
} from '../../src/adapters/larky-auth.ts'
import { OpenAiWhisperHttpAdapter } from '../../src/adapters/openai-whisper-http.ts'
import {
	listProviderDescriptors,
	probeProviderConnection,
	resolveProviderAdapter,
} from '../../src/adapters/registry.ts'
import { buildCanonicalPcm16MonoWav, normalizeAnyPcmWavTo16kMono } from '../../src/audio/wav.ts'
import {
	defaultSpeedoSettings,
	readGeminiConfigFromMagpie,
	resolveGeminiCredentials,
	resolveLarkyMaiCredentials,
} from '../../src/db/app-settings.ts'
import {
	buildEvaluatedTitle,
	buildMagpiePrompt,
	invokeMagpieJudge,
	type MagpieGroupEvidenceInput,
	type MagpieRunEvidenceInput,
	parseMagpieJudgeResponse,
	summarizeStreamTraceRecords,
} from '../../src/judge/magpie-judge.ts'
import { analyzeBadCases, detectScriptMismatch } from '../../src/scoring/bad-cases.ts'

const mockFetch = (fn: () => Promise<Response>): typeof fetch =>
	Object.assign(fn, { preconnect: () => {} }) as typeof fetch

describe('AzureMaiStreamAdapter & Helpers', () => {
	test('dedupes overlapping deltas and joins multilingual segments cleanly', () => {
		expect(dedupeHypothesis('hello world', 'hello world today')).toBe('today')
		expect(dedupeHypothesis('你好世界', '世界真好')).toBe('真好')
		expect(joinStreamSegments(['Hello.', 'World'])).toBe('Hello. World')
		expect(joinStreamSegments(['你好', '世界'])).toBe('你好世界')
	})

	test('streams deltas, intermediate, completed, and drains cleanly on finishAudio', async () => {
		const sentMessages: Array<Record<string, unknown>> = []
		const listeners = new Map<string, Array<(ev: { data?: unknown; message?: unknown }) => void>>()
		const emit = (type: string, ev: { data?: unknown; message?: unknown } = {}) => {
			for (const fn of listeners.get(type) ?? []) fn(ev)
		}

		const fakeSocket: StreamSocketLike = {
			readyState: 1,
			send(raw: string) {
				const msg = JSON.parse(raw) as Record<string, unknown>
				sentMessages.push(msg)
				if (msg.type === 'session.update') {
					queueMicrotask(() =>
						emit('message', { data: JSON.stringify({ type: 'session.updated' }) }),
					)
				} else if (msg.type === 'input_audio_buffer.commit') {
					queueMicrotask(() =>
						emit('message', {
							data: JSON.stringify({
								type: 'conversation.item.input_audio_transcription.completed',
								transcript: 'hello speedo',
							}),
						}),
					)
				}
			},
			close() {},
			addEventListener(type, listener) {
				const list = listeners.get(type) ?? []
				list.push(listener)
				listeners.set(type, list)
			},
		}

		let seenWsUrl = ''
		let seenWsHeaders: Record<string, string> = {}
		const adapter = new AzureMaiStreamAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			drainQuietMs: 5,
			drainEmptyMs: 5,
			drainMaxMs: 50,
			wsFactory: (url, headers) => {
				seenWsUrl = url
				seenWsHeaders = headers
				queueMicrotask(() => emit('open'))
				return fakeSocket
			},
		})

		const ac = new AbortController()
		const session = await adapter.openStreamSession(
			{ sampleId: 's1', durationMs: 400, sampleRate: 16000 },
			{ language: 'en' },
			ac.signal,
		)
		expect(seenWsUrl).toBe('wss://larky.example.com/mai/mai/v1/realtime?intent=transcription')
		expect(seenWsHeaders).toEqual({ 'api-key': 'lky_test_secret' })

		const pcm = new Uint8Array(3200)
		await session.sendAudioChunk(pcm, 0)
		emit('message', {
			data: JSON.stringify({
				type: 'conversation.item.input_audio_transcription.delta',
				delta: 'hello ',
			}),
		})
		emit('message', {
			data: JSON.stringify({
				type: 'conversation.item.input_audio_transcription.intermediate',
				intermediate: 'hello spee',
			}),
		})
		await session.finishAudio()

		const received = []
		for await (const ev of session.events()) {
			received.push(ev)
		}

		expect(sentMessages.some((m) => m.type === 'session.update')).toBe(true)
		expect(sentMessages.some((m) => m.type === 'input_audio_buffer.append')).toBe(true)
		expect(received.some((e) => e.type === 'partial')).toBe(true)
		expect(received.some((e) => e.type === 'final' && e.cumulativeText === 'hello speedo')).toBe(
			true,
		)
		expect(received[received.length - 1]?.type).toBe('endpoint')
	})

	test('handles MAI handshake timeout, pre-handshake abort/close, and post-handshake WS errors', async () => {
		const noopSocket: StreamSocketLike = {
			readyState: 1,
			send() {},
			close() {},
			addEventListener() {},
		}
		const timeoutAdapter = new AzureMaiStreamAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			handshakeTimeoutMs: 5,
			wsFactory: () => noopSocket,
		})
		await expect(
			timeoutAdapter.openStreamSession(
				{ sampleId: 't1', durationMs: 100, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/Timed out waiting for MAI realtime/)

		const closeListeners: Array<() => void> = []
		const closingAdapter = new AzureMaiStreamAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			wsFactory: () => {
				queueMicrotask(() => {
					for (const fn of closeListeners) fn()
				})
				return {
					readyState: 3,
					send() {},
					close() {},
					addEventListener(t, fn) {
						if (t === 'close') closeListeners.push(fn as () => void)
					},
				}
			},
		})
		await expect(
			closingAdapter.openStreamSession(
				{ sampleId: 't2', durationMs: 100, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/closed before session\.updated/)

		const errListeners: Record<
			string,
			Array<(ev: { data?: unknown; message?: unknown }) => void>
		> = {}
		const postErrAdapter = new AzureMaiStreamAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			wsFactory: () => {
				queueMicrotask(() => {
					for (const fn of errListeners.open ?? []) fn({})
				})
				return {
					readyState: 1,
					send(raw) {
						const msg = JSON.parse(raw) as { type?: string }
						if (msg.type === 'session.update') {
							queueMicrotask(() => {
								for (const fn of errListeners.message ?? []) {
									fn({ data: JSON.stringify({ type: 'session.updated' }) })
								}
							})
						}
					},
					close() {},
					addEventListener(t, fn) {
						errListeners[t] = [...(errListeners[t] ?? []), fn]
					},
				}
			},
		})
		const sess = await postErrAdapter.openStreamSession(
			{ sampleId: 't3', durationMs: 100, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		for (const fn of errListeners.error ?? []) fn({ message: 'socket boom' })
		const drained = []
		for await (const ev of sess.events()) drained.push(ev)
		expect(drained.some((e) => e.type === 'error')).toBe(true)

		const ac = new AbortController()
		const abortAdapter = new AzureMaiStreamAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			handshakeTimeoutMs: 500,
			wsFactory: () => noopSocket,
		})
		setTimeout(() => ac.abort(), 5)
		await expect(
			abortAdapter.openStreamSession(
				{ sampleId: 't4', durationMs: 100, sampleRate: 16000 },
				{},
				ac.signal,
			),
		).rejects.toThrow(/Aborted/)
	})

	test('isolates per-item_id state against out-of-order empty completed events while preserving fallback and multi-item order', async () => {
		const listeners = new Map<string, Array<(ev: { data?: unknown; message?: unknown }) => void>>()
		const emit = (type: string, ev: { data?: unknown; message?: unknown } = {}) => {
			for (const fn of listeners.get(type) ?? []) fn(ev)
		}

		const createAdapter = () =>
			new AzureMaiStreamAdapter({
				baseUrl: 'https://larky.example.com/mai',
				apiKey: 'lky_test_secret',
				drainQuietMs: 5,
				drainEmptyMs: 5,
				drainMaxMs: 40,
				wsFactory: () => {
					listeners.clear()
					queueMicrotask(() => emit('open'))
					return {
						readyState: 1,
						send(raw: string) {
							const msg = JSON.parse(raw) as Record<string, unknown>
							if (msg.type === 'session.update') {
								queueMicrotask(() =>
									emit('message', { data: JSON.stringify({ type: 'session.updated' }) }),
								)
							}
						},
						close() {},
						addEventListener(type, listener) {
							const list = listeners.get(type) ?? []
							list.push(listener)
							listeners.set(type, list)
						},
					}
				},
			})

		// 1) Out-of-order empty completed on a separate item_id must not hijack active deltas
		const s1 = await createAdapter().openStreamSession(
			{ sampleId: 'ooo_empty', durationMs: 400, sampleRate: 16000 },
			{ language: 'zh' },
			new AbortController().signal,
		)
		emit('message', {
			data: JSON.stringify({
				type: 'conversation.item.input_audio_transcription.delta',
				item_id: 'item_main',
				delta: '如果那个节目',
			}),
		})
		emit('message', {
			data: JSON.stringify({
				type: 'conversation.item.input_audio_transcription.intermediate',
				item_id: 'item_main',
				intermediate: '但凡有别人',
			}),
		})
		emit('message', {
			data: JSON.stringify({
				type: 'conversation.item.input_audio_transcription.completed',
				item_id: 'item_empty_vad',
				transcript: '',
			}),
		})
		emit('message', {
			data: JSON.stringify({
				type: 'conversation.item.input_audio_transcription.completed',
				item_id: 'item_main',
				transcript: '如果那个节目但凡有别人做你们就去让他做',
			}),
		})
		await s1.finishAudio()
		const events1 = []
		for await (const ev of s1.events()) events1.push(ev)
		expect(events1[events1.length - 1]?.cumulativeText).toBe(
			'如果那个节目但凡有别人做你们就去让他做',
		)

		// 2) Same item_id empty completed falls back cleanly to its own deltas; multiple items join cleanly
		const s2 = await createAdapter().openStreamSession(
			{ sampleId: 'multi_item', durationMs: 600, sampleRate: 16000 },
			{ language: 'en' },
			new AbortController().signal,
		)
		emit('message', {
			data: JSON.stringify({
				type: 'conversation.item.input_audio_transcription.delta',
				item_id: 'item_1',
				delta: 'First part.',
			}),
		})
		emit('message', {
			data: JSON.stringify({
				type: 'conversation.item.input_audio_transcription.completed',
				item_id: 'item_1',
				transcript: '',
			}),
		})
		emit('message', {
			data: JSON.stringify({
				type: 'conversation.item.input_audio_transcription.completed',
				item_id: 'item_2',
				transcript: 'Second part.',
			}),
		})
		await s2.finishAudio()
		const events2 = []
		for await (const ev of s2.events()) events2.push(ev)
		expect(events2[events2.length - 1]?.cumulativeText).toBe('First part. Second part.')
	})

	test('rejects disallowed Larky gateway URLs and missing API keys cleanly', async () => {
		const badAdapter = new AzureMaiStreamAdapter({
			baseUrl: 'http://169.254.169.254/latest',
			apiKey: 'lky_test_secret',
		})
		await expect(
			badAdapter.openStreamSession(
				{ sampleId: 's1', durationMs: 200, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/Invalid or unconfigured Larky MAI gateway URL/)

		const missingKeyAdapter = new AzureMaiStreamAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: '',
		})
		await expect(
			missingKeyAdapter.openStreamSession(
				{ sampleId: 's1', durationMs: 200, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/Larky API key is not configured/)
	})
})

describe('OpenAiWhisperHttpAdapter', () => {
	test('honestly declares supportsStreaming=false and converts word timestamps to ms', async () => {
		let postedUrl = ''
		let callerHeader = ''
		const adapter = new OpenAiWhisperHttpAdapter({
			baseUrl: 'http://127.0.0.1:37070/v1/',
			model: 'whisper-large-v3-turbo',
			fetchImpl: (async (url, init) => {
				postedUrl = String(url)
				callerHeader = new Headers(init?.headers).get('x-kiwy-caller') ?? ''
				return new Response(
					JSON.stringify({
						text: 'hello local whisper',
						words: [
							{ word: 'hello', start: 0.12, end: 0.45 },
							{ word: 'whisper', start: 0.8, end: 1.2 },
						],
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } },
				)
			}) as typeof fetch,
		})

		expect(adapter.capabilities.supportsBatch).toBe(true)
		expect(adapter.capabilities.supportsStreaming).toBe(false)

		const wav = buildCanonicalPcm16MonoWav(new Uint8Array(3200), 16000)
		const out = await adapter.transcribeBatch(
			wav,
			{ sampleId: 'w1', durationMs: 100, sampleRate: 16000 },
			{ hotwords: ['Speedo'] },
			new AbortController().signal,
		)

		expect(postedUrl).toBe('http://127.0.0.1:37070/v1/audio/transcriptions')
		expect(callerHeader).toBe('speedo')
		expect(out.text).toBe('hello local whisper')
		expect(out.words?.[0]).toEqual({ word: 'hello', startMs: 120, endMs: 450 })
	})

	test('supports disabled word timestamps, x-decode-ms header, and omits language for zh-en', async () => {
		let seenLanguage: FormDataEntryValue | null = 'sentinel'
		let seenGranularity: FormDataEntryValue | null = 'sentinel'
		const adapter = new OpenAiWhisperHttpAdapter({
			providerId: 'qwen3-asr',
			displayName: 'Qwen3-ASR 1.7B',
			baseUrl: 'http://127.0.0.1:37070/v1',
			model: 'qwen3-asr-1.7b',
			capabilities: { supportsWordTimestamps: false },
			fetchImpl: (async (_url, init) => {
				const body = init?.body as FormData
				seenLanguage = body.get('language')
				seenGranularity = body.get('timestamp_granularities[]')
				return new Response(
					JSON.stringify({
						text: '你好 world',
						words: [],
					}),
					{
						status: 200,
						headers: {
							'Content-Type': 'application/json',
							'X-Decode-Ms': '123.45',
						},
					},
				)
			}) as typeof fetch,
		})

		expect(adapter.capabilities.supportsStreaming).toBe(false)
		expect(adapter.capabilities.supportsWordTimestamps).toBe(false)

		const wav = buildCanonicalPcm16MonoWav(new Uint8Array(3200), 16000)
		const out = await adapter.transcribeBatch(
			wav,
			{ sampleId: 'q1', durationMs: 100, sampleRate: 16000 },
			{ language: 'zh-en' },
			new AbortController().signal,
		)

		expect(seenLanguage).toBeNull()
		expect(seenGranularity).toBeNull()
		expect(out.text).toBe('你好 world')
		expect(out.words).toBeUndefined()
		expect(out.engineReportedDecodeMs).toBe(123.45)
	})
})

describe('WAV Resampler, Redaction, BadCase Analyzer & Magpie Parser', () => {
	test('downsamples stereo 48kHz PCM16 WAV into canonical 16kHz mono PCM16 WAV', () => {
		const frames = 4800 // 100ms at 48kHz
		const buf = new Uint8Array(44 + frames * 4)
		const view = new DataView(buf.buffer)
		const writeStr = (off: number, s: string) => {
			for (let i = 0; i < s.length; i++) buf[off + i] = s.charCodeAt(i)
		}
		writeStr(0, 'RIFF')
		view.setUint32(4, buf.byteLength - 8, true)
		writeStr(8, 'WAVE')
		writeStr(12, 'fmt ')
		view.setUint32(16, 16, true)
		view.setUint16(20, 1, true)
		view.setUint16(22, 2, true)
		view.setUint32(24, 48000, true)
		view.setUint32(28, 48000 * 4, true)
		view.setUint16(32, 4, true)
		view.setUint16(34, 16, true)
		writeStr(36, 'data')
		view.setUint32(40, frames * 4, true)

		const res = normalizeAnyPcmWavTo16kMono(buf)
		expect(res.parsed.sampleRate).toBe(16000)
		expect(res.parsed.channels).toBe(1)
		expect(res.parsed.durationMs).toBe(100)
	})

	test('validates Larky gateway URLs, masks API keys, and reads isolated env files safely', () => {
		expect(isAllowedLarkyGatewayUrl('https://larky.example.com/mai')).toBe(true)
		expect(isAllowedLarkyGatewayUrl('http://127.0.0.1:37071/mai')).toBe(true)
		expect(isAllowedLarkyGatewayUrl('http://localhost:8080/mai')).toBe(true)
		expect(isAllowedLarkyGatewayUrl('http://[::1]:8080/mai')).toBe(true)
		expect(isAllowedLarkyGatewayUrl('http://larky.example.com/mai')).toBe(false)
		expect(isAllowedLarkyGatewayUrl('http://169.254.169.254/latest')).toBe(false)
		expect(isAllowedLarkyGatewayUrl('https://169.254.169.254/mai')).toBe(false)
		expect(isAllowedLarkyGatewayUrl('https://metadata.google.internal/mai')).toBe(false)
		expect(isAllowedLarkyGatewayUrl('https://[fe80::1]/mai')).toBe(false)
		expect(isAllowedLarkyGatewayUrl('https://[::ffff:169.254.169.254]/mai')).toBe(false)
		expect(isAllowedLarkyGatewayUrl('https://user:pass@larky.example.com/mai')).toBe(false)
		expect(isAllowedLarkyGatewayUrl('ftp://larky.example.com/mai')).toBe(false)
		expect(isAllowedLarkyGatewayUrl('not-a-url')).toBe(false)
		expect(isAllowedLarkyGatewayUrl('')).toBe(false)

		expect(buildLarkyMaiBatchUrl('https://larky.example.com/mai/')).toBe(
			'https://larky.example.com/mai/speechtotext/transcriptions:transcribe?api-version=2025-10-15',
		)
		expect(buildLarkyMaiStreamUrl('https://larky.example.com/mai/')).toBe(
			'wss://larky.example.com/mai/mai/v1/realtime?intent=transcription',
		)
		expect(buildLarkyMaiStreamUrl('http://127.0.0.1:37071/mai/')).toBe(
			'ws://127.0.0.1:37071/mai/mai/v1/realtime?intent=transcription',
		)
		expect(buildLarkyAuthHeaders(' lky_test_secret ')).toEqual({ 'api-key': 'lky_test_secret' })

		expect(maskLarkyApiKey('')).toBe('')
		expect(maskLarkyApiKey('short')).toBe('sh****')
		expect(maskLarkyApiKey('lky_test_secret')).toBe('lky_test****')
		expect(maskLarkyApiKey('custom_secret_token')).toBe('cust****')

		// Test isolation: inside bun test (NODE_ENV=test), default path returns null
		expect(resolveDefaultLarkyConfigPath({})).toBeNull()
		expect(resolveDefaultLarkyConfigPath({ LARKY_CONFIG_PATH: '/tmp/custom.env' })).toBe(
			'/tmp/custom.env',
		)
		expect(resolveDefaultLarkyConfigPath({ LARKY_CONFIG_DIR: '/tmp/larky-dir' })).toBe(
			'/tmp/larky-dir/keys/speedo.env',
		)

		const tmpDir = mkdtempSync(join(tmpdir(), 'speedo-larky-env-'))
		try {
			const envFile = join(tmpDir, 'speedo.env')
			writeFileSync(
				envFile,
				'# comment\nINVALID_LINE\nLARKY_MAI_BASE_URL="https://larky.example.com/mai/"\nLARKY_API_KEY=\'lky_file_secret\'\n',
			)
			const emptyFile = join(tmpDir, 'empty.env')
			writeFileSync(emptyFile, '# only comments\nOTHER=1\n')

			expect(readLarkyConfigFromEnvFile(join(tmpDir, 'missing.env'))).toBeNull()
			expect(readLarkyConfigFromEnvFile(emptyFile)).toBeNull()
			expect(readLarkyConfigFromEnvFile(envFile)).toEqual({
				baseUrl: 'https://larky.example.com/mai',
				apiKey: 'lky_file_secret',
			})
			// Cache hit branch
			expect(readLarkyConfigFromEnvFile(envFile)?.apiKey).toBe('lky_file_secret')

			const baseSettings = defaultSpeedoSettings({})
			expect(resolveLarkyMaiCredentials(baseSettings, {}, envFile)).toEqual({
				baseUrl: 'https://larky.example.com/mai',
				apiKey: 'lky_file_secret',
				source: 'file',
			})
			expect(
				resolveLarkyMaiCredentials(
					baseSettings,
					{ LARKY_MAI_BASE_URL: 'https://env.larky.example.com/mai', LARKY_API_KEY: 'lky_env_key' },
					envFile,
				),
			).toEqual({
				baseUrl: 'https://env.larky.example.com/mai',
				apiKey: 'lky_env_key',
				source: 'env',
			})
			expect(
				resolveLarkyMaiCredentials(
					{
						...baseSettings,
						azureMai: {
							...baseSettings.azureMai,
							baseUrl: 'https://saved.larky.example.com/mai',
							apiKey: 'lky_saved_key',
						},
					},
					{ LARKY_API_KEY: 'lky_env_key' },
					envFile,
				),
			).toEqual({
				baseUrl: 'https://saved.larky.example.com/mai',
				apiKey: 'lky_saved_key',
				source: 'settings',
			})
			expect(resolveLarkyMaiCredentials(baseSettings, {}, '').source).toBe('none')
		} finally {
			rmSync(tmpDir, { recursive: true, force: true })
		}
	})

	test('analyzes Bad Cases across redlines, format divergence, entities, and confusions', () => {
		const samples: ManifestSample[] = [
			{
				sampleId: 'sil_1',
				tier: 'tier0_smoke',
				audio: {
					relativePath: 'audio/sil_1.wav',
					sha256: 'a',
					durationMs: 2000,
					sampleRate: 16000,
					speechOnsetMs: null,
					speechOffsetMs: null,
				},
				groundTruth: {
					language: 'none',
					refFormatted: '',
					refSpoken: '',
					entities: [],
					isNonSpeechFixture: true,
				},
				wordAlignments: [],
				tags: {
					slice: 'redline_and_longform',
					subslice: 'redline_nonspeech',
					domain: 'synthetic',
					acoustic: 'silence',
					phenomena: ['silence'],
					speakerId: 'sys',
					source: 'test',
					hasWordAlignments: false,
				},
			},
			{
				sampleId: 'fmt_1',
				tier: 'tier0_smoke',
				audio: {
					relativePath: 'audio/fmt_1.wav',
					sha256: 'b',
					durationMs: 2000,
					sampleRate: 16000,
					speechOnsetMs: 100,
					speechOffsetMs: 1800,
				},
				groundTruth: {
					language: 'en',
					refFormatted: 'Hello, Speedo 2026!',
					refSpoken: 'hello speedo twenty twenty six',
					entities: ['Speedo', 'Kubernetes'],
					isNonSpeechFixture: false,
				},
				wordAlignments: [],
				tags: {
					slice: 'entity_and_itn',
					subslice: 'en_strict_itn',
					domain: 'tech',
					acoustic: 'clean',
					phenomena: ['entity'],
					speakerId: 'spk1',
					source: 'test',
					hasWordAlignments: false,
				},
			},
		]

		const scores: SampleScoreRecord[] = [
			{
				runId: 'r1',
				sampleId: 'sil_1',
				callStatus: 'ok',
				errorMessage: null,
				hypRaw: 'Thank you.',
				hypNormalized: 'thank you',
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
				falseEmission: 1,
				hasLooping: 0,
				wallElapsedMs: 120,
				engineDecodeMs: 50,
				ttftMs: null,
				wfcMedianMs: null,
				stableLatencyMedianMs: null,
				endpointLatencyMs: null,
				prematureCutoff: 0,
				neFormatted: null,
				neNormalized: null,
				wordTimings: [],
				auditTag: 'confirmed_model_bug',
			},
			{
				runId: 'r1',
				sampleId: 'fmt_1',
				callStatus: 'ok',
				errorMessage: null,
				hypRaw: 'hello Speedo twenty twenty six',
				hypNormalized: 'hello speedo twenty twenty six',
				normAlignment: [{ op: 'eq', ref: 'hello', hyp: 'hello' }],
				fmtAlignment: [{ op: 'sub', ref: '2026!', hyp: 'twenty' }],
				normS: 0,
				normD: 0,
				normI: 0,
				normN: 5,
				normErrorRate: 0,
				fmtS: 1,
				fmtD: 0,
				fmtI: 0,
				fmtN: 3,
				fmtErrorRate: 0.333,
				entityTotal: 2,
				entityHits: 1,
				tail3ExactMatch: 1,
				falseEmission: 0,
				hasLooping: 0,
				wallElapsedMs: 140,
				engineDecodeMs: 60,
				ttftMs: null,
				wfcMedianMs: null,
				stableLatencyMedianMs: null,
				endpointLatencyMs: null,
				prematureCutoff: 0,
				neFormatted: null,
				neNormalized: null,
				wordTimings: [],
			},
		]

		// Add a second format-only divergence so formatDivergences.sort runs on real ties
		const baseSample = samples[1]
		const baseScore = scores[1]
		if (!baseSample || !baseScore) throw new Error('Expected fmt_1 fixture')
		const secondFmtSample: ManifestSample = {
			...baseSample,
			sampleId: 'fmt_2',
		}
		const secondFmtScore: SampleScoreRecord = {
			...baseScore,
			sampleId: 'fmt_2',
			fmtErrorRate: 0.66,
		}
		const report = analyzeBadCases('r1', [...samples, secondFmtSample], [...scores, secondFmtScore])
		expect(report.summary.redlineCount).toBe(1)
		expect(report.summary.formatOnlyDivergenceCount).toBe(2)
		expect(report.formatDivergences[0]?.sampleId).toBe('fmt_2')
		expect(report.summary.entityMissOccurrences).toBe(2)
		expect(report.summary.auditedCount).toBe(1)
		expect(report.entityMisses[0]?.entity).toBe('Kubernetes')

		// Exercise timeout, error, empty, looping, prematureCutoff, and alignment confusions
		const richSamples = [...samples]
		const richScores: SampleScoreRecord[] = [
			...scores,
			{
				...baseScore,
				sampleId: 'fmt_1',
				callStatus: 'timeout',
				errorMessage: null,
				normErrorRate: 0.5,
				normAlignment: [{ op: 'sub', ref: 'speedo', hyp: 'spido' }],
				hasLooping: 1,
				prematureCutoff: 1,
			},
			{
				...baseScore,
				sampleId: 'fmt_1',
				callStatus: 'error',
				errorMessage: 'upstream 500',
				normErrorRate: 0.4,
				normAlignment: [{ op: 'del', ref: 'world', hyp: undefined }],
			},
			{
				...baseScore,
				sampleId: 'fmt_1',
				callStatus: 'empty',
				errorMessage: null,
				hypRaw: '',
				normErrorRate: 1,
				normAlignment: [{ op: 'ins', ref: undefined, hyp: 'uh' }],
			},
		]
		const detailed = analyzeBadCases('r2', richSamples, richScores)
		expect(detailed.redlineBreaches.length).toBe(4)
		expect(detailed.topConfusions.length).toBe(3)
		expect(detailed.summary.trueAcousticErrorCount).toBe(3)
		expect(detailed.diagnostics?.editBreakdown.totalEdits).toBe(0)
		expect(
			detailed.diagnostics?.unexpectedBehaviors.find((b) => b.key === 'RepeatingInput')?.count,
		).toBe(1)
		expect(
			detailed.diagnostics?.unexpectedBehaviors.find((b) => b.key === 'NoMeaningfulOutput')?.count,
		).toBe(1)
		expect(
			detailed.diagnostics?.unexpectedBehaviors.find((b) => b.key === 'PrematureCutoff')?.count,
		).toBe(1)

		// Script mismatch & CJK CER mode + Hallucination spike diagnostics
		expect(detectScriptMismatch('zh-tw', '這是一個測試電話會議', '这是一个测试电话会议')).toBe(true)
		expect(detectScriptMismatch('zh', '你好世界', 'hello world test')).toBe(true)
		expect(detectScriptMismatch('en', 'hello world test', '你好世界测试')).toBe(true)
		expect(detectScriptMismatch('en', 'hello world', 'hello world')).toBe(false)
		expect(detectScriptMismatch('zh', '你好', 'hi')).toBe(false)

		const speechSampleTemplate = samples[1]
		if (!speechSampleTemplate) throw new Error('Expected speech sample fixture')
		const zhTwSamples: ManifestSample[] = [
			{
				...speechSampleTemplate,
				sampleId: 'zh_tw_1',
				groundTruth: {
					language: 'zh-tw',
					refFormatted: '這是一個測試',
					refSpoken: '這是一個測試',
					entities: [],
					isNonSpeechFixture: false,
				},
			},
			{
				...speechSampleTemplate,
				sampleId: 'zh_ins_1',
				groundTruth: {
					language: 'zh',
					refFormatted: '你好',
					refSpoken: '你好',
					entities: [],
					isNonSpeechFixture: false,
				},
			},
		]
		const zhTwScores: SampleScoreRecord[] = [
			{
				...baseScore,
				sampleId: 'zh_tw_1',
				hypRaw: '这是一个测试',
				hypNormalized: '这是一个测试',
				normS: 1,
				normD: 0,
				normI: 0,
				normN: 6,
				normErrorRate: 1 / 6,
			},
			{
				...baseScore,
				sampleId: 'zh_ins_1',
				hypRaw: '你好啊哈哈哈',
				hypNormalized: '你好啊哈哈哈',
				normS: 0,
				normD: 0,
				normI: 4,
				normN: 2,
				normErrorRate: 2,
			},
		]
		const zhDiag = analyzeBadCases('r3', zhTwSamples, zhTwScores)
		expect(zhDiag.diagnostics?.editBreakdown.totalEdits).toBe(5)
		expect(zhDiag.diagnostics?.isCharModeDominant).toBe(true)
		expect(zhDiag.diagnostics?.cer).not.toBeNull()
		expect(zhDiag.diagnostics?.ser).toBe(1)
		expect(zhDiag.diagnostics?.overallScore5).toBeLessThan(5)
		expect(
			zhDiag.diagnostics?.unexpectedBehaviors.find((b) => b.key === 'IncorrectLanguage')?.sampleIds,
		).toContain('zh_tw_1')
		expect(
			zhDiag.diagnostics?.unexpectedBehaviors.find((b) => b.key === 'Hallucination')?.sampleIds,
		).toContain('zh_ins_1')
	})

	test('lists providers, resolves adapters, and probes connections across mock & injected fetch states', async () => {
		const tmpDir = mkdtempSync(join(tmpdir(), 'speedo-provider-test-'))
		try {
			const missingMagpiePath = join(tmpDir, 'missing-magpie.json')
			const magpieFile = join(tmpDir, 'providers.json')
			writeFileSync(
				magpieFile,
				JSON.stringify([
					{ id: 'openai', key: 'ignored' },
					{
						id: 'google',
						key: 'magpie-secret-gemini-key',
						gemini: 'https://generativelanguage.googleapis.com/v1beta/',
					},
				]),
			)
			const badMagpieFile = join(tmpDir, 'bad.json')
			writeFileSync(badMagpieFile, '{not valid json')

			const settings = defaultSpeedoSettings({})
			settings.azureMai.baseUrl = 'https://larky.example.com/mai'
			settings.azureMai.apiKey = 'lky_test_secret'

			expect(readGeminiConfigFromMagpie(missingMagpiePath)).toBeNull()
			expect(readGeminiConfigFromMagpie(badMagpieFile)).toBeNull()
			expect(readGeminiConfigFromMagpie(magpieFile)).toEqual({
				apiKey: 'magpie-secret-gemini-key',
				baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
			})

			expect(resolveGeminiCredentials(settings, {}, missingMagpiePath).source).toBe('none')
			expect(resolveGeminiCredentials(settings, {}, magpieFile).source).toBe('magpie')
			expect(
				resolveGeminiCredentials(settings, { GEMINI_API_KEY: 'env-key' }, magpieFile).source,
			).toBe('env')
			expect(
				resolveGeminiCredentials(
					{ ...settings, gemini: { ...settings.gemini, apiKey: 'saved-key' } },
					{ GEMINI_API_KEY: 'env-key' },
					magpieFile,
				).source,
			).toBe('settings')

			const withoutMock = listProviderDescriptors(settings, false, {
				magpieProvidersPath: magpieFile,
			})
			expect(withoutMock.map((p) => p.providerId)).toEqual([
				'azure-mai-2.5',
				'azure-mai-2',
				'azure-mai-2-stream',
				'gemini-transcribe-1',
				'gemini-transcribe-live-1',
				'gemini-2.5-flash',
				'gemini-3.8-flash',
				'odesa-1-pro',
				'fun-asr-realtime',
				'local-whisper-http',
				'qwen3-asr',
				'cohere-transcribe-2',
				'cohere-transcribe-2-nano',
			])
			expect(withoutMock.find((p) => p.providerId === 'gemini-2.5-flash')?.configured).toBe(true)
			expect(withoutMock.find((p) => p.providerId === 'qwen3-asr')?.displayName).toBe(
				'Qwen3-ASR 1.7B',
			)

			const qwenVariants = [
				'qwen3-asr-1.7b-8bit',
				'qwen3-asr-1.7b-4bit',
				'qwen3-asr-0.6b',
				'qwen3-asr-custom-2b',
				'',
			]
			const mappedQwenNames = qwenVariants.map(
				(model) =>
					listProviderDescriptors(
						{
							...settings,
							localEngines: {
								...settings.localEngines,
								'qwen3-asr': { baseUrl: 'http://127.0.0.1:37070/v1', model },
							},
						},
						false,
						{ magpieProvidersPath: magpieFile },
					).find((p) => p.providerId === 'qwen3-asr')?.displayName,
			)
			expect(mappedQwenNames).toEqual([
				'Qwen3-ASR 1.7B (8-bit)',
				'Qwen3-ASR 1.7B (4-bit)',
				'Qwen3-ASR 0.6B',
				'Qwen3 ASR Custom 2B',
				'Qwen3-ASR',
			])

			const unconfiguredGemini = listProviderDescriptors(settings, false, {
				magpieProvidersPath: missingMagpiePath,
			})
			expect(unconfiguredGemini.find((p) => p.providerId === 'gemini-3.8-flash')?.configured).toBe(
				false,
			)

			const withMock = listProviderDescriptors(settings, true, {
				magpieProvidersPath: magpieFile,
			})
			expect(withMock.some((p) => p.providerId === 'mock')).toBe(true)

			expect(resolveProviderAdapter('azure-mai-2.5', settings).providerId).toBe('azure-mai-2.5')
			expect(resolveProviderAdapter('azure-mai-2', settings).providerId).toBe('azure-mai-2')
			expect(resolveProviderAdapter('azure-mai-2-stream', settings).providerId).toBe(
				'azure-mai-2-stream',
			)
			expect(
				resolveProviderAdapter('gemini-2.5-flash', settings, {
					magpieProvidersPath: magpieFile,
				}).providerId,
			).toBe('gemini-2.5-flash')
			expect(
				resolveProviderAdapter('gemini-3.8-flash', settings, {
					magpieProvidersPath: magpieFile,
				}).providerId,
			).toBe('gemini-3.8-flash')
			expect(resolveProviderAdapter('local-whisper-http', settings).providerId).toBe(
				'local-whisper-http',
			)
			const qwenAdapter = resolveProviderAdapter('qwen3-asr', settings)
			expect(qwenAdapter.providerId).toBe('qwen3-asr')
			expect(qwenAdapter.capabilities.supportsStreaming).toBe(false)
			expect(qwenAdapter.capabilities.supportsWordTimestamps).toBe(false)
			expect(resolveProviderAdapter('mock', settings).providerId).toBe('mock')
			const mockedRegistered = resolveProviderAdapter('gemini-2.5-flash', settings, {
				mockEnabled: true,
			})
			expect(mockedRegistered.adapterKind).toBe('mock')
			expect(mockedRegistered.providerId).toBe('gemini-2.5-flash')
			expect(mockedRegistered.capabilities.supportsStreaming).toBe(false)
			expect(() => resolveProviderAdapter('unknown-id', settings)).toThrow(/Unknown provider/)

			expect(
				buildGeminiSttPrompt({
					language: 'zh',
					hotwords: ['Speedo', 'Basalt'],
				}),
			).toContain('Speedo, Basalt')

			let seenHeader = ''
			const gemAdapter = new GeminiSttAdapter({
				providerId: 'gemini-2.5-flash',
				model: 'gemini-2.5-flash',
				apiKey: 'secret-gem',
				keySource: 'magpie',
				fetchImpl: Object.assign(
					async (_url: RequestInfo | URL, init?: RequestInit) => {
						seenHeader = ((init?.headers as Record<string, string>)['x-goog-api-key'] ??
							'') as string
						return new Response(
							JSON.stringify({
								modelVersion: 'gemini-2.5-flash',
								candidates: [
									{ content: { parts: [{ text: 'hello world' }] }, finishReason: 'STOP' },
								],
								usageMetadata: { totalTokenCount: 12 },
							}),
							{ status: 200 },
						)
					},
					{ preconnect: () => {} },
				) as typeof fetch,
			})
			await gemAdapter.warmup(new Uint8Array([1, 2, 3]), { language: 'en' })
			expect(seenHeader).toBe('secret-gem')
			const gemRes = await gemAdapter.transcribeBatch(
				new Uint8Array([1, 2, 3]),
				{ sampleId: 's1', durationMs: 500, sampleRate: 16000 },
				{},
				new AbortController().signal,
			)
			expect(gemRes.text).toBe('hello world')

			const errGemAdapter = new GeminiSttAdapter({
				providerId: 'gemini-3.8-flash',
				model: 'gemini-3.8-flash',
				apiKey: 'secret-gem',
				fetchImpl: mockFetch(async () => new Response('bad request', { status: 400 })),
			})
			await expect(
				errGemAdapter.transcribeBatch(
					new Uint8Array([1]),
					{ sampleId: 's2', durationMs: 500, sampleRate: 16000 },
					{},
					new AbortController().signal,
				),
			).rejects.toThrow(/Gemini STT HTTP 400/)

			const unauthGem = new GeminiSttAdapter({
				providerId: 'gemini-2.5-flash',
				model: 'gemini-2.5-flash',
				apiKey: '',
			})
			await expect(
				unauthGem.transcribeBatch(
					new Uint8Array([1]),
					{ sampleId: 's3', durationMs: 500, sampleRate: 16000 },
					{},
					new AbortController().signal,
				),
			).rejects.toThrow(/Gemini API key is not configured/)

			expect(
				(
					await probeProviderConnection('gemini-2.5-flash', settings, false, fetch, {
						magpieProvidersPath: missingMagpiePath,
					})
				).ok,
			).toBe(false)
			expect(
				(
					await probeProviderConnection(
						'gemini-2.5-flash',
						settings,
						false,
						mockFetch(async () => new Response('{}', { status: 200 })),
						{ magpieProvidersPath: magpieFile },
					)
				).ok,
			).toBe(true)
			expect(
				(
					await probeProviderConnection(
						'gemini-3.8-flash',
						settings,
						false,
						mockFetch(async () => new Response('not found', { status: 404 })),
						{ magpieProvidersPath: magpieFile },
					)
				).ok,
			).toBe(false)
			expect(
				(
					await probeProviderConnection(
						'gemini-3.8-flash',
						settings,
						false,
						mockFetch(async () => {
							throw new Error('network down')
						}),
						{ magpieProvidersPath: magpieFile },
					)
				).ok,
			).toBe(false)

			expect((await probeProviderConnection('mock', settings, false)).ok).toBe(true)
			expect((await probeProviderConnection('magpie-judge', settings, true)).ok).toBe(true)

			const okMagpie = await probeProviderConnection(
				'magpie-judge',
				settings,
				false,
				mockFetch(
					async () =>
						new Response(JSON.stringify({ data: [{ id: settings.magpie.model }] }), {
							status: 200,
						}),
				),
			)
			expect(okMagpie.ok).toBe(true)

			const missingModelMagpie = await probeProviderConnection(
				'magpie-judge',
				settings,
				false,
				mockFetch(
					async () =>
						new Response(JSON.stringify({ data: [{ id: 'other-model' }] }), {
							status: 200,
						}),
				),
			)
			expect(missingModelMagpie.ok).toBe(false)

			const errMagpie = await probeProviderConnection(
				'magpie-judge',
				settings,
				false,
				mockFetch(async () => new Response('down', { status: 503 })),
			)
			expect(errMagpie.ok).toBe(false)

			const throwMagpie = await probeProviderConnection(
				'magpie-judge',
				settings,
				false,
				mockFetch(async () => {
					throw new Error('ECONNREFUSED')
				}),
			)
			expect(throwMagpie.ok).toBe(false)

			const okWhisper = await probeProviderConnection(
				'local-whisper-http',
				settings,
				false,
				mockFetch(async () => new Response('{}', { status: 200 })),
			)
			expect(okWhisper.ok).toBe(true)

			const badWhisper = await probeProviderConnection(
				'local-whisper-http',
				settings,
				false,
				mockFetch(async () => new Response('err', { status: 500 })),
			)
			expect(badWhisper.ok).toBe(false)

			const throwWhisper = await probeProviderConnection(
				'local-whisper-http',
				settings,
				false,
				mockFetch(async () => {
					throw new Error('timeout')
				}),
			)
			expect(throwWhisper.ok).toBe(false)

			const okQwen = await probeProviderConnection(
				'qwen3-asr',
				settings,
				false,
				mockFetch(async () => new Response('{}', { status: 200 })),
			)
			expect(okQwen.ok).toBe(true)

			const badQwen = await probeProviderConnection(
				'qwen3-asr',
				settings,
				false,
				mockFetch(async () => new Response('err', { status: 500 })),
			)
			expect(badQwen.ok).toBe(false)

			const throwQwen = await probeProviderConnection(
				'qwen3-asr',
				settings,
				false,
				mockFetch(async () => {
					throw new Error('ECONNREFUSED')
				}),
			)
			expect(throwQwen.ok).toBe(false)

			const unconfiguredMai = {
				...settings,
				azureMai: { ...settings.azureMai, baseUrl: '', apiKey: '' },
			}
			expect((await probeProviderConnection('azure-mai-2.5', unconfiguredMai, false)).ok).toBe(
				false,
			)
			const missingKeyMai = {
				...settings,
				azureMai: { ...settings.azureMai, apiKey: '' },
			}
			expect((await probeProviderConnection('azure-mai-2.5', missingKeyMai, false)).ok).toBe(false)
			expect((await probeProviderConnection('azure-mai-2-stream', unconfiguredMai, false)).ok).toBe(
				false,
			)
			expect((await probeProviderConnection('azure-mai-2-stream', missingKeyMai, false)).ok).toBe(
				false,
			)

			const okMaiBatch = await probeProviderConnection(
				'azure-mai-2.5',
				settings,
				false,
				mockFetch(async () => new Response('{"status":"ok"}', { status: 200 })),
			)
			expect(okMaiBatch.ok).toBe(true)
			const badMaiBatch = await probeProviderConnection(
				'azure-mai-2.5',
				settings,
				false,
				mockFetch(async () => new Response('down', { status: 503 })),
			)
			expect(badMaiBatch.ok).toBe(false)
			const throwMaiBatch = await probeProviderConnection(
				'azure-mai-2.5',
				settings,
				false,
				mockFetch(async () => {
					throw new Error('ECONNREFUSED')
				}),
			)
			expect(throwMaiBatch.ok).toBe(false)

			const okMai2Batch = await probeProviderConnection(
				'azure-mai-2',
				settings,
				false,
				mockFetch(async () => new Response('{"status":"ok"}', { status: 200 })),
			)
			expect(okMai2Batch.ok).toBe(true)

			const wsListeners: Record<string, Array<(ev: { data?: unknown }) => void>> = {}
			let probeWsUrl = ''
			let probeWsHeaders: Record<string, string> = {}
			const okMaiStream = await probeProviderConnection(
				'azure-mai-2-stream',
				settings,
				false,
				fetch,
				{
					wsFactory: (url, headers) => {
						probeWsUrl = url
						probeWsHeaders = headers
						queueMicrotask(() => {
							for (const fn of wsListeners.open ?? []) fn({})
						})
						return {
							readyState: 1,
							send() {
								queueMicrotask(() => {
									for (const fn of wsListeners.message ?? []) {
										fn({ data: JSON.stringify({ type: 'session.updated' }) })
									}
								})
							},
							close() {},
							addEventListener(t, fn) {
								wsListeners[t] = [...(wsListeners[t] ?? []), fn]
							},
						}
					},
				},
			)
			expect(okMaiStream.ok).toBe(true)
			expect(probeWsUrl).toBe('wss://larky.example.com/mai/mai/v1/realtime?intent=transcription')
			expect(probeWsHeaders).toEqual({ 'api-key': 'lky_test_secret' })

			const errWsListeners: Record<string, Array<(ev: { data?: unknown }) => void>> = {}
			const failMaiStream = await probeProviderConnection(
				'azure-mai-2-stream',
				settings,
				false,
				fetch,
				{
					wsFactory: () => {
						queueMicrotask(() => {
							for (const fn of errWsListeners.error ?? []) fn({})
						})
						return {
							readyState: 3,
							send() {},
							close() {},
							addEventListener(t, fn) {
								errWsListeners[t] = [...(errWsListeners[t] ?? []), fn]
							},
						}
					},
				},
			)
			expect(failMaiStream.ok).toBe(false)
			expect((await probeProviderConnection('unknown', settings, false)).ok).toBe(false)
		} finally {
			rmSync(tmpDir, { recursive: true, force: true })
		}
	})

	test('parses <verdict_json>, fenced JSON, group prompts, and invokes Magpie over SSE & JSON', async () => {
		const raw = `<verdict_json>
{"verdictLevel":"pass","headline":"整体通过","strengths":["静音红线0%"],"rootCauses":[],"recommendations":["保持"],"rubricScores":{"overall":4.8,"accuracy":4.9,"stability":5.0},"unexpectedBehaviors":[{"behavior":"RepeatingInput","ratePct":0,"assessment":"未见重复","sampleIds":[]}]}
</verdict_json>
## 结论
表现稳定。`
		const parsed = parseMagpieJudgeResponse(raw)
		expect(parsed.structured.verdictLevel).toBe('pass')
		expect(parsed.structured.headline).toBe('整体通过')
		expect(parsed.structured.rubricScores?.overall).toBe(4.8)
		expect(parsed.structured.unexpectedBehaviors?.length).toBe(1)
		expect(parsed.markdownReport).toContain('表现稳定')

		const fenced = parseMagpieJudgeResponse(
			'```json\n{"verdictLevel":"fail","headline":"失败"}\n```\nBody',
		)
		expect(fenced.structured.verdictLevel).toBe('fail')
		expect(fenced.markdownReport).toBe('Body')

		const fallbackParsed = parseMagpieJudgeResponse('plain text report without json')
		expect(fallbackParsed.structured.verdictLevel).toBe('conditional')

		const runInput: MagpieRunEvidenceInput = {
			scope: 'run' as const,
			run: {
				runId: 'r1',
				datasetId: 'd1',
				providerId: 'mock',
				mode: 'batch' as const,
				selector: { datasetId: 'd1' },
				selectedSampleCount: 1,
				selectedSamplesSha256: 'abc',
				status: 'completed' as const,
				configFingerprint: 'fp',
				invokeConfig: {},
				normalizerVersion: 'v1',
				envSnapshot: {},
				batchWallMs: 100,
				traceDir: '/tmp',
				startedAt: new Date().toISOString(),
				completedAt: new Date().toISOString(),
				scoredAt: new Date().toISOString(),
			},
			slices: [],
			badCases: {
				runId: 'r1',
				summary: {
					totalSamples: 1,
					speechSamples: 1,
					nonSpeechSamples: 0,
					redlineCount: 0,
					trueAcousticErrorCount: 0,
					formatOnlyDivergenceCount: 0,
					entityTotalOccurrences: 0,
					entityMissOccurrences: 0,
					auditedCount: 0,
				},
				redlineBreaches: [],
				formatDivergences: [],
				entityMisses: [],
				topConfusions: [],
			},
			samples: [
				{
					sample: {
						sampleId: 's_err_1',
						tier: 'tier0_smoke',
						audio: {
							relativePath: 'a.wav',
							sha256: '0',
							durationMs: 500,
							sampleRate: 16000,
							speechOnsetMs: 20,
							speechOffsetMs: 450,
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
							slice: 'en_mfa_latency',
							subslice: 'sub',
							domain: 'd',
							acoustic: 'clean',
							phenomena: ['spoken_only_gt'],
							speakerId: 'spk1',
							source: 't',
							hasWordAlignments: false,
						},
					},
					score: {
						runId: 'r1',
						sampleId: 's_err_1',
						callStatus: 'ok',
						errorMessage: null,
						hypRaw: 'helo',
						hypNormalized: 'helo',
						normAlignment: [],
						fmtAlignment: [],
						normS: 1,
						normD: 1,
						normI: 0,
						normN: 2,
						normErrorRate: 1,
						fmtS: 1,
						fmtD: 1,
						fmtI: 0,
						fmtN: 2,
						fmtErrorRate: 1,
						entityTotal: 0,
						entityHits: 0,
						tail3ExactMatch: 0,
						falseEmission: 0,
						hasLooping: 1,
						wallElapsedMs: 10,
						engineDecodeMs: 5,
						ttftMs: null,
						wfcMedianMs: null,
						stableLatencyMedianMs: null,
						endpointLatencyMs: null,
						prematureCutoff: 0,
						neFormatted: null,
						neNormalized: null,
						wordTimings: [],
					},
					streamSummary: summarizeStreamTraceRecords([
						{
							kind: 'event_recv',
							seq: 1,
							recvOffsetMs: 100,
							eventType: 'final',
							isFinal: true,
							cumulativeText: 'hello',
							rawPayload: {
								type: 'conversation.item.input_audio_transcription.completed',
								item_id: 'item_empty',
								transcript: '',
							},
						},
						{
							kind: 'event_recv',
							seq: 2,
							recvOffsetMs: 120,
							eventType: 'final',
							isFinal: true,
							cumulativeText: 'hello',
							rawPayload: {
								type: 'conversation.item.input_audio_transcription.completed',
								item_id: 'item_main',
								transcript: 'hello world',
							},
						},
					]),
				},
			],
		}
		const runPrompt = buildMagpiePrompt(runInput)
		expect(runPrompt).toContain('single_run_evaluation')
		expect(runPrompt).toContain('spoken_only_gt')
		expect(runPrompt).toContain('"hasLooping": true')
		expect(runPrompt).toContain('"emptyCompletedCount": 1')
		expect(runPrompt).toContain('"distinctItemIds": 2')
		expect(runPrompt).toContain('"serverTranscript": "hello world"')
		expect(buildEvaluatedTitle(runInput)).toBe('Run · mock (batch) · d1')

		const groupInput: MagpieGroupEvidenceInput = {
			scope: 'group' as const,
			group: {
				groupId: 'g1',
				name: 'Group One',
				description: '',
				datasetId: 'd1',
				selector: { datasetId: 'd1' },
				selectedSamplesSha256: 'abc',
				baselineRunId: 'r1',
				runIds: ['r1'],
				status: 'completed' as const,
				createdAt: new Date().toISOString(),
				completedAt: new Date().toISOString(),
			},
			runs: [{ run: runInput.run, overall: null, slices: [], badCases: runInput.badCases }],
			comparisons: [],
			flipCases: [],
		}
		expect(buildMagpiePrompt(groupInput)).toContain('group_evaluation')
		expect(buildEvaluatedTitle(groupInput)).toBe('Group · Group One')

		const deltas: string[] = []
		const sseResp = new ReadableStream({
			start(c) {
				const enc = new TextEncoder()
				c.enqueue(
					enc.encode(
						'data: {"choices":[{"delta":{"content":"<verdict_json>{\\"verdictLevel\\":\\"pass\\",\\"headline\\":\\"OK\\"}</verdict_json>\\n"}}]}\n\n',
					),
				)
				c.enqueue(
					enc.encode('data: {"choices":[{"delta":{"content":"Markdown OK"}}]}\n\ndata: [DONE]\n\n'),
				)
				c.close()
			},
		})
		const sseRes = await invokeMagpieJudge({
			baseUrl: 'http://127.0.0.1:3425/v1/',
			model: 'group/workflow',
			apiKey: 'k',
			input: runInput,
			onDelta: (d) => deltas.push(d),
			fetchImpl: mockFetch(
				async () =>
					new Response(sseResp, {
						status: 200,
						headers: { 'Content-Type': 'text/event-stream' },
					}),
			),
		})
		expect(sseRes.structured.verdictLevel).toBe('pass')
		expect(deltas.length).toBe(2)

		const jsonRes = await invokeMagpieJudge({
			baseUrl: 'http://127.0.0.1:3425/v1',
			model: 'group/workflow',
			apiKey: '',
			input: groupInput,
			fetchImpl: mockFetch(
				async () =>
					new Response(
						JSON.stringify({
							choices: [
								{
									message: {
										content:
											'<verdict_json>{"verdictLevel":"comparative","headline":"Cmp"}</verdict_json>Body',
									},
								},
							],
						}),
						{ status: 200, headers: { 'Content-Type': 'application/json' } },
					),
			),
		})
		expect(jsonRes.structured.headline).toBe('Cmp')

		await expect(
			invokeMagpieJudge({
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: 'm',
				apiKey: 'k',
				input: runInput,
				fetchImpl: mockFetch(async () => new Response('bad gateway', { status: 502 })),
			}),
		).rejects.toThrow(/Magpie HTTP 502/)

		await expect(
			invokeMagpieJudge({
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: 'm',
				apiKey: 'k',
				input: runInput,
				fetchImpl: mockFetch(
					async () =>
						new Response(JSON.stringify({ error: { message: 'upstream failed' } }), {
							status: 200,
							headers: { 'Content-Type': 'application/json' },
						}),
				),
			}),
		).rejects.toThrow(/Magpie upstream error: upstream failed/)
	})
})
