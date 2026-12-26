import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type {
	BatchTraceFile,
	DatasetCard,
	DatasetCatalog,
	ManifestSample,
	ProviderCapabilities,
} from '@speedo/shared'

import { runSpeedoCli } from '../../src/cli/commands.ts'
import {
	buildCanonicalPcm16MonoWav,
	composeReferenceSuite,
	createSpeedoRouter,
	EvalDatabase,
	importBatchTracesBundle,
	mergeStoredProviderDescriptors,
	parseTarEntries,
	readTraceBundleFiles,
	rescoreExistingRun,
} from '../../src/index.ts'

const cleanupDirs: string[] = []

afterEach(() => {
	for (;;) {
		const dir = cleanupDirs.pop()
		if (!dir) break
		rmSync(dir, { recursive: true, force: true })
	}
})

function makeToneWav(durationMs = 120, sampleRate: 8000 | 16000 = 16000): Uint8Array {
	const frames = Math.floor((sampleRate * durationMs) / 1000)
	const pcm = new Uint8Array(frames * 2)
	const view = new DataView(pcm.buffer)
	for (let i = 0; i < frames; i++) {
		view.setInt16(i * 2, Math.round(Math.sin((2 * Math.PI * 330 * i) / sampleRate) * 4000), true)
	}
	return buildCanonicalPcm16MonoWav(pcm, sampleRate)
}

function buildTarArchive(
	files: Array<{ name: string; content: Uint8Array; typeFlag?: string }>,
): Uint8Array<ArrayBuffer> {
	const blocks: Uint8Array[] = []
	const encoder = new TextEncoder()

	const writeHeader = (name: string, size: number, typeFlag = '0') => {
		const header = new Uint8Array(512)
		const nameBytes = encoder.encode(name)
		header.set(nameBytes.subarray(0, Math.min(100, nameBytes.length)), 0)
		header.set(encoder.encode('0000644\0'), 100)
		header.set(encoder.encode('0000000\0'), 108)
		header.set(encoder.encode('0000000\0'), 116)
		header.set(encoder.encode(`${size.toString(8).padStart(11, '0')}\0`), 124)
		header.set(encoder.encode('00000000000\0'), 136)
		header.fill(0x20, 148, 156)
		header[156] = typeFlag.charCodeAt(0)
		header.set(encoder.encode('ustar\0'), 257)
		header.set(encoder.encode('00'), 263)
		let chksum = 0
		for (let i = 0; i < 512; i++) chksum += header[i] ?? 0
		header.set(encoder.encode(`${chksum.toString(8).padStart(6, '0')}\0 `), 148)
		return header
	}

	for (const file of files) {
		if (file.name.length > 95) {
			const namePayload = encoder.encode(`${file.name}\0`)
			blocks.push(writeHeader('././@LongLink', namePayload.byteLength, 'L'))
			const padLong = Math.ceil(namePayload.byteLength / 512) * 512
			const paddedLong = new Uint8Array(padLong)
			paddedLong.set(namePayload)
			blocks.push(paddedLong)
		}
		blocks.push(writeHeader(file.name, file.content.byteLength, file.typeFlag ?? '0'))
		const pad = Math.ceil(file.content.byteLength / 512) * 512
		if (pad > 0) {
			const padded = new Uint8Array(pad)
			padded.set(file.content)
			blocks.push(padded)
		}
	}
	blocks.push(new Uint8Array(1024))
	const total = blocks.reduce((acc, b) => acc + b.byteLength, 0)
	const out = new Uint8Array(total)
	let off = 0
	for (const b of blocks) {
		out.set(b, off)
		off += b.byteLength
	}
	return out
}

