import {
	type BadCaseAnalysisReport,
	type BadCaseConfusionPair,
	type BadCaseEntityMiss,
	type BadCaseFormatDivergence,
	type BadCaseRedlineBreach,
	computeUnifiedMer,
	type ManifestSample,
	type SampleScoreRecord,
	type UnexpectedBehaviorBucket,
	type UnexpectedBehaviorKey,
} from '@speedo/shared'

import { computeCharEditDistance } from './mer.ts'
import { normalizeSpoken } from './normalizer.ts'

const TRADITIONAL_ONLY_RE = /[這說會對點時間機國灣為經與開關無現]/
const SIMPLIFIED_ONLY_RE = /[这说会对点时间机国湾为经与开关无现]/
const CJK_SCRIPT_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g
const LATIN_LETTER_RE = /[A-Za-z]/g

export function detectScriptMismatch(
	expectedLang: string,
	refText: string,
	hypText: string,
): boolean {
	const hyp = hypText.trim()
	if (hyp.length < 4) return false
	const lang = expectedLang.toLowerCase()
	const cjkMatches = hyp.match(CJK_SCRIPT_RE)?.length ?? 0
	const latinMatches = hyp.match(LATIN_LETTER_RE)?.length ?? 0

	if (lang.startsWith('zh') || lang === 'ja' || lang === 'ko') {
		if (cjkMatches === 0 && latinMatches >= 4) return true
		if (
			(lang === 'zh-tw' || TRADITIONAL_ONLY_RE.test(refText)) &&
			!TRADITIONAL_ONLY_RE.test(hyp) &&
			SIMPLIFIED_ONLY_RE.test(hyp)
		) {
			return true
		}
		return false
	}

	if (['en', 'de', 'fr', 'es', 'it', 'pt'].includes(lang)) {
		const refCjk = refText.match(CJK_SCRIPT_RE)?.length ?? 0
		if (refCjk === 0 && cjkMatches >= 4) return true
	}
	return false
}

