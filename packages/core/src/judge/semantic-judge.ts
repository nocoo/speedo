import {
	applyAudioArbitrationToExtMetrics,
	AUDIO_ARBITRATION_PROMPT_VERSION,
	computeSampleSemErrorRate,
	DEFAULT_AUDIO_ARBITRATION_MODEL,
	type ManifestSample,
	type SampleScoreRecord,
	SEMANTIC_SEVERITY_WEIGHTS,
	type SemanticJudgeSeverity,
	type SemanticJudgmentRecord,
	type SliceAggregateRecord,
} from '@speedo/shared'

import type { EvalDatabase } from '../db/eval-db.ts'
import { computeRunDimensions } from '../scoring/dimensions.ts'
import { buildSliceAggregatesForRun } from '../scoring/engine.ts'
import { normalizeFormatted, NORMALIZER_VERSION } from '../scoring/normalizer.ts'
import {
	buildCompactDiffSpans,
	computeAudioArbitrationHash,
	computeSemanticPairHash,
	SEMANTIC_JUDGE_PROMPT_VERSION,
} from '../scoring/semantic.ts'

export interface SemanticJudgeBatchItem {
	id: string
	pairHash: string
	language: string
	ref: string
	hyp: string
	ruleMerPct: number
	diffs: string[]
	tradSimpDiffCount: number
}

export interface SemanticJudgeParsedItem {
	id: string
	severity: SemanticJudgeSeverity
	suspectedDirtyGt: boolean
	reason: string
}

export interface RunSemanticJudgeResult {
	runId: string
	promptVersion: string
	judgeModel: string
	totalSpeechSamples: number
	zeroCostPassed: number
	cacheHits: number
	newlyJudged: number
	batchCalls: number
	semMer: number | null
	unifiedMer: number | null
	criticalErrorRate: number | null
	semanticWaivedRate: number | null
	suspectedDirtyGtCount: number
	elapsedMs: number
	sliceAggregates: SliceAggregateRecord[]
}

const VALID_SEVERITIES = new Set<SemanticJudgeSeverity>([
	'equivalent',
	'minor',
	'moderate',
	'critical',
])

const SEMANTIC_SYSTEM_PROMPT = `You are an objective ASR Semantic Adjudicator.
Given a JSON array of speech recognition diff cases (where a rule-based normalizer already stripped formatting/punctuation/fillers and still found differences), classify EACH item into ONE discrete semantic severity tier:

- "equivalent": Identical meaning and intent. Only harmless surface, number/currency/date ITN, acronym/spelling, Traditional vs Simplified Chinese script variance, or harmless synonym phrasing missed by rules.
- "minor": Minor function word, article, tense, plural, discourse particle, or tiny phrasing slip. Core meaning is 100% preserved.
- "moderate": Non-critical content word error. Listener can still recover the intended meaning from context with minor effort.
- "critical": Meaning reversal (dropped/added negation like "not"), wrong key entity/name/number/amount/date/medical/financial term, garbled clause, severe truncation, or hallucination.

Also set "suspectedDirtyGt": true ONLY if the ASR hypothesis is clearly more grammatical and coherent than an obviously broken, truncated, or mis-annotated ground-truth "ref". Otherwise false.

Return ONLY valid JSON with exact schema:
{"items":[{"id":"0","severity":"equivalent|minor|moderate|critical","suspectedDirtyGt":false,"reason":"<=16 words concise reason"}]}
Every input "id" MUST appear once in "items". No extra commentary outside JSON.`

