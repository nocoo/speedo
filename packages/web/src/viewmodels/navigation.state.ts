import type { EvalMode } from '@speedo/shared'

export type WorkspaceRoute =
	| 'suites'
	| 'cases'
	| 'models'
	| 'playground'
	| 'runs'
	| 'run-progress'
	| 'leaderboard'
	| 'replay'
	| 'bad-cases'
	| 'ai-reports'
	| 'settings'

export type ReplayTab = 'compare' | 'detail' | 'replay'

export interface NavigationState {
	view: WorkspaceRoute
	datasetId?: string
	modelId?: string
	groupId?: string
	runId?: string
	compareRunId?: string
	sampleId?: string
	evalId?: string
	tab?: string
	stage?: 'plan'
	track?: EvalMode
}

export interface ReturnTarget {
	url: string
	label: string
	view: WorkspaceRoute
}

export interface SpeedoHistoryState {
	entryId: number
	canGoBack: boolean
	returnTo?: ReturnTarget
}

export interface ResolvedBackAction {
	label: string
	useBrowserBack: boolean
	fallbackTarget: NavigationState
}

const VALID_VIEWS = new Set<WorkspaceRoute>([
	'suites',
	'cases',
	'models',
	'playground',
	'runs',
	'run-progress',
	'leaderboard',
	'replay',
	'bad-cases',
	'ai-reports',
	'settings',
])

export type WorkspaceGroupLabel = 'Workbench' | 'Diagnostics' | 'System'

export interface WorkspaceBreadcrumbItem {
	label: string
	href?: string
}

export interface WorkspaceHeaderTrail {
	breadcrumbs: WorkspaceBreadcrumbItem[]
	title: string
}

export const WORKSPACE_LABELS: Record<WorkspaceRoute, string> = {
	suites: 'Suites',
	cases: 'Cases',
	models: 'Models',
	playground: 'Playground',
	runs: 'Eval Runs',
	'run-progress': 'Run Progress',
	leaderboard: 'Leaderboard',
	replay: 'Replay & Compare',
	'bad-cases': 'Bad Cases',
	'ai-reports': 'AI Reports',
	settings: 'Settings',
}

export const WORKSPACE_GROUPS: Record<WorkspaceRoute, WorkspaceGroupLabel> = {
	suites: 'Workbench',
	cases: 'Workbench',
	models: 'Workbench',
	playground: 'Workbench',
	runs: 'Workbench',
	'run-progress': 'Workbench',
	leaderboard: 'Diagnostics',
	replay: 'Diagnostics',
	'bad-cases': 'Diagnostics',
	'ai-reports': 'Diagnostics',
	settings: 'System',
}

export function resolveReplayTab(
	nav: Pick<NavigationState, 'tab' | 'sampleId' | 'compareRunId' | 'runId'> & {
		view?: WorkspaceRoute
	},
): ReplayTab {
	if (nav.tab === 'detail' || nav.tab === 'compare' || nav.tab === 'replay') {
		return nav.tab
	}
	if (nav.sampleId) return 'replay'
	if (nav.compareRunId) return 'compare'
	if (nav.runId) return 'detail'
	return 'compare'
}

export function describeReturnTargetLabel(
	nav: NavigationState,
	context?: { modelDisplayName?: string | null },
): string {
	if (nav.view === 'models' && nav.modelId) {
		return context?.modelDisplayName?.trim() || nav.modelId
	}
	if (nav.view === 'runs' && nav.stage === 'plan') {
		return 'Execution Plan'
	}
	if (nav.view === 'replay' && nav.runId) {
		const replayTab = resolveReplayTab(nav)
		if (replayTab === 'detail') return 'Run Detail'
		if (replayTab === 'replay') return 'Case Replay'
	}
	return WORKSPACE_LABELS[nav.view]
}

export function parseHistoryState(raw: unknown): SpeedoHistoryState | null {
	if (!raw || typeof raw !== 'object') return null
	const obj = raw as Record<string, unknown>
	const entryId = obj.entryId
	const canGoBack = obj.canGoBack
	if (typeof entryId !== 'number' || !Number.isFinite(entryId) || typeof canGoBack !== 'boolean') {
		return null
	}
	const rawReturn = obj.returnTo
	let returnTo: ReturnTarget | undefined
	if (rawReturn && typeof rawReturn === 'object') {
		const ret = rawReturn as Record<string, unknown>
		if (
			typeof ret.url === 'string' &&
			typeof ret.label === 'string' &&
			typeof ret.view === 'string' &&
			VALID_VIEWS.has(ret.view as WorkspaceRoute)
		) {
			returnTo = {
				url: ret.url,
				label: ret.label,
				view: ret.view as WorkspaceRoute,
			}
		}
	}
	return {
		entryId,
		canGoBack,
		...(returnTo ? { returnTo } : {}),
	}
}

export function resolveBackNavigation(input: {
	historyState: SpeedoHistoryState | null
	fallback?: { label: string; target: NavigationState }
	labelOverride?: string
}): ResolvedBackAction | null {
	const { historyState, fallback, labelOverride } = input
	if (historyState?.returnTo) {
		return {
			label: labelOverride ?? `Back to ${historyState.returnTo.label}`,
			useBrowserBack: historyState.canGoBack,
			fallbackTarget: parseNavigationLocation(historyState.returnTo.url),
		}
	}
	if (fallback) {
		return {
			label: labelOverride ?? fallback.label,
			useBrowserBack: false,
			fallbackTarget: fallback.target,
		}
	}
	return null
}

