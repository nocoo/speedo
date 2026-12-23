import { describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'

import {
	GeminiTranscribeBatchAdapter,
	parseProtoDurationMs,
} from '../../src/adapters/gemini-transcribe-batch.ts'
import {
	buildGeminiLiveWsUrl,
	GeminiTranscribeLiveAdapter,
	type GeminiWsLike,
} from '../../src/adapters/gemini-transcribe-live.ts'
import {
	listProviderDescriptors,
	probeProviderConnection,
	resolveProviderAdapter,
} from '../../src/adapters/registry.ts'
import { defaultSpeedoSettings } from '../../src/db/app-settings.ts'

class FakeGeminiWs extends EventEmitter implements GeminiWsLike {
	readyState = 0
	sent: string[] = []
	closed = false

	send(data: string): void {
		this.sent.push(data)
	}

	close(): void {
		this.closed = true
		this.readyState = 3
		this.emit('close', { code: 1000, reason: '' })
	}

	addEventListener(type: string, listener: (ev: unknown) => void): void {
		this.on(type, listener)
	}

	removeEventListener(type: string, listener: (ev: unknown) => void): void {
		this.off(type, listener)
	}

	openNow(): void {
		this.readyState = 1
		this.emit('open', {})
	}

	pushJson(obj: unknown, binary = false): void {
		const str = JSON.stringify(obj)
		const data = binary ? new TextEncoder().encode(str).buffer : str
		this.emit('message', { data })
	}

	failNow(): void {
		this.emit('error', new Error('ws boom'))
	}
}

describe('Gemini Transcribe 1 & Gemini Transcribe Live 1 Adapters (TDD)', () => {
	test('parseProtoDurationMs converts protobuf duration strings accurately', () => {
		expect(parseProtoDurationMs('0.660s')).toBe(660)
		expect(parseProtoDurationMs('12.345s')).toBe(12345)
		expect(parseProtoDurationMs('0s')).toBe(0)
		expect(parseProtoDurationMs(undefined)).toBeNull()
		expect(parseProtoDurationMs('bad')).toBeNull()
	})

	test('GeminiTranscribeBatchAdapter parses word timestamps, speakerTurns, respects 15m diarization cap and hotword mutual exclusion', async () => {
		const capturedBodies: Array<Record<string, unknown>> = []
		const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
			capturedBodies.push(JSON.parse(String(init?.body ?? '{}')))
			return new Response(
				JSON.stringify({
					candidates: [
						{
							content: {
								parts: [
									{
										text: 'Hello Speedo.',
										audioTranscription: {
											text: 'Hello Speedo.',
											speakerLabel: 'spk:0',
											languageCode: 'en',
											words: [
												{ word: 'Hello', startOffset: '0.100s', endOffset: '0.420s' },
												{ word: 'Speedo.', startOffset: '0.450s', endOffset: '0.920s' },
											],
										},
									},
									{
										text: 'Nice to meet you.',
										audioTranscription: {
											text: 'Nice to meet you.',
											speakerLabel: 'spk:1',
											languageCode: 'en',
											words: [
												{ word: 'Nice', startOffset: '1.100s', endOffset: '1.350s' },
												{ word: 'to', startOffset: '1.350s', endOffset: '1.480s' },
												{ word: 'meet', startOffset: '1.480s', endOffset: '1.720s' },
												{ word: 'you.', startOffset: '1.720s', endOffset: '2.000s' },
											],
										},
									},
								],
							},
							finishReason: 'STOP',
						},
					],
					modelVersion: 'gemini-transcribe-1',
					usageMetadata: { promptTokenCount: 89, candidatesTokenCount: 12, totalTokenCount: 101 },
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } },
			)
		}) as typeof globalThis.fetch

		const adapter = new GeminiTranscribeBatchAdapter({
			providerId: 'gemini-transcribe-1',
			model: 'gemini-transcribe-1',
			apiKey: 'test-key',
			keySource: 'settings',
			fetchImpl: fakeFetch,
		})

		expect(adapter.capabilities).toEqual({
			supportsBatch: true,
			supportsStreaming: false,
			supportsPartials: false,
			maxAudioDurationSec: 28800,
			supportsDiarization: true,
			diarization: {
				mode: 'native_batch',
				maxSpeakers: 8,
				maxDurationSec: 900,
				granularity: 'turn',
				mutuallyExclusiveWith: ['hotwords'],
			},
			supportsWordTimestamps: true,
			wordTimestampsExclusions: ['hotwords'],
			supportsContextualBiasing: true,
			hotwordMaxTerms: 1000,
			hotwordLimitLabel: 'Up to 1,000 terms',
			hotwordMechanism: 'custom_vocabulary',
			outputsFormattedText: true,
			itnToggleable: false,
			supportsCleanMode: false,
			supportsCodeSwitching: true,
			supportsAutoLid: false,
			supportedSampleRates: [16000],
		})

		// 1. Short audio (<=15m), no hotwords -> wordTimestamp + diarization + languageCodes
		const out1 = await adapter.transcribeBatch(
			new Uint8Array([1, 2, 3, 4]),
			{ sampleId: 's1', durationMs: 3000, sampleRate: 16000 },
			{ language: 'en' },
			new AbortController().signal,
		)
		expect(out1.text).toBe('Hello Speedo. Nice to meet you.')
		expect(out1.engineReportedDecodeMs).toBeUndefined()
		expect(out1.words).toHaveLength(6)
		expect(out1.words?.[0]).toEqual({ word: 'Hello', startMs: 100, endMs: 420 })
		expect(out1.words?.[5]).toEqual({ word: 'you.', startMs: 1720, endMs: 2000 })
		expect(out1.speakerTurns).toEqual([
			{ speaker: 'spk:0', text: 'Hello Speedo.', startMs: 100, endMs: 920 },
			{ speaker: 'spk:1', text: 'Nice to meet you.', startMs: 1100, endMs: 2000 },
		])
		const cfg1 = (capturedBodies[0]?.generationConfig as Record<string, unknown>)
			?.audioTranscriptionConfig as Record<string, unknown>
		expect(cfg1.mode).toBe('VERBATIM')
		expect(cfg1.wordTimestamp).toBe(true)
		expect(cfg1.diarization).toBe(true)
		expect(cfg1.languageCodes).toEqual(['en-US'])
		expect(cfg1.customVocabulary).toBeUndefined()

		// 2. Long audio (>15m) -> wordTimestamp=true, diarization omitted
		await adapter.transcribeBatch(
			new Uint8Array([1, 2, 3, 4]),
			{ sampleId: 's_long', durationMs: 20 * 60_000, sampleRate: 16000 },
			{ language: 'zh-en' },
			new AbortController().signal,
		)
		const cfg2 = (capturedBodies[1]?.generationConfig as Record<string, unknown>)
			?.audioTranscriptionConfig as Record<string, unknown>
		expect(cfg2.wordTimestamp).toBe(true)
		expect(cfg2.diarization).toBeUndefined()
		expect(cfg2.languageCodes).toBeUndefined()

		// 3. Hotwords present -> customVocabulary set, diarization & wordTimestamp omitted (API mutual exclusion)
		await adapter.transcribeBatch(
			new Uint8Array([1, 2, 3, 4]),
			{ sampleId: 's_hw', durationMs: 3000, sampleRate: 16000 },
			{ hotwords: ['Speedo', 'Basalt'], language: 'zh' },
			new AbortController().signal,
		)
		const cfg3 = (capturedBodies[2]?.generationConfig as Record<string, unknown>)
			?.audioTranscriptionConfig as Record<string, unknown>
		expect(cfg3.customVocabulary).toEqual(['Speedo', 'Basalt'])
		expect(cfg3.wordTimestamp).toBeUndefined()
		expect(cfg3.diarization).toBeUndefined()
		expect(cfg3.languageCodes).toEqual(['zh-CN'])

		// 4. Warmup succeeds
		await adapter.warmup(new Uint8Array([1, 2]), { timeoutMs: 5000 })

		// 5. Missing key & HTTP error paths
		const noKey = new GeminiTranscribeBatchAdapter({
			providerId: 'gemini-transcribe-1',
			model: 'gemini-transcribe-1',
			apiKey: '',
		})
		await expect(
			noKey.transcribeBatch(
				new Uint8Array([1]),
				{ sampleId: 's', durationMs: 1000, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/API key/)

		const errAdapter = new GeminiTranscribeBatchAdapter({
			providerId: 'gemini-transcribe-1',
			model: 'gemini-transcribe-1',
			apiKey: 'k',
			fetchImpl: (async () =>
				new Response('bad request', { status: 400 })) as unknown as typeof globalThis.fetch,
		})
		await expect(
			errAdapter.transcribeBatch(
				new Uint8Array([1]),
				{ sampleId: 's', durationMs: 1000, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/HTTP 400/)
	})

	test('GeminiTranscribeLiveAdapter streams 8kHz/16kHz PCM over BidiGenerateContent, emits partial/final/endpoint, and drains cleanly', async () => {
		expect(buildGeminiLiveWsUrl('https://generativelanguage.googleapis.com/v1beta', 'my-key')).toBe(
			'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=my-key',
		)
		expect(buildGeminiLiveWsUrl('http://127.0.0.1:9999/v1beta', 'k')).toBe(
			'ws://127.0.0.1:9999/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=k',
		)

		const wsRef: { current: FakeGeminiWs | null } = { current: null }
		const adapter = new GeminiTranscribeLiveAdapter({
			providerId: 'gemini-transcribe-live-1',
			model: 'gemini-transcribe-live-1',
			apiKey: 'live-key',
			keySource: 'magpie',
			createWebSocket: () => {
				const ws = new FakeGeminiWs()
				wsRef.current = ws
				queueMicrotask(() => {
					ws.openNow()
					queueMicrotask(() => {
						ws.pushJson({ setupComplete: {} }, true)
					})
				})
				return ws
			},
		})

		expect(adapter.capabilities).toEqual({
			supportsBatch: false,
			supportsStreaming: true,
			supportsPartials: true,
			vadModes: ['server_vad'],
			supportsDiarization: false,
			diarization: { mode: 'none' },
			supportsWordTimestamps: false,
			supportsContextualBiasing: true,
			hotwordMaxTerms: 1000,
			hotwordLimitLabel: 'Up to 1,000 terms',
			hotwordMechanism: 'custom_vocabulary',
			outputsFormattedText: true,
			itnToggleable: false,
			supportsCleanMode: false,
			supportsCodeSwitching: true,
			supportsAutoLid: false,
			supportedSampleRates: [8000, 16000],
		})

		const session = await adapter.openStreamSession(
			{ sampleId: 'tel_1', durationMs: 2000, sampleRate: 8000 },
			{ language: 'en', hotwords: ['A1B2C3'], timeoutMs: 5000 },
			new AbortController().signal,
		)

		const setupMsg = JSON.parse(wsRef.current?.sent[0] ?? '{}')
		expect(setupMsg.setup.model).toBe('models/gemini-transcribe-live-1')
		expect(setupMsg.setup.generationConfig.responseModalities).toEqual(['TEXT'])
		expect(setupMsg.setup.inputAudioTranscription.languageCodes).toEqual(['en-US'])
		expect(setupMsg.setup.inputAudioTranscription.customVocabulary).toEqual(['A1B2C3'])

		const collected: Array<{ type: string; text: string; isFinal: boolean }> = []
		const consumer = (async () => {
			for await (const ev of session.events()) {
				collected.push({ type: ev.type, text: ev.cumulativeText, isFinal: ev.isFinal })
			}
		})()

		await session.sendAudioChunk(new Uint8Array([0, 1, 2, 3]), 0)
		const chunkMsg = JSON.parse(wsRef.current?.sent[1] ?? '{}')
		expect(chunkMsg.realtimeInput.audio.mimeType).toBe('audio/pcm;rate=8000')

		wsRef.current?.pushJson(
			{ serverContent: { interimInputTranscription: { text: 'Order' } } },
			true,
		)
		wsRef.current?.pushJson({
			serverContent: { interimInputTranscription: { text: 'Order A1B2C3' } },
		})
		wsRef.current?.pushJson(
			{ serverContent: { inputTranscription: { text: 'Order A1B2C3.' } } },
			true,
		)
		wsRef.current?.pushJson({
			serverContent: {},
			voiceActivity: { type: 'ACTIVITY_END', audioOffset: '1.800s' },
		})
		wsRef.current?.pushJson({ serverContent: { generationComplete: true } })

		await session.finishAudio()
		const eosMsg = JSON.parse(wsRef.current?.sent[2] ?? '{}')
		expect(eosMsg.realtimeInput.audioStreamEnd).toBe(true)

		await consumer

		expect(collected.map((c) => `${c.type}:${c.text}`)).toEqual([
			'partial:Order',
			'partial:Order A1B2C3',
			'final:Order A1B2C3.',
			'endpoint:Order A1B2C3.',
		])

		// Missing key rejects cleanly
		const noKey = new GeminiTranscribeLiveAdapter({
			providerId: 'gemini-transcribe-live-1',
			model: 'gemini-transcribe-live-1',
			apiKey: '',
		})
		await expect(
			noKey.openStreamSession(
				{ sampleId: 's', durationMs: 1000, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/API key/)
	})

	test('registry exposes and resolves gemini-transcribe-1 and gemini-transcribe-live-1', async () => {
		const defaults = defaultSpeedoSettings({})
		const settings = {
			...defaults,
			gemini: { ...defaults.gemini, apiKey: 'test-gemini-key' },
		}
		const descriptors = listProviderDescriptors(settings, false)
		const batchDesc = descriptors.find((d) => d.providerId === 'gemini-transcribe-1')
		const liveDesc = descriptors.find((d) => d.providerId === 'gemini-transcribe-live-1')

		expect(batchDesc?.displayName).toBe('Gemini Transcribe 1')
		expect(batchDesc?.capabilities.supportsBatch).toBe(true)
		expect(batchDesc?.capabilities.supportsWordTimestamps).toBe(true)
		expect(batchDesc?.pricing.ratePerHourUsd).toBeCloseTo(0.19, 2)

		expect(liveDesc?.displayName).toBe('Gemini Transcribe Live 1')
		expect(liveDesc?.capabilities.supportsStreaming).toBe(true)
		expect(liveDesc?.capabilities.supportsPartials).toBe(true)
		expect(liveDesc?.pricing.ratePerHourUsd).toBeCloseTo(0.38, 2)

		const batchAdapter = resolveProviderAdapter('gemini-transcribe-1', settings)
		const liveAdapter = resolveProviderAdapter('gemini-transcribe-live-1', settings)
		expect(batchAdapter.adapterKind).toBe('gemini-transcribe-batch')
		expect(liveAdapter.adapterKind).toBe('gemini-transcribe-live')

		const probeFetch = (async () =>
			new Response(JSON.stringify({ name: 'models/gemini-transcribe-1' }), {
				status: 200,
			})) as unknown as typeof globalThis.fetch
		const batchProbe = await probeProviderConnection(
			'gemini-transcribe-1',
			settings,
			false,
			probeFetch,
		)
		expect(batchProbe.ok).toBe(true)
		const liveProbe = await probeProviderConnection(
			'gemini-transcribe-live-1',
			settings,
			false,
			probeFetch,
		)
		expect(liveProbe.ok).toBe(true)
	})

	test('GeminiTranscribeLiveAdapter handles pre-abort, handshake timeout/error, post-handshake error, and abort()', async () => {
		// Pre-aborted signal
		const aborted = new AbortController()
		aborted.abort()
		const a1 = new GeminiTranscribeLiveAdapter({
			providerId: 'gemini-transcribe-live-1',
			model: 'gemini-transcribe-live-1',
			apiKey: 'k',
			createWebSocket: () => new FakeGeminiWs(),
		})
		await expect(
			a1.openStreamSession(
				{ sampleId: 's', durationMs: 1000, sampleRate: 16000 },
				{},
				aborted.signal,
			),
		).rejects.toThrow(/Aborted/)

		// Handshake timeout
		const aTimeout = new GeminiTranscribeLiveAdapter({
			providerId: 'gemini-transcribe-live-1',
			model: 'gemini-transcribe-live-1',
			apiKey: 'k',
			createWebSocket: () => new FakeGeminiWs(),
		})
		await expect(
			aTimeout.openStreamSession(
				{ sampleId: 's', durationMs: 1000, sampleRate: 16000 },
				{ timeoutMs: 25 },
				new AbortController().signal,
			),
		).rejects.toThrow(/timed out/)

		// Handshake WS error
		const aWsErr = new GeminiTranscribeLiveAdapter({
			providerId: 'gemini-transcribe-live-1',
			model: 'gemini-transcribe-live-1',
			apiKey: 'k',
			createWebSocket: () => {
				const ws = new FakeGeminiWs()
				queueMicrotask(() => ws.failNow())
				return ws
			},
		})
		await expect(
			aWsErr.openStreamSession(
				{ sampleId: 's', durationMs: 1000, sampleRate: 16000 },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/connection failed/)

		// Post-handshake WS error emits error event & closes stream
		const postWsRef: { current: FakeGeminiWs | null } = { current: null }
		const aPost = new GeminiTranscribeLiveAdapter({
			providerId: 'gemini-transcribe-live-1',
			model: 'gemini-transcribe-live-1',
			apiKey: 'k',
			createWebSocket: () => {
				const ws = new FakeGeminiWs()
				postWsRef.current = ws
				queueMicrotask(() => {
					ws.openNow()
					queueMicrotask(() => ws.pushJson({ setupComplete: {} }))
				})
				return ws
			},
		})
		const sess1 = await aPost.openStreamSession(
			{ sampleId: 's', durationMs: 1000, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		const evs: string[] = []
		const p1 = (async () => {
			for await (const ev of sess1.events()) evs.push(ev.type)
		})()
		postWsRef.current?.failNow()
		await p1
		expect(evs).toEqual(['error'])

		// Explicit session.abort() closes cleanly
		const sess2 = await aPost.openStreamSession(
			{ sampleId: 's2', durationMs: 1000, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		const p2 = (async () => {
			for await (const _ev of sess2.events()) {
				// drain
			}
		})()
		await sess2.abort()
		await p2

		// Abort mid-handshake and post-handshake via AbortController
		const midCtrl = new AbortController()
		const midPromise = aTimeout.openStreamSession(
			{ sampleId: 's3', durationMs: 1000, sampleRate: 16000 },
			{ timeoutMs: 5000 },
			midCtrl.signal,
		)
		queueMicrotask(() => midCtrl.abort())
		await expect(midPromise).rejects.toThrow(/aborted/i)

		const postCtrl = new AbortController()
		const sess3 = await aPost.openStreamSession(
			{ sampleId: 's4', durationMs: 1000, sampleRate: 16000 },
			{},
			postCtrl.signal,
		)
		const p3 = (async () => {
			for await (const _ev of sess3.events()) {
				// drain
			}
		})()
		postCtrl.abort()
		await p3
	})
})
