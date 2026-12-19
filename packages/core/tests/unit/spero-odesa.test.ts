import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { StreamNormalizedEvent } from '@speedo/shared'

import type { StreamSocketLike } from '../../src/adapters/azure-mai-stream.ts'
import {
	listProviderDescriptors,
	probeProviderConnection,
	resolveProviderAdapter,
} from '../../src/adapters/registry.ts'
import {
	buildSperoStreamWsUrl,
	SperoOdesaAdapter,
	upsamplePcm16Mono8kTo16k,
} from '../../src/adapters/spero-odesa.ts'
import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import {
	AppSettingsStore,
	defaultSpeedoSettings,
	redactSpeedoSettings,
	resolveSperoCredentials,
} from '../../src/db/app-settings.ts'

const mockFetch = (fn: (url: string, init?: RequestInit) => Promise<Response>): typeof fetch =>
	Object.assign(fn, { preconnect: () => {} }) as typeof fetch

describe('SperoOdesaAdapter & Integration', () => {
	test('builds wss stream URL and upsamples 8kHz PCM16 cleanly', () => {
		expect(
			buildSperoStreamWsUrl('https://api.spero.audio/v1', {
				model: 'odesa-1-pro',
				language: 'en',
				smartFormat: true,
			}),
		).toBe('wss://api.spero.audio/v1/audio/stream?model=odesa-1-pro&language=en&smart_format=true')
		expect(buildSperoStreamWsUrl('http://127.0.0.1:9000/v1/')).toBe(
			'ws://127.0.0.1:9000/v1/audio/stream',
		)

		const pcm8k = new Uint8Array(4)
		const inView = new DataView(pcm8k.buffer)
		inView.setInt16(0, 1000, true)
		inView.setInt16(2, 2000, true)
		const pcm16k = upsamplePcm16Mono8kTo16k(pcm8k)
		expect(pcm16k.byteLength).toBe(8)
		const outView = new DataView(pcm16k.buffer)
		expect(outView.getInt16(0, true)).toBe(1000)
		expect(outView.getInt16(2, true)).toBe(1500)
		expect(outView.getInt16(4, true)).toBe(2000)
		expect(outView.getInt16(6, true)).toBe(2000)
		expect(upsamplePcm16Mono8kTo16k(new Uint8Array(0)).byteLength).toBe(0)
	})

	test('transcribeBatch sends Bearer token and OpenAI-compatible multipart form', async () => {
		let capturedUrl = ''
		let capturedAuth = ''
		let capturedModel = ''
		let capturedLang = ''
		let capturedSmartFormat = ''
		let capturedPrompt = ''

		const adapter = new SperoOdesaAdapter({
			apiKey: 'sp_live_test_123',
			fetchImpl: mockFetch(async (url, init) => {
				capturedUrl = url
				const headers = new Headers(init?.headers)
				capturedAuth = headers.get('authorization') ?? ''
				const form = init?.body as FormData
				capturedModel = String(form.get('model'))
				capturedLang = String(form.get('language'))
				capturedSmartFormat = String(form.get('smart_format'))
				capturedPrompt = String(form.get('prompt'))
				return new Response(
					JSON.stringify({
						text: 'Hello Odesa world.',
						language: 'en',
						duration: 1.0,
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } },
				)
			}),
		})

		const wav = buildCanonicalPcm16MonoWav(new Uint8Array(3200), 16000)
		const out = await adapter.transcribeBatch(
			wav,
			{ sampleId: 's1', durationMs: 100, sampleRate: 16000 },
			{ language: 'zh-en', hotwords: ['Cloudflare', 'Speedo'], enableItn: true },
			new AbortController().signal,
		)

		expect(capturedUrl).toBe('https://api.spero.audio/v1/audio/transcriptions')
		expect(capturedAuth).toBe('Bearer sp_live_test_123')
		expect(capturedModel).toBe('odesa-1-pro')
		expect(capturedLang).toBe('auto')
		expect(capturedSmartFormat).toBe('true')
		expect(capturedPrompt).toBe('Cloudflare, Speedo')
		expect(out.text).toBe('Hello Odesa world.')
		expect(out.engineReportedDecodeMs).toBeUndefined()
	})

	test('transcribeBatch throws on missing key and HTTP errors', async () => {
		const missingKeyAdapter = new SperoOdesaAdapter({ apiKey: '' })
		const wav = buildCanonicalPcm16MonoWav(new Uint8Array(320), 16000)
		await expect(
			missingKeyAdapter.transcribeBatch(
				wav,
				{ sampleId: 's1', durationMs: 10, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow('Spero API key is not configured')

		const errAdapter = new SperoOdesaAdapter({
			apiKey: 'sp_live_err',
			fetchImpl: mockFetch(async () => new Response('invalid key', { status: 401 })),
		})
		await expect(
			errAdapter.transcribeBatch(
				wav,
				{ sampleId: 's1', durationMs: 10, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow('Spero Odesa HTTP 401')
	})

	test('openStreamSession sends binary PCM16, control finalize, and accumulates transcripts', async () => {
		const sentBinaryLens: number[] = []
		const sentControls: Array<Record<string, unknown>> = []
		let capturedHeaders: Record<string, string> = {}
		let capturedWsUrl = ''
		const listeners = new Map<string, Array<(ev: { data?: unknown; message?: unknown }) => void>>()
		const emit = (type: string, ev: { data?: unknown; message?: unknown } = {}) => {
			for (const fn of listeners.get(type) ?? []) fn(ev)
		}

		const fakeSocket: StreamSocketLike = {
			readyState: 1,
			send(data: unknown) {
				if (data instanceof Uint8Array) {
					sentBinaryLens.push(data.byteLength)
					return
				}
				const msg = JSON.parse(String(data)) as Record<string, unknown>
				sentControls.push(msg)
				if (msg.type === 'control' && msg.action === 'finalize') {
					queueMicrotask(() => {
						emit('message', {
							data: JSON.stringify({
								type: 'transcript',
								is_final: true,
								text: 'world.',
								stable: 'world.',
							}),
						})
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
					queueMicrotask(() => emit('open'))
				}
			},
		}

		const adapter = new SperoOdesaAdapter({
			apiKey: 'sp_live_ws',
			drainQuietMs: 30,
			drainMaxMs: 200,
			wsFactory: (url, headers) => {
				capturedWsUrl = url
				capturedHeaders = headers
				return fakeSocket
			},
		})

		const session = await adapter.openStreamSession(
			{ sampleId: 's_8k', durationMs: 200, sampleRate: 8000 },
			{},
			new AbortController().signal,
		)

		expect(capturedWsUrl).toBe(
			'wss://api.spero.audio/v1/audio/stream?model=odesa-1-pro&language=auto&smart_format=true',
		)
		expect(capturedHeaders.Authorization).toBe('Bearer sp_live_ws')

		const events: StreamNormalizedEvent[] = []
		const consumer = (async () => {
			for await (const ev of session.events()) {
				events.push(ev)
			}
		})()

		await session.sendAudioChunk(new Uint8Array(1600), 0) // 8kHz -> upsampled to 3200 bytes
		emit('message', {
			data: JSON.stringify({
				type: 'partial',
				text: 'Hello',
			}),
		})
		emit('message', {
			data: JSON.stringify({
				type: 'final',
				text: 'Hello',
			}),
		})

		await session.finishAudio()
		await consumer

		expect(sentBinaryLens).toEqual([3200])
		expect(sentControls).toEqual([{ type: 'control', action: 'finalize' }])
		expect(events.map((e) => [e.type, e.cumulativeText])).toEqual([
			['partial', 'Hello'],
			['final', 'Hello'],
			['final', 'Hello world.'],
			['endpoint', 'Hello world.'],
		])
	})

	test('handles warmup, WebSocket stream errors, and session.abort()', async () => {
		let warmupCalled = false
		const wav = buildCanonicalPcm16MonoWav(new Uint8Array(320), 16000)
		const warmAdapter = new SperoOdesaAdapter({
			apiKey: 'sp_live_warm',
			fetchImpl: mockFetch(async () => {
				warmupCalled = true
				return new Response(JSON.stringify({ text: 'ok' }), { status: 200 })
			}),
		})
		await warmAdapter.warmup(wav, {})
		expect(warmupCalled).toBe(true)

		// Stream error payload + abort
		const listeners = new Map<string, Array<(ev: { data?: unknown; message?: unknown }) => void>>()
		const emit = (type: string, ev: { data?: unknown; message?: unknown } = {}) => {
			for (const fn of listeners.get(type) ?? []) fn(ev)
		}
		const fakeSocket: StreamSocketLike = {
			readyState: 1,
			send() {},
			close() {
				emit('close')
			},
			addEventListener(type, listener) {
				const arr = listeners.get(type) ?? []
				arr.push(listener)
				listeners.set(type, arr)
				if (type === 'open') queueMicrotask(() => emit('open'))
			},
		}
		const errStreamAdapter = new SperoOdesaAdapter({
			apiKey: 'sp_live_err',
			wsFactory: () => fakeSocket,
		})
		const session = await errStreamAdapter.openStreamSession(
			{ sampleId: 's_err', durationMs: 100, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		const events: StreamNormalizedEvent[] = []
		const consumer = (async () => {
			for await (const ev of session.events()) events.push(ev)
		})()
		emit('message', { data: JSON.stringify({ error: { message: 'rate limit' } }) })
		await session.abort()
		await consumer
		expect(events.some((e) => e.type === 'error')).toBe(true)

		// Handshake failure before open
		const failAdapter = new SperoOdesaAdapter({
			apiKey: 'sp_live_fail',
			wsFactory: () => ({
				readyState: 0,
				send() {},
				close() {},
				addEventListener(type, listener) {
					if (type === 'error') queueMicrotask(() => listener({ message: 'dial failed' }))
				},
			}),
		})
		await expect(
			failAdapter.openStreamSession(
				{ sampleId: 's_fail', durationMs: 100, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow('dial failed')
	})

	test('resolves settings, redacts API key, and probes odesa-1-pro in registry', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'speedo-spero-'))
		try {
			const store = new AppSettingsStore(join(dir, 'app.sqlite'), {
				SPERO_API_KEY: 'sp_live_env_key',
			})
			expect(store.getRedacted().spero).toEqual({
				baseUrl: 'https://api.spero.audio/v1',
				model: 'odesa-1-pro',
				hasApiKey: true,
				keySource: 'settings',
			})

			const emptySettings = defaultSpeedoSettings({})
			expect(
				resolveSperoCredentials(emptySettings, { SPERO_API_KEY: 'sp_live_env_key' }).source,
			).toBe('env')

			store.update({ spero: { apiKey: 'sp_live_saved_key', model: 'odesa-1-pro' } })
			const resolved = resolveSperoCredentials(store.get(), { SPERO_API_KEY: 'sp_live_env_key' })
			expect(resolved.source).toBe('settings')
			expect(resolved.apiKey).toBe('sp_live_saved_key')

			const descriptors = listProviderDescriptors(store.get())
			const odesaDesc = descriptors.find((d) => d.providerId === 'odesa-1-pro')
			expect(odesaDesc?.configured).toBe(true)
			expect(odesaDesc?.integration.configGroup).toBe('spero')
			expect(odesaDesc?.capabilities.supportsBatch).toBe(true)
			expect(odesaDesc?.capabilities.supportsStreaming).toBe(true)

			const adapter = resolveProviderAdapter('odesa-1-pro', store.get())
			expect(adapter.providerId).toBe('odesa-1-pro')

			const okProbe = await probeProviderConnection(
				'odesa-1-pro',
				store.get(),
				false,
				mockFetch(async () => new Response('{"data":[]}', { status: 200 })),
			)
			expect(okProbe.ok).toBe(true)

			expect(redactSpeedoSettings(emptySettings, {}).spero.hasApiKey).toBe(false)
			const missingProbe = await probeProviderConnection('odesa-1-pro', emptySettings, false)
			expect(missingProbe.ok).toBe(false)
			store.close()
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	})
})
