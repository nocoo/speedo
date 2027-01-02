import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import {
	cartesianAxisProps,
	chart,
	ChartFrame,
	ChartLegend,
	ChartTooltip,
	ChartTooltipDivider,
	chartTooltipProps,
	ChartTooltipRow,
	GRID_PROPS,
} from '@nocoo/basalt/components/chart'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Empty } from '@nocoo/basalt/components/empty'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { Switch } from '@nocoo/basalt/components/switch'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import type {
	DeploymentLocation,
	TtsAbVoteRecord,
	TtsDatasetCatalogEntry,
	TtsProviderDescriptor,
	TtsRunSummaryItem,
} from '@speedo/shared'
import { useId, useMemo, useState } from 'react'
import {
	CartesianGrid,
	ResponsiveContainer,
	Scatter,
	ScatterChart,
	Tooltip,
	XAxis,
	YAxis,
	ZAxis,
} from 'recharts'

import { FrontierScatterNode } from '../components/FrontierScatterNode.tsx'
import { CountPill, InfoBadge, MerBadge, RunBadge } from '../components/MetricBadges.tsx'
import { ModelChip } from '../components/ModelChip.tsx'
import { ScrollableControl } from '../components/ScrollableControl.tsx'
import { SearchInput } from '../components/SearchInput.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { SuiteLabel } from '../components/SuiteChip.tsx'
import { VendorLogo } from '../components/VendorLogo.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import { useTtsAbVotes } from '../services/use-tts-hooks.ts'
import { formatLocationLabel } from '../viewmodels/badge-format.state.ts'
import { formatRunTimestamp, getRunSwatch } from '../viewmodels/run-identity.state.ts'
import { computeBradleyTerryElo } from '../viewmodels/tts-ab-elo.state.ts'
import {
	buildTtsLeaderboardRows,
	buildTtsParetoPoints,
	formatTtsDefectRate,
	getTtsDefectTone,
	type TtsLeaderboardRow,
	type TtsParetoPoint,
} from '../viewmodels/tts-leaderboard.state.ts'

