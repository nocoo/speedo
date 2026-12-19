import type {
	ActiveSampleProgress,
	DatasetCatalogEntry,
	EvalMode,
	EvaluatedSampleDetail,
	GroupStepProgress,
	LiveSampleFeedItem,
	ProviderDescriptor,
	RunStreamSseEvent,
	RunSummaryItem,
} from '@speedo/shared'

import { type Locale, translate } from '../i18n/index.ts'
import { formatEvalModeLabel } from './badge-format.state.ts'
import { resolveModelIdentity } from './model-identity.state.ts'
import { hasHotwordsConfig } from './run-identity.state.ts'
import { formatShortSuiteName } from './suite-identity.state.ts'

export type LiveRunFeedItem = LiveSampleFeedItem

export type LiveRunPhase = 'idle' | 'starting' | 'running' | 'completed' | 'failed'

export type LiveFeedFilter = 'all' | 'ok' | 'issues' | 'high-mer'

export interface LiveExecutionState {
	phase: LiveRunPhase
	activeRunId: string | null
	lastRunId: string | null
	activeGroupId: string | null
	lastGroupId: string | null
	activeGroupName: string | null
	datasetId: string | null
	providerId: string | null
	mode: EvalMode | null
	completed: number
	total: number
	startedAt: string | null
	finishedAt: string | null
	lastError: string | null
	loopLagP99Ms: number | null
	activeSamples: ActiveSampleProgress[]
	groupSteps: GroupStepProgress[]
	currentStepIndex: number
	feed: LiveRunFeedItem[]
	aiDeltaText: string
}

export interface LiveProgressMetrics {
	overallCompleted: number
	overallTotal: number
	overallPct: number
	currentRunPct: number
	remaining: number
	okCount: number
	emptyCount: number
	errorCount: number
	runningNormMer: number | null
	avgSampleMs: number | null
	elapsedWallMs: number | null
	etaMs: number | null
}

export function initialLiveExecutionState(): LiveExecutionState {
	return {
		phase: 'idle',
		activeRunId: null,
		lastRunId: null,
		activeGroupId: null,
		lastGroupId: null,
		activeGroupName: null,
		datasetId: null,
		providerId: null,
		mode: null,
		completed: 0,
		total: 0,
		startedAt: null,
		finishedAt: null,
		lastError: null,
		loopLagP99Ms: null,
		activeSamples: [],
		groupSteps: [],
		currentStepIndex: 0,
		feed: [],
		aiDeltaText: '',
	}
}

export function markLaunchPending(
	state: LiveExecutionState,
	params: {
		datasetId: string
		providerId: string
		mode: EvalMode
		total: number
		groupId?: string | null
		groupName?: string | null
		groupSteps?: GroupStepProgress[]
		startedAt?: string
		previousRunId?: string | null
		previousGroupId?: string | null
	},
): LiveExecutionState {
	const alreadyReceivedNewRun =
		state.activeRunId !== null ||
		state.activeGroupId !== null ||
		(params.previousRunId !== undefined &&
			state.lastRunId !== null &&
			state.lastRunId !== params.previousRunId) ||
		(params.previousGroupId !== undefined &&
			state.lastGroupId !== null &&
			state.lastGroupId !== params.previousGroupId)

	if (alreadyReceivedNewRun) {
		return state
	}

	const groupSteps = params.groupSteps ?? [
		{
			stepIndex: 0,
			providerId: params.providerId,
			mode: params.mode,
			status: 'pending',
			runId: null,
			completed: 0,
			total: params.total,
		},
	]
	return {
		...state,
		phase: 'starting',
		activeRunId: null,
		lastRunId: null,
		activeGroupId: params.groupId ?? null,
		lastGroupId: params.groupId ?? null,
		activeGroupName: params.groupName ?? null,
		datasetId: params.datasetId,
		providerId: params.providerId,
		mode: params.mode,
		completed: 0,
		total: params.total,
		startedAt: params.startedAt ?? new Date().toISOString(),
		finishedAt: null,
		lastError: null,
		loopLagP99Ms: null,
		activeSamples: [],
		groupSteps,
		currentStepIndex: 0,
		feed: [],
	}
}

