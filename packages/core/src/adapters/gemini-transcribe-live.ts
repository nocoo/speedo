import type {
	AsrModelAdapter,
	EvalInvokeConfig,
	ProviderCapabilities,
	SampleInvokeMeta,
	StreamNormalizedEvent,
	StreamSessionHandle,
} from '@speedo/shared'

import { mapGeminiLanguageCodes } from './gemini-transcribe-batch.ts'

export interface GeminiWsLike {
	readyState: number
	send(data: string): void
	close(code?: number, reason?: string): void
	addEventListener(type: string, listener: (ev: unknown) => void): void
	removeEventListener(type: string, listener: (ev: unknown) => void): void
}

export interface GeminiTranscribeLiveAdapterOptions {
	providerId: string
	model: string
	baseUrl?: string
	apiKey: string
	keySource?: 'settings' | 'env' | 'magpie' | 'none'
	createWebSocket?: (url: string) => GeminiWsLike
}

interface GeminiLiveServerMessage {
	setupComplete?: Record<string, unknown>
	serverContent?: {
		interimInputTranscription?: { text?: string }
		inputTranscription?: { text?: string; languageCode?: string }
		generationComplete?: boolean
		turnComplete?: boolean
	}
	voiceActivity?: {
		type?: string
		audioOffset?: string
	}
	error?: { message?: string; code?: number }
}

export function buildGeminiLiveWsUrl(baseUrl: string, apiKey: string): string {
	const cleaned = (baseUrl.trim() || 'https://generativelanguage.googleapis.com/v1beta').replace(
		/\/+$/,
		'',
	)
	const parsed = new URL(cleaned)
	const proto = parsed.protocol === 'http:' ? 'ws:' : 'wss:'
	return `${proto}//${parsed.host}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`
}

function joinLiveSegments(segments: readonly string[], interim = ''): string {
	const list = [...segments, ...(interim.trim() ? [interim.trim()] : [])]
	let acc = ''
	for (const seg of list) {
		const piece = seg.trim()
		if (!piece) continue
		if (!acc) {
			acc = piece
			continue
		}
		const prevChar = acc[acc.length - 1] ?? ''
		const nextChar = piece[0] ?? ''
		const bothCjk =
			/[\u4e00-\u9fff\u3040-\u30ff]/.test(prevChar) && /[\u4e00-\u9fff\u3040-\u30ff]/.test(nextChar)
		acc += bothCjk ? piece : ` ${piece}`
	}
	return acc
}

async function decodeWsFrame(data: unknown): Promise<string> {
	if (typeof data === 'string') return data
	if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8')
	if (ArrayBuffer.isView(data)) {
		return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8')
	}
	if (typeof Blob !== 'undefined' && data instanceof Blob) {
		return await data.text()
	}
	return String(data ?? '')
}

