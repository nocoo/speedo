import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type {
	BatchTraceFile,
	DatasetCard,
	DatasetCatalog,
	ManifestSample,
	ProviderCapabilities,
} from '@speedo/shared'

import { DeterministicMockAdapter } from '../../src/adapters/mock.ts'
import { buildCanonicalPcm16MonoWav, parseRiffPcm16MonoWav } from '../../src/audio/wav.ts'
import { runSpeedoCli } from '../../src/cli/commands.ts'
import {
	alignDatasetSamples,
	buildDatasetSlicesIndex,
	findLowestRmsSplitMs,
	isLanguageSupportedByQwen3Fa,
	planLongAudioChunks,
	requestKiwyAlignment,
	sanitizeAlignmentUnits,
} from '../../src/dataset/aligner.ts'
import { loadDatasetBundle, sha256Hex } from '../../src/dataset/loader.ts'
import { EvalDatabase } from '../../src/db/eval-db.ts'
import { executeEvaluationRun, rescoreExistingRun } from '../../src/harness/runner.ts'
import { evaluateComparabilityGuard } from '../../src/scoring/compare.ts'
import { scoreRunFromTraces } from '../../src/scoring/engine.ts'

function makeSyntheticToneWithSilenceWav(
	durationMs: number,
	silenceStartMs: number,
	silenceEndMs: number,
	sampleRate: 8000 | 16000 = 16000,
): Uint8Array {
	const totalSamples = Math.floor((durationMs / 1000) * sampleRate)
	const pcm = new Uint8Array(totalSamples * 2)
	const view = new DataView(pcm.buffer)
	for (let i = 0; i < totalSamples; i++) {
		const tMs = (i / sampleRate) * 1000
		const amp = tMs >= silenceStartMs && tMs <= silenceEndMs ? 0 : 9000
		const val = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * amp)
		view.setInt16(i * 2, val, true)
	}
	return buildCanonicalPcm16MonoWav(pcm, sampleRate)
}

