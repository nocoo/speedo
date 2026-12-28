import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
	applyAudioArbitrationToExtMetrics,
	AUDIO_ARBITRATION_PROMPT_VERSION,
	type AudioArbitrationOutcome,
	type AudioArbitrationRecord,
	type AudioArbitrationScope,
	classifyAudioArbitrationOutcome,
	DEFAULT_AUDIO_ARBITRATION_MODEL,
	isDisputedForAudioArbitration,
	type ManifestSample,
	type SampleScoreRecord,
	type SemanticJudgeSeverity,
	type SliceAggregateRecord,
} from '@speedo/shared'

import type { EvalDatabase } from '../db/eval-db.ts'
import { computeRunDimensions } from '../scoring/dimensions.ts'
import { buildSliceAggregatesForRun } from '../scoring/engine.ts'
import { normalizeFormatted } from '../scoring/normalizer.ts'
import { computeAudioArbitrationHash } from '../scoring/semantic.ts'
import type { FetchLike } from './semantic-judge.ts'

export { computeAudioArbitrationHash }

export const MAX_AUDIO_ARBITRATION_BYTES = 15 * 1024 * 1024

const VALID_SEVERITIES = new Set<SemanticJudgeSeverity>([
	'equivalent',
	'minor',
	'moderate',
	'critical',
])

export function selectAudioArbitrationCandidates(params: {
	scores: readonly SampleScoreRecord[]
	samplesById: ReadonlyMap<string, ManifestSample>
	scope?: AudioArbitrationScope
	sampleIds?: readonly string[]
}): Array<{ score: SampleScoreRecord; sample: ManifestSample }> {
	const scope = params.scope ?? 'disputed'
	const explicitIds = params.sampleIds?.length ? new Set(params.sampleIds) : null
	const out: Array<{ score: SampleScoreRecord; sample: ManifestSample }> = []

	for (const score of params.scores) {
		if (score.callStatus === 'timeout' || score.callStatus === 'error') continue
		const sample = params.samplesById.get(score.sampleId)
		if (!sample) continue

		if (explicitIds) {
			if (explicitIds.has(score.sampleId)) out.push({ score, sample })
			continue
		}

		if (scope === 'disputed') {
			if (isDisputedForAudioArbitration(score, sample)) out.push({ score, sample })
		} else if (scope === 'dirty_gt') {
			if (sample.groundTruth.isNonSpeechFixture) {
				if (score.falseEmission > 0 || score.extMetrics?.suspectedDirtyGt) {
					out.push({ score, sample })
				}
			} else if (score.extMetrics?.suspectedDirtyGt) {
				out.push({ score, sample })
			}
		} else if (scope === 'critical') {
			if (
				!sample.groundTruth.isNonSpeechFixture &&
				score.extMetrics?.semanticJudgeSeverity === 'critical'
			) {
				out.push({ score, sample })
			}
		} else if (scope === 'non_speech') {
			if (sample.groundTruth.isNonSpeechFixture && score.falseEmission > 0) {
				out.push({ score, sample })
			}
		} else if (scope === 'all') {
			if (sample.groundTruth.isNonSpeechFixture) {
				if (score.falseEmission > 0) out.push({ score, sample })
			} else if ((score.normErrorRate ?? 0) > 0) {
				out.push({ score, sample })
			}
		}
	}

	return out
}

