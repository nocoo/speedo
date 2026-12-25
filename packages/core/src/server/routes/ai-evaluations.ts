import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type {
	AiEvaluationScope,
	AiEvaluationTrack,
	EvalRunRecord,
	StreamTraceRecord,
} from '@speedo/shared'

import { listProviderDescriptors } from '../../adapters/registry.ts'
import { resolveRunTraceDir } from '../../config/paths.ts'
import { selectDatasetSamples } from '../../dataset/loader.ts'
import { mergeStoredProviderDescriptors } from '../../harness/import-traces.ts'
import {
	type MagpieEvidenceInput,
	type StreamTraceSummary,
	summarizeStreamTraceRecords,
} from '../../judge/magpie-judge.ts'
import { analyzeBadCases } from '../../scoring/bad-cases.ts'
import { buildCompareRunsResponse } from '../../scoring/compare.ts'
import { errorResponse, jsonResponse, type SpeedoRouteContext } from '../http-helpers.ts'

const VALID_SCOPES = new Set<AiEvaluationScope>(['run', 'group', 'model', 'suite', 'case'])
const VALID_TRACKS = new Set<AiEvaluationTrack>(['batch', 'streaming', 'all'])

export function buildAiEvidenceForTarget(
	ctx: SpeedoRouteContext,
	params: {
		scope: AiEvaluationScope
		targetId: string
		track?: AiEvaluationTrack | null
	},
): { evidence: MagpieEvidenceInput } | { error: string; status: number } {
	if (params.scope === 'run') {
		const run = ctx.evalDb.getRun(params.targetId)
		if (!run) return { error: 'Run not found', status: 404 }
		const bundle = ctx.getBundle(run.datasetId)
		const { samples } = selectDatasetSamples(bundle, run.selector)
		const byId = new Map(samples.map((s) => [s.sampleId, s]))
		const scores = ctx.evalDb.getSampleScores(run.runId)
		return {
			evidence: {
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
							const tracePath = join(
								resolveRunTraceDir(run.traceDir, ctx.runsRoot, run.runId),
								`${sample.sampleId}.stream.jsonl`,
							)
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
			},
		}
	}

	if (params.scope === 'group') {
		const group = ctx.evalDb.getGroup(params.targetId)
		if (!group) return { error: 'Group not found', status: 404 }
		const bundle = ctx.getBundle(group.datasetId)
		const { samples } = selectDatasetSamples(bundle, group.selector)
		const sampleById = new Map(samples.map((s) => [s.sampleId, s]))
		const memberRuns = group.runIds
			.map((rid) => ctx.evalDb.getRun(rid))
			.filter((r): r is EvalRunRecord => r !== null)
		if (memberRuns.length === 0) return { error: 'Group contains no runs', status: 400 }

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

		return {
			evidence: {
				scope: 'group',
				group,
				runs: runEntries.map(({ scores: _ignored, ...rest }) => rest),
				comparisons,
				flipCases,
			},
		}
	}

	if (params.scope === 'model') {
		const providerId = params.targetId
		const track: AiEvaluationTrack = params.track ?? 'all'
		const providers = mergeStoredProviderDescriptors(
			listProviderDescriptors(ctx.settingsStore.get(), ctx.mockEnabled),
			ctx.evalDb.listStoredProviders(),
		)
		const descriptor = providers.find((p) => p.providerId === providerId)
		const excluded = new Set(ctx.evalDb.listExcludedRunIds())
		const allModelRuns = ctx.evalDb.listRuns().filter((r) => r.providerId === providerId)
		const includedRuns = allModelRuns.filter(
			(r) =>
				!excluded.has(r.runId) && r.status !== 'failed' && (track === 'all' || r.mode === track),
		)
		if (includedRuns.length === 0) {
			return {
				error: `No included runs found for model '${providerId}' (track: ${track})`,
				status: 404,
			}
		}

		const overallByRun = ctx.evalDb.listOverallSliceAggregates()
		const runEntries: Array<{
			run: EvalRunRecord
			overall: ReturnType<typeof ctx.evalDb.getSliceAggregates>[number] | null
			badCaseSummary: ReturnType<typeof analyzeBadCases>['summary']
		}> = []
		const recurringBadCases: Array<{
			datasetId: string
			sampleId: string
			mode: string
			refFormatted: string
			hypRaw: string
			normMerPct: number
		}> = []
		const bySuiteMode = new Map<
			string,
			{
				datasetId: string
				mode: string
				normMers: number[]
				fmtMers: number[]
				rtfxs: number[]
				ttfts: number[]
				nes: number[]
			}
		>()

		for (const run of includedRuns) {
			const overall = overallByRun[run.runId] ?? null
			const scores = ctx.evalDb.getSampleScores(run.runId)
			let bundleSamples: ReturnType<typeof ctx.getBundle>['samples']
			try {
				bundleSamples = ctx.getBundle(run.datasetId).samples
			} catch {
				bundleSamples = []
			}
			const sampleMap = new Map(bundleSamples.map((s) => [s.sampleId, s]))
			const bad = analyzeBadCases(run.runId, bundleSamples, scores)
			runEntries.push({ run, overall, badCaseSummary: bad.summary })

			const key = `${run.datasetId}::${run.mode}`
			const agg = bySuiteMode.get(key) ?? {
				datasetId: run.datasetId,
				mode: run.mode,
				normMers: [],
				fmtMers: [],
				rtfxs: [],
				ttfts: [],
				nes: [],
			}
			if (overall?.normMer !== null && overall?.normMer !== undefined)
				agg.normMers.push(overall.normMer * 100)
			if (overall?.fmtMer !== null && overall?.fmtMer !== undefined)
				agg.fmtMers.push(overall.fmtMer * 100)
			if (overall?.rtfxThroughput !== null && overall?.rtfxThroughput !== undefined)
				agg.rtfxs.push(overall.rtfxThroughput)
			if (overall?.ttftP50Ms !== null && overall?.ttftP50Ms !== undefined)
				agg.ttfts.push(overall.ttftP50Ms)
			if (overall?.neNormalizedMean !== null && overall?.neNormalizedMean !== undefined)
				agg.nes.push(overall.neNormalizedMean * 100)
			bySuiteMode.set(key, agg)

			for (const sc of scores) {
				if ((sc.normErrorRate ?? 0) < 0.15) continue
				const sample = sampleMap.get(sc.sampleId)
				if (!sample || sample.groundTruth.isNonSpeechFixture) continue
				recurringBadCases.push({
					datasetId: run.datasetId,
					sampleId: sc.sampleId,
					mode: run.mode,
					refFormatted: sample.groundTruth.refFormatted,
					hypRaw: sc.hypRaw ?? '',
					normMerPct: Number(((sc.normErrorRate ?? 0) * 100).toFixed(2)),
				})
			}
		}

		const mean = (arr: number[]) =>
			arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null

		recurringBadCases.sort((a, b) => b.normMerPct - a.normMerPct)
		return {
			evidence: {
				scope: 'model',
				providerId,
				displayName: descriptor?.displayName ?? providerId,
				track,
				excludedRunCount: allModelRuns.length - includedRuns.length,
				runs: runEntries,
				suiteBreakdown: [...bySuiteMode.values()].map((item) => ({
					datasetId: item.datasetId,
					mode: item.mode,
					runCount: Math.max(item.normMers.length, 1),
					avgNormMerPct: mean(item.normMers),
					avgFmtMerPct: mean(item.fmtMers),
					medianRtfx: mean(item.rtfxs),
					ttftP50Ms: mean(item.ttfts),
					neNormalizedPct: mean(item.nes),
				})),
				topRecurringBadCases: recurringBadCases.slice(0, 12),
			},
		}
	}

	if (params.scope === 'suite') {
		const datasetId = params.targetId
		let bundle: ReturnType<typeof ctx.getBundle>
		try {
			bundle = ctx.getBundle(datasetId)
		} catch {
			return { error: `Dataset '${datasetId}' not found`, status: 404 }
		}
		const excluded = new Set(ctx.evalDb.listExcludedRunIds())
		const suiteRuns = ctx.evalDb
			.listRuns()
			.filter((r) => r.datasetId === datasetId && r.status !== 'failed' && !excluded.has(r.runId))
		const overallByRun = ctx.evalDb.listOverallSliceAggregates()
		const slicesByRun = ctx.evalDb.listDatasetSliceAggregates(datasetId, 'slice:')

		const modelLeaderboard = suiteRuns.map((run) => {
			const overall = overallByRun[run.runId] ?? null
			return {
				providerId: run.providerId,
				mode: run.mode,
				runId: run.runId,
				normMerPct:
					overall?.normMer !== null && overall?.normMer !== undefined
						? Number((overall.normMer * 100).toFixed(2))
						: null,
				fmtMerPct:
					overall?.fmtMer !== null && overall?.fmtMer !== undefined
						? Number((overall.fmtMer * 100).toFixed(2))
						: null,
				rtfxThroughput: overall?.rtfxThroughput ?? null,
				ttftP50Ms: overall?.ttftP50Ms ?? null,
				neNormalizedPct:
					overall?.neNormalizedMean !== null && overall?.neNormalizedMean !== undefined
						? Number((overall.neNormalizedMean * 100).toFixed(2))
						: null,
			}
		})

		const sliceMers = new Map<string, number[]>()
		for (const run of suiteRuns) {
			for (const sl of slicesByRun[run.runId] ?? []) {
				if (!sl.sliceKey.startsWith('slice:') || sl.normMer === null) continue
				const arr = sliceMers.get(sl.sliceKey) ?? []
				arr.push(sl.normMer * 100)
				sliceMers.set(sl.sliceKey, arr)
			}
		}
		const sliceDifficulty = [...sliceMers.entries()]
			.map(([sliceKey, vals]) => ({
				sliceKey,
				runCount: vals.length,
				meanNormMerPct: Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2)),
				spreadNormMerPct: Number((Math.max(...vals) - Math.min(...vals)).toFixed(2)),
			}))
			.sort((a, b) => b.meanNormMerPct - a.meanNormMerPct)

		// Detect suspected dirty GT: cases where >=2 distinct models all suffer high norm MER
		const sampleOutcomes = new Map<
			string,
			Array<{ providerId: string; normMerPct: number; hypRaw: string }>
		>()
		for (const run of suiteRuns) {
			for (const sc of ctx.evalDb.getSampleScores(run.runId, { includeAlignments: false })) {
				if (sc.normErrorRate === null) continue
				const arr = sampleOutcomes.get(sc.sampleId) ?? []
				arr.push({
					providerId: run.providerId,
					normMerPct: Number((sc.normErrorRate * 100).toFixed(2)),
					hypRaw: sc.hypRaw ?? '',
				})
				sampleOutcomes.set(sc.sampleId, arr)
			}
		}
		const sampleById = new Map(bundle.samples.map((s) => [s.sampleId, s]))
		const suspectedDirtyGtCases = [...sampleOutcomes.entries()]
			.map(([sampleId, list]) => {
				const sample = sampleById.get(sampleId)
				if (!sample || sample.groundTruth.isNonSpeechFixture) return null
				const providers = new Set(list.map((x) => x.providerId))
				if (providers.size < 2) return null
				const minMer = Math.min(...list.map((x) => x.normMerPct))
				if (minMer < 30) return null
				const meanMer = Number(
					(list.reduce((a, b) => a + b.normMerPct, 0) / list.length).toFixed(2),
				)
				return {
					sampleId,
					slice: sample.tags.slice,
					language: sample.groundTruth.language,
					refFormatted: sample.groundTruth.refFormatted,
					evaluatedModelCount: providers.size,
					minNormMerPct: minMer,
					meanNormMerPct: meanMer,
					sampleHypotheses: list.slice(0, 4).map((x) => ({
						providerId: x.providerId,
						hypRaw: x.hypRaw,
					})),
				}
			})
			.filter((x): x is NonNullable<typeof x> => x !== null)
			.sort((a, b) => b.minNormMerPct - a.minNormMerPct)

		return {
			evidence: {
				scope: 'suite',
				datasetId,
				datasetName: bundle.card.name,
				sampleCount: bundle.card.sampleCount,
				slices: bundle.card.sliceBreakdown,
				modelLeaderboard,
				sliceDifficulty,
				suspectedDirtyGtCases,
			},
		}
	}

	// scope === 'case' (targetId = "${datasetId}::${sampleId}")
	const sepIdx = params.targetId.indexOf('::')
	if (sepIdx <= 0 || sepIdx >= params.targetId.length - 2) {
		return { error: "Case targetId must be formatted as '<datasetId>::<sampleId>'", status: 400 }
	}
	const datasetId = params.targetId.slice(0, sepIdx)
	const sampleId = params.targetId.slice(sepIdx + 2)
	let bundle: ReturnType<typeof ctx.getBundle>
	try {
		bundle = ctx.getBundle(datasetId)
	} catch {
		return { error: `Dataset '${datasetId}' not found`, status: 404 }
	}
	const sample = bundle.samples.find((s) => s.sampleId === sampleId)
	if (!sample) return { error: `Sample '${sampleId}' not found in '${datasetId}'`, status: 404 }

	const outcomes = ctx.evalDb.getSampleScoresAcrossRuns(datasetId, sampleId)
	return {
		evidence: {
			scope: 'case',
			datasetId,
			sampleId,
			sample,
			outcomes,
		},
	}
}

