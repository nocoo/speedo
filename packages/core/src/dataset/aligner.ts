import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import type {
	AlignmentMeta,
	DatasetCard,
	DatasetCatalog,
	ManifestSample,
	WordAlignment,
} from '@speedo/shared'

import {
	buildCanonicalPcm16MonoWav,
	type ParsedCanonicalWav,
	parseRiffPcm16MonoWav,
} from '../audio/wav.ts'
import { DEFAULT_KIWY_BASE_URL } from '../db/app-settings.ts'
import type { EvalDatabase } from '../db/eval-db.ts'
import { normalizeSpoken, tokenizeMerUnits } from '../scoring/normalizer.ts'
import {
	loadDatasetBundle,
	loadDatasetCatalog,
	sha256Hex,
	type SuiteSourceInput,
} from './loader.ts'

export const DEFAULT_ALIGNER_MODEL = 'alignment/default'
export const QWEN3_FA_MAX_CHUNK_MS = 120_000
const CONTROL_TOKEN_RE = /<\|[^|]*\|>|<timestamp>/g
const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/

const QWEN3_FA_SUPPORTED_LANGS = new Set([
	'zh',
	'en',
	'yue',
	'ja',
	'ko',
	'fr',
	'de',
	'es',
	'pt',
	'ru',
	'it',
])

const KNOWN_REGION_SUBTAGS = new Set([
	'cn',
	'tw',
	'hk',
	'us',
	'gb',
	'uk',
	'au',
	'ca',
	'sa',
	'eg',
	'ir',
	'mx',
	'br',
	'in',
	'sg',
	'ch',
	'at',
	'be',
	'jp',
	'kr',
])

export interface KiwyAlignmentDiagnostics {
	unitCount: number
	zeroDurationCount: number
	clampedCount: number
	monotonicRepaired: boolean
	healthScore: number
}

export interface KiwyAlignmentResponse {
	task: 'align'
	model: string
	duration: number
	resolutionMs: number
	speechOnsetMs: number | null
	speechOffsetMs: number | null
	words: WordAlignment[]
	diagnostics: KiwyAlignmentDiagnostics
	decodeMs: number
}

export interface LongAudioAlignmentChunk {
	startMs: number
	endMs: number
	units: string[]
	wavBytes: Uint8Array
}

export interface AlignmentAnomalyItem {
	datasetId: string
	sampleId: string
	slice: string
	language: string
	healthScore: number
	zeroDurationCount: number
	clampedCount: number
	unitCount: number
	chunked: boolean
}

export interface DatasetAlignmentSummary {
	datasetId: string
	totalSamples: number
	speechSamples: number
	aligned: number
	chunkedAligned: number
	preservedMfaGold: number
	skippedAlreadyAligned: number
	skippedNonSpeech: number
	skippedUnsupportedLang: number
	skippedEmptyUnits: number
	failed: number
	failedSamples: Array<{ sampleId: string; error: string }>
	lowHealthSamples: AlignmentAnomalyItem[]
	totalAudioMs: number
	totalDecodeMs: number
	dryRun: boolean
	manifestSha256: string
	mfaWordAlignedSamples: number
}

const KNOWN_SCRIPT_SUBTAGS = new Set(['hans', 'hant', 'latn', 'cyrl', 'arab', 'jpan', 'kore'])

export function isLanguageSupportedByQwen3Fa(language: string): boolean {
	const cleaned = language.trim().toLowerCase()
	if (!cleaned || cleaned === 'none') return false
	const parts = cleaned.split(/[-_]+/).filter(Boolean)
	if (parts.length === 0) return false

	// Filter out explicit region subtags, 3-digit UN M49 codes, script subtags,
	// and trailing 2-letter ISO-3166 country codes when not themselves a distinct FA language pair
	const langParts: string[] = []
	for (let i = 0; i < parts.length; i++) {
		const p = parts[i] ?? ''
		if (!p) continue
		if (KNOWN_REGION_SUBTAGS.has(p) || KNOWN_SCRIPT_SUBTAGS.has(p) || /^\d{3}$/.test(p)) {
			continue
		}
		if (i > 0 && p.length === 2 && !QWEN3_FA_SUPPORTED_LANGS.has(p)) {
			// Standard BCP-47 region subtag (e.g. en-ZA, en-IE, en-NZ, es-AR, fr-MA)
			continue
		}
		langParts.push(p)
	}
	if (langParts.length === 0) return false
	return langParts.every((p) => QWEN3_FA_SUPPORTED_LANGS.has(p))
}

