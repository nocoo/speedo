import type {
	AsrModelAdapter,
	EvalInvokeConfig,
	LarkyKeySource,
	ProviderCapabilities,
	SampleInvokeMeta,
	StreamNormalizedEvent,
	StreamSessionHandle,
} from '@speedo/shared'

import {
	buildLarkyAuthHeaders,
	buildLarkyMaiStreamUrl,
	isAllowedLarkyGatewayUrl,
	normalizeLarkyGatewayUrl,
} from './larky-auth.ts'

export interface StreamSocketLike {
	readonly readyState: number
	send(data: string): void
	close(code?: number, reason?: string): void
	addEventListener(
		type: string,
		listener: (event: { data?: unknown; message?: unknown }) => void,
	): void
}

export interface AzureMaiStreamAdapterOptions {
	providerId?: string
	baseUrl: string
	apiKey: string
	keySource?: LarkyKeySource
	streamingDeployment?: string
	wsFactory?: (url: string, headers: Record<string, string>) => StreamSocketLike
	drainQuietMs?: number
	drainEmptyMs?: number
	drainMaxMs?: number
	handshakeTimeoutMs?: number
}

class PcmSilenceSegmenter {
	private speechActive = false
	private silentMs = 0
	private readonly triggerMs: number
	private readonly rmsThreshold: number

	constructor(triggerMs = 850, rmsThreshold = 0.01) {
		this.triggerMs = triggerMs
		this.rmsThreshold = rmsThreshold
	}

	push(pcmBytes: Uint8Array, sampleRate: number): boolean {
		const sampleCount = Math.floor(pcmBytes.byteLength / 2)
		if (sampleCount === 0) return false
		const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength)
		let sumSq = 0
		for (let i = 0; i < sampleCount; i++) {
			const val = view.getInt16(i * 2, true) / 32768
			sumSq += val * val
		}
		const rms = Math.sqrt(sumSq / sampleCount)
		const frameMs = (sampleCount / sampleRate) * 1000
		if (rms >= this.rmsThreshold) {
			this.speechActive = true
			this.silentMs = 0
			return false
		}
		if (!this.speechActive) return false
		this.silentMs += frameMs
		if (this.silentMs >= this.triggerMs) {
			this.speechActive = false
			this.silentMs = 0
			return true
		}
		return false
	}
}

export function dedupeHypothesis(confirmed: string, hypothesis: string): string {
	const c = confirmed.trim()
	const h = hypothesis.trim()
	if (!c || !h) return h
	if (h.startsWith(c)) return h.slice(c.length).trimStart()
	const maxOverlap = Math.min(c.length, h.length)
	for (let k = maxOverlap; k >= 2; k--) {
		if (c.endsWith(h.slice(0, k))) {
			return h.slice(k).trimStart()
		}
	}
	return h
}

export function joinStreamSegments(parts: readonly string[]): string {
	let out = ''
	for (const raw of parts) {
		const seg = raw.trim()
		if (!seg) continue
		if (!out) {
			out = seg
			continue
		}
		const prevChar = out[out.length - 1] ?? ''
		const nextChar = seg[0] ?? ''
		const needSpace = /[A-Za-z0-9.,!?;:]$/.test(prevChar) && /^[A-Za-z0-9]/.test(nextChar)
		out = needSpace ? `${out} ${seg}` : `${out}${seg}`
	}
	return out
}

