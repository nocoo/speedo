import { describe, expect, test } from 'bun:test'
import type {
	AlignmentStep,
	EvaluatedSampleDetail,
	ManifestSample,
	SampleScoreRecord,
} from '@speedo/shared'
import { buildSampleMerDerivation } from '../../src/viewmodels/mer-derivation.state.ts'
import {
	buildInteractiveDiffTokens,
	formatPlaybackTime,
	mapAlignmentStepsToText,
	resolvePlaybackHighlight,
} from '../../src/viewmodels/replay-inspector.state.ts'
import { runSummaryFixture, sampleFixture } from './_fixtures.ts'

function makeScore(overrides?: Partial<SampleScoreRecord>): SampleScoreRecord {
	return {
		runId: 'run_test',
		sampleId: 's1',
		callStatus: 'ok',
		errorMessage: null,
		hypRaw: 'Hello Spido world.',
		hypNormalized: 'hello spido world',
		normAlignment: [
			{ op: 'eq', ref: 'hello', hyp: 'hello', startMs: 200, endMs: 800 },
			{ op: 'sub', ref: 'speedo', hyp: 'spido', startMs: 900, endMs: 1800 },
			{ op: 'eq', ref: 'world', hyp: 'world', startMs: 1900, endMs: 3600 },
		],
		fmtAlignment: [
			{ op: 'eq', ref: 'Hello', hyp: 'Hello' },
			{ op: 'sub', ref: 'Speedo', hyp: 'Spido' },
			{ op: 'eq', ref: 'world', hyp: 'world' },
			{ op: 'eq', ref: '.', hyp: '.' },
		],
		normS: 1,
		normD: 0,
		normI: 0,
		normN: 3,
		normErrorRate: 1 / 3,
		fmtS: 1,
		fmtD: 0,
		fmtI: 0,
		fmtN: 4,
		fmtErrorRate: 0.25,
		entityTotal: 1,
		entityHits: 0,
		tail3ExactMatch: 0,
		falseEmission: 0,
		hasLooping: 0,
		wallElapsedMs: 200,
		engineDecodeMs: 150,
		ttftMs: null,
		wfcMedianMs: null,
		stableLatencyMedianMs: null,
		endpointLatencyMs: null,
		prematureCutoff: 0,
		neFormatted: null,
		neNormalized: null,
		wordTimings: [],
		extMetrics: null,
		auditTag: null,
		auditNote: null,
		...overrides,
	}
}

