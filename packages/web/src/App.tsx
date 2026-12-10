import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { Toaster, toast } from '@nocoo/basalt/components/toast'
import { TooltipProvider } from '@nocoo/basalt/components/tooltip'
import { AccentProvider } from '@nocoo/basalt/providers/accent'
import { type LinkComponent, LinkProvider } from '@nocoo/basalt/providers/link'
import { ThemeProvider } from '@nocoo/basalt/providers/theme'
import type { DatasetRunSelector, EvalMode, OverviewResponse } from '@speedo/shared'
import { type AnchorHTMLAttributes, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppFrame } from './components/AppFrame.tsx'
import { ModelCatalogProvider } from './components/ModelCatalogContext.tsx'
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
import { buildModelCatalogEntries } from './viewmodels/models.state.ts'
import {
	type NavigationState,
	type WorkspaceRoute,
	buildWorkspaceHeaderTrail,
	parseNavigationLocation,
	serializeNavigationUrl,
} from './viewmodels/navigation.state.ts'
import { buildSidebarTelemetrySnapshot } from './viewmodels/sidebar-telemetry.state.ts'
import { AiReportsView } from './views/AiReportsView.tsx'
import { BadCasesView } from './views/BadCasesView.tsx'
import { CasesView } from './views/CasesView.tsx'
import { LeaderboardView } from './views/LeaderboardView.tsx'
import { LiveRunsView } from './views/LiveRunsView.tsx'
import { ModelsView } from './views/ModelsView.tsx'
import { PlaygroundView } from './views/PlaygroundView.tsx'
import { ReplayCompareView } from './views/ReplayCompareView.tsx'
import { RunProgressView } from './views/RunProgressView.tsx'
import { SettingsView } from './views/SettingsView.tsx'
import { SuitesView } from './views/SuitesView.tsx'

