import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { TtsManifestSample } from '@speedo/shared'

import { parseNativeRiffWav } from '../../src/audio/wav.ts'
import { runSpeedoCli } from '../../src/cli/commands.ts'
import { AppSettingsStore, EvalDatabase, resolveLarkyMaiVoiceCredentials } from '../../src/index.ts'
import { GEMINI_TTS_VOICES, GeminiTtsAdapter } from '../../src/tts/adapters/gemini-tts.ts'
import {
	buildMaiVoiceSsml,
	LarkyMaiVoiceAdapter,
	MAI_VOICE_21_VOICES,
	normalizeMaiVoice21Id,
} from '../../src/tts/adapters/larky-mai-voice.ts'
import { MockTtsAdapter } from '../../src/tts/adapters/mock-tts.ts'
import { parseSampleRateFromMime, wrapRawPcm16MonoWav } from '../../src/tts/adapters/pcm-utils.ts'
import {
	listTtsProviderDescriptors,
	listTtsVoicesForProvider,
	probeTtsProviderConnection,
	resolveTtsProviderAdapter,
} from '../../src/tts/adapters/registry.ts'
import { SPERO_TTS_VOICES, SperoTtsAdapter } from '../../src/tts/adapters/spero-tts.ts'
import { executeTtsEvaluationRun } from '../../src/tts/harness/runner.ts'
import { judgeTtsRunAudio, judgeTtsSampleAudio } from '../../src/tts/judge/audio-llm-judge.ts'
import {
	runKiwyDiarizationPurity,
	runKiwyNeuralQuality,
	runKiwySpeakerSimilarity,
} from '../../src/tts/judge/kiwy-neural.ts'
import {
	compareTtsRuns,
	judgePairwiseAudioLlm,
	pairedMetricBootstrap,
	runPairwiseComparisonForRuns,
} from '../../src/tts/judge/pairwise-compare.ts'

const cleanupDirs: string[] = []
const REPO_TTS_SUITES_DIR = resolve(import.meta.dir, '../../../../tts-suites')

afterEach(() => {
	for (;;) {
		const dir = cleanupDirs.pop()
		if (!dir) break
		rmSync(dir, { recursive: true, force: true })
	}
})

function makeTempDir(prefix = 'speedo-tts-cloud-'): string {
	const dir = mkdtempSync(join(tmpdir(), prefix))
	cleanupDirs.push(dir)
	return dir
}

function makeRawPcm16Bytes(durationMs = 400, sampleRate = 24000): Uint8Array {
	const count = Math.round((durationMs / 1000) * sampleRate)
	const out = new Uint8Array(count * 2)
	const view = new DataView(out.buffer)
	for (let i = 0; i < count; i++) {
		const val = Math.round(0.25 * 32767 * Math.sin((2 * Math.PI * 220 * i) / sampleRate))
		view.setInt16(i * 2, val, true)
	}
	return out
}

const SAMPLE_SHORT: TtsManifestSample = {
	sampleId: 's_short',
	text: '你好，欢迎收听今日科技播客。',
	language: 'zh-en',
	slice: 'zhen_codeswitch',
	expectedSpeakers: 1,
	tags: [],
}

