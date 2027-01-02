import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { DescriptionList } from '@nocoo/basalt/components/description-list'
import { Field } from '@nocoo/basalt/components/field'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { Activity, ArrowLeftRight, FileWarning, Play, Sparkles, Volume2 } from '@nocoo/basalt/icons'
import type { EvaluatedSampleDetail, RunSummaryItem, SemanticJudgeSeverity } from '@speedo/shared'
import { useMemo, useRef, useState } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import type { MessageKey } from '../i18n/index.ts'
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
import { computeRevisionLagMs, evaluateRedlines } from '../viewmodels/leaderboard-compare.state.ts'
import { formatElapsedCompact } from '../viewmodels/live-runs.state.ts'
import { computePageBounds, LIST_PAGE_SIZE_OPTIONS } from '../viewmodels/pagination.state.ts'
import {
	buildRunSliceBreakdown,
	computeRunExecutionStats,
	countDisputedArbitrationCandidates,
	extractRunEnvFacts,
	filterAndSortRunCases,
	pickBestComparePeer,
	type RunCaseFilter,
	type RunCaseSort,
	type RunSliceBreakdownRow,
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
	labelKey: MessageKey
	tone: 'success' | 'info' | 'warning' | 'danger'
} {
	switch (severity) {
		case 'equivalent':
			return { labelKey: 'runs.detail.sem.equivalent', tone: 'success' }
		case 'minor':
			return { labelKey: 'runs.detail.sem.minor', tone: 'info' }
		case 'moderate':
			return { labelKey: 'runs.detail.sem.moderate', tone: 'warning' }
		case 'critical':
			return { labelKey: 'runs.detail.sem.critical', tone: 'danger' }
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
	onTriggerAudioArbitration,
	audioArbitrating,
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
	onTriggerAudioArbitration?: (runId: string) => void
	audioArbitrating?: boolean
}) {
	const { t, locale } = useI18n()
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
		() => (selectedRun ? evaluateRedlines(selectedRun, overall, locale) : null),
		[locale, selectedRun, overall],
	)
	const comparePeerId = useMemo(
		() => (selectedRun ? pickBestComparePeer(selectedRun, runs) : null),
		[selectedRun, runs],
	)
	const selectorPills = useMemo(
		() => (run ? summarizeRunSelector(run.selector, locale) : []),
		[locale, run],
	)
	const specialistCards = useMemo(
		() => buildSpecialistMetricsCards(overall?.extMetrics, locale),
		[locale, overall?.extMetrics],
	)

	const availableSlices = useMemo(() => {
		const set = new Set<string>()
		for (const item of runSamples) {
			set.add(item.sample.tags.slice)
		}
		return [...set].sort()
	}, [runSamples])

	const disputedAudioCount = useMemo(
		() => countDisputedArbitrationCandidates(runSamples),
		[runSamples],
	)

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
				<LayerCard.Empty title={t('runs.detail.emptySelect')} />
			</LayerCard>
		)
	}

	const sliceCols: DataTableColumn<RunSliceBreakdownRow>[] = [
		{
			id: 'slice',
			header: t('runs.detail.colSlice'),
			accessor: (row) => (
				<Button
					type="button"
					size="sm"
					variant="ghost"
					className="h-auto px-1 py-1"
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
			header: t('runs.detail.colCases'),
			textAlign: 'end',
			accessor: (row) => (
				<span className="text-basalt-sm tabular-nums">
					{t('runs.detail.casesSpeechCount', {
						total: row.sampleCount,
						speech: row.speechSampleCount,
					})}
				</span>
			),
			sortValue: (row) => row.sampleCount,
		},
		{
			id: 'normMer',
			header: t('runs.builder.colUnifiedMer'),
			textAlign: 'end',
			accessor: (row) => (
				<div className="flex flex-col items-end gap-1">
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
			header: t('runs.detail.colFmtMer'),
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
			header: t('runs.detail.colSdi'),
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
			header: t('runs.detail.colEntityFnr'),
			textAlign: 'end',
			accessor: (row) => (
				<span className="text-basalt-sm tabular-nums">
					{row.entityFnrPct !== null ? `${row.entityFnrPct.toFixed(1)}%` : '—'}
				</span>
			),
		},
		{
			id: 'perf',
			header:
				run.mode === 'streaming' ? t('runs.detail.colStreamTiming') : t('runs.detail.colBatchPerf'),
			textAlign: 'end',
			accessor: (row) =>
				run.mode === 'streaming' ? (
					<div className="flex flex-col items-end gap-1 text-basalt-xs tabular-nums">
						<span className="font-medium text-basalt-foreground">
							{row.wfcP50Ms !== null && row.stableLatencyP50Ms !== null
								? `${Math.round(row.wfcP50Ms)}→${Math.round(row.stableLatencyP50Ms)}ms${
										row.revisionLagP50Ms !== null ? ` (Δ+${row.revisionLagP50Ms})` : ''
									}`
								: row.ttftP50Ms !== null
									? `TTFT ${Math.round(row.ttftP50Ms)}ms`
									: '—'}
						</span>
						<span className="text-basalt-muted-foreground">
							TTFT {row.ttftP50Ms !== null ? `${Math.round(row.ttftP50Ms)}ms` : '—'} · P90{' '}
							{row.stableLatencyP90Ms !== null ? `${Math.round(row.stableLatencyP90Ms)}ms` : '—'}
						</span>
					</div>
				) : (
					<div className="flex flex-col items-end gap-1 text-basalt-xs tabular-nums">
						<span className="text-basalt-sm font-medium">
							{row.rtfxThroughput !== null ? `${row.rtfxThroughput.toFixed(1)}x` : '—'}
						</span>
						{row.wbeMaeMs !== null ? (
							<span className="text-basalt-muted-foreground">
								MAE {Math.round(row.wbeMaeMs)}ms
								{row.wtsF1_100msPct !== null ? ` · WTS ${row.wtsF1_100msPct.toFixed(0)}%` : ''}
							</span>
						) : null}
					</div>
				),
		},
		{
			id: 'errors',
			header: t('runs.detail.colFailEmpty'),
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
				<div className="w-full min-w-0 flex-1 max-w-xl sm:min-w-70">
					<Field label={t('runs.detail.runField')}>
						<Select value={run.runId} onValueChange={onSelectRun}>
							<SelectTrigger>
								<SelectValue placeholder={t('runs.detail.selectRunPlaceholder')} />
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
							<ArrowLeftRight className="mr-1 size-3.5" />
							{t('runs.builder.compare')}
						</Button>
					) : null}
					<Button type="button" variant="outline" onClick={() => onOpenBadCases(run.runId)}>
						<FileWarning className="mr-1 size-3.5" />
						{t('runs.progress.badCases')}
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
						<Play className="mr-1 size-3.5" />
						{t('runs.detail.openReplay')}
					</Button>
					{onTriggerSemanticJudge ? (
						<Button
							type="button"
							variant="outline"
							disabled={semanticJudging}
							onClick={() => onTriggerSemanticJudge(run.runId)}
						>
							<Sparkles className="mr-1 size-3.5" />
							{semanticJudging
								? t('runs.detail.judgingSemantics')
								: overall?.extMetrics?.semMer !== undefined && overall.extMetrics.semMer !== null
									? t('runs.detail.rerunSemantic')
									: t('runs.detail.semanticJudge')}
						</Button>
					) : null}
					{onTriggerAudioArbitration ? (
						<InfoTooltip tooltip={t('runs.detail.audioArbTooltip', { count: disputedAudioCount })}>
							<Button
								type="button"
								variant="outline"
								disabled={audioArbitrating || disputedAudioCount === 0}
								onClick={() => onTriggerAudioArbitration(run.runId)}
							>
								<Volume2 className="mr-1 size-3.5" />
								{audioArbitrating
									? t('runs.detail.audioArbitrating')
									: t('runs.detail.audioArbitrateCount', { count: disputedAudioCount })}
							</Button>
						</InfoTooltip>
					) : null}
					<Button type="button" variant="secondary" onClick={() => onOpenAiEval('run', run.runId)}>
						<Sparkles className="mr-1 size-3.5" />
						{t('runs.builder.aiJudge')}
					</Button>
				</div>
			</div>

			<StatGrid columns={4}>
				<StatCard
					label={
						overall?.extMetrics?.unifiedMer !== undefined && overall.extMetrics.unifiedMer !== null
							? t('runs.detail.qualityUnified')
							: t('runs.detail.qualityRule')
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
								? t('runs.detail.fmtMerPending', { fmt: `${(overall.fmtMer * 100).toFixed(2)}%` })
								: t('runs.detail.fmtMerNa')
					}
					trendContent={
						<InfoBadge
							tone={redline.passed ? 'success' : 'danger'}
							variant="soft"
							dot
							tooltip={describeRedlineGuardTooltip(redline.passed, redline.reasons, locale)}
						>
							{redline.passed
								? t('runs.detail.redlinesPass')
								: (redline.reasons[0] ?? t('runs.detail.redlineFail'))}
						</InfoBadge>
					}
				/>
				<StatCard
					label={t('runs.detail.executionOutcome')}
					value={t('runs.detail.outcomeValue', { ok: stats.okCount, total: stats.totalCases })}
					subtitle={t('runs.detail.outcomeSub', {
						empty: stats.emptyCount,
						err: stats.errorCount,
						redlines: stats.redlineBreachCount,
					})}
					trendContent={
						<InfoBadge
							tone={getRunStatusTone(run.status)}
							variant="soft"
							dot
							tooltip={describeCallStatusTooltip(run.status, locale)}
						>
							{formatRunStatusLabel(run.status, locale)}
						</InfoBadge>
					}
				/>
				<StatCard
					label={t('runs.detail.wallTimeSpeed')}
					value={formatElapsedCompact(stats.wallDurationMs)}
					subtitle={t('runs.detail.audioSpeedSub', {
						audio: formatDurationCompact(stats.totalAudioMs),
						perCase:
							stats.avgCaseMs !== null
								? t('runs.progress.msPerCase', { ms: stats.avgCaseMs })
								: '—',
					})}
					trendContent={
						run.mode === 'batch' && overall?.rtfxThroughput !== null && overall?.rtfxThroughput ? (
							<InfoBadge
								tone="info"
								variant="outline"
								tooltip={describeRtfxTooltip(overall.rtfxThroughput, locale)}
							>
								{overall.rtfxThroughput.toFixed(1)}x RTFx
							</InfoBadge>
						) : run.mode === 'streaming' && overall?.ttftP50Ms !== null && overall?.ttftP50Ms ? (
							<div className="flex flex-wrap items-center justify-end gap-1">
								<MetricPill
									label="TTFT P50"
									value={`${Math.round(overall.ttftP50Ms)}ms`}
									tone="info"
								/>
								{(() => {
									const lag = computeRevisionLagMs(overall.wfcP50Ms, overall.stableLatencyP50Ms)
									if (overall.wfcP50Ms === null || lag === null) return null
									return (
										<MetricPill
											label={`WFC ${Math.round(overall.wfcP50Ms)}ms`}
											value={`Δ+${lag}ms`}
											tone={lag <= 150 ? 'success' : lag >= 800 ? 'warning' : 'neutral'}
										/>
									)
								})()}
							</div>
						) : undefined
					}
				/>
				<StatCard
					label={t('runs.detail.modelSuite')}
					status={<ModelChip providerId={run.providerId} size="md" />}
					subtitle={`${run.datasetId} · ${formatRunTimestamp(run.startedAt, run.runId)}`}
					trendContent={
						<div className="flex items-center gap-2">
							<InfoBadge
								tone={run.mode === 'streaming' ? 'info' : 'neutral'}
								variant="soft"
								tooltip={describeModeTooltip(run.mode, locale)}
							>
								{formatEvalModeLabel(run.mode, locale)}
							</InfoBadge>
							{run.mode === 'streaming' ? (
								<InfoBadge
									tone={run.invokeConfig.vadMode === 'server_vad' ? 'success' : 'neutral'}
									variant="outline"
									tooltip={
										run.invokeConfig.vadMode === 'server_vad'
											? t('runs.detail.serverVadTooltip')
											: t('runs.detail.clientRmsTooltip')
									}
								>
									{run.invokeConfig.vadMode === 'server_vad'
										? t('runs.builder.serverVad')
										: t('runs.builder.clientRms')}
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
							<LayerCard.Title>{t('runs.detail.specialistTitle')}</LayerCard.Title>
							<CountPill
								count={t('runs.detail.specialistCount', { count: specialistCards.length })}
								tone="info"
								tooltip={t('runs.detail.specialistTooltip')}
							/>
						</div>
					</LayerCard.Header>
					<LayerCard.Body>
						<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
							{specialistCards.map((card) => (
								<InfoTooltip
									key={card.id}
									className="flex w-full cursor-help"
									tooltip={card.tooltip}
								>
									<div className="flex w-full flex-col justify-between rounded-basalt-md border border-basalt-border/70 bg-basalt-background/50 p-3 transition-colors hover:border-basalt-primary/40">
										<div className="flex items-center justify-between gap-2">
											<span className="truncate text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
												{card.label}
											</span>
											<InfoBadge tone={card.tone} variant="soft" dot>
												{card.tone === 'success'
													? t('runs.detail.toneGood')
													: card.tone === 'danger'
														? t('runs.detail.toneAlert')
														: card.tone === 'warning'
															? t('runs.detail.toneWatch')
															: t('runs.detail.toneInfo')}
											</InfoBadge>
										</div>
										<div className="mt-2 text-basalt-lg font-semibold text-basalt-foreground tabular-nums">
											{card.value}
										</div>
										<div className="mt-1 truncate text-basalt-xs text-basalt-muted-foreground tabular-nums">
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
						<LayerCard.Title>{t('runs.detail.configEnvTitle')}</LayerCard.Title>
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
							count={t('runs.detail.auditedCount', { count: stats.auditedCount })}
							tone="info"
							tooltip={t('runs.detail.auditedTooltip')}
						/>
					) : null}
				</LayerCard.Header>
				<LayerCard.Body className="grid grid-cols-1 gap-basalt-layout lg:grid-cols-2">
					<DescriptionList columns={2}>
						<DescriptionList.Item term={t('runs.builder.suite')}>
							<SuiteChip datasetId={run.datasetId} size="sm" />
						</DescriptionList.Item>
						<DescriptionList.Item term={t('runs.detail.descSelector')}>
							<div className="flex flex-wrap gap-1">
								{selectorPills.map((pill) => (
									<MetricPill key={pill} value={pill} />
								))}
							</div>
						</DescriptionList.Item>
						<DescriptionList.Item term={t('runs.detail.descInvokeConfig')}>
							<span className="text-basalt-sm tabular-nums">
								{run.mode === 'batch'
									? `concurrency=${run.invokeConfig.concurrency ?? 2}`
									: `concurrency=${run.invokeConfig.concurrency ?? 1}x · chunk=${run.invokeConfig.chunkMs ?? 100}ms · vad=${run.invokeConfig.vadMode ?? 'client_rms'}`}
								{` · timeout=${Math.round((run.invokeConfig.timeoutMs ?? 90_000) / 1000)}s`}
							</span>
						</DescriptionList.Item>
						<DescriptionList.Item term={t('runs.detail.descVocabulary')}>
							<div className="space-y-2">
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
						<DescriptionList.Item term={t('runs.detail.descNormalizer')}>
							<Code className="text-basalt-xs">{run.normalizerVersion}</Code>
						</DescriptionList.Item>
						<DescriptionList.Item term={t('runs.detail.descHashes')}>
							<span className="text-basalt-xs text-basalt-muted-foreground font-mono">
								set:{run.selectedSamplesSha256.slice(0, 10)} · cfg:
								{run.configFingerprint.slice(0, 10)}
							</span>
						</DescriptionList.Item>
					</DescriptionList>

					<DescriptionList columns={2}>
						<DescriptionList.Item term={t('runs.detail.descHost')}>
							<span className="text-basalt-sm">
								{envFacts.hostname ?? '—'} ({envFacts.platform ?? '—'})
							</span>
						</DescriptionList.Item>
						<DescriptionList.Item term={t('runs.detail.descCpuRuntime')}>
							<span className="text-basalt-sm">
								{envFacts.cpuModel ?? '—'}
								{envFacts.cpuCores !== null ? ` (${envFacts.cpuCores}c)` : ''}
								{envFacts.bunVersion ? ` · Bun ${envFacts.bunVersion}` : ''}
							</span>
						</DescriptionList.Item>
						<DescriptionList.Item term={t('runs.detail.descStarted')}>
							{run.startedAt}
						</DescriptionList.Item>
						<DescriptionList.Item term={t('runs.detail.descCompleted')}>
							{run.completedAt ?? t('runs.detail.inProgress')}
						</DescriptionList.Item>
						{run.mode === 'streaming' ? (
							<>
								<DescriptionList.Item term={t('runs.detail.descLoopLag')}>
									<span className="text-basalt-sm tabular-nums">
										P50{' '}
										{envFacts.loopLagP50Ms !== null ? `${envFacts.loopLagP50Ms.toFixed(2)}ms` : '—'}{' '}
										· P99{' '}
										{envFacts.loopLagP99Ms !== null ? `${envFacts.loopLagP99Ms.toFixed(2)}ms` : '—'}{' '}
										· Max{' '}
										{envFacts.loopLagMaxMs !== null ? `${envFacts.loopLagMaxMs.toFixed(2)}ms` : '—'}
									</span>
								</DescriptionList.Item>
								<DescriptionList.Item term={t('runs.detail.descLateChunks')}>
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
							<LayerCard.Title>{t('runs.detail.sliceBreakdownTitle')}</LayerCard.Title>
							<CountPill
								count={sliceRows.length}
								tooltip={t('runs.detail.sliceBreakdownTooltip')}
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
								{t('runs.detail.resetSlice', { slice: sliceFilter })}
							</Button>
						) : null}
					</LayerCard.Header>
					<DataTable
						edge="attached"
						data={sliceRows}
						columns={sliceCols}
						density="compact"
						getRowId={(r) => r.sliceKey}
						aria-label={t('runs.detail.sliceTableAria')}
					/>
				</LayerCard>
			) : null}

			<div ref={executedCasesCardRef}>
				<LayerCard>
					<LayerCard.Header divided>
						<div className="flex flex-wrap items-center gap-2">
							<LayerCard.Title>{t('runs.detail.executedCasesTitle')}</LayerCard.Title>
							<CountPill
								count={`${filteredCases.length}/${runSamples.length}`}
								tooltip={t('runs.detail.executedCasesTooltip')}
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
								<ToggleGroupItem value="all">{t('runs.progress.filterAll')}</ToggleGroupItem>
								<ToggleGroupItem value="ok">{t('runs.progress.filterOk')}</ToggleGroupItem>
								<ToggleGroupItem value="issues">{t('runs.progress.filterIssues')}</ToggleGroupItem>
								<ToggleGroupItem value="high-mer">
									{t('runs.progress.filterHighMer')}
								</ToggleGroupItem>
								<ToggleGroupItem value="audited">{t('runs.detail.filterAudited')}</ToggleGroupItem>
							</ToggleGroup>
							<Select
								value={sliceFilter}
								onValueChange={(v) => {
									setSliceFilter(v)
									setPage(1)
								}}
							>
								<SelectTrigger className="w-45">
									<SelectValue placeholder={t('runs.builder.allSlices')} />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">{t('runs.builder.allSlices')}</SelectItem>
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
								<ToggleGroupItem value="order">{t('runs.planReview.sortOrder')}</ToggleGroupItem>
								<ToggleGroupItem value="worst-mer">{t('runs.detail.sortWorstMer')}</ToggleGroupItem>
								<ToggleGroupItem value="slowest">{t('runs.detail.sortSlowest')}</ToggleGroupItem>
							</ToggleGroup>
							<SearchInput
								value={query}
								onValueChange={(next) => {
									setQuery(next)
									setPage(1)
								}}
								placeholder={t('runs.progress.searchPlaceholder')}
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
								ariaLabel={t('runs.detail.pagerTopAria')}
							/>
						</div>
					) : null}
					{!loadingSamples && pagedCases.length === 0 ? (
						<LayerCard.Empty
							title={t('runs.detail.emptyCasesTitle')}
							description={t('runs.detail.emptyCasesDesc')}
						/>
					) : (
						<LayerCard.Body className="space-y-3">
							{loadingSamples ? (
								<ExecutedCasesListSkeleton rows={5} />
							) : (
								<>
									{pagedCases.map(({ sample, score }) => (
										<div
											key={sample.sampleId}
											className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4"
										>
											<div className="flex flex-wrap items-center justify-between gap-2">
												<div className="flex flex-wrap items-center gap-2">
													<Code className="text-basalt-sm">{sample.sampleId}</Code>
													<InfoTooltip tooltip={describeSliceTooltip(sample.tags.slice, locale)}>
														<TagBadge name={sample.tags.slice} size="sm" />
													</InfoTooltip>
													<InfoBadge
														tone={sample.groundTruth.isNonSpeechFixture ? 'warning' : 'neutral'}
														variant="outline"
														tooltip={describeLanguageTooltip(
															sample.groundTruth.language,
															sample.groundTruth.isNonSpeechFixture,
															locale,
														)}
													>
														{formatLanguageBadgeLabel(
															sample.groundTruth.language,
															sample.groundTruth.isNonSpeechFixture,
															locale,
														)}
													</InfoBadge>
													{score.auditTag ? (
														<InfoBadge
															tone="info"
															variant="soft"
															tooltip={describeAuditTagTooltip(score.auditTag, locale)}
														>
															{formatAuditTagLabel(score.auditTag, locale)}
														</InfoBadge>
													) : null}
												</div>
												<div className="flex flex-wrap items-center gap-2">
													<InfoBadge
														tone={getCallStatusTone(score.callStatus)}
														variant="soft"
														dot
														tooltip={describeCallStatusTooltip(score.callStatus, locale)}
													>
														{formatCallStatusLabel(score.callStatus, locale)}
													</InfoBadge>
													<MerBadge rate={score.normErrorRate} prefix="Rule" />
													{score.extMetrics?.semanticJudgeSeverity ? (
														<InfoBadge
															tone={
																getSemanticSeverityBadge(score.extMetrics.semanticJudgeSeverity)
																	.tone
															}
															variant="soft"
															tooltip={
																score.extMetrics.semanticReason ||
																t('runs.detail.semanticSeverityFallback', {
																	severity: score.extMetrics.semanticJudgeSeverity,
																})
															}
														>
															{t(
																getSemanticSeverityBadge(score.extMetrics.semanticJudgeSeverity)
																	.labelKey,
															)}
															{score.extMetrics.semErrorRate !== undefined &&
															score.extMetrics.semErrorRate !== null
																? ` (${(score.extMetrics.semErrorRate * 100).toFixed(1)}%)`
																: ''}
														</InfoBadge>
													) : null}
													{score.extMetrics?.audioArbOutcome ? (
														<InfoBadge
															tone={
																score.extMetrics.audioArbOverrodeSemantic ? 'success' : 'warning'
															}
															variant="soft"
															tooltip={t('runs.detail.audioArbRowTooltip', {
																outcome: score.extMetrics.audioArbOutcome,
																faith: (score.extMetrics.audioArbFaithfulness ?? 0).toFixed(2),
																dirtyGt: (
																	(score.extMetrics.audioArbDirtyGtProb ?? 0) * 100
																).toFixed(0),
															})}
														>
															{score.extMetrics.audioArbOverrodeSemantic
																? t('runs.detail.audioArbWaivedBadge')
																: t('runs.detail.audioArbConfirmedBadge')}
														</InfoBadge>
													) : null}
													{score.extMetrics?.suspectedDirtyGt ? (
														<InfoBadge
															tone="warning"
															variant="outline"
															tooltip={t('runs.detail.suspectedDirtyGtTooltip')}
														>
															{t('runs.detail.suspectedDirtyGt')}
														</InfoBadge>
													) : null}
													{score.extMetrics?.tradSimpDiffCount ? (
														<InfoBadge
															tone="neutral"
															variant="outline"
															tooltip={t('runs.detail.tradSimpDiffTooltip', {
																count: score.extMetrics.tradSimpDiffCount,
															})}
														>
															{t('runs.detail.tradSimpDiff', {
																count: score.extMetrics.tradSimpDiffCount,
															})}
														</InfoBadge>
													) : null}
													<MerBadge rate={score.fmtErrorRate} prefix="Fmt" variant="outline" />
													<MetricPill
														value={
															score.wallElapsedMs !== null
																? `${Math.round(score.wallElapsedMs)}ms`
																: '—'
														}
														tooltip={t('runs.progress.caseLatencyTooltip')}
													/>
													{score.ttftMs !== null ? (
														<MetricPill
															label="TTFT"
															value={`${Math.round(score.ttftMs)}ms`}
															tone="info"
														/>
													) : null}
													{score.wfcMedianMs !== null ? (
														<MetricPill label="WFC" value={`${Math.round(score.wfcMedianMs)}ms`} />
													) : null}
													{(() => {
														const lag = computeRevisionLagMs(
															score.wfcMedianMs,
															score.stableLatencyMedianMs,
														)
														if (lag === null) return null
														return (
															<MetricPill
																label="Δ"
																value={`+${lag}ms`}
																tone={lag <= 150 ? 'success' : lag >= 800 ? 'warning' : 'neutral'}
															/>
														)
													})()}
													{score.extMetrics?.wbeMaeMs !== null &&
													score.extMetrics?.wbeMaeMs !== undefined ? (
														<MetricPill
															label="MAE"
															value={`${Math.round(score.extMetrics.wbeMaeMs)}ms`}
															tone={
																score.extMetrics.wbeMaeMs <= 35
																	? 'success'
																	: score.extMetrics.wbeMaeMs <= 100
																		? 'info'
																		: 'warning'
															}
														/>
													) : null}
													{sample.alignmentMeta && sample.alignmentMeta.healthScore < 0.75 ? (
														<InfoBadge
															tone="danger"
															variant="soft"
															tooltip={t('runs.detail.lowAlignHealthTooltip', {
																pct: (sample.alignmentMeta.healthScore * 100).toFixed(1),
															})}
														>
															{t('runs.detail.lowAlignHealthBadge', {
																pct: (sample.alignmentMeta.healthScore * 100).toFixed(0),
															})}
														</InfoBadge>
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
														{t('runs.progress.replay')}
													</Button>
												</div>
											</div>
											<div className="text-basalt-sm text-basalt-muted-foreground">
												Ref:{' '}
												{sample.groundTruth.refFormatted || t('runs.progress.nonSpeechPlaceholder')}
											</div>
											<div className="text-basalt-base">
												Hyp:{' '}
												{score.errorMessage
													? t('models.inspector.test.errPrefix', { msg: score.errorMessage })
													: score.hypRaw || t('models.inspector.test.emptyOutput')}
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
												ariaLabel={t('runs.detail.pagerBottomAria')}
											/>
										</div>
									) : null}
								</>
							)}
						</LayerCard.Body>
					)}
				</LayerCard>
			</div>
		</div>
	)
}