function createTempDatasetWorkspace(): {
	root: string
	datasetsRoot: string
	evalDbPath: string
	runsRoot: string
	cleanup: () => void
} {
	const root = mkdtempSync(join(tmpdir(), 'speedo-align-test-'))
	const datasetsRoot = join(root, 'datasets')
	const datasetDir = join(datasetsRoot, 'align-smoke')
	const audioDir = join(datasetDir, 'audio')
	mkdirSync(audioDir, { recursive: true })

	const wavShort = makeSyntheticToneWithSilenceWav(2400, 1000, 1200)
	const wavLong = makeSyntheticToneWithSilenceWav(6000, 2900, 3200)
	writeFileSync(join(audioDir, 'gold.wav'), wavShort)
	writeFileSync(join(audioDir, 'unaligned.wav'), wavShort)
	writeFileSync(join(audioDir, 'low_health.wav'), wavShort)
	writeFileSync(join(audioDir, 'arabic.wav'), wavShort)
	writeFileSync(join(audioDir, 'silence.wav'), wavShort)
	writeFileSync(join(audioDir, 'long.wav'), wavLong)

	const samples: ManifestSample[] = [
		{
			sampleId: 'gold_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/gold.wav',
				sha256: sha256Hex(wavShort),
				durationMs: 2400,
				sampleRate: 16000,
				speechOnsetMs: 200,
				speechOffsetMs: 2000,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Hello Speedo.',
				refSpoken: 'hello speedo',
				entities: ['Speedo'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [
				{ unit: 'hello', startMs: 200, endMs: 900 },
				{ unit: 'speedo', startMs: 1000, endMs: 2000 },
			],
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'clean',
				domain: 'tech',
				acoustic: 'clean',
				phenomena: ['mfa_word_timestamps'],
				speakerId: 'spk1',
				source: 'test',
				hasWordAlignments: true,
			},
		},
		{
			sampleId: 'unaligned_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/unaligned.wav',
				sha256: sha256Hex(wavShort),
				durationMs: 2400,
				sampleRate: 16000,
				speechOnsetMs: 0,
				speechOffsetMs: 2400,
			},
			groundTruth: {
				language: 'zh-en',
				refFormatted: '欢迎使用 Speedo。',
				refSpoken: '欢迎使用 speedo',
				entities: ['Speedo'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'zhen_codeswitch',
				subslice: 'mix',
				domain: 'tech',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk2',
				source: 'test',
				hasWordAlignments: false,
			},
		},
		{
			sampleId: 'low_health_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/low_health.wav',
				sha256: sha256Hex(wavShort),
				durationMs: 2400,
				sampleRate: 16000,
				speechOnsetMs: 120,
				speechOffsetMs: 2100,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Mismatched audio transcript.',
				refSpoken: 'mismatched audio transcript',
				entities: [],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'entity_and_itn',
				subslice: 'dirty',
				domain: 'general',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk3',
				source: 'test',
				hasWordAlignments: false,
			},
		},
		{
			sampleId: 'arabic_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/arabic.wav',
				sha256: sha256Hex(wavShort),
				durationMs: 2400,
				sampleRate: 16000,
				speechOnsetMs: 100,
				speechOffsetMs: 2000,
			},
			groundTruth: {
				language: 'ar-sa-en-us',
				refFormatted: 'مرحبا world',
				refSpoken: 'مرحبا world',
				entities: [],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'multi',
				subslice: 'ar',
				domain: 'general',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk4',
				source: 'test',
				hasWordAlignments: false,
			},
		},
		{
			sampleId: 'silence_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/silence.wav',
				sha256: sha256Hex(wavShort),
				durationMs: 2400,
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
				slice: 'redline',
				subslice: 'silence',
				domain: 'none',
				acoustic: 'silence',
				phenomena: [],
				speakerId: 'none',
				source: 'test',
				hasWordAlignments: false,
			},
		},
	]

	const manifestText = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	const manifestSha256 = sha256Hex(Buffer.from(manifestText, 'utf8'))
	writeFileSync(join(datasetDir, 'manifest.jsonl'), manifestText)

	const card: DatasetCard = {
		datasetId: 'align-smoke',
		name: 'Align Smoke',
		version: '1.0.0',
		description: 'Test alignment suite',
		manifestFile: 'manifest.jsonl',
		slicesIndexFile: 'slices.json',
		manifestSha256,
		sampleCount: samples.length,
		speechSampleCount: 4,
		nonSpeechCount: 1,
		mfaWordAlignedSamples: 1,
		totalDurationMs: 12000,
		audioFormat: '16kHz PCM16 Mono WAV',
		alignerInfo: 'MFA',
		tierBreakdown: { tier0_smoke: 5 },
		sliceBreakdown: {
			en_mfa_latency: 1,
			zhen_codeswitch: 1,
			entity_and_itn: 1,
			multi: 1,
			redline: 1,
		},
		languageBreakdown: { en: 2, 'zh-en': 1, 'ar-sa-en-us': 1, none: 1 },
		createdAt: '2026-12-14T00:00:00Z',
	}
	writeFileSync(join(datasetDir, 'dataset.json'), JSON.stringify(card, null, 2))
	writeFileSync(
		join(datasetDir, 'slices.json'),
		JSON.stringify(buildDatasetSlicesIndex(samples), null, 2),
	)

	const catalog: DatasetCatalog = {
		schemaVersion: '1.0.0',
		updatedAt: '2026-12-14T00:00:00Z',
		datasets: [
			{
				datasetId: card.datasetId,
				name: card.name,
				version: card.version,
				relativeDir: 'align-smoke',
				manifestSha256,
				sampleCount: card.sampleCount,
				speechSampleCount: card.speechSampleCount,
				nonSpeechCount: card.nonSpeechCount,
				mfaWordAlignedSamples: card.mfaWordAlignedSamples,
				totalDurationMs: card.totalDurationMs,
				tiers: card.tierBreakdown,
				slices: card.sliceBreakdown,
				languages: card.languageBreakdown,
				createdAt: card.createdAt,
			},
		],
	}
	writeFileSync(join(datasetsRoot, 'catalog.json'), JSON.stringify(catalog, null, 2))

	return {
		root,
		datasetsRoot,
		evalDbPath: join(root, 'eval.sqlite'),
		runsRoot: join(root, 'runs'),
		cleanup: () => rmSync(root, { recursive: true, force: true }),
	}
}

