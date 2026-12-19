import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DatasetCard, ManifestSample } from '@speedo/shared'

import {
	AppSettingsStore,
	DeterministicMockAdapter,
	EvalDatabase,
	executeEvaluationRun,
	loadDatasetBundle,
	rescoreExistingRun,
	selectDatasetSamples,
} from '../../src/index.ts'

const tempDirs: string[] = []

afterEach(() => {
	for (;;) {
		const dir = tempDirs.pop()
		if (!dir) break
		rmSync(dir, { recursive: true, force: true })
	}
})

function makeCanonicalShortWav(durationMs = 200, sampleRate = 16000): Uint8Array {
	const numSamples = Math.floor((sampleRate * durationMs) / 1000)
	const dataLen = numSamples * 2
	const buf = new ArrayBuffer(44 + dataLen)
	const view = new DataView(buf)
	const bytes = new Uint8Array(buf)
	const writeAscii = (off: number, s: string) => {
		for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i)
	}
	writeAscii(0, 'RIFF')
	view.setUint32(4, 36 + dataLen, true)
	writeAscii(8, 'WAVE')
	writeAscii(12, 'fmt ')
	view.setUint32(16, 16, true)
	view.setUint16(20, 1, true)
	view.setUint16(22, 1, true)
	view.setUint32(24, sampleRate, true)
	view.setUint32(28, sampleRate * 2, true)
	view.setUint16(32, 2, true)
	view.setUint16(34, 16, true)
	writeAscii(36, 'data')
	view.setUint32(40, dataLen, true)
	return bytes
}

function createSyntheticDataset(rootDir: string): string {
	const dsDir = join(rootDir, 'datasets', 'synth-v1.0')
	const audioDir = join(dsDir, 'audio', '00')
	mkdirSync(audioDir, { recursive: true })

	const wav = makeCanonicalShortWav(200, 16000)
	const wavSha = createHash('sha256').update(wav).digest('hex')
	const relAudio = `audio/00/${wavSha}.wav`
	mkdirSync(join(dsDir, 'audio', wavSha.slice(0, 2)), { recursive: true })
	const actualRel = `audio/${wavSha.slice(0, 2)}/${wavSha}.wav`
	writeFileSync(join(dsDir, actualRel), wav)

	const samples: ManifestSample[] = [
		{
			sampleId: 'zhen_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: actualRel,
				sha256: wavSha,
				durationMs: 200,
				sampleRate: 16000,
				speechOnsetMs: 20,
				speechOffsetMs: 180,
			},
			groundTruth: {
				language: 'zh-en',
				refFormatted: '部署了 v2.5 接口。',
				refSpoken: '部署了 v two point five 接口',
				entities: ['v2.5'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [
				{ unit: '部', startMs: 20, endMs: 50 },
				{ unit: '署', startMs: 50, endMs: 80 },
				{ unit: '了', startMs: 80, endMs: 100 },
				{ unit: 'v', startMs: 100, endMs: 120 },
				{ unit: 'two', startMs: 120, endMs: 135 },
				{ unit: 'point', startMs: 135, endMs: 150 },
				{ unit: 'five', startMs: 150, endMs: 165 },
				{ unit: '接', startMs: 165, endMs: 172 },
				{ unit: '口', startMs: 172, endMs: 180 },
			],
			tags: {
				slice: 'zhen_codeswitch',
				subslice: 'ascend_spontaneous',
				domain: 'tech',
				acoustic: 'clean',
				phenomena: ['code_switching', 'mfa_word_timestamps'],
				speakerId: 'spk_a',
				source: 'synth',
				hasWordAlignments: true,
			},
		},
		{
			sampleId: 'silence_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: actualRel,
				sha256: wavSha,
				durationMs: 200,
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
				domain: 'adversarial_fixture',
				acoustic: 'digital_silence',
				phenomena: ['hallucination_guard'],
				speakerId: '__fixture__',
				source: 'synth',
				hasWordAlignments: false,
			},
		},
	]
	void relAudio

	const manifestContent = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	const manifestPath = join(dsDir, 'manifest.jsonl')
	writeFileSync(manifestPath, manifestContent)
	const manifestSha = createHash('sha256').update(manifestContent).digest('hex')

	const card: DatasetCard = {
		datasetId: 'synth-v1.0',
		name: 'Synthetic Isolated Fixture',
		version: '1.0.0',
		description: 'Isolated test bundle',
		manifestFile: 'manifest.jsonl',
		manifestSha256: manifestSha,
		sampleCount: 2,
		speechSampleCount: 1,
		nonSpeechCount: 1,
		mfaWordAlignedSamples: 1,
		totalDurationMs: 400,
		audioFormat: '16000Hz_16bit_mono_pcm_wav',
		alignerInfo: 'synthetic',
		tierBreakdown: { tier0_smoke: 2 },
		sliceBreakdown: { zhen_codeswitch: 1, redline_and_longform: 1 },
		languageBreakdown: { 'zh-en': 1, none: 1 },
		createdAt: new Date().toISOString(),
	}
	writeFileSync(join(dsDir, 'dataset.json'), `${JSON.stringify(card, null, 2)}\n`)
	return join(rootDir, 'datasets')
}

