import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { Progress } from '@nocoo/basalt/components/progress'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import {
	Activity,
	AlertTriangle,
	CheckCircle2,
	Clock,
	FileWarning,
	Loader2,
	Sparkles,
} from '@nocoo/basalt/icons'
import type { EvaluatedSampleDetail, RunSummaryItem } from '@speedo/shared'
import { useEffect, useMemo, useState } from 'react'
import { AiInsightCard } from '../components/AiInsightCard.tsx'
import {
	CountPill,
	InfoBadge,
	InfoTooltip,
	MerBadge,
	MetricPill,
	RunBadge,
} from '../components/MetricBadges.tsx'
import { ModelChip } from '../components/ModelChip.tsx'
import { ExecutedCasesListSkeleton } from '../components/PageSkeletons.tsx'
import {
	type WorkspacePageBackAction,
	WorkspacePageHeader,
} from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import { useRunSamples } from '../services/use-speedo-hooks.ts'
import {
	formatCallStatusLabel,
	formatEvalModeLabel,
	formatLanguageBadgeLabel,
	formatRunStatusLabel,
	getCallStatusTone,
	getRunStatusTone,
} from '../viewmodels/badge-format.state.ts'
import {
	describeCallStatusTooltip,
	describeLanguageTooltip,
	describeLoopLagTooltip,
	describeModeTooltip,
	describeSliceTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { formatDurationCompact } from '../viewmodels/cases.state.ts'
import {
	type LiveExecutionState,
	type LiveFeedFilter,
	buildFeedFromEvaluatedSamples,
	classifyLoopLagHealth,
	computeLiveProgressMetrics,
	filterLiveFeed,
	formatElapsedCompact,
} from '../viewmodels/live-runs.state.ts'
import { resolveCanonicalModelName } from '../viewmodels/model-identity.state.ts'

export function RunProgressView({
	liveState,
	runs,
	initialRunId,
	back,
	onBackToRuns,
	onOpenReplay,
	onOpenBadCases,
	onOpenAiEval,
}: {
	liveState: LiveExecutionState
	runs: readonly RunSummaryItem[]
	initialRunId?: string
	back?: WorkspacePageBackAction
	onBackToRuns: () => void
	onOpenReplay: (runId: string, sampleId?: string) => void
	onOpenBadCases: (runId: string) => void
	onOpenAiEval: (scope: 'run' | 'group', targetId: string) => void
}) {
	const { locale, t } = useI18n()
	const [nowMs, setNowMs] = useState(() => Date.now())
	const [feedFilter, setFeedFilter] = useState<LiveFeedFilter>('all')
	const [searchQuery, setSearchQuery] = useState('')

	const matchesLiveRun =
		!initialRunId || liveState.activeRunId === initialRunId || liveState.lastRunId === initialRunId

	const hydrateTargetRunId = initialRunId && !matchesLiveRun ? initialRunId : null
	const {
		samples: hydratedDetails,
		loading: hydrating,
		loadedRunId: hydratedRunId,
	} = useRunSamples(hydrateTargetRunId)

	const effectiveState = useMemo((): LiveExecutionState => {
		if (matchesLiveRun && (liveState.phase !== 'idle' || liveState.feed.length > 0)) {
			return liveState
		}
		if (!initialRunId) return liveState
		const summary = runs.find((r) => r.run.runId === initialRunId)
		if (!summary) return liveState
		const feed =
			hydratedRunId === initialRunId
				? buildFeedFromEvaluatedSamples(
						summary.run.runId,
						summary.run.groupId ?? null,
						hydratedDetails,
					)
				: []
		return {
			...liveState,
			phase: summary.run.status === 'running' ? 'running' : 'completed',
			activeRunId: summary.run.status === 'running' ? summary.run.runId : null,
			lastRunId: summary.run.runId,
			activeGroupId: null,
			lastGroupId: summary.run.groupId ?? null,
			activeGroupName: null,
			datasetId: summary.run.datasetId,
			providerId: summary.run.providerId,
			mode: summary.run.mode,
			completed: summary.run.selectedSampleCount,
			total: summary.run.selectedSampleCount,
			startedAt: summary.run.startedAt,
			finishedAt: summary.run.completedAt,
			lastError: null,
			activeSamples: [],
			groupSteps: [
				{
					stepIndex: 0,
					providerId: summary.run.providerId,
					mode: summary.run.mode,
					status: summary.run.status === 'running' ? 'running' : 'completed',
					runId: summary.run.runId,
					completed: summary.run.selectedSampleCount,
					total: summary.run.selectedSampleCount,
				},
			],
			currentStepIndex: 0,
			feed,
		}
	}, [hydratedDetails, hydratedRunId, initialRunId, liveState, matchesLiveRun, runs])

	const isLiveRunning = effectiveState.phase === 'running' || effectiveState.phase === 'starting'

	useEffect(() => {
		if (!isLiveRunning) return
		setNowMs(Date.now())
		const timer = setInterval(() => {
			setNowMs(Date.now())
		}, 1000)
		return () => clearInterval(timer)
	}, [isLiveRunning])

	const metrics = useMemo(
		() => computeLiveProgressMetrics(effectiveState, nowMs),
		[effectiveState, nowMs],
	)
	const filteredFeed = useMemo(
		() => filterLiveFeed(effectiveState.feed, feedFilter, searchQuery),
		[effectiveState.feed, feedFilter, searchQuery],
	)

	const lagHealth = classifyLoopLagHealth(effectiveState.loopLagP99Ms)
	const targetRunId = effectiveState.lastRunId ?? effectiveState.activeRunId
	const isCompleted = effectiveState.phase === 'completed'
	const isFailed = effectiveState.phase === 'failed'
	const isFinished = isCompleted || isFailed

	const phaseTone = getRunStatusTone(effectiveState.phase)
	const phaseLabel = formatRunStatusLabel(effectiveState.phase, locale)

	const subtitleParts: string[] = []
	if (effectiveState.activeGroupName) subtitleParts.push(effectiveState.activeGroupName)
	if (effectiveState.datasetId) subtitleParts.push(effectiveState.datasetId)
	if (effectiveState.providerId && effectiveState.mode) {
		subtitleParts.push(
			`${resolveCanonicalModelName(effectiveState.providerId)} (${effectiveState.mode})`,
		)
	}
	if (effectiveState.groupSteps.length > 1) {
		subtitleParts.push(
			t('runs.progress.modelStep', {
				current: Math.min(effectiveState.currentStepIndex + 1, effectiveState.groupSteps.length),
				total: effectiveState.groupSteps.length,
			}),
		)
	}

	const firstActive = effectiveState.activeSamples[0] ?? null

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				back={back ?? { label: t('runs.progress.backToEvalRuns'), onClick: onBackToRuns }}
				title={t('runs.progress.title')}
				description={
					subtitleParts.length > 0 ? subtitleParts.join(' · ') : t('runs.progress.defaultDesc')
				}
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<InfoBadge
							tone={phaseTone}
							variant="soft"
							dot={isLiveRunning || isCompleted || isFailed}
							tooltip={t('runs.progress.phaseTooltip')}
						>
							{phaseLabel}
						</InfoBadge>
						<InfoBadge
							tone={
								lagHealth === 'saturated'
									? 'danger'
									: lagHealth === 'healthy'
										? 'success'
										: 'neutral'
							}
							variant="soft"
							dot
							className="tabular-nums"
							tooltip={describeLoopLagTooltip(lagHealth, effectiveState.loopLagP99Ms, locale)}
						>
							{t('runs.builder.lagP99')}{' '}
							{effectiveState.loopLagP99Ms !== null
								? `${effectiveState.loopLagP99Ms.toFixed(1)}ms`
								: t('runs.builder.idle')}
						</InfoBadge>
						{isFinished && targetRunId ? (
							<>
								<Button type="button" variant="default" onClick={() => onOpenReplay(targetRunId)}>
									<Activity className="mr-1.5 size-3.5" />
									{t('runs.progress.openReplayCompare')}
								</Button>
								<Button
									type="button"
									variant="secondary"
									onClick={() => onOpenBadCases(targetRunId)}
								>
									<FileWarning className="mr-1.5 size-3.5" />
									{t('runs.progress.badCases')}
								</Button>
								<Button
									type="button"
									variant="secondary"
									onClick={() =>
										onOpenAiEval(
											effectiveState.lastGroupId ? 'group' : 'run',
											effectiveState.lastGroupId ?? targetRunId,
										)
									}
								>
									<Sparkles className="mr-1.5 size-3.5" />
									{t('runs.builder.aiJudge')}
								</Button>
							</>
						) : null}
					</div>
				}
			/>

			<StatGrid columns={4}>
				<StatCard
					label={t('runs.progress.overallProgress')}
					value={`${metrics.overallCompleted} / ${metrics.overallTotal}`}
					subtitle={t('runs.progress.casesRemaining', { count: metrics.remaining })}
					trendContent={
						<CountPill
							count={`${metrics.overallPct}%`}
							tone={isCompleted ? 'success' : isLiveRunning ? 'info' : 'neutral'}
							tooltip={t('runs.progress.overallPctTooltip')}
						/>
					}
				/>
				<StatCard
					label={t('runs.progress.currentCase')}
					value={
						firstActive
							? firstActive.sampleId
							: isCompleted
								? t('runs.progress.stateDone')
								: isFailed
									? t('runs.progress.stateStopped')
									: isLiveRunning
										? t('runs.progress.statePreparing')
										: t('runs.progress.stateNone')
					}
					subtitle={
						firstActive
							? t('runs.progress.inFlightSub', {
									count: effectiveState.activeSamples.length,
									slice: firstActive.slice,
								})
							: isFinished && targetRunId
								? t('runs.progress.runSub', { shortId: targetRunId.slice(-6) })
								: t('runs.progress.waitingRunner')
					}
					trendContent={
						effectiveState.activeSamples.length > 0 ? (
							<InfoBadge tone="info" variant="soft" tooltip={t('runs.progress.activeOrderTooltip')}>
								#{firstActive?.orderIndex}/{effectiveState.total}
							</InfoBadge>
						) : isCompleted ? (
							<InfoBadge tone="success" variant="soft">
								100%
							</InfoBadge>
						) : undefined
					}
				/>
				<StatCard
					label={t('runs.progress.liveAccuracy')}
					value={
						metrics.runningNormMer !== null ? `${(metrics.runningNormMer * 100).toFixed(2)}%` : '—'
					}
					subtitle={t('runs.progress.liveStatusSub', {
						ok: metrics.okCount,
						empty: metrics.emptyCount,
						err: metrics.errorCount,
					})}
					trendContent={
						metrics.runningNormMer !== null ? (
							<MerBadge rate={metrics.runningNormMer} prefix="Avg Norm" />
						) : undefined
					}
				/>
				<StatCard
					label={t('runs.progress.elapsedEta')}
					value={formatElapsedCompact(metrics.elapsedWallMs)}
					subtitle={
						isLiveRunning
							? t('runs.progress.etaPrefix', { eta: formatElapsedCompact(metrics.etaMs) })
							: metrics.avgSampleMs !== null
								? t('runs.progress.avgPerCase', { ms: Math.round(metrics.avgSampleMs) })
								: t('runs.progress.noTimingYet')
					}
					trendContent={
						metrics.avgSampleMs !== null ? (
							<MetricPill
								value={t('runs.progress.msPerCase', { ms: Math.round(metrics.avgSampleMs) })}
								tooltip={t('runs.progress.avgSampleTooltip')}
							/>
						) : undefined
					}
				/>
			</StatGrid>

			{isCompleted && (effectiveState.lastGroupId || targetRunId) ? (
				<AiInsightCard
					scope={effectiveState.lastGroupId ? 'group' : 'run'}
					targetId={(effectiveState.lastGroupId ?? targetRunId) as string}
					defaultExpanded
					compact
					emptyHint={t('runs.progress.aiEmptyHint')}
				/>
			) : null}

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<LayerCard.Title>{t('runs.progress.executionProgress')}</LayerCard.Title>
						{targetRunId ? (
							<RunBadge
								runId={targetRunId}
								providerId={effectiveState.providerId ?? undefined}
								showTime
							/>
						) : null}
					</div>
					<div className="flex flex-wrap items-center gap-2">
						{effectiveState.providerId ? (
							<ModelChip providerId={effectiveState.providerId} size="md" />
						) : null}
						{effectiveState.mode ? (
							<InfoBadge
								tone={effectiveState.mode === 'streaming' ? 'info' : 'neutral'}
								variant="soft"
								tooltip={describeModeTooltip(effectiveState.mode, locale)}
							>
								{formatEvalModeLabel(effectiveState.mode, locale)}
							</InfoBadge>
						) : null}
						{effectiveState.total > 0 ? (
							<InfoBadge
								tone="info"
								variant="soft"
								className="tabular-nums"
								tooltip={t('runs.progress.currentRunPctTooltip')}
							>
								{effectiveState.completed} / {effectiveState.total} ({metrics.currentRunPct}%)
							</InfoBadge>
						) : null}
					</div>
				</LayerCard.Header>
				<LayerCard.Body className="space-y-4">
					<Progress value={metrics.overallPct} />

					{effectiveState.groupSteps.length > 1 ? (
						<div className="space-y-2">
							<div className="text-basalt-sm font-medium text-basalt-muted-foreground">
								{t('runs.progress.modelQueue', { count: effectiveState.groupSteps.length })}
							</div>
							<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
								{effectiveState.groupSteps.map((step) => (
									<div
										key={`${step.stepIndex}-${step.providerId}-${step.mode}`}
										className="flex items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 px-3 py-2"
									>
										<div className="flex min-w-0 items-center gap-1.5">
											<CountPill count={`#${step.stepIndex + 1}`} />
											<ModelChip providerId={step.providerId} size="md" />
											<InfoBadge
												tone={step.mode === 'streaming' ? 'info' : 'neutral'}
												variant="soft"
												tooltip={describeModeTooltip(step.mode, locale)}
											>
												{formatEvalModeLabel(step.mode, locale)}
											</InfoBadge>
										</div>
										<div className="flex shrink-0 items-center gap-1.5">
											<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
												{step.completed}/{step.total}
											</span>
											<InfoBadge tone={getRunStatusTone(step.status)} variant="soft" dot>
												{formatRunStatusLabel(step.status, locale)}
											</InfoBadge>
										</div>
									</div>
								))}
							</div>
						</div>
					) : null}

					{isLiveRunning ? (
						<div className="space-y-2 rounded-basalt-md border border-basalt-border bg-basalt-background/50 p-3.5">
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-2 text-basalt-sm font-semibold">
									<Loader2 className="size-4 animate-spin text-basalt-primary" />
									<span>{t('runs.progress.currentlyProcessing')}</span>
									<CountPill
										count={effectiveState.activeSamples.length}
										tone="info"
										tooltip={t('runs.progress.inFlightTooltip')}
									/>
								</div>
								<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
									{t('runs.progress.ofCompleted', {
										completed: effectiveState.completed,
										total: effectiveState.total,
									})}
								</span>
							</div>

							{effectiveState.activeSamples.length > 0 ? (
								<div className="grid grid-cols-1 gap-2 md:grid-cols-2">
									{effectiveState.activeSamples.map((active) => {
										const sampleStartMs = Date.parse(active.startedAt)
										const activeElapsed = Number.isFinite(sampleStartMs)
											? Math.max(0, nowMs - sampleStartMs)
											: null
										return (
											<div
												key={active.sampleId}
												className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-surface px-3 py-2"
											>
												<div className="flex min-w-0 flex-wrap items-center gap-1.5">
													<CountPill
														count={`#${active.orderIndex}/${effectiveState.total}`}
														tone="info"
													/>
													<Code className="text-basalt-sm">{active.sampleId}</Code>
													<InfoTooltip tooltip={describeSliceTooltip(active.slice, locale)}>
														<TagBadge name={active.slice} size="sm" />
													</InfoTooltip>
													<InfoBadge
														tone="neutral"
														variant="outline"
														tooltip={describeLanguageTooltip(active.language, undefined, locale)}
													>
														{formatLanguageBadgeLabel(active.language, undefined, locale)}
													</InfoBadge>
												</div>
												<div className="flex items-center gap-1.5 text-basalt-xs text-basalt-muted-foreground tabular-nums">
													<MetricPill
														value={formatDurationCompact(active.durationMs)}
														tooltip={t('runs.planReview.caseDurationTooltip')}
													/>
													<span className="inline-flex items-center gap-1">
														<Clock className="size-3" />
														{formatElapsedCompact(activeElapsed)}
													</span>
												</div>
											</div>
										)
									})}
								</div>
							) : (
								<div className="text-basalt-sm text-basalt-muted-foreground">
									{t('runs.progress.initializing')}
								</div>
							)}
						</div>
					) : isCompleted ? (
						<div className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 px-3.5 py-2.5 text-basalt-sm">
							<div className="flex items-center gap-2 font-medium">
								<CheckCircle2 className="size-4 text-basalt-success" />
								<span>
									{t('runs.progress.evalCompleted', {
										completed: metrics.overallCompleted,
										total: metrics.overallTotal,
									})}
								</span>
							</div>
							<span className="text-basalt-muted-foreground tabular-nums">
								{t('runs.progress.totalWallTime', {
									time: formatElapsedCompact(metrics.elapsedWallMs),
								})}
							</span>
						</div>
					) : isFailed ? (
						<div className="flex flex-wrap items-center gap-2 rounded-basalt-md border border-basalt-danger/50 bg-basalt-danger/10 px-3.5 py-2.5 text-basalt-sm text-basalt-danger">
							<AlertTriangle className="size-4 shrink-0" />
							<span>
								{t('runs.progress.endedWithError', {
									error: effectiveState.lastError ?? t('runs.progress.unknownError'),
								})}
							</span>
						</div>
					) : null}
				</LayerCard.Body>
			</LayerCard>

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<LayerCard.Title>{t('runs.progress.completedCases')}</LayerCard.Title>
						<CountPill
							count={`${filteredFeed.length}/${effectiveState.feed.length}`}
							tooltip={t('runs.progress.completedCasesTooltip')}
						/>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<ToggleGroup
							type="single"
							value={feedFilter}
							onValueChange={(v) => {
								if (v) setFeedFilter(v as LiveFeedFilter)
							}}
						>
							<ToggleGroupItem value="all">{t('runs.progress.filterAll')}</ToggleGroupItem>
							<ToggleGroupItem value="ok">{t('runs.progress.filterOk')}</ToggleGroupItem>
							<ToggleGroupItem value="issues">{t('runs.progress.filterIssues')}</ToggleGroupItem>
							<ToggleGroupItem value="high-mer">{t('runs.progress.filterHighMer')}</ToggleGroupItem>
						</ToggleGroup>
						<Input
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							placeholder={t('runs.progress.searchPlaceholder')}
							className="w-56"
						/>
					</div>
				</LayerCard.Header>
				<LayerCard.Body className="space-y-2.5">
					{hydrating ? (
						<ExecutedCasesListSkeleton rows={5} />
					) : filteredFeed.length === 0 ? (
						<div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-basalt-md text-basalt-muted-foreground">
							{isLiveRunning ? (
								<span>{t('runs.progress.waitingFirst')}</span>
							) : effectiveState.feed.length === 0 ? (
								<>
									<span>{t('runs.progress.noActiveRun')}</span>
									<Button type="button" size="sm" variant="secondary" onClick={onBackToRuns}>
										{t('runs.progress.goToEvalRuns')}
									</Button>
								</>
							) : (
								<span>{t('runs.progress.noFilterMatch')}</span>
							)}
						</div>
					) : (
						filteredFeed.map((item) => (
							<div
								key={`${item.runId}-${item.sampleId}-${item.index}`}
								className="space-y-1.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex flex-wrap items-center gap-1.5">
										<CountPill
											count={`${item.index}/${item.total}`}
											tooltip={t('runs.progress.caseIndexTooltip')}
										/>
										<Code className="text-basalt-sm">{item.sampleId}</Code>
										<InfoTooltip tooltip={describeSliceTooltip(item.slice, locale)}>
											<TagBadge name={item.slice} size="sm" />
										</InfoTooltip>
										<InfoBadge
											tone="neutral"
											variant="outline"
											tooltip={describeLanguageTooltip(item.language, undefined, locale)}
										>
											{formatLanguageBadgeLabel(item.language, undefined, locale)}
										</InfoBadge>
									</div>
									<div className="flex flex-wrap items-center gap-1.5">
										<InfoBadge
											tone={getCallStatusTone(item.callStatus)}
											variant="soft"
											dot
											tooltip={describeCallStatusTooltip(item.callStatus, locale)}
										>
											{formatCallStatusLabel(item.callStatus, locale)}
										</InfoBadge>
										{item.normErrorRate !== null ? (
											<MerBadge rate={item.normErrorRate} prefix="Rule" />
										) : null}
										{item.fmtErrorRate !== null ? (
											<MerBadge rate={item.fmtErrorRate} prefix="Fmt" variant="outline" />
										) : null}
										<MetricPill
											value={`${Math.round(item.elapsedMs)}ms`}
											tooltip={t('runs.progress.caseLatencyTooltip')}
										/>
										{item.ttftMs !== null ? (
											<MetricPill
												label="TTFT"
												value={`${Math.round(item.ttftMs)}ms`}
												tone="info"
												tooltip={t('runs.progress.ttftTooltip')}
											/>
										) : null}
										{isFinished ? (
											<Button
												type="button"
												size="sm"
												variant="ghost"
												onClick={() => onOpenReplay(item.runId, item.sampleId)}
											>
												{t('runs.progress.replay')}
											</Button>
										) : null}
									</div>
								</div>
								<div className="text-basalt-sm text-basalt-muted-foreground">
									Ref: {item.refFormatted || t('runs.progress.nonSpeechPlaceholder')}
								</div>
								<div className="text-basalt-base">
									Hyp:{' '}
									{item.errorMessage
										? t('models.inspector.test.errPrefix', { msg: item.errorMessage })
										: item.previewText || t('models.inspector.test.emptyOutput')}
								</div>
							</div>
						))
					)}
				</LayerCard.Body>
			</LayerCard>
		</div>
	)
}
