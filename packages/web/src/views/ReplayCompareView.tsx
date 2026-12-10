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
} from '@nocoo/basalt/icons'
import type {
	CompareRunsResponse,
	EvalMode,
	EvaluatedSampleDetail,
	RunSummaryItem,
	SampleDiffOutcome,
	SampleTracePayload,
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
	Scatter,
	ScatterChart,
	Tooltip,
	XAxis,
	YAxis,
	ZAxis,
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
} from '../components/MetricBadges.tsx'
import { ModelChip, ModelLabel } from '../components/ModelChip.tsx'
import { RunDetailPanel } from '../components/RunDetailPanel.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { compareRuns, fetchRunSamples, fetchSampleTrace } from '../services/api-client.ts'
import {
	playFullAudioUrl,
	playWavSliceRange,
	stopAudioPlayback,
} from '../services/audio-clip-player.ts'
import {
	describeComparabilityTooltip,
	describeDisclosureTooltip,
	describeLanguageTooltip,
	describeParetoTooltip,
	describeRedlineGuardTooltip,
	describeRtfxTooltip,
	describeScore5Tooltip,
	describeSliceTooltip,
	describeStreamEventTypeTooltip,
	describeStreamWordStateTooltip,
	describeVerdictTooltip,
	describeWinTieLossTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { formatNormalizedErasurePct } from '../viewmodels/format-metrics.state.ts'
import {
	type LeaderboardRow,
	type MetricTrack,
	buildAsrRadarData,
	buildLeaderboardRows,
	filterSampleOutcomes,
	pickDefaultComparablePair,
} from '../viewmodels/leaderboard-compare.state.ts'
import { resolveCanonicalModelName } from '../viewmodels/model-identity.state.ts'
import { computeStreamTimelineState } from '../viewmodels/replay-inspector.state.ts'
import {
	formatRunTimestamp,
	formatShortRunId,
	getRunSwatch,
} from '../viewmodels/run-identity.state.ts'

interface ParetoPointDatum {
	runId: string
	shortId: string
	timestamp: string
	providerId: string
	datasetId: string
	mode: EvalMode
	x: number
	y: number
	sampleCount: number
	normMerPct: number | null
	fmtMerPct: number | null
	subRatePct: number | null
	delRatePct: number | null
	insRatePct: number | null
	entityFnrPct: number | null
	rtfxThroughput: number | null
	decodeCostMsPerSec: number | null
	ttftP50Ms: number | null
	wfcP50Ms: number | null
	stableLatencyP90Ms: number | null
	neMean: number | null
	optimal: boolean
	redlinePassed: boolean
	redlineReason: string | null
	color: string
	swatchLabel: string
}

interface BreakdownBarDatum {
	runId: string
	shortId: string
	providerId: string
	timestamp: string
	datasetId: string
	color: string
	subPct: number
	delPct: number
	insPct: number
	fmtGapPct: number
	normMerPct: number
	fmtMerPct: number
	entityFnrPct: number
	tail3MissPct: number
	wfcP50Ms: number
	ttftP50Ms: number
	endpointP50Ms: number
	stableP90Ms: number
	sampleCount: number
}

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
	label?: string | number
}

function extractTooltipDatum<T>(payload: readonly ChartTooltipItem[] | undefined): T | null {
	const first = payload?.[0] as { payload?: T } | undefined
	return first?.payload ?? null
}

function computePaddedRange(values: number[], minSpan: number): [number, number] {
	if (values.length === 0) return [0, minSpan]
	const rawMin = Math.min(...values)
	const rawMax = Math.max(...values)
	const span = rawMax - rawMin
	const pad = span > 0 ? span * 0.18 : Math.max(minSpan * 0.5, Math.abs(rawMax) * 0.25)
	const lo = Math.max(0, Number((rawMin - pad).toFixed(1)))
	const hi = Number((rawMax + pad).toFixed(1))
	return [lo, hi > lo ? hi : lo + minSpan]
}

function renderParetoBubble(props: {
	cx?: number
	cy?: number
	size?: number
	payload?: ParetoPointDatum
}) {
	const { cx, cy, size, payload } = props
	if (cx === undefined || cy === undefined || !Number.isFinite(cx) || !Number.isFinite(cy)) {
		return <g />
	}
	const color = payload?.color ?? chart.primary
	const coreR = Math.max(6, Math.min(11, Math.sqrt((size ?? 180) / Math.PI)))
	const labelY = cy < 26 ? cy + coreR + 13 : cy - coreR - 7
	return (
		<g className="cursor-pointer">
			<circle cx={cx} cy={cy} r={coreR + 5} fill={color} fillOpacity={0.18} />
			{payload && !payload.redlinePassed ? (
				<circle
					cx={cx}
					cy={cy}
					r={coreR + 3}
					fill="none"
					stroke={chart.crimson}
					strokeWidth={1.5}
					strokeDasharray="3 2"
				/>
			) : payload?.optimal ? (
				<circle
					cx={cx}
					cy={cy}
					r={coreR + 3}
					fill="none"
					stroke={color}
					strokeWidth={1.75}
					strokeOpacity={0.9}
				/>
			) : null}
			<circle
				cx={cx}
				cy={cy}
				r={coreR}
				fill={color}
				stroke="hsl(var(--basalt-card))"
				strokeWidth={2}
			/>
			{payload?.shortId ? (
				<text
					x={cx}
					y={labelY}
					textAnchor="middle"
					fontSize={11}
					fontWeight={600}
					fontFamily="var(--basalt-font-mono)"
					fill="hsl(var(--basalt-foreground))"
				>
					{payload.shortId}
				</text>
			) : null}
		</g>
	)
}

