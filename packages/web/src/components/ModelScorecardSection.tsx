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
	chartTooltipProps,
	ChartTooltipRow,
	GRID_PROPS,
} from '@nocoo/basalt/components/chart'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import type { EvalMode } from '@speedo/shared'
import { useId, useMemo, useState } from 'react'
import {
	Bar,
	BarChart,
	CartesianGrid,
	PolarAngleAxis,
	PolarGrid,
	PolarRadiusAxis,
	Radar,
	RadarChart,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from 'recharts'

import { useI18n } from '../i18n/I18nProvider.tsx'
import { buildDualTrackGapBars, type DualTrackGapBarDatum } from '../viewmodels/dashboards.state.ts'
import {
	buildScorecardRadarData,
	computeDualTrackModelScorecard,
	type ScorecardRadarPoint,
} from '../viewmodels/model-scorecard.state.ts'
import type { ModelCatalogEntry } from '../viewmodels/models.state.ts'
import { CountPill, InfoBadge, InfoTooltip } from './MetricBadges.tsx'
import { ModelLabel } from './ModelChip.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './Select.tsx'

interface TooltipEntry {
	payload?: ScorecardRadarPoint
}

function ScorecardRadarTooltip({
	active,
	payload,
	primaryName,
	compareName,
}: {
	active?: boolean
	payload?: readonly TooltipEntry[]
	primaryName: string
	compareName?: string | null
}) {
	const { t } = useI18n()
	if (!active || !payload?.length) return null
	const datum = payload[0]?.payload
	if (!datum) return null

	const delta =
		datum.compare !== undefined ? Number((datum.primary - datum.compare).toFixed(2)) : null

	return (
		<ChartTooltip style={{ minWidth: '15.5rem', maxWidth: '21rem' }}>
			<div className="mb-1.5 flex items-center justify-between gap-3">
				<span className="text-basalt-sm font-semibold text-basalt-popover-foreground">
					{datum.dimension}
				</span>
				<span className="rounded-basalt-sm bg-basalt-muted/80 px-1.5 py-0.5 text-basalt-xs font-medium text-basalt-muted-foreground tabular-nums">
					{t('models.scorecard.ui.weightBadge', { pct: Math.round(datum.weight * 100) })}
				</span>
			</div>
			<ChartTooltipDivider />
			<div className="mt-2 space-y-2">
				<div className="space-y-0.5">
					<div className="flex items-center justify-between gap-3 text-basalt-sm">
						<span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-basalt-popover-foreground">
							<span
								aria-hidden="true"
								className="size-2 shrink-0 rounded-full"
								style={{ backgroundColor: chart.primary }}
							/>
							<span className="truncate">{primaryName}</span>
						</span>
						<span className="shrink-0 font-semibold tabular-nums text-basalt-popover-foreground">
							{datum.primary.toFixed(2)}
							<span className="text-basalt-xs font-normal text-basalt-muted-foreground"> / 5</span>
						</span>
					</div>
					<div className="pl-3.5 text-basalt-xs text-basalt-muted-foreground tabular-nums">
						{datum.primaryRaw}
					</div>
				</div>

				{datum.compare !== undefined && compareName ? (
					<div className="space-y-0.5">
						<div className="flex items-center justify-between gap-3 text-basalt-sm">
							<span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-basalt-popover-foreground">
								<span
									aria-hidden="true"
									className="size-2 shrink-0 rounded-full"
									style={{ backgroundColor: chart.jade }}
								/>
								<span className="truncate">{compareName}</span>
							</span>
							<span className="inline-flex shrink-0 items-center gap-1.5 font-semibold tabular-nums text-basalt-popover-foreground">
								<span>
									{datum.compare.toFixed(2)}
									<span className="text-basalt-xs font-normal text-basalt-muted-foreground">
										{' '}
										/ 5
									</span>
								</span>
								{delta !== null && delta !== 0 ? (
									<span
										className={`rounded-basalt-sm px-1 py-0.5 text-basalt-xs font-semibold ${
											delta > 0
												? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
												: 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
										}`}
									>
										{delta > 0 ? `+${delta.toFixed(2)}` : delta.toFixed(2)}
									</span>
								) : null}
							</span>
						</div>
						<div className="pl-3.5 text-basalt-xs text-basalt-muted-foreground tabular-nums">
							{datum.compareRaw ?? 'N/A'}
						</div>
					</div>
				) : null}
			</div>
			<ChartTooltipDivider className="my-2" />
			<p className="text-basalt-xs leading-snug text-basalt-muted-foreground">
				{datum.formulaSummary}
			</p>
		</ChartTooltip>
	)
}

function scoreToneClass(score5: number | null): string {
	if (score5 === null) return 'text-basalt-muted-foreground'
	if (score5 >= 4.2) return 'text-emerald-600 dark:text-emerald-400'
	if (score5 >= 3.2) return 'text-amber-600 dark:text-amber-400'
	return 'text-rose-600 dark:text-rose-400'
}

function behaviorBarClass(ratePct: number, measured: boolean): string {
	if (!measured) return 'bg-basalt-muted-foreground/30'
	if (ratePct <= 0) return 'bg-emerald-500'
	if (ratePct <= 2) return 'bg-amber-500'
	return 'bg-rose-500'
}

export function ModelScorecardSection({
	entry,
	compareEntries,
	excludedRunIds = [],
}: {
	entry: ModelCatalogEntry
	compareEntries: readonly ModelCatalogEntry[]
	excludedRunIds?: readonly string[]
}) {
	const { t, locale } = useI18n()
	const uid = useId()
	const [compareProviderId, setCompareProviderId] = useState<string>('none')
	const excludedSet = useMemo(() => new Set(excludedRunIds), [excludedRunIds])
	const dual = useMemo(() => {
		if (locale === 'en') return entry.dualTrackScorecard
		const completed = entry.allRuns.filter(
			(r) => !excludedSet.has(r.run.runId) && r.run.status !== 'failed',
		)
		return computeDualTrackModelScorecard(completed, locale)
	}, [entry.allRuns, entry.dualTrackScorecard, excludedSet, locale])
	const hasBothTracks = Boolean(dual.batch && dual.streaming)
	const [trackOverride, setTrackOverride] = useState<{
		providerId: string
		track: EvalMode
	} | null>(null)
	const selectedTrack: EvalMode =
		trackOverride && trackOverride.providerId === entry.provider.providerId
			? trackOverride.track
			: dual.primaryTrack
	const setSelectedTrack = (track: EvalMode) =>
		setTrackOverride({ providerId: entry.provider.providerId, track })

	const scorecard = (selectedTrack === 'streaming' ? dual.streaming : dual.batch) ?? dual.primary

	const peerOptions = useMemo(
		() =>
			compareEntries.filter(
				(e) =>
					e.provider.providerId !== entry.provider.providerId &&
					((selectedTrack === 'streaming'
						? e.dualTrackScorecard.streaming?.overallScore5
						: e.dualTrackScorecard.batch?.overallScore5) ?? e.scorecard.overallScore5) !== null,
			),
		[compareEntries, entry.provider.providerId, selectedTrack],
	)

	const compareEntry = useMemo(
		() =>
			compareProviderId !== 'none'
				? (peerOptions.find((e) => e.provider.providerId === compareProviderId) ?? null)
				: null,
		[peerOptions, compareProviderId],
	)

	const compareScorecard = useMemo(() => {
		if (!compareEntry) return null
		if (locale === 'en') {
			return (
				(selectedTrack === 'streaming'
					? compareEntry.dualTrackScorecard.streaming
					: compareEntry.dualTrackScorecard.batch) ?? compareEntry.scorecard
			)
		}
		const completed = compareEntry.allRuns.filter(
			(r) => !excludedSet.has(r.run.runId) && r.run.status !== 'failed',
		)
		const compDual = computeDualTrackModelScorecard(completed, locale)
		return (selectedTrack === 'streaming' ? compDual.streaming : compDual.batch) ?? compDual.primary
	}, [compareEntry, excludedSet, locale, selectedTrack])

	const radarData = useMemo(
		() => buildScorecardRadarData(scorecard, compareScorecard),
		[scorecard, compareScorecard],
	)
	const gapBars = useMemo(() => buildDualTrackGapBars(dual), [dual])

	const overallScore5 = scorecard.overallScore5

	const { strongestDim, focusDim } = useMemo(() => {
		const measured = scorecard.dimensions.filter(
			(d): d is typeof d & { score5: number } => d.score5 !== null,
		)
		if (measured.length === 0) return { strongestDim: null, focusDim: null }
		const sorted = [...measured].sort((a, b) => b.score5 - a.score5)
		return {
			strongestDim: sorted[0] ?? null,
			focusDim: sorted.length > 1 ? (sorted[sorted.length - 1] ?? null) : null,
		}
	}, [scorecard.dimensions])

	return (
		<div className="grid grid-cols-1 items-stretch gap-basalt-layout xl:grid-cols-12">
			<LayerCard className="h-full xl:col-span-5">
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<LayerCard.Title>{t('models.scorecard.ui.radarTitle')}</LayerCard.Title>
						{overallScore5 !== null ? (
							<InfoBadge
								tone={overallScore5 >= 4.2 ? 'success' : overallScore5 >= 3.2 ? 'info' : 'warning'}
								variant="soft"
								className="tabular-nums"
							>
								{overallScore5.toFixed(2)} / 5
							</InfoBadge>
						) : null}
					</div>
					{peerOptions.length > 0 ? (
						<Select value={compareProviderId} onValueChange={setCompareProviderId}>
							<SelectTrigger
								className="w-[180px] [&>span]:truncate"
								aria-label={t('models.scorecard.ui.compareAria')}
							>
								<SelectValue placeholder={t('models.scorecard.ui.comparePlaceholder')} />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="none">{t('models.scorecard.ui.noComparison')}</SelectItem>
								{peerOptions.map((peer) => (
									<SelectItem key={peer.provider.providerId} value={peer.provider.providerId}>
										<ModelLabel providerId={peer.provider.providerId} size="sm" />
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					) : null}
				</LayerCard.Header>
				<LayerCard.Body className="flex flex-1 flex-col justify-between gap-3">
					{overallScore5 === null || radarData.length === 0 ? (
						<div className="flex flex-1 items-center justify-center">
							<LayerCard.Empty
								title={t('models.scorecard.ui.noScoredTitle')}
								description={t('models.scorecard.ui.noScoredDesc')}
							/>
						</div>
					) : (
						<>
							<ChartFrame
								ariaLabel={t('models.scorecard.ui.radarAria')}
								size="flex-1 min-h-[380px] w-full"
								legend={
									<ChartLegend
										items={[
											{
												key: 'primary',
												label: entry.provider.displayName,
												color: chart.primary,
											},
											...(compareEntry
												? [
														{
															key: 'compare',
															label: compareEntry.provider.displayName,
															color: chart.jade,
														},
													]
												: []),
										]}
									/>
								}
							>
								<ResponsiveContainer width="100%" height="100%">
									<RadarChart
										data={radarData}
										cx="50%"
										cy="50%"
										outerRadius="68%"
										margin={{ top: 18, right: 44, bottom: 18, left: 44 }}
									>
										<defs>
											<radialGradient id={`${uid}-primary-grad`} cx="50%" cy="50%" r="60%">
												<stop offset="0%" stopColor={chart.primary} stopOpacity={0.08} />
												<stop offset="100%" stopColor={chart.primary} stopOpacity={0.42} />
											</radialGradient>
											<radialGradient id={`${uid}-compare-grad`} cx="50%" cy="50%" r="60%">
												<stop offset="0%" stopColor={chart.jade} stopOpacity={0.06} />
												<stop offset="100%" stopColor={chart.jade} stopOpacity={0.34} />
											</radialGradient>
										</defs>
										<PolarGrid gridType="polygon" stroke={chartAxis} strokeOpacity={0.22} />
										<PolarAngleAxis
											dataKey="shortLabel"
											tick={{
												fill: 'hsl(var(--basalt-foreground))',
												fontSize: 12,
												fontWeight: 500,
											}}
										/>
										<PolarRadiusAxis
											angle={90}
											domain={[0, 5]}
											tickCount={6}
											axisLine={false}
											tick={false}
										/>
										<Radar
											name={entry.provider.displayName}
											dataKey="primary"
											stroke={chart.primary}
											strokeWidth={2.25}
											fill={`url(#${uid}-primary-grad)`}
											fillOpacity={1}
											dot={{
												r: 3.5,
												fill: chart.primary,
												stroke: 'hsl(var(--basalt-card))',
												strokeWidth: 1.5,
											}}
											activeDot={{
												r: 5.5,
												fill: chart.primary,
												stroke: 'hsl(var(--basalt-card))',
												strokeWidth: 2,
											}}
											{...ANIMATION_PROPS}
										/>
										{compareEntry ? (
											<Radar
												name={compareEntry.provider.displayName}
												dataKey="compare"
												stroke={chart.jade}
												strokeWidth={2}
												strokeDasharray="4 3"
												fill={`url(#${uid}-compare-grad)`}
												fillOpacity={1}
												dot={{
													r: 3,
													fill: chart.jade,
													stroke: 'hsl(var(--basalt-card))',
													strokeWidth: 1.5,
												}}
												activeDot={{
													r: 5,
													fill: chart.jade,
													stroke: 'hsl(var(--basalt-card))',
													strokeWidth: 2,
												}}
												{...ANIMATION_PROPS}
											/>
										) : null}
										<Tooltip
											{...chartTooltipProps({
												cursor: 'line',
												customTooltip: (tipProps) => (
													<ScorecardRadarTooltip
														active={tipProps.active}
														payload={tipProps.payload as readonly TooltipEntry[] | undefined}
														primaryName={entry.provider.displayName}
														compareName={compareEntry?.provider.displayName}
													/>
												),
											})}
										/>
									</RadarChart>
								</ResponsiveContainer>
							</ChartFrame>

							{strongestDim ? (
								<div className="grid grid-cols-2 gap-2.5 border-t border-basalt-border/60 pt-3">
									<div className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/45 px-2.5 py-2">
										<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
											{t('models.scorecard.ui.strongest')}
										</div>
										<div className="mt-0.5 flex items-center justify-between gap-2 text-basalt-sm font-semibold">
											<span className="truncate text-basalt-foreground">
												{strongestDim.shortLabel}
											</span>
											<span
												className={`shrink-0 tabular-nums ${scoreToneClass(strongestDim.score5)}`}
											>
												{strongestDim.score5.toFixed(2)}
											</span>
										</div>
									</div>
									{focusDim ? (
										<div className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/45 px-2.5 py-2">
											<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
												{t('models.scorecard.ui.focusArea')}
											</div>
											<div className="mt-0.5 flex items-center justify-between gap-2 text-basalt-sm font-semibold">
												<span className="truncate text-basalt-foreground">
													{focusDim.shortLabel}
												</span>
												<span
													className={`shrink-0 tabular-nums ${scoreToneClass(focusDim.score5)}`}
												>
													{focusDim.score5.toFixed(2)}
												</span>
											</div>
										</div>
									) : null}
								</div>
							) : null}
						</>
					)}
				</LayerCard.Body>
			</LayerCard>

			<LayerCard className="h-full xl:col-span-7">
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<LayerCard.Title>{t('models.scorecard.ui.metricsTitle')}</LayerCard.Title>
						<InfoBadge
							tone={scorecard.track === 'streaming' ? 'info' : 'neutral'}
							variant="soft"
							tooltip={
								scorecard.track === 'streaming'
									? t('models.scorecard.ui.streamingProfileTooltip')
									: t('models.scorecard.ui.batchProfileTooltip')
							}
						>
							{scorecard.track === 'streaming'
								? t('models.scorecard.ui.streamingProfile')
								: t('models.scorecard.ui.batchProfile')}
						</InfoBadge>
						{hasBothTracks ? (
							<ToggleGroup
								type="single"
								value={selectedTrack}
								onValueChange={(v) => {
									if (v === 'batch' || v === 'streaming') setSelectedTrack(v)
								}}
							>
								<ToggleGroupItem value="batch">Batch</ToggleGroupItem>
								<ToggleGroupItem value="streaming">Streaming</ToggleGroupItem>
							</ToggleGroup>
						) : null}
						{dual.streamingGap ? (
							<InfoBadge
								tone={dual.streamingGap.normMerDeltaPct <= 1.5 ? 'success' : 'warning'}
								variant="outline"
								className="tabular-nums"
								tooltip={
									dual.streamingGap.matchedDatasetIds.length > 0
										? t('models.scorecard.ui.streamGapTooltipMatched', {
												suites: dual.streamingGap.matchedDatasetIds.join(', '),
											})
										: t('models.scorecard.ui.streamGapTooltipGlobal')
								}
							>
								{t('models.scorecard.ui.streamGap', {
									sign: dual.streamingGap.normMerDeltaPct >= 0 ? '+' : '',
									delta: dual.streamingGap.normMerDeltaPct.toFixed(2),
								})}
							</InfoBadge>
						) : null}
						<CountPill
							count={t('models.scorecard.ui.trackRunsCount', {
								count: scorecard.evaluatedRunCount,
								track: scorecard.track,
							})}
							tooltip={t('models.scorecard.ui.trackRunsTooltip')}
						/>
					</div>
					<InfoBadge
						tone={
							scorecard.totalAffectedPct <= 0
								? 'success'
								: scorecard.totalAffectedPct <= 3
									? 'warning'
									: 'danger'
						}
						variant="soft"
						dot
						className="tabular-nums"
					>
						{t('models.scorecard.ui.totalAffected', {
							pct: scorecard.totalAffectedPct.toFixed(1),
						})}
					</InfoBadge>
				</LayerCard.Header>
				<LayerCard.Body className="flex flex-1 flex-col justify-between gap-4">
					{scorecard.mfaDisclosure || scorecard.neBreakdown ? (
						<div className="flex flex-wrap items-center gap-2">
							{scorecard.mfaDisclosure ? (
								<InfoBadge
									tone="warning"
									variant="soft"
									dot
									tooltip={t('models.scorecard.ui.mfaTooltip')}
								>
									{scorecard.mfaDisclosure}
								</InfoBadge>
							) : null}
							{scorecard.neBreakdown ? (
								<InfoBadge
									tone={scorecard.neBreakdown.semanticPct <= 10 ? 'success' : 'warning'}
									variant="outline"
									className="tabular-nums"
									tooltip={t('models.scorecard.ui.neBreakdownTooltip')}
								>
									{t('models.scorecard.ui.neBreakdownBadge', {
										sem: scorecard.neBreakdown.semanticPct.toFixed(1),
										churn: scorecard.neBreakdown.formatChurnPct.toFixed(1),
									})}
								</InfoBadge>
							) : null}
						</div>
					) : null}
					<div className="grid grid-cols-2 auto-rows-fr gap-2.5 sm:grid-cols-4">
						{scorecard.dimensions.map((dim) => (
							<InfoTooltip
								key={dim.id}
								className="flex h-full w-full min-w-0 cursor-help"
								tooltip={t('models.scorecard.ui.dimTooltip', {
									label: dim.label,
									weight: Math.round(dim.weight * 100),
									formula: dim.formulaSummary,
								})}
							>
								<div className="flex h-full w-full min-w-0 flex-col justify-between rounded-basalt-md border border-basalt-border/70 bg-basalt-background/50 p-3 transition-colors hover:border-basalt-primary/40 hover:bg-basalt-background/80">
									<div className="flex items-center justify-between gap-1 text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
										<span className="truncate">{dim.shortLabel}</span>
										<span className="shrink-0 tabular-nums opacity-75">
											{Math.round(dim.weight * 100)}%
										</span>
									</div>
									<div
										className={`mt-1 text-basalt-lg font-semibold tabular-nums ${scoreToneClass(dim.score5)}`}
									>
										{dim.score5 !== null ? dim.score5.toFixed(2) : 'N/A'}
									</div>
									<div className="mt-0.5 truncate text-basalt-xs text-basalt-muted-foreground tabular-nums">
										{dim.rawLabel}
									</div>
								</div>
							</InfoTooltip>
						))}
					</div>

					<div className="space-y-2.5 border-t border-basalt-border/60 pt-3">
						<div className="flex items-center justify-between gap-2">
							<span className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
								{t('models.scorecard.ui.unexpectedTitle')}
							</span>
							<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
								{t('models.scorecard.ui.totalAffected', {
									pct: scorecard.totalAffectedPct.toFixed(1),
								})}
							</span>
						</div>
						<div className="space-y-2">
							{scorecard.unexpectedBehaviors.map((item) => {
								const barWidthPct = Math.min(
									100,
									Math.max(item.ratePct > 0 ? 4 : 0, item.ratePct * 5),
								)
								return (
									<div
										key={item.id}
										className="rounded-basalt-sm border border-basalt-border/50 bg-basalt-background/35 px-3 py-2"
									>
										<div className="flex items-center justify-between gap-2">
											<span className="text-basalt-sm font-medium text-basalt-foreground">
												{item.label}
											</span>
											<span className="text-basalt-sm font-semibold tabular-nums text-basalt-foreground">
												{item.measured ? `${item.ratePct.toFixed(1)}%` : 'N/A'}
											</span>
										</div>
										<div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-basalt-muted/70">
											<div
												className={`h-full rounded-full transition-all ${behaviorBarClass(item.ratePct, item.measured)}`}
												style={{ width: `${barWidthPct}%` }}
											/>
										</div>
										<p className="mt-1 text-basalt-xs text-basalt-muted-foreground">
											{item.description}
										</p>
									</div>
								)
							})}
						</div>
					</div>
				</LayerCard.Body>
			</LayerCard>

			{gapBars.length > 0 ? (
				<LayerCard className="xl:col-span-12">
					<LayerCard.Header divided>
						<div className="flex flex-wrap items-center gap-2">
							<LayerCard.Title>{t('models.scorecard.ui.gapTitle')}</LayerCard.Title>
							<CountPill
								count={t('models.scorecard.ui.gapAxesCount', { count: gapBars.length })}
								tooltip={t('models.scorecard.ui.gapAxesTooltip')}
							/>
						</div>
						{dual.streamingGap ? (
							<InfoBadge
								tone={dual.streamingGap.normMerDeltaPct <= 1.5 ? 'success' : 'warning'}
								variant="soft"
								className="tabular-nums"
							>
								{t('models.scorecard.ui.gapOverallDelta', {
									sign: dual.streamingGap.normMerDeltaPct >= 0 ? '+' : '',
									delta: dual.streamingGap.normMerDeltaPct.toFixed(2),
								})}
								{dual.streamingGap.score5Delta !== null
									? ` · ${dual.streamingGap.score5Delta >= 0 ? '+' : ''}${dual.streamingGap.score5Delta.toFixed(2)} ${t('models.scorecard.ui.ptsUnit')}`
									: ''}
							</InfoBadge>
						) : null}
					</LayerCard.Header>
					<LayerCard.Body>
						<ChartFrame
							ariaLabel={t('models.scorecard.ui.gapChartAria')}
							size="h-[240px] w-full"
							legend={
								<ChartLegend
									shape="bar"
									items={[
										{
											key: 'batchScore',
											label: t('models.scorecard.ui.gapLegendBatch'),
											color: chart.primary,
										},
										{
											key: 'streamingScore',
											label: t('models.scorecard.ui.gapLegendStreaming'),
											color: chart.teal,
										},
									]}
								/>
							}
						>
							<ResponsiveContainer width="100%" height="100%">
								<BarChart data={gapBars} margin={{ top: 10, right: 16, bottom: 8, left: 4 }}>
									<CartesianGrid {...GRID_PROPS} />
									<XAxis dataKey="axis" {...cartesianAxisProps()} />
									<YAxis domain={[0, 5]} {...cartesianAxisProps()} />
									<Tooltip
										{...chartTooltipProps({
											cursor: 'bar',
											customTooltip: (tipProps) => {
												if (!tipProps.active) return null
												const d = (
													tipProps.payload?.[0] as { payload?: DualTrackGapBarDatum } | undefined
												)?.payload
												if (!d) return null
												return (
													<ChartTooltip style={{ minWidth: '14rem' }}>
														<div className="mb-1 text-basalt-sm font-semibold text-basalt-popover-foreground">
															{d.axis}
														</div>
														<ChartTooltipDivider />
														<div className="mt-1.5 space-y-1">
															<ChartTooltipRow
																label="Batch"
																value={d.batchScore.toFixed(2)}
																unit="/5"
																color={chart.primary}
															/>
															<ChartTooltipRow
																label="Streaming"
																value={d.streamingScore.toFixed(2)}
																unit="/5"
																color={chart.teal}
															/>
															<ChartTooltipRow
																label={t('models.scorecard.ui.gapTooltipDelta')}
																value={`${d.delta >= 0 ? '+' : ''}${d.delta.toFixed(2)}`}
																unit={t('models.scorecard.ui.ptsUnit')}
																hideIndicator
															/>
														</div>
													</ChartTooltip>
												)
											},
										})}
									/>
									<Bar
										dataKey="batchScore"
										name="Batch"
										fill={chart.primary}
										radius={BAR_RADIUS.vertical}
										{...ANIMATION_PROPS}
									/>
									<Bar
										dataKey="streamingScore"
										name="Streaming"
										fill={chart.teal}
										radius={BAR_RADIUS.vertical}
										{...ANIMATION_PROPS}
									/>
								</BarChart>
							</ResponsiveContainer>
						</ChartFrame>
					</LayerCard.Body>
				</LayerCard>
			) : null}
		</div>
	)
}
