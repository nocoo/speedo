import {
	buildDimensionsFromSliceAggregate,
	classifyRunHealth,
	computeWeightedUmer,
	DEFAULT_UMER_WEIGHT_CONFIG,
	type EvalRunRecord,
	extractModelParams,
	type ModelParamsSummary,
	type RunDimensionRecord,
	type RunHealthStatus,
	type RunSummaryItem,
	type SemMerDimensionDetails,
	type UmerWeightConfig,
	VOCAB_NONE_ID,
	type VocabVersionRecord,
	type WeightedUmerResult,
} from '@speedo/shared'

export type VocabAxisMode = 'baseline' | 'active_latest' | 'any_vocab' | 'pinned' | 'all'

export interface EvaluatedRunUmer {
	umer: WeightedUmerResult
	ruleMer: number | null
	semMer: number | null
	semMerText: number | null
	arbSemMer: number | null
	usedAudioArb: boolean
	health: RunHealthStatus
}

export function resolveRunDimensions(
	item: Pick<RunSummaryItem, 'run' | 'overall' | 'dimensions'>,
): Record<string, RunDimensionRecord> {
	if (item.dimensions && Object.keys(item.dimensions).length > 0) {
		return item.dimensions
	}
	return buildDimensionsFromSliceAggregate(
		item.overall,
		item.run.normalizerVersion,
		item.run.scoredAt ?? item.run.completedAt ?? '',
	)
}

export function evaluateRunUmer(
	item: Pick<RunSummaryItem, 'run' | 'overall' | 'dimensions'>,
	config: UmerWeightConfig = DEFAULT_UMER_WEIGHT_CONFIG,
	datasetSampleCount?: number | null,
): EvaluatedRunUmer {
	const dims = resolveRunDimensions(item)
	const umer = computeWeightedUmer(dims, config)
	const ruleDim = dims.rule_mer
	const semDim = dims.sem_mer
	const semDetails = semDim?.details as Partial<SemMerDimensionDetails> | undefined
	const ruleMer =
		ruleDim?.status === 'computed' && typeof ruleDim.value === 'number' ? ruleDim.value : null
	const semMerText =
		semDim?.status === 'computed' && typeof semDetails?.semMerText === 'number'
			? semDetails.semMerText
			: semDim?.status === 'computed' && typeof semDim.value === 'number'
				? semDim.value
				: null
	const arbSemMer =
		semDim?.status === 'computed' && typeof semDetails?.arbSemMer === 'number'
			? semDetails.arbSemMer
			: null
	const usedAudioArb = umer.appliedTerms.some(
		(term) => term.dimensionId === 'sem_mer' && term.usedAudioArb === true,
	)
	const semMer = usedAudioArb && arbSemMer !== null ? arbSemMer : semMerText
	const health = classifyRunHealth(item.run, item.overall, datasetSampleCount)

	return {
		umer,
		ruleMer,
		semMer,
		semMerText,
		arbSemMer,
		usedAudioArb,
		health,
	}
}

export function resolvePrimaryMerForConfig(
	item: Pick<RunSummaryItem, 'run' | 'overall' | 'dimensions'>,
	umerConfig?: UmerWeightConfig | null,
): {
	value: number | null
	provisionalEstimate: number | null
	status: WeightedUmerResult['status']
	missingDimensions: string[]
	ruleMer: number | null
	semMer: number | null
	usedAudioArb: boolean
} {
	const effectiveConfig: UmerWeightConfig = umerConfig ?? {
		...DEFAULT_UMER_WEIGHT_CONFIG,
		missingPolicy: 'provisional',
	}
	const evaluated = evaluateRunUmer(item, effectiveConfig)
	return {
		value: evaluated.umer.value,
		provisionalEstimate: evaluated.umer.provisionalEstimate,
		status: evaluated.umer.status,
		missingDimensions: evaluated.umer.missingDimensions,
		ruleMer: evaluated.ruleMer,
		semMer: evaluated.semMer,
		usedAudioArb: evaluated.usedAudioArb,
	}
}

export function getRunModelParamsInfo(
	run: Pick<EvalRunRecord, 'invokeConfig' | 'mode' | 'modelParamsKey'>,
): ModelParamsSummary {
	return extractModelParams(run.invokeConfig, run.mode)
}

export function matchesParamVariantFilter(
	run: Pick<EvalRunRecord, 'invokeConfig' | 'mode' | 'modelParamsKey'>,
	includeParamVariants: boolean,
): boolean {
	if (includeParamVariants) return true
	return getRunModelParamsInfo(run).isDefault
}

