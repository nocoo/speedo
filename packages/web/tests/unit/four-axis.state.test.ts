import { describe, expect, test } from 'bun:test'

import {
	DEFAULT_UMER_WEIGHT_CONFIG,
	type EvalRunRecord,
	type RunDimensionRecord,
	type RunSummaryItem,
	UMER_WEIGHT_PRESETS,
	VOCAB_NONE_ID,
	type VocabVersionRecord,
} from '@speedo/shared'

import { buildModelSuiteHeatmap } from '../../src/viewmodels/dashboards.state.ts'
import {
	buildActiveVocabMap,
	buildSuiteVocabHistory,
	computeVocabVersionDiff,
	evaluateRunUmer,
	formatUmerWeightSummary,
	getRunModelParamsInfo,
	matchesParamVariantFilter,
	matchesVocabAxis,
	normalizeRuleSemWeights,
	resolvePrimaryMerForConfig,
	resolveRunDimensions,
} from '../../src/viewmodels/four-axis.state.ts'
import { buildLeaderboardRows } from '../../src/viewmodels/leaderboard-compare.state.ts'
import { buildModelStandings } from '../../src/viewmodels/leaderboard-insights.state.ts'
import { buildSampleMerDerivation } from '../../src/viewmodels/mer-derivation.state.ts'
import { getRunVocabInfo } from '../../src/viewmodels/run-identity.state.ts'
import { runSummaryFixture, sampleFixture } from './_fixtures.ts'

function mkVocab(overrides: Partial<VocabVersionRecord>): VocabVersionRecord {
	return {
		vocabId: 'glos:ds1:active',
		datasetId: 'ds1',
		kind: 'suite_glossary',
		versionLabel: 'v2.0.0',
		contentSha256: 'active',
		termCount: 2,
		hasLangBuckets: true,
		terms: ['Copilot', 'Teams'],
		source: 'manual',
		modelUsed: 'glossary.json@2.0.0',
		summary: 'Current glossary',
		isActive: true,
		createdAt: '2026-12-28T00:00:00Z',
		...overrides,
	}
}

