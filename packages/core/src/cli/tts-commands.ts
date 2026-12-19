import { parseArgs } from 'node:util'

import type { TtsMode, TtsRunSelector } from '@speedo/shared'

import type { SuiteSourceInput } from '../dataset/loader.ts'
import { AppSettingsStore, resolveGeminiCredentials } from '../db/app-settings.ts'
import { EvalDatabase } from '../db/eval-db.ts'
import {
	listTtsProviderDescriptors,
	listTtsVoicesForProvider,
	probeTtsProviderConnection,
	resolveKiwyTtsBaseUrl,
	resolveTtsProviderAdapter,
} from '../tts/adapters/registry.ts'
import {
	loadTtsDatasetBundle,
	loadTtsDatasetCatalogFromSources,
	selectTtsDatasetSamples,
} from '../tts/dataset/loader.ts'
import { executeTtsEvaluationRun, rescoreAllTtsRuns, rescoreTtsRun } from '../tts/harness/runner.ts'
import { judgeTtsRunAudio, type TtsAudioJudgePolicy } from '../tts/judge/audio-llm-judge.ts'
import { compareTtsRuns, runPairwiseComparisonForRuns } from '../tts/judge/pairwise-compare.ts'

export interface TtsCliContext {
	ttsSuiteSources: SuiteSourceInput[]
	ttsRunsRoot: string
	appDbPath: string
	evalDbPath: string
	env: Record<string, string | undefined>
	mockEnabled: boolean
	fetchImpl: typeof globalThis.fetch
	larkyConfigPath?: string
	write: (line: string) => void
}

function splitCsv(raw?: string): string[] {
	if (!raw) return []
	return raw
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
}

function fmtOpt(val: number | null | undefined, suffix = '', digits = 2): string {
	return val === null || val === undefined ? 'N/A' : `${val.toFixed(digits)}${suffix}`
}

function fmtRate(val: number | null | undefined): string {
	return val === null || val === undefined ? 'N/A' : `${(val * 100).toFixed(2)}%`
}

export async function handleTtsCommand(args: string[], ctx: TtsCliContext): Promise<void> {
	const action = args[0] ?? 'help'
	const rest = args.slice(1)

	switch (action) {
		case 'datasets':
			return handleTtsDatasets(rest, ctx)
		case 'models':
			return handleTtsModels(rest, ctx)
		case 'voices':
			return handleTtsVoices(rest, ctx)
		case 'run':
			return handleTtsRun(rest, ctx)
		case 'runs':
			return handleTtsRuns(rest, ctx)
		case 'show':
			return handleTtsShow(rest, ctx)
		case 'rescore':
			return handleTtsRescore(rest, ctx)
		case 'probe':
			return handleTtsProbe(rest, ctx)
		case 'judge-audio':
			return handleTtsJudgeAudio(rest, ctx)
		case 'compare':
			return handleTtsCompare(rest, ctx)
		case 'help':
		case '--help':
		case '-h':
			ctx.write(
				`Speedo TTS CLI Subcommands:
  tts datasets [--json]
  tts models [--configured-only] [--json]
  tts voices [--provider <id>] [--json]
  tts probe (<providerId> | --all) [--json]
  tts run --provider <id> --dataset <id> [--voice <id>] [--mode sync|async_longform] [--repeat 1..5] [--slice <csv>] [--lang <csv>] [--speakers <1,2>] [--sample <csv>] [--max-samples <n>] [--dual-stt] [--skip-stt] [--dry-run] [--json]
  tts runs [--dataset <id>] [--provider <id>] [--limit <n>] [--json]
  tts show <runId> [--samples] [--json]
  tts rescore (<runId> | --run-id <id> | --all) [--json]
  tts judge-audio <runId> [--policy dual|gemini_only|kiwy_only] [--json]
  tts compare <runA> <runB> [--pairwise] [--json]`,
			)
			return
		default:
			throw new Error(`Unknown 'tts' subcommand '${action}'. Run 'speedo tts --help' for usage.`)
	}
}

