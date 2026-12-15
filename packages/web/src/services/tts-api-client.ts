import type {
	ProviderProbeResult,
	SuiteSourceStatus,
	TtsAbVoteRecord,
	TtsDatasetCatalogEntry,
	TtsDatasetDetailResponse,
	TtsHumanDefectTag,
	TtsHumanRatingRecord,
	TtsMode,
	TtsOverviewResponse,
	TtsPlaygroundSessionRecord,
	TtsRunCompareResponse,
	TtsRunDetailResponse,
	TtsRunSelector,
	TtsRunSliceAggregateRecord,
	TtsRunStreamSseEvent,
	TtsSelectorPreviewResponse,
	TtsVoiceDescriptor,
} from '@speedo/shared'

let inflightTtsOverview: Promise<TtsOverviewResponse> | null = null

async function requestTtsJson<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, init)
	const text = await res.text()
	const data = text ? (JSON.parse(text) as T & { error?: string }) : ({} as T & { error?: string })
	if (!res.ok) {
		throw new Error(data.error || `Request failed (${res.status})`)
	}
	return data
}

export interface TtsSuiteSourcesMutationResponse {
	suiteSources: SuiteSourceStatus[]
	datasets: TtsDatasetCatalogEntry[]
	source?: SuiteSourceStatus
	deleted?: boolean
}

export async function fetchTtsOverview(): Promise<TtsOverviewResponse> {
	if (inflightTtsOverview) return inflightTtsOverview
	const promise = requestTtsJson<TtsOverviewResponse>('/api/tts/overview').finally(() => {
		if (inflightTtsOverview === promise) {
			inflightTtsOverview = null
		}
	})
	inflightTtsOverview = promise
	return promise
}

export async function fetchTtsDatasetDetail(datasetId: string): Promise<TtsDatasetDetailResponse> {
	return requestTtsJson<TtsDatasetDetailResponse>(
		`/api/tts/datasets/${encodeURIComponent(datasetId)}`,
	)
}

export async function previewTtsSelector(
	selector: TtsRunSelector,
): Promise<TtsSelectorPreviewResponse> {
	return requestTtsJson<TtsSelectorPreviewResponse>('/api/tts/datasets/preview-selector', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(selector),
	})
}

export async function fetchTtsSuiteSources(): Promise<TtsSuiteSourcesMutationResponse> {
	return requestTtsJson<TtsSuiteSourcesMutationResponse>('/api/tts/suite-sources')
}

export async function addTtsSuiteSource(
	path: string,
	label?: string,
): Promise<TtsSuiteSourcesMutationResponse> {
	return requestTtsJson<TtsSuiteSourcesMutationResponse>('/api/tts/suite-sources', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ path, ...(label?.trim() ? { label: label.trim() } : {}) }),
	})
}

export async function updateTtsSuiteSource(
	id: string,
	patch: { enabled?: boolean; label?: string },
): Promise<TtsSuiteSourcesMutationResponse> {
	return requestTtsJson<TtsSuiteSourcesMutationResponse>(
		`/api/tts/suite-sources/${encodeURIComponent(id)}`,
		{
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(patch),
		},
	)
}

export async function deleteTtsSuiteSource(id: string): Promise<TtsSuiteSourcesMutationResponse> {
	return requestTtsJson<TtsSuiteSourcesMutationResponse>(
		`/api/tts/suite-sources/${encodeURIComponent(id)}`,
		{ method: 'DELETE' },
	)
}

export async function reloadTtsSuiteSources(): Promise<TtsSuiteSourcesMutationResponse> {
	return requestTtsJson<TtsSuiteSourcesMutationResponse>('/api/tts/suite-sources/reload', {
		method: 'POST',
	})
}

export async function probeTtsProvider(providerId: string): Promise<ProviderProbeResult> {
	return requestTtsJson<ProviderProbeResult>(
		`/api/tts/providers/${encodeURIComponent(providerId)}/probe`,
		{ method: 'POST' },
	)
}

export async function fetchTtsVoices(providerId: string): Promise<{
	providerId: string
	voices: TtsVoiceDescriptor[]
}> {
	return requestTtsJson(`/api/tts/voices?provider=${encodeURIComponent(providerId)}`)
}

export async function fetchTtsPlaygroundSessions(): Promise<{
	sessions: TtsPlaygroundSessionRecord[]
}> {
	return requestTtsJson('/api/tts/playground')
}

export async function runTtsPlayground(params: {
	title?: string
	promptText: string
	language: string
	instruct?: string
	targets: Array<{ providerId: string; voiceId: string; mode?: TtsMode }>
}): Promise<{ session: TtsPlaygroundSessionRecord }> {
	return requestTtsJson('/api/tts/playground/run', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	})
}

export async function launchTtsRun(params: {
	providerId: string
	voiceId: string
	mode?: TtsMode
	selector: TtsRunSelector
	repeatCount?: number
	concurrency?: number
	dualStt?: boolean
	skipStt?: boolean
}): Promise<{
	accepted: boolean
	datasetId: string
	selectedSampleCount: number
	totalTasks: number
}> {
	return requestTtsJson('/api/tts/runs', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	})
}