describe('4-Axis Orthogonal ViewModel (four-axis.state.ts)', () => {
	test('evaluates dynamic UMER weights, audio arb mode, strict vs provisional missingness, and health', () => {
		const item = runSummaryFixture('run_arb', 0.1, 40)
		item.dimensions = {
			rule_mer: {
				runId: 'run_arb',
				dimensionId: 'rule_mer',
				sliceKey: 'ALL',
				status: 'computed',
				value: 0.1,
				evaluatorVersion: 'norm-ts-v3.0.0',
				evaluatedCount: 10,
				eligibleCount: 10,
				details: {},
				computedAt: '2026-12-28T00:00:00Z',
			},
			sem_mer: {
				runId: 'run_arb',
				dimensionId: 'sem_mer',
				sliceKey: 'ALL',
				status: 'computed',
				value: 0.04,
				evaluatorVersion: 'sem-judge-v1.0.0',
				evaluatedCount: 10,
				eligibleCount: 10,
				details: { semMerText: 0.08, arbSemMer: 0.04 },
				computedAt: '2026-12-28T00:00:00Z',
			},
		}

		// Default 40/60 prefer_available: 0.4 * 0.10 + 0.6 * 0.04 = 0.064
		const defEval = evaluateRunUmer(item, DEFAULT_UMER_WEIGHT_CONFIG)
		expect(defEval.umer.value).toBeCloseTo(0.064, 5)
		expect(defEval.usedAudioArb).toBe(true)
		expect(defEval.semMer).toBe(0.04)
		expect(defEval.semMerText).toBe(0.08)
		expect(defEval.arbSemMer).toBe(0.04)
		expect(defEval.health).toBe('healthy')

		// Text-only 40/60: 0.4 * 0.10 + 0.6 * 0.08 = 0.088
		const textOnly = evaluateRunUmer(item, {
			...DEFAULT_UMER_WEIGHT_CONFIG,
			audioArbMode: 'text_only',
		})
		expect(textOnly.umer.value).toBeCloseTo(0.088, 5)
		expect(textOnly.usedAudioArb).toBe(false)
		expect(textOnly.semMer).toBe(0.08)

		// Rule-only 100/0: 0.10
		const rulePreset = UMER_WEIGHT_PRESETS.find((p) => p.id === 'literal_100_0')!
		expect(evaluateRunUmer(item, rulePreset).umer.value).toBeCloseTo(0.1, 5)

		// Missing Sem MER under strict vs provisional
		const pendingRun = runSummaryFixture('run_pending', 0.12, 50)
		const strictRes = resolvePrimaryMerForConfig(pendingRun, DEFAULT_UMER_WEIGHT_CONFIG)
		expect(strictRes.status).toBe('missing_dimension')
		expect(strictRes.value).toBeNull()
		expect(strictRes.provisionalEstimate).toBeCloseTo(0.12, 5)
		expect(strictRes.missingDimensions).toEqual(['sem_mer'])

		const provRes = resolvePrimaryMerForConfig(pendingRun, {
			...DEFAULT_UMER_WEIGHT_CONFIG,
			missingPolicy: 'provisional',
		})
		expect(provRes.value).toBeCloseTo(0.12, 5)
		expect(resolveRunDimensions(pendingRun).rule_mer?.value).toBe(0.12)
	})

	test('filters model param variants and vocab axis versions accurately', () => {
		const activeVocab = mkVocab({})
		const histVocab = mkVocab({
			vocabId: 'glos:ds1:hist1',
			versionLabel: 'hist-1',
			isActive: false,
			hasLangBuckets: false,
			terms: ['Copilot', 'LegacyTerm'],
			createdAt: '2026-12-20T00:00:00Z',
		})
		const activeMap = buildActiveVocabMap([activeVocab, histVocab])

		const baseRun = runSummaryFixture('r_base', 0.08, 40)
		baseRun.run.datasetId = 'ds1'
		baseRun.run.vocabId = VOCAB_NONE_ID

		const activeRun = runSummaryFixture('r_active', 0.05, 40)
		activeRun.run.datasetId = 'ds1'
		activeRun.run.vocabId = activeVocab.vocabId
		activeRun.vocab = activeVocab
		activeRun.run.invokeConfig = {
			hotwords: activeVocab.terms,
			hotwordSource: 'suite_glossary',
			transcribeStyle: 'verbatim',
		}

		const histRun = runSummaryFixture('r_hist', 0.06, 40)
		histRun.run.datasetId = 'ds1'
		histRun.run.vocabId = histVocab.vocabId
		histRun.vocab = histVocab
		histRun.run.invokeConfig = { hotwords: histVocab.terms, hotwordSource: 'suite_glossary' }

		expect(matchesParamVariantFilter(baseRun.run, false)).toBe(true)
		expect(matchesParamVariantFilter(activeRun.run, false)).toBe(false)
		expect(matchesParamVariantFilter(activeRun.run, true)).toBe(true)
		expect(getRunModelParamsInfo(activeRun.run).label).toContain('Verbatim')

		expect(matchesVocabAxis(baseRun, 'baseline', activeMap)).toBe(true)
		expect(matchesVocabAxis(activeRun, 'baseline', activeMap)).toBe(false)
		expect(matchesVocabAxis(activeRun, 'active_latest', activeMap)).toBe(true)
		expect(matchesVocabAxis(histRun, 'active_latest', activeMap)).toBe(false)
		expect(matchesVocabAxis(histRun, 'any_vocab', activeMap)).toBe(true)
		expect(matchesVocabAxis(histRun, 'pinned', activeMap, histVocab.vocabId)).toBe(true)
		expect(matchesVocabAxis(activeRun, 'pinned', activeMap, histVocab.vocabId)).toBe(false)
		expect(matchesVocabAxis(baseRun, 'pinned', activeMap, VOCAB_NONE_ID)).toBe(true)
		expect(matchesVocabAxis(activeRun, 'all', activeMap)).toBe(true)

		// Version-aware vocab info
		const activeInfo = getRunVocabInfo(activeRun.run, activeVocab)
		expect(activeInfo.shortLabel).toBe('v2.0.0 · 2')
		expect(activeInfo.hasLangBuckets).toBe(true)
		const histInfo = getRunVocabInfo(histRun.run, histVocab)
		expect(histInfo.shortLabel).toBe('hist-1 · 2')

		// Diff & Suite History
		const diff = computeVocabVersionDiff(activeVocab.terms, histVocab.terms)
		expect(diff).toEqual({ added: ['Teams'], removed: ['LegacyTerm'], unchangedCount: 1 })
		const history = buildSuiteVocabHistory(
			'ds1',
			[histVocab, activeVocab],
			[baseRun, activeRun, histRun],
		)
		expect(history.map((h) => h.vocab.versionLabel)).toEqual(['v2.0.0', 'hist-1'])
		expect(history[0]?.runCount).toBe(1)
		expect(history[0]?.diffVsActive).toBeNull()
		expect(history[1]?.diffVsActive?.added).toEqual(['Teams'])
		expect(history[1]?.diffVsActive?.removed).toEqual(['LegacyTerm'])
	})

	test('normalizes weights and threads dynamic UMER into standings, rows, heatmap, and replay derivation', () => {
		expect(normalizeRuleSemWeights(35)).toEqual({ rule_mer: 0.35, sem_mer: 0.65 })
		expect(normalizeRuleSemWeights(120)).toEqual({ rule_mer: 1, sem_mer: 0 })
		expect(formatUmerWeightSummary(DEFAULT_UMER_WEIGHT_CONFIG)).toBe('40/60')
		expect(
			formatUmerWeightSummary({
				...DEFAULT_UMER_WEIGHT_CONFIG,
				weights: { rule_mer: 0, sem_mer: 0 },
			}),
		).toBe('0 / 0')

		const mkJudged = (
			runId: string,
			providerId: string,
			rule: number,
			sem: number | null,
		): RunSummaryItem => {
			const r = runSummaryFixture(runId, rule, 50)
			r.run.providerId = providerId
			r.run.datasetId = 'ds1'
			const dims: Record<string, RunDimensionRecord> = {
				rule_mer: {
					runId,
					dimensionId: 'rule_mer',
					sliceKey: 'ALL',
					status: 'computed',
					value: rule,
					evaluatorVersion: 'v3',
					evaluatedCount: 10,
					eligibleCount: 10,
					details: {},
					computedAt: '',
				},
				sem_mer: {
					runId,
					dimensionId: 'sem_mer',
					sliceKey: 'ALL',
					status: sem !== null ? 'computed' : 'pending',
					value: sem,
					evaluatorVersion: 'v1',
					evaluatedCount: sem !== null ? 10 : 0,
					eligibleCount: 10,
					details: { semMerText: sem },
					computedAt: '',
				},
			}
			r.dimensions = dims
			return r
		}

		// Model A has lower Rule MER (4%) but higher Sem MER (12%)
		// Model B has higher Rule MER (10%) but lower Sem MER (2%)
		// Model C has only Rule MER (3%) and is missing Sem MER
		const runA = mkJudged('rA', 'model-a', 0.04, 0.12)
		const runB = mkJudged('rB', 'model-b', 0.1, 0.02)
		const runC = mkJudged('rC', 'model-c', 0.03, null)

		// Default 40/60 strict: B (5.2%) beats A (8.8%), C is missing Sem MER and ranked after
		const defStandings = buildModelStandings({
			providers: [],
			datasets: [],
			runs: [runA, runB, runC],
			excludedRunIds: [],
			trackMode: 'batch',
			vocabAxisMode: 'all',
			umerConfig: DEFAULT_UMER_WEIGHT_CONFIG,
		})
		expect(defStandings[0]?.providerId).toBe('model-b')
		expect(defStandings[0]?.avgUnifiedMerPct).toBeCloseTo(5.2, 1)
		expect(defStandings[1]?.providerId).toBe('model-a')
		expect(defStandings[2]?.providerId).toBe('model-c')
		expect(defStandings[2]?.avgUnifiedMerPct).toBeNull()
		expect(defStandings[2]?.missingSemCount).toBe(1)
		expect(defStandings[2]?.pendingSemRunIds).toEqual(['rC'])

		// Rule-only 100/0: C (3%) beats A (4%) beats B (10%)!
		const ruleOnly = UMER_WEIGHT_PRESETS.find((p) => p.id === 'literal_100_0')!
		const ruleStandings = buildModelStandings({
			providers: [],
			datasets: [],
			runs: [runA, runB, runC],
			excludedRunIds: [],
			trackMode: 'batch',
			vocabAxisMode: 'all',
			umerConfig: ruleOnly,
		})
		expect(ruleStandings.map((s) => s.providerId)).toEqual(['model-c', 'model-a', 'model-b'])

		// Leaderboard rows & heatmap honor strict missingness
		const rows = buildLeaderboardRows({
			runs: [runA, runB, runC],
			mode: 'batch',
			track: 'normalized',
			umerConfig: DEFAULT_UMER_WEIGHT_CONFIG,
		})
		expect(rows.find((r) => r.runId === 'rC')?.umerStatus).toBe('missing_dimension')
		expect(rows.find((r) => r.runId === 'rC')?.merPct).toBeNull()
		expect(rows.find((r) => r.runId === 'rC')?.provisionalMerPct).toBe(3)

		const heat = buildModelSuiteHeatmap(
			[],
			[
				{
					datasetId: 'ds1',
					name: 'DS1',
					version: '1.0',
					relativeDir: 'ds1',
					manifestSha256: 'm',
					sampleCount: 10,
					speechSampleCount: 10,
					nonSpeechCount: 0,
					mfaWordAlignedSamples: 0,
					totalDurationMs: 10000,
					tiers: {},
					slices: {},
					languages: {},
					createdAt: '',
				},
			],
			[runA, runB, runC],
			[],
			'batch',
			'norm_mer',
			'all',
			'en',
			{ umerConfig: DEFAULT_UMER_WEIGHT_CONFIG },
		)
		const cCell = heat.rows.find((r) => r.providerId === 'model-c')?.cells.ds1
		expect(cCell?.umerStatus).toBe('missing_dimension')
		expect(cCell?.displayValue).toBe('~3.0%')

		// Replay derivation honors dynamic weights & audioArbMode
		const sample = sampleFixture()
		const run: EvalRunRecord = runA.run
		const deriv = buildSampleMerDerivation(
			{
				sample,
				score: {
					runId: 'rA',
					sampleId: sample.sampleId,
					callStatus: 'ok',
					errorMessage: null,
					hypRaw: 'hello world',
					hypNormalized: 'hello world',
					normAlignment: [],
					fmtAlignment: [],
					normS: 0,
					normD: 1,
					normI: 0,
					normN: 3,
					normErrorRate: 0.2,
					fmtS: 0,
					fmtD: 1,
					fmtI: 0,
					fmtN: 3,
					fmtErrorRate: 0.2,
					entityTotal: 1,
					entityHits: 0,
					tail3ExactMatch: 0,
					falseEmission: 0,
					hasLooping: 0,
					wallElapsedMs: 100,
					engineDecodeMs: 50,
					ttftMs: null,
					wfcMedianMs: null,
					stableLatencyMedianMs: null,
					endpointLatencyMs: null,
					prematureCutoff: 0,
					neFormatted: null,
					neNormalized: null,
					wordTimings: [],
					extMetrics: {
						semanticJudgeSeverity: 'minor',
						semErrorRate: 0.04,
						textSemErrorRate: 0.1,
						audioArbOutcome: 'phonetic_equivalent',
						audioArbOverrodeSemantic: true,
					},
				},
			},
			run,
			'normalized',
			{
				id: 'custom:50_50',
				label: 'Balanced 50/50',
				weights: { rule_mer: 0.5, sem_mer: 0.5 },
				audioArbMode: 'text_only',
				missingPolicy: 'strict',
			},
		)
		expect(deriv.unified.ruleWeightPct).toBe(50)
		expect(deriv.unified.semWeightPct).toBe(50)
		expect(deriv.semantic.semMerPct).toBeCloseTo(10, 2)
		expect(deriv.unified.primaryMerPct).toBeCloseTo(15, 2)
	})
})
