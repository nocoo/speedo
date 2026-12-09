import type { ProviderDescriptor } from '@speedo/shared'
import { type ReactNode, createContext, useContext, useMemo } from 'react'
import type { ModelCatalogEntry } from '../viewmodels/models.state.ts'

interface ModelCatalogContextValue {
	entriesById: Map<string, ModelCatalogEntry>
	providers: readonly ProviderDescriptor[]
	onOpenModel: (providerId: string) => void
}

const ModelCatalogContext = createContext<ModelCatalogContextValue>({
	entriesById: new Map(),
	providers: [],
	onOpenModel: () => {},
})

export function ModelCatalogProvider({
	entries,
	providers,
	onOpenModel,
	children,
}: {
	entries: readonly ModelCatalogEntry[]
	providers: readonly ProviderDescriptor[]
	onOpenModel: (providerId: string) => void
	children: ReactNode
}) {
	const value = useMemo<ModelCatalogContextValue>(() => {
		const entriesById = new Map<string, ModelCatalogEntry>()
		for (const entry of entries) {
			entriesById.set(entry.provider.providerId, entry)
		}
		return { entriesById, providers, onOpenModel }
	}, [entries, providers, onOpenModel])

	return <ModelCatalogContext.Provider value={value}>{children}</ModelCatalogContext.Provider>
}

export function useModelCatalog(): ModelCatalogContextValue {
	return useContext(ModelCatalogContext)
}