export function buildDecision2SttPayload(params: {
	sample: ManifestSample
	score: SampleScoreRecord
	audioBase64: string
	model: string
}): Record<string, unknown> {
	const refFmt = normalizeFormatted(params.sample.groundTruth.refFormatted)
	return {
		model: params.model || DEFAULT_AUDIO_ARBITRATION_MODEL,
		state: JSON.stringify({
			task: 'Evaluate ASR transcription hypothesis against reference text AND the ground-truth audio.',
			language: params.sample.groundTruth.language,
			is_non_speech_fixture: Boolean(params.sample.groundTruth.isNonSpeechFixture),
			ref: refFmt,
			hyp: params.score.hypRaw ?? '',
			rule_norm_mer_pct:
				params.score.normErrorRate !== null
					? Number((params.score.normErrorRate * 100).toFixed(1))
					: null,
		}),
		audio: [`data:audio/wav;base64,${params.audioBase64}`],
		questions: {
			severity: {
				type: 'choice',
				instructions:
					'Listening to the actual audio alongside ref and hyp, classify the ASR semantic error severity of hyp relative to what was actually spoken (or ref when clean).',
				criteria: {
					equivalent:
						'Identical meaning and intent; only harmless surface, ITN, script, or phonetic variant differences.',
					minor:
						'Minor function word, filler, tense, or tiny phrasing slip; core meaning preserved.',
					moderate:
						'Non-critical content word error; listener still recovers intended meaning with minor effort.',
					critical:
						'Meaning reversal, dropped negation, wrong entity/name/number, garbled clause, or hallucination.',
				},
			},
			dirty_gt: {
				type: 'noul',
				instructions:
					'Determine if the reference ground-truth text ref is defective/dirty compared to the actual spoken audio.',
				criteria: {
					true: 'ref is truncated, contains [UNK], misses spoken words, or contradicts what is clearly heard in the audio.',
					false:
						'ref faithfully and completely reflects the spoken audio (or is empty for true non-speech).',
				},
			},
			hyp_audio_faithfulness: {
				type: 'score',
				instructions:
					'Listening directly to the audio, rate how faithfully hyp transcribes the actual audio (ignoring defective ref if any).',
				criteria: [
					'0: Completely garbled, hallucinated, or unrelated to the audio.',
					'1: Major omissions, reversed meaning, or critical entity errors.',
					'2: Partially accurate with noticeable content/word mistakes.',
					'3: Mostly accurate with minor slips or phonetic spelling variance.',
					'4: Verbatim or semantically faithful to everything spoken (or properly empty for non-speech).',
				],
			},
			non_speech_hallucination: {
				type: 'noul',
				instructions:
					'Determine if the audio contains NO human speech (only silence, hum, noise, or background ambience) while hyp hallucinated spoken words.',
				criteria: {
					true: 'Audio has no intelligible human speech, yet hyp emitted text.',
					false: 'Audio contains real human speech OR hyp is empty/silent.',
				},
			},
		},
	}
}

export interface ParsedDecision2SttVerdict {
	audioSeverity: SemanticJudgeSeverity
	audioSeverityProb: number
	severityProbs: Record<SemanticJudgeSeverity, number>
	hypFaithfulness: number
	faithfulnessConfidence: number
	dirtyGtProb: number
	nonSpeechHallucinationProb: number
	inputTokens: number | null
}

function readBoundedFloat(raw: unknown, min: number, max: number, label: string): number {
	const num = Number(raw)
	if (!Number.isFinite(num) || num < min || num > max) {
		throw new Error(`Decision 2 returned invalid ${label}: ${String(raw)}`)
	}
	return num
}

