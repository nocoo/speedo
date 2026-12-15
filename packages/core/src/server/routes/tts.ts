import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type {
	TtsAbVoteRecord,
	TtsActiveRunFeedItem,
	TtsActiveRunSnapshot,
	TtsAnchorItem,
	TtsDatasetDetailResponse,
	TtsHumanDefectTag,
	TtsMode,
	TtsOverviewResponse,
	TtsPlaygroundOutputItem,
	TtsPlaygroundSessionRecord,
	TtsRunDetailResponse,
	TtsRunSelector,
	TtsRunStreamSseEvent,
	TtsRunSummaryItem,
} from '@speedo/shared'
import { resolveBuiltinTtsSuitesDir, resolveTtsRunArtifactDir } from '../../config/paths.ts'
import type { SuiteSourceInput } from '../../dataset/loader.ts'
import { type AppSettingsStore, resolveGeminiCredentials } from '../../db/app-settings.ts'
import type { EvalDatabase } from '../../db/eval-db.ts'
import {
	listTtsProviderDescriptors,
	listTtsVoicesForProvider,
	probeTtsProviderConnection,
	resolveKiwyTtsBaseUrl,
	resolveTtsProviderAdapter,
} from '../../tts/adapters/registry.ts'
import {
	type LoadedTtsDatasetBundle,
	buildActiveTtsSuiteSources,
	loadTtsDatasetBundle,
	loadTtsDatasetCatalogFromSources,
	selectTtsDatasetSamples,
} from '../../tts/dataset/loader.ts'
import { analyzeTtsAudio } from '../../tts/dsp/acoustic-analyzer.ts'
import { aggregateTtsRunSlices } from '../../tts/dsp/run-aggregator.ts'
import {
	executeTtsEvaluationRun,
	rescoreAllTtsRuns,
	rescoreTtsRun,
} from '../../tts/harness/runner.ts'
import { type TtsAudioJudgePolicy, judgeTtsRunAudio } from '../../tts/judge/audio-llm-judge.ts'
import { compareTtsRuns, runPairwiseComparisonForRuns } from '../../tts/judge/pairwise-compare.ts'
import {
	errorResponse,
	isSafeSegment,
	jsonResponse,
	readOptionalJson,
	serveWavWithRange,
} from '../http-helpers.ts'

export interface TtsRouteHandlerOptions {
	dataDir: string
	evalDb: EvalDatabase
	settingsStore: AppSettingsStore
	builtinTtsSuitesDir?: string | null
	extraTtsSuitePaths?: string[]
	mockEnabled: boolean
	fetchImpl?: typeof globalThis.fetch
	larkyConfigPath?: string
	magpieProvidersPath?: string
	invalidateAllCaches?: () => void
}

export interface TtsRouteHandler {
	handle: (req: Request, pathname: string) => Promise<Response | null>
	waitForActiveJob: () => Promise<void>
	close: () => void
}

