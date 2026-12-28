import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DatasetCard, DatasetCatalog, ManifestSample } from '@speedo/shared'

import {
	AppSettingsStore,
	buildCanonicalPcm16MonoWav,
	createSpeedoRouter,
	DeterministicMockAdapter,
	EvalDatabase,
	executeEvaluationRun,
	maskLarkyApiKey,
} from '../../src/index.ts'

const cleanupDirs: string[] = []

afterEach(() => {
	for (;;) {
		const dir = cleanupDirs.pop()
		if (!dir) break
		rmSync(dir, { recursive: true, force: true })
	}
})

function makeToneWav(durationMs = 80, sampleRate: 8000 | 16000 = 16000): Uint8Array {
	const frames = Math.floor((sampleRate * durationMs) / 1000)
	const pcm = new Uint8Array(frames * 2)
	const view = new DataView(pcm.buffer)
	for (let i = 0; i < frames; i++) {
		view.setInt16(i * 2, Math.round(Math.sin((2 * Math.PI * 330 * i) / sampleRate) * 4000), true)
	}
	return buildCanonicalPcm16MonoWav(pcm, sampleRate)
}

function seedIsolatedWorkspace(): {
	dir: string
	staticDir: string
	datasetId: string
	wav: Uint8Array
} {
	const dir = mkdtempSync(join(tmpdir(), 'speedo-router-unit-'))
	cleanupDirs.push(dir)

	const staticDir = join(dir, 'static')
	mkdirSync(join(staticDir, 'assets'), { recursive: true })
	writeFileSync(join(staticDir, 'index.html'), '<!doctype html><div id="root"></div>')
	writeFileSync(join(staticDir, 'assets', 'app.js'), 'console.log("ok")')

	const datasetId = 'unit-ds-v1'
	const dsDir = join(dir, 'datasets', datasetId)
	const audioDir = join(dsDir, 'audio')
	mkdirSync(audioDir, { recursive: true })

	const wav = makeToneWav(80, 16000)
	writeFileSync(join(audioDir, 'u1.wav'), wav)
	writeFileSync(join(audioDir, 'u2.wav'), wav)
	const sha = createHash('sha256').update(wav).digest('hex')

	const samples: ManifestSample[] = [
		{
			sampleId: 'u1',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/u1.wav',
				sha256: sha,
				durationMs: 80,
				sampleRate: 16000,
				speechOnsetMs: 10,
				speechOffsetMs: 70,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Hello Speedo world.',
				refSpoken: 'hello speedo world',
				entities: ['Speedo'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [
				{ unit: 'hello', startMs: 10, endMs: 30 },
				{ unit: 'speedo', startMs: 30, endMs: 50 },
				{ unit: 'world', startMs: 50, endMs: 70 },
			],
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'librispeech_clean',
				domain: 'tech',
				acoustic: 'clean',
				phenomena: ['entity'],
				speakerId: 'spk_1',
				source: 'unit',
				hasWordAlignments: true,
			},
		},
		{
			sampleId: 'u2',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/u2.wav',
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
				domain: 'synthetic',
				acoustic: 'silence',
				phenomena: ['silence'],
				speakerId: 'sys',
				source: 'unit',
				hasWordAlignments: false,
			},
		},
	]

	const manifest = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifest)
	const manifestSha256 = createHash('sha256').update(manifest).digest('hex')

	const card: DatasetCard = {
		datasetId,
		name: 'Unit Router Dataset',
		version: '1.0',
		description: 'Unit fixture',
		manifestFile: 'manifest.jsonl',
		manifestSha256,
		sampleCount: 2,
		speechSampleCount: 1,
		nonSpeechCount: 1,
		mfaWordAlignedSamples: 1,
		totalDurationMs: 160,
		audioFormat: '16kHz PCM16 Mono WAV',
		alignerInfo: 'unit',
		tierBreakdown: { tier0_smoke: 2 },
		sliceBreakdown: { en_mfa_latency: 1, redline_and_longform: 1 },
		languageBreakdown: { en: 1, none: 1 },
		createdAt: new Date().toISOString(),
	}
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card, null, 2))

	const catalog: DatasetCatalog = {
		schemaVersion: '1.0',
		updatedAt: new Date().toISOString(),
		datasets: [
			{
				datasetId,
				name: card.name,
				version: card.version,
				relativeDir: datasetId,
				manifestSha256,
				sampleCount: 2,
				speechSampleCount: 1,
				nonSpeechCount: 1,
				mfaWordAlignedSamples: 1,
				totalDurationMs: 160,
				tiers: card.tierBreakdown,
				slices: card.sliceBreakdown,
				languages: card.languageBreakdown,
				createdAt: card.createdAt,
			},
		],
	}
	writeFileSync(join(dir, 'datasets', 'catalog.json'), JSON.stringify(catalog, null, 2))
	return { dir, staticDir, datasetId, wav }
}

