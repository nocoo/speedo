import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DatasetCard, DatasetCatalog, ManifestSample } from '@speedo/shared'

import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import { runSpeedoCli } from '../../src/cli/commands.ts'
import { sha256Hex } from '../../src/dataset/loader.ts'
import { EvalDatabase } from '../../src/db/eval-db.ts'

const cleanupDirs: string[] = []

afterEach(() => {
	for (;;) {
		const dir = cleanupDirs.pop()
		if (!dir) break
		rmSync(dir, { recursive: true, force: true })
	}
})

function seedWorkspace(): { dataDir: string; datasetId: string } {
	const dataDir = mkdtempSync(join(tmpdir(), 'speedo-cli-unit-'))
	cleanupDirs.push(dataDir)
	const datasetId = 'unit-suite-v1'
	const dsDir = join(dataDir, 'datasets', datasetId)
	const audioDir = join(dsDir, 'audio')
	mkdirSync(audioDir, { recursive: true })

	const wav = buildCanonicalPcm16MonoWav(new Uint8Array(1600), 16000)
	writeFileSync(join(audioDir, 'u1.wav'), wav)
	writeFileSync(join(audioDir, 'u2.wav'), wav)
	const sha = sha256Hex(wav)

	const samples: ManifestSample[] = [
		{
			sampleId: 'u1',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/u1.wav',
				sha256: sha,
				durationMs: 50,
				sampleRate: 16000,
				speechOnsetMs: 10,
				speechOffsetMs: 40,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Hello Speedo CLI.',
				refSpoken: 'hello speedo cli',
				entities: ['Speedo'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'en_clean',
				subslice: 's1',
				domain: 'tech',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk_1',
				source: 'unit',
				hasWordAlignments: false,
			},
		},
		{
			sampleId: 'u2',
			tier: 'tier1_golden',
			audio: {
				relativePath: 'audio/u2.wav',
				sha256: sha,
				durationMs: 50,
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
				domain: 'noise',
				acoustic: 'silence',
				phenomena: ['silence'],
				speakerId: 'none',
				source: 'unit',
				hasWordAlignments: false,
			},
		},
	]
	const manifest = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifest)
	const manifestSha256 = sha256Hex(manifest)
	const card: DatasetCard = {
		datasetId,
		name: 'Unit Suite',
		version: '1.0',
		description: 'CLI unit test fixture',
		manifestFile: 'manifest.jsonl',
		manifestSha256,
		sampleCount: 2,
		speechSampleCount: 1,
		nonSpeechCount: 1,
		mfaWordAlignedSamples: 0,
		totalDurationMs: 100,
		audioFormat: '16kHz PCM16',
		alignerInfo: 'none',
		tierBreakdown: { tier0_smoke: 1, tier1_golden: 1 },
		sliceBreakdown: { en_clean: 1, redline: 1 },
		languageBreakdown: { en: 1, none: 1 },
		createdAt: '2026-01-01T00:00:00Z',
	}
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card))
	const catalog: DatasetCatalog = {
		schemaVersion: '1.0',
		updatedAt: '2026-01-01T00:00:00Z',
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
				mfaWordAlignedSamples: 0,
				totalDurationMs: 100,
				tiers: card.tierBreakdown,
				slices: card.sliceBreakdown,
				languages: card.languageBreakdown,
				createdAt: card.createdAt,
			},
		],
	}
	writeFileSync(join(dataDir, 'datasets', 'catalog.json'), JSON.stringify(catalog))
	return { dataDir, datasetId }
}

async function execCli(
	args: string[],
	dataDir: string,
	fetchImpl?: typeof globalThis.fetch,
): Promise<string> {
	const lines: string[] = []
	await runSpeedoCli(args, {
		dataDir,
		builtinSuitesDir: join(dataDir, 'datasets'),
		env: { SPEEDO_MOCK_PROVIDERS: '1', GEMINI_API_KEY: 'unit-key' },
		fetchImpl,
		write: (l) => lines.push(l),
	})
	return lines.join('\n')
}