describe('Cloud TTS Adapters (Gemini, MAI-Voice-2.1, Spero) & Credentials', () => {
	test('resolves isolated Larky MAI-Voice credentials and enforces MAI-Voice-2.1 invariant', async () => {
		const tmp = makeTempDir()
		const envPath = join(tmp, 'speedo.env')
		writeFileSync(
			envPath,
			[
				'LARKY_MAI_BASE_URL=https://larky.example.com/mai-eval',
				'LARKY_API_KEY=dummy-key',
				'LARKY_MAI_VOICE_BASE_URL=https://larky.example.com/mai-voice-eval',
				'LARKY_MAI_VOICE_TTS_URL=https://larky.example.com/mai-voice-eval/tts/cognitiveservices/v1',
				'LARKY_MAI_VOICE_VOICES_URL=https://larky.example.com/mai-voice-eval/tts/cognitiveservices/voices/list',
			].join('\n'),
		)
		const store = new AppSettingsStore(join(tmp, 'app.sqlite'), {}, undefined, envPath)
		const settings = store.get()
		store.close()

		const creds = resolveLarkyMaiVoiceCredentials(settings, {}, envPath)
		expect(creds.ttsUrl).toBe('https://larky.example.com/mai-voice-eval/tts/cognitiveservices/v1')
		expect(creds.voicesUrl).toBe(
			'https://larky.example.com/mai-voice-eval/tts/cognitiveservices/voices/list',
		)
		expect(creds.apiKey).toBe('dummy-key')

		const fallbackCreds = resolveLarkyMaiVoiceCredentials(
			{
				...settings,
				azureMai: { ...settings.azureMai, baseUrl: 'https://larky.example.com/mai', apiKey: 'k1' },
			},
			{},
			'',
		)
		expect(fallbackCreds.ttsUrl).toBe(
			'https://larky.example.com/mai-voice-eval/tts/cognitiveservices/v1',
		)

		// Enforce MAI-Voice-2.1 (never Flash)
		expect(normalizeMaiVoice21Id('zh-CN-Bo')).toBe('zh-CN-Bo:MAI-Voice-2.1')
		expect(() => normalizeMaiVoice21Id('zh-CN-Bo:MAI-Voice-2.1-Flash')).toThrow(/Flash/)
		expect(() => normalizeMaiVoice21Id('zh-CN-Bo:MAI-Voice-1')).toThrow(/only MAI-Voice-2.1/)

		const ssml = buildMaiVoiceSsml('zh-CN-Harper', 'Hi <A & B> "ok"', 'en', 'cheerful')
		expect(ssml).toContain('name="zh-CN-Harper:MAI-Voice-2.1"')
		expect(ssml).toContain('&lt;A &amp; B&gt; &quot;ok&quot;')
		expect(ssml).toContain('<mstts:express-as style="cheerful">')

		const wav24k = wrapRawPcm16MonoWav(makeRawPcm16Bytes(500, 24000), 24000)
		let capturedHeader = ''
		let capturedBody = ''
		const maiFetch: typeof globalThis.fetch = (async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			const url =
				typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
			if (url.endsWith('/voices/list')) {
				return new Response(
					JSON.stringify([
						{
							ShortName: 'zh-CN-Bo:MAI-Voice-2.1',
							DisplayName: 'Bo',
							Locale: 'zh-CN',
							Gender: 'Male',
						},
						{
							ShortName: 'zh-CN-Bo:MAI-Voice-2.1-Flash',
							DisplayName: 'Bo Flash',
							Locale: 'zh-CN',
							Gender: 'Male',
						},
					]),
					{ status: 200 },
				)
			}
			capturedHeader = String((init?.headers as Record<string, string>)['api-key'] ?? '')
			capturedBody = String(init?.body ?? '')
			return new Response(wav24k.slice().buffer, { status: 200 })
		}) as typeof globalThis.fetch

		const mai = new LarkyMaiVoiceAdapter({
			ttsUrl: creds.ttsUrl,
			voicesUrl: creds.voicesUrl,
			apiKey: creds.apiKey,
			fetchImpl: maiFetch,
			retryOptions: { maxAttempts: 1 },
		})
		expect((await mai.probe()).ok).toBe(true)
		const voices = await mai.listVoices()
		expect(voices.map((v) => v.voiceId)).toEqual(['zh-CN-Bo:MAI-Voice-2.1'])

		const res = await mai.synthesize(
			{ sampleId: 'm1', text: '测试声音', language: 'zh', voiceId: 'zh-CN-Bo' },
			{},
			new AbortController().signal,
		)
		expect(capturedHeader).toBe('dummy-key')
		expect(capturedBody).toContain('zh-CN-Bo:MAI-Voice-2.1')
		expect(res.sampleRate).toBe(24000)
		expect(MAI_VOICE_21_VOICES).toHaveLength(5)
	})

	test('GeminiTtsAdapter wraps 24kHz PCM, handles multi-speaker & instruct, and authenticates via header', async () => {
		expect(GEMINI_TTS_VOICES).toHaveLength(30)
		expect(parseSampleRateFromMime('audio/L16;codec=pcm;rate=24000')).toBe(24000)
		expect(parseSampleRateFromMime('audio/pcm', 16000)).toBe(16000)

		const pcmBytes = makeRawPcm16Bytes(500, 24000)
		const b64 = Buffer.from(pcmBytes).toString('base64')
		let lastUrl = ''
		let lastKeyHeader = ''
		let lastBody: Record<string, unknown> = {}

		const gemFetch: typeof globalThis.fetch = (async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			lastUrl =
				typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
			lastKeyHeader = String((init?.headers as Record<string, string>)['x-goog-api-key'] ?? '')
			if (init?.method === 'POST') {
				lastBody = JSON.parse(String(init.body)) as Record<string, unknown>
				return new Response(
					JSON.stringify({
						candidates: [
							{
								content: {
									parts: [
										{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: b64 } },
									],
								},
							},
						],
					}),
					{ status: 200 },
				)
			}
			return new Response(JSON.stringify({ name: 'models/gemini-2.5-flash-preview-tts' }), {
				status: 200,
			})
		}) as typeof globalThis.fetch

		const gem = new GeminiTtsAdapter({
			providerId: 'gemini-tts',
			displayName: 'Gemini 2.5 Flash TTS',
			model: 'gemini-2.5-flash-preview-tts',
			apiKey: 'gem_test_key',
			fetchImpl: gemFetch,
			retryOptions: { maxAttempts: 1 },
		})

		expect((await gem.probe()).ok).toBe(true)
		expect((await gem.listVoices()).length).toBe(30)

		const out = await gem.synthesize(
			{
				sampleId: 'g1',
				text: 'Host: Hello\nOracle: Hi',
				language: 'en',
				voiceId: 'Kore',
				instruct: 'Warm podcast energy',
				speakers: [
					{ speakerTag: 'Host', voiceId: 'Kore' },
					{ speakerTag: 'Oracle', voiceId: 'Puck' },
				],
			},
			{},
			new AbortController().signal,
		)
		expect(lastUrl).not.toContain('gem_test_key')
		expect(lastKeyHeader).toBe('gem_test_key')
		expect(JSON.stringify(lastBody)).toContain('multiSpeakerVoiceConfig')
		expect(out.sampleRate).toBe(24000)
		expect(parseNativeRiffWav(out.wavBytes).sampleRate).toBe(24000)

		const unconfiguredGem = new GeminiTtsAdapter({
			providerId: 'gemini-tts',
			displayName: 'Gemini',
			model: 'gemini-2.5-flash-preview-tts',
			apiKey: '',
		})
		expect((await unconfiguredGem.probe()).ok).toBe(false)
		await expect(
			unconfiguredGem.synthesize(
				{ sampleId: 'x', text: 'x', language: 'en', voiceId: 'Kore' },
				{},
				new AbortController().signal,
			),
		).rejects.toThrow(/not configured/)
	})

	test('SperoTtsAdapter & registry resolution with isolated credential paths', async () => {
		const tmp = makeTempDir()
		const store = new AppSettingsStore(join(tmp, 'app.sqlite'), {}, undefined, '')
		const settings = store.get()
		store.close()

		const descriptors = listTtsProviderDescriptors(settings, true, {
			larkyConfigPath: '',
			magpieProvidersPath: '',
		})
		expect(descriptors.map((d) => d.providerId)).toEqual([
			'kiwy-fish-s2-pro',
			'kiwy-fish-drama-3',
			'larky-mai-voice',
			'gemini-tts',
			'gemini-tts-pro',
			'spero-tts',
			'mock-tts',
		])
		expect(descriptors.find((d) => d.providerId === 'gemini-tts')?.configured).toBe(false)
		expect(descriptors.find((d) => d.providerId === 'larky-mai-voice')?.configured).toBe(false)
		expect(descriptors.find((d) => d.providerId === 'spero-tts')?.configured).toBe(false)

		const wav24k = wrapRawPcm16MonoWav(makeRawPcm16Bytes(400, 24000), 24000)
		const speroFetch: typeof globalThis.fetch = (async (input: string | URL | Request) => {
			const url =
				typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
			if (url.endsWith('/models')) {
				return new Response(JSON.stringify({ data: [{ id: 'spero-v1' }] }), { status: 200 })
			}
			return new Response(wav24k.slice().buffer, { status: 200 })
		}) as typeof globalThis.fetch

		const spero = new SperoTtsAdapter({
			apiKey: 'sp_test_123',
			fetchImpl: speroFetch,
			retryOptions: { maxAttempts: 1 },
		})
		expect(SPERO_TTS_VOICES).toHaveLength(2)
		expect((await spero.listVoices()).length).toBe(2)
		expect((await spero.probe()).ok).toBe(true)
		const synth = await spero.synthesize(
			{ sampleId: 'sp1', text: 'Hello Spero', language: 'en', voiceId: 'spero-f1' },
			{},
			new AbortController().signal,
		)
		expect(synth.sampleRate).toBe(24000)

		const resolvedGem = resolveTtsProviderAdapter('gemini-tts-pro', settings, false, {
			magpieProvidersPath: '',
		})
		expect(resolvedGem.modelName).toBe('gemini-2.5-pro-preview-tts')
		expect(
			resolveTtsProviderAdapter('gemini-tts', settings, false, { magpieProvidersPath: '' })
				.modelName,
		).toBe('gemini-2.5-flash-preview-tts')
		expect(
			resolveTtsProviderAdapter('larky-mai-voice', settings, false, { larkyConfigPath: '' })
				.modelName,
		).toBe('MAI-Voice-2.1')
		expect(
			(await listTtsVoicesForProvider('gemini-tts', settings, false, { magpieProvidersPath: '' }))
				.length,
		).toBe(30)
		expect(
			(
				await probeTtsProviderConnection('spero-tts', settings, false, {
					env: { SPERO_API_KEY: '' },
				})
			).ok,
		).toBe(false)
	})
})