export function sanitizeAlignmentUnits(units: readonly string[]): string[] {
	const cleaned: string[] = []
	for (const u of units) {
		const next = u.replace(CONTROL_TOKEN_RE, '').trim()
		if (next) cleaned.push(next)
	}
	return cleaned
}

function estimateUnitWeight(unit: string): number {
	if (!unit) return 0.5
	if (CJK_CHAR_RE.test(unit)) return 1.6
	return Math.max(1, Math.min(8, Math.sqrt(unit.length) * 1.4))
}

export function findLowestRmsSplitMs(
	parsed: ParsedCanonicalWav,
	minMs: number,
	maxMs: number,
): number {
	const windowMs = 100
	const stepMs = 50
	const safeMin = Math.max(windowMs, Math.floor(minMs))
	const safeMax = Math.min(parsed.durationMs - windowMs, Math.floor(maxMs))
	if (safeMax <= safeMin) {
		return Math.round((Math.max(0, minMs) + Math.min(parsed.durationMs, maxMs)) / 2)
	}

	const bytesPerMs = (parsed.sampleRate * 2) / 1000
	const view = new DataView(
		parsed.pcmBytes.buffer,
		parsed.pcmBytes.byteOffset,
		parsed.pcmBytes.byteLength,
	)
	const totalSamples = Math.floor(parsed.pcmBytes.byteLength / 2)

	let bestMs = Math.round((safeMin + safeMax) / 2)
	let bestEnergy = Number.POSITIVE_INFINITY

	for (let centerMs = safeMin; centerMs <= safeMax; centerMs += stepMs) {
		const startSample = Math.max(0, Math.floor(((centerMs - windowMs / 2) * bytesPerMs) / 2))
		const endSample = Math.min(
			totalSamples,
			Math.floor(((centerMs + windowMs / 2) * bytesPerMs) / 2),
		)
		if (endSample <= startSample) continue

		let sumSq = 0
		for (let i = startSample; i < endSample; i++) {
			const sample = view.getInt16(i * 2, true)
			sumSq += sample * sample
		}
		const meanSq = sumSq / (endSample - startSample)
		if (meanSq < bestEnergy) {
			bestEnergy = meanSq
			bestMs = centerMs
		}
	}

	return bestMs
}

