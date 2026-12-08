import { describe, expect, test } from 'bun:test'
import type { ManifestSample, SampleScoreRecord } from '@speedo/shared'
import {
	AzureMaiStreamAdapter,
	type StreamSocketLike,
	dedupeHypothesis,
	joinStreamSegments,
} from '../../src/adapters/azure-mai-stream.ts'
import { OpenAiWhisperHttpAdapter } from '../../src/adapters/openai-whisper-http.ts'
import { buildCanonicalPcm16MonoWav, normalizeAnyPcmWavTo16kMono } from '../../src/audio/wav.ts'
import { maskTenantId } from '../../src/db/app-settings.ts'
import { buildMagpiePrompt, parseMagpieJudgeResponse } from '../../src/judge/magpie-judge.ts'
import { analyzeBadCases } from '../../src/scoring/bad-cases.ts'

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

		const adapter = new AzureMaiStreamAdapter({
			host: 'example.services.ai.azure.com',
			tenantId: '00000000-0000-0000-0000-000000000000',
			drainQuietMs: 5,
			drainEmptyMs: 5,
			drainMaxMs: 50,
			tokenProvider: { getToken: async () => 'fake-token' } as never,
			wsFactory: () => {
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
})

describe('OpenAiWhisperHttpAdapter', () => {
	test('honestly declares supportsStreaming=false and converts word timestamps to ms', async () => {
		let postedUrl = ''
		const adapter = new OpenAiWhisperHttpAdapter({
			baseUrl: 'http://127.0.0.1:18080/v1/',
			model: 'whisper-large-v3-turbo',
			fetchImpl: (async (url) => {
				postedUrl = String(url)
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

		expect(postedUrl).toBe('http://127.0.0.1:18080/v1/audio/transcriptions')
		expect(out.text).toBe('hello local whisper')
		expect(out.words?.[0]).toEqual({ word: 'hello', startMs: 120, endMs: 450 })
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

	test('masks tenant GUID without leaking middle characters', () => {
		const masked = maskTenantId('72f988bf-86f1-41af-91ab-2d7cd011db47')
		expect(masked).toBe('72f988bf-****-****-db47')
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

		const report = analyzeBadCases('r1', samples, scores)
		expect(report.summary.redlineCount).toBe(1)
		expect(report.summary.formatOnlyDivergenceCount).toBe(1)
		expect(report.summary.entityMissOccurrences).toBe(1)
		expect(report.summary.auditedCount).toBe(1)
		expect(report.entityMisses[0]?.entity).toBe('Kubernetes')
	})

	test('parses <verdict_json> block and markdown report cleanly', () => {
		const raw = `<verdict_json>
{"verdictLevel":"pass","headline":"整体通过","strengths":["静音红线0%"],"rootCauses":[],"recommendations":["保持"]}
</verdict_json>
## 结论
表现稳定。`
		const parsed = parseMagpieJudgeResponse(raw)
		expect(parsed.structured.verdictLevel).toBe('pass')
		expect(parsed.structured.headline).toBe('整体通过')
		expect(parsed.markdownReport).toContain('表现稳定')

		const prompt = buildMagpiePrompt({
			scope: 'run',
			run: {
				runId: 'r1',
				datasetId: 'd1',
				providerId: 'mock',
				mode: 'batch',
				selector: { datasetId: 'd1' },
				selectedSampleCount: 1,
				selectedSamplesSha256: 'abc',
				status: 'completed',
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
			samples: [],
		})
		expect(prompt).toContain('single_run_evaluation')
	})
})
