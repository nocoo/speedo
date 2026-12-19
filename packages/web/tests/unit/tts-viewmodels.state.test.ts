import { describe, expect, test } from 'bun:test'

import type {
	TtsAbVoteRecord,
	TtsOverviewResponse,
	TtsProviderDescriptor,
	TtsRunDetailResponse,
	TtsRunSliceAggregateRecord,
	TtsRunSummaryItem,
} from '@speedo/shared'

import {
	inferVendorFromProviderId,
	resolveCanonicalModelName,
	resolveModelIdentity,
} from '../../src/viewmodels/model-identity.state.ts'
import {
	buildWorkspaceHeaderTrail,
	describeReturnTargetLabel,
	getRouteDomain,
	parseNavigationLocation,
	resolveTtsReplayTab,
	serializeNavigationUrl,
	WORKSPACE_GROUPS,
	WORKSPACE_LABELS,
} from '../../src/viewmodels/navigation.state.ts'
import {
	computeBradleyTerryElo,
	computeLoudnessMatchGainDb,
} from '../../src/viewmodels/tts-ab-elo.state.ts'
import {
	buildTtsLeaderboardRows,
	buildTtsParetoPoints,
	computeTtsAutoScore,
	defaultTtsLeaderboardFilter,
	formatTtsDefectRate,
	getTtsDefectTone,
} from '../../src/viewmodels/tts-leaderboard.state.ts'
import {
	computeTtsVoiceFacets,
	defaultTtsVoiceFilter,
	filterTtsVoices,
	mergeTtsVoiceCatalog,
	summarizeTtsProviders,
} from '../../src/viewmodels/tts-models.state.ts'
import {
	applyRatingHotkey,
	buildBlindAbDeck,
	buildTtsSampleRows,
	defaultTtsSampleFilter,
	projectAnomalySpans,
	resolveBlindVoteWinner,
} from '../../src/viewmodels/tts-replay.state.ts'
import {
	buildTtsSidebarTelemetry,
	initialTtsLiveState,
	reduceTtsLiveEvent,
} from '../../src/viewmodels/tts-runs.state.ts'

function makeSliceAgg(
	overrides: Partial<TtsRunSliceAggregateRecord> = {},
): TtsRunSliceAggregateRecord {
	return {
		runId: 'ttsrun_a',
		sliceKey: 'ALL',
		sampleCount: 10,
		failureRate: 0,
		ttfaP50Ms: 280,
		ttfaP95Ms: 420,
		rtfP50: 0.32,
		rtfP95: 0.55,
		sttNormMer: 0.04,
		sttFmtMer: 0.08,
		lufsMean: -18.2,
		lufsStdLu: 1.1,
		lufsSpreadLu: 2.5,
		lufsP95P05Lu: 2.2,
		clippingRate: 0,
		noiseFloorP90Dbfs: -68,
		snrP10Db: 34,
		noisyFloorRate: 0.02,
		edgeSilenceFailRate: 0.05,
		abnormalPauseRate: 0.01,
		timbreShiftRate: 0.02,
		dnsmosOvrlMean: 4.1,
		dnsmosBakMean: 4.0,
		utmosMean: 4.2,
		speakerSimRefMean: 0.88,
		audioJudgeMean: 4.4,
		audioJudgeConsistencyMean: 4.5,
		humanMosMean: 4.5,
		humanRatedCount: 6,
		...overrides,
	}
}

function makeProvider(overrides: Partial<TtsProviderDescriptor> = {}): TtsProviderDescriptor {
	return {
		providerId: 'kiwy-fish-s2-pro',
		adapterKind: 'kiwy-tts',
		displayName: 'Fish Audio S2 Pro (Kiwy)',
		modelName: 'fish-s2-pro',
		modelVersion: 's2-pro',
		location: 'local',
		capabilities: {
			supportsSync: true,
			supportsStreamingAudio: false,
			supportsStreamingTextIn: false,
			supportsAsyncLongform: true,
			supportsVoiceCloning: true,
			supportsPresetVoices: true,
			supportsMultiSpeaker: true,
			supportsInstruct: true,
			nativeSampleRates: [44100],
			maxSyncTokens: 1200,
		},
		configured: true,
		statusNote: 'Ready',
		description: 'Local Fish S2 Pro',
		tags: ['podcast'],
		supportedLanguages: ['zh', 'en', 'zh-en'],
		voices: [
			{
				voiceId: 'liufei',
				providerId: 'kiwy-fish-s2-pro',
				displayName: 'Liufei',
				gender: 'female',
				languages: ['zh', 'en'],
				traits: ['podcast', 'warm'],
				isCloned: true,
				sha256: 'abc123',
			},
		],
		pricing: {
			ratePer1kCharsUsd: 0,
			unitLabel: 'local',
			billingModel: 'local_free',
			notes: 'Free local MLX',
		},
		integration: {
			vendorId: 'fish',
			vendorName: 'Fish Audio (Kiwy)',
			family: 'Fish Speech',
			protocol: 'HTTP WAV',
			authMethod: 'None',
			configGroup: 'local',
			endpointSummary: '127.0.0.1:37070',
		},
		...overrides,
	}
}

