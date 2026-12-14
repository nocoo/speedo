import type { DatasetRunSelector, DatasetTier, ManifestSample } from '@speedo/shared'

export const CASES_DEFAULT_PAGE_SIZE = 30
export const LOW_ALIGNMENT_HEALTH_THRESHOLD = 0.75

export type CaseAlignmentFilter =
	| 'all'
	| 'aligned'
	| 'mfa_gold'
	| 'qwen3_fa'
	| 'low_health'
	| 'unaligned'

export interface CaseAlignmentSummary {
	alignedCount: number
	mfaGoldCount: number
	qwen3FaCount: number
	unalignedCount: number
	lowHealthCount: number
}

export interface CasesFilterState {
	datasetId: string
	tier: DatasetTier | 'all'
	slice: string
	subslice: string
	language: string
	fixtureMode: 'include' | 'exclude' | 'only'
	alignment: CaseAlignmentFilter
	search: string
}

export interface HierarchyTierNode {
	tier: DatasetTier
	count: number
	slices: Array<{
		slice: string
		count: number
		subslices: Array<{ subslice: string; count: number }>
	}>
}

export function classifySampleAlignment(
	sample: ManifestSample,
): 'mfa_gold' | 'qwen3_fa' | 'unaligned' {
	if (!sample.tags.hasWordAlignments && sample.wordAlignments.length === 0) {
		return 'unaligned'
	}
	if (sample.alignmentMeta?.source === 'qwen3_fa_80ms') {
		return 'qwen3_fa'
	}
	return 'mfa_gold'
}

export function isLowAlignmentHealth(sample: ManifestSample): boolean {
	return (
		sample.alignmentMeta !== undefined &&
		sample.alignmentMeta.healthScore < LOW_ALIGNMENT_HEALTH_THRESHOLD
	)
}

export function summarizeCasesAlignment(samples: readonly ManifestSample[]): CaseAlignmentSummary {
	let alignedCount = 0
	let mfaGoldCount = 0
	let qwen3FaCount = 0
	let unalignedCount = 0
	let lowHealthCount = 0
	for (const s of samples) {
		const kind = classifySampleAlignment(s)
		if (kind === 'unaligned') {
			unalignedCount++
		} else {
			alignedCount++
			if (kind === 'mfa_gold') mfaGoldCount++
			else qwen3FaCount++
		}
		if (isLowAlignmentHealth(s)) {
			lowHealthCount++
		}
	}
	return { alignedCount, mfaGoldCount, qwen3FaCount, unalignedCount, lowHealthCount }
}

export function defaultCasesFilter(datasetId = 'smoke-v1.0'): CasesFilterState {
	return {
		datasetId,
		tier: 'all',
		slice: 'all',
		subslice: 'all',
		language: 'all',
		fixtureMode: 'include',
		alignment: 'all',
		search: '',
	}
}

export function buildDatasetHierarchy(samples: readonly ManifestSample[]): HierarchyTierNode[] {
	const tierMap = new Map<DatasetTier, Map<string, Map<string, number>>>()
	for (const s of samples) {
		let sliceMap = tierMap.get(s.tier)
		if (!sliceMap) {
			sliceMap = new Map()
			tierMap.set(s.tier, sliceMap)
		}
		let subMap = sliceMap.get(s.tags.slice)
		if (!subMap) {
			subMap = new Map()
			sliceMap.set(s.tags.slice, subMap)
		}
		subMap.set(s.tags.subslice, (subMap.get(s.tags.subslice) ?? 0) + 1)
	}

	const tiers: HierarchyTierNode[] = []
	for (const [tier, sliceMap] of [...tierMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
		const slices: HierarchyTierNode['slices'] = []
		let tierCount = 0
		for (const [slice, subMap] of [...sliceMap.entries()].sort((a, b) =>
			a[0].localeCompare(b[0]),
		)) {
			const subslices = [...subMap.entries()]
				.sort((a, b) => a[0].localeCompare(b[0]))
				.map(([subslice, count]) => ({ subslice, count }))
			const count = subslices.reduce((acc, item) => acc + item.count, 0)
			tierCount += count
			slices.push({ slice, count, subslices })
		}
		tiers.push({ tier, count: tierCount, slices })
	}
	return tiers
}

export function filterDatasetCases(
	samples: readonly ManifestSample[],
	filter: CasesFilterState,
): ManifestSample[] {
	const q = filter.search.trim().toLowerCase()
	return samples.filter((s) => {
		if (filter.tier !== 'all' && s.tier !== filter.tier) return false
		if (filter.slice !== 'all' && s.tags.slice !== filter.slice) return false
		if (filter.subslice !== 'all' && s.tags.subslice !== filter.subslice) return false
		if (filter.language !== 'all' && s.groundTruth.language !== filter.language) return false
		if (filter.fixtureMode === 'exclude' && s.groundTruth.isNonSpeechFixture) return false
		if (filter.fixtureMode === 'only' && !s.groundTruth.isNonSpeechFixture) return false
		if (filter.alignment !== 'all') {
			const kind = classifySampleAlignment(s)
			if (filter.alignment === 'aligned' && kind === 'unaligned') return false
			if (filter.alignment === 'mfa_gold' && kind !== 'mfa_gold') return false
			if (filter.alignment === 'qwen3_fa' && kind !== 'qwen3_fa') return false
			if (filter.alignment === 'low_health' && !isLowAlignmentHealth(s)) return false
			if (filter.alignment === 'unaligned' && kind !== 'unaligned') return false
		}
		if (q) {
			const hay = [
				s.sampleId,
				s.groundTruth.refFormatted,
				s.groundTruth.refSpoken,
				s.tags.slice,
				s.tags.subslice,
				...s.groundTruth.entities,
				...s.tags.phenomena,
			]
				.join(' ')
				.toLowerCase()
			if (!hay.includes(q)) return false
		}
		return true
	})
}

export function casesFilterToRunSelector(filter: CasesFilterState): DatasetRunSelector {
	return {
		datasetId: filter.datasetId,
		...(filter.tier !== 'all' ? { tiers: [filter.tier] } : {}),
		...(filter.slice !== 'all' ? { slices: [filter.slice] } : {}),
		...(filter.subslice !== 'all' ? { subslices: [filter.subslice] } : {}),
		...(filter.language !== 'all' ? { languages: [filter.language] } : {}),
		fixtureMode: filter.fixtureMode,
		requireWordAlignments:
			filter.alignment === 'aligned' ||
			filter.alignment === 'mfa_gold' ||
			filter.alignment === 'qwen3_fa' ||
			filter.alignment === 'low_health',
	}
}

export function formatDurationCompact(ms: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return '0.0s'
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
	const mins = Math.floor(ms / 60_000)
	const secs = Math.round((ms % 60_000) / 1000)
	return `${mins}m ${String(secs).padStart(2, '0')}s`
}
