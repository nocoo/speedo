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
	classifySampleAlignment,
	defaultCasesFilter,
	filterDatasetCases,
	formatDurationCompact,
	isLowAlignmentHealth,
	summarizeCasesAlignment,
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

import { sampleFixture } from './_fixtures.ts'

describe('Navigation & Cases ViewModels', () => {
	test('round-trips deep link path state and builds hierarchical workspace breadcrumbs', () => {
		const encoded = serializeNavigationUrl({
			view: 'replay',
			runId: 'r1',
			sampleId: 's1',
		})
		expect(encoded).toBe('/stt/replay?runId=r1&sampleId=s1')
		const parsed = parseNavigationLocation(encoded)
		expect(parsed).toEqual({ view: 'replay', runId: 'r1', sampleId: 's1' })
		expect(parseNavigationLocation('/').view).toBe('leaderboard')
		expect(parseNavigationLocation('/invalid').view).toBe('leaderboard')
		expect(parseNavigationLocation('/stt/invalid').view).toBe('leaderboard')
		expect(parseNavigationLocation('/stt/settings').view).toBe('leaderboard')
		expect(parseNavigationLocation('/settings').view).toBe('settings')
		expect(serializeNavigationUrl({ view: 'settings' })).toBe('/settings')
		expect(parseNavigationLocation('/stt/leaderboard').view).toBe('leaderboard')
		expect(parseNavigationLocation('/stt/cases/smoke-v1.0', '?sampleId=s1')).toEqual({
			view: 'cases',
			datasetId: 'smoke-v1.0',
			sampleId: 's1',
		})
		expect(parseNavigationLocation('/stt/models/qwen3%20asr')).toEqual({
			view: 'models',
			modelId: 'qwen3 asr',
		})
		expect(parseNavigationLocation('/stt/models/%E0%A4%A')).toEqual({
			view: 'models',
			modelId: '%E0%A4%A',
		})
		expect(
			serializeNavigationUrl({
				view: 'cases',
				datasetId: 'smoke-v1.0',
				sampleId: 's1',
			}),
		).toBe('/stt/cases/smoke-v1.0?sampleId=s1')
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
			'/stt/replay?modelId=qwen3-asr&datasetId=smoke-v1.0&groupId=g1&runId=r1&compareRunId=r2&sampleId=s1&evalId=e1',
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
			'tts-suites': 'Workbench',
			'tts-models': 'Workbench',
			'tts-playground': 'Workbench',
			'tts-runs': 'Workbench',
			'tts-leaderboard': 'Diagnostics',
			'tts-replay': 'Diagnostics',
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
			breadcrumbs: [{ label: 'Workbench' }, { label: 'Models', href: '/stt/models' }],
			title: 'MAI-Transcribe-2.5',
		})
		expect(
			buildWorkspaceHeaderTrail({
				nav: { view: 'models', modelId: 'local-whisper-http' },
				modelDisplayName: '   ',
			}),
		).toEqual({
			breadcrumbs: [{ label: 'Workbench' }, { label: 'Models', href: '/stt/models' }],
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
			breadcrumbs: [{ label: 'Workbench' }, { label: 'Eval Runs', href: '/stt/runs' }],
			title: 'Execution Plan',
		})
		expect(
			buildWorkspaceHeaderTrail({
				nav: { view: 'run-progress', runId: 'run_1' },
			}),
		).toEqual({
			breadcrumbs: [{ label: 'Workbench' }, { label: 'Eval Runs', href: '/stt/runs' }],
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

		const f = {
			...defaultCasesFilter('smoke-v1.0'),
			alignment: 'aligned' as const,
			search: 'speedo',
		}
		expect(CASES_DEFAULT_PAGE_SIZE).toBe(30)
		expect(filterDatasetCases([s1, s2], f).map((s) => s.sampleId)).toEqual(['s1'])

		// Alignment provenance & health classification filters
		const sQfa = sampleFixture({
			sampleId: 'qfa_ok',
			tags: { ...s1.tags, hasWordAlignments: true },
			alignmentMeta: {
				source: 'qwen3_fa_80ms',
				model: 'qwen3-forced-aligner-0.6b',
				resolutionMs: 80,
				zeroDurationCount: 0,
				clampedCount: 0,
				monotonicRepaired: false,
				healthScore: 0.96,
				alignedAt: '2026-12-14T00:00:00Z',
			},
		})
		const sLowHealth = sampleFixture({
			sampleId: 'qfa_dirty',
			tags: { ...s1.tags, hasWordAlignments: true },
			alignmentMeta: {
				source: 'qwen3_fa_80ms',
				model: 'qwen3-forced-aligner-0.6b',
				resolutionMs: 80,
				zeroDurationCount: 12,
				clampedCount: 5,
				monotonicRepaired: true,
				healthScore: 0.58,
				alignedAt: '2026-12-14T00:00:00Z',
			},
		})
		const alignPool = [s1, s2, sQfa, sLowHealth]
		expect(classifySampleAlignment(s1)).toBe('mfa_gold')
		expect(classifySampleAlignment(s2)).toBe('unaligned')
		expect(classifySampleAlignment(sQfa)).toBe('qwen3_fa')
		expect(isLowAlignmentHealth(s1)).toBe(false)
		expect(isLowAlignmentHealth(sQfa)).toBe(false)
		expect(isLowAlignmentHealth(sLowHealth)).toBe(true)
		expect(summarizeCasesAlignment(alignPool)).toEqual({
			alignedCount: 3,
			mfaGoldCount: 1,
			qwen3FaCount: 2,
			unalignedCount: 1,
			lowHealthCount: 1,
		})
		expect(
			filterDatasetCases(alignPool, {
				...defaultCasesFilter('smoke-v1.0'),
				alignment: 'mfa_gold',
			}).map((s) => s.sampleId),
		).toEqual(['s1'])
		expect(
			filterDatasetCases(alignPool, {
				...defaultCasesFilter('smoke-v1.0'),
				alignment: 'qwen3_fa',
			}).map((s) => s.sampleId),
		).toEqual(['qfa_ok', 'qfa_dirty'])
		expect(
			filterDatasetCases(alignPool, {
				...defaultCasesFilter('smoke-v1.0'),
				alignment: 'low_health',
			}).map((s) => s.sampleId),
		).toEqual(['qfa_dirty'])
		expect(
			filterDatasetCases(alignPool, {
				...defaultCasesFilter('smoke-v1.0'),
				alignment: 'unaligned',
			}).map((s) => s.sampleId),
		).toEqual(['sil_1'])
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

describe('Navigation Extended & Pagination ViewModels', () => {
	test('navigation helpers serialize sub-view tabs/tracks and resolve contextual back navigation', () => {
		const subUrl = serializeNavigationUrl({
			view: 'leaderboard',
			track: 'streaming',
			datasetId: 'smoke-v1.0',
		})
		expect(subUrl).toBe('/stt/leaderboard?datasetId=smoke-v1.0&track=streaming')
		expect(parseNavigationLocation(subUrl)).toEqual({
			view: 'leaderboard',
			datasetId: 'smoke-v1.0',
			track: 'streaming',
		})

		const planUrl = serializeNavigationUrl({ view: 'runs', stage: 'plan' })
		expect(planUrl).toBe('/stt/runs?stage=plan')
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
			breadcrumbs: [{ label: 'Diagnostics' }, { label: 'Replay & Compare', href: '/stt/replay' }],
			title: 'MAI-Transcribe-2.5 · 12-09 07:12',
		})

		expect(
			buildWorkspaceHeaderTrail({
				nav: { view: 'replay', tab: 'replay', runId: 'r1', sampleId: 'mfa_01' },
			}),
		).toEqual({
			breadcrumbs: [
				{ label: 'Diagnostics' },
				{ label: 'Replay & Compare', href: '/stt/replay' },
				{ label: 'Run Detail', href: '/stt/replay?runId=r1&tab=detail' },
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
			returnTo: { url: '/stt/suites?datasetId=smoke-v1.0', label: 'Suites', view: 'suites' },
		})
		expect(validState).toEqual({
			entryId: 4,
			canGoBack: true,
			returnTo: { url: '/stt/suites?datasetId=smoke-v1.0', label: 'Suites', view: 'suites' },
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