describe('TTS Web Routing & Model Identities', () => {
	test('parses, serializes, and builds breadcrumbs for all TTS routes and domains', () => {
		expect(getRouteDomain('leaderboard')).toBe('stt')
		expect(getRouteDomain('settings')).toBe('shared')
		expect(getRouteDomain('tts-leaderboard')).toBe('tts')

		expect(parseNavigationLocation('/tts')).toEqual({ view: 'tts-leaderboard' })
		expect(parseNavigationLocation('/tts/suites')).toEqual({ view: 'tts-suites' })
		expect(parseNavigationLocation('/tts/models')).toEqual({ view: 'tts-models' })
		expect(parseNavigationLocation('/tts/playground')).toEqual({ view: 'tts-playground' })
		expect(parseNavigationLocation('/tts/runs')).toEqual({ view: 'tts-runs' })
		expect(
			parseNavigationLocation(
				'/tts/replay',
				'?tab=ab&runId=r1&compareRunId=r2&sampleId=s1&repeat=2',
			),
		).toEqual({
			view: 'tts-replay',
			tab: 'ab',
			runId: 'r1',
			compareRunId: 'r2',
			sampleId: 's1',
			repeat: 2,
		})

		expect(
			serializeNavigationUrl({
				view: 'tts-replay',
				tab: 'replay',
				runId: 'r1',
				sampleId: 's2',
				repeat: 1,
			}),
		).toBe('/tts/replay?runId=r1&sampleId=s2&tab=replay&repeat=1')
		expect(serializeNavigationUrl({ view: 'tts-leaderboard' })).toBe('/tts/leaderboard')

		expect(WORKSPACE_LABELS['tts-models']).toBe('Models & Voices')
		expect(WORKSPACE_GROUPS['tts-replay']).toBe('Diagnostics')

		expect(resolveTtsReplayTab({ tab: 'ab' })).toBe('ab')
		expect(resolveTtsReplayTab({ sampleId: 's1' })).toBe('replay')
		expect(resolveTtsReplayTab({ compareRunId: 'r2' })).toBe('ab')
		expect(resolveTtsReplayTab({ runId: 'r1' })).toBe('detail')

		expect(
			describeReturnTargetLabel(
				{ view: 'tts-replay', tab: 'detail', runId: 'r1' },
				undefined,
				'en',
			),
		).toBe('Run Detail')
		expect(
			describeReturnTargetLabel(
				{ view: 'tts-replay', tab: 'replay', runId: 'r1' },
				undefined,
				'zh',
			),
		).toBe('样本回放')
		expect(describeReturnTargetLabel({ view: 'tts-replay', tab: 'ab' }, undefined, 'en')).toBe(
			'Blind A/B Arena',
		)
		expect(describeReturnTargetLabel({ view: 'tts-suites' }, undefined, 'zh')).toBe('评测集')

		const detailTrail = buildWorkspaceHeaderTrail({
			nav: { view: 'tts-replay', tab: 'detail', runId: 'r1' },
			runDisplayLabel: 'Fish · r1',
		})
		expect(detailTrail.title).toBe('Fish · r1')
		expect(detailTrail.breadcrumbs.map((b) => b.label)).toEqual([
			'Diagnostics',
			'Replay & Blind A/B',
		])

		const replayTrail = buildWorkspaceHeaderTrail({
			nav: { view: 'tts-replay', tab: 'replay', runId: 'r1', sampleId: 's1' },
		})
		expect(replayTrail.title).toBe('s1')
		expect(replayTrail.breadcrumbs).toHaveLength(3)

		const firstReplayTrail = buildWorkspaceHeaderTrail({
			nav: { view: 'tts-replay', tab: 'replay', runId: 'r1', sampleId: '__first__' },
		})
		expect(firstReplayTrail.title).toBe('Case Replay')

		const abTrail = buildWorkspaceHeaderTrail({ nav: { view: 'tts-replay', tab: 'ab' } }, 'zh')
		expect(abTrail.title).toBe('盲测 A/B 擂台')
	})

	test('maps TTS provider IDs to canonical names and vendors', () => {
		expect(resolveCanonicalModelName('kiwy-fish-s2-pro')).toBe('Fish Audio S2 Pro (Kiwy)')
		expect(resolveCanonicalModelName('larky-mai-voice')).toBe('MAI-Voice-2.1 (Larky)')
		expect(inferVendorFromProviderId('kiwy-fish-drama-3').vendorId).toBe('fish')
		expect(inferVendorFromProviderId('mock-tts').location).toBe('local')
		expect(inferVendorFromProviderId('larky-mai-voice').vendorId).toBe('microsoft')
		expect(inferVendorFromProviderId('gemini-tts-pro').vendorId).toBe('google')
		expect(inferVendorFromProviderId('spero-tts').vendorId).toBe('spero')
		expect(resolveModelIdentity('mock-tts').family).toBe('Deterministic Mock TTS')
	})
})