export async function handleAiEvaluationsRoute(
	req: Request,
	pathname: string,
	ctx: SpeedoRouteContext,
): Promise<Response | null> {
	if (req.method === 'GET' && pathname === '/api/stt/ai-evaluations') {
		const url = new URL(req.url)
		const scopeParam = url.searchParams.get('scope')
		const targetIdParam = url.searchParams.get('targetId')
		const trackParam = url.searchParams.get('track')
		const scope =
			scopeParam && VALID_SCOPES.has(scopeParam as AiEvaluationScope)
				? (scopeParam as AiEvaluationScope)
				: undefined
		const track =
			trackParam && VALID_TRACKS.has(trackParam as AiEvaluationTrack)
				? (trackParam as AiEvaluationTrack)
				: undefined
		const evaluations = ctx.evalDb.listAiEvaluations(
			scope || targetIdParam || track
				? {
						...(scope ? { scope } : {}),
						...(targetIdParam ? { targetId: targetIdParam } : {}),
						...(track ? { track } : {}),
					}
				: undefined,
		)
		return jsonResponse({ evaluations })
	}

	const aiEvalMatch = /^\/api\/stt\/ai-evaluations\/([^/]+)$/.exec(pathname)
	if (req.method === 'GET' && aiEvalMatch?.[1]) {
		const evalId = decodeURIComponent(aiEvalMatch[1])
		const item = ctx.evalDb.getAiEvaluation(evalId)
		if (!item) return errorResponse('AI evaluation not found', 404)
		return jsonResponse({ evaluation: item })
	}

	if (req.method !== 'POST' || pathname !== '/api/stt/ai-evaluations') {
		return null
	}

	const body = (await req.json()) as {
		scope?: string
		targetId?: string
		track?: string | null
		force?: boolean
		async?: boolean
	}
	if (!body.scope || !VALID_SCOPES.has(body.scope as AiEvaluationScope)) {
		return errorResponse("scope must be one of 'run', 'group', 'model', 'suite', or 'case'", 400)
	}
	if (!body.targetId?.trim()) {
		return errorResponse('targetId is required', 400)
	}
	const scope = body.scope as AiEvaluationScope
	const targetId = body.targetId.trim()
	const track: AiEvaluationTrack | null =
		body.track && VALID_TRACKS.has(body.track as AiEvaluationTrack)
			? (body.track as AiEvaluationTrack)
			: scope === 'model'
				? 'all'
				: null

	const built = buildAiEvidenceForTarget(ctx, { scope, targetId, track })
	if ('error' in built) {
		return errorResponse(built.error, built.status)
	}

	const job = {
		scope,
		targetId,
		track,
		triggerSource: 'manual' as const,
		force: Boolean(body.force),
		evidence: built.evidence,
	}

	if (body.async) {
		const queued = ctx.aiQueue.enqueue(job)
		return jsonResponse(
			{ evaluation: queued.evaluation, cached: queued.cached, queued: queued.queued },
			queued.cached ? 200 : 202,
		)
	}

	const result = await ctx.aiQueue.runAndWait(job)
	if (result.evaluation.status === 'failed') {
		return errorResponse(result.evaluation.errorMessage ?? 'AI evaluation failed', 502)
	}
	return jsonResponse(
		{ evaluation: result.evaluation, cached: result.cached },
		result.cached ? 200 : 201,
	)
}
