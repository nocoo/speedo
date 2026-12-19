import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import {
	AlertTriangle,
	Award,
	BookOpen,
	CheckCircle2,
	Cpu,
	Gauge,
	ShieldCheck,
	Trophy,
} from '@nocoo/basalt/icons'
import type { EvalMode } from '@speedo/shared'
import { memo } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import type {
	ModelStandingRow,
	OperatingRegimeCell,
	OperatingRegimeMatrix,
	ScenarioChampionCard,
} from '../viewmodels/leaderboard-insights.state.ts'
import type { VocabFilterMode } from '../viewmodels/run-identity.state.ts'
import { CountPill, InfoBadge, InfoTooltip, MerBadge } from './MetricBadges.tsx'
import { ModelChip } from './ModelChip.tsx'
import { VendorLogo } from './VendorLogo.tsx'

function accentBadgeClasses(accent: ScenarioChampionCard['accent']): string {
	switch (accent) {
		case 'emerald':
			return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
		case 'violet':
			return 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300'
		case 'teal':
			return 'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300'
		case 'sky':
			return 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
		case 'rose':
			return 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
		case 'amber':
			return 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
	}
}

function renderScenarioIcon(id: string) {
	if (id.includes('vocab')) return <BookOpen className="size-3.5" />
	if (id.includes('local')) return <Cpu className="size-3.5" />
	if (id.includes('noise') || id.includes('stability')) return <ShieldCheck className="size-3.5" />
	if (
		id.includes('speed') ||
		id.includes('fastest') ||
		id.includes('stable') ||
		id.includes('ttft') ||
		id.includes('timestamps') ||
		id.includes('revision_lag')
	) {
		return <Gauge className="size-3.5" />
	}
	if (id.includes('overall') || id.includes('accuracy')) return <Trophy className="size-3.5" />
	return <Award className="size-3.5" />
}

export const ScenarioChampionsStrip = memo(function ScenarioChampionsStrip({
	champions,
	onOpenRunDetail,
}: {
	champions: readonly ScenarioChampionCard[]
	onOpenRunDetail: (runId: string) => void
}) {
	const { t } = useI18n()
	if (champions.length === 0) return null

	return (
		<div className="grid grid-cols-1 gap-basalt-layout sm:grid-cols-2 xl:grid-cols-3">
			{champions.map((card) => {
				const clickable = Boolean(card.runId)
				return (
					<div
						key={card.id}
						onClick={clickable ? () => onOpenRunDetail(card.runId as string) : undefined}
						onKeyDown={
							clickable
								? (e) => {
										if (e.key === 'Enter' || e.key === ' ') {
											e.preventDefault()
											onOpenRunDetail(card.runId as string)
										}
									}
								: undefined
						}
						role={clickable ? 'button' : undefined}
						tabIndex={clickable ? 0 : undefined}
						className={`group flex flex-col justify-between gap-3 rounded-basalt-lg border border-basalt-border/80 bg-basalt-card p-4 transition-colors ${
							clickable
								? 'cursor-pointer hover:border-basalt-primary/50 hover:bg-basalt-card/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-basalt-primary'
								: ''
						}`}
					>
						<div className="flex items-start justify-between gap-2">
							<div className="min-w-0 space-y-0.5">
								<div className="flex flex-wrap items-center gap-1.5">
									<span
										className={`inline-flex items-center gap-1 whitespace-nowrap rounded-basalt-sm border px-1.5 py-0.5 text-basalt-xs font-semibold ${accentBadgeClasses(card.accent)}`}
									>
										{renderScenarioIcon(card.id)}
										<span>{card.title}</span>
									</span>
									{card.vocabBoosted ? (
										<span className="inline-flex items-center whitespace-nowrap rounded-basalt-sm border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-basalt-xs font-medium text-violet-700 dark:text-violet-300">
											{t('leaderboard.vocab.plusVocab')}
										</span>
									) : null}
								</div>
								<p className="truncate text-basalt-xs text-basalt-muted-foreground">
									{card.subtitle}
								</p>
							</div>
							<div className="shrink-0 text-right">
								<div className="text-basalt-xl font-bold tracking-tight text-basalt-foreground tabular-nums">
									{card.primaryMetricValue}
								</div>
								<div className="text-basalt-xs text-basalt-muted-foreground">
									{card.primaryMetricLabel}
								</div>
							</div>
						</div>

						<div className="flex items-center justify-between gap-2 border-t border-basalt-border/50 pt-2.5">
							<div className="flex min-w-0 flex-1 items-center gap-2">
								<span className="inline-flex size-6 shrink-0 items-center justify-center rounded-basalt-sm border border-basalt-border/70 bg-basalt-background/80">
									<VendorLogo vendorId={card.vendorId} vendorName={card.vendorName} size={15} />
								</span>
								<span className="truncate text-basalt-sm font-semibold text-basalt-foreground">
									{card.canonicalName}
								</span>
							</div>
							<div className="max-w-[54%] shrink-0 text-right text-basalt-xs text-basalt-muted-foreground tabular-nums">
								<div className="truncate">{card.secondaryNote}</div>
								{card.runnerUpText ? (
									<div className="truncate opacity-80">{card.runnerUpText}</div>
								) : null}
							</div>
						</div>
					</div>
				)
			})}
		</div>
	)
})