export function analyzeBadCases(
	runId: string,
	samples: readonly ManifestSample[],
	scores: readonly SampleScoreRecord[],
): BadCaseAnalysisReport {
	const samplesById = new Map(samples.map((s) => [s.sampleId, s]))
	const redlineBreaches: BadCaseRedlineBreach[] = []
	const formatDivergences: BadCaseFormatDivergence[] = []

	const entityMap = new Map<string, { total: number; missed: number; sampleIds: Set<string> }>()
	const confusionMap = new Map<
		string,
		{
			op: 'sub' | 'del' | 'ins'
			refToken: string
			hypToken: string
			count: number
			sampleIds: Set<string>
		}
	>()

	let speechSamples = 0
	let nonSpeechSamples = 0
	let trueAcousticErrorCount = 0
	let formatOnlyDivergenceCount = 0
	let entityTotalOccurrences = 0
	let entityMissOccurrences = 0
	let auditedCount = 0

	let validSpeechCount = 0
	let sentenceErrorCount = 0
	let cjkSpeechCount = 0
	let sumNormS = 0
	let sumNormD = 0
	let sumNormI = 0
	let sumNormN = 0
	let sumCharErr = 0
	let sumCharN = 0
	let semEligibleCount = 0
	let semJudgedCount = 0
	let semWeightedErrSum = 0
	let semWeightedNSum = 0
	let semCriticalCount = 0

	const behaviorHits: Record<UnexpectedBehaviorKey, Set<string>> = {
		RepeatingInput: new Set(),
		NoMeaningfulOutput: new Set(),
		Hallucination: new Set(),
		IncorrectLanguage: new Set(),
		PrematureCutoff: new Set(),
	}

	for (const score of scores) {
		const sample = samplesById.get(score.sampleId)
		if (!sample) continue

		if (score.auditTag) auditedCount++

		if (sample.groundTruth.isNonSpeechFixture) {
			nonSpeechSamples++
		} else {
			speechSamples++
		}

		const reasons: string[] = []
		if (score.callStatus === 'error' || score.callStatus === 'timeout') {
			reasons.push(
				score.callStatus === 'timeout' ? 'Timeout' : `Error: ${score.errorMessage ?? 'failed'}`,
			)
		}
		if (score.callStatus === 'empty') {
			reasons.push('Empty Hypothesis')
		}
		if (score.falseEmission > 0) {
			reasons.push('False Emission (Non-Speech Hallucination)')
		}
		if (score.hasLooping > 0) {
			reasons.push('5-Gram Looping')
		}
		if (score.prematureCutoff > 0) {
			reasons.push('Premature Cutoff / Tail-3 Truncation')
		}

		if (reasons.length > 0) {
			redlineBreaches.push({
				sampleId: sample.sampleId,
				slice: sample.tags.slice,
				language: sample.groundTruth.language,
				reasons,
				hypRaw: score.hypRaw,
				refFormatted: sample.groundTruth.refFormatted,
				auditTag: score.auditTag ?? null,
			})
		}

		if (score.hasLooping > 0) behaviorHits.RepeatingInput.add(sample.sampleId)
		if (
			score.callStatus === 'timeout' ||
			score.callStatus === 'error' ||
			(!sample.groundTruth.isNonSpeechFixture && score.callStatus === 'empty')
		) {
			behaviorHits.NoMeaningfulOutput.add(sample.sampleId)
		}
		if (score.prematureCutoff > 0) behaviorHits.PrematureCutoff.add(sample.sampleId)
		if (sample.groundTruth.isNonSpeechFixture && score.falseEmission > 0) {
			behaviorHits.Hallucination.add(sample.sampleId)
		}

		if (sample.groundTruth.isNonSpeechFixture) continue

		if (score.callStatus !== 'timeout' && score.callStatus !== 'error') {
			validSpeechCount++
			const lang = sample.groundTruth.language.toLowerCase()
			if (lang.startsWith('zh') || lang === 'ja' || lang === 'ko') cjkSpeechCount++
			if ((score.normErrorRate ?? 0) > 0 || score.callStatus === 'empty') {
				sentenceErrorCount++
			}
			if ((score.normN ?? 0) > 0) {
				sumNormS += score.normS ?? 0
				sumNormD += score.normD ?? 0
				sumNormI += score.normI ?? 0
				sumNormN += score.normN ?? 0
				if ((score.normI ?? 0) / (score.normN ?? 1) >= 0.5) {
					behaviorHits.Hallucination.add(sample.sampleId)
				}
			}
			const refNormStr = normalizeSpoken(sample.groundTruth.refSpoken, lang).replace(/\s+/g, '')
			const hypNormStr = (score.hypNormalized ?? normalizeSpoken(score.hypRaw ?? '', lang)).replace(
				/\s+/g,
				'',
			)
			if (refNormStr.length > 0) {
				let charLen = 0
				for (let i = 0; i < refNormStr.length; i++) {
					charLen++
					if ((refNormStr.codePointAt(i) as number) > 0xffff) i++
				}
				sumCharN += charLen
				if (refNormStr !== hypNormStr) {
					sumCharErr += computeCharEditDistance(refNormStr, hypNormStr)
				}
			}
			if (
				detectScriptMismatch(
					sample.groundTruth.language,
					sample.groundTruth.refFormatted,
					score.hypRaw ?? '',
				)
			) {
				behaviorHits.IncorrectLanguage.add(sample.sampleId)
			}
		}

		const normErr = score.normErrorRate ?? 0
		if (score.normN !== null && score.normN > 0) {
			semEligibleCount++
			const semErr = score.extMetrics?.semErrorRate
			if (semErr !== undefined && semErr !== null && Number.isFinite(semErr)) {
				semJudgedCount++
				semWeightedErrSum += semErr * score.normN
				semWeightedNSum += score.normN
				if (score.extMetrics?.semanticJudgeSeverity === 'critical') semCriticalCount++
			}
		}
		const fmtErr = score.fmtErrorRate ?? 0
		if (normErr > 0) {
			trueAcousticErrorCount++
		} else if (fmtErr > 0) {
			formatOnlyDivergenceCount++
			formatDivergences.push({
				sampleId: sample.sampleId,
				slice: sample.tags.slice,
				language: sample.groundTruth.language,
				fmtErrorRate: fmtErr,
				refFormatted: sample.groundTruth.refFormatted,
				refSpoken: sample.groundTruth.refSpoken,
				hypRaw: score.hypRaw ?? '',
				auditTag: score.auditTag ?? null,
			})
		}

		if (sample.groundTruth.entities.length > 0) {
			const hypLower = (score.hypRaw ?? '').toLowerCase()
			const hypNoSpace = hypLower.replace(/[\s.,!?;:'"()-]+/g, '')
			for (const entity of sample.groundTruth.entities) {
				const entTrimmed = entity.trim()
				if (!entTrimmed) continue
				entityTotalOccurrences++
				const entLower = entTrimmed.toLowerCase()
				const entCompact = entLower.replace(/[\s.,!?;:'"()-]+/g, '')
				const hit =
					hypLower.includes(entLower) || (entCompact.length > 0 && hypNoSpace.includes(entCompact))
				let entry = entityMap.get(entTrimmed)
				if (!entry) {
					entry = { total: 0, missed: 0, sampleIds: new Set() }
					entityMap.set(entTrimmed, entry)
				}
				entry.total++
				if (!hit) {
					entityMissOccurrences++
					entry.missed++
					entry.sampleIds.add(sample.sampleId)
				}
			}
		}

		for (const step of score.normAlignment) {
			if (step.op === 'eq') continue
			const refToken = step.ref ?? ''
			const hypToken = step.hyp ?? ''
			const key = `${step.op}|${refToken}|${hypToken}`
			let item = confusionMap.get(key)
			if (!item) {
				item = { op: step.op, refToken, hypToken, count: 0, sampleIds: new Set() }
				confusionMap.set(key, item)
			}
			item.count++
			item.sampleIds.add(sample.sampleId)
		}
	}

	formatDivergences.sort((a, b) => b.fmtErrorRate - a.fmtErrorRate)

	const entityMisses: BadCaseEntityMiss[] = [...entityMap.entries()]
		.filter(([, v]) => v.missed > 0)
		.map(([entity, v]) => ({
			entity,
			total: v.total,
			missed: v.missed,
			missRate: v.total > 0 ? v.missed / v.total : 0,
			sampleIds: [...v.sampleIds],
		}))
		.sort((a, b) => b.missed - a.missed || b.missRate - a.missRate)

	const topConfusions: BadCaseConfusionPair[] = [...confusionMap.values()]
		.sort((a, b) => b.count - a.count)
		.slice(0, 25)
		.map((c) => ({
			op: c.op,
			refToken: c.refToken,
			hypToken: c.hypToken,
			count: c.count,
			sampleIds: [...c.sampleIds],
		}))

	const totalEdits = sumNormS + sumNormD + sumNormI
	const normMer = sumNormN > 0 ? totalEdits / sumNormN : null
	const semComplete = semEligibleCount > 0 && semJudgedCount === semEligibleCount
	const semMer = semComplete && semWeightedNSum > 0 ? semWeightedErrSum / semWeightedNSum : null
	const unifiedMer = semComplete ? computeUnifiedMer(normMer, semMer) : normMer
	const criticalErrorRate = semComplete ? semCriticalCount / semEligibleCount : null
	const cer = sumCharN > 0 ? sumCharErr / sumCharN : null
	const ser = validSpeechCount > 0 ? sentenceErrorCount / validSpeechCount : null
	const overallScore5 =
		unifiedMer !== null ? Number((Math.max(0, 1 - unifiedMer * 2.5) * 5).toFixed(2)) : null
	const isCharModeDominant = validSpeechCount > 0 && cjkSpeechCount * 2 >= validSpeechCount
	const totalEvaluated = Math.max(1, scores.length)
	const behaviorLabels: Record<UnexpectedBehaviorKey, string> = {
		RepeatingInput: 'Repeating / Looping',
		NoMeaningfulOutput: 'No Meaningful Output',
		Hallucination: 'Hallucination / False Emission',
		IncorrectLanguage: 'Wrong Language / Script',
		PrematureCutoff: 'Premature Cutoff',
	}
	const unexpectedBehaviors: UnexpectedBehaviorBucket[] = (
		Object.keys(behaviorLabels) as UnexpectedBehaviorKey[]
	).map((key) => {
		const ids = [...behaviorHits[key]]
		return {
			key,
			label: behaviorLabels[key],
			count: ids.length,
			ratePct: Number(((ids.length / totalEvaluated) * 100).toFixed(2)),
			sampleIds: ids,
		}
	})

	return {
		runId,
		summary: {
			totalSamples: samples.length,
			speechSamples,
			nonSpeechSamples,
			redlineCount: redlineBreaches.length,
			trueAcousticErrorCount,
			formatOnlyDivergenceCount,
			entityTotalOccurrences,
			entityMissOccurrences,
			auditedCount,
		},
		diagnostics: {
			overallScore5,
			normMer,
			semMer,
			unifiedMer,
			criticalErrorRate,
			cer,
			ser,
			isCharModeDominant,
			editBreakdown: {
				substitutions: sumNormS,
				deletions: sumNormD,
				insertions: sumNormI,
				totalEdits,
				referenceUnits: sumNormN,
			},
			unexpectedBehaviors,
		},
		redlineBreaches,
		formatDivergences,
		entityMisses,
		topConfusions,
	}
}
