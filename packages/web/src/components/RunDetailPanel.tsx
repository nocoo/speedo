import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { DescriptionList } from '@nocoo/basalt/components/description-list'
import { Field } from '@nocoo/basalt/components/field'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { Activity, ArrowLeftRight, FileWarning, Play, Sparkles } from '@nocoo/basalt/icons'
import type { EvaluatedSampleDetail, RunSummaryItem, SemanticJudgeSeverity } from '@speedo/shared'
import { useMemo, useRef, useState } from 'react'
import { formatAuditTagLabel } from '../viewmodels/bad-cases.state.ts'
import {
	formatCallStatusLabel,
	formatEvalModeLabel,
	formatLanguageBadgeLabel,
	formatRunStatusLabel,
	getCallStatusTone,
	getRunStatusTone,
} from '../viewmodels/badge-format.state.ts'
import {
	describeAuditTagTooltip,
	describeCallStatusTooltip,
	describeLanguageTooltip,
	describeModeTooltip,
	describeRedlineGuardTooltip,
	describeRtfxTooltip,
	describeSliceTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { formatDurationCompact } from '../viewmodels/cases.state.ts'
import { buildSpecialistMetricsCards } from '../viewmodels/dashboards.state.ts'
import { formatNormalizedErasurePct } from '../viewmodels/format-metrics.state.ts'
import { evaluateRedlines } from '../viewmodels/leaderboard-compare.state.ts'
import { formatElapsedCompact } from '../viewmodels/live-runs.state.ts'
import { LIST_PAGE_SIZE_OPTIONS, computePageBounds } from '../viewmodels/pagination.state.ts'
import {
	type RunCaseFilter,
	type RunCaseSort,
	type RunSliceBreakdownRow,
	buildRunSliceBreakdown,
	computeRunExecutionStats,
	extractRunEnvFacts,
	filterAndSortRunCases,
	pickBestComparePeer,
	summarizeRunSelector,
} from '../viewmodels/run-detail.state.ts'
import { formatRunTimestamp } from '../viewmodels/run-identity.state.ts'
import { AiInsightCard } from './AiInsightCard.tsx'
import { ListPager } from './ListPager.tsx'
import {
	CountPill,
	InfoBadge,
	InfoTooltip,
	MerBadge,
	MetricPill,
	RunBadge,
	RunSelectOption,
	VocabBadge,
} from './MetricBadges.tsx'
import { ModelChip } from './ModelChip.tsx'
import { ExecutedCasesListSkeleton, SliceBreakdownSkeleton } from './PageSkeletons.tsx'
import { SearchInput } from './SearchInput.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './Select.tsx'
import { SuiteChip } from './SuiteChip.tsx'

const DETAIL_CASES_PAGE_SIZE = 30

function getSemanticSeverityBadge(severity: SemanticJudgeSeverity): {
	label: string
	tone: 'success' | 'info' | 'warning' | 'danger'
} {
	switch (severity) {
		case 'equivalent':
			return { label: 'Sem: Equivalent', tone: 'success' }
		case 'minor':
			return { label: 'Sem: Minor', tone: 'info' }
		case 'moderate':
			return { label: 'Sem: Moderate', tone: 'warning' }
		case 'critical':
			return { label: 'Sem: Critical', tone: 'danger' }
	}
}

export function RunDetailPanel({
	runs,
	selectedRun,
	runSamples,
	loadingSamples,
	loadingSlices = false,
	onSelectRun,
	onReplayCase,
	onCompareWith,
	onOpenBadCases,
	onOpenAiEval,
	onTriggerSemanticJudge,
	semanticJudging,
}: {
	runs: readonly RunSummaryItem[]
	selectedRun: RunSummaryItem | null
	runSamples: readonly EvaluatedSampleDetail[]
	loadingSamples: boolean
	loadingSlices?: boolean
	onSelectRun: (runId: string) => void
	onReplayCase: (sampleId: string) => void
	onCompareWith: (baselineRunId: string, candidateRunId: string) => void
	onOpenBadCases: (runId: string) => void
	onOpenAiEval: (scope: 'run' | 'group', targetId: string) => void
	onTriggerSemanticJudge?: (runId: string) => void
	semanticJudging?: boolean
}) {
	const [caseFilter, setCaseFilter] = useState<RunCaseFilter>('all')
	const [sliceFilter, setSliceFilter] = useState<string>('all')
	const [sortBy, setSortBy] = useState<RunCaseSort>('order')
	const [query, setQuery] = useState('')
	const [page, setPage] = useState(1)
	const [pageSize, setPageSize] = useState(DETAIL_CASES_PAGE_SIZE)
	const executedCasesCardRef = useRef<HTMLDivElement>(null)

	const run = selectedRun?.run ?? null
	const overall = selectedRun?.overall ?? null

	const stats = useMemo(
		() => (run ? computeRunExecutionStats(run, runSamples) : null),
		[run, runSamples],
	)
	const envFacts = useMemo(() => (run ? extractRunEnvFacts(run.envSnapshot) : null), [run])
	const sliceRows = useMemo(
		() => (selectedRun ? buildRunSliceBreakdown(selectedRun.slices) : []),
		[selectedRun],
	)
	const redline = useMemo(
		() => (selectedRun ? evaluateRedlines(selectedRun, overall) : null),
		[selectedRun, overall],
	)
	const comparePeerId = useMemo(
		() => (selectedRun ? pickBestComparePeer(selectedRun, runs) : null),
		[selectedRun, runs],
	)
	const selectorPills = useMemo(() => (run ? summarizeRunSelector(run.selector) : []), [run])
	const specialistCards = useMemo(
		() => buildSpecialistMetricsCards(overall?.extMetrics),
		[overall?.extMetrics],
	)

	const availableSlices = useMemo(() => {
		const set = new Set<string>()
		for (const item of runSamples) {
			set.add(item.sample.tags.slice)
		}
		return [...set].sort()
	}, [runSamples])

	const filteredCases = useMemo(
		() =>
			filterAndSortRunCases(runSamples, { filter: caseFilter, slice: sliceFilter, query, sortBy }),
		[runSamples, caseFilter, sliceFilter, query, sortBy],
	)

	const pageBounds = useMemo(
		() => computePageBounds(page, filteredCases.length, pageSize),
		[page, filteredCases.length, pageSize],
	)
	const safePage = pageBounds.safePage
	const totalPages = pageBounds.totalPages
	const pagedCases = useMemo(
		() => filteredCases.slice(pageBounds.startIndex, pageBounds.endIndex),
		[filteredCases, pageBounds.startIndex, pageBounds.endIndex],
	)

	if (!selectedRun || !run || !stats || !envFacts || !redline) {
		return (
			<LayerCard>
				<LayerCard.Empty title="Select a run to inspect execution details" />
			</LayerCard>
		)
	}

	const sliceCols: DataTableColumn<RunSliceBreakdownRow>[] = [
		{
			id: 'slice',
			header: 'Slice',
			accessor: (row) => (
				<Button
					type="button"
					size="sm"
					variant="ghost"
					className="h-auto px-1 py-0.5"
					onClick={() => {
						setSliceFilter((prev) => (prev === row.sliceLabel ? 'all' : row.sliceLabel))
						setPage(1)
					}}
				>
					<TagBadge name={row.sliceLabel} size="sm" />
				</Button>
			),
		},
		{
			id: 'cases',
			header: 'Cases',
			textAlign: 'end',
			accessor: (row) => (
				<span className="text-basalt-sm tabular-nums">
					{row.sampleCount} ({row.speechSampleCount} sp)
				</span>
			),
			sortValue: (row) => row.sampleCount,
		},
		{
			id: 'normMer',
			header: 'Unified MER',
			textAlign: 'end',
			accessor: (row) => (
				<div className="flex flex-col items-end gap-0.5">
					<MerBadge pct={row.normMerPct} />
					{row.semMerPct !== null ? (
						<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
							Rule {row.ruleMerPct !== null ? `${row.ruleMerPct.toFixed(1)}%` : '—'} · Sem{' '}
							{row.semMerPct.toFixed(1)}%
							{row.cerPct !== null ? ` · CER ${row.cerPct.toFixed(1)}%` : ''}
						</span>
					) : null}
				</div>
			),
			sortValue: (row) => row.normMerPct ?? 999,
		},
		{
			id: 'fmtMer',
			header: 'Fmt MER',
			textAlign: 'end',
			accessor: (row) => (
				<span className="text-basalt-sm text-basalt-muted-foreground tabular-nums">
					{row.fmtMerPct !== null ? `${row.fmtMerPct.toFixed(2)}%` : '—'}
				</span>
			),
			sortValue: (row) => row.fmtMerPct ?? 999,
		},
		{
			id: 'sdi',
			header: 'S / D / I',
			textAlign: 'end',
			accessor: (row) => (
				<span className="text-basalt-sm tabular-nums">
					{row.subRatePct !== null
						? `${row.subRatePct.toFixed(1)} / ${(row.delRatePct ?? 0).toFixed(1)} / ${(row.insRatePct ?? 0).toFixed(1)}%`
						: '—'}
				</span>
			),
		},
		{
			id: 'entity',
			header: 'Entity FNR',
			textAlign: 'end',
			accessor: (row) => (
				<span className="text-basalt-sm tabular-nums">
					{row.entityFnrPct !== null ? `${row.entityFnrPct.toFixed(1)}%` : '—'}
				</span>
			),
		},
		{
			id: 'perf',
			header: run.mode === 'streaming' ? 'TTFT · Stable P90' : 'RTFx',
			textAlign: 'end',
			accessor: (row) =>
				run.mode === 'streaming' ? (
					<span className="text-basalt-sm tabular-nums">
						{row.ttftP50Ms !== null ? `${Math.round(row.ttftP50Ms)}ms` : '—'} ·{' '}
						{row.stableLatencyP90Ms !== null ? `${Math.round(row.stableLatencyP90Ms)}ms` : '—'}
					</span>
				) : (
					<span className="text-basalt-sm tabular-nums">
						{row.rtfxThroughput !== null ? `${row.rtfxThroughput.toFixed(1)}x` : '—'}
					</span>
				),
		},
		{
			id: 'errors',
			header: 'Fail / Empty',
			textAlign: 'end',
			accessor: (row) => (
				<span className="text-basalt-sm text-basalt-muted-foreground tabular-nums">
					{row.failureRatePct.toFixed(1)}% / {row.emptyRatePct.toFixed(1)}%
				</span>
			),
		},
	]

	const hotwords = run.invokeConfig.hotwords ?? []

	return (
		<div className="space-y-basalt-layout">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<div className="min-w-0 flex-1 max-w-xl">
					<Field label="Run">
						<Select value={run.runId} onValueChange={onSelectRun}>
							<SelectTrigger>
								<SelectValue placeholder="Select Run" />
							</SelectTrigger>
							<SelectContent>
								{runs.map((r) => (
									<SelectItem key={r.run.runId} value={r.run.runId}>
										<RunSelectOption run={r.run} />
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</Field>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{comparePeerId ? (
						<Button
							type="button"
							variant="outline"
							onClick={() => onCompareWith(run.runId, comparePeerId)}
						>
							<ArrowLeftRight className="mr-1.5 size-3.5" />
							Compare
						</Button>
					) : null}
					<Button type="button" variant="outline" onClick={() => onOpenBadCases(run.runId)}>
						<FileWarning className="mr-1.5 size-3.5" />
						Bad Cases
					</Button>
					<Button
						type="button"
						variant="outline"
						onClick={() => {
							const firstId = runSamples[0]?.sample.sampleId
							if (firstId) onReplayCase(firstId)
						}}
						disabled={runSamples.length === 0}
					>
						<Play className="mr-1.5 size-3.5" />
						Open Replay
					</Button>
					{onTriggerSemanticJudge ? (
						<Button
							type="button"
							variant="outline"
							disabled={semanticJudging}
							onClick={() => onTriggerSemanticJudge(run.runId)}
						>
							<Sparkles className="mr-1.5 size-3.5" />
							{semanticJudging
								? 'Judging Semantics...'
								: overall?.extMetrics?.semMer !== undefined && overall.extMetrics.semMer !== null
									? 'Re-run Semantic'
									: 'Semantic Judge'}
						</Button>
					) : null}
					<Button type="button" variant="secondary" onClick={() => onOpenAiEval('run', run.runId)}>
						<Sparkles className="mr-1.5 size-3.5" />
						AI Judge
					</Button>
				</div>
			</div>

			<StatGrid columns={4}>
				<StatCard
					label={
						overall?.extMetrics?.unifiedMer !== undefined && overall.extMetrics.unifiedMer !== null
							? 'Quality (Unified MER)'
							: 'Quality (Rule MER)'
					}
					value={
						overall?.extMetrics?.unifiedMer !== undefined && overall.extMetrics.unifiedMer !== null
							? `${(overall.extMetrics.unifiedMer * 100).toFixed(2)}%`
							: overall?.normMer !== null && overall?.normMer !== undefined
								? `${(overall.normMer * 100).toFixed(2)}%`
								: 'N/A'
					}
					subtitle={
						overall?.extMetrics?.semMer !== undefined && overall.extMetrics.semMer !== null
							? `Rule ${overall.normMer !== null ? `${(overall.normMer * 100).toFixed(2)}%` : '—'} · Sem ${(overall.extMetrics.semMer * 100).toFixed(2)}% · CER ${((overall.extMetrics.criticalErrorRate ?? 0) * 100).toFixed(1)}%`
							: overall?.fmtMer !== null && overall?.fmtMer !== undefined
								? `Fmt MER ${(overall.fmtMer * 100).toFixed(2)}% · Sem Pending`
								: 'Fmt MER N/A'
					}
					trendContent={
						<InfoBadge
							tone={redline.passed ? 'success' : 'danger'}
							variant="soft"
							dot
							tooltip={describeRedlineGuardTooltip(redline.passed, redline.reasons)}
						>
							{redline.passed ? 'Redlines Pass' : (redline.reasons[0] ?? 'Redline Fail')}
						</InfoBadge>
					}
				/>
				<StatCard
					label="Execution Outcome"
					value={`${stats.okCount} / ${stats.totalCases} OK`}
					subtitle={`Empty ${stats.emptyCount} · Err ${stats.errorCount} · Redlines ${stats.redlineBreachCount}`}
					trendContent={
						<InfoBadge
							tone={getRunStatusTone(run.status)}
							variant="soft"
							dot
							tooltip={describeCallStatusTooltip(run.status)}
						>
							{formatRunStatusLabel(run.status)}
						</InfoBadge>
					}
				/>
				<StatCard
					label="Wall Time & Speed"
					value={formatElapsedCompact(stats.wallDurationMs)}
					subtitle={`Audio ${formatDurationCompact(stats.totalAudioMs)} · ${stats.avgCaseMs !== null ? `${stats.avgCaseMs}ms/case` : '—'}`}
					trendContent={
						run.mode === 'batch' && overall?.rtfxThroughput !== null && overall?.rtfxThroughput ? (
							<InfoBadge
								tone="info"
								variant="outline"
								tooltip={describeRtfxTooltip(overall.rtfxThroughput)}
							>
								{overall.rtfxThroughput.toFixed(1)}x RTFx
							</InfoBadge>
						) : run.mode === 'streaming' && overall?.ttftP50Ms !== null && overall?.ttftP50Ms ? (
							<MetricPill
								label="TTFT P50"
								value={`${Math.round(overall.ttftP50Ms)}ms`}
								tone="info"
							/>
						) : undefined
					}
				/>
				<StatCard
					label="Model & Suite"
					status={<ModelChip providerId={run.providerId} size="md" />}
					subtitle={`${run.datasetId} · ${formatRunTimestamp(run.startedAt, run.runId)}`}
					trendContent={
						<div className="flex items-center gap-1.5">
							<InfoBadge
								tone={run.mode === 'streaming' ? 'info' : 'neutral'}
								variant="soft"
								tooltip={describeModeTooltip(run.mode)}
							>
								{formatEvalModeLabel(run.mode)}
							</InfoBadge>
							{run.mode === 'streaming' ? (
								<InfoBadge
									tone={run.invokeConfig.vadMode === 'server_vad' ? 'success' : 'neutral'}
									variant="outline"
									tooltip={
										run.invokeConfig.vadMode === 'server_vad'
											? '使用服务端原生 Server VAD 判停并测量真实 Endpoint (EoT) 延迟'
											: '使用客户端 850ms RMS 静音门限触发音频提交（Client RMS）'
									}
								>
									{run.invokeConfig.vadMode === 'server_vad' ? 'Server VAD' : 'Client RMS'}
								</InfoBadge>
							) : null}
							<VocabBadge run={run} showBaseline />
						</div>
					}
				/>
			</StatGrid>

			<AiInsightCard
				scope="run"
				targetId={run.runId}
				latestRelatedRunAt={run.completedAt}
				compact
			/>

			{specialistCards.length > 0 ? (
				<LayerCard>
					<LayerCard.Header divided>
						<div className="flex flex-wrap items-center gap-2">
							<LayerCard.Title>Specialist Diagnostics</LayerCard.Title>
							<CountPill
								count={`${specialistCards.length} signals`}
								tone="info"
								tooltip="基于双尺体系 (norm-ts-v3.0.0 + sem-judge-v1.0.0) 产出的语义裁判与高阶专项指标：Unified MER、Sem-MER、CER、繁简字形差异、热词 B-WER/U-WER、标点 F1、ITN FSPR、词时间戳 WBE/WTS 与多说话人 cpWER/tcpWER"
							/>
						</div>
					</LayerCard.Header>
					<LayerCard.Body>
						<div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
							{specialistCards.map((card) => (
								<InfoTooltip
									key={card.id}
									className="flex w-full cursor-help"
									tooltip={card.tooltip}
								>
									<div className="flex w-full flex-col justify-between rounded-basalt-md border border-basalt-border/70 bg-basalt-background/50 p-3 transition-colors hover:border-basalt-primary/40">
										<div className="flex items-center justify-between gap-1.5">
											<span className="truncate text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
												{card.label}
											</span>
											<InfoBadge tone={card.tone} variant="soft" dot>
												{card.tone === 'success'
													? 'Good'
													: card.tone === 'danger'
														? 'Alert'
														: card.tone === 'warning'
															? 'Watch'
															: 'Info'}
											</InfoBadge>
										</div>
										<div className="mt-1.5 text-basalt-lg font-semibold text-basalt-foreground tabular-nums">
											{card.value}
										</div>
										<div className="mt-0.5 truncate text-basalt-xs text-basalt-muted-foreground tabular-nums">
											{card.subLabel}
										</div>
									</div>
								</InfoTooltip>
							))}
						</div>
					</LayerCard.Body>
				</LayerCard>
			) : null}

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<LayerCard.Title>Execution Config & Environment</LayerCard.Title>
						<RunBadge
							runId={run.runId}
							providerId={run.providerId}
							startedAt={run.startedAt}
							showTime
							interactive={false}
						/>
					</div>
					{stats.auditedCount > 0 ? (
						<CountPill
							count={`${stats.auditedCount} audited`}
							tone="info"
							tooltip="该 Run 中已完成人工复核打标的 Case 数"
						/>
					) : null}
				</LayerCard.Header>
				<LayerCard.Body className="grid grid-cols-1 gap-basalt-layout lg:grid-cols-2">
					<DescriptionList columns={2}>
						<DescriptionList.Item term="Suite">
							<SuiteChip datasetId={run.datasetId} size="sm" />
						</DescriptionList.Item>
						<DescriptionList.Item term="Selector">
							<div className="flex flex-wrap gap-1">
								{selectorPills.map((pill) => (
									<MetricPill key={pill} value={pill} />
								))}
							</div>
						</DescriptionList.Item>
						<DescriptionList.Item term="Invoke Config">
							<span className="text-basalt-sm tabular-nums">
								{run.mode === 'batch'
									? `concurrency=${run.invokeConfig.concurrency ?? 2}`
									: `concurrency=${run.invokeConfig.concurrency ?? 1}x · chunk=${run.invokeConfig.chunkMs ?? 100}ms · vad=${run.invokeConfig.vadMode ?? 'client_rms'}`}
								{` · timeout=${Math.round((run.invokeConfig.timeoutMs ?? 90_000) / 1000)}s`}
							</span>
						</DescriptionList.Item>
						<DescriptionList.Item term="Vocabulary">
							<div className="space-y-1.5">
								<VocabBadge run={run} showBaseline />
								{hotwords.length > 0 ? (
									<div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto pr-1">
										{hotwords.map((term) => (
											<TagBadge key={term} name={term} size="sm" />
										))}
									</div>
								) : null}
							</div>
						</DescriptionList.Item>
						<DescriptionList.Item term="Normalizer">
							<Code className="text-basalt-xs">{run.normalizerVersion}</Code>
						</DescriptionList.Item>
						<DescriptionList.Item term="Hashes">
							<span className="text-basalt-xs text-basalt-muted-foreground font-mono">
								set:{run.selectedSamplesSha256.slice(0, 10)} · cfg:
								{run.configFingerprint.slice(0, 10)}
							</span>
						</DescriptionList.Item>
					</DescriptionList>

					<DescriptionList columns={2}>
						<DescriptionList.Item term="Host">
							<span className="text-basalt-sm">
								{envFacts.hostname ?? '—'} ({envFacts.platform ?? '—'})
							</span>
						</DescriptionList.Item>
						<DescriptionList.Item term="CPU & Runtime">
							<span className="text-basalt-sm">
								{envFacts.cpuModel ?? '—'}
								{envFacts.cpuCores !== null ? ` (${envFacts.cpuCores}c)` : ''}
								{envFacts.bunVersion ? ` · Bun ${envFacts.bunVersion}` : ''}
							</span>
						</DescriptionList.Item>
						<DescriptionList.Item term="Started">{run.startedAt}</DescriptionList.Item>
						<DescriptionList.Item term="Completed">
							{run.completedAt ?? 'In progress'}
						</DescriptionList.Item>
						{run.mode === 'streaming' ? (
							<>
								<DescriptionList.Item term="Loop Lag">
									<span className="text-basalt-sm tabular-nums">
										P50{' '}
										{envFacts.loopLagP50Ms !== null ? `${envFacts.loopLagP50Ms.toFixed(2)}ms` : '—'}{' '}
										· P99{' '}
										{envFacts.loopLagP99Ms !== null ? `${envFacts.loopLagP99Ms.toFixed(2)}ms` : '—'}{' '}
										· Max{' '}
										{envFacts.loopLagMaxMs !== null ? `${envFacts.loopLagMaxMs.toFixed(2)}ms` : '—'}
									</span>
								</DescriptionList.Item>
								<DescriptionList.Item term="Late Chunks">
									<span className="text-basalt-sm tabular-nums">
										{envFacts.totalLateChunks ?? 0} / {envFacts.totalSentChunks ?? 0} (
										{envFacts.lateChunkPct !== null
											? `${(envFacts.lateChunkPct * 100).toFixed(2)}%`
											: '0.00%'}
										)
									</span>
								</DescriptionList.Item>
							</>
						) : null}
					</DescriptionList>
				</LayerCard.Body>
			</LayerCard>

			{loadingSlices && sliceRows.length === 0 ? (
				<SliceBreakdownSkeleton rows={5} />
			) : sliceRows.length > 0 ? (
				<LayerCard>
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<LayerCard.Title>Slice Breakdown</LayerCard.Title>
							<CountPill
								count={sliceRows.length}
								tooltip="按 Slice 聚合的明细指标（点击 Slice 徽章可联动过滤下方 Executed Cases）"
							/>
						</div>
						{sliceFilter !== 'all' ? (
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => {
									setSliceFilter('all')
									setPage(1)
								}}
							>
								Reset Slice ({sliceFilter})
							</Button>
						) : null}
					</LayerCard.Header>
					<DataTable
						edge="attached"
						data={sliceRows}
						columns={sliceCols}
						density="compact"
						getRowId={(r) => r.sliceKey}
						aria-label="Run slice breakdown"
					/>
				</LayerCard>
			) : null}

			<div ref={executedCasesCardRef}>
				<LayerCard>
					<LayerCard.Header divided>
						<div className="flex flex-wrap items-center gap-2">
							<LayerCard.Title>Executed Cases</LayerCard.Title>
							<CountPill
								count={`${filteredCases.length}/${runSamples.length}`}
								tooltip="本次 Run 逐条执行并评分的完整 Case 明细，点击 Replay 可听音并查看对齐轨迹"
							/>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<ToggleGroup
								type="single"
								value={caseFilter}
								onValueChange={(v) => {
									if (v) {
										setCaseFilter(v as RunCaseFilter)
										setPage(1)
									}
								}}
							>
								<ToggleGroupItem value="all">All</ToggleGroupItem>
								<ToggleGroupItem value="ok">OK</ToggleGroupItem>
								<ToggleGroupItem value="issues">Issues</ToggleGroupItem>
								<ToggleGroupItem value="high-mer">MER ≥ 15%</ToggleGroupItem>
								<ToggleGroupItem value="audited">Audited</ToggleGroupItem>
							</ToggleGroup>
							<Select
								value={sliceFilter}
								onValueChange={(v) => {
									setSliceFilter(v)
									setPage(1)
								}}
							>
								<SelectTrigger className="w-[180px]">
									<SelectValue placeholder="All slices" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">All slices</SelectItem>
									{availableSlices.map((sl) => (
										<SelectItem key={sl} value={sl}>
											{sl}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<ToggleGroup
								type="single"
								value={sortBy}
								onValueChange={(v) => {
									if (v) {
										setSortBy(v as RunCaseSort)
										setPage(1)
									}
								}}
							>
								<ToggleGroupItem value="order">Order</ToggleGroupItem>
								<ToggleGroupItem value="worst-mer">Worst MER</ToggleGroupItem>
								<ToggleGroupItem value="slowest">Slowest</ToggleGroupItem>
							</ToggleGroup>
							<SearchInput
								value={query}
								onValueChange={(next) => {
									setQuery(next)
									setPage(1)
								}}
								placeholder="Filter case ID, slice, text..."
								className="w-56"
							/>
						</div>
					</LayerCard.Header>
					{!loadingSamples &&
					filteredCases.length > 0 &&
					(totalPages > 1 || filteredCases.length > LIST_PAGE_SIZE_OPTIONS[0]) ? (
						<div className="border-b border-basalt-border/60 bg-basalt-muted/15 px-basalt-card py-2">
							<ListPager
								page={safePage}
								totalItems={filteredCases.length}
								pageSize={pageSize}
								onPageChange={setPage}
								pageSizeOptions={LIST_PAGE_SIZE_OPTIONS}
								onPageSizeChange={(nextSize) => {
									setPageSize(nextSize)
									setPage(1)
								}}
								ariaLabel="Executed cases pagination top"
							/>
						</div>
					) : null}
					<LayerCard.Body className="space-y-2.5">
						{loadingSamples ? (
							<ExecutedCasesListSkeleton rows={5} />
						) : pagedCases.length === 0 ? (
							<LayerCard.Empty
								title="No matching cases"
								description="Adjust status, slice, or search filters."
							/>
						) : (
							<>
								{pagedCases.map(({ sample, score }) => (
									<div
										key={sample.sampleId}
										className="space-y-1.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5"
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div className="flex flex-wrap items-center gap-1.5">
												<Code className="text-basalt-sm">{sample.sampleId}</Code>
												<InfoTooltip tooltip={describeSliceTooltip(sample.tags.slice)}>
													<TagBadge name={sample.tags.slice} size="sm" />
												</InfoTooltip>
												<InfoBadge
													tone={sample.groundTruth.isNonSpeechFixture ? 'warning' : 'neutral'}
													variant="outline"
													tooltip={describeLanguageTooltip(
														sample.groundTruth.language,
														sample.groundTruth.isNonSpeechFixture,
													)}
												>
													{formatLanguageBadgeLabel(
														sample.groundTruth.language,
														sample.groundTruth.isNonSpeechFixture,
													)}
												</InfoBadge>
												{score.auditTag ? (
													<InfoBadge
														tone="info"
														variant="soft"
														tooltip={describeAuditTagTooltip(score.auditTag)}
													>
														{formatAuditTagLabel(score.auditTag)}
													</InfoBadge>
												) : null}
											</div>
											<div className="flex flex-wrap items-center gap-1.5">
												<InfoBadge
													tone={getCallStatusTone(score.callStatus)}
													variant="soft"
													dot
													tooltip={describeCallStatusTooltip(score.callStatus)}
												>
													{formatCallStatusLabel(score.callStatus)}
												</InfoBadge>
												<MerBadge rate={score.normErrorRate} prefix="Rule" />
												{score.extMetrics?.semanticJudgeSeverity ? (
													<InfoBadge
														tone={
															getSemanticSeverityBadge(score.extMetrics.semanticJudgeSeverity).tone
														}
														variant="soft"
														tooltip={
															score.extMetrics.semanticReason ||
															`Semantic severity: ${score.extMetrics.semanticJudgeSeverity}`
														}
													>
														{getSemanticSeverityBadge(score.extMetrics.semanticJudgeSeverity).label}
														{score.extMetrics.semErrorRate !== undefined &&
														score.extMetrics.semErrorRate !== null
															? ` (${(score.extMetrics.semErrorRate * 100).toFixed(1)}%)`
															: ''}
													</InfoBadge>
												) : null}
												{score.extMetrics?.suspectedDirtyGt ? (
													<InfoBadge
														tone="warning"
														variant="outline"
														tooltip="Magpie 语义裁判怀疑该条参考真值存在缺漏或标错（仅作审计提示，不自动改写真值）"
													>
														Suspected Dirty GT
													</InfoBadge>
												) : null}
												{score.extMetrics?.tradSimpDiffCount ? (
													<InfoBadge
														tone="neutral"
														variant="outline"
														tooltip={`包含 ${score.extMetrics.tradSimpDiffCount} 处繁简字形差异（Rule MER 诚实计入，语义尺独立判意）`}
													>
														繁简×{score.extMetrics.tradSimpDiffCount}
													</InfoBadge>
												) : null}
												<MerBadge rate={score.fmtErrorRate} prefix="Fmt" variant="outline" />
												<MetricPill
													value={
														score.wallElapsedMs !== null
															? `${Math.round(score.wallElapsedMs)}ms`
															: '—'
													}
													tooltip="单条 Case 端到端请求耗时"
												/>
												{score.ttftMs !== null ? (
													<MetricPill
														label="TTFT"
														value={`${Math.round(score.ttftMs)}ms`}
														tone="info"
													/>
												) : null}
												{score.neNormalized !== null ? (
													<MetricPill
														label="NE"
														value={formatNormalizedErasurePct(score.neNormalized)}
														tone={score.neNormalized > 0.5 ? 'warning' : 'neutral'}
													/>
												) : null}
												<Button
													type="button"
													size="sm"
													variant="outline"
													onClick={() => onReplayCase(sample.sampleId)}
												>
													<Activity className="mr-1 size-3.5" />
													Replay
												</Button>
											</div>
										</div>
										<div className="text-basalt-sm text-basalt-muted-foreground">
											Ref: {sample.groundTruth.refFormatted || '(Non-Speech)'}
										</div>
										<div className="text-basalt-base">
											Hyp:{' '}
											{score.errorMessage
												? `ERR: ${score.errorMessage}`
												: score.hypRaw || '(empty)'}
										</div>
									</div>
								))}

								{totalPages > 1 ? (
									<div className="border-t border-basalt-border/60 pt-3">
										<ListPager
											page={safePage}
											totalItems={filteredCases.length}
											pageSize={pageSize}
											onPageChange={(next) => {
												setPage(next)
												executedCasesCardRef.current?.scrollIntoView({
													behavior: 'smooth',
													block: 'nearest',
												})
											}}
											ariaLabel="Executed cases pagination bottom"
										/>
									</div>
								) : null}
							</>
						)}
					</LayerCard.Body>
				</LayerCard>
			</div>
		</div>
	)
}