function seedFixtureSuite(): {
	rootDir: string
	datasetsRoot: string
	runsRoot: string
	evalDbPath: string
	datasetId: string
	manifestSha256: string
} {
	const rootDir = mkdtempSync(join(tmpdir(), 'speedo-import-unit-'))
	cleanupDirs.push(rootDir)
	const datasetsRoot = join(rootDir, 'suites')
	const datasetId = 'colab-unit-v1.0'
	const dsDir = join(datasetsRoot, datasetId)
	const audioDir = join(dsDir, 'audio')
	mkdirSync(audioDir, { recursive: true })

	const wav = makeToneWav(120, 16000)
	const sha = createHash('sha256').update(wav).digest('hex')
	writeFileSync(join(audioDir, 's1.wav'), wav)
	writeFileSync(join(audioDir, 's2.wav'), wav)

	const samples: ManifestSample[] = [
		{
			sampleId: 's1',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/s1.wav',
				sha256: sha,
				durationMs: 120,
				sampleRate: 16000,
				speechOnsetMs: 10,
				speechOffsetMs: 110,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Hello Speedo Colab.',
				refSpoken: 'hello speedo colab',
				entities: ['Speedo'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [
				{ unit: 'hello', startMs: 10, endMs: 40 },
				{ unit: 'speedo', startMs: 40, endMs: 75 },
				{ unit: 'colab', startMs: 75, endMs: 110 },
			],
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'librispeech_clean',
				domain: 'general',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk-1',
				source: 'unit',
				hasWordAlignments: true,
			},
		},
		{
			sampleId: 's2',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/s2.wav',
				sha256: sha,
				durationMs: 120,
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
				domain: 'redline',
				acoustic: 'silence',
				phenomena: [],
				speakerId: 'spk-ns',
				source: 'unit',
				hasWordAlignments: false,
			},
		},
	]

	const manifestText = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	const manifestSha256 = createHash('sha256').update(manifestText).digest('hex')
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifestText)

	const card: DatasetCard = {
		datasetId,
		name: 'Colab Unit Suite',
		version: '1.0.0',
		description: 'Unit fixture for trace import',
		manifestFile: 'manifest.jsonl',
		manifestSha256,
		sampleCount: 2,
		speechSampleCount: 1,
		nonSpeechCount: 1,
		mfaWordAlignedSamples: 1,
		totalDurationMs: 240,
		audioFormat: '16000Hz_16bit_mono_pcm_wav',
		alignerInfo: 'unit',
		tierBreakdown: { tier0_smoke: 2 },
		sliceBreakdown: { en_mfa_latency: 1, redline_and_longform: 1 },
		subsliceBreakdown: { librispeech_clean: 1, redline_nonspeech: 1 },
		languageBreakdown: { en: 1, none: 1 },
		createdAt: '2026-12-25T00:00:00Z',
	}
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card, null, 2))

	const catalog: DatasetCatalog = {
		schemaVersion: '1.0.0',
		updatedAt: '2026-12-25T00:00:00Z',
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
				totalDurationMs: 240,
				tiers: card.tierBreakdown,
				slices: card.sliceBreakdown,
				languages: card.languageBreakdown,
				createdAt: card.createdAt,
			},
		],
	}
	writeFileSync(join(datasetsRoot, 'catalog.json'), JSON.stringify(catalog, null, 2))

	return {
		rootDir,
		datasetsRoot,
		runsRoot: join(rootDir, 'runs'),
		evalDbPath: join(rootDir, 'eval.sqlite'),
		datasetId,
		manifestSha256,
	}
}

