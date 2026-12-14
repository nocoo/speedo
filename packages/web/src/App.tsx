import { Toaster, toast } from '@nocoo/basalt/components/toast'
import { TooltipProvider } from '@nocoo/basalt/components/tooltip'
import { AccentProvider } from '@nocoo/basalt/providers/accent'
import { type LinkComponent, LinkProvider } from '@nocoo/basalt/providers/link'
import { ThemeProvider } from '@nocoo/basalt/providers/theme'
import type { DatasetRunSelector, EvalMode, OverviewResponse } from '@speedo/shared'
import {
	type AnchorHTMLAttributes,
	Suspense,
	lazy,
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
} from './services/api-client.ts'
import {
	initialLiveExecutionState,
	markLaunchPending,
	reduceLiveExecutionEvent,
} from './viewmodels/live-runs.state.ts'
import { resolveCanonicalModelName } from './viewmodels/model-identity.state.ts'
import { buildModelCatalogEntries } from './viewmodels/models.state.ts'
import {
	type NavigationState,
	type SpeedoHistoryState,
	type WorkspaceRoute,
	buildWorkspaceHeaderTrail,
	describeReturnTargetLabel,
	parseHistoryState,
	parseNavigationLocation,
	resolveBackNavigation,
	resolveReplayTab,
	serializeNavigationUrl,
} from './viewmodels/navigation.state.ts'
import { formatRunTimestamp } from './viewmodels/run-identity.state.ts'
import { buildSidebarTelemetrySnapshot } from './viewmodels/sidebar-telemetry.state.ts'
import { buildSuiteRows } from './viewmodels/suites.state.ts'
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
	const [aiStreamDrafts, setAiStreamDrafts] = useState<Record<string, string>>({})
	const [loading, setLoading] = useState(true)
	const [liveState, setLiveState] = useState(initialLiveExecutionState)
	const [rescoring, setRescoring] = useState(false)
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
			scrollPositionsRef.current.set(prevEntryId, islandElRef.current?.scrollTop ?? 0)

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
		[],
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
						scrollPositionsRef.current.set(
							historyStateRef.current.entryId,
							islandElRef.current?.scrollTop ?? 0,
						)
						window.history.back()
					} else {
						navigate(resolved.fallbackTarget)
					}
				},
			}
		},
		[historyState, locale, navigate],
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

	useEffect(() => {
		void loadOverview()
	}, [loadOverview])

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
			scrollPositionsRef.current.set(
				historyStateRef.current.entryId,
				islandElRef.current?.scrollTop ?? 0,
			)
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
	}, [])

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

	const handleRescoreAll = async () => {
		setRescoring(true)
		try {
			const res = await triggerRescore({ all: true })
			toast.success(
				t('common.rescoredToast', {
					count: res.rescoredCount,
					ms: Math.round(res.elapsedMs),
				}),
			)
			await loadOverview()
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
		if (nav.view !== 'replay' || !nav.runId || !overview) return null
		const summary = overview.runs.find((r) => r.run.runId === nav.runId)
		if (!summary) return null
		return `${resolveCanonicalModelName(summary.run.providerId)} · ${formatRunTimestamp(summary.run.startedAt, summary.run.runId)}`
	}, [nav.runId, nav.view, overview])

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

	const telemetry = useMemo(
		() => buildSidebarTelemetrySnapshot(overview, liveState, locale),
		[overview, liveState, locale],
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

	const drillReturnBack =
		historyState.returnTo && historyState.returnTo.view !== nav.view ? makeBackAction() : undefined

	const renderBody = () => {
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
							onAiEvaluationSaved={() => {
								void loadOverview()
							}}
							onOpenAiReport={(evalId) =>
								navigate({ view: 'ai-reports', evalId }, { drillDown: true })
							}
						>
							<AppFrame
								activeRoute={nav.view}
								breadcrumbs={headerTrail.breadcrumbs}
								headerTitle={headerTrail.title}
								scrollIntent={scrollIntent}
								onIslandElement={handleIslandElement}
								onNavigate={(view: WorkspaceRoute) => navigate({ view })}
								onOpenRun={(runId) =>
									navigate({ view: 'replay', tab: 'detail', runId }, { drillDown: true })
								}
								collapsed={collapsed}
								onCollapsedChange={setCollapsed}
								loading={loading || !overview}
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
