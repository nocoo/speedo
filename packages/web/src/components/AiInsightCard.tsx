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

const SCOPE_DEFAULT_TITLES: Record<AiEvaluationScope, string> = {
	run: 'AI Run Diagnosis',
	group: 'AI Group Comparison Verdict',
	model: 'AI Model Overall Portrait',
	suite: 'AI Suite Health & Dirty-GT Audit',
	case: 'AI Cross-Model Case Forensics',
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
					? 'Loaded cached AI verdict (evidence unchanged)'
					: `${formatEvalScopeLabel(scope)} AI analysis completed`,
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
						<LayerCard.Title>{title ?? SCOPE_DEFAULT_TITLES[scope]}</LayerCard.Title>
					</button>
					{latest?.verdictLevel ? (
						<InfoBadge
							tone={verdictTone(latest.verdictLevel)}
							variant="soft"
							dot
							tooltip="Magpie AI 综合判定等级"
						>
							{formatVerdictLabel(latest.verdictLevel)}
						</InfoBadge>
					) : null}
					{latest?.triggerSource ? (
						<InfoBadge
							tone={latest.triggerSource === 'auto' ? 'info' : 'neutral'}
							variant="outline"
							tooltip={
								latest.triggerSource === 'auto'
									? '评测完成后由后台 AI 队列自动触发生成'
									: '由用户按需手动触发生成'
							}
						>
							{latest.triggerSource === 'auto' ? 'Auto' : 'Manual'}
						</InfoBadge>
					) : null}
					{freshness === 'fresh' ? (
						<InfoBadge tone="success" variant="soft" tooltip="当前证据哈希与最新评测数据一致">
							Fresh
						</InfoBadge>
					) : freshness === 'outdated' ? (
						<InfoBadge
							tone="warning"
							variant="soft"
							dot
							tooltip="已有更新的评测 Run 产生，可点击 Refresh 刷新 AI 结论"
						>
							Outdated
						</InfoBadge>
					) : freshness === 'running' ? (
						<InfoBadge tone="info" variant="soft" dot>
							Analyzing...
						</InfoBadge>
					) : freshness === 'failed' ? (
						<InfoBadge tone="danger" variant="soft" dot>
							Failed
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
							Full Report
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
						{isRunning ? 'Analyzing...' : latest ? 'Refresh' : 'Analyze with AI'}
					</Button>
				</div>
			</LayerCard.Header>

			{isRunning ? (
				<LayerCard.Body className="space-y-2.5">
					<p className="text-basalt-sm text-basalt-muted-foreground">
						Magpie AI is analyzing evidence for <span className="font-mono">{targetId}</span>...
					</p>
					{streamPreview ? (
						<pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded-basalt-md border border-basalt-border/60 bg-basalt-background/60 p-2.5 font-mono text-basalt-xs text-basalt-muted-foreground">
							{streamPreview.slice(-600)}
						</pre>
					) : (
						<output
							aria-busy="true"
							aria-label="AI analysis in progress"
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
						{latest.errorMessage || 'AI analysis failed — check Magpie gateway in Settings.'}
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
										Key Strengths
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
										Root Causes
									</div>
									<div className="space-y-1.5">
										{structured.rootCauses.map((rc, idx) => (
											<div
												key={`${rc.category}-${idx}`}
												className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/40 px-2.5 py-2"
											>
												<div className="flex flex-wrap items-center gap-1.5">
													<InfoBadge tone={severityTone(rc.severity)} variant="soft">
														{formatSeverityLabel(rc.severity)}
													</InfoBadge>
													<InfoBadge tone="neutral" variant="outline">
														{formatRootCauseCategoryLabel(rc.category)}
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
										Case Semantic Verdicts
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
															{formatSeverityLabel(cv.severity)}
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
														Apply {formatAuditTagLabel(cv.suggestedAuditTag)}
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
										Recommendations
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
						{emptyHint ??
							'No AI analysis generated yet. Click "Analyze with AI" to synthesize structured diagnostics.'}
					</p>
				</LayerCard.Body>
			) : null}
		</LayerCard>
	)
}
