import { Button } from '@nocoo/basalt/components/button'
import {
	ANIMATION_PROPS,
	BAR_RADIUS,
	ChartFrame,
	ChartLegend,
	ChartTooltip,
	ChartTooltipDivider,
	type ChartTooltipItem,
	ChartTooltipRow,
	GRID_PROPS,
	cartesianAxisProps,
	chart,
	chartTooltipProps,
} from '@nocoo/basalt/components/chart'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Field } from '@nocoo/basalt/components/field'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { Textarea } from '@nocoo/basalt/components/textarea'
import { toast } from '@nocoo/basalt/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { ArrowLeftRight, BookOpen, Database, Play, Save, Sparkles } from '@nocoo/basalt/icons'
import type { DatasetCatalogEntry, RunSummaryItem } from '@speedo/shared'
import { useEffect, useMemo, useState } from 'react'
import {
	Bar,
	BarChart,
	CartesianGrid,
	Cell,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from 'recharts'
import { AiInsightCard } from '../components/AiInsightCard.tsx'
import {
	CountPill,
	InfoBadge,
	InfoTooltip,
	MerBadge,
	MetricPill,
	RunBadge,
	VocabBadge,
} from '../components/MetricBadges.tsx'
import { ModelChip } from '../components/ModelChip.tsx'
import { SliceChartSkeleton } from '../components/PageSkeletons.tsx'
import { SearchInput } from '../components/SearchInput.tsx'
import { SuiteChip, SuiteLabel, SuiteLogo } from '../components/SuiteChip.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import {
	useDatasetGlossaryMutation,
	useDatasetNoteMutation,
	useDatasetSliceAggregates,
} from '../services/use-speedo-hooks.ts'
import {
	formatEvalModeLabel,
	formatLanguageBadgeLabel,
	formatRunStatusLabel,
	getRunStatusTone,
} from '../viewmodels/badge-format.state.ts'
import {
	describeLanguageTooltip,
	describeMfaTooltip,
	describeModeTooltip,
	describeRedlineGuardTooltip,
	describeSliceTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import {
	type SuiteDiscriminationRow,
	buildSuiteDiscriminationData,
} from '../viewmodels/dashboards.state.ts'
import {
	formatLatencyMs,
	formatNormalizedErasurePct,
	formatPctValue,
} from '../viewmodels/format-metrics.state.ts'
import type { NavigationState } from '../viewmodels/navigation.state.ts'
import {
	type VocabFilterMode,
	formatRunTimestamp,
	hasHotwordsConfig,
} from '../viewmodels/run-identity.state.ts'
import {
	type CorpusLanguageDatum,
	type SuiteModelPerformanceRow,
	type SuiteRowSummary,
	type SuiteRunHistoryRow,
	type SuiteSliceDatum,
	type SuiteVolumeDatum,
	buildCorpusLanguageChartData,
	buildSelectedSuiteCharts,
	buildSuiteModelPerformance,
	buildSuiteOverviewStats,
	buildSuiteRows,
	buildSuiteRunHistory,
	buildSuiteVolumeChartData,
	filterSuiteRows,
	formatHoursCompact,
} from '../viewmodels/suites.state.ts'

type VolumeChartMetric = 'cases' | 'minutes' | 'tiers'
type DistributionScope = 'corpus' | 'suite'
type SuiteHistoryTab = 'models' | 'runs'

function scoreToneClass(score5: number | null): string {
	if (score5 === null) return 'text-basalt-muted-foreground'
	if (score5 >= 4.2) return 'text-emerald-600 dark:text-emerald-400'
	if (score5 >= 3.2) return 'text-amber-600 dark:text-amber-400'
	return 'text-rose-600 dark:text-rose-400'
}

interface CustomTooltipRenderArgs {
	active?: boolean
	payload?: readonly ChartTooltipItem[]
}

function extractTooltipDatum<T>(payload: readonly ChartTooltipItem[] | undefined): T | null {
	const first = payload?.[0] as { payload?: T } | undefined
	return first?.payload ?? null
}

function SuiteVolumeTooltip({ active, payload }: CustomTooltipRenderArgs) {
	if (!active) return null
	const datum = extractTooltipDatum<SuiteVolumeDatum>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ minWidth: '14.5rem', maxWidth: '18.5rem' }}>
			<div className="mb-1">
				<SuiteLabel datasetId={datum.datasetId} size="sm" />
			</div>
			<div className="mb-1.5 font-mono text-basalt-xs text-basalt-muted-foreground">
				{datum.datasetId}
			</div>
			<ChartTooltipDivider />
			<div className="mt-1.5 space-y-1">
				<ChartTooltipRow label="Cases" value={datum.cases} color={chart.primary} />
				<ChartTooltipRow
					label="Speech / Non-Speech"
					value={`${datum.speech} / ${datum.nonSpeech}`}
					hideIndicator
				/>
				<ChartTooltipRow
					label="Duration"
					value={datum.durationMinutes.toFixed(1)}
					unit="m"
					color={chart.teal}
				/>
				<ChartTooltipRow label="MFA Aligned" value={datum.mfa} color={chart.jade} />
				<ChartTooltipRow
					label="Tier 0 / 1 / 2"
					value={`${datum.tier0} / ${datum.tier1} / ${datum.tier2}`}
					hideIndicator
				/>
			</div>
		</ChartTooltip>
	)
}

function LanguageChartTooltip({ active, payload }: CustomTooltipRenderArgs) {
	if (!active) return null
	const datum = extractTooltipDatum<CorpusLanguageDatum>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ minWidth: '12rem' }}>
			<div className="mb-1 text-basalt-sm font-semibold text-basalt-popover-foreground">
				Language: {datum.language}
			</div>
			<ChartTooltipDivider />
			<div className="mt-1.5 space-y-1">
				<ChartTooltipRow label="Cases" value={datum.cases} color={chart.teal} />
				<ChartTooltipRow
					label="Share"
					value={datum.sharePct.toFixed(1)}
					unit="%"
					color={chart.primary}
				/>
				{datum.suiteCount > 1 ? (
					<ChartTooltipRow label="Suites" value={datum.suiteCount} hideIndicator />
				) : null}
			</div>
		</ChartTooltip>
	)
}

function SliceChartTooltip({ active, payload }: CustomTooltipRenderArgs) {
	if (!active) return null
	const datum = extractTooltipDatum<SuiteSliceDatum>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ minWidth: '13rem' }}>
			<div className="mb-1 font-mono text-basalt-sm font-semibold text-basalt-popover-foreground">
				{datum.name}
			</div>
			<ChartTooltipDivider />
			<div className="mt-1.5 space-y-1">
				<ChartTooltipRow label="Cases" value={datum.cases} color={chart.primary} />
				<ChartTooltipRow
					label="Share"
					value={datum.sharePct.toFixed(1)}
					unit="%"
					color={chart.jade}
				/>
			</div>
		</ChartTooltip>
	)
}

