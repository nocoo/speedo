import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { PageHeader } from '@nocoo/basalt/components/page-header'
import { SectionRule } from '@nocoo/basalt/components/section-rule'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@nocoo/basalt/components/select'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { toast } from '@nocoo/basalt/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { Sparkles } from '@nocoo/basalt/icons'
import type { AiEvaluationRecord, EvalGroupRecord, RunSummaryItem } from '@speedo/shared'
import { useEffect, useState } from 'react'
import { triggerAiEvaluation } from '../services/api-client.ts'

export function AiReportsView({
	runs,
	groups,
	evaluations,
	aiDeltaText,
	initialScope,
	initialTargetId,
	onEvaluationSaved,
	onReplaySample,
}: {
	runs: readonly RunSummaryItem[]
	groups: readonly EvalGroupRecord[]
	evaluations: readonly AiEvaluationRecord[]
	aiDeltaText: string
	initialScope?: 'run' | 'group'
	initialTargetId?: string
	onEvaluationSaved: (evaluation: AiEvaluationRecord) => void
	onReplaySample: (runId: string, sampleId: string) => void
}) {
	const [scope, setScope] = useState<'run' | 'group'>(
		initialScope ?? (groups.length > 0 ? 'group' : 'run'),
	)
	const [targetId, setTargetId] = useState<string>(
		initialTargetId ??
			(scope === 'group' ? (groups[0]?.groupId ?? '') : (runs[0]?.run.runId ?? '')),
	)
	const [selectedEvalId, setSelectedEvalId] = useState<string>(evaluations[0]?.evalId ?? '')
	const [evaluating, setEvaluating] = useState(false)

	useEffect(() => {
		if (initialScope) setScope(initialScope)
		if (initialTargetId) setTargetId(initialTargetId)
	}, [initialScope, initialTargetId])

	useEffect(() => {
		if (scope === 'group' && groups.length > 0 && !groups.some((g) => g.groupId === targetId)) {
			setTargetId(groups[0]?.groupId ?? '')
		}
		if (scope === 'run' && runs.length > 0 && !runs.some((r) => r.run.runId === targetId)) {
			setTargetId(runs[0]?.run.runId ?? '')
		}
	}, [scope, groups, runs, targetId])

	useEffect(() => {
		if (!selectedEvalId && evaluations[0]) {
			setSelectedEvalId(evaluations[0].evalId)
		}
	}, [evaluations, selectedEvalId])

	const handleEvaluate = async () => {
		if (!targetId) {
			toast.danger('Select a Run or Group first')
			return
		}
		setEvaluating(true)
		try {
			const res = await triggerAiEvaluation({ scope, targetId })
			onEvaluationSaved(res.evaluation)
			setSelectedEvalId(res.evaluation.evalId)
			toast.success('Magpie group/workflow evaluation saved')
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
		<div className="space-y-6">
			<PageHeader
				title="Magpie AI Reports (group/workflow)"
				description="Invoke local Magpie group/workflow on any single Eval Run or multi-run Eval Group, with all evidence snapshots and structured conclusions archived for replay."
			/>

			<LayerCard padding="md">
				<LayerCard.Body className="flex flex-wrap items-center gap-3">
					<ToggleGroup
						type="single"
						value={scope}
						onValueChange={(v) => {
							if (v === 'run' || v === 'group') setScope(v)
						}}
					>
						<ToggleGroupItem value="run">Single Run</ToggleGroupItem>
						<ToggleGroupItem value="group" disabled={groups.length === 0}>
							Eval Group ({groups.length})
						</ToggleGroupItem>
					</ToggleGroup>

					<Select value={targetId} onValueChange={setTargetId}>
						<SelectTrigger className="min-w-[280px] flex-1">
							<SelectValue placeholder="Select Run or Group" />
						</SelectTrigger>
						<SelectContent>
							{scope === 'group'
								? groups.map((g) => (
										<SelectItem key={g.groupId} value={g.groupId}>
											Group: {g.name} ({g.runIds.length} runs)
										</SelectItem>
									))
								: runs.map((r) => (
										<SelectItem key={r.run.runId} value={r.run.runId}>
											Run: {r.run.providerId} ({r.run.mode}) · {r.run.runId}
										</SelectItem>
									))}
						</SelectContent>
					</Select>

					<Button type="button" disabled={evaluating || !targetId} onClick={handleEvaluate}>
						<Sparkles className="mr-1.5 size-4" />
						{evaluating ? 'Magpie Analyzing...' : 'Evaluate with group/workflow'}
					</Button>
				</LayerCard.Body>
			</LayerCard>

			{evaluating && aiDeltaText ? (
				<LayerCard padding="md">
					<LayerCard.Header divided>
						<LayerCard.Title>Streaming Live Diagnostic Output (group/workflow)</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body className="pt-3">
						<pre className="max-h-[240px] overflow-y-auto whitespace-pre-wrap text-xs font-mono">
							{aiDeltaText}
						</pre>
					</LayerCard.Body>
				</LayerCard>
			) : null}

			<div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
				<LayerCard className="xl:col-span-4" padding="md">
					<LayerCard.Header divided>
						<LayerCard.Title>Saved AI Reports ({evaluations.length})</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-2 pt-3">
						{evaluations.length === 0 ? (
							<LayerCard.Empty
								title="No Magpie evaluations yet"
								description="Run an evaluation above to generate your first persisted report."
							/>
						) : (
							evaluations.map((ev) => (
								<Button
									key={ev.evalId}
									type="button"
									variant={activeEval?.evalId === ev.evalId ? 'secondary' : 'outline'}
									size="sm"
									onClick={() => setSelectedEvalId(ev.evalId)}
									className="h-auto w-full flex-col items-start gap-1 py-2 text-left"
								>
									<div className="flex w-full items-center justify-between gap-2">
										<Badge
											tone={
												ev.verdictLevel === 'pass'
													? 'success'
													: ev.verdictLevel === 'fail'
														? 'danger'
														: 'info'
											}
											variant="soft"
										>
											{ev.scope.toUpperCase()} · {ev.verdictLevel ?? ev.status}
										</Badge>
										<span className="tabular-nums text-[11px] text-basalt-muted-foreground">
											{ev.elapsedMs !== null ? `${(ev.elapsedMs / 1000).toFixed(1)}s` : ''}
										</span>
									</div>
									<div className="w-full truncate text-xs font-medium">{ev.title}</div>
								</Button>
							))
						)}
					</LayerCard.Body>
				</LayerCard>

				<LayerCard className="xl:col-span-8" padding="md">
					<LayerCard.Header divided>
						<div className="min-w-0 space-y-1">
							<LayerCard.Title>{activeEval ? activeEval.title : 'Report Details'}</LayerCard.Title>
							<LayerCard.Description>
								{activeEval
									? `Model: ${activeEval.judgeModel} · Created ${new Date(activeEval.createdAt).toLocaleString()}`
									: 'Select a saved report on the left'}
							</LayerCard.Description>
						</div>
					</LayerCard.Header>
					{activeEval?.structured ? (
						<LayerCard.Body className="space-y-5 pt-4">
							<LayerCard.Well outlined className="space-y-2 p-3">
								<div className="flex items-center gap-2">
									<Badge
										tone={
											activeEval.structured.verdictLevel === 'pass'
												? 'success'
												: activeEval.structured.verdictLevel === 'fail'
													? 'danger'
													: 'info'
										}
										variant="solid"
									>
										{activeEval.structured.verdictLevel.toUpperCase()}
									</Badge>
									{activeEval.structured.recommendedRunId ? (
										<TagBadge
											name={`Winner: ${activeEval.structured.recommendedRunId}`}
											size="sm"
										/>
									) : null}
								</div>
								<p className="text-sm font-semibold">{activeEval.structured.headline}</p>
							</LayerCard.Well>

							{activeEval.structured.strengths.length > 0 ? (
								<div className="space-y-1.5">
									<SectionRule variant="label" title="Verified Strengths" />
									<ul className="list-disc space-y-1 pl-5 text-xs">
										{activeEval.structured.strengths.map((s, idx) => (
											<li key={`${idx}-${s.slice(0, 12)}`}>{s}</li>
										))}
									</ul>
								</div>
							) : null}

							{activeEval.structured.rootCauses.length > 0 ? (
								<div className="space-y-2">
									<SectionRule variant="label" title="Root Causes & Sample Citations" />
									{activeEval.structured.rootCauses.map((rc, idx) => (
										<LayerCard.Well
											key={`${rc.category}-${idx}`}
											outlined
											className="space-y-2 p-3"
										>
											<div className="flex items-center gap-2">
												<Badge
													tone={
														rc.severity === 'high'
															? 'danger'
															: rc.severity === 'medium'
																? 'warning'
																: 'neutral'
													}
													variant="soft"
												>
													{rc.severity.toUpperCase()} · {rc.category}
												</Badge>
											</div>
											<p className="text-xs leading-relaxed">{rc.summary}</p>
											{rc.sampleIds.length > 0 && fallbackRunIdForCitations ? (
												<div className="flex flex-wrap gap-1.5">
													{rc.sampleIds.map((sid) => (
														<Button
															key={sid}
															type="button"
															size="sm"
															variant="outline"
															onClick={() => onReplaySample(fallbackRunIdForCitations, sid)}
															className="h-auto px-2 py-0.5 font-mono text-xs"
														>
															Replay {sid}
														</Button>
													))}
												</div>
											) : null}
										</LayerCard.Well>
									))}
								</div>
							) : null}

							{activeEval.structured.scenarioRouting &&
							activeEval.structured.scenarioRouting.length > 0 ? (
								<div className="space-y-2">
									<SectionRule variant="label" title="Scenario Routing Recommendations" />
									<div className="grid grid-cols-1 gap-2 md:grid-cols-2">
										{activeEval.structured.scenarioRouting.map((route, idx) => (
											<LayerCard.Well
												key={`${route.scenario}-${idx}`}
												outlined
												className="space-y-1 p-3 text-xs"
											>
												<div className="font-semibold">{route.scenario}</div>
												<Badge tone="info" variant="soft">
													{route.recommendedProvider}
												</Badge>
												<p className="text-basalt-muted-foreground">{route.rationale}</p>
											</LayerCard.Well>
										))}
									</div>
								</div>
							) : null}

							{activeEval.markdownReport ? (
								<div className="space-y-2">
									<SectionRule variant="label" title="Full Diagnostic Narrative" />
									<LayerCard.Well
										outlined
										className="max-h-[420px] overflow-y-auto whitespace-pre-wrap p-3 text-xs leading-relaxed"
									>
										{activeEval.markdownReport}
									</LayerCard.Well>
								</div>
							) : null}
						</LayerCard.Body>
					) : activeEval?.errorMessage ? (
						<LayerCard.Body className="pt-4">
							<Badge tone="danger" variant="soft">
								Failed: {activeEval.errorMessage}
							</Badge>
						</LayerCard.Body>
					) : (
						<LayerCard.Empty title="No report selected" />
					)}
				</LayerCard>
			</div>
		</div>
	)
}