describe('TTS Blind A/B Elo & Loudness Normalization ViewModel', () => {
	test('computes loudness match gain clamped to +-18 dB and skips invalid input', () => {
		expect(computeLoudnessMatchGainDb(null)).toEqual({
			gainDb: 0,
			linearGain: 1,
			applied: false,
		})
		const quiet = computeLoudnessMatchGainDb(-22)
		expect(quiet.applied).toBe(true)
		expect(quiet.gainDb).toBe(6)
		expect(quiet.linearGain).toBeCloseTo(1.9953, 3)

		expect(computeLoudnessMatchGainDb(-50).gainDb).toBe(18)
		expect(computeLoudnessMatchGainDb(10).gainDb).toBe(-18)
	})

	test('solves Bradley-Terry Elo rankings with seeded bootstrap 95% CI and source filter', () => {
		expect(computeBradleyTerryElo([])).toEqual([])

		const votes: TtsAbVoteRecord[] = [
			{
				voteId: 'v1',
				datasetId: 'tts-smoke-v1.0',
				sampleId: 's1',
				runAId: 'run_fish',
				runBId: 'run_gemini',
				winner: 'a',
				source: 'human',
				loudnessMatched: true,
				note: null,
				createdAt: '2026-12-15T00:00:00Z',
			},
			{
				voteId: 'v2',
				datasetId: 'tts-smoke-v1.0',
				sampleId: 's2',
				runAId: 'run_fish',
				runBId: 'run_gemini',
				winner: 'a',
				source: 'human',
				loudnessMatched: true,
				note: null,
				createdAt: '2026-12-15T00:01:00Z',
			},
			{
				voteId: 'v3',
				datasetId: 'tts-smoke-v1.0',
				sampleId: 's3',
				runAId: 'run_fish',
				runBId: 'run_gemini',
				winner: 'tie',
				source: 'human',
				loudnessMatched: true,
				note: null,
				createdAt: '2026-12-15T00:02:00Z',
			},
			{
				voteId: 'v4',
				datasetId: 'tts-smoke-v1.0',
				sampleId: 's4',
				runAId: 'run_gemini',
				runBId: 'run_noisy',
				winner: 'a',
				source: 'human',
				loudnessMatched: true,
				note: null,
				createdAt: '2026-12-15T00:03:00Z',
			},
			{
				voteId: 'v5',
				datasetId: 'tts-smoke-v1.0',
				sampleId: 's5',
				runAId: 'run_gemini',
				runBId: 'run_noisy',
				winner: 'b',
				source: 'audio_llm_pairwise',
				loudnessMatched: true,
				note: null,
				createdAt: '2026-12-15T00:04:00Z',
			},
			{
				voteId: 'v6',
				datasetId: 'tts-smoke-v1.0',
				sampleId: 's6',
				runAId: 'run_fish',
				runBId: 'run_noisy',
				winner: 'both_bad',
				source: 'human',
				loudnessMatched: true,
				note: null,
				createdAt: '2026-12-15T00:05:00Z',
			},
		]

		const allStandings = computeBradleyTerryElo(votes, {
			runLabels: { run_fish: 'Fish', run_gemini: 'Gemini', run_noisy: 'Noisy' },
			iterations: 100,
		})
		expect(allStandings).toHaveLength(3)
		expect(allStandings[0]?.runId).toBe('run_fish')
		expect(allStandings[0]?.elo).toBeGreaterThan(allStandings[2]?.elo ?? 0)
		expect(allStandings[0]?.ci95Low).toBeLessThanOrEqual(allStandings[0]?.elo ?? 0)
		expect(allStandings[0]?.ci95High).toBeGreaterThanOrEqual(allStandings[0]?.elo ?? 0)
		expect(allStandings.find((s) => s.runId === 'run_fish')?.bothBad).toBe(1)

		const humanOnly = computeBradleyTerryElo(votes, { sourceFilter: 'human', iterations: 50 })
		expect(humanOnly.find((s) => s.runId === 'run_noisy')?.wins).toBe(0)
	})
})

