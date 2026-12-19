import { Input } from '@nocoo/basalt/components/input'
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
		<div className={`relative ${className}`}>
			<Search
				className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-basalt-muted-foreground"
				aria-hidden="true"
			/>
			<Input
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
				className={`pl-8 pr-8 ${inputClassName}`}
			/>
			{value.length > 0 ? (
				<button
					type="button"
					aria-label={t('search.clearAria')}
					onClick={() => onValueChange('')}
					className="absolute right-2 top-1/2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-basalt-sm text-basalt-muted-foreground transition-colors hover:bg-basalt-hover hover:text-basalt-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-basalt-primary"
				>
					<X className="size-3.5" />
				</button>
			) : null}
		</div>
	)
})
