import { Button } from '@nocoo/basalt/components/button'
import {
	ANIMATION_PROPS,
	BAR_RADIUS,
	cartesianAxisProps,
	chart,
	chartAxis,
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
	DEFAULT_UMER_WEIGHT_CONFIG,
	resolvePrimarySampleMer,
	type RunSummaryItem,
	type SampleDiffOutcome,
	type UmerWeightConfig,
} from '@speedo/shared'
import { useEffect, useMemo, useRef, useState } from 'react'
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

import { AlignmentTokenList, HighlightedTranscript } from '../components/DiffTokens.tsx'
import { MerDerivationCard } from '../components/MerDerivationCard.tsx'
import {
	CountPill,
	InfoBadge,
	InfoTooltip,
	MerBadge,
	MetricPill,
	ModelParamsBadge,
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
import { UmerWeightPopover } from '../components/UmerWeightPopover.tsx'
import {
	type WorkspacePageBackAction,
	WorkspacePageHeader,
} from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import {
	isFullAudioActive,
	pauseFullAudio,
	playFullAudioUrl,
	playWavSliceRange,
	resumeFullAudio,
	seekFullAudio,
	stopAudioPlayback,
} from '../services/audio-clip-player.ts'
import {
	useAudioArbitrationTrigger,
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
	buildAsrRadarData,
	filterSampleOutcomes,
	type MetricTrack,
	pickDefaultComparablePair,
} from '../viewmodels/leaderboard-compare.state.ts'
import { buildSampleMerDerivation } from '../viewmodels/mer-derivation.state.ts'
import { resolveCanonicalModelName } from '../viewmodels/model-identity.state.ts'
import type { NavigationState, ReplayTab } from '../viewmodels/navigation.state.ts'
import {
	buildInteractiveDiffTokens,
	computeStreamTimelineState,
	formatPlaybackTime,
	mapAlignmentStepsToText,
	resolvePlaybackHighlight,
} from '../viewmodels/replay-inspector.state.ts'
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
	const { t } = useI18n()
	if (!active) return null
	const datum = extractTooltipDatum<SliceCompareDatum>(payload)
	if (!datum) return null

	const deltaSign = datum.deltaPct > 0 ? '+' : ''
	const deltaColor = datum.deltaPct < 0 ? chart.jade : datum.deltaPct > 0 ? chart.rose : chartAxis

	return (
		<ChartTooltip style={{ maxWidth: '18rem', minWidth: '14rem' }}>
			<div className="mb-2 text-basalt-sm font-semibold text-basalt-popover-foreground">
				{datum.slice}
			</div>
			<div className="space-y-1">
				<ChartTooltipRow
					label={t('replay.compare.deltaMer')}
					value={`${deltaSign}${datum.deltaPct.toFixed(2)}`}
					unit="%"
					color={deltaColor}
				/>
				<ChartTooltipRow
					label={t('leaderboard.vocab.baseline')}
					value={datum.baselineMerPct}
					unit="%"
					color={chart.primary}
				/>
				<ChartTooltipRow
					label={t('replay.compare.candidate')}
					value={datum.candidateMerPct}
					unit="%"
					color={chart.purple}
				/>
			</div>
			<ChartTooltipDivider />
			<div className="mt-2 space-y-1">
				<ChartTooltipRow
					label={t('replay.compare.tooltipCi')}
					value={`[${datum.ciLowPct.toFixed(2)}%, ${datum.ciHighPct.toFixed(2)}%]`}
					hideIndicator
				/>
				<ChartTooltipRow
					label={t('leaderboard.tooltip.cases')}
					value={datum.sampleCount}
					hideIndicator
				/>
			</div>
		</ChartTooltip>
	)
}

