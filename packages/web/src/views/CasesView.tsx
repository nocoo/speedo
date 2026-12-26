import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DescriptionList } from '@nocoo/basalt/components/description-list'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { TAG_COLORS, TagBadge } from '@nocoo/basalt/components/tag-badge'
import { toast } from '@nocoo/basalt/components/toast'
import {
	ChevronLeft,
	ChevronRight,
	FlaskConical,
	Play,
	RotateCcw,
	Square,
} from '@nocoo/basalt/icons'
import {
	type AuditTag,
	type DatasetCatalogEntry,
	type DatasetRunSelector,
	type DatasetTier,
	type ManifestSample,
	resolvePrimarySampleMer,
} from '@speedo/shared'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { AiInsightCard } from '../components/AiInsightCard.tsx'
import { MfaWordChips } from '../components/DiffTokens.tsx'
import { ListPager } from '../components/ListPager.tsx'
import {
	CountPill,
	InfoBadge,
	InfoTooltip,
	MerBadge,
	MetricPill,
} from '../components/MetricBadges.tsx'
import { ModelChip } from '../components/ModelChip.tsx'
import { CasesListSkeleton, CrossModelHistorySkeleton } from '../components/PageSkeletons.tsx'
import { SearchInput } from '../components/SearchInput.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { SuiteLabel } from '../components/SuiteChip.tsx'
import {
	type WorkspacePageBackAction,
	WorkspacePageHeader,
} from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import {
	playFullAudioUrl,
	playWavSliceRange,
	stopAudioPlayback,
} from '../services/audio-clip-player.ts'
import {
	useCaseHistory,
	useDatasetDetail,
	useSampleAuditMutation,
} from '../services/use-speedo-hooks.ts'
import { buildCaseTargetId, summarizeCaseCrossRunSpread } from '../viewmodels/ai-insights.state.ts'
import { formatAuditTagLabel } from '../viewmodels/bad-cases.state.ts'
import { formatEvalModeLabel, formatLanguageBadgeLabel } from '../viewmodels/badge-format.state.ts'
import {
	describeLanguageTooltip,
	describeMfaTooltip,
	describeSliceTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import {
	type CaseAlignmentFilter,
	CASES_DEFAULT_PAGE_SIZE,
	type CasesFilterState,
	casesFilterToRunSelector,
	classifySampleAlignment,
	defaultCasesFilter,
	filterDatasetCases,
	formatDurationCompact,
	isLowAlignmentHealth,
	summarizeCasesAlignment,
} from '../viewmodels/cases.state.ts'
import type { NavigationState } from '../viewmodels/navigation.state.ts'
import {
	computePageBounds,
	LIST_PAGE_SIZE_OPTIONS,
	pageForItemIndex,
	resolveNextKeyboardIndex,
} from '../viewmodels/pagination.state.ts'

export function CasesView({
	datasets,
	initialDatasetId,
	initialSampleId,
	back,
	onSyncUrl,
	onTestInPlayground,
	onLaunchSelector,
}: {
	datasets: readonly DatasetCatalogEntry[]
	initialDatasetId?: string
	initialSampleId?: string
	back?: WorkspacePageBackAction
	onSyncUrl: (next: NavigationState) => void
	onTestInPlayground: (datasetId: string, sampleId: string) => void
	onLaunchSelector: (selector: DatasetRunSelector) => void
}) {
	const { locale, t } = useI18n()
	const fallbackDataset = initialDatasetId ?? datasets[0]?.datasetId ?? 'smoke-v1.0'
	const [filter, setFilter] = useState<CasesFilterState>(() => defaultCasesFilter(fallbackDataset))
	const [samples, setSamples] = useState<ManifestSample[]>([])
	const [facets, setFacets] = useState<{
		tiers: string[]
		slices: string[]
		subslices: string[]
		languages: string[]
	}>({ tiers: [], slices: [], subslices: [], languages: [] })
	const [selectedSampleId, setSelectedSampleId] = useState<string | null>(initialSampleId ?? null)
	const [playingSampleId, setPlayingSampleId] = useState<string | null>(null)
	const [playingState, setPlayingState] = useState<string | null>(null)
	const [page, setPage] = useState(1)
	const [pageSize, setPageSize] = useState<number>(CASES_DEFAULT_PAGE_SIZE)
	const pageSizeRef = useRef(pageSize)
	pageSizeRef.current = pageSize
	const casesCardRef = useRef<HTMLDivElement>(null)
	const searchInputRef = useRef<HTMLInputElement>(null)

	useEffect(() => {
		if (initialDatasetId && initialDatasetId !== filter.datasetId) {
			setFilter(defaultCasesFilter(initialDatasetId))
			setPage(1)
		}
	}, [initialDatasetId, filter.datasetId])

	useEffect(() => {
		if (initialSampleId) {
			setSelectedSampleId(initialSampleId)
		}
	}, [initialSampleId])

	const { detail: datasetDetail, loading } = useDatasetDetail(filter.datasetId, (err) =>
		toast.danger(err.message),
	)

	useEffect(() => {
		if (!datasetDetail) return
		setSamples(datasetDetail.samples)
		setFacets({
			tiers: datasetDetail.facets.tiers,
			slices: datasetDetail.facets.slices,
			subslices: datasetDetail.facets.subslices,
			languages: datasetDetail.facets.languages,
		})
		const preferred =
			initialSampleId && datasetDetail.samples.some((s) => s.sampleId === initialSampleId)
				? initialSampleId
				: (datasetDetail.samples[0]?.sampleId ?? null)
		setSelectedSampleId((prev) => {
			if (prev && datasetDetail.samples.some((s) => s.sampleId === prev)) return prev
			return preferred
		})
		if (preferred) {
			const idx = datasetDetail.samples.findIndex((s) => s.sampleId === preferred)
			if (idx >= 0) setPage(pageForItemIndex(idx, pageSizeRef.current))
		}
	}, [datasetDetail, initialSampleId])

	useEffect(() => () => stopAudioPlayback(), [])

	const sliceCounts = useMemo(() => {
		const map = new Map<string, number>()
		for (const s of samples) {
			map.set(s.tags.slice, (map.get(s.tags.slice) ?? 0) + 1)
		}
		return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
	}, [samples])

	const subsliceCounts = useMemo(() => {
		if (filter.slice === 'all') return []
		const map = new Map<string, number>()
		for (const s of samples) {
			if (s.tags.slice === filter.slice) {
				map.set(s.tags.subslice, (map.get(s.tags.subslice) ?? 0) + 1)
			}
		}
		return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
	}, [samples, filter.slice])

	const filteredSamples = useMemo(() => filterDatasetCases(samples, filter), [samples, filter])

	const pageBounds = useMemo(
		() => computePageBounds(page, filteredSamples.length, pageSize),
		[page, filteredSamples.length, pageSize],
	)
	const safePage = pageBounds.safePage
	const totalPages = pageBounds.totalPages
	const pagedSamples = useMemo(
		() => filteredSamples.slice(pageBounds.startIndex, pageBounds.endIndex),
		[filteredSamples, pageBounds.startIndex, pageBounds.endIndex],
	)

	const selectedIndex = useMemo(() => {
		if (!selectedSampleId) return filteredSamples.length > 0 ? 0 : -1
		const idx = filteredSamples.findIndex((s) => s.sampleId === selectedSampleId)
		return idx >= 0 ? idx : filteredSamples.length > 0 ? 0 : -1
	}, [filteredSamples, selectedSampleId])

	const selectedSample = selectedIndex >= 0 ? (filteredSamples[selectedIndex] ?? null) : null

	const loadedDatasetId = datasetDetail?.card.datasetId ?? null
	const historySampleId =
		loadedDatasetId === filter.datasetId &&
		selectedSample &&
		datasetDetail?.samples.some((s) => s.sampleId === selectedSample.sampleId)
			? selectedSample.sampleId
			: null
	const {
		outcomes: caseOutcomes,
		loading: loadingCaseHistory,
		reload: reloadCaseHistory,
	} = useCaseHistory(historySampleId ? filter.datasetId : null, historySampleId)
	const { saveAudit } = useSampleAuditMutation()
	const caseSpread = useMemo(() => summarizeCaseCrossRunSpread(caseOutcomes), [caseOutcomes])

	const handleApplyCaseAuditTag = async (
		runId: string,
		sampleId: string,
		tag: AuditTag,
		summary: string,
	) => {
		try {
			await saveAudit(
				runId,
				sampleId,
				tag,
				t('cases.audit.aiSuggestionPrefix', { summary: summary.slice(0, 300) }),
			)
			toast.success(
				t('cases.toast.appliedAuditTag', { tag: formatAuditTagLabel(tag, locale), sampleId }),
			)
			reloadCaseHistory()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const totalFilteredDuration = useMemo(
		() => filteredSamples.reduce((acc, s) => acc + s.audio.durationMs, 0),
		[filteredSamples],
	)
	const corpusAlignmentStats = useMemo(() => summarizeCasesAlignment(samples), [samples])
	const filteredAlignmentStats = useMemo(
		() => summarizeCasesAlignment(filteredSamples),
		[filteredSamples],
	)

	const isFiltered =
		filter.tier !== 'all' ||
		filter.slice !== 'all' ||
		filter.subslice !== 'all' ||
		filter.language !== 'all' ||
		filter.fixtureMode !== 'include' ||
		filter.alignment !== 'all' ||
		filter.search.trim().length > 0

	const updateFilter = (updater: (prev: CasesFilterState) => CasesFilterState) => {
		setFilter(updater)
		setPage(1)
	}

	const handlePageChange = useCallback((nextPage: number, scrollToCardTop = false) => {
		setPage(nextPage)
		if (scrollToCardTop) {
			casesCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
		}
	}, [])

	const selectSampleAt = useCallback(
		(idx: number) => {
			const next = filteredSamples[idx]
			if (!next) return
			setSelectedSampleId(next.sampleId)
			setPage(pageForItemIndex(idx, pageSize))
			onSyncUrl({ view: 'cases', datasetId: filter.datasetId, sampleId: next.sampleId })
		},
		[filter.datasetId, filteredSamples, onSyncUrl, pageSize],
	)

	const handleStopAudio = useCallback(() => {
		stopAudioPlayback()
		setPlayingSampleId(null)
		setPlayingState(null)
	}, [])

	const handlePlaySample = useCallback(
		async (sample: ManifestSample) => {
			setSelectedSampleId(sample.sampleId)
			if (playingSampleId === sample.sampleId && playingState === 'Full') {
				handleStopAudio()
				return
			}
			try {
				const url = `/api/stt/datasets/${encodeURIComponent(filter.datasetId)}/audio/${encodeURIComponent(sample.sampleId)}`
				setPlayingSampleId(sample.sampleId)
				setPlayingState('Full')
				await playFullAudioUrl(url, () => {
					setPlayingSampleId(null)
					setPlayingState(null)
				})
			} catch (err) {
				setPlayingSampleId(null)
				setPlayingState(null)
				toast.danger(err instanceof Error ? err.message : String(err))
			}
		},
		[filter.datasetId, handleStopAudio, playingSampleId, playingState],
	)

	const keyboardStateRef = useRef({
		selectedIndex,
		selectedSample,
		totalFiltered: filteredSamples.length,
		selectSampleAt,
		handlePlaySample,
	})
	keyboardStateRef.current = {
		selectedIndex,
		selectedSample,
		totalFiltered: filteredSamples.length,
		selectSampleAt,
		handlePlaySample,
	}

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return
			const target = e.target as HTMLElement | null
			if (
				target &&
				(target.tagName === 'INPUT' ||
					target.tagName === 'TEXTAREA' ||
					target.tagName === 'SELECT' ||
					target.isContentEditable)
			) {
				return
			}
			const curr = keyboardStateRef.current
			if (e.key === '/') {
				e.preventDefault()
				searchInputRef.current?.focus()
				return
			}
			if (e.key === ' ' && curr.selectedSample) {
				e.preventDefault()
				void curr.handlePlaySample(curr.selectedSample)
				return
			}
			const nextIdx = resolveNextKeyboardIndex(curr.selectedIndex, curr.totalFiltered, e.key)
			if (nextIdx !== null && nextIdx !== curr.selectedIndex) {
				e.preventDefault()
				curr.selectSampleAt(nextIdx)
			}
		}
		window.addEventListener('keydown', onKeyDown)
		return () => window.removeEventListener('keydown', onKeyDown)
	}, [])

	const handlePlayWord = async (startMs: number, endMs: number, label: string) => {
		if (!selectedSample) return
		try {
			const url = `/api/stt/datasets/${encodeURIComponent(filter.datasetId)}/audio/${encodeURIComponent(selectedSample.sampleId)}`
			setPlayingSampleId(selectedSample.sampleId)
			setPlayingState(label)
			await playWavSliceRange({
				url,
				clipStartMs: startMs,
				clipEndMs: endMs,
				sampleRate: selectedSample.audio.sampleRate,
				totalDurationMs: selectedSample.audio.durationMs,
				onEnded: () => {
					setPlayingSampleId(null)
					setPlayingState(null)
				},
			})
		} catch (err) {
			setPlayingSampleId(null)
			setPlayingState(null)
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const speechWindow = useMemo(() => {
		if (!selectedSample || selectedSample.audio.durationMs <= 0) return null
		const onset = selectedSample.audio.speechOnsetMs
		const offset = selectedSample.audio.speechOffsetMs
		if (onset === null || offset === null || offset <= onset) return null
		const leftPct = Math.max(0, Math.min(100, (onset / selectedSample.audio.durationMs) * 100))
		const rightPct = Math.max(
			leftPct,
			Math.min(100, (offset / selectedSample.audio.durationMs) * 100),
		)
		return { leftPct, widthPct: Math.max(2, rightPct - leftPct), onset, offset }
	}, [selectedSample])

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				back={back}
				title={t('cases.title')}
				description={t('cases.description')}
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<Select
							value={filter.datasetId}
							onValueChange={(val) => {
								setFilter(defaultCasesFilter(val))
								setPage(1)
								onSyncUrl({ view: 'cases', datasetId: val })
							}}
						>
							<SelectTrigger className="w-[280px] sm:w-[300px]">
								<SelectValue placeholder={t('cases.filter.suitePlaceholder')} />
							</SelectTrigger>
							<SelectContent>
								{datasets.map((d) => (
									<SelectItem key={d.datasetId} value={d.datasetId}>
										<SuiteLabel datasetId={d.datasetId} dataset={d} size="sm" showId showCount />
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<Button
							type="button"
							onClick={() => onLaunchSelector(casesFilterToRunSelector(filter))}
							disabled={filteredSamples.length === 0}
						>
							<Play className="mr-1.5 size-3.5" />
							{t('cases.action.runEvalCount', { count: filteredSamples.length })}
						</Button>
					</div>
				}
			/>

			<LayerCard>
				<LayerCard.Body className="space-y-3">
					<div className="flex flex-wrap items-center gap-2">
						<SearchInput
							ref={searchInputRef}
							value={filter.search}
							onValueChange={(next) => updateFilter((prev) => ({ ...prev, search: next }))}
							placeholder={t('cases.filter.searchPlaceholder')}
							className="min-w-[220px] flex-1"
						/>
						<Select
							value={filter.tier}
							onValueChange={(v) =>
								updateFilter((prev) => ({ ...prev, tier: v as DatasetTier | 'all' }))
							}
						>
							<SelectTrigger className="w-[152px]">
								<SelectValue placeholder={t('cases.filter.tierPlaceholder')} />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">{t('cases.filter.allTiers')}</SelectItem>
								{facets.tiers.map((t) => (
									<SelectItem key={t} value={t}>
										{t}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<Select
							value={filter.language}
							onValueChange={(v) => updateFilter((prev) => ({ ...prev, language: v }))}
						>
							<SelectTrigger className="w-[136px]">
								<SelectValue placeholder={t('cases.filter.langPlaceholder')} />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">{t('cases.filter.allLangs')}</SelectItem>
								{facets.languages.map((lang) => (
									<SelectItem key={lang} value={lang}>
										{lang}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<Select
							value={filter.fixtureMode}
							onValueChange={(v) =>
								updateFilter((prev) => ({
									...prev,
									fixtureMode: v as CasesFilterState['fixtureMode'],
								}))
							}
						>
							<SelectTrigger className="w-[148px]">
								<SelectValue placeholder={t('cases.title')} />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="include">{t('cases.filter.allCases')}</SelectItem>
								<SelectItem value="exclude">{t('cases.filter.speechOnly')}</SelectItem>
								<SelectItem value="only">{t('cases.filter.nonSpeech')}</SelectItem>
							</SelectContent>
						</Select>
						<Select
							value={filter.alignment}
							onValueChange={(v) =>
								updateFilter((prev) => ({ ...prev, alignment: v as CaseAlignmentFilter }))
							}
						>
							<SelectTrigger className="w-[172px]">
								<SelectValue placeholder={t('cases.filter.alignPlaceholder')} />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">{t('cases.filter.alignAll')}</SelectItem>
								<SelectItem value="aligned">
									{t('cases.filter.alignAligned', { count: corpusAlignmentStats.alignedCount })}
								</SelectItem>
								<SelectItem value="mfa_gold">
									{t('cases.filter.alignMfaGold', { count: corpusAlignmentStats.mfaGoldCount })}
								</SelectItem>
								<SelectItem value="qwen3_fa">
									{t('cases.filter.alignQwen3Fa', { count: corpusAlignmentStats.qwen3FaCount })}
								</SelectItem>
								{corpusAlignmentStats.lowHealthCount > 0 ? (
									<SelectItem value="low_health">
										{t('cases.filter.alignLowHealth', {
											count: corpusAlignmentStats.lowHealthCount,
										})}
									</SelectItem>
								) : null}
								<SelectItem value="unaligned">
									{t('cases.filter.alignUnaligned', {
										count: corpusAlignmentStats.unalignedCount,
									})}
								</SelectItem>
							</SelectContent>
						</Select>
						{isFiltered ? (
							<Button
								type="button"
								variant="ghost"
								onClick={() => {
									setFilter(defaultCasesFilter(filter.datasetId))
									setPage(1)
								}}
							>
								<RotateCcw className="mr-1 size-3.5" />
								{t('common.reset')}
							</Button>
						) : null}
					</div>

					<div className="flex flex-wrap items-center justify-between gap-2 border-t border-basalt-border/60 pt-3">
						<div className="flex flex-wrap items-center gap-1.5">
							<Button
								type="button"
								size="sm"
								variant={filter.slice === 'all' ? 'secondary' : 'outline'}
								onClick={() => updateFilter((prev) => ({ ...prev, slice: 'all', subslice: 'all' }))}
								className="gap-1.5"
							>
								<span>{t('cases.filter.all')}</span>
								<CountPill count={samples.length} />
							</Button>
							{sliceCounts.map(([sliceName, count]) => (
								<Button
									key={sliceName}
									type="button"
									size="sm"
									variant={filter.slice === sliceName ? 'secondary' : 'outline'}
									onClick={() =>
										updateFilter((prev) => ({
											...prev,
											slice: prev.slice === sliceName ? 'all' : sliceName,
											subslice: 'all',
										}))
									}
									className="gap-1.5"
								>
									<span>{sliceName}</span>
									<CountPill count={count} />
								</Button>
							))}
						</div>

						<div className="flex shrink-0 flex-wrap items-center gap-1.5">
							<MetricPill
								value={t('cases.filter.casesCount', { count: filteredSamples.length })}
								tone="info"
								tooltip={t('cases.filter.casesCountTooltip')}
							/>
							<MetricPill
								value={formatDurationCompact(totalFilteredDuration)}
								tooltip={t('cases.filter.durationTooltip')}
							/>
							<MetricPill
								value={t('cases.filter.mfaCount', { count: filteredAlignmentStats.alignedCount })}
								tone="success"
								tooltip={describeMfaTooltip(filteredAlignmentStats.alignedCount, locale)}
							/>
							{corpusAlignmentStats.lowHealthCount > 0 ? (
								<InfoTooltip
									tooltip={t('cases.filter.lowHealthPillTooltip', {
										count: corpusAlignmentStats.lowHealthCount,
									})}
								>
									<Button
										type="button"
										size="sm"
										variant={filter.alignment === 'low_health' ? 'secondary' : 'outline'}
										onClick={() =>
											updateFilter((prev) => ({
												...prev,
												alignment: prev.alignment === 'low_health' ? 'all' : 'low_health',
											}))
										}
										className={`h-6 px-2 text-basalt-xs font-medium tabular-nums hover:border-basalt-warning ${TAG_COLORS.warning.className}`}
									>
										{t('cases.filter.lowHealthPill', {
											count: corpusAlignmentStats.lowHealthCount,
										})}
									</Button>
								</InfoTooltip>
							) : null}
						</div>
					</div>

					{subsliceCounts.length > 1 ? (
						<div className="flex flex-wrap items-center gap-1.5">
							<span className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
								{t('cases.filter.subsliceLabel')}
							</span>
							<Button
								type="button"
								size="sm"
								variant={filter.subslice === 'all' ? 'secondary' : 'ghost'}
								onClick={() => updateFilter((prev) => ({ ...prev, subslice: 'all' }))}
							>
								{t('cases.filter.all')}
							</Button>
							{subsliceCounts.map(([subName, count]) => (
								<Button
									key={subName}
									type="button"
									size="sm"
									variant={filter.subslice === subName ? 'secondary' : 'ghost'}
									onClick={() =>
										updateFilter((prev) => ({
											...prev,
											subslice: prev.subslice === subName ? 'all' : subName,
										}))
									}
									className="gap-1.5"
								>
									<span>{subName}</span>
									<CountPill count={count} />
								</Button>
							))}
						</div>
					) : null}
				</LayerCard.Body>
			</LayerCard>

			<div
				ref={casesCardRef}
				className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12"
			>
				<LayerCard className="xl:col-span-7">
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<LayerCard.Title>{t('cases.title')}</LayerCard.Title>
							<CountPill count={filteredSamples.length} />
						</div>
						{totalPages > 1 ? (
							<span className="text-basalt-sm text-basalt-muted-foreground tabular-nums">
								{t('cases.list.pageOf', { page: safePage, total: totalPages })}
							</span>
						) : null}
					</LayerCard.Header>
					{!loading &&
					filteredSamples.length > 0 &&
					(totalPages > 1 || filteredSamples.length > LIST_PAGE_SIZE_OPTIONS[0]) ? (
						<div className="border-b border-basalt-border/60 bg-basalt-muted/15 px-basalt-card py-2">
							<ListPager
								page={safePage}
								totalItems={filteredSamples.length}
								pageSize={pageSize}
								onPageChange={(next) => handlePageChange(next, false)}
								pageSizeOptions={LIST_PAGE_SIZE_OPTIONS}
								onPageSizeChange={(nextSize) => {
									setPageSize(nextSize)
									setPage(1)
								}}
								ariaLabel={t('cases.list.paginationTopAria')}
							/>
						</div>
					) : null}
					{loading ? (
						<CasesListSkeleton rows={8} />
					) : pagedSamples.length === 0 ? (
						<LayerCard.Empty
							title={t('cases.empty.title')}
							description={t('cases.empty.description')}
						/>
					) : (
						<div className="divide-y divide-basalt-border/60">
							{pagedSamples.map((row) => {
								const isSelected = selectedSample?.sampleId === row.sampleId
								const isPlayingRow = playingSampleId === row.sampleId && playingState === 'Full'
								return (
									<div
										key={row.sampleId}
										className={`flex items-center gap-2.5 px-basalt-card py-2.5 transition-colors ${
											isSelected
												? 'bg-basalt-selected text-basalt-selected-foreground'
												: 'hover:bg-basalt-hover'
										}`}
									>
										<Button
											type="button"
											size="icon-sm"
											variant={isPlayingRow ? 'secondary' : 'ghost'}
											aria-pressed={isPlayingRow}
											aria-label={
												isPlayingRow
													? t('cases.list.stopAria', { id: row.sampleId })
													: t('cases.list.playAria', { id: row.sampleId })
											}
											onClick={() => {
												void handlePlaySample(row)
											}}
											className="shrink-0"
										>
											{isPlayingRow ? (
												<Square className="size-3.5" />
											) : (
												<Play className="size-3.5" />
											)}
										</Button>
										<Button
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => {
												setSelectedSampleId(row.sampleId)
												onSyncUrl({
													view: 'cases',
													datasetId: filter.datasetId,
													sampleId: row.sampleId,
												})
											}}
											className="block h-auto min-w-0 flex-1 text-left"
										>
											<div className="line-clamp-1 text-basalt-base font-medium">
												{row.groundTruth.isNonSpeechFixture ? (
													<span className="text-basalt-muted-foreground">
														{t('cases.list.nonSpeechLabel', { subslice: row.tags.subslice })}
													</span>
												) : (
													row.groundTruth.refFormatted
												)}
											</div>
											<div className="mt-1 flex flex-wrap items-center justify-between gap-2">
												<div className="flex min-w-0 flex-wrap items-center gap-2">
													<Code className="text-basalt-xs">{row.sampleId}</Code>
													<InfoTooltip tooltip={describeSliceTooltip(row.tags.slice, locale)}>
														<TagBadge name={row.tags.slice} size="sm" />
													</InfoTooltip>
													<InfoBadge
														tone={row.groundTruth.isNonSpeechFixture ? 'warning' : 'neutral'}
														variant="soft"
														tooltip={describeLanguageTooltip(
															row.groundTruth.language,
															row.groundTruth.isNonSpeechFixture,
															locale,
														)}
													>
														{formatLanguageBadgeLabel(
															row.groundTruth.language,
															row.groundTruth.isNonSpeechFixture,
															locale,
														)}
													</InfoBadge>
													{(() => {
														const alignKind = classifySampleAlignment(row)
														if (alignKind === 'mfa_gold') {
															return (
																<InfoBadge tone="success" variant="soft">
																	{t('replay.derivation.alignSourceMfa')}
																</InfoBadge>
															)
														}
														if (alignKind === 'qwen3_fa') {
															return (
																<InfoBadge tone="info" variant="soft">
																	Qwen3-FA
																</InfoBadge>
															)
														}
														return null
													})()}
													{isLowAlignmentHealth(row) && row.alignmentMeta ? (
														<InfoBadge tone="danger" variant="soft">
															Align {(row.alignmentMeta.healthScore * 100).toFixed(0)}%
														</InfoBadge>
													) : null}
												</div>
												<span className="shrink-0 text-basalt-sm text-basalt-muted-foreground tabular-nums">
													{(row.audio.durationMs / 1000).toFixed(1)}s
													{row.tags.hasWordAlignments
														? ` · ${t('cases.list.wordCount', { count: row.wordAlignments.length })}`
														: ''}
												</span>
											</div>
										</Button>
									</div>
								)
							})}
						</div>
					)}
					{totalPages > 1 ? (
						<LayerCard.Footer>
							<ListPager
								page={safePage}
								totalItems={filteredSamples.length}
								pageSize={pageSize}
								onPageChange={(next) => handlePageChange(next, true)}
								ariaLabel={t('cases.list.paginationBottomAria')}
								className="w-full"
							/>
						</LayerCard.Footer>
					) : null}
				</LayerCard>

				<div className="xl:col-span-5 xl:sticky xl:top-4">
					<LayerCard>
						<LayerCard.Header divided>
							<div className="min-w-0">
								<LayerCard.Title className="flex flex-wrap items-center gap-1.5">
									{selectedSample ? (
										<>
											<Code className="text-basalt-md">{selectedSample.sampleId}</Code>
											<InfoBadge
												tone={selectedSample.groundTruth.isNonSpeechFixture ? 'warning' : 'neutral'}
												variant="soft"
												tooltip={describeLanguageTooltip(
													selectedSample.groundTruth.language,
													selectedSample.groundTruth.isNonSpeechFixture,
													locale,
												)}
											>
												{formatLanguageBadgeLabel(
													selectedSample.groundTruth.language,
													selectedSample.groundTruth.isNonSpeechFixture,
													locale,
												)}
											</InfoBadge>
											<MetricPill
												value={`${(selectedSample.audio.durationMs / 1000).toFixed(2)}s`}
												tooltip={t('cases.inspector.durationTooltip')}
											/>
										</>
									) : (
										t('cases.inspector.title')
									)}
								</LayerCard.Title>
							</div>
							{selectedSample ? (
								<Button
									type="button"
									size="sm"
									variant="secondary"
									className="shrink-0"
									onClick={() => onTestInPlayground(filter.datasetId, selectedSample.sampleId)}
								>
									<FlaskConical className="mr-1.5 size-3.5" />
									{t('cases.inspector.playground')}
								</Button>
							) : null}
						</LayerCard.Header>

						{selectedSample ? (
							<LayerCard.Body className="space-y-4">
								<div className="space-y-2.5">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div className="flex flex-wrap items-center gap-1.5">
											<Button
												type="button"
												size="sm"
												onClick={() => void handlePlaySample(selectedSample)}
											>
												<Play className="mr-1.5 size-3.5" />
												{t('cases.inspector.play')}
											</Button>
											<Button type="button" size="sm" variant="outline" onClick={handleStopAudio}>
												<Square className="mr-1.5 size-3.5" />
												{t('cases.inspector.stop')}
											</Button>
											{playingState ? (
												<InfoBadge
													tone="info"
													variant="soft"
													dot
													className="tabular-nums"
													tooltip={t('cases.inspector.playingTooltip')}
												>
													{playingState === 'Full'
														? t('cases.inspector.playingFull')
														: playingState}
												</InfoBadge>
											) : null}
										</div>
										<div className="flex items-center gap-1">
											<Button
												type="button"
												size="icon-sm"
												variant="ghost"
												aria-label={t('cases.inspector.prevCaseAria')}
												disabled={selectedIndex <= 0}
												onClick={() => selectSampleAt(selectedIndex - 1)}
											>
												<ChevronLeft className="size-4" />
											</Button>
											<span className="px-1 text-basalt-xs font-medium text-basalt-muted-foreground tabular-nums">
												{selectedIndex + 1} / {filteredSamples.length}
											</span>
											<Button
												type="button"
												size="icon-sm"
												variant="ghost"
												aria-label={t('cases.inspector.nextCaseAria')}
												disabled={selectedIndex < 0 || selectedIndex >= filteredSamples.length - 1}
												onClick={() => selectSampleAt(selectedIndex + 1)}
											>
												<ChevronRight className="size-4" />
											</Button>
										</div>
									</div>

									{speechWindow ? (
										<div className="space-y-1.5">
											<div className="relative h-2 w-full overflow-hidden rounded-basalt-full bg-basalt-control">
												<div
													className="absolute top-0 h-full rounded-basalt-full bg-basalt-primary/70"
													style={{
														left: `${speechWindow.leftPct}%`,
														width: `${speechWindow.widthPct}%`,
													}}
												/>
											</div>
											<div className="flex items-center justify-between text-basalt-xs text-basalt-muted-foreground tabular-nums">
												<span>
													{t('cases.inspector.onset', { ms: Math.round(speechWindow.onset) })}
												</span>
												<span>
													{t('cases.inspector.offset', { ms: Math.round(speechWindow.offset) })}
												</span>
											</div>
										</div>
									) : null}
								</div>

								<div className="space-y-2.5 border-t border-basalt-border/60 pt-3">
									<div className="space-y-1 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3">
										<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
											{t('cases.inspector.formatted')}
										</div>
										<p className="text-basalt-base leading-basalt-relaxed">
											{selectedSample.groundTruth.isNonSpeechFixture
												? t('cases.inspector.nonSpeechFixture')
												: selectedSample.groundTruth.refFormatted}
										</p>
										{selectedSample.groundTruth.entities.length > 0 ? (
											<div className="flex flex-wrap gap-1.5 pt-1">
												{selectedSample.groundTruth.entities.map((ent) => (
													<InfoTooltip
														key={ent}
														tooltip={t('cases.inspector.entityTooltip', { entity: ent })}
													>
														<TagBadge name={ent} size="sm" />
													</InfoTooltip>
												))}
											</div>
										) : null}
									</div>
									<div className="space-y-1 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3">
										<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
											{t('cases.inspector.spoken')}
										</div>
										<p className="text-basalt-base leading-basalt-relaxed">
											{selectedSample.groundTruth.isNonSpeechFixture
												? t('cases.inspector.empty')
												: selectedSample.groundTruth.refSpoken}
										</p>
									</div>
								</div>

								<div className="space-y-2 border-t border-basalt-border/60 pt-3">
									<div className="flex flex-wrap items-center gap-2">
										<span className="text-basalt-sm font-medium text-basalt-muted-foreground">
											{t('cases.inspector.wordTimestamps')}
										</span>
										<CountPill
											count={t('cases.list.wordCount', {
												count: selectedSample.wordAlignments.length,
											})}
											tooltip={describeMfaTooltip(selectedSample.wordAlignments.length, locale)}
										/>
										{(() => {
											const alignKind = classifySampleAlignment(selectedSample)
											if (alignKind === 'mfa_gold') {
												return (
													<InfoBadge tone="success" variant="soft">
														{t('replay.derivation.alignSourceMfa')}
													</InfoBadge>
												)
											}
											if (alignKind === 'qwen3_fa') {
												return (
													<InfoBadge tone="info" variant="soft">
														{t('replay.derivation.alignSourceQwen3Fa')}
													</InfoBadge>
												)
											}
											return null
										})()}
										{selectedSample.alignmentMeta ? (
											<MetricPill
												label={t('replay.derivation.alignHealthLabel')}
												value={`${(selectedSample.alignmentMeta.healthScore * 100).toFixed(0)}%`}
												tone={
													selectedSample.alignmentMeta.healthScore < 0.75
														? 'danger'
														: selectedSample.alignmentMeta.healthScore < 0.9
															? 'warning'
															: 'success'
												}
											/>
										) : null}
									</div>
									<MfaWordChips
										words={selectedSample.wordAlignments}
										durationMs={selectedSample.audio.durationMs}
										onPlayWord={handlePlayWord}
									/>
								</div>

								<div className="border-t border-basalt-border/60 pt-3">
									<DescriptionList columns={2}>
										<DescriptionList.Item term={t('cases.inspector.slice')}>
											{selectedSample.tags.slice} / {selectedSample.tags.subslice}
										</DescriptionList.Item>
										<DescriptionList.Item term={t('cases.inspector.tier')}>
											{selectedSample.tier}
										</DescriptionList.Item>
										<DescriptionList.Item term={t('cases.inspector.acoustic')}>
											{selectedSample.tags.acoustic}
										</DescriptionList.Item>
										<DescriptionList.Item term={t('cases.inspector.speaker')}>
											{selectedSample.tags.speakerId}
										</DescriptionList.Item>
									</DescriptionList>
								</div>

								<div className="space-y-2 border-t border-basalt-border/60 pt-3">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div className="flex items-center gap-2">
											<span className="text-basalt-sm font-medium text-basalt-muted-foreground">
												{t('cases.history.title')}
											</span>
											<CountPill
												count={caseOutcomes.length}
												tooltip={t('cases.history.countTooltip')}
											/>
										</div>
										{caseSpread.suspectedDirtyGt ? (
											<InfoBadge
												tone="danger"
												variant="soft"
												dot
												tooltip={t('cases.history.dirtyGtTooltip')}
											>
												{t('cases.history.dirtyGt')}
											</InfoBadge>
										) : caseSpread.spreadPct !== null && caseOutcomes.length >= 2 ? (
											<InfoBadge
												tone="info"
												variant="outline"
												className="tabular-nums"
												tooltip={t('cases.history.spreadTooltip')}
											>
												{t('cases.history.spread', { pct: caseSpread.spreadPct.toFixed(1) })}
											</InfoBadge>
										) : null}
									</div>
									{loadingCaseHistory ? (
										<CrossModelHistorySkeleton rows={3} />
									) : caseOutcomes.length === 0 ? (
										<p className="text-basalt-xs text-basalt-muted-foreground">
											{t('cases.history.empty')}
										</p>
									) : (
										<div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
											{caseOutcomes.slice(0, 12).map(({ run, score }) => (
												<div
													key={run.runId}
													className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/40 px-2.5 py-2 text-basalt-xs"
												>
													<div className="flex flex-wrap items-center justify-between gap-1.5">
														<div className="flex min-w-0 items-center gap-1.5">
															<ModelChip providerId={run.providerId} size="sm" />
															<InfoBadge
																tone={run.mode === 'streaming' ? 'info' : 'neutral'}
																variant="soft"
															>
																{formatEvalModeLabel(run.mode, locale)}
															</InfoBadge>
															{score.auditTag ? (
																<InfoBadge tone="warning" variant="outline">
																	{formatAuditTagLabel(score.auditTag, locale)}
																</InfoBadge>
															) : null}
														</div>
														<div className="flex items-center gap-1.5">
															{score.extMetrics?.semanticJudgeSeverity ? (
																<InfoBadge
																	tone={
																		score.extMetrics.semanticJudgeSeverity === 'equivalent'
																			? 'success'
																			: score.extMetrics.semanticJudgeSeverity === 'minor'
																				? 'info'
																				: score.extMetrics.semanticJudgeSeverity === 'moderate'
																					? 'warning'
																					: 'danger'
																	}
																	variant="soft"
																	tooltip={
																		score.extMetrics.semanticReason ||
																		t('cases.history.semanticSeverityTooltip', {
																			severity: score.extMetrics.semanticJudgeSeverity,
																		})
																	}
																>
																	{score.extMetrics.semanticJudgeSeverity}
																</InfoBadge>
															) : null}
															<MerBadge
																pct={(() => {
																	const primary = resolvePrimarySampleMer(score)
																	return primary !== null
																		? Number((primary * 100).toFixed(2))
																		: null
																})()}
															/>
														</div>
													</div>
													<p className="mt-1 line-clamp-2 text-basalt-xs text-basalt-foreground">
														{score.hypRaw || t('cases.history.emptyTranscript')}
													</p>
												</div>
											))}
										</div>
									)}
								</div>

								<div className="border-t border-basalt-border/60 pt-3">
									<AiInsightCard
										scope="case"
										targetId={buildCaseTargetId(filter.datasetId, selectedSample.sampleId)}
										compact
										emptyHint={t('cases.ai.emptyHint')}
										onApplyAuditTag={(runId, sampleId, tag, summary) => {
											void handleApplyCaseAuditTag(runId, sampleId, tag, summary)
										}}
									/>
								</div>

								<div className="flex items-center justify-between border-t border-basalt-border/60 pt-2.5 text-basalt-xs text-basalt-muted-foreground">
									<span>{t('cases.inspector.shortcuts')}</span>
								</div>
							</LayerCard.Body>
						) : (
							<LayerCard.Empty title={t('cases.inspector.emptyTitle')} />
						)}
					</LayerCard>
				</div>
			</div>
		</div>
	)
}
