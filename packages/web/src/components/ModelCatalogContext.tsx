import type {
	AiEvaluationRecord,
	DatasetCatalogEntry,
	ProviderDescriptor,
	RunSummaryItem,
	TtsDatasetCatalogEntry,
	TtsProviderDescriptor,
	TtsRunSummaryItem,
} from '@speedo/shared'
import { createContext, type ReactNode, useContext, useMemo } from 'react'

import type { ModelCatalogEntry } from '../viewmodels/models.state.ts'
import type { SuiteRowSummary } from '../viewmodels/suites.state.ts'
import { computeTtsAutoScore } from '../viewmodels/tts-leaderboard.state.ts'

export interface TtsProviderCatalogStats {
	runCount: number
	includedRunCount: number
	bestAutoScore: number | null
	bestMerPct: number | null
	avgSnrDb: number | null
}

export interface TtsSuiteCatalogStats {
	runCount: number
	modelCount: number
	bestAutoScore: number | null
}

interface ModelCatalogContextValue {
	entriesById: Map<string, ModelCatalogEntry>
	providers: readonly ProviderDescriptor[]
	runsById: Map<string, RunSummaryItem>
	runProviderById: Map<string, string>
	datasetsById: Map<string, DatasetCatalogEntry>
	suiteRowsById: Map<string, SuiteRowSummary>
	excludedRunIds: ReadonlySet<string>
	aiEvaluations: readonly AiEvaluationRecord[]
	aiStreamDrafts: Record<string, string>
	ttsProvidersById: Map<string, TtsProviderDescriptor>
	ttsProviders: readonly TtsProviderDescriptor[]
	ttsRunsById: Map<string, TtsRunSummaryItem>
	ttsDatasetsById: Map<string, TtsDatasetCatalogEntry>
	ttsExcludedRunIds: ReadonlySet<string>
	ttsProviderStatsById: Map<string, TtsProviderCatalogStats>
	ttsSuiteStatsById: Map<string, TtsSuiteCatalogStats>
	onOpenModel: (providerId: string) => void
	onOpenRun: (runId: string) => void
	onOpenSuite: (datasetId: string) => void
	onBrowseSuiteCases: (datasetId: string) => void
	onOpenTtsModel: (providerId: string) => void
	onOpenTtsRun: (runId: string) => void
	onOpenTtsSuite: (datasetId: string) => void
	onAiEvaluationSaved: (ev: AiEvaluationRecord) => void
	onOpenAiReport: (evalId: string) => void
}

const ModelCatalogContext = createContext<ModelCatalogContextValue>({
	entriesById: new Map(),
	providers: [],
	runsById: new Map(),
	runProviderById: new Map(),
	datasetsById: new Map(),
	suiteRowsById: new Map(),
	excludedRunIds: new Set(),
	aiEvaluations: [],
	aiStreamDrafts: {},
	ttsProvidersById: new Map(),
	ttsProviders: [],
	ttsRunsById: new Map(),
	ttsDatasetsById: new Map(),
	ttsExcludedRunIds: new Set(),
	ttsProviderStatsById: new Map(),
	ttsSuiteStatsById: new Map(),
	onOpenModel: () => {},
	onOpenRun: () => {},
	onOpenSuite: () => {},
	onBrowseSuiteCases: () => {},
	onOpenTtsModel: () => {},
	onOpenTtsRun: () => {},
	onOpenTtsSuite: () => {},
	onAiEvaluationSaved: () => {},
	onOpenAiReport: () => {},
})

