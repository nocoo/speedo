import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import type {
	AiEvaluationScope,
	AuditTag,
	DatasetRunSelector,
	DatasetTier,
	EvalGroupRecord,
	EvalMode,
	HotwordSource,
	SliceAggregateRecord,
	SpeedoAppSettings,
	StreamingVadMode,
	TranscribeStyle,
} from '@speedo/shared'
import { AUDIO_ARBITRATION_PROMPT_VERSION, type AudioArbitrationScope } from '@speedo/shared'

import { isAllowedLarkyGatewayUrl, maskLarkyApiKey } from '../adapters/larky-auth.ts'
import {
	listProviderDescriptors,
	probeProviderConnection,
	resolveProviderAdapter,
} from '../adapters/registry.ts'
import {
	parseEnvSuitePaths,
	parseEnvTtsSuitePaths,
	resolveBuiltinSuitesDir,
	resolveBuiltinTtsSuitesDir,
	resolveSpeedoHome,
} from '../config/paths.ts'
import {
	alignDatasetSamples,
	type DatasetAlignmentSummary,
	DEFAULT_ALIGNER_MODEL,
} from '../dataset/aligner.ts'
import {
	lintSuiteGlossary,
	loadSuiteGlossaryFile,
	parseHotwordsInputFile,
	syncAllSuiteGlossariesFromDisk,
	syncSuiteGlossaryFromDisk,
	writeSuiteGlossaryFile,
} from '../dataset/glossary.ts'
import {
	buildActiveSuiteSources,
	loadDatasetBundle,
	loadDatasetCatalogFromSources,
	resolveSuiteSourceRoot,
	selectDatasetSamples,
	type SuiteSourceInput,
} from '../dataset/loader.ts'
import { AppSettingsStore, resolveLarkyMaiCredentials } from '../db/app-settings.ts'
import { EvalDatabase } from '../db/eval-db.ts'
import { migrateLiveDatabaseV7ToV8 } from '../db/migrate-v8.ts'
import {
	importBatchTracesBundle,
	mergeStoredProviderDescriptors,
} from '../harness/import-traces.ts'
import { executeEvaluationRun, rescoreExistingRun } from '../harness/runner.ts'
import { arbitrateRunAudio } from '../judge/audio-arbitrator.ts'
import { extractDatasetGlossary } from '../judge/glossary-extractor.ts'
import { judgeRunSemantics } from '../judge/semantic-judge.ts'
import { analyzeBadCases } from '../scoring/bad-cases.ts'
import { buildCompareRunsResponse } from '../scoring/compare.ts'
import { computeRunDimensions } from '../scoring/dimensions.ts'
import { NORMALIZER_VERSION } from '../scoring/normalizer.ts'
import { SEMANTIC_JUDGE_PROMPT_VERSION } from '../scoring/semantic.ts'
import { createSpeedoServer } from '../server/app.ts'
import { buildActiveTtsSuiteSources } from '../tts/dataset/loader.ts'
import { buildSpeedoCliSkillPrompt } from './skill-prompt.ts'
import { handleTtsCommand } from './tts-commands.ts'

export interface CliRuntimeDeps {
	dataDir?: string
	builtinSuitesDir?: string | null
	extraSuitePaths?: string[]
	builtinTtsSuitesDir?: string | null
	extraTtsSuitePaths?: string[]
	env?: Record<string, string | undefined>
	fetchImpl?: typeof globalThis.fetch
	larkyConfigPath?: string
	rosoDbPath?: string
	write?: (line: string) => void
}

const VALID_AUDIT_TAGS = new Set<string>([
	'dirty_ground_truth',
	'norm_missing_rule',
	'confirmed_model_bug',
])

export async function runSpeedoCli(rawArgs: string[], deps?: CliRuntimeDeps): Promise<void> {
	const env = deps?.env ?? process.env
	const write = deps?.write ?? ((line: string) => console.log(line))
	const fetchImpl = deps?.fetchImpl ?? globalThis.fetch

	const subcommand = rawArgs[0] ?? 'help'
	const restArgs = rawArgs.slice(1)

	if (subcommand === '--skill' || subcommand === 'skill') {
		write(buildSpeedoCliSkillPrompt())
		return
	}
	if (subcommand === 'help' || subcommand === '--help' || subcommand === '-h') {
		write(buildHelpText())
		return
	}

	const dataDir = resolveSpeedoHome(env, deps?.dataDir)
	mkdirSync(dataDir, { recursive: true })
	const builtinSuitesDir = resolveBuiltinSuitesDir(env, deps?.builtinSuitesDir)
	const envSuitePaths = [...parseEnvSuitePaths(env), ...(deps?.extraSuitePaths ?? [])]
	const builtinTtsSuitesDir = resolveBuiltinTtsSuitesDir(env, deps?.builtinTtsSuitesDir)
	const envTtsSuitePaths = [...parseEnvTtsSuitePaths(env), ...(deps?.extraTtsSuitePaths ?? [])]
	const runsRoot = join(dataDir, 'runs')
	const ttsRunsRoot = join(dataDir, 'tts', 'runs')
	const appDbPath = join(dataDir, 'app.sqlite')
	const evalDbPath = join(dataDir, 'eval.sqlite')
	const mockEnabled = env.SPEEDO_MOCK_PROVIDERS === '1'

	const loadSuiteSources = (): SuiteSourceInput[] => {
		const store = new AppSettingsStore(appDbPath, env, undefined, deps?.larkyConfigPath)
		try {
			return buildActiveSuiteSources({
				builtinSuitesDir,
				configuredSources: store.get().suiteSources,
				envSuitePaths,
			})
		} finally {
			store.close()
		}
	}

	const loadTtsSuiteSources = (): SuiteSourceInput[] => {
		const store = new AppSettingsStore(appDbPath, env, undefined, deps?.larkyConfigPath)
		try {
			return buildActiveTtsSuiteSources({
				builtinTtsSuitesDir,
				configuredSources: store.get().suiteSources,
				envTtsSuitePaths,
			})
		} finally {
			store.close()
		}
	}

	switch (subcommand) {
		case 'sources':
			return handleSources(restArgs, {
				appDbPath,
				builtinSuitesDir,
				envSuitePaths,
				env,
				larkyConfigPath: deps?.larkyConfigPath,
				write,
			})
		case 'datasets':
			return handleDatasets(restArgs, {
				suiteSources: loadSuiteSources(),
				evalDbPath,
				write,
			})
		case 'suite-note':
			return handleSuiteNote(restArgs, { evalDbPath, write })
		case 'suite-glossary':
			return handleSuiteGlossary(restArgs, {
				suiteSources: loadSuiteSources(),
				appDbPath,
				evalDbPath,
				env,
				mockEnabled,
				fetchImpl,
				write,
			})
		case 'cases':
			return handleCases(restArgs, {
				suiteSources: loadSuiteSources(),
				evalDbPath,
				write,
			})
		case 'models':
			return handleModels(restArgs, {
				appDbPath,
				evalDbPath,
				env,
				mockEnabled,
				larkyConfigPath: deps?.larkyConfigPath,
				write,
			})
		case 'probe':
			return handleProbe(restArgs, {
				appDbPath,
				env,
				mockEnabled,
				fetchImpl,
				larkyConfigPath: deps?.larkyConfigPath,
				write,
			})
		case 'settings':
			return handleSettings(restArgs, {
				appDbPath,
				env,
				larkyConfigPath: deps?.larkyConfigPath,
				write,
			})
		case 'sync-roso':
			return handleSyncRoso({
				appDbPath,
				env,
				mockEnabled,
				fetchImpl,
				larkyConfigPath: deps?.larkyConfigPath,
				rosoDbPath: deps?.rosoDbPath,
				write,
			})
		case 'status':
			return handleStatus(restArgs, {
				dataDir,
				suiteSources: loadSuiteSources(),
				appDbPath,
				evalDbPath,
				env,
				mockEnabled,
				larkyConfigPath: deps?.larkyConfigPath,
				write,
			})
		case 'run':
			return handleRun(restArgs, {
				suiteSources: loadSuiteSources(),
				runsRoot,
				appDbPath,
				evalDbPath,
				env,
				mockEnabled,
				larkyConfigPath: deps?.larkyConfigPath,
				rosoDbPath: deps?.rosoDbPath,
				write,
			})
		case 'runs':
			return handleRuns(restArgs, { evalDbPath, write })
		case 'show':
			return handleShow(restArgs, { evalDbPath, write })
		case 'rescore':
			return handleRescore(restArgs, {
				suiteSources: loadSuiteSources(),
				runsRoot,
				appDbPath,
				evalDbPath,
				env,
				write,
			})
		case 'import-traces':
			return handleImportTraces(restArgs, {
				suiteSources: loadSuiteSources(),
				runsRoot,
				evalDbPath,
				write,
			})
		case 'align':
			return handleAlign(restArgs, {
				suiteSources: loadSuiteSources(),
				runsRoot,
				evalDbPath,
				env,
				mockEnabled,
				fetchImpl,
				write,
			})
		case 'judge-semantic':
			return handleJudgeSemantic(restArgs, {
				suiteSources: loadSuiteSources(),
				appDbPath,
				evalDbPath,
				env,
				mockEnabled,
				fetchImpl,
				write,
			})
		case 'arbitrate':
			return handleArbitrate(restArgs, {
				suiteSources: loadSuiteSources(),
				appDbPath,
				evalDbPath,
				env,
				mockEnabled,
				fetchImpl,
				write,
			})
		case 'migrate-v8':
			return handleMigrateV8(restArgs, {
				suiteSources: loadSuiteSources(),
				evalDbPath,
				write,
			})
		case 'vocab':
			return handleVocab(restArgs, {
				suiteSources: loadSuiteSources(),
				evalDbPath,
				write,
			})
		case 'eval-dim':
			return handleEvalDim(restArgs, {
				suiteSources: loadSuiteSources(),
				appDbPath,
				evalDbPath,
				env,
				mockEnabled,
				fetchImpl,
				write,
			})
		case 'exclude':
			return handleExclude(restArgs, { evalDbPath, write })
		case 'compare':
			return handleCompare(restArgs, {
				suiteSources: loadSuiteSources(),
				evalDbPath,
				write,
			})
		case 'bad-cases':
			return handleBadCases(restArgs, {
				suiteSources: loadSuiteSources(),
				evalDbPath,
				write,
			})
		case 'audit':
			return handleAudit(restArgs, { evalDbPath, write })
		case 'groups':
			return handleGroups(restArgs, { evalDbPath, write })
		case 'ai':
			return handleAi(restArgs, { evalDbPath, write })
		case 'tts':
			return handleTtsCommand(restArgs, {
				ttsSuiteSources: loadTtsSuiteSources(),
				ttsRunsRoot,
				appDbPath,
				evalDbPath,
				env,
				mockEnabled,
				fetchImpl,
				larkyConfigPath: deps?.larkyConfigPath,
				write,
			})
		case 'serve':
			return handleServe(restArgs, {
				dataDir,
				builtinSuitesDir,
				extraSuitePaths: envSuitePaths,
				builtinTtsSuitesDir,
				extraTtsSuitePaths: envTtsSuitePaths,
				write,
			})
		default:
			throw new Error(`Unknown command '${subcommand}'. Run with --help or --skill for usage.`)
	}
}

