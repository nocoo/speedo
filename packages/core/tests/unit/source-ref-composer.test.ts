import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { DatasetCard, ManifestSample } from '@speedo/shared'

import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import { alignDatasetSamples } from '../../src/dataset/aligner.ts'
import { composeReferenceSuite } from '../../src/dataset/composer.ts'
import {
	buildActiveSuiteSources,
	loadDatasetBundle,
	loadDatasetCatalog,
	sha256Hex,
} from '../../src/dataset/loader.ts'

function writeMiniSourceSuite(
	rootDir: string,
	datasetId: string,
	samples: Array<{
		sampleId: string
		lang: string
		text: string
		pcmSeed: number
		nonSpeech?: boolean
	}>,
): void {
	const dsDir = join(rootDir, datasetId)
	mkdirSync(join(dsDir, 'audio'), { recursive: true })
	const lines: ManifestSample[] = samples.map((s) => {
		const pcm = new Uint8Array(3200)
		pcm.fill(s.pcmSeed & 0xff)
		const wav = buildCanonicalPcm16MonoWav(pcm, 16000)
		const relPath = `audio/${s.sampleId}.wav`
		writeFileSync(join(dsDir, relPath), wav)
		return {
			sampleId: s.sampleId,
			tier: 'tier1_golden',
			audio: {
				relativePath: relPath,
				sha256: sha256Hex(wav),
				durationMs: 100,
				sampleRate: 16000,
				speechOnsetMs: s.nonSpeech ? null : 10,
				speechOffsetMs: s.nonSpeech ? null : 90,
			},
			groundTruth: {
				language: s.lang,
				refFormatted: s.text,
				refSpoken: s.text.toLowerCase(),
				entities: [],
				isNonSpeechFixture: Boolean(s.nonSpeech),
			},
			wordAlignments: s.nonSpeech ? [] : [{ unit: 'hello', startMs: 10, endMs: 90 }],
			tags: {
				slice: `slice_${s.lang}`,
				subslice: `sub_${s.lang}`,
				domain: 'general',
				acoustic: 'clean',
				phenomena: [],
				speakerId: `spk_${s.sampleId}`,
				source: datasetId,
				hasWordAlignments: !s.nonSpeech,
			},
		}
	})
	const manifestText = `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`
	const card: DatasetCard = {
		datasetId,
		name: `Source ${datasetId}`,
		version: '1.0.0',
		description: `Canonical description for ${datasetId}`,
		manifestFile: 'manifest.jsonl',
		manifestSha256: sha256Hex(Buffer.from(manifestText, 'utf8')),
		sampleCount: lines.length,
		speechSampleCount: lines.filter((l) => !l.groundTruth.isNonSpeechFixture).length,
		nonSpeechCount: lines.filter((l) => l.groundTruth.isNonSpeechFixture).length,
		mfaWordAlignedSamples: lines.filter((l) => l.wordAlignments.length > 0).length,
		totalDurationMs: lines.length * 100,
		audioFormat: '16kHz PCM16 WAV',
		alignerInfo: 'test',
		tierBreakdown: { tier1_golden: lines.length },
		sliceBreakdown: {},
		languageBreakdown: {},
		createdAt: '2026-12-23T00:00:00Z',
	}
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifestText, 'utf8')
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card, null, 2), 'utf8')
}

