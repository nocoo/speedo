import { describe, expect, test } from 'bun:test'

import type {
	DatasetCatalogEntry,
	EvalMode,
	ProviderDescriptor,
	RunSummaryItem,
} from '@speedo/shared'

import {
	buildModelStandings,
	buildOperatingRegimeMatrix,
	buildScenarioChampions,
	filterDatasetsByScope,
	filterRunsByDatasets,
	hasMixedSuiteSizes,
	isFullSuiteRun,
	resolveDefaultLeaderboardScope,
} from '../../src/viewmodels/leaderboard-insights.state.ts'
import { runSummaryFixture } from './_fixtures.ts'

function mkProvider(params: {
	providerId: string
	displayName: string
	vendorId: string
	vendorName: string
	location: 'cloud' | 'local'
	ratePerHourUsd: number
	supportsBatch?: boolean
	supportsStreaming?: boolean
	supportsVocab?: boolean
	hotwordMaxTerms?: number | null
}): ProviderDescriptor {
	return {
		providerId: params.providerId,
		displayName: params.displayName,
		modelName: params.providerId,
		modelVersion: '1.0',
		adapterKind: params.location === 'local' ? 'openai-whisper-http' : 'azure-mai-fast',
		location: params.location,
		configured: true,
		statusNote: 'Ready',
		description: 'test',
		tags: [],
		supportedLanguages: ['en', 'zh'],
		capabilities: {
			supportsBatch: params.supportsBatch ?? true,
			supportsStreaming: params.supportsStreaming ?? false,
			supportsPartials: params.supportsStreaming ?? false,
			supportsDiarization: false,
			supportsWordTimestamps: true,
			supportsContextualBiasing: params.supportsVocab ?? true,
			hotwordMaxTerms: params.hotwordMaxTerms ?? (params.supportsVocab === false ? 0 : 1000),
			hotwordLimitLabel: params.supportsVocab === false ? 'Not Supported' : 'Up to 1,000 terms',
			hotwordMechanism: params.supportsVocab === false ? 'none' : 'phrase_list',
			outputsFormattedText: true,
			itnToggleable: false,
			supportsCleanMode: false,
			supportsCodeSwitching: true,
			supportsAutoLid: true,
			supportedSampleRates: [16000],
		},
		pricing: {
			ratePerHourUsd: params.ratePerHourUsd,
			unitLabel: params.ratePerHourUsd === 0 ? 'Local (Free)' : `$${params.ratePerHourUsd}/hr`,
			billingModel: params.ratePerHourUsd === 0 ? 'local_free' : 'per_hour',
			notes: '',
		},
		integration: {
			vendorId: params.vendorId,
			vendorName: params.vendorName,
			family: params.vendorName,
			protocol: 'REST',
			authMethod: 'None',
			configGroup: 'localEngine',
			endpointSummary: 'http://127.0.0.1:37070/v1',
		},
	}
}

function mkDataset(
	datasetId: string,
	sampleCount: number,
	hasGlossary = false,
): DatasetCatalogEntry {
	return {
		datasetId,
		name: datasetId,
		version: '1.0.0',
		relativeDir: datasetId,
		manifestSha256: `sha-${datasetId}`,
		sampleCount,
		speechSampleCount: sampleCount,
		nonSpeechCount: 0,
		mfaWordAlignedSamples: 0,
		totalDurationMs: sampleCount * 3000,
		tiers: { tier1_golden: sampleCount },
		slices: { s1: sampleCount },
		languages: { en: sampleCount },
		createdAt: '2026-12-11T00:00:00Z',
		...(hasGlossary
			? {
					glossary: {
						datasetId,
						terms: ['Copilot', 'OneDrive'],
						source: 'ai' as const,
						summary: 'Enterprise nouns',
						modelUsed: 'group/workflow',
						updatedAt: '2026-12-11T00:00:00Z',
					},
				}
			: {}),
	}
}

