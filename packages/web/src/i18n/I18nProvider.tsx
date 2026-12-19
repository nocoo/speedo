import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from 'react'

import {
	type I18nParams,
	type Locale,
	LOCALE_STORAGE_KEY,
	type MessageKey,
	resolveInitialLocale,
	translate,
} from './index.ts'

export interface I18nContextValue {
	locale: Locale
	setLocale: (next: Locale) => void
	toggleLocale: () => void
	t: (key: MessageKey, params?: I18nParams) => string
}

const I18nContext = createContext<I18nContextValue>({
	locale: 'en',
	setLocale: () => {},
	toggleLocale: () => {},
	t: (key, params) => translate('en', key, params),
})

function readStoredLocale(): string | null {
	try {
		return typeof window !== 'undefined' ? window.localStorage.getItem(LOCALE_STORAGE_KEY) : null
	} catch {
		return null
	}
}

function readNavigatorLanguage(): string | null {
	try {
		return typeof navigator !== 'undefined' ? navigator.language : null
	} catch {
		return null
	}
}

function persistLocale(next: Locale): void {
	try {
		if (typeof window !== 'undefined') {
			window.localStorage.setItem(LOCALE_STORAGE_KEY, next)
		}
	} catch {
		// Ignore storage quota or private browsing errors
	}
}

export function I18nProvider({ children }: { children: ReactNode }) {
	const [locale, setLocaleState] = useState<Locale>(() =>
		resolveInitialLocale(readStoredLocale(), readNavigatorLanguage()),
	)

	useEffect(() => {
		if (typeof document !== 'undefined') {
			document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'
		}
	}, [locale])

	const setLocale = useCallback((next: Locale) => {
		setLocaleState(next)
		persistLocale(next)
	}, [])

	const toggleLocale = useCallback(() => {
		setLocaleState((prev) => {
			const next: Locale = prev === 'zh' ? 'en' : 'zh'
			persistLocale(next)
			return next
		})
	}, [])

	const t = useCallback(
		(key: MessageKey, params?: I18nParams) => translate(locale, key, params),
		[locale],
	)

	const value = useMemo(
		() => ({ locale, setLocale, toggleLocale, t }),
		[locale, setLocale, toggleLocale, t],
	)

	return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nContextValue {
	return useContext(I18nContext)
}
