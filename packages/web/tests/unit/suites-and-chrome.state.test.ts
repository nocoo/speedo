import { describe, expect, test } from 'bun:test'

import type {
	DatasetCatalogEntry,
	OverviewResponse,
	RunSummaryItem,
	SliceAggregateRecord,
} from '@speedo/shared'

import {
	formatCallStatusLabel,
	formatEvalModeLabel,
	formatEvalScopeLabel,
	formatHotwordCapacityFull,
	formatHotwordCapacityShort,
	formatHotwordMechanismLabel,
	formatKeySourceLabel,
	formatLanguageBadgeLabel,
	formatLocationLabel,
	formatModelTagLabel,
	formatRootCauseCategoryLabel,
	formatRunStatusLabel,
	formatSeverityLabel,
	formatSourceKindLabel,
	formatStreamEventLabel,
	formatTtsDefectLabel,
	formatTtsSliceLabel,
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
	describeLarkyKeySourceTooltip,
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
	formatLatencyMs,
	formatNormalizedErasurePct,
	formatPctValue,
	formatRatePct,
} from '../../src/viewmodels/format-metrics.state.ts'
import {
	initialLiveExecutionState,
	type LiveExecutionState,
} from '../../src/viewmodels/live-runs.state.ts'
import {
	buildWorkspaceHeaderTrail,
	describeReturnTargetLabel,
	getWorkspaceGroupLabel,
	getWorkspaceLabel,
	parseNavigationLocation,
	resolveBackNavigation,
	WORKSPACE_LABELS,
} from '../../src/viewmodels/navigation.state.ts'
import { buildRunSliceBreakdown } from '../../src/viewmodels/run-detail.state.ts'
import {
	formatRunTimestamp,
	formatShortRunId,
	getRunSwatch,
} from '../../src/viewmodels/run-identity.state.ts'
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
	classifySuiteCategory,
	collectSuiteLanguages,
	computeSuiteCategoryCounts,
	defaultSuiteDirectoryFilter,
	filterSuiteRows,
	formatHoursCompact,
	hasActiveSuiteDirectoryFilter,
} from '../../src/viewmodels/suites.state.ts'
import { runSummaryFixture } from './_fixtures.ts'