export function planLongAudioChunks(
	parsed: ParsedCanonicalWav,
	units: readonly string[],
	maxChunkMs = QWEN3_FA_MAX_CHUNK_MS,
): LongAudioAlignmentChunk[] {
	if (parsed.durationMs <= maxChunkMs || units.length <= 1) {
		return [
			{
				startMs: 0,
				endMs: parsed.durationMs,
				units: [...units],
				wavBytes: buildCanonicalPcm16MonoWav(parsed.pcmBytes, parsed.sampleRate),
			},
		]
	}

	const sliceAudioAndRecurse = (
		sliceStartMs: number,
		sliceEndMs: number,
		sliceUnits: readonly string[],
	): LongAudioAlignmentChunk[] => {
		const durMs = sliceEndMs - sliceStartMs
		const byteStart = Math.max(0, Math.floor((sliceStartMs / 1000) * parsed.sampleRate) * 2)
		const byteEnd = Math.min(
			parsed.pcmBytes.byteLength,
			Math.floor((sliceEndMs / 1000) * parsed.sampleRate) * 2,
		)
		const slicePcm = parsed.pcmBytes.subarray(byteStart, byteEnd)

		if (durMs <= maxChunkMs || sliceUnits.length <= 1) {
			return [
				{
					startMs: sliceStartMs,
					endMs: sliceEndMs,
					units: [...sliceUnits],
					wavBytes: buildCanonicalPcm16MonoWav(slicePcm, parsed.sampleRate),
				},
			]
		}

		const subParsed: ParsedCanonicalWav = {
			...parsed,
			dataOffset: 44,
			dataByteLength: slicePcm.byteLength,
			durationMs: durMs,
			pcmBytes: slicePcm,
		}
		const targetHalf = durMs / 2
		const halfWindow = Math.min(20_000, Math.round(durMs * 0.15))
		const searchMin = Math.max(1000, targetHalf - halfWindow)
		const searchMax = Math.min(durMs - 1000, targetHalf + halfWindow)
		const localSplitMs = findLowestRmsSplitMs(subParsed, searchMin, searchMax)
		const ratio = Math.max(0.1, Math.min(0.9, localSplitMs / durMs))

		const weights = sliceUnits.map(estimateUnitWeight)
		const totalWeight = weights.reduce((acc, w) => acc + w, 0)
		const targetWeight = totalWeight * ratio
		let acc = 0
		let splitIdx = 1
		for (let i = 0; i < weights.length - 1; i++) {
			acc += weights[i] ?? 1
			splitIdx = i + 1
			if (acc >= targetWeight) break
		}

		const absSplitMs = sliceStartMs + localSplitMs
		return [
			...sliceAudioAndRecurse(sliceStartMs, absSplitMs, sliceUnits.slice(0, splitIdx)),
			...sliceAudioAndRecurse(absSplitMs, sliceEndMs, sliceUnits.slice(splitIdx)),
		]
	}

	return sliceAudioAndRecurse(0, parsed.durationMs, units)
}

function buildMockAlignmentResponse(
	units: readonly string[],
	durationMs: number,
	model: string,
): KiwyAlignmentResponse {
	const resolutionMs = 80
	const safeDur = Math.max(resolutionMs, durationMs)
	const weights = units.map(estimateUnitWeight)
	const totalWeight = Math.max(
		1,
		weights.reduce((a, b) => a + b, 0),
	)
	let acc = 0
	const words: WordAlignment[] = units.map((unit, idx) => {
		const w = weights[idx] ?? 1
		const rawStart = (acc / totalWeight) * safeDur
		acc += w
		const rawEnd = (acc / totalWeight) * safeDur
		const startMs = Math.round(rawStart / resolutionMs) * resolutionMs
		const endMs = Math.max(startMs + resolutionMs, Math.round(rawEnd / resolutionMs) * resolutionMs)
		return { unit, startMs, endMs: Math.min(safeDur, endMs) }
	})

	return {
		task: 'align',
		model,
		duration: Number((safeDur / 1000).toFixed(3)),
		resolutionMs,
		speechOnsetMs: words[0]?.startMs ?? null,
		speechOffsetMs: words[words.length - 1]?.endMs ?? null,
		words,
		diagnostics: {
			unitCount: words.length,
			zeroDurationCount: 0,
			clampedCount: 0,
			monotonicRepaired: false,
			healthScore: 1,
		},
		decodeMs: 5,
	}
}