describe('Kiwy Diarization/Neural Clients, Dual Audio-LLM & Pairwise Debiased Compare', () => {
	test('Kiwy diarization flags >800ms secondary speaker and quality/similarity degrade gracefully on 404', async () => {
		const wav = wrapRawPcm16MonoWav(makeRawPcm16Bytes(1000, 24000), 24000)
		const mockDiarFetch: typeof globalThis.fetch = (async (input: string | URL | Request) => {
			const url =
				typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
			if (url.endsWith('/audio/diarization')) {
				return new Response(
					JSON.stringify({
						speakers: ['speaker_0', 'speaker_1'],
						segments: [
							{ startMs: 0, endMs: 2500, speaker: 'speaker_0' },
							{ startMs: 2600, endMs: 3900, speaker: 'speaker_1' },
						],
					}),
					{ status: 200 },
				)
			}
			return new Response('not implemented', { status: 404 })
		}) as typeof globalThis.fetch

		const purity = await runKiwyDiarizationPurity({
			wavBytes: wav,
			expectedSpeakers: 1,
			kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
			mockEnabled: false,
			fetchImpl: mockDiarFetch,
		})
		expect(purity?.detectedSpeakerCount).toBe(2)
		expect(purity?.spuriousSpeakerCount).toBe(1)
		expect(purity?.defectFlags).toContain('spurious_speaker_swap')
		expect(purity?.spans[0]?.kind).toBe('spurious_speaker_swap')

		const twoSpk = await runKiwyDiarizationPurity({
			wavBytes: wav,
			expectedSpeakers: 2,
			kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
			mockEnabled: false,
			fetchImpl: mockDiarFetch,
		})
		expect(twoSpk?.detectedSpeakerCount).toBe(2)
		expect(twoSpk?.defectFlags).toEqual([])

		const collapsedFetch: typeof globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					speakers: ['speaker_0'],
					segments: [{ startMs: 0, endMs: 2500, speaker: 'speaker_0' }],
				}),
				{ status: 200 },
			)) as unknown as typeof globalThis.fetch
		const collapsed = await runKiwyDiarizationPurity({
			wavBytes: wav,
			expectedSpeakers: 2,
			kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
			mockEnabled: false,
			fetchImpl: collapsedFetch,
		})
		expect(collapsed?.spans[0]?.severity).toBe('warning')

		expect(
			(
				await runKiwyNeuralQuality({
					wavBytes: wav,
					kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
					mockEnabled: true,
				})
			)?.dnsmosOvrl,
		).toBe(4.0)
		expect(
			(
				await runKiwySpeakerSimilarity({
					wavBytes: wav,
					voiceId: 'liufei',
					kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
					mockEnabled: true,
				})
			)?.speakerSimRef,
		).toBe(0.86)

		const throwingFetch: typeof globalThis.fetch = (async () => {
			throw new Error('network down')
		}) as unknown as typeof globalThis.fetch
		expect(
			await runKiwyNeuralQuality({
				wavBytes: wav,
				kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
				mockEnabled: false,
				fetchImpl: throwingFetch,
			}),
		).toBeNull()
		expect(
			await runKiwySpeakerSimilarity({
				wavBytes: wav,
				voiceId: 'liufei',
				kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
				mockEnabled: false,
				fetchImpl: throwingFetch,
			}),
		).toBeNull()

		expect(
			await runKiwyNeuralQuality({
				wavBytes: wav,
				kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
				mockEnabled: false,
				fetchImpl: mockDiarFetch,
			}),
		).toBeNull()
		expect(
			await runKiwySpeakerSimilarity({
				wavBytes: wav,
				voiceId: 'liufei',
				kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
				mockEnabled: false,
				fetchImpl: mockDiarFetch,
			}),
		).toBeNull()

		// Optional neural endpoints when present
		const okNeuralFetch: typeof globalThis.fetch = (async (input: string | URL | Request) => {
			const url =
				typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
			if (url.endsWith('/audio/quality')) {
				return new Response(
					JSON.stringify({ dnsmos_sig: 4.3, dnsmos_bak: 4.4, dnsmos_ovrl: 4.2, utmos: 4.35 }),
					{ status: 200 },
				)
			}
			return new Response(JSON.stringify({ speakerSimRef: 0.91, speakerSimIntraMin: 0.85 }), {
				status: 200,
			})
		}) as typeof globalThis.fetch
		const q = await runKiwyNeuralQuality({
			wavBytes: wav,
			kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
			mockEnabled: false,
			fetchImpl: okNeuralFetch,
		})
		expect(q?.dnsmosOvrl).toBe(4.2)
		const sim = await runKiwySpeakerSimilarity({
			wavBytes: wav,
			voiceId: 'liufei',
			kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
			mockEnabled: false,
			fetchImpl: okNeuralFetch,
		})
		expect(sim?.speakerSimRef).toBe(0.91)
	})

	test('Dual Audio-LLM judge routes <=30s to Kiwy Jev, >30s to Gemini Audio, and handles bidirectional swap debiasing', async () => {
		const wav = wrapRawPcm16MonoWav(makeRawPcm16Bytes(400, 24000), 24000)
		const seenBackends: string[] = []

		const dualFetch: typeof globalThis.fetch = (async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			const url =
				typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
			if (url.endsWith('/audio/decisions')) {
				seenBackends.push('kiwy-jev')
				const form = init?.body as FormData
				const queries = JSON.parse(String(form.get('queries'))) as Array<{
					id: string
					task: string
					criteria?: string[]
					scoreValues?: number[]
				}>
				expect(queries).toHaveLength(5)
				for (const q of queries) {
					expect(q.task).toBe('score')
					expect(Array.isArray(q.criteria)).toBe(true)
					expect(q.criteria).toHaveLength(5)
					expect(new Set(q.criteria?.map((c) => c.trim()).filter(Boolean)).size).toBe(5)
					expect(q.scoreValues).toEqual([1, 2, 3, 4, 5])
				}
				return new Response(
					JSON.stringify({
						model: 'qwen-audio-3.1-jev-4bit',
						results: [
							{ id: 'naturalness', score: 4 },
							{ id: 'prosody', score: 5 },
							{ id: 'acoustic_cleanliness', score: 4 },
							{ id: 'consistency', score: 5 },
							{ id: 'pronunciation_tn', score: 4 },
						],
					}),
					{ status: 200 },
				)
			}
			seenBackends.push('gemini-audio')
			const bodyStr = String(init?.body ?? '')
			if (bodyStr.includes('Compare Clip A')) {
				// Simulate strong first-position bias: always picks 'a' regardless of order!
				return new Response(
					JSON.stringify({
						candidates: [
							{
								content: {
									parts: [{ text: '{"winner":"a","rationale":"Position biased"}' }],
								},
							},
						],
					}),
					{ status: 200 },
				)
			}
			return new Response(
				JSON.stringify({
					candidates: [
						{
							content: {
								parts: [
									{
										text: '```json\n{"naturalness":4.5,"prosody":4.3,"acousticCleanliness":4.8,"consistency":4.6,"pronunciationTn":4.4,"overall":4.52,"notes":"Clean podcast"}\n```',
									},
								],
							},
						},
					],
				}),
				{ status: 200 },
			)
		}) as typeof globalThis.fetch

		// <= 30s -> Kiwy Jev
		const shortOutcome = await judgeTtsSampleAudio({
			wavBytes: wav,
			sample: SAMPLE_SHORT,
			audioDurationMs: 12_000,
			kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
			geminiApiKey: 'gem_k',
			policy: 'dual',
			mockEnabled: false,
			fetchImpl: dualFetch,
		})
		expect(shortOutcome.backend).toBe('kiwy-jev')
		expect(shortOutcome.scores.overall).toBe(4.4)

		// > 30s -> Gemini Audio
		const longOutcome = await judgeTtsSampleAudio({
			wavBytes: wav,
			sample: SAMPLE_SHORT,
			audioDurationMs: 45_000,
			kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
			geminiApiKey: 'gem_k',
			policy: 'dual',
			mockEnabled: false,
			fetchImpl: dualFetch,
		})
		expect(longOutcome.backend).toBe('gemini-audio')
		expect(longOutcome.scores.overall).toBe(4.52)
		expect(seenBackends).toEqual(['kiwy-jev', 'gemini-audio'])

		// Pairwise bidirectional swap: forward picks 'a', reverse picks 'a' -> mapped back to 'b' => contradiction -> tie!
		const flipped = await judgePairwiseAudioLlm({
			sample: SAMPLE_SHORT,
			wavA: wav,
			wavB: wav,
			geminiApiKey: 'gem_k',
			bidirectional: true,
			mockEnabled: false,
			fetchImpl: dualFetch,
		})
		expect(flipped.positionFlipped).toBe(true)
		expect(flipped.winner).toBe('tie')

		const boot = pairedMetricBootstrap(
			[0.1, 0.2, 0.15, 0.12],
			[0.02, 0.05, 0.03, 0.01],
			'sttNormMer',
			'seed',
		)
		expect(boot.significant).toBe(true)
		expect(boot.delta).toBeLessThan(0)

		const malformedFetch: typeof globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					candidates: [
						{
							content: {
								parts: [{ text: '{"winner":"a","rationale":"Audio A \\u畅\\uf clearer"}' }],
							},
						},
					],
				}),
				{ status: 200 },
			)) as unknown as typeof globalThis.fetch
		const sanitized = await judgePairwiseAudioLlm({
			sample: SAMPLE_SHORT,
			wavA: wav,
			wavB: wav,
			geminiApiKey: 'gem_k',
			bidirectional: false,
			mockEnabled: false,
			fetchImpl: malformedFetch,
		})
		expect(sanitized.winner).toBe('a')
		expect(sanitized.rationale).toContain('clearer')
	})

	test('runs Audio-LLM judge, Pairwise compare, and CLI tts probe/judge-audio/compare cleanly in mkdtempSync', async () => {
		const dataDir = makeTempDir()
		const evalDb = new EvalDatabase(join(dataDir, 'eval.sqlite'))
		const ttsRunsRoot = join(dataDir, 'tts', 'runs')
		mkdirSync(ttsRunsRoot, { recursive: true })

		const mock = new MockTtsAdapter()
		const runA = await executeTtsEvaluationRun({
			evalDb,
			ttsSuiteSources: REPO_TTS_SUITES_DIR,
			ttsRunsRoot,
			adapter: mock,
			selector: { datasetId: 'tts-smoke-v1.0', sampleIds: ['smoke_zh_01', 'smoke_en_01'] },
			voiceId: 'mock-noisy',
			kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
			mockEnabled: true,
		})
		const runB = await executeTtsEvaluationRun({
			evalDb,
			ttsSuiteSources: REPO_TTS_SUITES_DIR,
			ttsRunsRoot,
			adapter: mock,
			selector: { datasetId: 'tts-smoke-v1.0', sampleIds: ['smoke_zh_01', 'smoke_en_01'] },
			voiceId: 'mock-clean',
			kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
			mockEnabled: true,
		})

		evalDb.tts.upsertHumanRating({
			runId: runA.run.runId,
			sampleId: 'smoke_zh_01',
			repeatIndex: 0,
			score05: 2.5,
			defectTags: ['noisy_floor'],
			note: null,
			ratedAt: '2026-12-15T00:00:00.000Z',
		})

		const judgedA = await judgeTtsRunAudio({
			evalDb,
			ttsSuiteSources: REPO_TTS_SUITES_DIR,
			ttsRunsRoot,
			runId: runA.run.runId,
			kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
			geminiApiKey: '',
			mockEnabled: true,
		})
		expect(judgedA.judgedCount).toBe(2)
		expect(evalDb.tts.getHumanRating(runA.run.runId, 'smoke_zh_01', 0)?.score05).toBe(2.5)

		const pw = await runPairwiseComparisonForRuns({
			evalDb,
			ttsSuiteSources: REPO_TTS_SUITES_DIR,
			ttsRunsRoot,
			baselineRunId: runA.run.runId,
			candidateRunId: runB.run.runId,
			geminiApiKey: '',
			mockEnabled: true,
		})
		expect(pw.pairwiseSamples).toHaveLength(2)
		expect(pw.abSummary.aiPairwiseVotes).toBe(2)
		const cmp = compareTtsRuns({
			evalDb,
			baselineRunId: runA.run.runId,
			candidateRunId: runB.run.runId,
		})
		expect(cmp.metrics.snrDb?.delta).toBeGreaterThan(0)
		evalDb.close()

		const lines: string[] = []
		const runCli = async (args: string[]) => {
			lines.length = 0
			await runSpeedoCli(args, {
				dataDir,
				builtinTtsSuitesDir: REPO_TTS_SUITES_DIR,
				env: { ...process.env, SPEEDO_MOCK_PROVIDERS: '1' },
				larkyConfigPath: '',
				write: (s) => lines.push(s),
			})
			return lines.join('\n')
		}

		expect(await runCli(['tts', 'probe', 'mock-tts'])).toContain('OK')
		expect(JSON.parse(await runCli(['tts', 'probe', 'mock-tts', '--json'])).results[0].ok).toBe(
			true,
		)
		expect(await runCli(['tts', 'judge-audio', runB.run.runId])).toContain('Audio-LLM judged')
		expect(
			JSON.parse(
				await runCli(['tts', 'judge-audio', runB.run.runId, '--policy', 'gemini_only', '--json']),
			).judgedCount,
		).toBe(2)
		expect(await runCli(['tts', 'compare', runA.run.runId, runB.run.runId])).toContain(
			'TTS Compare',
		)
		expect(
			JSON.parse(
				await runCli(['tts', 'compare', runA.run.runId, runB.run.runId, '--pairwise', '--json']),
			).pairedSampleCount,
		).toBe(2)

		await expect(runCli(['tts', 'probe'])).rejects.toThrow(/Usage: speedo tts probe/)
		await expect(runCli(['tts', 'judge-audio'])).rejects.toThrow(/Usage: speedo tts judge-audio/)
		await expect(runCli(['tts', 'compare', runA.run.runId])).rejects.toThrow(
			/Usage: speedo tts compare/,
		)
	})
})
