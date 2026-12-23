import type {
	EvalRunRecord,
	ManifestSample,
	ProviderCapabilities,
	RunSummaryItem,
	SliceAggregateRecord,
} from '@speedo/shared'

export function capabilitiesFixture(
	overrides?: Partial<ProviderCapabilities>,
): ProviderCapabilities {
	return {
		supportsBatch: true,
		supportsStreaming: false,
		supportsPartials: false,
		supportsDiarization: false,
		diarization: { mode: 'none' },
		supportsWordTimestamps: false,
		supportsContextualBiasing: false,
		outputsFormattedText: true,
		itnToggleable: false,
		supportsCleanMode: false,
		supportsCodeSwitching: true,
		supportsAutoLid: true,
		supportedSampleRates: [16000],
		...overrides,
	}
}

export function sampleFixture(overrides?: Partial<ManifestSample>): ManifestSample {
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

export function runSummaryFixture(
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
