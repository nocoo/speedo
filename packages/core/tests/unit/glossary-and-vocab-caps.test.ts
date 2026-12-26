import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DatasetCard, DatasetCatalog, ManifestSample } from '@speedo/shared'

import { AzureMaiBatchAdapter } from '../../src/adapters/azure-mai-batch.ts'
import { listProviderDescriptors, resolveProviderAdapter } from '../../src/adapters/registry.ts'
import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import { runSpeedoCli } from '../../src/cli/commands.ts'
import {
	hasCombiningDiacritic,
	lintSuiteGlossary,
	loadSuiteGlossaryFile,
	normalizeGlossaryEntries,
	parseHotwordsInputFile,
	SUITE_GLOSSARY_FILENAME,
	syncAllSuiteGlossariesFromDisk,
	syncSuiteGlossaryFromDisk,
	writeSuiteGlossaryFile,
} from '../../src/dataset/glossary.ts'
import { sha256Hex } from '../../src/dataset/loader.ts'
import { AppSettingsStore } from '../../src/db/app-settings.ts'
import { EvalDatabase } from '../../src/db/eval-db.ts'
import {
	computeRecurringTermHints,
	extractDatasetGlossary,
	parseGlossaryExtractionResponse,
	sanitizeGlossaryTerms,
	selectGlossaryEvidenceSamples,
} from '../../src/judge/glossary-extractor.ts'
import { createSpeedoRouter } from '../../src/server/app.ts'

const cleanupDirs: string[] = []

afterEach(() => {
	for (;;) {
		const dir = cleanupDirs.pop()
		if (!dir) break
		rmSync(dir, { recursive: true, force: true })
	}
})

function makeSample(params: {
	sampleId: string
	slice: string
	text: string
	entities?: string[]
	isNonSpeech?: boolean
}): ManifestSample {
	return {
		sampleId: params.sampleId,
		tier: 'tier0_smoke',
		audio: {
			relativePath: `audio/${params.sampleId}.wav`,
			sha256: 'sha',
			durationMs: 1000,
			sampleRate: 16000,
			speechOnsetMs: params.isNonSpeech ? null : 50,
			speechOffsetMs: params.isNonSpeech ? null : 950,
		},
		groundTruth: {
			language: params.isNonSpeech ? 'none' : 'en',
			refFormatted: params.text,
			refSpoken: params.text.toLowerCase(),
			entities: params.entities ?? [],
			isNonSpeechFixture: params.isNonSpeech ?? false,
		},
		wordAlignments: [],
		tags: {
			slice: params.slice,
			subslice: 'sub',
			domain: 'enterprise',
			acoustic: 'clean',
			phenomena: [],
			speakerId: 'spk_1',
			source: 'unit',
			hasWordAlignments: false,
		},
	}
}

