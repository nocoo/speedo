import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
	type BatchTraceFile,
	computeSampleSemErrorRate,
	computeUnifiedAccuracyPct,
	computeUnifiedMer,
	DUAL_RULER_RULE_WEIGHT,
	DUAL_RULER_SEMANTIC_WEIGHT,
	type ManifestSample,
	type RunStreamSseEvent,
	SEMANTIC_CRITICAL_FLOOR,
} from '@speedo/shared'

import {
	alignMerUnits,
	AppSettingsStore,
	buildCompactDiffSpans,
	buildMockSemanticVerdicts,
	computeSemanticPairHash,
	countTradSimpVariantSubs,
	EvalDatabase,
	invokeMagpieSemanticBatch,
	judgeRunSemantics,
	NORMALIZER_VERSION,
	normalizeSpoken,
	parseSemanticBatchResponse,
	scoreRunFromTraces,
	SEMANTIC_JUDGE_PROMPT_VERSION,
	SemanticJudgeQueue,
	tokenizeMerUnits,
	toSimplifiedDiagnosticChar,
} from '../../src/index.ts'
import {
	canonicalizeDecimalString,
	normalizeEnglishNumbers,
} from '../../src/scoring/normalizer/en-whisper.ts'
import { expandChineseInteger } from '../../src/scoring/normalizer/zh-speechio.ts'

