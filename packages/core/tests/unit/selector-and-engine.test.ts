import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { BatchTraceFile, DatasetCard, ManifestSample } from '@speedo/shared'

import {
	AppSettingsStore,
	DeterministicMockAdapter,
	EvalDatabase,
	executeEvaluationRun,
	loadDatasetBundle,
	loadDatasetCatalog,
	LoopLagProbe,
	rescoreExistingRun,
	scoreRunFromTraces,
	selectDatasetSamples,
} from '../../src/index.ts'

const cleanupDirs: string[] = []

afterEach(() => {
	for (;;) {
		const d = cleanupDirs.pop()
		if (!d) break
		rmSync(d, { recursive: true, force: true })
	}
})

function makeTinyWav(durationMs = 80, sampleRate = 16000): Uint8Array {
	const samples = Math.floor((sampleRate * durationMs) / 1000)
	const dataBytes = samples * 2
	const buf = new ArrayBuffer(44 + dataBytes)
	const view = new DataView(buf)
	const u8 = new Uint8Array(buf)
	const put = (off: number, str: string) => {
		for (let i = 0; i < str.length; i++) u8[off + i] = str.charCodeAt(i)
	}
	put(0, 'RIFF')
	view.setUint32(4, 36 + dataBytes, true)
	put(8, 'WAVE')
	put(12, 'fmt ')
	view.setUint32(16, 16, true)
	view.setUint16(20, 1, true)
	view.setUint16(22, 1, true)
	view.setUint32(24, sampleRate, true)
	view.setUint32(28, sampleRate * 2, true)
	view.setUint16(32, 2, true)
	view.setUint16(34, 16, true)
	put(36, 'data')
	view.setUint32(40, dataBytes, true)
	return u8
}

function seedMultiSliceFixture(root: string): string {
	const datasetsRoot = join(root, 'datasets')
	const dsDir = join(datasetsRoot, 'multi-v1.0')
	const wav = makeTinyWav(80, 16000)
	const sha = createHash('sha256').update(wav).digest('hex')
	const rel = `audio/${sha.slice(0, 2)}/${sha}.wav`
	mkdirSync(join(dsDir, 'audio', sha.slice(0, 2)), { recursive: true })
	writeFileSync(join(dsDir, rel), wav)

	const samples: ManifestSample[] = [
		{
			sampleId: 'en_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: rel,
				sha256: sha,
				durationMs: 80,
				sampleRate: 16000,
				speechOnsetMs: 10,
				speechOffsetMs: 70,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Hello world.',
				refSpoken: 'hello world',
				entities: ['world'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [
				{ unit: 'hello', startMs: 10, endMs: 40 },
				{ unit: 'world', startMs: 40, endMs: 70 },
			],
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'librispeech_clean',
				domain: 'book',
				acoustic: 'clean',
				phenomena: ['mfa_word_timestamps'],
				speakerId: 's1',
				source: 'u',
				hasWordAlignments: true,
			},
		},
		{
			sampleId: 'zh_01',
			tier: 'tier1_golden',
			audio: {
				relativePath: rel,
				sha256: sha,
				durationMs: 80,
				sampleRate: 16000,
				speechOnsetMs: 10,
				speechOffsetMs: 70,
			},
			groundTruth: {
				language: 'zh',
				refFormatted: '2026年营收增长100%。',
				refSpoken: '二零二六年营收增长百分之一百',
				entities: ['营收'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'entity_and_itn',
				subslice: 'zh_named_entity',
				domain: 'finance',
				acoustic: 'farfield',
				phenomena: ['named_entities'],
				speakerId: 's2',
				source: 'u',
				hasWordAlignments: false,
			},
		},
		{
			sampleId: 'sil_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: rel,
				sha256: sha,
				durationMs: 80,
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
				domain: 'adversarial',
				acoustic: 'silence',
				phenomena: ['hallucination_guard'],
				speakerId: '__fixture__',
				source: 'u',
				hasWordAlignments: false,
			},
		},
	]

	const manifestText = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifestText)
	const mSha = createHash('sha256').update(manifestText).digest('hex')
	const card: DatasetCard = {
		datasetId: 'multi-v1.0',
		name: 'Multi Slice Unit Suite',
		version: '1.0.0',
		description: 'Unit fixture',
		manifestFile: 'manifest.jsonl',
		manifestSha256: mSha,
		sampleCount: 3,
		speechSampleCount: 2,
		nonSpeechCount: 1,
		mfaWordAlignedSamples: 1,
		totalDurationMs: 240,
		audioFormat: '16000Hz_16bit_mono_pcm_wav',
		alignerInfo: 'unit',
		tierBreakdown: { tier0_smoke: 2, tier1_golden: 1 },
		sliceBreakdown: { en_mfa_latency: 1, entity_and_itn: 1, redline_and_longform: 1 },
		languageBreakdown: { en: 1, zh: 1, none: 1 },
		createdAt: new Date().toISOString(),
	}
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card))
	return datasetsRoot
}

