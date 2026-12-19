import { describe, expect, test } from 'bun:test'

import type { AiEvaluationRecord, CaseCrossRunOutcome } from '@speedo/shared'

import {
	buildCaseTargetId,
	computeAiFreshness,
	findLatestAiEvalForTarget,
	parseCaseTargetId,
	summarizeCaseCrossRunSpread,
} from '../../src/viewmodels/ai-insights.state.ts'

function mkEval(overrides: Partial<AiEvaluationRecord>): AiEvaluationRecord {
	return {
		evalId: 'ae_1',
		scope: 'run',
		targetId: 'r1',
		track: null,
		evidenceHash: 'hash1',
		triggerSource: 'manual',
		title: 'Test Eval',
		judgeModel: 'group/workflow',
		status: 'completed',
		verdictLevel: 'pass',
		headline: 'Good',
		structured: null,
		markdownReport: '## Report',
		errorMessage: null,
		elapsedMs: 120,
		createdAt: '2026-12-10T04:00:00.000Z',
		...overrides,
	}
}

describe('AI Insights ViewModel State', () => {
	test('encodes and parses case targetIds cleanly', () => {
		const id = buildCaseTargetId('baseline-100', 'sample_01')
		expect(id).toBe('baseline-100::sample_01')
		expect(parseCaseTargetId(id)).toEqual({ datasetId: 'baseline-100', sampleId: 'sample_01' })
		expect(parseCaseTargetId('malformed')).toBeNull()
	})

	test('selects latest AI evaluation by scope, targetId, and optional track', () => {
		const list: AiEvaluationRecord[] = [
			mkEval({
				evalId: 'ae_old',
				scope: 'model',
				targetId: 'azure-mai-2.5',
				track: 'batch',
				createdAt: '2026-12-10T01:00:00.000Z',
			}),
			mkEval({
				evalId: 'ae_new',
				scope: 'model',
				targetId: 'azure-mai-2.5',
				track: 'batch',
				createdAt: '2026-12-10T03:00:00.000Z',
			}),
			mkEval({
				evalId: 'ae_stream',
				scope: 'model',
				targetId: 'azure-mai-2.5',
				track: 'streaming',
				createdAt: '2026-12-10T05:00:00.000Z',
			}),
		]
		expect(findLatestAiEvalForTarget(list, 'model', 'azure-mai-2.5', 'batch')?.evalId).toBe(
			'ae_new',
		)
		expect(findLatestAiEvalForTarget(list, 'model', 'azure-mai-2.5', 'streaming')?.evalId).toBe(
			'ae_stream',
		)
		expect(findLatestAiEvalForTarget(list, 'model', 'azure-mai-2.5')?.evalId).toBe('ae_stream')
		expect(findLatestAiEvalForTarget(list, 'suite', 'missing')).toBeNull()
	})

	test('computes AI evaluation freshness states accurately', () => {
		expect(computeAiFreshness(null, null)).toBe('missing')
		expect(computeAiFreshness(mkEval({ status: 'running' }), null)).toBe('running')
		expect(computeAiFreshness(mkEval({ status: 'failed' }), null)).toBe('failed')
		expect(
			computeAiFreshness(
				mkEval({ createdAt: '2026-12-10T04:00:00.000Z' }),
				'2026-12-10T03:00:00.000Z',
			),
		).toBe('fresh')
		expect(
			computeAiFreshness(
				mkEval({ createdAt: '2026-12-10T04:00:00.000Z' }),
				'2026-12-10T05:00:00.000Z',
			),
		).toBe('outdated')
	})

	test('summarizes cross-run case spread and flags suspected dirty GT when all models miss badly', () => {
		const mkOutcome = (
			runId: string,
			providerId: string,
			normErrorRate: number,
		): CaseCrossRunOutcome => ({
			run: {
				runId,
				datasetId: 'baseline-100',
				providerId,
				mode: 'batch',
				selector: { datasetId: 'baseline-100' },
				selectedSampleCount: 10,
				selectedSamplesSha256: 'sha',
				status: 'completed',
				configFingerprint: 'fp',
				invokeConfig: {},
				normalizerVersion: 'v1',
				envSnapshot: {},
				batchWallMs: 1000,
				traceDir: '/tmp',
				startedAt: '2026-12-10T04:00:00.000Z',
				completedAt: '2026-12-10T04:01:00.000Z',
				scoredAt: '2026-12-10T04:01:00.000Z',
			},
			score: {
				runId,
				sampleId: 's1',
				callStatus: 'ok',
				errorMessage: null,
				hypRaw: 'test',
				hypNormalized: 'test',
				normAlignment: [],
				fmtAlignment: [],
				normS: 0,
				normD: 0,
				normI: 0,
				normN: 10,
				normErrorRate,
				fmtS: 0,
				fmtD: 0,
				fmtI: 0,
				fmtN: 10,
				fmtErrorRate: normErrorRate,
				entityHits: 0,
				entityTotal: 0,
				tail3ExactMatch: 1,
				falseEmission: 0,
				hasLooping: 0,
				wallElapsedMs: 100,
				engineDecodeMs: null,
				ttftMs: null,
				wfcMedianMs: null,
				stableLatencyMedianMs: null,
				endpointLatencyMs: null,
				prematureCutoff: 0,
				neFormatted: null,
				neNormalized: null,
				wordTimings: [],
				auditTag: null,
				auditNote: null,
			},
		})

		const spreadSummary = summarizeCaseCrossRunSpread([
			mkOutcome('r1', 'azure-mai-2.5', 0.02),
			mkOutcome('r2', 'gemini-2.5-flash', 0.25),
		])
		expect(spreadSummary.bestProviderId).toBe('azure-mai-2.5')
		expect(spreadSummary.worstProviderId).toBe('gemini-2.5-flash')
		expect(spreadSummary.spreadPct).toBeCloseTo(23, 1)
		expect(spreadSummary.suspectedDirtyGt).toBe(false)

		const dirtyGtSummary = summarizeCaseCrossRunSpread([
			mkOutcome('r1', 'azure-mai-2.5', 0.42),
			mkOutcome('r2', 'gemini-2.5-flash', 0.45),
		])
		expect(dirtyGtSummary.suspectedDirtyGt).toBe(true)
		expect(summarizeCaseCrossRunSpread([]).evaluatedCount).toBe(0)
	})
})
