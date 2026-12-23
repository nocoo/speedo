import { Banner } from '@nocoo/basalt/components/banner'
import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { DescriptionList } from '@nocoo/basalt/components/description-list'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { Switch } from '@nocoo/basalt/components/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@nocoo/basalt/components/tabs'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { Activity, AlertTriangle, Play } from '@nocoo/basalt/icons'
import {
	type DatasetCatalogEntry,
	type EvalMode,
	type ProviderProbeResult,
	type RedactedAppSettings,
	resolvePrimarySliceMer,
	type RunSummaryItem,
} from '@speedo/shared'
import { useEffect, useMemo, useState } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import {
	formatDiarizationFull,
	formatDurationLimitSec,
	formatEvalModeLabel,
	formatExclusionsLabel,
	formatExclusionTargets,
	formatHotwordCapacityFull,
	formatLanguageBadgeLabel,
	formatLocationLabel,
	formatMemoryFootprint,
	formatModelTagLabel,
	formatSampleRates,
	formatVadModes,
} from '../viewmodels/badge-format.state.ts'
import {
	describeLanguageTooltip,
	describeLocationTooltip,
	describeModeTooltip,
	describeRedlineGuardTooltip,
	describeRtfxTooltip,
	describeScore5Tooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { evaluateRedlines } from '../viewmodels/leaderboard-compare.state.ts'
import {
	computeRunQualityScore5,
	defaultModeForProvider,
	type ModelCatalogEntry,
	type ModelSuitePerfRow,
} from '../viewmodels/models.state.ts'
import type { NavigationState } from '../viewmodels/navigation.state.ts'
import {
	hasHotwordsConfig,
	matchesVocabFilter,
	type VocabFilterMode,
} from '../viewmodels/run-identity.state.ts'
import { AiInsightCard } from './AiInsightCard.tsx'
import { CountPill, InfoBadge, MerBadge, RunBadge, VocabBadge } from './MetricBadges.tsx'
import { ModelInspectorPanel } from './ModelInspectorPanel.tsx'
import { ModelScorecardSection } from './ModelScorecardSection.tsx'
import { SuiteChip } from './SuiteChip.tsx'
import { VendorLogo } from './VendorLogo.tsx'
import { type WorkspacePageBackAction, WorkspacePageHeader } from './WorkspacePageHeader.tsx'

type ModelDetailTab = 'performance' | 'specs' | 'integration'

export function ModelDetailView({
	entry,
	allEntries,
	excludedRunIds,
	settings,
	datasets,
	initialTab,
	probe,
	probing,
	togglingRunId,
	back,
	onSyncUrl,
	onBack,
	onProbe,
	onToggleExcludeRun,
	onIncludeAllRuns,
	onSaveIntegration,
	onSyncRoso,
	onLaunchWithModel,
	onOpenRunDetail,
}: {
	entry: ModelCatalogEntry
	allEntries?: readonly ModelCatalogEntry[]
	excludedRunIds: readonly string[]
	settings: RedactedAppSettings | null
	datasets: readonly DatasetCatalogEntry[]
	initialTab?: string
	probe?: ProviderProbeResult
	probing: boolean
	togglingRunId: string | null
	back?: WorkspacePageBackAction
	onSyncUrl: (next: NavigationState) => void
	onBack: () => void
	onProbe: (providerId: string) => void
	onToggleExcludeRun: (runId: string, excluded: boolean) => void
	onIncludeAllRuns: (runIds: readonly string[]) => void
	onSaveIntegration: (patch: {
		azureMai?: Partial<{
			baseUrl: string
			apiKey: string
			fastModel: string
			mai2Model: string
			streamingDeployment: string
		}>
		gemini?: Partial<{
			baseUrl: string
			flashModel: string
			latestModel: string
			transcribeModel: string
			transcribeLiveModel: string
			apiKey: string
		}>
		spero?: Partial<{
			baseUrl: string
			model: string
			apiKey: string
		}>
		dashscope?: Partial<{
			baseUrl: string
			model: string
			apiKey: string
		}>
		localWhisper?: Partial<{ baseUrl: string; model: string }>
		localEngines?: Record<string, Partial<{ baseUrl: string; model: string }>>
	}) => Promise<void>
	onSyncRoso: () => Promise<void>
	onLaunchWithModel: (providerId: string, mode: EvalMode) => void
	onOpenRunDetail: (runId: string) => void
}) {
	const { locale, t } = useI18n()
	const [tab, setTab] = useState<ModelDetailTab>(
		initialTab === 'specs' || initialTab === 'integration' ? initialTab : 'performance',
	)
	const [runFilter, setRunFilter] = useState<'all' | 'included' | 'excluded'>('all')
	const [vocabFilter, setVocabFilter] = useState<VocabFilterMode>('all')

	useEffect(() => {
		setTab(initialTab === 'specs' || initialTab === 'integration' ? initialTab : 'performance')
	}, [initialTab])

	const { provider } = entry
	const { integration, pricing, capabilities } = provider
	const excludedSet = useMemo(() => new Set(excludedRunIds), [excludedRunIds])
	const vocabRunCount = useMemo(
		() => entry.allRuns.filter((r) => hasHotwordsConfig(r.run)).length,
		[entry.allRuns],
	)

	const filteredRuns = useMemo(() => {
		const base =
			runFilter === 'included'
				? entry.allRuns.filter((r) => !excludedSet.has(r.run.runId))
				: runFilter === 'excluded'
					? entry.allRuns.filter((r) => excludedSet.has(r.run.runId))
					: entry.allRuns
		return base.filter((r) => matchesVocabFilter(r.run, vocabFilter))
	}, [entry.allRuns, excludedSet, runFilter, vocabFilter])

	const excludedForModel = useMemo(
		() => entry.allRuns.filter((r) => excludedSet.has(r.run.runId)).map((r) => r.run.runId),
		[entry.allRuns, excludedSet],
	)

	const suiteCols: DataTableColumn<ModelSuitePerfRow>[] = [
		{
			id: 'suite',
			header: t('models.detail.suiteTable.colSuite'),
			accessor: (s) => <SuiteChip datasetId={s.suiteId} size="sm" />,
			sortValue: (s) => s.suiteId,
		},
		{
			id: 'runs',
			header: t('models.detail.suiteTable.colRuns'),
			textAlign: 'end',
			accessor: (s) => <CountPill count={s.runCount} />,
			sortValue: (s) => s.runCount,
		},
		{
			id: 'avgMer',
			header: t('models.detail.suiteTable.colAvgMer'),
			textAlign: 'end',
			accessor: (s) => (
				<div className="flex flex-col items-end gap-0.5">
					<MerBadge pct={s.avgNormMerPct} />
					{s.avgSemMerPct !== null ? (
						<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
							Sem {s.avgSemMerPct.toFixed(1)}%
							{s.avgCerPct !== null ? ` · CER ${s.avgCerPct.toFixed(1)}%` : ''}
						</span>
					) : null}
				</div>
			),
			sortValue: (s) => s.avgNormMerPct ?? 999,
		},
		{
			id: 'bestMer',
			header: t('models.detail.suiteTable.colBestMer'),
			textAlign: 'end',
			accessor: (s) => (
				<div className="flex justify-end">
					<MerBadge pct={s.bestNormMerPct} variant="outline" />
				</div>
			),
			sortValue: (s) => s.bestNormMerPct ?? 999,
		},
		{
			id: 'score',
			header: t('models.detail.suiteTable.colScore'),
			textAlign: 'end',
			accessor: (s) =>
				s.avgScore5 !== null ? (
					<InfoBadge
						tone="info"
						variant="soft"
						className="tabular-nums"
						tooltip={describeScore5Tooltip(s.avgScore5, locale)}
					>
						{s.avgScore5.toFixed(2)} / 5
					</InfoBadge>
				) : (
					<span className="text-basalt-sm text-basalt-muted-foreground">—</span>
				),
		},
		{
			id: 'speed',
			header: capabilities.supportsStreaming
				? t('models.chip.bestTtft')
				: t('models.chip.medianRtfx'),
			textAlign: 'end',
			accessor: (s) => (
				<span className="text-basalt-sm font-medium tabular-nums">
					{capabilities.supportsStreaming
						? s.bestTtftP50Ms !== null
							? `${s.bestTtftP50Ms}ms`
							: '—'
						: s.medianRtfx !== null
							? `${s.medianRtfx.toFixed(1)}x`
							: '—'}
				</span>
			),
		},
	]

	const runCols: DataTableColumn<RunSummaryItem>[] = [
		{
			id: 'include',
			header: t('models.detail.runsTable.colInclude'),
			width: '76px',
			sortable: false,
			accessor: (r) => {
				const isExcluded = excludedSet.has(r.run.runId)
				return (
					<Switch
						aria-label={t('models.detail.runsTable.includeSwitchAria', { runId: r.run.runId })}
						checked={!isExcluded}
						disabled={togglingRunId === r.run.runId}
						onCheckedChange={(checked) => onToggleExcludeRun(r.run.runId, !checked)}
					/>
				)
			},
		},
		{
			id: 'run',
			header: t('models.detail.runsTable.colRun'),
			accessor: (r) => {
				const isExcluded = excludedSet.has(r.run.runId)
				return (
					<div className="flex flex-wrap items-center gap-1.5">
						<RunBadge
							runId={r.run.runId}
							providerId={r.run.providerId}
							startedAt={r.run.startedAt}
							showTime
							onClick={() => onOpenRunDetail(r.run.runId)}
						/>
						{isExcluded ? (
							<InfoBadge
								tone="warning"
								variant="outline"
								tooltip={t('models.detail.runsTable.excludedTooltip')}
							>
								{t('models.detail.runsTable.excludedBadge')}
							</InfoBadge>
						) : null}
					</div>
				)
			},
			sortValue: (r) => r.run.startedAt,
		},
		{
			id: 'suite',
			header: t('models.detail.runsTable.colSuiteTrack'),
			accessor: (r) => (
				<div className="flex flex-wrap items-center gap-1.5">
					<SuiteChip datasetId={r.run.datasetId} size="sm" />
					<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
						{t('models.detail.runsTable.casesCount', { count: r.run.selectedSampleCount })}
					</span>
					<InfoBadge
						tone={r.run.mode === 'streaming' ? 'info' : 'neutral'}
						variant="soft"
						tooltip={describeModeTooltip(r.run.mode, locale)}
					>
						{formatEvalModeLabel(r.run.mode, locale)}
					</InfoBadge>
					<VocabBadge run={r.run} showBaseline={vocabRunCount > 0} />
				</div>
			),
		},
		{
			id: 'mer',
			header: t('models.detail.runsTable.colMer'),
			textAlign: 'end',
			accessor: (r) => {
				const primaryMer = resolvePrimarySliceMer(r.overall)
				const semMer = r.overall?.extMetrics?.semMer
				const cer = r.overall?.extMetrics?.criticalErrorRate
				return (
					<div className="flex flex-col items-end gap-0.5">
						<MerBadge
							rate={primaryMer}
							prefix={semMer !== undefined && semMer !== null ? 'Uni' : 'Rule'}
						/>
						<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
							{semMer !== undefined && semMer !== null
								? `Rule ${r.overall?.normMer !== null && r.overall?.normMer !== undefined ? `${(r.overall.normMer * 100).toFixed(1)}%` : '—'} · Sem ${(semMer * 100).toFixed(1)}%${cer !== undefined && cer !== null ? ` · CER ${(cer * 100).toFixed(1)}%` : ''}`
								: `Fmt ${r.overall?.fmtMer !== null && r.overall?.fmtMer !== undefined ? `${(r.overall.fmtMer * 100).toFixed(2)}%` : 'N/A'}`}
						</span>
					</div>
				)
			},
			sortValue: (r) => resolvePrimarySliceMer(r.overall) ?? 999,
		},
		{
			id: 'score5',
			header: t('models.detail.runsTable.colScore'),
			textAlign: 'end',
			accessor: (r) => {
				const s5 = computeRunQualityScore5(r, locale)
				return s5 !== null ? (
					<InfoBadge
						tone="info"
						variant="soft"
						className="tabular-nums"
						tooltip={describeScore5Tooltip(s5, locale)}
					>
						{s5.toFixed(2)} / 5
					</InfoBadge>
				) : (
					<span className="text-basalt-sm text-basalt-muted-foreground">—</span>
				)
			},
		},
		{
			id: 'speed',
			header: t('models.detail.runsTable.colSpeed'),
			textAlign: 'end',
			accessor: (r) =>
				r.run.mode === 'streaming' ? (
					<div className="flex flex-col items-end gap-0.5 text-basalt-xs tabular-nums">
						<span>
							TTFT{' '}
							{r.overall?.ttftP50Ms !== null && r.overall?.ttftP50Ms !== undefined
								? `${Math.round(r.overall.ttftP50Ms)}ms`
								: '—'}
						</span>
						<span className="text-basalt-muted-foreground">
							P90{' '}
							{r.overall?.stableLatencyP90Ms !== null && r.overall?.stableLatencyP90Ms !== undefined
								? `${Math.round(r.overall.stableLatencyP90Ms)}ms`
								: '—'}
						</span>
					</div>
				) : r.overall?.rtfxThroughput !== null && r.overall?.rtfxThroughput !== undefined ? (
					<InfoBadge
						tone="info"
						variant="outline"
						tooltip={describeRtfxTooltip(r.overall.rtfxThroughput, locale)}
					>
						{r.overall.rtfxThroughput.toFixed(1)}x
					</InfoBadge>
				) : (
					<span className="text-basalt-sm text-basalt-muted-foreground">—</span>
				),
		},
		{
			id: 'redline',
			header: t('models.detail.runsTable.colRedlines'),
			accessor: (r) => {
				const guard = evaluateRedlines(r, r.overall, locale)
				return (
					<InfoBadge
						tone={guard.passed ? 'success' : 'danger'}
						variant="soft"
						dot
						tooltip={describeRedlineGuardTooltip(guard.passed, guard.reasons, locale)}
					>
						{guard.passed
							? t('models.detail.runsTable.pass')
							: (guard.reasons[0] ?? t('models.detail.runsTable.fail'))}
					</InfoBadge>
				)
			},
		},
		{
			id: 'actions',
			header: t('models.detail.runsTable.colActions'),
			sortable: false,
			accessor: (r) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() => onOpenRunDetail(r.run.runId)}
				>
					{t('models.detail.runsTable.details')}
				</Button>
			),
		},
	]

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				back={back ?? { label: t('models.detail.backToModels'), onClick: onBack }}
				title={
					<span className="inline-flex items-center gap-2.5">
						<VendorLogo
							vendorId={integration.vendorId}
							vendorName={integration.vendorName}
							size={26}
						/>
						<span>{provider.displayName}</span>
					</span>
				}
				description={`${integration.vendorName} · ${integration.family} · ${provider.providerId} · ${pricing.unitLabel}`}
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							variant="secondary"
							disabled={probing}
							onClick={() => onProbe(provider.providerId)}
						>
							<Activity className="mr-1.5 size-3.5" />
							{probing
								? t('models.catalog.actions.testing')
								: probe?.ok
									? t('models.catalog.status.ok', { ms: Math.round(probe.latencyMs) })
									: t('models.inspector.probe.testConnection')}
						</Button>
						<Button
							type="button"
							onClick={() =>
								onLaunchWithModel(provider.providerId, defaultModeForProvider(provider))
							}
						>
							<Play className="mr-1.5 size-3.5" />
							{t('models.catalog.actions.runEval')}
						</Button>
					</div>
				}
			/>

			<StatGrid columns={4}>
				<StatCard
					label={t('models.detail.suiteTable.colAvgMer')}
					value={entry.avgNormMerPct !== null ? `${entry.avgNormMerPct.toFixed(2)}%` : 'N/A'}
					subtitle={
						entry.avgSemMerPct !== null
							? `Rule ${entry.avgRuleMerPct !== null ? `${entry.avgRuleMerPct.toFixed(1)}%` : '—'} · Sem ${entry.avgSemMerPct.toFixed(1)}%${entry.avgCerPct !== null ? ` · CER ${entry.avgCerPct.toFixed(1)}%` : ''}`
							: `Best ${entry.bestNormMerPct !== null ? `${entry.bestNormMerPct.toFixed(2)}%` : '—'} · Avg Fmt ${entry.avgFmtMerPct !== null ? `${entry.avgFmtMerPct.toFixed(2)}%` : '—'}`
					}
					trendContent={<MerBadge pct={entry.avgNormMerPct} />}
				/>
				<StatCard
					label={t('models.detail.stats.avgQualityScore')}
					value={entry.avgScore5 !== null ? `${entry.avgScore5.toFixed(2)} / 5` : 'N/A'}
					subtitle={t('models.detail.stats.redlinePassRate', {
						rate: entry.redlinePassRatePct !== null ? `${entry.redlinePassRatePct}%` : '—',
					})}
					trendContent={
						entry.avgScore5 !== null ? (
							<InfoBadge
								tone="info"
								variant="soft"
								tooltip={describeScore5Tooltip(entry.avgScore5, locale)}
							>
								{entry.avgScore5.toFixed(2)} / 5
							</InfoBadge>
						) : undefined
					}
				/>
				<StatCard
					label={
						capabilities.supportsStreaming
							? t('models.inspector.overview.bestTtftP50')
							: t('models.detail.stats.medianThroughput')
					}
					value={
						capabilities.supportsStreaming
							? entry.bestTtftP50Ms !== null
								? `${entry.bestTtftP50Ms}ms`
								: 'N/A'
							: entry.medianRtfx !== null
								? `${entry.medianRtfx.toFixed(1)}x`
								: 'N/A'
					}
					subtitle={
						capabilities.supportsStreaming
							? t('models.detail.stats.avgStableP90', {
									val: entry.avgStableP90Ms !== null ? `${entry.avgStableP90Ms}ms` : '—',
								})
							: `${pricing.unitLabel} · ${pricing.billingModel}`
					}
				/>
				<StatCard
					label={t('models.detail.stats.includedRuns')}
					value={`${entry.includedRunCount} / ${entry.runCount}`}
					subtitle={t('models.detail.stats.excludedSubtitle', { count: entry.excludedRunCount })}
					trendContent={
						<InfoBadge
							tone={provider.configured ? 'success' : 'warning'}
							variant="soft"
							dot
							tooltip={provider.statusNote}
						>
							{provider.configured
								? t('models.catalog.status.ready')
								: t('models.catalog.status.setup')}
						</InfoBadge>
					}
				/>
			</StatGrid>

			<Tabs
				value={tab}
				onValueChange={(v) => {
					const nextTab = v as ModelDetailTab
					setTab(nextTab)
					onSyncUrl({
						view: 'models',
						modelId: provider.providerId,
						...(nextTab !== 'performance' ? { tab: nextTab } : {}),
					})
				}}
			>
				<TabsList>
					<TabsTrigger value="performance">{t('models.detail.tabs.performance')}</TabsTrigger>
					<TabsTrigger value="specs">{t('models.detail.tabs.specs')}</TabsTrigger>
					<TabsTrigger value="integration">{t('models.detail.tabs.integration')}</TabsTrigger>
				</TabsList>

				<TabsContent value="performance" className="space-y-basalt-layout pt-3">
					<ModelScorecardSection
						entry={entry}
						compareEntries={allEntries ?? []}
						excludedRunIds={excludedRunIds}
					/>

					<AiInsightCard
						scope="model"
						targetId={provider.providerId}
						track="all"
						latestRelatedRunAt={entry.latestRunAt}
						compact
						emptyHint={t('models.detail.aiEmptyHint')}
					/>

					{entry.suiteBreakdown.length > 0 ? (
						<LayerCard>
							<LayerCard.Header divided>
								<div className="flex items-center gap-2">
									<LayerCard.Title>{t('models.detail.suiteTable.title')}</LayerCard.Title>
									<CountPill
										count={entry.suiteBreakdown.length}
										tooltip={t('models.detail.suiteTable.tooltip')}
									/>
								</div>
							</LayerCard.Header>
							<DataTable
								edge="attached"
								data={entry.suiteBreakdown}
								columns={suiteCols}
								density="compact"
								getRowId={(s) => s.suiteId}
								aria-label={t('models.detail.suiteTable.ariaLabel')}
							/>
						</LayerCard>
					) : null}

					<LayerCard>
						<LayerCard.Header divided>
							<div className="flex flex-wrap items-center gap-2">
								<LayerCard.Title>{t('models.detail.runsTable.title')}</LayerCard.Title>
								<CountPill
									count={t('models.detail.runsTable.countLabel', {
										included: entry.includedRunCount,
										total: entry.runCount,
									})}
									tooltip={t('models.detail.runsTable.tooltip')}
								/>
							</div>
							<div className="flex flex-wrap items-center gap-2">
								<ToggleGroup
									type="single"
									value={runFilter}
									onValueChange={(v) => {
										if (v === 'all' || v === 'included' || v === 'excluded') {
											setRunFilter(v)
										}
									}}
								>
									<ToggleGroupItem value="all">
										{t('models.detail.runsTable.filterAll', { count: entry.runCount })}
									</ToggleGroupItem>
									<ToggleGroupItem value="included">
										{t('models.detail.runsTable.filterIncluded', {
											count: entry.includedRunCount,
										})}
									</ToggleGroupItem>
									<ToggleGroupItem value="excluded">
										{t('models.detail.runsTable.filterExcluded', {
											count: entry.excludedRunCount,
										})}
									</ToggleGroupItem>
								</ToggleGroup>
								{vocabRunCount > 0 ? (
									<ToggleGroup
										type="single"
										value={vocabFilter}
										onValueChange={(v) => {
											if (v === 'all' || v === 'baseline' || v === 'vocab') {
												setVocabFilter(v)
											}
										}}
									>
										<ToggleGroupItem value="all">
											{t('models.detail.runsTable.vocabAll')}
										</ToggleGroupItem>
										<ToggleGroupItem value="baseline">
											{t('models.detail.runsTable.vocabBaseline', {
												count: entry.runCount - vocabRunCount,
											})}
										</ToggleGroupItem>
										<ToggleGroupItem value="vocab">
											{t('models.detail.runsTable.vocabPlus', { count: vocabRunCount })}
										</ToggleGroupItem>
									</ToggleGroup>
								) : null}
								{excludedForModel.length > 0 ? (
									<Button
										type="button"
										variant="outline"
										onClick={() => onIncludeAllRuns(excludedForModel)}
									>
										{t('models.detail.runsTable.includeAll')}
									</Button>
								) : null}
							</div>
						</LayerCard.Header>
						{filteredRuns.length === 0 ? (
							<LayerCard.Empty
								title={t('models.detail.runsTable.emptyTitle')}
								description={t('models.detail.runsTable.emptyDesc')}
							/>
						) : (
							<DataTable
								edge="attached"
								data={filteredRuns}
								columns={runCols}
								pageSize={filteredRuns.length > 10 ? 10 : undefined}
								density="compact"
								getRowId={(r) => r.run.runId}
								aria-label={t('models.detail.runsTable.ariaLabel')}
							/>
						)}
					</LayerCard>
				</TabsContent>

				<TabsContent value="specs" className="space-y-basalt-layout pt-3">
					<div className="grid grid-cols-1 items-start gap-basalt-layout lg:grid-cols-2">
						{/* Card 1: Execution & Streaming */}
						<LayerCard>
							<LayerCard.Header divided>
								<div className="flex items-center gap-2">
									<VendorLogo
										vendorId={integration.vendorId}
										vendorName={integration.vendorName}
										size={20}
									/>
									<LayerCard.Title>{t('models.detail.specs.execStreamingTitle')}</LayerCard.Title>
								</div>
								<InfoBadge
									tone={provider.location === 'local' ? 'neutral' : 'info'}
									variant="outline"
									tooltip={describeLocationTooltip(provider.location, locale)}
								>
									{formatLocationLabel(provider.location, locale)}
								</InfoBadge>
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								<p className="text-basalt-sm leading-basalt-relaxed text-basalt-muted-foreground">
									{provider.description}
								</p>
								<DescriptionList columns={1}>
									<DescriptionList.Item term="Batch">
										{capabilities.supportsBatch
											? t('models.inspector.overview.yes')
											: t('models.inspector.overview.no')}
									</DescriptionList.Item>
									<DescriptionList.Item term="Streaming">
										{capabilities.supportsStreaming
											? t('models.inspector.overview.yes')
											: t('models.inspector.overview.no')}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.catalog.card.partials')}>
										{capabilities.supportsPartials
											? t('models.inspector.overview.yes')
											: t('models.inspector.overview.no')}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.vadModes')}>
										{formatVadModes(capabilities.vadModes, locale)}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.audioLimits')}>
										{(() => {
											const limits: string[] = []
											if (capabilities.maxAudioDurationSec) {
												limits.push(`≤${formatDurationLimitSec(capabilities.maxAudioDurationSec)}`)
											}
											if (capabilities.maxFileSizeMb) {
												limits.push(`≤${capabilities.maxFileSizeMb} MB`)
											}
											return limits.length > 0
												? limits.join(' · ')
												: t('models.detail.specs.noExplicitLimit')
										})()}
									</DescriptionList.Item>
								</DescriptionList>
							</LayerCard.Body>
						</LayerCard>

						{/* Card 2: Transcript & Speaker Features */}
						<LayerCard>
							<LayerCard.Header divided>
								<LayerCard.Title>
									{t('models.detail.specs.transcriptFeaturesTitle')}
								</LayerCard.Title>
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								{(() => {
									const exclusionSet = new Set([
										...(capabilities.diarization?.mutuallyExclusiveWith ?? []),
										...(capabilities.wordTimestampsExclusions ?? []),
									])
									if (exclusionSet.has('hotwords')) {
										const affected: Array<'diarization' | 'wordTimestamps'> = []
										if (capabilities.diarization?.mutuallyExclusiveWith?.includes('hotwords')) {
											affected.push('diarization')
										}
										if (capabilities.wordTimestampsExclusions?.includes('hotwords')) {
											affected.push('wordTimestamps')
										}
										const targetsText = formatExclusionTargets(affected, locale)
										if (targetsText) {
											return (
												<Banner
													tone="warning"
													size="sm"
													icon={<AlertTriangle className="size-4" />}
													title={t('models.detail.specs.exclusionBannerTitle')}
													description={t('models.detail.specs.exclusionBannerDesc', {
														targets: targetsText,
													})}
												/>
											)
										}
									}
									return null
								})()}
								<DescriptionList columns={1}>
									<DescriptionList.Item term={t('models.detail.specs.diarization')}>
										<span>{formatDiarizationFull(capabilities, locale)}</span>
										{(() => {
											const excl = formatExclusionsLabel(
												capabilities.diarization?.mutuallyExclusiveWith,
												locale,
											)
											return excl ? (
												<span className="ml-2 text-basalt-xs text-basalt-warning">({excl})</span>
											) : null
										})()}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.wordTimestamps')}>
										<span>
											{capabilities.supportsWordTimestamps
												? t('models.inspector.overview.yes')
												: t('models.inspector.overview.no')}
										</span>
										{(() => {
											const excl = formatExclusionsLabel(
												capabilities.wordTimestampsExclusions,
												locale,
											)
											return excl ? (
												<span className="ml-2 text-basalt-xs text-basalt-warning">({excl})</span>
											) : null
										})()}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.vocabulary')}>
										{formatHotwordCapacityFull(capabilities, locale)}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.itnControl')}>
										{capabilities.itnToggleable
											? t('models.detail.specs.itnToggleableYes')
											: capabilities.outputsFormattedText
												? t('models.detail.specs.itnFixedOn')
												: t('models.detail.specs.itnFixedOff')}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.cleanMode')}>
										{capabilities.supportsCleanMode
											? t('models.inspector.overview.yes')
											: t('models.inspector.overview.no')}
									</DescriptionList.Item>
								</DescriptionList>
							</LayerCard.Body>
						</LayerCard>

						{/* Card 3: Languages & Audio Inputs */}
						<LayerCard>
							<LayerCard.Header divided>
								<LayerCard.Title>{t('models.detail.specs.langAudioTitle')}</LayerCard.Title>
								<InfoBadge tone="neutral" variant="outline">
									{formatSampleRates(capabilities.supportedSampleRates)}
								</InfoBadge>
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								<DescriptionList columns={1}>
									<DescriptionList.Item term={t('models.detail.specs.codeSwitching')}>
										{capabilities.supportsCodeSwitching
											? t('models.inspector.overview.yes')
											: t('models.inspector.overview.no')}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.autoLid')}>
										{capabilities.supportsAutoLid
											? t('models.inspector.overview.yes')
											: t('models.inspector.overview.no')}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.sampleRates')}>
										{formatSampleRates(capabilities.supportedSampleRates)}
									</DescriptionList.Item>
								</DescriptionList>

								<div className="space-y-2 border-t border-basalt-border/60 pt-3">
									<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
										{t('models.detail.specs.supportedLanguages', {
											count: provider.supportedLanguages.length,
										})}
									</div>
									<div className="flex flex-wrap gap-1">
										{provider.supportedLanguages.map((lang) => (
											<InfoBadge
												key={lang}
												tone="neutral"
												variant="outline"
												tooltip={describeLanguageTooltip(lang, lang === 'none', locale)}
											>
												{formatLanguageBadgeLabel(lang, lang === 'none', locale)}
											</InfoBadge>
										))}
									</div>
								</div>

								<div className="space-y-1.5 border-t border-basalt-border/60 pt-3">
									<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
										{t('models.inspector.overview.tags')}
									</div>
									<div className="flex flex-wrap gap-1">
										{provider.tags.map((tag) => (
											<TagBadge key={tag} name={formatModelTagLabel(tag)} size="sm" />
										))}
									</div>
								</div>
							</LayerCard.Body>
						</LayerCard>

						{/* Card 4: Runtime, Cost & Governance */}
						<LayerCard>
							<LayerCard.Header divided>
								<LayerCard.Title>{t('models.detail.specs.runtimeGovTitle')}</LayerCard.Title>
								<InfoBadge tone={pricing.ratePerHourUsd <= 0 ? 'success' : 'info'} variant="soft">
									{pricing.unitLabel}
								</InfoBadge>
							</LayerCard.Header>
							<LayerCard.Body>
								<DescriptionList columns={1}>
									<DescriptionList.Item term={t('models.detail.specs.deployment')}>
										{formatLocationLabel(provider.location, locale)}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.runnerFootprint')}>
										{(() => {
											const parts = [provider.runtime?.runner ?? integration.protocol]
											if (provider.runtime?.memoryFootprintMb) {
												parts.push(formatMemoryFootprint(provider.runtime.memoryFootprintMb))
											}
											if (provider.runtime?.quantization) {
												parts.push(provider.runtime.quantization)
											}
											return parts.join(' · ')
										})()}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.billingModel')}>
										{pricing.billingModel}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.pricingNotes')}>
										{pricing.notes}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.governance')}>
										{provider.governance
											? `${provider.governance.license} · ${
													provider.governance.zeroDataRetention
														? t('models.detail.specs.zdrYes')
														: t('models.detail.specs.zdrNo')
												}`
											: '—'}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.inspector.desc.vendor')}>
										{integration.vendorName}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.inspector.desc.protocol')}>
										{integration.protocol}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.inspector.desc.authMethod')}>
										{integration.authMethod}
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.modelId')}>
										<Code className="text-basalt-xs">{provider.providerId}</Code>
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.detail.specs.version')}>
										<Code className="text-basalt-xs">{provider.modelVersion}</Code>
									</DescriptionList.Item>
									<DescriptionList.Item term={t('models.inspector.desc.endpoint')}>
										<Code className="block max-w-full truncate text-basalt-xs">
											{integration.endpointSummary}
										</Code>
									</DescriptionList.Item>
								</DescriptionList>
							</LayerCard.Body>
						</LayerCard>
					</div>
				</TabsContent>

				<TabsContent value="integration" className="pt-3">
					<ModelInspectorPanel
						key={`detail-${provider.providerId}`}
						entry={entry}
						settings={settings}
						datasets={datasets}
						probe={probe}
						probing={probing}
						layout="split-integration-test"
						onProbe={onProbe}
						onSaveIntegration={onSaveIntegration}
						onSyncRoso={onSyncRoso}
						onLaunchWithModel={onLaunchWithModel}
						onOpenRunDetail={onOpenRunDetail}
					/>
				</TabsContent>
			</Tabs>
		</div>
	)
}