describe('Ruler #1: Authoritative norm-ts-v3.0.0 Rule Normalizer', () => {
	test('unifies English numbers, currencies, commas, decimals, ordinals, and percentages per Whisper', () => {
		expect(NORMALIZER_VERSION).toBe('norm-ts-v3.0.0')

		// Currency + spelled numbers equivalence
		expect(normalizeSpoken('It costs $550.', 'en')).toBe('it costs 550 dollars')
		expect(normalizeSpoken('It costs five hundred and fifty dollars.', 'en')).toBe(
			'it costs 550 dollars',
		)
		expect(normalizeSpoken('Raise $20 million and £50 or €100 or ¥500.', 'en')).toBe(
			'raise 20000000 dollars and 50 pounds or 100 euros or 500 yen',
		)
		expect(normalizeSpoken('Pay $12.50 today.', 'en')).toBe('pay 12.5 dollars today')
		expect(normalizeSpoken('Pay twelve dollars and fifty cents today.', 'en')).toBe(
			'pay 12.5 dollars today',
		)
		expect(normalizeSpoken('Pay 1 dollar 25 cents or 1 dollar.', 'en')).toBe(
			'pay 1.25 dollars or 1 dollars',
		)

		// Thousands commas, decimals, percentages, scales, "a hundred"
		expect(normalizeSpoken('One thousand, two hundred and fifty users at 99.5%.', 'en')).toBe(
			'1250 users at 99.5 percent',
		)
		expect(normalizeSpoken('1,250 users at ninety nine point five percent.', 'en')).toBe(
			'1250 users at 99.5 percent',
		)
		expect(normalizeSpoken('A hundred people and a thousand miles, two point zero.', 'en')).toBe(
			'100 people and 1000 miles 2',
		)
		expect(normalizeSpoken('Room one oh one or oh seven.', 'en')).toBe('room 101 or 07')
		expect(normalizeSpoken('Oh, really?', 'en')).toBe('oh really')

		// Ordinals (st, nd, rd, th, 11th/12th/13th, hundredth)
		expect(
			normalizeSpoken(
				'First, second, third, eleventh, twelfth, thirteenth, twenty-first, twenty-second, twenty-third, two hundredth, one thousandth.',
				'en',
			),
		).toBe('1st 2nd 3rd 11th 12th 13th 21st 22nd 23rd 200th 1000th')
		expect(normalizeEnglishNumbers('2.5 million users & 3.00')).toBe('2500000 users 3')
		expect(canonicalizeDecimalString('42')).toBe('42')
		expect(canonicalizeDecimalString('42.500')).toBe('42.5')
		expect(canonicalizeDecimalString('42.00')).toBe('42')
	})

	test('unifies UK->US spelling, contractions, titles, hyphens, and spaced acronyms without harming FR/ES', () => {
		expect(normalizeSpoken("Mr. Smith's colour & pre-approved organisation cancelled.", 'en')).toBe(
			'mister smith s color and pre approved organization canceled',
		)
		expect(
			normalizeSpoken('Dr. Lee gonna optimise the H S B C and E M V and A I card.', 'en'),
		).toBe('doctor lee going to optimize the hsbc and emv and ai card')
		expect(normalizeSpoken('Check H.S.B.C. and U.S.A. and U.S. policy.', 'en')).toBe(
			'check hsbc and usa and us policy',
		)
		// Sentence boundary period prevents bleeding next-sentence "I" into spelled name
		expect(normalizeSpoken('Spelled R I N A K E L L. I am near x.y. now.', 'en')).toBe(
			'spelled rinakell i am near x y now',
		)
		// Two-letter non-acronym pairs stay split; French/Spanish elisions/conjunctions stay split
		expect(normalizeSpoken('Plan x y today.', 'en')).toBe('plan x y today')
		expect(normalizeSpoken("J'y vais et s'y met.", 'fr')).toBe('j y vais et s y met')
		expect(normalizeSpoken('Voy y a ver.', 'es')).toBe('voy y a ver')
	})

	test('strips bracketed non-speech tags and conservative multilingual fillers', () => {
		expect(normalizeSpoken('[laughter] Uh, (applause) we shipped it <inaudible>!', 'en')).toBe(
			'we shipped it',
		)
		expect(normalizeSpoken('Keep (this phrase) intact.', 'en')).toBe('keep this phrase intact')
		expect(normalizeSpoken('Ähm, ich glaube, äh, wir sind vorbereitet.', 'de')).toBe(
			'ich glaube wir sind vorbereitet',
		)
		expect(normalizeSpoken('Euh, bonjour, hm, 1,000 merci.', 'fr')).toBe('bonjour 1000 merci')
		expect(normalizeSpoken('Eh, bueno, no- no compartiera.', 'es')).toBe('bueno no no compartiera')
		expect(normalizeSpoken('えっと、申請 うん。ああ、了解です。', 'ja')).toBe('申請了解です')
		expect(normalizeSpoken('感觉比较舒畅一点,啊。演得够拽啊！', 'zh')).toBe(
			'感觉比较舒畅一点演得够拽啊',
		)
		// Empty input & stripFillers=false
		expect(normalizeSpoken('', 'en')).toBe('')
		expect(normalizeSpoken('uh hello', 'en', { stripFillers: false })).toBe('uh hello')
	})

	test('preserves Traditional vs Simplified in Norm MER while diagnosing script diffs accurately', () => {
		const refNorm = normalizeSpoken('這個時間我們來說話，1,000元。', 'zh')
		const hypNorm = normalizeSpoken('这个时间我们来说话，一千元。', 'zh')
		expect(refNorm).toBe('這個時間我們來說話一千元')
		expect(hypNorm).toBe('这个时间我们来说话一千元')

		const aligned = alignMerUnits(
			tokenizeMerUnits(refNorm, false),
			tokenizeMerUnits(hypNorm, false),
		)
		// 6 Trad->Simp chars (這,個,時,間,們,來,說,話 -> 8 chars differ in script!)
		expect(aligned.s).toBe(8)
		expect(countTradSimpVariantSubs(aligned.steps)).toBe(8)
		expect(toSimplifiedDiagnosticChar('個')).toBe('个')
		expect(toSimplifiedDiagnosticChar('天')).toBe('天')

		// Chinese integer edge cases including >= 10000 with zero bridge
		expect(expandChineseInteger('10000')).toBe('一万')
		expect(expandChineseInteger('10050')).toBe('一万零五十')
		expect(expandChineseInteger('12345')).toBe('一万二千三百四十五')
	})

	test('tokenizes decimal numbers as single units while splitting sentence punctuation', () => {
		expect(tokenizeMerUnits('version 2.5 ready.', false)).toEqual(['version', '2.5', 'ready'])
		expect(tokenizeMerUnits('version 2.5.', true)).toEqual(['version', '2.5', '.'])
	})
})

