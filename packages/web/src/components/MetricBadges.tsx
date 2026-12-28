import {
	Badge,
	type BadgeProps,
	type BadgeTone,
	type BadgeVariant,
} from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@nocoo/basalt/components/hover-card'
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from '@nocoo/basalt/components/table'
import { TAG_COLORS } from '@nocoo/basalt/components/tag-badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nocoo/basalt/components/tooltip'
import { ArrowRight, BookOpen } from '@nocoo/basalt/icons'
import {
	type EvalRunRecord,
	extractModelParams,
	resolvePrimarySliceMer,
	type RunHealthStatus,
	type RunSummaryItem,
	type VocabVersionRecord,
} from '@speedo/shared'
import type { ReactNode } from 'react'

import { type I18nContextValue, useI18n } from '../i18n/I18nProvider.tsx'
import {
	formatEvalModeLabel,
	formatRunStatusLabel,
	getRunStatusTone,
} from '../viewmodels/badge-format.state.ts'
import {
	describeHotwordsTooltip,
	describeMerTooltip,
	describeMetricLabelTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { evaluateRedlines } from '../viewmodels/leaderboard-compare.state.ts'
import { resolveModelIdentity } from '../viewmodels/model-identity.state.ts'
import { computeRunQualityScore5 } from '../viewmodels/models.state.ts'
import {
	formatRunTimestamp,
	getRunSwatch,
	getRunVocabInfo,
} from '../viewmodels/run-identity.state.ts'
import { computeTtsAutoScore } from '../viewmodels/tts-leaderboard.state.ts'
import { useModelCatalog } from './ModelCatalogContext.tsx'
import { SuiteLabel } from './SuiteChip.tsx'
import { VendorLogo } from './VendorLogo.tsx'

export function InfoTooltip({
	tooltip,
	side = 'top',
	className,
	children,
}: {
	tooltip?: ReactNode
	side?: 'top' | 'right' | 'bottom' | 'left'
	className?: string
	children: ReactNode
}) {
	if (!tooltip) return <>{children}</>
	return (
		<Tooltip disableHoverableContent>
			<TooltipTrigger asChild>
				<span className={className ?? 'inline-flex max-w-full shrink-0 cursor-help'}>
					{children}
				</span>
			</TooltipTrigger>
			<TooltipContent
				side={side}
				sideOffset={6}
				className="max-w-xs text-left text-basalt-xs leading-snug"
			>
				{tooltip}
			</TooltipContent>
		</Tooltip>
	)
}

export function InfoBadge({
	tooltip,
	side = 'top',
	...props
}: BadgeProps & {
	tooltip?: ReactNode
	side?: 'top' | 'right' | 'bottom' | 'left'
}) {
	return (
		<InfoTooltip tooltip={tooltip} side={side}>
			<Badge {...props} />
		</InfoTooltip>
	)
}

export function MerBadge({
	rate,
	pct,
	prefix,
	variant = 'soft',
	tooltip,
}: {
	rate?: number | null | undefined
	pct?: number | null | undefined
	prefix?: string
	variant?: BadgeVariant
	tooltip?: ReactNode
}) {
	const { locale } = useI18n()
	const resolvedPct =
		pct !== undefined && pct !== null
			? pct
			: rate !== undefined && rate !== null
				? rate * 100
				: null

	const tip = tooltip ?? describeMerTooltip(prefix, resolvedPct, locale)

	if (resolvedPct === null || !Number.isFinite(resolvedPct)) {
		return (
			<InfoBadge tooltip={tip} tone="neutral" variant={variant} className="tabular-nums">
				{prefix ? `${prefix} N/A` : 'N/A'}
			</InfoBadge>
		)
	}

	const tone: BadgeTone = resolvedPct <= 5 ? 'success' : resolvedPct <= 15 ? 'warning' : 'danger'

	return (
		<InfoBadge
			tooltip={tip}
			tone={tone}
			variant={variant}
			className="shrink-0 whitespace-nowrap tabular-nums"
		>
			{prefix ? `${prefix} ` : ''}
			{resolvedPct.toFixed(2)}%
		</InfoBadge>
	)
}

export function MetricPill({
	label,
	value,
	tone = 'neutral',
	variant = 'outline',
	tooltip,
}: {
	label?: string
	value: ReactNode
	tone?: BadgeTone
	variant?: BadgeVariant
	tooltip?: ReactNode
}) {
	const { locale } = useI18n()
	const tip = tooltip ?? (label ? describeMetricLabelTooltip(label, locale) : undefined)
	return (
		<InfoBadge
			tooltip={tip}
			tone={tone}
			variant={variant}
			className="shrink-0 whitespace-nowrap tabular-nums"
		>
			{label ? (
				<span
					className={
						tone !== 'neutral' && variant === 'soft' ? 'opacity-85' : 'text-basalt-muted-foreground'
					}
				>
					{label}
				</span>
			) : null}
			<span>{value}</span>
		</InfoBadge>
	)
}

export function CountPill({
	count,
	tone = 'neutral',
	variant = 'soft',
	tooltip,
}: {
	count: ReactNode
	tone?: BadgeTone
	variant?: BadgeVariant
	tooltip?: ReactNode
}) {
	return (
		<InfoBadge
			tooltip={tooltip}
			tone={tone}
			variant={variant}
			className="shrink-0 whitespace-nowrap tabular-nums"
		>
			{count}
		</InfoBadge>
	)
}

export function VocabBadge({
	run,
	vocab,
	showBaseline = false,
}: {
	run: Pick<EvalRunRecord, 'invokeConfig' | 'vocabId' | 'vocabProvenance'>
	vocab?: VocabVersionRecord | null
	showBaseline?: boolean
}) {
	const { locale, t } = useI18n()
	const info = getRunVocabInfo(run, vocab)
	if (!info.hasVocab) {
		if (!showBaseline) return null
		return (
			<InfoBadge
				tone="neutral"
				variant="outline"
				tooltip={describeHotwordsTooltip(info, locale)}
				className="shrink-0 whitespace-nowrap"
			>
				{t('badge.vocab.baseline')}
			</InfoBadge>
		)
	}
	const isHistorical =
		vocab !== undefined && vocab !== null && vocab.kind === 'suite_glossary' && !vocab.isActive
	return (
		<InfoBadge
			tone="neutral"
			variant="outline"
			tooltip={describeHotwordsTooltip(info, locale)}
			className={`shrink-0 whitespace-nowrap tabular-nums ${
				isHistorical ? TAG_COLORS.amber.className : TAG_COLORS.violet.className
			}`}
		>
			<BookOpen className="size-3 shrink-0" />
			<span>{info.shortLabel}</span>
		</InfoBadge>
	)
}

export function ModelParamsBadge({ run }: { run: Pick<EvalRunRecord, 'invokeConfig' | 'mode'> }) {
	const { t } = useI18n()
	const info = extractModelParams(run.invokeConfig, run.mode)
	if (info.isDefault) return null
	return (
		<InfoBadge
			tone="warning"
			variant="outline"
			tooltip={t('badge.params.tooltip', { label: info.label })}
			className="shrink-0 whitespace-nowrap"
		>
			{info.label}
		</InfoBadge>
	)
}

export function RunHealthBadge({ health }: { health: RunHealthStatus }) {
	const { t } = useI18n()
	if (health === 'healthy') return null
	const tone: BadgeTone =
		health === 'failed' || health === 'saturated'
			? 'danger'
			: health === 'running'
				? 'info'
				: 'warning'
	const labelKey =
		health === 'failed'
			? 'health.failed'
			: health === 'saturated'
				? 'health.saturated'
				: health === 'partial'
					? 'health.partial'
					: health === 'running'
						? 'health.running'
						: 'health.has_errors'
	return (
		<InfoBadge tone={tone} variant="soft" dot className="shrink-0 whitespace-nowrap">
			{t(labelKey)}
		</InfoBadge>
	)
}

function RunIdPill({
	runId,
	providerId,
	hasVocab = false,
	showTooltip = true,
}: {
	runId: string
	providerId?: string
	hasVocab?: boolean
	showTooltip?: boolean
}) {
	const { t } = useI18n()
	const { providers, ttsProvidersById, runProviderById, ttsRunsById } = useModelCatalog()
	const swatch = getRunSwatch(runId)
	const resolvedProviderId =
		providerId ?? runProviderById.get(runId) ?? ttsRunsById.get(runId)?.run.providerId
	const ttsProvider = resolvedProviderId ? ttsProvidersById.get(resolvedProviderId) : undefined
	const identity = resolvedProviderId
		? resolveModelIdentity(
				resolvedProviderId,
				ttsProvider ? ([ttsProvider] as unknown as typeof providers) : providers,
			)
		: null

	const ring = (
		<span
			title={showTooltip ? undefined : runId}
			aria-label={
				identity
					? t('badge.run.ariaWithModel', { runId, model: identity.canonicalName })
					: t('badge.run.aria', { runId })
			}
			data-run-swatch={swatch.id}
			className="relative inline-flex size-6 shrink-0 items-center justify-center rounded-full border-2 bg-basalt-card"
			style={{
				borderColor: swatch.cssColor,
				boxShadow: `0 0 0 2px color-mix(in oklch, ${swatch.cssColor} 18%, transparent)`,
				...(identity
					? {}
					: {
							backgroundColor: `color-mix(in oklch, ${swatch.cssColor} 22%, hsl(var(--basalt-card)))`,
						}),
			}}
		>
			{identity ? (
				<span className="inline-flex size-full items-center justify-center overflow-hidden rounded-full">
					<VendorLogo vendorId={identity.vendorId} vendorName={identity.vendorName} size={13} />
				</span>
			) : null}
			{hasVocab ? (
				<span
					aria-hidden="true"
					className="absolute -right-0.5 -top-0.5 size-2 rounded-full border border-basalt-card bg-basalt-tag-violet-foreground"
				/>
			) : null}
		</span>
	)

	if (!showTooltip) return ring
	return (
		<InfoTooltip
			tooltip={
				identity
					? t('tooltip.runPill.withModel', { runId, model: identity.canonicalName })
					: t('tooltip.runPill.base', { runId })
			}
		>
			{ring}
		</InfoTooltip>
	)
}

function getRunMerToneClass(pct: number | null | undefined): string {
	if (pct === null || pct === undefined) return 'text-basalt-muted-foreground'
	if (pct <= 5) return 'text-basalt-success'
	if (pct <= 15) return 'text-basalt-warning'
	return 'text-basalt-danger'
}

function getRunScoreToneClass(score5: number | null | undefined): string {
	if (score5 === null || score5 === undefined) return 'text-basalt-muted-foreground'
	if (score5 >= 4.2) return 'text-basalt-success'
	if (score5 >= 3.2) return 'text-basalt-warning'
	return 'text-basalt-danger'
}

function formatRunSelectorSummary(summary: RunSummaryItem, t: I18nContextValue['t']): string {
	const parts: string[] = []
	const slices = summary.run.selector.slices
	if (slices && slices.length === 1) {
		parts.push(slices[0] ?? t('badge.selector.oneSlice'))
	} else if (slices && slices.length > 1) {
		parts.push(t('badge.selector.manySlices', { count: slices.length }))
	} else {
		parts.push(t('badge.selector.allSlices'))
	}
	if (summary.run.selector.requireWordAlignments) {
		parts.push(t('badge.selector.mfaOnly'))
	}
	if (summary.run.selector.maxSamples) {
		parts.push(t('badge.selector.limit', { count: summary.run.selector.maxSamples }))
	}
	return parts.join(' · ')
}

export function RunBadge({
	runId,
	providerId,
	startedAt,
	showTime = false,
	interactive = true,
	onClick,
	disableHoverCard = false,
}: {
	runId: string
	providerId?: string
	startedAt?: string | null
	showTime?: boolean
	interactive?: boolean
	onClick?: () => void
	disableHoverCard?: boolean
}) {
	const { locale, t } = useI18n()
	const {
		runsById,
		providers,
		excludedRunIds,
		onOpenRun,
		ttsRunsById,
		ttsProvidersById,
		ttsExcludedRunIds,
		onOpenTtsRun,
	} = useModelCatalog()
	const summary = runsById.get(runId)
	const ttsSummary = !summary ? ttsRunsById.get(runId) : undefined
	const resolvedStartedAt = startedAt ?? summary?.run.startedAt ?? ttsSummary?.run.startedAt ?? ''
	const resolvedProviderId = providerId ?? summary?.run.providerId ?? ttsSummary?.run.providerId
	const parsedTime = formatRunTimestamp(resolvedStartedAt, runId)
	const displayText = parsedTime !== '—' ? parsedTime : showTime ? runId : null

	if (!summary && ttsSummary) {
		const swatch = getRunSwatch(runId)
		const ttsProvider = ttsProvidersById.get(ttsSummary.run.providerId)
		const identity = resolveModelIdentity(
			ttsSummary.run.providerId,
			ttsProvider ? ([ttsProvider] as unknown as typeof providers) : providers,
		)
		const o = ttsSummary.overall
		const autoScore = computeTtsAutoScore(o)
		const merPct = o?.sttNormMer !== null && o?.sttNormMer !== undefined ? o.sttNormMer * 100 : null
		const isExcluded = ttsExcludedRunIds.has(runId)

		return (
			<HoverCard openDelay={180} closeDelay={120}>
				<HoverCardTrigger asChild>
					{interactive ? (
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => (onClick ? onClick() : onOpenTtsRun(runId))}
							className="h-auto justify-start text-left"
						>
							<RunIdPill runId={runId} providerId={resolvedProviderId} showTooltip={false} />
							{displayText ? (
								<span className="text-basalt-sm font-medium text-basalt-muted-foreground tabular-nums">
									{displayText}
								</span>
							) : null}
						</Button>
					) : (
						<span className="inline-flex cursor-default items-center gap-2 whitespace-nowrap">
							<RunIdPill runId={runId} providerId={resolvedProviderId} showTooltip={false} />
							{displayText ? (
								<span className="text-basalt-sm font-medium text-basalt-muted-foreground tabular-nums">
									{displayText}
								</span>
							) : null}
						</span>
					)}
				</HoverCardTrigger>
				<HoverCardContent
					side="top"
					align="start"
					onClick={(e) => e.stopPropagation()}
					className="w-85 overflow-hidden p-0 shadow-basalt-modal"
				>
					<div className="h-0.5 w-full" style={{ background: swatch.cssColor }} />

					<div className="flex items-start justify-between gap-3 border-b border-basalt-border/60 bg-basalt-muted/20 px-4 pb-3 pt-4">
						<div className="flex min-w-0 items-start gap-3">
							<div
								className="flex size-10 shrink-0 items-center justify-center rounded-full border-2 bg-basalt-background/85"
								style={{
									borderColor: swatch.cssColor,
									boxShadow: `0 0 0 2px color-mix(in oklch, ${swatch.cssColor} 18%, transparent)`,
								}}
							>
								<VendorLogo
									vendorId={identity.vendorId}
									vendorName={identity.vendorName}
									size={22}
								/>
							</div>
							<div className="min-w-0 space-y-1">
								<div className="truncate text-basalt-xs font-medium text-basalt-muted-foreground tabular-nums">
									{formatRunTimestamp(ttsSummary.run.startedAt, runId)} ·{' '}
									{formatEvalModeLabel(ttsSummary.run.mode, locale)} · {ttsSummary.run.voiceId}
								</div>
								<div className="truncate text-basalt-base font-semibold leading-snug tracking-tight text-basalt-foreground">
									{identity.canonicalName}
								</div>
								<div className="truncate font-mono text-basalt-xs text-basalt-muted-foreground">
									{runId}
								</div>
							</div>
						</div>
						<InfoBadge
							tone={getRunStatusTone(ttsSummary.run.status)}
							variant="soft"
							dot
							className="shrink-0"
						>
							{formatRunStatusLabel(ttsSummary.run.status, locale)}
						</InfoBadge>
					</div>

					<div className="space-y-3 px-4 py-3">
						<div className="flex items-center justify-between gap-2">
							<SuiteLabel datasetId={ttsSummary.run.datasetId} size="sm" className="min-w-0" />
							<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground tabular-nums">
								{ttsSummary.run.selectedSampleCount} × {ttsSummary.run.repeatCount}
							</span>
						</div>

						<div className="grid grid-cols-3 divide-x divide-basalt-border/60 rounded-basalt-md border border-basalt-border/70 bg-basalt-muted/35">
							<div className="px-3 py-2 text-center">
								<div className="text-basalt-sm font-semibold text-basalt-success tabular-nums">
									{autoScore !== null ? autoScore.toFixed(1) : '—'}
								</div>
								<div className="mt-1 text-basalt-xs text-basalt-muted-foreground">
									{t('tts.col.autoScore')}
								</div>
							</div>
							<div className="px-3 py-2 text-center">
								<div
									className={`text-basalt-sm font-semibold tabular-nums ${getRunMerToneClass(merPct)}`}
								>
									{merPct !== null ? `${merPct.toFixed(2)}%` : '—'}
								</div>
								<div className="mt-1 text-basalt-xs text-basalt-muted-foreground">STT MER</div>
							</div>
							<div className="px-3 py-2 text-center">
								<div className="text-basalt-sm font-semibold text-basalt-foreground tabular-nums">
									{o?.snrP10Db !== null && o?.snrP10Db !== undefined
										? `${o.snrP10Db.toFixed(1)}dB`
										: '—'}
								</div>
								<div className="mt-1 text-basalt-xs text-basalt-muted-foreground">SNR P10</div>
							</div>
						</div>

						<div className="flex flex-wrap items-center gap-1">
							{o?.lufsMean !== null && o?.lufsMean !== undefined ? (
								<span className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-2 py-1 text-basalt-xs font-medium text-basalt-foreground/85 tabular-nums">
									{o.lufsMean.toFixed(1)} LUFS
								</span>
							) : null}
							{o?.audioJudgeMean !== null && o?.audioJudgeMean !== undefined ? (
								<span className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-2 py-1 text-basalt-xs font-medium text-basalt-foreground/85 tabular-nums">
									Audio-LLM {o.audioJudgeMean.toFixed(2)}/5
								</span>
							) : null}
							{isExcluded ? (
								<span
									className={`rounded-basalt-sm border px-2 py-1 text-basalt-xs font-medium ${TAG_COLORS.warning.className}`}
								>
									{t('badge.run.excluded')}
								</span>
							) : null}
						</div>
					</div>

					<div className="flex items-center justify-between border-t border-basalt-border/60 bg-basalt-muted/30 px-4 py-2">
						<span className="truncate text-basalt-xs font-medium text-basalt-muted-foreground">
							{ttsSummary.run.sttJudgePolicy} · {ttsSummary.run.audioJudgePolicy}
						</span>
						<Button
							type="button"
							variant="link"
							size="sm"
							onClick={() => onOpenTtsRun(runId)}
							aria-label={t('badge.run.viewDetailsAria')}
							className="group h-auto min-h-0 shrink-0 gap-1 px-1 py-0 text-basalt-xs font-medium text-basalt-primary hover:no-underline"
						>
							<span>{t('badge.run.details')}</span>
							<ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
						</Button>
					</div>
				</HoverCardContent>
			</HoverCard>
		)
	}

	if (!summary || disableHoverCard) {
		const triggerContent = (
			<>
				<RunIdPill runId={runId} providerId={resolvedProviderId} showTooltip={!disableHoverCard} />
				{displayText ? (
					<span className="text-basalt-sm font-medium text-basalt-muted-foreground tabular-nums">
						{displayText}
					</span>
				) : null}
			</>
		)
		if (interactive && onClick) {
			return (
				<Button
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClick}
					className="h-auto justify-start text-left"
				>
					{triggerContent}
				</Button>
			)
		}
		return (
			<span className="inline-flex items-center gap-2 whitespace-nowrap">{triggerContent}</span>
		)
	}

	const swatch = getRunSwatch(runId)
	const identity = resolveModelIdentity(summary.run.providerId, providers)
	const overall = summary.overall
	const primaryMer = resolvePrimarySliceMer(overall)
	const normMerPct = primaryMer !== null && Number.isFinite(primaryMer) ? primaryMer * 100 : null
	const semMerPct =
		overall?.extMetrics?.semMer !== null &&
		overall?.extMetrics?.semMer !== undefined &&
		Number.isFinite(overall.extMetrics.semMer)
			? overall.extMetrics.semMer * 100
			: null
	const fmtMerPct =
		overall?.fmtMer !== null && overall?.fmtMer !== undefined && Number.isFinite(overall.fmtMer)
			? overall.fmtMer * 100
			: null
	const score5 = computeRunQualityScore5(summary, locale)
	const redlines = evaluateRedlines(summary, overall, locale)
	const isStreaming = summary.run.mode === 'streaming'
	const speedLabel =
		!isStreaming && overall?.rtfxThroughput != null
			? 'RTFx'
			: overall?.ttftP50Ms != null
				? 'TTFT P50'
				: overall?.rtfxThroughput != null
					? 'RTFx'
					: t('badge.run.speed')
	const speedValue =
		!isStreaming && overall?.rtfxThroughput != null
			? `${overall.rtfxThroughput.toFixed(1)}x`
			: overall?.ttftP50Ms != null
				? `${Math.round(overall.ttftP50Ms)}ms`
				: overall?.rtfxThroughput != null
					? `${overall.rtfxThroughput.toFixed(1)}x`
					: '—'
	const vocabInfo = getRunVocabInfo(summary.run)
	const hasHw = vocabInfo.hasVocab
	const isExcluded = excludedRunIds.has(runId)

	return (
		<HoverCard openDelay={180} closeDelay={120}>
			<HoverCardTrigger asChild>
				{interactive ? (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => (onClick ? onClick() : onOpenRun(runId))}
						className="h-auto justify-start text-left"
					>
						<RunIdPill
							runId={runId}
							providerId={resolvedProviderId}
							hasVocab={hasHw}
							showTooltip={false}
						/>
						{displayText ? (
							<span className="text-basalt-sm font-medium text-basalt-muted-foreground tabular-nums">
								{displayText}
							</span>
						) : null}
					</Button>
				) : (
					<span className="inline-flex cursor-default items-center gap-2 whitespace-nowrap">
						<RunIdPill
							runId={runId}
							providerId={resolvedProviderId}
							hasVocab={hasHw}
							showTooltip={false}
						/>
						{displayText ? (
							<span className="text-basalt-sm font-medium text-basalt-muted-foreground tabular-nums">
								{displayText}
							</span>
						) : null}
					</span>
				)}
			</HoverCardTrigger>
			<HoverCardContent
				side="top"
				align="start"
				onClick={(e) => e.stopPropagation()}
				className="w-85 overflow-hidden p-0 shadow-basalt-modal"
			>
				<div className="h-0.5 w-full" style={{ background: swatch.cssColor }} />

				<div className="flex items-start justify-between gap-3 border-b border-basalt-border/60 bg-basalt-muted/20 px-4 pb-3 pt-4">
					<div className="flex min-w-0 items-start gap-3">
						<div
							className="flex size-10 shrink-0 items-center justify-center rounded-full border-2 bg-basalt-background/85"
							style={{
								borderColor: swatch.cssColor,
								boxShadow: `0 0 0 2px color-mix(in oklch, ${swatch.cssColor} 18%, transparent)`,
							}}
						>
							<VendorLogo vendorId={identity.vendorId} vendorName={identity.vendorName} size={22} />
						</div>
						<div className="min-w-0 space-y-1">
							<div className="truncate text-basalt-xs font-medium text-basalt-muted-foreground tabular-nums">
								{formatRunTimestamp(summary.run.startedAt, runId)} ·{' '}
								{formatEvalModeLabel(summary.run.mode, locale)}
								{hasHw ? ` · ${vocabInfo.shortLabel}` : ` · ${t('badge.vocab.baseline')}`}
							</div>
							<div className="truncate text-basalt-base font-semibold leading-snug tracking-tight text-basalt-foreground">
								{identity.canonicalName}
							</div>
							<div className="truncate font-mono text-basalt-xs text-basalt-muted-foreground">
								{runId}
							</div>
						</div>
					</div>
					<InfoBadge
						tone={getRunStatusTone(summary.run.status)}
						variant="soft"
						dot
						className="shrink-0"
					>
						{formatRunStatusLabel(summary.run.status, locale)}
					</InfoBadge>
				</div>

				<div className="space-y-3 px-4 py-3">
					<div className="flex items-center justify-between gap-2">
						<SuiteLabel datasetId={summary.run.datasetId} size="sm" className="min-w-0" />
						<div className="flex shrink-0 items-center gap-2">
							<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
								{t('badge.run.casesCount', { count: summary.run.selectedSampleCount })}
							</span>
							<InfoBadge
								tone={redlines.passed ? 'success' : 'danger'}
								variant="soft"
								tooltip={
									redlines.passed
										? t('tooltip.redlineGuard.passShort')
										: t('tooltip.redlineGuard.failShort', {
												reasons: redlines.reasons.join(locale === 'zh' ? '；' : '; '),
											})
								}
							>
								{redlines.passed ? t('badge.verdict.pass') : t('badge.verdict.fail')}
							</InfoBadge>
						</div>
					</div>

					<div className="grid grid-cols-3 divide-x divide-basalt-border/60 rounded-basalt-md border border-basalt-border/70 bg-basalt-muted/35">
						<div className="px-3 py-2 text-center">
							<div
								className={`text-basalt-sm font-semibold tabular-nums ${getRunMerToneClass(normMerPct)}`}
							>
								{normMerPct !== null ? `${normMerPct.toFixed(2)}%` : '—'}
							</div>
							<div className="mt-1 text-basalt-xs text-basalt-muted-foreground">
								{semMerPct !== null ? 'Unified MER' : 'Rule MER'}
							</div>
						</div>
						<div className="px-3 py-2 text-center">
							<div
								className={`text-basalt-sm font-semibold tabular-nums ${getRunScoreToneClass(score5)}`}
							>
								{score5 !== null ? `${score5.toFixed(2)}/5` : '—'}
							</div>
							<div className="mt-1 text-basalt-xs text-basalt-muted-foreground">
								{t('badge.run.score')}
							</div>
						</div>
						<div className="px-3 py-2 text-center">
							<div className="text-basalt-sm font-semibold text-basalt-foreground tabular-nums">
								{speedValue}
							</div>
							<div className="mt-1 text-basalt-xs text-basalt-muted-foreground">{speedLabel}</div>
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-1">
						{fmtMerPct !== null ? (
							<span className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-2 py-1 text-basalt-xs font-medium text-basalt-foreground/85 tabular-nums">
								Fmt {fmtMerPct.toFixed(2)}%
							</span>
						) : null}
						{isStreaming && overall?.stableLatencyP90Ms != null ? (
							<span className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-2 py-1 text-basalt-xs font-medium text-basalt-foreground/85 tabular-nums">
								Stable P90 {Math.round(overall.stableLatencyP90Ms)}ms
							</span>
						) : overall?.entityFnr != null ? (
							<span className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-2 py-1 text-basalt-xs font-medium text-basalt-foreground/85 tabular-nums">
								Entity FNR {(overall.entityFnr * 100).toFixed(1)}%
							</span>
						) : null}
						{overall?.neNormalizedMean != null ? (
							<span className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-2 py-1 text-basalt-xs font-medium text-basalt-foreground/85 tabular-nums">
								NE {(overall.neNormalizedMean * 100).toFixed(1)}%
							</span>
						) : null}
						{hasHw ? (
							<span
								className={`inline-flex items-center gap-1 rounded-basalt-sm border px-2 py-1 text-basalt-xs font-medium tabular-nums ${TAG_COLORS.violet.className}`}
							>
								<BookOpen className="size-3" />
								{vocabInfo.shortLabel}
							</span>
						) : null}
						{isExcluded ? (
							<span
								className={`rounded-basalt-sm border px-2 py-1 text-basalt-xs font-medium ${TAG_COLORS.warning.className}`}
							>
								{t('badge.run.excluded')}
							</span>
						) : null}
					</div>
				</div>

				<div className="flex items-center justify-between border-t border-basalt-border/60 bg-basalt-muted/30 px-4 py-2">
					<span className="truncate text-basalt-xs font-medium text-basalt-muted-foreground">
						{formatRunSelectorSummary(summary, t)}
					</span>
					<Button
						type="button"
						variant="link"
						size="sm"
						onClick={() => onOpenRun(runId)}
						aria-label={t('badge.run.viewDetailsAria')}
						className="group h-auto min-h-0 shrink-0 gap-1 px-1 py-0 text-basalt-xs font-medium text-basalt-primary hover:no-underline"
					>
						<span>{t('badge.run.details')}</span>
						<ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
					</Button>
				</div>
			</HoverCardContent>
		</HoverCard>
	)
}

