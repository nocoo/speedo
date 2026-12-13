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
	chartAxis,
	chartTooltipProps,
} from '@nocoo/basalt/components/chart'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Field } from '@nocoo/basalt/components/field'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { Slider } from '@nocoo/basalt/components/slider'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@nocoo/basalt/components/tabs'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { toast } from '@nocoo/basalt/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import {
	ArrowLeftRight,
	ChevronLeft,
	ChevronRight,
	Pause,
	Play,
	Sparkles,
	Square,
	Trophy,
} from '@nocoo/basalt/icons'
import {
	type CompareRunsResponse,
	type EvaluatedSampleDetail,
	type RunSummaryItem,
	type SampleDiffOutcome,
	type SampleTracePayload,
	resolvePrimarySampleMer,
} from '@speedo/shared'
import { useEffect, useMemo, useState } from 'react'
import {
	Bar,
	BarChart,
	CartesianGrid,
	Cell,
	PolarAngleAxis,
	PolarGrid,
	PolarRadiusAxis,
	Radar,
	RadarChart,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from 'recharts'
import { AlignmentTokenList } from '../components/DiffTokens.tsx'
import {
	CountPill,
	InfoBadge,
	InfoTooltip,
	MerBadge,
	MetricPill,
	RunBadge,
	RunSelectOption,
	VocabBadge,
} from '../components/MetricBadges.tsx'
import { ModelChip } from '../components/ModelChip.tsx'
import {
	AlignmentDiffSkeleton,
	CompareContentSkeleton,
	ReplayCaseSkeleton,
} from '../components/PageSkeletons.tsx'
import { RunDetailPanel } from '../components/RunDetailPanel.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import {
	type WorkspacePageBackAction,
	WorkspacePageHeader,
} from '../components/WorkspacePageHeader.tsx'
import {
	playFullAudioUrl,
	playWavSliceRange,
	stopAudioPlayback,
} from '../services/audio-clip-player.ts'
import {
	useRunComparison,
	useRunDetail,
	useRunSampleDetail,
	useRunSamples,
	useSampleTrace,
	useSemanticJudgeTrigger,
} from '../services/use-speedo-hooks.ts'
import {
	formatLanguageBadgeLabel,
	formatStreamEventLabel,
	formatVerdictLabel,
} from '../viewmodels/badge-format.state.ts'
import {
	describeComparabilityTooltip,
	describeDisclosureTooltip,
	describeLanguageTooltip,
	describeSliceTooltip,
	describeStreamEventTypeTooltip,
	describeStreamWordStateTooltip,
	describeVerdictTooltip,
	describeWinTieLossTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import {
	type MetricTrack,
	buildAsrRadarData,
	filterSampleOutcomes,
	pickDefaultComparablePair,
} from '../viewmodels/leaderboard-compare.state.ts'
import { resolveCanonicalModelName } from '../viewmodels/model-identity.state.ts'
import type { NavigationState, ReplayTab } from '../viewmodels/navigation.state.ts'
import { computeStreamTimelineState } from '../viewmodels/replay-inspector.state.ts'
import { getRunVocabInfo } from '../viewmodels/run-identity.state.ts'

interface SliceCompareDatum {
	slice: string
	deltaPct: number
	baselineMerPct: number
	candidateMerPct: number
	ciLowPct: number
	ciHighPct: number
	sampleCount: number
}

interface CustomTooltipRenderArgs {
	active?: boolean
	payload?: readonly ChartTooltipItem[]
}

function extractTooltipDatum<T>(payload: readonly ChartTooltipItem[] | undefined): T | null {
	const first = payload?.[0] as { payload?: T } | undefined
	return first?.payload ?? null
}

function SliceCompareTooltip({ active, payload }: CustomTooltipRenderArgs) {
	if (!active) return null
	const datum = extractTooltipDatum<SliceCompareDatum>(payload)
	if (!datum) return null

	const deltaSign = datum.deltaPct > 0 ? '+' : ''
	const deltaColor = datum.deltaPct < 0 ? chart.jade : datum.deltaPct > 0 ? chart.rose : chartAxis

	return (
		<ChartTooltip style={{ maxWidth: '18rem', minWidth: '14rem' }}>
			<div className="mb-1.5 text-basalt-sm font-semibold text-basalt-popover-foreground">
				{datum.slice}
			</div>
			<div className="space-y-1">
				<ChartTooltipRow
					label="Δ MER"
					value={`${deltaSign}${datum.deltaPct.toFixed(2)}`}
					unit="%"
					color={deltaColor}
				/>
				<ChartTooltipRow
					label="Baseline"
					value={datum.baselineMerPct}
					unit="%"
					color={chart.primary}
				/>
				<ChartTooltipRow
					label="Candidate"
					value={datum.candidateMerPct}
					unit="%"
					color={chart.purple}
				/>
			</div>
			<ChartTooltipDivider />
			<div className="mt-1.5 space-y-1">
				<ChartTooltipRow
					label="95% CI"
					value={`[${datum.ciLowPct.toFixed(2)}%, ${datum.ciHighPct.toFixed(2)}%]`}
					hideIndicator
				/>
				<ChartTooltipRow label="Cases" value={datum.sampleCount} hideIndicator />
			</div>
		</ChartTooltip>
	)
}

export function ReplayCompareView({
	runs,
	initialTab,
	initialRunId,
	initialCompareRunId,
	initialSampleId,
	back,
	onSyncUrl,
	onDrillDown,
	onOpenLeaderboard,
	onOpenBadCases,
	onOpenAiEval,
	onRefreshOverview,
}: {
	runs: readonly RunSummaryItem[]
	initialTab?: ReplayTab
	initialRunId?: string
	initialCompareRunId?: string
	initialSampleId?: string
	back?: WorkspacePageBackAction
	onSyncUrl: (next: NavigationState) => void
	onDrillDown: (next: NavigationState) => void
	onOpenLeaderboard?: () => void
	onOpenBadCases: (runId: string) => void
	onOpenAiEval: (scope: 'run' | 'group', targetId: string) => void
	onRefreshOverview?: () => void
}) {
	const [tab, setTab] = useState<ReplayTab>(
		initialTab ??
			(initialSampleId
				? 'replay'
				: initialCompareRunId
					? 'compare'
					: initialRunId
						? 'detail'
						: 'compare'),
	)
	const [metricTrack, setMetricTrack] = useState<MetricTrack>('normalized')

	const defaultPair = useMemo(() => pickDefaultComparablePair(runs), [runs])
	const [baselineRunId, setBaselineRunId] = useState<string>(
		initialRunId ?? defaultPair?.baselineRunId ?? runs[0]?.run.runId ?? '',
	)
	const [candidateRunId, setCandidateRunId] = useState<string>(
		initialCompareRunId ?? defaultPair?.candidateRunId ?? runs[1]?.run.runId ?? '',
	)
	const [verdictFilter, setVerdictFilter] = useState<'all' | 'win' | 'loss' | 'tie'>('all')

	const [inspectRunId, setInspectRunId] = useState<string>(initialRunId ?? runs[0]?.run.runId ?? '')
	const [inspectSampleId, setInspectSampleId] = useState<string>(
		initialSampleId && initialSampleId !== '__first__' ? initialSampleId : '',
	)
	const [cursorMs, setCursorMs] = useState<number>(0)
	const [scrubberPlaying, setScrubberPlaying] = useState(false)
	const [playbackRate, setPlaybackRate] = useState<'1' | '2'>('1')
	const [activeSliceLabel, setActiveSliceLabel] = useState<string | null>(null)

	useEffect(() => {
		if (initialRunId) setInspectRunId(initialRunId)
		if (initialTab) setTab(initialTab)
		if (initialCompareRunId) {
			if (initialRunId) setBaselineRunId(initialRunId)
			setCandidateRunId(initialCompareRunId)
			if (!initialTab) setTab('compare')
		} else if (initialSampleId) {
			if (initialSampleId !== '__first__') setInspectSampleId(initialSampleId)
			if (!initialTab) setTab('replay')
		} else if (initialRunId && !initialTab) {
			setTab('detail')
		}
	}, [initialTab, initialRunId, initialCompareRunId, initialSampleId])

	const buildNavForTab = (
		targetTab: ReplayTab,
		overrides?: {
			runId?: string
			compareRunId?: string
			sampleId?: string
		},
	): NavigationState => {
		if (targetTab === 'compare') {
			const baseId = overrides?.runId ?? baselineRunId
			const candId = overrides?.compareRunId ?? candidateRunId
			return {
				view: 'replay',
				tab: 'compare',
				...(baseId ? { runId: baseId } : {}),
				...(candId ? { compareRunId: candId } : {}),
			}
		}
		const rId = overrides?.runId ?? inspectRunId
		if (targetTab === 'detail') {
			return {
				view: 'replay',
				tab: 'detail',
				...(rId ? { runId: rId } : {}),
			}
		}
		const sId = overrides?.sampleId ?? inspectSampleId
		return {
			view: 'replay',
			tab: 'replay',
			...(rId ? { runId: rId } : {}),
			...(sId ? { sampleId: sId } : {}),
		}
	}

	useEffect(() => {
		if (!baselineRunId && defaultPair) setBaselineRunId(defaultPair.baselineRunId)
		if (!candidateRunId && defaultPair) setCandidateRunId(defaultPair.candidateRunId)
		if (!inspectRunId && runs[0]) setInspectRunId(runs[0].run.runId)
	}, [defaultPair, baselineRunId, candidateRunId, inspectRunId, runs])

	const baselineRunSummary = useMemo(
		() => runs.find((item) => item.run.runId === baselineRunId) ?? null,
		[runs, baselineRunId],
	)
	const candidateRunSummary = useMemo(
		() => runs.find((item) => item.run.runId === candidateRunId) ?? null,
		[runs, candidateRunId],
	)
	const isVocabAbPair = useMemo(() => {
		if (!baselineRunSummary || !candidateRunSummary) return false
		const baseVocab = getRunVocabInfo(baselineRunSummary.run).hasVocab
		const candVocab = getRunVocabInfo(candidateRunSummary.run).hasVocab
		return baseVocab !== candVocab
	}, [baselineRunSummary, candidateRunSummary])

	const { result: compareResult, loading: loadingCompare } = useRunComparison(
		{
			baselineRunId,
			candidateRunId,
			metric: metricTrack === 'formatted' ? 'fmt' : 'norm',
		},
		(err) => toast.danger(err.message),
	)

	const {
		samples: runSamples,
		loading: loadingSamples,
		reload: reloadRunSamples,
	} = useRunSamples(inspectRunId, (err) => toast.danger(err.message), { lite: true })
	const { summary: detailedRunSummary, loading: loadingRunDetail } = useRunDetail(
		tab === 'detail' ? inspectRunId : null,
	)
	const { runSemanticJudge, semanticJudging } = useSemanticJudgeTrigger()

	const handleRunSemanticJudge = async (runId: string) => {
		try {
			const res = await runSemanticJudge(runId)
			const r = res.result
			toast.success(
				r
					? `Semantic Judge completed: Sem-MER ${r.semMer !== null ? `${(r.semMer * 100).toFixed(2)}%` : 'N/A'} (${r.cacheHits} cached, ${r.newlyJudged} new)`
					: 'Semantic Judge completed',
			)
			reloadRunSamples()
			onRefreshOverview?.()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	useEffect(() => {
		if (runSamples.length === 0) return
		setInspectSampleId((prev) => {
			if (initialSampleId && runSamples.some((s) => s.sample.sampleId === initialSampleId)) {
				return initialSampleId
			}
			if (prev && runSamples.some((s) => s.sample.sampleId === prev)) return prev
			return runSamples[0]?.sample.sampleId ?? ''
		})
	}, [runSamples, initialSampleId])

	const tracePayload = useSampleTrace(inspectRunId, inspectSampleId)

	useEffect(() => {
		if (!tracePayload) return
		setScrubberPlaying(false)
		setCursorMs(0)
	}, [tracePayload])

	useEffect(() => () => stopAudioPlayback(), [])

	const activeSummaryDetail = useMemo(
		() => runSamples.find((s) => s.sample.sampleId === inspectSampleId) ?? runSamples[0] ?? null,
		[runSamples, inspectSampleId],
	)
	const activeSampleIdForFetch =
		tab === 'replay' ? (activeSummaryDetail?.sample.sampleId ?? null) : null
	const { detail: fullSampleDetail, loading: loadingSampleDetail } = useRunSampleDetail(
		tab === 'replay' ? inspectRunId : null,
		activeSampleIdForFetch,
	)
	const activeDetail = useMemo(() => {
		if (
			fullSampleDetail &&
			activeSummaryDetail &&
			fullSampleDetail.sample.sampleId === activeSummaryDetail.sample.sampleId
		) {
			return fullSampleDetail
		}
		return activeSummaryDetail
	}, [fullSampleDetail, activeSummaryDetail])

	const streamTimeline = useMemo(() => {
		if (!tracePayload || tracePayload.kind !== 'streaming' || !activeDetail) return null
		return computeStreamTimelineState(
			tracePayload.records,
			activeDetail.sample.wordAlignments,
			cursorMs,
		)
	}, [tracePayload, activeDetail, cursorMs])

	useEffect(() => {
		if (!scrubberPlaying || !streamTimeline) return
		const speed = Number(playbackRate)
		const timer = setInterval(() => {
			setCursorMs((prev) => {
				const next = prev + 100 * speed
				if (next >= streamTimeline.maxOffsetMs) {
					setScrubberPlaying(false)
					return streamTimeline.maxOffsetMs
				}
				return next
			})
		}, 100)
		return () => clearInterval(timer)
	}, [scrubberPlaying, streamTimeline, playbackRate])

	const sliceCompareData: SliceCompareDatum[] = (compareResult?.bySlice ?? []).map((s) => ({
		slice: s.sliceKey.replace(/^slice:/, ''),
		deltaPct: Number((s.deltaMer * 100).toFixed(2)),
		baselineMerPct: Number((s.baselineMer * 100).toFixed(2)),
		candidateMerPct: Number((s.candidateMer * 100).toFixed(2)),
		ciLowPct: Number((s.ci95Low * 100).toFixed(2)),
		ciHighPct: Number((s.ci95High * 100).toFixed(2)),
		sampleCount: s.sampleCount,
	}))

	const filteredOutcomes = useMemo(
		() => filterSampleOutcomes(compareResult?.sampleOutcomes ?? [], verdictFilter),
		[compareResult, verdictFilter],
	)

	const baselineRunItem = useMemo(
		() => runs.find((r) => r.run.runId === baselineRunId) ?? null,
		[runs, baselineRunId],
	)
	const candidateRunItem = useMemo(
		() => runs.find((r) => r.run.runId === candidateRunId) ?? null,
		[runs, candidateRunId],
	)
	const radarData = useMemo(
		() => (baselineRunItem ? buildAsrRadarData(baselineRunItem, candidateRunItem) : []),
		[baselineRunItem, candidateRunItem],
	)

	const outcomeCols: DataTableColumn<SampleDiffOutcome>[] = [
		{
			id: 'sampleId',
			header: 'Case ID',
			accessor: (o) => <Code className="text-basalt-sm">{o.sampleId}</Code>,
		},
		{
			id: 'slice',
			header: 'Slice',
			accessor: (o) => (
				<InfoTooltip tooltip={describeSliceTooltip(o.slice)}>
					<TagBadge name={o.slice} size="sm" />
				</InfoTooltip>
			),
		},
		{
			id: 'base',
			header: 'Baseline',
			textAlign: 'end',
			accessor: (o) => (
				<div className="flex justify-end">
					<MerBadge rate={o.baselineErr} variant="outline" />
				</div>
			),
		},
		{
			id: 'cand',
			header: 'Candidate',
			textAlign: 'end',
			accessor: (o) => (
				<div className="flex justify-end">
					<MerBadge rate={o.candidateErr} />
				</div>
			),
		},
		{
			id: 'verdict',
			header: 'Verdict',
			accessor: (o) => (
				<InfoBadge
					tone={o.verdict === 'win' ? 'success' : o.verdict === 'loss' ? 'danger' : 'neutral'}
					variant="soft"
					dot
					className="tabular-nums"
					tooltip={describeVerdictTooltip(o.verdict)}
				>
					{formatVerdictLabel(o.verdict)} ({(o.deltaErr * 100).toFixed(1)}%)
				</InfoBadge>
			),
		},
		{
			id: 'open',
			header: 'Replay',
			sortable: false,
			accessor: (o) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() => {
						setInspectRunId(candidateRunId)
						setInspectSampleId(o.sampleId)
						setTab('replay')
						onDrillDown(buildNavForTab('replay', { runId: candidateRunId, sampleId: o.sampleId }))
					}}
				>
					Replay
				</Button>
			),
		},
	]

	const handlePlayTokenWindow = async (clipStartMs: number, clipEndMs: number, label: string) => {
		if (!activeDetail) return
		const runMeta = runs.find((r) => r.run.runId === inspectRunId)?.run
		if (!runMeta) return
		try {
			const url = `/api/datasets/${encodeURIComponent(runMeta.datasetId)}/audio/${encodeURIComponent(activeDetail.sample.sampleId)}`
			setActiveSliceLabel(label)
			await playWavSliceRange({
				url,
				clipStartMs,
				clipEndMs,
				sampleRate: activeDetail.sample.audio.sampleRate,
				totalDurationMs: activeDetail.sample.audio.durationMs,
				onEnded: () => setActiveSliceLabel(null),
			})
		} catch (err) {
			setActiveSliceLabel(null)
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const baseInspectSummary = runs.find((r) => r.run.runId === inspectRunId) ?? null
	const inspectRunSummary =
		detailedRunSummary && detailedRunSummary.run.runId === inspectRunId
			? detailedRunSummary
			: baseInspectSummary
	const inspectRunMeta = inspectRunSummary?.run
	const inspectSampleIdx = runSamples.findIndex((s) => s.sample.sampleId === inspectSampleId)

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				back={back}
				title="Replay & Compare"
				description="Run scorecards, side-by-side statistical diffs, and frame-level streaming trace replay."
				actions={
					<div className="flex flex-wrap items-center gap-2">
						{onOpenLeaderboard ? (
							<Button type="button" variant="outline" onClick={onOpenLeaderboard}>
								<Trophy className="mr-1.5 size-3.5" />
								Leaderboard
							</Button>
						) : null}
						<ToggleGroup
							type="single"
							value={metricTrack}
							onValueChange={(v) => {
								if (v === 'normalized' || v === 'formatted') setMetricTrack(v)
							}}
						>
							<ToggleGroupItem value="normalized">Unified MER</ToggleGroupItem>
							<ToggleGroupItem value="formatted">Fmt MER</ToggleGroupItem>
						</ToggleGroup>
						{inspectRunId ? (
							<Button
								type="button"
								variant="secondary"
								onClick={() => onOpenAiEval('run', inspectRunId)}
							>
								<Sparkles className="mr-1.5 size-3.5" />
								AI Judge
							</Button>
						) : null}
					</div>
				}
			/>

			<Tabs
				value={tab}
				onValueChange={(v) => {
					const nextTab = v as ReplayTab
					setTab(nextTab)
					onSyncUrl(buildNavForTab(nextTab))
				}}
			>
				<TabsList>
					<TabsTrigger value="compare">Compare</TabsTrigger>
					<TabsTrigger value="detail">Run Detail</TabsTrigger>
					<TabsTrigger value="replay">Replay</TabsTrigger>
				</TabsList>

				<TabsContent value="detail" className="space-y-basalt-layout pt-3">
					<RunDetailPanel
						key={inspectRunId || 'none'}
						runs={runs}
						selectedRun={inspectRunSummary}
						runSamples={runSamples}
						loadingSamples={loadingSamples}
						loadingSlices={loadingRunDetail}
						onSelectRun={(nextRunId) => {
							setInspectRunId(nextRunId)
							onSyncUrl(buildNavForTab('detail', { runId: nextRunId }))
						}}
						onReplayCase={(sampleId) => {
							setInspectSampleId(sampleId)
							setTab('replay')
							onDrillDown(buildNavForTab('replay', { runId: inspectRunId, sampleId }))
						}}
						onCompareWith={(baseId, candId) => {
							setBaselineRunId(baseId)
							setCandidateRunId(candId)
							setTab('compare')
							onDrillDown(buildNavForTab('compare', { runId: baseId, compareRunId: candId }))
						}}
						onOpenBadCases={onOpenBadCases}
						onOpenAiEval={onOpenAiEval}
						onTriggerSemanticJudge={handleRunSemanticJudge}
						semanticJudging={semanticJudging}
					/>
				</TabsContent>

				<TabsContent value="compare" className="space-y-basalt-layout pt-3">
					<div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
						<Field label="Baseline">
							<Select
								value={baselineRunId}
								onValueChange={(nextBase) => {
									setBaselineRunId(nextBase)
									onSyncUrl(buildNavForTab('compare', { runId: nextBase }))
								}}
							>
								<SelectTrigger className="[&>span]:truncate">
									<SelectValue placeholder="Baseline" />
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
						<Button
							type="button"
							size="icon"
							variant="outline"
							aria-label="Swap baseline and candidate"
							onClick={() => {
								setBaselineRunId(candidateRunId)
								setCandidateRunId(baselineRunId)
								onSyncUrl(
									buildNavForTab('compare', {
										runId: candidateRunId,
										compareRunId: baselineRunId,
									}),
								)
							}}
							className="justify-self-center"
						>
							<ArrowLeftRight className="size-4" />
						</Button>
						<Field label="Candidate">
							<Select
								value={candidateRunId}
								onValueChange={(nextCand) => {
									setCandidateRunId(nextCand)
									onSyncUrl(buildNavForTab('compare', { compareRunId: nextCand }))
								}}
							>
								<SelectTrigger className="[&>span]:truncate">
									<SelectValue placeholder="Candidate" />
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

					{loadingCompare && !compareResult ? (
						<CompareContentSkeleton />
					) : compareResult ? (
						<div className="space-y-basalt-layout">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div className="flex flex-wrap items-center gap-2">
									<InfoBadge
										tone={compareResult.guard.comparable ? 'success' : 'danger'}
										variant="soft"
										dot
										tooltip={describeComparabilityTooltip(
											compareResult.guard.comparable,
											compareResult.guard.hardBlocks,
										)}
									>
										{compareResult.guard.comparable
											? 'Comparability Guard: Pass'
											: (compareResult.guard.hardBlocks[0] ?? 'Not Comparable')}
									</InfoBadge>
									{compareResult.guard.disclosures.map((d) => (
										<InfoTooltip key={d} tooltip={describeDisclosureTooltip(d)}>
											<TagBadge name={d} size="sm" />
										</InfoTooltip>
									))}
									{baselineRunSummary && candidateRunSummary ? (
										<div className="inline-flex items-center gap-1.5 rounded-basalt-md border border-basalt-border/60 bg-basalt-muted/30 px-2 py-0.5">
											<VocabBadge run={baselineRunSummary.run} showBaseline />
											<span className="text-basalt-xs text-basalt-muted-foreground">vs</span>
											<VocabBadge run={candidateRunSummary.run} showBaseline />
											{isVocabAbPair ? (
												<InfoBadge
													tone="info"
													variant="soft"
													tooltip="当前对比为词表 A/B 组（一侧 Baseline 无词表，一侧开启词表偏置），Δ MER 反映词表增益"
												>
													Vocab A/B
												</InfoBadge>
											) : null}
										</div>
									) : null}
								</div>
								<div className="flex items-center gap-1.5">
									<Button
										type="button"
										size="sm"
										variant="ghost"
										onClick={() => {
											setInspectRunId(baselineRunId)
											setTab('detail')
											onDrillDown(buildNavForTab('detail', { runId: baselineRunId }))
										}}
									>
										Baseline Detail
									</Button>
									<Button
										type="button"
										size="sm"
										variant="ghost"
										onClick={() => {
											setInspectRunId(candidateRunId)
											setTab('detail')
											onDrillDown(buildNavForTab('detail', { runId: candidateRunId }))
										}}
									>
										Candidate Detail
									</Button>
								</div>
							</div>

							{compareResult.overall ? (
								<StatGrid columns={4}>
									<StatCard
										label="Δ MER"
										value={`${(compareResult.overall.deltaMer * 100).toFixed(2)}%`}
										trendContent={
											<InfoBadge
												tone={
													compareResult.overall.verdict === 'statistically_better'
														? 'success'
														: compareResult.overall.verdict === 'statistically_worse'
															? 'danger'
															: 'neutral'
												}
												variant="soft"
												dot
												tooltip={describeVerdictTooltip(compareResult.overall.verdict)}
											>
												{formatVerdictLabel(compareResult.overall.verdict)}
											</InfoBadge>
										}
									/>
									<StatCard
										label="95% Bootstrap CI"
										value={`[${(compareResult.overall.ci95Low * 100).toFixed(2)}%, ${(compareResult.overall.ci95High * 100).toFixed(2)}%]`}
										subtitle={`${compareResult.overall.clusterCount} clusters`}
									/>
									<StatCard
										label="p-Value"
										value={compareResult.overall.pValueOneSided.toFixed(4)}
									/>
									<StatCard
										label="Win / Tie / Loss"
										value={`${compareResult.summary.wins} / ${compareResult.summary.ties} / ${compareResult.summary.losses}`}
										trendContent={
											<div className="flex items-center gap-1.5">
												<InfoBadge
													tone="success"
													variant="soft"
													className="tabular-nums"
													tooltip={describeWinTieLossTooltip('win', compareResult.summary.wins)}
												>
													{compareResult.summary.wins}W
												</InfoBadge>
												<InfoBadge
													tone="neutral"
													variant="soft"
													className="tabular-nums"
													tooltip={describeWinTieLossTooltip('tie', compareResult.summary.ties)}
												>
													{compareResult.summary.ties}T
												</InfoBadge>
												<InfoBadge
													tone="danger"
													variant="soft"
													className="tabular-nums"
													tooltip={describeWinTieLossTooltip('loss', compareResult.summary.losses)}
												>
													{compareResult.summary.losses}L
												</InfoBadge>
											</div>
										}
									/>
								</StatGrid>
							) : null}

							<LayerCard>
								<LayerCard.Header divided>
									<div className="flex items-center gap-2">
										<LayerCard.Title>Case Diffs</LayerCard.Title>
										<CountPill count={filteredOutcomes.length} />
									</div>
									<ToggleGroup
										type="single"
										value={verdictFilter}
										onValueChange={(v) => {
											if (v === 'all' || v === 'win' || v === 'loss' || v === 'tie') {
												setVerdictFilter(v)
											}
										}}
									>
										<ToggleGroupItem value="all">All</ToggleGroupItem>
										<ToggleGroupItem value="win">Wins</ToggleGroupItem>
										<ToggleGroupItem value="loss">Losses</ToggleGroupItem>
										<ToggleGroupItem value="tie">Ties</ToggleGroupItem>
									</ToggleGroup>
								</LayerCard.Header>
								<DataTable
									edge="attached"
									data={filteredOutcomes}
									columns={outcomeCols}
									pageSize={filteredOutcomes.length > 10 ? 10 : undefined}
									density="compact"
									getRowId={(r) => r.sampleId}
									aria-label="Case diff outcomes"
								/>
							</LayerCard>

							{radarData.length > 0 || sliceCompareData.length > 0 ? (
								<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-2">
									{radarData.length > 0 ? (
										<LayerCard>
											<LayerCard.Header divided>
												<LayerCard.Title>8-Axis ASR Capability Radar (0–5)</LayerCard.Title>
											</LayerCard.Header>
											<LayerCard.Body>
												<ChartFrame
													ariaLabel="ASR Multi-Dimensional Capability Radar Chart"
													size="h-[360px] w-full"
													legend={
														<ChartLegend
															items={[
																{
																	key: 'baseline',
																	label: baselineRunItem
																		? resolveCanonicalModelName(baselineRunItem.run.providerId)
																		: 'Baseline',
																	color: chart.primary,
																},
																...(candidateRunItem
																	? [
																			{
																				key: 'candidate',
																				label: resolveCanonicalModelName(
																					candidateRunItem.run.providerId,
																				),
																				color: chart.jade,
																			},
																		]
																	: []),
															]}
														/>
													}
												>
													<ResponsiveContainer width="100%" height="100%">
														<RadarChart data={radarData} cx="50%" cy="50%" outerRadius="72%">
															<PolarGrid stroke={chartAxis} strokeOpacity={0.25} />
															<PolarAngleAxis
																dataKey="dimension"
																tick={{ fill: chartAxis, fontSize: 11 }}
															/>
															<PolarRadiusAxis
																angle={30}
																domain={[0, 5]}
																tickCount={6}
																axisLine={false}
																tick={false}
															/>
															<Radar
																name={
																	baselineRunItem
																		? resolveCanonicalModelName(baselineRunItem.run.providerId)
																		: 'Baseline'
																}
																dataKey="baseline"
																stroke={chart.primary}
																fill={chart.primary}
																fillOpacity={0.22}
																{...ANIMATION_PROPS}
															/>
															{candidateRunItem ? (
																<Radar
																	name={resolveCanonicalModelName(candidateRunItem.run.providerId)}
																	dataKey="candidate"
																	stroke={chart.jade}
																	fill={chart.jade}
																	fillOpacity={0.22}
																	{...ANIMATION_PROPS}
																/>
															) : null}
															<Tooltip {...chartTooltipProps({ cursor: 'line' })} />
														</RadarChart>
													</ResponsiveContainer>
												</ChartFrame>
											</LayerCard.Body>
										</LayerCard>
									) : null}

									{sliceCompareData.length > 0 ? (
										<LayerCard>
											<LayerCard.Header divided>
												<LayerCard.Title>Slice Δ MER (%)</LayerCard.Title>
											</LayerCard.Header>
											<LayerCard.Body>
												<ChartFrame
													ariaLabel="Slice Delta MER Chart"
													size="h-[360px] w-full"
													legend={
														<ChartLegend
															shape="bar"
															items={[
																{ key: 'improved', label: 'Improved (<0%)', color: chart.jade },
																{ key: 'regressed', label: 'Regressed (>0%)', color: chart.rose },
															]}
														/>
													}
												>
													<ResponsiveContainer width="100%" height="100%">
														<BarChart
															data={sliceCompareData}
															margin={{ top: 10, right: 12, bottom: 4, left: 0 }}
														>
															<CartesianGrid {...GRID_PROPS} />
															<XAxis dataKey="slice" {...cartesianAxisProps()} />
															<YAxis
																tickFormatter={(v: number) => `${v}%`}
																{...cartesianAxisProps()}
															/>
															<ReferenceLine y={0} stroke={chartAxis} strokeOpacity={0.5} />
															<Tooltip
																{...chartTooltipProps({
																	cursor: 'bar',
																	customTooltip: (tipProps) => (
																		<SliceCompareTooltip {...tipProps} />
																	),
																})}
															/>
															<Bar
																dataKey="deltaPct"
																name="Δ MER %"
																radius={BAR_RADIUS.vertical}
																{...ANIMATION_PROPS}
															>
																{sliceCompareData.map((entry) => (
																	<Cell
																		key={entry.slice}
																		fill={
																			entry.deltaPct < 0
																				? chart.jade
																				: entry.deltaPct > 0
																					? chart.rose
																					: chart.gray
																		}
																	/>
																))}
															</Bar>
														</BarChart>
													</ResponsiveContainer>
												</ChartFrame>
											</LayerCard.Body>
										</LayerCard>
									) : null}
								</div>
							) : null}
						</div>
					) : null}
				</TabsContent>

				<TabsContent value="replay" className="space-y-basalt-layout pt-3">
					<div className="grid grid-cols-1 items-end gap-3 md:grid-cols-2">
						<div className="flex items-end gap-2">
							<div className="min-w-0 flex-1">
								<Field label="Run">
									<Select
										value={inspectRunId}
										onValueChange={(nextRunId) => {
											setInspectRunId(nextRunId)
											onSyncUrl(buildNavForTab('replay', { runId: nextRunId }))
										}}
									>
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
							{inspectRunId ? (
								<Button
									type="button"
									variant="outline"
									className="shrink-0"
									onClick={() => {
										setTab('detail')
										onDrillDown(buildNavForTab('detail', { runId: inspectRunId }))
									}}
								>
									Run Detail
								</Button>
							) : null}
						</div>
						<div className="flex items-end gap-2">
							<div className="min-w-0 flex-1">
								<Field label="Case">
									<Select
										value={inspectSampleId}
										onValueChange={(nextSampleId) => {
											setInspectSampleId(nextSampleId)
											onSyncUrl(buildNavForTab('replay', { sampleId: nextSampleId }))
										}}
									>
										<SelectTrigger className="[&>span]:truncate">
											<SelectValue placeholder="Select case" />
										</SelectTrigger>
										<SelectContent>
											{runSamples.map(({ sample, score }) => {
												const primaryErr = resolvePrimarySampleMer(score)
												return (
													<SelectItem key={sample.sampleId} value={sample.sampleId}>
														{sample.sampleId} · {sample.tags.slice} ·{' '}
														{primaryErr !== null
															? `${(primaryErr * 100).toFixed(1)}%`
															: score.falseEmission
																? 'FALSE_EMISSION'
																: 'NON_SPEECH'}
													</SelectItem>
												)
											})}
										</SelectContent>
									</Select>
								</Field>
							</div>
							<div className="flex shrink-0 items-center gap-1">
								<Button
									type="button"
									size="icon"
									variant="outline"
									aria-label="Previous case"
									disabled={inspectSampleIdx <= 0}
									onClick={() => {
										const prev = runSamples[inspectSampleIdx - 1]
										if (prev) {
											setInspectSampleId(prev.sample.sampleId)
											onSyncUrl(buildNavForTab('replay', { sampleId: prev.sample.sampleId }))
										}
									}}
								>
									<ChevronLeft className="size-4" />
								</Button>
								<Button
									type="button"
									size="icon"
									variant="outline"
									aria-label="Next case"
									disabled={inspectSampleIdx < 0 || inspectSampleIdx >= runSamples.length - 1}
									onClick={() => {
										const next = runSamples[inspectSampleIdx + 1]
										if (next) {
											setInspectSampleId(next.sample.sampleId)
											onSyncUrl(buildNavForTab('replay', { sampleId: next.sample.sampleId }))
										}
									}}
								>
									<ChevronRight className="size-4" />
								</Button>
							</div>
						</div>
					</div>

					{loadingSamples && !activeDetail ? (
						<ReplayCaseSkeleton />
					) : activeDetail && inspectRunMeta ? (
						<div className="space-y-basalt-layout">
							<LayerCard>
								<LayerCard.Header divided>
									<div className="min-w-0">
										<LayerCard.Title className="flex flex-wrap items-center gap-2">
											<RunBadge
												runId={inspectRunMeta.runId}
												providerId={inspectRunMeta.providerId}
											/>
											<Code className="text-basalt-md">{activeDetail.sample.sampleId}</Code>
											<InfoTooltip tooltip={describeSliceTooltip(activeDetail.sample.tags.slice)}>
												<TagBadge name={activeDetail.sample.tags.slice} size="sm" />
											</InfoTooltip>
											<InfoBadge
												tone={
													activeDetail.sample.groundTruth.isNonSpeechFixture ? 'warning' : 'neutral'
												}
												variant="outline"
												tooltip={describeLanguageTooltip(
													activeDetail.sample.groundTruth.language,
													activeDetail.sample.groundTruth.isNonSpeechFixture,
												)}
											>
												{formatLanguageBadgeLabel(
													activeDetail.sample.groundTruth.language,
													activeDetail.sample.groundTruth.isNonSpeechFixture,
												)}
											</InfoBadge>
											<MerBadge
												rate={resolvePrimarySampleMer(activeDetail.score)}
												prefix={
													activeDetail.score.extMetrics?.semErrorRate !== undefined &&
													activeDetail.score.extMetrics?.semErrorRate !== null
														? 'Uni'
														: 'Rule'
												}
											/>
											{activeDetail.score.extMetrics?.semanticJudgeSeverity ? (
												<InfoBadge
													tone={
														activeDetail.score.extMetrics.semanticJudgeSeverity === 'equivalent'
															? 'success'
															: activeDetail.score.extMetrics.semanticJudgeSeverity === 'minor'
																? 'info'
																: activeDetail.score.extMetrics.semanticJudgeSeverity === 'moderate'
																	? 'warning'
																	: 'danger'
													}
													variant="soft"
													tooltip={
														activeDetail.score.extMetrics.semanticReason ||
														`Semantic severity: ${activeDetail.score.extMetrics.semanticJudgeSeverity}`
													}
												>
													Sem: {activeDetail.score.extMetrics.semanticJudgeSeverity}
												</InfoBadge>
											) : null}
											<MerBadge
												rate={activeDetail.score.fmtErrorRate}
												prefix="Fmt"
												variant="outline"
											/>
										</LayerCard.Title>
									</div>
									<div className="flex shrink-0 items-center gap-2">
										<Button
											type="button"
											size="sm"
											onClick={() =>
												playFullAudioUrl(
													`/api/datasets/${encodeURIComponent(inspectRunMeta.datasetId)}/audio/${encodeURIComponent(activeDetail.sample.sampleId)}`,
												).catch((e) => toast.danger(e instanceof Error ? e.message : String(e)))
											}
										>
											<Play className="mr-1.5 size-3.5" />
											Play
										</Button>
										<Button type="button" size="sm" variant="outline" onClick={stopAudioPlayback}>
											<Square className="mr-1.5 size-3.5" />
											Stop
										</Button>
									</div>
								</LayerCard.Header>
								<LayerCard.Body className="space-y-4">
									<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
										<div className="space-y-1.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5">
											<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
												Reference ({metricTrack === 'formatted' ? 'Fmt' : 'Norm'})
											</div>
											<p className="text-basalt-base leading-basalt-relaxed">
												{activeDetail.sample.groundTruth.isNonSpeechFixture
													? '(Non-Speech Fixture)'
													: metricTrack === 'formatted'
														? activeDetail.sample.groundTruth.refFormatted
														: activeDetail.sample.groundTruth.refSpoken}
											</p>
										</div>
										<div className="space-y-1.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5">
											<div className="flex flex-wrap items-center gap-1.5 text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
												<span>Output ·</span>
												<ModelChip providerId={inspectRunMeta.providerId} size="sm" />
											</div>
											<p className="text-basalt-base leading-basalt-relaxed">
												{metricTrack === 'formatted'
													? activeDetail.score.hypRaw || '(empty)'
													: activeDetail.score.hypNormalized || '(empty)'}
											</p>
										</div>
									</div>

									<div className="space-y-2 border-t border-basalt-border/60 pt-3">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="text-basalt-sm font-medium text-basalt-muted-foreground">
												Alignment Diff
											</span>
											<span className="text-basalt-sm text-basalt-muted-foreground">
												Click token to play ±1.5s clip
											</span>
										</div>
										{loadingSampleDetail && !fullSampleDetail ? (
											<AlignmentDiffSkeleton />
										) : (
											<AlignmentTokenList
												steps={
													metricTrack === 'formatted'
														? activeDetail.score.fmtAlignment
														: activeDetail.score.normAlignment
												}
												sample={activeDetail.sample}
												onPlayWindow={handlePlayTokenWindow}
												activeRangeLabel={activeSliceLabel}
											/>
										)}
									</div>
								</LayerCard.Body>
							</LayerCard>

							{streamTimeline ? (
								<LayerCard>
									<LayerCard.Header divided>
										<LayerCard.Title>Stream Timeline</LayerCard.Title>
										<div className="flex shrink-0 items-center gap-2">
											<ToggleGroup
												type="single"
												value={playbackRate}
												onValueChange={(v) => {
													if (v === '1' || v === '2') setPlaybackRate(v)
												}}
											>
												<ToggleGroupItem value="1">1x</ToggleGroupItem>
												<ToggleGroupItem value="2">2x</ToggleGroupItem>
											</ToggleGroup>
											<Button
												type="button"
												variant="secondary"
												onClick={() => {
													if (!scrubberPlaying && cursorMs >= streamTimeline.maxOffsetMs) {
														setCursorMs(0)
													}
													setScrubberPlaying((v) => !v)
												}}
											>
												{scrubberPlaying ? (
													<>
														<Pause className="mr-1.5 size-3.5" />
														Pause
													</>
												) : (
													<>
														<Play className="mr-1.5 size-3.5" />
														Play Timeline
													</>
												)}
											</Button>
										</div>
									</LayerCard.Header>
									<LayerCard.Body className="space-y-4">
										<Slider
											min={0}
											max={streamTimeline.maxOffsetMs}
											step={50}
											value={[cursorMs]}
											onValueChange={(vals) => {
												setScrubberPlaying(false)
												setCursorMs(vals[0] ?? 0)
											}}
										/>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<MetricPill
												label="t"
												value={`${Math.round(streamTimeline.cursorMs)} / ${Math.round(streamTimeline.maxOffsetMs)} ms`}
												tone="info"
											/>
											<div className="flex flex-wrap items-center gap-1.5">
												<MetricPill
													label="Sent"
													value={`${Math.round(streamTimeline.sentAudioEndMs)}ms`}
												/>
												<MetricPill label="Rev" value={streamTimeline.partialRevisions} />
												<MetricPill label="Erased" value={streamTimeline.erasedCharsCount} />
											</div>
										</div>

										{streamTimeline.activeWords.length > 0 ? (
											<div className="space-y-2">
												<div className="text-basalt-sm font-medium text-basalt-muted-foreground">
													Word Timeline
												</div>
												<div className="flex flex-wrap gap-1.5">
													{streamTimeline.activeWords.map((w, idx) => (
														<InfoBadge
															key={`${w.unit}-${idx}`}
															tone={w.current ? 'info' : w.spoken ? 'success' : 'neutral'}
															variant={w.current ? 'solid' : 'soft'}
															tooltip={describeStreamWordStateTooltip(
																w.current ? 'current' : w.spoken ? 'spoken' : 'upcoming',
																w.unit,
																w.startMs,
																w.endMs,
															)}
														>
															{w.unit}
														</InfoBadge>
													))}
												</div>
											</div>
										) : null}

										<div className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5">
											<div className="flex items-center justify-between gap-2">
												<span className="text-basalt-sm font-medium text-basalt-muted-foreground">
													Hypothesis @ {Math.round(streamTimeline.cursorMs)}ms
												</span>
												{streamTimeline.lastEventType ? (
													<InfoBadge
														tone={
															streamTimeline.lastEventType === 'partial' ? 'warning' : 'success'
														}
														variant="soft"
														dot
														tooltip={describeStreamEventTypeTooltip(streamTimeline.lastEventType)}
													>
														{formatStreamEventLabel(streamTimeline.lastEventType)}
													</InfoBadge>
												) : null}
											</div>
											<p className="text-basalt-base font-medium leading-basalt-relaxed">
												{streamTimeline.currentText || '(Waiting for first token...)'}
											</p>
										</div>
									</LayerCard.Body>
								</LayerCard>
							) : null}
						</div>
					) : (
						<LayerCard>
							<LayerCard.Empty title="Select a run and case" />
						</LayerCard>
					)}
				</TabsContent>
			</Tabs>
		</div>
	)
}
