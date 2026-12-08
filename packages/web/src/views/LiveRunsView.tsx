import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { Checkbox } from '@nocoo/basalt/components/checkbox'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { PageHeader } from '@nocoo/basalt/components/page-header'
import { Progress } from '@nocoo/basalt/components/progress'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@nocoo/basalt/components/select'
import { Switch } from '@nocoo/basalt/components/switch'
import { toast } from '@nocoo/basalt/components/toast'
import { Play, Plus, RefreshCw, Trash2 } from '@nocoo/basalt/icons'
import type {
	DatasetCatalogEntry,
	DatasetRunSelector,
	EvalGroupRecord,
	EvalMode,
	ProviderDescriptor,
	RunSummaryItem,
} from '@speedo/shared'
import { useEffect, useMemo, useState } from 'react'
import {
	groupExistingRuns,
	launchEvalGroup,
	launchSingleRun,
	previewDatasetSelector,
	triggerRescore,
} from '../services/api-client.ts'
import { formatDurationCompact } from '../viewmodels/cases.state.ts'
import {
	type LiveExecutionState,
	classifyLoopLagHealth,
	filterProvidersForMode,
} from '../viewmodels/live-runs.state.ts'

interface QueuedSpecItem {
	id: string
	providerId: string
	mode: EvalMode
	hotwordsText: string
}

