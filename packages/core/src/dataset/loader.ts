import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type {
	DatasetCard,
	DatasetCatalog,
	DatasetRunSelector,
	ManifestSample,
} from '@speedo/shared'

export interface LoadedDatasetBundle {
	datasetDir: string
	card: DatasetCard
	manifestSha256: string
	samples: ManifestSample[]
}

export interface SelectedDatasetSlice {
	samples: ManifestSample[]
	selectedSamplesSha256: string
}

export function sha256Hex(input: string | Uint8Array): string {
	return createHash('sha256').update(input).digest('hex')
}

export function loadDatasetCatalog(datasetsRoot: string): DatasetCatalog {
	const root = resolve(datasetsRoot)
	const catalogPath = join(root, 'catalog.json')
	if (existsSync(catalogPath)) {
		return JSON.parse(readFileSync(catalogPath, 'utf8')) as DatasetCatalog
	}

	const entries: DatasetCatalog['datasets'] = []
	if (existsSync(root)) {
		for (const entry of readdirSync(root, { withFileTypes: true })) {
			if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('.')) {
				continue
			}
			const cardPath = join(root, entry.name, 'dataset.json')
			if (!existsSync(cardPath)) continue
			const card = JSON.parse(readFileSync(cardPath, 'utf8')) as DatasetCard
			entries.push({
				datasetId: card.datasetId,
				name: card.name,
				...(card.description ? { description: card.description } : {}),
				version: card.version,
				relativeDir: entry.name,
				manifestSha256: card.manifestSha256,
				sampleCount: card.sampleCount,
				speechSampleCount: card.speechSampleCount,
				nonSpeechCount: card.nonSpeechCount,
				mfaWordAlignedSamples: card.mfaWordAlignedSamples,
				totalDurationMs: card.totalDurationMs,
				tiers: card.tierBreakdown ?? {},
				slices: card.sliceBreakdown ?? {},
				languages: card.languageBreakdown ?? {},
				createdAt: card.createdAt,
			})
		}
	}
	entries.sort((a, b) => a.datasetId.localeCompare(b.datasetId))
	return {
		schemaVersion: '1.0.0',
		updatedAt: new Date().toISOString(),
		datasets: entries,
	}
}

export function loadDatasetBundle(datasetsRoot: string, datasetId: string): LoadedDatasetBundle {
	const root = resolve(datasetsRoot)
	const catalog = loadDatasetCatalog(root)
	const matched = catalog.datasets.find((d) => d.datasetId === datasetId)
	const datasetDir = join(root, matched ? matched.relativeDir : datasetId)
	const cardPath = join(datasetDir, 'dataset.json')
	if (!existsSync(cardPath)) {
		throw new Error(`Dataset '${datasetId}' not found at ${cardPath}`)
	}

	const card = JSON.parse(readFileSync(cardPath, 'utf8')) as DatasetCard
	const manifestPath = join(datasetDir, card.manifestFile || 'manifest.jsonl')
	if (!existsSync(manifestPath)) {
		throw new Error(`Manifest missing for dataset '${datasetId}': ${manifestPath}`)
	}

	const rawBytes = readFileSync(manifestPath)
	const actualSha = sha256Hex(rawBytes)
	if (actualSha !== card.manifestSha256) {
		throw new Error(
			`Dataset '${datasetId}' manifest SHA-256 mismatch: expected ${card.manifestSha256}, got ${actualSha}`,
		)
	}

	const samples: ManifestSample[] = rawBytes
		.toString('utf8')
		.split('\n')
		.map((ln) => ln.trim())
		.filter(Boolean)
		.map((ln) => JSON.parse(ln) as ManifestSample)

	if (samples.length !== card.sampleCount) {
		throw new Error(
			`Dataset '${datasetId}' sampleCount mismatch: card=${card.sampleCount}, lines=${samples.length}`,
		)
	}

	return {
		datasetDir,
		card,
		manifestSha256: actualSha,
		samples,
	}
}

export function selectDatasetSamples(
	bundle: LoadedDatasetBundle,
	selector: DatasetRunSelector,
): SelectedDatasetSlice {
	if (selector.datasetId !== bundle.card.datasetId) {
		throw new Error(
			`Selector datasetId '${selector.datasetId}' does not match loaded bundle '${bundle.card.datasetId}'`,
		)
	}

	const tierSet = toOptionalSet(selector.tiers)
	const sliceSet = toOptionalSet(selector.slices)
	const subsliceSet = toOptionalSet(selector.subslices)
	const langSet = toOptionalSet(selector.languages)
	const domainSet = toOptionalSet(selector.domains)
	const acousticSet = toOptionalSet(selector.acoustics)
	const idSet = toOptionalSet(selector.sampleIds)
	const requiredPhenomena = selector.phenomena?.filter(Boolean) ?? []
	const fixtureMode = selector.fixtureMode ?? 'include'

	const sliceCounters = new Map<string, number>()
	const filtered: ManifestSample[] = []

	for (const sample of bundle.samples) {
		if (idSet && !idSet.has(sample.sampleId)) continue
		if (tierSet && !tierSet.has(sample.tier)) continue
		if (sliceSet && !sliceSet.has(sample.tags.slice)) continue
		if (subsliceSet && !subsliceSet.has(sample.tags.subslice)) continue
		if (langSet && !langSet.has(sample.groundTruth.language)) continue
		if (domainSet && !domainSet.has(sample.tags.domain)) continue
		if (acousticSet && !acousticSet.has(sample.tags.acoustic)) continue

		if (fixtureMode === 'exclude' && sample.groundTruth.isNonSpeechFixture) continue
		if (fixtureMode === 'only' && !sample.groundTruth.isNonSpeechFixture) continue

		if (selector.requireWordAlignments && sample.wordAlignments.length === 0) continue

		if (requiredPhenomena.length > 0) {
			const samplePhenomena = new Set(sample.tags.phenomena)
			if (!requiredPhenomena.every((p) => samplePhenomena.has(p))) continue
		}

		if (selector.limitPerSlice !== undefined && selector.limitPerSlice > 0) {
			const used = sliceCounters.get(sample.tags.slice) ?? 0
			if (used >= selector.limitPerSlice) continue
			sliceCounters.set(sample.tags.slice, used + 1)
		}

		filtered.push(sample)
		if (selector.maxSamples !== undefined && selector.maxSamples > 0) {
			if (filtered.length >= selector.maxSamples) break
		}
	}

	const orderedIds = filtered.map((s) => s.sampleId).sort()
	const selectedSamplesSha256 = sha256Hex(
		`${bundle.card.datasetId}:${bundle.manifestSha256}:${orderedIds.join(',')}`,
	)

	return {
		samples: filtered,
		selectedSamplesSha256,
	}
}

function toOptionalSet<T extends string>(items?: readonly T[]): Set<T> | null {
	if (!items || items.length === 0) return null
	return new Set(items)
}
