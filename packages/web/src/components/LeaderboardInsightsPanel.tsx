import { Button } from '@nocoo/basalt/components/button'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { TAG_COLORS } from '@nocoo/basalt/components/tag-badge'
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
	RegimePrimaryMetric,
	ScenarioChampionCard,
} from '../viewmodels/leaderboard-insights.state.ts'
import type { FocusLensId } from '../viewmodels/leaderboard-lens.state.ts'
import type { VocabFilterMode } from '../viewmodels/run-identity.state.ts'
import { CountPill, InfoBadge, InfoTooltip, MerBadge } from './MetricBadges.tsx'
import { ModelChip } from './ModelChip.tsx'
import { VendorLogo } from './VendorLogo.tsx'

function accentBadgeClasses(accent: ScenarioChampionCard['accent']): string {
	switch (accent) {
		case 'emerald':
			return TAG_COLORS.success.className
		case 'violet':
			return TAG_COLORS.violet.className
		case 'teal':
			return TAG_COLORS.teal.className
		case 'sky':
			return TAG_COLORS.info.className
		case 'rose':
			return TAG_COLORS.rose.className
		case 'amber':
			return TAG_COLORS.amber.className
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
		<div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-basalt-layout">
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
						className={`group flex flex-col gap-2.5 rounded-basalt-lg border border-basalt-border/80 bg-basalt-card p-3.5 transition-colors ${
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
										<span
											className={`inline-flex items-center whitespace-nowrap rounded-basalt-sm border px-1.5 py-0.5 text-basalt-xs font-medium ${TAG_COLORS.violet.className}`}
										>
											{t('leaderboard.vocab.plusVocab')}
										</span>
									) : null}
								</div>
								<p
									className="line-clamp-2 text-basalt-xs text-basalt-muted-foreground"
									title={card.subtitle}
								>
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

						<div className="mt-auto space-y-1 border-t border-basalt-border/50 pt-2.5">
							<div className="flex min-w-0 items-center gap-2">
								<span className="inline-flex size-6 shrink-0 items-center justify-center rounded-basalt-sm border border-basalt-border/70 bg-basalt-background/80">
									<VendorLogo vendorId={card.vendorId} vendorName={card.vendorName} size={15} />
								</span>
								<span
									className="truncate text-basalt-sm font-semibold text-basalt-foreground"
									title={card.canonicalName}
								>
									{card.canonicalName}
								</span>
							</div>
							<div className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
								<div className="truncate" title={card.secondaryNote}>
									{card.secondaryNote}
								</div>
								{card.runnerUpText ? (
									<div className="truncate opacity-80" title={card.runnerUpText}>
										{card.runnerUpText}
									</div>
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
		return TAG_COLORS.success.className
	}
	if (rank === 2) {
		return TAG_COLORS.info.className
	}
	if (rank === 3) {
		return TAG_COLORS.amber.className
	}
	return 'border-basalt-border/70 bg-basalt-muted/50 text-basalt-muted-foreground'
}

export const ModelStandingsCard = memo(function ModelStandingsCard({
	title,
	note,
	standings,
	trackMode,
	vocabMode,
	primaryMetric = 'mer',
	onVocabModeChange,
	onOpenRunDetail,
}: {
	title?: string
	note?: string
	standings: readonly ModelStandingRow[]
	trackMode: EvalMode
	vocabMode: VocabFilterMode
	primaryMetric?: RegimePrimaryMetric
	onVocabModeChange: (mode: VocabFilterMode) => void
	onOpenRunDetail: (runId: string) => void
}) {
	const { t } = useI18n()
	const measuredCount = standings.filter((s) => s.evaluatedSuiteCount > 0).length
	const feFirst = primaryMetric === 'false_emission'

	return (
		<LayerCard className="w-full">
			<LayerCard.Header divided>
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<LayerCard.Title>{title ?? t('leaderboard.standings.title')}</LayerCard.Title>
					<CountPill
						count={t('leaderboard.standings.rankedCount', {
							measured: measuredCount,
							total: standings.length,
						})}
						tone={measuredCount > 0 ? 'info' : 'neutral'}
						tooltip={t('leaderboard.standings.tooltip')}
					/>
					{note ? (
						<span className="text-basalt-xs text-basalt-muted-foreground">{note}</span>
					) : null}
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
									<th className="min-w-[200px] px-3 py-2.5">
										{t('leaderboard.standings.col.modelProfile')}
									</th>
									<th className="min-w-[130px] px-3 py-2.5 text-right">
										{feFirst
											? t('leaderboard.standings.col.falseEmission')
											: t('leaderboard.standings.col.macroUnifiedMer')}
									</th>
									<th className="min-w-[84px] px-3 py-2.5 text-right">
										{t('leaderboard.standings.col.vocabDelta')}
									</th>
									<th className="min-w-[120px] px-3 py-2.5 text-right">
										{trackMode === 'streaming'
											? t('leaderboard.standings.col.latencyAndNe')
											: t('leaderboard.standings.col.speedAndGuard')}
									</th>
									<th className="min-w-[240px] px-3 py-2.5">
										{t('leaderboard.standings.col.verdict')}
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
														{feFirst ? (
															<span className="text-basalt-base font-bold text-basalt-foreground">
																{row.avgFalseEmissionPct !== null
																	? `${row.avgFalseEmissionPct.toFixed(1)}%`
																	: '—'}
															</span>
														) : null}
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
															<span className="text-basalt-xs font-medium text-basalt-tag-violet-foreground">
																{t('leaderboard.standings.vsBasePaired', {
																	pct: row.pairedBaselineAvgMerPct.toFixed(2),
																	count: row.vocabPairedSuites,
																})}
															</span>
														) : null}
														<span className="whitespace-nowrap text-basalt-xs text-basalt-muted-foreground">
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
																className={`whitespace-nowrap text-basalt-xs ${
																	row.avgCerPct >= 30
																		? 'font-medium text-basalt-danger'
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
																	? TAG_COLORS.success.className
																	: row.avgVocabLiftPct >= 0.3
																		? TAG_COLORS.danger.className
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
																				? TAG_COLORS.success.className
																				: row.medianRevisionLagP50Ms >= 800
																					? TAG_COLORS.danger.className
																					: TAG_COLORS.warning.className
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
																	? 'font-medium text-basalt-warning'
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
														{row.avgFalseEmissionPct !== null && !feFirst ? (
															<div
																className={
																	row.avgFalseEmissionPct >= 20
																		? 'font-medium text-basalt-warning'
																		: 'text-basalt-muted-foreground'
																}
															>
																{t('leaderboard.standings.feLine', {
																	pct: row.avgFalseEmissionPct.toFixed(1),
																})}
															</div>
														) : null}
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
												{row.strengths.length + row.weaknesses.length > 0 ? (
													<div className="flex flex-wrap gap-1.5">
														{row.strengths.map((item) => (
															<InfoTooltip key={item.label} tooltip={item.detail}>
																<span
																	className={`inline-flex items-center gap-1 rounded-basalt-sm border px-2 py-0.5 text-basalt-xs font-medium ${TAG_COLORS.success.className}`}
																>
																	<CheckCircle2 className="size-3 shrink-0" />
																	<span>{item.label}</span>
																</span>
															</InfoTooltip>
														))}
														{row.weaknesses.map((item) => (
															<InfoTooltip key={item.label} tooltip={item.detail}>
																<span
																	className={`inline-flex items-center gap-1 rounded-basalt-sm border px-2 py-0.5 text-basalt-xs font-medium ${TAG_COLORS.warning.className}`}
																>
																	<AlertTriangle className="size-3 shrink-0" />
																	<span>{item.label}</span>
																</span>
															</InfoTooltip>
														))}
													</div>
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
	const ring = cell.isBest ? ' ring-1 ring-basalt-success' : ''
	if (cell.heat <= 0.25) {
		return `${TAG_COLORS.success.className} hover:border-basalt-success${ring}`
	}
	if (cell.heat <= 0.55) {
		return `${TAG_COLORS.info.className} hover:border-basalt-info${ring}`
	}
	if (cell.heat <= 0.8) {
		return `${TAG_COLORS.amber.className} hover:border-basalt-warning${ring}`
	}
	return `${TAG_COLORS.rose.className} hover:border-basalt-danger${ring}`
}

export const OperatingRegimeMatrixTable = memo(function OperatingRegimeMatrixTable({
	matrix,
	trackMode,
	onOpenRunDetail,
	onSelectLens,
}: {
	matrix: OperatingRegimeMatrix
	trackMode: EvalMode
	onOpenRunDetail: (runId: string) => void
	onSelectLens?: (lens: FocusLensId) => void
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
						<th className="sticky left-0 z-10 min-w-[180px] bg-basalt-card px-4 py-2.5 text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
							{t('leaderboard.matrix.modelHeader', { mode: trackMode })}
						</th>
						<th className="min-w-[84px] px-2.5 py-2.5 text-center text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
							{t('leaderboard.matrix.avgMerHeader')}
						</th>
						{matrix.regimes.map((reg) => {
							const lensId = reg.lensId
							const heading = (
								<>
									<span className="inline-flex items-center gap-1 text-basalt-xs font-semibold text-basalt-foreground">
										{reg.vocabMode === 'vocab' ? (
											<span className="size-1.5 rounded-full bg-basalt-tag-violet-foreground" />
										) : null}
										<span>{reg.shortLabel}</span>
									</span>
									<span className="text-basalt-xs font-normal text-basalt-muted-foreground">
										{reg.primaryMetric === 'false_emission'
											? t('leaderboard.matrix.feColumnSub')
											: reg.vocabMode === 'vocab'
												? t('leaderboard.matrix.plusGlossary')
												: t('leaderboard.vocab.baseline')}
									</span>
								</>
							)
							return (
								<th key={reg.id} className="min-w-[112px] px-2 py-2 text-center">
									<InfoTooltip
										tooltip={reg.description ? `${reg.label}: ${reg.description}` : reg.label}
									>
										{lensId && onSelectLens ? (
											<Button
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => onSelectLens(lensId)}
												className="h-auto flex-col gap-0.5 px-2 py-1"
											>
												{heading}
											</Button>
										) : (
											<div className="inline-flex cursor-help flex-col items-center gap-0.5">
												{heading}
											</div>
										)}
									</InfoTooltip>
								</th>
							)
						})}
					</tr>
				</thead>
				<tbody className="divide-y divide-basalt-border/50">
					{matrix.rows.map((row) => (
						<tr key={row.providerId} className="transition-colors hover:bg-basalt-muted/20">
							<td className="sticky left-0 z-10 bg-basalt-card px-4 py-2.5">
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
													className={`relative flex w-full min-w-[88px] cursor-pointer flex-col items-center justify-center rounded-basalt-md border px-2 py-1.5 transition-colors ${regimeHeatClass(cell)}`}
												>
													{cell.hasVocab ? (
														<span
															aria-hidden="true"
															className="absolute left-1.5 top-1.5 size-1.5 rounded-full bg-basalt-tag-violet-foreground"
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
													className={`flex w-full min-w-[88px] flex-col items-center justify-center rounded-basalt-md border px-2 py-2 text-basalt-xs ${regimeHeatClass(cell)}`}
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