export function parseSemanticBatchResponse(
	rawText: string,
	expectedIds: readonly string[],
): SemanticJudgeParsedItem[] {
	const cleaned = rawText
		.trim()
		.replace(/^```(?:json)?\s*/i, '')
		.replace(/\s*```$/i, '')
		.trim()

	const startIdx = cleaned.indexOf('{')
	const endIdx = cleaned.lastIndexOf('}')
	if (startIdx < 0 || endIdx <= startIdx) {
		throw new Error('Magpie semantic judge returned non-JSON payload')
	}

	const parsed = JSON.parse(cleaned.slice(startIdx, endIdx + 1)) as {
		items?: Array<{
			id?: unknown
			severity?: unknown
			suspectedDirtyGt?: unknown
			reason?: unknown
		}>
	}
	if (!Array.isArray(parsed.items)) {
		throw new Error('Magpie semantic judge JSON missing "items" array')
	}

	const expectedSet = new Set(expectedIds)
	const byId = new Map<string, SemanticJudgeParsedItem>()
	for (const raw of parsed.items) {
		const id = String(raw.id ?? '').trim()
		if (!expectedSet.has(id)) continue
		const sev = String(raw.severity ?? '')
			.trim()
			.toLowerCase() as SemanticJudgeSeverity
		if (!VALID_SEVERITIES.has(sev)) {
			throw new Error(`Invalid semantic severity '${String(raw.severity)}' for item '${id}'`)
		}
		byId.set(id, {
			id,
			severity: sev,
			suspectedDirtyGt: Boolean(raw.suspectedDirtyGt),
			reason: String(raw.reason ?? '')
				.trim()
				.slice(0, 200),
		})
	}

	const missing = expectedIds.filter((id) => !byId.has(id))
	if (missing.length > 0) {
		throw new Error(`Magpie semantic judge omitted ${missing.length} item(s): ${missing.join(',')}`)
	}

	return expectedIds.map((id) => byId.get(id) as SemanticJudgeParsedItem)
}

