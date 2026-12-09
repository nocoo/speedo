import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@nocoo/basalt/components/hover-card'
import { ArrowRight } from '@nocoo/basalt/icons'
import { resolveModelIdentity } from '../viewmodels/model-identity.state.ts'
import { InfoBadge, MerBadge, MetricPill } from './MetricBadges.tsx'
import { useModelCatalog } from './ModelCatalogContext.tsx'
import { VendorLogo } from './VendorLogo.tsx'

export function ModelLabel({
	providerId,
	size = 'md',
	showVendor = false,
	className = '',
}: {
	providerId: string
	size?: 'sm' | 'md'
	showVendor?: boolean
	className?: string
}) {
	const { providers } = useModelCatalog()
	const identity = resolveModelIdentity(providerId, providers)
	const logoSize = size === 'sm' ? 15 : 18

	return (
		<span className={`inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap ${className}`}>
			<VendorLogo vendorId={identity.vendorId} vendorName={identity.vendorName} size={logoSize} />
			{showVendor ? (
				<span className="text-basalt-xs text-basalt-muted-foreground">{identity.vendorName}</span>
			) : null}
			<span className="truncate font-semibold">{identity.canonicalName}</span>
		</span>
	)
}

export function ModelChip({
	providerId,
	size = 'md',
	showVendor = false,
	className = '',
}: {
	providerId: string
	size?: 'sm' | 'md'
	showVendor?: boolean
	className?: string
}) {
	const { entriesById, providers, onOpenModel } = useModelCatalog()
	const entry = entriesById.get(providerId)
	const provider = entry?.provider
	const identity = resolveModelIdentity(providerId, providers)

	return (
		<HoverCard openDelay={180} closeDelay={120}>
			<HoverCardTrigger asChild>
				<button
					type="button"
					onClick={() => onOpenModel(providerId)}
					className={`inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-basalt-sm px-1 py-0.5 text-left transition-colors hover:bg-basalt-hover/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-basalt-primary ${className}`}
				>
					<ModelLabel providerId={providerId} size={size} showVendor={showVendor} />
				</button>
			</HoverCardTrigger>
			<HoverCardContent side="top" align="start" className="w-80 space-y-2.5 p-3.5">
				<div className="flex items-start justify-between gap-2">
					<div className="flex min-w-0 items-center gap-2">
						<VendorLogo vendorId={identity.vendorId} vendorName={identity.vendorName} size={24} />
						<div className="min-w-0">
							<div className="truncate text-basalt-xs font-medium text-basalt-muted-foreground">
								{identity.vendorName} · {identity.family}
							</div>
							<div className="truncate text-basalt-base font-semibold">
								{identity.canonicalName}
							</div>
						</div>
					</div>
					{provider ? (
						<InfoBadge tone={provider.configured ? 'success' : 'warning'} variant="soft" dot>
							{provider.configured ? 'Ready' : 'Setup'}
						</InfoBadge>
					) : null}
				</div>

				<div className="flex flex-wrap items-center gap-1.5">
					<Code className="text-basalt-xs">{providerId}</Code>
					<InfoBadge tone={identity.location === 'local' ? 'neutral' : 'info'} variant="outline">
						{identity.location}
					</InfoBadge>
					{provider ? (
						<MetricPill
							value={provider.pricing.unitLabel}
							tone={provider.pricing.ratePerMinUsd <= 0 ? 'success' : 'neutral'}
						/>
					) : null}
				</div>

				{provider?.description ? (
					<p className="line-clamp-2 text-basalt-xs leading-basalt-relaxed text-basalt-muted-foreground">
						{provider.description}
					</p>
				) : null}

				{provider ? (
					<div className="flex flex-wrap gap-1">
						<InfoBadge
							tone={provider.capabilities.supportsBatch ? 'success' : 'neutral'}
							variant="soft"
						>
							Batch
						</InfoBadge>
						<InfoBadge
							tone={provider.capabilities.supportsStreaming ? 'info' : 'neutral'}
							variant="soft"
						>
							Stream
						</InfoBadge>
						{provider.capabilities.supportsContextualBiasing ? (
							<InfoBadge tone="success" variant="outline">
								Hotwords
							</InfoBadge>
						) : null}
						{provider.capabilities.supportsPartials ? (
							<InfoBadge tone="info" variant="outline">
								Partials
							</InfoBadge>
						) : null}
					</div>
				) : null}

				<div className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 px-2.5 py-2 text-basalt-xs">
					<div className="flex items-center gap-1.5">
						<span className="text-basalt-muted-foreground">Avg MER</span>
						<MerBadge pct={entry?.avgNormMerPct ?? null} />
					</div>
					<div className="flex items-center gap-2 text-basalt-muted-foreground tabular-nums">
						{entry?.medianRtfx !== null && entry?.medianRtfx !== undefined ? (
							<span>{entry.medianRtfx.toFixed(1)}x</span>
						) : entry?.bestTtftP50Ms !== null && entry?.bestTtftP50Ms !== undefined ? (
							<span>TTFT {entry.bestTtftP50Ms}ms</span>
						) : null}
						<span>
							{entry ? `${entry.includedRunCount}/${entry.runCount} runs` : 'Historical model'}
						</span>
					</div>
				</div>

				<div className="flex justify-end border-t border-basalt-border/60 pt-2">
					<Button
						type="button"
						size="sm"
						variant="ghost"
						onClick={() => onOpenModel(providerId)}
						className="h-auto px-2 py-1 text-basalt-xs"
					>
						View Model Details
						<ArrowRight className="ml-1 size-3" />
					</Button>
				</div>
			</HoverCardContent>
		</HoverCard>
	)
}
