import {
	type AlignmentSource,
	type AlignmentStep,
	type AudioArbitrationOutcome,
	type AuditTag,
	DUAL_RULER_RULE_WEIGHT,
	DUAL_RULER_SEMANTIC_WEIGHT,
	type EvalRunRecord,
	type EvaluatedSampleDetail,
	resolvePrimarySampleMer,
	SEMANTIC_CRITICAL_BONUS_TOKENS,
	SEMANTIC_CRITICAL_FLOOR,
	SEMANTIC_SEVERITY_WEIGHTS,
	type SemanticJudgeSeverity,
	type UmerWeightConfig,
} from '@speedo/shared'

import { computeRevisionLagMs } from './leaderboard-compare.state.ts'
import { buildInteractiveDiffTokens } from './replay-inspector.state.ts'

export type DerivationRegime = 'non_speech' | 'call_failed' | 'empty_speech' | 'speech'

export type SemanticFormulaKind =
	| 'zero_exact'
	| 'waived'
	| 'weighted'
	| 'critical_bonus'
	| 'critical_floor'
	| 'non_speech_pass'
	| 'non_speech_fail'
	| 'empty_speech'
	| 'pending'
	| 'call_failed'

export interface TrackCountSummary {
	s: number
	d: number
	i: number
	n: number
	totalEdits: number
	merPct: number | null
	perEditImpactPp: number | null
	subSharePct: number
	delSharePct: number
	insSharePct: number
}

export interface ErrorContributorItem {
	stepIndex: number
	op: 'sub' | 'del' | 'ins'
	ref?: string
	hyp?: string
	label: string
	impactPp: number | null
	tokenStartMs: number
	tokenEndMs: number
	clipStartMs: number
	clipEndMs: number
	hasPhysicalAlignment: boolean
}

export interface EntityHitItem {
	term: string
	hit: boolean
}

export interface SampleMerDerivation {
	regime: DerivationRegime
	callStatus: EvaluatedSampleDetail['score']['callStatus']
	errorMessage: string | null
	activeTrack: 'normalized' | 'formatted'
	rule: TrackCountSummary & {
		normalizerVersion: string
	}
	formatted: TrackCountSummary & {
		formatGapPp: number | null
		isFormatOnlyDiff: boolean
	}
	semantic: {
		status: 'zero_cost_exact' | 'judged' | 'pending' | 'non_speech' | 'empty_speech' | 'call_failed'
		severity: SemanticJudgeSeverity | null
		weight: number | null
		semMerPct: number | null
		formulaKind: SemanticFormulaKind
		criticalBonusPp: number
		reason: string | null
		suspectedDirtyGt: boolean
	}
	audioArbitration: {
		arbitrated: boolean
		eligible: boolean
		model: string | null
		outcome: AudioArbitrationOutcome | null
		overrodeSemantic: boolean
		hypFaithfulness: number | null
		dirtyGtProbPct: number | null
		hallucinationProbPct: number | null
		audioSeverity: SemanticJudgeSeverity | null
		audioSeverityProbPct: number | null
		severityProbs: Record<SemanticJudgeSeverity, number> | null
		originalTextSeverity: SemanticJudgeSeverity | null
		originalTextSemMerPct: number | null
	}
	unified: {
		primaryMerPct: number | null
		accuracyPct: number | null
		ruleWeightPct: number
		semWeightPct: number
		ruleContributionPct: number | null
		semContributionPct: number | null
		semanticDeltaPp: number | null
		usesFallbackRuleOnly: boolean
	}
	activeTrackSummary: {
		track: 'normalized' | 'formatted'
		s: number
		d: number
		i: number
		n: number
		eqCount: number
		totalErrors: number
		errorContributors: ErrorContributorItem[]
	}
	entities: EntityHitItem[]
	signals: {
		tail3ExactMatch: number | null
		tradSimpDiffCount: number | null
		bWerPct: number | null
		uWerPct: number | null
		biasedErr: number | null
		biasedN: number | null
		punctF1Pct: number | null
		punctTp: number | null
		punctFp: number | null
		punctFn: number | null
		itnFsprPct: number | null
		itnForbidPreserved: number | null
		itnForbidTotal: number | null
		hasLooping: boolean
		falseEmission: boolean
		prematureCutoff: boolean
		auditTag: AuditTag | null
		auditNote: string | null
		durationMs: number
		wallElapsedMs: number | null
		engineDecodeMs: number | null
		rtfx: number | null
		ttftMs: number | null
		wfcMedianMs: number | null
		stableLatencyMedianMs: number | null
		revisionLagMedianMs: number | null
		endpointLatencyMs: number | null
		wbeMaeMs: number | null
		wts100Pct: number | null
		wts50Pct: number | null
		neNormalizedPct: number | null
		neFormattedPct: number | null
		hasHotwords: boolean
		hotwordCount: number
		alignmentSource: AlignmentSource | null
		alignmentResolutionMs: number | null
		alignmentHealthScore: number | null
		alignmentZeroDurationCount: number | null
		alignmentClampedCount: number | null
	}
	normalizationPair: {
		show: boolean
		refFormatted: string
		refSpoken: string
		hypRaw: string
		hypNormalized: string
	}
}

