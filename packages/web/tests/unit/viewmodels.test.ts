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

function sampleFixture(overrides?: Partial<ManifestSample>): ManifestSample {
	return {
		sampleId: 's1',
		tier: 'tier0_smoke',
		audio: {
			relativePath: 'audio/s1.wav',
			sha256: 'abc',
			durationMs: 4000,
			sampleRate: 16000,
			speechOnsetMs: 200,
			speechOffsetMs: 3600,
		},
		groundTruth: {
			language: 'en',
			refFormatted: 'Hello Speedo world.',
			refSpoken: 'hello speedo world',
			entities: ['Speedo'],
			isNonSpeechFixture: false,
		},
		wordAlignments: [
			{ unit: 'hello', startMs: 200, endMs: 800 },
			{ unit: 'speedo', startMs: 900, endMs: 1800 },
			{ unit: 'world', startMs: 1900, endMs: 3600 },
		],
		tags: {
			slice: 'en_mfa_latency',
			subslice: 'librispeech_clean',
			domain: 'tech',
			acoustic: 'clean',
			phenomena: ['entity'],
			speakerId: 'spk1',
			source: 'test',
			hasWordAlignments: true,
		},
		...overrides,
	}
}

function runSummaryFixture(
	runId: string,
	normMer: number,
	rtfx: number,
	falseEmission = 0,
): RunSummaryItem {
	const run: EvalRunRecord = {
		runId,
		datasetId: 'smoke-v1.0',
		providerId: 'azure-mai-2.5',
		mode: 'batch',
		selector: { datasetId: 'smoke-v1.0' },
		selectedSampleCount: 10,
		selectedSamplesSha256: 'same-hash',
		status: 'completed',
		configFingerprint: 'fp',
		invokeConfig: {},
		normalizerVersion: 'v1',
		envSnapshot: {},
		batchWallMs: 1000,
		traceDir: '/tmp',
		startedAt: runId,
		completedAt: runId,
		scoredAt: runId,
	}
	const overall: SliceAggregateRecord = {
		runId,
		sliceKey: 'ALL',
		sampleCount: 10,
		speechSampleCount: 8,
		failureRate: 0,
		emptyRate: 0,
		normMer,
		fmtMer: normMer + 0.02,
		subRate: normMer,
		delRate: 0,
		insRate: 0,
		entityFnr: 0,
		tail3ExactMatchRate: 1,
		falseEmissionRate: falseEmission,
		loopingRate: 0,
		rtfxThroughput: rtfx,
		rtfxSampleP50: rtfx,
		rtfxSampleP95: rtfx,
		rtfxEngine: rtfx,
		ttftP50Ms: null,
		ttftP90Ms: null,
		ttftP95Ms: null,
		ttftP99Ms: null,
		wfcP50Ms: null,
		wfcP90Ms: null,
		wfcP95Ms: null,
		stableLatencyP50Ms: null,
		stableLatencyP90Ms: null,
		stableLatencyP95Ms: null,
		stableLatencyP99Ms: null,
		endpointP50Ms: null,
		endpointP95Ms: null,
		prematureCutoffRate: 0,
		neFormattedMean: null,
		neNormalizedMean: null,
	}
	return { run, overall, slices: [overall] }
}

describe('Navigation & Cases ViewModels', () => {
	test('round-trips deep link path state and builds hierarchical workspace breadcrumbs', () => {
		const encoded = serializeNavigationUrl({
			view: 'replay',
			runId: 'r1',
			sampleId: 's1',
		})
		expect(encoded).toBe('/replay?runId=r1&sampleId=s1')
		const parsed = parseNavigationLocation(encoded)
		expect(parsed).toEqual({ view: 'replay', runId: 'r1', sampleId: 's1' })
		expect(parseNavigationLocation('/').view).toBe('leaderboard')
		expect(parseNavigationLocation('/invalid').view).toBe('leaderboard')
		expect(parseNavigationLocation('/leaderboard').view).toBe('leaderboard')
		expect(parseNavigationLocation('/cases/smoke-v1.0', '?sampleId=s1')).toEqual({
			view: 'cases',
			datasetId: 'smoke-v1.0',
			sampleId: 's1',
		})
		expect(parseNavigationLocation('/models/qwen3%20asr')).toEqual({
			view: 'models',
			modelId: 'qwen3 asr',
		})
		expect(parseNavigationLocation('/models/%E0%A4%A')).toEqual({
			view: 'models',
			modelId: '%E0%A4%A',
		})
		expect(
			serializeNavigationUrl({
				view: 'cases',
				datasetId: 'smoke-v1.0',
				sampleId: 's1',
			}),
		).toBe('/cases/smoke-v1.0?sampleId=s1')
		expect(
			serializeNavigationUrl({
				view: 'replay',
				datasetId: 'smoke-v1.0',
				modelId: 'qwen3-asr',
				groupId: 'g1',
				runId: 'r1',
				compareRunId: 'r2',
				sampleId: 's1',
				evalId: 'e1',
			}),
		).toBe(
			'/replay?modelId=qwen3-asr&datasetId=smoke-v1.0&groupId=g1&runId=r1&compareRunId=r2&sampleId=s1&evalId=e1',
		)

		expect(WORKSPACE_GROUPS).toEqual({
			suites: 'Workbench',
			cases: 'Workbench',
			models: 'Workbench',
			playground: 'Workbench',
			runs: 'Workbench',
			'run-progress': 'Workbench',
			leaderboard: 'Diagnostics',
			replay: 'Diagnostics',
			'bad-cases': 'Diagnostics',
			'ai-reports': 'Diagnostics',
			settings: 'System',
		})

		expect(buildWorkspaceHeaderTrail({ nav: { view: 'suites' } })).toEqual({
			breadcrumbs: [{ label: 'Workbench' }],
			title: 'Suites',
		})
		expect(buildWorkspaceHeaderTrail({ nav: { view: 'replay' } })).toEqual({
			breadcrumbs: [{ label: 'Diagnostics' }],
			title: 'Replay & Compare',
		})
		expect(buildWorkspaceHeaderTrail({ nav: { view: 'settings' } })).toEqual({
			breadcrumbs: [{ label: 'System' }],
			title: 'Settings',
		})
		expect(
			buildWorkspaceHeaderTrail({
				nav: { view: 'models', modelId: 'azure-mai-2.5' },
				modelDisplayName: 'MAI-Transcribe-2.5',
			}),
		).toEqual({
			breadcrumbs: [{ label: 'Workbench' }, { label: 'Models', href: '/models' }],
			title: 'MAI-Transcribe-2.5',
		})
		expect(
			buildWorkspaceHeaderTrail({
				nav: { view: 'models', modelId: 'local-whisper-http' },
				modelDisplayName: '   ',
			}),
		).toEqual({
			breadcrumbs: [{ label: 'Workbench' }, { label: 'Models', href: '/models' }],
			title: 'local-whisper-http',
		})
		expect(
			buildWorkspaceHeaderTrail({
				nav: { view: 'runs' },
				runsStage: 'configure',
			}),
		).toEqual({
			breadcrumbs: [{ label: 'Workbench' }],
			title: 'Eval Runs',
		})
		expect(
			buildWorkspaceHeaderTrail({
				nav: { view: 'runs' },
				runsStage: 'plan',
			}),
		).toEqual({
			breadcrumbs: [{ label: 'Workbench' }, { label: 'Eval Runs', href: '/runs' }],
			title: 'Execution Plan',
		})
		expect(
			buildWorkspaceHeaderTrail({
				nav: { view: 'run-progress', runId: 'run_1' },
			}),
		).toEqual({
			breadcrumbs: [{ label: 'Workbench' }, { label: 'Eval Runs', href: '/runs' }],
			title: 'Run Progress',
		})
	})

	test('builds hierarchy tree, filters cases, and converts filter to selector', () => {
		const s1 = sampleFixture()
		const s2 = sampleFixture({
			sampleId: 'sil_1',
			tags: {
				slice: 'redline_and_longform',
				subslice: 'redline_nonspeech',
				domain: 'synthetic',
				acoustic: 'silence',
				phenomena: [],
				speakerId: 'sys',
				source: 'syn',
				hasWordAlignments: false,
			},
			groundTruth: {
				language: 'none',
				refFormatted: '',
				refSpoken: '',
				entities: [],
				isNonSpeechFixture: true,
			},
			wordAlignments: [],
		})
		const s3 = sampleFixture({
			sampleId: 'zh_1',
			tier: 'tier1_golden',
			tags: {
				slice: 'entity_and_itn',
				subslice: 'zh_named_entity',
				domain: 'tech',
				acoustic: 'clean',
				phenomena: ['entity'],
				speakerId: 'spk2',
				source: 'test',
				hasWordAlignments: false,
			},
		})
		const s4 = sampleFixture({
			sampleId: 'en_2',
			tier: 'tier0_smoke',
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'commonvoice_en',
				domain: 'tech',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk3',
				source: 'test',
				hasWordAlignments: true,
			},
		})
		const tree = buildDatasetHierarchy([s3, s2, s4, s1])
		expect(tree.length).toBe(2)
		expect(tree[0]?.slices.length).toBe(2)

		const f = { ...defaultCasesFilter('smoke-v1.0'), onlyMfa: true, search: 'speedo' }
		expect(CASES_DEFAULT_PAGE_SIZE).toBe(30)
		expect(filterDatasetCases([s1, s2], f).map((s) => s.sampleId)).toEqual(['s1'])
		expect(
			filterDatasetCases([s1, s2], {
				...defaultCasesFilter('smoke-v1.0'),
				tier: 'tier0_smoke',
				fixtureMode: 'only',
			}).map((s) => s.sampleId),
		).toEqual(['sil_1'])
		expect(
			filterDatasetCases([s1, s2], {
				...defaultCasesFilter('smoke-v1.0'),
				slice: 'en_mfa_latency',
				subslice: 'librispeech_clean',
				language: 'en',
			}).map((s) => s.sampleId),
		).toEqual(['s1'])
		expect(
			filterDatasetCases([s1, s2], {
				...defaultCasesFilter('smoke-v1.0'),
				fixtureMode: 'exclude',
			}).map((s) => s.sampleId),
		).toEqual(['s1'])
		expect(casesFilterToRunSelector(f).requireWordAlignments).toBe(true)
		expect(formatDurationCompact(0)).toBe('0.0s')
		expect(formatDurationCompact(4500)).toBe('4.5s')
		expect(formatDurationCompact(65_000)).toBe('1m 05s')

		expect(formatAuditTagLabel(null)).toBe('Unreviewed')
		expect(formatAuditTagLabel('confirmed_model_bug')).toBe('Confirmed Model Bug')

		expect(
			computeEditMixSegments({
				substitutions: 0,
				deletions: 0,
				insertions: 0,
				totalEdits: 0,
				referenceUnits: 10,
			}),
		).toEqual({ subPct: 0, delPct: 0, insPct: 0, totalEdits: 0 })
		expect(
			computeEditMixSegments({
				substitutions: 2,
				deletions: 1,
				insertions: 1,
				totalEdits: 4,
				referenceUnits: 10,
			}),
		).toEqual({ subPct: 50, delPct: 25, insPct: 25, totalEdits: 4 })
	})
})

