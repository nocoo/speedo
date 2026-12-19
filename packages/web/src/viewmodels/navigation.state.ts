import type { EvalMode } from '@speedo/shared'

import { type Locale, type MessageKey, translate } from '../i18n/index.ts'

export type WorkspaceDomain = 'stt' | 'tts'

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
	| 'tts-suites'
	| 'tts-models'
	| 'tts-playground'
	| 'tts-runs'
	| 'tts-leaderboard'
	| 'tts-replay'
	| 'settings'

export type ReplayTab = 'compare' | 'detail' | 'replay'
export type TtsReplayTab = 'detail' | 'replay' | 'ab'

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
	repeat?: number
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
	'tts-suites',
	'tts-models',
	'tts-playground',
	'tts-runs',
	'tts-leaderboard',
	'tts-replay',
	'settings',
])

const VALID_TTS_SEGMENTS = new Set<string>([
	'suites',
	'models',
	'playground',
	'runs',
	'leaderboard',
	'replay',
])

export function getRouteDomain(route: WorkspaceRoute): WorkspaceDomain | 'shared' {
	if (route === 'settings') return 'shared'
	if (route.startsWith('tts-')) return 'tts'
	return 'stt'
}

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
	'tts-suites': 'Suites',
	'tts-models': 'Models & Voices',
	'tts-playground': 'Playground',
	'tts-runs': 'Eval Runs',
	'tts-leaderboard': 'Leaderboard',
	'tts-replay': 'Replay & Blind A/B',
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
	'tts-suites': 'Workbench',
	'tts-models': 'Workbench',
	'tts-playground': 'Workbench',
	'tts-runs': 'Workbench',
	'tts-leaderboard': 'Diagnostics',
	'tts-replay': 'Diagnostics',
	settings: 'System',
}

const ROUTE_LABEL_KEYS: Record<WorkspaceRoute, MessageKey> = {
	suites: 'nav.suites',
	cases: 'nav.cases',
	models: 'nav.models',
	playground: 'nav.playground',
	runs: 'nav.runs',
	'run-progress': 'route.runProgress',
	leaderboard: 'nav.leaderboard',
	replay: 'nav.replay',
	'bad-cases': 'nav.badCases',
	'ai-reports': 'nav.aiReports',
	'tts-suites': 'nav.tts.suites',
	'tts-models': 'nav.tts.models',
	'tts-playground': 'nav.tts.playground',
	'tts-runs': 'nav.tts.runs',
	'tts-leaderboard': 'nav.tts.leaderboard',
	'tts-replay': 'nav.tts.replay',
	settings: 'nav.settings',
}

const GROUP_LABEL_KEYS: Record<WorkspaceGroupLabel, MessageKey> = {
	Workbench: 'nav.group.workbench',
	Diagnostics: 'nav.group.diagnostics',
	System: 'nav.group.system',
}

export function getWorkspaceLabel(route: WorkspaceRoute, locale: Locale = 'en'): string {
	return translate(locale, ROUTE_LABEL_KEYS[route])
}

