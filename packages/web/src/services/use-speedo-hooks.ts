import type {
	AiEvaluationRecord,
	AiEvaluationScope,
	AiEvaluationTrack,
	AuditTag,
	BadCaseAnalysisReport,
	CaseCrossRunOutcome,
	CompareRunsResponse,
	DatasetDetailResponse,
	DatasetGlossaryRecord,
	DatasetRunSelector,
	EvalGroupRecord,
	EvalInvokeConfig,
	EvalMode,
	EvaluatedSampleDetail,
	FolderBrowseResponse,
	ManifestSample,
	NativeFolderPickResponse,
	PlaygroundSessionRecord,
	PlaygroundTargetSpec,
	ProviderProbeResult,
	RedactedAppSettings,
	RunSummaryItem,
	SampleTracePayload,
	SelectorPreviewResponse,
	SliceAggregateRecord,
	SuiteSourceStatus,
	UmerWeightConfig,
} from '@speedo/shared'
import { useCallback, useEffect, useRef, useState } from 'react'

import {
	addSuiteSourceApi,
	browseFoldersApi,
	compareRuns,
	deleteCustomUmerPreset,
	deleteDatasetGlossary,
	deleteSuiteSourceApi,
	extractDatasetGlossaryApi,
	fetchBadCases,
	fetchCaseCrossRunHistory,
	fetchDatasetDetail,
	fetchDatasetSliceAggregates,
	fetchPlaygroundSessions,
	fetchRunDetail,
	fetchRunSampleDetail,
	fetchRunSamples,
	fetchSampleTrace,
	fetchSettings,
	fetchSuiteSources,
	groupExistingRuns,
	launchEvalGroup,
	launchSingleRun,
	pickNativeFolderApi,
	previewDatasetSelector,
	probeProvider,
	reloadSuiteSourcesApi,
	runPlaygroundAudio,
	runPlaygroundCase,
	saveCustomUmerPreset,
	saveDatasetGlossary,
	saveDatasetNote,
	saveSampleAudit,
	type SettingsUpdatePatch,
	type SuiteSourcesMutationResponse,
	syncFromRosoSettings,
	triggerAiEvaluation,
	triggerAudioArbitration,
	triggerSemanticJudge,
	updateSettings,
	updateSuiteSourceApi,
} from './api-client.ts'

export type { SettingsUpdatePatch }

function useLatestRef<T>(value: T) {
	const ref = useRef(value)
	ref.current = value
	return ref
}

