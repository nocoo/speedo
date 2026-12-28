import {
	buildCanonicalVocabPayload,
	type DimensionStatus,
	type EvalDimensionId,
	type ManifestSample,
	type RuleMerDimensionDetails,
	type RunDimensionRecord,
	type SampleScoreRecord,
	type SemMerDimensionDetails,
	type SliceAggregateRecord,
	type SuiteGlossaryEntry,
	VOCAB_NONE_ID,
	type VocabKind,
} from '@speedo/shared'

import { sha256Hex } from '../dataset/loader.ts'
import { NORMALIZER_VERSION } from './normalizer.ts'
import { SEMANTIC_JUDGE_PROMPT_VERSION } from './semantic.ts'

export function computeVocabId(
	kind: VocabKind,
	datasetId: string | null,
	contentSha256: string,
): string {
	if (kind === 'none' || !contentSha256 || contentSha256 === VOCAB_NONE_ID) {
		return VOCAB_NONE_ID
	}
	if (kind === 'suite_glossary' && datasetId) {
		return `glos:${datasetId}:${contentSha256}`
	}
	if (kind === 'suite_glossary_plus_custom' && datasetId) {
		return `mix:${datasetId}:${contentSha256}`
	}
	return `custom:${contentSha256}`
}

export function buildVocabSnapshotHash(
	rawTerms: readonly string[],
	entries?: readonly SuiteGlossaryEntry[] | null,
): { terms: string[]; hasLangBuckets: boolean; contentSha256: string } {
	const { terms, hasLangBuckets, canonicalJson } = buildCanonicalVocabPayload(rawTerms, entries)
	if (terms.length === 0) {
		return { terms: [], hasLangBuckets: false, contentSha256: VOCAB_NONE_ID }
	}
	return {
		terms,
		hasLangBuckets,
		contentSha256: sha256Hex(canonicalJson),
	}
}

function groupScoresBySlice(
	sampleScores: readonly SampleScoreRecord[],
	samplesById: ReadonlyMap<string, ManifestSample>,
): Map<string, SampleScoreRecord[]> {
	const sliceGroups = new Map<string, SampleScoreRecord[]>()
	const pushGroup = (key: string, score: SampleScoreRecord) => {
		const list = sliceGroups.get(key)
		if (list) list.push(score)
		else sliceGroups.set(key, [score])
	}

	for (const score of sampleScores) {
		const meta = samplesById.get(score.sampleId)
		if (!meta) continue
		pushGroup('ALL', score)
		pushGroup(`tier:${meta.tier}`, score)
		pushGroup(`slice:${meta.tags.slice}`, score)
		pushGroup(`subslice:${meta.tags.subslice}`, score)
		pushGroup(`lang:${meta.groundTruth.language}`, score)
	}
	return sliceGroups
}

