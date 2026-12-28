import { Button } from '@nocoo/basalt/components/button'
import { Checkbox } from '@nocoo/basalt/components/checkbox'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { MultiSelect, type MultiSelectOption } from '@nocoo/basalt/components/multi-select'
import { Progress } from '@nocoo/basalt/components/progress'
import { Switch } from '@nocoo/basalt/components/switch'
import { toast } from '@nocoo/basalt/components/toast'
import { Activity, BookOpen, Play, Plus, Trash2 } from '@nocoo/basalt/icons'
import {
	classifyRunHealth,
	type DatasetCatalogEntry,
	type DatasetRunSelector,
	DEFAULT_UMER_WEIGHT_CONFIG,
	type EvalGroupRecord,
	type EvalMode,
	type GroupStepProgress,
	type HotwordSource,
	type ProviderDescriptor,
	type RunSummaryItem,
	type StreamingVadMode,
	type UmerWeightConfig,
} from '@speedo/shared'
import { useEffect, useMemo, useState } from 'react'

import {
	CountPill,
	InfoBadge,
	MerBadge,
	MetricPill,
	ModelParamsBadge,
	RunBadge,
	RunHealthBadge,
	VocabBadge,
} from '../components/MetricBadges.tsx'
import { ModelChip, ModelLabel } from '../components/ModelChip.tsx'
import { ExecutionPlanSkeleton } from '../components/PageSkeletons.tsx'
import { RunPlanReview } from '../components/RunPlanReview.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { SuiteChip, SuiteLabel } from '../components/SuiteChip.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import { useDatasetSelectorPreview, useRunLauncher } from '../services/use-speedo-hooks.ts'
import {
	formatEvalModeLabel,
	formatRunStatusLabel,
	getRunStatusTone,
} from '../viewmodels/badge-format.state.ts'
import {
	describeCallStatusTooltip,
	describeLoopLagTooltip,
	describeMfaTooltip,
	describeModeTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { formatDurationCompact } from '../viewmodels/cases.state.ts'
import { evaluateRunUmer } from '../viewmodels/four-axis.state.ts'
import {
	buildDefaultEvalGroupName,
	buildDefaultGroupNameFromRuns,
	classifyLoopLagHealth,
	filterProvidersForMode,
	type LiveExecutionState,
} from '../viewmodels/live-runs.state.ts'
import { formatRunTimestamp } from '../viewmodels/run-identity.state.ts'
import {
	buildEvalExecutionPlan,
	formatEstimatedCost,
	formatEstimatedDuration,
} from '../viewmodels/run-plan.state.ts'

interface QueuedSpecItem {
	id: string
	providerId: string
	mode: EvalMode
	useSuiteGlossary: boolean
	hotwordsText: string
	vadMode: StreamingVadMode
	streamConcurrency: number
}

function resolveSpecHotwords(
	spec: QueuedSpecItem,
	suiteGlossaryTerms: readonly string[],
): { hotwords: string[]; hotwordSource: HotwordSource } {
	const custom = spec.hotwordsText
		.split(',')
		.map((x) => x.trim())
		.filter(Boolean)
	const glossary = spec.useSuiteGlossary ? suiteGlossaryTerms : []
	const seen = new Set<string>()
	const merged: string[] = []
	for (const term of [...glossary, ...custom]) {
		const key = term.toLowerCase()
		if (!seen.has(key)) {
			seen.add(key)
			merged.push(term)
		}
	}
	const hotwordSource: HotwordSource =
		glossary.length > 0 && custom.length > 0
			? 'suite_glossary+custom'
			: glossary.length > 0
				? 'suite_glossary'
				: custom.length > 0
					? 'custom'
					: 'none'
	return { hotwords: merged, hotwordSource }
}

export function LiveRunsView({
	datasets,
	providers,
	runs,
	groups,
	umerConfig = DEFAULT_UMER_WEIGHT_CONFIG,
	liveState,
	stage: controlledStage,
	onStageChange,
	initialSelector,
	initialProviderSpec,
	onOpenReplay,
	onOpenCompare,
	onOpenAiEval,
	onRefreshOverview,
	onLaunchStarted,
	onOpenProgress,
}: {
	datasets: readonly DatasetCatalogEntry[]
	providers: readonly ProviderDescriptor[]
	runs: readonly RunSummaryItem[]
	groups: readonly EvalGroupRecord[]
	umerConfig?: UmerWeightConfig
	liveState: LiveExecutionState
	stage?: 'configure' | 'plan'
	onStageChange?: (next: 'configure' | 'plan') => void
	initialSelector?: DatasetRunSelector | null
	initialProviderSpec?: { providerId: string; mode: EvalMode } | null
	onOpenReplay: (runId: string) => void
	onOpenCompare: (baselineRunId: string, candidateRunId: string) => void
	onOpenAiEval: (scope: 'run' | 'group', targetId: string) => void
	onRefreshOverview: () => void
	onLaunchStarted: (pending: {
		datasetId: string
		providerId: string
		mode: EvalMode
		total: number
		groupId?: string | null
		groupName?: string | null
		groupSteps?: GroupStepProgress[]
		previousRunId?: string | null
		previousGroupId?: string | null
	}) => void
	onOpenProgress: () => void
}) {
	const { t, locale } = useI18n()
	const [selector, setSelector] = useState<DatasetRunSelector>(
		() =>
			initialSelector ?? {
				datasetId: datasets[0]?.datasetId ?? 'smoke-v1.0',
				fixtureMode: 'include',
			},
	)
	const [groupName, setGroupName] = useState('')
	const [maxSamplesInput, setMaxSamplesInput] = useState(
		initialSelector?.maxSamples ? String(initialSelector.maxSamples) : '',
	)
	const [selectedSlices, setSelectedSlices] = useState<string[]>(
		() => initialSelector?.slices ?? [],
	)
	const [specs, setSpecs] = useState<QueuedSpecItem[]>(() => {
		if (initialProviderSpec) {
			return [
				{
					id: 'spec-1',
					providerId: initialProviderSpec.providerId,
					mode: initialProviderSpec.mode,
					useSuiteGlossary: false,
					hotwordsText: '',
					vadMode: 'server_vad',
					streamConcurrency: 1,
				},
			]
		}
		const defProv =
			providers.find((p) => p.providerId === 'mock')?.providerId ??
			providers[0]?.providerId ??
			'azure-mai-2.5'
		return [
			{
				id: 'spec-1',
				providerId: defProv,
				mode: 'batch',
				useSuiteGlossary: false,
				hotwordsText: '',
				vadMode: 'server_vad',
				streamConcurrency: 1,
			},
		]
	})
	const [addMode, setAddMode] = useState<EvalMode>('batch')
	const [addProviderId, setAddProviderId] = useState<string>(providers[0]?.providerId ?? 'mock')
	const [internalStage, setInternalStage] = useState<'configure' | 'plan'>('configure')
	const stage = controlledStage ?? internalStage
	const setStage = (next: 'configure' | 'plan') => {
		setInternalStage(next)
		onStageChange?.(next)
	}
	const [launching, setLaunching] = useState(false)
	const [selectedRunIds, setSelectedRunIds] = useState<string[]>([])

	useEffect(() => {
		if (initialSelector) {
			setSelector(initialSelector)
			setSelectedSlices(initialSelector.slices ?? [])
			setMaxSamplesInput(initialSelector.maxSamples ? String(initialSelector.maxSamples) : '')
		}
	}, [initialSelector])

	useEffect(() => {
		if (initialProviderSpec) {
			setSpecs([
				{
					id: `spec-${Date.now()}`,
					providerId: initialProviderSpec.providerId,
					mode: initialProviderSpec.mode,
					useSuiteGlossary: false,
					hotwordsText: '',
					vadMode: 'server_vad',
					streamConcurrency: 1,
				},
			])
		}
	}, [initialProviderSpec])

	useEffect(() => {
		const compatible = filterProvidersForMode(providers, addMode)
		if (compatible.length > 0 && !compatible.some((p) => p.providerId === addProviderId)) {
			setAddProviderId(compatible[0]?.providerId ?? '')
		}
	}, [addMode, providers, addProviderId])

	const effectiveSelector: DatasetRunSelector = useMemo(
		() => ({
			...selector,
			...(selectedSlices.length > 0 ? { slices: selectedSlices } : { slices: undefined }),
			...(maxSamplesInput.trim()
				? { maxSamples: Number.parseInt(maxSamplesInput.trim(), 10) || undefined }
				: { maxSamples: undefined }),
		}),
		[selector, selectedSlices, maxSamplesInput],
	)

	const preview = useDatasetSelectorPreview(effectiveSelector)
	const { startSingleRun, startEvalGroup, createGroupFromRuns } = useRunLauncher()

	const activeDataset = datasets.find((d) => d.datasetId === effectiveSelector.datasetId)
	const autoGroupName = useMemo(
		() =>
			buildDefaultEvalGroupName(
				{
					datasetId: effectiveSelector.datasetId,
					datasetName: activeDataset?.name,
					slices: selectedSlices,
					specs,
					providers,
				},
				locale,
			),
		[activeDataset?.name, effectiveSelector.datasetId, locale, providers, selectedSlices, specs],
	)

	const selectedRunsAutoGroupName = useMemo(() => {
		const selected = selectedRunIds
			.map((id) => runs.find((r) => r.run.runId === id))
			.filter((x): x is RunSummaryItem => Boolean(x))
		return buildDefaultGroupNameFromRuns(selected, datasets, providers, locale)
	}, [datasets, locale, providers, runs, selectedRunIds])

	const availableSlices = activeDataset ? Object.keys(activeDataset.slices).sort() : []
	const sliceOptions: MultiSelectOption[] = availableSlices.map((sl) => ({
		value: sl,
		label: sl,
		description: t('models.detail.runsTable.casesCount', {
			count: activeDataset?.slices[sl] ?? 0,
		}),
	}))
	const modeProviders = filterProvidersForMode(providers, addMode)
	const batchQueuePool = providers.filter(
		(p) => p.capabilities.supportsBatch && p.configured && p.providerId !== 'mock',
	)

	const handleQueueAllBatch = () => {
		const pool =
			batchQueuePool.length > 0
				? batchQueuePool
				: providers.filter((p) => p.capabilities.supportsBatch && p.configured)
		if (pool.length === 0) return
		setSpecs((prev) => {
			const existing = new Set(prev.map((x) => `${x.providerId}:${x.mode}`))
			const additions = pool
				.filter((p) => !existing.has(`${p.providerId}:batch`))
				.map((p, idx) => ({
					id: `spec-batch-${Date.now()}-${idx}`,
					providerId: p.providerId,
					mode: 'batch' as EvalMode,
					useSuiteGlossary: false,
					hotwordsText: '',
					vadMode: 'server_vad' as StreamingVadMode,
					streamConcurrency: 1,
				}))
			return additions.length > 0 ? [...prev, ...additions] : prev
		})
	}

	const handleAddSpec = () => {
		if (!addProviderId) return
		setSpecs((prev) => [
			...prev,
			{
				id: `spec-${Date.now()}`,
				providerId: addProviderId,
				mode: addMode,
				useSuiteGlossary: false,
				hotwordsText: '',
				vadMode: 'server_vad',
				streamConcurrency: 1,
			},
		])
	}

	const handleAddVocabAbPair = () => {
		if (!addProviderId) return
		const now = Date.now()
		setSpecs((prev) => [
			...prev,
			{
				id: `spec-base-${now}`,
				providerId: addProviderId,
				mode: addMode,
				useSuiteGlossary: false,
				hotwordsText: '',
				vadMode: 'server_vad',
				streamConcurrency: 1,
			},
			{
				id: `spec-vocab-${now + 1}`,
				providerId: addProviderId,
				mode: addMode,
				useSuiteGlossary: true,
				hotwordsText: '',
				vadMode: 'server_vad',
				streamConcurrency: 1,
			},
		])
	}

	const handleLaunch = async () => {
		if (specs.length === 0) {
			toast.danger(t('runs.builder.toast.noSpecs'))
			return
		}
		setLaunching(true)
		const previousRunId = liveState.lastRunId
		const previousGroupId = liveState.lastGroupId
		const suiteGlossaryTerms = activeDataset?.glossary?.terms ?? []
		try {
			if (specs.length === 1) {
				const s = specs[0]
				if (!s) return
				const { hotwords: hw, hotwordSource } = resolveSpecHotwords(s, suiteGlossaryTerms)
				const invokeConfig = {
					...(hw.length > 0 ? { hotwords: hw, hotwordSource } : {}),
					...(s.mode === 'streaming'
						? { vadMode: s.vadMode, concurrency: s.streamConcurrency }
						: {}),
				}
				const res = await startSingleRun({
					providerId: s.providerId,
					mode: s.mode,
					selector: effectiveSelector,
					invokeConfig: Object.keys(invokeConfig).length > 0 ? invokeConfig : undefined,
				})
				toast.success(t('runs.builder.toast.launchedSingle', { count: res.matchedCount }))
				setInternalStage('configure')
				onLaunchStarted({
					datasetId: effectiveSelector.datasetId,
					providerId: s.providerId,
					mode: s.mode,
					total: res.matchedCount,
					previousRunId,
					previousGroupId,
				})
			} else {
				const res = await startEvalGroup({
					name: groupName.trim() || autoGroupName,
					selector: effectiveSelector,
					specs: specs.map((s) => {
						const { hotwords: hw, hotwordSource } = resolveSpecHotwords(s, suiteGlossaryTerms)
						const cfg = {
							...(hw.length > 0 ? { hotwords: hw, hotwordSource } : {}),
							...(s.mode === 'streaming'
								? { vadMode: s.vadMode, concurrency: s.streamConcurrency }
								: {}),
						}
						return {
							providerId: s.providerId,
							mode: s.mode,
							...(Object.keys(cfg).length > 0 ? { invokeConfig: cfg } : {}),
						}
					}),
				})
				toast.success(
					t('runs.builder.toast.launchedGroup', {
						name: res.group.name,
						count: res.matchedCount,
					}),
				)
				setInternalStage('configure')
				onLaunchStarted({
					datasetId: effectiveSelector.datasetId,
					providerId: specs[0]?.providerId ?? '',
					mode: specs[0]?.mode ?? 'batch',
					total: res.matchedCount,
					groupId: res.group.groupId,
					groupName: res.group.name,
					previousRunId,
					previousGroupId,
					groupSteps: specs.map((s, stepIndex) => ({
						stepIndex,
						providerId: s.providerId,
						mode: s.mode,
						status: 'pending',
						runId: null,
						completed: 0,
						total: res.matchedCount,
					})),
				})
			}
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setLaunching(false)
		}
	}

	const handleGroupExisting = async () => {
		if (selectedRunIds.length < 2) {
			toast.danger(t('runs.builder.toast.selectTwoRuns'))
			return
		}
		try {
			const res = await createGroupFromRuns({
				name: groupName.trim() || selectedRunsAutoGroupName,
				runIds: selectedRunIds,
			})
			toast.success(t('runs.builder.toast.createdGroup', { name: res.group.name }))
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
			header: '',
			width: '36px',
			sortable: false,
			accessor: (r) => (
				<Checkbox
					aria-label={t('runs.builder.selectRunAria', { runId: r.run.runId })}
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
			id: 'run',
			header: t('runs.builder.colRun'),
			accessor: (r) => (
				<RunBadge
					runId={r.run.runId}
					providerId={r.run.providerId}
					startedAt={r.run.startedAt}
					showTime
					onClick={() => onOpenReplay(r.run.runId)}
				/>
			),
			sortValue: (r) => r.run.startedAt,
		},
		{
			id: 'model',
			header: t('runs.builder.colModelSuite'),
			wrap: true,
			accessor: (r) => (
				<div className="space-y-1">
					<div className="flex flex-wrap items-center gap-2">
						<ModelChip providerId={r.run.providerId} size="md" wrap />
						<InfoBadge
							tone={r.run.mode === 'streaming' ? 'info' : 'neutral'}
							variant="soft"
							tooltip={describeModeTooltip(r.run.mode, locale)}
						>
							{formatEvalModeLabel(r.run.mode, locale)}
						</InfoBadge>
						<ModelParamsBadge run={r.run} />
						<VocabBadge run={r.run} vocab={r.vocab} showBaseline />
						<RunHealthBadge health={classifyRunHealth(r.run, r.overall)} />
					</div>
					<div className="flex flex-wrap items-center gap-2 text-basalt-xs text-basalt-muted-foreground">
						<SuiteChip datasetId={r.run.datasetId} size="sm" wrap />
						<span className="shrink-0 tabular-nums">
							· {t('models.detail.runsTable.casesCount', { count: r.run.selectedSampleCount })}
						</span>
					</div>
				</div>
			),
		},
		{
			id: 'mer',
			header: t('runs.builder.colUnifiedMer'),
			textAlign: 'end',
			wrap: true,
			accessor: (r) => {
				const ev = evaluateRunUmer(r, umerConfig)
				const cer = r.overall?.extMetrics?.criticalErrorRate
				return (
					<div className="flex flex-col items-end gap-1">
						{ev.umer.status === 'missing_dimension' && ev.umer.value === null ? (
							<>
								<InfoBadge tone="warning" variant="soft" dot>
									{t('leaderboard.axes.missingSemBadge')}
								</InfoBadge>
								{ev.umer.provisionalEstimate !== null ? (
									<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
										{t('leaderboard.axes.provisionalPrefix', {
											pct: (ev.umer.provisionalEstimate * 100).toFixed(2),
										})}
									</span>
								) : null}
							</>
						) : (
							<>
								<MerBadge rate={ev.umer.value} prefix={ev.semMer !== null ? 'Uni' : 'Rule'} />
								<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
									{ev.semMer !== null
										? `Rule ${ev.ruleMer !== null ? `${(ev.ruleMer * 100).toFixed(1)}%` : '—'} · Sem ${(ev.semMer * 100).toFixed(1)}%${cer !== undefined && cer !== null ? ` · CER ${(cer * 100).toFixed(1)}%` : ''}`
										: `Fmt ${r.overall?.fmtMer !== null && r.overall?.fmtMer !== undefined ? `${(r.overall.fmtMer * 100).toFixed(2)}%` : 'N/A'}`}
								</span>
							</>
						)}
					</div>
				)
			},
		},
		{
			id: 'actions',
			header: t('models.catalog.table.colActions'),
			sortable: false,
			wrap: true,
			textAlign: 'end',
			accessor: (r) => (
				<div className="flex flex-wrap items-center justify-end gap-1">
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="shrink-0 whitespace-nowrap"
						onClick={() => onOpenReplay(r.run.runId)}
					>
						{t('models.detail.runsTable.details')}
					</Button>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="shrink-0 whitespace-nowrap"
						onClick={() => onOpenAiEval('run', r.run.runId)}
					>
						{t('runs.builder.aiJudge')}
					</Button>
				</div>
			),
		},
	]

	const activeGlossaryTerms = useMemo(
		() => activeDataset?.glossary?.terms ?? [],
		[activeDataset?.glossary?.terms],
	)
	const executionPlan = useMemo(() => {
		if (!preview) return null
		return buildEvalExecutionPlan(
			{
				suiteId: effectiveSelector.datasetId,
				suiteName: activeDataset?.name ?? effectiveSelector.datasetId,
				groupName: groupName.trim() || autoGroupName,
				preview,
				specs: specs.map((s) => {
					const { hotwords, hotwordSource } = resolveSpecHotwords(s, activeGlossaryTerms)
					return {
						id: s.id,
						providerId: s.providerId,
						mode: s.mode,
						hotwords,
						hotwordSource,
					}
				}),
				providers,
				runs,
			},
			locale,
		)
	}, [
		activeDataset?.name,
		activeGlossaryTerms,
		autoGroupName,
		effectiveSelector.datasetId,
		groupName,
		locale,
		preview,
		providers,
		runs,
		specs,
	])

	if (stage === 'plan') {
		if (!executionPlan) {
			return <ExecutionPlanSkeleton />
		}
		return (
			<RunPlanReview
				plan={executionPlan}
				launching={launching}
				activeRunLocked={Boolean(liveState.activeRunId)}
				onBack={() => setStage('configure')}
				onConfirm={() => {
					void handleLaunch()
				}}
				onOpenReplay={onOpenReplay}
			/>
		)
	}

	const showLiveCard =
		liveState.phase === 'running' || liveState.phase === 'starting' || liveState.feed.length > 0

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title={t('runs.builder.title')}
				description={t('runs.builder.description')}
			/>

			<div className="grid grid-cols-1 items-start gap-basalt-layout 2xl:grid-cols-12">
				<LayerCard className="2xl:col-span-4">
					<LayerCard.Header divided>
						<LayerCard.Title>{t('runs.builder.newRun')}</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4">
						<div className="space-y-3">
							<Field label={t('runs.builder.suite')}>
								<Select
									value={effectiveSelector.datasetId}
									onValueChange={(datasetId) => {
										setSelector((p) => ({ ...p, datasetId }))
										setSelectedSlices([])
									}}
								>
									<SelectTrigger className="[&>span]:truncate">
										<SelectValue placeholder={t('runs.builder.suite')} />
									</SelectTrigger>
									<SelectContent>
										{datasets.map((d) => (
											<SelectItem key={d.datasetId} value={d.datasetId}>
												<SuiteLabel datasetId={d.datasetId} dataset={d} size="sm" showCount />
											</SelectItem>
										))}
									</SelectContent>
								</Select>
								{activeDataset?.description?.trim() ? (
									<p className="mt-2 line-clamp-2 text-basalt-xs leading-relaxed text-basalt-muted-foreground">
										{activeDataset.description.trim()}
									</p>
								) : null}
							</Field>
							<Field
								label={
									<span className="flex w-full items-center justify-between gap-2">
										<span>{t('runs.builder.slices')}</span>
										{selectedSlices.length > 0 ? (
											<Button
												type="button"
												size="sm"
												variant="ghost"
												className="h-auto px-2 py-0 text-basalt-xs"
												onClick={() => setSelectedSlices([])}
											>
												{t('common.clear')}
											</Button>
										) : null}
									</span>
								}
								required={false}
							>
								<MultiSelect
									label={t('runs.builder.slices')}
									options={sliceOptions}
									value={selectedSlices}
									onValueChange={setSelectedSlices}
									placeholder={t('runs.builder.allSlices')}
									searchPlaceholder={t('runs.builder.searchSlices')}
									emptyLabel={t('runs.builder.noSlicesFound')}
									formatSelectionCount={(count) =>
										t(
											count === 1
												? 'runs.builder.slicesSelectedOne'
												: 'runs.builder.slicesSelectedMany',
											{ count },
										)
									}
								/>
							</Field>
						</div>

						<div className="grid grid-cols-2 gap-3">
							<Field label={t('runs.builder.limit')} required={false}>
								<Input
									value={maxSamplesInput}
									onChange={(e) => setMaxSamplesInput(e.target.value)}
									placeholder={t('runs.builder.limitAllPlaceholder')}
								/>
							</Field>
							<Field label={t('runs.builder.mfaOnly')}>
								<div className="flex h-basalt-control items-center justify-between rounded-basalt-md border border-basalt-border/70 px-3">
									<span className="text-basalt-md">{t('runs.builder.aligned')}</span>
									<Switch
										checked={Boolean(effectiveSelector.requireWordAlignments)}
										onCheckedChange={(v) =>
											setSelector((p) => ({ ...p, requireWordAlignments: v }))
										}
									/>
								</div>
							</Field>
						</div>

						{preview ? (
							<div className="flex flex-wrap items-center gap-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 px-3 py-2">
								<InfoBadge
									tone="info"
									variant="soft"
									className="tabular-nums"
									tooltip={t('runs.builder.matchedCasesTooltip')}
								>
									{t('models.detail.runsTable.casesCount', { count: preview.matchedCount })}
								</InfoBadge>
								<MetricPill
									value={formatDurationCompact(preview.totalDurationMs)}
									tooltip={t('runs.builder.totalDurationTooltip')}
								/>
								<InfoBadge
									tone="success"
									variant="soft"
									className="tabular-nums"
									tooltip={describeMfaTooltip(preview.mfaAlignedCount, locale)}
								>
									{t('runs.builder.mfaCount', { count: preview.mfaAlignedCount })}
								</InfoBadge>
								{executionPlan ? (
									<MetricPill
										value={`${formatEstimatedDuration(executionPlan.totalEstimatedWallMs)} · ${formatEstimatedCost(executionPlan.totalEstimatedCostUsd)}`}
										tooltip={t('runs.builder.estimateTooltip')}
									/>
								) : null}
							</div>
						) : null}

						<div className="space-y-3 border-t border-basalt-border/60 pt-3">
							<div className="flex items-center justify-between gap-2">
								<span className="text-basalt-base font-medium">{t('runs.builder.models')}</span>
								<div className="flex items-center gap-2">
									<Button type="button" size="sm" variant="ghost" onClick={handleQueueAllBatch}>
										{t('runs.builder.allBatch')}
									</Button>
									<InfoBadge
										tone={specs.length > 1 ? 'info' : 'neutral'}
										variant="soft"
										tooltip={
											specs.length > 1
												? t('runs.builder.groupTooltip', { count: specs.length })
												: t('runs.builder.singleTooltip')
										}
									>
										{specs.length > 1
											? t('runs.builder.groupBadge', { count: specs.length })
											: t('runs.builder.singleBadge')}
									</InfoBadge>
								</div>
							</div>
							{specs.length > 1 ? (
								<Field label={t('runs.builder.groupName')}>
									<Input
										value={groupName}
										onChange={(e) => setGroupName(e.target.value)}
										placeholder={autoGroupName}
									/>
								</Field>
							) : null}
							{specs.map((spec, idx) => (
								<div
									key={spec.id}
									className="flex flex-col gap-2 rounded-basalt-md border border-basalt-border/70 p-3"
								>
									<div className="flex items-center justify-between gap-2">
										<div className="flex min-w-0 items-center gap-2">
											<CountPill
												count={`#${idx + 1}`}
												tooltip={t('runs.builder.queueOrderTooltip')}
											/>
											<ModelChip providerId={spec.providerId} size="md" />
											<InfoBadge
												tone={spec.mode === 'streaming' ? 'info' : 'neutral'}
												variant="soft"
												tooltip={describeModeTooltip(spec.mode, locale)}
											>
												{formatEvalModeLabel(spec.mode, locale)}
											</InfoBadge>
										</div>
										<Button
											type="button"
											size="icon-sm"
											variant="ghost"
											aria-label={t('runs.builder.removeSpecAria', {
												providerId: spec.providerId,
											})}
											onClick={() => setSpecs((prev) => prev.filter((x) => x.id !== spec.id))}
										>
											<Trash2 className="size-3.5" />
										</Button>
									</div>
									{spec.mode === 'streaming' ? (
										<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
											<Select
												value={spec.vadMode}
												onValueChange={(v) =>
													setSpecs((prev) =>
														prev.map((x) =>
															x.id === spec.id ? { ...x, vadMode: v as StreamingVadMode } : x,
														),
													)
												}
											>
												<SelectTrigger
													size="sm"
													className="[&>span]:truncate"
													aria-label={t('runs.builder.vadModeAria', {
														providerId: spec.providerId,
													})}
												>
													<SelectValue />
												</SelectTrigger>
												<SelectContent>
													<SelectItem value="server_vad">{t('runs.builder.serverVad')}</SelectItem>
													<SelectItem value="client_rms">{t('runs.builder.clientRms')}</SelectItem>
												</SelectContent>
											</Select>
											<Select
												value={String(spec.streamConcurrency)}
												onValueChange={(v) =>
													setSpecs((prev) =>
														prev.map((x) =>
															x.id === spec.id
																? { ...x, streamConcurrency: Number.parseInt(v, 10) || 1 }
																: x,
														),
													)
												}
											>
												<SelectTrigger
													size="sm"
													className="[&>span]:truncate"
													aria-label={t('runs.builder.concurrencyAria', {
														providerId: spec.providerId,
													})}
												>
													<SelectValue />
												</SelectTrigger>
												<SelectContent>
													<SelectItem value="1">{t('runs.builder.conc1x')}</SelectItem>
													<SelectItem value="2">{t('runs.builder.conc2x')}</SelectItem>
													<SelectItem value="4">{t('runs.builder.conc4x')}</SelectItem>
												</SelectContent>
											</Select>
										</div>
									) : null}
									{(() => {
										const specProvider = providers.find((p) => p.providerId === spec.providerId)
										const supportsVocab =
											specProvider?.capabilities.supportsContextualBiasing ?? true
										const capLabel = specProvider?.capabilities.hotwordLimitLabel
										return (
											<div className="space-y-2">
												{activeGlossaryTerms.length > 0 ? (
													<div className="flex items-center justify-between gap-2 rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/50 px-3 py-2">
														<div className="min-w-0">
															<div className="flex items-center gap-2">
																<BookOpen className="size-3.5 shrink-0 text-basalt-tag-violet-foreground" />
																<span className="text-basalt-xs font-medium text-basalt-foreground whitespace-nowrap">
																	{t('runs.builder.useSuiteGlossary', {
																		count: activeGlossaryTerms.length,
																	})}
																</span>
															</div>
															{capLabel ? (
																<div className="pl-5 text-basalt-xs text-basalt-muted-foreground">
																	{supportsVocab ? capLabel : t('runs.builder.glossaryUnsupported')}
																</div>
															) : null}
														</div>
														<Switch
															className="shrink-0"
															aria-label={t('runs.builder.useGlossaryAria', {
																providerId: spec.providerId,
															})}
															checked={supportsVocab && spec.useSuiteGlossary}
															disabled={!supportsVocab}
															onCheckedChange={(checked) =>
																setSpecs((prev) =>
																	prev.map((x) =>
																		x.id === spec.id ? { ...x, useSuiteGlossary: checked } : x,
																	),
																)
															}
														/>
													</div>
												) : null}
												<Input
													value={spec.hotwordsText}
													disabled={!supportsVocab}
													onChange={(e) =>
														setSpecs((prev) =>
															prev.map((x) =>
																x.id === spec.id ? { ...x, hotwordsText: e.target.value } : x,
															),
														)
													}
													placeholder={
														!supportsVocab
															? t('runs.builder.hotwordsUnsupportedPlaceholder')
															: activeGlossaryTerms.length > 0 && spec.useSuiteGlossary
																? t('runs.builder.hotwordsExtraPlaceholder')
																: capLabel
																	? t('runs.builder.hotwordsPlaceholderWithLimit', {
																			limit: capLabel,
																		})
																	: t('runs.builder.hotwordsPlaceholder')
													}
												/>
											</div>
										)
									})()}
								</div>
							))}
							<div className="space-y-2">
								<div className="flex items-center gap-2">
									<Select value={addMode} onValueChange={(v) => setAddMode(v as EvalMode)}>
										<SelectTrigger className="w-24 shrink-0 [&>span]:truncate">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="batch">Batch</SelectItem>
											<SelectItem value="streaming">{t('runs.builder.streamShort')}</SelectItem>
										</SelectContent>
									</Select>
									<Select value={addProviderId} onValueChange={setAddProviderId}>
										<SelectTrigger className="min-w-0 flex-1 [&>span]:truncate">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											{modeProviders.map((p) => (
												<SelectItem key={p.providerId} value={p.providerId}>
													<ModelLabel providerId={p.providerId} size="sm" />
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</div>
								<div className="flex items-center gap-2">
									<Button
										type="button"
										size="sm"
										variant="secondary"
										className="flex-1 whitespace-nowrap"
										onClick={handleAddSpec}
									>
										<Plus className="mr-1 size-3.5" />
										{t('runs.builder.addTarget')}
									</Button>
									{activeGlossaryTerms.length > 0 &&
									providers.find((p) => p.providerId === addProviderId)?.capabilities
										.supportsContextualBiasing ? (
										<Button
											type="button"
											size="sm"
											variant="outline"
											className="flex-1 whitespace-nowrap"
											onClick={handleAddVocabAbPair}
										>
											<BookOpen className="mr-1 size-3.5" />
											{t('runs.builder.addVocabAbPair')}
										</Button>
									) : null}
								</div>
							</div>
						</div>

						<Button
							type="button"
							className="w-full"
							disabled={launching || !preview?.matchedCount || specs.length === 0}
							onClick={() => setStage('plan')}
						>
							<Play className="mr-1 size-4" />
							{specs.length > 1
								? t('runs.builder.reviewGroupPlan', { count: specs.length })
								: t('runs.builder.reviewPlan')}
						</Button>
					</LayerCard.Body>
				</LayerCard>

				<div className="space-y-basalt-layout 2xl:col-span-8">
					{showLiveCard ? (
						<LayerCard>
							<LayerCard.Header divided>
								<div className="flex items-center gap-2">
									<LayerCard.Title>{t('runs.builder.liveProgress')}</LayerCard.Title>
									<InfoBadge
										tone={
											lagHealth === 'saturated'
												? 'danger'
												: lagHealth === 'healthy'
													? 'success'
													: 'neutral'
										}
										variant="soft"
										dot
										className="shrink-0 tabular-nums"
										tooltip={describeLoopLagTooltip(lagHealth, liveState.loopLagP99Ms, locale)}
									>
										{t('runs.builder.lagP99')}{' '}
										{liveState.loopLagP99Ms !== null
											? `${liveState.loopLagP99Ms.toFixed(1)}ms`
											: t('runs.builder.idle')}
									</InfoBadge>
								</div>
								<Button type="button" size="sm" variant="secondary" onClick={onOpenProgress}>
									<Activity className="mr-1 size-3.5" />
									{t('runs.builder.openProgressPage')}
								</Button>
							</LayerCard.Header>
							<LayerCard.Body className="space-y-3">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex flex-wrap items-center gap-2 text-basalt-md font-medium">
										{liveState.activeRunId ? (
											<>
												{liveState.activeGroupName ? (
													<span>{liveState.activeGroupName} ·</span>
												) : null}
												{liveState.providerId ? (
													<ModelChip providerId={liveState.providerId} size="md" />
												) : null}
												{liveState.mode ? (
													<span className="text-basalt-sm text-basalt-muted-foreground">
														({liveState.mode})
													</span>
												) : null}
											</>
										) : liveState.phase === 'failed' ? (
											t('runs.builder.failed')
										) : (
											t('runs.builder.completed')
										)}
									</div>
									{liveState.total > 0 ? (
										<InfoBadge
											tone="info"
											variant="soft"
											className="tabular-nums"
											tooltip={t('runs.builder.liveProgressTooltip')}
										>
											{liveState.completed} / {liveState.total} ({progressPct}%)
										</InfoBadge>
									) : null}
								</div>
								<Progress value={progressPct} />
							</LayerCard.Body>
						</LayerCard>
					) : null}

					<LayerCard>
						<LayerCard.Header divided>
							<div className="flex items-center gap-2">
								<LayerCard.Title>{t('runs.builder.runsTitle')}</LayerCard.Title>
								<CountPill count={runs.length} />
							</div>
							<Button
								type="button"
								size="sm"
								variant="secondary"
								disabled={selectedRunIds.length < 2}
								title={
									selectedRunIds.length >= 2
										? t('runs.builder.createGroupAutoTitle', {
												name: groupName.trim() || selectedRunsAutoGroupName,
											})
										: undefined
								}
								onClick={handleGroupExisting}
							>
								{t('runs.builder.createGroup', { count: selectedRunIds.length })}
							</Button>
						</LayerCard.Header>
						<DataTable
							edge="attached"
							data={[...runs]}
							columns={runColumns}
							pageSize={runs.length > 8 ? 8 : undefined}
							density="compact"
							getRowId={(r) => r.run.runId}
							aria-label={t('runs.builder.runsTableAria')}
						/>
					</LayerCard>

					{groups.length > 0 ? (
						<LayerCard>
							<LayerCard.Header divided>
								<div className="flex items-center gap-2">
									<LayerCard.Title>{t('runs.builder.groupsTitle')}</LayerCard.Title>
									<CountPill count={groups.length} />
								</div>
							</LayerCard.Header>
							<LayerCard.Body className="space-y-3">
								{groups.map((grp) => (
									<div
										key={grp.groupId}
										className="flex flex-wrap items-center justify-between gap-3 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4"
									>
										<div className="min-w-0 space-y-2">
											<div className="flex flex-wrap items-center gap-2">
												<span className="truncate text-basalt-base font-semibold">{grp.name}</span>
												<InfoBadge
													tone={getRunStatusTone(grp.status)}
													variant="soft"
													dot
													tooltip={describeCallStatusTooltip(grp.status, locale)}
												>
													{formatRunStatusLabel(grp.status, locale)}
												</InfoBadge>
												<span className="text-basalt-sm text-basalt-muted-foreground tabular-nums">
													{formatRunTimestamp(grp.createdAt)}
												</span>
											</div>
											<div className="flex flex-wrap items-center gap-2">
												<SuiteChip datasetId={grp.datasetId} size="sm" />
												{grp.runIds.map((rid) => (
													<RunBadge key={rid} runId={rid} onClick={() => onOpenReplay(rid)} />
												))}
											</div>
										</div>
										<div className="flex shrink-0 items-center gap-2">
											{grp.runIds.length >= 2 && grp.runIds[0] && grp.runIds[1] ? (
												<Button
													type="button"
													size="sm"
													variant="outline"
													onClick={() => {
														if (grp.runIds[0] && grp.runIds[1]) {
															onOpenCompare(grp.runIds[0], grp.runIds[1])
														}
													}}
												>
													{t('runs.builder.compare')}
												</Button>
											) : null}
											<Button
												type="button"
												size="sm"
												variant="secondary"
												onClick={() => onOpenAiEval('group', grp.groupId)}
											>
												{t('runs.builder.aiJudge')}
											</Button>
										</div>
									</div>
								))}
							</LayerCard.Body>
						</LayerCard>
					) : null}
				</div>
			</div>
		</div>
	)
}
