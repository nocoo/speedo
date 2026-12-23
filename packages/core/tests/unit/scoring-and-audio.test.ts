import { describe, expect, test } from 'bun:test'

import type { ManifestSample, SampleScoreRecord, StreamTraceRecord } from '@speedo/shared'

import {
	alignMerUnits,
	analyzeStreamTrace,
	AzureMaiBatchAdapter,
	buildCanonicalPcm16MonoWav,
	buildCompareRunsResponse,
	checkTail3ExactMatch,
	compareRunsClusteredBootstrap,
	countEntityHits,
	detect5GramLooping,
	evaluateComparabilityGuard,
	isAllowedLarkyGatewayUrl,
	normalizeAnyPcmWavTo16kMono,
	normalizeFormatted,
	normalizeSpoken,
	parseRiffPcm16MonoWav,
	quantile,
	tokenizeMerUnits,
} from '../../src/index.ts'

function buildWavWithExtraJunkChunk(pcmSamples: Int16Array, sampleRate = 16000): Uint8Array {
	const junkPayload = new Uint8Array([1, 2, 3, 4, 5, 6]) // 6B body -> 14B chunk
	const dataByteLen = pcmSamples.byteLength
	const totalLen = 12 + 24 + (8 + junkPayload.byteLength) + (8 + dataByteLen)
	const buf = new ArrayBuffer(totalLen)
	const view = new DataView(buf)
	const bytes = new Uint8Array(buf)

	const writeAscii = (off: number, s: string) => {
		for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i)
	}

	writeAscii(0, 'RIFF')
	view.setUint32(4, totalLen - 8, true)
	writeAscii(8, 'WAVE')

	writeAscii(12, 'JUNK')
	view.setUint32(16, junkPayload.byteLength, true)
	bytes.set(junkPayload, 20)

	const fmtOff = 26
	writeAscii(fmtOff, 'fmt ')
	view.setUint32(fmtOff + 4, 16, true)
	view.setUint16(fmtOff + 8, 1, true)
	view.setUint16(fmtOff + 10, 1, true)
	view.setUint32(fmtOff + 12, sampleRate, true)
	view.setUint32(fmtOff + 16, sampleRate * 2, true)
	view.setUint16(fmtOff + 20, 2, true)
	view.setUint16(fmtOff + 22, 16, true)

	const dataOff = fmtOff + 24
	writeAscii(dataOff, 'data')
	view.setUint32(dataOff + 4, dataByteLen, true)
	bytes.set(
		new Uint8Array(pcmSamples.buffer, pcmSamples.byteOffset, pcmSamples.byteLength),
		dataOff + 8,
	)
	return bytes
}

