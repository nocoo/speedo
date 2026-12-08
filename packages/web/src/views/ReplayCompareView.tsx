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
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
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
				<div className="space-y-0.5">
					<div className="flex items-center gap-1.5 font-medium text-xs">
						<span>{row.providerId}</span>
						{row.isParetoOptimal ? (
							<Badge tone="success" variant="soft">
								Pareto
							</Badge>
						) : null}
					</div>
					<div className="font-mono text-[11px] text-basalt-muted-foreground">{row.runId}</div>
				</div>
			),
		},
		{
			id: 'mer',
			header: metricTrack === 'formatted' ? 'Fmt MER' : 'Norm MER',
			textAlign: 'end',
			accessor: (row) => (
				<span className="font-semibold tabular-nums">
					{row.merPct !== null ? `${row.merPct.toFixed(2)}%` : 'N/A'}
				</span>
			),
			sortValue: (row) => row.merPct ?? 999,
		},
		{
			id: 'dual',
			header: 'Norm / Fmt',
			textAlign: 'end',
			accessor: (row) => (
				<span className="text-xs tabular-nums">
					{row.normMerPct !== null ? `${row.normMerPct.toFixed(2)}%` : '—'} /{' '}
					{row.fmtMerPct !== null ? `${row.fmtMerPct.toFixed(2)}%` : '—'}
				</span>
			),
		},
		{
			id: 'perf',
			header: trackMode === 'streaming' ? 'TTFT P50 / Stable P90' : 'Throughput RTFx',
			textAlign: 'end',
			accessor: (row) =>
				trackMode === 'streaming' ? (
					<span className="text-xs tabular-nums">
						{row.ttftP50Ms !== null ? `${Math.round(row.ttftP50Ms)}ms` : '—'} /{' '}
						{row.stableLatencyP90Ms !== null ? `${Math.round(row.stableLatencyP90Ms)}ms` : '—'}
					</span>
				) : (
					<span className="text-xs tabular-nums">
						{row.rtfxThroughput !== null ? `${row.rtfxThroughput.toFixed(1)}x` : '—'}
					</span>
				),
		},
		{
			id: 'redline',
			header: 'Redlines',
			accessor: (row) => (
				<Badge tone={row.redline.passed ? 'success' : 'danger'} variant="soft">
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
			accessor: (o) => <span className="font-mono text-xs">{o.sampleId}</span>,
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
				<span className="tabular-nums text-xs">{(o.baselineErr * 100).toFixed(1)}%</span>
			),
		},
		{
			id: 'cand',
			header: 'Candidate',
			textAlign: 'end',
			accessor: (o) => (
				<span className="tabular-nums text-xs">{(o.candidateErr * 100).toFixed(1)}%</span>
			),
		},
		{
			id: 'verdict',
			header: 'Verdict',
			accessor: (o) => (
				<Badge
					tone={o.verdict === 'win' ? 'success' : o.verdict === 'loss' ? 'danger' : 'neutral'}
					variant="soft"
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
		<div className="space-y-6">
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

				<TabsContent value="compare" className="space-y-6 pt-4">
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

					<div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
						<LayerCard className="xl:col-span-5" padding="md">
							<LayerCard.Header divided>
								<div className="min-w-0 space-y-1">
									<LayerCard.Title>Pareto Efficiency Frontier</LayerCard.Title>
									<LayerCard.Description>
										{trackMode === 'batch'
											? 'X: Decode Cost (ms/audio-sec) vs Y: MER (%)'
											: 'X: Stable Latency P90 (ms) vs Y: MER (%)'}
									</LayerCard.Description>
								</div>
							</LayerCard.Header>
							<LayerCard.Body className="pt-4">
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

						<LayerCard className="xl:col-span-7" padding="md">
							<LayerCard.Header divided>
								<LayerCard.Title>Runs Leaderboard ({leaderboardRows.length})</LayerCard.Title>
							</LayerCard.Header>
							<LayerCard.Body className="pt-3">
								<DataTable
									data={leaderboardRows}
									columns={leaderboardCols}
									pageSize={6}
									density="compact"
									getRowId={(r) => r.runId}
									aria-label="Track leaderboard"
								/>
							</LayerCard.Body>
						</LayerCard>
					</div>

					<SectionRule
						variant="heading"
						title="Head-to-Head Clustered Paired Bootstrap (2,000 resamples)"
					/>

					<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
						<Select value={baselineRunId} onValueChange={setBaselineRunId}>
							<SelectTrigger>
								<SelectValue placeholder="Baseline Run" />
							</SelectTrigger>
							<SelectContent>
								{runs.map((r) => (
									<SelectItem key={r.run.runId} value={r.run.runId}>
										Baseline: {r.run.providerId} ({r.run.mode}) · {r.run.runId}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<Select value={candidateRunId} onValueChange={setCandidateRunId}>
							<SelectTrigger>
								<SelectValue placeholder="Candidate Run" />
							</SelectTrigger>
							<SelectContent>
								{runs.map((r) => (
									<SelectItem key={r.run.runId} value={r.run.runId}>
										Candidate: {r.run.providerId} ({r.run.mode}) · {r.run.runId}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					{compareResult ? (
						<div className="space-y-4">
							<LayerCard padding="md">
								<LayerCard.Body className="flex flex-wrap items-center gap-2">
									<Badge
										tone={compareResult.guard.comparable ? 'success' : 'danger'}
										variant="soft"
									>
										{compareResult.guard.comparable
											? 'Comparability Guard: PASS (Exact Sample Hash Match)'
											: (compareResult.guard.hardBlocks[0] ?? 'Not Comparable')}
									</Badge>
									{compareResult.guard.disclosures.map((d) => (
										<TagBadge key={d} name={d} size="sm" />
									))}
								</LayerCard.Body>
							</LayerCard>

							{compareResult.overall ? (
								<StatGrid columns={4}>
									<StatCard
										label="Δ MER (Candidate − Baseline)"
										value={`${(compareResult.overall.deltaMer * 100).toFixed(2)}%`}
										subtitle={compareResult.overall.verdict}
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
										subtitle="Sample-level exact parity"
									/>
								</StatGrid>
							) : null}

							{sliceCompareData.length > 0 ? (
								<LayerCard padding="md">
									<LayerCard.Header divided>
										<LayerCard.Title>Slice Δ MER Breakdown (%)</LayerCard.Title>
									</LayerCard.Header>
									<LayerCard.Body className="pt-4">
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

							<LayerCard padding="md">
								<LayerCard.Header divided>
									<div className="flex flex-wrap items-center justify-between gap-2">
										<LayerCard.Title>Sample-Level Outcomes</LayerCard.Title>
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
									</div>
								</LayerCard.Header>
								<LayerCard.Body className="pt-3">
									<DataTable
										data={filteredOutcomes}
										columns={outcomeCols}
										pageSize={8}
										density="compact"
										getRowId={(r) => r.sampleId}
										aria-label="Sample diff outcomes"
									/>
								</LayerCard.Body>
							</LayerCard>
						</div>
					) : null}
				</TabsContent>

				<TabsContent value="sentence" className="space-y-6 pt-4">
					<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
						<Select value={inspectRunId} onValueChange={setInspectRunId}>
							<SelectTrigger>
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
						<Select value={inspectSampleId} onValueChange={setInspectSampleId}>
							<SelectTrigger>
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
					</div>

					{activeDetail && inspectRunMeta ? (
						<div className="space-y-6">
							<LayerCard padding="md">
								<LayerCard.Header divided>
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div>
											<LayerCard.Title>{activeDetail.sample.sampleId}</LayerCard.Title>
											<LayerCard.Description>
												{activeDetail.sample.tags.slice} ·{' '}
												{activeDetail.sample.groundTruth.language} · Norm MER:{' '}
												{activeDetail.score.normErrorRate !== null
													? `${(activeDetail.score.normErrorRate * 100).toFixed(2)}%`
													: 'N/A'}{' '}
												· Fmt MER:{' '}
												{activeDetail.score.fmtErrorRate !== null
													? `${(activeDetail.score.fmtErrorRate * 100).toFixed(2)}%`
													: 'N/A'}
											</LayerCard.Description>
										</div>
										<div className="flex items-center gap-2">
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
									</div>
								</LayerCard.Header>
								<LayerCard.Body className="space-y-4 pt-4">
									<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
										<LayerCard.Well outlined className="space-y-1 p-3">
											<div className="text-xs font-medium text-basalt-muted-foreground">
												Reference ({metricTrack === 'formatted' ? 'Formatted' : 'Spoken'})
											</div>
											<p className="text-sm">
												{activeDetail.sample.groundTruth.isNonSpeechFixture
													? '(Non-Speech Fixture)'
													: metricTrack === 'formatted'
														? activeDetail.sample.groundTruth.refFormatted
														: activeDetail.sample.groundTruth.refSpoken}
											</p>
										</LayerCard.Well>
										<LayerCard.Well outlined className="space-y-1 p-3">
											<div className="text-xs font-medium text-basalt-muted-foreground">
												Model Output ({inspectRunMeta.providerId})
											</div>
											<p className="text-sm">
												{metricTrack === 'formatted'
													? activeDetail.score.hypRaw || '(empty)'
													: activeDetail.score.hypNormalized || '(empty)'}
											</p>
										</LayerCard.Well>
									</div>

									<SectionRule
										variant="label"
										title="Interactive Alignment Diff (click any token to play ±1.5s HTTP 206 audio slice)"
									/>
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
								</LayerCard.Body>
							</LayerCard>

							{streamTimeline ? (
								<LayerCard padding="md">
									<LayerCard.Header divided>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div>
												<LayerCard.Title>Streaming Timeline Scrubber</LayerCard.Title>
												<LayerCard.Description>
													Replay saved partials and final hypothesis against MFA word boundaries
												</LayerCard.Description>
											</div>
											<div className="flex items-center gap-2">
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
										</div>
									</LayerCard.Header>
									<LayerCard.Body className="space-y-4 pt-4">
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
										<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-basalt-muted-foreground tabular-nums">
											<span>
												t = {Math.round(streamTimeline.cursorMs)} ms / {streamTimeline.maxOffsetMs}{' '}
												ms
											</span>
											<span>
												Sent Audio: {Math.round(streamTimeline.sentAudioEndMs)}ms · Revisions:{' '}
												{streamTimeline.partialRevisions} · Erased Chars:{' '}
												{streamTimeline.erasedCharsCount}
											</span>
										</div>

										{streamTimeline.activeWords.length > 0 ? (
											<div className="space-y-1.5">
												<div className="text-xs font-medium text-basalt-muted-foreground">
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

										<LayerCard.Well outlined className="space-y-1.5 p-3">
											<div className="flex items-center justify-between text-xs text-basalt-muted-foreground">
												<span>
													Hypothesis Bubble at t = {Math.round(streamTimeline.cursorMs)}ms
												</span>
												{streamTimeline.lastEventType ? (
													<Badge
														tone={
															streamTimeline.lastEventType === 'partial' ? 'warning' : 'success'
														}
														variant="soft"
													>
														{streamTimeline.lastEventType}
													</Badge>
												) : null}
											</div>
											<p className="text-sm font-medium leading-relaxed">
												{streamTimeline.currentText || '(Waiting for first token...)'}
											</p>
										</LayerCard.Well>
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
