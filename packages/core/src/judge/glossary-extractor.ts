import type { DatasetGlossaryRecord, ManifestSample, SuiteGlossaryEntry } from '@speedo/shared'

import {
	lintSuiteGlossary,
	normalizeGlossaryEntries,
	resolveSampleLanguageBuckets,
} from '../dataset/glossary.ts'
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
	'bug',
	'debug',
	'agile',
	'code review',
	'clear cache',
	'frame rate',
	'changelog',
	'mobile app',
	'update',
	'release',
	'deadline',
	'upgrade',
	'discover',
	'ai',
	'it',
	'pm',
	'am',
	'tv',
	'pc',
	'id',
	'长镜头',
	'一镜到底',
	'哭戏',
	'飞车戏',
	'瘫痪',
	'气喘',
])

const KOREAN_STOPWORDS = new Set([
	'그리고',
	'하지만',
	'그러나',
	'그래서',
	'그런데',
	'입니다',
	'합니다',
	'있습니다',
	'없습니다',
	'하는',
	'있는',
	'없는',
	'그것',
	'이것',
	'저것',
	'우리',
	'정말',
	'진짜',
	'지금',
	'오늘',
	'내일',
	'어제',
])

const GLOSSARY_SYSTEM_PROMPT = `You are an ASR Domain Vocabulary Curator.
Given recurring proper-noun frequency hints and representative reference transcripts from an ASR evaluation suite, extract a concise, high-precision, P0-to-P3 prefix-ordered fixed vocabulary suitable for ASR contextual biasing.

Rules:
1. Prioritize recurring personal names, product/brand/company names, team acronyms, locations, titles, and domain-specific proper nouns attested in the transcripts.
2. NEVER include common everyday words, generic technical nouns ("bug", "debug", "agile", "meeting", "team", "system", "mobile app"), brand/common-verb homographs ("Discover"), pronouns, months, weekdays, numbers, fillers, or sentence fragments.
3. Preserve canonical script, casing, and hyphenation exactly as attested in the transcripts (keep Simplified Chinese and Traditional Chinese strictly separate).
4. Order terms by priority (P0 core high-risk entities first, then P1 secondary entities) so prefix-bounded models capture the highest-value terms. Target 15 to 80 high-signal attested terms (up to 120 max); never pad with unattested words.
5. For multilingual suites, tag each entry with its BCP-47 language bucket (e.g. "en", "zh-CN", "zh-TW", "ja", "ko", "fr", "de", "es", or "all").
6. Keep "summary" concise (1 sentence, <= 120 chars) describing the domain and what types of terms were curated.

Return ONLY valid JSON:
{"terms":["Term1","Term2"],"entries":[{"term":"Term1","tier":"P0","category":"product","lang":"en"}],"summary":"Concise domain summary"}`

export function sanitizeGlossaryTerms(rawTerms: readonly string[], maxTerms = 120): string[] {
	const seen = new Set<string>()
	const out: string[] = []
	for (const raw of rawTerms) {
		const clean = raw.trim().replace(/\s+/g, ' ')
		if (!clean || clean.length < 2 || clean.length > 48) continue
		if (/^\d+(?:[.,]\d+)?$/.test(clean)) continue
		const lower = clean.toLowerCase()
		if (COMMON_STOPWORDS.has(lower) || KOREAN_STOPWORDS.has(lower)) continue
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

export function extractMultilingualEntityCandidates(text: string): string[] {
	const out: string[] = [...extractLatinEntityCandidates(text)]
	// Bracketed CJK/Japanese titles: 《...》, 「...」, 『...』
	for (const m of text.matchAll(/[《「『]([^》」』]{2,14})[》」』]/g)) {
		const title = m[1]?.trim()
		if (title && !COMMON_STOPWORDS.has(title.toLowerCase())) out.push(title)
	}
	// Japanese Katakana proper nouns & loanwords (3..16 chars)
	for (const m of text.matchAll(/[\u30A0-\u30FFー]{3,16}/g)) {
		const kata = m[0].trim()
		if (kata.length >= 3) out.push(kata)
	}
	// Hangul multi-char tokens (filtered by recurring >=2 clip threshold in computeRecurringTermHints)
	for (const m of text.matchAll(/[\uAC00-\uD7AF]{2,10}/g)) {
		const token = m[0].trim()
		if (token.length >= 2 && !KOREAN_STOPWORDS.has(token)) out.push(token)
	}
	return out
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
		if (COMMON_STOPWORDS.has(key) || KOREAN_STOPWORDS.has(key)) return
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
		for (const cand of extractMultilingualEntityCandidates(sample.groundTruth.refFormatted)) {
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

	// Stratify by (language bucket, slice) so multilingual and non-Latin slices get balanced representation.
	const byStratum = new Map<string, ManifestSample[]>()
	for (const s of speech) {
		const lang = resolveSampleLanguageBuckets(s).join('+') || s.groundTruth.language || 'unknown'
		const key = `${lang}:${s.tags.slice || 'default'}`
		const list = byStratum.get(key) ?? []
		list.push(s)
		byStratum.set(key, list)
	}

	const scoreSample = (s: ManifestSample) =>
		(s.groundTruth.entities?.length ?? 0) * 4 +
		extractMultilingualEntityCandidates(s.groundTruth.refFormatted).length

	for (const list of byStratum.values()) {
		list.sort((a, b) => scoreSample(b) - scoreSample(a) || a.sampleId.localeCompare(b.sampleId))
	}

	const selected: ManifestSample[] = []
	const strata = [...byStratum.keys()].sort().map((k) => byStratum.get(k) ?? [])
	let round = 0
	while (selected.length < maxSamples) {
		let added = false
		for (const list of strata) {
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
	entries?: SuiteGlossaryEntry[]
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
		entries?: unknown
		summary?: unknown
	}
	if (!Array.isArray(parsed.terms)) {
		throw new Error('Magpie glossary extractor response missing terms array')
	}
	const rawTerms = parsed.terms.filter((item): item is string => typeof item === 'string')
	const terms = sanitizeGlossaryTerms(rawTerms)
	const entries = Array.isArray(parsed.entries)
		? normalizeGlossaryEntries(parsed.entries as SuiteGlossaryEntry[]).filter((e) =>
				terms.some((t) => t.toLowerCase() === e.term.toLowerCase()),
			)
		: undefined
	const summary = typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 600) : ''
	return { terms, ...(entries && entries.length > 0 ? { entries } : {}), summary }
}

export function verifyExtractedGlossaryTerms(
	terms: readonly string[],
	samples: readonly ManifestSample[],
	entries?: readonly SuiteGlossaryEntry[],
): string[] {
	const report = lintSuiteGlossary({ terms, entries, samples })
	const blocked = new Set<string>()
	for (const err of report.errors) {
		if (err.term) blocked.add(err.term.toLowerCase())
	}
	for (const warn of report.warnings) {
		if (warn.code === 'zero_hit' && warn.term) blocked.add(warn.term.toLowerCase())
	}
	return terms.filter((t) => !blocked.has(t.toLowerCase()))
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
	const verified = verifyExtractedGlossaryTerms(parsed.terms, bundle.samples, parsed.entries)
	const finalTerms = verified.length > 0 ? verified : parsed.terms
	return params.evalDb.upsertDatasetGlossary({
		datasetId: params.datasetId,
		terms: finalTerms,
		source: 'ai',
		summary: parsed.summary || `AI-extracted ${finalTerms.length} recurring domain terms.`,
		modelUsed: usedModel,
	})
}
