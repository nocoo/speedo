import type { DatasetCatalogEntry } from '@speedo/shared'
import { type Locale, type MessageKey, translate } from '../i18n/index.ts'

export type SuiteVisualGlyph =
	| 'flame'
	| 'target'
	| 'shield'
	| 'globe'
	| 'users'
	| 'building'
	| 'mic'
	| 'radio'
	| 'landmark'
	| 'languages'
	| 'sparkles'
	| 'layers'

export interface SuiteIdentity {
	datasetId: string
	name: string
	shortName: string
	category: string
	glyph: SuiteVisualGlyph
	accentHex: string
	tintBg: string
	borderColor: string
}

const SUITE_ACRONYMS = new Set(['ACS', 'EN', 'ZH', 'E2E', 'MFA', 'ITN', 'ASR', 'TTS'])

const CUSTOM_ACCENT_PALETTE = [
	'#3B82F6',
	'#8B5CF6',
	'#06B6D4',
	'#10B981',
	'#F59E0B',
	'#EC4899',
	'#6366F1',
	'#14B8A6',
] as const

const SEMANTIC_SUITE_RULES: ReadonlyArray<{
	pattern: RegExp
	categoryKey: MessageKey
	glyph: SuiteVisualGlyph
	accentHex: string
}> = [
	{
		pattern: /smoke/,
		categoryKey: 'suites.identity.category.smoke',
		glyph: 'flame',
		accentHex: '#F59E0B',
	},
	{
		pattern: /baseline/,
		categoryKey: 'suites.identity.category.benchmark',
		glyph: 'target',
		accentHex: '#3B82F6',
	},
	{
		pattern: /acoustic|redline/,
		categoryKey: 'suites.identity.category.redline',
		glyph: 'shield',
		accentHex: '#F43F5E',
	},
	{
		pattern: /global/,
		categoryKey: 'suites.identity.category.multilingual',
		glyph: 'globe',
		accentHex: '#06B6D4',
	},
	{
		pattern: /acs|teams/,
		categoryKey: 'suites.identity.category.meetings',
		glyph: 'users',
		accentHex: '#6366F1',
	},
	{
		pattern: /golden|meeting/,
		categoryKey: 'suites.identity.category.goldenMeetings',
		glyph: 'sparkles',
		accentHex: '#EAB308',
	},
	{
		pattern: /enterprise/,
		categoryKey: 'suites.identity.category.enterprise',
		glyph: 'building',
		accentHex: '#8B5CF6',
	},
	{
		pattern: /hallucination|earning|finance/,
		categoryKey: 'suites.identity.category.finance',
		glyph: 'landmark',
		accentHex: '#10B981',
	},
	{
		pattern: /multilingual|migration/,
		categoryKey: 'suites.identity.category.migration',
		glyph: 'languages',
		accentHex: '#14B8A6',
	},
	{
		pattern: /field|keynote|repro/,
		categoryKey: 'suites.identity.category.fieldRepro',
		glyph: 'mic',
		accentHex: '#EC4899',
	},
	{
		pattern: /en-realworld/,
		categoryKey: 'suites.identity.category.enRealWorld',
		glyph: 'radio',
		accentHex: '#0EA5E9',
	},
	{
		pattern: /zh-realworld/,
		categoryKey: 'suites.identity.category.zhRealWorld',
		glyph: 'radio',
		accentHex: '#EF4444',
	},
	{
		pattern: /podcast|hisfm/,
		categoryKey: 'suites.identity.category.podcast',
		glyph: 'radio',
		accentHex: '#0EA5E9',
	},
]

function hashDatasetId(datasetId: string): number {
	let h = 2166136261
	for (let i = 0; i < datasetId.length; i += 1) {
		h ^= datasetId.charCodeAt(i)
		h = Math.imul(h, 16777619)
	}
	return h >>> 0
}

export function formatShortSuiteName(datasetId: string, name?: string | null): string {
	const trimmedName = name?.trim()
	if (trimmedName) {
		const cleaned = trimmedName
			.replace(/\s*\(\d+\)\s*$/g, '')
			.replace(/\s+Suite$/i, '')
			.trim()
		return cleaned || trimmedName
	}

	const withoutVersion = datasetId.replace(/-v\d+(?:\.\d+)*$/i, '')
	const tokens = withoutVersion.split(/[-_]+/).filter(Boolean)
	if (tokens.length === 0) return datasetId

	return tokens
		.map((token) => {
			const upper = token.toUpperCase()
			if (SUITE_ACRONYMS.has(upper)) return upper
			return `${token.slice(0, 1).toUpperCase()}${token.slice(1).toLowerCase()}`
		})
		.join(' ')
}

export function resolveSuiteIdentity(
	datasetId: string,
	dataset?: (Pick<DatasetCatalogEntry, 'name' | 'languages'> & { nonSpeechCount?: number }) | null,
	locale: Locale = 'en',
): SuiteIdentity {
	const lower = datasetId.toLowerCase()
	const matched = SEMANTIC_SUITE_RULES.find((rule) => rule.pattern.test(lower))

	let category: string
	let glyph: SuiteVisualGlyph
	let accentHex: string

	if (matched) {
		category = translate(locale, matched.categoryKey)
		glyph = matched.glyph
		accentHex = matched.accentHex
	} else {
		category = translate(locale, 'suites.identity.category.custom')
		const idx = hashDatasetId(datasetId) % CUSTOM_ACCENT_PALETTE.length
		accentHex = CUSTOM_ACCENT_PALETTE[idx] ?? '#3B82F6'
		if (dataset && Object.keys(dataset.languages).length >= 3) {
			glyph = 'globe'
		} else if (dataset && (dataset.nonSpeechCount ?? 0) > 0) {
			glyph = 'shield'
		} else {
			glyph = 'layers'
		}
	}

	const shortName = formatShortSuiteName(datasetId, dataset?.name)
	const fullName = dataset?.name?.trim() || shortName

	return {
		datasetId,
		name: fullName,
		shortName,
		category,
		glyph,
		accentHex,
		tintBg: `color-mix(in srgb, ${accentHex} 14%, transparent)`,
		borderColor: `color-mix(in srgb, ${accentHex} 38%, transparent)`,
	}
}
