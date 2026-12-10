import type {
	AiEvaluationRecord,
	DatasetCatalogEntry,
	ProviderDescriptor,
	RunSummaryItem,
} from '@speedo/shared'
import { type ReactNode, createContext, useContext, useMemo } from 'react'
import type { ModelCatalogEntry } from '../viewmodels/models.state.ts'
import type { SuiteRowSummary } from '../viewmodels/suites.state.ts'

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
	onOpenModel: (providerId: string) => void
	onOpenRun: (runId: string) => void
	onOpenSuite: (datasetId: string) => void
	onBrowseSuiteCases: (datasetId: string) => void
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
	onOpenModel: () => {},
	onOpenRun: () => {},
	onOpenSuite: () => {},
	onBrowseSuiteCases: () => {},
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
	onOpenModel,
	onOpenRun = () => {},
	onOpenSuite = () => {},
	onBrowseSuiteCases = () => {},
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
	onOpenModel: (providerId: string) => void
	onOpenRun?: (runId: string) => void
	onOpenSuite?: (datasetId: string) => void
	onBrowseSuiteCases?: (datasetId: string) => void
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
			onOpenModel,
			onOpenRun,
			onOpenSuite,
			onBrowseSuiteCases,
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
		onOpenModel,
		onOpenRun,
		onOpenSuite,
		onBrowseSuiteCases,
		onAiEvaluationSaved,
		onOpenAiReport,
	])

	return <ModelCatalogContext.Provider value={value}>{children}</ModelCatalogContext.Provider>
}

export function useModelCatalog(): ModelCatalogContextValue {
	return useContext(ModelCatalogContext)
}
