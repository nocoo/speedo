import type { DatasetGlossaryRecord, ManifestSample } from '@speedo/shared'

import { loadDatasetBundle, type SuiteSourceInput } from '../dataset/loader.ts'
import type { EvalDatabase } from '../db/eval-db.ts'
import { extractChatCompletionContent, type FetchLike } from './semantic-judge.ts'

const COMMON_STOPWORDS = new Set([
	'the',
	'this',
	'that',
	'they',
	'there',
	'these',
	'those',
	'when',
	'what',
	'where',
	'which',
	'while',
	'with',
	'from',
	'have',
	'here',
	'your',
	'just',
	'well',
	'yeah',
	'okay',
	'right',
	'then',
	'also',
	'some',
	'more',
	'very',
	'much',
	'good',
	'make',
	'like',
	'know',
	'want',
	'need',
	'will',
	'would',
	'could',
	'should',
	'about',
	'after',
	'before',
	'because',
	'please',
	'thank',
	'thanks',
	'hello',
	'sorry',
	'today',
	'actually',
	'really',
	'maybe',
	'going',
	'think',
	'look',
	'come',
	'take',
	'give',
	'back',
	'down',
	'over',
	'into',
	'only',
	'even',
	'still',
	'first',
	'last',
	'next',
	'time',
	'year',
	'work',
	'part',
	'place',
	'case',
	'week',
	'company',
	'system',
	'program',
	'question',
	'number',
	'team',
	'meeting',
	'issue',
	'point',
	'people',
	'thing',
	'things',
	'sure',
	'great',
	'nice',
	'fine',
	'yes',
	'hey',
	'alright',
	'ok',
	'and',
	'but',
	'for',
	'not',
	'you',
	'all',
	'can',
	'her',
	'was',
	'one',
	'our',
	'out',
	'day',
	'get',
	'has',
	'him',
	'his',
	'how',
	'its',
	'may',
	'new',
	'now',
	'old',
	'see',
	'two',
	'way',
	'who',
	'monday',
	'tuesday',
	'wednesday',
	'thursday',
	'friday',
	'saturday',
	'sunday',
	'january',
	'february',
	'march',
	'april',
	'june',
	'july',
	'august',
	'september',
	'october',
	'november',
	'december',
])

const GLOSSARY_SYSTEM_PROMPT = `You are an ASR Domain Vocabulary Curator.
Given recurring proper-noun frequency hints and representative reference transcripts from an ASR evaluation suite, extract a concise, high-precision fixed vocabulary (hotwords / phrase list) suitable for ASR contextual biasing.

Rules:
1. Prioritize recurring personal names (especially non-Western or easily misheard names), product/brand/company names, team acronyms, technical jargon, and domain-specific proper nouns that appear across multiple clips or are central to the suite's domain.
2. NEVER include common everyday words, generic nouns ("meeting", "team", "system", "quarter"), pronouns, months, weekdays, numbers, fillers, or single-letter tokens.
3. Preserve canonical casing and hyphenation as used in the transcripts (e.g., "Han-Yi", "Qiongfang", "MSAI", "SRPV2", "OneDrive", "Copilot", "TPre", "EBITDA").
4. Target 15 to 45 high-signal terms (up to 60 max). Quality beats quantity: fewer high-risk proper nouns beat a noisy long list.
5. Keep "summary" concise (1 sentence, <= 120 chars) describing the domain and what types of terms were curated.

Return ONLY valid JSON:
{"terms":["Term1","Term2"],"summary":"Concise domain summary"}`

export function sanitizeGlossaryTerms(rawTerms: readonly string[], maxTerms = 60): string[] {
	const seen = new Set<string>()
	const out: string[] = []
	for (const raw of rawTerms) {
		const clean = raw.trim().replace(/\s+/g, ' ')
		if (!clean || clean.length < 2 || clean.length > 48) continue
		if (/^\d+(?:[.,]\d+)?$/.test(clean)) continue
		const lower = clean.toLowerCase()
		if (COMMON_STOPWORDS.has(lower)) continue
		if (seen.has(lower)) continue
		seen.add(lower)
		out.push(clean)
		if (out.length >= maxTerms) break
	}
	return out
}

