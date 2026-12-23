import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { BatchTraceFile, ManifestSample } from '@speedo/shared'

import { AzureMaiBatchAdapter } from '../../src/adapters/azure-mai-batch.ts'
import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import { isLanguageSupportedByQwen3Fa } from '../../src/dataset/aligner.ts'
import { scoreRunFromTraces } from '../../src/scoring/engine.ts'
import { alignMerUnits, computeCharEditDistance } from '../../src/scoring/mer.ts'
import { NORMALIZER_VERSION, normalizeSpoken } from '../../src/scoring/normalizer.ts'
import {
	computeBiasingWer,
	computeItnFspr,
	computeMeetingCpWer,
	computePunctuationF1,
	computeScriptFoldedErrorRate,
	computeWordTimestampAccuracy,
	containsBoundedTerm,
	evaluateProbeContract,
} from '../../src/scoring/specialist-metrics.ts'

describe('Phase 3: Multilingual Normalizer v2, Specialist Metrics & Meeting tcpWER (TDD)', () => {
	test('NORMALIZER_VERSION is v3.0.0 and normalizes JA, KO, FR, DE, ES, AR plus spoken fillers', () => {
		expect(NORMALIZER_VERSION).toBe('norm-ts-v3.0.0')

		// Spoken fillers stripped cleanly on Normalized track without harming normal words
		expect(normalizeSpoken('Uh, we should, um, ship it today.', 'en')).toBe(
			'we should ship it today',
		)
		expect(normalizeSpoken('呃 我们 嗯 今天发布', 'zh')).toBe('我们今天发布')

		// French elisions & ligatures
		expect(normalizeSpoken("L'œuvre d'art qu'il aime", 'fr')).toBe(
			"l' oeuvre d' art qu' il aime".replace(/' /g, ' '),
		)
		// German ß -> ss & decimal comma
		expect(normalizeSpoken('Die Straße ist 1,5 km lang.', 'de')).toContain('strasse')
		// Spanish inverted punctuation
		expect(normalizeSpoken('¿Cómo estás? ¡Bien!', 'es')).toBe('cómo estás bien')
		// Arabic diacritics, Alef & Teh Marbuta normalization
		expect(normalizeSpoken('أَهْلاً وَسَهْلاً فِي المَدِينَة', 'ar')).toBe('اهلا وسهلا في المدينه')
		// Japanese punctuation & middle dot stripping
		expect(normalizeSpoken('「東京・大阪」の会議です。', 'ja')).toBe('東京大阪の会議です')
		// Korean punctuation stripping
		expect(normalizeSpoken('안녕하세요, 스피도입니다!', 'ko')).toBe('안녕하세요 스피도입니다')
	})

	test('alignMerUnits handles long-form (>600 units) via fast banded alignment without OOM or drift', () => {
		const ref = Array.from({ length: 700 }, (_, i) => `word${i % 40}`)
		const hyp = [...ref]
		hyp[10] = 'typo_a'
		hyp.splice(350, 1) // 1 deletion
		hyp.splice(600, 0, 'extra_word') // 1 insertion
		const t0 = performance.now()
		const aligned = alignMerUnits(ref, hyp)
		const elapsedMs = performance.now() - t0
		expect(aligned.s).toBe(1)
		expect(aligned.d).toBe(1)
		expect(aligned.i).toBe(1)
		expect(aligned.n).toBe(700)
		expect(elapsedMs).toBeLessThan(200)

		expect(computeCharEditDistance('', 'abc')).toBe(3)
		expect(computeCharEditDistance('abc', '')).toBe(3)
		expect(computeCharEditDistance('abc', 'abc')).toBe(0)
		expect(computeCharEditDistance('hello😀world', 'hello😎world')).toBe(1)
		expect(computeCharEditDistance('abc', 'abcdef')).toBe(3)
		expect(computeCharEditDistance('abcdef', 'abc')).toBe(3)
		const longA = Array.from({ length: 600 }, (_, i) => String.fromCharCode(65 + (i % 26))).join('')
		const longB = `${longA.slice(0, 10)}x${longA.slice(11, 300)}${longA.slice(301)}y`
		expect(computeCharEditDistance(longA, longB)).toBe(3)
	})

	test('specialist metrics compute B-WER/U-WER, Punct F1, ITN FSPR, WBE/WTS, and Meeting cpWER/tcpWER', () => {
		// 1) B-WER vs U-WER
		const align = alignMerUnits(
			['deploy', 'speedo', 'on', 'basalt', 'today'],
			['deploy', 'speedo', 'in', 'cobalt', 'today'],
		)
		const bias = computeBiasingWer(align.steps, ['Speedo', 'Basalt'], 'en')
		expect(bias.bTotal).toBe(2)
		expect(bias.bErrors).toBe(1)
		expect(bias.bWer).toBeCloseTo(0.5, 4)
		expect(bias.uTotal).toBe(3)
		expect(bias.uErrors).toBe(1)
		expect(bias.uWer).toBeCloseTo(1 / 3, 4)

		// 2) Punctuation F1
		const punctExact = computePunctuationF1(
			'Hello, world! How are you?',
			'Hello, world! How are you?',
		)
		expect(punctExact.punctF1).toBe(1)
		const punctPartial = computePunctuationF1(
			'Hello, world! How are you?',
			'Hello world. How are you?',
		)
		expect(punctPartial.punctF1 ?? 0).toBeGreaterThan(0.2)
		expect(punctPartial.punctF1 ?? 1).toBeLessThan(0.9)

		// 3) ITN FSPR
		const itn = computeItnFspr(
			'Pay $12.50 on 2026-12-10 at 99.5% via HTTP.',
			'Pay $12.50 on December tenth at 99.5% via HTTP.',
		)
		expect(itn.total).toBe(4)
		expect(itn.hits).toBe(3)
		expect(itn.itnFspr).toBeCloseTo(0.75, 4)

		// 4) WBE MAE & WTS F1 (20ms / 50ms / 100ms)
		const ts = computeWordTimestampAccuracy(
			[
				{ unit: 'hello', startMs: 100, endMs: 400 },
				{ unit: 'world', startMs: 500, endMs: 900 },
			],
			[
				{ word: 'Hello', startMs: 110, endMs: 410 }, // err = 10ms (passes 20/50/100)
				{ word: 'world.', startMs: 560, endMs: 960 }, // err = 60ms (fails 20/50, passes 100)
			],
			'en',
		)
		expect(ts.wbeMaeMs).toBeCloseTo(35, 1)
		expect(ts.wtsF1_20ms).toBeCloseTo(0.5, 4)
		expect(ts.wtsF1_50ms).toBeCloseTo(0.5, 4)
		expect(ts.wtsF1_100ms).toBeCloseTo(1.0, 4)

		// 5) Meeting cpWER & tcpWER with speaker label permutation
		const refTurns = [
			{
				speaker: 'Alice',
				startMs: 0,
				endMs: 2000,
				text: 'Welcome everyone to the sprint review.',
			},
			{
				speaker: 'Bob',
				startMs: 2200,
				endMs: 4000,
				text: 'Thanks Alice let us ship phase three.',
			},
		]
		const hypTurnsPermuted = [
			{
				speaker: 'spk_2',
				startMs: 100,
				endMs: 2100,
				text: 'Welcome everyone to the sprint review.',
			},
			{
				speaker: 'spk_1',
				startMs: 2300,
				endMs: 4100,
				text: 'Thanks Alice let us ship phase three.',
			},
		]
		const meetingPerfect = computeMeetingCpWer(refTurns, hypTurnsPermuted, 'en', 5000)
		expect(meetingPerfect.cpWer).toBe(0)
		expect(meetingPerfect.tcpWer).toBe(0)

		// Time-misaligned turn increases tcpWER while cpWER stays low
		const hypTimeDrifted = [
			{
				speaker: 'spk_2',
				startMs: 15000,
				endMs: 17000,
				text: 'Welcome everyone to the sprint review.',
			},
			{
				speaker: 'spk_1',
				startMs: 2300,
				endMs: 4100,
				text: 'Thanks Alice let us ship phase three.',
			},
		]
		const meetingDrifted = computeMeetingCpWer(refTurns, hypTimeDrifted, 'en', 2000)
		expect(meetingDrifted.cpWer).toBe(0)
		expect(meetingDrifted.tcpWer ?? 0).toBeGreaterThan(0.3)
	})

	test('AzureMaiBatchAdapter preserves speakerTurns & words and ScoringEngine populates extMetrics on sample & slice', async () => {
		const adapter = new AzureMaiBatchAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			fetchImpl: (async () =>
				new Response(
					JSON.stringify({
						combinedPhrases: [{ text: 'Hello Speedo $10.' }],
						phrases: [
							{
								speaker: 1,
								offsetMilliseconds: 100,
								durationMilliseconds: 800,
								text: 'Hello Speedo $10.',
								words: [
									{
										text: 'Hello',
										offsetMilliseconds: 100,
										durationMilliseconds: 250,
									},
									{
										text: 'Speedo',
										offsetMilliseconds: 400,
										durationMilliseconds: 300,
									},
								],
							},
						],
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } },
				)) as unknown as typeof fetch,
		})

		const wav = buildCanonicalPcm16MonoWav(new Uint8Array(3200), 16000)
		const out = await adapter.transcribeBatch(
			wav,
			{ sampleId: 'm1', durationMs: 1000, sampleRate: 16000 },
			{},
			new AbortController().signal,
		)
		expect(out.speakerTurns).toHaveLength(1)
		expect(out.speakerTurns?.[0]).toEqual({
			speaker: 'spk_1',
			startMs: 100,
			endMs: 900,
			text: 'Hello Speedo $10.',
		})
		expect(out.words).toHaveLength(2)
		expect(out.words?.[0]).toEqual({ word: 'Hello', startMs: 100, endMs: 350 })

		// End-to-end ScoringEngine populates extMetrics on sample & slice aggregates
		const root = mkdtempSync(join(tmpdir(), 'speedo-p3-score-'))
		try {
			const traceDir = join(root, 'traces')
			mkdirSync(traceDir, { recursive: true })
			const sample: ManifestSample = {
				sampleId: 'm1',
				tier: 'tier0_smoke',
				audio: {
					relativePath: 'audio/m1.wav',
					sha256: 'sha',
					durationMs: 1000,
					sampleRate: 16000,
					speechOnsetMs: 100,
					speechOffsetMs: 900,
				},
				groundTruth: {
					language: 'en',
					refFormatted: 'Hello, Speedo $10.',
					refSpoken: 'hello speedo ten dollars',
					entities: ['Speedo'],
					isNonSpeechFixture: false,
				},
				wordAlignments: [
					{ unit: 'hello', startMs: 105, endMs: 355 },
					{ unit: 'speedo', startMs: 405, endMs: 705 },
				],
				tags: {
					slice: 'en_entity',
					subslice: 's1',
					domain: 'tech',
					acoustic: 'clean',
					phenomena: ['entity', 'itn'],
					speakerId: 'spk_1',
					source: 'unit',
					hasWordAlignments: true,
				},
			}
			const trace: BatchTraceFile = {
				kind: 'batch_trace',
				sampleId: 'm1',
				startedAtIso: '2026-01-01T00:00:00Z',
				callStatus: 'ok',
				wallElapsedMs: 120,
				output: out,
			}
			writeFileSync(join(traceDir, 'm1.batch.json'), JSON.stringify(trace))

			const scored = scoreRunFromTraces({
				runId: 'run_p3',
				mode: 'batch',
				traceDir,
				samples: [sample],
				capabilities: adapter.capabilities,
				batchWallMs: 120,
			})
			const sc = scored.sampleScores[0]
			expect(sc?.extMetrics?.bWer).toBe(0)
			expect(sc?.extMetrics?.punctF1).toBeGreaterThan(0.5)
			expect(sc?.extMetrics?.itnFspr).toBe(1)
			expect(sc?.extMetrics?.wbeMaeMs).toBeCloseTo(5, 1)
			expect(sc?.extMetrics?.speakerTurns).toHaveLength(1)

			const overall = scored.sliceAggregates.find((s) => s.sliceKey === 'ALL')
			expect(overall?.extMetrics?.bWer).toBe(0)
			expect(overall?.extMetrics?.itnFspr).toBe(1)
			expect(overall?.extMetrics?.wbeMaeMs).toBeCloseTo(5, 1)
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})

	test('specialist metrics handle edge cases, 7+ speaker greedy cpWER, and longform MER degradation', () => {
		// Empty inputs return clean nulls/zeros
		expect(computeBiasingWer([], [], 'en')).toEqual({
			bWer: null,
			uWer: null,
			bErrors: 0,
			bTotal: 0,
			uErrors: 0,
			uTotal: 0,
		})
		expect(computePunctuationF1('hello world', 'hello world').punctF1).toBeNull()
		expect(computeItnFspr('hello world', 'hello world').itnFspr).toBeNull()
		expect(computeWordTimestampAccuracy([], []).wbeMaeMs).toBeNull()
		expect(computeMeetingCpWer([], []).cpWer).toBeNull()

		// Word timestamp alignment across sub, del, and ins operations
		const tsMixed = computeWordTimestampAccuracy(
			[
				{ unit: 'alpha', startMs: 100, endMs: 200 },
				{ unit: 'beta', startMs: 250, endMs: 350 },
				{ unit: 'gamma', startMs: 400, endMs: 500 },
			],
			[
				{ word: 'alpha', startMs: 110, endMs: 210 },
				{ word: 'delta', startMs: 260, endMs: 360 },
				{ word: 'extra', startMs: 370, endMs: 390 },
			],
		)
		expect(tsMixed.wbeCount).toBe(1)
		expect(tsMixed.wbeMaeMs).toBeCloseTo(10, 1)

		// 7-speaker meeting exercises greedy assignment fallback (>6 speakers)
		const ref7 = Array.from({ length: 7 }, (_, i) => ({
			speaker: `spk_${i}`,
			text: `speaker token_${i}`,
			startMs: i * 1000,
			endMs: i * 1000 + 800,
		}))
		const hyp7 = ref7.map((t, i) => ({
			speaker: `hyp_${(i + 2) % 7}`,
			text: t.text,
			startMs: t.startMs,
			endMs: t.endMs,
		}))
		const cp7 = computeMeetingCpWer(ref7, hyp7, 'en', 500)
		expect(cp7.cpWer).toBe(0)
		expect(cp7.tcpWer).toBe(0)

		// End-to-end longform degradation & meeting cpWER/tcpWER via scoreRunFromTraces
		const root = mkdtempSync(join(tmpdir(), 'speedo-p3-long-'))
		try {
			const traceDir = join(root, 'traces')
			mkdirSync(traceDir, { recursive: true })
			const shortSample: ManifestSample = {
				sampleId: 'short_1',
				tier: 'tier1_golden',
				audio: {
					relativePath: 'a.wav',
					sha256: 'a',
					durationMs: 5_000,
					sampleRate: 16000,
					speechOnsetMs: 0,
					speechOffsetMs: 4500,
				},
				groundTruth: {
					language: 'en',
					refFormatted: 'Hello world.',
					refSpoken: 'hello world',
					entities: [],
					speakerTurns: [{ speaker: 's1', text: 'hello world', startMs: 0, endMs: 1000 }],
					isNonSpeechFixture: false,
				},
				wordAlignments: [],
				tags: {
					slice: 'meeting',
					subslice: 'short',
					domain: 'meeting',
					acoustic: 'clean',
					phenomena: [],
					speakerId: 's1',
					source: 'unit',
					hasWordAlignments: false,
				},
			}
			const longSample: ManifestSample = {
				...shortSample,
				sampleId: 'long_1',
				audio: {
					...shortSample.audio,
					durationMs: 75_000,
					speechOffsetMs: 74_000,
				},
				groundTruth: {
					...shortSample.groundTruth,
					refFormatted: 'one two three four',
					refSpoken: 'one two three four',
					speakerTurns: undefined,
				},
			}
			writeFileSync(
				join(traceDir, 'short_1.batch.json'),
				JSON.stringify({
					kind: 'batch_trace',
					sampleId: 'short_1',
					startedAtIso: '2026-01-01T00:00:00Z',
					callStatus: 'ok',
					wallElapsedMs: 100,
					output: {
						text: 'Hello world.',
						speakerTurns: [{ speaker: 'a', text: 'hello world', startMs: 0, endMs: 1000 }],
						rawPayload: {},
					},
				} satisfies BatchTraceFile),
			)
			writeFileSync(
				join(traceDir, 'long_1.batch.json'),
				JSON.stringify({
					kind: 'batch_trace',
					sampleId: 'long_1',
					startedAtIso: '2026-01-01T00:00:00Z',
					callStatus: 'ok',
					wallElapsedMs: 400,
					output: { text: 'one two wrong four', rawPayload: {} },
				} satisfies BatchTraceFile),
			)
			const scored = scoreRunFromTraces({
				runId: 'run_long',
				mode: 'batch',
				traceDir,
				samples: [shortSample, longSample],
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
				batchWallMs: 500,
			})
			const allAgg = scored.sliceAggregates.find((s) => s.sliceKey === 'ALL')
			expect(allAgg?.extMetrics?.longformMerDegradation).toBeCloseTo(0.25, 3)
			expect(allAgg?.extMetrics?.cpWer).toBe(0)
			expect(allAgg?.extMetrics?.tcpWer).toBe(0)
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})

	test('fixed B/U ruler invariance across adaptation arms, BCP-47 FA locale parsing, and raw ProbeContract evaluation', () => {
		// 1) BCP-47 FA support covers all 9 EN locales including en-ZA/IE/NZ while rejecting unsupported scripts
		expect(isLanguageSupportedByQwen3Fa('en-ZA')).toBe(true)
		expect(isLanguageSupportedByQwen3Fa('en-IE')).toBe(true)
		expect(isLanguageSupportedByQwen3Fa('en-NZ')).toBe(true)
		expect(isLanguageSupportedByQwen3Fa('zh-Hant-TW')).toBe(true)
		expect(isLanguageSupportedByQwen3Fa('de-de-en-us')).toBe(true)
		expect(isLanguageSupportedByQwen3Fa('nl-NL')).toBe(false)
		expect(isLanguageSupportedByQwen3Fa('th')).toBe(false)
		expect(isLanguageSupportedByQwen3Fa('ar-SA')).toBe(false)

		// 2) Bounded term matching avoids substring false hits like "AI" inside "paid"
		expect(containsBoundedTerm('We paid the invoice', 'AI')).toBe(false)
		expect(containsBoundedTerm('We deployed AI today', 'AI')).toBe(true)
		expect(containsBoundedTerm('晶圓CoWoS-L良率穩定', 'CoWoS-L')).toBe(true)

		// 3) Raw surface ProbeContract checks (Hant purity, shattered acronym, compounds, gap survival, Clean vs Verbatim)
		const twGood = evaluateProbeContract(
			'這次 CoWoS-L 晶圓代工良率達標，矽智財簽核通過。',
			{
				expectedScript: 'Hant',
				noInternalScriptSpaces: true,
				checkCjkLatinSpacing: true,
				forbiddenTranslations: ['chip-on-wafer'],
				bgForbiddenTerms: ['午餐外賣'],
			},
			'zh-TW',
			['CoWoS-L'],
		)
		expect(twGood?.probePass).toBe(true)
		expect(twGood?.scriptPurity).toBe(1)

		const twBad = evaluateProbeContract(
			'这次 Co WoS 晶圆  代工良率达标，午餐外賣到了。',
			{
				expectedScript: 'Hant',
				noInternalScriptSpaces: true,
				checkCjkLatinSpacing: true,
				bgForbiddenTerms: ['午餐外賣'],
			},
			'zh-TW',
			['CoWoS'],
		)
		expect(twBad?.probePass).toBe(false)
		expect(twBad?.scriptPurity).toBeLessThan(0.75)
		expect(twBad?.internalSpaceAnomalyCount).toBeGreaterThan(0)
		expect(twBad?.cjkSpacingAnomalyCount).toBeGreaterThanOrEqual(2)
		expect(twBad?.bgLeakageHits).toBe(1)

		const deComp = evaluateProbeContract(
			'Der Qualitätssicherungs prozess und die Fertigungssteuerung laufen.',
			{
				expectedScript: 'Latn',
				compoundTargets: ['Qualitätssicherungsprozess', 'Fertigungssteuerung'],
				postGapRequiredTerms: ['Fertigungssteuerung'],
				refVerbatim: 'Äh der Qualitätssicherungsprozess und die Fertigungssteuerung laufen.',
				refClean: 'Der Qualitätssicherungsprozess und die Fertigungssteuerung laufen.',
			},
			'de',
		)
		expect(deComp?.probePass).toBe(false)
		expect(deComp?.compoundSplitCount).toBe(1)
		expect(deComp?.postGapSurvived).toBe(true)
		expect(deComp?.cleanErrorRate).toBeLessThan(deComp?.verbatimErrorRate ?? 1)

		// 4) Fixed B-WER / U-WER ruler across 0-hotword vs 1k-distractor arms on identical hypothesis
		const root = mkdtempSync(join(tmpdir(), 'speedo-fixed-ruler-'))
		try {
			const traceDir = join(root, 'traces')
			mkdirSync(traceDir, { recursive: true })
			const sample: ManifestSample = {
				sampleId: 'tw_1',
				tier: 'tier1_golden',
				audio: {
					relativePath: 'tw.wav',
					sha256: 'sha_tw',
					durationMs: 4000,
					sampleRate: 16000,
					speechOnsetMs: 0,
					speechOffsetMs: 3800,
				},
				groundTruth: {
					language: 'en',
					refFormatted: 'Check CoWoS wafer allocation today.',
					refSpoken: 'check cowos wafer allocation today',
					entities: ['CoWoS'],
					probeContract: {
						expectedScript: 'Latn',
						distractorTerms: ['cowork'],
					},
					isNonSpeechFixture: false,
				},
				wordAlignments: [],
				tags: {
					slice: 'tw_semicon',
					subslice: 'en_tw',
					domain: 'semiconductor',
					acoustic: 'clean_dry',
					phenomena: [],
					speakerId: 'spk_tw',
					source: 'synth',
					hasWordAlignments: false,
				},
			}
			writeFileSync(
				join(traceDir, 'tw_1.batch.json'),
				JSON.stringify({
					kind: 'batch_trace',
					sampleId: 'tw_1',
					startedAtIso: '2026-01-01T00:00:00Z',
					callStatus: 'ok',
					wallElapsedMs: 120,
					output: {
						text: 'Check cowork wafer allocation today.',
						rawPayload: {
							body: {
								combinedPhrases: [{ text: 'Check cowork wafer allocation today.' }],
							},
						},
					},
				} satisfies BatchTraceFile),
			)
			const caps = {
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
			}
			const arm0 = scoreRunFromTraces({
				runId: 'arm0',
				mode: 'batch',
				traceDir,
				samples: [sample],
				capabilities: caps,
				batchWallMs: 120,
			})
			const arm1k = scoreRunFromTraces({
				runId: 'arm1k',
				mode: 'batch',
				traceDir,
				samples: [sample],
				capabilities: caps,
				batchWallMs: 120,
				hotwords: ['CoWoS', 'cowork', 'allocation', 'wafer'],
			})
			expect(arm0.sampleScores[0]?.extMetrics?.bWer).toBe(arm1k.sampleScores[0]?.extMetrics?.bWer)
			expect(arm0.sampleScores[0]?.extMetrics?.uWer).toBe(arm1k.sampleScores[0]?.extMetrics?.uWer)
			expect(arm1k.sampleScores[0]?.extMetrics?.distractorFpCount).toBe(1)
			const all1k = arm1k.sliceAggregates.find((s) => s.sliceKey === 'ALL')
			expect(all1k?.extMetrics?.probePassRate).toBe(1)
			expect(all1k?.extMetrics?.distractorFpSum).toBe(1)
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})

	test('P0 probe fixes: postGap T->S/numeral/alias matching, scriptFoldedErrorRate, acceptedEquivalents, and MAI BCP-47 locale hints', async () => {
		// 1) zh-TW Simplified output survives post-gap check (still flags scriptPurity < 0.85 separately)
		const zhTwGap = evaluateProbeContract(
			'现在画面上看到的是南科厂最新的麒麟专案数据。',
			{
				expectedScript: 'Hant',
				postGapRequiredTerms: ['南科廠', '麒麟'],
			},
			'zh-TW',
		)
		expect(zhTwGap?.postGapSurvived).toBe(true)
		expect(zhTwGap?.scriptPurity).toBeLessThan(0.85)
		expect(zhTwGap?.probePass).toBe(false)

		// 2) Japanese Arabic numeral output matches Kanji required term; "|" aliases also work
		const jaGap = evaluateProbeContract(
			'第12条の免責事項が正式に承認されました。',
			{
				postGapRequiredTerms: ['第十二条', '免責事項'],
			},
			'ja',
		)
		expect(jaGap?.postGapSurvived).toBe(true)

		const aliasGap = evaluateProbeContract(
			'Updated Phoenix-East cluster metrics.',
			{
				postGapRequiredTerms: ['Phoenix|Phoenix-East'],
			},
			'en',
		)
		expect(aliasGap?.postGapSurvived).toBe(true)

		// 3) scriptFoldedErrorRate decouples T->S folding & accepted Katakana loanword variants
		expect(
			computeScriptFoldedErrorRate(
				'這批晶圓良率穩定超過百分之九十五',
				'这批晶圆良率稳定超过95%',
				'zh-TW',
			),
		).toBe(0)
		expect(
			computeScriptFoldedErrorRate(
				'本日の architecture review では latency を議論します',
				'本日のアーキテクチャレビューではレイテンシーを議論します',
				'ja',
				[
					{ source: 'architecture review', variants: ['アーキテクチャレビュー'] },
					{ source: 'latency', variants: ['レイテンシー'] },
				],
			),
		).toBe(0)

		// 4) AzureMaiBatchAdapter maps hyphenated & 65-language BCP-47 locales only when explicitly passed
		const seenLocales: Array<string[] | undefined> = []
		const adapter = new AzureMaiBatchAdapter({
			baseUrl: 'https://larky.example.com/mai',
			apiKey: 'lky_test_secret',
			fetchImpl: (async (_url: URL | RequestInfo, init?: RequestInit) => {
				const fd = init?.body as FormData
				const def = JSON.parse(String(fd.get('definition') ?? '{}')) as { locales?: string[] }
				seenLocales.push(def.locales)
				return new Response(JSON.stringify({ combinedPhrases: [{ text: 'ok' }] }), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				})
			}) as unknown as typeof globalThis.fetch,
		})
		const wav = buildCanonicalPcm16MonoWav(new Uint8Array(3200), 16000)
		for (const lang of [
			undefined,
			'zh-TW',
			'as',
			'bs',
			'fil',
			'or',
			'yue',
			'ur',
			'sr',
			'ka',
			'km',
			'lo',
			'mn',
			'si',
			'de-de-en-us',
		]) {
			await adapter.transcribeBatch(
				wav,
				{ sampleId: 'loc', durationMs: 100, sampleRate: 16000 },
				lang ? { language: lang } : {},
				new AbortController().signal,
			)
		}
		expect(seenLocales).toEqual([
			undefined,
			['zh-TW'],
			['as-IN'],
			['bs-BA'],
			['fil-PH'],
			['or-IN'],
			['yue-CN'],
			['ur-PK'],
			['sr-RS'],
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
		])
	})
})
