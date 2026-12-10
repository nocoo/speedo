import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AiEvaluationRecord, EvalRunRecord, StreamTraceRecord } from '@speedo/shared'
import { selectDatasetSamples, sha256Hex } from '../../dataset/loader.ts'
import {
	type MagpieEvidenceInput,
	type StreamTraceSummary,
	buildEvaluatedTitle,
	invokeMagpieJudge,
	summarizeStreamTraceRecords,
} from '../../judge/magpie-judge.ts'
import { analyzeBadCases } from '../../scoring/bad-cases.ts'
import { buildCompareRunsResponse } from '../../scoring/compare.ts'
import { type SpeedoRouteContext, errorResponse, jsonResponse } from '../http-helpers.ts'

export async function handleAiEvaluationsRoute(
	req: Request,
	pathname: string,
	ctx: SpeedoRouteContext,
): Promise<Response | null> {
	if (req.method === 'GET' && pathname === '/api/ai-evaluations') {
		return jsonResponse({ evaluations: ctx.evalDb.listAiEvaluations() })
	}

	const aiEvalMatch = /^\/api\/ai-evaluations\/([^/]+)$/.exec(pathname)
	if (req.method === 'GET' && aiEvalMatch?.[1]) {
		const evalId = decodeURIComponent(aiEvalMatch[1])
		const item = ctx.evalDb.getAiEvaluation(evalId)
		if (!item) return errorResponse('AI evaluation not found', 404)
		return jsonResponse({ evaluation: item })
	}

	if (req.method !== 'POST' || pathname !== '/api/ai-evaluations') {
		return null
	}

	const body = (await req.json()) as { scope: 'run' | 'group'; targetId: string }
	const settings = ctx.settingsStore.get()
	let evidence: MagpieEvidenceInput

	if (body.scope === 'run') {
		const run = ctx.evalDb.getRun(body.targetId)
		if (!run) return errorResponse('Run not found', 404)
		const bundle = ctx.getBundle(run.datasetId)
		const { samples } = selectDatasetSamples(bundle, run.selector)
		const byId = new Map(samples.map((s) => [s.sampleId, s]))
		const scores = ctx.evalDb.getSampleScores(run.runId)
		evidence = {
			scope: 'run',
			run,
			slices: ctx.evalDb.getSliceAggregates(run.runId),
			badCases: analyzeBadCases(run.runId, samples, scores),
			samples: scores
				.map((score) => {
					const sample = byId.get(score.sampleId)
					if (!sample) return null
					let streamSummary: StreamTraceSummary | undefined
					if (run.mode === 'streaming') {
						const tracePath = join(run.traceDir, `${sample.sampleId}.stream.jsonl`)
						if (existsSync(tracePath)) {
							try {
								const records = readFileSync(tracePath, 'utf8')
									.split('\n')
									.map((ln) => ln.trim())
									.filter(Boolean)
									.map((ln) => JSON.parse(ln) as StreamTraceRecord)
								streamSummary = summarizeStreamTraceRecords(records)
							} catch {
								streamSummary = undefined
							}
						}
					}
					return streamSummary ? { sample, score, streamSummary } : { sample, score }
				})
				.filter((x): x is NonNullable<typeof x> => x !== null),
		}
	} else if (body.scope === 'group') {
		const group = ctx.evalDb.getGroup(body.targetId)
		if (!group) return errorResponse('Group not found', 404)
		const bundle = ctx.getBundle(group.datasetId)
		const { samples } = selectDatasetSamples(bundle, group.selector)
		const sampleById = new Map(samples.map((s) => [s.sampleId, s]))
		const memberRuns = group.runIds
			.map((rid) => ctx.evalDb.getRun(rid))
			.filter((r): r is EvalRunRecord => r !== null)
		if (memberRuns.length === 0) return errorResponse('Group contains no runs', 400)

		const baselineRun = memberRuns.find((r) => r.runId === group.baselineRunId) ?? memberRuns[0]
		const runEntries = memberRuns.map((run) => {
			const slices = ctx.evalDb.getSliceAggregates(run.runId)
			const scores = ctx.evalDb.getSampleScores(run.runId)
			return {
				run,
				overall: slices.find((s) => s.sliceKey === 'ALL') ?? null,
				slices,
				badCases: analyzeBadCases(run.runId, samples, scores),
				scores,
			}
		})

		const comparisons = []
		if (baselineRun) {
			const baseEntry = runEntries.find((e) => e.run.runId === baselineRun.runId)
			for (const candEntry of runEntries) {
				if (candEntry.run.runId === baselineRun.runId || !baseEntry) continue
				const cmp = buildCompareRunsResponse({
					baseline: baselineRun,
					candidate: candEntry.run,
					baselineScores: baseEntry.scores,
					candidateScores: candEntry.scores,
					samples: bundle.samples,
					metric: 'norm',
				})
				if (cmp.overall) comparisons.push(cmp.overall)
			}
		}

		const flipCases = samples
			.filter((s) => !s.groundTruth.isNonSpeechFixture)
			.map((sample) => {
				const outcomes = runEntries.map((entry) => {
					const sc = entry.scores.find((x) => x.sampleId === sample.sampleId)
					return {
						runId: entry.run.runId,
						providerId: entry.run.providerId,
						mode: entry.run.mode,
						hypRaw: sc?.hypRaw ?? null,
						normErrorRate: sc?.normErrorRate ?? null,
					}
				})
				const errs = outcomes.map((o) => o.normErrorRate ?? 0)
				const spread = Math.max(...errs) - Math.min(...errs)
				return {
					sampleId: sample.sampleId,
					slice: sample.tags.slice,
					language: sample.groundTruth.language,
					refFormatted: sample.groundTruth.refFormatted,
					outcomes,
					spread,
				}
			})
			.filter((item) => item.spread > 0.01 && sampleById.has(item.sampleId))
			.sort((a, b) => b.spread - a.spread)
			.slice(0, 12)
			.map(({ spread: _ignored, ...rest }) => rest)

		evidence = {
			scope: 'group',
			group,
			runs: runEntries.map(({ scores: _ignored, ...rest }) => rest),
			comparisons,
			flipCases,
		}
	} else {
		return errorResponse("scope must be 'run' or 'group'", 400)
	}

	const evalId = `aieval_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}_${randomBytes(3).toString('hex')}`
	const evidencePath = join(ctx.evaluationsRoot, `${evalId}.json`)
	const title = buildEvaluatedTitle(evidence)
	const judgeModel = settings.magpie.model || 'group/workflow'
	const initialRecord: AiEvaluationRecord = {
		evalId,
		scope: body.scope,
		targetId: body.targetId,
		title,
		judgeModel,
		status: 'running',
		verdictLevel: null,
		headline: null,
		structured: null,
		markdownReport: null,
		errorMessage: null,
		elapsedMs: null,
		createdAt: new Date().toISOString(),
	}
	ctx.evalDb.insertAiEvaluation(initialRecord, evidencePath)

	const t0 = performance.now()
	try {
		const out = await invokeMagpieJudge({
			baseUrl: settings.magpie.baseUrl,
			model: judgeModel,
			apiKey: settings.magpie.apiKey,
			input: evidence,
			mockMode: ctx.mockEnabled,
			onDelta(delta) {
				ctx.broadcast({
					type: 'ai_eval_delta',
					evalId,
					scope: body.scope,
					targetId: body.targetId,
					delta,
				})
			},
		})
		const elapsedMs = Number((performance.now() - t0).toFixed(1))
		ctx.evalDb.completeAiEvaluation({
			evalId,
			status: 'completed',
			verdictLevel: out.structured.verdictLevel,
			headline: out.structured.headline,
			structured: out.structured,
			markdownReport: out.markdownReport,
			errorMessage: null,
			elapsedMs,
		})
		const finalEval = ctx.evalDb.getAiEvaluation(evalId) ?? initialRecord
		writeFileSync(
			evidencePath,
			`${JSON.stringify({ evaluation: finalEval, evidenceHash: sha256Hex(out.promptPayload), promptPayload: JSON.parse(out.promptPayload) }, null, 2)}\n`,
		)
		ctx.broadcast({ type: 'ai_eval_completed', evaluation: finalEval })
		return jsonResponse({ evaluation: finalEval }, 201)
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err)
		const elapsedMs = Number((performance.now() - t0).toFixed(1))
		ctx.evalDb.completeAiEvaluation({
			evalId,
			status: 'failed',
			verdictLevel: null,
			headline: null,
			structured: null,
			markdownReport: null,
			errorMessage: msg,
			elapsedMs,
		})
		const failedEval = ctx.evalDb.getAiEvaluation(evalId) ?? initialRecord
		ctx.broadcast({ type: 'ai_eval_completed', evaluation: failedEval })
		return errorResponse(msg, 502)
	}
}