export function buildActiveVocabMap(
	vocabVersions?: readonly VocabVersionRecord[] | null,
): Map<string, VocabVersionRecord> {
	const map = new Map<string, VocabVersionRecord>()
	for (const v of vocabVersions ?? []) {
		if (v.datasetId && v.isActive && v.kind === 'suite_glossary') {
			map.set(v.datasetId, v)
		}
	}
	return map
}

export function matchesVocabAxis(
	item: Pick<RunSummaryItem, 'run' | 'vocab'>,
	mode: VocabAxisMode | undefined,
	activeVocabByDataset?: ReadonlyMap<string, VocabVersionRecord>,
	pinnedVocabId?: string | null,
): boolean {
	if (!mode || mode === 'all') return true
	const vocabId = item.run.vocabId ?? item.vocab?.vocabId ?? null
	const hasVocab =
		vocabId !== null
			? vocabId !== VOCAB_NONE_ID
			: Boolean(item.run.invokeConfig?.hotwords && item.run.invokeConfig.hotwords.length > 0)
	if (mode === 'baseline') return !hasVocab
	if (mode === 'any_vocab') return hasVocab
	if (mode === 'pinned') {
		if (!pinnedVocabId) return true
		if (pinnedVocabId === VOCAB_NONE_ID) return !hasVocab
		return vocabId === pinnedVocabId
	}
	// active_latest
	if (!hasVocab) return false
	if (item.vocab?.isActive) return true
	const active = activeVocabByDataset?.get(item.run.datasetId)
	if (active && vocabId) return vocabId === active.vocabId
	return item.run.invokeConfig?.hotwordSource === 'suite_glossary'
}

export function normalizeRuleSemWeights(rulePct: number): {
	rule_mer: number
	sem_mer: number
} {
	const clamped = Math.max(0, Math.min(100, Math.round(rulePct)))
	return {
		rule_mer: Number((clamped / 100).toFixed(2)),
		sem_mer: Number(((100 - clamped) / 100).toFixed(2)),
	}
}

export function formatUmerWeightSummary(config: UmerWeightConfig): string {
	const r = Math.max(0, config.weights.rule_mer ?? 0)
	const s = Math.max(0, config.weights.sem_mer ?? 0)
	const total = r + s
	if (total <= 0) return '0 / 0'
	const rPct = Math.round((r / total) * 100)
	const sPct = 100 - rPct
	return `${rPct}/${sPct}`
}

export interface VocabTermDiff {
	added: string[]
	removed: string[]
	unchangedCount: number
}

export function computeVocabVersionDiff(
	targetTerms: readonly string[],
	baselineTerms: readonly string[],
): VocabTermDiff {
	const baseMap = new Map<string, string>()
	for (const t of baselineTerms) {
		const clean = t.trim()
		if (clean) baseMap.set(clean.toLowerCase(), clean)
	}
	const targetMap = new Map<string, string>()
	for (const t of targetTerms) {
		const clean = t.trim()
		if (clean) targetMap.set(clean.toLowerCase(), clean)
	}
	const added: string[] = []
	const removed: string[] = []
	let unchangedCount = 0
	for (const [key, term] of targetMap.entries()) {
		if (baseMap.has(key)) unchangedCount++
		else added.push(term)
	}
	for (const [key, term] of baseMap.entries()) {
		if (!targetMap.has(key)) removed.push(term)
	}
	return { added, removed, unchangedCount }
}

export interface SuiteVocabHistoryItem {
	vocab: VocabVersionRecord
	runCount: number
	modelCount: number
	diffVsActive: VocabTermDiff | null
}

export function buildSuiteVocabHistory(
	datasetId: string,
	allVocabs: readonly VocabVersionRecord[],
	runs: readonly RunSummaryItem[],
): SuiteVocabHistoryItem[] {
	const suiteVocabs = allVocabs
		.filter((v) => v.datasetId === datasetId && v.kind === 'suite_glossary')
		.sort((a, b) => {
			if (a.isActive !== b.isActive) return a.isActive ? -1 : 1
			return b.createdAt.localeCompare(a.createdAt)
		})
	const active = suiteVocabs.find((v) => v.isActive) ?? null
	const suiteRuns = runs.filter((r) => r.run.datasetId === datasetId)

	return suiteVocabs.map((vocab) => {
		const matchingRuns = suiteRuns.filter((r) => r.run.vocabId === vocab.vocabId)
		const models = new Set(matchingRuns.map((r) => r.run.providerId))
		const diffVsActive =
			active && active.vocabId !== vocab.vocabId
				? computeVocabVersionDiff(active.terms, vocab.terms)
				: null
		return {
			vocab,
			runCount: matchingRuns.length,
			modelCount: models.size,
			diffVsActive,
		}
	})
}
