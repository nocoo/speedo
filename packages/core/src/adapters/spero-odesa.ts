import type {
	AsrModelAdapter,
	BatchRawOutput,
	EvalInvokeConfig,
	ProviderCapabilities,
	SampleInvokeMeta,
	StreamNormalizedEvent,
	StreamSessionHandle,
} from '@speedo/shared'

import { joinStreamSegments, type StreamSocketLike } from './azure-mai-stream.ts'
import { fetchWithRetry } from './http-retry.ts'

export interface SperoOdesaAdapterOptions {
	providerId?: string
	baseUrl?: string
	model?: string
	apiKey: string
	keySource?: 'settings' | 'env' | 'none'
	fetchImpl?: typeof globalThis.fetch
	wsFactory?: (url: string, headers: Record<string, string>) => StreamSocketLike
	drainQuietMs?: number
	drainMaxMs?: number
	handshakeTimeoutMs?: number
}

interface SperoBatchResponse {
	text?: string
	language?: string
	duration?: number
	segments?: Array<{ start?: number; end?: number; text?: string }>
}

interface SperoTranscriptEvent {
	type?: string
	is_final?: boolean
	text?: string
	stable?: string
	error?: { message?: string } | string
}

export function buildSperoStreamWsUrl(
	baseUrl: string,
	params?: { model?: string; language?: string; smartFormat?: boolean },
): string {
	const cleaned = (baseUrl.trim() || 'https://api.spero.audio/v1').replace(/\/+$/, '')
	const parsed = new URL(cleaned)
	const proto = parsed.protocol === 'http:' ? 'ws:' : 'wss:'
	const basePath = parsed.pathname.replace(/\/+$/, '')
	const qs = new URLSearchParams()
	if (params?.model) qs.set('model', params.model)
	if (params?.language) qs.set('language', params.language)
	if (params?.smartFormat !== undefined) qs.set('smart_format', String(params.smartFormat))
	const query = qs.toString()
	return `${proto}//${parsed.host}${basePath}/audio/stream${query ? `?${query}` : ''}`
}

export function upsamplePcm16Mono8kTo16k(pcm8k: Uint8Array): Uint8Array {
	const inSamples = Math.floor(pcm8k.byteLength / 2)
	if (inSamples === 0) return new Uint8Array(0)
	const inView = new DataView(pcm8k.buffer, pcm8k.byteOffset, pcm8k.byteLength)
	const out = new Uint8Array(inSamples * 4)
	const outView = new DataView(out.buffer)
	for (let i = 0; i < inSamples; i++) {
		const s0 = inView.getInt16(i * 2, true)
		const s1 = i + 1 < inSamples ? inView.getInt16((i + 1) * 2, true) : s0
		const mid = Math.round((s0 + s1) / 2)
		outView.setInt16(i * 4, s0, true)
		outView.setInt16(i * 4 + 2, mid, true)
	}
	return out
}

function resolveSperoLanguageParam(lang?: string): string {
	const trimmed = lang?.trim().toLowerCase() ?? ''
	if (
		!trimmed ||
		trimmed === 'auto' ||
		trimmed === 'multi' ||
		trimmed === 'zh-en' ||
		trimmed === 'none'
	) {
		return 'auto'
	}
	return trimmed
}

