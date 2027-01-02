import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@nocoo/basalt/components/dialog'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { Switch } from '@nocoo/basalt/components/switch'
import { toast } from '@nocoo/basalt/components/toast'
import {
	ArrowUp,
	Check,
	ChevronRight,
	Folder,
	FolderOpen,
	Plus,
	RefreshCw,
	Trash2,
} from '@nocoo/basalt/icons'
import type { FolderBrowseResponse, SuiteSourceStatus } from '@speedo/shared'
import { useMemo, useState } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import { useSuiteSourcesController } from '../services/use-speedo-hooks.ts'
import { useTtsSuiteSourcesController } from '../services/use-tts-hooks.ts'
import {
	buildFolderBreadcrumbs,
	deriveDefaultSourceLabel,
	deriveSuiteSourceTone,
	formatSourceShortPath,
	summarizeSuiteSources,
} from '../viewmodels/suite-sources.state.ts'
import { CountPill, InfoBadge } from './MetricBadges.tsx'

export function SuiteSourcesPanel({
	domain = 'stt',
	initialSources,
	embedded = false,
	onSourcesChanged,
}: {
	domain?: 'stt' | 'tts'
	initialSources?: readonly SuiteSourceStatus[]
	embedded?: boolean
	onSourcesChanged: () => void
}) {
	const { t } = useI18n()
	const sttCtrl = useSuiteSourcesController(initialSources, onSourcesChanged, (err) =>
		toast.danger(err.message),
	)
	const ttsCtrl = useTtsSuiteSourcesController(initialSources, onSourcesChanged, (err) =>
		toast.danger(err.message),
	)
	const {
		sources,
		addSource,
		toggleSource,
		removeSource,
		reloadSources,
		browseFolders,
		pickNativeFolder,
	} = domain === 'tts' ? ttsCtrl : sttCtrl

	const [pathInput, setPathInput] = useState('')
	const [labelInput, setLabelInput] = useState('')
	const [submitting, setSubmitting] = useState(false)
	const [reloading, setReloading] = useState(false)
	const [pickingNative, setPickingNative] = useState(false)
	const [busyId, setBusyId] = useState<string | null>(null)

	const [browserOpen, setBrowserOpen] = useState(false)
	const [browserLoading, setBrowserLoading] = useState(false)
	const [browserData, setBrowserData] = useState<FolderBrowseResponse | null>(null)

	const summary = useMemo(() => summarizeSuiteSources(sources), [sources])
	const breadcrumbs = useMemo(
		() => (browserData ? buildFolderBreadcrumbs(browserData.currentPath) : []),
		[browserData],
	)

	const openFolderBrowser = async (startPath?: string) => {
		setBrowserOpen(true)
		setBrowserLoading(true)
		try {
			const res = await browseFolders(startPath ?? (pathInput.trim() || undefined))
			setBrowserData(res)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setBrowserLoading(false)
		}
	}

	const handleNavigateFolder = async (nextPath: string) => {
		setBrowserLoading(true)
		try {
			const res = await browseFolders(nextPath)
			setBrowserData(res)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setBrowserLoading(false)
		}
	}

	const handlePickNative = async () => {
		setPickingNative(true)
		try {
			const res = await pickNativeFolder()
			if (!res.supported) {
				toast.info(t('suites.sources.toastNativeUnsupported'))
				await openFolderBrowser()
				return
			}
			if (res.cancelled || !res.path) return
			setPathInput(res.path)
			if (!labelInput.trim()) {
				setLabelInput(deriveDefaultSourceLabel(res.path))
			}
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setPickingNative(false)
		}
	}

	const handleAdd = async (overridePath?: string) => {
		const targetPath = (overridePath ?? pathInput).trim()
		if (!targetPath) return
		setSubmitting(true)
		try {
			const resolvedLabel = labelInput.trim() || deriveDefaultSourceLabel(targetPath)
			const res = await addSource(targetPath, resolvedLabel)
			const matched = res.suiteSources.find((s) => s.id === res.source?.id)
			toast.success(
				t('suites.sources.toastAdded', { count: matched?.suiteCount ?? res.datasets.length }),
			)
			setPathInput('')
			setLabelInput('')
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setSubmitting(false)
		}
	}

	const handleToggle = async (src: SuiteSourceStatus, nextEnabled: boolean) => {
		setBusyId(src.id)
		try {
			await toggleSource(src.id, nextEnabled)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setBusyId(null)
		}
	}

	const handleRemove = async (src: SuiteSourceStatus) => {
		setBusyId(src.id)
		try {
			await removeSource(src.id)
			toast.success(t('suites.sources.toastRemoved'))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setBusyId(null)
		}
	}

	const handleReload = async () => {
		setReloading(true)
		try {
			const res = await reloadSources()
			toast.success(t('suites.sources.toastReloaded', { count: res.datasets.length }))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setReloading(false)
		}
	}

	const formatStatusLabel = (src: SuiteSourceStatus) => {
		if (!src.enabled) return t('suites.sources.statusPaused')
		if (!src.exists || src.error) return t('suites.sources.statusMissing')
		if (src.suiteCount === 0) return t('suites.sources.statusEmpty')
		return t('suites.sources.statusLoaded', { count: src.suiteCount })
	}

	const content = (
		<div className="space-y-4">
			<div className="space-y-2">
				{sources.map((src) => (
					<div
						key={src.id}
						className="flex flex-wrap items-center justify-between gap-3 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/50 px-4 py-3"
					>
						<div className="min-w-0 flex-1 space-y-1">
							<div className="flex flex-wrap items-center gap-2">
								<InfoBadge tone={src.kind === 'builtin' ? 'info' : 'neutral'} variant="soft">
									{src.kind === 'builtin'
										? t('suites.source.builtin')
										: t('suites.source.external')}
								</InfoBadge>
								<span className="text-basalt-md font-medium text-basalt-foreground">
									{src.label}
								</span>
								<InfoBadge tone={deriveSuiteSourceTone(src)} variant="soft" dot>
									{formatStatusLabel(src)}
								</InfoBadge>
							</div>
							<div className="flex flex-wrap items-center gap-2 text-basalt-xs text-basalt-muted-foreground">
								<Code className="max-w-full truncate text-basalt-xs">
									{formatSourceShortPath(src.path)}
								</Code>
								{src.resolvedPath && src.resolvedPath !== src.path ? (
									<span>
										{t('suites.sources.resolvedPrefix')}:{' '}
										<Code className="text-basalt-xs">
											{formatSourceShortPath(src.resolvedPath)}
										</Code>
									</span>
								) : null}
							</div>
						</div>
						{src.kind === 'external' ? (
							<div className="flex items-center gap-2">
								<Switch
									checked={src.enabled}
									disabled={busyId === src.id}
									aria-label={t('suites.sources.toggleAria')}
									onCheckedChange={(checked) => {
										void handleToggle(src, checked)
									}}
								/>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									disabled={busyId === src.id}
									aria-label={t('suites.sources.removeAria')}
									onClick={() => {
										void handleRemove(src)
									}}
								>
									<Trash2 className="size-3.5 text-basalt-muted-foreground" />
								</Button>
							</div>
						) : null}
					</div>
				))}
			</div>

			<div className="rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4 space-y-3">
				<div className="grid grid-cols-1 gap-3 md:grid-cols-12">
					<div className="min-w-0 md:col-span-8">
						<Field label={t('suites.sources.pathLabel')}>
							<Input
								value={pathInput}
								placeholder={t('suites.sources.pathPlaceholder')}
								onChange={(e) => setPathInput(e.target.value)}
							/>
						</Field>
					</div>
					<div className="min-w-0 md:col-span-4">
						<Field label={t('suites.sources.labelLabel')}>
							<Input
								value={labelInput}
								placeholder={t('suites.sources.labelPlaceholder')}
								onChange={(e) => setLabelInput(e.target.value)}
							/>
						</Field>
					</div>
				</div>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={pickingNative}
							onClick={() => {
								void handlePickNative()
							}}
						>
							<FolderOpen className="mr-1 size-3.5" />
							{t('suites.sources.pickNative')}
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => {
								void openFolderBrowser()
							}}
						>
							<Folder className="mr-1 size-3.5" />
							{t('suites.sources.browse')}
						</Button>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							disabled={reloading}
							onClick={() => {
								void handleReload()
							}}
						>
							<RefreshCw className={`mr-1 size-3.5 ${reloading ? 'animate-spin' : ''}`} />
							{t('suites.sources.reload')}
						</Button>
					</div>
					<Button
						type="button"
						size="sm"
						disabled={submitting || !pathInput.trim()}
						onClick={() => {
							void handleAdd()
						}}
					>
						<Plus className="mr-1 size-3.5" />
						{submitting ? t('suites.sources.adding') : t('suites.sources.addButton')}
					</Button>
				</div>
			</div>

			<Dialog open={browserOpen} onOpenChange={setBrowserOpen}>
				<DialogContent size="xl">
					<DialogHeader>
						<DialogTitle>{t('suites.sources.browserTitle')}</DialogTitle>
						<DialogDescription>{t('suites.sources.browserDesc')}</DialogDescription>
					</DialogHeader>

					<div className="space-y-3">
						<div className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-muted/30 px-3 py-2">
							<div className="flex flex-wrap items-center gap-1 text-basalt-xs">
								{breadcrumbs.map((seg, idx) => (
									<div key={seg.path} className="flex items-center gap-1">
										{idx > 0 ? (
											<ChevronRight className="size-3 text-basalt-muted-foreground" />
										) : null}
										<Button
											type="button"
											size="sm"
											variant="ghost"
											className="h-6 px-2 text-basalt-xs"
											onClick={() => {
												void handleNavigateFolder(seg.path)
											}}
										>
											{seg.label}
										</Button>
									</div>
								))}
							</div>
							{browserData?.parentPath ? (
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={() => {
										if (browserData.parentPath) {
											void handleNavigateFolder(browserData.parentPath)
										}
									}}
								>
									<ArrowUp className="mr-1 size-3.5" />
									{t('suites.sources.browserUp')}
								</Button>
							) : null}
						</div>

						{browserData && browserData.detectedSuites > 0 ? (
							<div className="flex items-center justify-between rounded-basalt-md border border-basalt-tag-success-border bg-basalt-tag-success px-3 py-2 text-basalt-sm text-basalt-tag-success-foreground">
								<span className="font-medium">
									{t('suites.sources.browserDetected', { count: browserData.detectedSuites })}
								</span>
								<Code className="text-basalt-xs">
									{formatSourceShortPath(browserData.resolvedSuiteRoot ?? browserData.currentPath)}
								</Code>
							</div>
						) : null}

						<div className="max-h-72 overflow-y-auto rounded-basalt-md border border-basalt-border/70 divide-y divide-basalt-border/50">
							{browserLoading ? (
								<div className="p-4 text-center text-basalt-sm text-basalt-muted-foreground">
									{t('suites.sources.adding')}
								</div>
							) : browserData && browserData.entries.length > 0 ? (
								browserData.entries.map((entry) => (
									<div
										key={entry.path}
										className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-basalt-muted/40"
									>
										<Button
											type="button"
											variant="ghost"
											className="h-auto min-w-0 flex-1 shrink justify-start gap-2 whitespace-normal px-1 py-1 text-left font-normal"
											onClick={() => {
												void handleNavigateFolder(entry.path)
											}}
										>
											<Folder
												className={`size-4 shrink-0 ${entry.isSuiteRoot ? 'text-basalt-success' : 'text-basalt-muted-foreground'}`}
											/>
											<span className="truncate text-basalt-sm text-basalt-foreground">
												{entry.name}
											</span>
										</Button>
										<div className="flex items-center gap-2">
											{entry.isSuiteRoot ? (
												<InfoBadge tone="success" variant="soft">
													{t('suites.sources.statusLoaded', { count: entry.suiteCount })}
												</InfoBadge>
											) : null}
											<Button
												type="button"
												size="sm"
												variant={entry.isSuiteRoot ? 'default' : 'outline'}
												onClick={() => {
													setPathInput(entry.path)
													if (!labelInput.trim()) {
														setLabelInput(deriveDefaultSourceLabel(entry.path))
													}
													setBrowserOpen(false)
												}}
											>
												<Check className="mr-1 size-3.5" />
												{t('suites.sources.browserSelectCurrent')}
											</Button>
										</div>
									</div>
								))
							) : (
								<div className="p-4 text-center text-basalt-sm text-basalt-muted-foreground">
									{t('suites.sources.browserEmptyDir')}
								</div>
							)}
						</div>
					</div>

					<DialogFooter>
						<Button type="button" variant="outline" onClick={() => setBrowserOpen(false)}>
							{t('common.cancel')}
						</Button>
						<Button
							type="button"
							disabled={!browserData}
							onClick={() => {
								if (!browserData) return
								setPathInput(browserData.currentPath)
								if (!labelInput.trim()) {
									setLabelInput(deriveDefaultSourceLabel(browserData.currentPath))
								}
								setBrowserOpen(false)
							}}
						>
							<Check className="mr-1 size-3.5" />
							{t('suites.sources.browserSelectCurrent')}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	)

	if (embedded) return content

	return (
		<LayerCard>
			<LayerCard.Header divided>
				<div className="flex flex-wrap items-center gap-2">
					<LayerCard.Title>{t('suites.sources.title')}</LayerCard.Title>
					<CountPill
						count={t('suites.sources.summaryPill', {
							total: summary.totalSources,
							suites: summary.builtinSuiteCount + summary.externalSuiteCount,
						})}
						tone={summary.missingCount > 0 ? 'warning' : 'info'}
					/>
				</div>
				<Button
					type="button"
					size="sm"
					variant="outline"
					disabled={reloading}
					onClick={() => {
						void handleReload()
					}}
				>
					<RefreshCw className={`mr-1 size-3.5 ${reloading ? 'animate-spin' : ''}`} />
					{t('suites.sources.reload')}
				</Button>
			</LayerCard.Header>
			<LayerCard.Body className="space-y-3">
				<p className="text-basalt-sm text-basalt-muted-foreground">
					{t('suites.sources.description')}
				</p>
				{content}
			</LayerCard.Body>
		</LayerCard>
	)
}