function mkRun(params: {
	runId: string
	providerId: string
	datasetId: string
	mode: EvalMode
	sampleCount: number
	mer: number
	cer?: number
	rtfx?: number | null
	hotwords?: string[]
	stableP90Ms?: number | null
	wfcP50Ms?: number | null
	stableP50Ms?: number | null
	wbeMaeMs?: number | null
	wtsF1_100ms?: number | null
	ttftP50Ms?: number | null
	neMean?: number | null
	falseEmissionRate?: number
}): RunSummaryItem {
	const item = runSummaryFixture(params.runId, params.mer, params.rtfx ?? 30)
	item.run.providerId = params.providerId
	item.run.datasetId = params.datasetId
	item.run.mode = params.mode
	item.run.selectedSampleCount = params.sampleCount
	item.run.selectedSamplesSha256 = `sha-set-${params.datasetId}`
	if (params.hotwords && params.hotwords.length > 0) {
		item.run.invokeConfig = {
			...item.run.invokeConfig,
			hotwords: params.hotwords,
			hotwordSource: 'suite_glossary',
		}
	}
	if (item.overall) {
		item.overall.sampleCount = params.sampleCount
		item.overall.normMer = params.mer
		item.overall.falseEmissionRate = params.falseEmissionRate ?? 0
		item.overall.rtfxThroughput = params.rtfx ?? null
		item.overall.rtfxSampleP50 = params.rtfx ?? null
		item.overall.wfcP50Ms = params.wfcP50Ms ?? null
		item.overall.stableLatencyP50Ms = params.stableP50Ms ?? null
		item.overall.stableLatencyP90Ms = params.stableP90Ms ?? null
		item.overall.ttftP50Ms = params.ttftP50Ms ?? null
		item.overall.neNormalizedMean = params.neMean ?? null
		item.overall.extMetrics = {
			unifiedMer: params.mer,
			semMer: params.mer * 0.9,
			criticalErrorRate: params.cer ?? 0.01,
			...(params.wbeMaeMs !== undefined ? { wbeMaeMs: params.wbeMaeMs } : {}),
			...(params.wtsF1_100ms !== undefined ? { wtsF1_100ms: params.wtsF1_100ms } : {}),
		}
	}
	return item
}