describe('RIFF WAV Parser', () => {
	test('locates fmt and data chunks past non-44B JUNK headers and validates PCM16 mono', () => {
		const pcm = new Int16Array(16000) // 1000ms at 16kHz
		pcm[0] = 1234
		const wav = buildWavWithExtraJunkChunk(pcm, 16000)
		const parsed = parseRiffPcm16MonoWav(wav)
		expect(parsed.sampleRate).toBe(16000)
		expect(parsed.dataOffset).toBeGreaterThan(44)
		expect(parsed.durationMs).toBe(1000)
		expect(parsed.pcmBytes.byteLength).toBe(32000)
	})

	test('rejects unfinalized 0xFFFFFFFF pipe WAV headers', () => {
		const wav = buildWavWithExtraJunkChunk(new Int16Array(1600), 16000)
		const view = new DataView(wav.buffer)
		view.setUint32(16, 0xffffffff, true)
		expect(() => parseRiffPcm16MonoWav(wav)).toThrow(/Malformed or unfinalized/)
	})

	test('rejects invalid magics, short buffers, unsupported channels/rates, and non-PCM resamples', () => {
		expect(() => parseRiffPcm16MonoWav(new Uint8Array(10))).toThrow(/too small/)
		const badMagic = buildCanonicalPcm16MonoWav(new Uint8Array(320), 16000)
		badMagic[0] = 66 // 'B'
		expect(() => parseRiffPcm16MonoWav(badMagic)).toThrow(/Invalid RIFF\/WAVE/)

		const stereo = buildCanonicalPcm16MonoWav(new Uint8Array(320), 16000)
		new DataView(stereo.buffer).setUint16(22, 2, true)
		expect(() => parseRiffPcm16MonoWav(stereo)).toThrow(/channels=2/)

		const wrongFormat = buildCanonicalPcm16MonoWav(new Uint8Array(320), 16000)
		new DataView(wrongFormat.buffer).setUint16(20, 3, true)
		expect(() => parseRiffPcm16MonoWav(wrongFormat)).toThrow(/audioFormat=3/)

		const wrongBits = buildCanonicalPcm16MonoWav(new Uint8Array(320), 16000)
		new DataView(wrongBits.buffer).setUint16(34, 24, true)
		expect(() => parseRiffPcm16MonoWav(wrongBits)).toThrow(/bitsPerSample=24/)

		const wrongRate = buildCanonicalPcm16MonoWav(new Uint8Array(320), 16000)
		new DataView(wrongRate.buffer).setUint32(24, 44100, true)
		expect(() => parseRiffPcm16MonoWav(wrongRate)).toThrow(/sampleRate=44100/)

		// Direct 8kHz mono passthrough in normalizeAnyPcmWavTo16kMono
		const wav8k = buildCanonicalPcm16MonoWav(new Uint8Array(1600), 8000)
		const kept8k = normalizeAnyPcmWavTo16kMono(wav8k)
		expect(kept8k.parsed.sampleRate).toBe(8000)

		expect(() => normalizeAnyPcmWavTo16kMono(new Uint8Array(12))).toThrow(/too small/)
		expect(() => normalizeAnyPcmWavTo16kMono(badMagic)).toThrow(/Unsupported audio format/)
		expect(() => normalizeAnyPcmWavTo16kMono(wrongFormat)).toThrow(/Unsupported WAV header/)
	})
})

describe('Dual-Track Pure-TS Normalizer & MER Aligner', () => {
	test('expands numbers according to surrounding CJK vs Latin context and strips punctuation', () => {
		const zh = normalizeSpoken('本季度营收暴跌40%，留存冲到73.5%！', 'zh')
		expect(zh).toBe('本季度营收暴跌百分之四十留存冲到百分之七十三点五')

		const mixed = normalizeSpoken("We're deploying v2.5 on Cloudflare Workers，耗时12秒。", 'zh-en')
		expect(mixed).toBe('we are deploying v 2.5 on cloudflare workers 耗时十二秒')

		expect(normalizeSpoken('1998年007号在1050万人口和1000200区间为0', 'zh')).toBe(
			'一九九八年零零七号在一千零五十万人口和一零零零二零零区间为零',
		)
		expect(
			normalizeSpoken(
				'In two thousand and forty eight, version zero zero seven served one hundred twenty three thousand four hundred fifty six users in 105 ms.',
				'en',
			),
		).toBe('in 2048 version 007 served 123456 users in 105 ms')
	})

	test('tokenizes CJK per-character and Latin per-word for unified MER', () => {
		const norm = normalizeSpoken('我们在 Cloudflare 部署接口', 'zh-en')
		expect(tokenizeMerUnits(norm, false)).toEqual([
			'我',
			'们',
			'在',
			'cloudflare',
			'部',
			'署',
			'接',
			'口',
		])
		expect(tokenizeMerUnits(normalizeFormatted('Hi, 世界!'), true)).toEqual([
			'Hi',
			',',
			'世',
			'界',
			'!',
		])
	})

	test('computes deterministic edit distance, tail-3 match, entity hits, and 5-gram looping', () => {
		const ref = ['concord', 'returned', 'to', 'its', 'place']
		const hyp = ['concorde', 'returned', 'to', 'its', 'place']
		const aligned = alignMerUnits(ref, hyp)
		expect(aligned.s).toBe(1)
		expect(aligned.d).toBe(0)
		expect(aligned.i).toBe(0)
		expect(aligned.errorRate).toBeCloseTo(0.2, 5)
		expect(checkTail3ExactMatch(aligned.steps, ref.length)).toBe(1)

		const ent = countEntityHits('虚幻引擎五与 N P C 行为树架构', [
			'虚幻引擎五',
			'NPC行为树',
			'育碧',
		])
		expect(ent).toEqual({ total: 3, hits: 2 })

		const looped = Array.from({ length: 4 }, () => [
			'thank',
			'you',
			'for',
			'watching',
			'now',
		]).flat()
		expect(detect5GramLooping(looped)).toBe(true)
		expect(detect5GramLooping(looped.slice(0, 19))).toBe(false)
	})
})

