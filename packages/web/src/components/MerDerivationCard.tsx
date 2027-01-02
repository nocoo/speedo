import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { TAG_COLORS } from '@nocoo/basalt/components/tag-badge'
import {
	AlertTriangle,
	CheckCircle2,
	ChevronDown,
	ChevronRight,
	RefreshCw,
	Sparkles,
	Volume2,
} from '@nocoo/basalt/icons'
import type { AudioArbitrationOutcome } from '@speedo/shared'
import { useState } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import type { MessageKey } from '../i18n/index.ts'
import { formatAuditTagLabel } from '../viewmodels/bad-cases.state.ts'
import { formatSeverityLabel } from '../viewmodels/badge-format.state.ts'
import { describeAuditTagTooltip } from '../viewmodels/badge-tooltips.state.ts'
import type { SampleMerDerivation } from '../viewmodels/mer-derivation.state.ts'
import { formatPlaybackTime } from '../viewmodels/replay-inspector.state.ts'
import { CountPill, InfoBadge, MerBadge, MetricPill } from './MetricBadges.tsx'

function fmtPct(value: number | null | undefined, digits = 2): string {
	if (value === null || value === undefined || !Number.isFinite(value)) return '—'
	return `${value.toFixed(digits)}%`
}

function fmtSignedPp(value: number | null | undefined, digits = 2): string {
	if (value === null || value === undefined || !Number.isFinite(value)) return '—'
	const sign = value > 0 ? '+' : ''
	return `${sign}${value.toFixed(digits)}pp`
}

function severityBadgeTone(severity: string | null) {
	if (severity === 'equivalent') return 'success' as const
	if (severity === 'minor') return 'info' as const
	if (severity === 'moderate') return 'warning' as const
	if (severity === 'critical') return 'danger' as const
	return 'neutral' as const
}

const AUDIO_ARB_OUTCOME_KEY: Record<AudioArbitrationOutcome, MessageKey> = {
	gt_defective_hyp_faithful: 'replay.derivation.audioArb.outcome.gt_defective_hyp_faithful',
	phonetic_equivalent: 'replay.derivation.audioArb.outcome.phonetic_equivalent',
	gt_defective_contains_speech: 'replay.derivation.audioArb.outcome.gt_defective_contains_speech',
	confirmed_hallucination: 'replay.derivation.audioArb.outcome.confirmed_hallucination',
	confirmed_error: 'replay.derivation.audioArb.outcome.confirmed_error',
	inconclusive: 'replay.derivation.audioArb.outcome.inconclusive',
}

function audioArbOutcomeTone(outcome: string | null) {
	if (
		outcome === 'gt_defective_hyp_faithful' ||
		outcome === 'phonetic_equivalent' ||
		outcome === 'gt_defective_contains_speech'
	) {
		return 'success' as const
	}
	if (outcome === 'confirmed_hallucination' || outcome === 'confirmed_error') {
		return 'danger' as const
	}
	return 'warning' as const
}

function opToneClass(op: 'sub' | 'del' | 'ins'): string {
	if (op === 'sub') {
		return TAG_COLORS.danger.className
	}
	if (op === 'del') {
		return TAG_COLORS.warning.className
	}
	return TAG_COLORS.violet.className
}

