import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'

import {
	type AsrModelAdapter,
	AUDIO_ARBITRATION_PROMPT_VERSION,
	type BatchTraceFile,
	type DatasetRunSelector,
	type DeploymentLocation,
	type EvalInvokeConfig,
	type EvalRunRecord,
	extractModelParams,
	type ProviderCapabilities,
	type ProviderDescriptor,
	VOCAB_NONE_ID,
} from '@speedo/shared'

import { resolveRunTraceDir } from '../config/paths.ts'
import {
	loadDatasetBundle,
	loadDatasetCatalogFromSources,
	selectDatasetSamples,
	sha256Hex,
	type SuiteSourceInput,
} from '../dataset/loader.ts'
import type { EvalDatabase, StoredProviderRecord } from '../db/eval-db.ts'
import { computeRunDimensions } from '../scoring/dimensions.ts'
import { type ScoredRunOutput, scoreRunFromTraces } from '../scoring/engine.ts'
import { NORMALIZER_VERSION } from '../scoring/normalizer.ts'
import { SEMANTIC_JUDGE_PROMPT_VERSION } from '../scoring/semantic.ts'

export interface ImportedProviderSpec {
	providerId: string
	adapterKind?: string
	displayName: string
	modelName: string
	modelVersion: string
	location?: DeploymentLocation
	capabilities: ProviderCapabilities
	defaultConfig?: EvalInvokeConfig
}

export interface ImportedSuiteRunSpec {
	datasetId: string
	manifestSha256: string
	selector?: DatasetRunSelector
	batchWallMs?: number | null
	startedAt?: string
	completedAt?: string
	tracesDir?: string
}

export interface ImportedBatchManifest {
	schemaVersion: '1.0.0'
	provider: ImportedProviderSpec
	envSnapshot?: Record<string, unknown>
	invokeConfig?: EvalInvokeConfig
	runs: ImportedSuiteRunSpec[]
}

export interface ImportBatchTracesOptions {
	bundlePath: string
	datasetsRoot: string | readonly string[] | readonly SuiteSourceInput[]
	runsRoot: string
	evalDb: EvalDatabase
	dryRun?: boolean
	deriveComposed?: boolean
	skipExisting?: boolean
	groupId?: string | null
}

export interface ImportedRunSummary {
	datasetId: string
	runId: string
	sampleCount: number
	traceCount: number
	batchWallMs: number | null
	normMer: number | null
	fmtMer: number | null
	rtfxThroughput: number | null
	rtfxEngine: number | null
	derived?: boolean
	skipped?: boolean
	run?: EvalRunRecord
	scored?: ScoredRunOutput
}

export interface ImportBatchTracesResult {
	providerId: string
	displayName: string
	dryRun: boolean
	importedRuns: ImportedRunSummary[]
}

function normalizeArchiveEntryPath(rawPath: string): string {
	const cleaned = rawPath
		.replace(/\\/g, '/')
		.replace(/^(\.\/)+/, '')
		.replace(/\/+$/, '')
	if (!cleaned || cleaned.startsWith('/')) {
		throw new Error(`Unsafe archive path '${rawPath}'`)
	}
	const normalized = posix.normalize(cleaned)
	if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
		throw new Error(`Path traversal detected in archive entry '${rawPath}'`)
	}
	return normalized
}

function readTarString(buf: Uint8Array, start: number, length: number): string {
	let end = start + length
	for (let i = start; i < end; i++) {
		if (buf[i] === 0) {
			end = i
			break
		}
	}
	return new TextDecoder().decode(buf.subarray(start, end))
}

function parseTarOctal(buf: Uint8Array, start: number, length: number): number {
	const raw = readTarString(buf, start, length).trim()
	if (!raw) return 0
	const parsed = Number.parseInt(raw, 8)
	if (!Number.isFinite(parsed) || parsed < 0) {
		throw new Error(`Invalid tar octal size '${raw}'`)
	}
	return parsed
}

function parsePaxPath(paxBytes: Uint8Array): string | null {
	const text = new TextDecoder().decode(paxBytes)
	for (const line of text.split('\n')) {
		const sp = line.indexOf(' ')
		if (sp < 0) continue
		const kv = line.slice(sp + 1)
		if (kv.startsWith('path=')) {
			return kv.slice('path='.length)
		}
	}
	return null
}