describe('Streaming Anti-Gaming Latency & Normalized Erasure', () => {
	test('distinguishes low WFC from high Stable Latency under partial flicker and repeated tokens', () => {
		const sample: ManifestSample = {
			sampleId: 'stream_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/aa/mock.wav',
				sha256: '00',
				durationMs: 2500,
				sampleRate: 16000,
				speechOnsetMs: 200,
				speechOffsetMs: 1800,
			},
			groundTruth: {
				language: 'zh',
				refFormatted: '我在家不在店。',
				refSpoken: '我在家不在店',
				entities: [],
				isNonSpeechFixture: false,
			},
			wordAlignments: [
				{ unit: '我', startMs: 200, endMs: 350 },
				{ unit: '在', startMs: 350, endMs: 500 },
				{ unit: '家', startMs: 500, endMs: 750 },
				{ unit: '不', startMs: 900, endMs: 1100 },
				{ unit: '在', startMs: 1100, endMs: 1300 },
				{ unit: '店', startMs: 1300, endMs: 1800 },
			],
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'test',
				domain: 'daily',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk1',
				source: 'unit',
				hasWordAlignments: true,
			},
		}

		const records: StreamTraceRecord[] = [
			{
				kind: 'session_open',
				sampleId: 'stream_01',
				t0MonoMs: 1000,
				sampleRate: 16000,
				chunkMs: 100,
			},
			// At 560ms: first partial "我在" -> TTFT = 560 - 200 = 360ms; first '在' WFC = 560 - 500 = 60ms
			{
				kind: 'event_recv',
				seq: 1,
				recvOffsetMs: 560,
				eventType: 'partial',
				isFinal: false,
				cumulativeText: '我在',
				rawPayload: {},
			},
			// At 850ms: model briefly mis-guesses "我再加" (flickering '在' -> '再'), erasing prefix!
			{
				kind: 'event_recv',
				seq: 2,
				recvOffsetMs: 850,
				eventType: 'partial',
				isFinal: false,
				cumulativeText: '我再加',
				rawPayload: {},
			},
			// At 1200ms: corrects back to "我在家，" (locks first '在' and '家' from 1200ms onward)
			{
				kind: 'event_recv',
				seq: 3,
				recvOffsetMs: 1200,
				eventType: 'partial',
				isFinal: false,
				cumulativeText: '我在家，',
				rawPayload: {},
			},
			// At 2050ms: finalizes "我在家不在店。" (locks everything; punctuation ',' was erased in Formatted track)
			{
				kind: 'event_recv',
				seq: 4,
				recvOffsetMs: 2050,
				eventType: 'final',
				isFinal: true,
				cumulativeText: '我在家不在店。',
				rawPayload: {},
			},
		]

		const m = analyzeStreamTrace(sample, records, true)
		expect(m.ttftMs).toBe(360)
		expect(m.prematureCutoff).toBe(0)
		expect(m.endpointLatencyMs).toBe(250) // 2050 - 1800

		const firstZai = m.wordTimings[1]
		expect(firstZai?.unit).toBe('在')
		expect(firstZai?.wfcMs).toBe(60) // 560 - 500
		expect(firstZai?.stableLatencyMs).toBe(700) // 1200 - 500 (because 850ms broke prefix!)

		expect((m.neFormatted ?? 0) > (m.neNormalized ?? 0)).toBe(true)
	})

	test('handles empty streams, premature cutoffs, and quantile edge cases', () => {
		const sample: ManifestSample = {
			sampleId: 'cut_01',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/aa/mock.wav',
				sha256: '00',
				durationMs: 2500,
				sampleRate: 16000,
				speechOnsetMs: 200,
				speechOffsetMs: 2000,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Hello world.',
				refSpoken: 'hello world',
				entities: [],
				isNonSpeechFixture: false,
			},
			wordAlignments: [{ unit: 'hello', startMs: 200, endMs: 500 }],
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'test',
				domain: 'daily',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk1',
				source: 'unit',
				hasWordAlignments: true,
			},
		}

		const emptyMetrics = analyzeStreamTrace(sample, [], true)
		expect(emptyMetrics.finalText).toBe('')
		expect(emptyMetrics.ttftMs).toBeNull()

		const cutoffMetrics = analyzeStreamTrace(
			sample,
			[
				{
					kind: 'event_recv',
					seq: 1,
					recvOffsetMs: 1200,
					eventType: 'final',
					isFinal: true,
					cumulativeText: 'hello world',
					rawPayload: {},
				},
			],
			false,
		)
		expect(cutoffMetrics.prematureCutoff).toBe(1)
		expect(cutoffMetrics.neNormalized).toBe(0)
		expect(quantile([], 0.5)).toBeNull()
		expect(quantile([42], 0.5)).toBe(42)
	})
})

