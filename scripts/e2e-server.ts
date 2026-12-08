import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { DatasetCard, DatasetCatalog, ManifestSample } from '@speedo/shared'
import {
	DeterministicMockAdapter,
	EvalDatabase,
	analyzeBadCases,
	buildCanonicalPcm16MonoWav,
	createSpeedoServer,
	executeEvaluationRun,
	invokeMagpieJudge,
	sha256Hex,
} from '../packages/core/src/index.ts'

function createSyntheticWav(durationMs: number): Uint8Array {
	const sampleRate = 16000
	const frames = Math.floor((sampleRate * durationMs) / 1000)
	const pcm = new Uint8Array(frames * 2)
	const view = new DataView(pcm.buffer)
	for (let i = 0; i < frames; i++) {
		view.setInt16(i * 2, Math.round(Math.sin((2 * Math.PI * 330 * i) / sampleRate) * 7000), true)
	}
	return buildCanonicalPcm16MonoWav(pcm, sampleRate)
}

async function main(): Promise<void> {
	const port = Number.parseInt(process.env.SPEEDO_E2E_PORT ?? '27069', 10)
	const staticDir = resolve('packages/web/dist')
	const tempDataDir = mkdtempSync(join(tmpdir(), 'speedo-e2e-'))
	const datasetId = 'e2e-smoke-v1'
	const dsDir = join(tempDataDir, 'datasets', datasetId)
	const audioDir = join(dsDir, 'audio')
	mkdirSync(audioDir, { recursive: true })

	const wav1 = createSyntheticWav(800)
	const wav2 = createSyntheticWav(600)
	const wav3 = createSyntheticWav(500)
	writeFileSync(join(audioDir, 'mfa_01.wav'), wav1)
	writeFileSync(join(audioDir, 'ent_02.wav'), wav2)
	writeFileSync(join(audioDir, 'sil_03.wav'), wav3)

	const samples: ManifestSample[] = [
		{
			sampleId: 'mfa_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/mfa_01.wav',
				sha256: sha256Hex(wav1),
				durationMs: 800,
				sampleRate: 16000,
				speechOnsetMs: 80,
				speechOffsetMs: 720,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Hello Speedo workbench.',
				refSpoken: 'hello speedo workbench',
				entities: ['Speedo'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [
				{ unit: 'hello', startMs: 80, endMs: 260 },
				{ unit: 'speedo', startMs: 280, endMs: 500 },
				{ unit: 'workbench', startMs: 520, endMs: 720 },
			],
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'librispeech_clean',
				domain: 'tech',
				acoustic: 'clean',
				phenomena: ['entity'],
				speakerId: 'spk_a',
				source: 'synthetic',
				hasWordAlignments: true,
			},
		},
		{
			sampleId: 'ent_02',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/ent_02.wav',
				sha256: sha256Hex(wav2),
				durationMs: 600,
				sampleRate: 16000,
				speechOnsetMs: 60,
				speechOffsetMs: 540,
			},
			groundTruth: {
				language: 'zh',
				refFormatted: '今天用Kubernetes发布。',
				refSpoken: '今天用kubernetes发布',
				entities: ['Kubernetes'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'entity_and_itn',
				subslice: 'zh_named_entity',
				domain: 'cloud',
				acoustic: 'clean',
				phenomena: ['entity'],
				speakerId: 'spk_b',
				source: 'synthetic',
				hasWordAlignments: false,
			},
		},
		{
			sampleId: 'sil_03',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/sil_03.wav',
				sha256: sha256Hex(wav3),
				durationMs: 500,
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
				speakerId: 'spk_sys',
				source: 'synthetic',
				hasWordAlignments: false,
			},
		},
	]

	const manifestRaw = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifestRaw)
	const manifestSha256 = sha256Hex(manifestRaw)
	const card: DatasetCard = {
		datasetId,
		name: 'E2E Synthetic Smoke',
		version: '1.0',
		description: 'Playwright L4 isolated fixture',
		manifestFile: 'manifest.jsonl',
		manifestSha256,
		sampleCount: 3,
		speechSampleCount: 2,
		nonSpeechCount: 1,
		mfaWordAlignedSamples: 1,
		totalDurationMs: 1900,
		audioFormat: '16kHz PCM16 Mono WAV',
		alignerInfo: 'synthetic',
		tierBreakdown: { tier0_smoke: 3 },
		sliceBreakdown: { en_mfa_latency: 1, entity_and_itn: 1, redline_and_longform: 1 },
		languageBreakdown: { en: 1, zh: 1, none: 1 },
		createdAt: new Date().toISOString(),
	}
	writeFileSync(join(dsDir, 'dataset.json'), `${JSON.stringify(card, null, 2)}\n`)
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
				sampleCount: 3,
				speechSampleCount: 2,
				nonSpeechCount: 1,
				mfaWordAlignedSamples: 1,
				totalDurationMs: 1900,
				tiers: card.tierBreakdown,
				slices: card.sliceBreakdown,
				languages: card.languageBreakdown,
				createdAt: card.createdAt,
			},
		],
	}
	writeFileSync(
		join(tempDataDir, 'datasets', 'catalog.json'),
		`${JSON.stringify(catalog, null, 2)}\n`,
	)

	const datasetsRoot = join(tempDataDir, 'datasets')
	const runsRoot = join(tempDataDir, 'runs')
	const seedDb = new EvalDatabase(join(tempDataDir, 'eval.sqlite'))

	const adapterBase = new DeterministicMockAdapter({
		providerId: 'mock',
		behaviors: {
			mfa_01: { batchText: 'Hello spido workbench.' },
			ent_02: { batchText: '今天用kube发布。' },
			sil_03: { batchText: '' },
		},
	})
	const adapterStream = new DeterministicMockAdapter({
		providerId: 'mock',
		behaviors: {
			mfa_01: {
				partials: [
					{ afterChunk: 1, text: 'hello' },
					{ afterChunk: 3, text: 'hello spido' },
					{ afterChunk: 5, text: 'Hello Speedo workbench.', isFinal: true },
				],
			},
			ent_02: {
				partials: [{ afterChunk: 2, text: '今天用Kubernetes发布。', isFinal: true }],
			},
			sil_03: { partials: [] },
		},
	})

	const r1 = await executeEvaluationRun({
		datasetsRoot,
		runsRoot,
		evalDb: seedDb,
		adapter: adapterBase,
		mode: 'batch',
		selector: { datasetId },
	})
	const r2 = await executeEvaluationRun({
		datasetsRoot,
		runsRoot,
		evalDb: seedDb,
		adapter: adapterStream,
		mode: 'streaming',
		selector: { datasetId },
		invokeConfig: { chunkMs: 100 },
	})

	const groupId = 'grp_e2e_smoke'
	seedDb.upsertGroup({
		groupId,
		name: 'E2E Batch vs Streaming Group',
		description: 'Playwright L4 seeded comparison group',
		datasetId,
		selector: { datasetId },
		selectedSamplesSha256: r1.run.selectedSamplesSha256,
		baselineRunId: r1.run.runId,
		runIds: [r1.run.runId, r2.run.runId],
		status: 'completed',
		createdAt: new Date().toISOString(),
		completedAt: new Date().toISOString(),
	})

	// Seed one persisted Magpie mock evaluation so AI Reports shows saved state immediately
	const evalId = 'aieval_e2e_seeded'
	const evalPath = join(tempDataDir, 'evaluations', `${evalId}.json`)
	mkdirSync(join(tempDataDir, 'evaluations'), { recursive: true })
	const evOut = await invokeMagpieJudge({
		baseUrl: 'http://127.0.0.1:3425/v1',
		model: 'group/workflow',
		apiKey: 'mock',
		mockMode: true,
		input: {
			scope: 'run',
			run: r2.run,
			slices: r2.scored.sliceAggregates,
			badCases: analyzeBadCases(r2.run.runId, samples, r2.scored.sampleScores),
			samples: samples
				.map((sample, i) => {
					const score = r2.scored.sampleScores[i]
					return score ? { sample, score } : null
				})
				.filter((x): x is NonNullable<typeof x> => x !== null),
		},
	})
	seedDb.insertAiEvaluation(
		{
			evalId,
			scope: 'run',
			targetId: r2.run.runId,
			title: `Run · ${r2.run.providerId}`,
			judgeModel: 'group/workflow',
			status: 'completed',
			verdictLevel: evOut.structured.verdictLevel,
			headline: evOut.structured.headline,
			structured: evOut.structured,
			markdownReport: evOut.markdownReport,
			errorMessage: null,
			elapsedMs: 12,
			createdAt: new Date().toISOString(),
		},
		evalPath,
	)
	seedDb.close()

	const handle = createSpeedoServer({
		port,
		hostname: '127.0.0.1',
		dataDir: tempDataDir,
		staticDir,
		mockProviders: true,
	})

	console.log(`Speedo E2E server listening on ${handle.url}`)

	const cleanup = () => {
		handle.stop()
		rmSync(tempDataDir, { recursive: true, force: true })
		process.exit(0)
	}
	process.on('SIGINT', cleanup)
	process.on('SIGTERM', cleanup)
}

main().catch((err) => {
	console.error(err)
	process.exit(1)
})
