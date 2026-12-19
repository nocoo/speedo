import { HeaderAction } from '@nocoo/basalt/components/app-header'
import { Languages } from '@nocoo/basalt/icons'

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
			<Languages aria-hidden="true" strokeWidth={1.5} />
		</HeaderAction>
	)
}
