import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { TtsProviderCapabilities, TtsSynthesisRequest } from '@speedo/shared'

import { buildPcm16Wav } from '../../src/audio/wav.ts'
import { EvalDatabase } from '../../src/db/eval-db.ts'
import { MockTtsAdapter } from '../../src/tts/adapters/mock-tts.ts'
import type { TtsModelAdapter } from '../../src/tts/adapters/types.ts'
import { executeTtsEvaluationRun } from '../../src/tts/harness/runner.ts'
import {
	splitTextIntoLlmChunks,
	stitchPcm16MonoWavs,
	synthesizeTextInStreaming,
} from '../../src/tts/harness/streaming-text-in.ts'

const REPO_TTS_SUITES_DIR = resolve(import.meta.dir, '../../../../tts-suites')
const cleanupDirs: string[] = []

afterEach(() => {
	for (;;) {
		const dir = cleanupDirs.pop()
		if (!dir) break
		rmSync(dir, { recursive: true, force: true })
	}
})

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'speedo-tts-stream-'))
	cleanupDirs.push(dir)
	return dir
}

function makeToneWav(sampleRate: number, durationMs: number): Uint8Array {
	const frames = Math.floor((sampleRate * durationMs) / 1000)
	const samples = new Float32Array(frames)
	for (let i = 0; i < frames; i++) {
		samples[i] = 0.25 * Math.sin((2 * Math.PI * 330 * i) / sampleRate)
	}
	return buildPcm16Wav(samples, sampleRate)
}

