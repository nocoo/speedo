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
import { Activity, Play } from '@nocoo/basalt/icons'
import {
	type DatasetCatalogEntry,
	type EvalMode,
	type ProviderProbeResult,
	type RedactedAppSettings,
	type RunSummaryItem,
	resolvePrimarySliceMer,
} from '@speedo/shared'
import { useEffect, useMemo, useState } from 'react'
import {
	formatEvalModeLabel,
	formatHotwordCapacityFull,
	formatHotwordCapacityShort,
	formatLanguageBadgeLabel,
	formatLocationLabel,
	formatModelTagLabel,
} from '../viewmodels/badge-format.state.ts'
import {
	describeLanguageTooltip,
	describeLocationTooltip,
	describeModeTooltip,
	describeProviderCapabilityTooltip,
	describeRedlineGuardTooltip,
	describeRtfxTooltip,
	describeScore5Tooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { evaluateRedlines } from '../viewmodels/leaderboard-compare.state.ts'
import {
	type ModelCatalogEntry,
	type ModelSuitePerfRow,
	computeRunQualityScore5,
	defaultModeForProvider,
} from '../viewmodels/models.state.ts'
import type { NavigationState } from '../viewmodels/navigation.state.ts'
import {
	type VocabFilterMode,
	hasHotwordsConfig,
	matchesVocabFilter,
} from '../viewmodels/run-identity.state.ts'
import { AiInsightCard } from './AiInsightCard.tsx'
import {
	CountPill,
	InfoBadge,
	MerBadge,
	MetricPill,
	RunBadge,
	VocabBadge,
} from './MetricBadges.tsx'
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
		localWhisper?: Partial<{ baseUrl: string; model: string }>
		localEngines?: Record<string, Partial<{ baseUrl: string; model: string }>>
	}) => Promise<void>
	onSyncRoso: () => Promise<void>
	onLaunchWithModel: (providerId: string, mode: EvalMode) => void
	onOpenRunDetail: (runId: string) => void
}) {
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
			header: 'Suite',
			accessor: (s) => <SuiteChip datasetId={s.suiteId} size="sm" />,
			sortValue: (s) => s.suiteId,
		},
		{
			id: 'runs',
			header: 'Included Runs',
			textAlign: 'end',
			accessor: (s) => <CountPill count={s.runCount} />,
			sortValue: (s) => s.runCount,
		},
		{
			id: 'avgMer',
			header: 'Avg Unified MER',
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
			header: 'Best Unified MER',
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
			header: 'Avg Score',
			textAlign: 'end',
			accessor: (s) =>
				s.avgScore5 !== null ? (
					<InfoBadge
						tone="info"
						variant="soft"
						className="tabular-nums"
						tooltip={describeScore5Tooltip(s.avgScore5)}
					>
						{s.avgScore5.toFixed(2)} / 5
					</InfoBadge>
				) : (
					<span className="text-basalt-sm text-basalt-muted-foreground">—</span>
				),
		},
		{
			id: 'speed',
			header: capabilities.supportsStreaming ? 'Best TTFT' : 'Median RTFx',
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
			header: 'Include',
			width: '76px',
			sortable: false,
			accessor: (r) => {
				const isExcluded = excludedSet.has(r.run.runId)
				return (
					<Switch
						aria-label={`Include ${r.run.runId} in average`}
						checked={!isExcluded}
						disabled={togglingRunId === r.run.runId}
						onCheckedChange={(checked) => onToggleExcludeRun(r.run.runId, !checked)}
					/>
				)
			},
		},
		{
			id: 'run',
			header: 'Run',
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
								tooltip="该 Run 已从本模型均分聚合统计中排除"
							>
								Excluded
							</InfoBadge>
						) : null}
					</div>
				)
			},
			sortValue: (r) => r.run.startedAt,
		},
		{
			id: 'suite',
			header: 'Suite · Track',
			accessor: (r) => (
				<div className="flex flex-wrap items-center gap-1.5">
					<SuiteChip datasetId={r.run.datasetId} size="sm" />
					<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
						{r.run.selectedSampleCount} cases
					</span>
					<InfoBadge
						tone={r.run.mode === 'streaming' ? 'info' : 'neutral'}
						variant="soft"
						tooltip={describeModeTooltip(r.run.mode)}
					>
						{formatEvalModeLabel(r.run.mode)}
					</InfoBadge>
					<VocabBadge run={r.run} showBaseline={vocabRunCount > 0} />
				</div>
			),
		},
		{
			id: 'mer',
			header: 'Unified / Rule · Sem',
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
			header: 'Score',
			textAlign: 'end',
			accessor: (r) => {
				const s5 = computeRunQualityScore5(r)
				return s5 !== null ? (
					<InfoBadge
						tone="info"
						variant="soft"
						className="tabular-nums"
						tooltip={describeScore5Tooltip(s5)}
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
			header: 'Speed',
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
						tooltip={describeRtfxTooltip(r.overall.rtfxThroughput)}
					>
						{r.overall.rtfxThroughput.toFixed(1)}x
					</InfoBadge>
				) : (
					<span className="text-basalt-sm text-basalt-muted-foreground">—</span>
				),
		},
		{
			id: 'redline',
			header: 'Redlines',
			accessor: (r) => {
				const guard = evaluateRedlines(r, r.overall)
				return (
					<InfoBadge
						tone={guard.passed ? 'success' : 'danger'}
						variant="soft"
						dot
						tooltip={describeRedlineGuardTooltip(guard.passed, guard.reasons)}
					>
						{guard.passed ? 'Pass' : (guard.reasons[0] ?? 'Fail')}
					</InfoBadge>
				)
			},
		},
		{
			id: 'actions',
			header: 'Actions',
			sortable: false,
			accessor: (r) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() => onOpenRunDetail(r.run.runId)}
				>
					Details
				</Button>
			),
		},
	]

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				back={back ?? { label: 'Back to Models', onClick: onBack }}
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
								? 'Testing...'
								: probe?.ok
									? `OK (${Math.round(probe.latencyMs)}ms)`
									: 'Test Connection'}
						</Button>
						<Button
							type="button"
							onClick={() =>
								onLaunchWithModel(provider.providerId, defaultModeForProvider(provider))
							}
						>
							<Play className="mr-1.5 size-3.5" />
							Run Eval
						</Button>
					</div>
				}
			/>

			<StatGrid columns={4}>
				<StatCard
					label="Avg Unified MER"
					value={entry.avgNormMerPct !== null ? `${entry.avgNormMerPct.toFixed(2)}%` : 'N/A'}
					subtitle={
						entry.avgSemMerPct !== null
							? `Rule ${entry.avgRuleMerPct !== null ? `${entry.avgRuleMerPct.toFixed(1)}%` : '—'} · Sem ${entry.avgSemMerPct.toFixed(1)}%${entry.avgCerPct !== null ? ` · CER ${entry.avgCerPct.toFixed(1)}%` : ''}`
							: `Best ${entry.bestNormMerPct !== null ? `${entry.bestNormMerPct.toFixed(2)}%` : '—'} · Avg Fmt ${entry.avgFmtMerPct !== null ? `${entry.avgFmtMerPct.toFixed(2)}%` : '—'}`
					}
					trendContent={<MerBadge pct={entry.avgNormMerPct} />}
				/>
				<StatCard
					label="Avg Quality Score"
					value={entry.avgScore5 !== null ? `${entry.avgScore5.toFixed(2)} / 5` : 'N/A'}
					subtitle={`Redline Pass Rate ${entry.redlinePassRatePct !== null ? `${entry.redlinePassRatePct}%` : '—'}`}
					trendContent={
						entry.avgScore5 !== null ? (
							<InfoBadge
								tone="info"
								variant="soft"
								tooltip={describeScore5Tooltip(entry.avgScore5)}
							>
								{entry.avgScore5.toFixed(2)} / 5
							</InfoBadge>
						) : undefined
					}
				/>
				<StatCard
					label={capabilities.supportsStreaming ? 'Best TTFT P50' : 'Median Throughput'}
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
							? `Avg Stable P90 ${entry.avgStableP90Ms !== null ? `${entry.avgStableP90Ms}ms` : '—'}`
							: `${pricing.unitLabel} · ${pricing.billingModel}`
					}
				/>
				<StatCard
					label="Included Runs"
					value={`${entry.includedRunCount} / ${entry.runCount}`}
					subtitle={`${entry.excludedRunCount} excluded from average stats`}
					trendContent={
						<InfoBadge
							tone={provider.configured ? 'success' : 'warning'}
							variant="soft"
							dot
							tooltip={provider.statusNote}
						>
							{provider.configured ? 'Ready' : 'Setup'}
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
					<TabsTrigger value="performance">Performance & Runs</TabsTrigger>
					<TabsTrigger value="specs">Model Card & Specs</TabsTrigger>
					<TabsTrigger value="integration">Integration & Test</TabsTrigger>
				</TabsList>

				<TabsContent value="performance" className="space-y-basalt-layout pt-3">
					<ModelScorecardSection entry={entry} compareEntries={allEntries ?? []} />

					<AiInsightCard
						scope="model"
						targetId={provider.providerId}
						track="all"
						latestRelatedRunAt={entry.latestRunAt}
						compact
						emptyHint="Synthesize cross-suite strengths, recurring errors, and Batch vs Streaming guidance for this model."
					/>

					{entry.suiteBreakdown.length > 0 ? (
						<LayerCard>
							<LayerCard.Header divided>
								<div className="flex items-center gap-2">
									<LayerCard.Title>Average Performance by Suite</LayerCard.Title>
									<CountPill
										count={entry.suiteBreakdown.length}
										tooltip="仅按下方已勾选计入（Include）的 Run 聚合各 Suite 平均表现"
									/>
								</div>
							</LayerCard.Header>
							<DataTable
								edge="attached"
								data={entry.suiteBreakdown}
								columns={suiteCols}
								density="compact"
								getRowId={(s) => s.suiteId}
								aria-label="Model suite performance"
							/>
						</LayerCard>
					) : null}

					<LayerCard>
						<LayerCard.Header divided>
							<div className="flex flex-wrap items-center gap-2">
								<LayerCard.Title>Runs History & Average Inclusion</LayerCard.Title>
								<CountPill
									count={`${entry.includedRunCount} included / ${entry.runCount} total`}
									tooltip="可通过最左侧开关将特定异常 Run 或历史对照实验排除出该模型平均指标统计"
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
									<ToggleGroupItem value="all">All ({entry.runCount})</ToggleGroupItem>
									<ToggleGroupItem value="included">
										Included ({entry.includedRunCount})
									</ToggleGroupItem>
									<ToggleGroupItem value="excluded">
										Excluded ({entry.excludedRunCount})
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
										<ToggleGroupItem value="all">All Vocab</ToggleGroupItem>
										<ToggleGroupItem value="baseline">
											Baseline ({entry.runCount - vocabRunCount})
										</ToggleGroupItem>
										<ToggleGroupItem value="vocab">+Vocab ({vocabRunCount})</ToggleGroupItem>
									</ToggleGroup>
								) : null}
								{excludedForModel.length > 0 ? (
									<Button
										type="button"
										variant="outline"
										onClick={() => onIncludeAllRuns(excludedForModel)}
									>
										Include All
									</Button>
								) : null}
							</div>
						</LayerCard.Header>
						{filteredRuns.length === 0 ? (
							<LayerCard.Empty
								title="No runs in this filter"
								description="Switch All/Included/Excluded or launch an evaluation for this model."
							/>
						) : (
							<DataTable
								edge="attached"
								data={filteredRuns}
								columns={runCols}
								pageSize={filteredRuns.length > 10 ? 10 : undefined}
								density="compact"
								getRowId={(r) => r.run.runId}
								aria-label="Model runs performance"
							/>
						)}
					</LayerCard>
				</TabsContent>

				<TabsContent value="specs" className="space-y-basalt-layout pt-3">
					<div className="grid grid-cols-1 items-start gap-basalt-layout lg:grid-cols-12">
						<LayerCard className="lg:col-span-7">
							<LayerCard.Header divided>
								<div className="flex items-center gap-2">
									<VendorLogo
										vendorId={integration.vendorId}
										vendorName={integration.vendorName}
										size={20}
									/>
									<LayerCard.Title>{provider.displayName}</LayerCard.Title>
								</div>
								<InfoBadge
									tone={provider.location === 'local' ? 'neutral' : 'info'}
									variant="outline"
									tooltip={describeLocationTooltip(provider.location)}
								>
									{formatLocationLabel(provider.location)}
								</InfoBadge>
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								<p className="text-basalt-base leading-basalt-relaxed text-basalt-muted-foreground">
									{provider.description}
								</p>

								<div className="space-y-2 border-t border-basalt-border/60 pt-3">
									<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
										Capabilities
									</div>
									<div className="flex flex-wrap gap-1.5">
										<InfoBadge
											tone={capabilities.supportsBatch ? 'success' : 'neutral'}
											variant="soft"
											tooltip={describeProviderCapabilityTooltip(
												'batch',
												capabilities.supportsBatch,
											)}
										>
											Batch {capabilities.supportsBatch ? 'Yes' : 'No'}
										</InfoBadge>
										<InfoBadge
											tone={capabilities.supportsStreaming ? 'info' : 'neutral'}
											variant="soft"
											tooltip={describeProviderCapabilityTooltip(
												'streaming',
												capabilities.supportsStreaming,
											)}
										>
											Streaming {capabilities.supportsStreaming ? 'Yes' : 'No'}
										</InfoBadge>
										<InfoBadge
											tone={capabilities.supportsPartials ? 'info' : 'neutral'}
											variant="soft"
											tooltip={describeProviderCapabilityTooltip(
												'partials',
												capabilities.supportsPartials,
											)}
										>
											Partials {capabilities.supportsPartials ? 'Yes' : 'No'}
										</InfoBadge>
										<InfoBadge
											tone={capabilities.supportsContextualBiasing ? 'success' : 'neutral'}
											variant="soft"
											tooltip={describeProviderCapabilityTooltip(
												'hotwords',
												capabilities.supportsContextualBiasing,
												capabilities,
											)}
										>
											{formatHotwordCapacityShort(capabilities)}
										</InfoBadge>
										<InfoBadge
											tone={capabilities.supportsWordTimestamps ? 'success' : 'neutral'}
											variant="outline"
										>
											Word Timestamps {capabilities.supportsWordTimestamps ? 'Yes' : 'No'}
										</InfoBadge>
										<InfoBadge
											tone={capabilities.outputsFormattedText ? 'success' : 'neutral'}
											variant="outline"
										>
											ITN / Punctuation {capabilities.outputsFormattedText ? 'Yes' : 'No'}
										</InfoBadge>
									</div>
								</div>

								<div className="grid grid-cols-1 gap-3 border-t border-basalt-border/60 pt-3 sm:grid-cols-2">
									<div className="space-y-1.5">
										<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
											Supported Languages ({provider.supportedLanguages.length})
										</div>
										<div className="flex flex-wrap gap-1">
											{provider.supportedLanguages.map((lang) => (
												<InfoBadge
													key={lang}
													tone="neutral"
													variant="outline"
													tooltip={describeLanguageTooltip(lang, lang === 'none')}
												>
													{formatLanguageBadgeLabel(lang, lang === 'none')}
												</InfoBadge>
											))}
										</div>
									</div>
									<div className="space-y-1.5">
										<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
											Tags
										</div>
										<div className="flex flex-wrap gap-1">
											{provider.tags.map((tag) => (
												<TagBadge key={tag} name={formatModelTagLabel(tag)} size="sm" />
											))}
										</div>
									</div>
								</div>
							</LayerCard.Body>
						</LayerCard>

						<LayerCard className="lg:col-span-5">
							<LayerCard.Header divided>
								<LayerCard.Title>Pricing & Protocol</LayerCard.Title>
								<InfoBadge tone={pricing.ratePerHourUsd <= 0 ? 'success' : 'info'} variant="soft">
									{pricing.unitLabel}
								</InfoBadge>
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								<DescriptionList columns={1}>
									<DescriptionList.Item term="Vocabulary">
										{formatHotwordCapacityFull(capabilities)}
									</DescriptionList.Item>
									<DescriptionList.Item term="Billing Model">
										{pricing.billingModel}
									</DescriptionList.Item>
									<DescriptionList.Item term="Pricing Notes">{pricing.notes}</DescriptionList.Item>
									<DescriptionList.Item term="Vendor">
										{integration.vendorName}
									</DescriptionList.Item>
									<DescriptionList.Item term="Protocol">
										{integration.protocol}
									</DescriptionList.Item>
									<DescriptionList.Item term="Auth">{integration.authMethod}</DescriptionList.Item>
									<DescriptionList.Item term="Model ID">
										<Code className="text-basalt-xs">{provider.providerId}</Code>
									</DescriptionList.Item>
									<DescriptionList.Item term="Version">
										<Code className="text-basalt-xs">{provider.modelVersion}</Code>
									</DescriptionList.Item>
									<DescriptionList.Item term="Endpoint">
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
