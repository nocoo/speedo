import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

import type {
	SuiteSourceConfig,
	SuiteSourceStatus,
	TtsDatasetCard,
	TtsDatasetCatalog,
	TtsDatasetCatalogEntry,
	TtsManifestSample,
	TtsRunSelector,
} from '@speedo/shared'

import { expandHomePath } from '../../config/paths.ts'
import { type ResolvedSuiteRoot, sha256Hex, type SuiteSourceInput } from '../../dataset/loader.ts'

export interface LoadedTtsDatasetBundle {
	datasetDir: string
	card: TtsDatasetCard
	manifestSha256: string
	samples: TtsManifestSample[]
}

export interface SelectedTtsDatasetSlice {
	samples: TtsManifestSample[]
	selectedSamplesSha256: string
}

export interface MultiSourceTtsCatalogResult {
	catalog: TtsDatasetCatalog
	statuses: SuiteSourceStatus[]
	datasetDirs: Map<string, string>
	activeRoots: string[]
}

function listTtsSuiteSubdirs(dirPath: string): string[] {
	if (!existsSync(dirPath)) return []
	let entries: Dirent[]
	try {
		entries = readdirSync(dirPath, { withFileTypes: true })
	} catch {
		return []
	}
	const out: string[] = []
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('.')) continue
		const full = join(dirPath, entry.name)
		if (existsSync(join(full, 'dataset.json'))) {
			out.push(full)
		}
	}
	out.sort((a, b) => a.localeCompare(b))
	return out
}

export function resolveTtsSuiteSourceRoot(rawPath: string): ResolvedSuiteRoot {
	const root = resolve(expandHomePath(rawPath))
	if (!existsSync(root) || !statSync(root).isDirectory()) {
		return { exists: false, mode: 'empty', resolvedPath: null, datasetDirs: [] }
	}

	const nested = join(root, 'tts-suites')
	if (existsSync(nested) && statSync(nested).isDirectory()) {
		const nestedDirs = listTtsSuiteSubdirs(nested)
		if (nestedDirs.length > 0 || existsSync(join(nested, 'catalog.json'))) {
			return {
				exists: true,
				mode: 'collection',
				resolvedPath: nested,
				datasetDirs: nestedDirs,
			}
		}
	}

	const directDirs = listTtsSuiteSubdirs(root)
	if (directDirs.length > 0 || existsSync(join(root, 'catalog.json'))) {
		return {
			exists: true,
			mode: 'collection',
			resolvedPath: root,
			datasetDirs: directDirs,
		}
	}

	if (existsSync(join(root, 'dataset.json'))) {
		return {
			exists: true,
			mode: 'single',
			resolvedPath: root,
			datasetDirs: [root],
		}
	}

	return { exists: true, mode: 'empty', resolvedPath: root, datasetDirs: [] }
}

function buildEntryFromTtsCard(card: TtsDatasetCard, relativeDir: string): TtsDatasetCatalogEntry {
	return {
		datasetId: card.datasetId,
		name: card.name,
		...(card.description ? { description: card.description } : {}),
		version: card.version,
		relativeDir,
		manifestSha256: card.manifestSha256,
		sampleCount: card.sampleCount,
		slices: card.sliceBreakdown ?? {},
		languages: card.languageBreakdown ?? {},
		createdAt: card.createdAt,
	}
}

export function loadTtsDatasetCatalog(datasetsRoot: string): TtsDatasetCatalog {
	const inspected = resolveTtsSuiteSourceRoot(datasetsRoot)
	if (!inspected.exists || !inspected.resolvedPath) {
		return {
			schemaVersion: '1.0.0',
			updatedAt: new Date().toISOString(),
			datasets: [],
		}
	}

	if (inspected.mode === 'single') {
		const card = JSON.parse(
			readFileSync(join(inspected.resolvedPath, 'dataset.json'), 'utf8'),
		) as TtsDatasetCard
		return {
			schemaVersion: '1.0.0',
			updatedAt: new Date().toISOString(),
			datasets: [buildEntryFromTtsCard(card, '.')],
		}
	}

	const catalogPath = join(inspected.resolvedPath, 'catalog.json')
	if (existsSync(catalogPath)) {
		return JSON.parse(readFileSync(catalogPath, 'utf8')) as TtsDatasetCatalog
	}

	const entries: TtsDatasetCatalogEntry[] = []
	for (const dsDir of inspected.datasetDirs) {
		const card = JSON.parse(readFileSync(join(dsDir, 'dataset.json'), 'utf8')) as TtsDatasetCard
		entries.push(buildEntryFromTtsCard(card, basename(dsDir)))
	}
	entries.sort((a, b) => a.datasetId.localeCompare(b.datasetId))
	return {
		schemaVersion: '1.0.0',
		updatedAt: new Date().toISOString(),
		datasets: entries,
	}
}

