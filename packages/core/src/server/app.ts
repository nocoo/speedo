import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

import type {
	ActiveRunSnapshot,
	ActiveSampleProgress,
	AudioArbitrationScope,
	AuditTag,
	BatchTraceFile,
	DatasetCatalog,
	DatasetDetailResponse,
	DatasetRunSelector,
	EvalGroupRecord,
	EvalInvokeConfig,
	EvalMode,
	EvalRunRecord,
	EvaluatedSampleDetail,
	GroupStepProgress,
	LiveSampleFeedItem,
	ManifestSample,
	OverviewResponse,
	ProviderDescriptor,
	RunDimensionRecord,
	RunStreamSseEvent,
	RunSummaryItem,
	SampleTracePayload,
	SelectorPreviewCaseItem,
	SelectorPreviewResponse,
	StreamTraceRecord,
	UmerWeightConfig,
	VocabVersionRecord,
} from '@speedo/shared'
import { AUDIO_ARBITRATION_PROMPT_VERSION, VOCAB_NONE_ID } from '@speedo/shared'

import rootPkg from '../../../../package.json'
import { isAllowedLarkyGatewayUrl } from '../adapters/larky-auth.ts'
import {
	listProviderDescriptors,
	probeProviderConnection,
	resolveProviderAdapter,
} from '../adapters/registry.ts'
import {
	parseEnvSuitePaths,
	resolveBuiltinSuitesDir,
	resolveRunTraceDir,
	resolveSpeedoHome,
} from '../config/paths.ts'
import { syncAllSuiteGlossariesFromDisk, syncSuiteGlossaryFromDisk } from '../dataset/glossary.ts'
import {
	browseLocalFolders,
	buildActiveSuiteSources,
	loadDatasetBundleFromDir,
	loadDatasetCatalogFromSources,
	type LoadedDatasetBundle,
	resolveSuiteSourceRoot,
	selectDatasetSamples,
	type SuiteSourceInput,
} from '../dataset/loader.ts'
import { AppSettingsStore } from '../db/app-settings.ts'
import { EvalDatabase } from '../db/eval-db.ts'
import { mergeStoredProviderDescriptors } from '../harness/import-traces.ts'
import { LoopLagProbe } from '../harness/loop-lag-probe.ts'
import { executeEvaluationRun, rescoreExistingRun } from '../harness/runner.ts'
import { AiEvalQueue } from '../judge/ai-queue.ts'
import { arbitrateRunAudio } from '../judge/audio-arbitrator.ts'
import { extractDatasetGlossary } from '../judge/glossary-extractor.ts'
import { SemanticJudgeQueue } from '../judge/semantic-queue.ts'
import { analyzeBadCases } from '../scoring/bad-cases.ts'
import { buildCompareRunsResponse } from '../scoring/compare.ts'
import { NORMALIZER_VERSION } from '../scoring/normalizer.ts'
import { SEMANTIC_JUDGE_PROMPT_VERSION } from '../scoring/semantic.ts'
import {
	buildCachedJsonPayload,
	type CachedJsonPayload,
	cachedJsonResponse,
	errorResponse,
	isSafeSegment,
	jsonResponse,
	readOptionalJson,
	serveWavWithRange,
	type SpeedoRouteContext,
} from './http-helpers.ts'
import { buildAiEvidenceForTarget, handleAiEvaluationsRoute } from './routes/ai-evaluations.ts'
import { handlePlaygroundRoute } from './routes/playground.ts'
import { createTtsRouteHandler } from './routes/tts.ts'

export interface SpeedoServerOptions {
	port?: number
	hostname?: string
	dataDir?: string
	builtinSuitesDir?: string | null
	extraSuitePaths?: string[]
	builtinTtsSuitesDir?: string | null
	extraTtsSuitePaths?: string[]
	staticDir?: string
	mockProviders?: boolean
	autoAnalyzeInMock?: boolean
	rosoDbPath?: string
	larkyConfigPath?: string
	magpieProvidersPath?: string
	fetchImpl?: typeof globalThis.fetch
	pickFolderNative?: () => Promise<string | null>
}

export interface SpeedoServerHandle {
	server: ReturnType<typeof Bun.serve>
	port: number
	url: string
	stop: () => void
	evalDb: EvalDatabase
	settingsStore: AppSettingsStore
}

export interface SpeedoRouterHandle {
	fetch: (req: Request) => Promise<Response>
	close: () => void
	waitForActiveJob: () => Promise<void>
	waitForActiveTtsJob: () => Promise<void>
	waitForAiIdle: () => Promise<void>
	evalDb: EvalDatabase
	settingsStore: AppSettingsStore
}

async function pickFolderViaMacOs(): Promise<string | null> {
	const proc = Bun.spawn(
		[
			'osascript',
			'-e',
			'try\nPOSIX path of (choose folder with prompt "Select Speedo Eval Suites Folder")\non error number -128\nreturn ""\nend try',
		],
		{ stdout: 'pipe', stderr: 'pipe' },
	)
	const stdout = await new Response(proc.stdout).text()
	const code = await proc.exited
	if (code !== 0) {
		const stderr = await new Response(proc.stderr).text()
		throw new Error(stderr.trim() || 'Native folder picker failed')
	}
	const trimmed = stdout.trim().replace(/\/+$/, '')
	return trimmed || null
}