function extractLatinEntityCandidates(text: string): string[] {
	const matches =
		text.match(
			/(?:[A-Z][a-z]+[A-Z][A-Za-z0-9]*|\b[A-Z]{2,}[0-9]*\b|(?<=[a-z,;:\u4e00-\u9fff\u3040-\u30ff]\s*)[A-Z][a-z]{2,}(?:-[A-Z]?[a-z]{2,})?)/g,
		) ?? []
	return matches.map((m) => m.trim()).filter((m) => !COMMON_STOPWORDS.has(m.toLowerCase()))
}

export function computeRecurringTermHints(
	samples: readonly ManifestSample[],
	maxHints = 80,
): Array<{ term: string; clips: number }> {
	const byKey = new Map<string, { display: string; clips: Set<string> }>()
	const addTerm = (term: string, sampleId: string) => {
		const clean = term.trim().replace(/\s+/g, ' ')
		if (!clean || clean.length < 2 || clean.length > 48) return
		const key = clean.toLowerCase()
		if (COMMON_STOPWORDS.has(key)) return
		const existing = byKey.get(key)
		if (existing) {
			existing.clips.add(sampleId)
		} else {
			byKey.set(key, { display: clean, clips: new Set([sampleId]) })
		}
	}

	for (const sample of samples) {
		if (sample.groundTruth.isNonSpeechFixture) continue
		for (const ent of sample.groundTruth.entities ?? []) {
			addTerm(ent, sample.sampleId)
		}
		for (const cand of extractLatinEntityCandidates(sample.groundTruth.refFormatted)) {
			addTerm(cand, sample.sampleId)
		}
	}

	return [...byKey.values()]
		.filter((x) => x.clips.size >= 2)
		.sort((a, b) => b.clips.size - a.clips.size || a.display.localeCompare(b.display))
		.slice(0, maxHints)
		.map((x) => ({ term: x.display, clips: x.clips.size }))
}

export function selectGlossaryEvidenceSamples(
	samples: readonly ManifestSample[],
	maxSamples = 56,
): ManifestSample[] {
	const speech = samples.filter(
		(s) => !s.groundTruth.isNonSpeechFixture && s.groundTruth.refFormatted.trim().length > 0,
	)
	if (speech.length <= maxSamples) return speech

	// Group by slice to preserve domain diversity, picking entity-richest clips first in each slice.
	const bySlice = new Map<string, ManifestSample[]>()
	for (const s of speech) {
		const key = s.tags.slice || 'default'
		const list = bySlice.get(key) ?? []
		list.push(s)
		bySlice.set(key, list)
	}

	const scoreSample = (s: ManifestSample) =>
		(s.groundTruth.entities?.length ?? 0) * 4 +
		extractLatinEntityCandidates(s.groundTruth.refFormatted).length

	for (const list of bySlice.values()) {
		list.sort((a, b) => scoreSample(b) - scoreSample(a) || a.sampleId.localeCompare(b.sampleId))
	}

	const selected: ManifestSample[] = []
	const sliceLists = [...bySlice.values()]
	let round = 0
	while (selected.length < maxSamples) {
		let added = false
		for (const list of sliceLists) {
			const item = list[round]
			if (item) {
				selected.push(item)
				added = true
				if (selected.length >= maxSamples) break
			}
		}
		if (!added) break
		round += 1
	}
	return selected
}