function rankBadgeClass(rank: number, hasData: boolean): string {
	if (!hasData) {
		return 'border-basalt-border/60 bg-basalt-muted/40 text-basalt-muted-foreground'
	}
	if (rank === 1) {
		return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
	}
	if (rank === 2) {
		return 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300'
	}
	if (rank === 3) {
		return 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
	}
	return 'border-basalt-border/70 bg-basalt-muted/50 text-basalt-muted-foreground'
}

export const ModelStandingsCard = memo(function ModelStandingsCard({
	standings,
	trackMode,
	vocabMode,
	onVocabModeChange,
	onOpenRunDetail,
}: {
	standings: readonly ModelStandingRow[]
	trackMode: EvalMode
	vocabMode: VocabFilterMode
	onVocabModeChange: (mode: VocabFilterMode) => void
	onOpenRunDetail: (runId: string) => void
}) {
	const { t } = useI18n()
	const measuredCount = standings.filter((s) => s.evaluatedSuiteCount > 0).length

	return (
		<LayerCard className="w-full">
			<LayerCard.Header divided>
				<div className="flex flex-wrap items-center gap-2">
					<LayerCard.Title>{t('leaderboard.standings.title')}</LayerCard.Title>
					<CountPill
						count={t('leaderboard.standings.rankedCount', {
							measured: measuredCount,
							total: standings.length,
						})}
						tone={measuredCount > 0 ? 'info' : 'neutral'}
						tooltip={t('leaderboard.standings.tooltip')}
					/>
				</div>
				<ToggleGroup
					type="single"
					value={vocabMode}
					onValueChange={(v) => {
						if (v === 'baseline' || v === 'vocab' || v === 'all') onVocabModeChange(v)
					}}
				>
					<ToggleGroupItem value="baseline">{t('leaderboard.vocab.baseline')}</ToggleGroupItem>
					<ToggleGroupItem value="vocab">
						{t('leaderboard.vocab.plusVocabGlossary')}
					</ToggleGroupItem>
					<ToggleGroupItem value="all">{t('leaderboard.vocab.bestConfig')}</ToggleGroupItem>
				</ToggleGroup>
			</LayerCard.Header>
			<LayerCard.Body className="p-0">
				{standings.length === 0 ? (
					<div className="p-6">
						<LayerCard.Empty title={t('leaderboard.standings.empty', { mode: trackMode })} />
					</div>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full border-collapse text-left">
							<thead>
								<tr className="border-b border-basalt-border/70 bg-basalt-muted/30 text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
									<th className="w-12 px-3 py-2.5 text-center">#</th>
									<th className="min-w-[215px] px-3 py-2.5">
										{t('leaderboard.standings.col.modelProfile')}
									</th>
									<th className="min-w-[145px] px-3 py-2.5 text-right">
										{t('leaderboard.standings.col.macroUnifiedMer')}
									</th>
									<th className="min-w-[96px] px-3 py-2.5 text-right">
										{t('leaderboard.standings.col.vocabDelta')}
									</th>
									<th className="min-w-[120px] px-3 py-2.5 text-right">
										{trackMode === 'streaming'
											? t('leaderboard.standings.col.latencyAndNe')
											: t('leaderboard.standings.col.speedAndGuard')}
									</th>
									<th className="min-w-[230px] px-3 py-2.5">
										{t('leaderboard.standings.col.strengths')}
									</th>
									<th className="min-w-[230px] px-3 py-2.5">
										{t('leaderboard.standings.col.weaknesses')}
									</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-basalt-border/50">
								{standings.map((row) => {
									const hasData = row.evaluatedSuiteCount > 0
									return (
										<tr
											key={row.providerId}
											className={`transition-colors hover:bg-basalt-muted/20 ${!hasData ? 'opacity-60' : ''}`}
										>
											<td className="px-3 py-3 text-center align-top">
												<span
													className={`inline-flex size-6 items-center justify-center rounded-basalt-full border text-basalt-xs font-bold tabular-nums ${rankBadgeClass(row.rank, hasData)}`}
												>
													{hasData ? row.rank : '—'}
												</span>
											</td>
											<td className="px-3 py-3 align-top">
												<div className="space-y-1">
													<div className="flex flex-wrap items-center gap-1.5">
														<ModelChip providerId={row.providerId} size="md" />
														<InfoBadge
															tone={row.rank === 1 && hasData ? 'success' : 'neutral'}
															variant="soft"
														>
															{row.roleTag}
														</InfoBadge>
													</div>
													<div className="flex flex-wrap items-center gap-1.5 text-basalt-xs text-basalt-muted-foreground tabular-nums">
														<span>{row.priceLabel}</span>
														<span>·</span>
														<span>{row.vocabCapShort}</span>
														<span>·</span>
														<span>
															{row.evaluatedSuiteCount}/{row.totalSuiteCount}{' '}
															{vocabMode === 'vocab'
																? t('leaderboard.standings.glossaryUnit')
																: t('leaderboard.standings.suitesUnit')}
														</span>
													</div>
												</div>
											</td>
											<td className="px-3 py-3 text-right align-top">
												{row.avgUnifiedMerPct !== null ? (
													<div className="flex flex-col items-end gap-0.5 tabular-nums">
														<button
															type="button"
															disabled={!row.bestRunId}
															onClick={() => {
																if (row.bestRunId) onOpenRunDetail(row.bestRunId)
															}}
															className="cursor-pointer rounded-basalt-sm transition-opacity hover:opacity-80 disabled:cursor-default"
														>
															<MerBadge pct={row.avgUnifiedMerPct} />
														</button>
														{vocabMode === 'vocab' && row.pairedBaselineAvgMerPct !== null ? (
															<span className="text-basalt-xs font-medium text-violet-700 dark:text-violet-300">
																{t('leaderboard.standings.vsBasePaired', {
																	pct: row.pairedBaselineAvgMerPct.toFixed(2),
																	count: row.vocabPairedSuites,
																})}
															</span>
														) : null}
														<span className="text-basalt-xs text-basalt-muted-foreground">
															{t('leaderboard.standings.ruleSemLine', {
																rule:
																	row.avgRuleMerPct !== null
																		? `${row.avgRuleMerPct.toFixed(1)}%`
																		: '—',
																sem:
																	row.avgSemMerPct !== null
																		? `${row.avgSemMerPct.toFixed(1)}%`
																		: '—',
															})}
														</span>
														{row.avgCerPct !== null ? (
															<span
																className={`text-basalt-xs ${
																	row.avgCerPct >= 30
																		? 'font-medium text-rose-600 dark:text-rose-400'
																		: 'text-basalt-muted-foreground'
																}`}
															>
																{t('leaderboard.standings.cerScoreLine', {
																	cer: row.avgCerPct.toFixed(1),
																	score: row.avgScore5 !== null ? row.avgScore5.toFixed(2) : '—',
																})}
															</span>
														) : null}
													</div>
												) : vocabMode === 'vocab' && !row.supportsVocab ? (
													<span className="text-basalt-xs text-basalt-muted-foreground">
														{t('leaderboard.vocab.noVocab')}
													</span>
												) : (
													<span className="text-basalt-xs text-basalt-muted-foreground">
														{t('leaderboard.standings.noRuns')}
													</span>
												)}
											</td>
											<td className="px-3 py-3 text-right align-top tabular-nums">
												{!row.supportsVocab ? (
													<span className="inline-flex rounded-basalt-sm border border-basalt-border/60 bg-basalt-muted/40 px-1.5 py-0.5 text-basalt-xs text-basalt-muted-foreground">
														{t('leaderboard.vocab.noVocab')}
													</span>
												) : row.avgVocabLiftPct !== null ? (
													<InfoTooltip
														tooltip={t('leaderboard.standings.vocabLiftTooltip', {
															count: row.vocabPairedSuites,
															base: row.pairedBaselineAvgMerPct?.toFixed(2) ?? '—',
															vocab: row.pairedVocabAvgMerPct?.toFixed(2) ?? '—',
														})}
													>
														<span
															className={`inline-flex items-center gap-0.5 rounded-basalt-sm border px-1.5 py-0.5 text-basalt-xs font-semibold ${
																row.avgVocabLiftPct <= -0.3
																	? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
																	: row.avgVocabLiftPct >= 0.3
																		? 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300'
																		: 'border-basalt-border/70 bg-basalt-muted/40 text-basalt-muted-foreground'
															}`}
														>
															{row.avgVocabLiftPct > 0 ? '+' : ''}
															{row.avgVocabLiftPct.toFixed(2)}pp
														</span>
													</InfoTooltip>
												) : (
													<span className="text-basalt-xs text-basalt-muted-foreground">—</span>
												)}
											</td>
											<td className="px-3 py-3 text-right align-top tabular-nums">
												{trackMode === 'streaming' ? (
													<div className="space-y-0.5 text-basalt-xs">
														{row.medianWfcP50Ms !== null && row.medianStableP50Ms !== null ? (
															<div className="flex flex-wrap items-center justify-end gap-1 font-semibold text-basalt-foreground">
																<span>
																	{row.medianWfcP50Ms}→{row.medianStableP50Ms}ms
																</span>
																{row.medianRevisionLagP50Ms !== null ? (
																	<span
																		className={`inline-flex rounded-basalt-sm border px-1 py-0 text-[11px] font-semibold ${
																			row.medianRevisionLagP50Ms <= 150
																				? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
																				: row.medianRevisionLagP50Ms >= 800
																					? 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300'
																					: 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
																		}`}
																	>
																		Δ+{row.medianRevisionLagP50Ms}ms
																	</span>
																) : null}
															</div>
														) : null}
														<div className="text-basalt-muted-foreground">
															{row.bestStableP90Ms !== null
																? t('leaderboard.standings.p90Value', { ms: row.bestStableP90Ms })
																: '—'}
															{' · '}
															{row.bestTtftP50Ms !== null
																? t('leaderboard.standings.ttftValue', { ms: row.bestTtftP50Ms })
																: t('leaderboard.standings.ttftEmpty')}
														</div>
														{row.avgNePct !== null ? (
															<div className="text-basalt-muted-foreground">
																{t('leaderboard.standings.neValue', {
																	pct: row.avgNePct.toFixed(1),
																})}
															</div>
														) : null}
													</div>
												) : (
													<div className="space-y-0.5 text-basalt-xs">
														<div className="font-semibold text-basalt-foreground">
															{row.medianRtfx !== null
																? t('leaderboard.standings.rtfxValue', {
																		rtfx: row.medianRtfx.toFixed(1),
																	})
																: '—'}
														</div>
														<div
															className={
																row.redlinePassRatePct !== null && row.redlinePassRatePct < 75
																	? 'font-medium text-amber-600 dark:text-amber-400'
																	: 'text-basalt-muted-foreground'
															}
														>
															{t('leaderboard.standings.redlineValue', {
																pct:
																	row.redlinePassRatePct !== null
																		? String(row.redlinePassRatePct)
																		: '—',
															})}
														</div>
														{row.avgWbeMaeMs !== null ? (
															<div className="truncate text-basalt-muted-foreground">
																{t('leaderboard.standings.wbeWtsLine', {
																	mae: Math.round(row.avgWbeMaeMs),
																	wts:
																		row.avgWts100Pct !== null
																			? `${row.avgWts100Pct.toFixed(0)}%`
																			: '—',
																})}
															</div>
														) : row.bestSuite ? (
															<div className="truncate text-basalt-muted-foreground">
																{t('leaderboard.standings.bestValue', {
																	pct: row.bestSuite.merPct.toFixed(1),
																})}
															</div>
														) : null}
													</div>
												)}
											</td>
											<td className="px-3 py-3 align-top">
												{row.strengths.length > 0 ? (
													<div className="flex flex-wrap gap-1.5">
														{row.strengths.map((item) => (
															<InfoTooltip key={item.label} tooltip={item.detail}>
																<span className="inline-flex items-center gap-1 rounded-basalt-sm border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-basalt-xs font-medium text-emerald-700 dark:text-emerald-300">
																	<CheckCircle2 className="size-3 shrink-0" />
																	<span>{item.label}</span>
																</span>
															</InfoTooltip>
														))}
													</div>
												) : (
													<span className="text-basalt-xs text-basalt-muted-foreground">—</span>
												)}
											</td>
											<td className="px-3 py-3 align-top">
												{row.weaknesses.length > 0 ? (
													<div className="flex flex-wrap gap-1.5">
														{row.weaknesses.map((item) => (
															<InfoTooltip key={item.label} tooltip={item.detail}>
																<span className="inline-flex items-center gap-1 rounded-basalt-sm border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-basalt-xs font-medium text-amber-800 dark:text-amber-300">
																	<AlertTriangle className="size-3 shrink-0" />
																	<span>{item.label}</span>
																</span>
															</InfoTooltip>
														))}
													</div>
												) : hasData ? (
													<span className="text-basalt-xs text-emerald-700 dark:text-emerald-400">
														{t('leaderboard.standings.noTradeoffs')}
													</span>
												) : (
													<span className="text-basalt-xs text-basalt-muted-foreground">—</span>
												)}
											</td>
										</tr>
									)
								})}
							</tbody>
						</table>
					</div>
				)}
			</LayerCard.Body>
		</LayerCard>
	)
})

