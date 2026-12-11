const EN_CONTRACTIONS: ReadonlyArray<readonly [RegExp, string]> = [
	[/\bwon't\b/g, 'will not'],
	[/\bcan't\b/g, 'cannot'],
	[/\bshan't\b/g, 'shall not'],
	[/\bain't\b/g, 'is not'],
	[/\blet's\b/g, 'let us'],
	[/\bgonna\b/g, 'going to'],
	[/\bwanna\b/g, 'want to'],
	[/\bgotta\b/g, 'got to'],
	[/\bi'm\b/g, 'i am'],
	[/\byou're\b/g, 'you are'],
	[/\bwe're\b/g, 'we are'],
	[/\bthey're\b/g, 'they are'],
	[/\bit's\b/g, 'it is'],
	[/\bthat's\b/g, 'that is'],
	[/\bthere's\b/g, 'there is'],
	[/\bhere's\b/g, 'here is'],
	[/\bwhere's\b/g, 'where is'],
	[/\bwhat's\b/g, 'what is'],
	[/\bwho's\b/g, 'who is'],
	[/\bhe's\b/g, 'he is'],
	[/\bshe's\b/g, 'she is'],
	[/\bi've\b/g, 'i have'],
	[/\byou've\b/g, 'you have'],
	[/\bwe've\b/g, 'we have'],
	[/\bthey've\b/g, 'they have'],
	[/\bi'll\b/g, 'i will'],
	[/\byou'll\b/g, 'you will'],
	[/\bwe'll\b/g, 'we will'],
	[/\bthey'll\b/g, 'they will'],
	[/\bhe'll\b/g, 'he will'],
	[/\bshe'll\b/g, 'she will'],
	[/\bit'll\b/g, 'it will'],
	[/\bi'd\b/g, 'i would'],
	[/\byou'd\b/g, 'you would'],
	[/\bwe'd\b/g, 'we would'],
	[/\bthey'd\b/g, 'they would'],
	[/\bhe'd\b/g, 'he would'],
	[/\bshe'd\b/g, 'she would'],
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
	[/\bmustn't\b/g, 'must not'],
	[/\bneedn't\b/g, 'need not'],
	[/\bmr\./g, 'mister '],
	[/\bmrs\./g, 'missus '],
	[/\bdr\./g, 'doctor '],
	[/\bst\./g, 'saint '],
	[/\bjr\./g, 'junior '],
	[/\bsr\./g, 'senior '],
	[/\bvs\./g, 'versus '],
]

// Compact UK -> US spelling dictionary derived from openai/whisper english.json
const EN_UK_TO_US: Readonly<Record<string, string>> = {
	acknowledgement: 'acknowledgment',
	aeroplane: 'airplane',
	ageing: 'aging',
	aluminium: 'aluminum',
	analyse: 'analyze',
	analysed: 'analyzed',
	analysing: 'analyzing',
	apologise: 'apologize',
	apologised: 'apologized',
	artefact: 'artifact',
	authorise: 'authorize',
	authorised: 'authorized',
	behaviour: 'behavior',
	behaviours: 'behaviors',
	cancelled: 'canceled',
	cancelling: 'canceling',
	catalogue: 'catalog',
	categorise: 'categorize',
	categorised: 'categorized',
	centre: 'center',
	centres: 'centers',
	cheque: 'check',
	cheques: 'checks',
	colour: 'color',
	colours: 'colors',
	coloured: 'colored',
	customise: 'customize',
	customised: 'customized',
	defence: 'defense',
	dialogue: 'dialog',
	enquire: 'inquire',
	enquiry: 'inquiry',
	favour: 'favor',
	favours: 'favors',
	favourite: 'favorite',
	fibre: 'fiber',
	finalise: 'finalize',
	finalised: 'finalized',
	fulfil: 'fulfill',
	grey: 'gray',
	honour: 'honor',
	honoured: 'honored',
	jewellery: 'jewelry',
	judgement: 'judgment',
	labelled: 'labeled',
	labelling: 'labeling',
	labour: 'labor',
	licence: 'license',
	litre: 'liter',
	litres: 'liters',
	manoeuvre: 'maneuver',
	maximise: 'maximize',
	metre: 'meter',
	metres: 'meters',
	minimise: 'minimize',
	modelled: 'modeled',
	modelling: 'modeling',
	neighbour: 'neighbor',
	neighbours: 'neighbors',
	normalise: 'normalize',
	normalised: 'normalized',
	offence: 'offense',
	optimise: 'optimize',
	optimised: 'optimized',
	organisation: 'organization',
	organisations: 'organizations',
	organise: 'organize',
	organised: 'organized',
	organising: 'organizing',
	paediatric: 'pediatric',
	practise: 'practice',
	prioritise: 'prioritize',
	prioritised: 'prioritized',
	programme: 'program',
	programmes: 'programs',
	realise: 'realize',
	realised: 'realized',
	realising: 'realizing',
	recognise: 'recognize',
	recognised: 'recognized',
	recognising: 'recognizing',
	sceptical: 'skeptical',
	skilful: 'skillful',
	specialise: 'specialize',
	specialised: 'specialized',
	standardise: 'standardize',
	standardised: 'standardized',
	summarise: 'summarize',
	summarised: 'summarized',
	synchronise: 'synchronize',
	synchronised: 'synchronized',
	theatre: 'theater',
	travelled: 'traveled',
	travelling: 'traveling',
	tyre: 'tire',
	tyres: 'tires',
	utilise: 'utilize',
	utilised: 'utilized',
	visualise: 'visualize',
}

const ONES: Readonly<Record<string, number>> = {
	zero: 0,
	oh: 0,
	one: 1,
	two: 2,
	three: 3,
	four: 4,
	five: 5,
	six: 6,
	seven: 7,
	eight: 8,
	nine: 9,
	ten: 10,
	eleven: 11,
	twelve: 12,
	thirteen: 13,
	fourteen: 14,
	fifteen: 15,
	sixteen: 16,
	seventeen: 17,
	eighteen: 18,
	nineteen: 19,
}

const TENS: Readonly<Record<string, number>> = {
	twenty: 20,
	thirty: 30,
	forty: 40,
	fifty: 50,
	sixty: 60,
	seventy: 70,
	eighty: 80,
	ninety: 90,
}

const SCALES: Readonly<Record<string, number>> = {
	hundred: 100,
	thousand: 1_000,
	million: 1_000_000,
	billion: 1_000_000_000,
}

const ORDINAL_ONES: Readonly<Record<string, number>> = {
	first: 1,
	second: 2,
	third: 3,
	fourth: 4,
	fifth: 5,
	sixth: 6,
	seventh: 7,
	eighth: 8,
	ninth: 9,
	tenth: 10,
	eleventh: 11,
	twelfth: 12,
	thirteenth: 13,
	fourteenth: 14,
	fifteenth: 15,
	sixteenth: 16,
	seventeenth: 17,
	eighteenth: 18,
	nineteenth: 19,
	twentieth: 20,
	thirtieth: 30,
	fortieth: 40,
	fiftieth: 50,
	sixtieth: 60,
	seventieth: 70,
	eightieth: 80,
	ninetieth: 90,
}

const ORDINAL_SCALES: Readonly<Record<string, number>> = {
	hundredth: 100,
	thousandth: 1_000,
	millionth: 1_000_000,
	billionth: 1_000_000_000,
}

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
	$: 'dollars',
	'£': 'pounds',
	'€': 'euros',
	'¥': 'yen',
}

const CURRENCY_SINGULAR_TO_PLURAL: Readonly<Record<string, string>> = {
	dollar: 'dollars',
	pound: 'pounds',
	euro: 'euros',
	cent: 'cents',
}

function ordinalSuffix(n: number): string {
	const mod100 = Math.abs(n) % 100
	if (mod100 >= 11 && mod100 <= 13) return 'th'
	const mod10 = Math.abs(n) % 10
	if (mod10 === 1) return 'st'
	if (mod10 === 2) return 'nd'
	if (mod10 === 3) return 'rd'
	return 'th'
}

export function canonicalizeDecimalString(raw: string): string {
	if (!raw.includes('.')) return raw
	return raw.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '')
}

function isSimpleNumberWord(tok: string): boolean {
	return (
		tok in ONES ||
		tok in TENS ||
		tok in SCALES ||
		tok in ORDINAL_ONES ||
		tok in ORDINAL_SCALES ||
		/^\d+(?:\.\d+)?$/.test(tok)
	)
}

/**
 * Normalizes English numbers, currencies, commas, percentages, and ordinals
 * into canonical Arabic numerals + explicit currency/percent words, modeled on
 * openai/whisper's EnglishNumberNormalizer.
 */
export function normalizeEnglishNumbers(input: string): string {
	let s = input

	// 1. Strip thousands commas inside numbers: 1,250,000 -> 1250000
	s = s.replace(/\b(\d{1,3}(?:,\d{3})+)\b/g, (m) => m.replace(/,/g, ''))

	// 2. Normalize currency symbol prefixes before digits/scales: $20 million -> 20 million dollars, $550 -> 550 dollars
	s = s.replace(
		/([$£€¥])\s*(\d+(?:\.\d+)?)(?:\s+(hundred|thousand|million|billion))?\b/g,
		(_full, sym: string, num: string, scale?: string) => {
			const unit = CURRENCY_SYMBOLS[sym] ?? 'dollars'
			if (scale && scale in SCALES) {
				const multiplied = Number(num) * (SCALES[scale] ?? 1)
				return ` ${canonicalizeDecimalString(String(multiplied))} ${unit} `
			}
			return ` ${canonicalizeDecimalString(num)} ${unit} `
		},
	)

	// 3. Normalize digit percentages: 50% -> 50 percent
	s = s.replace(/\b(\d+(?:\.\d+)?)\s*%/g, (_full, num: string) => {
		return ` ${canonicalizeDecimalString(num)} percent `
	})

	// 4. Canonicalize standalone decimal numbers (12.50 -> 12.5)
	s = s.replace(/\b(\d+\.\d+)\b/g, (m) => canonicalizeDecimalString(m))

	// 5. Pad/strip non-word punctuation (preserving decimal dots in \d.\d) so attached commas/periods
	// never break number word or currency matching ("fifty dollars." -> "50 dollars").
	s = s
		.replace(/(?<=\d)\.(?=\d)/g, '\uE000')
		.replace(/[^\p{L}\p{N}\s\uE000]/gu, ' ')
		.replace(/\uE000/g, '.')

	// 6. Convert English number word phrases -> canonical Arabic numerals
	const tokens = s.split(/\s+/).filter(Boolean)
	const out: string[] = []
	let i = 0

	while (i < tokens.length) {
		const tok = tokens[i] ?? ''

		// Handle "a hundred" / "a thousand" / "a million" / "a billion"
		if (tok === 'a' && i + 1 < tokens.length && (tokens[i + 1] ?? '') in SCALES) {
			const parsed = consumeNumberPhrase(tokens, i)
			if (parsed) {
				out.push(parsed.value)
				i = parsed.nextIndex
				continue
			}
		}

		// Guard standalone "oh" unless adjacent to another number token
		if (tok === 'oh') {
			const prevIsNum = out.length > 0 && /^\d+$/.test(out[out.length - 1] ?? '')
			const nextIsNum = i + 1 < tokens.length && isSimpleNumberWord(tokens[i + 1] ?? '')
			if (!prevIsNum && !nextIsNum) {
				out.push(tok)
				i++
				continue
			}
		}

		if (isSimpleNumberWord(tok)) {
			const parsed = consumeNumberPhrase(tokens, i)
			if (parsed) {
				out.push(parsed.value)
				i = parsed.nextIndex
				continue
			}
		}

		out.push(tok)
		i++
	}

	// 6. Collapse "<N> dollars [and] <M> cents" -> "<N + M/100> dollars"
	const merged: string[] = []
	for (let j = 0; j < out.length; j++) {
		const cur = out[j] ?? ''
		const next1 = out[j + 1] ?? ''
		const next2 = out[j + 2] ?? ''
		const next3 = out[j + 3] ?? ''
		const next4 = out[j + 4] ?? ''

		// Normalize singular dollar/pound/euro after a number
		if (/^\d+(?:\.\d+)?$/.test(cur) && next1 in CURRENCY_SINGULAR_TO_PLURAL) {
			const plural = CURRENCY_SINGULAR_TO_PLURAL[next1] ?? next1
			if (
				plural === 'dollars' &&
				next2 === 'and' &&
				/^\d+$/.test(next3) &&
				(next4 === 'cents' || next4 === 'cent')
			) {
				const combined = Number(cur) + Number(next3) / 100
				merged.push(canonicalizeDecimalString(combined.toFixed(2)), 'dollars')
				j += 4
				continue
			}
			if (plural === 'dollars' && /^\d+$/.test(next2) && (next3 === 'cents' || next3 === 'cent')) {
				const combined = Number(cur) + Number(next2) / 100
				merged.push(canonicalizeDecimalString(combined.toFixed(2)), 'dollars')
				j += 3
				continue
			}
			merged.push(cur, plural)
			j += 1
			continue
		}

		if (
			/^\d+(?:\.\d+)?$/.test(cur) &&
			next1 === 'dollars' &&
			next2 === 'and' &&
			/^\d+$/.test(next3) &&
			(next4 === 'cents' || next4 === 'cent')
		) {
			const combined = Number(cur) + Number(next3) / 100
			merged.push(canonicalizeDecimalString(combined.toFixed(2)), 'dollars')
			j += 4
			continue
		}

		merged.push(cur)
	}

	return merged.join(' ')
}

function consumeNumberPhrase(
	tokens: readonly string[],
	start: number,
): { value: string; nextIndex: number } | null {
	let i = start
	let total = 0
	let current = 0
	let consumedAny = false
	let sawScale = false
	let sawTens = false
	let sawOnes = false
	let ordinal = false
	let decimalPart: string | null = null

	// Handle digit-by-digit sequence like "one oh one", "zero zero seven", or "oh seven"
	const first = tokens[start] ?? ''
	const second = tokens[start + 1] ?? ''
	const firstIsSingleDigit = first in ONES && (ONES[first] ?? 10) < 10
	const secondIsSingleDigit = second in ONES && (ONES[second] ?? 10) < 10
	if (
		firstIsSingleDigit &&
		secondIsSingleDigit &&
		(first === 'zero' || first === 'oh' || second === 'zero' || second === 'oh')
	) {
		let digits = ''
		let k = start
		while (k < tokens.length) {
			const t = tokens[k] ?? ''
			if (t in ONES && (ONES[t] ?? 10) < 10) {
				digits += String(ONES[t])
				k++
			} else {
				break
			}
		}
		if (digits.length >= 2) {
			return { value: digits, nextIndex: k }
		}
	}

	while (i < tokens.length) {
		const tok = tokens[i] ?? ''

		if (tok === 'a' && i === start && (tokens[i + 1] ?? '') in SCALES) {
			current = 1
			consumedAny = true
			i++
			continue
		}

		// Allow optional "and" after hundred/thousand/million (e.g., "five hundred and fifty")
		if (tok === 'and' && consumedAny && sawScale && i + 1 < tokens.length) {
			const nextTok = tokens[i + 1] ?? ''
			if (nextTok in ONES || nextTok in TENS || nextTok in ORDINAL_ONES) {
				i++
				continue
			}
			break
		}

		// Handle decimals: "two point five" -> 2.5
		if (tok === 'point' && consumedAny && decimalPart === null && i + 1 < tokens.length) {
			let dec = ''
			let k = i + 1
			while (k < tokens.length) {
				const dt = tokens[k] ?? ''
				if (dt in ONES && (ONES[dt] ?? 10) < 10) {
					dec += String(ONES[dt])
					k++
				} else if (/^\d+$/.test(dt)) {
					dec += dt
					k++
				} else {
					break
				}
			}
			if (dec.length > 0) {
				decimalPart = dec
				i = k
				break
			}
			break
		}

		if (/^\d+(?:\.\d+)?$/.test(tok)) {
			if (consumedAny) break
			const nextTok = tokens[i + 1] ?? ''
			if (nextTok in SCALES) {
				current = Number(tok)
				consumedAny = true
				i++
				continue
			}
			// Preserve bare numeric token as-is
			return { value: canonicalizeDecimalString(tok), nextIndex: i + 1 }
		}

		if (tok in ONES) {
			if (sawOnes && !sawScale) break
			const val = ONES[tok] ?? 0
			if (sawTens && val >= 10) break
			current += val
			consumedAny = true
			sawOnes = true
			i++
			continue
		}

		if (tok in TENS) {
			if (sawTens || sawOnes) break
			current += TENS[tok] ?? 0
			consumedAny = true
			sawTens = true
			i++
			continue
		}

		if (tok in SCALES) {
			const scale = SCALES[tok] ?? 1
			if (!consumedAny) break
			if (scale === 100) {
				current = (current === 0 ? 1 : current) * 100
			} else {
				total += (current === 0 ? 1 : current) * scale
				current = 0
			}
			sawScale = true
			sawTens = false
			sawOnes = false
			i++
			continue
		}

		if (tok in ORDINAL_ONES) {
			const val = ORDINAL_ONES[tok] ?? 0
			if (sawOnes && !sawScale) break
			if (sawTens && val >= 10) break
			current += val
			consumedAny = true
			ordinal = true
			i++
			break
		}

		if (tok in ORDINAL_SCALES) {
			const scale = ORDINAL_SCALES[tok] ?? 1
			if (!consumedAny) break
			if (scale === 100) {
				current = (current === 0 ? 1 : current) * 100
			} else {
				total += (current === 0 ? 1 : current) * scale
				current = 0
			}
			ordinal = true
			i++
			break
		}

		break
	}

	if (!consumedAny) return null

	const finalNum = total + current
	if (decimalPart !== null) {
		return {
			value: canonicalizeDecimalString(`${finalNum}.${decimalPart}`),
			nextIndex: i,
		}
	}
	if (ordinal) {
		return { value: `${finalNum}${ordinalSuffix(finalNum)}`, nextIndex: i }
	}
	return { value: canonicalizeDecimalString(String(finalNum)), nextIndex: i }
}

/**
 * Applies Whisper-inspired English text normalization: contractions, titles,
 * hyphenated compound splitting, UK->US spelling unification, and number/currency
 * canonicalization.
 */
export function normalizeEnglishText(input: string): string {
	let s = input
	for (const [pattern, replacement] of EN_CONTRACTIONS) {
		s = s.replace(pattern, replacement)
	}
	// Replace hyphens between letters/digits with spaces (pre-approved -> pre approved, covid-19 -> covid 19)
	s = s.replace(/([\p{L}\p{N}])-([\p{L}\p{N}])/gu, '$1 $2')
	// Replace remaining hyphens next to words
	s = s.replace(/([\p{L}\p{N}])-(?=\s|$)/gu, '$1 ')
	// Separate trailing numbers attached to Latin prefixes (v2.5 -> v 2.5, c14 -> c 14, gpt4 -> gpt 4)
	// without touching ordinals/plurals (21st, 1960s) where digits precede letters.
	s = s.replace(/\b([a-z]+)(\d+(?:\.\d+)?)\b/g, '$1 $2')
	// Replace '&' between words with ' and '
	s = s.replace(/\s*&\s*/g, ' and ')

	// Standardize UK -> US spelling word-by-word
	s = s.replace(/\b[a-z]+\b/g, (word) => EN_UK_TO_US[word] ?? word)

	// Normalize English numbers, currencies, commas, percentages, ordinals
	s = normalizeEnglishNumbers(s)
	return s
}
