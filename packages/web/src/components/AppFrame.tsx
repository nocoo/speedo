import { AppHeader, AppHeaderMenuButton, ProjectLinks } from '@nocoo/basalt/components/app-header'
import { AppMain, AppShell, AppSkipLink } from '@nocoo/basalt/components/app-shell'
import {
	ContentIsland,
	Sidebar,
	SidebarBrand,
	SidebarDrawer,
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
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'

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

function isIslandScrollOwner(el: HTMLElement): boolean {
	const overflowY = window.getComputedStyle(el).overflowY
	return overflowY === 'auto' || overflowY === 'scroll'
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
	const [mobileOpen, setMobileOpen] = useState(false)
	const mobileTriggerRef = useRef<HTMLButtonElement>(null)
	const mobileNavId = useId()
	const islandId = useId()

	useEffect(() => {
		setMobileOpen(false)
	}, [activeRoute, activeDomain])

	useEffect(() => {
		const island = document.getElementById(islandId)
		onIslandElement?.(island)
		return () => {
			onIslandElement?.(null)
		}
	}, [islandId, onIslandElement])

	useEffect(() => {
		const island = document.getElementById(islandId)
		if (!island) return
		const useIsland = isIslandScrollOwner(island)
		if (scrollIntent.mode === 'top') {
			if (useIsland) {
				island.scrollTo({ top: 0 })
			} else {
				window.scrollTo({ top: 0 })
			}
			return
		}
		const targetTop = scrollIntent.top ?? 0
		if (targetTop <= 0) {
			if (useIsland) {
				island.scrollTo({ top: 0 })
			} else {
				window.scrollTo({ top: 0 })
			}
			return
		}
		let cancelled = false
		let observer: MutationObserver | null = null
		let timeoutId: ReturnType<typeof setTimeout> | null = null
		const listenTarget: EventTarget = useIsland ? island : window

		const cleanup = () => {
			cancelled = true
			observer?.disconnect()
			observer = null
			if (timeoutId !== null) {
				clearTimeout(timeoutId)
				timeoutId = null
			}
			listenTarget.removeEventListener('wheel', cleanup)
			listenTarget.removeEventListener('pointerdown', cleanup)
			listenTarget.removeEventListener('keydown', cleanup)
		}

		const applyRestore = () => {
			if (cancelled) return false
			if (useIsland) {
				island.scrollTop = targetTop
				return island.scrollHeight >= targetTop + island.clientHeight - 4
			}
			window.scrollTo({ top: targetTop })
			const docEl = document.documentElement
			return docEl.scrollHeight >= targetTop + window.innerHeight - 4
		}

		const rafId = requestAnimationFrame(() => {
			if (applyRestore() || cancelled) return
			listenTarget.addEventListener('wheel', cleanup, { once: true, passive: true })
			listenTarget.addEventListener('pointerdown', cleanup, { once: true, passive: true })
			listenTarget.addEventListener('keydown', cleanup, { once: true })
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
	}, [islandId, scrollIntent])

	const navItems = activeDomain === 'tts' ? TTS_NAV_ITEMS : STT_NAV_ITEMS

	const renderSidebar = (inDrawer: boolean) => {
		const isCollapsed = inDrawer ? false : collapsed
		const handleNav = (route: WorkspaceRoute) => {
			if (inDrawer) setMobileOpen(false)
			onNavigate(route)
		}
		const handleOpenRun = (runId: string) => {
			if (inDrawer) setMobileOpen(false)
			onOpenRun(runId)
		}
		const renderNavGroup = (group: 'evaluate' | 'analyze' | 'system', label: string) => {
			const items = navItems.filter((i) => i.group === group)
			return (
				<SidebarGroup key={group} label={label} defaultOpen>
					{items.map((item) => (
						<SidebarItem
							key={item.route}
							active={
								activeRoute === item.route ||
								(activeRoute === 'run-progress' && item.route === 'runs')
							}
							icon={<item.icon className="size-basalt-icon-lg shrink-0" />}
							label={t(item.labelKey)}
							onClick={() => handleNav(item.route)}
						/>
					))}
				</SidebarGroup>
			)
		}

		return (
			<Sidebar resizable={!inDrawer}>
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
							inDrawer ? (
								<SidebarToggle
									mode="dismiss"
									onDismiss={() => setMobileOpen(false)}
									dismissLabel={t('nav.sidebar.close')}
								/>
							) : (
								<SidebarToggle
									expandLabel={t('nav.sidebar.expand')}
									collapseLabel={t('nav.sidebar.collapse')}
								/>
							)
						}
					/>
				</SidebarHeader>
				<SidebarNav>
					{!isCollapsed ? (
						<div className="px-2 pb-2">
							<ToggleGroup
								type="single"
								appearance="surface"
								fullWidth
								value={activeDomain}
								aria-label={t('nav.domain.switchAria')}
								onValueChange={(next) => {
									if (next === 'stt' || next === 'tts') {
										onSwitchDomain(next)
									}
								}}
							>
								<ToggleGroupItem
									value="stt"
									data-testid="domain-switch-stt"
									className="gap-2 text-basalt-xs font-medium"
								>
									<Mic className="size-3.5 shrink-0" />
									<span>{t('nav.domain.stt')}</span>
								</ToggleGroupItem>
								<ToggleGroupItem
									value="tts"
									data-testid="domain-switch-tts"
									className="gap-2 text-basalt-xs font-medium"
								>
									<AudioLines className="size-3.5 shrink-0" />
									<span>{t('nav.domain.tts')}</span>
								</ToggleGroupItem>
							</ToggleGroup>
						</div>
					) : (
						<div className="flex justify-center pb-2">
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
				<SidebarFooter className="px-2 pt-1 pb-3">
					<SidebarTelemetryPanel
						telemetry={telemetry}
						normalizerVersion={normalizerVersion}
						collapsed={isCollapsed}
						loading={loading}
						rescoring={rescoring}
						onNavigate={handleNav}
						onOpenRun={handleOpenRun}
						onRescoreAll={onRescoreAll}
					/>
				</SidebarFooter>
			</Sidebar>
		)
	}

	return (
		<SidebarProvider collapsed={collapsed} onCollapsedChange={onCollapsedChange}>
			<AppShell className="relative">
				<AppSkipLink>{t('common.skipToContent')}</AppSkipLink>
				<div className="hidden md:flex">{renderSidebar(false)}</div>
				<SidebarDrawer
					id={mobileNavId}
					open={mobileOpen}
					onOpenChange={setMobileOpen}
					returnFocusRef={mobileTriggerRef}
					title={t('nav.sidebar.drawerTitle')}
					description={t('nav.sidebar.drawerDescription')}
				>
					{renderSidebar(true)}
				</SidebarDrawer>
				<AppMain>
					<AppHeader
						leading={
							<AppHeaderMenuButton
								ref={mobileTriggerRef}
								className="md:hidden"
								label={t('nav.sidebar.open')}
								aria-expanded={mobileOpen}
								aria-controls={mobileNavId}
								onClick={() => setMobileOpen(true)}
							/>
						}
						breadcrumbs={[...breadcrumbs]}
						breadcrumbsLabel={t('header.breadcrumbs')}
						title={headerTitle}
						titleAs="span"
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
					<ContentIsland id={islandId}>{children}</ContentIsland>
				</AppMain>
			</AppShell>
		</SidebarProvider>
	)
}
