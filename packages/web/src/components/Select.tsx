import {
	SelectContent as BasaltSelectContent,
	SelectItem as BasaltSelectItem,
	SelectTrigger as BasaltSelectTrigger,
	Select,
	type SelectContentProps,
	SelectGroup,
	type SelectItemProps,
	SelectLabel,
	type SelectTriggerProps,
	SelectValue,
} from '@nocoo/basalt/components/select'
import { forwardRef } from 'react'

export { Select, SelectGroup, SelectLabel, SelectValue }

export const SelectTrigger = forwardRef<HTMLButtonElement, SelectTriggerProps>(
	function SelectTrigger({ className, ...props }, ref) {
		return (
			<BasaltSelectTrigger
				ref={ref}
				className={['whitespace-nowrap [&>span]:truncate', className].filter(Boolean).join(' ')}
				{...props}
			/>
		)
	},
)

export const SelectContent = forwardRef<HTMLDivElement, SelectContentProps>(function SelectContent(
	{ className, ...props },
	ref,
) {
	return (
		<BasaltSelectContent
			ref={ref}
			className={[
				'flex max-h-[min(22rem,var(--radix-select-content-available-height))] w-auto min-w-[var(--radix-select-trigger-width)] max-w-[min(38rem,calc(100vw-2rem))] flex-col',
				className,
			]
				.filter(Boolean)
				.join(' ')}
			{...props}
		/>
	)
})

export const SelectItem = forwardRef<HTMLDivElement, SelectItemProps>(function SelectItem(
	{ className, ...props },
	ref,
) {
	return (
		<BasaltSelectItem
			ref={ref}
			className={['whitespace-nowrap [&>span:first-child]:truncate', className]
				.filter(Boolean)
				.join(' ')}
			{...props}
		/>
	)
})
