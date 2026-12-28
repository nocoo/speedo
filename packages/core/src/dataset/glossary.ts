import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
	type DatasetGlossaryRecord,
	type GlossaryLintIssue,
	type GlossaryLintReport,
	type GlossaryTermCategory,
	type GlossaryTermTier,
	type ManifestSample,
	SUITE_GLOSSARY_MAX_TERMS,
	type SuiteGlossaryEntry,
	type SuiteGlossaryFile,
} from '@speedo/shared'

import type { EvalDatabase } from '../db/eval-db.ts'
import { buildVocabSnapshotHash } from '../scoring/dimensions.ts'

export const SUITE_GLOSSARY_FILENAME = 'glossary.json'

const TIER_ORDER: Record<GlossaryTermTier, number> = {
	P0: 0,
	P1: 1,
	P2: 2,
	P3: 3,
}

const VALID_TIERS = new Set<GlossaryTermTier>(['P0', 'P1', 'P2', 'P3'])
const VALID_CATEGORIES = new Set<GlossaryTermCategory>([
	'person',
	'organization',
	'product',
	'term',
	'location',
	'title',
	'acronym',
	'other',
])

const BANNED_GENERIC_TERMS = new Set([
	'the',
	'this',
	'that',
	'they',
	'there',
	'with',
	'from',
	'have',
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
	'good',
	'make',
	'like',
	'know',
	'want',
	'need',
	'about',
	'after',
	'before',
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
	'no',
	'bug',
	'debug',
	'agile',
	'code review',
	'clear cache',
	'frame rate',
	'changelog',
	'security patches',
	'performance improvements',
	'mobile app',
	'information',
	'management',
	'systems',
	'update',
	'release',
	'deadline',
	'upgrade',
	'discover',
	'ai',
	'it',
	'ok',
	'pm',
	'am',
	'tv',
	'pc',
	'id',
	'长镜头',
	'一镜到底',
	'哭戏',
	'飞车戏',
	'反差萌',
	'童星',
	'分镜',
	'老年妆',
	'瘫痪',
	'气喘',
])

export function normalizeGlossaryLangTag(raw?: string): string | undefined {
	if (!raw) return undefined
	const cleaned = raw.trim().toLowerCase().replace(/_/g, '-')
	if (!cleaned || cleaned === 'none') return undefined
	if (cleaned === 'all' || cleaned === 'common' || cleaned === 'shared' || cleaned === '*') {
		return 'all'
	}
	if (
		cleaned === 'zh-tw' ||
		cleaned === 'zh-hk' ||
		cleaned === 'zh-mo' ||
		cleaned === 'zh-hant' ||
		cleaned === 'hant'
	) {
		return 'zh-hant'
	}
	if (
		cleaned === 'zh-cn' ||
		cleaned === 'zh-sg' ||
		cleaned === 'zh-hans' ||
		cleaned === 'hans' ||
		cleaned === 'zh'
	) {
		return 'zh-hans'
	}
	if (cleaned === 'yue' || cleaned === 'zh-yue') return 'yue'
	if (cleaned === 'multi' || cleaned === 'auto' || cleaned === 'unknown') return 'multi'
	const parts = cleaned.split('-').filter(Boolean)
	if (parts.length >= 2 && (parts[1] === 'en' || parts[parts.length - 1] === 'en')) {
		return cleaned
	}
	return parts[0]
}

