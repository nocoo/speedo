import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type {
	AsrModelAdapter,
	DatasetCard,
	DatasetCatalog,
	ManifestSample,
	StreamNormalizedEvent,
	StreamSessionHandle,
} from '@speedo/shared'

import { sha256Hex } from '../../src/dataset/loader.ts'
import { EvalDatabase } from '../../src/db/eval-db.ts'
import { executeEvaluationRun } from '../../src/harness/runner.ts'

function createSilenceWav(durationMs: number, sampleRate = 16000): Uint8Array {
	const numSamples = Math.floor((sampleRate * durationMs) / 1000)
	const dataBytes = numSamples * 2
	const buf = new ArrayBuffer(44 + dataBytes)
	const view = new DataView(buf)
	const str = (off: number, s: string) => {
		for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i))
	}
	str(0, 'RIFF')
	view.setUint32(4, 36 + dataBytes, true)
	str(8, 'WAVE')
	str(12, 'fmt ')
	view.setUint32(16, 16, true)
	view.setUint16(20, 1, true)
	view.setUint16(22, 1, true)
	view.setUint32(24, sampleRate, true)
	view.setUint32(28, sampleRate * 2, true)
	view.setUint16(32, 2, true)
	view.setUint16(34, 16, true)
	str(36, 'data')
	view.setUint32(40, dataBytes, true)
	return new Uint8Array(buf)
}

function buildTinyStreamingDataset(root: string, count: number): string {
	const dsDir = join(root, 'stream-mini')
	const audioDir = join(dsDir, 'audio')
	mkdirSync(audioDir, { recursive: true })
	const wav = createSilenceWav(150, 16000)
	const samples: ManifestSample[] = []
	for (let i = 0; i < count; i++) {
		const sampleId = `st_${i + 1}`
		writeFileSync(join(audioDir, `${sampleId}.wav`), wav)
		samples.push({
			sampleId,
			tier: 'tier0_smoke',
			audio: {
				relativePath: `audio/${sampleId}.wav`,
				sha256: `sha_${i + 1}`,
				durationMs: 150,
				sampleRate: 16000,
				speechOnsetMs: 0,
				speechOffsetMs: 140,
			},
			groundTruth: {
				language: 'en',
				refFormatted: `Hello sample ${i + 1}.`,
				refSpoken: `hello sample ${i + 1}`,
				entities: [],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'en_stream',
				subslice: 's1',
				domain: 'general',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk_1',
				source: 'unit',
				hasWordAlignments: false,
			},
		})
	}
	const manifest = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifest)
	const manifestSha = sha256Hex(manifest)
	const card: DatasetCard = {
		datasetId: 'stream-mini',
		name: 'Stream Mini',
		version: '1.0.0',
		description: 'Unit streaming concurrency dataset',
		manifestFile: 'manifest.jsonl',
		manifestSha256: manifestSha,
		sampleCount: samples.length,
		speechSampleCount: samples.length,
		nonSpeechCount: 0,
		mfaWordAlignedSamples: 0,
		totalDurationMs: samples.length * 150,
		audioFormat: '16kHz PCM16',
		alignerInfo: 'none',
		tierBreakdown: { tier0_smoke: samples.length },
		sliceBreakdown: { en_stream: samples.length },
		languageBreakdown: { en: samples.length },
		createdAt: '2026-01-01T00:00:00Z',
	}
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card))
	const catalog: DatasetCatalog = {
		schemaVersion: '1.0.0',
		updatedAt: '2026-01-01T00:00:00Z',
		datasets: [
			{
				datasetId: 'stream-mini',
				name: 'Stream Mini',
				version: '1.0.0',
				relativeDir: 'stream-mini',
				manifestSha256: manifestSha,
				sampleCount: samples.length,
				speechSampleCount: samples.length,
				nonSpeechCount: 0,
				mfaWordAlignedSamples: 0,
				totalDurationMs: samples.length * 150,
				tiers: { tier0_smoke: samples.length },
				slices: { en_stream: samples.length },
				languages: { en: samples.length },
				createdAt: '2026-01-01T00:00:00Z',
			},
		],
	}
	writeFileSync(join(root, 'catalog.json'), JSON.stringify(catalog))
	return 'stream-mini'
}