function handleSources(
	args: string[],
	ctx: {
		appDbPath: string
		builtinSuitesDir: string | null
		envSuitePaths: string[]
		env: Record<string, string | undefined>
		larkyConfigPath?: string
		write: (s: string) => void
	},
): void {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: {
			label: { type: 'string' },
			json: { type: 'boolean', default: false },
		},
		strict: true,
	})
	const action = positionals[0] ?? 'list'
	const target = positionals[1]
	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	try {
		if (action === 'add') {
			if (!target) throw new Error('Usage: speedo sources add <path> [--label <name>]')
			const inspected = resolveSuiteSourceRoot(target)
			if (!inspected.exists) throw new Error(`Directory not found: ${target}`)
			store.addSuiteSource(target, values.label)
		} else if (action === 'remove' || action === 'rm') {
			if (!target) throw new Error('Usage: speedo sources remove <id-or-path>')
			const ok = store.removeSuiteSource(target)
			if (!ok) throw new Error(`Suite source '${target}' not found`)
		} else if (action === 'enable' || action === 'disable') {
			if (!target) throw new Error(`Usage: speedo sources ${action} <id>`)
			const updated = store.updateSuiteSource(target, {
				enabled: action === 'enable',
			})
			if (!updated) throw new Error(`Suite source '${target}' not found`)
		} else if (action !== 'list') {
			throw new Error(
				`Unknown sources subcommand '${action}'. Use list, add, remove, enable, or disable.`,
			)
		}

		const sources = buildActiveSuiteSources({
			builtinSuitesDir: ctx.builtinSuitesDir,
			configuredSources: store.get().suiteSources,
			envSuitePaths: ctx.envSuitePaths,
		})
		const multi = loadDatasetCatalogFromSources(sources)
		if (values.json) {
			ctx.write(JSON.stringify({ suiteSources: multi.statuses }, null, 2))
			return
		}
		ctx.write(`Suite Sources (${multi.statuses.length}):\n`)
		for (const s of multi.statuses) {
			const state = !s.enabled ? 'disabled' : s.exists ? `${s.suiteCount} suites` : 'missing'
			ctx.write(`- [${s.kind}] ${s.id} | ${s.label} (${state})`)
			ctx.write(`  path    : ${s.path}`)
			if (s.resolvedPath && s.resolvedPath !== s.path) {
				ctx.write(`  resolved: ${s.resolvedPath}`)
			}
			if (s.datasetIds.length > 0) {
				ctx.write(`  suites  : ${s.datasetIds.join(', ')}`)
			}
			if (s.error) ctx.write(`  error   : ${s.error}`)
		}
	} finally {
		store.close()
	}
}

function handleDatasets(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		evalDbPath: string
		write: (s: string) => void
	},
): void {
	const { values } = parseArgs({
		args,
		options: { json: { type: 'boolean', default: false } },
		strict: true,
	})
	const multi = loadDatasetCatalogFromSources(ctx.suiteSources)
	const catalog = multi.catalog
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		syncAllSuiteGlossariesFromDisk(multi.datasetDirs, evalDb)
		const notes = evalDb.listDatasetNotes()
		const glossaries = evalDb.listDatasetGlossaries()
		const runs = evalDb.listRuns()
		const runCounts = new Map<string, number>()
		for (const r of runs) {
			runCounts.set(r.datasetId, (runCounts.get(r.datasetId) ?? 0) + 1)
		}
		const enriched = catalog.datasets.map((d) => ({
			...d,
			note: notes[d.datasetId]?.note ?? '',
			glossary: glossaries[d.datasetId] ?? null,
			runCount: runCounts.get(d.datasetId) ?? 0,
		}))
		if (values.json) {
			ctx.write(
				JSON.stringify(
					{
						suiteSources: multi.statuses,
						datasetsRoot: multi.activeRoots[0] ?? '',
						datasets: enriched,
					},
					null,
					2,
				),
			)
			return
		}
		ctx.write(`Suite Sources: ${multi.statuses.length} (${enriched.length} registered suites)\n`)
		for (const d of enriched) {
			const mins = (d.totalDurationMs / 60_000).toFixed(1)
			const srcTag = d.sourceKind ? ` | ${d.sourceKind}:${d.sourceLabel ?? d.sourceId}` : ''
			ctx.write(
				`- ${d.datasetId} (${d.sampleCount} samples | speech=${d.speechSampleCount}, nonSpeech=${d.nonSpeechCount}, mfaAligned=${d.mfaWordAlignedSamples} | ${mins} min | runs=${d.runCount}${srcTag})`,
			)
			ctx.write(`  tiers : ${JSON.stringify(d.tiers)}`)
			ctx.write(`  slices: ${JSON.stringify(d.slices)}`)
			ctx.write(`  langs : ${JSON.stringify(d.languages)}`)
			if (d.note) ctx.write(`  note  : ${d.note}`)
			if (d.glossary) {
				ctx.write(
					`  vocab : ${d.glossary.terms.length} terms (${d.glossary.source}) — ${d.glossary.terms.slice(0, 8).join(', ')}${d.glossary.terms.length > 8 ? '…' : ''}`,
				)
			}
			ctx.write(`  sha256: ${d.manifestSha256}\n`)
		}
	} finally {
		evalDb.close()
	}
}

