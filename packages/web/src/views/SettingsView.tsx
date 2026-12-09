import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { PageHeader } from '@nocoo/basalt/components/page-header'
import { toast } from '@nocoo/basalt/components/toast'
import { Activity, RefreshCw } from '@nocoo/basalt/icons'
import type { ProviderDescriptor, ProviderProbeResult, RedactedAppSettings } from '@speedo/shared'
import { useCallback, useEffect, useState } from 'react'
import {
	fetchSettings,
	probeProvider,
	syncFromRosoSettings,
	updateSettings,
} from '../services/api-client.ts'

export function SettingsView({
	providers,
	onSettingsChanged,
}: {
	providers: readonly ProviderDescriptor[]
	onSettingsChanged: () => void
}) {
	const [settings, setSettings] = useState<RedactedAppSettings | null>(null)
	const [host, setHost] = useState('')
	const [tenantId, setTenantId] = useState('')
	const [fastModel, setFastModel] = useState('MAI-Transcribe-2.5')
	const [mai2Model, setMai2Model] = useState('MAI-Transcribe-2')
	const [streamingDeployment, setStreamingDeployment] = useState('mai-transcribe-2-streaming')
	const [geminiUrl, setGeminiUrl] = useState('https://generativelanguage.googleapis.com/v1beta')
	const [geminiFlashModel, setGeminiFlashModel] = useState('gemini-2.5-flash')
	const [geminiLatestModel, setGeminiLatestModel] = useState('gemini-3.8-flash')
	const [geminiApiKey, setGeminiApiKey] = useState('')
	const [whisperUrl, setWhisperUrl] = useState('http://127.0.0.1:18080/v1')
	const [whisperModel, setWhisperModel] = useState('whisper-large-v3-turbo')
	const [magpieUrl, setMagpieUrl] = useState('http://127.0.0.1:3425/v1')
	const [magpieModel, setMagpieModel] = useState('group/workflow')
	const [probes, setProbes] = useState<Record<string, ProviderProbeResult>>({})
	const [probingId, setProbingId] = useState<string | null>(null)
	const [saving, setSaving] = useState(false)

	const applyLoadedSettings = useCallback((s: RedactedAppSettings) => {
		setSettings(s)
		setHost(s.azureMai.host)
		setTenantId(s.azureMai.tenantIdMasked)
		setFastModel(s.azureMai.fastModel)
		setMai2Model(s.azureMai.mai2Model)
		setStreamingDeployment(s.azureMai.streamingDeployment)
		setGeminiUrl(s.gemini.baseUrl)
		setGeminiFlashModel(s.gemini.flashModel)
		setGeminiLatestModel(s.gemini.latestModel)
		setGeminiApiKey('')
		setWhisperUrl(s.localWhisper.baseUrl)
		setWhisperModel(s.localWhisper.model)
		setMagpieUrl(s.magpie.baseUrl)
		setMagpieModel(s.magpie.model)
	}, [])

	useEffect(() => {
		fetchSettings()
			.then((res) => applyLoadedSettings(res.settings))
			.catch((err) => toast.danger(err instanceof Error ? err.message : String(err)))
	}, [applyLoadedSettings])

	const handleProbe = async (providerId: string) => {
		setProbingId(providerId)
		try {
			const res = await probeProvider(providerId)
			setProbes((prev) => ({ ...prev, [providerId]: res }))
			if (res.ok) toast.success(`${providerId}: ${res.detail}`)
			else toast.danger(`${providerId}: ${res.detail}`)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setProbingId(null)
		}
	}

	const handleSave = async () => {
		setSaving(true)
		try {
			const res = await updateSettings({
				azureMai: { host, tenantId, fastModel, mai2Model, streamingDeployment },
				gemini: {
					baseUrl: geminiUrl,
					flashModel: geminiFlashModel,
					latestModel: geminiLatestModel,
					...(geminiApiKey.trim() ? { apiKey: geminiApiKey.trim() } : {}),
				},
				localWhisper: { baseUrl: whisperUrl, model: whisperModel },
				magpie: { baseUrl: magpieUrl, model: magpieModel },
			})
			applyLoadedSettings(res.settings)
			onSettingsChanged()
			toast.success('Settings saved to data/app.sqlite (0600)')
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setSaving(false)
		}
	}

	const handleSyncRoso = async () => {
		try {
			const res = await syncFromRosoSettings()
			applyLoadedSettings(res.settings)
			onSettingsChanged()
			toast.success(
				res.synced
					? 'Imported MAI & Magpie settings from ~/.roso/app.sqlite'
					: 'No settings found in ~/.roso/app.sqlite',
			)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const columns: DataTableColumn<ProviderDescriptor>[] = [
		{
			id: 'provider',
			header: 'Provider',
			accessor: (p) => (
				<div className="space-y-1">
					<div className="text-basalt-md font-semibold">{p.displayName}</div>
					<div className="flex flex-wrap items-center gap-1.5">
						<Code className="text-basalt-xs">{p.providerId}</Code>
						<Badge tone={p.location === 'local' ? 'neutral' : 'info'} variant="outline">
							{p.location}
						</Badge>
					</div>
				</div>
			),
		},
		{
			id: 'caps',
			header: 'Capabilities',
			accessor: (p) => (
				<div className="flex flex-wrap gap-1.5">
					<Badge tone={p.capabilities.supportsBatch ? 'success' : 'neutral'} variant="soft">
						Batch {p.capabilities.supportsBatch ? 'Yes' : 'No'}
					</Badge>
					<Badge tone={p.capabilities.supportsStreaming ? 'info' : 'neutral'} variant="soft">
						Stream {p.capabilities.supportsStreaming ? 'Yes' : 'No'}
					</Badge>
					<Badge tone={p.capabilities.supportsPartials ? 'info' : 'neutral'} variant="soft">
						Partials {p.capabilities.supportsPartials ? 'Yes' : 'No'}
					</Badge>
					<Badge
						tone={p.capabilities.supportsContextualBiasing ? 'success' : 'neutral'}
						variant="soft"
					>
						Hotwords {p.capabilities.supportsContextualBiasing ? 'Yes' : 'No'}
					</Badge>
				</div>
			),
		},
		{
			id: 'status',
			header: 'Live Probe',
			accessor: (p) => {
				const pr = probes[p.providerId]
				return pr ? (
					<Badge tone={pr.ok ? 'success' : 'danger'} variant="soft" dot className="tabular-nums">
						{pr.ok ? `OK (${pr.latencyMs}ms)` : pr.detail}
					</Badge>
				) : (
					<div className="flex flex-wrap items-center gap-2">
						<Badge tone={p.configured ? 'success' : 'warning'} variant="soft" dot>
							{p.configured ? 'Configured' : 'Unconfigured'}
						</Badge>
						<span className="text-basalt-sm text-basalt-muted-foreground">{p.statusNote}</span>
					</div>
				)
			},
		},
		{
			id: 'probe',
			header: 'Test',
			sortable: false,
			accessor: (p) => (
				<Button
					type="button"
					size="sm"
					variant="outline"
					disabled={probingId === p.providerId}
					onClick={() => handleProbe(p.providerId)}
				>
					<Activity className="mr-1 size-3.5" />
					{probingId === p.providerId ? 'Testing...' : 'Test'}
				</Button>
			),
		},
	]

	return (
		<div className="space-y-basalt-layout">
			<PageHeader
				title="Settings"
				actions={
					<div className="flex items-center gap-2">
						<Button type="button" size="sm" variant="outline" onClick={handleSyncRoso}>
							<RefreshCw className="mr-1.5 size-3.5" />
							Sync Roso
						</Button>
						<Button
							type="button"
							size="sm"
							variant="secondary"
							disabled={probingId === 'magpie-judge'}
							onClick={() => handleProbe('magpie-judge')}
						>
							Test Magpie
						</Button>
					</div>
				}
			/>

			<LayerCard>
				<LayerCard.Header divided>
					<LayerCard.Title>Providers</LayerCard.Title>
					{probes['magpie-judge'] ? (
						<Badge
							tone={probes['magpie-judge'].ok ? 'success' : 'danger'}
							variant="soft"
							dot
							className="tabular-nums"
						>
							Magpie: {probes['magpie-judge'].detail} ({probes['magpie-judge'].latencyMs}ms)
						</Badge>
					) : null}
				</LayerCard.Header>
				<DataTable
					edge="attached"
					data={[...providers]}
					columns={columns}
					density="compact"
					getRowId={(p) => p.providerId}
					aria-label="Provider capabilities"
				/>
			</LayerCard>

			<LayerCard>
				<LayerCard.Header divided>
					<LayerCard.Title className="flex items-center gap-2">
						<span>Configuration</span>
						<Code className="text-basalt-sm">data/app.sqlite</Code>
					</LayerCard.Title>
				</LayerCard.Header>
				<LayerCard.Body className="grid grid-cols-1 gap-basalt-layout md:grid-cols-2">
					<Field label="Azure AI Host">
						<Input
							value={host}
							onChange={(e) => setHost(e.target.value)}
							placeholder="*.services.ai.azure.com"
						/>
					</Field>
					<Field
						label={
							<span className="inline-flex items-center gap-2">
								<span>Azure Tenant ID</span>
								{settings?.azureMai.hasTenantId ? (
									<Badge tone="success" variant="soft" dot>
										Configured
									</Badge>
								) : null}
							</span>
						}
					>
						<Input
							value={tenantId}
							onChange={(e) => setTenantId(e.target.value)}
							placeholder="Tenant GUID"
						/>
					</Field>
					<Field label="MAI 2.5 Batch Model">
						<Input value={fastModel} onChange={(e) => setFastModel(e.target.value)} />
					</Field>
					<Field label="MAI 2 Batch Model">
						<Input value={mai2Model} onChange={(e) => setMai2Model(e.target.value)} />
					</Field>
					<Field label="MAI Streaming Deployment">
						<Input
							value={streamingDeployment}
							onChange={(e) => setStreamingDeployment(e.target.value)}
						/>
					</Field>
					<Field label="Gemini Base URL">
						<Input value={geminiUrl} onChange={(e) => setGeminiUrl(e.target.value)} />
					</Field>
					<Field label="Gemini 2.5 Flash Model">
						<Input value={geminiFlashModel} onChange={(e) => setGeminiFlashModel(e.target.value)} />
					</Field>
					<Field label="Gemini 3.8 Flash Model">
						<Input
							value={geminiLatestModel}
							onChange={(e) => setGeminiLatestModel(e.target.value)}
						/>
					</Field>
					<Field
						label={
							<span className="inline-flex items-center gap-2">
								<span>Gemini API Key</span>
								<Badge tone={settings?.gemini.hasApiKey ? 'success' : 'neutral'} variant="soft" dot>
									{settings?.gemini.hasApiKey ? `Source: ${settings.gemini.keySource}` : 'Not set'}
								</Badge>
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
					<Field label="Local Whisper HTTP Base URL">
						<Input value={whisperUrl} onChange={(e) => setWhisperUrl(e.target.value)} />
					</Field>
					<Field label="Local Whisper Model">
						<Input value={whisperModel} onChange={(e) => setWhisperModel(e.target.value)} />
					</Field>
					<Field label="Magpie Judge Base URL">
						<Input value={magpieUrl} onChange={(e) => setMagpieUrl(e.target.value)} />
					</Field>
					<Field label="Magpie Judge Model">
						<Input value={magpieModel} onChange={(e) => setMagpieModel(e.target.value)} />
					</Field>
				</LayerCard.Body>
				<LayerCard.Footer>
					<Button type="button" disabled={saving} onClick={handleSave}>
						{saving ? 'Saving...' : 'Save'}
					</Button>
				</LayerCard.Footer>
			</LayerCard>
		</div>
	)
}