export function resolveSampleLanguageBuckets(sample: ManifestSample): string[] {
	if (sample.groundTruth.isNonSpeechFixture) return []
	const raw = (sample.groundTruth.language ?? '').trim().toLowerCase().replace(/_/g, '-')
	const expectedScript = sample.groundTruth.probeContract?.expectedScript
	if (expectedScript === 'Hant') {
		return raw === 'zh-en' || raw === 'en-zh' ? ['zh-hant', 'en'] : ['zh-hant']
	}
	if (expectedScript === 'Hans') {
		return raw === 'zh-en' || raw === 'en-zh' ? ['zh-hans', 'en'] : ['zh-hans']
	}
	if (!raw || raw === 'none') return []
	if (raw === 'multi' || raw === 'auto' || raw === 'unknown') return ['__all__']
	if (raw === 'zh-en' || raw === 'en-zh') return ['zh-hans', 'en']
	const csMatch = /^([a-z]{2,3})(?:-[a-z]{2})?-en(?:-[a-z]{2})?$/.exec(raw)
	if (csMatch?.[1] && csMatch[1] !== 'en') {
		const primary = normalizeGlossaryLangTag(csMatch[1])
		return primary ? [primary, 'en'] : ['en']
	}
	const norm = normalizeGlossaryLangTag(raw)
	return norm ? [norm] : []
}

function parseEntryLangSet(raw?: string): Set<string> {
	if (!raw?.trim()) return new Set(['all'])
	const out = new Set<string>()
	for (const part of raw.split(',')) {
		const norm = normalizeGlossaryLangTag(part)
		if (norm) out.add(norm)
	}
	return out.size > 0 ? out : new Set(['all'])
}

export function resolveSampleHotwords(params: {
	sample: ManifestSample
	hotwords?: readonly string[]
	entries?: readonly SuiteGlossaryEntry[]
}): { bucketKey: string; hotwords: string[] } {
	if (params.sample.groundTruth.isNonSpeechFixture) {
		return { bucketKey: '__non_speech__', hotwords: [] }
	}
	if (!params.hotwords || params.hotwords.length === 0) {
		return { bucketKey: '__none__', hotwords: [] }
	}
	const hasLangTags = Boolean(params.entries?.some((e) => Boolean(e.lang?.trim())))
	if (!hasLangTags || !params.entries) {
		return { bucketKey: '__flat__', hotwords: [...params.hotwords] }
	}
	const sampleBuckets = resolveSampleLanguageBuckets(params.sample)
	if (sampleBuckets.length === 0) {
		return { bucketKey: '__none__', hotwords: [] }
	}
	if (sampleBuckets.includes('__all__')) {
		return { bucketKey: '__all__', hotwords: [...params.hotwords] }
	}
	const bucketSet = new Set(sampleBuckets)
	const entryLangs = new Map<string, Set<string>>()
	for (const entry of params.entries) {
		const key = cleanGlossaryTerm(entry.term).toLowerCase()
		if (!key) continue
		const set = entryLangs.get(key) ?? new Set<string>()
		for (const tag of parseEntryLangSet(entry.lang)) set.add(tag)
		entryLangs.set(key, set)
	}
	const filtered: string[] = []
	for (const term of params.hotwords) {
		const key = cleanGlossaryTerm(term).toLowerCase()
		const langs = entryLangs.get(key)
		if (!langs || langs.has('all')) {
			filtered.push(term)
			continue
		}
		for (const lang of langs) {
			if (bucketSet.has(lang)) {
				filtered.push(term)
				break
			}
		}
	}
	if (filtered.length === 0) {
		return { bucketKey: '__none__', hotwords: [] }
	}
	return {
		bucketKey: [...bucketSet].sort().join('+'),
		hotwords: filtered,
	}
}

const CJK_OR_KANA_OR_HANGUL_RE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/
const SENTENCE_PUNCT_RE = /[,，。；;?!！？]/
const COMBINING_MARK_RE = /\p{M}/u

const LATIN_DIACRITIC_CHAR_RE = /[\u00C0-\u024F\u1E00-\u1EFF]/