function computeRuleMerSlice(
	runId: string,
	sliceKey: string,
	scores: readonly SampleScoreRecord[],
	samplesById: ReadonlyMap<string, ManifestSample>,
	normalizerVersion: string,
	computedAt: string,
): RunDimensionRecord {
	let speechCount = 0
	let evaluatedCount = 0
	let sumS = 0
	let sumD = 0
	let sumI = 0
	let sumN = 0
	let tradSimpDiffSum = 0
	let foldedWeightedErr = 0
	let foldedWeightedN = 0

	for (const s of scores) {
		const meta = samplesById.get(s.sampleId)
		if (meta?.groundTruth.isNonSpeechFixture) continue
		speechCount++
		if (s.callStatus === 'timeout' || s.callStatus === 'error') continue
		if (s.normN !== null && s.normN > 0) {
			evaluatedCount++
			sumS += s.normS ?? 0
			sumD += s.normD ?? 0
			sumI += s.normI ?? 0
			sumN += s.normN
			const ext = s.extMetrics
			if (ext?.tradSimpDiffCount && ext.tradSimpDiffCount > 0) {
				tradSimpDiffSum += ext.tradSimpDiffCount
			}
			if (ext?.scriptFoldedErrorRate !== undefined && ext.scriptFoldedErrorRate !== null) {
				foldedWeightedErr += ext.scriptFoldedErrorRate * s.normN
				foldedWeightedN += s.normN
			}
		}
	}

	const normMer = sumN > 0 ? (sumS + sumD + sumI) / sumN : null
	const status: DimensionStatus =
		normMer !== null ? 'computed' : speechCount === 0 ? 'not_applicable' : 'failed'

	const details: RuleMerDimensionDetails = {
		subRate: sumN > 0 ? sumS / sumN : null,
		delRate: sumN > 0 ? sumD / sumN : null,
		insRate: sumN > 0 ? sumI / sumN : null,
		sumS,
		sumD,
		sumI,
		sumN,
		...(foldedWeightedN > 0
			? { scriptFoldedMer: Number((foldedWeightedErr / foldedWeightedN).toFixed(6)) }
			: {}),
		...(tradSimpDiffSum > 0 ? { tradSimpDiffCount: tradSimpDiffSum } : {}),
	}

	return {
		runId,
		dimensionId: 'rule_mer',
		sliceKey,
		status,
		value: normMer !== null ? Number(normMer.toFixed(6)) : null,
		evaluatorVersion: normalizerVersion,
		evaluatedCount,
		eligibleCount: speechCount,
		details: details as unknown as Record<string, unknown>,
		computedAt,
	}
}

function computeSemMerSlice(
	runId: string,
	sliceKey: string,
	scores: readonly SampleScoreRecord[],
	samplesById: ReadonlyMap<string, ManifestSample>,
	promptVersion: string,
	judgeModel: string | null,
	computedAt: string,
): RunDimensionRecord {
	let eligibleCount = 0
	let judgedCount = 0
	let textWeightedErrSum = 0
	let arbWeightedErrSum = 0
	let weightedNSum = 0
	let criticalCount = 0
	let waivedCount = 0
	let nonzeroJudged = 0
	let dirtyGtCount = 0
	let arbAnyCount = 0
	let arbOverriddenCount = 0
	let arbConfirmedDirtyGtCount = 0

	for (const s of scores) {
		const meta = samplesById.get(s.sampleId)
		const isNonSpeech = meta?.groundTruth.isNonSpeechFixture ?? false
		if (s.callStatus === 'timeout' || s.callStatus === 'error') continue

		const ext = s.extMetrics
		if (ext?.audioArbOutcome) {
			arbAnyCount++
			if (ext.audioArbOverrodeSemantic) arbOverriddenCount++
			if (
				ext.audioArbOutcome === 'gt_defective_hyp_faithful' ||
				ext.audioArbOutcome === 'gt_defective_contains_speech'
			) {
				arbConfirmedDirtyGtCount++
			}
		}

		if (isNonSpeech) continue
		if (s.normN === null || s.normN <= 0) continue
		eligibleCount++

		if (
			ext?.semanticJudgeSeverity !== undefined &&
			ext.semanticJudgeSeverity !== null &&
			ext.semErrorRate !== undefined &&
			ext.semErrorRate !== null
		) {
			judgedCount++
			const effectiveErr = ext.semErrorRate
			const pureTextErr =
				ext.textSemErrorRate !== undefined && ext.textSemErrorRate !== null
					? ext.textSemErrorRate
					: effectiveErr
			arbWeightedErrSum += effectiveErr * s.normN
			textWeightedErrSum += pureTextErr * s.normN
			weightedNSum += s.normN

			if (ext.semanticJudgeSeverity === 'critical') criticalCount++
			if ((s.normErrorRate ?? 0) > 0) {
				nonzeroJudged++
				if (ext.semanticJudgeSeverity === 'equivalent') waivedCount++
			}
			if (ext.suspectedDirtyGt) dirtyGtCount++
		}
	}

	const complete = eligibleCount > 0 && judgedCount === eligibleCount && weightedNSum > 0
	const semMerText = complete ? Number((textWeightedErrSum / weightedNSum).toFixed(6)) : null
	const arbSemMer =
		complete && (arbAnyCount > 0 || arbOverriddenCount > 0)
			? Number((arbWeightedErrSum / weightedNSum).toFixed(6))
			: null
	const effectiveValue = arbSemMer ?? semMerText

	const status: DimensionStatus = complete
		? 'computed'
		: eligibleCount === 0
			? 'not_applicable'
			: 'pending'

	const details: SemMerDimensionDetails = {
		semMerText,
		arbSemMer,
		...(arbOverriddenCount > 0 ? { arbOverriddenCount } : {}),
		...(arbConfirmedDirtyGtCount > 0 ? { arbConfirmedDirtyGtCount } : {}),
		criticalErrorRate: complete ? Number((criticalCount / eligibleCount).toFixed(6)) : null,
		semanticWaivedRate: complete
			? nonzeroJudged > 0
				? Number((waivedCount / nonzeroJudged).toFixed(6))
				: 0
			: null,
		suspectedDirtyGtCount: dirtyGtCount,
		judgeModel,
		promptVersion,
		...(complete ? { weightedErrSum: arbWeightedErrSum, weightedNSum } : {}),
	}

	return {
		runId,
		dimensionId: 'sem_mer',
		sliceKey,
		status,
		value: effectiveValue,
		evaluatorVersion: judgeModel ? `${promptVersion}@${judgeModel}` : promptVersion,
		evaluatedCount: judgedCount,
		eligibleCount,
		details: details as unknown as Record<string, unknown>,
		computedAt,
	}
}

