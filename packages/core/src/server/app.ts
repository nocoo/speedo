import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type {
	ActiveRunSnapshot,
	ActiveSampleProgress,
	AiEvaluationRecord,
	AuditTag,
	BatchTraceFile,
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
	PlaygroundSessionRecord,
	PlaygroundTargetResult,
	PlaygroundTargetSpec,
	RunStreamSseEvent,
	RunSummaryItem,
	SampleTracePayload,
	SelectorPreviewCaseItem,
	SelectorPreviewResponse,
	StreamTraceRecord,
} from '@speedo/shared'
import {
	listProviderDescriptors,
	probeProviderConnection,
	resolveProviderAdapter,
} from '../adapters/registry.ts'
import { normalizeAnyPcmWavTo16kMono, parseRiffPcm16MonoWav } from '../audio/wav.ts'
import {
	type LoadedDatasetBundle,
	loadDatasetBundle,
	loadDatasetCatalog,
	selectDatasetSamples,
	sha256Hex,
} from '../dataset/loader.ts'
import { AppSettingsStore } from '../db/app-settings.ts'
import { EvalDatabase } from '../db/eval-db.ts'
import { LoopLagProbe } from '../harness/loop-lag-probe.ts'
import { executeEvaluationRun, rescoreExistingRun } from '../harness/runner.ts'
import {
	type MagpieEvidenceInput,
	type StreamTraceSummary,
	buildEvaluatedTitle,
	invokeMagpieJudge,
	summarizeStreamTraceRecords,
} from '../judge/magpie-judge.ts'
import { analyzeBadCases } from '../scoring/bad-cases.ts'
import { buildCompareRunsResponse } from '../scoring/compare.ts'
import { scoreAdhocSampleText } from '../scoring/engine.ts'
import { NORMALIZER_VERSION, normalizeSpoken, tokenizeMerUnits } from '../scoring/normalizer.ts'
import { computeNormalizedErasure } from '../scoring/stream-analyzer.ts'

export interface SpeedoServerOptions {
	port?: number
	hostname?: string
	dataDir: string
	staticDir?: string
	mockProviders?: boolean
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
	evalDb: EvalDatabase
	settingsStore: AppSettingsStore
}

function isSafeSegment(value: string): boolean {
	return /^[A-Za-z0-9._-]+$/.test(value) && !value.includes('..')
}

function jsonResponse(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'no-store',
		},
	})
}

function errorResponse(message: string, status = 400): Response {
	return jsonResponse({ error: message }, status)
}

function serveWavWithRange(req: Request, audioPath: string): Response {
	if (!existsSync(audioPath)) {
		return errorResponse('Audio file not found', 404)
	}
	const stats = statSync(audioPath)
	const total = stats.size
	const rangeHeader = req.headers.get('range')

	const baseHeaders: Record<string, string> = {
		'Content-Type': 'audio/wav',
		'Accept-Ranges': 'bytes',
		'Cache-Control': 'public, max-age=3600',
	}

	if (!rangeHeader) {
		return new Response(req.method === 'HEAD' ? null : Bun.file(audioPath), {
			status: 200,
			headers: {
				...baseHeaders,
				'Content-Length': String(total),
			},
		})
	}

	const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
	if (!match) {
		return new Response(null, {
			status: 416,
			headers: { 'Content-Range': `bytes */${total}` },
		})
	}

	const rawStart = match[1] ?? ''
	const rawEnd = match[2] ?? ''
	let start = 0
	let end = total - 1

	if (rawStart === '' && rawEnd !== '') {
		const suffixLen = Number.parseInt(rawEnd, 10)
		if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
			return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } })
		}
		start = Math.max(0, total - suffixLen)
		end = total - 1
	} else if (rawStart !== '') {
		start = Number.parseInt(rawStart, 10)
		end = rawEnd !== '' ? Number.parseInt(rawEnd, 10) : total - 1
	} else {
		return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } })
	}

	if (
		!Number.isFinite(start) ||
		!Number.isFinite(end) ||
		start < 0 ||
		end >= total ||
		start > end
	) {
		return new Response(null, {
			status: 416,
			headers: { 'Content-Range': `bytes */${total}` },
		})
	}

	const chunkLength = end - start + 1
	return new Response(req.method === 'HEAD' ? null : Bun.file(audioPath).slice(start, end + 1), {
		status: 206,
		headers: {
			...baseHeaders,
			'Content-Range': `bytes ${start}-${end}/${total}`,
			'Content-Length': String(chunkLength),
		},
	})
}

