import type { SuiteGlossaryEntry } from './dataset.ts'
import type { EvalInvokeConfig, EvalMode } from './provider.ts'
import type { EvalRunRecord } from './run.ts'
import type { SliceAggregateRecord } from './scoring.ts'

export const VOCAB_NONE_ID = 'none'

export type VocabKind = 'none' | 'suite_glossary' | 'custom' | 'suite_glossary_plus_custom'
export type VocabProvenance = 'none' | 'exact' | 'legacy_flat'

export interface VocabVersionRecord {
	vocabId: string
	datasetId: string | null
	kind: VocabKind
	versionLabel: string
	contentSha256: string
	termCount: number
	hasLangBuckets: boolean
	terms: string[]
	entries?: SuiteGlossaryEntry[]
	source: 'none' | 'manual' | 'ai' | 'legacy_inferred'
	modelUsed: string
	summary: string
	isActive: boolean
	createdAt: string
}

export type EvalDimensionId = 'rule_mer' | 'sem_mer'
export type DimensionStatus = 'computed' | 'pending' | 'not_applicable' | 'stale' | 'failed'

export interface RuleMerDimensionDetails {
	subRate: number | null
	delRate: number | null
	insRate: number | null
	sumS?: number
	sumD?: number
	sumI?: number
	sumN?: number
	scriptFoldedMer?: number | null
	tradSimpDiffCount?: number | null
}

export interface SemMerDimensionDetails {
	semMerText: number | null
	arbSemMer: number | null
	arbOverriddenCount?: number
	arbConfirmedDirtyGtCount?: number
	criticalErrorRate: number | null
	semanticWaivedRate: number | null
	suspectedDirtyGtCount: number
	judgeModel?: string | null
	promptVersion?: string | null
	weightedErrSum?: number
	weightedNSum?: number
}

export interface RunDimensionRecord {
	runId: string
	dimensionId: string
	sliceKey: string
	status: DimensionStatus
	value: number | null
	evaluatorVersion: string
	evaluatedCount: number
	eligibleCount: number
	details: Record<string, unknown>
	computedAt: string
}

export type UmerAudioArbMode = 'prefer_available' | 'text_only'
export type UmerMissingPolicy = 'strict' | 'provisional'

export interface UmerWeightConfig {
	id: string
	label: string
	weights: Record<string, number>
	audioArbMode: UmerAudioArbMode
	missingPolicy?: UmerMissingPolicy
}

export interface WeightedUmerTerm {
	dimensionId: string
	weight: number
	normalizedWeight: number
	value: number
	usedAudioArb?: boolean
}

export interface WeightedUmerResult {
	value: number | null
	provisionalEstimate: number | null
	accuracyPct: number | null
	status: 'complete' | 'missing_dimension' | 'unmeasured'
	missingDimensions: string[]
	appliedTerms: WeightedUmerTerm[]
}

export const UMER_WEIGHT_PRESETS: readonly UmerWeightConfig[] = [
	{
		id: 'standard_40_60',
		label: 'UMER (40% Rule + 60% Sem)',
		weights: { rule_mer: 0.4, sem_mer: 0.6 },
		audioArbMode: 'prefer_available',
		missingPolicy: 'strict',
	},
	{
		id: 'text_only_40_60',
		label: 'UMER Text-Only (40/60)',
		weights: { rule_mer: 0.4, sem_mer: 0.6 },
		audioArbMode: 'text_only',
		missingPolicy: 'strict',
	},
	{
		id: 'literal_100_0',
		label: 'Rule MER (100% Rule)',
		weights: { rule_mer: 1.0 },
		audioArbMode: 'text_only',
		missingPolicy: 'strict',
	},
	{
		id: 'semantic_20_80',
		label: 'Semantic-First (20/80)',
		weights: { rule_mer: 0.2, sem_mer: 0.8 },
		audioArbMode: 'prefer_available',
		missingPolicy: 'strict',
	},
	{
		id: 'pure_sem_0_100',
		label: 'Sem MER (100% Sem)',
		weights: { sem_mer: 1.0 },
		audioArbMode: 'prefer_available',
		missingPolicy: 'strict',
	},
]

export const DEFAULT_UMER_WEIGHT_CONFIG: UmerWeightConfig =
	UMER_WEIGHT_PRESETS[0] as UmerWeightConfig

export interface ModelParamsSummary {
	key: string
	params: Record<string, string | number | boolean>
	isDefault: boolean
	label: string
}

/** Hardware / runner provenance keys in invokeConfig.extraParams that are NOT behavioral model overrides. */
const INFRA_EXTRA_PARAM_KEYS = new Set([
	'backend',
	'dtype',
	'gpu',
	'gpuWorkers',
	'device',
	'runtime',
	'colabHost',
	'host',
])