function handleSuiteNote(
	args: string[],
	ctx: { evalDbPath: string; write: (s: string) => void },
): void {
	const { values, positionals } = parseArgs({
		args,
		options: {
			set: { type: 'string' },
			clear: { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const datasetId = positionals[0]
	if (!datasetId) throw new Error('Usage: speedo suite-note <datasetId> [--set <text> | --clear]')
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		if (values.clear) {
			evalDb.upsertDatasetNote(datasetId, '')
		} else if (values.set !== undefined) {
			evalDb.upsertDatasetNote(datasetId, values.set)
		}
		const saved = evalDb.listDatasetNotes()[datasetId] ?? {
			note: '',
			updatedAt: null,
		}
		if (values.json) {
			ctx.write(JSON.stringify({ datasetId, ...saved }, null, 2))
		} else {
			ctx.write(`${datasetId}: ${saved.note || '(empty)'}`)
		}
	} finally {
		evalDb.close()
	}
}

async function handleSuiteGlossary(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		appDbPath: string
		evalDbPath: string
		env: Record<string, string | undefined>
		mockEnabled: boolean
		fetchImpl?: typeof globalThis.fetch
		write: (s: string) => void
	},
): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		options: {
			extract: { type: 'boolean', default: false },
			set: { type: 'string' },
			'from-file': { type: 'string' },
			'write-file': { type: 'boolean', default: false },
			sync: { type: 'boolean', default: false },
			all: { type: 'boolean', default: false },
			lint: { type: 'boolean', default: false },
			'sample-ids': { type: 'string' },
			summary: { type: 'string' },
			clear: { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const datasetId = positionals[0]
	const multi = loadDatasetCatalogFromSources(ctx.suiteSources)
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		if (values.sync && values.all) {
			const syncedCount = syncAllSuiteGlossariesFromDisk(multi.datasetDirs, evalDb)
			if (values.json) {
				ctx.write(JSON.stringify({ syncedCount }, null, 2))
			} else {
				ctx.write(`Synced ${syncedCount} suite glossary file(s) from disk into eval.sqlite`)
			}
			return
		}
		if (!datasetId) {
			throw new Error(
				'Usage: speedo suite-glossary <datasetId> [--extract | --set <csv> | --from-file <path> | --sync | --lint | --clear] [--write-file] [--json]',
			)
		}
		const datasetDir = multi.datasetDirs.get(datasetId)

		if (values.lint) {
			const bundle = loadDatasetBundle(ctx.suiteSources, datasetId)
			const idFilter = values['sample-ids'] ? new Set(splitCsv(values['sample-ids'])) : null
			const samples = idFilter
				? bundle.samples.filter((s) => idFilter.has(s.sampleId))
				: bundle.samples
			let terms: string[] = []
			let entries = undefined
			if (values['from-file']) {
				const parsed = parseHotwordsInputFile(readFileSync(values['from-file'], 'utf8'))
				terms = parsed.terms
				entries = parsed.entries
			} else {
				const diskFile = datasetDir ? loadSuiteGlossaryFile(datasetDir) : null
				if (diskFile) {
					terms = diskFile.terms
					entries = diskFile.entries
				} else {
					terms = evalDb.getDatasetGlossary(datasetId)?.terms ?? []
				}
			}
			const report = lintSuiteGlossary({ terms, entries, samples })
			if (values.json) {
				ctx.write(JSON.stringify({ datasetId, report }, null, 2))
			} else {
				ctx.write(
					`${datasetId} glossary lint: ${report.ok ? 'PASS' : 'FAIL'} | terms=${report.termCount}/${report.maxTerms} | hits=${report.hitTermCount}/${report.termCount} (zero=${report.zeroHitCount}) | clipCov=${report.clipCoveragePct}% | entRecall=${report.entityRecallPct ?? 'N/A'}% | errors=${report.errors.length} warnings=${report.warnings.length}`,
				)
				for (const e of report.errors) ctx.write(`  [ERROR:${e.code}] ${e.detail}`)
				for (const w of report.warnings.slice(0, 15)) ctx.write(`  [WARN:${w.code}] ${w.detail}`)
			}
			return
		}

		if (values.clear) {
			evalDb.deleteDatasetGlossary(datasetId)
		} else if (values.sync) {
			if (!datasetDir) throw new Error(`Dataset '${datasetId}' not found across suite sources`)
			syncSuiteGlossaryFromDisk(datasetId, datasetDir, evalDb)
		} else if (values['from-file']) {
			const parsed = parseHotwordsInputFile(readFileSync(values['from-file'], 'utf8'))
			if (parsed.terms.length === 0) {
				evalDb.deleteDatasetGlossary(datasetId)
			} else {
				const source = parsed.source ?? 'manual'
				const summary = values.summary ?? parsed.summary ?? ''
				const version = parsed.version ?? '1.0.0'
				if (datasetDir) {
					writeSuiteGlossaryFile(datasetDir, {
						schemaVersion: '1.0',
						datasetId,
						version,
						source,
						summary,
						updatedAt: new Date().toISOString(),
						terms: parsed.terms,
						...(parsed.entries ? { entries: parsed.entries } : {}),
					})
					syncSuiteGlossaryFromDisk(datasetId, datasetDir, evalDb)
				} else {
					evalDb.upsertDatasetGlossary({
						datasetId,
						terms: parsed.terms,
						source,
						summary,
						modelUsed: `glossary.json@${version}`,
					})
				}
			}
		} else if (values.extract) {
			const settings = new AppSettingsStore(ctx.appDbPath, ctx.env).get()
			const extracted = await extractDatasetGlossary({
				datasetId,
				datasetsRoot: ctx.suiteSources,
				evalDb,
				magpieBaseUrl: settings.magpie.baseUrl,
				magpieApiKey: settings.magpie.apiKey,
				model: settings.magpie.model,
				mockMode: ctx.mockEnabled,
				fetchImpl: ctx.fetchImpl,
			})
			if (values['write-file'] && datasetDir) {
				writeSuiteGlossaryFile(datasetDir, {
					schemaVersion: '1.0',
					datasetId,
					version: '1.0.0',
					source: extracted.source,
					summary: extracted.summary,
					updatedAt: extracted.updatedAt,
					terms: extracted.terms,
				})
			}
		} else if (values.set !== undefined) {
			const terms = splitCsv(values.set)
			if (terms.length === 0) {
				evalDb.deleteDatasetGlossary(datasetId)
			} else {
				const savedRec = evalDb.upsertDatasetGlossary({
					datasetId,
					terms,
					source: 'manual',
					summary: values.summary ?? '',
				})
				if (values['write-file'] && datasetDir) {
					writeSuiteGlossaryFile(datasetDir, {
						schemaVersion: '1.0',
						datasetId,
						version: '1.0.0',
						source: 'manual',
						summary: savedRec.summary,
						updatedAt: savedRec.updatedAt,
						terms: savedRec.terms,
					})
				}
			}
		} else if (datasetDir) {
			syncSuiteGlossaryFromDisk(datasetId, datasetDir, evalDb)
		}
		const saved = evalDb.getDatasetGlossary(datasetId)
		if (values.json) {
			ctx.write(JSON.stringify({ datasetId, glossary: saved }, null, 2))
		} else if (!saved) {
			ctx.write(`${datasetId}: (no glossary)`)
		} else {
			ctx.write(
				`${datasetId}: ${saved.terms.length} terms (${saved.source}${saved.modelUsed ? ` · ${saved.modelUsed}` : ''})`,
			)
			if (saved.summary) ctx.write(`  summary: ${saved.summary}`)
			ctx.write(`  terms  : ${saved.terms.join(', ')}`)
		}
	} finally {
		evalDb.close()
	}
}

function handleCases(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		evalDbPath: string
		write: (s: string) => void
	},
): void {
	const { values, positionals } = parseArgs({
		args,
		options: {
			slice: { type: 'string' },
			lang: { type: 'string' },
			tier: { type: 'string' },
			q: { type: 'string' },
			sample: { type: 'string' },
			limit: { type: 'string', default: '25' },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const datasetId = positionals[0]
	if (!datasetId) throw new Error('Usage: speedo cases <datasetId> [--sample <id>] [--slice <csv>]')
	const bundle = loadDatasetBundle(ctx.suiteSources, datasetId)

	if (values.sample) {
		const sample = bundle.samples.find((s) => s.sampleId === values.sample)
		if (!sample) throw new Error(`Sample '${values.sample}' not found in '${datasetId}'`)
		const evalDb = new EvalDatabase(ctx.evalDbPath)
		try {
			const history = evalDb.getSampleScoresAcrossRuns(datasetId, sample.sampleId)
			if (values.json) {
				ctx.write(JSON.stringify({ datasetId, sample, history }, null, 2))
				return
			}
			ctx.write(
				`Case ${sample.sampleId} (${datasetId} | ${sample.tags.slice} | ${sample.groundTruth.language} | ${(sample.audio.durationMs / 1000).toFixed(1)}s)`,
			)
			ctx.write(`Ref: ${sample.groundTruth.refFormatted}`)
			ctx.write(`History (${history.length} runs):`)
			for (const h of history) {
				ctx.write(
					`  - ${h.run.providerId.padEnd(24)} (${h.run.mode.padEnd(9)}) MER=${fmtPct(h.score.normErrorRate)} | tag=${h.score.auditTag ?? 'none'} | ${(h.score.hypRaw ?? '').slice(0, 80)}`,
				)
			}
		} finally {
			evalDb.close()
		}
		return
	}

	const selector: DatasetRunSelector = {
		datasetId,
		...(values.slice ? { slices: splitCsv(values.slice) } : {}),
		...(values.lang ? { languages: splitCsv(values.lang) } : {}),
		...(values.tier ? { tiers: splitCsv(values.tier) as DatasetTier[] } : {}),
	}
	let matched = selectDatasetSamples(bundle, selector).samples
	if (values.q) {
		const q = values.q.toLowerCase()
		matched = matched.filter(
			(s) =>
				s.sampleId.toLowerCase().includes(q) ||
				s.groundTruth.refFormatted.toLowerCase().includes(q) ||
				s.tags.slice.toLowerCase().includes(q),
		)
	}
	const limit = Math.max(1, Number.parseInt(values.limit ?? '25', 10) || 25)
	const sliced = matched.slice(0, limit)
	if (values.json) {
		ctx.write(
			JSON.stringify(
				{
					datasetId,
					totalMatched: matched.length,
					returned: sliced.length,
					cases: sliced,
				},
				null,
				2,
			),
		)
		return
	}
	ctx.write(`Cases in ${datasetId}: showing ${sliced.length} of ${matched.length}`)
	for (const s of sliced) {
		ctx.write(
			`- ${s.sampleId.padEnd(30)} | ${s.tags.slice.padEnd(20)} | ${s.groundTruth.language.padEnd(5)} | ${(s.audio.durationMs / 1000).toFixed(1).padStart(5)}s | ${s.groundTruth.refFormatted.slice(0, 70)}`,
		)
	}
}

function handleModels(
	args: string[],
	ctx: {
		appDbPath: string
		evalDbPath: string
		env: Record<string, string | undefined>
		mockEnabled: boolean
		larkyConfigPath?: string
		write: (s: string) => void
	},
): void {
	const { values } = parseArgs({
		args,
		options: {
			mode: { type: 'string' },
			'configured-only': { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		strict: true,
	})
	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		let providers = mergeStoredProviderDescriptors(
			listProviderDescriptors(store.get(), ctx.mockEnabled, {
				larkyConfigPath: ctx.larkyConfigPath,
			}),
			evalDb.listStoredProviders(),
		)
		if (values.mode === 'batch') {
			providers = providers.filter((p) => p.capabilities.supportsBatch)
		} else if (values.mode === 'streaming') {
			providers = providers.filter((p) => p.capabilities.supportsStreaming)
		}
		if (values['configured-only']) {
			providers = providers.filter((p) => p.configured)
		}
		if (values.json) {
			ctx.write(JSON.stringify({ count: providers.length, providers }, null, 2))
			return
		}
		ctx.write(`Registered ASR Models (${providers.length}):`)
		for (const p of providers) {
			const tracks = [
				p.capabilities.supportsBatch ? 'batch' : null,
				p.capabilities.supportsStreaming ? 'streaming' : null,
			]
				.filter(Boolean)
				.join('/')
			ctx.write(
				`- ${p.providerId.padEnd(24)} | ${p.displayName.padEnd(26)} | ${tracks.padEnd(15)} | ${p.pricing.unitLabel.padEnd(10)} | ${p.configured ? 'READY' : 'UNCONFIGURED'} (${p.statusNote})`,
			)
		}
	} finally {
		store.close()
		evalDb.close()
	}
}

async function handleProbe(
	args: string[],
	ctx: {
		appDbPath: string
		env: Record<string, string | undefined>
		mockEnabled: boolean
		fetchImpl: typeof globalThis.fetch
		larkyConfigPath?: string
		write: (s: string) => void
	},
): Promise<void> {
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
		const targetIds = values.all
			? listProviderDescriptors(settings, ctx.mockEnabled, {
					larkyConfigPath: ctx.larkyConfigPath,
				}).map((p) => p.providerId)
			: positionals[0]
				? [positionals[0]]
				: []
		if (targetIds.length === 0) throw new Error('Usage: speedo probe <providerId | --all> [--json]')
		const results = await Promise.all(
			targetIds.map((id) =>
				probeProviderConnection(id, settings, ctx.mockEnabled, ctx.fetchImpl, {
					larkyConfigPath: ctx.larkyConfigPath,
				}),
			),
		)
		if (values.json) {
			ctx.write(JSON.stringify({ results }, null, 2))
			return
		}
		for (const r of results) {
			ctx.write(
				`${r.ok ? 'OK  ' : 'FAIL'} ${r.providerId.padEnd(24)} (${r.latencyMs}ms) | ${r.detail}`,
			)
		}
	} finally {
		store.close()
	}
}

function handleSettings(
	args: string[],
	ctx: {
		appDbPath: string
		env: Record<string, string | undefined>
		larkyConfigPath?: string
		write: (s: string) => void
	},
): void {
	const { values } = parseArgs({
		args,
		options: {
			set: { type: 'string', multiple: true },
			json: { type: 'boolean', default: false },
		},
		strict: true,
	})
	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	try {
		const sets = values.set ?? []
		if (sets.length > 0) {
			const patch: {
				azureMai?: Partial<SpeedoAppSettings['azureMai']>
				gemini?: Partial<SpeedoAppSettings['gemini']>
				localWhisper?: Partial<SpeedoAppSettings['localWhisper']>
				localEngines?: Record<string, Partial<{ baseUrl: string; model: string }>>
				magpie?: Partial<SpeedoAppSettings['magpie']>
				aiAutomation?: Partial<SpeedoAppSettings['aiAutomation']>
			} = {}
			for (const entry of sets) {
				const eq = entry.indexOf('=')
				if (eq <= 0) throw new Error(`Invalid --set '${entry}', expected key=value`)
				const key = entry.slice(0, eq).trim()
				const val = entry.slice(eq + 1).trim()
				applySettingDotPath(patch, key, val)
			}
			store.update(patch)
		}
		const redacted = store.getRedacted()
		ctx.write(JSON.stringify(redacted, null, 2))
	} finally {
		store.close()
	}
}

function applySettingDotPath(patch: Record<string, unknown>, dotKey: string, rawVal: string): void {
	const parts = dotKey.split('.')
	const group = parts[0]
	const field = parts[1]
	if (!group || !field) throw new Error(`Unsupported setting key '${dotKey}'`)
	if (group === 'localEngines' && parts[2]) {
		const engines = (patch.localEngines as Record<string, Record<string, string>> | undefined) ?? {}
		const target = engines[field] ?? {}
		target[parts[2]] = rawVal
		engines[field] = target
		patch.localEngines = engines
		return
	}
	if (group === 'aiAutomation') {
		const ai = (patch.aiAutomation as Record<string, unknown> | undefined) ?? {}
		if (field === 'maxConcurrency') ai[field] = Number.parseInt(rawVal, 10)
		else if (field === 'autoAnalyzeRun' || field === 'autoAnalyzeGroup') {
			ai[field] = rawVal === 'true' || rawVal === '1'
		} else {
			throw new Error(`Unknown aiAutomation field '${field}'`)
		}
		patch.aiAutomation = ai
		return
	}
	if (
		group === 'azureMai' ||
		group === 'gemini' ||
		group === 'localWhisper' ||
		group === 'magpie'
	) {
		const sub = (patch[group] as Record<string, string> | undefined) ?? {}
		sub[field] = rawVal
		patch[group] = sub
		return
	}
	throw new Error(`Unknown settings group '${group}'`)
}

async function handleSyncRoso(ctx: {
	appDbPath: string
	env: Record<string, string | undefined>
	mockEnabled: boolean
	fetchImpl: typeof globalThis.fetch
	larkyConfigPath?: string
	rosoDbPath?: string
	write: (s: string) => void
}): Promise<void> {
	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	try {
		const synced = store.syncAzureMaiFromRoso(ctx.rosoDbPath)
		const current = store.get()
		const creds = resolveLarkyMaiCredentials(current, ctx.env, ctx.larkyConfigPath)
		if (!synced && (!isAllowedLarkyGatewayUrl(creds.baseUrl) || !creds.apiKey)) {
			throw new Error(
				'Could not find Larky MAI settings in ~/.roso/app.sqlite, env, or ~/.config/larky/keys/speedo.env',
			)
		}
		const gatewayOrigin = isAllowedLarkyGatewayUrl(creds.baseUrl)
			? new URL(creds.baseUrl).origin
			: '<unconfigured>'
		ctx.write(
			`Synced Larky MAI config into ${ctx.appDbPath} (0600): gateway=${gatewayOrigin}, model=${current.azureMai.fastModel}, deployment=${current.azureMai.streamingDeployment}, keySource=${creds.source}, key=${maskLarkyApiKey(creds.apiKey) || 'unset'}`,
		)
		const probeRes = await probeProviderConnection(
			'azure-mai-2.5',
			current,
			ctx.mockEnabled,
			ctx.fetchImpl,
			{ larkyConfigPath: ctx.larkyConfigPath },
		)
		ctx.write(`Larky gateway probe: ${probeRes.ok ? 'OK' : 'FAIL'} (${probeRes.detail})`)
	} finally {
		store.close()
	}
}

function handleStatus(
	args: string[],
	ctx: {
		dataDir: string
		suiteSources: SuiteSourceInput[]
		appDbPath: string
		evalDbPath: string
		env: Record<string, string | undefined>
		mockEnabled: boolean
		larkyConfigPath?: string
		write: (s: string) => void
	},
): void {
	parseArgs({
		args,
		options: { json: { type: 'boolean', default: false } },
		strict: true,
	})
	const multi = loadDatasetCatalogFromSources(ctx.suiteSources)
	const catalog = multi.catalog
	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const cfg = store.get()
		const redacted = store.getRedacted()
		const providers = listProviderDescriptors(cfg, ctx.mockEnabled, {
			larkyConfigPath: ctx.larkyConfigPath,
		})
		const runs = evalDb.listRuns()
		const groups = evalDb.listGroups()
		const aiEvals = evalDb.listAiEvaluations()
		ctx.write(
			JSON.stringify(
				{
					dataDir: ctx.dataDir,
					normalizerVersion: NORMALIZER_VERSION,
					schemaVersion: evalDb.getSchemaVersion(),
					datasets: catalog.datasets.map((d) => ({
						id: d.datasetId,
						samples: d.sampleCount,
					})),
					providersConfigured: providers.filter((p) => p.configured).length,
					providersTotal: providers.length,
					azureMaiConfigured: Boolean(
						isAllowedLarkyGatewayUrl(redacted.azureMai.baseUrl) && redacted.azureMai.hasApiKey,
					),
					larkyKeySource: redacted.azureMai.keySource,
					azureFastModel: cfg.azureMai.fastModel,
					azureMai2Model: cfg.azureMai.mai2Model,
					geminiKeySource: redacted.gemini.keySource,
					totalRuns: runs.length,
					totalGroups: groups.length,
					totalAiEvaluations: aiEvals.length,
					excludedRuns: evalDb.listExcludedRunIds().length,
				},
				null,
				2,
			),
		)
	} finally {
		store.close()
		evalDb.close()
	}
}

async function handleRun(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		runsRoot: string
		appDbPath: string
		evalDbPath: string
		env: Record<string, string | undefined>
		mockEnabled: boolean
		larkyConfigPath?: string
		rosoDbPath?: string
		write: (s: string) => void
	},
): Promise<void> {
	const { values } = parseArgs({
		args,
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
			concurrency: { type: 'string' },
			'chunk-ms': { type: 'string', default: '100' },
			'vad-mode': { type: 'string' },
			'transcribe-style': { type: 'string' },
			'force-sample-locale': { type: 'boolean', default: false },
			hotwords: { type: 'string' },
			'hotwords-file': { type: 'string' },
			'use-suite-glossary': { type: 'boolean', default: false },
			resume: { type: 'string' },
			'no-warmup': { type: 'boolean', default: false },
			'dry-run': { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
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
		const bundle = loadDatasetBundle(ctx.suiteSources, selector.datasetId)
		const selected = selectDatasetSamples(bundle, selector)
		ctx.write(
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

	const store = new AppSettingsStore(ctx.appDbPath, ctx.env, undefined, ctx.larkyConfigPath)
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const resumeRunId = values.resume?.trim() || undefined
		const resumeRecord = resumeRunId ? evalDb.getRun(resumeRunId) : null
		if (resumeRunId && !resumeRecord) {
			throw new Error(`Run '${resumeRunId}' not found in eval.sqlite`)
		}

		const effectiveProviderId = resumeRecord
			? resumeRecord.providerId
			: (values.provider ?? 'azure-mai-2.5')
		const effectiveMode: EvalMode = resumeRecord
			? resumeRecord.mode
			: ((values.mode ?? 'batch') as EvalMode)
		const effectiveSelector: DatasetRunSelector = resumeRecord ? resumeRecord.selector : selector

		let settings = store.get()
		const maiCreds = resolveLarkyMaiCredentials(settings, ctx.env, ctx.larkyConfigPath)
		if (
			(effectiveProviderId === 'azure-mai-2.5' ||
				effectiveProviderId === 'azure-mai-2' ||
				effectiveProviderId === 'azure-mai-2-stream') &&
			(!maiCreds.baseUrl || !maiCreds.apiKey)
		) {
			if (store.syncAzureMaiFromRoso(ctx.rosoDbPath)) {
				settings = store.get()
				if (!values.json) {
					ctx.write('Auto-imported Larky MAI gateway configuration from ~/.roso/app.sqlite')
				}
			}
		}

		const adapter = resolveProviderAdapter(effectiveProviderId, settings, {
			mockEnabled: ctx.mockEnabled,
			larkyConfigPath: ctx.larkyConfigPath,
		})
		const defaultConc = effectiveMode === 'batch' ? 3 : 1
		const concurrency = values.concurrency
			? Number.parseInt(values.concurrency, 10)
			: (resumeRecord?.invokeConfig.concurrency ?? defaultConc)
		const chunkMs =
			resumeRecord?.invokeConfig.chunkMs ?? Number.parseInt(values['chunk-ms'] ?? '100', 10)
		const customHotwords = values.hotwords ? splitCsv(values.hotwords) : []
		if (values['hotwords-file']) {
			const parsedHw = parseHotwordsInputFile(readFileSync(values['hotwords-file'], 'utf8'))
			customHotwords.push(...parsedHw.terms)
		}
		if (values['use-suite-glossary']) {
			const targetDir = loadDatasetCatalogFromSources(ctx.suiteSources).datasetDirs.get(
				effectiveSelector.datasetId,
			)
			if (targetDir) syncSuiteGlossaryFromDisk(effectiveSelector.datasetId, targetDir, evalDb)
		}
		const glossaryTerms = values['use-suite-glossary']
			? (evalDb.getDatasetGlossary(effectiveSelector.datasetId)?.terms ?? [])
			: []
		const mergedSeen = new Set<string>()
		const mergedHotwords: string[] = []
		for (const term of [...glossaryTerms, ...customHotwords]) {
			const key = term.toLowerCase()
			if (!mergedSeen.has(key)) {
				mergedSeen.add(key)
				mergedHotwords.push(term)
			}
		}
		if (values['hotwords-file'] && mergedHotwords.length > 0) {
			if (!adapter.capabilities.supportsContextualBiasing) {
				throw new Error(
					`Provider '${effectiveProviderId}' (${effectiveMode}) does not support contextual hotword biasing.`,
				)
			}
			const cap = adapter.capabilities.hotwordMaxTerms
			if (typeof cap === 'number' && cap > 0 && mergedHotwords.length > cap) {
				throw new Error(
					`Hotwords count (${mergedHotwords.length}) exceeds provider '${effectiveProviderId}' capacity (${cap}).`,
				)
			}
		}
		const hotwords = resumeRecord
			? resumeRecord.invokeConfig.hotwords
			: mergedHotwords.length > 0
				? mergedHotwords
				: undefined
		const hotwordSource: HotwordSource | undefined = resumeRecord
			? resumeRecord.invokeConfig.hotwordSource
			: glossaryTerms.length > 0 && customHotwords.length > 0
				? 'suite_glossary+custom'
				: glossaryTerms.length > 0
					? 'suite_glossary'
					: customHotwords.length > 0
						? 'custom'
						: undefined
		const vadMode = resumeRecord
			? resumeRecord.invokeConfig.vadMode
			: effectiveMode === 'streaming' &&
				  (values['vad-mode'] === 'server_vad' || values['vad-mode'] === 'client_rms')
				? (values['vad-mode'] as StreamingVadMode)
				: undefined
		const rawTranscribeStyle = values['transcribe-style']?.trim().toLowerCase()
		if (rawTranscribeStyle && rawTranscribeStyle !== 'verbatim' && rawTranscribeStyle !== 'clean') {
			throw new Error(
				`Invalid --transcribe-style '${values['transcribe-style']}'. Expected 'verbatim' or 'clean'.`,
			)
		}
		const transcribeStyle: TranscribeStyle | undefined = resumeRecord
			? resumeRecord.invokeConfig.transcribeStyle
			: rawTranscribeStyle
				? (rawTranscribeStyle as TranscribeStyle)
				: undefined

		if (!values.json) {
			ctx.write(
				`${resumeRecord ? `Resuming ${effectiveMode.toUpperCase()} EvalRun ${resumeRecord.runId}` : `Starting ${effectiveMode.toUpperCase()} EvalRun`} | provider=${adapter.providerId} (${adapter.modelVersion}) | dataset=${effectiveSelector.datasetId} | concurrency=${concurrency}${transcribeStyle ? ` | style=${transcribeStyle}` : ''}${hotwords ? ` | vocab=${hotwords.length}(${hotwordSource})` : ''}`,
			)
		}

		const result = await executeEvaluationRun({
			datasetsRoot: ctx.suiteSources,
			runsRoot: ctx.runsRoot,
			evalDb,
			adapter,
			mode: effectiveMode,
			selector: effectiveSelector,
			resumeRunId,
			invokeConfig: {
				...(resumeRecord ? resumeRecord.invokeConfig : {}),
				concurrency,
				chunkMs,
				...(vadMode ? { vadMode } : {}),
				...(transcribeStyle ? { transcribeStyle } : {}),
				...(values['force-sample-locale'] || resumeRecord?.invokeConfig.forceSampleLocale
					? { forceSampleLocale: true }
					: {}),
				...(hotwords ? { hotwords } : {}),
				...(hotwordSource ? { hotwordSource } : {}),
			},
			skipWarmup: Boolean(values['no-warmup']),
			onProgress(ev) {
				if (values.json) return
				const tag = (ev.resumed ? 'REUSED' : ev.callStatus.toUpperCase()).padEnd(7)
				const durSec = (ev.sample.audio.durationMs / 1000).toFixed(1)
				const preview = ev.errorMessage
					? `ERR: ${ev.errorMessage.slice(0, 80)}`
					: ev.previewText.replace(/\s+/g, ' ').slice(0, 72)
				ctx.write(
					`  [${String(ev.index).padStart(3)}/${ev.total}] ${tag} ${ev.sample.sampleId.padEnd(28)} (${durSec}s audio -> ${Math.round(ev.elapsedMs)}ms) | ${preview}`,
				)
			},
		})

		if (values.json) {
			ctx.write(
				JSON.stringify(
					{
						run: result.run,
						overall: result.scored.sliceAggregates.find((s) => s.sliceKey === 'ALL') ?? null,
						slices: result.scored.sliceAggregates,
						...(result.resumeStats ? { resumeStats: result.resumeStats } : {}),
					},
					null,
					2,
				),
			)
			return
		}
		ctx.write(
			`\nRun Completed: ${result.run.runId} (status=${result.run.status})${result.resumeStats ? ` | resumed: reused=${result.resumeStats.reused}, executed=${result.resumeStats.executed}` : ''}`,
		)
		ctx.write(`Traces Saved : ${result.run.traceDir}`)
		printAggregateTable(result.scored.sliceAggregates, ctx.write)
	} finally {
		store.close()
		evalDb.close()
	}
}

function handleRuns(args: string[], ctx: { evalDbPath: string; write: (s: string) => void }): void {
	const { values } = parseArgs({
		args,
		options: {
			dataset: { type: 'string' },
			provider: { type: 'string' },
			mode: { type: 'string' },
			status: { type: 'string' },
			'include-excluded': { type: 'boolean', default: false },
			limit: { type: 'string' },
			json: { type: 'boolean', default: false },
		},
		strict: true,
	})
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const excluded = new Set(evalDb.listExcludedRunIds())
		const allSlices = evalDb.listSliceAggregatesForAllRuns()
		let runs = evalDb.listRuns()
		if (values.dataset) runs = runs.filter((r) => r.datasetId === values.dataset)
		if (values.provider) runs = runs.filter((r) => r.providerId === values.provider)
		if (values.mode) runs = runs.filter((r) => r.mode === values.mode)
		if (values.status) runs = runs.filter((r) => r.status === values.status)
		if (!values['include-excluded']) runs = runs.filter((r) => !excluded.has(r.runId))
		if (values.limit) {
			const lim = Number.parseInt(values.limit, 10)
			if (lim > 0) runs = runs.slice(0, lim)
		}

		const items = runs.map((r) => {
			const overall = (allSlices[r.runId] ?? []).find((a) => a.sliceKey === 'ALL') ?? null
			return { run: r, excluded: excluded.has(r.runId), overall }
		})

		if (values.json) {
			ctx.write(JSON.stringify({ count: items.length, runs: items }, null, 2))
			return
		}
		if (items.length === 0) {
			ctx.write('No evaluation runs recorded yet.')
			return
		}
		for (const { run: r, overall: a, excluded: isExcl } of items) {
			const exTag = isExcl ? ' [EXCLUDED]' : ''
			ctx.write(
				`${r.runId} | ${r.providerId} | ${r.datasetId} (${r.selectedSampleCount} samples, ${r.mode}) | status=${r.status}${exTag} | normMER=${fmtPct(a?.normMer ?? null)} | fmtMER=${fmtPct(a?.fmtMer ?? null)} | RTFx=${fmtNum(a?.rtfxThroughput ?? null)}x`,
			)
		}
	} finally {
		evalDb.close()
	}
}

function handleShow(args: string[], ctx: { evalDbPath: string; write: (s: string) => void }): void {
	const { values, positionals } = parseArgs({
		args,
		options: {
			slice: { type: 'string' },
			worst: { type: 'string' },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const runId = positionals[0]
	if (!runId) throw new Error('Usage: speedo show <runId> [--worst <n>] [--json]')
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const run = evalDb.getRun(runId)
		if (!run) throw new Error(`Run '${runId}' not found`)
		let aggregates = evalDb.getSliceAggregates(runId)
		if (values.slice) {
			aggregates = aggregates.filter(
				(a) => a.sliceKey === values.slice || a.sliceKey === `slice:${values.slice}`,
			)
		}
		let scores = evalDb.getSampleScores(runId)
		if (values.worst) {
			const n = Number.parseInt(values.worst, 10)
			if (n > 0) scores = scores.slice(0, n)
		}
		if (values.json) {
			ctx.write(JSON.stringify({ run, slices: aggregates, samples: scores }, null, 2))
			return
		}
		ctx.write(
			`Run ${run.runId} | provider=${run.providerId} | dataset=${run.datasetId} | samples=${run.selectedSampleCount} | status=${run.status} | normalizer=${run.normalizerVersion}`,
		)
		printAggregateTable(aggregates, ctx.write)
		ctx.write('\nPer-Sample Details (ordered by Normalized Error Rate DESC):')
		for (const sc of scores) {
			const errTag =
				sc.normErrorRate !== null
					? `normMER=${fmtPct(sc.normErrorRate)} (S=${sc.normS}/D=${sc.normD}/I=${sc.normI}/N=${sc.normN})`
					: sc.falseEmission > 0
						? 'FALSE_EMISSION=1'
						: 'NON_SPEECH_CLEAN'
			ctx.write(
				`- ${sc.sampleId.padEnd(28)} [${sc.callStatus}] ${errTag} | ent=${sc.entityHits}/${sc.entityTotal} | ${(sc.hypRaw ?? '').slice(0, 80)}`,
			)
		}
	} finally {
		evalDb.close()
	}
}

function handleRescore(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		runsRoot: string
		appDbPath: string
		evalDbPath: string
		env: Record<string, string | undefined>
		write: (s: string) => void
	},
): void {
	const { values } = parseArgs({
		args,
		options: {
			'run-id': { type: 'string' },
			all: { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		strict: true,
	})
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	const settingsStore = new AppSettingsStore(ctx.appDbPath, ctx.env)
	const audioArbModel = settingsStore.get().magpie.decisionModel
	try {
		const targets = values.all
			? evalDb.listRuns().map((r) => r.runId)
			: values['run-id']
				? [values['run-id']]
				: []
		if (targets.length === 0) throw new Error('Specify --run-id <id> or --all')
		const t0 = performance.now()
		const results: Array<{
			runId: string
			normalizerVersion: string
			sampleCount: number
			normMer: number | null
			fmtMer: number | null
		}> = []
		for (const rid of targets) {
			const out = rescoreExistingRun({
				datasetsRoot: ctx.suiteSources,
				runsRoot: ctx.runsRoot,
				evalDb,
				runId: rid,
				audioArbModel,
			})
			const allAgg = out.sliceAggregates.find((a) => a.sliceKey === 'ALL')
			results.push({
				runId: rid,
				normalizerVersion: out.normalizerVersion,
				sampleCount: allAgg?.sampleCount ?? 0,
				normMer: allAgg?.normMer ?? null,
				fmtMer: allAgg?.fmtMer ?? null,
			})
			if (!values.json) {
				ctx.write(
					`Rescored ${rid} (${out.normalizerVersion}): samples=${allAgg?.sampleCount ?? 0}, normMER=${fmtPct(allAgg?.normMer ?? null)}, fmtMER=${fmtPct(allAgg?.fmtMer ?? null)}`,
				)
			}
		}
		const elapsedMs = Number((performance.now() - t0).toFixed(1))
		if (values.json) {
			ctx.write(JSON.stringify({ elapsedMs, rescored: results }, null, 2))
		} else {
			ctx.write(`Zero-Cost Rescore finished in ${elapsedMs}ms.`)
		}
	} finally {
		evalDb.close()
		settingsStore.close()
	}
}

function handleImportTraces(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		runsRoot: string
		evalDbPath: string
		write: (s: string) => void
	},
): void {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: {
			'dry-run': { type: 'boolean', default: false },
			'derive-composed': { type: 'boolean', default: false },
			'skip-existing': { type: 'boolean', default: false },
			'group-id': { type: 'string' },
			json: { type: 'boolean', default: false },
		},
		strict: true,
	})
	const bundlePath = positionals[0]?.trim()
	if (!bundlePath) {
		throw new Error(
			'Usage: speedo import-traces <bundle.tar.gz|.tar.zst|dir> [--derive-composed] [--skip-existing] [--dry-run] [--json]',
		)
	}
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const result = importBatchTracesBundle({
			bundlePath,
			datasetsRoot: ctx.suiteSources,
			runsRoot: ctx.runsRoot,
			evalDb,
			dryRun: values['dry-run'],
			deriveComposed: values['derive-composed'],
			skipExisting: values['skip-existing'],
			groupId: values['group-id'] ?? null,
		})
		if (values.json) {
			const clean = {
				providerId: result.providerId,
				displayName: result.displayName,
				dryRun: result.dryRun,
				importedRuns: result.importedRuns.map(({ scored: _s, ...rest }) => rest),
			}
			ctx.write(JSON.stringify(clean, null, 2))
			return
		}
		ctx.write(
			`${result.dryRun ? '[DRY-RUN] Validated' : 'Imported'} ${result.importedRuns.length} run(s) for ${result.providerId} (${result.displayName}):`,
		)
		for (const item of result.importedRuns) {
			const tags = [item.derived ? 'DERIVED' : null, item.skipped ? 'SKIPPED' : null].filter(
				Boolean,
			)
			const tagStr = tags.length > 0 ? ` [${tags.join(',')}]` : ''
			ctx.write(
				`- ${item.runId} | ${item.datasetId} (${item.sampleCount} samples)${tagStr} | normMER=${fmtPct(item.normMer)} | fmtMER=${fmtPct(item.fmtMer)} | RTFx=${fmtNum(item.rtfxThroughput)}x (engine ${fmtNum(item.rtfxEngine)}x)`,
			)
		}
	} finally {
		evalDb.close()
	}
}

async function handleAlign(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		runsRoot: string
		evalDbPath: string
		env: Record<string, string | undefined>
		mockEnabled: boolean
		fetchImpl: typeof globalThis.fetch
		write: (s: string) => void
	},
): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: {
			dataset: { type: 'string' },
			all: { type: 'boolean', default: false },
			model: { type: 'string', default: DEFAULT_ALIGNER_MODEL },
			'base-url': { type: 'string' },
			limit: { type: 'string' },
			force: { type: 'boolean', default: false },
			'force-mfa': { type: 'boolean', default: false },
			'include-unsupported-lang': { type: 'boolean', default: false },
			'dry-run': { type: 'boolean', default: false },
			rescore: { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		strict: true,
	})

	const rawTarget = values.dataset ?? positionals[0]
	const catalog = loadDatasetCatalogFromSources(ctx.suiteSources).catalog
	const targetDatasetIds =
		values.all || rawTarget === 'all'
			? catalog.datasets.map((d) => d.datasetId)
			: rawTarget
				? [rawTarget]
				: []

	if (targetDatasetIds.length === 0) {
		throw new Error('Specify --dataset <datasetId> or --all')
	}

	const limit = values.limit ? Number.parseInt(values.limit, 10) : undefined
	if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) {
		throw new Error(`Invalid --limit '${values.limit}'`)
	}

	const baseUrl = values['base-url']?.trim() || ctx.env.KIWY_BASE_URL?.trim() || undefined
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	const t0 = performance.now()
	const summaries: DatasetAlignmentSummary[] = []
	const rescoredRunIds: string[] = []

	try {
		for (const datasetId of targetDatasetIds) {
			const summary = await alignDatasetSamples({
				datasetsRoot: ctx.suiteSources,
				datasetId,
				evalDb: values['dry-run'] ? undefined : evalDb,
				baseUrl,
				model: values.model,
				force: values.force,
				forceMfa: values['force-mfa'],
				includeUnsupportedLang: values['include-unsupported-lang'],
				limit,
				dryRun: values['dry-run'],
				mockEnabled: ctx.mockEnabled,
				fetchImpl: ctx.fetchImpl,
				onProgress: values.json
					? undefined
					: (ev) => {
							if (ev.completed === ev.eligible || ev.completed % 50 === 0) {
								ctx.write(
									`  [${ev.datasetId}] ${ev.completed}/${ev.eligible} (${ev.sampleId}, health=${(ev.healthScore * 100).toFixed(1)}%, decode=${ev.decodeMs.toFixed(0)}ms${ev.chunked ? ', chunked' : ''})`,
								)
							}
						},
			})
			summaries.push(summary)
			if (!values.json) {
				const rtfx =
					summary.totalDecodeMs > 0
						? `${(summary.totalAudioMs / summary.totalDecodeMs).toFixed(1)}x`
						: 'N/A'
				ctx.write(
					`${summary.dryRun ? '[DRY-RUN] ' : ''}${summary.datasetId}: aligned=${summary.aligned} (chunked=${summary.chunkedAligned}), mfaGold=${summary.preservedMfaGold}, already=${summary.skippedAlreadyAligned}, unsupportedLang=${summary.skippedUnsupportedLang}, nonSpeech=${summary.skippedNonSpeech}, failed=${summary.failed}, lowHealth=${summary.lowHealthSamples.length}, rtfx=${rtfx}`,
				)
			}
		}

		if (values.rescore && !values['dry-run']) {
			const alignedDatasets = new Set(
				summaries.filter((s) => s.aligned > 0).map((s) => s.datasetId),
			)
			const runs = evalDb.listRuns().filter((r) => alignedDatasets.has(r.datasetId))
			for (const run of runs) {
				rescoreExistingRun({
					datasetsRoot: ctx.suiteSources,
					runsRoot: ctx.runsRoot,
					evalDb,
					runId: run.runId,
				})
				rescoredRunIds.push(run.runId)
			}
			if (!values.json && rescoredRunIds.length > 0) {
				ctx.write(`Rescored ${rescoredRunIds.length} run(s) against aligned manifests.`)
			}
		}

		const elapsedMs = Number((performance.now() - t0).toFixed(1))
		if (values.json) {
			ctx.write(
				JSON.stringify(
					{
						elapsedMs,
						dryRun: values['dry-run'],
						datasets: summaries,
						rescoredRunIds,
					},
					null,
					2,
				),
			)
		} else {
			const totalAligned = summaries.reduce((acc, s) => acc + s.aligned, 0)
			const totalFailed = summaries.reduce((acc, s) => acc + s.failed, 0)
			const totalAnomalies = summaries.reduce((acc, s) => acc + s.lowHealthSamples.length, 0)
			ctx.write(
				`Alignment ${values['dry-run'] ? 'dry-run' : 'completed'} in ${(elapsedMs / 1000).toFixed(1)}s: aligned=${totalAligned}, failed=${totalFailed}, lowHealth(<0.75)=${totalAnomalies}.`,
			)
		}
	} finally {
		evalDb.close()
	}
}

