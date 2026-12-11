import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { Plus } from '@nocoo/basalt/icons'
import type {
	DatasetCatalogEntry,
	EvalMode,
	ProviderDescriptor,
	RunSummaryItem,
} from '@speedo/shared'
import { useMemo, useState } from 'react'
import {
	type HeatmapCell,
	type HeatmapMetricMode,
	buildModelSuiteHeatmap,
} from '../viewmodels/dashboards.state.ts'
import type { VocabFilterMode } from '../viewmodels/run-identity.state.ts'
import { CountPill, InfoTooltip } from './MetricBadges.tsx'
import { ModelChip } from './ModelChip.tsx'
import { SuiteChip } from './SuiteChip.tsx'

function heatCellClass(heat: number | null, redlinePassed: boolean): string {
	const ring = !redlinePassed ? ' ring-1 ring-rose-500/70' : ''
	if (heat === null) {
		return `border-basalt-border/60 bg-basalt-muted/40 text-basalt-muted-foreground${ring}`
	}
	if (heat <= 0.25) {
		return `border-emerald-500/35 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300${ring}`
	}
	if (heat <= 0.55) {
		return `border-sky-500/30 bg-sky-500/12 text-sky-700 hover:bg-sky-500/20 dark:text-sky-300${ring}`
	}
	if (heat <= 0.8) {
		return `border-amber-500/35 bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300${ring}`
	}
	return `border-rose-500/35 bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300${ring}`
}

function describeCellTooltip(cell: HeatmapCell, metric: HeatmapMetricMode, mode: EvalMode): string {
	if (cell.status === 'missing') {
		return `暂无 ${mode} 轨道在 ${cell.datasetId} 上的评测记录，点击发起评测`
	}
	const metricLabel =
		metric === 'norm_mer'
			? '最优 Unified MER'
			: metric === 'score5'
				? '综合评分 (0–5)'
				: mode === 'streaming'
					? '最优流式延迟'
					: '最优吞吐 RTFx'
	const redlineNote = cell.redlinePassed ? '红线通过' : '触发红线告警'
	const vocabNote = cell.hasVocab ? `+Vocab (${cell.hotwordCount} terms)` : 'Baseline (No Vocab)'
	return `${metricLabel}: ${cell.displayValue} · ${vocabNote} · ${cell.sampleCount} cases · ${redlineNote}（点击查看 Run 详情）`
}