export function extractModelParams(
	invokeConfig?: EvalInvokeConfig | null,
	mode?: EvalMode,
): ModelParamsSummary {
	const params: Record<string, string | number | boolean> = {}
	const tokens: string[] = []
	const labels: string[] = []

	if (invokeConfig?.transcribeStyle) {
		params.transcribeStyle = invokeConfig.transcribeStyle
		tokens.push(`style=${invokeConfig.transcribeStyle}`)
		labels.push(invokeConfig.transcribeStyle === 'clean' ? 'Clean' : 'Verbatim')
	}
	if (invokeConfig?.enableItn !== undefined) {
		params.enableItn = invokeConfig.enableItn
		tokens.push(`itn=${String(invokeConfig.enableItn)}`)
		labels.push(invokeConfig.enableItn ? 'ITN On' : 'ITN Off')
	}
	// server_vad is the standard default for streaming; only surface non-default VAD overrides.
	if (mode === 'streaming' && invokeConfig?.vadMode && invokeConfig.vadMode !== 'server_vad') {
		params.vadMode = invokeConfig.vadMode
		tokens.push(`vad=${invokeConfig.vadMode}`)
		labels.push(invokeConfig.vadMode === 'client_rms' ? 'Client RMS' : invokeConfig.vadMode)
	}
	if (mode === 'streaming' && invokeConfig?.chunkMs !== undefined && invokeConfig.chunkMs !== 100) {
		params.chunkMs = invokeConfig.chunkMs
		tokens.push(`chunk=${invokeConfig.chunkMs}ms`)
		labels.push(`${invokeConfig.chunkMs}ms`)
	}
	if (invokeConfig?.forceSampleLocale) {
		params.forceSampleLocale = true
		tokens.push('locale=force')
		labels.push('Force Locale')
	} else if (invokeConfig?.language?.trim()) {
		const lang = invokeConfig.language.trim()
		params.language = lang
		tokens.push(`lang=${lang}`)
		labels.push(`Lang:${lang}`)
	}
	if (invokeConfig?.extraParams) {
		const keys = Object.keys(invokeConfig.extraParams).sort()
		for (const k of keys) {
			if (INFRA_EXTRA_PARAM_KEYS.has(k)) continue
			const val = invokeConfig.extraParams[k]
			if (val === undefined) continue
			params[`extra.${k}`] = val
			tokens.push(`${k}=${String(val)}`)
			labels.push(`${k}=${String(val)}`)
		}
	}

	if (tokens.length === 0) {
		return { key: 'default', params: {}, isDefault: true, label: 'Default' }
	}
	return {
		key: tokens.sort().join(','),
		params,
		isDefault: false,
		label: labels.join(' · '),
	}
}

export function cleanOrderedVocabTerms(rawTerms: readonly string[]): string[] {
	const seen = new Set<string>()
	const out: string[] = []
	for (const raw of rawTerms) {
		if (typeof raw !== 'string') continue
		const clean = raw.trim().replace(/\s+/g, ' ')
		if (!clean || clean.length > 64) continue
		const lower = clean.toLowerCase()
		if (seen.has(lower)) continue
		seen.add(lower)
		out.push(clean)
	}
	return out
}

function canonicalizeLangTag(raw: string): string {
	const cleaned = raw.trim().toLowerCase().replace(/_/g, '-')
	if (!cleaned || cleaned === 'none') return ''
	if (cleaned === 'all' || cleaned === 'common' || cleaned === 'shared' || cleaned === '*') {
		return 'all'
	}
	if (
		cleaned === 'zh-tw' ||
		cleaned === 'zh-hk' ||
		cleaned === 'zh-mo' ||
		cleaned === 'zh-hant' ||
		cleaned === 'hant'
	) {
		return 'zh-hant'
	}
	if (
		cleaned === 'zh-cn' ||
		cleaned === 'zh-sg' ||
		cleaned === 'zh-hans' ||
		cleaned === 'hans' ||
		cleaned === 'zh'
	) {
		return 'zh-hans'
	}
	if (cleaned === 'yue' || cleaned === 'zh-yue') return 'yue'
	if (cleaned === 'multi' || cleaned === 'auto' || cleaned === 'unknown') return 'multi'
	const parts = cleaned.split('-').filter(Boolean)
	if (parts.length >= 2 && (parts[1] === 'en' || parts[parts.length - 1] === 'en')) {
		return cleaned
	}
	return parts[0] ?? ''
}

