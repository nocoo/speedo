import type {
	AiEvaluationRecord,
	AiEvaluationScope,
	AiEvaluationTrack,
	AudioArbitrationOutcome,
	AudioArbitrationScope,
	AuditTag,
	CaseCrossRunOutcome,
	CompareRunsResponse,
	DatasetCatalogEntry,
	DatasetDetailResponse,
	DatasetGlossaryRecord,
	DatasetRunSelector,
	EvalDimensionId,
	EvalGroupRecord,
	EvalInvokeConfig,
	EvalMode,
	EvaluatedSampleDetail,
	FolderBrowseResponse,
	ManifestSample,
	NativeFolderPickResponse,
	OverviewResponse,
	PlaygroundSessionRecord,
	PlaygroundTargetSpec,
	ProviderDescriptor,
	ProviderProbeResult,
	RedactedAppSettings,
	RunStreamSseEvent,
	RunSummaryItem,
	SampleTracePayload,
	SelectorPreviewResponse,
	SliceAggregateRecord,
	SuiteSourceConfig,
	SuiteSourceStatus,
	UmerWeightConfig,
	VocabVersionRecord,
} from '@speedo/shared'

let inflightOverview: Promise<OverviewResponse> | null = null

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, init)
	const text = await res.text()
	const data = text ? (JSON.parse(text) as T & { error?: string }) : ({} as T & { error?: string })
	if (!res.ok) {
		throw new Error(data.error || `Request failed (${res.status})`)
	}
	return data
}

export async function fetchOverview(): Promise<OverviewResponse> {
	if (inflightOverview) return inflightOverview
	const promise = requestJson<OverviewResponse>('/api/stt/overview')
		.then((data) => {
			const providerMap = new Map<string, ProviderDescriptor>(
				data.providers.map((p) => [p.providerId, p]),
			)
			const vocabMap = new Map<string, VocabVersionRecord>(
				(data.vocabVersions ?? []).map((v) => [v.vocabId, v]),
			)
			for (const item of data.runs) {
				if (!item.provider) {
					item.provider = providerMap.get(item.run.providerId)
				}
				if (!item.vocab && item.run.vocabId) {
					item.vocab = vocabMap.get(item.run.vocabId) ?? null
				}
			}
			return data
		})
		.finally(() => {
			if (inflightOverview === promise) {
				inflightOverview = null
			}
		})
	inflightOverview = promise
	return promise
}

export async function fetchDatasetSliceAggregates(
	datasetId: string,
): Promise<{ datasetId: string; slicesByRun: Record<string, SliceAggregateRecord[]> }> {
	return requestJson(`/api/stt/datasets/${encodeURIComponent(datasetId)}/slices`)
}

export async function fetchRunDetail(runId: string): Promise<{ summary: RunSummaryItem }> {
	return requestJson(`/api/stt/runs/${encodeURIComponent(runId)}`)
}

export async function fetchPlaygroundSessions(): Promise<{
	sessions: PlaygroundSessionRecord[]
}> {
	return requestJson('/api/stt/playground')
}

export async function fetchDatasetDetail(datasetId: string): Promise<DatasetDetailResponse> {
	return requestJson<DatasetDetailResponse>(`/api/stt/datasets/${encodeURIComponent(datasetId)}`)
}

export async function fetchCaseCrossRunHistory(
	datasetId: string,
	sampleId: string,
): Promise<{
	datasetId: string
	sampleId: string
	sample: ManifestSample
	outcomes: CaseCrossRunOutcome[]
}> {
	return requestJson(
		`/api/stt/datasets/${encodeURIComponent(datasetId)}/cases/${encodeURIComponent(sampleId)}/history`,
	)
}

export async function saveDatasetNote(
	datasetId: string,
	note: string,
): Promise<{ datasetId: string; note: string; updatedAt: string }> {
	return requestJson(`/api/stt/datasets/${encodeURIComponent(datasetId)}/note`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ note }),
	})
}

export async function saveDatasetGlossary(
	datasetId: string,
	terms: readonly string[],
	summary = '',
): Promise<{ glossary: DatasetGlossaryRecord | null }> {
	return requestJson(`/api/stt/datasets/${encodeURIComponent(datasetId)}/glossary`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ terms, summary }),
	})
}

