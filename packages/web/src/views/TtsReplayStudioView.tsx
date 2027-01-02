import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { Checkbox } from '@nocoo/basalt/components/checkbox'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Empty } from '@nocoo/basalt/components/empty'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { Kbd } from '@nocoo/basalt/components/kbd'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { Switch } from '@nocoo/basalt/components/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@nocoo/basalt/components/tabs'
import { toast } from '@nocoo/basalt/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { ChevronLeft, ChevronRight, Sparkles } from '@nocoo/basalt/icons'
import type {
	TtsAbVoteRecord,
	TtsAnchorItem,
	TtsHumanDefectTag,
	TtsRunSummaryItem,
} from '@speedo/shared'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'

import { CountPill, InfoBadge, RunBadge } from '../components/MetricBadges.tsx'
import { ModelLabel } from '../components/ModelChip.tsx'
import { ReplayCaseSkeleton } from '../components/PageSkeletons.tsx'
import { SearchInput } from '../components/SearchInput.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { TtsAudioPlayer, type TtsSeekRequest } from '../components/TtsAudioPlayer.tsx'
import { TtsWaveformCanvas } from '../components/TtsWaveformCanvas.tsx'
import {
	type WorkspacePageBackAction,
	WorkspacePageHeader,
} from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import {
	pauseActiveTtsAudio,
	ttsAnchorAudioUrl,
	ttsRunSampleAudioUrl,
	useTtsAbVotes,
	useTtsHumanRatingMutation,
	useTtsRunCompare,
	useTtsRunDetail,
} from '../services/use-tts-hooks.ts'
import {
	formatLanguageBadgeLabel,
	formatTtsDefectLabel,
	formatTtsSliceLabel,
} from '../viewmodels/badge-format.state.ts'
import { computeBradleyTerryElo, type TtsEloStanding } from '../viewmodels/tts-ab-elo.state.ts'
import {
	applyRatingHotkey,
	buildBlindAbDeck,
	buildTtsSampleRows,
	defaultTtsSampleFilter,
	resolveBlindVoteWinner,
	type TtsSampleSortBy,
} from '../viewmodels/tts-replay.state.ts'

const DEFECT_TAGS: TtsHumanDefectTag[] = [
	'noisy_floor',
	'abnormal_pause',
	'timbre_shift',
	'env_shift',
	'edge_silence',
	'loudness_jump',
	'mispronunciation',
	'robotic',
]

const RATING_STEPS = [0, 1, 2, 2.5, 3, 3.5, 4, 4.5, 5] as const

