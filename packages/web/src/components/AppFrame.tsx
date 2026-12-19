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
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nocoo/basalt/components/tooltip'
import {
	Activity,
	AudioLines,
	Cpu,
	Database,
	FileWarning,
	FlaskConical,
	Layers,
	Mic,
	Play,
	Settings,
	Sparkles,
	Trophy,
} from '@nocoo/basalt/icons'
import { type ReactNode, useEffect, useRef } from 'react'

import rootPkg from '../../../../package.json'
import { useI18n } from '../i18n/I18nProvider.tsx'
import type { MessageKey } from '../i18n/index.ts'
import type {
	WorkspaceBreadcrumbItem,
	WorkspaceDomain,
	WorkspaceRoute,
} from '../viewmodels/navigation.state.ts'
import type { SidebarTelemetrySnapshot } from '../viewmodels/sidebar-telemetry.state.ts'
import { LocaleToggle } from './LocaleToggle.tsx'
import { SidebarTelemetryPanel } from './SidebarTelemetryPanel.tsx'

type NavItemDef = {
	route: WorkspaceRoute
	labelKey: MessageKey
	group: 'evaluate' | 'analyze' | 'system'
	icon: typeof Database
}

const STT_NAV_ITEMS: NavItemDef[] = [
	{ route: 'suites', labelKey: 'nav.suites', group: 'evaluate', icon: Layers },
	{ route: 'cases', labelKey: 'nav.cases', group: 'evaluate', icon: Database },
	{ route: 'models', labelKey: 'nav.models', group: 'evaluate', icon: Cpu },
	{ route: 'playground', labelKey: 'nav.playground', group: 'evaluate', icon: FlaskConical },
	{ route: 'runs', labelKey: 'nav.runs', group: 'evaluate', icon: Play },
	{ route: 'leaderboard', labelKey: 'nav.leaderboard', group: 'analyze', icon: Trophy },
	{ route: 'replay', labelKey: 'nav.replay', group: 'analyze', icon: Activity },
	{ route: 'bad-cases', labelKey: 'nav.badCases', group: 'analyze', icon: FileWarning },
	{ route: 'ai-reports', labelKey: 'nav.aiReports', group: 'analyze', icon: Sparkles },
	{ route: 'settings', labelKey: 'nav.settings', group: 'system', icon: Settings },
]

const TTS_NAV_ITEMS: NavItemDef[] = [
	{ route: 'tts-suites', labelKey: 'nav.tts.suites', group: 'evaluate', icon: Layers },
	{ route: 'tts-models', labelKey: 'nav.tts.models', group: 'evaluate', icon: Cpu },
	{
		route: 'tts-playground',
		labelKey: 'nav.tts.playground',
		group: 'evaluate',
		icon: FlaskConical,
	},
	{ route: 'tts-runs', labelKey: 'nav.tts.runs', group: 'evaluate', icon: Play },
	{ route: 'tts-leaderboard', labelKey: 'nav.tts.leaderboard', group: 'analyze', icon: Trophy },
	{ route: 'tts-replay', labelKey: 'nav.tts.replay', group: 'analyze', icon: AudioLines },
	{ route: 'settings', labelKey: 'nav.settings', group: 'system', icon: Settings },
]

export interface AppScrollIntent {
	seq: number
	mode: 'top' | 'restore'
	top?: number
}