describe('Dataset Catalog, Granular Selector & Guardrail Isolation', () => {
	test('discovers unindexed dataset folders and filters across tiers, slices, phenomena, and limits', () => {
		const root = mkdtempSync(join(tmpdir(), 'speedo-unit-'))
		cleanupDirs.push(root)
		const datasetsRoot = seedMultiSliceFixture(root)

		const catalog = loadDatasetCatalog(datasetsRoot)
		expect(catalog.datasets.map((d) => d.datasetId)).toEqual(['multi-v1.0'])

		const bundle = loadDatasetBundle(datasetsRoot, 'multi-v1.0')
		expect(
			selectDatasetSamples(bundle, {
				datasetId: 'multi-v1.0',
				tiers: ['tier1_golden'],
				phenomena: ['named_entities'],
			}).samples.map((s) => s.sampleId),
		).toEqual(['zh_01'])

		expect(
			selectDatasetSamples(bundle, {
				datasetId: 'multi-v1.0',
				fixtureMode: 'only',
			}).samples.map((s) => s.sampleId),
		).toEqual(['sil_01'])

		expect(
			selectDatasetSamples(bundle, {
				datasetId: 'multi-v1.0',
				limitPerSlice: 1,
				maxSamples: 2,
			}).samples.length,
		).toBe(2)
	})

	test('isolates timeout/error failures from MER denominator and flags non-speech false emissions', () => {
		const root = mkdtempSync(join(tmpdir(), 'speedo-score-'))
		cleanupDirs.push(root)
		const datasetsRoot = seedMultiSliceFixture(root)
		const bundle = loadDatasetBundle(datasetsRoot, 'multi-v1.0')
		const traceDir = join(root, 'traces')
		mkdirSync(traceDir, { recursive: true })

		const traces: BatchTraceFile[] = [
			{
				kind: 'batch_trace',
				sampleId: 'en_01',
				startedAtIso: new Date().toISOString(),
				wallElapsedMs: 40,
				callStatus: 'ok',
				output: { text: 'Hello world.', engineReportedDecodeMs: 20, rawPayload: {} },
			},
			{
				kind: 'batch_trace',
				sampleId: 'zh_01',
				startedAtIso: new Date().toISOString(),
				wallElapsedMs: 90,
				callStatus: 'timeout',
				errorMessage: 'Request timed out',
			},
			{
				kind: 'batch_trace',
				sampleId: 'sil_01',
				startedAtIso: new Date().toISOString(),
				wallElapsedMs: 30,
				callStatus: 'ok',
				output: { text: 'Subtitles by community', rawPayload: {} },
			},
		]
		for (const t of traces) {
			writeFileSync(join(traceDir, `${t.sampleId}.batch.json`), JSON.stringify(t))
		}

		const scored = scoreRunFromTraces({
			runId: 'run_guardrail',
			mode: 'batch',
			traceDir,
			samples: bundle.samples,
			capabilities: {
				supportsBatch: true,
				supportsStreaming: false,
				supportsPartials: false,
				supportsDiarization: false,
				supportsWordTimestamps: false,
				supportsContextualBiasing: false,
				outputsFormattedText: true,
				itnToggleable: false,
				supportsCleanMode: false,
				supportsCodeSwitching: true,
				supportsAutoLid: true,
				supportedSampleRates: [16000],
			},
			batchWallMs: 100,
		})

		const all = scored.sliceAggregates.find((a) => a.sliceKey === 'ALL')
		// zh_01 timed out -> must go to failureRate (1/3), NOT counted as 100% deletion in normMer!
		expect(all?.failureRate).toBeCloseTo(1 / 3, 5)
		expect(all?.normMer).toBe(0)
		// sil_01 emitted hallucinated text -> falseEmissionRate = 1.0 (100%)
		expect(all?.falseEmissionRate).toBe(1)
		expect(all?.rtfxEngine).toBeCloseTo(80 / 20, 5)
	})

	test('imports MAI settings from an isolated roso SQLite file, runs LoopLagProbe, and handles mock failures', async () => {
		const root = mkdtempSync(join(tmpdir(), 'speedo-roso-'))
		cleanupDirs.push(root)

		const fakeRosoPath = join(root, 'fake-roso.sqlite')
		const rdb = new Database(fakeRosoPath)
		rdb.run(
			'CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL)',
		)
		rdb.query('INSERT INTO app_settings VALUES (?, ?, ?)').run(
			'primary',
			JSON.stringify({
				stt: {
					maiBaseUrl: 'https://larky.example.com/mai',
					maiApiKey: 'lky_roso_secret',
					fastModel: 'MAI-Transcribe-2.5',
					streamingDeployment: 'mai-transcribe-2-streaming',
				},
			}),
			new Date().toISOString(),
		)
		rdb.close()

		const store = new AppSettingsStore(join(root, 'app.sqlite'), {})
		expect(store.syncAzureMaiFromRoso(fakeRosoPath)).toBe(true)
		expect(store.get().azureMai.baseUrl).toBe('https://larky.example.com/mai')
		expect(store.get().azureMai.apiKey).toBe('lky_roso_secret')
		store.close()

		const probe = new LoopLagProbe(2)
		probe.start()
		await Bun.sleep(12)
		const lagReport = probe.stop()
		expect(lagReport.sampleCount).toBeGreaterThan(0)

		const datasetsRoot = seedMultiSliceFixture(root)
		const evalDb = new EvalDatabase(join(root, 'eval.sqlite'))
		try {
			const adapter = new DeterministicMockAdapter({
				behaviors: {
					en_01: { batchText: 'Hello world.' },
					zh_01: { failMode: 'error' },
					sil_01: { batchText: '' },
				},
			})
			const res = await executeEvaluationRun({
				datasetsRoot,
				runsRoot: join(root, 'runs'),
				evalDb,
				adapter,
				mode: 'batch',
				selector: { datasetId: 'multi-v1.0' },
			})
			expect(evalDb.listRuns().length).toBe(1)
			const rescored = rescoreExistingRun({ datasetsRoot, evalDb, runId: res.run.runId })
			expect(rescored.sampleScores.find((s) => s.sampleId === 'zh_01')?.callStatus).toBe('error')
		} finally {
			evalDb.close()
		}
	})
})
