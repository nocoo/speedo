import type { ReactNode } from 'react'

/**
 * Responsive horizontal-scroll viewport for wide inline controls (such as multi-item
 * ToggleGroups) so narrow mobile viewports never clip or overflow ContentIsland while
 * preserving 4px focus-ring clearance and untouched desktop geometry.
 */
export function ScrollableControl({
	children,
	className,
}: {
	children: ReactNode
	className?: string
}) {
	return (
		<div
			className={
				className
					? `-m-basalt-space-sm min-w-0 max-w-[calc(100%+var(--basalt-space-lg))] scroll-p-basalt-space-sm overflow-x-auto p-basalt-space-sm ${className}`
					: '-m-basalt-space-sm min-w-0 max-w-[calc(100%+var(--basalt-space-lg))] scroll-p-basalt-space-sm overflow-x-auto p-basalt-space-sm'
			}
		>
			{children}
		</div>
	)
}
