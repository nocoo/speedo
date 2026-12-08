import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { PageHeader } from '@nocoo/basalt/components/page-header'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@nocoo/basalt/components/select'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@nocoo/basalt/components/tabs'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { toast } from '@nocoo/basalt/components/toast'
import type {
	AuditTag,
	BadCaseAnalysisReport,
	BadCaseConfusionPair,
	BadCaseEntityMiss,
	BadCaseFormatDivergence,
	BadCaseRedlineBreach,
	RunSummaryItem,
} from '@speedo/shared'
import { useCallback, useEffect, useState } from 'react'
import { CountPill, MerBadge } from '../components/MetricBadges.tsx'
import { fetchBadCases, saveSampleAudit } from '../services/api-client.ts'
import {
	AUDIT_TAG_OPTIONS,
	type BadCaseBucketTab,
	formatAuditTagLabel,
} from '../viewmodels/bad-cases.state.ts'

export function BadCasesView({
	runs,
	initialRunId,
	onReplaySample,
}: {
	runs: readonly RunSummaryItem[]
	initialRunId?: string
	onReplaySample: (runId: string, sampleId: string) => void
}) {
	const [runId, setRunId] = useState(initialRunId ?? runs[0]?.run.runId ?? '')
	const [report, setReport] = useState<BadCaseAnalysisReport | null>(null)
	const [bucketTab, setBucketTab] = useState<BadCaseBucketTab>('redlines')
	const [auditSampleId, setAuditSampleId] = useState<string>('')
	const [auditTag, setAuditTag] = useState<AuditTag>('confirmed_model_bug')
	const [auditNote, setAuditNote] = useState('')
	const [saving, setSaving] = useState(false)

	useEffect(() => {
		if (!runId && runs[0]) setRunId(runs[0].run.runId)
	}, [runs, runId])

	const loadReport = useCallback((targetRunId: string) => {
		if (!targetRunId) return
		fetchBadCases(targetRunId)
			.then((res) => {
				setReport(res)
				const firstCandidate =
					res.redlineBreaches[0]?.sampleId ??
					res.formatDivergences[0]?.sampleId ??
					res.entityMisses[0]?.sampleIds[0] ??
					res.topConfusions[0]?.sampleIds[0] ??
					''
				setAuditSampleId((prev) => prev || firstCandidate)
			})
			.catch((err) => toast.danger(err instanceof Error ? err.message : String(err)))
	}, [])

	useEffect(() => {
		loadReport(runId)
	}, [runId, loadReport])

	const handleSaveAudit = async () => {
		if (!runId || !auditSampleId) {
			toast.danger('Select a sample ID to annotate')
			return
		}
		setSaving(true)
		try {
			await saveSampleAudit(runId, auditSampleId, auditTag, auditNote.trim() || null)
			toast.success(`Saved audit tag on ${auditSampleId} (preserved across rescores)`)
			loadReport(runId)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setSaving(false)
		}
	}

	const redlineCols: DataTableColumn<BadCaseRedlineBreach>[] = [
		{
			id: 'sampleId',
			header: 'Sample',
			accessor: (r) => <Code className="text-basalt-sm">{r.sampleId}</Code>,
		},
		{
			id: 'reasons',
			header: 'Failure Reasons',
			wrap: true,
			accessor: (r) => (
				<div className="flex flex-wrap gap-1.5">
					{r.reasons.map((reason) => (
						<Badge key={reason} tone="danger" variant="soft" dot>
							{reason}
						</Badge>
					))}
				</div>
			),
		},
		{
			id: 'audit',
			header: 'Audit',
			accessor: (r) => (
				<Badge tone="neutral" variant="soft" className="whitespace-nowrap">
					{formatAuditTagLabel(r.auditTag)}
				</Badge>
			),
		},
		{
			id: 'actions',
			header: 'Actions',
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
						Tag
					</Button>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="px-2"
						onClick={() => onReplaySample(runId, r.sampleId)}
					>
						Replay
					</Button>
				</div>
			),
		},
	]

	const fmtCols: DataTableColumn<BadCaseFormatDivergence>[] = [
		{
			id: 'sampleId',
			header: 'Sample',
			accessor: (r) => <Code className="text-basalt-sm">{r.sampleId}</Code>,
		},
		{
			id: 'fmtErr',
			header: 'Fmt MER',
			textAlign: 'end',
			accessor: (r) => (
				<div className="flex justify-end">
					<MerBadge rate={r.fmtErrorRate} prefix="Fmt" />
				</div>
			),
		},
		{
			id: 'diff',
			header: 'Ref Formatted vs Hypothesis (Norm MER = 0%)',
			wrap: true,
			accessor: (r) => (
				<div className="space-y-1 text-basalt-md">
					<div className="text-basalt-muted-foreground">Ref: {r.refFormatted}</div>
					<div className="font-medium text-basalt-foreground">Hyp: {r.hypRaw}</div>
				</div>
			),
		},
		{
			id: 'actions',
			header: 'Replay',
			sortable: false,
			accessor: (r) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					onClick={() => onReplaySample(runId, r.sampleId)}
				>
					Replay
				</Button>
			),
		},
	]

	const entityCols: DataTableColumn<BadCaseEntityMiss>[] = [
		{
			id: 'entity',
			header: 'Target Entity',
			accessor: (e) => <TagBadge name={e.entity} size="sm" />,
		},
		{
			id: 'counts',
			header: 'Missed / Total',
			textAlign: 'end',
			accessor: (e) => (
				<div className="flex justify-end">
					<Badge tone="warning" variant="soft" className="tabular-nums">
						{e.missed} / {e.total}
					</Badge>
				</div>
			),
		},
		{
			id: 'samples',
			header: 'Affected Samples',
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
			header: 'Op',
			accessor: (c) => (
				<Badge
					tone={c.op === 'sub' ? 'danger' : c.op === 'del' ? 'warning' : 'info'}
					variant="soft"
				>
					{c.op.toUpperCase()}
				</Badge>
			),
		},
		{
			id: 'pair',
			header: 'Reference → Hypothesis',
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
			header: 'Occurrences',
			textAlign: 'end',
			accessor: (c) => (
				<div className="flex justify-end">
					<CountPill count={c.count} tone="danger" />
				</div>
			),
		},
		{
			id: 'sample',
			header: 'Inspect',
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
						Replay {c.sampleIds[0]}
					</Button>
				) : null,
		},
	]

	return (
		<div className="space-y-basalt-layout">
			<PageHeader
				title="Bad Case Studio"
				description="Automated taxonomy separating redline failures, true acoustic errors, format-only divergences, missed entities, and top token confusions."
				actions={
					<Select value={runId} onValueChange={setRunId}>
						<SelectTrigger className="w-[340px] [&>span]:truncate">
							<SelectValue placeholder="Select Eval Run" />
						</SelectTrigger>
						<SelectContent>
							{runs.map((r) => (
								<SelectItem key={r.run.runId} value={r.run.runId}>
									{r.run.providerId} ({r.run.mode}) · {r.run.runId}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				}
			/>

			{report ? (
				<>
					<StatGrid columns={4}>
						<StatCard
							label="Redline Breaches"
							value={report.summary.redlineCount}
							subtitle="False emission, looping, cutoff, timeout"
						/>
						<StatCard
							label="True Acoustic Errors"
							value={report.summary.trueAcousticErrorCount}
							subtitle="normErrorRate > 0%"
						/>
						<StatCard
							label="Format-Only Divergences"
							value={report.summary.formatOnlyDivergenceCount}
							subtitle="normErrorRate = 0% but fmt > 0%"
						/>
						<StatCard
							label="Entity Misses / Audited"
							value={`${report.summary.entityMissOccurrences}/${report.summary.entityTotalOccurrences}`}
							subtitle={`${report.summary.auditedCount} samples manually tagged`}
						/>
					</StatGrid>

					<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
						<div className="xl:col-span-8">
							<Tabs value={bucketTab} onValueChange={(v) => setBucketTab(v as BadCaseBucketTab)}>
								<TabsList className="flex-nowrap overflow-x-auto">
									<TabsTrigger value="redlines" className="shrink-0 gap-1.5 whitespace-nowrap">
										<span>Redlines</span>
										<CountPill
											count={report.redlineBreaches.length}
											tone={report.redlineBreaches.length > 0 ? 'danger' : 'neutral'}
										/>
									</TabsTrigger>
									<TabsTrigger
										value="format_divergence"
										className="shrink-0 gap-1.5 whitespace-nowrap"
									>
										<span>Format Only</span>
										<CountPill count={report.formatDivergences.length} />
									</TabsTrigger>
									<TabsTrigger value="entities" className="shrink-0 gap-1.5 whitespace-nowrap">
										<span>Entity Misses</span>
										<CountPill
											count={report.entityMisses.length}
											tone={report.entityMisses.length > 0 ? 'warning' : 'neutral'}
										/>
									</TabsTrigger>
									<TabsTrigger value="confusions" className="shrink-0 gap-1.5 whitespace-nowrap">
										<span>Confusions</span>
										<CountPill count={report.topConfusions.length} />
									</TabsTrigger>
								</TabsList>

								<TabsContent value="redlines" className="pt-3">
									<LayerCard>
										<LayerCard.Header divided>
											<div className="flex items-center gap-2">
												<LayerCard.Title>Redline Breaches</LayerCard.Title>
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
											aria-label="Redline breaches"
										/>
									</LayerCard>
								</TabsContent>
								<TabsContent value="format_divergence" className="pt-3">
									<LayerCard>
										<LayerCard.Header divided>
											<div className="flex items-center gap-2">
												<LayerCard.Title>Format vs Acoustic Divergences</LayerCard.Title>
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
											aria-label="Format-only divergences"
										/>
									</LayerCard>
								</TabsContent>
								<TabsContent value="entities" className="pt-3">
									<LayerCard>
										<LayerCard.Header divided>
											<div className="flex items-center gap-2">
												<LayerCard.Title>Missed Target Entities</LayerCard.Title>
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
											aria-label="Missed entities"
										/>
									</LayerCard>
								</TabsContent>
								<TabsContent value="confusions" className="pt-3">
									<LayerCard>
										<LayerCard.Header divided>
											<div className="flex items-center gap-2">
												<LayerCard.Title>Top Token Confusions</LayerCard.Title>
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
											aria-label="Top confusions"
										/>
									</LayerCard>
								</TabsContent>
							</Tabs>
						</div>

						<LayerCard className="xl:col-span-4">
							<LayerCard.Header divided>
								<div className="min-w-0 space-y-0.5">
									<LayerCard.Title>Audit Attribution</LayerCard.Title>
									<LayerCard.Description>
										Annotate root cause in eval.sqlite (preserved across offline rescores)
									</LayerCard.Description>
								</div>
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								<Field label="Sample ID">
									<Input
										value={auditSampleId}
										onChange={(e) => setAuditSampleId(e.target.value)}
										placeholder="Sample ID (e.g. zhen_ascend_001)"
									/>
								</Field>
								<Field label="Root-Cause Category">
									<Select value={auditTag} onValueChange={(v) => setAuditTag(v as AuditTag)}>
										<SelectTrigger className="[&>span]:truncate">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											{AUDIT_TAG_OPTIONS.map((opt) => (
												<SelectItem key={opt.value} value={opt.value}>
													{opt.label}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</Field>
								<Field label="Diagnostic Note" required={false}>
									<Input
										value={auditNote}
										onChange={(e) => setAuditNote(e.target.value)}
										placeholder="Optional diagnostic note..."
									/>
								</Field>
								<Button
									type="button"
									className="w-full"
									disabled={saving}
									onClick={handleSaveAudit}
								>
									{saving ? 'Saving...' : 'Save Audit Attribution'}
								</Button>
							</LayerCard.Body>
						</LayerCard>
					</div>
				</>
			) : (
				<LayerCard>
					<LayerCard.Empty title="Select a completed evaluation run to inspect bad cases" />
				</LayerCard>
			)}
		</div>
	)
}