export function ReplayCompareView({
	runs,
	umerConfig = DEFAULT_UMER_WEIGHT_CONFIG,
	umerPresets = [],
	onUmerConfigChange,
	onUmerPresetsChanged,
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
	umerConfig?: UmerWeightConfig
	umerPresets?: readonly UmerWeightConfig[]
	onUmerConfigChange?: (next: UmerWeightConfig) => void
	onUmerPresetsChanged?: (next: UmerWeightConfig[]) => void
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
	const { t, locale } = useI18n()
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
	const [hoveredTokenIndex, setHoveredTokenIndex] = useState<number | null>(null)
	const [errorsOnly, setErrorsOnly] = useState(false)
	const [playbackMs, setPlaybackMs] = useState<number | null>(null)
	const [playbackMode, setPlaybackMode] = useState<'idle' | 'full' | 'clip'>('idle')
	const [audioPaused, setAudioPaused] = useState(false)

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
	const {
		summary: detailedRunSummary,
		loading: loadingRunDetail,
		reload: reloadRunDetail,
	} = useRunDetail(tab === 'detail' ? inspectRunId : null)
	const { runSemanticJudge, semanticJudging } = useSemanticJudgeTrigger()
	const { runAudioArbitration, audioArbitrating } = useAudioArbitrationTrigger()

	const handleRunSemanticJudge = async (runId: string) => {
		try {
			const res = await runSemanticJudge(runId)
			const r = res.result
			toast.success(
				r
					? t('replay.toast.semanticJudgeDetailed', {
							mer: r.semMer !== null ? `${(r.semMer * 100).toFixed(2)}%` : 'N/A',
							cacheHits: r.cacheHits,
							newlyJudged: r.newlyJudged,
						})
					: t('replay.toast.semanticJudgeDone'),
			)
			reloadRunSamples()
			reloadRunDetail()
			reloadSampleDetail()
			onRefreshOverview?.()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const handleRunAudioArbitration = async (
		runId: string,
		options?: { sampleId?: string; force?: boolean },
	) => {
		try {
			const res = await runAudioArbitration(runId, {
				...(options?.sampleId ? { sampleIds: [options.sampleId] } : { scope: 'disputed' }),
				...(options?.force ? { force: true } : {}),
			})
			const r = res.result
			toast.success(
				r
					? t('replay.toast.audioArbDetailed', {
							candidates: r.candidateCount,
							waived: r.overriddenCount,
							dirtyGt: r.confirmedDirtyGtCount,
							newlyArbitrated: r.newlyArbitrated,
							cacheHits: r.cacheHits,
						})
					: t('replay.toast.audioArbDone'),
			)
			reloadRunSamples()
			reloadRunDetail()
			reloadSampleDetail()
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

	// Reset playback and hover highlights whenever target run, case, or tab changes.
	const targetKey = `${inspectRunId}::${inspectSampleId}::${tab}`
	const prevTargetKeyRef = useRef(targetKey)
	useEffect(() => {
		if (prevTargetKeyRef.current === targetKey) return
		prevTargetKeyRef.current = targetKey
		stopAudioPlayback()
		setHoveredTokenIndex(null)
		setPlaybackMs(null)
		setPlaybackMode('idle')
		setAudioPaused(false)
		setActiveSliceLabel(null)
	}, [targetKey])

	const activeSummaryDetail = useMemo(
		() => runSamples.find((s) => s.sample.sampleId === inspectSampleId) ?? runSamples[0] ?? null,
		[runSamples, inspectSampleId],
	)
	const activeSampleIdForFetch =
		tab === 'replay' ? (activeSummaryDetail?.sample.sampleId ?? null) : null
	const {
		detail: fullSampleDetail,
		loading: loadingSampleDetail,
		reload: reloadSampleDetail,
	} = useRunSampleDetail(tab === 'replay' ? inspectRunId : null, activeSampleIdForFetch)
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
			activeDetail.score.wordTimings,
		)
	}, [tracePayload, activeDetail, cursorMs])

	useEffect(() => {
		if (playbackMode !== 'full' || audioPaused || playbackMs === null) return
		if (!tracePayload || tracePayload.kind !== 'streaming') return
		setScrubberPlaying(false)
		setCursorMs(Math.round(playbackMs))
	}, [playbackMode, audioPaused, playbackMs, tracePayload])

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
		() => (baselineRunItem ? buildAsrRadarData(baselineRunItem, candidateRunItem, locale) : []),
		[baselineRunItem, candidateRunItem, locale],
	)

	const outcomeCols: DataTableColumn<SampleDiffOutcome>[] = [
		{
			id: 'sampleId',
			header: t('replay.compare.col.caseId'),
			accessor: (o) => <Code className="text-basalt-sm">{o.sampleId}</Code>,
		},
		{
			id: 'slice',
			header: t('replay.compare.col.slice'),
			accessor: (o) => (
				<InfoTooltip tooltip={describeSliceTooltip(o.slice, locale)}>
					<TagBadge name={o.slice} size="sm" />
				</InfoTooltip>
			),
		},
		{
			id: 'base',
			header: t('replay.compare.baseline'),
			textAlign: 'end',
			accessor: (o) => (
				<div className="flex justify-end">
					<MerBadge rate={o.baselineErr} variant="outline" />
				</div>
			),
		},
		{
			id: 'cand',
			header: t('replay.compare.candidate'),
			textAlign: 'end',
			accessor: (o) => (
				<div className="flex justify-end">
					<MerBadge rate={o.candidateErr} />
				</div>
			),
		},
		{
			id: 'verdict',
			header: t('replay.compare.col.verdict'),
			accessor: (o) => (
				<InfoBadge
					tone={o.verdict === 'win' ? 'success' : o.verdict === 'loss' ? 'danger' : 'neutral'}
					variant="soft"
					dot
					className="tabular-nums"
					tooltip={describeVerdictTooltip(o.verdict, locale)}
				>
					{formatVerdictLabel(o.verdict, locale)} ({(o.deltaErr * 100).toFixed(1)}%)
				</InfoBadge>
			),
		},
		{
			id: 'open',
			header: t('replay.tab.replay'),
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
					{t('replay.tab.replay')}
				</Button>
			),
		},
	]

	const handlePlayTokenWindow = async (clipStartMs: number, clipEndMs: number, label: string) => {
		if (!activeDetail) return
		const runMeta = runs.find((r) => r.run.runId === inspectRunId)?.run
		if (!runMeta) return
		try {
			const url = `/api/stt/datasets/${encodeURIComponent(runMeta.datasetId)}/audio/${encodeURIComponent(activeDetail.sample.sampleId)}`
			setPlaybackMode('clip')
			setAudioPaused(false)
			setPlaybackMs(clipStartMs)
			setActiveSliceLabel(label)
			await playWavSliceRange({
				url,
				clipStartMs,
				clipEndMs,
				sampleRate: activeDetail.sample.audio.sampleRate,
				totalDurationMs: activeDetail.sample.audio.durationMs,
				onProgress: (currentMs) => setPlaybackMs(currentMs),
				onEnded: () => {
					setActiveSliceLabel(null)
					setPlaybackMode('idle')
					setPlaybackMs(null)
				},
			})
		} catch (err) {
			setActiveSliceLabel(null)
			setPlaybackMode('idle')
			setPlaybackMs(null)
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const handleToggleFullPlay = async () => {
		if (!activeDetail || !inspectRunMeta) return
		if (playbackMode === 'full' && !audioPaused) {
			pauseFullAudio()
			setAudioPaused(true)
			return
		}
		if (playbackMode === 'full' && audioPaused && isFullAudioActive()) {
			try {
				await resumeFullAudio()
				setAudioPaused(false)
				return
			} catch (err) {
				toast.danger(err instanceof Error ? err.message : String(err))
				return
			}
		}
		try {
			const durationMs = activeDetail.sample.audio.durationMs
			const startAtMs =
				playbackMs !== null && playbackMs < Math.max(0, durationMs - 80) ? playbackMs : 0
			const url = `/api/stt/datasets/${encodeURIComponent(inspectRunMeta.datasetId)}/audio/${encodeURIComponent(activeDetail.sample.sampleId)}`
			setActiveSliceLabel(null)
			setPlaybackMode('full')
			setAudioPaused(false)
			setPlaybackMs(startAtMs)
			await playFullAudioUrl(
				url,
				() => {
					setPlaybackMode('idle')
					setAudioPaused(false)
					setPlaybackMs(null)
				},
				{
					startAtMs,
					onProgress: (ms) => setPlaybackMs(ms),
				},
			)
		} catch (err) {
			setPlaybackMode('idle')
			setAudioPaused(false)
			setPlaybackMs(null)
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const handleStopPlayback = () => {
		stopAudioPlayback()
		setPlaybackMode('idle')
		setAudioPaused(false)
		setPlaybackMs(null)
		setActiveSliceLabel(null)
	}

	const handleSeekAudio = (vals: number[]) => {
		if (!activeDetail) return
		const durationMs = Math.max(100, activeDetail.sample.audio.durationMs)
		const targetMs = Math.max(0, Math.min(durationMs, vals[0] ?? 0))
		setPlaybackMs(targetMs)
		if (playbackMode === 'full' && isFullAudioActive()) {
			seekFullAudio(targetMs)
		}
	}

	const baseInspectSummary = runs.find((r) => r.run.runId === inspectRunId) ?? null
	const inspectRunSummary =
		detailedRunSummary && detailedRunSummary.run.runId === inspectRunId
			? detailedRunSummary
			: baseInspectSummary
	const inspectRunMeta = inspectRunSummary?.run
	const inspectSampleIdx = runSamples.findIndex((s) => s.sample.sampleId === inspectSampleId)

	const activeSteps = useMemo(() => {
		if (!activeDetail) return []
		return metricTrack === 'formatted'
			? activeDetail.score.fmtAlignment
			: activeDetail.score.normAlignment
	}, [activeDetail, metricTrack])

	const diffTokens = useMemo(() => {
		if (!activeDetail) return []
		return buildInteractiveDiffTokens(
			activeSteps,
			activeDetail.sample,
			1500,
			activeDetail.score.wordTimings,
		)
	}, [activeSteps, activeDetail])

	const refDisplayText = useMemo(() => {
		if (!activeDetail || activeDetail.sample.groundTruth.isNonSpeechFixture) return ''
		return metricTrack === 'formatted'
			? activeDetail.sample.groundTruth.refFormatted
			: activeDetail.sample.groundTruth.refSpoken
	}, [activeDetail, metricTrack])

	const hypDisplayText = useMemo(() => {
		if (!activeDetail) return ''
		return metricTrack === 'formatted'
			? (activeDetail.score.hypRaw ?? '')
			: (activeDetail.score.hypNormalized ?? '')
	}, [activeDetail, metricTrack])

	const refTextMapping = useMemo(
		() => mapAlignmentStepsToText(refDisplayText, activeSteps, 'ref', metricTrack === 'formatted'),
		[refDisplayText, activeSteps, metricTrack],
	)

	const hypTextMapping = useMemo(
		() => mapAlignmentStepsToText(hypDisplayText, activeSteps, 'hyp', metricTrack === 'formatted'),
		[hypDisplayText, activeSteps, metricTrack],
	)

	const playbackHighlight = useMemo(
		() => resolvePlaybackHighlight(diffTokens, playbackMs),
		[diffTokens, playbackMs],
	)

	const approxNeighborSet = useMemo(
		() => new Set(playbackHighlight.approxNeighborIndices),
		[playbackHighlight.approxNeighborIndices],
	)

	const effectiveHighlightIndex = hoveredTokenIndex ?? playbackHighlight.activeIndex
	const highlightMode: 'hover' | 'play' | null =
		hoveredTokenIndex !== null ? 'hover' : playbackHighlight.activeIndex !== null ? 'play' : null

	const merDerivation = useMemo(() => {
		if (!activeDetail || !inspectRunMeta) return null
		return buildSampleMerDerivation(activeDetail, inspectRunMeta, metricTrack, umerConfig)
	}, [activeDetail, inspectRunMeta, metricTrack, umerConfig])

	const errorStepIndices = useMemo(
		() => diffTokens.filter((tok) => tok.op !== 'eq').map((tok) => tok.index),
		[diffTokens],
	)

	const handleJumpError = (direction: -1 | 1) => {
		if (errorStepIndices.length === 0) return
		const anchor = hoveredTokenIndex ?? playbackHighlight.activeIndex ?? -1
		let targetIdx: number | undefined
		if (direction > 0) {
			targetIdx = errorStepIndices.find((idx) => idx > anchor) ?? errorStepIndices[0]
		} else {
			for (let i = errorStepIndices.length - 1; i >= 0; i--) {
				const candidate = errorStepIndices[i]
				if (candidate !== undefined && candidate < anchor) {
					targetIdx = candidate
					break
				}
			}
			if (targetIdx === undefined) {
				targetIdx = errorStepIndices[errorStepIndices.length - 1]
			}
		}
		if (targetIdx === undefined) return
		const tok = diffTokens[targetIdx]
		if (!tok) return
		const btn = document.querySelector<HTMLButtonElement>(`[data-token-index="${tok.index}"]`)
		btn?.focus()
		setHoveredTokenIndex(tok.index)
		void handlePlayTokenWindow(
			Math.round(tok.clipStartMs),
			Math.round(tok.clipEndMs),
			`${(tok.clipStartMs / 1000).toFixed(2)}s–${(tok.clipEndMs / 1000).toFixed(2)}s`,
		)
	}

	const inspectedToken =
		hoveredTokenIndex !== null
			? (diffTokens[hoveredTokenIndex] ?? null)
			: playbackHighlight.activeIndex !== null
				? (diffTokens[playbackHighlight.activeIndex] ?? null)
				: null

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				back={back}
				title={t('replay.title')}
				description={t('replay.description')}
				actions={
					<div className="flex flex-wrap items-center gap-2">
						{onOpenLeaderboard ? (
							<Button type="button" variant="outline" onClick={onOpenLeaderboard}>
								<Trophy className="mr-1 size-3.5" />
								{t('replay.action.leaderboard')}
							</Button>
						) : null}
						{onUmerConfigChange ? (
							<UmerWeightPopover
								value={umerConfig}
								presets={umerPresets}
								onChange={onUmerConfigChange}
								onPresetsChanged={onUmerPresetsChanged}
							/>
						) : null}
						<ToggleGroup
							type="single"
							value={metricTrack}
							onValueChange={(v) => {
								if (v === 'normalized' || v === 'formatted') setMetricTrack(v)
							}}
						>
							<ToggleGroupItem value="normalized">
								{t('leaderboard.metric.unifiedMer')}
							</ToggleGroupItem>
							<ToggleGroupItem value="formatted">{t('leaderboard.metric.fmtMer')}</ToggleGroupItem>
						</ToggleGroup>
						{inspectRunId ? (
							<Button
								type="button"
								variant="secondary"
								onClick={() => onOpenAiEval('run', inspectRunId)}
							>
								<Sparkles className="mr-1 size-3.5" />
								{t('replay.action.aiJudge')}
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
					<TabsTrigger value="compare">{t('replay.tab.compare')}</TabsTrigger>
					<TabsTrigger value="detail">{t('replay.tab.runDetail')}</TabsTrigger>
					<TabsTrigger value="replay">{t('replay.tab.replay')}</TabsTrigger>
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
						onTriggerAudioArbitration={(rid) => handleRunAudioArbitration(rid)}
						audioArbitrating={audioArbitrating}
					/>
				</TabsContent>

				<TabsContent value="compare" className="space-y-basalt-layout pt-3">
					<div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
						<Field label={t('replay.compare.baseline')}>
							<Select
								value={baselineRunId}
								onValueChange={(nextBase) => {
									setBaselineRunId(nextBase)
									onSyncUrl(buildNavForTab('compare', { runId: nextBase }))
								}}
							>
								<SelectTrigger className="[&>span]:truncate">
									<SelectValue placeholder={t('replay.compare.baseline')} />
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
							variant="ghost"
							aria-label={t('replay.compare.swapAriaLabel')}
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
						<Field label={t('replay.compare.candidate')}>
							<Select
								value={candidateRunId}
								onValueChange={(nextCand) => {
									setCandidateRunId(nextCand)
									onSyncUrl(buildNavForTab('compare', { compareRunId: nextCand }))
								}}
							>
								<SelectTrigger className="[&>span]:truncate">
									<SelectValue placeholder={t('replay.compare.candidate')} />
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
											locale,
										)}
									>
										{compareResult.guard.comparable
											? t('replay.compare.guardPass')
											: (compareResult.guard.hardBlocks[0] ?? t('replay.compare.notComparable'))}
									</InfoBadge>
									{compareResult.guard.disclosures.map((d) => (
										<InfoTooltip key={d} tooltip={describeDisclosureTooltip(d, locale)}>
											<TagBadge name={d} size="sm" />
										</InfoTooltip>
									))}
									{baselineRunSummary && candidateRunSummary ? (
										<div className="inline-flex flex-wrap items-center gap-2 rounded-basalt-md border border-basalt-border/60 bg-basalt-muted/30 px-2 py-1">
											<ModelParamsBadge run={baselineRunSummary.run} />
											<VocabBadge
												run={baselineRunSummary.run}
												vocab={baselineRunSummary.vocab}
												showBaseline
											/>
											<span className="text-basalt-xs text-basalt-muted-foreground">
												{t('replay.compare.vs')}
											</span>
											<ModelParamsBadge run={candidateRunSummary.run} />
											<VocabBadge
												run={candidateRunSummary.run}
												vocab={candidateRunSummary.vocab}
												showBaseline
											/>
											{isVocabAbPair ? (
												<InfoBadge
													tone="info"
													variant="soft"
													tooltip={t('replay.compare.vocabAbTooltip')}
												>
													{t('replay.compare.vocabAbBadge')}
												</InfoBadge>
											) : null}
										</div>
									) : null}
								</div>
								<div className="flex items-center gap-2">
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
										{t('replay.compare.baselineDetail')}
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
										{t('replay.compare.candidateDetail')}
									</Button>
								</div>
							</div>

							{compareResult.overall ? (
								<StatGrid columns={4}>
									<StatCard
										label={t('replay.compare.deltaMer')}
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
												tooltip={describeVerdictTooltip(compareResult.overall.verdict, locale)}
											>
												{formatVerdictLabel(compareResult.overall.verdict, locale)}
											</InfoBadge>
										}
									/>
									<StatCard
										label={t('replay.compare.bootstrapCi')}
										value={`[${(compareResult.overall.ci95Low * 100).toFixed(2)}%, ${(compareResult.overall.ci95High * 100).toFixed(2)}%]`}
										subtitle={t('replay.compare.clustersCount', {
											count: compareResult.overall.clusterCount,
										})}
									/>
									<StatCard
										label={t('replay.compare.pValue')}
										value={compareResult.overall.pValueOneSided.toFixed(4)}
									/>
									<StatCard
										label={t('replay.compare.winTieLoss')}
										value={`${compareResult.summary.wins} / ${compareResult.summary.ties} / ${compareResult.summary.losses}`}
										trendContent={
											<div className="flex items-center gap-2">
												<InfoBadge
													tone="success"
													variant="soft"
													className="tabular-nums"
													tooltip={describeWinTieLossTooltip(
														'win',
														compareResult.summary.wins,
														locale,
													)}
												>
													{t('replay.compare.wtlW', { count: compareResult.summary.wins })}
												</InfoBadge>
												<InfoBadge
													tone="neutral"
													variant="soft"
													className="tabular-nums"
													tooltip={describeWinTieLossTooltip(
														'tie',
														compareResult.summary.ties,
														locale,
													)}
												>
													{t('replay.compare.wtlT', { count: compareResult.summary.ties })}
												</InfoBadge>
												<InfoBadge
													tone="danger"
													variant="soft"
													className="tabular-nums"
													tooltip={describeWinTieLossTooltip(
														'loss',
														compareResult.summary.losses,
														locale,
													)}
												>
													{t('replay.compare.wtlL', { count: compareResult.summary.losses })}
												</InfoBadge>
											</div>
										}
									/>
								</StatGrid>
							) : null}

							<LayerCard>
								<LayerCard.Header divided>
									<div className="flex items-center gap-2">
										<LayerCard.Title>{t('replay.compare.caseDiffs')}</LayerCard.Title>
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
										<ToggleGroupItem value="all">{t('replay.compare.filterAll')}</ToggleGroupItem>
										<ToggleGroupItem value="win">{t('replay.compare.filterWins')}</ToggleGroupItem>
										<ToggleGroupItem value="loss">
											{t('replay.compare.filterLosses')}
										</ToggleGroupItem>
										<ToggleGroupItem value="tie">{t('replay.compare.filterTies')}</ToggleGroupItem>
									</ToggleGroup>
								</LayerCard.Header>
								<DataTable
									edge="attached"
									data={filteredOutcomes}
									columns={outcomeCols}
									pageSize={filteredOutcomes.length > 10 ? 10 : undefined}
									density="compact"
									getRowId={(r) => r.sampleId}
									aria-label={t('replay.compare.caseDiffsAriaLabel')}
								/>
							</LayerCard>

							{radarData.length > 0 || sliceCompareData.length > 0 ? (
								<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-2">
									{radarData.length > 0 ? (
										<LayerCard>
											<LayerCard.Header divided>
												<LayerCard.Title>{t('replay.compare.radarTitle')}</LayerCard.Title>
											</LayerCard.Header>
											<LayerCard.Body>
												<ChartFrame
													ariaLabel={t('replay.compare.radarAriaLabel')}
													size="h-90 w-full"
													legend={
														<ChartLegend
															items={[
																{
																	key: 'baseline',
																	label: baselineRunItem
																		? resolveCanonicalModelName(baselineRunItem.run.providerId)
																		: t('replay.compare.baseline'),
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
																		: t('replay.compare.baseline')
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
												<LayerCard.Title>{t('replay.compare.sliceDeltaTitle')}</LayerCard.Title>
											</LayerCard.Header>
											<LayerCard.Body>
												<ChartFrame
													ariaLabel={t('replay.compare.sliceDeltaAriaLabel')}
													size="h-90 w-full"
													legend={
														<ChartLegend
															shape="bar"
															items={[
																{
																	key: 'improved',
																	label: t('replay.compare.improvedLegend'),
																	color: chart.jade,
																},
																{
																	key: 'regressed',
																	label: t('replay.compare.regressedLegend'),
																	color: chart.rose,
																},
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
																name={t('replay.compare.deltaMerPct')}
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
								<Field label={t('replay.inspector.runLabel')}>
									<Select
										value={inspectRunId}
										onValueChange={(nextRunId) => {
											setInspectRunId(nextRunId)
											onSyncUrl(buildNavForTab('replay', { runId: nextRunId }))
										}}
									>
										<SelectTrigger>
											<SelectValue placeholder={t('replay.inspector.selectRun')} />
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
									{t('replay.tab.runDetail')}
								</Button>
							) : null}
						</div>
						<div className="flex items-end gap-2">
							<div className="min-w-0 flex-1">
								<Field label={t('replay.inspector.caseLabel')}>
									<Select
										value={inspectSampleId}
										onValueChange={(nextSampleId) => {
											setInspectSampleId(nextSampleId)
											onSyncUrl(buildNavForTab('replay', { sampleId: nextSampleId }))
										}}
									>
										<SelectTrigger className="[&>span]:truncate">
											<SelectValue placeholder={t('replay.inspector.selectCase')} />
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
																? t('replay.inspector.falseEmission')
																: t('replay.inspector.nonSpeech')}
													</SelectItem>
												)
											})}
										</SelectContent>
									</Select>
								</Field>
							</div>
							<div className="flex shrink-0 items-center gap-2">
								{runSamples.length > 0 && inspectSampleIdx >= 0 ? (
									<span className="px-2 font-mono text-basalt-xs text-basalt-muted-foreground tabular-nums">
										{inspectSampleIdx + 1} / {runSamples.length}
									</span>
								) : null}
								<Button
									type="button"
									size="icon"
									variant="ghost"
									aria-label={t('replay.inspector.prevCaseAriaLabel')}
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
									variant="ghost"
									aria-label={t('replay.inspector.nextCaseAriaLabel')}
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
											<InfoTooltip
												tooltip={describeSliceTooltip(activeDetail.sample.tags.slice, locale)}
											>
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
													locale,
												)}
											>
												{formatLanguageBadgeLabel(
													activeDetail.sample.groundTruth.language,
													activeDetail.sample.groundTruth.isNonSpeechFixture,
													locale,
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
														t('replay.inspector.semTooltipFallback', {
															severity: activeDetail.score.extMetrics.semanticJudgeSeverity,
														})
													}
												>
													{t('replay.inspector.semBadge', {
														severity: activeDetail.score.extMetrics.semanticJudgeSeverity,
													})}
												</InfoBadge>
											) : null}
											{activeDetail.score.extMetrics?.audioArbOutcome ? (
												<InfoBadge
													tone={
														activeDetail.score.extMetrics.audioArbOverrodeSemantic
															? 'success'
															: 'warning'
													}
													variant="soft"
													tooltip={t('replay.inspector.audioArbTooltip', {
														faith: (
															activeDetail.score.extMetrics.audioArbFaithfulness ?? 0
														).toFixed(2),
														dirtyGt: (
															(activeDetail.score.extMetrics.audioArbDirtyGtProb ?? 0) * 100
														).toFixed(0),
													})}
												>
													{activeDetail.score.extMetrics.audioArbOverrodeSemantic
														? t('replay.inspector.audioArbWaivedBadge')
														: t('replay.inspector.audioArbBadge')}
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
										<Button type="button" size="sm" onClick={handleToggleFullPlay}>
											{playbackMode === 'full' && !audioPaused ? (
												<>
													<Pause className="mr-1 size-3.5" />
													{t('replay.player.pause')}
												</>
											) : playbackMode === 'full' && audioPaused ? (
												<>
													<Play className="mr-1 size-3.5" />
													{t('replay.player.resume')}
												</>
											) : (
												<>
													<Play className="mr-1 size-3.5" />
													{t('replay.inspector.play')}
												</>
											)}
										</Button>
										<Button type="button" size="sm" variant="outline" onClick={handleStopPlayback}>
											<Square className="mr-1 size-3.5" />
											{t('replay.inspector.stop')}
										</Button>
									</div>
								</LayerCard.Header>
								<LayerCard.Body className="space-y-4">
									<div
										className="flex flex-wrap items-center gap-3 rounded-basalt-md border border-basalt-border/60 bg-basalt-secondary/25 px-3 py-2"
										data-testid="audio-transport-strip"
									>
										<div className="min-w-40 flex-1">
											<Slider
												min={0}
												max={Math.max(100, activeDetail.sample.audio.durationMs)}
												step={50}
												value={[Math.round(playbackMs ?? 0)]}
												onValueChange={handleSeekAudio}
												aria-label={t('replay.player.scrubAriaLabel')}
											/>
										</div>
										<span className="font-mono text-basalt-xs text-basalt-muted-foreground tabular-nums">
											{formatPlaybackTime(playbackMs ?? 0)} /{' '}
											{formatPlaybackTime(activeDetail.sample.audio.durationMs)}
										</span>
										{playbackMs !== null ? (
											<InfoBadge
												tone={
													diffTokens.some((tok) => tok.hasPhysicalAlignment)
														? activeDetail.sample.alignmentMeta?.source === 'qwen3_fa_80ms'
															? 'info'
															: 'success'
														: 'warning'
												}
												variant="soft"
												dot
												tooltip={
													diffTokens.some((tok) => tok.hasPhysicalAlignment)
														? activeDetail.sample.alignmentMeta?.source === 'qwen3_fa_80ms'
															? t('replay.player.qwen3FaSyncTooltip')
															: t('replay.player.mfaSyncTooltip')
														: t('replay.player.approxSyncTooltip')
												}
											>
												{diffTokens.some((tok) => tok.hasPhysicalAlignment)
													? activeDetail.sample.alignmentMeta?.source === 'qwen3_fa_80ms'
														? t('replay.player.qwen3FaSync')
														: t('replay.player.mfaSync')
													: t('replay.player.approxSync')}
											</InfoBadge>
										) : null}
										{playbackHighlight.activeIndex !== null &&
										diffTokens[playbackHighlight.activeIndex] ? (
											<InfoBadge tone="info" variant="outline" className="font-mono">
												{t('replay.player.syncTokenLabel', {
													token: diffTokens[playbackHighlight.activeIndex]?.label ?? '',
												})}
											</InfoBadge>
										) : null}
									</div>

									<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
										<div className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4">
											<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
												{t('replay.inspector.referenceLabel', {
													track:
														metricTrack === 'formatted'
															? t('replay.inspector.trackFmt')
															: t('replay.inspector.trackNorm'),
												})}
											</div>
											<p className="text-basalt-base leading-basalt-relaxed">
												{activeDetail.sample.groundTruth.isNonSpeechFixture ? (
													t('replay.inspector.nonSpeechFixture')
												) : (
													<HighlightedTranscript
														text={refDisplayText}
														mapping={refTextMapping}
														activeStepIndex={effectiveHighlightIndex}
														highlightMode={highlightMode}
														testId="replay-ref-transcript"
													/>
												)}
											</p>
										</div>
										<div className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4">
											<div className="flex flex-wrap items-center gap-2 text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
												<span>{t('replay.inspector.outputLabel')}</span>
												<ModelChip providerId={inspectRunMeta.providerId} size="sm" />
											</div>
											<p className="text-basalt-base leading-basalt-relaxed">
												<HighlightedTranscript
													text={hypDisplayText}
													mapping={hypTextMapping}
													activeStepIndex={effectiveHighlightIndex}
													highlightMode={highlightMode}
													emptyFallback={t('replay.inspector.emptyOutput')}
													testId="replay-hyp-transcript"
												/>
											</p>
										</div>
									</div>

									<div className="space-y-3 border-t border-basalt-border/60 pt-3">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div className="flex flex-wrap items-center gap-2">
												<span className="text-basalt-sm font-medium text-basalt-muted-foreground">
													{t('replay.inspector.alignmentDiff')}
												</span>
												{merDerivation ? (
													<div className="flex flex-wrap items-center gap-1 text-basalt-xs tabular-nums">
														<InfoBadge tone="danger" variant="soft">
															S {merDerivation.activeTrackSummary.s}
														</InfoBadge>
														<InfoBadge tone="warning" variant="soft">
															D {merDerivation.activeTrackSummary.d}
														</InfoBadge>
														<InfoBadge tone="info" variant="soft">
															I {merDerivation.activeTrackSummary.i}
														</InfoBadge>
														<InfoBadge tone="neutral" variant="outline">
															N {merDerivation.activeTrackSummary.n}
														</InfoBadge>
													</div>
												) : null}
											</div>
											<div className="flex flex-wrap items-center gap-2">
												{errorStepIndices.length > 0 ? (
													<>
														<Button
															type="button"
															size="sm"
															variant={errorsOnly ? 'secondary' : 'outline'}
															aria-pressed={errorsOnly}
															onClick={() => setErrorsOnly((v) => !v)}
															className="text-basalt-xs"
														>
															{t('replay.diff.errorsOnly')}
														</Button>
														<Button
															type="button"
															size="icon-sm"
															variant="ghost"
															aria-label={t('replay.diff.prevErrorAria')}
															onClick={() => handleJumpError(-1)}
														>
															<ChevronLeft className="size-3.5" />
														</Button>
														<Button
															type="button"
															size="icon-sm"
															variant="ghost"
															aria-label={t('replay.diff.nextErrorAria')}
															onClick={() => handleJumpError(1)}
														>
															<ChevronRight className="size-3.5" />
														</Button>
													</>
												) : null}
											</div>
										</div>

										<div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-basalt-xs text-basalt-muted-foreground tabular-nums">
											{inspectedToken ? (
												<>
													{inspectedToken.op === 'eq' ? (
														<span>
															{t('replay.diff.hoverTokenEq', {
																token: inspectedToken.label,
																start: formatPlaybackTime(inspectedToken.tokenStartMs),
																end: formatPlaybackTime(inspectedToken.tokenEndMs),
															})}
														</span>
													) : (
														<span className="font-medium text-basalt-foreground">
															{t('replay.diff.hoverTokenErr', {
																op:
																	inspectedToken.op === 'sub'
																		? t('replay.derivation.opSub')
																		: inspectedToken.op === 'del'
																			? t('replay.derivation.opDel')
																			: t('replay.derivation.opIns'),
																label: inspectedToken.label,
																start: formatPlaybackTime(inspectedToken.tokenStartMs),
																end: formatPlaybackTime(inspectedToken.tokenEndMs),
																pp:
																	merDerivation?.activeTrackSummary.n &&
																	merDerivation.activeTrackSummary.n > 0
																		? (100 / merDerivation.activeTrackSummary.n).toFixed(2)
																		: '—',
															})}
														</span>
													)}
													{inspectedToken.wfcMs !== null ||
													inspectedToken.stableLatencyMs !== null ? (
														<span className="font-mono text-basalt-muted-foreground">
															·{' '}
															{t('replay.diff.tokenStreamLatency', {
																wfc:
																	inspectedToken.wfcMs !== null ? `${inspectedToken.wfcMs}ms` : '—',
																stable:
																	inspectedToken.stableLatencyMs !== null
																		? `${inspectedToken.stableLatencyMs}ms`
																		: '—',
																lag:
																	inspectedToken.revisionLagMs !== null
																		? `+${inspectedToken.revisionLagMs}ms`
																		: '—',
															})}
														</span>
													) : null}
												</>
											) : (
												<span>{t('replay.inspector.clickTokenHint')}</span>
											)}
										</div>

										{loadingSampleDetail && !fullSampleDetail ? (
											<AlignmentDiffSkeleton />
										) : (
											<AlignmentTokenList
												steps={activeSteps}
												sample={activeDetail.sample}
												tokens={diffTokens}
												onPlayWindow={handlePlayTokenWindow}
												activeRangeLabel={activeSliceLabel}
												hoveredIndex={hoveredTokenIndex}
												onHoverIndexChange={setHoveredTokenIndex}
												playingIndex={playbackHighlight.activeIndex}
												playingApproxNeighbors={approxNeighborSet}
												errorsOnly={errorsOnly}
											/>
										)}
									</div>
								</LayerCard.Body>
							</LayerCard>

							{merDerivation ? (
								<MerDerivationCard
									derivation={merDerivation}
									hoveredTokenIndex={hoveredTokenIndex}
									onHoverTokenIndex={setHoveredTokenIndex}
									onPlayTokenWindow={handlePlayTokenWindow}
									onSwitchTrack={setMetricTrack}
									onTriggerSemanticJudge={() => handleRunSemanticJudge(inspectRunMeta.runId)}
									semanticJudging={semanticJudging}
									onTriggerAudioArbitration={(force) =>
										handleRunAudioArbitration(inspectRunMeta.runId, {
											sampleId: activeDetail.sample.sampleId,
											force,
										})
									}
									audioArbitrating={audioArbitrating}
								/>
							) : null}

							{streamTimeline ? (
								<LayerCard>
									<LayerCard.Header divided>
										<LayerCard.Title>{t('replay.timeline.title')}</LayerCard.Title>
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
														<Pause className="mr-1 size-3.5" />
														{t('replay.timeline.pause')}
													</>
												) : (
													<>
														<Play className="mr-1 size-3.5" />
														{t('replay.timeline.playTimeline')}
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
												tooltip={t('replay.timeline.cursorTooltip')}
											/>
											<div className="flex flex-wrap items-center gap-2">
												<MetricPill
													label={t('replay.timeline.sentLabel')}
													value={`${Math.round(streamTimeline.sentAudioEndMs)}ms`}
													tooltip={t('replay.timeline.sentTooltip')}
												/>
												<MetricPill
													label={t('replay.timeline.revLabel')}
													value={streamTimeline.partialRevisions}
													tooltip={t('replay.timeline.revTooltip')}
												/>
												<MetricPill
													label={t('replay.timeline.erasedLabel')}
													value={streamTimeline.erasedCharsCount}
													tooltip={t('replay.timeline.erasedTooltip')}
												/>
											</div>
										</div>

										{streamTimeline.activeWords.length > 0 ? (
											<div className="space-y-2">
												<div className="text-basalt-sm font-medium text-basalt-muted-foreground">
													{t('replay.timeline.wordTimeline')}
												</div>
												<div className="flex flex-wrap gap-2">
													{streamTimeline.activeWords.map((w, idx) => (
														<InfoTooltip
															key={`${w.unit}-${idx}`}
															tooltip={describeStreamWordStateTooltip(
																w.current ? 'current' : w.spoken ? 'spoken' : 'upcoming',
																w.unit,
																w.startMs,
																w.endMs,
																locale,
																{
																	wfcMs: w.wfcMs,
																	stableLatencyMs: w.stableLatencyMs,
																	revisionLagMs: w.revisionLagMs,
																},
															)}
														>
															<Button
																type="button"
																size="sm"
																variant={w.current ? 'default' : w.spoken ? 'secondary' : 'outline'}
																onClick={() =>
																	void handlePlayTokenWindow(
																		Math.max(0, w.startMs - 250),
																		Math.min(activeDetail.sample.audio.durationMs, w.endMs + 250),
																		`${w.unit} (${Math.round(w.startMs)}–${Math.round(w.endMs)}ms)`,
																	)
																}
																className="h-auto px-2 py-1 text-basalt-xs font-medium tabular-nums"
															>
																<span>{w.unit}</span>
																{w.wfcMs !== null ? (
																	<span className="ml-1 opacity-75">
																		{w.wfcMs}
																		{w.revisionLagMs !== null && w.revisionLagMs > 0
																			? `+${w.revisionLagMs}`
																			: ''}
																		ms
																	</span>
																) : null}
															</Button>
														</InfoTooltip>
													))}
												</div>
											</div>
										) : null}

										<div className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4">
											<div className="flex items-center justify-between gap-2">
												<span className="text-basalt-sm font-medium text-basalt-muted-foreground">
													{t('replay.timeline.hypothesisAt', {
														ms: Math.round(streamTimeline.cursorMs),
													})}
												</span>
												{streamTimeline.lastEventType ? (
													<InfoBadge
														tone={
															streamTimeline.lastEventType === 'partial' ? 'warning' : 'success'
														}
														variant="soft"
														dot
														tooltip={describeStreamEventTypeTooltip(
															streamTimeline.lastEventType,
															locale,
														)}
													>
														{formatStreamEventLabel(streamTimeline.lastEventType, locale)}
													</InfoBadge>
												) : null}
											</div>
											<p className="text-basalt-base font-medium leading-basalt-relaxed">
												{streamTimeline.currentText || t('replay.timeline.waitingFirstToken')}
											</p>
										</div>
									</LayerCard.Body>
								</LayerCard>
							) : null}
						</div>
					) : (
						<LayerCard>
							<LayerCard.Empty title={t('replay.inspector.emptySelect')} />
						</LayerCard>
					)}
				</TabsContent>
			</Tabs>
		</div>
	)
}
