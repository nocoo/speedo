import { AppHeader, ProjectLinks } from '@nocoo/basalt/components/app-header'
import { AppMain, AppShell, AppSkipLink } from '@nocoo/basalt/components/app-shell'
import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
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
	Cpu,
	Database,
	FileWarning,
	FlaskConical,
	Layers,
	Play,
	RefreshCw,
	Settings,
	Sparkles,
} from '@nocoo/basalt/icons'
import { type ReactNode, useEffect, useRef } from 'react'
import {
	describeLoopLagTooltip,
	describeNormalizerTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { type LiveExecutionState, classifyLoopLagHealth } from '../viewmodels/live-runs.state.ts'
import type { WorkspaceBreadcrumbItem, WorkspaceRoute } from '../viewmodels/navigation.state.ts'
import { CountPill, InfoBadge } from './MetricBadges.tsx'

const NAV_ITEMS: Array<{
	route: WorkspaceRoute
	label: string
	group: 'evaluate' | 'analyze' | 'system'
	icon: typeof Database
}> = [
	{ route: 'suites', label: 'Suites', group: 'evaluate', icon: Layers },
	{ route: 'cases', label: 'Cases', group: 'evaluate', icon: Database },
	{ route: 'models', label: 'Models', group: 'evaluate', icon: Cpu },
	{ route: 'playground', label: 'Playground', group: 'evaluate', icon: FlaskConical },
	{ route: 'runs', label: 'Eval Runs', group: 'evaluate', icon: Play },
	{ route: 'replay', label: 'Replay & Compare', group: 'analyze', icon: Activity },
	{ route: 'bad-cases', label: 'Bad Cases', group: 'analyze', icon: FileWarning },
	{ route: 'ai-reports', label: 'AI Reports', group: 'analyze', icon: Sparkles },
	{ route: 'settings', label: 'Settings', group: 'system', icon: Settings },
]

export function AppFrame({
	activeRoute,
	breadcrumbs,
	headerTitle,
	scrollResetKey,
	onNavigate,
	collapsed,
	onCollapsedChange,
	liveState,
	totalDatasets,
	totalModels,
	totalRuns,
	normalizerVersion,
	rescoring,
	onRescoreAll,
	children,
}: {
	activeRoute: WorkspaceRoute
	breadcrumbs: readonly WorkspaceBreadcrumbItem[]
	headerTitle: string
	scrollResetKey: string
	onNavigate: (route: WorkspaceRoute) => void
	collapsed: boolean
	onCollapsedChange: (next: boolean) => void
	liveState: LiveExecutionState
	totalDatasets: number
	totalModels: number
	totalRuns: number
	normalizerVersion: string
	rescoring: boolean
	onRescoreAll: () => void
	children: ReactNode
}) {
	const islandWrapRef = useRef<HTMLDivElement>(null)

	useEffect(() => {
		if (!scrollResetKey) return
		islandWrapRef.current?.querySelector<HTMLElement>('[data-basalt-island]')?.scrollTo({ top: 0 })
	}, [scrollResetKey])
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
							active={
								activeRoute === item.route ||
								(activeRoute === 'run-progress' && item.route === 'runs')
							}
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
							active={
								activeRoute === item.route ||
								(activeRoute === 'run-progress' && item.route === 'runs')
							}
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
			<AppShell layout="workspace" className="relative">
				<AppSkipLink>Skip to main content</AppSkipLink>
				<Sidebar collapsed={collapsed}>
					<SidebarHeader>
						<SidebarBrand
							logo={
								<img
									src="/logo-64.png"
									srcSet="/logo-64.png 1x, /logo-128.png 2x"
									alt=""
									width={24}
									height={24}
									data-testid="sidebar-logo"
									className="size-6 shrink-0 object-contain"
								/>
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
							<div className="space-y-2 px-2 text-basalt-sm text-basalt-muted-foreground">
								<div className="flex items-center justify-between gap-2">
									<span>Suites</span>
									<CountPill count={totalDatasets} tooltip="已纳管的本地 Suite 总数" />
								</div>
								<div className="flex items-center justify-between gap-2">
									<span>Models</span>
									<CountPill count={totalModels} tooltip="已注册接入的 ASR 模型总数" />
								</div>
								<div className="flex items-center justify-between gap-2">
									<span>Eval Runs</span>
									<CountPill count={totalRuns} tooltip="已保存在本地 SQLite 中的 Run 总数" />
								</div>
								<div className="pt-0.5">
									<Code className="max-w-full truncate text-basalt-xs">{normalizerVersion}</Code>
								</div>
							</div>
						) : null}
					</SidebarFooter>
				</Sidebar>
				<AppMain>
					<AppHeader
						breadcrumbs={[...breadcrumbs]}
						title={headerTitle}
						actions={
							<div className="flex items-center gap-2">
								{liveState.activeRunId ? (
									<Button
										type="button"
										size="sm"
										variant="ghost"
										className="h-auto p-0 hover:bg-transparent"
										onClick={() => onNavigate('run-progress')}
									>
										<InfoBadge
											tone={lagTone}
											variant="soft"
											dot
											side="bottom"
											tooltip={`${describeLoopLagTooltip(lagHealth, liveState.loopLagP99Ms)} — 点击进入实时评测进度页`}
										>
											<span className="tabular-nums">
												Running {liveState.completed}/{liveState.total}
												{liveState.loopLagP99Ms !== null
													? ` · Lag ${liveState.loopLagP99Ms.toFixed(1)}ms`
													: ''}
											</span>
										</InfoBadge>
									</Button>
								) : (
									<InfoBadge
										tone="neutral"
										variant="soft"
										side="bottom"
										tooltip={describeNormalizerTooltip(normalizerVersion)}
									>
										{normalizerVersion}
									</InfoBadge>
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
								<ProjectLinks github="nocoo/speedo" hexly="speedo" name="Speedo" />
								<ThemeToggle />
							</div>
						}
					/>
					<div
						ref={islandWrapRef}
						className="flex min-h-0 min-w-0 flex-1 flex-col px-basalt-space-lg pb-basalt-space-lg md:px-basalt-layout-sm md:pb-basalt-layout-sm"
					>
						<ContentIsland>{children}</ContentIsland>
					</div>
				</AppMain>
			</AppShell>
		</SidebarProvider>
	)
}
