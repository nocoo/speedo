import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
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
	const [streamingDeployment, setStreamingDeployment] = useState('mai-transcribe-2-streaming')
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
		setStreamingDeployment(s.azureMai.streamingDeployment)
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
				azureMai: { host, tenantId, fastModel, streamingDeployment },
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
				<div>
					<div className="text-xs font-semibold">{p.displayName}</div>
					<div className="font-mono text-[11px] text-basalt-muted-foreground">
						{p.providerId} ({p.location})
					</div>
				</div>
			),
		},
		{
			id: 'caps',
			header: 'Capabilities',
			accessor: (p) => (
				<div className="flex flex-wrap gap-1">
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
					<Badge tone={pr.ok ? 'success' : 'danger'} variant="soft">
						{pr.ok ? `OK (${pr.latencyMs}ms)` : pr.detail}
					</Badge>
				) : (
					<span className="text-xs text-basalt-muted-foreground">{p.statusNote}</span>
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
					{probingId === p.providerId ? 'Probing...' : 'Test Connection'}
				</Button>
			),
		},
	]

	return (
		<div className="space-y-6">
			<PageHeader
				title="Providers & Settings"
				description="Manage Azure AI Foundry (Entra ID zero-secret), Local Whisper HTTP, and local Magpie group/workflow Judge configuration."
				actions={
					<div className="flex items-center gap-2">
						<Button type="button" size="sm" variant="outline" onClick={handleSyncRoso}>
							<RefreshCw className="mr-1.5 size-3.5" />
							Sync from ~/.roso/app.sqlite
						</Button>
						<Button
							type="button"
							size="sm"
							variant="secondary"
							disabled={probingId === 'magpie-judge'}
							onClick={() => handleProbe('magpie-judge')}
						>
							Probe Magpie (group/workflow)
						</Button>
					</div>
				}
			/>

			<LayerCard padding="md">
				<LayerCard.Header divided>
					<LayerCard.Title>Provider Capability Matrix & Live Probes</LayerCard.Title>
				</LayerCard.Header>
				<LayerCard.Body className="pt-3">
					<DataTable
						data={[...providers]}
						columns={columns}
						density="compact"
						getRowId={(p) => p.providerId}
						aria-label="Provider capabilities"
					/>
					{probes['magpie-judge'] ? (
						<div className="mt-3">
							<Badge tone={probes['magpie-judge'].ok ? 'success' : 'danger'} variant="soft">
								Magpie Judge: {probes['magpie-judge'].detail} ({probes['magpie-judge'].latencyMs}ms)
							</Badge>
						</div>
					) : null}
				</LayerCard.Body>
			</LayerCard>

			<LayerCard padding="md">
				<LayerCard.Header divided>
					<div className="min-w-0 space-y-1">
						<LayerCard.Title>Redacted Local Config (data/app.sqlite · 0600)</LayerCard.Title>
						<LayerCard.Description>
							Tenant GUIDs and gateway API keys remain redacted over HTTP GET
						</LayerCard.Description>
					</div>
				</LayerCard.Header>
				<LayerCard.Body className="grid grid-cols-1 gap-4 pt-4 md:grid-cols-2">
					<div className="space-y-2">
						<div className="text-xs font-medium">Azure AI Host</div>
						<Input
							value={host}
							onChange={(e) => setHost(e.target.value)}
							placeholder="*.services.ai.azure.com"
						/>
					</div>
					<div className="space-y-2">
						<div className="text-xs font-medium">
							Azure Tenant ID {settings?.azureMai.hasTenantId ? '(Configured)' : ''}
						</div>
						<Input
							value={tenantId}
							onChange={(e) => setTenantId(e.target.value)}
							placeholder="Tenant GUID"
						/>
					</div>
					<div className="space-y-2">
						<div className="text-xs font-medium">MAI Batch Model</div>
						<Input value={fastModel} onChange={(e) => setFastModel(e.target.value)} />
					</div>
					<div className="space-y-2">
						<div className="text-xs font-medium">MAI Streaming Deployment</div>
						<Input
							value={streamingDeployment}
							onChange={(e) => setStreamingDeployment(e.target.value)}
						/>
					</div>
					<div className="space-y-2">
						<div className="text-xs font-medium">Local Whisper HTTP Base URL</div>
						<Input value={whisperUrl} onChange={(e) => setWhisperUrl(e.target.value)} />
					</div>
					<div className="space-y-2">
						<div className="text-xs font-medium">Local Whisper Model</div>
						<Input value={whisperModel} onChange={(e) => setWhisperModel(e.target.value)} />
					</div>
					<div className="space-y-2">
						<div className="text-xs font-medium">Magpie Judge Base URL</div>
						<Input value={magpieUrl} onChange={(e) => setMagpieUrl(e.target.value)} />
					</div>
					<div className="space-y-2">
						<div className="text-xs font-medium">Magpie Judge Model</div>
						<Input value={magpieModel} onChange={(e) => setMagpieModel(e.target.value)} />
					</div>
					<div className="md:col-span-2">
						<Button type="button" disabled={saving} onClick={handleSave}>
							{saving ? 'Saving...' : 'Save Settings'}
						</Button>
					</div>
				</LayerCard.Body>
			</LayerCard>
		</div>
	)
}
