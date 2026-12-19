import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DescriptionList } from '@nocoo/basalt/components/description-list'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { SensitiveInput } from '@nocoo/basalt/components/sensitive-input'
import { Switch } from '@nocoo/basalt/components/switch'
import { toast } from '@nocoo/basalt/components/toast'
import { Cpu, RefreshCw, Save, Sparkles } from '@nocoo/basalt/icons'
import type { ProviderDescriptor, ProviderProbeResult, SuiteSourceStatus } from '@speedo/shared'
import { useEffect, useState } from 'react'

import { CountPill, InfoBadge } from '../components/MetricBadges.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { SuiteSourcesPanel } from '../components/SuiteSourcesPanel.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import { useSettingsController } from '../services/use-speedo-hooks.ts'
import { formatKeySourceLabel } from '../viewmodels/badge-format.state.ts'
import {
	describeLarkyKeySourceTooltip,
	describeNormalizerTooltip,
} from '../viewmodels/badge-tooltips.state.ts'

export function SettingsView({
	providers,
	suiteSources,
	normalizerVersion,
	rescoring,
	onRescoreAll,
	onSettingsChanged,
	onOpenModels,
}: {
	providers: readonly ProviderDescriptor[]
	suiteSources?: readonly SuiteSourceStatus[]
	normalizerVersion: string
	rescoring: boolean
	onRescoreAll: () => void
	onSettingsChanged: () => void
	onOpenModels: () => void
}) {
	const { locale, t } = useI18n()
	const [larkyBaseUrl, setLarkyBaseUrl] = useState('')
	const [larkyApiKey, setLarkyApiKey] = useState('')
	const [savingLarky, setSavingLarky] = useState(false)
	const [magpieUrl, setMagpieUrl] = useState('http://127.0.0.1:3425/v1')
	const [magpieModel, setMagpieModel] = useState('group/workflow')
	const [magpieDecisionModel, setMagpieDecisionModel] = useState('google/models/gemini-decision-2')
	const [autoAnalyzeRun, setAutoAnalyzeRun] = useState(true)
	const [autoAnalyzeGroup, setAutoAnalyzeGroup] = useState(true)
	const [aiMaxConcurrency, setAiMaxConcurrency] = useState('1')
	const [magpieProbe, setMagpieProbe] = useState<ProviderProbeResult | null>(null)
	const [probingMagpie, setProbingMagpie] = useState(false)
	const [saving, setSaving] = useState(false)

	const { settings, save, syncRoso, probe } = useSettingsController((err) =>
		toast.danger(err.message),
	)

	useEffect(() => {
		if (!settings) return
		setLarkyBaseUrl(settings.azureMai.baseUrl)
		setLarkyApiKey('')
		setMagpieUrl(settings.magpie.baseUrl)
		setMagpieModel(settings.magpie.model)
		setMagpieDecisionModel(settings.magpie.decisionModel || 'google/models/gemini-decision-2')
		setAutoAnalyzeRun(settings.aiAutomation.autoAnalyzeRun)
		setAutoAnalyzeGroup(settings.aiAutomation.autoAnalyzeGroup)
		setAiMaxConcurrency(String(settings.aiAutomation.maxConcurrency))
	}, [settings])

	const handleSaveLarky = async () => {
		setSavingLarky(true)
		try {
			await save({
				azureMai: {
					baseUrl: larkyBaseUrl,
					...(larkyApiKey.trim() ? { apiKey: larkyApiKey.trim() } : {}),
				},
			})
			setLarkyApiKey('')
			onSettingsChanged()
			toast.success(t('settings.toast.larkySaved'))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setSavingLarky(false)
		}
	}

	const handleProbeMagpie = async () => {
		setProbingMagpie(true)
		try {
			const res = await probe('magpie-judge')
			setMagpieProbe(res)
			if (res.ok) toast.success(t('settings.toast.magpieDetail', { detail: res.detail }))
			else toast.danger(t('settings.toast.magpieDetail', { detail: res.detail }))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setProbingMagpie(false)
		}
	}

	const handleSave = async () => {
		setSaving(true)
		try {
			await save({
				magpie: { baseUrl: magpieUrl, model: magpieModel, decisionModel: magpieDecisionModel },
				aiAutomation: {
					autoAnalyzeRun,
					autoAnalyzeGroup,
					maxConcurrency: Number.parseInt(aiMaxConcurrency, 10) || 1,
				},
			})
			onSettingsChanged()
			toast.success(t('settings.toast.saved'))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setSaving(false)
		}
	}

	const handleSyncRoso = async () => {
		try {
			const res = await syncRoso()
			setLarkyBaseUrl(res.settings.azureMai.baseUrl)
			setLarkyApiKey('')
			setMagpieUrl(res.settings.magpie.baseUrl)
			setMagpieModel(res.settings.magpie.model)
			onSettingsChanged()
			toast.success(res.synced ? t('settings.toast.rosoSynced') : t('settings.toast.rosoEmpty'))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const readyCount = providers.filter((p) => p.configured).length
	const vendorCount = new Set(providers.map((p) => p.integration.vendorId)).size

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title={t('settings.title')}
				description={t('settings.description')}
				actions={
					<div className="flex items-center gap-2">
						<Button type="button" variant="outline" onClick={handleSyncRoso}>
							<RefreshCw className="mr-1.5 size-3.5" />
							{t('settings.action.syncRoso')}
						</Button>
						<Button
							type="button"
							variant="secondary"
							disabled={probingMagpie}
							onClick={handleProbeMagpie}
						>
							{probingMagpie ? t('settings.action.testingMagpie') : t('settings.action.testMagpie')}
						</Button>
					</div>
				}
			/>

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex items-center gap-2">
						<LayerCard.Title>{t('settings.models.title')}</LayerCard.Title>
						<CountPill
							count={t('settings.models.readyCount', {
								ready: readyCount,
								total: providers.length,
							})}
							tone="info"
						/>
					</div>
					<Button type="button" size="sm" variant="outline" onClick={onOpenModels}>
						<Cpu className="mr-1.5 size-3.5" />
						{t('settings.models.openCatalog')}
					</Button>
				</LayerCard.Header>
				<LayerCard.Body className="flex flex-wrap items-center justify-between gap-3">
					<p className="text-basalt-md text-basalt-muted-foreground">
						{t('settings.models.summary', {
							models: providers.length,
							vendors: vendorCount,
						})}
					</p>
				</LayerCard.Body>
			</LayerCard>

			<SuiteSourcesPanel initialSources={suiteSources} onSourcesChanged={onSettingsChanged} />

			<LayerCard>
				<LayerCard.Header divided>
					<LayerCard.Title className="flex items-center gap-2">
						<span>{t('settings.larky.title')}</span>
						<Code className="text-basalt-sm">~/.config/larky/keys/speedo.env</Code>
					</LayerCard.Title>
					<InfoBadge
						tone={settings?.azureMai.hasApiKey ? 'success' : 'neutral'}
						variant="soft"
						dot
						tooltip={describeLarkyKeySourceTooltip(
							settings?.azureMai.keySource,
							Boolean(settings?.azureMai.hasApiKey),
							settings?.azureMai.apiKeyMasked,
							locale,
						)}
					>
						{settings?.azureMai.hasApiKey
							? `${formatKeySourceLabel(settings.azureMai.keySource, locale)} · ${settings.azureMai.apiKeyMasked}`
							: t('settings.larky.notSet')}
					</InfoBadge>
				</LayerCard.Header>
				<LayerCard.Body className="space-y-4">
					<div className="grid grid-cols-1 gap-basalt-layout md:grid-cols-2">
						<Field label={t('settings.larky.baseUrl')}>
							<Input
								value={larkyBaseUrl}
								onChange={(e) => setLarkyBaseUrl(e.target.value)}
								placeholder={t('settings.larky.baseUrlPlaceholder')}
							/>
						</Field>
						<Field label={t('settings.larky.apiKey')}>
							<SensitiveInput
								value={larkyApiKey}
								onChange={(e) => setLarkyApiKey(e.target.value)}
								revealLabel={t('settings.larky.revealKey')}
								hideLabel={t('settings.larky.hideKey')}
								passwordManagerIgnore
								placeholder={
									settings?.azureMai.hasApiKey
										? t('settings.larky.keyConfiguredPlaceholder', {
												masked: settings.azureMai.apiKeyMasked ?? '',
											})
										: t('settings.larky.keyEmptyPlaceholder')
								}
							/>
						</Field>
					</div>
				</LayerCard.Body>
				<LayerCard.Footer>
					<Button type="button" disabled={savingLarky} onClick={handleSaveLarky}>
						<Save className="mr-1.5 size-3.5" />
						{savingLarky ? t('settings.action.saving') : t('settings.larky.save')}
					</Button>
				</LayerCard.Footer>
			</LayerCard>

			<LayerCard>
				<LayerCard.Header divided>
					<LayerCard.Title className="flex items-center gap-2">
						<span>{t('settings.magpie.title')}</span>
						<Code className="text-basalt-sm">~/.speedo/app.sqlite</Code>
					</LayerCard.Title>
					{magpieProbe ? (
						<InfoBadge
							tone={magpieProbe.ok ? 'success' : 'danger'}
							variant="soft"
							dot
							className="tabular-nums"
							tooltip={t('settings.magpie.probeTooltip')}
						>
							{t('settings.magpie.probeBadge', {
								detail: magpieProbe.detail,
								ms: magpieProbe.latencyMs,
							})}
						</InfoBadge>
					) : null}
				</LayerCard.Header>
				<LayerCard.Body className="space-y-4">
					<div className="grid grid-cols-1 gap-basalt-layout md:grid-cols-3">
						<Field label={t('settings.magpie.baseUrl')}>
							<Input value={magpieUrl} onChange={(e) => setMagpieUrl(e.target.value)} />
						</Field>
						<Field label={t('settings.magpie.model')}>
							<Input value={magpieModel} onChange={(e) => setMagpieModel(e.target.value)} />
						</Field>
						<Field label={t('settings.magpie.decisionModel')}>
							<Input
								value={magpieDecisionModel}
								onChange={(e) => setMagpieDecisionModel(e.target.value)}
							/>
						</Field>
					</div>
					<div className="rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5">
						<div className="mb-3 flex items-center gap-2 text-basalt-sm font-medium text-basalt-foreground">
							<Sparkles className="size-3.5 text-basalt-primary" />
							<span>{t('settings.magpie.queueTitle')}</span>
						</div>
						<div className="grid grid-cols-1 gap-4 md:grid-cols-3">
							<div className="flex items-center justify-between gap-3 rounded-basalt-sm border border-basalt-border/50 px-3 py-2">
								<div className="space-y-0.5">
									<div className="text-basalt-sm font-medium">
										{t('settings.magpie.autoRunTitle')}
									</div>
									<div className="text-basalt-xs text-basalt-muted-foreground">
										{t('settings.magpie.autoRunDesc')}
									</div>
								</div>
								<Switch checked={autoAnalyzeRun} onCheckedChange={setAutoAnalyzeRun} />
							</div>
							<div className="flex items-center justify-between gap-3 rounded-basalt-sm border border-basalt-border/50 px-3 py-2">
								<div className="space-y-0.5">
									<div className="text-basalt-sm font-medium">
										{t('settings.magpie.autoGroupTitle')}
									</div>
									<div className="text-basalt-xs text-basalt-muted-foreground">
										{t('settings.magpie.autoGroupDesc')}
									</div>
								</div>
								<Switch checked={autoAnalyzeGroup} onCheckedChange={setAutoAnalyzeGroup} />
							</div>
							<Field label={t('settings.magpie.concurrency')}>
								<Select value={aiMaxConcurrency} onValueChange={setAiMaxConcurrency}>
									<SelectTrigger className="[&>span]:truncate">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="1">{t('settings.magpie.jobOne')}</SelectItem>
										<SelectItem value="2">{t('settings.magpie.jobMany', { count: 2 })}</SelectItem>
										<SelectItem value="3">{t('settings.magpie.jobMany', { count: 3 })}</SelectItem>
										<SelectItem value="4">{t('settings.magpie.jobMany', { count: 4 })}</SelectItem>
									</SelectContent>
								</Select>
							</Field>
						</div>
					</div>
				</LayerCard.Body>
				<LayerCard.Footer>
					<Button type="button" disabled={saving} onClick={handleSave}>
						<Save className="mr-1.5 size-3.5" />
						{saving ? t('settings.action.saving') : t('common.save')}
					</Button>
				</LayerCard.Footer>
			</LayerCard>

			<LayerCard>
				<LayerCard.Header divided>
					<LayerCard.Title>{t('settings.storage.title')}</LayerCard.Title>
					<div className="flex flex-wrap items-center gap-2">
						<InfoBadge
							tone="neutral"
							variant="soft"
							tooltip={describeNormalizerTooltip(normalizerVersion, locale)}
						>
							{normalizerVersion}
						</InfoBadge>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={rescoring}
							onClick={onRescoreAll}
						>
							<RefreshCw className={`mr-1.5 size-3.5 ${rescoring ? 'animate-spin' : ''}`} />
							{t('settings.action.rescoreAll')}
						</Button>
					</div>
				</LayerCard.Header>
				<LayerCard.Body>
					<DescriptionList columns={2}>
						<DescriptionList.Item term={t('settings.storage.credentialsStore')}>
							<Code className="text-basalt-xs">~/.speedo/app.sqlite (0600)</Code>
						</DescriptionList.Item>
						<DescriptionList.Item term={t('settings.storage.evalStore')}>
							<Code className="text-basalt-xs">~/.speedo/eval.sqlite (WAL)</Code>
						</DescriptionList.Item>
						<DescriptionList.Item term={t('settings.storage.builtinSuites')}>
							<Code className="text-basalt-xs">suites/ (smoke-v1.0, baseline-100-v1.0)</Code>
						</DescriptionList.Item>
						<DescriptionList.Item term={t('settings.storage.larkyFallback')}>
							{t('settings.storage.reuses')}{' '}
							<Code className="text-basalt-xs">LARKY_MAI_BASE_URL</Code> /{' '}
							<Code className="text-basalt-xs">LARKY_API_KEY</Code> {t('settings.storage.or')}{' '}
							<Code className="text-basalt-xs">~/.config/larky/keys/speedo.env</Code>
						</DescriptionList.Item>
						<DescriptionList.Item term={t('settings.storage.rosoSync')}>
							{t('settings.storage.rosoSyncDesc')}{' '}
							<Code className="text-basalt-xs">~/.roso/app.sqlite</Code>
						</DescriptionList.Item>
						<DescriptionList.Item term={t('settings.storage.geminiFallback')}>
							{t('settings.storage.reuses')} <Code className="text-basalt-xs">GEMINI_API_KEY</Code>{' '}
							{t('settings.storage.or')}{' '}
							<Code className="text-basalt-xs">~/.config/magpie/providers.json</Code>
						</DescriptionList.Item>
					</DescriptionList>
				</LayerCard.Body>
			</LayerCard>
		</div>
	)
}