describe('Dual-Ruler Shared Composite Formulas & Semantic Hashing', () => {
	test('computes deterministic pair_hash and compact diff spans', () => {
		expect(SEMANTIC_JUDGE_PROMPT_VERSION).toBe('sem-judge-v1.0.0')
		const h1 = computeSemanticPairHash({
			language: 'EN',
			normalizerVersion: 'norm-ts-v3.0.0',
			refFormatted: 'Hello world',
			hypRaw: 'Hello word',
		})
		const h2 = computeSemanticPairHash({
			language: 'en',
			normalizerVersion: 'norm-ts-v3.0.0',
			refFormatted: ' Hello world ',
			hypRaw: 'Hello word ',
		})
		const h3 = computeSemanticPairHash({
			language: 'en',
			normalizerVersion: 'norm-ts-v3.0.0',
			refFormatted: 'Hello world',
			hypRaw: 'Hello words',
		})
		expect(h1).toBe(h2)
		expect(h1).not.toBe(h3)

		expect(
			buildCompactDiffSpans(
				[
					{ op: 'eq', ref: 'do', hyp: 'do' },
					{ op: 'del', ref: 'not' },
					{ op: 'sub', ref: 'now', hyp: 'later' },
					{ op: 'ins', hyp: 'today' },
				],
				2,
			),
		).toEqual(['del:not', 'sub:now->later'])
		expect(
			buildCompactDiffSpans(
				[
					{ op: 'eq', ref: 'do', hyp: 'do' },
					{ op: 'del', ref: 'not' },
					{ op: 'sub', ref: 'now', hyp: 'later' },
					{ op: 'ins', hyp: 'today' },
				],
				10,
			),
		).toEqual(['del:not', 'sub:now->later', 'ins:today'])
	})

	test('computes 4-tier Sem-MER with critical floor and 40/60 Unified MER cleanly', () => {
		expect(DUAL_RULER_RULE_WEIGHT).toBe(0.4)
		expect(DUAL_RULER_SEMANTIC_WEIGHT).toBe(0.6)
		expect(SEMANTIC_CRITICAL_FLOOR).toBe(0.25)

		expect(computeSampleSemErrorRate(0.18, 'equivalent')).toBe(0)
		expect(computeSampleSemErrorRate(0.2, 'minor')).toBeCloseTo(0.06, 5)
		expect(computeSampleSemErrorRate(0.2, 'moderate')).toBeCloseTo(0.13, 5)
		// Dropping "not" in 10-word sentence: 10% rule MER gets lifted to 30% (+2 critical bonus tokens)
		expect(computeSampleSemErrorRate(0.1, 'critical', 10)).toBeCloseTo(0.3, 5)
		// Single homophone error in 200-char paragraph stays scale-invariant (0.5% -> 1.5%, not 25%!)
		expect(computeSampleSemErrorRate(0.005, 'critical', 200)).toBeCloseTo(0.015, 5)
		// Fallback without normN applies 0.25 critical floor
		expect(computeSampleSemErrorRate(0.1, 'critical')).toBe(0.25)
		// High rule MER stays at rule MER when above critical floor
		expect(computeSampleSemErrorRate(0.42, 'critical')).toBe(0.42)

		// 40% Rule + 60% Semantic composite + graceful pending fallback
		expect(computeUnifiedMer(0.1, 0.05)).toBeCloseTo(0.07, 5)
		expect(computeUnifiedMer(0.1, null)).toBe(0.1)
		expect(computeUnifiedMer(null, 0.05)).toBeNull()
		expect(computeUnifiedAccuracyPct(0.07)).toBe(93)
		expect(computeUnifiedAccuracyPct(1.2)).toBe(0)
		expect(computeUnifiedAccuracyPct(null)).toBeNull()
	})
})

