import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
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
			accessor: (r) => <span className="font-mono text-xs">{r.sampleId}</span>,
		},
		{
			id: 'reasons',
			header: 'Failure Reasons',
			accessor: (r) => (
				<div className="flex flex-wrap gap-1">
					{r.reasons.map((reason) => (
						<Badge key={reason} tone="danger" variant="soft">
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
				<Badge tone="neutral" variant="soft">
					{formatAuditTagLabel(r.auditTag)}
				</Badge>
			),
		},
		{
			id: 'actions',
			header: 'Actions',
			sortable: false,
			accessor: (r) => (
				<div className="flex gap-1.5">
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() => setAuditSampleId(r.sampleId)}
					>
						Tag
					</Button>
					<Button
						type="button"
						size="sm"
						variant="ghost"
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
			accessor: (r) => <span className="font-mono text-xs">{r.sampleId}</span>,
		},
		{
			id: 'fmtErr',
			header: 'Fmt MER',
			textAlign: 'end',
			accessor: (r) => (
				<span className="tabular-nums text-xs">{(r.fmtErrorRate * 100).toFixed(1)}%</span>
			),
		},
		{
			id: 'diff',
			header: 'Ref Formatted vs Hypothesis (Norm MER = 0%)',
			wrap: true,
			accessor: (r) => (
				<div className="space-y-0.5 text-xs">
					<div className="text-basalt-muted-foreground">Ref: {r.refFormatted}</div>
					<div>Hyp: {r.hypRaw}</div>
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
				<span className="tabular-nums text-xs">
					{e.missed} / {e.total}
				</span>
			),
		},
		{
			id: 'samples',
			header: 'Affected Samples',
			accessor: (e) => (
				<div className="flex flex-wrap gap-1">
					{e.sampleIds.slice(0, 4).map((sid) => (
						<Button
							key={sid}
							type="button"
							size="sm"
							variant="ghost"
							onClick={() => onReplaySample(runId, sid)}
							className="h-auto px-1.5 py-0.5 font-mono text-xs"
						>
							{sid}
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
				<span className="font-mono text-xs">
					{c.refToken || '∅'} → {c.hypToken || '∅'}
				</span>
			),
		},
		{
			id: 'count',
			header: 'Occurrences',
			textAlign: 'end',
			accessor: (c) => <span className="font-semibold tabular-nums">{c.count}</span>,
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
		<div className="space-y-6">
			<PageHeader
				title="Bad Case Studio"
				description="Automated taxonomy separating redline failures, true acoustic errors, format-only divergences, missed entities, and top token confusions."
				actions={
					<Select value={runId} onValueChange={setRunId}>
						<SelectTrigger className="w-[320px]">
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

					<div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
						<LayerCard className="xl:col-span-8" padding="md">
							<LayerCard.Body>
								<Tabs value={bucketTab} onValueChange={(v) => setBucketTab(v as BadCaseBucketTab)}>
									<TabsList>
										<TabsTrigger value="redlines">
											Redlines ({report.redlineBreaches.length})
										</TabsTrigger>
										<TabsTrigger value="format_divergence">
											Format vs Acoustic ({report.formatDivergences.length})
										</TabsTrigger>
										<TabsTrigger value="entities">
											Entity Misses ({report.entityMisses.length})
										</TabsTrigger>
										<TabsTrigger value="confusions">
											Top Confusions ({report.topConfusions.length})
										</TabsTrigger>
									</TabsList>

									<TabsContent value="redlines" className="pt-4">
										<DataTable
											data={report.redlineBreaches}
											columns={redlineCols}
											pageSize={6}
											density="compact"
											getRowId={(r) => r.sampleId}
											aria-label="Redline breaches"
										/>
									</TabsContent>
									<TabsContent value="format_divergence" className="pt-4">
										<DataTable
											data={report.formatDivergences}
											columns={fmtCols}
											pageSize={6}
											density="compact"
											getRowId={(r) => r.sampleId}
											aria-label="Format-only divergences"
										/>
									</TabsContent>
									<TabsContent value="entities" className="pt-4">
										<DataTable
											data={report.entityMisses}
											columns={entityCols}
											pageSize={8}
											density="compact"
											getRowId={(r) => r.entity}
											aria-label="Missed entities"
										/>
									</TabsContent>
									<TabsContent value="confusions" className="pt-4">
										<DataTable
											data={report.topConfusions}
											columns={confusionCols}
											pageSize={8}
											density="compact"
											getRowId={(r) => `${r.op}-${r.refToken}-${r.hypToken}`}
											aria-label="Top confusions"
										/>
									</TabsContent>
								</Tabs>
							</LayerCard.Body>
						</LayerCard>

						<LayerCard className="xl:col-span-4" padding="md">
							<LayerCard.Header divided>
								<div className="min-w-0 space-y-1">
									<LayerCard.Title>Audit Attribution</LayerCard.Title>
									<LayerCard.Description>
										Annotate root cause in eval.sqlite (preserved across offline rescores)
									</LayerCard.Description>
								</div>
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4 pt-4">
								<Input
									value={auditSampleId}
									onChange={(e) => setAuditSampleId(e.target.value)}
									placeholder="Sample ID (e.g. zhen_ascend_001)"
								/>
								<Select value={auditTag} onValueChange={(v) => setAuditTag(v as AuditTag)}>
									<SelectTrigger>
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
								<Input
									value={auditNote}
									onChange={(e) => setAuditNote(e.target.value)}
									placeholder="Optional diagnostic note..."
								/>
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