export class SperoOdesaAdapter implements AsrModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'spero-odesa'
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location = 'cloud' as const
	readonly capabilities: ProviderCapabilities = {
		supportsBatch: true,
		supportsStreaming: true,
		supportsPartials: true,
		vadModes: ['server_eot'],
		maxAudioDurationSec: 3600,
		maxFileSizeMb: 25,
		supportsDiarization: false,
		diarization: { mode: 'none' },
		supportsWordTimestamps: false,
		supportsContextualBiasing: true,
		hotwordMaxTerms: null,
		hotwordLimitLabel: '1,000 chars',
		hotwordMechanism: 'prompt',
		outputsFormattedText: true,
		itnToggleable: true,
		supportsCleanMode: false,
		supportsCodeSwitching: true,
		supportsAutoLid: true,
		supportedSampleRates: [16000],
	}

	private readonly baseUrl: string
	private readonly apiKey: string
	private readonly keySource: 'settings' | 'env' | 'none'
	private readonly fetchFn: typeof globalThis.fetch
	private readonly wsFactory: (url: string, headers: Record<string, string>) => StreamSocketLike
	private readonly drainQuietMs: number
	private readonly drainMaxMs: number
	private readonly handshakeTimeoutMs: number

	constructor(options: SperoOdesaAdapterOptions) {
		this.providerId = options.providerId?.trim() || 'odesa-1-pro'
		this.modelName = options.model?.trim() || 'odesa-1-pro'
		this.modelVersion = this.modelName
		this.displayName =
			this.modelName === 'odesa-1-pro' ? 'Odesa-1 Pro' : `Spero (${this.modelName})`
		this.baseUrl = (options.baseUrl?.trim() || 'https://api.spero.audio/v1').replace(/\/+$/, '')
		this.apiKey = options.apiKey.trim()
		this.keySource = options.keySource ?? (this.apiKey ? 'settings' : 'none')
		this.fetchFn = options.fetchImpl ?? globalThis.fetch
		this.wsFactory =
			options.wsFactory ??
			((url, headers) =>
				new WebSocket(url, { headers } as unknown as string) as unknown as StreamSocketLike)
		this.drainQuietMs = options.drainQuietMs ?? 400
		this.drainMaxMs = options.drainMaxMs ?? 4000
		this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 15_000
	}

	async warmup(sampleWavBuffer: Uint8Array, config: EvalInvokeConfig): Promise<void> {
		const controller = new AbortController()
		const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 30_000)
		try {
			await this.transcribeBatch(
				sampleWavBuffer,
				{ sampleId: '__warmup__', durationMs: 1000, sampleRate: 16000 },
				config,
				controller.signal,
			)
		} finally {
			clearTimeout(timer)
		}
	}

	async transcribeBatch(
		wavBuffer: Uint8Array,
		sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<BatchRawOutput> {
		if (!this.apiKey) {
			throw new Error(
				`Spero API key is not configured for ${this.providerId} (set it in Settings or SPERO_API_KEY)`,
			)
		}

		const copy = new Uint8Array(wavBuffer.byteLength)
		copy.set(wavBuffer)
		const form = new FormData()
		form.append('file', new Blob([copy], { type: 'audio/wav' }), `${sampleMeta.sampleId}.wav`)
		form.append('model', this.modelName)
		form.append('response_format', 'verbose_json')
		form.append('language', resolveSperoLanguageParam(config.language))
		form.append('smart_format', String(config.enableItn ?? true))
		form.append('transcription_mode', 'verbatim')
		if (config.hotwords && config.hotwords.length > 0) {
			form.append('prompt', config.hotwords.join(', ').slice(0, 1000))
		}

		const endpoint = `${this.baseUrl}/audio/transcriptions`
		const res = await fetchWithRetry(
			() =>
				this.fetchFn(endpoint, {
					method: 'POST',
					headers: {
						Authorization: `Bearer ${this.apiKey}`,
					},
					redirect: 'manual',
					body: form,
					signal,
				}),
			{ signal },
		)

		if (!res.ok) {
			const detail = (await res.text()).slice(0, 300)
			throw new Error(`Spero Odesa HTTP ${res.status}: ${detail}`)
		}

		const payload = (await res.json()) as SperoBatchResponse
		return {
			text: (payload.text ?? '').trim(),
			rawPayload: {
				keySource: this.keySource,
				body: payload,
			},
		}
	}

	async openStreamSession(
		sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<StreamSessionHandle> {
		if (!this.apiKey) {
			throw new Error(
				`Spero API key is not configured for ${this.providerId} (set it in Settings or SPERO_API_KEY)`,
			)
		}

		const wsUrl = buildSperoStreamWsUrl(this.baseUrl, {
			model: this.modelName,
			language: resolveSperoLanguageParam(config.language),
			smartFormat: config.enableItn ?? true,
		})
		const ws = this.wsFactory(wsUrl, { Authorization: `Bearer ${this.apiKey}` })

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

		const committedSegments: string[] = []
		let activeText = ''
		let finishing = false
		let onDrainActivity: ((isFinal: boolean) => void) | null = null

		const buildCumulative = (interim = ''): string => {
			const parts = interim.trim() ? [...committedSegments, interim.trim()] : committedSegments
			return joinStreamSegments(parts)
		}

		await new Promise<void>((resolveReady, rejectReady) => {
			let settled = false
			const finishHandshake = (err?: Error) => {
				if (settled) return
				settled = true
				clearTimeout(timer)
				signal.removeEventListener('abort', onAbort)
				if (err) rejectReady(err)
				else resolveReady()
			}

			const timer = setTimeout(() => {
				ws.close(1000, 'handshake-timeout')
				finishHandshake(new Error('Timed out waiting for Spero WebSocket open'))
			}, this.handshakeTimeoutMs)

			const onAbort = () => {
				ws.close(1000, 'aborted')
				finishHandshake(new DOMException('Aborted', 'AbortError'))
			}
			signal.addEventListener('abort', onAbort, { once: true })

			ws.addEventListener('open', () => {
				finishHandshake()
			})

			ws.addEventListener('error', (errEv) => {
				const msg =
					typeof errEv.message === 'string' && errEv.message
						? errEv.message
						: 'Spero WebSocket error'
				if (!settled) {
					finishHandshake(new Error(msg))
				} else {
					pushEvent({
						type: 'error',
						cumulativeText: buildCumulative(activeText),
						isFinal: false,
						receivedAtMonoMs: performance.now(),
						rawPayload: { error: msg },
					})
					closeQueue()
				}
			})

			ws.addEventListener('close', () => {
				if (!settled) {
					finishHandshake(new Error('Spero WebSocket closed before open'))
				} else {
					closeQueue()
				}
			})

			ws.addEventListener('message', (msgEv) => {
				const nowMono = performance.now()
				let msg: SperoTranscriptEvent
				try {
					msg = JSON.parse(String(msgEv.data ?? '')) as SperoTranscriptEvent
				} catch {
					return
				}
				if (msg.error) {
					const errText =
						typeof msg.error === 'string' ? msg.error : (msg.error.message ?? 'Spero stream error')
					pushEvent({
						type: 'error',
						cumulativeText: buildCumulative(activeText),
						isFinal: false,
						receivedAtMonoMs: nowMono,
						rawPayload: { error: errText, raw: msg },
					})
					return
				}
				const isTranscriptEvent =
					msg.type === 'transcript' || msg.type === 'partial' || msg.type === 'final'
				if (!isTranscriptEvent) return
				const isFinal = msg.type === 'final' || (msg.type === 'transcript' && Boolean(msg.is_final))
				const segText = (msg.text ?? '').trim()
				if (isFinal) {
					if (segText) committedSegments.push(segText)
					activeText = ''
					pushEvent({
						type: 'final',
						cumulativeText: buildCumulative(),
						segmentText: segText,
						isFinal: true,
						receivedAtMonoMs: nowMono,
						rawPayload: msg,
					})
					if (finishing) onDrainActivity?.(true)
				} else if (segText) {
					activeText = segText
					pushEvent({
						type: 'partial',
						cumulativeText: buildCumulative(activeText),
						segmentText: activeText,
						isFinal: false,
						receivedAtMonoMs: nowMono,
						rawPayload: msg,
					})
					if (finishing) onDrainActivity?.(false)
				}
			})
		})

		const abortListener = () => {
			ws.close(1000, 'aborted')
			closeQueue()
		}
		signal.addEventListener('abort', abortListener, { once: true })
		const { drainMaxMs, drainQuietMs } = this

		return {
			async sendAudioChunk(pcmChunk: Uint8Array, _seq: number): Promise<void> {
				if (ws.readyState !== 1) return
				const wireBytes =
					sampleMeta.sampleRate === 8000 ? upsamplePcm16Mono8kTo16k(pcmChunk) : pcmChunk
				if (wireBytes.byteLength === 0) return
				;(ws as unknown as { send(data: string | Uint8Array): void }).send(wireBytes)
			},
			async finishAudio(): Promise<void> {
				finishing = true
				if (ws.readyState === 1) {
					ws.send(JSON.stringify({ type: 'control', action: 'finalize' }))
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
						let idleTimer = setTimeout(finish, drainQuietMs)
						onDrainActivity = (isFinal) => {
							clearTimeout(idleTimer)
							if (isFinal) {
								idleTimer = setTimeout(finish, Math.min(150, drainQuietMs))
							} else {
								idleTimer = setTimeout(finish, drainQuietMs)
							}
						}
					})
				}
				pushEvent({
					type: 'endpoint',
					cumulativeText: buildCumulative(activeText),
					isFinal: true,
					receivedAtMonoMs: performance.now(),
					rawPayload: { endpoint: 'spero_finalize_complete' },
				})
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