function escapeRegExp(input: string): string {
	return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function hasCombiningDiacritic(text: string): boolean {
	for (const ch of text) {
		if (LATIN_DIACRITIC_CHAR_RE.test(ch) && COMBINING_MARK_RE.test(ch.normalize('NFKD'))) {
			return true
		}
	}
	return false
}

export function cleanGlossaryTerm(raw: string): string {
	return raw.trim().replace(/\s+/g, ' ')
}

export function normalizeGlossaryEntries(
	entries: readonly SuiteGlossaryEntry[],
): SuiteGlossaryEntry[] {
	const seen = new Set<string>()
	const cleaned: Array<{ entry: SuiteGlossaryEntry; idx: number }> = []
	for (let idx = 0; idx < entries.length; idx++) {
		const raw = entries[idx]
		if (!raw || typeof raw.term !== 'string') continue
		const term = cleanGlossaryTerm(raw.term)
		if (!term || term.length > 64) continue
		const key = term.toLowerCase()
		if (seen.has(key)) continue
		seen.add(key)
		const tier: GlossaryTermTier = VALID_TIERS.has(raw.tier) ? raw.tier : 'P1'
		const category: GlossaryTermCategory = VALID_CATEGORIES.has(raw.category)
			? raw.category
			: 'other'
		cleaned.push({
			idx,
			entry: {
				term,
				tier,
				category,
				...(raw.lang?.trim() ? { lang: raw.lang.trim() } : {}),
				...(raw.rationale?.trim() ? { rationale: raw.rationale.trim() } : {}),
			},
		})
	}
	cleaned.sort((a, b) => TIER_ORDER[a.entry.tier] - TIER_ORDER[b.entry.tier] || a.idx - b.idx)
	return cleaned.slice(0, SUITE_GLOSSARY_MAX_TERMS).map((x) => x.entry)
}

export function parseHotwordsInputFile(rawText: string): {
	terms: string[]
	entries?: SuiteGlossaryEntry[]
	summary?: string
	source?: 'ai' | 'manual'
	version?: string
} {
	const trimmed = rawText.trim()
	if (!trimmed) return { terms: [] }

	if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
		const parsed = JSON.parse(trimmed) as unknown
		if (Array.isArray(parsed)) {
			return {
				terms: parsed.map((x) => cleanGlossaryTerm(String(x ?? ''))).filter(Boolean),
			}
		}
		if (parsed && typeof parsed === 'object') {
			const obj = parsed as {
				terms?: unknown
				entries?: unknown
				summary?: unknown
				source?: unknown
				version?: unknown
			}
			const rawEntries = Array.isArray(obj.entries)
				? (obj.entries as SuiteGlossaryEntry[])
				: undefined
			const normalizedEntries = rawEntries ? normalizeGlossaryEntries(rawEntries) : undefined
			const rawTerms = Array.isArray(obj.terms)
				? obj.terms.map((x) => cleanGlossaryTerm(String(x ?? ''))).filter(Boolean)
				: (normalizedEntries?.map((e) => e.term) ?? [])
			return {
				terms: rawTerms,
				...(normalizedEntries && normalizedEntries.length > 0
					? { entries: normalizedEntries }
					: {}),
				...(typeof obj.summary === 'string' && obj.summary.trim()
					? { summary: obj.summary.trim() }
					: {}),
				...(obj.source === 'ai' || obj.source === 'manual' ? { source: obj.source } : {}),
				...(typeof obj.version === 'string' && obj.version.trim()
					? { version: obj.version.trim() }
					: {}),
			}
		}
	}

	const lines = trimmed
		.split(/\r?\n/)
		.map((ln) => cleanGlossaryTerm(ln))
		.filter((ln) => ln.length > 0 && !ln.startsWith('#'))
	return { terms: lines }
}