describe('WAV Byte Range & Client Mic WAV Encoder ViewModel', () => {
	test('computes aligned HTTP 206 byte range and builds valid RIFF WAV', () => {
		const range = computeClipByteRange({
			clipStartMs: 500,
			clipEndMs: 3500,
			sampleRate: 16000,
			totalDurationMs: 4000,
		})
		expect(range.byteStart).toBe(44 + 8000 * 2)
		expect(range.pcmByteLength % 2).toBe(0)

		const wrapped = wrapPcm16SliceAsWav(new Uint8Array(320), 16000)
		expect(String.fromCharCode(...wrapped.slice(0, 4))).toBe('RIFF')
		expect(wrapped.byteLength).toBe(44 + 320)

		const micWav = encodeFloat32ChunksTo16kMonoWav([new Float32Array(480)], 48000)
		expect(micWav.byteLength).toBe(44 + 160 * 2)
	})
})

describe('Leaderboard, Compare, Replay & LiveRuns ViewModels', () => {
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
	})

	test('computes ±1.5s token clip windows and scrubs streaming timeline partials', () => {
		const sample = sampleFixture()
		const tokens = buildInteractiveDiffTokens(
			[{ op: 'sub', ref: 'speedo', hyp: 'spido', startMs: 900, endMs: 1800 }],
			sample,
			1500,
		)
		expect(tokens[0]?.clipStartMs).toBe(0)
		expect(tokens[0]?.clipEndMs).toBe(3300)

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
		const mid = computeStreamTimelineState(records, sample.wordAlignments, 1300)
		expect(mid.currentText).toBe('hello spido')
		expect(mid.partialRevisions).toBe(2)
		expect(mid.erasedCharsCount).toBe(2)
		expect(mid.activeWords[1]?.current).toBe(true)
	})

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
					endpointSummary: 'http://127.0.0.1:18080/v1',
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

		expect(parseNavigationLocation('/run-progress').view).toBe('run-progress')
		expect(WORKSPACE_LABELS['run-progress']).toBe('Run Progress')
	})
})

