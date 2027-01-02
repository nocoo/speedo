import { Button } from '@nocoo/basalt/components/button'
import {
	ANIMATION_PROPS,
	BAR_RADIUS,
	cartesianAxisProps,
	chart,
	ChartFrame,
	ChartLegend,
	ChartTooltip,
	ChartTooltipDivider,
	type ChartTooltipItem,
	chartTooltipProps,
	ChartTooltipRow,
	GRID_PROPS,
} from '@nocoo/basalt/components/chart'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from '@nocoo/basalt/components/dialog'
import { Field } from '@nocoo/basalt/components/field'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { TAG_COLORS, TagBadge } from '@nocoo/basalt/components/tag-badge'
import { Textarea } from '@nocoo/basalt/components/textarea'
import { toast } from '@nocoo/basalt/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import {
	ArrowLeftRight,
	BookOpen,
	Database,
	FolderOpen,
	History,
	Link2,
	Play,
	Save,
	Sparkles,
} from '@nocoo/basalt/icons'
import type {
	DatasetCatalogEntry,
	RunSummaryItem,
	SuiteSourceStatus,
	VocabVersionRecord,
} from '@speedo/shared'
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
	ModelParamsBadge,
	RunBadge,
	VocabBadge,
} from '../components/MetricBadges.tsx'
import { ModelChip } from '../components/ModelChip.tsx'
import { SliceChartSkeleton } from '../components/PageSkeletons.tsx'
import { ScrollableControl } from '../components/ScrollableControl.tsx'
import { SearchInput } from '../components/SearchInput.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { SuiteChip, SuiteLabel, SuiteLogo } from '../components/SuiteChip.tsx'
import { SuiteSourcesPanel } from '../components/SuiteSourcesPanel.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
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
	buildSuiteDiscriminationData,
	type SuiteDiscriminationRow,
} from '../viewmodels/dashboards.state.ts'
import {
	formatLatencyMs,
	formatNormalizedErasurePct,
	formatPctValue,
} from '../viewmodels/format-metrics.state.ts'
import { buildSuiteVocabHistory } from '../viewmodels/four-axis.state.ts'
import type { NavigationState } from '../viewmodels/navigation.state.ts'
import {
	formatRunTimestamp,
	hasHotwordsConfig,
	type VocabFilterMode,
} from '../viewmodels/run-identity.state.ts'
import {
	buildCorpusLanguageChartData,
	buildSelectedSuiteCharts,
	buildSuiteModelPerformance,
	buildSuiteOverviewStats,
	buildSuiteRows,
	buildSuiteRunHistory,
	buildSuiteVolumeChartData,
	collectSuiteLanguages,
	computeSuiteCategoryCounts,
	type CorpusLanguageDatum,
	defaultSuiteDirectoryFilter,
	filterSuiteRows,
	formatHoursCompact,
	hasActiveSuiteDirectoryFilter,
	SUITE_CATEGORY_ORDER,
	type SuiteCategory,
	type SuiteDirectoryFilter,
	type SuiteModelPerformanceRow,
	type SuiteRowSummary,
	type SuiteRunHistoryRow,
	type SuiteSizeBucket,
	type SuiteSliceDatum,
	type SuiteStatusFilter,
	type SuiteVolumeDatum,
} from '../viewmodels/suites.state.ts'

type VolumeChartMetric = 'cases' | 'minutes' | 'tiers'
type DistributionScope = 'corpus' | 'suite'
type SuiteHistoryTab = 'models' | 'runs'

function scoreToneClass(score5: number | null): string {
	if (score5 === null) return 'text-basalt-muted-foreground'
	if (score5 >= 4.2) return 'text-basalt-success'
	if (score5 >= 3.2) return 'text-basalt-warning'
	return 'text-basalt-danger'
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
	const { t } = useI18n()
	if (!active) return null
	const datum = extractTooltipDatum<SuiteVolumeDatum>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ minWidth: '14.5rem', maxWidth: '18.5rem' }}>
			<div className="mb-1">
				<SuiteLabel datasetId={datum.datasetId} size="sm" />
			</div>
			<div className="mb-2 font-mono text-basalt-xs text-basalt-muted-foreground">
				{datum.datasetId}
			</div>
			<ChartTooltipDivider />
			<div className="mt-2 space-y-1">
				<ChartTooltipRow
					label={t('suites.metrics.cases')}
					value={datum.cases}
					color={chart.primary}
				/>
				<ChartTooltipRow
					label={t('suites.tooltip.speechNonSpeech')}
					value={`${datum.speech} / ${datum.nonSpeech}`}
					hideIndicator
				/>
				<ChartTooltipRow
					label={t('suites.tooltip.duration')}
					value={datum.durationMinutes.toFixed(1)}
					unit={t('suites.tooltip.minutesUnit')}
					color={chart.teal}
				/>
				<ChartTooltipRow
					label={t('suites.tooltip.mfaAligned')}
					value={datum.mfa}
					color={chart.jade}
				/>
				<ChartTooltipRow
					label={t('suites.tooltip.tierBreakdown')}
					value={`${datum.tier0} / ${datum.tier1} / ${datum.tier2}`}
					hideIndicator
				/>
			</div>
		</ChartTooltip>
	)
}

function LanguageChartTooltip({ active, payload }: CustomTooltipRenderArgs) {
	const { t } = useI18n()
	if (!active) return null
	const datum = extractTooltipDatum<CorpusLanguageDatum>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ minWidth: '12rem' }}>
			<div className="mb-1 text-basalt-sm font-semibold text-basalt-popover-foreground">
				{t('suites.tooltip.languageTitle', { language: datum.language })}
			</div>
			<ChartTooltipDivider />
			<div className="mt-2 space-y-1">
				<ChartTooltipRow label={t('suites.metrics.cases')} value={datum.cases} color={chart.teal} />
				<ChartTooltipRow
					label={t('suites.tooltip.share')}
					value={datum.sharePct.toFixed(1)}
					unit="%"
					color={chart.primary}
				/>
				{datum.suiteCount > 1 ? (
					<ChartTooltipRow label={t('suites.title')} value={datum.suiteCount} hideIndicator />
				) : null}
			</div>
		</ChartTooltip>
	)
}