async function handleJudgeSemantic(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		appDbPath: string
		evalDbPath: string
		env: Record<string, string | undefined>
		mockEnabled: boolean
		fetchImpl: typeof globalThis.fetch
		write: (s: string) => void
	},
): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		options: {
			'run-id': { type: 'string' },
			dataset: { type: 'string' },
			all: { type: 'boolean', default: false },
			force: { type: 'boolean', default: false },
			stats: { type: 'boolean', default: false },
			'batch-size': { type: 'string', default: '12' },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})

	const evalDb = new EvalDatabase(ctx.evalDbPath)
	const settingsStore = new AppSettingsStore(ctx.appDbPath, ctx.env)
	try {
		if (values.stats) {
			const stats = evalDb.getSemanticCacheStats()
			const payload = {
				...stats,
				promptVersion: SEMANTIC_JUDGE_PROMPT_VERSION,
				normalizerVersion: NORMALIZER_VERSION,
			}
			if (values.json) {
				ctx.write(JSON.stringify(payload, null, 2))
			} else {
				ctx.write(
					`Semantic Cache (${SEMANTIC_JUDGE_PROMPT_VERSION}): ${stats.totalCached} cached (eq=${stats.bySeverity.equivalent}, minor=${stats.bySeverity.minor}, mod=${stats.bySeverity.moderate}, crit=${stats.bySeverity.critical}, dirtyGT=${stats.dirtyGtCount})`,
				)
			}
			return
		}

		const runIdArg = values['run-id'] ?? positionals[0]
		const targetRuns = values.all
			? evalDb.listRuns().filter((r) => r.status === 'completed')
			: values.dataset
				? evalDb
						.listRuns()
						.filter((r) => r.status === 'completed' && r.datasetId === values.dataset)
				: runIdArg
					? [evalDb.getRun(runIdArg)].filter((r): r is NonNullable<typeof r> => r !== null)
					: []

		if (targetRuns.length === 0) {
			throw new Error(
				'Specify --run-id <id>, --dataset <id>, --all, or --stats (matching completed runs not found).',
			)
		}

		const settings = settingsStore.get()
		const batchSize = Math.max(1, Math.min(25, Number(values['batch-size']) || 12))
		const results = []
		const bundleCache = new Map<string, ReturnType<typeof loadDatasetBundle>>()
		for (const run of targetRuns) {
			let bundle = bundleCache.get(run.datasetId)
			if (!bundle) {
				bundle = loadDatasetBundle(ctx.suiteSources, run.datasetId)
				bundleCache.set(run.datasetId, bundle)
			}
			const { samples } = selectDatasetSamples(bundle, run.selector)
			const res = await judgeRunSemantics({
				evalDb,
				runId: run.runId,
				samples,
				baseUrl: settings.magpie.baseUrl,
				model: settings.magpie.model || 'group/workflow',
				apiKey: settings.magpie.apiKey,
				audioArbModel: settings.magpie.decisionModel,
				mockMode: ctx.mockEnabled,
				force: values.force,
				batchSize,
				fetchImpl: ctx.fetchImpl,
			})
			results.push({
				runId: res.runId,
				providerId: run.providerId,
				datasetId: run.datasetId,
				mode: run.mode,
				zeroCostPassed: res.zeroCostPassed,
				cacheHits: res.cacheHits,
				newlyJudged: res.newlyJudged,
				batchCalls: res.batchCalls,
				semMer: res.semMer,
				unifiedMer: res.unifiedMer,
				criticalErrorRate: res.criticalErrorRate,
				semanticWaivedRate: res.semanticWaivedRate,
				suspectedDirtyGtCount: res.suspectedDirtyGtCount,
				elapsedMs: res.elapsedMs,
			})
			if (!values.json) {
				ctx.write(
					`[sem-judge] ${run.runId} (${run.providerId} @ ${run.datasetId}) -> SemMER=${fmtPct(res.semMer)} UniMER=${fmtPct(res.unifiedMer)} CER=${fmtPct(res.criticalErrorRate)} (zero=${res.zeroCostPassed}, cache=${res.cacheHits}, new=${res.newlyJudged}, calls=${res.batchCalls}, ${res.elapsedMs}ms)`,
				)
			}
		}

		if (values.json) {
			ctx.write(
				JSON.stringify(
					{
						promptVersion: SEMANTIC_JUDGE_PROMPT_VERSION,
						normalizerVersion: NORMALIZER_VERSION,
						judgedRuns: results,
					},
					null,
					2,
				),
			)
		}
	} finally {
		evalDb.close()
		settingsStore.close()
	}
}

