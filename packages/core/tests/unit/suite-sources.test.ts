import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { DatasetCard, DatasetCatalog, ManifestSample } from '@speedo/shared'

import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import { runSpeedoCli } from '../../src/cli/commands.ts'
import {
	expandHomePath,
	parseEnvSuitePaths,
	resolveBuiltinSuitesDir,
	resolveRunTraceDir,
	resolveSpeedoHome,
} from '../../src/config/paths.ts'
import {
	browseLocalFolders,
	buildActiveSuiteSources,
	loadDatasetBundle,
	loadDatasetCatalog,
	loadDatasetCatalogFromSources,
	resolveSuiteSourceRoot,
	sha256Hex,
} from '../../src/dataset/loader.ts'
import { AppSettingsStore } from '../../src/db/app-settings.ts'
import { createSpeedoRouter } from '../../src/server/app.ts'

function writeSyntheticSuite(parentDir: string, datasetId: string, sampleId: string): string {
	const dsDir = join(parentDir, datasetId)
	const samples = new Int16Array(1600)
	const wav = buildCanonicalPcm16MonoWav(new Uint8Array(samples.buffer), 16000)
	const sha = sha256Hex(wav)
	const audioDir = join(dsDir, 'audio', sha.slice(0, 2))
	mkdirSync(audioDir, { recursive: true })
	writeFileSync(join(audioDir, `${sha}.wav`), wav)

	const sample: ManifestSample = {
		sampleId,
		tier: 'tier0_smoke',
		audio: {
			relativePath: `audio/${sha.slice(0, 2)}/${sha}.wav`,
			sha256: sha,
			durationMs: 100,
			sampleRate: 16000,
			speechOnsetMs: 10,
			speechOffsetMs: 90,
		},
		groundTruth: {
			language: 'en',
			refFormatted: `Hello from ${datasetId}.`,
			refSpoken: `hello from ${datasetId}`,
			entities: [],
			isNonSpeechFixture: false,
		},
		wordAlignments: [],
		tags: {
			slice: 'en_general',
			subslice: 'unit',
			domain: 'general',
			acoustic: 'clean',
			phenomena: [],
			speakerId: 'spk1',
			source: 'unit',
			hasWordAlignments: false,
		},
	}

	const manifestText = `${JSON.stringify(sample)}\n`
	const manifestSha256 = sha256Hex(Buffer.from(manifestText, 'utf8'))
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifestText)

	const card: DatasetCard = {
		datasetId,
		name: `Suite ${datasetId}`,
		version: '1.0.0',
		description: `Synthetic suite ${datasetId}`,
		manifestFile: 'manifest.jsonl',
		manifestSha256,
		sampleCount: 1,
		speechSampleCount: 1,
		nonSpeechCount: 0,
		mfaWordAlignedSamples: 0,
		totalDurationMs: 100,
		audioFormat: '16000Hz_16bit_mono_pcm_wav',
		alignerInfo: 'unit',
		tierBreakdown: { tier0_smoke: 1 },
		sliceBreakdown: { en_general: 1 },
		languageBreakdown: { en: 1 },
		createdAt: '2026-12-14T00:00:00Z',
	}
	writeFileSync(join(dsDir, 'dataset.json'), `${JSON.stringify(card, null, 2)}\n`)
	return dsDir
}