export function getWorkspaceGroupLabel(route: WorkspaceRoute, locale: Locale = 'en'): string {
	return translate(locale, GROUP_LABEL_KEYS[WORKSPACE_GROUPS[route]])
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

export function resolveTtsReplayTab(
	nav: Pick<NavigationState, 'tab' | 'sampleId' | 'compareRunId' | 'runId'>,
): TtsReplayTab {
	if (nav.tab === 'detail' || nav.tab === 'replay' || nav.tab === 'ab') {
		return nav.tab
	}
	if (nav.sampleId) return 'replay'
	if (nav.compareRunId) return 'ab'
	return 'detail'
}

export function describeReturnTargetLabel(
	nav: NavigationState,
	context?: { modelDisplayName?: string | null },
	locale: Locale = 'en',
): string {
	if (nav.view === 'models' && nav.modelId) {
		return context?.modelDisplayName?.trim() || nav.modelId
	}
	if (nav.view === 'runs' && nav.stage === 'plan') {
		return translate(locale, 'route.executionPlan')
	}
	if (nav.view === 'replay' && nav.runId) {
		const replayTab = resolveReplayTab(nav)
		if (replayTab === 'detail') return translate(locale, 'route.runDetail')
		if (replayTab === 'replay') return translate(locale, 'route.caseReplay')
	}
	if (nav.view === 'tts-replay') {
		const ttsTab = resolveTtsReplayTab(nav)
		if (ttsTab === 'detail' && nav.runId) return translate(locale, 'route.runDetail')
		if (ttsTab === 'replay' && nav.runId) return translate(locale, 'route.caseReplay')
		if (ttsTab === 'ab') return translate(locale, 'route.ttsBlindAb')
	}
	return getWorkspaceLabel(nav.view, locale)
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

export function resolveBackNavigation(
	input: {
		historyState: SpeedoHistoryState | null
		fallback?: { label: string; target: NavigationState }
		labelOverride?: string
	},
	locale: Locale = 'en',
): ResolvedBackAction | null {
	const { historyState, fallback, labelOverride } = input
	if (historyState?.returnTo) {
		return {
			label:
				labelOverride ?? translate(locale, 'route.backTo', { target: historyState.returnTo.label }),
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

export function buildWorkspaceHeaderTrail(
	input: {
		nav: NavigationState
		runsStage?: 'configure' | 'plan'
		modelDisplayName?: string | null
		runDisplayLabel?: string | null
	},
	locale: Locale = 'en',
): WorkspaceHeaderTrail {
	const { nav, runsStage, modelDisplayName, runDisplayLabel } = input
	if (nav.view === 'models' && nav.modelId) {
		return {
			breadcrumbs: [
				{ label: getWorkspaceGroupLabel('models', locale) },
				{
					label: getWorkspaceLabel('models', locale),
					href: serializeNavigationUrl({ view: 'models' }),
				},
			],
			title: modelDisplayName?.trim() || nav.modelId,
		}
	}
	if (nav.view === 'runs' && (nav.stage === 'plan' || runsStage === 'plan')) {
		return {
			breadcrumbs: [
				{ label: getWorkspaceGroupLabel('runs', locale) },
				{
					label: getWorkspaceLabel('runs', locale),
					href: serializeNavigationUrl({ view: 'runs' }),
				},
			],
			title: translate(locale, 'route.executionPlan'),
		}
	}
	if (nav.view === 'run-progress') {
		return {
			breadcrumbs: [
				{ label: getWorkspaceGroupLabel('runs', locale) },
				{
					label: getWorkspaceLabel('runs', locale),
					href: serializeNavigationUrl({ view: 'runs' }),
				},
			],
			title: getWorkspaceLabel('run-progress', locale),
		}
	}
	if (nav.view === 'replay') {
		const replayTab = resolveReplayTab(nav)
		if (replayTab === 'detail' && nav.runId) {
			return {
				breadcrumbs: [
					{ label: getWorkspaceGroupLabel('replay', locale) },
					{
						label: getWorkspaceLabel('replay', locale),
						href: serializeNavigationUrl({ view: 'replay' }),
					},
				],
				title: runDisplayLabel?.trim() || translate(locale, 'route.runDetail'),
			}
		}
		if (replayTab === 'replay' && nav.runId) {
			return {
				breadcrumbs: [
					{ label: getWorkspaceGroupLabel('replay', locale) },
					{
						label: getWorkspaceLabel('replay', locale),
						href: serializeNavigationUrl({ view: 'replay' }),
					},
					{
						label: translate(locale, 'route.runDetail'),
						href: serializeNavigationUrl({ view: 'replay', tab: 'detail', runId: nav.runId }),
					},
				],
				title:
					nav.sampleId && nav.sampleId !== '__first__'
						? nav.sampleId
						: translate(locale, 'route.caseReplay'),
			}
		}
	}
	if (nav.view === 'tts-replay') {
		const ttsTab = resolveTtsReplayTab(nav)
		if (ttsTab === 'detail' && nav.runId) {
			return {
				breadcrumbs: [
					{ label: getWorkspaceGroupLabel('tts-replay', locale) },
					{
						label: getWorkspaceLabel('tts-replay', locale),
						href: serializeNavigationUrl({ view: 'tts-replay' }),
					},
				],
				title: runDisplayLabel?.trim() || translate(locale, 'route.runDetail'),
			}
		}
		if (ttsTab === 'replay' && nav.runId) {
			return {
				breadcrumbs: [
					{ label: getWorkspaceGroupLabel('tts-replay', locale) },
					{
						label: getWorkspaceLabel('tts-replay', locale),
						href: serializeNavigationUrl({ view: 'tts-replay' }),
					},
					{
						label: translate(locale, 'route.runDetail'),
						href: serializeNavigationUrl({
							view: 'tts-replay',
							tab: 'detail',
							runId: nav.runId,
						}),
					},
				],
				title:
					nav.sampleId && nav.sampleId !== '__first__'
						? nav.sampleId
						: translate(locale, 'route.caseReplay'),
			}
		}
		if (ttsTab === 'ab') {
			return {
				breadcrumbs: [
					{ label: getWorkspaceGroupLabel('tts-replay', locale) },
					{
						label: getWorkspaceLabel('tts-replay', locale),
						href: serializeNavigationUrl({ view: 'tts-replay' }),
					},
				],
				title: translate(locale, 'route.ttsBlindAb'),
			}
		}
	}
	return {
		breadcrumbs: [{ label: getWorkspaceGroupLabel(nav.view, locale) }],
		title: getWorkspaceLabel(nav.view, locale),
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
	let view: WorkspaceRoute = 'leaderboard'
	let detailSegment: string | undefined
	if (segments[0] === 'settings') {
		view = 'settings'
	} else if (segments[0] === 'tts') {
		const seg = segments[1]
		if (seg && VALID_TTS_SEGMENTS.has(seg)) {
			view = `tts-${seg}` as WorkspaceRoute
		} else {
			view = 'tts-leaderboard'
		}
	} else if (segments[0] === 'stt') {
		const cand = segments[1] as WorkspaceRoute | undefined
		if (cand && cand !== 'settings' && !cand.startsWith('tts-') && VALID_VIEWS.has(cand)) {
			view = cand
			detailSegment = safeDecodeSegment(segments[2])
		}
	}

	const params = new URLSearchParams(rawSearch)
	const datasetId =
		(view === 'cases' ? detailSegment : undefined) ?? (params.get('datasetId') || undefined)
	const modelId =
		(view === 'models' ? detailSegment : undefined) ?? (params.get('modelId') || undefined)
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
	const rawRepeat = params.get('repeat')
	const parsedRepeat = rawRepeat !== null ? Number.parseInt(rawRepeat, 10) : Number.NaN
	const repeat = Number.isInteger(parsedRepeat) && parsedRepeat >= 0 ? parsedRepeat : undefined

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
		...(repeat !== undefined ? { repeat } : {}),
	}
}

export function serializeNavigationUrl(nav: NavigationState): string {
	let pathname =
		nav.view === 'settings'
			? '/settings'
			: nav.view.startsWith('tts-')
				? `/tts/${nav.view.slice(4)}`
				: `/stt/${nav.view}`
	const params = new URLSearchParams()

	if (nav.view === 'models' && nav.modelId) {
		pathname = `/stt/models/${encodeURIComponent(nav.modelId)}`
	} else if (nav.modelId) {
		params.set('modelId', nav.modelId)
	}

	if (nav.view === 'cases' && nav.datasetId) {
		pathname = `/stt/cases/${encodeURIComponent(nav.datasetId)}`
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
	if (nav.repeat !== undefined && nav.repeat >= 0) params.set('repeat', String(nav.repeat))

	const query = params.toString()
	return query ? `${pathname}?${query}` : pathname
}
