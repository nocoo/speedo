import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import {
	ChartFrame,
	ChartLegend,
	GRID_PROPS,
	cartesianAxisProps,
	chartTooltipContentStyle,
	getChartColor,
} from '@nocoo/basalt/components/chart'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Field } from '@nocoo/basalt/components/field'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { PageHeader } from '@nocoo/basalt/components/page-header'
import { SectionRule } from '@nocoo/basalt/components/section-rule'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@nocoo/basalt/components/select'
import { Slider } from '@nocoo/basalt/components/slider'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@nocoo/basalt/components/tabs'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { toast } from '@nocoo/basalt/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { Pause, Play, Sparkles, Square } from '@nocoo/basalt/icons'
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
	ResponsiveContainer,
	Scatter,
	ScatterChart,
	Tooltip,
	XAxis,
	YAxis,
} from 'recharts'
import { AlignmentTokenList } from '../components/DiffTokens.tsx'
import { CountPill, MerBadge, MetricPill } from '../components/MetricBadges.tsx'
import { compareRuns, fetchRunSamples, fetchSampleTrace } from '../services/api-client.ts'
import {
	playFullAudioUrl,
	playWavSliceRange,
	stopAudioPlayback,
} from '../services/audio-clip-player.ts'
import {
	type LeaderboardRow,
	type MetricTrack,
	buildLeaderboardRows,
	filterSampleOutcomes,
	pickDefaultComparablePair,
} from '../viewmodels/leaderboard-compare.state.ts'
import { computeStreamTimelineState } from '../viewmodels/replay-inspector.state.ts'