export function parseGlossaryExtractionResponse(rawText: string): {
	terms: string[]
	summary: string
} {
	const cleaned = rawText
		.trim()
		.replace(/^```(?:json)?\s*/i, '')
		.replace(/\s*```$/i, '')
		.trim()
	const startIdx = cleaned.indexOf('{')
	const endIdx = cleaned.lastIndexOf('}')
	if (startIdx < 0 || endIdx <= startIdx) {
		throw new Error('Magpie glossary extractor returned non-JSON payload')
	}
	const parsed = JSON.parse(cleaned.slice(startIdx, endIdx + 1)) as {
		terms?: unknown
		summary?: unknown
	}
	if (!Array.isArray(parsed.terms)) {
		throw new Error('Magpie glossary extractor response missing terms array')
	}
	const rawTerms = parsed.terms.filter((item): item is string => typeof item === 'string')
	const terms = sanitizeGlossaryTerms(rawTerms)
	const summary = typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 600) : ''
	return { terms, summary }
}

export async function extractDatasetGlossary(params: {
	datasetId: string
	datasetsRoot: string | readonly string[] | readonly SuiteSourceInput[]
	evalDb: EvalDatabase
	magpieBaseUrl: string
	magpieApiKey: string
	model: string
	mockMode?: boolean
	fetchImpl?: FetchLike
}): Promise<DatasetGlossaryRecord> {
	const bundle = loadDatasetBundle(params.datasetsRoot, params.datasetId)
	const hints = computeRecurringTermHints(bundle.samples, 80)

	if (params.mockMode) {
		const fallbackTerms = sanitizeGlossaryTerms(
			hints.length > 0
				? hints.map((h) => h.term)
				: bundle.samples.flatMap((s) => s.groundTruth.entities ?? []),
			30,
		)
		const terms = fallbackTerms.length > 0 ? fallbackTerms : ['Speedo', 'Basalt']
		return params.evalDb.upsertDatasetGlossary({
			datasetId: params.datasetId,
			terms,
			source: 'ai',
			summary: `Mock-extracted ${terms.length} recurring suite terms across ${bundle.samples.length} cases.`,
			modelUsed: 'mock-glossary-extractor',
		})
	}

	const evidence = selectGlossaryEvidenceSamples(bundle.samples, 56)
	const excerpts = evidence.map((s) => ({
		id: s.sampleId,
		slice: s.tags.slice,
		lang: s.groundTruth.language,
		...(s.groundTruth.entities.length > 0 ? { entities: s.groundTruth.entities.slice(0, 10) } : {}),
		text: s.groundTruth.refFormatted.slice(0, 420),
	}))

	const fetchFn = params.fetchImpl ?? globalThis.fetch
	const headers: Record<string, string> = { 'Content-Type': 'application/json' }
	if (params.magpieApiKey.trim()) {
		headers.Authorization = `Bearer ${params.magpieApiKey.trim()}`
	}

	const usedModel = params.model || 'group/workflow'
	const userMessage = [
		`Suite: ${bundle.card.name} (${bundle.card.datasetId})`,
		bundle.card.description ? `Description: ${bundle.card.description}` : '',
		`Total cases: ${bundle.samples.length}`,
		`Recurring proper-noun hints (clip count): ${JSON.stringify(hints.slice(0, 60))}`,
		`Representative transcript excerpts (${excerpts.length} clips):`,
		JSON.stringify(excerpts),
	]
		.filter(Boolean)
		.join('\n')

	const res = await fetchFn(`${params.magpieBaseUrl.replace(/\/+$/, '')}/chat/completions`, {
		method: 'POST',
		headers,
		body: JSON.stringify({
			model: usedModel,
			temperature: 0,
			stream: false,
			messages: [
				{ role: 'system', content: GLOSSARY_SYSTEM_PROMPT },
				{ role: 'user', content: userMessage },
			],
		}),
		signal: AbortSignal.timeout(120_000),
	})

	if (!res.ok) {
		throw new Error(
			`Magpie glossary extractor HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`,
		)
	}

	const content = extractChatCompletionContent(await res.text())
	const parsed = parseGlossaryExtractionResponse(content)
	return params.evalDb.upsertDatasetGlossary({
		datasetId: params.datasetId,
		terms: parsed.terms,
		source: 'ai',
		summary: parsed.summary || `AI-extracted ${parsed.terms.length} recurring domain terms.`,
		modelUsed: usedModel,
	})
}
