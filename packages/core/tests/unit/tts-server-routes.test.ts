import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { buildPcm16Wav } from '../../src/audio/wav.ts'
import { createSpeedoRouter } from '../../src/server/app.ts'

const cleanupDirs: string[] = []
const REPO_TTS_SUITES_DIR = resolve(import.meta.dir, '../../../../tts-suites')
const REPO_STT_SUITES_DIR = resolve(import.meta.dir, '../../../../suites')

afterEach(() => {
	for (;;) {
		const dir = cleanupDirs.pop()
		if (!dir) break
		rmSync(dir, { recursive: true, force: true })
	}
})

function makeTempDir(prefix = 'speedo-tts-routes-'): string {
	const dir = mkdtempSync(join(tmpdir(), prefix))
	cleanupDirs.push(dir)
	return dir
}

function makeAnchorWav(): Uint8Array {
	const samples = new Float32Array(2400)
	for (let i = 0; i < samples.length; i++) {
		samples[i] = 0.2 * Math.sin((2 * Math.PI * 220 * i) / 24000)
	}
	return buildPcm16Wav(samples, 24000)
}

async function reqJson<T>(
	router: ReturnType<typeof createSpeedoRouter>,
	path: string,
	init?: RequestInit,
): Promise<{ status: number; data: T }> {
	const res = await router.fetch(new Request(`http://127.0.0.1${path}`, init))
	const data = (await res.json()) as T
	return { status: res.status, data }
}