export class AzureMaiStreamAdapter implements AsrModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'azure-mai-realtime-ws'
	readonly displayName: string
	readonly modelName = 'MAI-Transcribe-2-Streaming'
	readonly modelVersion: string
	readonly location = 'cloud' as const
	readonly capabilities: ProviderCapabilities = {
		supportsBatch: false,
		supportsStreaming: true,
		supportsPartials: true,
		vadModes: ['server_vad', 'client_rms'],
		supportsDiarization: false,
		diarization: { mode: 'none' },
		supportsWordTimestamps: false,
		supportsContextualBiasing: false,
		outputsFormattedText: true,
		itnToggleable: false,
		supportsCleanMode: false,
		supportsCodeSwitching: true,
		supportsAutoLid: true,
		supportedSampleRates: [16000],
	}

	private readonly baseUrl: string
	private readonly apiKey: string
	private readonly streamingDeployment: string
	private readonly wsFactory: (url: string, headers: Record<string, string>) => StreamSocketLike
	private readonly drainQuietMs: number
	private readonly drainEmptyMs: number
	private readonly drainMaxMs: number
	private readonly handshakeTimeoutMs: number

	constructor(options: AzureMaiStreamAdapterOptions) {
		this.baseUrl = normalizeLarkyGatewayUrl(options.baseUrl)
		this.apiKey = options.apiKey.trim()
		this.streamingDeployment = options.streamingDeployment?.trim() || 'mai-transcribe-2-streaming'
		this.providerId = options.providerId?.trim() || 'azure-mai-2-stream'
		this.modelVersion = this.streamingDeployment
		this.displayName = 'Azure MAI-Transcribe-2 (Streaming)'
		this.wsFactory =
			options.wsFactory ??
			((url, headers) =>
				new WebSocket(url, {
					headers,
				} as unknown as string[]) as unknown as StreamSocketLike)
		this.drainQuietMs = options.drainQuietMs ?? 350
		this.drainEmptyMs = options.drainEmptyMs ?? 700
		this.drainMaxMs = options.drainMaxMs ?? 4500
		this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 15_000
	}

	async openStreamSession(
		sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<StreamSessionHandle> {
		if (!isAllowedLarkyGatewayUrl(this.baseUrl)) {
			throw new Error(
				`Invalid or unconfigured Larky MAI gateway URL '${this.baseUrl}'. Configure it via LARKY_MAI_BASE_URL, ~/.config/larky/keys/speedo.env, or Settings.`,
			)
		}
		if (!this.apiKey) {
			throw new Error(
				'Larky API key is not configured. Set LARKY_API_KEY, configure Settings, or provision ~/.config/larky/keys/speedo.env.',
			)
		}

		const url = buildLarkyMaiStreamUrl(this.baseUrl)
		const ws = this.wsFactory(url, buildLarkyAuthHeaders(this.apiKey))

		const queue: StreamNormalizedEvent[] = []
		let closed = false
		let notify: (() => void) | null = null
		const pushEvent = (ev: StreamNormalizedEvent) => {
			if (closed) return
			queue.push(ev)
			if (notify) {
				const fn = notify
				notify = null
				fn()
			}
		}
		const closeQueue = () => {
			if (closed) return
			closed = true
			if (notify) {
				const fn = notify
				notify = null
				fn()
			}
		}

		const vadMode = config.vadMode ?? 'client_rms'
		const segmenter = vadMode === 'client_rms' ? new PcmSilenceSegmenter() : null
		let sawServerEndpoint = false
		interface ItemStreamState {
			deltas: string[]
			intermediate: string
			finalText: string | null
		}
		const items = new Map<string, ItemStreamState>()
		let anonSeq = 0
		const resolveItemKey = (msg: Record<string, unknown>): string => {
			if (typeof msg.item_id === 'string' && msg.item_id.trim()) {
				return msg.item_id.trim()
			}
			return `__anon_${anonSeq}`
		}
		const getOrCreateItem = (key: string): ItemStreamState => {
			let item = items.get(key)
			if (!item) {
				item = { deltas: [], intermediate: '', finalText: null }
				items.set(key, item)
			}
			return item
		}
		const hasPendingSpeech = (): boolean => {
			for (const item of items.values()) {
				if (item.finalText === null && (item.deltas.length > 0 || item.intermediate.length > 0)) {
					return true
				}
			}
			return false
		}
		let finishing = false
		let onServerDrainActivity: ((kind: 'completed' | 'empty_commit' | 'activity') => void) | null =
			null

		const buildCumulative = () => {
			const segments: string[] = []
			for (const item of items.values()) {
				if (item.finalText !== null) {
					if (item.finalText) segments.push(item.finalText)
					continue
				}
				const confirmed = item.deltas.join('')
				const hyp = dedupeHypothesis(confirmed, item.intermediate)
				const active = `${confirmed.trimStart()}${hyp}`.trim()
				if (active) segments.push(active)
			}
			return joinStreamSegments(segments)
		}

		await new Promise<void>((resolveReady, rejectReady) => {
			let settled = false
			const timer = setTimeout(() => {
				if (settled) return
				settled = true
				ws.close(1000, 'handshake-timeout')
				rejectReady(new Error('Timed out waiting for MAI realtime session.updated'))
			}, this.handshakeTimeoutMs)

			const onAbort = () => {
				if (!settled) {
					settled = true
					clearTimeout(timer)
					ws.close(1000, 'aborted')
					rejectReady(new DOMException('Aborted', 'AbortError'))
				}
			}
			signal.addEventListener('abort', onAbort, { once: true })

			ws.addEventListener('error', (errEv) => {
				const msg =
					typeof errEv.message === 'string' && errEv.message
						? errEv.message
						: 'MAI realtime WebSocket error'
				if (!settled) {
					settled = true
					clearTimeout(timer)
					signal.removeEventListener('abort', onAbort)
					rejectReady(new Error(msg))
				} else {
					pushEvent({
						type: 'error',
						cumulativeText: buildCumulative(),
						isFinal: false,
						receivedAtMonoMs: performance.now(),
						rawPayload: { error: msg },
					})
					closeQueue()
				}
			})

			ws.addEventListener('close', () => {
				if (!settled) {
					settled = true
					clearTimeout(timer)
					signal.removeEventListener('abort', onAbort)
					rejectReady(new Error('MAI realtime WebSocket closed before session.updated'))
				} else {
					if (!finishing && !signal.aborted) {
						pushEvent({
							type: 'error',
							cumulativeText: buildCumulative(),
							isFinal: false,
							receivedAtMonoMs: performance.now(),
							rawPayload: {
								error: 'MAI realtime WebSocket closed prematurely mid-stream',
							},
						})
					}
					closeQueue()
				}
			})

			ws.addEventListener('open', () => {
				const transcription: Record<string, string> = {
					model: this.streamingDeployment,
				}
				if (config.language && config.language !== 'multi') {
					transcription.language = config.language
				}
				const turnDetection =
					vadMode === 'server_vad'
						? {
								type: 'server_vad',
								threshold: 0.5,
								prefix_padding_ms: 300,
								silence_duration_ms: 500,
							}
						: null
				ws.send(
					JSON.stringify({
						type: 'session.update',
						event_id: 'speedo-cfg-1',
						session: {
							type: 'transcription',
							audio: {
								input: {
									format: { type: 'audio/pcm', rate: sampleMeta.sampleRate },
									transcription,
									turn_detection: turnDetection,
									noise_reduction: null,
								},
							},
						},
					}),
				)
			})

			ws.addEventListener('message', (msgEv) => {
				let msg: Record<string, unknown>
				try {
					msg = JSON.parse(String(msgEv.data ?? '')) as Record<string, unknown>
				} catch {
					return
				}
				const type = typeof msg.type === 'string' ? msg.type : ''
				if (type === 'session.updated') {
					if (!settled) {
						settled = true
						clearTimeout(timer)
						signal.removeEventListener('abort', onAbort)
						resolveReady()
					}
					return
				}

				if (type === 'error' || type.endsWith('.failed')) {
					const errObj = (msg.error ?? msg) as Record<string, unknown>
					const code = String(errObj.code ?? '')
					const errMsg = String(errObj.message ?? '')
					if (
						code === 'input_audio_buffer_commit_empty' ||
						errMsg.toLowerCase().includes('buffer is empty')
					) {
						if (finishing) onServerDrainActivity?.('empty_commit')
						return
					}
					pushEvent({
						type: 'error',
						cumulativeText: buildCumulative(),
						isFinal: false,
						receivedAtMonoMs: performance.now(),
						rawPayload: msg,
					})
					return
				}

				const nowMono = performance.now()
				if (type.endsWith('input_audio_transcription.delta')) {
					const chunk =
						typeof msg.delta === 'string'
							? msg.delta
							: typeof msg.transcript === 'string'
								? msg.transcript
								: ''
					if (chunk) {
						const item = getOrCreateItem(resolveItemKey(msg))
						item.deltas.push(chunk)
						const confirmed = item.deltas.join('')
						if (item.intermediate) {
							const trimmed = dedupeHypothesis(confirmed, item.intermediate)
							item.intermediate = trimmed.length < item.intermediate.length ? trimmed : ''
						}
						pushEvent({
							type: 'partial',
							cumulativeText: buildCumulative(),
							segmentText: `${confirmed.trimStart()}${dedupeHypothesis(confirmed, item.intermediate)}`,
							isFinal: false,
							receivedAtMonoMs: nowMono,
							rawPayload: msg,
						})
						if (finishing) onServerDrainActivity?.('activity')
					}
				} else if (type.endsWith('.intermediate')) {
					const nextInt =
						typeof msg.intermediate === 'string'
							? msg.intermediate
							: typeof msg.transcript === 'string'
								? msg.transcript
								: ''
					const item = getOrCreateItem(resolveItemKey(msg))
					item.intermediate = nextInt
					const cum = buildCumulative()
					if (cum) {
						pushEvent({
							type: 'partial',
							cumulativeText: cum,
							isFinal: false,
							receivedAtMonoMs: nowMono,
							rawPayload: msg,
						})
					}
					if (finishing) onServerDrainActivity?.('activity')
				} else if (type === 'input_audio_buffer.speech_stopped') {
					sawServerEndpoint = true
					pushEvent({
						type: 'endpoint',
						cumulativeText: buildCumulative(),
						isFinal: false,
						receivedAtMonoMs: nowMono,
						rawPayload: msg,
					})
					if (finishing) onServerDrainActivity?.('activity')
				} else if (type.endsWith('input_audio_transcription.completed')) {
					const hasExplicitItemId = typeof msg.item_id === 'string' && msg.item_id.trim().length > 0
					const key = resolveItemKey(msg)
					const existing = items.get(key)
					const rawTranscript = typeof msg.transcript === 'string' ? msg.transcript : ''
					let text = rawTranscript.trim()
					if (text) {
						const item = getOrCreateItem(key)
						item.deltas = []
						item.intermediate = ''
						item.finalText = text
					} else if (existing) {
						text = existing.deltas.join('').trim()
						existing.deltas = []
						existing.intermediate = ''
						existing.finalText = text
					}
					if (!hasExplicitItemId) {
						anonSeq++
					}
					pushEvent({
						type: 'final',
						cumulativeText: buildCumulative(),
						segmentText: text,
						isFinal: true,
						receivedAtMonoMs: nowMono,
						rawPayload: msg,
					})
					if (finishing) onServerDrainActivity?.('completed')
				}
			})
		})

		const abortListener = () => {
			ws.close(1000, 'aborted')
			closeQueue()
		}
		signal.addEventListener('abort', abortListener, { once: true })
		const { drainMaxMs, drainEmptyMs, drainQuietMs } = this

		return {
			async sendAudioChunk(pcmChunk: Uint8Array, _seq: number): Promise<void> {
				if (ws.readyState !== 1) {
					throw new Error(
						`MAI realtime WebSocket is not open during audio streaming (readyState=${ws.readyState})`,
					)
				}
				const b64 = Buffer.from(pcmChunk.buffer, pcmChunk.byteOffset, pcmChunk.byteLength).toString(
					'base64',
				)
				ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: b64 }))
				if (segmenter?.push(pcmChunk, sampleMeta.sampleRate)) {
					ws.send(JSON.stringify({ type: 'input_audio_buffer.commit' }))
				}
			},
			async finishAudio(): Promise<void> {
				finishing = true
				const shouldSendFinalCommit =
					ws.readyState === 1 &&
					(vadMode === 'client_rms' || hasPendingSpeech() || !sawServerEndpoint)
				if (shouldSendFinalCommit) {
					ws.send(JSON.stringify({ type: 'input_audio_buffer.commit' }))
				}
				if (ws.readyState === 1 && (shouldSendFinalCommit || hasPendingSpeech())) {
					// Drain post-EOS transcription.completed responses cleanly before closing the socket,
					// rather than disconnecting after an arbitrary fixed sleep that truncates trailing finals.
					await new Promise<void>((resolveDrain) => {
						let done = false
						const finish = () => {
							if (done) return
							done = true
							clearTimeout(maxTimer)
							clearTimeout(idleTimer)
							resolveDrain()
						}
						const maxTimer = setTimeout(finish, drainMaxMs)
						let idleTimer = setTimeout(finish, hasPendingSpeech() ? drainMaxMs : drainEmptyMs)
						onServerDrainActivity = (kind) => {
							clearTimeout(idleTimer)
							if (kind === 'empty_commit' && !hasPendingSpeech()) {
								finish()
								return
							}
							idleTimer = setTimeout(finish, drainQuietMs)
						}
					})
				}
				if (!sawServerEndpoint || hasPendingSpeech()) {
					pushEvent({
						type: 'endpoint',
						cumulativeText: buildCumulative(),
						isFinal: true,
						receivedAtMonoMs: performance.now(),
						rawPayload: { endpoint: 'eos_drain_complete' },
					})
				}
				signal.removeEventListener('abort', abortListener)
				try {
					ws.close(1000, 'done')
				} catch {
					// Ignore close errors on already-closed sockets
				}
				closeQueue()
			},
			async abort(): Promise<void> {
				signal.removeEventListener('abort', abortListener)
				try {
					ws.close(1000, 'aborted')
				} catch {
					// Ignore close errors
				}
				closeQueue()
			},
			events(): AsyncIterable<StreamNormalizedEvent> {
				return {
					async *[Symbol.asyncIterator]() {
						while (true) {
							while (queue.length > 0) {
								const next = queue.shift()
								if (next) yield next
							}
							if (closed) return
							await new Promise<void>((resolve) => {
								notify = resolve
							})
						}
					},
				}
			},
		}
	}
}