function seedGlossaryWorkspace(includeEntities = true): {
	dir: string
	datasetId: string
	wav: Uint8Array
} {
	const dir = mkdtempSync(join(tmpdir(), 'speedo-glossary-unit-'))
	cleanupDirs.push(dir)
	const datasetId = 'meeting-glossary-v1'
	const dsDir = join(dir, 'datasets', datasetId)
	const audioDir = join(dsDir, 'audio')
	mkdirSync(audioDir, { recursive: true })

	const wav = buildCanonicalPcm16MonoWav(new Uint8Array(1600), 16000)
	const sha = sha256Hex(wav)
	const samples: ManifestSample[] = [
		makeSample({
			sampleId: 'm1',
			slice: 'slice_a',
			text: 'We reviewed OneDrive sync with Han-Yi and MSAI engineering.',
			entities: includeEntities ? ['OneDrive', 'Han-Yi', 'MSAI'] : [],
		}),
		makeSample({
			sampleId: 'm2',
			slice: 'slice_b',
			text: 'Ask Han-Yi about SRPV2 rollout and MSAI telemetry.',
			entities: includeEntities ? ['Han-Yi', 'SRPV2', 'MSAI'] : [],
		}),
		makeSample({
			sampleId: 'm3',
			slice: 'slice_a',
			text: 'Check OneDrive quota on SRPV2 cluster.',
			entities: includeEntities ? ['OneDrive', 'SRPV2'] : [],
		}),
		makeSample({
			sampleId: 'm4',
			slice: 'noise',
			text: '',
			entities: [],
			isNonSpeech: true,
		}),
	]

	for (const s of samples) {
		s.audio.sha256 = sha
		writeFileSync(join(dsDir, s.audio.relativePath), wav)
	}

	const manifestRaw = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifestRaw)
	const manifestSha = sha256Hex(manifestRaw)

	const card: DatasetCard = {
		datasetId,
		name: 'Meeting Glossary Suite',
		version: '1.0.0',
		description: 'Enterprise meeting clips with recurring proper nouns',
		manifestFile: 'manifest.jsonl',
		manifestSha256: manifestSha,
		sampleCount: samples.length,
		speechSampleCount: 3,
		nonSpeechCount: 1,
		mfaWordAlignedSamples: 0,
		totalDurationMs: 4000,
		audioFormat: '16kHz PCM16',
		alignerInfo: 'none',
		tierBreakdown: { tier0_smoke: 4 },
		sliceBreakdown: { slice_a: 2, slice_b: 1, noise: 1 },
		languageBreakdown: { en: 3, none: 1 },
		createdAt: '2026-12-11T00:00:00Z',
	}
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card, null, 2))

	const catalog: DatasetCatalog = {
		schemaVersion: '1.0',
		updatedAt: '2026-12-11T00:00:00Z',
		datasets: [
			{
				datasetId,
				name: card.name,
				version: card.version,
				relativeDir: datasetId,
				manifestSha256: manifestSha,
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
	writeFileSync(join(dir, 'datasets', 'catalog.json'), JSON.stringify(catalog, null, 2))
	return { dir, datasetId, wav }
}

describe('Model Vocabulary Capabilities, Suite Glossary Extractor, API & CLI', () => {
	test('sanitizeGlossaryTerms, computeRecurringTermHints, selectGlossaryEvidenceSamples, and response parser handle edge cases', () => {
		const cleaned = sanitizeGlossaryTerms(
			[
				'  OneDrive  ',
				'onedrive',
				'a',
				'12345',
				'meeting',
				'Han-Yi',
				'MSAI',
				'x'.repeat(55),
				'SRPV2',
			],
			3,
		)
		expect(cleaned).toEqual(['OneDrive', 'Han-Yi', 'MSAI'])

		const samples: ManifestSample[] = [
			makeSample({
				sampleId: 's1',
				slice: 'a',
				text: 'Ask Qiongfang about OneDrive and MSAI.',
				entities: ['Qiongfang', 'OneDrive'],
			}),
			makeSample({
				sampleId: 's2',
				slice: 'a',
				text: 'Later Qiongfang checked MSAI and TPre metrics.',
				entities: ['Qiongfang', 'TPre'],
			}),
			makeSample({
				sampleId: 's3',
				slice: 'b',
				text: 'Also OneDrive sync ran on TPre.',
				entities: ['OneDrive'],
			}),
			makeSample({
				sampleId: 's4',
				slice: 'b',
				text: 'General conversation without repeated terms.',
			}),
			makeSample({
				sampleId: 's5',
				slice: 'noise',
				text: 'Noise clip ignored',
				entities: ['IgnoredNoiseEntity'],
				isNonSpeech: true,
			}),
		]

		const hints = computeRecurringTermHints(samples, 10)
		expect(hints.map((h) => h.term)).toContain('Qiongfang')
		expect(hints.map((h) => h.term)).toContain('OneDrive')
		expect(hints.map((h) => h.term)).toContain('MSAI')
		expect(hints.map((h) => h.term)).not.toContain('IgnoredNoiseEntity')

		const underCap = selectGlossaryEvidenceSamples(samples, 10)
		expect(underCap.length).toBe(4)

		const stratified = selectGlossaryEvidenceSamples(samples, 2)
		expect(stratified.length).toBe(2)
		expect(new Set(stratified.map((s) => s.tags.slice)).size).toBe(2)

		const fenced = parseGlossaryExtractionResponse(
			'```json\n{"terms":["OneDrive","Han-Yi","meeting",123],"summary":"Enterprise sync terms."}\n```',
		)
		expect(fenced).toEqual({
			terms: ['OneDrive', 'Han-Yi'],
			summary: 'Enterprise sync terms.',
		})

		expect(() => parseGlossaryExtractionResponse('plain text no braces')).toThrow(/non-JSON/i)
		expect(() => parseGlossaryExtractionResponse('{"summary":"no terms"}')).toThrow(
			/missing terms/i,
		)
	})

	test('extractDatasetGlossary supports mock mode, fallback terms, live HTTP JSON, SSE, and errors', async () => {
		const { dir, datasetId } = seedGlossaryWorkspace(true)
		const evalDb = new EvalDatabase(join(dir, 'eval.sqlite'))
		try {
			const mockRec = await extractDatasetGlossary({
				datasetId,
				datasetsRoot: join(dir, 'datasets'),
				evalDb,
				magpieBaseUrl: 'http://127.0.0.1:3425/v1',
				magpieApiKey: '',
				model: 'group/workflow',
				mockMode: true,
			})
			expect(mockRec.source).toBe('ai')
			expect(mockRec.terms).toContain('Han-Yi')
			expect(mockRec.modelUsed).toBe('mock-glossary-extractor')

			// Live HTTP JSON path with Bearer auth and empty summary fallback
			let authHeader = ''
			const liveRec = await extractDatasetGlossary({
				datasetId,
				datasetsRoot: join(dir, 'datasets'),
				evalDb,
				magpieBaseUrl: 'http://127.0.0.1:3425/v1/',
				magpieApiKey: 'test-secret',
				model: 'group/workflow',
				mockMode: false,
				fetchImpl: async (_url, init) => {
					const hdrs = (init?.headers ?? {}) as Record<string, string>
					authHeader = hdrs.Authorization ?? ''
					return new Response(
						JSON.stringify({
							choices: [
								{
									message: {
										content: JSON.stringify({
											terms: ['Han-Yi', 'OneDrive', 'SRPV2', 'MSAI'],
											summary: '',
										}),
									},
								},
							],
						}),
						{ status: 200, headers: { 'Content-Type': 'application/json' } },
					)
				},
			})
			expect(authHeader).toBe('Bearer test-secret')
			expect(liveRec.terms).toEqual(['Han-Yi', 'OneDrive', 'SRPV2', 'MSAI'])
			expect(liveRec.summary).toContain('AI-extracted 4')

			// Upstream HTTP failure
			await expect(
				extractDatasetGlossary({
					datasetId,
					datasetsRoot: join(dir, 'datasets'),
					evalDb,
					magpieBaseUrl: 'http://127.0.0.1:3425/v1',
					magpieApiKey: '',
					model: 'group/workflow',
					fetchImpl: async () => new Response('upstream boom', { status: 502 }),
				}),
			).rejects.toThrow(/HTTP 502/i)
		} finally {
			evalDb.close()
		}

		// Mock mode fallback when suite has no recurring hints or entities
		const emptyWs = seedGlossaryWorkspace(false)
		const emptyDb = new EvalDatabase(join(emptyWs.dir, 'eval.sqlite'))
		try {
			// Rewrite manifest with plain lowercase words only and keep dataset.json sha in sync
			const plainSample = makeSample({
				sampleId: 'p1',
				slice: 'plain',
				text: 'hello world today',
				entities: [],
			})
			const dsDir = join(emptyWs.dir, 'datasets', emptyWs.datasetId)
			writeFileSync(join(dsDir, 'audio', 'p1.wav'), emptyWs.wav)
			const plainManifest = `${JSON.stringify(plainSample)}\n`
			writeFileSync(join(dsDir, 'manifest.jsonl'), plainManifest)
			const plainCard: DatasetCard = {
				datasetId: emptyWs.datasetId,
				name: 'Plain Suite',
				version: '1.0.0',
				description: '',
				manifestFile: 'manifest.jsonl',
				manifestSha256: sha256Hex(plainManifest),
				sampleCount: 1,
				speechSampleCount: 1,
				nonSpeechCount: 0,
				mfaWordAlignedSamples: 0,
				totalDurationMs: 1000,
				audioFormat: '16kHz PCM16',
				alignerInfo: 'none',
				tierBreakdown: { tier0_smoke: 1 },
				sliceBreakdown: { plain: 1 },
				languageBreakdown: { en: 1 },
				createdAt: '2026-12-11T00:00:00Z',
			}
			writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(plainCard, null, 2))
			const fallbackRec = await extractDatasetGlossary({
				datasetId: emptyWs.datasetId,
				datasetsRoot: join(emptyWs.dir, 'datasets'),
				evalDb: emptyDb,
				magpieBaseUrl: 'http://127.0.0.1:3425/v1',
				magpieApiKey: '',
				model: '',
				mockMode: true,
			})
			expect(fallbackRec.terms).toEqual(['Speedo', 'Basalt'])
		} finally {
			emptyDb.close()
		}
	})

	test('AzureMaiBatchAdapter enforces per-model hotword cap (200 vs 10,000) and registry exposes vocab caps', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'speedo-caps-unit-'))
		cleanupDirs.push(dir)
		const settingsStore = new AppSettingsStore(join(dir, 'app.sqlite'))
		try {
			const descs = listProviderDescriptors(settingsStore.get(), true)
			const byId = new Map(descs.map((d) => [d.providerId, d]))

			expect(byId.get('azure-mai-2.5')?.capabilities.hotwordMaxTerms).toBe(10_000)
			expect(byId.get('azure-mai-2.5')?.capabilities.hotwordMechanism).toBe('phrase_list')
			expect(byId.get('azure-mai-2.5')?.capabilities.supportsDiarization).toBe(true)
			expect(byId.get('azure-mai-2.5')?.capabilities.diarization?.mode).toBe('native_batch')
			expect(byId.get('azure-mai-2.5')?.capabilities.supportsCleanMode).toBe(true)
			expect(byId.get('azure-mai-2')?.capabilities.hotwordMaxTerms).toBe(200)
			expect(byId.get('azure-mai-2')?.capabilities.supportsDiarization).toBe(true)
			expect(byId.get('azure-mai-2-stream')?.capabilities.supportsContextualBiasing).toBe(false)
			expect(byId.get('azure-mai-2-stream')?.capabilities.hotwordMaxTerms).toBe(0)
			expect(byId.get('azure-mai-2-stream')?.capabilities.supportsDiarization).toBe(false)
			expect(byId.get('azure-mai-2-stream')?.capabilities.vadModes).toEqual([
				'server_vad',
				'client_rms',
			])
			expect(byId.get('gemini-transcribe-1')?.capabilities.hotwordMaxTerms).toBe(1_000)
			expect(byId.get('gemini-transcribe-1')?.capabilities.hotwordMechanism).toBe(
				'custom_vocabulary',
			)
			expect(byId.get('gemini-transcribe-1')?.capabilities.supportsDiarization).toBe(true)
			expect(byId.get('gemini-transcribe-1')?.capabilities.diarization).toEqual({
				mode: 'native_batch',
				maxSpeakers: 8,
				maxDurationSec: 900,
				granularity: 'turn',
				mutuallyExclusiveWith: ['hotwords'],
			})
			expect(byId.get('gemini-transcribe-1')?.capabilities.wordTimestampsExclusions).toEqual([
				'hotwords',
			])
			expect(byId.get('gemini-transcribe-1')?.capabilities.maxAudioDurationSec).toBe(28_800)
			expect(byId.get('gemini-transcribe-live-1')?.capabilities.hotwordMaxTerms).toBe(1_000)
			expect(byId.get('gemini-transcribe-live-1')?.capabilities.supportedSampleRates).toEqual([
				8000, 16000,
			])
			expect(byId.get('gemini-2.5-flash')?.capabilities.hotwordMaxTerms).toBe(500)
			expect(byId.get('odesa-1-pro')?.capabilities.itnToggleable).toBe(true)
			expect(byId.get('odesa-1-pro')?.capabilities.maxFileSizeMb).toBe(25)
			expect(byId.get('odesa-1-pro')?.governance?.zeroDataRetention).toBe(true)
			expect(byId.get('fun-asr-realtime')?.capabilities.supportsCleanMode).toBe(true)
			expect(byId.get('fun-asr-realtime')?.capabilities.supportedSampleRates).toEqual([8000, 16000])
			expect(byId.get('local-whisper-http')?.capabilities.hotwordLimitLabel).toContain('224')
			expect(byId.get('local-whisper-http')?.runtime?.memoryFootprintMb).toBe(1800)
			expect(byId.get('qwen3-asr')?.capabilities.hotwordMechanism).toBe('prompt')
			expect(byId.get('qwen3-asr')?.runtime?.memoryFootprintMb).toBe(4200)
			expect(byId.get('cohere-transcribe-2')?.displayName).toBe('Cohere Transcribe 2')
			expect(byId.get('cohere-transcribe-2')?.capabilities.supportsWordTimestamps).toBe(true)
			expect(byId.get('cohere-transcribe-2')?.capabilities.supportsContextualBiasing).toBe(false)
			expect(byId.get('cohere-transcribe-2')?.capabilities.supportsCodeSwitching).toBe(false)
			expect(byId.get('cohere-transcribe-2')?.capabilities.hotwordMaxTerms).toBe(0)
			expect(byId.get('cohere-transcribe-2')?.runtime?.memoryFootprintMb).toBe(4600)
			expect(byId.get('cohere-transcribe-2')?.supportedLanguages).toHaveLength(14)
			expect(byId.get('cohere-transcribe-2-nano')?.displayName).toBe('Cohere Transcribe 2 Nano')
			expect(byId.get('cohere-transcribe-2-nano')?.modelName).toBe('cohere-transcribe-2.0-nano')
			expect(byId.get('cohere-transcribe-2-nano')?.capabilities.supportsWordTimestamps).toBe(true)
			expect(byId.get('cohere-transcribe-2-nano')?.capabilities.supportsContextualBiasing).toBe(
				false,
			)
			expect(byId.get('cohere-transcribe-2-nano')?.runtime?.memoryFootprintMb).toBe(933)
			expect(byId.get('cohere-transcribe-2-nano')?.governance?.license).toBe('Apache-2.0')
			for (const d of descs) {
				if (
					d.capabilities.diarization?.mode === 'none' ||
					d.capabilities.diarization?.mode === 'paired_local'
				) {
					expect(d.capabilities.supportsDiarization).toBe(false)
				}
			}

			// Exercise custom and blank Cohere model formatting + adapter hotword omission
			const customSettings = settingsStore.get()
			customSettings.localEngines['cohere-transcribe-2'] = {
				baseUrl: 'http://127.0.0.1:37070/v1',
				model: 'cohere-transcribe-3-beta',
			}
			customSettings.localEngines['cohere-transcribe-2-nano'] = {
				baseUrl: 'http://127.0.0.1:37070/v1',
				model: '',
			}
			const customDescs = new Map(
				listProviderDescriptors(customSettings, true).map((d) => [d.providerId, d]),
			)
			expect(customDescs.get('cohere-transcribe-2')?.displayName).toBe('Cohere Transcribe 3 Beta')
			expect(customDescs.get('cohere-transcribe-2-nano')?.displayName).toBe('Cohere Transcribe 2')

			let coherePromptSent: FormDataEntryValue | null = null
			const cohereAdapter = resolveProviderAdapter('cohere-transcribe-2', settingsStore.get(), {
				fetchImpl: (async (_url: URL | RequestInfo, init?: RequestInit) => {
					const fd = init?.body as FormData
					coherePromptSent = fd.get('prompt')
					return new Response(
						JSON.stringify({
							text: 'Hello Cohere',
							duration: 0.5,
							words: [{ word: 'Hello', start: 0.05, end: 0.2 }],
						}),
						{
							status: 200,
							headers: {
								'Content-Type': 'application/json',
								'X-Decode-Ms': '12.5',
							},
						},
					)
				}) as unknown as typeof globalThis.fetch,
			})
			expect(cohereAdapter.capabilities.hotwordMaxTerms).toBe(0)
			const cohereRes = await cohereAdapter.transcribeBatch?.(
				buildCanonicalPcm16MonoWav(new Uint8Array(1600), 16000),
				{ sampleId: 'coh1', durationMs: 50, sampleRate: 16000 },
				{ hotwords: ['ShouldNotSend'], timeoutMs: 5000 },
				AbortSignal.timeout(5000),
			)
			expect(coherePromptSent).toBeNull()
			expect(cohereRes?.text).toBe('Hello Cohere')
			expect(cohereRes?.words?.[0]?.word).toBe('Hello')
			expect(cohereRes?.engineReportedDecodeMs).toBe(12.5)

			// Verify MAI-Transcribe-2 caps phraseList.phrases at 200
			let sentPhraseCount = -1
			const adapter2 = new AzureMaiBatchAdapter({
				providerId: 'azure-mai-2',
				model: 'MAI-Transcribe-2',
				maxHotwords: 200,
				baseUrl: 'https://larky.example.com/mai',
				apiKey: 'lky_test_secret',
				fetchImpl: (async (_url: URL | RequestInfo, init?: RequestInit) => {
					const fd = init?.body as FormData
					const def = JSON.parse(String(fd.get('definition') ?? '{}')) as {
						phraseList?: { phrases?: string[] }
					}
					sentPhraseCount = def.phraseList?.phrases?.length ?? 0
					return new Response(JSON.stringify({ combinedPhrases: [{ text: 'ok' }] }), {
						status: 200,
						headers: { 'Content-Type': 'application/json' },
					})
				}) as unknown as typeof globalThis.fetch,
			})
			expect(adapter2.capabilities.hotwordMaxTerms).toBe(200)
			const wav = buildCanonicalPcm16MonoWav(new Uint8Array(3200), 16000)
			const manyTerms = Array.from({ length: 260 }, (_, idx) => `Term${idx}`)
			await adapter2.transcribeBatch(
				wav,
				{
					sampleId: 'cap1',
					durationMs: 100,
					sampleRate: 16000,
				},
				{ hotwords: manyTerms, timeoutMs: 5000 },
				AbortSignal.timeout(5000),
			)
			expect(sentPhraseCount).toBe(200)
		} finally {
			settingsStore.close()
		}
	})

	test('SpeedoRouter exposes GET/PUT/DELETE/extract glossary endpoints and enriches catalog', async () => {
		const { dir, datasetId } = seedGlossaryWorkspace(true)
		const staticDir = join(dir, 'static')
		mkdirSync(staticDir, { recursive: true })
		writeFileSync(join(staticDir, 'index.html'), '<!doctype html>')

		const router = createSpeedoRouter({
			dataDir: dir,
			builtinSuitesDir: join(dir, 'datasets'),
			staticDir,
			mockProviders: true,
		})
		try {
			const getEmpty = await router.fetch(
				new Request(`http://localhost/api/stt/datasets/${datasetId}/glossary`),
			)
			expect(getEmpty.status).toBe(200)
			expect(await getEmpty.json()).toEqual({ glossary: null })

			const put404 = await router.fetch(
				new Request('http://localhost/api/stt/datasets/missing-suite/glossary', {
					method: 'PUT',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ terms: ['Alpha'] }),
				}),
			)
			expect(put404.status).toBe(404)

			const putBadJson = await router.fetch(
				new Request(`http://localhost/api/stt/datasets/${datasetId}/glossary`, {
					method: 'PUT',
					headers: { 'Content-Type': 'application/json' },
					body: '{bad json',
				}),
			)
			expect(putBadJson.status).toBe(400)

			const putEmptyTerms = await router.fetch(
				new Request(`http://localhost/api/stt/datasets/${datasetId}/glossary`, {
					method: 'PUT',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ terms: [] }),
				}),
			)
			expect(putEmptyTerms.status).toBe(200)
			expect(await putEmptyTerms.json()).toEqual({ glossary: null })

			const putCsvTerms = await router.fetch(
				new Request(`http://localhost/api/stt/datasets/${datasetId}/glossary`, {
					method: 'PUT',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ terms: 'OneDrive, Han-Yi' }),
				}),
			)
			expect(putCsvTerms.status).toBe(200)

			const putOk = await router.fetch(
				new Request(`http://localhost/api/stt/datasets/${datasetId}/glossary`, {
					method: 'PUT',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						terms: ['OneDrive', 'Han-Yi', 'MSAI'],
						summary: 'Curated enterprise meeting terms.',
					}),
				}),
			)
			expect(putOk.status).toBe(200)
			const putBody = (await putOk.json()) as {
				glossary: { terms: string[]; source: string }
			}
			expect(putBody.glossary.terms).toEqual(['OneDrive', 'Han-Yi', 'MSAI'])
			expect(putBody.glossary.source).toBe('manual')

			// Enriched catalog returns glossary
			const catalogRes = await router.fetch(new Request('http://localhost/api/stt/datasets'))
			const catalogBody = (await catalogRes.json()) as {
				datasets: Array<{
					datasetId: string
					glossary?: { terms: string[] } | null
				}>
			}
			expect(catalogBody.datasets.find((d) => d.datasetId === datasetId)?.glossary?.terms).toEqual([
				'OneDrive',
				'Han-Yi',
				'MSAI',
			])

			// Extract 404 + 200 mock extract
			const ext404 = await router.fetch(
				new Request('http://localhost/api/stt/datasets/missing-suite/glossary/extract', {
					method: 'POST',
				}),
			)
			expect(ext404.status).toBe(404)

			const extOk = await router.fetch(
				new Request(`http://localhost/api/stt/datasets/${datasetId}/glossary/extract`, {
					method: 'POST',
				}),
			)
			expect(extOk.status).toBe(200)
			const extBody = (await extOk.json()) as {
				glossary: { source: string; terms: string[] }
			}
			expect(extBody.glossary.source).toBe('ai')
			expect(extBody.glossary.terms.length).toBeGreaterThan(0)

			// DELETE glossary
			const del1 = await router.fetch(
				new Request(`http://localhost/api/stt/datasets/${datasetId}/glossary`, {
					method: 'DELETE',
				}),
			)
			expect(del1.status).toBe(200)
			expect(await del1.json()).toEqual({ datasetId, deleted: true })

			const del2 = await router.fetch(
				new Request(`http://localhost/api/stt/datasets/${datasetId}/glossary`, {
					method: 'DELETE',
				}),
			)
			expect(await del2.json()).toEqual({ datasetId, deleted: false })
		} finally {
			router.close()
		}
	})

	test('CLI supports suite-glossary extract/set/get/clear and run --use-suite-glossary', async () => {
		const { dir, datasetId } = seedGlossaryWorkspace(true)
		const execCli = async (args: string[]): Promise<string> => {
			const lines: string[] = []
			await runSpeedoCli(args, {
				dataDir: dir,
				builtinSuitesDir: join(dir, 'datasets'),
				env: { SPEEDO_MOCK_PROVIDERS: '1', GEMINI_API_KEY: 'unit-key' },
				write: (s) => lines.push(s),
			})
			return lines.join('\n')
		}

		// Missing id validation
		await expect(execCli(['suite-glossary'])).rejects.toThrow(/datasetId/i)

		// Empty text view
		const emptyView = await execCli(['suite-glossary', datasetId])
		expect(emptyView).toContain('(no glossary)')

		// AI extract (mock mode)
		const extOut = await execCli(['suite-glossary', datasetId, '--extract', '--json'])
		const extJson = JSON.parse(extOut) as {
			glossary: { source: string; terms: string[] }
		}
		expect(extJson.glossary.source).toBe('ai')
		expect(extJson.glossary.terms.length).toBeGreaterThan(0)

		// Empty --set clears glossary cleanly
		const emptySetOut = await execCli(['suite-glossary', datasetId, '--set', '', '--json'])
		expect(JSON.parse(emptySetOut)).toEqual({ datasetId, glossary: null })

		// Manual set + text display
		const setOut = await execCli([
			'suite-glossary',
			datasetId,
			'--set',
			'OneDrive,Han-Yi,SRPV2',
			'--summary',
			'Teams meeting nouns',
			'--json',
		])
		const setJson = JSON.parse(setOut) as {
			glossary: { terms: string[]; summary: string }
		}
		expect(setJson.glossary.terms).toEqual(['OneDrive', 'Han-Yi', 'SRPV2'])

		const textView = await execCli(['suite-glossary', datasetId])
		expect(textView).toContain('OneDrive')
		expect(textView).toContain('Teams meeting nouns')

		// Run with --use-suite-glossary only
		const runGlossOut = await execCli([
			'run',
			'--dataset',
			datasetId,
			'--provider',
			'mock',
			'--use-suite-glossary',
			'--json',
		])
		const runGlossJson = JSON.parse(runGlossOut) as {
			run: { invokeConfig: { hotwords?: string[]; hotwordSource?: string } }
		}
		expect(runGlossJson.run.invokeConfig.hotwordSource).toBe('suite_glossary')
		expect(runGlossJson.run.invokeConfig.hotwords).toEqual(['OneDrive', 'Han-Yi', 'SRPV2'])

		// Run with --use-suite-glossary + custom --hotwords
		const runCombinedOut = await execCli([
			'run',
			'--dataset',
			datasetId,
			'--provider',
			'mock',
			'--use-suite-glossary',
			'--hotwords',
			'ExtraTerm,OneDrive',
			'--json',
		])
		const runCombinedJson = JSON.parse(runCombinedOut) as {
			run: { invokeConfig: { hotwords?: string[]; hotwordSource?: string } }
		}
		expect(runCombinedJson.run.invokeConfig.hotwordSource).toBe('suite_glossary+custom')
		expect(runCombinedJson.run.invokeConfig.hotwords).toEqual([
			'OneDrive',
			'Han-Yi',
			'SRPV2',
			'ExtraTerm',
		])

		// Clear glossary
		const clearedOut = await execCli(['suite-glossary', datasetId, '--clear', '--json'])
		expect(JSON.parse(clearedOut)).toEqual({ datasetId, glossary: null })

		// Running --use-suite-glossary when no glossary exists gracefully runs as baseline (no hotwords)
		const runNoGlossOut = await execCli([
			'run',
			'--dataset',
			datasetId,
			'--provider',
			'mock',
			'--use-suite-glossary',
			'--json',
		])
		const runNoGlossJson = JSON.parse(runNoGlossOut) as {
			run: { invokeConfig: { hotwords?: string[]; hotwordSource?: string } }
		}
		expect(runNoGlossJson.run.invokeConfig.hotwords).toBeUndefined()
		expect(runNoGlossJson.run.invokeConfig.hotwordSource).toBeUndefined()

		// --hotwords-file supports {terms}, JSON array, and line-delimited text, and fails closed on capacity/capability
		const hwJsonPath = join(dir, 'vocab_obj.json')
		writeFileSync(hwJsonPath, JSON.stringify({ terms: ['CoWoS-L', 'NVLink72'] }))
		const runHwFileOut = await execCli([
			'run',
			'--dataset',
			datasetId,
			'--provider',
			'mock',
			'--hotwords-file',
			hwJsonPath,
			'--json',
		])
		const runHwFileJson = JSON.parse(runHwFileOut) as {
			run: { invokeConfig: { hotwords?: string[]; hotwordSource?: string } }
		}
		expect(runHwFileJson.run.invokeConfig.hotwords).toEqual(['CoWoS-L', 'NVLink72'])
		expect(runHwFileJson.run.invokeConfig.hotwordSource).toBe('custom')

		const hwTxtPath = join(dir, 'vocab.txt')
		writeFileSync(hwTxtPath, '# comment\nSoIC-X\nHBM3E\n')
		const runHwTxtOut = await execCli([
			'run',
			'--dataset',
			datasetId,
			'--provider',
			'mock',
			'--hotwords-file',
			hwTxtPath,
			'--json',
		])
		expect(
			(
				JSON.parse(runHwTxtOut) as {
					run: { invokeConfig: { hotwords?: string[] } }
				}
			).run.invokeConfig.hotwords,
		).toEqual(['SoIC-X', 'HBM3E'])

		await expect(
			execCli([
				'run',
				'--dataset',
				datasetId,
				'--provider',
				'cohere-transcribe-2',
				'--hotwords-file',
				hwJsonPath,
			]),
		).rejects.toThrow(/does not support contextual hotword biasing/i)

		const hw250Path = join(dir, 'vocab_250.json')
		writeFileSync(hw250Path, JSON.stringify(Array.from({ length: 250 }, (_, i) => `Term_${i}`)))
		await expect(
			runSpeedoCli(
				['run', '--dataset', datasetId, '--provider', 'azure-mai-2', '--hotwords-file', hw250Path],
				{
					dataDir: dir,
					builtinSuitesDir: join(dir, 'datasets'),
					env: {
						LARKY_MAI_BASE_URL: 'https://larky.example.com/mai',
						LARKY_API_KEY: 'lky_unit_key',
					},
					write: () => {},
				},
			),
		).rejects.toThrow(/exceeds provider 'azure-mai-2' capacity \(200\)/i)
	})

	test('versioned glossary.json sync, 1000-term DB capacity, linter, and CLI flags work end-to-end', async () => {
		const { dir, datasetId } = seedGlossaryWorkspace(true)
		const dsDir = join(dir, 'datasets', datasetId)

		expect(hasCombiningDiacritic('Rodríguez')).toBe(true)
		expect(hasCombiningDiacritic('OneDrive')).toBe(false)

		const normalized = normalizeGlossaryEntries([
			{ term: 'SRPV2', tier: 'P2', category: 'acronym' },
			{ term: 'Han-Yi', tier: 'P0', category: 'person', rationale: 'recurring host' },
			{ term: 'han-yi', tier: 'P1', category: 'person' },
			{ term: 'OneDrive', tier: 'P1', category: 'product' },
		])
		expect(normalized.map((e) => e.term)).toEqual(['Han-Yi', 'OneDrive', 'SRPV2'])

		const parsedObj = parseHotwordsInputFile(
			JSON.stringify({
				version: '2.0.0',
				summary: 'Structured draft',
				entries: [
					{ term: 'SRPV2', tier: 'P1', category: 'acronym' },
					{ term: 'Han-Yi', tier: 'P0', category: 'person' },
				],
			}),
		)
		expect(parsedObj.terms).toEqual(['Han-Yi', 'SRPV2'])
		expect(parsedObj.version).toBe('2.0.0')
		expect(parseHotwordsInputFile('')).toEqual({ terms: [] })

		// 1,000-term DB capacity (raised from 200)
		const evalDb = new EvalDatabase(join(dir, 'eval.sqlite'))
		try {
			const many = Array.from({ length: 1050 }, (_, i) => `DomainTerm${i}`)
			const stored = evalDb.upsertDatasetGlossary({
				datasetId,
				terms: many,
				source: 'manual',
				summary: '1000 cap check',
			})
			expect(stored.terms.length).toBe(1000)

			// Write and sync glossary.json from disk
			const writtenPath = writeSuiteGlossaryFile(dsDir, {
				schemaVersion: '1.0',
				datasetId,
				version: '1.1.0',
				source: 'manual',
				summary: 'Curated meeting nouns',
				updatedAt: '2026-12-26T00:00:00Z',
				terms: ['Han-Yi', 'OneDrive', 'SRPV2', 'MSAI'],
				entries: [
					{ term: 'Han-Yi', tier: 'P0', category: 'person' },
					{ term: 'OneDrive', tier: 'P0', category: 'product' },
					{ term: 'SRPV2', tier: 'P1', category: 'acronym' },
					{ term: 'MSAI', tier: 'P1', category: 'organization' },
				],
			})
			expect(writtenPath.endsWith(SUITE_GLOSSARY_FILENAME)).toBe(true)
			const loaded = loadSuiteGlossaryFile(dsDir)
			expect(loaded?.terms).toEqual(['Han-Yi', 'OneDrive', 'SRPV2', 'MSAI'])
			expect(loaded?.version).toBe('1.1.0')

			const synced = syncSuiteGlossaryFromDisk(datasetId, dsDir, evalDb)
			expect(synced?.terms).toEqual(['Han-Yi', 'OneDrive', 'SRPV2', 'MSAI'])
			// Second sync is idempotent
			const syncedCount = syncAllSuiteGlossariesFromDisk(new Map([[datasetId, dsDir]]), evalDb)
			expect(syncedCount).toBe(0)
		} finally {
			evalDb.close()
		}

		// Linter checks errors and warnings thoroughly
		const lintSamples: ManifestSample[] = [
			makeSample({
				sampleId: 'l1',
				slice: 'slice_a',
				text: 'We asked Han-Yi about F I C O and Chase Sapphire Reserve.',
				entities: ['Han-Yi', 'F I C O', 'Chase Sapphire Reserve'],
			}),
			makeSample({
				sampleId: 'l2',
				slice: 'slice_a',
				text: 'Reviewing José Rodríguez notes on 中文术语.',
				entities: ['中文术语'],
			}),
			...Array.from({ length: 5 }, (_, i) =>
				makeSample({
					sampleId: `empty_${i}`,
					slice: 'uncovered_slice',
					text: 'Plain sentence with no entities.',
				}),
			),
		]
		const lintRep = lintSuiteGlossary({
			terms: [
				'Han-Yi',
				'han-yi',
				' ',
				'bug',
				'QX',
				'Hello, world!',
				'FICO',
				'Chase',
				'Chase Sapphire Reserve',
				'Rodríguez',
				'中文术语',
				'GhostTerm',
			],
			samples: lintSamples,
			maxTerms: 10,
		})
		expect(lintRep.ok).toBe(false)
		expect(lintRep.errors.map((e) => e.code)).toEqual(
			expect.arrayContaining([
				'over_capacity',
				'duplicate_term',
				'empty_term',
				'banned_generic',
				'short_latin_term',
				'sentence_fragment',
			]),
		)
		expect(lintRep.warnings.map((w) => w.code)).toEqual(
			expect.arrayContaining([
				'diacritic_term',
				'substring_overlap',
				'zero_hit',
				'spaced_acronym_only',
				'uncovered_slice',
			]),
		)
		expect(lintRep.entityRecallPct).toBe(100)

		// CLI --from-file, --lint, --sync --all, --write-file
		const execCli = async (args: string[]): Promise<string> => {
			const lines: string[] = []
			await runSpeedoCli(args, {
				dataDir: dir,
				builtinSuitesDir: join(dir, 'datasets'),
				env: { SPEEDO_MOCK_PROVIDERS: '1', GEMINI_API_KEY: 'unit-key' },
				write: (s) => lines.push(s),
			})
			return lines.join('\n')
		}

		const draftPath = join(dir, 'draft_glossary.json')
		writeFileSync(
			draftPath,
			JSON.stringify({
				version: '2.0.0',
				summary: 'Draft curated terms',
				entries: [
					{ term: 'Han-Yi', tier: 'P0', category: 'person' },
					{ term: 'OneDrive', tier: 'P0', category: 'product' },
					{ term: 'SRPV2', tier: 'P1', category: 'acronym' },
				],
			}),
		)
		const lintCliOut = await execCli([
			'suite-glossary',
			datasetId,
			'--from-file',
			draftPath,
			'--lint',
			'--json',
		])
		const lintCliJson = JSON.parse(lintCliOut) as { report: { ok: boolean; hitTermCount: number } }
		expect(lintCliJson.report.ok).toBe(true)
		expect(lintCliJson.report.hitTermCount).toBe(3)

		const importOut = await execCli([
			'suite-glossary',
			datasetId,
			'--from-file',
			draftPath,
			'--json',
		])
		const importJson = JSON.parse(importOut) as { glossary: { terms: string[] } }
		expect(importJson.glossary.terms).toEqual(['Han-Yi', 'OneDrive', 'SRPV2'])
		expect(loadSuiteGlossaryFile(dsDir)?.version).toBe('2.0.0')

		const syncAllOut = await execCli(['suite-glossary', '--sync', '--all', '--json'])
		expect(JSON.parse(syncAllOut)).toEqual({ syncedCount: 0 })

		const setWriteOut = await execCli([
			'suite-glossary',
			datasetId,
			'--set',
			'OneDrive,MSAI',
			'--write-file',
			'--json',
		])
		expect((JSON.parse(setWriteOut) as { glossary: { terms: string[] } }).glossary.terms).toEqual([
			'OneDrive',
			'MSAI',
		])
		expect(loadSuiteGlossaryFile(dsDir)?.terms).toEqual(['OneDrive', 'MSAI'])
	})
})