export function RunSelectOption({
	run,
}: {
	run: Pick<EvalRunRecord, 'runId' | 'providerId' | 'mode' | 'startedAt' | 'invokeConfig'>
}) {
	const { locale } = useI18n()
	const { providers } = useModelCatalog()
	const identity = resolveModelIdentity(run.providerId, providers)
	const timeLabel = formatRunTimestamp(run.startedAt, run.runId)
	const vocabInfo = getRunVocabInfo(run)
	return (
		<span className="inline-flex min-w-0 items-center gap-2 whitespace-nowrap leading-none">
			<RunIdPill
				runId={run.runId}
				providerId={run.providerId}
				hasVocab={vocabInfo.hasVocab}
				showTooltip={false}
			/>
			<span className="truncate font-semibold leading-snug">{identity.canonicalName}</span>
			<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground">
				{formatEvalModeLabel(run.mode, locale)}
			</span>
			{vocabInfo.hasVocab ? (
				<span
					className={`shrink-0 rounded-basalt-sm border px-1 py-0 text-basalt-xs font-medium leading-tight tabular-nums ${TAG_COLORS.violet.className}`}
				>
					{vocabInfo.shortLabel}
				</span>
			) : null}
			<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground tabular-nums">
				· {timeLabel}
			</span>
		</span>
	)
}