describe('Zero-Copy sourceRef Suites & Catalog Description Hydration', () => {
	test('composes cross-root sourceRef suite with zero WAV copies, dedups audio, and resolves paths', async () => {
		const rootA = mkdtempSync(join(tmpdir(), 'speedo-ref-a-'))
		const rootB = mkdtempSync(join(tmpdir(), 'speedo-ref-b-'))
		try {
			writeMiniSourceSuite(rootA, 'src-en-v1.0', [
				{ sampleId: 'en_1', lang: 'en', text: 'Hello world.', pcmSeed: 11 },
				{ sampleId: 'en_dup', lang: 'en', text: 'Hello world.', pcmSeed: 11 },
			])
			writeMiniSourceSuite(rootB, 'src-ja-v1.0', [
				{ sampleId: 'ja_1', lang: 'ja', text: 'こんにちは。', pcmSeed: 22 },
				{ sampleId: 'sil_1', lang: 'none', text: '', pcmSeed: 0, nonSpeech: true },
			])

			// Write a stale catalog.json missing description on rootB to verify hydration
			writeFileSync(
				join(rootB, 'catalog.json'),
				JSON.stringify({
					schemaVersion: '1.0.0',
					updatedAt: '2026-12-23T00:00:00Z',
					datasets: [
						{
							datasetId: 'src-ja-v1.0',
							name: 'Source src-ja-v1.0',
							version: '1.0.0',
							relativeDir: 'src-ja-v1.0',
							manifestSha256: 'x',
							sampleCount: 2,
							speechSampleCount: 1,
							nonSpeechCount: 1,
							mfaWordAlignedSamples: 1,
							totalDurationMs: 200,
							tiers: {},
							slices: {},
							languages: {},
							createdAt: '2026-12-23T00:00:00Z',
						},
					],
				}),
			)
			const hydratedCatalog = loadDatasetCatalog(rootB)
			expect(hydratedCatalog.datasets[0]?.description).toBe('Canonical description for src-ja-v1.0')

			const sources = buildActiveSuiteSources({
				builtinSuitesDir: rootA,
				envSuitePaths: [rootB],
			})

			const composed = composeReferenceSuite({
				targetRootDir: rootB,
				datasetId: 'focus-mixed-v1.0',
				name: 'Focus Mixed',
				description: 'Zero-copy composed focus suite across EN, JA, and silence.',
				sources,
				items: [
					{ sourceDatasetId: 'src-en-v1.0', sourceSampleId: 'en_1', sliceOverride: 'focus_en' },
					{ sourceDatasetId: 'src-en-v1.0', sourceSampleId: 'en_dup' }, // duplicate sha256 -> skipped
					{ sourceDatasetId: 'src-ja-v1.0', sourceSampleId: 'ja_1', sliceOverride: 'focus_ja' },
					{ sourceDatasetId: 'src-ja-v1.0', sourceSampleId: 'sil_1' },
				],
			})

			expect(composed.includedCount).toBe(3)
			expect(composed.skippedDuplicates).toBe(1)
			expect(composed.card.composedFrom).toEqual(['src-en-v1.0', 'src-ja-v1.0'])
			expect(existsSync(join(composed.datasetDir, 'audio'))).toBe(false)

			const loaded = loadDatasetBundle(sources, 'focus-mixed-v1.0')
			expect(loaded.samples).toHaveLength(3)
			expect(loaded.samples[0]?.tags.slice).toBe('focus_en')
			expect(loaded.samples[0]?.sourceRef).toEqual({ datasetId: 'src-en-v1.0', sampleId: 'en_1' })
			expect(loaded.samples[0]?.wordAlignments).toHaveLength(1)
			for (const s of loaded.samples) {
				const absPath = resolve(loaded.datasetDir, s.audio.relativePath)
				expect(existsSync(absPath)).toBe(true)
				expect(readFileSync(absPath).byteLength).toBeGreaterThan(44)
			}

			// Aligner rejects sourceRef suites cleanly so lightweight manifests are never overwritten
			await expect(
				alignDatasetSamples({
					datasetsRoot: sources,
					datasetId: 'focus-mixed-v1.0',
					baseUrl: 'http://127.0.0.1:37070/v1',
					mockEnabled: true,
				}),
			).rejects.toThrow(/zero-copy sourceRef suite/)
		} finally {
			rmSync(rootA, { recursive: true, force: true })
			rmSync(rootB, { recursive: true, force: true })
		}
	})
})
