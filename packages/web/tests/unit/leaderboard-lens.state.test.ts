import { describe, expect, test } from 'bun:test'

import type { DatasetCatalogEntry, ProviderDescriptor, RunSummaryItem } from '@speedo/shared'

import {
	buildModelStandings,
	buildOperatingRegimeMatrix,
} from '../../src/viewmodels/leaderboard-insights.state.ts'
import {
	buildFocusRegimes,
	computeCappedAxisMax,
	isFocusSuite,
	resolveFocusLensOptions,
} from '../../src/viewmodels/leaderboard-lens.state.ts'
import { runSummaryFixture } from './_fixtures.ts'

function mkDataset(
	datasetId: string,
	sampleCount: number,
	extra: Partial<DatasetCatalogEntry> = {},
) {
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
		tiers: {},
		slices: {},
		languages: { en: sampleCount },
		createdAt: '2026-12-11T00:00:00Z',
		...extra,
	} satisfies DatasetCatalogEntry
}

function mkProvider(providerId: string): ProviderDescriptor {
	return {
		providerId,
		displayName: providerId,
		modelName: providerId,
		modelVersion: '1.0',
		adapterKind: 'openai-whisper-http',
		location: 'local',
		configured: true,
		statusNote: 'Ready',
		description: 'test',
		tags: [],
		supportedLanguages: ['en'],
		capabilities: {
			supportsBatch: true,
			supportsStreaming: false,
			supportsPartials: false,
			supportsDiarization: false,
			supportsWordTimestamps: false,
			supportsContextualBiasing: false,
			hotwordMaxTerms: 0,
			hotwordLimitLabel: 'Not Supported',
			hotwordMechanism: 'none',
			outputsFormattedText: true,
			itnToggleable: false,
			supportsCleanMode: false,
			supportsCodeSwitching: true,
			supportsAutoLid: true,
			supportedSampleRates: [16000],
		},
		pricing: { ratePerHourUsd: 0, unitLabel: 'Local', billingModel: 'local_free', notes: '' },
		integration: {
			vendorId: 'custom',
			vendorName: 'Custom',
			family: 'Custom',
			protocol: 'REST',
			authMethod: 'None',
			configGroup: 'localEngine',
			endpointSummary: 'http://127.0.0.1:37070/v1',
		},
	}
}

function mkRun(
	runId: string,
	providerId: string,
	datasetId: string,
	mer: number,
	fe: number | null,
) {
	const item: RunSummaryItem = runSummaryFixture(runId, mer, 30)
	item.run.providerId = providerId
	item.run.datasetId = datasetId
	item.run.mode = 'batch'
	item.run.selectedSampleCount = 80
	if (item.overall) {
		item.overall.normMer = mer
		item.overall.falseEmissionRate = fe
		item.overall.extMetrics = { unifiedMer: mer }
	}
	return item
}

describe('leaderboard focus lens view model', () => {
	const datasets = [
		mkDataset('en-realworld-120-v1.0', 120),
		mkDataset('focus-en-120-v1.0', 120, { description: 'English focus', composedFrom: ['a'] }),
		mkDataset('focus-redline-80-v1.0', 80, { composedFrom: ['b'] }),
		mkDataset('focus-redline-80-v1.1', 80, { composedFrom: ['b'] }),
	]

	test('detects focus suites and resolves latest lens options in fixed order', () => {
		expect(datasets.filter(isFocusSuite).map((d) => d.datasetId)).toEqual([
			'focus-en-120-v1.0',
			'focus-redline-80-v1.0',
			'focus-redline-80-v1.1',
		])
		const options = resolveFocusLensOptions(datasets)
		expect(options.map((o) => [o.id, o.datasetId])).toEqual([
			['en', 'focus-en-120-v1.0'],
			['redline', 'focus-redline-80-v1.1'],
		])
		const regimes = buildFocusRegimes(options, 'zh')
		expect(regimes.map((r) => [r.id, r.shortLabel, r.primaryMetric])).toEqual([
			['focus_en', '英语', 'mer'],
			['focus_redline', '幻觉红线', 'false_emission'],
		])
		expect(regimes[0]?.description).toBe('English focus')
	})

	test('redline regime and standings rank by false emission before MER', () => {
		const providers = [mkProvider('quiet'), mkProvider('chatty')]
		const runs = [
			mkRun('r1', 'quiet', 'focus-redline-80-v1.1', 0.09, 0),
			mkRun('r2', 'chatty', 'focus-redline-80-v1.1', 0.07, 0.9),
		]
		const focus = datasets.filter((d) => d.datasetId === 'focus-redline-80-v1.1')
		const matrix = buildOperatingRegimeMatrix({
			providers,
			datasets: focus,
			runs,
			excludedRunIds: [],
			trackMode: 'batch',
			regimes: buildFocusRegimes(resolveFocusLensOptions(datasets)),
		})
		const quiet = matrix.rows.find((r) => r.providerId === 'quiet')?.cells.focus_redline
		const chatty = matrix.rows.find((r) => r.providerId === 'chatty')?.cells.focus_redline
		expect(quiet?.isBest).toBe(true)
		expect(quiet?.displayValue).toBe('0.0%')
		expect(quiet?.subLabel).toBe('MER 9.0%')
		expect(chatty?.falseEmissionPct).toBe(90)

		const standings = buildModelStandings({
			providers,
			datasets: focus,
			runs,
			excludedRunIds: [],
			trackMode: 'batch',
			rankBy: 'false_emission',
		})
		expect(standings.map((s) => s.providerId)).toEqual(['quiet', 'chatty'])
		const byMer = buildModelStandings({
			providers,
			datasets: focus,
			runs,
			excludedRunIds: [],
			trackMode: 'batch',
		})
		expect(byMer.map((s) => s.providerId)).toEqual(['chatty', 'quiet'])
	})

	test('caps chart axis only when an outlier dwarfs the cohort', () => {
		expect(computeCappedAxisMax([5, 6, 7])).toBeNull()
		expect(computeCappedAxisMax([5, 6, 7, 8, 9])).toBeNull()
		expect(computeCappedAxisMax([5, 6, 7, 8, 9, 10, 11, 12, 13, 340])).toBe(20)
	})
})