export function buildWorkspaceHeaderTrail(input: {
	nav: NavigationState
	runsStage?: 'configure' | 'plan'
	modelDisplayName?: string | null
	runDisplayLabel?: string | null
}): WorkspaceHeaderTrail {
	const { nav, runsStage, modelDisplayName, runDisplayLabel } = input
	if (nav.view === 'models' && nav.modelId) {
		return {
			breadcrumbs: [
				{ label: WORKSPACE_GROUPS.models },
				{ label: WORKSPACE_LABELS.models, href: serializeNavigationUrl({ view: 'models' }) },
			],
			title: modelDisplayName?.trim() || nav.modelId,
		}
	}
	if (nav.view === 'runs' && (nav.stage === 'plan' || runsStage === 'plan')) {
		return {
			breadcrumbs: [
				{ label: WORKSPACE_GROUPS.runs },
				{ label: WORKSPACE_LABELS.runs, href: serializeNavigationUrl({ view: 'runs' }) },
			],
			title: 'Execution Plan',
		}
	}
	if (nav.view === 'run-progress') {
		return {
			breadcrumbs: [
				{ label: WORKSPACE_GROUPS.runs },
				{ label: WORKSPACE_LABELS.runs, href: serializeNavigationUrl({ view: 'runs' }) },
			],
			title: WORKSPACE_LABELS['run-progress'],
		}
	}
	if (nav.view === 'replay') {
		const replayTab = resolveReplayTab(nav)
		if (replayTab === 'detail' && nav.runId) {
			return {
				breadcrumbs: [
					{ label: WORKSPACE_GROUPS.replay },
					{ label: WORKSPACE_LABELS.replay, href: serializeNavigationUrl({ view: 'replay' }) },
				],
				title: runDisplayLabel?.trim() || 'Run Detail',
			}
		}
		if (replayTab === 'replay' && nav.runId) {
			return {
				breadcrumbs: [
					{ label: WORKSPACE_GROUPS.replay },
					{ label: WORKSPACE_LABELS.replay, href: serializeNavigationUrl({ view: 'replay' }) },
					{
						label: 'Run Detail',
						href: serializeNavigationUrl({ view: 'replay', tab: 'detail', runId: nav.runId }),
					},
				],
				title: nav.sampleId && nav.sampleId !== '__first__' ? nav.sampleId : 'Case Replay',
			}
		}
	}
	return {
		breadcrumbs: [{ label: WORKSPACE_GROUPS[nav.view] }],
		title: WORKSPACE_LABELS[nav.view],
	}
}

function safeDecodeSegment(segment: string | undefined): string | undefined {
	if (!segment) return undefined
	try {
		return decodeURIComponent(segment)
	} catch {
		return segment
	}
}

export function parseNavigationLocation(pathnameOrUrl: string, search?: string): NavigationState {
	let rawPath = pathnameOrUrl
	let rawSearch = search ?? ''
	if (search === undefined) {
		const qIdx = pathnameOrUrl.indexOf('?')
		if (qIdx >= 0) {
			rawPath = pathnameOrUrl.slice(0, qIdx)
			rawSearch = pathnameOrUrl.slice(qIdx)
		}
	}

	const segments = rawPath
		.replace(/^\/+|\/+$/g, '')
		.split('/')
		.filter(Boolean)
	const seg0 = segments[0] as WorkspaceRoute | undefined
	const view: WorkspaceRoute = seg0 && VALID_VIEWS.has(seg0) ? seg0 : 'leaderboard'
	const seg1 = safeDecodeSegment(segments[1])

	const params = new URLSearchParams(rawSearch)
	const datasetId = (view === 'cases' ? seg1 : undefined) ?? (params.get('datasetId') || undefined)
	const modelId = (view === 'models' ? seg1 : undefined) ?? (params.get('modelId') || undefined)
	const groupId = params.get('groupId') || undefined
	const runId = params.get('runId') || undefined
	const compareRunId = params.get('compareRunId') || undefined
	const sampleId = params.get('sampleId') || undefined
	const evalId = params.get('evalId') || undefined
	const tab = params.get('tab') || undefined
	const rawStage = params.get('stage')
	const stage = rawStage === 'plan' ? 'plan' : undefined
	const rawTrack = params.get('track')
	const track: EvalMode | undefined =
		rawTrack === 'batch' || rawTrack === 'streaming' ? rawTrack : undefined

	return {
		view,
		...(datasetId ? { datasetId } : {}),
		...(modelId ? { modelId } : {}),
		...(groupId ? { groupId } : {}),
		...(runId ? { runId } : {}),
		...(compareRunId ? { compareRunId } : {}),
		...(sampleId ? { sampleId } : {}),
		...(evalId ? { evalId } : {}),
		...(tab ? { tab } : {}),
		...(stage ? { stage } : {}),
		...(track ? { track } : {}),
	}
}

export function serializeNavigationUrl(nav: NavigationState): string {
	let pathname = `/${nav.view}`
	const params = new URLSearchParams()

	if (nav.view === 'models' && nav.modelId) {
		pathname = `/models/${encodeURIComponent(nav.modelId)}`
	} else if (nav.modelId) {
		params.set('modelId', nav.modelId)
	}

	if (nav.view === 'cases' && nav.datasetId) {
		pathname = `/cases/${encodeURIComponent(nav.datasetId)}`
	} else if (nav.datasetId) {
		params.set('datasetId', nav.datasetId)
	}

	if (nav.groupId) params.set('groupId', nav.groupId)
	if (nav.runId) params.set('runId', nav.runId)
	if (nav.compareRunId) params.set('compareRunId', nav.compareRunId)
	if (nav.sampleId) params.set('sampleId', nav.sampleId)
	if (nav.evalId) params.set('evalId', nav.evalId)
	if (nav.tab) params.set('tab', nav.tab)
	if (nav.stage === 'plan') params.set('stage', 'plan')
	if (nav.track) params.set('track', nav.track)

	const query = params.toString()
	return query ? `${pathname}?${query}` : pathname
}