function handleTtsDatasets(args: string[], ctx: TtsCliContext): void {
	const { values } = parseArgs({
		args,
		options: { json: { type: 'boolean', default: false } },
		strict: true,
	})
	const multi = loadTtsDatasetCatalogFromSources(ctx.ttsSuiteSources)
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const runs = evalDb.tts.listRuns()
		const runCounts = new Map<string, number>()
		for (const r of runs) {
			runCounts.set(r.datasetId, (runCounts.get(r.datasetId) ?? 0) + 1)
		}
		const datasets = multi.catalog.datasets.map((d) => ({
			...d,
			runCount: runCounts.get(d.datasetId) ?? 0,
		}))
		if (values.json) {
			ctx.write(JSON.stringify({ suiteSources: multi.statuses, datasets }, null, 2))
			return
		}
		ctx.write(`TTS Suites (${datasets.length}):`)
		for (const d of datasets) {
			ctx.write(`- ${d.datasetId} (${d.sampleCount} samples | runs=${d.runCount})`)
			ctx.write(`  slices: ${JSON.stringify(d.slices)}`)
			ctx.write(`  langs : ${JSON.stringify(d.languages)}`)
		}
	} finally {
		evalDb.close()
	}
}

function handleTtsModels(args: string[], ctx: TtsCliContext): void {
	const { values } = parseArgs({
		args,
		options: {
			'configured-only': { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		strict: true,
	})
	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	try {
		let providers = listTtsProviderDescriptors(store.get(), ctx.mockEnabled, {
			env: ctx.env,
			fetchImpl: ctx.fetchImpl,
		})
		if (values['configured-only']) {
			providers = providers.filter((p) => p.configured)
		}
		if (values.json) {
			ctx.write(JSON.stringify({ count: providers.length, providers }, null, 2))
			return
		}
		ctx.write(`Registered TTS Models (${providers.length}):`)
		for (const p of providers) {
			const caps = [
				p.capabilities.supportsSync ? 'sync' : null,
				p.capabilities.supportsAsyncLongform ? 'async' : null,
				p.capabilities.supportsMultiSpeaker ? 'duo' : null,
			]
				.filter(Boolean)
				.join('/')
			ctx.write(
				`- ${p.providerId.padEnd(20)} | ${p.displayName.padEnd(28)} | ${caps.padEnd(14)} | ${p.configured ? 'READY' : 'UNCONFIGURED'} (${p.statusNote})`,
			)
		}
	} finally {
		store.close()
	}
}

async function handleTtsVoices(args: string[], ctx: TtsCliContext): Promise<void> {
	const { values } = parseArgs({
		args,
		options: {
			provider: { type: 'string', default: 'kiwy-fish-s2-pro' },
			json: { type: 'boolean', default: false },
		},
		strict: true,
	})
	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	try {
		const providerId = values.provider ?? 'kiwy-fish-s2-pro'
		const voices = await listTtsVoicesForProvider(providerId, store.get(), ctx.mockEnabled, {
			env: ctx.env,
			fetchImpl: ctx.fetchImpl,
		})
		if (values.json) {
			ctx.write(JSON.stringify({ providerId, count: voices.length, voices }, null, 2))
			return
		}
		ctx.write(`TTS Voices for ${providerId} (${voices.length}):`)
		for (const v of voices) {
			ctx.write(
				`- ${v.voiceId.padEnd(18)} | ${v.displayName.padEnd(20)} | ${(v.gender ?? 'unknown').padEnd(8)} | ${v.languages.join(',')}`,
			)
		}
	} finally {
		store.close()
	}
}

async function handleTtsRun(args: string[], ctx: TtsCliContext): Promise<void> {
	const { values } = parseArgs({
		args,
		options: {
			provider: { type: 'string', default: 'kiwy-fish-s2-pro' },
			dataset: { type: 'string', default: 'tts-smoke-v1.0' },
			voice: { type: 'string' },
			mode: { type: 'string', default: 'sync' },
			repeat: { type: 'string', default: '1' },
			slice: { type: 'string' },
			lang: { type: 'string' },
			speakers: { type: 'string' },
			sample: { type: 'string' },
			'max-samples': { type: 'string' },
			concurrency: { type: 'string' },
			'dual-stt': { type: 'boolean', default: false },
			'skip-stt': { type: 'boolean', default: false },
			preset: { type: 'string', default: 'raw' },
			'dry-run': { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		strict: true,
	})

	const datasetId = values.dataset ?? 'tts-smoke-v1.0'
	const providerId = values.provider ?? 'kiwy-fish-s2-pro'
	const mode = values.mode as TtsMode
	if (mode !== 'sync' && mode !== 'async_longform' && mode !== 'streaming') {
		throw new Error(`Invalid --mode '${values.mode}'. Use sync or async_longform.`)
	}
	const preset = values.preset === 'podcast-target-v2' ? 'podcast-target-v2' : 'raw'
	const speakersRaw = splitCsv(values.speakers)
		.map((v) => Number.parseInt(v, 10))
		.filter((n): n is 1 | 2 => n === 1 || n === 2)

	const selector: TtsRunSelector = {
		datasetId,
		...(values.slice ? { slices: splitCsv(values.slice) } : {}),
		...(values.lang ? { languages: splitCsv(values.lang) } : {}),
		...(speakersRaw.length > 0 ? { expectedSpeakers: speakersRaw } : {}),
		...(values.sample ? { sampleIds: splitCsv(values.sample) } : {}),
		...(values['max-samples'] ? { maxSamples: Number.parseInt(values['max-samples'], 10) } : {}),
	}

	const bundle = loadTtsDatasetBundle(ctx.ttsSuiteSources, datasetId)
	const { samples, selectedSamplesSha256 } = selectTtsDatasetSamples(bundle, selector)

	if (values['dry-run']) {
		if (values.json) {
			ctx.write(
				JSON.stringify(
					{
						dryRun: true,
						providerId,
						datasetId,
						mode,
						selectedSampleCount: samples.length,
						selectedSamplesSha256,
						sampleIds: samples.map((s) => s.sampleId),
					},
					null,
					2,
				),
			)
			return
		}
		ctx.write(
			`Dry run: ${samples.length} TTS samples matched in ${datasetId} for ${providerId} (${mode})`,
		)
		return
	}

	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const settings = store.get()
		const adapter = resolveTtsProviderAdapter(providerId, settings, ctx.mockEnabled, {
			env: ctx.env,
			fetchImpl: ctx.fetchImpl,
		})
		const voiceId = values.voice?.trim() || (providerId === 'mock-tts' ? 'mock-clean' : 'liufei')
		const repeatCount = Math.max(1, Number.parseInt(values.repeat ?? '1', 10) || 1)
		const concurrency = values.concurrency
			? Math.max(1, Number.parseInt(values.concurrency, 10) || 1)
			: undefined

		const result = await executeTtsEvaluationRun({
			evalDb,
			ttsSuiteSources: ctx.ttsSuiteSources,
			ttsRunsRoot: ctx.ttsRunsRoot,
			adapter,
			selector,
			voiceId,
			mode,
			repeatCount,
			concurrency,
			dualStt: values['dual-stt'],
			skipStt: values['skip-stt'],
			invokeConfig: { mode, kiwyPreset: preset },
			kiwyBaseUrl: resolveKiwyTtsBaseUrl(settings, ctx.env),
			mockEnabled: ctx.mockEnabled,
			fetchImpl: ctx.fetchImpl,
		})

		if (values.json) {
			ctx.write(JSON.stringify(result, null, 2))
			return
		}
		const all = result.slices.find((s) => s.sliceKey === 'ALL')
		ctx.write(
			`TTS Run ${result.run.runId} (${result.run.providerId}/${result.run.voiceId}) completed:`,
		)
		ctx.write(
			`  samples=${result.scores.length}, fail=${fmtRate(all?.failureRate)}, Norm MER=${fmtRate(all?.sttNormMer)}, LUFS=${fmtOpt(all?.lufsMean, ' LUFS')}, SNR P10=${fmtOpt(all?.snrP10Db, ' dB')}`,
		)
	} finally {
		store.close()
		evalDb.close()
	}
}

function handleTtsRuns(args: string[], ctx: TtsCliContext): void {
	const { values } = parseArgs({
		args,
		options: {
			dataset: { type: 'string' },
			provider: { type: 'string' },
			limit: { type: 'string', default: '25' },
			json: { type: 'boolean', default: false },
		},
		strict: true,
	})
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const limit = Math.max(1, Number.parseInt(values.limit ?? '25', 10) || 25)
		const runs = evalDb.tts
			.listRuns(values.dataset)
			.filter((r) => !values.provider || r.providerId === values.provider)
			.slice(0, limit)
			.map((run) => {
				const all = evalDb.tts.listRunSliceAggregates(run.runId).find((s) => s.sliceKey === 'ALL')
				return {
					...run,
					overall: all ?? null,
				}
			})

		if (values.json) {
			ctx.write(JSON.stringify({ count: runs.length, runs }, null, 2))
			return
		}
		ctx.write(`TTS Runs (${runs.length}):`)
		for (const r of runs) {
			ctx.write(
				`- ${r.runId} | ${r.providerId}/${r.voiceId} | ${r.datasetId} | ${r.status} | n=${r.selectedSampleCount}x${r.repeatCount} | MER=${fmtRate(r.overall?.sttNormMer)} | LUFS=${fmtOpt(r.overall?.lufsMean)}`,
			)
		}
	} finally {
		evalDb.close()
	}
}

function handleTtsShow(args: string[], ctx: TtsCliContext): void {
	const { values, positionals } = parseArgs({
		args,
		options: {
			samples: { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const runId = positionals[0]
	if (!runId) {
		throw new Error('Usage: speedo tts show <runId> [--samples] [--json]')
	}
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const run = evalDb.tts.getRun(runId)
		if (!run) throw new Error(`TTS run '${runId}' not found`)
		const slices = evalDb.tts.listRunSliceAggregates(runId)
		const scores = evalDb.tts.listSampleScores(runId)
		if (values.json) {
			ctx.write(
				JSON.stringify(
					{
						run,
						slices,
						...(values.samples ? { samples: scores } : { sampleCount: scores.length }),
					},
					null,
					2,
				),
			)
			return
		}
		ctx.write(
			`TTS Run ${run.runId}: ${run.providerId}/${run.voiceId} on ${run.datasetId} (${run.status})`,
		)
		for (const s of slices) {
			ctx.write(
				`  ${s.sliceKey.padEnd(28)} | n=${String(s.sampleCount).padStart(3)} | MER=${fmtRate(s.sttNormMer).padStart(7)} | LUFS=${fmtOpt(s.lufsMean).padStart(6)} | SNR P10=${fmtOpt(s.snrP10Db).padStart(6)}`,
			)
		}
		if (values.samples) {
			ctx.write('Samples:')
			for (const sc of scores) {
				ctx.write(
					`  - ${sc.sampleId}#r${sc.repeatIndex} | ${sc.callStatus} | sr=${sc.sampleRate ?? '-'} | dur=${sc.audioDurationMs ?? '-'}ms | LUFS=${fmtOpt(sc.lufsIntegrated)} | MER=${fmtRate(sc.sttNormMer)} | flags=${sc.defectFlags.join(',') || 'none'}`,
				)
			}
		}
	} finally {
		evalDb.close()
	}
}

function handleTtsRescore(args: string[], ctx: TtsCliContext): void {
	const { values, positionals } = parseArgs({
		args,
		options: {
			'run-id': { type: 'string' },
			all: { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const runId = values['run-id'] ?? positionals[0]
	if (!values.all && !runId) {
		throw new Error('Usage: speedo tts rescore (<runId> | --run-id <id> | --all) [--json]')
	}
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const results = values.all
			? rescoreAllTtsRuns({
					evalDb,
					ttsSuiteSources: ctx.ttsSuiteSources,
					ttsRunsRoot: ctx.ttsRunsRoot,
				})
			: [
					rescoreTtsRun({
						evalDb,
						ttsSuiteSources: ctx.ttsSuiteSources,
						ttsRunsRoot: ctx.ttsRunsRoot,
						runId: runId as string,
					}),
				]
		if (values.json) {
			ctx.write(
				JSON.stringify(
					{
						rescoredCount: results.length,
						runs: results.map((r) => ({
							runId: r.run.runId,
							sampleCount: r.scores.length,
							overall: r.slices.find((s) => s.sliceKey === 'ALL') ?? null,
						})),
					},
					null,
					2,
				),
			)
			return
		}
		for (const r of results) {
			const all = r.slices.find((s) => s.sliceKey === 'ALL')
			ctx.write(
				`Rescored TTS run ${r.run.runId}: samples=${r.scores.length}, MER=${fmtRate(all?.sttNormMer)}, LUFS=${fmtOpt(all?.lufsMean)}`,
			)
		}
	} finally {
		evalDb.close()
	}
}

async function handleTtsProbe(args: string[], ctx: TtsCliContext): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		options: {
			all: { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	try {
		const settings = store.get()
		const opts = {
			env: ctx.env,
			fetchImpl: ctx.fetchImpl,
			larkyConfigPath: ctx.larkyConfigPath,
		}
		const targetIds = values.all
			? listTtsProviderDescriptors(settings, ctx.mockEnabled, opts).map((p) => p.providerId)
			: positionals[0]
				? [positionals[0]]
				: []
		if (targetIds.length === 0) {
			throw new Error('Usage: speedo tts probe (<providerId> | --all) [--json]')
		}
		const results = await Promise.all(
			targetIds.map((id) => probeTtsProviderConnection(id, settings, ctx.mockEnabled, opts)),
		)
		if (values.json) {
			ctx.write(JSON.stringify({ results }, null, 2))
			return
		}
		for (const r of results) {
			ctx.write(
				`${r.ok ? 'OK  ' : 'FAIL'} ${r.providerId.padEnd(20)} (${r.latencyMs}ms) | ${r.detail}`,
			)
		}
	} finally {
		store.close()
	}
}

async function handleTtsJudgeAudio(args: string[], ctx: TtsCliContext): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		options: {
			'run-id': { type: 'string' },
			policy: { type: 'string', default: 'dual' },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const runId = values['run-id'] ?? positionals[0]
	if (!runId) {
		throw new Error(
			'Usage: speedo tts judge-audio <runId> [--policy dual|gemini_only|kiwy_only] [--json]',
		)
	}
	const policy = (values.policy ?? 'dual') as TtsAudioJudgePolicy
	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const settings = store.get()
		const geminiCreds = resolveGeminiCredentials(settings, ctx.env)
		const result = await judgeTtsRunAudio({
			evalDb,
			ttsSuiteSources: ctx.ttsSuiteSources,
			ttsRunsRoot: ctx.ttsRunsRoot,
			runId,
			policy,
			kiwyBaseUrl: resolveKiwyTtsBaseUrl(settings, ctx.env),
			geminiApiKey: geminiCreds.apiKey,
			geminiBaseUrl: geminiCreds.baseUrl,
			geminiModel: settings.gemini.flashModel,
			mockEnabled: ctx.mockEnabled,
			fetchImpl: ctx.fetchImpl,
		})
		if (values.json) {
			ctx.write(JSON.stringify(result, null, 2))
			return
		}
		const all = result.slices.find((s) => s.sliceKey === 'ALL')
		ctx.write(
			`Audio-LLM judged ${result.judgedCount} samples for ${result.runId}: AudioJudge=${fmtOpt(all?.audioJudgeMean)}/5`,
		)
	} finally {
		store.close()
		evalDb.close()
	}
}

async function handleTtsCompare(args: string[], ctx: TtsCliContext): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		options: {
			pairwise: { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const runA = positionals[0]
	const runB = positionals[1]
	if (!runA || !runB) {
		throw new Error('Usage: speedo tts compare <runA> <runB> [--pairwise] [--json]')
	}
	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const settings = store.get()
		const geminiCreds = resolveGeminiCredentials(settings, ctx.env)
		const result = values.pairwise
			? await runPairwiseComparisonForRuns({
					evalDb,
					ttsSuiteSources: ctx.ttsSuiteSources,
					ttsRunsRoot: ctx.ttsRunsRoot,
					baselineRunId: runA,
					candidateRunId: runB,
					geminiApiKey: geminiCreds.apiKey,
					geminiBaseUrl: geminiCreds.baseUrl,
					geminiModel: settings.gemini.flashModel,
					mockEnabled: ctx.mockEnabled,
					fetchImpl: ctx.fetchImpl,
				})
			: compareTtsRuns({ evalDb, baselineRunId: runA, candidateRunId: runB })
		if (values.json) {
			ctx.write(JSON.stringify(result, null, 2))
			return
		}
		ctx.write(`TTS Compare ${runA} vs ${runB} (paired=${result.pairedSampleCount}):`)
		for (const m of Object.values(result.metrics)) {
			if (m.pairedCount === 0) continue
			ctx.write(
				`  ${m.metric.padEnd(18)} | A=${fmtOpt(m.meanA)} B=${fmtOpt(m.meanB)} Δ=${fmtOpt(m.delta)} [${fmtOpt(m.ci95Low)}, ${fmtOpt(m.ci95High)}] p=${fmtOpt(m.pValue, '', 4)}`,
			)
		}
	} finally {
		store.close()
		evalDb.close()
	}
}
