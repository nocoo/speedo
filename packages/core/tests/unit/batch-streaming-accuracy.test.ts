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
import type { AzCliTokenProvider } from '../../src/adapters/azure-auth.ts'
import {
	AzureMaiStreamAdapter,
	type StreamSocketLike,
} from '../../src/adapters/azure-mai-stream.ts'
import { GeminiSttAdapter } from '../../src/adapters/gemini-stt.ts'
import { OpenAiWhisperHttpAdapter } from '../../src/adapters/openai-whisper-http.ts'
import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import { sha256Hex } from '../../src/dataset/loader.ts'
import { EvalDatabase } from '../../src/db/eval-db.ts'
import { executeEvaluationRun } from '../../src/harness/runner.ts'

function fakeTokens(): AzCliTokenProvider {
	return { getToken: async () => 'tok' } as unknown as AzCliTokenProvider
}

function makeToneWav(durationMs = 300, amplitude = 8000): Uint8Array {
	const count = Math.floor((16000 * durationMs) / 1000)
	const pcm = new Int16Array(count)
	for (let i = 0; i < count; i++) {
		pcm[i] = amplitude > 0 ? Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * amplitude) : 0
	}
	return buildCanonicalPcm16MonoWav(new Uint8Array(pcm.buffer), 16000)
}