describe('Phase 4: Streaming Text-In LLM Chunk-Feed TTS Harness', () => {
	test('splits CJK and English text into natural clause chunks without empty entries', () => {
		expect(splitTextIntoLlmChunks('   ')).toEqual([])
		const zh = splitTextIntoLlmChunks(
			'欢迎收听播客。今天我们聊三个话题：本地推理、盲测公平性，以及响应速度！',
		)
		expect(zh).toEqual([
			'欢迎收听播客。',
			'今天我们聊三个话题：本地推理、盲测公平性，以及响应速度！',
		])

		const longClause = splitTextIntoLlmChunks(
			'First clause, second clause, third clause, fourth clause, fifth clause, sixth clause.',
			{ maxChunkChars: 30 },
		)
		expect(longClause.length).toBeGreaterThanOrEqual(2)
	})

	test('stitches native-rate PCM16 WAV chunks at original sample rate with cross-edge ramping', () => {
		expect(() => stitchPcm16MonoWavs([])).toThrow('Cannot stitch 0 WAV chunks')

		const wav44 = makeToneWav(44100, 120)
		const wav24 = makeToneWav(24000, 80)
		const stitched = stitchPcm16MonoWavs([wav44, wav24])
		expect(stitched.sampleRate).toBe(44100)
		expect(stitched.totalDurationMs).toBeCloseTo(200, 0)
		expect(stitched.wavBytes.byteLength).toBeGreaterThan(44)
	})

	test('synthesizes streaming text-in chunks, measures TTFA & P95 gap, and rejects unsupported adapters honestly', async () => {
		const nonStreaming: TtsModelAdapter = {
			providerId: 'batch-only',
			adapterKind: 'test',
			displayName: 'Batch Only',
			modelName: 'm',
			modelVersion: '1',
			location: 'local',
			defaultConcurrency: 1,
			capabilities: {
				supportsSync: true,
				supportsStreamingAudio: false,
				supportsStreamingTextIn: false,
				supportsAsyncLongform: false,
				supportsVoiceCloning: false,
				supportsPresetVoices: true,
				supportsMultiSpeaker: false,
				supportsInstruct: false,
				nativeSampleRates: [24000],
				maxSyncTokens: null,
			} satisfies TtsProviderCapabilities,
			async synthesize() {
				return {
					wavBytes: makeToneWav(24000, 100),
					sampleRate: 24000,
					durationMs: 100,
					wallElapsedMs: 10,
					ttfaMs: null,
					warnings: [],
				}
			},
		}

		await expect(
			synthesizeTextInStreaming({
				adapter: nonStreaming,
				request: { sampleId: 's1', text: 'Hello.', language: 'en', voiceId: 'v1' },
				config: {},
				signal: AbortSignal.timeout(5000),
			}),
		).rejects.toThrow('does not support streaming TTS')

		const nativeTextIn: TtsModelAdapter = {
			...nonStreaming,
			providerId: 'native-stream',
			capabilities: {
				...nonStreaming.capabilities,
				supportsStreamingAudio: true,
				supportsStreamingTextIn: true,
			},
			async synthesize(req: TtsSynthesisRequest) {
				return {
					wavBytes: makeToneWav(24000, 80),
					sampleRate: 24000,
					durationMs: 80,
					wallElapsedMs: 12,
					ttfaMs: 6,
					engineDecodeMs: 5,
					warnings: req.text.includes('warn') ? ['clipped_chunk'] : [],
				}
			},
		}

		const result = await synthesizeTextInStreaming({
			adapter: nativeTextIn,
			request: {
				sampleId: 's2',
				text: 'First clause warn! Second clause.',
				language: 'en',
				voiceId: 'v1',
			},
			config: {},
			chunkCadenceMs: 5,
			signal: AbortSignal.timeout(5000),
		})
		expect(result.sampleRate).toBe(24000)
		expect(result.ttfaMs).toBeGreaterThanOrEqual(0)
		expect(result.engineDecodeMs).toBe(10)
		expect(result.warnings).toEqual(['clipped_chunk'])
		expect(result.rawMetadata).toMatchObject({
			streamingMechanism: 'native_text_in',
			chunkCount: 2,
		})

		// Covers pre-aborted & mid-sleep abort paths cleanly
		const abortCtrl = new AbortController()
		setTimeout(() => abortCtrl.abort(new Error('Client cancelled stream')), 15)
		await expect(
			synthesizeTextInStreaming({
				adapter: nativeTextIn,
				request: {
					sampleId: 's_abort',
					text: 'Chunk one. Chunk two.',
					language: 'en',
					voiceId: 'v1',
				},
				config: {},
				chunkCadenceMs: 80,
				signal: abortCtrl.signal,
			}),
		).rejects.toThrow('Client cancelled stream')

		await expect(
			synthesizeTextInStreaming({
				adapter: nativeTextIn,
				request: {
					sampleId: 's_abort_pre',
					text: 'Chunk one. Chunk two.',
					language: 'en',
					voiceId: 'v1',
				},
				config: {},
				chunkCadenceMs: 10,
				signal: AbortSignal.abort(new Error('Pre aborted')),
			}),
		).rejects.toThrow('Pre aborted')
	})

	test('executeTtsEvaluationRun supports mode="streaming" with streaming-capable adapter and rejects non-streaming', async () => {
		const dir = makeTempDir()
		const evalDb = new EvalDatabase(join(dir, 'eval.sqlite'))
		try {
			const baseMock = new MockTtsAdapter()
			const blockedRes = await executeTtsEvaluationRun({
				evalDb,
				ttsSuiteSources: REPO_TTS_SUITES_DIR,
				ttsRunsRoot: join(dir, 'tts-runs-blocked'),
				adapter: baseMock,
				selector: { datasetId: 'tts-smoke-v1.0', maxSamples: 1 },
				voiceId: 'mock-clean',
				mode: 'streaming',
				kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
				mockEnabled: true,
			})
			expect(blockedRes.scores[0]?.callStatus).toBe('error')
			expect(blockedRes.scores[0]?.errorMessage).toContain('does not support streaming TTS')

			const streamingMock: TtsModelAdapter = {
				providerId: 'mock-tts-stream',
				adapterKind: baseMock.adapterKind,
				displayName: 'Mock Streaming TTS',
				modelName: baseMock.modelName,
				modelVersion: baseMock.modelVersion,
				location: baseMock.location,
				defaultConcurrency: baseMock.defaultConcurrency,
				capabilities: { ...baseMock.capabilities, supportsStreamingAudio: true },
				synthesize: (req, cfg, sig) => baseMock.synthesize(req, cfg, sig),
			}

			const res = await executeTtsEvaluationRun({
				evalDb,
				ttsSuiteSources: REPO_TTS_SUITES_DIR,
				ttsRunsRoot: join(dir, 'tts-runs'),
				adapter: streamingMock,
				selector: { datasetId: 'tts-smoke-v1.0', maxSamples: 1 },
				voiceId: 'mock-clean',
				mode: 'streaming',
				invokeConfig: { chunkCadenceMs: 0 },
				kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
				mockEnabled: true,
			})
			expect(res.run.mode).toBe('streaming')
			expect(res.run.status).toBe('completed')
			expect(res.scores[0]?.callStatus).toBe('ok')
			expect(res.scores[0]?.sampleRate).toBe(24000)
			expect(res.scores[0]?.ttfaMs).not.toBeNull()
		} finally {
			evalDb.close()
		}
	})
})
