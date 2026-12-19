import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type {
	TtsAudioJudgeAxisScores,
	TtsDefectFlag,
	TtsManifestSample,
	TtsRunSliceAggregateRecord,
	TtsSampleScoreRecord,
} from '@speedo/shared'

import { fetchWithRetry } from '../../adapters/http-retry.ts'
import { resolveTtsRunArtifactDir } from '../../config/paths.ts'
import type { SuiteSourceInput } from '../../dataset/loader.ts'
import type { EvalDatabase } from '../../db/eval-db.ts'
import { loadTtsDatasetBundle, selectTtsDatasetSamples } from '../dataset/loader.ts'
import { aggregateTtsRunSlices } from '../dsp/run-aggregator.ts'
import { runKiwyDiarizationPurity } from './kiwy-neural.ts'

export type TtsAudioJudgePolicy = 'dual' | 'gemini_only' | 'kiwy_only'

export interface TtsPointwiseJudgeOutcome {
	backend: 'kiwy-jev' | 'gemini-audio' | 'mock-audio-judge'
	model: string
	scores: TtsAudioJudgeAxisScores
}

interface KiwyAudioDecisionResponse {
	model?: string
	results?: Array<{ id?: string; score?: number }>
}

interface GeminiTextResponse {
	candidates?: Array<{
		content?: {
			parts?: Array<{ text?: string }>
		}
	}>
}

function clamp15(val: unknown, fallback = 3): number {
	const num = Number(val)
	if (!Number.isFinite(num)) return fallback
	return Math.max(1, Math.min(5, Number(num.toFixed(2))))
}

function stripRawControlChars(input: string): string {
	let out = ''
	for (let i = 0; i < input.length; i++) {
		const code = input.charCodeAt(i)
		out += code < 0x20 && code !== 0x0a && code !== 0x0d && code !== 0x09 ? ' ' : input[i]
	}
	return out
}

export function parseStrictJsonObject(raw: string): Record<string, unknown> {
	const trimmed = raw.trim()
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
	const candidate = fenced?.[1]?.trim() || trimmed
	const firstBrace = candidate.indexOf('{')
	const lastBrace = candidate.lastIndexOf('}')
	const slice =
		firstBrace >= 0 && lastBrace > firstBrace
			? candidate.slice(firstBrace, lastBrace + 1)
			: candidate
	try {
		return JSON.parse(slice) as Record<string, unknown>
	} catch {
		// Sanitize malformed LLM backslash escapes (e.g. `\u畅` with <4 hex digits) before retrying.
		const repaired = stripRawControlChars(slice).replace(
			/\\(?!(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))/g,
			'\\\\',
		)
		return JSON.parse(repaired) as Record<string, unknown>
	}
}

const KIWY_JEV_QUERIES = [
	{
		id: 'naturalness',
		task: 'score',
		question:
			'Rate naturalness of the synthesized speech from 1 (robotic/garbled) to 5 (indistinguishable from natural human podcast host).',
		criteria: [
			'1: Very robotic, metallic, or garbled speech.',
			'2: Noticeably synthetic with frequent artifacts.',
			'3: Intelligible but clearly synthesized.',
			'4: Natural and pleasant podcast voice.',
			'5: Indistinguishable from a natural human podcast host.',
		],
		scoreValues: [1, 2, 3, 4, 5],
	},
	{
		id: 'prosody',
		task: 'score',
		question:
			'Rate rhythm, phrasing, pauses, question/statement intonation, and emotional expression from 1 to 5.',
		criteria: [
			'1: Broken rhythm or severe unnatural pauses.',
			'2: Flat or awkward phrasing and pacing.',
			'3: Acceptable phrasing with minor stiffness.',
			'4: Good podcast cadence and natural pauses.',
			'5: Expressive, fluid, studio-grade delivery.',
		],
		scoreValues: [1, 2, 3, 4, 5],
	},
	{
		id: 'acoustic_cleanliness',
		task: 'score',
		question:
			'Rate acoustic cleanliness (1 = heavy hiss, buzz, static, or clipping; 5 = clean studio recording).',
		criteria: [
			'1: Heavy hiss, buzz, static, or harsh clipping.',
			'2: Noticeable background noise floor or audible clipping.',
			'3: Minor background hiss or slight harshness.',
			'4: Clean audio with negligible noise.',
			'5: Pristine studio-grade acoustic cleanliness.',
		],
		scoreValues: [1, 2, 3, 4, 5],
	},
	{
		id: 'consistency',
		task: 'score',
		question:
			'Rate consistency: did speaker identity, age/gender, mic proximity, and room ambience stay uniform (5) or shift mid-clip (1-2)?',
		criteria: [
			'1: Severe mid-clip speaker identity, timbre, or room shift.',
			'2: Noticeable timbre, loudness, or ambience jump.',
			'3: Minor drift across phrases.',
			'4: Consistent speaker identity and room tone.',
			'5: Rock-solid identity, mic proximity, and ambience throughout.',
		],
		scoreValues: [1, 2, 3, 4, 5],
	},
	{
		id: 'pronunciation_tn',
		task: 'score',
		question:
			'Rate accuracy of word pronunciation, bilingual code-switching, numbers, URLs, and polyphones from 1 to 5.',
		criteria: [
			'1: Unintelligible, skipped words, or severely mispronounced entities.',
			'2: Multiple slurred or misread words, numbers, or code-switches.',
			'3: Mostly accurate with noticeable pronunciation or TN slips.',
			'4: Clear pronunciation with minor code-switch or polyphone blemishes.',
			'5: Crisp, accurate pronunciation across all words, numbers, URLs, and code-switching.',
		],
		scoreValues: [1, 2, 3, 4, 5],
	},
]

