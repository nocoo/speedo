import { toast, Toaster } from '@nocoo/basalt/components/toast'
import { TooltipProvider } from '@nocoo/basalt/components/tooltip'
import { AccentProvider } from '@nocoo/basalt/providers/accent'
import { type LinkComponent, LinkProvider } from '@nocoo/basalt/providers/link'
import { ThemeProvider } from '@nocoo/basalt/providers/theme'
import {
	type DatasetRunSelector,
	DEFAULT_UMER_WEIGHT_CONFIG,
	type EvalMode,
	type OverviewResponse,
	type TtsOverviewResponse,
	type UmerWeightConfig,
} from '@speedo/shared'
import {
	type AnchorHTMLAttributes,
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react'

import { AppFrame, type AppScrollIntent } from './components/AppFrame.tsx'
import { ModelCatalogProvider } from './components/ModelCatalogContext.tsx'
import { WorkspaceRouteSkeleton } from './components/PageSkeletons.tsx'
import type { WorkspacePageBackAction } from './components/WorkspacePageHeader.tsx'
import { useI18n } from './i18n/I18nProvider.tsx'
import {
	fetchOverview,
	setRunExcludedFromModelStats,
	subscribeRunEvents,
	triggerRescore,
	triggerRunDimensionCompute,
} from './services/api-client.ts'
import {
	fetchTtsOverview,
	subscribeTtsRunEvents,
	triggerTtsRescore,
} from './services/tts-api-client.ts'
import {
	initialLiveExecutionState,
	markLaunchPending,
	reduceLiveExecutionEvent,
} from './viewmodels/live-runs.state.ts'
import { resolveCanonicalModelName } from './viewmodels/model-identity.state.ts'
import { buildModelCatalogEntries } from './viewmodels/models.state.ts'
import {
	buildWorkspaceHeaderTrail,
	describeReturnTargetLabel,
	getRouteDomain,
	type NavigationState,
	parseHistoryState,
	parseNavigationLocation,
	resolveBackNavigation,
	resolveReplayTab,
	resolveTtsReplayTab,
	serializeNavigationUrl,
	type SpeedoHistoryState,
	type WorkspaceDomain,
	type WorkspaceRoute,
} from './viewmodels/navigation.state.ts'
import { formatRunTimestamp } from './viewmodels/run-identity.state.ts'
import { buildSidebarTelemetrySnapshot } from './viewmodels/sidebar-telemetry.state.ts'
import { buildSuiteRows } from './viewmodels/suites.state.ts'
import {
	buildTtsSidebarTelemetry,
	initialTtsLiveState,
	reduceTtsLiveEvent,
} from './viewmodels/tts-runs.state.ts'
import { LeaderboardView } from './views/LeaderboardView.tsx'

const AiReportsView = lazy(() =>
	import('./views/AiReportsView.tsx').then((m) => ({ default: m.AiReportsView })),
)
const BadCasesView = lazy(() =>
	import('./views/BadCasesView.tsx').then((m) => ({ default: m.BadCasesView })),
)
const CasesView = lazy(() =>
	import('./views/CasesView.tsx').then((m) => ({ default: m.CasesView })),
)
const LiveRunsView = lazy(() =>
	import('./views/LiveRunsView.tsx').then((m) => ({ default: m.LiveRunsView })),
)
const ModelsView = lazy(() =>
	import('./views/ModelsView.tsx').then((m) => ({ default: m.ModelsView })),
)
const PlaygroundView = lazy(() =>
	import('./views/PlaygroundView.tsx').then((m) => ({ default: m.PlaygroundView })),
)
const ReplayCompareView = lazy(() =>
	import('./views/ReplayCompareView.tsx').then((m) => ({ default: m.ReplayCompareView })),
)
const RunProgressView = lazy(() =>
	import('./views/RunProgressView.tsx').then((m) => ({ default: m.RunProgressView })),
)
const SettingsView = lazy(() =>
	import('./views/SettingsView.tsx').then((m) => ({ default: m.SettingsView })),
)
const SuitesView = lazy(() =>
	import('./views/SuitesView.tsx').then((m) => ({ default: m.SuitesView })),
)
const TtsSuitesView = lazy(() =>
	import('./views/TtsSuitesView.tsx').then((m) => ({ default: m.TtsSuitesView })),
)
const TtsModelsView = lazy(() =>
	import('./views/TtsModelsView.tsx').then((m) => ({ default: m.TtsModelsView })),
)
const TtsPlaygroundView = lazy(() =>
	import('./views/TtsPlaygroundView.tsx').then((m) => ({ default: m.TtsPlaygroundView })),
)
const TtsRunsView = lazy(() =>
	import('./views/TtsRunsView.tsx').then((m) => ({ default: m.TtsRunsView })),
)
const TtsLeaderboardView = lazy(() =>
	import('./views/TtsLeaderboardView.tsx').then((m) => ({ default: m.TtsLeaderboardView })),
)
const TtsReplayStudioView = lazy(() =>
	import('./views/TtsReplayStudioView.tsx').then((m) => ({ default: m.TtsReplayStudioView })),
)

export function App() {
	const { locale, t } = useI18n()
	const localeRef = useRef(locale)
	localeRef.current = locale
	const [nav, setNav] = useState<NavigationState>(() =>
		parseNavigationLocation(window.location.pathname, window.location.search),
	)
	const [historyState, setHistoryState] = useState<SpeedoHistoryState>(
		() => parseHistoryState(window.history.state) ?? { entryId: 1, canGoBack: false },
	)
	const [scrollIntent, setScrollIntent] = useState<AppScrollIntent>({ seq: 0, mode: 'top' })
	const [collapsed, setCollapsed] = useState(false)
	const [overview, setOverview] = useState<OverviewResponse | null>(null)
	const [ttsOverview, setTtsOverview] = useState<TtsOverviewResponse | null>(null)
	const [ttsLoading, setTtsLoading] = useState(true)
	const [ttsLiveState, setTtsLiveState] = useState(initialTtsLiveState)
	const [lastDomain, setLastDomain] = useState<WorkspaceDomain>(() => {
		const initial = parseNavigationLocation(window.location.pathname, window.location.search)
		const d = getRouteDomain(initial.view)
		return d === 'shared' ? 'stt' : d
	})
	const [ttsPlaygroundDraft, setTtsPlaygroundDraft] = useState<{
		text?: string
		language?: string
		instruct?: string
		providerId?: string
		voiceId?: string
	} | null>(null)
	const [ttsPendingRunSpec, setTtsPendingRunSpec] = useState<{
		providerId: string
		voiceId?: string
	} | null>(null)
	const [aiStreamDrafts, setAiStreamDrafts] = useState<Record<string, string>>({})
	const [loading, setLoading] = useState(true)
	const [liveState, setLiveState] = useState(initialLiveExecutionState)
	const [rescoring, setRescoring] = useState(false)
	const [computingSem, setComputingSem] = useState(false)
	const [umerConfig, setUmerConfig] = useState<UmerWeightConfig>(DEFAULT_UMER_WEIGHT_CONFIG)
	const [togglingRunId, setTogglingRunId] = useState<string | null>(null)
	const [pendingSelector, setPendingSelector] = useState<DatasetRunSelector | null>(null)
	const [pendingProviderSpec, setPendingProviderSpec] = useState<{
		providerId: string
		mode: EvalMode
	} | null>(null)

	const navRef = useRef(nav)
	navRef.current = nav
	const historyStateRef = useRef(historyState)
	historyStateRef.current = historyState
	const nextEntryIdRef = useRef(Math.max(2, historyState.entryId + 1))
	const scrollPositionsRef = useRef(new Map<number, number>())
	const islandElRef = useRef<HTMLElement | null>(null)
	const activeModelNameRef = useRef<string | null>(null)

	const handleIslandElement = useCallback((el: HTMLElement | null) => {
		islandElRef.current = el
	}, [])

	const getCurrentScrollTop = useCallback(() => {
		const el = islandElRef.current
		if (el) {
			const overflowY = window.getComputedStyle(el).overflowY
			if (overflowY === 'auto' || overflowY === 'scroll') return el.scrollTop
		}
		return window.scrollY
	}, [])

	const navigate = useCallback(
		(
			next: NavigationState,
			opts?: { drillDown?: boolean; replace?: boolean; preserveReturnTo?: boolean },
		) => {
			const nextUrl = serializeNavigationUrl(next)
			const currentUrl = `${window.location.pathname}${window.location.search}`

			if (opts?.replace) {
				const prevState = historyStateRef.current
				const nextState: SpeedoHistoryState = opts.preserveReturnTo
					? prevState
					: { entryId: prevState.entryId, canGoBack: prevState.canGoBack }
				if (currentUrl !== nextUrl || !opts.preserveReturnTo) {
					window.history.replaceState(nextState, '', nextUrl)
				}
				historyStateRef.current = nextState
				navRef.current = next
				setHistoryState(nextState)
				setNav(next)
				return
			}

			const prevEntryId = historyStateRef.current.entryId
			scrollPositionsRef.current.set(prevEntryId, getCurrentScrollTop())

			if (currentUrl === nextUrl) {
				navRef.current = next
				setNav(next)
				setScrollIntent((prev) => ({ seq: prev.seq + 1, mode: 'top' }))
				return
			}

			const entryId = nextEntryIdRef.current++
			const returnTo = opts?.drillDown
				? {
						url: currentUrl,
						label: describeReturnTargetLabel(
							navRef.current,
							{
								modelDisplayName: activeModelNameRef.current,
							},
							localeRef.current,
						),
						view: navRef.current.view,
					}
				: undefined
			const nextState: SpeedoHistoryState = {
				entryId,
				canGoBack: true,
				...(returnTo ? { returnTo } : {}),
			}
			window.history.pushState(nextState, '', nextUrl)
			historyStateRef.current = nextState
			navRef.current = next
			setHistoryState(nextState)
			setNav(next)
			setScrollIntent((prev) => ({ seq: prev.seq + 1, mode: 'top' }))
		},
		[getCurrentScrollTop],
	)

	const syncUrl = useCallback(
		(next: NavigationState) => {
			navigate(next, { replace: true, preserveReturnTo: true })
		},
		[navigate],
	)

	const makeBackAction = useCallback(
		(
			fallback?: { label: string; target: NavigationState },
			labelOverride?: string,
		): WorkspacePageBackAction | undefined => {
			const resolved = resolveBackNavigation(
				{
					historyState,
					fallback,
					labelOverride,
				},
				locale,
			)
			if (!resolved) return undefined
			return {
				label: resolved.label,
				onClick: () => {
					if (resolved.useBrowserBack) {
						scrollPositionsRef.current.set(historyStateRef.current.entryId, getCurrentScrollTop())
						window.history.back()
					} else {
						navigate(resolved.fallbackTarget)
					}
				},
			}
		},
		[getCurrentScrollTop, historyState, locale, navigate],
	)

	const navigateRef = useRef(navigate)
	navigateRef.current = navigate

	const SpaLink = useMemo<LinkComponent>(
		() =>
			function SpeedoSpaLink({
				href,
				className,
				children,
				onClick,
				target,
				...rest
			}: {
				href: string
				className?: string
				children?: React.ReactNode
			} & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'className' | 'children'>) {
				return (
					<a
						{...rest}
						href={href}
						target={target}
						className={className}
						onClick={(event) => {
							onClick?.(event)
							if (
								event.defaultPrevented ||
								event.button !== 0 ||
								event.metaKey ||
								event.altKey ||
								event.ctrlKey ||
								event.shiftKey ||
								target === '_blank' ||
								!(href.startsWith('/') && !href.startsWith('//'))
							) {
								return
							}
							event.preventDefault()
							navigateRef.current(parseNavigationLocation(href))
						}}
					>
						{children}
					</a>
				)
			},
		[],
	)

	const loadOverview = useCallback(async () => {
		try {
			const data = await fetchOverview()
			setOverview(data)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setLoading(false)
		}
	}, [])

	const loadTtsOverview = useCallback(async () => {
		try {
			const data = await fetchTtsOverview()
			setTtsOverview(data)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setTtsLoading(false)
		}
	}, [])

	useEffect(() => {
		void loadOverview()
		void loadTtsOverview()
	}, [loadOverview, loadTtsOverview])

	useEffect(() => {
		const d = getRouteDomain(nav.view)
		if (d !== 'shared') {
			setLastDomain(d)
		}
	}, [nav.view])

	useEffect(() => {
		const initialParsed = parseNavigationLocation(window.location.pathname, window.location.search)
		const canonical = serializeNavigationUrl(initialParsed)
		const currentUrl = `${window.location.pathname}${window.location.search}`
		const parsedState = parseHistoryState(window.history.state)
		const initialState = parsedState ?? historyStateRef.current
		if (window.location.pathname === '/' || !parsedState || currentUrl !== canonical) {
			window.history.replaceState(
				initialState,
				'',
				window.location.pathname === '/' ? canonical : currentUrl,
			)
		}
		historyStateRef.current = initialState
		setHistoryState(initialState)
	}, [])

	useEffect(() => {
		const onPopState = (event: PopStateEvent) => {
			scrollPositionsRef.current.set(historyStateRef.current.entryId, getCurrentScrollTop())
			const nextNav = parseNavigationLocation(window.location.pathname, window.location.search)
			const restoredState = parseHistoryState(event.state) ?? {
				entryId: nextEntryIdRef.current++,
				canGoBack: false,
			}
			const savedTop = scrollPositionsRef.current.get(restoredState.entryId) ?? 0
			historyStateRef.current = restoredState
			navRef.current = nextNav
			setHistoryState(restoredState)
			setNav(nextNav)
			setScrollIntent((prev) => ({ seq: prev.seq + 1, mode: 'restore', top: savedTop }))
		}
		window.addEventListener('popstate', onPopState)
		return () => window.removeEventListener('popstate', onPopState)
	}, [getCurrentScrollTop])

	useEffect(() => {
		return subscribeRunEvents((ev) => {
			setLiveState((prev) => reduceLiveExecutionEvent(prev, ev))
			if (ev.type === 'ai_eval_started') {
				setAiStreamDrafts((prev) => ({ ...prev, [ev.evalId]: '' }))
				void loadOverview()
			} else if (ev.type === 'ai_eval_delta') {
				setAiStreamDrafts((prev) => ({
					...prev,
					[ev.evalId]: `${prev[ev.evalId] ?? ''}${ev.delta}`.slice(-2000),
				}))
			} else if (ev.type === 'ai_eval_completed') {
				setAiStreamDrafts((prev) => {
					const next = { ...prev }
					delete next[ev.evaluation.evalId]
					return next
				})
				void loadOverview()
			} else if (
				ev.type === 'run_completed' ||
				ev.type === 'group_completed' ||
				ev.type === 'rescore_completed' ||
				ev.type === 'semantic_judge_completed'
			) {
				void loadOverview()
			}
		})
	}, [loadOverview])

	useEffect(() => {
		return subscribeTtsRunEvents((ev) => {
			setTtsLiveState((prev) => reduceTtsLiveEvent(prev, ev))
			if (ev.type === 'tts_run_completed' || ev.type === 'tts_judge_completed') {
				void loadTtsOverview()
			}
		})
	}, [loadTtsOverview])

	const routeDomain = getRouteDomain(nav.view)
	const activeDomain: WorkspaceDomain = routeDomain === 'shared' ? lastDomain : routeDomain

	const handleSwitchDomain = useCallback(
		(domain: WorkspaceDomain) => {
			setLastDomain(domain)
			navigate({ view: domain === 'tts' ? 'tts-leaderboard' : 'leaderboard' })
		},
		[navigate],
	)

	const handleRescoreAll = async () => {
		setRescoring(true)
		try {
			if (activeDomain === 'tts') {
				const started = performance.now()
				const res = await triggerTtsRescore({ all: true })
				toast.success(
					t('common.rescoredToast', {
						count: res.rescoredCount,
						ms: Math.round(performance.now() - started),
					}),
				)
				await loadTtsOverview()
			} else {
				const res = await triggerRescore({ all: true })
				toast.success(
					t('common.rescoredToast', {
						count: res.rescoredCount,
						ms: Math.round(res.elapsedMs),
					}),
				)
				await loadOverview()
			}
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setRescoring(false)
		}
	}

	const modelEntries = useMemo(
		() =>
			overview
				? buildModelCatalogEntries(
						overview.providers,
						overview.runs,
						overview.excludedRunIds,
						locale,
					)
				: [],
		[locale, overview],
	)

	const activeRuns = useMemo(() => {
		if (!overview) return []
		if (overview.excludedRunIds.length === 0) return overview.runs
		const excluded = new Set(overview.excludedRunIds)
		return overview.runs.filter((r) => !excluded.has(r.run.runId))
	}, [overview])

	const suiteRows = useMemo(
		() => (overview ? buildSuiteRows(overview.datasets, activeRuns) : []),
		[overview, activeRuns],
	)

	const activeModelName = useMemo(() => {
		if (nav.view !== 'models' || !nav.modelId) return null
		return (
			modelEntries.find((entry) => entry.provider.providerId === nav.modelId)?.provider
				.displayName ?? null
		)
	}, [modelEntries, nav.modelId, nav.view])
	activeModelNameRef.current = activeModelName

	const activeRunDisplayLabel = useMemo(() => {
		if (nav.view === 'tts-replay' && nav.runId && ttsOverview) {
			const item = ttsOverview.runs.find((r) => r.run.runId === nav.runId)
			if (!item) return null
			return `${resolveCanonicalModelName(item.run.providerId)} (${item.run.voiceId})`
		}
		if (nav.view !== 'replay' || !nav.runId || !overview) return null
		const summary = overview.runs.find((r) => r.run.runId === nav.runId)
		if (!summary) return null
		return `${resolveCanonicalModelName(summary.run.providerId)} · ${formatRunTimestamp(summary.run.startedAt, summary.run.runId)}`
	}, [nav.runId, nav.view, overview, ttsOverview])

	const headerTrail = useMemo(
		() =>
			buildWorkspaceHeaderTrail(
				{
					nav,
					runsStage: nav.view === 'runs' && nav.stage === 'plan' ? 'plan' : 'configure',
					modelDisplayName: activeModelName,
					runDisplayLabel: activeRunDisplayLabel,
				},
				locale,
			),
		[activeModelName, activeRunDisplayLabel, locale, nav],
	)

	useEffect(() => {
		document.title = `${headerTrail.title} · ${activeDomain.toUpperCase()} — Speedo`
	}, [activeDomain, headerTrail.title])

	const telemetry = useMemo(
		() =>
			activeDomain === 'tts'
				? buildTtsSidebarTelemetry(ttsOverview, ttsLiveState, locale)
				: buildSidebarTelemetrySnapshot(overview, liveState, locale),
		[activeDomain, overview, liveState, ttsOverview, ttsLiveState, locale],
	)

	const handleToggleExcludeRun = useCallback(
		async (runId: string, excluded: boolean) => {
			setTogglingRunId(runId)
			try {
				const res = await setRunExcludedFromModelStats(runId, excluded)
				setOverview((prev) => (prev ? { ...prev, excludedRunIds: res.excludedRunIds } : prev))
				toast.success(excluded ? t('common.runExcludedToast') : t('common.runRestoredToast'))
			} catch (err) {
				toast.danger(err instanceof Error ? err.message : String(err))
			} finally {
				setTogglingRunId(null)
			}
		},
		[t],
	)

	const handleIncludeAllRuns = useCallback(
		async (runIds: readonly string[]) => {
			if (runIds.length === 0) return
			setTogglingRunId('__all__')
			try {
				let latestExcluded: string[] | null = null
				for (const runId of runIds) {
					const res = await setRunExcludedFromModelStats(runId, false)
					latestExcluded = res.excludedRunIds
				}
				if (latestExcluded) {
					setOverview((prev) => (prev ? { ...prev, excludedRunIds: latestExcluded } : prev))
				}
				toast.success(t('common.runsIncludedToast', { count: runIds.length }))
			} catch (err) {
				toast.danger(err instanceof Error ? err.message : String(err))
			} finally {
				setTogglingRunId(null)
			}
		},
		[t],
	)

	const handleOpenRunDetail = useCallback(
		(runId: string) => navigate({ view: 'replay', tab: 'detail', runId }, { drillDown: true }),
		[navigate],
	)
	const handleOpenReplayFirst = useCallback(
		(runId: string) =>
			navigate(
				{ view: 'replay', tab: 'replay', runId, sampleId: '__first__' },
				{ drillDown: true },
			),
		[navigate],
	)

	const handleUmerPresetsChanged = useCallback((nextPresets: UmerWeightConfig[]) => {
		setOverview((prev) => (prev ? { ...prev, umerPresets: nextPresets } : prev))
	}, [])

	const handleComputeSemMer = useCallback(
		async (runIds: readonly string[]) => {
			if (runIds.length === 0) return
			setComputingSem(true)
			try {
				for (const rid of runIds) {
					await triggerRunDimensionCompute(rid, 'sem_mer', { async: true })
				}
				toast.success(t('leaderboard.umer.queuedSemToast', { count: runIds.length }))
			} catch (err) {
				toast.danger(err instanceof Error ? err.message : String(err))
			} finally {
				setComputingSem(false)
			}
		},
		[t],
	)

	const drillReturnBack =
		historyState.returnTo && historyState.returnTo.view !== nav.view ? makeBackAction() : undefined

	const renderBody = () => {
		if (routeDomain === 'tts') {
			if (ttsLoading || !ttsOverview) {
				return <WorkspaceRouteSkeleton route={nav.view} />
			}
			switch (nav.view) {
				case 'tts-suites':
					return (
						<TtsSuitesView
							datasets={ttsOverview.datasets}
							suiteSources={ttsOverview.suiteSources}
							initialDatasetId={nav.datasetId}
							onSyncUrl={(datasetId) => syncUrl({ view: 'tts-suites', datasetId })}
							onLaunchRun={(datasetId) =>
								navigate({ view: 'tts-runs', datasetId }, { drillDown: true })
							}
							onTestSampleInPlayground={(text, language, instruct) => {
								setTtsPlaygroundDraft({ text, language, instruct })
								navigate({ view: 'tts-playground' }, { drillDown: true })
							}}
							onRefreshOverview={() => {
								void loadTtsOverview()
							}}
						/>
					)
				case 'tts-models':
					return (
						<TtsModelsView
							providers={ttsOverview.providers}
							onTestVoiceInPlayground={(providerId, voiceId) => {
								setTtsPlaygroundDraft({ providerId, voiceId })
								navigate({ view: 'tts-playground' }, { drillDown: true })
							}}
							onLaunchWithProvider={(providerId, voiceId) => {
								setTtsPendingRunSpec({ providerId, voiceId })
								navigate({ view: 'tts-runs' }, { drillDown: true })
							}}
						/>
					)
				case 'tts-playground':
					return (
						<TtsPlaygroundView
							providers={ttsOverview.providers}
							initialSessions={ttsOverview.playgroundSessions}
							initialDraft={ttsPlaygroundDraft}
							onSessionCreated={() => {
								void loadTtsOverview()
							}}
						/>
					)
				case 'tts-runs':
					return (
						<TtsRunsView
							datasets={ttsOverview.datasets}
							providers={ttsOverview.providers}
							runs={ttsOverview.runs}
							excludedRunIds={ttsOverview.excludedRunIds}
							liveState={ttsLiveState}
							initialDatasetId={nav.datasetId}
							initialProviderSpec={ttsPendingRunSpec}
							onOpenRunDetail={(runId) =>
								navigate({ view: 'tts-replay', tab: 'detail', runId }, { drillDown: true })
							}
							onRefreshOverview={() => {
								void loadTtsOverview()
							}}
						/>
					)
				case 'tts-leaderboard':
					return (
						<TtsLeaderboardView
							datasets={ttsOverview.datasets}
							providers={ttsOverview.providers}
							runs={ttsOverview.runs}
							excludedRunIds={ttsOverview.excludedRunIds}
							abVotesCount={ttsOverview.abVotesCount}
							onOpenRunDetail={(runId) =>
								navigate({ view: 'tts-replay', tab: 'detail', runId }, { drillDown: true })
							}
							onOpenBlindAb={(baselineRunId, candidateRunId) =>
								navigate(
									{
										view: 'tts-replay',
										tab: 'ab',
										...(baselineRunId ? { runId: baselineRunId } : {}),
										...(candidateRunId ? { compareRunId: candidateRunId } : {}),
									},
									{ drillDown: true },
								)
							}
						/>
					)
				case 'tts-replay': {
					const ttsTab = resolveTtsReplayTab(nav)
					return (
						<TtsReplayStudioView
							runs={ttsOverview.runs}
							anchors={ttsOverview.anchors}
							initialTab={ttsTab}
							initialRunId={nav.runId}
							initialCompareRunId={nav.compareRunId}
							initialSampleId={nav.sampleId}
							back={drillReturnBack}
							onSyncUrl={(next) =>
								syncUrl({
									view: 'tts-replay',
									tab: next.tab,
									runId: next.runId,
									compareRunId: next.compareRunId,
									sampleId: next.sampleId,
								})
							}
							onRefreshOverview={() => {
								void loadTtsOverview()
							}}
						/>
					)
				}
			}
		}

		if (loading || !overview) {
			return <WorkspaceRouteSkeleton route={nav.view} />
		}

		switch (nav.view) {
			case 'suites':
				return (
					<SuitesView
						datasets={overview.datasets}
						suiteSources={overview.suiteSources}
						runs={activeRuns}
						vocabVersions={overview.vocabVersions ?? []}
						initialDatasetId={nav.datasetId}
						initialTab={nav.tab}
						onSyncUrl={syncUrl}
						onBrowseCases={(datasetId) =>
							navigate({ view: 'cases', datasetId }, { drillDown: true })
						}
						onLaunchRun={(datasetId) => {
							setPendingSelector({ datasetId, fixtureMode: 'include' })
							navigate({ view: 'runs', datasetId }, { drillDown: true })
						}}
						onOpenRunDetail={(runId) =>
							navigate({ view: 'replay', tab: 'detail', runId }, { drillDown: true })
						}
						onOpenCompare={(baselineRunId, candidateRunId) =>
							navigate(
								{
									view: 'replay',
									tab: 'compare',
									runId: baselineRunId,
									compareRunId: candidateRunId,
								},
								{ drillDown: true },
							)
						}
						onNoteSaved={() => {
							void loadOverview()
						}}
					/>
				)
			case 'cases':
				return (
					<CasesView
						datasets={overview.datasets}
						initialDatasetId={nav.datasetId}
						initialSampleId={nav.sampleId}
						back={drillReturnBack}
						onSyncUrl={syncUrl}
						onTestInPlayground={(datasetId, sampleId) =>
							navigate({ view: 'playground', datasetId, sampleId }, { drillDown: true })
						}
						onLaunchSelector={(selector) => {
							setPendingSelector(selector)
							navigate({ view: 'runs', datasetId: selector.datasetId }, { drillDown: true })
						}}
					/>
				)
			case 'models': {
				const modelDetailBack = makeBackAction({
					label: t('route.backToModels'),
					target: { view: 'models' },
				})
				return (
					<ModelsView
						entries={modelEntries}
						excludedRunIds={overview.excludedRunIds}
						datasets={overview.datasets}
						initialModelId={nav.modelId}
						initialTab={nav.tab}
						detailBack={modelDetailBack}
						togglingRunId={togglingRunId}
						onSyncUrl={syncUrl}
						onSettingsChanged={() => {
							void loadOverview()
						}}
						onSelectModelPage={(modelId) => {
							if (modelId) {
								navigate({ view: 'models', modelId }, { drillDown: true })
							} else {
								modelDetailBack?.onClick()
							}
						}}
						onToggleExcludeRun={(runId, excluded) => {
							void handleToggleExcludeRun(runId, excluded)
						}}
						onIncludeAllRuns={(runIds) => {
							void handleIncludeAllRuns(runIds)
						}}
						onOpenRunDetail={(runId) =>
							navigate({ view: 'replay', tab: 'detail', runId }, { drillDown: true })
						}
						onLaunchWithModel={(providerId, mode) => {
							setPendingProviderSpec({ providerId, mode })
							navigate({ view: 'runs' }, { drillDown: true })
						}}
					/>
				)
			}
			case 'playground':
				return (
					<PlaygroundView
						datasets={overview.datasets}
						providers={overview.providers}
						sessions={overview.playgroundSessions}
						initialDatasetId={nav.datasetId}
						initialSampleId={nav.sampleId}
						back={drillReturnBack}
						onSessionCreated={() => {
							void loadOverview()
						}}
					/>
				)
			case 'runs': {
				const planBack = makeBackAction(
					{ label: t('route.backToEdit'), target: { view: 'runs' } },
					t('route.backToEdit'),
				)
				return (
					<LiveRunsView
						datasets={overview.datasets}
						providers={overview.providers}
						runs={overview.runs}
						groups={overview.groups}
						umerConfig={umerConfig}
						liveState={liveState}
						stage={nav.stage === 'plan' ? 'plan' : 'configure'}
						onStageChange={(nextStage) => {
							if (nextStage === 'plan') {
								navigate({ view: 'runs', stage: 'plan' }, { drillDown: true })
							} else {
								planBack?.onClick()
							}
						}}
						initialSelector={pendingSelector}
						initialProviderSpec={pendingProviderSpec}
						onOpenReplay={(runId) =>
							navigate({ view: 'replay', tab: 'detail', runId }, { drillDown: true })
						}
						onOpenCompare={(baselineRunId, candidateRunId) =>
							navigate(
								{
									view: 'replay',
									tab: 'compare',
									runId: baselineRunId,
									compareRunId: candidateRunId,
								},
								{ drillDown: true },
							)
						}
						onOpenAiEval={(scope, targetId) =>
							navigate(
								{
									view: 'ai-reports',
									...(scope === 'group' ? { groupId: targetId } : { runId: targetId }),
								},
								{ drillDown: true },
							)
						}
						onRefreshOverview={() => {
							void loadOverview()
						}}
						onLaunchStarted={(pending) => {
							setLiveState((prev) => markLaunchPending(prev, pending))
							navigate(
								{
									view: 'run-progress',
									...(pending.groupId ? { groupId: pending.groupId } : {}),
								},
								{ replace: true, preserveReturnTo: true },
							)
						}}
						onOpenProgress={() =>
							navigate(
								{
									view: 'run-progress',
									...(liveState.activeRunId || liveState.lastRunId
										? { runId: liveState.activeRunId ?? liveState.lastRunId ?? undefined }
										: {}),
								},
								{ drillDown: true },
							)
						}
					/>
				)
			}
			case 'run-progress': {
				const progressBack = makeBackAction({
					label: t('route.backToEvalRuns'),
					target: { view: 'runs' },
				})
				return (
					<RunProgressView
						liveState={liveState}
						runs={overview.runs}
						initialRunId={nav.runId}
						back={progressBack}
						onBackToRuns={() => progressBack?.onClick()}
						onOpenReplay={(runId, sampleId) =>
							navigate(
								{
									view: 'replay',
									tab: sampleId ? 'replay' : 'detail',
									runId,
									...(sampleId ? { sampleId } : {}),
								},
								{ drillDown: true },
							)
						}
						onOpenBadCases={(runId) => navigate({ view: 'bad-cases', runId }, { drillDown: true })}
						onOpenAiEval={(scope, targetId) =>
							navigate(
								{
									view: 'ai-reports',
									...(scope === 'group' ? { groupId: targetId } : { runId: targetId }),
								},
								{ drillDown: true },
							)
						}
					/>
				)
			}
			case 'leaderboard':
				return (
					<LeaderboardView
						runs={overview.runs}
						providers={overview.providers}
						datasets={overview.datasets}
						excludedRunIds={overview.excludedRunIds}
						vocabVersions={overview.vocabVersions ?? []}
						umerPresets={overview.umerPresets ?? []}
						umerConfig={umerConfig}
						onUmerConfigChange={setUmerConfig}
						onUmerPresetsChanged={handleUmerPresetsChanged}
						onComputeSemMer={(runIds) => {
							void handleComputeSemMer(runIds)
						}}
						computingSem={computingSem}
						initialTrack={nav.track}
						initialDatasetId={nav.datasetId}
						onSyncUrl={syncUrl}
						onOpenRunDetail={handleOpenRunDetail}
						onOpenReplay={handleOpenReplayFirst}
					/>
				)
			case 'replay': {
				const replayTab = resolveReplayTab(nav)
				const replayBack = makeBackAction(
					replayTab === 'detail'
						? { label: t('route.backToEvalRuns'), target: { view: 'runs' } }
						: replayTab === 'replay' && nav.runId
							? {
									label: t('route.backToRunDetail'),
									target: { view: 'replay', tab: 'detail', runId: nav.runId },
								}
							: undefined,
				)
				return (
					<ReplayCompareView
						runs={overview.runs}
						umerConfig={umerConfig}
						umerPresets={overview.umerPresets ?? []}
						onUmerConfigChange={setUmerConfig}
						onUmerPresetsChanged={handleUmerPresetsChanged}
						initialTab={replayTab}
						initialRunId={nav.runId}
						initialCompareRunId={nav.compareRunId}
						initialSampleId={nav.sampleId}
						back={replayBack}
						onSyncUrl={syncUrl}
						onDrillDown={(nextNav) => navigate(nextNav, { drillDown: true })}
						onOpenLeaderboard={() => navigate({ view: 'leaderboard' })}
						onOpenBadCases={(runId) => navigate({ view: 'bad-cases', runId }, { drillDown: true })}
						onRefreshOverview={() => {
							void loadOverview()
						}}
						onOpenAiEval={(scope, targetId) =>
							navigate(
								{
									view: 'ai-reports',
									...(scope === 'group' ? { groupId: targetId } : { runId: targetId }),
								},
								{ drillDown: true },
							)
						}
					/>
				)
			}
			case 'bad-cases':
				return (
					<BadCasesView
						runs={overview.runs}
						initialRunId={nav.runId}
						back={drillReturnBack}
						onSyncUrl={syncUrl}
						onReplaySample={(runId, sampleId) =>
							navigate({ view: 'replay', tab: 'replay', runId, sampleId }, { drillDown: true })
						}
					/>
				)
			case 'ai-reports': {
				const aiScope = nav.groupId ? 'group' : nav.runId ? 'run' : undefined
				return (
					<AiReportsView
						runs={overview.runs}
						groups={overview.groups}
						datasets={overview.datasets}
						providers={overview.providers}
						evaluations={overview.aiEvaluations}
						aiDeltaText={liveState.aiDeltaText}
						initialScope={aiScope}
						initialTargetId={nav.groupId ?? nav.runId}
						initialEvalId={nav.evalId}
						back={drillReturnBack}
						onSyncUrl={syncUrl}
						onEvaluationSaved={() => {
							void loadOverview()
						}}
						onReplaySample={(runId, sampleId) =>
							navigate({ view: 'replay', tab: 'replay', runId, sampleId }, { drillDown: true })
						}
					/>
				)
			}
			case 'settings':
				return (
					<SettingsView
						providers={overview.providers}
						suiteSources={overview.suiteSources}
						normalizerVersion={overview.normalizerVersion}
						rescoring={rescoring}
						onRescoreAll={handleRescoreAll}
						onSettingsChanged={() => {
							void loadOverview()
						}}
						onOpenModels={() => navigate({ view: 'models' })}
					/>
				)
		}
	}

	return (
		<ThemeProvider defaultTheme="system">
			<AccentProvider defaultAccent="primary">
				<TooltipProvider delayDuration={200}>
					<LinkProvider render={SpaLink}>
						<Toaster />
						<ModelCatalogProvider
							entries={modelEntries}
							providers={overview?.providers ?? []}
							runs={overview?.runs ?? []}
							datasets={overview?.datasets ?? []}
							suiteRows={suiteRows}
							excludedRunIds={overview?.excludedRunIds ?? []}
							aiEvaluations={overview?.aiEvaluations ?? []}
							aiStreamDrafts={aiStreamDrafts}
							ttsProviders={ttsOverview?.providers ?? []}
							ttsRuns={ttsOverview?.runs ?? []}
							ttsDatasets={ttsOverview?.datasets ?? []}
							ttsExcludedRunIds={ttsOverview?.excludedRunIds ?? []}
							onOpenModel={(modelId) => navigate({ view: 'models', modelId }, { drillDown: true })}
							onOpenRun={(runId) =>
								navigate({ view: 'replay', tab: 'detail', runId }, { drillDown: true })
							}
							onOpenSuite={(datasetId) =>
								navigate({ view: 'suites', datasetId }, { drillDown: true })
							}
							onBrowseSuiteCases={(datasetId) =>
								navigate({ view: 'cases', datasetId }, { drillDown: true })
							}
							onOpenTtsModel={() => navigate({ view: 'tts-models' }, { drillDown: true })}
							onOpenTtsRun={(runId) =>
								navigate({ view: 'tts-replay', tab: 'detail', runId }, { drillDown: true })
							}
							onOpenTtsSuite={(datasetId) =>
								navigate({ view: 'tts-suites', datasetId }, { drillDown: true })
							}
							onAiEvaluationSaved={() => {
								void loadOverview()
							}}
							onOpenAiReport={(evalId) =>
								navigate({ view: 'ai-reports', evalId }, { drillDown: true })
							}
						>
							<AppFrame
								activeDomain={activeDomain}
								onSwitchDomain={handleSwitchDomain}
								activeRoute={nav.view}
								breadcrumbs={headerTrail.breadcrumbs}
								headerTitle={headerTrail.title}
								scrollIntent={scrollIntent}
								onIslandElement={handleIslandElement}
								onNavigate={(view: WorkspaceRoute) => navigate({ view })}
								onOpenRun={(runId) =>
									navigate(
										{
											view: activeDomain === 'tts' ? 'tts-replay' : 'replay',
											tab: 'detail',
											runId,
										},
										{ drillDown: true },
									)
								}
								collapsed={collapsed}
								onCollapsedChange={setCollapsed}
								loading={activeDomain === 'tts' ? ttsLoading || !ttsOverview : loading || !overview}
								telemetry={telemetry}
								normalizerVersion={overview?.normalizerVersion ?? 'norm-ts-v2.0.0'}
								rescoring={rescoring}
								onRescoreAll={handleRescoreAll}
							>
								<Suspense fallback={<WorkspaceRouteSkeleton route={nav.view} />}>
									{renderBody()}
								</Suspense>
							</AppFrame>
						</ModelCatalogProvider>
					</LinkProvider>
				</TooltipProvider>
			</AccentProvider>
		</ThemeProvider>
	)
}
