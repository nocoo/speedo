import { normalizeEnglishText } from './normalizer/en-whisper.ts'
import {
	applyLanguageOrthography,
	extractBaseLanguage,
	mergeSpacedAcronyms,
	stripNonSpeechTags,
	stripSpokenFillers,
} from './normalizer/multilingual.ts'
import {
	countTradSimpVariantSubs,
	expandChineseNumbersInContext,
	toSimplifiedDiagnosticChar,
	TRAD_TO_SIMP_MAP,
} from './normalizer/zh-speechio.ts'

export const NORMALIZER_VERSION = 'norm-ts-v3.0.0'

export { TRAD_TO_SIMP_MAP, countTradSimpVariantSubs, toSimplifiedDiagnosticChar }

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/
const WORD_CHAR_RE = /[\p{L}\p{N}]/u
const PUNCT_STRIP_RE = /[^\p{L}\p{N}\s\uE000]/gu

export interface NormalizeSpokenOptions {
	stripFillers?: boolean
}

export function normalizeFormatted(text: string): string {
	return text.normalize('NFKC').replace(/\s+/g, ' ').trim()
}

/**
 * Authoritative deterministic rule-based normalizer (norm-ts-v3.0.0).
 * Combines openai/whisper English text & number normalization,
 * huggingface/open_asr_leaderboard non-speech tag stripping,
 * speechio Chinese numeric context rules (preserving Trad vs Simp script
 * fidelity in Norm MER), and fgnt/meeteval CJK/Latin acronym handling.
 */
export function normalizeSpoken(
	text: string,
	language = 'en',
	options?: NormalizeSpokenOptions,
): string {
	if (!text) return ''
	const stripFillers = options?.stripFillers ?? true
	const langLower = language.toLowerCase()
	const baseLang = extractBaseLanguage(langLower)

	let s = text.normalize('NFKC').toLowerCase()
	s = s.replace(/[‘’‛`´]/g, "'")
	s = stripNonSpeechTags(s)
	s = applyLanguageOrthography(s, baseLang)

	if (stripFillers) {
		s = stripSpokenFillers(s, baseLang)
	}

	// Expand Chinese/CJK-context Arabic digits before English number canonicalization
	s = expandChineseNumbersInContext(s, langLower)

	// Merge dotted & spaced single-letter acronyms BEFORE punctuation stripping so
	// sentence boundaries ("R I N A K E L L. I am") never bleed into the acronym.
	s = mergeSpacedAcronyms(s, baseLang)

	if (baseLang === 'en' || langLower.includes('en')) {
		s = normalizeEnglishText(s)
	} else {
		s = s
			.replace(/([\p{L}\p{N}])-([\p{L}\p{N}])/gu, '$1 $2')
			.replace(/([\p{L}\p{N}])-(?=\s|$)/gu, '$1 ')
			.replace(/\b(\d{1,3}(?:,\d{3})+)\b/g, (m) => m.replace(/,/g, ''))
	}

	// Preserve decimal points inside numeric tokens (e.g. 2.5, 12.5) while stripping punctuation
	s = s
		.replace(/(?<=\d)\.(?=\d)/g, '\uE000')
		.replace(PUNCT_STRIP_RE, ' ')
		.replace(/\uE000/g, '.')

	s = collapseCjkSpaces(s)
	return s.replace(/\s+/g, ' ').trim()
}

export function tokenizeMerUnits(text: string, includePunctuation: boolean): string[] {
	const units: string[] = []
	let latinBuffer = ''

	const flushLatin = () => {
		if (latinBuffer) {
			units.push(latinBuffer)
			latinBuffer = ''
		}
	}

	const chars = [...text]
	for (let i = 0; i < chars.length; i++) {
		const ch = chars[i] ?? ''
		if (/\s/u.test(ch)) {
			flushLatin()
			continue
		}
		if (CJK_CHAR_RE.test(ch)) {
			flushLatin()
			units.push(ch)
			continue
		}
		const prev = i > 0 ? (chars[i - 1] ?? '') : ''
		const next = i + 1 < chars.length ? (chars[i + 1] ?? '') : ''
		const isDecimalDot = ch === '.' && /\d/.test(prev) && /\d/.test(next)
		if (
			WORD_CHAR_RE.test(ch) ||
			isDecimalDot ||
			(latinBuffer.length > 0 && (ch === "'" || ch === '-'))
		) {
			latinBuffer += ch
			continue
		}
		flushLatin()
		if (includePunctuation) {
			units.push(ch)
		}
	}
	flushLatin()
	return units
}

function collapseCjkSpaces(input: string): string {
	let prev = input
	const re =
		/([\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff])\s+([\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff])/g
	for (;;) {
		const next = prev.replace(re, '$1$2')
		if (next === prev) return next
		prev = next
	}
}