describe('Suites, Badges, Formatters & Sidebar Telemetry ViewModels', () => {
	test('explains all badge glossary tooltips cleanly in both en and zh', () => {
		expect(describeMerTooltip('Norm', 3.2)).toContain('Rule MER')
		expect(describeMerTooltip('Norm', 3.2, 'zh')).toContain('归一化')
		expect(describeMerTooltip('Fmt', 12)).toContain('Formatted MER')
		expect(describeMerTooltip('Fmt', 12, 'zh')).toContain('书面格式')
		expect(describeMerTooltip('Uni', 20)).toContain('high >15%')
		expect(describeMerTooltip(undefined, 20, 'zh')).toContain('偏高')
		expect(describeMerTooltip('Norm', null)).toContain('N/A')
		expect(describeMerTooltip('Norm', null, 'zh')).toContain('N/A')
		expect(describeMetricLabelTooltip('TTFT')).toContain('Time To First Token')
		expect(describeMetricLabelTooltip('TTFT', 'zh')).toContain('首字延迟')
		expect(describeMetricLabelTooltip('Unknown')).toBeUndefined()
		expect(describeNormalizerTooltip('norm-ts-v1.0.0')).toContain('norm-ts-v1.0.0')
		expect(describeNormalizerTooltip('norm-ts-v1.0.0', 'zh')).toContain('归一化引擎版本')
		expect(describeLoopLagTooltip('idle', null)).toContain('No background')
		expect(describeLoopLagTooltip('idle', null, 'zh')).toContain('未运行')
		expect(describeLoopLagTooltip('healthy', 1.2)).toContain('healthy')
		expect(describeLoopLagTooltip('healthy', 1.2, 'zh')).toContain('健康')
		expect(describeLoopLagTooltip('elevated', 12)).toContain('mildly busy')
		expect(describeLoopLagTooltip('elevated', 12, 'zh')).toContain('拥挤')
		expect(describeLoopLagTooltip('saturated', 55)).toContain('overloaded')
		expect(describeLoopLagTooltip('saturated', 55, 'zh')).toContain('过载')
		expect(describeMfaTooltip(8)).toContain('8 aligned units')
		expect(describeMfaTooltip(8, 'zh')).toContain('8 个单元')
		expect(describeMfaTooltip()).toContain('Forced Aligner')
		expect(describeParetoTooltip()).toContain('Pareto Frontier')
		expect(describeParetoTooltip('zh')).toContain('Pareto 最优前沿')
		expect(describeScore5Tooltip(4.6)).toContain('4.60')
		expect(describeScore5Tooltip(4.6, 'zh')).toContain('8 维加权综合分')
		expect(describeRtfxTooltip(30)).toContain('30.00x')
		expect(describeRtfxTooltip(30, 'zh')).toContain('实时倍速比')
		expect(describeModeTooltip('streaming')).toContain('Streaming')
		expect(describeModeTooltip('streaming', 'zh')).toContain('流式轨道')
		expect(describeModeTooltip('batch')).toContain('Batch')
		expect(describeModeTooltip('batch', 'zh')).toContain('批处理轨道')
		expect(describeHotwordsTooltip()).toContain('No Vocab')
		expect(describeHotwordsTooltip(null, 'zh')).toContain('无词表基线')
		expect(
			describeHotwordsTooltip({
				hasVocab: true,
				count: 8,
				source: 'suite_glossary',
				label: 'Suite Glossary (8 terms)',
				shortLabel: 'Glossary · 8',
				previewTerms: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
			}),
		).toContain('Suite Glossary')
		expect(
			describeHotwordsTooltip(
				{
					hasVocab: true,
					count: 8,
					source: 'suite_glossary',
					label: 'Suite Glossary (8 terms)',
					shortLabel: 'Glossary · 8',
					previewTerms: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
				},
				'zh',
			),
		).toContain('Suite 固定词表')
		expect(
			describeHotwordsTooltip(
				{
					hasVocab: true,
					count: 2,
					source: 'suite_glossary+custom',
					label: 'Suite Glossary + Custom (2 terms)',
					shortLabel: 'Glossary+ · 2',
					previewTerms: ['OneDrive', 'MSAI'],
				},
				'zh',
			),
		).toContain('自定义补充')
		expect(
			describeHotwordsTooltip(
				{
					hasVocab: true,
					count: 1,
					source: 'custom',
					label: 'Custom Vocab (1 terms)',
					shortLabel: 'Vocab · 1',
					previewTerms: ['Speedo'],
				},
				'zh',
			),
		).toContain('自定义词表')
		expect(
			describeHotwordsTooltip({
				hasVocab: true,
				count: 1,
				source: 'custom',
				label: 'Custom Vocab (1 terms)',
				shortLabel: 'Vocab · 1',
				previewTerms: [],
			}),
		).toContain('Custom Vocab')
		expect(describeLocationTooltip('local')).toContain('Local')
		expect(describeLocationTooltip('local', 'zh')).toContain('本地推理引擎')
		expect(describeLocationTooltip('cloud')).toContain('Cloud')
		expect(describeLocationTooltip('cloud', 'zh')).toContain('云端 API')
		expect(describeProviderCapabilityTooltip('batch', true)).toContain('Supports')
		expect(describeProviderCapabilityTooltip('batch', true, undefined, 'zh')).toContain('支持')
		expect(describeProviderCapabilityTooltip('streaming', false, undefined, 'zh')).toContain(
			'不支持',
		)
		expect(describeProviderCapabilityTooltip('partials', true, undefined, 'zh')).toContain('中间')
		expect(describeProviderCapabilityTooltip('hotwords', false, undefined, 'zh')).toContain('词表')
		expect(
			describeProviderCapabilityTooltip('hotwords', true, {
				supportsBatch: true,
				supportsStreaming: false,
				supportsPartials: false,
				supportsWordTimestamps: true,
				supportsContextualBiasing: true,
				outputsFormattedText: true,
				hotwordMaxTerms: 10_000,
				hotwordLimitLabel: 'Up to 10,000 phrases',
				hotwordMechanism: 'phrase_list',
			}),
		).toContain('10,000')
		for (const mech of ['custom_vocabulary', 'initial_prompt', 'prompt'] as const) {
			expect(
				describeProviderCapabilityTooltip('hotwords', true, {
					supportsBatch: true,
					supportsStreaming: false,
					supportsPartials: false,
					supportsWordTimestamps: false,
					supportsContextualBiasing: true,
					outputsFormattedText: true,
					hotwordMechanism: mech,
				}).length,
			).toBeGreaterThan(10)
		}
		expect(
			describeProviderCapabilityTooltip('hotwords', false, {
				supportsBatch: true,
				supportsStreaming: false,
				supportsPartials: false,
				supportsWordTimestamps: false,
				supportsContextualBiasing: false,
				outputsFormattedText: true,
			}),
		).toContain('does not support')
		expect(describeLarkyKeySourceTooltip('none', false)).toContain('LARKY_API_KEY')
		expect(describeLarkyKeySourceTooltip('settings', true, 'lky_test****')).toContain(
			'lky_test****',
		)
		expect(describeLarkyKeySourceTooltip('env', true)).toContain('LARKY_API_KEY')
		expect(describeLarkyKeySourceTooltip('file', true, 'lky_file****', 'zh')).toContain(
			'~/.config/larky/keys/speedo.env',
		)
		expect(describeKeySourceTooltip('none', false)).toContain('No Gemini API Key')
		expect(describeKeySourceTooltip('none', false, 'zh')).toContain('未检测')
		expect(describeKeySourceTooltip('settings', true, 'zh')).toContain('本地配置库')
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
			expect(describeCallStatusTooltip(st, 'zh').length).toBeGreaterThan(4)
		}
		expect(describeLanguageTooltip('none', true)).toContain('Non-Speech')
		expect(describeLanguageTooltip('none', true, 'zh')).toContain('非语音')
		expect(describeLanguageTooltip('zh', false, 'zh')).toContain('中文')
		expect(describeLanguageTooltip('en')).toContain('English')
		expect(describeLanguageTooltip('custom')).toContain('custom')
		expect(describeSliceTooltip('en_mfa_latency')).toContain('MFA')
		expect(describeSliceTooltip('custom_slice')).toContain('custom_slice')
		expect(describeSourceKindTooltip('dataset_sample')).toContain('suite case')
		expect(describeSourceKindTooltip('dataset_sample', 'zh')).toContain('Suite 内置标注 Case')
		expect(describeSourceKindTooltip('upload_wav', 'zh')).toContain('上传')
		expect(describeSourceKindTooltip('mic_recording', 'zh')).toContain('麦克风')
		expect(describeSourceKindTooltip('other')).toContain('other')
		expect(describeRedlineGuardTooltip(true)).toContain('PASS')
		expect(describeRedlineGuardTooltip(false, ['Empty Hypothesis'])).toContain('Empty Hypothesis')
		expect(describeRedlineGuardTooltip(false, ['Empty Hypothesis'], 'zh')).toContain('触发项')
		expect(describeRedlineReasonTooltip('Empty Hypothesis')).toContain('Empty Hypothesis')
		expect(describeRedlineReasonTooltip('Empty Hypothesis', 'zh')).toContain('空转写')
		expect(describeRedlineReasonTooltip('Call Failure: 2/16', 'zh')).toContain('接口调用异常')
		expect(describeRedlineReasonTooltip('Other')).toContain('Other')
		expect(describeAuditTagTooltip(null)).toContain('Unaudited')
		expect(describeAuditTagTooltip(null, 'zh')).toContain('尚未')
		expect(describeAuditTagTooltip('dirty_ground_truth')).toContain('Dirty Ground Truth')
		expect(describeAuditTagTooltip('custom_tag')).toContain('custom_tag')
		for (const op of ['sub', 'del', 'ins', 'eq']) {
			expect(describeEditOpTooltip(op).length).toBeGreaterThan(4)
			expect(describeEditOpTooltip(op, 'zh').length).toBeGreaterThan(4)
		}
		expect(describeCerModeTooltip()).toContain('CER')
		expect(describeCerModeTooltip('zh')).toContain('字符错误率')
		expect(describeUnexpectedBehaviorTooltip('Hallucination')).toContain('False Emission')
		expect(describeUnexpectedBehaviorTooltip('Other')).toContain('Other')
		expect(describeComparabilityTooltip(true)).toContain('PASS')
		expect(describeComparabilityTooltip(false, ['Dataset mismatch'])).toContain('Dataset mismatch')
		expect(describeComparabilityTooltip(false, ['Dataset mismatch'], 'zh')).toContain('阻断原因')
		for (const d of [
			'Cross-track',
			'hotwords differ',
			'ITN differ',
			'Formatted mismatch',
			'Other',
		]) {
			expect(describeDisclosureTooltip(d).length).toBeGreaterThan(4)
			expect(describeDisclosureTooltip(d, 'zh').length).toBeGreaterThan(4)
		}
		expect(describeVerdictTooltip('pass')).toContain('Pass')
		expect(describeVerdictTooltip('unknown_v')).toContain('unknown_v')
		expect(describeWinTieLossTooltip('win', 5)).toContain('5W')
		expect(describeWinTieLossTooltip('tie', 2)).toContain('2T')
		expect(describeWinTieLossTooltip('loss', 1)).toContain('1L')
		expect(describeRootCauseCategoryTooltip('acoustic')).toContain('Acoustic')
		expect(describeRootCauseCategoryTooltip('acoustic', 'zh')).toContain('声学')
		expect(describeRootCauseCategoryTooltip('other')).toContain('other')
		expect(describeSeverityTooltip('high')).toContain('High')
		expect(describeSeverityTooltip('medium', 'zh')).toContain('Medium')
		expect(describeSeverityTooltip('low')).toContain('Low')
		for (const ev of ['partial', 'final', 'endpoint', 'error', 'other']) {
			expect(describeStreamEventTypeTooltip(ev).length).toBeGreaterThan(4)
			expect(describeStreamEventTypeTooltip(ev, 'zh').length).toBeGreaterThan(4)
		}
		expect(describeStreamWordStateTooltip('current', 'hi', 100, 200)).toContain('Currently spoken')
		expect(describeStreamWordStateTooltip('current', 'hi', 100, 200, 'zh')).toContain('正在发声')
		expect(describeStreamWordStateTooltip('spoken', 'hi', 100, 200, 'zh')).toContain('完成发声')
		expect(describeStreamWordStateTooltip('upcoming', 'hi', 100, 200, 'zh')).toContain('尚未发声')
	})

	test('aggregates Case Suites rows, stats, charts, filters, and navigation route', () => {
		expect(parseNavigationLocation('/stt/suites').view).toBe('suites')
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
		expect(overviewStats.glossarySuites).toBe(0)
		expect(buildSuiteOverviewStats([]).avgSampleSec).toBe(0)

		// Verify glossary matching, vocabFilter, and paired vocabLiftPct in suites.state
		const datasetsWithGlossary: DatasetCatalogEntry[] = datasets.map((d) =>
			d.datasetId === 'smoke-v1.0'
				? {
						...d,
						glossary: {
							datasetId: d.datasetId,
							terms: ['OneDrive', 'Han-Yi'],
							source: 'ai',
							summary: 'Meeting terms',
							modelUsed: 'group/workflow',
							updatedAt: '2026-12-11T00:00:00Z',
						},
					}
				: d,
		)
		const runsWithVocab: RunSummaryItem[] = [
			...runs,
			{
				...(runs[0] as RunSummaryItem),
				run: {
					...(runs[0] as RunSummaryItem).run,
					runId: 'run_5_vocab',
					invokeConfig: { hotwords: ['OneDrive', 'Han-Yi'], hotwordSource: 'suite_glossary' },
					startedAt: '2026-12-09T05:00:00Z',
				},
				overall: {
					...(runs[0]?.overall as SliceAggregateRecord),
					runId: 'run_5_vocab',
					normMer: 0.032,
				},
			},
		]
		const rowsWithGloss = buildSuiteRows(datasetsWithGlossary, runsWithVocab)
		expect(buildSuiteOverviewStats(rowsWithGloss).glossarySuites).toBe(1)
		expect(filterSuiteRows(rowsWithGloss, 'han-yi').length).toBe(1)

		const perfAll = buildSuiteModelPerformance('smoke-v1.0', runsWithVocab, 'all')
		const maiPerf = perfAll.find((p) => p.providerId === 'azure-mai-2.5')
		expect(maiPerf?.baselineRunCount).toBe(2)
		expect(maiPerf?.vocabRunCount).toBe(1)
		expect(maiPerf?.vocabLiftPct).toBeCloseTo(-3.6, 2)

		const perfVocabOnly = buildSuiteModelPerformance('smoke-v1.0', runsWithVocab, 'vocab')
		expect(perfVocabOnly).toHaveLength(1)
		expect(perfVocabOnly[0]?.bestRunId).toBe('run_5_vocab')

		const histVocab = buildSuiteRunHistory('smoke-v1.0', runsWithVocab, 'vocab')
		expect(histVocab.map((h) => h.item.run.runId)).toEqual(['run_5_vocab'])
		expect(histVocab[0]?.vocab.shortLabel).toBe('Glossary · 2')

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

		expect(buildSidebarTelemetrySnapshot(null, idleLive, 'zh').statusLabel).toBe('待配置')
		expect(buildSidebarTelemetrySnapshot(overview, idleLive, 'zh').statusLabel).toBe('就绪')
		expect(buildSidebarTelemetrySnapshot(overview, runningLive, 'zh').statusLabel).toBe('运行中')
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
		expect(formatKeySourceLabel('file')).toBe('Larky File')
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

		expect(formatHotwordMechanismLabel('phrase_list')).toBe('Native Phrase List')
		expect(formatHotwordMechanismLabel('custom_vocabulary')).toBe('Custom Vocabulary')
		expect(formatHotwordMechanismLabel('prompt')).toBe('Prompt Conditioning')
		expect(formatHotwordMechanismLabel('initial_prompt')).toBe('Decoder Initial Prompt')
		expect(formatHotwordMechanismLabel('none')).toBe('Not Supported')
		expect(formatHotwordMechanismLabel(undefined)).toBe('Not Supported')

		const baseCaps = {
			supportsBatch: true,
			supportsStreaming: false,
			supportsPartials: false,
			supportsWordTimestamps: true,
			supportsContextualBiasing: true,
			outputsFormattedText: true,
		}
		expect(formatHotwordCapacityShort({ ...baseCaps, supportsContextualBiasing: false })).toBe(
			'No Vocab',
		)
		expect(formatHotwordCapacityShort({ ...baseCaps, hotwordMaxTerms: 10_000 })).toBe('Vocab · 10k')
		expect(formatHotwordCapacityShort({ ...baseCaps, hotwordMaxTerms: 1_500 })).toBe(
			'Vocab · 1,500',
		)
		expect(formatHotwordCapacityShort({ ...baseCaps, hotwordMaxTerms: 200 })).toBe('Vocab · 200')
		expect(formatHotwordCapacityShort({ ...baseCaps, hotwordMechanism: 'initial_prompt' })).toBe(
			'Vocab · 224 tok',
		)
		expect(formatHotwordCapacityShort({ ...baseCaps, hotwordMechanism: 'prompt' })).toBe(
			'Vocab · Prompt',
		)
		expect(formatHotwordCapacityShort(baseCaps)).toBe('Vocab')

		expect(formatHotwordCapacityFull({ ...baseCaps, supportsContextualBiasing: false })).toBe(
			'Not Supported',
		)
		expect(
			formatHotwordCapacityFull({
				...baseCaps,
				hotwordLimitLabel: 'Up to 10,000 phrases',
				hotwordMechanism: 'phrase_list',
			}),
		).toBe('Supported · Up to 10,000 phrases (Native Phrase List)')
		expect(formatHotwordCapacityFull({ ...baseCaps, hotwordMaxTerms: 500 })).toBe(
			'Supported · Up to 500 terms',
		)
		expect(formatHotwordCapacityFull(baseCaps)).toBe('Supported · Context Prompt')

		// Verify zh translations for badge-format & navigation ViewModels
		expect(formatRunStatusLabel('completed', 'zh')).toBe('已完成')
		expect(formatCallStatusLabel('timeout', 'zh')).toBe('超时')
		expect(formatEvalModeLabel('streaming', 'zh')).toBe('Streaming')
		expect(formatLocationLabel('local', 'zh')).toBe('本地')
		expect(formatLanguageBadgeLabel('none', false, 'zh')).toBe('非语音')
		expect(formatSourceKindLabel('dataset_sample', 'zh')).toBe('评测集用例')
		expect(formatVerdictLabel('statistically_better', 'zh')).toBe('统计显著更优')
		expect(formatSeverityLabel('high', 'zh')).toBe('高')
		expect(formatEvalScopeLabel('group', 'zh')).toBe('评测组')
		expect(formatStreamEventLabel('final', 'zh')).toBe('定稿')
		expect(formatKeySourceLabel('env', 'zh')).toBe('环境变量')
		expect(formatRootCauseCategoryLabel('codeswitch', 'zh')).toBe('中英混说')
		expect(formatHotwordMechanismLabel('phrase_list', 'zh')).toBe('原生短语列表')
		expect(
			formatHotwordCapacityShort({ ...baseCaps, supportsContextualBiasing: false }, 'zh'),
		).toBe('无词表')
		expect(formatHotwordCapacityFull({ ...baseCaps, hotwordMaxTerms: 500 }, 'zh')).toBe(
			'支持 · 最多 500 词',
		)
		expect(getWorkspaceLabel('leaderboard', 'zh')).toBe('排行榜')
		expect(getWorkspaceGroupLabel('leaderboard', 'zh')).toBe('诊断分析')
		expect(buildWorkspaceHeaderTrail({ nav: { view: 'runs' }, runsStage: 'plan' }, 'zh')).toEqual({
			breadcrumbs: [{ label: '工作台' }, { label: '评测运行', href: '/stt/runs' }],
			title: '执行计划',
		})
		expect(
			buildWorkspaceHeaderTrail(
				{ nav: { view: 'replay', tab: 'replay', runId: 'r1', sampleId: '__first__' } },
				'zh',
			),
		).toEqual({
			breadcrumbs: [
				{ label: '诊断分析' },
				{ label: '回放与对比', href: '/stt/replay' },
				{ label: '运行详情', href: '/stt/replay?runId=r1&tab=detail' },
			],
			title: '样本回放',
		})
		expect(describeReturnTargetLabel({ view: 'runs', stage: 'plan' }, undefined, 'zh')).toBe(
			'执行计划',
		)
		expect(
			describeReturnTargetLabel({ view: 'replay', tab: 'detail', runId: 'r1' }, undefined, 'zh'),
		).toBe('运行详情')
		expect(
			resolveBackNavigation(
				{
					historyState: {
						entryId: 2,
						canGoBack: true,
						returnTo: { url: '/stt/suites', label: '评测集', view: 'suites' },
					},
				},
				'zh',
			)?.label,
		).toBe('返回 评测集')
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
		const podcastSuite = resolveSuiteIdentity('tts-podcast-longform-v1.0', {
			name: 'Podcast Longform & Dialogue Suite',
			languages: { zh: 4, en: 3, 'zh-en': 9 },
		})
		expect(podcastSuite.glyph).toBe('radio')
		expect(podcastSuite.category).toBe('Podcast')
		expect(formatShortSuiteName('tts-smoke-v1.0')).toBe('TTS Smoke')
		expect(formatShortRunId('tts_20261215024551_00ea06')).toBe('#00ea06')
		expect(formatRunTimestamp('', 'tts_20261215024551_00ea06')).not.toBe('—')
		expect(getRunSwatch('tts_20261215024551_00ea06').id).toBeTruthy()
		expect(formatEvalModeLabel('sync', 'en')).toBe('Sync')
		expect(formatEvalModeLabel('async_longform', 'zh')).toBe('长音频')
		expect(formatTtsSliceLabel('tn_and_codeswitch')).toBe('TN And Codeswitch')
		expect(formatTtsDefectLabel('timbre_shift')).toBe('Timbre Shift')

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

		// Stream word tooltip latency suffix + RunSliceBreakdown alignment fields
		const tipWithLag = describeStreamWordStateTooltip('current', 'speedo', 900, 1800, 'en', {
			wfcMs: 320,
			stableLatencyMs: 640,
			revisionLagMs: 320,
		})
		expect(tipWithLag).toContain('WFC 320ms')
		expect(tipWithLag).toContain('+320ms')
		const tipZh = describeStreamWordStateTooltip('spoken', '好', 100, 300, 'zh', {
			wfcMs: 200,
			stableLatencyMs: null,
			revisionLagMs: null,
		})
		expect(tipZh).toContain('WFC 200ms')

		const baseSlice = runSummaryFixture('r_slice', 0.08, 40).overall as SliceAggregateRecord
		const breakdown = buildRunSliceBreakdown([
			baseSlice,
			{
				...baseSlice,
				sliceKey: 'slice:en_mfa_latency',
				wfcP50Ms: 410,
				stableLatencyP50Ms: 650,
				stableLatencyP90Ms: 1100,
				extMetrics: {
					wbeMaeMs: 88.2,
					wtsF1_100ms: 0.74,
					wtsF1_50ms: 0.52,
				},
			},
		])
		expect(breakdown[0]?.wfcP50Ms).toBe(410)
		expect(breakdown[0]?.revisionLagP50Ms).toBe(240)
		expect(breakdown[0]?.wbeMaeMs).toBe(88.2)
		expect(breakdown[0]?.wtsF1_100msPct).toBe(74)
		expect(breakdown[0]?.wtsF1_50msPct).toBe(52)
	})

	test('classifies suite categories, computes facet counts, and filters directory by category/lang/size/status', () => {
		const mkDs = (
			datasetId: string,
			sampleCount: number,
			languages: Record<string, number>,
			extra: Partial<DatasetCatalogEntry> = {},
		): DatasetCatalogEntry => ({
			datasetId,
			name: datasetId,
			version: '1.0.0',
			relativeDir: datasetId,
			manifestSha256: 'sha',
			sampleCount,
			speechSampleCount: sampleCount,
			nonSpeechCount: 0,
			mfaWordAlignedSamples: sampleCount,
			totalDurationMs: sampleCount * 1000,
			tiers: { tier1_golden: sampleCount },
			slices: { main: sampleCount },
			languages,
			createdAt: '2026-12-23T00:00:00Z',
			...extra,
		})

		const datasets: DatasetCatalogEntry[] = [
			mkDs('focus-ja-100-v1.0', 100, { ja: 100 }, { composedFrom: ['golden-meetings-v1.0'] }),
			mkDs('baseline-100-v1.0', 100, { en: 60, zh: 40 }, { sourceKind: 'builtin' }),
			mkDs('enterprise-core-150-v1.0', 150, { en: 100, ja: 50 }),
			mkDs(
				'acs-teams-meetings-v1.0',
				1760,
				{ en: 1000, zh: 760 },
				{
					glossary: {
						datasetId: 'acs-teams-meetings-v1.0',
						terms: ['Teams'],
						source: 'ai',
						summary: '',
						modelUsed: 'm',
						updatedAt: '2026-12-23T00:00:00Z',
					},
				},
			),
			mkDs('synth-fast-48-v1.0', 48, { en: 48 }),
		]
		expect(classifySuiteCategory(datasets[0] as DatasetCatalogEntry)).toBe('focus')
		expect(classifySuiteCategory(datasets[1] as DatasetCatalogEntry)).toBe('core')
		expect(classifySuiteCategory(datasets[2] as DatasetCatalogEntry)).toBe('realworld')
		expect(classifySuiteCategory(datasets[4] as DatasetCatalogEntry)).toBe('synthetic')

		const runOnFocus = runSummaryFixture('r_focus', 0.05, 50)
		runOnFocus.run.datasetId = 'focus-ja-100-v1.0'
		const rows = buildSuiteRows(datasets, [runOnFocus])

		expect(computeSuiteCategoryCounts(rows)).toEqual({
			all: 5,
			focus: 1,
			core: 1,
			realworld: 2,
			synthetic: 1,
		})
		const langs = collectSuiteLanguages(rows)
		expect(langs[0]).toEqual({ language: 'en', suiteCount: 4 })

		const def = defaultSuiteDirectoryFilter()
		expect(hasActiveSuiteDirectoryFilter(def)).toBe(false)
		expect(filterSuiteRows(rows, { ...def, category: 'focus' }).map((r) => r.datasetId)).toEqual([
			'focus-ja-100-v1.0',
		])
		expect(
			filterSuiteRows(rows, { ...def, language: 'ja' })
				.map((r) => r.datasetId)
				.sort(),
		).toEqual(['enterprise-core-150-v1.0', 'focus-ja-100-v1.0'])
		expect(filterSuiteRows(rows, { ...def, size: 'compact' })).toHaveLength(3)
		expect(filterSuiteRows(rows, { ...def, size: 'medium' }).map((r) => r.datasetId)).toEqual([
			'enterprise-core-150-v1.0',
		])
		expect(filterSuiteRows(rows, { ...def, size: 'large' }).map((r) => r.datasetId)).toEqual([
			'acs-teams-meetings-v1.0',
		])
		expect(filterSuiteRows(rows, { ...def, status: 'tested' }).map((r) => r.datasetId)).toEqual([
			'focus-ja-100-v1.0',
		])
		expect(filterSuiteRows(rows, { ...def, status: 'untested' })).toHaveLength(4)
		expect(filterSuiteRows(rows, { ...def, status: 'linked' }).map((r) => r.datasetId)).toEqual([
			'focus-ja-100-v1.0',
		])
		expect(filterSuiteRows(rows, { ...def, status: 'glossary' }).map((r) => r.datasetId)).toEqual([
			'acs-teams-meetings-v1.0',
		])
		expect(hasActiveSuiteDirectoryFilter({ ...def, status: 'linked' })).toBe(true)
	})
})