function ParetoScatterTooltip({ active, payload }: CustomTooltipRenderArgs) {
	if (!active) return null
	const datum = extractTooltipDatum<ParetoPointDatum>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ maxWidth: '18.5rem', minWidth: '15rem' }}>
			<div className="mb-1.5 flex items-center justify-between gap-2">
				<span className="inline-flex items-center gap-1.5 font-mono text-basalt-sm font-semibold text-basalt-popover-foreground">
					<span
						aria-hidden="true"
						className="size-2.5 shrink-0 rounded-full"
						style={{ backgroundColor: datum.color }}
					/>
					{datum.shortId}
				</span>
				<span className="truncate text-basalt-xs text-basalt-muted-foreground">
					{datum.timestamp}
				</span>
			</div>
			<div className="mb-1.5 text-basalt-sm font-medium text-basalt-popover-foreground">
				{resolveCanonicalModelName(datum.providerId)}{' '}
				<span className="text-basalt-xs font-normal text-basalt-muted-foreground">
					· {datum.datasetId}
				</span>
			</div>
			<ChartTooltipDivider />
			<div className="mt-1.5 space-y-1">
				<ChartTooltipRow
					label="Norm MER"
					value={datum.normMerPct !== null ? datum.normMerPct.toFixed(2) : null}
					unit="%"
					color={chart.primary}
				/>
				<ChartTooltipRow
					label="Fmt MER"
					value={datum.fmtMerPct !== null ? datum.fmtMerPct.toFixed(2) : null}
					unit="%"
					color={chart.purple}
				/>
				{datum.subRatePct !== null ? (
					<ChartTooltipRow
						label="Sub / Del / Ins"
						value={`${datum.subRatePct.toFixed(1)} / ${(datum.delRatePct ?? 0).toFixed(1)} / ${(datum.insRatePct ?? 0).toFixed(1)}`}
						unit="%"
						hideIndicator
					/>
				) : null}
				{datum.entityFnrPct !== null ? (
					<ChartTooltipRow
						label="Entity FNR"
						value={datum.entityFnrPct.toFixed(1)}
						unit="%"
						color={chart.teal}
					/>
				) : null}
				{datum.mode === 'batch' ? (
					<>
						<ChartTooltipRow
							label="Decode Cost"
							value={datum.x.toFixed(1)}
							unit="ms/s"
							color={chart.amber}
						/>
						<ChartTooltipRow
							label="Throughput"
							value={datum.rtfxThroughput !== null ? `${datum.rtfxThroughput.toFixed(1)}x` : '—'}
							color={chart.sky}
						/>
					</>
				) : (
					<>
						<ChartTooltipRow
							label="Stable P90"
							value={
								datum.stableLatencyP90Ms !== null ? Math.round(datum.stableLatencyP90Ms) : null
							}
							unit="ms"
							color={chart.purple}
						/>
						<ChartTooltipRow
							label="TTFT P50"
							value={datum.ttftP50Ms !== null ? Math.round(datum.ttftP50Ms) : null}
							unit="ms"
							color={chart.teal}
						/>
						{datum.neMean !== null ? (
							<ChartTooltipRow
								label="NE"
								value={formatNormalizedErasurePct(datum.neMean)}
								color={chart.amber}
							/>
						) : null}
					</>
				)}
			</div>
			<ChartTooltipDivider />
			<div className="mt-1.5 space-y-1">
				<ChartTooltipRow label="Cases" value={datum.sampleCount} hideIndicator />
				<ChartTooltipRow
					label="Frontier"
					value={datum.optimal ? 'Pareto Optimal' : 'Dominated'}
					color={datum.optimal ? chart.jade : chartAxis}
				/>
				<ChartTooltipRow
					label="Redlines"
					value={datum.redlinePassed ? 'PASS' : (datum.redlineReason ?? 'FAIL')}
					color={datum.redlinePassed ? chart.jade : chart.crimson}
				/>
			</div>
		</ChartTooltip>
	)
}

