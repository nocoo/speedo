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
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { SectionRule } from '@nocoo/basalt/components/section-rule'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { RotateCcw, ShieldCheck, Sparkles } from '@nocoo/basalt/icons'
import {
	type DatasetCatalogEntry,
	DEFAULT_UMER_WEIGHT_CONFIG,
	type EvalMode,
	type ProviderDescriptor,
	type RunSummaryItem,
	type UmerWeightConfig,
	VOCAB_NONE_ID,
	type VocabVersionRecord,
} from '@speedo/shared'
import { memo, startTransition, useEffect, useMemo, useState } from 'react'
import {
	Bar,
	BarChart,
	CartesianGrid,
	ReferenceLine,
	ResponsiveContainer,
	Scatter,
	ScatterChart,
	Tooltip,
	XAxis,
	YAxis,
	ZAxis,
} from 'recharts'

import { FrontierScatterNode } from '../components/FrontierScatterNode.tsx'
import {
	ModelStandingsCard,
	OperatingRegimeMatrixTable,
	ScenarioChampionsStrip,
} from '../components/LeaderboardInsightsPanel.tsx'
import {
	CountPill,
	InfoBadge,
	MerBadge,
	MetricPill,
	ModelParamsBadge,
	RunBadge,
	RunHealthBadge,
	VocabBadge,
} from '../components/MetricBadges.tsx'
import { ModelChip } from '../components/ModelChip.tsx'
import { ModelSuiteHeatmapTable } from '../components/ModelSuiteHeatmapCard.tsx'
import { LeaderboardChartCardSkeleton } from '../components/PageSkeletons.tsx'
import { ScrollableControl } from '../components/ScrollableControl.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { StreamingTriangleCard } from '../components/StreamingTriangleCard.tsx'
import { SuiteChip, SuiteLabel } from '../components/SuiteChip.tsx'
import { UmerWeightPopover } from '../components/UmerWeightPopover.tsx'
import { VendorLogo, VendorLogoGlyph } from '../components/VendorLogo.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import {
	describeMetricLabelTooltip,
	describeParetoTooltip,
	describeRedlineGuardTooltip,
	describeRtfxTooltip,
	describeScore5Tooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import {
	buildModelSuiteHeatmap,
	type HeatmapMetricMode,
	type HeatmapVocabMode,
} from '../viewmodels/dashboards.state.ts'
import { formatNormalizedErasurePct } from '../viewmodels/format-metrics.state.ts'
import { buildActiveVocabMap, type VocabAxisMode } from '../viewmodels/four-axis.state.ts'
import {
	buildLeaderboardRows,
	computeFrontierAxisRange,
	type FrontierScaleMode,
	type LeaderboardRow,
	type LeaderboardScope,
	type LeaderboardXMetric,
	type MetricTrack,
	summarizeLeaderboardFilterOptions,
} from '../viewmodels/leaderboard-compare.state.ts'
import {
	buildModelStandings,
	buildOperatingRegimeMatrix,
	buildScenarioChampions,
	filterDatasetsByScope,
	filterRunsByDatasets,
	hasMixedSuiteSizes,
	LARGE_SUITE_THRESHOLD,
	type LeaderboardSuiteScope,
	resolveDefaultLeaderboardScope,
} from '../viewmodels/leaderboard-insights.state.ts'
import {
	buildFocusRegimes,
	computeCappedAxisMax,
	focusLensPrimaryMetric,
	isFocusSuite,
	type LeaderboardLensId,
	LENS_LABEL_KEYS,
	resolveFocusLensOptions,
} from '../viewmodels/leaderboard-lens.state.ts'
import { resolveModelIdentity } from '../viewmodels/model-identity.state.ts'
import type { NavigationState } from '../viewmodels/navigation.state.ts'
import {
	formatRunTimestamp,
	getRunSwatch,
	type VocabFilterMode,
} from '../viewmodels/run-identity.state.ts'

interface ParetoPointDatum {
	runId: string
	timestamp: string
	providerId: string
	vendorId: string
	vendorName: string
	displayName: string
	datasetId: string
	mode: EvalMode
	x: number
	y: number
	rawX: number
	rawY: number
	clampedX: boolean
	clampedY: boolean
	sampleCount: number
	overallScore5: number | null
	normMerPct: number | null
	semMerPct: number | null
	unifiedMerPct: number | null
	criticalErrorRatePct: number | null
	fmtMerPct: number | null
	subRatePct: number | null
	delRatePct: number | null
	insRatePct: number | null
	entityFnrPct: number | null
	rtfxThroughput: number | null
	decodeCostMsPerSec: number | null
	hourlyPriceUsd: number | null
	ttftP50Ms: number | null
	wfcP50Ms: number | null
	stableLatencyP50Ms: number | null
	stableLatencyP90Ms: number | null
	revisionLagP50Ms: number | null
	wbeMaeMs: number | null
	wtsF1_100msPct: number | null
	neMean: number | null
	optimal: boolean
	redlinePassed: boolean
	redlineReason: string | null
	color: string
	xMetric: LeaderboardXMetric
	hasVocab: boolean
	vocabShortLabel: string
	bWerPct: number | null
}

interface BreakdownBarDatum {
	runId: string
	label: string
	providerId: string
	vendorId: string
	vendorName: string
	displayName: string
	timestamp: string
	datasetId: string
	color: string
	subPct: number
	delPct: number
	insPct: number
	fmtGapPct: number
	unifiedMerPct: number
	semMerPct: number
	normMerPct: number
	fmtMerPct: number
	entityFnrPct: number
	tail3MissPct: number
	wfcP50Ms: number
	revisionLagP50Ms: number
	stableP50Ms: number
	ttftP50Ms: number
	endpointP50Ms: number
	stableP90Ms: number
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

function compactModelTickLabel(displayName: string): string {
	return displayName.length > 18 ? `${displayName.slice(0, 16)}…` : displayName
}

function renderVendorFrontierNode() {
	return function VendorFrontierNode(props: {
		cx?: number
		cy?: number
		size?: number
		payload?: ParetoPointDatum
	}) {
		const { cx, cy, size, payload } = props
		if (
			cx === undefined ||
			cy === undefined ||
			!payload ||
			!Number.isFinite(cx) ||
			!Number.isFinite(cy)
		) {
			return <g />
		}
		const color = payload.color || chart.primary
		const baseR = Math.max(15, Math.min(21, Math.round(Math.sqrt((size ?? 260) / Math.PI) * 1.45)))

		const isClamped = payload.clampedX || payload.clampedY
		const clampTag = payload.clampedY
			? `↑${Math.round(payload.rawY)}%`
			: payload.clampedX
				? `→${Math.round(payload.rawX)}`
				: null

		return (
			<FrontierScatterNode
				cx={cx}
				cy={cy}
				runId={payload.runId}
				vendorId={payload.vendorId}
				vendorName={payload.vendorName}
				color={color}
				radius={baseR}
				optimal={payload.optimal}
				alert={isClamped || !payload.redlinePassed}
				hasVocab={payload.hasVocab}
				clampTag={clampTag}
				uidPrefix="frontier"
			/>
		)
	}
}

function ParetoScatterTooltip({ active, payload }: CustomTooltipRenderArgs) {
	const { t } = useI18n()
	if (!active) return null
	const datum = extractTooltipDatum<ParetoPointDatum>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ maxWidth: '20rem', minWidth: '16rem' }}>
			<div className="mb-2 flex items-center justify-between gap-2">
				<span className="inline-flex min-w-0 items-center gap-2 text-basalt-sm font-semibold text-basalt-popover-foreground">
					<span
						aria-hidden="true"
						className="inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 bg-basalt-card"
						style={{
							borderColor: datum.color,
							boxShadow: `0 0 0 2px color-mix(in oklch, ${datum.color} 18%, transparent)`,
						}}
					>
						<VendorLogo vendorId={datum.vendorId} vendorName={datum.vendorName} size={13} />
					</span>
					<span className="truncate">{datum.displayName}</span>
				</span>
				<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground tabular-nums">
					{datum.timestamp}
				</span>
			</div>
			<div className="mb-2 flex items-center gap-2 text-basalt-xs text-basalt-muted-foreground">
				<span>{t('leaderboard.tooltip.suiteLabel')}</span>
				<SuiteLabel datasetId={datum.datasetId} size="sm" />
			</div>
			<ChartTooltipDivider />
			<div className="mt-2 space-y-1">
				<ChartTooltipRow
					label={t('leaderboard.metric.unifiedMer')}
					value={
						(datum.unifiedMerPct ?? datum.normMerPct) !== null
							? (datum.unifiedMerPct ?? datum.normMerPct ?? 0).toFixed(2)
							: null
					}
					unit="%"
					color={chart.primary}
				/>
				<ChartTooltipRow
					label={t('leaderboard.tooltip.ruleSemMer')}
					value={`${datum.normMerPct !== null ? datum.normMerPct.toFixed(1) : '—'} / ${datum.semMerPct !== null ? datum.semMerPct.toFixed(1) : t('leaderboard.tooltip.pending')}`}
					unit="%"
					hideIndicator
				/>
				{datum.criticalErrorRatePct !== null ? (
					<ChartTooltipRow
						label={t('leaderboard.tooltip.cer')}
						value={datum.criticalErrorRatePct.toFixed(1)}
						unit="%"
						color={chart.vermilion}
					/>
				) : null}
				<ChartTooltipRow
					label={t('leaderboard.metric.fmtMer')}
					value={datum.fmtMerPct !== null ? datum.fmtMerPct.toFixed(2) : null}
					unit="%"
					color={chart.purple}
				/>
				{datum.overallScore5 !== null ? (
					<ChartTooltipRow
						label={t('leaderboard.tooltip.score')}
						value={`${datum.overallScore5.toFixed(2)} / 5`}
						color={chart.jade}
					/>
				) : null}
				{datum.subRatePct !== null ? (
					<ChartTooltipRow
						label={t('leaderboard.tooltip.sdi')}
						value={`${datum.subRatePct.toFixed(1)} / ${(datum.delRatePct ?? 0).toFixed(1)} / ${(datum.insRatePct ?? 0).toFixed(1)}`}
						unit="%"
						hideIndicator
					/>
				) : null}
				{datum.entityFnrPct !== null ? (
					<ChartTooltipRow
						label={t('leaderboard.tooltip.entityFnr')}
						value={datum.entityFnrPct.toFixed(1)}
						unit="%"
						color={chart.teal}
					/>
				) : null}
				<ChartTooltipRow
					label={t('leaderboard.tooltip.vocabulary')}
					value={datum.hasVocab ? datum.vocabShortLabel : t('leaderboard.vocab.baselineNoVocab')}
					color={datum.hasVocab ? chart.purple : undefined}
					hideIndicator={!datum.hasVocab}
				/>
				{datum.bWerPct !== null ? (
					<ChartTooltipRow
						label={t('leaderboard.tooltip.bWerVocab')}
						value={datum.bWerPct.toFixed(1)}
						unit="%"
						color={chart.purple}
					/>
				) : null}
				{datum.mode === 'batch' ? (
					<>
						<ChartTooltipRow
							label={t('leaderboard.frontier.axisDecodeCost')}
							value={datum.decodeCostMsPerSec !== null ? datum.decodeCostMsPerSec.toFixed(1) : null}
							unit="ms/s"
							color={chart.amber}
						/>
						<ChartTooltipRow
							label={t('leaderboard.tooltip.throughput')}
							value={datum.rtfxThroughput !== null ? `${datum.rtfxThroughput.toFixed(1)}x` : '—'}
							color={chart.sky}
						/>
						{datum.wbeMaeMs !== null ? (
							<ChartTooltipRow
								label={t('leaderboard.specialist.wbeMae.label')}
								value={Math.round(datum.wbeMaeMs)}
								unit="ms"
								color={chart.teal}
							/>
						) : null}
						{datum.wtsF1_100msPct !== null ? (
							<ChartTooltipRow
								label="WTS@100ms"
								value={datum.wtsF1_100msPct.toFixed(1)}
								unit="%"
								color={chart.jade}
							/>
						) : null}
						<ChartTooltipRow
							label={t('leaderboard.tooltip.hourlyRate')}
							value={
								datum.hourlyPriceUsd !== null
									? datum.hourlyPriceUsd <= 0
										? t('leaderboard.standings.priceLocal')
										: t('leaderboard.standings.priceHourly', {
												price: datum.hourlyPriceUsd.toFixed(2),
											})
									: '—'
							}
							hideIndicator
						/>
					</>
				) : (
					<>
						<ChartTooltipRow
							label={t('leaderboard.triangle.stableP90')}
							value={
								datum.stableLatencyP90Ms !== null ? Math.round(datum.stableLatencyP90Ms) : null
							}
							unit="ms"
							color={chart.purple}
						/>
						{datum.wfcP50Ms !== null ? (
							<ChartTooltipRow
								label={t('leaderboard.anatomy.wfcP50')}
								value={Math.round(datum.wfcP50Ms)}
								unit="ms"
								color={chart.teal}
							/>
						) : null}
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
						<ChartTooltipRow
							label={t('leaderboard.triangle.ttftP50')}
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
			<div className="mt-2 space-y-1">
				<ChartTooltipRow
					label={t('leaderboard.tooltip.cases')}
					value={datum.sampleCount}
					hideIndicator
				/>
				<ChartTooltipRow
					label={t('leaderboard.tooltip.frontier')}
					value={
						datum.optimal
							? t('leaderboard.tooltip.paretoOptimal')
							: t('leaderboard.tooltip.dominated')
					}
					color={datum.optimal ? chart.jade : chartAxis}
				/>
				<ChartTooltipRow
					label={t('leaderboard.tooltip.redlines')}
					value={
						datum.redlinePassed
							? t('leaderboard.tooltip.pass')
							: (datum.redlineReason ?? t('leaderboard.tooltip.fail'))
					}
					color={datum.redlinePassed ? chart.jade : chart.crimson}
				/>
				{datum.clampedX || datum.clampedY ? (
					<ChartTooltipRow
						label={t('leaderboard.tooltip.focusedScale')}
						value={t('leaderboard.tooltip.clampedNote')}
						color={chart.crimson}
					/>
				) : null}
			</div>
		</ChartTooltip>
	)
}

