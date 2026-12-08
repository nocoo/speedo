import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { Checkbox } from '@nocoo/basalt/components/checkbox'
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
		<div className="space-y-6">
			<PageHeader
				title="Model Playground"
				description="Run one or more ASR models side-by-side on dataset cases, local WAV uploads, or live microphone input. Every session persists for replay."
			/>

			<div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
				<LayerCard className="xl:col-span-5" padding="md">
					<LayerCard.Header divided>
						<LayerCard.Title>1. Input Audio & Targets</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4 pt-4">
						<Tabs value={inputTab} onValueChange={(v) => setInputTab(v as typeof inputTab)}>
							<TabsList>
								<TabsTrigger value="dataset_sample">Dataset Case</TabsTrigger>
								<TabsTrigger value="upload_wav">Upload WAV</TabsTrigger>
								<TabsTrigger value="mic_recording">Microphone</TabsTrigger>
							</TabsList>

							<TabsContent value="dataset_sample" className="space-y-3 pt-3">
								<Select value={datasetId} onValueChange={setDatasetId}>
									<SelectTrigger>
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
								<Select value={sampleId} onValueChange={setSampleId}>
									<SelectTrigger>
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
								{selectedCase ? (
									<LayerCard.Well outlined className="p-2.5 text-xs">
										<div className="font-medium text-basalt-muted-foreground">Ground Truth:</div>
										<div className="mt-1">
											{selectedCase.groundTruth.refFormatted || '(Non-Speech)'}
										</div>
									</LayerCard.Well>
								) : null}
							</TabsContent>

							<TabsContent value="upload_wav" className="space-y-3 pt-3">
								<Input
									type="file"
									accept=".wav,audio/wav"
									onChange={(e) => setUploadedFile(e.target.files?.[0] ?? null)}
								/>
								<p className="text-xs text-basalt-muted-foreground">
									PCM16 WAV files of any sample rate are normalized to canonical 16kHz Mono in pure
									TypeScript.
								</p>
							</TabsContent>

							<TabsContent value="mic_recording" className="space-y-3 pt-3">
								<div className="flex items-center gap-3">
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
										<Badge tone="success" variant="soft">
											Captured {(micWavBlob.size / 1024).toFixed(1)} KB WAV
										</Badge>
									) : null}
								</div>
							</TabsContent>
						</Tabs>

						<div className="space-y-2">
							<div className="text-xs font-medium text-basalt-muted-foreground">
								Select Provider Targets (Multi-Model Comparison)
							</div>
							<div className="space-y-2">
								{targetChoices.map((choice) => {
									const checked = selectedTargets.some(
										(t) => t.providerId === choice.spec.providerId && t.mode === choice.spec.mode,
									)
									return (
										<div
											key={choice.key}
											className="flex items-center justify-between rounded-basalt-md border border-basalt-border/70 px-3 py-2 text-xs"
										>
											<div className="flex items-center gap-2">
												<Checkbox
													id={choice.key}
													checked={checked}
													onCheckedChange={(val) => toggleTarget(choice.spec, Boolean(val))}
												/>
												<label htmlFor={choice.key} className="cursor-pointer">
													{choice.label}
												</label>
											</div>
											<Badge tone={choice.configured ? 'success' : 'warning'} variant="soft">
												{choice.configured ? 'Ready' : 'Check Config'}
											</Badge>
										</div>
									)
								})}
							</div>
						</div>

						<Input
							value={hotwordsInput}
							onChange={(e) => setHotwordsInput(e.target.value)}
							placeholder="Optional hotwords (comma separated)"
						/>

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

				<div className="space-y-6 xl:col-span-7">
					<LayerCard padding="md">
						<LayerCard.Header divided>
							<div className="min-w-0 space-y-1">
								<LayerCard.Title>
									{activeSession ? activeSession.title : 'Session Output'}
								</LayerCard.Title>
								<LayerCard.Description>
									{activeSession
										? `${activeSession.sourceKind} · ${(activeSession.durationMs / 1000).toFixed(2)}s @ ${activeSession.sampleRate}Hz`
										: 'Run a test or select a persisted Playground session below'}
								</LayerCard.Description>
							</div>
						</LayerCard.Header>
						{activeSession ? (
							<LayerCard.Body className="space-y-4 pt-4">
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
									<LayerCard.Well outlined className="p-3 text-xs">
										<div className="font-medium text-basalt-muted-foreground">Ground Truth</div>
										<div className="mt-1 text-sm">{activeSession.refFormatted}</div>
									</LayerCard.Well>
								) : null}

								<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
									{activeSession.outputs.map((out) => (
										<LayerCard.Well
											key={`${out.providerId}-${out.mode}`}
											outlined
											className="space-y-2 p-3"
										>
											<div className="flex items-center justify-between gap-2">
												<span className="text-xs font-semibold">{out.displayName}</span>
												<Badge tone={out.callStatus === 'ok' ? 'success' : 'danger'} variant="soft">
													{out.mode} · {out.callStatus}
												</Badge>
											</div>
											<div className="flex flex-wrap gap-2 text-xs text-basalt-muted-foreground tabular-nums">
												<span>Wall: {Math.round(out.wallElapsedMs)}ms</span>
												{out.ttftMs !== null ? <span>TTFT: {Math.round(out.ttftMs)}ms</span> : null}
												{out.neCount !== null ? <span>NE: {out.neCount}</span> : null}
												{out.normErrorRate !== null ? (
													<span>normMER: {(out.normErrorRate * 100).toFixed(1)}%</span>
												) : null}
											</div>
											<p className="text-sm leading-relaxed">
												{out.errorMessage ? `Error: ${out.errorMessage}` : out.text || '(empty)'}
											</p>
										</LayerCard.Well>
									))}
								</div>
							</LayerCard.Body>
						) : (
							<LayerCard.Empty title="No Playground Session Selected" />
						)}
					</LayerCard>

					<LayerCard padding="md">
						<LayerCard.Header divided>
							<LayerCard.Title>Persisted Playground History ({sessions.length})</LayerCard.Title>
						</LayerCard.Header>
						<LayerCard.Body className="space-y-2 pt-3">
							{sessions.length === 0 ? (
								<p className="text-xs text-basalt-muted-foreground">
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
										className="w-full justify-between"
									>
										<span className="truncate">{sess.title}</span>
										<span className="tabular-nums text-xs text-basalt-muted-foreground">
											{sess.outputs.length} targets ·{' '}
											{new Date(sess.createdAt).toLocaleTimeString()}
										</span>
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