const tempDirs: string[] = []
function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'speedo-sem-judge-'))
	tempDirs.push(dir)
	return dir
}

afterEach(() => {
	for (const dir of tempDirs.splice(0, tempDirs.length)) {
		rmSync(dir, { recursive: true, force: true })
	}
})

function makeSample(
	sampleId: string,
	lang: string,
	refFormatted: string,
	isNonSpeech = false,
): ManifestSample {
	return {
		sampleId,
		tier: 'tier0_smoke',
		tags: {
			slice: isNonSpeech ? 'silence_noise' : 'clean_en',
			subslice: 'unit',
			domain: 'general',
			acoustic: 'clean',
			phenomena: [],
			speakerId: 'spk_1',
			source: 'unit_fixture',
			hasWordAlignments: false,
		},
		audio: {
			relativePath: `${sampleId}.wav`,
			sha256: `sha_${sampleId}`,
			sampleRate: 16000,
			durationMs: 2000,
			speechOnsetMs: isNonSpeech ? null : 100,
			speechOffsetMs: isNonSpeech ? null : 1800,
		},
		groundTruth: {
			language: lang,
			refFormatted,
			refSpoken: refFormatted,
			entities: [],
			isNonSpeechFixture: isNonSpeech,
		},
		wordAlignments: [],
	}
}

