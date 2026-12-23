import { Button } from '@nocoo/basalt/components/button'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@nocoo/basalt/components/hover-card'
import { ArrowRight } from '@nocoo/basalt/icons'

import { useI18n } from '../i18n/I18nProvider.tsx'
import {
	formatDiarizationBadge,
	formatHotwordCapacityShort,
} from '../viewmodels/badge-format.state.ts'
import { resolveModelIdentity } from '../viewmodels/model-identity.state.ts'
import { InfoBadge } from './MetricBadges.tsx'
import { useModelCatalog } from './ModelCatalogContext.tsx'
import { VendorLogo } from './VendorLogo.tsx'

function getVendorAccentStyle(vendorId: string): string {
	switch (vendorId.toLowerCase()) {
		case 'microsoft':
		case 'microsoft-ai':
		case 'mai':
			return '#5F4E41'
		case 'google':
		case 'gemini':
			return 'linear-gradient(90deg, #3186FF 0%, #08B962 35%, #FABC12 70%, #F94543 100%)'
		case 'openai':
		case 'whisper':
			return '#10A37F'
		case 'local':
			return '#10B981'
		case 'speedo':
			return '#D97706'
		case 'deepgram':
			return '#059669'
		case 'assemblyai':
			return '#2563EB'
		case 'qwen':
			return 'linear-gradient(90deg, #6D4AFF 0%, #937BFF 100%)'
		case 'cohere':
			return 'linear-gradient(90deg, #39594D 0%, #D18EE2 55%, #FF7759 100%)'
		case 'fish':
		case 'kiwy':
			return 'linear-gradient(90deg, #0284C7 0%, #38BDF8 100%)'
		case 'spero':
			return '#343632'
		default:
			return 'var(--basalt-primary)'
	}
}

function getScoreToneClass(score5: number | null | undefined): string {
	if (score5 === null || score5 === undefined) return 'text-basalt-muted-foreground'
	if (score5 >= 4.2) return 'text-basalt-success'
	if (score5 >= 3.2) return 'text-basalt-warning'
	return 'text-basalt-danger'
}

function getMerToneClass(pct: number | null | undefined): string {
	if (pct === null || pct === undefined) return 'text-basalt-muted-foreground'
	if (pct <= 5) return 'text-basalt-success'
	if (pct <= 15) return 'text-basalt-warning'
	return 'text-basalt-danger'
}

export function ModelLabel({
	providerId,
	size = 'md',
	showVendor = false,
	wrap = false,
	className = '',
}: {
	providerId: string
	size?: 'sm' | 'md'
	showVendor?: boolean
	wrap?: boolean
	className?: string
}) {
	const { providers, ttsProvidersById } = useModelCatalog()
	const ttsProvider = ttsProvidersById.get(providerId)
	const identity = resolveModelIdentity(
		providerId,
		ttsProvider ? ([ttsProvider] as unknown as typeof providers) : providers,
	)
	const logoSize = size === 'sm' ? 15 : 18

	return (
		<span
			className={`inline-flex min-w-0 items-center gap-1.5 ${wrap ? 'whitespace-normal text-left leading-snug' : 'whitespace-nowrap leading-none'} ${className}`}
		>
			<VendorLogo vendorId={identity.vendorId} vendorName={identity.vendorName} size={logoSize} />
			{showVendor ? (
				<span className="text-basalt-xs text-basalt-muted-foreground">{identity.vendorName}</span>
			) : null}
			<span className={`${wrap ? '' : 'truncate '}font-semibold leading-snug`}>
				{identity.canonicalName}
			</span>
		</span>
	)
}

