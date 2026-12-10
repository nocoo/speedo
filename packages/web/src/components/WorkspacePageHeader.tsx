import { Button } from '@nocoo/basalt/components/button'
import { PageHeader } from '@nocoo/basalt/components/page-header'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nocoo/basalt/components/tooltip'
import { ArrowLeft } from '@nocoo/basalt/icons'
import type { ReactNode } from 'react'

export interface WorkspacePageBackAction {
	label: string
	onClick: () => void
	disabled?: boolean
}

export interface WorkspacePageHeaderProps {
	title: ReactNode
	description: ReactNode
	back?: WorkspacePageBackAction
	actions?: ReactNode
	filters?: ReactNode
	className?: string
}

const PAGE_HEADER_SUBTITLE_CLASS = '[&>div>div>p]:max-w-none'

export function WorkspacePageHeader({
	title,
	description,
	back,
	actions,
	filters,
	className,
}: WorkspacePageHeaderProps) {
	if (!back) {
		return (
			<PageHeader
				title={title}
				description={description}
				actions={actions}
				filters={filters}
				className={
					className ? `${PAGE_HEADER_SUBTITLE_CLASS} ${className}` : PAGE_HEADER_SUBTITLE_CLASS
				}
			/>
		)
	}

	return (
		<div className="flex items-start gap-3">
			<Tooltip>
				<TooltipTrigger asChild>
					<Button
						type="button"
						variant="outline"
						size="icon"
						className="mt-0.5 size-8 shrink-0"
						aria-label={back.label}
						disabled={back.disabled}
						onClick={back.onClick}
					>
						<ArrowLeft className="size-4" aria-hidden="true" />
					</Button>
				</TooltipTrigger>
				<TooltipContent side="bottom">{back.label}</TooltipContent>
			</Tooltip>
			<PageHeader
				className={
					className
						? `min-w-0 flex-1 ${PAGE_HEADER_SUBTITLE_CLASS} ${className}`
						: `min-w-0 flex-1 ${PAGE_HEADER_SUBTITLE_CLASS}`
				}
				title={title}
				description={description}
				actions={actions}
				filters={filters}
			/>
		</div>
	)
}