export function MerDerivationCard({
	derivation,
	hoveredTokenIndex,
	onHoverTokenIndex,
	onPlayTokenWindow,
	onSwitchTrack,
	onTriggerSemanticJudge,
	semanticJudging = false,
	onTriggerAudioArbitration,
	audioArbitrating = false,
}: {
	derivation: SampleMerDerivation
	hoveredTokenIndex: number | null
	onHoverTokenIndex: (index: number | null) => void
	onPlayTokenWindow: (clipStartMs: number, clipEndMs: number, label: string) => void
	onSwitchTrack?: (track: 'normalized' | 'formatted') => void
	onTriggerSemanticJudge?: () => void
	semanticJudging?: boolean
	onTriggerAudioArbitration?: (force?: boolean) => void
	audioArbitrating?: boolean
}) {
	const { t, locale } = useI18n()
	const [showNormalizedPair, setShowNormalizedPair] = useState(false)

	const {
		rule,
		formatted,
		semantic,
		audioArbitration,
		unified,
		activeTrackSummary,
		entities,
		signals,
	} = derivation

	const hasAnySignal =
		signals.hasLooping ||
		signals.falseEmission ||
		signals.prematureCutoff ||
		signals.auditTag !== null ||
		signals.tail3ExactMatch !== null ||
		(signals.tradSimpDiffCount !== null && signals.tradSimpDiffCount > 0) ||
		signals.bWerPct !== null ||
		signals.punctF1Pct !== null ||
		signals.itnFsprPct !== null ||
		signals.hasHotwords ||
		signals.alignmentSource !== null ||
		signals.alignmentHealthScore !== null ||
		signals.rtfx !== null ||
		signals.ttftMs !== null ||
		signals.wfcMedianMs !== null ||
		signals.wbeMaeMs !== null ||
		signals.neNormalizedPct !== null

	const activeErrorCount = activeTrackSummary.totalErrors
	const primaryPrefix =
		derivation.regime === 'non_speech'
			? undefined
			: !unified.usesFallbackRuleOnly && semantic.semMerPct !== null
				? 'Uni'
				: 'Rule'

	const hitEntityCount = entities.filter((e) => e.hit).length

	return (
		<div
			className="grid grid-cols-1 gap-basalt-layout lg:grid-cols-12"
			data-testid="mer-derivation-section"
		>
			{/* Left: Step-by-step MER Mathematical Derivation */}
			<LayerCard className="min-w-0 lg:col-span-7">
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<LayerCard.Title>{t('replay.derivation.title')}</LayerCard.Title>
						{derivation.regime === 'non_speech' ? (
							<InfoBadge tone={signals.falseEmission ? 'danger' : 'success'} variant="soft" dot>
								{signals.falseEmission
									? t('replay.inspector.falseEmission')
									: t('replay.inspector.nonSpeech')}
							</InfoBadge>
						) : (
							<MerBadge
								rate={unified.primaryMerPct !== null ? unified.primaryMerPct / 100 : null}
								prefix={primaryPrefix}
							/>
						)}
					</div>
					<InfoBadge tone="neutral" variant="outline" className="font-mono">
						{rule.normalizerVersion}
					</InfoBadge>
				</LayerCard.Header>

				<LayerCard.Body className="space-y-3">
					{derivation.regime === 'non_speech' ? (
						<div
							className={`rounded-basalt-md border p-4 ${
								signals.falseEmission
									? 'border-basalt-tag-danger-border bg-basalt-danger-tint/60'
									: 'border-basalt-tag-success-border bg-basalt-success-tint/60'
							}`}
						>
							<div className="flex items-center gap-2 text-basalt-md font-semibold">
								{signals.falseEmission ? (
									<AlertTriangle className="size-4 text-basalt-danger" />
								) : (
									<CheckCircle2 className="size-4 text-basalt-success" />
								)}
								<span>
									{signals.falseEmission
										? t('replay.derivation.nonSpeechFailTitle')
										: t('replay.derivation.nonSpeechPassTitle')}
								</span>
							</div>
							<p className="mt-2 text-basalt-sm text-basalt-muted-foreground">
								{signals.falseEmission
									? t('replay.derivation.nonSpeechFailDesc')
									: t('replay.derivation.nonSpeechPassDesc')}
							</p>
						</div>
					) : derivation.regime === 'call_failed' ? (
						<div className="rounded-basalt-md border border-basalt-tag-danger-border bg-basalt-danger-tint/60 p-4">
							<div className="flex items-center gap-2 text-basalt-md font-semibold text-basalt-danger">
								<AlertTriangle className="size-4" />
								<span>
									{t('replay.derivation.callFailedTitle', { status: derivation.callStatus })}
								</span>
							</div>
							<p className="mt-2 text-basalt-sm text-basalt-muted-foreground">
								{derivation.errorMessage || t('replay.derivation.callFailedDesc')}
							</p>
						</div>
					) : derivation.regime === 'empty_speech' ? (
						<div className="space-y-3 rounded-basalt-md border border-basalt-tag-danger-border bg-basalt-danger-tint/60 p-4">
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-2 text-basalt-md font-semibold text-basalt-danger">
									<AlertTriangle className="size-4" />
									<span>{t('replay.derivation.emptySpeechTitle')}</span>
								</div>
								<MerBadge rate={1} prefix="Uni" />
							</div>
							<p className="text-basalt-sm text-basalt-muted-foreground">
								{t('replay.derivation.emptySpeechDesc', { n: rule.n })}
							</p>
							<div className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-3 py-2 font-mono text-basalt-sm tabular-nums">
								Rule (0+{rule.d}+0)/{rule.n} = 100.00% · Sem = 100.00% → Unified ={' '}
								{fmtPct(unified.primaryMerPct)}
							</div>
						</div>
					) : (
						<div className="space-y-3">
							{/* Step 1: Rule MER */}
							<div className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<span className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('replay.derivation.step1Title')}
									</span>
									<div className="flex flex-wrap items-center gap-2">
										{rule.perEditImpactPp !== null ? (
											<InfoBadge tone="neutral" variant="outline" className="tabular-nums">
												{t('replay.derivation.perEditImpact', {
													pp: rule.perEditImpactPp.toFixed(2),
												})}
											</InfoBadge>
										) : null}
										<InfoBadge tone="info" variant="soft" className="tabular-nums">
											{fmtPct(rule.merPct)}
										</InfoBadge>
									</div>
								</div>

								<div className="overflow-x-auto rounded-basalt-sm border border-basalt-border/60 bg-basalt-secondary/40 px-3 py-2 font-mono text-basalt-sm tabular-nums">
									({rule.s} + {rule.d} + {rule.i}) / {rule.n} = {rule.totalEdits} / {rule.n} ={' '}
									<span className="font-semibold text-basalt-foreground">
										{fmtPct(rule.merPct)}
									</span>
								</div>

								<div className="space-y-2">
									{rule.totalEdits > 0 ? (
										<div
											className="flex h-2 w-full overflow-hidden rounded-full bg-basalt-secondary"
											aria-label={t('replay.derivation.editMixAria')}
										>
											{rule.s > 0 ? (
												<div
													style={{ width: `${rule.subSharePct}%` }}
													className="h-full bg-basalt-danger-solid"
												/>
											) : null}
											{rule.d > 0 ? (
												<div
													style={{ width: `${rule.delSharePct}%` }}
													className="h-full bg-basalt-warning-solid"
												/>
											) : null}
											{rule.i > 0 ? (
												<div
													style={{ width: `${rule.insSharePct}%` }}
													className="h-full bg-basalt-chart-4"
												/>
											) : null}
										</div>
									) : null}
									<div className="flex flex-wrap items-center justify-between gap-2 text-basalt-xs text-basalt-muted-foreground tabular-nums">
										<div className="flex flex-wrap items-center gap-3">
											<span>{t('replay.derivation.subCount', { count: rule.s })}</span>
											<span>{t('replay.derivation.delCount', { count: rule.d })}</span>
											<span>{t('replay.derivation.insCount', { count: rule.i })}</span>
											<span>{t('replay.derivation.refUnits', { count: rule.n })}</span>
										</div>
										<div className="flex flex-wrap items-center gap-2">
											<span>
												Fmt ({formatted.s}+{formatted.d}+{formatted.i})/{formatted.n} ={' '}
												{fmtPct(formatted.merPct)}
											</span>
											{formatted.formatGapPp !== null ? (
												<InfoBadge
													tone={formatted.isFormatOnlyDiff ? 'info' : 'neutral'}
													variant="soft"
													className="tabular-nums"
												>
													{t('replay.derivation.fmtGap', {
														gap: fmtSignedPp(formatted.formatGapPp),
													})}
												</InfoBadge>
											) : null}
										</div>
									</div>
								</div>

								{formatted.isFormatOnlyDiff ? (
									<div
										className={`flex flex-wrap items-center justify-between gap-2 rounded-basalt-sm border px-3 py-2 text-basalt-xs ${TAG_COLORS.info.className}`}
									>
										<span>{t('replay.derivation.formatOnlyHint')}</span>
										{derivation.activeTrack === 'normalized' && onSwitchTrack ? (
											<Button
												type="button"
												size="sm"
												variant="outline"
												className="h-6 px-2 text-basalt-xs"
												onClick={() => onSwitchTrack('formatted')}
											>
												{t('replay.derivation.switchToFmt')}
											</Button>
										) : null}
									</div>
								) : null}
							</div>

							{/* Step 2: Semantic Judge (Ruler #2) */}
							<div className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<span className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('replay.derivation.step2Title')}
									</span>
									<div className="flex flex-wrap items-center gap-2">
										{semantic.suspectedDirtyGt ? (
											<InfoBadge tone="danger" variant="soft">
												{t('replay.derivation.dirtyGtBadge')}
											</InfoBadge>
										) : null}
										<InfoBadge tone={severityBadgeTone(semantic.severity)} variant="soft" dot>
											{semantic.severity
												? formatSeverityLabel(semantic.severity, locale)
												: t('replay.derivation.semPendingBadge')}
										</InfoBadge>
										{semantic.semMerPct !== null ? (
											<InfoBadge tone="neutral" variant="outline" className="tabular-nums">
												{fmtPct(semantic.semMerPct)}
											</InfoBadge>
										) : null}
									</div>
								</div>

								{semantic.formulaKind === 'zero_exact' ? (
									<div
										className={`rounded-basalt-sm border px-3 py-2 font-mono text-basalt-sm tabular-nums ${TAG_COLORS.success.className}`}
									>
										{t('replay.derivation.formulaZeroExact')}
									</div>
								) : semantic.formulaKind === 'waived' ? (
									<div
										className={`rounded-basalt-sm border px-3 py-2 font-mono text-basalt-sm tabular-nums ${TAG_COLORS.success.className}`}
									>
										{t('replay.derivation.formulaWaived', {
											rule: fmtPct(rule.merPct),
										})}
									</div>
								) : semantic.formulaKind === 'weighted' ? (
									<div className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-secondary/40 px-3 py-2 font-mono text-basalt-sm tabular-nums">
										{t('replay.derivation.formulaWeighted', {
											rule: fmtPct(rule.merPct),
											weight: (semantic.weight ?? 0).toFixed(2),
											sem: fmtPct(semantic.semMerPct),
										})}
									</div>
								) : semantic.formulaKind === 'critical_bonus' ? (
									<div
										className={`rounded-basalt-sm border px-3 py-2 font-mono text-basalt-sm tabular-nums ${TAG_COLORS.danger.className}`}
									>
										{t('replay.derivation.formulaCriticalBonus', {
											rule: fmtPct(rule.merPct),
											n: rule.n,
											bonus: semantic.criticalBonusPp.toFixed(2),
											sem: fmtPct(semantic.semMerPct),
										})}
									</div>
								) : semantic.formulaKind === 'critical_floor' ? (
									<div
										className={`rounded-basalt-sm border px-3 py-2 font-mono text-basalt-sm tabular-nums ${TAG_COLORS.danger.className}`}
									>
										{t('replay.derivation.formulaCriticalFloor', {
											rule: fmtPct(rule.merPct),
											sem: fmtPct(semantic.semMerPct),
										})}
									</div>
								) : (
									<div className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-sm border border-basalt-border/60 bg-basalt-secondary/30 px-3 py-2 text-basalt-xs text-basalt-muted-foreground">
										<span>{t('replay.derivation.semPendingDesc')}</span>
										{onTriggerSemanticJudge ? (
											<Button
												type="button"
												size="sm"
												variant="secondary"
												disabled={semanticJudging}
												onClick={onTriggerSemanticJudge}
												className="h-7 px-3 text-basalt-xs"
											>
												<Sparkles className="mr-1 size-3" />
												{semanticJudging
													? t('replay.derivation.runningSemJudge')
													: t('replay.derivation.runSemJudge')}
											</Button>
										) : null}
									</div>
								)}

								{semantic.reason ? (
									<div className="rounded-basalt-sm border-l-2 border-basalt-primary/60 bg-basalt-secondary/35 px-3 py-2 text-basalt-sm text-basalt-foreground">
										<span className="mr-1 text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
											{t('replay.derivation.judgeReasonLabel')}
										</span>
										{semantic.reason}
									</div>
								) : null}
							</div>

							{/* Step 2b: Audio Arbitration (Decision 2) */}
							{audioArbitration.arbitrated || audioArbitration.eligible ? (
								<div
									className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3"
									data-testid="audio-arbitration-section"
								>
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div className="flex flex-wrap items-center gap-2">
											<Volume2 className="size-3.5 text-basalt-primary" />
											<span className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
												{t('replay.derivation.audioArb.title')}
											</span>
											{audioArbitration.model ? (
												<Code className="text-basalt-xs">{audioArbitration.model}</Code>
											) : null}
										</div>
										<div className="flex flex-wrap items-center gap-2">
											{audioArbitration.arbitrated && audioArbitration.outcome ? (
												<InfoBadge
													tone={audioArbOutcomeTone(audioArbitration.outcome)}
													variant="soft"
													dot
												>
													{t(AUDIO_ARB_OUTCOME_KEY[audioArbitration.outcome])}
												</InfoBadge>
											) : null}
											{audioArbitration.arbitrated && onTriggerAudioArbitration ? (
												<Button
													type="button"
													size="sm"
													variant="outline"
													disabled={audioArbitrating}
													onClick={() => onTriggerAudioArbitration(true)}
													className="h-7 px-2 text-basalt-xs"
												>
													<RefreshCw
														className={`mr-1 size-3 ${audioArbitrating ? 'animate-spin' : ''}`}
													/>
													{audioArbitrating
														? t('replay.derivation.audioArb.runningButton')
														: t('replay.derivation.audioArb.rerunButton')}
												</Button>
											) : null}
										</div>
									</div>

									{audioArbitration.arbitrated ? (
										<>
											<div className="flex flex-wrap items-center gap-2">
												<MetricPill
													label={t('replay.derivation.audioArb.faithfulnessLabel')}
													value={
														audioArbitration.hypFaithfulness !== null
															? `${audioArbitration.hypFaithfulness.toFixed(2)} / 4.0`
															: '—'
													}
													tone={
														(audioArbitration.hypFaithfulness ?? 0) >= 3
															? 'success'
															: (audioArbitration.hypFaithfulness ?? 0) < 2
																? 'danger'
																: 'neutral'
													}
												/>
												<MetricPill
													label={t('replay.derivation.audioArb.dirtyGtProbLabel')}
													value={
														audioArbitration.dirtyGtProbPct !== null
															? `${audioArbitration.dirtyGtProbPct.toFixed(1)}%`
															: '—'
													}
													tone={
														(audioArbitration.dirtyGtProbPct ?? 0) >= 70 ? 'warning' : 'neutral'
													}
												/>
												<MetricPill
													label={t('replay.derivation.audioArb.hallucProbLabel')}
													value={
														audioArbitration.hallucinationProbPct !== null
															? `${audioArbitration.hallucinationProbPct.toFixed(1)}%`
															: '—'
													}
													tone={
														(audioArbitration.hallucinationProbPct ?? 0) >= 70
															? 'danger'
															: 'neutral'
													}
												/>
											</div>

											{audioArbitration.severityProbs ? (
												<div className="space-y-1">
													<div className="flex items-center justify-between text-basalt-xs text-basalt-muted-foreground tabular-nums">
														<span>{t('replay.derivation.audioArb.probBarLabel')}</span>
														<span>
															Eq {(audioArbitration.severityProbs.equivalent * 100).toFixed(0)}% ·
															Min {(audioArbitration.severityProbs.minor * 100).toFixed(0)}% · Mod{' '}
															{(audioArbitration.severityProbs.moderate * 100).toFixed(0)}% · Crit{' '}
															{(audioArbitration.severityProbs.critical * 100).toFixed(0)}%
														</span>
													</div>
													<div className="flex h-2 w-full overflow-hidden rounded-full bg-basalt-secondary/60">
														<div
															style={{
																width: `${audioArbitration.severityProbs.equivalent * 100}%`,
															}}
															className="h-full bg-basalt-success-solid"
														/>
														<div
															style={{ width: `${audioArbitration.severityProbs.minor * 100}%` }}
															className="h-full bg-basalt-info-solid"
														/>
														<div
															style={{
																width: `${audioArbitration.severityProbs.moderate * 100}%`,
															}}
															className="h-full bg-basalt-warning-solid"
														/>
														<div
															style={{
																width: `${audioArbitration.severityProbs.critical * 100}%`,
															}}
															className="h-full bg-basalt-danger-solid"
														/>
													</div>
												</div>
											) : null}

											{audioArbitration.overrodeSemantic ? (
												<div
													className={`flex flex-wrap items-center justify-between gap-2 rounded-basalt-sm border px-3 py-2 text-basalt-xs ${TAG_COLORS.success.className}`}
												>
													<div className="flex items-center gap-2">
														<CheckCircle2 className="size-3.5 shrink-0" />
														<span>
															{t('replay.derivation.audioArb.overrideBanner', {
																prevSeverity: audioArbitration.originalTextSeverity
																	? formatSeverityLabel(
																			audioArbitration.originalTextSeverity,
																			locale,
																		)
																	: 'N/A',
																prevSem: fmtPct(audioArbitration.originalTextSemMerPct),
															})}
														</span>
													</div>
													<span className="font-mono font-semibold tabular-nums">
														{t('replay.derivation.textVsArbCompare', {
															text: fmtPct(audioArbitration.originalTextSemMerPct),
															arb: fmtPct(semantic.semMerPct),
														})}
													</span>
												</div>
											) : null}
										</>
									) : (
										<div className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-sm border border-basalt-border/60 bg-basalt-secondary/30 px-3 py-2 text-basalt-xs text-basalt-muted-foreground">
											<span>{t('replay.derivation.audioArb.pendingDesc')}</span>
											{onTriggerAudioArbitration ? (
												<Button
													type="button"
													size="sm"
													variant="secondary"
													disabled={audioArbitrating}
													onClick={() => onTriggerAudioArbitration(false)}
													className="h-7 px-3 text-basalt-xs"
												>
													<Volume2 className="mr-1 size-3" />
													{audioArbitrating
														? t('replay.derivation.audioArb.runningButton')
														: t('replay.derivation.audioArb.runButton')}
												</Button>
											) : null}
										</div>
									)}
								</div>
							) : null}

							{/* Step 3: Unified Composite */}
							<div className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<span className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('replay.derivation.step3Title')}
									</span>
									<div className="flex flex-wrap items-center gap-2">
										{unified.semanticDeltaPp !== null ? (
											<InfoBadge
												tone={
													unified.semanticDeltaPp < -0.05
														? 'success'
														: unified.semanticDeltaPp > 0.05
															? 'danger'
															: 'neutral'
												}
												variant="soft"
												className="tabular-nums"
											>
												{t('replay.derivation.semDelta', {
													delta: fmtSignedPp(unified.semanticDeltaPp),
												})}
											</InfoBadge>
										) : null}
										{unified.accuracyPct !== null ? (
											<InfoBadge tone="neutral" variant="outline" className="tabular-nums">
												{t('replay.derivation.accuracyValue', {
													acc: unified.accuracyPct.toFixed(2),
												})}
											</InfoBadge>
										) : null}
									</div>
								</div>

								{!unified.usesFallbackRuleOnly &&
								unified.ruleContributionPct !== null &&
								unified.semContributionPct !== null ? (
									<div className="overflow-x-auto rounded-basalt-sm border border-basalt-primary/30 bg-basalt-primary/5 px-3 py-2 font-mono text-basalt-sm tabular-nums">
										{unified.ruleWeightPct}% × {fmtPct(rule.merPct)} + {unified.semWeightPct}% ×{' '}
										{fmtPct(semantic.semMerPct)} = {unified.ruleContributionPct.toFixed(2)}% +{' '}
										{unified.semContributionPct.toFixed(2)}% ={' '}
										<span className="font-bold text-basalt-foreground">
											{fmtPct(unified.primaryMerPct)}
										</span>
									</div>
								) : (
									<div className="overflow-x-auto rounded-basalt-sm border border-basalt-border/60 bg-basalt-secondary/40 px-3 py-2 font-mono text-basalt-sm tabular-nums">
										{t('replay.derivation.fallbackComposite', {
											rule: fmtPct(rule.merPct),
											primary: fmtPct(unified.primaryMerPct),
										})}
									</div>
								)}
							</div>
						</div>
					)}

					{derivation.normalizationPair.show ? (
						<div className="border-t border-basalt-border/60 pt-2">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								className="h-7 px-2 text-basalt-xs text-basalt-muted-foreground"
								onClick={() => setShowNormalizedPair((v) => !v)}
							>
								{showNormalizedPair ? (
									<ChevronDown className="mr-1 size-3.5" />
								) : (
									<ChevronRight className="mr-1 size-3.5" />
								)}
								{t('replay.derivation.normPairToggle')}
							</Button>
							{showNormalizedPair ? (
								<div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
									<div className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-secondary/30 p-3">
										<div className="mb-1 text-basalt-xs font-medium text-basalt-muted-foreground">
											{t('replay.derivation.normRefLabel')}
										</div>
										<Code className="block whitespace-pre-wrap text-basalt-xs">
											{derivation.normalizationPair.refSpoken}
										</Code>
									</div>
									<div className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-secondary/30 p-3">
										<div className="mb-1 text-basalt-xs font-medium text-basalt-muted-foreground">
											{t('replay.derivation.normHypLabel')}
										</div>
										<Code className="block whitespace-pre-wrap text-basalt-xs">
											{derivation.normalizationPair.hypNormalized ||
												t('replay.inspector.emptyOutput')}
										</Code>
									</div>
								</div>
							) : null}
						</div>
					) : null}
				</LayerCard.Body>
			</LayerCard>

			{/* Right: Interactive Error Contributors, Entities & Diagnostic Signals */}
			<LayerCard className="min-w-0 lg:col-span-5">
				<LayerCard.Header divided>
					<div className="flex items-center gap-2">
						<LayerCard.Title>{t('replay.derivation.breakdownTitle')}</LayerCard.Title>
						<CountPill count={activeErrorCount} />
					</div>
					<InfoBadge tone="neutral" variant="outline">
						{activeTrackSummary.track === 'formatted'
							? t('replay.inspector.trackFmt')
							: t('replay.inspector.trackNorm')}
					</InfoBadge>
				</LayerCard.Header>

				<LayerCard.Body className="space-y-4">
					<div className="space-y-2">
						<div className="flex items-center justify-between text-basalt-xs font-medium text-basalt-muted-foreground">
							<span>{t('replay.derivation.errorContributorsTitle')}</span>
							{activeErrorCount > 0 ? <span>{t('replay.derivation.hoverToSyncHint')}</span> : null}
						</div>
						{activeTrackSummary.errorContributors.length === 0 ? (
							<div
								className={`flex flex-wrap items-center justify-between gap-2 rounded-basalt-md border px-3 py-3 text-basalt-sm ${TAG_COLORS.success.className}`}
							>
								<span className="flex items-center gap-2">
									<CheckCircle2 className="size-4 shrink-0" />
									{t('replay.derivation.zeroEditsInTrack', {
										track:
											activeTrackSummary.track === 'formatted'
												? t('replay.inspector.trackFmt')
												: t('replay.inspector.trackNorm'),
									})}
								</span>
								{formatted.isFormatOnlyDiff &&
								activeTrackSummary.track === 'normalized' &&
								onSwitchTrack ? (
									<Button
										type="button"
										size="sm"
										variant="outline"
										className="text-basalt-xs"
										onClick={() => onSwitchTrack('formatted')}
									>
										{t('replay.derivation.switchToFmt')}
									</Button>
								) : null}
							</div>
						) : (
							<div className="max-h-60 space-y-2 overflow-y-auto pr-1">
								{activeTrackSummary.errorContributors.map((item) => {
									const isHovered = hoveredTokenIndex === item.stepIndex
									const opLabel =
										item.op === 'sub'
											? t('replay.derivation.opSub')
											: item.op === 'del'
												? t('replay.derivation.opDel')
												: t('replay.derivation.opIns')
									return (
										<Button
											key={`${item.stepIndex}-${item.op}-${item.label}`}
											type="button"
											variant="outline"
											size="sm"
											onMouseEnter={() => onHoverTokenIndex(item.stepIndex)}
											onMouseLeave={() => onHoverTokenIndex(null)}
											onFocus={() => onHoverTokenIndex(item.stepIndex)}
											onBlur={() => onHoverTokenIndex(null)}
											onClick={() =>
												onPlayTokenWindow(
													Math.round(item.clipStartMs),
													Math.round(item.clipEndMs),
													`${(item.clipStartMs / 1000).toFixed(2)}s–${(item.clipEndMs / 1000).toFixed(2)}s`,
												)
											}
											className={`flex h-auto w-full shrink flex-wrap items-center justify-between gap-2 whitespace-normal px-3 py-2 text-left font-normal ${
												isHovered
													? 'border-basalt-primary bg-basalt-primary/10 ring-1 ring-basalt-primary'
													: 'bg-basalt-background/50'
											}`}
										>
											<span className="flex min-w-0 items-center gap-2">
												<span
													className={`shrink-0 rounded-basalt-sm border px-2 py-1 text-basalt-xs font-semibold uppercase ${opToneClass(item.op)}`}
												>
													{opLabel}
												</span>
												<span className="truncate font-mono text-basalt-sm font-medium text-basalt-foreground">
													{item.label}
												</span>
											</span>
											<span className="flex shrink-0 items-center gap-2 text-basalt-xs text-basalt-muted-foreground tabular-nums">
												{item.impactPp !== null ? (
													<span className="font-mono font-medium">
														+{item.impactPp.toFixed(1)}pp
													</span>
												) : null}
												<span>
													{item.hasPhysicalAlignment ? '' : '~'}
													{formatPlaybackTime(item.tokenStartMs)}
												</span>
												<Volume2 className="size-3.5 opacity-75" />
											</span>
										</Button>
									)
								})}
							</div>
						)}
					</div>

					{entities.length > 0 ? (
						<div className="space-y-2 border-t border-basalt-border/60 pt-3">
							<div className="flex items-center justify-between text-basalt-xs font-medium text-basalt-muted-foreground">
								<span>{t('replay.derivation.entitiesTitle')}</span>
								<span className="tabular-nums">
									{hitEntityCount} / {entities.length}
								</span>
							</div>
							<div className="flex flex-wrap gap-2">
								{entities.map((ent, idx) => (
									<InfoBadge
										key={`${ent.term}-${idx}`}
										tone={ent.hit ? 'success' : 'danger'}
										variant="soft"
										dot
									>
										{ent.term}
									</InfoBadge>
								))}
							</div>
						</div>
					) : null}

					{hasAnySignal ? (
						<div className="space-y-2 border-t border-basalt-border/60 pt-3">
							<div className="text-basalt-xs font-medium text-basalt-muted-foreground">
								{t('replay.derivation.signalsTitle')}
							</div>
							<div className="flex flex-wrap gap-2">
								{signals.hasLooping ? (
									<InfoBadge tone="danger" variant="soft">
										{t('replay.derivation.signalLooping')}
									</InfoBadge>
								) : null}
								{signals.falseEmission ? (
									<InfoBadge tone="danger" variant="soft">
										{t('replay.derivation.signalFalseEmission')}
									</InfoBadge>
								) : null}
								{signals.prematureCutoff ? (
									<InfoBadge tone="warning" variant="soft">
										{t('replay.derivation.signalPrematureCutoff')}
									</InfoBadge>
								) : null}
								{signals.auditTag ? (
									<InfoBadge
										tone={
											signals.auditTag === 'confirmed_model_bug'
												? 'danger'
												: signals.auditTag === 'dirty_ground_truth'
													? 'warning'
													: 'info'
										}
										variant="soft"
										tooltip={describeAuditTagTooltip(signals.auditTag, locale)}
									>
										{formatAuditTagLabel(signals.auditTag, locale)}
									</InfoBadge>
								) : null}
								{signals.tail3ExactMatch !== null ? (
									<MetricPill
										label="Tail-3"
										value={
											signals.tail3ExactMatch > 0
												? t('replay.derivation.tailPass')
												: t('replay.derivation.tailMiss')
										}
										tone={signals.tail3ExactMatch > 0 ? 'success' : 'danger'}
									/>
								) : null}
								{signals.tradSimpDiffCount !== null && signals.tradSimpDiffCount > 0 ? (
									<MetricPill
										label={t('replay.derivation.tradSimpLabel')}
										value={signals.tradSimpDiffCount}
										tone="warning"
									/>
								) : null}
								{signals.bWerPct !== null ? (
									<MetricPill
										label="B-WER"
										value={`${signals.bWerPct.toFixed(1)}%`}
										tone={signals.bWerPct > 15 ? 'warning' : 'neutral'}
									/>
								) : null}
								{signals.uWerPct !== null ? (
									<MetricPill label="U-WER" value={`${signals.uWerPct.toFixed(1)}%`} />
								) : null}
								{signals.punctF1Pct !== null ? (
									<MetricPill label="Punct F1" value={`${signals.punctF1Pct.toFixed(1)}%`} />
								) : null}
								{signals.itnFsprPct !== null ? (
									<MetricPill label="ITN FSPR" value={`${signals.itnFsprPct.toFixed(1)}%`} />
								) : null}
								{signals.hasHotwords ? (
									<MetricPill label="+Vocab" value={`${signals.hotwordCount}`} tone="info" />
								) : null}
								{signals.alignmentSource ? (
									<InfoBadge
										tone={signals.alignmentSource === 'mfa_gold' ? 'success' : 'info'}
										variant="soft"
									>
										{signals.alignmentSource === 'mfa_gold'
											? t('replay.derivation.alignSourceMfa')
											: t('replay.derivation.alignSourceQwen3Fa')}
									</InfoBadge>
								) : null}
								{signals.alignmentHealthScore !== null ? (
									<MetricPill
										label={t('replay.derivation.alignHealthLabel')}
										value={`${(signals.alignmentHealthScore * 100).toFixed(0)}%`}
										tone={
											signals.alignmentHealthScore < 0.75
												? 'danger'
												: signals.alignmentHealthScore < 0.9
													? 'warning'
													: 'success'
										}
										tooltip={
											signals.alignmentHealthScore < 0.75
												? t('replay.derivation.alignHealthLowTooltip', {
														pct: (signals.alignmentHealthScore * 100).toFixed(1),
														zero: signals.alignmentZeroDurationCount ?? 0,
														clamped: signals.alignmentClampedCount ?? 0,
													})
												: t('replay.derivation.alignHealthOkTooltip', {
														pct: (signals.alignmentHealthScore * 100).toFixed(1),
														zero: signals.alignmentZeroDurationCount ?? 0,
														clamped: signals.alignmentClampedCount ?? 0,
													})
										}
									/>
								) : null}
								<MetricPill
									label={t('replay.derivation.durationLabel')}
									value={formatPlaybackTime(signals.durationMs)}
								/>
								{signals.rtfx !== null ? (
									<MetricPill label="RTFx" value={`${signals.rtfx.toFixed(1)}x`} />
								) : null}
								{signals.ttftMs !== null ? (
									<MetricPill label="TTFT" value={`${Math.round(signals.ttftMs)}ms`} />
								) : null}
								{signals.wfcMedianMs !== null ? (
									<MetricPill label="WFC P50" value={`${Math.round(signals.wfcMedianMs)}ms`} />
								) : null}
								{signals.stableLatencyMedianMs !== null ? (
									<MetricPill
										label="Stable P50"
										value={`${Math.round(signals.stableLatencyMedianMs)}ms`}
									/>
								) : null}
								{signals.revisionLagMedianMs !== null ? (
									<MetricPill
										label={t('replay.derivation.revLagLabel')}
										value={`+${signals.revisionLagMedianMs}ms`}
										tone={
											signals.revisionLagMedianMs <= 150
												? 'success'
												: signals.revisionLagMedianMs >= 800
													? 'warning'
													: 'info'
										}
										tooltip={t('replay.derivation.revLagTooltip')}
									/>
								) : null}
								{signals.endpointLatencyMs !== null ? (
									<MetricPill
										label="Endpoint"
										value={`${Math.round(signals.endpointLatencyMs)}ms`}
									/>
								) : null}
								{signals.wbeMaeMs !== null ? (
									<MetricPill
										label="WBE MAE"
										value={`${signals.wbeMaeMs.toFixed(1)}ms`}
										tone={
											signals.wbeMaeMs <= 35
												? 'success'
												: signals.wbeMaeMs <= 100
													? 'info'
													: 'warning'
										}
										tooltip={t('leaderboard.specialist.wbeMae.tooltip')}
									/>
								) : null}
								{signals.wts100Pct !== null ? (
									<MetricPill
										label="WTS@100ms"
										value={`${signals.wts100Pct.toFixed(1)}%`}
										tone={signals.wts100Pct >= 80 ? 'success' : 'neutral'}
									/>
								) : null}
								{signals.wts50Pct !== null ? (
									<MetricPill
										label="WTS@50ms"
										value={`${signals.wts50Pct.toFixed(1)}%`}
										tone={signals.wts50Pct >= 85 ? 'success' : 'neutral'}
									/>
								) : null}
								{signals.neNormalizedPct !== null ? (
									<MetricPill
										label="NE"
										value={`${signals.neNormalizedPct.toFixed(1)}%`}
										tone={signals.neNormalizedPct > 25 ? 'warning' : 'neutral'}
									/>
								) : null}
							</div>
							{signals.auditNote ? (
								<p className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-secondary/30 px-3 py-2 text-basalt-xs text-basalt-muted-foreground">
									{signals.auditNote}
								</p>
							) : null}
						</div>
					) : null}
				</LayerCard.Body>
			</LayerCard>
		</div>
	)
}
