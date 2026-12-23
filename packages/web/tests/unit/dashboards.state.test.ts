import { describe, expect, test } from 'bun:test'

import type {
	DatasetCatalogEntry,
	EvalMode,
	ProviderDescriptor,
	RunSummaryItem,
	SliceAggregateRecord,
} from '@speedo/shared'

import {
	buildDualTrackGapBars,
	buildModelSuiteHeatmap,
	buildSpecialistMetricsCards,
	buildStreamingTrianglePoints,
	buildSuiteDiscriminationData,
} from '../../src/viewmodels/dashboards.state.ts'
import { computeDualTrackModelScorecard } from '../../src/viewmodels/model-scorecard.state.ts'
import { runSummaryFixture } from './_fixtures.ts'

function makeProvider(params: {
	providerId: string
	displayName: string
	vendor: string
	supportsBatch: boolean
	supportsStreaming: boolean
	supportsWordTimestamps?: boolean
	hourlyUsd?: number
}): ProviderDescriptor {
	return {
		providerId: params.providerId,
		displayName: params.displayName,
		modelName: params.displayName,
		modelVersion: '1.0',
		adapterKind: 'azure-mai',
		location: 'cloud',
		configured: true,
		statusNote: 'Configured',
		description: 'Test provider',
		tags: ['asr'],
		supportedLanguages: ['en', 'zh'],
		capabilities: {
			supportsBatch: params.supportsBatch,
			supportsStreaming: params.supportsStreaming,
			supportsPartials: params.supportsStreaming,
			supportsDiarization: false,
			supportsWordTimestamps: params.supportsWordTimestamps ?? true,
			supportsContextualBiasing: true,
			outputsFormattedText: true,
			itnToggleable: false,
			supportsCleanMode: false,
			supportsCodeSwitching: true,
			supportsAutoLid: true,
			supportedSampleRates: [16000],
		},
		pricing: {
			ratePerHourUsd: params.hourlyUsd ?? 0.36,
			unitLabel: '/hr',
			billingModel: 'per_hour',
			notes: '',
		},
		integration: {
			vendorId: params.vendor,
			vendorName: params.vendor,
			family: 'test',
			protocol: 'REST',
			authMethod: 'token',
			configGroup: 'azureMai',
			endpointSummary: 'https://example.test',
		},
	}
}

function makeDataset(params: {
	datasetId: string
	name: string
	sampleCount: number
}): DatasetCatalogEntry {
	return {
		datasetId: params.datasetId,
		name: params.name,
		version: '1.0.0',
		relativeDir: params.datasetId,
		manifestSha256: 'sha',
		sampleCount: params.sampleCount,
		speechSampleCount: params.sampleCount,
		nonSpeechCount: 0,
		mfaWordAlignedSamples: params.sampleCount,
		totalDurationMs: params.sampleCount * 4000,
		tiers: { tier1_golden: params.sampleCount },
		slices: { en_clean: params.sampleCount },
		languages: { en: params.sampleCount },
		createdAt: '2026-01-01T00:00:00Z',
	}
}