export async function deleteDatasetGlossary(
	datasetId: string,
): Promise<{ datasetId: string; deleted: boolean }> {
	return requestJson(`/api/stt/datasets/${encodeURIComponent(datasetId)}/glossary`, {
		method: 'DELETE',
	})
}

export async function extractDatasetGlossaryApi(
	datasetId: string,
): Promise<{ glossary: DatasetGlossaryRecord }> {
	return requestJson(`/api/stt/datasets/${encodeURIComponent(datasetId)}/glossary/extract`, {
		method: 'POST',
	})
}

export async function previewDatasetSelector(
	selector: DatasetRunSelector,
): Promise<SelectorPreviewResponse> {
	return requestJson<SelectorPreviewResponse>('/api/stt/datasets/preview-selector', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(selector),
	})
}

export async function fetchRunSamples(
	runId: string,
	options?: { lite?: boolean },
): Promise<{ samples: EvaluatedSampleDetail[] }> {
	const qs = options?.lite ? '?lite=1' : ''
	return requestJson(`/api/stt/runs/${encodeURIComponent(runId)}/samples${qs}`)
}

export async function fetchRunSampleDetail(
	runId: string,
	sampleId: string,
): Promise<{ runId: string; sample: ManifestSample; score: EvaluatedSampleDetail['score'] }> {
	return requestJson(
		`/api/stt/runs/${encodeURIComponent(runId)}/samples/${encodeURIComponent(sampleId)}`,
	)
}

export async function fetchSampleTrace(
	runId: string,
	sampleId: string,
): Promise<SampleTracePayload> {
	return requestJson(
		`/api/stt/runs/${encodeURIComponent(runId)}/traces/${encodeURIComponent(sampleId)}`,
	)
}

export async function fetchBadCases(runId: string) {
	return requestJson<import('@speedo/shared').BadCaseAnalysisReport>(
		`/api/stt/runs/${encodeURIComponent(runId)}/bad-cases`,
	)
}

export async function saveSampleAudit(
	runId: string,
	sampleId: string,
	auditTag: AuditTag | null,
	auditNote: string | null,
): Promise<{
	runId: string
	sampleId: string
	auditTag: AuditTag | null
	auditNote: string | null
}> {
	return requestJson(
		`/api/stt/runs/${encodeURIComponent(runId)}/samples/${encodeURIComponent(sampleId)}/audit`,
		{
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ auditTag, auditNote }),
		},
	)
}

export async function setRunExcludedFromModelStats(
	runId: string,
	excluded: boolean,
): Promise<{ runId: string; excluded: boolean; excludedRunIds: string[] }> {
	return requestJson(`/api/stt/runs/${encodeURIComponent(runId)}/exclude`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ excluded }),
	})
}

export async function launchSingleRun(params: {
	providerId: string
	mode: EvalMode
	selector: DatasetRunSelector
	invokeConfig?: EvalInvokeConfig
}): Promise<{ accepted: boolean; matchedCount: number }> {
	return requestJson('/api/stt/runs', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	})
}

export async function launchEvalGroup(params: {
	name: string
	description?: string
	selector: DatasetRunSelector
	specs: Array<{ providerId: string; mode: EvalMode; invokeConfig?: EvalInvokeConfig }>
}): Promise<{ accepted: boolean; group: EvalGroupRecord; matchedCount: number }> {
	return requestJson('/api/stt/groups', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	})
}

export async function groupExistingRuns(params: {
	name: string
	runIds: string[]
	baselineRunId?: string
}): Promise<{ group: EvalGroupRecord }> {
	return requestJson('/api/stt/groups/from-runs', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	})
}

export async function fetchVocabVersions(
	datasetId?: string,
): Promise<{ vocabs: VocabVersionRecord[] }> {
	const qs = datasetId ? `?datasetId=${encodeURIComponent(datasetId)}` : ''
	return requestJson(`/api/stt/vocabs${qs}`)
}

export async function fetchUmerPresets(): Promise<{ presets: UmerWeightConfig[] }> {
	return requestJson('/api/stt/umer-presets')
}

export async function saveCustomUmerPreset(
	preset: UmerWeightConfig,
): Promise<{ presets: UmerWeightConfig[] }> {
	return requestJson('/api/stt/umer-presets', {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(preset),
	})
}