function BreakdownBarTooltip({
	active,
	payload,
	unit,
}: CustomTooltipRenderArgs & { unit: '%' | 'ms' }) {
	if (!active || !payload?.length) return null
	const datum = extractTooltipDatum<BreakdownBarDatum>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ maxWidth: '18rem', minWidth: '14rem' }}>
			<div className="mb-1 flex items-center justify-between gap-2">
				<span className="inline-flex items-center gap-1.5 font-mono text-basalt-sm font-semibold text-basalt-popover-foreground">
					<span
						aria-hidden="true"
						className="size-2.5 shrink-0 rounded-full"
						style={{ backgroundColor: datum.color }}
					/>
					{datum.shortId}
				</span>
				<span className="text-basalt-xs text-basalt-muted-foreground">{datum.timestamp}</span>
			</div>
			<div className="mb-1.5 text-basalt-xs text-basalt-muted-foreground">
				{resolveCanonicalModelName(datum.providerId)} · {datum.sampleCount} cases
			</div>
			<ChartTooltipDivider />
			<div className="mt-1.5 space-y-1">
				{payload.map((entry, idx) => (
					<ChartTooltipRow
						key={`${String(entry.dataKey ?? entry.name ?? idx)}-${idx}`}
						label={entry.name ?? String(entry.dataKey ?? '')}
						value={typeof entry.value === 'number' ? Number(entry.value.toFixed(2)) : entry.value}
						unit={unit}
						color={entry.color ?? entry.fill ?? chart.primary}
					/>
				))}
			</div>
		</ChartTooltip>
	)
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
	initialRunId,
	initialCompareRunId,
	initialSampleId,
	onOpenBadCases,
	onOpenAiEval,
}: {
	runs: readonly RunSummaryItem[]
	initialRunId?: string
	initialCompareRunId?: string
	initialSampleId?: string
	onOpenBadCases: (runId: string) => void
	onOpenAiEval: (scope: 'run' | 'group', targetId: string) => void
}) {
	const [tab, setTab] = useState<'leaderboard' | 'detail' | 'compare' | 'replay'>(
		initialSampleId
			? 'replay'
			: initialCompareRunId
				? 'compare'
				: initialRunId
					? 'detail'
					: 'leaderboard',
	)
	const [trackMode, setTrackMode] = useState<EvalMode>('batch')
	const [metricTrack, setMetricTrack] = useState<MetricTrack>('normalized')
	const [leaderboardDataset, setLeaderboardDataset] = useState<string>('all')
	const [leaderboardPanel, setLeaderboardPanel] = useState<'anatomy' | 'metrics'>('anatomy')

	const defaultPair = useMemo(() => pickDefaultComparablePair(runs), [runs])
	const [baselineRunId, setBaselineRunId] = useState<string>(
		initialRunId ?? defaultPair?.baselineRunId ?? runs[0]?.run.runId ?? '',
	)
	const [candidateRunId, setCandidateRunId] = useState<string>(
		initialCompareRunId ?? defaultPair?.candidateRunId ?? runs[1]?.run.runId ?? '',
	)
	const [compareResult, setCompareResult] = useState<CompareRunsResponse | null>(null)
	const [verdictFilter, setVerdictFilter] = useState<'all' | 'win' | 'loss' | 'tie'>('all')

	const [inspectRunId, setInspectRunId] = useState<string>(initialRunId ?? runs[0]?.run.runId ?? '')
	const [runSamples, setRunSamples] = useState<EvaluatedSampleDetail[]>([])
	const [loadingSamples, setLoadingSamples] = useState(false)
	const [inspectSampleId, setInspectSampleId] = useState<string>(initialSampleId ?? '')
	const [tracePayload, setTracePayload] = useState<SampleTracePayload | null>(null)
	const [cursorMs, setCursorMs] = useState<number>(0)
	const [scrubberPlaying, setScrubberPlaying] = useState(false)
	const [playbackRate, setPlaybackRate] = useState<'1' | '2'>('1')
	const [activeSliceLabel, setActiveSliceLabel] = useState<string | null>(null)

	useEffect(() => {
		if (initialRunId) setInspectRunId(initialRunId)
		if (initialCompareRunId) {
			if (initialRunId) setBaselineRunId(initialRunId)
			setCandidateRunId(initialCompareRunId)
			setTab('compare')
		} else if (initialSampleId) {
			setInspectSampleId(initialSampleId)
			setTab('replay')
		} else if (initialRunId) {
			setTab('detail')
		}
	}, [initialRunId, initialCompareRunId, initialSampleId])

	useEffect(() => {
		if (!baselineRunId && defaultPair) setBaselineRunId(defaultPair.baselineRunId)
		if (!candidateRunId && defaultPair) setCandidateRunId(defaultPair.candidateRunId)
		if (!inspectRunId && runs[0]) setInspectRunId(runs[0].run.runId)
	}, [defaultPair, baselineRunId, candidateRunId, inspectRunId, runs])

	useEffect(() => {
		if (!baselineRunId || !candidateRunId || baselineRunId === candidateRunId) {
			setCompareResult(null)
			return
		}
		let cancelled = false
		compareRuns({
			baselineRunId,
			candidateRunId,
			metric: metricTrack === 'formatted' ? 'fmt' : 'norm',
		})
			.then((res) => {
				if (!cancelled) setCompareResult(res)
			})
			.catch((err) => {
				if (!cancelled) toast.danger(err instanceof Error ? err.message : String(err))
			})
		return () => {
			cancelled = true
		}
	}, [baselineRunId, candidateRunId, metricTrack])

	useEffect(() => {
		if (!inspectRunId) return
		let cancelled = false
		setLoadingSamples(true)
		fetchRunSamples(inspectRunId)
			.then((res) => {
				if (cancelled) return
				setRunSamples(res.samples)
				setInspectSampleId((prev) => {
					if (initialSampleId && res.samples.some((s) => s.sample.sampleId === initialSampleId)) {
						return initialSampleId
					}
					if (prev && res.samples.some((s) => s.sample.sampleId === prev)) return prev
					return res.samples[0]?.sample.sampleId ?? ''
				})
			})
			.catch((err) => {
				if (!cancelled) toast.danger(err instanceof Error ? err.message : String(err))
			})
			.finally(() => {
				if (!cancelled) setLoadingSamples(false)
			})
		return () => {
			cancelled = true
		}
	}, [inspectRunId, initialSampleId])

	useEffect(() => {
		if (!inspectRunId || !inspectSampleId) {
			setTracePayload(null)
			return
		}
		let cancelled = false
		fetchSampleTrace(inspectRunId, inspectSampleId)
			.then((payload) => {
				if (cancelled) return
				setTracePayload(payload)
				setScrubberPlaying(false)
				setCursorMs(0)
			})
			.catch(() => {
				if (!cancelled) setTracePayload(null)
			})
		return () => {
			cancelled = true
		}
	}, [inspectRunId, inspectSampleId])

	useEffect(() => () => stopAudioPlayback(), [])

	const datasetOptions = useMemo(() => {
		const seen = new Set<string>()
		for (const item of runs) {
			seen.add(item.run.datasetId)
		}
		return [...seen].sort()
	}, [runs])

	const leaderboardRows = useMemo(
		() =>
			buildLeaderboardRows({
				runs,
				mode: trackMode,
				track: metricTrack,
				datasetId: leaderboardDataset,
			}),
		[runs, trackMode, metricTrack, leaderboardDataset],
	)

	const activeDetail = useMemo(
		() => runSamples.find((s) => s.sample.sampleId === inspectSampleId) ?? runSamples[0] ?? null,
		[runSamples, inspectSampleId],
	)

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

	const paretoData: ParetoPointDatum[] = useMemo(
		() =>
			leaderboardRows
				.filter((r) => r.paretoX !== null && r.merPct !== null)
				.map((r) => {
					const swatch = getRunSwatch(r.runId)
					return {
						runId: r.runId,
						shortId: formatShortRunId(r.runId),
						timestamp: formatRunTimestamp(r.startedAt, r.runId),
						providerId: r.providerId,
						datasetId: r.datasetId,
						mode: r.mode,
						x: r.paretoX ?? 0,
						y: r.merPct ?? 0,
						sampleCount: r.sampleCount,
						normMerPct: r.normMerPct,
						fmtMerPct: r.fmtMerPct,
						subRatePct: r.subRatePct,
						delRatePct: r.delRatePct,
						insRatePct: r.insRatePct,
						entityFnrPct: r.entityFnrPct,
						rtfxThroughput: r.rtfxThroughput,
						decodeCostMsPerSec: r.decodeCostMsPerSec,
						ttftP50Ms: r.ttftP50Ms,
						wfcP50Ms: r.wfcP50Ms,
						stableLatencyP90Ms: r.stableLatencyP90Ms,
						neMean: r.neMean,
						optimal: r.isParetoOptimal,
						redlinePassed: r.redline.passed,
						redlineReason: r.redline.reasons[0] ?? null,
						color: swatch.cssColor,
						swatchLabel: swatch.label,
					}
				}),
		[leaderboardRows],
	)

	const paretoFrontierLine = useMemo(
		() => [...paretoData].filter((d) => d.optimal).sort((a, b) => a.x - b.x),
		[paretoData],
	)

	const paretoStats = useMemo(() => {
		const xs = paretoData.map((d) => d.x)
		const ys = paretoData.map((d) => d.y)
		const xDomain = computePaddedRange(xs, trackMode === 'batch' ? 10 : 200)
		const yDomain = computePaddedRange(ys, 4)
		const meanX =
			xs.length > 0 ? Number((xs.reduce((acc, v) => acc + v, 0) / xs.length).toFixed(1)) : null
		const meanY =
			ys.length > 0 ? Number((ys.reduce((acc, v) => acc + v, 0) / ys.length).toFixed(2)) : null
		return { xDomain, yDomain, meanX, meanY }
	}, [paretoData, trackMode])

	const breakdownData: BreakdownBarDatum[] = useMemo(
		() =>
			leaderboardRows.map((r) => ({
				runId: r.runId,
				shortId: formatShortRunId(r.runId),
				providerId: r.providerId,
				timestamp: formatRunTimestamp(r.startedAt, r.runId),
				datasetId: r.datasetId,
				color: getRunSwatch(r.runId).cssColor,
				subPct: r.subRatePct ?? 0,
				delPct: r.delRatePct ?? 0,
				insPct: r.insRatePct ?? 0,
				fmtGapPct: r.fmtGapPct ?? 0,
				normMerPct: r.normMerPct ?? 0,
				fmtMerPct: r.fmtMerPct ?? 0,
				entityFnrPct: r.entityFnrPct ?? 0,
				tail3MissPct:
					r.tail3ExactPct !== null ? Number(Math.max(0, 100 - r.tail3ExactPct).toFixed(2)) : 0,
				wfcP50Ms: Math.round(r.wfcP50Ms ?? 0),
				ttftP50Ms: Math.round(r.ttftP50Ms ?? 0),
				endpointP50Ms: Math.round(r.endpointP50Ms ?? 0),
				stableP90Ms: Math.round(r.stableLatencyP90Ms ?? 0),
				sampleCount: r.sampleCount,
			})),
		[leaderboardRows],
	)

	const paretoCount = useMemo(
		() => leaderboardRows.filter((r) => r.isParetoOptimal).length,
		[leaderboardRows],
	)
	const bestMerRow = leaderboardRows[0] ?? null
	const bestPerfLabel = useMemo(() => {
		if (trackMode === 'streaming') {
			const p90s = leaderboardRows
				.map((r) => r.stableLatencyP90Ms)
				.filter((v): v is number => v !== null)
			return p90s.length > 0 ? `Best P90 ${Math.round(Math.min(...p90s))}ms` : null
		}
		const rtfxs = leaderboardRows
			.map((r) => r.rtfxThroughput)
			.filter((v): v is number => v !== null)
		return rtfxs.length > 0 ? `Peak ${Math.max(...rtfxs).toFixed(1)}x` : null
	}, [leaderboardRows, trackMode])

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

	const leaderboardCols: DataTableColumn<LeaderboardRow>[] = [
		{
			id: 'run',
			header: 'Run · Model',
			accessor: (row) => (
				<div className="space-y-1">
					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="h-auto p-0 hover:bg-transparent"
						onClick={() => {
							setInspectRunId(row.runId)
							setTab('detail')
						}}
					>
						<RunBadge runId={row.runId} startedAt={row.startedAt} showTime />
					</Button>
					<div className="flex items-center gap-1.5">
						<ModelChip providerId={row.providerId} size="md" />
						{row.isParetoOptimal ? (
							<InfoBadge tone="success" variant="soft" dot tooltip={describeParetoTooltip()}>
								Pareto
							</InfoBadge>
						) : null}
					</div>
				</div>
			),
			sortValue: (row) => row.startedAt,
		},
		{
			id: 'dataset',
			header: 'Suite',
			accessor: (row) => (
				<div className="flex items-center gap-1.5">
					<Code className="text-basalt-sm">{row.datasetId}</Code>
					<CountPill count={row.sampleCount} tooltip="本次 Run 参与评测的 Case 总数" />
				</div>
			),
			sortValue: (row) => row.datasetId,
		},
		{
			id: 'mer',
			header: metricTrack === 'formatted' ? 'Fmt / Norm MER' : 'Norm / Fmt MER',
			textAlign: 'end',
			accessor: (row) => (
				<div className="flex flex-col items-end gap-1">
					<MerBadge pct={row.merPct} />
					<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
						{metricTrack === 'formatted'
							? `Norm ${row.normMerPct !== null ? `${row.normMerPct.toFixed(2)}%` : '—'}`
							: `Fmt ${row.fmtMerPct !== null ? `${row.fmtMerPct.toFixed(2)}%` : '—'}`}
					</span>
				</div>
			),
			sortValue: (row) => row.merPct ?? 999,
		},
		{
			id: 'score5',
			header: 'Score',
			textAlign: 'end',
			accessor: (row) =>
				row.overallScore5 !== null ? (
					<InfoBadge
						tone="info"
						variant="soft"
						className="tabular-nums"
						tooltip={describeScore5Tooltip(row.overallScore5)}
					>
						{row.overallScore5.toFixed(2)} / 5
					</InfoBadge>
				) : (
					<span className="text-basalt-sm text-basalt-muted-foreground">—</span>
				),
			sortValue: (row) => row.overallScore5 ?? -1,
		},
		{
			id: 'split',
			header: 'S / D / I · Entity',
			textAlign: 'end',
			accessor: (row) => (
				<div className="flex flex-col items-end gap-1">
					<span className="text-basalt-sm font-medium tabular-nums">
						{row.subRatePct !== null
							? `${row.subRatePct.toFixed(1)} / ${(row.delRatePct ?? 0).toFixed(1)} / ${(row.insRatePct ?? 0).toFixed(1)}%`
							: '—'}
					</span>
					{row.entityFnrPct !== null ? (
						<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
							Entity FNR {row.entityFnrPct.toFixed(1)}%
						</span>
					) : null}
				</div>
			),
			sortValue: (row) => row.subRatePct ?? 999,
		},
		{
			id: 'perf',
			header: trackMode === 'streaming' ? 'TTFT · Stable P90' : 'RTFx · Cost',
			textAlign: 'end',
			accessor: (row) =>
				trackMode === 'streaming' ? (
					<div className="flex flex-col items-end gap-1">
						<MetricPill
							label="TTFT"
							value={row.ttftP50Ms !== null ? `${Math.round(row.ttftP50Ms)}ms` : '—'}
							tone="info"
						/>
						<MetricPill
							label="P90"
							value={
								row.stableLatencyP90Ms !== null ? `${Math.round(row.stableLatencyP90Ms)}ms` : '—'
							}
						/>
					</div>
				) : row.rtfxThroughput !== null ? (
					<div className="flex flex-col items-end gap-1">
						<InfoBadge
							tone="info"
							variant="outline"
							className="tabular-nums"
							tooltip={describeRtfxTooltip(row.rtfxThroughput)}
						>
							{row.rtfxThroughput.toFixed(1)}x
						</InfoBadge>
						{row.decodeCostMsPerSec !== null ? (
							<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
								{row.decodeCostMsPerSec.toFixed(1)} ms/s
							</span>
						) : null}
					</div>
				) : (
					<span className="text-basalt-sm text-basalt-muted-foreground">—</span>
				),
		},
		{
			id: 'redline',
			header: 'Redlines',
			accessor: (row) => (
				<InfoBadge
					tone={row.redline.passed ? 'success' : 'danger'}
					variant="soft"
					dot
					className="whitespace-nowrap"
					tooltip={describeRedlineGuardTooltip(row.redline.passed, row.redline.reasons)}
				>
					{row.redline.passed ? 'PASS' : (row.redline.reasons[0] ?? 'FAIL')}
				</InfoBadge>
			),
		},
		{
			id: 'inspect',
			header: 'Actions',
			sortable: false,
			accessor: (row) => (
				<div className="flex items-center gap-1.5">
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() => {
							setInspectRunId(row.runId)
							setTab('detail')
						}}
					>
						Details
					</Button>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						onClick={() => {
							setInspectRunId(row.runId)
							setTab('replay')
						}}
					>
						Replay
					</Button>
				</div>
			),
		},
	]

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
					{o.verdict.toUpperCase()} ({(o.deltaErr * 100).toFixed(1)}%)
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

	const inspectRunSummary = runs.find((r) => r.run.runId === inspectRunId) ?? null
	const inspectRunMeta = inspectRunSummary?.run
	const inspectSampleIdx = runSamples.findIndex((s) => s.sample.sampleId === inspectSampleId)

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title="Replay & Compare"
				description="Leaderboard rankings, run scorecards, side-by-side diffs, and frame-level streaming trace replay."
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<ToggleGroup
							type="single"
							value={metricTrack}
							onValueChange={(v) => {
								if (v === 'normalized' || v === 'formatted') setMetricTrack(v)
							}}
						>
							<ToggleGroupItem value="normalized">Norm MER</ToggleGroupItem>
							<ToggleGroupItem value="formatted">Fmt MER</ToggleGroupItem>
						</ToggleGroup>
						{inspectRunId ? (
							<Button
								type="button"
								size="sm"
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
				onValueChange={(v) => setTab(v as 'leaderboard' | 'detail' | 'compare' | 'replay')}
			>
				<TabsList>
					<TabsTrigger value="leaderboard">Leaderboard</TabsTrigger>
					<TabsTrigger value="detail">Run Detail</TabsTrigger>
					<TabsTrigger value="compare">Compare</TabsTrigger>
					<TabsTrigger value="replay">Replay</TabsTrigger>
				</TabsList>

				<TabsContent value="leaderboard" className="space-y-basalt-layout pt-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap items-center gap-2">
							<ToggleGroup
								type="single"
								value={trackMode}
								onValueChange={(v) => {
									if (v === 'batch' || v === 'streaming') setTrackMode(v)
								}}
							>
								<ToggleGroupItem value="batch">Batch</ToggleGroupItem>
								<ToggleGroupItem value="streaming">Streaming</ToggleGroupItem>
							</ToggleGroup>
							<Select value={leaderboardDataset} onValueChange={setLeaderboardDataset}>
								<SelectTrigger className="w-[260px]">
									<SelectValue placeholder="All suites" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">All suites</SelectItem>
									{datasetOptions.map((ds) => (
										<SelectItem key={ds} value={ds}>
											{ds}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<div className="flex flex-wrap items-center gap-1.5">
							<MetricPill
								value={`${leaderboardRows.length} runs`}
								tone="neutral"
								tooltip="当前榜单同赛道参与对比的 Run 数量"
							/>
							<MetricPill
								value={`${paretoCount} Pareto`}
								tone="success"
								tooltip={describeParetoTooltip()}
							/>
							{bestMerRow?.merPct !== null && bestMerRow ? (
								<MetricPill
									label="Best MER"
									value={`${bestMerRow.merPct.toFixed(2)}%`}
									tone="info"
								/>
							) : null}
							{bestPerfLabel ? (
								<MetricPill
									value={bestPerfLabel}
									tone="neutral"
									tooltip="同赛道内最快吞吐或最低首字延迟代表"
								/>
							) : null}
						</div>
					</div>

					<LayerCard className="w-full">
						<LayerCard.Header divided>
							<div className="flex flex-wrap items-center gap-2">
								<LayerCard.Title>
									{trackMode === 'batch'
										? 'Batch Frontier & Multi-Dimensional Error Anatomy'
										: 'Streaming Frontier & Latency Profile'}
								</LayerCard.Title>
								<CountPill count={paretoData.length} />
							</div>
							<ToggleGroup
								type="single"
								value={leaderboardPanel}
								onValueChange={(v) => {
									if (v === 'anatomy' || v === 'metrics') setLeaderboardPanel(v)
								}}
							>
								<ToggleGroupItem value="anatomy">Error Split</ToggleGroupItem>
								<ToggleGroupItem value="metrics">
									{trackMode === 'streaming' ? 'Latency' : 'Quality'}
								</ToggleGroupItem>
							</ToggleGroup>
						</LayerCard.Header>
						<LayerCard.Body className="space-y-4">
							{paretoData.length > 0 ? (
								<>
									<div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
										<div className="min-w-0 lg:col-span-7">
											<ChartFrame
												ariaLabel="Pareto Frontier scatter chart"
												size="lg"
												legend={
													<ChartLegend
														items={[
															{
																key: 'frontier',
																label: 'Pareto Frontier',
																color: chart.jade,
															},
															{
																key: 'mean',
																label: 'Cohort Mean',
																color: chartAxis,
															},
														]}
													/>
												}
											>
												<ResponsiveContainer width="100%" height="100%">
													<ScatterChart margin={{ top: 18, right: 20, bottom: 8, left: 4 }}>
														<CartesianGrid {...GRID_PROPS} />
														<XAxis
															type="number"
															dataKey="x"
															name={trackMode === 'batch' ? 'Decode Cost' : 'Stable P90'}
															domain={paretoStats.xDomain}
															tickFormatter={(v: number) =>
																trackMode === 'batch' ? `${v}ms/s` : `${v}ms`
															}
															{...cartesianAxisProps()}
														/>
														<YAxis
															type="number"
															dataKey="y"
															name="MER %"
															domain={paretoStats.yDomain}
															tickFormatter={(v: number) => `${v}%`}
															{...cartesianAxisProps()}
														/>
														<ZAxis type="number" dataKey="sampleCount" range={[140, 380]} />
														{paretoData.length >= 2 && paretoStats.meanX !== null ? (
															<ReferenceLine
																x={paretoStats.meanX}
																stroke={chartAxis}
																strokeDasharray="3 3"
																strokeOpacity={0.45}
															/>
														) : null}
														{paretoData.length >= 2 && paretoStats.meanY !== null ? (
															<ReferenceLine
																y={paretoStats.meanY}
																stroke={chartAxis}
																strokeDasharray="3 3"
																strokeOpacity={0.45}
															/>
														) : null}
														<Tooltip
															{...chartTooltipProps({
																cursor: 'line',
																customTooltip: (tipProps) => <ParetoScatterTooltip {...tipProps} />,
															})}
														/>
														{paretoFrontierLine.length >= 2 ? (
															<Scatter
																name="Pareto Frontier"
																data={paretoFrontierLine}
																fill={chart.jade}
																line={{
																	stroke: chart.jade,
																	strokeWidth: 1.5,
																	strokeDasharray: '5 4',
																}}
																lineType="joint"
																shape={() => <g />}
																tooltipType="none"
																{...ANIMATION_PROPS}
															/>
														) : null}
														<Scatter
															name="Runs"
															data={paretoData}
															shape={renderParetoBubble}
															{...ANIMATION_PROPS}
														/>
													</ScatterChart>
												</ResponsiveContainer>
											</ChartFrame>
										</div>

										<div className="min-w-0 lg:col-span-5 lg:border-l lg:border-basalt-border/60 lg:pl-6">
											<ChartFrame
												ariaLabel="Multi-dimensional run breakdown chart"
												size="lg"
												legend={
													<ChartLegend
														shape="bar"
														items={
															leaderboardPanel === 'anatomy'
																? [
																		{ key: 'subPct', label: 'Sub %', color: chart.primary },
																		{ key: 'delPct', label: 'Del %', color: chart.gold },
																		{ key: 'insPct', label: 'Ins %', color: chart.vermilion },
																		{ key: 'fmtGapPct', label: 'Fmt Gap %', color: chart.purple },
																	]
																: trackMode === 'streaming'
																	? [
																			{ key: 'wfcP50Ms', label: 'WFC P50', color: chart.teal },
																			{ key: 'ttftP50Ms', label: 'TTFT P50', color: chart.primary },
																			{
																				key: 'endpointP50Ms',
																				label: 'Endpoint P50',
																				color: chart.gold,
																			},
																			{
																				key: 'stableP90Ms',
																				label: 'Stable P90',
																				color: chart.purple,
																			},
																		]
																	: [
																			{
																				key: 'normMerPct',
																				label: 'Norm MER %',
																				color: chart.primary,
																			},
																			{
																				key: 'fmtMerPct',
																				label: 'Fmt MER %',
																				color: chart.purple,
																			},
																			{
																				key: 'entityFnrPct',
																				label: 'Entity FNR %',
																				color: chart.teal,
																			},
																			{
																				key: 'tail3MissPct',
																				label: 'Tail-3 Miss %',
																				color: chart.gold,
																			},
																		]
														}
													/>
												}
											>
												<ResponsiveContainer width="100%" height="100%">
													{leaderboardPanel === 'anatomy' ? (
														<BarChart
															data={breakdownData}
															margin={{ top: 18, right: 12, bottom: 8, left: 0 }}
														>
															<CartesianGrid {...GRID_PROPS} />
															<XAxis dataKey="shortId" {...cartesianAxisProps()} />
															<YAxis
																tickFormatter={(v: number) => `${v}%`}
																{...cartesianAxisProps()}
															/>
															<Tooltip
																{...chartTooltipProps({
																	cursor: 'bar',
																	customTooltip: (tipProps) => (
																		<BreakdownBarTooltip {...tipProps} unit="%" />
																	),
																})}
															/>
															<Bar
																dataKey="subPct"
																name="Sub %"
																stackId="err"
																fill={chart.primary}
																{...ANIMATION_PROPS}
															/>
															<Bar
																dataKey="delPct"
																name="Del %"
																stackId="err"
																fill={chart.gold}
																{...ANIMATION_PROPS}
															/>
															<Bar
																dataKey="insPct"
																name="Ins %"
																stackId="err"
																fill={chart.vermilion}
																{...ANIMATION_PROPS}
															/>
															<Bar
																dataKey="fmtGapPct"
																name="Fmt Gap %"
																stackId="err"
																fill={chart.purple}
																radius={BAR_RADIUS.vertical}
																{...ANIMATION_PROPS}
															/>
														</BarChart>
													) : trackMode === 'streaming' ? (
														<BarChart
															data={breakdownData}
															margin={{ top: 18, right: 12, bottom: 8, left: 4 }}
														>
															<CartesianGrid {...GRID_PROPS} />
															<XAxis dataKey="shortId" {...cartesianAxisProps()} />
															<YAxis
																tickFormatter={(v: number) => `${v}ms`}
																{...cartesianAxisProps()}
															/>
															<Tooltip
																{...chartTooltipProps({
																	cursor: 'bar',
																	customTooltip: (tipProps) => (
																		<BreakdownBarTooltip {...tipProps} unit="ms" />
																	),
																})}
															/>
															<Bar
																dataKey="wfcP50Ms"
																name="WFC P50"
																fill={chart.teal}
																radius={BAR_RADIUS.vertical}
																{...ANIMATION_PROPS}
															/>
															<Bar
																dataKey="ttftP50Ms"
																name="TTFT P50"
																fill={chart.primary}
																radius={BAR_RADIUS.vertical}
																{...ANIMATION_PROPS}
															/>
															<Bar
																dataKey="endpointP50Ms"
																name="Endpoint P50"
																fill={chart.gold}
																radius={BAR_RADIUS.vertical}
																{...ANIMATION_PROPS}
															/>
															<Bar
																dataKey="stableP90Ms"
																name="Stable P90"
																fill={chart.purple}
																radius={BAR_RADIUS.vertical}
																{...ANIMATION_PROPS}
															/>
														</BarChart>
													) : (
														<BarChart
															data={breakdownData}
															margin={{ top: 18, right: 12, bottom: 8, left: 0 }}
														>
															<CartesianGrid {...GRID_PROPS} />
															<XAxis dataKey="shortId" {...cartesianAxisProps()} />
															<YAxis
																tickFormatter={(v: number) => `${v}%`}
																{...cartesianAxisProps()}
															/>
															<Tooltip
																{...chartTooltipProps({
																	cursor: 'bar',
																	customTooltip: (tipProps) => (
																		<BreakdownBarTooltip {...tipProps} unit="%" />
																	),
																})}
															/>
															<Bar
																dataKey="normMerPct"
																name="Norm MER %"
																fill={chart.primary}
																radius={BAR_RADIUS.vertical}
																{...ANIMATION_PROPS}
															/>
															<Bar
																dataKey="fmtMerPct"
																name="Fmt MER %"
																fill={chart.purple}
																radius={BAR_RADIUS.vertical}
																{...ANIMATION_PROPS}
															/>
															<Bar
																dataKey="entityFnrPct"
																name="Entity FNR %"
																fill={chart.teal}
																radius={BAR_RADIUS.vertical}
																{...ANIMATION_PROPS}
															/>
															<Bar
																dataKey="tail3MissPct"
																name="Tail-3 Miss %"
																fill={chart.gold}
																radius={BAR_RADIUS.vertical}
																{...ANIMATION_PROPS}
															/>
														</BarChart>
													)}
												</ResponsiveContainer>
											</ChartFrame>
										</div>
									</div>

									<div className="flex flex-wrap items-center gap-2 border-t border-basalt-border/60 pt-3">
										{leaderboardRows.map((row) => (
											<button
												key={row.runId}
												type="button"
												onClick={() => {
													setInspectRunId(row.runId)
													setTab('replay')
												}}
												className="inline-flex items-center gap-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-control px-2.5 py-1.5 text-left transition-colors hover:bg-basalt-hover"
											>
												<RunBadge runId={row.runId} startedAt={row.startedAt} showTime />
												<ModelLabel providerId={row.providerId} size="sm" />
												<MerBadge pct={row.merPct} />
												{row.isParetoOptimal ? (
													<InfoBadge
														tone="success"
														variant="soft"
														dot
														tooltip={describeParetoTooltip()}
													>
														Pareto
													</InfoBadge>
												) : null}
											</button>
										))}
									</div>
								</>
							) : (
								<LayerCard.Empty title={`No ${trackMode} runs`} />
							)}
						</LayerCard.Body>
					</LayerCard>

					<LayerCard className="w-full">
						<LayerCard.Header divided>
							<div className="flex items-center gap-2">
								<LayerCard.Title>Runs</LayerCard.Title>
								<CountPill count={leaderboardRows.length} />
							</div>
						</LayerCard.Header>
						<DataTable
							edge="attached"
							data={leaderboardRows}
							columns={leaderboardCols}
							pageSize={leaderboardRows.length > 10 ? 10 : undefined}
							density="compact"
							getRowId={(r) => r.runId}
							aria-label="Track leaderboard"
						/>
					</LayerCard>
				</TabsContent>

				<TabsContent value="detail" className="space-y-basalt-layout pt-3">
					<RunDetailPanel
						key={inspectRunId || 'none'}
						runs={runs}
						selectedRun={inspectRunSummary}
						runSamples={runSamples}
						loadingSamples={loadingSamples}
						onSelectRun={setInspectRunId}
						onReplayCase={(sampleId) => {
							setInspectSampleId(sampleId)
							setTab('replay')
						}}
						onCompareWith={(baseId, candId) => {
							setBaselineRunId(baseId)
							setCandidateRunId(candId)
							setTab('compare')
						}}
						onOpenBadCases={onOpenBadCases}
						onOpenAiEval={onOpenAiEval}
					/>
				</TabsContent>

				<TabsContent value="compare" className="space-y-basalt-layout pt-3">
					<div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
						<Field label="Baseline">
							<Select value={baselineRunId} onValueChange={setBaselineRunId}>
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
							}}
							className="justify-self-center"
						>
							<ArrowLeftRight className="size-4" />
						</Button>
						<Field label="Candidate">
							<Select value={candidateRunId} onValueChange={setCandidateRunId}>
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

					{compareResult ? (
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
											? 'Comparability Guard: PASS'
											: (compareResult.guard.hardBlocks[0] ?? 'Not Comparable')}
									</InfoBadge>
									{compareResult.guard.disclosures.map((d) => (
										<InfoTooltip key={d} tooltip={describeDisclosureTooltip(d)}>
											<TagBadge name={d} size="sm" />
										</InfoTooltip>
									))}
								</div>
								<div className="flex items-center gap-1.5">
									<Button
										type="button"
										size="sm"
										variant="ghost"
										onClick={() => {
											setInspectRunId(baselineRunId)
											setTab('detail')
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
												{compareResult.overall.verdict.replace(/_/g, ' ').toUpperCase()}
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
													size="sm"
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
													size="sm"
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
									<Select value={inspectRunId} onValueChange={setInspectRunId}>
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
									size="sm"
									variant="outline"
									className="shrink-0"
									onClick={() => setTab('detail')}
								>
									Run Detail
								</Button>
							) : null}
						</div>
						<div className="flex items-end gap-2">
							<div className="min-w-0 flex-1">
								<Field label="Case">
									<Select value={inspectSampleId} onValueChange={setInspectSampleId}>
										<SelectTrigger className="[&>span]:truncate">
											<SelectValue placeholder="Select case" />
										</SelectTrigger>
										<SelectContent>
											{runSamples.map(({ sample, score }) => (
												<SelectItem key={sample.sampleId} value={sample.sampleId}>
													{sample.sampleId} · {sample.tags.slice} ·{' '}
													{score.normErrorRate !== null
														? `${(score.normErrorRate * 100).toFixed(1)}%`
														: score.falseEmission
															? 'FALSE_EMISSION'
															: 'NON_SPEECH'}
												</SelectItem>
											))}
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
										if (prev) setInspectSampleId(prev.sample.sampleId)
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
										if (next) setInspectSampleId(next.sample.sampleId)
									}}
								>
									<ChevronRight className="size-4" />
								</Button>
							</div>
						</div>
					</div>

					{activeDetail && inspectRunMeta ? (
						<div className="space-y-basalt-layout">
							<LayerCard>
								<LayerCard.Header divided>
									<div className="min-w-0">
										<LayerCard.Title className="flex flex-wrap items-center gap-2">
											<RunBadge runId={inspectRunMeta.runId} />
											<Code className="text-basalt-md">{activeDetail.sample.sampleId}</Code>
											<InfoTooltip tooltip={describeSliceTooltip(activeDetail.sample.tags.slice)}>
												<TagBadge name={activeDetail.sample.tags.slice} size="sm" />
											</InfoTooltip>
											<InfoBadge
												tone="neutral"
												variant="outline"
												tooltip={describeLanguageTooltip(
													activeDetail.sample.groundTruth.language,
													activeDetail.sample.groundTruth.isNonSpeechFixture,
												)}
											>
												{activeDetail.sample.groundTruth.language}
											</InfoBadge>
											<MerBadge rate={activeDetail.score.normErrorRate} prefix="Norm" />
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
												size="sm"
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
														{streamTimeline.lastEventType}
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