export function filterProvidersForMode(
	providers: readonly ProviderDescriptor[],
	mode: EvalMode,
): ProviderDescriptor[] {
	return providers.filter((p) =>
		mode === 'batch' ? p.capabilities.supportsBatch : p.capabilities.supportsStreaming,
	)
}

export function classifyLoopLagHealth(
	p99Ms: number | null,
): 'idle' | 'healthy' | 'elevated' | 'saturated' {
	if (p99Ms === null) return 'idle'
	if (p99Ms > 5.0) return 'saturated'
	if (p99Ms > 2.5) return 'elevated'
	return 'healthy'
}

function updateStepInList(
	steps: readonly GroupStepProgress[],
	matcher: { runId?: string | null; stepIndex?: number },
	patch: Partial<GroupStepProgress>,
): GroupStepProgress[] {
	return steps.map((step) => {
		const byRunId = matcher.runId && step.runId === matcher.runId
		const byIndex = matcher.stepIndex !== undefined && step.stepIndex === matcher.stepIndex
		return byRunId || byIndex ? { ...step, ...patch } : step
	})
}

export function reduceLiveExecutionEvent(
	state: LiveExecutionState,
	ev: RunStreamSseEvent,
): LiveExecutionState {
	switch (ev.type) {
		case 'snapshot':
			if (!ev.activeRun) {
				return {
					...state,
					activeRunId: null,
					activeGroupId: null,
					activeSamples: [],
					phase: state.phase === 'running' ? 'idle' : state.phase,
				}
			}
			return {
				...state,
				phase: 'running',
				activeRunId: ev.activeRun.runId,
				lastRunId: ev.activeRun.runId,
				activeGroupId: ev.activeRun.groupId,
				lastGroupId: ev.activeRun.groupId,
				activeGroupName: ev.activeRun.groupName,
				datasetId: ev.activeRun.datasetId,
				providerId: ev.activeRun.providerId,
				mode: ev.activeRun.mode,
				completed: ev.activeRun.completed,
				total: ev.activeRun.total,
				startedAt: ev.activeRun.startedAt,
				finishedAt: null,
				lastError: null,
				loopLagP99Ms: ev.activeRun.loopLagP99Ms,
				activeSamples: ev.activeRun.activeSamples,
				groupSteps: ev.activeRun.groupSteps,
				currentStepIndex: ev.activeRun.currentStepIndex,
				feed: ev.activeRun.recentFeed,
			}
		case 'group_started':
			return {
				...state,
				phase: 'running',
				activeGroupId: ev.group.groupId,
				lastGroupId: ev.group.groupId,
				activeGroupName: ev.group.name,
				datasetId: ev.group.datasetId,
				groupSteps: ev.steps ?? state.groupSteps,
				currentStepIndex: 0,
				startedAt: ev.group.createdAt,
				finishedAt: null,
				lastError: null,
				activeSamples: [],
				feed: [],
			}
		case 'run_started': {
			const isGroup = Boolean(ev.run.groupId)
			const fallbackSteps: GroupStepProgress[] = [
				{
					stepIndex: 0,
					providerId: ev.run.providerId,
					mode: ev.run.mode,
					status: 'running',
					runId: ev.run.runId,
					completed: 0,
					total: ev.total,
				},
			]
			return {
				...state,
				phase: 'running',
				activeRunId: ev.run.runId,
				lastRunId: ev.run.runId,
				activeGroupId: ev.run.groupId ?? null,
				...(isGroup ? {} : { lastGroupId: null, activeGroupName: null }),
				datasetId: ev.run.datasetId,
				providerId: ev.run.providerId,
				mode: ev.run.mode,
				completed: 0,
				total: ev.total,
				startedAt: isGroup ? (state.startedAt ?? ev.run.startedAt) : ev.run.startedAt,
				finishedAt: null,
				lastError: null,
				loopLagP99Ms: null,
				activeSamples: [],
				groupSteps: ev.groupSteps ?? (isGroup ? state.groupSteps : fallbackSteps),
				currentStepIndex: ev.stepIndex ?? 0,
				...(isGroup ? {} : { feed: [] }),
			}
		}
		case 'sample_started': {
			const nextEntry: ActiveSampleProgress = {
				sampleId: ev.sampleId,
				orderIndex: ev.orderIndex,
				slice: ev.slice,
				language: ev.language,
				durationMs: ev.durationMs,
				startedAt: ev.startedAt,
			}
			const nextActive = [
				...state.activeSamples.filter((s) => s.sampleId !== ev.sampleId),
				nextEntry,
			].sort((a, b) => a.orderIndex - b.orderIndex)
			return {
				...state,
				phase: 'running',
				activeSamples: nextActive,
			}
		}
		case 'sample_progress':
			return {
				...state,
				phase: 'running',
				completed: ev.index,
				total: ev.total,
				activeSamples: state.activeSamples.filter((s) => s.sampleId !== ev.sampleId),
				groupSteps: updateStepInList(
					state.groupSteps,
					{ runId: ev.runId, stepIndex: state.currentStepIndex },
					{ completed: ev.index },
				),
				feed: [
					{
						runId: ev.runId,
						groupId: ev.groupId,
						index: ev.index,
						total: ev.total,
						sampleId: ev.sampleId,
						slice: ev.slice,
						language: ev.language,
						callStatus: ev.callStatus,
						elapsedMs: ev.elapsedMs,
						refFormatted: ev.refFormatted,
						previewText: ev.previewText,
						normErrorRate: ev.normErrorRate,
						fmtErrorRate: ev.fmtErrorRate,
						ttftMs: ev.ttftMs,
						errorMessage: ev.errorMessage,
					},
					...state.feed,
				].slice(0, 500),
			}
		case 'loop_lag':
			return {
				...state,
				loopLagP99Ms: ev.p99Ms,
			}
		case 'run_completed':
			return {
				...state,
				activeRunId: null,
				lastRunId: ev.runId,
				activeSamples: [],
				groupSteps: updateStepInList(
					state.groupSteps,
					{ runId: ev.runId, stepIndex: state.currentStepIndex },
					{ status: 'completed', completed: state.total },
				),
				...(ev.groupId
					? {}
					: {
							phase: 'completed' as const,
							finishedAt: ev.summary.run.completedAt ?? new Date().toISOString(),
						}),
			}
		case 'run_failed':
			return {
				...state,
				activeRunId: null,
				activeSamples: [],
				lastError: ev.error,
				groupSteps: updateStepInList(
					state.groupSteps,
					{ runId: ev.runId, stepIndex: state.currentStepIndex },
					{ status: 'failed' },
				),
				...(ev.groupId
					? {}
					: {
							phase: 'failed' as const,
							finishedAt: new Date().toISOString(),
						}),
			}
		case 'group_completed':
			return {
				...state,
				activeGroupId: null,
				lastGroupId: ev.group.groupId,
				activeRunId: null,
				activeSamples: [],
				phase: ev.group.status === 'partial_failed' ? 'failed' : 'completed',
				finishedAt: ev.group.completedAt ?? new Date().toISOString(),
			}
		case 'ai_eval_delta':
			return {
				...state,
				aiDeltaText: `${state.aiDeltaText}${ev.delta}`,
			}
		case 'ai_eval_completed':
			return {
				...state,
				aiDeltaText: '',
			}
		default:
			return state
	}
}