export async function deleteCustomUmerPreset(id: string): Promise<{ presets: UmerWeightConfig[] }> {
	return requestJson(`/api/stt/umer-presets/${encodeURIComponent(id)}`, {
		method: 'DELETE',
	})
}

export async function triggerRunDimensionCompute(
	runId: string,
	dimensionId: EvalDimensionId,
	options?: { force?: boolean; async?: boolean },
): Promise<{
	runId: string
	dimensionId: EvalDimensionId
	queued?: boolean
	summary?: RunSummaryItem | null
}> {
	return requestJson(
		`/api/stt/runs/${encodeURIComponent(runId)}/dimensions/${encodeURIComponent(dimensionId)}`,
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(options ?? {}),
		},
	)
}

export async function triggerRescore(params: { runId?: string; all?: boolean }): Promise<{
	rescoredCount: number
	runIds: string[]
	elapsedMs: number
	normalizerVersion: string
}> {
	return requestJson('/api/stt/runs/rescore', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	})
}

export interface TriggerAudioArbitrationResponse {
	result: {
		runId: string
		datasetId: string
		judgeModel: string
		promptVersion: string
		scope: AudioArbitrationScope
		candidateCount: number
		cacheHits: number
		newlyArbitrated: number
		overriddenCount: number
		confirmedDirtyGtCount: number
		semMer: number | null
		unifiedMer: number | null
		elapsedMs: number
		results: Array<{
			sampleId: string
			outcome: AudioArbitrationOutcome
			overrodeSemantic: boolean
			hypFaithfulness: number
			dirtyGtProb: number
			nonSpeechHallucinationProb: number
			audioSeverity: string
			audioSeverityProb: number
			cached: boolean
		}>
	}
	summary: RunSummaryItem | null
	updatedSample?: { runId: string; sample: ManifestSample; score: EvaluatedSampleDetail['score'] }
}

export async function triggerAudioArbitration(
	runId: string,
	options?: { scope?: AudioArbitrationScope; sampleIds?: string[]; force?: boolean },
): Promise<TriggerAudioArbitrationResponse> {
	return requestJson<TriggerAudioArbitrationResponse>(
		`/api/stt/runs/${encodeURIComponent(runId)}/audio-arbitrate`,
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(options ?? {}),
		},
	)
}

export async function triggerSemanticJudge(
	runId: string,
	options?: { force?: boolean; async?: boolean },
): Promise<{
	queued?: boolean
	runId?: string
	result?: {
		runId: string
		zeroCostPassed: number
		cacheHits: number
		newlyJudged: number
		batchCalls: number
		semMer: number | null
		unifiedMer: number | null
		criticalErrorRate: number | null
		elapsedMs: number
	} | null
}> {
	return requestJson(`/api/stt/runs/${encodeURIComponent(runId)}/semantic-judge`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(options ?? {}),
	})
}

export async function compareRuns(params: {
	baselineRunId: string
	candidateRunId: string
	metric: 'norm' | 'fmt'
}): Promise<CompareRunsResponse> {
	return requestJson<CompareRunsResponse>('/api/stt/compare', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	})
}

export async function runPlaygroundCase(params: {
	datasetId: string
	sampleId: string
	targets: PlaygroundTargetSpec[]
	hotwords: string[]
	title?: string
}): Promise<{ session: PlaygroundSessionRecord }> {
	return requestJson('/api/stt/playground/run', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			sourceKind: 'dataset_sample',
			...params,
		}),
	})
}

export async function runPlaygroundAudio(params: {
	sourceKind: 'upload_wav' | 'mic_recording'
	audioBlob: Blob
	title: string
	targets: PlaygroundTargetSpec[]
	hotwords: string[]
}): Promise<{ session: PlaygroundSessionRecord }> {
	const form = new FormData()
	form.append('sourceKind', params.sourceKind)
	form.append('title', params.title)
	form.append('targets', JSON.stringify(params.targets))
	form.append('hotwords', params.hotwords.join(','))
	form.append('audio', params.audioBlob, 'playground.wav')
	return requestJson('/api/stt/playground/run', {
		method: 'POST',
		body: form,
	})
}

export async function triggerAiEvaluation(params: {
	scope: AiEvaluationScope
	targetId: string
	track?: AiEvaluationTrack | null
	force?: boolean
	async?: boolean
}): Promise<{ evaluation: AiEvaluationRecord; cached?: boolean; queued?: boolean }> {
	return requestJson('/api/stt/ai-evaluations', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	})
}

