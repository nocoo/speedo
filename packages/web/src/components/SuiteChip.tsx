import { Button } from '@nocoo/basalt/components/button'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@nocoo/basalt/components/hover-card'
import {
	ArrowRight,
	Building2,
	Flame,
	FolderOpen,
	Globe,
	Landmark,
	Languages,
	Layers,
	Mic,
	Radio,
	ShieldAlert,
	Sparkles,
	Target,
	Users,
} from '@nocoo/basalt/icons'
import type { DatasetCatalogEntry, TtsDatasetCatalogEntry } from '@speedo/shared'

import { useI18n } from '../i18n/I18nProvider.tsx'
import { resolveSuiteIdentity, type SuiteVisualGlyph } from '../viewmodels/suite-identity.state.ts'
import { formatHoursCompact } from '../viewmodels/suites.state.ts'
import { InfoBadge } from './MetricBadges.tsx'
import { useModelCatalog } from './ModelCatalogContext.tsx'

type AnySuiteCatalogEntry = DatasetCatalogEntry | TtsDatasetCatalogEntry

function isSttSuite(entry: AnySuiteCatalogEntry): entry is DatasetCatalogEntry {
	return 'totalDurationMs' in entry && 'mfaWordAlignedSamples' in entry
}

function getMerToneClass(pct: number | null | undefined): string {
	if (pct === null || pct === undefined) return 'text-basalt-muted-foreground'
	if (pct <= 5) return 'text-emerald-600 dark:text-emerald-400'
	if (pct <= 15) return 'text-amber-600 dark:text-amber-400'
	return 'text-rose-600 dark:text-rose-400'
}

function SuiteGlyphIcon({
	glyph,
	size,
	color,
}: {
	glyph: SuiteVisualGlyph
	size: number
	color: string
}) {
	const props = {
		size,
		strokeWidth: 2,
		style: { color },
		className: 'shrink-0',
		'aria-hidden': true as const,
	}

	switch (glyph) {
		case 'flame':
			return <Flame {...props} />
		case 'target':
			return <Target {...props} />
		case 'shield':
			return <ShieldAlert {...props} />
		case 'globe':
			return <Globe {...props} />
		case 'users':
			return <Users {...props} />
		case 'building':
			return <Building2 {...props} />
		case 'mic':
			return <Mic {...props} />
		case 'radio':
			return <Radio {...props} />
		case 'landmark':
			return <Landmark {...props} />
		case 'languages':
			return <Languages {...props} />
		case 'sparkles':
			return <Sparkles {...props} />
		case 'layers':
			return <Layers {...props} />
	}
}

export function SuiteLogo({
	datasetId,
	dataset,
	size = 18,
	className = '',
}: {
	datasetId: string
	dataset?: (Pick<DatasetCatalogEntry, 'name' | 'languages'> & { nonSpeechCount?: number }) | null
	size?: number
	className?: string
}) {
	const { locale } = useI18n()
	const { datasetsById, ttsDatasetsById } = useModelCatalog()
	const resolvedDataset =
		dataset ?? datasetsById.get(datasetId) ?? ttsDatasetsById.get(datasetId) ?? null
	const identity = resolveSuiteIdentity(datasetId, resolvedDataset, locale)
	const iconSize = Math.max(11, Math.round(size * 0.62))

	return (
		<span
			data-suite-icon={identity.glyph}
			data-suite-id={datasetId}
			aria-hidden="true"
			className={`inline-flex shrink-0 items-center justify-center rounded-[6px] border ${className}`}
			style={{
				width: `${size}px`,
				height: `${size}px`,
				backgroundColor: identity.tintBg,
				borderColor: identity.borderColor,
			}}
		>
			<SuiteGlyphIcon glyph={identity.glyph} size={iconSize} color={identity.accentHex} />
		</span>
	)
}

