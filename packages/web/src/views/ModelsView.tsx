import { Button } from '@nocoo/basalt/components/button'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import {
	Sheet,
	SheetBody,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from '@nocoo/basalt/components/sheet'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { toast } from '@nocoo/basalt/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { Activity, Check, Play, RefreshCw } from '@nocoo/basalt/icons'
import type { DatasetCatalogEntry, EvalMode, ProviderProbeResult } from '@speedo/shared'
import { useMemo, useRef, useState } from 'react'

import { ListPager } from '../components/ListPager.tsx'
import { CountPill, InfoBadge, MerBadge, MetricPill } from '../components/MetricBadges.tsx'
import { ModelDetailView } from '../components/ModelDetailView.tsx'
import { ModelInspectorPanel } from '../components/ModelInspectorPanel.tsx'
import { ScrollableControl } from '../components/ScrollableControl.tsx'
import { SearchInput } from '../components/SearchInput.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { VendorLogo } from '../components/VendorLogo.tsx'
import {
	type WorkspacePageBackAction,
	WorkspacePageHeader,
} from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import { type SettingsUpdatePatch, useSettingsController } from '../services/use-speedo-hooks.ts'
import {
	formatDiarizationBadge,
	formatHotwordCapacityShort,
	formatLocationLabel,
	formatMemoryFootprint,
} from '../viewmodels/badge-format.state.ts'
import {
	describeDiarizationTooltip,
	describeFeatureFlagTooltip,
	describeLocationTooltip,
	describeProviderCapabilityTooltip,
	describeSampleRatesTooltip,
	describeWordTimestampsTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import {
	buildLanguageFacets,
	buildVendorFacets,
	computeModelCatalogStats,
	defaultModeForProvider,
	defaultModelCatalogFilter,
	filterAndSortModels,
	hasActiveModelCatalogFilter,
	type ModelCatalogEntry,
	type ModelCatalogFilter,
	type ModelCatalogSort,
	type ModelFeatureFilter,
	type ModelLocationFilter,
	type ModelStatusFilter,
	type ModelTrackFilter,
} from '../viewmodels/models.state.ts'
import type { NavigationState } from '../viewmodels/navigation.state.ts'
import { computePageBounds } from '../viewmodels/pagination.state.ts'

const CARDS_PER_PAGE = 18

export function ModelsView({
	entries,
	excludedRunIds,
	datasets,
	initialModelId,
	initialTab,
	detailBack,
	togglingRunId,
	onSyncUrl,
	onSettingsChanged,
	onSelectModelPage,
	onToggleExcludeRun,
	onIncludeAllRuns,
	onOpenRunDetail,
	onLaunchWithModel,
}: {
	entries: readonly ModelCatalogEntry[]
	excludedRunIds: readonly string[]
	datasets: readonly DatasetCatalogEntry[]
	initialModelId?: string
	initialTab?: string
	detailBack?: WorkspacePageBackAction
	togglingRunId: string | null
	onSyncUrl: (next: NavigationState) => void
	onSettingsChanged: () => void
	onSelectModelPage: (providerId: string | null) => void
	onToggleExcludeRun: (runId: string, excluded: boolean) => void
	onIncludeAllRuns: (runIds: readonly string[]) => void
	onOpenRunDetail: (runId: string) => void
	onLaunchWithModel: (providerId: string, mode: EvalMode) => void
}) {
	const { locale, t } = useI18n()
	const [filter, setFilter] = useState<ModelCatalogFilter>(() => defaultModelCatalogFilter())
	const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards')
	const [page, setPage] = useState(1)
	const cardsGridRef = useRef<HTMLDivElement>(null)
	const [inspectedProviderId, setInspectedProviderId] = useState<string | null>(null)
	const {
		settings,
		save: saveSettings,
		syncRoso,
		probe,
	} = useSettingsController((err) => toast.danger(err.message))
	const [probes, setProbes] = useState<Record<string, ProviderProbeResult>>({})
	const [probingId, setProbingId] = useState<string | null>(null)
	const [probingAll, setProbingAll] = useState(false)

	const vendors = useMemo(() => buildVendorFacets(entries), [entries])
	const languageFacets = useMemo(() => buildLanguageFacets(entries), [entries])
	const stats = useMemo(() => computeModelCatalogStats(entries), [entries])
	const filteredEntries = useMemo(() => filterAndSortModels(entries, filter), [entries, filter])

	const detailEntry = useMemo(
		() =>
			initialModelId
				? (entries.find((e) => e.provider.providerId === initialModelId) ?? null)
				: null,
		[entries, initialModelId],
	)

	const inspectedEntry = useMemo(
		() =>
			inspectedProviderId
				? (entries.find((e) => e.provider.providerId === inspectedProviderId) ?? null)
				: null,
		[entries, inspectedProviderId],
	)

	const cardBounds = useMemo(
		() => computePageBounds(page, filteredEntries.length, CARDS_PER_PAGE),
		[page, filteredEntries.length],
	)
	const safePage = cardBounds.safePage
	const totalPages = cardBounds.totalPages
	const pagedCards = useMemo(
		() => filteredEntries.slice(cardBounds.startIndex, cardBounds.endIndex),
		[filteredEntries, cardBounds.startIndex, cardBounds.endIndex],
	)

	const hasActiveFilter = hasActiveModelCatalogFilter(filter)

	const handleProbe = async (providerId: string) => {
		setProbingId(providerId)
		try {
			const res = await probe(providerId)
			setProbes((prev) => ({ ...prev, [providerId]: res }))
			if (res.ok) toast.success(`${providerId}: ${res.detail}`)
			else toast.danger(`${providerId}: ${res.detail}`)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setProbingId(null)
		}
	}

	const handleProbeVisible = async () => {
		const targets = filteredEntries.filter((e) => e.provider.configured)
		if (targets.length === 0) {
			toast.danger(t('models.catalog.toast.noConfiguredToProbe'))
			return
		}
		setProbingAll(true)
		let okCount = 0
		try {
			for (const entry of targets) {
				const pid = entry.provider.providerId
				setProbingId(pid)
				try {
					const res = await probe(pid)
					setProbes((prev) => ({ ...prev, [pid]: res }))
					if (res.ok) okCount++
				} catch {
					// Individual probe error already handled on card state
				}
			}
			toast.success(t('models.catalog.toast.probedSummary', { total: targets.length, ok: okCount }))
		} finally {
			setProbingId(null)
			setProbingAll(false)
		}
	}

	const handleSaveIntegration = async (patch: SettingsUpdatePatch): Promise<void> => {
		try {
			await saveSettings(patch)
			onSettingsChanged()
			toast.success(t('models.catalog.toast.integrationSaved'))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const handleSyncRoso = async (): Promise<void> => {
		try {
			const res = await syncRoso()
			onSettingsChanged()
			toast.success(
				res.synced
					? t('models.catalog.toast.syncRosoSuccess')
					: t('models.catalog.toast.syncRosoEmpty'),
			)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const tableColumns: DataTableColumn<ModelCatalogEntry>[] = [
		{
			id: 'model',
			header: t('models.catalog.table.colModel'),
			headerClassName: 'px-2',
			cellClassName: 'px-2',
			accessor: (e) => (
				<div className="flex max-w-36 items-center gap-2">
					<VendorLogo
						vendorId={e.provider.integration.vendorId}
						vendorName={e.provider.integration.vendorName}
						size={18}
					/>
					<div className="min-w-0 flex flex-col gap-1">
						<Button
							type="button"
							size="sm"
							variant="link"
							className="h-auto min-h-0 max-w-full shrink justify-start whitespace-normal p-0 text-left font-semibold leading-snug text-basalt-foreground hover:text-basalt-primary hover:underline"
							onClick={() => onSelectModelPage(e.provider.providerId)}
						>
							<span className="truncate">{e.provider.displayName}</span>
						</Button>
						<span className="truncate text-basalt-xs text-basalt-muted-foreground">
							{e.provider.integration.vendorName}
						</span>
					</div>
				</div>
			),
			sortValue: (e) => e.provider.displayName,
		},
		{
			id: 'track',
			header: t('models.catalog.table.colTrack'),
			headerClassName: 'px-2',
			cellClassName: 'px-2',
			accessor: (e) => (
				<div className="flex flex-col items-start gap-1">
					{e.provider.capabilities.supportsBatch ? (
						<InfoBadge tone="success" variant="soft">
							Batch
						</InfoBadge>
					) : null}
					{e.provider.capabilities.supportsStreaming ? (
						<InfoBadge tone="info" variant="soft">
							Stream
						</InfoBadge>
					) : null}
				</div>
			),
		},
		{
			id: 'diarization',
			header: t('models.catalog.table.colDiarization'),
			headerClassName: 'px-2',
			cellClassName: 'px-2',
			accessor: (e) => {
				const pill = formatDiarizationBadge(e.provider.capabilities, locale)
				if (!pill) {
					return <span className="text-basalt-xs text-basalt-muted-foreground">—</span>
				}
				return (
					<InfoBadge
						tone={e.provider.capabilities.supportsDiarization ? 'info' : 'neutral'}
						variant="soft"
						tooltip={describeDiarizationTooltip(e.provider.capabilities, locale)}
					>
						{pill}
					</InfoBadge>
				)
			},
			sortValue: (e) => (e.provider.capabilities.supportsDiarization ? 0 : 1),
		},
		{
			id: 'wordTs',
			header: t('models.catalog.table.colWordTs'),
			headerClassName: 'px-2',
			cellClassName: 'px-2',
			accessor: (e) =>
				e.provider.capabilities.supportsWordTimestamps ? (
					<InfoBadge
						tone="success"
						variant="outline"
						tooltip={describeWordTimestampsTooltip(e.provider.capabilities, locale)}
					>
						<Check className="size-3" />
					</InfoBadge>
				) : (
					<span className="text-basalt-xs text-basalt-muted-foreground">—</span>
				),
			sortValue: (e) => (e.provider.capabilities.supportsWordTimestamps ? 0 : 1),
		},
		{
			id: 'hotwords',
			header: t('models.catalog.table.colHotwords'),
			headerClassName: 'px-2',
			cellClassName: 'px-2',
			accessor: (e) => {
				const caps = e.provider.capabilities
				if (!caps.supportsContextualBiasing) {
					return <span className="text-basalt-xs text-basalt-muted-foreground">—</span>
				}
				const shortLabel = caps.hotwordMaxTerms
					? caps.hotwordMaxTerms >= 1000 && caps.hotwordMaxTerms % 1000 === 0
						? `${caps.hotwordMaxTerms / 1000}k`
						: String(caps.hotwordMaxTerms)
					: caps.hotwordMechanism === 'initial_prompt'
						? '224t'
						: 'Prompt'
				return (
					<InfoBadge
						tone="success"
						variant="outline"
						tooltip={describeProviderCapabilityTooltip('hotwords', true, caps, locale)}
					>
						{shortLabel}
					</InfoBadge>
				)
			},
			sortValue: (e) => (e.provider.capabilities.supportsContextualBiasing ? 0 : 1),
		},
		{
			id: 'langs',
			header: t('models.catalog.table.colLangs'),
			textAlign: 'end',
			headerClassName: 'px-2',
			cellClassName: 'px-2',
			accessor: (e) => (
				<div className="flex flex-col items-end gap-1 tabular-nums">
					<span className="text-basalt-xs font-medium text-basalt-foreground">
						{e.provider.supportedLanguages.filter((l) => l !== 'none').length}
					</span>
					{e.provider.capabilities.supportsCodeSwitching ? (
						<InfoBadge
							tone="neutral"
							variant="outline"
							tooltip={describeFeatureFlagTooltip('codeSwitching', locale)}
						>
							{t('models.catalog.card.codeSwitchPill')}
						</InfoBadge>
					) : null}
				</div>
			),
			sortValue: (e) => e.provider.supportedLanguages.length,
		},
		{
			id: 'price',
			header: t('models.catalog.table.colPrice'),
			textAlign: 'end',
			headerClassName: 'px-2',
			cellClassName: 'px-2',
			accessor: (e) => (
				<div className="flex max-w-24 flex-col items-end gap-1 tabular-nums">
					<span
						className="max-w-full truncate text-basalt-xs font-medium text-basalt-foreground"
						title={e.provider.pricing.unitLabel}
					>
						{e.provider.pricing.unitLabel}
					</span>
					{e.provider.runtime?.memoryFootprintMb ? (
						<span className="text-basalt-xs text-basalt-muted-foreground">
							{formatMemoryFootprint(e.provider.runtime.memoryFootprintMb)}
						</span>
					) : null}
				</div>
			),
			sortValue: (e) => e.provider.pricing.ratePerHourUsd,
		},
		{
			id: 'mer',
			header: t('models.catalog.table.colAvgMer'),
			textAlign: 'end',
			headerClassName: 'px-2',
			cellClassName: 'px-2',
			accessor: (e) => {
				const speedStr =
					e.medianRtfx !== null
						? `${e.medianRtfx.toFixed(1)}x`
						: e.bestTtftP50Ms !== null
							? `${e.bestTtftP50Ms}ms`
							: null
				return (
					<div className="flex flex-col items-end gap-1">
						<MerBadge pct={e.avgNormMerPct} />
						<span className="whitespace-nowrap text-basalt-xs text-basalt-muted-foreground tabular-nums">
							{e.includedRunCount}
							{speedStr ? <span className="2xl:hidden"> · {speedStr}</span> : null}
						</span>
					</div>
				)
			},
			sortValue: (e) => e.avgNormMerPct ?? 999,
		},
		{
			id: 'speed',
			header: t('models.catalog.table.colSpeed'),
			textAlign: 'end',
			headerClassName: 'hidden px-2 2xl:table-cell',
			cellClassName: 'hidden px-2 2xl:table-cell',
			accessor: (e) => (
				<span className="whitespace-nowrap text-basalt-xs text-basalt-muted-foreground tabular-nums">
					{e.medianRtfx !== null
						? `${e.medianRtfx.toFixed(1)}x`
						: e.bestTtftP50Ms !== null
							? `${e.bestTtftP50Ms}ms`
							: '—'}
				</span>
			),
			sortValue: (e) => e.medianRtfx ?? -1,
		},
		{
			id: 'status',
			header: t('models.catalog.table.colStatus'),
			headerClassName: 'px-2',
			cellClassName: 'px-2',
			accessor: (e) => {
				const pr = probes[e.provider.providerId]
				if (pr) {
					return (
						<InfoBadge tone={pr.ok ? 'success' : 'danger'} variant="soft" dot>
							{pr.ok
								? t('models.catalog.status.ok', { ms: Math.round(pr.latencyMs) })
								: t('models.catalog.status.failed')}
						</InfoBadge>
					)
				}
				return (
					<InfoBadge tone={e.provider.configured ? 'success' : 'warning'} variant="soft" dot>
						{e.provider.configured
							? t('models.catalog.status.ready')
							: t('models.catalog.status.setup')}
					</InfoBadge>
				)
			},
		},
		{
			id: 'actions',
			header: t('models.catalog.table.colActions'),
			sortable: false,
			headerClassName: 'px-2',
			cellClassName: 'px-2',
			accessor: (e) => (
				<div className="flex items-center gap-1">
					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="px-2"
						onClick={() => setInspectedProviderId(e.provider.providerId)}
					>
						{t('models.catalog.actions.inspect')}
					</Button>
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="px-2"
						disabled={probingId === e.provider.providerId}
						onClick={() => {
							void handleProbe(e.provider.providerId)
						}}
					>
						{t('models.catalog.actions.test')}
					</Button>
				</div>
			),
		},
	]

	if (detailEntry) {
		return (
			<ModelDetailView
				entry={detailEntry}
				allEntries={entries}
				excludedRunIds={excludedRunIds}
				settings={settings}
				datasets={datasets}
				initialTab={initialTab}
				probe={probes[detailEntry.provider.providerId]}
				probing={probingId === detailEntry.provider.providerId}
				togglingRunId={togglingRunId}
				back={detailBack}
				onSyncUrl={onSyncUrl}
				onBack={() => onSelectModelPage(null)}
				onProbe={(pid) => {
					void handleProbe(pid)
				}}
				onToggleExcludeRun={onToggleExcludeRun}
				onIncludeAllRuns={onIncludeAllRuns}
				onSaveIntegration={handleSaveIntegration}
				onSyncRoso={handleSyncRoso}
				onLaunchWithModel={onLaunchWithModel}
				onOpenRunDetail={onOpenRunDetail}
			/>
		)
	}

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title={t('models.catalog.title')}
				description={t('models.catalog.description')}
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<Button type="button" variant="outline" onClick={handleSyncRoso}>
							<RefreshCw className="mr-1 size-3.5" />
							{t('models.catalog.actions.syncRoso')}
						</Button>
						<Button
							type="button"
							variant="secondary"
							disabled={probingAll || filteredEntries.every((e) => !e.provider.configured)}
							onClick={handleProbeVisible}
						>
							<Activity className="mr-1 size-3.5" />
							{probingAll
								? t('models.catalog.actions.probing')
								: t('models.catalog.actions.probeReady')}
						</Button>
					</div>
				}
			/>

			<StatGrid columns={4}>
				<StatCard
					label={t('models.catalog.stats.registeredModels')}
					value={stats.totalModels}
					subtitle={t('models.catalog.stats.registeredSubtitle', {
						vendors: stats.vendorCount,
						cloud: stats.cloudCount,
						local: stats.localCount,
					})}
					trendContent={
						<CountPill
							count={t('models.catalog.stats.readyCount', { count: stats.readyCount })}
							tone={stats.readyCount > 0 ? 'success' : 'warning'}
							tooltip={t('models.catalog.stats.readyTooltip')}
						/>
					}
				/>
				<StatCard
					label={t('models.catalog.stats.trackSupport')}
					value={`${stats.diarizationCount} / ${stats.wordTimestampsCount}`}
					subtitle={t('models.catalog.stats.trackSubtitle', {
						batch: stats.batchCount,
						stream: stats.streamingCount,
						ts: stats.wordTimestampsCount,
					})}
					trendContent={
						<MetricPill
							value={t('models.catalog.stats.evaluatedCount', { count: stats.evaluatedCount })}
							tone="info"
							tooltip={t('models.catalog.stats.evaluatedTooltip')}
						/>
					}
				/>
				<StatCard
					label={t('models.catalog.stats.historicalRuns')}
					value={stats.totalRuns}
					subtitle={t('models.catalog.stats.historicalSubtitle', { count: stats.evaluatedCount })}
				/>
				<StatCard
					label={t('models.catalog.stats.priceSpan')}
					value={
						stats.minCloudRatePerHour !== null && stats.maxCloudRatePerHour !== null
							? `$${stats.minCloudRatePerHour.toFixed(2)}–$${stats.maxCloudRatePerHour.toFixed(2)}/hr`
							: t('models.catalog.stats.priceFree')
					}
					subtitle={t('models.catalog.stats.priceSubtitle', { count: stats.freeCount })}
				/>
			</StatGrid>

			<LayerCard>
				<LayerCard.Body className="space-y-3">
					<div className="flex flex-wrap items-center gap-3">
						<SearchInput
							value={filter.query}
							onValueChange={(next) => {
								setFilter((prev) => ({ ...prev, query: next }))
								setPage(1)
							}}
							placeholder={t('models.catalog.filter.searchPlaceholder')}
							className="w-full min-w-0 flex-1 sm:min-w-52"
						/>
						<Select
							value={filter.vendorId}
							onValueChange={(vendorId) => {
								setFilter((prev) => ({ ...prev, vendorId }))
								setPage(1)
							}}
						>
							<SelectTrigger className="w-45">
								<SelectValue placeholder={t('models.catalog.filter.allVendorsPlaceholder')} />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">
									{t('models.catalog.filter.allVendorsOption', { count: stats.totalModels })}
								</SelectItem>
								{vendors.map((v) => (
									<SelectItem key={v.vendorId} value={v.vendorId}>
										{v.vendorName} ({v.count})
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<Select
							value={filter.language}
							onValueChange={(language) => {
								setFilter((prev) => ({ ...prev, language }))
								setPage(1)
							}}
						>
							<SelectTrigger className="w-38">
								<SelectValue placeholder={t('models.catalog.filter.allLanguagesOption')} />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">{t('models.catalog.filter.allLanguagesOption')}</SelectItem>
								{languageFacets.map((lf) => (
									<SelectItem key={lf.language} value={lf.language}>
										{t('models.catalog.filter.langOption', {
											lang: lf.language,
											count: lf.count,
										})}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<Select
							value={filter.sortBy}
							onValueChange={(sortBy) => {
								setFilter((prev) => ({ ...prev, sortBy: sortBy as ModelCatalogSort }))
								setPage(1)
							}}
						>
							<SelectTrigger className="w-46">
								<SelectValue placeholder={t('models.catalog.filter.sortByPlaceholder')} />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="vendor">{t('models.catalog.filter.sortVendor')}</SelectItem>
								<SelectItem value="best-mer">{t('models.catalog.filter.sortBestMer')}</SelectItem>
								<SelectItem value="fastest">{t('models.catalog.filter.sortFastest')}</SelectItem>
								<SelectItem value="lowest-ttft">
									{t('models.catalog.filter.sortLowestTtft')}
								</SelectItem>
								<SelectItem value="cheapest">{t('models.catalog.filter.sortCheapest')}</SelectItem>
								<SelectItem value="most-runs">{t('models.catalog.filter.sortMostRuns')}</SelectItem>
							</SelectContent>
						</Select>
						<ToggleGroup
							type="single"
							value={viewMode}
							onValueChange={(v) => {
								if (v === 'cards' || v === 'table') setViewMode(v)
							}}
						>
							<ToggleGroupItem value="cards">
								{t('models.catalog.filter.viewCards')}
							</ToggleGroupItem>
							<ToggleGroupItem value="table">
								{t('models.catalog.filter.viewTable')}
							</ToggleGroupItem>
						</ToggleGroup>
					</div>

					<div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
						<div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
							<ScrollableControl>
								<ToggleGroup
									type="single"
									value={filter.location}
									onValueChange={(v) => {
										if (v) {
											setFilter((prev) => ({ ...prev, location: v as ModelLocationFilter }))
											setPage(1)
										}
									}}
								>
									<ToggleGroupItem value="all">
										{t('models.catalog.filter.locationAll')}
									</ToggleGroupItem>
									<ToggleGroupItem value="cloud">
										{t('models.catalog.filter.locationCloud')}
									</ToggleGroupItem>
									<ToggleGroupItem value="local">
										{t('models.catalog.filter.locationLocal')}
									</ToggleGroupItem>
								</ToggleGroup>
							</ScrollableControl>
							<ScrollableControl>
								<ToggleGroup
									type="single"
									value={filter.track}
									onValueChange={(v) => {
										if (v) {
											setFilter((prev) => ({ ...prev, track: v as ModelTrackFilter }))
											setPage(1)
										}
									}}
								>
									<ToggleGroupItem value="all">
										{t('models.catalog.filter.trackAll')}
									</ToggleGroupItem>
									<ToggleGroupItem value="batch">
										{t('models.catalog.filter.trackBatch')}
									</ToggleGroupItem>
									<ToggleGroupItem value="streaming">
										{t('models.catalog.filter.trackStreaming')}
									</ToggleGroupItem>
								</ToggleGroup>
							</ScrollableControl>
							<ScrollableControl>
								<ToggleGroup
									type="multiple"
									value={filter.features}
									onValueChange={(next) => {
										setFilter((prev) => ({ ...prev, features: next as ModelFeatureFilter[] }))
										setPage(1)
									}}
								>
									<ToggleGroupItem value="diarization">
										{t('models.catalog.filter.featureDiarization')}
									</ToggleGroupItem>
									<ToggleGroupItem value="wordTimestamps">
										{t('models.catalog.filter.featureWordTs')}
									</ToggleGroupItem>
									<ToggleGroupItem value="hotwords">
										{t('models.catalog.filter.featureHotwords')}
									</ToggleGroupItem>
									<ToggleGroupItem value="codeSwitching">
										{t('models.catalog.filter.featureCodeSwitch')}
									</ToggleGroupItem>
									<ToggleGroupItem value="cleanMode">
										{t('models.catalog.filter.featureClean')}
									</ToggleGroupItem>
									<ToggleGroupItem value="telephony8k">
										{t('models.catalog.filter.feature8k')}
									</ToggleGroupItem>
								</ToggleGroup>
							</ScrollableControl>
							<ScrollableControl>
								<ToggleGroup
									type="single"
									value={filter.status}
									onValueChange={(v) => {
										if (v) {
											setFilter((prev) => ({ ...prev, status: v as ModelStatusFilter }))
											setPage(1)
										}
									}}
								>
									<ToggleGroupItem value="all">
										{t('models.catalog.filter.statusAll')}
									</ToggleGroupItem>
									<ToggleGroupItem value="ready">
										{t('models.catalog.filter.statusReady')}
									</ToggleGroupItem>
									<ToggleGroupItem value="setup">
										{t('models.catalog.filter.statusSetup')}
									</ToggleGroupItem>
									<ToggleGroupItem value="evaluated">
										{t('models.catalog.filter.statusEvaluated')}
									</ToggleGroupItem>
								</ToggleGroup>
							</ScrollableControl>
						</div>

						<div className="flex items-center gap-2">
							<CountPill
								count={t('models.catalog.filter.countLabel', {
									shown: filteredEntries.length,
									total: entries.length,
								})}
							/>
							{hasActiveFilter ? (
								<Button
									type="button"
									variant="ghost"
									onClick={() => {
										setFilter(defaultModelCatalogFilter())
										setPage(1)
									}}
								>
									{t('common.reset')}
								</Button>
							) : null}
						</div>
					</div>
				</LayerCard.Body>
			</LayerCard>

			<div className="space-y-basalt-layout">
				{filteredEntries.length === 0 ? (
					<LayerCard>
						<LayerCard.Empty
							title={t('models.catalog.empty.title')}
							description={t('models.catalog.empty.description')}
						/>
					</LayerCard>
				) : viewMode === 'table' ? (
					<LayerCard>
						<LayerCard.Header divided>
							<div className="flex items-center gap-2">
								<LayerCard.Title>{t('models.catalog.table.title')}</LayerCard.Title>
								<CountPill count={filteredEntries.length} />
							</div>
						</LayerCard.Header>
						<DataTable
							edge="attached"
							data={filteredEntries}
							columns={tableColumns}
							pageSize={filteredEntries.length > 15 ? 15 : undefined}
							density="compact"
							getRowId={(e) => e.provider.providerId}
							aria-label={t('models.catalog.table.ariaLabel')}
						/>
					</LayerCard>
				) : (
					<>
						{totalPages > 1 ? (
							<div
								ref={cardsGridRef}
								className="rounded-basalt-md border border-basalt-border/60 bg-basalt-card/60 px-4 py-2"
							>
								<ListPager
									page={safePage}
									totalItems={filteredEntries.length}
									pageSize={CARDS_PER_PAGE}
									onPageChange={setPage}
									ariaLabel={t('models.catalog.pager.topAria')}
								/>
							</div>
						) : null}
						<div className="grid grid-cols-1 gap-basalt-layout md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
							{pagedCards.map((entry) => {
								const { provider } = entry
								const isInspected = inspectedEntry?.provider.providerId === provider.providerId
								const pr = probes[provider.providerId]
								return (
									<LayerCard key={provider.providerId} outlined={isInspected} className="min-w-0">
										<LayerCard.Header divided className="gap-3">
											<div className="flex min-w-0 flex-1 items-center gap-3">
												<div className="flex size-9 shrink-0 items-center justify-center rounded-basalt-md border border-basalt-border/60 bg-basalt-background/60">
													<VendorLogo
														vendorId={provider.integration.vendorId}
														vendorName={provider.integration.vendorName}
														size={22}
													/>
												</div>
												<div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
													<div className="truncate text-basalt-xs leading-tight text-basalt-muted-foreground">
														<span className="font-medium">{provider.integration.vendorName}</span>
														<span className="mx-1 opacity-60">·</span>
														<span>{provider.integration.family}</span>
													</div>
													<Button
														type="button"
														size="sm"
														variant="link"
														className="h-auto min-h-0 max-w-full shrink justify-start whitespace-normal p-0 text-left text-basalt-base font-semibold leading-snug text-basalt-foreground hover:text-basalt-primary hover:underline"
														onClick={() => onSelectModelPage(provider.providerId)}
													>
														<span className="truncate">{provider.displayName}</span>
													</Button>
												</div>
											</div>
											<div className="flex shrink-0 items-center">
												<InfoBadge
													tone={
														pr
															? pr.ok
																? 'success'
																: 'danger'
															: provider.configured
																? 'success'
																: 'warning'
													}
													variant="soft"
													dot
													tooltip={pr ? pr.detail : provider.statusNote}
												>
													{pr
														? pr.ok
															? t('models.catalog.status.ok', { ms: Math.round(pr.latencyMs) })
															: t('models.catalog.status.failed')
														: provider.configured
															? t('models.catalog.status.ready')
															: t('models.catalog.status.setup')}
												</InfoBadge>
											</div>
										</LayerCard.Header>

										<LayerCard.Body className="space-y-3">
											<div className="flex flex-wrap items-center gap-2">
												<InfoBadge
													tone={provider.location === 'local' ? 'neutral' : 'info'}
													variant="outline"
													tooltip={describeLocationTooltip(provider.location, locale)}
												>
													{formatLocationLabel(provider.location, locale)}
												</InfoBadge>
												{provider.capabilities.supportsBatch ? (
													<InfoBadge
														tone="success"
														variant="soft"
														tooltip={describeProviderCapabilityTooltip(
															'batch',
															true,
															undefined,
															locale,
														)}
													>
														Batch
													</InfoBadge>
												) : null}
												{provider.capabilities.supportsStreaming ? (
													<InfoBadge
														tone="info"
														variant="soft"
														tooltip={describeProviderCapabilityTooltip(
															'streaming',
															true,
															undefined,
															locale,
														)}
													>
														Streaming
													</InfoBadge>
												) : null}
												<MetricPill
													value={
														provider.location === 'local' && provider.runtime?.memoryFootprintMb
															? `${provider.pricing.unitLabel} · ${formatMemoryFootprint(provider.runtime.memoryFootprintMb)}`
															: provider.pricing.unitLabel
													}
													tone={provider.pricing.ratePerHourUsd <= 0 ? 'success' : 'neutral'}
													tooltip={provider.pricing.notes}
												/>
											</div>

											<p className="line-clamp-2 text-basalt-sm leading-basalt-relaxed text-basalt-muted-foreground">
												{provider.description}
											</p>

											<div className="flex flex-wrap gap-2">
												{(() => {
													const pills: Array<{
														key: string
														label: string
														tone: 'info' | 'success' | 'neutral'
														variant: 'soft' | 'outline'
														tooltip: string
													}> = []
													const diarPill = formatDiarizationBadge(provider.capabilities, locale)
													if (diarPill) {
														pills.push({
															key: 'diar',
															label: diarPill,
															tone: provider.capabilities.supportsDiarization ? 'info' : 'neutral',
															variant: 'soft',
															tooltip: describeDiarizationTooltip(provider.capabilities, locale),
														})
													}
													if (provider.capabilities.supportsWordTimestamps) {
														pills.push({
															key: 'wts',
															label: t('models.catalog.card.wordTsPill'),
															tone: 'success',
															variant: 'outline',
															tooltip: describeWordTimestampsTooltip(provider.capabilities, locale),
														})
													}
													if (provider.capabilities.supportsContextualBiasing) {
														pills.push({
															key: 'hw',
															label: formatHotwordCapacityShort(provider.capabilities, locale),
															tone: 'success',
															variant: 'outline',
															tooltip: describeProviderCapabilityTooltip(
																'hotwords',
																true,
																provider.capabilities,
																locale,
															),
														})
													}
													if (provider.capabilities.supportedSampleRates.includes(8000)) {
														pills.push({
															key: '8k',
															label: t('models.catalog.card.rate8kPill'),
															tone: 'info',
															variant: 'outline',
															tooltip: describeSampleRatesTooltip(
																provider.capabilities.supportedSampleRates,
																locale,
															),
														})
													}
													if (provider.capabilities.supportsCleanMode) {
														pills.push({
															key: 'clean',
															label: t('models.catalog.card.cleanPill'),
															tone: 'neutral',
															variant: 'outline',
															tooltip: describeFeatureFlagTooltip('cleanMode', locale),
														})
													}
													if (provider.capabilities.supportsCodeSwitching) {
														pills.push({
															key: 'cs',
															label: t('models.catalog.card.codeSwitchPill'),
															tone: 'neutral',
															variant: 'outline',
															tooltip: describeFeatureFlagTooltip('codeSwitching', locale),
														})
													}
													return pills.slice(0, 4).map((p) => (
														<InfoBadge
															key={p.key}
															tone={p.tone}
															variant={p.variant}
															tooltip={p.tooltip}
														>
															{p.label}
														</InfoBadge>
													))
												})()}
											</div>

											<div className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 px-3 py-2 text-basalt-xs">
												<div className="flex items-center gap-2">
													<span className="text-basalt-muted-foreground">
														{t('models.catalog.card.avgMer')}
													</span>
													<MerBadge pct={entry.avgNormMerPct} />
												</div>
												<div className="flex items-center gap-2 text-basalt-muted-foreground tabular-nums">
													{entry.medianRtfx !== null ? (
														<span>{entry.medianRtfx.toFixed(1)}x RTFx</span>
													) : entry.bestTtftP50Ms !== null ? (
														<span>TTFT {entry.bestTtftP50Ms}ms</span>
													) : null}
													<span>
														{entry.excludedRunCount > 0
															? t('models.catalog.card.includedRunsCount', {
																	included: entry.includedRunCount,
																	total: entry.runCount,
																})
															: t('models.catalog.card.runsCount', { count: entry.runCount })}
													</span>
												</div>
											</div>
										</LayerCard.Body>

										<LayerCard.Footer className="justify-between gap-2">
											<div className="flex items-center gap-2">
												<Button
													type="button"
													size="sm"
													variant="outline"
													disabled={probingId === provider.providerId}
													onClick={() => {
														void handleProbe(provider.providerId)
													}}
												>
													<Activity className="mr-1 size-3.5" />
													{probingId === provider.providerId
														? t('models.catalog.actions.testing')
														: t('models.catalog.actions.test')}
												</Button>
												<Button
													type="button"
													size="sm"
													variant={isInspected ? 'secondary' : 'ghost'}
													onClick={() => setInspectedProviderId(provider.providerId)}
												>
													{t('models.catalog.actions.inspect')}
												</Button>
											</div>
											<Button
												type="button"
												size="sm"
												variant="ghost"
												onClick={() =>
													onLaunchWithModel(provider.providerId, defaultModeForProvider(provider))
												}
											>
												<Play className="mr-1 size-3.5" />
												{t('models.catalog.actions.runEval')}
											</Button>
										</LayerCard.Footer>
									</LayerCard>
								)
							})}
						</div>

						{totalPages > 1 ? (
							<div className="border-t border-basalt-border/60 pt-3">
								<ListPager
									page={safePage}
									totalItems={filteredEntries.length}
									pageSize={CARDS_PER_PAGE}
									onPageChange={(next) => {
										setPage(next)
										cardsGridRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
									}}
									ariaLabel={t('models.catalog.pager.bottomAria')}
								/>
							</div>
						) : null}
					</>
				)}
			</div>

			<Sheet
				open={Boolean(inspectedEntry)}
				onOpenChange={(open) => {
					if (!open) setInspectedProviderId(null)
				}}
			>
				<SheetContent side="right" className="w-full sm:max-w-xl">
					{inspectedEntry ? (
						<>
							<SheetHeader className="border-b border-basalt-border/70 pb-basalt-card">
								<div className="flex items-start justify-between gap-3">
									<div className="flex min-w-0 items-start gap-3">
										<VendorLogo
											vendorId={inspectedEntry.provider.integration.vendorId}
											vendorName={inspectedEntry.provider.integration.vendorName}
											size={26}
											className="mt-1"
										/>
										<div className="min-w-0 space-y-1">
											<SheetTitle className="truncate">
												{inspectedEntry.provider.displayName}
											</SheetTitle>
											<SheetDescription className="truncate">
												{inspectedEntry.provider.integration.vendorName} ·{' '}
												{inspectedEntry.provider.integration.family} ·{' '}
												{inspectedEntry.provider.providerId}
											</SheetDescription>
											<div className="flex flex-wrap items-center gap-2 pt-1">
												<InfoBadge
													tone={inspectedEntry.provider.location === 'local' ? 'neutral' : 'info'}
													variant="outline"
													tooltip={describeLocationTooltip(
														inspectedEntry.provider.location,
														locale,
													)}
												>
													{formatLocationLabel(inspectedEntry.provider.location, locale)}
												</InfoBadge>
												<InfoBadge
													tone={inspectedEntry.provider.configured ? 'success' : 'warning'}
													variant="soft"
													dot
													tooltip={inspectedEntry.provider.statusNote}
												>
													{inspectedEntry.provider.configured
														? t('models.catalog.status.ready')
														: t('models.catalog.status.needsSetup')}
												</InfoBadge>
											</div>
										</div>
									</div>
								</div>
								<div className="flex flex-wrap items-center gap-2 pt-2">
									<Button
										type="button"
										size="sm"
										variant="outline"
										onClick={() => {
											const pid = inspectedEntry.provider.providerId
											setInspectedProviderId(null)
											onSelectModelPage(pid)
										}}
									>
										{t('models.catalog.actions.fullPage')}
									</Button>
									<Button
										type="button"
										size="sm"
										onClick={() => {
											const p = inspectedEntry.provider
											setInspectedProviderId(null)
											onLaunchWithModel(p.providerId, defaultModeForProvider(p))
										}}
									>
										<Play className="mr-1 size-3.5" />
										{t('models.catalog.actions.runEval')}
									</Button>
								</div>
							</SheetHeader>
							<SheetBody>
								<ModelInspectorPanel
									key={inspectedEntry.provider.providerId}
									entry={inspectedEntry}
									settings={settings}
									datasets={datasets}
									probe={probes[inspectedEntry.provider.providerId]}
									probing={probingId === inspectedEntry.provider.providerId}
									layout="drawer"
									onProbe={handleProbe}
									onSaveIntegration={handleSaveIntegration}
									onSyncRoso={handleSyncRoso}
									onLaunchWithModel={onLaunchWithModel}
									onOpenRunDetail={(runId) => {
										setInspectedProviderId(null)
										onOpenRunDetail(runId)
									}}
								/>
							</SheetBody>
						</>
					) : null}
				</SheetContent>
			</Sheet>
		</div>
	)
}
