import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { PageHeader } from '@nocoo/basalt/components/page-header'
import { Progress } from '@nocoo/basalt/components/progress'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import {
	Activity,
	AlertTriangle,
	ArrowLeft,
	CheckCircle2,
	Clock,
	FileWarning,
	Loader2,
	Sparkles,
} from '@nocoo/basalt/icons'
import type { EvaluatedSampleDetail, RunSummaryItem } from '@speedo/shared'
import { useEffect, useMemo, useState } from 'react'
import {
	CountPill,
	InfoBadge,
	InfoTooltip,
	MerBadge,
	MetricPill,
	RunBadge,
} from '../components/MetricBadges.tsx'
import { ModelChip } from '../components/ModelChip.tsx'
import { fetchRunSamples } from '../services/api-client.ts'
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
	onBackToRuns,
	onOpenReplay,
	onOpenBadCases,
	onOpenAiEval,
}: {
	liveState: LiveExecutionState
	runs: readonly RunSummaryItem[]
	initialRunId?: string
	onBackToRuns: () => void
	onOpenReplay: (runId: string, sampleId?: string) => void
	onOpenBadCases: (runId: string) => void
	onOpenAiEval: (scope: 'run' | 'group', targetId: string) => void
}) {
	const [nowMs, setNowMs] = useState(() => Date.now())
	const [feedFilter, setFeedFilter] = useState<LiveFeedFilter>('all')
	const [searchQuery, setSearchQuery] = useState('')
	const [hydratedSamples, setHydratedSamples] = useState<{
		runId: string
		details: EvaluatedSampleDetail[]
	} | null>(null)
	const [hydrating, setHydrating] = useState(false)

	const matchesLiveRun =
		!initialRunId || liveState.activeRunId === initialRunId || liveState.lastRunId === initialRunId

	const effectiveState = useMemo((): LiveExecutionState => {
		if (matchesLiveRun && (liveState.phase !== 'idle' || liveState.feed.length > 0)) {
			return liveState
		}
		if (!initialRunId) return liveState
		const summary = runs.find((r) => r.run.runId === initialRunId)
		if (!summary) return liveState
		const feed =
			hydratedSamples?.runId === initialRunId
				? buildFeedFromEvaluatedSamples(
						summary.run.runId,
						summary.run.groupId ?? null,
						hydratedSamples.details,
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
	}, [hydratedSamples, initialRunId, liveState, matchesLiveRun, runs])

	const isLiveRunning = effectiveState.phase === 'running' || effectiveState.phase === 'starting'

	useEffect(() => {
		if (!isLiveRunning) return
		setNowMs(Date.now())
		const timer = setInterval(() => {
			setNowMs(Date.now())
		}, 1000)
		return () => clearInterval(timer)
	}, [isLiveRunning])

	useEffect(() => {
		if (!initialRunId || matchesLiveRun) return
		if (hydratedSamples?.runId === initialRunId) return
		let cancelled = false
		setHydrating(true)
		fetchRunSamples(initialRunId)
			.then((res) => {
				if (!cancelled) setHydratedSamples({ runId: initialRunId, details: res.samples })
			})
			.catch(() => {
				if (!cancelled) setHydratedSamples(null)
			})
			.finally(() => {
				if (!cancelled) setHydrating(false)
			})
		return () => {
			cancelled = true
		}
	}, [hydratedSamples?.runId, initialRunId, matchesLiveRun])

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

	const phaseTone =
		effectiveState.phase === 'completed'
			? 'success'
			: effectiveState.phase === 'failed'
				? 'danger'
				: isLiveRunning
					? 'info'
					: 'neutral'

	const phaseLabel =
		effectiveState.phase === 'starting'
			? 'Starting'
			: effectiveState.phase === 'running'
				? 'Running'
				: effectiveState.phase === 'completed'
					? 'Completed'
					: effectiveState.phase === 'failed'
						? 'Failed'
						: 'Idle'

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
			`Model ${Math.min(effectiveState.currentStepIndex + 1, effectiveState.groupSteps.length)}/${effectiveState.groupSteps.length}`,
		)
	}

	const firstActive = effectiveState.activeSamples[0] ?? null

	return (
		<div className="space-y-basalt-layout">
			<PageHeader
				title="Run Progress"
				description={
					subtitleParts.length > 0
						? subtitleParts.join(' · ')
						: 'Real-time evaluation execution monitor'
				}
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<InfoBadge
							tone={phaseTone}
							variant="soft"
							dot={isLiveRunning || isCompleted || isFailed}
							tooltip="当前评测任务的实时执行生命周期状态"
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
							tooltip={describeLoopLagTooltip(lagHealth, effectiveState.loopLagP99Ms)}
						>
							Lag P99:{' '}
							{effectiveState.loopLagP99Ms !== null
								? `${effectiveState.loopLagP99Ms.toFixed(1)}ms`
								: 'idle'}
						</InfoBadge>
						<Button type="button" size="sm" variant="outline" onClick={onBackToRuns}>
							<ArrowLeft className="mr-1.5 size-3.5" />
							Back to Eval Runs
						</Button>
						{isFinished && targetRunId ? (
							<>
								<Button
									type="button"
									size="sm"
									variant="default"
									onClick={() => onOpenReplay(targetRunId)}
								>
									<Activity className="mr-1.5 size-3.5" />
									Open Replay & Compare
								</Button>
								<Button
									type="button"
									size="sm"
									variant="secondary"
									onClick={() => onOpenBadCases(targetRunId)}
								>
									<FileWarning className="mr-1.5 size-3.5" />
									Bad Cases
								</Button>
								<Button
									type="button"
									size="sm"
									variant="secondary"
									onClick={() =>
										onOpenAiEval(
											effectiveState.lastGroupId ? 'group' : 'run',
											effectiveState.lastGroupId ?? targetRunId,
										)
									}
								>
									<Sparkles className="mr-1.5 size-3.5" />
									AI Judge
								</Button>
							</>
						) : null}
					</div>
				}
			/>

			<StatGrid columns={4}>
				<StatCard
					label="Overall Progress"
					value={`${metrics.overallCompleted} / ${metrics.overallTotal}`}
					subtitle={`${metrics.remaining} cases remaining`}
					trendContent={
						<CountPill
							count={`${metrics.overallPct}%`}
							tone={isCompleted ? 'success' : isLiveRunning ? 'info' : 'neutral'}
							tooltip="本次单次评测或对比组队列全部 Case 的总体完成比例"
						/>
					}
				/>
				<StatCard
					label="Current Case"
					value={
						firstActive
							? firstActive.sampleId
							: isCompleted
								? 'All Done'
								: isFailed
									? 'Stopped'
									: isLiveRunning
										? 'Preparing...'
										: 'None'
					}
					subtitle={
						firstActive
							? `${effectiveState.activeSamples.length} in flight · ${firstActive.slice}`
							: isFinished && targetRunId
								? `Run ${targetRunId.slice(-6)}`
								: 'Waiting for runner'
					}
					trendContent={
						effectiveState.activeSamples.length > 0 ? (
							<InfoBadge tone="info" variant="soft" tooltip="当前正在调用模型推理的活跃 Case 序号">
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
					label="Live Accuracy"
					value={
						metrics.runningNormMer !== null ? `${(metrics.runningNormMer * 100).toFixed(2)}%` : '—'
					}
					subtitle={`OK ${metrics.okCount} · Empty ${metrics.emptyCount} · Err ${metrics.errorCount}`}
					trendContent={
						metrics.runningNormMer !== null ? (
							<MerBadge rate={metrics.runningNormMer} prefix="Avg Norm" />
						) : undefined
					}
				/>
				<StatCard
					label="Elapsed & ETA"
					value={formatElapsedCompact(metrics.elapsedWallMs)}
					subtitle={
						isLiveRunning
							? `ETA ${formatElapsedCompact(metrics.etaMs)}`
							: metrics.avgSampleMs !== null
								? `Avg ${Math.round(metrics.avgSampleMs)}ms / case`
								: 'No timing yet'
					}
					trendContent={
						metrics.avgSampleMs !== null ? (
							<MetricPill
								value={`${Math.round(metrics.avgSampleMs)}ms/case`}
								tooltip="已完成 Case 的平均端到端请求耗时"
							/>
						) : undefined
					}
				/>
			</StatGrid>

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<LayerCard.Title>Execution Progress</LayerCard.Title>
						{targetRunId ? <RunBadge runId={targetRunId} showTime /> : null}
					</div>
					<div className="flex flex-wrap items-center gap-2">
						{effectiveState.providerId ? (
							<ModelChip providerId={effectiveState.providerId} size="md" />
						) : null}
						{effectiveState.mode ? (
							<InfoBadge
								tone={effectiveState.mode === 'streaming' ? 'info' : 'neutral'}
								variant="soft"
								tooltip={describeModeTooltip(effectiveState.mode)}
							>
								{effectiveState.mode}
							</InfoBadge>
						) : null}
						{effectiveState.total > 0 ? (
							<InfoBadge
								tone="info"
								variant="soft"
								className="tabular-nums"
								tooltip="当前执行 Run 的 Case 完成进度"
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
								Model Queue ({effectiveState.groupSteps.length} runs)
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
												tooltip={describeModeTooltip(step.mode)}
											>
												{step.mode}
											</InfoBadge>
										</div>
										<div className="flex shrink-0 items-center gap-1.5">
											<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
												{step.completed}/{step.total}
											</span>
											<InfoBadge
												tone={
													step.status === 'completed'
														? 'success'
														: step.status === 'running'
															? 'info'
															: step.status === 'failed'
																? 'danger'
																: 'neutral'
												}
												variant="soft"
												dot
											>
												{step.status}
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
									<span>Currently Processing</span>
									<CountPill
										count={effectiveState.activeSamples.length}
										tone="info"
										tooltip="当前并发执行中的 Case 数（Batch 并发或 Streaming 逐句）"
									/>
								</div>
								<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
									{effectiveState.completed} of {effectiveState.total} completed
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
													<InfoTooltip tooltip={describeSliceTooltip(active.slice)}>
														<TagBadge name={active.slice} size="sm" />
													</InfoTooltip>
													<InfoBadge
														tone="neutral"
														variant="outline"
														tooltip={describeLanguageTooltip(active.language)}
													>
														{active.language}
													</InfoBadge>
												</div>
												<div className="flex items-center gap-1.5 text-basalt-xs text-basalt-muted-foreground tabular-nums">
													<MetricPill
														value={formatDurationCompact(active.durationMs)}
														tooltip="该 Case 音频时长"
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
									Initializing model / queuing next case...
								</div>
							)}
						</div>
					) : isCompleted ? (
						<div className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 px-3.5 py-2.5 text-basalt-sm">
							<div className="flex items-center gap-2 font-medium">
								<CheckCircle2 className="size-4 text-basalt-success" />
								<span>
									Evaluation completed ({metrics.overallCompleted} / {metrics.overallTotal} cases)
								</span>
							</div>
							<span className="text-basalt-muted-foreground tabular-nums">
								Total wall time: {formatElapsedCompact(metrics.elapsedWallMs)}
							</span>
						</div>
					) : isFailed ? (
						<div className="flex flex-wrap items-center gap-2 rounded-basalt-md border border-basalt-danger/50 bg-basalt-danger/10 px-3.5 py-2.5 text-basalt-sm text-basalt-danger">
							<AlertTriangle className="size-4 shrink-0" />
							<span>Run ended with error: {effectiveState.lastError ?? 'Unknown error'}</span>
						</div>
					) : null}
				</LayerCard.Body>
			</LayerCard>

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<LayerCard.Title>Completed Cases</LayerCard.Title>
						<CountPill
							count={`${filteredFeed.length}/${effectiveState.feed.length}`}
							tooltip="已完成推理并即时评分的 Case 列表（最新完成的置顶显示）"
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
							<ToggleGroupItem value="all">All</ToggleGroupItem>
							<ToggleGroupItem value="ok">OK</ToggleGroupItem>
							<ToggleGroupItem value="issues">Issues</ToggleGroupItem>
							<ToggleGroupItem value="high-mer">MER ≥ 15%</ToggleGroupItem>
						</ToggleGroup>
						<Input
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							placeholder="Filter case ID, slice, text..."
							className="w-56"
						/>
					</div>
				</LayerCard.Header>
				<LayerCard.Body className="space-y-2.5">
					{hydrating ? (
						<LayerCard.Loading label="Loading completed cases..." />
					) : filteredFeed.length === 0 ? (
						<div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-basalt-md text-basalt-muted-foreground">
							{isLiveRunning ? (
								<span>Waiting for the first case to complete...</span>
							) : effectiveState.feed.length === 0 ? (
								<>
									<span>No active or recent evaluation run in this session.</span>
									<Button type="button" size="sm" variant="secondary" onClick={onBackToRuns}>
										Go to Eval Runs
									</Button>
								</>
							) : (
								<span>No completed cases match the current filter.</span>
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
											tooltip="已完成 Case 序号 / 当前 Run 总 Case 数"
										/>
										<Code className="text-basalt-sm">{item.sampleId}</Code>
										<InfoTooltip tooltip={describeSliceTooltip(item.slice)}>
											<TagBadge name={item.slice} size="sm" />
										</InfoTooltip>
										<InfoBadge
											tone="neutral"
											variant="outline"
											tooltip={describeLanguageTooltip(item.language)}
										>
											{item.language}
										</InfoBadge>
									</div>
									<div className="flex flex-wrap items-center gap-1.5">
										<InfoBadge
											tone={item.callStatus === 'ok' ? 'success' : 'danger'}
											variant="soft"
											dot
											tooltip={describeCallStatusTooltip(item.callStatus)}
										>
											{item.callStatus}
										</InfoBadge>
										{item.normErrorRate !== null ? (
											<MerBadge rate={item.normErrorRate} prefix="Norm" />
										) : null}
										{item.fmtErrorRate !== null ? (
											<MerBadge rate={item.fmtErrorRate} prefix="Fmt" variant="outline" />
										) : null}
										<MetricPill
											value={`${Math.round(item.elapsedMs)}ms`}
											tooltip="单条 Case 请求端到端耗时"
										/>
										{item.ttftMs !== null ? (
											<MetricPill
												label="TTFT"
												value={`${Math.round(item.ttftMs)}ms`}
												tone="info"
												tooltip="流式首 Token 响应时间"
											/>
										) : null}
										{isFinished ? (
											<Button
												type="button"
												size="sm"
												variant="ghost"
												onClick={() => onOpenReplay(item.runId, item.sampleId)}
											>
												Replay
											</Button>
										) : null}
									</div>
								</div>
								<div className="text-basalt-sm text-basalt-muted-foreground">
									Ref: {item.refFormatted || '(Non-Speech)'}
								</div>
								<div className="text-basalt-base">
									Hyp:{' '}
									{item.errorMessage ? `ERR: ${item.errorMessage}` : item.previewText || '(empty)'}
								</div>
							</div>
						))
					)}
				</LayerCard.Body>
			</LayerCard>
		</div>
	)
}