export function SuiteLabel({
	datasetId,
	dataset,
	size = 'sm',
	showId = false,
	showCount = false,
	wrap = false,
	className = '',
}: {
	datasetId: string
	dataset?: AnySuiteCatalogEntry | null
	size?: 'sm' | 'md'
	showId?: boolean
	showCount?: boolean
	wrap?: boolean
	className?: string
}) {
	const { locale } = useI18n()
	const { datasetsById, ttsDatasetsById } = useModelCatalog()
	const resolvedDataset =
		dataset ?? datasetsById.get(datasetId) ?? ttsDatasetsById.get(datasetId) ?? null
	const identity = resolveSuiteIdentity(datasetId, resolvedDataset, locale)
	const logoSize = size === 'sm' ? 18 : 22

	return (
		<span
			className={`inline-flex min-w-0 items-center gap-1.5 ${wrap ? 'whitespace-normal text-left leading-snug' : 'whitespace-nowrap leading-none'} ${className}`}
		>
			<SuiteLogo datasetId={datasetId} dataset={resolvedDataset} size={logoSize} />
			<span className={`${wrap ? '' : 'truncate '}font-semibold leading-snug`}>
				{identity.shortName}
			</span>
			{showId ? (
				<>
					{' '}
					<span className="truncate font-mono text-basalt-xs font-normal text-basalt-muted-foreground">
						{datasetId}
					</span>
				</>
			) : null}
			{showCount && resolvedDataset ? (
				<>
					{' '}
					<span className="shrink-0 text-basalt-xs font-normal text-basalt-muted-foreground tabular-nums">
						({resolvedDataset.sampleCount})
					</span>
				</>
			) : null}
		</span>
	)
}