describe('Clustered Paired Bootstrap & Azure MAI Adapter Contract', () => {
	test('produces deterministic speaker-clustered 95% confidence intervals', () => {
		const samples = new Map<string, ManifestSample>()
		const base: SampleScoreRecord[] = []
		const cand: SampleScoreRecord[] = []

		for (let k = 1; k <= 12; k++) {
			const sid = `s_${k}`
			samples.set(sid, {
				sampleId: sid,
				tier: 'tier1_golden',
				audio: {
					relativePath: 'a.wav',
					sha256: '0',
					durationMs: 3000,
					sampleRate: 16000,
					speechOnsetMs: 0,
					speechOffsetMs: 3000,
				},
				groundTruth: {
					language: 'en',
					refFormatted: 'a',
					refSpoken: 'a',
					entities: [],
					isNonSpeechFixture: false,
				},
				wordAlignments: [],
				tags: {
					slice: 's',
					subslice: 'ss',
					domain: 'd',
					acoustic: 'a',
					phenomena: [],
					speakerId: `spk_${(k % 6) + 1}`,
					source: 't',
					hasWordAlignments: false,
				},
			})
			base.push({
				normS: 3,
				normD: 1,
				normI: 0,
				normN: 20,
				sampleId: sid,
				callStatus: 'ok',
			} as SampleScoreRecord)
			cand.push({
				normS: 1,
				normD: 0,
				normI: 0,
				normN: 20,
				sampleId: sid,
				callStatus: 'ok',
			} as SampleScoreRecord)
		}

		const r1 = compareRunsClusteredBootstrap({
			baselineRunId: 'runA',
			candidateRunId: 'runB',
			baselineScores: base,
			candidateScores: cand,
			samplesById: samples,
		})
		const r2 = compareRunsClusteredBootstrap({
			baselineRunId: 'runA',
			candidateRunId: 'runB',
			baselineScores: base,
			candidateScores: cand,
			samplesById: samples,
		})
		expect(r1).toEqual(r2)
		expect(r1.verdict).toBe('statistically_better')
		expect(r1.ci95High).toBeLessThan(0)
	})

	test('validates Larky MAI gateway URL, omits multi-locales & maxSpeakers, and sends api-key header', async () => {
		expect(isAllowedLarkyGatewayUrl('https://larky.example.com/mai')).toBe(true)
		expect(isAllowedLarkyGatewayUrl('http://127.0.0.1:37071/mai')).toBe(true)
		expect(isAllowedLarkyGatewayUrl('http://169.254.169.254/latest')).toBe(false)
		expect(isAllowedLarkyGatewayUrl('http://remote.example.com/mai')).toBe(false)

		let capturedDefinition: unknown = null
		let capturedApiKey = ''
		let capturedUrl = ''
		const adapter = new AzureMaiBatchAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_unit_secret',
			fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
				capturedUrl = String(input)
				const headers = init?.headers as Record<string, string>
				capturedApiKey = headers['api-key'] ?? ''
				const fd = init?.body as FormData
				capturedDefinition = JSON.parse(String(fd.get('definition')))
				return new Response(
					JSON.stringify({
						durationMilliseconds: 2000,
						combinedPhrases: [{ text: 'Hello MAI 2.5!' }],
						phrases: [
							{
								speaker: 0,
								offsetMilliseconds: 100,
								durationMilliseconds: 1500,
								text: 'Hello MAI 2.5!',
							},
						],
					}),
					{
						status: 200,
						headers: { 'ms-azure-ai-mai-model': 'mai-transcribe-2.5' },
					},
				)
			}) as unknown as typeof globalThis.fetch,
		})

		expect(adapter.capabilities.supportsStreaming).toBe(false)
		expect(adapter.capabilities.supportsWordTimestamps).toBe(false)

		const wav = buildWavWithExtraJunkChunk(new Int16Array(1600), 16000)
		const ac = new AbortController()
		const out1 = await adapter.transcribeBatch(
			wav,
			{ sampleId: 's1', durationMs: 100, sampleRate: 16000 },
			{ hotwords: ['Speedo', 'Basalt'] },
			ac.signal,
		)
		expect(capturedUrl).toBe(
			'https://larky.example.com/mai/speechtotext/transcriptions:transcribe?api-version=2025-10-15',
		)
		expect(capturedDefinition).toEqual({
			enhancedMode: { enabled: true, model: 'MAI-Transcribe-2.5' },
			diarization: { enabled: true },
			phraseList: { phrases: ['Speedo', 'Basalt'] },
		})

		await adapter.transcribeBatch(
			wav,
			{ sampleId: 's2', durationMs: 100, sampleRate: 16000 },
			{ language: 'zh' },
			ac.signal,
		)

		expect(capturedApiKey).toBe('lky_unit_secret')
		expect(out1.text).toBe('Hello MAI 2.5!')
		expect(capturedDefinition).toEqual({
			enhancedMode: { enabled: true, model: 'MAI-Transcribe-2.5' },
			diarization: { enabled: true },
			locales: ['zh-CN'],
		})

		await adapter.transcribeBatch(
			wav,
			{ sampleId: 's2b', durationMs: 100, sampleRate: 16000 },
			{ transcribeStyle: 'clean' },
			ac.signal,
		)
		expect(capturedDefinition).toEqual({
			enhancedMode: {
				enabled: true,
				model: 'MAI-Transcribe-2.5',
				modelOptions: { transcribeStyle: 'clean' },
			},
			diarization: { enabled: true },
		})

		await adapter.warmup(wav, {})

		const badAdapter = new AzureMaiBatchAdapter({
			baseUrl: 'http://bad.example.com/mai',
			apiKey: 'lky_unit_secret',
		})
		await expect(
			badAdapter.transcribeBatch(
				wav,
				{ sampleId: 's3', durationMs: 100, sampleRate: 16000 },
				{},
				ac.signal,
			),
		).rejects.toThrow(/Invalid or unconfigured Larky MAI gateway URL/)
	})

	test('evaluates comparability guards, disclosures, and paired compare responses', () => {
		const baseRun = {
			runId: 'run_base',
			datasetId: 'ds_1',
			providerId: 'mock',
			mode: 'batch' as const,
			selector: { datasetId: 'ds_1' },
			selectedSampleCount: 4,
			selectedSamplesSha256: 'sha_match',
			status: 'completed' as const,
			configFingerprint: 'fp1',
			invokeConfig: { hotwords: ['Alpha'], enableItn: true },
			normalizerVersion: 'norm-ts-v1.0.0',
			envSnapshot: {},
			batchWallMs: 100,
			traceDir: '/tmp',
			startedAt: '2026-12-08T00:00:00Z',
			completedAt: '2026-12-08T00:01:00Z',
			scoredAt: '2026-12-08T00:01:00Z',
		}
		const mismatchedGuard = evaluateComparabilityGuard({
			baseline: baseRun,
			candidate: {
				...baseRun,
				runId: 'run_bad',
				datasetId: 'ds_2',
				selectedSamplesSha256: 'sha_other',
				normalizerVersion: 'v0',
			},
		})
		expect(mismatchedGuard.comparable).toBe(false)
		expect(mismatchedGuard.hardBlocks.length).toBe(3)

		const blocked = buildCompareRunsResponse({
			baseline: baseRun,
			candidate: { ...baseRun, datasetId: 'ds_2' },
			baselineScores: [],
			candidateScores: [],
			samples: [],
			metric: 'norm',
		})
		expect(blocked.guard.comparable).toBe(false)
		expect(blocked.overall).toBeNull()

		const samples: ManifestSample[] = []
		const baseScores: SampleScoreRecord[] = []
		const candScores: SampleScoreRecord[] = []
		for (let i = 1; i <= 6; i++) {
			const sampleId = `cmp_${i}`
			samples.push({
				sampleId,
				tier: 'tier0_smoke',
				audio: {
					relativePath: 'a.wav',
					sha256: '0',
					durationMs: 1000,
					sampleRate: 16000,
					speechOnsetMs: 0,
					speechOffsetMs: 900,
				},
				groundTruth: {
					language: 'en',
					refFormatted: 'Hello Speedo world.',
					refSpoken: 'hello speedo world',
					entities: ['Speedo'],
					isNonSpeechFixture: false,
				},
				wordAlignments: [],
				tags: {
					slice: i <= 3 ? 'en_mfa_latency' : 'entity_and_itn',
					subslice: 'sub',
					domain: 'd',
					acoustic: 'clean',
					phenomena: [],
					speakerId: `spk_${i}`,
					source: 'unit',
					hasWordAlignments: false,
				},
			})
			const baseRow: (typeof baseScores)[number] = {
				runId: 'run_base',
				sampleId,
				callStatus: 'ok',
				errorMessage: null,
				hypRaw: 'Hello Speedo world.',
				hypNormalized: 'hello speedo world',
				normAlignment: [],
				fmtAlignment: [],
				normS: i <= 4 ? 2 : 0,
				normD: 0,
				normI: 0,
				normN: 10,
				normErrorRate: i <= 4 ? 0.2 : 0,
				fmtS: i <= 4 ? 2 : 1,
				fmtD: 0,
				fmtI: 0,
				fmtN: 10,
				fmtErrorRate: i <= 4 ? 0.2 : 0.1,
				entityTotal: 1,
				entityHits: 1,
				tail3ExactMatch: 1,
				falseEmission: 0,
				hasLooping: 0,
				wallElapsedMs: 50,
				engineDecodeMs: 20,
				ttftMs: null,
				wfcMedianMs: null,
				stableLatencyMedianMs: null,
				endpointLatencyMs: null,
				prematureCutoff: 0,
				neFormatted: null,
				neNormalized: null,
				wordTimings: [],
			}
			baseScores.push(baseRow)
			candScores.push({
				...baseRow,
				runId: 'run_cand',
				normS: i <= 4 ? 0 : 1,
				normErrorRate: i <= 4 ? 0 : 0.1,
				fmtS: i <= 4 ? 0 : 1,
				fmtErrorRate: i <= 4 ? 0 : 0.1,
			})
		}

		const okCompare = buildCompareRunsResponse({
			baseline: baseRun,
			candidate: {
				...baseRun,
				runId: 'run_cand',
				mode: 'streaming',
				invokeConfig: { hotwords: ['Beta'], enableItn: false, transcribeStyle: 'clean' },
			},
			baselineScores: baseScores,
			candidateScores: candScores,
			samples,
			metric: 'fmt',
			baselineCapabilities: {
				supportsBatch: true,
				supportsStreaming: false,
				supportsPartials: false,
				supportsDiarization: false,
				supportsWordTimestamps: false,
				supportsContextualBiasing: true,
				outputsFormattedText: true,
				itnToggleable: false,
				supportsCleanMode: false,
				supportsCodeSwitching: true,
				supportsAutoLid: true,
				supportedSampleRates: [16000],
			},
			candidateCapabilities: {
				supportsBatch: false,
				supportsStreaming: true,
				supportsPartials: true,
				supportsDiarization: false,
				supportsWordTimestamps: false,
				supportsContextualBiasing: false,
				outputsFormattedText: false,
				itnToggleable: false,
				supportsCleanMode: false,
				supportsCodeSwitching: true,
				supportsAutoLid: true,
				supportedSampleRates: [16000],
			},
		})
		expect(okCompare.guard.comparable).toBe(true)
		expect(okCompare.guard.disclosures.length).toBe(5)
		expect(okCompare.guard.disclosures.some((d) => d.includes('Transcribe style'))).toBe(true)
		expect(okCompare.summary).toEqual({ wins: 4, ties: 2, losses: 0 })
		expect(okCompare.bySlice.length).toBe(2)
	})
})
