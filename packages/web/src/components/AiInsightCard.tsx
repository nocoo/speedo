import { Button } from '@nocoo/basalt/components/button'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { Skeleton } from '@nocoo/basalt/components/skeleton'
import { toast } from '@nocoo/basalt/components/toast'
import { ChevronDown, ChevronRight, ExternalLink, RefreshCw, Sparkles } from '@nocoo/basalt/icons'
import type {
	AiEvaluationRecord,
	AiEvaluationScope,
	AiEvaluationTrack,
	AuditTag,
} from '@speedo/shared'
import { useMemo, useState } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import type { MessageKey } from '../i18n/index.ts'
import { useAiEvaluationActions } from '../services/use-speedo-hooks.ts'
import { computeAiFreshness, findLatestAiEvalForTarget } from '../viewmodels/ai-insights.state.ts'
import { formatAuditTagLabel } from '../viewmodels/bad-cases.state.ts'
import {
	formatEvalScopeLabel,
	formatRootCauseCategoryLabel,
	formatSeverityLabel,
	formatVerdictLabel,
} from '../viewmodels/badge-format.state.ts'
import { InfoBadge } from './MetricBadges.tsx'
import { useModelCatalog } from './ModelCatalogContext.tsx'

function verdictTone(level: string | null | undefined) {
	if (level === 'pass') return 'success' as const
	if (level === 'fail') return 'danger' as const
	if (level === 'comparative') return 'info' as const
	return 'warning' as const
}

function severityTone(sev: string) {
	if (sev === 'high' || sev === 'critical_semantic' || sev === 'suspected_dirty_gt') {
		return 'danger' as const
	}
	if (sev === 'medium' || sev === 'minor_semantic') return 'warning' as const
	if (sev === 'formatting_itn') return 'success' as const
	return 'neutral' as const
}

const SCOPE_DEFAULT_TITLE_KEYS: Record<AiEvaluationScope, MessageKey> = {
	run: 'ai.card.title.run',
	group: 'ai.card.title.group',
	model: 'ai.card.title.model',
	suite: 'ai.card.title.suite',
	case: 'ai.card.title.case',
}