describe('Qwen3-ForcedAligner Integration (Client, Chunker, Scoring Engine & CLI)', () => {
	test('classifies supported languages and sanitizes reserved control tokens', () => {
		expect(isLanguageSupportedByQwen3Fa('en')).toBe(true)
		expect(isLanguageSupportedByQwen3Fa('zh-en')).toBe(true)
		expect(isLanguageSupportedByQwen3Fa('zh-tw')).toBe(true)
		expect(isLanguageSupportedByQwen3Fa('de-de-en-us')).toBe(true)
		expect(isLanguageSupportedByQwen3Fa('ja')).toBe(true)
		expect(isLanguageSupportedByQwen3Fa('ko')).toBe(true)
		expect(isLanguageSupportedByQwen3Fa('ar-sa-en-us')).toBe(false)
		expect(isLanguageSupportedByQwen3Fa('fa-ir-en-us')).toBe(false)
		expect(isLanguageSupportedByQwen3Fa('none')).toBe(false)
		expect(isLanguageSupportedByQwen3Fa('')).toBe(false)

		expect(
			sanitizeAlignmentUnits(['hello', '<|audio_start|>speedo', '<timestamp>', '世界']),
		).toEqual(['hello', 'speedo', '世界'])
	})

	test('finds lowest-RMS silence valley and chunks long audio below maxChunkMs', () => {
		const wav = makeSyntheticToneWithSilenceWav(6000, 2900, 3200, 16000)
		const parsed = parseRiffPcm16MonoWav(wav)
		const splitMs = findLowestRmsSplitMs(parsed, 1500, 4500)
		expect(splitMs).toBeGreaterThanOrEqual(2850)
		expect(splitMs).toBeLessThanOrEqual(3250)

		const units = ['alpha', 'beta', 'gamma', 'delta', '测', '试', 'omega', 'final']
		const single = planLongAudioChunks(parsed, units, 10_000)
		expect(single).toHaveLength(1)
		expect(single[0]?.units).toEqual(units)

		const chunks = planLongAudioChunks(parsed, units, 3600)
		expect(chunks.length).toBeGreaterThanOrEqual(2)
		expect(chunks.flatMap((c) => c.units)).toEqual(units)
		for (const chunk of chunks) {
			const subParsed = parseRiffPcm16MonoWav(chunk.wavBytes)
			expect(subParsed.durationMs).toBeLessThanOrEqual(3700)
		}
	})

	test('alignDatasetSamples clamps out-of-range timestamps monotonically across chunk boundaries', async () => {
		const ws = createTempDatasetWorkspace()
		try {
			// Replace mfa-absent sample with a 2-unit synthetic audio and return overflowing timestamps
			const overflowFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
				const form = init?.body as FormData
				const units = JSON.parse(String(form.get('units') ?? '[]')) as string[]
				return new Response(
					JSON.stringify({
						task: 'align',
						model: 'qwen3-forced-aligner-0.6b',
						duration: 2.4,
						resolutionMs: 80,
						speechOnsetMs: 0,
						speechOffsetMs: 9999,
						words: units.map((unit, idx) => ({
							unit,
							// Intentionally overshoot duration and invert ordering on last unit
							startMs: idx === units.length - 1 ? 100 : 2800,
							endMs: idx === units.length - 1 ? 200 : 3500,
						})),
						diagnostics: {
							unitCount: units.length,
							zeroDurationCount: 0,
							clampedCount: 0,
							monotonicRepaired: false,
							healthScore: 1,
						},
					}),
					{ status: 200 },
				)
			}) as unknown as typeof globalThis.fetch

			const res = await alignDatasetSamples({
				datasetsRoot: ws.datasetsRoot,
				datasetId: 'align-smoke',
				fetchImpl: overflowFetch,
			})
			expect(res.aligned).toBe(2)
			const loaded = loadDatasetBundle(ws.datasetsRoot, 'align-smoke')
			for (const s of loaded.samples) {
				let prevEnd = 0
				for (const w of s.wordAlignments) {
					expect(w.startMs).toBeGreaterThanOrEqual(prevEnd)
					expect(w.endMs).toBeGreaterThanOrEqual(w.startMs)
					expect(w.endMs).toBeLessThanOrEqual(s.audio.durationMs)
					prevEnd = w.endMs
				}
			}
		} finally {
			ws.cleanup()
		}
	})

	test('requestKiwyAlignment sends X-Kiwy-Caller and units FormData and validates errors', async () => {
		const wav = makeSyntheticToneWithSilenceWav(1600, 700, 800)
		let capturedCaller = ''
		let capturedUnits = ''

		const okFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			capturedCaller = new Headers(init?.headers).get('X-Kiwy-Caller') ?? ''
			const form = init?.body as FormData
			capturedUnits = String(form.get('units') ?? '')
			return new Response(
				JSON.stringify({
					task: 'align',
					model: 'qwen3-forced-aligner-0.6b',
					duration: 1.6,
					resolutionMs: 80,
					speechOnsetMs: 160,
					speechOffsetMs: 1440,
					words: [
						{ unit: 'hello', startMs: 160, endMs: 640 },
						{ unit: 'world', startMs: 800, endMs: 1440 },
					],
					diagnostics: {
						unitCount: 2,
						zeroDurationCount: 0,
						clampedCount: 0,
						monotonicRepaired: false,
						healthScore: 1,
					},
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json', 'X-Decode-Ms': '42.5' } },
			)
		}) as unknown as typeof globalThis.fetch

		const res = await requestKiwyAlignment({
			baseUrl: 'http://127.0.0.1:37070/v1/',
			wavBytes: wav,
			filename: 'sample.wav',
			units: ['hello', 'world'],
			fetchImpl: okFetch,
		})
		expect(capturedCaller).toBe('speedo')
		expect(capturedUnits).toBe('["hello","world"]')
		expect(res.decodeMs).toBe(42.5)
		expect(res.words).toHaveLength(2)

		const mockRes = await requestKiwyAlignment({
			wavBytes: wav,
			filename: 'sample.wav',
			units: ['hello', '世', '界'],
			durationMs: 2400,
			mockEnabled: true,
		})
		expect(mockRes.words).toHaveLength(3)
		expect(mockRes.resolutionMs).toBe(80)

		const errFetch = (async () =>
			new Response('{"error":"audio_too_long"}', {
				status: 400,
			})) as unknown as typeof globalThis.fetch
		await expect(
			requestKiwyAlignment({
				wavBytes: wav,
				filename: 'too_long.wav',
				units: ['hello'],
				fetchImpl: errFetch,
			}),
		).rejects.toThrow(/400/)

		let retry503Calls = 0
		const retry503Fetch = (async () => {
			retry503Calls++
			if (retry503Calls === 1) {
				return new Response('{"error":"worker_restarting"}', { status: 503 })
			}
			return new Response(
				JSON.stringify({
					task: 'align',
					model: 'qwen3-forced-aligner-0.6b',
					duration: 1.6,
					resolutionMs: 80,
					speechOnsetMs: 160,
					speechOffsetMs: 640,
					words: [{ unit: 'hello', startMs: 160, endMs: 640 }],
					diagnostics: {
						unitCount: 1,
						zeroDurationCount: 0,
						clampedCount: 0,
						monotonicRepaired: false,
						healthScore: 1,
					},
				}),
				{ status: 200 },
			)
		}) as unknown as typeof globalThis.fetch
		const recovered503 = await requestKiwyAlignment({
			wavBytes: wav,
			filename: 'retry503.wav',
			units: ['hello'],
			fetchImpl: retry503Fetch,
			retryDelayMs: 1,
		})
		expect(retry503Calls).toBe(2)
		expect(recovered503.words).toHaveLength(1)

		let netCalls = 0
		const netErrFetch = (async () => {
			netCalls++
			throw new Error('ECONNRESET')
		}) as unknown as typeof globalThis.fetch
		await expect(
			requestKiwyAlignment({
				wavBytes: wav,
				filename: 'netfail.wav',
				units: ['hello'],
				fetchImpl: netErrFetch,
				retryDelayMs: 1,
			}),
		).rejects.toThrow(/ECONNRESET/)
		expect(netCalls).toBe(2)

		const mismatchFetch = (async () =>
			new Response(
				JSON.stringify({
					task: 'align',
					model: 'qwen3-forced-aligner-0.6b',
					duration: 1.6,
					resolutionMs: 80,
					speechOnsetMs: 160,
					speechOffsetMs: 640,
					words: [{ unit: 'hello', startMs: 160, endMs: 640 }],
					diagnostics: {
						unitCount: 1,
						zeroDurationCount: 0,
						clampedCount: 0,
						monotonicRepaired: false,
						healthScore: 1,
					},
				}),
				{ status: 200 },
			)) as unknown as typeof globalThis.fetch
		await expect(
			requestKiwyAlignment({
				wavBytes: wav,
				filename: 'mismatch.wav',
				units: ['hello', 'world'],
				fetchImpl: mismatchFetch,
			}),
		).rejects.toThrow(/length mismatch/)
	})

	test('alignDatasetSamples preserves MFA gold, flags low-health anomalies, and updates manifest/catalog/DB atomically', async () => {
		const ws = createTempDatasetWorkspace()
		try {
			const dry = await alignDatasetSamples({
				datasetsRoot: ws.datasetsRoot,
				datasetId: 'align-smoke',
				dryRun: true,
			})
			expect(dry.dryRun).toBe(true)
			expect(dry.aligned).toBe(2) // unaligned_01 + low_health_01
			expect(dry.preservedMfaGold).toBe(1)
			expect(dry.skippedUnsupportedLang).toBe(1)
			expect(dry.skippedNonSpeech).toBe(1)

			const mockFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
				const form = init?.body as FormData
				const file = form.get('file') as File
				const units = JSON.parse(String(form.get('units'))) as string[]
				const isLowHealth = file.name.includes('low_health')
				const words = units.map((u, idx) => ({
					unit: u,
					startMs: isLowHealth ? 0 : 160 + idx * 240,
					endMs: isLowHealth ? 0 : 320 + idx * 240,
				}))
				return new Response(
					JSON.stringify({
						task: 'align',
						model: 'qwen3-forced-aligner-0.6b',
						duration: 2.4,
						resolutionMs: 80,
						speechOnsetMs: words[0]?.startMs ?? null,
						speechOffsetMs: words[words.length - 1]?.endMs ?? null,
						words,
						diagnostics: {
							unitCount: words.length,
							zeroDurationCount: isLowHealth ? words.length : 0,
							clampedCount: isLowHealth ? words.length : 0,
							monotonicRepaired: isLowHealth,
							healthScore: isLowHealth ? 0.0 : 1.0,
						},
					}),
					{ status: 200, headers: { 'X-Decode-Ms': '25.0' } },
				)
			}) as unknown as typeof globalThis.fetch

			const evalDb = new EvalDatabase(ws.evalDbPath)
			try {
				const first = await alignDatasetSamples({
					datasetsRoot: ws.datasetsRoot,
					datasetId: 'align-smoke',
					evalDb,
					fetchImpl: mockFetch,
				})
				expect(first.aligned).toBe(2)
				expect(first.preservedMfaGold).toBe(1)
				expect(first.mfaWordAlignedSamples).toBe(3)
				expect(first.lowHealthSamples).toHaveLength(1)
				expect(first.lowHealthSamples[0]?.sampleId).toBe('low_health_01')

				const reloaded = loadDatasetBundle(ws.datasetsRoot, 'align-smoke')
				const gold = reloaded.samples.find((s) => s.sampleId === 'gold_01')
				expect(gold?.alignmentMeta).toBeUndefined()
				expect(gold?.wordAlignments[0]?.startMs).toBe(200)

				const unaligned = reloaded.samples.find((s) => s.sampleId === 'unaligned_01')
				expect(unaligned?.alignmentMeta?.source).toBe('qwen3_fa_80ms')
				expect(unaligned?.audio.speechOnsetMs).toBe(160)
				expect(unaligned?.tags.hasWordAlignments).toBe(true)
				expect(unaligned?.tags.phenomena).toContain('qwen3_fa_aligned')

				// Low-health alignment preserves original onset/offset instead of overwriting with 0..0
				const lowHealth = reloaded.samples.find((s) => s.sampleId === 'low_health_01')
				expect(lowHealth?.audio.speechOnsetMs).toBe(120)
				expect(lowHealth?.audio.speechOffsetMs).toBe(2100)
				expect(lowHealth?.alignmentMeta?.healthScore).toBe(0)

				// Second run is idempotent
				const second = await alignDatasetSamples({
					datasetsRoot: ws.datasetsRoot,
					datasetId: 'align-smoke',
					fetchImpl: mockFetch,
				})
				expect(second.aligned).toBe(0)
				expect(second.skippedAlreadyAligned).toBe(2)
				expect(second.preservedMfaGold).toBe(1)
			} finally {
				evalDb.close()
			}
		} finally {
			ws.cleanup()
		}
	})

	test('ScoringEngine maps mismatched alignment lengths resiliently and gates WTS@20ms/50ms to mfa_gold while keeping WBE/WTS@100ms for qwen3_fa_80ms', () => {
		const traceDir = mkdtempSync(join(tmpdir(), 'speedo-score-align-'))
		try {
			const mfaGoldSample: ManifestSample = {
				sampleId: 'mfa_s1',
				tier: 'tier0_smoke',
				audio: {
					relativePath: 'audio/mfa.wav',
					sha256: 'a',
					durationMs: 2000,
					sampleRate: 16000,
					speechOnsetMs: 200,
					speechOffsetMs: 1800,
				},
				groundTruth: {
					language: 'en',
					refFormatted: 'Hello Speedo world.',
					refSpoken: 'hello speedo world',
					entities: [],
					isNonSpeechFixture: false,
				},
				// Intentionally 2 entries vs 3 refNormUnits to test resilient resolveRefUnitTimings fallback
				wordAlignments: [
					{ unit: 'hello', startMs: 200, endMs: 600 },
					{ unit: 'world', startMs: 1200, endMs: 1800 },
				],
				tags: {
					slice: 'en_mfa',
					subslice: 'clean',
					domain: 'tech',
					acoustic: 'clean',
					phenomena: ['mfa_word_timestamps'],
					speakerId: 'spk1',
					source: 'test',
					hasWordAlignments: true,
				},
			}

			const qwenFaSample: ManifestSample = {
				sampleId: 'qfa_s2',
				tier: 'tier0_smoke',
				audio: {
					relativePath: 'audio/qfa.wav',
					sha256: 'b',
					durationMs: 2000,
					sampleRate: 16000,
					speechOnsetMs: 160,
					speechOffsetMs: 1600,
				},
				groundTruth: {
					language: 'en',
					refFormatted: 'Good morning.',
					refSpoken: 'good morning',
					entities: [],
					isNonSpeechFixture: false,
				},
				wordAlignments: [
					{ unit: 'good', startMs: 160, endMs: 640 },
					{ unit: 'morning', startMs: 800, endMs: 1600 },
				],
				alignmentMeta: {
					source: 'qwen3_fa_80ms',
					model: 'qwen3-forced-aligner-0.6b',
					resolutionMs: 80,
					zeroDurationCount: 0,
					clampedCount: 0,
					monotonicRepaired: false,
					healthScore: 0.96,
					alignedAt: '2026-12-14T00:00:00Z',
				},
				tags: {
					slice: 'qfa_only',
					subslice: 'clean',
					domain: 'tech',
					acoustic: 'clean',
					phenomena: ['qwen3_fa_aligned'],
					speakerId: 'spk2',
					source: 'test',
					hasWordAlignments: true,
				},
			}

			const trace1: BatchTraceFile = {
				kind: 'batch_trace',
				sampleId: 'mfa_s1',
				startedAtIso: '2026-12-14T00:00:00Z',
				wallElapsedMs: 120,
				callStatus: 'ok',
				output: {
					text: 'Hello Speedo world.',
					words: [
						{ word: 'Hello', startMs: 205, endMs: 605 },
						{ word: 'Speedo', startMs: 700, endMs: 1100 },
						{ word: 'world', startMs: 1210, endMs: 1805 },
					],
					rawPayload: {},
				},
			}
			const trace2: BatchTraceFile = {
				kind: 'batch_trace',
				sampleId: 'qfa_s2',
				startedAtIso: '2026-12-14T00:00:00Z',
				wallElapsedMs: 100,
				callStatus: 'ok',
				output: {
					text: 'Good morning.',
					words: [
						{ word: 'Good', startMs: 200, endMs: 680 },
						{ word: 'morning', startMs: 840, endMs: 1640 },
					],
					rawPayload: {},
				},
			}
			writeFileSync(join(traceDir, 'mfa_s1.batch.json'), JSON.stringify(trace1))
			writeFileSync(join(traceDir, 'qfa_s2.batch.json'), JSON.stringify(trace2))

			const caps: ProviderCapabilities = {
				supportsBatch: true,
				supportsStreaming: false,
				supportsPartials: false,
				supportsDiarization: false,
				supportsWordTimestamps: true,
				supportsContextualBiasing: false,
				outputsFormattedText: true,
				itnToggleable: false,
				supportsCleanMode: false,
				supportsCodeSwitching: true,
				supportsAutoLid: true,
				supportedSampleRates: [16000],
			}

			const scored = scoreRunFromTraces({
				runId: 'run_align_check',
				mode: 'batch',
				traceDir,
				samples: [mfaGoldSample, qwenFaSample],
				capabilities: caps,
				batchWallMs: 220,
			})

			const s1 = scored.sampleScores.find((s) => s.sampleId === 'mfa_s1')
			// Resilient fallback attached timings to 'hello' and 'world' even though alignment len (2) != refNormUnits len (3)
			expect(s1?.normAlignment[0]?.startMs).toBe(200)
			expect(s1?.normAlignment[1]?.startMs).toBeUndefined()
			expect(s1?.normAlignment[2]?.startMs).toBe(1200)
			expect(s1?.extMetrics?.alignmentSource).toBe('mfa_gold')
			expect(s1?.extMetrics?.wtsTp20ms).toBe(2)

			const s2 = scored.sampleScores.find((s) => s.sampleId === 'qfa_s2')
			expect(s2?.extMetrics?.alignmentSource).toBe('qwen3_fa_80ms')
			expect(s2?.extMetrics?.alignmentHealthScore).toBe(0.96)
			expect(s2?.extMetrics?.wbeMaeMs).toBe(40)
			expect(s2?.extMetrics?.wtsTp20ms).toBeNull()
			expect(s2?.extMetrics?.wtsTp50ms).toBeNull()
			expect(s2?.extMetrics?.wtsTp100ms).toBe(2)

			// Slice qfa_only has WBE & WTS@100ms, while honestly omitting WTS@20ms and WTS@50ms
			const qfaSlice = scored.sliceAggregates.find((a) => a.sliceKey === 'slice:qfa_only')
			expect(qfaSlice?.extMetrics?.wbeMaeMs).toBe(40)
			expect(qfaSlice?.extMetrics?.wtsF1_100ms).toBe(1)
			expect(qfaSlice?.extMetrics?.wtsF1_20ms).toBeUndefined()
			expect(qfaSlice?.extMetrics?.wtsF1_50ms).toBeUndefined()

			// ALL slice aggregates WTS@20ms solely over mfa_gold and WTS@100ms over both
			const allSlice = scored.sliceAggregates.find((a) => a.sliceKey === 'ALL')
			expect(allSlice?.extMetrics?.wtsF1_20ms).toBeGreaterThan(0)
			expect(allSlice?.extMetrics?.wtsF1_100ms).toBeGreaterThan(0)
		} finally {
			rmSync(traceDir, { recursive: true, force: true })
		}
	})

	test('CLI align --rescore syncs selectedSamplesSha256 so pre-alignment rescored runs stay comparable with new runs', async () => {
		const ws = createTempDatasetWorkspace()
		try {
			const evalDb = new EvalDatabase(ws.evalDbPath)
			const adapter = new DeterministicMockAdapter({
				providerId: 'mock-batch',
				displayName: 'Mock Batch',
			})
			let oldRunId = ''
			try {
				const res1 = await executeEvaluationRun({
					datasetsRoot: ws.datasetsRoot,
					runsRoot: ws.runsRoot,
					evalDb,
					adapter,
					mode: 'batch',
					selector: { datasetId: 'align-smoke' },
					skipWarmup: true,
				})
				oldRunId = res1.run.runId
			} finally {
				evalDb.close()
			}

			const outLines: string[] = []
			await runSpeedoCli(['align', '--all', '--rescore', '--json'], {
				dataDir: ws.root,
				builtinSuitesDir: ws.datasetsRoot,
				env: { SPEEDO_MOCK_PROVIDERS: '1' },
				write: (s) => outLines.push(s),
			})
			const parsedOut = JSON.parse(outLines.join('\n')) as {
				datasets: Array<{ aligned: number }>
				rescoredRunIds: string[]
			}
			expect(parsedOut.datasets[0]?.aligned).toBe(2)
			expect(parsedOut.rescoredRunIds).toContain(oldRunId)

			// Launch a post-alignment run and confirm Comparability Guard passes against rescored oldRunId!
			const evalDb2 = new EvalDatabase(ws.evalDbPath)
			try {
				const res2 = await executeEvaluationRun({
					datasetsRoot: ws.datasetsRoot,
					runsRoot: ws.runsRoot,
					evalDb: evalDb2,
					adapter,
					mode: 'batch',
					selector: { datasetId: 'align-smoke' },
					skipWarmup: true,
				})
				const oldRunAfter = evalDb2.getRun(oldRunId)
				expect(oldRunAfter).not.toBeNull()
				if (!oldRunAfter) throw new Error('Expected rescored run to exist')
				const guard = evaluateComparabilityGuard({
					baseline: oldRunAfter,
					candidate: res2.run,
				})
				expect(guard.comparable).toBe(true)

				// Also exercise explicit rescoreExistingRun directly
				const rescored = rescoreExistingRun({
					datasetsRoot: ws.datasetsRoot,
					evalDb: evalDb2,
					runId: res2.run.runId,
				})
				expect(rescored.sampleScores.length).toBe(5)
			} finally {
				evalDb2.close()
			}

			// Dry run & help text output
			const dryOut: string[] = []
			await runSpeedoCli(['align', '--dataset', 'align-smoke', '--dry-run'], {
				dataDir: ws.root,
				builtinSuitesDir: ws.datasetsRoot,
				env: { SPEEDO_MOCK_PROVIDERS: '1' },
				write: (s) => dryOut.push(s),
			})
			expect(dryOut.join('\n')).toContain('[DRY-RUN] align-smoke')
			expect(readFileSync(join(ws.datasetsRoot, 'align-smoke', 'dataset.json'), 'utf8')).toContain(
				'Qwen3-ForcedAligner-0.6B (80ms)',
			)
		} finally {
			ws.cleanup()
		}
	})
})