describe('Phase 4A: Concurrent Streaming Harness (TDD)', () => {
	test('executeEvaluationRun executes streaming worker pool concurrently, isolates traces, clamps concurrency, and records streamConcurrency', async () => {
		const root = mkdtempSync(join(tmpdir(), 'speedo-p4-stream-'))
		try {
			const datasetsRoot = join(root, 'datasets')
			const runsRoot = join(root, 'runs')
			mkdirSync(datasetsRoot, { recursive: true })
			mkdirSync(runsRoot, { recursive: true })
			const datasetId = buildTinyStreamingDataset(datasetsRoot, 4)
			const db = new EvalDatabase(join(root, 'eval.sqlite'))

			let activeSessions = 0
			let peakActiveSessions = 0

			const adapter: AsrModelAdapter = {
				providerId: 'test-stream-concurrent',
				displayName: 'Test Stream Concurrent',
				modelName: 'test-stream-concurrent',
				modelVersion: '1.0',
				adapterKind: 'mock',
				location: 'local',
				capabilities: {
					supportsBatch: false,
					supportsStreaming: true,
					supportsPartials: true,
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
				async openStreamSession(meta) {
					activeSessions++
					if (activeSessions > peakActiveSessions) peakActiveSessions = activeSessions
					const queue: StreamNormalizedEvent[] = []
					let done = false
					let wake: (() => void) | null = null
					const push = (ev: StreamNormalizedEvent) => {
						queue.push(ev)
						wake?.()
						wake = null
					}
					const session: StreamSessionHandle = {
						async sendAudioChunk(_chunk: Uint8Array, seq: number) {
							if (seq === 0) {
								push({
									type: 'partial',
									isFinal: false,
									cumulativeText: `hello ${meta.sampleId}`,
									receivedAtMonoMs: performance.now(),
									rawPayload: {},
								})
							}
						},
						async finishAudio() {
							await Bun.sleep(40)
							push({
								type: 'final',
								isFinal: true,
								cumulativeText: `Hello sample ${meta.sampleId.replace('st_', '')}.`,
								receivedAtMonoMs: performance.now(),
								rawPayload: {},
							})
							done = true
							activeSessions--
							wake?.()
							wake = null
						},
						async abort() {
							done = true
							wake?.()
						},
						async *events() {
							while (!done || queue.length > 0) {
								if (queue.length > 0) {
									const next = queue.shift()
									if (next) yield next
								} else {
									await new Promise<void>((resolve) => {
										wake = resolve
									})
								}
							}
						},
					}
					return session
				},
			}

			const { run, scored } = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb: db,
				adapter,
				mode: 'streaming',
				selector: { datasetId },
				invokeConfig: { concurrency: 3, chunkMs: 100 },
				skipWarmup: true,
			})

			expect(peakActiveSessions).toBeGreaterThanOrEqual(2)
			expect(run.invokeConfig.concurrency).toBe(3)
			expect(run.envSnapshot.streamConcurrency).toBe(3)
			expect(scored.sampleScores).toHaveLength(4)
			for (let i = 1; i <= 4; i++) {
				const traceContent = readFileSync(join(run.traceDir, `st_${i}.stream.jsonl`), 'utf8')
				expect(traceContent).toContain(`"sampleId":"st_${i}"`)
				expect(traceContent).toContain('"kind":"session_close"')
			}

			// Clamping check: concurrency > 8 clamps to 8; omitted defaults to 1
			const clamped = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb: db,
				adapter,
				mode: 'streaming',
				selector: { datasetId, sampleIds: ['st_1'] },
				invokeConfig: { concurrency: 25, chunkMs: 100 },
				skipWarmup: true,
			})
			expect(clamped.run.invokeConfig.concurrency).toBe(8)
			expect(clamped.run.envSnapshot.streamConcurrency).toBe(8)

			const defaulted = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb: db,
				adapter,
				mode: 'streaming',
				selector: { datasetId, sampleIds: ['st_1'] },
				invokeConfig: { chunkMs: 100 },
				skipWarmup: true,
			})
			expect(defaulted.run.invokeConfig.concurrency).toBe(1)
			expect(defaulted.run.envSnapshot.streamConcurrency).toBe(1)

			db.close()
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})

	test('streaming saturation guardrail marks run harness_saturated when lateChunkPct exceeds 2%', async () => {
		const root = mkdtempSync(join(tmpdir(), 'speedo-p4-sat-'))
		try {
			const datasetsRoot = join(root, 'datasets')
			const runsRoot = join(root, 'runs')
			mkdirSync(datasetsRoot, { recursive: true })
			mkdirSync(runsRoot, { recursive: true })
			const datasetId = buildTinyStreamingDataset(datasetsRoot, 1)
			const db = new EvalDatabase(join(root, 'eval.sqlite'))

			const slowAdapter: AsrModelAdapter = {
				providerId: 'test-stream-slow',
				displayName: 'Test Stream Slow',
				modelName: 'test-stream-slow',
				modelVersion: '1.0',
				adapterKind: 'mock',
				location: 'local',
				capabilities: {
					supportsBatch: false,
					supportsStreaming: true,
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
				async openStreamSession() {
					let done = false
					return {
						async sendAudioChunk(_chunk, seq) {
							// Induce >25ms send lag on first chunk to trip lateChunkPct > 2%
							if (seq === 0) await Bun.sleep(30)
						},
						async finishAudio() {
							done = true
						},
						async abort() {
							done = true
						},
						async *events() {
							while (!done) await Bun.sleep(5)
							yield {
								type: 'final' as const,
								isFinal: true,
								cumulativeText: 'Hello sample 1.',
								receivedAtMonoMs: performance.now(),
								rawPayload: {},
							}
						},
					}
				},
			}

			const { run } = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb: db,
				adapter: slowAdapter,
				mode: 'streaming',
				selector: { datasetId },
				invokeConfig: { concurrency: 2, chunkMs: 100 },
				skipWarmup: true,
			})
			expect(run.status).toBe('harness_saturated')
			expect(Number(run.envSnapshot.lateChunkPct)).toBeGreaterThan(0.02)
			db.close()
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})
})