describe('Isolated End-to-End Evaluation Lifecycle, Granular Selector & Zero-Cost Rescore', () => {
	test('runs batch & streaming tracks, filters at arbitrary granularity, and preserves audit tags across rescore', async () => {
		const root = mkdtempSync(join(tmpdir(), 'speedo-test-'))
		tempDirs.push(root)

		const datasetsRoot = createSyntheticDataset(root)
		const runsRoot = join(root, 'runs')
		const appStore = new AppSettingsStore(join(root, 'app.sqlite'), {})
		const evalDb = new EvalDatabase(join(root, 'eval.sqlite'))

		try {
			appStore.update({
				azureMai: { baseUrl: 'https://larky.example.com/mai', apiKey: 'lky_test_secret' },
			})
			expect(appStore.get().azureMai.baseUrl).toBe('https://larky.example.com/mai')

			const bundle = loadDatasetBundle(datasetsRoot, 'synth-v1.0')
			const speechOnly = selectDatasetSamples(bundle, {
				datasetId: 'synth-v1.0',
				fixtureMode: 'exclude',
				requireWordAlignments: true,
			})
			expect(speechOnly.samples.map((s) => s.sampleId)).toEqual(['zhen_01'])

			const adapter = new DeterministicMockAdapter({
				behaviors: {
					zhen_01: {
						batchText: '部署了 v2.5 接口。',
						partials: [
							{ afterChunk: 0, text: '部署' },
							{ afterChunk: 1, text: '部署了 v2.5 接口。', isFinal: true },
						],
					},
					silence_01: {
						batchText: '',
					},
				},
			})

			const batchRes = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter,
				mode: 'batch',
				selector: { datasetId: 'synth-v1.0' },
			})

			const allAgg = batchRes.scored.sliceAggregates.find((a) => a.sliceKey === 'ALL')
			expect(allAgg?.sampleCount).toBe(2)
			expect(allAgg?.normMer).toBe(0)
			expect(allAgg?.fmtMer).toBe(0)
			expect(allAgg?.entityFnr).toBe(0)
			expect(allAgg?.falseEmissionRate).toBe(0)

			// Attach human blind-listening audit tag and verify Zero-Cost Rescore preserves it
			evalDb.db
				.query(
					'UPDATE sample_scores SET audit_tag = ?, audit_note = ? WHERE run_id = ? AND sample_id = ?',
				)
				.run('confirmed_model_bug', 'verified by ear', batchRes.run.runId, 'zhen_01')

			rescoreExistingRun({
				datasetsRoot,
				evalDb,
				runId: batchRes.run.runId,
			})

			const afterRescore = evalDb.getSampleScores(batchRes.run.runId)
			const zhenScore = afterRescore.find((s) => s.sampleId === 'zhen_01')
			expect(zhenScore?.auditTag).toBe('confirmed_model_bug')
			expect(zhenScore?.auditNote).toBe('verified by ear')

			// Run Streaming track with 100ms chunks
			const streamRes = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter,
				mode: 'streaming',
				selector: { datasetId: 'synth-v1.0', slices: ['zhen_codeswitch'] },
				invokeConfig: { chunkMs: 100 },
				skipWarmup: true,
			})
			expect(streamRes.run.selectedSampleCount).toBe(1)
			const streamAll = streamRes.scored.sliceAggregates.find((a) => a.sliceKey === 'ALL')
			expect(streamAll?.normMer).toBe(0)
			expect(streamAll?.ttftP50Ms).not.toBeNull()
		} finally {
			appStore.close()
			evalDb.close()
		}
	})
})