export function computeLiveProgressMetrics(
	state: LiveExecutionState,
	nowMs: number,
): LiveProgressMetrics {
	const hasMultiSteps = state.groupSteps.length > 1
	const overallTotal = hasMultiSteps
		? state.groupSteps.reduce((acc, s) => acc + s.total, 0)
		: state.total
	const overallCompleted = hasMultiSteps
		? state.groupSteps.reduce((acc, s) => acc + s.completed, 0)
		: state.completed

	const currentRunPct = state.total > 0 ? Math.round((state.completed / state.total) * 100) : 0
	const overallPct = overallTotal > 0 ? Math.round((overallCompleted / overallTotal) * 100) : 0
	const remaining = Math.max(0, overallTotal - overallCompleted)

	let okCount = 0
	let emptyCount = 0
	let errorCount = 0
	let normSum = 0
	let normCount = 0
	let latencySum = 0

	for (const item of state.feed) {
		if (item.callStatus === 'ok') okCount++
		else if (item.callStatus === 'empty') emptyCount++
		else errorCount++

		if (item.normErrorRate !== null) {
			normSum += item.normErrorRate
			normCount++
		}
		latencySum += item.elapsedMs
	}

	const runningNormMer = normCount > 0 ? normSum / normCount : null
	const avgSampleMs = state.feed.length > 0 ? latencySum / state.feed.length : null

	const startMs = state.startedAt ? Date.parse(state.startedAt) : Number.NaN
	const endMs = state.finishedAt ? Date.parse(state.finishedAt) : nowMs
	const elapsedWallMs =
		Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : null

	let etaMs: number | null = null
	if (
		(state.phase === 'running' || state.phase === 'starting') &&
		elapsedWallMs !== null &&
		overallCompleted > 0 &&
		remaining > 0
	) {
		etaMs = (elapsedWallMs / overallCompleted) * remaining
	} else if (state.phase === 'completed') {
		etaMs = 0
	}

	return {
		overallCompleted,
		overallTotal,
		overallPct,
		currentRunPct,
		remaining,
		okCount,
		emptyCount,
		errorCount,
		runningNormMer,
		avgSampleMs,
		elapsedWallMs,
		etaMs,
	}
}

