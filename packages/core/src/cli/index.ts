import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type {
	DatasetRunSelector,
	DatasetTier,
	EvalMode,
	SliceAggregateRecord,
} from '@speedo/shared'
import { AzCliTokenProvider } from '../adapters/azure-auth.ts'
import { resolveProviderAdapter } from '../adapters/registry.ts'
import { loadDatasetBundle, loadDatasetCatalog, selectDatasetSamples } from '../dataset/loader.ts'
import { AppSettingsStore } from '../db/app-settings.ts'
import { EvalDatabase } from '../db/eval-db.ts'
import { executeEvaluationRun, rescoreExistingRun } from '../harness/runner.ts'
import { createSpeedoServer } from '../server/app.ts'

async function main(): Promise<void> {
	const rawArgs = process.argv.slice(2)
	const subcommand = rawArgs[0] ?? 'help'
	const restArgs = rawArgs.slice(1)

	const dataDir = resolve(process.env.SPEEDO_DATA_DIR?.trim() || './data')
	const datasetsRoot = join(dataDir, 'datasets')
	const runsRoot = join(dataDir, 'runs')
	const appDbPath = join(dataDir, 'app.sqlite')
	const evalDbPath = join(dataDir, 'eval.sqlite')

	if (subcommand === 'help' || subcommand === '--help' || subcommand === '-h') {
		printHelp()
		return
	}

	if (subcommand === 'datasets') {
		const catalog = loadDatasetCatalog(datasetsRoot)
		console.log(`Datasets Root: ${datasetsRoot} (${catalog.datasets.length} registered)\n`)
		for (const d of catalog.datasets) {
			const mins = (d.totalDurationMs / 60_000).toFixed(1)
			console.log(
				`- ${d.datasetId} (${d.sampleCount} samples | speech=${d.speechSampleCount}, nonSpeech=${d.nonSpeechCount}, mfaAligned=${d.mfaWordAlignedSamples} | ${mins} min)`,
			)
			console.log(`  tiers : ${JSON.stringify(d.tiers)}`)
			console.log(`  slices: ${JSON.stringify(d.slices)}`)
			console.log(`  langs : ${JSON.stringify(d.languages)}`)
			console.log(`  sha256: ${d.manifestSha256}\n`)
		}
		return
	}

	if (subcommand === 'sync-roso') {
		const store = new AppSettingsStore(appDbPath)
		try {
			const synced = store.syncAzureMaiFromRoso()
			const current = store.get()
			if (!synced && !current.azureMai.host) {
				throw new Error('Could not find MAI settings in ~/.roso/app.sqlite')
			}
			const hostSuffix = current.azureMai.host.split('.').slice(1).join('.')
			console.log(
				`Synced Azure MAI config into ${appDbPath} (0600): host=*.${hostSuffix}, model=${current.azureMai.fastModel}, tenantConfigured=${Boolean(current.azureMai.tenantId)}`,
			)
			const tokenProvider = new AzCliTokenProvider(current.azureMai.tenantId)
			const tok = await tokenProvider.getToken()
			console.log(`Entra ID (az) token check: OK (bearer length=${tok.length})`)
		} finally {
			store.close()
		}
		return
	}

	if (subcommand === 'status') {
		const catalog = loadDatasetCatalog(datasetsRoot)
		const store = new AppSettingsStore(appDbPath)
		const evalDb = new EvalDatabase(evalDbPath)
		try {
			const cfg = store.get()
			const runs = evalDb.listRuns()
			console.log(
				JSON.stringify(
					{
						dataDir,
						datasets: catalog.datasets.map((d) => ({
							id: d.datasetId,
							samples: d.sampleCount,
						})),
						azureMaiConfigured: Boolean(cfg.azureMai.host),
						azureFastModel: cfg.azureMai.fastModel,
						azureMai2Model: cfg.azureMai.mai2Model,
						geminiKeySource: store.getRedacted().gemini.keySource,
						totalRuns: runs.length,
					},
					null,
					2,
				),
			)
		} finally {
			store.close()
			evalDb.close()
		}
		return
	}

	if (subcommand === 'run') {
		const { values } = parseArgs({
			args: restArgs,
			options: {
				provider: { type: 'string', default: 'azure-mai-2.5' },
				dataset: { type: 'string', default: 'smoke-v1.0' },
				mode: { type: 'string', default: 'batch' },
				tier: { type: 'string' },
				slice: { type: 'string' },
				subslice: { type: 'string' },
				lang: { type: 'string' },
				phenomena: { type: 'string' },
				samples: { type: 'string' },
				'fixture-mode': { type: 'string', default: 'include' },
				'require-word-alignments': { type: 'boolean', default: false },
				'limit-per-slice': { type: 'string' },
				'max-samples': { type: 'string' },
				concurrency: { type: 'string', default: '3' },
				'chunk-ms': { type: 'string', default: '100' },
				hotwords: { type: 'string' },
				'no-warmup': { type: 'boolean', default: false },
				'dry-run': { type: 'boolean', default: false },
			},
			strict: true,
		})

		const selector: DatasetRunSelector = {
			datasetId: values.dataset ?? 'smoke-v1.0',
			...(values.tier ? { tiers: splitCsv(values.tier) as DatasetTier[] } : {}),
			...(values.slice ? { slices: splitCsv(values.slice) } : {}),
			...(values.subslice ? { subslices: splitCsv(values.subslice) } : {}),
			...(values.lang ? { languages: splitCsv(values.lang) } : {}),
			...(values.phenomena ? { phenomena: splitCsv(values.phenomena) } : {}),
			...(values.samples ? { sampleIds: splitCsv(values.samples) } : {}),
			fixtureMode: (values['fixture-mode'] as DatasetRunSelector['fixtureMode']) ?? 'include',
			requireWordAlignments: Boolean(values['require-word-alignments']),
			...(values['limit-per-slice']
				? { limitPerSlice: Number.parseInt(values['limit-per-slice'], 10) }
				: {}),
			...(values['max-samples'] ? { maxSamples: Number.parseInt(values['max-samples'], 10) } : {}),
		}

		if (values['dry-run']) {
			const bundle = loadDatasetBundle(datasetsRoot, selector.datasetId)
			const selected = selectDatasetSamples(bundle, selector)
			console.log(
				JSON.stringify(
					{
						datasetId: selector.datasetId,
						matchedSamples: selected.samples.length,
						selectedSamplesSha256: selected.selectedSamplesSha256,
						sampleIds: selected.samples.map((s) => s.sampleId),
					},
					null,
					2,
				),
			)
			return
		}

		const store = new AppSettingsStore(appDbPath)
		const evalDb = new EvalDatabase(evalDbPath)
		try {
			let settings = store.get()
			if (
				(values.provider === 'azure-mai-2.5' ||
					values.provider === 'azure-mai-2' ||
					values.provider === 'azure-mai-2-stream') &&
				!settings.azureMai.host
			) {
				if (store.syncAzureMaiFromRoso()) {
					settings = store.get()
					console.log('Auto-imported Azure MAI host & tenant configuration from ~/.roso/app.sqlite')
				}
			}

			const adapter = resolveProviderAdapter(values.provider ?? 'azure-mai-2.5', settings, {
				mockEnabled: process.env.SPEEDO_MOCK_PROVIDERS === '1',
			})
			const mode = (values.mode ?? 'batch') as EvalMode
			const concurrency = Number.parseInt(values.concurrency ?? '3', 10)
			const chunkMs = Number.parseInt(values['chunk-ms'] ?? '100', 10)
			const hotwords = values.hotwords ? splitCsv(values.hotwords) : undefined

			console.log(
				`Starting ${mode.toUpperCase()} EvalRun | provider=${adapter.providerId} (${adapter.modelVersion}) | dataset=${selector.datasetId} | concurrency=${concurrency}`,
			)

			const result = await executeEvaluationRun({
				datasetsRoot,
				runsRoot,
				evalDb,
				adapter,
				mode,
				selector,
				invokeConfig: {
					concurrency,
					chunkMs,
					...(hotwords ? { hotwords } : {}),
				},
				skipWarmup: Boolean(values['no-warmup']),
				onProgress(ev) {
					const tag = ev.callStatus.toUpperCase().padEnd(7)
					const durSec = (ev.sample.audio.durationMs / 1000).toFixed(1)
					const preview = ev.errorMessage
						? `ERR: ${ev.errorMessage.slice(0, 80)}`
						: ev.previewText.replace(/\s+/g, ' ').slice(0, 72)
					console.log(
						`  [${String(ev.index).padStart(3)}/${ev.total}] ${tag} ${ev.sample.sampleId.padEnd(28)} (${durSec}s audio -> ${Math.round(ev.elapsedMs)}ms) | ${preview}`,
					)
				},
			})

			console.log(`\nRun Completed: ${result.run.runId} (status=${result.run.status})`)
			console.log(`Traces Saved : ${result.run.traceDir}`)
			printAggregateTable(result.scored.sliceAggregates)
		} finally {
			store.close()
			evalDb.close()
		}
		return
	}

	if (subcommand === 'rescore') {
		const { values } = parseArgs({
			args: restArgs,
			options: {
				'run-id': { type: 'string' },
				all: { type: 'boolean', default: false },
			},
			strict: true,
		})
		const evalDb = new EvalDatabase(evalDbPath)
		try {
			const targets = values.all
				? evalDb.listRuns().map((r) => r.runId)
				: values['run-id']
					? [values['run-id']]
					: []
			if (targets.length === 0) {
				throw new Error('Specify --run-id <id> or --all')
			}
			const t0 = performance.now()
			for (const rid of targets) {
				const out = rescoreExistingRun({ datasetsRoot, evalDb, runId: rid })
				const allAgg = out.sliceAggregates.find((a) => a.sliceKey === 'ALL')
				console.log(
					`Rescored ${rid} (${out.normalizerVersion}): samples=${allAgg?.sampleCount ?? 0}, normMER=${fmtPct(allAgg?.normMer ?? null)}, fmtMER=${fmtPct(allAgg?.fmtMer ?? null)}`,
				)
			}
			console.log(`Zero-Cost Rescore finished in ${(performance.now() - t0).toFixed(1)}ms.`)
		} finally {
			evalDb.close()
		}
		return
	}

	if (subcommand === 'runs') {
		const evalDb = new EvalDatabase(evalDbPath)
		try {
			const runs = evalDb.listRuns()
			if (runs.length === 0) {
				console.log('No evaluation runs recorded yet.')
				return
			}
			for (const r of runs) {
				const allAgg = evalDb.getSliceAggregates(r.runId).find((a) => a.sliceKey === 'ALL')
				console.log(
					`${r.runId} | ${r.providerId} | ${r.datasetId} (${r.selectedSampleCount} samples, ${r.mode}) | status=${r.status} | normMER=${fmtPct(allAgg?.normMer ?? null)} | fmtMER=${fmtPct(allAgg?.fmtMer ?? null)} | RTFx=${fmtNum(allAgg?.rtfxThroughput ?? null)}x`,
				)
			}
		} finally {
			evalDb.close()
		}
		return
	}

	if (subcommand === 'show') {
		const runId = restArgs[0]
		if (!runId) throw new Error('Usage: speedo show <runId>')
		const evalDb = new EvalDatabase(evalDbPath)
		try {
			const run = evalDb.getRun(runId)
			if (!run) throw new Error(`Run '${runId}' not found`)
			console.log(
				`Run ${run.runId} | provider=${run.providerId} | dataset=${run.datasetId} | samples=${run.selectedSampleCount} | status=${run.status} | normalizer=${run.normalizerVersion}`,
			)
			printAggregateTable(evalDb.getSliceAggregates(runId))
			const scores = evalDb.getSampleScores(runId)
			console.log('\nPer-Sample Details (ordered by Normalized Error Rate DESC):')
			for (const sc of scores) {
				const errTag =
					sc.normErrorRate !== null
						? `normMER=${fmtPct(sc.normErrorRate)} (S=${sc.normS}/D=${sc.normD}/I=${sc.normI}/N=${sc.normN})`
						: sc.falseEmission > 0
							? 'FALSE_EMISSION=1'
							: 'NON_SPEECH_CLEAN'
				console.log(
					`- ${sc.sampleId.padEnd(28)} [${sc.callStatus}] ${errTag} | ent=${sc.entityHits}/${sc.entityTotal} | ${(sc.hypRaw ?? '').slice(0, 80)}`,
				)
			}
		} finally {
			evalDb.close()
		}
		return
	}

	if (subcommand === 'serve') {
		const { values } = parseArgs({
			args: restArgs,
			options: {
				port: { type: 'string', default: '37069' },
				host: { type: 'string', default: '127.0.0.1' },
				'static-dir': { type: 'string' },
			},
			strict: true,
		})
		const port = Number.parseInt(values.port ?? '37069', 10)
		const hostname = values.host ?? '127.0.0.1'
		const handle = createSpeedoServer({
			port,
			hostname,
			dataDir,
			...(values['static-dir'] ? { staticDir: resolve(values['static-dir']) } : {}),
		})
		console.log(`Speedo daemon listening on ${handle.url} (dataDir=${dataDir})`)
		const shutdown = () => {
			handle.stop()
			process.exit(0)
		}
		process.on('SIGINT', shutdown)
		process.on('SIGTERM', shutdown)
		await new Promise(() => {})
	}

	throw new Error(`Unknown command '${subcommand}'. Run with --help for usage.`)
}

