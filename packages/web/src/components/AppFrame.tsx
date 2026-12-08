import { AppHeader } from '@nocoo/basalt/components/app-header'
import { AppMain, AppShell, AppSkipLink } from '@nocoo/basalt/components/app-shell'
import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import {
	ContentIsland,
	Sidebar,
	SidebarBrand,
	SidebarFooter,
	SidebarGroup,
	SidebarHeader,
	SidebarIconItem,
	SidebarItem,
	SidebarNav,
	SidebarProvider,
	SidebarToggle,
} from '@nocoo/basalt/components/sidebar'
import { ThemeToggle } from '@nocoo/basalt/components/theme-toggle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nocoo/basalt/components/tooltip'
import {
	Activity,
	AudioLines,
	Database,
	FileWarning,
	FlaskConical,
	Play,
	RefreshCw,
	Settings,
	Sparkles,
} from '@nocoo/basalt/icons'
import type { ReactNode } from 'react'
import { type LiveExecutionState, classifyLoopLagHealth } from '../viewmodels/live-runs.state.ts'
import { WORKSPACE_LABELS, type WorkspaceRoute } from '../viewmodels/navigation.state.ts'

const NAV_ITEMS: Array<{
	route: WorkspaceRoute
	label: string
	group: 'evaluate' | 'analyze' | 'system'
	icon: typeof Database
}> = [
	{ route: 'cases', label: 'Cases', group: 'evaluate', icon: Database },
	{ route: 'playground', label: 'Playground', group: 'evaluate', icon: FlaskConical },
	{ route: 'runs', label: 'Live & Runs', group: 'evaluate', icon: Play },
	{ route: 'replay', label: 'Replay & Compare', group: 'analyze', icon: Activity },
	{ route: 'bad-cases', label: 'Bad Cases', group: 'analyze', icon: FileWarning },
	{ route: 'ai-reports', label: 'AI Reports', group: 'analyze', icon: Sparkles },
	{ route: 'settings', label: 'Settings', group: 'system', icon: Settings },
]

export function AppFrame({
	activeRoute,
	onNavigate,
	collapsed,
	onCollapsedChange,
	liveState,
	totalDatasets,
	totalRuns,
	normalizerVersion,
	rescoring,
	onRescoreAll,
	children,
}: {
	activeRoute: WorkspaceRoute
	onNavigate: (route: WorkspaceRoute) => void
	collapsed: boolean
	onCollapsedChange: (next: boolean) => void
	liveState: LiveExecutionState
	totalDatasets: number
	totalRuns: number
	normalizerVersion: string
	rescoring: boolean
	onRescoreAll: () => void
	children: ReactNode
}) {
	const lagHealth = classifyLoopLagHealth(liveState.loopLagP99Ms)
	const lagTone =
		lagHealth === 'saturated'
			? 'danger'
			: lagHealth === 'elevated'
				? 'warning'
				: lagHealth === 'healthy'
					? 'success'
					: 'neutral'

	const renderNavGroup = (group: 'evaluate' | 'analyze' | 'system', label: string) => {
		const items = NAV_ITEMS.filter((i) => i.group === group)
		if (collapsed) {
			return items.map((item) => (
				<Tooltip key={item.route} delayDuration={0}>
					<TooltipTrigger asChild>
						<SidebarIconItem
							active={activeRoute === item.route}
							aria-label={item.label}
							onClick={() => onNavigate(item.route)}
						>
							<item.icon className="size-basalt-icon-lg shrink-0" />
						</SidebarIconItem>
					</TooltipTrigger>
					<TooltipContent side="right" sideOffset={8}>
						{item.label}
					</TooltipContent>
				</Tooltip>
			))
		}
		return (
			<SidebarGroup key={group} label={label} defaultOpen>
				<div className="flex flex-col gap-basalt-nav-gap">
					{items.map((item) => (
						<SidebarItem
							key={item.route}
							active={activeRoute === item.route}
							onClick={() => onNavigate(item.route)}
						>
							<item.icon className="size-basalt-icon-lg shrink-0" />
							<span className="flex-1 truncate text-left">{item.label}</span>
						</SidebarItem>
					))}
				</div>
			</SidebarGroup>
		)
	}

	return (
		<SidebarProvider collapsed={collapsed} onCollapsedChange={onCollapsedChange}>
			<AppShell layout="workspace">
				<AppSkipLink>Skip to main content</AppSkipLink>
				<Sidebar collapsed={collapsed}>
					<SidebarHeader>
						<SidebarBrand
							logo={
								<span
									aria-hidden="true"
									className="flex size-6 items-center justify-center rounded-basalt-sm bg-basalt-primary text-basalt-primary-foreground"
								>
									<AudioLines className="size-4" />
								</span>
							}
							name="Speedo"
							version="v0.1.0"
							action={<SidebarToggle />}
						/>
					</SidebarHeader>
					<SidebarNav>
						{renderNavGroup('evaluate', 'Workbench')}
						{renderNavGroup('analyze', 'Diagnostics')}
						{renderNavGroup('system', 'System')}
					</SidebarNav>
					<SidebarFooter>
						{!collapsed ? (
							<div className="space-y-1.5 px-2 text-xs text-basalt-muted-foreground">
								<div className="flex items-center justify-between tabular-nums">
									<span>Datasets</span>
									<span className="font-medium text-basalt-foreground">{totalDatasets}</span>
								</div>
								<div className="flex items-center justify-between tabular-nums">
									<span>Eval Runs</span>
									<span className="font-medium text-basalt-foreground">{totalRuns}</span>
								</div>
								<div className="truncate text-[11px] opacity-80">{normalizerVersion}</div>
							</div>
						) : null}
					</SidebarFooter>
				</Sidebar>
				<AppMain>
					<AppHeader
						breadcrumbs={[{ label: 'Speedo' }]}
						title={WORKSPACE_LABELS[activeRoute]}
						actions={
							<div className="flex items-center gap-2">
								{liveState.activeRunId ? (
									<Badge tone={lagTone} variant="soft" dot>
										<span className="tabular-nums">
											Running {liveState.completed}/{liveState.total}
											{liveState.loopLagP99Ms !== null
												? ` · Lag ${liveState.loopLagP99Ms.toFixed(1)}ms`
												: ''}
										</span>
									</Badge>
								) : (
									<Badge tone="neutral" variant="soft">
										{normalizerVersion}
									</Badge>
								)}
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={rescoring}
									onClick={onRescoreAll}
								>
									<RefreshCw className={`mr-1.5 size-3.5 ${rescoring ? 'animate-spin' : ''}`} />
									Rescore All
								</Button>
								<ThemeToggle />
							</div>
						}
					/>
					<div className="flex min-h-0 min-w-0 flex-1 flex-col px-basalt-space-lg pb-basalt-space-lg md:px-basalt-layout-sm md:pb-basalt-layout-sm">
						<ContentIsland>
							<div className="mx-auto max-w-[1440px] space-y-6 p-4 md:p-6">{children}</div>
						</ContentIsland>
					</div>
				</AppMain>
			</AppShell>
		</SidebarProvider>
	)
}