export function AppFrame({
	activeDomain,
	onSwitchDomain,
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
	activeDomain: WorkspaceDomain
	onSwitchDomain: (domain: WorkspaceDomain) => void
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
	const { t } = useI18n()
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

	const navItems = activeDomain === 'tts' ? TTS_NAV_ITEMS : STT_NAV_ITEMS

	const renderNavGroup = (group: 'evaluate' | 'analyze' | 'system', label: string) => {
		const items = navItems.filter((i) => i.group === group)
		if (collapsed) {
			return items.map((item) => {
				const itemLabel = t(item.labelKey)
				return (
					<Tooltip key={item.route} delayDuration={0}>
						<TooltipTrigger asChild>
							<SidebarIconItem
								active={
									activeRoute === item.route ||
									(activeRoute === 'run-progress' && item.route === 'runs')
								}
								aria-label={itemLabel}
								onClick={() => onNavigate(item.route)}
							>
								<item.icon className="size-basalt-icon-lg shrink-0" />
							</SidebarIconItem>
						</TooltipTrigger>
						<TooltipContent side="right" sideOffset={8}>
							{itemLabel}
						</TooltipContent>
					</Tooltip>
				)
			})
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
							<span className="flex-1 truncate text-left">{t(item.labelKey)}</span>
						</SidebarItem>
					))}
				</div>
			</SidebarGroup>
		)
	}

	return (
		<SidebarProvider collapsed={collapsed} onCollapsedChange={onCollapsedChange}>
			<AppShell layout="workspace" className="relative">
				<AppSkipLink>{t('common.skipToContent')}</AppSkipLink>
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
							name={t('common.appName')}
							version={`v${rootPkg.version}`}
							action={
								<SidebarToggle
									expandLabel={t('nav.sidebar.expand')}
									collapseLabel={t('nav.sidebar.collapse')}
								/>
							}
						/>
					</SidebarHeader>
					<SidebarNav>
						{!collapsed ? (
							<div className="px-2 pb-2">
								<ToggleGroup
									type="single"
									value={activeDomain}
									aria-label={t('nav.domain.switchAria')}
									onValueChange={(next) => {
										if (next === 'stt' || next === 'tts') {
											onSwitchDomain(next)
										}
									}}
									className="grid w-full grid-cols-2"
								>
									<ToggleGroupItem
										value="stt"
										data-testid="domain-switch-stt"
										className="h-7 gap-1.5 text-basalt-xs font-medium"
									>
										<Mic className="size-3.5 shrink-0" />
										<span>{t('nav.domain.stt')}</span>
									</ToggleGroupItem>
									<ToggleGroupItem
										value="tts"
										data-testid="domain-switch-tts"
										className="h-7 gap-1.5 text-basalt-xs font-medium"
									>
										<AudioLines className="size-3.5 shrink-0" />
										<span>{t('nav.domain.tts')}</span>
									</ToggleGroupItem>
								</ToggleGroup>
							</div>
						) : (
							<div className="flex justify-center pb-1.5">
								<Tooltip delayDuration={0}>
									<TooltipTrigger asChild>
										<SidebarIconItem
											active={false}
											aria-label={t('nav.domain.switchAria')}
											onClick={() => onSwitchDomain(activeDomain === 'stt' ? 'tts' : 'stt')}
										>
											{activeDomain === 'tts' ? (
												<AudioLines className="size-basalt-icon-lg shrink-0" />
											) : (
												<Mic className="size-basalt-icon-lg shrink-0" />
											)}
										</SidebarIconItem>
									</TooltipTrigger>
									<TooltipContent side="right" sideOffset={8}>
										{activeDomain === 'stt' ? t('nav.domain.tts') : t('nav.domain.stt')}
									</TooltipContent>
								</Tooltip>
							</div>
						)}
						{renderNavGroup('evaluate', t('nav.group.workbench'))}
						{renderNavGroup('analyze', t('nav.group.diagnostics'))}
						{renderNavGroup('system', t('nav.group.system'))}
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
						breadcrumbsLabel={t('header.breadcrumbs')}
						title={headerTitle}
						actions={
							<>
								<ProjectLinks
									github="nocoo/speedo"
									hexly="speedo"
									name={t('common.appName')}
									githubLabel={t('header.links.github')}
									hexlyLabel={t('header.links.hexly', { name: t('common.appName') })}
									newTabLabel={t('header.links.newTab')}
								/>
								<LocaleToggle />
								<ThemeToggle
									labels={{
										light: t('header.theme.light'),
										dark: t('header.theme.dark'),
										system: t('header.theme.system'),
									}}
								/>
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