describe('/api/tts/* Router Contract (In-Process Request/Response)', () => {
	test('serves overview, datasets, selector preview, suite-sources CRUD, providers, probe, voices, and anchors Range 206', async () => {
		const dataDir = makeTempDir()
		const anchorsDir = join(dataDir, 'tts', 'anchors')
		mkdirSync(anchorsDir, { recursive: true })
		writeFileSync(join(anchorsDir, 'host_anchor.wav'), makeAnchorWav())

		const extRoot = makeTempDir()
		const router = createSpeedoRouter({
			dataDir,
			builtinSuitesDir: REPO_STT_SUITES_DIR,
			builtinTtsSuitesDir: REPO_TTS_SUITES_DIR,
			mockProviders: true,
			larkyConfigPath: '',
			magpieProvidersPath: '',
		})

		try {
			const ov = await reqJson<{
				datasets: Array<{ datasetId: string }>
				anchors: Array<{ filename: string }>
				providers: unknown[]
			}>(router, '/api/tts/overview')
			expect(ov.status).toBe(200)
			expect(ov.data.datasets.map((d) => d.datasetId)).toEqual([
				'tts-smoke-v1.0',
				'tts-podcast-longform-v1.0',
			])
			expect(ov.data.anchors[0]?.filename).toBe('host_anchor.wav')
			expect(
				ov.data.providers.some((p) => (p as { providerId: string }).providerId === 'mock-tts'),
			).toBe(true)

			const dsList = await reqJson<{ datasets: unknown[] }>(router, '/api/tts/datasets')
			expect(dsList.status).toBe(200)
			expect(dsList.data.datasets).toHaveLength(2)

			const dsDetail = await reqJson<{ samples: unknown[]; facets: { slices: string[] } }>(
				router,
				'/api/tts/datasets/tts-smoke-v1.0',
			)
			expect(dsDetail.status).toBe(200)
			expect(dsDetail.data.samples).toHaveLength(12)
			expect((await reqJson(router, '/api/tts/datasets/..bad')).status).toBe(400)

			const preview = await reqJson<{ matchedCount: number }>(
				router,
				'/api/tts/datasets/preview-selector',
				{
					method: 'POST',
					body: JSON.stringify({ datasetId: 'tts-podcast-longform-v1.0', expectedSpeakers: [2] }),
				},
			)
			expect(preview.data.matchedCount).toBe(2)

			// Suite sources CRUD
			expect((await reqJson(router, '/api/tts/suite-sources')).status).toBe(200)
			expect(
				(await reqJson(router, '/api/tts/suite-sources', { method: 'POST', body: '{}' })).status,
			).toBe(400)
			const addedSrc = await reqJson<{ source: { id: string } }>(router, '/api/tts/suite-sources', {
				method: 'POST',
				body: JSON.stringify({ path: extRoot, label: 'ExtTTS' }),
			})
			expect(addedSrc.status).toBe(201)
			const srcId = addedSrc.data.source.id
			expect(
				(await reqJson(router, '/api/tts/suite-sources/builtin', { method: 'DELETE' })).status,
			).toBe(400)
			expect(
				(
					await reqJson(router, `/api/tts/suite-sources/${srcId}`, {
						method: 'PATCH',
						body: JSON.stringify({ enabled: false, label: 'Off' }),
					})
				).status,
			).toBe(200)
			expect(
				(await reqJson(router, '/api/tts/suite-sources/reload', { method: 'POST' })).status,
			).toBe(200)
			expect(
				(await reqJson(router, `/api/tts/suite-sources/${srcId}`, { method: 'DELETE' })).status,
			).toBe(200)
			expect(
				(await reqJson(router, '/api/tts/suite-sources/missing', { method: 'DELETE' })).status,
			).toBe(404)
			expect(
				(await reqJson(router, '/api/tts/suite-sources/missing', { method: 'PATCH' })).status,
			).toBe(404)

			// Providers, probe, voices
			expect((await reqJson(router, '/api/tts/providers')).status).toBe(200)
			const probe = await reqJson<{ ok: boolean }>(router, '/api/tts/providers/mock-tts/probe', {
				method: 'POST',
			})
			expect(probe.data.ok).toBe(true)
			const voices = await reqJson<{ voices: unknown[] }>(
				router,
				'/api/tts/voices?provider=mock-tts',
			)
			expect(voices.data.voices.length).toBeGreaterThanOrEqual(8)

			// Anchors + Range 206
			const anchorsList = await reqJson<{ anchors: Array<{ filename: string }> }>(
				router,
				'/api/tts/anchors',
			)
			expect(anchorsList.data.anchors).toHaveLength(1)
			const anchorRange = await router.fetch(
				new Request('http://127.0.0.1/api/tts/anchors/host_anchor.wav', {
					headers: { Range: 'bytes=0-43' },
				}),
			)
			expect(anchorRange.status).toBe(206)
			expect(anchorRange.headers.get('content-range')).toContain('bytes 0-43/')
			expect((await reqJson(router, '/api/tts/anchors/..bad')).status).toBe(400)
		} finally {
			router.close()
		}
	})

	test('executes playground + Range audio, runs + SSE + 409 lock, human rating + rescore invariance, audio-judge, ab-votes & compare', async () => {
		const dataDir = makeTempDir()
		const router = createSpeedoRouter({
			dataDir,
			builtinSuitesDir: REPO_STT_SUITES_DIR,
			builtinTtsSuitesDir: REPO_TTS_SUITES_DIR,
			mockProviders: true,
			larkyConfigPath: '',
			magpieProvidersPath: '',
		})

		try {
			// Playground validation + run + Range audio + error target
			expect(
				(await reqJson(router, '/api/tts/playground/run', { method: 'POST', body: '{}' })).status,
			).toBe(400)
			const pgRun = await reqJson<{
				session: { sessionId: string; outputs: Array<{ targetKey: string; callStatus: string }> }
			}>(router, '/api/tts/playground/run', {
				method: 'POST',
				body: JSON.stringify({
					promptText: '欢迎收听今日播客测音。',
					language: 'zh-en',
					instruct: 'Warm',
					targets: [
						{ providerId: 'mock-tts', voiceId: 'mock-clean' },
						{ providerId: 'nonexistent-tts', voiceId: 'x' },
					],
				}),
			})
			expect(pgRun.status).toBe(201)
			expect(pgRun.data.session.outputs[0]?.callStatus).toBe('ok')
			expect(pgRun.data.session.outputs[1]?.callStatus).toBe('error')

			const pgList = await reqJson<{ sessions: unknown[] }>(router, '/api/tts/playground')
			expect(pgList.data.sessions).toHaveLength(1)

			const targetKey = pgRun.data.session.outputs[0]?.targetKey ?? 't0_mock-tts'
			const pgAudio = await router.fetch(
				new Request(
					`http://127.0.0.1/api/tts/playground/${pgRun.data.session.sessionId}/audio/${targetKey}`,
					{
						headers: { Range: 'bytes=0-100' },
					},
				),
			)
			expect(pgAudio.status).toBe(206)
			expect((await reqJson(router, '/api/tts/playground/..bad/audio/t0')).status).toBe(400)

			// Connect SSE stream cleanly and abort after snapshot
			const sseAbort = new AbortController()
			const sseRes = await router.fetch(
				new Request('http://127.0.0.1/api/tts/runs/events', { signal: sseAbort.signal }),
			)
			expect(sseRes.status).toBe(200)
			const reader = sseRes.body?.getReader()
			const firstChunk = await reader?.read()
			const firstText = new TextDecoder().decode(firstChunk?.value)
			expect(firstText).toContain('event: tts_snapshot')
			sseAbort.abort()
			reader?.releaseLock()

			// Run #1 + 409 lock guard
			expect(
				(
					await reqJson(router, '/api/tts/runs', {
						method: 'POST',
						body: JSON.stringify({
							providerId: 'mock-tts',
							voiceId: 'mock-noisy',
							selector: { datasetId: 'tts-smoke-v1.0', sampleIds: ['nonexistent'] },
						}),
					})
				).status,
			).toBe(400)

			// Fire two concurrent POSTs so 409 lock is guaranteed deterministically
			const [postRun1, lockRes] = await Promise.all([
				reqJson<{ accepted: boolean; selectedSampleCount: number }>(router, '/api/tts/runs', {
					method: 'POST',
					body: JSON.stringify({
						providerId: 'mock-tts',
						voiceId: 'mock-noisy',
						selector: { datasetId: 'tts-smoke-v1.0', sampleIds: ['smoke_zh_01', 'smoke_en_01'] },
					}),
				}),
				reqJson(router, '/api/tts/runs', {
					method: 'POST',
					body: JSON.stringify({
						providerId: 'mock-tts',
						voiceId: 'mock-clean',
						selector: { datasetId: 'tts-smoke-v1.0', sampleIds: ['smoke_zh_01'] },
					}),
				}),
			])
			expect(postRun1.status).toBe(202)
			expect(postRun1.data.selectedSampleCount).toBe(2)
			expect(lockRes.status).toBe(409)
			await router.waitForActiveTtsJob()

			// Run #2 for comparison
			const postRun2 = await reqJson<{ accepted: boolean }>(router, '/api/tts/runs', {
				method: 'POST',
				body: JSON.stringify({
					providerId: 'mock-tts',
					voiceId: 'mock-clean',
					selector: { datasetId: 'tts-smoke-v1.0', sampleIds: ['smoke_zh_01', 'smoke_en_01'] },
				}),
			})
			expect(postRun2.status).toBe(202)
			await router.waitForActiveTtsJob()

			const runsList = await reqJson<{ runs: Array<{ run: { runId: string } }> }>(
				router,
				'/api/tts/runs',
			)
			expect(runsList.data.runs).toHaveLength(2)
			const runBId = runsList.data.runs[0]?.run.runId as string
			const runAId = runsList.data.runs[1]?.run.runId as string

			// Detail, samples, audio Range 206, trace, validation guards
			const detail = await reqJson<{
				run: { runId: string }
				scores: unknown[]
				samples: unknown[]
			}>(router, `/api/tts/runs/${runAId}`)
			expect(detail.status).toBe(200)
			expect(detail.data.scores).toHaveLength(2)
			expect((await reqJson(router, '/api/tts/runs/missing')).status).toBe(404)
			expect((await reqJson(router, `/api/tts/runs/${runAId}/samples`)).status).toBe(200)
			expect((await reqJson(router, `/api/tts/runs/${runAId}/samples/smoke_zh_01`)).status).toBe(
				200,
			)
			expect((await reqJson(router, `/api/tts/runs/${runAId}/samples/missing`)).status).toBe(404)
			expect((await reqJson(router, `/api/tts/runs/${runAId}/traces/smoke_zh_01`)).status).toBe(200)
			expect((await reqJson(router, `/api/tts/runs/${runAId}/traces/missing`)).status).toBe(404)

			const audio206 = await router.fetch(
				new Request(`http://127.0.0.1/api/tts/runs/${runAId}/samples/smoke_zh_01/audio`, {
					headers: { Range: 'bytes=0-43' },
				}),
			)
			expect(audio206.status).toBe(206)

			// Human rating PUT -> slice update -> rescore preservation -> DELETE
			expect(
				(
					await reqJson(router, `/api/tts/runs/${runAId}/samples/smoke_zh_01/human-rating`, {
						method: 'PUT',
						body: JSON.stringify({ score05: 9 }),
					})
				).status,
			).toBe(400)
			const rated = await reqJson<{
				slices: Array<{ sliceKey: string; humanMosMean: number; humanRatedCount: number }>
			}>(router, `/api/tts/runs/${runAId}/samples/smoke_zh_01/human-rating`, {
				method: 'PUT',
				body: JSON.stringify({ score05: 4.5, defectTags: ['noisy_floor'], note: 'Mild hiss' }),
			})
			expect(rated.status).toBe(200)
			expect(rated.data.slices.find((s) => s.sliceKey === 'ALL')?.humanMosMean).toBe(4.5)

			// Rescore single + all preserves human rating
			expect(
				(await reqJson(router, '/api/tts/runs/rescore', { method: 'POST', body: '{}' })).status,
			).toBe(400)
			const rescoredOne = await reqJson<{
				rescoredCount: number
				slices: Array<{ sliceKey: string; humanMosMean: number }>
			}>(router, '/api/tts/runs/rescore', {
				method: 'POST',
				body: JSON.stringify({ runId: runAId }),
			})
			expect(rescoredOne.data.rescoredCount).toBe(1)
			expect(rescoredOne.data.slices.find((s) => s.sliceKey === 'ALL')?.humanMosMean).toBe(4.5)
			expect(
				(
					await reqJson<{ rescoredCount: number }>(router, '/api/tts/runs/rescore', {
						method: 'POST',
						body: JSON.stringify({ all: true }),
					})
				).data.rescoredCount,
			).toBe(2)

			const unrated = await reqJson<{
				deleted: boolean
				slices: Array<{ sliceKey: string; humanRatedCount: number }>
			}>(router, `/api/tts/runs/${runAId}/samples/smoke_zh_01/human-rating`, { method: 'DELETE' })
			expect(unrated.data.deleted).toBe(true)
			expect(unrated.data.slices.find((s) => s.sliceKey === 'ALL')?.humanRatedCount).toBe(0)

			// Exclude toggle
			const excluded = await reqJson<{ excludedRunIds: string[] }>(
				router,
				`/api/tts/runs/${runAId}/exclude`,
				{ method: 'PUT', body: JSON.stringify({ excluded: true }) },
			)
			expect(excluded.data.excludedRunIds).toContain(runAId)

			// Audio-LLM judge
			const judged = await reqJson<{ judgedCount: number }>(
				router,
				`/api/tts/runs/${runAId}/audio-judge`,
				{ method: 'POST', body: JSON.stringify({ policy: 'dual' }) },
			)
			expect(judged.data.judgedCount).toBe(2)

			// A/B votes & Compare (both stats-only and runPairwiseJudge)
			expect(
				(await reqJson(router, '/api/tts/ab-votes', { method: 'POST', body: '{}' })).status,
			).toBe(400)
			const votePost = await reqJson<{ vote: { voteId: string } }>(router, '/api/tts/ab-votes', {
				method: 'POST',
				body: JSON.stringify({
					datasetId: 'tts-smoke-v1.0',
					sampleId: 'smoke_zh_01',
					runAId,
					runBId,
					winner: 'b',
				}),
			})
			expect(votePost.status).toBe(201)
			expect(
				(await reqJson<{ votes: unknown[] }>(router, '/api/tts/ab-votes')).data.votes,
			).toHaveLength(1)

			expect(
				(await reqJson(router, '/api/tts/compare', { method: 'POST', body: '{}' })).status,
			).toBe(400)
			const cmp = await reqJson<{ pairedSampleCount: number; pairwiseSamples?: unknown[] }>(
				router,
				'/api/tts/compare',
				{
					method: 'POST',
					body: JSON.stringify({
						baselineRunId: runAId,
						candidateRunId: runBId,
						runPairwiseJudge: true,
					}),
				},
			)
			expect(cmp.status).toBe(200)
			expect(cmp.data.pairedSampleCount).toBe(2)
			expect(cmp.data.pairwiseSamples).toHaveLength(2)
		} finally {
			router.close()
		}
	})
})