describe('Replay Inspector Cross-Highlight, Acoustic Sync & MER Derivation', () => {
	test('mapAlignmentStepsToText highlights EN, contractions, currency normalization, and del/ins carets', () => {
		const steps: AlignmentStep[] = [
			{ op: 'eq', ref: 'pay', hyp: 'pay' },
			{ op: 'eq', ref: 'twenty', hyp: 'twenty' },
			{ op: 'eq', ref: 'dollars', hyp: 'dollars' },
			{ op: 'sub', ref: 'today', hyp: 'tomorrow' },
			{ op: 'del', ref: 'please' },
			{ op: 'ins', hyp: 'now' },
		]
		const refText = 'Pay $20 today, please.'
		const hypText = 'Pay twenty dollars tomorrow now.'

		const refMap = mapAlignmentStepsToText(refText, steps, 'ref', false)
		const hypMap = mapAlignmentStepsToText(hypText, steps, 'hyp', false)

		// Gap interpolation maps normalized "twenty" + "dollars" back onto "$20" in Ref
		const s1 = refMap[1]?.spans[0]
		const s2 = refMap[2]?.spans[0]
		expect(s1).toBeDefined()
		expect(refText.slice(s1?.start, s1?.end)).toBe('$20')
		expect(refText.slice(s2?.start, s2?.end)).toBe('$20')

		// Substitution maps "today" on ref and "tomorrow" on hyp
		expect(refText.slice(refMap[3]?.spans[0]?.start, refMap[3]?.spans[0]?.end)).toBe('today')
		expect(hypText.slice(hypMap[3]?.spans[0]?.start, hypMap[3]?.spans[0]?.end)).toBe('tomorrow')

		// Deletion maps "please" on ref and places caret after "tomorrow" on hyp
		expect(refText.slice(refMap[4]?.spans[0]?.start, refMap[4]?.spans[0]?.end)).toBe('please')
		expect(hypMap[4]?.spans).toEqual([])
		expect(hypMap[4]?.caretOffset).toBe(hypMap[3]?.spans[0]?.end)

		// Insertion places caret on ref and maps "now" on hyp
		expect(refMap[5]?.spans).toEqual([])
		expect(refMap[5]?.caretOffset).not.toBeNull()
		expect(hypText.slice(hypMap[5]?.spans[0]?.start, hypMap[5]?.spans[0]?.end)).toBe('now')
	})

	test('mapAlignmentStepsToText supports CJK characters, mixed code-switch, and Fmt punctuation', () => {
		const steps: AlignmentStep[] = [
			{ op: 'eq', ref: '欢', hyp: '欢' },
			{ op: 'eq', ref: '迎', hyp: '迎' },
			{ op: 'sub', ref: '使用', hyp: 'shiyong' },
			{ op: 'eq', ref: 'speedo', hyp: 'Speedo' },
			{ op: 'eq', ref: '。', hyp: '。' },
		]
		const refText = '欢迎使用 Speedo。'
		const map = mapAlignmentStepsToText(refText, steps, 'ref', true)
		expect(refText.slice(map[0]?.spans[0]?.start, map[0]?.spans[0]?.end)).toBe('欢')
		expect(refText.slice(map[3]?.spans[0]?.start, map[3]?.spans[0]?.end)).toBe('Speedo')
		expect(refText.slice(map[4]?.spans[0]?.start, map[4]?.spans[0]?.end)).toBe('。')

		expect(mapAlignmentStepsToText('', [], 'ref', false)).toEqual([])
	})

	test('buildInteractiveDiffTokens recovers MFA anchors for fmtAlignment and uses weighted acoustic gaps when no MFA exists', () => {
		const sample = sampleFixture()
		const fmtTokens = buildInteractiveDiffTokens(
			[
				{ op: 'eq', ref: 'Hello', hyp: 'Hello' },
				{ op: 'sub', ref: 'Speedo', hyp: 'Spido' },
				{ op: 'eq', ref: 'world', hyp: 'world' },
				{ op: 'eq', ref: '.', hyp: '.' },
			],
			sample,
			1500,
		)
		expect(fmtTokens[0]?.hasPhysicalAlignment).toBe(true)
		expect(fmtTokens[1]?.tokenStartMs).toBe(900)
		expect(fmtTokens[1]?.tokenEndMs).toBe(1800)
		// Punctuation step gets non-physical weighted slice cleanly after last word
		expect(fmtTokens[3]?.hasPhysicalAlignment).toBe(false)
		expect(fmtTokens[3]?.tokenStartMs).toBeGreaterThanOrEqual(3600)

		const noMfaSample: ManifestSample = sampleFixture({
			audio: {
				relativePath: 'audio/no_mfa.wav',
				sha256: 'xyz',
				durationMs: 4000,
				sampleRate: 16000,
				speechOnsetMs: null,
				speechOffsetMs: null,
			},
			wordAlignments: [],
		})
		const approxTokens = buildInteractiveDiffTokens(
			[
				{ op: 'eq', ref: 'a', hyp: 'a' },
				{ op: 'sub', ref: 'internationalization', hyp: 'internat' },
				{ op: 'eq', ref: '测', hyp: '测' },
			],
			noMfaSample,
			1500,
		)
		expect(approxTokens).toHaveLength(3)
		expect(approxTokens.every((t) => !t.hasPhysicalAlignment)).toBe(true)
		// Long word gets longer duration slice than single-letter word 'a'
		const durShort = (approxTokens[0]?.tokenEndMs ?? 0) - (approxTokens[0]?.tokenStartMs ?? 0)
		const durLong = (approxTokens[1]?.tokenEndMs ?? 0) - (approxTokens[1]?.tokenStartMs ?? 0)
		expect(durLong).toBeGreaterThan(durShort)

		expect(buildInteractiveDiffTokens([], sample)).toEqual([])
	})

	test('resolvePlaybackHighlight and formatPlaybackTime handle MFA exact sync, approx neighbors, and idle states', () => {
		const sample = sampleFixture()
		const physicalTokens = buildInteractiveDiffTokens(
			[
				{ op: 'eq', ref: 'hello', hyp: 'hello', startMs: 200, endMs: 800 },
				{ op: 'sub', ref: 'speedo', hyp: 'spido', startMs: 900, endMs: 1800 },
				{ op: 'eq', ref: 'world', hyp: 'world', startMs: 1900, endMs: 3600 },
			],
			sample,
		)
		expect(resolvePlaybackHighlight(physicalTokens, null)).toEqual({
			activeIndex: null,
			approxNeighborIndices: [],
			isApproximate: false,
		})
		const hit = resolvePlaybackHighlight(physicalTokens, 1200)
		expect(hit.activeIndex).toBe(1)
		expect(hit.isApproximate).toBe(false)
		expect(hit.approxNeighborIndices).toEqual([])

		// Gap snap within 300ms picks nearest word
		const gapHit = resolvePlaybackHighlight(physicalTokens, 860)
		expect(gapHit.activeIndex).toBe(1)

		// Outside 300ms window returns null
		expect(resolvePlaybackHighlight(physicalTokens, 4500).activeIndex).toBeNull()

		// Non-MFA sample exposes approximate neighbor halo
		const noMfa = sampleFixture({ wordAlignments: [] })
		const approxTokens = buildInteractiveDiffTokens(
			[
				{ op: 'eq', ref: 'one', hyp: 'one' },
				{ op: 'eq', ref: 'two', hyp: 'two' },
				{ op: 'eq', ref: 'three', hyp: 'three' },
			],
			noMfa,
		)
		const mid = Math.round(
			((approxTokens[1]?.tokenStartMs ?? 0) + (approxTokens[1]?.tokenEndMs ?? 0)) / 2,
		)
		const approxHit = resolvePlaybackHighlight(approxTokens, mid)
		expect(approxHit.activeIndex).toBe(1)
		expect(approxHit.isApproximate).toBe(true)

		expect(formatPlaybackTime(0)).toBe('0.0s')
		expect(formatPlaybackTime(4250)).toBe('4.3s')
		expect(formatPlaybackTime(65300)).toBe('1:05.3')
	})

	test('buildSampleMerDerivation computes exact Rule/Semantic/Unified arithmetic across all regimes', () => {
		const { run } = runSummaryFixture('run_1', 0.1, 20)
		run.normalizerVersion = 'norm-ts-v3.0.0'
		run.invokeConfig = { hotwords: ['Speedo'] }

		// 1. Speech with minor semantic verdict + specialist metrics + audit
		const sample = sampleFixture()
		const scoreMinor = makeScore({
			extMetrics: {
				semanticJudgeSeverity: 'minor',
				semErrorRate: Number(((1 / 3) * 0.3).toFixed(6)),
				semanticReason: 'Minor phonetic substitution.',
				suspectedDirtyGt: false,
				bWer: 0.5,
				biasedErr: 1,
				biasedN: 2,
				uWer: 0.1,
				punctF1: 0.9,
				itnFspr: 1.0,
				tradSimpDiffCount: 1,
			},
			auditTag: 'confirmed_model_bug',
			auditNote: 'Needs glossary',
			hasLooping: 1,
			prematureCutoff: 1,
		})
		const derivMinor = buildSampleMerDerivation({ sample, score: scoreMinor }, run, 'normalized')
		expect(derivMinor.regime).toBe('speech')
		expect(derivMinor.rule.totalEdits).toBe(1)
		expect(derivMinor.rule.merPct).toBeCloseTo(33.333, 2)
		expect(derivMinor.semantic.formulaKind).toBe('weighted')
		expect(derivMinor.semantic.semMerPct).toBeCloseTo(10, 2)
		expect(derivMinor.unified.ruleContributionPct).toBeCloseTo(13.333, 2)
		expect(derivMinor.unified.semContributionPct).toBeCloseTo(6, 2)
		expect(derivMinor.unified.primaryMerPct).toBeCloseTo(19.333, 2)
		expect(derivMinor.unified.semanticDeltaPp).toBeLessThan(0)
		expect(derivMinor.activeTrackSummary.errorContributors).toHaveLength(1)
		expect(derivMinor.entities).toEqual([{ term: 'Speedo', hit: false }])
		expect(derivMinor.signals.rtfx).toBe(20)
		expect(derivMinor.signals.hasHotwords).toBe(true)
		expect(derivMinor.signals.hasLooping).toBe(true)
		expect(derivMinor.signals.auditTag).toBe('confirmed_model_bug')
		expect(derivMinor.signals.alignmentSource).toBe('mfa_gold')
		expect(derivMinor.signals.alignmentResolutionMs).toBe(10)
		expect(derivMinor.normalizationPair.show).toBe(true)

		const qwenAlignedSample = sampleFixture({
			alignmentMeta: {
				source: 'qwen3_fa_80ms',
				model: 'qwen3-forced-aligner-0.6b',
				resolutionMs: 80,
				zeroDurationCount: 2,
				clampedCount: 1,
				monotonicRepaired: true,
				healthScore: 0.72,
				alignedAt: '2026-12-14T00:00:00Z',
			},
		})
		const derivQfa = buildSampleMerDerivation(
			{
				sample: qwenAlignedSample,
				score: {
					...scoreMinor,
					wfcMedianMs: 390,
					stableLatencyMedianMs: 1150,
					extMetrics: {
						...scoreMinor.extMetrics,
						wbeMaeMs: 70.57,
						wtsRefCount: 182,
						wtsHypCount: 173,
						wtsTp100ms: 133,
						wtsTp50ms: null,
					},
				},
			},
			run,
			'normalized',
		)
		expect(derivQfa.signals.alignmentSource).toBe('qwen3_fa_80ms')
		expect(derivQfa.signals.alignmentResolutionMs).toBe(80)
		expect(derivQfa.signals.alignmentHealthScore).toBe(0.72)
		expect(derivQfa.signals.alignmentZeroDurationCount).toBe(2)
		expect(derivQfa.signals.alignmentClampedCount).toBe(1)
		expect(derivQfa.signals.revisionLagMedianMs).toBe(760)
		expect(derivQfa.signals.wbeMaeMs).toBe(70.57)
		expect(derivQfa.signals.wts100Pct).toBeCloseTo(74.9, 1)
		expect(derivQfa.signals.wts50Pct).toBeNull()
		const derivMfaWts = buildSampleMerDerivation(
			{
				sample,
				score: {
					...scoreMinor,
					extMetrics: {
						...scoreMinor.extMetrics,
						wtsRefCount: 10,
						wtsHypCount: 10,
						wtsTp50ms: 8,
						wtsTp100ms: 9,
					},
				},
			},
			run,
			'normalized',
		)
		expect(derivMfaWts.signals.wts50Pct).toBe(80)
		expect(derivMfaWts.signals.wts100Pct).toBe(90)

		// 2. Zero-cost exact match
		const exactScore = makeScore({
			normS: 0,
			normD: 0,
			normI: 0,
			normN: 3,
			normErrorRate: 0,
			fmtS: 1,
			fmtErrorRate: 0.25,
			extMetrics: {
				semanticJudgeSeverity: 'equivalent',
				semErrorRate: 0,
			},
		})
		const derivExact = buildSampleMerDerivation({ sample, score: exactScore }, run, 'normalized')
		expect(derivExact.semantic.formulaKind).toBe('zero_exact')
		expect(derivExact.formatted.isFormatOnlyDiff).toBe(true)
		expect(derivExact.unified.primaryMerPct).toBe(0)

		// 3. Semantic equivalence waiver on non-zero rule error
		const waivedScore = makeScore({
			extMetrics: {
				semanticJudgeSeverity: 'equivalent',
				semErrorRate: 0,
				semanticReason: 'Equivalent phrasing.',
			},
		})
		expect(
			buildSampleMerDerivation({ sample, score: waivedScore }, run, 'normalized').semantic
				.formulaKind,
		).toBe('waived')

		// 4. Critical severity with N > 0 bonus
		const criticalScore = makeScore({
			extMetrics: { semanticJudgeSeverity: 'critical', semErrorRate: 1 },
		})
		const derivCrit = buildSampleMerDerivation({ sample, score: criticalScore }, run, 'normalized')
		expect(derivCrit.semantic.formulaKind).toBe('critical_bonus')
		expect(derivCrit.semantic.criticalBonusPp).toBeCloseTo(66.67, 1)

		// 5. Pending semantic fallback to 100% Rule MER + null S/D/I/N fallback derivation from alignment steps
		const pendingScore = makeScore({
			normS: null,
			normD: null,
			normI: null,
			normN: null,
			extMetrics: null,
		})
		const derivPending = buildSampleMerDerivation({ sample, score: pendingScore }, run, 'formatted')
		expect(derivPending.semantic.formulaKind).toBe('pending')
		expect(derivPending.rule.s).toBe(1)
		expect(derivPending.rule.n).toBe(3)
		expect(derivPending.unified.usesFallbackRuleOnly).toBe(true)
		expect(derivPending.unified.primaryMerPct).toBeCloseTo(33.333, 2)

		// 6. Non-speech pass and false emission
		const nonSpeechSample = sampleFixture({
			groundTruth: {
				language: 'en',
				refFormatted: '',
				refSpoken: '',
				entities: [],
				isNonSpeechFixture: true,
			},
		})
		const nonSpeechFail = makeScore({ falseEmission: 1, normErrorRate: null, normN: 0 })
		expect(
			buildSampleMerDerivation({ sample: nonSpeechSample, score: nonSpeechFail }, run, 'normalized')
				.semantic.formulaKind,
		).toBe('non_speech_fail')
		const nonSpeechPass = makeScore({ falseEmission: 0, normErrorRate: null, normN: 0 })
		expect(
			buildSampleMerDerivation({ sample: nonSpeechSample, score: nonSpeechPass }, run, 'normalized')
				.semantic.formulaKind,
		).toBe('non_speech_pass')

		// 7. Call failed and Empty speech regimes
		const failedScore = makeScore({ callStatus: 'timeout', errorMessage: 'Timed out' })
		const derivFailed = buildSampleMerDerivation({ sample, score: failedScore }, run, 'normalized')
		expect(derivFailed.regime).toBe('call_failed')
		expect(derivFailed.semantic.formulaKind).toBe('call_failed')

		const emptyScore = makeScore({
			callStatus: 'empty',
			normS: 0,
			normD: 3,
			normI: 0,
			normN: 3,
			normErrorRate: 1,
			extMetrics: { semanticJudgeSeverity: 'critical', semErrorRate: 1 },
		})
		const derivEmpty = buildSampleMerDerivation({ sample, score: emptyScore }, run, 'normalized')
		expect(derivEmpty.regime).toBe('empty_speech')
		expect(derivEmpty.semantic.formulaKind).toBe('empty_speech')

		// 8. Decision 2 Audio Arbitration metadata & override display
		const arbScore = makeScore({
			extMetrics: {
				semanticJudgeSeverity: 'equivalent',
				semErrorRate: 0,
				suspectedDirtyGt: true,
				audioArbOutcome: 'gt_defective_hyp_faithful',
				audioArbModel: 'google/models/gemini-decision-2',
				audioArbFaithfulness: 3.58,
				audioArbDirtyGtProb: 0.98,
				audioArbHallucinationProb: 0.01,
				audioArbSeverity: 'equivalent',
				audioArbSeverityProb: 0.65,
				audioArbSeverityProbs: { equivalent: 0.65, minor: 0.16, moderate: 0.07, critical: 0.12 },
				audioArbOverrodeSemantic: true,
				textSemanticJudgeSeverity: 'critical',
				textSemErrorRate: 0.6,
			},
		})
		const derivArb = buildSampleMerDerivation({ sample, score: arbScore }, run, 'normalized')
		expect(derivArb.audioArbitration.arbitrated).toBe(true)
		expect(derivArb.audioArbitration.eligible).toBe(true)
		expect(derivArb.audioArbitration.outcome).toBe('gt_defective_hyp_faithful')
		expect(derivArb.audioArbitration.overrodeSemantic).toBe(true)
		expect(derivArb.audioArbitration.hypFaithfulness).toBe(3.58)
		expect(derivArb.audioArbitration.dirtyGtProbPct).toBeCloseTo(98, 1)
		expect(derivArb.audioArbitration.originalTextSeverity).toBe('critical')
		expect(derivArb.audioArbitration.originalTextSemMerPct).toBeCloseTo(60, 1)
	})
})