export async function fetchSettings(): Promise<{ settings: RedactedAppSettings }> {
	return requestJson('/api/settings')
}

export type SettingsUpdatePatch = {
	azureMai?: Partial<{
		baseUrl: string
		apiKey: string
		fastModel: string
		mai2Model: string
		streamingDeployment: string
	}>
	gemini?: Partial<{
		baseUrl: string
		flashModel: string
		latestModel: string
		transcribeModel: string
		transcribeLiveModel: string
		apiKey: string
	}>
	spero?: Partial<{
		baseUrl: string
		model: string
		apiKey: string
	}>
	dashscope?: Partial<{
		baseUrl: string
		model: string
		apiKey: string
	}>
	localWhisper?: Partial<{ baseUrl: string; model: string }>
	localEngines?: Record<string, Partial<{ baseUrl: string; model: string }>>
	magpie?: Partial<{ baseUrl: string; model: string; decisionModel: string; apiKey: string }>
	aiAutomation?: Partial<{
		autoAnalyzeRun: boolean
		autoAnalyzeGroup: boolean
		maxConcurrency: number
	}>
}

export async function updateSettings(
	patch: SettingsUpdatePatch,
): Promise<{ settings: RedactedAppSettings }> {
	return requestJson('/api/settings', {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(patch),
	})
}

export async function syncFromRosoSettings(): Promise<{
	synced: boolean
	settings: RedactedAppSettings
}> {
	return requestJson('/api/settings/sync-roso', { method: 'POST' })
}

export async function probeProvider(providerId: string): Promise<ProviderProbeResult> {
	return requestJson(`/api/stt/providers/${encodeURIComponent(providerId)}/probe`, {
		method: 'POST',
	})
}

export interface SuiteSourcesMutationResponse {
	source?: SuiteSourceConfig
	deleted?: boolean
	suiteSources: SuiteSourceStatus[]
	datasets: DatasetCatalogEntry[]
}

export async function fetchSuiteSources(): Promise<SuiteSourcesMutationResponse> {
	return requestJson('/api/stt/suite-sources')
}

export async function addSuiteSourceApi(
	path: string,
	label?: string,
): Promise<SuiteSourcesMutationResponse> {
	return requestJson('/api/stt/suite-sources', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ path, ...(label?.trim() ? { label: label.trim() } : {}) }),
	})
}

export async function updateSuiteSourceApi(
	id: string,
	patch: { enabled?: boolean; label?: string },
): Promise<SuiteSourcesMutationResponse> {
	return requestJson(`/api/stt/suite-sources/${encodeURIComponent(id)}`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(patch),
	})
}

export async function deleteSuiteSourceApi(id: string): Promise<SuiteSourcesMutationResponse> {
	return requestJson(`/api/stt/suite-sources/${encodeURIComponent(id)}`, {
		method: 'DELETE',
	})
}

export async function reloadSuiteSourcesApi(): Promise<SuiteSourcesMutationResponse> {
	return requestJson('/api/stt/suite-sources/reload', { method: 'POST' })
}

export async function browseFoldersApi(path?: string): Promise<FolderBrowseResponse> {
	return requestJson('/api/suite-sources/browse', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(path?.trim() ? { path: path.trim() } : {}),
	})
}

export async function pickNativeFolderApi(): Promise<NativeFolderPickResponse> {
	return requestJson('/api/suite-sources/pick-native', { method: 'POST' })
}

export function subscribeRunEvents(onEvent: (ev: RunStreamSseEvent) => void): () => void {
	const es = new EventSource('/api/stt/runs/events')
	const eventTypes: Array<RunStreamSseEvent['type']> = [
		'snapshot',
		'group_started',
		'run_started',
		'sample_started',
		'sample_progress',
		'loop_lag',
		'run_completed',
		'group_completed',
		'run_failed',
		'rescore_completed',
		'ai_eval_started',
		'ai_eval_delta',
		'ai_eval_completed',
	]
	const listener = (raw: Event) => {
		const msg = raw as MessageEvent<string>
		if (!msg.data) return
		try {
			onEvent(JSON.parse(msg.data) as RunStreamSseEvent)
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