export function ModelSuiteHeatmapCard({
	providers,
	datasets,
	runs,
	excludedRunIds,
	trackMode,
	onOpenRunDetail,
	onLaunchEval,
}: {
	providers: readonly ProviderDescriptor[]
	datasets: readonly DatasetCatalogEntry[]
	runs: readonly RunSummaryItem[]
	excludedRunIds: readonly string[]
	trackMode: EvalMode
	onOpenRunDetail: (runId: string) => void
	onLaunchEval: (datasetId: string) => void
}) {
	const [metric, setMetric] = useState<HeatmapMetricMode>('norm_mer')
	const [vocabFilter, setVocabFilter] = useState<VocabFilterMode>('baseline')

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
			),
		[providers, datasets, runs, excludedRunIds, trackMode, metric, vocabFilter],
	)

	if (matrix.suites.length === 0 || matrix.rows.length === 0) {
		return null
	}

	return (
		<LayerCard className="w-full">
			<LayerCard.Header divided>
				<div className="flex flex-wrap items-center gap-2">
					<LayerCard.Title>Model × Suite Matrix</LayerCard.Title>
					<CountPill
						count={`${matrix.measuredCells} / ${matrix.totalCells} covered`}
						tone={matrix.measuredCells > 0 ? 'info' : 'neutral'}
						tooltip="当前赛道下各模型 × Suite 的已测覆盖矩阵；绿→蓝→黄→红表示同 Suite 相对优劣，点击单元格可钻取 Run 或补测空白 Suite"
					/>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<ToggleGroup
						type="single"
						value={vocabFilter}
						onValueChange={(v) => {
							if (v === 'baseline' || v === 'vocab' || v === 'all') setVocabFilter(v)
						}}
					>
						<ToggleGroupItem value="baseline">Baseline</ToggleGroupItem>
						<ToggleGroupItem value="vocab">+Vocab</ToggleGroupItem>
						<ToggleGroupItem value="all">All</ToggleGroupItem>
					</ToggleGroup>
					<ToggleGroup
						type="single"
						value={metric}
						onValueChange={(v) => {
							if (v === 'norm_mer' || v === 'score5' || v === 'speed') setMetric(v)
						}}
					>
						<ToggleGroupItem value="norm_mer">Unified MER</ToggleGroupItem>
						<ToggleGroupItem value="score5">Score / 5</ToggleGroupItem>
						<ToggleGroupItem value="speed">
							{trackMode === 'streaming' ? 'Latency (ms)' : 'RTFx'}
						</ToggleGroupItem>
					</ToggleGroup>
				</div>
			</LayerCard.Header>
			<LayerCard.Body className="p-0">
				<div className="overflow-x-auto">
					<table className="w-full border-collapse text-left">
						<thead>
							<tr className="border-b border-basalt-border/70 bg-basalt-muted/30">
								<th className="sticky left-0 z-10 min-w-[200px] bg-basalt-card/95 px-4 py-2.5 text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground backdrop-blur">
									Model ({trackMode})
								</th>
								{matrix.suites.map((suite) => (
									<th key={suite.datasetId} className="min-w-[132px] px-2.5 py-2.5 text-center">
										<div className="flex flex-col items-center gap-0.5">
											<SuiteChip datasetId={suite.datasetId} dataset={suite} size="sm" />
											<span className="text-[10px] font-normal text-basalt-muted-foreground tabular-nums">
												{suite.sampleCount} cases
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
											<span className="shrink-0 text-[11px] text-basalt-muted-foreground tabular-nums">
												{row.measuredCount}/{matrix.suites.length}
											</span>
										</div>
									</td>
									{matrix.suites.map((suite) => {
										const cell = row.cells[suite.datasetId]
										if (!cell) return <td key={suite.datasetId} className="px-2 py-2" />
										return (
											<td key={suite.datasetId} className="px-2 py-2 text-center">
												<InfoTooltip
													className="inline-flex w-full justify-center"
													tooltip={describeCellTooltip(cell, metric, trackMode)}
												>
													{cell.status === 'measured' && cell.runId ? (
														<button
															type="button"
															onClick={() => onOpenRunDetail(cell.runId as string)}
															className={`relative flex w-full min-w-[96px] flex-col items-center justify-center rounded-basalt-md border px-2.5 py-1.5 transition-colors ${heatCellClass(cell.heat, cell.redlinePassed)}`}
														>
															{cell.hasVocab ? (
																<span
																	aria-hidden="true"
																	className="absolute left-1.5 top-1.5 size-1.5 rounded-full bg-violet-500"
																/>
															) : null}
															{!cell.redlinePassed ? (
																<span
																	aria-hidden="true"
																	className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-rose-500"
																/>
															) : null}
															<span className="text-basalt-sm font-semibold tabular-nums">
																{cell.displayValue}
															</span>
															{cell.subLabel ? (
																<span className="text-[10px] font-medium opacity-90 tabular-nums">
																	{cell.subLabel}
																</span>
															) : null}
														</button>
													) : (
														<button
															type="button"
															onClick={() => onLaunchEval(suite.datasetId)}
															className="flex w-full min-w-[96px] items-center justify-center gap-1 rounded-basalt-md border border-dashed border-basalt-border/70 bg-basalt-background/30 px-2.5 py-2 text-[11px] font-medium text-basalt-muted-foreground transition-colors hover:border-basalt-primary/50 hover:bg-basalt-primary/5 hover:text-basalt-primary"
														>
															<Plus className="size-3" />
															<span>Run</span>
														</button>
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
			</LayerCard.Body>
		</LayerCard>
	)
}
