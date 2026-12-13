import { Button } from '@nocoo/basalt/components/button'
import { Checkbox } from '@nocoo/basalt/components/checkbox'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@nocoo/basalt/components/tabs'
import { toast } from '@nocoo/basalt/components/toast'
import { Mic, Play, Square } from '@nocoo/basalt/icons'
import type {
	DatasetCatalogEntry,
	ManifestSample,
	PlaygroundSessionRecord,
	PlaygroundTargetSpec,
	ProviderDescriptor,
} from '@speedo/shared'
import { useEffect, useState } from 'react'
import { CountPill, InfoBadge, MerBadge, MetricPill } from '../components/MetricBadges.tsx'
import { ModelChip, ModelLabel } from '../components/ModelChip.tsx'
import { PlaygroundHistorySkeleton } from '../components/PageSkeletons.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { SuiteLabel } from '../components/SuiteChip.tsx'
import {
	type WorkspacePageBackAction,
	WorkspacePageHeader,
} from '../components/WorkspacePageHeader.tsx'
import { playFullAudioUrl, stopAudioPlayback } from '../services/audio-clip-player.ts'
import { type MicRecordingHandle, startMicWavRecording } from '../services/mic-recorder.ts'
import {
	useDatasetDetail,
	usePlaygroundActions,
	usePlaygroundSessions,
} from '../services/use-speedo-hooks.ts'
import {
	formatCallStatusLabel,
	formatEvalModeLabel,
	formatSourceKindLabel,
	getCallStatusTone,
} from '../viewmodels/badge-format.state.ts'
import {
	describeCallStatusTooltip,
	describeModeTooltip,
	describeSourceKindTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { formatNormalizedErasurePct } from '../viewmodels/format-metrics.state.ts'
import { formatRunTimestamp } from '../viewmodels/run-identity.state.ts'

export function PlaygroundView({
	datasets,
	providers,
	sessions,
	initialDatasetId,
	initialSampleId,
	back,
	onSessionCreated,
}: {
	datasets: readonly DatasetCatalogEntry[]
	providers: readonly ProviderDescriptor[]
	sessions: readonly PlaygroundSessionRecord[]
	initialDatasetId?: string
	initialSampleId?: string
	back?: WorkspacePageBackAction
	onSessionCreated: (session: PlaygroundSessionRecord) => void
}) {
	const [inputTab, setInputTab] = useState<'dataset_sample' | 'upload_wav' | 'mic_recording'>(
		'dataset_sample',
	)
	const [datasetId, setDatasetId] = useState(
		initialDatasetId ?? datasets[0]?.datasetId ?? 'smoke-v1.0',
	)
	const [samples, setSamples] = useState<ManifestSample[]>([])
	const [sampleId, setSampleId] = useState(initialSampleId ?? '')
	const [hotwordsInput, setHotwordsInput] = useState('')
	const [selectedTargets, setSelectedTargets] = useState<PlaygroundTargetSpec[]>(() => {
		const defaults: PlaygroundTargetSpec[] = []
		if (providers.some((p) => p.providerId === 'mock')) {
			defaults.push({ providerId: 'mock', mode: 'batch' })
		}
		if (providers.some((p) => p.providerId === 'azure-mai-2.5' && p.configured)) {
			defaults.push({ providerId: 'azure-mai-2.5', mode: 'batch' })
		}
		if (providers.some((p) => p.providerId === 'azure-mai-2-stream' && p.configured)) {
			defaults.push({ providerId: 'azure-mai-2-stream', mode: 'streaming' })
		}
		return defaults.length > 0
			? defaults
			: [{ providerId: providers[0]?.providerId ?? 'mock', mode: 'batch' }]
	})

	const {
		sessions: loadedSessions,
		loading: loadingSessions,
		reload: reloadSessions,
	} = usePlaygroundSessions(sessions)
	const [uploadedFile, setUploadedFile] = useState<File | null>(null)
	const [micHandle, setMicHandle] = useState<MicRecordingHandle | null>(null)
	const [micWavBlob, setMicWavBlob] = useState<Blob | null>(null)
	const [running, setRunning] = useState(false)
	const [activeSession, setActiveSession] = useState<PlaygroundSessionRecord | null>(
		loadedSessions[0] ?? null,
	)

	useEffect(() => {
		if (initialDatasetId) setDatasetId(initialDatasetId)
	}, [initialDatasetId])

	const { detail: datasetDetail } = useDatasetDetail(datasetId, (err) => toast.danger(err.message))
	const { runCase, runAudio } = usePlaygroundActions()

	useEffect(() => {
		if (!datasetDetail) return
		setSamples(datasetDetail.samples)
		setSampleId((prev) => {
			if (initialSampleId && datasetDetail.samples.some((s) => s.sampleId === initialSampleId)) {
				return initialSampleId
			}
			if (prev && datasetDetail.samples.some((s) => s.sampleId === prev)) return prev
			return datasetDetail.samples[0]?.sampleId ?? ''
		})
	}, [datasetDetail, initialSampleId])

	useEffect(() => {
		if (!activeSession && loadedSessions[0]) {
			setActiveSession(loadedSessions[0])
		}
	}, [loadedSessions, activeSession])

	useEffect(() => () => stopAudioPlayback(), [])

	const targetChoices: Array<{
		key: string
		label: string
		spec: PlaygroundTargetSpec
		configured: boolean
	}> = providers.flatMap((p) => {
		const items: Array<{
			key: string
			label: string
			spec: PlaygroundTargetSpec
			configured: boolean
		}> = []
		if (p.capabilities.supportsBatch) {
			items.push({
				key: `${p.providerId}:batch`,
				label: `${p.displayName} · Batch`,
				spec: { providerId: p.providerId, mode: 'batch' },
				configured: p.configured,
			})
		}
		if (p.capabilities.supportsStreaming) {
			items.push({
				key: `${p.providerId}:streaming`,
				label: `${p.displayName} · Streaming`,
				spec: { providerId: p.providerId, mode: 'streaming' },
				configured: p.configured,
			})
		}
		return items
	})

	const toggleTarget = (spec: PlaygroundTargetSpec, checked: boolean) => {
		setSelectedTargets((prev) => {
			const without = prev.filter(
				(t) => !(t.providerId === spec.providerId && t.mode === spec.mode),
			)
			return checked ? [...without, spec] : without
		})
	}

	const handleToggleMic = async () => {
		if (micHandle) {
			const blob = await micHandle.stop()
			setMicHandle(null)
			setMicWavBlob(blob)
			toast.success(`Recorded ${(blob.size / 1024).toFixed(1)} KB canonical 16kHz WAV`)
			return
		}
		try {
			const h = await startMicWavRecording()
			setMicWavBlob(null)
			setMicHandle(h)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const handleRunPlayground = async () => {
		if (selectedTargets.length === 0) {
			toast.danger('Select at least one model target')
			return
		}
		const hotwords = hotwordsInput
			.split(',')
			.map((h) => h.trim())
			.filter(Boolean)

		setRunning(true)
		try {
			let res: { session: PlaygroundSessionRecord }
			if (inputTab === 'dataset_sample') {
				res = await runCase({
					datasetId,
					sampleId,
					targets: selectedTargets,
					hotwords,
				})
			} else if (inputTab === 'upload_wav') {
				if (!uploadedFile) {
					toast.danger('Choose a WAV file first')
					setRunning(false)
					return
				}
				res = await runAudio({
					sourceKind: 'upload_wav',
					audioBlob: uploadedFile,
					title: uploadedFile.name,
					targets: selectedTargets,
					hotwords,
				})
			} else {
				if (!micWavBlob) {
					toast.danger('Record audio with the microphone first')
					setRunning(false)
					return
				}
				res = await runAudio({
					sourceKind: 'mic_recording',
					audioBlob: micWavBlob,
					title: `Mic Recording (${new Date().toLocaleTimeString()})`,
					targets: selectedTargets,
					hotwords,
				})
			}
			setActiveSession(res.session)
			reloadSessions()
			onSessionCreated(res.session)
			toast.success(`Playground saved (${res.session.outputs.length} targets)`)
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		} finally {
			setRunning(false)
		}
	}

	const selectedCase = samples.find((s) => s.sampleId === sampleId) ?? null

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				back={back}
				title="Playground"
				description="Interactive single-utterance transcription sandbox for suite cases, WAV uploads, and mic captures."
			/>

			<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
				<LayerCard className="xl:col-span-5">
					<LayerCard.Header divided>
						<LayerCard.Title>Input</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4">
						<Tabs value={inputTab} onValueChange={(v) => setInputTab(v as typeof inputTab)}>
							<TabsList>
								<TabsTrigger value="dataset_sample">Case</TabsTrigger>
								<TabsTrigger value="upload_wav">Upload</TabsTrigger>
								<TabsTrigger value="mic_recording">Mic</TabsTrigger>
							</TabsList>

							<TabsContent value="dataset_sample" className="space-y-3 pt-3">
								<Field label="Suite">
									<Select value={datasetId} onValueChange={setDatasetId}>
										<SelectTrigger className="[&>span]:truncate">
											<SelectValue placeholder="Suite" />
										</SelectTrigger>
										<SelectContent>
											{datasets.map((d) => (
												<SelectItem key={d.datasetId} value={d.datasetId}>
													<SuiteLabel
														datasetId={d.datasetId}
														dataset={d}
														size="sm"
														showId
														showCount
													/>
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</Field>
								<Field label="Case">
									<Select value={sampleId} onValueChange={setSampleId}>
										<SelectTrigger className="[&>span]:truncate">
											<SelectValue placeholder="Select case" />
										</SelectTrigger>
										<SelectContent>
											{samples.map((s) => (
												<SelectItem key={s.sampleId} value={s.sampleId}>
													{s.sampleId} · {s.groundTruth.language} (
													{(s.audio.durationMs / 1000).toFixed(1)}s)
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</Field>
								{selectedCase ? (
									<div className="space-y-1 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3">
										<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
											Reference
										</div>
										<div className="text-basalt-base leading-basalt-relaxed">
											{selectedCase.groundTruth.refFormatted || '(Non-Speech)'}
										</div>
									</div>
								) : null}
							</TabsContent>

							<TabsContent value="upload_wav" className="space-y-3 pt-3">
								<Field label="WAV File" hint="Normalized to 16kHz Mono PCM16">
									<Input
										type="file"
										accept=".wav,audio/wav"
										onChange={(e) => setUploadedFile(e.target.files?.[0] ?? null)}
									/>
								</Field>
							</TabsContent>

							<TabsContent value="mic_recording" className="space-y-3 pt-3">
								<div className="flex flex-wrap items-center gap-3">
									<Button
										type="button"
										variant={micHandle ? 'destructive' : 'secondary'}
										onClick={handleToggleMic}
									>
										{micHandle ? (
											<>
												<Square className="mr-1.5 size-4" />
												Stop Recording
											</>
										) : (
											<>
												<Mic className="mr-1.5 size-4" />
												Record Mic
											</>
										)}
									</Button>
									{micWavBlob ? (
										<InfoBadge
											tone="success"
											variant="soft"
											className="tabular-nums"
											tooltip="已通过浏览器纯 TS 转码为标准 16kHz Mono PCM16 WAV，可直接发起多模型对比"
										>
											Captured {(micWavBlob.size / 1024).toFixed(1)} KB
										</InfoBadge>
									) : null}
								</div>
							</TabsContent>
						</Tabs>

						<div className="space-y-2">
							<div className="text-basalt-base font-medium">Models</div>
							<div className="space-y-2">
								{targetChoices.map((choice) => {
									const checked = selectedTargets.some(
										(t) => t.providerId === choice.spec.providerId && t.mode === choice.spec.mode,
									)
									return (
										<div
											key={choice.key}
											className="flex items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/70 px-3 py-2.5 text-basalt-md"
										>
											<div className="flex min-w-0 items-center gap-2.5">
												<Checkbox
													id={choice.key}
													checked={checked}
													onCheckedChange={(val) => toggleTarget(choice.spec, Boolean(val))}
												/>
												<label
													htmlFor={choice.key}
													className="cursor-pointer min-w-0 truncate font-medium"
												>
													<ModelLabel providerId={choice.spec.providerId} size="sm" />
												</label>
											</div>
											<div className="flex shrink-0 items-center gap-1.5">
												<InfoBadge
													tone={choice.spec.mode === 'streaming' ? 'info' : 'neutral'}
													variant="outline"
													tooltip={describeModeTooltip(choice.spec.mode)}
												>
													{formatEvalModeLabel(choice.spec.mode)}
												</InfoBadge>
												<InfoBadge
													tone={choice.configured ? 'success' : 'warning'}
													variant="soft"
													dot
													tooltip={
														choice.configured
															? '该模型凭据或本地服务地址已就绪，可直接运行'
															: '该模型尚未配置凭据或接口地址，请先在 Settings 页面配置'
													}
												>
													{choice.configured ? 'Ready' : 'Setup'}
												</InfoBadge>
											</div>
										</div>
									)
								})}
							</div>
						</div>

						<Field label="Hotwords" required={false}>
							<Input
								value={hotwordsInput}
								onChange={(e) => setHotwordsInput(e.target.value)}
								placeholder="Comma separated terms"
							/>
						</Field>

						<Button
							type="button"
							className="w-full"
							disabled={running}
							onClick={handleRunPlayground}
						>
							<Play className="mr-1.5 size-4" />
							{running ? 'Running...' : `Run (${selectedTargets.length})`}
						</Button>
					</LayerCard.Body>
				</LayerCard>

				<div className="space-y-basalt-layout xl:col-span-7">
					<LayerCard>
						<LayerCard.Header divided>
							<div className="min-w-0">
								<LayerCard.Title>{activeSession ? activeSession.title : 'Output'}</LayerCard.Title>
							</div>
							{activeSession ? (
								<div className="flex shrink-0 flex-wrap items-center gap-1.5">
									<InfoBadge
										tone="info"
										variant="soft"
										tooltip={describeSourceKindTooltip(activeSession.sourceKind)}
									>
										{formatSourceKindLabel(activeSession.sourceKind)}
									</InfoBadge>
									<MetricPill
										value={`${(activeSession.durationMs / 1000).toFixed(2)}s`}
										tooltip="试跑输入音频总时长"
									/>
									<MetricPill
										value={`${activeSession.sampleRate} Hz`}
										tooltip="输入音频采样率（规范格式为 16000 Hz Mono PCM16）"
									/>
								</div>
							) : null}
						</LayerCard.Header>
						{activeSession ? (
							<LayerCard.Body className="space-y-4">
								<div className="flex items-center gap-2">
									<Button
										type="button"
										size="sm"
										variant="outline"
										onClick={() =>
											playFullAudioUrl(
												`/api/playground/${encodeURIComponent(activeSession.sessionId)}/audio`,
											).catch((err) =>
												toast.danger(err instanceof Error ? err.message : String(err)),
											)
										}
									>
										<Play className="mr-1.5 size-3.5" />
										Play Audio
									</Button>
									<Button type="button" size="sm" variant="ghost" onClick={stopAudioPlayback}>
										Stop
									</Button>
								</div>

								{activeSession.refFormatted ? (
									<div className="space-y-1.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5">
										<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
											Reference
										</div>
										<div className="text-basalt-base leading-basalt-relaxed">
											{activeSession.refFormatted}
										</div>
									</div>
								) : null}

								<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
									{activeSession.outputs.map((out) => (
										<div
											key={`${out.providerId}-${out.mode}`}
											className="space-y-2.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5"
										>
											<div className="flex items-start justify-between gap-2">
												<ModelChip providerId={out.providerId} size="md" />
												<InfoBadge
													tone={getCallStatusTone(out.callStatus)}
													variant="soft"
													dot
													className="shrink-0 whitespace-nowrap"
													tooltip={`${describeModeTooltip(out.mode)} · ${describeCallStatusTooltip(out.callStatus)}`}
												>
													{formatEvalModeLabel(out.mode)} · {formatCallStatusLabel(out.callStatus)}
												</InfoBadge>
											</div>
											<div className="flex flex-wrap items-center gap-1.5">
												<MetricPill label="Wall" value={`${Math.round(out.wallElapsedMs)}ms`} />
												{out.ttftMs !== null ? (
													<MetricPill
														label="TTFT"
														value={`${Math.round(out.ttftMs)}ms`}
														tone="info"
													/>
												) : null}
												{out.neCount !== null ? (
													<MetricPill
														label="NE"
														value={formatNormalizedErasurePct(out.neCount)}
														tone={out.neCount > 0.5 ? 'warning' : 'neutral'}
													/>
												) : null}
												{out.normErrorRate !== null ? (
													<MerBadge rate={out.normErrorRate} prefix="Rule" />
												) : null}
											</div>
											<p className="text-basalt-base leading-basalt-relaxed">
												{out.errorMessage ? `Error: ${out.errorMessage}` : out.text || '(empty)'}
											</p>
										</div>
									))}
								</div>
							</LayerCard.Body>
						) : (
							<LayerCard.Empty title="Run a test or select a session" />
						)}
					</LayerCard>

					<LayerCard>
						<LayerCard.Header divided>
							<LayerCard.Title className="flex items-center gap-2">
								<span>History</span>
								<CountPill count={loadedSessions.length} />
							</LayerCard.Title>
						</LayerCard.Header>
						<LayerCard.Body className="space-y-2">
							{loadingSessions && loadedSessions.length === 0 ? (
								<PlaygroundHistorySkeleton rows={4} />
							) : loadedSessions.length === 0 ? (
								<p className="text-basalt-md text-basalt-muted-foreground">No saved runs yet.</p>
							) : (
								loadedSessions.slice(0, 8).map((sess) => (
									<Button
										key={sess.sessionId}
										type="button"
										variant={activeSession?.sessionId === sess.sessionId ? 'secondary' : 'outline'}
										size="sm"
										onClick={() => setActiveSession(sess)}
										className="w-full justify-between gap-2 text-basalt-md"
									>
										<span className="truncate font-medium">{sess.title}</span>
										<div className="flex shrink-0 items-center gap-2">
											<CountPill count={`${sess.outputs.length} targets`} />
											<span className="tabular-nums text-basalt-sm text-basalt-muted-foreground">
												{formatRunTimestamp(sess.createdAt)}
											</span>
										</div>
									</Button>
								))
							)}
						</LayerCard.Body>
					</LayerCard>
				</div>
			</div>
		</div>
	)
}