async function invokeKiwyJevJudge(options: {
	wavBytes: Uint8Array
	kiwyBaseUrl: string
	fetchImpl: typeof globalThis.fetch
	signal?: AbortSignal
}): Promise<TtsPointwiseJudgeOutcome> {
	const baseUrl = options.kiwyBaseUrl.replace(/\/+$/, '')
	const copy = new Uint8Array(options.wavBytes.byteLength)
	copy.set(options.wavBytes)
	const form = new FormData()
	form.append('file', new Blob([copy], { type: 'audio/wav' }), 'sample.wav')
	form.append('model', 'audio-decision/default')
	form.append('queries', JSON.stringify(KIWY_JEV_QUERIES))

	const res = await options.fetchImpl(`${baseUrl}/audio/decisions`, {
		method: 'POST',
		headers: { 'X-Kiwy-Caller': 'speedo' },
		body: form,
		signal: options.signal,
	})
	if (!res.ok) {
		throw new Error(`Kiwy /audio/decisions HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
	}
	const payload = (await res.json()) as KiwyAudioDecisionResponse
	const byId = new Map((payload.results ?? []).map((r) => [r.id ?? '', r.score]))
	const naturalness = clamp15(byId.get('naturalness'))
	const prosody = clamp15(byId.get('prosody'))
	const acousticCleanliness = clamp15(byId.get('acoustic_cleanliness'))
	const consistency = clamp15(byId.get('consistency'))
	const pronunciationTn = clamp15(byId.get('pronunciation_tn'))
	const overall = Number(
		((naturalness + prosody + acousticCleanliness + consistency + pronunciationTn) / 5).toFixed(2),
	)

	return {
		backend: 'kiwy-jev',
		model: payload.model?.trim() || 'qwen-audio-3.1-jev-4bit',
		scores: {
			naturalness,
			prosody,
			acousticCleanliness,
			consistency,
			pronunciationTn,
			overall,
		},
	}
}

async function invokeGeminiAudioPointwiseJudge(options: {
	wavBytes: Uint8Array
	sample: TtsManifestSample
	geminiApiKey: string
	geminiBaseUrl: string
	geminiModel: string
	fetchImpl: typeof globalThis.fetch
	signal?: AbortSignal
}): Promise<TtsPointwiseJudgeOutcome> {
	if (!options.geminiApiKey) {
		throw new Error('Gemini API key is required for Gemini Audio pointwise TTS judge')
	}
	const baseUrl = options.geminiBaseUrl.replace(/\/+$/, '')
	const endpoint = `${baseUrl}/models/${encodeURIComponent(options.geminiModel)}:generateContent`
	const audioB64 = Buffer.from(options.wavBytes).toString('base64')
	const prompt = [
		'You are a strict podcast audio quality judge evaluating a synthesized TTS clip against its target script.',
		`Language: ${options.sample.language}. Expected speakers: ${options.sample.expectedSpeakers}.`,
		`Target script:\n"""\n${options.sample.text}\n"""`,
		'Score each axis 1.0 to 5.0 (5 = broadcast podcast quality):',
		'1. naturalness: human-like vs robotic/slurred/garbled',
		'2. prosody: rhythm, punctuation pauses, intonation, emotional adherence',
		'3. acousticCleanliness: absence of hiss, hum, static, buzz, or clipping',
		'4. consistency: stable voice identity, mic proximity, and room ambience throughout the clip',
		'5. pronunciationTn: accurate reading of bilingual terms, brands, numbers, dates, URLs, polyphones',
		'Output STRICT JSON only with keys: naturalness, prosody, acousticCleanliness, consistency, pronunciationTn, overall, notes, defectSpans (array of {startMs, endMs, axis, note}).',
	].join('\n')

	const body = JSON.stringify({
		contents: [
			{
				parts: [{ inlineData: { mimeType: 'audio/wav', data: audioB64 } }, { text: prompt }],
			},
		],
		generationConfig: {
			temperature: 0,
			responseMimeType: 'application/json',
		},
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
		throw new Error(`Gemini Audio judge HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`)
	}
	const payload = (await res.json()) as GeminiTextResponse
	const text = (payload.candidates?.[0]?.content?.parts ?? [])
		.map((p) => p.text ?? '')
		.join('\n')
		.trim()
	const parsed = parseStrictJsonObject(text)
	const naturalness = clamp15(parsed.naturalness)
	const prosody = clamp15(parsed.prosody)
	const acousticCleanliness = clamp15(parsed.acousticCleanliness)
	const consistency = clamp15(parsed.consistency)
	const pronunciationTn = clamp15(parsed.pronunciationTn)
	const overall = clamp15(
		parsed.overall,
		Number(
			((naturalness + prosody + acousticCleanliness + consistency + pronunciationTn) / 5).toFixed(
				2,
			),
		),
	)
	const notes = typeof parsed.notes === 'string' ? parsed.notes.trim() : undefined
	const defectSpans = Array.isArray(parsed.defectSpans)
		? (parsed.defectSpans as TtsAudioJudgeAxisScores['defectSpans'])
		: undefined

	return {
		backend: 'gemini-audio',
		model: options.geminiModel,
		scores: {
			naturalness,
			prosody,
			acousticCleanliness,
			consistency,
			pronunciationTn,
			overall,
			...(notes ? { notes } : {}),
			...(defectSpans && defectSpans.length > 0 ? { defectSpans } : {}),
		},
	}
}

export async function judgeTtsSampleAudio(options: {
	wavBytes: Uint8Array
	sample: TtsManifestSample
	audioDurationMs: number
	kiwyBaseUrl: string
	geminiApiKey: string
	geminiBaseUrl?: string
	geminiModel?: string
	policy?: TtsAudioJudgePolicy
	mockEnabled: boolean
	fetchImpl?: typeof globalThis.fetch
	signal?: AbortSignal
}): Promise<TtsPointwiseJudgeOutcome> {
	if (options.mockEnabled) {
		const isLong = options.audioDurationMs > 30_000
		return {
			backend: 'mock-audio-judge',
			model: isLong ? 'mock-gemini-audio' : 'mock-kiwy-jev',
			scores: {
				naturalness: 4.2,
				prosody: 4.1,
				acousticCleanliness: 4.3,
				consistency: 4.2,
				pronunciationTn: 4.4,
				overall: 4.24,
				notes: 'Deterministic mock 5-axis audio score',
			},
		}
	}

	const policy = options.policy ?? 'dual'
	const fetchFn = options.fetchImpl ?? globalThis.fetch
	const geminiBaseUrl = options.geminiBaseUrl ?? 'https://generativelanguage.googleapis.com/v1beta'
	const geminiModel = options.geminiModel ?? 'gemini-2.5-flash'
	const useKiwyPrimary =
		policy === 'kiwy_only' || (policy === 'dual' && options.audioDurationMs <= 30_000)

	if (useKiwyPrimary) {
		try {
			return await invokeKiwyJevJudge({
				wavBytes: options.wavBytes,
				kiwyBaseUrl: options.kiwyBaseUrl,
				fetchImpl: fetchFn,
				signal: options.signal,
			})
		} catch (err) {
			if (policy === 'kiwy_only' || !options.geminiApiKey) throw err
		}
	}

	return invokeGeminiAudioPointwiseJudge({
		wavBytes: options.wavBytes,
		sample: options.sample,
		geminiApiKey: options.geminiApiKey,
		geminiBaseUrl,
		geminiModel,
		fetchImpl: fetchFn,
		signal: options.signal,
	})
}

export async function judgeTtsRunAudio(options: {
	evalDb: EvalDatabase
	ttsSuiteSources: string | readonly string[] | readonly SuiteSourceInput[]
	ttsRunsRoot: string
	runId: string
	policy?: TtsAudioJudgePolicy
	kiwyBaseUrl: string
	geminiApiKey: string
	geminiBaseUrl?: string
	geminiModel?: string
	includeDiarization?: boolean
	mockEnabled: boolean
	fetchImpl?: typeof globalThis.fetch
	signal?: AbortSignal
}): Promise<{
	runId: string
	judgedCount: number
	slices: TtsRunSliceAggregateRecord[]
}> {
	const run = options.evalDb.tts.getRun(options.runId)
	if (!run) throw new Error(`TTS run '${options.runId}' not found`)

	const bundle = loadTtsDatasetBundle(options.ttsSuiteSources, run.datasetId)
	const { samples } = selectTtsDatasetSamples(bundle, run.selector)
	const sampleById = new Map(samples.map((s) => [s.sampleId, s]))
	const artifactDir = resolveTtsRunArtifactDir(run.artifactDir, options.ttsRunsRoot, run.runId)
	const policy = options.policy ?? 'dual'

	const scores = options.evalDb.tts.listSampleScores(run.runId)
	const updatedScores: TtsSampleScoreRecord[] = []
	let judgedCount = 0

	for (const score of scores) {
		if (score.callStatus !== 'ok' || !score.audioRelPath) {
			updatedScores.push(score)
			continue
		}
		const sample = sampleById.get(score.sampleId)
		const wavPath = join(artifactDir, score.audioRelPath)
		if (!sample || !existsSync(wavPath)) {
			updatedScores.push(score)
			continue
		}

		const wavBytes = new Uint8Array(readFileSync(wavPath))
		const outcome = await judgeTtsSampleAudio({
			wavBytes,
			sample,
			audioDurationMs: score.audioDurationMs ?? 0,
			kiwyBaseUrl: options.kiwyBaseUrl,
			geminiApiKey: options.geminiApiKey,
			geminiBaseUrl: options.geminiBaseUrl,
			geminiModel: options.geminiModel,
			policy,
			mockEnabled: options.mockEnabled,
			fetchImpl: options.fetchImpl,
			signal: options.signal,
		})

		let nextFlags = [...score.defectFlags]
		let nextSpans = [...score.anomalySpans]
		let detectedSpeakerCount = score.detectedSpeakerCount
		let spuriousSpeakerCount = score.spuriousSpeakerCount

		if (options.includeDiarization !== false) {
			const diar = await runKiwyDiarizationPurity({
				wavBytes,
				expectedSpeakers: sample.expectedSpeakers,
				kiwyBaseUrl: options.kiwyBaseUrl,
				mockEnabled: options.mockEnabled,
				fetchImpl: options.fetchImpl,
				signal: options.signal,
			})
			if (diar) {
				detectedSpeakerCount = diar.detectedSpeakerCount
				spuriousSpeakerCount = diar.spuriousSpeakerCount
				if (diar.defectFlags.length > 0) {
					nextFlags = [...new Set([...nextFlags, ...diar.defectFlags])] as TtsDefectFlag[]
				}
				if (diar.spans.length > 0) {
					nextSpans = [...nextSpans, ...diar.spans].sort((a, b) => a.startMs - b.startMs)
				}
			}
		}

		judgedCount++
		updatedScores.push({
			...score,
			detectedSpeakerCount,
			spuriousSpeakerCount,
			anomalySpans: nextSpans,
			defectFlags: nextFlags,
			audioJudgeBackend: outcome.backend,
			audioJudgeModel: outcome.model,
			audioJudgeOverall: outcome.scores.overall,
			audioJudgeConsistency: outcome.scores.consistency,
			audioJudge: outcome.scores,
		})
	}

	const humanRatings = options.evalDb.tts.listHumanRatingsForRun(run.runId)
	const agg = aggregateTtsRunSlices(
		run.runId,
		updatedScores,
		(sampleId) => {
			const s = sampleById.get(sampleId)
			return s ? [`slice:${s.slice}`, `lang:${s.language}`, `speakers:${s.expectedSpeakers}`] : []
		},
		humanRatings,
	)

	options.evalDb.tts.replaceRunSampleScores(run.runId, updatedScores)
	options.evalDb.tts.replaceRunSliceAggregates(run.runId, agg.slices)
	options.evalDb.tts.upsertRun({
		...run,
		audioJudgePolicy:
			policy === 'gemini_only'
				? 'gemini-audio'
				: policy === 'kiwy_only'
					? 'kiwy-jev'
					: 'dual:<=30s=kiwy-jev,>30s=gemini-audio',
		scoredAt: new Date().toISOString(),
	})

	return {
		runId: run.runId,
		judgedCount,
		slices: agg.slices,
	}
}