export function filterLiveFeed(
	feed: readonly LiveRunFeedItem[],
	filter: LiveFeedFilter,
	query: string,
): LiveRunFeedItem[] {
	const trimmed = query.trim().toLowerCase()
	return feed.filter((item) => {
		if (filter === 'ok' && item.callStatus !== 'ok') return false
		if (filter === 'issues' && item.callStatus === 'ok') return false
		if (filter === 'high-mer' && (item.normErrorRate === null || item.normErrorRate < 0.15)) {
			return false
		}
		if (!trimmed) return true
		return (
			item.sampleId.toLowerCase().includes(trimmed) ||
			item.slice.toLowerCase().includes(trimmed) ||
			item.refFormatted.toLowerCase().includes(trimmed) ||
			item.previewText.toLowerCase().includes(trimmed) ||
			(item.errorMessage?.toLowerCase().includes(trimmed) ?? false)
		)
	})
}

export function formatElapsedCompact(ms: number | null): string {
	if (ms === null || !Number.isFinite(ms) || ms < 0) return '—'
	if (ms < 1000) return `${Math.round(ms)}ms`
	const totalSec = ms / 1000
	if (totalSec < 60) return `${totalSec.toFixed(1)}s`
	const mins = Math.floor(totalSec / 60)
	const secs = Math.floor(totalSec % 60)
	return `${mins}m ${secs}s`
}

export function buildFeedFromEvaluatedSamples(
	runId: string,
	groupId: string | null,
	details: readonly EvaluatedSampleDetail[],
): LiveRunFeedItem[] {
	const total = details.length
	return details.map((item, idx) => ({
		runId,
		groupId,
		index: idx + 1,
		total,
		sampleId: item.sample.sampleId,
		slice: item.sample.tags.slice,
		language: item.sample.groundTruth.language,
		callStatus: item.score.callStatus,
		elapsedMs: item.score.wallElapsedMs ?? 0,
		refFormatted: item.sample.groundTruth.refFormatted,
		previewText: item.score.hypRaw ?? '',
		normErrorRate: item.score.normErrorRate,
		fmtErrorRate: item.score.fmtErrorRate,
		ttftMs: item.score.ttftMs,
		...(item.score.errorMessage ? { errorMessage: item.score.errorMessage } : {}),
	}))
}

interface GroupSpecSummaryInput {
	providerId: string
	mode: EvalMode
	hotwords?: readonly string[]
	hotwordsText?: string
	hasHotwords?: boolean
}