export function buildCanonicalVocabPayload(
	rawTerms: readonly string[],
	entries?: readonly SuiteGlossaryEntry[] | null,
): { terms: string[]; hasLangBuckets: boolean; canonicalJson: string } {
	const terms = cleanOrderedVocabTerms(rawTerms)
	const hasLangBuckets = Boolean(entries?.some((e) => Boolean(e.lang?.trim())))
	let langBuckets: string[][] | null = null
	if (hasLangBuckets && entries) {
		const map = new Map<string, Set<string>>()
		for (const entry of entries) {
			const clean = entry.term?.trim().replace(/\s+/g, ' ').toLowerCase()
			if (!clean) continue
			const set = map.get(clean) ?? new Set<string>()
			if (!entry.lang?.trim()) {
				set.add('all')
			} else {
				for (const part of entry.lang.split(',')) {
					const norm = canonicalizeLangTag(part)
					if (norm) set.add(norm)
				}
			}
			map.set(clean, set)
		}
		langBuckets = terms.map((t) => {
			const set = map.get(t.toLowerCase())
			return set && set.size > 0 ? [...set].sort() : ['all']
		})
	}
	const canonicalJson = JSON.stringify({
		schema: 'vocab-v1',
		terms,
		langBuckets,
	})
	return { terms, hasLangBuckets, canonicalJson }
}

function resolveDimensionNumericValue(
	dim: RunDimensionRecord,
	audioArbMode: UmerAudioArbMode,
): { value: number | null; usedAudioArb: boolean } {
	if (dim.status !== 'computed') {
		return { value: null, usedAudioArb: false }
	}
	if (dim.dimensionId === 'sem_mer') {
		const details = dim.details as Partial<SemMerDimensionDetails>
		const textVal =
			typeof details.semMerText === 'number' && Number.isFinite(details.semMerText)
				? details.semMerText
				: null
		const arbVal =
			typeof details.arbSemMer === 'number' && Number.isFinite(details.arbSemMer)
				? details.arbSemMer
				: null
		if (audioArbMode === 'prefer_available' && arbVal !== null) {
			return { value: arbVal, usedAudioArb: true }
		}
		if (audioArbMode === 'text_only' && textVal !== null) {
			return { value: textVal, usedAudioArb: false }
		}
	}
	const fallback = typeof dim.value === 'number' && Number.isFinite(dim.value) ? dim.value : null
	return { value: fallback, usedAudioArb: false }
}

/**
 * Compute dynamic weighted UMER over independent dimension records.
 * - Error-rate domain is unbounded [0, +∞) (never clipped per term; handles >100% insertion blowups).
 * - Rounding to 6 decimals happens once at the final output; accuracy % clips only for display.
 * - Under 'strict' missingPolicy (default), missing/pending weighted dimensions return value = null
 *   with a separate provisionalEstimate so incomplete runs are never silently ranked as complete.
 */
export function computeWeightedUmer(
	dimensionsById: Readonly<Record<string, RunDimensionRecord | undefined>> | null | undefined,
	config: UmerWeightConfig = DEFAULT_UMER_WEIGHT_CONFIG,
): WeightedUmerResult {
	const missingPolicy: UmerMissingPolicy = config.missingPolicy ?? 'strict'
	const positiveEntries = Object.entries(config.weights).filter(
		([, w]) => typeof w === 'number' && Number.isFinite(w) && w > 0,
	)

	if (positiveEntries.length === 0) {
		return {
			value: null,
			provisionalEstimate: null,
			accuracyPct: null,
			status: 'unmeasured',
			missingDimensions: [],
			appliedTerms: [],
		}
	}

	const available: Array<{
		dimensionId: string
		weight: number
		value: number
		usedAudioArb: boolean
	}> = []
	const missingDimensions: string[] = []

	for (const [dimensionId, weight] of positiveEntries) {
		const rec = dimensionsById?.[dimensionId]
		if (!rec) {
			missingDimensions.push(dimensionId)
			continue
		}
		if (rec.status === 'not_applicable') {
			continue
		}
		const resolved = resolveDimensionNumericValue(rec, config.audioArbMode)
		if (resolved.value === null) {
			missingDimensions.push(dimensionId)
			continue
		}
		available.push({
			dimensionId,
			weight,
			value: resolved.value,
			usedAudioArb: resolved.usedAudioArb,
		})
	}

	const availableWeightSum = available.reduce((acc, item) => acc + item.weight, 0)
	if (available.length === 0 || availableWeightSum <= 0) {
		return {
			value: null,
			provisionalEstimate: null,
			accuracyPct: null,
			status: missingDimensions.length > 0 ? 'missing_dimension' : 'unmeasured',
			missingDimensions,
			appliedTerms: [],
		}
	}

	let weightedSum = 0
	const appliedTerms: WeightedUmerTerm[] = available.map((item) => {
		const normalizedWeight = item.weight / availableWeightSum
		weightedSum += normalizedWeight * item.value
		return {
			dimensionId: item.dimensionId,
			weight: item.weight,
			normalizedWeight: Number(normalizedWeight.toFixed(6)),
			value: item.value,
			...(item.usedAudioArb ? { usedAudioArb: true } : {}),
		}
	})

	const estimate = Number(weightedSum.toFixed(6))
	const complete = missingDimensions.length === 0
	const finalValue = complete || missingPolicy === 'provisional' ? estimate : null
	const accuracyPct =
		finalValue !== null ? Number((Math.max(0, 1 - finalValue) * 100).toFixed(2)) : null

	return {
		value: finalValue,
		provisionalEstimate: estimate,
		accuracyPct,
		status: complete ? 'complete' : 'missing_dimension',
		missingDimensions,
		appliedTerms,
	}
}

