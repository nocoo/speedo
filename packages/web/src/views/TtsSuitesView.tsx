import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import {
	ANIMATION_PROPS,
	BAR_RADIUS,
	cartesianAxisProps,
	chart,
	ChartFrame,
	ChartTooltip,
	chartTooltipProps,
	ChartTooltipRow,
	GRID_PROPS,
} from '@nocoo/basalt/components/chart'
import { Empty } from '@nocoo/basalt/components/empty'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { toast } from '@nocoo/basalt/components/toast'
import { Play, RefreshCw } from '@nocoo/basalt/icons'
import type { SuiteSourceStatus, TtsDatasetCatalogEntry } from '@speedo/shared'
import { useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { ListPager } from '../components/ListPager.tsx'
import { CountPill, InfoBadge } from '../components/MetricBadges.tsx'
import { CasesListSkeleton } from '../components/PageSkeletons.tsx'
import { SearchInput } from '../components/SearchInput.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { SuiteLogo } from '../components/SuiteChip.tsx'
import { SuiteSourcesPanel } from '../components/SuiteSourcesPanel.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import { useTtsDatasetDetail, useTtsSuiteSourcesController } from '../services/use-tts-hooks.ts'
import { formatLanguageBadgeLabel, formatTtsSliceLabel } from '../viewmodels/badge-format.state.ts'
import { computePageBounds } from '../viewmodels/pagination.state.ts'

export function TtsSuitesView({
	datasets,
	suiteSources,
	initialDatasetId,
	onSyncUrl,
	onLaunchRun,
	onTestSampleInPlayground,
	onRefreshOverview,
}: {
	datasets: readonly TtsDatasetCatalogEntry[]
	suiteSources: readonly SuiteSourceStatus[]
	initialDatasetId?: string
	onSyncUrl: (datasetId: string) => void
	onLaunchRun: (datasetId: string) => void
	onTestSampleInPlayground: (text: string, language: string, instruct?: string) => void
	onRefreshOverview: () => void
}) {
	const { locale, t } = useI18n()
	const [selectedId, setSelectedId] = useState(
		initialDatasetId && datasets.some((d) => d.datasetId === initialDatasetId)
			? initialDatasetId
			: (datasets[0]?.datasetId ?? ''),
	)
	const [sliceFilter, setSliceFilter] = useState<string>('all')
	const [languageFilter, setLanguageFilter] = useState<string>('all')
	const [speakerFilter, setSpeakerFilter] = useState<'all' | '1' | '2'>('all')
	const [search, setSearch] = useState('')
	const [expandedSampleId, setExpandedSampleId] = useState<string | null>(null)
	const [sourcesOpen, setSourcesOpen] = useState(false)
	const [page, setPage] = useState(1)
	const [pageSize, setPageSize] = useState(20)

	useEffect(() => {
		if (initialDatasetId && datasets.some((d) => d.datasetId === initialDatasetId)) {
			setSelectedId(initialDatasetId)
		} else if (!datasets.some((d) => d.datasetId === selectedId) && datasets[0]) {
			setSelectedId(datasets[0].datasetId)
		}
	}, [datasets, initialDatasetId, selectedId])

	const { detail, loading } = useTtsDatasetDetail(selectedId, (err) => toast.danger(err.message))
	const { reloadSources } = useTtsSuiteSourcesController(suiteSources, onRefreshOverview, (err) =>
		toast.danger(err.message),
	)

	const stats = useMemo(() => {
		const totalScripts = datasets.reduce((acc, d) => acc + d.sampleCount, 0)
		const langs = new Set<string>()
		let multiSpeaker = 0
		for (const d of datasets) {
			for (const l of Object.keys(d.languages)) langs.add(l)
		}
		if (detail) {
			multiSpeaker = detail.samples.filter((s) => s.expectedSpeakers === 2).length
		}
		return { totalSuites: datasets.length, totalScripts, langCount: langs.size, multiSpeaker }
	}, [datasets, detail])

	const filteredSamples = useMemo(() => {
		if (!detail) return []
		const q = search.trim().toLowerCase()
		return detail.samples.filter((s) => {
			if (sliceFilter !== 'all' && s.slice !== sliceFilter) return false
			if (languageFilter !== 'all' && s.language !== languageFilter) return false
			if (speakerFilter !== 'all' && String(s.expectedSpeakers) !== speakerFilter) return false
			if (q) {
				const hay = `${s.sampleId} ${s.text} ${s.slice} ${s.tags.join(' ')}`.toLowerCase()
				if (!hay.includes(q)) return false
			}
			return true
		})
	}, [detail, sliceFilter, languageFilter, speakerFilter, search])

	const sliceChartData = useMemo(() => {
		if (!detail) return []
		const counts = new Map<string, number>()
		for (const sample of detail.samples) {
			counts.set(sample.slice, (counts.get(sample.slice) ?? 0) + 1)
		}
		return [...counts.entries()]
			.map(([slice, count]) => ({
				slice,
				label: formatTtsSliceLabel(slice),
				count,
			}))
			.sort((a, b) => b.count - a.count)
	}, [detail])

	const pagerBounds = useMemo(
		() => computePageBounds(page, filteredSamples.length, pageSize),
		[page, filteredSamples.length, pageSize],
	)
	const pagedSamples = useMemo(
		() => filteredSamples.slice(pagerBounds.startIndex, pagerBounds.endIndex),
		[filteredSamples, pagerBounds.startIndex, pagerBounds.endIndex],
	)

	const handleReload = async () => {
		try {
			await reloadSources()
			toast.success(t('tts.suites.reloadedToast'))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	return (
		<div className="space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title={t('nav.tts.suites')}
				description={t('tts.suites.subtitle')}
				actions={
					<>
						<Button type="button" variant="outline" onClick={() => setSourcesOpen((prev) => !prev)}>
							{t('tts.suites.manageSources')}
						</Button>
						<Button type="button" variant="outline" onClick={() => void handleReload()}>
							<RefreshCw className="size-3.5" />
							{t('tts.suites.reload')}
						</Button>
						{selectedId ? (
							<Button type="button" onClick={() => onLaunchRun(selectedId)}>
								<Play className="size-3.5" />
								{t('tts.suites.launchEval')}
							</Button>
						) : null}
					</>
				}
			/>

			<StatGrid columns={4}>
				<StatCard label={t('tts.suites.stat.suites')} value={stats.totalSuites} />
				<StatCard label={t('tts.suites.stat.scripts')} value={stats.totalScripts} />
				<StatCard label={t('tts.suites.stat.languages')} value={stats.langCount} />
				<StatCard label={t('tts.suites.stat.multiSpeaker')} value={stats.multiSpeaker} />
			</StatGrid>

			{sourcesOpen ? (
				<SuiteSourcesPanel
					domain="tts"
					initialSources={suiteSources}
					onSourcesChanged={onRefreshOverview}
				/>
			) : null}

			<div
				className={
					datasets.length <= 2
						? 'grid grid-cols-1 gap-basalt-layout md:grid-cols-2'
						: 'grid grid-cols-1 gap-basalt-layout md:grid-cols-2 xl:grid-cols-3'
				}
			>
				{datasets.map((ds) => {
					const active = ds.datasetId === selectedId
					return (
						<button
							key={ds.datasetId}
							type="button"
							onClick={() => {
								setSelectedId(ds.datasetId)
								setSliceFilter('all')
								setLanguageFilter('all')
								setPage(1)
								onSyncUrl(ds.datasetId)
							}}
							className={`flex flex-col justify-between gap-3 rounded-basalt-lg border p-4 text-left transition-colors ${
								active
									? 'border-basalt-primary bg-basalt-primary/5'
									: 'border-basalt-border/80 bg-basalt-card hover:border-basalt-border'
							}`}
						>
							<div className="space-y-1.5">
								<div className="flex items-start justify-between gap-2">
									<div className="flex min-w-0 items-center gap-2">
										<SuiteLogo datasetId={ds.datasetId} size={22} />
										<span className="font-semibold leading-snug text-basalt-foreground">
											{ds.name}
										</span>
									</div>
									<CountPill count={`${ds.sampleCount} ${t('tts.suites.casesUnit')}`} />
								</div>
								<div className="truncate font-basalt-mono text-basalt-xs text-basalt-muted-foreground">
									{ds.datasetId} · v{ds.version}
								</div>
								{ds.description ? (
									<p className="line-clamp-2 text-basalt-xs text-basalt-muted-foreground">
										{ds.description}
									</p>
								) : null}
							</div>
							<div className="flex flex-wrap items-center gap-1.5">
								{Object.entries(ds.languages).map(([lang, count]) => (
									<InfoBadge
										key={lang}
										tone="neutral"
										variant="soft"
										className="text-[11px] tabular-nums"
									>
										{formatLanguageBadgeLabel(lang, false, locale)} · {count}
									</InfoBadge>
								))}
							</div>
						</button>
					)
				})}
			</div>

			{sliceChartData.length > 0 ? (
				<LayerCard>
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<SuiteLogo datasetId={selectedId} size={18} />
							<span className="font-semibold text-basalt-foreground">
								{t('tts.runs.slicesLabel')}
							</span>
							<CountPill count={sliceChartData.length} />
						</div>
					</LayerCard.Header>
					<LayerCard.Body>
						<ChartFrame ariaLabel={t('tts.runs.slicesLabel')} size="sm">
							<ResponsiveContainer width="100%" height="100%">
								<BarChart data={sliceChartData} margin={{ top: 12, right: 16, bottom: 8, left: 0 }}>
									<CartesianGrid {...GRID_PROPS} />
									<XAxis
										dataKey="label"
										interval={0}
										tickMargin={6}
										tickFormatter={(val: string) =>
											val.length > 14 ? `${val.slice(0, 13)}…` : val
										}
										{...cartesianAxisProps()}
									/>
									<YAxis allowDecimals={false} tickMargin={6} {...cartesianAxisProps()} />
									<Tooltip
										{...chartTooltipProps({
											cursor: 'bar',
											customTooltip: ({ active, payload }) => {
												if (!active) return null
												const datum = (
													payload?.[0] as { payload?: { label: string; count: number } } | undefined
												)?.payload
												if (!datum) return null
												return (
													<ChartTooltip>
														<div className="font-semibold text-basalt-foreground">
															{datum.label}
														</div>
														<ChartTooltipRow
															label={t('tts.suites.casesUnit')}
															value={datum.count}
															color={chart.primary}
														/>
													</ChartTooltip>
												)
											},
										})}
									/>
									<Bar
										dataKey="count"
										fill={chart.primary}
										radius={BAR_RADIUS.vertical}
										{...ANIMATION_PROPS}
									/>
								</BarChart>
							</ResponsiveContainer>
						</ChartFrame>
					</LayerCard.Body>
				</LayerCard>
			) : null}

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<SuiteLogo datasetId={selectedId} size={20} />
						<span className="font-semibold text-basalt-foreground">
							{detail?.card.name ?? selectedId}
						</span>
						<CountPill count={filteredSamples.length} />
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<SearchInput
							value={search}
							onValueChange={(next) => {
								setSearch(next)
								setPage(1)
							}}
							placeholder={t('search.placeholder')}
							className="w-44"
						/>
						{detail ? (
							<>
								<Select
									value={sliceFilter}
									onValueChange={(next) => {
										setSliceFilter(next)
										setPage(1)
									}}
								>
									<SelectTrigger className="w-40">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="all">{t('tts.filter.allSlices')}</SelectItem>
										{detail.facets.slices.map((s) => (
											<SelectItem key={s} value={s}>
												{formatTtsSliceLabel(s)}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
								<Select
									value={languageFilter}
									onValueChange={(next) => {
										setLanguageFilter(next)
										setPage(1)
									}}
								>
									<SelectTrigger className="w-36">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="all">{t('tts.filter.allLanguages')}</SelectItem>
										{detail.facets.languages.map((l) => (
											<SelectItem key={l} value={l}>
												{formatLanguageBadgeLabel(l, false, locale)}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
								<Select
									value={speakerFilter}
									onValueChange={(v) => {
										setSpeakerFilter(v as 'all' | '1' | '2')
										setPage(1)
									}}
								>
									<SelectTrigger className="w-36">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="all">{t('tts.filter.allSpeakers')}</SelectItem>
										<SelectItem value="1">{t('tts.suites.singleSpeaker')}</SelectItem>
										<SelectItem value="2">{t('tts.suites.dualSpeaker')}</SelectItem>
									</SelectContent>
								</Select>
							</>
						) : null}
					</div>
				</LayerCard.Header>
				<LayerCard.Body className="divide-y divide-basalt-border/60 p-0">
					{loading ? (
						<div className="p-4">
							<CasesListSkeleton rows={6} />
						</div>
					) : filteredSamples.length === 0 ? (
						<div className="p-8">
							<Empty title={t('tts.suites.emptySamples')} size="sm" />
						</div>
					) : (
						<>
							<ListPager
								page={page}
								totalItems={filteredSamples.length}
								pageSize={pageSize}
								pageSizeOptions={[10, 20, 50]}
								onPageChange={setPage}
								onPageSizeChange={(n) => {
									setPageSize(n)
									setPage(1)
								}}
								className="px-4 py-2.5"
							/>
							{pagedSamples.map((sample) => {
								const expanded = expandedSampleId === sample.sampleId
								return (
									<div key={sample.sampleId} className="px-4 py-3">
										<div className="flex flex-wrap items-start justify-between gap-2">
											<div className="min-w-0 flex-1 space-y-1">
												<div className="flex flex-wrap items-center gap-1.5">
													<span className="font-basalt-mono text-basalt-xs font-semibold text-basalt-foreground">
														{sample.sampleId}
													</span>
													<InfoBadge tone="neutral" variant="soft" className="text-[11px]">
														{formatTtsSliceLabel(sample.slice)}
													</InfoBadge>
													<InfoBadge tone="info" variant="soft" className="text-[11px]">
														{formatLanguageBadgeLabel(sample.language, false, locale)}
													</InfoBadge>
													{sample.expectedSpeakers === 2 ? (
														<InfoBadge tone="info" variant="soft" className="text-[11px]">
															2P
														</InfoBadge>
													) : null}
												</div>
												<p
													className={`text-sm text-basalt-foreground ${
														expanded ? '' : 'line-clamp-2'
													}`}
												>
													{sample.text}
												</p>
											</div>
											<div className="flex shrink-0 items-center gap-1.5">
												<Button
													type="button"
													variant="ghost"
													size="sm"
													onClick={() => setExpandedSampleId(expanded ? null : sample.sampleId)}
												>
													{expanded
														? t('tts.suites.collapseScript')
														: t('tts.suites.previewScript')}
												</Button>
												<Button
													type="button"
													variant="outline"
													size="sm"
													onClick={() =>
														onTestSampleInPlayground(sample.text, sample.language, sample.instruct)
													}
												>
													{t('tts.suites.sendToPlayground')}
												</Button>
											</div>
										</div>

										{expanded ? (
											<div className="mt-2.5 space-y-2 rounded-basalt-md border border-basalt-border/60 bg-basalt-muted/25 p-3 text-xs">
												{sample.instruct ? (
													<div>
														<span className="font-semibold text-basalt-muted-foreground">
															{t('tts.suites.instructLabel')}:{' '}
														</span>
														<span className="text-basalt-foreground">{sample.instruct}</span>
													</div>
												) : null}
												{sample.speakers && sample.speakers.length > 0 ? (
													<div className="space-y-1">
														{sample.speakers.map((turn, idx) => (
															<div key={`${sample.sampleId}_turn_${idx}`} className="flex gap-2">
																<Badge tone="info" variant="soft" className="shrink-0">
																	{turn.speakerTag}
																</Badge>
																<span className="text-basalt-foreground">{turn.text}</span>
															</div>
														))}
													</div>
												) : null}
												{sample.tags.length > 0 ? (
													<div className="flex flex-wrap gap-1">
														{sample.tags.map((tag) => (
															<Badge
																key={tag}
																tone="neutral"
																variant="outline"
																className="text-[10px]"
															>
																{tag}
															</Badge>
														))}
													</div>
												) : null}
											</div>
										) : null}
									</div>
								)
							})}
							<ListPager
								page={page}
								totalItems={filteredSamples.length}
								pageSize={pageSize}
								onPageChange={setPage}
								className="px-4 py-2.5"
							/>
						</>
					)}
				</LayerCard.Body>
			</LayerCard>
		</div>
	)
}
