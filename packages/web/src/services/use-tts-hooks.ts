import type {
	FolderBrowseResponse,
	NativeFolderPickResponse,
	ProviderProbeResult,
	SuiteSourceStatus,
	TtsAbVoteRecord,
	TtsDatasetDetailResponse,
	TtsHumanDefectTag,
	TtsHumanRatingRecord,
	TtsMode,
	TtsPlaygroundSessionRecord,
	TtsRunCompareResponse,
	TtsRunDetailResponse,
	TtsRunSelector,
	TtsRunSliceAggregateRecord,
	TtsSelectorPreviewResponse,
	TtsVoiceDescriptor,
} from '@speedo/shared'
import { useCallback, useEffect, useRef, useState } from 'react'

import { browseFoldersApi, pickNativeFolderApi } from './api-client.ts'
import {
	addTtsSuiteSource,
	compareTtsRunsApi,
	deleteTtsHumanRating,
	deleteTtsSuiteSource,
	fetchTtsAbVotes,
	fetchTtsDatasetDetail,
	fetchTtsPlaygroundSessions,
	fetchTtsRunDetail,
	fetchTtsSuiteSources,
	fetchTtsVoices,
	launchTtsRun,
	previewTtsSelector,
	probeTtsProvider,
	reloadTtsSuiteSources,
	runTtsPlayground,
	saveTtsHumanRating,
	setTtsRunExcluded,
	submitTtsAbVote,
	triggerTtsAudioJudge,
	triggerTtsRescore,
	ttsAnchorAudioUrl,
	ttsPlaygroundAudioUrl,
	ttsRunSampleAudioUrl,
	type TtsSuiteSourcesMutationResponse,
	updateTtsSuiteSource,
} from './tts-api-client.ts'
import { decodeAudioWaveformPeaks, pauseActiveTtsAudio } from './tts-audio-engine.ts'

export { pauseActiveTtsAudio, ttsAnchorAudioUrl, ttsPlaygroundAudioUrl, ttsRunSampleAudioUrl }

function useLatestRef<T>(value: T) {
	const ref = useRef(value)
	ref.current = value
	return ref
}