function specHasHotwords(spec: GroupSpecSummaryInput): boolean {
	if (spec.hasHotwords) return true
	if (spec.hotwords && spec.hotwords.length > 0) return true
	if (spec.hotwordsText?.split(',').some((x) => x.trim().length > 0)) {
		return true
	}
	return false
}

function summarizeGroupSpecs(
	specs: readonly GroupSpecSummaryInput[],
	providers?: readonly ProviderDescriptor[],
	locale: Locale = 'en',
): string {
	const modelNames: string[] = []
	const seenModels = new Set<string>()
	const modes: EvalMode[] = []
	const seenModes = new Set<EvalMode>()
	let anyHw = false
	let anyPlain = false

	for (const spec of specs) {
		const canonical = resolveModelIdentity(spec.providerId, providers).canonicalName
		if (!seenModels.has(canonical)) {
			seenModels.add(canonical)
			modelNames.push(canonical)
		}
		if (!seenModes.has(spec.mode)) {
			seenModes.add(spec.mode)
			modes.push(spec.mode)
		}
		if (specHasHotwords(spec)) {
			anyHw = true
		} else {
			anyPlain = true
		}
	}

	if (modelNames.length === 1) {
		const soleModel =
			modelNames[0] ?? specs[0]?.providerId ?? translate(locale, 'runs.groupName.defaultModel')
		if (modes.length > 1) {
			return `${soleModel} (${modes.map(formatEvalModeLabel).join(' vs ')})`
		}
		if (anyHw && anyPlain) {
			return translate(locale, 'runs.groupName.baseVsHw', { model: soleModel })
		}
		if (specs.length > 1) {
			return translate(locale, 'runs.groupName.nRuns', { model: soleModel, count: specs.length })
		}
		return soleModel
	}

	if (modelNames.length === 2) {
		return `${modelNames[0]} vs ${modelNames[1]}`
	}

	return `${modelNames[0]} vs ${modelNames[1]} +${modelNames.length - 2}`
}

export function buildDefaultEvalGroupName(
	params: {
		datasetId: string
		datasetName?: string | null
		slices?: readonly string[]
		specs: ReadonlyArray<{
			providerId: string
			mode: EvalMode
			hotwords?: readonly string[]
			hotwordsText?: string
		}>
		providers?: readonly ProviderDescriptor[]
	},
	locale: Locale = 'en',
): string {
	const suiteLabel = formatShortSuiteName(params.datasetId, params.datasetName)
	const sliceSuffix =
		params.slices && params.slices.length === 1
			? ` [${params.slices[0]}]`
			: params.slices && params.slices.length > 1
				? ` ${translate(locale, 'runs.groupName.nSlices', { count: params.slices.length })}`
				: ''

	if (params.specs.length === 0) {
		return translate(locale, 'runs.groupName.comparison', {
			suite: `${suiteLabel}${sliceSuffix}`,
		})
	}

	const modelPart = summarizeGroupSpecs(params.specs, params.providers, locale)
	return `${suiteLabel}${sliceSuffix} · ${modelPart}`
}

export function buildDefaultGroupNameFromRuns(
	runs: readonly RunSummaryItem[],
	datasets?: readonly DatasetCatalogEntry[],
	providers?: readonly ProviderDescriptor[],
	locale: Locale = 'en',
): string {
	if (runs.length === 0) return translate(locale, 'runs.groupName.emptyComparison')

	const uniqueDatasetIds = [...new Set(runs.map((r) => r.run.datasetId))]
	const specs: GroupSpecSummaryInput[] = runs.map((r) => ({
		providerId: r.run.providerId,
		mode: r.run.mode,
		hasHotwords: hasHotwordsConfig(r.run),
	}))

	if (uniqueDatasetIds.length === 1) {
		const dsId = uniqueDatasetIds[0] ?? ''
		const dsName = datasets?.find((d) => d.datasetId === dsId)?.name
		return buildDefaultEvalGroupName(
			{
				datasetId: dsId,
				datasetName: dsName,
				specs,
				providers,
			},
			locale,
		)
	}

	return translate(locale, 'runs.groupName.multiSuite', {
		count: uniqueDatasetIds.length,
		models: summarizeGroupSpecs(specs, providers, locale),
	})
}
