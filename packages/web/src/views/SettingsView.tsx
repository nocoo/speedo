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
import type { ProviderDescriptor, ProviderProbeResult } from '@speedo/shared'
import { useEffect, useState } from 'react'
import { CountPill, InfoBadge } from '../components/MetricBadges.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { useSettingsController } from '../services/use-speedo-hooks.ts'
import { formatKeySourceLabel } from '../viewmodels/badge-format.state.ts'
import {
	describeLarkyKeySourceTooltip,
	describeNormalizerTooltip,
} from '../viewmodels/badge-tooltips.state.ts'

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
	const [larkyBaseUrl, setLarkyBaseUrl] = useState('')
	const [larkyApiKey, setLarkyApiKey] = useState('')
	const [savingLarky, setSavingLarky] = useState(false)
	const [magpieUrl, setMagpieUrl] = useState('http://127.0.0.1:3425/v1')
	const [magpieModel, setMagpieModel] = useState('group/workflow')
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
			toast.success('Larky MAI gateway settings saved to data/app.sqlite (0600)')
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
			await save({
				magpie: { baseUrl: magpieUrl, model: magpieModel },
				aiAutomation: {
					autoAnalyzeRun,
					autoAnalyzeGroup,
					maxConcurrency: Number.parseInt(aiMaxConcurrency, 10) || 1,
				},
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
			const res = await syncRoso()
			setLarkyBaseUrl(res.settings.azureMai.baseUrl)
			setLarkyApiKey('')
			setMagpieUrl(res.settings.magpie.baseUrl)
			setMagpieModel(res.settings.magpie.model)
			onSettingsChanged()
			toast.success(
				res.synced
					? 'Imported Larky MAI & Magpie settings from ~/.roso/app.sqlite'
					: 'No Larky MAI settings found in ~/.roso/app.sqlite',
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
						<Button type="button" variant="outline" onClick={handleSyncRoso}>
							<RefreshCw className="mr-1.5 size-3.5" />
							Sync Roso
						</Button>
						<Button
							type="button"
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
						<span>Larky MAI Gateway</span>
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
						)}
					>
						{settings?.azureMai.hasApiKey
							? `${formatKeySourceLabel(settings.azureMai.keySource)} · ${settings.azureMai.apiKeyMasked}`
							: 'Not Set'}
					</InfoBadge>
				</LayerCard.Header>
				<LayerCard.Body className="space-y-4">
					<div className="grid grid-cols-1 gap-basalt-layout md:grid-cols-2">
						<Field label="Larky MAI Base URL">
							<Input
								value={larkyBaseUrl}
								onChange={(e) => setLarkyBaseUrl(e.target.value)}
								placeholder="https://larky.example.com/mai"
							/>
						</Field>
						<Field label="Larky API Key">
							<SensitiveInput
								value={larkyApiKey}
								onChange={(e) => setLarkyApiKey(e.target.value)}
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
					</div>
				</LayerCard.Body>
				<LayerCard.Footer>
					<Button type="button" disabled={savingLarky} onClick={handleSaveLarky}>
						<Save className="mr-1.5 size-3.5" />
						{savingLarky ? 'Saving...' : 'Save Gateway'}
					</Button>
				</LayerCard.Footer>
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
				<LayerCard.Body className="space-y-4">
					<div className="grid grid-cols-1 gap-basalt-layout md:grid-cols-2">
						<Field label="Magpie Judge Base URL">
							<Input value={magpieUrl} onChange={(e) => setMagpieUrl(e.target.value)} />
						</Field>
						<Field label="Magpie Judge Model">
							<Input value={magpieModel} onChange={(e) => setMagpieModel(e.target.value)} />
						</Field>
					</div>
					<div className="rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5">
						<div className="mb-3 flex items-center gap-2 text-basalt-sm font-medium text-basalt-foreground">
							<Sparkles className="size-3.5 text-basalt-primary" />
							<span>Proactive Post-Eval AI Queue</span>
						</div>
						<div className="grid grid-cols-1 gap-4 md:grid-cols-3">
							<div className="flex items-center justify-between gap-3 rounded-basalt-sm border border-basalt-border/50 px-3 py-2">
								<div className="space-y-0.5">
									<div className="text-basalt-sm font-medium">Auto-analyze Runs</div>
									<div className="text-basalt-xs text-basalt-muted-foreground">
										Run AI diagnosis after standalone runs
									</div>
								</div>
								<Switch checked={autoAnalyzeRun} onCheckedChange={setAutoAnalyzeRun} />
							</div>
							<div className="flex items-center justify-between gap-3 rounded-basalt-sm border border-basalt-border/50 px-3 py-2">
								<div className="space-y-0.5">
									<div className="text-basalt-sm font-medium">Auto-analyze Groups</div>
									<div className="text-basalt-xs text-basalt-muted-foreground">
										Run comparative verdict after eval groups
									</div>
								</div>
								<Switch checked={autoAnalyzeGroup} onCheckedChange={setAutoAnalyzeGroup} />
							</div>
							<Field label="Background Queue Concurrency">
								<Select value={aiMaxConcurrency} onValueChange={setAiMaxConcurrency}>
									<SelectTrigger className="[&>span]:truncate">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="1">1 concurrent job</SelectItem>
										<SelectItem value="2">2 concurrent jobs</SelectItem>
										<SelectItem value="3">3 concurrent jobs</SelectItem>
										<SelectItem value="4">4 concurrent jobs</SelectItem>
									</SelectContent>
								</Select>
							</Field>
						</div>
					</div>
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
						<DescriptionList.Item term="Larky Key Fallback">
							Reuses <Code className="text-basalt-xs">LARKY_MAI_BASE_URL</Code> /{' '}
							<Code className="text-basalt-xs">LARKY_API_KEY</Code> or{' '}
							<Code className="text-basalt-xs">~/.config/larky/keys/speedo.env</Code>
						</DescriptionList.Item>
						<DescriptionList.Item term="External Roso Sync">
							Reads Larky MAI gateway config from{' '}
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
