import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { Progress } from '@nocoo/basalt/components/progress'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@nocoo/basalt/components/tabs'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { toast } from '@nocoo/basalt/components/toast'
import type {
	AuditTag,
	BadCaseConfusionPair,
	BadCaseEntityMiss,
	BadCaseFormatDivergence,
	BadCaseRedlineBreach,
	RunSummaryItem,
} from '@speedo/shared'
import { useEffect, useState } from 'react'

import {
	CountPill,
	InfoBadge,
	InfoTooltip,
	MerBadge,
	RunSelectOption,
} from '../components/MetricBadges.tsx'
import { BadCasesContentSkeleton } from '../components/PageSkeletons.tsx'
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
import { useBadCases } from '../services/use-speedo-hooks.ts'
import {
	type BadCaseBucketTab,
	computeEditMixSegments,
	formatAuditTagLabel,
	getAuditTagOptions,
} from '../viewmodels/bad-cases.state.ts'
import {
	describeAuditTagTooltip,
	describeCerModeTooltip,
	describeEditOpTooltip,
	describeRedlineReasonTooltip,
	describeScore5Tooltip,
	describeUnexpectedBehaviorTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import type { NavigationState } from '../viewmodels/navigation.state.ts'

export function BadCasesView({
	runs,
	initialRunId,
	back,
	onSyncUrl,
	onReplaySample,
}: {
	runs: readonly RunSummaryItem[]
	initialRunId?: string
	back?: WorkspacePageBackAction
	onSyncUrl: (next: NavigationState) => void
	onReplaySample: (runId: string, sampleId: string) => void
}) {
	const { t, locale } = useI18n()
	const [runId, setRunId] = useState(initialRunId ?? runs[0]?.run.runId ?? '')
	const [bucketTab, setBucketTab] = useState<BadCaseBucketTab>('redlines')
	const [auditSampleId, setAuditSampleId] = useState<string>('')
	const [auditTag, setAuditTag] = useState<AuditTag>('confirmed_model_bug')
	const [auditNote, setAuditNote] = useState('')
	const [saving, setSaving] = useState(false)

	useEffect(() => {
		if (initialRunId) setRunId(initialRunId)
	}, [initialRunId])

	useEffect(() => {
		if (!runId && runs[0]) setRunId(runs[0].run.runId)
	}, [runs, runId])

	const {
		report,
		loading: loadingReport,
		saveAudit,
	} = useBadCases(runId, (err) => toast.danger(err.message))

	useEffect(() => {
		if (!report) return
		const firstCandidate =
			report.redlineBreaches[0]?.sampleId ??
			report.formatDivergences[0]?.sampleId ??
			report.entityMisses[0]?.sampleIds[0] ??
			report.topConfusions[0]?.sampleIds[0] ??
			''
		setAuditSampleId((prev) => prev || firstCandidate)
	}, [report])

	const handleSaveAudit = async () => {
		if (!runId || !auditSampleId) {
			toast.danger(t('badcases.toast.selectCase'))
			return
		}
		setSaving(true)
		try {
			await saveAudit(auditSampleId, auditTag, auditNote.trim() || null)
			toast.success(t('badcases.toast.savedTag', { sampleId: auditSampleId }))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setSaving(false)
		}
	}

	const auditTagOptions = getAuditTagOptions(locale)

	const redlineCols: DataTableColumn<BadCaseRedlineBreach>[] = [
		{
			id: 'sampleId',
			header: t('badcases.col.case'),
			accessor: (r) => <Code className="text-basalt-sm">{r.sampleId}</Code>,
		},
		{
			id: 'reasons',
			header: t('badcases.col.failureReasons'),
			wrap: true,
			accessor: (r) => (
				<div className="flex flex-wrap gap-1.5">
					{r.reasons.map((reason) => (
						<InfoBadge
							key={reason}
							tone="danger"
							variant="soft"
							dot
							tooltip={describeRedlineReasonTooltip(reason, locale)}
						>
							{reason}
						</InfoBadge>
					))}
				</div>
			),
		},
		{
			id: 'audit',
			header: t('badcases.col.audit'),
			accessor: (r) => (
				<InfoBadge
					tone="neutral"
					variant="soft"
					className="whitespace-nowrap"
					tooltip={describeAuditTagTooltip(r.auditTag, locale)}
				>
					{formatAuditTagLabel(r.auditTag, locale)}
				</InfoBadge>
			),
		},
		{
			id: 'actions',
			header: t('badcases.col.actions'),
			sortable: false,
			accessor: (r) => (
				<div className="flex items-center gap-1">
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="px-2"
						onClick={() => setAuditSampleId(r.sampleId)}
					>
						{t('badcases.row.tagBtn')}
					</Button>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="px-2"
						onClick={() => onReplaySample(runId, r.sampleId)}
					>
						{t('leaderboard.table.replayBtn')}
					</Button>
				</div>
			),
		},
	]

	const fmtCols: DataTableColumn<BadCaseFormatDivergence>[] = [
		{
			id: 'sampleId',
			header: t('badcases.col.case'),
			accessor: (r) => <Code className="text-basalt-sm">{r.sampleId}</Code>,
		},
		{
			id: 'fmtErr',
			header: t('leaderboard.metric.fmtMer'),
			textAlign: 'end',
			accessor: (r) => (
				<div className="flex justify-end">
					<MerBadge rate={r.fmtErrorRate} prefix="Fmt" />
				</div>
			),
		},
		{
			id: 'diff',
			header: t('badcases.col.refVsHyp'),
			wrap: true,
			accessor: (r) => (
				<div className="space-y-1 text-basalt-md">
					<div className="text-basalt-muted-foreground">
						{t('badcases.row.refPrefix')} {r.refFormatted}
					</div>
					<div className="font-medium text-basalt-foreground">
						{t('badcases.row.hypPrefix')} {r.hypRaw}
					</div>
				</div>
			),
		},
		{
			id: 'actions',
			header: t('leaderboard.table.replayBtn'),
			sortable: false,
			accessor: (r) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() => onReplaySample(runId, r.sampleId)}
				>
					{t('leaderboard.table.replayBtn')}
				</Button>
			),
		},
	]

	const entityCols: DataTableColumn<BadCaseEntityMiss>[] = [
		{
			id: 'entity',
			header: t('badcases.col.targetEntity'),
			accessor: (e) => <TagBadge name={e.entity} size="sm" />,
		},
		{
			id: 'counts',
			header: t('badcases.col.missedTotal'),
			textAlign: 'end',
			accessor: (e) => (
				<div className="flex justify-end">
					<InfoBadge
						tone="warning"
						variant="soft"
						className="tabular-nums"
						tooltip={t('badcases.row.entityTooltip', {
							entity: e.entity,
							missed: e.missed,
							total: e.total,
						})}
					>
						{e.missed} / {e.total}
					</InfoBadge>
				</div>
			),
		},
		{
			id: 'samples',
			header: t('badcases.col.affectedCases'),
			accessor: (e) => (
				<div className="flex flex-wrap gap-1.5">
					{e.sampleIds.slice(0, 4).map((sid) => (
						<Button
							key={sid}
							type="button"
							size="sm"
							variant="ghost"
							onClick={() => onReplaySample(runId, sid)}
							className="h-auto px-1.5 py-0.5"
						>
							<Code className="text-basalt-sm">{sid}</Code>
						</Button>
					))}
				</div>
			),
		},
	]

	const confusionCols: DataTableColumn<BadCaseConfusionPair>[] = [
		{
			id: 'op',
			header: t('badcases.col.op'),
			accessor: (c) => (
				<InfoBadge
					tone={c.op === 'sub' ? 'danger' : c.op === 'del' ? 'warning' : 'info'}
					variant="soft"
					tooltip={describeEditOpTooltip(c.op, locale)}
				>
					{c.op.toUpperCase()}
				</InfoBadge>
			),
		},
		{
			id: 'pair',
			header: t('badcases.col.refToHyp'),
			accessor: (c) => (
				<div className="flex items-center gap-1.5 text-basalt-md">
					<Code className="text-basalt-sm">{c.refToken || '∅'}</Code>
					<span className="text-basalt-muted-foreground">→</span>
					<Code className="text-basalt-sm">{c.hypToken || '∅'}</Code>
				</div>
			),
		},
		{
			id: 'count',
			header: t('badcases.col.occurrences'),
			textAlign: 'end',
			accessor: (c) => (
				<div className="flex justify-end">
					<CountPill count={c.count} tone="danger" tooltip={t('badcases.row.confusionTooltip')} />
				</div>
			),
		},
		{
			id: 'sample',
			header: t('badcases.col.inspect'),
			sortable: false,
			accessor: (c) =>
				c.sampleIds[0] ? (
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() => {
							const sid = c.sampleIds[0]
							if (sid) onReplaySample(runId, sid)
						}}
					>
						{t('badcases.row.replaySample', { sampleId: c.sampleIds[0] })}
					</Button>
				) : null,
		},
	]

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				back={back}
				title={t('badcases.title')}
				description={t('badcases.description')}
				actions={
					<Select
						value={runId}
						onValueChange={(nextRunId) => {
							setRunId(nextRunId)
							onSyncUrl({ view: 'bad-cases', runId: nextRunId })
						}}
					>
						<SelectTrigger className="w-[380px] max-w-full">
							<SelectValue placeholder={t('badcases.selectRun')} />
						</SelectTrigger>
						<SelectContent>
							{runs.map((r) => (
								<SelectItem key={r.run.runId} value={r.run.runId}>
									<RunSelectOption run={r.run} />
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				}
			/>

			{loadingReport && !report ? (
				<BadCasesContentSkeleton />
			) : report ? (
				<>
					<StatGrid columns={4}>
						<StatCard label={t('badcases.stat.redlines')} value={report.summary.redlineCount} />
						<StatCard
							label={t('badcases.stat.acousticErrors')}
							value={report.summary.trueAcousticErrorCount}
						/>
						<StatCard
							label={t('badcases.stat.formatOnly')}
							value={report.summary.formatOnlyDivergenceCount}
						/>
						<StatCard
							label={t('badcases.stat.entityMisses')}
							value={`${report.summary.entityMissOccurrences}/${report.summary.entityTotalOccurrences}`}
							trendContent={
								<InfoBadge
									tone="neutral"
									variant="soft"
									className="tabular-nums"
									tooltip={t('badcases.stat.taggedTooltip')}
								>
									{t('badcases.stat.taggedCount', { count: report.summary.auditedCount })}
								</InfoBadge>
							}
						/>
					</StatGrid>

					{report.diagnostics ? (
						<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-12">
							<LayerCard className="xl:col-span-5">
								<LayerCard.Header divided>
									<div className="flex items-center gap-2">
										<LayerCard.Title>{t('badcases.scorecard.title')}</LayerCard.Title>
										{report.diagnostics.isCharModeDominant ? (
											<InfoTooltip tooltip={describeCerModeTooltip(locale)}>
												<TagBadge name={t('badcases.scorecard.cerMode')} size="sm" />
											</InfoTooltip>
										) : null}
									</div>
									{report.diagnostics.overallScore5 !== null ? (
										<InfoBadge
											tone="info"
											variant="soft"
											className="tabular-nums"
											tooltip={describeScore5Tooltip(report.diagnostics.overallScore5, locale)}
										>
											{report.diagnostics.overallScore5.toFixed(2)} / 5
										</InfoBadge>
									) : null}
								</LayerCard.Header>
								<LayerCard.Body className="space-y-4">
									<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
										<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-2.5">
											<div className="text-basalt-xs text-basalt-muted-foreground">
												{t('leaderboard.metric.unifiedMer')}
											</div>
											<div className="text-basalt-lg font-semibold tabular-nums">
												{(report.diagnostics.unifiedMer ?? report.diagnostics.normMer) !== null
													? `${((report.diagnostics.unifiedMer ?? report.diagnostics.normMer ?? 0) * 100).toFixed(2)}%`
													: '—'}
											</div>
										</div>
										<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-2.5">
											<div className="text-basalt-xs text-basalt-muted-foreground">
												{t('leaderboard.tooltip.ruleSemMer')}
											</div>
											<div className="text-basalt-md font-semibold tabular-nums">
												{report.diagnostics.normMer !== null
													? `${(report.diagnostics.normMer * 100).toFixed(1)}%`
													: '—'}{' '}
												/{' '}
												{report.diagnostics.semMer !== null &&
												report.diagnostics.semMer !== undefined
													? `${(report.diagnostics.semMer * 100).toFixed(1)}%`
													: t('leaderboard.tooltip.pending')}
											</div>
										</div>
										<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-2.5">
											<div className="text-basalt-xs text-basalt-muted-foreground">
												{t('badcases.scorecard.criticalCer')}
											</div>
											<div className="text-basalt-lg font-semibold tabular-nums">
												{report.diagnostics.criticalErrorRate !== null &&
												report.diagnostics.criticalErrorRate !== undefined
													? `${(report.diagnostics.criticalErrorRate * 100).toFixed(1)}%`
													: '—'}
											</div>
										</div>
										<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-2.5">
											<div className="text-basalt-xs text-basalt-muted-foreground">
												{t('badcases.scorecard.ser')}
											</div>
											<div className="text-basalt-lg font-semibold tabular-nums">
												{report.diagnostics.ser !== null
													? `${(report.diagnostics.ser * 100).toFixed(1)}%`
													: '—'}
											</div>
										</div>
									</div>

									{(() => {
										const mix = computeEditMixSegments(report.diagnostics.editBreakdown)
										return (
											<div className="space-y-2">
												<div className="flex items-center justify-between text-basalt-xs text-basalt-muted-foreground tabular-nums">
													<span>
														{t('badcases.scorecard.editsCount', {
															total: report.diagnostics.editBreakdown.totalEdits,
															ref: report.diagnostics.editBreakdown.referenceUnits,
														})}
													</span>
													<span>
														{t('badcases.scorecard.editMixLine', {
															sub: report.diagnostics.editBreakdown.substitutions,
															del: report.diagnostics.editBreakdown.deletions,
															ins: report.diagnostics.editBreakdown.insertions,
														})}
													</span>
												</div>
												<div className="flex h-2.5 w-full overflow-hidden rounded-full bg-basalt-muted">
													{mix.subPct > 0 ? (
														<div
															className="bg-basalt-danger"
															style={{ width: `${mix.subPct}%` }}
															title={t('badcases.scorecard.subTitle', { pct: mix.subPct })}
														/>
													) : null}
													{mix.delPct > 0 ? (
														<div
															className="bg-basalt-warning"
															style={{ width: `${mix.delPct}%` }}
															title={t('badcases.scorecard.delTitle', { pct: mix.delPct })}
														/>
													) : null}
													{mix.insPct > 0 ? (
														<div
															className="bg-basalt-primary"
															style={{ width: `${mix.insPct}%` }}
															title={t('badcases.scorecard.insTitle', { pct: mix.insPct })}
														/>
													) : null}
												</div>
											</div>
										)
									})()}
								</LayerCard.Body>
							</LayerCard>

							<LayerCard className="xl:col-span-7">
								<LayerCard.Header divided>
									<LayerCard.Title>{t('badcases.behaviors.title')}</LayerCard.Title>
									<CountPill
										count={report.diagnostics.unexpectedBehaviors.reduce((s, b) => s + b.count, 0)}
									/>
								</LayerCard.Header>
								<LayerCard.Body className="space-y-2.5">
									{report.diagnostics.unexpectedBehaviors.map((b) => (
										<div key={b.key} className="space-y-1">
											<div className="flex items-center justify-between gap-2 text-basalt-sm">
												<span className="font-medium">{b.label}</span>
												<div className="flex items-center gap-2">
													{b.sampleIds.slice(0, 2).map((sid) => (
														<Button
															key={sid}
															type="button"
															size="sm"
															variant="outline"
															onClick={() => onReplaySample(runId, sid)}
															className="h-auto px-1.5 py-0.5 text-basalt-xs"
														>
															{sid}
														</Button>
													))}
													<InfoBadge
														tone={b.count > 0 ? 'warning' : 'success'}
														variant="soft"
														className="tabular-nums"
														tooltip={describeUnexpectedBehaviorTooltip(b.key, locale)}
													>
														{b.ratePct.toFixed(1)}% ({b.count})
													</InfoBadge>
												</div>
											</div>
											<Progress value={Math.min(100, b.ratePct)} />
										</div>
									))}
								</LayerCard.Body>
							</LayerCard>
						</div>
					) : null}

					<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
						<div className="xl:col-span-8">
							<Tabs value={bucketTab} onValueChange={(v) => setBucketTab(v as BadCaseBucketTab)}>
								<TabsList className="flex-nowrap overflow-x-auto">
									<TabsTrigger value="redlines" className="shrink-0 gap-1.5 whitespace-nowrap">
										<span>{t('badcases.tab.redlines')}</span>
										<CountPill
											count={report.redlineBreaches.length}
											tone={report.redlineBreaches.length > 0 ? 'danger' : 'neutral'}
										/>
									</TabsTrigger>
									<TabsTrigger
										value="format_divergence"
										className="shrink-0 gap-1.5 whitespace-nowrap"
									>
										<span>{t('badcases.tab.formatting')}</span>
										<CountPill count={report.formatDivergences.length} />
									</TabsTrigger>
									<TabsTrigger value="entities" className="shrink-0 gap-1.5 whitespace-nowrap">
										<span>{t('badcases.tab.entities')}</span>
										<CountPill
											count={report.entityMisses.length}
											tone={report.entityMisses.length > 0 ? 'warning' : 'neutral'}
										/>
									</TabsTrigger>
									<TabsTrigger value="confusions" className="shrink-0 gap-1.5 whitespace-nowrap">
										<span>{t('badcases.tab.confusions')}</span>
										<CountPill count={report.topConfusions.length} />
									</TabsTrigger>
								</TabsList>

								<TabsContent value="redlines" className="pt-3">
									<LayerCard>
										<LayerCard.Header divided>
											<div className="flex items-center gap-2">
												<LayerCard.Title>{t('badcases.tab.redlines')}</LayerCard.Title>
												<CountPill
													count={report.redlineBreaches.length}
													tone={report.redlineBreaches.length > 0 ? 'danger' : 'neutral'}
												/>
											</div>
										</LayerCard.Header>
										<DataTable
											edge="attached"
											data={report.redlineBreaches}
											columns={redlineCols}
											pageSize={report.redlineBreaches.length > 8 ? 8 : undefined}
											density="compact"
											getRowId={(r) => r.sampleId}
											aria-label={t('badcases.aria.redlines')}
										/>
									</LayerCard>
								</TabsContent>
								<TabsContent value="format_divergence" className="pt-3">
									<LayerCard>
										<LayerCard.Header divided>
											<div className="flex items-center gap-2">
												<LayerCard.Title>{t('badcases.tab.formatting')}</LayerCard.Title>
												<CountPill count={report.formatDivergences.length} />
											</div>
										</LayerCard.Header>
										<DataTable
											edge="attached"
											data={report.formatDivergences}
											columns={fmtCols}
											pageSize={report.formatDivergences.length > 8 ? 8 : undefined}
											density="compact"
											getRowId={(r) => r.sampleId}
											aria-label={t('badcases.aria.formatting')}
										/>
									</LayerCard>
								</TabsContent>
								<TabsContent value="entities" className="pt-3">
									<LayerCard>
										<LayerCard.Header divided>
											<div className="flex items-center gap-2">
												<LayerCard.Title>{t('badcases.tab.entities')}</LayerCard.Title>
												<CountPill count={report.entityMisses.length} tone="warning" />
											</div>
										</LayerCard.Header>
										<DataTable
											edge="attached"
											data={report.entityMisses}
											columns={entityCols}
											pageSize={report.entityMisses.length > 8 ? 8 : undefined}
											density="compact"
											getRowId={(r) => r.entity}
											aria-label={t('badcases.aria.entities')}
										/>
									</LayerCard>
								</TabsContent>
								<TabsContent value="confusions" className="pt-3">
									<LayerCard>
										<LayerCard.Header divided>
											<div className="flex items-center gap-2">
												<LayerCard.Title>{t('badcases.tab.confusions')}</LayerCard.Title>
												<CountPill count={report.topConfusions.length} />
											</div>
										</LayerCard.Header>
										<DataTable
											edge="attached"
											data={report.topConfusions}
											columns={confusionCols}
											pageSize={report.topConfusions.length > 8 ? 8 : undefined}
											density="compact"
											getRowId={(r) => `${r.op}-${r.refToken}-${r.hypToken}`}
											aria-label={t('badcases.aria.confusions')}
										/>
									</LayerCard>
								</TabsContent>
							</Tabs>
						</div>

						<LayerCard className="xl:col-span-4">
							<LayerCard.Header divided>
								<LayerCard.Title>{t('badcases.form.title')}</LayerCard.Title>
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								<Field label={t('badcases.form.caseId')}>
									<Input
										value={auditSampleId}
										onChange={(e) => setAuditSampleId(e.target.value)}
										placeholder={t('badcases.form.caseId')}
									/>
								</Field>
								<Field label={t('badcases.form.issueType')}>
									<Select value={auditTag} onValueChange={(v) => setAuditTag(v as AuditTag)}>
										<SelectTrigger className="[&>span]:truncate">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											{auditTagOptions.map((opt) => (
												<SelectItem key={opt.value} value={opt.value}>
													{opt.label}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</Field>
								<Field label={t('badcases.form.note')} required={false}>
									<Input
										value={auditNote}
										onChange={(e) => setAuditNote(e.target.value)}
										placeholder={t('badcases.form.notePlaceholder')}
									/>
								</Field>
								<Button
									type="button"
									className="w-full"
									disabled={saving}
									onClick={handleSaveAudit}
								>
									{saving ? t('badcases.form.saving') : t('badcases.form.saveTag')}
								</Button>
							</LayerCard.Body>
						</LayerCard>
					</div>
				</>
			) : (
				<LayerCard>
					<LayerCard.Empty title={t('badcases.emptySelectRun')} />
				</LayerCard>
			)}
		</div>
	)
}