function BreakdownBarTooltip({
	active,
	payload,
	unit,
}: CustomTooltipRenderArgs & { unit: '%' | 'ms' }) {
	const { t } = useI18n()
	if (!active || !payload?.length) return null
	const datum = extractTooltipDatum<BreakdownBarDatum>(payload)
	if (!datum) return null

	return (
		<ChartTooltip style={{ maxWidth: '18.5rem', minWidth: '15rem' }}>
			<div className="mb-1 flex items-center justify-between gap-2">
				<span className="inline-flex min-w-0 items-center gap-2 text-basalt-sm font-semibold text-basalt-popover-foreground">
					<span
						aria-hidden="true"
						className="inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 bg-basalt-card"
						style={{
							borderColor: datum.color,
							boxShadow: `0 0 0 2px color-mix(in oklch, ${datum.color} 18%, transparent)`,
						}}
					>
						<VendorLogo vendorId={datum.vendorId} vendorName={datum.vendorName} size={13} />
					</span>
					<span className="truncate">{datum.displayName}</span>
				</span>
				<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground tabular-nums">
					{datum.timestamp}
				</span>
			</div>
			<div className="mb-2 flex items-center gap-2 text-basalt-xs text-basalt-muted-foreground">
				<SuiteLabel datasetId={datum.datasetId} size="sm" />
				<span className="tabular-nums">
					{t('leaderboard.tooltip.casesSuffix', { count: datum.sampleCount })}
				</span>
			</div>
			<ChartTooltipDivider />
			<div className="mt-2 space-y-1">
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
			{unit === 'ms' && datum.stableP50Ms > 0 ? (
				<>
					<ChartTooltipDivider />
					<div className="mt-2">
						<ChartTooltipRow
							label={t('leaderboard.anatomy.stableP50Summary')}
							value={`${datum.stableP50Ms}ms (${datum.wfcP50Ms} + Δ${datum.revisionLagP50Ms})`}
							hideIndicator
						/>
					</div>
				</>
			) : null}
		</ChartTooltip>
	)
}

function renderRunAxisTick(rows: readonly BreakdownBarDatum[]) {
	const showLabel = rows.length <= 8
	return function RunAxisTick(props: {
		x?: number | string
		y?: number | string
		index?: number
		payload?: { value?: string; index?: number }
	}) {
		const x = Number(props.x ?? 0)
		const y = Number(props.y ?? 0)
		const idx = props.index ?? props.payload?.index ?? -1
		const datum = idx >= 0 ? rows[idx] : undefined
		if (!datum) return <g />
		return (
			<g transform={`translate(${x}, ${y})`}>
				<circle
					cx={0}
					cy={14}
					r={10}
					fill="hsl(var(--basalt-card))"
					stroke={datum.color}
					strokeWidth={2}
				/>
				<g transform="translate(-6, 8) scale(0.5)">
					<VendorLogoGlyph
						vendorId={datum.vendorId}
						vendorName={datum.vendorName}
						uid={`axis-${datum.runId}`}
					/>
				</g>
				{showLabel ? (
					<text x={0} y={36} textAnchor="middle" fontSize={11} fill={chartAxis}>
						{datum.label}
					</text>
				) : null}
			</g>
		)
	}
}