export function parseTarEntries(tarBytes: Uint8Array): Map<string, Uint8Array> {
	const entries = new Map<string, Uint8Array>()
	let offset = 0
	let nextLongPath: string | null = null

	while (offset + 512 <= tarBytes.byteLength) {
		const header = tarBytes.subarray(offset, offset + 512)
		let allZero = true
		for (let i = 0; i < 512; i++) {
			if (header[i] !== 0) {
				allZero = false
				break
			}
		}
		if (allZero) break

		const namePart = readTarString(header, 0, 100)
		const prefixPart = readTarString(header, 345, 155)
		const size = parseTarOctal(header, 124, 12)
		const typeFlag = header[156] ? String.fromCharCode(header[156]) : '0'
		offset += 512

		if (offset + size > tarBytes.byteLength) {
			throw new Error(`Truncated tar entry '${namePart}'`)
		}
		const content = tarBytes.subarray(offset, offset + size)
		const paddedSize = Math.ceil(size / 512) * 512
		offset += paddedSize

		if (typeFlag === 'L') {
			nextLongPath = new TextDecoder().decode(content).replace(/\0+$/, '')
			continue
		}
		if (typeFlag === 'x') {
			const paxPath = parsePaxPath(content)
			if (paxPath) nextLongPath = paxPath
			continue
		}

		const combinedName = nextLongPath ?? (prefixPart ? `${prefixPart}/${namePart}` : namePart)
		nextLongPath = null

		if (typeFlag === '0' || typeFlag === '\0' || typeFlag === '') {
			const relPath = normalizeArchiveEntryPath(combinedName)
			entries.set(relPath, new Uint8Array(content))
		}
	}

	return entries
}

function collectDirectoryFiles(rootDir: string, prefix = ''): Map<string, Uint8Array> {
	const out = new Map<string, Uint8Array>()
	for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
		const rel = prefix ? `${prefix}/${entry.name}` : entry.name
		const full = join(rootDir, entry.name)
		if (entry.isDirectory()) {
			for (const [k, v] of collectDirectoryFiles(full, rel)) {
				out.set(k, v)
			}
		} else if (entry.isFile()) {
			out.set(normalizeArchiveEntryPath(rel), new Uint8Array(readFileSync(full)))
		}
	}
	return out
}

export function readTraceBundleFiles(bundlePath: string): Map<string, Uint8Array> {
	const resolved = resolve(bundlePath)
	const st = statSync(resolved)
	if (st.isDirectory()) {
		return collectDirectoryFiles(resolved)
	}
	const raw = new Uint8Array(readFileSync(resolved))
	const lower = resolved.toLowerCase()
	let tarBytes: Uint8Array
	if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
		tarBytes = new Uint8Array(Bun.gunzipSync(raw))
	} else if (lower.endsWith('.tar.zst') || lower.endsWith('.tzst')) {
		tarBytes = new Uint8Array(Bun.zstdDecompressSync(raw))
	} else if (lower.endsWith('.tar')) {
		tarBytes = raw
	} else {
		throw new Error(
			`Unsupported trace bundle format '${bundlePath}'. Expected directory, .tar.gz, .tar.zst, or .tar`,
		)
	}
	return parseTarEntries(tarBytes)
}

function validateManifest(raw: unknown): ImportedBatchManifest {
	if (!raw || typeof raw !== 'object') {
		throw new Error('Invalid run_manifest.json: expected JSON object')
	}
	const manifest = raw as Partial<ImportedBatchManifest>
	if (manifest.schemaVersion !== '1.0.0') {
		throw new Error(
			`Unsupported run_manifest.json schemaVersion '${String(manifest.schemaVersion)}' (expected '1.0.0')`,
		)
	}
	if (
		!manifest.provider ||
		!manifest.provider.providerId?.trim() ||
		!manifest.provider.displayName?.trim() ||
		!manifest.provider.modelName?.trim() ||
		!manifest.provider.capabilities
	) {
		throw new Error('Invalid run_manifest.json: missing required provider metadata')
	}
	if (!Array.isArray(manifest.runs) || manifest.runs.length === 0) {
		throw new Error('Invalid run_manifest.json: runs must be a non-empty array')
	}
	return manifest as ImportedBatchManifest
}

