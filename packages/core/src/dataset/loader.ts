import { createHash } from 'node:crypto'
import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'

import type {
	DatasetCard,
	DatasetCatalog,
	DatasetCatalogEntry,
	DatasetRunSelector,
	FolderBrowseEntry,
	FolderBrowseResponse,
	ManifestSample,
	SampleSourceRef,
	SuiteSourceConfig,
	SuiteSourceKind,
	SuiteSourceStatus,
} from '@speedo/shared'

import { expandHomePath } from '../config/paths.ts'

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

export interface SuiteSourceInput {
	id: string
	kind: SuiteSourceKind
	path: string
	label: string
	enabled: boolean
}

export interface ResolvedSuiteRoot {
	exists: boolean
	mode: 'collection' | 'single' | 'empty'
	resolvedPath: string | null
	datasetDirs: string[]
}

export interface MultiSourceCatalogResult {
	catalog: DatasetCatalog
	statuses: SuiteSourceStatus[]
	datasetDirs: Map<string, string>
	activeRoots: string[]
}

export function sha256Hex(input: string | Uint8Array): string {
	return createHash('sha256').update(input).digest('hex')
}

function listSuiteSubdirs(dirPath: string): string[] {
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

export function resolveSuiteSourceRoot(rawPath: string): ResolvedSuiteRoot {
	const root = resolve(expandHomePath(rawPath))
	if (!existsSync(root)) {
		return { exists: false, mode: 'empty', resolvedPath: null, datasetDirs: [] }
	}
	try {
		if (!statSync(root).isDirectory()) {
			return { exists: false, mode: 'empty', resolvedPath: null, datasetDirs: [] }
		}
	} catch {
		return { exists: false, mode: 'empty', resolvedPath: null, datasetDirs: [] }
	}

	const nestedSuites = join(root, 'suites')
	if (existsSync(nestedSuites)) {
		try {
			if (statSync(nestedSuites).isDirectory()) {
				const nestedDirs = listSuiteSubdirs(nestedSuites)
				if (nestedDirs.length > 0 || existsSync(join(nestedSuites, 'catalog.json'))) {
					return {
						exists: true,
						mode: 'collection',
						resolvedPath: nestedSuites,
						datasetDirs: nestedDirs,
					}
				}
			}
		} catch {
			// Fall through to root inspection
		}
	}

	const directDirs = listSuiteSubdirs(root)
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

function buildEntryFromCard(card: DatasetCard, relativeDir: string): DatasetCatalogEntry {
	return {
		datasetId: card.datasetId,
		name: card.name,
		...(card.description ? { description: card.description } : {}),
		version: card.version,
		relativeDir,
		manifestSha256: card.manifestSha256,
		sampleCount: card.sampleCount,
		speechSampleCount: card.speechSampleCount,
		nonSpeechCount: card.nonSpeechCount,
		mfaWordAlignedSamples: card.mfaWordAlignedSamples,
		totalDurationMs: card.totalDurationMs,
		tiers: card.tierBreakdown ?? {},
		slices: card.sliceBreakdown ?? {},
		languages: card.languageBreakdown ?? {},
		...(card.composedFrom && card.composedFrom.length > 0
			? { composedFrom: card.composedFrom }
			: {}),
		createdAt: card.createdAt,
	}
}

export function loadDatasetCatalog(datasetsRoot: string): DatasetCatalog {
	const inspected = resolveSuiteSourceRoot(datasetsRoot)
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
		) as DatasetCard
		return {
			schemaVersion: '1.0.0',
			updatedAt: new Date().toISOString(),
			datasets: [buildEntryFromCard(card, '.')],
		}
	}

	const catalogPath = join(inspected.resolvedPath, 'catalog.json')
	if (existsSync(catalogPath)) {
		const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as DatasetCatalog
		const hydrated: DatasetCatalogEntry[] = catalog.datasets.map((entry) => {
			if (entry.description && entry.composedFrom) return entry
			const cardPath = join(inspected.resolvedPath as string, entry.relativeDir, 'dataset.json')
			if (!existsSync(cardPath)) return entry
			try {
				const card = JSON.parse(readFileSync(cardPath, 'utf8')) as DatasetCard
				return {
					...entry,
					...(!entry.description && card.description ? { description: card.description } : {}),
					...(!entry.composedFrom && card.composedFrom?.length
						? { composedFrom: card.composedFrom }
						: {}),
				}
			} catch {
				return entry
			}
		})
		return { ...catalog, datasets: hydrated }
	}

	const entries: DatasetCatalogEntry[] = []
	for (const dsDir of inspected.datasetDirs) {
		const card = JSON.parse(readFileSync(join(dsDir, 'dataset.json'), 'utf8')) as DatasetCard
		entries.push(buildEntryFromCard(card, basename(dsDir)))
	}
	entries.sort((a, b) => a.datasetId.localeCompare(b.datasetId))
	return {
		schemaVersion: '1.0.0',
		updatedAt: new Date().toISOString(),
		datasets: entries,
	}
}