describe('TTS Leaderboard & Pareto ViewModel', () => {
	test('computes pure objective Auto Score and filters/sorts rows + Pareto frontier cleanly', () => {
		expect(computeTtsAutoScore(null)).toBeNull()
		expect(
			computeTtsAutoScore(
				makeSliceAgg({
					sampleCount: 0,
				}),
			),
		).toBeNull()
		expect(
			computeTtsAutoScore(
				makeSliceAgg({
					sttNormMer: null,
					audioJudgeMean: null,
					noisyFloorRate: null,
					abnormalPauseRate: null,
					timbreShiftRate: null,
					edgeSilenceFailRate: null,
				}),
			),
		).toBeNull()

		const perfectAuto = computeTtsAutoScore(
			makeSliceAgg({
				sttNormMer: 0,
				audioJudgeMean: 5,
				noisyFloorRate: 0,
				abnormalPauseRate: 0,
				timbreShiftRate: 0,
				edgeSilenceFailRate: 0,
				humanMosMean: 1.0, // Must never affect Auto Score!
			}),
		)
		expect(perfectAuto).toBe(100)

		expect(formatTtsDefectRate(null)).toBe('N/A')
		expect(formatTtsDefectRate(12.34)).toBe('12.3%')
		expect(getTtsDefectTone(null)).toBe('neutral')
		expect(getTtsDefectTone(4)).toBe('success')
		expect(getTtsDefectTone(12)).toBe('warning')
		expect(getTtsDefectTone(30)).toBe('danger')

		const runs: TtsRunSummaryItem[] = [
			{
				run: {
					runId: 'run_fish',
					datasetId: 'tts-podcast-longform-v1.0',
					providerId: 'kiwy-fish-s2-pro',
					voiceId: 'liufei',
					mode: 'sync',
					selector: { datasetId: 'tts-podcast-longform-v1.0' },
					selectedSampleCount: 16,
					selectedSamplesSha256: 'abc',
					repeatCount: 1,
					sttJudgePolicy: 'frozen',
					audioJudgePolicy: 'dual',
					status: 'completed',
					invokeConfig: {},
					artifactDir: '/tmp/r1',
					startedAt: '2026-12-15T01:00:00Z',
					completedAt: '2026-12-15T01:02:00Z',
					scoredAt: '2026-12-15T01:02:00Z',
				},
				overall: makeSliceAgg({ runId: 'run_fish', ttfaP50Ms: 200, rtfP50: 0.25 }),
				slices: [],
			},
			{
				run: {
					runId: 'run_gemini',
					datasetId: 'tts-podcast-longform-v1.0',
					providerId: 'gemini-tts',
					voiceId: 'Kore',
					mode: 'sync',
					selector: { datasetId: 'tts-podcast-longform-v1.0' },
					selectedSampleCount: 16,
					selectedSamplesSha256: 'abc',
					repeatCount: 1,
					sttJudgePolicy: 'frozen',
					audioJudgePolicy: 'dual',
					status: 'completed',
					invokeConfig: {},
					artifactDir: '/tmp/r2',
					startedAt: '2026-12-15T02:00:00Z',
					completedAt: '2026-12-15T02:02:00Z',
					scoredAt: '2026-12-15T02:02:00Z',
				},
				overall: makeSliceAgg({
					runId: 'run_gemini',
					sttNormMer: 0.08,
					audioJudgeMean: 4.0,
					humanMosMean: 4.1,
					ttfaP50Ms: 450,
					rtfP50: 0.6,
				}),
				slices: [],
			},
			{
				run: {
					runId: 'run_excluded',
					datasetId: 'tts-smoke-v1.0',
					providerId: 'mock-tts',
					voiceId: 'mock-noisy',
					mode: 'sync',
					selector: { datasetId: 'tts-smoke-v1.0' },
					selectedSampleCount: 4,
					selectedSamplesSha256: 'def',
					repeatCount: 1,
					sttJudgePolicy: 'frozen',
					audioJudgePolicy: 'dual',
					status: 'completed',
					invokeConfig: {},
					artifactDir: '/tmp/r3',
					startedAt: '2026-12-15T03:00:00Z',
					completedAt: '2026-12-15T03:01:00Z',
					scoredAt: '2026-12-15T03:01:00Z',
				},
				overall: makeSliceAgg({ runId: 'run_excluded', humanMosMean: null }),
				slices: [],
			},
		]

		const elo = [
			{
				runId: 'run_fish',
				label: 'Fish',
				elo: 1560,
				ci95Low: 1520,
				ci95High: 1600,
				wins: 4,
				losses: 1,
				ties: 0,
				bothBad: 0,
				matches: 5,
			},
		]

		const rows = buildTtsLeaderboardRows(
			runs,
			[makeProvider()],
			elo,
			['run_excluded'],
			defaultTtsLeaderboardFilter(),
			'autoScore',
			'desc',
		)
		expect(rows.map((r) => r.runId)).toEqual(['run_fish', 'run_gemini'])

		const byLatency = buildTtsLeaderboardRows(
			runs,
			[makeProvider()],
			elo,
			[],
			{
				...defaultTtsLeaderboardFilter(),
				includeExcluded: true,
				location: 'local',
				search: 'liufei',
			},
			'ttfaP50',
			'asc',
		)
		expect(byLatency.map((r) => r.runId)).toEqual(['run_fish'])

		for (const key of [
			'humanMos',
			'elo',
			'sttNormMer',
			'audioJudge',
			'snrP10',
			'rtfP50',
			'defectTotal',
		] as const) {
			const sorted = buildTtsLeaderboardRows(
				runs,
				[],
				elo,
				[],
				{ ...defaultTtsLeaderboardFilter(), includeExcluded: true },
				key,
				'desc',
			)
			expect(sorted.length).toBe(3)
		}

		const pareto = buildTtsParetoPoints(rows, 'ttfa', 'auto')
		expect(pareto).toHaveLength(2)
		expect(pareto.find((p) => p.runId === 'run_fish')?.paretoOptimal).toBe(true)
		expect(pareto.find((p) => p.runId === 'run_fish')?.datasetId).toBe('tts-podcast-longform-v1.0')
		expect(pareto.find((p) => p.runId === 'run_fish')?.snrP10Db).toBe(34)
		expect(pareto.find((p) => p.runId === 'run_gemini')?.paretoOptimal).toBe(false)
		expect(buildTtsParetoPoints(rows, 'rtf', 'human').length).toBe(2)
		expect(buildTtsParetoPoints(rows, 'ttfa', 'elo').map((p) => p.runId)).toEqual(['run_fish'])
	})
})

