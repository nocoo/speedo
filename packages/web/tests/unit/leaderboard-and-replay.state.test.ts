import { describe, expect, test } from 'bun:test'
import type {
	DatasetCatalogEntry,
	EvalRunRecord,
	ManifestSample,
	OverviewResponse,
	ProviderDescriptor,
	RunSummaryItem,
	SliceAggregateRecord,
	StreamTraceRecord,
} from '@speedo/shared'
import {
	computeEditMixSegments,
	formatAuditTagLabel,
} from '../../src/viewmodels/bad-cases.state.ts'
import {
	formatCallStatusLabel,
	formatEvalModeLabel,
	formatEvalScopeLabel,
	formatKeySourceLabel,
	formatLanguageBadgeLabel,
	formatLocationLabel,
	formatModelTagLabel,
	formatRootCauseCategoryLabel,
	formatRunStatusLabel,
	formatSeverityLabel,
	formatSourceKindLabel,
	formatStreamEventLabel,
	formatVerdictLabel,
	getCallStatusTone,
	getRunStatusTone,
} from '../../src/viewmodels/badge-format.state.ts'
import {
	describeAuditTagTooltip,
	describeCallStatusTooltip,
	describeCerModeTooltip,
	describeComparabilityTooltip,
	describeDisclosureTooltip,
	describeEditOpTooltip,
	describeHotwordsTooltip,
	describeKeySourceTooltip,
	describeLanguageTooltip,
	describeLocationTooltip,
	describeLoopLagTooltip,
	describeMerTooltip,
	describeMetricLabelTooltip,
	describeMfaTooltip,
	describeModeTooltip,
	describeNormalizerTooltip,
	describeParetoTooltip,
	describeProviderCapabilityTooltip,
	describeRedlineGuardTooltip,
	describeRedlineReasonTooltip,
	describeRootCauseCategoryTooltip,
	describeRtfxTooltip,
	describeScore5Tooltip,
	describeSeverityTooltip,
	describeSliceTooltip,
	describeSourceKindTooltip,
	describeStreamEventTypeTooltip,
	describeStreamWordStateTooltip,
	describeUnexpectedBehaviorTooltip,
	describeVerdictTooltip,
	describeWinTieLossTooltip,
} from '../../src/viewmodels/badge-tooltips.state.ts'
import {
	CASES_DEFAULT_PAGE_SIZE,
	buildDatasetHierarchy,
	casesFilterToRunSelector,
	defaultCasesFilter,
	filterDatasetCases,
	formatDurationCompact,
} from '../../src/viewmodels/cases.state.ts'
import {
	formatLatencyMs,
	formatNormalizedErasurePct,
	formatPctValue,
	formatRatePct,
} from '../../src/viewmodels/format-metrics.state.ts'
import {
	buildAsrRadarData,
	buildLeaderboardRows,
	computeFrontierAxisRange,
	computeRevisionLagMs,
	evaluateRedlines,
	filterSampleOutcomes,
	pickDefaultComparablePair,
	summarizeLeaderboardFilterOptions,
} from '../../src/viewmodels/leaderboard-compare.state.ts'
import {
	type LiveExecutionState,
	buildDefaultEvalGroupName,
	buildDefaultGroupNameFromRuns,
	buildFeedFromEvaluatedSamples,
	classifyLoopLagHealth,
	computeLiveProgressMetrics,
	filterLiveFeed,
	filterProvidersForMode,
	formatElapsedCompact,
	initialLiveExecutionState,
	markLaunchPending,
	reduceLiveExecutionEvent,
} from '../../src/viewmodels/live-runs.state.ts'
import {
	inferVendorFromProviderId,
	resolveCanonicalModelName,
	resolveModelIdentity,
} from '../../src/viewmodels/model-identity.state.ts'
import {
	ASR_SCORE_DIMENSIONS,
	buildScorecardRadarData,
	computeModelScorecard,
	computeRunScorecard,
} from '../../src/viewmodels/model-scorecard.state.ts'
import {
	buildModelCatalogEntries,
	buildVendorFacets,
	computeModelCatalogStats,
	computeRunQualityScore5,
	defaultModeForProvider,
	defaultModelCatalogFilter,
	filterAndSortModels,
} from '../../src/viewmodels/models.state.ts'
import {
	WORKSPACE_GROUPS,
	WORKSPACE_LABELS,
	buildWorkspaceHeaderTrail,
	describeReturnTargetLabel,
	parseHistoryState,
	parseNavigationLocation,
	resolveBackNavigation,
	resolveReplayTab,
	serializeNavigationUrl,
} from '../../src/viewmodels/navigation.state.ts'
import {
	LIST_PAGE_SIZE_OPTIONS,
	computePageBounds,
	formatPageRangeLabel,
	pageForItemIndex,
	resolveNextKeyboardIndex,
} from '../../src/viewmodels/pagination.state.ts'
import {
	buildInteractiveDiffTokens,
	computeStreamTimelineState,
} from '../../src/viewmodels/replay-inspector.state.ts'
import {
	buildRunSliceBreakdown,
	computeRunExecutionStats,
	extractRunEnvFacts,
	filterAndSortRunCases,
	pickBestComparePeer,
	summarizeRunSelector,
} from '../../src/viewmodels/run-detail.state.ts'
import {
	RUN_SWATCHES,
	formatRunTimestamp,
	formatShortRunId,
	getRunSwatch,
	hasHotwordsConfig,
	hashRunSwatchIndex,
} from '../../src/viewmodels/run-identity.state.ts'
import {
	buildEvalExecutionPlan,
	estimateSpecWallMs,
	filterAndSortPlanCases,
	formatEstimatedCost,
	formatEstimatedDuration,
	resolveProviderPricing,
} from '../../src/viewmodels/run-plan.state.ts'
import { buildSidebarTelemetrySnapshot } from '../../src/viewmodels/sidebar-telemetry.state.ts'
import {
	formatShortSuiteName,
	resolveSuiteIdentity,
} from '../../src/viewmodels/suite-identity.state.ts'
import {
	buildCorpusLanguageChartData,
	buildSelectedSuiteCharts,
	buildSuiteModelPerformance,
	buildSuiteOverviewStats,
	buildSuiteRows,
	buildSuiteRunHistory,
	buildSuiteVolumeChartData,
	filterSuiteRows,
	formatHoursCompact,
} from '../../src/viewmodels/suites.state.ts'
import {
	computeClipByteRange,
	encodeFloat32ChunksTo16kMonoWav,
	wrapPcm16SliceAsWav,
} from '../../src/viewmodels/wav-encoder.state.ts'