export function loadSuiteGlossaryFile(datasetDir: string): SuiteGlossaryFile | null {
	const filePath = join(datasetDir, SUITE_GLOSSARY_FILENAME)
	if (!existsSync(filePath)) return null
	const raw = readFileSync(filePath, 'utf8')
	const parsed = JSON.parse(raw) as Partial<SuiteGlossaryFile>
	const entries = Array.isArray(parsed.entries)
		? normalizeGlossaryEntries(parsed.entries)
		: undefined
	const seen = new Set<string>()
	const sourceTerms = Array.isArray(parsed.terms)
		? parsed.terms
		: (entries?.map((e) => e.term) ?? [])
	const terms: string[] = []
	for (const rawTerm of sourceTerms) {
		if (typeof rawTerm !== 'string') continue
		const clean = cleanGlossaryTerm(rawTerm)
		if (!clean || clean.length > 64) continue
		const key = clean.toLowerCase()
		if (seen.has(key)) continue
		seen.add(key)
		terms.push(clean)
		if (terms.length >= SUITE_GLOSSARY_MAX_TERMS) break
	}
	if (terms.length === 0) return null
	return {
		schemaVersion: '1.0',
		datasetId: typeof parsed.datasetId === 'string' ? parsed.datasetId : '',
		version: typeof parsed.version === 'string' && parsed.version.trim() ? parsed.version : '1.0.0',
		source: parsed.source === 'ai' ? 'ai' : 'manual',
		summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
		updatedAt:
			typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim()
				? parsed.updatedAt
				: new Date().toISOString(),
		terms,
		...(entries && entries.length > 0 ? { entries } : {}),
	}
}

export function writeSuiteGlossaryFile(datasetDir: string, file: SuiteGlossaryFile): string {
	const entries = file.entries ? normalizeGlossaryEntries(file.entries) : undefined
	const seen = new Set<string>()
	const terms: string[] = []
	const inputTerms = file.terms.length > 0 ? file.terms : (entries?.map((e) => e.term) ?? [])
	for (const raw of inputTerms) {
		const clean = cleanGlossaryTerm(raw)
		if (!clean || clean.length > 64) continue
		const key = clean.toLowerCase()
		if (seen.has(key)) continue
		seen.add(key)
		terms.push(clean)
		if (terms.length >= SUITE_GLOSSARY_MAX_TERMS) break
	}
	const payload: SuiteGlossaryFile = {
		schemaVersion: '1.0',
		datasetId: file.datasetId,
		version: file.version || '1.0.0',
		source: file.source,
		summary: file.summary.trim().slice(0, 600),
		updatedAt: file.updatedAt || new Date().toISOString(),
		terms,
		...(entries && entries.length > 0 ? { entries } : {}),
	}
	const filePath = join(datasetDir, SUITE_GLOSSARY_FILENAME)
	writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
	return filePath
}

export function syncSuiteGlossaryFromDisk(
	datasetId: string,
	datasetDir: string,
	evalDb: EvalDatabase,
): DatasetGlossaryRecord | null {
	const file = loadSuiteGlossaryFile(datasetDir)
	if (!file) return evalDb.getDatasetGlossary(datasetId)
	const existingActive = evalDb.getActiveVocabVersion(datasetId)
	const diskSnap = buildVocabSnapshotHash(file.terms, file.entries)
	const expectedLabel = `v${file.version}`
	if (
		existingActive &&
		existingActive.contentSha256 === diskSnap.contentSha256 &&
		existingActive.versionLabel === expectedLabel &&
		existingActive.source === file.source &&
		existingActive.summary === file.summary &&
		existingActive.hasLangBuckets === diskSnap.hasLangBuckets
	) {
		return evalDb.getDatasetGlossary(datasetId)
	}
	return evalDb.upsertDatasetGlossary({
		datasetId,
		terms: file.terms,
		entries: file.entries,
		versionLabel: expectedLabel,
		source: file.source,
		summary: file.summary,
		modelUsed: `glossary.json@${file.version}`,
	})
}

export function syncAllSuiteGlossariesFromDisk(
	datasetDirs: ReadonlyMap<string, string>,
	evalDb: EvalDatabase,
): number {
	let synced = 0
	for (const [datasetId, dir] of datasetDirs) {
		if (!existsSync(join(dir, SUITE_GLOSSARY_FILENAME))) continue
		const before = evalDb.getActiveVocabVersion(datasetId)
		syncSuiteGlossaryFromDisk(datasetId, dir, evalDb)
		const after = evalDb.getActiveVocabVersion(datasetId)
		if (
			after &&
			(!before ||
				before.vocabId !== after.vocabId ||
				before.versionLabel !== after.versionLabel ||
				before.summary !== after.summary)
		) {
			synced++
		}
	}
	return synced
}