export function parseDecision2SttResponse(body: unknown): ParsedDecision2SttVerdict {
	if (!body || typeof body !== 'object') {
		throw new Error('Decision 2 response must be a JSON object')
	}
	const rec = body as {
		answers?: Record<string, Record<string, unknown>>
		usage?: { input_tokens?: unknown }
		error?: { message?: unknown }
	}
	if (rec.error) {
		throw new Error(`Decision 2 upstream error: ${String(rec.error.message ?? 'unknown')}`)
	}
	const answers = rec.answers
	if (!answers || typeof answers !== 'object') {
		throw new Error('Decision 2 response missing "answers"')
	}

	const sevAns = answers.severity
	if (!sevAns) throw new Error('Decision 2 response missing "severity" answer')
	const rawChoice = String(sevAns.choice ?? '')
		.trim()
		.toLowerCase() as SemanticJudgeSeverity
	if (!VALID_SEVERITIES.has(rawChoice)) {
		throw new Error(`Decision 2 returned invalid severity choice: ${String(sevAns.choice)}`)
	}
	const rawProbs = (sevAns.probabilities ?? {}) as Record<string, unknown>
	const severityProbs: Record<SemanticJudgeSeverity, number> = {
		equivalent: Number(rawProbs.equivalent ?? 0) || 0,
		minor: Number(rawProbs.minor ?? 0) || 0,
		moderate: Number(rawProbs.moderate ?? 0) || 0,
		critical: Number(rawProbs.critical ?? 0) || 0,
	}
	const audioSeverityProb = readBoundedFloat(
		sevAns.confidence ?? severityProbs[rawChoice],
		0,
		1,
		'severity.confidence',
	)

	const dirtyAns = answers.dirty_gt
	if (!dirtyAns) throw new Error('Decision 2 response missing "dirty_gt" answer')
	const dirtyGtProb = readBoundedFloat(dirtyAns.noul, 0, 1, 'dirty_gt.noul')

	const hallucAns = answers.non_speech_hallucination
	if (!hallucAns) throw new Error('Decision 2 response missing "non_speech_hallucination" answer')
	const nonSpeechHallucinationProb = readBoundedFloat(
		hallucAns.noul,
		0,
		1,
		'non_speech_hallucination.noul',
	)

	const faithAns = answers.hyp_audio_faithfulness
	if (!faithAns) throw new Error('Decision 2 response missing "hyp_audio_faithfulness" answer')
	const hypFaithfulness = readBoundedFloat(faithAns.score, 0, 4, 'hyp_audio_faithfulness.score')
	const faithfulnessConfidence = readBoundedFloat(
		faithAns.confidence ?? 0,
		0,
		1,
		'hyp_audio_faithfulness.confidence',
	)

	const rawTokens = rec.usage?.input_tokens
	const inputTokens =
		rawTokens !== undefined && rawTokens !== null && Number.isFinite(Number(rawTokens))
			? Number(rawTokens)
			: null

	return {
		audioSeverity: rawChoice,
		audioSeverityProb,
		severityProbs,
		hypFaithfulness,
		faithfulnessConfidence,
		dirtyGtProb,
		nonSpeechHallucinationProb,
		inputTokens,
	}
}

export function buildMockDecision2SttVerdict(params: {
	sample: ManifestSample
	score: SampleScoreRecord
}): ParsedDecision2SttVerdict {
	const refRaw = params.sample.groundTruth.refFormatted
	if (params.sample.groundTruth.isNonSpeechFixture) {
		if (params.score.falseEmission > 0) {
			return {
				audioSeverity: 'critical',
				audioSeverityProb: 0.92,
				severityProbs: { equivalent: 0.01, minor: 0.02, moderate: 0.05, critical: 0.92 },
				hypFaithfulness: 0.1,
				faithfulnessConfidence: 0.94,
				dirtyGtProb: 0.03,
				nonSpeechHallucinationProb: 0.95,
				inputTokens: 320,
			}
		}
		return {
			audioSeverity: 'equivalent',
			audioSeverityProb: 0.95,
			severityProbs: { equivalent: 0.95, minor: 0.03, moderate: 0.01, critical: 0.01 },
			hypFaithfulness: 3.9,
			faithfulnessConfidence: 0.95,
			dirtyGtProb: 0.02,
			nonSpeechHallucinationProb: 0.02,
			inputTokens: 320,
		}
	}

	if (refRaw.includes('[UNK]') || params.score.extMetrics?.suspectedDirtyGt) {
		return {
			audioSeverity: 'equivalent',
			audioSeverityProb: 0.68,
			severityProbs: { equivalent: 0.68, minor: 0.15, moderate: 0.07, critical: 0.1 },
			hypFaithfulness: 3.6,
			faithfulnessConfidence: 0.78,
			dirtyGtProb: 0.96,
			nonSpeechHallucinationProb: 0.01,
			inputTokens: 480,
		}
	}

	if (
		(params.score.normErrorRate ?? 0) <= 0.12 &&
		params.score.extMetrics?.semanticJudgeSeverity === 'critical'
	) {
		return {
			audioSeverity: 'equivalent',
			audioSeverityProb: 0.56,
			severityProbs: { equivalent: 0.56, minor: 0.18, moderate: 0.08, critical: 0.18 },
			hypFaithfulness: 3.4,
			faithfulnessConfidence: 0.74,
			dirtyGtProb: 0.15,
			nonSpeechHallucinationProb: 0.01,
			inputTokens: 420,
		}
	}

	return {
		audioSeverity: 'moderate',
		audioSeverityProb: 0.62,
		severityProbs: { equivalent: 0.1, minor: 0.14, moderate: 0.62, critical: 0.14 },
		hypFaithfulness: 2.2,
		faithfulnessConfidence: 0.71,
		dirtyGtProb: 0.12,
		nonSpeechHallucinationProb: 0.02,
		inputTokens: 440,
	}
}

