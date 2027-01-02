import { Button } from '@nocoo/basalt/components/button'
import { Progress } from '@nocoo/basalt/components/progress'
import { Skeleton } from '@nocoo/basalt/components/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nocoo/basalt/components/tooltip'
import { Activity, RefreshCw } from '@nocoo/basalt/icons'

import { useI18n } from '../i18n/I18nProvider.tsx'
import {
	describeLoopLagTooltip,
	describeNormalizerTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { formatPctValue } from '../viewmodels/format-metrics.state.ts'
import { resolveCanonicalModelName } from '../viewmodels/model-identity.state.ts'
import type { WorkspaceRoute } from '../viewmodels/navigation.state.ts'
import { formatShortRunId } from '../viewmodels/run-identity.state.ts'
import type {
	SidebarTelemetryBar,
	SidebarTelemetrySnapshot,
} from '../viewmodels/sidebar-telemetry.state.ts'
import { formatHoursCompact } from '../viewmodels/suites.state.ts'

const MAX_SPECTRUM_SLOTS = 12
const SPECTRUM_PLACEHOLDERS = [
	'slot-1',
	'slot-2',
	'slot-3',
	'slot-4',
	'slot-5',
	'slot-6',
	'slot-7',
	'slot-8',
	'slot-9',
	'slot-10',
	'slot-11',
	'slot-12',
] as const

function statusDotClass(telemetry: SidebarTelemetrySnapshot): string {
	if (telemetry.status === 'running') {
		if (telemetry.lagHealth === 'saturated') return 'bg-basalt-danger-solid'
		if (telemetry.lagHealth === 'elevated') return 'bg-basalt-warning-solid'
		return 'bg-basalt-success-solid'
	}
	if (telemetry.status === 'setup') return 'bg-basalt-warning-solid'
	return 'bg-basalt-success-solid'
}

function barToneClass(tone: SidebarTelemetryBar['tone']): string {
	switch (tone) {
		case 'success':
			return 'bg-basalt-success-solid/85 group-hover:bg-basalt-success-solid'
		case 'warning':
			return 'bg-basalt-warning-solid/85 group-hover:bg-basalt-warning-solid'
		case 'danger':
			return 'bg-basalt-danger-solid/85 group-hover:bg-basalt-danger-solid'
		default:
			return 'bg-basalt-muted-foreground/50 group-hover:bg-basalt-foreground/70'
	}
}

export function SidebarTelemetryPanel({
	telemetry,
	normalizerVersion,
	collapsed,
	loading = false,
	rescoring,
	onNavigate,
	onOpenRun,
	onRescoreAll,
}: {
	telemetry: SidebarTelemetrySnapshot
	normalizerVersion: string
	collapsed: boolean
	loading?: boolean
	rescoring: boolean
	onNavigate: (route: WorkspaceRoute) => void
	onOpenRun: (runId: string) => void
	onRescoreAll: () => void
}) {
	const { locale, t } = useI18n()
	const isRunning = !loading && telemetry.status === 'running'

	if (loading && !collapsed) {
		return (
			<section aria-label={t('telemetry.loadingAria')} className="speedo-telemetry-shell">
				<div className="relative z-[1] overflow-hidden rounded-basalt-inherit border border-basalt-border/80 bg-basalt-card shadow-basalt-card">
					<div className="flex items-center justify-between gap-2 border-b border-basalt-border/60 px-3 py-2">
						<div className="flex items-center gap-2">
							<Skeleton variant="circle" width={8} height={8} />
							<Skeleton variant="line" width={54} height={11} />
						</div>
						<Skeleton variant="line" width={64} height={11} />
					</div>
					<div className="space-y-2 border-b border-basalt-border/60 px-3 py-2">
						<div className="flex items-center justify-between gap-2">
							<Skeleton variant="line" width={72} height={10} />
							<Skeleton variant="line" width={58} height={10} />
						</div>
						<Skeleton variant="block" width="100%" height={14} className="rounded-basalt-sm" />
					</div>
					<div className="grid grid-cols-2 divide-x divide-basalt-border/60 border-b border-basalt-border/60">
						<div className="space-y-1 px-3 py-2">
							<Skeleton variant="line" width={42} height={10} />
							<Skeleton variant="line" width={68} height={13} />
						</div>
						<div className="space-y-1 px-3 py-2">
							<Skeleton variant="line" width={42} height={10} />
							<Skeleton variant="line" width={68} height={13} />
						</div>
					</div>
					<div className="grid grid-cols-2 divide-x divide-basalt-border/60 border-b border-basalt-border/60">
						<div className="space-y-1 px-3 py-2">
							<Skeleton variant="line" width={44} height={10} />
							<Skeleton variant="line" width={68} height={13} />
						</div>
						<div className="space-y-1 px-3 py-2">
							<Skeleton variant="line" width={36} height={10} />
							<Skeleton variant="line" width={60} height={13} />
						</div>
					</div>
					<div className="flex items-center justify-between gap-2 px-3 py-2">
						<Skeleton variant="line" width={88} height={11} />
						<Skeleton variant="circle" width={14} height={14} />
					</div>
				</div>
			</section>
		)
	}

	if (collapsed) {
		return (
			<div className="flex justify-center">
				<div
					data-status={telemetry.status}
					className={`speedo-telemetry-shell speedo-telemetry-shell--beacon ${isRunning ? 'is-running' : ''}`}
				>
					<span className="speedo-telemetry-glow" aria-hidden="true" />
					<span className="speedo-telemetry-ring" aria-hidden="true" />
					<Tooltip delayDuration={0}>
						<TooltipTrigger asChild>
							<div
								className={`relative z-[1] overflow-hidden rounded-basalt-inherit border bg-basalt-card transition-colors ${
									isRunning
										? 'border-transparent'
										: 'border-basalt-border/80 hover:border-basalt-border'
								}`}
							>
								<Button
									type="button"
									variant="ghost"
									size="icon"
									aria-label={t('telemetry.collapsedAria', { status: telemetry.statusLabel })}
									onClick={() => onNavigate(isRunning ? 'run-progress' : 'suites')}
									className="relative size-9 text-basalt-muted-foreground hover:text-basalt-foreground"
								>
									<Activity className="size-4" aria-hidden="true" />
									<span
										className={`absolute top-1 right-1 size-1.5 rounded-full ${statusDotClass(telemetry)}`}
									/>
								</Button>
							</div>
						</TooltipTrigger>
						<TooltipContent
							side="right"
							sideOffset={8}
							className="space-y-1 text-left text-basalt-xs"
						>
							<div className="font-semibold">
								{telemetry.statusLabel}
								{isRunning
									? ` · ${telemetry.activeCompleted}/${telemetry.activeTotal}`
									: telemetry.bestNormMerPct !== null
										? ` · ${t('telemetry.bestCompact', { pct: formatPctValue(telemetry.bestNormMerPct, 2) })}`
										: ''}
							</div>
							<div className="text-basalt-muted-foreground tabular-nums">
								{t('telemetry.collapsedSummary', {
									suites: telemetry.totalSuites,
									readyModels: telemetry.readyModels,
									totalModels: telemetry.totalModels,
									runs: telemetry.totalRuns,
								})}
							</div>
						</TooltipContent>
					</Tooltip>
				</div>
			</div>
		)
	}

	const emptySlots = Math.max(0, MAX_SPECTRUM_SLOTS - telemetry.recentBars.length)

	return (
		<section
			aria-label={t('telemetry.regionAria')}
			data-status={telemetry.status}
			className={`speedo-telemetry-shell ${isRunning ? 'is-running' : ''}`}
		>
			<span className="speedo-telemetry-glow" aria-hidden="true" />
			<span className="speedo-telemetry-ring" aria-hidden="true" />
			<div
				className={`relative z-[1] overflow-hidden rounded-basalt-inherit border bg-basalt-card text-basalt-card-foreground shadow-basalt-card transition-colors ${
					isRunning ? 'border-transparent' : 'border-basalt-border/80'
				}`}
			>
				<div className="flex items-center justify-between gap-2 border-b border-basalt-border/60 px-3 py-1">
					<div className="flex items-center gap-2">
						<span className={`size-2 shrink-0 rounded-full ${statusDotClass(telemetry)}`} />
						<span className="font-mono text-basalt-xs font-semibold tracking-wider text-basalt-foreground uppercase">
							{telemetry.statusLabel}
						</span>
					</div>
					{telemetry.status === 'running' ? (
						<Tooltip disableHoverableContent>
							<TooltipTrigger asChild>
								<Button
									type="button"
									variant="link"
									size="sm"
									onClick={() => onNavigate('run-progress')}
									className="h-auto px-0 py-0 font-mono text-basalt-xs font-medium text-basalt-success tabular-nums"
								>
									{telemetry.activeCompleted}/{telemetry.activeTotal}
									{telemetry.lagP99Ms !== null ? ` · ${telemetry.lagP99Ms.toFixed(1)}ms` : ''}
								</Button>
							</TooltipTrigger>
							<TooltipContent side="right" className="max-w-xs text-basalt-xs leading-snug">
								{t('telemetry.runningTooltipSuffix', {
									tooltip: describeLoopLagTooltip(telemetry.lagHealth, telemetry.lagP99Ms, locale),
								})}
							</TooltipContent>
						</Tooltip>
					) : (
						<span className="font-mono text-basalt-xs text-basalt-muted-foreground tabular-nums">
							{telemetry.bestNormMerPct !== null
								? t('telemetry.bestBadge', { pct: formatPctValue(telemetry.bestNormMerPct, 2) })
								: t('telemetry.readyBadge', {
										ready: telemetry.readyModels,
										total: telemetry.totalModels,
									})}
						</span>
					)}
				</div>

				<div className="border-b border-basalt-border/60 px-3 py-1">
					{telemetry.status === 'running' ? (
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => onNavigate('run-progress')}
							className="block h-auto w-full shrink space-y-1 whitespace-normal px-0 py-0 text-left"
						>
							<div className="flex items-center justify-between gap-2">
								<span className="truncate text-basalt-xs font-medium text-basalt-foreground">
									{telemetry.activeProviderId
										? resolveCanonicalModelName(telemetry.activeProviderId)
										: t('telemetry.activeEvaluation')}
								</span>
								<span className="shrink-0 font-mono text-basalt-xs text-basalt-muted-foreground tabular-nums">
									{telemetry.activeProgressPct}%
								</span>
							</div>
							<Progress value={telemetry.activeProgressPct} className="h-1.5" />
						</Button>
					) : (
						<div className="space-y-1">
							<div className="flex items-center justify-between gap-2 font-mono text-basalt-xs text-basalt-muted-foreground">
								<span className="tracking-wider uppercase">{t('telemetry.recentRuns')}</span>
								<span className="tabular-nums">
									{telemetry.avgScore5 !== null
										? t('telemetry.avgScore', { score: telemetry.avgScore5.toFixed(2) })
										: telemetry.completedRuns > 0
											? t('telemetry.doneCount', { count: telemetry.completedRuns })
											: t('telemetry.noRuns')}
								</span>
							</div>
							<div
								role="img"
								aria-label={t('telemetry.spectrumAria')}
								className="relative flex h-4 items-end gap-1 border-b border-basalt-border/50 pb-1"
							>
								{SPECTRUM_PLACEHOLDERS.slice(0, emptySlots).map((slotKey) => (
									<div key={slotKey} className="flex h-full flex-1 items-end" aria-hidden="true">
										<div className="h-0.5 w-full rounded-full bg-basalt-border/60" />
									</div>
								))}
								{telemetry.recentBars.map((bar) => (
									<Tooltip key={bar.runId} disableHoverableContent>
										<TooltipTrigger asChild>
											<Button
												type="button"
												variant="ghost"
												size="sm"
												aria-label={t('telemetry.openRunAria', { runId: bar.runId })}
												onClick={() => onOpenRun(bar.runId)}
												className="group flex h-full min-h-0 flex-1 shrink items-end px-0 py-0"
											>
												<span
													style={{ height: `${bar.heightPct}%` }}
													className={`w-full rounded-t-basalt-xs transition-all ${barToneClass(bar.tone)}`}
												/>
											</Button>
										</TooltipTrigger>
										<TooltipContent side="right" className="space-y-1 text-left text-basalt-xs">
											<div className="font-mono font-semibold">
												{formatShortRunId(bar.runId)} · {resolveCanonicalModelName(bar.providerId)}
											</div>
											<div className="text-basalt-muted-foreground tabular-nums">
												{bar.datasetId} · MER {formatPctValue(bar.normMerPct, 2)} ·{' '}
												{bar.score5 !== null
													? `${bar.score5.toFixed(2)}/5`
													: t('telemetry.unscored')}
											</div>
										</TooltipContent>
									</Tooltip>
								))}
							</div>
						</div>
					)}
				</div>

				<div className="grid grid-cols-2 divide-x divide-y divide-basalt-border/60 bg-basalt-background/35">
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onNavigate('suites')}
						className="flex h-auto w-full shrink flex-col items-stretch justify-start whitespace-normal px-3 py-1 text-left"
					>
						<span className="font-mono text-basalt-xs leading-tight tracking-wider text-basalt-muted-foreground uppercase">
							{t('telemetry.tile.suites')}
						</span>
						<div className="flex items-baseline justify-between gap-1 tabular-nums">
							<span className="text-basalt-md font-semibold text-basalt-foreground">
								{telemetry.totalSuites}
							</span>
							<span className="truncate font-mono text-basalt-xs text-basalt-muted-foreground">
								{t('telemetry.tile.tested', { count: telemetry.evaluatedSuites })}
							</span>
						</div>
					</Button>

					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onNavigate('cases')}
						className="flex h-auto w-full shrink flex-col items-stretch justify-start whitespace-normal px-3 py-1 text-left"
					>
						<span className="font-mono text-basalt-xs leading-tight tracking-wider text-basalt-muted-foreground uppercase">
							{t('telemetry.tile.cases')}
						</span>
						<div className="flex items-baseline justify-between gap-1 tabular-nums">
							<span className="text-basalt-md font-semibold text-basalt-foreground">
								{telemetry.totalCases.toLocaleString()}
							</span>
							<span className="truncate font-mono text-basalt-xs text-basalt-muted-foreground">
								{formatHoursCompact(telemetry.totalAudioMs)}
							</span>
						</div>
					</Button>

					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onNavigate('models')}
						className="flex h-auto w-full shrink flex-col items-stretch justify-start whitespace-normal px-3 py-1 text-left"
					>
						<span className="font-mono text-basalt-xs leading-tight tracking-wider text-basalt-muted-foreground uppercase">
							{t('telemetry.tile.models')}
						</span>
						<div className="flex items-baseline justify-between gap-1 tabular-nums">
							<span className="text-basalt-md font-semibold text-basalt-foreground">
								{telemetry.readyModels}/{telemetry.totalModels}
							</span>
							<span className="truncate font-mono text-basalt-xs text-basalt-muted-foreground">
								{t('telemetry.tile.ready')}
							</span>
						</div>
					</Button>

					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onNavigate('runs')}
						className="flex h-auto w-full shrink flex-col items-stretch justify-start whitespace-normal px-3 py-1 text-left"
					>
						<span className="font-mono text-basalt-xs leading-tight tracking-wider text-basalt-muted-foreground uppercase">
							{t('telemetry.tile.runs')}
						</span>
						<div className="flex items-baseline justify-between gap-1 tabular-nums">
							<span className="text-basalt-md font-semibold text-basalt-foreground">
								{telemetry.totalRuns}
							</span>
							<span className="truncate font-mono text-basalt-xs text-basalt-muted-foreground">
								{t('telemetry.tile.aiCount', { count: telemetry.totalAiReports })}
							</span>
						</div>
					</Button>
				</div>

				<div className="flex items-center justify-between gap-2 border-t border-basalt-border/60 px-3 py-1">
					<Tooltip disableHoverableContent>
						<TooltipTrigger asChild>
							<span className="min-w-0 cursor-help truncate font-mono text-basalt-xs text-basalt-muted-foreground">
								{normalizerVersion}
							</span>
						</TooltipTrigger>
						<TooltipContent side="right" className="max-w-xs text-basalt-xs leading-snug">
							{describeNormalizerTooltip(normalizerVersion, locale)}
						</TooltipContent>
					</Tooltip>
					<Tooltip disableHoverableContent>
						<TooltipTrigger asChild>
							<Button
								type="button"
								size="icon"
								variant="ghost"
								className="size-5 shrink-0 text-basalt-muted-foreground hover:text-basalt-foreground"
								aria-label={t('telemetry.rescoreAllAria')}
								disabled={rescoring}
								onClick={onRescoreAll}
							>
								<RefreshCw className={`size-3 ${rescoring ? 'animate-spin' : ''}`} />
							</Button>
						</TooltipTrigger>
						<TooltipContent side="right" className="text-basalt-xs">
							{t('telemetry.rescoreAllTooltip')}
						</TooltipContent>
					</Tooltip>
				</div>
			</div>
		</section>
	)
}
