import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Empty } from '@nocoo/basalt/components/empty'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { Progress } from '@nocoo/basalt/components/progress'
import { Switch } from '@nocoo/basalt/components/switch'
import { toast } from '@nocoo/basalt/components/toast'
import { Play, RefreshCw, Sparkles } from '@nocoo/basalt/icons'
import type {
	TtsDatasetCatalogEntry,
	TtsMode,
	TtsProviderDescriptor,
	TtsRunSelector,
	TtsRunSummaryItem,
} from '@speedo/shared'
import { useEffect, useId, useMemo, useState } from 'react'
import { CountPill } from '../components/MetricBadges.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { VendorLogo } from '../components/VendorLogo.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import {
	useTtsDatasetDetail,
	useTtsRunActions,
	useTtsSelectorPreview,
} from '../services/use-tts-hooks.ts'
import { resolveModelIdentity } from '../viewmodels/model-identity.state.ts'
import { computeTtsAutoScore } from '../viewmodels/tts-leaderboard.state.ts'
import type { TtsLiveState } from '../viewmodels/tts-runs.state.ts'

export function TtsRunsView({
	datasets,
	providers,
	runs,
	excludedRunIds,
	liveState,
	initialDatasetId,
	initialProviderSpec,
	onOpenRunDetail,
	onRefreshOverview,
}: {
	datasets: readonly TtsDatasetCatalogEntry[]
	providers: readonly TtsProviderDescriptor[]
	runs: readonly TtsRunSummaryItem[]
	excludedRunIds: readonly string[]
	liveState: TtsLiveState
	initialDatasetId?: string
	initialProviderSpec?: { providerId: string; voiceId?: string } | null
	onOpenRunDetail: (runId: string) => void
	onRefreshOverview: () => void
}) {
	const dualSttId = useId()
	const skipSttId = useId()
	const { t } = useI18n()
	const { launchRun, rescoreRun, rescoreAll, triggerAudioJudge, setExcluded } = useTtsRunActions()

	const [datasetId, setDatasetId] = useState(
		initialDatasetId && datasets.some((d) => d.datasetId === initialDatasetId)
			? initialDatasetId
			: (datasets[0]?.datasetId ?? ''),
	)
	const [selectedSlices, setSelectedSlices] = useState<string[]>([])
	const [selectedLanguages, setSelectedLanguages] = useState<string[]>([])
	const [maxSamplesText, setMaxSamplesText] = useState('')
	const [providerId, setProviderId] = useState(() => {
		if (initialProviderSpec?.providerId) return initialProviderSpec.providerId
		const mock = providers.find((p) => p.providerId === 'mock-tts')
		return (
			mock?.providerId ??
			providers.find((p) => p.configured)?.providerId ??
			providers[0]?.providerId ??
			''
		)
	})
	const selectedProvider = useMemo(
		() => providers.find((p) => p.providerId === providerId),
		[providers, providerId],
	)
	const [voiceId, setVoiceId] = useState(
		() => initialProviderSpec?.voiceId ?? selectedProvider?.voices[0]?.voiceId ?? '',
	)
	const [mode, setMode] = useState<TtsMode>('sync')
	const [repeatCount, setRepeatCount] = useState(1)
	const [dualStt, setDualStt] = useState(false)
	const [skipStt, setSkipStt] = useState(false)
	const [launching, setLaunching] = useState(false)
	const [busyRunId, setBusyRunId] = useState<string | null>(null)
	const [rescoringAll, setRescoringAll] = useState(false)

	useEffect(() => {
		if (initialDatasetId && datasets.some((d) => d.datasetId === initialDatasetId)) {
			setDatasetId(initialDatasetId)
		}
	}, [datasets, initialDatasetId])

	useEffect(() => {
		if (initialProviderSpec?.providerId) {
			setProviderId(initialProviderSpec.providerId)
			if (initialProviderSpec.voiceId) setVoiceId(initialProviderSpec.voiceId)
		}
	}, [initialProviderSpec])

	useEffect(() => {
		const voices = selectedProvider?.voices ?? []
		if (voices.length > 0 && !voices.some((v) => v.voiceId === voiceId)) {
			setVoiceId(voices[0]?.voiceId ?? '')
		}
		if (
			selectedProvider &&
			!selectedProvider.capabilities.supportsSync &&
			selectedProvider.capabilities.supportsAsyncLongform
		) {
			setMode('async_longform')
		}
	}, [selectedProvider, voiceId])

	const { detail: dsDetail } = useTtsDatasetDetail(datasetId)
	const selector = useMemo<TtsRunSelector | null>(() => {
		if (!datasetId) return null
		const parsedMax = Number.parseInt(maxSamplesText.trim(), 10)
		return {
			datasetId,
			...(selectedSlices.length > 0 ? { slices: selectedSlices } : {}),
			...(selectedLanguages.length > 0 ? { languages: selectedLanguages } : {}),
			...(Number.isFinite(parsedMax) && parsedMax > 0 ? { maxSamples: parsedMax } : {}),
		}
	}, [datasetId, selectedSlices, selectedLanguages, maxSamplesText])
	const preview = useTtsSelectorPreview(selector)

	const excludedSet = useMemo(() => new Set(excludedRunIds), [excludedRunIds])

	const toggleChip = (list: string[], value: string, setter: (next: string[]) => void) => {
		setter(list.includes(value) ? list.filter((x) => x !== value) : [...list, value])
	}

	const handleLaunch = async () => {
		if (!selector || !providerId || !voiceId) return
		setLaunching(true)
		try {
			const res = await launchRun({
				providerId,
				voiceId,
				mode,
				selector,
				repeatCount,
				dualStt,
				skipStt,
			})
			toast.success(
				t('tts.runs.launchedToast', {
					count: res.totalTasks,
					provider: providerId,
				}),
			)
			onRefreshOverview()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setLaunching(false)
		}
	}

	const handleRescoreAll = async () => {
		setRescoringAll(true)
		try {
			const res = await rescoreAll()
			toast.success(t('tts.runs.rescoredToast', { count: res.rescoredCount }))
			onRefreshOverview()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setRescoringAll(false)
		}
	}

	const handleRescoreSingle = async (runId: string) => {
		setBusyRunId(runId)
		try {
			await rescoreRun(runId)
			toast.success(t('tts.runs.rescoredToast', { count: 1 }))
			onRefreshOverview()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setBusyRunId(null)
		}
	}

	const handleAudioJudge = async (runId: string) => {
		setBusyRunId(runId)
		try {
			const res = await triggerAudioJudge(runId)
			toast.success(t('tts.runs.judgedToast', { count: res.judgedCount }))
			onRefreshOverview()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setBusyRunId(null)
		}
	}

	const handleToggleExclude = async (runId: string, excluded: boolean) => {
		setBusyRunId(runId)
		try {
			await setExcluded(runId, excluded)
			toast.success(excluded ? t('common.runExcludedToast') : t('common.runRestoredToast'))
			onRefreshOverview()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setBusyRunId(null)
		}
	}

	const columns: DataTableColumn<TtsRunSummaryItem>[] = [
		{
			id: 'model',
			header: t('tts.col.modelVoice'),
			accessor: (item) => {
				const id = resolveModelIdentity(item.run.providerId, providers as never[])
				return (
					<div className="flex items-center gap-2">
						<VendorLogo vendorId={id.vendorId} vendorName={id.vendorName} size={18} />
						<div className="min-w-0">
							<div className="truncate font-medium text-basalt-foreground">{id.canonicalName}</div>
							<div className="truncate font-basalt-mono text-basalt-xs text-basalt-muted-foreground">
								{item.run.voiceId} · {item.run.mode}
							</div>
						</div>
					</div>
				)
			},
			sortValue: (item) => item.run.providerId,
		},
		{
			id: 'dataset',
			header: t('tts.col.suite'),
			accessor: (item) => (
				<div className="max-w-[160px] space-y-0.5">
					<div className="truncate font-basalt-mono text-xs">{item.run.datasetId}</div>
					<div className="text-[11px] text-basalt-muted-foreground tabular-nums">
						{item.run.selectedSampleCount} × {item.run.repeatCount}
					</div>
				</div>
			),
			sortValue: (item) => item.run.datasetId,
		},
		{
			id: 'autoScore',
			header: t('tts.col.autoScore'),
			textAlign: 'end',
			accessor: (item) => {
				const score = computeTtsAutoScore(item.overall)
				return (
					<span className="font-basalt-mono font-semibold tabular-nums">
						{score !== null ? score.toFixed(1) : 'N/A'}
					</span>
				)
			},
			sortValue: (item) => computeTtsAutoScore(item.overall) ?? -1,
		},
		{
			id: 'lufs',
			header: 'LUFS',
			textAlign: 'end',
			accessor: (item) => (
				<span className="font-basalt-mono text-xs tabular-nums">
					{item.overall?.lufsMean !== null && item.overall?.lufsMean !== undefined
						? `${item.overall.lufsMean.toFixed(1)} ± ${(item.overall.lufsStdLu ?? 0).toFixed(1)}`
						: 'N/A'}
				</span>
			),
			sortValue: (item) => item.overall?.lufsMean ?? -99,
		},
		{
			id: 'mer',
			header: 'STT MER',
			textAlign: 'end',
			accessor: (item) => (
				<span className="font-basalt-mono text-xs tabular-nums">
					{item.overall?.sttNormMer !== null && item.overall?.sttNormMer !== undefined
						? `${(item.overall.sttNormMer * 100).toFixed(2)}%`
						: 'N/A'}
				</span>
			),
			sortValue: (item) => item.overall?.sttNormMer ?? 99,
		},
		{
			id: 'human',
			header: t('tts.col.humanMos'),
			textAlign: 'end',
			accessor: (item) => (
				<span className="font-basalt-mono text-xs tabular-nums">
					{item.overall?.humanMosMean !== null && item.overall?.humanMosMean !== undefined
						? `${item.overall.humanMosMean.toFixed(2)} (${item.overall.humanRatedCount})`
						: '—'}
				</span>
			),
			sortValue: (item) => item.overall?.humanMosMean ?? -1,
		},
		{
			id: 'status',
			header: t('tts.col.status'),
			accessor: (item) => (
				<div className="flex items-center gap-1.5">
					<Badge
						tone={
							item.run.status === 'completed'
								? 'success'
								: item.run.status === 'failed'
									? 'danger'
									: 'info'
						}
						variant="soft"
					>
						{item.run.status}
					</Badge>
					{excludedSet.has(item.run.runId) ? (
						<Badge tone="warning" variant="outline">
							{t('tts.runs.excludedBadge')}
						</Badge>
					) : null}
				</div>
			),
		},
		{
			id: 'actions',
			header: '',
			sortable: false,
			textAlign: 'end',
			accessor: (item) => {
				const busy = busyRunId === item.run.runId
				const excluded = excludedSet.has(item.run.runId)
				return (
					<div className="flex min-w-[140px] flex-wrap items-center justify-end gap-1">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => onOpenRunDetail(item.run.runId)}
						>
							{t('tts.runs.openBtn')}
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							disabled={busy}
							onClick={() => void handleRescoreSingle(item.run.runId)}
						>
							{t('tts.runs.rescoreBtn')}
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							disabled={busy}
							onClick={() => void handleAudioJudge(item.run.runId)}
						>
							<Sparkles className="size-3.5" />
							{t('tts.runs.judgeBtn')}
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							disabled={busy}
							onClick={() => void handleToggleExclude(item.run.runId, !excluded)}
						>
							{excluded ? t('tts.runs.restoreBtn') : t('tts.runs.excludeBtn')}
						</Button>
					</div>
				)
			},
		},
	]

	const active = liveState.activeRun
	const activePct =
		active && active.total > 0
			? Math.min(100, Math.round((active.completed / active.total) * 100))
			: 0

	return (
		<div className="space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title={t('nav.tts.runs')}
				description={t('tts.runs.subtitle')}
				actions={
					<Button
						type="button"
						variant="outline"
						disabled={rescoringAll}
						onClick={() => void handleRescoreAll()}
					>
						<RefreshCw className={`size-3.5 ${rescoringAll ? 'animate-spin' : ''}`} />
						{t('tts.runs.rescoreAllBtn')}
					</Button>
				}
			/>

			{active ? (
				<LayerCard>
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<Badge tone="info" variant="soft">
								RUNNING
							</Badge>
							<span className="font-semibold text-basalt-foreground">
								{active.providerId} ({active.voiceId}) · {active.datasetId}
							</span>
						</div>
						<span className="font-basalt-mono text-xs tabular-nums">
							{active.completed} / {active.total} ({activePct}%)
						</span>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-3">
						<Progress value={activePct} />
						{liveState.recentItems.length > 0 ? (
							<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
								{liveState.recentItems.slice(0, 4).map((it) => (
									<div
										key={`${it.sampleId}_${it.repeatIndex}`}
										className="rounded-basalt-sm border border-basalt-border/60 px-2.5 py-2 text-xs"
									>
										<div className="truncate font-basalt-mono font-medium">{it.sampleId}</div>
										<div className="mt-0.5 flex flex-wrap gap-2 text-basalt-muted-foreground tabular-nums">
											<span>
												{it.lufsIntegrated !== null ? `${it.lufsIntegrated.toFixed(1)} LUFS` : '—'}
											</span>
											<span>{it.snrDb !== null ? `${it.snrDb.toFixed(1)} dB` : '—'}</span>
											<span>
												{it.sttNormMer !== null ? `MER ${(it.sttNormMer * 100).toFixed(1)}%` : ''}
											</span>
										</div>
									</div>
								))}
							</div>
						) : null}
					</LayerCard.Body>
				</LayerCard>
			) : null}

			<LayerCard>
				<LayerCard.Header divided>
					<span className="font-semibold text-basalt-foreground">
						{t('tts.runs.launcherTitle')}
					</span>
					<CountPill count={`${preview?.matchedCount ?? 0} ${t('tts.runs.matchedSuffix')}`} />
				</LayerCard.Header>
				<LayerCard.Body className="space-y-4">
					<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
						<Field label={t('tts.col.suite')}>
							<Select
								value={datasetId}
								onValueChange={(next) => {
									setDatasetId(next)
									setSelectedSlices([])
									setSelectedLanguages([])
								}}
							>
								<SelectTrigger aria-label={t('tts.col.suite')}>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{datasets.map((d) => (
										<SelectItem key={d.datasetId} value={d.datasetId}>
											{d.name} ({d.sampleCount})
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</Field>

						<Field label={t('tts.runs.providerLabel')}>
							<Select value={providerId} onValueChange={setProviderId}>
								<SelectTrigger aria-label={t('tts.runs.providerLabel')}>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{providers.map((p) => (
										<SelectItem key={p.providerId} value={p.providerId}>
											{p.displayName}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</Field>

						<Field label={t('tts.runs.voiceLabel')}>
							<Select value={voiceId} onValueChange={setVoiceId}>
								<SelectTrigger aria-label={t('tts.runs.voiceLabel')}>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{(selectedProvider?.voices ?? []).map((v) => (
										<SelectItem key={v.voiceId} value={v.voiceId}>
											{v.displayName}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</Field>

						<div className="grid grid-cols-2 gap-2">
							<Field label={t('tts.runs.repeatLabel')}>
								<Select
									value={String(repeatCount)}
									onValueChange={(v) => setRepeatCount(Number.parseInt(v, 10) || 1)}
								>
									<SelectTrigger>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{[1, 2, 3, 4, 5].map((n) => (
											<SelectItem key={n} value={String(n)}>
												{n}x
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</Field>
							<Field label={t('tts.runs.maxSamplesLabel')}>
								<Input
									type="number"
									min={1}
									value={maxSamplesText}
									placeholder="All"
									onChange={(e) => setMaxSamplesText(e.target.value)}
								/>
							</Field>
						</div>
					</div>

					{dsDetail ? (
						<div className="flex flex-wrap items-center gap-2 text-xs">
							<span className="text-basalt-muted-foreground">{t('tts.runs.slicesLabel')}:</span>
							{dsDetail.facets.slices.map((sl) => (
								<Button
									key={sl}
									type="button"
									size="sm"
									variant={selectedSlices.includes(sl) ? 'default' : 'outline'}
									onClick={() => toggleChip(selectedSlices, sl, setSelectedSlices)}
								>
									{sl}
								</Button>
							))}
							<span className="ml-2 text-basalt-muted-foreground">
								{t('tts.runs.languagesLabel')}:
							</span>
							{dsDetail.facets.languages.map((lang) => (
								<Button
									key={lang}
									type="button"
									size="sm"
									variant={selectedLanguages.includes(lang) ? 'default' : 'outline'}
									onClick={() => toggleChip(selectedLanguages, lang, setSelectedLanguages)}
								>
									{lang}
								</Button>
							))}
						</div>
					) : null}

					<div className="flex flex-wrap items-center justify-between gap-4 border-t border-basalt-border/60 pt-3">
						<div className="flex flex-wrap items-center gap-5 text-xs">
							<div className="flex items-center gap-2">
								<Switch id={dualSttId} size="sm" checked={dualStt} onCheckedChange={setDualStt} />
								<label htmlFor={dualSttId} className="cursor-pointer">
									{t('tts.runs.dualSttToggle')}
								</label>
							</div>
							<div className="flex items-center gap-2">
								<Switch id={skipSttId} size="sm" checked={skipStt} onCheckedChange={setSkipStt} />
								<label htmlFor={skipSttId} className="cursor-pointer">
									{t('tts.runs.skipSttToggle')}
								</label>
							</div>
						</div>

						<Button
							type="button"
							disabled={launching || Boolean(active) || !preview || preview.matchedCount === 0}
							onClick={() => void handleLaunch()}
						>
							<Play className="size-3.5" />
							{launching ? t('tts.runs.launchingBtn') : t('tts.runs.launchBtn')}
						</Button>
					</div>
				</LayerCard.Body>
			</LayerCard>

			<LayerCard>
				<LayerCard.Header divided>
					<span className="font-semibold text-basalt-foreground">{t('tts.runs.historyTitle')}</span>
					<CountPill count={runs.length} />
				</LayerCard.Header>
				<DataTable
					data={[...runs]}
					columns={columns}
					density="compact"
					getRowId={(r) => r.run.runId}
					empty={<Empty title={t('tts.runs.emptyHistory')} size="sm" />}
				/>
			</LayerCard>
		</div>
	)
}