const FrontierChartCard = memo(function FrontierChartCard({
	trackMode,
	activeXMetric,
	scaleMode,
	paretoData,
	paretoFrontierLine,
	paretoStats,
	frontierNodeShape,
	onXMetricChange,
	onScaleModeChange,
	onOpenRunDetail,
}: {
	trackMode: EvalMode
	activeXMetric: LeaderboardXMetric
	scaleMode: FrontierScaleMode
	paretoData: ParetoPointDatum[]
	paretoFrontierLine: ParetoPointDatum[]
	paretoStats: {
		xDomain: [number, number]
		yDomain: [number, number]
		medianX: number | null
		medianY: number | null
		clippedCount: number
	}
	frontierNodeShape: ReturnType<typeof renderVendorFrontierNode>
	onXMetricChange: (metric: LeaderboardXMetric) => void
	onScaleModeChange: (mode: FrontierScaleMode) => void
	onOpenRunDetail: (runId: string) => void
}) {
	const { t } = useI18n()
	const animProps = paretoData.length > 20 ? { isAnimationActive: false } : ANIMATION_PROPS
	return (
		<LayerCard className="w-full">
			<LayerCard.Header divided>
				<div className="flex flex-wrap items-center gap-2">
					<LayerCard.Title>
						{trackMode === 'batch'
							? t('leaderboard.frontier.batchTitle')
							: t('leaderboard.frontier.streamingTitle')}
					</LayerCard.Title>
					<CountPill count={paretoData.length} />
					{scaleMode === 'focused' && paretoStats.clippedCount > 0 ? (
						<Button
							variant="ghost"
							size="sm"
							onClick={() => onScaleModeChange('full')}
							className="h-6 px-2 text-basalt-xs text-basalt-danger hover:text-basalt-danger"
						>
							{t(
								paretoStats.clippedCount === 1
									? 'leaderboard.frontier.outlierPinned'
									: 'leaderboard.frontier.outliersPinned',
								{ count: paretoStats.clippedCount },
							)}
						</Button>
					) : null}
				</div>
				<div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
					<ToggleGroup
						type="single"
						value={scaleMode}
						onValueChange={(v) => {
							if (v === 'focused' || v === 'full') onScaleModeChange(v)
						}}
					>
						<ToggleGroupItem value="focused">{t('leaderboard.frontier.focused')}</ToggleGroupItem>
						<ToggleGroupItem value="full">{t('leaderboard.frontier.fullRange')}</ToggleGroupItem>
					</ToggleGroup>
					<ScrollableControl>
						<ToggleGroup
							type="single"
							value={activeXMetric}
							onValueChange={(v) => {
								if (
									v === 'decode_cost' ||
									v === 'hourly_price' ||
									v === 'stable_p90' ||
									v === 'ttft_p50'
								) {
									onXMetricChange(v)
								}
							}}
						>
							{trackMode === 'batch' ? (
								<>
									<ToggleGroupItem value="decode_cost">
										{t('leaderboard.frontier.decodeCostAxis')}
									</ToggleGroupItem>
									<ToggleGroupItem value="hourly_price">
										{t('leaderboard.frontier.hourlyCostAxis')}
									</ToggleGroupItem>
								</>
							) : (
								<>
									<ToggleGroupItem value="stable_p90">
										{t('leaderboard.frontier.stableP90Axis')}
									</ToggleGroupItem>
									<ToggleGroupItem value="ttft_p50">
										{t('leaderboard.frontier.ttftP50Axis')}
									</ToggleGroupItem>
								</>
							)}
						</ToggleGroup>
					</ScrollableControl>
				</div>
			</LayerCard.Header>
			{paretoData.length > 0 ? (
				<LayerCard.Body className="space-y-3">
					<ChartFrame
						ariaLabel={t('leaderboard.frontier.chartAriaLabel')}
						size="h-115 w-full"
						legend={
							<ChartLegend
								items={[
									{
										key: 'frontier',
										label: t('leaderboard.frontier.legendFrontier'),
										color: chart.jade,
									},
									{
										key: 'redline',
										label: t('leaderboard.frontier.legendRedline'),
										color: chart.crimson,
									},
									{
										key: 'vocab',
										label: t('leaderboard.frontier.legendVocab'),
										color: chart.purple,
									},
									{
										key: 'median',
										label: t('leaderboard.frontier.legendMedian'),
										color: chartAxis,
									},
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
									name={
										activeXMetric === 'hourly_price'
											? t('leaderboard.frontier.axisHourlyCost')
											: activeXMetric === 'ttft_p50'
												? t('leaderboard.triangle.ttftP50')
												: trackMode === 'batch'
													? t('leaderboard.frontier.axisDecodeCost')
													: t('leaderboard.triangle.stableP90')
									}
									domain={paretoStats.xDomain}
									padding={{ left: 30, right: 38 }}
									tickFormatter={(v: number) =>
										activeXMetric === 'hourly_price'
											? `$${v.toFixed(2)}`
											: trackMode === 'batch'
												? `${v}ms/s`
												: `${v}ms`
									}
									{...cartesianAxisProps()}
								/>
								<YAxis
									type="number"
									dataKey="y"
									name={t('leaderboard.frontier.axisMer')}
									domain={paretoStats.yDomain}
									padding={{ top: 34, bottom: 28 }}
									tickFormatter={(v: number) => `${v}%`}
									{...cartesianAxisProps()}
								/>
								<ZAxis type="number" dataKey="sampleCount" range={[180, 440]} />
								{paretoData.length >= 2 && paretoStats.medianX !== null ? (
									<ReferenceLine
										x={paretoStats.medianX}
										stroke={chartAxis}
										strokeDasharray="3 3"
										strokeOpacity={0.45}
									/>
								) : null}
								{paretoData.length >= 2 && paretoStats.medianY !== null ? (
									<ReferenceLine
										y={paretoStats.medianY}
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
										name={t('leaderboard.frontier.seriesFrontier')}
										data={paretoFrontierLine}
										fill={chart.jade}
										line={{
											stroke: chart.jade,
											strokeWidth: 1.75,
											strokeDasharray: '5 4',
										}}
										lineType="joint"
										shape={() => <g />}
										tooltipType="none"
										{...animProps}
									/>
								) : null}
								<Scatter
									name={t('leaderboard.frontier.seriesRuns')}
									data={paretoData}
									shape={frontierNodeShape}
									onClick={(pt) => {
										const datum = (pt as { payload?: ParetoPointDatum } | undefined)?.payload
										if (datum?.runId) onOpenRunDetail(datum.runId)
									}}
									{...animProps}
								/>
							</ScatterChart>
						</ResponsiveContainer>
					</ChartFrame>
				</LayerCard.Body>
			) : (
				<LayerCard.Empty title={t('leaderboard.frontier.empty', { mode: trackMode })} />
			)}
		</LayerCard>
	)
})

const ErrorAnatomyChartCard = memo(function ErrorAnatomyChartCard({
	trackMode,
	leaderboardPanel,
	breakdownData,
	breakdownAxisTick,
	onPanelChange,
}: {
	trackMode: EvalMode
	leaderboardPanel: 'anatomy' | 'metrics'
	breakdownData: BreakdownBarDatum[]
	breakdownAxisTick: ReturnType<typeof renderRunAxisTick>
	onPanelChange: (panel: 'anatomy' | 'metrics') => void
}) {
	const { t } = useI18n()
	const animProps = breakdownData.length > 20 ? { isAnimationActive: false } : ANIMATION_PROPS
	const tickInterval =
		breakdownData.length > 24 ? Math.max(1, Math.ceil(breakdownData.length / 20) - 1) : 0
	const anatomyYMax = useMemo(
		() =>
			computeCappedAxisMax(breakdownData.map((d) => d.subPct + d.delPct + d.insPct + d.fmtGapPct)),
		[breakdownData],
	)
	const metricsYMax = useMemo(
		() =>
			computeCappedAxisMax(
				breakdownData.map((d) =>
					Math.max(d.unifiedMerPct, d.semMerPct, d.fmtMerPct, d.entityFnrPct),
				),
			),
		[breakdownData],
	)

	return (
		<LayerCard className="w-full">
			<LayerCard.Header divided>
				<div className="flex flex-wrap items-center gap-2">
					<LayerCard.Title>
						{trackMode === 'batch'
							? t('leaderboard.anatomy.batchTitle')
							: t('leaderboard.anatomy.streamingTitle')}
					</LayerCard.Title>
					<CountPill count={breakdownData.length} />
				</div>
				<ToggleGroup
					type="single"
					value={leaderboardPanel}
					onValueChange={(v) => {
						if (v === 'anatomy' || v === 'metrics') onPanelChange(v)
					}}
				>
					<ToggleGroupItem value="anatomy">{t('leaderboard.anatomy.errorSplit')}</ToggleGroupItem>
					<ToggleGroupItem value="metrics">
						{trackMode === 'streaming'
							? t('leaderboard.metric.latency')
							: t('leaderboard.anatomy.quality')}
					</ToggleGroupItem>
				</ToggleGroup>
			</LayerCard.Header>
			{breakdownData.length > 0 ? (
				<LayerCard.Body>
					<ChartFrame
						ariaLabel={t('leaderboard.anatomy.chartAriaLabel')}
						size="h-95 w-full"
						legend={
							<ChartLegend
								shape="bar"
								items={
									leaderboardPanel === 'anatomy'
										? [
												{
													key: 'subPct',
													label: t('leaderboard.anatomy.subPct'),
													color: chart.primary,
												},
												{
													key: 'delPct',
													label: t('leaderboard.anatomy.delPct'),
													color: chart.gold,
												},
												{
													key: 'insPct',
													label: t('leaderboard.anatomy.insPct'),
													color: chart.vermilion,
												},
												{
													key: 'fmtGapPct',
													label: t('leaderboard.anatomy.fmtGapPct'),
													color: chart.purple,
												},
											]
										: trackMode === 'streaming'
											? [
													{
														key: 'ttftP50Ms',
														label: t('leaderboard.triangle.ttftP50'),
														color: chart.primary,
													},
													{
														key: 'wfcP50Ms',
														label: t('leaderboard.anatomy.wfcP50'),
														color: chart.teal,
													},
													{
														key: 'revisionLagP50Ms',
														label: t('leaderboard.metric.revisionLagFull'),
														color: chart.vermilion,
													},
													{
														key: 'endpointP50Ms',
														label: t('leaderboard.anatomy.endpointP50'),
														color: chart.gold,
													},
													{
														key: 'stableP90Ms',
														label: t('leaderboard.triangle.stableP90'),
														color: chart.purple,
													},
												]
											: [
													{
														key: 'unifiedMerPct',
														label: t('leaderboard.anatomy.unifiedMerPct'),
														color: chart.primary,
													},
													{
														key: 'semMerPct',
														label: t('leaderboard.anatomy.semMerPct'),
														color: chart.jade,
													},
													{
														key: 'fmtMerPct',
														label: t('leaderboard.anatomy.fmtMerPct'),
														color: chart.purple,
													},
													{
														key: 'entityFnrPct',
														label: t('leaderboard.anatomy.entityFnrPct'),
														color: chart.teal,
													},
												]
								}
							/>
						}
					>
						<ResponsiveContainer width="100%" height="100%">
							{leaderboardPanel === 'anatomy' ? (
								<BarChart data={breakdownData} margin={{ top: 18, right: 16, bottom: 26, left: 4 }}>
									<CartesianGrid {...GRID_PROPS} />
									<XAxis
										dataKey="runId"
										height={46}
										interval={tickInterval}
										tick={breakdownAxisTick}
										tickLine={false}
									/>
									<YAxis
										tickFormatter={(v: number) => `${v}%`}
										{...cartesianAxisProps()}
										{...(anatomyYMax !== null
											? { domain: [0, anatomyYMax], allowDataOverflow: true }
											: {})}
									/>
									<Tooltip
										{...chartTooltipProps({
											cursor: 'bar',
											customTooltip: (tipProps) => <BreakdownBarTooltip {...tipProps} unit="%" />,
										})}
									/>
									<Bar
										dataKey="subPct"
										name={t('leaderboard.anatomy.subPct')}
										stackId="err"
										fill={chart.primary}
										{...animProps}
									/>
									<Bar
										dataKey="delPct"
										name={t('leaderboard.anatomy.delPct')}
										stackId="err"
										fill={chart.gold}
										{...animProps}
									/>
									<Bar
										dataKey="insPct"
										name={t('leaderboard.anatomy.insPct')}
										stackId="err"
										fill={chart.vermilion}
										{...animProps}
									/>
									<Bar
										dataKey="fmtGapPct"
										name={t('leaderboard.anatomy.fmtGapPct')}
										stackId="err"
										fill={chart.purple}
										radius={BAR_RADIUS.vertical}
										{...animProps}
									/>
								</BarChart>
							) : trackMode === 'streaming' ? (
								<BarChart data={breakdownData} margin={{ top: 18, right: 16, bottom: 26, left: 6 }}>
									<CartesianGrid {...GRID_PROPS} />
									<XAxis
										dataKey="runId"
										height={46}
										interval={tickInterval}
										tick={breakdownAxisTick}
										tickLine={false}
									/>
									<YAxis tickFormatter={(v: number) => `${v}ms`} {...cartesianAxisProps()} />
									<Tooltip
										{...chartTooltipProps({
											cursor: 'bar',
											customTooltip: (tipProps) => <BreakdownBarTooltip {...tipProps} unit="ms" />,
										})}
									/>
									<Bar
										dataKey="ttftP50Ms"
										name={t('leaderboard.triangle.ttftP50')}
										fill={chart.primary}
										radius={BAR_RADIUS.vertical}
										{...animProps}
									/>
									<Bar
										dataKey="wfcP50Ms"
										name={t('leaderboard.anatomy.wfcP50')}
										stackId="commit"
										fill={chart.teal}
										{...animProps}
									/>
									<Bar
										dataKey="revisionLagP50Ms"
										name={t('leaderboard.metric.revisionLagFull')}
										stackId="commit"
										fill={chart.vermilion}
										radius={BAR_RADIUS.vertical}
										{...animProps}
									/>
									<Bar
										dataKey="endpointP50Ms"
										name={t('leaderboard.anatomy.endpointP50')}
										fill={chart.gold}
										radius={BAR_RADIUS.vertical}
										{...animProps}
									/>
									<Bar
										dataKey="stableP90Ms"
										name={t('leaderboard.triangle.stableP90')}
										fill={chart.purple}
										radius={BAR_RADIUS.vertical}
										{...animProps}
									/>
								</BarChart>
							) : (
								<BarChart data={breakdownData} margin={{ top: 18, right: 16, bottom: 26, left: 4 }}>
									<CartesianGrid {...GRID_PROPS} />
									<XAxis
										dataKey="runId"
										height={46}
										interval={tickInterval}
										tick={breakdownAxisTick}
										tickLine={false}
									/>
									<YAxis
										tickFormatter={(v: number) => `${v}%`}
										{...cartesianAxisProps()}
										{...(metricsYMax !== null
											? { domain: [0, metricsYMax], allowDataOverflow: true }
											: {})}
									/>
									<Tooltip
										{...chartTooltipProps({
											cursor: 'bar',
											customTooltip: (tipProps) => <BreakdownBarTooltip {...tipProps} unit="%" />,
										})}
									/>
									<Bar
										dataKey="unifiedMerPct"
										name={t('leaderboard.anatomy.unifiedMerPct')}
										fill={chart.primary}
										radius={BAR_RADIUS.vertical}
										{...animProps}
									/>
									<Bar
										dataKey="semMerPct"
										name={t('leaderboard.anatomy.semMerPct')}
										fill={chart.jade}
										radius={BAR_RADIUS.vertical}
										{...animProps}
									/>
									<Bar
										dataKey="fmtMerPct"
										name={t('leaderboard.anatomy.fmtMerPct')}
										fill={chart.purple}
										radius={BAR_RADIUS.vertical}
										{...animProps}
									/>
									<Bar
										dataKey="entityFnrPct"
										name={t('leaderboard.anatomy.entityFnrPct')}
										fill={chart.teal}
										radius={BAR_RADIUS.vertical}
										{...animProps}
									/>
								</BarChart>
							)}
						</ResponsiveContainer>
					</ChartFrame>
				</LayerCard.Body>
			) : (
				<LayerCard.Empty title={t('leaderboard.frontier.empty', { mode: trackMode })} />
			)}
		</LayerCard>
	)
})

export function LeaderboardView({
	runs,
	providers,
	datasets = [],
	excludedRunIds,
	vocabVersions = [],
	umerPresets = [],
	umerConfig = DEFAULT_UMER_WEIGHT_CONFIG,
	onUmerConfigChange,
	onUmerPresetsChanged,
	onComputeSemMer,
	computingSem = false,
	initialTrack,
	initialDatasetId,
	onSyncUrl,
	onOpenRunDetail,
	onOpenReplay,
}: {
	runs: readonly RunSummaryItem[]
	providers: readonly ProviderDescriptor[]
	datasets?: readonly DatasetCatalogEntry[]
	excludedRunIds: readonly string[]
	vocabVersions?: readonly VocabVersionRecord[]
	umerPresets?: readonly UmerWeightConfig[]
	umerConfig?: UmerWeightConfig
	onUmerConfigChange?: (next: UmerWeightConfig) => void
	onUmerPresetsChanged?: (next: UmerWeightConfig[]) => void
	onComputeSemMer?: (runIds: readonly string[]) => void
	computingSem?: boolean
	initialTrack?: EvalMode
	initialDatasetId?: string
	onSyncUrl: (next: NavigationState) => void
	onOpenRunDetail: (runId: string) => void
	onOpenReplay: (runId: string) => void
}) {
	const { t, locale } = useI18n()
	const [trackMode, setTrackMode] = useState<EvalMode>(initialTrack ?? 'batch')
	const [metricTrack, setMetricTrack] = useState<MetricTrack>('normalized')
	const [suiteScopeOverride, setSuiteScopeOverride] = useState<LeaderboardSuiteScope | null>(null)
	const [leaderboardDataset, setLeaderboardDataset] = useState<string>(initialDatasetId ?? 'all')
	const [vocabAxisMode, setVocabAxisMode] = useState<VocabAxisMode>('baseline')
	const [pinnedVocabId, setPinnedVocabId] = useState<string | null>(null)
	const [includeParamVariants, setIncludeParamVariants] = useState(false)
	const [matrixView, setMatrixView] = useState<'regimes' | 'suites'>('regimes')
	const [suiteMatrixMetric, setSuiteMatrixMetric] = useState<HeatmapMetricMode>('norm_mer')
	const [suiteMatrixVocab, setSuiteMatrixVocab] = useState<HeatmapVocabMode>('baseline')
	const [frontierScaleMode, setFrontierScaleMode] = useState<FrontierScaleMode>('focused')
	const [lensChoice, setLensChoice] = useState<LeaderboardLensId>('overall')
	const [chartsReady, setChartsReady] = useState(false)

	const activeVocabByDataset = useMemo(() => buildActiveVocabMap(vocabVersions), [vocabVersions])

	const standingsVocabMode: VocabFilterMode =
		vocabAxisMode === 'baseline'
			? 'baseline'
			: vocabAxisMode === 'active_latest' || vocabAxisMode === 'any_vocab'
				? 'vocab'
				: 'all'

	const pinnedSuiteVocabOptions = useMemo(() => {
		const targetDatasetId =
			leaderboardDataset !== 'all'
				? leaderboardDataset
				: lensChoice !== 'overall'
					? (resolveFocusLensOptions(datasets).find((o) => o.id === lensChoice)?.datasetId ?? null)
					: null
		if (!targetDatasetId) return []
		const seen = new Set<string>()
		const list: VocabVersionRecord[] = []
		for (const v of vocabVersions) {
			if (v.datasetId === targetDatasetId && !seen.has(v.vocabId)) {
				seen.add(v.vocabId)
				list.push(v)
			}
		}
		for (const r of runs) {
			if (r.run.datasetId === targetDatasetId && r.vocab && !seen.has(r.vocab.vocabId)) {
				seen.add(r.vocab.vocabId)
				list.push(r.vocab)
			}
		}
		return list.sort((a, b) => {
			if (a.kind === 'none') return -1
			if (b.kind === 'none') return 1
			if (a.isActive !== b.isActive) return a.isActive ? -1 : 1
			return b.createdAt.localeCompare(a.createdAt)
		})
	}, [leaderboardDataset, lensChoice, datasets, vocabVersions, runs])

	useEffect(() => {
		const raf = requestAnimationFrame(() => {
			startTransition(() => setChartsReady(true))
		})
		return () => cancelAnimationFrame(raf)
	}, [])

	useEffect(() => {
		setTrackMode(initialTrack ?? 'batch')
	}, [initialTrack])

	useEffect(() => {
		setLeaderboardDataset(initialDatasetId ?? 'all')
		if (initialDatasetId && initialDatasetId !== 'all') {
			setSuiteScopeOverride(null)
		}
	}, [initialDatasetId])

	const realDatasets = useMemo(() => datasets.filter((d) => !isFocusSuite(d)), [datasets])
	const focusOptions = useMemo(() => resolveFocusLensOptions(datasets), [datasets])
	const activeFocus = focusOptions.find((o) => o.id === lensChoice) ?? null
	const lens: LeaderboardLensId = activeFocus ? activeFocus.id : 'overall'
	const focusRegimes = useMemo(
		() => buildFocusRegimes(focusOptions, locale),
		[focusOptions, locale],
	)
	const focusDatasets = useMemo(
		() => datasets.filter((d) => focusOptions.some((o) => o.datasetId === d.datasetId)),
		[datasets, focusOptions],
	)

	const mixedSuiteSizes = useMemo(() => hasMixedSuiteSizes(realDatasets), [realDatasets])
	const smallSuiteCount = useMemo(
		() => realDatasets.filter((d) => d.sampleCount < LARGE_SUITE_THRESHOLD).length,
		[realDatasets],
	)
	const largeSuiteCount = useMemo(
		() => realDatasets.filter((d) => d.sampleCount >= LARGE_SUITE_THRESHOLD).length,
		[realDatasets],
	)
	const suiteScope: LeaderboardSuiteScope = useMemo(
		() => suiteScopeOverride ?? resolveDefaultLeaderboardScope(realDatasets, leaderboardDataset),
		[suiteScopeOverride, realDatasets, leaderboardDataset],
	)
	const overallDatasets = useMemo(
		() => filterDatasetsByScope(realDatasets, suiteScope),
		[realDatasets, suiteScope],
	)
	const overallRuns = useMemo(
		() => filterRunsByDatasets(runs, overallDatasets),
		[runs, overallDatasets],
	)
	const scopedDatasets = useMemo(
		() =>
			activeFocus ? datasets.filter((d) => d.datasetId === activeFocus.datasetId) : overallDatasets,
		[activeFocus, datasets, overallDatasets],
	)
	const scopedRuns = useMemo(
		() => (activeFocus ? filterRunsByDatasets(runs, scopedDatasets) : overallRuns),
		[activeFocus, runs, scopedDatasets, overallRuns],
	)

	const syncLeaderboardUrl = (nextTrack: EvalMode, nextDataset: string) => {
		onSyncUrl({
			view: 'leaderboard',
			...(nextTrack === 'streaming' ? { track: 'streaming' } : {}),
			...(nextDataset !== 'all' ? { datasetId: nextDataset } : {}),
		})
	}
	const [selectedProviders, setSelectedProviders] = useState<string[]>([])
	const [scope, setScope] = useState<LeaderboardScope>('all')
	const [minSamples, setMinSamples] = useState<string>('0')
	const [redlineOnly, setRedlineOnly] = useState(false)
	const [hideExcluded, setHideExcluded] = useState(true)
	const [xMetric, setXMetric] = useState<LeaderboardXMetric>('decode_cost')
	const [leaderboardPanel, setLeaderboardPanel] = useState<'anatomy' | 'metrics'>('anatomy')

	const activeXMetric: LeaderboardXMetric =
		trackMode === 'batch'
			? xMetric === 'hourly_price'
				? 'hourly_price'
				: 'decode_cost'
			: xMetric === 'ttft_p50'
				? 'ttft_p50'
				: 'stable_p90'

	const providerPricingMap = useMemo(() => {
		const map: Record<string, number> = {}
		for (const p of providers) {
			map[p.providerId] = p.pricing.ratePerHourUsd
		}
		return map
	}, [providers])

	const visibleScopedRuns = useMemo(() => {
		if (!hideExcluded || excludedRunIds.length === 0) return scopedRuns
		const excludedSet = new Set(excludedRunIds)
		return scopedRuns.filter((r) => !excludedSet.has(r.run.runId))
	}, [scopedRuns, hideExcluded, excludedRunIds])

	const filterOptions = useMemo(
		() => summarizeLeaderboardFilterOptions(visibleScopedRuns, trackMode),
		[visibleScopedRuns, trackMode],
	)

	const runsById = useMemo(() => {
		const map = new Map<string, RunSummaryItem>()
		for (const item of runs) {
			map.set(item.run.runId, item)
		}
		return map
	}, [runs])

	const leaderboardRows = useMemo(
		() =>
			buildLeaderboardRows({
				runs: scopedRuns,
				mode: trackMode,
				track: metricTrack,
				datasetId: leaderboardDataset,
				providerIds: selectedProviders,
				scope,
				vocabAxisMode,
				activeVocabByDataset,
				pinnedVocabId,
				includeParamVariants,
				umerConfig,
				minSamples: Number(minSamples) || 0,
				redlineOnly,
				excludedRunIds,
				hideExcluded,
				xMetric: activeXMetric,
				providerPricingMap,
				locale,
			}),
		[
			scopedRuns,
			trackMode,
			metricTrack,
			leaderboardDataset,
			selectedProviders,
			scope,
			vocabAxisMode,
			activeVocabByDataset,
			pinnedVocabId,
			includeParamVariants,
			umerConfig,
			minSamples,
			redlineOnly,
			excludedRunIds,
			hideExcluded,
			activeXMetric,
			providerPricingMap,
			locale,
		],
	)

	const hasActiveFilters =
		leaderboardDataset !== 'all' ||
		selectedProviders.length > 0 ||
		scope !== 'all' ||
		vocabAxisMode !== 'baseline' ||
		pinnedVocabId !== null ||
		includeParamVariants ||
		minSamples !== '0' ||
		redlineOnly ||
		!hideExcluded

	const resetFilters = () => {
		setLeaderboardDataset('all')
		setSelectedProviders([])
		setScope('all')
		setVocabAxisMode('baseline')
		setPinnedVocabId(null)
		setIncludeParamVariants(false)
		setMinSamples('0')
		setRedlineOnly(false)
		setHideExcluded(true)
		syncLeaderboardUrl(trackMode, 'all')
	}

	const toggleProviderFilter = (providerId: string) => {
		setSelectedProviders((prev) =>
			prev.includes(providerId) ? prev.filter((id) => id !== providerId) : [...prev, providerId],
		)
	}

	const rawParetoData = useMemo(
		() =>
			leaderboardRows
				.filter((r) => r.paretoX !== null && r.merPct !== null)
				.map((r) => {
					const swatch = getRunSwatch(r.runId)
					const identity = resolveModelIdentity(r.providerId, providers)
					const rawX = r.paretoX ?? 0
					const rawY = r.merPct ?? 0
					return {
						runId: r.runId,
						timestamp: formatRunTimestamp(r.startedAt, r.runId),
						providerId: r.providerId,
						vendorId: identity.vendorId,
						vendorName: identity.vendorName,
						displayName: identity.canonicalName,
						datasetId: r.datasetId,
						mode: r.mode,
						rawX,
						rawY,
						sampleCount: r.sampleCount,
						overallScore5: r.overallScore5,
						normMerPct: r.normMerPct,
						semMerPct: r.semMerPct,
						unifiedMerPct: r.unifiedMerPct,
						criticalErrorRatePct: r.criticalErrorRatePct,
						fmtMerPct: r.fmtMerPct,
						subRatePct: r.subRatePct,
						delRatePct: r.delRatePct,
						insRatePct: r.insRatePct,
						entityFnrPct: r.entityFnrPct,
						rtfxThroughput: r.rtfxThroughput,
						decodeCostMsPerSec: r.decodeCostMsPerSec,
						hourlyPriceUsd: r.hourlyPriceUsd,
						ttftP50Ms: r.ttftP50Ms,
						wfcP50Ms: r.wfcP50Ms,
						stableLatencyP50Ms: r.stableLatencyP50Ms,
						stableLatencyP90Ms: r.stableLatencyP90Ms,
						revisionLagP50Ms: r.revisionLagP50Ms,
						wbeMaeMs: r.wbeMaeMs,
						wtsF1_100msPct: r.wtsF1_100msPct,
						neMean: r.neMean,
						optimal: r.isParetoOptimal,
						redlinePassed: r.redline.passed,
						redlineReason: r.redline.reasons[0] ?? null,
						color: swatch.cssColor,
						xMetric: activeXMetric,
						hasVocab: r.hasVocab,
						vocabShortLabel: r.vocabShortLabel,
						bWerPct: r.bWerPct,
					}
				}),
		[leaderboardRows, providers, activeXMetric],
	)

	const { paretoData, paretoStats } = useMemo(() => {
		const xs = rawParetoData.map((d) => d.rawX)
		const ys = rawParetoData.map((d) => d.rawY)
		const xMinSpan = activeXMetric === 'hourly_price' ? 0.5 : trackMode === 'batch' ? 10 : 200
		const xRange = computeFrontierAxisRange(xs, {
			minSpan: xMinSpan,
			scaleMode: frontierScaleMode,
			allowZeroExact: activeXMetric === 'hourly_price',
			allowClamp: activeXMetric !== 'hourly_price',
		})
		const yRange = computeFrontierAxisRange(ys, {
			minSpan: 4,
			scaleMode: frontierScaleMode,
			allowClamp: true,
		})
		let clippedCount = 0
		const mapped: ParetoPointDatum[] = rawParetoData.map((d) => {
			const clampedX = xRange.clampMax !== null && d.rawX > xRange.clampMax
			const clampedY = yRange.clampMax !== null && d.rawY > yRange.clampMax
			if (clampedX || clampedY) clippedCount++
			return {
				...d,
				x: clampedX && xRange.clampMax !== null ? xRange.clampMax : d.rawX,
				y: clampedY && yRange.clampMax !== null ? yRange.clampMax : d.rawY,
				clampedX,
				clampedY,
			}
		})
		return {
			paretoData: mapped,
			paretoStats: {
				xDomain: xRange.domain,
				yDomain: yRange.domain,
				medianX: xRange.median,
				medianY: yRange.median,
				clippedCount,
			},
		}
	}, [rawParetoData, trackMode, activeXMetric, frontierScaleMode])

	const paretoFrontierLine = useMemo(
		() => [...paretoData].filter((d) => d.optimal).sort((a, b) => a.x - b.x),
		[paretoData],
	)

	const breakdownData: BreakdownBarDatum[] = useMemo(
		() =>
			leaderboardRows.map((r) => {
				const identity = resolveModelIdentity(r.providerId, providers)
				return {
					runId: r.runId,
					label: compactModelTickLabel(identity.canonicalName),
					providerId: r.providerId,
					vendorId: identity.vendorId,
					vendorName: identity.vendorName,
					displayName: identity.canonicalName,
					timestamp: formatRunTimestamp(r.startedAt, r.runId),
					datasetId: r.datasetId,
					color: getRunSwatch(r.runId).cssColor,
					subPct: r.subRatePct ?? 0,
					delPct: r.delRatePct ?? 0,
					insPct: r.insRatePct ?? 0,
					fmtGapPct: r.fmtGapPct ?? 0,
					unifiedMerPct: r.unifiedMerPct ?? r.normMerPct ?? 0,
					semMerPct: r.semMerPct ?? r.normMerPct ?? 0,
					normMerPct: r.normMerPct ?? 0,
					fmtMerPct: r.fmtMerPct ?? 0,
					entityFnrPct: r.entityFnrPct ?? 0,
					tail3MissPct:
						r.tail3ExactPct !== null ? Number(Math.max(0, 100 - r.tail3ExactPct).toFixed(2)) : 0,
					wfcP50Ms: Math.round(r.wfcP50Ms ?? 0),
					revisionLagP50Ms: r.revisionLagP50Ms ?? 0,
					stableP50Ms: Math.round(r.stableLatencyP50Ms ?? 0),
					ttftP50Ms: Math.round(r.ttftP50Ms ?? 0),
					endpointP50Ms: Math.round(r.endpointP50Ms ?? 0),
					stableP90Ms: Math.round(r.stableLatencyP90Ms ?? 0),
					sampleCount: r.sampleCount,
				}
			}),
		[leaderboardRows, providers],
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
			return p90s.length > 0
				? t('leaderboard.pill.bestP90', { ms: Math.round(Math.min(...p90s)) })
				: null
		}
		const rtfxs = leaderboardRows
			.map((r) => r.rtfxThroughput)
			.filter((v): v is number => v !== null)
		return rtfxs.length > 0
			? t('leaderboard.pill.peakRtfx', { rtfx: Math.max(...rtfxs).toFixed(1) })
			: null
	}, [leaderboardRows, trackMode, t])

	const leaderboardCols = useMemo<DataTableColumn<LeaderboardRow>[]>(
		() => [
			{
				id: 'run',
				header: t('leaderboard.table.col.runModel'),
				wrap: true,
				accessor: (row) => (
					<div className="space-y-1">
						<RunBadge
							runId={row.runId}
							providerId={row.providerId}
							startedAt={row.startedAt}
							showTime
							onClick={() => onOpenRunDetail(row.runId)}
						/>
						<div className="flex flex-wrap items-center gap-1">
							<ModelChip providerId={row.providerId} size="sm" wrap />
							{runsById.get(row.runId) ? (
								<>
									<ModelParamsBadge run={runsById.get(row.runId)!.run} />
									<VocabBadge
										run={runsById.get(row.runId)!.run}
										vocab={runsById.get(row.runId)!.vocab}
										showBaseline
									/>
								</>
							) : row.hasVocab ? (
								<VocabBadge
									run={{
										invokeConfig: {
											hotwords: Array.from({ length: row.hotwordCount }, () => ''),
											hotwordSource: row.hotwordSource,
										},
									}}
								/>
							) : null}
							<RunHealthBadge health={row.health} />
							{row.isParetoOptimal ? (
								<InfoBadge
									tone="success"
									variant="soft"
									dot
									tooltip={describeParetoTooltip(locale)}
								>
									{t('leaderboard.table.paretoBadge')}
								</InfoBadge>
							) : null}
						</div>
					</div>
				),
				sortValue: (row) => row.startedAt,
			},
			{
				id: 'dataset',
				header: t('leaderboard.triangle.suite'),
				wrap: true,
				accessor: (row) => (
					<div className="flex flex-wrap items-center gap-1">
						<SuiteChip datasetId={row.datasetId} size="sm" wrap />
						<CountPill count={row.sampleCount} tooltip={t('leaderboard.table.casesCountTooltip')} />
					</div>
				),
				sortValue: (row) => row.datasetId,
			},
			{
				id: 'mer',
				header:
					metricTrack === 'formatted'
						? t('leaderboard.table.col.fmtRuleMer')
						: t('leaderboard.table.col.unifiedRuleSem'),
				textAlign: 'end',
				wrap: true,
				accessor: (row) => (
					<div className="flex flex-col items-end gap-1">
						{metricTrack === 'normalized' &&
						row.merPct === null &&
						row.umerStatus === 'missing_dimension' ? (
							<>
								<InfoBadge
									tone="warning"
									variant="soft"
									dot
									tooltip={t('leaderboard.table.rulePendingTooltip')}
								>
									{t('leaderboard.axes.missingSemBadge')}
								</InfoBadge>
								<div className="flex flex-wrap items-center justify-end gap-1">
									{row.provisionalMerPct !== null ? (
										<span className="whitespace-nowrap text-basalt-xs text-basalt-muted-foreground tabular-nums">
											{t('leaderboard.axes.provisionalPrefix', {
												pct: row.provisionalMerPct.toFixed(2),
											})}
										</span>
									) : null}
									{onComputeSemMer ? (
										<Button
											type="button"
											size="sm"
											variant="ghost"
											disabled={computingSem}
											className="text-basalt-xs"
											onClick={() => onComputeSemMer([row.runId])}
										>
											<Sparkles className="mr-1 size-3 shrink-0" />
											{t('leaderboard.axes.computeSem')}
										</Button>
									) : null}
								</div>
							</>
						) : (
							<>
								<div className="flex items-center gap-1">
									<MerBadge pct={row.merPct} />
									{metricTrack === 'normalized' && row.semanticStatus === 'pending' ? (
										<InfoBadge
											tone="neutral"
											variant="outline"
											tooltip={t('leaderboard.table.rulePendingTooltip')}
										>
											{t('leaderboard.table.ruleBadge')}
										</InfoBadge>
									) : null}
								</div>
								<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
									{metricTrack === 'formatted'
										? t('leaderboard.table.ruleOnlySub', {
												rule: row.normMerPct !== null ? `${row.normMerPct.toFixed(2)}%` : '—',
											})
										: row.semMerPct !== null
											? `${t('leaderboard.table.ruleSemSub', {
													rule: row.normMerPct !== null ? `${row.normMerPct.toFixed(1)}%` : '—',
													sem: `${row.semMerPct.toFixed(1)}%`,
												})}${
													row.criticalErrorRatePct !== null
														? t('leaderboard.table.cerSuffix', {
																cer: row.criticalErrorRatePct.toFixed(1),
															})
														: ''
												}`
											: t('leaderboard.table.fmtSemPendingSub', {
													fmt: row.fmtMerPct !== null ? `${row.fmtMerPct.toFixed(2)}%` : '—',
												})}
								</span>
							</>
						)}
					</div>
				),
				sortValue: (row) => row.merPct ?? 999,
			},
			{
				id: 'score5',
				header: t('leaderboard.table.col.score'),
				textAlign: 'end',
				accessor: (row) =>
					row.overallScore5 !== null ? (
						<InfoBadge
							tone="info"
							variant="soft"
							className="tabular-nums"
							tooltip={describeScore5Tooltip(row.overallScore5, locale)}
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
				header: t('leaderboard.table.col.sdiEntity'),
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
								{t('leaderboard.table.entityFnrSub', { pct: row.entityFnrPct.toFixed(1) })}
							</span>
						) : null}
					</div>
				),
				sortValue: (row) => row.subRatePct ?? 999,
			},
			{
				id: 'perf',
				header:
					trackMode === 'streaming'
						? t('leaderboard.table.col.ttftStable')
						: t('leaderboard.table.col.rtfxCost'),
				textAlign: 'end',
				accessor: (row) =>
					trackMode === 'streaming' ? (
						<div className="flex flex-col items-end gap-1">
							<div className="flex flex-wrap items-center justify-end gap-1">
								<MetricPill
									label="TTFT"
									value={row.ttftP50Ms !== null ? `${Math.round(row.ttftP50Ms)}ms` : '—'}
									tone="info"
								/>
								{row.wfcP50Ms !== null ? (
									<MetricPill label="WFC" value={`${Math.round(row.wfcP50Ms)}ms`} />
								) : null}
							</div>
							<div className="flex flex-wrap items-center justify-end gap-1">
								{row.revisionLagP50Ms !== null ? (
									<MetricPill
										label="Δ"
										value={`+${row.revisionLagP50Ms}ms`}
										tone={
											row.revisionLagP50Ms <= 150
												? 'success'
												: row.revisionLagP50Ms >= 800
													? 'warning'
													: 'neutral'
										}
									/>
								) : null}
								<MetricPill
									label="P90"
									value={
										row.stableLatencyP90Ms !== null
											? `${Math.round(row.stableLatencyP90Ms)}ms`
											: '—'
									}
								/>
							</div>
						</div>
					) : row.rtfxThroughput !== null ? (
						<div className="flex flex-col items-end gap-1">
							<InfoBadge
								tone="info"
								variant="outline"
								className="tabular-nums"
								tooltip={describeRtfxTooltip(row.rtfxThroughput, locale)}
							>
								{row.rtfxThroughput.toFixed(1)}x
							</InfoBadge>
							{row.wbeMaeMs !== null ? (
								<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
									MAE {Math.round(row.wbeMaeMs)}ms
									{row.wtsF1_100msPct !== null ? ` · WTS ${row.wtsF1_100msPct.toFixed(0)}%` : ''}
								</span>
							) : row.decodeCostMsPerSec !== null ? (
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
				header: t('leaderboard.table.col.redlines'),
				accessor: (row) => (
					<InfoBadge
						tone={row.redline.passed ? 'success' : 'danger'}
						variant="soft"
						dot
						className="whitespace-nowrap"
						tooltip={describeRedlineGuardTooltip(row.redline.passed, row.redline.reasons, locale)}
					>
						{row.redline.passed
							? t('leaderboard.tooltip.pass')
							: (row.redline.reasons[0] ?? t('leaderboard.tooltip.fail'))}
					</InfoBadge>
				),
			},
			{
				id: 'inspect',
				header: t('leaderboard.table.col.actions'),
				sortable: false,
				wrap: true,
				textAlign: 'end',
				accessor: (row) => (
					<div className="flex flex-wrap items-center justify-end gap-1">
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => onOpenRunDetail(row.runId)}
						>
							{t('leaderboard.table.detailsBtn')}
						</Button>
						<Button type="button" size="sm" variant="ghost" onClick={() => onOpenReplay(row.runId)}>
							{t('leaderboard.table.replayBtn')}
						</Button>
					</div>
				),
			},
		],
		[
			metricTrack,
			trackMode,
			runsById,
			onOpenRunDetail,
			onOpenReplay,
			onComputeSemMer,
			computingSem,
			locale,
			t,
		],
	)

	const effectiveExcluded = useMemo(
		() => (hideExcluded ? excludedRunIds : []),
		[hideExcluded, excludedRunIds],
	)

	const scenarioChampions = useMemo(
		() =>
			lens === 'overall'
				? buildScenarioChampions({
						providers,
						datasets: overallDatasets,
						runs: overallRuns,
						excludedRunIds: effectiveExcluded,
						trackMode,
						umerConfig,
						includeParamVariants,
						locale,
					})
				: [],
		[
			lens,
			providers,
			overallDatasets,
			overallRuns,
			effectiveExcluded,
			trackMode,
			umerConfig,
			includeParamVariants,
			locale,
		],
	)

	const standingsPrimaryMetric = activeFocus ? focusLensPrimaryMetric(activeFocus.id) : 'mer'
	const modelStandings = useMemo(
		() =>
			buildModelStandings({
				providers,
				datasets: scopedDatasets,
				runs: scopedRuns,
				excludedRunIds: effectiveExcluded,
				trackMode,
				vocabFilter: standingsVocabMode,
				vocabAxisMode,
				activeVocabByDataset,
				pinnedVocabId,
				includeParamVariants,
				umerConfig,
				rankBy: standingsPrimaryMetric,
				locale,
			}),
		[
			providers,
			scopedDatasets,
			scopedRuns,
			effectiveExcluded,
			trackMode,
			standingsVocabMode,
			vocabAxisMode,
			activeVocabByDataset,
			pinnedVocabId,
			includeParamVariants,
			umerConfig,
			standingsPrimaryMetric,
			locale,
		],
	)

	const regimeMatrix = useMemo(() => {
		const useFocus = focusRegimes.length > 0
		return buildOperatingRegimeMatrix({
			providers,
			datasets: useFocus ? focusDatasets : overallDatasets,
			runs: useFocus ? filterRunsByDatasets(runs, focusDatasets) : overallRuns,
			excludedRunIds: effectiveExcluded,
			trackMode,
			...(useFocus ? { regimes: focusRegimes } : {}),
			umerConfig,
			includeParamVariants,
			locale,
		})
	}, [
		providers,
		focusRegimes,
		focusDatasets,
		overallDatasets,
		runs,
		overallRuns,
		effectiveExcluded,
		trackMode,
		umerConfig,
		includeParamVariants,
		locale,
	])

	const suiteHeatmapMeta = useMemo(
		() =>
			matrixView === 'suites'
				? buildModelSuiteHeatmap(
						providers,
						overallDatasets,
						overallRuns,
						effectiveExcluded,
						trackMode,
						suiteMatrixMetric,
						suiteMatrixVocab,
						locale,
						{
							umerConfig,
							...(suiteMatrixVocab !== 'vocab_delta'
								? {
										vocabAxisMode:
											suiteMatrixVocab === 'baseline'
												? 'baseline'
												: suiteMatrixVocab === 'vocab'
													? vocabAxisMode === 'active_latest'
														? 'active_latest'
														: 'any_vocab'
													: 'all',
										activeVocabByDataset,
									}
								: { activeVocabByDataset }),
							includeParamVariants,
						},
					)
				: null,
		[
			matrixView,
			providers,
			overallDatasets,
			overallRuns,
			effectiveExcluded,
			trackMode,
			suiteMatrixMetric,
			suiteMatrixVocab,
			umerConfig,
			vocabAxisMode,
			activeVocabByDataset,
			includeParamVariants,
			locale,
		],
	)

	const selectLens = (next: LeaderboardLensId) => {
		setLensChoice(next)
		setSelectedProviders([])
		if (leaderboardDataset !== 'all') {
			setLeaderboardDataset('all')
			syncLeaderboardUrl(trackMode, 'all')
		}
	}
	const lensLabel = t(LENS_LABEL_KEYS[lens])

	const frontierNodeShape = useMemo(() => renderVendorFrontierNode(), [])
	const breakdownAxisTick = useMemo(() => renderRunAxisTick(breakdownData), [breakdownData])

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title={t('leaderboard.title')}
				description={t('leaderboard.description')}
				actions={
					<div className="flex flex-wrap items-center gap-2">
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
					</div>
				}
			/>

			{/* 4 Orthogonal Axes Control Bar */}
			<LayerCard className="w-full" data-testid="four-axis-bar">
				<LayerCard.Body className="space-y-3">
					<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
						{/* Axis 1: Model & Params */}
						<div className="min-w-0 space-y-2">
							<div className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
								{t('leaderboard.axes.modelParams')}
							</div>
							<div className="flex flex-wrap items-center gap-2">
								<ToggleGroup
									type="single"
									value={trackMode}
									onValueChange={(v) => {
										if (v === 'batch' || v === 'streaming') {
											setTrackMode(v)
											setSelectedProviders([])
											setLeaderboardDataset('all')
											setPinnedVocabId(null)
											syncLeaderboardUrl(v, 'all')
										}
									}}
								>
									<ToggleGroupItem value="batch">{t('leaderboard.track.batch')}</ToggleGroupItem>
									<ToggleGroupItem value="streaming">
										{t('leaderboard.track.streaming')}
									</ToggleGroupItem>
								</ToggleGroup>
								<Button
									type="button"
									size="sm"
									variant={includeParamVariants ? 'secondary' : 'outline'}
									aria-pressed={includeParamVariants}
									onClick={() => setIncludeParamVariants((v) => !v)}
									className="text-basalt-xs"
								>
									{includeParamVariants
										? t('leaderboard.axes.includeVariants')
										: t('leaderboard.axes.defaultParamsOnly')}
								</Button>
							</div>
						</div>

						{/* Axis 2: Eval Formula / UMER */}
						<div className="min-w-0 space-y-2">
							<div className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
								{t('leaderboard.axes.evalDim')}
							</div>
							<div className="flex flex-wrap items-center gap-2">
								{onUmerConfigChange ? (
									<UmerWeightPopover
										value={umerConfig}
										presets={umerPresets}
										onChange={onUmerConfigChange}
										onPresetsChanged={onUmerPresetsChanged}
									/>
								) : null}
							</div>
						</div>

						{/* Axis 3: Suite */}
						<div className="min-w-0 space-y-2">
							<div className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
								{t('leaderboard.axes.suite')}
							</div>
							<div className="flex flex-wrap items-center gap-2">
								{lens === 'overall' && mixedSuiteSizes ? (
									<ScrollableControl>
										<ToggleGroup
											type="single"
											value={suiteScope}
											onValueChange={(v) => {
												if (v === 'core_small' || v === 'large' || v === 'all') {
													setSuiteScopeOverride(v)
													const nextDatasets = filterDatasetsByScope(realDatasets, v)
													if (
														leaderboardDataset !== 'all' &&
														!nextDatasets.some((d) => d.datasetId === leaderboardDataset)
													) {
														setLeaderboardDataset('all')
														setPinnedVocabId(null)
														syncLeaderboardUrl(trackMode, 'all')
													}
												}
											}}
										>
											<ToggleGroupItem value="core_small">
												{t('leaderboard.scope.coreSmall', { count: smallSuiteCount })}
											</ToggleGroupItem>
											<ToggleGroupItem value="large">
												{t('leaderboard.scope.large', { count: largeSuiteCount })}
											</ToggleGroupItem>
											<ToggleGroupItem value="all">
												{t('leaderboard.scope.all', { count: realDatasets.length })}
											</ToggleGroupItem>
										</ToggleGroup>
									</ScrollableControl>
								) : null}
							</div>
						</div>

						{/* Axis 4: Vocab Version */}
						<div className="min-w-0 space-y-2">
							<div className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
								{t('leaderboard.axes.vocab')}
							</div>
							<div className="flex flex-wrap items-center gap-2">
								<ScrollableControl>
									<ToggleGroup
										type="single"
										value={vocabAxisMode === 'pinned' ? 'all' : vocabAxisMode}
										onValueChange={(v) => {
											if (
												v === 'baseline' ||
												v === 'active_latest' ||
												v === 'any_vocab' ||
												v === 'all'
											) {
												setVocabAxisMode(v)
												setPinnedVocabId(null)
											}
										}}
									>
										<ToggleGroupItem value="baseline">
											{t('leaderboard.vocab.baseline')}
										</ToggleGroupItem>
										<ToggleGroupItem value="active_latest">
											{t('leaderboard.axes.vocabActive')}
										</ToggleGroupItem>
										<ToggleGroupItem value="any_vocab">
											{t('leaderboard.axes.vocabAny')}
										</ToggleGroupItem>
										<ToggleGroupItem value="all">{t('leaderboard.vocab.all')}</ToggleGroupItem>
									</ToggleGroup>
								</ScrollableControl>
								{pinnedSuiteVocabOptions.length > 0 ? (
									<Select
										value={pinnedVocabId ?? '__unpinned__'}
										onValueChange={(val) => {
											if (val === '__unpinned__') {
												setPinnedVocabId(null)
												if (vocabAxisMode === 'pinned') setVocabAxisMode('all')
											} else {
												setPinnedVocabId(val)
												setVocabAxisMode('pinned')
											}
										}}
									>
										<SelectTrigger className="w-44 text-basalt-xs">
											<SelectValue placeholder={t('leaderboard.axes.vocabPinnedPlaceholder')} />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="__unpinned__">
												{t('leaderboard.axes.vocabPinnedPlaceholder')}
											</SelectItem>
											{pinnedSuiteVocabOptions.map((v) => (
												<SelectItem key={v.vocabId} value={v.vocabId}>
													{v.vocabId === VOCAB_NONE_ID
														? t('leaderboard.vocab.baseline')
														: `${v.versionLabel} · ${v.termCount}t${v.isActive ? ' ★' : ''}`}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								) : null}
							</div>
						</div>
					</div>

					{focusOptions.length > 0 ? (
						<div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-basalt-border/60 pt-3">
							<ScrollableControl>
								<ToggleGroup
									type="single"
									value={lens}
									aria-label={t('leaderboard.lens.label')}
									onValueChange={(v) => {
										if (v === 'overall' || focusOptions.some((o) => o.id === v)) {
											selectLens(v as LeaderboardLensId)
											setPinnedVocabId(null)
										}
									}}
								>
									<ToggleGroupItem value="overall">{t(LENS_LABEL_KEYS.overall)}</ToggleGroupItem>
									{focusOptions.map((opt) => (
										<ToggleGroupItem key={opt.id} value={opt.id} className="gap-2">
											<span>{t(LENS_LABEL_KEYS[opt.id])}</span>
											<span className="tabular-nums opacity-60">{opt.sampleCount}</span>
										</ToggleGroupItem>
									))}
								</ToggleGroup>
							</ScrollableControl>
							<p className="text-basalt-xs text-basalt-muted-foreground">
								{activeFocus
									? activeFocus.description ||
										t('leaderboard.matrix.suiteCases', { count: activeFocus.sampleCount })
									: t('leaderboard.lens.overallDesc')}
							</p>
						</div>
					) : null}
				</LayerCard.Body>
			</LayerCard>

			{lens === 'overall' ? (
				<ScenarioChampionsStrip champions={scenarioChampions} onOpenRunDetail={onOpenRunDetail} />
			) : null}

			<ModelStandingsCard
				{...(activeFocus
					? { title: t('leaderboard.standings.lensTitle', { lens: lensLabel }) }
					: {})}
				{...(standingsPrimaryMetric === 'false_emission'
					? { note: t('leaderboard.lens.redlineRankNote') }
					: {})}
				standings={modelStandings}
				trackMode={trackMode}
				vocabMode={standingsVocabMode}
				vocabAxisMode={vocabAxisMode}
				primaryMetric={standingsPrimaryMetric}
				onComputeSemMer={onComputeSemMer}
				computingSem={computingSem}
				onOpenRunDetail={onOpenRunDetail}
			/>

			{overallDatasets.length > 0 || focusDatasets.length > 0 ? (
				<LayerCard className="w-full">
					<LayerCard.Header divided>
						<div className="flex flex-wrap items-center gap-2">
							<LayerCard.Title>
								{matrixView === 'regimes'
									? t('leaderboard.matrix.regimesTitle')
									: t('leaderboard.matrix.suitesTitle')}
							</LayerCard.Title>
							<CountPill
								count={
									matrixView === 'regimes'
										? t('leaderboard.matrix.regimesCount', {
												count: regimeMatrix.regimes.length,
											})
										: t('leaderboard.matrix.coveredCount', {
												measured: suiteHeatmapMeta?.measuredCells ?? 0,
												total: suiteHeatmapMeta?.totalCells ?? 0,
											})
								}
								tone="info"
								tooltip={
									matrixView === 'regimes'
										? t('leaderboard.matrix.regimesTooltip')
										: t('leaderboard.matrix.suitesTooltip')
								}
							/>
						</div>
						<div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
							<ToggleGroup
								type="single"
								value={matrixView}
								onValueChange={(v) => {
									if (v === 'regimes' || v === 'suites') setMatrixView(v)
								}}
							>
								<ToggleGroupItem value="regimes">
									{t('leaderboard.matrix.byCondition')}
								</ToggleGroupItem>
								<ToggleGroupItem value="suites">{t('leaderboard.matrix.bySuite')}</ToggleGroupItem>
							</ToggleGroup>
							{matrixView === 'suites' ? (
								<>
									<ScrollableControl>
										<ToggleGroup
											type="single"
											value={suiteMatrixVocab}
											onValueChange={(v) => {
												if (
													v === 'baseline' ||
													v === 'vocab' ||
													v === 'vocab_delta' ||
													v === 'all'
												) {
													setSuiteMatrixVocab(v)
												}
											}}
										>
											<ToggleGroupItem value="baseline">
												{t('leaderboard.vocab.baseline')}
											</ToggleGroupItem>
											<ToggleGroupItem value="vocab">
												{t('leaderboard.vocab.plusVocab')}
											</ToggleGroupItem>
											<ToggleGroupItem value="vocab_delta">
												{t('leaderboard.vocab.vocabDelta')}
											</ToggleGroupItem>
											<ToggleGroupItem value="all">{t('leaderboard.vocab.all')}</ToggleGroupItem>
										</ToggleGroup>
									</ScrollableControl>
									{suiteMatrixVocab !== 'vocab_delta' ? (
										<ScrollableControl>
											<ToggleGroup
												type="single"
												value={suiteMatrixMetric}
												onValueChange={(v) => {
													if (
														v === 'norm_mer' ||
														v === 'score5' ||
														v === 'speed' ||
														v === 'alignment'
													) {
														setSuiteMatrixMetric(v)
													}
												}}
											>
												<ToggleGroupItem value="norm_mer">
													{t('leaderboard.metric.unifiedMer')}
												</ToggleGroupItem>
												<ToggleGroupItem value="score5">
													{t('leaderboard.metric.score5')}
												</ToggleGroupItem>
												<ToggleGroupItem value="speed">
													{trackMode === 'streaming'
														? t('leaderboard.metric.latency')
														: t('leaderboard.metric.rtfx')}
												</ToggleGroupItem>
												<ToggleGroupItem value="alignment">
													{trackMode === 'streaming'
														? t('leaderboard.metric.revisionLag')
														: t('leaderboard.metric.wbeMae')}
												</ToggleGroupItem>
											</ToggleGroup>
										</ScrollableControl>
									) : null}
								</>
							) : null}
						</div>
					</LayerCard.Header>
					{matrixView === 'regimes' ? (
						<OperatingRegimeMatrixTable
							matrix={regimeMatrix}
							trackMode={trackMode}
							onOpenRunDetail={onOpenRunDetail}
							onSelectLens={selectLens}
						/>
					) : (
						<ModelSuiteHeatmapTable
							providers={providers}
							datasets={overallDatasets}
							runs={overallRuns}
							excludedRunIds={effectiveExcluded}
							trackMode={trackMode}
							metric={suiteMatrixMetric}
							vocabFilter={suiteMatrixVocab}
							matrix={suiteHeatmapMeta}
							onOpenRunDetail={onOpenRunDetail}
						/>
					)}
				</LayerCard>
			) : null}

			{trackMode === 'streaming' ? (
				<StreamingTriangleCard
					runs={scopedRuns}
					providers={providers}
					excludedRunIds={effectiveExcluded}
					onOpenRunDetail={onOpenRunDetail}
				/>
			) : null}

			<SectionRule title={t('leaderboard.explorer.title')} hint={t('leaderboard.explorer.hint')} />

			<LayerCard className="w-full">
				<LayerCard.Body className="space-y-3">
					<div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
						<div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
							<Select
								value={leaderboardDataset}
								onValueChange={(ds) => {
									setLeaderboardDataset(ds)
									setPinnedVocabId(null)
									syncLeaderboardUrl(trackMode, ds)
								}}
							>
								<SelectTrigger className="w-full sm:w-55">
									<SelectValue placeholder={t('leaderboard.filters.allSuites')} />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">{t('leaderboard.filters.allSuites')}</SelectItem>
									{filterOptions.datasets.map((ds) => (
										<SelectItem key={ds} value={ds}>
											<SuiteLabel datasetId={ds} size="sm" />
										</SelectItem>
									))}
								</SelectContent>
							</Select>

							<ScrollableControl>
								<ToggleGroup
									type="single"
									value={scope}
									onValueChange={(v) => {
										if (v === 'all' || v === 'best_per_model' || v === 'latest_per_model') {
											setScope(v)
										}
									}}
								>
									<ToggleGroupItem value="all">{t('leaderboard.filters.allRuns')}</ToggleGroupItem>
									<ToggleGroupItem value="best_per_model">
										{t('leaderboard.filters.bestPerModel')}
									</ToggleGroupItem>
									<ToggleGroupItem value="latest_per_model">
										{t('leaderboard.filters.latestPerModel')}
									</ToggleGroupItem>
								</ToggleGroup>
							</ScrollableControl>

							<Select value={minSamples} onValueChange={setMinSamples}>
								<SelectTrigger className="w-35">
									<SelectValue placeholder={t('leaderboard.filters.minCases')} />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="0">{t('leaderboard.filters.allSizes')}</SelectItem>
									<SelectItem value="20">
										{t('leaderboard.filters.minCasesCount', { count: 20 })}
									</SelectItem>
									<SelectItem value="50">
										{t('leaderboard.filters.minCasesCount', { count: 50 })}
									</SelectItem>
									<SelectItem value="100">
										{t('leaderboard.filters.minCasesCount', { count: 100 })}
									</SelectItem>
								</SelectContent>
							</Select>

							<Button
								type="button"
								variant={redlineOnly ? 'default' : 'outline'}
								onClick={() => setRedlineOnly((v) => !v)}
							>
								<ShieldCheck className="mr-1 size-3.5" />
								{t('leaderboard.filters.passOnly')}
							</Button>

							{excludedRunIds.length > 0 ? (
								<Button
									type="button"
									variant={!hideExcluded ? 'default' : 'outline'}
									onClick={() => setHideExcluded((v) => !v)}
								>
									{hideExcluded
										? t('leaderboard.filters.showExcluded', { count: excludedRunIds.length })
										: t('leaderboard.filters.showingExcluded', { count: excludedRunIds.length })}
								</Button>
							) : null}

							{hasActiveFilters ? (
								<Button type="button" variant="ghost" onClick={resetFilters}>
									<RotateCcw className="mr-1 size-3.5" />
									{t('common.reset')}
								</Button>
							) : null}
						</div>

						<div className="flex flex-wrap items-center gap-2">
							<MetricPill
								value={t('leaderboard.pill.runsCount', {
									matched: leaderboardRows.length,
									total: filterOptions.totalInTrack,
								})}
								tone="neutral"
								tooltip={t('leaderboard.pill.runsCountTooltip')}
							/>
							<MetricPill
								value={t('leaderboard.pill.paretoCount', { count: paretoCount })}
								tone="success"
								tooltip={describeParetoTooltip(locale)}
							/>
							{bestMerRow?.merPct !== null && bestMerRow ? (
								<MetricPill
									label={t('leaderboard.pill.bestMer')}
									value={`${bestMerRow.merPct.toFixed(2)}%`}
									tone="info"
									tooltip={describeMetricLabelTooltip('Best MER', locale)}
								/>
							) : null}
							{bestPerfLabel ? (
								<MetricPill
									value={bestPerfLabel}
									tone="neutral"
									tooltip={t('leaderboard.pill.bestPerfTooltip')}
								/>
							) : null}
						</div>
					</div>

					{filterOptions.providers.length >= 2 ? (
						<div className="flex flex-wrap items-center gap-2 border-t border-basalt-border/60 pt-3">
							<span className="mr-1 text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
								{t('leaderboard.filters.modelsLabel')}
							</span>
							<Button
								type="button"
								size="sm"
								variant={selectedProviders.length === 0 ? 'secondary' : 'outline'}
								aria-pressed={selectedProviders.length === 0}
								onClick={() => setSelectedProviders([])}
							>
								{t('leaderboard.filters.allModels')}
							</Button>
							{filterOptions.providers.map((item) => {
								const identity = resolveModelIdentity(item.providerId, providers)
								const active = selectedProviders.includes(item.providerId)
								return (
									<Button
										key={item.providerId}
										type="button"
										size="sm"
										variant={active ? 'secondary' : 'outline'}
										aria-pressed={active}
										onClick={() => toggleProviderFilter(item.providerId)}
										className="gap-2"
									>
										<VendorLogo
											vendorId={identity.vendorId}
											vendorName={identity.vendorName}
											size={14}
										/>
										<span>{identity.canonicalName}</span>
										<span className="tabular-nums opacity-70">{item.count}</span>
									</Button>
								)
							})}
						</div>
					) : null}
				</LayerCard.Body>
			</LayerCard>

			{chartsReady ? (
				<>
					<FrontierChartCard
						trackMode={trackMode}
						activeXMetric={activeXMetric}
						scaleMode={frontierScaleMode}
						paretoData={paretoData}
						paretoFrontierLine={paretoFrontierLine}
						paretoStats={paretoStats}
						frontierNodeShape={frontierNodeShape}
						onXMetricChange={setXMetric}
						onScaleModeChange={setFrontierScaleMode}
						onOpenRunDetail={onOpenRunDetail}
					/>

					<ErrorAnatomyChartCard
						trackMode={trackMode}
						leaderboardPanel={leaderboardPanel}
						breakdownData={breakdownData}
						breakdownAxisTick={breakdownAxisTick}
						onPanelChange={setLeaderboardPanel}
					/>
				</>
			) : (
				<>
					<LeaderboardChartCardSkeleton variant="frontier" />
					<LeaderboardChartCardSkeleton variant="anatomy" />
				</>
			)}

			<LayerCard className="w-full">
				<LayerCard.Header divided>
					<div className="flex items-center gap-2">
						<LayerCard.Title>{t('leaderboard.table.title')}</LayerCard.Title>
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
					aria-label={t('leaderboard.table.ariaLabel')}
				/>
			</LayerCard>
		</div>
	)
}