function printAggregateTable(aggregates: readonly SliceAggregateRecord[]): void {
	console.log(
		'\nSlice Key                        | Count | Norm MER | Fmt MER  | Entity FNR | FalseEmis | RTFx(P50/Batch)',
	)
	console.log('-'.repeat(104))
	for (const a of aggregates) {
		const rtfx =
			a.rtfxThroughput !== null
				? `${fmtNum(a.rtfxSampleP50)}x / ${fmtNum(a.rtfxThroughput)}x`
				: `${fmtNum(a.rtfxSampleP50)}x`
		console.log(
			`${a.sliceKey.padEnd(32)} | ${String(a.sampleCount).padStart(5)} | ${fmtPct(a.normMer).padStart(8)} | ${fmtPct(a.fmtMer).padStart(8)} | ${fmtPct(a.entityFnr).padStart(10)} | ${fmtPct(a.falseEmissionRate).padStart(9)} | ${rtfx}`,
		)
	}
}

function fmtPct(val: number | null): string {
	return val === null ? 'N/A' : `${(val * 100).toFixed(2)}%`
}

function fmtNum(val: number | null): string {
	return val === null ? 'N/A' : val.toFixed(2)
}

function splitCsv(raw: string): string[] {
	return raw
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
}

function printHelp(): void {
	console.log(`Speedo CLI — Local Dual-Track ASR Evaluation Workbench

Commands:
  datasets                      List registered datasets, tiers, and slice counts
  sync-roso                     Import MAI host & tenantId from ~/.roso/app.sqlite and verify az token
  status                        Show local database and configuration summary
  run [options]                 Execute an evaluation run at arbitrary granularity
    --provider <id>             Provider ID (azure-mai-2.5 | azure-mai-2 | azure-mai-2-stream | gemini-transcribe-1 | gemini-transcribe-live-1 | gemini-2.5-flash | gemini-3.8-flash | local-whisper-http | qwen3-asr | mock)
    --dataset <id>              Dataset ID (default: smoke-v1.0 | baseline-100-v1.0)
    --mode <batch|streaming>    Execution track (default: batch)
    --tier <csv>                Filter by tiers (tier0_smoke,tier1_golden,tier2_stress)
    --slice <csv>               Filter by slices (en_mfa_latency,zhen_codeswitch,entity_and_itn,...)
    --subslice <csv>            Filter by subslices (zh_named_entity,en_strict_itn,...)
    --lang <csv>                Filter by languages (en,zh,zh-en,ja,fr,es,none)
    --samples <csv>             Run specific sampleIds only
    --fixture-mode <mode>       include | exclude | only non-speech redline fixtures
    --require-word-alignments   Only run samples carrying physical MFA word alignments
    --limit-per-slice <k>       Cap at K samples per slice for balanced quick probing
    --max-samples <n>           Cap total selected samples
    --concurrency <n>           Batch concurrency pool size (default: 3)
    --chunk-ms <n>              Streaming frame duration ms (default: 100)
    --hotwords <csv>            Optional contextual biasing phrase list
    --dry-run                   Preview matched sampleIds and fingerprint without calling models
  rescore [--run-id <id>|--all] Zero-cost offline rescore from immutable traces
  runs                          List historical evaluation runs
  show <runId>                  Inspect slice aggregates and per-sample error breakdown
  serve [--port 37069]          Start local HTTP/SSE/Range Audio API server
`)
}

main().catch((err) => {
	console.error(`Error: ${err instanceof Error ? err.message : String(err)}`)
	process.exit(1)
})
