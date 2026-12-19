import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { DatasetCard, DatasetCatalog, ManifestSample } from '@speedo/shared'

import {
	analyzeBadCases,
	buildCanonicalPcm16MonoWav,
	createSpeedoServer,
	DeterministicMockAdapter,
	EvalDatabase,
	executeEvaluationRun,
	executeTtsEvaluationRun,
	invokeMagpieJudge,
	MockTtsAdapter,
	rescoreTtsRun,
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

function writeDatasetOnDisk(params: {
	datasetsRoot: string
	datasetId: string
	name: string
	description: string
	samples: ManifestSample[]
	audioFiles: Record<string, Uint8Array>
}): DatasetCard {
	const dsDir = join(params.datasetsRoot, params.datasetId)
	const audioDir = join(dsDir, 'audio')
	mkdirSync(audioDir, { recursive: true })
	for (const [filename, bytes] of Object.entries(params.audioFiles)) {
		writeFileSync(join(audioDir, filename), bytes)
	}
	const manifestRaw = `${params.samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifestRaw)
	const manifestSha256 = sha256Hex(manifestRaw)

	const tierBreakdown: Record<string, number> = {}
	const sliceBreakdown: Record<string, number> = {}
	const languageBreakdown: Record<string, number> = {}
	let totalDurationMs = 0
	let speechSampleCount = 0
	let nonSpeechCount = 0
	let mfaWordAlignedSamples = 0

	for (const s of params.samples) {
		tierBreakdown[s.tier] = (tierBreakdown[s.tier] ?? 0) + 1
		sliceBreakdown[s.tags.slice] = (sliceBreakdown[s.tags.slice] ?? 0) + 1
		languageBreakdown[s.groundTruth.language] = (languageBreakdown[s.groundTruth.language] ?? 0) + 1
		totalDurationMs += s.audio.durationMs
		if (s.groundTruth.isNonSpeechFixture) nonSpeechCount++
		else speechSampleCount++
		if (s.tags.hasWordAlignments) mfaWordAlignedSamples++
	}

	const card: DatasetCard = {
		datasetId: params.datasetId,
		name: params.name,
		version: '1.0',
		description: params.description,
		manifestFile: 'manifest.jsonl',
		manifestSha256,
		sampleCount: params.samples.length,
		speechSampleCount,
		nonSpeechCount,
		mfaWordAlignedSamples,
		totalDurationMs,
		audioFormat: '16kHz PCM16 Mono WAV',
		alignerInfo: 'synthetic',
		tierBreakdown,
		sliceBreakdown,
		languageBreakdown,
		createdAt: new Date().toISOString(),
	}
	writeFileSync(join(dsDir, 'dataset.json'), `${JSON.stringify(card, null, 2)}\n`)
	return card
}

async function main(): Promise<void> {
	const port = Number.parseInt(process.env.SPEEDO_E2E_PORT ?? '27069', 10)
	const staticDir = resolve('packages/web/dist')
	const tempDataDir = mkdtempSync(join(tmpdir(), 'speedo-e2e-'))
	const datasetsRoot = join(tempDataDir, 'datasets')
	mkdirSync(datasetsRoot, { recursive: true })

	const datasetId = 'e2e-smoke-v1'
	const wav1 = createSyntheticWav(800)
	const wav2 = createSyntheticWav(600)
	const wav3 = createSyntheticWav(500)
	const wav4 = createSyntheticWav(500)

	const smokeSamples: ManifestSample[] = [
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
			sampleId: 'cs_03',
			tier: 'tier1_golden',
			audio: {
				relativePath: 'audio/cs_03.wav',
				sha256: sha256Hex(wav3),
				durationMs: 500,
				sampleRate: 16000,
				speechOnsetMs: 50,
				speechOffsetMs: 450,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'We shipped v2.5, today.',
				refSpoken: 'we shipped v two point five today',
				entities: [],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'entity_and_itn',
				subslice: 'en_strict_itn',
				domain: 'release',
				acoustic: 'clean',
				phenomena: ['itn'],
				speakerId: 'spk_c',
				source: 'synthetic',
				hasWordAlignments: false,
			},
		},
		{
			sampleId: 'sil_04',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/sil_04.wav',
				sha256: sha256Hex(wav4),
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

	const smokeCard = writeDatasetOnDisk({
		datasetsRoot,
		datasetId,
		name: 'E2E Synthetic Smoke',
		description: 'Playwright L4 isolated primary smoke fixture',
		samples: smokeSamples,
		audioFiles: {
			'mfa_01.wav': wav1,
			'ent_02.wav': wav2,
			'cs_03.wav': wav3,
			'sil_04.wav': wav4,
		},
	})

	// Secondary dataset of 35 cases so Cases Explorer 30-per-page pagination is directly verifiable
	const pagedDatasetId = 'e2e-paged-35'
	const shortWav = createSyntheticWav(100)
	const shortSha = sha256Hex(shortWav)
	const pagedSamples: ManifestSample[] = Array.from({ length: 35 }, (_, idx) => {
		const num = String(idx + 1).padStart(2, '0')
		return {
			sampleId: `pg_${num}`,
			tier: idx % 2 === 0 ? 'tier0_smoke' : 'tier1_golden',
			audio: {
				relativePath: 'audio/short.wav',
				sha256: shortSha,
				durationMs: 100,
				sampleRate: 16000,
				speechOnsetMs: 10,
				speechOffsetMs: 90,
			},
			groundTruth: {
				language: idx % 3 === 0 ? 'zh' : 'en',
				refFormatted: `Pagination sample ${num}.`,
				refSpoken: `pagination sample ${num}`,
				entities: [],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: idx % 2 === 0 ? 'en_mfa_latency' : 'entity_and_itn',
				subslice: 'paged',
				domain: 'synthetic',
				acoustic: 'clean',
				phenomena: [],
				speakerId: `spk_${(idx % 5) + 1}`,
				source: 'synthetic',
				hasWordAlignments: false,
			},
		}
	})
	const pagedCard = writeDatasetOnDisk({
		datasetsRoot,
		datasetId: pagedDatasetId,
		name: 'E2E Paged 35',
		description: '35-sample fixture verifying 30-per-page Cases Explorer pagination',
		samples: pagedSamples,
		audioFiles: { 'short.wav': shortWav },
	})

	const toCatalogEntry = (card: DatasetCard) => ({
		datasetId: card.datasetId,
		name: card.name,
		version: card.version,
		relativeDir: card.datasetId,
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
	})

	const catalog: DatasetCatalog = {
		schemaVersion: '1.0',
		updatedAt: new Date().toISOString(),
		datasets: [toCatalogEntry(smokeCard), toCatalogEntry(pagedCard)],
	}
	writeFileSync(join(datasetsRoot, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`)

	const runsRoot = join(tempDataDir, 'runs')
	const seedDb = new EvalDatabase(join(tempDataDir, 'eval.sqlite'))

	const adapterBase = new DeterministicMockAdapter({
		providerId: 'mock',
		behaviors: {
			mfa_01: { batchText: 'Hello spido workbench.' },
			ent_02: { batchText: '今天用kube发布。' },
			cs_03: { batchText: 'We shipped v2.5 today' }, // Norm MER = 0%, Fmt MER > 0% -> Formatting tab
			sil_04: { batchText: 'Thank you.' }, // False emission -> Redlines tab
		},
	})
	const adapterHotwords = new DeterministicMockAdapter({
		providerId: 'mock',
		behaviors: {
			mfa_01: { batchText: 'Hello Speedo workbench.' },
			ent_02: { batchText: '今天用Kubernetes发布。' },
			cs_03: { batchText: 'We shipped v2.5, today.' },
			sil_04: { batchText: '' },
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
			cs_03: {
				partials: [{ afterChunk: 2, text: 'We shipped v2.5, today.', isFinal: true }],
			},
			sil_04: { partials: [] },
		},
	})

	const r1 = await executeEvaluationRun({
		datasetsRoot,
		runsRoot,
		evalDb: seedDb,
		adapter: adapterBase,
		mode: 'batch',
		selector: { datasetId },
		skipWarmup: true,
	})
	const r2 = await executeEvaluationRun({
		datasetsRoot,
		runsRoot,
		evalDb: seedDb,
		adapter: adapterHotwords,
		mode: 'batch',
		selector: { datasetId },
		invokeConfig: { hotwords: ['Kubernetes', 'Speedo'] },
		skipWarmup: true,
	})
	const r3 = await executeEvaluationRun({
		datasetsRoot,
		runsRoot,
		evalDb: seedDb,
		adapter: adapterStream,
		mode: 'streaming',
		selector: { datasetId },
		invokeConfig: { chunkMs: 100 },
		skipWarmup: true,
	})

	const groupId = 'grp_e2e_smoke'
	seedDb.upsertGroup({
		groupId,
		name: 'E2E Batch vs Hotwords vs Streaming',
		description: 'Playwright L4 seeded comparison group',
		datasetId,
		selector: { datasetId },
		selectedSamplesSha256: r1.run.selectedSamplesSha256,
		baselineRunId: r1.run.runId,
		runIds: [r1.run.runId, r2.run.runId, r3.run.runId],
		status: 'completed',
		createdAt: new Date().toISOString(),
		completedAt: new Date().toISOString(),
	})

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
			run: r1.run,
			slices: r1.scored.sliceAggregates,
			badCases: analyzeBadCases(r1.run.runId, smokeSamples, r1.scored.sampleScores),
			samples: smokeSamples
				.map((sample, i) => {
					const score = r1.scored.sampleScores[i]
					return score ? { sample, score } : null
				})
				.filter((x): x is NonNullable<typeof x> => x !== null),
		},
	})
	seedDb.insertAiEvaluation(
		{
			evalId,
			scope: 'run',
			targetId: r1.run.runId,
			title: `Run · ${r1.run.providerId}`,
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

	// Seed isolated TTS workbench runs, human rating, Blind A/B votes & 5.0 podcast anchor
	const ttsAnchorsRoot = join(tempDataDir, 'tts', 'anchors')
	mkdirSync(ttsAnchorsRoot, { recursive: true })
	writeFileSync(join(ttsAnchorsRoot, 'podcast-anchor-zh.wav'), createSyntheticWav(1200))

	const builtinTtsSuitesDir = resolve('tts-suites')
	const ttsRunsRoot = join(tempDataDir, 'tts', 'runs')
	mkdirSync(ttsRunsRoot, { recursive: true })
	const mockTts = new MockTtsAdapter()

	const ttsClean = await executeTtsEvaluationRun({
		evalDb: seedDb,
		ttsSuiteSources: builtinTtsSuitesDir,
		ttsRunsRoot,
		adapter: mockTts,
		selector: { datasetId: 'tts-smoke-v1.0', maxSamples: 4 },
		voiceId: 'mock-clean',
		mode: 'sync',
		repeatCount: 1,
		kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
		mockEnabled: true,
	})
	const ttsNoisy = await executeTtsEvaluationRun({
		evalDb: seedDb,
		ttsSuiteSources: builtinTtsSuitesDir,
		ttsRunsRoot,
		adapter: mockTts,
		selector: { datasetId: 'tts-smoke-v1.0', maxSamples: 4 },
		voiceId: 'mock-noisy',
		mode: 'sync',
		repeatCount: 1,
		kiwyBaseUrl: 'http://127.0.0.1:37070/v1',
		mockEnabled: true,
	})

	const firstTtsSampleId = ttsClean.scores[0]?.sampleId
	if (firstTtsSampleId) {
		seedDb.tts.upsertHumanRating({
			runId: ttsClean.run.runId,
			sampleId: firstTtsSampleId,
			repeatIndex: 0,
			score05: 4.5,
			defectTags: [],
			note: 'Clean seeded studio voice',
			ratedAt: new Date().toISOString(),
		})
		rescoreTtsRun({
			evalDb: seedDb,
			ttsSuiteSources: builtinTtsSuitesDir,
			ttsRunsRoot,
			runId: ttsClean.run.runId,
		})
	}

	for (let i = 0; i < Math.min(2, ttsClean.scores.length); i++) {
		const sc = ttsClean.scores[i]
		if (!sc) continue
		seedDb.tts.insertAbVote({
			voteId: `ab_e2e_${i}`,
			datasetId: 'tts-smoke-v1.0',
			sampleId: sc.sampleId,
			runAId: ttsClean.run.runId,
			runBId: ttsNoisy.run.runId,
			winner: 'a',
			source: 'human',
			loudnessMatched: true,
			note: 'Seeded E2E preference',
			createdAt: new Date().toISOString(),
		})
	}
	seedDb.close()

	const handle = createSpeedoServer({
		port,
		hostname: '127.0.0.1',
		dataDir: tempDataDir,
		builtinSuitesDir: datasetsRoot,
		builtinTtsSuitesDir,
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
