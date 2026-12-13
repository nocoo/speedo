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
import { useDatasetDetail, usePlaygroundActions } from '../services/use-speedo-hooks.ts'
import {
	formatCallStatusLabel,
	formatHotwordCapacityFull,
	formatHotwordCapacityShort,
	formatKeySourceLabel,
	formatLanguageBadgeLabel,
	formatLocationLabel,
	formatModelTagLabel,
	getCallStatusTone,
} from '../viewmodels/badge-format.state.ts'
import {
	describeCallStatusTooltip,
	describeKeySourceTooltip,
	describeLanguageTooltip,
	describeLarkyKeySourceTooltip,
	describeLocationTooltip,
	describeProviderCapabilityTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { formatDurationCompact } from '../viewmodels/cases.state.ts'
import { formatNormalizedErasurePct } from '../viewmodels/format-metrics.state.ts'
import { type ModelCatalogEntry, defaultModeForProvider } from '../viewmodels/models.state.ts'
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
		localWhisper?: Partial<{ baseUrl: string; model: string }>
		localEngines?: Record<string, Partial<{ baseUrl: string; model: string }>>
	}) => Promise<void>
	onSyncRoso: () => Promise<void>
	onLaunchWithModel: (providerId: string, mode: EvalMode) => void
	onOpenRunDetail: (runId: string) => void
	onOpenModelPage?: (providerId: string) => void
}) {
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

	const [whisperUrl, setWhisperUrl] = useState(
		settings?.localWhisper.baseUrl ?? 'http://127.0.0.1:18080/v1',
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
				<LayerCard.Empty title="Select a model to inspect details, integration, and testing" />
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
			toast.danger('Select a Suite and Case to run a test transcription')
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
				title: `Model Test · ${provider.providerId}`,
			})
			setQuickTestResult(res.session)
			toast.success(`Completed quick transcribe on ${provider.providerId}`)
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
				<DescriptionList.Item term="Vendor">{integration.vendorName}</DescriptionList.Item>
				<DescriptionList.Item term="Protocol">{integration.protocol}</DescriptionList.Item>
				<DescriptionList.Item term="Auth Method">{integration.authMethod}</DescriptionList.Item>
				<DescriptionList.Item term="Adapter Kind">
					<Code className="text-basalt-xs">{provider.adapterKind}</Code>
				</DescriptionList.Item>
				<DescriptionList.Item term="Model Version">
					<Code className="text-basalt-xs">{provider.modelVersion}</Code>
				</DescriptionList.Item>
				<DescriptionList.Item term="Endpoint">
					<Code className="block max-w-full truncate text-basalt-xs">
						{integration.endpointSummary}
					</Code>
				</DescriptionList.Item>
			</DescriptionList>

			<div className="space-y-3 border-t border-basalt-border/60 pt-3">
				{integration.configGroup === 'azureMai' ? (
					<>
						<Field label="Larky MAI Gateway Base URL">
							<Input
								value={azureBaseUrl}
								onChange={(e) => setAzureBaseUrl(e.target.value)}
								placeholder="https://larky.example.com/mai"
							/>
						</Field>
						<Field
							label={
								<span className="inline-flex items-center gap-2">
									<span>Larky API Key</span>
									<InfoBadge
										tone={settings?.azureMai.hasApiKey ? 'success' : 'neutral'}
										variant="soft"
										dot
										tooltip={describeLarkyKeySourceTooltip(
											settings?.azureMai.keySource,
											Boolean(settings?.azureMai.hasApiKey),
											settings?.azureMai.apiKeyMasked,
										)}
									>
										{settings?.azureMai.hasApiKey
											? `${formatKeySourceLabel(settings.azureMai.keySource)} · ${settings.azureMai.apiKeyMasked}`
											: 'Not Set'}
									</InfoBadge>
								</span>
							}
						>
							<SensitiveInput
								value={azureApiKey}
								onChange={(e) => setAzureApiKey(e.target.value)}
								revealLabel="Show Larky API key"
								hideLabel="Hide Larky API key"
								passwordManagerIgnore
								placeholder={
									settings?.azureMai.hasApiKey
										? `Configured (${settings.azureMai.apiKeyMasked}, leave blank to keep)`
										: 'lky_... (or auto from ~/.config/larky/keys/speedo.env)'
								}
							/>
						</Field>
						{provider.providerId === 'azure-mai-2.5' ? (
							<Field label="MAI 2.5 Batch Model">
								<Input value={azureFastModel} onChange={(e) => setAzureFastModel(e.target.value)} />
							</Field>
						) : provider.providerId === 'azure-mai-2' ? (
							<Field label="MAI 2 Batch Model">
								<Input value={azureMai2Model} onChange={(e) => setAzureMai2Model(e.target.value)} />
							</Field>
						) : (
							<Field label="MAI Streaming Deployment">
								<Input
									value={azureStreamDeploy}
									onChange={(e) => setAzureStreamDeploy(e.target.value)}
								/>
							</Field>
						)}
						<div className="flex flex-wrap items-center gap-2 pt-1">
							<Button type="button" disabled={saving} onClick={handleSaveConfig}>
								<Save className="mr-1.5 size-3.5" />
								{saving ? 'Saving...' : 'Save Config'}
							</Button>
							<Button type="button" variant="outline" onClick={onSyncRoso}>
								<RefreshCw className="mr-1.5 size-3.5" />
								Sync Roso
							</Button>
						</div>
					</>
				) : integration.configGroup === 'gemini' ? (
					<>
						<Field label="Gemini Base URL">
							<Input value={geminiUrl} onChange={(e) => setGeminiUrl(e.target.value)} />
						</Field>
						{provider.providerId === 'gemini-2.5-flash' ? (
							<Field label="Gemini 2.5 Flash Model">
								<Input
									value={geminiFlashModel}
									onChange={(e) => setGeminiFlashModel(e.target.value)}
								/>
							</Field>
						) : provider.providerId === 'gemini-transcribe-1' ? (
							<Field label="Gemini Transcribe 1 Model">
								<Input
									value={geminiTranscribeModel}
									onChange={(e) => setGeminiTranscribeModel(e.target.value)}
								/>
							</Field>
						) : provider.providerId === 'gemini-transcribe-live-1' ? (
							<Field label="Gemini Transcribe Live 1 Model">
								<Input
									value={geminiTranscribeLiveModel}
									onChange={(e) => setGeminiTranscribeLiveModel(e.target.value)}
								/>
							</Field>
						) : (
							<Field label="Gemini 3.8 Flash Model">
								<Input
									value={geminiLatestModel}
									onChange={(e) => setGeminiLatestModel(e.target.value)}
								/>
							</Field>
						)}
						<Field
							label={
								<span className="inline-flex items-center gap-2">
									<span>Gemini API Key</span>
									<InfoBadge
										tone={settings?.gemini.hasApiKey ? 'success' : 'neutral'}
										variant="soft"
										dot
										tooltip={describeKeySourceTooltip(
											settings?.gemini.keySource,
											Boolean(settings?.gemini.hasApiKey),
										)}
									>
										{settings?.gemini.hasApiKey
											? `Source: ${formatKeySourceLabel(settings.gemini.keySource)}`
											: 'Not Set'}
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
										? `Using ${settings.gemini.keySource} key (leave blank to keep)`
										: 'AIza... (or auto from ~/.config/magpie/providers.json)'
								}
							/>
						</Field>
						<div className="pt-1">
							<Button type="button" disabled={saving} onClick={handleSaveConfig}>
								<Save className="mr-1.5 size-3.5" />
								{saving ? 'Saving...' : 'Save Config'}
							</Button>
						</div>
					</>
				) : integration.configGroup === 'spero' ? (
					<>
						<Field label="Spero Base URL">
							<Input value={speroUrl} onChange={(e) => setSperoUrl(e.target.value)} />
						</Field>
						<Field label="Spero Model">
							<Input value={speroModel} onChange={(e) => setSperoModel(e.target.value)} />
						</Field>
						<Field
							label={
								<span className="inline-flex items-center gap-2">
									<span>Spero API Key</span>
									<InfoBadge
										tone={settings?.spero?.hasApiKey ? 'success' : 'neutral'}
										variant="soft"
										dot
									>
										{settings?.spero?.hasApiKey ? `Source: ${settings.spero.keySource}` : 'Not Set'}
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
										? `Using ${settings.spero.keySource} key (leave blank to keep)`
										: 'sp_live_... (or set SPERO_API_KEY env var)'
								}
							/>
						</Field>
						<div className="pt-1">
							<Button type="button" disabled={saving} onClick={handleSaveConfig}>
								<Save className="mr-1.5 size-3.5" />
								{saving ? 'Saving...' : 'Save Config'}
							</Button>
						</div>
					</>
				) : integration.configGroup === 'localWhisper' ? (
					<>
						<Field label="Local Whisper HTTP Base URL">
							<Input value={whisperUrl} onChange={(e) => setWhisperUrl(e.target.value)} />
						</Field>
						<Field label="Local Whisper Model">
							<Input value={whisperModel} onChange={(e) => setWhisperModel(e.target.value)} />
						</Field>
						<div className="pt-1">
							<Button type="button" disabled={saving} onClick={handleSaveConfig}>
								<Save className="mr-1.5 size-3.5" />
								{saving ? 'Saving...' : 'Save Config'}
							</Button>
						</div>
					</>
				) : integration.configGroup === 'localEngine' ? (
					<>
						<Field label="Endpoint Base URL">
							<Input
								value={localEngineUrl}
								onChange={(e) => setLocalEngineUrl(e.target.value)}
								placeholder="http://127.0.0.1:18081/v1"
							/>
						</Field>
						<Field label="Model Alias / HF Repo">
							<Input
								value={localEngineModel}
								onChange={(e) => setLocalEngineModel(e.target.value)}
								placeholder={provider.modelName}
							/>
						</Field>
						<div className="pt-1">
							<Button type="button" disabled={saving} onClick={handleSaveConfig}>
								<Save className="mr-1.5 size-3.5" />
								{saving ? 'Saving...' : 'Save Config'}
							</Button>
						</div>
					</>
				) : (
					<div className="rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3 text-basalt-sm text-basalt-muted-foreground">
						This in-process adapter requires no external credentials or endpoint configuration.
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
						<div className="text-basalt-md font-semibold">Connectivity Probe</div>
						<div className="text-basalt-xs text-basalt-muted-foreground">
							Verify token acquisition, endpoint reachability, or WebSocket handshake.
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
						{probing ? 'Testing...' : 'Test Connection'}
					</Button>
				</div>
				{probe ? (
					<InfoBadge
						tone={probe.ok ? 'success' : 'danger'}
						variant="soft"
						dot
						className="tabular-nums"
					>
						{probe.ok ? `OK (${Math.round(probe.latencyMs)}ms) · ${probe.detail}` : probe.detail}
					</InfoBadge>
				) : null}
			</div>

			<div className="space-y-3 border-t border-basalt-border/60 pt-3">
				<div className="text-basalt-md font-semibold">In-Place Audio Transcription Test</div>
				<div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
					<Field label="Suite">
						<Select value={testSuiteId} onValueChange={setTestSuiteId}>
							<SelectTrigger className="[&>span]:truncate">
								<SelectValue placeholder="Suite" />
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
					<Field label="Case">
						<Select value={testCaseId} onValueChange={setTestCaseId}>
							<SelectTrigger className="[&>span]:truncate">
								<SelectValue placeholder="Select case" />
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
					<Field label="Track">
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
						label={`Vocabulary / Hotwords (${capabilities.hotwordLimitLabel ?? 'Supported'})`}
						required={false}
					>
						<Input
							value={testHotwords}
							onChange={(e) => setTestHotwords(e.target.value)}
							placeholder={`Optional comma-separated terms (${capabilities.hotwordLimitLabel ?? 'context bias'})`}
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
					{runningQuickTest ? 'Running Transcription...' : 'Run Quick Transcribe'}
				</Button>

				{quickTestResult && quickOutput ? (
					<div className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex flex-wrap items-center gap-1.5">
								<InfoBadge
									tone={getCallStatusTone(quickOutput.callStatus)}
									variant="soft"
									dot
									tooltip={describeCallStatusTooltip(quickOutput.callStatus)}
								>
									{formatCallStatusLabel(quickOutput.callStatus)}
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
								Ref: {quickTestResult.refFormatted}
							</div>
						) : null}
						<div className="text-basalt-md font-medium">
							{quickOutput.errorMessage
								? `ERR: ${quickOutput.errorMessage}`
								: quickOutput.text || '(empty)'}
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
						<LayerCard.Title>Endpoint & Credentials</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body>{integrationBody}</LayerCard.Body>
				</LayerCard>
				<LayerCard>
					<LayerCard.Header divided>
						<LayerCard.Title>Live Probe & Audio Test</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body>{testBody}</LayerCard.Body>
				</LayerCard>
			</div>
		)
	}

	const tabsContent = (
		<Tabs value={tab} onValueChange={(v) => setTab(v as 'overview' | 'integration' | 'test')}>
			<TabsList>
				<TabsTrigger value="overview">Overview</TabsTrigger>
				<TabsTrigger value="integration">Integration</TabsTrigger>
				<TabsTrigger value="test">Test</TabsTrigger>
			</TabsList>

			<TabsContent value="overview" className="space-y-4 pt-3">
				<p className="text-basalt-md leading-basalt-relaxed text-basalt-muted-foreground">
					{provider.description}
				</p>

				<div className="rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3 space-y-1.5">
					<div className="flex items-center justify-between gap-2">
						<span className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
							Reference Pricing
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
						Billing:{' '}
						<span className="font-medium text-basalt-foreground">{pricing.billingModel}</span> ·{' '}
						{pricing.notes}
					</div>
				</div>

				<div className="space-y-2">
					<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
						Capabilities
					</div>
					<div className="flex flex-wrap gap-1.5">
						<InfoBadge
							tone={capabilities.supportsBatch ? 'success' : 'neutral'}
							variant="soft"
							tooltip={describeProviderCapabilityTooltip('batch', capabilities.supportsBatch)}
						>
							Batch {capabilities.supportsBatch ? 'Yes' : 'No'}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.supportsStreaming ? 'info' : 'neutral'}
							variant="soft"
							tooltip={describeProviderCapabilityTooltip(
								'streaming',
								capabilities.supportsStreaming,
							)}
						>
							Streaming {capabilities.supportsStreaming ? 'Yes' : 'No'}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.supportsPartials ? 'info' : 'neutral'}
							variant="soft"
							tooltip={describeProviderCapabilityTooltip('partials', capabilities.supportsPartials)}
						>
							Partials {capabilities.supportsPartials ? 'Yes' : 'No'}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.supportsContextualBiasing ? 'success' : 'neutral'}
							variant="soft"
							tooltip={describeProviderCapabilityTooltip(
								'hotwords',
								capabilities.supportsContextualBiasing,
								capabilities,
							)}
						>
							{formatHotwordCapacityShort(capabilities)}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.supportsWordTimestamps ? 'success' : 'neutral'}
							variant="outline"
						>
							Word Timestamps {capabilities.supportsWordTimestamps ? 'Yes' : 'No'}
						</InfoBadge>
						<InfoBadge
							tone={capabilities.outputsFormattedText ? 'success' : 'neutral'}
							variant="outline"
						>
							ITN / Punctuation {capabilities.outputsFormattedText ? 'Yes' : 'No'}
						</InfoBadge>
					</div>
					<div className="text-basalt-xs text-basalt-muted-foreground">
						Vocabulary:{' '}
						<span className="font-medium text-basalt-foreground">
							{formatHotwordCapacityFull(capabilities)}
						</span>
					</div>
				</div>

				<div className="space-y-2 border-t border-basalt-border/60 pt-3">
					<div className="flex items-center justify-between">
						<span className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
							Observed Benchmarks
						</span>
						<CountPill count={`${entry.runCount} runs`} />
					</div>
					{entry.runCount > 0 ? (
						<div className="space-y-2.5">
							<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
								<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-2">
									<div className="text-basalt-xs text-basalt-muted-foreground">
										Best Unified MER
									</div>
									<div className="mt-1">
										<MerBadge pct={entry.bestNormMerPct} />
									</div>
								</div>
								<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-2">
									<div className="text-basalt-xs text-basalt-muted-foreground">Avg Unified MER</div>
									<div className="mt-1">
										<MerBadge pct={entry.avgNormMerPct} />
									</div>
								</div>
								<div className="rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-2">
									<div className="text-basalt-xs text-basalt-muted-foreground">
										{capabilities.supportsStreaming ? 'Best TTFT P50' : 'Median RTFx'}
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
									<div className="text-basalt-xs text-basalt-muted-foreground">Redline Pass</div>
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
							No historical runs yet for this model. Click <strong>Run Eval</strong> or switch to{' '}
							<strong>Test</strong> to try a quick transcription.
						</div>
					)}
				</div>

				<div className="grid grid-cols-1 gap-3 border-t border-basalt-border/60 pt-3 sm:grid-cols-2">
					<div className="space-y-1.5">
						<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
							Languages ({provider.supportedLanguages.length})
						</div>
						<div className="flex flex-wrap gap-1">
							{provider.supportedLanguages.map((lang) => (
								<InfoBadge
									key={lang}
									tone="neutral"
									variant="outline"
									tooltip={describeLanguageTooltip(lang, lang === 'none')}
								>
									{formatLanguageBadgeLabel(lang, lang === 'none')}
								</InfoBadge>
							))}
						</div>
					</div>
					<div className="space-y-1.5">
						<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
							Tags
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
							tooltip={describeLocationTooltip(provider.location)}
						>
							{formatLocationLabel(provider.location)}
						</InfoBadge>
						<InfoBadge
							tone={provider.configured ? 'success' : 'warning'}
							variant="soft"
							dot
							tooltip={provider.statusNote}
						>
							{provider.configured ? 'Ready' : 'Needs Setup'}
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
							Full Page
						</Button>
					) : null}
					<Button
						type="button"
						size="sm"
						onClick={() => onLaunchWithModel(provider.providerId, defaultModeForProvider(provider))}
					>
						<Play className="mr-1.5 size-3.5" />
						Run Eval
					</Button>
				</div>
			</LayerCard.Header>

			<LayerCard.Body className="space-y-4">{tabsContent}</LayerCard.Body>
		</LayerCard>
	)
}