export function ReplayCompareView({
	runs,
	initialRunId,
	initialCompareRunId,
	initialSampleId,
	onOpenAiEval,
}: {
	runs: readonly RunSummaryItem[]
	initialRunId?: string
	initialCompareRunId?: string
	initialSampleId?: string
	onOpenAiEval: (scope: 'run' | 'group', targetId: string) => void
}) {
	const [tab, setTab] = useState<'compare' | 'sentence'>(initialSampleId ? 'sentence' : 'compare')
	const [trackMode, setTrackMode] = useState<EvalMode>('batch')
	const [metricTrack, setMetricTrack] = useState<MetricTrack>('normalized')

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
	const [inspectSampleId, setInspectSampleId] = useState<string>(initialSampleId ?? '')
	const [tracePayload, setTracePayload] = useState<SampleTracePayload | null>(null)
	const [cursorMs, setCursorMs] = useState<number>(0)
	const [scrubberPlaying, setScrubberPlaying] = useState(false)
	const [playbackRate, setPlaybackRate] = useState<'1' | '2'>('1')
	const [activeSliceLabel, setActiveSliceLabel] = useState<string | null>(null)

	useEffect(() => {
		if (initialRunId) setInspectRunId(initialRunId)
		if (initialSampleId) {
			setInspectSampleId(initialSampleId)
			setTab('sentence')
		}
	}, [initialRunId, initialSampleId])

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

	const leaderboardRows = useMemo(
		() => buildLeaderboardRows({ runs, mode: trackMode, track: metricTrack }),
		[runs, trackMode, metricTrack],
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

	const paretoData = leaderboardRows
		.filter((r) => r.paretoX !== null && r.merPct !== null)
		.map((r) => ({
			name: `${r.providerId} (${r.runId.slice(-6)})`,
			x: r.paretoX ?? 0,
			y: r.merPct ?? 0,
			optimal: r.isParetoOptimal,
		}))

	const sliceCompareData = (compareResult?.bySlice ?? []).map((s) => ({
		slice: s.sliceKey.replace(/^slice:/, ''),
		deltaPct: Number((s.deltaMer * 100).toFixed(2)),
	}))

	const filteredOutcomes = useMemo(
		() => filterSampleOutcomes(compareResult?.sampleOutcomes ?? [], verdictFilter),
		[compareResult, verdictFilter],
	)

	const leaderboardCols: DataTableColumn<LeaderboardRow>[] = [
		{
			id: 'provider',
			header: 'Provider & Run',
			accessor: (row) => (
				<div className="space-y-1">
					<div className="flex items-center gap-1.5">
						<span className="text-basalt-md font-semibold">{row.providerId}</span>
						{row.isParetoOptimal ? (
							<Badge tone="success" variant="soft" dot>
								Pareto
							</Badge>
						) : null}
					</div>
					<div>
						<Code className="text-basalt-xs">{row.runId}</Code>
					</div>
				</div>
			),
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
			id: 'perf',
			header: trackMode === 'streaming' ? 'TTFT / Stable' : 'RTFx',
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
					<div className="flex justify-end">
						<Badge tone="info" variant="outline" className="tabular-nums">
							{row.rtfxThroughput.toFixed(1)}x
						</Badge>
					</div>
				) : (
					<span className="text-basalt-sm text-basalt-muted-foreground">—</span>
				),
		},
		{
			id: 'redline',
			header: 'Redlines',
			accessor: (row) => (
				<Badge
					tone={row.redline.passed ? 'success' : 'danger'}
					variant="soft"
					dot
					className="whitespace-nowrap"
				>
					{row.redline.passed ? 'PASS' : (row.redline.reasons[0] ?? 'FAIL')}
				</Badge>
			),
		},
		{
			id: 'inspect',
			header: 'Replay',
			sortable: false,
			accessor: (row) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() => {
						setInspectRunId(row.runId)
						setTab('sentence')
					}}
				>
					Inspect
				</Button>
			),
		},
	]

	const outcomeCols: DataTableColumn<SampleDiffOutcome>[] = [
		{
			id: 'sampleId',
			header: 'Sample ID',
			accessor: (o) => <Code className="text-basalt-sm">{o.sampleId}</Code>,
		},
		{
			id: 'slice',
			header: 'Slice',
			accessor: (o) => <TagBadge name={o.slice} size="sm" />,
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
				<Badge
					tone={o.verdict === 'win' ? 'success' : o.verdict === 'loss' ? 'danger' : 'neutral'}
					variant="soft"
					dot
					className="tabular-nums"
				>
					{o.verdict.toUpperCase()} ({(o.deltaErr * 100).toFixed(1)}%)
				</Badge>
			),
		},
		{
			id: 'open',
			header: 'Audio Diff',
			sortable: false,
			accessor: (o) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() => {
						setInspectRunId(candidateRunId)
						setInspectSampleId(o.sampleId)
						setTab('sentence')
					}}
				>
					Replay Audio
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

	const inspectRunMeta = runs.find((r) => r.run.runId === inspectRunId)?.run

	return (
		<div className="space-y-basalt-layout">
			<PageHeader
				title="Replay & Compare"
				description="Dual-track Pareto leaderboard, speaker-clustered 95% Paired Bootstrap comparisons, and sentence-by-sentence HTTP 206 audio & streaming timeline replay."
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<ToggleGroup
							type="single"
							value={metricTrack}
							onValueChange={(v) => {
								if (v === 'normalized' || v === 'formatted') setMetricTrack(v)
							}}
						>
							<ToggleGroupItem value="normalized">Normalized MER</ToggleGroupItem>
							<ToggleGroupItem value="formatted">Formatted MER</ToggleGroupItem>
						</ToggleGroup>
						{inspectRunId ? (
							<Button
								type="button"
								size="sm"
								variant="secondary"
								onClick={() => onOpenAiEval('run', inspectRunId)}
							>
								<Sparkles className="mr-1.5 size-3.5" />
								Magpie Judge Run
							</Button>
						) : null}
					</div>
				}
			/>

			<Tabs value={tab} onValueChange={(v) => setTab(v as 'compare' | 'sentence')}>
				<TabsList>
					<TabsTrigger value="compare">Leaderboard & Head-to-Head Compare</TabsTrigger>
					<TabsTrigger value="sentence">Sentence-by-Sentence Replay</TabsTrigger>
				</TabsList>

				<TabsContent value="compare" className="space-y-basalt-layout pt-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<ToggleGroup
							type="single"
							value={trackMode}
							onValueChange={(v) => {
								if (v === 'batch' || v === 'streaming') setTrackMode(v)
							}}
						>
							<ToggleGroupItem value="batch">Batch Track</ToggleGroupItem>
							<ToggleGroupItem value="streaming">Streaming Track</ToggleGroupItem>
						</ToggleGroup>
					</div>

					<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-12">
						<LayerCard className="xl:col-span-4">
							<LayerCard.Header divided>
								<div className="min-w-0 space-y-0.5">
									<LayerCard.Title>Pareto Efficiency Frontier</LayerCard.Title>
									<LayerCard.Description>
										{trackMode === 'batch'
											? 'X: Decode Cost (ms/audio-sec) vs Y: MER (%)'
											: 'X: Stable Latency P90 (ms) vs Y: MER (%)'}
									</LayerCard.Description>
								</div>
							</LayerCard.Header>
							<LayerCard.Body>
								{paretoData.length > 0 ? (
									<ChartFrame
										ariaLabel="Pareto Frontier scatter chart"
										size="md"
										legend={
											<ChartLegend
												items={[{ key: 'runs', label: 'Evaluation Runs', color: getChartColor(0) }]}
											/>
										}
									>
										<ResponsiveContainer width="100%" height="100%">
											<ScatterChart>
												<CartesianGrid {...GRID_PROPS} />
												<XAxis
													type="number"
													dataKey="x"
													name="Latency/Cost"
													{...cartesianAxisProps()}
												/>
												<YAxis type="number" dataKey="y" name="MER %" {...cartesianAxisProps()} />
												<Tooltip contentStyle={chartTooltipContentStyle()} />
												<Scatter name="Runs" data={paretoData} fill={getChartColor(0)} />
											</ScatterChart>
										</ResponsiveContainer>
									</ChartFrame>
								) : (
									<LayerCard.Empty title={`No ${trackMode} runs with MER + latency data yet`} />
								)}
							</LayerCard.Body>
						</LayerCard>

						<LayerCard className="xl:col-span-8">
							<LayerCard.Header divided>
								<div className="flex items-center gap-2">
									<LayerCard.Title>Runs Leaderboard</LayerCard.Title>
									<CountPill count={leaderboardRows.length} />
								</div>
							</LayerCard.Header>
							<DataTable
								edge="attached"
								data={leaderboardRows}
								columns={leaderboardCols}
								pageSize={leaderboardRows.length > 8 ? 8 : undefined}
								density="compact"
								getRowId={(r) => r.runId}
								aria-label="Track leaderboard"
							/>
						</LayerCard>
					</div>

					<SectionRule
						variant="heading"
						title="Head-to-Head Clustered Paired Bootstrap (2,000 resamples)"
					/>

					<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
						<Field label="Baseline Run">
							<Select value={baselineRunId} onValueChange={setBaselineRunId}>
								<SelectTrigger className="[&>span]:truncate">
									<SelectValue placeholder="Baseline Run" />
								</SelectTrigger>
								<SelectContent>
									{runs.map((r) => (
										<SelectItem key={r.run.runId} value={r.run.runId}>
											{r.run.providerId} ({r.run.mode}) · {r.run.runId}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</Field>
						<Field label="Candidate Run">
							<Select value={candidateRunId} onValueChange={setCandidateRunId}>
								<SelectTrigger className="[&>span]:truncate">
									<SelectValue placeholder="Candidate Run" />
								</SelectTrigger>
								<SelectContent>
									{runs.map((r) => (
										<SelectItem key={r.run.runId} value={r.run.runId}>
											{r.run.providerId} ({r.run.mode}) · {r.run.runId}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</Field>
					</div>

					{compareResult ? (
						<div className="space-y-basalt-layout">
							<div className="flex flex-wrap items-center gap-2">
								<Badge
									tone={compareResult.guard.comparable ? 'success' : 'danger'}
									variant="soft"
									dot
								>
									{compareResult.guard.comparable
										? 'Comparability Guard: PASS (Exact Sample Hash Match)'
										: (compareResult.guard.hardBlocks[0] ?? 'Not Comparable')}
								</Badge>
								{compareResult.guard.disclosures.map((d) => (
									<TagBadge key={d} name={d} size="sm" />
								))}
							</div>

							{compareResult.overall ? (
								<StatGrid columns={4}>
									<StatCard
										label="Δ MER (Candidate − Baseline)"
										value={`${(compareResult.overall.deltaMer * 100).toFixed(2)}%`}
										trendContent={
											<Badge
												tone={
													compareResult.overall.verdict === 'statistically_better'
														? 'success'
														: compareResult.overall.verdict === 'statistically_worse'
															? 'danger'
															: 'neutral'
												}
												variant="soft"
												dot
											>
												{compareResult.overall.verdict.replace(/_/g, ' ').toUpperCase()}
											</Badge>
										}
									/>
									<StatCard
										label="95% Paired Bootstrap CI"
										value={`[${(compareResult.overall.ci95Low * 100).toFixed(2)}%, ${(compareResult.overall.ci95High * 100).toFixed(2)}%]`}
										subtitle={`${compareResult.overall.clusterCount} speaker clusters`}
									/>
									<StatCard
										label="One-Sided p-Value"
										value={compareResult.overall.pValueOneSided.toFixed(4)}
										subtitle="2,000 speaker-clustered resamples"
									/>
									<StatCard
										label="Win / Tie / Loss"
										value={`${compareResult.summary.wins} / ${compareResult.summary.ties} / ${compareResult.summary.losses}`}
										trendContent={
											<div className="flex items-center gap-1.5">
												<Badge tone="success" variant="soft" className="tabular-nums">
													{compareResult.summary.wins}W
												</Badge>
												<Badge tone="neutral" variant="soft" className="tabular-nums">
													{compareResult.summary.ties}T
												</Badge>
												<Badge tone="danger" variant="soft" className="tabular-nums">
													{compareResult.summary.losses}L
												</Badge>
											</div>
										}
									/>
								</StatGrid>
							) : null}

							{sliceCompareData.length > 0 ? (
								<LayerCard>
									<LayerCard.Header divided>
										<LayerCard.Title>Slice Δ MER Breakdown (%)</LayerCard.Title>
									</LayerCard.Header>
									<LayerCard.Body>
										<ChartFrame ariaLabel="Slice Delta MER Chart" size="sm">
											<ResponsiveContainer width="100%" height="100%">
												<BarChart data={sliceCompareData}>
													<CartesianGrid {...GRID_PROPS} />
													<XAxis dataKey="slice" {...cartesianAxisProps()} />
													<YAxis {...cartesianAxisProps()} />
													<Tooltip contentStyle={chartTooltipContentStyle()} />
													<Bar dataKey="deltaPct" fill={getChartColor(1)} />
												</BarChart>
											</ResponsiveContainer>
										</ChartFrame>
									</LayerCard.Body>
								</LayerCard>
							) : null}

							<LayerCard>
								<LayerCard.Header divided>
									<div className="flex items-center gap-2">
										<LayerCard.Title>Sample-Level Outcomes</LayerCard.Title>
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
									aria-label="Sample diff outcomes"
								/>
							</LayerCard>
						</div>
					) : null}
				</TabsContent>

				<TabsContent value="sentence" className="space-y-basalt-layout pt-3">
					<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
						<Field label="Eval Run">
							<Select value={inspectRunId} onValueChange={setInspectRunId}>
								<SelectTrigger className="[&>span]:truncate">
									<SelectValue placeholder="Select Eval Run" />
								</SelectTrigger>
								<SelectContent>
									{runs.map((r) => (
										<SelectItem key={r.run.runId} value={r.run.runId}>
											{r.run.providerId} ({r.run.mode}) · {r.run.runId}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</Field>
						<Field label="Sample">
							<Select value={inspectSampleId} onValueChange={setInspectSampleId}>
								<SelectTrigger className="[&>span]:truncate">
									<SelectValue placeholder="Select Sample" />
								</SelectTrigger>
								<SelectContent>
									{runSamples.map(({ sample, score }) => (
										<SelectItem key={sample.sampleId} value={sample.sampleId}>
											{sample.sampleId} · {sample.tags.slice} ·{' '}
											{score.normErrorRate !== null
												? `norm ${(score.normErrorRate * 100).toFixed(1)}%`
												: score.falseEmission
													? 'FALSE_EMISSION'
													: 'NON_SPEECH'}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</Field>
					</div>

					{activeDetail && inspectRunMeta ? (
						<div className="space-y-basalt-layout">
							<LayerCard>
								<LayerCard.Header divided>
									<div className="min-w-0 space-y-1">
										<LayerCard.Title className="flex flex-wrap items-center gap-2">
											<Code className="text-basalt-md">{activeDetail.sample.sampleId}</Code>
											<TagBadge name={activeDetail.sample.tags.slice} size="sm" />
											<Badge tone="neutral" variant="outline">
												{activeDetail.sample.groundTruth.language}
											</Badge>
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
											Play Full Audio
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
											<div className="text-basalt-sm font-medium text-basalt-muted-foreground">
												Reference ({metricTrack === 'formatted' ? 'Formatted' : 'Spoken'})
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
											<div className="text-basalt-sm font-medium text-basalt-muted-foreground">
												Model Output ({inspectRunMeta.providerId})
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
												Interactive Alignment Diff
											</span>
											<span className="text-basalt-sm text-basalt-muted-foreground">
												Click any token to play ±1.5s HTTP 206 audio slice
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
										<div className="min-w-0 space-y-0.5">
											<LayerCard.Title>Streaming Timeline Scrubber</LayerCard.Title>
											<LayerCard.Description>
												Replay saved partials and final hypothesis against MFA word boundaries
											</LayerCard.Description>
										</div>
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
												label="Cursor"
												value={`${Math.round(streamTimeline.cursorMs)} / ${streamTimeline.maxOffsetMs} ms`}
												tone="info"
											/>
											<div className="flex flex-wrap items-center gap-1.5">
												<MetricPill
													label="Sent Audio"
													value={`${Math.round(streamTimeline.sentAudioEndMs)}ms`}
												/>
												<MetricPill label="Revisions" value={streamTimeline.partialRevisions} />
												<MetricPill label="Erased Chars" value={streamTimeline.erasedCharsCount} />
											</div>
										</div>

										{streamTimeline.activeWords.length > 0 ? (
											<div className="space-y-2">
												<div className="text-basalt-sm font-medium text-basalt-muted-foreground">
													MFA Ground-Truth Timeline
												</div>
												<div className="flex flex-wrap gap-1.5">
													{streamTimeline.activeWords.map((w, idx) => (
														<Badge
															key={`${w.unit}-${idx}`}
															tone={w.current ? 'info' : w.spoken ? 'success' : 'neutral'}
															variant={w.current ? 'solid' : 'soft'}
														>
															{w.unit}
														</Badge>
													))}
												</div>
											</div>
										) : null}

										<div className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5">
											<div className="flex items-center justify-between gap-2">
												<span className="text-basalt-sm font-medium text-basalt-muted-foreground">
													Hypothesis Bubble at t = {Math.round(streamTimeline.cursorMs)}ms
												</span>
												{streamTimeline.lastEventType ? (
													<Badge
														tone={
															streamTimeline.lastEventType === 'partial' ? 'warning' : 'success'
														}
														variant="soft"
														dot
													>
														{streamTimeline.lastEventType}
													</Badge>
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
							<LayerCard.Empty title="Select a run and sample to inspect" />
						</LayerCard>
					)}
				</TabsContent>
			</Tabs>
		</div>
	)
}
