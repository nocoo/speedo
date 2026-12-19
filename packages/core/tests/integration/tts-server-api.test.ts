import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { createSpeedoServer } from '../../src/server/app.ts'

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

describe('Speedo TTS HTTP + SSE + Range + Rescore Server (L3)', () => {
	test('runs real TCP HTTP TTS lifecycle on port 0 with Range 206 audio and Rescore invariance', async () => {
		const dataDir = mkdtempSync(join(tmpdir(), 'speedo-tts-l3-'))
		cleanupDirs.push(dataDir)
		const handle = createSpeedoServer({
			port: 0,
			dataDir,
			builtinSuitesDir: REPO_STT_SUITES_DIR,
			builtinTtsSuitesDir: REPO_TTS_SUITES_DIR,
			mockProviders: true,
			larkyConfigPath: '',
			magpieProvidersPath: '',
		})

		try {
			const sseRes = await fetch(`${handle.url}/api/tts/runs/events`)
			expect(sseRes.status).toBe(200)
			const reader = sseRes.body?.getReader()
			if (!reader) throw new Error('Missing SSE stream body')
			const decoder = new TextDecoder()

			const postRes = await fetch(`${handle.url}/api/tts/runs`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					providerId: 'mock-tts',
					voiceId: 'mock-clean',
					selector: { datasetId: 'tts-smoke-v1.0', sampleIds: ['smoke_zh_01', 'smoke_en_01'] },
				}),
			})
			expect(postRes.status).toBe(202)

			let sseLog = ''
			while (!sseLog.includes('tts_run_completed')) {
				const { done, value } = await reader.read()
				if (done) break
				sseLog += decoder.decode(value, { stream: true })
			}
			reader.releaseLock()
			await sseRes.body?.cancel()

			expect(sseLog).toContain('tts_run_started')
			expect(sseLog).toContain('tts_sample_progress')
			expect(sseLog).toContain('tts_run_completed')

			const runsRes = await fetch(`${handle.url}/api/tts/runs`)
			const runsJson = (await runsRes.json()) as { runs: Array<{ run: { runId: string } }> }
			const runId = runsJson.runs[0]?.run.runId
			if (!runId) throw new Error('Missing created TTS run')

			const audio206 = await fetch(
				`${handle.url}/api/tts/runs/${runId}/samples/smoke_zh_01/audio`,
				{
					headers: { Range: 'bytes=0-43' },
				},
			)
			expect(audio206.status).toBe(206)
			expect((await audio206.arrayBuffer()).byteLength).toBe(44)

			const putRating = await fetch(
				`${handle.url}/api/tts/runs/${runId}/samples/smoke_zh_01/human-rating`,
				{
					method: 'PUT',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ score05: 5.0, note: 'L3 verified' }),
				},
			)
			expect(putRating.status).toBe(200)

			const rescoreRes = await fetch(`${handle.url}/api/tts/runs/rescore`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ runId }),
			})
			expect(rescoreRes.status).toBe(200)
			const rescored = (await rescoreRes.json()) as {
				slices: Array<{ sliceKey: string; humanMosMean: number }>
			}
			expect(rescored.slices.find((s) => s.sliceKey === 'ALL')?.humanMosMean).toBe(5.0)
		} finally {
			handle.stop()
		}
	})
})