export function buildActiveSuiteSources(params: {
	builtinSuitesDir?: string | null
	configuredSources?: readonly SuiteSourceConfig[]
	envSuitePaths?: readonly string[]
}): SuiteSourceInput[] {
	const out: SuiteSourceInput[] = []
	const seenPaths = new Set<string>()

	if (params.builtinSuitesDir?.trim()) {
		const builtinPath = resolve(expandHomePath(params.builtinSuitesDir))
		seenPaths.add(builtinPath)
		out.push({
			id: 'builtin',
			kind: 'builtin',
			path: builtinPath,
			label: 'Built-in Suites',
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

	for (const envPath of params.envSuitePaths ?? []) {
		const resolved = resolve(expandHomePath(envPath))
		if (seenPaths.has(resolved)) continue
		seenPaths.add(resolved)
		out.push({
			id: `env_${sha256Hex(resolved).slice(0, 8)}`,
			kind: 'external',
			path: resolved,
			label: basename(resolved) || resolved,
			enabled: true,
		})
	}

	return out
}

export function loadDatasetCatalogFromSources(
	sources: readonly SuiteSourceInput[],
): MultiSourceCatalogResult {
	const mergedById = new Map<string, DatasetCatalogEntry>()
	const datasetDirs = new Map<string, string>()
	const statuses: SuiteSourceStatus[] = []
	const activeRoots: string[] = []

	for (const src of sources) {
		const inspected = resolveSuiteSourceRoot(src.path)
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
			const catalog = loadDatasetCatalog(inspected.resolvedPath)
			const loadedIds: string[] = []
			if (inspected.resolvedPath && !activeRoots.includes(inspected.resolvedPath)) {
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

	const datasets = [...mergedById.values()]
	return {
		catalog: {
			schemaVersion: '1.0.0',
			updatedAt: new Date().toISOString(),
			datasets,
		},
		statuses,
		datasetDirs,
		activeRoots,
	}
}

interface RawReferenceManifestLine {
	sampleId?: string
	sourceRef: SampleSourceRef
	tier?: ManifestSample['tier']
	tags?: Partial<ManifestSample['tags']>
}

function isReferenceManifestLine(raw: unknown): raw is RawReferenceManifestLine {
	if (!raw || typeof raw !== 'object') return false
	const ref = (raw as { sourceRef?: unknown }).sourceRef
	return (
		Boolean(ref) &&
		typeof ref === 'object' &&
		typeof (ref as SampleSourceRef).datasetId === 'string' &&
		typeof (ref as SampleSourceRef).sampleId === 'string'
	)
}

export function loadDatasetBundleFromDir(
	datasetDir: string,
	expectedDatasetId?: string,
	datasetDirs?: ReadonlyMap<string, string>,
	visited: ReadonlySet<string> = new Set(),
): LoadedDatasetBundle {
	const resolvedDir = resolve(datasetDir)
	if (visited.has(resolvedDir)) {
		throw new Error(`Circular sourceRef detected involving '${resolvedDir}'`)
	}
	const cardPath = join(resolvedDir, 'dataset.json')
	if (!existsSync(cardPath)) {
		throw new Error(
			`Dataset '${expectedDatasetId ?? basename(resolvedDir)}' not found at ${cardPath}`,
		)
	}

	const card = JSON.parse(readFileSync(cardPath, 'utf8')) as DatasetCard
	const manifestPath = join(resolvedDir, card.manifestFile || 'manifest.jsonl')
	if (!existsSync(manifestPath)) {
		throw new Error(`Manifest missing for dataset '${card.datasetId}': ${manifestPath}`)
	}

	const rawBytes = readFileSync(manifestPath)
	const actualSha = sha256Hex(rawBytes)
	if (actualSha !== card.manifestSha256) {
		throw new Error(
			`Dataset '${card.datasetId}' manifest SHA-256 mismatch: expected ${card.manifestSha256}, got ${actualSha}`,
		)
	}

	const parsedLines = rawBytes
		.toString('utf8')
		.split('\n')
		.map((ln) => ln.trim())
		.filter(Boolean)
		.map((ln) => JSON.parse(ln) as unknown)

	const nextVisited = new Set(visited)
	nextVisited.add(resolvedDir)
	const sourceCache = new Map<string, { dir: string; samplesById: Map<string, ManifestSample> }>()

	const loadSource = (sourceDatasetId: string) => {
		const cached = sourceCache.get(sourceDatasetId)
		if (cached) return cached
		const candidateDir =
			datasetDirs?.get(sourceDatasetId) ?? join(dirname(resolvedDir), sourceDatasetId)
		const srcBundle = loadDatasetBundleFromDir(
			candidateDir,
			sourceDatasetId,
			datasetDirs,
			nextVisited,
		)
		const samplesById = new Map(srcBundle.samples.map((s) => [s.sampleId, s]))
		const entry = { dir: srcBundle.datasetDir, samplesById }
		sourceCache.set(sourceDatasetId, entry)
		return entry
	}

	const samples: ManifestSample[] = parsedLines.map((raw) => {
		if (!isReferenceManifestLine(raw)) {
			return raw as ManifestSample
		}
		const src = loadSource(raw.sourceRef.datasetId)
		const target = src.samplesById.get(raw.sourceRef.sampleId)
		if (!target) {
			throw new Error(
				`Dataset '${card.datasetId}' references missing sample '${raw.sourceRef.datasetId}/${raw.sourceRef.sampleId}'`,
			)
		}
		const absAudioPath = resolve(src.dir, target.audio.relativePath)
		return {
			...target,
			sampleId: raw.sampleId?.trim() || target.sampleId,
			sourceRef: raw.sourceRef,
			tier: raw.tier ?? target.tier,
			audio: {
				...target.audio,
				relativePath: relative(resolvedDir, absAudioPath),
			},
			tags: {
				...target.tags,
				...(raw.tags ?? {}),
				phenomena: raw.tags?.phenomena ? [...raw.tags.phenomena] : [...target.tags.phenomena],
			},
		}
	})

	if (samples.length !== card.sampleCount) {
		throw new Error(
			`Dataset '${card.datasetId}' sampleCount mismatch: card=${card.sampleCount}, lines=${samples.length}`,
		)
	}

	return {
		datasetDir: resolvedDir,
		card,
		manifestSha256: actualSha,
		samples,
	}
}

export function loadDatasetBundle(
	datasetsRootOrSources: string | readonly string[] | readonly SuiteSourceInput[],
	datasetId: string,
): LoadedDatasetBundle {
	if (typeof datasetsRootOrSources === 'string') {
		const inspected = resolveSuiteSourceRoot(datasetsRootOrSources)
		if (inspected.mode === 'single' && inspected.resolvedPath) {
			const bundle = loadDatasetBundleFromDir(inspected.resolvedPath, datasetId)
			if (bundle.card.datasetId === datasetId) return bundle
		}
		const baseRoot = inspected.resolvedPath ?? resolve(expandHomePath(datasetsRootOrSources))
		const catalog = loadDatasetCatalog(baseRoot)
		const siblingDirs = new Map<string, string>()
		for (const d of catalog.datasets) {
			siblingDirs.set(d.datasetId, join(baseRoot, d.relativeDir))
		}
		const matched = catalog.datasets.find((d) => d.datasetId === datasetId)
		const datasetDir = join(baseRoot, matched ? matched.relativeDir : datasetId)
		return loadDatasetBundleFromDir(datasetDir, datasetId, siblingDirs)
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

	const { datasetDirs } = loadDatasetCatalogFromSources(sources)
	const matchedDir = datasetDirs.get(datasetId)
	if (!matchedDir) {
		const searched = sources
			.filter((s) => s.enabled)
			.map((s) => s.path)
			.join(', ')
		throw new Error(
			`Dataset '${datasetId}' not found across configured suite sources (${searched})`,
		)
	}
	return loadDatasetBundleFromDir(matchedDir, datasetId, datasetDirs)
}

export function browseLocalFolders(rawPath?: string, homeDir = homedir()): FolderBrowseResponse {
	const candidate = rawPath?.trim() ? resolve(expandHomePath(rawPath, homeDir)) : resolve(homeDir)
	const currentPath =
		existsSync(candidate) && statSync(candidate).isDirectory() ? candidate : resolve(homeDir)
	const parent = dirname(currentPath)
	const parentPath = parent !== currentPath ? parent : null

	const selfInspected = resolveSuiteSourceRoot(currentPath)
	const entries: FolderBrowseEntry[] = []
	try {
		for (const ent of readdirSync(currentPath, { withFileTypes: true })) {
			if (!ent.isDirectory() || ent.name.startsWith('.')) continue
			const childPath = join(currentPath, ent.name)
			const childInspected = resolveSuiteSourceRoot(childPath)
			const suiteCount = childInspected.datasetDirs.length
			entries.push({
				name: ent.name,
				path: childPath,
				suiteCount,
				isSuiteRoot: suiteCount > 0,
			})
		}
	} catch {
		// Unreadable directory yields empty entry list
	}
	entries.sort((a, b) => {
		if (a.isSuiteRoot !== b.isSuiteRoot) return a.isSuiteRoot ? -1 : 1
		return a.name.localeCompare(b.name)
	})

	return {
		currentPath,
		parentPath,
		detectedSuites: selfInspected.datasetDirs.length,
		resolvedSuiteRoot: selfInspected.datasetDirs.length > 0 ? selfInspected.resolvedPath : null,
		entries,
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