describe('AppSettingsStore & EvalDatabase Persistence Unit', () => {
	test('preserves masked Larky key on save, rejects SSRF gateway URLs, handles missing roso DB, and manages EvalDatabase entities', () => {
		const dir = mkdtempSync(join(tmpdir(), 'speedo-db-unit-'))
		cleanupDirs.push(dir)

		const store = new AppSettingsStore(join(dir, 'app.sqlite'), {
			LARKY_MAI_BASE_URL: 'https://larky.example.com/mai',
			LARKY_API_KEY: 'lky_test_secret_value',
		})
		const masked = maskLarkyApiKey('lky_test_secret_value')
		expect(maskLarkyApiKey('')).toBe('')
		expect(maskLarkyApiKey('short')).toBe('sh****')
		expect(masked).toBe('lky_test****')

		expect(store.get().localWhisper.baseUrl).toBe('http://127.0.0.1:37070/v1')
		expect(store.get().localEngines['qwen3-asr']?.baseUrl).toBe('http://127.0.0.1:37070/v1')
		expect(store.get().localEngines['cohere-transcribe-2']?.baseUrl).toBe(
			'http://127.0.0.1:37070/v1',
		)
		expect(store.get().localEngines['cohere-transcribe-2-nano']?.baseUrl).toBe(
			'http://127.0.0.1:37070/v1',
		)

		store.update({
			azureMai: {
				apiKey: masked,
				fastModel: 'MAI-Transcribe-2.5',
				mai2Model: 'MAI-Transcribe-2',
			},
			gemini: { apiKey: 'saved-gemini-key', flashModel: 'gemini-2.5-flash' },
			localWhisper: { baseUrl: 'http://127.0.0.1:37070/v1/' },
			localEngines: {
				'qwen3-asr': { baseUrl: 'http://127.0.0.1:37070/v1/', model: 'qwen3-asr-0.6b' },
			},
			magpie: { baseUrl: 'http://127.0.0.1:3425/v1/', apiKey: 'new-key' },
		})
		expect(store.get().azureMai.apiKey).toBe('lky_test_secret_value')
		expect(store.getRedacted().azureMai.hasApiKey).toBe(true)
		expect(store.getRedacted().azureMai.apiKeyMasked).toBe('lky_test****')
		expect(store.getRedacted().azureMai.keySource).toBe('settings')
		expect(() => store.update({ azureMai: { baseUrl: 'http://169.254.169.254/latest' } })).toThrow(
			/Invalid Larky MAI gateway URL/,
		)
		expect(store.get().localEngines['qwen3-asr']).toEqual({
			baseUrl: 'http://127.0.0.1:37070/v1',
			model: 'qwen3-asr-0.6b',
		})
		expect(store.getRedacted().gemini.keySource).toBe('settings')
		expect(store.getRedacted().magpie.hasApiKey).toBe(true)
		store.update({ gemini: { apiKey: '' } })
		expect(store.get().gemini.apiKey).toBe('saved-gemini-key')
		expect(store.syncAzureMaiFromRoso(join(dir, 'missing-roso.sqlite'))).toBe(false)

		const corruptRoso = join(dir, 'corrupt-roso.sqlite')
		writeFileSync(corruptRoso, 'not-a-sqlite-db')
		expect(store.syncAzureMaiFromRoso(corruptRoso)).toBe(false)

		const malformedDir = join(dir, 'malformed-roso')
		mkdirSync(malformedDir, { recursive: true })
		const malformedDbPath = join(malformedDir, 'app.sqlite')
		const malformedDb = new Database(malformedDbPath)
		malformedDb.run('CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT)')
		malformedDb.run("INSERT INTO app_settings (key, value_json) VALUES ('primary', '{bad-json')")
		malformedDb.close()
		expect(store.syncAzureMaiFromRoso(malformedDbPath)).toBe(false)

		const roDir = join(dir, 'wal-readonly-roso')
		mkdirSync(roDir, { recursive: true })
		const walRosoPath = join(roDir, 'app.sqlite')
		const walDb = new Database(walRosoPath)
		walDb.run('PRAGMA journal_mode = WAL')
		walDb.run('CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT)')
		walDb.query('INSERT INTO app_settings (key, value_json) VALUES (?, ?)').run(
			'primary',
			JSON.stringify({
				stt: { maiBaseUrl: 'https://larky.example.com/mai', maiApiKey: 'lky_wal_secret' },
			}),
		)
		walDb.close()
		chmodSync(roDir, 0o500)
		try {
			expect(store.syncAzureMaiFromRoso(walRosoPath)).toBe(true)
			expect(store.get().azureMai.apiKey).toBe('lky_wal_secret')
		} finally {
			chmodSync(roDir, 0o700)
		}

		// Force the -shm-less readonly-directory fallback path on both macOS and Linux.
		rmSync(`${walRosoPath}-shm`, { force: true })
		chmodSync(roDir, 0o500)
		try {
			expect(store.syncAzureMaiFromRoso(walRosoPath)).toBe(true)
			expect(store.get().azureMai.apiKey).toBe('lky_wal_secret')
		} finally {
			chmodSync(roDir, 0o700)
		}

		// Uncheckpointed WAL in a 0o500 dir with 0o400 files and no -shm must still sync latest frames.
		const unckptSrcDir = join(dir, 'wal-unckpt-src')
		const unckptRoDir = join(dir, 'wal-unckpt-ro')
		mkdirSync(unckptSrcDir, { recursive: true })
		mkdirSync(unckptRoDir, { recursive: true })
		const unckptSrcPath = join(unckptSrcDir, 'app.sqlite')
		const unckptDb = new Database(unckptSrcPath)
		unckptDb.run('PRAGMA journal_mode = WAL')
		unckptDb.run('CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT)')
		unckptDb.query('INSERT INTO app_settings (key, value_json) VALUES (?, ?)').run(
			'primary',
			JSON.stringify({
				stt: { maiBaseUrl: 'https://larky.example.com/mai', maiApiKey: 'lky_stale_secret' },
			}),
		)
		unckptDb.run('PRAGMA wal_checkpoint(TRUNCATE)')
		unckptDb.query('INSERT OR REPLACE INTO app_settings (key, value_json) VALUES (?, ?)').run(
			'primary',
			JSON.stringify({
				stt: { maiBaseUrl: 'https://larky.example.com/mai', maiApiKey: 'lky_unckpt_secret' },
			}),
		)
		const unckptRoPath = join(unckptRoDir, 'app.sqlite')
		copyFileSync(unckptSrcPath, unckptRoPath)
		copyFileSync(`${unckptSrcPath}-wal`, `${unckptRoPath}-wal`)
		unckptDb.close()
		chmodSync(unckptRoPath, 0o400)
		chmodSync(`${unckptRoPath}-wal`, 0o400)
		chmodSync(unckptRoDir, 0o500)
		try {
			expect(store.syncAzureMaiFromRoso(unckptRoPath)).toBe(true)
			expect(store.get().azureMai.apiKey).toBe('lky_unckpt_secret')
		} finally {
			chmodSync(unckptRoDir, 0o700)
			chmodSync(unckptRoPath, 0o600)
			chmodSync(`${unckptRoPath}-wal`, 0o600)
		}

		store.close()

		const reopened = new AppSettingsStore(join(dir, 'app.sqlite'), {})
		expect(reopened.get().azureMai.baseUrl).toBe('https://larky.example.com/mai')
		reopened.close()

		const evalDb = new EvalDatabase(join(dir, 'eval.sqlite'))
		expect(evalDb.getRun('missing')).toBeNull()
		expect(evalDb.getGroup('missing')).toBeNull()
		expect(evalDb.getAiEvaluation('missing')).toBeNull()
		expect(evalDb.getPlaygroundSession('missing')).toBeNull()
		expect(evalDb.listRuns()).toEqual([])
		expect(evalDb.listGroups()).toEqual([])
		expect(evalDb.listAiEvaluations()).toEqual([])
		expect(evalDb.listPlaygroundSessions()).toEqual([])
		expect(evalDb.listDatasetNotes()).toEqual({})
		const savedNote = evalDb.upsertDatasetNote('smoke-v1.0', '  Golden bilingual sanity check  ')
		expect(savedNote.note).toBe('Golden bilingual sanity check')
		expect(evalDb.listDatasetNotes()['smoke-v1.0']?.note).toBe('Golden bilingual sanity check')
		evalDb.close()
	})
})