export class GeminiTranscribeLiveAdapter implements AsrModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'gemini-transcribe-live'
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location = 'cloud' as const
	readonly capabilities: ProviderCapabilities = {
		supportsBatch: false,
		supportsStreaming: true,
		supportsPartials: true,
		vadModes: ['server_vad'],
		supportsDiarization: false,
		diarization: { mode: 'none' },
		supportsWordTimestamps: false,
		supportsContextualBiasing: true,
		hotwordMaxTerms: 1000,
		hotwordLimitLabel: 'Up to 1,000 terms',
		hotwordMechanism: 'custom_vocabulary',
		outputsFormattedText: true,
		itnToggleable: false,
		supportsCleanMode: false,
		supportsCodeSwitching: true,
		supportsAutoLid: false,
		supportedSampleRates: [8000, 16000],
	}

	private readonly baseUrl: string
	private readonly apiKey: string
	private readonly createWebSocket: (url: string) => GeminiWsLike

	constructor(options: GeminiTranscribeLiveAdapterOptions) {
		this.providerId = options.providerId.trim()
		this.modelName = options.model.trim()
		this.modelVersion = this.modelName
		this.displayName =
			this.modelName === 'gemini-transcribe-live-1'
				? 'Gemini Transcribe Live 1'
				: `Gemini Transcribe Live (${this.modelName})`
		this.baseUrl = (
			options.baseUrl?.trim() || 'https://generativelanguage.googleapis.com/v1beta'
		).replace(/\/+$/, '')
		this.apiKey = options.apiKey.trim()
		this.createWebSocket = options.createWebSocket ?? ((url) => new WebSocket(url))
	}

	async openStreamSession(
		sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<StreamSessionHandle> {
		if (!this.apiKey) {
			throw new Error(
				`Gemini API key is not configured for ${this.providerId} (set it in Settings, GEMINI_API_KEY, or ~/.config/magpie/providers.json)`,
			)
		}
		if (signal.aborted) {
			throw new DOMException('Aborted before opening Gemini Live session', 'AbortError')
		}

		const wsUrl = buildGeminiLiveWsUrl(this.baseUrl, this.apiKey)
		const ws = this.createWebSocket(wsUrl)
		const languageCodes = mapGeminiLanguageCodes(config.language)
		const hotwords = config.hotwords?.map((w) => w.trim()).filter(Boolean) ?? []
		const inputAudioTranscription: Record<string, unknown> = {
			...(languageCodes ? { languageCodes } : {}),
			...(hotwords.length > 0 ? { customVocabulary: hotwords.slice(0, 1000) } : {}),
		}

		const eventQueue: StreamNormalizedEvent[] = []
		let wakeConsumer: (() => void) | null = null
		let finished = false
		let finishRequested = false
		let serverCompleted = false
		let drainTimer: ReturnType<typeof setTimeout> | null = null
		const committedSegments: string[] = []
		let activeInterim = ''

		const notify = () => {
			wakeConsumer?.()
			wakeConsumer = null
		}
		const pushEvent = (ev: StreamNormalizedEvent) => {
			if (finished) return
			eventQueue.push(ev)
			notify()
		}
		const closeStream = () => {
			if (finished) return
			finished = true
			if (drainTimer) {
				clearTimeout(drainTimer)
				drainTimer = null
			}
			notify()
		}

		await new Promise<void>((resolve, reject) => {
			let settled = false
			const timeoutMs = Math.min(config.timeoutMs ?? 20_000, 20_000)
			const hsTimer = setTimeout(() => {
				if (settled) return
				settled = true
				ws.close()
				reject(new Error('Gemini Transcribe Live handshake timed out'))
			}, timeoutMs)

			const finishHandshake = (err?: Error) => {
				if (settled) return
				settled = true
				clearTimeout(hsTimer)
				signal.removeEventListener('abort', onAbort)
				if (err) reject(err)
				else resolve()
			}

			const onAbort = () => {
				finishHandshake(new DOMException('Gemini Live handshake aborted', 'AbortError'))
				ws.close()
			}
			signal.addEventListener('abort', onAbort, { once: true })

			ws.addEventListener('open', () => {
				ws.send(
					JSON.stringify({
						setup: {
							model: `models/${this.modelName}`,
							generationConfig: { responseModalities: ['TEXT'] },
							inputAudioTranscription,
						},
					}),
				)
			})

			ws.addEventListener('message', (rawEv) => {
				const recvMono = performance.now()
				void decodeWsFrame((rawEv as { data?: unknown }).data)
					.then((text) => {
						if (!text) return
						const msg = JSON.parse(text) as GeminiLiveServerMessage
						if (msg.setupComplete) {
							finishHandshake()
							return
						}
						if (msg.error) {
							pushEvent({
								type: 'error',
								cumulativeText: joinLiveSegments(committedSegments, activeInterim),
								isFinal: true,
								receivedAtMonoMs: recvMono,
								rawPayload: msg,
							})
							if (!settled) {
								finishHandshake(new Error(msg.error.message ?? 'Gemini Live error'))
							}
							closeStream()
							return
						}

						const sc = msg.serverContent
						if (sc?.interimInputTranscription?.text !== undefined) {
							activeInterim = sc.interimInputTranscription.text
							const cumulative = joinLiveSegments(committedSegments, activeInterim)
							if (cumulative) {
								pushEvent({
									type: 'partial',
									cumulativeText: cumulative,
									segmentText: activeInterim,
									isFinal: false,
									receivedAtMonoMs: recvMono,
									rawPayload: msg,
								})
							}
						}

						if (sc?.inputTranscription?.text !== undefined) {
							const finalSeg = sc.inputTranscription.text.trim()
							if (finalSeg) committedSegments.push(finalSeg)
							activeInterim = ''
							pushEvent({
								type: 'final',
								cumulativeText: joinLiveSegments(committedSegments),
								segmentText: finalSeg,
								isFinal: true,
								receivedAtMonoMs: recvMono,
								rawPayload: msg,
							})
						}

						if (msg.voiceActivity?.type === 'ACTIVITY_END') {
							pushEvent({
								type: 'endpoint',
								cumulativeText: joinLiveSegments(committedSegments, activeInterim),
								isFinal: false,
								receivedAtMonoMs: recvMono,
								rawPayload: msg,
							})
						}

						if (sc?.generationComplete || sc?.turnComplete) {
							serverCompleted = true
							if (finishRequested) {
								ws.close(1000, 'complete')
								closeStream()
							}
						}
					})
					.catch(() => {
						// Ignore malformed non-JSON control frames
					})
			})

			ws.addEventListener('error', () => {
				if (!settled) {
					finishHandshake(new Error('Gemini Transcribe Live WebSocket connection failed'))
				} else if (!finished) {
					pushEvent({
						type: 'error',
						cumulativeText: joinLiveSegments(committedSegments, activeInterim),
						isFinal: true,
						receivedAtMonoMs: performance.now(),
						rawPayload: { error: 'websocket_error' },
					})
					closeStream()
				}
			})

			ws.addEventListener('close', () => {
				if (!settled) {
					finishHandshake(new Error('Gemini Transcribe Live closed before setupComplete'))
				}
				closeStream()
			})
		})

		const onPostAbort = () => {
			ws.close(1000, 'aborted')
			closeStream()
		}
		signal.addEventListener('abort', onPostAbort, { once: true })

		const sampleRate = sampleMeta.sampleRate === 8000 ? 8000 : 16000
		const mimeType = `audio/pcm;rate=${sampleRate}`

		return {
			async sendAudioChunk(pcmChunk: Uint8Array): Promise<void> {
				if (finished || ws.readyState !== 1) return
				ws.send(
					JSON.stringify({
						realtimeInput: {
							audio: {
								mimeType,
								data: Buffer.from(pcmChunk).toString('base64'),
							},
						},
					}),
				)
			},

			async finishAudio(): Promise<void> {
				if (finished) return
				finishRequested = true
				if (ws.readyState === 1) {
					ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }))
				}
				if (serverCompleted) {
					ws.close(1000, 'complete')
					closeStream()
					return
				}
				// Wait up to 3.5s for final inputTranscription / generationComplete, then close cleanly
				drainTimer = setTimeout(() => {
					ws.close(1000, 'drain_timeout')
					closeStream()
				}, 3500)
			},

			async abort(): Promise<void> {
				signal.removeEventListener('abort', onPostAbort)
				ws.close(1000, 'aborted')
				closeStream()
			},

			async *events(): AsyncIterable<StreamNormalizedEvent> {
				try {
					while (!finished || eventQueue.length > 0) {
						if (eventQueue.length > 0) {
							const ev = eventQueue.shift()
							if (ev) yield ev
						} else {
							await new Promise<void>((resolve) => {
								wakeConsumer = resolve
							})
						}
					}
				} finally {
					signal.removeEventListener('abort', onPostAbort)
					if (drainTimer) clearTimeout(drainTimer)
				}
			},
		}
	}
}
