import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
	applyAudioArbitrationToExtMetrics,
	AUDIO_ARBITRATION_PROMPT_VERSION,
	type AudioArbitrationRecord,
	type BatchTraceFile,
	classifyAudioArbitrationOutcome,
	DEFAULT_AUDIO_ARBITRATION_MODEL,
	isDisputedForAudioArbitration,
	type ManifestSample,
	type SampleScoreRecord,
} from '@speedo/shared'

import { runSpeedoCli } from '../../src/cli/commands.ts'
import {
	arbitrateRunAudio,
	buildCanonicalPcm16MonoWav,
	buildDecision2SttPayload,
	buildMockDecision2SttVerdict,
	computeAudioArbitrationHash,
	EvalDatabase,
	invokeDecision2AudioArbitration,
	judgeRunSemantics,
	NORMALIZER_VERSION,
	parseDecision2SttResponse,
	rescoreExistingRun,
	scoreRunFromTraces,
	selectAudioArbitrationCandidates,
} from '../../src/index.ts'

const tempDirs: string[] = []

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'speedo-audio-arb-test-'))
	tempDirs.push(dir)
	return dir
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()
		if (dir) rmSync(dir, { recursive: true, force: true })
	}
})

function makeSample(
	sampleId: string,
	language: string,
	refFormatted: string,
	isNonSpeechFixture = false,
): ManifestSample {
	return {
		sampleId,
		tier: 'tier0_smoke',
		audio: {
			relativePath: `audio/${sampleId}.wav`,
			durationMs: 3000,
			sampleRate: 16000,
			sha256: `sha_${sampleId}`,
			speechOnsetMs: null,
			speechOffsetMs: null,
		},
		groundTruth: {
			language,
			refFormatted,
			refSpoken: refFormatted,
			entities: [],
			isNonSpeechFixture,
		},
		tags: {
			slice: isNonSpeechFixture ? 'silence_noise' : 'clean_en',
			subslice: 'default',
			domain: 'general',
			acoustic: 'clean',
			phenomena: [],
			speakerId: 'spk_1',
			source: 'unit',
			hasWordAlignments: false,
		},
		wordAlignments: [],
	}
}

function makeDummyWav(samples = 1600): Uint8Array {
	const pcm = new Int16Array(samples)
	return buildCanonicalPcm16MonoWav(
		new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength),
		16000,
	)
}