function makeRun(params: {
	runId: string
	providerId: string
	datasetId: string
	mode: EvalMode
	normMer: number
	sampleCount?: number
	fmtMer?: number
	rtfxThroughput?: number | null
	ttftP50Ms?: number | null
	wfcP50Ms?: number | null
	stableLatencyP50Ms?: number | null
	stableLatencyP90Ms?: number | null
	endpointP50Ms?: number | null
	endpointP95Ms?: number | null
	neNormalizedMean?: number | null
	neFormattedMean?: number | null
	wbeMaeMs?: number | null
	wtsF1_100ms?: number | null
	extraSlices?: Array<{ sliceKey: string; sampleCount: number; normMer: number }>
}): RunSummaryItem {
	const base = runSummaryFixture(params.runId, params.normMer, params.rtfxThroughput ?? 10)
	const count = params.sampleCount ?? (params.datasetId === 'zh-en-mix' ? 60 : 100)
	base.run.providerId = params.providerId
	base.run.datasetId = params.datasetId
	base.run.mode = params.mode
	base.run.selectedSampleCount = count
	base.run.selector = { datasetId: params.datasetId }
	if (base.overall) {
		base.overall.sampleCount = count
		base.overall.fmtMer = params.fmtMer ?? params.normMer + 0.02
		base.overall.rtfxThroughput = params.rtfxThroughput ?? null
		base.overall.rtfxSampleP50 = params.rtfxThroughput ?? null
		base.overall.ttftP50Ms = params.ttftP50Ms ?? null
		base.overall.wfcP50Ms = params.wfcP50Ms ?? null
		base.overall.stableLatencyP50Ms = params.stableLatencyP50Ms ?? null
		base.overall.stableLatencyP90Ms = params.stableLatencyP90Ms ?? null
		base.overall.endpointP50Ms = params.endpointP50Ms ?? null
		base.overall.endpointP95Ms = params.endpointP95Ms ?? null
		base.overall.neNormalizedMean = params.neNormalizedMean ?? null
		base.overall.neFormattedMean = params.neFormattedMean ?? null
		if (params.wbeMaeMs !== undefined || params.wtsF1_100ms !== undefined) {
			base.overall.extMetrics = {
				...(base.overall.extMetrics ?? {}),
				...(params.wbeMaeMs !== undefined ? { wbeMaeMs: params.wbeMaeMs } : {}),
				...(params.wtsF1_100ms !== undefined ? { wtsF1_100ms: params.wtsF1_100ms } : {}),
			}
		}
	}
	const extra: SliceAggregateRecord[] = (params.extraSlices ?? []).map((sl) => ({
		...(base.overall as SliceAggregateRecord),
		sliceKey: sl.sliceKey,
		sampleCount: sl.sampleCount,
		speechSampleCount: sl.sampleCount,
		normMer: sl.normMer,
		fmtMer: sl.normMer + 0.01,
	}))
	return { ...base, slices: [base.overall as SliceAggregateRecord, ...extra] }
}