export function createSpeedoRouter(options: SpeedoServerOptions): SpeedoRouterHandle {
	const dataDir = resolve(options.dataDir)
	const datasetsRoot = join(dataDir, 'datasets')
	const runsRoot = join(dataDir, 'runs')
	const playgroundRoot = join(dataDir, 'playground')
	const evaluationsRoot = join(dataDir, 'evaluations')
	mkdirSync(datasetsRoot, { recursive: true })
	mkdirSync(runsRoot, { recursive: true })
	mkdirSync(playgroundRoot, { recursive: true })
	mkdirSync(evaluationsRoot, { recursive: true })

	const settingsStore = new AppSettingsStore(join(dataDir, 'app.sqlite'))
	const evalDb = new EvalDatabase(join(dataDir, 'eval.sqlite'))
	const mockEnabled = options.mockProviders ?? process.env.SPEEDO_MOCK_PROVIDERS === '1'
	const staticDir = options.staticDir ? resolve(options.staticDir) : null

	const bundleCache = new Map<string, LoadedDatasetBundle>()
	const getBundle = (datasetId: string): LoadedDatasetBundle => {
		const fresh = loadDatasetBundle(datasetsRoot, datasetId)
		const cached = bundleCache.get(datasetId)
		if (cached && cached.card.manifestSha256 === fresh.card.manifestSha256) {
			return cached
		}
		bundleCache.set(datasetId, fresh)
		return fresh
	}

	const sseListeners = new Set<(ev: RunStreamSseEvent) => void>()
	const broadcast = (ev: RunStreamSseEvent) => {
		for (const listener of sseListeners) {
			listener(ev)
		}
	}

	let activeRun: ActiveRunSnapshot | null = null
	let activeJobPromise: Promise<void> | null = null

	const buildRunSummary = (
		run: EvalRunRecord,
		slicesMap?: Record<string, ReturnType<EvalDatabase['getSliceAggregates']>>,
	): RunSummaryItem => {
		const providers = listProviderDescriptors(settingsStore.get(), mockEnabled)
		const slices = slicesMap ? (slicesMap[run.runId] ?? []) : evalDb.getSliceAggregates(run.runId)
		const overall = slices.find((s) => s.sliceKey === 'ALL') ?? null
		return {
			run,
			provider: providers.find((p) => p.providerId === run.providerId),
			overall,
			slices,
		}
	}

	const loadEnrichedCatalog = () => {
		const catalog = loadDatasetCatalog(datasetsRoot)
		const notes = evalDb.listDatasetNotes()
		return {
			...catalog,
			datasets: catalog.datasets.map((entry) => {
				let description = entry.description
				if (!description) {
					const cardPath = join(datasetsRoot, entry.relativeDir, 'dataset.json')
					if (existsSync(cardPath)) {
						try {
							const card = JSON.parse(readFileSync(cardPath, 'utf8')) as { description?: string }
							description = card.description
						} catch {
							description = undefined
						}
					}
				}
				const noteRec = notes[entry.datasetId]
				return {
					...entry,
					...(description ? { description } : {}),
					note: noteRec?.note ?? '',
					noteUpdatedAt: noteRec?.updatedAt ?? null,
				}
			}),
		}
	}

	const buildOverview = (): OverviewResponse => {
		const settings = settingsStore.get()
		const catalog = loadEnrichedCatalog()
		const providers = listProviderDescriptors(settings, mockEnabled)
		const runs = evalDb.listRuns()
		const slicesByRun = evalDb.listSliceAggregatesForAllRuns()
		return {
			datasets: catalog.datasets,
			providers,
			runs: runs.map((r) => buildRunSummary(r, slicesByRun)),
			groups: evalDb.listGroups(),
			aiEvaluations: evalDb.listAiEvaluations(),
			playgroundSessions: evalDb.listPlaygroundSessions(40),
			normalizerVersion: NORMALIZER_VERSION,
			activeRun,
			excludedRunIds: evalDb.listExcludedRunIds(),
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
			activeRun = { ...activeRun, loopLagP99Ms: snap.p99Ms }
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
							datasetsRoot,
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
								activeRun = {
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
								}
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
									activeRun = {
										...activeRun,
										activeSamples: [
											...activeRun.activeSamples.filter((s) => s.sampleId !== entry.sampleId),
											entry,
										].sort((a, b) => a.orderIndex - b.orderIndex),
									}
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
									activeRun = {
										...activeRun,
										completed: ev.index,
										activeSamples: activeRun.activeSamples.filter(
											(s) => s.sampleId !== ev.sample.sampleId,
										),
										recentFeed,
										groupSteps: groupSteps.map((s) => ({ ...s })),
									}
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
							activeRun = {
								...activeRun,
								activeSamples: [],
								groupSteps: groupSteps.map((s) => ({ ...s })),
							}
						}
						broadcast({
							type: 'run_completed',
							runId: res.run.runId,
							groupId: group?.groupId ?? null,
							status: res.run.status,
							summary: buildRunSummary(res.run),
						})
					} catch (err) {
						failedAny = true
						const failedStep = groupSteps[stepIndex]
						if (failedStep) {
							groupSteps[stepIndex] = { ...failedStep, status: 'failed' }
						}
						if (activeRun) {
							activeRun = {
								...activeRun,
								activeSamples: [],
								groupSteps: groupSteps.map((s) => ({ ...s })),
							}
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
				}
			} finally {
				clearInterval(lagInterval)
				probe.stop()
				activeRun = null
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
					version: '0.1.0',
					normalizerVersion: NORMALIZER_VERSION,
					activeRun,
				})
			}

			if (req.method === 'GET' && pathname === '/api/overview') {
				return jsonResponse(buildOverview())
			}

			if (req.method === 'GET' && pathname === '/api/datasets') {
				return jsonResponse(loadEnrichedCatalog())
			}

			const datasetNoteMatch = /^\/api\/datasets\/([^/]+)\/note$/.exec(pathname)
			if (req.method === 'PUT' && datasetNoteMatch?.[1]) {
				const datasetId = decodeURIComponent(datasetNoteMatch[1])
				if (!isSafeSegment(datasetId)) return errorResponse('Invalid datasetId', 400)
				const exists = loadDatasetCatalog(datasetsRoot).datasets.some(
					(d) => d.datasetId === datasetId,
				)
				if (!exists) return errorResponse(`Dataset '${datasetId}' not found`, 404)
				const body = (await req.json()) as { note?: unknown }
				const saved = evalDb.upsertDatasetNote(datasetId, String(body.note ?? ''))
				return jsonResponse(saved)
			}

			const datasetMatch = /^\/api\/datasets\/([^/]+)$/.exec(pathname)
			if (req.method === 'GET' && datasetMatch?.[1]) {
				const datasetId = decodeURIComponent(datasetMatch[1])
				if (!isSafeSegment(datasetId)) return errorResponse('Invalid datasetId', 400)
				const bundle = getBundle(datasetId)
				const unique = <T>(vals: T[]) => [...new Set(vals)].sort()
				const detail: DatasetDetailResponse = {
					card: bundle.card,
					facets: {
						tiers: unique(bundle.samples.map((s) => s.tier)),
						slices: unique(bundle.samples.map((s) => s.tags.slice)),
						subslices: unique(bundle.samples.map((s) => s.tags.subslice)),
						languages: unique(bundle.samples.map((s) => s.groundTruth.language)),
						domains: unique(bundle.samples.map((s) => s.tags.domain)),
						acoustics: unique(bundle.samples.map((s) => s.tags.acoustic)),
						phenomena: unique(bundle.samples.flatMap((s) => s.tags.phenomena)),
					},
					samples: bundle.samples,
				}
				return jsonResponse(detail)
			}

			if (req.method === 'POST' && pathname === '/api/datasets/preview-selector') {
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
				const audioMatch = /^\/api\/datasets\/([^/]+)\/audio\/([^/]+)$/.exec(pathname)
				if (audioMatch?.[1] && audioMatch[2]) {
					const datasetId = decodeURIComponent(audioMatch[1])
					const sampleId = decodeURIComponent(audioMatch[2])
					if (!isSafeSegment(datasetId) || !isSafeSegment(sampleId)) {
						return errorResponse('Invalid datasetId or sampleId', 400)
					}
					const bundle = getBundle(datasetId)
					const sample = bundle.samples.find((s) => s.sampleId === sampleId)
					if (!sample) return errorResponse('Sample not found', 404)
					const audioPath = resolve(bundle.datasetDir, sample.audio.relativePath)
					const safePrefix = `${resolve(datasetsRoot)}${sep}`
					if (!audioPath.startsWith(safePrefix)) {
						return errorResponse('Forbidden audio path', 403)
					}
					return serveWavWithRange(req, audioPath)
				}

				const playAudioMatch = /^\/api\/playground\/([^/]+)\/audio$/.exec(pathname)
				if (playAudioMatch?.[1]) {
					const sessionId = decodeURIComponent(playAudioMatch[1])
					if (!isSafeSegment(sessionId)) return errorResponse('Invalid sessionId', 400)
					const found = evalDb.getPlaygroundSession(sessionId)
					if (!found) return errorResponse('Playground session not found', 404)
					const resolvedAudio = resolve(found.audioPath)
					const safePlayground = `${playgroundRoot}${sep}`
					const safeDatasets = `${resolve(datasetsRoot)}${sep}`
					if (
						!resolvedAudio.startsWith(safePlayground) &&
						!resolvedAudio.startsWith(safeDatasets)
					) {
						return errorResponse('Forbidden audio path', 403)
					}
					return serveWavWithRange(req, resolvedAudio)
				}
			}

			if (req.method === 'GET' && pathname === '/api/playground') {
				return jsonResponse({ sessions: evalDb.listPlaygroundSessions(50) })
			}

			if (req.method === 'POST' && pathname === '/api/playground/run') {
				let sourceKind: PlaygroundSessionRecord['sourceKind'] = 'dataset_sample'
				let datasetId: string | null = null
				let sampleId: string | null = null
				let title = 'Live Playground Session'
				let targets: PlaygroundTargetSpec[] = []
				let hotwords: string[] = []
				let uploadedWav: Uint8Array | null = null

				const ctype = req.headers.get('content-type') ?? ''
				if (ctype.includes('multipart/form-data')) {
					const form = await req.formData()
					sourceKind = String(
						form.get('sourceKind') ?? 'upload_wav',
					) as PlaygroundSessionRecord['sourceKind']
					datasetId = form.get('datasetId') ? String(form.get('datasetId')) : null
					sampleId = form.get('sampleId') ? String(form.get('sampleId')) : null
					title = String(form.get('title') ?? '').trim() || 'Live Playground Session'
					targets = JSON.parse(String(form.get('targets') ?? '[]')) as PlaygroundTargetSpec[]
					const hwRaw = String(form.get('hotwords') ?? '').trim()
					hotwords = hwRaw
						? hwRaw
								.split(',')
								.map((h) => h.trim())
								.filter(Boolean)
						: []
					const audioFile = form.get('audio')
					if (audioFile instanceof Blob) {
						uploadedWav = new Uint8Array(await audioFile.arrayBuffer())
					}
				} else {
					const body = (await req.json()) as {
						sourceKind?: PlaygroundSessionRecord['sourceKind']
						datasetId?: string
						sampleId?: string
						title?: string
						targets: PlaygroundTargetSpec[]
						hotwords?: string[]
					}
					sourceKind = body.sourceKind ?? 'dataset_sample'
					datasetId = body.datasetId ?? null
					sampleId = body.sampleId ?? null
					title = body.title?.trim() || 'Live Playground Session'
					targets = body.targets ?? []
					hotwords = body.hotwords ?? []
				}

				if (targets.length === 0) {
					return errorResponse('Select at least one provider target', 400)
				}

				const sessionId = `play_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}_${randomBytes(3).toString('hex')}`
				const sessionDir = join(playgroundRoot, sessionId)
				mkdirSync(sessionDir, { recursive: true })

				let wavBytes: Uint8Array
				let parsedWav: ReturnType<typeof parseRiffPcm16MonoWav>
				let referenceSample: ManifestSample | null = null

				if (sourceKind === 'dataset_sample' && datasetId && sampleId) {
					const bundle = getBundle(datasetId)
					const found = bundle.samples.find((s) => s.sampleId === sampleId)
					if (!found) return errorResponse('Dataset sample not found', 404)
					referenceSample = found
					const rawAudio = new Uint8Array(
						readFileSync(join(bundle.datasetDir, found.audio.relativePath)),
					)
					wavBytes = rawAudio
					parsedWav = parseRiffPcm16MonoWav(rawAudio)
					if (title === 'Live Playground Session') {
						title = `${found.sampleId} (${found.groundTruth.language})`
					}
				} else if (uploadedWav) {
					const normalized = normalizeAnyPcmWavTo16kMono(uploadedWav)
					wavBytes = normalized.wavBuffer
					parsedWav = normalized.parsed
				} else {
					return errorResponse('Missing audio input or dataset sample', 400)
				}

				const audioFilePath = join(sessionDir, 'audio.wav')
				writeFileSync(audioFilePath, wavBytes)

				const settings = settingsStore.get()
				const outputs: PlaygroundTargetResult[] = []

				for (const target of targets) {
					const adapter = resolveProviderAdapter(target.providerId, settings, { mockEnabled })
					const invokeConfig: EvalInvokeConfig = {
						chunkMs: 100,
						...(hotwords.length > 0 ? { hotwords } : {}),
					}

					if (target.mode === 'batch') {
						if (!adapter.capabilities.supportsBatch || !adapter.transcribeBatch) {
							outputs.push({
								providerId: adapter.providerId,
								displayName: adapter.displayName,
								mode: 'batch',
								callStatus: 'error',
								wallElapsedMs: 0,
								ttftMs: null,
								neCount: null,
								text: '',
								hypNormalized: '',
								normErrorRate: null,
								fmtErrorRate: null,
								normAlignment: [],
								fmtAlignment: [],
								streamRecords: [],
								errorMessage: `Provider '${adapter.providerId}' does not support batch mode`,
							})
							continue
						}
						const t0 = performance.now()
						try {
							const out = await adapter.transcribeBatch(
								wavBytes,
								{
									sampleId: referenceSample?.sampleId ?? sessionId,
									durationMs: parsedWav.durationMs,
									sampleRate: parsedWav.sampleRate,
								},
								invokeConfig,
								AbortSignal.timeout(90_000),
							)
							const elapsed = Number((performance.now() - t0).toFixed(1))
							const score = referenceSample
								? scoreAdhocSampleText({
										runId: sessionId,
										sample: referenceSample,
										rawText: out.text,
										wallElapsedMs: elapsed,
										engineDecodeMs: out.engineReportedDecodeMs,
									})
								: null
							outputs.push({
								providerId: adapter.providerId,
								displayName: adapter.displayName,
								mode: 'batch',
								callStatus: out.text.trim() ? 'ok' : 'empty',
								wallElapsedMs: elapsed,
								ttftMs: null,
								neCount: null,
								text: out.text,
								hypNormalized: score?.hypNormalized ?? out.text,
								normErrorRate: score?.normErrorRate ?? null,
								fmtErrorRate: score?.fmtErrorRate ?? null,
								normAlignment: score?.normAlignment ?? [],
								fmtAlignment: score?.fmtAlignment ?? [],
								streamRecords: [],
							})
						} catch (err) {
							outputs.push({
								providerId: adapter.providerId,
								displayName: adapter.displayName,
								mode: 'batch',
								callStatus: 'error',
								wallElapsedMs: Number((performance.now() - t0).toFixed(1)),
								ttftMs: null,
								neCount: null,
								text: '',
								hypNormalized: '',
								normErrorRate: null,
								fmtErrorRate: null,
								normAlignment: [],
								fmtAlignment: [],
								streamRecords: [],
								errorMessage: err instanceof Error ? err.message : String(err),
							})
						}
					} else {
						if (!adapter.capabilities.supportsStreaming || !adapter.openStreamSession) {
							outputs.push({
								providerId: adapter.providerId,
								displayName: adapter.displayName,
								mode: 'streaming',
								callStatus: 'error',
								wallElapsedMs: 0,
								ttftMs: null,
								neCount: null,
								text: '',
								hypNormalized: '',
								normErrorRate: null,
								fmtErrorRate: null,
								normAlignment: [],
								fmtAlignment: [],
								streamRecords: [],
								errorMessage: `Provider '${adapter.providerId}' does not support streaming mode`,
							})
							continue
						}
						const tStart = performance.now()
						const streamRecords: StreamTraceRecord[] = []
						try {
							const chunkMs = 100
							const session = await adapter.openStreamSession(
								{
									sampleId: referenceSample?.sampleId ?? sessionId,
									durationMs: parsedWav.durationMs,
									sampleRate: parsedWav.sampleRate,
								},
								invokeConfig,
								AbortSignal.timeout(90_000),
							)
							const t0 = performance.now()
							streamRecords.push({
								kind: 'session_open',
								sampleId: referenceSample?.sampleId ?? sessionId,
								t0MonoMs: Number(t0.toFixed(3)),
								sampleRate: parsedWav.sampleRate,
								chunkMs,
							})
							let recvSeq = 0
							let latestText = ''
							let firstPartialOffset: number | null = null
							const recvDone = (async () => {
								for await (const ev of session.events()) {
									recvSeq++
									const offset = Number((ev.receivedAtMonoMs - t0).toFixed(3))
									if (firstPartialOffset === null && ev.cumulativeText.trim()) {
										firstPartialOffset = offset
									}
									latestText = ev.cumulativeText
									streamRecords.push({
										kind: 'event_recv',
										seq: recvSeq,
										recvOffsetMs: offset,
										eventType: ev.type,
										isFinal: ev.isFinal,
										...(ev.segmentId ? { segmentId: ev.segmentId } : {}),
										cumulativeText: ev.cumulativeText,
										...(ev.words ? { words: ev.words } : {}),
										rawPayload: ev.rawPayload,
									})
								}
							})()

							const bytesPerChunk = Math.floor((parsedWav.sampleRate * 2 * chunkMs) / 1000)
							const chunks: Array<{ bytes: Uint8Array; audioEndMs: number; isTail: boolean }> = []
							for (let off = 0; off < parsedWav.pcmBytes.byteLength; off += bytesPerChunk) {
								const slice = parsedWav.pcmBytes.subarray(
									off,
									Math.min(parsedWav.pcmBytes.byteLength, off + bytesPerChunk),
								)
								chunks.push({
									bytes: slice,
									audioEndMs: Number(
										(((off + slice.byteLength) / (parsedWav.sampleRate * 2)) * 1000).toFixed(1),
									),
									isTail: false,
								})
							}
							const lastEnd = chunks[chunks.length - 1]?.audioEndMs ?? 0
							for (let k = 1; k <= 6; k++) {
								chunks.push({
									bytes: new Uint8Array(bytesPerChunk),
									audioEndMs: lastEnd + k * chunkMs,
									isTail: true,
								})
							}
							for (let seq = 0; seq < chunks.length; seq++) {
								const ch = chunks[seq]
								if (!ch) continue
								const dueMono = t0 + ch.audioEndMs
								const wait = dueMono - performance.now()
								if (wait > 0.5) await Bun.sleep(wait)
								await session.sendAudioChunk(ch.bytes, seq)
								const sentOffsetMs = Number((performance.now() - t0).toFixed(3))
								streamRecords.push({
									kind: 'chunk_sent',
									seq,
									audioEndMs: ch.audioEndMs,
									dueOffsetMs: ch.audioEndMs,
									sentOffsetMs,
									lagMs: Math.max(0, Number((sentOffsetMs - ch.audioEndMs).toFixed(3))),
									isTailSilence: ch.isTail,
								})
							}
							await session.finishAudio()
							streamRecords.push({
								kind: 'eos_sent',
								sentOffsetMs: Number((performance.now() - t0).toFixed(3)),
							})
							await recvDone
							streamRecords.push({
								kind: 'session_close',
								callStatus: latestText.trim() ? 'ok' : 'empty',
								totalSentChunks: chunks.length,
								lateChunks: 0,
							})

							const score = referenceSample
								? scoreAdhocSampleText({
										runId: sessionId,
										sample: referenceSample,
										rawText: latestText,
										wallElapsedMs: Number((performance.now() - tStart).toFixed(1)),
										streamRecords,
										supportsPartials: adapter.capabilities.supportsPartials,
									})
								: null

							const rawNe =
								score?.neNormalized ??
								computeNormalizedErasure(
									streamRecords
										.filter(
											(r): r is Extract<StreamTraceRecord, { kind: 'event_recv' }> =>
												r.kind === 'event_recv' && r.cumulativeText.trim().length > 0,
										)
										.map((r) => tokenizeMerUnits(normalizeSpoken(r.cumulativeText, 'en'), false)),
								)

							outputs.push({
								providerId: adapter.providerId,
								displayName: adapter.displayName,
								mode: 'streaming',
								callStatus: latestText.trim() ? 'ok' : 'empty',
								wallElapsedMs: Number((performance.now() - tStart).toFixed(1)),
								ttftMs: score?.ttftMs ?? firstPartialOffset,
								neCount: rawNe !== null && Number.isFinite(rawNe) ? Number(rawNe.toFixed(4)) : null,
								text: latestText,
								hypNormalized: score?.hypNormalized ?? latestText,
								normErrorRate: score?.normErrorRate ?? null,
								fmtErrorRate: score?.fmtErrorRate ?? null,
								normAlignment: score?.normAlignment ?? [],
								fmtAlignment: score?.fmtAlignment ?? [],
								streamRecords,
							})
						} catch (err) {
							outputs.push({
								providerId: adapter.providerId,
								displayName: adapter.displayName,
								mode: 'streaming',
								callStatus: 'error',
								wallElapsedMs: Number((performance.now() - tStart).toFixed(1)),
								ttftMs: null,
								neCount: null,
								text: '',
								hypNormalized: '',
								normErrorRate: null,
								fmtErrorRate: null,
								normAlignment: [],
								fmtAlignment: [],
								streamRecords,
								errorMessage: err instanceof Error ? err.message : String(err),
							})
						}
					}
				}

				const sessionRecord: PlaygroundSessionRecord = {
					sessionId,
					title,
					sourceKind,
					datasetId,
					sampleId,
					durationMs: parsedWav.durationMs,
					sampleRate: parsedWav.sampleRate,
					refFormatted: referenceSample?.groundTruth.refFormatted ?? null,
					refSpoken: referenceSample?.groundTruth.refSpoken ?? null,
					hotwords,
					outputs,
					createdAt: new Date().toISOString(),
				}
				evalDb.insertPlaygroundSession(sessionRecord, audioFilePath)
				return jsonResponse({ session: sessionRecord }, 201)
			}

			if (req.method === 'GET' && pathname === '/api/runs/events') {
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

			if (req.method === 'POST' && pathname === '/api/runs') {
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

			if (req.method === 'POST' && pathname === '/api/groups') {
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

			if (req.method === 'POST' && pathname === '/api/groups/from-runs') {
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

			if (req.method === 'POST' && pathname === '/api/runs/rescore') {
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
				for (const rid of targets) {
					rescoreExistingRun({ datasetsRoot, evalDb, runId: rid })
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

			const runDetailMatch = /^\/api\/runs\/([^/]+)$/.exec(pathname)
			if (req.method === 'GET' && runDetailMatch?.[1]) {
				const runId = decodeURIComponent(runDetailMatch[1])
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				return jsonResponse({ summary: buildRunSummary(run) })
			}

			const runSamplesMatch = /^\/api\/runs\/([^/]+)\/samples$/.exec(pathname)
			if (req.method === 'GET' && runSamplesMatch?.[1]) {
				const runId = decodeURIComponent(runSamplesMatch[1])
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				const bundle = getBundle(run.datasetId)
				const byId = new Map(bundle.samples.map((s) => [s.sampleId, s]))
				const scores = evalDb.getSampleScores(runId)
				const samples: EvaluatedSampleDetail[] = []
				for (const score of scores) {
					const sample = byId.get(score.sampleId)
					if (sample) samples.push({ score, sample })
				}
				return jsonResponse({ run, samples })
			}

			const runTraceMatch = /^\/api\/runs\/([^/]+)\/traces\/([^/]+)$/.exec(pathname)
			if (req.method === 'GET' && runTraceMatch?.[1] && runTraceMatch[2]) {
				const runId = decodeURIComponent(runTraceMatch[1])
				const sampleId = decodeURIComponent(runTraceMatch[2])
				if (!isSafeSegment(sampleId)) return errorResponse('Invalid sampleId', 400)
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				const traceRoot = resolve(run.traceDir)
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

			const badCasesMatch = /^\/api\/runs\/([^/]+)\/bad-cases$/.exec(pathname)
			if (req.method === 'GET' && badCasesMatch?.[1]) {
				const runId = decodeURIComponent(badCasesMatch[1])
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				const bundle = getBundle(run.datasetId)
				const { samples } = selectDatasetSamples(bundle, run.selector)
				const scores = evalDb.getSampleScores(runId)
				return jsonResponse(analyzeBadCases(runId, samples, scores))
			}

			const auditMatch = /^\/api\/runs\/([^/]+)\/samples\/([^/]+)\/audit$/.exec(pathname)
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

			const runExcludeMatch = /^\/api\/runs\/([^/]+)\/exclude$/.exec(pathname)
			if (req.method === 'PUT' && runExcludeMatch?.[1]) {
				const runId = decodeURIComponent(runExcludeMatch[1])
				const run = evalDb.getRun(runId)
				if (!run) return errorResponse('Run not found', 404)
				const body = (await req.json()) as { excluded?: unknown }
				const excluded = Boolean(body.excluded)
				const excludedRunIds = evalDb.setRunExcluded(runId, excluded)
				return jsonResponse({ runId, excluded, excludedRunIds })
			}

			if (req.method === 'POST' && pathname === '/api/compare') {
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
				const providers = listProviderDescriptors(settingsStore.get(), mockEnabled)
				const baseCap = providers.find((p) => p.providerId === baseline.providerId)?.capabilities
				const candCap = providers.find((p) => p.providerId === candidate.providerId)?.capabilities
				const response = buildCompareRunsResponse({
					baseline,
					candidate,
					baselineScores: evalDb.getSampleScores(baseline.runId),
					candidateScores: evalDb.getSampleScores(candidate.runId),
					samples: bundle.samples,
					metric: body.metric ?? 'norm',
					baselineCapabilities: baseCap,
					candidateCapabilities: candCap,
				})
				return jsonResponse(response)
			}

			if (req.method === 'GET' && pathname === '/api/ai-evaluations') {
				return jsonResponse({ evaluations: evalDb.listAiEvaluations() })
			}

			const aiEvalMatch = /^\/api\/ai-evaluations\/([^/]+)$/.exec(pathname)
			if (req.method === 'GET' && aiEvalMatch?.[1]) {
				const evalId = decodeURIComponent(aiEvalMatch[1])
				const item = evalDb.getAiEvaluation(evalId)
				if (!item) return errorResponse('AI evaluation not found', 404)
				return jsonResponse({ evaluation: item })
			}

			if (req.method === 'POST' && pathname === '/api/ai-evaluations') {
				const body = (await req.json()) as { scope: 'run' | 'group'; targetId: string }
				const settings = settingsStore.get()
				let evidence: MagpieEvidenceInput

				if (body.scope === 'run') {
					const run = evalDb.getRun(body.targetId)
					if (!run) return errorResponse('Run not found', 404)
					const bundle = getBundle(run.datasetId)
					const { samples } = selectDatasetSamples(bundle, run.selector)
					const byId = new Map(samples.map((s) => [s.sampleId, s]))
					const scores = evalDb.getSampleScores(run.runId)
					evidence = {
						scope: 'run',
						run,
						slices: evalDb.getSliceAggregates(run.runId),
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
					const group = evalDb.getGroup(body.targetId)
					if (!group) return errorResponse('Group not found', 404)
					const bundle = getBundle(group.datasetId)
					const { samples } = selectDatasetSamples(bundle, group.selector)
					const sampleById = new Map(samples.map((s) => [s.sampleId, s]))
					const memberRuns = group.runIds
						.map((rid) => evalDb.getRun(rid))
						.filter((r): r is EvalRunRecord => r !== null)
					if (memberRuns.length === 0) return errorResponse('Group contains no runs', 400)

					const baselineRun =
						memberRuns.find((r) => r.runId === group.baselineRunId) ?? memberRuns[0]
					const runEntries = memberRuns.map((run) => {
						const slices = evalDb.getSliceAggregates(run.runId)
						const scores = evalDb.getSampleScores(run.runId)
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
				const evidencePath = join(evaluationsRoot, `${evalId}.json`)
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
				evalDb.insertAiEvaluation(initialRecord, evidencePath)

				const t0 = performance.now()
				try {
					const out = await invokeMagpieJudge({
						baseUrl: settings.magpie.baseUrl,
						model: judgeModel,
						apiKey: settings.magpie.apiKey,
						input: evidence,
						mockMode: mockEnabled,
						onDelta(delta) {
							broadcast({
								type: 'ai_eval_delta',
								evalId,
								scope: body.scope,
								targetId: body.targetId,
								delta,
							})
						},
					})
					const elapsedMs = Number((performance.now() - t0).toFixed(1))
					evalDb.completeAiEvaluation({
						evalId,
						status: 'completed',
						verdictLevel: out.structured.verdictLevel,
						headline: out.structured.headline,
						structured: out.structured,
						markdownReport: out.markdownReport,
						errorMessage: null,
						elapsedMs,
					})
					const finalEval = evalDb.getAiEvaluation(evalId) ?? initialRecord
					writeFileSync(
						evidencePath,
						`${JSON.stringify({ evaluation: finalEval, evidenceHash: sha256Hex(out.promptPayload), promptPayload: JSON.parse(out.promptPayload) }, null, 2)}\n`,
					)
					broadcast({ type: 'ai_eval_completed', evaluation: finalEval })
					return jsonResponse({ evaluation: finalEval }, 201)
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err)
					const elapsedMs = Number((performance.now() - t0).toFixed(1))
					evalDb.completeAiEvaluation({
						evalId,
						status: 'failed',
						verdictLevel: null,
						headline: null,
						structured: null,
						markdownReport: null,
						errorMessage: msg,
						elapsedMs,
					})
					const failedEval = evalDb.getAiEvaluation(evalId) ?? initialRecord
					broadcast({ type: 'ai_eval_completed', evaluation: failedEval })
					return errorResponse(msg, 502)
				}
			}

			if (req.method === 'GET' && pathname === '/api/settings') {
				return jsonResponse({ settings: settingsStore.getRedacted() })
			}

			if (req.method === 'PUT' && pathname === '/api/settings') {
				const patch = (await req.json()) as Parameters<AppSettingsStore['update']>[0]
				settingsStore.update(patch)
				return jsonResponse({ settings: settingsStore.getRedacted() })
			}

			if (req.method === 'POST' && pathname === '/api/settings/sync-roso') {
				const ok = settingsStore.syncAzureMaiFromRoso()
				return jsonResponse({ synced: ok, settings: settingsStore.getRedacted() })
			}

			const probeMatch = /^\/api\/providers\/([^/]+)\/probe$/.exec(pathname)
			if (req.method === 'POST' && probeMatch?.[1]) {
				const providerId = decodeURIComponent(probeMatch[1])
				const res = await probeProviderConnection(providerId, settingsStore.get(), mockEnabled)
				return jsonResponse(res)
			}

			if (pathname.startsWith('/api/')) {
				return errorResponse('API endpoint not found', 404)
			}

			if (staticDir && req.method === 'GET') {
				const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
				const candidate = resolve(staticDir, relPath)
				if (
					candidate.startsWith(`${staticDir}${sep}`) &&
					existsSync(candidate) &&
					statSync(candidate).isFile()
				) {
					return new Response(Bun.file(candidate))
				}
				const indexHtml = join(staticDir, 'index.html')
				if (existsSync(indexHtml)) {
					return new Response(Bun.file(indexHtml), {
						headers: { 'Content-Type': 'text/html; charset=utf-8' },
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
		evalDb.close()
		settingsStore.close()
	}

	return {
		fetch: fetchHandler,
		close,
		waitForActiveJob: async () => {
			if (activeJobPromise) await activeJobPromise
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