export function computeRunDimensions(params: {
	runId: string
	sampleScores: readonly SampleScoreRecord[]
	samplesById: ReadonlyMap<string, ManifestSample>
	dimensions?: readonly EvalDimensionId[]
	normalizerVersion?: string
	semanticPromptVersion?: string
	judgeModel?: string | null
	computedAt?: string
}): RunDimensionRecord[] {
	const targetDims = params.dimensions ?? (['rule_mer', 'sem_mer'] as const)
	const normalizerVersion = params.normalizerVersion ?? NORMALIZER_VERSION
	const promptVersion = params.semanticPromptVersion ?? SEMANTIC_JUDGE_PROMPT_VERSION
	const judgeModel = params.judgeModel ?? null
	const computedAt = params.computedAt ?? new Date().toISOString()

	const sliceGroups = groupScoresBySlice(params.sampleScores, params.samplesById)
	const sortedKeys = [...sliceGroups.keys()].sort((a, b) => {
		if (a === 'ALL') return -1
		if (b === 'ALL') return 1
		return a.localeCompare(b)
	})

	const out: RunDimensionRecord[] = []
	for (const dimId of targetDims) {
		for (const sliceKey of sortedKeys) {
			const groupScores = sliceGroups.get(sliceKey) ?? []
			if (dimId === 'rule_mer') {
				out.push(
					computeRuleMerSlice(
						params.runId,
						sliceKey,
						groupScores,
						params.samplesById,
						normalizerVersion,
						computedAt,
					),
				)
			} else if (dimId === 'sem_mer') {
				out.push(
					computeSemMerSlice(
						params.runId,
						sliceKey,
						groupScores,
						params.samplesById,
						promptVersion,
						judgeModel,
						computedAt,
					),
				)
			}
		}
	}
	return out
}

