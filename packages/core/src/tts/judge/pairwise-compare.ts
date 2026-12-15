import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TtsAbVoteRecord, TtsManifestSample, TtsRunRecord } from '@speedo/shared'
import { fetchWithRetry } from '../../adapters/http-retry.ts'
import { resolveTtsRunArtifactDir } from '../../config/paths.ts'
import type { SuiteSourceInput } from '../../dataset/loader.ts'
import type { EvalDatabase } from '../../db/eval-db.ts'
import { loadTtsDatasetBundle } from '../dataset/loader.ts'

export interface TtsPairedMetricCI {
	metric: string
	pairedCount: number
	meanA: number | null
	meanB: number | null
	delta: number | null
	ci95Low: number | null
	ci95High: number | null
	pValue: number | null
	significant: boolean
}

export interface TtsPairwiseAbResult {
	sampleId: string
	winner: TtsAbVoteRecord['winner']
	positionFlipped: boolean
	forwardWinner: TtsAbVoteRecord['winner']
	reverseWinner: TtsAbVoteRecord['winner'] | null
	rationale: string
}

export interface TtsRunCompareResponse {
	baselineRun: TtsRunRecord
	candidateRun: TtsRunRecord
	pairedSampleCount: number
	metrics: Record<string, TtsPairedMetricCI>
	abSummary: {
		totalVotes: number
		humanVotes: number
		aiPairwiseVotes: number
		winsA: number
		winsB: number
		ties: number
		bothBad: number
		winRateB: number | null
		winRateBCi95Low: number | null
		winRateBCi95High: number | null
	}
	pairwiseSamples?: TtsPairwiseAbResult[]
	warnings: string[]
}

function createSeededRng(seedStr: string): (limit: number) => number {
	let h = 2166136261
	for (let i = 0; i < seedStr.length; i++) {
		h ^= seedStr.charCodeAt(i)
		h = Math.imul(h, 16777619)
	}
	let state = h >>> 0
	return (limit: number) => {
		state ^= state << 13
		state ^= state >>> 17
		state ^= state << 5
		return ((state >>> 0) / 4294967296) * limit
	}
}

export function pairedMetricBootstrap(
	valuesA: readonly number[],
	valuesB: readonly number[],
	metric: string,
	seedKey: string,
	iterations = 2000,
): TtsPairedMetricCI {
	const n = Math.min(valuesA.length, valuesB.length)
	if (n === 0) {
		return {
			metric,
			pairedCount: 0,
			meanA: null,
			meanB: null,
			delta: null,
			ci95Low: null,
			ci95High: null,
			pValue: null,
			significant: false,
		}
	}

	let sumA = 0
	let sumB = 0
	const diffs = new Float64Array(n)
	for (let i = 0; i < n; i++) {
		const a = valuesA[i] ?? 0
		const b = valuesB[i] ?? 0
		sumA += a
		sumB += b
		diffs[i] = b - a
	}
	const meanA = sumA / n
	const meanB = sumB / n
	const observedDelta = meanB - meanA

	const rng = createSeededRng(seedKey)
	const bootDeltas = new Float64Array(iterations)
	let leZero = 0
	let geZero = 0

	for (let b = 0; b < iterations; b++) {
		let sumDiff = 0
		for (let i = 0; i < n; i++) {
			const idx = Math.floor(rng(n))
			sumDiff += diffs[idx] ?? 0
		}
		const d = sumDiff / n
		bootDeltas[b] = d
		if (d <= 0) leZero++
		if (d >= 0) geZero++
	}

	bootDeltas.sort()
	const ci95Low = bootDeltas[Math.floor(0.025 * (iterations - 1))] ?? observedDelta
	const ci95High = bootDeltas[Math.floor(0.975 * (iterations - 1))] ?? observedDelta
	const pValue = Math.min(1, (2 * Math.min(leZero, geZero)) / iterations)

	return {
		metric,
		pairedCount: n,
		meanA: Number(meanA.toFixed(4)),
		meanB: Number(meanB.toFixed(4)),
		delta: Number(observedDelta.toFixed(4)),
		ci95Low: Number(ci95Low.toFixed(4)),
		ci95High: Number(ci95High.toFixed(4)),
		pValue: Number(pValue.toFixed(4)),
		significant: (ci95Low > 0 && ci95High > 0) || (ci95Low < 0 && ci95High < 0),
	}
}