function writeCatalog(suitesDir: string, ids: string[]): void {
	const entries = ids.map((id) => {
		const card = JSON.parse(
			Bun.file(join(suitesDir, id, 'dataset.json')).size > 0
				? require('node:fs').readFileSync(join(suitesDir, id, 'dataset.json'), 'utf8')
				: '{}',
		) as DatasetCard
		return {
			datasetId: card.datasetId,
			name: card.name,
			description: card.description,
			version: card.version,
			relativeDir: id,
			manifestSha256: card.manifestSha256,
			sampleCount: card.sampleCount,
			speechSampleCount: card.speechSampleCount,
			nonSpeechCount: card.nonSpeechCount,
			mfaWordAlignedSamples: card.mfaWordAlignedSamples,
			totalDurationMs: card.totalDurationMs,
			tiers: card.tierBreakdown,
			slices: card.sliceBreakdown,
			languages: card.languageBreakdown,
			createdAt: card.createdAt,
		}
	})
	const catalog: DatasetCatalog = {
		schemaVersion: '1.0.0',
		updatedAt: '2026-12-14T00:00:00Z',
		datasets: entries,
	}
	writeFileSync(join(suitesDir, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`)
}

describe('Multi-Source Suite Discovery, ~/.speedo Paths & Folder Picker', () => {
	test('resolves Speedo home, builtin suites dir, env suite paths, and relocated traceDir', () => {
		expect(expandHomePath('~', '/Users/demo')).toBe('/Users/demo')
		expect(expandHomePath('~/.speedo', '/Users/demo')).toBe('/Users/demo/.speedo')
		expect(expandHomePath('/abs/path', '/Users/demo')).toBe('/abs/path')

		expect(resolveSpeedoHome({}, undefined, '/Users/demo')).toBe('/Users/demo/.speedo')
		expect(resolveSpeedoHome({ SPEEDO_HOME: '~/custom-home' }, undefined, '/Users/demo')).toBe(
			'/Users/demo/custom-home',
		)
		expect(
			resolveSpeedoHome(
				{ SPEEDO_DATA_DIR: '/var/speedo-data', SPEEDO_HOME: '~/ignored' },
				undefined,
				'/Users/demo',
			),
		).toBe('/var/speedo-data')
		expect(resolveSpeedoHome({ SPEEDO_DATA_DIR: '/ignored' }, '/explicit/dir', '/Users/demo')).toBe(
			'/explicit/dir',
		)

		expect(resolveBuiltinSuitesDir({}, null)).toBeNull()
		expect(resolveBuiltinSuitesDir({}, '')).toBeNull()
		expect(resolveBuiltinSuitesDir({ SPEEDO_BUILTIN_SUITES_DIR: '' })).toBeNull()
		expect(
			resolveBuiltinSuitesDir({ SPEEDO_BUILTIN_SUITES_DIR: '~/my-suites' }, undefined, '/Users/u'),
		).toBe('/Users/u/my-suites')

		expect(parseEnvSuitePaths({ SPEEDO_SUITE_PATHS: '~/a:/tmp/b::' }, '/Users/u')).toEqual([
			'/Users/u/a',
			'/tmp/b',
		])
		expect(parseEnvSuitePaths({})).toEqual([])

		const root = mkdtempSync(join(tmpdir(), 'speedo-paths-'))
		try {
			const runsRoot = join(root, 'runs')
			const actualTraceDir = join(runsRoot, 'run_123', 'traces')
			mkdirSync(actualTraceDir, { recursive: true })
			expect(
				resolveRunTraceDir('/nonexistent/old/data/runs/run_123/traces', runsRoot, 'run_123'),
			).toBe(actualTraceDir)
			expect(resolveRunTraceDir(actualTraceDir, runsRoot, 'run_123')).toBe(actualTraceDir)
			expect(resolveRunTraceDir('/missing/traces', runsRoot, 'run_999')).toBe('/missing/traces')
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})

	test('resolves repo-root suites/, direct collection, single suite, and browses local folders', () => {
		const root = mkdtempSync(join(tmpdir(), 'speedo-sources-'))
		try {
			const builtinDir = join(root, 'builtin')
			mkdirSync(builtinDir, { recursive: true })
			writeSyntheticSuite(builtinDir, 'smoke-v1.0', 'sm1')
			writeCatalog(builtinDir, ['smoke-v1.0'])

			// Repo-root layout: <repo>/suites/<datasetId>
			const externalRepo = join(root, 'teams-eval-cases')
			const externalSuitesDir = join(externalRepo, 'suites')
			mkdirSync(externalSuitesDir, { recursive: true })
			writeSyntheticSuite(externalSuitesDir, 'teams-meeting-v1.0', 'tm1')
			writeCatalog(externalSuitesDir, ['teams-meeting-v1.0'])

			// Single standalone suite directory
			const singleDir = join(root, 'single-wrap')
			mkdirSync(singleDir, { recursive: true })
			const standaloneSuite = writeSyntheticSuite(singleDir, 'standalone-v1.0', 'st1')

			const emptyDir = join(root, 'empty-dir')
			mkdirSync(emptyDir, { recursive: true })

			// Repo root resolves to <repo>/suites
			const repoRes = resolveSuiteSourceRoot(externalRepo)
			expect(repoRes.exists).toBe(true)
			expect(repoRes.mode).toBe('collection')
			expect(repoRes.resolvedPath).toBe(externalSuitesDir)
			expect(repoRes.datasetDirs).toHaveLength(1)

			// Standalone single suite dir resolves in single mode
			const singleRes = resolveSuiteSourceRoot(standaloneSuite)
			expect(singleRes.mode).toBe('single')
			expect(loadDatasetCatalog(standaloneSuite).datasets.map((d) => d.datasetId)).toEqual([
				'standalone-v1.0',
			])
			expect(loadDatasetBundle(standaloneSuite, 'standalone-v1.0').card.datasetId).toBe(
				'standalone-v1.0',
			)

			// Missing and empty dirs
			expect(resolveSuiteSourceRoot(join(root, 'missing')).exists).toBe(false)
			expect(loadDatasetCatalog(join(root, 'missing')).datasets).toEqual([])
			expect(resolveSuiteSourceRoot(emptyDir).mode).toBe('empty')

			// Multi-source catalog merges builtin + repo + single + skips disabled/missing cleanly
			const sources = buildActiveSuiteSources({
				builtinSuitesDir: builtinDir,
				configuredSources: [
					{
						id: 'ext_repo',
						path: externalRepo,
						label: 'Teams Repo',
						enabled: true,
						addedAt: '2026-12-14T00:00:00Z',
					},
					{
						id: 'ext_off',
						path: emptyDir,
						label: 'Disabled',
						enabled: false,
						addedAt: '2026-12-14T00:00:00Z',
					},
					{
						id: 'ext_missing',
						path: join(root, 'does-not-exist'),
						label: 'Missing',
						enabled: true,
						addedAt: '2026-12-14T00:00:00Z',
					},
				],
				envSuitePaths: [standaloneSuite],
			})
			const multi = loadDatasetCatalogFromSources(sources)
			expect(multi.catalog.datasets.map((d) => d.datasetId)).toEqual([
				'smoke-v1.0',
				'teams-meeting-v1.0',
				'standalone-v1.0',
			])
			expect(multi.catalog.datasets.find((d) => d.datasetId === 'smoke-v1.0')?.sourceKind).toBe(
				'builtin',
			)
			expect(
				multi.catalog.datasets.find((d) => d.datasetId === 'teams-meeting-v1.0')?.sourceKind,
			).toBe('external')
			expect(multi.statuses.find((s) => s.id === 'ext_missing')?.exists).toBe(false)
			expect(multi.statuses.find((s) => s.id === 'ext_off')?.enabled).toBe(false)

			// loadDatasetBundle resolves across string[] and SuiteSourceInput[]
			expect(
				loadDatasetBundle([builtinDir, externalRepo], 'teams-meeting-v1.0').card.datasetId,
			).toBe('teams-meeting-v1.0')
			expect(loadDatasetBundle(sources, 'standalone-v1.0').card.datasetId).toBe('standalone-v1.0')
			expect(() => loadDatasetBundle(sources, 'nope-v1.0')).toThrow(/not found/)

			// Folder browser surfaces suite-containing folders first
			const browsed = browseLocalFolders(root, root)
			expect(browsed.currentPath).toBe(resolve(root))
			expect(browsed.entries.find((e) => e.name === 'teams-eval-cases')?.suiteCount).toBe(1)
			expect(browsed.entries.find((e) => e.name === 'teams-eval-cases')?.isSuiteRoot).toBe(true)
			expect(browsed.entries.find((e) => e.name === 'empty-dir')?.suiteCount).toBe(0)
			const fallbackBrowse = browseLocalFolders(join(root, 'nope'), root)
			expect(fallbackBrowse.currentPath).toBe(resolve(root))
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})

	test('AppSettingsStore, SpeedoRouter API, and CLI manage external suite sources end-to-end', async () => {
		const root = mkdtempSync(join(tmpdir(), 'speedo-router-sources-'))
		const dataDir = join(root, 'home')
		const builtinDir = join(root, 'builtin')
		const externalRepo = join(root, 'private-suites')
		const externalSuitesDir = join(externalRepo, 'suites')
		mkdirSync(dataDir, { recursive: true })
		mkdirSync(builtinDir, { recursive: true })
		mkdirSync(externalSuitesDir, { recursive: true })

		writeSyntheticSuite(builtinDir, 'smoke-v1.0', 'sm1')
		writeCatalog(builtinDir, ['smoke-v1.0'])
		writeSyntheticSuite(externalSuitesDir, 'teams-private-v1.0', 'tp1')
		writeCatalog(externalSuitesDir, ['teams-private-v1.0'])

		let pickedFolder: string | null = externalRepo
		const router = createSpeedoRouter({
			dataDir,
			builtinSuitesDir: builtinDir,
			mockProviders: true,
			pickFolderNative: async () => pickedFolder,
		})
		const call = (path: string, init?: RequestInit) =>
			router.fetch(new Request(`http://speedo.local${path}`, init))

		try {
			// Initially only builtin suite loaded
			const initRes = await call('/api/stt/suite-sources')
			expect(initRes.status).toBe(200)
			const initBody = (await initRes.json()) as {
				suiteSources: Array<{ id: string; suiteCount: number }>
				datasets: Array<{ datasetId: string }>
			}
			expect(initBody.datasets.map((d) => d.datasetId)).toEqual(['smoke-v1.0'])

			// Browse & native picker
			const browseRes = await call('/api/suite-sources/browse', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ path: root }),
			})
			expect(browseRes.status).toBe(200)
			expect(
				((await browseRes.json()) as { entries: Array<{ name: string }> }).entries.some(
					(e) => e.name === 'private-suites',
				),
			).toBe(true)

			const pickOk = await call('/api/suite-sources/pick-native', { method: 'POST' })
			expect(pickOk.status).toBe(200)
			const pickJson = (await pickOk.json()) as {
				cancelled: boolean
				path: string | null
				detectedSuites: number
			}
			expect(pickJson.cancelled).toBe(false)
			expect(pickJson.path).toBe(externalRepo)
			expect(pickJson.detectedSuites).toBe(1)

			pickedFolder = null
			const pickCancel = await call('/api/suite-sources/pick-native', { method: 'POST' })
			expect(((await pickCancel.json()) as { cancelled: boolean }).cancelled).toBe(true)

			// Reject invalid path
			const badAdd = await call('/api/stt/suite-sources', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ path: join(root, 'missing-dir') }),
			})
			expect(badAdd.status).toBe(400)

			// Add external repo root -> immediately loads teams-private-v1.0 + serves its WAV audio!
			const addRes = await call('/api/stt/suite-sources', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ path: externalRepo, label: 'Teams Private' }),
			})
			expect(addRes.status).toBe(201)
			const addBody = (await addRes.json()) as {
				source: { id: string }
				datasets: Array<{ datasetId: string; sourceKind?: string }>
			}
			expect(addBody.datasets.map((d) => d.datasetId)).toEqual(['smoke-v1.0', 'teams-private-v1.0'])
			const sourceId = addBody.source.id

			// Audio streams cleanly from external source
			const audioRes = await call('/api/stt/datasets/teams-private-v1.0/audio/tp1')
			expect(audioRes.status).toBe(200)
			expect(audioRes.headers.get('content-type')).toBe('audio/wav')

			// Reload endpoint works
			const reloadRes = await call('/api/stt/suite-sources/reload', { method: 'POST' })
			expect(reloadRes.status).toBe(200)

			// Built-in source cannot be mutated or removed
			expect(
				(
					await call('/api/stt/suite-sources/builtin', {
						method: 'PATCH',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ enabled: false }),
					})
				).status,
			).toBe(400)
			expect((await call('/api/stt/suite-sources/builtin', { method: 'DELETE' })).status).toBe(400)

			// Disable external source -> suite disappears from active catalog
			const disableRes = await call(`/api/stt/suite-sources/${sourceId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ enabled: false, label: 'Teams Paused' }),
			})
			expect(disableRes.status).toBe(200)
			const disableBody = (await disableRes.json()) as {
				datasets: Array<{ datasetId: string }>
			}
			expect(disableBody.datasets.map((d) => d.datasetId)).toEqual(['smoke-v1.0'])

			// Re-enable then delete external source
			const enableRes = await call(`/api/stt/suite-sources/${sourceId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ enabled: true }),
			})
			expect(enableRes.status).toBe(200)
			expect(
				((await enableRes.json()) as { datasets: Array<{ datasetId: string }> }).datasets,
			).toHaveLength(2)

			expect((await call('/api/stt/suite-sources/unknown_id', { method: 'DELETE' })).status).toBe(
				404,
			)
			const delRes = await call(`/api/stt/suite-sources/${sourceId}`, { method: 'DELETE' })
			expect(delRes.status).toBe(200)
			expect(
				((await delRes.json()) as { datasets: Array<{ datasetId: string }> }).datasets.map(
					(d) => d.datasetId,
				),
			).toEqual(['smoke-v1.0'])
		} finally {
			router.close()
		}

		// CLI `sources` round-trip
		const runCli = async (args: string[]) => {
			const lines: string[] = []
			await runSpeedoCli(args, {
				dataDir,
				builtinSuitesDir: builtinDir,
				env: { SPEEDO_MOCK_PROVIDERS: '1' },
				write: (l) => lines.push(l),
			})
			return lines.join('\n')
		}

		const addedJson = JSON.parse(
			await runCli(['sources', 'add', externalRepo, '--label', 'Teams CLI', '--json']),
		) as { suiteSources: Array<{ id: string; kind: string; suiteCount: number }> }
		const extSource = addedJson.suiteSources.find((s) => s.kind === 'external')
		expect(extSource?.suiteCount).toBe(1)

		const listText = await runCli(['sources'])
		expect(listText).toContain('Teams CLI')
		expect(listText).toContain('teams-private-v1.0')

		const dsList = await runCli(['datasets'])
		expect(dsList).toContain('teams-private-v1.0')

		if (!extSource) throw new Error('Expected external source')
		await runCli(['sources', 'disable', extSource.id])
		await runCli(['sources', 'enable', extSource.id])
		await runCli(['sources', 'remove', extSource.id])
		await expect(runCli(['sources', 'remove', 'nonexistent'])).rejects.toThrow(/not found/)
		await expect(runCli(['sources', 'add', join(root, 'missing')])).rejects.toThrow(/not found/)

		// Direct AppSettingsStore dedup coverage
		const store = new AppSettingsStore(join(dataDir, 'app.sqlite'))
		try {
			const s1 = store.addSuiteSource(externalRepo, 'First')
			const s2 = store.addSuiteSource(externalRepo, 'Renamed')
			expect(s2.id).toBe(s1.id)
			expect(s2.label).toBe('Renamed')
			expect(store.removeSuiteSource(externalRepo)).toBe(true)
			expect(store.removeSuiteSource(externalRepo)).toBe(false)
		} finally {
			store.close()
			rmSync(root, { recursive: true, force: true })
		}
	})
})