function buildImportedAdapterMeta(spec: ImportedProviderSpec): AsrModelAdapter {
	return {
		providerId: spec.providerId.trim(),
		adapterKind: spec.adapterKind?.trim() || 'remote-batch-import',
		displayName: spec.displayName.trim(),
		modelName: spec.modelName.trim(),
		modelVersion: spec.modelVersion?.trim() || spec.modelName.trim(),
		location: spec.location ?? 'local',
		capabilities: spec.capabilities,
	}
}

function toSuiteSourceInputs(
	datasetsRoot: string | readonly string[] | readonly SuiteSourceInput[],
): SuiteSourceInput[] {
	if (typeof datasetsRoot === 'string') {
		return [
			{
				id: 'root_0',
				kind: 'builtin',
				path: datasetsRoot,
				label: 'root',
				enabled: true,
			},
		]
	}
	return datasetsRoot.map((entry, idx) =>
		typeof entry === 'string'
			? {
					id: `root_${idx}`,
					kind: idx === 0 ? 'builtin' : 'external',
					path: entry,
					label: `root-${idx}`,
					enabled: true,
				}
			: entry,
	)
}

export function importBatchTracesBundle(
	options: ImportBatchTracesOptions,
): ImportBatchTracesResult {
	const files = readTraceBundleFiles(options.bundlePath)
	const manifestBytes = files.get('run_manifest.json')
	if (!manifestBytes) {
		throw new Error(`Trace bundle '${options.bundlePath}' is missing run_manifest.json`)
	}
	const manifest = validateManifest(JSON.parse(new TextDecoder().decode(manifestBytes)))
	const adapterMeta = buildImportedAdapterMeta(manifest.provider)
	const baseInvokeConfig: EvalInvokeConfig = {
		concurrency: 1,
		...(manifest.invokeConfig ?? {}),
	}
	const envSnapshot: Record<string, unknown> = {
		importedFrom: 'remote_batch_traces',
		...(manifest.envSnapshot ?? {}),
	}

	const tracesByAudioSha = new Map<string, BatchTraceFile>()
	const prepared = manifest.runs.map((entry) => {
		const bundle = loadDatasetBundle(options.datasetsRoot, entry.datasetId)
		if (bundle.manifestSha256 !== entry.manifestSha256) {
			throw new Error(
				`Manifest SHA-256 mismatch for '${entry.datasetId}': bundle has ${entry.manifestSha256}, local suite has ${bundle.manifestSha256}`,
			)
		}
		const selector: DatasetRunSelector = entry.selector ?? { datasetId: entry.datasetId }
		if (selector.datasetId !== entry.datasetId) {
			throw new Error(
				`Selector datasetId '${selector.datasetId}' does not match run entry '${entry.datasetId}'`,
			)
		}
		const { samples, selectedSamplesSha256 } = selectDatasetSamples(bundle, selector)
		if (samples.length === 0) {
			throw new Error(`Selector matched 0 samples in dataset '${entry.datasetId}'`)
		}

		const tracesRelDir = (entry.tracesDir ?? `${entry.datasetId}/traces`).replace(/\/+$/, '')
		const tracePayloads = new Map<string, string>()
		for (const sample of samples) {
			const fileKey = normalizeArchiveEntryPath(`${tracesRelDir}/${sample.sampleId}.batch.json`)
			const traceBytes = files.get(fileKey)
			if (!traceBytes) {
				throw new Error(
					`Missing trace file '${fileKey}' for dataset '${entry.datasetId}' sample '${sample.sampleId}'`,
				)
			}
			const text = new TextDecoder().decode(traceBytes)
			const parsed = JSON.parse(text) as Partial<BatchTraceFile>
			if (parsed.kind !== 'batch_trace' || parsed.sampleId !== sample.sampleId) {
				throw new Error(
					`Invalid batch trace '${fileKey}': expected kind='batch_trace' and sampleId='${sample.sampleId}'`,
				)
			}
			tracePayloads.set(sample.sampleId, text)
			if (!tracesByAudioSha.has(sample.audio.sha256)) {
				tracesByAudioSha.set(sample.audio.sha256, parsed as BatchTraceFile)
			}
		}

		return {
			entry,
			bundle,
			selector,
			samples,
			selectedSamplesSha256,
			tracePayloads,
			derived: false,
		}
	})

	if (options.deriveComposed) {
		const alreadyPrepared = new Set(prepared.map((p) => p.entry.datasetId))
		const { catalog } = loadDatasetCatalogFromSources(toSuiteSourceInputs(options.datasetsRoot))
		const candidateComposed = catalog.datasets.filter(
			(e) => !alreadyPrepared.has(e.datasetId) && e.composedFrom && e.composedFrom.length > 0,
		)
		if (candidateComposed.length > 0) {
			const neededSourceSuites = new Set<string>()
			for (const entry of candidateComposed) {
				for (const srcId of entry.composedFrom ?? []) {
					if (!alreadyPrepared.has(srcId)) neededSourceSuites.add(srcId)
				}
			}
			// Backfill tracesByAudioSha from existing completed batch runs of the same provider (multi-wave support)
			if (neededSourceSuites.size > 0) {
				const seenExistingSuite = new Set<string>()
				for (const existing of options.evalDb.listRuns()) {
					if (
						existing.status !== 'completed' ||
						existing.mode !== 'batch' ||
						existing.providerId !== adapterMeta.providerId ||
						!neededSourceSuites.has(existing.datasetId) ||
						seenExistingSuite.has(existing.datasetId)
					) {
						continue
					}
					seenExistingSuite.add(existing.datasetId)
					try {
						const srcBundle = loadDatasetBundle(options.datasetsRoot, existing.datasetId)
						const srcTraceDir = resolveRunTraceDir(
							existing.traceDir,
							options.runsRoot,
							existing.runId,
						)
						for (const s of srcBundle.samples) {
							if (tracesByAudioSha.has(s.audio.sha256)) continue
							const tp = join(srcTraceDir, `${s.sampleId}.batch.json`)
							if (!existsSync(tp)) continue
							const parsed = JSON.parse(readFileSync(tp, 'utf8')) as Partial<BatchTraceFile>
							if (parsed.kind === 'batch_trace') {
								tracesByAudioSha.set(s.audio.sha256, parsed as BatchTraceFile)
							}
						}
					} catch {
						// Ignore unreadable historical trace dirs; composed suite will skip if incomplete
					}
				}
			}
		}
		for (const catEntry of candidateComposed) {
			if (alreadyPrepared.has(catEntry.datasetId)) continue
			const bundle = loadDatasetBundle(options.datasetsRoot, catEntry.datasetId)
			const selector: DatasetRunSelector = { datasetId: catEntry.datasetId }
			const { samples, selectedSamplesSha256 } = selectDatasetSamples(bundle, selector)
			if (samples.length === 0) continue
			const allCovered = samples.every((s) => tracesByAudioSha.has(s.audio.sha256))
			if (!allCovered) continue

			const tracePayloads = new Map<string, string>()
			let sumWallMs = 0
			for (const sample of samples) {
				const srcTrace = tracesByAudioSha.get(sample.audio.sha256)
				if (!srcTrace) continue
				sumWallMs += srcTrace.wallElapsedMs
				const derivedTrace: BatchTraceFile = {
					...srcTrace,
					sampleId: sample.sampleId,
				}
				tracePayloads.set(sample.sampleId, `${JSON.stringify(derivedTrace)}\n`)
			}
			const effConcurrency = Math.max(1, baseInvokeConfig.concurrency ?? 1)
			prepared.push({
				entry: {
					datasetId: catEntry.datasetId,
					manifestSha256: bundle.manifestSha256,
					selector,
					batchWallMs: Number((sumWallMs / effConcurrency).toFixed(3)),
				},
				bundle,
				selector,
				samples,
				selectedSamplesSha256,
				tracePayloads,
				derived: true,
			})
			alreadyPrepared.add(catEntry.datasetId)
		}
	}

	if (options.dryRun) {
		return {
			providerId: adapterMeta.providerId,
			displayName: adapterMeta.displayName,
			dryRun: true,
			importedRuns: prepared.map((item) => ({
				datasetId: item.entry.datasetId,
				runId: '(dry-run)',
				sampleCount: item.samples.length,
				traceCount: item.tracePayloads.size,
				batchWallMs: item.entry.batchWallMs ?? null,
				normMer: null,
				fmtMer: null,
				rtfxThroughput: null,
				rtfxEngine: null,
				...(item.derived ? { derived: true } : {}),
			})),
		}
	}

	options.evalDb.upsertProvider(adapterMeta, manifest.provider.defaultConfig ?? baseInvokeConfig)
	const semanticJudgments = options.evalDb.getSemanticJudgmentMap(SEMANTIC_JUDGE_PROMPT_VERSION)
	const audioArbitrations = options.evalDb.getAudioArbitrationMap(AUDIO_ARBITRATION_PROMPT_VERSION)
	const existingCompletedByKey = new Map<string, EvalRunRecord>()
	if (options.skipExisting) {
		for (const existing of options.evalDb.listRuns()) {
			if (existing.status === 'completed' && existing.providerId === adapterMeta.providerId) {
				const key = `${existing.datasetId}|${existing.configFingerprint}`
				if (!existingCompletedByKey.has(key)) {
					existingCompletedByKey.set(key, existing)
				}
			}
		}
	}

	const importedRuns: ImportedRunSummary[] = []
	for (const item of prepared) {
		const { entry, bundle, selector, samples, selectedSamplesSha256, tracePayloads, derived } = item
		const configFingerprint = sha256Hex(
			JSON.stringify({
				selectedSamplesSha256,
				providerId: adapterMeta.providerId,
				modelVersion: adapterMeta.modelVersion,
				mode: 'batch',
				invokeConfig: baseInvokeConfig,
				normalizerVersion: NORMALIZER_VERSION,
			}),
		)

		const existingHit = options.skipExisting
			? existingCompletedByKey.get(`${bundle.card.datasetId}|${configFingerprint}`)
			: undefined
		if (existingHit) {
			const agg = options.evalDb
				.getSliceAggregates(existingHit.runId)
				.find((s) => s.sliceKey === 'ALL')
			importedRuns.push({
				datasetId: bundle.card.datasetId,
				runId: existingHit.runId,
				sampleCount: samples.length,
				traceCount: tracePayloads.size,
				batchWallMs: existingHit.batchWallMs,
				normMer: agg?.normMer ?? null,
				fmtMer: agg?.fmtMer ?? null,
				rtfxThroughput: agg?.rtfxThroughput ?? null,
				rtfxEngine: agg?.rtfxEngine ?? null,
				...(derived ? { derived: true } : {}),
				skipped: true,
				run: existingHit,
			})
			continue
		}

		const manifestPath = join(bundle.datasetDir, bundle.card.manifestFile || 'manifest.jsonl')
		options.evalDb.upsertDataset(bundle.card, manifestPath, bundle.samples)

		const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
		const runId = `run_${stamp}_${randomBytes(3).toString('hex')}`
		const traceDir = join(resolve(options.runsRoot, runId), 'traces')
		mkdirSync(traceDir, { recursive: true })
		for (const [sampleId, rawJson] of tracePayloads) {
			writeFileSync(join(traceDir, `${sampleId}.batch.json`), rawJson)
		}

		const nowIso = new Date().toISOString()
		const batchWallMs = entry.batchWallMs ?? null
		const modelParams = extractModelParams(baseInvokeConfig, 'batch')
		const isFullSuite =
			bundle.card.sampleCount <= 0 || samples.length >= Math.ceil(bundle.card.sampleCount * 0.9)
		const runRecord: EvalRunRecord = {
			runId,
			datasetId: bundle.card.datasetId,
			providerId: adapterMeta.providerId,
			mode: 'batch',
			groupId: options.groupId ?? null,
			selector,
			selectedSampleCount: samples.length,
			selectedSamplesSha256,
			status: 'completed',
			configFingerprint,
			invokeConfig: baseInvokeConfig,
			normalizerVersion: NORMALIZER_VERSION,
			envSnapshot: derived ? { ...envSnapshot, derivedComposed: true } : envSnapshot,
			batchWallMs,
			traceDir,
			startedAt: entry.startedAt ?? nowIso,
			completedAt: entry.completedAt ?? nowIso,
			scoredAt: null,
			modelParamsKey: modelParams.key,
			modelParams: modelParams.params,
			vocabId: baseInvokeConfig.hotwords?.length ? undefined : VOCAB_NONE_ID,
			vocabProvenance: baseInvokeConfig.hotwords?.length ? 'exact' : 'none',
			isFullSuite,
		}
		options.evalDb.insertRun(runRecord)

		const scored = scoreRunFromTraces({
			runId,
			datasetId: bundle.card.datasetId,
			mode: 'batch',
			traceDir,
			samples,
			capabilities: adapterMeta.capabilities,
			batchWallMs,
			hotwords: baseInvokeConfig.hotwords,
			semanticJudgments,
			semanticPromptVersion: SEMANTIC_JUDGE_PROMPT_VERSION,
			audioArbitrations,
		})
		const samplesById = new Map(samples.map((s) => [s.sampleId, s]))
		const runDims = computeRunDimensions({
			runId,
			sampleScores: scored.sampleScores,
			samplesById,
			normalizerVersion: scored.normalizerVersion,
			semanticPromptVersion: SEMANTIC_JUDGE_PROMPT_VERSION,
		})
		options.evalDb.replaceRunScores(
			runId,
			scored.normalizerVersion,
			scored.sampleScores,
			scored.sliceAggregates,
			selectedSamplesSha256,
			runDims,
		)

		const updatedRun = options.evalDb.getRun(runId) ?? runRecord
		const overall = scored.sliceAggregates.find((s) => s.sliceKey === 'ALL') ?? null
		importedRuns.push({
			datasetId: bundle.card.datasetId,
			runId,
			sampleCount: samples.length,
			traceCount: tracePayloads.size,
			batchWallMs,
			normMer: overall?.normMer ?? null,
			fmtMer: overall?.fmtMer ?? null,
			rtfxThroughput: overall?.rtfxThroughput ?? null,
			rtfxEngine: overall?.rtfxEngine ?? null,
			...(derived ? { derived: true } : {}),
			run: updatedRun,
			scored,
		})
	}

	return {
		providerId: adapterMeta.providerId,
		displayName: adapterMeta.displayName,
		dryRun: false,
		importedRuns,
	}
}