export function buildDimensionsFromSliceAggregate(
	agg: SliceAggregateRecord | null | undefined,
	normalizerVersion = 'norm-ts-v3.0.0',
	computedAt = '',
): Record<string, RunDimensionRecord> {
	if (!agg) return {}
	const out: Record<string, RunDimensionRecord> = {}
	const ruleStatus: DimensionStatus =
		agg.normMer !== null && Number.isFinite(agg.normMer)
			? 'computed'
			: agg.speechSampleCount === 0
				? 'not_applicable'
				: 'failed'
	out.rule_mer = {
		runId: agg.runId,
		dimensionId: 'rule_mer',
		sliceKey: agg.sliceKey,
		status: ruleStatus,
		value: agg.normMer,
		evaluatorVersion: normalizerVersion,
		evaluatedCount: agg.speechSampleCount,
		eligibleCount: agg.speechSampleCount,
		details: {
			subRate: agg.subRate,
			delRate: agg.delRate,
			insRate: agg.insRate,
			scriptFoldedMer: agg.extMetrics?.scriptFoldedMer ?? null,
			tradSimpDiffCount: agg.extMetrics?.tradSimpDiffCount ?? null,
		},
		computedAt,
	}

	const ext = agg.extMetrics
	const hasSem = ext?.semMer !== undefined && ext.semMer !== null && Number.isFinite(ext.semMer)
	const semEligible = ext?.semanticTotalCount ?? agg.speechSampleCount
	const semEvaluated = ext?.semanticJudgedCount ?? (hasSem ? semEligible : 0)
	const semStatus: DimensionStatus = hasSem
		? 'computed'
		: agg.speechSampleCount === 0 || agg.normMer === null
			? 'not_applicable'
			: 'pending'
	const hasAudioArb = (ext?.audioArbWaivedCount ?? 0) > 0 || (ext?.audioArbitratedCount ?? 0) > 0
	out.sem_mer = {
		runId: agg.runId,
		dimensionId: 'sem_mer',
		sliceKey: agg.sliceKey,
		status: semStatus,
		value: hasSem ? (ext?.semMer ?? null) : null,
		evaluatorVersion: ext?.semanticJudgeVersion ?? 'sem-judge-v1.0.0',
		evaluatedCount: semEvaluated,
		eligibleCount: semEligible,
		details: {
			semMerText: hasSem ? (ext?.semMer ?? null) : null,
			arbSemMer: hasSem && hasAudioArb ? (ext?.semMer ?? null) : null,
			arbOverriddenCount: ext?.audioArbWaivedCount ?? 0,
			arbConfirmedDirtyGtCount: ext?.audioArbConfirmedDirtyGtCount ?? 0,
			criticalErrorRate: ext?.criticalErrorRate ?? null,
			semanticWaivedRate: ext?.semanticWaivedRate ?? null,
			suspectedDirtyGtCount: ext?.suspectedDirtyGtCount ?? 0,
			promptVersion: ext?.semanticJudgeVersion ?? null,
		},
		computedAt,
	}

	return out
}

export type RunHealthStatus =
	'healthy' | 'has_errors' | 'failed' | 'saturated' | 'partial' | 'running'

export function classifyRunHealth(
	run: Pick<EvalRunRecord, 'status' | 'selectedSampleCount' | 'isFullSuite'>,
	overall: Pick<SliceAggregateRecord, 'failureRate' | 'normMer'> | null | undefined,
	datasetSampleCount?: number | null,
): RunHealthStatus {
	if (run.status === 'running') return 'running'
	if (run.status === 'harness_saturated') return 'saturated'
	if (run.status === 'failed' || run.status === 'aborted') return 'failed'
	if (overall && overall.failureRate >= 0.999) return 'failed'
	const isFull =
		run.isFullSuite !== undefined
			? run.isFullSuite
			: !datasetSampleCount ||
				datasetSampleCount <= 0 ||
				run.selectedSampleCount >= Math.ceil(datasetSampleCount * 0.9)
	if (!isFull) return 'partial'
	if (overall && overall.failureRate > 0) return 'has_errors'
	return 'healthy'
}