export function ModelCatalogProvider({
	entries,
	providers,
	runs = [],
	datasets = [],
	suiteRows = [],
	excludedRunIds = [],
	aiEvaluations = [],
	aiStreamDrafts = {},
	ttsProviders = [],
	ttsRuns = [],
	ttsDatasets = [],
	ttsExcludedRunIds = [],
	onOpenModel,
	onOpenRun = () => {},
	onOpenSuite = () => {},
	onBrowseSuiteCases = () => {},
	onOpenTtsModel = () => {},
	onOpenTtsRun = () => {},
	onOpenTtsSuite = () => {},
	onAiEvaluationSaved = () => {},
	onOpenAiReport = () => {},
	children,
}: {
	entries: readonly ModelCatalogEntry[]
	providers: readonly ProviderDescriptor[]
	runs?: readonly RunSummaryItem[]
	datasets?: readonly DatasetCatalogEntry[]
	suiteRows?: readonly SuiteRowSummary[]
	excludedRunIds?: readonly string[]
	aiEvaluations?: readonly AiEvaluationRecord[]
	aiStreamDrafts?: Record<string, string>
	ttsProviders?: readonly TtsProviderDescriptor[]
	ttsRuns?: readonly TtsRunSummaryItem[]
	ttsDatasets?: readonly TtsDatasetCatalogEntry[]
	ttsExcludedRunIds?: readonly string[]
	onOpenModel: (providerId: string) => void
	onOpenRun?: (runId: string) => void
	onOpenSuite?: (datasetId: string) => void
	onBrowseSuiteCases?: (datasetId: string) => void
	onOpenTtsModel?: (providerId: string) => void
	onOpenTtsRun?: (runId: string) => void
	onOpenTtsSuite?: (datasetId: string) => void
	onAiEvaluationSaved?: (ev: AiEvaluationRecord) => void
	onOpenAiReport?: (evalId: string) => void
	children: ReactNode
}) {
	const value = useMemo<ModelCatalogContextValue>(() => {
		const entriesById = new Map<string, ModelCatalogEntry>()
		const runsById = new Map<string, RunSummaryItem>()
		const runProviderById = new Map<string, string>()
		const datasetsById = new Map<string, DatasetCatalogEntry>()
		const suiteRowsById = new Map<string, SuiteRowSummary>()
		const excludedSet = new Set(excludedRunIds)

		for (const entry of entries) {
			entriesById.set(entry.provider.providerId, entry)
			for (const r of entry.allRuns) {
				runsById.set(r.run.runId, r)
				runProviderById.set(r.run.runId, r.run.providerId)
			}
		}
		for (const r of runs) {
			runsById.set(r.run.runId, r)
			runProviderById.set(r.run.runId, r.run.providerId)
		}
		for (const ds of datasets) {
			datasetsById.set(ds.datasetId, ds)
		}
		for (const row of suiteRows) {
			suiteRowsById.set(row.datasetId, row)
		}

		const ttsProvidersById = new Map<string, TtsProviderDescriptor>()
		for (const p of ttsProviders) {
			ttsProvidersById.set(p.providerId, p)
		}
		const ttsRunsById = new Map<string, TtsRunSummaryItem>()
		const ttsExcludedSet = new Set(ttsExcludedRunIds)
		const ttsDatasetsById = new Map<string, TtsDatasetCatalogEntry>()
		for (const ds of ttsDatasets) {
			ttsDatasetsById.set(ds.datasetId, ds)
		}

		const ttsProviderStatsById = new Map<string, TtsProviderCatalogStats>()
		const provBuckets = new Map<
			string,
			{ runCount: number; included: number; scores: number[]; mers: number[]; snrs: number[] }
		>()
		const suiteBuckets = new Map<string, { runs: number; models: Set<string>; scores: number[] }>()

		for (const item of ttsRuns) {
			ttsRunsById.set(item.run.runId, item)
			const pKey = item.run.providerId
			let pb = provBuckets.get(pKey)
			if (!pb) {
				pb = { runCount: 0, included: 0, scores: [], mers: [], snrs: [] }
				provBuckets.set(pKey, pb)
			}
			pb.runCount += 1

			const excluded = ttsExcludedSet.has(item.run.runId)
			if (item.run.status === 'completed' && !excluded) {
				pb.included += 1
				const score = computeTtsAutoScore(item.overall)
				if (score !== null) pb.scores.push(score)
				if (item.overall?.sttNormMer !== null && item.overall?.sttNormMer !== undefined) {
					pb.mers.push(item.overall.sttNormMer * 100)
				}
				if (item.overall?.snrP10Db !== null && item.overall?.snrP10Db !== undefined) {
					pb.snrs.push(item.overall.snrP10Db)
				}

				let sb = suiteBuckets.get(item.run.datasetId)
				if (!sb) {
					sb = { runs: 0, models: new Set(), scores: [] }
					suiteBuckets.set(item.run.datasetId, sb)
				}
				sb.runs += 1
				sb.models.add(item.run.providerId)
				if (score !== null) sb.scores.push(score)
			}
		}

		for (const [pId, pb] of provBuckets.entries()) {
			ttsProviderStatsById.set(pId, {
				runCount: pb.runCount,
				includedRunCount: pb.included,
				bestAutoScore: pb.scores.length > 0 ? Math.max(...pb.scores) : null,
				bestMerPct: pb.mers.length > 0 ? Math.min(...pb.mers) : null,
				avgSnrDb:
					pb.snrs.length > 0 ? pb.snrs.reduce((sum, v) => sum + v, 0) / pb.snrs.length : null,
			})
		}

		const ttsSuiteStatsById = new Map<string, TtsSuiteCatalogStats>()
		for (const [dId, sb] of suiteBuckets.entries()) {
			ttsSuiteStatsById.set(dId, {
				runCount: sb.runs,
				modelCount: sb.models.size,
				bestAutoScore: sb.scores.length > 0 ? Math.max(...sb.scores) : null,
			})
		}

		return {
			entriesById,
			providers,
			runsById,
			runProviderById,
			datasetsById,
			suiteRowsById,
			excludedRunIds: excludedSet,
			aiEvaluations,
			aiStreamDrafts,
			ttsProvidersById,
			ttsProviders,
			ttsRunsById,
			ttsDatasetsById,
			ttsExcludedRunIds: ttsExcludedSet,
			ttsProviderStatsById,
			ttsSuiteStatsById,
			onOpenModel,
			onOpenRun,
			onOpenSuite,
			onBrowseSuiteCases,
			onOpenTtsModel,
			onOpenTtsRun,
			onOpenTtsSuite,
			onAiEvaluationSaved,
			onOpenAiReport,
		}
	}, [
		entries,
		providers,
		runs,
		datasets,
		suiteRows,
		excludedRunIds,
		aiEvaluations,
		aiStreamDrafts,
		ttsProviders,
		ttsRuns,
		ttsDatasets,
		ttsExcludedRunIds,
		onOpenModel,
		onOpenRun,
		onOpenSuite,
		onBrowseSuiteCases,
		onOpenTtsModel,
		onOpenTtsRun,
		onOpenTtsSuite,
		onAiEvaluationSaved,
		onOpenAiReport,
	])

	return <ModelCatalogContext.Provider value={value}>{children}</ModelCatalogContext.Provider>
}

export function useModelCatalog(): ModelCatalogContextValue {
	return useContext(ModelCatalogContext)
}