function regimeHeatClass(cell: OperatingRegimeCell): string {
	if (cell.status === 'unsupported') {
		return 'border-basalt-border/40 bg-basalt-muted/25 text-basalt-muted-foreground/70'
	}
	if (cell.status === 'missing' || cell.heat === null) {
		return 'border-basalt-border/40 bg-basalt-background/40 text-basalt-muted-foreground/60'
	}
	const ring = cell.isBest ? ' ring-1 ring-emerald-500/70' : ''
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

export const OperatingRegimeMatrixTable = memo(function OperatingRegimeMatrixTable({
	matrix,
	trackMode,
	onOpenRunDetail,
}: {
	matrix: OperatingRegimeMatrix
	trackMode: EvalMode
	onOpenRunDetail: (runId: string) => void
}) {
	const { t } = useI18n()
	if (matrix.rows.length === 0) {
		return (
			<div className="p-6">
				<LayerCard.Empty title={t('leaderboard.matrix.regimesEmpty', { mode: trackMode })} />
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
						<th className="min-w-[84px] px-2.5 py-2.5 text-center text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
							{t('leaderboard.matrix.avgMerHeader')}
						</th>
						{matrix.regimes.map((reg) => (
							<th key={reg.id} className="min-w-[126px] px-2.5 py-2.5 text-center">
								<InfoTooltip tooltip={`${reg.label}：${reg.description}`}>
									<div className="inline-flex cursor-help flex-col items-center gap-0.5">
										<span className="inline-flex items-center gap-1 text-basalt-xs font-semibold text-basalt-foreground">
											{reg.vocabMode === 'vocab' ? (
												<span className="size-1.5 rounded-full bg-violet-500" />
											) : null}
											<span>{reg.shortLabel}</span>
										</span>
										<span className="text-basalt-xs font-normal text-basalt-muted-foreground">
											{reg.vocabMode === 'vocab'
												? t('leaderboard.matrix.plusGlossary')
												: t('leaderboard.vocab.baseline')}
										</span>
									</div>
								</InfoTooltip>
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
										{row.measuredRegimes}/{matrix.regimes.length}
									</span>
								</div>
							</td>
							<td className="px-2.5 py-2 text-center tabular-nums">
								{row.avgMerPct !== null ? (
									<span className="text-basalt-sm font-bold text-basalt-foreground">
										{row.avgMerPct.toFixed(1)}%
									</span>
								) : (
									<span className="text-basalt-xs text-basalt-muted-foreground">—</span>
								)}
							</td>
							{matrix.regimes.map((reg) => {
								const cell = row.cells[reg.id]
								if (!cell) return <td key={reg.id} className="px-2 py-2" />
								const tooltip =
									cell.status === 'unsupported'
										? t('leaderboard.matrix.regimeUnsupportedTooltip', { name: row.canonicalName })
										: cell.status === 'missing'
											? t('leaderboard.matrix.regimeMissingTooltip', { mode: trackMode })
											: t('leaderboard.matrix.regimeMeasuredTooltip', {
													label: reg.label,
													mer: cell.merPct?.toFixed(2) ?? '—',
													count: cell.suiteCount,
													best: cell.isBest ? t('leaderboard.matrix.regimeBestTag') : '',
												})

								return (
									<td key={reg.id} className="px-2 py-2 text-center">
										<InfoTooltip className="inline-flex w-full justify-center" tooltip={tooltip}>
											{cell.status === 'measured' && cell.bestRunId ? (
												<button
													type="button"
													onClick={() => onOpenRunDetail(cell.bestRunId as string)}
													className={`relative flex w-full min-w-[96px] cursor-pointer flex-col items-center justify-center rounded-basalt-md border px-2.5 py-1.5 transition-colors ${regimeHeatClass(cell)}`}
												>
													{cell.hasVocab ? (
														<span
															aria-hidden="true"
															className="absolute left-1.5 top-1.5 size-1.5 rounded-full bg-violet-500"
														/>
													) : null}
													{cell.isBest ? (
														<span className="absolute right-1.5 top-1 text-[9px] font-bold uppercase tracking-tight">
															#1
														</span>
													) : null}
													<span className="text-basalt-sm font-semibold tabular-nums">
														{cell.displayValue}
													</span>
													{cell.subLabel ? (
														<span className="text-basalt-xs opacity-80 tabular-nums">
															{cell.subLabel}
														</span>
													) : null}
												</button>
											) : (
												<div
													className={`flex w-full min-w-[96px] flex-col items-center justify-center rounded-basalt-md border px-2.5 py-2 text-basalt-xs ${regimeHeatClass(cell)}`}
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