function DiscriminationChartTooltip({ active, payload }: CustomTooltipRenderArgs) {
	if (!active) return null
	const datum = extractTooltipDatum<SuiteDiscriminationRow>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ minWidth: '14.5rem' }}>
			<div className="mb-1 font-mono text-basalt-sm font-semibold text-basalt-popover-foreground">
				{datum.sliceName}
			</div>
			<ChartTooltipDivider />
			<div className="mt-1.5 space-y-1">
				<ChartTooltipRow
					label="Model Spread"
					value={datum.spreadPct.toFixed(1)}
					unit="%"
					color={chart.purple}
				/>
				<ChartTooltipRow
					label="Mean Unified MER"
					value={datum.meanMerPct.toFixed(1)}
					unit="%"
					color={chart.primary}
				/>
				<ChartTooltipRow
					label="Range (Best–Worst)"
					value={`${datum.minMerPct.toFixed(1)}% – ${datum.maxMerPct.toFixed(1)}%`}
					hideIndicator
				/>
				<ChartTooltipRow
					label="Models · Cases"
					value={`${datum.modelCount} models · ${datum.sampleCount} cases`}
					hideIndicator
				/>
			</div>
		</ChartTooltip>
	)
}

export function SuitesView({
	datasets,
	runs,
	initialDatasetId,
	initialTab,
	onSyncUrl,
	onBrowseCases,
	onLaunchRun,
	onOpenRunDetail,
	onOpenCompare,
	onNoteSaved,
}: {
	datasets: readonly DatasetCatalogEntry[]
	runs: readonly RunSummaryItem[]
	initialDatasetId?: string
	initialTab?: string
	onSyncUrl: (next: NavigationState) => void
	onBrowseCases: (datasetId: string) => void
	onLaunchRun: (datasetId: string) => void
	onOpenRunDetail: (runId: string) => void
	onOpenCompare: (baselineRunId: string, candidateRunId: string) => void
	onNoteSaved: () => void
}) {
	const suiteRows = useMemo(() => buildSuiteRows(datasets, runs), [datasets, runs])
	const stats = useMemo(() => buildSuiteOverviewStats(suiteRows), [suiteRows])
	const [query, setQuery] = useState('')
	const filteredRows = useMemo(() => filterSuiteRows(suiteRows, query), [suiteRows, query])

	const [selectedDatasetId, setSelectedDatasetId] = useState<string>(
		initialDatasetId ?? suiteRows[0]?.datasetId ?? '',
	)
	const [volumeMetric, setVolumeMetric] = useState<VolumeChartMetric>('cases')
	const [distScope, setDistScope] = useState<DistributionScope>('corpus')
	const [historyMode, setHistoryMode] = useState<SuiteHistoryTab>(
		initialTab === 'runs' ? 'runs' : 'models',
	)
	const [vocabFilter, setVocabFilter] = useState<VocabFilterMode>('all')
	const [sliceChartMode, setSliceChartMode] = useState<'volume' | 'discrimination'>('volume')
	const [noteDraft, setNoteDraft] = useState('')
	const [savingNote, setSavingNote] = useState(false)
	const [editingGlossary, setEditingGlossary] = useState(false)
	const [glossaryDraft, setGlossaryDraft] = useState('')
	const [glossarySummaryDraft, setGlossarySummaryDraft] = useState('')
	const [savingGlossary, setSavingGlossary] = useState(false)
	const [extractingGlossary, setExtractingGlossary] = useState(false)

	useEffect(() => {
		if (initialDatasetId && suiteRows.some((r) => r.datasetId === initialDatasetId)) {
			setSelectedDatasetId(initialDatasetId)
		}
	}, [initialDatasetId, suiteRows])

	useEffect(() => {
		if (initialTab === 'runs' || initialTab === 'models') {
			setHistoryMode(initialTab)
		}
	}, [initialTab])

	const syncSuiteUrl = (datasetId: string, tab: SuiteHistoryTab) => {
		onSyncUrl({
			view: 'suites',
			...(datasetId ? { datasetId } : {}),
			...(tab === 'runs' ? { tab: 'runs' } : {}),
		})
	}

	const selectedSuite = useMemo(
		() =>
			suiteRows.find((r) => r.datasetId === selectedDatasetId) ??
			filteredRows[0] ??
			suiteRows[0] ??
			null,
		[suiteRows, filteredRows, selectedDatasetId],
	)

	useEffect(() => {
		setNoteDraft(selectedSuite?.note ?? '')
		setGlossaryDraft((selectedSuite?.glossary?.terms ?? []).join(', '))
		setGlossarySummaryDraft(selectedSuite?.glossary?.summary ?? '')
		setEditingGlossary(false)
	}, [selectedSuite])

	const volumeData = useMemo(() => buildSuiteVolumeChartData(suiteRows), [suiteRows])
	const corpusLangData = useMemo(() => buildCorpusLanguageChartData(suiteRows), [suiteRows])
	const selectedCharts = useMemo(() => buildSelectedSuiteCharts(selectedSuite), [selectedSuite])
	const suiteVocabRunCount = useMemo(() => {
		if (!selectedSuite) return 0
		return runs.filter(
			(r) => r.run.datasetId === selectedSuite.datasetId && hasHotwordsConfig(r.run),
		).length
	}, [runs, selectedSuite])
	const suiteModelPerf = useMemo(
		() =>
			selectedSuite ? buildSuiteModelPerformance(selectedSuite.datasetId, runs, vocabFilter) : [],
		[runs, selectedSuite, vocabFilter],
	)
	const suiteRunHistory = useMemo(
		() => (selectedSuite ? buildSuiteRunHistory(selectedSuite.datasetId, runs, vocabFilter) : []),
		[runs, selectedSuite, vocabFilter],
	)
	const { slicesByRun: suiteSlicesByRun, loading: loadingSuiteSlices } = useDatasetSliceAggregates(
		selectedSuite?.datasetId,
	)
	const suiteDiscrimination = useMemo(() => {
		if (!selectedSuite) return []
		const enrichedRuns = runs.map((r) => {
			if (r.run.datasetId !== selectedSuite.datasetId) return r
			const slices = suiteSlicesByRun[r.run.runId]
			return slices && slices.length > 0 ? { ...r, slices } : r
		})
		return buildSuiteDiscriminationData(selectedSuite.datasetId, enrichedRuns, [])
	}, [runs, selectedSuite, suiteSlicesByRun])

	const { saveNote } = useDatasetNoteMutation()
	const { saveGlossary, clearGlossary, extractGlossary } = useDatasetGlossaryMutation()
	const handleSaveNote = async () => {
		if (!selectedSuite) return
		setSavingNote(true)
		try {
			await saveNote(selectedSuite.datasetId, noteDraft)
			toast.success(`Saved note for ${selectedSuite.name}`)
			onNoteSaved()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setSavingNote(false)
		}
	}

	const handleExtractGlossary = async () => {
		if (!selectedSuite) return
		setExtractingGlossary(true)
		try {
			const res = await extractGlossary(selectedSuite.datasetId)
			toast.success(
				`Extracted ${res.glossary.terms.length} glossary terms for ${selectedSuite.name}`,
			)
			onNoteSaved()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setExtractingGlossary(false)
		}
	}

	const handleSaveGlossary = async () => {
		if (!selectedSuite) return
		setSavingGlossary(true)
		try {
			const terms = glossaryDraft
				.split(/[,\n]+/)
				.map((s) => s.trim())
				.filter(Boolean)
			if (terms.length === 0) {
				await clearGlossary(selectedSuite.datasetId)
				toast.success(`Cleared glossary for ${selectedSuite.name}`)
			} else {
				const res = await saveGlossary(selectedSuite.datasetId, terms, glossarySummaryDraft)
				toast.success(
					`Saved ${res.glossary?.terms.length ?? terms.length} glossary terms for ${selectedSuite.name}`,
				)
			}
			setEditingGlossary(false)
			onNoteSaved()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setSavingGlossary(false)
		}
	}

	const columns: Array<DataTableColumn<SuiteRowSummary>> = [
		{
			id: 'suite',
			header: 'Suite',
			sortValue: (row) => row.name,
			accessor: (row) => {
				const isSelected = selectedSuite?.datasetId === row.datasetId
				return (
					<div className="flex items-start gap-2.5">
						<SuiteLogo datasetId={row.datasetId} dataset={row} size={24} className="mt-0.5" />
						<div className="min-w-0 space-y-1">
							<div className="flex flex-wrap items-center gap-1.5">
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => {
										setSelectedDatasetId(row.datasetId)
										syncSuiteUrl(row.datasetId, historyMode)
									}}
									className={`h-auto max-w-[260px] px-1 py-0 text-left text-basalt-md font-semibold ${isSelected ? 'text-basalt-primary' : ''}`}
								>
									<span className="truncate">{row.name}</span>
								</Button>
								{isSelected ? (
									<InfoBadge tone="info" variant="soft">
										Selected
									</InfoBadge>
								) : null}
								{row.note?.trim() ? (
									<InfoBadge tone="info" variant="soft" tooltip={row.note.trim()}>
										Note
									</InfoBadge>
								) : null}
								{(row.glossary?.terms.length ?? 0) > 0 ? (
									<InfoBadge
										tone="info"
										variant="soft"
										className="border border-violet-500/30 bg-violet-500/12 text-violet-700 dark:border-violet-400/35 dark:bg-violet-500/20 dark:text-violet-300 tabular-nums"
										tooltip={`已提取 ${row.glossary?.terms.length} 个固定词表（${row.glossary?.source === 'ai' ? 'AI 提取' : '手动维护'}）：${row.glossary?.terms.slice(0, 8).join(', ')}${(row.glossary?.terms.length ?? 0) > 8 ? '…' : ''}`}
									>
										<BookOpen className="size-3 shrink-0" />
										<span>Glossary · {row.glossary?.terms.length}</span>
									</InfoBadge>
								) : null}
							</div>
							<div className="flex flex-wrap items-center gap-1.5">
								<Code className="text-basalt-xs">{row.datasetId}</Code>
								<span className="text-basalt-xs text-basalt-muted-foreground">
									{row.sliceCount} slices · {row.languageCount} langs
								</span>
							</div>
						</div>
					</div>
				)
			},
		},
		{
			id: 'cases',
			header: 'Cases',
			textAlign: 'end',
			sortValue: (row) => row.sampleCount,
			accessor: (row) => (
				<div className="flex flex-col items-end gap-0.5 tabular-nums">
					<CountPill
						count={row.sampleCount}
						tone="info"
						tooltip={`语音 ${row.speechSampleCount} 条 / 非语音红线 ${row.nonSpeechCount} 条`}
					/>
					{row.mfaWordAlignedSamples > 0 ? (
						<span className="text-basalt-xs text-basalt-muted-foreground">
							{row.mfaWordAlignedSamples} MFA
						</span>
					) : null}
				</div>
			),
		},
		{
			id: 'duration',
			header: 'Audio',
			textAlign: 'end',
			sortValue: (row) => row.totalDurationMs,
			accessor: (row) => (
				<div className="flex flex-col items-end gap-0.5 tabular-nums">
					<span className="text-basalt-md font-medium">
						{formatHoursCompact(row.totalDurationMs)}
					</span>
					<span className="text-basalt-xs text-basalt-muted-foreground">
						avg {row.avgSampleSec}s
					</span>
				</div>
			),
		},
		{
			id: 'evals',
			header: 'Eval History',
			textAlign: 'end',
			sortValue: (row) => row.bestNormMerPct ?? 999,
			accessor: (row) =>
				row.runCount > 0 ? (
					<div className="flex flex-col items-end gap-1">
						<div className="flex flex-wrap items-center justify-end gap-1.5">
							<MerBadge pct={row.bestNormMerPct} prefix="Best" />
							<span className="whitespace-nowrap text-basalt-xs text-basalt-muted-foreground tabular-nums">
								{row.modelCount} {row.modelCount === 1 ? 'model' : 'models'} · {row.runCount}{' '}
								{row.runCount === 1 ? 'run' : 'runs'}
							</span>
						</div>
						{row.bestModelProviderId ? (
							<div className="flex items-center justify-end gap-1">
								<ModelChip providerId={row.bestModelProviderId} size="sm" />
								{row.modelCount > 1 ? (
									<CountPill
										count={`+${row.modelCount - 1}`}
										tooltip={`该 Suite 共有 ${row.modelCount} 个模型参与历史评测，点击左侧 Suite 查看全部模型明细`}
									/>
								) : null}
							</div>
						) : null}
					</div>
				) : (
					<InfoBadge
						tone="neutral"
						variant="outline"
						tooltip="该测试集尚无评测记录，可在右侧点击 Run Eval 发起首测"
					>
						Untested
					</InfoBadge>
				),
		},
		{
			id: 'actions',
			header: 'Actions',
			sortable: false,
			accessor: (row) => (
				<div className="flex items-center gap-1.5">
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={(e) => {
							e.stopPropagation()
							onBrowseCases(row.datasetId)
						}}
					>
						Cases
					</Button>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						onClick={(e) => {
							e.stopPropagation()
							onLaunchRun(row.datasetId)
						}}
					>
						Run
					</Button>
				</div>
			),
		},
	]

	const modelPerfColumns: Array<DataTableColumn<SuiteModelPerformanceRow>> = [
		{
			id: 'model',
			header: 'Model & Track',
			sortValue: (r) => r.bestNormMerPct ?? 999,
			accessor: (r) => {
				const idx = suiteModelPerf.findIndex((x) => x.key === r.key)
				return (
					<div className="flex flex-nowrap items-center gap-1.5 whitespace-nowrap">
						<span className="w-4 shrink-0 text-basalt-xs font-semibold text-basalt-muted-foreground tabular-nums">
							#{idx + 1}
						</span>
						<ModelChip providerId={r.providerId} size="sm" />
						<InfoBadge
							tone={r.mode === 'streaming' ? 'info' : 'neutral'}
							variant="outline"
							className="shrink-0"
							tooltip={describeModeTooltip(r.mode)}
						>
							{formatEvalModeLabel(r.mode)}
						</InfoBadge>
						{r.vocabLiftPct !== null ? (
							<InfoBadge
								tone={r.vocabLiftPct <= 0 ? 'success' : 'warning'}
								variant="soft"
								className="shrink-0 tabular-nums"
								tooltip={`同一样本集下，加词表相比无词表基线的 Unified MER 变化（${r.vocabLiftPct > 0 ? '+' : ''}${r.vocabLiftPct.toFixed(2)}pp）`}
							>
								Vocab {r.vocabLiftPct > 0 ? '+' : ''}
								{r.vocabLiftPct.toFixed(2)}pp
							</InfoBadge>
						) : r.vocabRunCount > 0 && r.baselineRunCount === 0 ? (
							<InfoBadge
								tone="info"
								variant="soft"
								className="shrink-0 border border-violet-500/30 bg-violet-500/12 text-violet-700 dark:text-violet-300"
								tooltip="当前仅有启用词表的 Run，尚未跑无词表基线"
							>
								+Vocab Only
							</InfoBadge>
						) : null}
					</div>
				)
			},
		},
		{
			id: 'normMer',
			header: 'Unified MER',
			textAlign: 'end',
			sortValue: (r) => r.bestNormMerPct ?? 999,
			accessor: (r) => (
				<div className="flex flex-col items-end gap-0.5 tabular-nums whitespace-nowrap">
					<MerBadge pct={r.bestNormMerPct} prefix={r.runCount > 1 ? 'Best' : undefined} />
					<span className="text-basalt-xs text-basalt-muted-foreground">
						{r.avgSemMerPct !== null
							? `Sem ${r.avgSemMerPct.toFixed(1)}%${r.avgCerPct !== null ? ` · CER ${r.avgCerPct.toFixed(1)}%` : ''}`
							: `Fmt ${formatPctValue(r.bestFmtMerPct, 2)}`}
						{r.runCount > 1 && r.avgNormMerPct !== null
							? ` · avg ${formatPctValue(r.avgNormMerPct, 2)}`
							: ''}
					</span>
				</div>
			),
		},
		{
			id: 'score',
			header: 'Score',
			textAlign: 'end',
			sortValue: (r) => r.avgScore5 ?? -1,
			accessor: (r) => (
				<span
					className={`whitespace-nowrap text-basalt-md font-semibold tabular-nums ${scoreToneClass(r.avgScore5)}`}
				>
					{r.avgScore5 !== null ? `${r.avgScore5.toFixed(2)} / 5` : '—'}
				</span>
			),
		},
		{
			id: 'speed',
			header: 'Speed',
			textAlign: 'end',
			sortValue: (r) =>
				r.mode === 'streaming' ? (r.bestTtftP50Ms ?? 999_999) : (r.medianRtfx ?? 0),
			accessor: (r) =>
				r.mode === 'streaming' ? (
					<div className="flex flex-col items-end gap-0.5 text-basalt-xs tabular-nums whitespace-nowrap">
						<span className="font-medium text-basalt-foreground">
							TTFT {formatLatencyMs(r.bestTtftP50Ms)}
						</span>
						{r.avgNeRatio !== null ? (
							<span className="text-basalt-muted-foreground">
								NE {formatNormalizedErasurePct(r.avgNeRatio)}
							</span>
						) : null}
					</div>
				) : (
					<span className="whitespace-nowrap text-basalt-md font-medium tabular-nums">
						{r.medianRtfx !== null ? `${r.medianRtfx.toFixed(1)}x RTFx` : '—'}
					</span>
				),
		},
		{
			id: 'redlines',
			header: 'Redlines',
			sortValue: (r) => r.redlinePassRatePct ?? -1,
			accessor: (r) =>
				r.redlinePassRatePct === null ? (
					<span className="text-basalt-xs text-basalt-muted-foreground">—</span>
				) : (
					<InfoBadge
						tone={
							r.redlinePassRatePct === 100
								? 'success'
								: r.redlinePassRatePct === 0
									? 'danger'
									: 'warning'
						}
						variant="soft"
						dot
						tooltip={`全部已完成的 ${r.completedRunCount} 次 Run 中有 ${r.redlinePassCount} 次通过全部安全红线`}
					>
						{r.redlinePassRatePct === 100
							? 'Pass'
							: r.redlinePassRatePct === 0
								? 'Fail'
								: `${r.redlinePassRatePct}%`}
					</InfoBadge>
				),
		},
		{
			id: 'runs',
			header: 'Runs',
			textAlign: 'end',
			sortValue: (r) => r.runCount,
			accessor: (r) => (
				<div className="flex flex-col items-end gap-0.5 tabular-nums whitespace-nowrap">
					<CountPill count={r.runCount} />
					<span className="text-basalt-xs text-basalt-muted-foreground">
						{formatRunTimestamp(r.latestRunAt)}
					</span>
				</div>
			),
		},
		{
			id: 'actions',
			header: 'Detail',
			sortable: false,
			accessor: (r) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() => onOpenRunDetail(r.bestRunId)}
				>
					Details
				</Button>
			),
		},
	]

	const runHistoryColumns: Array<DataTableColumn<SuiteRunHistoryRow>> = [
		{
			id: 'run',
			header: 'Run',
			sortValue: (r) => r.item.run.startedAt,
			accessor: (r) => (
				<div className="flex flex-col gap-0.5 whitespace-nowrap">
					<div className="flex items-center gap-1.5">
						<RunBadge
							runId={r.item.run.runId}
							providerId={r.item.run.providerId}
							startedAt={r.item.run.startedAt}
						/>
						{r.item.run.status !== 'completed' ? (
							<InfoBadge tone={getRunStatusTone(r.item.run.status)} variant="soft">
								{formatRunStatusLabel(r.item.run.status)}
							</InfoBadge>
						) : null}
					</div>
					<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
						{formatRunTimestamp(r.item.run.startedAt)} · {r.item.run.selectedSampleCount} cases
					</span>
				</div>
			),
		},
		{
			id: 'model',
			header: 'Model & Track',
			sortValue: (r) => r.item.run.providerId,
			accessor: (r) => (
				<div className="flex flex-nowrap items-center gap-1.5 whitespace-nowrap">
					<ModelChip providerId={r.item.run.providerId} size="sm" />
					<InfoBadge
						tone={r.item.run.mode === 'streaming' ? 'info' : 'neutral'}
						variant="outline"
						className="shrink-0"
						tooltip={describeModeTooltip(r.item.run.mode)}
					>
						{formatEvalModeLabel(r.item.run.mode)}
					</InfoBadge>
					<VocabBadge run={r.item.run} showBaseline={suiteVocabRunCount > 0} />
				</div>
			),
		},
		{
			id: 'mer',
			header: 'Unified / Rule · Sem',
			textAlign: 'end',
			sortValue: (r) => r.normMerPct ?? 999,
			accessor: (r) => (
				<div className="flex flex-col items-end gap-0.5 tabular-nums whitespace-nowrap">
					<MerBadge pct={r.normMerPct} />
					<span className="text-basalt-xs text-basalt-muted-foreground">
						{r.semMerPct !== null
							? `Rule ${formatPctValue(r.ruleMerPct, 1)} · Sem ${formatPctValue(r.semMerPct, 1)}${r.cerPct !== null ? ` · CER ${formatPctValue(r.cerPct, 1)}` : ''}`
							: `Fmt ${formatPctValue(r.fmtMerPct, 2)}`}
					</span>
				</div>
			),
		},
		{
			id: 'score',
			header: 'Score',
			textAlign: 'end',
			sortValue: (r) => r.score5 ?? -1,
			accessor: (r) => (
				<span
					className={`whitespace-nowrap text-basalt-md font-semibold tabular-nums ${scoreToneClass(r.score5)}`}
				>
					{r.score5 !== null ? `${r.score5.toFixed(2)} / 5` : '—'}
				</span>
			),
		},
		{
			id: 'speed',
			header: 'Speed',
			textAlign: 'end',
			sortValue: (r) =>
				r.item.run.mode === 'streaming'
					? (r.item.overall?.ttftP50Ms ?? 999_999)
					: (r.item.overall?.rtfxThroughput ?? 0),
			accessor: (r) =>
				r.item.run.mode === 'streaming' ? (
					<div className="flex flex-col items-end gap-0.5 text-basalt-xs tabular-nums whitespace-nowrap">
						<span className="font-medium text-basalt-foreground">
							TTFT {formatLatencyMs(r.item.overall?.ttftP50Ms)}
						</span>
						{r.item.overall?.neNormalizedMean !== null &&
						r.item.overall?.neNormalizedMean !== undefined ? (
							<span className="text-basalt-muted-foreground">
								NE {formatNormalizedErasurePct(r.item.overall.neNormalizedMean)}
							</span>
						) : null}
					</div>
				) : (
					<span className="whitespace-nowrap text-basalt-md font-medium tabular-nums">
						{r.item.overall?.rtfxThroughput
							? `${r.item.overall.rtfxThroughput.toFixed(1)}x RTFx`
							: '—'}
					</span>
				),
		},
		{
			id: 'redlines',
			header: 'Redlines',
			sortValue: (r) => (r.redlinePassed ? 1 : 0),
			accessor: (r) => (
				<InfoBadge
					tone={r.redlinePassed ? 'success' : 'danger'}
					variant="soft"
					dot
					tooltip={describeRedlineGuardTooltip(r.redlinePassed, r.redlineReasons)}
				>
					{r.redlinePassed ? 'Pass' : 'Fail'}
				</InfoBadge>
			),
		},
		{
			id: 'actions',
			header: 'Detail',
			sortable: false,
			accessor: (r) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() => onOpenRunDetail(r.item.run.runId)}
				>
					Details
				</Button>
			),
		},
	]

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title="Suites"
				description="Local suite inventory, cross-suite analytics, slice taxonomy, and persistent suite notes."
				actions={
					selectedSuite ? (
						<div className="flex flex-wrap items-center gap-2">
							<Button
								type="button"
								variant="outline"
								onClick={() => onBrowseCases(selectedSuite.datasetId)}
							>
								<Database className="mr-1.5 size-3.5" />
								Browse Cases
							</Button>
							<Button type="button" onClick={() => onLaunchRun(selectedSuite.datasetId)}>
								<Play className="mr-1.5 size-3.5" />
								Run Eval
							</Button>
						</div>
					) : null
				}
			/>

			<StatGrid columns={4}>
				<StatCard
					label="Suites"
					value={stats.totalSuites}
					subtitle={`${stats.evaluatedSuites} evaluated · ${stats.annotatedSuites} annotated`}
					trendContent={
						<CountPill
							count={`${stats.evaluatedSuites}/${stats.totalSuites} tested`}
							tone={stats.evaluatedSuites > 0 ? 'success' : 'neutral'}
							tooltip="已至少运行过 1 次评测的 Suite 比例"
						/>
					}
				/>
				<StatCard
					label="Total Cases"
					value={stats.totalCases.toLocaleString()}
					subtitle={`${stats.totalSpeech.toLocaleString()} speech · ${stats.totalNonSpeech} non-speech`}
					trendContent={
						<InfoBadge tone="info" variant="soft" tooltip={describeMfaTooltip(stats.totalMfa)}>
							{stats.totalMfa} MFA aligned
						</InfoBadge>
					}
				/>
				<StatCard
					label="Total Audio"
					value={formatHoursCompact(stats.totalDurationMs)}
					subtitle={`avg ${stats.avgSampleSec}s per case`}
					trendContent={
						<MetricPill
							value={`${Math.round(stats.totalDurationMs / 60_000)} min`}
							tooltip="全部 Suite 的音频累加总时长（分钟）"
						/>
					}
				/>
				<StatCard
					label="Slice Taxonomy"
					value={`${stats.distinctLanguages} langs`}
					subtitle={`${stats.totalSlices} diagnostic slices`}
					trendContent={
						<MetricPill
							value={`${stats.totalSlices} slices`}
							tone="info"
							tooltip="全部 Suite 的 Slice 总计"
						/>
					}
				/>
			</StatGrid>

			<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-12">
				<LayerCard className="xl:col-span-7">
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<LayerCard.Title>Suite Inventory Comparison</LayerCard.Title>
							<CountPill
								count={volumeData.length}
								tooltip="点击柱条可直接选中对应 Suite 查看 Slice 分布与备注"
							/>
						</div>
						<ToggleGroup
							type="single"
							value={volumeMetric}
							onValueChange={(v) => {
								if (v) setVolumeMetric(v as VolumeChartMetric)
							}}
						>
							<ToggleGroupItem value="cases">Cases</ToggleGroupItem>
							<ToggleGroupItem value="minutes">Minutes</ToggleGroupItem>
							<ToggleGroupItem value="tiers">Tiers</ToggleGroupItem>
						</ToggleGroup>
					</LayerCard.Header>
					<LayerCard.Body>
						<ChartFrame
							ariaLabel="Suite volume and duration comparison chart"
							size="lg"
							legend={
								<ChartLegend
									shape="bar"
									items={
										volumeMetric === 'cases'
											? [
													{ key: 'speech', label: 'Speech Cases', color: chart.primary },
													{ key: 'nonSpeech', label: 'Non-Speech Redline', color: chart.amber },
												]
											: volumeMetric === 'minutes'
												? [{ key: 'durationMinutes', label: 'Audio Minutes', color: chart.teal }]
												: [
														{ key: 'tier0', label: 'Tier 0 Smoke', color: chart.jade },
														{ key: 'tier1', label: 'Tier 1 Golden', color: chart.primary },
														{ key: 'tier2', label: 'Tier 2 Stress', color: chart.purple },
													]
									}
								/>
							}
						>
							<ResponsiveContainer width="100%" height="100%">
								<BarChart
									data={volumeData}
									margin={{ top: 16, right: 16, bottom: 28, left: 4 }}
									onClick={(state) => {
										const clicked = (
											state as { activePayload?: Array<{ payload?: SuiteVolumeDatum }> } | null
										)?.activePayload?.[0]?.payload
										if (clicked?.datasetId) {
											setSelectedDatasetId(clicked.datasetId)
											syncSuiteUrl(clicked.datasetId, historyMode)
										}
									}}
								>
									<CartesianGrid {...GRID_PROPS} />
									<XAxis
										dataKey="shortLabel"
										interval={0}
										angle={-18}
										textAnchor="end"
										height={54}
										{...cartesianAxisProps()}
									/>
									<YAxis
										tickFormatter={(v: number) => (volumeMetric === 'minutes' ? `${v}m` : `${v}`)}
										{...cartesianAxisProps()}
									/>
									<Tooltip
										{...chartTooltipProps({
											cursor: 'bar',
											customTooltip: (tipProps) => <SuiteVolumeTooltip {...tipProps} />,
										})}
									/>
									{volumeMetric === 'cases' ? (
										<>
											<Bar
												dataKey="speech"
												name="Speech"
												stackId="vol"
												fill={chart.primary}
												cursor="pointer"
												{...ANIMATION_PROPS}
											>
												{volumeData.map((d) => (
													<Cell
														key={d.datasetId}
														fill={chart.primary}
														fillOpacity={
															!selectedSuite || selectedSuite.datasetId === d.datasetId ? 1 : 0.45
														}
													/>
												))}
											</Bar>
											<Bar
												dataKey="nonSpeech"
												name="Non-Speech"
												stackId="vol"
												fill={chart.amber}
												radius={BAR_RADIUS.vertical}
												cursor="pointer"
												{...ANIMATION_PROPS}
											/>
										</>
									) : volumeMetric === 'minutes' ? (
										<Bar
											dataKey="durationMinutes"
											name="Audio Minutes"
											fill={chart.teal}
											radius={BAR_RADIUS.vertical}
											cursor="pointer"
											{...ANIMATION_PROPS}
										>
											{volumeData.map((d) => (
												<Cell
													key={d.datasetId}
													fill={chart.teal}
													fillOpacity={
														!selectedSuite || selectedSuite.datasetId === d.datasetId ? 1 : 0.45
													}
												/>
											))}
										</Bar>
									) : (
										<>
											<Bar
												dataKey="tier0"
												name="Tier 0"
												stackId="tier"
												fill={chart.jade}
												{...ANIMATION_PROPS}
											/>
											<Bar
												dataKey="tier1"
												name="Tier 1"
												stackId="tier"
												fill={chart.primary}
												{...ANIMATION_PROPS}
											/>
											<Bar
												dataKey="tier2"
												name="Tier 2"
												stackId="tier"
												fill={chart.purple}
												radius={BAR_RADIUS.vertical}
												{...ANIMATION_PROPS}
											/>
										</>
									)}
								</BarChart>
							</ResponsiveContainer>
						</ChartFrame>
					</LayerCard.Body>
				</LayerCard>

				<LayerCard className="xl:col-span-5">
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<LayerCard.Title>
								{distScope === 'corpus' ? 'All Suites Languages' : 'Selected Suite Languages'}
							</LayerCard.Title>
							<CountPill
								count={
									distScope === 'corpus' ? corpusLangData.length : selectedCharts.languages.length
								}
								tooltip="全部 Suite 或当前选中 Suite 的语种 Case 分布"
							/>
						</div>
						<ToggleGroup
							type="single"
							value={distScope}
							onValueChange={(v) => {
								if (v) setDistScope(v as DistributionScope)
							}}
						>
							<ToggleGroupItem value="corpus">All Suites</ToggleGroupItem>
							<ToggleGroupItem value="suite">Selected</ToggleGroupItem>
						</ToggleGroup>
					</LayerCard.Header>
					<LayerCard.Body>
						<ChartFrame
							ariaLabel="Language distribution bar chart"
							size="lg"
							legend={
								<ChartLegend
									shape="bar"
									items={[{ key: 'cases', label: 'Cases by Language', color: chart.teal }]}
								/>
							}
						>
							<ResponsiveContainer width="100%" height="100%">
								<BarChart
									data={distScope === 'corpus' ? corpusLangData : selectedCharts.languages}
									layout="vertical"
									margin={{ top: 10, right: 20, bottom: 8, left: 8 }}
								>
									<CartesianGrid {...GRID_PROPS} />
									<XAxis type="number" {...cartesianAxisProps()} />
									<YAxis type="category" dataKey="language" width={58} {...cartesianAxisProps()} />
									<Tooltip
										{...chartTooltipProps({
											cursor: 'bar',
											customTooltip: (tipProps) => <LanguageChartTooltip {...tipProps} />,
										})}
									/>
									<Bar
										dataKey="cases"
										name="Cases"
										fill={chart.teal}
										radius={BAR_RADIUS.horizontal}
										{...ANIMATION_PROPS}
									/>
								</BarChart>
							</ResponsiveContainer>
						</ChartFrame>
					</LayerCard.Body>
				</LayerCard>
			</div>

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex items-center gap-2">
						<LayerCard.Title>Suites Directory</LayerCard.Title>
						<CountPill count={filteredRows.length} tooltip="当前筛选命中的 Suite 数量" />
					</div>
					<div className="w-72 max-w-full">
						<SearchInput
							value={query}
							onValueChange={setQuery}
							placeholder="Filter name, model, slice, lang, note..."
						/>
					</div>
				</LayerCard.Header>
				<DataTable
					edge="attached"
					data={filteredRows}
					columns={columns}
					density="compact"
					getRowId={(r) => r.datasetId}
					aria-label="Suites inventory table"
				/>
			</LayerCard>

			{selectedSuite ? (
				<>
					<LayerCard>
						<LayerCard.Header divided>
							<div className="flex min-w-0 flex-wrap items-center gap-2">
								<LayerCard.Title>Evaluated Models</LayerCard.Title>
								<SuiteChip datasetId={selectedSuite.datasetId} dataset={selectedSuite} size="sm" />
								<CountPill
									count={`${suiteModelPerf.length} ${suiteModelPerf.length === 1 ? 'track' : 'tracks'} · ${suiteRunHistory.length} ${suiteRunHistory.length === 1 ? 'run' : 'runs'}`}
									tone={suiteModelPerf.length > 0 ? 'info' : 'neutral'}
									tooltip="该 Suite 上运行过的模型轨道与历史 Run 总数"
								/>
							</div>
							<div className="flex shrink-0 flex-wrap items-center gap-2">
								{suiteVocabRunCount > 0 ? (
									<ToggleGroup
										type="single"
										value={vocabFilter}
										onValueChange={(v) => {
											if (v === 'all' || v === 'baseline' || v === 'vocab') {
												setVocabFilter(v)
											}
										}}
									>
										<ToggleGroupItem value="all">All</ToggleGroupItem>
										<ToggleGroupItem value="baseline">Baseline</ToggleGroupItem>
										<ToggleGroupItem value="vocab">+Vocab ({suiteVocabRunCount})</ToggleGroupItem>
									</ToggleGroup>
								) : null}
								<ToggleGroup
									type="single"
									value={historyMode}
									onValueChange={(v) => {
										if (v === 'models' || v === 'runs') {
											setHistoryMode(v)
											syncSuiteUrl(selectedSuite.datasetId, v)
										}
									}}
								>
									<ToggleGroupItem value="models">By Model</ToggleGroupItem>
									<ToggleGroupItem value="runs">All Runs</ToggleGroupItem>
								</ToggleGroup>
								{suiteModelPerf.length >= 2 && suiteModelPerf[0] && suiteModelPerf[1] ? (
									<Button
										type="button"
										variant="outline"
										onClick={() => {
											const first = suiteModelPerf[0]
											const second = suiteModelPerf[1]
											if (first && second) onOpenCompare(first.bestRunId, second.bestRunId)
										}}
									>
										<ArrowLeftRight className="mr-1.5 size-3.5" />
										Compare Top 2
									</Button>
								) : null}
							</div>
						</LayerCard.Header>
						{suiteRunHistory.length === 0 ? (
							<LayerCard.Empty
								title="No evaluation runs on this suite yet"
								description="Launch an evaluation run to benchmark and compare ASR models on this suite."
								action={
									<Button
										type="button"
										size="sm"
										onClick={() => onLaunchRun(selectedSuite.datasetId)}
									>
										<Play className="mr-1.5 size-3.5" />
										Run Eval
									</Button>
								}
							/>
						) : historyMode === 'models' ? (
							<DataTable
								edge="attached"
								data={suiteModelPerf}
								columns={modelPerfColumns}
								density="compact"
								getRowId={(r) => r.key}
								aria-label="Suite evaluated models"
							/>
						) : (
							<DataTable
								edge="attached"
								data={suiteRunHistory}
								columns={runHistoryColumns}
								density="compact"
								getRowId={(r) => r.item.run.runId}
								aria-label="Suite run history"
							/>
						)}
					</LayerCard>

					<AiInsightCard
						scope="suite"
						targetId={selectedSuite.datasetId}
						latestRelatedRunAt={suiteRunHistory[0]?.item.run.completedAt}
						compact
						emptyHint="Audit slice discrimination power and uncover suspected dirty ground-truth cases across all evaluated models on this suite."
					/>

					<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
						<LayerCard className="xl:col-span-6">
							<LayerCard.Header divided>
								<div className="flex min-w-0 items-center gap-2.5">
									<SuiteLogo
										datasetId={selectedSuite.datasetId}
										dataset={selectedSuite}
										size={28}
									/>
									<div className="min-w-0 space-y-1">
										<LayerCard.Title className="truncate">{selectedSuite.name}</LayerCard.Title>
										<div className="flex flex-wrap items-center gap-1.5">
											<Code className="text-basalt-xs">{selectedSuite.datasetId}</Code>
											<MetricPill value={`v${selectedSuite.version}`} tooltip="Suite 清单版本号" />
											<MetricPill
												value={`${selectedSuite.sampleCount} cases`}
												tone="info"
												tooltip={`语音 ${selectedSuite.speechSampleCount} 条 / 非语音红线 ${selectedSuite.nonSpeechCount} 条`}
											/>
											<MetricPill
												value={formatHoursCompact(selectedSuite.totalDurationMs)}
												tooltip="当前 Suite 音频总时长"
											/>
										</div>
									</div>
								</div>
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								{selectedSuite.description ? (
									<p className="text-basalt-md leading-basalt-relaxed text-basalt-muted-foreground">
										{selectedSuite.description}
									</p>
								) : null}

								<div className="flex flex-wrap gap-1.5">
									{Object.entries(selectedSuite.languages).map(([lang, cnt]) => (
										<InfoBadge
											key={lang}
											tone={lang === 'none' ? 'warning' : 'neutral'}
											variant="soft"
											tooltip={describeLanguageTooltip(lang, lang === 'none')}
										>
											{formatLanguageBadgeLabel(lang, lang === 'none')}: {cnt}
										</InfoBadge>
									))}
								</div>

								<div className="flex flex-wrap gap-1.5">
									{Object.entries(selectedSuite.slices).map(([sliceName, cnt]) => (
										<InfoTooltip key={sliceName} tooltip={describeSliceTooltip(sliceName)}>
											<TagBadge name={`${sliceName} (${cnt})`} size="sm" />
										</InfoTooltip>
									))}
								</div>

								<div className="space-y-2 border-t border-basalt-border/60 pt-3">
									<Field
										label={
											<span className="inline-flex items-center gap-2">
												<span>Suite Note</span>
												{selectedSuite.noteUpdatedAt ? (
													<span className="text-basalt-xs font-normal text-basalt-muted-foreground tabular-nums">
														Saved {formatRunTimestamp(selectedSuite.noteUpdatedAt)}
													</span>
												) : null}
											</span>
										}
										required={false}
									>
										<Textarea
											rows={3}
											value={noteDraft}
											onChange={(e) => setNoteDraft(e.target.value)}
											placeholder="记录这套 Suite 的适用场景、标注特点、已知真值噪音或评测关注点..."
										/>
									</Field>
									<div className="flex items-center justify-end gap-2">
										<Button
											type="button"
											size="sm"
											variant="ghost"
											disabled={savingNote || !noteDraft}
											onClick={() => setNoteDraft('')}
										>
											Clear
										</Button>
										<Button type="button" size="sm" disabled={savingNote} onClick={handleSaveNote}>
											<Save className="mr-1.5 size-3.5" />
											{savingNote ? 'Saving...' : 'Save Note'}
										</Button>
									</div>
								</div>

								<div className="space-y-2.5 border-t border-basalt-border/60 pt-3">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div className="flex flex-wrap items-center gap-1.5">
											<span className="inline-flex items-center gap-1.5 whitespace-nowrap text-basalt-sm font-semibold text-basalt-foreground">
												<BookOpen className="size-3.5 text-violet-600 dark:text-violet-400" />
												<span>Suite Glossary</span>
											</span>
											{selectedSuite.glossary && selectedSuite.glossary.terms.length > 0 ? (
												<InfoBadge
													tone="info"
													variant="soft"
													className="border border-violet-500/30 bg-violet-500/12 text-violet-700 dark:text-violet-300 tabular-nums"
													tooltip={
														selectedSuite.glossary.summary || '发起 Eval Run 时可一键开关注入此词表'
													}
												>
													{selectedSuite.glossary.terms.length} terms ·{' '}
													{selectedSuite.glossary.source === 'ai' ? 'AI' : 'Manual'}
												</InfoBadge>
											) : (
												<InfoBadge tone="neutral" variant="outline">
													None
												</InfoBadge>
											)}
										</div>
										<div className="flex items-center gap-1.5">
											<Button
												type="button"
												size="sm"
												variant="outline"
												disabled={extractingGlossary}
												onClick={() => void handleExtractGlossary()}
											>
												<Sparkles className="mr-1.5 size-3.5" />
												{extractingGlossary
													? 'Extracting...'
													: selectedSuite.glossary
														? 'Re-extract AI'
														: 'AI Extract'}
											</Button>
											<Button
												type="button"
												size="sm"
												variant="ghost"
												onClick={() => setEditingGlossary((v) => !v)}
											>
												{editingGlossary ? 'Cancel' : 'Edit'}
											</Button>
										</div>
									</div>

									{editingGlossary ? (
										<div className="space-y-2">
											<Textarea
												rows={3}
												value={glossaryDraft}
												onChange={(e) => setGlossaryDraft(e.target.value)}
												placeholder="逗号或换行分隔专有名词、人名与术语，如: Xukai, Jingyi, Qiongfang, ACS, LID"
											/>
											<div className="flex items-center justify-end gap-2">
												<Button
													type="button"
													size="sm"
													variant="ghost"
													disabled={savingGlossary}
													onClick={() => setGlossaryDraft('')}
												>
													Clear
												</Button>
												<Button
													type="button"
													size="sm"
													disabled={savingGlossary}
													onClick={() => void handleSaveGlossary()}
												>
													<Save className="mr-1.5 size-3.5" />
													{savingGlossary ? 'Saving...' : 'Save Glossary'}
												</Button>
											</div>
										</div>
									) : selectedSuite.glossary && selectedSuite.glossary.terms.length > 0 ? (
										<div className="space-y-2">
											{selectedSuite.glossary.summary ? (
												<p className="text-basalt-xs leading-relaxed text-basalt-muted-foreground">
													{selectedSuite.glossary.summary}
												</p>
											) : null}
											<div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto rounded-basalt-md border border-basalt-border/60 bg-basalt-background/50 p-2">
												{selectedSuite.glossary.terms.map((term) => (
													<TagBadge key={term} name={term} size="sm" />
												))}
											</div>
										</div>
									) : (
										<p className="text-basalt-xs text-basalt-muted-foreground">
											尚未配置固定词表。对于会议、企业或专业领域 Suite，可点击「AI
											Extract」自动提取共性人名与术语。
										</p>
									)}
								</div>
							</LayerCard.Body>
						</LayerCard>

						<LayerCard className="xl:col-span-6">
							<LayerCard.Header divided>
								<div className="flex items-center gap-2">
									<LayerCard.Title>
										{sliceChartMode === 'volume' ? 'Slice Breakdown' : 'Slice Discrimination Power'}
									</LayerCard.Title>
									<CountPill
										count={
											sliceChartMode === 'volume'
												? selectedCharts.slices.length
												: suiteDiscrimination.length
										}
										tooltip={
											sliceChartMode === 'volume'
												? '当前选中 Suite 内部各 Slice 的 Case 分布'
												: '各 Slice 在多模型间的 MER 区分度（Spread = 最差 - 最优）与平均难度'
										}
									/>
								</div>
								{suiteDiscrimination.length > 0 || loadingSuiteSlices ? (
									<ToggleGroup
										type="single"
										value={sliceChartMode}
										onValueChange={(v) => {
											if (v === 'volume' || v === 'discrimination') setSliceChartMode(v)
										}}
									>
										<ToggleGroupItem value="volume">Volume</ToggleGroupItem>
										<ToggleGroupItem value="discrimination">Discrimination</ToggleGroupItem>
									</ToggleGroup>
								) : null}
							</LayerCard.Header>
							<LayerCard.Body>
								{sliceChartMode === 'discrimination' &&
								loadingSuiteSlices &&
								suiteDiscrimination.length === 0 ? (
									<SliceChartSkeleton height={280} />
								) : sliceChartMode === 'discrimination' && suiteDiscrimination.length > 0 ? (
									<ChartFrame
										ariaLabel="Selected suite slice discrimination and difficulty chart"
										size="md"
										legend={
											<ChartLegend
												shape="bar"
												items={[
													{ key: 'spreadPct', label: 'Model Spread %', color: chart.purple },
													{ key: 'meanMerPct', label: 'Mean MER %', color: chart.primary },
												]}
											/>
										}
									>
										<ResponsiveContainer width="100%" height="100%">
											<BarChart
												data={suiteDiscrimination.slice(0, 12)}
												layout="vertical"
												margin={{ top: 8, right: 20, bottom: 8, left: 10 }}
											>
												<CartesianGrid {...GRID_PROPS} />
												<XAxis
													type="number"
													tickFormatter={(v: number) => `${v}%`}
													{...cartesianAxisProps()}
												/>
												<YAxis
													type="category"
													dataKey="sliceName"
													width={136}
													{...cartesianAxisProps()}
												/>
												<Tooltip
													{...chartTooltipProps({
														cursor: 'bar',
														customTooltip: (tipProps) => (
															<DiscriminationChartTooltip {...tipProps} />
														),
													})}
												/>
												<Bar
													dataKey="spreadPct"
													name="Model Spread %"
													fill={chart.purple}
													radius={BAR_RADIUS.horizontal}
													{...ANIMATION_PROPS}
												/>
												<Bar
													dataKey="meanMerPct"
													name="Mean MER %"
													fill={chart.primary}
													radius={BAR_RADIUS.horizontal}
													{...ANIMATION_PROPS}
												/>
											</BarChart>
										</ResponsiveContainer>
									</ChartFrame>
								) : (
									<ChartFrame
										ariaLabel="Selected suite slice distribution chart"
										size="md"
										legend={
											<ChartLegend
												shape="bar"
												items={[{ key: 'cases', label: 'Cases per Slice', color: chart.primary }]}
											/>
										}
									>
										<ResponsiveContainer width="100%" height="100%">
											<BarChart
												data={selectedCharts.slices}
												layout="vertical"
												margin={{ top: 8, right: 20, bottom: 8, left: 10 }}
											>
												<CartesianGrid {...GRID_PROPS} />
												<XAxis type="number" {...cartesianAxisProps()} />
												<YAxis
													type="category"
													dataKey="name"
													width={136}
													{...cartesianAxisProps()}
												/>
												<Tooltip
													{...chartTooltipProps({
														cursor: 'bar',
														customTooltip: (tipProps) => <SliceChartTooltip {...tipProps} />,
													})}
												/>
												<Bar
													dataKey="cases"
													name="Cases"
													fill={chart.primary}
													radius={BAR_RADIUS.horizontal}
													{...ANIMATION_PROPS}
												/>
											</BarChart>
										</ResponsiveContainer>
									</ChartFrame>
								)}
							</LayerCard.Body>
						</LayerCard>
					</div>
				</>
			) : null}
		</div>
	)
}
