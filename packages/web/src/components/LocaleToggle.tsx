import { HeaderAction } from '@nocoo/basalt/components/app-header'
import { useI18n } from '../i18n/I18nProvider.tsx'

export function LocaleToggle() {
	const { locale, toggleLocale, t } = useI18n()
	const label = locale === 'zh' ? t('header.locale.switchToEn') : t('header.locale.switchToZh')

	return (
		<HeaderAction
			label={label}
			tooltip={label}
			data-testid="locale-toggle"
			data-locale={locale}
			onClick={toggleLocale}
		>
			<span
				aria-hidden="true"
				className="inline-flex min-w-[18px] items-center justify-center font-mono text-[11px] font-semibold tracking-tight"
			>
				{locale === 'zh' ? '中' : 'EN'}
			</span>
		</HeaderAction>
	)
}
