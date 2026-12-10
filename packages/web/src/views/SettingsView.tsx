import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DescriptionList } from '@nocoo/basalt/components/description-list'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { toast } from '@nocoo/basalt/components/toast'
import { Cpu, RefreshCw, Save } from '@nocoo/basalt/icons'
import type { ProviderDescriptor, ProviderProbeResult } from '@speedo/shared'
import { useCallback, useEffect, useState } from 'react'
import { CountPill, InfoBadge } from '../components/MetricBadges.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import {
	fetchSettings,
	probeProvider,
	syncFromRosoSettings,
	updateSettings,
} from '../services/api-client.ts'
import { describeNormalizerTooltip } from '../viewmodels/badge-tooltips.state.ts'

export function SettingsView({
	providers,
	normalizerVersion,
	rescoring,
	onRescoreAll,
	onSettingsChanged,
	onOpenModels,
}: {
	providers: readonly ProviderDescriptor[]
	normalizerVersion: string
	rescoring: boolean
	onRescoreAll: () => void
	onSettingsChanged: () => void
	onOpenModels: () => void
}) {
	const [magpieUrl, setMagpieUrl] = useState('http://127.0.0.1:3425/v1')
	const [magpieModel, setMagpieModel] = useState('group/workflow')
	const [magpieProbe, setMagpieProbe] = useState<ProviderProbeResult | null>(null)
	const [probingMagpie, setProbingMagpie] = useState(false)
	const [saving, setSaving] = useState(false)

	const loadSettings = useCallback(() => {
		fetchSettings()
			.then((res) => {
				setMagpieUrl(res.settings.magpie.baseUrl)
				setMagpieModel(res.settings.magpie.model)
			})
			.catch((err) => toast.danger(err instanceof Error ? err.message : String(err)))
	}, [])

	useEffect(() => {
		loadSettings()
	}, [loadSettings])

	const handleProbeMagpie = async () => {
		setProbingMagpie(true)
		try {
			const res = await probeProvider('magpie-judge')
			setMagpieProbe(res)
			if (res.ok) toast.success(`Magpie: ${res.detail}`)
			else toast.danger(`Magpie: ${res.detail}`)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setProbingMagpie(false)
		}
	}

	const handleSave = async () => {
		setSaving(true)
		try {
			await updateSettings({
				magpie: { baseUrl: magpieUrl, model: magpieModel },
			})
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
			setMagpieUrl(res.settings.magpie.baseUrl)
			setMagpieModel(res.settings.magpie.model)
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

	const readyCount = providers.filter((p) => p.configured).length
	const vendorCount = new Set(providers.map((p) => p.integration.vendorId)).size

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title="Settings"
				description="AI Judge gateway, local SQLite storage, and cross-tool configuration sync."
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
							disabled={probingMagpie}
							onClick={handleProbeMagpie}
						>
							{probingMagpie ? 'Testing...' : 'Test Magpie'}
						</Button>
					</div>
				}
			/>

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex items-center gap-2">
						<LayerCard.Title>ASR Models Registry</LayerCard.Title>
						<CountPill count={`${readyCount}/${providers.length} ready`} tone="info" />
					</div>
					<Button type="button" size="sm" variant="outline" onClick={onOpenModels}>
						<Cpu className="mr-1.5 size-3.5" />
						Open Models Catalog
					</Button>
				</LayerCard.Header>
				<LayerCard.Body className="flex flex-wrap items-center justify-between gap-3">
					<p className="text-basalt-md text-basalt-muted-foreground">
						Per-vendor endpoints, credentials, pricing metadata, capabilities, and in-place probes
						for all <strong>{providers.length}</strong> models across <strong>{vendorCount}</strong>{' '}
						vendors are managed in the dedicated <strong>Models</strong> workspace.
					</p>
				</LayerCard.Body>
			</LayerCard>

			<LayerCard>
				<LayerCard.Header divided>
					<LayerCard.Title className="flex items-center gap-2">
						<span>AI Judge Gateway (Magpie)</span>
						<Code className="text-basalt-sm">data/app.sqlite</Code>
					</LayerCard.Title>
					{magpieProbe ? (
						<InfoBadge
							tone={magpieProbe.ok ? 'success' : 'danger'}
							variant="soft"
							dot
							className="tabular-nums"
							tooltip="本机 Magpie AI 裁判网关与默认评估工作流模型的实时连通状态"
						>
							Magpie: {magpieProbe.detail} ({magpieProbe.latencyMs}ms)
						</InfoBadge>
					) : null}
				</LayerCard.Header>
				<LayerCard.Body className="grid grid-cols-1 gap-basalt-layout md:grid-cols-2">
					<Field label="Magpie Judge Base URL">
						<Input value={magpieUrl} onChange={(e) => setMagpieUrl(e.target.value)} />
					</Field>
					<Field label="Magpie Judge Model">
						<Input value={magpieModel} onChange={(e) => setMagpieModel(e.target.value)} />
					</Field>
				</LayerCard.Body>
				<LayerCard.Footer>
					<Button type="button" disabled={saving} onClick={handleSave}>
						<Save className="mr-1.5 size-3.5" />
						{saving ? 'Saving...' : 'Save'}
					</Button>
				</LayerCard.Footer>
			</LayerCard>

			<LayerCard>
				<LayerCard.Header divided>
					<LayerCard.Title>Local Storage & Runtime</LayerCard.Title>
					<div className="flex flex-wrap items-center gap-2">
						<InfoBadge
							tone="neutral"
							variant="soft"
							tooltip={describeNormalizerTooltip(normalizerVersion)}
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
							Rescore All
						</Button>
					</div>
				</LayerCard.Header>
				<LayerCard.Body>
					<DescriptionList columns={2}>
						<DescriptionList.Item term="Credentials Store">
							<Code className="text-basalt-xs">data/app.sqlite (0600)</Code>
						</DescriptionList.Item>
						<DescriptionList.Item term="Evaluation Store">
							<Code className="text-basalt-xs">data/eval.sqlite (WAL)</Code>
						</DescriptionList.Item>
						<DescriptionList.Item term="External Roso Sync">
							Reads MAI host & tenantId from{' '}
							<Code className="text-basalt-xs">~/.roso/app.sqlite</Code>
						</DescriptionList.Item>
						<DescriptionList.Item term="Gemini Key Fallback">
							Reuses <Code className="text-basalt-xs">GEMINI_API_KEY</Code> or{' '}
							<Code className="text-basalt-xs">~/.config/magpie/providers.json</Code>
						</DescriptionList.Item>
					</DescriptionList>
				</LayerCard.Body>
			</LayerCard>
		</div>
	)
}
