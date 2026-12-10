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

export interface NavigationState {
	view: WorkspaceRoute
	datasetId?: string
	modelId?: string
	groupId?: string
	runId?: string
	compareRunId?: string
	sampleId?: string
	evalId?: string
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

export function buildWorkspaceHeaderTrail(input: {
	nav: NavigationState
	runsStage?: 'configure' | 'plan'
	modelDisplayName?: string | null
}): WorkspaceHeaderTrail {
	const { nav, runsStage, modelDisplayName } = input
	if (nav.view === 'models' && nav.modelId) {
		return {
			breadcrumbs: [
				{ label: WORKSPACE_GROUPS.models },
				{ label: WORKSPACE_LABELS.models, href: serializeNavigationUrl({ view: 'models' }) },
			],
			title: modelDisplayName?.trim() || nav.modelId,
		}
	}
	if (nav.view === 'runs' && runsStage === 'plan') {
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

	return {
		view,
		...(datasetId ? { datasetId } : {}),
		...(modelId ? { modelId } : {}),
		...(groupId ? { groupId } : {}),
		...(runId ? { runId } : {}),
		...(compareRunId ? { compareRunId } : {}),
		...(sampleId ? { sampleId } : {}),
		...(evalId ? { evalId } : {}),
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

	const query = params.toString()
	return query ? `${pathname}?${query}` : pathname
}