export function buildMockSemanticVerdicts(
	items: readonly SemanticJudgeBatchItem[],
): SemanticJudgeParsedItem[] {
	return items.map((item) => {
		if (item.tradSimpDiffCount > 0 && item.ruleMerPct <= 15) {
			return {
				id: item.id,
				severity: 'equivalent',
				suspectedDirtyGt: false,
				reason: 'Script variant only (Traditional/Simplified Chinese); meaning identical.',
			}
		}
		if (item.ruleMerPct <= 8) {
			return {
				id: item.id,
				severity: 'minor',
				suspectedDirtyGt: false,
				reason: 'Minor function-word or phrasing difference; intent preserved.',
			}
		}
		if (item.ruleMerPct <= 22) {
			return {
				id: item.id,
				severity: 'moderate',
				suspectedDirtyGt: false,
				reason: 'Secondary content word mismatch; meaning recoverable.',
			}
		}
		return {
			id: item.id,
			severity: 'critical',
			suspectedDirtyGt: false,
			reason: 'High semantic distortion or missing key content.',
		}
	})
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export async function invokeMagpieSemanticBatch(params: {
	baseUrl: string
	model: string
	apiKey: string
	items: readonly SemanticJudgeBatchItem[]
	mockMode?: boolean
	fetchImpl?: FetchLike
}): Promise<SemanticJudgeParsedItem[]> {
	if (params.items.length === 0) return []
	if (params.mockMode) {
		return buildMockSemanticVerdicts(params.items)
	}

	const fetchFn = params.fetchImpl ?? globalThis.fetch
	const headers: Record<string, string> = { 'Content-Type': 'application/json' }
	if (params.apiKey.trim()) {
		headers.Authorization = `Bearer ${params.apiKey.trim()}`
	}

	const userPayload = params.items.map((item) => ({
		id: item.id,
		lang: item.language,
		ref: item.ref,
		hyp: item.hyp,
		ruleMerPct: Number(item.ruleMerPct.toFixed(1)),
		diffs: item.diffs,
		...(item.tradSimpDiffCount > 0 ? { tradSimpDiffs: item.tradSimpDiffCount } : {}),
	}))

	const res = await fetchFn(`${params.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
		method: 'POST',
		headers,
		body: JSON.stringify({
			model: params.model || 'group/workflow',
			temperature: 0,
			stream: false,
			messages: [
				{ role: 'system', content: SEMANTIC_SYSTEM_PROMPT },
				{
					role: 'user',
					content: `Adjudicate the following ${userPayload.length} ASR diff items:\n${JSON.stringify(userPayload)}`,
				},
			],
		}),
		signal: AbortSignal.timeout(120_000),
	})

	if (!res.ok) {
		throw new Error(`Magpie semantic judge HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
	}

	const bodyText = await res.text()
	const content = extractChatCompletionContent(bodyText)
	return parseSemanticBatchResponse(
		content,
		params.items.map((it) => it.id),
	)
}

export function extractChatCompletionContent(bodyText: string): string {
	const trimmed = bodyText.trim()
	if (trimmed.startsWith('data:')) {
		let assembled = ''
		for (const rawLine of trimmed.split('\n')) {
			const line = rawLine.trim()
			if (!line.startsWith('data:')) continue
			const dataStr = line.slice(5).trim()
			if (!dataStr || dataStr === '[DONE]') continue
			const chunk = JSON.parse(dataStr) as {
				error?: { message?: string }
				choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>
			}
			if (chunk.error) {
				throw new Error(`Magpie upstream error: ${String(chunk.error.message ?? 'unknown')}`)
			}
			assembled += chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content ?? ''
		}
		return assembled
	}

	const payload = JSON.parse(trimmed) as {
		error?: { message?: string }
		choices?: Array<{ message?: { content?: string } }>
	}
	if (payload.error) {
		throw new Error(`Magpie upstream error: ${String(payload.error.message ?? 'unknown')}`)
	}
	const content = payload.choices?.[0]?.message?.content ?? ''
	if (!content.trim()) {
		throw new Error('Magpie semantic judge returned empty content')
	}
	return content
}

export async function judgeRunSemantics(params: {
	evalDb: EvalDatabase
	runId: string
	samples: readonly ManifestSample[]
	baseUrl: string
	model: string
	apiKey: string
	mockMode?: boolean
	force?: boolean
	batchSize?: number
	promptVersion?: string
	audioArbModel?: string
	fetchImpl?: FetchLike
	onStart?: (info: { totalDiffs: number; cachedCount: number; pendingCount: number }) => void
	onProgress?: (info: { judged: number; total: number }) => void
}): Promise<RunSemanticJudgeResult> {
	const t0 = performance.now()
	const run = params.evalDb.getRun(params.runId)
	if (!run) {
		throw new Error(`Run '${params.runId}' not found`)
	}

	const promptVersion = params.promptVersion ?? SEMANTIC_JUDGE_PROMPT_VERSION
	const judgeModel = params.model || 'group/workflow'
	const batchSize = Math.max(1, Math.min(25, params.batchSize ?? 12))
	const samplesById = new Map(params.samples.map((s) => [s.sampleId, s]))
	const scores = params.evalDb.getSampleScores(params.runId)
	const cache = params.force
		? new Map<string, SemanticJudgmentRecord>()
		: params.evalDb.getSemanticJudgmentMap(promptVersion)

	let totalSpeechSamples = 0
	let zeroCostPassed = 0
	let cacheHits = 0
	const pendingByHash = new Map<string, SemanticJudgeBatchItem>()
	const scorePairHashes = new Map<string, string>()

	for (const s of scores) {
		const meta = samplesById.get(s.sampleId)
		if (!meta || meta.groundTruth.isNonSpeechFixture) continue
		if (s.callStatus === 'timeout' || s.callStatus === 'error') continue
		if (s.normN === null || s.normN <= 0) continue

		totalSpeechSamples++
		if (s.normErrorRate === 0 || s.callStatus === 'empty') {
			zeroCostPassed++
			continue
		}

		const refFmt = normalizeFormatted(meta.groundTruth.refFormatted)
		const hypRaw = s.hypRaw ?? ''
		const pairHash = computeSemanticPairHash({
			language: meta.groundTruth.language,
			normalizerVersion: run.normalizerVersion || NORMALIZER_VERSION,
			promptVersion,
			refFormatted: refFmt,
			hypRaw,
		})
		scorePairHashes.set(s.sampleId, pairHash)

		if (cache.has(pairHash)) {
			cacheHits++
			continue
		}

		if (!pendingByHash.has(pairHash)) {
			pendingByHash.set(pairHash, {
				id: String(pendingByHash.size),
				pairHash,
				language: meta.groundTruth.language,
				ref: refFmt,
				hyp: hypRaw,
				ruleMerPct: (s.normErrorRate ?? 0) * 100,
				diffs: buildCompactDiffSpans(s.normAlignment, 20),
				tradSimpDiffCount: s.extMetrics?.tradSimpDiffCount ?? 0,
			})
		}
	}

	const pendingList = [...pendingByHash.values()]
	const totalDiffs = cacheHits + pendingList.length
	params.onStart?.({
		totalDiffs,
		cachedCount: cacheHits,
		pendingCount: pendingList.length,
	})

	let newlyJudged = 0
	let batchCalls = 0
	for (let offset = 0; offset < pendingList.length; offset += batchSize) {
		const slice = pendingList.slice(offset, offset + batchSize).map((item, idx) => ({
			...item,
			id: String(idx),
		}))
		batchCalls++
		const verdicts = await invokeMagpieSemanticBatch({
			baseUrl: params.baseUrl,
			model: judgeModel,
			apiKey: params.apiKey,
			items: slice,
			mockMode: params.mockMode,
			fetchImpl: params.fetchImpl,
		})

		const nowIso = new Date().toISOString()
		const toPersist: SemanticJudgmentRecord[] = []
		for (let i = 0; i < slice.length; i++) {
			const item = slice[i]
			const verdict = verdicts[i]
			if (!item || !verdict) continue
			const rec: SemanticJudgmentRecord = {
				pairHash: item.pairHash,
				judgeModel,
				promptVersion,
				severity: verdict.severity,
				semWeight: SEMANTIC_SEVERITY_WEIGHTS[verdict.severity],
				suspectedDirtyGt: verdict.suspectedDirtyGt,
				reason: verdict.reason,
				judgedAt: nowIso,
			}
			cache.set(rec.pairHash, rec)
			toPersist.push(rec)
		}
		params.evalDb.upsertSemanticJudgments(toPersist)
		newlyJudged += toPersist.length
		params.onProgress?.({ judged: cacheHits + newlyJudged, total: totalDiffs })
	}

	const audioArbMap = params.evalDb.getAudioArbitrationMap(AUDIO_ARBITRATION_PROMPT_VERSION)
	const audioArbModel = params.audioArbModel?.trim() || DEFAULT_AUDIO_ARBITRATION_MODEL

	const attachCachedAudioArb = (
		score: SampleScoreRecord,
		meta: ManifestSample,
	): SampleScoreRecord => {
		if (audioArbMap.size === 0) return score
		let arb = score.extMetrics?.audioArbHash
			? audioArbMap.get(score.extMetrics.audioArbHash)
			: undefined
		if (!arb && meta.audio.sha256.trim()) {
			const hash = computeAudioArbitrationHash({
				datasetId: run.datasetId,
				sampleId: meta.sampleId,
				audioSha256: meta.audio.sha256.trim(),
				refFormatted: normalizeFormatted(meta.groundTruth.refFormatted),
				hypRaw: score.hypRaw ?? '',
				judgeModel: score.extMetrics?.audioArbModel?.trim() || audioArbModel,
				promptVersion: AUDIO_ARBITRATION_PROMPT_VERSION,
			})
			arb = audioArbMap.get(hash)
		}
		if (!arb) return score
		return {
			...score,
			extMetrics: applyAudioArbitrationToExtMetrics({
				ext: score.extMetrics,
				arbitration: arb,
				isNonSpeechFixture: meta.groundTruth.isNonSpeechFixture,
			}),
		}
	}

	// Attach verdicts onto sample scores and recompute slice aggregates
	const updatedScores: SampleScoreRecord[] = scores.map((s) => {
		const meta = samplesById.get(s.sampleId)
		if (!meta) return s
		if (meta.groundTruth.isNonSpeechFixture) {
			return attachCachedAudioArb(
				{
					...s,
					extMetrics: {
						...(s.extMetrics ?? {}),
						semanticJudgeSeverity: s.falseEmission > 0 ? 'critical' : 'equivalent',
						semErrorRate: s.falseEmission > 0 ? 1 : 0,
						suspectedDirtyGt: false,
					},
				},
				meta,
			)
		}
		if (s.callStatus === 'timeout' || s.callStatus === 'error' || !s.normN) {
			return s
		}
		if (s.normErrorRate === 0) {
			return attachCachedAudioArb(
				{
					...s,
					extMetrics: {
						...(s.extMetrics ?? {}),
						semanticJudgeSeverity: 'equivalent',
						semErrorRate: 0,
						suspectedDirtyGt: false,
					},
				},
				meta,
			)
		}
		if (s.callStatus === 'empty') {
			return attachCachedAudioArb(
				{
					...s,
					extMetrics: {
						...(s.extMetrics ?? {}),
						semanticJudgeSeverity: 'critical',
						semErrorRate: 1,
						suspectedDirtyGt: false,
						semanticReason: 'Empty transcript on speech audio.',
					},
				},
				meta,
			)
		}

		const pairHash = scorePairHashes.get(s.sampleId)
		const judgment = pairHash ? cache.get(pairHash) : undefined
		if (!judgment) return attachCachedAudioArb(s, meta)
		return attachCachedAudioArb(
			{
				...s,
				extMetrics: {
					...(s.extMetrics ?? {}),
					semanticPairHash: pairHash,
					semanticJudgeSeverity: judgment.severity,
					semErrorRate: computeSampleSemErrorRate(s.normErrorRate ?? 0, judgment.severity, s.normN),
					suspectedDirtyGt: judgment.suspectedDirtyGt,
					semanticReason: judgment.reason,
					textSemanticJudgeSeverity: undefined,
					textSemErrorRate: undefined,
				},
			},
			meta,
		)
	})

	const sliceAggregates = buildSliceAggregatesForRun({
		runId: params.runId,
		sampleScores: updatedScores,
		samplesById,
		batchWallMs: run.batchWallMs,
		semanticPromptVersion: promptVersion,
	})
	const semDimensions = computeRunDimensions({
		runId: params.runId,
		sampleScores: updatedScores,
		samplesById,
		dimensions: ['sem_mer'],
		semanticPromptVersion: promptVersion,
		judgeModel,
	})

	params.evalDb.patchRunSampleExtMetricsAndDimensions({
		runId: params.runId,
		sampleScores: updatedScores,
		sliceAggregates,
		dimensionId: 'sem_mer',
		dimensionRecords: semDimensions,
		semanticJudgeVersion: promptVersion,
	})

	const allSlice = sliceAggregates.find((a) => a.sliceKey === 'ALL')
	const ext = allSlice?.extMetrics
	return {
		runId: params.runId,
		promptVersion,
		judgeModel,
		totalSpeechSamples,
		zeroCostPassed,
		cacheHits,
		newlyJudged,
		batchCalls,
		semMer: ext?.semMer ?? null,
		unifiedMer: ext?.unifiedMer ?? null,
		criticalErrorRate: ext?.criticalErrorRate ?? null,
		semanticWaivedRate: ext?.semanticWaivedRate ?? null,
		suspectedDirtyGtCount: ext?.suspectedDirtyGtCount ?? 0,
		elapsedMs: Number((performance.now() - t0).toFixed(1)),
		sliceAggregates,
	}
}
