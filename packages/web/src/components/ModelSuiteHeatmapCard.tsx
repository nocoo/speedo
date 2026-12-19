import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import type {
	DatasetCatalogEntry,
	EvalMode,
	ProviderDescriptor,
	RunSummaryItem,
} from '@speedo/shared'
import { memo, useMemo, useState } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import type { I18nParams, MessageKey } from '../i18n/index.ts'
import {
	buildModelSuiteHeatmap,
	type HeatmapCell,
	type HeatmapMetricMode,
	type HeatmapVocabMode,
	type ModelSuiteHeatmapData,
} from '../viewmodels/dashboards.state.ts'
import { CountPill, InfoTooltip } from './MetricBadges.tsx'
import { ModelChip } from './ModelChip.tsx'
import { SuiteChip } from './SuiteChip.tsx'

function heatCellClass(cell: HeatmapCell): string {
	if (cell.status === 'unsupported') {
		return 'border-basalt-border/40 bg-basalt-muted/25 text-basalt-muted-foreground/70'
	}
	if (cell.status === 'missing') {
		return 'border-basalt-border/40 bg-basalt-background/40 text-basalt-muted-foreground/60'
	}
	const ring = !cell.redlinePassed ? ' ring-1 ring-rose-500/70' : ''
	if (cell.heat === null) {
		return `border-basalt-border/60 bg-basalt-muted/40 text-basalt-muted-foreground${ring}`
	}
	if (cell.heat <= 0.25) {
		return `border-emerald-500/35 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300${ring}`
	}
	if (cell.heat <= 0.55) {
		return `border-sky-500/30 bg-sky-500/12 text-sky-700 hover:bg-sky-500/20 dark:text-sky-300${ring}`
	}
	if (cell.heat <= 0.8) {
		return `border-amber-500/35 bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300${ring}`
	}
	return `border-rose-500/35 bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300${ring}`
}

function describeCellTooltip(
	cell: HeatmapCell,
	metric: HeatmapMetricMode,
	mode: EvalMode,
	vocabFilter: HeatmapVocabMode,
	t: (key: MessageKey, params?: I18nParams) => string,
): string {
	if (cell.status === 'unsupported') {
		return t('leaderboard.matrix.heatmapUnsupportedTooltip')
	}
	if (cell.status === 'missing') {
		return t('leaderboard.matrix.heatmapMissingTooltip', { mode, suite: cell.datasetId })
	}
	if (vocabFilter === 'vocab_delta') {
		return t('leaderboard.matrix.heatmapDeltaTooltip', {
			val: cell.displayValue,
			sub: cell.subLabel ?? '',
		})
	}
	const metricLabel =
		metric === 'norm_mer'
			? t('leaderboard.matrix.metricBestMer')
			: metric === 'score5'
				? t('leaderboard.matrix.metricScore5')
				: metric === 'alignment'
					? mode === 'streaming'
						? t('leaderboard.matrix.metricRevisionLag')
						: t('leaderboard.matrix.metricWbeMae')
					: mode === 'streaming'
						? t('leaderboard.matrix.metricStreamLatency')
						: t('leaderboard.matrix.metricBatchRtfx')
	const redlineNote = cell.redlinePassed
		? t('leaderboard.matrix.redlinePass')
		: t('leaderboard.matrix.redlineAlert')
	const vocabNote = cell.hasVocab
		? t('leaderboard.vocab.hotwordsTerms', { count: cell.hotwordCount })
		: t('leaderboard.vocab.baselineNoVocab')
	return t('leaderboard.matrix.heatmapCellTooltip', {
		metric: metricLabel,
		val: cell.displayValue,
		vocab: vocabNote,
		count: cell.sampleCount,
		redline: redlineNote,
	})
}

