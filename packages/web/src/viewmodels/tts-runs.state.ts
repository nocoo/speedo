import type {
	TtsActiveRunFeedItem,
	TtsActiveRunSnapshot,
	TtsOverviewResponse,
	TtsRunStreamSseEvent,
} from '@speedo/shared'

import { type Locale, translate } from '../i18n/index.ts'
import type { SidebarTelemetryBar, SidebarTelemetrySnapshot } from './sidebar-telemetry.state.ts'
import { computeTtsAutoScore } from './tts-leaderboard.state.ts'

export interface TtsLiveState {
	connected: boolean
	activeRun: TtsActiveRunSnapshot | null
	recentItems: TtsActiveRunFeedItem[]
	lastCompletedRunId: string | null
	lastJudgeEvent: { runId: string; judgedCount: number } | null
}

export function initialTtsLiveState(): TtsLiveState {
	return {
		connected: false,
		activeRun: null,
		recentItems: [],
		lastCompletedRunId: null,
		lastJudgeEvent: null,
	}
}

export function reduceTtsLiveEvent(state: TtsLiveState, ev: TtsRunStreamSseEvent): TtsLiveState {
	switch (ev.type) {
		case 'tts_snapshot':
			return {
				...state,
				connected: true,
				activeRun: ev.activeRun,
				recentItems: ev.activeRun?.recentItems ?? [],
			}
		case 'tts_run_started':
			return {
				...state,
				connected: true,
				activeRun: {
					runId: ev.run.runId,
					datasetId: ev.run.datasetId,
					providerId: ev.run.providerId,
					voiceId: ev.run.voiceId,
					mode: ev.run.mode,
					completed: 0,
					total: ev.totalTasks,
					startedAt: ev.run.startedAt,
					recentItems: [],
				},
				recentItems: [],
			}
		case 'tts_sample_progress': {
			const nextItems = [ev.item, ...state.recentItems].slice(0, 12)
			return {
				...state,
				activeRun: state.activeRun
					? {
							...state.activeRun,
							runId: ev.runId,
							completed: ev.completed,
							total: ev.total,
							recentItems: nextItems,
						}
					: null,
				recentItems: nextItems,
			}
		}
		case 'tts_run_completed':
			return {
				...state,
				activeRun: null,
				lastCompletedRunId: ev.run.runId,
			}
		case 'tts_judge_completed':
			return {
				...state,
				lastJudgeEvent: { runId: ev.runId, judgedCount: ev.judgedCount },
			}
	}
}

function classifyAutoBarTone(autoScore: number | null): {
	heightPct: number
	tone: SidebarTelemetryBar['tone']
} {
	if (autoScore === null) return { heightPct: 30, tone: 'neutral' }
	const heightPct = Math.round(Math.max(22, Math.min(100, autoScore)))
	const tone: SidebarTelemetryBar['tone'] =
		autoScore >= 82 ? 'success' : autoScore >= 65 ? 'warning' : 'danger'
	return { heightPct, tone }
}

export function buildTtsSidebarTelemetry(
	overview: TtsOverviewResponse | null,
	liveState: TtsLiveState,
	locale: Locale = 'en',
): SidebarTelemetrySnapshot {
	const datasets = overview?.datasets ?? []
	const providers = overview?.providers ?? []
	const excluded = new Set(overview?.excludedRunIds ?? [])
	const runs = (overview?.runs ?? []).filter((r) => !excluded.has(r.run.runId))

	const totalSuites = datasets.length
	const totalCases = datasets.reduce((sum, ds) => sum + ds.sampleCount, 0)
	const evaluatedSuiteIds = new Set(runs.map((r) => r.run.datasetId))
	const evaluatedSuites = datasets.filter((ds) => evaluatedSuiteIds.has(ds.datasetId)).length

	const totalModels = providers.length
	const readyModels = providers.filter((p) => p.configured).length

	const completed = runs.filter((r) => r.run.status === 'completed')
	const completedMers = completed
		.map((r) => r.overall?.sttNormMer)
		.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
		.map((v) => v * 100)
	const bestNormMerPct =
		completedMers.length > 0 ? Number(Math.min(...completedMers).toFixed(2)) : null

	const autoScores = completed
		.map((r) => computeTtsAutoScore(r.overall))
		.filter((v): v is number => v !== null && Number.isFinite(v))
	const avgScore5 =
		autoScores.length > 0
			? Number((autoScores.reduce((sum, v) => sum + v, 0) / autoScores.length / 20).toFixed(2))
			: null

	const recentBars: SidebarTelemetryBar[] = [...completed]
		.sort((a, b) => a.run.startedAt.localeCompare(b.run.startedAt))
		.slice(-12)
		.map((item) => {
			const auto = computeTtsAutoScore(item.overall)
			const score5 = auto !== null ? Number((auto / 20).toFixed(2)) : null
			const mer = item.overall?.sttNormMer
			const normMerPct =
				mer !== null && mer !== undefined && Number.isFinite(mer)
					? Number((mer * 100).toFixed(2))
					: null
			const { heightPct, tone } = classifyAutoBarTone(auto)
			return {
				runId: item.run.runId,
				providerId: item.run.providerId,
				datasetId: item.run.datasetId,
				normMerPct,
				score5,
				heightPct,
				tone,
				startedAt: item.run.startedAt,
			}
		})

	const active = liveState.activeRun ?? overview?.activeRun ?? null
	const isRunning = Boolean(active)
	const status: SidebarTelemetrySnapshot['status'] = isRunning
		? 'running'
		: readyModels > 0
			? 'ready'
			: 'setup'
	const statusLabel = translate(
		locale,
		status === 'running'
			? 'telemetry.status.running'
			: status === 'ready'
				? 'telemetry.status.ready'
				: 'telemetry.status.setup',
	)

	const activeCompleted = active?.completed ?? 0
	const activeTotal = active?.total ?? 0
	const activeProgressPct =
		activeTotal > 0
			? Math.min(100, Math.max(0, Math.round((activeCompleted / activeTotal) * 100)))
			: 0

	return {
		status,
		statusLabel,
		lagHealth: 'idle',
		lagP99Ms: null,
		activeRunId: active?.runId ?? null,
		activeProviderId: active?.providerId ?? null,
		activeCompleted,
		activeTotal,
		activeProgressPct,
		totalSuites,
		evaluatedSuites,
		totalCases,
		totalAudioMs: 0,
		totalModels,
		readyModels,
		totalRuns: runs.length,
		completedRuns: completed.length,
		totalAiReports: overview?.abVotesCount ?? 0,
		bestNormMerPct,
		avgScore5,
		recentBars,
	}
}
