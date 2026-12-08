import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { Checkbox } from '@nocoo/basalt/components/checkbox'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { PageHeader } from '@nocoo/basalt/components/page-header'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@nocoo/basalt/components/select'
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
import { CountPill, MerBadge, MetricPill } from '../components/MetricBadges.tsx'
import {
	fetchDatasetDetail,
	runPlaygroundAudio,
	runPlaygroundCase,
} from '../services/api-client.ts'
import { playFullAudioUrl, stopAudioPlayback } from '../services/audio-clip-player.ts'
import { type MicRecordingHandle, startMicWavRecording } from '../services/mic-recorder.ts'

export function PlaygroundView({
	datasets,
	providers,
	sessions,
	initialDatasetId,
	initialSampleId,
	onSessionCreated,
}: {
	datasets: readonly DatasetCatalogEntry[]
	providers: readonly ProviderDescriptor[]
	sessions: readonly PlaygroundSessionRecord[]
	initialDatasetId?: string
	initialSampleId?: string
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

	const [uploadedFile, setUploadedFile] = useState<File | null>(null)
	const [micHandle, setMicHandle] = useState<MicRecordingHandle | null>(null)
	const [micWavBlob, setMicWavBlob] = useState<Blob | null>(null)
	const [running, setRunning] = useState(false)
	const [activeSession, setActiveSession] = useState<PlaygroundSessionRecord | null>(
		sessions[0] ?? null,
	)

	useEffect(() => {
		if (initialDatasetId) setDatasetId(initialDatasetId)
	}, [initialDatasetId])

	useEffect(() => {
		let cancelled = false
		fetchDatasetDetail(datasetId)
			.then((detail) => {
				if (cancelled) return
				setSamples(detail.samples)
				setSampleId((prev) => {
					if (initialSampleId && detail.samples.some((s) => s.sampleId === initialSampleId)) {
						return initialSampleId
					}
					if (prev && detail.samples.some((s) => s.sampleId === prev)) return prev
					return detail.samples[0]?.sampleId ?? ''
				})
			})
			.catch((err) => {
				if (!cancelled) toast.danger(err instanceof Error ? err.message : String(err))
			})
		return () => {
			cancelled = true
		}
	}, [datasetId, initialSampleId])

	useEffect(() => {
		if (!activeSession && sessions[0]) {
			setActiveSession(sessions[0])
		}
	}, [sessions, activeSession])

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
			toast.danger('Select at least one provider target')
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
				res = await runPlaygroundCase({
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
				res = await runPlaygroundAudio({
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
				res = await runPlaygroundAudio({
					sourceKind: 'mic_recording',
					audioBlob: micWavBlob,
					title: `Mic Recording (${new Date().toLocaleTimeString()})`,
					targets: selectedTargets,
					hotwords,
				})
			}
			setActiveSession(res.session)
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
		<div className="space-y-basalt-layout">
			<PageHeader
				title="Model Playground"
				description="Run one or more ASR models side-by-side on dataset cases, local WAV uploads, or live microphone input. Every session persists for replay."
			/>

			<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-12">
				<LayerCard className="xl:col-span-5">
					<LayerCard.Header divided>
						<LayerCard.Title>1. Input Audio & Targets</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4">
						<Tabs value={inputTab} onValueChange={(v) => setInputTab(v as typeof inputTab)}>
							<TabsList>
								<TabsTrigger value="dataset_sample">Dataset Case</TabsTrigger>
								<TabsTrigger value="upload_wav">Upload WAV</TabsTrigger>
								<TabsTrigger value="mic_recording">Microphone</TabsTrigger>
							</TabsList>

							<TabsContent value="dataset_sample" className="space-y-3 pt-3">
								<Field label="Dataset">
									<Select value={datasetId} onValueChange={setDatasetId}>
										<SelectTrigger className="[&>span]:truncate">
											<SelectValue placeholder="Dataset" />
										</SelectTrigger>
										<SelectContent>
											{datasets.map((d) => (
												<SelectItem key={d.datasetId} value={d.datasetId}>
													{d.datasetId} ({d.sampleCount})
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</Field>
								<Field label="Sample">
									<Select value={sampleId} onValueChange={setSampleId}>
										<SelectTrigger className="[&>span]:truncate">
											<SelectValue placeholder="Select sample" />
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
										<div className="text-basalt-sm font-medium text-basalt-muted-foreground">
											Ground Truth
										</div>
										<div className="text-basalt-base leading-basalt-relaxed">
											{selectedCase.groundTruth.refFormatted || '(Non-Speech)'}
										</div>
									</div>
								) : null}
							</TabsContent>

							<TabsContent value="upload_wav" className="space-y-3 pt-3">
								<Field
									label="Upload WAV Audio"
									hint="PCM16 WAV files of any sample rate are normalized to canonical 16kHz Mono in pure TypeScript."
								>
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
												Start Mic Recording
											</>
										)}
									</Button>
									{micWavBlob ? (
										<Badge tone="success" variant="soft" className="tabular-nums">
											Captured {(micWavBlob.size / 1024).toFixed(1)} KB WAV
										</Badge>
									) : null}
								</div>
							</TabsContent>
						</Tabs>

						<div className="space-y-2">
							<div className="text-basalt-base font-medium">
								Provider Targets (Multi-Model Comparison)
							</div>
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
												<label htmlFor={choice.key} className="cursor-pointer truncate font-medium">
													{choice.label}
												</label>
											</div>
											<div className="flex shrink-0 items-center gap-1.5">
												<Badge
													tone={choice.spec.mode === 'streaming' ? 'info' : 'neutral'}
													variant="outline"
												>
													{choice.spec.mode}
												</Badge>
												<Badge tone={choice.configured ? 'success' : 'warning'} variant="soft" dot>
													{choice.configured ? 'Ready' : 'Check Config'}
												</Badge>
											</div>
										</div>
									)
								})}
							</div>
						</div>

						<Field label="Optional Hotwords" required={false}>
							<Input
								value={hotwordsInput}
								onChange={(e) => setHotwordsInput(e.target.value)}
								placeholder="Optional hotwords (comma separated)"
							/>
						</Field>

						<Button
							type="button"
							className="w-full"
							disabled={running}
							onClick={handleRunPlayground}
						>
							<Play className="mr-1.5 size-4" />
							{running ? 'Running Models...' : `Run Live Test (${selectedTargets.length})`}
						</Button>
					</LayerCard.Body>
				</LayerCard>

				<div className="space-y-basalt-layout xl:col-span-7">
					<LayerCard>
						<LayerCard.Header divided>
							<div className="min-w-0 space-y-0.5">
								<LayerCard.Title>
									{activeSession ? activeSession.title : 'Session Output'}
								</LayerCard.Title>
								<LayerCard.Description>
									{activeSession
										? 'Side-by-side ASR response & ground truth audit'
										: 'Run a test or select a persisted Playground session below'}
								</LayerCard.Description>
							</div>
							{activeSession ? (
								<div className="flex shrink-0 flex-wrap items-center gap-1.5">
									<Badge tone="info" variant="soft">
										{activeSession.sourceKind}
									</Badge>
									<MetricPill value={`${(activeSession.durationMs / 1000).toFixed(2)}s`} />
									<MetricPill value={`${activeSession.sampleRate} Hz`} />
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
										Replay Input Audio
									</Button>
									<Button type="button" size="sm" variant="ghost" onClick={stopAudioPlayback}>
										Stop
									</Button>
								</div>

								{activeSession.refFormatted ? (
									<div className="space-y-1.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5">
										<div className="text-basalt-sm font-medium text-basalt-muted-foreground">
											Ground Truth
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
												<span className="min-w-0 text-basalt-md font-semibold leading-snug">
													{out.displayName}
												</span>
												<Badge
													tone={out.callStatus === 'ok' ? 'success' : 'danger'}
													variant="soft"
													dot
													className="shrink-0 whitespace-nowrap"
												>
													{out.mode} · {out.callStatus}
												</Badge>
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
													<MetricPill label="NE" value={out.neCount} />
												) : null}
												{out.normErrorRate !== null ? (
													<MerBadge rate={out.normErrorRate} prefix="Norm" />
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
							<LayerCard.Empty title="No Playground Session Selected" />
						)}
					</LayerCard>

					<LayerCard>
						<LayerCard.Header divided>
							<LayerCard.Title className="flex items-center gap-2">
								<span>Persisted Playground History</span>
								<CountPill count={sessions.length} />
							</LayerCard.Title>
						</LayerCard.Header>
						<LayerCard.Body className="space-y-2">
							{sessions.length === 0 ? (
								<p className="text-basalt-md text-basalt-muted-foreground">
									No saved playground tests yet.
								</p>
							) : (
								sessions.slice(0, 8).map((sess) => (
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
												{new Date(sess.createdAt).toLocaleTimeString()}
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