function SliceChartTooltip({ active, payload }: CustomTooltipRenderArgs) {
	const { t } = useI18n()
	if (!active) return null
	const datum = extractTooltipDatum<SuiteSliceDatum>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ minWidth: '13rem' }}>
			<div className="mb-1 font-mono text-basalt-sm font-semibold text-basalt-popover-foreground">
				{datum.name}
			</div>
			<ChartTooltipDivider />
			<div className="mt-2 space-y-1">
				<ChartTooltipRow
					label={t('suites.metrics.cases')}
					value={datum.cases}
					color={chart.primary}
				/>
				<ChartTooltipRow
					label={t('suites.tooltip.share')}
					value={datum.sharePct.toFixed(1)}
					unit="%"
					color={chart.jade}
				/>
			</div>
		</ChartTooltip>
	)
}

function DiscriminationChartTooltip({ active, payload }: CustomTooltipRenderArgs) {
	const { t } = useI18n()
	if (!active) return null
	const datum = extractTooltipDatum<SuiteDiscriminationRow>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ minWidth: '14.5rem' }}>
			<div className="mb-1 font-mono text-basalt-sm font-semibold text-basalt-popover-foreground">
				{datum.sliceName}
			</div>
			<ChartTooltipDivider />
			<div className="mt-2 space-y-1">
				<ChartTooltipRow
					label={t('suites.tooltip.modelSpread')}
					value={datum.spreadPct.toFixed(1)}
					unit="%"
					color={chart.purple}
				/>
				<ChartTooltipRow
					label={t('suites.tooltip.meanUnifiedMer')}
					value={datum.meanMerPct.toFixed(1)}
					unit="%"
					color={chart.primary}
				/>
				<ChartTooltipRow
					label={t('suites.tooltip.merRange')}
					value={`${datum.minMerPct.toFixed(1)}% – ${datum.maxMerPct.toFixed(1)}%`}
					hideIndicator
				/>
				<ChartTooltipRow
					label={t('suites.tooltip.modelsCases')}
					value={t('suites.tooltip.modelsCasesValue', {
						models: datum.modelCount,
						cases: datum.sampleCount,
					})}
					hideIndicator
				/>
			</div>
		</ChartTooltip>
	)
}