export async function triggerTtsRescore(params: { runId?: string; all?: boolean }): Promise<{
	rescoredCount: number
	runIds?: string[]
}> {
	return requestTtsJson('/api/tts/runs/rescore', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	})
}

export async function fetchTtsRunDetail(runId: string): Promise<TtsRunDetailResponse> {
	return requestTtsJson<TtsRunDetailResponse>(`/api/tts/runs/${encodeURIComponent(runId)}`)
}

export async function saveTtsHumanRating(
	runId: string,
	sampleId: string,
	params: {
		repeatIndex?: number
		score05: number
		defectTags: TtsHumanDefectTag[]
		note?: string | null
	},
): Promise<{ rating: TtsHumanRatingRecord; slices: TtsRunSliceAggregateRecord[] | null }> {
	return requestTtsJson(
		`/api/tts/runs/${encodeURIComponent(runId)}/samples/${encodeURIComponent(sampleId)}/human-rating`,
		{
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(params),
		},
	)
}

export async function deleteTtsHumanRating(
	runId: string,
	sampleId: string,
	repeatIndex = 0,
): Promise<{ deleted: boolean; slices: TtsRunSliceAggregateRecord[] | null }> {
	return requestTtsJson(
		`/api/tts/runs/${encodeURIComponent(runId)}/samples/${encodeURIComponent(sampleId)}/human-rating?repeat=${repeatIndex}`,
		{ method: 'DELETE' },
	)
}

export async function setTtsRunExcluded(
	runId: string,
	excluded: boolean,
): Promise<{ excludedRunIds: string[] }> {
	return requestTtsJson(`/api/tts/runs/${encodeURIComponent(runId)}/exclude`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ excluded }),
	})
}

export async function triggerTtsAudioJudge(
	runId: string,
	params?: { policy?: 'dual' | 'gemini_only' | 'kiwy_only'; includeDiarization?: boolean },
): Promise<{
	judgedCount: number
	slices: TtsRunSliceAggregateRecord[]
}> {
	return requestTtsJson(`/api/tts/runs/${encodeURIComponent(runId)}/audio-judge`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params ?? {}),
	})
}

export async function fetchTtsAbVotes(params?: {
	datasetId?: string
	source?: 'human' | 'audio_llm_pairwise'
}): Promise<{ votes: TtsAbVoteRecord[] }> {
	const search = new URLSearchParams()
	if (params?.datasetId) search.set('datasetId', params.datasetId)
	if (params?.source) search.set('source', params.source)
	const qs = search.toString()
	return requestTtsJson(qs ? `/api/tts/ab-votes?${qs}` : '/api/tts/ab-votes')
}

export async function submitTtsAbVote(params: {
	datasetId: string
	sampleId: string
	runAId: string
	runBId: string
	winner: TtsAbVoteRecord['winner']
	source?: 'human' | 'audio_llm_pairwise'
	loudnessMatched?: boolean
	note?: string | null
}): Promise<{ vote: TtsAbVoteRecord }> {
	return requestTtsJson('/api/tts/ab-votes', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	})
}

export async function compareTtsRunsApi(params: {
	baselineRunId: string
	candidateRunId: string
	runPairwiseJudge?: boolean
	bidirectional?: boolean
}): Promise<TtsRunCompareResponse> {
	return requestTtsJson<TtsRunCompareResponse>('/api/tts/compare', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	})
}

export function subscribeTtsRunEvents(onEvent: (ev: TtsRunStreamSseEvent) => void): () => void {
	const es = new EventSource('/api/tts/runs/events')
	const eventTypes: Array<TtsRunStreamSseEvent['type']> = [
		'tts_snapshot',
		'tts_run_started',
		'tts_sample_progress',
		'tts_run_completed',
		'tts_judge_completed',
	]
	const listener = (raw: Event) => {
		const msg = raw as MessageEvent<string>
		if (!msg.data) return
		try {
			onEvent(JSON.parse(msg.data) as TtsRunStreamSseEvent)
		} catch {
			// Ignore malformed SSE payload
		}
	}
	for (const t of eventTypes) {
		es.addEventListener(t, listener)
	}
	return () => {
		for (const t of eventTypes) {
			es.removeEventListener(t, listener)
		}
		es.close()
	}
}

export function ttsRunSampleAudioUrl(runId: string, sampleId: string, repeatIndex = 0): string {
	return `/api/tts/runs/${encodeURIComponent(runId)}/samples/${encodeURIComponent(sampleId)}/audio?repeat=${repeatIndex}`
}

export function ttsPlaygroundAudioUrl(sessionId: string, targetKey: string): string {
	return `/api/tts/playground/${encodeURIComponent(sessionId)}/audio/${encodeURIComponent(targetKey)}`
}

export function ttsAnchorAudioUrl(filename: string): string {
	return `/api/tts/anchors/${encodeURIComponent(filename)}`
}
