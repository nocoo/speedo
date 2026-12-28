import { Button } from '@nocoo/basalt/components/button'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from '@nocoo/basalt/components/table'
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
	Sparkles,
	Trophy,
} from '@nocoo/basalt/icons'
import type { EvalMode } from '@speedo/shared'
import { memo } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import type { VocabAxisMode } from '../viewmodels/four-axis.state.ts'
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
						className={`group flex flex-col gap-3 rounded-basalt-lg border border-basalt-border/80 bg-basalt-card p-4 transition-colors ${
							clickable
								? 'cursor-pointer hover:border-basalt-primary/50 hover:bg-basalt-card/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-basalt-primary'
								: ''
						}`}
					>
						<div className="flex items-start justify-between gap-2">
							<div className="min-w-0 space-y-1">
								<div className="flex flex-wrap items-center gap-2">
									<span
										className={`inline-flex items-center gap-1 whitespace-nowrap rounded-basalt-sm border px-2 py-1 text-basalt-xs font-semibold ${accentBadgeClasses(card.accent)}`}
									>
										{renderScenarioIcon(card.id)}
										<span>{card.title}</span>
									</span>
									{card.vocabBoosted ? (
										<span
											className={`inline-flex items-center whitespace-nowrap rounded-basalt-sm border px-2 py-1 text-basalt-xs font-medium ${TAG_COLORS.violet.className}`}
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

						<div className="mt-auto space-y-1 border-t border-basalt-border/50 pt-3">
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
	vocabAxisMode,
	primaryMetric = 'mer',
	onVocabModeChange,
	onComputeSemMer,
	computingSem = false,
	onOpenRunDetail,
}: {
	title?: string
	note?: string
	standings: readonly ModelStandingRow[]
	trackMode: EvalMode
	vocabMode: VocabFilterMode
	vocabAxisMode?: VocabAxisMode
	primaryMetric?: RegimePrimaryMetric
	onVocabModeChange?: (mode: VocabFilterMode) => void
	onComputeSemMer?: (runIds: readonly string[]) => void
	computingSem?: boolean
	onOpenRunDetail: (runId: string) => void
}) {
	const { t } = useI18n()
	const measuredCount = standings.filter((s) => s.avgUnifiedMerPct !== null).length
	const feFirst = primaryMetric === 'false_emission'
	const isVocabOnly =
		vocabAxisMode === 'active_latest' ||
		vocabAxisMode === 'any_vocab' ||
		(!vocabAxisMode && vocabMode === 'vocab')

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
				{onVocabModeChange ? (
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
				) : null}
			</LayerCard.Header>
			{standings.length === 0 ? (
				<LayerCard.Empty title={t('leaderboard.standings.empty', { mode: trackMode })} />
			) : (
				<div data-basalt-table-container="" data-edge="attached" className="overflow-x-auto">
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead className="w-12 text-center">#</TableHead>
								<TableHead className="min-w-48">
									{t('leaderboard.standings.col.modelProfile')}
								</TableHead>
								<TableHead textAlign="end" className="min-w-36">
									{feFirst
										? t('leaderboard.standings.col.falseEmission')
										: t('leaderboard.standings.col.macroUnifiedMer')}
								</TableHead>
								<TableHead textAlign="end" className="min-w-20">
									{t('leaderboard.standings.col.vocabDelta')}
								</TableHead>
								<TableHead textAlign="end" className="min-w-28">
									{trackMode === 'streaming'
										? t('leaderboard.standings.col.latencyAndNe')
										: t('leaderboard.standings.col.speedAndGuard')}
								</TableHead>
								<TableHead className="min-w-48">{t('leaderboard.standings.col.verdict')}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{standings.map((row) => {
								const hasComplete = row.avgUnifiedMerPct !== null
								const hasData = row.evaluatedSuiteCount > 0
								return (
									<TableRow
										key={row.providerId}
										className={!hasComplete ? 'opacity-70' : undefined}
									>
										<TableCell className="text-center align-top">
											<span
												className={`inline-flex size-6 items-center justify-center rounded-basalt-full border text-basalt-xs font-bold tabular-nums ${rankBadgeClass(row.rank, hasComplete)}`}
											>
												{hasComplete ? row.rank : '—'}
											</span>
										</TableCell>
										<TableCell className="align-top">
											<div className="space-y-1">
												<div className="flex flex-wrap items-center gap-2">
													<ModelChip providerId={row.providerId} size="md" />
													<InfoBadge
														tone={row.rank === 1 && hasComplete ? 'success' : 'neutral'}
														variant="soft"
													>
														{row.roleTag}
													</InfoBadge>
												</div>
												<div className="flex flex-wrap items-center gap-2 text-basalt-xs text-basalt-muted-foreground tabular-nums">
													<span>{row.priceLabel}</span>
													<span>·</span>
													<span>{row.vocabCapShort}</span>
													<span>·</span>
													<span>
														{row.evaluatedSuiteCount}/{row.totalSuiteCount}{' '}
														{isVocabOnly
															? t('leaderboard.standings.glossaryUnit')
															: t('leaderboard.standings.suitesUnit')}
													</span>
												</div>
											</div>
										</TableCell>
										<TableCell textAlign="end" className="align-top">
											{row.avgUnifiedMerPct !== null ? (
												<div className="flex flex-col items-end gap-1 tabular-nums">
													{feFirst ? (
														<span className="text-basalt-base font-bold text-basalt-foreground">
															{row.avgFalseEmissionPct !== null
																? `${row.avgFalseEmissionPct.toFixed(1)}%`
																: '—'}
														</span>
													) : null}
													<Button
														type="button"
														variant="ghost"
														size="sm"
														disabled={!row.bestRunId}
														onClick={() => {
															if (row.bestRunId) onOpenRunDetail(row.bestRunId)
														}}
														className="h-auto px-1 py-0"
													>
														<MerBadge pct={row.avgUnifiedMerPct} />
													</Button>
													{row.missingSemCount > 0 ? (
														<div className="flex flex-wrap items-center justify-end gap-1">
															<InfoBadge
																tone="warning"
																variant="outline"
																className="shrink-0 whitespace-nowrap"
															>
																{t('leaderboard.axes.missingSemShort', {
																	count: row.missingSemCount,
																})}
															</InfoBadge>
															{onComputeSemMer && row.pendingSemRunIds.length > 0 ? (
																<Button
																	type="button"
																	size="sm"
																	variant="ghost"
																	disabled={computingSem}
																	className="h-6 shrink-0 whitespace-nowrap px-1.5 text-basalt-xs"
																	onClick={() => onComputeSemMer(row.pendingSemRunIds)}
																>
																	<Sparkles className="mr-1 size-3 shrink-0" />
																	{computingSem
																		? t('leaderboard.axes.computingSem')
																		: t('leaderboard.axes.computeSem')}
																</Button>
															) : null}
														</div>
													) : null}
													{isVocabOnly && row.pairedBaselineAvgMerPct !== null ? (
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
																row.avgSemMerPct !== null ? `${row.avgSemMerPct.toFixed(1)}%` : '—',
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
											) : hasData && row.missingSemCount > 0 ? (
												<div className="flex flex-col items-end gap-1 tabular-nums">
													<InfoBadge
														tone="warning"
														variant="soft"
														dot
														className="shrink-0 whitespace-nowrap"
													>
														{t('leaderboard.axes.missingSemBadge')}
													</InfoBadge>
													{row.provisionalAvgMerPct !== null ? (
														<span className="whitespace-nowrap text-basalt-xs text-basalt-muted-foreground">
															{t('leaderboard.axes.provisionalPrefix', {
																pct: row.provisionalAvgMerPct.toFixed(2),
															})}
														</span>
													) : null}
													{onComputeSemMer && row.pendingSemRunIds.length > 0 ? (
														<Button
															type="button"
															size="sm"
															variant="outline"
															disabled={computingSem}
															className="h-6 shrink-0 whitespace-nowrap px-2 text-basalt-xs"
															onClick={() => onComputeSemMer(row.pendingSemRunIds)}
														>
															<Sparkles className="mr-1 size-3 shrink-0" />
															{computingSem
																? t('leaderboard.axes.computingSem')
																: t('leaderboard.axes.computeSem')}
														</Button>
													) : null}
												</div>
											) : isVocabOnly && !row.supportsVocab ? (
												<span className="text-basalt-xs text-basalt-muted-foreground">
													{t('leaderboard.vocab.noVocab')}
												</span>
											) : (
												<span className="text-basalt-xs text-basalt-muted-foreground">
													{t('leaderboard.standings.noRuns')}
												</span>
											)}
										</TableCell>
										<TableCell textAlign="end" className="align-top tabular-nums">
											{!row.supportsVocab ? (
												<span className="inline-flex rounded-basalt-sm border border-basalt-border/60 bg-basalt-muted/40 px-2 py-1 text-basalt-xs text-basalt-muted-foreground">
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
														className={`inline-flex items-center gap-1 rounded-basalt-sm border px-2 py-1 text-basalt-xs font-semibold ${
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
										</TableCell>
										<TableCell textAlign="end" className="align-top tabular-nums">
											{trackMode === 'streaming' ? (
												<div className="space-y-1 text-basalt-xs">
													{row.medianWfcP50Ms !== null && row.medianStableP50Ms !== null ? (
														<div className="flex flex-wrap items-center justify-end gap-1 font-semibold text-basalt-foreground">
															<span>
																{row.medianWfcP50Ms}→{row.medianStableP50Ms}ms
															</span>
															{row.medianRevisionLagP50Ms !== null ? (
																<span
																	className={`inline-flex rounded-basalt-sm border px-1 py-0 text-basalt-xs font-semibold ${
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
												<div className="space-y-1 text-basalt-xs">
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
										</TableCell>
										<TableCell className="align-top">
											{row.strengths.length + row.weaknesses.length > 0 ? (
												<div className="flex flex-wrap gap-2">
													{row.strengths.map((item) => (
														<InfoTooltip key={item.label} tooltip={item.detail}>
															<span
																className={`inline-flex items-center gap-1 rounded-basalt-sm border px-2 py-1 text-basalt-xs font-medium ${TAG_COLORS.success.className}`}
															>
																<CheckCircle2 className="size-3 shrink-0" />
																<span>{item.label}</span>
															</span>
														</InfoTooltip>
													))}
													{row.weaknesses.map((item) => (
														<InfoTooltip key={item.label} tooltip={item.detail}>
															<span
																className={`inline-flex items-center gap-1 rounded-basalt-sm border px-2 py-1 text-basalt-xs font-medium ${TAG_COLORS.warning.className}`}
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
										</TableCell>
									</TableRow>
								)
							})}
						</TableBody>
					</Table>
				</div>
			)}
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
		return <LayerCard.Empty title={t('leaderboard.matrix.regimesEmpty', { mode: trackMode })} />
	}

	return (
		<div data-basalt-table-container="" data-edge="attached" className="overflow-x-auto">
			<Table density="compact">
				<TableHeader>
					<TableRow>
						<TableHead className="sticky left-0 z-10 min-w-44 bg-basalt-card">
							{t('leaderboard.matrix.modelHeader', { mode: trackMode })}
						</TableHead>
						<TableHead className="min-w-20 text-center">
							{t('leaderboard.matrix.avgMerHeader')}
						</TableHead>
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
								<TableHead key={reg.id} className="min-w-28 text-center">
									<InfoTooltip
										tooltip={reg.description ? `${reg.label}: ${reg.description}` : reg.label}
									>
										{lensId && onSelectLens ? (
											<Button
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => onSelectLens(lensId)}
												className="h-auto flex-col gap-1 px-2 py-1"
											>
												{heading}
											</Button>
										) : (
											<div className="inline-flex cursor-help flex-col items-center gap-1">
												{heading}
											</div>
										)}
									</InfoTooltip>
								</TableHead>
							)
						})}
					</TableRow>
				</TableHeader>
				<TableBody>
					{matrix.rows.map((row) => (
						<TableRow key={row.providerId}>
							<TableCell className="sticky left-0 z-10 bg-basalt-card">
								<div className="flex items-center justify-between gap-2">
									<ModelChip providerId={row.providerId} size="md" />
									<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground tabular-nums">
										{row.measuredRegimes}/{matrix.regimes.length}
									</span>
								</div>
							</TableCell>
							<TableCell className="text-center tabular-nums">
								{row.avgMerPct !== null ? (
									<span className="text-basalt-sm font-bold text-basalt-foreground">
										{row.avgMerPct.toFixed(1)}%
									</span>
								) : (
									<span className="text-basalt-xs text-basalt-muted-foreground">—</span>
								)}
							</TableCell>
							{matrix.regimes.map((reg) => {
								const cell = row.cells[reg.id]
								if (!cell) return <TableCell key={reg.id} />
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
									<TableCell key={reg.id} className="text-center">
										<InfoTooltip className="inline-flex w-full justify-center" tooltip={tooltip}>
											{cell.status === 'measured' && cell.bestRunId ? (
												<Button
													type="button"
													variant="ghost"
													size="sm"
													onClick={() => onOpenRunDetail(cell.bestRunId as string)}
													className={`relative h-auto w-full min-w-24 flex-col py-2 ${regimeHeatClass(cell)}`}
												>
													{cell.hasVocab ? (
														<span
															aria-hidden="true"
															className="absolute left-2 top-2 size-1.5 rounded-full bg-basalt-tag-violet-foreground"
														/>
													) : null}
													{cell.isBest ? (
														<span className="absolute right-2 top-1 text-basalt-xs font-bold uppercase tracking-tight">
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
												</Button>
											) : (
												<div
													className={`flex w-full min-w-24 flex-col items-center justify-center rounded-basalt-md border px-2 py-2 text-basalt-xs ${regimeHeatClass(cell)}`}
												>
													<span>{cell.displayValue}</span>
													{cell.subLabel ? (
														<span className="text-basalt-xs opacity-75">{cell.subLabel}</span>
													) : null}
												</div>
											)}
										</InfoTooltip>
									</TableCell>
								)
							})}
						</TableRow>
					))}
				</TableBody>
			</Table>
		</div>
	)
})