describe('Phase 1: Batch & Streaming Measurement Accuracy (TDD)', () => {
	test('GeminiSttAdapter omits engineReportedDecodeMs instead of polluting it with HTTP wall time', async () => {
		const adapter = new GeminiSttAdapter({
			providerId: 'gemini-2.5-flash',
			model: 'gemini-2.5-flash',
			apiKey: 'AIza-unit',
			fetchImpl: (async () =>
				new Response(
					JSON.stringify({
						candidates: [{ content: { parts: [{ text: 'Hello Gemini' }] } }],
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } },
				)) as unknown as typeof fetch,
		})

		const out = await adapter.transcribeBatch(
			makeToneWav(200),
			{ sampleId: 'g1', durationMs: 200, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		expect(out.text).toBe('Hello Gemini')
		expect(out.engineReportedDecodeMs).toBeUndefined()
	})

	test('OpenAiWhisperHttpAdapter sets engineReportedDecodeMs ONLY when X-Decode-Ms header is present', async () => {
		const wav = makeToneWav(200)
		const withoutHeader = new OpenAiWhisperHttpAdapter({
			baseUrl: 'http://127.0.0.1:18080/v1',
			model: 'whisper-large-v3-turbo',
			fetchImpl: (async () =>
				new Response(JSON.stringify({ text: 'clean transcript' }), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				})) as unknown as typeof fetch,
		})
		const outNoHeader = await withoutHeader.transcribeBatch(
			wav,
			{ sampleId: 'w1', durationMs: 200, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		expect(outNoHeader.engineReportedDecodeMs).toBeUndefined()

		const withHeader = new OpenAiWhisperHttpAdapter({
			baseUrl: 'http://127.0.0.1:18080/v1',
			model: 'whisper-large-v3-turbo',
			fetchImpl: (async () =>
				new Response(JSON.stringify({ text: 'clean transcript' }), {
					status: 200,
					headers: { 'Content-Type': 'application/json', 'X-Decode-Ms': '42.5' },
				})) as unknown as typeof fetch,
		})
		const outHeader = await withHeader.transcribeBatch(
			wav,
			{ sampleId: 'w2', durationMs: 200, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		expect(outHeader.engineReportedDecodeMs).toBe(42.5)
	})

	test('AzureMaiStreamAdapter supports native server_vad mode without client RMS commits and emits server EoT endpoint', async () => {
		const sent: Array<Record<string, unknown>> = []
		const listeners = new Map<string, Array<(ev: { data?: unknown; message?: unknown }) => void>>()
		const emit = (type: string, ev: { data?: unknown; message?: unknown } = {}) => {
			for (const fn of listeners.get(type) ?? []) fn(ev)
		}
		const socket: StreamSocketLike = {
			readyState: 1,
			send(raw) {
				const msg = JSON.parse(raw) as Record<string, unknown>
				sent.push(msg)
				if (msg.type === 'session.update') {
					queueMicrotask(() =>
						emit('message', { data: JSON.stringify({ type: 'session.updated' }) }),
					)
				}
			},
			close() {},
			addEventListener(type, fn) {
				const arr = listeners.get(type) ?? []
				arr.push(fn)
				listeners.set(type, arr)
			},
		}

		const adapter = new AzureMaiStreamAdapter({
			host: 'demo.services.ai.azure.com',
			tenantId: '11111111-1111-1111-1111-111111111111',
			drainQuietMs: 5,
			drainEmptyMs: 5,
			drainMaxMs: 30,
			tokenProvider: fakeTokens(),
			wsFactory: () => {
				queueMicrotask(() => emit('open'))
				return socket
			},
		})

		const session = await adapter.openStreamSession(
			{ sampleId: 'svad_1', durationMs: 1200, sampleRate: 16000 },
			{ vadMode: 'server_vad' },
			new AbortController().signal,
		)

		const sessionUpdate = sent.find((m) => m.type === 'session.update') as {
			session?: { audio?: { input?: { turn_detection?: Record<string, unknown> | null } } }
		}
		expect(sessionUpdate?.session?.audio?.input?.turn_detection).toEqual({
			type: 'server_vad',
			threshold: 0.5,
			prefix_padding_ms: 300,
			silence_duration_ms: 500,
		})

		// Push 200ms loud speech + 1000ms silence: client RMS must NOT trigger input_audio_buffer.commit
		const loudChunk = new Int16Array(3200).fill(12000)
		const silentChunk = new Int16Array(1600)
		await session.sendAudioChunk(new Uint8Array(loudChunk.buffer), 0)
		for (let i = 1; i <= 10; i++) {
			await session.sendAudioChunk(new Uint8Array(silentChunk.buffer), i)
		}
		expect(sent.filter((m) => m.type === 'input_audio_buffer.commit')).toHaveLength(0)

		// Server emits delta, speech_stopped (native EoT), then completed
		emit('message', {
			data: JSON.stringify({
				type: 'conversation.item.input_audio_transcription.delta',
				item_id: 'it1',
				delta: 'Hello server VAD',
			}),
		})
		emit('message', {
			data: JSON.stringify({
				type: 'input_audio_buffer.speech_stopped',
				item_id: 'it1',
				audio_end_ms: 1100,
			}),
		})
		emit('message', {
			data: JSON.stringify({
				type: 'conversation.item.input_audio_transcription.completed',
				item_id: 'it1',
				transcript: 'Hello server VAD.',
			}),
		})

		await session.finishAudio()
		// Since item is already completed (no pending speech), server_vad finishAudio should not force an empty commit
		expect(sent.filter((m) => m.type === 'input_audio_buffer.commit')).toHaveLength(0)

		const events = []
		for await (const ev of session.events()) events.push(ev)
		expect(events.some((e) => e.type === 'endpoint')).toBe(true)
		expect(events[events.length - 1]?.cumulativeText).toBe('Hello server VAD.')
	})

	test('executeEvaluationRun preserves vadMode in invokeConfig and separates configFingerprint', async () => {
		const root = mkdtempSync(join(tmpdir(), 'speedo-vad-fp-'))
		const datasetsRoot = join(root, 'datasets')
		const runsRoot = join(root, 'runs')
		const dsDir = join(datasetsRoot, 'vad-ds')
		mkdirSync(join(dsDir, 'audio'), { recursive: true })
		mkdirSync(runsRoot, { recursive: true })
		const wav = makeToneWav(100)
		writeFileSync(join(dsDir, 'audio', 's1.wav'), wav)
		const sample: ManifestSample = {
			sampleId: 's1',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/s1.wav',
				sha256: sha256Hex(wav),
				durationMs: 100,
				sampleRate: 16000,
				speechOnsetMs: 0,
				speechOffsetMs: 100,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Hi.',
				refSpoken: 'hi',
				entities: [],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'en',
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
			datasetId: 'vad-ds',
			name: 'VAD DS',
			description: 'VAD test',
			version: '1.0',
			manifestFile: 'manifest.jsonl',
			manifestSha256: sha256Hex(manifest),
			createdAt: '2026-01-01T00:00:00.000Z',
			sampleCount: 1,
			speechSampleCount: 1,
			nonSpeechCount: 0,
			mfaWordAlignedSamples: 0,
			totalDurationMs: 100,
			audioFormat: '16kHz mono PCM16 WAV',
			alignerInfo: 'none',
			tierBreakdown: { tier0_smoke: 1 },
			sliceBreakdown: { en: 1 },
			languageBreakdown: { en: 1 },
		}
		writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card))
		const evalDb = new EvalDatabase(join(root, 'eval.sqlite'))

		const seenVadModes: Array<string | undefined> = []
		const adapter: AsrModelAdapter = {
			providerId: 'stream-vad-test',
			adapterKind: 'test',
			displayName: 'Stream VAD Test',
			modelName: 'v1',
			modelVersion: '1',
			location: 'cloud',
			capabilities: {
				supportsBatch: false,
				supportsStreaming: true,
				supportsPartials: true,
				supportsWordTimestamps: false,
				supportsContextualBiasing: false,
				outputsFormattedText: true,
			},
			async openStreamSession(_meta, cfg): Promise<StreamSessionHandle> {
				seenVadModes.push(cfg.vadMode)
				return {
					async sendAudioChunk() {},
					async finishAudio() {},
					async abort() {},
					events() {
						return {
							async *[Symbol.asyncIterator]() {
								yield {
									type: 'final',
									cumulativeText: 'Hi.',
									isFinal: true,
									receivedAtMonoMs: performance.now(),
									rawPayload: {},
								}
							},
						}
					},
				}
			},
		}

		try {
			const r1 = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter,
				mode: 'streaming',
				selector: { datasetId: 'vad-ds' },
				invokeConfig: { chunkMs: 100, vadMode: 'server_vad' },
				skipWarmup: true,
			})
			const r2 = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter,
				mode: 'streaming',
				selector: { datasetId: 'vad-ds' },
				invokeConfig: { chunkMs: 100, vadMode: 'client_rms' },
				skipWarmup: true,
			})
			expect(seenVadModes).toEqual(['server_vad', 'client_rms'])
			expect(r1.run.invokeConfig.vadMode).toBe('server_vad')
			expect(r2.run.invokeConfig.vadMode).toBe('client_rms')
			expect(r1.run.configFingerprint).not.toBe(r2.run.configFingerprint)
		} finally {
			evalDb.close()
			rmSync(root, { recursive: true, force: true })
		}
	})
})