function matchTermInLowerText(term: string, textLower: string): 'direct' | 'spelled' | 'none' {
	const t = term.trim().toLowerCase()
	if (!t) return 'none'
	if (CJK_OR_KANA_OR_HANGUL_RE.test(t)) {
		if (textLower.includes(t)) return 'direct'
		if (textLower.replace(/\s+/g, '').includes(t.replace(/\s+/g, ''))) return 'direct'
		return 'none'
	}
	const tokens = t.split(/[\s-]+/).filter(Boolean)
	if (tokens.length === 0) return 'none'
	const pat = new RegExp(
		`(?<![a-z0-9])${tokens.map((tok) => escapeRegExp(tok)).join('[\\s-]+')}(?![a-z0-9])`,
	)
	if (pat.test(textLower)) return 'direct'
	if (/^[a-z]{2,8}$/.test(t)) {
		const spaced = new RegExp(`(?<![a-z0-9])${t.split('').join('\\s+')}(?![a-z0-9])`)
		if (spaced.test(textLower)) return 'spelled'
	}
	return 'none'
}

function approximateWhisperTokens(terms: readonly string[]): number {
	const joined = terms.join(', ')
	if (!joined) return 0
	const cjkChars = (joined.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length
	const nonCjk = joined.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, '')
	return Math.ceil(cjkChars * 1.6 + nonCjk.length / 4)
}

