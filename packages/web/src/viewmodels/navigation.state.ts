export type WorkspaceRoute =
	| 'suites'
	| 'cases'
	| 'models'
	| 'playground'
	| 'runs'
	| 'run-progress'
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
				{ label: WORKSPACE_LABELS.models, href: serializeNavigationSearch({ view: 'models' }) },
			],
			title: modelDisplayName?.trim() || nav.modelId,
		}
	}
	if (nav.view === 'runs' && runsStage === 'plan') {
		return {
			breadcrumbs: [
				{ label: WORKSPACE_GROUPS.runs },
				{ label: WORKSPACE_LABELS.runs, href: serializeNavigationSearch({ view: 'runs' }) },
			],
			title: 'Execution Plan',
		}
	}
	if (nav.view === 'run-progress') {
		return {
			breadcrumbs: [
				{ label: WORKSPACE_GROUPS.runs },
				{ label: WORKSPACE_LABELS.runs, href: serializeNavigationSearch({ view: 'runs' }) },
			],
			title: WORKSPACE_LABELS['run-progress'],
		}
	}
	return {
		breadcrumbs: [{ label: WORKSPACE_GROUPS[nav.view] }],
		title: WORKSPACE_LABELS[nav.view],
	}
}

export function parseNavigationSearch(search: string): NavigationState {
	const params = new URLSearchParams(search)
	const rawView = params.get('view') as WorkspaceRoute | null
	const view: WorkspaceRoute = rawView && VALID_VIEWS.has(rawView) ? rawView : 'replay'
	return {
		view,
		...(params.get('datasetId') ? { datasetId: params.get('datasetId') ?? undefined } : {}),
		...(params.get('modelId') ? { modelId: params.get('modelId') ?? undefined } : {}),
		...(params.get('groupId') ? { groupId: params.get('groupId') ?? undefined } : {}),
		...(params.get('runId') ? { runId: params.get('runId') ?? undefined } : {}),
		...(params.get('compareRunId')
			? { compareRunId: params.get('compareRunId') ?? undefined }
			: {}),
		...(params.get('sampleId') ? { sampleId: params.get('sampleId') ?? undefined } : {}),
		...(params.get('evalId') ? { evalId: params.get('evalId') ?? undefined } : {}),
	}
}

export function serializeNavigationSearch(nav: NavigationState): string {
	const params = new URLSearchParams()
	params.set('view', nav.view)
	if (nav.datasetId) params.set('datasetId', nav.datasetId)
	if (nav.modelId) params.set('modelId', nav.modelId)
	if (nav.groupId) params.set('groupId', nav.groupId)
	if (nav.runId) params.set('runId', nav.runId)
	if (nav.compareRunId) params.set('compareRunId', nav.compareRunId)
	if (nav.sampleId) params.set('sampleId', nav.sampleId)
	if (nav.evalId) params.set('evalId', nav.evalId)
	return `?${params.toString()}`
}
