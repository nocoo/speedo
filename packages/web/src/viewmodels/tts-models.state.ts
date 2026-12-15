import type { TtsProviderDescriptor, TtsVoiceDescriptor } from '@speedo/shared'

export interface TtsVoiceFilterState {
	providerId: string | 'all'
	gender: 'all' | 'female' | 'male' | 'neutral' | 'unknown'
	trait: string | 'all'
	search: string
}

export interface TtsVoiceFacetCount {
	id: string
	count: number
}

export interface TtsVoiceFacets {
	providers: TtsVoiceFacetCount[]
	genders: TtsVoiceFacetCount[]
	traits: TtsVoiceFacetCount[]
}

export interface TtsProviderCatalogStats {
	totalProviders: number
	configuredProviders: number
	localProviders: number
	cloudProviders: number
	totalVoices: number
}

export function defaultTtsVoiceFilter(): TtsVoiceFilterState {
	return {
		providerId: 'all',
		gender: 'all',
		trait: 'all',
		search: '',
	}
}

export function mergeTtsVoiceCatalog(
	providers: readonly TtsProviderDescriptor[],
	liveVoicesByProvider?: Readonly<Record<string, readonly TtsVoiceDescriptor[]>>,
): TtsVoiceDescriptor[] {
	const seen = new Set<string>()
	const merged: TtsVoiceDescriptor[] = []

	for (const p of providers) {
		const live = liveVoicesByProvider?.[p.providerId]
		const sourceList = live && live.length > 0 ? [...live, ...p.voices] : p.voices
		for (const voice of sourceList) {
			const key = `${voice.providerId}::${voice.voiceId}`
			if (seen.has(key)) continue
			seen.add(key)
			merged.push(voice)
		}
	}

	return merged
}

export function computeTtsVoiceFacets(voices: readonly TtsVoiceDescriptor[]): TtsVoiceFacets {
	const providerMap = new Map<string, number>()
	const genderMap = new Map<string, number>()
	const traitMap = new Map<string, number>()

	for (const v of voices) {
		providerMap.set(v.providerId, (providerMap.get(v.providerId) ?? 0) + 1)
		const g = v.gender ?? 'unknown'
		genderMap.set(g, (genderMap.get(g) ?? 0) + 1)
		for (const t of v.traits) {
			traitMap.set(t, (traitMap.get(t) ?? 0) + 1)
		}
	}

	const toList = (m: Map<string, number>): TtsVoiceFacetCount[] =>
		[...m.entries()]
			.map(([id, count]) => ({ id, count }))
			.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))

	return {
		providers: toList(providerMap),
		genders: toList(genderMap),
		traits: toList(traitMap),
	}
}

export function filterTtsVoices(
	voices: readonly TtsVoiceDescriptor[],
	filter: TtsVoiceFilterState,
): TtsVoiceDescriptor[] {
	const q = filter.search.trim().toLowerCase()
	return voices.filter((v) => {
		if (filter.providerId !== 'all' && v.providerId !== filter.providerId) return false
		if (filter.gender !== 'all' && (v.gender ?? 'unknown') !== filter.gender) return false
		if (filter.trait !== 'all' && !v.traits.includes(filter.trait)) return false
		if (q) {
			const hay =
				`${v.displayName} ${v.voiceId} ${v.providerId} ${v.languages.join(' ')} ${v.traits.join(' ')}`.toLowerCase()
			if (!hay.includes(q)) return false
		}
		return true
	})
}

export function summarizeTtsProviders(
	providers: readonly TtsProviderDescriptor[],
	voices: readonly TtsVoiceDescriptor[],
): TtsProviderCatalogStats {
	let configuredProviders = 0
	let localProviders = 0
	let cloudProviders = 0
	for (const p of providers) {
		if (p.configured) configuredProviders += 1
		if (p.location === 'local') localProviders += 1
		else cloudProviders += 1
	}
	return {
		totalProviders: providers.length,
		configuredProviders,
		localProviders,
		cloudProviders,
		totalVoices: voices.length,
	}
}
