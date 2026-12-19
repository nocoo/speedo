import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DatasetCard, ManifestSample, RunStreamSseEvent } from '@speedo/shared'

import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import { sha256Hex } from '../../src/dataset/loader.ts'
import { AiEvalQueue } from '../../src/judge/ai-queue.ts'
import { createSpeedoRouter } from '../../src/server/app.ts'

function seedWorkspace(): { dir: string; datasetId: string } {
	const dir = mkdtempSync(join(tmpdir(), 'speedo-phase2-ai-'))
	const datasetId = 'ai-suite'
	const dsDir = join(dir, 'datasets', datasetId)
	mkdirSync(join(dsDir, 'audio'), { recursive: true })

	const pcm = new Int16Array(3200)
	for (let i = 0; i < pcm.length; i++) {
		pcm[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * 6000)
	}
	const wav = buildCanonicalPcm16MonoWav(new Uint8Array(pcm.buffer), 16000)
	writeFileSync(join(dsDir, 'audio', 'c1.wav'), wav)
	writeFileSync(join(dsDir, 'audio', 'c2.wav'), wav)

	const s1: ManifestSample = {
		sampleId: 'c1',
		tier: 'tier0_smoke',
		audio: {
			relativePath: 'audio/c1.wav',
			sha256: sha256Hex(wav),
			durationMs: 200,
			sampleRate: 16000,
			speechOnsetMs: 0,
			speechOffsetMs: 200,
		},
		groundTruth: {
			language: 'en',
			refFormatted: 'Hello Speedo world.',
			refSpoken: 'hello speedo world',
			entities: ['Speedo'],
			isNonSpeechFixture: false,
		},
		wordAlignments: [],
		tags: {
			slice: 'en_general',
			subslice: 's1',
			domain: 'tech',
			acoustic: 'clean',
			phenomena: ['entity'],
			speakerId: 'spk1',
			source: 'unit',
			hasWordAlignments: false,
		},
	}
	const s2: ManifestSample = {
		...s1,
		sampleId: 'c2',
		audio: { ...s1.audio, relativePath: 'audio/c2.wav' },
		groundTruth: {
			language: 'zh',
			refFormatted: '今天天气不错。',
			refSpoken: '今天天气不错',
			entities: [],
			isNonSpeechFixture: false,
		},
		tags: { ...s1.tags, slice: 'zh_general' },
	}
	const manifest = `${JSON.stringify(s1)}\n${JSON.stringify(s2)}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifest)
	const card: DatasetCard = {
		datasetId,
		name: 'AI Eval Suite',
		description: 'Unit suite for 5-scope AI evaluation',
		version: '1.0',
		manifestFile: 'manifest.jsonl',
		manifestSha256: sha256Hex(manifest),
		createdAt: '2026-01-01T00:00:00.000Z',
		sampleCount: 2,
		speechSampleCount: 2,
		nonSpeechCount: 0,
		mfaWordAlignedSamples: 0,
		totalDurationMs: 400,
		audioFormat: '16kHz mono PCM16 WAV',
		alignerInfo: 'none',
		tierBreakdown: { tier0_smoke: 2 },
		sliceBreakdown: { en_general: 1, zh_general: 1 },
		languageBreakdown: { en: 1, zh: 1 },
	}
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card))
	return { dir, datasetId }
}

describe('Phase 2: Proactive AI Queue & 5-Scope Diagnostics (TDD)', () => {
	test('AiEvalQueue caches by evidenceHash, deduplicates in-flight targets, respects force, and emits SSE events', async () => {
		const { dir } = seedWorkspace()
		const router = createSpeedoRouter({
			dataDir: dir,
			builtinSuitesDir: join(dir, 'datasets'),
			mockProviders: true,
		})
		const events: RunStreamSseEvent[] = []
		let judgeInvocations = 0

		try {
			const queue = new AiEvalQueue({
				evalDb: router.evalDb,
				settingsStore: router.settingsStore,
				evaluationsRoot: join(dir, 'evaluations'),
				mockEnabled: true,
				broadcast: (ev) => events.push(ev),
				invokeJudgeImpl: async (params) => {
					judgeInvocations++
					await Bun.sleep(15)
					params.onDelta?.('streaming delta')
					return {
						structured: {
							verdictLevel: 'pass',
							headline: 'Mock headline',
							strengths: ['S1'],
							rootCauses: [],
							recommendations: ['R1'],
							recommendedRunId: null,
						},
						markdownReport: '## Report',
						promptPayload: '{"payload":"fixed"}',
					}
				},
			})

			const evidence = {
				scope: 'suite' as const,
				datasetId: 'ai-suite',
				datasetName: 'AI Eval Suite',
				sampleCount: 2,
				slices: { en_general: 1, zh_general: 1 },
				modelLeaderboard: [],
				sliceDifficulty: [],
				suspectedDirtyGtCases: [],
			}

			// First run executes judge
			const r1 = await queue.runAndWait({
				scope: 'suite',
				targetId: 'ai-suite',
				triggerSource: 'manual',
				evidence,
			})
			expect(r1.cached).toBe(false)
			expect(r1.evaluation.status).toBe('completed')
			expect(r1.evaluation.evidenceHash).toBeTruthy()
			expect(judgeInvocations).toBe(1)
			expect(events.some((e) => e.type === 'ai_eval_started')).toBe(true)
			expect(events.some((e) => e.type === 'ai_eval_delta')).toBe(true)
			expect(events.some((e) => e.type === 'ai_eval_completed')).toBe(true)

			// Identical evidence hits cache without calling judge again
			const r2 = await queue.runAndWait({
				scope: 'suite',
				targetId: 'ai-suite',
				triggerSource: 'manual',
				evidence,
			})
			expect(r2.cached).toBe(true)
			expect(r2.evaluation.evalId).toBe(r1.evaluation.evalId)
			expect(judgeInvocations).toBe(1)

			// force: true bypasses cache
			const r3 = await queue.runAndWait({
				scope: 'suite',
				targetId: 'ai-suite',
				triggerSource: 'manual',
				force: true,
				evidence,
			})
			expect(r3.cached).toBe(false)
			expect(r3.evaluation.evalId).not.toBe(r1.evaluation.evalId)
			expect(judgeInvocations).toBe(2)

			await queue.waitForIdle()
		} finally {
			router.close()
			rmSync(dir, { recursive: true, force: true })
		}
	})

	test('SpeedoRouter auto-triggers AI after run & group, serves case cross-run history, and supports all 5 AI scopes', async () => {
		const { dir, datasetId } = seedWorkspace()
		const router = createSpeedoRouter({
			dataDir: dir,
			builtinSuitesDir: join(dir, 'datasets'),
			mockProviders: true,
			autoAnalyzeInMock: true,
		})
		const call = (path: string, init?: RequestInit) =>
			router.fetch(new Request(`http://speedo.local${path}`, init))

		try {
			// 1) Launch standalone run -> should auto-trigger run AI analysis
			const runLaunch = await call('/api/stt/runs', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					providerId: 'mock',
					mode: 'batch',
					selector: { datasetId },
				}),
			})
			expect(runLaunch.status).toBe(202)
			await router.waitForActiveJob()
			await router.waitForAiIdle()

			const runs = router.evalDb.listRuns()
			expect(runs.length).toBe(1)
			const runId = runs[0]?.runId ?? ''

			const autoRunEvals = router.evalDb.listAiEvaluations({ scope: 'run', targetId: runId })
			expect(autoRunEvals.length).toBe(1)
			expect(autoRunEvals[0]?.status).toBe('completed')
			expect(autoRunEvals[0]?.triggerSource).toBe('auto')

			// 2) Launch eval group -> should auto-trigger group AI analysis (not per-run spam)
			const groupLaunch = await call('/api/stt/groups', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					name: 'Auto AI Group',
					selector: { datasetId },
					specs: [
						{ providerId: 'mock', mode: 'batch' },
						{ providerId: 'mock', mode: 'streaming' },
					],
				}),
			})
			expect(groupLaunch.status).toBe(202)
			const groupId = (await groupLaunch.json()).group.groupId as string
			await router.waitForActiveJob()
			await router.waitForAiIdle()

			const autoGroupEvals = router.evalDb.listAiEvaluations({ scope: 'group', targetId: groupId })
			expect(autoGroupEvals.length).toBe(1)
			expect(autoGroupEvals[0]?.status).toBe('completed')
			expect(autoGroupEvals[0]?.triggerSource).toBe('auto')

			// 3) Cross-run case history endpoint
			const histRes = await call(`/api/stt/datasets/${datasetId}/cases/c1/history`)
			expect(histRes.status).toBe(200)
			const histJson = await histRes.json()
			expect(histJson.sampleId).toBe('c1')
			expect(histJson.outcomes.length).toBe(3)

			// 4) Model-scope AI evaluation (with track='all' and track='batch')
			const modelAiRes = await call('/api/stt/ai-evaluations', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ scope: 'model', targetId: 'mock', track: 'all' }),
			})
			expect(modelAiRes.status).toBe(201)
			const modelEval = (await modelAiRes.json()).evaluation
			expect(modelEval.scope).toBe('model')
			expect(modelEval.track).toBe('all')
			expect(modelEval.status).toBe('completed')

			// 5) Suite-scope AI evaluation
			const suiteAiRes = await call('/api/stt/ai-evaluations', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ scope: 'suite', targetId: datasetId }),
			})
			expect(suiteAiRes.status).toBe(201)
			const suiteEval = (await suiteAiRes.json()).evaluation
			expect(suiteEval.scope).toBe('suite')
			expect(suiteEval.status).toBe('completed')

			// 6) Case-scope AI evaluation (targetId = "${datasetId}::${sampleId}")
			const caseAiRes = await call('/api/stt/ai-evaluations', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ scope: 'case', targetId: `${datasetId}::c1` }),
			})
			expect(caseAiRes.status).toBe(201)
			const caseEval = (await caseAiRes.json()).evaluation
			expect(caseEval.scope).toBe('case')
			expect(caseEval.status).toBe('completed')
			expect(Array.isArray(caseEval.structured?.caseVerdicts)).toBe(true)

			// 7) Async queue endpoint returns 202 immediately
			const asyncRes = await call('/api/stt/ai-evaluations', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					scope: 'model',
					targetId: 'mock',
					track: 'batch',
					async: true,
				}),
			})
			expect(asyncRes.status).toBe(202)
			await router.waitForAiIdle()
			const batchModelEvals = router.evalDb.listAiEvaluations({
				scope: 'model',
				targetId: 'mock',
				track: 'batch',
			})
			expect(batchModelEvals[0]?.status).toBe('completed')
		} finally {
			await router.waitForActiveJob()
			await router.waitForAiIdle()
			router.close()
			rmSync(dir, { recursive: true, force: true })
		}
	})
})
