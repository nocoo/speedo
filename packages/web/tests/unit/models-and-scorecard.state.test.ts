import { describe, expect, test } from 'bun:test'

import type { ProviderDescriptor } from '@speedo/shared'

import {
	formatDiarizationBadge,
	formatDiarizationFull,
	formatDiarizationModeLabel,
	formatDurationLimitSec,
	formatExclusionsLabel,
	formatMemoryFootprint,
	formatSampleRates,
	formatVadModes,
} from '../../src/viewmodels/badge-format.state.ts'
import {
	describeDiarizationTooltip,
	describeFeatureFlagTooltip,
	describeSampleRatesTooltip,
	describeWordTimestampsTooltip,
} from '../../src/viewmodels/badge-tooltips.state.ts'
import {
	inferVendorFromProviderId,
	resolveCanonicalModelName,
	resolveModelIdentity,
} from '../../src/viewmodels/model-identity.state.ts'
import {
	ASR_BATCH_SCORE_DIMENSIONS,
	ASR_SCORE_DIMENSIONS,
	ASR_STREAMING_SCORE_DIMENSIONS,
	buildScorecardRadarData,
	computeDualTrackModelScorecard,
	computeModelScorecard,
	computeRunScorecard,
	getScoreDimensionsForMode,
} from '../../src/viewmodels/model-scorecard.state.ts'
import {
	buildLanguageFacets,
	buildModelCatalogEntries,
	buildVendorFacets,
	computeModelCatalogStats,
	computeRunQualityScore5,
	defaultModeForProvider,
	defaultModelCatalogFilter,
	filterAndSortModels,
	hasActiveModelCatalogFilter,
	toggleModelFeatureFilter,
} from '../../src/viewmodels/models.state.ts'
import {
	parseNavigationLocation,
	serializeNavigationUrl,
	WORKSPACE_LABELS,
} from '../../src/viewmodels/navigation.state.ts'
import { capabilitiesFixture, runSummaryFixture } from './_fixtures.ts'