export function App() {
	const [nav, setNav] = useState<NavigationState>(() =>
		parseNavigationLocation(window.location.pathname, window.location.search),
	)
	const [collapsed, setCollapsed] = useState(false)
	const [overview, setOverview] = useState<OverviewResponse | null>(null)
	const [loading, setLoading] = useState(true)
	const [liveState, setLiveState] = useState(initialLiveExecutionState)
	const [rescoring, setRescoring] = useState(false)
	const [togglingRunId, setTogglingRunId] = useState<string | null>(null)
	const [pendingSelector, setPendingSelector] = useState<DatasetRunSelector | null>(null)
	const [pendingProviderSpec, setPendingProviderSpec] = useState<{
		providerId: string
		mode: EvalMode
	} | null>(null)
	const [pendingAiScope, setPendingAiScope] = useState<'run' | 'group' | undefined>(undefined)
	const [pendingAiTarget, setPendingAiTarget] = useState<string | undefined>(undefined)
	const [runsStage, setRunsStage] = useState<'configure' | 'plan'>('configure')

	const navigate = useCallback((next: NavigationState) => {
		setRunsStage('configure')
		setNav(next)
		const nextUrl = serializeNavigationUrl(next)
		const currentUrl = `${window.location.pathname}${window.location.search}`
		if (currentUrl !== nextUrl) {
			window.history.pushState(null, '', nextUrl)
		}
	}, [])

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
		if (window.location.pathname === '/') {
			const canonical = serializeNavigationUrl(
				parseNavigationLocation(window.location.pathname, window.location.search),
			)
			window.history.replaceState(null, '', canonical)
		}
	}, [])

	useEffect(() => {
		const onPopState = () => {
			setRunsStage('configure')
			setNav(parseNavigationLocation(window.location.pathname, window.location.search))
		}
		window.addEventListener('popstate', onPopState)
		return () => window.removeEventListener('popstate', onPopState)
	}, [])

	useEffect(() => {
		return subscribeRunEvents((ev) => {
			setLiveState((prev) => reduceLiveExecutionEvent(prev, ev))
			if (
				ev.type === 'run_completed' ||
				ev.type === 'group_completed' ||
				ev.type === 'rescore_completed' ||
				ev.type === 'ai_eval_completed'
			) {
				void loadOverview()
			}
		})
	}, [loadOverview])

	const handleRescoreAll = async () => {
		setRescoring(true)
		try {
			const res = await triggerRescore({ all: true })
			toast.success(`Rescored ${res.rescoredCount} runs in ${Math.round(res.elapsedMs)}ms`)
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
				? buildModelCatalogEntries(overview.providers, overview.runs, overview.excludedRunIds)
				: [],
		[overview],
	)

	const activeModelName = useMemo(() => {
		if (nav.view !== 'models' || !nav.modelId) return null
		return (
			modelEntries.find((entry) => entry.provider.providerId === nav.modelId)?.provider
				.displayName ?? null
		)
	}, [modelEntries, nav.modelId, nav.view])

	const headerTrail = useMemo(
		() =>
			buildWorkspaceHeaderTrail({
				nav,
				runsStage: nav.view === 'runs' ? runsStage : 'configure',
				modelDisplayName: activeModelName,
			}),
		[activeModelName, nav, runsStage],
	)

	const telemetry = useMemo(
		() => buildSidebarTelemetrySnapshot(overview, liveState),
		[overview, liveState],
	)

	const scrollResetKey = `${nav.view}:${nav.modelId ?? ''}:${nav.view === 'runs' ? runsStage : 'configure'}`

	const handleToggleExcludeRun = useCallback(async (runId: string, excluded: boolean) => {
		setTogglingRunId(runId)
		try {
			const res = await setRunExcludedFromModelStats(runId, excluded)
			setOverview((prev) => (prev ? { ...prev, excludedRunIds: res.excludedRunIds } : prev))
			toast.success(
				excluded ? 'Run excluded from model average stats' : 'Run restored to model average stats',
			)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setTogglingRunId(null)
		}
	}, [])

	const handleIncludeAllRuns = useCallback(async (runIds: readonly string[]) => {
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
			toast.success(`Included ${runIds.length} runs in model average stats`)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setTogglingRunId(null)
		}
	}, [])

	const renderBody = () => {
		if (loading || !overview) {
			return (
				<LayerCard>
					<LayerCard.Loading label="Loading Speedo workbench..." />
				</LayerCard>
			)
		}

		switch (nav.view) {
			case 'suites':
				return (
					<SuitesView
						datasets={overview.datasets}
						runs={overview.runs}
						initialDatasetId={nav.datasetId}
						onBrowseCases={(datasetId) => navigate({ view: 'cases', datasetId })}
						onLaunchRun={(datasetId) => {
							setPendingSelector({ datasetId, fixtureMode: 'include' })
							navigate({ view: 'runs', datasetId })
						}}
						onOpenRunDetail={(runId) => navigate({ view: 'replay', runId })}
						onOpenCompare={(baselineRunId, candidateRunId) =>
							navigate({ view: 'replay', runId: baselineRunId, compareRunId: candidateRunId })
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
						onTestInPlayground={(datasetId, sampleId) =>
							navigate({ view: 'playground', datasetId, sampleId })
						}
						onLaunchSelector={(selector) => {
							setPendingSelector(selector)
							navigate({ view: 'runs', datasetId: selector.datasetId })
						}}
					/>
				)
			case 'models':
				return (
					<ModelsView
						entries={modelEntries}
						excludedRunIds={overview.excludedRunIds}
						datasets={overview.datasets}
						initialModelId={nav.modelId}
						togglingRunId={togglingRunId}
						onSettingsChanged={() => {
							void loadOverview()
						}}
						onSelectModelPage={(modelId) =>
							navigate(modelId ? { view: 'models', modelId } : { view: 'models' })
						}
						onToggleExcludeRun={(runId, excluded) => {
							void handleToggleExcludeRun(runId, excluded)
						}}
						onIncludeAllRuns={(runIds) => {
							void handleIncludeAllRuns(runIds)
						}}
						onOpenRunDetail={(runId) => navigate({ view: 'replay', runId })}
						onLaunchWithModel={(providerId, mode) => {
							setPendingProviderSpec({ providerId, mode })
							navigate({ view: 'runs' })
						}}
					/>
				)
			case 'playground':
				return (
					<PlaygroundView
						datasets={overview.datasets}
						providers={overview.providers}
						sessions={overview.playgroundSessions}
						initialDatasetId={nav.datasetId}
						initialSampleId={nav.sampleId}
						onSessionCreated={() => {
							void loadOverview()
						}}
					/>
				)
			case 'runs':
				return (
					<LiveRunsView
						datasets={overview.datasets}
						providers={overview.providers}
						runs={overview.runs}
						groups={overview.groups}
						liveState={liveState}
						stage={runsStage}
						onStageChange={setRunsStage}
						initialSelector={pendingSelector}
						initialProviderSpec={pendingProviderSpec}
						onOpenReplay={(runId) => navigate({ view: 'replay', runId })}
						onOpenCompare={(baselineRunId, candidateRunId) =>
							navigate({ view: 'replay', runId: baselineRunId, compareRunId: candidateRunId })
						}
						onOpenAiEval={(scope, targetId) => {
							setPendingAiScope(scope)
							setPendingAiTarget(targetId)
							navigate({
								view: 'ai-reports',
								...(scope === 'group' ? { groupId: targetId } : { runId: targetId }),
							})
						}}
						onRefreshOverview={() => {
							void loadOverview()
						}}
						onLaunchStarted={(pending) => {
							setLiveState((prev) => markLaunchPending(prev, pending))
							navigate({
								view: 'run-progress',
								...(pending.groupId ? { groupId: pending.groupId } : {}),
							})
						}}
						onOpenProgress={() =>
							navigate({
								view: 'run-progress',
								...(liveState.activeRunId || liveState.lastRunId
									? { runId: liveState.activeRunId ?? liveState.lastRunId ?? undefined }
									: {}),
							})
						}
					/>
				)
			case 'run-progress':
				return (
					<RunProgressView
						liveState={liveState}
						runs={overview.runs}
						initialRunId={nav.runId}
						onBackToRuns={() => navigate({ view: 'runs' })}
						onOpenReplay={(runId, sampleId) =>
							navigate({ view: 'replay', runId, ...(sampleId ? { sampleId } : {}) })
						}
						onOpenBadCases={(runId) => navigate({ view: 'bad-cases', runId })}
						onOpenAiEval={(scope, targetId) => {
							setPendingAiScope(scope)
							setPendingAiTarget(targetId)
							navigate({
								view: 'ai-reports',
								...(scope === 'group' ? { groupId: targetId } : { runId: targetId }),
							})
						}}
					/>
				)
			case 'leaderboard':
				return (
					<LeaderboardView
						runs={overview.runs}
						providers={overview.providers}
						excludedRunIds={overview.excludedRunIds}
						onOpenRunDetail={(runId) => navigate({ view: 'replay', runId })}
						onOpenReplay={(runId) => navigate({ view: 'replay', runId, sampleId: '__first__' })}
					/>
				)
			case 'replay':
				return (
					<ReplayCompareView
						runs={overview.runs}
						initialRunId={nav.runId}
						initialCompareRunId={nav.compareRunId}
						initialSampleId={nav.sampleId}
						onOpenLeaderboard={() => navigate({ view: 'leaderboard' })}
						onOpenBadCases={(runId) => navigate({ view: 'bad-cases', runId })}
						onOpenAiEval={(scope, targetId) => {
							setPendingAiScope(scope)
							setPendingAiTarget(targetId)
							navigate({
								view: 'ai-reports',
								...(scope === 'group' ? { groupId: targetId } : { runId: targetId }),
							})
						}}
					/>
				)
			case 'bad-cases':
				return (
					<BadCasesView
						runs={overview.runs}
						initialRunId={nav.runId}
						onReplaySample={(runId, sampleId) => navigate({ view: 'replay', runId, sampleId })}
					/>
				)
			case 'ai-reports':
				return (
					<AiReportsView
						runs={overview.runs}
						groups={overview.groups}
						evaluations={overview.aiEvaluations}
						aiDeltaText={liveState.aiDeltaText}
						initialScope={pendingAiScope}
						initialTargetId={pendingAiTarget ?? nav.groupId ?? nav.runId}
						onEvaluationSaved={() => {
							void loadOverview()
						}}
						onReplaySample={(runId, sampleId) => navigate({ view: 'replay', runId, sampleId })}
					/>
				)
			case 'settings':
				return (
					<SettingsView
						providers={overview.providers}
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
							onOpenModel={(modelId) => navigate({ view: 'models', modelId })}
						>
							<AppFrame
								activeRoute={nav.view}
								breadcrumbs={headerTrail.breadcrumbs}
								headerTitle={headerTrail.title}
								scrollResetKey={scrollResetKey}
								onNavigate={(view: WorkspaceRoute) => navigate({ view })}
								onOpenRun={(runId) => navigate({ view: 'replay', runId })}
								collapsed={collapsed}
								onCollapsedChange={setCollapsed}
								telemetry={telemetry}
								normalizerVersion={overview?.normalizerVersion ?? 'norm-ts-v1.0.0'}
								rescoring={rescoring}
								onRescoreAll={handleRescoreAll}
							>
								{renderBody()}
							</AppFrame>
						</ModelCatalogProvider>
					</LinkProvider>
				</TooltipProvider>
			</AccentProvider>
		</ThemeProvider>
	)
}