export async function requestKiwyAlignment(params: {
	baseUrl?: string
	model?: string
	wavBytes: Uint8Array
	filename: string
	units: readonly string[]
	durationMs?: number
	mockEnabled?: boolean
	fetchImpl?: typeof globalThis.fetch
	retryDelayMs?: number
}): Promise<KiwyAlignmentResponse> {
	const model = params.model?.trim() || DEFAULT_ALIGNER_MODEL
	if (params.mockEnabled) {
		return buildMockAlignmentResponse(params.units, params.durationMs ?? 2000, model)
	}

	const baseUrl = (params.baseUrl?.trim() || DEFAULT_KIWY_BASE_URL).replace(/\/+$/, '')
	const endpoint = `${baseUrl}/audio/alignments`
	const fetchFn = params.fetchImpl ?? globalThis.fetch
	const retryDelayMs = params.retryDelayMs ?? 1500
	const sleepRetry = () => new Promise<void>((resolve) => setTimeout(resolve, retryDelayMs))

	const maxAttempts = 2
	let lastErr: Error | null = null
	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		const form = new FormData()
		const copied = new Uint8Array(params.wavBytes.byteLength)
		copied.set(params.wavBytes)
		form.append('file', new Blob([copied], { type: 'audio/wav' }), params.filename)
		form.append('model', model)
		form.append('units', JSON.stringify(params.units))

		const t0 = performance.now()
		let res: Response
		try {
			res = await fetchFn(endpoint, {
				method: 'POST',
				headers: { 'X-Kiwy-Caller': 'speedo' },
				body: form,
			})
		} catch (err) {
			lastErr = err instanceof Error ? err : new Error(String(err))
			if (attempt < maxAttempts) {
				await sleepRetry()
				continue
			}
			throw lastErr
		}
		const wallMs = performance.now() - t0

		if (!res.ok) {
			const bodyText = await res.text().catch(() => '')
			const err = new Error(`Kiwy alignment failed (${res.status}): ${bodyText.slice(0, 240)}`)
			if (res.status >= 500 && attempt < maxAttempts) {
				lastErr = err
				await sleepRetry()
				continue
			}
			throw err
		}

		const json = (await res.json()) as Omit<KiwyAlignmentResponse, 'decodeMs'>
		const decodeHeader = res.headers.get('X-Decode-Ms')
		const decodeMs = decodeHeader ? Number.parseFloat(decodeHeader) : wallMs
		if (!Array.isArray(json.words) || json.words.length !== params.units.length) {
			throw new Error(
				`Alignment unit length mismatch: sent ${params.units.length}, received ${json.words?.length ?? 0}`,
			)
		}

		return {
			...json,
			decodeMs: Number.isFinite(decodeMs) ? decodeMs : wallMs,
		}
	}
	throw lastErr ?? new Error('Kiwy alignment failed')
}

export function buildDatasetSlicesIndex(samples: readonly ManifestSample[]): {
	counts: Record<string, Record<string, number>>
	index: Record<string, Record<string, string[]>>
} {
	const axes: Record<string, Record<string, string[]>> = {
		byTier: {},
		bySlice: {},
		bySubslice: {},
		byLanguage: {},
		byDomain: {},
		byAcoustic: {},
		byPhenomenon: {},
		special: {
			mfaWordAligned: [],
			nonSpeechFixtures: [],
			speechOnly: [],
			hasEntities: [],
			over30s: [],
		},
	}

	const pushAxis = (axis: string, key: string, sampleId: string) => {
		const map = axes[axis]
		if (!map) return
		const list = map[key]
		if (list) list.push(sampleId)
		else map[key] = [sampleId]
	}

	for (const s of samples) {
		const sid = s.sampleId
		pushAxis('byTier', s.tier, sid)
		pushAxis('bySlice', s.tags.slice, sid)
		pushAxis('bySubslice', s.tags.subslice, sid)
		pushAxis('byLanguage', s.groundTruth.language, sid)
		pushAxis('byDomain', s.tags.domain, sid)
		pushAxis('byAcoustic', s.tags.acoustic, sid)
		for (const ph of s.tags.phenomena) {
			pushAxis('byPhenomenon', ph, sid)
		}
		if (s.wordAlignments.length > 0) axes.special?.mfaWordAligned?.push(sid)
		if (s.groundTruth.isNonSpeechFixture) axes.special?.nonSpeechFixtures?.push(sid)
		else axes.special?.speechOnly?.push(sid)
		if (s.groundTruth.entities.length > 0) axes.special?.hasEntities?.push(sid)
		if (s.audio.durationMs > 30_000) axes.special?.over30s?.push(sid)
	}

	const counts: Record<string, Record<string, number>> = {}
	for (const [axis, mapping] of Object.entries(axes)) {
		const axisCounts: Record<string, number> = {}
		for (const [key, list] of Object.entries(mapping)) {
			axisCounts[key] = list.length
		}
		counts[axis] = axisCounts
	}
	return { counts, index: axes }
}