export function TtsReplayStudioView({
	runs,
	anchors,
	initialTab,
	initialRunId,
	initialCompareRunId,
	initialSampleId,
	back,
	onSyncUrl,
	onRefreshOverview,
}: {
	runs: readonly TtsRunSummaryItem[]
	anchors: readonly TtsAnchorItem[]
	initialTab: 'detail' | 'replay' | 'ab'
	initialRunId?: string
	initialCompareRunId?: string
	initialSampleId?: string
	back?: WorkspacePageBackAction
	onSyncUrl: (next: {
		tab?: string
		runId?: string
		compareRunId?: string
		sampleId?: string
	}) => void
	onRefreshOverview: () => void
}) {
	const onlyDefectsId = useId()
	const defectTagPrefix = useId()
	const loudnessSwitchId = useId()
	const revealSwitchId = useId()
	const { locale, t } = useI18n()
	const completedRuns = useMemo(() => runs.filter((r) => r.run.status === 'completed'), [runs])

	const [tab, setTab] = useState<'detail' | 'replay' | 'ab'>(initialTab)
	const [runId, setRunId] = useState(
		initialRunId && completedRuns.some((r) => r.run.runId === initialRunId)
			? initialRunId
			: (completedRuns[0]?.run.runId ?? ''),
	)
	const [compareRunId, setCompareRunId] = useState(
		initialCompareRunId && completedRuns.some((r) => r.run.runId === initialCompareRunId)
			? initialCompareRunId
			: (completedRuns[1]?.run.runId ?? ''),
	)
	const [sampleFilter, setSampleFilter] = useState(defaultTtsSampleFilter)
	const [selectedSampleKey, setSelectedSampleKey] = useState<string>('')

	// Replay + Rating Studio state
	const [currentSec, setCurrentSec] = useState(0)
	const [seekRequest, setSeekRequest] = useState<TtsSeekRequest | null>(null)
	const [selectedAnchor, setSelectedAnchor] = useState(anchors[0]?.filename ?? '')
	const [draftScore, setDraftScore] = useState<number>(4)
	const [draftTags, setDraftTags] = useState<TtsHumanDefectTag[]>([])
	const [draftNote, setDraftNote] = useState('')

	// Blind A/B Arena state
	const [loudnessMatched, setLoudnessMatched] = useState(true)
	const [revealIdentities, setRevealIdentities] = useState(false)
	const [abIndex, setAbIndex] = useState(0)
	const [eloSourceFilter, setEloSourceFilter] = useState<'all' | 'human' | 'audio_llm_pairwise'>(
		'all',
	)

	useEffect(() => {
		setTab(initialTab)
	}, [initialTab])

	useEffect(() => {
		if (initialRunId && completedRuns.some((r) => r.run.runId === initialRunId)) {
			setRunId(initialRunId)
		} else if (!completedRuns.some((r) => r.run.runId === runId) && completedRuns[0]) {
			setRunId(completedRuns[0].run.runId)
		}
	}, [completedRuns, initialRunId, runId])

	useEffect(() => {
		if (initialCompareRunId && completedRuns.some((r) => r.run.runId === initialCompareRunId)) {
			setCompareRunId(initialCompareRunId)
		}
	}, [completedRuns, initialCompareRunId])

	useEffect(() => {
		if (anchors[0] && !anchors.some((a) => a.filename === selectedAnchor)) {
			setSelectedAnchor(anchors[0].filename)
		}
	}, [anchors, selectedAnchor])

	const { detail, loading, reload: reloadDetail } = useTtsRunDetail(runId)
	const { detail: compareDetail } = useTtsRunDetail(
		compareRunId && compareRunId !== runId ? compareRunId : null,
	)
	const {
		result: compareResult,
		judgingPairwise,
		runPairwiseJudge,
	} = useTtsRunCompare(runId, compareRunId)
	const { saving: savingRating, saveRating, clearRating } = useTtsHumanRatingMutation()
	const {
		votes: abVotes,
		submitting: submittingVote,
		submitVote,
	} = useTtsAbVotes(detail?.run.datasetId)

	const sampleRows = useMemo(
		() => (detail ? buildTtsSampleRows(detail, sampleFilter) : []),
		[detail, sampleFilter],
	)

	useEffect(() => {
		if (sampleRows.length === 0) {
			setSelectedSampleKey('')
			return
		}
		if (initialSampleId && initialSampleId !== '__first__') {
			const match = sampleRows.find((r) => r.sample.sampleId === initialSampleId)
			if (match) {
				setSelectedSampleKey(`${match.sample.sampleId}::${match.score.repeatIndex}`)
				return
			}
		}
		const exists = sampleRows.some(
			(r) => `${r.sample.sampleId}::${r.score.repeatIndex}` === selectedSampleKey,
		)
		if (!exists && sampleRows[0]) {
			setSelectedSampleKey(`${sampleRows[0].sample.sampleId}::${sampleRows[0].score.repeatIndex}`)
		}
	}, [sampleRows, initialSampleId, selectedSampleKey])

	const currentSampleIdx = useMemo(
		() =>
			Math.max(
				0,
				sampleRows.findIndex(
					(r) => `${r.sample.sampleId}::${r.score.repeatIndex}` === selectedSampleKey,
				),
			),
		[sampleRows, selectedSampleKey],
	)
	const currentRow = sampleRows[currentSampleIdx] ?? null

	useEffect(() => {
		if (!currentRow) return
		setCurrentSec(0)
		setSeekRequest(null)
		setDraftScore(currentRow.humanRating?.score05 ?? 4)
		setDraftTags(currentRow.humanRating?.defectTags ?? [])
		setDraftNote(currentRow.humanRating?.note ?? '')
	}, [currentRow])

	const selectSampleByIndex = useCallback(
		(idx: number) => {
			const target = sampleRows[idx]
			if (!target) return
			setSelectedSampleKey(`${target.sample.sampleId}::${target.score.repeatIndex}`)
			onSyncUrl({
				tab,
				runId,
				compareRunId: compareRunId || undefined,
				sampleId: target.sample.sampleId,
			})
		},
		[sampleRows, onSyncUrl, tab, runId, compareRunId],
	)

	// Keyboard shortcuts on Replay & Rating tab (disabled when typing inside inputs)
	useEffect(() => {
		if (tab !== 'replay' || !currentRow) return
		const onKeyDown = (e: KeyboardEvent) => {
			const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase()
			if (tag === 'input' || tag === 'textarea' || tag === 'select') return
			const nextScore = applyRatingHotkey(draftScore, e.key)
			if (nextScore !== null) {
				e.preventDefault()
				setDraftScore(nextScore)
				return
			}
			if (e.key === 'n' || e.key === 'N') {
				e.preventDefault()
				if (currentSampleIdx + 1 < sampleRows.length) selectSampleByIndex(currentSampleIdx + 1)
			} else if (e.key === 'p' || e.key === 'P') {
				e.preventDefault()
				if (currentSampleIdx > 0) selectSampleByIndex(currentSampleIdx - 1)
			} else if (e.key === ' ') {
				e.preventDefault()
				pauseActiveTtsAudio()
			}
		}
		window.addEventListener('keydown', onKeyDown)
		return () => window.removeEventListener('keydown', onKeyDown)
	}, [tab, currentRow, draftScore, currentSampleIdx, sampleRows.length, selectSampleByIndex])

	const handleSaveHumanRating = async () => {
		if (!currentRow || !detail) return
		try {
			await saveRating(detail.run.runId, currentRow.sample.sampleId, {
				repeatIndex: currentRow.score.repeatIndex,
				score05: draftScore,
				defectTags: draftTags,
				note: draftNote.trim() || null,
			})
			toast.success(
				t('tts.replay.ratingSavedToast', {
					sampleId: currentRow.sample.sampleId,
					score: draftScore.toFixed(1),
				}),
			)
			reloadDetail()
			onRefreshOverview()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const handleClearHumanRating = async () => {
		if (!currentRow || !detail) return
		try {
			await clearRating(detail.run.runId, currentRow.sample.sampleId, currentRow.score.repeatIndex)
			toast.success(t('tts.replay.ratingClearedToast'))
			reloadDetail()
			onRefreshOverview()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const blindDeck = useMemo(
		() => (detail && compareDetail ? buildBlindAbDeck(detail, compareDetail) : []),
		[detail, compareDetail],
	)
	const currentAbItem = blindDeck[abIndex % Math.max(1, blindDeck.length)] ?? null

	const runLabels = useMemo(() => {
		const map: Record<string, string> = {}
		for (const item of completedRuns) {
			map[item.run.runId] = `${item.run.providerId} (${item.run.voiceId})`
		}
		return map
	}, [completedRuns])

	const eloStandings = useMemo(
		() =>
			computeBradleyTerryElo(abVotes as TtsAbVoteRecord[], {
				sourceFilter: eloSourceFilter,
				runLabels,
				iterations: 400,
			}),
		[abVotes, eloSourceFilter, runLabels],
	)

	const handleAbVote = async (choice: 'left' | 'right' | 'tie' | 'both_bad') => {
		if (!currentAbItem || !detail || !compareDetail) return
		const winner = resolveBlindVoteWinner(choice, currentAbItem.swapped)
		try {
			await submitVote({
				datasetId: detail.run.datasetId,
				sampleId: currentAbItem.sampleId,
				runAId: detail.run.runId,
				runBId: compareDetail.run.runId,
				winner,
				source: 'human',
				loudnessMatched,
			})
			toast.success(t('tts.ab.voteRecordedToast'))
			if (blindDeck.length > 0) {
				setAbIndex((prev) => (prev + 1) % blindDeck.length)
			}
			onRefreshOverview()
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const eloColumns: DataTableColumn<TtsEloStanding>[] = [
		{
			id: 'label',
			header: t('tts.col.modelVoice'),
			accessor: (s) => {
				const runSummary = completedRuns.find((r) => r.run.runId === s.runId)
				return runSummary ? (
					<div className="flex items-center gap-2">
						<RunBadge
							runId={s.runId}
							providerId={runSummary.run.providerId}
							showTime={false}
							interactive={false}
						/>
						<div className="min-w-0">
							<ModelLabel providerId={runSummary.run.providerId} size="sm" />
							<div className="truncate font-basalt-mono text-basalt-xs text-basalt-muted-foreground">
								{runSummary.run.voiceId}
							</div>
						</div>
					</div>
				) : (
					<span className="font-medium text-basalt-foreground">{s.label}</span>
				)
			},
			sortValue: (s) => s.label,
		},
		{
			id: 'elo',
			header: t('tts.col.elo'),
			textAlign: 'end',
			accessor: (s) => (
				<span className="font-basalt-mono font-semibold tabular-nums">
					{s.elo.toFixed(1)}{' '}
					<span className="text-xs font-normal text-basalt-muted-foreground">
						[{s.ci95Low.toFixed(0)}–{s.ci95High.toFixed(0)}]
					</span>
				</span>
			),
			sortValue: (s) => s.elo,
		},
		{
			id: 'wtl',
			header: 'W / L / T / BB',
			textAlign: 'end',
			accessor: (s) => (
				<span className="font-basalt-mono text-xs tabular-nums">
					{s.wins} / {s.losses} / {s.ties} / {s.bothBad}
				</span>
			),
			sortValue: (s) => s.wins,
		},
	]

	const sampleAudioUrl =
		detail && currentRow
			? ttsRunSampleAudioUrl(
					detail.run.runId,
					currentRow.sample.sampleId,
					currentRow.score.repeatIndex,
				)
			: null

	return (
		<div className="space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title={t('nav.tts.replay')}
				description={t('tts.replay.subtitle')}
				back={back}
			/>

			<Tabs
				value={tab}
				onValueChange={(next) => {
					const tVal = next as 'detail' | 'replay' | 'ab'
					setTab(tVal)
					onSyncUrl({
						tab: tVal,
						runId: runId || undefined,
						compareRunId: compareRunId || undefined,
						sampleId: currentRow?.sample.sampleId,
					})
				}}
			>
				<div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
					<TabsList>
						<TabsTrigger value="detail">{t('tts.replay.tab.detail')}</TabsTrigger>
						<TabsTrigger value="replay">{t('tts.replay.tab.replay')}</TabsTrigger>
						<TabsTrigger value="ab">{t('tts.replay.tab.ab')}</TabsTrigger>
					</TabsList>

					<div className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-2 sm:w-auto">
						<Select
							value={runId}
							onValueChange={(next) => {
								setRunId(next)
								onSyncUrl({ tab, runId: next, compareRunId: compareRunId || undefined })
							}}
						>
							<SelectTrigger
								className="w-full min-w-0 max-w-full sm:w-60"
								aria-label={t('tts.replay.primaryRunLabel')}
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{completedRuns.map((r) => (
									<SelectItem key={r.run.runId} value={r.run.runId}>
										<span className="inline-flex min-w-0 max-w-full items-center gap-2 overflow-hidden">
											<ModelLabel providerId={r.run.providerId} size="sm" />
											<span className="truncate text-basalt-muted-foreground">
												({r.run.voiceId}) · {r.run.datasetId}
											</span>
										</span>
									</SelectItem>
								))}
							</SelectContent>
						</Select>

						<Select
							value={compareRunId || '__none__'}
							onValueChange={(next) => {
								const val = next === '__none__' ? '' : next
								setCompareRunId(val)
								onSyncUrl({ tab, runId: runId || undefined, compareRunId: val || undefined })
							}}
						>
							<SelectTrigger
								className="w-full min-w-0 max-w-full sm:w-60"
								aria-label={t('tts.replay.compareRunLabel')}
							>
								<SelectValue placeholder={t('tts.replay.noCompareRun')} />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="__none__">{t('tts.replay.noCompareRun')}</SelectItem>
								{completedRuns
									.filter((r) => r.run.runId !== runId)
									.map((r) => (
										<SelectItem key={r.run.runId} value={r.run.runId}>
											<span className="inline-flex min-w-0 max-w-full items-center gap-2 overflow-hidden">
												<ModelLabel providerId={r.run.providerId} size="sm" />
												<span className="truncate text-basalt-muted-foreground">
													({r.run.voiceId})
												</span>
											</span>
										</SelectItem>
									))}
							</SelectContent>
						</Select>
					</div>
				</div>

				{/* TAB 1: RUN DETAIL & PAIRED BOOTSTRAP COMPARISON */}
				<TabsContent value="detail" className="mt-4 space-y-basalt-layout">
					{loading ? (
						<ReplayCaseSkeleton />
					) : !detail ? (
						<LayerCard>
							<LayerCard.Empty title={t('tts.replay.emptyRunDetail')} />
						</LayerCard>
					) : (
						<>
							{compareResult ? (
								<LayerCard>
									<LayerCard.Header divided>
										<div className="flex items-center gap-2">
											<span className="font-semibold text-basalt-foreground">
												{t('tts.compare.title')}
											</span>
											<CountPill count={compareResult.pairedSampleCount} />
										</div>
										<Button
											type="button"
											variant="outline"
											size="sm"
											disabled={judgingPairwise}
											onClick={() => void runPairwiseJudge(true)}
										>
											<Sparkles className="size-3.5" />
											{judgingPairwise
												? t('tts.compare.judgingPairwise')
												: t('tts.compare.runPairwiseBtn')}
										</Button>
									</LayerCard.Header>
									<LayerCard.Body className="grid grid-cols-1 gap-3 md:grid-cols-3">
										{Object.values(compareResult.metrics).map((m) => (
											<div
												key={m.metric}
												className="rounded-basalt-md border border-basalt-border/70 p-3 text-xs"
											>
												<div className="font-semibold text-basalt-foreground">{m.metric}</div>
												<div className="mt-1 font-basalt-mono tabular-nums">
													Δ {m.delta !== null ? m.delta.toFixed(3) : 'N/A'}
													{m.ci95Low !== null && m.ci95High !== null
														? ` [${m.ci95Low.toFixed(3)}, ${m.ci95High.toFixed(3)}]`
														: ''}
												</div>
												{m.significant ? (
													<Badge tone="info" variant="soft" className="mt-1">
														p &lt; 0.05
													</Badge>
												) : null}
											</div>
										))}
									</LayerCard.Body>
								</LayerCard>
							) : null}

							<LayerCard>
								<LayerCard.Header divided>
									<div className="flex items-center gap-2">
										<span className="font-semibold text-basalt-foreground">
											{t('tts.replay.samplesTitle')}
										</span>
										<CountPill count={sampleRows.length} />
									</div>
									<div className="flex flex-wrap items-center gap-2">
										<SearchInput
											value={sampleFilter.search}
											onValueChange={(search) => setSampleFilter((p) => ({ ...p, search }))}
											placeholder={t('search.placeholder')}
											className="w-48"
										/>
										<Select
											value={sampleFilter.sortBy}
											onValueChange={(v) =>
												setSampleFilter((p) => ({ ...p, sortBy: v as TtsSampleSortBy }))
											}
										>
											<SelectTrigger className="w-40">
												<SelectValue />
											</SelectTrigger>
											<SelectContent>
												<SelectItem value="defects">{t('tts.replay.sortDefects')}</SelectItem>
												<SelectItem value="lufs_drift">{t('tts.replay.sortLufsDrift')}</SelectItem>
												<SelectItem value="snr_asc">{t('tts.replay.sortSnrAsc')}</SelectItem>
												<SelectItem value="mer_desc">{t('tts.replay.sortMerDesc')}</SelectItem>
												<SelectItem value="human_asc">{t('tts.replay.sortHumanAsc')}</SelectItem>
												<SelectItem value="sample_id">{t('tts.replay.sortSampleId')}</SelectItem>
											</SelectContent>
										</Select>
										<div className="flex items-center gap-2 text-xs">
											<Switch
												id={onlyDefectsId}
												size="sm"
												checked={sampleFilter.onlyDefects}
												onCheckedChange={(onlyDefects) =>
													setSampleFilter((p) => ({ ...p, onlyDefects }))
												}
											/>
											<label htmlFor={onlyDefectsId} className="cursor-pointer">
												{t('tts.replay.onlyDefects')}
											</label>
										</div>
									</div>
								</LayerCard.Header>
								<div className="divide-y divide-basalt-border/60">
									{sampleRows.map((row, idx) => (
										<div
											key={`${row.sample.sampleId}_${row.score.repeatIndex}`}
											className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-basalt-xs"
										>
											<div className="min-w-0 flex-1 space-y-1">
												<div className="flex flex-wrap items-center gap-2">
													<span className="font-basalt-mono font-semibold text-basalt-foreground">
														{row.sample.sampleId}
													</span>
													<InfoBadge tone="neutral" variant="soft">
														{formatTtsSliceLabel(row.sample.slice)}
													</InfoBadge>
													{row.humanRating ? (
														<InfoBadge tone="info" variant="soft" className="tabular-nums">
															MOS {row.humanRating.score05.toFixed(1)}
														</InfoBadge>
													) : null}
													{row.score.defectFlags.map((flag) => (
														<InfoBadge key={flag} tone="warning" variant="soft">
															{formatTtsDefectLabel(flag)}
														</InfoBadge>
													))}
												</div>
												<p className="line-clamp-1 text-basalt-muted-foreground">
													{row.sample.text}
												</p>
											</div>
											<div className="flex shrink-0 items-center gap-2 font-basalt-mono tabular-nums">
												<span>
													{row.score.lufsIntegrated !== null
														? `${row.score.lufsIntegrated.toFixed(1)} LUFS`
														: '—'}
												</span>
												<span>
													{row.score.snrDb !== null ? `${row.score.snrDb.toFixed(1)} dB` : '—'}
												</span>
												<Button
													type="button"
													size="sm"
													variant="outline"
													onClick={() => {
														setTab('replay')
														selectSampleByIndex(idx)
													}}
												>
													{t('tts.replay.openReplayBtn')}
												</Button>
											</div>
										</div>
									))}
								</div>
							</LayerCard>
						</>
					)}
				</TabsContent>

				{/* TAB 2: SAMPLE REPLAY, ANCHOR & KEYBOARD RATING STUDIO */}
				<TabsContent value="replay" className="mt-4 space-y-basalt-layout">
					{!detail || !currentRow ? (
						<LayerCard>
							<LayerCard.Empty title={t('tts.replay.emptySamples')} />
						</LayerCard>
					) : (
						<>
							<LayerCard>
								<LayerCard.Header divided>
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-basalt-mono font-semibold text-basalt-foreground">
											{currentRow.sample.sampleId}
										</span>
										<InfoBadge tone="info" variant="soft">
											{formatLanguageBadgeLabel(currentRow.sample.language, false, locale)}
										</InfoBadge>
										<InfoBadge tone="neutral" variant="soft">
											{formatTtsSliceLabel(currentRow.sample.slice)}
										</InfoBadge>
										{currentRow.score.sampleRate ? (
											<Badge tone="neutral" variant="outline">
												{(currentRow.score.sampleRate / 1000).toFixed(1).replace(/\.0$/, '')}kHz
											</Badge>
										) : null}
									</div>
									<div className="flex items-center gap-2">
										<Button
											type="button"
											variant="outline"
											size="sm"
											disabled={currentSampleIdx <= 0}
											onClick={() => selectSampleByIndex(currentSampleIdx - 1)}
										>
											<ChevronLeft className="size-3.5" />
											{t('tts.replay.prevBtn')}
										</Button>
										<span className="px-2 font-basalt-mono text-xs tabular-nums text-basalt-muted-foreground">
											{currentSampleIdx + 1} / {sampleRows.length}
										</span>
										<Button
											type="button"
											variant="outline"
											size="sm"
											disabled={currentSampleIdx + 1 >= sampleRows.length}
											onClick={() => selectSampleByIndex(currentSampleIdx + 1)}
										>
											{t('tts.replay.nextBtn')}
											<ChevronRight className="size-3.5" />
										</Button>
									</div>
								</LayerCard.Header>
								<LayerCard.Body className="space-y-4">
									<p className="rounded-basalt-md border border-basalt-border/60 bg-basalt-muted/20 p-3 text-sm text-basalt-foreground">
										{currentRow.sample.text}
									</p>

									{sampleAudioUrl ? (
										<div className="space-y-3">
											<TtsWaveformCanvas
												audioUrl={sampleAudioUrl}
												durationMs={currentRow.score.audioDurationMs ?? 3000}
												currentSec={currentSec}
												anomalySpans={currentRow.score.anomalySpans}
												onSeekSec={(sec) =>
													setSeekRequest((p) => ({ seq: (p?.seq ?? 0) + 1, startSec: sec }))
												}
												onSeekSpan={(startSec, endSec) =>
													setSeekRequest((p) => ({
														seq: (p?.seq ?? 0) + 1,
														startSec,
														endSec,
													}))
												}
											/>
											<TtsAudioPlayer
												src={sampleAudioUrl}
												durationHintMs={currentRow.score.audioDurationMs}
												lufsIntegrated={currentRow.score.lufsIntegrated}
												seekRequest={seekRequest}
												onTimeUpdate={(sec) => setCurrentSec(sec)}
											/>
										</div>
									) : null}

									<StatGrid columns={4}>
										<StatCard
											label="LUFS"
											value={
												currentRow.score.lufsIntegrated !== null
													? currentRow.score.lufsIntegrated.toFixed(1)
													: 'N/A'
											}
										/>
										<StatCard
											label="SNR"
											value={
												currentRow.score.snrDb !== null
													? `${currentRow.score.snrDb.toFixed(1)} dB`
													: 'N/A'
											}
										/>
										<StatCard
											label="STT Norm MER"
											value={
												currentRow.score.sttNormMer !== null
													? `${(currentRow.score.sttNormMer * 100).toFixed(2)}%`
													: 'N/A'
											}
										/>
										<StatCard
											label={t('tts.replay.leadTrailLabel')}
											value={`${currentRow.score.leadingSilenceMs ?? 0} / ${currentRow.score.trailingSilenceMs ?? 0} ms`}
										/>
									</StatGrid>
								</LayerCard.Body>
							</LayerCard>

							<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-12">
								{/* Human Rating Studio */}
								<LayerCard className="min-w-0 xl:col-span-7">
									<LayerCard.Header divided>
										<span className="font-semibold text-basalt-foreground">
											{t('tts.replay.ratingStudioTitle')}
										</span>
										<div className="flex items-center gap-2 text-xs text-basalt-muted-foreground">
											<Kbd>0</Kbd>–<Kbd>5</Kbd> <Kbd>.</Kbd> <Kbd>N</Kbd>/<Kbd>P</Kbd>
										</div>
									</LayerCard.Header>
									<LayerCard.Body className="space-y-4">
										<div className="flex flex-wrap items-center gap-2">
											{RATING_STEPS.map((val) => (
												<Button
													key={val}
													type="button"
													size="sm"
													variant={draftScore === val ? 'default' : 'outline'}
													className="font-basalt-mono tabular-nums"
													onClick={() => setDraftScore(val)}
												>
													{val.toFixed(1).replace(/\.0$/, '')}
												</Button>
											))}
										</div>

										<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
											{DEFECT_TAGS.map((tag) => {
												const tagCbId = `${defectTagPrefix}_${tag}`
												return (
													<div
														key={tag}
														className="flex items-center gap-2 rounded-basalt-sm border border-basalt-border/60 px-3 py-2 text-xs"
													>
														<Checkbox
															id={tagCbId}
															checked={draftTags.includes(tag)}
															onCheckedChange={(checked) =>
																setDraftTags((prev) =>
																	checked ? [...prev, tag] : prev.filter((x) => x !== tag),
																)
															}
														/>
														<label htmlFor={tagCbId} className="cursor-pointer truncate">
															{formatTtsDefectLabel(tag)}
														</label>
													</div>
												)
											})}
										</div>

										<Field label={t('tts.replay.noteLabel')}>
											<Input
												value={draftNote}
												onChange={(e) => setDraftNote(e.target.value)}
												placeholder={t('tts.replay.notePlaceholder')}
											/>
										</Field>

										<div className="flex flex-wrap items-center gap-2">
											<Button
												type="button"
												disabled={savingRating}
												onClick={() => void handleSaveHumanRating()}
											>
												{t('tts.replay.saveRatingBtn')} ({draftScore.toFixed(1)})
											</Button>
											{currentRow.humanRating ? (
												<Button
													type="button"
													variant="outline"
													disabled={savingRating}
													onClick={() => void handleClearHumanRating()}
												>
													{t('common.clear')}
												</Button>
											) : null}
										</div>
									</LayerCard.Body>
								</LayerCard>

								{/* Real-Podcast 5.0 Anchor + STT Diff */}
								<div className="min-w-0 space-y-basalt-layout xl:col-span-5">
									<LayerCard>
										<LayerCard.Header divided>
											<span className="font-semibold text-basalt-foreground">
												{t('tts.replay.anchorTitle')}
											</span>
											<Badge tone="success" variant="soft">
												MOS 5.0 Ref
											</Badge>
										</LayerCard.Header>
										<LayerCard.Body className="space-y-3">
											{anchors.length === 0 ? (
												<div className="text-xs text-basalt-muted-foreground">
													{t('tts.replay.anchorEmpty')}
												</div>
											) : (
												<>
													<Select value={selectedAnchor} onValueChange={setSelectedAnchor}>
														<SelectTrigger aria-label={t('tts.replay.anchorTitle')}>
															<SelectValue />
														</SelectTrigger>
														<SelectContent>
															{anchors.map((a) => (
																<SelectItem key={a.filename} value={a.filename}>
																	{a.filename}
																</SelectItem>
															))}
														</SelectContent>
													</Select>
													{selectedAnchor ? (
														<TtsAudioPlayer compact src={ttsAnchorAudioUrl(selectedAnchor)} />
													) : null}
												</>
											)}
										</LayerCard.Body>
									</LayerCard>

									{currentRow.score.audioJudge ? (
										<LayerCard>
											<LayerCard.Header divided>
												<span className="font-semibold text-basalt-foreground">
													{t('tts.replay.audioJudgeTitle')}
												</span>
												<Badge tone="info" variant="soft" className="tabular-nums">
													{currentRow.score.audioJudge.overall.toFixed(1)} / 5
												</Badge>
											</LayerCard.Header>
											<LayerCard.Body className="space-y-2 text-xs">
												<div className="grid grid-cols-2 gap-2 font-basalt-mono tabular-nums">
													<div>
														{t('tts.replay.judgeNaturalness')}:{' '}
														{currentRow.score.audioJudge.naturalness.toFixed(1)}
													</div>
													<div>
														{t('tts.replay.judgeProsody')}:{' '}
														{currentRow.score.audioJudge.prosody.toFixed(1)}
													</div>
													<div>
														{t('tts.replay.judgeCleanliness')}:{' '}
														{currentRow.score.audioJudge.acousticCleanliness.toFixed(1)}
													</div>
													<div>
														{t('tts.replay.judgeConsistency')}:{' '}
														{currentRow.score.audioJudge.consistency.toFixed(1)}
													</div>
													<div>
														{t('tts.replay.judgePronunciation')}:{' '}
														{currentRow.score.audioJudge.pronunciationTn.toFixed(1)}
													</div>
												</div>
												{currentRow.score.dnsmosOvrl !== null ||
												currentRow.score.utmosScore !== null ||
												currentRow.score.speakerSimRef !== null ? (
													<div className="flex flex-wrap gap-2 pt-1 font-basalt-mono tabular-nums">
														{currentRow.score.dnsmosOvrl !== null ? (
															<Badge tone="neutral" variant="soft">
																DNSMOS {currentRow.score.dnsmosOvrl.toFixed(2)}
															</Badge>
														) : null}
														{currentRow.score.utmosScore !== null ? (
															<Badge tone="neutral" variant="soft">
																UTMOS {currentRow.score.utmosScore.toFixed(2)}
															</Badge>
														) : null}
														{currentRow.score.speakerSimRef !== null ? (
															<Badge tone="neutral" variant="soft">
																SIM {currentRow.score.speakerSimRef.toFixed(2)}
															</Badge>
														) : null}
													</div>
												) : null}
												{currentRow.score.audioJudge.notes ? (
													<p className="text-basalt-muted-foreground">
														{currentRow.score.audioJudge.notes}
													</p>
												) : null}
											</LayerCard.Body>
										</LayerCard>
									) : null}

									{currentRow.score.sttHypRaw ? (
										<LayerCard>
											<LayerCard.Header divided>
												<span className="font-semibold text-basalt-foreground">
													{t('tts.replay.sttCheckTitle')}
												</span>
												{currentRow.score.sttModelUsed ? (
													<Badge tone="neutral" variant="soft">
														{currentRow.score.sttModelUsed}
													</Badge>
												) : null}
											</LayerCard.Header>
											<LayerCard.Body className="space-y-2 text-xs">
												<div className="text-basalt-muted-foreground">
													{currentRow.score.sttHypRaw}
												</div>
											</LayerCard.Body>
										</LayerCard>
									) : null}
								</div>
							</div>
						</>
					)}
				</TabsContent>

				{/* TAB 3: BLIND A/B ARENA & BRADLEY-TERRY ELO */}
				<TabsContent value="ab" className="mt-4 space-y-basalt-layout">
					<LayerCard>
						<LayerCard.Header divided>
							<div className="flex flex-wrap items-center gap-2">
								<span className="font-semibold text-basalt-foreground">
									{t('tts.ab.arenaTitle')}
								</span>
								<CountPill count={blindDeck.length} />
							</div>
							<div className="flex flex-wrap items-center gap-3">
								<div className="flex items-center gap-2 text-xs">
									<Switch
										id={loudnessSwitchId}
										size="sm"
										checked={loudnessMatched}
										onCheckedChange={setLoudnessMatched}
										aria-label={t('tts.ab.loudnessMatchToggle')}
									/>
									<label htmlFor={loudnessSwitchId} className="cursor-pointer">
										{t('tts.ab.loudnessMatchToggle')}
									</label>
								</div>
								<div className="flex items-center gap-2 text-xs">
									<Switch
										id={revealSwitchId}
										size="sm"
										checked={revealIdentities}
										onCheckedChange={setRevealIdentities}
									/>
									<label htmlFor={revealSwitchId} className="cursor-pointer">
										{t('tts.ab.revealToggle')}
									</label>
								</div>
							</div>
						</LayerCard.Header>
						{!currentAbItem ? (
							<LayerCard.Empty title={t('tts.ab.selectTwoRuns')} />
						) : (
							<LayerCard.Body className="space-y-4">
								<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-muted/20 p-3">
									<div className="flex items-center justify-between gap-2 text-xs text-basalt-muted-foreground">
										<span className="font-basalt-mono">{currentAbItem.sampleId}</span>
										<span>
											{(abIndex % blindDeck.length) + 1} / {blindDeck.length}
										</span>
									</div>
									<p className="mt-1 text-sm text-basalt-foreground">{currentAbItem.text}</p>
								</div>

								<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
									<TtsAudioPlayer
										title={
											revealIdentities
												? (runLabels[currentAbItem.leftRunId] ?? t('tts.ab.clipALabel'))
												: t('tts.ab.clipALabel')
										}
										src={ttsRunSampleAudioUrl(currentAbItem.leftRunId, currentAbItem.sampleId, 0)}
										durationHintMs={currentAbItem.leftDurationMs}
										lufsIntegrated={currentAbItem.leftLufs}
										loudnessMatch={loudnessMatched}
									/>
									<TtsAudioPlayer
										title={
											revealIdentities
												? (runLabels[currentAbItem.rightRunId] ?? t('tts.ab.clipBLabel'))
												: t('tts.ab.clipBLabel')
										}
										src={ttsRunSampleAudioUrl(currentAbItem.rightRunId, currentAbItem.sampleId, 0)}
										durationHintMs={currentAbItem.rightDurationMs}
										lufsIntegrated={currentAbItem.rightLufs}
										loudnessMatch={loudnessMatched}
									/>
								</div>

								<div className="flex flex-wrap items-center justify-center gap-3 pt-1">
									<Button
										type="button"
										disabled={submittingVote}
										onClick={() => void handleAbVote('left')}
									>
										{t('tts.ab.voteA')}
									</Button>
									<Button
										type="button"
										variant="outline"
										disabled={submittingVote}
										onClick={() => void handleAbVote('tie')}
									>
										{t('tts.ab.voteTie')}
									</Button>
									<Button
										type="button"
										disabled={submittingVote}
										onClick={() => void handleAbVote('right')}
									>
										{t('tts.ab.voteB')}
									</Button>
									<Button
										type="button"
										variant="ghost"
										disabled={submittingVote}
										onClick={() => void handleAbVote('both_bad')}
									>
										{t('tts.ab.voteBothBad')}
									</Button>
								</div>
							</LayerCard.Body>
						)}
					</LayerCard>

					<LayerCard>
						<LayerCard.Header divided>
							<span className="font-semibold text-basalt-foreground">
								{t('tts.ab.eloBoardTitle')}
							</span>
							<ToggleGroup
								type="single"
								value={eloSourceFilter}
								onValueChange={(v) => {
									if (v === 'all' || v === 'human' || v === 'audio_llm_pairwise') {
										setEloSourceFilter(v)
									}
								}}
							>
								<ToggleGroupItem value="all">{t('tts.ab.sourceAll')}</ToggleGroupItem>
								<ToggleGroupItem value="human">{t('tts.ab.sourceHuman')}</ToggleGroupItem>
								<ToggleGroupItem value="audio_llm_pairwise">
									{t('tts.ab.sourceLlm')}
								</ToggleGroupItem>
							</ToggleGroup>
						</LayerCard.Header>
						<DataTable
							data={eloStandings}
							columns={eloColumns}
							getRowId={(s) => s.runId}
							empty={<Empty title={t('tts.ab.emptyElo')} size="sm" />}
						/>
					</LayerCard>
				</TabsContent>
			</Tabs>
		</div>
	)
}