describe('Run Identity & Navigation Labels ViewModels', () => {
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

	test('explains all badge glossary tooltips cleanly', () => {
		expect(describeMerTooltip('Norm', 3.2)).toContain('归一化')
		expect(describeMerTooltip('Fmt', 12)).toContain('书面格式')
		expect(describeMerTooltip(undefined, 20)).toContain('偏高')
		expect(describeMerTooltip('Norm', null)).toContain('N/A')
		expect(describeMetricLabelTooltip('TTFT')).toContain('首字延迟')
		expect(describeMetricLabelTooltip('Unknown')).toBeUndefined()
		expect(describeNormalizerTooltip('norm-ts-v1.0.0')).toContain('norm-ts-v1.0.0')
		expect(describeLoopLagTooltip('idle', null)).toContain('未运行')
		expect(describeLoopLagTooltip('healthy', 1.2)).toContain('健康')
		expect(describeLoopLagTooltip('elevated', 12)).toContain('拥挤')
		expect(describeLoopLagTooltip('saturated', 55)).toContain('过载')
		expect(describeMfaTooltip(8)).toContain('8 个单元')
		expect(describeMfaTooltip()).toContain('Forced Aligner')
		expect(describeParetoTooltip()).toContain('Pareto')
		expect(describeScore5Tooltip(4.6)).toContain('4.60')
		expect(describeRtfxTooltip(30)).toContain('30.00x')
		expect(describeModeTooltip('streaming')).toContain('Streaming')
		expect(describeModeTooltip('batch')).toContain('Batch')
		expect(describeHotwordsTooltip()).toContain('+HW')
		expect(describeLocationTooltip('local')).toContain('Local')
		expect(describeLocationTooltip('cloud')).toContain('Cloud')
		expect(describeProviderCapabilityTooltip('batch', true)).toContain('支持')
		expect(describeProviderCapabilityTooltip('streaming', false)).toContain('不支持')
		expect(describeProviderCapabilityTooltip('partials', true)).toContain('中间')
		expect(describeProviderCapabilityTooltip('hotwords', false)).toContain('热词')
		expect(describeKeySourceTooltip('none', false)).toContain('未检测')
		expect(describeKeySourceTooltip('settings', true)).toContain('本地配置库')
		expect(describeKeySourceTooltip('env', true)).toContain('GEMINI_API_KEY')
		expect(describeKeySourceTooltip('magpie', true)).toContain('magpie')
		for (const st of [
			'ok',
			'empty',
			'timeout',
			'error',
			'completed',
			'running',
			'failed',
			'harness_saturated',
			'custom',
		]) {
			expect(describeCallStatusTooltip(st).length).toBeGreaterThan(4)
		}
		expect(describeLanguageTooltip('none', true)).toContain('非语音')
		expect(describeLanguageTooltip('zh')).toContain('中文')
		expect(describeLanguageTooltip('custom')).toContain('custom')
		expect(describeSliceTooltip('en_mfa_latency')).toContain('MFA')
		expect(describeSliceTooltip('custom_slice')).toContain('custom_slice')
		expect(describeSourceKindTooltip('dataset_sample')).toContain('Suite 内置标注 Case')
		expect(describeSourceKindTooltip('upload_wav')).toContain('上传')
		expect(describeSourceKindTooltip('mic_recording')).toContain('麦克风')
		expect(describeSourceKindTooltip('other')).toContain('other')
		expect(describeRedlineGuardTooltip(true)).toContain('PASS')
		expect(describeRedlineGuardTooltip(false, ['Empty Hypothesis'])).toContain('Empty Hypothesis')
		expect(describeRedlineReasonTooltip('Empty Hypothesis')).toContain('空转写')
		expect(describeRedlineReasonTooltip('Call Failure: 2/16')).toContain('接口调用异常')
		expect(describeRedlineReasonTooltip('Other')).toContain('Other')
		expect(describeAuditTagTooltip(null)).toContain('尚未')
		expect(describeAuditTagTooltip('dirty_ground_truth')).toContain('Dirty Ground Truth')
		expect(describeAuditTagTooltip('custom_tag')).toContain('custom_tag')
		for (const op of ['sub', 'del', 'ins', 'eq']) {
			expect(describeEditOpTooltip(op).length).toBeGreaterThan(4)
		}
		expect(describeCerModeTooltip()).toContain('字符错误率')
		expect(describeUnexpectedBehaviorTooltip('Hallucination')).toContain('False Emission')
		expect(describeUnexpectedBehaviorTooltip('Other')).toContain('Other')
		expect(describeComparabilityTooltip(true)).toContain('PASS')
		expect(describeComparabilityTooltip(false, ['Dataset mismatch'])).toContain('Dataset mismatch')
		for (const d of [
			'Cross-track',
			'hotwords differ',
			'ITN differ',
			'Formatted mismatch',
			'Other',
		]) {
			expect(describeDisclosureTooltip(d).length).toBeGreaterThan(4)
		}
		expect(describeVerdictTooltip('pass')).toContain('Pass')
		expect(describeVerdictTooltip('unknown_v')).toContain('unknown_v')
		expect(describeWinTieLossTooltip('win', 5)).toContain('5W')
		expect(describeWinTieLossTooltip('tie', 2)).toContain('2T')
		expect(describeWinTieLossTooltip('loss', 1)).toContain('1L')
		expect(describeRootCauseCategoryTooltip('acoustic')).toContain('声学')
		expect(describeRootCauseCategoryTooltip('other')).toContain('other')
		expect(describeSeverityTooltip('high')).toContain('High')
		expect(describeSeverityTooltip('medium')).toContain('Medium')
		expect(describeSeverityTooltip('low')).toContain('Low')
		for (const ev of ['partial', 'final', 'endpoint', 'error', 'other']) {
			expect(describeStreamEventTypeTooltip(ev).length).toBeGreaterThan(4)
		}
		expect(describeStreamWordStateTooltip('current', 'hi', 100, 200)).toContain('正在发声')
		expect(describeStreamWordStateTooltip('spoken', 'hi', 100, 200)).toContain('完成发声')
		expect(describeStreamWordStateTooltip('upcoming', 'hi', 100, 200)).toContain('尚未发声')
	})

	test('aggregates Case Suites rows, stats, charts, filters, and navigation route', () => {
		expect(parseNavigationLocation('/suites').view).toBe('suites')
		expect(WORKSPACE_LABELS.suites).toBe('Suites')
		expect(formatHoursCompact(0)).toBe('0s')
		expect(formatHoursCompact(45_000)).toBe('45.0s')
		expect(formatHoursCompact(1_800_000)).toBe('30.0m')
		expect(formatHoursCompact(7_200_000)).toBe('2.0h')

		const datasets: DatasetCatalogEntry[] = [
			{
				datasetId: 'smoke-v1.0',
				name: 'Tier-0 Fast Smoke',
				description: 'Quick bilingual smoke benchmark',
				version: '1.0.0',
				relativeDir: 'smoke-v1.0',
				manifestSha256: 'abc',
				sampleCount: 16,
				speechSampleCount: 11,
				nonSpeechCount: 5,
				mfaWordAlignedSamples: 3,
				totalDurationMs: 330_000,
				tiers: { tier0_smoke: 16 },
				slices: { en_mfa_latency: 3, redline_and_longform: 5, zhen_codeswitch: 8 },
				languages: { en: 8, zh: 3, none: 5 },
				createdAt: '2026-12-08T00:00:00Z',
				note: 'Needs code-switching watch',
			},
			{
				datasetId: 'empty-v1.0',
				name: 'Empty Placeholder',
				version: '1.0.0',
				relativeDir: 'empty-v1.0',
				manifestSha256: 'def',
				sampleCount: 0,
				speechSampleCount: 0,
				nonSpeechCount: 0,
				mfaWordAlignedSamples: 0,
				totalDurationMs: 0,
				tiers: {},
				slices: {},
				languages: {},
				createdAt: '2026-12-08T00:00:00Z',
			},
		]
		const runs: RunSummaryItem[] = [
			{
				run: {
					runId: 'run_1',
					datasetId: 'smoke-v1.0',
					providerId: 'azure-mai-2.5',
					mode: 'batch',
					selector: { datasetId: 'smoke-v1.0' },
					selectedSampleCount: 16,
					selectedSamplesSha256: 'abc',
					status: 'completed',
					configFingerprint: 'fp',
					invokeConfig: {},
					normalizerVersion: 'v1',
					envSnapshot: {},
					batchWallMs: 5000,
					traceDir: '/tmp',
					startedAt: '2026-12-09T01:00:00Z',
					completedAt: '2026-12-09T01:01:00Z',
					scoredAt: '2026-12-09T01:01:00Z',
				},
				overall: {
					runId: 'run_1',
					sliceKey: 'ALL',
					sampleCount: 16,
					speechSampleCount: 11,
					failureRate: 0,
					emptyRate: 0,
					normMer: 0.068,
					fmtMer: 0.118,
					subRate: 0.04,
					delRate: 0.02,
					insRate: 0.008,
					entityFnr: 0.1,
					tail3ExactMatchRate: 1,
					falseEmissionRate: 0,
					loopingRate: 0,
					rtfxThroughput: 51,
					rtfxSampleP50: 18,
					rtfxSampleP95: 40,
					rtfxEngine: 55,
					ttftP50Ms: null,
					ttftP90Ms: null,
					ttftP95Ms: null,
					ttftP99Ms: null,
					wfcP50Ms: null,
					wfcP90Ms: null,
					wfcP95Ms: null,
					stableLatencyP50Ms: null,
					stableLatencyP90Ms: null,
					stableLatencyP95Ms: null,
					stableLatencyP99Ms: null,
					endpointP50Ms: null,
					endpointP95Ms: null,
					prematureCutoffRate: null,
					neFormattedMean: null,
					neNormalizedMean: null,
				},
				slices: [],
			},
			{
				run: {
					runId: 'run_2',
					datasetId: 'smoke-v1.0',
					providerId: 'azure-mai-2.5',
					mode: 'batch',
					selector: { datasetId: 'smoke-v1.0' },
					selectedSampleCount: 16,
					selectedSamplesSha256: 'abc',
					status: 'completed',
					configFingerprint: 'fp',
					invokeConfig: {},
					normalizerVersion: 'v1',
					envSnapshot: {},
					batchWallMs: 5200,
					traceDir: '/tmp',
					startedAt: '2026-12-09T02:00:00Z',
					completedAt: '2026-12-09T02:01:00Z',
					scoredAt: '2026-12-09T02:01:00Z',
				},
				overall: {
					runId: 'run_2',
					sliceKey: 'ALL',
					sampleCount: 16,
					speechSampleCount: 11,
					failureRate: 0.05,
					emptyRate: 0,
					normMer: 0.052,
					fmtMer: 0.102,
					subRate: 0.03,
					delRate: 0.015,
					insRate: 0.007,
					entityFnr: 0.05,
					tail3ExactMatchRate: 1,
					falseEmissionRate: 0,
					loopingRate: 0,
					rtfxThroughput: 45,
					rtfxSampleP50: 19,
					rtfxSampleP95: 41,
					rtfxEngine: 50,
					ttftP50Ms: null,
					ttftP90Ms: null,
					ttftP95Ms: null,
					ttftP99Ms: null,
					wfcP50Ms: null,
					wfcP90Ms: null,
					wfcP95Ms: null,
					stableLatencyP50Ms: null,
					stableLatencyP90Ms: null,
					stableLatencyP95Ms: null,
					stableLatencyP99Ms: null,
					endpointP50Ms: null,
					endpointP95Ms: null,
					prematureCutoffRate: null,
					neFormattedMean: null,
					neNormalizedMean: null,
				},
				slices: [],
			},
			{
				run: {
					runId: 'run_3_stream',
					datasetId: 'smoke-v1.0',
					providerId: 'azure-mai-2-stream',
					mode: 'streaming',
					selector: { datasetId: 'smoke-v1.0' },
					selectedSampleCount: 16,
					selectedSamplesSha256: 'abc',
					status: 'completed',
					configFingerprint: 'fp2',
					invokeConfig: {},
					normalizerVersion: 'v1',
					envSnapshot: {},
					batchWallMs: null,
					traceDir: '/tmp',
					startedAt: '2026-12-09T03:00:00Z',
					completedAt: '2026-12-09T03:02:00Z',
					scoredAt: '2026-12-09T03:02:00Z',
				},
				overall: {
					runId: 'run_3_stream',
					sliceKey: 'ALL',
					sampleCount: 16,
					speechSampleCount: 11,
					failureRate: 0,
					emptyRate: 0,
					normMer: 0.085,
					fmtMer: 0.145,
					subRate: 0.05,
					delRate: 0.025,
					insRate: 0.01,
					entityFnr: 0.12,
					tail3ExactMatchRate: 0.9,
					falseEmissionRate: 0.2,
					loopingRate: 0,
					rtfxThroughput: null,
					rtfxSampleP50: null,
					rtfxSampleP95: null,
					rtfxEngine: null,
					ttftP50Ms: 620,
					ttftP90Ms: 880,
					ttftP95Ms: 910,
					ttftP99Ms: 950,
					wfcP50Ms: 410,
					wfcP90Ms: 650,
					wfcP95Ms: 700,
					stableLatencyP50Ms: 750,
					stableLatencyP90Ms: 1100,
					stableLatencyP95Ms: 1200,
					stableLatencyP99Ms: 1400,
					endpointP50Ms: 500,
					endpointP95Ms: 780,
					prematureCutoffRate: 0,
					neFormattedMean: 0.045,
					neNormalizedMean: 0.039,
				},
				slices: [],
			},
			{
				run: {
					runId: 'run_4_failed',
					datasetId: 'smoke-v1.0',
					providerId: 'gemini-2.5-flash',
					mode: 'batch',
					selector: { datasetId: 'smoke-v1.0' },
					selectedSampleCount: 16,
					selectedSamplesSha256: 'abc',
					status: 'failed',
					configFingerprint: 'fp3',
					invokeConfig: {},
					normalizerVersion: 'v1',
					envSnapshot: {},
					batchWallMs: null,
					traceDir: '/tmp',
					startedAt: '2026-12-09T04:00:00Z',
					completedAt: null,
					scoredAt: null,
				},
				overall: null,
				slices: [],
			},
		]

		const rows = buildSuiteRows(datasets, runs)
		expect(rows.length).toBe(2)
		expect(rows[0]?.datasetId).toBe('smoke-v1.0')
		expect(rows[0]?.bestNormMerPct).toBe(5.2)
		expect(rows[0]?.runCount).toBe(4)
		expect(rows[0]?.modelCount).toBe(3)
		expect(rows[0]?.bestModelProviderId).toBe('azure-mai-2.5')
		expect(rows[0]?.testedProviderIds).toEqual([
			'azure-mai-2.5',
			'azure-mai-2-stream',
			'gemini-2.5-flash',
		])
		expect(rows[1]?.mfaPct).toBe(0)
		expect(rows[1]?.modelCount).toBe(0)
		expect(rows[1]?.bestModelProviderId).toBeNull()

		expect(filterSuiteRows(rows, '').length).toBe(2)
		expect(filterSuiteRows(rows, 'smoke').length).toBe(1)
		expect(filterSuiteRows(rows, 'bilingual').length).toBe(1)
		expect(filterSuiteRows(rows, 'watch').length).toBe(1)
		expect(filterSuiteRows(rows, 'en_mfa_latency').length).toBe(1)
		expect(filterSuiteRows(rows, 'zh').length).toBe(1)
		expect(filterSuiteRows(rows, 'gemini-2.5').length).toBe(1)
		expect(filterSuiteRows(rows, 'placeholder').length).toBe(1)
		expect(filterSuiteRows(rows, 'not-found')).toEqual([])

		const modelPerf = buildSuiteModelPerformance('smoke-v1.0', runs)
		expect(modelPerf.length).toBe(3)
		expect(modelPerf[0]?.providerId).toBe('azure-mai-2.5')
		expect(modelPerf[0]?.runCount).toBe(2)
		expect(modelPerf[0]?.bestRunId).toBe('run_2')
		expect(modelPerf[0]?.bestNormMerPct).toBe(5.2)
		expect(modelPerf[0]?.avgNormMerPct).toBe(6)
		expect(modelPerf[0]?.medianRtfx).toBe(48)
		expect(modelPerf[0]?.redlinePassRatePct).toBe(50)
		expect(modelPerf[1]?.providerId).toBe('azure-mai-2-stream')
		expect(modelPerf[1]?.bestTtftP50Ms).toBe(620)
		expect(modelPerf[1]?.avgNeRatio).toBeCloseTo(0.039, 4)
		expect(modelPerf[1]?.redlinePassRatePct).toBe(0)
		expect(modelPerf[2]?.providerId).toBe('gemini-2.5-flash')
		expect(modelPerf[2]?.bestNormMerPct).toBeNull()
		expect(modelPerf[2]?.redlinePassRatePct).toBeNull()
		expect(buildSuiteModelPerformance('empty-v1.0', runs)).toEqual([])

		const history = buildSuiteRunHistory('smoke-v1.0', runs)
		expect(history.map((h) => h.item.run.runId)).toEqual([
			'run_4_failed',
			'run_3_stream',
			'run_2',
			'run_1',
		])
		expect(history[0]?.score5).toBeNull()
		expect(history[0]?.redlinePassed).toBe(false)
		expect(history[3]?.redlinePassed).toBe(true)
		expect(history[3]?.normMerPct).toBe(6.8)
		expect(buildSuiteRunHistory('empty-v1.0', runs)).toEqual([])

		const overviewStats = buildSuiteOverviewStats(rows)
		expect(overviewStats.totalSuites).toBe(2)
		expect(overviewStats.evaluatedSuites).toBe(1)
		expect(overviewStats.annotatedSuites).toBe(1)
		expect(overviewStats.distinctLanguages).toBe(2)
		expect(overviewStats.totalCases).toBe(16)
		expect(buildSuiteOverviewStats([]).avgSampleSec).toBe(0)

		const vol = buildSuiteVolumeChartData(rows)
		expect(vol[0]?.shortLabel).toBe('smoke')
		expect(vol[0]?.tier0).toBe(16)

		const corpusLangs = buildCorpusLanguageChartData(rows)
		expect(corpusLangs[0]?.language).toBe('en')
		expect(corpusLangs[0]?.sharePct).toBe(50)
		expect(buildCorpusLanguageChartData([])).toEqual([])

		expect(buildSelectedSuiteCharts(null)).toEqual({ slices: [], languages: [] })
		const selectedCharts = buildSelectedSuiteCharts(rows[0] ?? null)
		expect(selectedCharts.slices[0]?.name).toBe('zhen_codeswitch')
		expect(selectedCharts.languages[0]?.language).toBe('en')
		expect(buildSelectedSuiteCharts(rows[1] ?? null).slices).toEqual([])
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
				endpointSummary: 'http://127.0.0.1:18080/v1',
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
				authMethod: 'Entra ID',
				configGroup: 'azureMai',
				endpointSummary: 'https://example.services.ai.azure.com',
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
				{ id: 's1', providerId: 'azure-mai-2.5', mode: 'batch', hotwords: ['Speedo'] },
				{ id: 's2', providerId: 'azure-mai-2-stream', mode: 'streaming', hotwords: [] },
				{ id: 's3', providerId: 'local-whisper-http', mode: 'streaming', hotwords: ['AI'] },
				{ id: 's4', providerId: 'custom-cloud', mode: 'batch', hotwords: [] },
				{ id: 's5', providerId: 'custom-cloud', mode: 'batch', hotwords: [] },
			],
			providers: [localProv, azureFastProv, azureStreamProv, geminiProv, otherCloudProv, mockProv],
			runs: [histA],
		})

		expect(plan.isGroup).toBe(true)
		expect(plan.canConfirm).toBe(false)
		expect(plan.totalApiCalls).toBe(15)
		expect(plan.specEstimates[0]?.duplicateRunId).toBe('r_a')
		expect(plan.specEstimates[0]?.estimatedCostUsd).toBe(0.06)
		expect(plan.warnings.some((w) => w.id === 'streaming-no-mfa')).toBe(true)
		expect(plan.warnings.some((w) => w.id === 'long-case')).toBe(true)
		expect(plan.warnings.some((w) => w.id === 'long-wall-time')).toBe(true)
		expect(plan.warnings.some((w) => w.id.startsWith('dup-spec-'))).toBe(true)
		expect(plan.warnings.some((w) => w.id.startsWith('hotwords-unsupported-'))).toBe(true)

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
	})

	test('aggregates multi-vendor model catalog, benchmarks, facets, filters, and sort orders', () => {
		expect(parseNavigationLocation('/models').view).toBe('models')
		expect(WORKSPACE_LABELS.models).toBe('Models')

		const mkProvider = (
			id: string,
			vendorId: string,
			vendorName: string,
			location: 'cloud' | 'local',
			ratePerHourUsd: number,
			configured: boolean,
			supportsStreaming = false,
		): ProviderDescriptor => ({
			providerId: id,
			adapterKind: location === 'local' ? 'openai-whisper-http' : 'azure-mai-fast',
			displayName: id.toUpperCase(),
			modelName: id,
			modelVersion: 'v1',
			location,
			capabilities: {
				supportsBatch: !supportsStreaming,
				supportsStreaming,
				supportsPartials: supportsStreaming,
				supportsWordTimestamps: location === 'local',
				supportsContextualBiasing: location === 'cloud' && !supportsStreaming,
				outputsFormattedText: true,
			},
			configured,
			statusNote: configured ? 'ready' : 'missing creds',
			description: `${vendorName} model ${id}`,
			tags: [location, supportsStreaming ? 'streaming' : 'batch'],
			supportedLanguages: ['en', 'zh'],
			pricing: {
				ratePerHourUsd,
				unitLabel: ratePerHourUsd === 0 ? 'Local (Free)' : `$${ratePerHourUsd.toFixed(2)} / hr`,
				billingModel: ratePerHourUsd === 0 ? 'local_free' : 'per_hour',
				notes: 'ref rate',
			},
			integration: {
				vendorId,
				vendorName,
				family: vendorName,
				protocol: supportsStreaming ? 'WS' : 'REST',
				authMethod: location === 'local' ? 'None' : 'Token',
				configGroup: location === 'local' ? 'localWhisper' : 'azureMai',
				endpointSummary: 'https://endpoint',
			},
		})

		const pAzure = mkProvider('azure-mai-2.5', 'microsoft', 'Microsoft Azure', 'cloud', 0.36, true)
		const pStream = mkProvider(
			'azure-mai-2-stream',
			'microsoft',
			'Microsoft Azure',
			'cloud',
			1.0,
			false,
			true,
		)
		const pGemini = mkProvider('gemini-2.5-flash', 'google', 'Google DeepMind', 'cloud', 0.12, true)
		const pWhisper = mkProvider('local-whisper-http', 'local', 'Open Source', 'local', 0, true)

		const r1 = runSummaryFixture('r1', 0.04, 30)
		const r2 = runSummaryFixture('r2', 0.08, 20)
		const r3 = runSummaryFixture('r3', 0.12, 18)
		r3.run.providerId = 'gemini-2.5-flash'
		const r4 = runSummaryFixture('r4', 0.09, 1.0)
		r4.run.providerId = 'azure-mai-2-stream'
		if (r4.overall) r4.overall.ttftP50Ms = 190

		const entries = buildModelCatalogEntries([pAzure, pStream, pGemini, pWhisper], [r1, r2, r3, r4])
		expect(entries.length).toBe(4)
		expect(entries[0]?.bestNormMerPct).toBe(4)
		expect(entries[0]?.avgNormMerPct).toBe(6)
		expect(entries[0]?.medianRtfx).toBe(25)
		expect(entries[1]?.bestTtftP50Ms).toBe(190)
		expect(entries[3]?.runCount).toBe(0)

		const facets = buildVendorFacets(entries)
		expect(facets[0]?.vendorId).toBe('microsoft')
		expect(facets[0]?.count).toBe(2)
		expect(facets[0]?.readyCount).toBe(1)

		const stats = computeModelCatalogStats(entries)
		expect(stats.totalModels).toBe(4)
		expect(stats.vendorCount).toBe(3)
		expect(stats.readyCount).toBe(3)
		expect(stats.setupCount).toBe(1)
		expect(stats.freeCount).toBe(1)
		expect(stats.minCloudRatePerHour).toBe(0.12)
		expect(stats.maxCloudRatePerHour).toBe(1.0)

		const baseFilter = defaultModelCatalogFilter()
		expect(filterAndSortModels(entries, { ...baseFilter, vendorId: 'google' }).length).toBe(1)
		expect(filterAndSortModels(entries, { ...baseFilter, capability: 'batch' }).length).toBe(3)
		expect(filterAndSortModels(entries, { ...baseFilter, capability: 'streaming' }).length).toBe(1)
		expect(filterAndSortModels(entries, { ...baseFilter, capability: 'hotwords' }).length).toBe(2)
		expect(filterAndSortModels(entries, { ...baseFilter, capability: 'local' }).length).toBe(1)
		expect(filterAndSortModels(entries, { ...baseFilter, capability: 'cloud' }).length).toBe(3)
		expect(filterAndSortModels(entries, { ...baseFilter, status: 'ready' }).length).toBe(3)
		expect(filterAndSortModels(entries, { ...baseFilter, status: 'setup' }).length).toBe(1)
		expect(filterAndSortModels(entries, { ...baseFilter, status: 'evaluated' }).length).toBe(3)
		expect(filterAndSortModels(entries, { ...baseFilter, query: 'deepmind' }).length).toBe(1)

		expect(
			filterAndSortModels(entries, { ...baseFilter, sortBy: 'best-mer' })[0]?.provider.providerId,
		).toBe('azure-mai-2.5')
		expect(
			filterAndSortModels(entries, { ...baseFilter, sortBy: 'fastest' })[0]?.provider.providerId,
		).toBe('azure-mai-2.5')
		expect(
			filterAndSortModels(entries, { ...baseFilter, sortBy: 'cheapest' })[0]?.provider.providerId,
		).toBe('local-whisper-http')
		expect(
			filterAndSortModels(entries, { ...baseFilter, sortBy: 'most-runs' })[0]?.provider.providerId,
		).toBe('azure-mai-2.5')

		expect(defaultModeForProvider(pAzure)).toBe('batch')
		expect(defaultModeForProvider(pStream)).toBe('streaming')

		// Excluded runs recalculate averages & suiteBreakdown while keeping allRuns intact
		r2.run.datasetId = 'suite-other'
		if (r2.overall) r2.overall.fmtMer = 0.09
		if (r1.overall) {
			r1.overall.fmtMer = 0.05
			r1.overall.stableLatencyP90Ms = 420
		}
		const r2Failed = runSummaryFixture('r2-failed', 0.5, 1)
		r2Failed.run.status = 'failed'

		const withExcl = buildModelCatalogEntries([pAzure], [r1, r2, r2Failed], [r2.run.runId])
		const azureEntry = withExcl[0]
		expect(azureEntry?.runCount).toBe(3)
		expect(azureEntry?.includedRunCount).toBe(2)
		expect(azureEntry?.excludedRunCount).toBe(1)
		expect(azureEntry?.completedRunCount).toBe(1)
		expect(azureEntry?.avgNormMerPct).toBe(4)
		expect(azureEntry?.avgFmtMerPct).toBe(5)
		expect(azureEntry?.avgStableP90Ms).toBe(420)
		expect(azureEntry?.allRuns.length).toBe(3)
		expect(azureEntry?.suiteBreakdown.length).toBe(1)
		expect(azureEntry?.suiteBreakdown[0]?.suiteId).toBe(r1.run.datasetId)

		const noOverallRun = runSummaryFixture('r-none', 0.05, 10)
		noOverallRun.overall = null
		expect(computeRunQualityScore5(noOverallRun)).toBeNull()
		expect(computeRunQualityScore5(r1)).toBeGreaterThan(4)
	})

	test('model-identity resolves canonical names, vendor inference, and navigation modelId', () => {
		expect(resolveCanonicalModelName('azure-mai-2.5')).toBe('MAI-Transcribe-2.5')
		expect(resolveCanonicalModelName('azure-mai-2')).toBe('MAI-Transcribe-2')
		expect(resolveCanonicalModelName('azure-mai-2-stream')).toBe('MAI-Transcribe-2 Realtime')
		expect(resolveCanonicalModelName('gemini-2.5-flash')).toBe('Gemini 2.5 Flash')
		expect(resolveCanonicalModelName('gemini-3.8-flash')).toBe('Gemini 3.8 Flash')
		expect(resolveCanonicalModelName('local-whisper-http')).toBe('Whisper Large v3 Turbo')
		expect(resolveCanonicalModelName('qwen3-asr')).toBe('Qwen3-ASR 1.7B')
		expect(resolveCanonicalModelName('mock')).toBe('Speedo Mock ASR')
		expect(resolveCanonicalModelName('unknown-x')).toBe('unknown-x')

		const customProvider: ProviderDescriptor = {
			providerId: 'azure-mai-2.5',
			adapterKind: 'azure-mai-fast',
			displayName: 'MAI-Transcribe-2.5',
			modelName: 'mai-transcribe-2.5',
			modelVersion: '2.5',
			location: 'cloud',
			description: 'MAI',
			configured: true,
			statusNote: 'Ready',
			supportedLanguages: ['en'],
			tags: [],
			capabilities: {
				supportsBatch: true,
				supportsStreaming: false,
				supportsContextualBiasing: false,
				supportsPartials: false,
				supportsWordTimestamps: false,
				outputsFormattedText: true,
			},
			pricing: {
				ratePerHourUsd: 0.36,
				unitLabel: '$0.36 / hr',
				billingModel: 'per_hour',
				notes: '',
			},
			integration: {
				vendorId: 'microsoft',
				vendorName: 'Microsoft Azure',
				family: 'MAI-Transcribe',
				protocol: 'REST',
				authMethod: 'Entra',
				configGroup: 'azureMai',
				endpointSummary: 'https://x',
			},
		}
		expect(resolveCanonicalModelName('azure-mai-2.5', customProvider)).toBe('MAI-Transcribe-2.5')
		expect(resolveModelIdentity('azure-mai-2.5', [customProvider]).vendorId).toBe('microsoft')

		expect(inferVendorFromProviderId('azure-mai-2').vendorId).toBe('microsoft')
		expect(inferVendorFromProviderId('gemini-2.5-flash').vendorId).toBe('google')
		expect(inferVendorFromProviderId('local-whisper-http')).toEqual({
			vendorId: 'openai',
			vendorName: 'OpenAI',
			family: 'Whisper (MLX)',
			location: 'local',
		})
		expect(inferVendorFromProviderId('local-custom').vendorId).toBe('local')
		expect(inferVendorFromProviderId('openai-gpt-4o').vendorId).toBe('openai')
		expect(inferVendorFromProviderId('deepgram-nova-2').vendorId).toBe('deepgram')
		expect(inferVendorFromProviderId('assemblyai-universal').vendorId).toBe('assemblyai')
		expect(inferVendorFromProviderId('elevenlabs-scribe').vendorId).toBe('elevenlabs')
		expect(inferVendorFromProviderId('qwen-audio').vendorId).toBe('qwen')
		expect(inferVendorFromProviderId('qwen3-asr')).toEqual({
			vendorId: 'qwen',
			vendorName: 'Qwen',
			family: 'Qwen3-ASR (MLX)',
			location: 'local',
		})
		expect(inferVendorFromProviderId('mock').vendorId).toBe('speedo')
		expect(inferVendorFromProviderId('acme-asr-v1').vendorId).toBe('custom')

		const fallbackIdentity = resolveModelIdentity('deepgram-nova-2', [])
		expect(fallbackIdentity.vendorId).toBe('deepgram')
		expect(fallbackIdentity.canonicalName).toBe('deepgram-nova-2')

		expect(parseNavigationLocation('/models/azure-mai-2.5')).toEqual({
			view: 'models',
			modelId: 'azure-mai-2.5',
		})
		expect(serializeNavigationUrl({ view: 'models', modelId: 'azure-mai-2.5' })).toBe(
			'/models/azure-mai-2.5',
		)
	})

	test('model-scorecard computes 8-dim weights, streaming latency, unexpected behaviors, and radar comparison', () => {
		const weightTotal = ASR_SCORE_DIMENSIONS.reduce((sum, d) => sum + d.weight, 0)
		expect(Number(weightTotal.toFixed(2))).toBe(1)

		const emptyCard = computeModelScorecard([])
		expect(emptyCard.overallScore5).toBeNull()
		expect(emptyCard.dimensions.length).toBe(8)
		expect(emptyCard.unexpectedBehaviors.length).toBe(5)
		expect(buildScorecardRadarData(emptyCard)).toEqual([])

		const batchRun = runSummaryFixture('r_batch', 0.04, 25)
		const batchCard = computeRunScorecard(batchRun)
		expect(batchCard.overallScore5).toBe(4.8)
		expect(batchCard.totalAffectedPct).toBe(0)
		expect(batchCard.evaluatedRunCount).toBe(1)

		const streamRun = runSummaryFixture('r_stream', 0.1, 1.0, 0.05)
		streamRun.run.mode = 'streaming'
		if (streamRun.overall) {
			streamRun.overall.failureRate = 0.02
			streamRun.overall.emptyRate = 0.01
			streamRun.overall.loopingRate = 0.01
			streamRun.overall.prematureCutoffRate = 0.04
			streamRun.overall.tail3ExactMatchRate = null
			streamRun.overall.ttftP50Ms = 380
			streamRun.overall.stableLatencyP90Ms = 650
		}
		const streamCard = computeRunScorecard(streamRun)
		expect(streamCard.overallScore5).toBeLessThan(4.5)
		expect(streamCard.totalAffectedPct).toBe(13)
		const speedDim = streamCard.dimensions.find((d) => d.id === 'speed')
		expect(speedDim?.rawLabel).toContain('TTFT 380ms')
		expect(speedDim?.rawLabel).toContain('P90 650ms')

		const aggCard = computeModelScorecard([batchRun, streamRun])
		expect(aggCard.evaluatedRunCount).toBe(2)
		expect(aggCard.overallScore5).toBeGreaterThan(3)

		const noMetricsRun = runSummaryFixture('r_nom', 0.05, 0)
		if (noMetricsRun.overall) {
			noMetricsRun.overall.normMer = null
			noMetricsRun.overall.fmtMer = null
			noMetricsRun.overall.delRate = null
			noMetricsRun.overall.prematureCutoffRate = null
			noMetricsRun.overall.tail3ExactMatchRate = null
			noMetricsRun.overall.entityFnr = null
			noMetricsRun.overall.rtfxThroughput = null
		}
		const partialCard = computeRunScorecard(noMetricsRun)
		expect(partialCard.dimensions.find((d) => d.id === 'accuracy')?.score5).toBeNull()
		expect(partialCard.dimensions.find((d) => d.id === 'speed')?.score5).toBeNull()

		const radar = buildScorecardRadarData(batchCard, streamCard)
		expect(radar.length).toBe(8)
		expect(radar[0]?.compare).toBeDefined()
	})

	test('format-metrics formats ratios, NE percentages, and latencies consistently', () => {
		expect(formatRatePct(0.04126)).toBe('4.13%')
		expect(formatRatePct(0, 1)).toBe('0.0%')
		expect(formatRatePct(null)).toBe('—')
		expect(formatRatePct(Number.NaN)).toBe('—')

		expect(formatPctValue(12.345)).toBe('12.3%')
		expect(formatPctValue(5.678, 2)).toBe('5.68%')
		expect(formatPctValue(undefined)).toBe('—')

		expect(formatNormalizedErasurePct(0.2083333)).toBe('20.8%')
		expect(formatNormalizedErasurePct(3.9237288135593222)).toBe('392.4%')
		expect(formatNormalizedErasurePct(0)).toBe('0.0%')
		expect(formatNormalizedErasurePct(null)).toBe('—')

		expect(formatLatencyMs(182.6)).toBe('183ms')
		expect(formatLatencyMs(undefined)).toBe('—')
	})

	test('sidebar-telemetry summarizes setup, ready, recent score spectrum, and live running state', () => {
		const idleLive = initialLiveExecutionState()
		const emptySnap = buildSidebarTelemetrySnapshot(null, idleLive)
		expect(emptySnap.status).toBe('setup')
		expect(emptySnap.statusLabel).toBe('SETUP')
		expect(emptySnap.recentBars).toEqual([])
		expect(emptySnap.bestNormMerPct).toBeNull()
		expect(emptySnap.avgScore5).toBeNull()

		const mkRun = (
			idx: number,
			normMer: number | null,
			status: 'completed' | 'failed' = 'completed',
		) => {
			const base = runSummaryFixture(`run_${idx}`, normMer ?? 0, idx === 0 ? 55 : 25)
			base.run.status = status
			base.run.startedAt = `2026-12-09T${String(idx).padStart(2, '0')}:00:00Z`
			if (normMer === null) {
				base.overall = null
			}
			return base
		}

		// 14 completed runs (only last 12 kept), covering success / warning / danger / neutral bars
		const runs: RunSummaryItem[] = [
			mkRun(1, 0.02),
			mkRun(2, 0.04),
			mkRun(3, 0.08),
			mkRun(4, 0.14),
			mkRun(5, 0.22),
			mkRun(6, 0.03),
			mkRun(7, 0.05),
			mkRun(8, 0.11),
			mkRun(9, 0.18),
			mkRun(10, 0.26),
			mkRun(11, 0.03),
			mkRun(12, 0.09),
			mkRun(13, 0.28),
			mkRun(14, null),
			mkRun(15, 0.01, 'failed'),
		]

		// Push run_13 failures high so overall score5 drops below 3.2 ('danger' bar tone)
		const merOnlyRun = runs[12]
		if (merOnlyRun?.overall) {
			merOnlyRun.overall.failureRate = 0.5
			merOnlyRun.overall.emptyRate = 0.5
			merOnlyRun.overall.fmtMer = 0.45
			merOnlyRun.overall.delRate = 0.3
			merOnlyRun.overall.prematureCutoffRate = 0.5
			merOnlyRun.overall.tail3ExactMatchRate = 0
			merOnlyRun.overall.entityFnr = 0.8
			merOnlyRun.overall.rtfxThroughput = 1
		}

		const overview: OverviewResponse = {
			datasets: [
				{
					datasetId: 'smoke-v1.0',
					name: 'Smoke',
					version: '1.0',
					relativeDir: 'smoke-v1.0',
					manifestSha256: 'abc',
					sampleCount: 16,
					speechSampleCount: 11,
					nonSpeechCount: 5,
					mfaWordAlignedSamples: 3,
					totalDurationMs: 120_000,
					tiers: {},
					slices: {},
					languages: {},
					createdAt: '2026-12-09T00:00:00Z',
				},
			],
			providers: [
				{
					providerId: 'mock',
					adapterKind: 'mock',
					displayName: 'Speedo Mock ASR',
					modelName: 'mock',
					modelVersion: '1',
					location: 'local',
					configured: true,
					statusNote: 'ok',
					description: 'mock',
					pricing: {
						billingModel: 'local_free',
						ratePerHourUsd: 0,
						unitLabel: 'Free',
						notes: 'local',
					},
					integration: {
						vendorId: 'speedo',
						vendorName: 'Speedo',
						family: 'Mock',
						protocol: 'in-process',
						authMethod: 'none',
						endpointSummary: 'in-process',
						configGroup: 'none',
					},
					capabilities: {
						supportsBatch: true,
						supportsStreaming: true,
						supportsPartials: true,
						supportsWordTimestamps: true,
						supportsContextualBiasing: false,
						outputsFormattedText: true,
					},
					supportedLanguages: ['en'],
					tags: ['mock'],
				},
			],
			runs,
			groups: [],
			aiEvaluations: [],
			playgroundSessions: [],
			normalizerVersion: 'norm-ts-v1.0.0',
			activeRun: null,
			excludedRunIds: [],
		}

		const readySnap = buildSidebarTelemetrySnapshot(overview, idleLive)
		expect(readySnap.status).toBe('ready')
		expect(readySnap.statusLabel).toBe('READY')
		expect(readySnap.totalSuites).toBe(1)
		expect(readySnap.evaluatedSuites).toBe(1)
		expect(readySnap.totalCases).toBe(16)
		expect(readySnap.totalAudioMs).toBe(120_000)
		expect(readySnap.readyModels).toBe(1)
		expect(readySnap.totalModels).toBe(1)
		expect(readySnap.totalRuns).toBe(15)
		expect(readySnap.completedRuns).toBe(14)
		expect(readySnap.bestNormMerPct).toBe(2)
		expect(readySnap.avgScore5).not.toBeNull()
		expect(readySnap.recentBars.length).toBe(12)
		expect(readySnap.recentBars[0]?.runId).toBe('run_3')
		expect(readySnap.recentBars.at(-1)?.tone).toBe('neutral')
		expect(readySnap.recentBars.at(-1)?.heightPct).toBe(30)
		expect(readySnap.recentBars.at(-2)?.tone).toBe('danger')

		const runningLive: LiveExecutionState = {
			...idleLive,
			phase: 'running',
			activeRunId: 'run_live',
			providerId: 'azure-mai-2.5',
			completed: 4,
			total: 16,
			loopLagP99Ms: 1.8,
		}
		const runningSnap = buildSidebarTelemetrySnapshot(overview, runningLive)
		expect(runningSnap.status).toBe('running')
		expect(runningSnap.statusLabel).toBe('RUNNING')
		expect(runningSnap.activeProgressPct).toBe(25)
		expect(runningSnap.lagHealth).toBe('healthy')
	})

	test('badge-format standardizes status, mode, location, language, verdict, and tag labels', () => {
		expect(formatRunStatusLabel('completed')).toBe('Completed')
		expect(formatRunStatusLabel('running')).toBe('Running')
		expect(formatRunStatusLabel('pending')).toBe('Pending')
		expect(formatRunStatusLabel('starting')).toBe('Starting')
		expect(formatRunStatusLabel('failed')).toBe('Failed')
		expect(formatRunStatusLabel('harness_saturated')).toBe('Harness Saturated')
		expect(formatRunStatusLabel('idle')).toBe('Idle')
		expect(formatRunStatusLabel('custom_stage')).toBe('Custom Stage')
		expect(formatRunStatusLabel('   ')).toBe('')

		expect(getRunStatusTone('completed')).toBe('success')
		expect(getRunStatusTone('running')).toBe('info')
		expect(getRunStatusTone('starting')).toBe('info')
		expect(getRunStatusTone('harness_saturated')).toBe('warning')
		expect(getRunStatusTone('failed')).toBe('danger')
		expect(getRunStatusTone('idle')).toBe('neutral')

		expect(formatCallStatusLabel('ok')).toBe('OK')
		expect(formatCallStatusLabel('empty')).toBe('Empty')
		expect(formatCallStatusLabel('timeout')).toBe('Timeout')
		expect(formatCallStatusLabel('error')).toBe('Error')
		expect(formatCallStatusLabel('aborted_http')).toBe('Aborted HTTP')

		expect(getCallStatusTone('ok')).toBe('success')
		expect(getCallStatusTone('empty')).toBe('warning')
		expect(getCallStatusTone('timeout')).toBe('danger')
		expect(getCallStatusTone('error')).toBe('danger')
		expect(getCallStatusTone('unknown')).toBe('neutral')

		expect(formatEvalModeLabel('streaming')).toBe('Streaming')
		expect(formatEvalModeLabel('stream')).toBe('Streaming')
		expect(formatEvalModeLabel('batch')).toBe('Batch')
		expect(formatEvalModeLabel('realtime_ws')).toBe('Realtime WS')

		expect(formatLocationLabel('local')).toBe('Local')
		expect(formatLocationLabel('cloud')).toBe('Cloud')
		expect(formatLocationLabel('edge')).toBe('Edge')

		expect(formatLanguageBadgeLabel('en')).toBe('EN')
		expect(formatLanguageBadgeLabel('zh-en')).toBe('ZH-EN')
		expect(formatLanguageBadgeLabel('none')).toBe('Non-Speech')
		expect(formatLanguageBadgeLabel('en', true)).toBe('Non-Speech')

		expect(formatSourceKindLabel('dataset_sample')).toBe('Suite Case')
		expect(formatSourceKindLabel('upload_wav')).toBe('WAV Upload')
		expect(formatSourceKindLabel('mic_recording')).toBe('Mic Recording')
		expect(formatSourceKindLabel('live_pcm')).toBe('Live Pcm')

		expect(formatVerdictLabel('pass')).toBe('Pass')
		expect(formatVerdictLabel('conditional')).toBe('Conditional')
		expect(formatVerdictLabel('fail')).toBe('Fail')
		expect(formatVerdictLabel('comparative')).toBe('Comparative')
		expect(formatVerdictLabel('statistically_better')).toBe('Statistically Better')
		expect(formatVerdictLabel('statistically_worse')).toBe('Statistically Worse')
		expect(formatVerdictLabel('not_significant')).toBe('Not Significant')
		expect(formatVerdictLabel('win')).toBe('Win')
		expect(formatVerdictLabel('tie')).toBe('Tie')
		expect(formatVerdictLabel('loss')).toBe('Loss')
		expect(formatVerdictLabel('completed')).toBe('Completed')

		expect(formatSeverityLabel('high')).toBe('High')
		expect(formatSeverityLabel('medium')).toBe('Medium')
		expect(formatSeverityLabel('low')).toBe('Low')
		expect(formatSeverityLabel('critical')).toBe('Critical')

		expect(formatEvalScopeLabel('run')).toBe('Run')
		expect(formatEvalScopeLabel('group')).toBe('Group')
		expect(formatEvalScopeLabel('suite')).toBe('Suite')

		expect(formatStreamEventLabel('partial')).toBe('Partial')
		expect(formatStreamEventLabel('final')).toBe('Final')
		expect(formatStreamEventLabel('endpoint')).toBe('Endpoint')
		expect(formatStreamEventLabel('error')).toBe('Error')
		expect(formatStreamEventLabel('heartbeat')).toBe('Heartbeat')

		expect(formatKeySourceLabel(undefined)).toBe('Not Set')
		expect(formatKeySourceLabel('none')).toBe('Not Set')
		expect(formatKeySourceLabel('magpie')).toBe('Magpie')
		expect(formatKeySourceLabel('env')).toBe('Env')
		expect(formatKeySourceLabel('settings')).toBe('Settings')
		expect(formatKeySourceLabel('vault_token')).toBe('Vault Token')

		expect(formatRootCauseCategoryLabel('acoustic')).toBe('Acoustic')
		expect(formatRootCauseCategoryLabel('codeswitch')).toBe('Code-Switch')
		expect(formatRootCauseCategoryLabel('entity_hotword')).toBe('Entity & Hotword')
		expect(formatRootCauseCategoryLabel('itn_punctuation')).toBe('ITN & Punctuation')
		expect(formatRootCauseCategoryLabel('streaming_endpoint')).toBe('Streaming Endpoint')
		expect(formatRootCauseCategoryLabel('guardrail')).toBe('Guardrail')
		expect(formatRootCauseCategoryLabel('network_jitter')).toBe('Network Jitter')

		expect(formatModelTagLabel('word-timestamps')).toBe('Word Timestamps')
		expect(formatModelTagLabel('mlx')).toBe('MLX')
	})

	test('navigation helpers serialize sub-view tabs/tracks and resolve contextual back navigation', () => {
		const subUrl = serializeNavigationUrl({
			view: 'leaderboard',
			track: 'streaming',
			datasetId: 'smoke-v1.0',
		})
		expect(subUrl).toBe('/leaderboard?datasetId=smoke-v1.0&track=streaming')
		expect(parseNavigationLocation(subUrl)).toEqual({
			view: 'leaderboard',
			datasetId: 'smoke-v1.0',
			track: 'streaming',
		})

		const planUrl = serializeNavigationUrl({ view: 'runs', stage: 'plan' })
		expect(planUrl).toBe('/runs?stage=plan')
		expect(parseNavigationLocation(planUrl)).toEqual({ view: 'runs', stage: 'plan' })

		expect(resolveReplayTab({ view: 'replay', tab: 'detail', runId: 'r1' })).toBe('detail')
		expect(resolveReplayTab({ view: 'replay', tab: 'replay', runId: 'r1' })).toBe('replay')
		expect(resolveReplayTab({ view: 'replay', sampleId: 's1' })).toBe('replay')
		expect(resolveReplayTab({ view: 'replay', runId: 'r1', compareRunId: 'r2' })).toBe('compare')
		expect(resolveReplayTab({ view: 'replay', runId: 'r1' })).toBe('detail')
		expect(resolveReplayTab({ view: 'replay' })).toBe('compare')

		expect(
			buildWorkspaceHeaderTrail({
				nav: { view: 'replay', tab: 'detail', runId: 'r1' },
				runDisplayLabel: 'MAI-Transcribe-2.5 · 12-09 07:12',
			}),
		).toEqual({
			breadcrumbs: [{ label: 'Diagnostics' }, { label: 'Replay & Compare', href: '/replay' }],
			title: 'MAI-Transcribe-2.5 · 12-09 07:12',
		})

		expect(
			buildWorkspaceHeaderTrail({
				nav: { view: 'replay', tab: 'replay', runId: 'r1', sampleId: 'mfa_01' },
			}),
		).toEqual({
			breadcrumbs: [
				{ label: 'Diagnostics' },
				{ label: 'Replay & Compare', href: '/replay' },
				{ label: 'Run Detail', href: '/replay?runId=r1&tab=detail' },
			],
			title: 'mfa_01',
		})

		expect(
			describeReturnTargetLabel(
				{ view: 'models', modelId: 'azure-mai-2.5' },
				{ modelDisplayName: 'MAI-Transcribe-2.5' },
			),
		).toBe('MAI-Transcribe-2.5')
		expect(describeReturnTargetLabel({ view: 'runs', stage: 'plan' })).toBe('Execution Plan')
		expect(describeReturnTargetLabel({ view: 'replay', tab: 'detail', runId: 'r1' })).toBe(
			'Run Detail',
		)
		expect(describeReturnTargetLabel({ view: 'replay', tab: 'replay', runId: 'r1' })).toBe(
			'Case Replay',
		)
		expect(describeReturnTargetLabel({ view: 'leaderboard' })).toBe('Leaderboard')

		expect(parseHistoryState(null)).toBeNull()
		expect(parseHistoryState({ entryId: 'bad', canGoBack: true })).toBeNull()
		const validState = parseHistoryState({
			entryId: 4,
			canGoBack: true,
			returnTo: { url: '/suites?datasetId=smoke-v1.0', label: 'Suites', view: 'suites' },
		})
		expect(validState).toEqual({
			entryId: 4,
			canGoBack: true,
			returnTo: { url: '/suites?datasetId=smoke-v1.0', label: 'Suites', view: 'suites' },
		})

		expect(
			resolveBackNavigation({
				historyState: validState,
				fallback: { label: 'Back to Eval Runs', target: { view: 'runs' } },
			}),
		).toEqual({
			label: 'Back to Suites',
			useBrowserBack: true,
			fallbackTarget: { view: 'suites', datasetId: 'smoke-v1.0' },
		})

		expect(
			resolveBackNavigation({
				historyState: { entryId: 1, canGoBack: false },
				fallback: { label: 'Back to Eval Runs', target: { view: 'runs' } },
			}),
		).toEqual({
			label: 'Back to Eval Runs',
			useBrowserBack: false,
			fallbackTarget: { view: 'runs' },
		})

		expect(
			resolveBackNavigation({
				historyState: { entryId: 1, canGoBack: false },
			}),
		).toBeNull()
	})

	test('resolves Suite visual identities and formats concise suite labels', () => {
		expect(formatShortSuiteName('baseline-100-v1.0', 'Baseline Benchmark Suite (100)')).toBe(
			'Baseline Benchmark',
		)
		expect(formatShortSuiteName('smoke-v1.0', '  ')).toBe('Smoke')
		expect(formatShortSuiteName('acs-teams-meetings-v1.0')).toBe('ACS Teams Meetings')
		expect(formatShortSuiteName('en-realworld-120-v1.0')).toBe('EN Realworld 120')
		expect(formatShortSuiteName('e2e-paged-35')).toBe('E2E Paged 35')
		expect(formatShortSuiteName('')).toBe('')

		const smoke = resolveSuiteIdentity('smoke-v1.0', {
			name: 'Smoke Test',
			languages: { en: 4, zh: 2 },
			nonSpeechCount: 1,
		})
		expect(smoke.glyph).toBe('flame')
		expect(smoke.category).toBe('Smoke')
		expect(smoke.shortName).toBe('Smoke Test')

		expect(resolveSuiteIdentity('baseline-100-v1.0').glyph).toBe('target')
		expect(resolveSuiteIdentity('acoustic-redline-80-v1.0').glyph).toBe('shield')
		expect(resolveSuiteIdentity('global-open-120-v1.0').glyph).toBe('globe')
		expect(resolveSuiteIdentity('acs-teams-meetings-v1.0').glyph).toBe('users')
		expect(resolveSuiteIdentity('golden-meetings-v1.0').glyph).toBe('sparkles')
		expect(resolveSuiteIdentity('enterprise-core-150-v1.0').glyph).toBe('building')
		expect(resolveSuiteIdentity('hallucination-earnings-80-v1.0').glyph).toBe('landmark')
		expect(resolveSuiteIdentity('multilingual-migration-v1.0').glyph).toBe('languages')
		expect(resolveSuiteIdentity('field-keynotes-repro-v1.0').glyph).toBe('mic')
		expect(resolveSuiteIdentity('en-realworld-120-v1.0').glyph).toBe('radio')
		expect(resolveSuiteIdentity('zh-realworld-120-v1.0').accentHex).toBe('#EF4444')

		const customMultiLang = resolveSuiteIdentity('custom-polyglot', {
			name: 'Custom Polyglot',
			languages: { en: 10, zh: 10, es: 10 },
			nonSpeechCount: 0,
		})
		expect(customMultiLang.category).toBe('Custom Suite')
		expect(customMultiLang.glyph).toBe('globe')

		const customRedline = resolveSuiteIdentity('custom-noise', {
			name: 'Custom Noise',
			languages: { en: 10 },
			nonSpeechCount: 3,
		})
		expect(customRedline.glyph).toBe('shield')

		const customPlain = resolveSuiteIdentity('custom-clean')
		expect(customPlain.glyph).toBe('layers')
		expect(customPlain.tintBg).toContain('color-mix')
		expect(customPlain.borderColor).toContain('color-mix')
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

	test('computes pagination bounds, ranges, page lookups, and keyboard case navigation', () => {
		expect(LIST_PAGE_SIZE_OPTIONS).toEqual([30, 50, 100])

		const empty = computePageBounds(3, 0, 30)
		expect(empty).toEqual({
			safePage: 1,
			totalPages: 1,
			startIndex: 0,
			endIndex: 0,
			startItem: 0,
			endItem: 0,
			totalItems: 0,
			pageSize: 30,
		})
		expect(formatPageRangeLabel(empty)).toBe('0 of 0')

		const p1 = computePageBounds(1, 35, 30)
		expect(p1).toEqual({
			safePage: 1,
			totalPages: 2,
			startIndex: 0,
			endIndex: 30,
			startItem: 1,
			endItem: 30,
			totalItems: 35,
			pageSize: 30,
		})
		expect(formatPageRangeLabel(p1)).toBe('1–30 of 35')

		const clamped = computePageBounds(99, 35, 30)
		expect(clamped.safePage).toBe(2)
		expect(formatPageRangeLabel(clamped)).toBe('31–35 of 35')

		expect(computePageBounds(Number.NaN, -5, Number.NaN)).toEqual({
			safePage: 1,
			totalPages: 1,
			startIndex: 0,
			endIndex: 0,
			startItem: 0,
			endItem: 0,
			totalItems: 0,
			pageSize: 1,
		})
		expect(computePageBounds(1, Number.POSITIVE_INFINITY, 10).totalItems).toBe(0)

		expect(pageForItemIndex(0, 30)).toBe(1)
		expect(pageForItemIndex(29, 30)).toBe(1)
		expect(pageForItemIndex(30, 30)).toBe(2)
		expect(pageForItemIndex(-3, Number.NaN)).toBe(1)
		expect(pageForItemIndex(Number.NaN, 30)).toBe(1)

		expect(resolveNextKeyboardIndex(0, 0, 'ArrowDown')).toBeNull()
		expect(resolveNextKeyboardIndex(-1, 5, 'ArrowDown')).toBe(0)
		expect(resolveNextKeyboardIndex(-1, 5, 'ArrowUp')).toBe(0)
		expect(resolveNextKeyboardIndex(1, 5, 'ArrowDown')).toBe(2)
		expect(resolveNextKeyboardIndex(1, 5, 'j')).toBe(2)
		expect(resolveNextKeyboardIndex(4, 5, 'ArrowDown')).toBe(4)
		expect(resolveNextKeyboardIndex(2, 5, 'ArrowUp')).toBe(1)
		expect(resolveNextKeyboardIndex(2, 5, 'k')).toBe(1)
		expect(resolveNextKeyboardIndex(0, 5, 'ArrowUp')).toBe(0)
		expect(resolveNextKeyboardIndex(1, 5, 'Enter')).toBeNull()
	})
})