export function createTtsRouteHandler(options: TtsRouteHandlerOptions): TtsRouteHandler {
	const ttsRoot = join(options.dataDir, 'tts')
	const ttsRunsRoot = join(ttsRoot, 'runs')
	const ttsPlaygroundRoot = join(ttsRoot, 'playground')
	const ttsAnchorsRoot = join(ttsRoot, 'anchors')
	mkdirSync(ttsRunsRoot, { recursive: true })
	mkdirSync(ttsPlaygroundRoot, { recursive: true })
	mkdirSync(ttsAnchorsRoot, { recursive: true })

	const builtinTtsSuitesDir = resolveBuiltinTtsSuitesDir(process.env, options.builtinTtsSuitesDir)
	const extraTtsSuitePaths = options.extraTtsSuitePaths ?? []

	const getSources = (): SuiteSourceInput[] =>
		buildActiveTtsSuiteSources({
			builtinTtsSuitesDir,
			configuredSources: options.settingsStore.get().suiteSources,
			envTtsSuitePaths: extraTtsSuitePaths,
		})

	const getBundle = (datasetId: string): LoadedTtsDatasetBundle =>
		loadTtsDatasetBundle(getSources(), datasetId)

	const sseListeners = new Set<(ev: TtsRunStreamSseEvent) => void>()
	const activeCleanups = new Set<() => void>()
	let activeRun: TtsActiveRunSnapshot | null = null
	let activeJobPromise: Promise<void> | null = null

	const broadcast = (ev: TtsRunStreamSseEvent) => {
		for (const listener of sseListeners) {
			listener(ev)
		}
	}

	const listAnchors = (): TtsAnchorItem[] => {
		if (!existsSync(ttsAnchorsRoot)) return []
		return readdirSync(ttsAnchorsRoot)
			.filter((name) => name.toLowerCase().endsWith('.wav') && isSafeSegment(name))
			.sort()
			.map((filename) => ({
				filename,
				sizeBytes: statSync(join(ttsAnchorsRoot, filename)).size,
			}))
	}

	const buildRunSummaries = (datasetId?: string): TtsRunSummaryItem[] => {
		return options.evalDb.tts.listRuns(datasetId).map((run) => {
			const slices = options.evalDb.tts.listRunSliceAggregates(run.runId)
			return {
				run,
				overall: slices.find((s) => s.sliceKey === 'ALL') ?? null,
				slices,
			}
		})
	}

	const reaggregateRunWithHumanRatings = (runId: string) => {
		const run = options.evalDb.tts.getRun(runId)
		if (!run) return null
		const bundle = getBundle(run.datasetId)
		const { samples } = selectTtsDatasetSamples(bundle, run.selector)
		const sampleById = new Map(samples.map((s) => [s.sampleId, s]))
		const scores = options.evalDb.tts.listSampleScores(runId)
		const humanRatings = options.evalDb.tts.listHumanRatingsForRun(runId)
		const agg = aggregateTtsRunSlices(
			runId,
			scores,
			(sid) => {
				const s = sampleById.get(sid)
				return s ? [`slice:${s.slice}`, `lang:${s.language}`, `speakers:${s.expectedSpeakers}`] : []
			},
			humanRatings,
		)
		options.evalDb.tts.replaceRunSliceAggregates(runId, agg.slices)
		return agg.slices
	}

	const registryOpts = () => ({
		env: process.env,
		fetchImpl: options.fetchImpl,
		larkyConfigPath: options.larkyConfigPath,
		magpieProvidersPath: options.magpieProvidersPath,
	})

	const handle = async (req: Request, pathname: string): Promise<Response | null> => {
		if (!pathname.startsWith('/api/tts')) return null

		if (req.method === 'GET' && pathname === '/api/tts/overview') {
			const settings = options.settingsStore.get()
			const multi = loadTtsDatasetCatalogFromSources(getSources())
			const baseProviders = listTtsProviderDescriptors(
				settings,
				options.mockEnabled,
				registryOpts(),
			)
			const providers = options.mockEnabled
				? baseProviders
				: await Promise.all(
						baseProviders.map(async (p) => {
							if (p.adapterKind !== 'kiwy-tts' || p.voices.length > 0) return p
							try {
								const voices = await listTtsVoicesForProvider(
									p.providerId,
									settings,
									false,
									registryOpts(),
									AbortSignal.timeout(1500),
								)
								return voices.length > 0 ? { ...p, voices } : p
							} catch {
								return p
							}
						}),
					)
			const overview: TtsOverviewResponse = {
				datasets: multi.catalog.datasets,
				suiteSources: multi.statuses,
				providers,
				runs: buildRunSummaries(),
				playgroundSessions: options.evalDb.tts.listPlaygroundSessions(30),
				excludedRunIds: options.evalDb.tts.listExcludedRunIds(),
				abVotesCount: options.evalDb.tts.listAbVotes().length,
				anchors: listAnchors(),
				activeRun,
			}
			return jsonResponse(overview, 200, req)
		}

		if (req.method === 'GET' && pathname === '/api/tts/datasets') {
			const multi = loadTtsDatasetCatalogFromSources(getSources())
			return jsonResponse(
				{ datasets: multi.catalog.datasets, suiteSources: multi.statuses },
				200,
				req,
			)
		}

		if (req.method === 'POST' && pathname === '/api/tts/datasets/preview-selector') {
			const selector = (await req.json()) as TtsRunSelector
			const bundle = getBundle(selector.datasetId)
			const { samples, selectedSamplesSha256 } = selectTtsDatasetSamples(bundle, selector)
			const sliceCounts: Record<string, number> = {}
			const languageCounts: Record<string, number> = {}
			for (const s of samples) {
				sliceCounts[s.slice] = (sliceCounts[s.slice] ?? 0) + 1
				languageCounts[s.language] = (languageCounts[s.language] ?? 0) + 1
			}
			return jsonResponse({
				matchedCount: samples.length,
				selectedSamplesSha256,
				sliceCounts,
				languageCounts,
				sampleIds: samples.map((s) => s.sampleId),
			})
		}

		const dsMatch = /^\/api\/tts\/datasets\/([^/]+)$/.exec(pathname)
		if (req.method === 'GET' && dsMatch?.[1]) {
			const datasetId = decodeURIComponent(dsMatch[1])
			if (!isSafeSegment(datasetId)) return errorResponse('Invalid datasetId', 400)
			const bundle = getBundle(datasetId)
			const unique = <T>(arr: T[]) => [...new Set(arr)].sort()
			const detail: TtsDatasetDetailResponse = {
				card: bundle.card,
				samples: bundle.samples,
				facets: {
					slices: unique(bundle.samples.map((s) => s.slice)),
					languages: unique(bundle.samples.map((s) => s.language)),
					expectedSpeakers: unique(bundle.samples.map((s) => s.expectedSpeakers)),
				},
			}
			return jsonResponse(detail, 200, req)
		}

		if (pathname === '/api/tts/suite-sources') {
			if (req.method === 'GET') {
				const multi = loadTtsDatasetCatalogFromSources(getSources())
				return jsonResponse({ suiteSources: multi.statuses, datasets: multi.catalog.datasets })
			}
			if (req.method === 'POST') {
				const body = (await req.json()) as { path?: unknown; label?: unknown }
				const rawPath = typeof body.path === 'string' ? body.path.trim() : ''
				if (!rawPath) return errorResponse('path is required', 400)
				const added = options.settingsStore.addSuiteSource(
					rawPath,
					typeof body.label === 'string' ? body.label : undefined,
				)
				options.invalidateAllCaches?.()
				const multi = loadTtsDatasetCatalogFromSources(getSources())
				return jsonResponse(
					{ source: added, suiteSources: multi.statuses, datasets: multi.catalog.datasets },
					201,
				)
			}
		}

		if (req.method === 'POST' && pathname === '/api/tts/suite-sources/reload') {
			options.invalidateAllCaches?.()
			const multi = loadTtsDatasetCatalogFromSources(getSources())
			return jsonResponse({ suiteSources: multi.statuses, datasets: multi.catalog.datasets })
		}

		const srcMatch = /^\/api\/tts\/suite-sources\/([^/]+)$/.exec(pathname)
		if (srcMatch?.[1]) {
			const sourceId = decodeURIComponent(srcMatch[1])
			if (sourceId.startsWith('builtin')) {
				return errorResponse('Built-in suite source cannot be modified or removed', 400)
			}
			if (req.method === 'PATCH') {
				const body = await readOptionalJson<{ enabled?: unknown; label?: unknown }>(req)
				const updated = options.settingsStore.updateSuiteSource(sourceId, {
					...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
					...(typeof body.label === 'string' ? { label: body.label } : {}),
				})
				if (!updated) return errorResponse('Suite source not found', 404)
				options.invalidateAllCaches?.()
				const multi = loadTtsDatasetCatalogFromSources(getSources())
				return jsonResponse({
					source: updated,
					suiteSources: multi.statuses,
					datasets: multi.catalog.datasets,
				})
			}
			if (req.method === 'DELETE') {
				const ok = options.settingsStore.removeSuiteSource(sourceId)
				if (!ok) return errorResponse('Suite source not found', 404)
				options.invalidateAllCaches?.()
				const multi = loadTtsDatasetCatalogFromSources(getSources())
				return jsonResponse({
					deleted: true,
					suiteSources: multi.statuses,
					datasets: multi.catalog.datasets,
				})
			}
		}

		if (req.method === 'GET' && pathname === '/api/tts/providers') {
			const providers = listTtsProviderDescriptors(
				options.settingsStore.get(),
				options.mockEnabled,
				registryOpts(),
			)
			return jsonResponse({ providers }, 200, req)
		}

		const probeMatch = /^\/api\/tts\/providers\/([^/]+)\/probe$/.exec(pathname)
		if (req.method === 'POST' && probeMatch?.[1]) {
			const providerId = decodeURIComponent(probeMatch[1])
			const result = await probeTtsProviderConnection(
				providerId,
				options.settingsStore.get(),
				options.mockEnabled,
				registryOpts(),
			)
			return jsonResponse(result)
		}

		if (req.method === 'GET' && pathname === '/api/tts/voices') {
			const url = new URL(req.url)
			const providerId = url.searchParams.get('provider') || 'kiwy-fish-s2-pro'
			const voices = await listTtsVoicesForProvider(
				providerId,
				options.settingsStore.get(),
				options.mockEnabled,
				registryOpts(),
			)
			return jsonResponse({ providerId, voices }, 200, req)
		}

		if (req.method === 'GET' && pathname === '/api/tts/playground') {
			return jsonResponse({ sessions: options.evalDb.tts.listPlaygroundSessions(50) }, 200, req)
		}

		if (req.method === 'POST' && pathname === '/api/tts/playground/run') {
			const body = (await req.json()) as {
				title?: string
				promptText?: string
				language?: string
				instruct?: string
				targets?: Array<{ providerId: string; voiceId: string; mode?: TtsMode }>
			}
			const promptText = body.promptText?.trim() ?? ''
			const targets = Array.isArray(body.targets) ? body.targets : []
			if (!promptText || targets.length === 0) {
				return errorResponse('promptText and at least one target are required', 400)
			}
			const sessionId = `ttsp_${Date.now()}_${randomBytes(3).toString('hex')}`
			const sessionDir = join(ttsPlaygroundRoot, sessionId)
			mkdirSync(sessionDir, { recursive: true })
			const settings = options.settingsStore.get()
			const language = body.language?.trim() || 'zh-en'
			const outputs: TtsPlaygroundOutputItem[] = []

			for (let idx = 0; idx < targets.length; idx++) {
				const t = targets[idx]
				if (!t) continue
				const targetKey = `t${idx}_${t.providerId.replace(/[^A-Za-z0-9._-]/g, '_')}`
				const mode: TtsMode = t.mode ?? 'sync'
				try {
					const adapter = resolveTtsProviderAdapter(
						t.providerId,
						settings,
						options.mockEnabled,
						registryOpts(),
					)
					const res = await adapter.synthesize(
						{
							sampleId: `${sessionId}_${targetKey}`,
							text: promptText,
							language,
							voiceId: t.voiceId,
							...(body.instruct ? { instruct: body.instruct } : {}),
						},
						{ mode, kiwyPreset: 'raw' },
						AbortSignal.timeout(120_000),
					)
					const audioRelPath = `${targetKey}.wav`
					writeFileSync(join(sessionDir, audioRelPath), res.wavBytes)
					const acoustic = analyzeTtsAudio(res.wavBytes, { text: promptText })
					outputs.push({
						targetKey,
						providerId: t.providerId,
						voiceId: t.voiceId,
						mode,
						callStatus: 'ok',
						audioRelPath,
						sampleRate: res.sampleRate,
						durationMs: res.durationMs,
						ttfaMs: res.ttfaMs,
						wallElapsedMs: res.wallElapsedMs,
						acoustic,
					})
				} catch (err) {
					outputs.push({
						targetKey,
						providerId: t.providerId,
						voiceId: t.voiceId,
						mode,
						callStatus: 'error',
						errorMessage: err instanceof Error ? err.message : String(err),
					})
				}
			}

			const session: TtsPlaygroundSessionRecord = {
				sessionId,
				title: body.title?.trim() || promptText.slice(0, 48),
				promptText,
				language,
				instruct: body.instruct?.trim() || null,
				outputs,
				createdAt: new Date().toISOString(),
			}
			options.evalDb.tts.insertPlaygroundSession(session)
			return jsonResponse({ session }, 201)
		}

		if (req.method === 'GET' || req.method === 'HEAD') {
			const playAudio = /^\/api\/tts\/playground\/([^/]+)\/audio\/([^/]+)$/.exec(pathname)
			if (playAudio?.[1] && playAudio[2]) {
				const sessionId = decodeURIComponent(playAudio[1])
				const targetKey = decodeURIComponent(playAudio[2])
				if (!isSafeSegment(sessionId) || !isSafeSegment(targetKey)) {
					return errorResponse('Invalid sessionId or targetKey', 400)
				}
				const fileName = targetKey.endsWith('.wav') ? targetKey : `${targetKey}.wav`
				const filePath = resolve(ttsPlaygroundRoot, sessionId, fileName)
				if (!filePath.startsWith(`${resolve(ttsPlaygroundRoot)}${sep}`)) {
					return errorResponse('Forbidden audio path', 403)
				}
				return serveWavWithRange(req, filePath)
			}

			const anchorAudio = /^\/api\/tts\/anchors\/([^/]+)$/.exec(pathname)
			if (anchorAudio?.[1]) {
				const filename = decodeURIComponent(anchorAudio[1])
				if (!isSafeSegment(filename)) return errorResponse('Invalid filename', 400)
				const filePath = resolve(ttsAnchorsRoot, filename)
				if (!filePath.startsWith(`${resolve(ttsAnchorsRoot)}${sep}`)) {
					return errorResponse('Forbidden anchor path', 403)
				}
				return serveWavWithRange(req, filePath)
			}
		}

		if (req.method === 'GET' && pathname === '/api/tts/anchors') {
			return jsonResponse({ anchors: listAnchors() })
		}

		if (req.method === 'GET' && pathname === '/api/tts/runs/events') {
			let cleanup: (() => void) | null = null
			const stream = new ReadableStream({
				start(controller) {
					const encoder = new TextEncoder()
					const writeEvent = (ev: TtsRunStreamSseEvent) => {
						try {
							controller.enqueue(
								encoder.encode(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`),
							)
						} catch {
							// Ignore closed stream writes
						}
					}
					sseListeners.add(writeEvent)
					writeEvent({ type: 'tts_snapshot', activeRun })
					const ping = setInterval(() => {
						try {
							controller.enqueue(encoder.encode(': keepalive\n\n'))
						} catch {
							// Ignore
						}
					}, 15_000)
					const doCleanup = () => {
						clearInterval(ping)
						sseListeners.delete(writeEvent)
						activeCleanups.delete(doCleanup)
					}
					cleanup = doCleanup
					activeCleanups.add(doCleanup)
					req.signal.addEventListener('abort', () => cleanup?.())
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

		if (pathname === '/api/tts/runs') {
			if (req.method === 'GET') {
				const url = new URL(req.url)
				const datasetId = url.searchParams.get('datasetId') ?? undefined
				return jsonResponse({ runs: buildRunSummaries(datasetId) }, 200, req)
			}
			if (req.method === 'POST') {
				if (activeRun || activeJobPromise) {
					return errorResponse(
						`Another TTS run (${activeRun?.runId ?? 'queued'}) is currently running`,
						409,
					)
				}
				// Acquire run lock synchronously before awaiting request JSON to prevent race conditions
				activeRun = {
					runId: 'pending',
					datasetId: '',
					providerId: '',
					voiceId: '',
					mode: 'sync',
					completed: 0,
					total: 0,
					startedAt: new Date().toISOString(),
					recentItems: [],
				}
				try {
					const body = (await req.json()) as {
						providerId: string
						voiceId: string
						mode?: TtsMode
						selector: TtsRunSelector
						repeatCount?: number
						concurrency?: number
						dualStt?: boolean
						skipStt?: boolean
					}
					const bundle = getBundle(body.selector.datasetId)
					const { samples } = selectTtsDatasetSamples(bundle, body.selector)
					if (samples.length === 0) {
						activeRun = null
						return errorResponse('TTS selector matched 0 samples', 400)
					}
					const settings = options.settingsStore.get()
					const adapter = resolveTtsProviderAdapter(
						body.providerId,
						settings,
						options.mockEnabled,
						registryOpts(),
					)
					const repeatCount = Math.max(1, Math.min(5, Math.floor(body.repeatCount ?? 1)))
					const totalTasks = samples.length * repeatCount
					const startedAt = new Date().toISOString()
					const mode: TtsMode = body.mode ?? 'sync'

					activeRun = {
						runId: 'pending',
						datasetId: bundle.card.datasetId,
						providerId: body.providerId,
						voiceId: body.voiceId,
						mode,
						completed: 0,
						total: totalTasks,
						startedAt,
						recentItems: [],
					}

					let jobPromise: Promise<void> | null = null
					jobPromise = (async () => {
						try {
							const res = await executeTtsEvaluationRun({
								evalDb: options.evalDb,
								ttsSuiteSources: getSources(),
								ttsRunsRoot,
								adapter,
								selector: body.selector,
								voiceId: body.voiceId,
								mode,
								repeatCount,
								concurrency: body.concurrency,
								dualStt: body.dualStt,
								skipStt: body.skipStt,
								kiwyBaseUrl: resolveKiwyTtsBaseUrl(settings),
								mockEnabled: options.mockEnabled,
								fetchImpl: options.fetchImpl,
								onRunCreated: (run) => {
									activeRun = {
										runId: run.runId,
										datasetId: run.datasetId,
										providerId: run.providerId,
										voiceId: run.voiceId,
										mode: run.mode,
										completed: 0,
										total: totalTasks,
										startedAt,
										recentItems: [],
									}
									broadcast({ type: 'tts_run_started', run, totalTasks })
								},
								onSampleCompleted: (ev) => {
									const feedItem: TtsActiveRunFeedItem = {
										sampleId: ev.score.sampleId,
										repeatIndex: ev.score.repeatIndex,
										callStatus: ev.score.callStatus,
										lufsIntegrated: ev.score.lufsIntegrated,
										snrDb: ev.score.snrDb,
										sttNormMer: ev.score.sttNormMer,
										defectFlags: ev.score.defectFlags,
									}
									if (activeRun) {
										activeRun = {
											...activeRun,
											completed: ev.completed,
											total: ev.total,
											recentItems: [feedItem, ...activeRun.recentItems].slice(0, 12),
										}
									}
									broadcast({
										type: 'tts_sample_progress',
										runId: ev.runId,
										completed: ev.completed,
										total: ev.total,
										item: feedItem,
									})
								},
							})
							const overall = res.slices.find((s) => s.sliceKey === 'ALL') ?? null
							activeRun = null
							broadcast({ type: 'tts_run_completed', run: res.run, overall })
						} finally {
							activeRun = null
							if (activeJobPromise === jobPromise) {
								activeJobPromise = null
							}
						}
					})()
					activeJobPromise = jobPromise

					return jsonResponse(
						{
							accepted: true,
							datasetId: bundle.card.datasetId,
							selectedSampleCount: samples.length,
							totalTasks,
						},
						202,
					)
				} catch (err) {
					activeRun = null
					throw err
				}
			}
		}

		if (req.method === 'POST' && pathname === '/api/tts/runs/rescore') {
			const body = await readOptionalJson<{ runId?: string; all?: boolean }>(req)
			const sources = getSources()
			if (body.all) {
				const results = rescoreAllTtsRuns({
					evalDb: options.evalDb,
					ttsSuiteSources: sources,
					ttsRunsRoot,
				})
				return jsonResponse({
					rescoredCount: results.length,
					runIds: results.map((r) => r.run.runId),
				})
			}
			if (!body.runId) return errorResponse('runId or all=true is required', 400)
			const rescored = rescoreTtsRun({
				evalDb: options.evalDb,
				ttsSuiteSources: sources,
				ttsRunsRoot,
				runId: body.runId,
			})
			return jsonResponse({ rescoredCount: 1, run: rescored.run, slices: rescored.slices })
		}

		const runDetailMatch = /^\/api\/tts\/runs\/([^/]+)$/.exec(pathname)
		if (req.method === 'GET' && runDetailMatch?.[1]) {
			const runId = decodeURIComponent(runDetailMatch[1])
			if (!isSafeSegment(runId)) return errorResponse('Invalid runId', 400)
			const run = options.evalDb.tts.getRun(runId)
			if (!run) return errorResponse('TTS run not found', 404)
			const bundle = getBundle(run.datasetId)
			const detail: TtsRunDetailResponse = {
				run,
				slices: options.evalDb.tts.listRunSliceAggregates(runId),
				scores: options.evalDb.tts.listSampleScores(runId),
				humanRatings: options.evalDb.tts.listHumanRatingsForRun(runId),
				samples: selectTtsDatasetSamples(bundle, run.selector).samples,
			}
			return jsonResponse(detail, 200, req)
		}

		const runSamplesMatch = /^\/api\/tts\/runs\/([^/]+)\/samples$/.exec(pathname)
		if (req.method === 'GET' && runSamplesMatch?.[1]) {
			const runId = decodeURIComponent(runSamplesMatch[1])
			if (!isSafeSegment(runId)) return errorResponse('Invalid runId', 400)
			const run = options.evalDb.tts.getRun(runId)
			if (!run) return errorResponse('TTS run not found', 404)
			return jsonResponse({ scores: options.evalDb.tts.listSampleScores(runId) }, 200, req)
		}

		const sampleAudioMatch = /^\/api\/tts\/runs\/([^/]+)\/samples\/([^/]+)\/audio$/.exec(pathname)
		if (
			(req.method === 'GET' || req.method === 'HEAD') &&
			sampleAudioMatch?.[1] &&
			sampleAudioMatch[2]
		) {
			const runId = decodeURIComponent(sampleAudioMatch[1])
			const sampleId = decodeURIComponent(sampleAudioMatch[2])
			if (!isSafeSegment(runId) || !isSafeSegment(sampleId)) {
				return errorResponse('Invalid runId or sampleId', 400)
			}
			const run = options.evalDb.tts.getRun(runId)
			if (!run) return errorResponse('TTS run not found', 404)
			const repeatIndex = Math.max(
				0,
				Number.parseInt(new URL(req.url).searchParams.get('repeat') ?? '0', 10) || 0,
			)
			const score = options.evalDb.tts.getSampleScore(runId, sampleId, repeatIndex)
			if (!score?.audioRelPath) return errorResponse('Audio not available for sample', 404)
			const artifactDir = resolveTtsRunArtifactDir(run.artifactDir, ttsRunsRoot, runId)
			const filePath = resolve(artifactDir, score.audioRelPath)
			if (!filePath.startsWith(`${resolve(artifactDir)}${sep}`)) {
				return errorResponse('Forbidden audio path', 403)
			}
			return serveWavWithRange(req, filePath)
		}

		const humanRatingMatch = /^\/api\/tts\/runs\/([^/]+)\/samples\/([^/]+)\/human-rating$/.exec(
			pathname,
		)
		if (humanRatingMatch?.[1] && humanRatingMatch[2]) {
			const runId = decodeURIComponent(humanRatingMatch[1])
			const sampleId = decodeURIComponent(humanRatingMatch[2])
			if (!isSafeSegment(runId) || !isSafeSegment(sampleId)) {
				return errorResponse('Invalid runId or sampleId', 400)
			}
			const run = options.evalDb.tts.getRun(runId)
			if (!run) return errorResponse('TTS run not found', 404)

			if (req.method === 'PUT') {
				const body = (await req.json()) as {
					repeatIndex?: number
					score05?: number
					defectTags?: TtsHumanDefectTag[]
					note?: string | null
				}
				const score05 = Number(body.score05)
				if (!Number.isFinite(score05) || score05 < 0 || score05 > 5) {
					return errorResponse('score05 must be a number in [0, 5]', 400)
				}
				const repeatIndex = Math.max(0, Math.floor(body.repeatIndex ?? 0))
				const rating = {
					runId,
					sampleId,
					repeatIndex,
					score05,
					defectTags: Array.isArray(body.defectTags) ? body.defectTags : [],
					note: typeof body.note === 'string' ? body.note : null,
					ratedAt: new Date().toISOString(),
				}
				options.evalDb.tts.upsertHumanRating(rating)
				const slices = reaggregateRunWithHumanRatings(runId)
				return jsonResponse({ rating, slices })
			}

			if (req.method === 'DELETE') {
				const repeatIndex = Math.max(
					0,
					Number.parseInt(new URL(req.url).searchParams.get('repeat') ?? '0', 10) || 0,
				)
				const deleted = options.evalDb.tts.deleteHumanRating(runId, sampleId, repeatIndex)
				const slices = reaggregateRunWithHumanRatings(runId)
				return jsonResponse({ deleted, slices })
			}
		}

		const sampleDetailMatch = /^\/api\/tts\/runs\/([^/]+)\/samples\/([^/]+)$/.exec(pathname)
		if (req.method === 'GET' && sampleDetailMatch?.[1] && sampleDetailMatch[2]) {
			const runId = decodeURIComponent(sampleDetailMatch[1])
			const sampleId = decodeURIComponent(sampleDetailMatch[2])
			if (!isSafeSegment(runId) || !isSafeSegment(sampleId)) {
				return errorResponse('Invalid runId or sampleId', 400)
			}
			const repeatIndex = Math.max(
				0,
				Number.parseInt(new URL(req.url).searchParams.get('repeat') ?? '0', 10) || 0,
			)
			const score = options.evalDb.tts.getSampleScore(runId, sampleId, repeatIndex)
			if (!score) return errorResponse('Sample score not found', 404)
			const humanRating = options.evalDb.tts.getHumanRating(runId, sampleId, repeatIndex)
			return jsonResponse({ score, humanRating }, 200, req)
		}

		const traceMatch = /^\/api\/tts\/runs\/([^/]+)\/traces\/([^/]+)$/.exec(pathname)
		if (req.method === 'GET' && traceMatch?.[1] && traceMatch[2]) {
			const runId = decodeURIComponent(traceMatch[1])
			const sampleId = decodeURIComponent(traceMatch[2])
			if (!isSafeSegment(runId) || !isSafeSegment(sampleId)) {
				return errorResponse('Invalid runId or sampleId', 400)
			}
			const run = options.evalDb.tts.getRun(runId)
			if (!run) return errorResponse('TTS run not found', 404)
			const repeatIndex = Math.max(
				0,
				Number.parseInt(new URL(req.url).searchParams.get('repeat') ?? '0', 10) || 0,
			)
			const artifactDir = resolveTtsRunArtifactDir(run.artifactDir, ttsRunsRoot, runId)
			const tracePath = join(artifactDir, 'traces', `${sampleId}__r${repeatIndex}.tts.json`)
			if (!existsSync(tracePath)) return errorResponse('Trace not found', 404)
			return jsonResponse(JSON.parse(readFileSync(tracePath, 'utf8')), 200, req)
		}

		const excludeMatch = /^\/api\/tts\/runs\/([^/]+)\/exclude$/.exec(pathname)
		if (req.method === 'PUT' && excludeMatch?.[1]) {
			const runId = decodeURIComponent(excludeMatch[1])
			if (!isSafeSegment(runId)) return errorResponse('Invalid runId', 400)
			if (!options.evalDb.tts.getRun(runId)) return errorResponse('TTS run not found', 404)
			const body = await readOptionalJson<{ excluded?: unknown }>(req)
			const excludedRunIds = options.evalDb.tts.setRunExcluded(runId, Boolean(body.excluded))
			return jsonResponse({ excludedRunIds })
		}

		const judgeMatch = /^\/api\/tts\/runs\/([^/]+)\/audio-judge$/.exec(pathname)
		if (req.method === 'POST' && judgeMatch?.[1]) {
			const runId = decodeURIComponent(judgeMatch[1])
			if (!isSafeSegment(runId)) return errorResponse('Invalid runId', 400)
			const body = await readOptionalJson<{
				policy?: TtsAudioJudgePolicy
				includeDiarization?: boolean
			}>(req)
			const settings = options.settingsStore.get()
			const gemini = resolveGeminiCredentials(settings, process.env, options.magpieProvidersPath)
			const result = await judgeTtsRunAudio({
				evalDb: options.evalDb,
				ttsSuiteSources: getSources(),
				ttsRunsRoot,
				runId,
				policy: body.policy ?? 'dual',
				kiwyBaseUrl: resolveKiwyTtsBaseUrl(settings),
				geminiApiKey: gemini.apiKey,
				geminiBaseUrl: gemini.baseUrl,
				geminiModel: settings.gemini.flashModel,
				includeDiarization: body.includeDiarization,
				mockEnabled: options.mockEnabled,
				fetchImpl: options.fetchImpl,
			})
			broadcast({
				type: 'tts_judge_completed',
				runId,
				judgedCount: result.judgedCount,
				overall: result.slices.find((s) => s.sliceKey === 'ALL') ?? null,
			})
			return jsonResponse(result)
		}

		if (pathname === '/api/tts/ab-votes') {
			if (req.method === 'GET') {
				const url = new URL(req.url)
				const datasetId = url.searchParams.get('datasetId') ?? undefined
				const source = (url.searchParams.get('source') ?? undefined) as
					| TtsAbVoteRecord['source']
					| undefined
				return jsonResponse(
					{ votes: options.evalDb.tts.listAbVotes({ datasetId, source }) },
					200,
					req,
				)
			}
			if (req.method === 'POST') {
				const body = (await req.json()) as {
					datasetId?: string
					sampleId?: string
					runAId?: string
					runBId?: string
					winner?: TtsAbVoteRecord['winner']
					source?: TtsAbVoteRecord['source']
					loudnessMatched?: boolean
					note?: string | null
				}
				if (!body.datasetId || !body.sampleId || !body.runAId || !body.runBId || !body.winner) {
					return errorResponse('datasetId, sampleId, runAId, runBId, and winner are required', 400)
				}
				const vote: TtsAbVoteRecord = {
					voteId: `ab_${randomBytes(6).toString('hex')}`,
					datasetId: body.datasetId,
					sampleId: body.sampleId,
					runAId: body.runAId,
					runBId: body.runBId,
					winner: body.winner,
					source: body.source ?? 'human',
					loudnessMatched: body.loudnessMatched ?? true,
					note: typeof body.note === 'string' ? body.note : null,
					createdAt: new Date().toISOString(),
				}
				options.evalDb.tts.insertAbVote(vote)
				return jsonResponse({ vote }, 201)
			}
		}

		if (req.method === 'POST' && pathname === '/api/tts/compare') {
			const body = (await req.json()) as {
				baselineRunId?: string
				candidateRunId?: string
				runPairwiseJudge?: boolean
				bidirectional?: boolean
			}
			if (!body.baselineRunId || !body.candidateRunId) {
				return errorResponse('baselineRunId and candidateRunId are required', 400)
			}
			const settings = options.settingsStore.get()
			const gemini = resolveGeminiCredentials(settings, process.env, options.magpieProvidersPath)
			const result = body.runPairwiseJudge
				? await runPairwiseComparisonForRuns({
						evalDb: options.evalDb,
						ttsSuiteSources: getSources(),
						ttsRunsRoot,
						baselineRunId: body.baselineRunId,
						candidateRunId: body.candidateRunId,
						geminiApiKey: gemini.apiKey,
						geminiBaseUrl: gemini.baseUrl,
						geminiModel: settings.gemini.flashModel,
						bidirectional: body.bidirectional,
						mockEnabled: options.mockEnabled,
						fetchImpl: options.fetchImpl,
					})
				: compareTtsRuns({
						evalDb: options.evalDb,
						baselineRunId: body.baselineRunId,
						candidateRunId: body.candidateRunId,
					})
			return jsonResponse(result, 200, req)
		}

		return null
	}

	return {
		handle,
		waitForActiveJob: async () => {
			if (activeJobPromise) await activeJobPromise
		},
		close: () => {
			for (const cleanup of [...activeCleanups]) {
				cleanup()
			}
		},
	}
}