export function createSpeedoRouter(options: SpeedoServerOptions): SpeedoRouterHandle {
	const dataDir = resolveSpeedoHome(process.env, options.dataDir)
	const builtinSuitesDir = resolveBuiltinSuitesDir(process.env, options.builtinSuitesDir)
	const extraSuitePaths = [...parseEnvSuitePaths(process.env), ...(options.extraSuitePaths ?? [])]
	const runsRoot = join(dataDir, 'runs')
	const playgroundRoot = join(dataDir, 'playground')
	const evaluationsRoot = join(dataDir, 'evaluations')
	mkdirSync(runsRoot, { recursive: true })
	mkdirSync(playgroundRoot, { recursive: true })
	mkdirSync(evaluationsRoot, { recursive: true })

	const settingsStore = new AppSettingsStore(
		join(dataDir, 'app.sqlite'),
		process.env,
		undefined,
		options.larkyConfigPath,
	)
	const evalDb = new EvalDatabase(join(dataDir, 'eval.sqlite'))
	const mockEnabled = options.mockProviders ?? process.env.SPEEDO_MOCK_PROVIDERS === '1'
	const staticDir = options.staticDir ? resolve(options.staticDir) : null

	interface CachedCatalogState {
		stamp: string
		catalog: DatasetCatalog
		statuses: NonNullable<OverviewResponse['suiteSources']>
		datasetDirs: Map<string, string>
		activeRoots: string[]
		descriptions: Record<string, string | undefined>
	}

	interface CachedBundleEntry {
		datasetDir: string
		cardMtimeMs: number
		manifestMtimeMs: number
		manifestSize: number
		bundle: LoadedDatasetBundle
		samplesById: Map<string, ManifestSample>
		facets: DatasetDetailResponse['facets']
	}

	let reloadNonce = 0
	const getActiveSuiteSources = (): SuiteSourceInput[] =>
		buildActiveSuiteSources({
			builtinSuitesDir,
			configuredSources: settingsStore.get().suiteSources,
			envSuitePaths: extraSuitePaths,
		})

	const computeSourcesStamp = (sources: readonly SuiteSourceInput[]): string => {
		const parts = [`v${settingsStore.getVersion()}`, `r${reloadNonce}`]
		for (const src of sources) {
			if (!src.enabled) {
				parts.push(`${src.id}:off`)
				continue
			}
			const inspected = resolveSuiteSourceRoot(src.path)
			if (!inspected.exists || !inspected.resolvedPath) {
				parts.push(`${src.id}:missing`)
				continue
			}
			const catPath = join(inspected.resolvedPath, 'catalog.json')
			try {
				const st = statSync(existsSync(catPath) ? catPath : inspected.resolvedPath)
				parts.push(`${src.id}:${inspected.resolvedPath}:${st.mtimeMs}:${st.size}`)
			} catch {
				parts.push(`${src.id}:${inspected.resolvedPath}:err`)
			}
		}
		return parts.join('|')
	}

	let catalogCache: CachedCatalogState | null = null
	const invalidateSuiteCaches = () => {
		reloadNonce++
		catalogCache = null
		bundleCache.clear()
		overviewCache = null
	}

	const getCatalogState = (): CachedCatalogState => {
		const sources = getActiveSuiteSources()
		const stamp = computeSourcesStamp(sources)
		if (catalogCache && catalogCache.stamp === stamp) {
			return catalogCache
		}
		const multi = loadDatasetCatalogFromSources(sources)
		const descriptions: Record<string, string | undefined> = {}
		for (const entry of multi.catalog.datasets) {
			if (entry.description) {
				descriptions[entry.datasetId] = entry.description
				continue
			}
			const dsDir = multi.datasetDirs.get(entry.datasetId)
			const cardPath = dsDir ? join(dsDir, 'dataset.json') : ''
			if (cardPath && existsSync(cardPath)) {
				try {
					const card = JSON.parse(readFileSync(cardPath, 'utf8')) as { description?: string }
					descriptions[entry.datasetId] = card.description
				} catch {
					descriptions[entry.datasetId] = undefined
				}
			}
		}
		catalogCache = {
			stamp,
			catalog: multi.catalog,
			statuses: multi.statuses,
			datasetDirs: multi.datasetDirs,
			activeRoots: multi.activeRoots,
			descriptions,
		}
		return catalogCache
	}

	const bundleCache = new Map<string, CachedBundleEntry>()
	const getBundleEntry = (datasetId: string): CachedBundleEntry => {
		const catState = getCatalogState()
		const datasetDir = catState.datasetDirs.get(datasetId)
		if (!datasetDir) {
			throw new Error(`Dataset '${datasetId}' not found across configured suite sources`)
		}
		const cached = bundleCache.get(datasetId)
		if (cached && cached.datasetDir === datasetDir) {
			try {
				const cardStat = statSync(join(datasetDir, 'dataset.json'))
				const manifestStat = statSync(
					join(datasetDir, cached.bundle.card.manifestFile || 'manifest.jsonl'),
				)
				if (
					cached.cardMtimeMs === cardStat.mtimeMs &&
					cached.manifestMtimeMs === manifestStat.mtimeMs &&
					cached.manifestSize === manifestStat.size
				) {
					return cached
				}
			} catch {
				// Fall through to full reload when files changed or vanished
			}
		}
		const fresh = loadDatasetBundleFromDir(datasetDir, datasetId, catState.datasetDirs)
		const cardStat = statSync(join(fresh.datasetDir, 'dataset.json'))
		const manifestStat = statSync(
			join(fresh.datasetDir, fresh.card.manifestFile || 'manifest.jsonl'),
		)
		const unique = <T>(vals: T[]) => [...new Set(vals)].sort()
		const samplesById = new Map<string, ManifestSample>()
		for (const s of fresh.samples) {
			samplesById.set(s.sampleId, s)
		}
		const entry: CachedBundleEntry = {
			datasetDir: fresh.datasetDir,
			cardMtimeMs: cardStat.mtimeMs,
			manifestMtimeMs: manifestStat.mtimeMs,
			manifestSize: manifestStat.size,
			bundle: fresh,
			samplesById,
			facets: {
				tiers: unique(fresh.samples.map((s) => s.tier)),
				slices: unique(fresh.samples.map((s) => s.tags.slice)),
				subslices: unique(fresh.samples.map((s) => s.tags.subslice)),
				languages: unique(fresh.samples.map((s) => s.groundTruth.language)),
				domains: unique(fresh.samples.map((s) => s.tags.domain)),
				acoustics: unique(fresh.samples.map((s) => s.tags.acoustic)),
				phenomena: unique(fresh.samples.flatMap((s) => s.tags.phenomena)),
			},
		}
		bundleCache.set(datasetId, entry)
		return entry
	}
	const getBundle = (datasetId: string): LoadedDatasetBundle => getBundleEntry(datasetId).bundle

	const sseListeners = new Set<(ev: RunStreamSseEvent) => void>()
	const broadcast = (ev: RunStreamSseEvent) => {
		for (const listener of sseListeners) {
			listener(ev)
		}
	}

	let activeRun: ActiveRunSnapshot | null = null
	let activeRunSeq = 0
	const setActiveRun = (next: ActiveRunSnapshot | null) => {
		activeRun = next
		activeRunSeq++
	}
	let activeJobPromise: Promise<void> | null = null

	const buildRunSummary = (
		run: EvalRunRecord,
		slicesMap?: Record<string, ReturnType<EvalDatabase['getSliceAggregates']>>,
		providerMap?: ReadonlyMap<string, ProviderDescriptor>,
		dimensionsMap?: Record<string, Record<string, RunDimensionRecord>>,
		vocabMap?: ReadonlyMap<string, VocabVersionRecord>,
	): RunSummaryItem => {
		const provider = providerMap
			? providerMap.get(run.providerId)
			: mergeStoredProviderDescriptors(
					listProviderDescriptors(settingsStore.get(), mockEnabled),
					evalDb.listStoredProviders(),
				).find((p) => p.providerId === run.providerId)
		const slices = slicesMap ? (slicesMap[run.runId] ?? []) : evalDb.getSliceAggregates(run.runId)
		const overall = slices.find((s) => s.sliceKey === 'ALL') ?? null
		let dimensions = dimensionsMap?.[run.runId]
		if (!dimensions) {
			const rows = evalDb.getRunDimensions(run.runId, 'ALL')
			if (rows.length > 0) {
				dimensions = {}
				for (const d of rows) dimensions[d.dimensionId] = d
			}
		}
		const vocabId = run.vocabId ?? VOCAB_NONE_ID
		const vocab = vocabMap ? (vocabMap.get(vocabId) ?? null) : evalDb.getVocabVersion(vocabId)
		return {
			run,
			provider,
			overall,
			slices,
			...(dimensions ? { dimensions } : {}),
			...(vocab ? { vocab } : {}),
		}
	}

	const loadEnrichedCatalog = () => {
		const { catalog, descriptions, datasetDirs } = getCatalogState()
		syncAllSuiteGlossariesFromDisk(datasetDirs, evalDb)
		const notes = evalDb.listDatasetNotes()
		const glossaries = evalDb.listDatasetGlossaries()
		return {
			...catalog,
			datasets: catalog.datasets.map((entry) => {
				const description = descriptions[entry.datasetId]
				const noteRec = notes[entry.datasetId]
				return {
					...entry,
					...(description ? { description } : {}),
					note: noteRec?.note ?? '',
					noteUpdatedAt: noteRec?.updatedAt ?? null,
					glossary: glossaries[entry.datasetId] ?? null,
				}
			}),
		}
	}

	let overviewCache: { key: string; payload: CachedJsonPayload } | null = null
	const badCasesCache = new Map<string, CachedJsonPayload>()

	const buildOverview = (): OverviewResponse => {
		const settings = settingsStore.get()
		const catState = getCatalogState()
		const catalog = loadEnrichedCatalog()
		const providers = mergeStoredProviderDescriptors(
			listProviderDescriptors(settings, mockEnabled),
			evalDb.listStoredProviders(),
		)
		const runs = evalDb.listRuns()
		const overallByRun = evalDb.listOverallSliceAggregates()
		const dimensionsByRun = evalDb.listOverallRunDimensions()
		const vocabVersions = evalDb.listVocabVersions()
		const vocabById = new Map<string, VocabVersionRecord>(vocabVersions.map((v) => [v.vocabId, v]))
		return {
			datasets: catalog.datasets,
			suiteSources: catState.statuses,
			providers,
			runs: runs.map((run) => {
				const dims = dimensionsByRun[run.runId]
				const vocab = vocabById.get(run.vocabId ?? VOCAB_NONE_ID) ?? null
				return {
					run,
					overall: overallByRun[run.runId] ?? null,
					slices: [],
					...(dims ? { dimensions: dims } : {}),
					...(vocab ? { vocab } : {}),
				}
			}),
			groups: evalDb.listGroups(),
			aiEvaluations: evalDb.listAiEvaluations(),
			playgroundSessions: [],
			normalizerVersion: NORMALIZER_VERSION,
			activeRun,
			excludedRunIds: evalDb.listExcludedRunIds(),
			vocabVersions,
			umerPresets: settingsStore.listUmerPresets(),
		}
	}

	const getOverviewPayload = (): CachedJsonPayload => {
		const catStamp = getCatalogState().stamp
		const key = `${evalDb.getCacheToken()}|${settingsStore.getVersion()}|${catStamp}|${activeRunSeq}`
		if (overviewCache && overviewCache.key === key) {
			return overviewCache.payload
		}
		const payload = buildCachedJsonPayload(buildOverview())
		overviewCache = { key, payload }
		return payload
	}

	const aiQueue = new AiEvalQueue({
		evalDb,
		settingsStore,
		evaluationsRoot,
		mockEnabled,
		broadcast,
	})

	const semanticQueue = new SemanticJudgeQueue({
		evalDb,
		settingsStore,
		mockEnabled,
		resolveRunSamples: (runId) => {
			const run = evalDb.getRun(runId)
			if (!run) return null
			const bundle = getBundle(run.datasetId)
			return selectDatasetSamples(bundle, run.selector).samples
		},
		buildRunSummary: (runId) => {
			const run = evalDb.getRun(runId)
			return run ? buildRunSummary(run) : undefined
		},
		broadcast,
	})

	const routeCtx: SpeedoRouteContext = {
		evalDb,
		settingsStore,
		aiQueue,
		runsRoot,
		playgroundRoot,
		evaluationsRoot,
		mockEnabled,
		getBundle,
		broadcast,
	}

	const ttsRouteHandler = createTtsRouteHandler({
		dataDir,
		evalDb,
		settingsStore,
		builtinTtsSuitesDir: options.builtinTtsSuitesDir,
		extraTtsSuitePaths: options.extraTtsSuitePaths,
		mockEnabled,
		fetchImpl: options.fetchImpl,
		larkyConfigPath: options.larkyConfigPath,
		magpieProvidersPath: options.magpieProvidersPath,
		invalidateAllCaches: invalidateSuiteCaches,
	})

	const maybeAutoAnalyze = (scope: 'run' | 'group', targetId: string) => {
		try {
			if (mockEnabled && !options.autoAnalyzeInMock) return
			const autoCfg = settingsStore.get().aiAutomation
			if (scope === 'run' && !autoCfg.autoAnalyzeRun) return
			if (scope === 'group' && !autoCfg.autoAnalyzeGroup) return
			const built = buildAiEvidenceForTarget(routeCtx, { scope, targetId })
			if ('error' in built) return
			aiQueue.enqueue({
				scope,
				targetId,
				triggerSource: 'auto',
				evidence: built.evidence,
			})
		} catch {
			// Auto-AI is best-effort and must never fail a completed evaluation run
		}
	}

	const runQueuedSpecs = (params: {
		group: EvalGroupRecord | null
		specs: Array<{ providerId: string; mode: EvalMode; invokeConfig?: EvalInvokeConfig }>
		selector: DatasetRunSelector
		matchedCount: number
	}) => {
		const probe = new LoopLagProbe(20)
		probe.start()
		let latestLagP99 = 0
		const lagInterval = setInterval(() => {
			if (!activeRun) return
			const snap = probe.snapshot()
			latestLagP99 = snap.p99Ms
			setActiveRun({ ...activeRun, loopLagP99Ms: snap.p99Ms })
			broadcast({
				type: 'loop_lag',
				runId: activeRun.runId,
				p50Ms: snap.p50Ms,
				p99Ms: snap.p99Ms,
				maxMs: snap.maxMs,
			})
		}, 500)

		activeJobPromise = (async () => {
			const group = params.group
			const groupSteps: GroupStepProgress[] = params.specs.map((spec, stepIndex) => ({
				stepIndex,
				providerId: spec.providerId,
				mode: spec.mode,
				status: 'pending',
				runId: null,
				completed: 0,
				total: params.matchedCount,
			}))
			let recentFeed: LiveSampleFeedItem[] = []

			if (group) {
				evalDb.upsertGroup(group)
				broadcast({
					type: 'group_started',
					group,
					steps: groupSteps.map((s) => ({ ...s })),
				})
			}

			let failedAny = false
			const createdRunIds: string[] = []
			let firstRunId: string | null = null

			try {
				const settings = settingsStore.get()
				for (let stepIndex = 0; stepIndex < params.specs.length; stepIndex++) {
					const spec = params.specs[stepIndex]
					if (!spec) continue
					const adapter = resolveProviderAdapter(spec.providerId, settings, { mockEnabled })
					const startedAt = new Date().toISOString()
					try {
						const res = await executeEvaluationRun({
							datasetsRoot: getActiveSuiteSources(),
							runsRoot,
							evalDb,
							adapter,
							mode: spec.mode,
							groupId: group?.groupId ?? null,
							selector: params.selector,
							invokeConfig: spec.invokeConfig,
							onRunCreated(run) {
								createdRunIds.push(run.runId)
								if (!firstRunId) firstRunId = run.runId
								const step = groupSteps[stepIndex]
								if (step) {
									groupSteps[stepIndex] = {
										...step,
										status: 'running',
										runId: run.runId,
										completed: 0,
										total: run.selectedSampleCount,
									}
								}
								const snapshotSteps = groupSteps.map((s) => ({ ...s }))
								setActiveRun({
									groupId: group?.groupId ?? null,
									groupName: group?.name ?? null,
									runId: run.runId,
									providerId: run.providerId,
									mode: run.mode,
									datasetId: run.datasetId,
									completed: 0,
									total: run.selectedSampleCount,
									loopLagP99Ms: latestLagP99,
									startedAt,
									activeSamples: [],
									recentFeed,
									groupSteps: snapshotSteps,
									currentStepIndex: stepIndex,
								})
								broadcast({
									type: 'run_started',
									run,
									total: run.selectedSampleCount,
									stepIndex,
									totalSteps: params.specs.length,
									groupSteps: snapshotSteps,
								})
							},
							onSampleStart(ev) {
								const entry: ActiveSampleProgress = {
									sampleId: ev.sample.sampleId,
									orderIndex: ev.orderIndex,
									slice: ev.sample.tags.slice,
									language: ev.sample.groundTruth.language,
									durationMs: ev.sample.audio.durationMs,
									startedAt: ev.startedAt,
								}
								if (activeRun && activeRun.runId === ev.runId) {
									setActiveRun({
										...activeRun,
										activeSamples: [
											...activeRun.activeSamples.filter((s) => s.sampleId !== entry.sampleId),
											entry,
										].sort((a, b) => a.orderIndex - b.orderIndex),
									})
								}
								broadcast({
									type: 'sample_started',
									runId: ev.runId,
									groupId: ev.groupId,
									orderIndex: ev.orderIndex,
									total: ev.total,
									sampleId: entry.sampleId,
									slice: entry.slice,
									language: entry.language,
									durationMs: entry.durationMs,
									startedAt: entry.startedAt,
								})
							},
							onProgress(ev) {
								const feedItem: LiveSampleFeedItem = {
									runId: ev.runId,
									groupId: ev.groupId,
									index: ev.index,
									total: ev.total,
									sampleId: ev.sample.sampleId,
									slice: ev.sample.tags.slice,
									language: ev.sample.groundTruth.language,
									callStatus: ev.callStatus,
									elapsedMs: ev.elapsedMs,
									refFormatted: ev.sample.groundTruth.refFormatted,
									previewText: ev.previewText,
									normErrorRate: ev.normErrorRate,
									fmtErrorRate: ev.fmtErrorRate,
									ttftMs: ev.ttftMs,
									...(ev.errorMessage ? { errorMessage: ev.errorMessage } : {}),
								}
								recentFeed = [feedItem, ...recentFeed].slice(0, 200)
								const step = groupSteps[stepIndex]
								if (step) {
									groupSteps[stepIndex] = { ...step, completed: ev.index }
								}
								if (activeRun && activeRun.runId === ev.runId) {
									setActiveRun({
										...activeRun,
										completed: ev.index,
										activeSamples: activeRun.activeSamples.filter(
											(s) => s.sampleId !== ev.sample.sampleId,
										),
										recentFeed,
										groupSteps: groupSteps.map((s) => ({ ...s })),
									})
								}
								broadcast({
									type: 'sample_progress',
									...feedItem,
								})
							},
						})
						const completedStep = groupSteps[stepIndex]
						if (completedStep) {
							groupSteps[stepIndex] = {
								...completedStep,
								status: 'completed',
								completed: res.run.selectedSampleCount,
							}
						}
						if (activeRun && activeRun.runId === res.run.runId) {
							setActiveRun({
								...activeRun,
								activeSamples: [],
								groupSteps: groupSteps.map((s) => ({ ...s })),
							})
						}
						broadcast({
							type: 'run_completed',
							runId: res.run.runId,
							groupId: group?.groupId ?? null,
							status: res.run.status,
							summary: buildRunSummary(res.run),
						})
						if (res.run.status !== 'failed') {
							const autoCfg = settingsStore.get().aiAutomation
							const allowAuto = !mockEnabled || Boolean(options.autoAnalyzeInMock)
							if (allowAuto && autoCfg.autoAnalyzeRun) {
								const semTask = semanticQueue.enqueue(res.run.runId)
								if (!group) {
									void semTask.completion
										.catch(() => null)
										.finally(() => maybeAutoAnalyze('run', res.run.runId))
								} else {
									void semTask.completion.catch(() => null)
								}
							} else if (!group) {
								maybeAutoAnalyze('run', res.run.runId)
							}
						}
					} catch (err) {
						failedAny = true
						const failedStep = groupSteps[stepIndex]
						if (failedStep) {
							groupSteps[stepIndex] = { ...failedStep, status: 'failed' }
						}
						if (activeRun) {
							setActiveRun({
								...activeRun,
								activeSamples: [],
								groupSteps: groupSteps.map((s) => ({ ...s })),
							})
						}
						broadcast({
							type: 'run_failed',
							runId: activeRun?.runId ?? null,
							groupId: group?.groupId ?? null,
							error: err instanceof Error ? err.message : String(err),
						})
					}
				}

				if (group) {
					const completedGroup: EvalGroupRecord = {
						...group,
						baselineRunId: firstRunId,
						runIds: createdRunIds,
						status: failedAny ? 'partial_failed' : 'completed',
						completedAt: new Date().toISOString(),
					}
					evalDb.upsertGroup(completedGroup)
					broadcast({ type: 'group_completed', group: completedGroup })
					if (createdRunIds.length > 0) {
						maybeAutoAnalyze('group', completedGroup.groupId)
					}
				}
			} finally {
				clearInterval(lagInterval)
				probe.stop()
				setActiveRun(null)
				activeJobPromise = null
			}
		})()
	}

	const fetchHandler = async (req: Request): Promise<Response> => {
		const url = new URL(req.url)
		const pathname = url.pathname

		try {
			if (req.method === 'GET' && pathname === '/api/live') {
				return jsonResponse({
					ok: true,
					service: 'speedo',
					version: rootPkg.version,
					normalizerVersion: NORMALIZER_VERSION,
					activeRun,
				})
			}

			if (req.method === 'GET' && pathname === '/api/stt/overview') {
				return cachedJsonResponse(getOverviewPayload(), req)
			}

			if (req.method === 'GET' && pathname === '/api/stt/datasets') {
				return jsonResponse(loadEnrichedCatalog(), 200, req)
			}

			if (req.method === 'GET' && pathname === '/api/stt/suite-sources') {
				const catState = getCatalogState()
				return jsonResponse({
					suiteSources: catState.statuses,
					datasets: loadEnrichedCatalog().datasets,
				})
			}

			if (req.method === 'POST' && pathname === '/api/stt/suite-sources') {
				const body = await readOptionalJson<{ path?: unknown; label?: unknown }>(req)
				const rawPath = typeof body.path === 'string' ? body.path.trim() : ''
				if (!rawPath) return errorResponse('Suite folder path is required', 400)
				const inspected = resolveSuiteSourceRoot(rawPath)
				if (!inspected.exists) {
					return errorResponse(`Directory not found: ${rawPath}`, 400)
				}
				const source = settingsStore.addSuiteSource(
					rawPath,
					typeof body.label === 'string' ? body.label : undefined,
				)
				invalidateSuiteCaches()
				const catState = getCatalogState()
				return jsonResponse(
					{
						source,
						suiteSources: catState.statuses,
						datasets: loadEnrichedCatalog().datasets,
					},
					201,
				)
			}

			if (req.method === 'POST' && pathname === '/api/stt/suite-sources/reload') {
				invalidateSuiteCaches()
				const catState = getCatalogState()
				return jsonResponse({
					suiteSources: catState.statuses,
					datasets: loadEnrichedCatalog().datasets,
				})
			}

			if (req.method === 'POST' && pathname === '/api/suite-sources/browse') {
				const body = await readOptionalJson<{ path?: unknown }>(req)
				const target = typeof body.path === 'string' ? body.path : undefined
				return jsonResponse(browseLocalFolders(target))
			}

			if (req.method === 'POST' && pathname === '/api/suite-sources/pick-native') {
				const picker = options.pickFolderNative
				if (!picker && process.platform !== 'darwin') {
					return jsonResponse({
						supported: false,
						cancelled: true,
						path: null,
						resolvedSuiteRoot: null,
						detectedSuites: 0,
					})
				}
				const picked = await (picker ? picker() : pickFolderViaMacOs())
				if (!picked) {
					return jsonResponse({
						supported: true,
						cancelled: true,
						path: null,
						resolvedSuiteRoot: null,
						detectedSuites: 0,
					})
				}
				const inspected = resolveSuiteSourceRoot(picked)
				return jsonResponse({
					supported: true,
					cancelled: false,
					path: picked,
					resolvedSuiteRoot: inspected.datasetDirs.length > 0 ? inspected.resolvedPath : null,
					detectedSuites: inspected.datasetDirs.length,
				})
			}

			const suiteSourceMatch = /^\/api\/stt\/suite-sources\/([^/]+)$/.exec(pathname)
			if (suiteSourceMatch?.[1]) {
				const sourceId = decodeURIComponent(suiteSourceMatch[1])
				if (sourceId === 'builtin') {
					return errorResponse('Built-in suite source cannot be modified or removed', 400)
				}
				if (req.method === 'PATCH') {
					const body = await readOptionalJson<{ enabled?: unknown; label?: unknown }>(req)
					const updated = settingsStore.updateSuiteSource(sourceId, {
						...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
						...(typeof body.label === 'string' ? { label: body.label } : {}),
					})
					if (!updated) return errorResponse('Suite source not found', 404)
					invalidateSuiteCaches()
					const catState = getCatalogState()
					return jsonResponse({
						source: updated,
						suiteSources: catState.statuses,
						datasets: loadEnrichedCatalog().datasets,
					})
				}
				if (req.method === 'DELETE') {
					const deleted = settingsStore.removeSuiteSource(sourceId)
					if (!deleted) return errorResponse('Suite source not found', 404)
					invalidateSuiteCaches()
					const catState = getCatalogState()
					return jsonResponse({
						deleted: true,
						suiteSources: catState.statuses,
						datasets: loadEnrichedCatalog().datasets,
					})
				}
			}

			const datasetNoteMatch = /^\/api\/stt\/datasets\/([^/]+)\/note$/.exec(pathname)
			if (req.method === 'PUT' && datasetNoteMatch?.[1]) {
				const datasetId = decodeURIComponent(datasetNoteMatch[1])
				if (!isSafeSegment(datasetId)) return errorResponse('Invalid datasetId', 400)
				const exists = getCatalogState().datasetDirs.has(datasetId)
				if (!exists) return errorResponse(`Dataset '${datasetId}' not found`, 404)
				const body = (await req.json()) as { note?: unknown }
				const saved = evalDb.upsertDatasetNote(datasetId, String(body.note ?? ''))
				return jsonResponse(saved)
			}

			const datasetGlossaryMatch = /^\/api\/stt\/datasets\/([^/]+)\/glossary$/.exec(pathname)
			if (datasetGlossaryMatch?.[1]) {
				const datasetId = decodeURIComponent(datasetGlossaryMatch[1])
				if (!isSafeSegment(datasetId)) return errorResponse('Invalid datasetId', 400)
				const exists = getCatalogState().datasetDirs.has(datasetId)
				if (!exists) return errorResponse(`Dataset '${datasetId}' not found`, 404)
				if (req.method === 'GET') {
					const dir = getCatalogState().datasetDirs.get(datasetId)
					const glossary = dir
						? syncSuiteGlossaryFromDisk(datasetId, dir, evalDb)
						: evalDb.getDatasetGlossary(datasetId)
					return jsonResponse({ glossary })
				}
				if (req.method === 'DELETE') {
					const deleted = evalDb.deleteDatasetGlossary(datasetId)
					return jsonResponse({ datasetId, deleted })
				}
				if (req.method === 'PUT') {
					let body: { terms?: unknown; summary?: unknown }
					try {
						body = (await req.json()) as { terms?: unknown; summary?: unknown }
					} catch {
						return errorResponse('Invalid JSON payload', 400)
					}
					const terms = Array.isArray(body.terms)
						? body.terms.filter((t): t is string => typeof t === 'string')
						: typeof body.terms === 'string'
							? body.terms
									.split(/[,\n]+/)
									.map((s) => s.trim())
									.filter(Boolean)
							: []
					if (terms.length === 0) {
						evalDb.deleteDatasetGlossary(datasetId)
						return jsonResponse({ glossary: null })
					}
					const saved = evalDb.upsertDatasetGlossary({
						datasetId,
						terms,
						source: 'manual',
						summary: typeof body.summary === 'string' ? body.summary : '',
					})
					return jsonResponse({ glossary: saved })
				}
			}

			const datasetGlossaryExtractMatch = /^\/api\/stt\/datasets\/([^/]+)\/glossary\/extract$/.exec(
				pathname,
			)
			if (req.method === 'POST' && datasetGlossaryExtractMatch?.[1]) {
				const datasetId = decodeURIComponent(datasetGlossaryExtractMatch[1])
				if (!isSafeSegment(datasetId)) return errorResponse('Invalid datasetId', 400)
				const exists = getCatalogState().datasetDirs.has(datasetId)
				if (!exists) return errorResponse(`Dataset '${datasetId}' not found`, 404)
				const settings = settingsStore.get()
				const saved = await extractDatasetGlossary({
					datasetId,
					datasetsRoot: getActiveSuiteSources(),
					evalDb,
					magpieBaseUrl: settings.magpie.baseUrl,
					magpieApiKey: settings.magpie.apiKey,
					model: settings.magpie.model,
					mockMode: mockEnabled,
				})
				return jsonResponse({ glossary: saved })
			}

			const caseHistoryMatch = /^\/api\/stt\/datasets\/([^/]+)\/cases\/([^/]+)\/history$/.exec(
				pathname,
			)
			if (req.method === 'GET' && caseHistoryMatch?.[1] && caseHistoryMatch[2]) {
				const datasetId = decodeURIComponent(caseHistoryMatch[1])
				const sampleId = decodeURIComponent(caseHistoryMatch[2])
				if (!isSafeSegment(datasetId) || !isSafeSegment(sampleId)) {
					return errorResponse('Invalid datasetId or sampleId', 400)
				}
				const entry = getBundleEntry(datasetId)
				const sample = entry.samplesById.get(sampleId)
				if (!sample) return errorResponse('Sample not found', 404)
				const outcomes = evalDb.getSampleScoresAcrossRuns(datasetId, sampleId, {
					includeAlignments: false,
				})
				return jsonResponse({ datasetId, sampleId, sample, outcomes }, 200, req)
			}

			const datasetSlicesMatch = /^\/api\/stt\/datasets\/([^/]+)\/slices$/.exec(pathname)
			if (req.method === 'GET' && datasetSlicesMatch?.[1]) {
				const datasetId = decodeURIComponent(datasetSlicesMatch[1])
				if (!isSafeSegment(datasetId)) return errorResponse('Invalid datasetId', 400)
				const slicesByRun = evalDb.listDatasetSliceAggregates(datasetId, 'slice:')
				return jsonResponse({ datasetId, slicesByRun }, 200, req)
			}

			const datasetMatch = /^\/api\/stt\/datasets\/([^/]+)$/.exec(pathname)
			if (req.method === 'GET' && datasetMatch?.[1]) {
				const datasetId = decodeURIComponent(datasetMatch[1])
				if (!isSafeSegment(datasetId)) return errorResponse('Invalid datasetId', 400)
				const entry = getBundleEntry(datasetId)
				const detail: DatasetDetailResponse = {
					card: entry.bundle.card,
					facets: entry.facets,
					samples: entry.bundle.samples,
				}
				return jsonResponse(detail, 200, req)
			}

			if (req.method === 'POST' && pathname === '/api/stt/datasets/preview-selector') {
				const selector = (await req.json()) as DatasetRunSelector
				const bundle = getBundle(selector.datasetId)
				const { samples, selectedSamplesSha256 } = selectDatasetSamples(bundle, selector)
				let totalDurationMs = 0
				let minDurationMs = samples.length > 0 ? Number.POSITIVE_INFINITY : 0
				let maxDurationMs = 0
				const sliceCounts: Record<string, number> = {}
				const languageCounts: Record<string, number> = {}
				const cases: SelectorPreviewCaseItem[] = []

				for (const s of samples) {
					const dur = s.audio.durationMs
					totalDurationMs += dur
					if (dur < minDurationMs) minDurationMs = dur
					if (dur > maxDurationMs) maxDurationMs = dur
					sliceCounts[s.tags.slice] = (sliceCounts[s.tags.slice] ?? 0) + 1
					const lang = s.groundTruth.isNonSpeechFixture ? 'none' : s.groundTruth.language
					languageCounts[lang] = (languageCounts[lang] ?? 0) + 1
					cases.push({
						sampleId: s.sampleId,
						slice: s.tags.slice,
						language: s.groundTruth.language,
						durationMs: dur,
						isNonSpeech: s.groundTruth.isNonSpeechFixture,
						hasWordAlignments: s.tags.hasWordAlignments,
					})
				}

				const payload: SelectorPreviewResponse = {
					matchedCount: samples.length,
					speechCount: samples.filter((s) => !s.groundTruth.isNonSpeechFixture).length,
					nonSpeechCount: samples.filter((s) => s.groundTruth.isNonSpeechFixture).length,
					mfaAlignedCount: samples.filter((s) => s.tags.hasWordAlignments).length,
					totalDurationMs,
					minDurationMs: samples.length > 0 ? minDurationMs : 0,
					maxDurationMs,
					avgDurationMs: samples.length > 0 ? Math.round(totalDurationMs / samples.length) : 0,
					sliceCounts,
					languageCounts,
					selectedSamplesSha256,
					sampleIds: samples.map((s) => s.sampleId),
					cases,
				}
				return jsonResponse(payload)
			}

			if (req.method === 'GET' || req.method === 'HEAD') {
				const audioMatch = /^\/api\/stt\/datasets\/([^/]+)\/audio\/([^/]+)$/.exec(pathname)
				if (audioMatch?.[1] && audioMatch[2]) {
					const datasetId = decodeURIComponent(audioMatch[1])
					const sampleId = decodeURIComponent(audioMatch[2])
					if (!isSafeSegment(datasetId) || !isSafeSegment(sampleId)) {
						return errorResponse('Invalid datasetId or sampleId', 400)
					}
					const entry = getBundleEntry(datasetId)
					const sample = entry.samplesById.get(sampleId)
					if (!sample) return errorResponse('Sample not found', 404)
					const audioPath = resolve(entry.bundle.datasetDir, sample.audio.relativePath)
					const allowedRoots = [
						`${resolve(entry.bundle.datasetDir)}${sep}`,
						...getCatalogState().activeRoots.map((r) => `${resolve(r)}${sep}`),
					]
					if (!allowedRoots.some((prefix) => audioPath.startsWith(prefix))) {
						return errorResponse('Forbidden audio path', 403)
					}
					return serveWavWithRange(req, audioPath)
				}

				const playAudioMatch = /^\/api\/stt\/playground\/([^/]+)\/audio$/.exec(pathname)
				if (playAudioMatch?.[1]) {
					const sessionId = decodeURIComponent(playAudioMatch[1])
					if (!isSafeSegment(sessionId)) return errorResponse('Invalid sessionId', 400)
					const found = evalDb.getPlaygroundSession(sessionId)
					if (!found) return errorResponse('Playground session not found', 404)
					const resolvedAudio = resolve(found.audioPath)
					const safePlayground = `${playgroundRoot}${sep}`
					const allowedRoots = getCatalogState().activeRoots.map((r) => `${resolve(r)}${sep}`)
					if (
						!resolvedAudio.startsWith(safePlayground) &&
						!allowedRoots.some((prefix) => resolvedAudio.startsWith(prefix))
					) {
						return errorResponse('Forbidden audio path', 403)
					}
					return serveWavWithRange(req, resolvedAudio)
				}
			}

			const playgroundResponse = await handlePlaygroundRoute(req, pathname, routeCtx)
			if (playgroundResponse) return playgroundResponse

			if (req.method === 'GET' && pathname === '/api/stt/runs/events') {
				let cleanup: (() => void) | null = null
				const stream = new ReadableStream({
					start(controller) {
						const encoder = new TextEncoder()
						const writeEvent = (ev: RunStreamSseEvent) => {
							try {
								controller.enqueue(
									encoder.encode(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`),
								)
							} catch {
								// Ignore closed stream writes
							}
						}
						sseListeners.add(writeEvent)
						writeEvent({ type: 'snapshot', activeRun })
						const ping = setInterval(() => {
							try {
								controller.enqueue(encoder.encode(': keepalive\n\n'))
							} catch {
								// Ignore
							}
						}, 15_000)
						cleanup = () => {
							clearInterval(ping)
							sseListeners.delete(writeEvent)
						}
						req.signal.addEventListener('abort', () => {
							cleanup?.()
						})
					},
					cancel() {
						cleanup?.()
					},
				})

				return new Response(stream, {
					status: 200,
					headers: {
						'Content-Type': 'text/event-stream; charset=utf-8',
						'Cache-Control': 'no-cache, no-transform',
						Connection: 'keep-alive',
					},
				})
			}

			if (req.method === 'POST' && pathname === '/api/stt/runs') {
				if (activeRun) {
					return errorResponse(
						`Another evaluation run (${activeRun.runId}) is currently executing`,
						409,
					)
				}
				const body = (await req.json()) as {
					providerId: string
					mode: EvalMode
					selector: DatasetRunSelector
					invokeConfig?: EvalInvokeConfig
				}
				const bundle = getBundle(body.selector.datasetId)
				const { samples } = selectDatasetSamples(bundle, body.selector)
				if (samples.length === 0) {
					return errorResponse('Selector matched 0 samples', 400)
				}
				runQueuedSpecs({
					group: null,
					selector: body.selector,
					matchedCount: samples.length,
					specs: [
						{ providerId: body.providerId, mode: body.mode, invokeConfig: body.invokeConfig },
					],
				})
				return jsonResponse({ accepted: true, matchedCount: samples.length }, 202)
			}

			if (req.method === 'POST' && pathname === '/api/stt/groups') {
				if (activeRun) {
					return errorResponse(
						`Another evaluation run (${activeRun.runId}) is currently executing`,
						409,
					)
				}
				const body = (await req.json()) as {
					name: string
					description?: string
					selector: DatasetRunSelector
					specs: Array<{ providerId: string; mode: EvalMode; invokeConfig?: EvalInvokeConfig }>
				}
				if (!body.specs || body.specs.length === 0) {
					return errorResponse('At least one run spec is required', 400)
				}
				const bundle = getBundle(body.selector.datasetId)
				const { samples, selectedSamplesSha256 } = selectDatasetSamples(bundle, body.selector)
				if (samples.length === 0) {
					return errorResponse('Selector matched 0 samples', 400)
				}
				evalDb.upsertDataset(
					bundle.card,
					join(bundle.datasetDir, bundle.card.manifestFile || 'manifest.jsonl'),
					bundle.samples,
				)
				const groupId = `grp_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}_${randomBytes(3).toString('hex')}`
				const group: EvalGroupRecord = {
					groupId,
					name: body.name.trim() || `Eval Group (${body.specs.length} runs)`,
					description: body.description?.trim() ?? '',
					datasetId: bundle.card.datasetId,
					selector: body.selector,
					selectedSamplesSha256,
					baselineRunId: null,
					runIds: [],
					status: 'running',
					createdAt: new Date().toISOString(),
					completedAt: null,
				}
				runQueuedSpecs({
					group,
					selector: body.selector,
					matchedCount: samples.length,
					specs: body.specs,
				})
				return jsonResponse({ accepted: true, group, matchedCount: samples.length }, 202)
			}

			if (req.method === 'POST' && pathname === '/api/stt/groups/from-runs') {
				const body = (await req.json()) as {
					name: string
					description?: string
					runIds: string[]
					baselineRunId?: string
				}
				const runs = body.runIds
					.map((id) => evalDb.getRun(id))
					.filter((r): r is EvalRunRecord => r !== null)
				if (runs.length < 2) {
					return errorResponse('Select at least 2 existing runs to form a group', 400)
				}
				const first = runs[0]
				if (!first) return errorResponse('Missing run', 400)
				const groupId = `grp_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}_${randomBytes(3).toString('hex')}`
				const group: EvalGroupRecord = {
					groupId,
					name: body.name.trim() || `${first.datasetId} Comparison (${runs.length} runs)`,
					description: body.description?.trim() ?? '',
					datasetId: first.datasetId,
					selector: first.selector,
					selectedSamplesSha256: first.selectedSamplesSha256,
					baselineRunId: body.baselineRunId ?? first.runId,
					runIds: runs.map((r) => r.runId),
					status: 'completed',
					createdAt: new Date().toISOString(),
					completedAt: new Date().toISOString(),
				}
				evalDb.upsertGroup(group)
				return jsonResponse({ group }, 201)
			}

			if (req.method === 'POST' && pathname === '/api/stt/runs/rescore') {
				const body = (await req.json().catch(() => ({}))) as { runId?: string; all?: boolean }
				const targets = body.all
					? evalDb
							.listRuns()
							.filter((r) => r.status !== 'running')
							.map((r) => r.runId)
					: body.runId
						? [body.runId]
						: []
				if (targets.length === 0) {
					return errorResponse('Specify runId or all=true', 400)
				}
				const t0 = performance.now()
				const sources = getActiveSuiteSources()
				const audioArbModel = settingsStore.get().magpie.decisionModel
				for (const rid of targets) {
					rescoreExistingRun({
						datasetsRoot: sources,
						runsRoot,
						evalDb,
						runId: rid,
						audioArbModel,
					})
				}
				const elapsedMs = Number((performance.now() - t0).toFixed(1))
				broadcast({
					type: 'rescore_completed',
					runIds: targets,
					elapsedMs,
					normalizerVersion: NORMALIZER_VERSION,
				})
				return jsonResponse({
					rescoredCount: targets.length,
					runIds: targets,
					elapsedMs,
					normalizerVersion: NORMALIZER_VERSION,
				})
			}

			if (req.method === 'GET' && pathname === '/api/stt/audio-arbitration/stats') {
				return jsonResponse({
					...evalDb.getAudioArbitrationStats(),
					promptVersion: AUDIO_ARBITRATION_PROMPT_VERSION,
					model: settingsStore.get().magpie.decisionModel,
				})
			}

			const runAudioArbMatch = /^\/api\/stt\/runs\/([^/]+)\/audio-arbitrate$/.exec(pathname)
			if (req.method === 'POST' && runAudioArbMatch?.[1]) {
				const runId = decodeURIComponent(runAudioArbMatch[1])
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				const body = (await req.json().catch(() => ({}))) as {
					scope?: string
					sampleIds?: string[]
					force?: boolean
				}
				const validScopes = new Set<AudioArbitrationScope>([
					'disputed',
					'dirty_gt',
					'critical',
					'non_speech',
					'all',
				])
				const scope = body.scope ? (body.scope.trim() as AudioArbitrationScope) : 'disputed'
				if (!validScopes.has(scope)) {
					return errorResponse(
						`Invalid audio arbitration scope '${String(body.scope)}'. Use disputed|dirty_gt|critical|non_speech|all`,
						400,
					)
				}
				const entry = getBundleEntry(run.datasetId)
				const { samples } = selectDatasetSamples(entry.bundle, run.selector)
				const settings = settingsStore.get()
				const result = await arbitrateRunAudio({
					evalDb,
					runId,
					datasetDir: entry.bundle.datasetDir,
					samples,
					baseUrl: settings.magpie.baseUrl,
					model: settings.magpie.decisionModel,
					apiKey: settings.magpie.apiKey,
					scope,
					sampleIds: Array.isArray(body.sampleIds) ? body.sampleIds : undefined,
					force: Boolean(body.force),
					mockMode: mockEnabled,
				})
				const freshRun = evalDb.getRun(runId)
				const updatedSample =
					Array.isArray(body.sampleIds) && body.sampleIds.length === 1 && body.sampleIds[0]
						? (() => {
								const sid = body.sampleIds[0]
								const sample = entry.samplesById.get(sid)
								const score = evalDb.getSampleScore(runId, sid)
								return sample && score ? { runId, sample, score } : null
							})()
						: null
				broadcast({
					type: 'rescore_completed',
					runIds: [runId],
					elapsedMs: result.elapsedMs,
					normalizerVersion: NORMALIZER_VERSION,
				})
				return jsonResponse({
					result,
					summary: freshRun ? buildRunSummary(freshRun) : null,
					...(updatedSample ? { updatedSample } : {}),
				})
			}

			if (req.method === 'GET' && pathname === '/api/stt/vocabs') {
				const datasetId = url.searchParams.get('datasetId') ?? undefined
				return jsonResponse({ vocabs: evalDb.listVocabVersions(datasetId) }, 200, req)
			}

			if (req.method === 'GET' && pathname === '/api/stt/umer-presets') {
				return jsonResponse({ presets: settingsStore.listUmerPresets() }, 200, req)
			}

			if (req.method === 'PUT' && pathname === '/api/stt/umer-presets') {
				const body = (await req.json().catch(() => null)) as UmerWeightConfig | null
				if (
					!body ||
					typeof body.id !== 'string' ||
					!body.id.trim() ||
					typeof body.label !== 'string' ||
					!body.label.trim() ||
					!body.weights ||
					typeof body.weights !== 'object'
				) {
					return errorResponse('Invalid UMER preset payload', 400)
				}
				const hasPositive = Object.values(body.weights).some(
					(v) => typeof v === 'number' && Number.isFinite(v) && v > 0,
				)
				if (!hasPositive) {
					return errorResponse('UMER preset must have at least one positive weight', 400)
				}
				const presets = settingsStore.upsertCustomUmerPreset({
					...body,
					id: body.id.trim(),
					label: body.label.trim(),
					audioArbMode: body.audioArbMode === 'text_only' ? 'text_only' : 'prefer_available',
					missingPolicy: body.missingPolicy === 'provisional' ? 'provisional' : 'strict',
				})
				return jsonResponse({ presets })
			}

			const umerPresetDelMatch = /^\/api\/stt\/umer-presets\/([^/]+)$/.exec(pathname)
			if (req.method === 'DELETE' && umerPresetDelMatch?.[1]) {
				const id = decodeURIComponent(umerPresetDelMatch[1])
				const presets = settingsStore.deleteCustomUmerPreset(id)
				return jsonResponse({ presets })
			}

			const runDimComputeMatch = /^\/api\/stt\/runs\/([^/]+)\/dimensions\/([^/]+)$/.exec(pathname)
			if (req.method === 'POST' && runDimComputeMatch?.[1] && runDimComputeMatch[2]) {
				const runId = decodeURIComponent(runDimComputeMatch[1])
				const dimId = decodeURIComponent(runDimComputeMatch[2])
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				if (dimId === 'rule_mer') {
					const t0 = performance.now()
					rescoreExistingRun({
						datasetsRoot: getActiveSuiteSources(),
						runsRoot,
						evalDb,
						runId,
						audioArbModel: settingsStore.get().magpie.decisionModel,
					})
					const elapsedMs = Number((performance.now() - t0).toFixed(1))
					broadcast({
						type: 'rescore_completed',
						runIds: [runId],
						elapsedMs,
						normalizerVersion: NORMALIZER_VERSION,
					})
					const freshRun = evalDb.getRun(runId)
					return jsonResponse({
						runId,
						dimensionId: 'rule_mer',
						elapsedMs,
						summary: freshRun ? buildRunSummary(freshRun) : null,
					})
				}
				if (dimId === 'sem_mer') {
					const body = (await req.json().catch(() => ({}))) as {
						force?: boolean
						async?: boolean
					}
					if (body.async) {
						const queued = semanticQueue.enqueue(runId, { force: body.force })
						void queued.completion.catch(() => null)
						return jsonResponse({ queued: true, runId, dimensionId: 'sem_mer' }, 202)
					}
					const result = await semanticQueue.runAndWait(runId, { force: body.force })
					const freshRun = evalDb.getRun(runId)
					return jsonResponse({
						runId,
						dimensionId: 'sem_mer',
						result,
						summary: freshRun ? buildRunSummary(freshRun) : null,
					})
				}
				return errorResponse(`Unsupported dimensionId: ${dimId}`, 400)
			}

			if (req.method === 'GET' && pathname === '/api/stt/semantic-judge/stats') {
				return jsonResponse({
					...evalDb.getSemanticCacheStats(),
					promptVersion: SEMANTIC_JUDGE_PROMPT_VERSION,
					normalizerVersion: NORMALIZER_VERSION,
				})
			}

			const runSemanticJudgeMatch = /^\/api\/stt\/runs\/([^/]+)\/semantic-judge$/.exec(pathname)
			if (req.method === 'POST' && runSemanticJudgeMatch?.[1]) {
				const runId = decodeURIComponent(runSemanticJudgeMatch[1])
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				const body = (await req.json().catch(() => ({}))) as {
					force?: boolean
					async?: boolean
				}
				if (body.async) {
					const queued = semanticQueue.enqueue(runId, { force: body.force })
					void queued.completion.catch(() => null)
					return jsonResponse({ queued: true, runId }, 202)
				}
				const result = await semanticQueue.runAndWait(runId, { force: body.force })
				const freshRun = evalDb.getRun(runId)
				return jsonResponse({
					result,
					summary: freshRun ? buildRunSummary(freshRun) : null,
				})
			}

			const runDetailMatch = /^\/api\/stt\/runs\/([^/]+)$/.exec(pathname)
			if (req.method === 'GET' && runDetailMatch?.[1]) {
				const runId = decodeURIComponent(runDetailMatch[1])
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				return jsonResponse({ summary: buildRunSummary(run) }, 200, req)
			}

			const runSingleSampleMatch = /^\/api\/stt\/runs\/([^/]+)\/samples\/([^/]+)$/.exec(pathname)
			if (req.method === 'GET' && runSingleSampleMatch?.[1] && runSingleSampleMatch[2]) {
				const runId = decodeURIComponent(runSingleSampleMatch[1])
				const sampleId = decodeURIComponent(runSingleSampleMatch[2])
				if (!isSafeSegment(sampleId)) return errorResponse('Invalid sampleId', 400)
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				const entry = getBundleEntry(run.datasetId)
				const sample = entry.samplesById.get(sampleId)
				const score = evalDb.getSampleScore(runId, sampleId)
				if (!sample || !score) return errorResponse('Sample score not found', 404)
				return jsonResponse({ runId, sample, score }, 200, req)
			}

			const runSamplesMatch = /^\/api\/stt\/runs\/([^/]+)\/samples$/.exec(pathname)
			if (req.method === 'GET' && runSamplesMatch?.[1]) {
				const runId = decodeURIComponent(runSamplesMatch[1])
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				const lite = url.searchParams.get('lite') === '1'
				const entry = getBundleEntry(run.datasetId)
				const scores = evalDb.getSampleScores(runId, { includeAlignments: !lite })
				const samples: EvaluatedSampleDetail[] = []
				for (const score of scores) {
					const sample = entry.samplesById.get(score.sampleId)
					if (sample) samples.push({ score, sample })
				}
				return jsonResponse({ run, samples }, 200, req)
			}

			const runTraceMatch = /^\/api\/stt\/runs\/([^/]+)\/traces\/([^/]+)$/.exec(pathname)
			if (req.method === 'GET' && runTraceMatch?.[1] && runTraceMatch[2]) {
				const runId = decodeURIComponent(runTraceMatch[1])
				const sampleId = decodeURIComponent(runTraceMatch[2])
				if (!isSafeSegment(sampleId)) return errorResponse('Invalid sampleId', 400)
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				const traceRoot = resolveRunTraceDir(run.traceDir, runsRoot, run.runId)
				if (run.mode === 'batch') {
					const p = resolve(traceRoot, `${sampleId}.batch.json`)
					if (!p.startsWith(`${traceRoot}${sep}`)) return errorResponse('Forbidden', 403)
					if (!existsSync(p)) return errorResponse('Batch trace not found', 404)
					const payload: SampleTracePayload = {
						kind: 'batch',
						trace: JSON.parse(readFileSync(p, 'utf8')) as BatchTraceFile,
					}
					return jsonResponse(payload)
				}
				const p = resolve(traceRoot, `${sampleId}.stream.jsonl`)
				if (!p.startsWith(`${traceRoot}${sep}`)) return errorResponse('Forbidden', 403)
				if (!existsSync(p)) return errorResponse('Stream trace not found', 404)
				const records = readFileSync(p, 'utf8')
					.split('\n')
					.map((l) => l.trim())
					.filter(Boolean)
					.map((l) => JSON.parse(l) as StreamTraceRecord)
				const payload: SampleTracePayload = { kind: 'streaming', records }
				return jsonResponse(payload)
			}

			const badCasesMatch = /^\/api\/stt\/runs\/([^/]+)\/bad-cases$/.exec(pathname)
			if (req.method === 'GET' && badCasesMatch?.[1]) {
				const runId = decodeURIComponent(badCasesMatch[1])
				const cacheKey = `${runId}|${evalDb.getCacheToken()}`
				const cached = badCasesCache.get(cacheKey)
				if (cached) return cachedJsonResponse(cached, req)
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				const bundle = getBundle(run.datasetId)
				const { samples } = selectDatasetSamples(bundle, run.selector)
				const scores = evalDb.getSampleScores(runId)
				const payload = buildCachedJsonPayload(analyzeBadCases(runId, samples, scores))
				if (badCasesCache.size >= 32) {
					const oldest = badCasesCache.keys().next().value
					if (oldest) badCasesCache.delete(oldest)
				}
				badCasesCache.set(cacheKey, payload)
				return cachedJsonResponse(payload, req)
			}

			const auditMatch = /^\/api\/stt\/runs\/([^/]+)\/samples\/([^/]+)\/audit$/.exec(pathname)
			if (req.method === 'PATCH' && auditMatch?.[1] && auditMatch[2]) {
				const runId = decodeURIComponent(auditMatch[1])
				const sampleId = decodeURIComponent(auditMatch[2])
				const body = (await req.json()) as {
					auditTag?: AuditTag | null
					auditNote?: string | null
				}
				const validTags = new Set([
					'dirty_ground_truth',
					'norm_missing_rule',
					'confirmed_model_bug',
				])
				const tag = body.auditTag ?? null
				if (tag !== null && !validTags.has(tag)) {
					return errorResponse('Invalid auditTag', 400)
				}
				const note =
					body.auditNote !== undefined && body.auditNote !== null
						? String(body.auditNote).slice(0, 500)
						: null
				const updated = evalDb.updateSampleAudit(runId, sampleId, tag, note)
				if (!updated) return errorResponse('Sample score row not found', 404)
				return jsonResponse({ runId, sampleId, auditTag: tag, auditNote: note })
			}

			const runExcludeMatch = /^\/api\/stt\/runs\/([^/]+)\/exclude$/.exec(pathname)
			if (req.method === 'PUT' && runExcludeMatch?.[1]) {
				const runId = decodeURIComponent(runExcludeMatch[1])
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				const body = (await req.json()) as { excluded?: unknown }
				const excluded = Boolean(body.excluded)
				const excludedRunIds = evalDb.setRunExcluded(runId, excluded)
				return jsonResponse({ runId, excluded, excludedRunIds })
			}

			if (req.method === 'POST' && pathname === '/api/stt/compare') {
				const body = (await req.json()) as {
					baselineRunId: string
					candidateRunId: string
					metric?: 'norm' | 'fmt'
				}
				const baseline = evalDb.getRun(body.baselineRunId)
				const candidate = evalDb.getRun(body.candidateRunId)
				if (!baseline || !candidate) {
					return errorResponse('Baseline or candidate run not found', 404)
				}
				const bundle = getBundle(baseline.datasetId)
				const providers = mergeStoredProviderDescriptors(
					listProviderDescriptors(settingsStore.get(), mockEnabled),
					evalDb.listStoredProviders(),
				)
				const baseCap = providers.find((p) => p.providerId === baseline.providerId)?.capabilities
				const candCap = providers.find((p) => p.providerId === candidate.providerId)?.capabilities
				const response = buildCompareRunsResponse({
					baseline,
					candidate,
					baselineScores: evalDb.getSampleScores(baseline.runId, { includeAlignments: false }),
					candidateScores: evalDb.getSampleScores(candidate.runId, { includeAlignments: false }),
					samples: bundle.samples,
					metric: body.metric ?? 'norm',
					baselineCapabilities: baseCap,
					candidateCapabilities: candCap,
				})
				return jsonResponse(response, 200, req)
			}

			const aiResponse = await handleAiEvaluationsRoute(req, pathname, routeCtx)
			if (aiResponse) return aiResponse

			if (req.method === 'GET' && pathname === '/api/settings') {
				return jsonResponse({ settings: settingsStore.getRedacted() })
			}

			if (req.method === 'PUT' && pathname === '/api/settings') {
				const patch = (await req.json()) as Parameters<AppSettingsStore['update']>[0]
				const rawBaseUrl = patch.azureMai?.baseUrl?.trim()
				if (rawBaseUrl && !isAllowedLarkyGatewayUrl(rawBaseUrl)) {
					return errorResponse(
						'Invalid Larky MAI gateway URL: use https:// or loopback http:// without credentials or metadata IPs',
						400,
					)
				}
				settingsStore.update(patch)
				if (patch.suiteSources !== undefined) invalidateSuiteCaches()
				return jsonResponse({ settings: settingsStore.getRedacted() })
			}

			if (req.method === 'POST' && pathname === '/api/settings/sync-roso') {
				const ok = settingsStore.syncAzureMaiFromRoso(options.rosoDbPath)
				return jsonResponse({ synced: ok, settings: settingsStore.getRedacted() })
			}

			const probeMatch = /^\/api\/stt\/providers\/([^/]+)\/probe$/.exec(pathname)
			if (req.method === 'POST' && probeMatch?.[1]) {
				const providerId = decodeURIComponent(probeMatch[1])
				const res = await probeProviderConnection(providerId, settingsStore.get(), mockEnabled)
				return jsonResponse(res)
			}

			const ttsResponse = await ttsRouteHandler.handle(req, pathname)
			if (ttsResponse) return ttsResponse

			if (pathname.startsWith('/api/')) {
				return errorResponse('API endpoint not found', 404)
			}

			if (staticDir && (req.method === 'GET' || req.method === 'HEAD')) {
				const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
				const candidate = resolve(staticDir, relPath)
				if (
					candidate.startsWith(`${staticDir}${sep}`) &&
					existsSync(candidate) &&
					statSync(candidate).isFile()
				) {
					const file = Bun.file(candidate)
					const headers: Record<string, string> = {
						'Cache-Control': pathname.startsWith('/assets/')
							? 'public, max-age=31536000, immutable'
							: 'no-cache',
					}
					if (relPath === 'index.html') {
						headers['Content-Type'] = 'text/html; charset=utf-8'
					} else if (file.type) {
						headers['Content-Type'] = file.type
					}
					return new Response(req.method === 'HEAD' ? null : file, { headers })
				}
				if (pathname.startsWith('/assets/')) {
					return errorResponse('Asset not found', 404)
				}
				const indexHtml = join(staticDir, 'index.html')
				if (existsSync(indexHtml)) {
					return new Response(req.method === 'HEAD' ? null : Bun.file(indexHtml), {
						headers: {
							'Content-Type': 'text/html; charset=utf-8',
							'Cache-Control': 'no-cache',
						},
					})
				}
			}

			return errorResponse('Not found', 404)
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err)
			return errorResponse(msg, 500)
		}
	}

	const close = () => {
		ttsRouteHandler.close()
		evalDb.close()
		settingsStore.close()
	}

	return {
		fetch: fetchHandler,
		close,
		waitForActiveJob: async () => {
			if (activeJobPromise) await activeJobPromise
		},
		waitForActiveTtsJob: async () => ttsRouteHandler.waitForActiveJob(),
		waitForAiIdle: async () => {
			await semanticQueue.waitForIdle()
			await aiQueue.waitForIdle()
		},
		evalDb,
		settingsStore,
	}
}

export function createSpeedoServer(options: SpeedoServerOptions): SpeedoServerHandle {
	const router = createSpeedoRouter(options)
	const server = Bun.serve({
		port: options.port ?? 37069,
		hostname: options.hostname ?? '127.0.0.1',
		idleTimeout: 255,
		fetch: router.fetch,
	})

	const stop = () => {
		server.stop(true)
		router.close()
	}

	return {
		server,
		port: server.port ?? options.port ?? 37069,
		url: `http://${options.hostname ?? '127.0.0.1'}:${server.port ?? options.port ?? 37069}`,
		stop,
		evalDb: router.evalDb,
		settingsStore: router.settingsStore,
	}
}
