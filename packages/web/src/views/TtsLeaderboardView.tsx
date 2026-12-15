import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import {
	ChartFrame,
	ChartTooltip,
	ChartTooltipDivider,
	ChartTooltipRow,
	GRID_PROPS,
	cartesianAxisProps,
	chart,
	chartTooltipProps,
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
import { CountPill } from '../components/MetricBadges.tsx'
import { SearchInput } from '../components/SearchInput.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { VendorLogo } from '../components/VendorLogo.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import { useTtsAbVotes } from '../services/use-tts-hooks.ts'
import { computeBradleyTerryElo } from '../viewmodels/tts-ab-elo.state.ts'
import {
	type TtsLeaderboardRow,
	type TtsParetoPoint,
	buildTtsLeaderboardRows,
	buildTtsParetoPoints,
	formatTtsDefectRate,
	getTtsDefectTone,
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
	const { t } = useI18n()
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
			accessor: (row) => (
				<div className="flex max-w-[190px] items-center gap-2">
					<VendorLogo vendorId={row.vendorId} vendorName={row.displayName} size={18} />
					<div className="min-w-0">
						<div className="flex items-center gap-1.5">
							<span className="truncate font-semibold text-basalt-foreground">
								{row.displayName}
							</span>
							<Badge
								tone={row.location === 'local' ? 'success' : 'info'}
								variant="soft"
								className="shrink-0 text-[10px]"
							>
								{row.location}
							</Badge>
						</div>
						<div className="truncate font-basalt-mono text-xs text-basalt-muted-foreground">
							{row.voiceId} · {row.datasetId}
						</div>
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
				<span className="whitespace-nowrap font-basalt-mono text-xs tabular-nums">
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
					<div className="whitespace-nowrap font-basalt-mono text-xs tabular-nums">
						<span className="font-semibold text-basalt-foreground">{row.elo.toFixed(0)}</span>{' '}
						<span className="text-[10px] text-basalt-muted-foreground">
							[{row.eloCi95Low?.toFixed(0)}–{row.eloCi95High?.toFixed(0)}]
						</span>
					</div>
				) : (
					<span className="text-xs text-basalt-muted-foreground">—</span>
				),
			sortValue: (row) => row.elo ?? -1,
		},
		{
			id: 'sttMer',
			header: 'STT MER',
			textAlign: 'end',
			accessor: (row) => (
				<span className="whitespace-nowrap font-basalt-mono text-xs tabular-nums">
					{row.sttNormMerPct !== null ? `${row.sttNormMerPct.toFixed(2)}%` : 'N/A'}
				</span>
			),
			sortValue: (row) => row.sttNormMerPct ?? 999,
		},
		{
			id: 'lufs',
			header: 'LUFS ± σ',
			textAlign: 'end',
			accessor: (row) => (
				<span className="whitespace-nowrap font-basalt-mono text-xs tabular-nums">
					{row.lufsMean !== null
						? `${row.lufsMean.toFixed(1)} ± ${(row.lufsStdLu ?? 0).toFixed(1)}`
						: 'N/A'}
				</span>
			),
			sortValue: (row) => row.lufsMean ?? -99,
		},
		{
			id: 'snr',
			header: 'SNR P10',
			textAlign: 'end',
			accessor: (row) => (
				<span className="whitespace-nowrap font-basalt-mono text-xs tabular-nums">
					{row.snrP10Db !== null ? `${row.snrP10Db.toFixed(1)} dB` : 'N/A'}
				</span>
			),
			sortValue: (row) => row.snrP10Db ?? -99,
		},
		{
			id: 'defects',
			header: t('tts.col.defects'),
			accessor: (row) => (
				<div className="grid w-max grid-cols-2 gap-1">
					<Badge
						tone={getTtsDefectTone(row.noisyFloorRatePct)}
						variant="soft"
						className="text-[10px] tabular-nums"
					>
						N {formatTtsDefectRate(row.noisyFloorRatePct)}
					</Badge>
					<Badge
						tone={getTtsDefectTone(row.abnormalPauseRatePct)}
						variant="soft"
						className="text-[10px] tabular-nums"
					>
						P {formatTtsDefectRate(row.abnormalPauseRatePct)}
					</Badge>
					<Badge
						tone={getTtsDefectTone(row.timbreShiftRatePct)}
						variant="soft"
						className="text-[10px] tabular-nums"
					>
						T {formatTtsDefectRate(row.timbreShiftRatePct)}
					</Badge>
					<Badge
						tone={getTtsDefectTone(row.edgeSilenceFailRatePct)}
						variant="soft"
						className="text-[10px] tabular-nums"
					>
						E {formatTtsDefectRate(row.edgeSilenceFailRatePct)}
					</Badge>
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
										{d.name}
									</SelectItem>
								))}
							</SelectContent>
						</Select>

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

						<SearchInput
							value={search}
							onValueChange={setSearch}
							placeholder={t('search.placeholder')}
							className="w-48"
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
					<div className="flex flex-wrap items-center gap-2">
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
					</div>
				</LayerCard.Header>
				<LayerCard.Body>
					{paretoPoints.length === 0 ? (
						<Empty title={t('tts.leaderboard.emptyPareto')} size="sm" />
					) : (
						<ChartFrame ariaLabel={t('tts.leaderboard.paretoTitle')} size="lg">
							<ResponsiveContainer width="100%" height="100%">
								<ScatterChart margin={{ top: 16, right: 20, bottom: 16, left: 8 }}>
									<CartesianGrid {...GRID_PROPS} />
									<XAxis
										type="number"
										dataKey="x"
										name={paretoX === 'ttfa' ? 'TTFA ms' : 'RTF'}
										{...cartesianAxisProps}
									/>
									<YAxis type="number" dataKey="y" name={paretoY} {...cartesianAxisProps} />
									<ZAxis range={[90, 90]} />
									<Tooltip
										{...chartTooltipProps}
										content={({ active, payload }) => {
											if (!active || !payload?.[0]) return null
											const pt = payload[0].payload as TtsParetoPoint
											return (
												<ChartTooltip>
													<div className="font-medium text-basalt-foreground">{pt.label}</div>
													<ChartTooltipDivider />
													<ChartTooltipRow
														label={paretoX === 'ttfa' ? 'TTFA P50' : 'RTF P50'}
														value={paretoX === 'ttfa' ? `${Math.round(pt.x)} ms` : pt.x.toFixed(2)}
													/>
													<ChartTooltipRow label={paretoY} value={pt.y.toFixed(1)} />
													{pt.paretoOptimal ? (
														<ChartTooltipRow label="Frontier" value="Optimal" />
													) : null}
												</ChartTooltip>
											)
										}}
									/>
									<Scatter data={paretoPoints.filter((p) => !p.paretoOptimal)} fill={chart.gray} />
									<Scatter
										data={paretoPoints.filter((p) => p.paretoOptimal)}
										fill={chart.primary}
									/>
								</ScatterChart>
							</ResponsiveContainer>
						</ChartFrame>
					)}
				</LayerCard.Body>
			</LayerCard>

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex items-center gap-2">
						<span className="font-semibold text-basalt-foreground">
							{t('tts.leaderboard.tableTitle')}
						</span>
						<CountPill count={rows.length} />
					</div>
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