describe('Ruler #2: Magpie Semantic Judge & SemanticJudgeQueue (TDD)', () => {
	test('parses strict JSON & fenced JSON and rejects malformed or incomplete responses', () => {
		const ok = parseSemanticBatchResponse(
			'```json\n{"items":[{"id":"0","severity":"equivalent","suspectedDirtyGt":false,"reason":"Same"},{"id":"1","severity":"critical","suspectedDirtyGt":true,"reason":"Negation dropped"}]}\n```',
			['0', '1'],
		)
		expect(ok).toEqual([
			{ id: '0', severity: 'equivalent', suspectedDirtyGt: false, reason: 'Same' },
			{ id: '1', severity: 'critical', suspectedDirtyGt: true, reason: 'Negation dropped' },
		])

		expect(() => parseSemanticBatchResponse('plain text', ['0'])).toThrow(/non-JSON/)
		expect(() => parseSemanticBatchResponse('{"foo":1}', ['0'])).toThrow(/missing "items"/)
		expect(() =>
			parseSemanticBatchResponse('{"items":[{"id":"0","severity":"bogus"}]}', ['0']),
		).toThrow(/Invalid semantic severity/)
		expect(() =>
			parseSemanticBatchResponse('{"items":[{"id":"0","severity":"minor"}]}', ['0', '1']),
		).toThrow(/omitted 1 item/)
	})

	test('invokeMagpieSemanticBatch supports JSON, SSE streams, mock mode, and upstream error surfacing', async () => {
		expect(
			await invokeMagpieSemanticBatch({
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: 'group/workflow',
				apiKey: 'k',
				items: [],
			}),
		).toEqual([])

		const mockItems = [
			{
				id: '0',
				pairHash: 'h0',
				language: 'zh',
				ref: '這個',
				hyp: '这个',
				ruleMerPct: 10,
				diffs: ['sub:這->这'],
				tradSimpDiffCount: 2,
			},
			{
				id: '1',
				pairHash: 'h1',
				language: 'en',
				ref: 'hello world',
				hyp: 'hello word',
				ruleMerPct: 5,
				diffs: ['sub:world->word'],
				tradSimpDiffCount: 0,
			},
			{
				id: '2',
				pairHash: 'h2',
				language: 'en',
				ref: 'ship today now',
				hyp: 'skip today now',
				ruleMerPct: 18,
				diffs: ['sub:ship->skip'],
				tradSimpDiffCount: 0,
			},
			{
				id: '3',
				pairHash: 'h3',
				language: 'en',
				ref: 'do not buy',
				hyp: 'buy',
				ruleMerPct: 33,
				diffs: ['del:do', 'del:not'],
				tradSimpDiffCount: 0,
			},
		]
		const mocked = buildMockSemanticVerdicts(mockItems)
		expect(mocked.map((x) => x.severity)).toEqual(['equivalent', 'minor', 'moderate', 'critical'])

		// Live fetch JSON path
		const jsonRes = await invokeMagpieSemanticBatch({
			baseUrl: 'http://127.0.0.1:3425/v1/',
			model: 'group/workflow',
			apiKey: 'tok',
			items: mockItems.slice(0, 1),
			fetchImpl: async () =>
				new Response(
					JSON.stringify({
						choices: [
							{
								message: {
									content:
										'{"items":[{"id":"0","severity":"equivalent","suspectedDirtyGt":false,"reason":"Trad vs Simp"}]}',
								},
							},
						],
					}),
					{ status: 200 },
				),
		})
		expect(jsonRes[0]?.severity).toBe('equivalent')

		// SSE streaming gateway fallback path
		const sseRes = await invokeMagpieSemanticBatch({
			baseUrl: 'http://127.0.0.1:3425/v1',
			model: 'group/workflow',
			apiKey: '',
			items: mockItems.slice(1, 2),
			fetchImpl: async () =>
				new Response(
					'data: {"choices":[{"delta":{"content":"{\\"items\\":[{\\"id\\":\\"1\\",\\"severity\\":\\"minor\\",\\"suspectedDirtyGt\\":false,\\"reason\\":\\"typo\\"}]}"}}]}\ndata: [DONE]\n',
					{ status: 200 },
				),
		})
		expect(sseRes[0]?.severity).toBe('minor')

		// Error cases: HTTP 500, JSON error object, SSE error chunk, empty content
		await expect(
			invokeMagpieSemanticBatch({
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: 'group/workflow',
				apiKey: '',
				items: mockItems.slice(0, 1),
				fetchImpl: async () => new Response('boom', { status: 500 }),
			}),
		).rejects.toThrow(/HTTP 500/)

		await expect(
			invokeMagpieSemanticBatch({
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: 'group/workflow',
				apiKey: '',
				items: mockItems.slice(0, 1),
				fetchImpl: async () =>
					new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 200 }),
			}),
		).rejects.toThrow(/rate limit/)

		await expect(
			invokeMagpieSemanticBatch({
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: 'group/workflow',
				apiKey: '',
				items: mockItems.slice(0, 1),
				fetchImpl: async () =>
					new Response('data: {"error":{"message":"upstream down"}}\n', { status: 200 }),
			}),
		).rejects.toThrow(/upstream down/)

		await expect(
			invokeMagpieSemanticBatch({
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: 'group/workflow',
				apiKey: '',
				items: mockItems.slice(0, 1),
				fetchImpl: async () =>
					new Response(JSON.stringify({ choices: [{ message: { content: '   ' } }] }), {
						status: 200,
					}),
			}),
		).rejects.toThrow(/empty content/)
	})

	test('judgeRunSemantics enforces zero-cost gate, caches globally across runs, and recomputes Unified MER', async () => {
		const dir = makeTempDir()
		const evalDb = new EvalDatabase(join(dir, 'eval.sqlite'))
		const traceDir = join(dir, 'traces')
		mkdirSync(traceDir, { recursive: true })

		try {
			const samples: ManifestSample[] = [
				makeSample('s_zero', 'en', 'Hello world today.'),
				makeSample('s_diff', 'en', 'Do not transfer five hundred dollars.'),
				makeSample('s_zh', 'zh', '這個時間我們說話'),
				makeSample('s_empty', 'en', 'Please confirm immediately.'),
				makeSample('s_ns_ok', 'none', '', true),
				makeSample('s_ns_bad', 'none', '', true),
			]

			const writeTrace = (sampleId: string, text: string) => {
				const trace: BatchTraceFile = {
					kind: 'batch_trace',
					sampleId,
					startedAtIso: '2026-12-11T00:00:00Z',
					wallElapsedMs: 100,
					callStatus: 'ok',
					output: { text, rawPayload: {} },
				}
				writeFileSync(join(traceDir, `${sampleId}.batch.json`), JSON.stringify(trace))
			}

			writeTrace('s_zero', 'Hello world today!')
			writeTrace('s_diff', 'Transfer $500.') // dropped "Do not" -> critical!
			writeTrace('s_zh', '这个时间我们说话') // Trad->Simp only -> equivalent!
			writeTrace('s_empty', '') // empty speech -> zero-cost critical!
			writeTrace('s_ns_ok', '') // clean silence -> zero-cost equivalent
			writeTrace('s_ns_bad', 'thanks for watching') // hallucination -> zero-cost critical

			evalDb.upsertDataset(
				{
					datasetId: 'ds_sem',
					name: 'Sem Test',
					version: '1.0',
					description: 'Semantic judge unit test suite',
					manifestFile: 'manifest.jsonl',
					manifestSha256: 'sha_ds',
					sampleCount: samples.length,
					speechSampleCount: 4,
					nonSpeechCount: 2,
					mfaWordAlignedSamples: 0,
					totalDurationMs: 12000,
					audioFormat: 'wav-pcm16-mono',
					alignerInfo: 'none',
					tierBreakdown: { tier0_smoke: samples.length },
					sliceBreakdown: { clean_en: 4, silence_noise: 2 },
					languageBreakdown: { en: 3, zh: 1, none: 2 },
					createdAt: '2026-12-11T00:00:00Z',
				},
				join(dir, 'manifest.jsonl'),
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
				runId: 'run_sem_1',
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
				batchWallMs: 600,
			})
			evalDb.insertRun({
				runId: 'run_sem_1',
				datasetId: 'ds_sem',
				providerId: 'mock-asr',
				mode: 'batch',
				selector: { datasetId: 'ds_sem' },
				selectedSampleCount: samples.length,
				selectedSamplesSha256: 'sha_sel',
				status: 'completed',
				configFingerprint: 'cfg',
				invokeConfig: {},
				normalizerVersion: NORMALIZER_VERSION,
				envSnapshot: {},
				batchWallMs: 600,
				traceDir,
				startedAt: '2026-12-11T00:00:00Z',
				completedAt: '2026-12-11T00:00:01Z',
				scoredAt: '2026-12-11T00:00:01Z',
			})
			evalDb.replaceRunScores(
				'run_sem_1',
				NORMALIZER_VERSION,
				scored.sampleScores,
				scored.sliceAggregates,
			)

			// Before semantic judge: s_zero + s_empty are already gated; s_diff + s_zh are pending -> ALL semMer stays undefined
			const preAll = evalDb.getSliceAggregates('run_sem_1').find((a) => a.sliceKey === 'ALL')
			expect(preAll?.extMetrics?.semMer).toBeUndefined()
			expect(preAll?.extMetrics?.tradSimpDiffCount).toBe(7)

			// Run semantic judge with custom fetch capturing batch payload
			let fetchCalls = 0
			const res1 = await judgeRunSemantics({
				evalDb,
				runId: 'run_sem_1',
				samples,
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: 'group/workflow',
				apiKey: 'k',
				fetchImpl: async (_url, init) => {
					fetchCalls++
					const body = JSON.parse(String(init?.body ?? '{}')) as {
						messages: Array<{ content: string }>
					}
					expect(body.messages[1]?.content).toContain('tradSimpDiffs')
					return new Response(
						JSON.stringify({
							choices: [
								{
									message: {
										content: JSON.stringify({
											items: [
												{
													id: '0',
													severity: 'critical',
													suspectedDirtyGt: false,
													reason: 'Dropped negation flips meaning.',
												},
												{
													id: '1',
													severity: 'equivalent',
													suspectedDirtyGt: false,
													reason: 'Traditional vs Simplified Chinese only.',
												},
											],
										}),
									},
								},
							],
						}),
						{ status: 200 },
					)
				},
			})

			expect(fetchCalls).toBe(1)
			expect(res1.zeroCostPassed).toBe(2) // s_zero + s_empty
			expect(res1.cacheHits).toBe(0)
			expect(res1.newlyJudged).toBe(2) // s_diff + s_zh ONLY!
			expect(res1.semMer).not.toBeNull()
			expect(res1.unifiedMer).not.toBeNull()
			expect(res1.criticalErrorRate).toBeCloseTo(0.5, 4) // s_diff + s_empty out of 4 speech
			expect(res1.semanticWaivedRate).toBeCloseTo(1 / 3, 4) // s_zh waived out of 3 nonzero speech samples
			expect(evalDb.getRun('run_sem_1')?.semanticJudgeVersion).toBe(SEMANTIC_JUDGE_PROMPT_VERSION)

			// Second call hits global cache with ZERO Magpie calls!
			const res2 = await judgeRunSemantics({
				evalDb,
				runId: 'run_sem_1',
				samples,
				baseUrl: 'http://127.0.0.1:3425/v1',
				model: 'group/workflow',
				apiKey: 'k',
				fetchImpl: async () => {
					throw new Error('Should not call fetch when cache hits')
				},
			})
			expect(res2.cacheHits).toBe(2)
			expect(res2.newlyJudged).toBe(0)
			expect(res2.batchCalls).toBe(0)

			// Re-scoring from frozen traces with cached judgments immediately attaches all verdicts!
			const rescored = scoreRunFromTraces({
				runId: 'run_sem_1',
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
				batchWallMs: 600,
				semanticJudgments: evalDb.getSemanticJudgmentMap(SEMANTIC_JUDGE_PROMPT_VERSION),
			})
			const rescoredAll = rescored.sliceAggregates.find((a) => a.sliceKey === 'ALL')
			expect(rescoredAll?.extMetrics?.semMer).toBe(res1.semMer)
			expect(rescoredAll?.extMetrics?.unifiedMer).toBe(res1.unifiedMer)

			// Verify missing run rejects cleanly
			await expect(
				judgeRunSemantics({
					evalDb,
					runId: 'missing_run',
					samples,
					baseUrl: 'http://127.0.0.1:3425/v1',
					model: 'group/workflow',
					apiKey: '',
				}),
			).rejects.toThrow(/not found/)

			// Test SemanticJudgeQueue deduplication, SSE broadcasts, missing samples, and failure handling
			const settingsStore = new AppSettingsStore(join(dir, 'app.sqlite'), {})
			const events: RunStreamSseEvent[] = []
			let judgedHookCount = 0
			const queue = new SemanticJudgeQueue({
				evalDb,
				settingsStore,
				mockEnabled: true,
				resolveRunSamples: (rid) => (rid === 'run_sem_1' ? samples : null),
				broadcast: (ev) => events.push(ev),
				onRunJudged: () => {
					judgedHookCount++
				},
			})
			const q1 = queue.enqueue('run_sem_1', { force: true })
			const q2 = queue.enqueue('run_sem_1', { force: true }) // deduped in-flight
			expect(q1.completion).toBe(q2.completion)
			const qRes = await q1.completion
			expect(qRes?.newlyJudged).toBe(2)
			expect(judgedHookCount).toBe(1)
			expect(events.some((e) => e.type === 'semantic_judge_started')).toBe(true)
			expect(events.some((e) => e.type === 'semantic_judge_completed')).toBe(true)

			// Missing samples resolves cleanly to null
			expect(await queue.runAndWait('unknown_run')).toBeNull()
			await queue.waitForIdle()

			// Failure path broadcasts failed event and rejects
			const failQueue = new SemanticJudgeQueue({
				evalDb,
				settingsStore,
				mockEnabled: false,
				resolveRunSamples: () => samples,
				broadcast: (ev) => events.push(ev),
				fetchImpl: async () => new Response('fail', { status: 503 }),
			})
			await expect(failQueue.runAndWait('run_sem_1', { force: true })).rejects.toThrow(/HTTP 503/)
			await failQueue.waitForIdle()
			settingsStore.close()
		} finally {
			evalDb.close()
		}
	})
})