function summarizeTrackCounts(params: {
	s: number | null
	d: number | null
	i: number | null
	n: number | null
	errorRate: number | null
	steps: readonly AlignmentStep[]
}): TrackCountSummary {
	let subFallback = 0
	let delFallback = 0
	let insFallback = 0
	let refFallback = 0
	if (params.s === null || params.d === null || params.i === null || params.n === null) {
		for (const st of params.steps) {
			if (st.op === 'sub') subFallback++
			else if (st.op === 'del') delFallback++
			else if (st.op === 'ins') insFallback++
			if (st.op !== 'ins') refFallback++
		}
	}
	const s = params.s ?? subFallback
	const d = params.d ?? delFallback
	const i = params.i ?? insFallback
	const n = params.n ?? refFallback
	const totalEdits = s + d + i
	const merPct = params.errorRate !== null ? params.errorRate * 100 : null
	const perEditImpactPp = n > 0 ? 100 / n : null

	return {
		s,
		d,
		i,
		n,
		totalEdits,
		merPct,
		perEditImpactPp,
		subSharePct: totalEdits > 0 ? (s / totalEdits) * 100 : 0,
		delSharePct: totalEdits > 0 ? (d / totalEdits) * 100 : 0,
		insSharePct: totalEdits > 0 ? (i / totalEdits) * 100 : 0,
	}
}

