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
	ManifestSample,
	PlaygroundSessionRecord,
	PlaygroundTargetSpec,
	ProviderProbeResult,
	RedactedAppSettings,
	RunSummaryItem,
	SampleTracePayload,
	SelectorPreviewResponse,
	SliceAggregateRecord,
} from '@speedo/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
	type SettingsUpdatePatch,
	compareRuns,
	deleteDatasetGlossary,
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
	groupExistingRuns,
	launchEvalGroup,
	launchSingleRun,
	previewDatasetSelector,
	probeProvider,
	runPlaygroundAudio,
	runPlaygroundCase,
	saveDatasetGlossary,
	saveDatasetNote,
	saveSampleAudit,
	syncFromRosoSettings,
	triggerAiEvaluation,
	triggerSemanticJudge,
	updateSettings,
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

export function useRunDetail(runId: string | null | undefined): RunSummaryItem | null {
	const [summary, setSummary] = useState<RunSummaryItem | null>(null)

	useEffect(() => {
		if (!runId) {
			setSummary(null)
			return
		}
		let cancelled = false
		fetchRunDetail(runId)
			.then((res) => {
				if (!cancelled) setSummary(res.summary)
			})
			.catch(() => {
				if (!cancelled) setSummary(null)
			})
		return () => {
			cancelled = true
		}
	}, [runId])

	return summary
}

export function useDatasetSliceAggregates(
	datasetId: string | null | undefined,
): Record<string, SliceAggregateRecord[]> {
	const [slicesByRun, setSlicesByRun] = useState<Record<string, SliceAggregateRecord[]>>({})

	useEffect(() => {
		if (!datasetId) {
			setSlicesByRun({})
			return
		}
		let cancelled = false
		fetchDatasetSliceAggregates(datasetId)
			.then((res) => {
				if (!cancelled) setSlicesByRun(res.slicesByRun)
			})
			.catch(() => {
				if (!cancelled) setSlicesByRun({})
			})
		return () => {
			cancelled = true
		}
	}, [datasetId])

	return slicesByRun
}

export function usePlaygroundSessions(initialSessions: readonly PlaygroundSessionRecord[]): {
	sessions: PlaygroundSessionRecord[]
	reload: () => void
} {
	const [sessions, setSessions] = useState<PlaygroundSessionRecord[]>(() => [...initialSessions])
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
		return () => {
			cancelled = true
		}
	}, [reloadSeq])

	return { sessions, reload }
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
): EvaluatedSampleDetail | null {
	const [detail, setDetail] = useState<EvaluatedSampleDetail | null>(null)

	useEffect(() => {
		if (!runId || !sampleId) {
			setDetail(null)
			return
		}
		let cancelled = false
		fetchRunSampleDetail(runId, sampleId)
			.then((res) => {
				if (!cancelled) setDetail({ sample: res.sample, score: res.score })
			})
			.catch(() => {
				if (!cancelled) setDetail(null)
			})
		return () => {
			cancelled = true
		}
	}, [runId, sampleId])

	return detail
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
): CompareRunsResponse | null {
	const [result, setResult] = useState<CompareRunsResponse | null>(null)
	const { baselineRunId, candidateRunId, metric } = params
	const onErrorRef = useLatestRef(onError)

	useEffect(() => {
		if (!baselineRunId || !candidateRunId || baselineRunId === candidateRunId) {
			setResult(null)
			return
		}
		let cancelled = false
		compareRuns({ baselineRunId, candidateRunId, metric })
			.then((res) => {
				if (!cancelled) setResult(res)
			})
			.catch((err) => {
				if (!cancelled && onErrorRef.current) {
					onErrorRef.current(err instanceof Error ? err : new Error(String(err)))
				}
			})
		return () => {
			cancelled = true
		}
	}, [baselineRunId, candidateRunId, metric, onErrorRef])

	return result
}

export function useBadCases(
	runId: string,
	onError?: (err: Error) => void,
): {
	report: BadCaseAnalysisReport | null
	reload: () => void
	saveAudit: (
		sampleId: string,
		auditTag: AuditTag | null,
		auditNote: string | null,
	) => Promise<void>
} {
	const [report, setReport] = useState<BadCaseAnalysisReport | null>(null)
	const onErrorRef = useLatestRef(onError)

	const reload = useCallback(() => {
		if (!runId) {
			setReport(null)
			return
		}
		fetchBadCases(runId)
			.then((res) => setReport(res))
			.catch((err) => {
				if (onErrorRef.current) {
					onErrorRef.current(err instanceof Error ? err : new Error(String(err)))
				}
			})
	}, [runId, onErrorRef])

	useEffect(() => {
		if (!runId) {
			setReport(null)
			return
		}
		let cancelled = false
		fetchBadCases(runId)
			.then((res) => {
				if (!cancelled) setReport(res)
			})
			.catch((err) => {
				if (!cancelled && onErrorRef.current) {
					onErrorRef.current(err instanceof Error ? err : new Error(String(err)))
				}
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

	return { report, reload, saveAudit }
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