const DEFAULT_CAPABILITIES: ProviderCapabilities = {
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

function makeFixtureBundleFiles(datasetId: string, manifestSha256: string) {
	const enc = new TextEncoder()
	const manifest = {
		schemaVersion: '1.0.0',
		provider: {
			providerId: 'colab-parakeet-v2',
			adapterKind: 'colab-faster-whisper',
			displayName: 'Parakeet TDT v2 (Colab G4)',
			modelName: 'nvidia/parakeet-tdt-0.6b-v2',
			modelVersion: 'rev-abc123',
			location: 'local',
			capabilities: DEFAULT_CAPABILITIES,
		},
		envSnapshot: {
			gpu: 'NVIDIA RTX PRO 6000 Blackwell',
			backend: 'faster-whisper',
		},
		invokeConfig: {
			concurrency: 1,
			extraParams: { dtype: 'float16' },
		},
		runs: [
			{
				datasetId,
				manifestSha256,
				batchWallMs: 40,
				startedAt: '2026-12-25T10:00:00Z',
				completedAt: '2026-12-25T10:00:01Z',
			},
		],
	}
	const trace1: BatchTraceFile = {
		kind: 'batch_trace',
		sampleId: 's1',
		startedAtIso: '2026-12-25T10:00:00Z',
		wallElapsedMs: 25,
		callStatus: 'ok',
		output: {
			text: 'Hello Speedo Colab.',
			words: [
				{ word: 'Hello', startMs: 10, endMs: 40 },
				{ word: 'Speedo', startMs: 40, endMs: 75 },
				{ word: 'Colab', startMs: 75, endMs: 110 },
			],
			engineReportedDecodeMs: 20,
			rawPayload: { language: 'en' },
		},
	}
	const trace2: BatchTraceFile = {
		kind: 'batch_trace',
		sampleId: 's2',
		startedAtIso: '2026-12-25T10:00:00Z',
		wallElapsedMs: 15,
		callStatus: 'ok',
		output: {
			text: '',
			engineReportedDecodeMs: 10,
			rawPayload: { language: 'en' },
		},
	}
	return [
		{ name: 'run_manifest.json', content: enc.encode(JSON.stringify(manifest, null, 2)) },
		{ name: `${datasetId}/traces/s1.batch.json`, content: enc.encode(JSON.stringify(trace1)) },
		{ name: `${datasetId}/traces/s2.batch.json`, content: enc.encode(JSON.stringify(trace2)) },
	]
}

describe('importBatchTracesBundle & tar parser', () => {
	test('parses standard, GNU long-name, and PAX tar entries while rejecting traversal', () => {
		const enc = new TextEncoder()
		const longName = `very/deep/${'segment_'.repeat(14)}trace.json`
		const paxBody = `path=pax/sub/file.json\n`
		const paxLine = `${paxBody.length + String(paxBody.length + 3).length} ${paxBody}`
		const tar = buildTarArchive([
			{ name: longName, content: enc.encode('long-ok') },
			{ name: 'PaxHeader', content: enc.encode(paxLine), typeFlag: 'x' },
			{ name: 'placeholder.json', content: enc.encode('pax-ok') },
		])
		const map = parseTarEntries(tar)
		expect(new TextDecoder().decode(map.get(longName))).toBe('long-ok')
		expect(new TextDecoder().decode(map.get('pax/sub/file.json'))).toBe('pax-ok')

		const evilTar = buildTarArchive([{ name: '../escape.json', content: enc.encode('bad') }])
		expect(() => parseTarEntries(evilTar)).toThrow('Path traversal')
	})

	test('imports .tar.gz and .tar.zst bundles, scores natively, supports rescore and Web overview', async () => {
		const fx = seedFixtureSuite()
		const files = makeFixtureBundleFiles(fx.datasetId, fx.manifestSha256)
		const tarBytes = buildTarArchive(files)
		const gzPath = join(fx.rootDir, 'traces.tar.gz')
		const zstPath = join(fx.rootDir, 'traces.tar.zst')
		writeFileSync(gzPath, Bun.gzipSync(tarBytes))
		writeFileSync(zstPath, Bun.zstdCompressSync(tarBytes))

		expect(readTraceBundleFiles(zstPath).has('run_manifest.json')).toBe(true)

		const evalDb = new EvalDatabase(fx.evalDbPath)
		try {
			const dry = importBatchTracesBundle({
				bundlePath: gzPath,
				datasetsRoot: fx.datasetsRoot,
				runsRoot: fx.runsRoot,
				evalDb,
				dryRun: true,
			})
			expect(dry.dryRun).toBe(true)
			expect(dry.importedRuns[0]?.traceCount).toBe(2)
			expect(evalDb.listRuns().length).toBe(0)

			const imported = importBatchTracesBundle({
				bundlePath: gzPath,
				datasetsRoot: fx.datasetsRoot,
				runsRoot: fx.runsRoot,
				evalDb,
			})
			expect(imported.providerId).toBe('colab-parakeet-v2')
			expect(imported.importedRuns.length).toBe(1)
			const runSummary = imported.importedRuns[0]
			expect(runSummary?.normMer).toBe(0)
			expect(runSummary?.fmtMer).toBe(0)
			expect(runSummary?.rtfxThroughput).toBeGreaterThan(0)
			expect(runSummary?.rtfxEngine).toBeGreaterThan(0)

			const stored = evalDb.listStoredProviders()
			expect(stored.map((p) => p.providerId)).toContain('colab-parakeet-v2')

			const merged = mergeStoredProviderDescriptors([], stored)
			expect(merged[0]?.integration.configGroup).toBe('none')
			expect(merged[0]?.displayName).toBe('Parakeet TDT v2 (Colab G4)')

			const rescored = rescoreExistingRun({
				datasetsRoot: fx.datasetsRoot,
				runsRoot: fx.runsRoot,
				evalDb,
				runId: runSummary?.runId ?? '',
			})
			expect(rescored.sampleScores.length).toBe(2)

			const router = createSpeedoRouter({
				dataDir: fx.rootDir,
				builtinSuitesDir: fx.datasetsRoot,
				mockProviders: true,
			})
			try {
				const ovRes = await router.fetch(new Request('http://localhost/api/stt/overview'))
				expect(ovRes.status).toBe(200)
				const ov = (await ovRes.json()) as {
					providers: Array<{ providerId: string; displayName: string }>
					runs: Array<{ run: { runId: string; providerId: string } }>
				}
				expect(ov.providers.some((p) => p.providerId === 'colab-parakeet-v2')).toBe(true)
				expect(ov.runs.some((r) => r.run.runId === runSummary?.runId)).toBe(true)

				const cmpRes = await router.fetch(
					new Request('http://localhost/api/stt/compare', {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({
							baselineRunId: runSummary?.runId,
							candidateRunId: runSummary?.runId,
						}),
					}),
				)
				expect(cmpRes.status).toBe(200)
			} finally {
				router.close()
			}
		} finally {
			evalDb.close()
		}
	})

	test('rejects manifest SHA-256 mismatch and supports directory bundle via CLI', async () => {
		const fx = seedFixtureSuite()
		const badDir = join(fx.rootDir, 'bad-bundle')
		mkdirSync(join(badDir, fx.datasetId, 'traces'), { recursive: true })
		const badFiles = makeFixtureBundleFiles(fx.datasetId, '0'.repeat(64))
		for (const f of badFiles) {
			writeFileSync(join(badDir, f.name), f.content)
		}

		const evalDb = new EvalDatabase(fx.evalDbPath)
		try {
			expect(() =>
				importBatchTracesBundle({
					bundlePath: badDir,
					datasetsRoot: fx.datasetsRoot,
					runsRoot: fx.runsRoot,
					evalDb,
				}),
			).toThrow('Manifest SHA-256 mismatch')
		} finally {
			evalDb.close()
		}

		const goodDir = join(fx.rootDir, 'good-bundle')
		mkdirSync(join(goodDir, fx.datasetId, 'traces'), { recursive: true })
		for (const f of makeFixtureBundleFiles(fx.datasetId, fx.manifestSha256)) {
			writeFileSync(join(goodDir, f.name), f.content)
		}

		const lines: string[] = []
		await runSpeedoCli(['import-traces', goodDir, '--json'], {
			dataDir: fx.rootDir,
			builtinSuitesDir: fx.datasetsRoot,
			write: (l) => lines.push(l),
		})
		const parsed = JSON.parse(lines.join('\n')) as {
			providerId: string
			importedRuns: Array<{ runId: string; normMer: number }>
		}
		expect(parsed.providerId).toBe('colab-parakeet-v2')
		expect(parsed.importedRuns[0]?.normMer).toBe(0)

		const modelLines: string[] = []
		await runSpeedoCli(['models', '--json'], {
			dataDir: fx.rootDir,
			builtinSuitesDir: fx.datasetsRoot,
			write: (l) => modelLines.push(l),
		})
		const modelsJson = JSON.parse(modelLines.join('\n')) as {
			providers: Array<{ providerId: string }>
		}
		expect(modelsJson.providers.some((p) => p.providerId === 'colab-parakeet-v2')).toBe(true)
	})

	test('derives composed focus suites zero-copy and skips existing completed runs idempotently', async () => {
		const fx = seedFixtureSuite()
		composeReferenceSuite({
			targetRootDir: fx.datasetsRoot,
			datasetId: 'focus-unit-1-v1.0',
			name: 'Focus Unit Composed',
			description: 'Zero-copy composed suite',
			sources: [
				{
					id: 'builtin',
					kind: 'builtin',
					path: fx.datasetsRoot,
					label: 'Unit',
					enabled: true,
				},
			],
			items: [{ sourceDatasetId: fx.datasetId, sourceSampleId: 's1' }],
		})

		const bundleDir = join(fx.rootDir, 'compose-bundle')
		mkdirSync(join(bundleDir, fx.datasetId, 'traces'), { recursive: true })
		for (const f of makeFixtureBundleFiles(fx.datasetId, fx.manifestSha256)) {
			writeFileSync(join(bundleDir, f.name), f.content)
		}

		const firstLines: string[] = []
		await runSpeedoCli(['import-traces', bundleDir, '--derive-composed', '--json'], {
			dataDir: fx.rootDir,
			builtinSuitesDir: fx.datasetsRoot,
			write: (l) => firstLines.push(l),
		})
		const first = JSON.parse(firstLines.join('\n')) as {
			importedRuns: Array<{ datasetId: string; derived?: boolean; normMer: number }>
		}
		expect(first.importedRuns.length).toBe(2)
		const derivedRun = first.importedRuns.find((r) => r.datasetId === 'focus-unit-1-v1.0')
		expect(derivedRun?.derived).toBe(true)
		expect(derivedRun?.normMer).toBe(0)

		const secondLines: string[] = []
		await runSpeedoCli(
			['import-traces', bundleDir, '--derive-composed', '--skip-existing', '--json'],
			{
				dataDir: fx.rootDir,
				builtinSuitesDir: fx.datasetsRoot,
				write: (l) => secondLines.push(l),
			},
		)
		const second = JSON.parse(secondLines.join('\n')) as {
			importedRuns: Array<{ datasetId: string; skipped?: boolean }>
		}
		expect(second.importedRuns.length).toBe(2)
		expect(second.importedRuns.every((r) => r.skipped === true)).toBe(true)
	})

	test('derives composed suite across multiple import waves using stored provider traces', async () => {
		const fx = seedFixtureSuite()
		const ds2Id = 'colab-unit-wave2-v1.0'
		const ds2Dir = join(fx.datasetsRoot, ds2Id)
		const audioDir2 = join(ds2Dir, 'audio')
		mkdirSync(audioDir2, { recursive: true })
		const wav2 = makeToneWav(160, 16000)
		const sha2 = createHash('sha256').update(wav2).digest('hex')
		writeFileSync(join(audioDir2, 'w2.wav'), wav2)

		const sample2: ManifestSample = {
			sampleId: 'w2',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/w2.wav',
				sha256: sha2,
				durationMs: 160,
				sampleRate: 16000,
				speechOnsetMs: 10,
				speechOffsetMs: 150,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Wave two complete.',
				refSpoken: 'wave two complete',
				entities: [],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'librispeech_clean',
				domain: 'general',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk-2',
				source: 'unit',
				hasWordAlignments: false,
			},
		}
		const manifest2Text = `${JSON.stringify(sample2)}\n`
		const manifest2Sha = createHash('sha256').update(manifest2Text).digest('hex')
		writeFileSync(join(ds2Dir, 'manifest.jsonl'), manifest2Text)
		const card2: DatasetCard = {
			datasetId: ds2Id,
			name: 'Wave 2 Suite',
			version: '1.0.0',
			description: 'Second wave fixture',
			manifestFile: 'manifest.jsonl',
			manifestSha256: manifest2Sha,
			sampleCount: 1,
			speechSampleCount: 1,
			nonSpeechCount: 0,
			mfaWordAlignedSamples: 0,
			totalDurationMs: 160,
			audioFormat: '16000Hz_16bit_mono_pcm_wav',
			alignerInfo: 'unit',
			tierBreakdown: { tier0_smoke: 1 },
			sliceBreakdown: { en_mfa_latency: 1 },
			subsliceBreakdown: { librispeech_clean: 1 },
			languageBreakdown: { en: 1 },
			createdAt: '2026-12-26T00:00:00Z',
		}
		writeFileSync(join(ds2Dir, 'dataset.json'), JSON.stringify(card2, null, 2))
		const catPath = join(fx.datasetsRoot, 'catalog.json')
		const cat = JSON.parse(await Bun.file(catPath).text()) as DatasetCatalog
		cat.datasets.push({
			datasetId: ds2Id,
			name: card2.name,
			version: card2.version,
			relativeDir: ds2Id,
			manifestSha256: manifest2Sha,
			sampleCount: 1,
			speechSampleCount: 1,
			nonSpeechCount: 0,
			mfaWordAlignedSamples: 0,
			totalDurationMs: 160,
			tiers: card2.tierBreakdown,
			slices: card2.sliceBreakdown,
			languages: card2.languageBreakdown,
			createdAt: card2.createdAt,
		})
		writeFileSync(catPath, JSON.stringify(cat, null, 2))

		composeReferenceSuite({
			targetRootDir: fx.datasetsRoot,
			datasetId: 'focus-cross-wave-v1.0',
			name: 'Focus Cross Wave',
			description: 'Spans wave 1 and wave 2 suites',
			sources: [
				{
					id: 'builtin',
					kind: 'builtin',
					path: fx.datasetsRoot,
					label: 'Unit',
					enabled: true,
				},
			],
			items: [
				{ sourceDatasetId: fx.datasetId, sourceSampleId: 's1' },
				{ sourceDatasetId: ds2Id, sourceSampleId: 'w2' },
			],
		})

		// Wave 1 import (cannot derive focus-cross-wave yet)
		const wave1Dir = join(fx.rootDir, 'wave1')
		mkdirSync(join(wave1Dir, fx.datasetId, 'traces'), { recursive: true })
		for (const f of makeFixtureBundleFiles(fx.datasetId, fx.manifestSha256)) {
			writeFileSync(join(wave1Dir, f.name), f.content)
		}
		const w1Lines: string[] = []
		await runSpeedoCli(['import-traces', wave1Dir, '--derive-composed', '--json'], {
			dataDir: fx.rootDir,
			builtinSuitesDir: fx.datasetsRoot,
			write: (l) => w1Lines.push(l),
		})
		const w1 = JSON.parse(w1Lines.join('\n')) as {
			importedRuns: Array<{ datasetId: string }>
		}
		expect(w1.importedRuns.map((r) => r.datasetId)).toEqual([fx.datasetId])

		// Wave 2 import backfills wave 1 trace and derives focus-cross-wave-v1.0
		const wave2Dir = join(fx.rootDir, 'wave2')
		mkdirSync(join(wave2Dir, ds2Id, 'traces'), { recursive: true })
		const w2Manifest = {
			schemaVersion: '1.0.0',
			provider: {
				providerId: 'colab-parakeet-v2',
				adapterKind: 'colab-faster-whisper',
				displayName: 'Parakeet TDT v2 (Colab G4)',
				modelName: 'nvidia/parakeet-tdt-0.6b-v2',
				modelVersion: 'rev-abc123',
				location: 'local',
				capabilities: DEFAULT_CAPABILITIES,
			},
			runs: [{ datasetId: ds2Id, manifestSha256: manifest2Sha, batchWallMs: 20 }],
		}
		const w2Trace: BatchTraceFile = {
			kind: 'batch_trace',
			sampleId: 'w2',
			startedAtIso: '2026-12-26T00:00:00Z',
			wallElapsedMs: 20,
			callStatus: 'ok',
			output: { text: 'Wave two complete.', engineReportedDecodeMs: 18, rawPayload: {} },
		}
		writeFileSync(join(wave2Dir, 'run_manifest.json'), JSON.stringify(w2Manifest))
		writeFileSync(join(wave2Dir, ds2Id, 'traces', 'w2.batch.json'), JSON.stringify(w2Trace))

		const w2Lines: string[] = []
		await runSpeedoCli(['import-traces', wave2Dir, '--derive-composed', '--json'], {
			dataDir: fx.rootDir,
			builtinSuitesDir: fx.datasetsRoot,
			write: (l) => w2Lines.push(l),
		})
		const w2 = JSON.parse(w2Lines.join('\n')) as {
			importedRuns: Array<{ datasetId: string; derived?: boolean; normMer: number }>
		}
		const derived = w2.importedRuns.find((r) => r.datasetId === 'focus-cross-wave-v1.0')
		expect(derived?.derived).toBe(true)
		expect(derived?.normMer).toBe(0)
	})
})
