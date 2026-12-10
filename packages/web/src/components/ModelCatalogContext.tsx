import type { ProviderDescriptor, RunSummaryItem } from '@speedo/shared'
import { type ReactNode, createContext, useContext, useMemo } from 'react'
import type { ModelCatalogEntry } from '../viewmodels/models.state.ts'

interface ModelCatalogContextValue {
	entriesById: Map<string, ModelCatalogEntry>
	providers: readonly ProviderDescriptor[]
	runProviderById: Map<string, string>
	onOpenModel: (providerId: string) => void
}

const ModelCatalogContext = createContext<ModelCatalogContextValue>({
	entriesById: new Map(),
	providers: [],
	runProviderById: new Map(),
	onOpenModel: () => {},
})

export function ModelCatalogProvider({
	entries,
	providers,
	runs = [],
	onOpenModel,
	children,
}: {
	entries: readonly ModelCatalogEntry[]
	providers: readonly ProviderDescriptor[]
	runs?: readonly RunSummaryItem[]
	onOpenModel: (providerId: string) => void
	children: ReactNode
}) {
	const value = useMemo<ModelCatalogContextValue>(() => {
		const entriesById = new Map<string, ModelCatalogEntry>()
		const runProviderById = new Map<string, string>()
		for (const entry of entries) {
			entriesById.set(entry.provider.providerId, entry)
			for (const r of entry.allRuns) {
				runProviderById.set(r.run.runId, r.run.providerId)
			}
		}
		for (const r of runs) {
			runProviderById.set(r.run.runId, r.run.providerId)
		}
		return { entriesById, providers, runProviderById, onOpenModel }
	}, [entries, providers, runs, onOpenModel])

	return <ModelCatalogContext.Provider value={value}>{children}</ModelCatalogContext.Provider>
}

export function useModelCatalog(): ModelCatalogContextValue {
	return useContext(ModelCatalogContext)
}