import { runSummaryFixture, sampleFixture } from './_fixtures.ts'

describe('Leaderboard, Compare, Replay & BadCases ViewModels', () => {
	test('solves Pareto optimality, redline guardrails, and picks comparable pair', () => {
		const rFastClean = runSummaryFixture('2026-12-08T01:00:00Z', 0.04, 50)
		const rSlowDirty = runSummaryFixture('2026-12-08T02:00:00Z', 0.09, 20, 0.2)
		const rows = buildLeaderboardRows({
			runs: [rSlowDirty, rFastClean],
			mode: 'batch',
			track: 'normalized',
		})
		expect(rows[0]?.runId).toBe(rFastClean.run.runId)
		expect(rows[0]?.isParetoOptimal).toBe(true)
		expect(rows[0]?.overallScore5).toBe(4.8)
		expect(rows[0]?.subRatePct).toBe(4)
		expect(rows[0]?.fmtGapPct).toBe(2)
		expect(rows[0]?.tail3ExactPct).toBe(100)
		expect(rows[1]?.redline.passed).toBe(false)

		// Vocab filtering and metadata on LeaderboardRow
		const rVocab = runSummaryFixture('2026-12-08T04:00:00Z', 0.02, 40)
		rVocab.run.invokeConfig = {
			...rVocab.run.invokeConfig,
			hotwords: ['OneDrive', 'MSAI'],
			hotwordSource: 'suite_glossary',
		}
		if (rVocab.overall) {
			rVocab.overall.extMetrics = { bWer: 0.05, uWer: 0.02 }
		}
		const vocabOnlyRows = buildLeaderboardRows({
			runs: [rFastClean, rVocab],
			mode: 'batch',
			track: 'normalized',
			vocabFilter: 'vocab',
		})
		expect(vocabOnlyRows).toHaveLength(1)
		expect(vocabOnlyRows[0]?.hasVocab).toBe(true)
		expect(vocabOnlyRows[0]?.hotwordCount).toBe(2)
		expect(vocabOnlyRows[0]?.vocabShortLabel).toBe('Glossary · 2')
		expect(vocabOnlyRows[0]?.bWerPct).toBe(5)
		expect(vocabOnlyRows[0]?.uWerPct).toBe(2)
		const baseOnlyRows = buildLeaderboardRows({
			runs: [rFastClean, rVocab],
			mode: 'batch',
			track: 'normalized',
			vocabFilter: 'baseline',
		})
		expect(baseOnlyRows.map((r) => r.runId)).toEqual([rFastClean.run.runId])

		// Streaming-specific redlines: severe semantic flicker (NE > 25%) and slow endpoint (P95 > 1800ms)
		const rStreamRed = runSummaryFixture('2026-12-08T03:00:00Z', 0.05, 1.0)
		rStreamRed.run.mode = 'streaming'
		if (rStreamRed.overall) {
			rStreamRed.overall.neNormalizedMean = 0.32
			rStreamRed.overall.endpointP95Ms = 2100
		}
		const streamRedline = evaluateRedlines(rStreamRed, rStreamRed.overall)
		expect(streamRedline.passed).toBe(false)
		expect(streamRedline.reasons.some((r) => /NE|Flicker/i.test(r))).toBe(true)
		expect(streamRedline.reasons.some((r) => /Endpoint/i.test(r))).toBe(true)

		const radarPair = buildAsrRadarData(rFastClean, rSlowDirty)
		expect(radarPair.length).toBe(8)
		expect(radarPair[0]?.baseline).toBe(4.5)
		expect(radarPair[0]?.candidate).toBe(3.88)
		const radarSingle = buildAsrRadarData({
			...rFastClean,
			overall: rFastClean.overall
				? {
						...rFastClean.overall,
						entityFnr: null,
						tail3ExactMatchRate: null,
						falseEmissionRate: null,
					}
				: null,
		})
		expect(radarSingle.length).toBe(7)
		expect(radarSingle[3]?.candidate).toBeUndefined()
		expect(radarSingle[3]?.baseline).toBe(5)
		const radarFalseEm = buildAsrRadarData({
			...rFastClean,
			overall: rFastClean.overall
				? { ...rFastClean.overall, entityFnr: null, falseEmissionRate: 0.2 }
				: null,
		})
		expect(radarFalseEm.find((d) => d.dimension === 'Hallucination')?.baseline).toBe(3)

		const pair = pickDefaultComparablePair([rFastClean, rSlowDirty])
		expect(pair?.baselineRunId).toBe(rFastClean.run.runId)
		expect(
			filterSampleOutcomes(
				[
					{
						sampleId: 'a',
						slice: 's',
						language: 'en',
						baselineErr: 0.2,
						candidateErr: 0.1,
						deltaErr: -0.1,
						verdict: 'win',
					},
					{
						sampleId: 'b',
						slice: 's',
						language: 'en',
						baselineErr: 0.1,
						candidateErr: 0.2,
						deltaErr: 0.1,
						verdict: 'loss',
					},
				],
				'win',
			).length,
		).toBe(1)

		// Leaderboard filters, scopes, X-metrics & summaries
		const qwenOldBase = runSummaryFixture('2026-12-08T01:00:00Z', 0.08, 40)
		const rQwenOld = {
			...qwenOldBase,
			run: {
				...qwenOldBase.run,
				runId: 'run_qwen_old',
				providerId: 'qwen3-asr',
				datasetId: 'baseline-100',
			},
			overall: qwenOldBase.overall ? { ...qwenOldBase.overall, sampleCount: 100 } : null,
			slices: [],
		}
		const qwenNewBase = runSummaryFixture('2026-12-08T04:00:00Z', 0.05, 50)
		const rQwenNew = {
			...qwenNewBase,
			run: {
				...qwenNewBase.run,
				runId: 'run_qwen_new',
				providerId: 'qwen3-asr',
				datasetId: 'baseline-100',
			},
			overall: qwenNewBase.overall ? { ...qwenNewBase.overall, sampleCount: 100 } : null,
			slices: [],
		}
		const streamBase = runSummaryFixture('2026-12-08T05:00:00Z', 0.06, 50)
		const rStream = {
			...streamBase,
			run: {
				...streamBase.run,
				runId: 'run_stream_1',
				providerId: 'azure-mai-2-stream',
				mode: 'streaming' as const,
			},
			overall: streamBase.overall
				? {
						...streamBase.overall,
						ttftP50Ms: 240,
						wfcP50Ms: 360,
						wfcP90Ms: 510,
						stableLatencyP50Ms: 520,
						stableLatencyP90Ms: 680,
					}
				: null,
			slices: [],
		}
		const summary = summarizeLeaderboardFilterOptions(
			[rSlowDirty, rFastClean, rQwenOld, rQwenNew, rStream],
			'batch',
		)
		expect(summary.totalInTrack).toBe(4)
		expect(summary.datasets).toEqual(['baseline-100', 'smoke-v1.0'])
		expect(summary.providers.map((p) => p.providerId)).toEqual(['azure-mai-2.5', 'qwen3-asr'])

		const bestOnly = buildLeaderboardRows({
			runs: [rSlowDirty, rFastClean, rQwenOld, rQwenNew],
			mode: 'batch',
			track: 'normalized',
			scope: 'best_per_model',
			minSamples: 50,
			redlineOnly: true,
			excludedRunIds: [rFastClean.run.runId],
			hideExcluded: true,
			xMetric: 'hourly_price',
			providerPricingMap: { 'qwen3-asr': 0 },
		})
		expect(bestOnly.map((r) => r.runId)).toEqual(['run_qwen_new'])
		expect(bestOnly[0]?.paretoX).toBe(0)
		expect(bestOnly[0]?.vendorId).toBe('qwen')

		const latestPerModel = buildLeaderboardRows({
			runs: [rSlowDirty, rFastClean, rQwenOld, rQwenNew],
			mode: 'batch',
			track: 'normalized',
			providerIds: ['qwen3-asr'],
			scope: 'latest_per_model',
		})
		expect(latestPerModel.map((r) => r.runId)).toEqual(['run_qwen_new'])

		const streamTtft = buildLeaderboardRows({
			runs: [rStream],
			mode: 'streaming',
			track: 'normalized',
			xMetric: 'ttft_p50',
		})
		expect(streamTtft[0]?.paretoX).toBe(240)
		const streamDefault = buildLeaderboardRows({
			runs: [rStream],
			mode: 'streaming',
			track: 'normalized',
		})
		expect(streamDefault[0]?.paretoX).toBe(680)
		expect(streamDefault[0]?.revisionLagP50Ms).toBe(160)
		expect(streamDefault[0]?.revisionLagP90Ms).toBe(170)
		expect(computeRevisionLagMs(400, 350)).toBe(0)
		expect(computeRevisionLagMs(null, 500)).toBeNull()

		const rBatchWbe = {
			...rQwenNew,
			overall: rQwenNew.overall
				? {
						...rQwenNew.overall,
						extMetrics: {
							wbeMaeMs: 91.5,
							wtsF1_100ms: 0.725,
							wtsF1_50ms: 0.41,
						},
					}
				: null,
		}
		const batchWbeRows = buildLeaderboardRows({
			runs: [rBatchWbe],
			mode: 'batch',
			track: 'normalized',
		})
		expect(batchWbeRows[0]?.wbeMaeMs).toBe(91.5)
		expect(batchWbeRows[0]?.wtsF1_100msPct).toBe(72.5)
		expect(batchWbeRows[0]?.wtsF1_50msPct).toBe(41)
	})

	test('computes ±1.5s token clip windows and scrubs streaming timeline partials', () => {
		const sample = sampleFixture()
		const wordTimings = [
			{ unit: 'hello', endMs: 800, wfcMs: 210, stableLatencyMs: 210 },
			{ unit: 'speedo', endMs: 1800, wfcMs: 320, stableLatencyMs: 640 },
			{ unit: 'world', endMs: 3600, wfcMs: 280, stableLatencyMs: 390 },
		]
		const tokens = buildInteractiveDiffTokens(
			[{ op: 'sub', ref: 'speedo', hyp: 'spido', startMs: 900, endMs: 1800 }],
			sample,
			1500,
			wordTimings,
		)
		expect(tokens[0]?.clipStartMs).toBe(0)
		expect(tokens[0]?.clipEndMs).toBe(3300)
		expect(tokens[0]?.wfcMs).toBe(320)
		expect(tokens[0]?.stableLatencyMs).toBe(640)
		expect(tokens[0]?.revisionLagMs).toBe(320)

		const records: StreamTraceRecord[] = [
			{
				kind: 'chunk_sent',
				seq: 0,
				audioEndMs: 500,
				dueOffsetMs: 500,
				sentOffsetMs: 502,
				lagMs: 2,
				isTailSilence: false,
			},
			{
				kind: 'event_recv',
				seq: 1,
				recvOffsetMs: 600,
				eventType: 'partial',
				isFinal: false,
				cumulativeText: 'hello spee',
				rawPayload: {},
			},
			{
				kind: 'event_recv',
				seq: 2,
				recvOffsetMs: 1200,
				eventType: 'partial',
				isFinal: false,
				cumulativeText: 'hello spido',
				rawPayload: {},
			},
			{
				kind: 'event_recv',
				seq: 3,
				recvOffsetMs: 2000,
				eventType: 'final',
				isFinal: true,
				cumulativeText: 'hello speedo',
				rawPayload: {},
			},
		]
		const mid = computeStreamTimelineState(records, sample.wordAlignments, 1300, wordTimings)
		expect(mid.currentText).toBe('hello spido')
		expect(mid.partialRevisions).toBe(2)
		expect(mid.erasedCharsCount).toBe(2)
		expect(mid.activeWords[1]?.current).toBe(true)
		expect(mid.activeWords[0]?.wfcMs).toBe(210)
		expect(mid.activeWords[0]?.revisionLagMs).toBe(0)
		expect(mid.activeWords[1]?.wfcMs).toBe(320)
		expect(mid.activeWords[1]?.revisionLagMs).toBe(320)
	})

	test('computeFrontierAxisRange clamps extreme outliers in focused mode and preserves full range', () => {
		const empty = computeFrontierAxisRange([], { minSpan: 4, scaleMode: 'focused' })
		expect(empty).toEqual({ domain: [0, 4], clampMax: null, clippedCount: 0, median: null })

		const single = computeFrontierAxisRange([0], {
			minSpan: 0.5,
			scaleMode: 'focused',
			allowZeroExact: true,
		})
		expect(single.domain[0]).toBe(0)
		expect(single.domain[1]).toBeGreaterThan(0)
		expect(single.clampMax).toBeNull()
		expect(single.median).toBe(0)

		const normalCluster = [4.2, 5.1, 6.4, 7.0, 8.2, 9.1, 10.5, 11.2, 12.8, 15.0]
		const normalRes = computeFrontierAxisRange(normalCluster, {
			minSpan: 4,
			scaleMode: 'focused',
		})
		expect(normalRes.clampMax).toBeNull()
		expect(normalRes.clippedCount).toBe(0)
		expect(normalRes.median).toBe(8.65)

		const withQwenOutlier = [...normalCluster, 194.99]
		const focused = computeFrontierAxisRange(withQwenOutlier, {
			minSpan: 4,
			scaleMode: 'focused',
		})
		expect(focused.clippedCount).toBe(1)
		expect(focused.clampMax).not.toBeNull()
		expect(focused.domain[1]).toBeLessThan(40)
		expect(focused.median).toBe(9.1)

		const full = computeFrontierAxisRange(withQwenOutlier, {
			minSpan: 4,
			scaleMode: 'full',
		})
		expect(full.clampMax).toBeNull()
		expect(full.clippedCount).toBe(0)
		expect(full.domain[1]).toBeGreaterThan(195)

		const disabledClamp = computeFrontierAxisRange(withQwenOutlier, {
			minSpan: 4,
			scaleMode: 'focused',
			allowClamp: false,
		})
		expect(disabledClamp.clampMax).toBeNull()
		expect(disabledClamp.clippedCount).toBe(0)
	})
})