export function lintSuiteGlossary(params: {
	terms: readonly string[]
	entries?: readonly SuiteGlossaryEntry[]
	samples: readonly ManifestSample[]
	maxTerms?: number
}): GlossaryLintReport {
	const maxTerms = params.maxTerms ?? SUITE_GLOSSARY_MAX_TERMS
	const errors: GlossaryLintIssue[] = []
	const warnings: GlossaryLintIssue[] = []

	if (params.terms.length > maxTerms) {
		errors.push({
			severity: 'error',
			code: 'over_capacity',
			detail: `Glossary has ${params.terms.length} terms, exceeding max ceiling ${maxTerms}`,
		})
	}

	const seen = new Set<string>()
	const uniqueTerms: string[] = []
	for (const raw of params.terms) {
		const clean = cleanGlossaryTerm(raw)
		if (!clean) {
			errors.push({ severity: 'error', code: 'empty_term', detail: 'Contains blank term entry' })
			continue
		}
		const lower = clean.toLowerCase()
		if (seen.has(lower)) {
			errors.push({
				severity: 'error',
				code: 'duplicate_term',
				term: clean,
				detail: `Duplicate term (case-insensitive): '${clean}'`,
			})
			continue
		}
		seen.add(lower)
		uniqueTerms.push(clean)

		if (BANNED_GENERIC_TERMS.has(lower)) {
			errors.push({
				severity: 'error',
				code: 'banned_generic',
				term: clean,
				detail: `Generic/stopword term '${clean}' risks over-biasing ordinary speech`,
			})
		}
		const isCjk = CJK_OR_KANA_OR_HANGUL_RE.test(clean)
		if (!isCjk && /^[a-z0-9]{1,2}$/i.test(clean) && !BANNED_GENERIC_TERMS.has(lower)) {
			errors.push({
				severity: 'error',
				code: 'short_latin_term',
				term: clean,
				detail: `Ultra-short ASCII term '${clean}' (<=2 chars) risks false triggers`,
			})
		}
		const latinWords = clean.split(/\s+/).filter(Boolean).length
		if (
			SENTENCE_PUNCT_RE.test(clean) ||
			(!isCjk && latinWords > 5) ||
			(isCjk && clean.length > 14)
		) {
			errors.push({
				severity: 'error',
				code: 'sentence_fragment',
				term: clean,
				detail: `Term '${clean}' looks like a sentence fragment or contains sentence punctuation`,
			})
		}
		if (hasCombiningDiacritic(clean)) {
			warnings.push({
				severity: 'warning',
				code: 'diacritic_term',
				term: clean,
				detail: `Term '${clean}' contains Latin diacritics (auto-stripped for Fun-ASR)`,
			})
		}
	}

	for (let i = 0; i < uniqueTerms.length; i++) {
		const a = uniqueTerms[i] as string
		if (a.length < 4) continue
		const aLow = a.toLowerCase()
		for (let j = 0; j < uniqueTerms.length; j++) {
			if (i === j) continue
			const b = uniqueTerms[j] as string
			const bLow = b.toLowerCase()
			if (bLow.length > aLow.length && bLow.includes(aLow)) {
				const boundaryOk =
					CJK_OR_KANA_OR_HANGUL_RE.test(aLow) ||
					new RegExp(`(?<![a-z0-9])${escapeRegExp(aLow)}(?![a-z0-9])`).test(bLow)
				if (boundaryOk) {
					warnings.push({
						severity: 'warning',
						code: 'substring_overlap',
						term: a,
						detail: `'${a}' is a substring of '${b}'`,
					})
					break
				}
			}
		}
	}

	const speechSamples = params.samples.filter((s) => !s.groundTruth.isNonSpeechFixture)
	const distinctLangs = new Set<string>()
	for (const s of speechSamples) {
		for (const b of resolveSampleLanguageBuckets(s)) {
			if (b !== '__all__') distinctLangs.add(b)
		}
	}
	const hasLangBucketEntries = Boolean(params.entries?.some((e) => Boolean(e.lang?.trim())))
	if (distinctLangs.size >= 2 && uniqueTerms.length > 0 && !hasLangBucketEntries) {
		warnings.push({
			severity: 'warning',
			code: 'unbucketed_multilingual',
			detail: `Multilingual suite spans ${distinctLangs.size} language buckets (${[...distinctLangs].sort().join(', ')}) without per-entry lang tags`,
		})
	}
	const entryLangsByTerm = new Map<string, Set<string>>()
	if (params.entries) {
		for (const e of params.entries) {
			if (!e.lang?.trim()) continue
			entryLangsByTerm.set(cleanGlossaryTerm(e.term).toLowerCase(), parseEntryLangSet(e.lang))
		}
	}
	const sampleTexts = speechSamples.map((s) => ({
		sampleId: s.sampleId,
		slice: s.tags.slice || 'default',
		langBuckets: new Set(resolveSampleLanguageBuckets(s)),
		refLow: `${s.groundTruth.refFormatted ?? ''} ${s.groundTruth.refSpoken ?? ''}`.toLowerCase(),
		entities: s.groundTruth.entities ?? [],
	}))

	const coveredClipIds = new Set<string>()
	let hitTermCount = 0
	let zeroHitCount = 0
	let multiHitTermCount = 0

	for (const term of uniqueTerms) {
		let directHits = 0
		let spelledHits = 0
		const termLangs = entryLangsByTerm.get(term.toLowerCase())
		for (const s of sampleTexts) {
			if (termLangs && !termLangs.has('all') && !s.langBuckets.has('__all__')) {
				let langOverlap = false
				for (const tl of termLangs) {
					if (s.langBuckets.has(tl)) {
						langOverlap = true
						break
					}
				}
				if (!langOverlap) continue
			}
			const match = matchTermInLowerText(term, s.refLow)
			if (match === 'direct') {
				directHits++
				coveredClipIds.add(s.sampleId)
			} else if (match === 'spelled') {
				spelledHits++
				coveredClipIds.add(s.sampleId)
			}
		}
		const totalHits = directHits + spelledHits
		if (totalHits === 0) {
			zeroHitCount++
			warnings.push({
				severity: 'warning',
				code: 'zero_hit',
				term,
				detail: `Term '${term}' never appears in the provided speech transcripts`,
			})
		} else {
			hitTermCount++
			if (totalHits >= 2) multiHitTermCount++
			if (directHits === 0 && spelledHits > 0) {
				warnings.push({
					severity: 'warning',
					code: 'spaced_acronym_only',
					term,
					detail: `Term '${term}' only matches spaced letters in transcripts (${spelledHits} clips)`,
				})
			}
		}
	}

	const sliceCoverage: Record<string, { covered: number; total: number }> = {}
	let entityTotalOccurrences = 0
	let entityCoveredOccurrences = 0
	const termLowers = uniqueTerms.map((t) => ({
		low: t.toLowerCase(),
		compact: t.toLowerCase().replace(/[\s-]+/g, ''),
	}))

	for (const s of sampleTexts) {
		const bucket = sliceCoverage[s.slice] ?? { covered: 0, total: 0 }
		bucket.total++
		if (coveredClipIds.has(s.sampleId)) bucket.covered++
		sliceCoverage[s.slice] = bucket

		for (const rawEnt of s.entities) {
			const ent = cleanGlossaryTerm(rawEnt)
			if (!ent) continue
			entityTotalOccurrences++
			const ek = ent.toLowerCase()
			const ekCompact = ek.replace(/[\s-]+/g, '')
			const matched = termLowers.some(
				(t) =>
					t.low === ek ||
					t.compact === ekCompact ||
					(t.low.length >= 3 && (ek.includes(t.low) || t.low.includes(ek))),
			)
			if (matched) entityCoveredOccurrences++
		}
	}

	for (const [slice, counts] of Object.entries(sliceCoverage)) {
		if (counts.total >= 5 && counts.covered === 0) {
			warnings.push({
				severity: 'warning',
				code: 'uncovered_slice',
				detail: `Slice '${slice}' has 0/${counts.total} clips covered by glossary`,
			})
		}
	}

	const tierBreakdown: Record<GlossaryTermTier, number> = { P0: 0, P1: 0, P2: 0, P3: 0 }
	if (params.entries && params.entries.length > 0) {
		for (const e of params.entries) {
			tierBreakdown[VALID_TIERS.has(e.tier) ? e.tier : 'P1']++
		}
	} else {
		tierBreakdown.P0 = Math.min(uniqueTerms.length, 80)
		tierBreakdown.P1 = Math.max(0, Math.min(uniqueTerms.length, 200) - 80)
		tierBreakdown.P2 = Math.max(0, Math.min(uniqueTerms.length, 500) - 200)
		tierBreakdown.P3 = Math.max(0, uniqueTerms.length - 500)
	}

	const clipCoveragePct =
		speechSamples.length > 0
			? Number(((coveredClipIds.size / speechSamples.length) * 100).toFixed(1))
			: 0
	const entityRecallPct =
		entityTotalOccurrences > 0
			? Number(((entityCoveredOccurrences / entityTotalOccurrences) * 100).toFixed(1))
			: null

	return {
		termCount: uniqueTerms.length,
		maxTerms,
		speechSampleCount: speechSamples.length,
		hitTermCount,
		zeroHitCount,
		multiHitTermCount,
		coveredClipCount: coveredClipIds.size,
		clipCoveragePct,
		entityTotalOccurrences,
		entityCoveredOccurrences,
		entityRecallPct,
		sliceCoverage,
		tierBreakdown,
		prefixBudgets: {
			top80Chars: uniqueTerms.slice(0, 80).join(', ').length,
			top120ApproxTokens: approximateWhisperTokens(uniqueTerms.slice(0, 120)),
			top200Count: Math.min(uniqueTerms.length, 200),
			top500Count: Math.min(uniqueTerms.length, 500),
			top1000Count: Math.min(uniqueTerms.length, 1000),
		},
		errors,
		warnings,
		ok: errors.length === 0,
	}
}
