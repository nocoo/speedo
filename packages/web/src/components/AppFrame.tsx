import { AppHeader, ProjectLinks } from '@nocoo/basalt/components/app-header'
import { AppMain, AppShell, AppSkipLink } from '@nocoo/basalt/components/app-shell'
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
	Settings,
	Sparkles,
	Trophy,
} from '@nocoo/basalt/icons'
import { type ReactNode, useEffect, useRef } from 'react'
import type { WorkspaceBreadcrumbItem, WorkspaceRoute } from '../viewmodels/navigation.state.ts'
import type { SidebarTelemetrySnapshot } from '../viewmodels/sidebar-telemetry.state.ts'
import { SidebarTelemetryPanel } from './SidebarTelemetryPanel.tsx'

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
	{ route: 'leaderboard', label: 'Leaderboard', group: 'analyze', icon: Trophy },
	{ route: 'replay', label: 'Replay & Compare', group: 'analyze', icon: Activity },
	{ route: 'bad-cases', label: 'Bad Cases', group: 'analyze', icon: FileWarning },
	{ route: 'ai-reports', label: 'AI Reports', group: 'analyze', icon: Sparkles },
	{ route: 'settings', label: 'Settings', group: 'system', icon: Settings },
]

export interface AppScrollIntent {
	seq: number
	mode: 'top' | 'restore'
	top?: number
}

export function AppFrame({
	activeRoute,
	breadcrumbs,
	headerTitle,
	scrollIntent,
	onIslandElement,
	onNavigate,
	onOpenRun,
	collapsed,
	onCollapsedChange,
	loading = false,
	telemetry,
	normalizerVersion,
	rescoring,
	onRescoreAll,
	children,
}: {
	activeRoute: WorkspaceRoute
	breadcrumbs: readonly WorkspaceBreadcrumbItem[]
	headerTitle: string
	scrollIntent: AppScrollIntent
	onIslandElement?: (el: HTMLElement | null) => void
	onNavigate: (route: WorkspaceRoute) => void
	onOpenRun: (runId: string) => void
	collapsed: boolean
	onCollapsedChange: (next: boolean) => void
	loading?: boolean
	telemetry: SidebarTelemetrySnapshot
	normalizerVersion: string
	rescoring: boolean
	onRescoreAll: () => void
	children: ReactNode
}) {
	const islandWrapRef = useRef<HTMLDivElement>(null)

	useEffect(() => {
		const island = islandWrapRef.current?.querySelector<HTMLElement>('[data-basalt-island]') ?? null
		onIslandElement?.(island)
		return () => {
			onIslandElement?.(null)
		}
	}, [onIslandElement])

	useEffect(() => {
		const island = islandWrapRef.current?.querySelector<HTMLElement>('[data-basalt-island]')
		if (!island) return
		if (scrollIntent.mode === 'top') {
			island.scrollTo({ top: 0 })
			return
		}
		const targetTop = scrollIntent.top ?? 0
		if (targetTop <= 0) {
			island.scrollTo({ top: 0 })
			return
		}
		let cancelled = false
		let observer: MutationObserver | null = null
		let timeoutId: ReturnType<typeof setTimeout> | null = null

		const cleanup = () => {
			cancelled = true
			observer?.disconnect()
			observer = null
			if (timeoutId !== null) {
				clearTimeout(timeoutId)
				timeoutId = null
			}
			island.removeEventListener('wheel', cleanup)
			island.removeEventListener('pointerdown', cleanup)
			island.removeEventListener('keydown', cleanup)
		}

		const applyRestore = () => {
			if (cancelled) return false
			island.scrollTop = targetTop
			return island.scrollHeight >= targetTop + island.clientHeight - 4
		}

		const rafId = requestAnimationFrame(() => {
			if (applyRestore() || cancelled) return
			island.addEventListener('wheel', cleanup, { once: true, passive: true })
			island.addEventListener('pointerdown', cleanup, { once: true, passive: true })
			island.addEventListener('keydown', cleanup, { once: true })
			observer = new MutationObserver(() => {
				if (applyRestore()) cleanup()
			})
			observer.observe(island, { childList: true, subtree: true })
			timeoutId = setTimeout(cleanup, 600)
		})

		return () => {
			cancelAnimationFrame(rafId)
			cleanup()
		}
	}, [scrollIntent])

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
					<SidebarFooter className="px-2 pt-1 pb-2.5">
						<SidebarTelemetryPanel
							telemetry={telemetry}
							normalizerVersion={normalizerVersion}
							collapsed={collapsed}
							loading={loading}
							rescoring={rescoring}
							onNavigate={onNavigate}
							onOpenRun={onOpenRun}
							onRescoreAll={onRescoreAll}
						/>
					</SidebarFooter>
				</Sidebar>
				<AppMain>
					<AppHeader
						breadcrumbs={[...breadcrumbs]}
						title={headerTitle}
						actions={
							<>
								<ProjectLinks github="nocoo/speedo" hexly="speedo" name="Speedo" />
								<ThemeToggle />
							</>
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