function renderInlineMarkdown(text: string): ReactNode[] {
	const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
	return parts.map((part, idx) => {
		if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
			return (
				<Code key={`${idx}-${part}`} className="text-basalt-sm">
					{part.slice(1, -1)}
				</Code>
			)
		}
		if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
			return (
				<strong key={`${idx}-${part}`} className="font-semibold text-basalt-foreground">
					{part.slice(2, -2)}
				</strong>
			)
		}
		return <span key={`${idx}-${part}`}>{part}</span>
	})
}

function isTableRow(line: string): boolean {
	const trimmed = line.trim()
	return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.includes('|')
}

function isTableSeparator(line: string): boolean {
	const trimmed = line.trim()
	return /^\|[\s:|-]+\|$/.test(trimmed)
}

function parseTableCells(line: string): string[] {
	return line
		.trim()
		.slice(1, -1)
		.split('|')
		.map((c) => c.trim())
}

export function SimpleMarkdownView({ markdown }: { markdown: string }) {
	const lines = markdown.replace(/\r\n/g, '\n').split('\n')
	const blocks: ReactNode[] = []
	let i = 0

	while (i < lines.length) {
		const rawLine = lines[i] ?? ''
		const trimmed = rawLine.trim()

		if (!trimmed) {
			i += 1
			continue
		}

		if (trimmed.startsWith('```')) {
			const codeLines: string[] = []
			i += 1
			while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
				codeLines.push(lines[i] ?? '')
				i += 1
			}
			if (i < lines.length) i += 1
			blocks.push(
				<pre
					key={`code-${i}`}
					className="overflow-x-auto rounded-basalt-md border border-basalt-border/70 bg-basalt-background/60 p-3 font-mono text-basalt-sm leading-relaxed text-basalt-foreground"
				>
					{codeLines.join('\n')}
				</pre>,
			)
			continue
		}

		const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/)
		if (headingMatch) {
			const level = headingMatch[1]?.length ?? 2
			const headingText = headingMatch[2] ?? ''
			blocks.push(
				<h4
					key={`h-${i}`}
					className={
						level <= 2
							? 'pt-2 text-basalt-lg font-semibold text-basalt-foreground'
							: 'pt-2 text-basalt-base font-semibold text-basalt-foreground'
					}
				>
					{renderInlineMarkdown(headingText)}
				</h4>,
			)
			i += 1
			continue
		}

		if (
			isTableRow(trimmed) &&
			i + 1 < lines.length &&
			isTableSeparator((lines[i + 1] ?? '').trim())
		) {
			const headerLine = i
			const headers = parseTableCells(trimmed).map((label, colOffset) => ({
				key: `h-${headerLine}-${colOffset}-${label}`,
				label,
			}))
			i += 2
			const rows: Array<{ key: string; cells: string[] }> = []
			while (i < lines.length && isTableRow((lines[i] ?? '').trim())) {
				const rawRow = lines[i] ?? ''
				rows.push({ key: `row-${i}-${rawRow}`, cells: parseTableCells(rawRow) })
				i += 1
			}
			blocks.push(
				<div
					key={`tbl-${i}`}
					className="overflow-x-auto rounded-basalt-md border border-basalt-border/70"
				>
					<Table density="compact">
						<TableHeader>
							<TableRow>
								{headers.map((h) => (
									<TableHead key={h.key}>{renderInlineMarkdown(h.label)}</TableHead>
								))}
							</TableRow>
						</TableHeader>
						<TableBody>
							{rows.map((row) => (
								<TableRow key={row.key}>
									{headers.map((h, cIdx) => (
										<TableCell key={`${row.key}-${h.key}`}>
											{renderInlineMarkdown(row.cells[cIdx] ?? '')}
										</TableCell>
									))}
								</TableRow>
							))}
						</TableBody>
					</Table>
				</div>,
			)
			continue
		}

		if (/^[-*+]\s+/.test(trimmed)) {
			const items: Array<{ key: string; text: string }> = []
			while (i < lines.length && /^[-*+]\s+/.test((lines[i] ?? '').trim())) {
				const text = (lines[i] ?? '').trim().replace(/^[-*+]\s+/, '')
				items.push({ key: `li-${i}-${text}`, text })
				i += 1
			}
			blocks.push(
				<ul
					key={`ul-${i}`}
					className="list-disc space-y-2 pl-5 text-basalt-base leading-basalt-relaxed text-basalt-foreground"
				>
					{items.map((item) => (
						<li key={item.key}>{renderInlineMarkdown(item.text)}</li>
					))}
				</ul>,
			)
			continue
		}

		if (/^\d+\.\s+/.test(trimmed)) {
			const items: Array<{ key: string; text: string }> = []
			while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
				const text = (lines[i] ?? '').trim().replace(/^\d+\.\s+/, '')
				items.push({ key: `oli-${i}-${text}`, text })
				i += 1
			}
			blocks.push(
				<ol
					key={`ol-${i}`}
					className="list-decimal space-y-2 pl-5 text-basalt-base leading-basalt-relaxed text-basalt-foreground"
				>
					{items.map((item) => (
						<li key={item.key}>{renderInlineMarkdown(item.text)}</li>
					))}
				</ol>,
			)
			continue
		}

		if (trimmed.startsWith('>')) {
			const quoteLines: string[] = []
			while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
				quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''))
				i += 1
			}
			blocks.push(
				<blockquote
					key={`bq-${i}`}
					className="border-l-2 border-basalt-primary/50 pl-3 text-basalt-base leading-basalt-relaxed text-basalt-muted-foreground"
				>
					{renderInlineMarkdown(quoteLines.join(' '))}
				</blockquote>,
			)
			continue
		}

		const paraLines: string[] = [trimmed]
		i += 1
		while (i < lines.length) {
			const next = (lines[i] ?? '').trim()
			if (
				!next ||
				next.startsWith('#') ||
				next.startsWith('```') ||
				next.startsWith('>') ||
				/^[-*+]\s+/.test(next) ||
				/^\d+\.\s+/.test(next) ||
				isTableRow(next)
			) {
				break
			}
			paraLines.push(next)
			i += 1
		}
		blocks.push(
			<p key={`p-${i}`} className="text-basalt-base leading-basalt-relaxed text-basalt-foreground">
				{renderInlineMarkdown(paraLines.join(' '))}
			</p>,
		)
	}

	return <div className="space-y-3">{blocks}</div>
}