export function SuiteChip({
	datasetId,
	dataset,
	size = 'sm',
	showId = false,
	interactive = true,
	wrap = false,
	onClick,
	className = '',
}: {
	datasetId: string
	dataset?: AnySuiteCatalogEntry | null
	size?: 'sm' | 'md'
	showId?: boolean
	interactive?: boolean
	wrap?: boolean
	onClick?: () => void
	className?: string
}) {
	const { locale, t } = useI18n()
	const {
		datasetsById,
		ttsDatasetsById,
		suiteRowsById,
		ttsSuiteStatsById,
		onOpenSuite,
		onOpenTtsSuite,
		onBrowseSuiteCases,
	} = useModelCatalog()
	const resolvedDataset =
		dataset ?? datasetsById.get(datasetId) ?? ttsDatasetsById.get(datasetId) ?? null
	const isTtsSuite = resolvedDataset
		? !isSttSuite(resolvedDataset)
		: ttsDatasetsById.has(datasetId) || ttsSuiteStatsById.has(datasetId)
	const suiteRow = suiteRowsById.get(datasetId)
	const ttsStats = ttsSuiteStatsById.get(datasetId)
	const identity = resolveSuiteIdentity(datasetId, resolvedDataset, locale)

	const langCount = resolvedDataset ? Object.keys(resolvedDataset.languages).length : 0
	const sliceCount = resolvedDataset ? Object.keys(resolvedDataset.slices).length : 0
	const sttDataset = resolvedDataset && isSttSuite(resolvedDataset) ? resolvedDataset : null
	const mfaPct =
		sttDataset && sttDataset.sampleCount > 0
			? Math.round((sttDataset.mfaWordAlignedSamples / sttDataset.sampleCount) * 100)
			: 0
	const nonSpeechCount = sttDataset?.nonSpeechCount ?? 0
	const glossaryCount = sttDataset?.glossary?.terms.length ?? 0
	const summaryNote = sttDataset?.note?.trim() || resolvedDataset?.description?.trim() || ''
	const testedRunCount = isTtsSuite ? (ttsStats?.runCount ?? 0) : (suiteRow?.runCount ?? 0)
	const testedModelCount = isTtsSuite ? (ttsStats?.modelCount ?? 0) : (suiteRow?.modelCount ?? 0)

	const handleOpenSuite = () => {
		if (onClick) {
			onClick()
		} else if (isTtsSuite) {
			onOpenTtsSuite(datasetId)
		} else {
			onOpenSuite(datasetId)
		}
	}

	const widthConstraint = className.includes('max-w-') ? '' : 'max-w-full'

	return (
		<HoverCard openDelay={180} closeDelay={120}>
			<HoverCardTrigger asChild>
				{interactive ? (
					<button
						type="button"
						onClick={handleOpenSuite}
						className={`inline-flex min-w-0 ${widthConstraint} items-center gap-1.5 rounded-basalt-sm px-1 py-0.5 text-left transition-colors hover:bg-basalt-hover/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-basalt-primary ${className}`}
					>
						<SuiteLabel
							datasetId={datasetId}
							dataset={resolvedDataset}
							size={size}
							showId={showId}
							wrap={wrap}
						/>
					</button>
				) : (
					<span
						className={`inline-flex min-w-0 ${widthConstraint} items-center gap-1.5 ${className}`}
					>
						<SuiteLabel
							datasetId={datasetId}
							dataset={resolvedDataset}
							size={size}
							showId={showId}
							wrap={wrap}
						/>
					</span>
				)}
			</HoverCardTrigger>
			<HoverCardContent
				side="top"
				align="start"
				onClick={(e) => e.stopPropagation()}
				className="w-[340px] overflow-hidden p-0 shadow-basalt-modal"
			>
				<div className="h-[2px] w-full" style={{ background: identity.accentHex }} />

				<div className="flex items-start justify-between gap-3 border-b border-basalt-border/60 bg-basalt-muted/20 px-4 pb-3 pt-3.5">
					<div className="flex min-w-0 items-start gap-2.5">
						<div
							className="flex size-10 shrink-0 items-center justify-center rounded-basalt-lg border shadow-xs"
							style={{
								backgroundColor: identity.tintBg,
								borderColor: identity.borderColor,
							}}
						>
							<SuiteGlyphIcon glyph={identity.glyph} size={20} color={identity.accentHex} />
						</div>
						<div className="min-w-0 space-y-0.5">
							<div className="truncate text-basalt-xs font-medium text-basalt-muted-foreground">
								{identity.category}
								{resolvedDataset ? ` · v${resolvedDataset.version}` : ''}
							</div>
							<div className="truncate text-basalt-base font-semibold leading-snug tracking-tight text-basalt-foreground">
								{identity.name}
							</div>
							<div className="truncate font-mono text-basalt-xs text-basalt-muted-foreground">
								{datasetId}
							</div>
						</div>
					</div>
					<InfoBadge
						tone={testedRunCount > 0 ? 'success' : 'neutral'}
						variant="soft"
						dot={testedRunCount > 0}
						className="shrink-0"
						tooltip={
							testedRunCount > 0
								? t('suites.chip.testedTooltip', { count: testedRunCount })
								: t('suites.chip.untestedTooltip')
						}
					>
						{testedRunCount > 0 ? t('suites.badge.tested') : t('suites.badge.untested')}
					</InfoBadge>
				</div>

				<div className="space-y-3 px-4 py-3">
					{summaryNote ? (
						<p className="line-clamp-2 text-[12px] leading-relaxed text-basalt-muted-foreground">
							{summaryNote}
						</p>
					) : null}

					<div className="grid grid-cols-3 divide-x divide-basalt-border/60 rounded-basalt-md border border-basalt-border/70 bg-basalt-muted/35">
						<div className="px-2.5 py-2 text-center">
							<div className="text-basalt-sm font-semibold text-basalt-foreground tabular-nums">
								{resolvedDataset ? resolvedDataset.sampleCount : '—'}
							</div>
							<div className="mt-0.5 text-basalt-xs text-basalt-muted-foreground">
								{t('suites.metrics.cases')}
							</div>
						</div>
						<div className="px-2.5 py-2 text-center">
							<div className="text-basalt-sm font-semibold text-basalt-foreground tabular-nums">
								{sttDataset
									? formatHoursCompact(sttDataset.totalDurationMs)
									: resolvedDataset
										? sliceCount
										: '—'}
							</div>
							<div className="mt-0.5 text-basalt-xs text-basalt-muted-foreground">
								{isTtsSuite ? t('tts.runs.slicesLabel') : t('suites.metrics.audio')}
							</div>
						</div>
						<div className="px-2.5 py-2 text-center">
							{isTtsSuite ? (
								<>
									<div className="text-basalt-sm font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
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
										className={`text-basalt-sm font-semibold tabular-nums ${getMerToneClass(suiteRow?.bestNormMerPct)}`}
									>
										{suiteRow?.bestNormMerPct !== null && suiteRow?.bestNormMerPct !== undefined
											? `${suiteRow.bestNormMerPct.toFixed(2)}%`
											: '—'}
									</div>
									<div className="mt-0.5 text-basalt-xs text-basalt-muted-foreground">
										{t('suites.metrics.bestMer')}
									</div>
								</>
							)}
						</div>
					</div>

					{resolvedDataset ? (
						<div className="flex flex-wrap items-center gap-1">
							<span className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-1.5 py-0.5 text-basalt-xs font-medium text-basalt-foreground/85 tabular-nums">
								{t('suites.chip.langs', { count: langCount })}
							</span>
							<span className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-1.5 py-0.5 text-basalt-xs font-medium text-basalt-foreground/85 tabular-nums">
								{t('suites.chip.slices', { count: sliceCount })}
							</span>
							{sttDataset ? (
								<span className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-1.5 py-0.5 text-basalt-xs font-medium text-basalt-foreground/85 tabular-nums">
									{t('suites.chip.mfaPct', { pct: mfaPct })}
								</span>
							) : null}
							{nonSpeechCount > 0 ? (
								<span className="rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/60 px-1.5 py-0.5 text-basalt-xs font-medium text-rose-600 dark:text-rose-400 tabular-nums">
									{t('suites.chip.nonSpeech', { count: nonSpeechCount })}
								</span>
							) : null}
							{glossaryCount > 0 ? (
								<span className="rounded-basalt-sm border border-violet-500/35 bg-violet-500/12 px-1.5 py-0.5 text-basalt-xs font-medium text-violet-700 dark:text-violet-300 tabular-nums">
									{t('suites.chip.glossary', { count: glossaryCount })}
								</span>
							) : null}
						</div>
					) : null}
				</div>

				<div className="flex items-center justify-between border-t border-basalt-border/60 bg-basalt-muted/30 px-4 py-2">
					<span className="text-basalt-xs font-medium text-basalt-muted-foreground tabular-nums">
						{testedRunCount > 0 || suiteRow
							? t('suites.chip.summary', {
									models: testedModelCount,
									runs: testedRunCount,
								})
							: t('suites.chip.metadata')}
					</span>
					<div className="flex items-center gap-2">
						{!isTtsSuite ? (
							<Button
								type="button"
								variant="link"
								size="sm"
								onClick={() => onBrowseSuiteCases(datasetId)}
								aria-label={t('suites.chip.browseCasesAria')}
								className="!h-auto !min-h-0 gap-1 !px-1 !py-0.5 text-basalt-xs font-medium text-basalt-muted-foreground hover:text-basalt-foreground hover:no-underline [&_svg]:!size-3"
							>
								<FolderOpen />
								<span>{t('suites.metrics.cases')}</span>
							</Button>
						) : null}
						<Button
							type="button"
							variant="link"
							size="sm"
							onClick={handleOpenSuite}
							aria-label={t('suites.chip.viewDetailsAria')}
							className="group !h-auto !min-h-0 gap-1 !px-1 !py-0.5 text-basalt-xs font-medium text-basalt-primary hover:no-underline [&_svg]:!size-3"
						>
							<span>{t('suites.action.details')}</span>
							<ArrowRight className="transition-transform group-hover:translate-x-0.5" />
						</Button>
					</div>
				</div>
			</HoverCardContent>
		</HoverCard>
	)
}