function flipAbWinner(w: TtsAbVoteRecord['winner']): TtsAbVoteRecord['winner'] {
	if (w === 'a') return 'b'
	if (w === 'b') return 'a'
	return w
}

function normalizeAbWinner(raw: unknown): TtsAbVoteRecord['winner'] {
	const v = String(raw ?? '')
		.trim()
		.toLowerCase()
	if (v === 'a' || v === 'clip_a' || v === 'first') return 'a'
	if (v === 'b' || v === 'clip_b' || v === 'second') return 'b'
	if (v === 'both_bad') return 'both_bad'
	return 'tie'
}

async function callPairwiseGeminiPass(options: {
	sample: TtsManifestSample
	firstWav: Uint8Array
	secondWav: Uint8Array
	geminiApiKey: string
	geminiBaseUrl: string
	geminiModel: string
	fetchImpl: typeof globalThis.fetch
	signal?: AbortSignal
}): Promise<{ winner: TtsAbVoteRecord['winner']; rationale: string }> {
	const baseUrl = options.geminiBaseUrl.replace(/\/+$/, '')
	const endpoint = `${baseUrl}/models/${encodeURIComponent(options.geminiModel)}:generateContent`
	const b64First = Buffer.from(options.firstWav).toString('base64')
	const b64Second = Buffer.from(options.secondWav).toString('base64')
	const prompt = [
		'Compare Clip A (first audio) and Clip B (second audio) for the same target script.',
		'Evaluate naturalness, prosody, cleanliness, mid-clip voice/room consistency, and pronunciation accuracy.',
		`Target script:\n"""\n${options.sample.text}\n"""`,
		'Return STRICT JSON only: {"winner":"a"|"b"|"tie"|"both_bad","rationale":"brief reason"}.',
	].join('\n')

	const body = JSON.stringify({
		contents: [
			{
				parts: [
					{ inlineData: { mimeType: 'audio/wav', data: b64First } },
					{ inlineData: { mimeType: 'audio/wav', data: b64Second } },
					{ text: prompt },
				],
			},
		],
		generationConfig: { temperature: 0, responseMimeType: 'application/json' },
	})
	const res = await fetchWithRetry(
		() =>
			options.fetchImpl(endpoint, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'x-goog-api-key': options.geminiApiKey,
				},
				body,
				signal: options.signal,
			}),
		{ signal: options.signal },
	)
	if (!res.ok) {
		throw new Error(`Gemini Pairwise HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
	}
	const payload = (await res.json()) as {
		candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
	}
	const rawText = (payload.candidates?.[0]?.content?.parts ?? [])
		.map((p) => p.text ?? '')
		.join('\n')
		.trim()
	const firstBrace = rawText.indexOf('{')
	const lastBrace = rawText.lastIndexOf('}')
	const parsed = JSON.parse(
		firstBrace >= 0 && lastBrace > firstBrace ? rawText.slice(firstBrace, lastBrace + 1) : rawText,
	) as Record<string, unknown>

	return {
		winner: normalizeAbWinner(parsed.winner),
		rationale: typeof parsed.rationale === 'string' ? parsed.rationale.trim() : '',
	}
}

export async function judgePairwiseAudioLlm(options: {
	sample: TtsManifestSample
	wavA: Uint8Array
	wavB: Uint8Array
	geminiApiKey: string
	geminiBaseUrl?: string
	geminiModel?: string
	bidirectional?: boolean
	mockEnabled: boolean
	fetchImpl?: typeof globalThis.fetch
	signal?: AbortSignal
}): Promise<TtsPairwiseAbResult> {
	if (options.mockEnabled) {
		const winner: TtsAbVoteRecord['winner'] =
			options.wavB.byteLength > options.wavA.byteLength
				? 'b'
				: options.wavA.byteLength > options.wavB.byteLength
					? 'a'
					: 'tie'
		return {
			sampleId: options.sample.sampleId,
			winner,
			positionFlipped: false,
			forwardWinner: winner,
			reverseWinner: options.bidirectional !== false ? winner : null,
			rationale: 'Deterministic mock pairwise preference',
		}
	}

	if (!options.geminiApiKey) {
		throw new Error('Gemini API key is required for Pairwise Audio-LLM comparison')
	}

	const fetchFn = options.fetchImpl ?? globalThis.fetch
	const geminiBaseUrl = options.geminiBaseUrl ?? 'https://generativelanguage.googleapis.com/v1beta'
	const geminiModel = options.geminiModel ?? 'gemini-2.5-flash'
	const bidirectional = options.bidirectional !== false

	const forward = await callPairwiseGeminiPass({
		sample: options.sample,
		firstWav: options.wavA,
		secondWav: options.wavB,
		geminiApiKey: options.geminiApiKey,
		geminiBaseUrl,
		geminiModel,
		fetchImpl: fetchFn,
		signal: options.signal,
	})

	if (!bidirectional) {
		return {
			sampleId: options.sample.sampleId,
			winner: forward.winner,
			positionFlipped: false,
			forwardWinner: forward.winner,
			reverseWinner: null,
			rationale: forward.rationale,
		}
	}

	const reverseRaw = await callPairwiseGeminiPass({
		sample: options.sample,
		firstWav: options.wavB,
		secondWav: options.wavA,
		geminiApiKey: options.geminiApiKey,
		geminiBaseUrl,
		geminiModel,
		fetchImpl: fetchFn,
		signal: options.signal,
	})
	const reverseWinner = flipAbWinner(reverseRaw.winner)

	// EmergentTTS-Eval debiasing: contradictory directional winners collapse to tie
	if (
		forward.winner !== reverseWinner &&
		((forward.winner === 'a' && reverseWinner === 'b') ||
			(forward.winner === 'b' && reverseWinner === 'a'))
	) {
		return {
			sampleId: options.sample.sampleId,
			winner: 'tie',
			positionFlipped: true,
			forwardWinner: forward.winner,
			reverseWinner,
			rationale: `Position-inconsistent flip (${forward.winner} vs ${reverseWinner}); normalized to tie`,
		}
	}

	return {
		sampleId: options.sample.sampleId,
		winner: forward.winner === reverseWinner ? forward.winner : 'tie',
		positionFlipped: false,
		forwardWinner: forward.winner,
		reverseWinner,
		rationale: forward.rationale || reverseRaw.rationale,
	}
}

export function compareTtsRuns(options: {
	evalDb: EvalDatabase
	baselineRunId: string
	candidateRunId: string
	iterations?: number
}): TtsRunCompareResponse {
	const baselineRun = options.evalDb.tts.getRun(options.baselineRunId)
	const candidateRun = options.evalDb.tts.getRun(options.candidateRunId)
	if (!baselineRun) throw new Error(`Baseline TTS run '${options.baselineRunId}' not found`)
	if (!candidateRun) throw new Error(`Candidate TTS run '${options.candidateRunId}' not found`)

	const iterations = options.iterations ?? 2000
	const baseScores = options.evalDb.tts.listSampleScores(baselineRun.runId)
	const candScores = options.evalDb.tts.listSampleScores(candidateRun.runId)
	const candByKey = new Map(candScores.map((s) => [`${s.sampleId}::${s.repeatIndex}`, s]))

	const baseHumanByKey = new Map(
		options.evalDb.tts
			.listHumanRatingsForRun(baselineRun.runId)
			.map((h) => [`${h.sampleId}::${h.repeatIndex}`, h.score05]),
	)
	const candHumanByKey = new Map(
		options.evalDb.tts
			.listHumanRatingsForRun(candidateRun.runId)
			.map((h) => [`${h.sampleId}::${h.repeatIndex}`, h.score05]),
	)

	const pairs: Array<{
		key: string
		a: (typeof baseScores)[number]
		b: (typeof candScores)[number]
	}> = []
	for (const a of baseScores) {
		if (a.callStatus !== 'ok') continue
		const key = `${a.sampleId}::${a.repeatIndex}`
		const b = candByKey.get(key)
		if (b && b.callStatus === 'ok') {
			pairs.push({ key, a, b })
		}
	}

	const collectNumPair = (
		getter: (s: (typeof baseScores)[number], key: string, side: 'a' | 'b') => number | null,
	): [number[], number[]] => {
		const va: number[] = []
		const vb: number[] = []
		for (const p of pairs) {
			const valA = getter(p.a, p.key, 'a')
			const valB = getter(p.b, p.key, 'b')
			if (valA !== null && valB !== null) {
				va.push(valA)
				vb.push(valB)
			}
		}
		return [va, vb]
	}

	const metricDefs: Array<
		[string, (s: (typeof baseScores)[number], k: string, side: 'a' | 'b') => number | null]
	> = [
		['sttNormMer', (s) => s.sttNormMer],
		['lufsIntegrated', (s) => s.lufsIntegrated],
		['snrDb', (s) => s.snrDb],
		['audioJudgeOverall', (s) => s.audioJudgeOverall],
		['ttfaMs', (s) => s.ttfaMs],
		['rtf', (s) => s.rtf],
		[
			'humanMos',
			(_s, k, side) =>
				side === 'a' ? (baseHumanByKey.get(k) ?? null) : (candHumanByKey.get(k) ?? null),
		],
	]

	const metrics: Record<string, TtsPairedMetricCI> = {}
	for (const [name, getter] of metricDefs) {
		const [va, vb] = collectNumPair(getter)
		metrics[name] = pairedMetricBootstrap(
			va,
			vb,
			name,
			`${baselineRun.runId}:${candidateRun.runId}:${name}`,
			iterations,
		)
	}

	const allVotes = options.evalDb.tts
		.listAbVotes({ datasetId: baselineRun.datasetId })
		.filter(
			(v) =>
				(v.runAId === baselineRun.runId && v.runBId === candidateRun.runId) ||
				(v.runAId === candidateRun.runId && v.runBId === baselineRun.runId),
		)

	let winsA = 0
	let winsB = 0
	let ties = 0
	let bothBad = 0
	let humanVotes = 0
	let aiPairwiseVotes = 0
	const voteScoresA: number[] = []
	const voteScoresB: number[] = []

	for (const v of allVotes) {
		if (v.source === 'human') humanVotes++
		else aiPairwiseVotes++
		const normalizedWinner = v.runAId === baselineRun.runId ? v.winner : flipAbWinner(v.winner)
		if (normalizedWinner === 'a') {
			winsA++
			voteScoresA.push(1)
			voteScoresB.push(0)
		} else if (normalizedWinner === 'b') {
			winsB++
			voteScoresA.push(0)
			voteScoresB.push(1)
		} else if (normalizedWinner === 'tie') {
			ties++
			voteScoresA.push(0.5)
			voteScoresB.push(0.5)
		} else {
			bothBad++
		}
	}

	const voteBoot = pairedMetricBootstrap(
		voteScoresA,
		voteScoresB,
		'winRate',
		`${baselineRun.runId}:${candidateRun.runId}:ab`,
		iterations,
	)

	const warnings: string[] = []
	if (baselineRun.datasetId !== candidateRun.datasetId) {
		warnings.push(
			`Runs target different suites (${baselineRun.datasetId} vs ${candidateRun.datasetId})`,
		)
	}
	const baseBackend = baseScores.find((s) => s.audioJudgeBackend)?.audioJudgeBackend
	const candBackend = candScores.find((s) => s.audioJudgeBackend)?.audioJudgeBackend
	if (baseBackend && candBackend && baseBackend !== candBackend) {
		warnings.push(`Audio-LLM judge backends differ (${baseBackend} vs ${candBackend})`)
	}

	return {
		baselineRun,
		candidateRun,
		pairedSampleCount: pairs.length,
		metrics,
		abSummary: {
			totalVotes: allVotes.length,
			humanVotes,
			aiPairwiseVotes,
			winsA,
			winsB,
			ties,
			bothBad,
			winRateB: voteBoot.meanB,
			winRateBCi95Low: voteBoot.ci95Low !== null ? Math.max(0, 0.5 + voteBoot.ci95Low / 2) : null,
			winRateBCi95High:
				voteBoot.ci95High !== null ? Math.min(1, 0.5 + voteBoot.ci95High / 2) : null,
		},
		warnings,
	}
}

export async function runPairwiseComparisonForRuns(options: {
	evalDb: EvalDatabase
	ttsSuiteSources: string | readonly string[] | readonly SuiteSourceInput[]
	ttsRunsRoot: string
	baselineRunId: string
	candidateRunId: string
	geminiApiKey: string
	geminiBaseUrl?: string
	geminiModel?: string
	bidirectional?: boolean
	persistVotes?: boolean
	mockEnabled: boolean
	fetchImpl?: typeof globalThis.fetch
	signal?: AbortSignal
}): Promise<TtsRunCompareResponse> {
	const baseRun = options.evalDb.tts.getRun(options.baselineRunId)
	const candRun = options.evalDb.tts.getRun(options.candidateRunId)
	if (!baseRun) throw new Error(`Baseline TTS run '${options.baselineRunId}' not found`)
	if (!candRun) throw new Error(`Candidate TTS run '${options.candidateRunId}' not found`)

	const bundle = loadTtsDatasetBundle(options.ttsSuiteSources, baseRun.datasetId)
	const sampleById = new Map(bundle.samples.map((s) => [s.sampleId, s]))
	const baseDir = resolveTtsRunArtifactDir(baseRun.artifactDir, options.ttsRunsRoot, baseRun.runId)
	const candDir = resolveTtsRunArtifactDir(candRun.artifactDir, options.ttsRunsRoot, candRun.runId)

	const baseScores = options.evalDb.tts.listSampleScores(baseRun.runId)
	const candByKey = new Map(
		options.evalDb.tts
			.listSampleScores(candRun.runId)
			.map((s) => [`${s.sampleId}::${s.repeatIndex}`, s]),
	)

	const pairwiseSamples: TtsPairwiseAbResult[] = []
	for (const a of baseScores) {
		if (a.callStatus !== 'ok' || !a.audioRelPath) continue
		const b = candByKey.get(`${a.sampleId}::${a.repeatIndex}`)
		if (!b || b.callStatus !== 'ok' || !b.audioRelPath) continue
		const sample = sampleById.get(a.sampleId)
		const wavAPath = join(baseDir, a.audioRelPath)
		const wavBPath = join(candDir, b.audioRelPath)
		if (!sample || !existsSync(wavAPath) || !existsSync(wavBPath)) continue

		const res = await judgePairwiseAudioLlm({
			sample,
			wavA: new Uint8Array(readFileSync(wavAPath)),
			wavB: new Uint8Array(readFileSync(wavBPath)),
			geminiApiKey: options.geminiApiKey,
			geminiBaseUrl: options.geminiBaseUrl,
			geminiModel: options.geminiModel,
			bidirectional: options.bidirectional,
			mockEnabled: options.mockEnabled,
			fetchImpl: options.fetchImpl,
			signal: options.signal,
		})
		pairwiseSamples.push(res)

		if (options.persistVotes !== false && a.repeatIndex === 0) {
			options.evalDb.tts.insertAbVote({
				voteId: `ab_${randomBytes(6).toString('hex')}`,
				datasetId: baseRun.datasetId,
				sampleId: a.sampleId,
				runAId: baseRun.runId,
				runBId: candRun.runId,
				winner: res.winner,
				source: 'audio_llm_pairwise',
				loudnessMatched: true,
				note: res.rationale,
				createdAt: new Date().toISOString(),
			})
		}
	}

	const summary = compareTtsRuns({
		evalDb: options.evalDb,
		baselineRunId: baseRun.runId,
		candidateRunId: candRun.runId,
	})
	return {
		...summary,
		pairwiseSamples,
	}
}