export function TtsLeaderboardView({
	datasets,
	providers,
	runs,
	excludedRunIds,
	abVotesCount,
	onOpenRunDetail,
	onOpenBlindAb,
}: {
	datasets: readonly TtsDatasetCatalogEntry[]
	providers: readonly TtsProviderDescriptor[]
	runs: readonly TtsRunSummaryItem[]
	excludedRunIds: readonly string[]
	abVotesCount: number
	onOpenRunDetail: (runId: string) => void
	onOpenBlindAb: (baselineRunId?: string, candidateRunId?: string) => void
}) {
	const excludedSwitchId = useId()
	const { locale, t } = useI18n()
	const [datasetId, setDatasetId] = useState<string>('all')
	const [location, setLocation] = useState<DeploymentLocation | 'all'>('all')
	const [search, setSearch] = useState('')
	const [includeExcluded, setIncludeExcluded] = useState(false)
	const [paretoX, setParetoX] = useState<'ttfa' | 'rtf'>('ttfa')
	const [paretoY, setParetoY] = useState<'auto' | 'human' | 'elo'>('auto')
	const [eloSource, setEloSource] = useState<'all' | 'human' | 'audio_llm_pairwise'>('all')

	const { votes } = useTtsAbVotes(datasetId)

	const runLabels = useMemo(() => {
		const map: Record<string, string> = {}
		for (const item of runs) {
			map[item.run.runId] = `${item.run.providerId} (${item.run.voiceId})`
		}
		return map
	}, [runs])

	const eloStandings = useMemo(
		() =>
			computeBradleyTerryElo(votes as TtsAbVoteRecord[], {
				sourceFilter: eloSource,
				runLabels,
				iterations: 400,
			}),
		[votes, eloSource, runLabels],
	)

	const rows = useMemo(
		() =>
			buildTtsLeaderboardRows(
				runs,
				providers,
				eloStandings,
				excludedRunIds,
				{ datasetId, location, search, includeExcluded },
				'autoScore',
				'desc',
			),
		[runs, providers, eloStandings, excludedRunIds, datasetId, location, search, includeExcluded],
	)

	const paretoPoints = useMemo(
		() => buildTtsParetoPoints(rows, paretoX, paretoY),
		[rows, paretoX, paretoY],
	)

	const stats = useMemo(() => {
		const distinctModels = new Set(rows.map((r) => `${r.providerId}::${r.voiceId}`)).size
		const totalHumanRatings = rows.reduce((acc, r) => acc + r.humanRatedCount, 0)
		return {
			evaluatedRuns: rows.length,
			distinctModels,
			totalHumanRatings,
			votesCount: votes.length || abVotesCount,
		}
	}, [rows, votes.length, abVotesCount])

	const columns: DataTableColumn<TtsLeaderboardRow>[] = [
		{
			id: 'model',
			header: t('tts.col.modelVoice'),
			wrap: true,
			accessor: (row) => (
				<div className="space-y-1">
					<div className="flex flex-wrap items-center gap-2">
						<RunBadge
							runId={row.runId}
							providerId={row.providerId}
							startedAt={row.startedAt}
							showTime
							onClick={() => onOpenRunDetail(row.runId)}
						/>
						<InfoBadge
							tone={row.location === 'local' ? 'success' : 'info'}
							variant="soft"
							className="shrink-0"
						>
							{formatLocationLabel(row.location, locale)}
						</InfoBadge>
					</div>
					<div>
						<ModelChip providerId={row.providerId} size="sm" wrap />
					</div>
					<div className="pl-1 font-basalt-mono text-basalt-xs text-basalt-muted-foreground">
						{row.voiceId}
					</div>
					<div className="pl-1 text-basalt-xs text-basalt-muted-foreground">
						<SuiteLabel datasetId={row.datasetId} size="sm" wrap />
					</div>
				</div>
			),
			sortValue: (row) => row.displayName,
		},
		{
			id: 'autoScore',
			header: t('tts.col.autoScore'),
			textAlign: 'end',
			accessor: (row) => (
				<Badge
					tone={
						row.autoScore === null
							? 'neutral'
							: row.autoScore >= 85
								? 'success'
								: row.autoScore >= 70
									? 'warning'
									: 'danger'
					}
					variant="soft"
					className="font-basalt-mono tabular-nums"
				>
					{row.autoScore !== null ? row.autoScore.toFixed(1) : 'N/A'}
				</Badge>
			),
			sortValue: (row) => row.autoScore ?? -1,
		},
		{
			id: 'humanMos',
			header: t('tts.col.humanMos'),
			textAlign: 'end',
			accessor: (row) => (
				<span className="whitespace-nowrap font-basalt-mono text-basalt-xs tabular-nums">
					{row.humanMosMean !== null
						? `${row.humanMosMean.toFixed(2)} (${row.humanRatedCount})`
						: '—'}
				</span>
			),
			sortValue: (row) => row.humanMosMean ?? -1,
		},
		{
			id: 'elo',
			header: t('tts.col.elo'),
			textAlign: 'end',
			accessor: (row) =>
				row.elo !== null ? (
					<div className="whitespace-nowrap font-basalt-mono text-basalt-xs tabular-nums">
						<div className="font-semibold text-basalt-foreground">{row.elo.toFixed(0)}</div>
						<div className="text-basalt-xs text-basalt-muted-foreground">
							[{row.eloCi95Low?.toFixed(0)}–{row.eloCi95High?.toFixed(0)}]
						</div>
					</div>
				) : (
					<span className="text-basalt-xs text-basalt-muted-foreground">—</span>
				),
			sortValue: (row) => row.elo ?? -1,
		},
		{
			id: 'acoustic',
			header: 'MER / Acoustic',
			textAlign: 'end',
			accessor: (row) => (
				<div className="flex flex-col items-end gap-1 font-basalt-mono tabular-nums">
					<MerBadge pct={row.sttNormMerPct} />
					<span className="whitespace-nowrap text-basalt-xs text-basalt-muted-foreground">
						{row.lufsMean !== null
							? `${row.lufsMean.toFixed(1)} ± ${(row.lufsStdLu ?? 0).toFixed(1)}`
							: 'N/A'}{' '}
						· {row.snrP10Db !== null ? `${row.snrP10Db.toFixed(1)}dB` : 'N/A'}
					</span>
				</div>
			),
			sortValue: (row) => row.sttNormMerPct ?? 999,
		},
		{
			id: 'defects',
			header: t('tts.col.defects'),
			accessor: (row) => (
				<div className="grid w-max grid-cols-2 gap-1">
					<InfoBadge
						tone={getTtsDefectTone(row.noisyFloorRatePct)}
						variant="soft"
						className="tabular-nums"
						tooltip={`Noisy Floor Rate: ${formatTtsDefectRate(row.noisyFloorRatePct)}`}
					>
						N {formatTtsDefectRate(row.noisyFloorRatePct)}
					</InfoBadge>
					<InfoBadge
						tone={getTtsDefectTone(row.abnormalPauseRatePct)}
						variant="soft"
						className="tabular-nums"
						tooltip={`Abnormal Pause Rate: ${formatTtsDefectRate(row.abnormalPauseRatePct)}`}
					>
						P {formatTtsDefectRate(row.abnormalPauseRatePct)}
					</InfoBadge>
					<InfoBadge
						tone={getTtsDefectTone(row.timbreShiftRatePct)}
						variant="soft"
						className="tabular-nums"
						tooltip={`Timbre Shift Rate: ${formatTtsDefectRate(row.timbreShiftRatePct)}`}
					>
						T {formatTtsDefectRate(row.timbreShiftRatePct)}
					</InfoBadge>
					<InfoBadge
						tone={getTtsDefectTone(row.edgeSilenceFailRatePct)}
						variant="soft"
						className="tabular-nums"
						tooltip={`Edge Silence Fail Rate: ${formatTtsDefectRate(row.edgeSilenceFailRatePct)}`}
					>
						E {formatTtsDefectRate(row.edgeSilenceFailRatePct)}
					</InfoBadge>
				</div>
			),
			sortValue: (row) => row.totalDefectRatePct ?? 999,
		},
		{
			id: 'actions',
			header: '',
			sortable: false,
			textAlign: 'end',
			accessor: (row) => (
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={() => onOpenRunDetail(row.runId)}
				>
					{t('tts.runs.openBtn')}
				</Button>
			),
		},
	]

	return (
		<div className="space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title={t('nav.tts.leaderboard')}
				description={t('tts.leaderboard.subtitle')}
				actions={
					<Button type="button" onClick={() => onOpenBlindAb(rows[0]?.runId, rows[1]?.runId)}>
						{t('tts.leaderboard.openBlindAb')}
					</Button>
				}
				filters={
					<>
						<Select value={datasetId} onValueChange={setDatasetId}>
							<SelectTrigger className="w-56" aria-label={t('tts.col.suite')}>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">{t('tts.filter.allSuites')}</SelectItem>
								{datasets.map((d) => (
									<SelectItem key={d.datasetId} value={d.datasetId}>
										<SuiteLabel datasetId={d.datasetId} size="sm" />
									</SelectItem>
								))}
							</SelectContent>
						</Select>

						<ScrollableControl>
							<ToggleGroup
								type="single"
								value={location}
								onValueChange={(v) => {
									if (v === 'all' || v === 'local' || v === 'cloud') setLocation(v)
								}}
							>
								<ToggleGroupItem value="all">{t('tts.filter.allLocations')}</ToggleGroupItem>
								<ToggleGroupItem value="local">{t('tts.location.local')}</ToggleGroupItem>
								<ToggleGroupItem value="cloud">{t('tts.location.cloud')}</ToggleGroupItem>
							</ToggleGroup>
						</ScrollableControl>

						<SearchInput
							value={search}
							onValueChange={setSearch}
							placeholder={t('search.placeholder')}
							className="w-full sm:w-48"
						/>

						<div className="flex items-center gap-2 text-xs text-basalt-muted-foreground">
							<Switch
								id={excludedSwitchId}
								size="sm"
								checked={includeExcluded}
								onCheckedChange={setIncludeExcluded}
							/>
							<label htmlFor={excludedSwitchId} className="cursor-pointer">
								{t('tts.leaderboard.showExcluded')}
							</label>
						</div>
					</>
				}
			/>

			<StatGrid columns={4}>
				<StatCard label={t('tts.leaderboard.stat.runs')} value={stats.evaluatedRuns} />
				<StatCard label={t('tts.leaderboard.stat.models')} value={stats.distinctModels} />
				<StatCard label={t('tts.leaderboard.stat.humanRatings')} value={stats.totalHumanRatings} />
				<StatCard label={t('tts.leaderboard.stat.abVotes')} value={stats.votesCount} />
			</StatGrid>

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex items-center gap-2">
						<span className="font-semibold text-basalt-foreground">
							{t('tts.leaderboard.paretoTitle')}
						</span>
						<CountPill count={paretoPoints.length} />
					</div>
					<div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
						<ToggleGroup
							type="single"
							value={paretoX}
							onValueChange={(v) => {
								if (v === 'ttfa' || v === 'rtf') setParetoX(v)
							}}
						>
							<ToggleGroupItem value="ttfa">TTFA (ms)</ToggleGroupItem>
							<ToggleGroupItem value="rtf">RTF</ToggleGroupItem>
						</ToggleGroup>
						<ScrollableControl>
							<ToggleGroup
								type="single"
								value={paretoY}
								onValueChange={(v) => {
									if (v === 'auto' || v === 'human' || v === 'elo') setParetoY(v)
								}}
							>
								<ToggleGroupItem value="auto">{t('tts.col.autoScore')}</ToggleGroupItem>
								<ToggleGroupItem value="human">{t('tts.col.humanMos')}</ToggleGroupItem>
								<ToggleGroupItem value="elo">{t('tts.col.elo')}</ToggleGroupItem>
							</ToggleGroup>
						</ScrollableControl>
					</div>
				</LayerCard.Header>
				{paretoPoints.length === 0 ? (
					<LayerCard.Empty title={t('tts.leaderboard.emptyPareto')} />
				) : (
					<LayerCard.Body>
						<ChartFrame
							ariaLabel={t('tts.leaderboard.paretoTitle')}
							size="h-80 w-full"
							legend={
								<ChartLegend
									items={[
										{ key: 'pareto', label: 'Pareto Frontier', color: chart.jade },
										{ key: 'swatch', label: '12-Hue Run Swatch', color: chart.primary },
									]}
								/>
							}
						>
							<ResponsiveContainer width="100%" height="100%">
								<ScatterChart margin={{ top: 18, right: 24, bottom: 16, left: 10 }}>
									<CartesianGrid {...GRID_PROPS} />
									<XAxis
										type="number"
										dataKey="x"
										name={paretoX === 'ttfa' ? 'TTFA ms' : 'RTF'}
										padding={{ left: 30, right: 38 }}
										tickMargin={6}
										tickFormatter={(v: number) =>
											paretoX === 'ttfa' ? `${Math.round(v)}ms` : Number(v.toFixed(2)).toString()
										}
										{...cartesianAxisProps()}
									/>
									<YAxis
										type="number"
										dataKey="y"
										name={paretoY}
										padding={{ top: 28, bottom: 24 }}
										tickMargin={6}
										tickFormatter={(v: number) =>
											paretoY === 'human' ? v.toFixed(1) : `${Math.round(v)}`
										}
										{...cartesianAxisProps()}
									/>
									<ZAxis range={[220, 220]} />
									<Tooltip
										{...chartTooltipProps({
											cursor: 'line',
											customTooltip: ({ active, payload }) => {
												if (!active) return null
												const pt = (payload?.[0] as { payload?: TtsParetoPoint } | undefined)
													?.payload
												if (!pt) return null
												const swatch = getRunSwatch(pt.runId)
												return (
													<ChartTooltip style={{ maxWidth: '20rem', minWidth: '15.5rem' }}>
														<div className="mb-2 flex items-center justify-between gap-2">
															<span className="inline-flex min-w-0 items-center gap-2 text-basalt-sm font-semibold text-basalt-popover-foreground">
																<span
																	aria-hidden="true"
																	className="inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 bg-basalt-card"
																	style={{ borderColor: swatch.cssColor }}
																>
																	<VendorLogo
																		vendorId={pt.vendorId}
																		vendorName={pt.vendorName}
																		size={13}
																	/>
																</span>
																<span className="truncate">{pt.label}</span>
															</span>
															<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground tabular-nums">
																{formatRunTimestamp(pt.startedAt, pt.runId)}
															</span>
														</div>
														<div className="mb-2 flex items-center gap-2 text-basalt-xs text-basalt-muted-foreground">
															<SuiteLabel datasetId={pt.datasetId} size="sm" />
														</div>
														<ChartTooltipDivider />
														<div className="mt-2 space-y-1">
															<ChartTooltipRow
																label={paretoX === 'ttfa' ? 'TTFA P50' : 'RTF P50'}
																value={
																	paretoX === 'ttfa' ? `${Math.round(pt.x)} ms` : pt.x.toFixed(2)
																}
																color={chart.amber}
															/>
															<ChartTooltipRow
																label={paretoY}
																value={pt.y.toFixed(1)}
																color={chart.primary}
															/>
															{pt.sttNormMerPct !== null ? (
																<ChartTooltipRow
																	label="STT MER"
																	value={`${pt.sttNormMerPct.toFixed(2)}%`}
																	color={chart.teal}
																/>
															) : null}
															{pt.lufsMean !== null ? (
																<ChartTooltipRow
																	label="LUFS"
																	value={pt.lufsMean.toFixed(1)}
																	hideIndicator
																/>
															) : null}
															{pt.snrP10Db !== null ? (
																<ChartTooltipRow
																	label="SNR P10"
																	value={`${pt.snrP10Db.toFixed(1)} dB`}
																	hideIndicator
																/>
															) : null}
															{pt.paretoOptimal ? (
																<ChartTooltipRow
																	label="Frontier"
																	value="Optimal"
																	color={chart.jade}
																/>
															) : null}
														</div>
													</ChartTooltip>
												)
											},
										})}
									/>
									<Scatter
										data={paretoPoints}
										isAnimationActive={false}
										shape={(props: { cx?: number; cy?: number; payload?: TtsParetoPoint }) => {
											if (
												typeof props.cx !== 'number' ||
												typeof props.cy !== 'number' ||
												!props.payload
											) {
												return <g />
											}
											const pt = props.payload
											return (
												<FrontierScatterNode
													cx={props.cx}
													cy={props.cy}
													runId={pt.runId}
													vendorId={pt.vendorId}
													vendorName={pt.vendorName}
													color={getRunSwatch(pt.runId).cssColor}
													radius={17}
													optimal={pt.paretoOptimal}
													uidPrefix="tts-frontier"
													onClick={() => onOpenRunDetail(pt.runId)}
												/>
											)
										}}
									/>
								</ScatterChart>
							</ResponsiveContainer>
						</ChartFrame>
					</LayerCard.Body>
				)}
			</LayerCard>

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex items-center gap-2">
						<span className="font-semibold text-basalt-foreground">
							{t('tts.leaderboard.tableTitle')}
						</span>
						<CountPill count={rows.length} />
					</div>
					<ScrollableControl>
						<ToggleGroup
							type="single"
							value={eloSource}
							onValueChange={(v) => {
								if (v === 'all' || v === 'human' || v === 'audio_llm_pairwise') setEloSource(v)
							}}
						>
							<ToggleGroupItem value="all">{t('tts.ab.sourceAll')}</ToggleGroupItem>
							<ToggleGroupItem value="human">{t('tts.ab.sourceHuman')}</ToggleGroupItem>
							<ToggleGroupItem value="audio_llm_pairwise">{t('tts.ab.sourceLlm')}</ToggleGroupItem>
						</ToggleGroup>
					</ScrollableControl>
				</LayerCard.Header>
				<DataTable
					data={rows}
					columns={columns}
					density="compact"
					getRowId={(r) => r.runId}
					empty={<Empty title={t('tts.leaderboard.emptyRuns')} size="sm" />}
				/>
			</LayerCard>
		</div>
	)
}