export function computeRunDimensionsFromAggregates(params: {
	runId: string
	sliceAggregates: readonly SliceAggregateRecord[]
	normalizerVersion?: string
	semanticPromptVersion?: string
	judgeModel?: string | null
	computedAt?: string
	/** Optional pure-text Sem MER override per sliceKey when audio arbitration modified semMer */
	pureTextSemMerBySlice?: ReadonlyMap<string, number | null>
}): RunDimensionRecord[] {
	const normalizerVersion = params.normalizerVersion ?? NORMALIZER_VERSION
	const defaultPrompt = params.semanticPromptVersion ?? SEMANTIC_JUDGE_PROMPT_VERSION
	const judgeModel = params.judgeModel ?? null
	const computedAt = params.computedAt ?? new Date().toISOString()
	const out: RunDimensionRecord[] = []

	for (const agg of params.sliceAggregates) {
		const ruleStatus: DimensionStatus =
			agg.normMer !== null && Number.isFinite(agg.normMer)
				? 'computed'
				: agg.speechSampleCount === 0
					? 'not_applicable'
					: 'failed'
		const ruleDetails: RuleMerDimensionDetails = {
			subRate: agg.subRate,
			delRate: agg.delRate,
			insRate: agg.insRate,
			...(agg.extMetrics?.scriptFoldedMer !== undefined
				? { scriptFoldedMer: agg.extMetrics.scriptFoldedMer }
				: {}),
			...(agg.extMetrics?.tradSimpDiffCount
				? { tradSimpDiffCount: agg.extMetrics.tradSimpDiffCount }
				: {}),
		}
		out.push({
			runId: params.runId,
			dimensionId: 'rule_mer',
			sliceKey: agg.sliceKey,
			status: ruleStatus,
			value: agg.normMer !== null ? Number(agg.normMer.toFixed(6)) : null,
			evaluatorVersion: normalizerVersion,
			evaluatedCount: agg.speechSampleCount,
			eligibleCount: agg.speechSampleCount,
			details: ruleDetails as unknown as Record<string, unknown>,
			computedAt,
		})

		const ext = agg.extMetrics
		const hasSem = ext?.semMer !== undefined && ext.semMer !== null && Number.isFinite(ext.semMer)
		const semEligible = ext?.semanticTotalCount ?? agg.speechSampleCount
		const semEvaluated = ext?.semanticJudgedCount ?? (hasSem ? semEligible : 0)
		const semStatus: DimensionStatus = hasSem
			? 'computed'
			: agg.speechSampleCount === 0 || agg.normMer === null
				? 'not_applicable'
				: 'pending'
		const hasAudioArb = (ext?.audioArbitratedCount ?? 0) > 0 || (ext?.audioArbWaivedCount ?? 0) > 0
		const promptVer = ext?.semanticJudgeVersion ?? defaultPrompt
		const effectiveSem = hasSem ? Number((ext?.semMer as number).toFixed(6)) : null
		const pureTextSem = hasSem
			? (params.pureTextSemMerBySlice?.get(agg.sliceKey) ?? effectiveSem)
			: null
		const semDetails: SemMerDimensionDetails = {
			semMerText: pureTextSem,
			arbSemMer: hasSem && hasAudioArb ? effectiveSem : null,
			...(ext?.audioArbWaivedCount ? { arbOverriddenCount: ext.audioArbWaivedCount } : {}),
			...(ext?.audioArbConfirmedDirtyGtCount
				? { arbConfirmedDirtyGtCount: ext.audioArbConfirmedDirtyGtCount }
				: {}),
			criticalErrorRate: ext?.criticalErrorRate ?? null,
			semanticWaivedRate: ext?.semanticWaivedRate ?? null,
			suspectedDirtyGtCount: ext?.suspectedDirtyGtCount ?? 0,
			judgeModel,
			promptVersion: promptVer,
		}
		out.push({
			runId: params.runId,
			dimensionId: 'sem_mer',
			sliceKey: agg.sliceKey,
			status: semStatus,
			value: effectiveSem,
			evaluatorVersion: judgeModel ? `${promptVer}@${judgeModel}` : promptVer,
			evaluatedCount: semEvaluated,
			eligibleCount: semEligible,
			details: semDetails as unknown as Record<string, unknown>,
			computedAt,
		})
	}

	return out
}