export function ModelChip({
	providerId,
	size = 'md',
	showVendor = false,
	wrap = false,
	className = '',
}: {
	providerId: string
	size?: 'sm' | 'md'
	showVendor?: boolean
	wrap?: boolean
	className?: string
}) {
	const { locale, t } = useI18n()
	const {
		entriesById,
		providers,
		ttsProvidersById,
		ttsProviderStatsById,
		onOpenModel,
		onOpenTtsModel,
	} = useModelCatalog()
	const entry = entriesById.get(providerId)
	const sttProvider = entry?.provider
	const ttsProvider = !sttProvider ? ttsProvidersById.get(providerId) : undefined
	const ttsStats = ttsProvider ? ttsProviderStatsById.get(providerId) : undefined
	const isTts = Boolean(ttsProvider)
	const identity = resolveModelIdentity(
		providerId,
		ttsProvider ? ([ttsProvider] as unknown as typeof providers) : providers,
	)
	const configuredFlag = sttProvider?.configured ?? ttsProvider?.configured ?? false
	const hasStatusBadge = Boolean(sttProvider || ttsProvider)
	const descriptionText = sttProvider?.description ?? ttsProvider?.description ?? ''

	const avgScore5 = entry?.avgScore5 ?? null
	const avgMerPct = isTts ? (ttsStats?.bestMerPct ?? null) : (entry?.avgNormMerPct ?? null)
	const speedValue = isTts
		? ttsStats?.avgSnrDb !== null && ttsStats?.avgSnrDb !== undefined
			? `${ttsStats.avgSnrDb.toFixed(1)}dB`
			: '—'
		: entry?.medianRtfx != null
			? `${entry.medianRtfx.toFixed(1)}x`
			: entry?.bestTtftP50Ms != null
				? `${entry.bestTtftP50Ms}ms`
				: '—'
	const speedLabel = isTts
		? 'SNR P10'
		: entry?.medianRtfx != null
			? t('models.chip.medianRtfx')
			: entry?.bestTtftP50Ms != null
				? t('models.chip.bestTtft')
				: t('models.chip.speed')
	const runsValue = isTts
		? ttsStats
			? ttsStats.runCount > ttsStats.includedRunCount
				? `${ttsStats.includedRunCount}/${ttsStats.runCount}`
				: `${ttsStats.runCount}`
			: '0'
		: entry
			? entry.excludedRunCount > 0
				? `${entry.includedRunCount}/${entry.runCount}`
				: `${entry.runCount}`
			: '—'
	const capabilityLabels = sttProvider
		? [
				sttProvider.capabilities.supportsBatch ? 'Batch' : null,
				sttProvider.capabilities.supportsStreaming ? 'Streaming' : null,
				formatDiarizationBadge(sttProvider.capabilities, locale),
				sttProvider.capabilities.supportsWordTimestamps
					? t('models.catalog.card.wordTsPill')
					: null,
				formatHotwordCapacityShort(sttProvider.capabilities, locale),
				sttProvider.capabilities.supportedSampleRates.includes(8000)
					? t('models.catalog.card.rate8kPill')
					: null,
			].filter((x): x is string => x !== null)
		: ttsProvider
			? [
					ttsProvider.capabilities.supportsSync ? 'Sync' : null,
					ttsProvider.capabilities.supportsAsyncLongform ? 'Longform' : null,
					ttsProvider.capabilities.supportsMultiSpeaker ? '2P' : null,
					ttsProvider.capabilities.supportsVoiceCloning ? 'Clone' : null,
					...ttsProvider.capabilities.nativeSampleRates.map(
						(sr) => `${(sr / 1000).toFixed(1).replace(/\.0$/, '')}kHz`,
					),
				].filter((x): x is string => x !== null)
			: []

	const widthConstraint = className.includes('max-w-') ? '' : 'max-w-full'

	return (
		<HoverCard openDelay={180} closeDelay={120}>
			<HoverCardTrigger asChild>
				<button
					type="button"
					onClick={() => (isTts ? onOpenTtsModel(providerId) : onOpenModel(providerId))}
					className={`inline-flex min-w-0 ${widthConstraint} items-center gap-1.5 rounded-basalt-sm px-1 py-0.5 text-left transition-colors hover:bg-basalt-hover/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-basalt-primary ${className}`}
				>
					<ModelLabel providerId={providerId} size={size} showVendor={showVendor} wrap={wrap} />
				</button>
			</HoverCardTrigger>
			<HoverCardContent
				side="top"
				align="start"
				className="w-[340px] overflow-hidden p-0 shadow-basalt-modal"
			>
				<div
					className="h-[2px] w-full"
					style={{ background: getVendorAccentStyle(identity.vendorId) }}
				/>

				<div className="flex items-start justify-between gap-3 border-b border-basalt-border/60 bg-basalt-muted/20 px-4 pb-3 pt-3.5">
					<div className="flex min-w-0 items-start gap-2.5">
						<div className="flex size-10 shrink-0 items-center justify-center rounded-basalt-lg border border-basalt-border/70 bg-basalt-background/85 shadow-xs">
							<VendorLogo vendorId={identity.vendorId} vendorName={identity.vendorName} size={24} />
						</div>
						<div className="min-w-0 space-y-0.5">
							<div className="truncate text-basalt-xs font-medium text-basalt-muted-foreground">
								{identity.vendorName} · {identity.family}
							</div>
							<div className="truncate text-basalt-base font-semibold leading-snug tracking-tight text-basalt-foreground">
								{identity.canonicalName}
							</div>
							<div className="flex items-center gap-1.5 text-basalt-xs text-basalt-muted-foreground">
								<span className="truncate font-mono">{providerId}</span>
								<span>·</span>
								<span>
									{identity.location === 'local' ? t('models.chip.local') : t('models.chip.cloud')}
								</span>
							</div>
						</div>
					</div>
					{hasStatusBadge ? (
						<InfoBadge
							tone={configuredFlag ? 'success' : 'warning'}
							variant="soft"
							dot
							className="shrink-0"
						>
							{configuredFlag ? t('models.catalog.status.ready') : t('models.catalog.status.setup')}
						</InfoBadge>
					) : null}
				</div>

				<div className="space-y-3 px-4 py-3">
					{descriptionText ? (
						<p className="line-clamp-2 text-[12px] leading-relaxed text-basalt-muted-foreground">
							{descriptionText}
						</p>
					) : null}

					<div className="grid grid-cols-3 divide-x divide-basalt-border/60 rounded-basalt-md border border-basalt-border/70 bg-basalt-muted/35">
						<div className="px-2.5 py-2 text-center">
							{isTts ? (
								<>
									<div className="text-basalt-sm font-semibold text-basalt-success tabular-nums">
										{ttsStats?.bestAutoScore !== null && ttsStats?.bestAutoScore !== undefined
											? ttsStats.bestAutoScore.toFixed(1)
											: '—'}
									</div>
									<div className="mt-0.5 text-basalt-xs text-basalt-muted-foreground">
										{t('tts.col.autoScore')}
									</div>
								</>
							) : (
								<>
									<div
										className={`text-basalt-sm font-semibold tabular-nums ${getScoreToneClass(avgScore5)}`}
									>
										{avgScore5 !== null ? `${avgScore5.toFixed(2)}/5` : '—'}
									</div>
									<div className="mt-0.5 text-basalt-xs text-basalt-muted-foreground">
										{t('models.chip.score')}
									</div>
								</>
							)}
						</div>
						<div className="px-2.5 py-2 text-center">
							<div
								className={`text-basalt-sm font-semibold tabular-nums ${getMerToneClass(avgMerPct)}`}
							>
								{avgMerPct !== null ? `${avgMerPct.toFixed(2)}%` : '—'}
							</div>
							<div className="mt-0.5 text-basalt-xs text-basalt-muted-foreground">
								{isTts ? 'STT MER' : t('models.chip.avgMer')}
							</div>
						</div>
						<div className="px-2.5 py-2 text-center">
							<div className="text-basalt-sm font-semibold text-basalt-foreground tabular-nums">
								{speedValue}
							</div>
							<div className="mt-0.5 text-basalt-xs text-basalt-muted-foreground">{speedLabel}</div>
						</div>
					</div>

					{hasStatusBadge ? (
						<div className="flex flex-wrap items-center justify-between gap-1.5">
							<div className="flex flex-wrap items-center gap-1">
								{capabilityLabels.map((cap) => (
									<span
										key={cap}
										className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-1.5 py-0.5 text-basalt-xs font-medium text-basalt-foreground/85"
									>
										{cap}
									</span>
								))}
							</div>
							<span className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
								{ttsProvider
									? `${ttsProvider.voices.length} ${t('tts.models.stat.voices')}`
									: sttProvider
										? t('models.chip.langsCount', {
												count: sttProvider.supportedLanguages.length,
											})
										: ''}
							</span>
						</div>
					) : null}
				</div>

				<div className="flex items-center justify-between border-t border-basalt-border/60 bg-basalt-muted/30 px-4 py-2">
					<span className="text-basalt-xs font-medium text-basalt-muted-foreground tabular-nums">
						{ttsProvider
							? t('models.chip.runsFooter', {
									price: ttsProvider.pricing.unitLabel,
									runs: runsValue,
								})
							: sttProvider
								? t('models.chip.runsFooter', {
										price: sttProvider.pricing.unitLabel,
										runs: runsValue,
									})
								: t('models.chip.historicalModel')}
					</span>
					<Button
						type="button"
						variant="link"
						size="sm"
						onClick={() => (isTts ? onOpenTtsModel(providerId) : onOpenModel(providerId))}
						aria-label={t('models.chip.viewModelDetails')}
						className="group !h-auto !min-h-0 gap-1 !px-1 !py-0.5 text-basalt-xs font-medium text-basalt-primary hover:no-underline [&_svg]:!size-3"
					>
						<span>{t('models.chip.details')}</span>
						<ArrowRight className="transition-transform group-hover:translate-x-0.5" />
					</Button>
				</div>
			</HoverCardContent>
		</HoverCard>
	)
}
