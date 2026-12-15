import { analyticsEn, analyticsZh } from './messages/analytics.ts'
import { commonEn, commonZh } from './messages/common.ts'
import { modelsRunsEn, modelsRunsZh } from './messages/models-runs.ts'
import { suitesCasesEn, suitesCasesZh } from './messages/suites-cases.ts'
import { tooltipsEn, tooltipsZh } from './messages/tooltips.ts'
import { ttsEn, ttsZh } from './messages/tts.ts'

export type Locale = 'zh' | 'en'
export type I18nParams = Record<string, string | number>

export const LOCALE_STORAGE_KEY = 'speedo.locale'

export const DOMAIN_MESSAGE_BUCKETS = {
	common: { en: commonEn, zh: commonZh },
	tooltips: { en: tooltipsEn, zh: tooltipsZh },
	suitesCases: { en: suitesCasesEn, zh: suitesCasesZh },
	modelsRuns: { en: modelsRunsEn, zh: modelsRunsZh },
	analytics: { en: analyticsEn, zh: analyticsZh },
	tts: { en: ttsEn, zh: ttsZh },
} as const

const enMessages = {
	...commonEn,
	...tooltipsEn,
	...suitesCasesEn,
	...modelsRunsEn,
	...analyticsEn,
	...ttsEn,
} as const

const zhMessages: Record<keyof typeof enMessages, string> = {
	...commonZh,
	...tooltipsZh,
	...suitesCasesZh,
	...modelsRunsZh,
	...analyticsZh,
	...ttsZh,
}

export type MessageKey = keyof typeof enMessages

export const MESSAGES: Record<Locale, Record<MessageKey, string>> = {
	en: enMessages,
	zh: zhMessages,
}

export function resolveInitialLocale(
	stored?: string | null,
	navigatorLang?: string | null,
): Locale {
	if (stored === 'zh' || stored === 'en') return stored
	if (navigatorLang?.toLowerCase().startsWith('zh')) return 'zh'
	return 'en'
}

export function translate(locale: Locale, key: MessageKey, params?: I18nParams): string {
	const template = MESSAGES[locale][key] ?? MESSAGES.en[key] ?? String(key)
	if (!params) return template
	return template.replace(/\{(\w+)\}/g, (match, name: string) => {
		const val = params[name]
		return val !== undefined ? String(val) : match
	})
}