async function handleArbitrate(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		appDbPath: string
		evalDbPath: string
		env: Record<string, string | undefined>
		mockEnabled: boolean
		fetchImpl: typeof globalThis.fetch
		write: (s: string) => void
	},
): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		options: {
			'run-id': { type: 'string' },
			'sample-id': { type: 'string' },
			scope: { type: 'string', default: 'disputed' },
			concurrency: { type: 'string', default: '2' },
			force: { type: 'boolean', default: false },
			stats: { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})

	const evalDb = new EvalDatabase(ctx.evalDbPath)
	const settingsStore = new AppSettingsStore(ctx.appDbPath, ctx.env)
	try {
		const settings = settingsStore.get()
		if (values.stats) {
			const stats = evalDb.getAudioArbitrationStats()
			const payload = {
				...stats,
				promptVersion: AUDIO_ARBITRATION_PROMPT_VERSION,
				model: settings.magpie.decisionModel,
			}
			if (values.json) {
				ctx.write(JSON.stringify(payload, null, 2))
			} else {
				ctx.write(
					`Audio Arbitration Cache (${AUDIO_ARBITRATION_PROMPT_VERSION}, ${settings.magpie.decisionModel}): ${stats.totalCached} cached (dirtyGt=${stats.confirmedDirtyGtCount}, avgFaith=${stats.avgFaithfulness ?? 'N/A'})`,
				)
			}
			return
		}

		const runId = values['run-id'] ?? positionals[0]
		if (!runId) {
			throw new Error(
				'Usage: speedo arbitrate --run-id <id> [--sample-id <id>] [--scope disputed|dirty_gt|critical|non_speech|all] [--force] [--stats] [--json]',
			)
		}
		const run = evalDb.getRun(runId)
		if (!run) throw new Error(`Run '${runId}' not found`)

		const validScopes = new Set<AudioArbitrationScope>([
			'disputed',
			'dirty_gt',
			'critical',
			'non_speech',
			'all',
		])
		const scope = (values.scope ?? 'disputed').trim() as AudioArbitrationScope
		if (!validScopes.has(scope)) {
			throw new Error(
				`Invalid scope '${values.scope}'. Use disputed|dirty_gt|critical|non_speech|all`,
			)
		}

		const bundle = loadDatasetBundle(ctx.suiteSources, run.datasetId)
		const { samples } = selectDatasetSamples(bundle, run.selector)
		const sampleIds = values['sample-id'] ? splitCsv(values['sample-id']) : undefined
		const res = await arbitrateRunAudio({
			evalDb,
			runId,
			datasetDir: bundle.datasetDir,
			samples,
			baseUrl: settings.magpie.baseUrl,
			model: settings.magpie.decisionModel,
			apiKey: settings.magpie.apiKey,
			scope,
			sampleIds,
			force: values.force,
			concurrency: Number.parseInt(values.concurrency ?? '2', 10) || 2,
			mockMode: ctx.mockEnabled,
			fetchImpl: ctx.fetchImpl,
		})

		if (values.json) {
			ctx.write(JSON.stringify(res, null, 2))
		} else {
			ctx.write(
				`[audio-arb] ${res.runId} (${run.providerId} @ ${res.datasetId}) -> candidates=${res.candidateCount}, cache=${res.cacheHits}, new=${res.newlyArbitrated}, waived=${res.overriddenCount}, dirtyGT=${res.confirmedDirtyGtCount} -> SemMER=${fmtPct(res.semMer)} UniMER=${fmtPct(res.unifiedMer)} (${res.elapsedMs}ms)`,
			)
			for (const item of res.results) {
				ctx.write(
					`  - ${item.sampleId}: ${item.outcome}${item.overrodeSemantic ? ' [WAIVED]' : ''} | faith=${item.hypFaithfulness.toFixed(2)}/4 dirtyGt=${(item.dirtyGtProb * 100).toFixed(0)}% halluc=${(item.nonSpeechHallucinationProb * 100).toFixed(0)}% sev=${item.audioSeverity}(${(item.audioSeverityProb * 100).toFixed(0)}%)`,
				)
			}
		}
	} finally {
		evalDb.close()
		settingsStore.close()
	}
}