export function LiveRunsView({
	datasets,
	providers,
	runs,
	groups,
	liveState,
	initialSelector,
	onOpenReplay,
	onOpenAiEval,
	onRefreshOverview,
}: {
	datasets: readonly DatasetCatalogEntry[]
	providers: readonly ProviderDescriptor[]
	runs: readonly RunSummaryItem[]
	groups: readonly EvalGroupRecord[]
	liveState: LiveExecutionState
	initialSelector?: DatasetRunSelector | null
	onOpenReplay: (runId: string) => void
	onOpenAiEval: (scope: 'run' | 'group', targetId: string) => void
	onRefreshOverview: () => void
}) {
	const [selector, setSelector] = useState<DatasetRunSelector>(
		() =>
			initialSelector ?? {
				datasetId: datasets[0]?.datasetId ?? 'smoke-v1.0',
				fixtureMode: 'include',
			},
	)
	const [groupName, setGroupName] = useState('Smoke Evaluation Suite')
	const [maxSamplesInput, setMaxSamplesInput] = useState(
		initialSelector?.maxSamples ? String(initialSelector.maxSamples) : '',
	)
	const [sliceFilter, setSliceFilter] = useState(initialSelector?.slices?.[0] ?? 'all')
	const [specs, setSpecs] = useState<QueuedSpecItem[]>(() => {
		const defProv =
			providers.find((p) => p.providerId === 'mock')?.providerId ??
			providers[0]?.providerId ??
			'azure-mai-2.5'
		return [{ id: 'spec-1', providerId: defProv, mode: 'batch', hotwordsText: '' }]
	})
	const [addMode, setAddMode] = useState<EvalMode>('batch')
	const [addProviderId, setAddProviderId] = useState<string>(providers[0]?.providerId ?? 'mock')
	const [preview, setPreview] = useState<{
		matchedCount: number
		totalDurationMs: number
		mfaAlignedCount: number
		selectedSamplesSha256: string
	} | null>(null)
	const [launching, setLaunching] = useState(false)
	const [selectedRunIds, setSelectedRunIds] = useState<string[]>([])

	useEffect(() => {
		if (initialSelector) {
			setSelector(initialSelector)
			setSliceFilter(initialSelector.slices?.[0] ?? 'all')
			setMaxSamplesInput(initialSelector.maxSamples ? String(initialSelector.maxSamples) : '')
		}
	}, [initialSelector])

	useEffect(() => {
		const compatible = filterProvidersForMode(providers, addMode)
		if (compatible.length > 0 && !compatible.some((p) => p.providerId === addProviderId)) {
			setAddProviderId(compatible[0]?.providerId ?? '')
		}
	}, [addMode, providers, addProviderId])

	const effectiveSelector: DatasetRunSelector = useMemo(
		() => ({
			...selector,
			...(sliceFilter !== 'all' ? { slices: [sliceFilter] } : { slices: undefined }),
			...(maxSamplesInput.trim()
				? { maxSamples: Number.parseInt(maxSamplesInput.trim(), 10) || undefined }
				: { maxSamples: undefined }),
		}),
		[selector, sliceFilter, maxSamplesInput],
	)

	useEffect(() => {
		let cancelled = false
		previewDatasetSelector(effectiveSelector)
			.then((res) => {
				if (!cancelled) setPreview(res)
			})
			.catch(() => {
				if (!cancelled) setPreview(null)
			})
		return () => {
			cancelled = true
		}
	}, [effectiveSelector])

	const activeDataset = datasets.find((d) => d.datasetId === effectiveSelector.datasetId)
	const availableSlices = activeDataset ? Object.keys(activeDataset.slices).sort() : []
	const modeProviders = filterProvidersForMode(providers, addMode)

	const handleAddSpec = () => {
		if (!addProviderId) return
		setSpecs((prev) => [
			...prev,
			{ id: `spec-${Date.now()}`, providerId: addProviderId, mode: addMode, hotwordsText: '' },
		])
	}

	const handleLaunch = async () => {
		if (specs.length === 0) {
			toast.danger('Add at least one evaluation spec')
			return
		}
		setLaunching(true)
		try {
			if (specs.length === 1) {
				const s = specs[0]
				if (!s) return
				const hw = s.hotwordsText
					.split(',')
					.map((x) => x.trim())
					.filter(Boolean)
				const res = await launchSingleRun({
					providerId: s.providerId,
					mode: s.mode,
					selector: effectiveSelector,
					invokeConfig: hw.length > 0 ? { hotwords: hw } : undefined,
				})
				toast.success(`Launched single run (${res.matchedCount} samples)`)
			} else {
				const res = await launchEvalGroup({
					name: groupName.trim() || `${effectiveSelector.datasetId} Multi-Run Group`,
					selector: effectiveSelector,
					specs: specs.map((s) => {
						const hw = s.hotwordsText
							.split(',')
							.map((x) => x.trim())
							.filter(Boolean)
						return {
							providerId: s.providerId,
							mode: s.mode,
							...(hw.length > 0 ? { invokeConfig: { hotwords: hw } } : {}),
						}
					}),
				})
				toast.success(`Launched group '${res.group.name}' (${res.matchedCount} samples)`)
			}
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setLaunching(false)
		}
	}

	const handleGroupExisting = async () => {
		if (selectedRunIds.length < 2) {
			toast.danger('Select at least 2 existing runs to form a group')
			return
		}
		try {
			const res = await groupExistingRuns({
				name: groupName.trim() || `Grouped Comparison (${selectedRunIds.length} runs)`,
				runIds: selectedRunIds,
			})
			toast.success(`Created Eval Group '${res.group.name}'`)
			setSelectedRunIds([])
			onRefreshOverview()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const lagHealth = classifyLoopLagHealth(liveState.loopLagP99Ms)
	const progressPct =
		liveState.total > 0 ? Math.round((liveState.completed / liveState.total) * 100) : 0

	const runColumns: DataTableColumn<RunSummaryItem>[] = [
		{
			id: 'select',
			header: 'Group',
			sortable: false,
			accessor: (r) => (
				<Checkbox
					checked={selectedRunIds.includes(r.run.runId)}
					onCheckedChange={(val) =>
						setSelectedRunIds((prev) =>
							val ? [...prev, r.run.runId] : prev.filter((id) => id !== r.run.runId),
						)
					}
				/>
			),
		},
		{
			id: 'runId',
			header: 'Run ID',
			accessor: (r) => <span className="font-mono text-xs">{r.run.runId}</span>,
			sortValue: (r) => r.run.startedAt,
		},
		{
			id: 'provider',
			header: 'Provider / Track',
			accessor: (r) => (
				<div className="flex items-center gap-1.5">
					<span className="text-xs font-medium">{r.run.providerId}</span>
					<Badge tone={r.run.mode === 'streaming' ? 'info' : 'neutral'} variant="soft">
						{r.run.mode}
					</Badge>
				</div>
			),
		},
		{
			id: 'dataset',
			header: 'Dataset',
			accessor: (r) => (
				<span className="text-xs tabular-nums">
					{r.run.datasetId} ({r.run.selectedSampleCount})
				</span>
			),
		},
		{
			id: 'mer',
			header: 'Norm / Fmt MER',
			textAlign: 'end',
			accessor: (r) => (
				<span className="text-xs tabular-nums">
					{r.overall?.normMer !== null && r.overall?.normMer !== undefined
						? `${(r.overall.normMer * 100).toFixed(2)}%`
						: 'N/A'}{' '}
					/{' '}
					{r.overall?.fmtMer !== null && r.overall?.fmtMer !== undefined
						? `${(r.overall.fmtMer * 100).toFixed(2)}%`
						: 'N/A'}
				</span>
			),
		},
		{
			id: 'actions',
			header: 'Actions',
			sortable: false,
			accessor: (r) => (
				<div className="flex items-center gap-1.5">
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() => onOpenReplay(r.run.runId)}
					>
						Replay
					</Button>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						onClick={() => onOpenAiEval('run', r.run.runId)}
					>
						Magpie Judge
					</Button>
				</div>
			),
		},
	]

	return (
		<div className="space-y-6">
			<PageHeader
				title="Live Execution & Runs Manager"
				description="Launch single evaluations or sequential multi-model Eval Groups at arbitrary dataset granularity, monitor real-time SSE results, or rescore traces offline."
				actions={
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() =>
							triggerRescore({ all: true })
								.then((r) => {
									toast.success(`Rescored ${r.rescoredCount} runs in ${r.elapsedMs}ms`)
									onRefreshOverview()
								})
								.catch((e) => toast.danger(e instanceof Error ? e.message : String(e)))
						}
					>
						<RefreshCw className="mr-1.5 size-3.5" />
						Zero-Cost Rescore All
					</Button>
				}
			/>

			<div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
				<LayerCard className="xl:col-span-5" padding="md">
					<LayerCard.Header divided>
						<LayerCard.Title>Launch Eval Run or Group</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4 pt-4">
						<div className="grid grid-cols-2 gap-2">
							<Select
								value={effectiveSelector.datasetId}
								onValueChange={(datasetId) => setSelector((p) => ({ ...p, datasetId }))}
							>
								<SelectTrigger>
									<SelectValue placeholder="Dataset" />
								</SelectTrigger>
								<SelectContent>
									{datasets.map((d) => (
										<SelectItem key={d.datasetId} value={d.datasetId}>
											{d.datasetId}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<Select value={sliceFilter} onValueChange={setSliceFilter}>
								<SelectTrigger>
									<SelectValue placeholder="Slice" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">All slices</SelectItem>
									{availableSlices.map((sl) => (
										<SelectItem key={sl} value={sl}>
											{sl}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>

						<div className="grid grid-cols-2 gap-2">
							<Input
								value={maxSamplesInput}
								onChange={(e) => setMaxSamplesInput(e.target.value)}
								placeholder="Max samples (optional)"
							/>
							<div className="flex items-center justify-between rounded-basalt-md border border-basalt-border/70 px-3 py-1.5">
								<span className="text-xs">MFA Aligned Only</span>
								<Switch
									checked={Boolean(effectiveSelector.requireWordAlignments)}
									onCheckedChange={(v) => setSelector((p) => ({ ...p, requireWordAlignments: v }))}
								/>
							</div>
						</div>

						{preview ? (
							<LayerCard.Well outlined className="space-y-1 p-2.5 text-xs tabular-nums">
								<div className="font-medium">
									Matched: {preview.matchedCount} samples (
									{formatDurationCompact(preview.totalDurationMs)} · {preview.mfaAlignedCount} MFA)
								</div>
								<div className="font-mono text-[11px] text-basalt-muted-foreground">
									Sha256: {preview.selectedSamplesSha256.slice(0, 16)}
								</div>
							</LayerCard.Well>
						) : null}

						<div className="space-y-2 border-t border-basalt-border/60 pt-3">
							<div className="text-xs font-medium text-basalt-muted-foreground">
								Run Specs ({specs.length > 1 ? 'Will Create Eval Group' : 'Single Run'})
							</div>
							{specs.length > 1 ? (
								<Input
									value={groupName}
									onChange={(e) => setGroupName(e.target.value)}
									placeholder="Eval Group Name"
								/>
							) : null}
							{specs.map((spec, idx) => (
								<div
									key={spec.id}
									className="flex flex-col gap-2 rounded-basalt-md border border-basalt-border/70 p-2.5"
								>
									<div className="flex items-center justify-between gap-2 text-xs">
										<span className="font-semibold">
											#{idx + 1} {spec.providerId} ({spec.mode})
										</span>
										<Button
											type="button"
											size="sm"
											variant="ghost"
											onClick={() => setSpecs((prev) => prev.filter((x) => x.id !== spec.id))}
										>
											<Trash2 className="size-3.5" />
										</Button>
									</div>
									<Input
										value={spec.hotwordsText}
										onChange={(e) =>
											setSpecs((prev) =>
												prev.map((x) =>
													x.id === spec.id ? { ...x, hotwordsText: e.target.value } : x,
												),
											)
										}
										placeholder="Optional hotwords (csv)"
									/>
								</div>
							))}
							<div className="flex flex-wrap items-center gap-2">
								<div className="w-[120px] shrink-0">
									<Select value={addMode} onValueChange={(v) => setAddMode(v as EvalMode)}>
										<SelectTrigger>
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="batch">Batch</SelectItem>
											<SelectItem value="streaming">Streaming</SelectItem>
										</SelectContent>
									</Select>
								</div>
								<div className="min-w-[140px] flex-1">
									<Select value={addProviderId} onValueChange={setAddProviderId}>
										<SelectTrigger>
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											{modeProviders.map((p) => (
												<SelectItem key={p.providerId} value={p.providerId}>
													{p.providerId}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</div>
								<Button
									type="button"
									variant="outline"
									className="shrink-0 whitespace-nowrap"
									onClick={handleAddSpec}
								>
									<Plus className="mr-1 size-3.5" />
									Add
								</Button>
							</div>
						</div>

						<Button
							type="button"
							className="w-full"
							disabled={launching || Boolean(liveState.activeRunId) || !preview?.matchedCount}
							onClick={handleLaunch}
						>
							<Play className="mr-1.5 size-4" />
							{liveState.activeRunId
								? 'Execution In Progress...'
								: specs.length > 1
									? `Launch Eval Group (${specs.length} runs)`
									: 'Launch Single Run'}
						</Button>
					</LayerCard.Body>
				</LayerCard>

				<LayerCard className="xl:col-span-7" padding="md">
					<LayerCard.Header divided>
						<div className="min-w-0 space-y-1">
							<LayerCard.Title>Live Execution Stream & SSE Console</LayerCard.Title>
							<LayerCard.Description>
								Real-time per-sample output, normMER / fmtMER, and LoopLagProbe health
							</LayerCard.Description>
						</div>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4 pt-4">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="text-xs font-medium">
								{liveState.activeRunId
									? `${liveState.activeGroupName ? `${liveState.activeGroupName} · ` : ''}${liveState.providerId} (${liveState.mode})`
									: 'No active benchmark running'}
							</div>
							<Badge
								tone={
									lagHealth === 'saturated'
										? 'danger'
										: lagHealth === 'healthy'
											? 'success'
											: 'neutral'
								}
								variant="soft"
							>
								LoopLag P99:{' '}
								{liveState.loopLagP99Ms !== null
									? `${liveState.loopLagP99Ms.toFixed(1)}ms`
									: 'idle'}
							</Badge>
						</div>

						<Progress value={progressPct} />

						<div className="max-h-[340px] space-y-2 overflow-y-auto pr-1">
							{liveState.feed.length === 0 ? (
								<LayerCard.Empty
									title="Waiting for live execution events"
									description="Launch any single run or multi-model Eval Group to inspect sample results as they finish."
								/>
							) : (
								liveState.feed.map((item) => (
									<LayerCard.Well
										key={`${item.runId}-${item.sampleId}-${item.index}`}
										outlined
										className="space-y-1 p-2.5 text-xs"
									>
										<div className="flex items-center justify-between gap-2">
											<span className="font-mono font-semibold">
												[{item.index}/{item.total}] {item.sampleId} ({item.slice})
											</span>
											<div className="flex items-center gap-1.5 tabular-nums">
												<Badge
													tone={item.callStatus === 'ok' ? 'success' : 'danger'}
													variant="soft"
												>
													{item.callStatus}
												</Badge>
												{item.normErrorRate !== null ? (
													<span>norm {(item.normErrorRate * 100).toFixed(1)}%</span>
												) : null}
												<span>{Math.round(item.elapsedMs)}ms</span>
											</div>
										</div>
										<div className="text-basalt-muted-foreground">
											Ref: {item.refFormatted || '(Non-Speech)'}
										</div>
										<div>
											Hyp:{' '}
											{item.errorMessage
												? `ERR: ${item.errorMessage}`
												: item.previewText || '(empty)'}
										</div>
									</LayerCard.Well>
								))
							)}
						</div>
					</LayerCard.Body>
				</LayerCard>
			</div>

			{groups.length > 0 ? (
				<LayerCard padding="md">
					<LayerCard.Header divided>
						<LayerCard.Title>Eval Groups ({groups.length})</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body className="grid grid-cols-1 gap-3 pt-4 md:grid-cols-2">
						{groups.map((grp) => (
							<LayerCard.Well
								key={grp.groupId}
								outlined
								className="flex items-center justify-between gap-3 p-3"
							>
								<div className="min-w-0 space-y-1">
									<div className="truncate text-sm font-semibold">{grp.name}</div>
									<div className="text-xs text-basalt-muted-foreground tabular-nums">
										{grp.datasetId} · {grp.runIds.length} runs · {grp.status}
									</div>
								</div>
								<Button
									type="button"
									size="sm"
									variant="secondary"
									onClick={() => onOpenAiEval('group', grp.groupId)}
								>
									Magpie Group Judge
								</Button>
							</LayerCard.Well>
						))}
					</LayerCard.Body>
				</LayerCard>
			) : null}

			<LayerCard padding="md">
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<LayerCard.Title>Historical Runs ({runs.length})</LayerCard.Title>
						<Button
							type="button"
							size="sm"
							variant="secondary"
							disabled={selectedRunIds.length < 2}
							onClick={handleGroupExisting}
						>
							Group Selected ({selectedRunIds.length})
						</Button>
					</div>
				</LayerCard.Header>
				<LayerCard.Body className="pt-3">
					<DataTable
						data={[...runs]}
						columns={runColumns}
						pageSize={8}
						density="compact"
						getRowId={(r) => r.run.runId}
						aria-label="Historical eval runs"
					/>
				</LayerCard.Body>
			</LayerCard>
		</div>
	)
}