describe('Leaderboard Multi-Scenario Insights ViewModel', () => {
	const providers: ProviderDescriptor[] = [
		mkProvider({
			providerId: 'azure-mai-2.5',
			displayName: 'MAI-Transcribe-2.5',
			vendorId: 'microsoft',
			vendorName: 'Microsoft Azure',
			location: 'cloud',
			ratePerHourUsd: 0.36,
			supportsVocab: true,
			hotwordMaxTerms: 10_000,
		}),
		mkProvider({
			providerId: 'cohere-transcribe-2-nano',
			displayName: 'Cohere Transcribe 2 Nano',
			vendorId: 'cohere',
			vendorName: 'Cohere',
			location: 'local',
			ratePerHourUsd: 0,
			supportsVocab: false,
		}),
		mkProvider({
			providerId: 'gemini-3.8-flash',
			displayName: 'Gemini 3.8 Flash',
			vendorId: 'google',
			vendorName: 'Google DeepMind',
			location: 'cloud',
			ratePerHourUsd: 0.12,
			supportsVocab: true,
		}),
		mkProvider({
			providerId: 'untested-cloud',
			displayName: 'Untested Cloud',
			vendorId: 'custom',
			vendorName: 'Custom',
			location: 'cloud',
			ratePerHourUsd: 0.95,
			supportsVocab: true,
		}),
		mkProvider({
			providerId: 'azure-mai-2-stream',
			displayName: 'MAI-Transcribe-2 Realtime',
			vendorId: 'microsoft',
			vendorName: 'Microsoft Azure',
			location: 'cloud',
			ratePerHourUsd: 1.0,
			supportsBatch: false,
			supportsStreaming: true,
			supportsVocab: false,
		}),
		mkProvider({
			providerId: 'gemini-transcribe-live-1',
			displayName: 'Gemini Transcribe Live 1',
			vendorId: 'google',
			vendorName: 'Google DeepMind',
			location: 'cloud',
			ratePerHourUsd: 0.38,
			supportsBatch: false,
			supportsStreaming: true,
			supportsVocab: true,
		}),
	]

	const datasets: DatasetCatalogEntry[] = [
		mkDataset('en-realworld-120-v1.0', 120),
		mkDataset('zh-realworld-120-v1.0', 120),
		mkDataset('golden-meetings-v1.0', 294, true),
		mkDataset('acoustic-redline-80-v1.0', 80),
	]

	const runs: RunSummaryItem[] = [
		// MAI-2.5 strong overall + big vocab lift on golden-meetings
		mkRun({
			runId: 'r_mai_en',
			providerId: 'azure-mai-2.5',
			datasetId: 'en-realworld-120-v1.0',
			mode: 'batch',
			sampleCount: 120,
			mer: 0.045,
			rtfx: 55,
		}),
		mkRun({
			runId: 'r_mai_zh',
			providerId: 'azure-mai-2.5',
			datasetId: 'zh-realworld-120-v1.0',
			mode: 'batch',
			sampleCount: 120,
			mer: 0.03,
			rtfx: 60,
		}),
		mkRun({
			runId: 'r_mai_gm_base',
			providerId: 'azure-mai-2.5',
			datasetId: 'golden-meetings-v1.0',
			mode: 'batch',
			sampleCount: 294,
			mer: 0.11,
			rtfx: 50,
		}),
		mkRun({
			runId: 'r_mai_gm_vocab',
			providerId: 'azure-mai-2.5',
			datasetId: 'golden-meetings-v1.0',
			mode: 'batch',
			sampleCount: 294,
			mer: 0.082,
			rtfx: 48,
			hotwords: ['Copilot', 'OneDrive'],
		}),
		mkRun({
			runId: 'r_mai_noise',
			providerId: 'azure-mai-2.5',
			datasetId: 'acoustic-redline-80-v1.0',
			mode: 'batch',
			sampleCount: 80,
			mer: 0.05,
			rtfx: 52,
		}),

		// Cohere Nano: ultra-fast local, strong EN, no vocab
		mkRun({
			runId: 'r_coh_en',
			providerId: 'cohere-transcribe-2-nano',
			datasetId: 'en-realworld-120-v1.0',
			mode: 'batch',
			sampleCount: 120,
			mer: 0.042,
			rtfx: 140,
		}),
		mkRun({
			runId: 'r_coh_zh',
			providerId: 'cohere-transcribe-2-nano',
			datasetId: 'zh-realworld-120-v1.0',
			mode: 'batch',
			sampleCount: 120,
			mer: 0.068,
			rtfx: 130,
		}),
		mkRun({
			runId: 'r_coh_noise',
			providerId: 'cohere-transcribe-2-nano',
			datasetId: 'acoustic-redline-80-v1.0',
			mode: 'batch',
			sampleCount: 80,
			mer: 0.085,
			rtfx: 125,
		}),

		// Gemini 3.8 Flash: cheap cloud, slower + higher CER + vocab regression
		mkRun({
			runId: 'r_gem_zh',
			providerId: 'gemini-3.8-flash',
			datasetId: 'zh-realworld-120-v1.0',
			mode: 'batch',
			sampleCount: 120,
			mer: 0.16,
			cer: 0.34,
			rtfx: 8.5,
			falseEmissionRate: 0.2,
		}),
		mkRun({
			runId: 'r_gem_gm_base',
			providerId: 'gemini-3.8-flash',
			datasetId: 'golden-meetings-v1.0',
			mode: 'batch',
			sampleCount: 294,
			mer: 0.14,
			cer: 0.32,
			rtfx: 9,
			falseEmissionRate: 0.2,
		}),
		mkRun({
			runId: 'r_gem_gm_vocab',
			providerId: 'gemini-3.8-flash',
			datasetId: 'golden-meetings-v1.0',
			mode: 'batch',
			sampleCount: 294,
			mer: 0.155,
			cer: 0.35,
			rtfx: 9,
			hotwords: ['Copilot', 'OneDrive'],
		}),

		// Streaming runs
		mkRun({
			runId: 'r_str_mai',
			providerId: 'azure-mai-2-stream',
			datasetId: 'en-realworld-120-v1.0',
			mode: 'streaming',
			sampleCount: 120,
			mer: 0.055,
			rtfx: null,
			stableP90Ms: 620,
			ttftP50Ms: 310,
			neMean: 0.04,
		}),
		mkRun({
			runId: 'r_str_gem',
			providerId: 'gemini-transcribe-live-1',
			datasetId: 'en-realworld-120-v1.0',
			mode: 'streaming',
			sampleCount: 120,
			mer: 0.078,
			rtfx: null,
			stableP90Ms: 880,
			ttftP50Ms: 420,
			neMean: 0.19,
		}),
	]

	test('buildModelStandings ranks models, computes paired vocab lift, and diagnoses strengths & weaknesses', () => {
		const standings = buildModelStandings({
			providers,
			datasets,
			runs,
			excludedRunIds: [],
			trackMode: 'batch',
			vocabFilter: 'baseline',
		})
		expect(standings[0]?.providerId).toBe('azure-mai-2.5')
		expect(standings[0]?.rank).toBe(1)
		expect(standings[0]?.avgVocabLiftPct).toBeCloseTo(-2.8, 1)
		expect(standings[0]?.pairedBaselineAvgMerPct).toBeCloseTo(11.0, 1)
		expect(standings[0]?.pairedVocabAvgMerPct).toBeCloseTo(8.2, 1)
		expect(standings[0]?.strengths.some((s) => s.label.includes('#1 Accuracy'))).toBe(true)
		expect(standings[0]?.strengths.some((s) => s.label.includes('Vocab -2.80pp'))).toBe(true)

		// +Vocab mode scopes denominator to glossary-configured suites and ignores ad-hoc hotword runs on non-glossary suites
		const adHocNonGlossaryVocab = mkRun({
			runId: 'r_mai_en_adhoc_vocab',
			providerId: 'azure-mai-2.5',
			datasetId: 'en-realworld-120-v1.0',
			mode: 'batch',
			sampleCount: 120,
			mer: 0.04,
			hotwords: ['AdHocTerm'],
		})
		const vocabStandings = buildModelStandings({
			providers,
			datasets,
			runs: [...runs, adHocNonGlossaryVocab],
			excludedRunIds: [],
			trackMode: 'batch',
			vocabFilter: 'vocab',
		})
		const maiVocab = vocabStandings.find((s) => s.providerId === 'azure-mai-2.5')
		expect(maiVocab?.totalSuiteCount).toBe(1)
		expect(maiVocab?.evaluatedSuiteCount).toBe(1)
		expect(maiVocab?.avgUnifiedMerPct).toBeCloseTo(8.2, 1)
		expect(maiVocab?.pairedBaselineAvgMerPct).toBeCloseTo(11.0, 1)
		expect(maiVocab?.avgVocabLiftPct).toBeCloseTo(-2.8, 1)

		const cohere = standings.find((s) => s.providerId === 'cohere-transcribe-2-nano')
		expect(cohere?.strengths.some((s) => s.label.includes('Local'))).toBe(true)
		expect(cohere?.weaknesses.some((w) => w.label.includes('No Vocab'))).toBe(true)

		const gem = standings.find((s) => s.providerId === 'gemini-3.8-flash')
		expect(gem?.avgVocabLiftPct).toBeCloseTo(1.5, 1)
		expect(gem?.weaknesses.some((w) => w.label.includes('Vocab +1.50pp'))).toBe(true)
		expect(gem?.weaknesses.some((w) => w.label.includes('CER'))).toBe(true)
		expect(gem?.weaknesses.length).toBe(3)

		const untested = standings.find((s) => s.providerId === 'untested-cloud')
		expect(untested?.evaluatedSuiteCount).toBe(0)
		expect(untested?.roleTag).toBe('Not Evaluated')

		// Streaming track standings
		const streamStandings = buildModelStandings({
			providers,
			datasets,
			runs,
			excludedRunIds: [],
			trackMode: 'streaming',
			vocabFilter: 'baseline',
		})
		expect(streamStandings[0]?.providerId).toBe('azure-mai-2-stream')
		expect(streamStandings[0]?.bestTtftP50Ms).toBe(310)
		expect(streamStandings[1]?.weaknesses.some((w) => w.label.includes('Flicker'))).toBe(true)
	})

	test('buildOperatingRegimeMatrix aggregates regimes, marks #1 leaders, and distinguishes unsupported vocab', () => {
		const matrix = buildOperatingRegimeMatrix({
			providers,
			datasets,
			runs,
			excludedRunIds: [],
			trackMode: 'batch',
		})
		expect(matrix.regimes.length).toBeGreaterThanOrEqual(4)
		const cohereRow = matrix.rows.find((r) => r.providerId === 'cohere-transcribe-2-nano')
		expect(cohereRow?.cells.en_realworld.isBest).toBe(true)
		expect(cohereRow?.cells.meetings_vocab.status).toBe('unsupported')

		const maiRow = matrix.rows.find((r) => r.providerId === 'azure-mai-2.5')
		expect(maiRow?.cells.meetings_vocab.status).toBe('measured')
		expect(maiRow?.cells.meetings_vocab.hasVocab).toBe(true)
		expect(maiRow?.cells.meetings_vocab.isBest).toBe(true)
		expect(maiRow?.cells.zh_bilingual.isBest).toBe(true)
	})

	test('buildScenarioChampions picks winners across both batch and streaming scenarios', () => {
		const batchChamps = buildScenarioChampions({
			providers,
			datasets,
			runs,
			excludedRunIds: [],
			trackMode: 'batch',
		})
		expect(batchChamps.find((c) => c.id === 'overall_baseline')?.providerId).toBe('azure-mai-2.5')
		expect(batchChamps.find((c) => c.id === 'best_vocab')?.providerId).toBe('azure-mai-2.5')
		expect(batchChamps.find((c) => c.id === 'best_local')?.providerId).toBe(
			'cohere-transcribe-2-nano',
		)
		expect(batchChamps.find((c) => c.id === 'fastest_batch')?.providerId).toBe(
			'cohere-transcribe-2-nano',
		)
		expect(batchChamps.find((c) => c.id === 'best_noise')?.providerId).toBe('azure-mai-2.5')

		const streamChamps = buildScenarioChampions({
			providers,
			datasets,
			runs,
			excludedRunIds: [],
			trackMode: 'streaming',
		})
		expect(streamChamps.map((c) => c.id)).toEqual([
			'stream_accuracy',
			'stream_stable',
			'stream_ttft',
			'stream_stability',
		])
		expect(streamChamps[0]?.providerId).toBe('azure-mai-2-stream')

		// Forced-alignment enriched standings & Scenario Champions (WBE MAE + 0ms vs high Revision Lag)
		const alignBatchRuns = [
			mkRun({
				runId: 'r_mai_wbe',
				providerId: 'azure-mai-2.5',
				datasetId: 'en-realworld-120-v1.0',
				mode: 'batch',
				sampleCount: 120,
				mer: 0.04,
				rtfx: 55,
				wbeMaeMs: 240,
				wtsF1_100ms: 0.58,
			}),
			mkRun({
				runId: 'r_coh_wbe',
				providerId: 'cohere-transcribe-2-nano',
				datasetId: 'en-realworld-120-v1.0',
				mode: 'batch',
				sampleCount: 120,
				mer: 0.042,
				rtfx: 140,
				wbeMaeMs: 92,
				wtsF1_100ms: 0.81,
			}),
		]
		const wbeStandings = buildModelStandings({
			providers,
			datasets,
			runs: alignBatchRuns,
			excludedRunIds: [],
			trackMode: 'batch',
			vocabFilter: 'baseline',
		})
		const cohWbe = wbeStandings.find((s) => s.providerId === 'cohere-transcribe-2-nano')
		const maiWbe = wbeStandings.find((s) => s.providerId === 'azure-mai-2.5')
		expect(cohWbe?.avgWbeMaeMs).toBe(92)
		expect(cohWbe?.avgWts100Pct).toBe(81)
		expect(cohWbe?.strengths.some((s) => s.label.includes('Tight WBE'))).toBe(true)
		expect(maiWbe?.weaknesses.some((w) => w.label.includes('Loose WBE'))).toBe(true)

		const wbeChamps = buildScenarioChampions({
			providers,
			datasets,
			runs: alignBatchRuns,
			excludedRunIds: [],
			trackMode: 'batch',
		})
		const tsChamp = wbeChamps.find((c) => c.id === 'best_timestamps')
		expect(tsChamp?.providerId).toBe('cohere-transcribe-2-nano')
		expect(tsChamp?.primaryMetricValue).toBe('92ms')
		expect(tsChamp?.secondaryNote).toContain('81.0%')

		const alignStreamRuns = [
			mkRun({
				runId: 'r_str_zero_lag',
				providerId: 'azure-mai-2-stream',
				datasetId: 'en-realworld-120-v1.0',
				mode: 'streaming',
				sampleCount: 120,
				mer: 0.05,
				rtfx: null,
				wfcP50Ms: 500,
				stableP50Ms: 500,
				stableP90Ms: 700,
				ttftP50Ms: 520,
				neMean: 0.02,
			}),
			mkRun({
				runId: 'r_str_high_lag',
				providerId: 'gemini-transcribe-live-1',
				datasetId: 'en-realworld-120-v1.0',
				mode: 'streaming',
				sampleCount: 120,
				mer: 0.06,
				rtfx: null,
				wfcP50Ms: 400,
				stableP50Ms: 1350,
				stableP90Ms: 2100,
				ttftP50Ms: 490,
				neMean: 0.08,
			}),
		]
		const lagStandings = buildModelStandings({
			providers,
			datasets,
			runs: alignStreamRuns,
			excludedRunIds: [],
			trackMode: 'streaming',
			vocabFilter: 'baseline',
		})
		const zeroLagRow = lagStandings.find((s) => s.providerId === 'azure-mai-2-stream')
		const highLagRow = lagStandings.find((s) => s.providerId === 'gemini-transcribe-live-1')
		expect(zeroLagRow?.medianRevisionLagP50Ms).toBe(0)
		expect(zeroLagRow?.strengths.some((s) => s.label.includes('+0ms'))).toBe(true)
		expect(highLagRow?.medianRevisionLagP50Ms).toBe(950)
		expect(highLagRow?.weaknesses.some((w) => w.label.includes('+950ms'))).toBe(true)

		const lagChamps = buildScenarioChampions({
			providers,
			datasets,
			runs: alignStreamRuns,
			excludedRunIds: [],
			trackMode: 'streaming',
		})
		const revLagChamp = lagChamps.find((c) => c.id === 'stream_revision_lag')
		expect(revLagChamp?.providerId).toBe('azure-mai-2-stream')
		expect(revLagChamp?.primaryMetricValue).toBe('+0ms')
		expect(revLagChamp?.runnerUpText).toContain('+950ms')
	})

	test('suite scope helpers split <300 vs 300+ suites and exclude partial-slice runs from full-suite standings', () => {
		const mixedDatasets: DatasetCatalogEntry[] = [
			...datasets,
			mkDataset('multilingual-migration-v1.0', 557, true),
			mkDataset('acs-teams-meetings-v1.0', 1760, true),
		]
		expect(hasMixedSuiteSizes(datasets)).toBe(false)
		expect(hasMixedSuiteSizes(mixedDatasets)).toBe(true)
		expect(resolveDefaultLeaderboardScope(datasets)).toBe('all')
		expect(resolveDefaultLeaderboardScope(mixedDatasets)).toBe('core_small')
		expect(resolveDefaultLeaderboardScope(mixedDatasets, 'acs-teams-meetings-v1.0')).toBe('large')
		expect(resolveDefaultLeaderboardScope(mixedDatasets, 'en-realworld-120-v1.0')).toBe(
			'core_small',
		)
		expect(filterDatasetsByScope(mixedDatasets, 'core_small')).toHaveLength(4)
		expect(filterDatasetsByScope(mixedDatasets, 'large')).toHaveLength(2)
		expect(filterDatasetsByScope(mixedDatasets, 'all')).toHaveLength(6)

		// 10-clip slice on a 557-clip suite must NOT pollute full-suite standings or large scope
		const partialLargeRun = mkRun({
			runId: 'r_mai_partial_10',
			providerId: 'azure-mai-2.5',
			datasetId: 'multilingual-migration-v1.0',
			mode: 'batch',
			sampleCount: 10,
			mer: 0.01,
			rtfx: 80,
		})
		const fullLargeRun = mkRun({
			runId: 'r_coh_full_557',
			providerId: 'cohere-transcribe-2-nano',
			datasetId: 'multilingual-migration-v1.0',
			mode: 'batch',
			sampleCount: 557,
			mer: 0.14,
			rtfx: 120,
		})
		expect(isFullSuiteRun(partialLargeRun, 557)).toBe(false)
		expect(isFullSuiteRun(fullLargeRun, 557)).toBe(true)
		expect(isFullSuiteRun(partialLargeRun, 0)).toBe(true)

		const allWithLarge = [...runs, partialLargeRun, fullLargeRun]
		expect(filterRunsByDatasets(allWithLarge, [])).toHaveLength(allWithLarge.length)
		const largeDatasets = filterDatasetsByScope(mixedDatasets, 'large')
		const largeRuns = filterRunsByDatasets(allWithLarge, largeDatasets)
		expect(largeRuns.map((r) => r.run.runId)).toEqual(['r_mai_partial_10', 'r_coh_full_557'])

		const largeStandings = buildModelStandings({
			providers,
			datasets: largeDatasets,
			runs: largeRuns,
			excludedRunIds: [],
			trackMode: 'batch',
			vocabFilter: 'baseline',
		})
		const maiLarge = largeStandings.find((s) => s.providerId === 'azure-mai-2.5')
		const cohLarge = largeStandings.find((s) => s.providerId === 'cohere-transcribe-2-nano')
		expect(maiLarge?.evaluatedSuiteCount).toBe(0)
		expect(maiLarge?.avgUnifiedMerPct).toBeNull()
		expect(cohLarge?.evaluatedSuiteCount).toBe(1)
		expect(cohLarge?.totalSuiteCount).toBe(2)
		expect(cohLarge?.avgUnifiedMerPct).toBe(14)

		// Core <300 scope stays apples-to-apples and ignores large-suite runs even if passed in full runs list
		const smallDatasets = filterDatasetsByScope(mixedDatasets, 'core_small')
		const smallStandings = buildModelStandings({
			providers,
			datasets: smallDatasets,
			runs: allWithLarge,
			excludedRunIds: [],
			trackMode: 'batch',
			vocabFilter: 'baseline',
		})
		expect(smallStandings[0]?.totalSuiteCount).toBe(4)
		expect(
			smallStandings.find((s) => s.providerId === 'cohere-transcribe-2-nano')?.evaluatedSuiteCount,
		).toBe(3)
	})
})