describe('SpeedoRouter Unit Contract (In-Process Request/Response)', () => {
	test('serves datasets, selector previews, audio 200/HEAD/206/416, settings, and static fallback', async () => {
		const { dir, staticDir, datasetId } = seedIsolatedWorkspace()
		const router = createSpeedoRouter({
			dataDir: dir,
			builtinSuitesDir: join(dir, 'datasets'),
			staticDir,
			mockProviders: true,
			rosoDbPath: join(dir, 'missing-roso.sqlite'),
		})
		const call = (path: string, init?: RequestInit) =>
			router.fetch(new Request(`http://speedo.local${path}`, init))

		try {
			expect((await call('/api/live')).status).toBe(200)
			expect((await call('/api/overview')).status).toBe(404)
			expect((await call('/api/runs')).status).toBe(404)
			expect((await call('/api/datasets')).status).toBe(404)
			expect((await call('/api/suite-sources')).status).toBe(404)
			expect((await call('/api/playground')).status).toBe(404)

			const ov1 = await call('/api/stt/overview', { headers: { 'Accept-Encoding': 'gzip' } })
			expect(ov1.status).toBe(200)
			const ov2 = await call('/api/stt/overview', { headers: { 'Accept-Encoding': 'gzip' } })
			expect(ov2.status).toBe(200)
			expect(
				(await call('/api/stt/datasets', { headers: { 'Accept-Encoding': 'gzip' } })).status,
			).toBe(200)
			const dsSlicesRes = await call(`/api/stt/datasets/${datasetId}/slices`)
			expect(dsSlicesRes.status).toBe(200)
			expect((await call('/api/stt/datasets/bad..id/slices')).status).toBe(400)
			const dsDetailGzip = await call(`/api/stt/datasets/${datasetId}`, {
				headers: { 'Accept-Encoding': 'gzip' },
			})
			expect(dsDetailGzip.status).toBe(200)
			expect(dsDetailGzip.headers.get('content-encoding')).toBe('gzip')
			const dsDecompressed = JSON.parse(
				new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await dsDetailGzip.arrayBuffer()))),
			)
			expect(dsDecompressed.samples).toHaveLength(2)
			expect((await call('/api/stt/datasets/bad..id')).status).toBe(400)
			expect(
				(
					await call('/api/stt/datasets/bad..id/note', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ note: 'nope' }),
					})
				).status,
			).toBe(400)
			expect(
				(
					await call('/api/stt/datasets/missing-suite/note', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ note: 'nope' }),
					})
				).status,
			).toBe(404)
			const putNoteRes = await call(`/api/stt/datasets/${datasetId}/note`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ note: 'Team smoke annotation' }),
			})
			expect(putNoteRes.status).toBe(200)
			expect((await putNoteRes.json()).note).toBe('Team smoke annotation')
			const datasetsAfterNote = (await (await call('/api/stt/datasets')).json()) as {
				datasets: Array<{ datasetId: string; note?: string }>
			}
			expect(datasetsAfterNote.datasets.find((d) => d.datasetId === datasetId)?.note).toBe(
				'Team smoke annotation',
			)

			const previewRes = await call('/api/stt/datasets/preview-selector', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ datasetId }),
			})
			expect(previewRes.status).toBe(200)
			const previewJson = await previewRes.json()
			expect(previewJson.matchedCount).toBe(2)
			expect(previewJson.cases.length).toBe(2)
			expect(previewJson.minDurationMs).toBeGreaterThan(0)
			expect(previewJson.maxDurationMs).toBeGreaterThanOrEqual(previewJson.minDurationMs)
			expect(previewJson.avgDurationMs).toBeGreaterThan(0)
			expect(Object.keys(previewJson.sliceCounts).length).toBeGreaterThan(0)
			expect(Object.keys(previewJson.languageCounts).length).toBeGreaterThan(0)

			const emptyPreviewRes = await call('/api/stt/datasets/preview-selector', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ datasetId, sampleIds: ['nonexistent'] }),
			})
			expect(emptyPreviewRes.status).toBe(200)
			const emptyPreviewJson = await emptyPreviewRes.json()
			expect(emptyPreviewJson.matchedCount).toBe(0)
			expect(emptyPreviewJson.minDurationMs).toBe(0)
			expect(emptyPreviewJson.avgDurationMs).toBe(0)

			expect((await call(`/api/stt/datasets/${datasetId}/audio/u1`)).status).toBe(200)
			expect(
				(await call(`/api/stt/datasets/${datasetId}/audio/u1`, { method: 'HEAD' })).status,
			).toBe(200)
			expect(
				(
					await call(`/api/stt/datasets/${datasetId}/audio/u1`, {
						headers: { Range: 'bytes=-32' },
					})
				).status,
			).toBe(206)
			expect(
				(
					await call(`/api/stt/datasets/${datasetId}/audio/u1`, {
						headers: { Range: 'bytes=100-' },
					})
				).status,
			).toBe(206)
			expect(
				(
					await call(`/api/stt/datasets/${datasetId}/audio/u1`, {
						headers: { Range: 'bytes=-0' },
					})
				).status,
			).toBe(416)
			expect(
				(await call(`/api/stt/datasets/${datasetId}/audio/u1`, { headers: { Range: 'bytes=-' } }))
					.status,
			).toBe(416)
			expect(
				(
					await call(`/api/stt/datasets/${datasetId}/audio/u1`, {
						headers: { Range: 'bytes=invalid' },
					})
				).status,
			).toBe(416)
			expect(
				(
					await call(`/api/stt/datasets/${datasetId}/audio/u1`, {
						headers: { Range: 'bytes=50-10' },
					})
				).status,
			).toBe(416)
			expect((await call(`/api/stt/datasets/${datasetId}/audio/missing`)).status).toBe(404)

			expect((await call('/api/settings')).status).toBe(200)
			expect(
				(
					await call('/api/settings', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							azureMai: { baseUrl: 'http://169.254.169.254/latest' },
						}),
					})
				).status,
			).toBe(400)
			expect(
				(
					await call('/api/settings', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ azureMai: { fastModel: 'MAI-Transcribe-2.5' } }),
					})
				).status,
			).toBe(200)
			expect((await call('/api/settings/sync-roso', { method: 'POST' })).status).toBe(200)
			expect((await call('/api/stt/providers/mock/probe', { method: 'POST' })).status).toBe(200)
			expect((await call('/api/does-not-exist')).status).toBe(404)
			const rootRes = await call('/')
			expect(rootRes.status).toBe(200)
			expect(rootRes.headers.get('cache-control')).toBe('no-cache')
			expect((await call('/', { method: 'HEAD' })).status).toBe(200)

			const assetRes = await call('/assets/app.js')
			expect(assetRes.status).toBe(200)
			expect(assetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
			expect((await call('/assets/missing.js')).status).toBe(404)

			const spaRes = await call('/unknown-spa-route')
			expect(spaRes.status).toBe(200)
			expect(spaRes.headers.get('cache-control')).toBe('no-cache')
		} finally {
			router.close()
		}
	})

	test('manages run details, streaming traces, groups, compare, bad cases, audit, rescore, and AI evals', async () => {
		const { dir, staticDir, datasetId } = seedIsolatedWorkspace()
		const router = createSpeedoRouter({
			dataDir: dir,
			builtinSuitesDir: join(dir, 'datasets'),
			staticDir,
			mockProviders: true,
			rosoDbPath: join(dir, 'missing-roso.sqlite'),
		})
		const call = (path: string, init?: RequestInit) =>
			router.fetch(new Request(`http://speedo.local${path}`, init))

		try {
			const datasetsRoot = join(dir, 'datasets')
			const runsRoot = join(dir, 'runs')
			const adapter = new DeterministicMockAdapter({
				behaviors: {
					u1: {
						batchText: 'Hello Speedo world.',
						partials: [
							{ afterChunk: 0, text: 'hello' },
							{ afterChunk: 1, text: 'Hello Speedo world.', isFinal: true },
						],
					},
					u2: { batchText: '', partials: [] },
				},
			})
			const failingStreamAdapter = new DeterministicMockAdapter({
				providerId: 'failing-stream',
				behaviors: {
					u1: { failMode: 'error' },
					u2: { batchText: '' },
				},
			})

			const batchStarts: string[] = []
			const r1 = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb: router.evalDb,
				adapter,
				mode: 'batch',
				selector: { datasetId },
				skipWarmup: false,
				onSampleStart(ev) {
					batchStarts.push(`${ev.orderIndex}/${ev.total}:${ev.sample.sampleId}`)
				},
			})
			expect(batchStarts.length).toBeGreaterThan(0)
			const streamStarts: string[] = []
			const r2 = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb: router.evalDb,
				adapter,
				mode: 'streaming',
				selector: { datasetId },
				invokeConfig: { chunkMs: 100 },
				skipWarmup: true,
				onSampleStart(ev) {
					streamStarts.push(`${ev.orderIndex}/${ev.total}:${ev.sample.sampleId}`)
				},
			})
			expect(streamStarts[0]).toMatch(/^1\//)
			const rFail = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb: router.evalDb,
				adapter: failingStreamAdapter,
				mode: 'streaming',
				selector: { datasetId },
				invokeConfig: { chunkMs: 100 },
				skipWarmup: true,
			})
			expect(
				router.evalDb.getSampleScores(rFail.run.runId).some((s) => s.callStatus === 'error'),
			).toBe(true)

			expect((await call(`/api/stt/runs/${r1.run.runId}`)).status).toBe(200)
			expect((await call('/api/stt/runs/missing')).status).toBe(404)
			expect((await call(`/api/stt/runs/${r1.run.runId}/samples`)).status).toBe(200)
			const liteSamplesRes = await call(`/api/stt/runs/${r1.run.runId}/samples?lite=1`)
			expect(liteSamplesRes.status).toBe(200)
			const liteSamplesJson = await liteSamplesRes.json()
			expect(liteSamplesJson.samples[0].score.normAlignment).toEqual([])
			const singleSampleRes = await call(`/api/stt/runs/${r1.run.runId}/samples/u1`)
			expect(singleSampleRes.status).toBe(200)
			const singleSampleJson = await singleSampleRes.json()
			expect(singleSampleJson.score.normAlignment.length).toBeGreaterThan(0)
			expect((await call(`/api/stt/runs/${r1.run.runId}/samples/missing`)).status).toBe(404)
			expect((await call(`/api/stt/runs/${r1.run.runId}/samples/bad..id`)).status).toBe(400)
			expect((await call('/api/stt/runs/missing/samples')).status).toBe(404)
			expect((await call('/api/stt/runs/missing/samples/u1')).status).toBe(404)
			const ovGzip = await call('/api/stt/overview', { headers: { 'Accept-Encoding': 'gzip' } })
			expect(ovGzip.status).toBe(200)
			expect(ovGzip.headers.get('content-encoding')).toBe('gzip')

			const batchTrace = await call(`/api/stt/runs/${r1.run.runId}/traces/u1`)
			expect(batchTrace.status).toBe(200)
			expect((await batchTrace.json()).kind).toBe('batch')

			const streamTrace = await call(`/api/stt/runs/${r2.run.runId}/traces/u1`)
			expect(streamTrace.status).toBe(200)
			expect((await streamTrace.json()).kind).toBe('streaming')
			expect((await call(`/api/stt/runs/${r1.run.runId}/traces/missing`)).status).toBe(404)
			expect((await call(`/api/stt/runs/${r1.run.runId}/traces/bad..id`)).status).toBe(400)

			expect(
				(
					await call('/api/stt/groups/from-runs', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ name: 'Too Few', runIds: [r1.run.runId] }),
					})
				).status,
			).toBe(400)
			const grpRes = await call('/api/stt/groups/from-runs', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: 'Unit Group', runIds: [r1.run.runId, r2.run.runId] }),
			})
			expect(grpRes.status).toBe(201)
			const grpJson = await grpRes.json()

			expect(
				(
					await call('/api/stt/compare', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							baselineRunId: r1.run.runId,
							candidateRunId: r2.run.runId,
							metric: 'norm',
						}),
					})
				).status,
			).toBe(200)
			expect(
				(
					await call('/api/stt/compare', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ baselineRunId: 'missing', candidateRunId: r2.run.runId }),
					})
				).status,
			).toBe(404)

			expect((await call(`/api/stt/runs/${r1.run.runId}/bad-cases`)).status).toBe(200)
			expect((await call(`/api/stt/runs/${r1.run.runId}/bad-cases`)).status).toBe(200)
			expect((await call('/api/stt/runs/missing/bad-cases')).status).toBe(404)
			expect(
				(
					await call(`/api/stt/runs/${r1.run.runId}/samples/u1/audit`, {
						method: 'PATCH',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ auditTag: 'bad_tag' }),
					})
				).status,
			).toBe(400)
			expect(
				(
					await call(`/api/stt/runs/${r1.run.runId}/samples/missing/audit`, {
						method: 'PATCH',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ auditTag: 'confirmed_model_bug' }),
					})
				).status,
			).toBe(404)

			expect((await call('/api/stt/runs/rescore', { method: 'POST', body: '{}' })).status).toBe(400)
			expect(
				(
					await call('/api/stt/runs/rescore', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ runId: r1.run.runId }),
					})
				).status,
			).toBe(200)
			const rescoreAllRes = await call('/api/stt/runs/rescore', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ all: true }),
			})
			expect(rescoreAllRes.status).toBe(200)
			expect((await rescoreAllRes.json()).rescoredCount).toBe(3)

			// Dual-Ruler semantic judge routes (stats, sync, async, 404)
			expect((await call('/api/stt/semantic-judge/stats')).status).toBe(200)
			expect(
				(await call('/api/stt/runs/missing_run/semantic-judge', { method: 'POST' })).status,
			).toBe(404)
			const semSyncRes = await call(`/api/stt/runs/${r1.run.runId}/semantic-judge`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ force: false }),
			})
			expect(semSyncRes.status).toBe(200)
			const semSyncJson = await semSyncRes.json()
			expect(semSyncJson.result.runId).toBe(r1.run.runId)
			expect(semSyncJson.summary.overall.extMetrics.semMer).toBeDefined()

			const semAsyncRes = await call(`/api/stt/runs/${r2.run.runId}/semantic-judge`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ async: true }),
			})
			expect(semAsyncRes.status).toBe(202)
			await router.waitForAiIdle()

			// Audio Arbitration routes (stats, 404, invalid scope, single-sample trigger)
			expect((await call('/api/stt/audio-arbitration/stats')).status).toBe(200)
			expect(
				(await call('/api/stt/runs/missing_run/audio-arbitrate', { method: 'POST' })).status,
			).toBe(404)
			expect(
				(
					await call(`/api/stt/runs/${r1.run.runId}/audio-arbitrate`, {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ scope: 'bad_scope' }),
					})
				).status,
			).toBe(400)
			const run1SamplesRes = await call(`/api/stt/runs/${r1.run.runId}/samples`)
			const run1SamplesJson = (await run1SamplesRes.json()) as {
				samples: Array<{ sample: { sampleId: string } }>
			}
			const firstSampleId = run1SamplesJson.samples[0]?.sample.sampleId
			const arbRes = await call(`/api/stt/runs/${r1.run.runId}/audio-arbitrate`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ sampleIds: firstSampleId ? [firstSampleId] : [] }),
			})
			expect(arbRes.status).toBe(200)
			const arbJson = await arbRes.json()
			expect(arbJson.result.runId).toBe(r1.run.runId)
			expect(arbJson.updatedSample?.sample.sampleId).toBe(firstSampleId)

			const aiRunRes = await call('/api/stt/ai-evaluations', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ scope: 'run', targetId: r1.run.runId }),
			})
			expect(aiRunRes.status).toBe(201)
			const aiStreamRes = await call('/api/stt/ai-evaluations', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ scope: 'run', targetId: r2.run.runId }),
			})
			expect(aiStreamRes.status).toBe(201)
			const aiRunJson = await aiRunRes.json()
			expect((await call('/api/stt/ai-evaluations')).status).toBe(200)
			expect((await call(`/api/stt/ai-evaluations/${aiRunJson.evaluation.evalId}`)).status).toBe(
				200,
			)
			expect((await call('/api/stt/ai-evaluations/missing')).status).toBe(404)
			expect(
				(
					await call('/api/stt/ai-evaluations', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ scope: 'group', targetId: grpJson.group.groupId }),
					})
				).status,
			).toBe(201)
			expect(
				(
					await call('/api/stt/ai-evaluations', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ scope: 'invalid', targetId: 'x' }),
					})
				).status,
			).toBe(400)
		} finally {
			await router.waitForActiveJob()
			router.close()
		}
	})

	test('handles Playground batch/streaming/capability-mismatch routes, SSE events, and background runs/groups', async () => {
		const { dir, staticDir, datasetId, wav } = seedIsolatedWorkspace()
		const router = createSpeedoRouter({
			dataDir: dir,
			builtinSuitesDir: join(dir, 'datasets'),
			staticDir,
			mockProviders: true,
			rosoDbPath: join(dir, 'missing-roso.sqlite'),
		})
		const call = (path: string, init?: RequestInit) =>
			router.fetch(new Request(`http://speedo.local${path}`, init))

		try {
			expect((await call('/api/stt/playground')).status).toBe(200)
			expect(
				(
					await call('/api/stt/playground/run', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ sourceKind: 'dataset_sample', targets: [] }),
					})
				).status,
			).toBe(400)
			expect(
				(
					await call('/api/stt/playground/run', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							sourceKind: 'upload_wav',
							targets: [{ providerId: 'mock', mode: 'batch' }],
						}),
					})
				).status,
			).toBe(400)

			const playDatasetRes = await call('/api/stt/playground/run', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					sourceKind: 'dataset_sample',
					datasetId,
					sampleId: 'u1',
					targets: [
						{ providerId: 'mock', mode: 'batch' },
						{ providerId: 'mock', mode: 'streaming' },
					],
				}),
			})
			expect(playDatasetRes.status).toBe(201)
			const playDatasetJson = await playDatasetRes.json()
			expect(playDatasetJson.session.outputs).toHaveLength(2)
			expect(playDatasetJson.session.outputs[1].streamRecords.length).toBeGreaterThan(0)

			const fd = new FormData()
			fd.set('sourceKind', 'upload_wav')
			fd.set('title', 'Unit Upload')
			fd.set('hotwords', 'Speedo, Basalt')
			fd.set('targets', JSON.stringify([{ providerId: 'mock', mode: 'streaming' }]))
			fd.set('audio', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'tone.wav')
			const playUploadRes = await call('/api/stt/playground/run', { method: 'POST', body: fd })
			expect(playUploadRes.status).toBe(201)
			const playUploadJson = await playUploadRes.json()
			expect(
				(await call(`/api/stt/playground/${playUploadJson.session.sessionId}/audio`)).status,
			).toBe(200)
			expect((await call('/api/stt/playground/missing/audio')).status).toBe(404)

			const mismatchRes = await call('/api/stt/playground/run', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					sourceKind: 'dataset_sample',
					datasetId,
					sampleId: 'u1',
					targets: [
						{ providerId: 'azure-mai-2-stream', mode: 'batch' },
						{ providerId: 'azure-mai-2.5', mode: 'streaming' },
					],
				}),
			})
			expect(mismatchRes.status).toBe(201)
			const mismatchJson = await mismatchRes.json()
			expect(
				mismatchJson.session.outputs.every((o: { callStatus: string }) => o.callStatus === 'error'),
			).toBe(true)

			const errRouter = createSpeedoRouter({
				dataDir: dir,
				builtinSuitesDir: join(dir, 'datasets'),
				staticDir,
				mockProviders: false,
			})
			try {
				const errRes = await errRouter.fetch(
					new Request('http://speedo.local/api/stt/playground/run', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							sourceKind: 'dataset_sample',
							datasetId,
							sampleId: 'u1',
							targets: [
								{ providerId: 'azure-mai-2.5', mode: 'batch' },
								{ providerId: 'azure-mai-2-stream', mode: 'streaming' },
							],
						}),
					}),
				)
				expect(errRes.status).toBe(201)
				const errJson = await errRes.json()
				expect(errJson.session.outputs).toHaveLength(2)
				expect(
					errJson.session.outputs.every((o: { callStatus: string }) => o.callStatus === 'error'),
				).toBe(true)
			} finally {
				errRouter.close()
			}

			const sseAbort = new AbortController()
			const sseRes = await call('/api/stt/runs/events', { signal: sseAbort.signal })
			expect(sseRes.status).toBe(200)
			const sseReader = sseRes.body?.getReader()
			if (sseReader) {
				const firstChunk = await sseReader.read()
				expect(new TextDecoder().decode(firstChunk.value)).toContain('event: snapshot')
				await sseReader.cancel()
			}
			sseAbort.abort()

			expect(
				(
					await call('/api/stt/runs', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							providerId: 'mock',
							mode: 'batch',
							selector: { datasetId, sampleIds: ['missing'] },
						}),
					})
				).status,
			).toBe(400)
			const runAccepted = await call('/api/stt/runs', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ providerId: 'mock', mode: 'batch', selector: { datasetId } }),
			})
			expect(runAccepted.status).toBe(202)
			expect(
				(
					await call('/api/stt/runs', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ providerId: 'mock', mode: 'batch', selector: { datasetId } }),
					})
				).status,
			).toBe(409)
			await router.waitForActiveJob()

			expect(
				(
					await call('/api/stt/groups', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ name: 'Empty', selector: { datasetId }, specs: [] }),
					})
				).status,
			).toBe(400)
			const liveSseAbort = new AbortController()
			const liveSseRes = await call('/api/stt/runs/events', { signal: liveSseAbort.signal })
			expect(liveSseRes.status).toBe(200)
			const liveChunks: string[] = []
			const liveReader = liveSseRes.body?.getReader()
			const livePump = (async () => {
				if (!liveReader) return
				const decoder = new TextDecoder()
				try {
					for (;;) {
						const { value, done } = await liveReader.read()
						if (done) break
						if (value) liveChunks.push(decoder.decode(value))
					}
				} catch {
					// Aborted when SSE client closes
				}
			})()

			const grpLaunch = await call('/api/stt/groups', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					name: 'Router Bg Group',
					selector: { datasetId },
					specs: [{ providerId: 'mock', mode: 'streaming' }],
				}),
			})
			expect(grpLaunch.status).toBe(202)
			expect(
				(
					await call('/api/stt/groups', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							name: 'Conflict Group',
							selector: { datasetId },
							specs: [{ providerId: 'mock', mode: 'batch' }],
						}),
					})
				).status,
			).toBe(409)
			await router.waitForActiveJob()
			liveSseAbort.abort()
			await liveReader?.cancel().catch(() => {})
			await livePump
			const sseLog = liveChunks.join('')
			expect(sseLog).toContain('event: sample_started')
			expect(sseLog).toContain('event: sample_progress')
			expect(sseLog).toContain('event: group_completed')

			// Run exclusion toggle persistence & 404 handling
			expect(
				(
					await call('/api/stt/runs/nonexistent-run/exclude', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ excluded: true }),
					})
				).status,
			).toBe(404)

			const ovBefore = (await (await call('/api/stt/overview')).json()) as {
				runs: Array<{ run: { runId: string } }>
				excludedRunIds: string[]
			}
			expect(ovBefore.excludedRunIds).toEqual([])
			const targetRunId = ovBefore.runs[0]?.run.runId ?? ''
			expect(targetRunId.length).toBeGreaterThan(0)

			const exclRes = await call(`/api/stt/runs/${targetRunId}/exclude`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ excluded: true }),
			})
			expect(exclRes.status).toBe(200)
			const exclJson = (await exclRes.json()) as {
				runId: string
				excluded: boolean
				excludedRunIds: string[]
			}
			expect(exclJson.excluded).toBe(true)
			expect(exclJson.excludedRunIds).toContain(targetRunId)

			const ovExcluded = (await (await call('/api/stt/overview')).json()) as {
				excludedRunIds: string[]
			}
			expect(ovExcluded.excludedRunIds).toContain(targetRunId)

			const inclRes = await call(`/api/stt/runs/${targetRunId}/exclude`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ excluded: false }),
			})
			expect(inclRes.status).toBe(200)
			const inclJson = (await inclRes.json()) as { excluded: boolean; excludedRunIds: string[] }
			expect(inclJson.excluded).toBe(false)
			expect(inclJson.excludedRunIds).toEqual([])

			// 4-axis endpoints: vocabs, umer-presets CRUD, overview dimensions/vocab, and dimension compute
			const ov4 = (await (await call('/api/stt/overview')).json()) as {
				vocabVersions: Array<{ vocabId: string }>
				umerPresets: Array<{ id: string }>
				runs: Array<{
					run: { runId: string; vocabId?: string }
					dimensions?: Record<string, { value: number | null }>
					vocab?: { vocabId: string } | null
				}>
			}
			expect(ov4.vocabVersions.some((v) => v.vocabId === 'none')).toBe(true)
			expect(ov4.umerPresets.length).toBeGreaterThanOrEqual(5)
			expect(ov4.runs[0]?.dimensions?.rule_mer).toBeDefined()
			expect(ov4.runs[0]?.vocab?.vocabId).toBe('none')

			const vocabsRes = await call(`/api/stt/vocabs?datasetId=${datasetId}`)
			expect(vocabsRes.status).toBe(200)
			expect(((await vocabsRes.json()) as { vocabs: unknown[] }).vocabs).toBeArray()

			expect((await call('/api/stt/umer-presets')).status).toBe(200)
			expect(
				(
					await call('/api/stt/umer-presets', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ id: '', label: '', weights: {} }),
					})
				).status,
			).toBe(400)
			expect(
				(
					await call('/api/stt/umer-presets', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							id: 'custom:zero',
							label: 'Zero',
							weights: { rule_mer: 0, sem_mer: 0 },
							audioArbMode: 'prefer_available',
							missingPolicy: 'strict',
						}),
					})
				).status,
			).toBe(400)
			const savePresetRes = await call('/api/stt/umer-presets', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					id: 'custom:api_mix',
					label: 'API Mix 30/70',
					weights: { rule_mer: 0.3, sem_mer: 0.7 },
					audioArbMode: 'text_only',
					missingPolicy: 'provisional',
				}),
			})
			expect(savePresetRes.status).toBe(200)
			expect(
				((await savePresetRes.json()) as { presets: Array<{ id: string }> }).presets.some(
					(p) => p.id === 'custom:api_mix',
				),
			).toBe(true)
			const delPresetRes = await call('/api/stt/umer-presets/custom%3Aapi_mix', {
				method: 'DELETE',
			})
			expect(delPresetRes.status).toBe(200)
			expect(
				((await delPresetRes.json()) as { presets: Array<{ id: string }> }).presets.some(
					(p) => p.id === 'custom:api_mix',
				),
			).toBe(false)

			expect(
				(await call('/api/stt/runs/missing-run/dimensions/rule_mer', { method: 'POST' })).status,
			).toBe(404)
			expect(
				(await call(`/api/stt/runs/${targetRunId}/dimensions/unknown`, { method: 'POST' })).status,
			).toBe(400)
			const ruleDimRes = await call(`/api/stt/runs/${targetRunId}/dimensions/rule_mer`, {
				method: 'POST',
			})
			expect(ruleDimRes.status).toBe(200)
			expect(((await ruleDimRes.json()) as { dimensionId: string }).dimensionId).toBe('rule_mer')
			const semDimRes = await call(`/api/stt/runs/${targetRunId}/dimensions/sem_mer`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ force: true }),
			})
			expect(semDimRes.status).toBe(200)
			const semDimJson = (await semDimRes.json()) as {
				dimensionId: string
				summary: { dimensions?: { sem_mer?: { status: string } } }
			}
			expect(semDimJson.dimensionId).toBe('sem_mer')
			expect(semDimJson.summary.dimensions?.sem_mer?.status).toBe('computed')
		} finally {
			await router.waitForActiveJob()
			router.close()
		}
	})
})
