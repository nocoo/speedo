import {
	ANIMATION_PROPS,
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
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import type { ProviderDescriptor, RunSummaryItem } from '@speedo/shared'
import { useMemo } from 'react'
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

import { useI18n } from '../i18n/I18nProvider.tsx'
import {
	buildStreamingTrianglePoints,
	type StreamingTrianglePoint,
} from '../viewmodels/dashboards.state.ts'
import { CountPill, InfoBadge } from './MetricBadges.tsx'
import { VendorLogo, VendorLogoGlyph } from './VendorLogo.tsx'

function renderTriangleNode() {
	return function TriangleNode(props: {
		cx?: number
		cy?: number
		payload?: StreamingTrianglePoint
	}) {
		const { cx, cy, payload } = props
		if (
			cx === undefined ||
			cy === undefined ||
			!payload ||
			!Number.isFinite(cx) ||
			!Number.isFinite(cy)
		) {
			return <g />
		}
		const coreR = 16
		const flickerHaloR = coreR + Math.min(22, Math.max(4, Math.round(payload.semanticNePct * 0.9)))
		const iconSize = 18
		const iconOffset = iconSize / 2
		const iconScale = iconSize / 24
		const haloColor =
			payload.semanticNePct <= 8
				? chart.jade
				: payload.semanticNePct <= 18
					? chart.gold
					: chart.crimson

		return (
			<g data-triangle-node={payload.runId} className="cursor-pointer">
				<circle
					cx={cx}
					cy={cy}
					r={flickerHaloR}
					fill={haloColor}
					fillOpacity={0.18}
					stroke={haloColor}
					strokeOpacity={0.5}
					strokeWidth={1.25}
				/>
				{payload.pareto ? (
					<circle
						cx={cx}
						cy={cy}
						r={coreR + 3.5}
						fill="none"
						stroke={chart.jade}
						strokeWidth={1.75}
						strokeDasharray="4 2"
					/>
				) : null}
				<circle
					cx={cx}
					cy={cy}
					r={coreR}
					fill="hsl(var(--basalt-card))"
					stroke={payload.color}
					strokeWidth={2.25}
				/>
				<g transform={`translate(${cx - iconOffset}, ${cy - iconOffset}) scale(${iconScale})`}>
					<VendorLogoGlyph
						vendorId={payload.vendorId}
						vendorName={payload.vendorName}
						uid={`tri-${payload.runId}`}
					/>
				</g>
			</g>
		)
	}
}

function TriangleTooltip({
	active,
	payload,
}: {
	active?: boolean
	payload?: readonly ChartTooltipItem[]
}) {
	const { t } = useI18n()
	if (!active) return null
	const datum = (payload?.[0] as { payload?: StreamingTrianglePoint } | undefined)?.payload
	if (!datum) return null

	const latLabel =
		datum.latencySource === 'stable_p90'
			? t('leaderboard.triangle.stableP90')
			: datum.latencySource === 'endpoint_p95'
				? t('leaderboard.triangle.endpointP95')
				: t('leaderboard.triangle.ttftP50')

	return (
		<ChartTooltip style={{ minWidth: '16.5rem', maxWidth: '21rem' }}>
			<div className="mb-1.5 flex items-center justify-between gap-2">
				<span className="inline-flex min-w-0 items-center gap-2 text-basalt-sm font-semibold text-basalt-popover-foreground">
					<VendorLogo vendorId={datum.vendorId} vendorName={datum.vendorName} size={15} />
					<span className="truncate">{datum.canonicalName}</span>
				</span>
				<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground tabular-nums">
					{datum.timestamp}
				</span>
			</div>
			<ChartTooltipDivider />
			<div className="mt-1.5 space-y-1">
				<ChartTooltipRow
					label={t('leaderboard.metric.unifiedMer')}
					value={datum.normMerPct.toFixed(2)}
					unit="%"
					color={chart.primary}
				/>
				<ChartTooltipRow
					label={t('leaderboard.tooltip.ruleSemMer')}
					value={`${datum.ruleMerPct.toFixed(1)} / ${datum.semMerPct !== null ? datum.semMerPct.toFixed(1) : t('leaderboard.tooltip.pending')}`}
					unit="%"
					hideIndicator
				/>
				{datum.cerPct !== null ? (
					<ChartTooltipRow
						label={t('leaderboard.tooltip.cer')}
						value={datum.cerPct.toFixed(1)}
						unit="%"
						color={chart.crimson}
					/>
				) : null}
				<ChartTooltipRow
					label={latLabel}
					value={Math.round(datum.latencyMs)}
					unit="ms"
					color={chart.teal}
				/>
				{datum.wfcP50Ms !== null && datum.stableP50Ms !== null ? (
					<>
						<ChartTooltipRow
							label={t('leaderboard.anatomy.wfcP50')}
							value={datum.wfcP50Ms}
							unit="ms"
							hideIndicator
						/>
						<ChartTooltipRow
							label={t('leaderboard.anatomy.stableP50')}
							value={datum.stableP50Ms}
							unit="ms"
							hideIndicator
						/>
						{datum.revisionLagP50Ms !== null ? (
							<ChartTooltipRow
								label={t('leaderboard.metric.revisionLagFull')}
								value={`+${datum.revisionLagP50Ms}`}
								unit="ms"
								color={
									datum.revisionLagP50Ms <= 150
										? chart.jade
										: datum.revisionLagP50Ms <= 800
											? chart.gold
											: chart.crimson
								}
							/>
						) : null}
					</>
				) : null}
				<ChartTooltipRow
					label={t('leaderboard.triangle.semanticNeFlicker')}
					value={datum.semanticNePct.toFixed(1)}
					unit="%"
					color={datum.semanticNePct <= 8 ? chart.jade : chart.crimson}
				/>
				<ChartTooltipRow
					label={t('leaderboard.triangle.formatChurn')}
					value={`+${datum.formatChurnPct.toFixed(1)}`}
					unit="%"
					hideIndicator
				/>
				<ChartTooltipRow
					label={t('leaderboard.triangle.vadMode')}
					value={datum.vadMode}
					hideIndicator
				/>
				<ChartTooltipRow
					label={t('leaderboard.triangle.suite')}
					value={datum.datasetId}
					hideIndicator
				/>
			</div>
		</ChartTooltip>
	)
}

export function StreamingTriangleCard({
	runs,
	providers,
	excludedRunIds,
	onOpenRunDetail,
}: {
	runs: readonly RunSummaryItem[]
	providers: readonly ProviderDescriptor[]
	excludedRunIds: readonly string[]
	onOpenRunDetail: (runId: string) => void
}) {
	const { t } = useI18n()
	const points = useMemo(
		() => buildStreamingTrianglePoints(runs, providers, excludedRunIds),
		[runs, providers, excludedRunIds],
	)

	const nodeShape = useMemo(() => renderTriangleNode(), [])

	if (points.length === 0) return null

	const xVals = points.map((p) => p.latencyMs)
	const yVals = points.map((p) => p.normMerPct)
	const xMin = Math.max(0, Math.floor(Math.min(...xVals) * 0.8))
	const xMax = Math.ceil(Math.max(...xVals) * 1.15 + 50)
	const yMin = 0
	const yMax = Math.ceil(Math.max(...yVals) * 1.2 + 1)

	return (
		<LayerCard className="w-full">
			<LayerCard.Header divided>
				<div className="flex flex-wrap items-center gap-2">
					<LayerCard.Title>{t('leaderboard.triangle.title')}</LayerCard.Title>
					<CountPill
						count={t('leaderboard.triangle.runsCount', { count: points.length })}
						tooltip={t('leaderboard.triangle.tooltip')}
					/>
				</div>
				<InfoBadge tone="info" variant="soft" tooltip={t('leaderboard.triangle.haloTooltip')}>
					{t('leaderboard.triangle.haloBadge')}
				</InfoBadge>
			</LayerCard.Header>
			<LayerCard.Body>
				<ChartFrame
					ariaLabel={t('leaderboard.triangle.chartAriaLabel')}
					size="h-[340px] w-full"
					legend={
						<ChartLegend
							items={[
								{ key: 'stable', label: t('leaderboard.triangle.legendLow'), color: chart.jade },
								{
									key: 'moderate',
									label: t('leaderboard.triangle.legendModerate'),
									color: chart.gold,
								},
								{
									key: 'high',
									label: t('leaderboard.triangle.legendHigh'),
									color: chart.crimson,
								},
							]}
						/>
					}
				>
					<ResponsiveContainer width="100%" height="100%">
						<ScatterChart margin={{ top: 18, right: 26, bottom: 28, left: 16 }}>
							<CartesianGrid {...GRID_PROPS} />
							<XAxis
								type="number"
								dataKey="latencyMs"
								domain={[xMin, xMax]}
								tickMargin={8}
								tickFormatter={(v: number) => `${Math.round(v)}ms`}
								name={t('leaderboard.metric.latency')}
								{...cartesianAxisProps()}
								label={{
									value: t('leaderboard.triangle.xAxisLabel'),
									position: 'insideBottom',
									offset: -14,
									fill: chartAxis,
									fontSize: 11,
								}}
							/>
							<YAxis
								type="number"
								dataKey="normMerPct"
								domain={[yMin, yMax]}
								tickMargin={8}
								tickFormatter={(v: number) => `${v}%`}
								name={t('leaderboard.metric.unifiedMer')}
								{...cartesianAxisProps()}
							/>
							<ZAxis type="number" dataKey="bubbleSize" range={[180, 760]} />
							<Tooltip
								{...chartTooltipProps({
									cursor: 'line',
									customTooltip: (tipProps) => <TriangleTooltip {...tipProps} />,
								})}
							/>
							<Scatter
								name={t('leaderboard.triangle.seriesName')}
								data={points}
								shape={nodeShape as never}
								onClick={(entry: { payload?: StreamingTrianglePoint; runId?: string }) => {
									const rid = entry?.runId ?? entry?.payload?.runId
									if (rid) onOpenRunDetail(rid)
								}}
								{...ANIMATION_PROPS}
							/>
						</ScatterChart>
					</ResponsiveContainer>
				</ChartFrame>
			</LayerCard.Body>
		</LayerCard>
	)
}
