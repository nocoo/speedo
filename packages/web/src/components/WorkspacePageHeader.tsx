import { Button } from '@nocoo/basalt/components/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nocoo/basalt/components/tooltip'
import { ArrowLeft } from '@nocoo/basalt/icons'
import { type ReactNode, useId } from 'react'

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

export function WorkspacePageHeader({
	title,
	description,
	back,
	actions,
	filters,
	className,
}: WorkspacePageHeaderProps) {
	const titleId = useId()

	return (
		<header
			data-slot="page-header"
			data-size="lg"
			aria-labelledby={titleId}
			className={
				className
					? `min-w-0 shrink-0 space-y-basalt-layout ${className}`
					: 'min-w-0 shrink-0 space-y-basalt-layout'
			}
		>
			<div className="space-y-basalt-space-lg">
				<div className="flex flex-col gap-basalt-layout md:flex-row md:items-center md:justify-between">
					<div className="flex min-w-0 flex-1 items-center gap-3">
						{back ? (
							<Tooltip>
								<TooltipTrigger asChild>
									<Button
										type="button"
										variant="outline"
										size="icon"
										className="size-8 shrink-0"
										aria-label={back.label}
										disabled={back.disabled}
										onClick={back.onClick}
									>
										<ArrowLeft className="size-4" aria-hidden="true" />
									</Button>
								</TooltipTrigger>
								<TooltipContent side="bottom">{back.label}</TooltipContent>
							</Tooltip>
						) : null}
						<h1
							id={titleId}
							className="min-w-0 flex-1 font-basalt-display text-basalt-3xl font-semibold leading-basalt-tight text-basalt-foreground [overflow-wrap:anywhere]"
						>
							{title}
						</h1>
					</div>
					{actions ? (
						<div className="flex shrink-0 flex-wrap items-center justify-end gap-basalt-space-lg">
							{actions}
						</div>
					) : null}
				</div>

				{description ? (
					<p
						className={
							back
								? 'w-full max-w-none pl-11 text-basalt-base leading-basalt-relaxed text-basalt-muted-foreground [overflow-wrap:anywhere]'
								: 'w-full max-w-none text-basalt-base leading-basalt-relaxed text-basalt-muted-foreground [overflow-wrap:anywhere]'
						}
					>
						{description}
					</p>
				) : null}
			</div>

			{filters ? (
				<div className="flex flex-wrap items-center gap-basalt-space-lg">{filters}</div>
			) : null}
		</header>
	)
}
