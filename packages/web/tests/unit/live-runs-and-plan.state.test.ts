import { describe, expect, test } from 'bun:test'
import type {
	DatasetCatalogEntry,
	EvalRunRecord,
	EvaluatedSampleDetail,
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
	countAudioArbitratedSamples,
	countDisputedArbitrationCandidates,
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
	getRunVocabInfo,
	hasHotwordsConfig,
	hashRunSwatchIndex,
	matchesVocabFilter,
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

describe('LiveRuns, Execution Plan, Run Detail & Identity ViewModels', () => {
	test('filters providers by mode and reduces SSE events', () => {
		const providers: ProviderDescriptor[] = [
			{
				providerId: 'local-whisper-http',
				adapterKind: 'openai-whisper-http',
				displayName: 'Local Whisper',
				modelName: 'w',
				modelVersion: '1',
				location: 'local',
				capabilities: {
					supportsBatch: true,
					supportsStreaming: false,
					supportsPartials: false,
					supportsWordTimestamps: true,
					supportsContextualBiasing: true,
					outputsFormattedText: true,
				},
				configured: true,
				statusNote: 'ok',
				description: 'Local Whisper HTTP server',
				tags: ['local', 'free'],
				supportedLanguages: ['en', 'zh'],
				pricing: {
					ratePerHourUsd: 0,
					unitLabel: 'Local (Free)',
					billingModel: 'local_free',
					notes: 'Free local inference',
				},
				integration: {
					vendorId: 'local',
					vendorName: 'Open Source / Local',
					family: 'Whisper',
					protocol: 'HTTP',
					authMethod: 'None',
					configGroup: 'localWhisper',
					endpointSummary: 'http://127.0.0.1:37070/v1',
				},
			},
		]
		expect(filterProvidersForMode(providers, 'streaming').length).toBe(0)
		expect(classifyLoopLagHealth(1.2)).toBe('healthy')
		expect(classifyLoopLagHealth(6.2)).toBe('saturated')

		const s1 = reduceLiveExecutionEvent(initialLiveExecutionState(), {
			type: 'loop_lag',
			runId: 'r1',
			p50Ms: 1,
			p99Ms: 3.1,
			maxMs: 4,
		})
		expect(s1.loopLagP99Ms).toBe(3.1)
		expect(classifyLoopLagHealth(null)).toBe('idle')
		expect(classifyLoopLagHealth(3.5)).toBe('elevated')

		const saturated = runSummaryFixture('2026-12-08T03:00:00Z', 0.05, 30)
		saturated.run.status = 'harness_saturated'
		if (!saturated.overall) throw new Error('Expected overall slice fixture')
		const redlineSat = evaluateRedlines(saturated, {
			...saturated.overall,
			failureRate: 0.02,
			falseEmissionRate: 0.1,
			loopingRate: 0.1,
			prematureCutoffRate: 0.05,
		})
		expect(redlineSat.passed).toBe(false)
		expect(redlineSat.reasons.length).toBe(5)

		let live = initialLiveExecutionState()
		live = markLaunchPending(live, {
			datasetId: 'd1',
			providerId: 'mock',
			mode: 'batch',
			total: 3,
			groupId: 'g1',
			groupName: 'Grp',
		})
		expect(live.phase).toBe('starting')
		expect(live.groupSteps.length).toBe(1)

		live = reduceLiveExecutionEvent(live, {
			type: 'snapshot',
			activeRun: {
				groupId: 'g1',
				groupName: 'Grp',
				runId: 'r1',
				providerId: 'mock',
				mode: 'streaming',
				datasetId: 'd1',
				completed: 1,
				total: 3,
				loopLagP99Ms: 1.5,
				startedAt: '2026-12-08T00:00:00Z',
				activeSamples: [],
				recentFeed: [],
				groupSteps: [
					{
						stepIndex: 0,
						providerId: 'mock',
						mode: 'streaming',
						status: 'running',
						runId: 'r1',
						completed: 1,
						total: 3,
					},
				],
				currentStepIndex: 0,
			},
		})
		expect(live.activeRunId).toBe('r1')
		expect(live.phase).toBe('running')
		live = reduceLiveExecutionEvent(live, {
			type: 'group_started',
			group: {
				groupId: 'g1',
				name: 'Grp',
				description: '',
				datasetId: 'd1',
				selector: { datasetId: 'd1' },
				selectedSamplesSha256: 'abc',
				baselineRunId: null,
				runIds: [],
				status: 'running',
				createdAt: '2026-12-08T00:00:00Z',
				completedAt: null,
			},
			steps: [
				{
					stepIndex: 0,
					providerId: 'mock',
					mode: 'streaming',
					status: 'pending',
					runId: null,
					completed: 0,
					total: 3,
				},
			],
		})
		live = reduceLiveExecutionEvent(live, {
			type: 'run_started',
			run: { ...saturated.run, groupId: 'g1' },
			total: 3,
			stepIndex: 0,
			totalSteps: 1,
		})
		live = reduceLiveExecutionEvent(live, {
			type: 'sample_started',
			runId: 'r1',
			groupId: 'g1',
			orderIndex: 1,
			total: 3,
			sampleId: 's1',
			slice: 'en',
			language: 'en',
			durationMs: 4000,
			startedAt: '2026-12-08T00:00:01Z',
		})
		expect(live.activeSamples.length).toBe(1)
		// Already received activeRunId, so late markLaunchPending is ignored
		expect(
			markLaunchPending(live, { datasetId: 'd1', providerId: 'mock', mode: 'batch', total: 3 })
				.activeRunId,
		).toBe(saturated.run.runId)

		live = reduceLiveExecutionEvent(live, {
			type: 'sample_progress',
			runId: 'r1',
			groupId: 'g1',
			index: 1,
			total: 3,
			sampleId: 's1',
			slice: 'en',
			language: 'en',
			callStatus: 'ok',
			elapsedMs: 12,
			refFormatted: 'hi',
			previewText: 'hi',
			normErrorRate: 0,
			fmtErrorRate: 0,
			ttftMs: 50,
		})
		expect(live.activeSamples.length).toBe(0)
		expect(live.feed.length).toBe(1)

		live = reduceLiveExecutionEvent(live, {
			type: 'sample_progress',
			runId: 'r1',
			groupId: 'g1',
			index: 2,
			total: 3,
			sampleId: 's2',
			slice: 'zh',
			language: 'zh',
			callStatus: 'error',
			elapsedMs: 28,
			refFormatted: '你好',
			previewText: '',
			normErrorRate: 0.5,
			fmtErrorRate: 0.5,
			ttftMs: null,
			errorMessage: 'timeout',
		})
		live = reduceLiveExecutionEvent(live, {
			type: 'sample_progress',
			runId: 'r1',
			groupId: 'g1',
			index: 3,
			total: 3,
			sampleId: 's3',
			slice: 'zh',
			language: 'zh',
			callStatus: 'empty',
			elapsedMs: 20,
			refFormatted: '测试',
			previewText: '',
			normErrorRate: 1,
			fmtErrorRate: 1,
			ttftMs: null,
		})

		const midMetrics = computeLiveProgressMetrics(live, Date.parse('2026-12-08T00:00:10Z'))
		expect(midMetrics.okCount).toBe(1)
		expect(midMetrics.errorCount).toBe(1)
		expect(midMetrics.emptyCount).toBe(1)
		expect(midMetrics.runningNormMer).toBeCloseTo(0.5, 4)
		expect(midMetrics.avgSampleMs).toBe(20)
		expect(midMetrics.elapsedWallMs).toBe(10_000)

		expect(filterLiveFeed(live.feed, 'all', '').length).toBe(3)
		expect(filterLiveFeed(live.feed, 'ok', '').length).toBe(1)
		expect(filterLiveFeed(live.feed, 'issues', '').length).toBe(2)
		expect(filterLiveFeed(live.feed, 'high-mer', '').length).toBe(2)
		expect(filterLiveFeed(live.feed, 'all', 'timeout').length).toBe(1)
		expect(filterLiveFeed(live.feed, 'all', 'not-matching').length).toBe(0)

		expect(formatElapsedCompact(null)).toBe('—')
		expect(formatElapsedCompact(420)).toBe('420ms')
		expect(formatElapsedCompact(3500)).toBe('3.5s')
		expect(formatElapsedCompact(125_000)).toBe('2m 5s')
		live = reduceLiveExecutionEvent(live, {
			type: 'ai_eval_delta',
			evalId: 'e1',
			scope: 'run',
			targetId: 'r1',
			delta: 'abc',
		})
		expect(live.aiDeltaText).toBe('abc')
		live = reduceLiveExecutionEvent(live, {
			type: 'ai_eval_completed',
			evaluation: {
				evalId: 'e1',
				scope: 'run',
				targetId: 'r1',
				title: 't',
				judgeModel: 'm',
				status: 'completed',
				verdictLevel: 'pass',
				headline: 'ok',
				structured: null,
				markdownReport: null,
				errorMessage: null,
				elapsedMs: 1,
				createdAt: '2026-12-08T00:00:00Z',
			},
		})
		expect(live.aiDeltaText).toBe('')
		live = reduceLiveExecutionEvent(live, {
			type: 'run_completed',
			runId: 'r1',
			groupId: 'g1',
			status: 'completed',
			summary: saturated,
		})
		live = reduceLiveExecutionEvent(live, {
			type: 'group_completed',
			group: {
				groupId: 'g1',
				name: 'Grp',
				description: '',
				datasetId: 'd1',
				selector: { datasetId: 'd1' },
				selectedSamplesSha256: 'abc',
				baselineRunId: null,
				runIds: ['r1'],
				status: 'completed',
				createdAt: '2026-12-08T00:00:00Z',
				completedAt: '2026-12-08T00:01:00Z',
			},
		})
		expect(live.activeGroupId).toBeNull()
		expect(live.phase).toBe('completed')

		const singleFail = reduceLiveExecutionEvent(
			reduceLiveExecutionEvent(initialLiveExecutionState(), {
				type: 'run_started',
				run: { ...saturated.run, groupId: null },
				total: 2,
			}),
			{
				type: 'run_failed',
				runId: saturated.run.runId,
				groupId: null,
				error: 'boom',
			},
		)
		expect(singleFail.phase).toBe('failed')
		expect(singleFail.lastError).toBe('boom')
		expect(reduceLiveExecutionEvent(singleFail, { type: 'snapshot', activeRun: null }).phase).toBe(
			'failed',
		)
		expect(
			reduceLiveExecutionEvent(
				{ ...singleFail, phase: 'running' },
				{ type: 'snapshot', activeRun: null },
			).phase,
		).toBe('idle')

		const multiGroupMetrics = computeLiveProgressMetrics(
			{
				...live,
				phase: 'running',
				finishedAt: null,
				startedAt: '2026-12-08T00:00:00Z',
				groupSteps: [
					{
						stepIndex: 0,
						providerId: 'm1',
						mode: 'batch',
						status: 'completed',
						runId: 'r1',
						completed: 3,
						total: 3,
					},
					{
						stepIndex: 1,
						providerId: 'm2',
						mode: 'batch',
						status: 'running',
						runId: 'r2',
						completed: 1,
						total: 3,
					},
				],
			},
			Date.parse('2026-12-08T00:00:08Z'),
		)
		expect(multiGroupMetrics.overallCompleted).toBe(4)
		expect(multiGroupMetrics.overallTotal).toBe(6)
		expect(multiGroupMetrics.etaMs).toBe(4000)

		const hydrated = buildFeedFromEvaluatedSamples('r_done', null, [
			{
				sample: sampleFixture(),
				score: {
					runId: 'r_done',
					sampleId: 's1',
					callStatus: 'ok',
					errorMessage: null,
					hypRaw: 'Hello Speedo world.',
					hypNormalized: 'hello speedo world',
					normAlignment: [],
					fmtAlignment: [],
					normS: 0,
					normD: 0,
					normI: 0,
					normN: 3,
					normErrorRate: 0,
					fmtS: 0,
					fmtD: 0,
					fmtI: 0,
					fmtN: 3,
					fmtErrorRate: 0,
					entityTotal: 1,
					entityHits: 1,
					tail3ExactMatch: 1,
					falseEmission: 0,
					hasLooping: 0,
					wallElapsedMs: 95,
					engineDecodeMs: 80,
					ttftMs: null,
					wfcMedianMs: null,
					stableLatencyMedianMs: null,
					endpointLatencyMs: null,
					prematureCutoff: 0,
					neFormatted: 0,
					neNormalized: 0,
					wordTimings: [],
				},
			},
		])
		expect(hydrated[0]?.index).toBe(1)
		expect(hydrated[0]?.previewText).toBe('Hello Speedo world.')

		expect(parseNavigationLocation('/stt/run-progress').view).toBe('run-progress')
		expect(WORKSPACE_LABELS['run-progress']).toBe('Run Progress')
	})

	test('deterministically hashes run IDs across 12 distinct swatches, formats short IDs and local timestamps', () => {
		const swatchA = getRunSwatch('run_20261208050646_b12686')
		const swatchB = getRunSwatch('run_20261208050646_b12686')
		expect(swatchA).toEqual(swatchB)
		expect(RUN_SWATCHES.length).toBe(12)
		expect(swatchA.cssColor).toContain('--basalt-chart-')
		expect(hashRunSwatchIndex('run_20261208050646_b12686')).toBeLessThan(RUN_SWATCHES.length)

		const liveIds = [
			'run_20261208055912_aafe86',
			'run_20261208050646_b12686',
			'run_20261208050633_9349f5',
			'run_20261208035139_3f3b9f',
			'run_20261208035102_f8294f',
		]
		const distinctSwatches = new Set(liveIds.map((id) => getRunSwatch(id).id))
		expect(distinctSwatches.size).toBe(liveIds.length)

		expect(formatShortRunId('run_20261208050646_b12686')).toBe('#b12686')
		expect(formatShortRunId('r1')).toBe('#r1')
		expect(formatShortRunId('very_long_custom_id_123456')).toBe('#123456')

		const tsFromIso = formatRunTimestamp('2026-12-08T05:06:46.000Z')
		expect(tsFromIso).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/)

		const tsFallback = formatRunTimestamp('not-a-date', 'run_20261208050646_b12686')
		expect(tsFallback).toBe(tsFromIso)
		expect(formatRunTimestamp('', '')).toBe('—')

		expect(hasHotwordsConfig({ invokeConfig: { hotwords: ['Speedo'] } })).toBe(true)
		expect(hasHotwordsConfig({ invokeConfig: {} })).toBe(false)
		expect(WORKSPACE_LABELS.cases).toBe('Cases')
		expect(WORKSPACE_LABELS.runs).toBe('Eval Runs')
	})

	test('builds Execution Plan with RTFx wall time, cloud/local cost estimates, advisories, and case filters', () => {
		const localProv: ProviderDescriptor = {
			providerId: 'local-whisper-http',
			adapterKind: 'openai-whisper-http',
			displayName: 'Local Whisper',
			modelName: 'whisper',
			modelVersion: 'v1',
			location: 'local',
			capabilities: {
				supportsBatch: true,
				supportsStreaming: false,
				supportsPartials: false,
				supportsWordTimestamps: true,
				supportsContextualBiasing: false,
				outputsFormattedText: true,
			},
			configured: true,
			statusNote: 'ok',
			description: 'Local Whisper HTTP server',
			tags: ['local', 'free'],
			supportedLanguages: ['en', 'zh'],
			pricing: {
				ratePerHourUsd: 0,
				unitLabel: 'Local (Free)',
				billingModel: 'local_free',
				notes: 'Free local inference',
			},
			integration: {
				vendorId: 'local',
				vendorName: 'Open Source / Local',
				family: 'Whisper',
				protocol: 'HTTP',
				authMethod: 'None',
				configGroup: 'localWhisper',
				endpointSummary: 'http://127.0.0.1:37070/v1',
			},
		}
		const azureFastProv: ProviderDescriptor = {
			...localProv,
			providerId: 'azure-mai-2.5',
			adapterKind: 'azure-mai-fast',
			displayName: 'Azure MAI 2.5',
			location: 'cloud',
			capabilities: { ...localProv.capabilities, supportsContextualBiasing: true },
			pricing: {
				ratePerHourUsd: 0.36,
				unitLabel: '$0.36 / hr',
				billingModel: 'per_hour',
				notes: 'Azure Fast reference',
			},
			integration: {
				vendorId: 'microsoft',
				vendorName: 'Microsoft Azure',
				family: 'MAI-Transcribe',
				protocol: 'REST',
				authMethod: 'Larky API Key',
				configGroup: 'azureMai',
				endpointSummary: 'https://larky.example.com/mai',
			},
		}
		const azureStreamProv: ProviderDescriptor = {
			...azureFastProv,
			providerId: 'azure-mai-2-stream',
			adapterKind: 'azure-mai-realtime-ws',
			capabilities: {
				...azureFastProv.capabilities,
				supportsBatch: false,
				supportsStreaming: true,
				supportsPartials: true,
			},
			pricing: {
				ratePerHourUsd: 1.0,
				unitLabel: '$1.00 / hr',
				billingModel: 'per_hour',
				notes: 'Azure Stream reference',
			},
		}
		const geminiProv: ProviderDescriptor = {
			...azureFastProv,
			providerId: 'gemini-2.5-flash',
			adapterKind: 'gemini-stt',
			pricing: {
				ratePerHourUsd: 0.12,
				unitLabel: '$0.12 / hr',
				billingModel: 'per_audio_token',
				notes: 'Gemini reference',
			},
			integration: {
				vendorId: 'google',
				vendorName: 'Google DeepMind',
				family: 'Gemini',
				protocol: 'REST',
				authMethod: 'API Key',
				configGroup: 'gemini',
				endpointSummary: 'https://generativelanguage.googleapis.com',
			},
		}
		const otherCloudProv: ProviderDescriptor = {
			...azureFastProv,
			providerId: 'custom-cloud',
			adapterKind: 'custom-http',
			configured: false,
			pricing: {
				ratePerHourUsd: 0.6,
				unitLabel: '$0.60 / hr',
				billingModel: 'per_hour',
				notes: 'Cloud est.',
			},
		}
		const mockProv: ProviderDescriptor = {
			...localProv,
			providerId: 'mock',
			adapterKind: 'mock',
			capabilities: { ...localProv.capabilities, supportsStreaming: true },
		}

		expect(resolveProviderPricing(undefined).ratePerHourUsd).toBe(0)

		expect(resolveProviderPricing(localProv).ratePerHourUsd).toBe(0)
		expect(resolveProviderPricing(azureFastProv).ratePerHourUsd).toBe(0.36)
		expect(resolveProviderPricing(azureStreamProv).ratePerHourUsd).toBe(1.0)
		expect(resolveProviderPricing(geminiProv).ratePerHourUsd).toBe(0.12)
		expect(resolveProviderPricing(otherCloudProv).ratePerHourUsd).toBe(0.6)

		const histA = runSummaryFixture('r_a', 0.05, 20)
		histA.run.selectedSamplesSha256 = 'sha-match'
		histA.run.invokeConfig = { ...histA.run.invokeConfig, hotwords: ['Speedo'] }
		const histB = runSummaryFixture('r_b', 0.05, 30)
		expect(
			estimateSpecWallMs({
				mode: 'batch',
				totalDurationMs: 120_000,
				matchedCount: 4,
				provider: azureFastProv,
				runs: [histA, histB],
			}).speedBasis,
		).toContain('Observed 25.0x RTFx (2 runs)')
		expect(
			estimateSpecWallMs({
				mode: 'batch',
				totalDurationMs: 120_000,
				matchedCount: 4,
				provider: mockProv,
				runs: [],
			}).speedBasis,
		).toContain('Est. 500x')
		expect(
			estimateSpecWallMs({
				mode: 'batch',
				totalDurationMs: 60_000,
				matchedCount: 2,
				provider: geminiProv,
				runs: [],
			}).speedBasis,
		).toContain('Est. 18x')
		expect(
			estimateSpecWallMs({
				mode: 'batch',
				totalDurationMs: 60_000,
				matchedCount: 2,
				provider: { ...geminiProv, adapterKind: 'gemini-transcribe-batch' },
				runs: [],
			}).speedBasis,
		).toContain('Est. 22x')
		expect(
			estimateSpecWallMs({
				mode: 'batch',
				totalDurationMs: 60_000,
				matchedCount: 2,
				provider: localProv,
				runs: [],
			}).speedBasis,
		).toContain('Est. 12x')
		expect(
			estimateSpecWallMs({
				mode: 'batch',
				totalDurationMs: 60_000,
				matchedCount: 2,
				provider: undefined,
				runs: [],
			}).speedBasis,
		).toContain('Est. 15x')
		expect(
			estimateSpecWallMs({
				mode: 'batch',
				totalDurationMs: 0,
				matchedCount: 0,
				provider: azureFastProv,
				runs: [],
			}).estimatedWallMs,
		).toBe(0)

		const plan = buildEvalExecutionPlan({
			suiteId: 'smoke-v1.0',
			suiteName: 'Smoke Benchmark',
			groupName: 'Group Plan',
			preview: {
				matchedCount: 3,
				speechCount: 2,
				nonSpeechCount: 1,
				mfaAlignedCount: 0,
				totalDurationMs: 600_000,
				minDurationMs: 5_000,
				maxDurationMs: 360_000,
				avgDurationMs: 200_000,
				sliceCounts: { en_mfa_latency: 2, redline_and_longform: 1 },
				languageCounts: { en: 2, none: 1 },
				selectedSamplesSha256: 'sha-match',
				sampleIds: ['c1', 'c2', 'c3'],
				cases: [
					{
						sampleId: 'c1',
						slice: 'en_mfa_latency',
						language: 'en',
						durationMs: 5_000,
						isNonSpeech: false,
						hasWordAlignments: false,
					},
					{
						sampleId: 'c2',
						slice: 'redline_and_longform',
						language: 'none',
						durationMs: 360_000,
						isNonSpeech: true,
						hasWordAlignments: false,
					},
					{
						sampleId: 'c3',
						slice: 'en_mfa_latency',
						language: 'en',
						durationMs: 235_000,
						isNonSpeech: false,
						hasWordAlignments: false,
					},
				],
			},
			specs: [
				{
					id: 's1',
					providerId: 'azure-mai-2.5',
					mode: 'batch',
					hotwords: ['Speedo'],
					hotwordSource: 'custom',
				},
				{ id: 's2', providerId: 'azure-mai-2-stream', mode: 'streaming', hotwords: [] },
				{ id: 's3', providerId: 'local-whisper-http', mode: 'streaming', hotwords: ['AI'] },
				{ id: 's4', providerId: 'custom-cloud', mode: 'batch', hotwords: [] },
				{ id: 's5', providerId: 'custom-cloud', mode: 'batch', hotwords: [] },
				{
					id: 's6',
					providerId: 'azure-mai-2.5',
					mode: 'batch',
					hotwords: ['A', 'B', 'C'],
					hotwordSource: 'suite_glossary',
				},
			],
			providers: [
				localProv,
				{
					...azureFastProv,
					capabilities: { ...azureFastProv.capabilities, hotwordMaxTerms: 2 },
				},
				azureStreamProv,
				geminiProv,
				otherCloudProv,
				mockProv,
			],
			runs: [histA],
		})

		expect(plan.isGroup).toBe(true)
		expect(plan.canConfirm).toBe(false)
		expect(plan.totalApiCalls).toBe(18)
		expect(plan.specEstimates[0]?.duplicateRunId).toBe('r_a')
		expect(plan.specEstimates[5]?.duplicateRunId).toBeNull()
		expect(plan.specEstimates[5]?.hotwordSource).toBe('suite_glossary')
		expect(plan.specEstimates[0]?.estimatedCostUsd).toBe(0.06)
		expect(plan.warnings.some((w) => w.id === 'streaming-no-mfa')).toBe(true)
		expect(plan.warnings.some((w) => w.id === 'long-case')).toBe(true)
		expect(plan.warnings.some((w) => w.id === 'long-wall-time')).toBe(true)
		expect(plan.warnings.some((w) => w.id.startsWith('dup-spec-'))).toBe(true)
		expect(plan.warnings.some((w) => w.id.startsWith('hotwords-unsupported-'))).toBe(true)
		expect(plan.warnings.some((w) => w.id.startsWith('hotwords-exceed-limit-'))).toBe(true)

		// Verify run-identity vocab helpers across all sources and filter modes
		const noneInfo = getRunVocabInfo({ invokeConfig: {} })
		expect(noneInfo.hasVocab).toBe(false)
		expect(noneInfo.shortLabel).toBe('Baseline')
		expect(matchesVocabFilter({ invokeConfig: {} }, 'all')).toBe(true)
		expect(matchesVocabFilter({ invokeConfig: {} }, 'baseline')).toBe(true)
		expect(matchesVocabFilter({ invokeConfig: {} }, 'vocab')).toBe(false)

		const glossInfo = getRunVocabInfo({
			invokeConfig: { hotwords: ['OneDrive', 'Han-Yi'], hotwordSource: 'suite_glossary' },
		})
		expect(glossInfo.shortLabel).toBe('Glossary · 2')
		expect(glossInfo.label).toBe('Suite Glossary (2 terms)')

		const comboInfo = getRunVocabInfo({
			invokeConfig: { hotwords: ['OneDrive', 'Extra'], hotwordSource: 'suite_glossary+custom' },
		})
		expect(comboInfo.shortLabel).toBe('Glossary+ · 2')
		expect(comboInfo.label).toBe('Suite Glossary + Custom (2 terms)')

		const customInfo = getRunVocabInfo({
			invokeConfig: { hotwords: ['Term1'] },
		})
		expect(customInfo.shortLabel).toBe('Vocab · 1')
		expect(matchesVocabFilter({ invokeConfig: { hotwords: ['Term1'] } }, 'vocab')).toBe(true)
		expect(matchesVocabFilter({ invokeConfig: { hotwords: ['Term1'] } }, 'baseline')).toBe(false)

		const emptyPlan = buildEvalExecutionPlan({
			suiteId: 'smoke-v1.0',
			suiteName: 'Smoke',
			groupName: 'Empty',
			preview: {
				matchedCount: 0,
				speechCount: 0,
				nonSpeechCount: 0,
				mfaAlignedCount: 0,
				totalDurationMs: 0,
				minDurationMs: 0,
				maxDurationMs: 0,
				avgDurationMs: 0,
				sliceCounts: {},
				languageCounts: {},
				selectedSamplesSha256: 'x',
				sampleIds: [],
				cases: [],
			},
			specs: [],
			providers: [],
			runs: [],
		})
		expect(emptyPlan.canConfirm).toBe(false)
		expect(emptyPlan.warnings.some((w) => w.id === 'empty-selector')).toBe(true)
		expect(emptyPlan.warnings.some((w) => w.id === 'no-specs')).toBe(true)

		expect(formatEstimatedCost(0)).toBe('$0.00')
		expect(formatEstimatedCost(0.0045)).toBe('$0.0045')
		expect(formatEstimatedCost(0.123)).toBe('$0.123')
		expect(formatEstimatedCost(2.5)).toBe('$2.50')

		expect(formatEstimatedDuration(0)).toBe('0s')
		expect(formatEstimatedDuration(500)).toBe('<1s')
		expect(formatEstimatedDuration(12_000)).toBe('~12s')
		expect(formatEstimatedDuration(125_000)).toBe('~2m 5s')
		expect(formatEstimatedDuration(120_000)).toBe('~2m')
		expect(formatEstimatedDuration(3_720_000)).toBe('~1h 2m')
		expect(formatEstimatedDuration(3_600_000)).toBe('~1h')

		expect(filterAndSortPlanCases(plan.cases, '', 'order').map((c) => c.sampleId)).toEqual([
			'c1',
			'c2',
			'c3',
		])
		expect(filterAndSortPlanCases(plan.cases, '', 'longest').map((c) => c.sampleId)).toEqual([
			'c2',
			'c3',
			'c1',
		])
		expect(filterAndSortPlanCases(plan.cases, 'redline', 'order').length).toBe(1)
	})

	test('extracts run env facts, execution stats, slice breakdown, compare peers, and case filters', () => {
		const envFacts = extractRunEnvFacts({
			hostname: 'mac-mini',
			platform: 'darwin',
			cpuModel: 'Apple M3',
			cpuLogicalCores: 12,
			bunVersion: '1.4.0',
			loopLag: { p50Ms: 0.4, p99Ms: 1.8, maxMs: 2.5 },
			totalSentChunks: 200,
			totalLateChunks: 1,
			lateChunkPct: 0.005,
		})
		expect(envFacts.hostname).toBe('mac-mini')
		expect(envFacts.cpuCores).toBe(12)
		expect(envFacts.loopLagP99Ms).toBe(1.8)
		expect(envFacts.lateChunkPct).toBe(0.005)
		expect(extractRunEnvFacts({}).loopLagP50Ms).toBeNull()

		const runSummary = runSummaryFixture('run_a', 0.08, 22)
		runSummary.run.batchWallMs = null
		runSummary.run.startedAt = '2026-12-09T01:00:00.000Z'
		runSummary.run.completedAt = '2026-12-09T01:00:12.000Z'
		runSummary.run.selector = {
			datasetId: 'smoke-v1.0',
			slices: ['en_mfa_latency'],
			tiers: ['tier0_smoke'],
			languages: ['en'],
			requireWordAlignments: true,
			fixtureMode: 'exclude',
			maxSamples: 10,
		}
		expect(summarizeRunSelector(runSummary.run.selector).length).toBe(6)
		expect(summarizeRunSelector({ datasetId: 'smoke-v1.0' })).toEqual(['Full Suite'])

		const baseSample = sampleFixture()
		const sampleB = sampleFixture({
			sampleId: 's2',
			audio: { ...baseSample.audio, durationMs: 2000 },
			tags: { ...baseSample.tags, slice: 'redline_and_longform' },
		})
		const sampleC = sampleFixture({
			sampleId: 's3',
			audio: { ...baseSample.audio, durationMs: 1000 },
		})
		const details = [
			{
				sample: baseSample,
				score: {
					runId: 'run_a',
					sampleId: 's1',
					callStatus: 'ok' as const,
					errorMessage: null,
					hypRaw: 'Hello Speedo world.',
					hypNormalized: 'hello speedo world',
					normAlignment: [],
					fmtAlignment: [],
					normS: 0,
					normD: 0,
					normI: 0,
					normN: 3,
					normErrorRate: 0,
					fmtS: 0,
					fmtD: 0,
					fmtI: 0,
					fmtN: 3,
					fmtErrorRate: 0,
					entityTotal: 1,
					entityHits: 1,
					tail3ExactMatch: 1,
					falseEmission: 0,
					hasLooping: 0,
					wallElapsedMs: 100,
					engineDecodeMs: 80,
					ttftMs: null,
					wfcMedianMs: null,
					stableLatencyMedianMs: null,
					endpointLatencyMs: null,
					prematureCutoff: 0,
					neFormatted: 0,
					neNormalized: 0,
					wordTimings: [],
					auditTag: null,
					auditNote: null,
				},
			},
			{
				sample: sampleB,
				score: {
					runId: 'run_a',
					sampleId: 's2',
					callStatus: 'error' as const,
					errorMessage: 'timeout err',
					hypRaw: null,
					hypNormalized: null,
					normAlignment: [],
					fmtAlignment: [],
					normS: null,
					normD: null,
					normI: null,
					normN: null,
					normErrorRate: 0.4,
					fmtS: null,
					fmtD: null,
					fmtI: null,
					fmtN: null,
					fmtErrorRate: null,
					entityTotal: 0,
					entityHits: 0,
					tail3ExactMatch: null,
					falseEmission: 1,
					hasLooping: 0,
					wallElapsedMs: 500,
					engineDecodeMs: null,
					ttftMs: null,
					wfcMedianMs: null,
					stableLatencyMedianMs: null,
					endpointLatencyMs: null,
					prematureCutoff: 0,
					neFormatted: null,
					neNormalized: null,
					wordTimings: [],
					auditTag: 'confirmed_model_bug' as const,
					auditNote: 'hallucination note',
				},
			},
			{
				sample: sampleC,
				score: {
					runId: 'run_a',
					sampleId: 's3',
					callStatus: 'empty' as const,
					errorMessage: null,
					hypRaw: '',
					hypNormalized: '',
					normAlignment: [],
					fmtAlignment: [],
					normS: 0,
					normD: 3,
					normI: 0,
					normN: 3,
					normErrorRate: 1,
					fmtS: 0,
					fmtD: 3,
					fmtI: 0,
					fmtN: 3,
					fmtErrorRate: 1,
					entityTotal: 0,
					entityHits: 0,
					tail3ExactMatch: 0,
					falseEmission: 0,
					hasLooping: 0,
					wallElapsedMs: 240,
					engineDecodeMs: null,
					ttftMs: null,
					wfcMedianMs: null,
					stableLatencyMedianMs: null,
					endpointLatencyMs: null,
					prematureCutoff: 1,
					neFormatted: null,
					neNormalized: null,
					wordTimings: [],
					auditTag: null,
					auditNote: null,
				},
			},
		]

		const stats = computeRunExecutionStats(runSummary.run, details)
		expect(stats.totalCases).toBe(3)
		expect(stats.okCount).toBe(1)
		expect(stats.errorCount).toBe(1)
		expect(stats.emptyCount).toBe(1)
		expect(stats.auditedCount).toBe(1)
		expect(stats.redlineBreachCount).toBe(2)
		expect(stats.wallDurationMs).toBe(12_000)
		expect(stats.totalAudioMs).toBe(7000)
		expect(stats.avgCaseMs).toBe(280)

		const overallSlice = runSummary.overall
		if (!overallSlice) throw new Error('Expected overall slice fixture')
		const sliceRows = buildRunSliceBreakdown([
			overallSlice,
			{ ...overallSlice, sliceKey: 'slice:en_mfa_latency', normMer: 0.05, sampleCount: 4 },
			{ ...overallSlice, sliceKey: 'slice:redline_and_longform', normMer: null, sampleCount: 2 },
			{ ...overallSlice, sliceKey: 'slice:zhen_codeswitch', normMer: 0.14, sampleCount: 5 },
		])
		expect(sliceRows.map((s) => s.sliceLabel)).toEqual([
			'zhen_codeswitch',
			'en_mfa_latency',
			'redline_and_longform',
		])
		expect(sliceRows[0]?.normMerPct).toBe(14)

		expect(
			filterAndSortRunCases(details, {
				filter: 'all',
				slice: 'all',
				query: '',
				sortBy: 'order',
			}).length,
		).toBe(3)
		expect(
			filterAndSortRunCases(details, {
				filter: 'ok',
				slice: 'all',
				query: '',
				sortBy: 'order',
			}).length,
		).toBe(1)
		expect(
			filterAndSortRunCases(details, {
				filter: 'issues',
				slice: 'all',
				query: '',
				sortBy: 'order',
			}).length,
		).toBe(2)
		expect(
			filterAndSortRunCases(details, {
				filter: 'high-mer',
				slice: 'all',
				query: '',
				sortBy: 'worst-mer',
			}).map((x) => x.sample.sampleId),
		).toEqual(['s3', 's2'])
		expect(
			filterAndSortRunCases(details, {
				filter: 'audited',
				slice: 'redline_and_longform',
				query: 'hallucination',
				sortBy: 'slowest',
			}).map((x) => x.sample.sampleId),
		).toEqual(['s2'])
		expect(
			filterAndSortRunCases(details, {
				filter: 'all',
				slice: 'all',
				query: '',
				sortBy: 'slowest',
			}).map((x) => x.sample.sampleId),
		).toEqual(['s2', 's3', 's1'])

		const peerExact = runSummaryFixture('run_b', 0.04, 25)
		const peerDiffSuite = runSummaryFixture('run_c', 0.04, 25)
		peerDiffSuite.run.datasetId = 'other-v1.0'
		peerDiffSuite.run.selectedSamplesSha256 = 'diff'
		expect(pickBestComparePeer(runSummary, [runSummary, peerExact])).toBe('run_b')
		expect(pickBestComparePeer(runSummary, [runSummary, peerDiffSuite])).toBe('run_c')
		expect(pickBestComparePeer(runSummary, [runSummary])).toBeNull()

		expect(countDisputedArbitrationCandidates(details)).toBe(0)
		expect(countAudioArbitratedSamples(details)).toEqual({ total: 0, waived: 0 })
		const arbDetails: EvaluatedSampleDetail[] = details.map((d, idx) =>
			idx === 0
				? {
						...d,
						score: {
							...d.score,
							extMetrics: {
								...(d.score as EvaluatedSampleDetail['score']).extMetrics,
								semanticJudgeSeverity: 'critical',
								suspectedDirtyGt: true,
								audioArbOutcome: 'gt_defective_hyp_faithful',
								audioArbOverrodeSemantic: true,
							},
						},
					}
				: d,
		)
		expect(countDisputedArbitrationCandidates(arbDetails)).toBe(1)
		expect(countAudioArbitratedSamples(arbDetails)).toEqual({ total: 1, waived: 1 })
	})

	test('builds dynamic Eval Group names from suite, slices, specs, and existing runs', () => {
		expect(
			buildDefaultEvalGroupName({
				datasetId: 'baseline-100-v1.0',
				datasetName: 'Baseline 100',
				specs: [],
			}),
		).toBe('Baseline 100 Comparison')

		expect(
			buildDefaultEvalGroupName({
				datasetId: 'baseline-100-v1.0',
				datasetName: 'Baseline 100',
				slices: ['en_mfa_latency'],
				specs: [
					{ providerId: 'azure-mai-2.5', mode: 'batch' },
					{ providerId: 'qwen3-asr', mode: 'batch' },
				],
			}),
		).toBe('Baseline 100 [en_mfa_latency] · MAI-Transcribe-2.5 vs Qwen3-ASR 1.7B')

		expect(
			buildDefaultEvalGroupName({
				datasetId: 'global-open-120-v1.0',
				slices: ['en', 'zh'],
				specs: [
					{ providerId: 'azure-mai-2.5', mode: 'batch' },
					{ providerId: 'gemini-2.5-flash', mode: 'batch' },
					{ providerId: 'qwen3-asr', mode: 'batch' },
					{ providerId: 'local-whisper-http', mode: 'batch' },
				],
			}),
		).toBe('Global Open 120 [2 slices] · MAI-Transcribe-2.5 vs Gemini 2.5 Flash +2')

		expect(
			buildDefaultEvalGroupName({
				datasetId: 'smoke-v1.0',
				specs: [
					{ providerId: 'azure-mai-2', mode: 'batch' },
					{ providerId: 'azure-mai-2', mode: 'streaming' },
				],
			}),
		).toBe('Smoke · MAI-Transcribe-2 (Batch vs Streaming)')

		expect(
			buildDefaultEvalGroupName({
				datasetId: 'smoke-v1.0',
				specs: [
					{ providerId: 'azure-mai-2.5', mode: 'batch' },
					{ providerId: 'azure-mai-2.5', mode: 'batch', hotwordsText: 'Antigravity, Speedo' },
				],
			}),
		).toBe('Smoke · MAI-Transcribe-2.5 (Base vs +HW)')

		expect(
			buildDefaultEvalGroupName({
				datasetId: 'smoke-v1.0',
				specs: [
					{ providerId: 'azure-mai-2.5', mode: 'batch', hotwords: ['Speedo'] },
					{ providerId: 'azure-mai-2.5', mode: 'batch', hotwords: ['Speedo'] },
				],
			}),
		).toBe('Smoke · MAI-Transcribe-2.5 (2 runs)')

		expect(
			buildDefaultEvalGroupName({
				datasetId: 'smoke-v1.0',
				specs: [{ providerId: 'mock', mode: 'batch' }],
			}),
		).toBe('Smoke · Speedo Mock ASR')

		expect(buildDefaultGroupNameFromRuns([])).toBe('Comparison Group')

		const r1 = runSummaryFixture('r_1', 0.04, 15)
		r1.run.datasetId = 'e2e-smoke-v1'
		r1.run.providerId = 'mock'
		const r2 = runSummaryFixture('r_2', 0.06, 12)
		r2.run.datasetId = 'e2e-smoke-v1'
		r2.run.providerId = 'azure-mai-2.5'
		const r3 = runSummaryFixture('r_3', 0.05, 10)
		r3.run.datasetId = 'baseline-100-v1.0'
		r3.run.providerId = 'qwen3-asr'

		expect(
			buildDefaultGroupNameFromRuns(
				[r1, r2],
				[
					{
						datasetId: 'e2e-smoke-v1',
						name: 'E2E Synthetic Smoke',
						version: '1.0',
						relativeDir: 'e2e-smoke-v1',
						manifestSha256: 'abc',
						sampleCount: 10,
						speechSampleCount: 10,
						nonSpeechCount: 0,
						mfaWordAlignedSamples: 0,
						totalDurationMs: 10_000,
						tiers: {},
						slices: {},
						languages: {},
						createdAt: '2026-01-01T00:00:00Z',
					},
				],
			),
		).toBe('E2E Synthetic Smoke · Speedo Mock ASR vs MAI-Transcribe-2.5')

		expect(buildDefaultGroupNameFromRuns([r1, r3])).toBe(
			'Multi-Suite (2 suites) · Speedo Mock ASR vs Qwen3-ASR 1.7B',
		)
	})
})