export async function invokeDecision2AudioArbitration(params: {
	baseUrl: string
	model: string
	apiKey: string
	sample: ManifestSample
	score: SampleScoreRecord
	audioBytes: Uint8Array
	mockMode?: boolean
	fetchImpl?: FetchLike
}): Promise<{ verdict: ParsedDecision2SttVerdict; elapsedMs: number }> {
	const t0 = performance.now()
	if (params.mockMode) {
		return {
			verdict: buildMockDecision2SttVerdict({ sample: params.sample, score: params.score }),
			elapsedMs: Number((performance.now() - t0).toFixed(1)),
		}
	}

	if (params.audioBytes.byteLength === 0) {
		throw new Error(`Audio file for '${params.sample.sampleId}' is empty`)
	}
	if (params.audioBytes.byteLength > MAX_AUDIO_ARBITRATION_BYTES) {
		throw new Error(
			`Audio file for '${params.sample.sampleId}' (${(params.audioBytes.byteLength / (1024 * 1024)).toFixed(1)} MB) exceeds 15 MB Decision 2 limit`,
		)
	}

	const payload = buildDecision2SttPayload({
		sample: params.sample,
		score: params.score,
		audioBase64: Buffer.from(params.audioBytes).toString('base64'),
		model: params.model,
	})
	const fetchFn = params.fetchImpl ?? globalThis.fetch
	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		Authorization: `Bearer ${params.apiKey.trim() || 'magpie'}`,
	}

	const res = await fetchFn(`${params.baseUrl.replace(/\/+$/, '')}/systemone`, {
		method: 'POST',
		headers,
		body: JSON.stringify(payload),
		signal: AbortSignal.timeout(60_000),
	})
	if (!res.ok) {
		throw new Error(`Decision 2 HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
	}

	const body = (await res.json()) as unknown
	return {
		verdict: parseDecision2SttResponse(body),
		elapsedMs: Number((performance.now() - t0).toFixed(1)),
	}
}

export interface RunAudioArbitrationItemResult {
	sampleId: string
	outcome: AudioArbitrationOutcome
	overrodeSemantic: boolean
	hypFaithfulness: number
	dirtyGtProb: number
	nonSpeechHallucinationProb: number
	audioSeverity: SemanticJudgeSeverity
	audioSeverityProb: number
	cached: boolean
}

export interface RunAudioArbitrationResult {
	runId: string
	datasetId: string
	judgeModel: string
	promptVersion: string
	scope: AudioArbitrationScope
	candidateCount: number
	cacheHits: number
	newlyArbitrated: number
	overriddenCount: number
	confirmedDirtyGtCount: number
	semMer: number | null
	unifiedMer: number | null
	elapsedMs: number
	results: RunAudioArbitrationItemResult[]
	sliceAggregates: SliceAggregateRecord[]
}

export async function arbitrateRunAudio(params: {
	evalDb: EvalDatabase
	runId: string
	datasetDir: string
	samples: readonly ManifestSample[]
	baseUrl: string
	model?: string
	apiKey: string
	scope?: AudioArbitrationScope
	sampleIds?: readonly string[]
	force?: boolean
	concurrency?: number
	promptVersion?: string
	mockMode?: boolean
	fetchImpl?: FetchLike
}): Promise<RunAudioArbitrationResult> {
	const t0 = performance.now()
	const run = params.evalDb.getRun(params.runId)
	if (!run) {
		throw new Error(`Run '${params.runId}' not found`)
	}

	const judgeModel = params.model?.trim() || DEFAULT_AUDIO_ARBITRATION_MODEL
	const promptVersion = params.promptVersion ?? AUDIO_ARBITRATION_PROMPT_VERSION
	const scope = params.scope ?? 'disputed'
	const concurrency = Math.max(1, Math.min(4, Math.floor(params.concurrency ?? 2)))
	const samplesById = new Map(params.samples.map((s) => [s.sampleId, s]))
	const scores = params.evalDb.getSampleScores(params.runId)
	const existingMap = params.evalDb.getAudioArbitrationMap(promptVersion)

	const candidates = selectAudioArbitrationCandidates({
		scores,
		samplesById,
		scope,
		sampleIds: params.sampleIds,
	})

	interface PreparedCandidate {
		score: SampleScoreRecord
		sample: ManifestSample
		arbHash: string
		audioSha256: string
		audioPath: string
	}

	const prepared: PreparedCandidate[] = []
	const misses: PreparedCandidate[] = []
	let cacheHits = 0

	for (const { score, sample } of candidates) {
		const refFmt = normalizeFormatted(sample.groundTruth.refFormatted)
		const audioPath = join(params.datasetDir, sample.audio.relativePath)
		let audioSha256 = sample.audio.sha256.trim()
		if (!audioSha256) {
			audioSha256 = params.mockMode
				? createHash('sha256').update(sample.sampleId).digest('hex')
				: createHash('sha256').update(readFileSync(audioPath)).digest('hex')
		}
		const arbHash = computeAudioArbitrationHash({
			datasetId: run.datasetId,
			sampleId: sample.sampleId,
			audioSha256,
			refFormatted: refFmt,
			hypRaw: score.hypRaw ?? '',
			judgeModel,
			promptVersion,
		})
		const item: PreparedCandidate = { score, sample, arbHash, audioSha256, audioPath }
		prepared.push(item)
		if (!params.force && existingMap.has(arbHash)) {
			cacheHits++
		} else {
			misses.push(item)
		}
	}

	let cursor = 0
	const newRecords: AudioArbitrationRecord[] = []
	const workerCount = Math.min(concurrency, Math.max(1, misses.length))
	await Promise.all(
		Array.from({ length: workerCount }, async () => {
			while (cursor < misses.length) {
				const idx = cursor++
				const item = misses[idx]
				if (!item) break
				const audioBytes = params.mockMode
					? new Uint8Array([1, 2, 3, 4])
					: new Uint8Array(readFileSync(item.audioPath))
				const { verdict, elapsedMs } = await invokeDecision2AudioArbitration({
					baseUrl: params.baseUrl,
					model: judgeModel,
					apiKey: params.apiKey,
					sample: item.sample,
					score: item.score,
					audioBytes,
					mockMode: params.mockMode,
					fetchImpl: params.fetchImpl,
				})
				const outcome = classifyAudioArbitrationOutcome({
					isNonSpeechFixture: item.sample.groundTruth.isNonSpeechFixture,
					falseEmission: item.score.falseEmission > 0,
					audioSeverity: verdict.audioSeverity,
					audioSeverityProb: verdict.audioSeverityProb,
					hypFaithfulness: verdict.hypFaithfulness,
					dirtyGtProb: verdict.dirtyGtProb,
					nonSpeechHallucinationProb: verdict.nonSpeechHallucinationProb,
				})
				const record: AudioArbitrationRecord = {
					arbHash: item.arbHash,
					datasetId: run.datasetId,
					sampleId: item.sample.sampleId,
					audioSha256: item.audioSha256,
					judgeModel,
					promptVersion,
					audioSeverity: verdict.audioSeverity,
					audioSeverityProb: verdict.audioSeverityProb,
					severityProbs: verdict.severityProbs,
					hypFaithfulness: verdict.hypFaithfulness,
					faithfulnessConfidence: verdict.faithfulnessConfidence,
					dirtyGtProb: verdict.dirtyGtProb,
					nonSpeechHallucinationProb: verdict.nonSpeechHallucinationProb,
					outcome,
					inputTokens: verdict.inputTokens,
					elapsedMs,
					arbitratedAt: new Date().toISOString(),
				}
				existingMap.set(record.arbHash, record)
				newRecords.push(record)
			}
		}),
	)

	if (newRecords.length > 0) {
		params.evalDb.upsertAudioArbitrations(newRecords)
	}

	const hashBySampleId = new Map<string, string>()
	for (const p of prepared) {
		hashBySampleId.set(p.sample.sampleId, p.arbHash)
	}
	const missSampleIds = new Set(misses.map((m) => m.sample.sampleId))

	const updatedScores: SampleScoreRecord[] = scores.map((score) => {
		const sample = samplesById.get(score.sampleId)
		if (!sample) return score

		let arbHash = hashBySampleId.get(score.sampleId)
		if (!arbHash && sample.audio.sha256.trim()) {
			arbHash = computeAudioArbitrationHash({
				datasetId: run.datasetId,
				sampleId: sample.sampleId,
				audioSha256: sample.audio.sha256.trim(),
				refFormatted: normalizeFormatted(sample.groundTruth.refFormatted),
				hypRaw: score.hypRaw ?? '',
				judgeModel,
				promptVersion,
			})
		}
		const arb = arbHash ? existingMap.get(arbHash) : undefined
		if (!arb) return score

		return {
			...score,
			extMetrics: applyAudioArbitrationToExtMetrics({
				ext: score.extMetrics,
				arbitration: arb,
				isNonSpeechFixture: sample.groundTruth.isNonSpeechFixture,
			}),
		}
	})

	const sliceAggregates = buildSliceAggregatesForRun({
		runId: params.runId,
		sampleScores: updatedScores,
		samplesById,
		batchWallMs: run.batchWallMs,
		semanticPromptVersion: run.semanticJudgeVersion ?? undefined,
	})
	const semDimensions = computeRunDimensions({
		runId: params.runId,
		sampleScores: updatedScores,
		samplesById,
		dimensions: ['sem_mer'],
		semanticPromptVersion: run.semanticJudgeVersion ?? undefined,
	})

	params.evalDb.patchRunSampleExtMetricsAndDimensions({
		runId: params.runId,
		sampleScores: updatedScores,
		sliceAggregates,
		dimensionId: 'sem_mer',
		dimensionRecords: semDimensions,
		semanticJudgeVersion: run.semanticJudgeVersion ?? undefined,
	})

	const updatedBySample = new Map(updatedScores.map((s) => [s.sampleId, s]))
	let overriddenCount = 0
	let confirmedDirtyGtCount = 0
	const itemResults: RunAudioArbitrationItemResult[] = prepared.map((p) => {
		const updated = updatedBySample.get(p.sample.sampleId)
		const rec = existingMap.get(p.arbHash) as AudioArbitrationRecord
		const overrode = Boolean(updated?.extMetrics?.audioArbOverrodeSemantic)
		if (overrode) overriddenCount++
		if (
			rec.outcome === 'gt_defective_hyp_faithful' ||
			rec.outcome === 'gt_defective_contains_speech'
		) {
			confirmedDirtyGtCount++
		}
		return {
			sampleId: p.sample.sampleId,
			outcome: rec.outcome,
			overrodeSemantic: overrode,
			hypFaithfulness: rec.hypFaithfulness,
			dirtyGtProb: rec.dirtyGtProb,
			nonSpeechHallucinationProb: rec.nonSpeechHallucinationProb,
			audioSeverity: rec.audioSeverity,
			audioSeverityProb: rec.audioSeverityProb,
			cached: !missSampleIds.has(p.sample.sampleId),
		}
	})

	const allSlice = sliceAggregates.find((a) => a.sliceKey === 'ALL')
	return {
		runId: params.runId,
		datasetId: run.datasetId,
		judgeModel,
		promptVersion,
		scope,
		candidateCount: prepared.length,
		cacheHits,
		newlyArbitrated: newRecords.length,
		overriddenCount,
		confirmedDirtyGtCount,
		semMer: allSlice?.extMetrics?.semMer ?? null,
		unifiedMer: allSlice?.extMetrics?.unifiedMer ?? null,
		elapsedMs: Number((performance.now() - t0).toFixed(1)),
		results: itemResults,
		sliceAggregates,
	}
}