export function AiInsightCard({
	scope,
	targetId,
	track = null,
	title,
	emptyHint,
	evaluations: evaluationsProp,
	latestRelatedRunAt,
	streamDrafts: streamDraftsProp,
	defaultExpanded = false,
	compact = false,
	onEvaluationSaved: onEvaluationSavedProp,
	onOpenFullReport: onOpenFullReportProp,
	onApplyAuditTag,
}: {
	scope: AiEvaluationScope
	targetId: string
	track?: AiEvaluationTrack | null
	title?: string
	emptyHint?: string
	evaluations?: readonly AiEvaluationRecord[]
	latestRelatedRunAt?: string | null
	streamDrafts?: Record<string, string>
	defaultExpanded?: boolean
	compact?: boolean
	onEvaluationSaved?: (ev: AiEvaluationRecord) => void
	onOpenFullReport?: (evalId: string) => void
	onApplyAuditTag?: (runId: string, sampleId: string, tag: AuditTag, summary: string) => void
}) {
	const { t, locale } = useI18n()
	const catalog = useModelCatalog()
	const evaluations = evaluationsProp ?? catalog.aiEvaluations
	const streamDrafts = streamDraftsProp ?? catalog.aiStreamDrafts
	const onEvaluationSaved = onEvaluationSavedProp ?? catalog.onAiEvaluationSaved
	const onOpenFullReport = onOpenFullReportProp ?? catalog.onOpenAiReport
	const { runEvaluation } = useAiEvaluationActions()
	const [expanded, setExpanded] = useState(defaultExpanded)
	const [triggering, setTriggering] = useState(false)

	const latest = useMemo(
		() => findLatestAiEvalForTarget(evaluations, scope, targetId, track),
		[evaluations, scope, targetId, track],
	)
	const freshness = computeAiFreshness(latest, latestRelatedRunAt)
	const isRunning = triggering || freshness === 'running'
	const streamPreview = latest ? (streamDrafts?.[latest.evalId] ?? '') : ''

	const handleRun = async (force: boolean) => {
		if (!targetId) return
		setTriggering(true)
		try {
			const res = await runEvaluation({
				scope,
				targetId,
				...(track ? { track } : {}),
				force,
			})
			onEvaluationSaved(res.evaluation)
			setExpanded(true)
			toast.success(
				res.cached
					? t('ai.card.cachedVerdict')
					: t('ai.card.analysisCompleted', { scope: formatEvalScopeLabel(scope, locale) }),
			)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setTriggering(false)
		}
	}

	const structured = latest?.structured

	return (
		<LayerCard>
			<LayerCard.Header divided={expanded || isRunning || Boolean(latest?.headline)}>
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<button
						type="button"
						className="inline-flex items-center gap-1.5 text-left font-medium text-basalt-foreground hover:text-basalt-primary"
						onClick={() => setExpanded((prev) => !prev)}
					>
						{expanded ? (
							<ChevronDown className="size-3.5 shrink-0 text-basalt-muted-foreground" />
						) : (
							<ChevronRight className="size-3.5 shrink-0 text-basalt-muted-foreground" />
						)}
						<Sparkles className="size-3.5 shrink-0 text-basalt-primary" />
						<LayerCard.Title>{title ?? t(SCOPE_DEFAULT_TITLE_KEYS[scope])}</LayerCard.Title>
					</button>
					{latest?.verdictLevel ? (
						<InfoBadge
							tone={verdictTone(latest.verdictLevel)}
							variant="soft"
							dot
							tooltip={t('ai.card.verdictTooltip')}
						>
							{formatVerdictLabel(latest.verdictLevel, locale)}
						</InfoBadge>
					) : null}
					{latest?.triggerSource ? (
						<InfoBadge
							tone={latest.triggerSource === 'auto' ? 'info' : 'neutral'}
							variant="outline"
							tooltip={
								latest.triggerSource === 'auto'
									? t('ai.card.triggerAutoTooltip')
									: t('ai.card.triggerManualTooltip')
							}
						>
							{latest.triggerSource === 'auto'
								? t('ai.card.triggerAuto')
								: t('ai.card.triggerManual')}
						</InfoBadge>
					) : null}
					{freshness === 'fresh' ? (
						<InfoBadge tone="success" variant="soft" tooltip={t('ai.card.freshTooltip')}>
							{t('ai.card.fresh')}
						</InfoBadge>
					) : freshness === 'outdated' ? (
						<InfoBadge tone="warning" variant="soft" dot tooltip={t('ai.card.outdatedTooltip')}>
							{t('ai.card.outdated')}
						</InfoBadge>
					) : freshness === 'running' ? (
						<InfoBadge tone="info" variant="soft" dot>
							{t('ai.action.analyzing')}
						</InfoBadge>
					) : freshness === 'failed' ? (
						<InfoBadge tone="danger" variant="soft" dot>
							{t('ai.card.failed')}
						</InfoBadge>
					) : null}
				</div>
				<div className="flex shrink-0 items-center gap-1.5">
					{latest && onOpenFullReport ? (
						<Button
							type="button"
							size="sm"
							variant="ghost"
							onClick={() => onOpenFullReport(latest.evalId)}
						>
							<ExternalLink className="mr-1 size-3.5" />
							{t('ai.card.fullReport')}
						</Button>
					) : null}
					<Button
						type="button"
						size="sm"
						variant={latest ? 'outline' : 'secondary'}
						disabled={isRunning || !targetId}
						onClick={() => {
							void handleRun(Boolean(latest))
						}}
					>
						{isRunning ? (
							<RefreshCw className="mr-1.5 size-3.5 animate-spin" />
						) : (
							<Sparkles className="mr-1.5 size-3.5" />
						)}
						{isRunning
							? t('ai.action.analyzing')
							: latest
								? t('ai.card.refresh')
								: t('ai.card.analyze')}
					</Button>
				</div>
			</LayerCard.Header>

			{isRunning ? (
				<LayerCard.Body className="space-y-2.5">
					<p className="text-basalt-sm text-basalt-muted-foreground">
						{t('ai.card.analyzingTarget', { targetId })}
					</p>
					{streamPreview ? (
						<pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded-basalt-md border border-basalt-border/60 bg-basalt-background/60 p-2.5 font-mono text-basalt-xs text-basalt-muted-foreground">
							{streamPreview.slice(-600)}
						</pre>
					) : (
						<output
							aria-busy="true"
							aria-label={t('ai.card.analyzingAriaLabel')}
							className="block space-y-2"
						>
							<Skeleton variant="line" width="84%" height={14} />
							<Skeleton variant="line" width="62%" height={14} />
						</output>
					)}
				</LayerCard.Body>
			) : latest?.status === 'failed' ? (
				<LayerCard.Body>
					<p className="text-basalt-sm text-rose-600 dark:text-rose-400">
						{latest.errorMessage || t('ai.card.failedFallback')}
					</p>
				</LayerCard.Body>
			) : latest ? (
				<LayerCard.Body className={compact ? 'space-y-3 py-3' : 'space-y-4'}>
					{latest.headline ? (
						<p className="text-basalt-sm font-medium leading-relaxed text-basalt-foreground">
							{latest.headline}
						</p>
					) : null}

					{expanded && structured ? (
						<div className="space-y-3 border-t border-basalt-border/60 pt-3">
							{structured.strengths.length > 0 ? (
								<div className="space-y-1">
									<div className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('ai.card.keyStrengths')}
									</div>
									<ul className="list-disc space-y-1 pl-4 text-basalt-sm text-basalt-foreground">
										{structured.strengths.map((s) => (
											<li key={s}>{s}</li>
										))}
									</ul>
								</div>
							) : null}

							{structured.rootCauses.length > 0 ? (
								<div className="space-y-1.5">
									<div className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('ai.rootCausesTitle')}
									</div>
									<div className="space-y-1.5">
										{structured.rootCauses.map((rc, idx) => (
											<div
												key={`${rc.category}-${idx}`}
												className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/40 px-2.5 py-2"
											>
												<div className="flex flex-wrap items-center gap-1.5">
													<InfoBadge tone={severityTone(rc.severity)} variant="soft">
														{formatSeverityLabel(rc.severity, locale)}
													</InfoBadge>
													<InfoBadge tone="neutral" variant="outline">
														{formatRootCauseCategoryLabel(rc.category, locale)}
													</InfoBadge>
												</div>
												<p className="mt-1 text-basalt-sm text-basalt-foreground">{rc.summary}</p>
											</div>
										))}
									</div>
								</div>
							) : null}

							{structured.caseVerdicts && structured.caseVerdicts.length > 0 ? (
								<div className="space-y-1.5">
									<div className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('ai.card.caseVerdicts')}
									</div>
									<div className="space-y-1.5">
										{structured.caseVerdicts.map((cv, idx) => (
											<div
												key={`${cv.sampleId}-${cv.runId ?? idx}`}
												className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/40 px-2.5 py-2"
											>
												<div className="min-w-0 flex-1 space-y-0.5">
													<div className="flex flex-wrap items-center gap-1.5">
														<InfoBadge tone={severityTone(cv.severity)} variant="soft">
															{formatSeverityLabel(cv.severity, locale)}
														</InfoBadge>
														{cv.providerId ? (
															<span className="font-mono text-basalt-xs text-basalt-muted-foreground">
																{cv.providerId}
															</span>
														) : null}
													</div>
													<p className="text-basalt-sm text-basalt-foreground">{cv.rationale}</p>
												</div>
												{cv.suggestedAuditTag && cv.runId && onApplyAuditTag ? (
													<Button
														type="button"
														size="sm"
														variant="outline"
														onClick={() =>
															onApplyAuditTag(
																cv.runId as string,
																cv.sampleId,
																cv.suggestedAuditTag as AuditTag,
																cv.rationale,
															)
														}
													>
														{t('ai.card.applyAuditTag', {
															tag: formatAuditTagLabel(cv.suggestedAuditTag, locale),
														})}
													</Button>
												) : null}
											</div>
										))}
									</div>
								</div>
							) : null}

							{structured.recommendations.length > 0 ? (
								<div className="space-y-1">
									<div className="text-basalt-xs font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('ai.card.recommendations')}
									</div>
									<ul className="list-disc space-y-1 pl-4 text-basalt-sm text-basalt-foreground">
										{structured.recommendations.map((rec) => (
											<li key={rec}>{rec}</li>
										))}
									</ul>
								</div>
							) : null}
						</div>
					) : null}
				</LayerCard.Body>
			) : expanded ? (
				<LayerCard.Body>
					<p className="text-basalt-sm text-basalt-muted-foreground">
						{emptyHint ?? t('ai.card.emptyHint')}
					</p>
				</LayerCard.Body>
			) : null}
		</LayerCard>
	)
}
