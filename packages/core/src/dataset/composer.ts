import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import type {
	DatasetCard,
	DatasetCatalog,
	DatasetCatalogEntry,
	ManifestSample,
} from '@speedo/shared'

import {
	loadDatasetBundleFromDir,
	loadDatasetCatalogFromSources,
	sha256Hex,
	type SuiteSourceInput,
} from './loader.ts'

export interface ComposeReferenceItem {
	sourceDatasetId: string
	sourceSampleId: string
	sampleId?: string
	tier?: ManifestSample['tier']
	sliceOverride?: string
	subsliceOverride?: string
}

export interface ComposeReferenceSuiteOptions {
	targetRootDir: string
	datasetId: string
	name: string
	description: string
	version?: string
	sources: readonly SuiteSourceInput[]
	items: readonly ComposeReferenceItem[]
	updateCatalog?: boolean
}

export interface ComposedReferenceSuiteResult {
	datasetDir: string
	card: DatasetCard
	includedCount: number
	skippedDuplicates: number
}

export function composeReferenceSuite(
	options: ComposeReferenceSuiteOptions,
): ComposedReferenceSuiteResult {
	const { datasetDirs } = loadDatasetCatalogFromSources(options.sources)
	const bundleCache = new Map<string, Map<string, ManifestSample>>()

	const getSourceSample = (datasetId: string, sampleId: string): ManifestSample => {
		let map = bundleCache.get(datasetId)
		if (!map) {
			const dir = datasetDirs.get(datasetId)
			if (!dir) {
				throw new Error(`Source dataset '${datasetId}' not found in configured suite sources`)
			}
			const bundle = loadDatasetBundleFromDir(dir, datasetId, datasetDirs)
			map = new Map(bundle.samples.map((s) => [s.sampleId, s]))
			bundleCache.set(datasetId, map)
		}
		const found = map.get(sampleId)
		if (!found) {
			throw new Error(`Source sample '${datasetId}/${sampleId}' not found`)
		}
		return found
	}

	const seenAudioSha = new Set<string>()
	const seenSampleIds = new Set<string>()
	const refLines: string[] = []
	const resolvedSamples: ManifestSample[] = []
	const composedFrom = new Set<string>()
	let skippedDuplicates = 0

	for (const item of options.items) {
		const src = getSourceSample(item.sourceDatasetId, item.sourceSampleId)
		if (seenAudioSha.has(src.audio.sha256)) {
			skippedDuplicates++
			continue
		}
		seenAudioSha.add(src.audio.sha256)
		composedFrom.add(item.sourceDatasetId)

		let sampleId = item.sampleId?.trim() || src.sampleId
		if (seenSampleIds.has(sampleId)) {
			sampleId = `${item.sourceDatasetId.replace(/-v\d+(?:\.\d+)*$/, '')}__${sampleId}`
		}
		seenSampleIds.add(sampleId)

		const tagOverrides: Partial<ManifestSample['tags']> = {
			...(item.sliceOverride ? { slice: item.sliceOverride } : {}),
			...(item.subsliceOverride ? { subslice: item.subsliceOverride } : {}),
		}
		const refLine: Record<string, unknown> = {
			sampleId,
			sourceRef: {
				datasetId: item.sourceDatasetId,
				sampleId: item.sourceSampleId,
			},
			...(item.tier ? { tier: item.tier } : {}),
			...(Object.keys(tagOverrides).length > 0 ? { tags: tagOverrides } : {}),
		}
		refLines.push(JSON.stringify(refLine))
		resolvedSamples.push({
			...src,
			sampleId,
			tier: item.tier ?? src.tier,
			tags: {
				...src.tags,
				...tagOverrides,
			},
		})
	}

	if (resolvedSamples.length === 0) {
		throw new Error(`Composed suite '${options.datasetId}' matched 0 unique samples`)
	}

	const targetRoot = resolve(options.targetRootDir)
	const datasetDir = join(targetRoot, options.datasetId)
	mkdirSync(datasetDir, { recursive: true })

	const manifestText = `${refLines.join('\n')}\n`
	const manifestSha256 = sha256Hex(Buffer.from(manifestText, 'utf8'))

	const tierBreakdown: Record<string, number> = {}
	const sliceBreakdown: Record<string, number> = {}
	const subsliceBreakdown: Record<string, number> = {}
	const languageBreakdown: Record<string, number> = {}
	let speechSampleCount = 0
	let nonSpeechCount = 0
	let mfaWordAlignedSamples = 0
	let totalDurationMs = 0

	for (const s of resolvedSamples) {
		tierBreakdown[s.tier] = (tierBreakdown[s.tier] ?? 0) + 1
		sliceBreakdown[s.tags.slice] = (sliceBreakdown[s.tags.slice] ?? 0) + 1
		subsliceBreakdown[s.tags.subslice] = (subsliceBreakdown[s.tags.subslice] ?? 0) + 1
		languageBreakdown[s.groundTruth.language] = (languageBreakdown[s.groundTruth.language] ?? 0) + 1
		if (s.groundTruth.isNonSpeechFixture) nonSpeechCount++
		else speechSampleCount++
		if (s.wordAlignments.length > 0) mfaWordAlignedSamples++
		totalDurationMs += s.audio.durationMs
	}

	const nowIso = new Date().toISOString()
	const card: DatasetCard = {
		datasetId: options.datasetId,
		name: options.name,
		version: options.version ?? '1.0.0',
		description: options.description,
		manifestFile: 'manifest.jsonl',
		manifestSha256,
		sampleCount: resolvedSamples.length,
		speechSampleCount,
		nonSpeechCount,
		mfaWordAlignedSamples,
		totalDurationMs,
		audioFormat: 'PCM16 mono WAV (zero-copy sourceRef)',
		alignerInfo: 'Inherited from canonical source suites',
		tierBreakdown,
		sliceBreakdown,
		subsliceBreakdown,
		languageBreakdown,
		composedFrom: [...composedFrom].sort(),
		createdAt: nowIso,
	}

	writeFileSync(join(datasetDir, 'manifest.jsonl'), manifestText, 'utf8')
	writeFileSync(join(datasetDir, 'dataset.json'), `${JSON.stringify(card, null, 2)}\n`, 'utf8')

	if (options.updateCatalog !== false) {
		const catalogPath = join(targetRoot, 'catalog.json')
		if (existsSync(catalogPath)) {
			const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as DatasetCatalog
			const entry: DatasetCatalogEntry = {
				datasetId: card.datasetId,
				name: card.name,
				description: card.description,
				version: card.version,
				relativeDir: card.datasetId,
				manifestSha256: card.manifestSha256,
				sampleCount: card.sampleCount,
				speechSampleCount: card.speechSampleCount,
				nonSpeechCount: card.nonSpeechCount,
				mfaWordAlignedSamples: card.mfaWordAlignedSamples,
				totalDurationMs: card.totalDurationMs,
				tiers: card.tierBreakdown,
				slices: card.sliceBreakdown,
				languages: card.languageBreakdown,
				composedFrom: card.composedFrom,
				createdAt: card.createdAt,
			}
			const nextDatasets = catalog.datasets.filter((d) => d.datasetId !== card.datasetId)
			nextDatasets.push(entry)
			nextDatasets.sort((a, b) => a.datasetId.localeCompare(b.datasetId))
			writeFileSync(
				catalogPath,
				`${JSON.stringify({ ...catalog, updatedAt: nowIso, datasets: nextDatasets }, null, 2)}\n`,
				'utf8',
			)
		}
	}

	return {
		datasetDir,
		card,
		includedCount: resolvedSamples.length,
		skippedDuplicates,
	}
}