describe('TTS Models, Replay Studio & Live Runs ViewModels', () => {
	test('merges, computes facets, and filters voice catalog accurately', () => {
		const p1 = makeProvider()
		const p2 = makeProvider({
			providerId: 'gemini-tts',
			location: 'cloud',
			configured: false,
			voices: [
				{
					voiceId: 'Kore',
					providerId: 'gemini-tts',
					displayName: 'Kore',
					gender: 'female',
					languages: ['en', 'zh'],
					traits: ['crisp'],
					isCloned: false,
				},
			],
		})
		const liveVoices = {
			'kiwy-fish-s2-pro': [
				...p1.voices,
				{
					voiceId: 'male_host',
					providerId: 'kiwy-fish-s2-pro',
					displayName: 'Male Host',
					gender: 'male' as const,
					languages: ['zh'],
					traits: ['news'],
					isCloned: false,
				},
			],
		}
		const merged = mergeTtsVoiceCatalog([p1, p2], liveVoices)
		expect(merged).toHaveLength(3)

		const facets = computeTtsVoiceFacets(merged)
		expect(facets.providers[0]).toEqual({ id: 'kiwy-fish-s2-pro', count: 2 })
		expect(facets.genders.map((g) => g.id)).toEqual(['female', 'male'])

		expect(filterTtsVoices(merged, defaultTtsVoiceFilter())).toHaveLength(3)
		expect(
			filterTtsVoices(merged, {
				providerId: 'gemini-tts',
				gender: 'all',
				trait: 'all',
				search: '',
			}),
		).toHaveLength(1)
		expect(
			filterTtsVoices(merged, { providerId: 'all', gender: 'male', trait: 'news', search: 'host' }),
		).toHaveLength(1)
		expect(
			filterTtsVoices(merged, { providerId: 'all', gender: 'all', trait: 'all', search: 'nope' }),
		).toEqual([])

		expect(summarizeTtsProviders([p1, p2], merged)).toEqual({
			totalProviders: 2,
			configuredProviders: 1,
			localProviders: 1,
			cloudProviders: 1,
			totalVoices: 3,
		})
	})

	test('projects waveform anomaly markers +-1.5s, filters samples, handles hotkeys, and resolves blind A/B', () => {
		const markers = projectAnomalySpans(
			[
				{ startMs: 0, endMs: 800, durationMs: 800, kind: 'leading_silence', severity: 'warning' },
				{ startMs: 3200, endMs: 4100, durationMs: 900, kind: 'abnormal_pause', severity: 'flag' },
				{ startMs: 6000, endMs: 6400, durationMs: 400, kind: 'timbre_shift', severity: 'warning' },
			],
			10_000,
		)
		expect(markers).toHaveLength(3)
		expect(markers[0]?.tone).toBe('warning')
		expect(markers[0]?.seekStartSec).toBe(0)
		expect(markers[1]?.tone).toBe('danger')
		expect(markers[1]?.seekStartSec).toBe(1.7)
		expect(markers[1]?.seekEndSec).toBe(5.6)
		expect(markers[2]?.tone).toBe('info')
		expect(projectAnomalySpans([], 0)).toEqual([])

		expect(applyRatingHotkey(null, '4')).toBe(4)
		expect(applyRatingHotkey(4, '.')).toBe(4.5)
		expect(applyRatingHotkey(4.5, '.')).toBe(4)
		expect(applyRatingHotkey(5, '.')).toBe(5)
		expect(applyRatingHotkey(3.5, 'ArrowUp')).toBe(4)
		expect(applyRatingHotkey(0, 'ArrowDown')).toBe(0)
		expect(applyRatingHotkey(3, 'x')).toBeNull()

		const detailBase: TtsRunDetailResponse = {
			run: {
				runId: 'run_a',
				datasetId: 'tts-smoke-v1.0',
				providerId: 'mock-tts',
				voiceId: 'mock-clean',
				mode: 'sync',
				selector: { datasetId: 'tts-smoke-v1.0' },
				selectedSampleCount: 2,
				selectedSamplesSha256: 'abc',
				repeatCount: 1,
				sttJudgePolicy: 'frozen',
				audioJudgePolicy: 'dual',
				status: 'completed',
				invokeConfig: {},
				artifactDir: '/tmp/a',
				startedAt: '2026-12-15T00:00:00Z',
				completedAt: '2026-12-15T00:01:00Z',
				scoredAt: '2026-12-15T00:01:00Z',
			},
			slices: [],
			samples: [
				{
					sampleId: 's1',
					text: 'Hello podcast',
					language: 'en',
					slice: 'podcast_clean',
					expectedSpeakers: 1,
					tags: [],
				},
				{
					sampleId: 's2',
					text: 'Noisy clip',
					language: 'zh',
					slice: 'podcast_noisy',
					expectedSpeakers: 1,
					tags: [],
				},
			],
			scores: [
				{
					runId: 'run_a',
					sampleId: 's1',
					repeatIndex: 0,
					callStatus: 'ok',
					errorMessage: null,
					audioRelPath: 'audio/s1__r0.wav',
					sampleRate: 24000,
					audioDurationMs: 2500,
					wallElapsedMs: 120,
					ttfaMs: 120,
					rtf: 0.05,
					engineDecodeMs: 100,
					lufsIntegrated: -18,
					truePeakDbtp: -1,
					intraClipLufsRangeLu: 2,
					noiseFloorDbfs: -68,
					speechRmsDbfs: -20,
					snrDb: 48,
					hfNoiseRatio: 0.02,
					leadingSilenceMs: 50,
					trailingSilenceMs: 60,
					silenceRatio: 0.1,
					maxInternalPauseMs: 300,
					abnormalPauseCount: 0,
					timbreShiftCount: 0,
					maxTimbreJump: 0.1,
					maxPitchJumpSt: 1,
					envFloorJumpDb: 0.5,
					dnsmosSig: null,
					dnsmosBak: null,
					dnsmosOvrl: null,
					utmosScore: null,
					speakerSimRef: null,
					speakerSimIntraMin: null,
					spuriousSpeakerCount: null,
					detectedSpeakerCount: null,
					anomalySpans: [],
					defectFlags: [],
					sttModelUsed: 'whisper',
					sttHypRaw: 'Hello podcast',
					sttHypNormalized: 'hello podcast',
					sttNormMer: 0,
					sttFmtMer: 0,
					sttAlignment: null,
					sttSemanticSeverity: null,
					sttAmbiguous: false,
					audioJudgeBackend: null,
					audioJudgeModel: null,
					audioJudgeOverall: null,
					audioJudgeConsistency: null,
					audioJudge: null,
				},
				{
					runId: 'run_a',
					sampleId: 's2',
					repeatIndex: 0,
					callStatus: 'ok',
					errorMessage: null,
					audioRelPath: 'audio/s2__r0.wav',
					sampleRate: 24000,
					audioDurationMs: 3000,
					wallElapsedMs: 150,
					ttfaMs: 150,
					rtf: 0.05,
					engineDecodeMs: 120,
					lufsIntegrated: -24,
					truePeakDbtp: -2,
					intraClipLufsRangeLu: 4,
					noiseFloorDbfs: -35,
					speechRmsDbfs: -20,
					snrDb: 15,
					hfNoiseRatio: 0.15,
					leadingSilenceMs: 800,
					trailingSilenceMs: 100,
					silenceRatio: 0.3,
					maxInternalPauseMs: 1200,
					abnormalPauseCount: 1,
					timbreShiftCount: 0,
					maxTimbreJump: 0.2,
					maxPitchJumpSt: 2,
					envFloorJumpDb: 3,
					dnsmosSig: null,
					dnsmosBak: null,
					dnsmosOvrl: null,
					utmosScore: null,
					speakerSimRef: null,
					speakerSimIntraMin: null,
					spuriousSpeakerCount: null,
					detectedSpeakerCount: null,
					anomalySpans: [],
					defectFlags: ['noisy_floor', 'abnormal_pause'],
					sttModelUsed: 'qwen3-asr-1.7b',
					sttHypRaw: 'Noisy',
					sttHypNormalized: 'noisy',
					sttNormMer: 0.5,
					sttFmtMer: 0.5,
					sttAlignment: null,
					sttSemanticSeverity: null,
					sttAmbiguous: false,
					audioJudgeBackend: null,
					audioJudgeModel: null,
					audioJudgeOverall: null,
					audioJudgeConsistency: null,
					audioJudge: null,
				},
			],
			humanRatings: [
				{
					runId: 'run_a',
					sampleId: 's1',
					repeatIndex: 0,
					score05: 4.5,
					defectTags: [],
					note: null,
					ratedAt: '2026-12-15T00:05:00Z',
				},
			],
		}

		const byDefects = buildTtsSampleRows(detailBase, defaultTtsSampleFilter())
		expect(byDefects.map((r) => r.sample.sampleId)).toEqual(['s2', 's1'])

		expect(
			buildTtsSampleRows(detailBase, {
				...defaultTtsSampleFilter(),
				onlyDefects: true,
				onlyUnrated: true,
				defectFlag: 'noisy_floor',
				slice: 'podcast_noisy',
				search: 'noisy',
			}).map((r) => r.sample.sampleId),
		).toEqual(['s2'])

		for (const sortBy of ['lufs_drift', 'snr_asc', 'mer_desc', 'human_asc', 'sample_id'] as const) {
			expect(buildTtsSampleRows(detailBase, { ...defaultTtsSampleFilter(), sortBy })).toHaveLength(
				2,
			)
		}

		const detailB: TtsRunDetailResponse = {
			...detailBase,
			run: { ...detailBase.run, runId: 'run_b' },
			scores: detailBase.scores.map((s) => ({ ...s, runId: 'run_b' })),
		}
		const deck = buildBlindAbDeck(detailBase, detailB, 'seed-test')
		expect(deck).toHaveLength(2)
		const item = deck[0]
		if (item) {
			expect(item.leftDurationMs).toBeGreaterThan(0)
			expect(item.rightDurationMs).toBeGreaterThan(0)
			expect(resolveBlindVoteWinner('tie', item.swapped)).toBe('tie')
			expect(resolveBlindVoteWinner('both_bad', item.swapped)).toBe('both_bad')
			expect(resolveBlindVoteWinner('left', false)).toBe('a')
			expect(resolveBlindVoteWinner('left', true)).toBe('b')
			expect(resolveBlindVoteWinner('right', false)).toBe('b')
			expect(resolveBlindVoteWinner('right', true)).toBe('a')
		}
	})

	test('reduces TTS SSE live events and builds sidebar telemetry cleanly', () => {
		let state = initialTtsLiveState()
		state = reduceTtsLiveEvent(state, { type: 'tts_snapshot', activeRun: null })
		expect(state.connected).toBe(true)

		state = reduceTtsLiveEvent(state, {
			type: 'tts_run_started',
			totalTasks: 4,
			run: {
				runId: 'tts_live_1',
				datasetId: 'tts-smoke-v1.0',
				providerId: 'kiwy-fish-s2-pro',
				voiceId: 'liufei',
				mode: 'sync',
				selector: { datasetId: 'tts-smoke-v1.0' },
				selectedSampleCount: 4,
				selectedSamplesSha256: 'abc',
				repeatCount: 1,
				sttJudgePolicy: 'frozen',
				audioJudgePolicy: 'dual',
				status: 'running',
				invokeConfig: {},
				artifactDir: '/tmp',
				startedAt: '2026-12-15T00:00:00Z',
				completedAt: null,
				scoredAt: null,
			},
		})
		expect(state.activeRun?.total).toBe(4)

		state = reduceTtsLiveEvent(state, {
			type: 'tts_sample_progress',
			runId: 'tts_live_1',
			completed: 2,
			total: 4,
			item: {
				sampleId: 's1',
				repeatIndex: 0,
				callStatus: 'ok',
				lufsIntegrated: -18,
				snrDb: 34,
				sttNormMer: 0.02,
				defectFlags: [],
			},
		})
		expect(state.activeRun?.completed).toBe(2)

		const overview: TtsOverviewResponse = {
			datasets: [
				{
					datasetId: 'tts-smoke-v1.0',
					name: 'TTS Smoke',
					version: '1.0',
					relativeDir: 'tts-smoke-v1.0',
					manifestSha256: 'abc',
					sampleCount: 12,
					slices: {},
					languages: { zh: 6, en: 6 },
					createdAt: '2026-12-15T00:00:00Z',
				},
			],
			suiteSources: [],
			providers: [makeProvider()],
			runs: [
				{
					run: {
						runId: 'tts_done_1',
						datasetId: 'tts-smoke-v1.0',
						providerId: 'kiwy-fish-s2-pro',
						voiceId: 'liufei',
						mode: 'sync',
						selector: { datasetId: 'tts-smoke-v1.0' },
						selectedSampleCount: 12,
						selectedSamplesSha256: 'abc',
						repeatCount: 1,
						sttJudgePolicy: 'frozen',
						audioJudgePolicy: 'dual',
						status: 'completed',
						invokeConfig: {},
						artifactDir: '/tmp',
						startedAt: '2026-12-15T00:00:00Z',
						completedAt: '2026-12-15T00:01:00Z',
						scoredAt: '2026-12-15T00:01:00Z',
					},
					overall: makeSliceAgg(),
					slices: [],
				},
			],
			playgroundSessions: [],
			excludedRunIds: [],
			abVotesCount: 3,
			anchors: [],
			activeRun: null,
		}

		const runningTelem = buildTtsSidebarTelemetry(overview, state, 'zh')
		expect(runningTelem.status).toBe('running')
		expect(runningTelem.activeProgressPct).toBe(50)
		expect(runningTelem.recentBars).toHaveLength(1)

		const completedItem = overview.runs[0]
		expect(completedItem).toBeDefined()
		if (!completedItem) return

		state = reduceTtsLiveEvent(state, {
			type: 'tts_run_completed',
			run: completedItem.run,
			overall: completedItem.overall,
		})
		state = reduceTtsLiveEvent(state, {
			type: 'tts_judge_completed',
			runId: 'tts_done_1',
			judgedCount: 12,
			overall: completedItem.overall,
		})
		expect(state.lastCompletedRunId).toBe('tts_done_1')
		expect(state.lastJudgeEvent?.judgedCount).toBe(12)

		const readyTelem = buildTtsSidebarTelemetry(overview, state, 'en')
		expect(readyTelem.status).toBe('ready')
		expect(readyTelem.totalAiReports).toBe(3)

		const emptyTelem = buildTtsSidebarTelemetry(null, initialTtsLiveState(), 'en')
		expect(emptyTelem.status).toBe('setup')
	})
})