describe('Speedo Agent CLI (runSpeedoCli) Unit Tests', () => {
	test('supports --skill, help, status, datasets, suite-note, models, probe, and settings', async () => {
		const { dataDir, datasetId } = seedWorkspace()

		const skill = await execCli(['--skill'], dataDir)
		expect(skill).toContain('Speedo CLI — Agent Skill')
		expect(skill).toContain('--json')
		expect(await execCli(['skill'], dataDir)).toContain('Speedo CLI — Agent Skill')
		expect(await execCli(['--help'], dataDir)).toContain('Agent Quickstart')

		// Suite note set, read, clear
		const noteSet = JSON.parse(
			await execCli(['suite-note', datasetId, '--set', 'Golden test suite', '--json'], dataDir),
		)
		expect(noteSet.note).toBe('Golden test suite')
		expect(await execCli(['suite-note', datasetId], dataDir)).toContain('Golden test suite')
		const dsText = await execCli(['datasets'], dataDir)
		expect(dsText).toContain('Golden test suite')
		const dsJson = JSON.parse(await execCli(['datasets', '--json'], dataDir))
		expect(dsJson.datasets[0].datasetId).toBe(datasetId)
		await execCli(['suite-note', datasetId, '--clear'], dataDir)

		// Models + filters
		const modelsAll = JSON.parse(await execCli(['models', '--json'], dataDir))
		expect(modelsAll.count).toBeGreaterThanOrEqual(8)
		const modelsStream = JSON.parse(
			await execCli(['models', '--mode', 'streaming', '--configured-only', '--json'], dataDir),
		)
		expect(
			modelsStream.providers.every(
				(p: { capabilities: { supportsStreaming: boolean } }) => p.capabilities.supportsStreaming,
			),
		).toBe(true)
		expect(await execCli(['models', '--mode', 'batch'], dataDir)).toContain('Registered ASR Models')

		// Probe
		const okFetch = (async () =>
			new Response(JSON.stringify({ ok: true }), {
				status: 200,
			})) as unknown as typeof globalThis.fetch
		const probeOne = JSON.parse(await execCli(['probe', 'mock', '--json'], dataDir, okFetch))
		expect(probeOne.results[0].ok).toBe(true)
		expect(await execCli(['probe', 'mock'], dataDir, okFetch)).toContain('OK')

		// Settings read + dot-path update
		const updated = JSON.parse(
			await execCli(
				[
					'settings',
					'--set',
					'aiAutomation.autoAnalyzeRun=false',
					'--set',
					'aiAutomation.maxConcurrency=3',
					'--set',
					'gemini.transcribeModel=gemini-transcribe-1',
					'--set',
					'localEngines.qwen3-asr.baseUrl=http://127.0.0.1:37070/v1',
					'--json',
				],
				dataDir,
			),
		)
		expect(updated.aiAutomation.autoAnalyzeRun).toBe(false)
		expect(updated.aiAutomation.maxConcurrency).toBe(3)
		expect(updated.gemini.transcribeModel).toBe('gemini-transcribe-1')

		// Status
		const st = JSON.parse(await execCli(['status', '--json'], dataDir))
		expect(st.totalRuns).toBe(0)
		expect(st.datasets).toHaveLength(1)
		expect(st.larkyKeySource).toBe('none')

		// Sync Roso (isolated temp SQLite DB + probe)
		const missingRoso = join(dataDir, 'missing-roso.sqlite')
		await expect(
			runSpeedoCli(['sync-roso'], {
				dataDir,
				env: { SPEEDO_MOCK_PROVIDERS: '1' },
				rosoDbPath: missingRoso,
				larkyConfigPath: '',
				write: () => {},
			}),
		).rejects.toThrow(/Could not find Larky MAI settings/)

		const fakeRoso = join(dataDir, 'fake-roso.sqlite')
		const rdb = new Database(fakeRoso)
		rdb.run(
			'CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL)',
		)
		rdb.query('INSERT INTO app_settings VALUES (?, ?, ?)').run(
			'primary',
			JSON.stringify({
				stt: {
					maiBaseUrl: 'https://larky.example.com/mai',
					maiApiKey: 'lky_roso_secret_key',
					streamingDeployment: 'mai-transcribe-2-streaming',
				},
			}),
			new Date().toISOString(),
		)
		rdb.close()

		const syncLines: string[] = []
		await runSpeedoCli(['sync-roso'], {
			dataDir,
			env: { SPEEDO_MOCK_PROVIDERS: '1' },
			rosoDbPath: fakeRoso,
			larkyConfigPath: '',
			fetchImpl: okFetch,
			write: (l) => syncLines.push(l),
		})
		const syncOut = syncLines.join('\n')
		expect(syncOut).toContain('Synced Larky MAI config')
		expect(syncOut).toContain('lky_roso****')
		expect(syncOut).not.toContain('lky_roso_secret_key')
		expect(syncOut).toContain('Larky gateway probe: OK')
	})

	test('supports full eval lifecycle: run, runs, show, cases+history, compare, bad-cases, audit, exclude, rescore, groups, and ai', async () => {
		const { dataDir, datasetId } = seedWorkspace()

		// Dry run
		const dry = JSON.parse(await execCli(['run', '--dataset', datasetId, '--dry-run'], dataDir))
		expect(dry.matchedSamples).toBe(2)

		// Batch run (--json) and second batch run (text) + streaming run
		const run1Json = JSON.parse(
			await execCli(
				[
					'run',
					'--provider',
					'mock',
					'--dataset',
					datasetId,
					'--mode',
					'batch',
					'--no-warmup',
					'--json',
				],
				dataDir,
			),
		)
		const run1Id = run1Json.run.runId as string
		expect(run1Id).toMatch(/^run_/)

		const run2Out = await execCli(
			[
				'run',
				'--provider',
				'gemini-transcribe-1',
				'--dataset',
				datasetId,
				'--mode',
				'batch',
				'--no-warmup',
			],
			dataDir,
		)
		const run2Id = run2Out.match(/Run Completed:\s+(run_\S+)/)?.[1] as string
		expect(run2Id).toMatch(/^run_/)

		const streamJson = JSON.parse(
			await execCli(
				[
					'run',
					'--provider',
					'mock',
					'--dataset',
					datasetId,
					'--mode',
					'streaming',
					'--vad-mode',
					'server_vad',
					'--concurrency',
					'1',
					'--no-warmup',
					'--json',
				],
				dataDir,
			),
		)
		expect(streamJson.run.mode).toBe('streaming')

		const cleanBatchJson = JSON.parse(
			await execCli(
				[
					'run',
					'--provider',
					'mock',
					'--dataset',
					datasetId,
					'--mode',
					'batch',
					'--transcribe-style',
					'clean',
					'--no-warmup',
					'--json',
				],
				dataDir,
			),
		)
		expect(cleanBatchJson.run.invokeConfig.transcribeStyle).toBe('clean')
		await expect(
			execCli(
				['run', '--provider', 'mock', '--dataset', datasetId, '--transcribe-style', 'bogus'],
				dataDir,
			),
		).rejects.toThrow(/Invalid --transcribe-style/)

		// Runs filtering (text & json)
		const runsFiltered = JSON.parse(
			await execCli(
				['runs', '--dataset', datasetId, '--mode', 'batch', '--limit', '5', '--json'],
				dataDir,
			),
		)
		expect(runsFiltered.count).toBe(3)
		expect(await execCli(['runs', '--provider', 'mock'], dataDir)).toContain(run1Id)

		// Show (text & json with --worst & --slice)
		const showJson = JSON.parse(
			await execCli(['show', run1Id, '--worst', '1', '--slice', 'ALL', '--json'], dataDir),
		)
		expect(showJson.samples).toHaveLength(1)
		expect(await execCli(['show', run1Id], dataDir)).toContain('Per-Sample Details')

		// Cases list + cross-run sample history
		const casesFiltered = JSON.parse(
			await execCli(
				['cases', datasetId, '--slice', 'en_clean', '--q', 'Speedo', '--json'],
				dataDir,
			),
		)
		expect(casesFiltered.returned).toBe(1)
		expect(await execCli(['cases', datasetId, '--limit', '2'], dataDir)).toContain('Cases in')
		const caseHist = JSON.parse(
			await execCli(['cases', datasetId, '--sample', 'u1', '--json'], dataDir),
		)
		expect(caseHist.history.length).toBeGreaterThanOrEqual(2)
		expect(await execCli(['cases', datasetId, '--sample', 'u1'], dataDir)).toContain('History (')

		// Compare: Suite matrix (text & json) AND paired 2-run bootstrap (text & json)
		const cmpSuiteJson = JSON.parse(
			await execCli(['compare', '--dataset', datasetId, '--mode', 'batch', '--json'], dataDir),
		)
		expect(cmpSuiteJson.models).toHaveLength(2)
		expect(
			await execCli(['compare', '--dataset', datasetId, '--mode', 'batch'], dataDir),
		).toContain('Suite Comparison')
		const cmpPairJson = JSON.parse(await execCli(['compare', run1Id, run2Id, '--json'], dataDir))
		expect(cmpPairJson.guard.comparable).toBe(true)
		expect(await execCli(['compare', run1Id, run2Id], dataDir)).toContain('Compare ')

		// Bad cases (text & json)
		const badJson = JSON.parse(await execCli(['bad-cases', run1Id, '--json'], dataDir))
		expect(badJson.runId).toBe(run1Id)
		expect(await execCli(['bad-cases', run1Id, '--limit', '5'], dataDir)).toContain('Bad Cases for')

		// Audit tag + rescore preservation
		const audJson = JSON.parse(
			await execCli(
				['audit', run1Id, 'u1', '--tag', 'dirty_ground_truth', '--note', 'test note', '--json'],
				dataDir,
			),
		)
		expect(audJson.auditTag).toBe('dirty_ground_truth')
		expect(await execCli(['audit', run1Id, 'u1', '--clear'], dataDir)).toContain('cleared')

		const rescoreJson = JSON.parse(
			await execCli(['rescore', '--run-id', run1Id, '--json'], dataDir),
		)
		expect(rescoreJson.rescored).toHaveLength(1)
		expect(await execCli(['rescore', '--all'], dataDir)).toContain('Zero-Cost Rescore finished')

		// Dual-Ruler semantic judge CLI (--run-id, --dataset, --all, --stats, text & json)
		const semRunJson = JSON.parse(
			await execCli(['judge-semantic', '--run-id', run1Id, '--json'], dataDir),
		)
		expect(semRunJson.judgedRuns).toHaveLength(1)
		expect(await execCli(['judge-semantic', '--dataset', datasetId], dataDir)).toContain(
			'[sem-judge]',
		)
		expect(await execCli(['judge-semantic', '--all', '--json'], dataDir)).toContain('judgedRuns')
		const semStatsJson = JSON.parse(await execCli(['judge-semantic', '--stats', '--json'], dataDir))
		expect(semStatsJson.promptVersion).toBe('sem-judge-v1.0.0')
		expect(await execCli(['judge-semantic', '--stats'], dataDir)).toContain('Semantic Cache')

		// Exclude & undo
		const exclJson = JSON.parse(await execCli(['exclude', run1Id, '--json'], dataDir))
		expect(exclJson.excluded).toBe(true)
		expect(await execCli(['exclude', run1Id, '--undo'], dataDir)).toContain('Re-included')

		// Groups create & list
		const grpJson = JSON.parse(
			await execCli(
				['groups', 'create', '--name', 'CLI Test Group', '--runs', `${run1Id},${run2Id}`, '--json'],
				dataDir,
			),
		)
		expect(grpJson.runIds).toEqual([run1Id, run2Id])
		expect(await execCli(['groups'], dataDir)).toContain('CLI Test Group')
		const grpsList = JSON.parse(await execCli(['groups', '--json'], dataDir))
		expect(grpsList.count).toBe(1)

		// AI evaluations list & show
		const evalDb = new EvalDatabase(join(dataDir, 'eval.sqlite'))
		evalDb.insertAiEvaluation(
			{
				evalId: 'ai_cli_1',
				scope: 'run',
				targetId: run1Id,
				track: 'batch',
				title: 'CLI AI Report',
				judgeModel: 'magpie',
				status: 'completed',
				triggerSource: 'auto',
				evidenceHash: 'hash123',
				verdictLevel: 'pass',
				headline: 'All good',
				markdownReport: '# Verdict\nAll good.',
				structured: null,
				errorMessage: null,
				elapsedMs: 1200,
				createdAt: '2026-01-01T00:00:00Z',
			},
			join(dataDir, 'runs', run1Id, 'ai.json'),
		)
		evalDb.close()

		const aiList = JSON.parse(await execCli(['ai', 'list', '--scope', 'run', '--json'], dataDir))
		expect(aiList.count).toBe(1)
		expect(await execCli(['ai', 'list'], dataDir)).toContain('ai_cli_1')
		const aiShow = JSON.parse(await execCli(['ai', 'show', 'ai_cli_1', '--json'], dataDir))
		expect(aiShow.title).toBe('CLI AI Report')
		expect(await execCli(['ai', 'show', 'ai_cli_1'], dataDir)).toContain('# Verdict')
	})

	test('validates invalid arguments and unknown commands cleanly', async () => {
		const { dataDir, datasetId } = seedWorkspace()
		await expect(execCli(['nonexistent'], dataDir)).rejects.toThrow(/Unknown command/)
		await expect(execCli(['suite-note'], dataDir)).rejects.toThrow(/Usage/)
		await expect(execCli(['cases'], dataDir)).rejects.toThrow(/Usage/)
		await expect(execCli(['cases', datasetId, '--sample', 'missing'], dataDir)).rejects.toThrow(
			/not found/,
		)
		await expect(execCli(['probe'], dataDir)).rejects.toThrow(/Usage/)
		await expect(execCli(['settings', '--set', 'badformat'], dataDir)).rejects.toThrow(
			/Invalid --set/,
		)
		await expect(execCli(['settings', '--set', 'unknown.key=1'], dataDir)).rejects.toThrow(
			/Unknown settings group/,
		)
		await expect(execCli(['show'], dataDir)).rejects.toThrow(/Usage/)
		await expect(execCli(['show', 'missing'], dataDir)).rejects.toThrow(/not found/)
		await expect(execCli(['rescore'], dataDir)).rejects.toThrow(/Specify/)
		await expect(execCli(['judge-semantic'], dataDir)).rejects.toThrow(/Specify/)
		await expect(execCli(['exclude'], dataDir)).rejects.toThrow(/Usage/)
		await expect(execCli(['compare'], dataDir)).rejects.toThrow(/Usage/)
		await expect(execCli(['bad-cases'], dataDir)).rejects.toThrow(/Usage/)
		await expect(execCli(['audit', 'r1', 's1', '--tag', 'bad_tag'], dataDir)).rejects.toThrow(
			/Invalid audit tag/,
		)
		await expect(execCli(['groups', 'create', '--runs', 'only_one'], dataDir)).rejects.toThrow(
			/at least 2/,
		)
		await expect(execCli(['ai', 'badsub'], dataDir)).rejects.toThrow(/Unknown ai subcommand/)
		await expect(execCli(['ai', 'show'], dataDir)).rejects.toThrow(/Usage/)
	})
})