export function SuitesView({
	datasets,
	suiteSources,
	runs,
	vocabVersions = [],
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
	suiteSources?: readonly SuiteSourceStatus[]
	runs: readonly RunSummaryItem[]
	vocabVersions?: readonly VocabVersionRecord[]
	initialDatasetId?: string
	initialTab?: string
	onSyncUrl: (next: NavigationState) => void
	onBrowseCases: (datasetId: string) => void
	onLaunchRun: (datasetId: string) => void
	onOpenRunDetail: (runId: string) => void
	onOpenCompare: (baselineRunId: string, candidateRunId: string) => void
	onNoteSaved: () => void
}) {
	const { locale, t } = useI18n()
	const suiteRows = useMemo(() => buildSuiteRows(datasets, runs), [datasets, runs])
	const stats = useMemo(() => buildSuiteOverviewStats(suiteRows), [suiteRows])
	const categoryCounts = useMemo(() => computeSuiteCategoryCounts(suiteRows), [suiteRows])
	const languageOptions = useMemo(() => collectSuiteLanguages(suiteRows), [suiteRows])
	const [dirFilter, setDirFilter] = useState<SuiteDirectoryFilter>(() =>
		defaultSuiteDirectoryFilter(),
	)
	const filteredRows = useMemo(() => filterSuiteRows(suiteRows, dirFilter), [suiteRows, dirFilter])
	const hasActiveFilter = hasActiveSuiteDirectoryFilter(dirFilter)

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
	const [showGlossaryHistory, setShowGlossaryHistory] = useState(false)
	const [glossaryDraft, setGlossaryDraft] = useState('')
	const [glossarySummaryDraft, setGlossarySummaryDraft] = useState('')
	const [savingGlossary, setSavingGlossary] = useState(false)
	const [extractingGlossary, setExtractingGlossary] = useState(false)
	const [sourcesDialogOpen, setSourcesDialogOpen] = useState(false)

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
			selectedSuite
				? buildSuiteModelPerformance(selectedSuite.datasetId, runs, vocabFilter, locale)
				: [],
		[locale, runs, selectedSuite, vocabFilter],
	)
	const suiteRunHistory = useMemo(
		() =>
			selectedSuite ? buildSuiteRunHistory(selectedSuite.datasetId, runs, vocabFilter, locale) : [],
		[locale, runs, selectedSuite, vocabFilter],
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
			toast.success(t('suites.toast.savedNote', { name: selectedSuite.name }))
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
				t('suites.toast.extractedGlossary', {
					count: res.glossary.terms.length,
					name: selectedSuite.name,
				}),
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
				toast.success(t('suites.toast.clearedGlossary', { name: selectedSuite.name }))
			} else {
				const res = await saveGlossary(selectedSuite.datasetId, terms, glossarySummaryDraft)
				toast.success(
					t('suites.toast.savedGlossary', {
						count: res.glossary?.terms.length ?? terms.length,
						name: selectedSuite.name,
					}),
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
			header: t('suites.table.suite'),
			wrap: true,
			sortValue: (row) => row.name,
			accessor: (row) => {
				const isSelected = selectedSuite?.datasetId === row.datasetId
				const glossaryTerms = row.glossary?.terms ?? []
				const glossaryPreview = `${glossaryTerms.slice(0, 8).join(', ')}${glossaryTerms.length > 8 ? '…' : ''}`
				const glossarySource =
					row.glossary?.source === 'ai'
						? t('suites.glossary.sourceAi')
						: t('suites.glossary.sourceManual')
				return (
					<div className="flex items-start gap-3">
						<SuiteLogo datasetId={row.datasetId} dataset={row} size={24} className="mt-1" />
						<div className="min-w-0 space-y-1">
							<div className="flex flex-wrap items-center gap-2">
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => {
										setSelectedDatasetId(row.datasetId)
										syncSuiteUrl(row.datasetId, historyMode)
									}}
									className={`h-auto shrink whitespace-normal px-1 py-0 text-left text-basalt-md font-semibold ${isSelected ? 'text-basalt-primary' : ''}`}
								>
									<span className="leading-snug">{row.name}</span>
								</Button>
								{isSelected ? (
									<InfoBadge tone="info" variant="soft">
										{t('suites.badge.selected')}
									</InfoBadge>
								) : null}
								{row.note?.trim() ? (
									<InfoBadge tone="info" variant="soft" tooltip={row.note.trim()}>
										{t('suites.badge.note')}
									</InfoBadge>
								) : null}
								{glossaryTerms.length > 0 ? (
									<InfoBadge
										tone="neutral"
										variant="outline"
										className={`tabular-nums ${TAG_COLORS.violet.className}`}
										tooltip={t('suites.glossary.badgeTooltip', {
											count: glossaryTerms.length,
											source: glossarySource,
											preview: glossaryPreview,
										})}
									>
										<BookOpen className="size-3 shrink-0" />
										<span>{t('suites.chip.glossary', { count: glossaryTerms.length })}</span>
									</InfoBadge>
								) : null}
							</div>
							<div className="flex flex-wrap items-center gap-2">
								<Code className="text-basalt-xs">{row.datasetId}</Code>
								{row.sourceKind ? (
									<InfoBadge
										tone={row.sourceKind === 'builtin' ? 'info' : 'neutral'}
										variant="outline"
										tooltip={row.sourcePath ?? row.sourceLabel}
									>
										{row.sourceKind === 'builtin'
											? t('suites.source.builtin')
											: row.sourceLabel || t('suites.source.external')}
									</InfoBadge>
								) : null}
								<span className="text-basalt-xs text-basalt-muted-foreground">
									{t('suites.table.sliceLangMeta', {
										slices: row.sliceCount,
										langs: row.languageCount,
									})}
								</span>
							</div>
							{row.description?.trim() ? (
								<p className="line-clamp-2 max-w-2xl text-basalt-xs leading-relaxed text-basalt-muted-foreground">
									{row.description.trim()}
								</p>
							) : null}
						</div>
					</div>
				)
			},
		},
		{
			id: 'category',
			header: t('suites.table.category'),
			sortValue: (row) => SUITE_CATEGORY_ORDER[row.category],
			accessor: (row) => {
				const toneClass =
					row.category === 'focus'
						? TAG_COLORS.violet.className
						: row.category === 'core'
							? TAG_COLORS.blue.className
							: row.category === 'realworld'
								? TAG_COLORS.teal.className
								: TAG_COLORS.amber.className
				const labelKey =
					row.category === 'focus'
						? 'suites.directory.cat.focus'
						: row.category === 'core'
							? 'suites.directory.cat.core'
							: row.category === 'realworld'
								? 'suites.directory.cat.realworld'
								: 'suites.directory.cat.synthetic'
				return (
					<div className="flex flex-col items-start gap-1 whitespace-nowrap">
						<InfoBadge tone="neutral" variant="soft" className={toneClass}>
							{t(labelKey)}
						</InfoBadge>
						{row.isLinked ? (
							<InfoBadge
								tone="neutral"
								variant="outline"
								className="text-basalt-xs"
								tooltip={t('suites.directory.badge.linkedTooltip', {
									sources: (row.composedFrom ?? []).join(', '),
								})}
							>
								<Link2 className="size-3 shrink-0" />
								<span>{t('suites.directory.badge.linked')}</span>
							</InfoBadge>
						) : null}
					</div>
				)
			},
		},
		{
			id: 'languages',
			header: t('suites.table.languages'),
			sortValue: (row) => row.languageCount,
			accessor: (row) => {
				const langs = Object.entries(row.languages)
					.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
					.map(([l]) => l)
				const shown = langs.slice(0, 3)
				const rest = langs.length - shown.length
				return (
					<div className="flex flex-wrap items-center gap-1 whitespace-nowrap">
						{shown.map((lang) => (
							<InfoBadge key={lang} tone="neutral" variant="soft" className="uppercase">
								{lang}
							</InfoBadge>
						))}
						{rest > 0 ? (
							<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
								+{rest}
							</span>
						) : null}
					</div>
				)
			},
		},
		{
			id: 'cases',
			header: t('suites.metrics.cases'),
			textAlign: 'end',
			sortValue: (row) => row.sampleCount,
			accessor: (row) => (
				<div className="flex flex-col items-end gap-1 tabular-nums">
					<CountPill
						count={row.sampleCount}
						tone="info"
						tooltip={t('suites.tooltip.speechCountSplit', {
							speech: row.speechSampleCount,
							nonSpeech: row.nonSpeechCount,
						})}
					/>
					{row.mfaWordAlignedSamples > 0 ? (
						<span className="text-basalt-xs text-basalt-muted-foreground">
							{t('suites.table.mfaCount', { count: row.mfaWordAlignedSamples })}
						</span>
					) : null}
				</div>
			),
		},
		{
			id: 'duration',
			header: t('suites.metrics.audio'),
			textAlign: 'end',
			sortValue: (row) => row.totalDurationMs,
			accessor: (row) => (
				<div className="flex flex-col items-end gap-1 tabular-nums">
					<span className="text-basalt-md font-medium">
						{formatHoursCompact(row.totalDurationMs)}
					</span>
					<span className="text-basalt-xs text-basalt-muted-foreground">
						{t('suites.table.avgDuration', { sec: row.avgSampleSec })}
					</span>
				</div>
			),
		},
		{
			id: 'evals',
			header: t('suites.table.evalHistory'),
			textAlign: 'end',
			sortValue: (row) => row.bestNormMerPct ?? 999,
			accessor: (row) =>
				row.runCount > 0 ? (
					<div className="flex flex-col items-end gap-1">
						<MerBadge pct={row.bestNormMerPct} prefix={t('suites.merPrefix.best')} />
						{row.bestModelProviderId ? (
							<div className="flex items-center justify-end gap-1">
								<ModelChip providerId={row.bestModelProviderId} size="sm" />
								{row.modelCount > 1 ? (
									<CountPill
										count={`+${row.modelCount - 1}`}
										tooltip={t('suites.table.moreModelsTooltip', { count: row.modelCount })}
									/>
								) : null}
							</div>
						) : null}
					</div>
				) : (
					<InfoBadge tone="neutral" variant="outline" tooltip={t('suites.table.untestedTooltip')}>
						{t('suites.badge.untested')}
					</InfoBadge>
				),
		},
		{
			id: 'runs',
			header: t('suites.table.runs'),
			textAlign: 'end',
			sortValue: (row) => row.runCount,
			accessor: (row) => (
				<div className="flex flex-col items-end gap-1 tabular-nums whitespace-nowrap">
					<CountPill count={row.runCount} />
					<span className="text-basalt-xs text-basalt-muted-foreground">
						{row.modelCount}{' '}
						{t(row.modelCount === 1 ? 'suites.unit.modelOne' : 'suites.unit.modelMany')}
					</span>
				</div>
			),
		},
		{
			id: 'actions',
			header: t('suites.table.actions'),
			sortable: false,
			accessor: (row) => (
				<div className="flex items-center gap-2">
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={(e) => {
							e.stopPropagation()
							onBrowseCases(row.datasetId)
						}}
					>
						{t('suites.metrics.cases')}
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
						{t('suites.action.run')}
					</Button>
				</div>
			),
		},
	]

	const modelPerfColumns: Array<DataTableColumn<SuiteModelPerformanceRow>> = [
		{
			id: 'model',
			header: t('suites.table.modelTrack'),
			sortValue: (r) => r.bestNormMerPct ?? 999,
			accessor: (r) => {
				const idx = suiteModelPerf.findIndex((x) => x.key === r.key)
				return (
					<div className="flex flex-nowrap items-center gap-2 whitespace-nowrap">
						<span className="w-4 shrink-0 text-basalt-xs font-semibold text-basalt-muted-foreground tabular-nums">
							#{idx + 1}
						</span>
						<ModelChip providerId={r.providerId} size="sm" />
						<InfoBadge
							tone={r.mode === 'streaming' ? 'info' : 'neutral'}
							variant="outline"
							className="shrink-0"
							tooltip={describeModeTooltip(r.mode, locale)}
						>
							{formatEvalModeLabel(r.mode, locale)}
						</InfoBadge>
						{r.vocabLiftPct !== null ? (
							<InfoBadge
								tone={r.vocabLiftPct <= 0 ? 'success' : 'warning'}
								variant="soft"
								className="shrink-0 tabular-nums"
								tooltip={t('suites.tooltip.vocabLift', {
									delta: `${r.vocabLiftPct > 0 ? '+' : ''}${r.vocabLiftPct.toFixed(2)}pp`,
								})}
							>
								Vocab {r.vocabLiftPct > 0 ? '+' : ''}
								{r.vocabLiftPct.toFixed(2)}pp
							</InfoBadge>
						) : r.vocabRunCount > 0 && r.baselineRunCount === 0 ? (
							<InfoBadge
								tone="neutral"
								variant="outline"
								className={`shrink-0 ${TAG_COLORS.violet.className}`}
								tooltip={t('suites.tooltip.vocabOnly')}
							>
								{t('suites.badge.vocabOnly')}
							</InfoBadge>
						) : null}
					</div>
				)
			},
		},
		{
			id: 'normMer',
			header: t('suites.table.unifiedMer'),
			textAlign: 'end',
			sortValue: (r) => r.bestNormMerPct ?? 999,
			accessor: (r) => (
				<div className="flex flex-col items-end gap-1 tabular-nums whitespace-nowrap">
					<MerBadge
						pct={r.bestNormMerPct}
						prefix={r.runCount > 1 ? t('suites.merPrefix.best') : undefined}
					/>
					<span className="text-basalt-xs text-basalt-muted-foreground">
						{r.avgSemMerPct !== null
							? `Sem ${r.avgSemMerPct.toFixed(1)}%${r.avgCerPct !== null ? ` · CER ${r.avgCerPct.toFixed(1)}%` : ''}`
							: `Fmt ${formatPctValue(r.bestFmtMerPct, 2)}`}
						{r.runCount > 1 && r.avgNormMerPct !== null
							? t('suites.table.avgMerSuffix', { val: formatPctValue(r.avgNormMerPct, 2) })
							: ''}
					</span>
				</div>
			),
		},
		{
			id: 'score',
			header: t('suites.table.score'),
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
			header: t('suites.table.speed'),
			textAlign: 'end',
			sortValue: (r) =>
				r.mode === 'streaming' ? (r.bestTtftP50Ms ?? 999_999) : (r.medianRtfx ?? 0),
			accessor: (r) =>
				r.mode === 'streaming' ? (
					<div className="flex flex-col items-end gap-1 text-basalt-xs tabular-nums whitespace-nowrap">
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
			header: t('suites.table.redlines'),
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
						tooltip={t('suites.tooltip.redlinePassRatio', {
							total: r.completedRunCount,
							passed: r.redlinePassCount,
						})}
					>
						{r.redlinePassRatePct === 100
							? t('suites.badge.pass')
							: r.redlinePassRatePct === 0
								? t('suites.badge.fail')
								: `${r.redlinePassRatePct}%`}
					</InfoBadge>
				),
		},
		{
			id: 'runs',
			header: t('suites.table.runs'),
			textAlign: 'end',
			sortValue: (r) => r.runCount,
			accessor: (r) => (
				<div className="flex flex-col items-end gap-1 tabular-nums whitespace-nowrap">
					<CountPill count={r.runCount} />
					<span className="text-basalt-xs text-basalt-muted-foreground">
						{formatRunTimestamp(r.latestRunAt)}
					</span>
				</div>
			),
		},
		{
			id: 'actions',
			header: t('suites.table.detail'),
			sortable: false,
			accessor: (r) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() => onOpenRunDetail(r.bestRunId)}
				>
					{t('suites.action.details')}
				</Button>
			),
		},
	]

	const runHistoryColumns: Array<DataTableColumn<SuiteRunHistoryRow>> = [
		{
			id: 'run',
			header: t('suites.table.run'),
			sortValue: (r) => r.item.run.startedAt,
			accessor: (r) => (
				<div className="flex flex-col gap-1 whitespace-nowrap">
					<div className="flex items-center gap-2">
						<RunBadge
							runId={r.item.run.runId}
							providerId={r.item.run.providerId}
							startedAt={r.item.run.startedAt}
						/>
						{r.item.run.status !== 'completed' ? (
							<InfoBadge tone={getRunStatusTone(r.item.run.status)} variant="soft">
								{formatRunStatusLabel(r.item.run.status, locale)}
							</InfoBadge>
						) : null}
					</div>
					<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
						{t('suites.table.runCasesMeta', {
							time: formatRunTimestamp(r.item.run.startedAt),
							count: r.item.run.selectedSampleCount,
						})}
					</span>
				</div>
			),
		},
		{
			id: 'model',
			header: t('suites.table.modelTrack'),
			sortValue: (r) => r.item.run.providerId,
			accessor: (r) => (
				<div className="flex flex-nowrap items-center gap-2 whitespace-nowrap">
					<ModelChip providerId={r.item.run.providerId} size="sm" />
					<InfoBadge
						tone={r.item.run.mode === 'streaming' ? 'info' : 'neutral'}
						variant="outline"
						className="shrink-0"
						tooltip={describeModeTooltip(r.item.run.mode, locale)}
					>
						{formatEvalModeLabel(r.item.run.mode, locale)}
					</InfoBadge>
					<ModelParamsBadge run={r.item.run} />
					<VocabBadge run={r.item.run} vocab={r.item.vocab} showBaseline={suiteVocabRunCount > 0} />
				</div>
			),
		},
		{
			id: 'mer',
			header: t('suites.table.merBreakdown'),
			textAlign: 'end',
			sortValue: (r) => r.normMerPct ?? 999,
			accessor: (r) => (
				<div className="flex flex-col items-end gap-1 tabular-nums whitespace-nowrap">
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
			header: t('suites.table.score'),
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
			header: t('suites.table.speed'),
			textAlign: 'end',
			sortValue: (r) =>
				r.item.run.mode === 'streaming'
					? (r.item.overall?.ttftP50Ms ?? 999_999)
					: (r.item.overall?.rtfxThroughput ?? 0),
			accessor: (r) =>
				r.item.run.mode === 'streaming' ? (
					<div className="flex flex-col items-end gap-1 text-basalt-xs tabular-nums whitespace-nowrap">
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
			header: t('suites.table.redlines'),
			sortValue: (r) => (r.redlinePassed ? 1 : 0),
			accessor: (r) => (
				<InfoBadge
					tone={r.redlinePassed ? 'success' : 'danger'}
					variant="soft"
					dot
					tooltip={describeRedlineGuardTooltip(r.redlinePassed, r.redlineReasons, locale)}
				>
					{r.redlinePassed ? t('suites.badge.pass') : t('suites.badge.fail')}
				</InfoBadge>
			),
		},
		{
			id: 'actions',
			header: t('suites.table.detail'),
			sortable: false,
			accessor: (r) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() => onOpenRunDetail(r.item.run.runId)}
				>
					{t('suites.action.details')}
				</Button>
			),
		},
	]

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title={t('suites.title')}
				description={t('suites.description')}
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<Button type="button" variant="outline" onClick={() => setSourcesDialogOpen(true)}>
							<FolderOpen className="mr-1 size-3.5" />
							{t('suites.action.manageSources')}
						</Button>
						{selectedSuite ? (
							<>
								<Button
									type="button"
									variant="outline"
									onClick={() => onBrowseCases(selectedSuite.datasetId)}
								>
									<Database className="mr-1 size-3.5" />
									{t('suites.action.browseCases')}
								</Button>
								<Button type="button" onClick={() => onLaunchRun(selectedSuite.datasetId)}>
									<Play className="mr-1 size-3.5" />
									{t('suites.action.runEval')}
								</Button>
							</>
						) : null}
					</div>
				}
			/>

			<Dialog open={sourcesDialogOpen} onOpenChange={setSourcesDialogOpen}>
				<DialogContent size="xl">
					<DialogHeader>
						<DialogTitle>{t('suites.sources.title')}</DialogTitle>
						<DialogDescription>{t('suites.sources.description')}</DialogDescription>
					</DialogHeader>
					<SuiteSourcesPanel
						embedded
						initialSources={suiteSources}
						onSourcesChanged={onNoteSaved}
					/>
				</DialogContent>
			</Dialog>

			<StatGrid columns={4}>
				<StatCard
					label={t('suites.title')}
					value={stats.totalSuites}
					subtitle={t('suites.stat.suitesSubtitle', {
						evaluated: stats.evaluatedSuites,
						annotated: stats.annotatedSuites,
					})}
					trendContent={
						<CountPill
							count={t('suites.stat.testedRatio', {
								evaluated: stats.evaluatedSuites,
								total: stats.totalSuites,
							})}
							tone={stats.evaluatedSuites > 0 ? 'success' : 'neutral'}
							tooltip={t('suites.stat.testedRatioTooltip')}
						/>
					}
				/>
				<StatCard
					label={t('suites.stat.totalCases')}
					value={stats.totalCases.toLocaleString()}
					subtitle={t('suites.stat.casesSubtitle', {
						speech: stats.totalSpeech.toLocaleString(),
						nonSpeech: stats.totalNonSpeech,
					})}
					trendContent={
						<InfoBadge
							tone="info"
							variant="soft"
							tooltip={describeMfaTooltip(stats.totalMfa, locale)}
						>
							{t('suites.stat.mfaAligned', { count: stats.totalMfa })}
						</InfoBadge>
					}
				/>
				<StatCard
					label={t('suites.stat.totalAudio')}
					value={formatHoursCompact(stats.totalDurationMs)}
					subtitle={t('suites.stat.audioSubtitle', { sec: stats.avgSampleSec })}
					trendContent={
						<MetricPill
							value={t('suites.stat.minutesPill', {
								min: Math.round(stats.totalDurationMs / 60_000),
							})}
							tooltip={t('suites.stat.minutesTooltip')}
						/>
					}
				/>
				<StatCard
					label={t('suites.stat.sliceTaxonomy')}
					value={t('suites.chip.langs', { count: stats.distinctLanguages })}
					subtitle={t('suites.stat.slicesSubtitle', { count: stats.totalSlices })}
					trendContent={
						<MetricPill
							value={t('suites.chip.slices', { count: stats.totalSlices })}
							tone="info"
							tooltip={t('suites.stat.slicesTooltip')}
						/>
					}
				/>
			</StatGrid>

			<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-12">
				<LayerCard className="min-w-0 xl:col-span-7">
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<LayerCard.Title>{t('suites.chart.inventoryTitle')}</LayerCard.Title>
							<CountPill count={volumeData.length} tooltip={t('suites.chart.inventoryTooltip')} />
						</div>
						<ToggleGroup
							type="single"
							value={volumeMetric}
							onValueChange={(v) => {
								if (v) setVolumeMetric(v as VolumeChartMetric)
							}}
						>
							<ToggleGroupItem value="cases">{t('suites.metrics.cases')}</ToggleGroupItem>
							<ToggleGroupItem value="minutes">{t('suites.chart.minutes')}</ToggleGroupItem>
							<ToggleGroupItem value="tiers">{t('suites.chart.tiers')}</ToggleGroupItem>
						</ToggleGroup>
					</LayerCard.Header>
					<LayerCard.Body>
						<ChartFrame
							ariaLabel={t('suites.chart.inventoryAria')}
							size="lg"
							legend={
								<ChartLegend
									shape="bar"
									items={
										volumeMetric === 'cases'
											? [
													{
														key: 'speech',
														label: t('suites.chart.legendSpeech'),
														color: chart.primary,
													},
													{
														key: 'nonSpeech',
														label: t('suites.chart.legendNonSpeech'),
														color: chart.amber,
													},
												]
											: volumeMetric === 'minutes'
												? [
														{
															key: 'durationMinutes',
															label: t('suites.chart.legendMinutes'),
															color: chart.teal,
														},
													]
												: [
														{
															key: 'tier0',
															label: t('suites.chart.legendTier0'),
															color: chart.jade,
														},
														{
															key: 'tier1',
															label: t('suites.chart.legendTier1'),
															color: chart.primary,
														},
														{
															key: 'tier2',
															label: t('suites.chart.legendTier2'),
															color: chart.purple,
														},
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
										tickFormatter={(v: number) =>
											volumeMetric === 'minutes' ? `${v}${t('suites.tooltip.minutesUnit')}` : `${v}`
										}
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
												name={t('suites.chart.barSpeech')}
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
												name={t('suites.chart.barNonSpeech')}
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
											name={t('suites.chart.legendMinutes')}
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
												name={t('suites.chart.barTier0')}
												stackId="tier"
												fill={chart.jade}
												{...ANIMATION_PROPS}
											/>
											<Bar
												dataKey="tier1"
												name={t('suites.chart.barTier1')}
												stackId="tier"
												fill={chart.primary}
												{...ANIMATION_PROPS}
											/>
											<Bar
												dataKey="tier2"
												name={t('suites.chart.barTier2')}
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

				<LayerCard className="min-w-0 xl:col-span-5">
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<LayerCard.Title>
								{distScope === 'corpus'
									? t('suites.chart.allLangsTitle')
									: t('suites.chart.selectedLangsTitle')}
							</LayerCard.Title>
							<CountPill
								count={
									distScope === 'corpus' ? corpusLangData.length : selectedCharts.languages.length
								}
								tooltip={t('suites.chart.langsTooltip')}
							/>
						</div>
						<ToggleGroup
							type="single"
							value={distScope}
							onValueChange={(v) => {
								if (v) setDistScope(v as DistributionScope)
							}}
						>
							<ToggleGroupItem value="corpus">{t('suites.chart.allSuites')}</ToggleGroupItem>
							<ToggleGroupItem value="suite">{t('suites.badge.selected')}</ToggleGroupItem>
						</ToggleGroup>
					</LayerCard.Header>
					<LayerCard.Body>
						<ChartFrame
							ariaLabel={t('suites.chart.langsAria')}
							size="lg"
							legend={
								<ChartLegend
									shape="bar"
									items={[
										{
											key: 'cases',
											label: t('suites.chart.legendCasesByLang'),
											color: chart.teal,
										},
									]}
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
										name={t('suites.metrics.cases')}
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
				<LayerCard.Header divided className="flex-col items-stretch gap-3">
					<div className="flex min-w-0 max-w-full flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<LayerCard.Title>{t('suites.directory.title')}</LayerCard.Title>
							<CountPill
								count={
									hasActiveFilter
										? `${filteredRows.length} / ${suiteRows.length}`
										: suiteRows.length
								}
								tooltip={t('suites.directory.countTooltip')}
							/>
						</div>
						<ScrollableControl>
							<ToggleGroup
								type="single"
								value={dirFilter.category}
								onValueChange={(v) => {
									if (v) {
										setDirFilter((prev) => ({
											...prev,
											category: v as 'all' | SuiteCategory,
										}))
									}
								}}
							>
								<ToggleGroupItem value="all">
									{t('suites.directory.cat.all')} ({categoryCounts.all})
								</ToggleGroupItem>
								<ToggleGroupItem value="focus">
									{t('suites.directory.cat.focus')} ({categoryCounts.focus})
								</ToggleGroupItem>
								<ToggleGroupItem value="core">
									{t('suites.directory.cat.core')} ({categoryCounts.core})
								</ToggleGroupItem>
								<ToggleGroupItem value="realworld">
									{t('suites.directory.cat.realworld')} ({categoryCounts.realworld})
								</ToggleGroupItem>
								<ToggleGroupItem value="synthetic">
									{t('suites.directory.cat.synthetic')} ({categoryCounts.synthetic})
								</ToggleGroupItem>
							</ToggleGroup>
						</ScrollableControl>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<div className="w-full min-w-0 flex-1 sm:min-w-56">
							<SearchInput
								value={dirFilter.query}
								onValueChange={(q) => setDirFilter((prev) => ({ ...prev, query: q }))}
								placeholder={t('suites.directory.searchPlaceholder')}
							/>
						</div>
						<div className="w-40">
							<Select
								value={dirFilter.language}
								onValueChange={(lang) => setDirFilter((prev) => ({ ...prev, language: lang }))}
							>
								<SelectTrigger>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">{t('suites.directory.filter.allLangs')}</SelectItem>
									{languageOptions.map((opt) => (
										<SelectItem key={opt.language} value={opt.language}>
											{opt.language.toUpperCase()} ({opt.suiteCount})
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<div className="w-40">
							<Select
								value={dirFilter.size}
								onValueChange={(size) =>
									setDirFilter((prev) => ({ ...prev, size: size as SuiteSizeBucket }))
								}
							>
								<SelectTrigger>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">{t('suites.directory.filter.allSizes')}</SelectItem>
									<SelectItem value="compact">
										{t('suites.directory.filter.sizeCompact')}
									</SelectItem>
									<SelectItem value="medium">{t('suites.directory.filter.sizeMedium')}</SelectItem>
									<SelectItem value="large">{t('suites.directory.filter.sizeLarge')}</SelectItem>
								</SelectContent>
							</Select>
						</div>
						<div className="w-40">
							<Select
								value={dirFilter.status}
								onValueChange={(status) =>
									setDirFilter((prev) => ({ ...prev, status: status as SuiteStatusFilter }))
								}
							>
								<SelectTrigger>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">{t('suites.directory.filter.allStatus')}</SelectItem>
									<SelectItem value="tested">
										{t('suites.directory.filter.statusTested')}
									</SelectItem>
									<SelectItem value="untested">
										{t('suites.directory.filter.statusUntested')}
									</SelectItem>
									<SelectItem value="linked">
										{t('suites.directory.filter.statusLinked')}
									</SelectItem>
									<SelectItem value="glossary">
										{t('suites.directory.filter.statusGlossary')}
									</SelectItem>
								</SelectContent>
							</Select>
						</div>
						{hasActiveFilter ? (
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => setDirFilter(defaultSuiteDirectoryFilter())}
							>
								{t('suites.directory.filter.reset')}
							</Button>
						) : null}
					</div>
				</LayerCard.Header>
				<DataTable
					edge="attached"
					data={filteredRows}
					columns={columns}
					defaultSort={{ id: 'category', dir: 'asc' }}
					density="compact"
					getRowId={(r) => r.datasetId}
					aria-label={t('suites.directory.tableAria')}
				/>
			</LayerCard>

			{selectedSuite ? (
				<>
					<LayerCard>
						<LayerCard.Header divided>
							<div className="flex min-w-0 flex-wrap items-center gap-2">
								<LayerCard.Title>{t('suites.evaluated.title')}</LayerCard.Title>
								<SuiteChip datasetId={selectedSuite.datasetId} dataset={selectedSuite} size="sm" />
								<CountPill
									count={`${suiteModelPerf.length} ${t(suiteModelPerf.length === 1 ? 'suites.unit.trackOne' : 'suites.unit.trackMany')} · ${suiteRunHistory.length} ${t(suiteRunHistory.length === 1 ? 'suites.unit.runOne' : 'suites.unit.runMany')}`}
									tone={suiteModelPerf.length > 0 ? 'info' : 'neutral'}
									tooltip={t('suites.evaluated.countTooltip')}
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
										<ToggleGroupItem value="all">{t('suites.filter.all')}</ToggleGroupItem>
										<ToggleGroupItem value="baseline">
											{t('suites.filter.baseline')}
										</ToggleGroupItem>
										<ToggleGroupItem value="vocab">
											{t('suites.filter.vocab', { count: suiteVocabRunCount })}
										</ToggleGroupItem>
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
									<ToggleGroupItem value="models">{t('suites.history.byModel')}</ToggleGroupItem>
									<ToggleGroupItem value="runs">{t('suites.history.allRuns')}</ToggleGroupItem>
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
										<ArrowLeftRight className="mr-1 size-3.5" />
										{t('suites.action.compareTop2')}
									</Button>
								) : null}
							</div>
						</LayerCard.Header>
						{suiteRunHistory.length === 0 ? (
							<LayerCard.Empty
								title={t('suites.empty.title')}
								description={t('suites.empty.description')}
								action={
									<Button
										type="button"
										size="sm"
										onClick={() => onLaunchRun(selectedSuite.datasetId)}
									>
										<Play className="mr-1 size-3.5" />
										{t('suites.action.runEval')}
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
								aria-label={t('suites.evaluated.modelsTableAria')}
							/>
						) : (
							<DataTable
								edge="attached"
								data={suiteRunHistory}
								columns={runHistoryColumns}
								density="compact"
								getRowId={(r) => r.item.run.runId}
								aria-label={t('suites.evaluated.runsTableAria')}
							/>
						)}
					</LayerCard>

					<AiInsightCard
						scope="suite"
						targetId={selectedSuite.datasetId}
						latestRelatedRunAt={suiteRunHistory[0]?.item.run.completedAt}
						compact
						emptyHint={t('suites.ai.emptyHint')}
					/>

					<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
						<LayerCard className="min-w-0 xl:col-span-6">
							<LayerCard.Header divided>
								<div className="flex min-w-0 items-center gap-3">
									<SuiteLogo
										datasetId={selectedSuite.datasetId}
										dataset={selectedSuite}
										size={28}
									/>
									<div className="min-w-0 space-y-1">
										<LayerCard.Title className="truncate">{selectedSuite.name}</LayerCard.Title>
										<div className="flex flex-wrap items-center gap-2">
											<Code className="text-basalt-xs">{selectedSuite.datasetId}</Code>
											<MetricPill
												value={`v${selectedSuite.version}`}
												tooltip={t('suites.detail.versionTooltip')}
											/>
											<MetricPill
												value={t('suites.detail.casesPill', { count: selectedSuite.sampleCount })}
												tone="info"
												tooltip={t('suites.tooltip.speechCountSplit', {
													speech: selectedSuite.speechSampleCount,
													nonSpeech: selectedSuite.nonSpeechCount,
												})}
											/>
											<MetricPill
												value={formatHoursCompact(selectedSuite.totalDurationMs)}
												tooltip={t('suites.detail.audioTooltip')}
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

								<div className="flex flex-wrap gap-2">
									{Object.entries(selectedSuite.languages).map(([lang, cnt]) => (
										<InfoBadge
											key={lang}
											tone={lang === 'none' ? 'warning' : 'neutral'}
											variant="soft"
											tooltip={describeLanguageTooltip(lang, lang === 'none', locale)}
										>
											{formatLanguageBadgeLabel(lang, lang === 'none', locale)}: {cnt}
										</InfoBadge>
									))}
								</div>

								<div className="flex flex-wrap gap-2">
									{Object.entries(selectedSuite.slices).map(([sliceName, cnt]) => (
										<InfoTooltip key={sliceName} tooltip={describeSliceTooltip(sliceName, locale)}>
											<TagBadge name={`${sliceName} (${cnt})`} size="sm" />
										</InfoTooltip>
									))}
								</div>

								<div className="space-y-2 border-t border-basalt-border/60 pt-3">
									<Field
										label={
											<span className="inline-flex items-center gap-2">
												<span>{t('suites.note.label')}</span>
												{selectedSuite.noteUpdatedAt ? (
													<span className="text-basalt-xs font-normal text-basalt-muted-foreground tabular-nums">
														{t('suites.note.savedAt', {
															time: formatRunTimestamp(selectedSuite.noteUpdatedAt),
														})}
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
											placeholder={t('suites.note.placeholder')}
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
											{t('common.clear')}
										</Button>
										<Button type="button" size="sm" disabled={savingNote} onClick={handleSaveNote}>
											<Save className="mr-1 size-3.5" />
											{savingNote ? t('suites.note.saving') : t('suites.note.save')}
										</Button>
									</div>
								</div>

								<div className="space-y-3 border-t border-basalt-border/60 pt-3">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div className="flex flex-wrap items-center gap-2">
											<span className="inline-flex items-center gap-2 whitespace-nowrap text-basalt-sm font-semibold text-basalt-foreground">
												<BookOpen className="size-3.5 text-basalt-tag-violet-foreground" />
												<span>{t('suites.glossary.title')}</span>
											</span>
											{selectedSuite.glossary && selectedSuite.glossary.terms.length > 0 ? (
												<InfoBadge
													tone="neutral"
													variant="outline"
													className={`tabular-nums ${TAG_COLORS.violet.className}`}
													tooltip={
														selectedSuite.glossary.summary || t('suites.glossary.tooltipDefault')
													}
												>
													{t('suites.glossary.termsCount', {
														count: selectedSuite.glossary.terms.length,
														source:
															selectedSuite.glossary.source === 'ai'
																? t('suites.glossary.sourceAi')
																: t('suites.glossary.sourceManual'),
													})}
												</InfoBadge>
											) : (
												<InfoBadge tone="neutral" variant="outline">
													{t('suites.glossary.none')}
												</InfoBadge>
											)}
										</div>
										<div className="flex items-center gap-2">
											{(() => {
												const suiteVocabHist = buildSuiteVocabHistory(
													selectedSuite.datasetId,
													vocabVersions,
													runs,
												)
												return suiteVocabHist.length > 0 ? (
													<Button
														type="button"
														size="sm"
														variant={showGlossaryHistory ? 'secondary' : 'ghost'}
														onClick={() => setShowGlossaryHistory((v) => !v)}
													>
														<History className="mr-1 size-3.5" />
														{t('suites.glossary.historyBtn', { count: suiteVocabHist.length })}
													</Button>
												) : null
											})()}
											<Button
												type="button"
												size="sm"
												variant="outline"
												disabled={extractingGlossary}
												onClick={() => void handleExtractGlossary()}
											>
												<Sparkles className="mr-1 size-3.5" />
												{extractingGlossary
													? t('suites.glossary.extracting')
													: selectedSuite.glossary
														? t('suites.glossary.reextract')
														: t('suites.glossary.extract')}
											</Button>
											<Button
												type="button"
												size="sm"
												variant="ghost"
												onClick={() => setEditingGlossary((v) => !v)}
											>
												{editingGlossary ? t('common.cancel') : t('suites.glossary.edit')}
											</Button>
										</div>
									</div>

									{showGlossaryHistory
										? (() => {
												const suiteVocabHist = buildSuiteVocabHistory(
													selectedSuite.datasetId,
													vocabVersions,
													runs,
												)
												if (suiteVocabHist.length === 0) {
													return (
														<p className="text-basalt-xs text-basalt-muted-foreground">
															{t('suites.glossary.historyEmpty')}
														</p>
													)
												}
												return (
													<div
														className="space-y-2 rounded-basalt-md border border-basalt-border/60 bg-basalt-muted/20 p-3"
														data-testid="glossary-version-history"
													>
														{suiteVocabHist.map((entry) => (
															<div
																key={entry.vocab.vocabId}
																className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-sm border border-basalt-border/50 bg-basalt-card px-3 py-2 text-basalt-xs"
															>
																<div className="flex flex-wrap items-center gap-2">
																	<span className="font-mono font-semibold text-basalt-foreground">
																		{entry.vocab.versionLabel}
																	</span>
																	{entry.vocab.isActive ? (
																		<InfoBadge tone="success" variant="soft">
																			{t('suites.glossary.activeBadge')}
																		</InfoBadge>
																	) : null}
																	{entry.vocab.hasLangBuckets ? (
																		<InfoBadge tone="info" variant="outline">
																			{t('suites.glossary.langBucketed')}
																		</InfoBadge>
																	) : null}
																	<span className="tabular-nums text-basalt-muted-foreground">
																		{entry.vocab.termCount}t
																	</span>
																	{entry.diffVsActive ? (
																		<span className="tabular-nums text-basalt-muted-foreground">
																			·{' '}
																			{t('suites.glossary.diffSummary', {
																				added: entry.diffVsActive.added.length,
																				removed: entry.diffVsActive.removed.length,
																			})}
																		</span>
																	) : null}
																</div>
																<span className="tabular-nums text-basalt-muted-foreground">
																	{t('suites.glossary.versionRuns', {
																		runs: entry.runCount,
																		models: entry.modelCount,
																	})}
																</span>
															</div>
														))}
													</div>
												)
											})()
										: null}

									{editingGlossary ? (
										<div className="space-y-2">
											<Textarea
												rows={3}
												value={glossaryDraft}
												onChange={(e) => setGlossaryDraft(e.target.value)}
												placeholder={t('suites.glossary.placeholder')}
											/>
											<div className="flex items-center justify-end gap-2">
												<Button
													type="button"
													size="sm"
													variant="ghost"
													disabled={savingGlossary}
													onClick={() => setGlossaryDraft('')}
												>
													{t('common.clear')}
												</Button>
												<Button
													type="button"
													size="sm"
													disabled={savingGlossary}
													onClick={() => void handleSaveGlossary()}
												>
													<Save className="mr-1 size-3.5" />
													{savingGlossary ? t('suites.note.saving') : t('suites.glossary.save')}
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
											{t('suites.glossary.empty')}
										</p>
									)}
								</div>
							</LayerCard.Body>
						</LayerCard>

						<LayerCard className="min-w-0 xl:col-span-6">
							<LayerCard.Header divided>
								<div className="flex items-center gap-2">
									<LayerCard.Title>
										{sliceChartMode === 'volume'
											? t('suites.sliceChart.volumeTitle')
											: t('suites.sliceChart.discriminationTitle')}
									</LayerCard.Title>
									<CountPill
										count={
											sliceChartMode === 'volume'
												? selectedCharts.slices.length
												: suiteDiscrimination.length
										}
										tooltip={
											sliceChartMode === 'volume'
												? t('suites.sliceChart.volumeTooltip')
												: t('suites.sliceChart.discriminationTooltip')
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
										<ToggleGroupItem value="volume">
											{t('suites.sliceChart.volumeTab')}
										</ToggleGroupItem>
										<ToggleGroupItem value="discrimination">
											{t('suites.sliceChart.discriminationTab')}
										</ToggleGroupItem>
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
										ariaLabel={t('suites.sliceChart.discriminationAria')}
										size="md"
										legend={
											<ChartLegend
												shape="bar"
												items={[
													{
														key: 'spreadPct',
														label: t('suites.sliceChart.legendSpread'),
														color: chart.purple,
													},
													{
														key: 'meanMerPct',
														label: t('suites.sliceChart.legendMeanMer'),
														color: chart.primary,
													},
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
													name={t('suites.sliceChart.legendSpread')}
													fill={chart.purple}
													radius={BAR_RADIUS.horizontal}
													{...ANIMATION_PROPS}
												/>
												<Bar
													dataKey="meanMerPct"
													name={t('suites.sliceChart.legendMeanMer')}
													fill={chart.primary}
													radius={BAR_RADIUS.horizontal}
													{...ANIMATION_PROPS}
												/>
											</BarChart>
										</ResponsiveContainer>
									</ChartFrame>
								) : (
									<ChartFrame
										ariaLabel={t('suites.sliceChart.volumeAria')}
										size="md"
										legend={
											<ChartLegend
												shape="bar"
												items={[
													{
														key: 'cases',
														label: t('suites.sliceChart.legendCasesPerSlice'),
														color: chart.primary,
													},
												]}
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
													name={t('suites.metrics.cases')}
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
