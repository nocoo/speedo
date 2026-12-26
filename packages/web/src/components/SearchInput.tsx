import { InputGroup } from '@nocoo/basalt/components/input-group'
import { Search, X } from '@nocoo/basalt/icons'
import { forwardRef } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'

export const SearchInput = forwardRef<
	HTMLInputElement,
	{
		value: string
		onValueChange: (next: string) => void
		placeholder?: string
		className?: string
		inputClassName?: string
		ariaLabel?: string
	}
>(function SearchInput(
	{ value, onValueChange, placeholder, className = '', inputClassName = '', ariaLabel },
	ref,
) {
	const { t } = useI18n()
	const resolvedPlaceholder = placeholder ?? t('search.placeholder')

	return (
		<InputGroup className={className}>
			<InputGroup.Addon align="start">
				<Search aria-hidden="true" />
			</InputGroup.Addon>
			<InputGroup.Input
				ref={ref}
				value={value}
				onChange={(e) => onValueChange(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === 'Escape' && value) {
						e.preventDefault()
						onValueChange('')
					}
				}}
				placeholder={resolvedPlaceholder}
				aria-label={ariaLabel ?? resolvedPlaceholder}
				className={inputClassName}
			/>
			{value.length > 0 ? (
				<InputGroup.Button
					type="button"
					aria-label={t('search.clearAria')}
					onClick={() => onValueChange('')}
				>
					<X />
				</InputGroup.Button>
			) : null}
		</InputGroup>
	)
})