function writeFileAtomic(targetPath: string, content: string): void {
	const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`
	writeFileSync(tmpPath, content, 'utf8')
	renameSync(tmpPath, targetPath)
}

function appendAlignerInfo(existing: string, tag: string): string {
	const trimmed = existing.trim()
	if (!trimmed) return tag
	if (trimmed.includes(tag)) return trimmed
	return `${trimmed} + ${tag}`
}

export async function alignDatasetSamples(options: {
	datasetsRoot: string | readonly string[] | readonly SuiteSourceInput[]
	datasetId: string
	evalDb?: EvalDatabase
	baseUrl?: string
	model?: string
	force?: boolean
	forceMfa?: boolean
	includeUnsupportedLang?: boolean
	limit?: number
	dryRun?: boolean
	mockEnabled?: boolean
	fetchImpl?: typeof globalThis.fetch
	onProgress?: (ev: {
		datasetId: string
		sampleId: string
		completed: number
		eligible: number
		healthScore: number
		decodeMs: number
		chunked: boolean
	}) => void
}): Promise<DatasetAlignmentSummary> {
	const bundle = loadDatasetBundle(options.datasetsRoot, options.datasetId)
	if (bundle.samples.some((s) => Boolean(s.sourceRef))) {
		throw new Error(
			`Dataset '${options.datasetId}' is a zero-copy sourceRef suite; run alignment on its canonical source suites instead.`,
		)
	}
	const owningRoot = dirname(bundle.datasetDir)
	const samples = bundle.samples.map((s) => ({
		...s,
		audio: { ...s.audio },
		tags: { ...s.tags, phenomena: [...s.tags.phenomena] },
	}))

	let preservedMfaGold = 0
	let skippedAlreadyAligned = 0
	let skippedNonSpeech = 0
	let skippedUnsupportedLang = 0
	let skippedEmptyUnits = 0

	const eligibleTasks: Array<{ idx: number; units: string[] }> = []

	for (let idx = 0; idx < samples.length; idx++) {
		const s = samples[idx]
		if (!s) continue
		if (s.groundTruth.isNonSpeechFixture) {
			skippedNonSpeech++
			continue
		}
		const isMfaGold =
			s.wordAlignments.length > 0 && (!s.alignmentMeta || s.alignmentMeta.source === 'mfa_gold')
		if (isMfaGold && !options.forceMfa) {
			preservedMfaGold++
			continue
		}
		if (
			!options.force &&
			s.alignmentMeta?.source === 'qwen3_fa_80ms' &&
			s.wordAlignments.length > 0
		) {
			skippedAlreadyAligned++
			continue
		}
		if (!options.includeUnsupportedLang && !isLanguageSupportedByQwen3Fa(s.groundTruth.language)) {
			skippedUnsupportedLang++
			continue
		}
		const refNorm = normalizeSpoken(s.groundTruth.refSpoken, s.groundTruth.language)
		const units = sanitizeAlignmentUnits(tokenizeMerUnits(refNorm, false))
		if (units.length === 0) {
			skippedEmptyUnits++
			continue
		}
		eligibleTasks.push({ idx, units })
	}

	const limitedTasks =
		options.limit && options.limit > 0 ? eligibleTasks.slice(0, options.limit) : eligibleTasks

	let aligned = 0
	let chunkedAligned = 0
	let failed = 0
	let totalAudioMs = 0
	let totalDecodeMs = 0
	const failedSamples: Array<{ sampleId: string; error: string }> = []
	const lowHealthSamples: AlignmentAnomalyItem[] = []

	if (options.dryRun) {
		for (const task of limitedTasks) {
			const s = samples[task.idx]
			if (!s) continue
			totalAudioMs += s.audio.durationMs
			if (s.audio.durationMs > QWEN3_FA_MAX_CHUNK_MS) chunkedAligned++
		}
		return {
			datasetId: bundle.card.datasetId,
			totalSamples: samples.length,
			speechSamples: bundle.card.speechSampleCount,
			aligned: limitedTasks.length,
			chunkedAligned,
			preservedMfaGold,
			skippedAlreadyAligned,
			skippedNonSpeech,
			skippedUnsupportedLang,
			skippedEmptyUnits,
			failed: 0,
			failedSamples: [],
			lowHealthSamples: [],
			totalAudioMs,
			totalDecodeMs: 0,
			dryRun: true,
			manifestSha256: bundle.manifestSha256,
			mfaWordAlignedSamples: bundle.card.mfaWordAlignedSamples,
		}
	}

	const nowIso = new Date().toISOString()

	for (let i = 0; i < limitedTasks.length; i++) {
		const task = limitedTasks[i]
		if (!task) continue
		const sample = samples[task.idx]
		if (!sample) continue

		try {
			const wavPath = join(bundle.datasetDir, sample.audio.relativePath)
			const rawWav = new Uint8Array(readFileSync(wavPath))
			const parsed = parseRiffPcm16MonoWav(rawWav)
			const chunks = planLongAudioChunks(parsed, task.units)
			const isChunked = chunks.length > 1

			const mergedWords: WordAlignment[] = []
			let totalZero = 0
			let totalClamped = 0
			let anyRepaired = false
			let sampleDecodeMs = 0
			let modelUsed = options.model?.trim() || DEFAULT_ALIGNER_MODEL
			let resolutionMs = 80

			for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
				const chunk = chunks[cIdx]
				if (!chunk) continue
				const res = await requestKiwyAlignment({
					baseUrl: options.baseUrl,
					model: options.model,
					wavBytes: chunk.wavBytes,
					filename: isChunked
						? `${sample.sampleId}_part${cIdx}.wav`
						: basename(sample.audio.relativePath),
					units: chunk.units,
					durationMs: chunk.endMs - chunk.startMs,
					mockEnabled: options.mockEnabled,
					fetchImpl: options.fetchImpl,
				})
				modelUsed = res.model
				resolutionMs = res.resolutionMs
				sampleDecodeMs += res.decodeMs
				totalZero += res.diagnostics.zeroDurationCount
				totalClamped += res.diagnostics.clampedCount
				if (res.diagnostics.monotonicRepaired) anyRepaired = true

				const chunkMinMs = Math.max(0, Math.round(chunk.startMs))
				const chunkMaxMs = Math.min(parsed.durationMs, Math.round(chunk.endMs))
				for (const w of res.words) {
					const prevEndMs = mergedWords[mergedWords.length - 1]?.endMs ?? 0
					const rawStart = Math.round(w.startMs + chunk.startMs)
					const rawEnd = Math.round(w.endMs + chunk.startMs)
					const boundedStart = Math.min(chunkMaxMs, Math.max(chunkMinMs, rawStart))
					const startMs = Math.min(chunkMaxMs, Math.max(prevEndMs, boundedStart))
					const endMs = Math.min(chunkMaxMs, Math.max(startMs, rawEnd))
					if (startMs !== rawStart || endMs !== rawEnd) {
						anyRepaired = true
					}
					mergedWords.push({ unit: w.unit, startMs, endMs })
				}
			}

			const unitCount = mergedWords.length
			const healthScore = Number(
				Math.max(0, 1 - (totalZero + totalClamped) / Math.max(1, 2 * unitCount)).toFixed(4),
			)
			const meta: AlignmentMeta = {
				source: 'qwen3_fa_80ms',
				model: modelUsed,
				resolutionMs,
				zeroDurationCount: totalZero,
				clampedCount: totalClamped,
				monotonicRepaired: anyRepaired,
				healthScore,
				...(isChunked ? { chunked: true } : {}),
				alignedAt: nowIso,
			}

			sample.wordAlignments = mergedWords
			sample.alignmentMeta = meta
			sample.tags.hasWordAlignments = mergedWords.length > 0
			if (!sample.tags.phenomena.includes('qwen3_fa_aligned')) {
				sample.tags.phenomena.push('qwen3_fa_aligned')
			}

			const firstStart = mergedWords[0]?.startMs ?? null
			const lastEnd = mergedWords[mergedWords.length - 1]?.endMs ?? null
			if (healthScore >= 0.6 && firstStart !== null && lastEnd !== null && lastEnd > firstStart) {
				sample.audio.speechOnsetMs = firstStart
				sample.audio.speechOffsetMs = lastEnd
			}

			aligned++
			if (isChunked) chunkedAligned++
			totalAudioMs += parsed.durationMs
			totalDecodeMs += sampleDecodeMs

			if (healthScore < 0.75) {
				lowHealthSamples.push({
					datasetId: bundle.card.datasetId,
					sampleId: sample.sampleId,
					slice: sample.tags.slice,
					language: sample.groundTruth.language,
					healthScore,
					zeroDurationCount: totalZero,
					clampedCount: totalClamped,
					unitCount,
					chunked: isChunked,
				})
			}

			options.onProgress?.({
				datasetId: bundle.card.datasetId,
				sampleId: sample.sampleId,
				completed: i + 1,
				eligible: limitedTasks.length,
				healthScore,
				decodeMs: sampleDecodeMs,
				chunked: isChunked,
			})
		} catch (err) {
			failed++
			failedSamples.push({
				sampleId: sample.sampleId,
				error: err instanceof Error ? err.message : String(err),
			})
		}
	}

	lowHealthSamples.sort((a, b) => a.healthScore - b.healthScore)

	let manifestSha256 = bundle.manifestSha256
	let mfaWordAlignedSamples = bundle.card.mfaWordAlignedSamples

	if (aligned > 0) {
		const manifestRel = bundle.card.manifestFile || 'manifest.jsonl'
		const manifestPath = join(bundle.datasetDir, manifestRel)
		const manifestText = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
		writeFileAtomic(manifestPath, manifestText)
		manifestSha256 = sha256Hex(Buffer.from(manifestText, 'utf8'))
		mfaWordAlignedSamples = samples.filter((s) => s.wordAlignments.length > 0).length

		const updatedCard: DatasetCard = {
			...bundle.card,
			manifestSha256,
			mfaWordAlignedSamples,
			alignerInfo: appendAlignerInfo(bundle.card.alignerInfo, 'Qwen3-ForcedAligner-0.6B (80ms)'),
		}
		writeFileAtomic(
			join(bundle.datasetDir, 'dataset.json'),
			`${JSON.stringify(updatedCard, null, 2)}\n`,
		)

		const slicesFile = updatedCard.slicesIndexFile || 'slices.json'
		const slicesPayload = buildDatasetSlicesIndex(samples)
		writeFileAtomic(
			join(bundle.datasetDir, slicesFile),
			`${JSON.stringify(slicesPayload, null, 2)}\n`,
		)

		const catalogPath = join(owningRoot, 'catalog.json')
		if (existsSync(catalogPath)) {
			const catalog = loadDatasetCatalog(owningRoot)
			const updatedCatalog: DatasetCatalog = {
				...catalog,
				updatedAt: nowIso,
				datasets: catalog.datasets.map((entry) =>
					entry.datasetId === updatedCard.datasetId
						? {
								...entry,
								manifestSha256,
								mfaWordAlignedSamples,
							}
						: entry,
				),
			}
			writeFileAtomic(catalogPath, `${JSON.stringify(updatedCatalog, null, 2)}\n`)
		}

		if (options.evalDb) {
			options.evalDb.upsertDataset(updatedCard, manifestPath, samples)
		}
	}

	return {
		datasetId: bundle.card.datasetId,
		totalSamples: samples.length,
		speechSamples: bundle.card.speechSampleCount,
		aligned,
		chunkedAligned,
		preservedMfaGold,
		skippedAlreadyAligned,
		skippedNonSpeech,
		skippedUnsupportedLang,
		skippedEmptyUnits,
		failed,
		failedSamples,
		lowHealthSamples,
		totalAudioMs,
		totalDecodeMs: Number(totalDecodeMs.toFixed(1)),
		dryRun: false,
		manifestSha256,
		mfaWordAlignedSamples,
	}
}