export function useTtsDatasetDetail(
	datasetId: string | null | undefined,
	onError?: (err: Error) => void,
): { detail: TtsDatasetDetailResponse | null; loading: boolean } {
	const [detail, setDetail] = useState<TtsDatasetDetailResponse | null>(null)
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
		fetchTtsDatasetDetail(datasetId)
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

export function useTtsSelectorPreview(
	selector: TtsRunSelector | null,
): TtsSelectorPreviewResponse | null {
	const [preview, setPreview] = useState<TtsSelectorPreviewResponse | null>(null)
	const selectorKey = selector ? JSON.stringify(selector) : ''

	useEffect(() => {
		if (!selectorKey) {
			setPreview(null)
			return
		}
		const parsed = JSON.parse(selectorKey) as TtsRunSelector
		if (!parsed.datasetId) {
			setPreview(null)
			return
		}
		let cancelled = false
		previewTtsSelector(parsed)
			.then((res) => {
				if (!cancelled) setPreview(res)
			})
			.catch(() => {
				if (!cancelled) setPreview(null)
			})
		return () => {
			cancelled = true
		}
	}, [selectorKey])

	return preview
}

export function useTtsVoices(): {
	voicesByProvider: Record<string, TtsVoiceDescriptor[]>
	loadingProviderId: string | null
	loadVoices: (providerId: string) => Promise<TtsVoiceDescriptor[]>
} {
	const [voicesByProvider, setVoicesByProvider] = useState<Record<string, TtsVoiceDescriptor[]>>({})
	const [loadingProviderId, setLoadingProviderId] = useState<string | null>(null)

	const loadVoices = useCallback(async (providerId: string) => {
		setLoadingProviderId(providerId)
		try {
			const res = await fetchTtsVoices(providerId)
			setVoicesByProvider((prev) => ({ ...prev, [providerId]: res.voices }))
			return res.voices
		} finally {
			setLoadingProviderId(null)
		}
	}, [])

	return { voicesByProvider, loadingProviderId, loadVoices }
}

export function useTtsProviderProbe(): {
	probingId: string | null
	results: Record<string, ProviderProbeResult>
	probe: (providerId: string) => Promise<ProviderProbeResult>
} {
	const [probingId, setProbingId] = useState<string | null>(null)
	const [results, setResults] = useState<Record<string, ProviderProbeResult>>({})

	const probe = useCallback(async (providerId: string) => {
		setProbingId(providerId)
		try {
			const res = await probeTtsProvider(providerId)
			setResults((prev) => ({ ...prev, [providerId]: res }))
			return res
		} finally {
			setProbingId(null)
		}
	}, [])

	return { probingId, results, probe }
}

export function useTtsPlaygroundActions(initialSessions: readonly TtsPlaygroundSessionRecord[]): {
	sessions: TtsPlaygroundSessionRecord[]
	running: boolean
	reload: () => Promise<void>
	synthesize: (params: {
		title?: string
		promptText: string
		language: string
		instruct?: string
		targets: Array<{ providerId: string; voiceId: string; mode?: TtsMode }>
	}) => Promise<TtsPlaygroundSessionRecord>
} {
	const [sessions, setSessions] = useState<TtsPlaygroundSessionRecord[]>(() => [...initialSessions])
	const [running, setRunning] = useState(false)

	useEffect(() => {
		setSessions([...initialSessions])
	}, [initialSessions])

	const reload = useCallback(async () => {
		const res = await fetchTtsPlaygroundSessions()
		setSessions(res.sessions)
	}, [])

	const synthesize = useCallback(
		async (params: {
			title?: string
			promptText: string
			language: string
			instruct?: string
			targets: Array<{ providerId: string; voiceId: string; mode?: TtsMode }>
		}) => {
			setRunning(true)
			try {
				const res = await runTtsPlayground(params)
				setSessions((prev) => [
					res.session,
					...prev.filter((s) => s.sessionId !== res.session.sessionId),
				])
				return res.session
			} finally {
				setRunning(false)
			}
		},
		[],
	)

	return { sessions, running, reload, synthesize }
}

export function useTtsRunActions(): {
	launchRun: typeof launchTtsRun
	rescoreRun: (runId: string) => ReturnType<typeof triggerTtsRescore>
	rescoreAll: () => ReturnType<typeof triggerTtsRescore>
	triggerAudioJudge: typeof triggerTtsAudioJudge
	setExcluded: typeof setTtsRunExcluded
} {
	const rescoreRun = useCallback((runId: string) => triggerTtsRescore({ runId }), [])
	const rescoreAll = useCallback(() => triggerTtsRescore({ all: true }), [])
	return {
		launchRun: launchTtsRun,
		rescoreRun,
		rescoreAll,
		triggerAudioJudge: triggerTtsAudioJudge,
		setExcluded: setTtsRunExcluded,
	}
}

export function useTtsRunDetail(runId: string | null | undefined): {
	detail: TtsRunDetailResponse | null
	loading: boolean
	reload: () => void
} {
	const [state, setState] = useState<{
		runId: string | null
		detail: TtsRunDetailResponse | null
	}>({ runId: null, detail: null })
	const [loading, setLoading] = useState(false)
	const [reloadSeq, setReloadSeq] = useState(0)

	const reload = useCallback(() => {
		setReloadSeq((n) => n + 1)
	}, [])

	useEffect(() => {
		if (!runId || reloadSeq < 0) {
			setState({ runId: null, detail: null })
			setLoading(false)
			return
		}
		let cancelled = false
		setLoading(true)
		fetchTtsRunDetail(runId)
			.then((res) => {
				if (!cancelled) setState({ runId, detail: res })
			})
			.catch(() => {
				if (!cancelled) setState({ runId, detail: null })
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [runId, reloadSeq])

	return {
		detail: state.runId === runId ? state.detail : null,
		loading: Boolean(runId) && (loading || state.runId !== runId),
		reload,
	}
}

export function useTtsHumanRatingMutation(): {
	saving: boolean
	saveRating: (
		runId: string,
		sampleId: string,
		params: {
			repeatIndex?: number
			score05: number
			defectTags: TtsHumanDefectTag[]
			note?: string | null
		},
	) => Promise<{ rating: TtsHumanRatingRecord; slices: TtsRunSliceAggregateRecord[] | null }>
	clearRating: (
		runId: string,
		sampleId: string,
		repeatIndex?: number,
	) => Promise<{ deleted: boolean; slices: TtsRunSliceAggregateRecord[] | null }>
} {
	const [saving, setSaving] = useState(false)

	const saveRating = useCallback(
		async (
			runId: string,
			sampleId: string,
			params: {
				repeatIndex?: number
				score05: number
				defectTags: TtsHumanDefectTag[]
				note?: string | null
			},
		) => {
			setSaving(true)
			try {
				return await saveTtsHumanRating(runId, sampleId, params)
			} finally {
				setSaving(false)
			}
		},
		[],
	)

	const clearRating = useCallback(async (runId: string, sampleId: string, repeatIndex = 0) => {
		setSaving(true)
		try {
			return await deleteTtsHumanRating(runId, sampleId, repeatIndex)
		} finally {
			setSaving(false)
		}
	}, [])

	return { saving, saveRating, clearRating }
}

export function useTtsAbVotes(datasetId?: string | 'all'): {
	votes: TtsAbVoteRecord[]
	loading: boolean
	submitting: boolean
	reload: () => void
	submitVote: typeof submitTtsAbVote
} {
	const [votes, setVotes] = useState<TtsAbVoteRecord[]>([])
	const [loading, setLoading] = useState(true)
	const [submitting, setSubmitting] = useState(false)
	const [reloadSeq, setReloadSeq] = useState(0)

	const reload = useCallback(() => {
		setReloadSeq((n) => n + 1)
	}, [])

	useEffect(() => {
		if (reloadSeq < 0) return
		let cancelled = false
		setLoading(true)
		const dsFilter = datasetId && datasetId !== 'all' ? datasetId : undefined
		fetchTtsAbVotes(dsFilter ? { datasetId: dsFilter } : undefined)
			.then((res) => {
				if (!cancelled) setVotes(res.votes)
			})
			.catch(() => {
				if (!cancelled) setVotes([])
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [datasetId, reloadSeq])

	const submitVote = useCallback(async (params: Parameters<typeof submitTtsAbVote>[0]) => {
		setSubmitting(true)
		try {
			const res = await submitTtsAbVote(params)
			setVotes((prev) => [res.vote, ...prev])
			return res
		} finally {
			setSubmitting(false)
		}
	}, [])

	return { votes, loading, submitting, reload, submitVote }
}

export function useTtsRunCompare(
	baselineRunId: string | null | undefined,
	candidateRunId: string | null | undefined,
): {
	result: TtsRunCompareResponse | null
	loading: boolean
	judgingPairwise: boolean
	runPairwiseJudge: (bidirectional?: boolean) => Promise<TtsRunCompareResponse | null>
} {
	const activeKey =
		baselineRunId && candidateRunId && baselineRunId !== candidateRunId
			? `${baselineRunId}::${candidateRunId}`
			: null
	const [state, setState] = useState<{
		key: string | null
		result: TtsRunCompareResponse | null
	}>({ key: null, result: null })
	const [loading, setLoading] = useState(false)
	const [judgingPairwise, setJudgingPairwise] = useState(false)

	useEffect(() => {
		if (!activeKey || !baselineRunId || !candidateRunId) {
			setState({ key: null, result: null })
			setLoading(false)
			return
		}
		let cancelled = false
		setLoading(true)
		compareTtsRunsApi({ baselineRunId, candidateRunId })
			.then((res) => {
				if (!cancelled) setState({ key: activeKey, result: res })
			})
			.catch(() => {
				if (!cancelled) setState({ key: activeKey, result: null })
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [activeKey, baselineRunId, candidateRunId])

	const runPairwiseJudge = useCallback(
		async (bidirectional = true) => {
			if (!activeKey || !baselineRunId || !candidateRunId) return null
			setJudgingPairwise(true)
			try {
				const res = await compareTtsRunsApi({
					baselineRunId,
					candidateRunId,
					runPairwiseJudge: true,
					bidirectional,
				})
				setState({ key: activeKey, result: res })
				return res
			} finally {
				setJudgingPairwise(false)
			}
		},
		[activeKey, baselineRunId, candidateRunId],
	)

	return {
		result: state.key === activeKey ? state.result : null,
		loading: Boolean(activeKey) && (loading || state.key !== activeKey),
		judgingPairwise,
		runPairwiseJudge,
	}
}

export function useTtsSuiteSourcesController(
	initialSources?: readonly SuiteSourceStatus[],
	onChanged?: () => void,
	onError?: (err: Error) => void,
): {
	sources: SuiteSourceStatus[]
	loading: boolean
	refresh: () => Promise<TtsSuiteSourcesMutationResponse | null>
	addSource: (path: string, label?: string) => Promise<TtsSuiteSourcesMutationResponse>
	toggleSource: (id: string, enabled: boolean) => Promise<TtsSuiteSourcesMutationResponse>
	removeSource: (id: string) => Promise<TtsSuiteSourcesMutationResponse>
	reloadSources: () => Promise<TtsSuiteSourcesMutationResponse>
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
			const res = await fetchTtsSuiteSources()
			setSources(res.suiteSources)
			return res
		} catch (err) {
			onErrorRef.current?.(err instanceof Error ? err : new Error(String(err)))
			return null
		} finally {
			setLoading(false)
		}
	}, [onErrorRef])

	const addSource = useCallback(
		async (path: string, label?: string) => {
			const res = await addTtsSuiteSource(path, label)
			setSources(res.suiteSources)
			onChangedRef.current?.()
			return res
		},
		[onChangedRef],
	)

	const toggleSource = useCallback(
		async (id: string, enabled: boolean) => {
			const res = await updateTtsSuiteSource(id, { enabled })
			setSources(res.suiteSources)
			onChangedRef.current?.()
			return res
		},
		[onChangedRef],
	)

	const removeSource = useCallback(
		async (id: string) => {
			const res = await deleteTtsSuiteSource(id)
			setSources(res.suiteSources)
			onChangedRef.current?.()
			return res
		},
		[onChangedRef],
	)

	const reloadSources = useCallback(async () => {
		const res = await reloadTtsSuiteSources()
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

export function useTtsWaveformPeaks(audioUrl: string | null | undefined, barCount = 96): number[] {
	const [peaks, setPeaks] = useState<number[]>(() => [])

	useEffect(() => {
		if (!audioUrl) {
			setPeaks([])
			return
		}
		let cancelled = false
		void decodeAudioWaveformPeaks(audioUrl, barCount).then((vals) => {
			if (!cancelled) setPeaks(vals)
		})
		return () => {
			cancelled = true
		}
	}, [audioUrl, barCount])

	return peaks
}
