import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { toast } from '@nocoo/basalt/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { Sparkles } from '@nocoo/basalt/icons'
import type {
	AiEvaluationRecord,
	AiEvaluationScope,
	DatasetCatalogEntry,
	EvalGroupRecord,
	ProviderDescriptor,
	RunSummaryItem,
} from '@speedo/shared'
import { useEffect, useState } from 'react'

import {
	CountPill,
	InfoBadge,
	InfoTooltip,
	MetricPill,
	RunBadge,
	RunSelectOption,
	SimpleMarkdownView,
} from '../components/MetricBadges.tsx'
import { ScrollableControl } from '../components/ScrollableControl.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import {
	type WorkspacePageBackAction,
	WorkspacePageHeader,
} from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import { useAiEvaluationActions } from '../services/use-speedo-hooks.ts'
import {
	formatEvalScopeLabel,
	formatRootCauseCategoryLabel,
	formatSeverityLabel,
	formatVerdictLabel,
} from '../viewmodels/badge-format.state.ts'
import {
	describeRootCauseCategoryTooltip,
	describeSeverityTooltip,
	describeUnexpectedBehaviorTooltip,
	describeVerdictTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import type { NavigationState } from '../viewmodels/navigation.state.ts'
import { formatRunTimestamp } from '../viewmodels/run-identity.state.ts'

export function AiReportsView({
	runs,
	groups,
	datasets = [],
	providers = [],
	evaluations,
	aiDeltaText,
	initialScope,
	initialTargetId,
	initialEvalId,
	back,
	onSyncUrl,
	onEvaluationSaved,
	onReplaySample,
}: {
	runs: readonly RunSummaryItem[]
	groups: readonly EvalGroupRecord[]
	datasets?: readonly DatasetCatalogEntry[]
	providers?: readonly ProviderDescriptor[]
	evaluations: readonly AiEvaluationRecord[]
	aiDeltaText: string
	initialScope?: AiEvaluationScope
	initialTargetId?: string
	initialEvalId?: string
	back?: WorkspacePageBackAction
	onSyncUrl: (next: NavigationState) => void
	onEvaluationSaved: (evaluation: AiEvaluationRecord) => void
	onReplaySample: (runId: string, sampleId: string) => void
}) {
	const { locale, t } = useI18n()
	const [scope, setScope] = useState<AiEvaluationScope>(
		initialScope ?? (groups.length > 0 ? 'group' : 'run'),
	)
	const [targetId, setTargetId] = useState<string>(
		initialTargetId ??
			(scope === 'group' ? (groups[0]?.groupId ?? '') : (runs[0]?.run.runId ?? '')),
	)
	const [selectedEvalId, setSelectedEvalId] = useState<string>(
		initialEvalId ?? evaluations[0]?.evalId ?? '',
	)
	const [evaluating, setEvaluating] = useState(false)

	useEffect(() => {
		if (initialScope) setScope(initialScope)
		if (initialTargetId) setTargetId(initialTargetId)
		if (initialEvalId) setSelectedEvalId(initialEvalId)
	}, [initialScope, initialTargetId, initialEvalId])

	const syncAiUrl = (nextScope: AiEvaluationScope, nextTargetId: string, nextEvalId?: string) => {
		onSyncUrl({
			view: 'ai-reports',
			...(nextTargetId
				? nextScope === 'group'
					? { groupId: nextTargetId }
					: nextScope === 'run'
						? { runId: nextTargetId }
						: {}
				: {}),
			...(nextEvalId ? { evalId: nextEvalId } : {}),
		})
	}

	const evaluatedProviders = providers.filter((p) =>
		runs.some((r) => r.run.providerId === p.providerId),
	)

	useEffect(() => {
		if (scope === 'group' && groups.length > 0 && !groups.some((g) => g.groupId === targetId)) {
			setTargetId(groups[0]?.groupId ?? '')
		}
		if (scope === 'run' && runs.length > 0 && !runs.some((r) => r.run.runId === targetId)) {
			setTargetId(runs[0]?.run.runId ?? '')
		}
		if (
			scope === 'model' &&
			evaluatedProviders.length > 0 &&
			!evaluatedProviders.some((p) => p.providerId === targetId)
		) {
			setTargetId(evaluatedProviders[0]?.providerId ?? '')
		}
		if (
			scope === 'suite' &&
			datasets.length > 0 &&
			!datasets.some((d) => d.datasetId === targetId)
		) {
			setTargetId(datasets[0]?.datasetId ?? '')
		}
	}, [scope, groups, runs, evaluatedProviders, datasets, targetId])

	useEffect(() => {
		if (!selectedEvalId && evaluations[0]) {
			setSelectedEvalId(evaluations[0].evalId)
		}
	}, [evaluations, selectedEvalId])

	const { runEvaluation } = useAiEvaluationActions()

	const handleEvaluate = async () => {
		if (!targetId) {
			toast.danger(t('ai.toast.selectTarget'))
			return
		}
		setEvaluating(true)
		try {
			const res = await runEvaluation({ scope, targetId })
			onEvaluationSaved(res.evaluation)
			setSelectedEvalId(res.evaluation.evalId)
			toast.success(t('ai.toast.evaluationSaved'))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setEvaluating(false)
		}
	}

	const activeEval = evaluations.find((e) => e.evalId === selectedEvalId) ?? evaluations[0] ?? null

	const fallbackRunIdForCitations =
		activeEval?.scope === 'run'
			? activeEval.targetId
			: (activeEval?.structured?.recommendedRunId ?? runs[0]?.run.runId ?? '')

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				back={back}
				title={t('ai.title')}
				description={t('ai.description')}
				actions={
					<Button type="button" disabled={evaluating || !targetId} onClick={handleEvaluate}>
						<Sparkles className="mr-1 size-3.5" />
						{evaluating ? t('ai.action.analyzing') : t('ai.action.runJudge')}
					</Button>
				}
				filters={
					<div className="flex w-full min-w-0 flex-wrap items-center gap-3">
						<ScrollableControl>
							<ToggleGroup
								type="single"
								value={scope}
								onValueChange={(v) => {
									if (v === 'run' || v === 'group' || v === 'model' || v === 'suite') {
										setScope(v)
										const nextTarget =
											v === 'group'
												? (groups[0]?.groupId ?? '')
												: v === 'model'
													? (evaluatedProviders[0]?.providerId ?? '')
													: v === 'suite'
														? (datasets[0]?.datasetId ?? '')
														: (runs[0]?.run.runId ?? '')
										setTargetId(nextTarget)
										syncAiUrl(v, nextTarget, selectedEvalId)
									}
								}}
							>
								<ToggleGroupItem value="run">{t('ai.scope.singleRun')}</ToggleGroupItem>
								<ToggleGroupItem value="group" disabled={groups.length === 0}>
									{t('ai.scope.group', { count: groups.length })}
								</ToggleGroupItem>
								<ToggleGroupItem value="model" disabled={evaluatedProviders.length === 0}>
									{t('ai.scope.model', { count: evaluatedProviders.length })}
								</ToggleGroupItem>
								<ToggleGroupItem value="suite" disabled={datasets.length === 0}>
									{t('ai.scope.suite', { count: datasets.length })}
								</ToggleGroupItem>
							</ToggleGroup>
						</ScrollableControl>

						<Select
							value={targetId}
							onValueChange={(nextTarget) => {
								setTargetId(nextTarget)
								syncAiUrl(scope, nextTarget, selectedEvalId)
							}}
						>
							<SelectTrigger className="w-full min-w-0 flex-1 sm:min-w-80">
								<SelectValue placeholder={t('ai.selectTarget')} />
							</SelectTrigger>
							<SelectContent>
								{scope === 'group'
									? groups.map((g) => (
											<SelectItem key={g.groupId} value={g.groupId}>
												{t('ai.option.groupItem', {
													name: g.name,
													count: g.runIds.length,
													time: formatRunTimestamp(g.createdAt),
												})}
											</SelectItem>
										))
									: scope === 'model'
										? evaluatedProviders.map((p) => (
												<SelectItem key={p.providerId} value={p.providerId}>
													{t('ai.option.modelItem', {
														name: p.displayName,
														id: p.providerId,
													})}
												</SelectItem>
											))
										: scope === 'suite'
											? datasets.map((d) => (
													<SelectItem key={d.datasetId} value={d.datasetId}>
														{t('ai.option.suiteItem', {
															name: d.name,
															count: d.sampleCount,
														})}
													</SelectItem>
												))
											: runs.map((r) => (
													<SelectItem key={r.run.runId} value={r.run.runId}>
														<RunSelectOption run={r.run} />
													</SelectItem>
												))}
							</SelectContent>
						</Select>
					</div>
				}
			/>

			{evaluating && aiDeltaText ? (
				<LayerCard>
					<LayerCard.Header divided>
						<LayerCard.Title>{t('ai.liveAnalysis')}</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body>
						<pre className="max-h-64 overflow-y-auto whitespace-pre-wrap font-mono text-basalt-md leading-relaxed">
							{aiDeltaText}
						</pre>
					</LayerCard.Body>
				</LayerCard>
			) : null}

			<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
				<LayerCard className="min-w-0 xl:col-span-4">
					<LayerCard.Header divided>
						<LayerCard.Title className="flex items-center gap-2">
							<span>{t('ai.reportsList')}</span>
							<CountPill count={evaluations.length} />
						</LayerCard.Title>
					</LayerCard.Header>
					{evaluations.length === 0 ? (
						<LayerCard.Empty title={t('ai.noReports')} />
					) : (
						<LayerCard.Body className="space-y-3">
							{evaluations.map((ev) => (
								<Button
									key={ev.evalId}
									type="button"
									variant={activeEval?.evalId === ev.evalId ? 'secondary' : 'outline'}
									size="sm"
									onClick={() => {
										setSelectedEvalId(ev.evalId)
										syncAiUrl(scope, targetId, ev.evalId)
									}}
									className="h-auto w-full shrink flex-col items-start gap-2 whitespace-normal px-3 py-3 text-left"
								>
									<div className="flex w-full flex-wrap items-center justify-between gap-2">
										<InfoBadge
											tone={
												ev.verdictLevel === 'pass'
													? 'success'
													: ev.verdictLevel === 'fail'
														? 'danger'
														: 'info'
											}
											variant="soft"
											dot
											tooltip={describeVerdictTooltip(ev.verdictLevel ?? ev.status, locale)}
										>
											{formatEvalScopeLabel(ev.scope, locale)} ·{' '}
											{formatVerdictLabel(ev.verdictLevel ?? ev.status, locale)}
										</InfoBadge>
										<span className="tabular-nums text-basalt-xs text-basalt-muted-foreground">
											{formatRunTimestamp(ev.createdAt)}
										</span>
									</div>
									<div className="flex w-full items-center justify-between gap-2">
										<div className="flex min-w-0 flex-1 items-center gap-2">
											{ev.scope === 'run' ? (
												<RunBadge runId={ev.targetId} interactive={false} disableHoverCard />
											) : null}
											<span className="min-w-0 flex-1 truncate text-basalt-md font-medium">
												{ev.title}
											</span>
										</div>
										{ev.elapsedMs !== null ? (
											<MetricPill
												value={`${(ev.elapsedMs / 1000).toFixed(1)}s`}
												tooltip={t('ai.elapsedTooltip')}
											/>
										) : null}
									</div>
								</Button>
							))}
						</LayerCard.Body>
					)}
				</LayerCard>

				<LayerCard className="min-w-0 xl:col-span-8">
					<LayerCard.Header divided>
						<div className="min-w-0 space-y-1">
							<LayerCard.Title>
								{activeEval ? activeEval.title : t('ai.reportDefaultTitle')}
							</LayerCard.Title>
							{activeEval ? (
								<LayerCard.Description>
									{activeEval.judgeModel} · {formatRunTimestamp(activeEval.createdAt)}
								</LayerCard.Description>
							) : null}
						</div>
					</LayerCard.Header>
					{activeEval?.structured ? (
						<LayerCard.Body className="space-y-5">
							<div className="space-y-3 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4">
								<div className="flex flex-wrap items-center gap-2">
									<InfoBadge
										tone={
											activeEval.structured.verdictLevel === 'pass'
												? 'success'
												: activeEval.structured.verdictLevel === 'fail'
													? 'danger'
													: 'info'
										}
										variant="solid"
										tooltip={describeVerdictTooltip(activeEval.structured.verdictLevel, locale)}
									>
										{formatVerdictLabel(activeEval.structured.verdictLevel, locale)}
									</InfoBadge>
									{activeEval.structured.recommendedRunId ? (
										<div className="flex items-center gap-2 text-basalt-sm text-basalt-muted-foreground">
											<span>{t('ai.winnerLabel')}</span>
											<RunBadge runId={activeEval.structured.recommendedRunId} />
										</div>
									) : null}
								</div>
								<p className="text-basalt-base font-semibold leading-basalt-relaxed">
									{activeEval.structured.headline}
								</p>
							</div>

							{activeEval.structured.rubricScores ? (
								<div className="space-y-3 border-t border-basalt-border/60 pt-3">
									<div className="text-basalt-sm font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('ai.rubricTitle')}
									</div>
									<div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
										{(
											[
												[t('ai.rubric.overall'), activeEval.structured.rubricScores.overall],
												[t('ai.rubric.accuracy'), activeEval.structured.rubricScores.accuracy],
												[
													t('ai.rubric.terminology'),
													activeEval.structured.rubricScores.terminology,
												],
												[t('ai.rubric.formatting'), activeEval.structured.rubricScores.formatting],
												[t('ai.rubric.entity'), activeEval.structured.rubricScores.entity],
												[t('ai.rubric.number'), activeEval.structured.rubricScores.number],
												[t('ai.rubric.stability'), activeEval.structured.rubricScores.stability],
											] as Array<[string, number | null | undefined]>
										)
											.filter(([, v]) => typeof v === 'number')
											.map(([label, val]) => (
												<div
													key={label}
													className="rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3"
												>
													<div className="text-basalt-xs text-basalt-muted-foreground">{label}</div>
													<div className="text-basalt-md font-semibold tabular-nums">
														{(val as number).toFixed(2)}
													</div>
												</div>
											))}
									</div>
								</div>
							) : null}

							{activeEval.structured.unexpectedBehaviors &&
							activeEval.structured.unexpectedBehaviors.length > 0 ? (
								<div className="space-y-3 border-t border-basalt-border/60 pt-3">
									<div className="text-basalt-sm font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('ai.unexpectedBehaviorsTitle')}
									</div>
									<div className="space-y-2">
										{activeEval.structured.unexpectedBehaviors.map((ub, idx) => (
											<div
												key={`${ub.behavior}-${idx}`}
												className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3"
											>
												<div className="flex flex-wrap items-center justify-between gap-2">
													<InfoTooltip
														tooltip={describeUnexpectedBehaviorTooltip(ub.behavior, locale)}
													>
														<TagBadge name={ub.behavior} size="sm" />
													</InfoTooltip>
													<InfoBadge
														tone={ub.ratePct > 0 ? 'warning' : 'success'}
														variant="soft"
														className="tabular-nums"
														tooltip={t('ai.unexpectedBehaviorRateTooltip')}
													>
														{ub.ratePct.toFixed(2)}%
													</InfoBadge>
												</div>
												<p className="text-basalt-md leading-basalt-relaxed">{ub.assessment}</p>
												{ub.sampleIds.length > 0 && fallbackRunIdForCitations ? (
													<div className="flex flex-wrap gap-2">
														{ub.sampleIds.map((sid) => (
															<Button
																key={sid}
																type="button"
																size="sm"
																variant="outline"
																onClick={() => onReplaySample(fallbackRunIdForCitations, sid)}
																className="h-auto gap-2 px-2 py-1"
															>
																<span>{t('leaderboard.table.replayBtn')}</span>
																<Code className="text-basalt-xs">{sid}</Code>
															</Button>
														))}
													</div>
												) : null}
											</div>
										))}
									</div>
								</div>
							) : null}

							{activeEval.structured.strengths.length > 0 ? (
								<div className="space-y-2 border-t border-basalt-border/60 pt-3">
									<div className="text-basalt-sm font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('ai.strengthsTitle')}
									</div>
									<ul className="list-disc space-y-2 pl-5 text-basalt-base leading-basalt-relaxed">
										{activeEval.structured.strengths.map((s, idx) => (
											<li key={`${idx}-${s.slice(0, 12)}`}>{s}</li>
										))}
									</ul>
								</div>
							) : null}

							{activeEval.structured.rootCauses.length > 0 ? (
								<div className="space-y-3 border-t border-basalt-border/60 pt-3">
									<div className="text-basalt-sm font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('ai.rootCausesTitle')}
									</div>
									{activeEval.structured.rootCauses.map((rc, idx) => (
										<div
											key={`${rc.category}-${idx}`}
											className="space-y-3 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4"
										>
											<div className="flex flex-wrap items-center gap-2">
												<InfoBadge
													tone={
														rc.severity === 'high'
															? 'danger'
															: rc.severity === 'medium'
																? 'warning'
																: 'neutral'
													}
													variant="soft"
													dot
													tooltip={describeSeverityTooltip(rc.severity, locale)}
												>
													{formatSeverityLabel(rc.severity, locale)}
												</InfoBadge>
												<InfoTooltip
													tooltip={describeRootCauseCategoryTooltip(rc.category, locale)}
												>
													<TagBadge
														name={formatRootCauseCategoryLabel(rc.category, locale)}
														size="sm"
													/>
												</InfoTooltip>
											</div>
											<p className="text-basalt-base leading-basalt-relaxed">{rc.summary}</p>
											{rc.sampleIds.length > 0 && fallbackRunIdForCitations ? (
												<div className="flex flex-wrap gap-2">
													{rc.sampleIds.map((sid) => (
														<Button
															key={sid}
															type="button"
															size="sm"
															variant="outline"
															onClick={() => onReplaySample(fallbackRunIdForCitations, sid)}
															className="h-auto gap-2 px-2 py-1"
														>
															<span>{t('leaderboard.table.replayBtn')}</span>
															<Code className="text-basalt-xs">{sid}</Code>
														</Button>
													))}
												</div>
											) : null}
										</div>
									))}
								</div>
							) : null}

							{activeEval.structured.scenarioRouting &&
							activeEval.structured.scenarioRouting.length > 0 ? (
								<div className="space-y-3 border-t border-basalt-border/60 pt-3">
									<div className="text-basalt-sm font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('ai.routingTitle')}
									</div>
									<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
										{activeEval.structured.scenarioRouting.map((route, idx) => (
											<div
												key={`${route.scenario}-${idx}`}
												className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4"
											>
												<div className="text-basalt-md font-semibold">{route.scenario}</div>
												<InfoBadge tone="info" variant="soft" tooltip={t('ai.routingTooltip')}>
													{route.recommendedProvider}
												</InfoBadge>
												<p className="text-basalt-md leading-basalt-relaxed text-basalt-muted-foreground">
													{route.rationale}
												</p>
											</div>
										))}
									</div>
								</div>
							) : null}

							{activeEval.markdownReport ? (
								<div className="space-y-3 border-t border-basalt-border/60 pt-3">
									<div className="text-basalt-sm font-semibold uppercase tracking-wide text-basalt-muted-foreground">
										{t('ai.markdownReportTitle')}
									</div>
									<div className="max-h-120 overflow-y-auto rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4">
										<SimpleMarkdownView markdown={activeEval.markdownReport} />
									</div>
								</div>
							) : null}
						</LayerCard.Body>
					) : activeEval?.errorMessage ? (
						<LayerCard.Body>
							<InfoBadge tone="danger" variant="soft" dot tooltip={t('ai.failedTooltip')}>
								{t('ai.failedPrefix', { message: activeEval.errorMessage })}
							</InfoBadge>
						</LayerCard.Body>
					) : (
						<LayerCard.Empty title={t('ai.selectReportEmpty')} />
					)}
				</LayerCard>
			</div>
		</div>
	)
}