export const ModelSuiteHeatmapTable = memo(function ModelSuiteHeatmapTable({
	providers,
	datasets,
	runs,
	excludedRunIds,
	trackMode,
	metric,
	vocabFilter,
	matrix: precomputedMatrix,
	onOpenRunDetail,
}: {
	providers: readonly ProviderDescriptor[]
	datasets: readonly DatasetCatalogEntry[]
	runs: readonly RunSummaryItem[]
	excludedRunIds: readonly string[]
	trackMode: EvalMode
	metric: HeatmapMetricMode
	vocabFilter: HeatmapVocabMode
	matrix?: ModelSuiteHeatmapData | null
	onOpenRunDetail: (runId: string) => void
}) {
	const { t, locale } = useI18n()
	const computedMatrix = useMemo(
		() =>
			precomputedMatrix
				? null
				: buildModelSuiteHeatmap(
						providers,
						datasets,
						runs,
						excludedRunIds,
						trackMode,
						metric,
						vocabFilter,
						locale,
					),
		[
			precomputedMatrix,
			providers,
			datasets,
			runs,
			excludedRunIds,
			trackMode,
			metric,
			vocabFilter,
			locale,
		],
	)
	const matrix = precomputedMatrix ?? (computedMatrix as ModelSuiteHeatmapData)

	if (matrix.suites.length === 0 || matrix.rows.length === 0) {
		return (
			<div className="p-6">
				<LayerCard.Empty title={t('leaderboard.matrix.heatmapEmpty')} />
			</div>
		)
	}

	return (
		<div className="overflow-x-auto">
			<table className="w-full border-collapse text-left">
				<thead>
					<tr className="border-b border-basalt-border/70 bg-basalt-muted/30">
						<th className="sticky left-0 z-10 min-w-[200px] bg-basalt-card/95 px-4 py-2.5 text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground backdrop-blur">
							{t('leaderboard.matrix.modelHeader', { mode: trackMode })}
						</th>
						<th className="min-w-[82px] px-2.5 py-2.5 text-center text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
							{vocabFilter === 'vocab_delta'
								? t('leaderboard.matrix.avgDeltaHeader')
								: t('leaderboard.matrix.avgHeader')}
						</th>
						{matrix.suites.map((suite) => (
							<th key={suite.datasetId} className="min-w-[132px] px-2.5 py-2.5 text-center">
								<div className="flex flex-col items-center gap-0.5">
									<SuiteChip datasetId={suite.datasetId} dataset={suite} size="sm" />
									<span className="text-basalt-xs font-normal text-basalt-muted-foreground tabular-nums">
										{t('leaderboard.matrix.suiteCases', { count: suite.sampleCount })}
										{(suite.glossary?.terms.length ?? 0) > 0
											? ` · ${suite.glossary?.terms.length}w`
											: ''}
									</span>
								</div>
							</th>
						))}
					</tr>
				</thead>
				<tbody className="divide-y divide-basalt-border/50">
					{matrix.rows.map((row) => (
						<tr key={row.providerId} className="transition-colors hover:bg-basalt-muted/20">
							<td className="sticky left-0 z-10 bg-basalt-card/95 px-4 py-2.5 backdrop-blur">
								<div className="flex items-center justify-between gap-2">
									<ModelChip providerId={row.providerId} size="md" />
									<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground tabular-nums">
										{row.measuredCount}/{matrix.suites.length}
									</span>
								</div>
							</td>
							<td className="px-2.5 py-2 text-center tabular-nums">
								<span
									className={`text-basalt-sm font-bold ${
										vocabFilter === 'vocab_delta' && row.avgRawValue !== null
											? row.avgRawValue < 0
												? 'text-emerald-700 dark:text-emerald-300'
												: row.avgRawValue > 0
													? 'text-rose-600 dark:text-rose-400'
													: 'text-basalt-muted-foreground'
											: 'text-basalt-foreground'
									}`}
								>
									{row.avgDisplayValue}
								</span>
							</td>
							{matrix.suites.map((suite) => {
								const cell = row.cells[suite.datasetId]
								if (!cell) return <td key={suite.datasetId} className="px-2 py-2" />
								return (
									<td key={suite.datasetId} className="px-2 py-2 text-center">
										<InfoTooltip
											className="inline-flex w-full justify-center"
											tooltip={describeCellTooltip(cell, metric, trackMode, vocabFilter, t)}
										>
											{cell.status === 'measured' && cell.runId ? (
												<button
													type="button"
													onClick={() => onOpenRunDetail(cell.runId as string)}
													className={`relative flex w-full min-w-[96px] cursor-pointer flex-col items-center justify-center rounded-basalt-md border px-2.5 py-1.5 transition-colors ${heatCellClass(cell)}`}
												>
													{cell.hasVocab && vocabFilter !== 'vocab_delta' ? (
														<span
															aria-hidden="true"
															className="absolute left-1.5 top-1.5 size-1.5 rounded-full bg-violet-500"
														/>
													) : null}
													{!cell.redlinePassed && vocabFilter !== 'vocab_delta' ? (
														<span
															aria-hidden="true"
															className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-rose-500"
														/>
													) : null}
													<span className="text-basalt-sm font-semibold tabular-nums">
														{cell.displayValue}
													</span>
													{cell.subLabel ? (
														<span className="text-basalt-xs font-medium opacity-90 tabular-nums">
															{cell.subLabel}
														</span>
													) : null}
												</button>
											) : (
												<div
													className={`flex w-full min-w-[96px] flex-col items-center justify-center rounded-basalt-md border px-2.5 py-2 text-basalt-xs ${heatCellClass(cell)}`}
												>
													<span>{cell.displayValue}</span>
													{cell.subLabel ? (
														<span className="text-basalt-xs opacity-75">{cell.subLabel}</span>
													) : null}
												</div>
											)}
										</InfoTooltip>
									</td>
								)
							})}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	)
})

export function ModelSuiteHeatmapCard({
	providers,
	datasets,
	runs,
	excludedRunIds,
	trackMode,
	onOpenRunDetail,
}: {
	providers: readonly ProviderDescriptor[]
	datasets: readonly DatasetCatalogEntry[]
	runs: readonly RunSummaryItem[]
	excludedRunIds: readonly string[]
	trackMode: EvalMode
	onOpenRunDetail: (runId: string) => void
}) {
	const { t, locale } = useI18n()
	const [metric, setMetric] = useState<HeatmapMetricMode>('norm_mer')
	const [vocabFilter, setVocabFilter] = useState<HeatmapVocabMode>('baseline')

	const matrix = useMemo(
		() =>
			buildModelSuiteHeatmap(
				providers,
				datasets,
				runs,
				excludedRunIds,
				trackMode,
				metric,
				vocabFilter,
				locale,
			),
		[providers, datasets, runs, excludedRunIds, trackMode, metric, vocabFilter, locale],
	)

	if (datasets.length === 0 || matrix.rows.length === 0) {
		return null
	}

	return (
		<LayerCard className="w-full">
			<LayerCard.Header divided>
				<div className="flex flex-wrap items-center gap-2">
					<LayerCard.Title>{t('leaderboard.matrix.heatmapCardTitle')}</LayerCard.Title>
					<CountPill
						count={t('leaderboard.matrix.coveredCount', {
							measured: matrix.measuredCells,
							total: matrix.totalCells,
						})}
						tone={matrix.measuredCells > 0 ? 'info' : 'neutral'}
						tooltip={t('leaderboard.matrix.suitesTooltip')}
					/>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<ToggleGroup
						type="single"
						value={vocabFilter}
						onValueChange={(v) => {
							if (v === 'baseline' || v === 'vocab' || v === 'vocab_delta' || v === 'all') {
								setVocabFilter(v)
							}
						}}
					>
						<ToggleGroupItem value="baseline">{t('leaderboard.vocab.baseline')}</ToggleGroupItem>
						<ToggleGroupItem value="vocab">{t('leaderboard.vocab.plusVocab')}</ToggleGroupItem>
						<ToggleGroupItem value="vocab_delta">
							{t('leaderboard.vocab.vocabDelta')}
						</ToggleGroupItem>
						<ToggleGroupItem value="all">{t('leaderboard.vocab.all')}</ToggleGroupItem>
					</ToggleGroup>
					{vocabFilter !== 'vocab_delta' ? (
						<ToggleGroup
							type="single"
							value={metric}
							onValueChange={(v) => {
								if (v === 'norm_mer' || v === 'score5' || v === 'speed' || v === 'alignment') {
									setMetric(v)
								}
							}}
						>
							<ToggleGroupItem value="norm_mer">
								{t('leaderboard.metric.unifiedMer')}
							</ToggleGroupItem>
							<ToggleGroupItem value="score5">{t('leaderboard.metric.score5')}</ToggleGroupItem>
							<ToggleGroupItem value="speed">
								{trackMode === 'streaming'
									? t('leaderboard.metric.latencyMs')
									: t('leaderboard.metric.rtfx')}
							</ToggleGroupItem>
							<ToggleGroupItem value="alignment">
								{trackMode === 'streaming'
									? t('leaderboard.metric.revisionLag')
									: t('leaderboard.metric.wbeMae')}
							</ToggleGroupItem>
						</ToggleGroup>
					) : null}
				</div>
			</LayerCard.Header>
			<LayerCard.Body className="p-0">
				<ModelSuiteHeatmapTable
					providers={providers}
					datasets={datasets}
					runs={runs}
					excludedRunIds={excludedRunIds}
					trackMode={trackMode}
					metric={metric}
					vocabFilter={vocabFilter}
					matrix={matrix}
					onOpenRunDetail={onOpenRunDetail}
				/>
			</LayerCard.Body>
		</LayerCard>
	)
}
