import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { Empty } from '@nocoo/basalt/components/empty'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { Switch } from '@nocoo/basalt/components/switch'
import { toast } from '@nocoo/basalt/components/toast'
import { CheckCircle2, RefreshCw, XCircle } from '@nocoo/basalt/icons'
import type { TtsProviderDescriptor } from '@speedo/shared'
import { useId, useMemo, useState } from 'react'

import { CountPill, InfoBadge } from '../components/MetricBadges.tsx'
import { ModelLabel } from '../components/ModelChip.tsx'
import { SearchInput } from '../components/SearchInput.tsx'
import { VendorLogo } from '../components/VendorLogo.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import { useTtsProviderProbe, useTtsVoices } from '../services/use-tts-hooks.ts'
import {
	formatLanguageBadgeLabel,
	formatLocationLabel,
	formatModelTagLabel,
} from '../viewmodels/badge-format.state.ts'
import {
	computeTtsVoiceFacets,
	defaultTtsVoiceFilter,
	filterTtsVoices,
	mergeTtsVoiceCatalog,
	summarizeTtsProviders,
} from '../viewmodels/tts-models.state.ts'

export function TtsModelsView({
	providers,
	onTestVoiceInPlayground,
	onLaunchWithProvider,
}: {
	providers: readonly TtsProviderDescriptor[]
	onTestVoiceInPlayground: (providerId: string, voiceId: string) => void
	onLaunchWithProvider: (providerId: string, voiceId: string) => void
}) {
	const techToggleId = useId()
	const { locale, t } = useI18n()
	const { probingId, results: probeResults, probe } = useTtsProviderProbe()
	const { voicesByProvider, loadingProviderId, loadVoices } = useTtsVoices()
	const [filter, setFilter] = useState(defaultTtsVoiceFilter)
	const [showTechnical, setShowTechnical] = useState(false)

	const allVoices = useMemo(
		() => mergeTtsVoiceCatalog(providers, voicesByProvider),
		[providers, voicesByProvider],
	)
	const facets = useMemo(() => computeTtsVoiceFacets(allVoices), [allVoices])
	const filteredVoices = useMemo(() => filterTtsVoices(allVoices, filter), [allVoices, filter])
	const summary = useMemo(() => summarizeTtsProviders(providers, allVoices), [providers, allVoices])

	const handleProbe = async (providerId: string) => {
		try {
			const res = await probe(providerId)
			if (res.ok) {
				toast.success(
					t('tts.models.probeOkToast', {
						provider: providerId,
						ms: Math.round(res.latencyMs ?? 0),
					}),
				)
			} else {
				toast.warning(res.detail)
			}
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const handleLoadVoices = async (providerId: string) => {
		try {
			const list = await loadVoices(providerId)
			toast.success(t('tts.models.voicesLoadedToast', { count: list.length }))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	return (
		<div className="space-y-basalt-layout-lg">
			<WorkspacePageHeader title={t('nav.tts.models')} description={t('tts.models.subtitle')} />

			<StatGrid columns={4}>
				<StatCard label={t('tts.models.stat.providers')} value={summary.totalProviders} />
				<StatCard label={t('tts.models.stat.configured')} value={summary.configuredProviders} />
				<StatCard
					label={t('tts.models.stat.localCloud')}
					value={`${summary.localProviders} / ${summary.cloudProviders}`}
				/>
				<StatCard label={t('tts.models.stat.voices')} value={summary.totalVoices} />
			</StatGrid>

			<div className="grid grid-cols-1 gap-basalt-layout md:grid-cols-2 xl:grid-cols-3">
				{providers.map((p) => {
					const probeRes = probeResults[p.providerId]
					const firstVoice = (voicesByProvider[p.providerId] ?? p.voices)[0]?.voiceId ?? ''
					return (
						<LayerCard key={p.providerId} className="flex flex-col justify-between">
							<LayerCard.Header divided>
								<div className="flex min-w-0 items-center gap-2.5">
									<VendorLogo
										vendorId={p.integration.vendorId}
										vendorName={p.integration.vendorName}
										size={22}
									/>
									<div className="min-w-0">
										<div className="truncate font-semibold text-basalt-foreground">
											{p.displayName}
										</div>
										<div className="truncate font-basalt-mono text-basalt-xs text-basalt-muted-foreground">
											{p.providerId}
										</div>
									</div>
								</div>
								<InfoBadge tone={p.location === 'local' ? 'success' : 'info'} variant="soft">
									{formatLocationLabel(p.location, locale)}
								</InfoBadge>
							</LayerCard.Header>
							<LayerCard.Body className="flex flex-1 flex-col justify-between gap-3">
								<div className="space-y-2">
									<p className="text-xs text-basalt-muted-foreground">{p.description}</p>
									<div className="flex flex-wrap gap-1">
										{p.capabilities.supportsSync ? (
											<Badge tone="neutral" variant="soft" className="text-[11px]">
												Sync
											</Badge>
										) : null}
										{p.capabilities.supportsAsyncLongform ? (
											<Badge tone="neutral" variant="soft" className="text-[11px]">
												Longform
											</Badge>
										) : null}
										{p.capabilities.supportsMultiSpeaker ? (
											<Badge tone="info" variant="soft" className="text-[11px]">
												2P
											</Badge>
										) : null}
										{p.capabilities.supportsVoiceCloning ? (
											<Badge tone="info" variant="soft" className="text-[11px]">
												Clone
											</Badge>
										) : null}
										{p.capabilities.nativeSampleRates.map((sr) => (
											<Badge key={sr} tone="neutral" variant="outline" className="text-[10px]">
												{(sr / 1000).toFixed(1).replace(/\.0$/, '')}kHz
											</Badge>
										))}
									</div>
									<div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
										<InfoBadge
											tone={p.configured ? 'success' : 'warning'}
											variant="soft"
											dot
											className="max-w-full truncate"
										>
											{p.statusNote}
										</InfoBadge>
										<span className="font-basalt-mono text-basalt-muted-foreground">
											{p.pricing.notes}
										</span>
									</div>
									{probeRes ? (
										<div className="flex items-center gap-1.5 text-xs">
											{probeRes.ok ? (
												<CheckCircle2 className="size-3.5 text-basalt-success" />
											) : (
												<XCircle className="size-3.5 text-basalt-danger" />
											)}
											<span className="truncate text-basalt-muted-foreground">
												{probeRes.detail}
												{probeRes.latencyMs !== undefined
													? ` (${Math.round(probeRes.latencyMs)}ms)`
													: ''}
											</span>
										</div>
									) : null}
								</div>

								<div className="flex flex-wrap items-center gap-2 border-t border-basalt-border/60 pt-2.5">
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={probingId === p.providerId}
										onClick={() => void handleProbe(p.providerId)}
									>
										{probingId === p.providerId ? (
											<RefreshCw className="size-3 animate-spin" />
										) : null}
										{t('tts.models.probeBtn')}
									</Button>
									<Button
										type="button"
										variant="ghost"
										size="sm"
										disabled={loadingProviderId === p.providerId}
										onClick={() => void handleLoadVoices(p.providerId)}
									>
										{t('tts.models.refreshVoicesBtn')}
									</Button>
									{firstVoice ? (
										<Button
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => onLaunchWithProvider(p.providerId, firstVoice)}
										>
											{t('tts.models.evalBtn')}
										</Button>
									) : null}
								</div>
							</LayerCard.Body>
						</LayerCard>
					)
				})}
			</div>

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex items-center gap-2">
						<span className="font-semibold text-basalt-foreground">
							{t('tts.models.voiceGalleryTitle')}
						</span>
						<CountPill count={filteredVoices.length} />
					</div>
					<div className="flex flex-wrap items-center gap-3">
						<div className="flex items-center gap-2 text-xs text-basalt-muted-foreground">
							<Switch
								id={techToggleId}
								size="sm"
								checked={showTechnical}
								onCheckedChange={setShowTechnical}
								aria-label={t('tts.models.technicalInfoToggle')}
							/>
							<label htmlFor={techToggleId} className="cursor-pointer">
								{t('tts.models.technicalInfoToggle')}
							</label>
						</div>
						<SearchInput
							value={filter.search}
							onValueChange={(search) => setFilter((prev) => ({ ...prev, search }))}
							placeholder={t('search.placeholder')}
							className="w-56"
						/>
					</div>
				</LayerCard.Header>
				<LayerCard.Body className="space-y-4">
					<div className="space-y-2">
						<div className="flex flex-wrap items-center gap-1.5">
							<Button
								type="button"
								size="sm"
								variant={filter.providerId === 'all' ? 'default' : 'outline'}
								onClick={() => setFilter((prev) => ({ ...prev, providerId: 'all' }))}
							>
								{t('tts.filter.allProviders')} ({allVoices.length})
							</Button>
							{facets.providers.map((fp) => (
								<Button
									key={fp.id}
									type="button"
									size="sm"
									variant={filter.providerId === fp.id ? 'default' : 'outline'}
									onClick={() => setFilter((prev) => ({ ...prev, providerId: fp.id }))}
								>
									<ModelLabel providerId={fp.id} size="sm" />
									<span className="tabular-nums opacity-80">({fp.count})</span>
								</Button>
							))}
						</div>

						<div className="flex flex-wrap items-center gap-1.5">
							<Button
								type="button"
								size="sm"
								variant={filter.gender === 'all' ? 'default' : 'ghost'}
								onClick={() => setFilter((prev) => ({ ...prev, gender: 'all' }))}
							>
								{t('tts.filter.allGenders')}
							</Button>
							{facets.genders.map((fg) => (
								<Button
									key={fg.id}
									type="button"
									size="sm"
									variant={filter.gender === fg.id ? 'default' : 'ghost'}
									onClick={() =>
										setFilter((prev) => ({
											...prev,
											gender: fg.id as typeof prev.gender,
										}))
									}
								>
									{formatModelTagLabel(fg.id)} ({fg.count})
								</Button>
							))}
							{facets.traits.slice(0, 8).map((ft) => (
								<Button
									key={`trait_${ft.id}`}
									type="button"
									size="sm"
									variant={filter.trait === ft.id ? 'default' : 'outline'}
									onClick={() =>
										setFilter((prev) => ({
											...prev,
											trait: prev.trait === ft.id ? 'all' : ft.id,
										}))
									}
								>
									#{ft.id} ({ft.count})
								</Button>
							))}
						</div>
					</div>

					{filteredVoices.length === 0 ? (
						<Empty title={t('tts.models.emptyVoices')} size="sm" />
					) : (
						<div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
							{filteredVoices.map((voice) => (
								<div
									key={`${voice.providerId}::${voice.voiceId}`}
									className="flex flex-col justify-between gap-2.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5"
								>
									<div className="space-y-1.5">
										<div className="flex items-center justify-between gap-2">
											<span className="truncate font-medium text-basalt-foreground">
												{voice.displayName}
											</span>
											<InfoBadge tone={voice.isCloned ? 'info' : 'neutral'} variant="soft">
												{formatModelTagLabel(voice.gender ?? 'neutral')}
											</InfoBadge>
										</div>
										<div className="text-xs text-basalt-muted-foreground">
											<ModelLabel providerId={voice.providerId} size="sm" />
										</div>
										<div className="flex flex-wrap gap-1">
											{voice.languages.map((lang) => (
												<Badge key={lang} tone="info" variant="soft" className="text-[10px]">
													{formatLanguageBadgeLabel(lang, false, locale)}
												</Badge>
											))}
											{voice.traits.map((trait) => (
												<Badge key={trait} tone="neutral" variant="outline" className="text-[10px]">
													{formatModelTagLabel(trait)}
												</Badge>
											))}
										</div>
										{showTechnical ? (
											<div className="mt-1 space-y-0.5 rounded-basalt-sm bg-basalt-muted/30 p-2 font-basalt-mono text-[11px] text-basalt-muted-foreground">
												<div>id: {voice.voiceId}</div>
												{voice.sha256 ? <div>sha256: {voice.sha256.slice(0, 12)}…</div> : null}
											</div>
										) : null}
									</div>
									<div className="flex justify-end">
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() => onTestVoiceInPlayground(voice.providerId, voice.voiceId)}
										>
											{t('tts.models.testInPlayground')}
										</Button>
									</div>
								</div>
							))}
						</div>
					)}
				</LayerCard.Body>
			</LayerCard>
		</div>
	)
}
