export const NORMALIZER_VERSION = 'norm-ts-v2.0.0'

const EN_CONTRACTIONS: ReadonlyArray<readonly [RegExp, string]> = [
	[/\bwon't\b/g, 'will not'],
	[/\bcan't\b/g, 'cannot'],
	[/\bshan't\b/g, 'shall not'],
	[/\blet's\b/g, 'let us'],
	[/\bi'm\b/g, 'i am'],
	[/\byou're\b/g, 'you are'],
	[/\bwe're\b/g, 'we are'],
	[/\bthey're\b/g, 'they are'],
	[/\bit's\b/g, 'it is'],
	[/\bthat's\b/g, 'that is'],
	[/\bthere's\b/g, 'there is'],
	[/\bwhat's\b/g, 'what is'],
	[/\bwho's\b/g, 'who is'],
	[/\bi've\b/g, 'i have'],
	[/\byou've\b/g, 'you have'],
	[/\bwe've\b/g, 'we have'],
	[/\bthey've\b/g, 'they have'],
	[/\bi'll\b/g, 'i will'],
	[/\byou'll\b/g, 'you will'],
	[/\bwe'll\b/g, 'we will'],
	[/\bthey'll\b/g, 'they will'],
	[/\bi'd\b/g, 'i would'],
	[/\bdon't\b/g, 'do not'],
	[/\bdoesn't\b/g, 'does not'],
	[/\bdidn't\b/g, 'did not'],
	[/\bisn't\b/g, 'is not'],
	[/\baren't\b/g, 'are not'],
	[/\bwasn't\b/g, 'was not'],
	[/\bweren't\b/g, 'were not'],
	[/\bhaven't\b/g, 'have not'],
	[/\bhasn't\b/g, 'has not'],
	[/\bhadn't\b/g, 'had not'],
	[/\bwouldn't\b/g, 'would not'],
	[/\bcouldn't\b/g, 'could not'],
	[/\bshouldn't\b/g, 'should not'],
]

const ZH_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const
const EN_ONES = [
	'zero',
	'one',
	'two',
	'three',
	'four',
	'five',
	'six',
	'seven',
	'eight',
	'nine',
	'ten',
	'eleven',
	'twelve',
	'thirteen',
	'fourteen',
	'fifteen',
	'sixteen',
	'seventeen',
	'eighteen',
	'nineteen',
] as const
const EN_TENS = [
	'',
	'',
	'twenty',
	'thirty',
	'forty',
	'fifty',
	'sixty',
	'seventy',
	'eighty',
	'ninety',
] as const

const CJK_NO_SPACE_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/
const WORD_CHAR_RE = /[\p{L}\p{N}]/u
const PUNCT_STRIP_RE = /[^\p{L}\p{N}\s]/gu
const EN_FILLER_RE = /\b(?:uh+|um+|erm+|hmm+|mm+)\b/gi
const ZH_FILLER_RE = /(?:^|[\s,，。！？!?、;；:：])(?:呃|嗯)+(?=$|[\s,，。！？!?、;；:：])/g
const AR_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g

export interface NormalizeSpokenOptions {
	stripFillers?: boolean
}

export function normalizeFormatted(text: string): string {
	return text.normalize('NFKC').replace(/\s+/g, ' ').trim()
}

function applyLanguageSpecificNorm(input: string, language: string): string {
	const lang = language.toLowerCase().split(/[-_]/)[0] ?? 'en'
	let s = input

	if (lang === 'fr') {
		s = s
			.replace(/œ/g, 'oe')
			.replace(/æ/g, 'ae')
			.replace(/\b(l|d|qu|j|c|n|s|m|t)'/gi, '$1 ')
	} else if (lang === 'de') {
		s = s.replace(/ß/g, 'ss').replace(/(\d),(\d)/g, '$1.$2')
	} else if (lang === 'es') {
		s = s.replace(/[¿¡]/g, ' ')
	} else if (lang === 'ar') {
		s = s.replace(AR_DIACRITICS_RE, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
	} else if (lang === 'ja') {
		s = s.replace(/[・、「」『』【】]/g, '')
	}

	return s
}

export function normalizeSpoken(
	text: string,
	language = 'en',
	options?: NormalizeSpokenOptions,
): string {
	if (!text) return ''
	const stripFillers = options?.stripFillers ?? true
	let s = text.normalize('NFKC').toLowerCase()
	s = s.replace(/[‘’‛`´]/g, "'")
	s = applyLanguageSpecificNorm(s, language)

	for (const [pattern, replacement] of EN_CONTRACTIONS) {
		s = s.replace(pattern, replacement)
	}

	if (stripFillers) {
		s = s.replace(EN_FILLER_RE, ' ')
		s = s.replace(ZH_FILLER_RE, ' ')
	}

	s = expandNumbersWithContext(s, language)
	s = s.replace(PUNCT_STRIP_RE, ' ')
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

	for (const ch of text) {
		if (/\s/u.test(ch)) {
			flushLatin()
			continue
		}
		if (CJK_CHAR_RE.test(ch)) {
			flushLatin()
			units.push(ch)
			continue
		}
		if (WORD_CHAR_RE.test(ch) || (latinBuffer.length > 0 && (ch === "'" || ch === '-'))) {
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

function expandNumbersWithContext(input: string, defaultLang: string): string {
	return input.replace(
		/(\d+(?:\.\d+)?)(%?)/g,
		(full, numStr: string, pct: string, offset: number) => {
			const prevChar = offset > 0 ? (input[offset - 1] ?? '') : ''
			const nextIdx = offset + full.length
			const nextChar = nextIdx < input.length ? (input[nextIdx] ?? '') : ''

			const useZh = decideChineseNumberReading(prevChar, nextChar, defaultLang)
			if (useZh) {
				const body = expandChineseNumber(numStr)
				return pct === '%' ? `百分之${body}` : body
			}
			const body = expandEnglishNumber(numStr)
			return pct === '%' ? ` ${body} percent ` : ` ${body} `
		},
	)
}

function decideChineseNumberReading(
	prevChar: string,
	nextChar: string,
	defaultLang: string,
): boolean {
	if (CJK_NO_SPACE_RE.test(prevChar) || CJK_NO_SPACE_RE.test(nextChar)) return true
	if (/[a-z]/i.test(prevChar) || /[a-z]/i.test(nextChar)) return false
	return defaultLang.startsWith('zh')
}

function expandChineseNumber(numStr: string): string {
	if (numStr.includes('.')) {
		const [intPart = '0', decPart = ''] = numStr.split('.')
		const intWords = expandChineseInteger(intPart)
		const decWords = [...decPart].map((d) => ZH_DIGITS[Number(d)] ?? d).join('')
		return `${intWords}点${decWords}`
	}
	if (numStr.length >= 5 || (numStr.length > 1 && numStr.startsWith('0'))) {
		return [...numStr].map((d) => ZH_DIGITS[Number(d)] ?? d).join('')
	}
	return expandChineseInteger(numStr)
}

function expandChineseInteger(intStr: string): string {
	const n = Number(intStr)
	if (!Number.isFinite(n) || n < 0 || n >= 100000) {
		return [...intStr].map((d) => ZH_DIGITS[Number(d)] ?? d).join('')
	}
	if (n === 0) return '零'
	if (n >= 1900 && n <= 2099 && intStr.length === 4) {
		return [...intStr].map((d) => ZH_DIGITS[Number(d)] ?? d).join('')
	}

	const units = ['', '十', '百', '千', '万']
	const digits = [...String(n)].map(Number)
	let out = ''
	let zeroPending = false

	for (let i = 0; i < digits.length; i++) {
		const d = digits[i] ?? 0
		const pos = digits.length - 1 - i
		if (d === 0) {
			zeroPending = true
		} else {
			if (zeroPending && out.length > 0) {
				out += '零'
			}
			if (!(d === 1 && pos === 1 && out.length === 0)) {
				out += ZH_DIGITS[d]
			}
			out += units[pos] ?? ''
			zeroPending = false
		}
	}
	return out
}

function expandEnglishNumber(numStr: string): string {
	if (numStr.includes('.')) {
		const [intPart = '0', decPart = ''] = numStr.split('.')
		const intWords = expandEnglishInteger(intPart)
		const decWords = [...decPart].map((d) => EN_ONES[Number(d)] ?? d).join(' ')
		return `${intWords} point ${decWords}`
	}
	if ((numStr.length > 1 && numStr.startsWith('0')) || numStr.length > 6) {
		return [...numStr].map((d) => EN_ONES[Number(d)] ?? d).join(' ')
	}
	return expandEnglishInteger(numStr)
}

function expandEnglishInteger(intStr: string): string {
	const n = Number(intStr)
	if (!Number.isFinite(n) || n < 0) return intStr
	if (n < 20) return EN_ONES[n] ?? String(n)
	if (n < 100) {
		const ten = EN_TENS[Math.floor(n / 10)] ?? ''
		const rem = n % 10
		return rem === 0 ? ten : `${ten} ${EN_ONES[rem]}`
	}
	if (n < 1000) {
		const hund = `${EN_ONES[Math.floor(n / 100)]} hundred`
		const rem = n % 100
		return rem === 0 ? hund : `${hund} ${expandEnglishInteger(String(rem))}`
	}
	if (n < 1_000_000) {
		const thou = `${expandEnglishInteger(String(Math.floor(n / 1000)))} thousand`
		const rem = n % 1000
		return rem === 0 ? thou : `${thou} ${expandEnglishInteger(String(rem))}`
	}
	return [...intStr].map((d) => EN_ONES[Number(d)] ?? d).join(' ')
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