function handleExclude(
	args: string[],
	ctx: { evalDbPath: string; write: (s: string) => void },
): void {
	const { values, positionals } = parseArgs({
		args,
		options: {
			undo: { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const runId = positionals[0]
	if (!runId) throw new Error('Usage: speedo exclude <runId> [--undo] [--json]')
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const excludedIds = evalDb.setRunExcluded(runId, !values.undo)
		if (values.json) {
			ctx.write(
				JSON.stringify({ runId, excluded: !values.undo, excludedRunIds: excludedIds }, null, 2),
			)
		} else {
			ctx.write(
				`${values.undo ? 'Re-included' : 'Excluded'} ${runId} (total excluded=${excludedIds.length})`,
			)
		}
	} finally {
		evalDb.close()
	}
}

function handleCompare(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		evalDbPath: string
		write: (s: string) => void
	},
): void {
	const { values, positionals } = parseArgs({
		args,
		options: {
			dataset: { type: 'string' },
			mode: { type: 'string', default: 'batch' },
			'include-excluded': { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		// Mode 1: Paired 2-run statistical comparison
		if (positionals.length === 2) {
			const [baseId, candId] = positionals as [string, string]
			const baselineRun = evalDb.getRun(baseId)
			const candidateRun = evalDb.getRun(candId)
			if (!baselineRun) throw new Error(`Baseline run '${baseId}' not found`)
			if (!candidateRun) throw new Error(`Candidate run '${candId}' not found`)
			const bundle = loadDatasetBundle(ctx.suiteSources, baselineRun.datasetId)
			const res = buildCompareRunsResponse({
				baseline: baselineRun,
				candidate: candidateRun,
				baselineScores: evalDb.getSampleScores(baseId),
				candidateScores: evalDb.getSampleScores(candId),
				samples: bundle.samples,
				metric: 'norm',
			})
			if (values.json) {
				ctx.write(JSON.stringify(res, null, 2))
				return
			}
			ctx.write(
				`Compare ${baselineRun.providerId} (${baseId}) vs ${candidateRun.providerId} (${candId}) | comparable=${res.guard.comparable} | wins=${res.summary.wins} ties=${res.summary.ties} losses=${res.summary.losses}`,
			)
			if (res.overall) {
				ctx.write(
					`Norm MER Δ = ${(res.overall.deltaMer * 100).toFixed(2)}% | 95% CI [${(res.overall.ci95Low * 100).toFixed(2)}%, ${(res.overall.ci95High * 100).toFixed(2)}%] | p=${res.overall.pValueOneSided.toFixed(4)} | n=${res.overall.sampleCount} | ${res.overall.verdict}`,
				)
			}
			for (const sl of res.bySlice.slice(0, 12)) {
				ctx.write(
					`  - ${sl.sliceKey.padEnd(28)} Δ=${(sl.deltaMer * 100).toFixed(2)}% (p=${sl.pValueOneSided.toFixed(4)}, n=${sl.sampleCount}, ${sl.verdict})`,
				)
			}
			return
		}

		// Mode 2: Multi-model Suite matrix comparison
		if (!values.dataset) {
			throw new Error(
				'Usage: speedo compare --dataset <id> [--mode batch|streaming] OR speedo compare <runA> <runB>',
			)
		}
		const excluded = new Set(evalDb.listExcludedRunIds())
		const allSlices = evalDb.listSliceAggregatesForAllRuns()
		const suiteRuns = evalDb
			.listRuns()
			.filter(
				(r) =>
					r.datasetId === values.dataset &&
					r.mode === values.mode &&
					r.status === 'completed' &&
					(values['include-excluded'] || !excluded.has(r.runId)),
			)
		// Keep best/largest-sample run per provider
		const bestByProvider = new Map<string, (typeof suiteRuns)[number]>()
		for (const r of suiteRuns) {
			const prev = bestByProvider.get(r.providerId)
			if (!prev || r.selectedSampleCount > prev.selectedSampleCount) {
				bestByProvider.set(r.providerId, r)
			}
		}

		const rows = [...bestByProvider.values()].map((r) => {
			const slices = allSlices[r.runId] ?? []
			const overall = slices.find((s) => s.sliceKey === 'ALL') ?? null
			const perSlice: Record<string, number | null> = {}
			for (const sl of slices) {
				if (sl.sliceKey.startsWith('slice:')) {
					perSlice[sl.sliceKey.slice('slice:'.length)] = sl.normMer
				}
			}
			return {
				providerId: r.providerId,
				runId: r.runId,
				sampleCount: r.selectedSampleCount,
				normMer: overall?.normMer ?? null,
				fmtMer: overall?.fmtMer ?? null,
				entityFnr: overall?.entityFnr ?? null,
				falseEmissionRate: overall?.falseEmissionRate ?? null,
				rtfxThroughput: overall?.rtfxThroughput ?? null,
				ttftP50Ms: overall?.ttftP50Ms ?? null,
				stableLatencyP90Ms: overall?.stableLatencyP90Ms ?? null,
				endpointP95Ms: overall?.endpointP95Ms ?? null,
				neNormalizedMean: overall?.neNormalizedMean ?? null,
				extMetrics: overall?.extMetrics ?? null,
				perSliceNormMer: perSlice,
			}
		})
		rows.sort((a, b) => (a.normMer ?? 99) - (b.normMer ?? 99))

		if (values.json) {
			ctx.write(
				JSON.stringify({ datasetId: values.dataset, mode: values.mode, models: rows }, null, 2),
			)
			return
		}
		ctx.write(`Suite Comparison: ${values.dataset} (${values.mode}, ${rows.length} models)\n`)
		ctx.write(
			'Provider                 | Cases | Norm MER | Fmt MER  | Ent FNR  | FalseEm | RTFx / Lat',
		)
		ctx.write('-'.repeat(92))
		for (const m of rows) {
			const perf =
				values.mode === 'streaming'
					? `TTFT ${m.ttftP50Ms !== null ? `${Math.round(m.ttftP50Ms)}ms` : 'N/A'}`
					: `${fmtNum(m.rtfxThroughput)}x`
			ctx.write(
				`${m.providerId.padEnd(24)} | ${String(m.sampleCount).padStart(5)} | ${fmtPct(m.normMer).padStart(8)} | ${fmtPct(m.fmtMer).padStart(8)} | ${fmtPct(m.entityFnr).padStart(8)} | ${fmtPct(m.falseEmissionRate).padStart(7)} | ${perf}`,
			)
		}
	} finally {
		evalDb.close()
	}
}

function handleBadCases(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		evalDbPath: string
		write: (s: string) => void
	},
): void {
	const { values, positionals } = parseArgs({
		args,
		options: {
			limit: { type: 'string', default: '15' },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const runId = positionals[0]
	if (!runId) throw new Error('Usage: speedo bad-cases <runId> [--limit <n>] [--json]')
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const run = evalDb.getRun(runId)
		if (!run) throw new Error(`Run '${runId}' not found`)
		const bundle = loadDatasetBundle(ctx.suiteSources, run.datasetId)
		const report = analyzeBadCases(runId, bundle.samples, evalDb.getSampleScores(runId))
		const limit = Math.max(1, Number.parseInt(values.limit ?? '15', 10) || 15)
		if (values.json) {
			ctx.write(JSON.stringify(report, null, 2))
			return
		}
		ctx.write(`Bad Cases for ${runId} (${run.providerId} on ${run.datasetId}):`)
		ctx.write(
			`  Redlines=${report.redlineBreaches.length} | FormatDiv=${report.formatDivergences.length} | EntityMiss=${report.entityMisses.length} | Confusions=${report.topConfusions.length}`,
		)
		for (const item of report.redlineBreaches.slice(0, limit)) {
			ctx.write(`  - [REDLINE] ${item.sampleId.padEnd(24)} ${item.reasons.join(', ')}`)
		}
	} finally {
		evalDb.close()
	}
}

function handleAudit(
	args: string[],
	ctx: { evalDbPath: string; write: (s: string) => void },
): void {
	const { values, positionals } = parseArgs({
		args,
		options: {
			tag: { type: 'string' },
			note: { type: 'string' },
			clear: { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
		strict: true,
	})
	const [runId, sampleId] = positionals
	if (!runId || !sampleId) {
		throw new Error('Usage: speedo audit <runId> <sampleId> --tag <tag> [--note <text>] [--clear]')
	}
	const tag: AuditTag | null = values.clear ? null : ((values.tag ?? null) as AuditTag | null)
	if (tag && !VALID_AUDIT_TAGS.has(tag)) {
		throw new Error(`Invalid audit tag '${tag}'. Valid: ${[...VALID_AUDIT_TAGS].join(', ')}`)
	}
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		evalDb.updateSampleAudit(runId, sampleId, tag, values.note ?? null)
		if (values.json) {
			ctx.write(
				JSON.stringify({ runId, sampleId, auditTag: tag, auditNote: values.note ?? null }, null, 2),
			)
		} else {
			ctx.write(`Updated audit for ${runId}/${sampleId}: tag=${tag ?? 'cleared'}`)
		}
	} finally {
		evalDb.close()
	}
}

function handleGroups(
	args: string[],
	ctx: { evalDbPath: string; write: (s: string) => void },
): void {
	const sub = args[0] === 'create' ? 'create' : 'list'
	const rest = sub === 'create' ? args.slice(1) : args
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		if (sub === 'create') {
			const { values } = parseArgs({
				args: rest,
				options: {
					name: { type: 'string' },
					runs: { type: 'string' },
					json: { type: 'boolean', default: false },
				},
				strict: true,
			})
			const runIds = values.runs ? splitCsv(values.runs) : []
			if (runIds.length < 2) throw new Error('Specify at least 2 run IDs via --runs id1,id2')
			const firstRun = evalDb.getRun(runIds[0] as string)
			if (!firstRun) throw new Error(`Run '${runIds[0]}' not found`)
			const group: EvalGroupRecord = {
				groupId: `grp_${randomBytes(4).toString('hex')}`,
				name: values.name?.trim() || `${firstRun.datasetId} Comparison`,
				description: '',
				datasetId: firstRun.datasetId,
				selector: firstRun.selector,
				selectedSamplesSha256: firstRun.selectedSamplesSha256,
				baselineRunId: runIds[0] ?? null,
				runIds,
				status: 'completed',
				createdAt: new Date().toISOString(),
				completedAt: new Date().toISOString(),
			}
			evalDb.upsertGroup(group)
			if (values.json) ctx.write(JSON.stringify(group, null, 2))
			else ctx.write(`Created Eval Group ${group.groupId} ('${group.name}', ${runIds.length} runs)`)
			return
		}

		const { values } = parseArgs({
			args: rest,
			options: { json: { type: 'boolean', default: false } },
			strict: true,
		})
		const groups = evalDb.listGroups()
		if (values.json) {
			ctx.write(JSON.stringify({ count: groups.length, groups }, null, 2))
			return
		}
		if (groups.length === 0) {
			ctx.write('No eval groups recorded yet.')
			return
		}
		for (const g of groups) {
			ctx.write(`${g.groupId} | ${g.name} | ${g.datasetId} | ${g.runIds.length} runs | ${g.status}`)
		}
	} finally {
		evalDb.close()
	}
}

function handleAi(args: string[], ctx: { evalDbPath: string; write: (s: string) => void }): void {
	const sub = args[0] ?? 'list'
	const rest = args.slice(1)
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		if (sub === 'show') {
			const { values, positionals } = parseArgs({
				args: rest,
				options: { json: { type: 'boolean', default: false } },
				allowPositionals: true,
				strict: true,
			})
			const evalId = positionals[0]
			if (!evalId) throw new Error('Usage: speedo ai show <evalId> [--json]')
			const rec = evalDb.getAiEvaluation(evalId)
			if (!rec) throw new Error(`AI evaluation '${evalId}' not found`)
			if (values.json) {
				ctx.write(JSON.stringify(rec, null, 2))
				return
			}
			ctx.write(`AI Evaluation ${rec.evalId} (${rec.scope}:${rec.targetId}) [${rec.status}]`)
			ctx.write(rec.markdownReport ?? '(empty report)')
			return
		}

		if (sub === 'list') {
			const { values } = parseArgs({
				args: rest,
				options: {
					scope: { type: 'string' },
					target: { type: 'string' },
					limit: { type: 'string', default: '25' },
					json: { type: 'boolean', default: false },
				},
				strict: true,
			})
			let evals = evalDb.listAiEvaluations({
				...(values.scope ? { scope: values.scope as AiEvaluationScope } : {}),
				...(values.target ? { targetId: values.target } : {}),
			})
			const limit = Math.max(1, Number.parseInt(values.limit ?? '25', 10) || 25)
			evals = evals.slice(0, limit)
			if (values.json) {
				ctx.write(JSON.stringify({ count: evals.length, evaluations: evals }, null, 2))
				return
			}
			if (evals.length === 0) {
				ctx.write('No AI evaluations recorded yet.')
				return
			}
			for (const e of evals) {
				ctx.write(
					`${e.evalId} | ${e.scope.padEnd(5)} | ${e.targetId.padEnd(26)} | ${e.status.padEnd(9)} | ${e.title}`,
				)
			}
			return
		}

		throw new Error(`Unknown ai subcommand '${sub}'. Use 'list' or 'show'.`)
	} finally {
		evalDb.close()
	}
}

async function handleServe(
	args: string[],
	ctx: {
		dataDir: string
		builtinSuitesDir: string | null
		extraSuitePaths: string[]
		builtinTtsSuitesDir: string | null
		extraTtsSuitePaths: string[]
		write: (s: string) => void
	},
): Promise<void> {
	const { values } = parseArgs({
		args,
		options: {
			port: { type: 'string', default: '37069' },
			host: { type: 'string', default: '127.0.0.1' },
			'static-dir': { type: 'string' },
		},
		strict: true,
	})
	const port = Number.parseInt(values.port ?? '37069', 10)
	const hostname = values.host ?? '127.0.0.1'
	const staticDir = values['static-dir'] ? resolve(values['static-dir']) : undefined
	const handle = createSpeedoServer({
		port,
		hostname,
		dataDir: ctx.dataDir,
		builtinSuitesDir: ctx.builtinSuitesDir,
		extraSuitePaths: ctx.extraSuitePaths,
		builtinTtsSuitesDir: ctx.builtinTtsSuitesDir,
		extraTtsSuitePaths: ctx.extraTtsSuitePaths,
		...(staticDir ? { staticDir } : {}),
	})
	ctx.write(
		`Speedo daemon listening on ${handle.url} (dataDir=${ctx.dataDir}${staticDir ? `, staticDir=${staticDir}` : ''})`,
	)
	const shutdown = () => {
		handle.stop()
		process.exit(0)
	}
	process.on('SIGINT', shutdown)
	process.on('SIGTERM', shutdown)
	await new Promise(() => {})
}

function printAggregateTable(
	aggregates: readonly SliceAggregateRecord[],
	write: (line: string) => void,
): void {
	write(
		'\nSlice Key                        | Count | Rule MER | Sem MER  | Uni MER  | Fmt MER  | CER      | RTFx(P50/Batch)',
	)
	write('-'.repeat(118))
	for (const a of aggregates) {
		const rtfx =
			a.rtfxThroughput !== null
				? `${fmtNum(a.rtfxSampleP50)}x / ${fmtNum(a.rtfxThroughput)}x`
				: `${fmtNum(a.rtfxSampleP50)}x`
		const semMer = a.extMetrics?.semMer ?? null
		const uniMer = a.extMetrics?.unifiedMer ?? null
		const cer = a.extMetrics?.criticalErrorRate ?? null
		write(
			`${a.sliceKey.padEnd(32)} | ${String(a.sampleCount).padStart(5)} | ${fmtPct(a.normMer).padStart(8)} | ${fmtPct(semMer).padStart(8)} | ${fmtPct(uniMer).padStart(8)} | ${fmtPct(a.fmtMer).padStart(8)} | ${fmtPct(cer).padStart(8)} | ${rtfx}`,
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

function handleMigrateV8(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		evalDbPath: string
		write: (s: string) => void
	},
): void {
	const { values } = parseArgs({
		args,
		options: {
			'dry-run': { type: 'boolean', default: false },
			'backup-dir': { type: 'string' },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
	})
	const report = migrateLiveDatabaseV7ToV8({
		dbPath: ctx.evalDbPath,
		datasetsRoot: ctx.suiteSources,
		backupDir: values['backup-dir'],
		dryRun: values['dry-run'],
	})
	if (values.json) {
		ctx.write(JSON.stringify(report, null, 2))
		return
	}
	ctx.write(
		`[migrate-v8${report.dryRun ? ' dry-run' : ''}] user_version=${report.userVersionAfter} runs=${report.totalRuns} slices=${report.totalSlices} vocabs=${report.vocabVersionsCreated} dims=${report.dimensionsWritten}`,
	)
	if (!report.dryRun) {
		ctx.write(
			`  parity: judged=${report.judgedRunsVerified} (maxUmerDelta=${report.maxUmerParityDelta}) nullMer=${report.nullMerRunsVerified} (maxRuleDelta=${report.maxRuleMerParityDelta}) orphansPruned=${report.orphanExclusionsRemoved.length}`,
		)
		if (report.backupPath) ctx.write(`  backup: ${report.backupPath}`)
	}
}

function handleVocab(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		evalDbPath: string
		write: (s: string) => void
	},
): void {
	const { values, positionals } = parseArgs({
		args,
		options: {
			dataset: { type: 'string' },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
	})
	const action = positionals[0] ?? 'ls'
	if (action !== 'ls' && action !== 'list') {
		throw new Error(`Unknown vocab subcommand '${action}'. Use 'vocab ls [datasetId]'.`)
	}
	const datasetId = values.dataset ?? positionals[1]
	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const versions = evalDb.listVocabVersions(datasetId)
		if (values.json) {
			ctx.write(JSON.stringify(versions, null, 2))
			return
		}
		if (versions.length === 0) {
			ctx.write('No vocabulary versions found.')
			return
		}
		for (const v of versions) {
			const activeTag = v.isActive ? ' [ACTIVE]' : ''
			const langTag = v.hasLangBuckets ? ' [lang-bucketed]' : ''
			ctx.write(
				`${(v.datasetId ?? '(global)').padEnd(32)} | ${v.versionLabel.padEnd(14)} | ${String(v.termCount).padStart(4)}t | ${v.vocabId.slice(0, 28)}${activeTag}${langTag}`,
			)
		}
	} finally {
		evalDb.close()
	}
}

async function handleEvalDim(
	args: string[],
	ctx: {
		suiteSources: SuiteSourceInput[]
		appDbPath: string
		evalDbPath: string
		env: Record<string, string | undefined>
		mockEnabled: boolean
		fetchImpl: typeof globalThis.fetch
		write: (s: string) => void
	},
): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		options: {
			'run-id': { type: 'string' },
			dataset: { type: 'string' },
			all: { type: 'boolean', default: false },
			'batch-size': { type: 'string' },
			json: { type: 'boolean', default: false },
		},
		allowPositionals: true,
	})
	const dimId = positionals[0]
	if (dimId !== 'rule_mer' && dimId !== 'sem_mer') {
		throw new Error(
			`Unsupported dimension '${dimId ?? ''}'. Supported dimensions: rule_mer, sem_mer`,
		)
	}
	if (dimId === 'sem_mer') {
		const forwardArgs: string[] = []
		if (values['run-id']) forwardArgs.push('--run-id', values['run-id'])
		if (values.dataset) forwardArgs.push('--dataset', values.dataset)
		if (values.all) forwardArgs.push('--all')
		if (values['batch-size']) forwardArgs.push('--batch-size', values['batch-size'])
		if (values.json) forwardArgs.push('--json')
		return handleJudgeSemantic(forwardArgs, ctx)
	}

	const evalDb = new EvalDatabase(ctx.evalDbPath)
	try {
		const runs = values['run-id']
			? [evalDb.getRun(values['run-id'])].filter((r): r is NonNullable<typeof r> => Boolean(r))
			: values.all || Boolean(values.dataset)
				? evalDb.listRuns().filter((r) => !values.dataset || r.datasetId === values.dataset)
				: []
		if (runs.length === 0) {
			throw new Error('Specify --run-id <id>, --dataset <id>, or --all')
		}
		const updated: Array<{ runId: string; value: number | null; slices: number }> = []
		for (const run of runs) {
			const bundle = loadDatasetBundle(ctx.suiteSources, run.datasetId)
			const samplesById = new Map(bundle.samples.map((s) => [s.sampleId, s]))
			const scores = evalDb.getSampleScores(run.runId)
			const dims = computeRunDimensions({
				runId: run.runId,
				sampleScores: scores,
				samplesById,
				dimensions: ['rule_mer'],
				normalizerVersion: run.normalizerVersion || NORMALIZER_VERSION,
			})
			evalDb.upsertRunDimensions(run.runId, 'rule_mer', dims)
			const allDim = dims.find((d) => d.sliceKey === 'ALL')
			updated.push({ runId: run.runId, value: allDim?.value ?? null, slices: dims.length })
		}
		if (values.json) {
			ctx.write(JSON.stringify({ dimensionId: 'rule_mer', updated }, null, 2))
			return
		}
		ctx.write(`[eval-dim] rule_mer recomputed for ${updated.length} run(s) (0 ASR calls)`)
	} finally {
		evalDb.close()
	}
}

function buildHelpText(): string {
	return `Speedo CLI — Local Dual-Track ASR Evaluation Workbench

Agent Quickstart:
  --skill | skill                 Print compact LLM/Agent skill prompt (zero SQLite knowledge needed)

Commands (append --json on read/write commands for machine-readable JSON):
  status                          System overview (suites, providers, runs, groups, AI evals)
  sources [list|add|remove]       Manage external suite folders (builtin suites/ always loaded)
  datasets                        List registered Suites, slices, languages, notes, and run counts
  suite-note <datasetId>          Read or update a Suite note (--set <text> | --clear)
  suite-glossary <datasetId>      Manage Suite fixed vocabulary (--extract | --set <csv> | --from-file <path> | --sync | --lint | --clear)
  cases <datasetId>               Browse/search cases or inspect cross-run history (--sample <id>)
  models                          List ASR models, capabilities, pricing, and readiness (--mode batch|streaming)
  probe <providerId | --all>      Live connectivity & auth check for one or all models
  settings [--set k=v ...]        Inspect redacted settings or update config via dot-paths
  sync-roso                       Import Larky MAI gateway config from ~/.roso/app.sqlite
  run [options]                   Execute or resume Batch/Streaming evaluation (--provider, --dataset, --mode, --transcribe-style <verbatim|clean>, --resume <runId>, --concurrency, --dry-run)
  runs [filters]                  List runs (--dataset, --provider, --mode, --status, --limit)
  show <runId>                    Inspect slice aggregates, specialist extMetrics, and per-sample scores (--worst <n>)
  rescore [--run-id <id> | --all] Zero-cost offline rescore from immutable traces
  import-traces <bundle>          Import remote BatchTraceFile bundle (.tar.gz/.tar.zst/dir) and score natively
  align [options]                 Enrich Suite wordAlignments via Kiwy Qwen3-ForcedAligner (--dataset <id> | --all, --dry-run, --rescore)
  judge-semantic [options]        Run Magpie semantic adjudicator (--run-id <id> | --dataset <id> | --all | --stats)
  arbitrate [options]             Run Decision 2 audio arbitration (--run-id <id> [--sample-id <id>] [--scope disputed|dirty_gt|critical|non_speech|all] [--stats])
  vocab [ls [datasetId]]          List immutable vocabulary versions across suites and custom lists
  eval-dim <rule_mer|sem_mer>     Compute a single independent dimension on existing runs (0 ASR calls; --run-id <id> | --dataset <id> | --all)
  migrate-v8 [--dry-run]          Safe WAL-locked v7 -> v8 clone-and-swap migration with backup & 100% parity check
  exclude <runId> [--undo]        Exclude or re-include a run from model scorecard & leaderboard
  compare --dataset <id>          Multi-model comparison matrix on a Suite (--mode batch|streaming)
  compare <runA> <runB>           Paired 2-run statistical comparison with Bootstrap 95% CI
  bad-cases <runId>               Analyze redlines, format divergence, entity misses, and worst cases
  audit <runId> <sampleId>        Tag sample (--tag dirty_ground_truth|norm_missing_rule|confirmed_model_bug)
  groups [create]                 List eval groups or create one (--name <n> --runs <id1,id2>)
  ai <list | show <evalId>>       List or inspect saved AI diagnostic evaluations
  tts <subcommand>                TTS eval suites, models, voices, run, runs, show, rescore
  serve [--port 37069] [--static-dir <dir>] Start local HTTP/SSE/Range Audio API (+ optional SPA) server
`
}
