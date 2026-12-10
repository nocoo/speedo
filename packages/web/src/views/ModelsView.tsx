import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from '@nocoo/basalt/components/sheet'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { toast } from '@nocoo/basalt/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { Activity, Play, RefreshCw } from '@nocoo/basalt/icons'
import type {
	DatasetCatalogEntry,
	EvalMode,
	ProviderProbeResult,
	RedactedAppSettings,
} from '@speedo/shared'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ListPager } from '../components/ListPager.tsx'
import { CountPill, InfoBadge, MerBadge, MetricPill } from '../components/MetricBadges.tsx'
import { ModelDetailView } from '../components/ModelDetailView.tsx'
import { ModelInspectorPanel } from '../components/ModelInspectorPanel.tsx'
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
import {
	fetchSettings,
	probeProvider,
	syncFromRosoSettings,
	updateSettings,
} from '../services/api-client.ts'
import { formatLocationLabel, formatModelTagLabel } from '../viewmodels/badge-format.state.ts'
import {
	describeLocationTooltip,
	describeProviderCapabilityTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import {
	type ModelCapabilityFilter,
	type ModelCatalogEntry,
	type ModelCatalogFilter,
	type ModelCatalogSort,
	type ModelStatusFilter,
	buildVendorFacets,
	computeModelCatalogStats,
	defaultModeForProvider,
	defaultModelCatalogFilter,
	filterAndSortModels,
} from '../viewmodels/models.state.ts'
import type { NavigationState } from '../viewmodels/navigation.state.ts'
import { computePageBounds } from '../viewmodels/pagination.state.ts'

const CARDS_PER_PAGE = 12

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
	const [filter, setFilter] = useState<ModelCatalogFilter>(() => defaultModelCatalogFilter())
	const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards')
	const [page, setPage] = useState(1)
	const cardsGridRef = useRef<HTMLDivElement>(null)
	const [inspectedProviderId, setInspectedProviderId] = useState<string | null>(null)
	const [settings, setSettings] = useState<RedactedAppSettings | null>(null)
	const [probes, setProbes] = useState<Record<string, ProviderProbeResult>>({})
	const [probingId, setProbingId] = useState<string | null>(null)
	const [probingAll, setProbingAll] = useState(false)

	const loadSettings = useCallback(() => {
		fetchSettings()
			.then((res) => setSettings(res.settings))
			.catch((err) => toast.danger(err instanceof Error ? err.message : String(err)))
	}, [])

	useEffect(() => {
		loadSettings()
	}, [loadSettings])

	const vendors = useMemo(() => buildVendorFacets(entries), [entries])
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

	const hasActiveFilter =
		filter.query.trim().length > 0 ||
		filter.vendorId !== 'all' ||
		filter.capability !== 'all' ||
		filter.status !== 'all'

	const handleProbe = async (providerId: string) => {
		setProbingId(providerId)
		try {
			const res = await probeProvider(providerId)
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
			toast.danger('No configured models in the current view to probe')
			return
		}
		setProbingAll(true)
		let okCount = 0
		try {
			for (const entry of targets) {
				const pid = entry.provider.providerId
				setProbingId(pid)
				try {
					const res = await probeProvider(pid)
					setProbes((prev) => ({ ...prev, [pid]: res }))
					if (res.ok) okCount++
				} catch {
					// Individual probe error already handled on card state
				}
			}
			toast.success(`Probed ${targets.length} models (${okCount} reachable)`)
		} finally {
			setProbingId(null)
			setProbingAll(false)
		}
	}

	const handleSaveIntegration = async (
		patch: Parameters<typeof updateSettings>[0],
	): Promise<void> => {
		try {
			const res = await updateSettings(patch)
			setSettings(res.settings)
			onSettingsChanged()
			toast.success('Model integration config saved')
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const handleSyncRoso = async (): Promise<void> => {
		try {
			const res = await syncFromRosoSettings()
			setSettings(res.settings)
			onSettingsChanged()
			toast.success(
				res.synced
					? 'Imported MAI & Magpie settings from ~/.roso/app.sqlite'
					: 'No settings found in ~/.roso/app.sqlite',
			)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const tableColumns: DataTableColumn<ModelCatalogEntry>[] = [
		{
			id: 'model',
			header: 'Model · Vendor',
			accessor: (e) => (
				<div className="flex items-center gap-2.5">
					<VendorLogo
						vendorId={e.provider.integration.vendorId}
						vendorName={e.provider.integration.vendorName}
						size={22}
					/>
					<div className="min-w-0 flex flex-col gap-0.5">
						<div className="flex flex-wrap items-center gap-1.5">
							<Button
								type="button"
								size="sm"
								variant="link"
								className="h-auto min-h-0 p-0 font-semibold leading-snug text-basalt-foreground hover:text-basalt-primary hover:underline"
								onClick={() => onSelectModelPage(e.provider.providerId)}
							>
								{e.provider.displayName}
							</Button>
						</div>
						<div className="flex flex-wrap items-center gap-1.5">
							<Code className="text-basalt-xs">{e.provider.providerId}</Code>
							<span className="text-basalt-xs text-basalt-muted-foreground">
								{e.provider.integration.vendorName}
							</span>
						</div>
					</div>
				</div>
			),
			sortValue: (e) => e.provider.displayName,
		},
		{
			id: 'caps',
			header: 'Track',
			accessor: (e) => (
				<div className="flex flex-wrap gap-1">
					{e.provider.capabilities.supportsBatch ? (
						<InfoBadge tone="success" variant="soft">
							Batch
						</InfoBadge>
					) : null}
					{e.provider.capabilities.supportsStreaming ? (
						<InfoBadge tone="info" variant="soft">
							Streaming
						</InfoBadge>
					) : null}
					{e.provider.capabilities.supportsContextualBiasing ? (
						<InfoBadge tone="neutral" variant="outline">
							+HW
						</InfoBadge>
					) : null}
				</div>
			),
		},
		{
			id: 'price',
			header: 'Price',
			textAlign: 'end',
			accessor: (e) => (
				<span className="text-basalt-sm font-medium tabular-nums">
					{e.provider.pricing.unitLabel}
				</span>
			),
			sortValue: (e) => e.provider.pricing.ratePerHourUsd,
		},
		{
			id: 'mer',
			header: 'Avg MER',
			textAlign: 'end',
			accessor: (e) => (
				<div className="flex flex-col items-end gap-0.5">
					<MerBadge pct={e.avgNormMerPct} />
					<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
						{e.includedRunCount}/{e.runCount} runs
					</span>
				</div>
			),
			sortValue: (e) => e.avgNormMerPct ?? 999,
		},
		{
			id: 'status',
			header: 'Status',
			accessor: (e) => {
				const pr = probes[e.provider.providerId]
				if (pr) {
					return (
						<InfoBadge tone={pr.ok ? 'success' : 'danger'} variant="soft" dot>
							{pr.ok ? `OK (${Math.round(pr.latencyMs)}ms)` : 'Failed'}
						</InfoBadge>
					)
				}
				return (
					<InfoBadge tone={e.provider.configured ? 'success' : 'warning'} variant="soft" dot>
						{e.provider.configured ? 'Ready' : 'Setup'}
					</InfoBadge>
				)
			},
		},
		{
			id: 'actions',
			header: 'Actions',
			sortable: false,
			accessor: (e) => (
				<div className="flex items-center gap-1">
					<Button
						type="button"
						size="sm"
						variant="ghost"
						onClick={() => setInspectedProviderId(e.provider.providerId)}
					>
						Inspect
					</Button>
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={probingId === e.provider.providerId}
						onClick={() => {
							void handleProbe(e.provider.providerId)
						}}
					>
						Test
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
				title="Models"
				description="Multi-vendor ASR model catalog, hourly pricing, capabilities, benchmarks, and integration setup."
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<Button type="button" size="sm" variant="outline" onClick={handleSyncRoso}>
							<RefreshCw className="mr-1.5 size-3.5" />
							Sync Roso
						</Button>
						<Button
							type="button"
							size="sm"
							variant="secondary"
							disabled={probingAll || filteredEntries.every((e) => !e.provider.configured)}
							onClick={handleProbeVisible}
						>
							<Activity className="mr-1.5 size-3.5" />
							{probingAll ? 'Probing...' : 'Probe Ready'}
						</Button>
					</div>
				}
			/>

			<StatGrid columns={4}>
				<StatCard
					label="Registered Models"
					value={stats.totalModels}
					subtitle={`${stats.vendorCount} vendors · ${stats.cloudCount} cloud · ${stats.localCount} local`}
					trendContent={
						<CountPill
							count={`${stats.readyCount} ready`}
							tone={stats.readyCount > 0 ? 'success' : 'warning'}
							tooltip="已完成凭据或本地端点配置、可直接参与评测的模型数量"
						/>
					}
				/>
				<StatCard
					label="Track Support"
					value={`${stats.batchCount} / ${stats.streamingCount}`}
					subtitle="Batch / Streaming capable"
					trendContent={
						<MetricPill
							value={`${stats.evaluatedCount} evaluated`}
							tone="info"
							tooltip="在本地 SQLite 中至少已有 1 次评测记录的模型数"
						/>
					}
				/>
				<StatCard
					label="Historical Runs"
					value={stats.totalRuns}
					subtitle={`Across ${stats.evaluatedCount} benchmarked models`}
				/>
				<StatCard
					label="Price Span"
					value={
						stats.minCloudRatePerHour !== null && stats.maxCloudRatePerHour !== null
							? `$${stats.minCloudRatePerHour.toFixed(2)}–$${stats.maxCloudRatePerHour.toFixed(2)}/hr`
							: 'Free'
					}
					subtitle={`${stats.freeCount} free local / mock · cloud ref rates`}
				/>
			</StatGrid>

			<LayerCard>
				<LayerCard.Body className="space-y-3">
					<div className="flex flex-wrap items-center gap-2.5">
						<SearchInput
							value={filter.query}
							onValueChange={(next) => {
								setFilter((prev) => ({ ...prev, query: next }))
								setPage(1)
							}}
							placeholder="Search model, vendor, family, tag, language..."
							className="min-w-[240px] flex-1"
						/>
						<Select
							value={filter.vendorId}
							onValueChange={(vendorId) => {
								setFilter((prev) => ({ ...prev, vendorId }))
								setPage(1)
							}}
						>
							<SelectTrigger className="w-[210px]">
								<SelectValue placeholder="All vendors" />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">All vendors ({stats.totalModels})</SelectItem>
								{vendors.map((v) => (
									<SelectItem key={v.vendorId} value={v.vendorId}>
										{v.vendorName} ({v.count})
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
							<SelectTrigger className="w-[180px]">
								<SelectValue placeholder="Sort by" />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="vendor">Sort: Vendor & Name</SelectItem>
								<SelectItem value="best-mer">Sort: Best Norm MER</SelectItem>
								<SelectItem value="fastest">Sort: Fastest RTFx</SelectItem>
								<SelectItem value="cheapest">Sort: Lowest Price</SelectItem>
								<SelectItem value="most-runs">Sort: Most Runs</SelectItem>
							</SelectContent>
						</Select>
						<ToggleGroup
							type="single"
							value={viewMode}
							onValueChange={(v) => {
								if (v === 'cards' || v === 'table') setViewMode(v)
							}}
						>
							<ToggleGroupItem value="cards">Cards</ToggleGroupItem>
							<ToggleGroupItem value="table">Table</ToggleGroupItem>
						</ToggleGroup>
					</div>

					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap items-center gap-2">
							<ToggleGroup
								type="single"
								value={filter.capability}
								onValueChange={(v) => {
									if (v) {
										setFilter((prev) => ({ ...prev, capability: v as ModelCapabilityFilter }))
										setPage(1)
									}
								}}
							>
								<ToggleGroupItem value="all">All Tracks</ToggleGroupItem>
								<ToggleGroupItem value="batch">Batch</ToggleGroupItem>
								<ToggleGroupItem value="streaming">Streaming</ToggleGroupItem>
								<ToggleGroupItem value="hotwords">Hotwords</ToggleGroupItem>
								<ToggleGroupItem value="local">Local</ToggleGroupItem>
								<ToggleGroupItem value="cloud">Cloud</ToggleGroupItem>
							</ToggleGroup>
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
								<ToggleGroupItem value="all">All Status</ToggleGroupItem>
								<ToggleGroupItem value="ready">Ready</ToggleGroupItem>
								<ToggleGroupItem value="setup">Needs Setup</ToggleGroupItem>
								<ToggleGroupItem value="evaluated">Evaluated</ToggleGroupItem>
							</ToggleGroup>
						</div>

						<div className="flex items-center gap-2">
							<CountPill count={`${filteredEntries.length}/${entries.length} models`} />
							{hasActiveFilter ? (
								<Button
									type="button"
									size="sm"
									variant="ghost"
									onClick={() => {
										setFilter(defaultModelCatalogFilter())
										setPage(1)
									}}
								>
									Reset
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
							title="No matching models"
							description="Try clearing search keywords or switching vendor and capability filters."
						/>
					</LayerCard>
				) : viewMode === 'table' ? (
					<LayerCard>
						<LayerCard.Header divided>
							<div className="flex items-center gap-2">
								<LayerCard.Title>Model Registry</LayerCard.Title>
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
							aria-label="Models catalog table"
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
									ariaLabel="Models pagination top"
								/>
							</div>
						) : null}
						<div className="grid grid-cols-1 gap-basalt-layout md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
							{pagedCards.map((entry) => {
								const { provider } = entry
								const isInspected = inspectedEntry?.provider.providerId === provider.providerId
								const pr = probes[provider.providerId]
								return (
									<LayerCard
										key={provider.providerId}
										className={
											isInspected
												? 'ring-2 ring-basalt-primary/70 border-basalt-primary/60'
												: undefined
										}
									>
										<LayerCard.Header divided className="items-center gap-3 px-4 py-3.5">
											<div className="flex min-w-0 flex-1 items-center gap-3">
												<div className="flex size-9 shrink-0 items-center justify-center rounded-basalt-md border border-basalt-border/60 bg-basalt-background/60">
													<VendorLogo
														vendorId={provider.integration.vendorId}
														vendorName={provider.integration.vendorName}
														size={22}
													/>
												</div>
												<div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
													<div className="truncate text-[11px] leading-tight text-basalt-muted-foreground">
														<span className="font-medium">{provider.integration.vendorName}</span>
														<span className="mx-1 opacity-60">·</span>
														<span>{provider.integration.family}</span>
													</div>
													<Button
														type="button"
														size="sm"
														variant="link"
														className="h-auto min-h-0 max-w-full justify-start p-0 text-left text-basalt-base font-semibold leading-snug text-basalt-foreground hover:text-basalt-primary hover:underline"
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
															? `OK (${Math.round(pr.latencyMs)}ms)`
															: 'Failed'
														: provider.configured
															? 'Ready'
															: 'Setup'}
												</InfoBadge>
											</div>
										</LayerCard.Header>

										<LayerCard.Body className="space-y-3">
											<div className="flex flex-wrap items-center gap-1.5">
												<Code className="text-basalt-xs">{provider.providerId}</Code>
												<InfoBadge
													tone={provider.location === 'local' ? 'neutral' : 'info'}
													variant="outline"
													tooltip={describeLocationTooltip(provider.location)}
												>
													{formatLocationLabel(provider.location)}
												</InfoBadge>
												<MetricPill
													value={provider.pricing.unitLabel}
													tone={provider.pricing.ratePerHourUsd <= 0 ? 'success' : 'neutral'}
													tooltip={provider.pricing.notes}
												/>
											</div>

											<p className="line-clamp-2 text-basalt-sm leading-basalt-relaxed text-basalt-muted-foreground">
												{provider.description}
											</p>

											<div className="flex flex-wrap gap-1.5">
												<InfoBadge
													tone={provider.capabilities.supportsBatch ? 'success' : 'neutral'}
													variant="soft"
													tooltip={describeProviderCapabilityTooltip(
														'batch',
														provider.capabilities.supportsBatch,
													)}
												>
													Batch
												</InfoBadge>
												<InfoBadge
													tone={provider.capabilities.supportsStreaming ? 'info' : 'neutral'}
													variant="soft"
													tooltip={describeProviderCapabilityTooltip(
														'streaming',
														provider.capabilities.supportsStreaming,
													)}
												>
													Streaming
												</InfoBadge>
												{provider.capabilities.supportsContextualBiasing ? (
													<InfoBadge
														tone="success"
														variant="outline"
														tooltip={describeProviderCapabilityTooltip('hotwords', true)}
													>
														Hotwords
													</InfoBadge>
												) : null}
												{provider.capabilities.supportsPartials ? (
													<InfoBadge
														tone="info"
														variant="outline"
														tooltip={describeProviderCapabilityTooltip('partials', true)}
													>
														Partials
													</InfoBadge>
												) : null}
												{provider.tags.slice(0, 2).map((tag) => (
													<TagBadge key={tag} name={formatModelTagLabel(tag)} size="sm" />
												))}
											</div>

											<div className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 px-2.5 py-2 text-basalt-xs">
												<div className="flex items-center gap-1.5">
													<span className="text-basalt-muted-foreground">Avg MER</span>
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
															? `${entry.includedRunCount}/${entry.runCount} runs`
															: `${entry.runCount} runs`}
													</span>
												</div>
											</div>
										</LayerCard.Body>

										<LayerCard.Footer className="flex flex-wrap items-center justify-between gap-2">
											<div className="flex items-center gap-1.5">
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
													{probingId === provider.providerId ? 'Testing...' : 'Test'}
												</Button>
												<Button
													type="button"
													size="sm"
													variant={isInspected ? 'secondary' : 'ghost'}
													onClick={() => setInspectedProviderId(provider.providerId)}
												>
													Inspect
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
												Run Eval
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
									ariaLabel="Models pagination bottom"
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
				<SheetContent
					side="right"
					className="w-full gap-0 overflow-hidden p-0 sm:max-w-[540px] sm:p-0"
				>
					{inspectedEntry ? (
						<>
							<SheetHeader className="border-b border-basalt-border/70 px-basalt-card py-basalt-card pe-12 sm:px-basalt-card-lg sm:py-basalt-card sm:pe-12">
								<div className="flex items-start justify-between gap-3">
									<div className="flex min-w-0 items-start gap-2.5">
										<VendorLogo
											vendorId={inspectedEntry.provider.integration.vendorId}
											vendorName={inspectedEntry.provider.integration.vendorName}
											size={26}
											className="mt-0.5"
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
											<div className="flex flex-wrap items-center gap-1.5 pt-0.5">
												<InfoBadge
													tone={inspectedEntry.provider.location === 'local' ? 'neutral' : 'info'}
													variant="outline"
													tooltip={describeLocationTooltip(inspectedEntry.provider.location)}
												>
													{formatLocationLabel(inspectedEntry.provider.location)}
												</InfoBadge>
												<InfoBadge
													tone={inspectedEntry.provider.configured ? 'success' : 'warning'}
													variant="soft"
													dot
													tooltip={inspectedEntry.provider.statusNote}
												>
													{inspectedEntry.provider.configured ? 'Ready' : 'Needs Setup'}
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
										Full Page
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
										<Play className="mr-1.5 size-3.5" />
										Run Eval
									</Button>
								</div>
							</SheetHeader>
							<div className="min-h-0 flex-1 overflow-y-auto p-basalt-card sm:px-basalt-card-lg sm:py-basalt-card">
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
							</div>
						</>
					) : null}
				</SheetContent>
			</Sheet>
		</div>
	)
}
