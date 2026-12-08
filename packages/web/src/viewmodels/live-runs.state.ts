import type { EvalMode, ProviderDescriptor, RunStreamSseEvent } from '@speedo/shared'

export interface LiveRunFeedItem {
	runId: string
	groupId: string | null
	index: number
	total: number
	sampleId: string
	slice: string
	language: string
	callStatus: string
	elapsedMs: number
	refFormatted: string
	previewText: string
	normErrorRate: number | null
	fmtErrorRate: number | null
	ttftMs: number | null
	errorMessage?: string
}

export interface LiveExecutionState {
	activeRunId: string | null
	activeGroupId: string | null
	activeGroupName: string | null
	providerId: string | null
	mode: EvalMode | null
	completed: number
	total: number
	loopLagP99Ms: number | null
	feed: LiveRunFeedItem[]
	aiDeltaText: string
}

export function initialLiveExecutionState(): LiveExecutionState {
	return {
		activeRunId: null,
		activeGroupId: null,
		activeGroupName: null,
		providerId: null,
		mode: null,
		completed: 0,
		total: 0,
		loopLagP99Ms: null,
		feed: [],
		aiDeltaText: '',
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

export function reduceLiveExecutionEvent(
	state: LiveExecutionState,
	ev: RunStreamSseEvent,
): LiveExecutionState {
	switch (ev.type) {
		case 'snapshot':
			if (!ev.activeRun) {
				return { ...state, activeRunId: null, activeGroupId: null, activeGroupName: null }
			}
			return {
				...state,
				activeRunId: ev.activeRun.runId,
				activeGroupId: ev.activeRun.groupId,
				activeGroupName: ev.activeRun.groupName,
				providerId: ev.activeRun.providerId,
				mode: ev.activeRun.mode,
				completed: ev.activeRun.completed,
				total: ev.activeRun.total,
				loopLagP99Ms: ev.activeRun.loopLagP99Ms,
			}
		case 'group_started':
			return {
				...state,
				activeGroupId: ev.group.groupId,
				activeGroupName: ev.group.name,
				feed: [],
			}
		case 'run_started':
			return {
				...state,
				activeRunId: ev.run.runId,
				activeGroupId: ev.run.groupId ?? null,
				providerId: ev.run.providerId,
				mode: ev.run.mode,
				completed: 0,
				total: ev.total,
				loopLagP99Ms: null,
				...(ev.run.groupId ? {} : { feed: [] }),
			}
		case 'sample_progress':
			return {
				...state,
				completed: ev.index,
				total: ev.total,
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
				].slice(0, 100),
			}
		case 'loop_lag':
			return {
				...state,
				loopLagP99Ms: ev.p99Ms,
			}
		case 'run_completed':
		case 'run_failed':
			return {
				...state,
				activeRunId: null,
			}
		case 'group_completed':
			return {
				...state,
				activeGroupId: null,
				activeGroupName: null,
				activeRunId: null,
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
