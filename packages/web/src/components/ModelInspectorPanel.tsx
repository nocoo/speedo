import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DescriptionList } from '@nocoo/basalt/components/description-list'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { SensitiveInput } from '@nocoo/basalt/components/sensitive-input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@nocoo/basalt/components/tabs'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { toast } from '@nocoo/basalt/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { Activity, Play, RefreshCw, Save, Sparkles } from '@nocoo/basalt/icons'
import {
	type DatasetCatalogEntry,
	type EvalMode,
	type ManifestSample,
	type PlaygroundSessionRecord,
	type ProviderProbeResult,
	type RedactedAppSettings,
	resolvePrimarySliceMer,
} from '@speedo/shared'
import { useEffect, useState } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import { useDatasetDetail, usePlaygroundActions } from '../services/use-speedo-hooks.ts'
import {
	formatCallStatusLabel,
	formatDiarizationModeLabel,
	formatHotwordCapacityFull,
	formatHotwordCapacityShort,
	formatKeySourceLabel,
	formatLanguageBadgeLabel,
	formatLocationLabel,
	formatModelTagLabel,
	formatSampleRates,
	getCallStatusTone,
} from '../viewmodels/badge-format.state.ts'
import {
	describeCallStatusTooltip,
	describeDiarizationTooltip,
	describeFeatureFlagTooltip,
	describeKeySourceTooltip,
	describeLanguageTooltip,
	describeLarkyKeySourceTooltip,
	describeLocationTooltip,
	describeProviderCapabilityTooltip,
	describeSampleRatesTooltip,
	describeWordTimestampsTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { formatDurationCompact } from '../viewmodels/cases.state.ts'
import { formatNormalizedErasurePct } from '../viewmodels/format-metrics.state.ts'
import { defaultModeForProvider, type ModelCatalogEntry } from '../viewmodels/models.state.ts'
import { CountPill, InfoBadge, MerBadge, MetricPill, RunBadge } from './MetricBadges.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './Select.tsx'
import { SuiteChip, SuiteLabel } from './SuiteChip.tsx'
import { VendorLogo } from './VendorLogo.tsx'

export function ModelInspectorPanel({
	entry,
	settings,
	datasets,
	probe,
	probing,
	layout = 'tabs',
	onProbe,
	onSaveIntegration,
	onSyncRoso,
	onLaunchWithModel,
	onOpenRunDetail,
	onOpenModelPage,
}: {
	entry: ModelCatalogEntry | null
	settings: RedactedAppSettings | null
	datasets: readonly DatasetCatalogEntry[]
	probe?: ProviderProbeResult
	probing: boolean
	layout?: 'tabs' | 'drawer' | 'split-integration-test'
	onProbe: (providerId: string) => void
	onSaveIntegration: (patch: {
		azureMai?: Partial<{
			baseUrl: string
			apiKey: string
			fastModel: string
			mai2Model: string
			streamingDeployment: string
		}>
		gemini?: Partial<{
			baseUrl: string
			flashModel: string
			latestModel: string
			transcribeModel: string
			transcribeLiveModel: string
			apiKey: string
		}>
		spero?: Partial<{
			baseUrl: string
			model: string
			apiKey: string
		}>
		dashscope?: Partial<{
			baseUrl: string
			model: string
			apiKey: string
		}>
		localWhisper?: Partial<{ baseUrl: string; model: string }>
		localEngines?: Record<string, Partial<{ baseUrl: string; model: string }>>
	}) => Promise<void>
	onSyncRoso: () => Promise<void>
	onLaunchWithModel: (providerId: string, mode: EvalMode) => void
	onOpenRunDetail: (runId: string) => void
	onOpenModelPage?: (providerId: string) => void
}) {
	const { locale, t } = useI18n()
	const [tab, setTab] = useState<'overview' | 'integration' | 'test'>('overview')
	const [saving, setSaving] = useState(false)

	// Scoped integration form state hydrated from loaded settings
	const [azureBaseUrl, setAzureBaseUrl] = useState(settings?.azureMai.baseUrl ?? '')
	const [azureApiKey, setAzureApiKey] = useState('')
	const [azureFastModel, setAzureFastModel] = useState(
		settings?.azureMai.fastModel ?? 'MAI-Transcribe-2.5',
	)
	const [azureMai2Model, setAzureMai2Model] = useState(
		settings?.azureMai.mai2Model ?? 'MAI-Transcribe-2',
	)
	const [azureStreamDeploy, setAzureStreamDeploy] = useState(
		settings?.azureMai.streamingDeployment ?? 'mai-transcribe-2-streaming',
	)

	const [geminiUrl, setGeminiUrl] = useState(
		settings?.gemini.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta',
	)
	const [geminiFlashModel, setGeminiFlashModel] = useState(
		settings?.gemini.flashModel ?? 'gemini-2.5-flash',
	)
	const [geminiLatestModel, setGeminiLatestModel] = useState(
		settings?.gemini.latestModel ?? 'gemini-3.8-flash',
	)
	const [geminiTranscribeModel, setGeminiTranscribeModel] = useState(
		settings?.gemini.transcribeModel ?? 'gemini-transcribe-1',
	)
	const [geminiTranscribeLiveModel, setGeminiTranscribeLiveModel] = useState(
		settings?.gemini.transcribeLiveModel ?? 'gemini-transcribe-live-1',
	)
	const [geminiApiKey, setGeminiApiKey] = useState('')

	const [speroUrl, setSperoUrl] = useState(settings?.spero?.baseUrl ?? 'https://api.spero.audio/v1')
	const [speroModel, setSperoModel] = useState(settings?.spero?.model ?? 'odesa-1-pro')
	const [speroApiKey, setSperoApiKey] = useState('')

	const [dashscopeUrl, setDashscopeUrl] = useState(
		settings?.dashscope?.baseUrl ?? 'https://dashscope.aliyuncs.com/api/v1',
	)
	const [dashscopeModel, setDashscopeModel] = useState(
		settings?.dashscope?.model ?? 'fun-asr-realtime',
	)
	const [dashscopeApiKey, setDashscopeApiKey] = useState('')

	const [whisperUrl, setWhisperUrl] = useState(
		settings?.localWhisper.baseUrl ?? 'http://127.0.0.1:37070/v1',
	)
	const [whisperModel, setWhisperModel] = useState(
		settings?.localWhisper.model ?? 'whisper-large-v3-turbo',
	)
	const [localEngineUrl, setLocalEngineUrl] = useState('')
	const [localEngineModel, setLocalEngineModel] = useState('')

	// Quick in-place test transcribe state
	const [testSuiteId, setTestSuiteId] = useState<string>(datasets[0]?.datasetId ?? 'smoke-v1.0')
	const [suiteCases, setSuiteCases] = useState<ManifestSample[]>([])
	const [testCaseId, setTestCaseId] = useState<string>('')
	const [testMode, setTestMode] = useState<EvalMode>(
		entry ? defaultModeForProvider(entry.provider) : 'batch',
	)
	const [testHotwords, setTestHotwords] = useState('')
	const [runningQuickTest, setRunningQuickTest] = useState(false)
	const [quickTestResult, setQuickTestResult] = useState<PlaygroundSessionRecord | null>(null)

	useEffect(() => {
		if (!settings) return
		setAzureBaseUrl(settings.azureMai.baseUrl)
		setAzureApiKey('')
		setAzureFastModel(settings.azureMai.fastModel)
		setAzureMai2Model(settings.azureMai.mai2Model)
		setAzureStreamDeploy(settings.azureMai.streamingDeployment)
		setGeminiUrl(settings.gemini.baseUrl)
		setGeminiFlashModel(settings.gemini.flashModel)
		setGeminiLatestModel(settings.gemini.latestModel)
		setGeminiTranscribeModel(settings.gemini.transcribeModel)
		setGeminiTranscribeLiveModel(settings.gemini.transcribeLiveModel)
		setGeminiApiKey('')
		if (settings.spero) {
			setSperoUrl(settings.spero.baseUrl)
			setSperoModel(settings.spero.model)
		}
		setSperoApiKey('')
		if (settings.dashscope) {
			setDashscopeUrl(settings.dashscope.baseUrl)
			setDashscopeModel(settings.dashscope.model)
		}
		setDashscopeApiKey('')
		setWhisperUrl(settings.localWhisper.baseUrl)
		setWhisperModel(settings.localWhisper.model)
	}, [settings])

	useEffect(() => {
		if (!entry) return
		setTestMode(defaultModeForProvider(entry.provider))
		setQuickTestResult(null)
	}, [entry])

	useEffect(() => {
		if (!entry || entry.provider.integration.configGroup !== 'localEngine') return
		const pid = entry.provider.providerId
		const configuredEngine = settings?.localEngines?.[pid]
		const fallbackUrl = entry.provider.integration.endpointSummary.replace(
			/\/audio\/transcriptions$/,
			'',
		)
		setLocalEngineUrl(configuredEngine?.baseUrl ?? fallbackUrl)
		setLocalEngineModel(configuredEngine?.model ?? entry.provider.modelName)
	}, [entry, settings])

	const { detail: testSuiteDetail } = useDatasetDetail(testSuiteId)
	const { runCase } = usePlaygroundActions()

	useEffect(() => {
		if (!testSuiteDetail) {
			setSuiteCases([])
			setTestCaseId('')
			return
		}
		setSuiteCases(testSuiteDetail.samples)
		const firstSpeech =
			testSuiteDetail.samples.find((s) => !s.groundTruth.isNonSpeechFixture) ??
			testSuiteDetail.samples[0]
		setTestCaseId(firstSpeech?.sampleId ?? '')
	}, [testSuiteDetail])

	if (!entry) {
		return (
			<LayerCard>
				<LayerCard.Empty title={t('models.inspector.emptySelect')} />
			</LayerCard>
		)
	}

	const { provider } = entry
	const { integration, pricing, capabilities } = provider

	const handleSaveConfig = async () => {
		setSaving(true)
		try {
			if (integration.configGroup === 'azureMai') {
				await onSaveIntegration({
					azureMai: {
						baseUrl: azureBaseUrl,
						...(azureApiKey.trim() ? { apiKey: azureApiKey.trim() } : {}),
						fastModel: azureFastModel,
						mai2Model: azureMai2Model,
						streamingDeployment: azureStreamDeploy,
					},
				})
				setAzureApiKey('')
			} else if (integration.configGroup === 'gemini') {
				await onSaveIntegration({
					gemini: {
						baseUrl: geminiUrl,
						flashModel: geminiFlashModel,
						latestModel: geminiLatestModel,
						transcribeModel: geminiTranscribeModel,
						transcribeLiveModel: geminiTranscribeLiveModel,
						...(geminiApiKey.trim() ? { apiKey: geminiApiKey.trim() } : {}),
					},
				})
			} else if (integration.configGroup === 'spero') {
				await onSaveIntegration({
					spero: {
						baseUrl: speroUrl,
						model: speroModel,
						...(speroApiKey.trim() ? { apiKey: speroApiKey.trim() } : {}),
					},
				})
			} else if (integration.configGroup === 'dashscope') {
				await onSaveIntegration({
					dashscope: {
						baseUrl: dashscopeUrl,
						model: dashscopeModel,
						...(dashscopeApiKey.trim() ? { apiKey: dashscopeApiKey.trim() } : {}),
					},
				})
				setDashscopeApiKey('')
			} else if (integration.configGroup === 'localWhisper') {
				await onSaveIntegration({
					localWhisper: {
						baseUrl: whisperUrl,
						model: whisperModel,
					},
				})
			} else if (integration.configGroup === 'localEngine') {
				await onSaveIntegration({
					localEngines: {
						[provider.providerId]: {
							baseUrl: localEngineUrl,
							model: localEngineModel,
						},
					},
				})
			}
		} finally {
			setSaving(false)
		}
	}

	const handleQuickTranscribe = async () => {
		if (!testSuiteId || !testCaseId) {
			toast.danger(t('models.inspector.toast.selectSuiteAndCase'))
			return
		}
		setRunningQuickTest(true)
		try {
			const hotwords = testHotwords
				.split(',')
				.map((x) => x.trim())
				.filter(Boolean)
			const res = await runCase({
				datasetId: testSuiteId,
				sampleId: testCaseId,
				targets: [{ providerId: provider.providerId, mode: testMode }],
				hotwords,
				title: t('models.inspector.quickTestTitle', { providerId: provider.providerId }),
			})
			setQuickTestResult(res.session)
			toast.success(t('models.inspector.toast.quickComplete', { providerId: provider.providerId }))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setRunningQuickTest(false)
		}
	}

	const quickOutput = quickTestResult?.outputs[0] ?? null

	const integrationBody = (
		<div className="space-y-4">
			<DescriptionList columns={2}>
				<DescriptionList.Item term={t('models.inspector.desc.vendor')}>
					{integration.vendorName}
				</DescriptionList.Item>
				<DescriptionList.Item term={t('models.inspector.desc.protocol')}>
					{integration.protocol}
				</DescriptionList.Item>
				<DescriptionList.Item term={t('models.inspector.desc.authMethod')}>
					{integration.authMethod}
				</DescriptionList.Item>
				<DescriptionList.Item term={t('models.inspector.desc.adapterKind')}>
					<Code className="text-basalt-xs">{provider.adapterKind}</Code>
				</DescriptionList.Item>
				<DescriptionList.Item term={t('models.inspector.desc.modelVersion')}>
					<Code className="text-basalt-xs">{provider.modelVersion}</Code>
				</DescriptionList.Item>
				<DescriptionList.Item term={t('models.inspector.desc.endpoint')}>
					<Code className="block max-w-full truncate text-basalt-xs">
						{integration.endpointSummary}
					</Code>
				</DescriptionList.Item>
			</DescriptionList>

			<div className="space-y-3 border-t border-basalt-border/60 pt-3">
				{integration.configGroup === 'azureMai' ? (
					<>
						<Field label={t('models.inspector.form.larkyBaseUrl')}>
							<Input
								value={azureBaseUrl}
								onChange={(e) => setAzureBaseUrl(e.target.value)}
								placeholder="https://larky.example.com/mai"
							/>
						</Field>
						<Field
							label={
								<span className="inline-flex items-center gap-2">
									<span>{t('models.inspector.form.larkyApiKey')}</span>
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
											: t('models.inspector.form.notSet')}
									</InfoBadge>
								</span>
							}
						>
							<SensitiveInput
								value={azureApiKey}
								onChange={(e) => setAzureApiKey(e.target.value)}
								revealLabel={t('models.inspector.form.revealLarkyKey')}
								hideLabel={t('models.inspector.form.hideLarkyKey')}
								passwordManagerIgnore
								placeholder={
									settings?.azureMai.hasApiKey
										? t('models.inspector.form.larkyKeyPlaceholderSet', {
												masked: settings.azureMai.apiKeyMasked,
											})
										: t('models.inspector.form.larkyKeyPlaceholderUnset')
								}
							/>
						</Field>
						{provider.providerId === 'azure-mai-2.5' ? (
							<Field label={t('models.inspector.form.mai25Model')}>
								<Input value={azureFastModel} onChange={(e) => setAzureFastModel(e.target.value)} />
							</Field>
						) : provider.providerId === 'azure-mai-2' ? (
							<Field label={t('models.inspector.form.mai2Model')}>
								<Input value={azureMai2Model} onChange={(e) => setAzureMai2Model(e.target.value)} />
							</Field>
						) : (
							<Field label={t('models.inspector.form.maiStreamDeploy')}>
								<Input
									value={azureStreamDeploy}
									onChange={(e) => setAzureStreamDeploy(e.target.value)}
								/>
							</Field>
						)}
						<div className="flex flex-wrap items-center gap-2 pt-1">
							<Button type="button" disabled={saving} onClick={handleSaveConfig}>
								<Save className="mr-1.5 size-3.5" />
								{saving ? t('models.inspector.form.saving') : t('models.inspector.form.saveConfig')}
							</Button>
							<Button type="button" variant="outline" onClick={onSyncRoso}>
								<RefreshCw className="mr-1.5 size-3.5" />
								{t('models.catalog.actions.syncRoso')}
							</Button>
						</div>
					</>
				) : integration.configGroup === 'gemini' ? (
					<>
						<Field label={t('models.inspector.form.geminiBaseUrl')}>
							<Input value={geminiUrl} onChange={(e) => setGeminiUrl(e.target.value)} />
						</Field>
						{provider.providerId === 'gemini-2.5-flash' ? (
							<Field label={t('models.inspector.form.geminiFlashModel')}>
								<Input
									value={geminiFlashModel}
									onChange={(e) => setGeminiFlashModel(e.target.value)}
								/>
							</Field>
						) : provider.providerId === 'gemini-transcribe-1' ? (
							<Field label={t('models.inspector.form.geminiTranscribeModel')}>
								<Input
									value={geminiTranscribeModel}
									onChange={(e) => setGeminiTranscribeModel(e.target.value)}
								/>
							</Field>
						) : provider.providerId === 'gemini-transcribe-live-1' ? (
							<Field label={t('models.inspector.form.geminiTranscribeLiveModel')}>
								<Input
									value={geminiTranscribeLiveModel}
									onChange={(e) => setGeminiTranscribeLiveModel(e.target.value)}
								/>
							</Field>
						) : (
							<Field label={t('models.inspector.form.geminiLatestModel')}>
								<Input
									value={geminiLatestModel}
									onChange={(e) => setGeminiLatestModel(e.target.value)}
								/>
							</Field>
						)}
						<Field
							label={
								<span className="inline-flex items-center gap-2">
									<span>{t('models.inspector.form.geminiApiKey')}</span>
									<InfoBadge
										tone={settings?.gemini.hasApiKey ? 'success' : 'neutral'}
										variant="soft"
										dot
										tooltip={describeKeySourceTooltip(
											settings?.gemini.keySource,
											Boolean(settings?.gemini.hasApiKey),
											locale,
										)}
									>
										{settings?.gemini.hasApiKey
											? t('models.inspector.form.sourcePrefix', {
													source: formatKeySourceLabel(settings.gemini.keySource, locale),
												})
											: t('models.inspector.form.notSet')}
									</InfoBadge>
								</span>
							}
						>
							<Input
								type="password"
								value={geminiApiKey}
								onChange={(e) => setGeminiApiKey(e.target.value)}
								placeholder={
									settings?.gemini.hasApiKey
										? t('models.inspector.form.keyPlaceholderSet', {
												source: settings.gemini.keySource,
											})
										: t('models.inspector.form.geminiKeyPlaceholderUnset')
								}
							/>
						</Field>
						<div className="pt-1">
							<Button type="button" disabled={saving} onClick={handleSaveConfig}>
								<Save className="mr-1.5 size-3.5" />
								{saving ? t('models.inspector.form.saving') : t('models.inspector.form.saveConfig')}
							</Button>
						</div>
					</>
				) : integration.configGroup === 'spero' ? (
					<>
						<Field label={t('models.inspector.form.speroBaseUrl')}>
							<Input value={speroUrl} onChange={(e) => setSperoUrl(e.target.value)} />
						</Field>
						<Field label={t('models.inspector.form.speroModel')}>
							<Input value={speroModel} onChange={(e) => setSperoModel(e.target.value)} />
						</Field>
						<Field
							label={
								<span className="inline-flex items-center gap-2">
									<span>{t('models.inspector.form.speroApiKey')}</span>
									<InfoBadge
										tone={settings?.spero?.hasApiKey ? 'success' : 'neutral'}
										variant="soft"
										dot
									>
										{settings?.spero?.hasApiKey
											? t('models.inspector.form.sourcePrefix', {
													source: settings.spero.keySource,
												})
											: t('models.inspector.form.notSet')}
									</InfoBadge>
								</span>
							}
						>
							<Input
								type="password"
								value={speroApiKey}
								onChange={(e) => setSperoApiKey(e.target.value)}
								placeholder={
									settings?.spero?.hasApiKey
										? t('models.inspector.form.keyPlaceholderSet', {
												source: settings.spero.keySource,
											})
										: t('models.inspector.form.speroKeyPlaceholderUnset')
								}
							/>
						</Field>
						<div className="pt-1">
							<Button type="button" disabled={saving} onClick={handleSaveConfig}>
								<Save className="mr-1.5 size-3.5" />
								{saving ? t('models.inspector.form.saving') : t('models.inspector.form.saveConfig')}
							</Button>
						</div>
					</>
				) : integration.configGroup === 'dashscope' ? (
					<>
						<Field label={t('models.inspector.form.dashscopeBaseUrl')}>
							<Input value={dashscopeUrl} onChange={(e) => setDashscopeUrl(e.target.value)} />
						</Field>
						<Field label={t('models.inspector.form.dashscopeModel')}>
							<Input value={dashscopeModel} onChange={(e) => setDashscopeModel(e.target.value)} />
						</Field>
						<Field
							label={
								<span className="inline-flex items-center gap-2">
									<span>{t('models.inspector.form.dashscopeApiKey')}</span>
									<InfoBadge
										tone={settings?.dashscope?.hasApiKey ? 'success' : 'neutral'}
										variant="soft"
										dot
									>
										{settings?.dashscope?.hasApiKey
											? t('models.inspector.form.sourcePrefix', {
													source: settings.dashscope.keySource,
												})
											: t('models.inspector.form.notSet')}
									</InfoBadge>
								</span>
							}
						>
							<Input
								type="password"
								value={dashscopeApiKey}
								onChange={(e) => setDashscopeApiKey(e.target.value)}
								placeholder={
									settings?.dashscope?.hasApiKey
										? t('models.inspector.form.keyPlaceholderSet', {
												source: settings.dashscope.keySource,
											})
										: t('models.inspector.form.dashscopeKeyPlaceholderUnset')
								}
							/>
						</Field>
						<div className="pt-1">
							<Button type="button" disabled={saving} onClick={handleSaveConfig}>
								<Save className="mr-1.5 size-3.5" />
								{saving ? t('models.inspector.form.saving') : t('models.inspector.form.saveConfig')}
							</Button>
						</div>
					</>
				) : integration.configGroup === 'localWhisper' ? (
					<>
						<Field label={t('models.inspector.form.localWhisperUrl')}>
							<Input value={whisperUrl} onChange={(e) => setWhisperUrl(e.target.value)} />
						</Field>
						<Field label={t('models.inspector.form.localWhisperModel')}>
							<Input value={whisperModel} onChange={(e) => setWhisperModel(e.target.value)} />
						</Field>
						<div className="pt-1">
							<Button type="button" disabled={saving} onClick={handleSaveConfig}>
								<Save className="mr-1.5 size-3.5" />
								{saving ? t('models.inspector.form.saving') : t('models.inspector.form.saveConfig')}
							</Button>
						</div>
					</>
				) : integration.configGroup === 'localEngine' ? (
					<>
						<Field label={t('models.inspector.form.endpointBaseUrl')}>
							<Input
								value={localEngineUrl}
								onChange={(e) => setLocalEngineUrl(e.target.value)}
								placeholder="http://127.0.0.1:37070/v1"
							/>
						</Field>
						<Field label={t('models.inspector.form.modelAlias')}>
							<Input
								value={localEngineModel}
								onChange={(e) => setLocalEngineModel(e.target.value)}
								placeholder={provider.modelName}
							/>
						</Field>
						<div className="pt-1">
							<Button type="button" disabled={saving} onClick={handleSaveConfig}>
								<Save className="mr-1.5 size-3.5" />
								{saving ? t('models.inspector.form.saving') : t('models.inspector.form.saveConfig')}
							</Button>
						</div>
					</>
				) : (
					<div className="rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3 text-basalt-sm text-basalt-muted-foreground">
						{t('models.inspector.form.inProcessHint')}
					</div>
				)}
			</div>
		</div>
	)

	const testBody = (
		<div className="space-y-4">
			<div className="space-y-2.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3">
				<div className="flex items-center justify-between gap-2">
					<div>
						<div className="text-basalt-md font-semibold">{t('models.inspector.probe.title')}</div>
						<div className="text-basalt-xs text-basalt-muted-foreground">
							{t('models.inspector.probe.description')}
						</div>
					</div>
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={probing}
						onClick={() => onProbe(provider.providerId)}
					>
						<Activity className="mr-1.5 size-3.5" />
						{probing
							? t('models.catalog.actions.testing')
							: t('models.inspector.probe.testConnection')}
					</Button>
				</div>
				{probe ? (
					<InfoBadge
						tone={probe.ok ? 'success' : 'danger'}
						variant="soft"
						dot
						className="tabular-nums"
					>
						{probe.ok
							? `${t('models.catalog.status.ok', { ms: Math.round(probe.latencyMs) })} · ${probe.detail}`
							: probe.detail}
					</InfoBadge>
				) : null}
			</div>

			<div className="space-y-3 border-t border-basalt-border/60 pt-3">
				<div className="text-basalt-md font-semibold">{t('models.inspector.test.title')}</div>
				<div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
					<Field label={t('models.inspector.test.suite')}>
						<Select value={testSuiteId} onValueChange={setTestSuiteId}>
							<SelectTrigger className="[&>span]:truncate">
								<SelectValue placeholder={t('models.inspector.test.suite')} />
							</SelectTrigger>
							<SelectContent>
								{datasets.map((d) => (
									<SelectItem key={d.datasetId} value={d.datasetId}>
										<SuiteLabel datasetId={d.datasetId} dataset={d} size="sm" showId showCount />
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</Field>
					<Field label={t('models.inspector.test.case')}>
						<Select value={testCaseId} onValueChange={setTestCaseId}>
							<SelectTrigger className="[&>span]:truncate">
								<SelectValue placeholder={t('models.inspector.test.selectCase')} />
							</SelectTrigger>
							<SelectContent>
								{suiteCases.map((s) => (
									<SelectItem key={s.sampleId} value={s.sampleId}>
										{s.sampleId} · {s.groundTruth.language} (
										{formatDurationCompact(s.audio.durationMs)})
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</Field>
				</div>

				{capabilities.supportsBatch && capabilities.supportsStreaming ? (
					<Field label={t('models.inspector.test.track')}>
						<ToggleGroup
							type="single"
							value={testMode}
							onValueChange={(v) => {
								if (v === 'batch' || v === 'streaming') setTestMode(v)
							}}
						>
							<ToggleGroupItem value="batch">Batch</ToggleGroupItem>
							<ToggleGroupItem value="streaming">Streaming</ToggleGroupItem>
						</ToggleGroup>
					</Field>
				) : null}

				{capabilities.supportsContextualBiasing ? (
					<Field
						label={t('models.inspector.test.vocabLabel', {
							limit: capabilities.hotwordLimitLabel ?? t('models.inspector.test.vocabSupported'),
						})}
						required={false}
					>
						<Input
							value={testHotwords}
							onChange={(e) => setTestHotwords(e.target.value)}
							placeholder={t('models.inspector.test.vocabPlaceholder', {
								limit:
									capabilities.hotwordLimitLabel ?? t('models.inspector.test.vocabContextBias'),
							})}
						/>
					</Field>
				) : null}

				<Button
					type="button"
					className="w-full"
					disabled={runningQuickTest || !testCaseId}
					onClick={handleQuickTranscribe}
				>
					<Sparkles className="mr-1.5 size-4" />
					{runningQuickTest
						? t('models.inspector.test.running')
						: t('models.inspector.test.runQuick')}
				</Button>

				{quickTestResult && quickOutput ? (
					<div className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex flex-wrap items-center gap-1.5">
								<InfoBadge
									tone={getCallStatusTone(quickOutput.callStatus)}
									variant="soft"
									dot
									tooltip={describeCallStatusTooltip(quickOutput.callStatus, locale)}
								>
									{formatCallStatusLabel(quickOutput.callStatus, locale)}
								</InfoBadge>
								<MerBadge rate={quickOutput.normErrorRate} prefix="Rule" />
								<MetricPill value={`${Math.round(quickOutput.wallElapsedMs)}ms`} />
								{quickOutput.ttftMs !== null ? (
									<MetricPill
										label="TTFT"
										value={`${Math.round(quickOutput.ttftMs)}ms`}
										tone="info"
									/>
								) : null}
								{quickOutput.neCount !== null ? (
									<MetricPill
										label="NE"
										value={formatNormalizedErasurePct(quickOutput.neCount)}
										tone={quickOutput.neCount > 0.5 ? 'warning' : 'neutral'}
									/>
								) : null}
							</div>
						</div>
						{quickTestResult.refFormatted ? (
							<div className="text-basalt-xs text-basalt-muted-foreground">
								{t('models.inspector.test.refPrefix', { text: quickTestResult.refFormatted })}
							</div>
						) : null}
						<div className="text-basalt-md font-medium">
							{quickOutput.errorMessage
								? t('models.inspector.test.errPrefix', { msg: quickOutput.errorMessage })
								: quickOutput.text || t('models.inspector.test.emptyOutput')}
						</div>
					</div>
				) : null}
			</div>
		</div>
	)

	if (layout === 'split-integration-test') {
		return (
			<div className="grid grid-cols-1 items-start gap-basalt-layout lg:grid-cols-2">
				<LayerCard>
					<LayerCard.Header divided>
						<LayerCard.Title>{t('models.inspector.split.endpointCredentials')}</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body>{integrationBody}</LayerCard.Body>
				</LayerCard>
				<LayerCard>
					<LayerCard.Header divided>
						<LayerCard.Title>{t('models.inspector.split.liveProbeTest')}</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body>{testBody}</LayerCard.Body>
				</LayerCard>
			</div>
		)
	}

	const tabsContent = (
		<Tabs value={tab} onValueChange={(v) => setTab(v as 'overview' | 'integration' | 'test')}>
			<TabsList>
				<TabsTrigger value="overview">{t('models.inspector.tabs.overview')}</TabsTrigger>
				<TabsTrigger value="integration">{t('models.inspector.tabs.integration')}</TabsTrigger>
				<TabsTrigger value="test">{t('models.inspector.tabs.test')}</TabsTrigger>
			</TabsList>

			<TabsContent value="overview" className="space-y-4 pt-3">
				<p className="text-basalt-md leading-basalt-relaxed text-basalt-muted-foreground">
					{provider.description}
				</p>

				<div className="rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3 space-y-1.5">
					<div className="flex items-center justify-between gap-2">
						<span className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
							{t('models.inspector.overview.refPricing')}
						</span>
						<InfoBadge
							tone={pricing.ratePerHourUsd <= 0 ? 'success' : 'info'}
							variant="soft"
							className="tabular-nums"
						>
							{pricing.unitLabel}
						</InfoBadge>
					</div>
					<div className="text-basalt-sm text-basalt-muted-foreground">
						{t('models.inspector.overview.billingPrefix')}{' '}
						<span className="font-medium text-basalt-foreground">{pricing.billingModel}</span> ·{' '}
						{pricing.notes}
					</div>
				</div>

				<div className="space-y-2">
					<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
						{t('models.inspector.overview.capabilities')}
					</div>
					<div className="flex flex-wrap gap-1.5">
						<InfoBadge
							tone={capabilities.supportsBatch ? 'success' : 'neutral'}
							variant="soft"
							tooltip={describeProviderCapabilityTooltip(
								'batch',
								capabilities.supportsBatch,
								undefined,
								locale,
							)}
						>
							{t('models.inspector.overview.capBatch', {
								yn: capabilities.supportsBatch
									? t('models.inspector.overview.yes')
									: t('models.inspector.overview.no'),
							})}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.supportsStreaming ? 'info' : 'neutral'}
							variant="soft"
							tooltip={describeProviderCapabilityTooltip(
								'streaming',
								capabilities.supportsStreaming,
								undefined,
								locale,
							)}
						>
							{t('models.inspector.overview.capStreaming', {
								yn: capabilities.supportsStreaming
									? t('models.inspector.overview.yes')
									: t('models.inspector.overview.no'),
							})}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.supportsPartials ? 'info' : 'neutral'}
							variant="soft"
							tooltip={describeProviderCapabilityTooltip(
								'partials',
								capabilities.supportsPartials,
								undefined,
								locale,
							)}
						>
							{t('models.inspector.overview.capPartials', {
								yn: capabilities.supportsPartials
									? t('models.inspector.overview.yes')
									: t('models.inspector.overview.no'),
							})}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.supportsContextualBiasing ? 'success' : 'neutral'}
							variant="soft"
							tooltip={describeProviderCapabilityTooltip(
								'hotwords',
								capabilities.supportsContextualBiasing,
								capabilities,
								locale,
							)}
						>
							{formatHotwordCapacityShort(capabilities, locale)}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.supportsDiarization ? 'info' : 'neutral'}
							variant="soft"
							tooltip={describeDiarizationTooltip(capabilities, locale)}
						>
							{t('models.inspector.overview.capDiarization', {
								mode: formatDiarizationModeLabel(capabilities, locale),
							})}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.supportsWordTimestamps ? 'success' : 'neutral'}
							variant="outline"
							tooltip={describeWordTimestampsTooltip(capabilities, locale)}
						>
							{t('models.inspector.overview.capWordTimestamps', {
								yn: capabilities.supportsWordTimestamps
									? t('models.inspector.overview.yes')
									: t('models.inspector.overview.no'),
							})}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.outputsFormattedText ? 'success' : 'neutral'}
							variant="outline"
						>
							{t('models.inspector.overview.capItnPunct', {
								yn: capabilities.outputsFormattedText
									? t('models.inspector.overview.yes')
									: t('models.inspector.overview.no'),
							})}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.supportedSampleRates.includes(8000) ? 'info' : 'neutral'}
							variant="outline"
							tooltip={describeSampleRatesTooltip(capabilities.supportedSampleRates, locale)}
						>
							{formatSampleRates(capabilities.supportedSampleRates)}
						</InfoBadge>
						{capabilities.supportsCodeSwitching ? (
							<InfoBadge
								tone="neutral"
								variant="outline"
								tooltip={describeFeatureFlagTooltip('codeSwitching', locale)}
							>
								{t('models.catalog.card.codeSwitchPill')}
							</InfoBadge>
						) : null}
						{capabilities.supportsCleanMode ? (
							<InfoBadge
								tone="neutral"
								variant="outline"
								tooltip={describeFeatureFlagTooltip('cleanMode', locale)}
							>
								{t('models.catalog.card.cleanPill')}
							</InfoBadge>
						) : null}
						{capabilities.itnToggleable ? (
							<InfoBadge
								tone="info"
								variant="outline"
								tooltip={describeFeatureFlagTooltip('itnToggleable', locale)}
							>
								ITN Toggle
							</InfoBadge>
						) : null}
					</div>
					<div className="text-basalt-xs text-basalt-muted-foreground">
						{t('models.inspector.overview.vocabulary')}{' '}
						<span className="font-medium text-basalt-foreground">
							{formatHotwordCapacityFull(capabilities, locale)}
						</span>
					</div>
				</div>

				<div className="space-y-2 border-t border-basalt-border/60 pt-3">
					<div className="flex items-center justify-between">
						<span className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
							{t('models.inspector.overview.observedBenchmarks')}
						</span>
						<CountPill count={t('models.catalog.card.runsCount', { count: entry.runCount })} />
					</div>
					{entry.runCount > 0 ? (
						<div className="space-y-2.5">
							<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
								<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-2">
									<div className="text-basalt-xs text-basalt-muted-foreground">
										{t('models.inspector.overview.bestUnifiedMer')}
									</div>
									<div className="mt-1">
										<MerBadge pct={entry.bestNormMerPct} />
									</div>
								</div>
								<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-2">
									<div className="text-basalt-xs text-basalt-muted-foreground">
										{t('models.inspector.overview.avgUnifiedMer')}
									</div>
									<div className="mt-1">
										<MerBadge pct={entry.avgNormMerPct} />
									</div>
								</div>
								<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-2">
									<div className="text-basalt-xs text-basalt-muted-foreground">
										{capabilities.supportsStreaming
											? t('models.inspector.overview.bestTtftP50')
											: t('models.inspector.overview.medianRtfx')}
									</div>
									<div className="mt-1 text-basalt-md font-semibold tabular-nums">
										{capabilities.supportsStreaming
											? entry.bestTtftP50Ms !== null
												? `${entry.bestTtftP50Ms}ms`
												: '—'
											: entry.medianRtfx !== null
												? `${entry.medianRtfx.toFixed(1)}x`
												: '—'}
									</div>
								</div>
								<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-2">
									<div className="text-basalt-xs text-basalt-muted-foreground">
										{t('models.inspector.overview.redlinePass')}
									</div>
									<div className="mt-1 text-basalt-md font-semibold tabular-nums">
										{entry.redlinePassRatePct !== null ? `${entry.redlinePassRatePct}%` : '—'}
									</div>
								</div>
							</div>

							<div className="space-y-1.5">
								{entry.recentRuns.map((r) => (
									<div
										key={r.run.runId}
										className="flex items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 px-2.5 py-1.5"
									>
										<div className="flex min-w-0 items-center gap-1.5">
											<RunBadge
												runId={r.run.runId}
												providerId={r.run.providerId}
												startedAt={r.run.startedAt}
												showTime
												onClick={() => onOpenRunDetail(r.run.runId)}
											/>
											<SuiteChip datasetId={r.run.datasetId} size="sm" />
										</div>
										<MerBadge
											rate={resolvePrimarySliceMer(r.overall)}
											prefix={
												r.overall?.extMetrics?.semMer !== undefined &&
												r.overall?.extMetrics?.semMer !== null
													? 'Uni'
													: 'Rule'
											}
										/>
									</div>
								))}
							</div>
						</div>
					) : (
						<div className="rounded-basalt-md border border-dashed border-basalt-border/70 p-3 text-basalt-sm text-basalt-muted-foreground">
							{t('models.inspector.overview.noRunsHint', {
								runEval: t('models.catalog.actions.runEval'),
								test: t('models.inspector.tabs.test'),
							})}
						</div>
					)}
				</div>

				<div className="grid grid-cols-1 gap-3 border-t border-basalt-border/60 pt-3 sm:grid-cols-2">
					<div className="space-y-1.5">
						<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
							{t('models.inspector.overview.languages', {
								count: provider.supportedLanguages.length,
							})}
						</div>
						<div className="flex flex-wrap gap-1">
							{provider.supportedLanguages.map((lang) => (
								<InfoBadge
									key={lang}
									tone="neutral"
									variant="outline"
									tooltip={describeLanguageTooltip(lang, lang === 'none', locale)}
								>
									{formatLanguageBadgeLabel(lang, lang === 'none', locale)}
								</InfoBadge>
							))}
						</div>
					</div>
					<div className="space-y-1.5">
						<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
							{t('models.inspector.overview.tags')}
						</div>
						<div className="flex flex-wrap gap-1">
							{provider.tags.map((tag) => (
								<TagBadge key={tag} name={formatModelTagLabel(tag)} size="sm" />
							))}
						</div>
					</div>
				</div>
			</TabsContent>

			<TabsContent value="integration" className="pt-3">
				{integrationBody}
			</TabsContent>

			<TabsContent value="test" className="pt-3">
				{testBody}
			</TabsContent>
		</Tabs>
	)

	if (layout === 'drawer') {
		return tabsContent
	}

	return (
		<LayerCard>
			<LayerCard.Header divided>
				<div className="min-w-0 space-y-1">
					<div className="flex flex-wrap items-center gap-1.5">
						<VendorLogo
							vendorId={integration.vendorId}
							vendorName={integration.vendorName}
							size={16}
						/>
						<span className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
							{integration.vendorName} · {integration.family}
						</span>
					</div>
					<LayerCard.Title className="truncate">{provider.displayName}</LayerCard.Title>
					<div className="flex flex-wrap items-center gap-1.5 pt-0.5">
						<Code className="text-basalt-xs">{provider.providerId}</Code>
						<InfoBadge
							tone={provider.location === 'local' ? 'neutral' : 'info'}
							variant="outline"
							tooltip={describeLocationTooltip(provider.location, locale)}
						>
							{formatLocationLabel(provider.location, locale)}
						</InfoBadge>
						<InfoBadge
							tone={provider.configured ? 'success' : 'warning'}
							variant="soft"
							dot
							tooltip={provider.statusNote}
						>
							{provider.configured
								? t('models.catalog.status.ready')
								: t('models.catalog.status.needsSetup')}
						</InfoBadge>
					</div>
				</div>
				<div className="flex shrink-0 items-center gap-1.5">
					{onOpenModelPage ? (
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => onOpenModelPage(provider.providerId)}
						>
							{t('models.catalog.actions.fullPage')}
						</Button>
					) : null}
					<Button
						type="button"
						size="sm"
						onClick={() => onLaunchWithModel(provider.providerId, defaultModeForProvider(provider))}
					>
						<Play className="mr-1.5 size-3.5" />
						{t('models.catalog.actions.runEval')}
					</Button>
				</div>
			</LayerCard.Header>

			<LayerCard.Body className="space-y-4">{tabsContent}</LayerCard.Body>
		</LayerCard>
	)
}