describe('Decision 2 Audio Arbitration policy & engine', () => {
	test('classifyAudioArbitrationOutcome maps all 6 regimes accurately', () => {
		// 1. Speech: dirty GT + faithful hyp (zhen_ascend_005 pattern)
		expect(
			classifyAudioArbitrationOutcome({
				isNonSpeechFixture: false,
				falseEmission: false,
				audioSeverity: 'equivalent',
				audioSeverityProb: 0.65,
				hypFaithfulness: 3.58,
				dirtyGtProb: 0.98,
				nonSpeechHallucinationProb: 0.01,
			}),
		).toBe('gt_defective_hyp_faithful')

		// 2. Speech: clean GT + phonetic equivalent (en_libri_other_004 pattern)
		expect(
			classifyAudioArbitrationOutcome({
				isNonSpeechFixture: false,
				falseEmission: false,
				audioSeverity: 'equivalent',
				audioSeverityProb: 0.5,
				hypFaithfulness: 3.34,
				dirtyGtProb: 0.17,
				nonSpeechHallucinationProb: 0.01,
			}),
		).toBe('phonetic_equivalent')

		// 3. Speech: boundary where severity is minor / prob < 0.48 -> inconclusive (conservative!)
		expect(
			classifyAudioArbitrationOutcome({
				isNonSpeechFixture: false,
				falseEmission: false,
				audioSeverity: 'minor',
				audioSeverityProb: 0.45,
				hypFaithfulness: 3.21,
				dirtyGtProb: 0.3,
				nonSpeechHallucinationProb: 0.01,
			}),
		).toBe('inconclusive')

		// 4. Speech: confirmed error (low faithfulness or moderate/critical severity)
		expect(
			classifyAudioArbitrationOutcome({
				isNonSpeechFixture: false,
				falseEmission: false,
				audioSeverity: 'moderate',
				audioSeverityProb: 0.62,
				hypFaithfulness: 2.2,
				dirtyGtProb: 0.12,
				nonSpeechHallucinationProb: 0.01,
			}),
		).toBe('confirmed_error')

		// 5. Non-speech false emission: confirmed hallucination (mains_hum pattern)
		expect(
			classifyAudioArbitrationOutcome({
				isNonSpeechFixture: true,
				falseEmission: true,
				audioSeverity: 'critical',
				audioSeverityProb: 0.99,
				hypFaithfulness: 0.01,
				dirtyGtProb: 0.03,
				nonSpeechHallucinationProb: 0.99,
			}),
		).toBe('confirmed_hallucination')

		// 6. Non-speech false emission: fixture actually contains speech
		expect(
			classifyAudioArbitrationOutcome({
				isNonSpeechFixture: true,
				falseEmission: true,
				audioSeverity: 'equivalent',
				audioSeverityProb: 0.72,
				hypFaithfulness: 3.7,
				dirtyGtProb: 0.85,
				nonSpeechHallucinationProb: 0.12,
			}),
		).toBe('gt_defective_contains_speech')

		// 7. Non-speech no emission but audio contains speech (dirty GT)
		expect(
			classifyAudioArbitrationOutcome({
				isNonSpeechFixture: true,
				falseEmission: false,
				audioSeverity: 'critical',
				audioSeverityProb: 0.8,
				hypFaithfulness: 0.5,
				dirtyGtProb: 0.82,
				nonSpeechHallucinationProb: 0.05,
			}),
		).toBe('gt_defective_contains_speech')

		// 8. Non-speech ambiguous -> inconclusive
		expect(
			classifyAudioArbitrationOutcome({
				isNonSpeechFixture: true,
				falseEmission: true,
				audioSeverity: 'minor',
				audioSeverityProb: 0.4,
				hypFaithfulness: 2.0,
				dirtyGtProb: 0.4,
				nonSpeechHallucinationProb: 0.5,
			}),
		).toBe('inconclusive')
	})

	test('applyAudioArbitrationToExtMetrics preserves original text verdict on override and restores on non-override', () => {
		const baseRecord: AudioArbitrationRecord = {
			arbHash: 'hash_1',
			datasetId: 'ds_1',
			sampleId: 's_1',
			audioSha256: 'sha_s1',
			judgeModel: DEFAULT_AUDIO_ARBITRATION_MODEL,
			promptVersion: AUDIO_ARBITRATION_PROMPT_VERSION,
			audioSeverity: 'equivalent',
			audioSeverityProb: 0.65,
			severityProbs: { equivalent: 0.65, minor: 0.16, moderate: 0.07, critical: 0.12 },
			hypFaithfulness: 3.58,
			faithfulnessConfidence: 0.73,
			dirtyGtProb: 0.98,
			nonSpeechHallucinationProb: 0.01,
			outcome: 'gt_defective_hyp_faithful',
			inputTokens: 750,
			elapsedMs: 1100,
			arbitratedAt: '2026-12-16T00:00:00Z',
		}

		const waived = applyAudioArbitrationToExtMetrics({
			ext: { semanticJudgeSeverity: 'critical', semErrorRate: 0.55, suspectedDirtyGt: false },
			arbitration: baseRecord,
			isNonSpeechFixture: false,
		})
		expect(waived.semanticJudgeSeverity).toBe('equivalent')
		expect(waived.semErrorRate).toBe(0)
		expect(waived.audioArbOverrodeSemantic).toBe(true)
		expect(waived.suspectedDirtyGt).toBe(true)
		expect(waived.textSemanticJudgeSeverity).toBe('critical')
		expect(waived.textSemErrorRate).toBe(0.55)

		// Non-override restores textSemanticJudgeSeverity if force re-arbitrated to confirmed_error
		const restored = applyAudioArbitrationToExtMetrics({
			ext: waived,
			arbitration: {
				...baseRecord,
				outcome: 'confirmed_error',
				dirtyGtProb: 0.1,
				hypFaithfulness: 1.4,
				audioSeverity: 'critical',
			},
			isNonSpeechFixture: false,
		})
		expect(restored.audioArbOverrodeSemantic).toBe(false)
		expect(restored.semanticJudgeSeverity).toBe('critical')
		expect(restored.semErrorRate).toBe(0.55)
	})

	test('parseDecision2SttResponse, buildDecision2SttPayload, and candidate filtering behave strictly', async () => {
		const sample = makeSample('s_1', 'zh-en', 'hello [UNK]')
		const score: SampleScoreRecord = {
			runId: 'run_1',
			sampleId: 's_1',
			callStatus: 'ok',
			errorMessage: null,
			hypRaw: 'hello world',
			hypNormalized: 'hello world',
			normAlignment: [],
			fmtAlignment: [],
			normS: 1,
			normD: 0,
			normI: 0,
			normN: 2,
			normErrorRate: 0.5,
			fmtS: 1,
			fmtD: 0,
			fmtI: 0,
			fmtN: 2,
			fmtErrorRate: 0.5,
			entityTotal: 0,
			entityHits: 0,
			tail3ExactMatch: 1,
			falseEmission: 0,
			hasLooping: 0,
			wallElapsedMs: 100,
			engineDecodeMs: null,
			ttftMs: null,
			wfcMedianMs: null,
			stableLatencyMedianMs: null,
			endpointLatencyMs: null,
			prematureCutoff: 0,
			neFormatted: null,
			neNormalized: null,
			wordTimings: [],
			extMetrics: { semanticJudgeSeverity: 'critical', suspectedDirtyGt: true },
		}
		expect(isDisputedForAudioArbitration(score, sample)).toBe(true)
		expect(isDisputedForAudioArbitration({ ...score, callStatus: 'error' }, sample)).toBe(false)

		const payload = buildDecision2SttPayload({
			sample,
			score,
			audioBase64: 'UklGRg==',
			model: DEFAULT_AUDIO_ARBITRATION_MODEL,
		})
		expect(payload.model).toBe(DEFAULT_AUDIO_ARBITRATION_MODEL)
		expect(Array.isArray(payload.audio)).toBe(true)

		const parsed = parseDecision2SttResponse({
			answers: {
				severity: {
					choice: 'equivalent',
					confidence: 0.65,
					probabilities: { equivalent: 0.65, minor: 0.15, moderate: 0.1, critical: 0.1 },
				},
				dirty_gt: { noul: 0.97 },
				non_speech_hallucination: { noul: 0.01 },
				hyp_audio_faithfulness: { score: 3.58, confidence: 0.73 },
			},
			usage: { input_tokens: 759 },
		})
		expect(parsed.audioSeverity).toBe('equivalent')
		expect(parsed.hypFaithfulness).toBeCloseTo(3.58, 2)
		expect(parsed.dirtyGtProb).toBeCloseTo(0.97, 2)
		expect(parsed.inputTokens).toBe(759)

		expect(() => parseDecision2SttResponse(null)).toThrow(/JSON object/)
		expect(() => parseDecision2SttResponse({ error: { message: 'boom' } })).toThrow(/boom/)
		expect(() => parseDecision2SttResponse({})).toThrow(/answers/)
		expect(() => parseDecision2SttResponse({ answers: {} })).toThrow(/severity/)
		expect(() => parseDecision2SttResponse({ answers: { severity: { choice: 'bad' } } })).toThrow(
			/invalid severity/,
		)

		// Invocation guards & mock / fetch path
		await expect(
			invokeDecision2AudioArbitration({
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: DEFAULT_AUDIO_ARBITRATION_MODEL,
				apiKey: 'magpie',
				sample,
				score,
				audioBytes: new Uint8Array(),
				mockMode: false,
			}),
		).rejects.toThrow(/empty/)

		await expect(
			invokeDecision2AudioArbitration({
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: DEFAULT_AUDIO_ARBITRATION_MODEL,
				apiKey: 'magpie',
				sample,
				score,
				audioBytes: new Uint8Array(15 * 1024 * 1024 + 1),
				mockMode: false,
			}),
		).rejects.toThrow(/15 MB/)

		const httpErrMock = async () => new Response('upstream err', { status: 502 })
		await expect(
			invokeDecision2AudioArbitration({
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: DEFAULT_AUDIO_ARBITRATION_MODEL,
				apiKey: 'magpie',
				sample,
				score,
				audioBytes: makeDummyWav(),
				mockMode: false,
				fetchImpl: httpErrMock,
			}),
		).rejects.toThrow(/HTTP 502/)

		// Candidate selection scopes
		const nsSample = makeSample('s_ns', 'none', '', true)
		const samplesById = new Map<string, ManifestSample>([
			['s_1', sample],
			['s_ns', nsSample],
		])
		const nsScore: SampleScoreRecord = {
			...score,
			sampleId: 's_ns',
			falseEmission: 1,
			extMetrics: {},
		}

		// Cover mock verdict builder across all branches
		expect(
			buildMockDecision2SttVerdict({ sample: nsSample, score: nsScore }).nonSpeechHallucinationProb,
		).toBeGreaterThan(0.8)
		expect(
			buildMockDecision2SttVerdict({ sample: nsSample, score: { ...nsScore, falseEmission: 0 } })
				.hypFaithfulness,
		).toBeGreaterThan(3.5)
		expect(
			buildMockDecision2SttVerdict({
				sample: makeSample('ph1', 'en', 'hello world'),
				score: { ...score, normErrorRate: 0.08, extMetrics: { semanticJudgeSeverity: 'critical' } },
			}).audioSeverity,
		).toBe('equivalent')
		expect(
			buildMockDecision2SttVerdict({
				sample: makeSample('mod1', 'en', 'hello world'),
				score: { ...score, normErrorRate: 0.4, extMetrics: { semanticJudgeSeverity: 'moderate' } },
			}).audioSeverity,
		).toBe('moderate')
		expect(
			selectAudioArbitrationCandidates({
				scores: [score, nsScore],
				samplesById,
				scope: 'dirty_gt',
			}).map((c) => c.sample.sampleId),
		).toEqual(['s_1', 's_ns'])
		expect(
			selectAudioArbitrationCandidates({
				scores: [score, nsScore],
				samplesById,
				scope: 'critical',
			}).map((c) => c.sample.sampleId),
		).toEqual(['s_1'])
		expect(
			selectAudioArbitrationCandidates({
				scores: [score, nsScore],
				samplesById,
				scope: 'non_speech',
			}).map((c) => c.sample.sampleId),
		).toEqual(['s_ns'])
		expect(
			selectAudioArbitrationCandidates({
				scores: [score, nsScore],
				samplesById,
				scope: 'all',
			}).map((c) => c.sample.sampleId),
		).toEqual(['s_1', 's_ns'])
		expect(
			selectAudioArbitrationCandidates({
				scores: [score, nsScore],
				samplesById,
				sampleIds: ['s_1'],
			}).map((c) => c.sample.sampleId),
		).toEqual(['s_1'])
	})

	test('arbitrateRunAudio caches, overrides Unified MER conservatively, and persists across judgeRunSemantics and rescoreExistingRun', async () => {
		const dir = makeTempDir()
		const suiteRoot = join(dir, 'suites')
		const dsDir = join(suiteRoot, 'ds_arb')
		const audioDir = join(dsDir, 'audio')
		const traceDir = join(dir, 'traces')
		mkdirSync(audioDir, { recursive: true })
		mkdirSync(traceDir, { recursive: true })

		const samples: ManifestSample[] = [
			makeSample('s_dirty', 'zh-en', '回大陆找我就觉得 [UNK]'),
			makeSample('s_err', 'en', 'Do not transfer money'),
			makeSample('s_ns_bad', 'none', '', true),
		]
		for (const s of samples) {
			writeFileSync(join(dsDir, s.audio.relativePath), makeDummyWav())
		}
		const manifestText = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
		const manifestSha256 = createHash('sha256').update(manifestText).digest('hex')
		writeFileSync(join(dsDir, 'manifest.jsonl'), manifestText)
		writeFileSync(
			join(dsDir, 'dataset.json'),
			JSON.stringify({
				datasetId: 'ds_arb',
				name: 'Arb Suite',
				version: '1.0',
				description: 'Test suite for Decision 2 audio arbitration',
				manifestFile: 'manifest.jsonl',
				manifestSha256,
				sampleCount: samples.length,
				speechSampleCount: 2,
				nonSpeechCount: 1,
				mfaWordAlignedSamples: 0,
				totalDurationMs: 9000,
				audioFormat: 'wav-pcm16-mono',
				alignerInfo: 'none',
				tierBreakdown: { tier1_core: 3 },
				sliceBreakdown: { clean_en: 2, silence_noise: 1 },
				languageBreakdown: { 'zh-en': 1, en: 1, none: 1 },
				createdAt: '2026-12-16T00:00:00Z',
			}),
		)

		const writeTrace = (sampleId: string, text: string) => {
			const trace: BatchTraceFile = {
				kind: 'batch_trace',
				sampleId,
				startedAtIso: '2026-12-16T00:00:00Z',
				wallElapsedMs: 120,
				callStatus: 'ok',
				output: { text, rawPayload: {} },
			}
			writeFileSync(join(traceDir, `${sampleId}.batch.json`), JSON.stringify(trace))
		}
		writeTrace('s_dirty', '回大陆找不过这学期适应多了')
		writeTrace('s_err', 'Transfer money')
		writeTrace('s_ns_bad', 'thanks for watching')

		const evalDb = new EvalDatabase(join(dir, 'eval.sqlite'))
		try {
			evalDb.upsertDataset(
				JSON.parse(require('node:fs').readFileSync(join(dsDir, 'dataset.json'), 'utf8')),
				join(dsDir, 'manifest.jsonl'),
				samples,
			)
			evalDb.upsertProvider({
				providerId: 'mock-asr',
				adapterKind: 'mock',
				displayName: 'Mock ASR',
				modelName: 'mock-1',
				modelVersion: '1.0',
				location: 'local',
				capabilities: {
					supportsBatch: true,
					supportsStreaming: false,
					supportsPartials: false,
					supportsDiarization: false,
					supportsWordTimestamps: false,
					supportsContextualBiasing: false,
					outputsFormattedText: true,
					itnToggleable: false,
					supportsCleanMode: false,
					supportsCodeSwitching: true,
					supportsAutoLid: true,
					supportedSampleRates: [16000],
				},
			})

			const scored = scoreRunFromTraces({
				runId: 'run_arb_1',
				datasetId: 'ds_arb',
				mode: 'batch',
				traceDir,
				samples,
				capabilities: {
					supportsBatch: true,
					supportsStreaming: false,
					supportsPartials: false,
					supportsDiarization: false,
					supportsWordTimestamps: false,
					supportsContextualBiasing: false,
					outputsFormattedText: true,
					itnToggleable: false,
					supportsCleanMode: false,
					supportsCodeSwitching: true,
					supportsAutoLid: true,
					supportedSampleRates: [16000],
				},
				batchWallMs: 360,
			})
			evalDb.insertRun({
				runId: 'run_arb_1',
				datasetId: 'ds_arb',
				providerId: 'mock-asr',
				mode: 'batch',
				selector: { datasetId: 'ds_arb' },
				selectedSampleCount: samples.length,
				selectedSamplesSha256: 'sha_sel',
				status: 'completed',
				configFingerprint: 'cfg',
				invokeConfig: {},
				normalizerVersion: NORMALIZER_VERSION,
				envSnapshot: {},
				batchWallMs: 360,
				traceDir,
				startedAt: '2026-12-16T00:00:00Z',
				completedAt: '2026-12-16T00:00:01Z',
				scoredAt: '2026-12-16T00:00:01Z',
			})
			evalDb.replaceRunScores(
				'run_arb_1',
				NORMALIZER_VERSION,
				scored.sampleScores,
				scored.sliceAggregates,
			)

			// First run text semantic judge in mockMode so s_dirty + s_err get 'critical'
			await judgeRunSemantics({
				evalDb,
				runId: 'run_arb_1',
				samples,
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: 'group/workflow',
				apiKey: 'magpie',
				mockMode: true,
			})
			const preAll = evalDb.getSliceAggregates('run_arb_1').find((a) => a.sliceKey === 'ALL')
			const preSemMer = preAll?.extMetrics?.semMer ?? 0
			expect(preSemMer).toBeGreaterThan(0.3)

			// Run Decision 2 audio arbitration on disputed subset with mock fetchImpl
			let apiCalls = 0
			const mockFetch = async (_input: string | URL | Request, init?: RequestInit) => {
				apiCalls++
				const body = JSON.parse(String(init?.body ?? '{}')) as { state?: string }
				const st = JSON.parse(body.state ?? '{}') as {
					ref?: string
					is_non_speech_fixture?: boolean
				}
				if (st.is_non_speech_fixture) {
					return new Response(
						JSON.stringify({
							answers: {
								severity: {
									choice: 'critical',
									confidence: 0.98,
									probabilities: { equivalent: 0.0, minor: 0.01, moderate: 0.01, critical: 0.98 },
								},
								dirty_gt: { noul: 0.02 },
								non_speech_hallucination: { noul: 0.99 },
								hyp_audio_faithfulness: { score: 0.02, confidence: 0.97 },
							},
						}),
					)
				}
				if (st.ref?.includes('[UNK]')) {
					return new Response(
						JSON.stringify({
							answers: {
								severity: {
									choice: 'equivalent',
									confidence: 0.65,
									probabilities: { equivalent: 0.65, minor: 0.15, moderate: 0.08, critical: 0.12 },
								},
								dirty_gt: { noul: 0.98 },
								non_speech_hallucination: { noul: 0.01 },
								hyp_audio_faithfulness: { score: 3.58, confidence: 0.73 },
							},
						}),
					)
				}
				return new Response(
					JSON.stringify({
						answers: {
							severity: {
								choice: 'critical',
								confidence: 0.88,
								probabilities: { equivalent: 0.02, minor: 0.03, moderate: 0.07, critical: 0.88 },
							},
							dirty_gt: { noul: 0.05 },
							non_speech_hallucination: { noul: 0.01 },
							hyp_audio_faithfulness: { score: 1.1, confidence: 0.85 },
						},
					}),
				)
			}

			const arbRes1 = await arbitrateRunAudio({
				evalDb,
				runId: 'run_arb_1',
				datasetDir: dsDir,
				samples,
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: DEFAULT_AUDIO_ARBITRATION_MODEL,
				apiKey: 'magpie',
				scope: 'disputed',
				fetchImpl: mockFetch,
			})
			expect(arbRes1.candidateCount).toBe(3)
			expect(arbRes1.newlyArbitrated).toBe(3)
			expect(arbRes1.overriddenCount).toBe(1)
			expect(arbRes1.confirmedDirtyGtCount).toBe(1)
			expect(apiCalls).toBe(3)

			// s_dirty is now waived -> SemMER = 0, dropping run ALL semMer
			const dirtyScore = evalDb.getSampleScore('run_arb_1', 's_dirty')
			expect(dirtyScore?.extMetrics?.audioArbOutcome).toBe('gt_defective_hyp_faithful')
			expect(dirtyScore?.extMetrics?.audioArbOverrodeSemantic).toBe(true)
			expect(dirtyScore?.extMetrics?.semanticJudgeSeverity).toBe('equivalent')
			expect(dirtyScore?.extMetrics?.semErrorRate).toBe(0)
			expect(dirtyScore?.extMetrics?.textSemanticJudgeSeverity).toBe('critical')
			expect((arbRes1.semMer ?? 1) < preSemMer).toBe(true)

			const allPost = evalDb.getSliceAggregates('run_arb_1').find((a) => a.sliceKey === 'ALL')
			expect(allPost?.extMetrics?.audioArbitratedCount).toBe(3)
			expect(allPost?.extMetrics?.audioArbWaivedCount).toBe(1)
			expect(allPost?.extMetrics?.audioArbConfirmedDirtyGtCount).toBe(1)

			// Second call uses cache (zero new HTTP calls)
			const arbRes2 = await arbitrateRunAudio({
				evalDb,
				runId: 'run_arb_1',
				datasetDir: dsDir,
				samples,
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: DEFAULT_AUDIO_ARBITRATION_MODEL,
				apiKey: 'magpie',
				scope: 'disputed',
				fetchImpl: mockFetch,
			})
			expect(arbRes2.cacheHits).toBe(3)
			expect(arbRes2.newlyArbitrated).toBe(0)
			expect(apiCalls).toBe(3)

			// Re-running judgeRunSemantics preserves audio arbitration override!
			await judgeRunSemantics({
				evalDb,
				runId: 'run_arb_1',
				samples,
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: 'group/workflow',
				apiKey: 'magpie',
				mockMode: true,
				force: true,
			})
			const afterSemScore = evalDb.getSampleScore('run_arb_1', 's_dirty')
			expect(afterSemScore?.extMetrics?.audioArbOverrodeSemantic).toBe(true)
			expect(afterSemScore?.extMetrics?.semErrorRate).toBe(0)

			// Offline rescoreExistingRun preserves audio arbitration override!
			const rescored = rescoreExistingRun({
				datasetsRoot: suiteRoot,
				evalDb,
				runId: 'run_arb_1',
			})
			const afterRescore = rescored.sampleScores.find((s) => s.sampleId === 's_dirty')
			expect(afterRescore?.extMetrics?.audioArbOverrodeSemantic).toBe(true)
			expect(afterRescore?.extMetrics?.semErrorRate).toBe(0)
			expect(
				computeAudioArbitrationHash({
					datasetId: 'ds_arb',
					sampleId: 's_dirty',
					audioSha256: 'sha_s_dirty',
					refFormatted: 'x',
					hypRaw: 'y',
					judgeModel: DEFAULT_AUDIO_ARBITRATION_MODEL,
				}).length,
			).toBe(64)

			// CLI arbitrate subcommand (--stats, text, --json, validation)
			const runCli = async (cliArgs: string[]) => {
				const lines: string[] = []
				await runSpeedoCli(cliArgs, {
					dataDir: dir,
					builtinSuitesDir: suiteRoot,
					env: { SPEEDO_MOCK_PROVIDERS: '1' },
					write: (l) => lines.push(l),
				})
				return lines.join('\n')
			}
			const statsText = await runCli(['arbitrate', '--stats'])
			expect(statsText).toContain('Audio Arbitration Cache')
			const statsJson = JSON.parse(await runCli(['arbitrate', '--stats', '--json'])) as {
				totalCached: number
			}
			expect(statsJson.totalCached).toBeGreaterThanOrEqual(3)

			const arbText = await runCli(['arbitrate', '--run-id', 'run_arb_1', '--force'])
			expect(arbText).toContain('[audio-arb] run_arb_1')
			const arbSampleJson = JSON.parse(
				await runCli(['arbitrate', '--run-id', 'run_arb_1', '--sample-id', 's_dirty', '--json']),
			) as { candidateCount: number; cacheHits: number }
			expect(arbSampleJson.candidateCount).toBe(1)
			expect(arbSampleJson.cacheHits).toBe(1)

			await expect(runCli(['arbitrate'])).rejects.toThrow(/Usage: speedo arbitrate/)
			await expect(runCli(['arbitrate', '--run-id', 'missing_run'])).rejects.toThrow(/not found/)
			await expect(
				runCli(['arbitrate', '--run-id', 'run_arb_1', '--scope', 'bad']),
			).rejects.toThrow(/Invalid scope/)
		} finally {
			evalDb.close()
		}
	})
})
