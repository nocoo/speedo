import {
	ANIMATION_PROPS,
	ChartFrame,
	ChartLegend,
	ChartTooltip,
	ChartTooltipDivider,
	ChartTooltipRow,
	chart,
	chartAxis,
	chartTooltipProps,
} from '@nocoo/basalt/components/chart'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { useMemo, useState } from 'react'
import {
	PolarAngleAxis,
	PolarGrid,
	PolarRadiusAxis,
	Radar,
	RadarChart,
	ResponsiveContainer,
	Tooltip,
} from 'recharts'
import {
	type ScorecardRadarPoint,
	buildScorecardRadarData,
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
	if (!active || !payload?.length) return null
	const datum = payload[0]?.payload
	if (!datum) return null

	return (
		<ChartTooltip style={{ minWidth: '14rem', maxWidth: '19rem' }}>
			<div className="mb-1 text-basalt-sm font-semibold text-basalt-popover-foreground">
				{datum.dimension}
			</div>
			<ChartTooltipDivider />
			<div className="mt-1.5 space-y-1">
				<ChartTooltipRow
					label={primaryName}
					value={`${datum.primary.toFixed(2)} / 5 · ${datum.primaryRaw}`}
					color={chart.primary}
				/>
				{datum.compare !== undefined && compareName ? (
					<ChartTooltipRow
						label={compareName}
						value={`${datum.compare.toFixed(2)} / 5 · ${datum.compareRaw ?? 'N/A'}`}
						color={chart.jade}
					/>
				) : null}
			</div>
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
}: {
	entry: ModelCatalogEntry
	compareEntries: readonly ModelCatalogEntry[]
}) {
	const [compareProviderId, setCompareProviderId] = useState<string>('none')

	const peerOptions = useMemo(
		() =>
			compareEntries.filter(
				(e) =>
					e.provider.providerId !== entry.provider.providerId && e.scorecard.overallScore5 !== null,
			),
		[compareEntries, entry.provider.providerId],
	)

	const compareEntry = useMemo(
		() =>
			compareProviderId !== 'none'
				? (peerOptions.find((e) => e.provider.providerId === compareProviderId) ?? null)
				: null,
		[peerOptions, compareProviderId],
	)

	const radarData = useMemo(
		() => buildScorecardRadarData(entry.scorecard, compareEntry?.scorecard ?? null),
		[entry.scorecard, compareEntry],
	)

	const { scorecard } = entry
	const overallScore5 = scorecard.overallScore5

	return (
		<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
			<LayerCard className="xl:col-span-5">
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<LayerCard.Title>8-Axis Performance Radar (0–5)</LayerCard.Title>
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
								aria-label="Compare model on radar"
							>
								<SelectValue placeholder="Compare..." />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="none">No comparison</SelectItem>
								{peerOptions.map((peer) => (
									<SelectItem key={peer.provider.providerId} value={peer.provider.providerId}>
										<ModelLabel providerId={peer.provider.providerId} size="sm" />
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					) : null}
				</LayerCard.Header>
				<LayerCard.Body>
					{overallScore5 === null || radarData.length === 0 ? (
						<LayerCard.Empty
							title="No scored runs yet"
							description="Run an evaluation or re-include excluded runs below to compute the 8-axis capability radar."
						/>
					) : (
						<ChartFrame
							ariaLabel="8-Axis ASR Performance Radar Chart"
							size="md"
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
								<RadarChart data={radarData} cx="50%" cy="50%" outerRadius="70%">
									<PolarGrid stroke={chartAxis} strokeOpacity={0.25} />
									<PolarAngleAxis dataKey="shortLabel" tick={{ fill: chartAxis, fontSize: 11 }} />
									<PolarRadiusAxis
										angle={90}
										domain={[0, 5]}
										tickCount={6}
										tick={{ fill: chartAxis, fontSize: 10 }}
									/>
									<Radar
										name={entry.provider.displayName}
										dataKey="primary"
										stroke={chart.primary}
										fill={chart.primary}
										fillOpacity={0.22}
										{...ANIMATION_PROPS}
									/>
									{compareEntry ? (
										<Radar
											name={compareEntry.provider.displayName}
											dataKey="compare"
											stroke={chart.jade}
											fill={chart.jade}
											fillOpacity={0.18}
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
					)}
				</LayerCard.Body>
			</LayerCard>

			<LayerCard className="xl:col-span-7">
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<LayerCard.Title>8-Dimension Performance Metrics</LayerCard.Title>
						<CountPill
							count={`${entry.includedRunCount} included runs`}
							tooltip="按下方勾选计入（Include）的所有非失败 Run 指标均值计算 0–5 分"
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
						{scorecard.totalAffectedPct.toFixed(1)}% total affected
					</InfoBadge>
				</LayerCard.Header>
				<LayerCard.Body className="space-y-4">
					<div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
						{scorecard.dimensions.map((dim) => (
							<InfoTooltip
								key={dim.id}
								tooltip={`${dim.label} (权重 ${Math.round(dim.weight * 100)}%)：${dim.formulaSummary}`}
							>
								<div className="rounded-basalt-md border border-basalt-border/70 bg-basalt-background/50 p-3 transition-colors hover:border-basalt-border">
									<div className="flex items-center justify-between gap-1 text-[11px] font-medium uppercase tracking-wide text-basalt-muted-foreground">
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
									<div className="mt-0.5 truncate text-[11px] text-basalt-muted-foreground tabular-nums">
										{dim.rawLabel}
									</div>
								</div>
							</InfoTooltip>
						))}
					</div>

					<div className="space-y-2.5 border-t border-basalt-border/60 pt-3">
						<div className="flex items-center justify-between gap-2">
							<span className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
								Unexpected Behavior Analysis
							</span>
							<span className="text-[11px] text-basalt-muted-foreground tabular-nums">
								{scorecard.totalAffectedPct.toFixed(1)}% total affected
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
										<p className="mt-1 text-[11px] text-basalt-muted-foreground">
											{item.description}
										</p>
									</div>
								)
							})}
						</div>
					</div>
				</LayerCard.Body>
			</LayerCard>
		</div>
	)
}
