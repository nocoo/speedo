const AR_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g

// Bracketed non-speech tags per openai/whisper & huggingface/open_asr_leaderboard
const SQUARE_OR_ANGLE_TAG_RE = /[\[<][^\]>]*[\]>]/g
const PAREN_NON_SPEECH_TAG_RE =
	/\(\s*(?:laughter|laughing|applause|music|music playing|noise|background noise|silence|inaudible|unintelligible|crosstalk|cough|coughing|sigh|sighing|throat clearing|clears throat|gasp|groan|chuckle)\s*\)/gi

// Conservative multilingual spoken hesitation fillers
const EN_FILLER_RE = /\b(?:uh+|um+|erm+|hmm+|mm+|mhm+)\b/gi
const ZH_CORE_FILLER_RE = /(?:^|[\s,，。！？!?、;；:：])(?:呃|嗯)+(?=$|[\s,，。！？!?、;；:：])/g
const ZH_A_FILLER_RE = /(?:^|[\s,，。！？!?、;；:：])啊+(?=$|[\s,，。！？!?、;；:：])/g
const DE_FILLER_RE = /(?<![\p{L}\p{N}])(?:ähm?|ehm?)(?![\p{L}\p{N}])/giu
const FR_FILLER_RE = /(?<![\p{L}\p{N}])(?:euh+|eh+|hm+)(?![\p{L}\p{N}])/giu
const ES_FILLER_RE = /(?<![\p{L}\p{N}])(?:eh+|em+|mmm+)(?![\p{L}\p{N}])/giu
const JA_FILLER_RE =
	/(?:^|[\s、。,.!?！？])(?:えー?っ?と|えー+|あのー+|うーん+|うん|ああ)(?=$|[\s、。,.!?！？])/g

// Allowlisted 2-letter acronyms safe to merge when spaced ("a i" -> "ai", "u s" -> "us").
// Runs of >=3 single letters ("h s b c" -> "hsbc", "e m v" -> "emv") always merge outside FR/ES.
const TWO_LETTER_ACRONYMS = new Set([
	'ai',
	'ar',
	'cd',
	'ci',
	'db',
	'dl',
	'eu',
	'hr',
	'id',
	'io',
	'ip',
	'ml',
	'ok',
	'os',
	'pc',
	'pr',
	'qa',
	'tv',
	'ui',
	'uk',
	'us',
	'ux',
	'vr',
])

export function extractBaseLanguage(language: string): string {
	return language.toLowerCase().split(/[-_]/)[0] ?? 'en'
}

export function stripNonSpeechTags(input: string): string {
	return input.replace(SQUARE_OR_ANGLE_TAG_RE, ' ').replace(PAREN_NON_SPEECH_TAG_RE, ' ')
}

export function applyLanguageOrthography(input: string, baseLang: string): string {
	let s = input
	if (baseLang === 'fr') {
		s = s
			.replace(/œ/g, 'oe')
			.replace(/æ/g, 'ae')
			.replace(/\b(l|d|qu|j|c|n|s|m|t)'/gi, '$1 ')
	} else if (baseLang === 'de') {
		s = s.replace(/ß/g, 'ss').replace(/(\d),(\d)/g, '$1.$2')
	} else if (baseLang === 'es') {
		s = s.replace(/[¿¡]/g, ' ')
	} else if (baseLang === 'ar') {
		s = s.replace(AR_DIACRITICS_RE, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
	} else if (baseLang === 'ja') {
		s = s.replace(/[・、「」『』【】]/g, ' ')
	}
	return s
}

export function stripSpokenFillers(input: string, baseLang: string): string {
	let s = input.replace(EN_FILLER_RE, ' ')
	s = s.replace(ZH_CORE_FILLER_RE, ' ')
	if (baseLang === 'zh') {
		s = s.replace(ZH_A_FILLER_RE, ' ')
	} else if (baseLang === 'de') {
		s = s.replace(DE_FILLER_RE, ' ')
	} else if (baseLang === 'fr') {
		s = s.replace(FR_FILLER_RE, ' ')
	} else if (baseLang === 'es') {
		s = s.replace(ES_FILLER_RE, ' ')
	} else if (baseLang === 'ja') {
		s = s.replace(JA_FILLER_RE, ' ')
	}
	return s
}

// Collapse dotted abbreviations like "h.s.b.c.", "u.s.a.", "u.s.", "a.i." before punctuation strip
const DOTTED_ACRONYM_RE = /(?<![a-z0-9])([a-z](?:\.[a-z])+\.?)(?![a-z0-9])/g

/**
 * Collapses dotted abbreviations ("h.s.b.c." -> "hsbc", "u.s." -> "us") and merges
 * spaced single-letter Latin acronyms ("h s b c" -> "hsbc", "r i n a k e l l." -> "rinakell.")
 * BEFORE sentence punctuation is stripped so sentence boundaries never bleed into acronyms.
 */
export function mergeSpacedAcronyms(input: string, baseLang: string): string {
	if (baseLang === 'fr' || baseLang === 'es') return input
	const collapsedDots = input.replace(DOTTED_ACRONYM_RE, (full) => {
		const joined = full.replace(/\./g, '')
		if (joined.length >= 3 || TWO_LETTER_ACRONYMS.has(joined)) {
			return joined
		}
		return full
	})
	return collapsedDots.replace(
		/(^|[^a-z0-9])([a-z](?:[ \t]+[a-z])+)(?=$|[^a-z0-9])/g,
		(full, prefix: string, seq: string) => {
			const letters = seq.split(/[ \t]+/)
			if (letters.length >= 3) {
				return `${prefix}${letters.join('')}`
			}
			const joined = letters.join('')
			if (letters.length === 2 && TWO_LETTER_ACRONYMS.has(joined)) {
				return `${prefix}${joined}`
			}
			return full
		},
	)
}