describe('Models Catalog, Identity & Scorecard ViewModels', () => {
	test('aggregates multi-vendor model catalog, benchmarks, facets, filters, and sort orders', () => {
		expect(parseNavigationLocation('/stt/models').view).toBe('models')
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
				supportsDiarization: false,
				diarization: { mode: 'none' },
				supportsWordTimestamps: location === 'local',
				supportsContextualBiasing: location === 'cloud' && !supportsStreaming,
				outputsFormattedText: true,
				itnToggleable: false,
				supportsCleanMode: false,
				supportsCodeSwitching: true,
				supportsAutoLid: true,
				supportedSampleRates: [16000],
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
		expect(hasActiveModelCatalogFilter(baseFilter)).toBe(false)
		expect(filterAndSortModels(entries, { ...baseFilter, vendorId: 'google' }).length).toBe(1)
		expect(filterAndSortModels(entries, { ...baseFilter, track: 'batch' }).length).toBe(3)
		expect(filterAndSortModels(entries, { ...baseFilter, track: 'streaming' }).length).toBe(1)
		expect(filterAndSortModels(entries, { ...baseFilter, features: ['hotwords'] }).length).toBe(2)
		expect(filterAndSortModels(entries, { ...baseFilter, location: 'local' }).length).toBe(1)
		expect(filterAndSortModels(entries, { ...baseFilter, location: 'cloud' }).length).toBe(3)
		expect(filterAndSortModels(entries, { ...baseFilter, status: 'ready' }).length).toBe(3)
		expect(filterAndSortModels(entries, { ...baseFilter, status: 'setup' }).length).toBe(1)
		expect(filterAndSortModels(entries, { ...baseFilter, status: 'evaluated' }).length).toBe(3)
		expect(filterAndSortModels(entries, { ...baseFilter, query: 'deepmind' }).length).toBe(1)
		expect(
			filterAndSortModels(entries, { ...baseFilter, sortBy: 'lowest-ttft' })[0]?.provider
				.providerId,
		).toBe('azure-mai-2-stream')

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

	test('supports multi-facet AND filters, language facets, diarization profiles, and spec formatters', () => {
		const mkCustom = (
			id: string,
			location: 'cloud' | 'local',
			langs: string[],
			caps: Parameters<typeof capabilitiesFixture>[0],
			ttftMs?: number,
		) => {
			const provider: ProviderDescriptor = {
				providerId: id,
				adapterKind: location === 'local' ? 'openai-whisper-http' : 'azure-mai-fast',
				displayName: id,
				modelName: id,
				modelVersion: '1',
				location,
				capabilities: capabilitiesFixture(caps),
				configured: true,
				statusNote: 'Ready',
				description: id,
				tags: [],
				supportedLanguages: langs,
				pricing: {
					ratePerHourUsd: location === 'local' ? 0 : 0.2,
					unitLabel: '$0.20',
					billingModel: 'per_hour',
					notes: '',
				},
				integration: {
					vendorId: 'test',
					vendorName: 'Test',
					family: 'Test',
					protocol: 'REST',
					authMethod: 'None',
					configGroup: 'none',
					endpointSummary: 'http://test',
				},
			}
			const runs: ReturnType<typeof runSummaryFixture>[] = []
			if (ttftMs !== undefined) {
				const run = runSummaryFixture(`run-${id}`, 0.05, 2)
				run.run.providerId = id
				if (run.overall) run.overall.ttftP50Ms = ttftMs
				runs.push(run)
			}
			return { provider, runs }
		}

		const pA = mkCustom('gemini-transcribe-1', 'cloud', ['en', 'zh', 'zh-en', 'none'], {
			supportsDiarization: true,
			diarization: {
				mode: 'native_batch',
				maxSpeakers: 8,
				maxDurationSec: 900,
				granularity: 'turn',
				mutuallyExclusiveWith: ['hotwords'],
			},
			supportsWordTimestamps: true,
			wordTimestampsExclusions: ['hotwords'],
			supportsContextualBiasing: true,
			supportsCodeSwitching: true,
		})
		const pB = mkCustom(
			'fun-asr-realtime',
			'cloud',
			['zh', 'en', 'ja'],
			{
				supportsStreaming: true,
				supportsPartials: true,
				vadModes: ['server_vad'],
				supportsDiarization: false,
				diarization: { mode: 'none' },
				supportsWordTimestamps: true,
				supportsContextualBiasing: true,
				supportsCleanMode: true,
				supportsCodeSwitching: true,
				supportedSampleRates: [8000, 16000],
			},
			140,
		)
		const pC = mkCustom(
			'paired-whisper',
			'local',
			['en', 'ja'],
			{
				supportsDiarization: false,
				diarization: { mode: 'paired_local', pairedDiarizerId: 'nemotron-3-diarization-8bit' },
				supportsWordTimestamps: true,
				supportsCodeSwitching: false,
				supportedSampleRates: [16000],
			},
			320,
		)

		const entries = buildModelCatalogEntries(
			[pA.provider, pB.provider, pC.provider],
			[...pA.runs, ...pB.runs, ...pC.runs],
		)
		const stats = computeModelCatalogStats(entries)
		expect(stats.diarizationCount).toBe(1)
		expect(stats.wordTimestampsCount).toBe(3)
		expect(stats.codeSwitchingCount).toBe(2)
		expect(stats.telephony8kCount).toBe(1)

		const langFacets = buildLanguageFacets(entries)
		expect(langFacets.find((l) => l.language === 'none')).toBeUndefined()
		expect(langFacets.find((l) => l.language === 'en')?.count).toBe(3)
		expect(langFacets.find((l) => l.language === 'ja')?.count).toBe(2)

		let feats = toggleModelFeatureFilter([], 'diarization')
		expect(feats).toEqual(['diarization'])
		feats = toggleModelFeatureFilter(feats, 'wordTimestamps')
		expect(feats).toEqual(['diarization', 'wordTimestamps'])
		expect(toggleModelFeatureFilter(feats, 'diarization')).toEqual(['wordTimestamps'])

		const base = defaultModelCatalogFilter()
		expect(
			filterAndSortModels(entries, { ...base, features: ['diarization', 'wordTimestamps'] }).map(
				(e) => e.provider.providerId,
			),
		).toEqual(['gemini-transcribe-1'])
		expect(
			filterAndSortModels(entries, {
				...base,
				location: 'cloud',
				track: 'streaming',
				features: ['telephony8k', 'cleanMode'],
			}).map((e) => e.provider.providerId),
		).toEqual(['fun-asr-realtime'])
		expect(
			filterAndSortModels(entries, { ...base, language: 'ja' }).map((e) => e.provider.providerId),
		).toEqual(['fun-asr-realtime', 'paired-whisper'])
		expect(
			filterAndSortModels(entries, { ...base, sortBy: 'lowest-ttft' }).map(
				(e) => e.provider.providerId,
			),
		).toEqual(['fun-asr-realtime', 'paired-whisper', 'gemini-transcribe-1'])
		expect(hasActiveModelCatalogFilter({ ...base, features: ['cleanMode'] })).toBe(true)
		expect(hasActiveModelCatalogFilter({ ...base, language: 'ja' })).toBe(true)

		expect(formatDiarizationModeLabel(pA.provider.capabilities)).toBe('Native (Batch)')
		expect(formatDiarizationModeLabel(pC.provider.capabilities, 'zh')).toBe('组合外挂')
		expect(formatDiarizationBadge(pA.provider.capabilities)).toBe('Spk ≤8')
		expect(formatDiarizationBadge(pC.provider.capabilities, 'zh')).toBe('组合说话人')
		expect(formatDiarizationBadge(pB.provider.capabilities)).toBeNull()
		expect(formatDiarizationFull(pA.provider.capabilities)).toContain('≤15m')
		expect(formatDurationLimitSec(28800)).toBe('8h')
		expect(formatDurationLimitSec(45)).toBe('45s')
		expect(formatSampleRates([16000, 8000])).toBe('8kHz / 16kHz')
		expect(formatMemoryFootprint(933)).toBe('933 MB')
		expect(formatMemoryFootprint(4600)).toBe('4.6 GB')
		expect(formatVadModes(['server_vad', 'server_eot'], 'zh')).toContain('服务端 VAD')
		expect(formatExclusionsLabel(['hotwords'], 'zh')).toContain('热词')

		expect(describeDiarizationTooltip(pA.provider.capabilities)).toContain('Excludes Hotwords')
		expect(describeDiarizationTooltip(pC.provider.capabilities)).toContain('nemotron-3')
		expect(describeDiarizationTooltip(pB.provider.capabilities)).toContain('speaker')
		expect(describeWordTimestampsTooltip(pA.provider.capabilities)).toContain('Excludes Hotwords')
		expect(describeWordTimestampsTooltip(capabilitiesFixture())).toContain('Does not emit')
		expect(describeSampleRatesTooltip([8000, 16000])).toContain('8kHz / 16kHz')
		expect(describeFeatureFlagTooltip('itnToggleable', 'zh')).toContain('ITN')
	})

	test('model-identity resolves canonical names, vendor inference, and navigation modelId', () => {
		expect(resolveCanonicalModelName('azure-mai-2.5')).toBe('MAI-Transcribe-2.5')
		expect(resolveCanonicalModelName('azure-mai-2')).toBe('MAI-Transcribe-2')
		expect(resolveCanonicalModelName('azure-mai-2-stream')).toBe('MAI-Transcribe-2 Realtime')
		expect(resolveCanonicalModelName('gemini-2.5-flash')).toBe('Gemini 2.5 Flash')
		expect(resolveCanonicalModelName('gemini-3.8-flash')).toBe('Gemini 3.8 Flash')
		expect(resolveCanonicalModelName('local-whisper-http')).toBe('Whisper Large v3 Turbo')
		expect(resolveCanonicalModelName('qwen3-asr')).toBe('Qwen3-ASR 1.7B')
		expect(resolveCanonicalModelName('cohere-transcribe-2')).toBe('Cohere Transcribe 2')
		expect(resolveCanonicalModelName('cohere-transcribe-2-nano')).toBe('Cohere Transcribe 2 Nano')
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
				supportsDiarization: false,
				supportsWordTimestamps: false,
				outputsFormattedText: true,
				itnToggleable: false,
				supportsCleanMode: false,
				supportsCodeSwitching: true,
				supportsAutoLid: true,
				supportedSampleRates: [16000],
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
				authMethod: 'Larky API Key',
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
		expect(inferVendorFromProviderId('fun-asr-realtime')).toEqual({
			vendorId: 'qwen',
			vendorName: 'Alibaba Tongyi',
			family: 'Fun-ASR',
			location: 'cloud',
		})
		expect(inferVendorFromProviderId('qwen3-asr')).toEqual({
			vendorId: 'qwen',
			vendorName: 'Qwen',
			family: 'Qwen3-ASR (MLX)',
			location: 'local',
		})
		expect(inferVendorFromProviderId('cohere-transcribe-2')).toEqual({
			vendorId: 'cohere',
			vendorName: 'Cohere',
			family: 'Cohere Transcribe 2 (MLX)',
			location: 'local',
		})
		expect(inferVendorFromProviderId('mock').vendorId).toBe('speedo')
		expect(inferVendorFromProviderId('acme-asr-v1').vendorId).toBe('custom')

		const fallbackIdentity = resolveModelIdentity('deepgram-nova-2', [])
		expect(fallbackIdentity.vendorId).toBe('deepgram')
		expect(fallbackIdentity.canonicalName).toBe('deepgram-nova-2')

		expect(parseNavigationLocation('/stt/models/azure-mai-2.5')).toEqual({
			view: 'models',
			modelId: 'azure-mai-2.5',
		})
		expect(serializeNavigationUrl({ view: 'models', modelId: 'azure-mai-2.5' })).toBe(
			'/stt/models/azure-mai-2.5',
		)
	})

	test('model-scorecard computes 8-dim weights, streaming latency, unexpected behaviors, and radar comparison', () => {
		const weightTotal = ASR_SCORE_DIMENSIONS.reduce((sum, d) => sum + d.weight, 0)
		expect(Number(weightTotal.toFixed(2))).toBe(1)

		const emptyCard = computeModelScorecard([])
		expect(emptyCard.overallScore5).toBeNull()
		expect(emptyCard.dimensions.length).toBe(8)
		expect(emptyCard.unexpectedBehaviors.length).toBe(6)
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

	test('dual-track scorecard applies distinct Batch vs Streaming weights, incorporates NE flicker & Endpoint latency, discloses missing MFA, and computes Streaming Gap', () => {
		const batchWt = ASR_BATCH_SCORE_DIMENSIONS.reduce((s, d) => s + d.weight, 0)
		const streamWt = ASR_STREAMING_SCORE_DIMENSIONS.reduce((s, d) => s + d.weight, 0)
		expect(Number(batchWt.toFixed(2))).toBe(1)
		expect(Number(streamWt.toFixed(2))).toBe(1)

		const batchSpeedWt = getScoreDimensionsForMode('batch').find((d) => d.id === 'speed')?.weight
		const streamSpeedWt = getScoreDimensionsForMode('streaming').find(
			(d) => d.id === 'speed',
		)?.weight
		expect(streamSpeedWt).toBeGreaterThan(batchSpeedWt ?? 0)

		// High semantic flicker (neNormalizedMean) and slow endpoint must penalize Streaming scorecard
		const smoothStream = runSummaryFixture('r_smooth', 0.06, 1.0)
		smoothStream.run.mode = 'streaming'
		if (smoothStream.overall) {
			smoothStream.overall.ttftP50Ms = 180
			smoothStream.overall.stableLatencyP90Ms = 420
			smoothStream.overall.endpointP50Ms = 350
			smoothStream.overall.endpointP95Ms = 520
			smoothStream.overall.neNormalizedMean = 0.02
			smoothStream.overall.neFormattedMean = 0.08
		}
		const flickeryStream = runSummaryFixture('r_flicker', 0.06, 1.0)
		flickeryStream.run.mode = 'streaming'
		if (flickeryStream.overall) {
			flickeryStream.overall.ttftP50Ms = 180
			flickeryStream.overall.stableLatencyP90Ms = 420
			flickeryStream.overall.endpointP50Ms = 1400
			flickeryStream.overall.endpointP95Ms = 2200
			flickeryStream.overall.neNormalizedMean = 0.4
			flickeryStream.overall.neFormattedMean = 0.46
		}
		const smoothCard = computeRunScorecard(smoothStream)
		const flickeryCard = computeRunScorecard(flickeryStream)
		expect(smoothCard.track).toBe('streaming')
		expect(smoothCard.overallScore5 ?? 0).toBeGreaterThan(flickeryCard.overallScore5 ?? 5)
		expect(smoothCard.neBreakdown?.semanticPct).toBeCloseTo(2, 1)
		expect(smoothCard.neBreakdown?.formatChurnPct).toBeCloseTo(6, 1)
		expect(smoothCard.mfaDisclosure).toBeNull()

		// Missing MFA word alignments must be explicitly disclosed on Streaming
		const noMfaStream = runSummaryFixture('r_nomfa', 0.06, 1.0)
		noMfaStream.run.mode = 'streaming'
		if (noMfaStream.overall) {
			noMfaStream.overall.ttftP50Ms = 240
			noMfaStream.overall.stableLatencyP90Ms = null
			noMfaStream.overall.endpointP95Ms = 600
		}
		const noMfaCard = computeRunScorecard(noMfaStream)
		expect(noMfaCard.mfaDisclosure).toContain('MFA')

		// Dual-track model scorecard separates Batch & Streaming without blending and computes Streaming Degradation Gap
		const batchBase = runSummaryFixture('r_b1', 0.04, 24)
		batchBase.run.datasetId = 'baseline-100'
		const streamMatched = runSummaryFixture('r_s1', 0.075, 1.0)
		streamMatched.run.mode = 'streaming'
		streamMatched.run.datasetId = 'baseline-100'
		if (streamMatched.overall) {
			streamMatched.overall.ttftP50Ms = 250
			streamMatched.overall.stableLatencyP90Ms = 550
			streamMatched.overall.endpointP95Ms = 700
			streamMatched.overall.neNormalizedMean = 0.05
		}

		const dual = computeDualTrackModelScorecard([batchBase, streamMatched])
		expect(dual.batch?.track).toBe('batch')
		expect(dual.streaming?.track).toBe('streaming')
		expect(dual.batch?.evaluatedRunCount).toBe(1)
		expect(dual.streaming?.evaluatedRunCount).toBe(1)
		expect(dual.streamingGap?.matchedDatasetIds).toEqual(['baseline-100'])
		expect(dual.streamingGap?.normMerDeltaPct).toBeCloseTo(3.5, 1)

		// Dual-Ruler Scorecard: blends 40% Rule + 60% Semantic into Accuracy & tracks CER in Unexpected Behaviors
		const semRunA = runSummaryFixture('r_sem_a', 0.1, 20)
		if (semRunA.overall) {
			semRunA.overall.extMetrics = {
				semMer: 0.02,
				unifiedMer: 0.052,
				criticalErrorRate: 0.04,
				semanticWaivedRate: 0.5,
				tradSimpDiffCount: 12,
			}
		}
		const semRunB = runSummaryFixture('r_sem_b', 0.1, 20)
		if (semRunB.overall) {
			semRunB.overall.extMetrics = {
				semMer: 0.06,
				unifiedMer: 0.076,
				criticalErrorRate: 0.08,
				semanticWaivedRate: 0.25,
				tradSimpDiffCount: 8,
			}
		}
		const pendingRun = runSummaryFixture('r_pending', 0.1, 20)
		const semCard = computeRunScorecard(semRunA)
		const pendingCard = computeRunScorecard(pendingRun)
		const semAcc = semCard.dimensions.find((d) => d.id === 'accuracy')
		const pendingAcc = pendingCard.dimensions.find((d) => d.id === 'accuracy')
		expect(semAcc?.rawLabel).toContain('Uni 5.20%')
		expect(pendingAcc?.rawLabel).toContain('Sem pending')
		expect(semAcc?.score5 ?? 0).toBeGreaterThan(pendingAcc?.score5 ?? 5)
		const cerItem = semCard.unexpectedBehaviors.find((b) => b.id === 'critical_semantic')
		expect(cerItem?.measured).toBe(true)
		expect(cerItem?.ratePct).toBe(4)

		const mergedCard = computeModelScorecard([semRunA, semRunB], 'batch')
		expect(mergedCard.dimensions.find((d) => d.id === 'accuracy')?.rawLabel).toContain('Uni 6.40%')
	})
})