export function buildSampleMerDerivation(
	detail: EvaluatedSampleDetail,
	run: EvalRunRecord,
	activeTrack: 'normalized' | 'formatted',
	umerConfig?: UmerWeightConfig | null,
): SampleMerDerivation {
	const { sample, score } = detail
	const ext = score.extMetrics

	const regime: DerivationRegime = sample.groundTruth.isNonSpeechFixture
		? 'non_speech'
		: score.callStatus === 'error' || score.callStatus === 'timeout'
			? 'call_failed'
			: score.callStatus === 'empty'
				? 'empty_speech'
				: 'speech'

	const ruleBase = summarizeTrackCounts({
		s: score.normS,
		d: score.normD,
		i: score.normI,
		n: score.normN,
		errorRate: score.normErrorRate,
		steps: score.normAlignment,
	})

	const fmtBase = summarizeTrackCounts({
		s: score.fmtS,
		d: score.fmtD,
		i: score.fmtI,
		n: score.fmtN,
		errorRate: score.fmtErrorRate,
		steps: score.fmtAlignment,
	})

	const formatGapPp =
		fmtBase.merPct !== null && ruleBase.merPct !== null ? fmtBase.merPct - ruleBase.merPct : null
	const isFormatOnlyDiff =
		regime === 'speech' && score.normErrorRate === 0 && (score.fmtErrorRate ?? 0) > 0

	const severity = ext?.semanticJudgeSeverity ?? null
	const preferTextOnly = umerConfig?.audioArbMode === 'text_only'
	const rawSemErr =
		preferTextOnly && ext?.textSemErrorRate !== undefined && ext.textSemErrorRate !== null
			? ext.textSemErrorRate
			: (ext?.semErrorRate ?? null)
	const semMerPct = rawSemErr !== null && rawSemErr !== undefined ? rawSemErr * 100 : null
	const semanticWeight = severity ? SEMANTIC_SEVERITY_WEIGHTS[severity] : null
	const criticalBonusPp =
		ruleBase.n > 0
			? (SEMANTIC_CRITICAL_BONUS_TOKENS / ruleBase.n) * 100
			: SEMANTIC_CRITICAL_FLOOR * 100

	let semanticStatus: SampleMerDerivation['semantic']['status']
	let formulaKind: SemanticFormulaKind

	if (regime === 'non_speech') {
		semanticStatus = 'non_speech'
		formulaKind = score.falseEmission > 0 ? 'non_speech_fail' : 'non_speech_pass'
	} else if (regime === 'call_failed') {
		semanticStatus = 'call_failed'
		formulaKind = 'call_failed'
	} else if (regime === 'empty_speech') {
		semanticStatus = 'empty_speech'
		formulaKind = 'empty_speech'
	} else if (score.normErrorRate === 0 && ruleBase.n > 0 && severity === 'equivalent') {
		semanticStatus = 'zero_cost_exact'
		formulaKind = 'zero_exact'
	} else if (severity !== null && rawSemErr !== null) {
		semanticStatus = 'judged'
		if (severity === 'equivalent') {
			formulaKind = 'waived'
		} else if (severity === 'critical') {
			formulaKind = ruleBase.n > 0 ? 'critical_bonus' : 'critical_floor'
		} else {
			formulaKind = 'weighted'
		}
	} else {
		semanticStatus = 'pending'
		formulaKind = 'pending'
	}

	const rawRuleW = umerConfig
		? Math.max(0, umerConfig.weights.rule_mer ?? 0)
		: DUAL_RULER_RULE_WEIGHT
	const rawSemW = umerConfig
		? Math.max(0, umerConfig.weights.sem_mer ?? 0)
		: DUAL_RULER_SEMANTIC_WEIGHT
	const weightSum = rawRuleW + rawSemW
	const ruleWeight = weightSum > 0 ? rawRuleW / weightSum : DUAL_RULER_RULE_WEIGHT
	const semWeight = weightSum > 0 ? rawSemW / weightSum : DUAL_RULER_SEMANTIC_WEIGHT

	const primaryRaw = umerConfig
		? score.normErrorRate !== null && rawSemErr !== null
			? Number((ruleWeight * score.normErrorRate + semWeight * rawSemErr).toFixed(6))
			: ruleWeight > 0 && semWeight === 0 && score.normErrorRate !== null
				? score.normErrorRate
				: resolvePrimarySampleMer(score)
		: resolvePrimarySampleMer(score)
	const primaryMerPct = primaryRaw !== null ? primaryRaw * 100 : null
	const accuracyPct = primaryRaw !== null ? Math.max(0, 1 - primaryRaw) * 100 : null
	const ruleContributionPct =
		score.normErrorRate !== null ? ruleWeight * score.normErrorRate * 100 : null
	const semContributionPct =
		rawSemErr !== null && rawSemErr !== undefined ? semWeight * rawSemErr * 100 : null
	const semanticDeltaPp =
		primaryMerPct !== null && ruleBase.merPct !== null && semMerPct !== null
			? primaryMerPct - ruleBase.merPct
			: null

	const activeSteps = activeTrack === 'formatted' ? score.fmtAlignment : score.normAlignment
	const activeTrackCounts = activeTrack === 'formatted' ? fmtBase : ruleBase
	const activeDiffTokens = buildInteractiveDiffTokens(activeSteps, sample, 1500)
	const errorContributors: ErrorContributorItem[] = activeDiffTokens
		.filter((tok): tok is typeof tok & { op: 'sub' | 'del' | 'ins' } => tok.op !== 'eq')
		.map((tok) => ({
			stepIndex: tok.index,
			op: tok.op,
			ref: tok.ref,
			hyp: tok.hyp,
			label: tok.label,
			impactPp: activeTrackCounts.perEditImpactPp,
			tokenStartMs: tok.tokenStartMs,
			tokenEndMs: tok.tokenEndMs,
			clipStartMs: tok.clipStartMs,
			clipEndMs: tok.clipEndMs,
			hasPhysicalAlignment: tok.hasPhysicalAlignment,
		}))

	const lowerHyp = (score.hypRaw ?? '').normalize('NFKC').toLowerCase()
	const compactHyp = lowerHyp.replace(/\s+/g, '')
	const entities: EntityHitItem[] = sample.groundTruth.entities
		.map((e) => e.trim())
		.filter(Boolean)
		.map((term) => {
			const needle = term.normalize('NFKC').toLowerCase()
			return {
				term,
				hit: lowerHyp.includes(needle) || compactHyp.includes(needle.replace(/\s+/g, '')),
			}
		})

	const hotwords = run.invokeConfig?.hotwords ?? []
	const refFmtTrim = sample.groundTruth.refFormatted.trim()
	const refSpokenTrim = sample.groundTruth.refSpoken.trim()
	const hypRawTrim = (score.hypRaw ?? '').trim()
	const hypNormTrim = (score.hypNormalized ?? '').trim()
	const audioArbEligible =
		score.callStatus !== 'timeout' &&
		score.callStatus !== 'error' &&
		(sample.groundTruth.isNonSpeechFixture
			? score.falseEmission > 0 || Boolean(ext?.suspectedDirtyGt)
			: (score.normErrorRate ?? 0) > 0)

	return {
		regime,
		callStatus: score.callStatus,
		errorMessage: score.errorMessage,
		activeTrack,
		rule: {
			...ruleBase,
			normalizerVersion: run.normalizerVersion,
		},
		formatted: {
			...fmtBase,
			formatGapPp,
			isFormatOnlyDiff,
		},
		semantic: {
			status: semanticStatus,
			severity,
			weight: semanticWeight,
			semMerPct,
			formulaKind,
			criticalBonusPp,
			reason: ext?.semanticReason ?? null,
			suspectedDirtyGt: Boolean(ext?.suspectedDirtyGt),
		},
		audioArbitration: {
			arbitrated: Boolean(ext?.audioArbOutcome),
			eligible: audioArbEligible,
			model: ext?.audioArbModel ?? null,
			outcome: ext?.audioArbOutcome ?? null,
			overrodeSemantic: Boolean(ext?.audioArbOverrodeSemantic),
			hypFaithfulness: ext?.audioArbFaithfulness ?? null,
			dirtyGtProbPct:
				ext?.audioArbDirtyGtProb !== null && ext?.audioArbDirtyGtProb !== undefined
					? ext.audioArbDirtyGtProb * 100
					: null,
			hallucinationProbPct:
				ext?.audioArbHallucinationProb !== null && ext?.audioArbHallucinationProb !== undefined
					? ext.audioArbHallucinationProb * 100
					: null,
			audioSeverity: ext?.audioArbSeverity ?? null,
			audioSeverityProbPct:
				ext?.audioArbSeverityProb !== null && ext?.audioArbSeverityProb !== undefined
					? ext.audioArbSeverityProb * 100
					: null,
			severityProbs: ext?.audioArbSeverityProbs ?? null,
			originalTextSeverity: ext?.textSemanticJudgeSeverity ?? null,
			originalTextSemMerPct:
				ext?.textSemErrorRate !== null && ext?.textSemErrorRate !== undefined
					? ext.textSemErrorRate * 100
					: null,
		},
		unified: {
			primaryMerPct,
			accuracyPct,
			ruleWeightPct: Math.round(ruleWeight * 100),
			semWeightPct: Math.round(semWeight * 100),
			ruleContributionPct,
			semContributionPct,
			semanticDeltaPp,
			usesFallbackRuleOnly: regime === 'speech' && semMerPct === null,
		},
		activeTrackSummary: {
			track: activeTrack,
			s: activeTrackCounts.s,
			d: activeTrackCounts.d,
			i: activeTrackCounts.i,
			n: activeTrackCounts.n,
			eqCount: activeSteps.filter((st) => st.op === 'eq').length,
			totalErrors: errorContributors.length,
			errorContributors,
		},
		entities,
		signals: {
			tail3ExactMatch: score.tail3ExactMatch,
			tradSimpDiffCount: ext?.tradSimpDiffCount ?? null,
			bWerPct: ext?.bWer !== null && ext?.bWer !== undefined ? ext.bWer * 100 : null,
			uWerPct: ext?.uWer !== null && ext?.uWer !== undefined ? ext.uWer * 100 : null,
			biasedErr: ext?.biasedErr ?? null,
			biasedN: ext?.biasedN ?? null,
			punctF1Pct: ext?.punctF1 !== null && ext?.punctF1 !== undefined ? ext.punctF1 * 100 : null,
			punctTp: ext?.punctTp ?? null,
			punctFp: ext?.punctFp ?? null,
			punctFn: ext?.punctFn ?? null,
			itnFsprPct: ext?.itnFspr !== null && ext?.itnFspr !== undefined ? ext.itnFspr * 100 : null,
			itnForbidPreserved: ext?.itnForbidPreserved ?? null,
			itnForbidTotal: ext?.itnForbidTotal ?? null,
			hasLooping: score.hasLooping > 0,
			falseEmission: score.falseEmission > 0,
			prematureCutoff: score.prematureCutoff > 0,
			auditTag: score.auditTag ?? null,
			auditNote: score.auditNote ?? null,
			durationMs: sample.audio.durationMs,
			wallElapsedMs: score.wallElapsedMs,
			engineDecodeMs: score.engineDecodeMs,
			rtfx:
				score.wallElapsedMs && score.wallElapsedMs > 0
					? sample.audio.durationMs / score.wallElapsedMs
					: null,
			ttftMs: score.ttftMs,
			wfcMedianMs: score.wfcMedianMs,
			stableLatencyMedianMs: score.stableLatencyMedianMs,
			revisionLagMedianMs: computeRevisionLagMs(score.wfcMedianMs, score.stableLatencyMedianMs),
			endpointLatencyMs: score.endpointLatencyMs,
			wbeMaeMs: ext?.wbeMaeMs ?? null,
			wts100Pct: (() => {
				const denom = (ext?.wtsRefCount ?? 0) + (ext?.wtsHypCount ?? 0)
				if (denom > 0 && ext?.wtsTp100ms !== null && ext?.wtsTp100ms !== undefined) {
					return Number((((2 * ext.wtsTp100ms) / denom) * 100).toFixed(1))
				}
				return null
			})(),
			wts50Pct: (() => {
				const denom = (ext?.wtsRefCount ?? 0) + (ext?.wtsHypCount ?? 0)
				if (denom > 0 && ext?.wtsTp50ms !== null && ext?.wtsTp50ms !== undefined) {
					return Number((((2 * ext.wtsTp50ms) / denom) * 100).toFixed(1))
				}
				return null
			})(),
			neNormalizedPct: score.neNormalized !== null ? score.neNormalized * 100 : null,
			neFormattedPct: score.neFormatted !== null ? score.neFormatted * 100 : null,
			hasHotwords: hotwords.length > 0,
			hotwordCount: hotwords.length,
			alignmentSource:
				sample.alignmentMeta?.source ??
				ext?.alignmentSource ??
				(sample.wordAlignments.length > 0 ? 'mfa_gold' : null),
			alignmentResolutionMs:
				sample.alignmentMeta?.resolutionMs ?? (sample.wordAlignments.length > 0 ? 10 : null),
			alignmentHealthScore: sample.alignmentMeta?.healthScore ?? ext?.alignmentHealthScore ?? null,
			alignmentZeroDurationCount: sample.alignmentMeta?.zeroDurationCount ?? null,
			alignmentClampedCount: sample.alignmentMeta?.clampedCount ?? null,
		},
		normalizationPair: {
			show:
				!sample.groundTruth.isNonSpeechFixture &&
				(refFmtTrim !== refSpokenTrim || hypRawTrim !== hypNormTrim),
			refFormatted: refFmtTrim,
			refSpoken: refSpokenTrim,
			hypRaw: hypRawTrim,
			hypNormalized: hypNormTrim,
		},
	}
}