export function buildActiveTtsSuiteSources(params: {
	builtinTtsSuitesDir?: string | null
	configuredSources?: readonly SuiteSourceConfig[]
	envTtsSuitePaths?: readonly string[]
}): SuiteSourceInput[] {
	const out: SuiteSourceInput[] = []
	const seenPaths = new Set<string>()

	if (params.builtinTtsSuitesDir?.trim()) {
		const builtinPath = resolve(expandHomePath(params.builtinTtsSuitesDir))
		seenPaths.add(builtinPath)
		out.push({
			id: 'builtin-tts',
			kind: 'builtin',
			path: builtinPath,
			label: 'Built-in TTS Suites',
			enabled: true,
		})
	}

	for (const src of params.configuredSources ?? []) {
		const resolved = resolve(expandHomePath(src.path))
		if (seenPaths.has(resolved)) continue
		seenPaths.add(resolved)
		out.push({
			id: src.id,
			kind: 'external',
			path: resolved,
			label: src.label?.trim() || basename(resolved) || resolved,
			enabled: src.enabled,
		})
	}

	for (const envPath of params.envTtsSuitePaths ?? []) {
		const resolved = resolve(expandHomePath(envPath))
		if (seenPaths.has(resolved)) continue
		seenPaths.add(resolved)
		out.push({
			id: `env_tts_${sha256Hex(resolved).slice(0, 8)}`,
			kind: 'external',
			path: resolved,
			label: basename(resolved) || resolved,
			enabled: true,
		})
	}

	return out
}

export function loadTtsDatasetCatalogFromSources(
	sources: readonly SuiteSourceInput[],
): MultiSourceTtsCatalogResult {
	const mergedById = new Map<string, TtsDatasetCatalogEntry>()
	const datasetDirs = new Map<string, string>()
	const statuses: SuiteSourceStatus[] = []
	const activeRoots: string[] = []

	for (const src of sources) {
		const inspected = resolveTtsSuiteSourceRoot(src.path)
		if (!src.enabled) {
			statuses.push({
				id: src.id,
				kind: src.kind,
				path: src.path,
				resolvedPath: inspected.resolvedPath,
				label: src.label,
				enabled: false,
				exists: inspected.exists,
				datasetIds: [],
				suiteCount: 0,
			})
			continue
		}

		if (!inspected.exists || !inspected.resolvedPath) {
			statuses.push({
				id: src.id,
				kind: src.kind,
				path: src.path,
				resolvedPath: null,
				label: src.label,
				enabled: true,
				exists: false,
				datasetIds: [],
				suiteCount: 0,
				error: `Directory not found: ${src.path}`,
			})
			continue
		}

		try {
			const catalog = loadTtsDatasetCatalog(inspected.resolvedPath)
			const loadedIds: string[] = []
			if (!activeRoots.includes(inspected.resolvedPath)) {
				activeRoots.push(inspected.resolvedPath)
			}
			for (const entry of catalog.datasets) {
				const dsDir =
					inspected.mode === 'single'
						? inspected.resolvedPath
						: join(inspected.resolvedPath, entry.relativeDir)
				if (!existsSync(join(dsDir, 'dataset.json'))) continue
				loadedIds.push(entry.datasetId)
				mergedById.set(entry.datasetId, {
					...entry,
					sourceKind: src.kind,
					sourceId: src.id,
					sourceLabel: src.label,
					sourcePath: inspected.resolvedPath,
				})
				datasetDirs.set(entry.datasetId, dsDir)
			}
			statuses.push({
				id: src.id,
				kind: src.kind,
				path: src.path,
				resolvedPath: inspected.resolvedPath,
				label: src.label,
				enabled: true,
				exists: true,
				datasetIds: loadedIds.sort(),
				suiteCount: loadedIds.length,
			})
		} catch (err) {
			statuses.push({
				id: src.id,
				kind: src.kind,
				path: src.path,
				resolvedPath: inspected.resolvedPath,
				label: src.label,
				enabled: true,
				exists: true,
				datasetIds: [],
				suiteCount: 0,
				error: err instanceof Error ? err.message : String(err),
			})
		}
	}

	return {
		catalog: {
			schemaVersion: '1.0.0',
			updatedAt: new Date().toISOString(),
			datasets: [...mergedById.values()],
		},
		statuses,
		datasetDirs,
		activeRoots,
	}
}