export function useDatasetDetail(
	datasetId: string | null | undefined,
	onError?: (err: Error) => void,
): { detail: DatasetDetailResponse | null; loading: boolean } {
	const [detail, setDetail] = useState<DatasetDetailResponse | null>(null)
	const [loading, setLoading] = useState(false)
	const onErrorRef = useLatestRef(onError)

	useEffect(() => {
		if (!datasetId) {
			setDetail(null)
			setLoading(false)
			return
		}
		let cancelled = false
		setLoading(true)
		fetchDatasetDetail(datasetId)
			.then((res) => {
				if (!cancelled) setDetail(res)
			})
			.catch((err) => {
				if (!cancelled && onErrorRef.current) {
					onErrorRef.current(err instanceof Error ? err : new Error(String(err)))
				}
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [datasetId, onErrorRef])

	return { detail, loading }
}

export function useDatasetSelectorPreview(
	selector: DatasetRunSelector,
): SelectorPreviewResponse | null {
	const [preview, setPreview] = useState<SelectorPreviewResponse | null>(null)

	useEffect(() => {
		let cancelled = false
		previewDatasetSelector(selector)
			.then((res) => {
				if (!cancelled) setPreview(res)
			})
			.catch(() => {
				if (!cancelled) setPreview(null)
			})
		return () => {
			cancelled = true
		}
	}, [selector])

	return preview
}

export function useRunDetail(runId: string | null | undefined): {
	summary: RunSummaryItem | null
	loading: boolean
	reload: () => void
} {
	const [state, setState] = useState<{
		runId: string | null
		summary: RunSummaryItem | null
	}>({ runId: null, summary: null })
	const [loading, setLoading] = useState(false)
	const [reloadSeq, setReloadSeq] = useState(0)

	const reload = useCallback(() => {
		setReloadSeq((n) => n + 1)
	}, [])

	useEffect(() => {
		if (!runId || reloadSeq < 0) {
			setState({ runId: null, summary: null })
			setLoading(false)
			return
		}
		let cancelled = false
		setLoading(true)
		fetchRunDetail(runId)
			.then((res) => {
				if (!cancelled) setState({ runId, summary: res.summary })
			})
			.catch(() => {
				if (!cancelled) setState({ runId, summary: null })
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [runId, reloadSeq])

	return {
		summary: state.runId === runId ? state.summary : null,
		loading: Boolean(runId) && (loading || state.runId !== runId),
		reload,
	}
}

export function useDatasetSliceAggregates(datasetId: string | null | undefined): {
	slicesByRun: Record<string, SliceAggregateRecord[]>
	loading: boolean
} {
	const [state, setState] = useState<{
		datasetId: string | null
		slicesByRun: Record<string, SliceAggregateRecord[]>
	}>({ datasetId: null, slicesByRun: {} })
	const [loading, setLoading] = useState(false)

	useEffect(() => {
		if (!datasetId) {
			setState({ datasetId: null, slicesByRun: {} })
			setLoading(false)
			return
		}
		let cancelled = false
		setLoading(true)
		fetchDatasetSliceAggregates(datasetId)
			.then((res) => {
				if (!cancelled) setState({ datasetId, slicesByRun: res.slicesByRun })
			})
			.catch(() => {
				if (!cancelled) setState({ datasetId, slicesByRun: {} })
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [datasetId])

	return {
		slicesByRun: state.datasetId === datasetId ? state.slicesByRun : {},
		loading: Boolean(datasetId) && (loading || state.datasetId !== datasetId),
	}
}

export function usePlaygroundSessions(initialSessions: readonly PlaygroundSessionRecord[]): {
	sessions: PlaygroundSessionRecord[]
	loading: boolean
	reload: () => void
} {
	const [sessions, setSessions] = useState<PlaygroundSessionRecord[]>(() => [...initialSessions])
	const [loading, setLoading] = useState(initialSessions.length === 0)
	const [reloadSeq, setReloadSeq] = useState(0)

	const reload = useCallback(() => {
		setReloadSeq((n) => n + 1)
	}, [])

	useEffect(() => {
		if (reloadSeq < 0) return
		let cancelled = false
		fetchPlaygroundSessions()
			.then((res) => {
				if (!cancelled) setSessions(res.sessions)
			})
			.catch(() => {
				// Preserve existing sessions on transient fetch error
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [reloadSeq])

	return { sessions, loading, reload }
}

export function useRunSamples(
	runId: string | null | undefined,
	onError?: (err: Error) => void,
	options?: { lite?: boolean },
): {
	samples: EvaluatedSampleDetail[]
	loading: boolean
	loadedRunId: string | null
	reload: () => void
} {
	const [state, setState] = useState<{
		runId: string | null
		samples: EvaluatedSampleDetail[]
	}>({ runId: null, samples: [] })
	const [loading, setLoading] = useState(false)
	const [reloadSeq, setReloadSeq] = useState(0)
	const onErrorRef = useLatestRef(onError)
	const lite = options?.lite ?? false

	const reload = useCallback(() => {
		setReloadSeq((n) => n + 1)
	}, [])

	useEffect(() => {
		if (!runId || reloadSeq < 0) {
			setState({ runId: null, samples: [] })
			setLoading(false)
			return
		}
		let cancelled = false
		setLoading(true)
		fetchRunSamples(runId, { lite })
			.then((res) => {
				if (!cancelled) setState({ runId, samples: res.samples })
			})
			.catch((err) => {
				if (!cancelled && onErrorRef.current) {
					onErrorRef.current(err instanceof Error ? err : new Error(String(err)))
				}
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [runId, lite, reloadSeq, onErrorRef])

	return { samples: state.samples, loading, loadedRunId: state.runId, reload }
}

export function useRunSampleDetail(
	runId: string | null | undefined,
	sampleId: string | null | undefined,
): {
	detail: EvaluatedSampleDetail | null
	loading: boolean
	reload: () => void
} {
	const targetKey = runId && sampleId ? `${runId}::${sampleId}` : null
	const [state, setState] = useState<{
		key: string | null
		detail: EvaluatedSampleDetail | null
	}>({ key: null, detail: null })
	const [loading, setLoading] = useState(false)
	const [reloadSeq, setReloadSeq] = useState(0)

	const reload = useCallback(() => {
		setReloadSeq((n) => n + 1)
	}, [])

	useEffect(() => {
		if (!runId || !sampleId || !targetKey || reloadSeq < 0) {
			setState({ key: null, detail: null })
			setLoading(false)
			return
		}
		let cancelled = false
		setLoading(true)
		fetchRunSampleDetail(runId, sampleId)
			.then((res) => {
				if (!cancelled)
					setState({ key: targetKey, detail: { sample: res.sample, score: res.score } })
			})
			.catch(() => {
				if (!cancelled) setState({ key: targetKey, detail: null })
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [runId, sampleId, targetKey, reloadSeq])

	return {
		detail: state.key === targetKey ? state.detail : null,
		loading: Boolean(targetKey) && (loading || state.key !== targetKey),
		reload,
	}
}

export function useAudioArbitrationTrigger() {
	const [running, setRunning] = useState(false)
	const run = useCallback(
		async (
			runId: string,
			options?: {
				scope?: Parameters<typeof triggerAudioArbitration>[1] extends infer O
					? O extends { scope?: infer S }
						? S
						: never
					: never
				sampleIds?: string[]
				force?: boolean
			},
		) => {
			setRunning(true)
			try {
				return await triggerAudioArbitration(runId, options)
			} finally {
				setRunning(false)
			}
		},
		[],
	)
	return { runAudioArbitration: run, audioArbitrating: running }
}

export function useSemanticJudgeTrigger() {
	const [running, setRunning] = useState(false)
	const run = useCallback(async (runId: string, options?: { force?: boolean; async?: boolean }) => {
		setRunning(true)
		try {
			return await triggerSemanticJudge(runId, options)
		} finally {
			setRunning(false)
		}
	}, [])
	return { runSemanticJudge: run, semanticJudging: running }
}

export function useUmerPresetMutation() {
	const [saving, setSaving] = useState(false)
	const savePreset = useCallback(async (preset: UmerWeightConfig) => {
		setSaving(true)
		try {
			return await saveCustomUmerPreset(preset)
		} finally {
			setSaving(false)
		}
	}, [])
	const removePreset = useCallback(async (id: string) => {
		return deleteCustomUmerPreset(id)
	}, [])
	return { savePreset, removePreset, saving }
}

export function useSampleTrace(
	runId: string | null | undefined,
	sampleId: string | null | undefined,
): SampleTracePayload | null {
	const [payload, setPayload] = useState<SampleTracePayload | null>(null)

	useEffect(() => {
		if (!runId || !sampleId) {
			setPayload(null)
			return
		}
		let cancelled = false
		fetchSampleTrace(runId, sampleId)
			.then((res) => {
				if (!cancelled) setPayload(res)
			})
			.catch(() => {
				if (!cancelled) setPayload(null)
			})
		return () => {
			cancelled = true
		}
	}, [runId, sampleId])

	return payload
}

export function useRunComparison(
	params: {
		baselineRunId: string
		candidateRunId: string
		metric: 'norm' | 'fmt'
	},
	onError?: (err: Error) => void,
): {
	result: CompareRunsResponse | null
	loading: boolean
} {
	const { baselineRunId, candidateRunId, metric } = params
	const activeKey =
		baselineRunId && candidateRunId && baselineRunId !== candidateRunId
			? `${baselineRunId}::${candidateRunId}::${metric}`
			: null
	const [state, setState] = useState<{
		key: string | null
		result: CompareRunsResponse | null
	}>({ key: null, result: null })
	const [loading, setLoading] = useState(false)
	const onErrorRef = useLatestRef(onError)

	useEffect(() => {
		if (!activeKey) {
			setState({ key: null, result: null })
			setLoading(false)
			return
		}
		let cancelled = false
		setLoading(true)
		compareRuns({ baselineRunId, candidateRunId, metric })
			.then((res) => {
				if (!cancelled) setState({ key: activeKey, result: res })
			})
			.catch((err) => {
				if (!cancelled && onErrorRef.current) {
					onErrorRef.current(err instanceof Error ? err : new Error(String(err)))
				}
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [activeKey, baselineRunId, candidateRunId, metric, onErrorRef])

	return {
		result: state.key === activeKey ? state.result : null,
		loading: Boolean(activeKey) && (loading || state.key !== activeKey),
	}
}

export function useBadCases(
	runId: string,
	onError?: (err: Error) => void,
): {
	report: BadCaseAnalysisReport | null
	loading: boolean
	reload: () => void
	saveAudit: (
		sampleId: string,
		auditTag: AuditTag | null,
		auditNote: string | null,
	) => Promise<void>
} {
	const [state, setState] = useState<{
		runId: string
		report: BadCaseAnalysisReport | null
	}>({ runId: '', report: null })
	const [loading, setLoading] = useState(false)
	const onErrorRef = useLatestRef(onError)

	const reload = useCallback(() => {
		if (!runId) {
			setState({ runId: '', report: null })
			return
		}
		fetchBadCases(runId)
			.then((res) => setState({ runId, report: res }))
			.catch((err) => {
				if (onErrorRef.current) {
					onErrorRef.current(err instanceof Error ? err : new Error(String(err)))
				}
			})
	}, [runId, onErrorRef])

	useEffect(() => {
		if (!runId) {
			setState({ runId: '', report: null })
			setLoading(false)
			return
		}
		let cancelled = false
		setLoading(true)
		fetchBadCases(runId)
			.then((res) => {
				if (!cancelled) setState({ runId, report: res })
			})
			.catch((err) => {
				if (!cancelled && onErrorRef.current) {
					onErrorRef.current(err instanceof Error ? err : new Error(String(err)))
				}
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [runId, onErrorRef])

	const saveAudit = useCallback(
		async (sampleId: string, auditTag: AuditTag | null, auditNote: string | null) => {
			await saveSampleAudit(runId, sampleId, auditTag, auditNote)
			reload()
		},
		[runId, reload],
	)

	return {
		report: state.runId === runId ? state.report : null,
		loading: Boolean(runId) && (loading || state.runId !== runId),
		reload,
		saveAudit,
	}
}

export function useSettingsController(onError?: (err: Error) => void): {
	settings: RedactedAppSettings | null
	reload: () => Promise<RedactedAppSettings | null>
	save: (patch: SettingsUpdatePatch) => Promise<RedactedAppSettings>
	syncRoso: () => Promise<{ synced: boolean; settings: RedactedAppSettings }>
	probe: (providerId: string) => Promise<ProviderProbeResult>
} {
	const [settings, setSettings] = useState<RedactedAppSettings | null>(null)
	const onErrorRef = useLatestRef(onError)

	const reload = useCallback(async () => {
		try {
			const res = await fetchSettings()
			setSettings(res.settings)
			return res.settings
		} catch (err) {
			if (onErrorRef.current) {
				onErrorRef.current(err instanceof Error ? err : new Error(String(err)))
			}
			return null
		}
	}, [onErrorRef])

	useEffect(() => {
		let cancelled = false
		fetchSettings()
			.then((res) => {
				if (!cancelled) setSettings(res.settings)
			})
			.catch((err) => {
				if (!cancelled && onErrorRef.current) {
					onErrorRef.current(err instanceof Error ? err : new Error(String(err)))
				}
			})
		return () => {
			cancelled = true
		}
	}, [onErrorRef])

	const save = useCallback(async (patch: SettingsUpdatePatch) => {
		const res = await updateSettings(patch)
		setSettings(res.settings)
		return res.settings
	}, [])

	const syncRoso = useCallback(async () => {
		const res = await syncFromRosoSettings()
		setSettings(res.settings)
		return res
	}, [])

	const probe = useCallback(async (providerId: string) => {
		return probeProvider(providerId)
	}, [])

	return { settings, reload, save, syncRoso, probe }
}

export function useRunLauncher(): {
	startSingleRun: (params: {
		providerId: string
		mode: EvalMode
		selector: DatasetRunSelector
		invokeConfig?: EvalInvokeConfig
	}) => Promise<{ accepted: boolean; matchedCount: number }>
	startEvalGroup: (params: {
		name: string
		description?: string
		selector: DatasetRunSelector
		specs: Array<{ providerId: string; mode: EvalMode; invokeConfig?: EvalInvokeConfig }>
	}) => Promise<{ accepted: boolean; group: EvalGroupRecord; matchedCount: number }>
	createGroupFromRuns: (params: {
		name: string
		runIds: string[]
		baselineRunId?: string
	}) => Promise<{ group: EvalGroupRecord }>
} {
	return {
		startSingleRun: launchSingleRun,
		startEvalGroup: launchEvalGroup,
		createGroupFromRuns: groupExistingRuns,
	}
}

export function usePlaygroundActions(): {
	runCase: (params: {
		datasetId: string
		sampleId: string
		targets: PlaygroundTargetSpec[]
		hotwords: string[]
		title?: string
	}) => Promise<{ session: PlaygroundSessionRecord }>
	runAudio: (params: {
		sourceKind: 'upload_wav' | 'mic_recording'
		audioBlob: Blob
		title: string
		targets: PlaygroundTargetSpec[]
		hotwords: string[]
	}) => Promise<{ session: PlaygroundSessionRecord }>
} {
	return {
		runCase: runPlaygroundCase,
		runAudio: runPlaygroundAudio,
	}
}

export function useDatasetNoteMutation(): {
	saveNote: (
		datasetId: string,
		note: string,
	) => Promise<{ datasetId: string; note: string; updatedAt: string }>
} {
	return { saveNote: saveDatasetNote }
}

export function useAiEvaluationActions(): {
	runEvaluation: (params: {
		scope: AiEvaluationScope
		targetId: string
		track?: AiEvaluationTrack | null
		force?: boolean
		async?: boolean
	}) => Promise<{ evaluation: AiEvaluationRecord; cached?: boolean; queued?: boolean }>
} {
	return { runEvaluation: triggerAiEvaluation }
}

export function useCaseHistory(
	datasetId: string | null | undefined,
	sampleId: string | null | undefined,
): {
	sample: ManifestSample | null
	outcomes: CaseCrossRunOutcome[]
	loading: boolean
	reload: () => void
} {
	const [sample, setSample] = useState<ManifestSample | null>(null)
	const [outcomes, setOutcomes] = useState<CaseCrossRunOutcome[]>([])
	const [loading, setLoading] = useState(false)

	const reload = useCallback(() => {
		if (!datasetId || !sampleId) {
			setSample(null)
			setOutcomes([])
			return
		}
		setLoading(true)
		fetchCaseCrossRunHistory(datasetId, sampleId)
			.then((res) => {
				setSample(res.sample)
				setOutcomes(res.outcomes)
			})
			.catch(() => {
				setOutcomes([])
			})
			.finally(() => setLoading(false))
	}, [datasetId, sampleId])

	useEffect(() => {
		if (!datasetId || !sampleId) {
			setSample(null)
			setOutcomes([])
			setLoading(false)
			return
		}
		let cancelled = false
		setLoading(true)
		fetchCaseCrossRunHistory(datasetId, sampleId)
			.then((res) => {
				if (cancelled) return
				setSample(res.sample)
				setOutcomes(res.outcomes)
			})
			.catch(() => {
				if (!cancelled) setOutcomes([])
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [datasetId, sampleId])

	return { sample, outcomes, loading, reload }
}

export function useSampleAuditMutation(): {
	saveAudit: (
		runId: string,
		sampleId: string,
		auditTag: AuditTag | null,
		auditNote: string | null,
	) => Promise<{
		runId: string
		sampleId: string
		auditTag: AuditTag | null
		auditNote: string | null
	}>
} {
	return { saveAudit: saveSampleAudit }
}

export function useDatasetGlossaryMutation(): {
	saveGlossary: (
		datasetId: string,
		terms: readonly string[],
		summary?: string,
	) => Promise<{ glossary: DatasetGlossaryRecord | null }>
	clearGlossary: (datasetId: string) => Promise<{ datasetId: string; deleted: boolean }>
	extractGlossary: (datasetId: string) => Promise<{ glossary: DatasetGlossaryRecord }>
} {
	return {
		saveGlossary: saveDatasetGlossary,
		clearGlossary: deleteDatasetGlossary,
		extractGlossary: extractDatasetGlossaryApi,
	}
}

export function useSuiteSourcesController(
	initialSources?: readonly SuiteSourceStatus[],
	onChanged?: () => void,
	onError?: (err: Error) => void,
): {
	sources: SuiteSourceStatus[]
	loading: boolean
	refresh: () => Promise<SuiteSourcesMutationResponse | null>
	addSource: (path: string, label?: string) => Promise<SuiteSourcesMutationResponse>
	toggleSource: (id: string, enabled: boolean) => Promise<SuiteSourcesMutationResponse>
	removeSource: (id: string) => Promise<SuiteSourcesMutationResponse>
	reloadSources: () => Promise<SuiteSourcesMutationResponse>
	browseFolders: (path?: string) => Promise<FolderBrowseResponse>
	pickNativeFolder: () => Promise<NativeFolderPickResponse>
} {
	const [sources, setSources] = useState<SuiteSourceStatus[]>(
		initialSources ? [...initialSources] : [],
	)
	const [loading, setLoading] = useState(!initialSources)
	const onChangedRef = useLatestRef(onChanged)
	const onErrorRef = useLatestRef(onError)

	useEffect(() => {
		if (initialSources) {
			setSources([...initialSources])
			setLoading(false)
		}
	}, [initialSources])

	const refresh = useCallback(async () => {
		setLoading(true)
		try {
			const res = await fetchSuiteSources()
			setSources(res.suiteSources)
			return res
		} catch (err) {
			onErrorRef.current?.(err instanceof Error ? err : new Error(String(err)))
			return null
		} finally {
			setLoading(false)
		}
	}, [onErrorRef])

	useEffect(() => {
		if (!initialSources) {
			void refresh()
		}
	}, [initialSources, refresh])

	const addSource = useCallback(
		async (path: string, label?: string) => {
			const res = await addSuiteSourceApi(path, label)
			setSources(res.suiteSources)
			onChangedRef.current?.()
			return res
		},
		[onChangedRef],
	)

	const toggleSource = useCallback(
		async (id: string, enabled: boolean) => {
			const res = await updateSuiteSourceApi(id, { enabled })
			setSources(res.suiteSources)
			onChangedRef.current?.()
			return res
		},
		[onChangedRef],
	)

	const removeSource = useCallback(
		async (id: string) => {
			const res = await deleteSuiteSourceApi(id)
			setSources(res.suiteSources)
			onChangedRef.current?.()
			return res
		},
		[onChangedRef],
	)

	const reloadSources = useCallback(async () => {
		const res = await reloadSuiteSourcesApi()
		setSources(res.suiteSources)
		onChangedRef.current?.()
		return res
	}, [onChangedRef])

	return {
		sources,
		loading,
		refresh,
		addSource,
		toggleSource,
		removeSource,
		reloadSources,
		browseFolders: browseFoldersApi,
		pickNativeFolder: pickNativeFolderApi,
	}
}