describe('Phase 4B: Rich Visual Dashboards ViewModel (TDD)', () => {
	const providers: ProviderDescriptor[] = [
		makeProvider({
			providerId: 'azure-mai-2.5',
			displayName: 'MAI-Transcribe-2.5',
			vendor: 'microsoft',
			supportsBatch: true,
			supportsStreaming: false,
		}),
		makeProvider({
			providerId: 'azure-mai-2',
			displayName: 'MAI-Transcribe-2',
			vendor: 'microsoft',
			supportsBatch: true,
			supportsStreaming: true,
		}),
		makeProvider({
			providerId: 'gemini-2.5-flash',
			displayName: 'Gemini 2.5 Flash',
			vendor: 'google',
			supportsBatch: true,
			supportsStreaming: false,
		}),
	]

	const datasets: DatasetCatalogEntry[] = [
		makeDataset({ datasetId: 'baseline-100', name: 'Baseline 100', sampleCount: 100 }),
		makeDataset({ datasetId: 'zh-en-mix', name: 'ZH-EN Mix', sampleCount: 60 }),
	]

	const runs: RunSummaryItem[] = [
		makeRun({
			runId: 'r_mai25_b1',
			providerId: 'azure-mai-2.5',
			datasetId: 'baseline-100',
			mode: 'batch',
			normMer: 0.04,
			fmtMer: 0.06,
			rtfxThroughput: 12.5,
			extraSlices: [
				{ sliceKey: 'slice:en_clean', sampleCount: 50, normMer: 0.02 },
				{ sliceKey: 'slice:zh_noisy', sampleCount: 50, normMer: 0.06 },
			],
		}),
		makeRun({
			runId: 'r_mai25_b2',
			providerId: 'azure-mai-2.5',
			datasetId: 'zh-en-mix',
			mode: 'batch',
			normMer: 0.08,
			fmtMer: 0.1,
			rtfxThroughput: 11.0,
		}),
		makeRun({
			runId: 'r_gem_b1',
			providerId: 'gemini-2.5-flash',
			datasetId: 'baseline-100',
			mode: 'batch',
			normMer: 0.12,
			fmtMer: 0.15,
			rtfxThroughput: 8.5,
			extraSlices: [
				{ sliceKey: 'slice:en_clean', sampleCount: 50, normMer: 0.03 },
				{ sliceKey: 'slice:zh_noisy', sampleCount: 50, normMer: 0.21 },
			],
		}),
		makeRun({
			runId: 'r_mai2_b1',
			providerId: 'azure-mai-2',
			datasetId: 'baseline-100',
			mode: 'batch',
			normMer: 0.055,
			fmtMer: 0.075,
			rtfxThroughput: 14.0,
		}),
		makeRun({
			runId: 'r_mai2_s1',
			providerId: 'azure-mai-2',
			datasetId: 'baseline-100',
			mode: 'streaming',
			normMer: 0.07,
			fmtMer: 0.095,
			ttftP50Ms: 220,
			wfcP50Ms: 310,
			stableLatencyP50Ms: 490,
			stableLatencyP90Ms: 680,
			endpointP50Ms: 420,
			endpointP95Ms: 790,
			neNormalizedMean: 0.06,
			neFormattedMean: 0.11,
		}),
		makeRun({
			runId: 'r_mai2_s2',
			providerId: 'azure-mai-2',
			datasetId: 'zh-en-mix',
			mode: 'streaming',
			normMer: 0.14,
			fmtMer: 0.18,
			ttftP50Ms: 380,
			wfcP50Ms: 520,
			stableLatencyP90Ms: 1420,
			endpointP50Ms: 690,
			endpointP95Ms: 1650,
			neNormalizedMean: 0.19,
			neFormattedMean: 0.25,
		}),
	]

	test('buildModelSuiteHeatmap produces Model × Suite matrix with heat scale, missing cells, and exclusions', () => {
		const matrix = buildModelSuiteHeatmap(providers, datasets, runs, [], 'batch', 'norm_mer')
		expect(matrix.suites.map((s) => s.datasetId)).toEqual(['baseline-100', 'zh-en-mix'])
		expect(matrix.rows.length).toBeGreaterThanOrEqual(3)
		const mai25Row = matrix.rows.find((r) => r.providerId === 'azure-mai-2.5')
		expect(mai25Row?.measuredCount).toBe(2)
		const cellB1 = mai25Row?.cells['baseline-100']
		expect(cellB1?.status).toBe('measured')
		expect(cellB1?.runId).toBe('r_mai25_b1')
		expect(cellB1?.displayValue).toBe('4.0%')
		expect(cellB1?.heat).toBe(0)

		const gemRow = matrix.rows.find((r) => r.providerId === 'gemini-2.5-flash')
		expect(gemRow?.cells['zh-en-mix']?.status).toBe('missing')
		expect(gemRow?.cells['baseline-100']?.heat).toBe(1)

		const withExcl = buildModelSuiteHeatmap(
			providers,
			datasets,
			runs,
			['r_gem_b1'],
			'batch',
			'norm_mer',
		)
		const gemAfter = withExcl.rows.find((r) => r.providerId === 'gemini-2.5-flash')
		expect(gemAfter?.cells['baseline-100']?.status).toBe('missing')

		const scoreMatrix = buildModelSuiteHeatmap(providers, datasets, runs, [], 'batch', 'score5')
		expect(scoreMatrix.rows[0]?.cells['baseline-100']?.displayValue).toMatch(/^\d\.\d{2}$/)
		const speedMatrix = buildModelSuiteHeatmap(providers, datasets, runs, [], 'batch', 'speed')
		expect(
			speedMatrix.rows.find((r) => r.providerId === 'azure-mai-2.5')?.cells['baseline-100']
				?.displayValue,
		).toBe('12.5x')
		const streamLatencyMatrix = buildModelSuiteHeatmap(
			providers,
			datasets,
			runs,
			[],
			'streaming',
			'speed',
		)
		expect(streamLatencyMatrix.rows.length).toBeGreaterThan(0)

		// Vocab filtering isolates +Vocab runs from default baseline matrix
		const vocabRun = makeRun({
			runId: 'r_mai25_vocab',
			providerId: 'azure-mai-2.5',
			datasetId: 'baseline-100',
			mode: 'batch',
			normMer: 0.015,
			rtfxThroughput: 12.0,
		})
		vocabRun.run.invokeConfig = {
			...vocabRun.run.invokeConfig,
			hotwords: ['OneDrive', 'Han-Yi'],
			hotwordSource: 'suite_glossary',
		}
		const runsWithVocab = [...runs, vocabRun]
		const baselineOnlyMatrix = buildModelSuiteHeatmap(
			providers,
			datasets,
			runsWithVocab,
			[],
			'batch',
			'norm_mer',
			'baseline',
		)
		expect(
			baselineOnlyMatrix.rows.find((r) => r.providerId === 'azure-mai-2.5')?.cells['baseline-100']
				?.runId,
		).toBe('r_mai25_b1')
		expect(
			baselineOnlyMatrix.rows.find((r) => r.providerId === 'azure-mai-2.5')?.cells['baseline-100']
				?.hasVocab,
		).toBe(false)

		const vocabOnlyMatrix = buildModelSuiteHeatmap(
			providers,
			datasets,
			runsWithVocab,
			[],
			'batch',
			'norm_mer',
			'vocab',
		)
		const vocabCell = vocabOnlyMatrix.rows.find((r) => r.providerId === 'azure-mai-2.5')?.cells[
			'baseline-100'
		]
		expect(vocabCell?.runId).toBe('r_mai25_vocab')
		expect(vocabCell?.hasVocab).toBe(true)
		expect(vocabCell?.hotwordCount).toBe(2)

		const allVocabMatrix = buildModelSuiteHeatmap(
			providers,
			datasets,
			runsWithVocab,
			[],
			'batch',
			'norm_mer',
			'all',
		)
		expect(
			allVocabMatrix.rows.find((r) => r.providerId === 'azure-mai-2.5')?.cells['baseline-100']
				?.runId,
		).toBe('r_mai25_vocab')
		expect(
			allVocabMatrix.rows.find((r) => r.providerId === 'azure-mai-2.5')?.avgDisplayValue,
		).toMatch(/%$/)

		// Vocab delta mode shows paired pp lift per glossary suite and marks non-biasing models unsupported
		const baseProvider = providers[0] as ProviderDescriptor
		const providersWithNoVocab: ProviderDescriptor[] = [
			...providers,
			{
				...baseProvider,
				providerId: 'cohere-no-vocab',
				displayName: 'Cohere No Vocab',
				capabilities: { ...baseProvider.capabilities, supportsContextualBiasing: false },
			},
		]
		const deltaMatrix = buildModelSuiteHeatmap(
			providersWithNoVocab,
			datasets,
			runsWithVocab,
			[],
			'batch',
			'norm_mer',
			'vocab_delta',
		)
		const maiDeltaRow = deltaMatrix.rows.find((r) => r.providerId === 'azure-mai-2.5')
		expect(maiDeltaRow?.cells['baseline-100']?.displayValue).toBe('-2.5pp')
		expect(maiDeltaRow?.avgDisplayValue).toBe('-2.5pp')
		expect(
			deltaMatrix.rows.find((r) => r.providerId === 'cohere-no-vocab')?.cells['baseline-100']
				?.status,
		).toBe('unsupported')
		expect(
			streamLatencyMatrix.rows.find((r) => r.providerId === 'azure-mai-2')?.cells['baseline-100']
				?.displayValue,
		).toBe('680ms')

		// Partial-slice run (<90% of suite samples) must NOT fill a missing full-suite heatmap cell
		const partialSliceRun = makeRun({
			runId: 'r_gem_partial_10',
			providerId: 'gemini-2.5-flash',
			datasetId: 'zh-en-mix',
			mode: 'batch',
			sampleCount: 10,
			normMer: 0.01,
		})
		const withPartial = buildModelSuiteHeatmap(
			providers,
			datasets,
			[...runs, partialSliceRun],
			[],
			'batch',
			'norm_mer',
		)
		expect(
			withPartial.rows.find((r) => r.providerId === 'gemini-2.5-flash')?.cells['zh-en-mix']?.status,
		).toBe('missing')

		// Alignment heatmap metric: Batch shows WBE MAE (marking non-timestamp models unsupported), Streaming shows Revision Lag
		const batchRunsWithWbe = [
			makeRun({
				runId: 'r_mai25_wbe',
				providerId: 'azure-mai-2.5',
				datasetId: 'baseline-100',
				mode: 'batch',
				normMer: 0.04,
				wbeMaeMs: 82.4,
				wtsF1_100ms: 0.78,
			}),
			...runs,
		]
		const batchAlignMatrix = buildModelSuiteHeatmap(
			[
				...providers,
				makeProvider({
					providerId: 'qwen-no-ts',
					displayName: 'Qwen No TS',
					vendor: 'qwen',
					supportsBatch: true,
					supportsStreaming: false,
					supportsWordTimestamps: false,
				}),
			],
			datasets,
			batchRunsWithWbe,
			[],
			'batch',
			'alignment',
		)
		const maiAlignCell = batchAlignMatrix.rows.find((r) => r.providerId === 'azure-mai-2.5')?.cells[
			'baseline-100'
		]
		expect(maiAlignCell?.displayValue).toBe('82ms')
		expect(maiAlignCell?.subLabel).toBe('WTS100 78%')
		expect(
			batchAlignMatrix.rows.find((r) => r.providerId === 'azure-mai-2.5')?.avgDisplayValue,
		).toBe('82ms')
		expect(
			batchAlignMatrix.rows.find((r) => r.providerId === 'qwen-no-ts')?.cells['baseline-100']
				?.status,
		).toBe('unsupported')
		expect(
			batchAlignMatrix.rows.find((r) => r.providerId === 'qwen-no-ts')?.cells['baseline-100']
				?.subLabel,
		).toBe('No Timestamps')

		const streamAlignMatrix = buildModelSuiteHeatmap(
			providers,
			datasets,
			runs,
			[],
			'streaming',
			'alignment',
		)
		const streamAlignCell = streamAlignMatrix.rows.find((r) => r.providerId === 'azure-mai-2')
			?.cells['baseline-100']
		expect(streamAlignCell?.displayValue).toBe('+180ms')
		expect(streamAlignCell?.subLabel).toBe('WFC 310→490')
		expect(
			streamAlignMatrix.rows.find((r) => r.providerId === 'azure-mai-2')?.avgDisplayValue,
		).toBe('+180ms')
	})

	test('buildStreamingTrianglePoints extracts Latency × MER × Semantic NE Flicker bubbles with Pareto flags', () => {
		const points = buildStreamingTrianglePoints(runs, providers, [])
		expect(points).toHaveLength(2)
		const fast = points.find((p) => p.runId === 'r_mai2_s1')
		const slow = points.find((p) => p.runId === 'r_mai2_s2')
		expect(fast?.latencyMs).toBe(680)
		expect(fast?.normMerPct).toBeCloseTo(7.0, 1)
		expect(fast?.semanticNePct).toBeCloseTo(6.0, 1)
		expect(fast?.pareto).toBe(true)
		expect(fast?.wfcP50Ms).toBe(310)
		expect(fast?.stableP50Ms).toBe(490)
		expect(fast?.revisionLagP50Ms).toBe(180)
		expect(slow?.pareto).toBe(false)
		expect(slow?.bubbleSize).toBeGreaterThan(fast?.bubbleSize ?? 0)

		// Fallback to endpointP95 and ttftP50 when stableLatencyP90 is unavailable
		const noMfaRuns = [
			makeRun({
				runId: 'r_ep',
				providerId: 'azure-mai-2',
				datasetId: 'baseline-100',
				mode: 'streaming',
				normMer: 0.08,
				endpointP95Ms: 910,
			}),
			makeRun({
				runId: 'r_ttft',
				providerId: 'azure-mai-2',
				datasetId: 'baseline-100',
				mode: 'streaming',
				normMer: 0.09,
				ttftP50Ms: 280,
			}),
		]
		const fb = buildStreamingTrianglePoints(noMfaRuns, providers, [])
		expect(fb.find((p) => p.runId === 'r_ep')?.latencySource).toBe('endpoint_p95')
		expect(fb.find((p) => p.runId === 'r_ttft')?.latencySource).toBe('ttft_p50')
	})

	test('buildSpecialistMetricsCards formats Phase 3 extMetrics cleanly and omits missing metrics', () => {
		expect(buildSpecialistMetricsCards(null)).toEqual([])
		expect(buildSpecialistMetricsCards({})).toEqual([])
		const cards = buildSpecialistMetricsCards({
			bWer: 0.04,
			uWer: 0.06,
			punctF1: 0.88,
			itnFspr: 0.96,
			wbeMaeMs: 24.5,
			wtsF1_20ms: 0.72,
			wtsF1_50ms: 0.91,
			wtsF1_100ms: 0.97,
			longformMerDegradation: 0.032,
			cpWer: 0.11,
			tcpWer: 0.145,
		})
		const ids = cards.map((c) => c.id)
		expect(ids).toEqual([
			'bwer',
			'uwer',
			'punctF1',
			'itnFspr',
			'wbeMae',
			'wtsF1',
			'longformDeg',
			'cpWer',
		])
		expect(cards.find((c) => c.id === 'bwer')?.value).toBe('4.0%')
		expect(cards.find((c) => c.id === 'itnFspr')?.tone).toBe('success')
		expect(cards.find((c) => c.id === 'wtsF1')?.value).toBe('91.0%')
		expect(cards.find((c) => c.id === 'longformDeg')?.value).toBe('+3.2%')
		expect(cards.find((c) => c.id === 'cpWer')?.value).toBe('11.0% / 14.5%')

		// Dual-Ruler cards (Unified MER, Sem-MER, CER, Trad↔Simp Diffs)
		const dualCards = buildSpecialistMetricsCards({
			unifiedMer: 0.052,
			unifiedAccuracyPct: 94.8,
			semMer: 0.035,
			semanticWaivedRate: 0.42,
			criticalErrorRate: 0.025,
			suspectedDirtyGtCount: 2,
			tradSimpDiffCount: 148,
		})
		expect(dualCards.map((c) => c.id)).toEqual([
			'unifiedMer',
			'semMer',
			'criticalErrorRate',
			'tradSimpDiffs',
		])
		expect(dualCards.find((c) => c.id === 'unifiedMer')?.value).toBe('5.20%')
		expect(dualCards.find((c) => c.id === 'semMer')?.subLabel).toContain('Waived 42%')
		expect(dualCards.find((c) => c.id === 'criticalErrorRate')?.subLabel).toContain('Dirty GT 2')
		expect(dualCards.find((c) => c.id === 'tradSimpDiffs')?.value).toBe('148')

		// Qwen3-FA-only suite omits wtsF1_50ms while retaining wtsF1_100ms
		const qwenFaCards = buildSpecialistMetricsCards({
			wbeMaeMs: 112.4,
			wtsF1_100ms: 0.64,
		})
		expect(qwenFaCards.map((c) => c.id)).toEqual(['wbeMae', 'wtsF1'])
		expect(qwenFaCards.find((c) => c.id === 'wtsF1')?.label).toBe('Timestamp F1 @100ms')
		expect(qwenFaCards.find((c) => c.id === 'wtsF1')?.value).toBe('64.0%')
		expect(qwenFaCards.find((c) => c.id === 'wtsF1')?.subLabel).toContain('Qwen3-FA')
	})

	test('buildDualTrackGapBars compares shared axes between Batch and Streaming scorecards', () => {
		const mai2Runs = runs.filter((r) => r.run.providerId === 'azure-mai-2')
		const dual = computeDualTrackModelScorecard(mai2Runs)
		const bars = buildDualTrackGapBars(dual)
		expect(bars.length).toBeGreaterThanOrEqual(5)
		const acc = bars.find((b) => b.id === 'accuracy')
		expect(acc).toBeDefined()
		expect(acc?.batchScore).toBeGreaterThan(0)
		expect(acc?.streamingScore).toBeGreaterThan(0)
		expect(acc?.delta).toBeCloseTo((acc?.streamingScore ?? 0) - (acc?.batchScore ?? 0), 2)

		const singleDual = computeDualTrackModelScorecard(
			runs.filter((r) => r.run.providerId === 'azure-mai-2.5'),
		)
		expect(buildDualTrackGapBars(singleDual)).toEqual([])
	})

	test('buildSuiteDiscriminationData ranks slices by model spread (discrimination power) and mean difficulty', () => {
		const rows = buildSuiteDiscriminationData('baseline-100', runs, [])
		expect(rows).toHaveLength(2)
		expect(rows[0]?.sliceName).toBe('zh_noisy')
		expect(rows[0]?.spreadPct).toBeCloseTo(15.0, 1)
		expect(rows[0]?.meanMerPct).toBeCloseTo(13.5, 1)
		expect(rows[0]?.modelCount).toBe(2)
		expect(rows[0]?.discrimination).toBe('high')
		expect(rows[1]?.sliceName).toBe('en_clean')
		expect(rows[1]?.discrimination).toBe('low')
		expect(buildSuiteDiscriminationData('missing-suite', runs, [])).toEqual([])
	})
})