export function loadTtsDatasetBundleFromDir(
	datasetDir: string,
	expectedDatasetId?: string,
): LoadedTtsDatasetBundle {
	const resolvedDir = resolve(datasetDir)
	const cardPath = join(resolvedDir, 'dataset.json')
	if (!existsSync(cardPath)) {
		throw new Error(
			`TTS Dataset '${expectedDatasetId ?? basename(resolvedDir)}' not found at ${cardPath}`,
		)
	}

	const card = JSON.parse(readFileSync(cardPath, 'utf8')) as TtsDatasetCard
	const manifestPath = join(resolvedDir, card.manifestFile || 'manifest.jsonl')
	if (!existsSync(manifestPath)) {
		throw new Error(`Manifest missing for TTS dataset '${card.datasetId}': ${manifestPath}`)
	}

	const rawBytes = readFileSync(manifestPath)
	const actualSha = sha256Hex(rawBytes)
	if (actualSha !== card.manifestSha256) {
		throw new Error(
			`TTS Dataset '${card.datasetId}' manifest SHA-256 mismatch: expected ${card.manifestSha256}, got ${actualSha}`,
		)
	}

	const samples: TtsManifestSample[] = rawBytes
		.toString('utf8')
		.split('\n')
		.map((ln) => ln.trim())
		.filter(Boolean)
		.map((ln) => JSON.parse(ln) as TtsManifestSample)

	if (samples.length !== card.sampleCount) {
		throw new Error(
			`TTS Dataset '${card.datasetId}' sampleCount mismatch: card=${card.sampleCount}, lines=${samples.length}`,
		)
	}

	return {
		datasetDir: resolvedDir,
		card,
		manifestSha256: actualSha,
		samples,
	}
}

export function loadTtsDatasetBundle(
	datasetsRootOrSources: string | readonly string[] | readonly SuiteSourceInput[],
	datasetId: string,
): LoadedTtsDatasetBundle {
	if (typeof datasetsRootOrSources === 'string') {
		const inspected = resolveTtsSuiteSourceRoot(datasetsRootOrSources)
		if (inspected.mode === 'single' && inspected.resolvedPath) {
			const bundle = loadTtsDatasetBundleFromDir(inspected.resolvedPath, datasetId)
			if (bundle.card.datasetId === datasetId) return bundle
		}
		const baseRoot = inspected.resolvedPath ?? resolve(expandHomePath(datasetsRootOrSources))
		const catalog = loadTtsDatasetCatalog(baseRoot)
		const matched = catalog.datasets.find((d) => d.datasetId === datasetId)
		const datasetDir = join(baseRoot, matched ? matched.relativeDir : datasetId)
		return loadTtsDatasetBundleFromDir(datasetDir, datasetId)
	}

	const sources: readonly SuiteSourceInput[] =
		datasetsRootOrSources.length > 0 && typeof datasetsRootOrSources[0] === 'string'
			? (datasetsRootOrSources as readonly string[]).map((p, idx) => ({
					id: `root_${idx}`,
					kind: idx === 0 ? 'builtin' : 'external',
					path: p,
					label: basename(p) || p,
					enabled: true,
				}))
			: (datasetsRootOrSources as readonly SuiteSourceInput[])

	const { datasetDirs } = loadTtsDatasetCatalogFromSources(sources)
	const matchedDir = datasetDirs.get(datasetId)
	if (!matchedDir) {
		const searched = sources
			.filter((s) => s.enabled)
			.map((s) => s.path)
			.join(', ')
		throw new Error(
			`TTS Dataset '${datasetId}' not found across configured suite sources (${searched})`,
		)
	}
	return loadTtsDatasetBundleFromDir(matchedDir, datasetId)
}

export function selectTtsDatasetSamples(
	bundle: LoadedTtsDatasetBundle,
	selector: TtsRunSelector,
): SelectedTtsDatasetSlice {
	if (selector.datasetId !== bundle.card.datasetId) {
		throw new Error(
			`Selector datasetId '${selector.datasetId}' does not match loaded bundle '${bundle.card.datasetId}'`,
		)
	}

	const idSet = toOptionalSet(selector.sampleIds)
	const sliceSet = toOptionalSet(selector.slices)
	const langSet = toOptionalSet(selector.languages)
	const speakersSet =
		selector.expectedSpeakers && selector.expectedSpeakers.length > 0
			? new Set(selector.expectedSpeakers)
			: null

	const filtered: TtsManifestSample[] = []
	for (const sample of bundle.samples) {
		if (idSet && !idSet.has(sample.sampleId)) continue
		if (sliceSet && !sliceSet.has(sample.slice)) continue
		if (langSet && !langSet.has(sample.language)) continue
		if (speakersSet && !speakersSet.has(sample.expectedSpeakers)) continue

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
