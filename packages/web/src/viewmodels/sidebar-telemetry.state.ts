import type { OverviewResponse } from '@speedo/shared'

import { type Locale, translate } from '../i18n/index.ts'
import { classifyLoopLagHealth, type LiveExecutionState } from './live-runs.state.ts'
import { computeRunQualityScore5 } from './models.state.ts'

export type LoopLagHealth = ReturnType<typeof classifyLoopLagHealth>

export interface SidebarTelemetryBar {
	runId: string
	providerId: string
	datasetId: string
	normMerPct: number | null
	score5: number | null
	heightPct: number
	tone: 'success' | 'warning' | 'danger' | 'neutral'
	startedAt: string
}

export interface SidebarTelemetrySnapshot {
	status: 'running' | 'ready' | 'setup'
	statusLabel: string
	lagHealth: LoopLagHealth
	lagP99Ms: number | null
	activeRunId: string | null
	activeProviderId: string | null
	activeCompleted: number
	activeTotal: number
	activeProgressPct: number
	totalSuites: number
	evaluatedSuites: number
	totalCases: number
	totalAudioMs: number
	totalModels: number
	readyModels: number
	totalRuns: number
	completedRuns: number
	totalAiReports: number
	bestNormMerPct: number | null
	avgScore5: number | null
	recentBars: SidebarTelemetryBar[]
}

function classifyBarVisuals(
	score5: number | null,
	normMerPct: number | null,
): { heightPct: number; tone: SidebarTelemetryBar['tone'] } {
	if (score5 !== null) {
		const heightPct = Math.round(Math.max(22, Math.min(100, (score5 / 5) * 100)))
		const tone: SidebarTelemetryBar['tone'] =
			score5 >= 4.2 ? 'success' : score5 >= 3.2 ? 'warning' : 'danger'
		return { heightPct, tone }
	}
	if (normMerPct !== null) {
		const heightPct = Math.round(Math.max(22, Math.min(100, 100 - normMerPct * 3)))
		const tone: SidebarTelemetryBar['tone'] =
			normMerPct <= 5 ? 'success' : normMerPct <= 15 ? 'warning' : 'danger'
		return { heightPct, tone }
	}
	return { heightPct: 30, tone: 'neutral' }
}

export function buildSidebarTelemetrySnapshot(
	overview: OverviewResponse | null,
	liveState: LiveExecutionState,
	locale: Locale = 'en',
): SidebarTelemetrySnapshot {
	const datasets = overview?.datasets ?? []
	const providers = overview?.providers ?? []
	const excluded = new Set(overview?.excludedRunIds ?? [])
	const runs = (overview?.runs ?? []).filter((r) => !excluded.has(r.run.runId))
	const aiEvaluations = overview?.aiEvaluations ?? []

	const totalSuites = datasets.length
	const totalCases = datasets.reduce((sum, ds) => sum + ds.sampleCount, 0)
	const totalAudioMs = datasets.reduce((sum, ds) => sum + ds.totalDurationMs, 0)
	const evaluatedSuiteIds = new Set(runs.map((r) => r.run.datasetId))
	const evaluatedSuites = datasets.filter((ds) => evaluatedSuiteIds.has(ds.datasetId)).length

	const totalModels = providers.length
	const readyModels = providers.filter((p) => p.configured).length

	const completed = runs.filter((r) => r.run.status === 'completed')
	const completedMers = completed
		.map((r) => r.overall?.normMer)
		.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
		.map((v) => v * 100)
	const bestNormMerPct =
		completedMers.length > 0 ? Number(Math.min(...completedMers).toFixed(2)) : null

	const completedScores = completed
		.map((r) => computeRunQualityScore5(r))
		.filter((v): v is number => v !== null && Number.isFinite(v))
	const avgScore5 =
		completedScores.length > 0
			? Number((completedScores.reduce((sum, v) => sum + v, 0) / completedScores.length).toFixed(2))
			: null

	const recentBars: SidebarTelemetryBar[] = [...completed]
		.sort((a, b) => a.run.startedAt.localeCompare(b.run.startedAt))
		.slice(-12)
		.map((item) => {
			const normMer = item.overall?.normMer
			const normMerPct =
				normMer !== null && normMer !== undefined && Number.isFinite(normMer)
					? Number((normMer * 100).toFixed(2))
					: null
			const rawScore = computeRunQualityScore5(item)
			const score5 =
				rawScore !== null && Number.isFinite(rawScore) ? Number(rawScore.toFixed(2)) : null
			const { heightPct, tone } = classifyBarVisuals(score5, normMerPct)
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

	const isRunning =
		Boolean(liveState.activeRunId) ||
		liveState.phase === 'running' ||
		liveState.phase === 'starting'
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

	const activeCompleted = liveState.completed
	const activeTotal = liveState.total
	const activeProgressPct =
		activeTotal > 0
			? Math.min(100, Math.max(0, Math.round((activeCompleted / activeTotal) * 100)))
			: 0

	return {
		status,
		statusLabel,
		lagHealth: classifyLoopLagHealth(liveState.loopLagP99Ms),
		lagP99Ms: liveState.loopLagP99Ms,
		activeRunId: liveState.activeRunId,
		activeProviderId: liveState.providerId,
		activeCompleted,
		activeTotal,
		activeProgressPct,
		totalSuites,
		evaluatedSuites,
		totalCases,
		totalAudioMs,
		totalModels,
		readyModels,
		totalRuns: runs.length,
		completedRuns: completed.length,
		totalAiReports: aiEvaluations.length,
		bestNormMerPct,
		avgScore5,
		recentBars,
	}
}