export function buildStoredProviderDescriptor(stored: StoredProviderRecord): ProviderDescriptor {
	return {
		providerId: stored.providerId,
		adapterKind: stored.adapterKind,
		displayName: stored.displayName,
		modelName: stored.modelName,
		modelVersion: stored.modelVersion,
		location: stored.location,
		capabilities: stored.capabilities,
		configured: false,
		statusNote: `Imported batch traces (${stored.modelName})`,
		description: `Imported open-source/remote ASR evaluation traces for ${stored.modelName}.`,
		tags: ['imported', stored.adapterKind],
		supportedLanguages: [],
		pricing: {
			ratePerHourUsd: 0,
			unitLabel: 'Imported / Remote GPU',
			billingModel: 'local_free',
			notes: 'Offline imported evaluation traces (e.g., Colab GPU batch evaluation)',
		},
		integration: {
			vendorId: 'custom',
			vendorName: 'Open Source / Imported',
			family: stored.adapterKind,
			protocol: 'Imported Batch Traces',
			authMethod: 'Offline Import',
			configGroup: 'none',
			endpointSummary: stored.modelName,
		},
	}
}

export function mergeStoredProviderDescriptors(
	registered: readonly ProviderDescriptor[],
	storedProviders: readonly StoredProviderRecord[],
): ProviderDescriptor[] {
	const seen = new Set(registered.map((p) => p.providerId))
	const merged = [...registered]
	for (const stored of storedProviders) {
		if (seen.has(stored.providerId)) continue
		seen.add(stored.providerId)
		merged.push(buildStoredProviderDescriptor(stored))
	}
	return merged
}
