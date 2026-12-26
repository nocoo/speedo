import { createHash, randomUUID } from 'node:crypto'

import type {
	AsrModelAdapter,
	BatchRawOutput,
	EvalInvokeConfig,
	ProviderCapabilities,
	ReportedWordTiming,
	SampleInvokeMeta,
	StreamNormalizedEvent,
	StreamSessionHandle,
} from '@speedo/shared'

import { parseRiffPcm16MonoWav } from '../audio/wav.ts'
import { joinStreamSegments, type StreamSocketLike } from './azure-mai-stream.ts'

export const DASHSCOPE_FUN_ASR_MAX_HOTWORDS = 500
const DEFAULT_DASHSCOPE_BASE_URL = 'https://dashscope.aliyuncs.com/api/v1'

export interface DashScopeFunAsrAdapterOptions {
	providerId?: string
	baseUrl?: string
	model?: string
	apiKey: string
	keySource?: 'settings' | 'env' | 'none'
	fetchImpl?: typeof globalThis.fetch
	wsFactory?: (url: string, headers: Record<string, string>) => StreamSocketLike
	handshakeTimeoutMs?: number
	finishTimeoutMs?: number
}

interface DashScopeWordItem {
	begin_time?: number
	end_time?: number
	text?: string
	punctuation?: string
	speaker_id?: number | null
}

interface DashScopeSentencePayload {
	begin_time?: number
	end_time?: number | null
	text?: string
	sentence_end?: boolean
	heartbeat?: boolean
	words?: DashScopeWordItem[]
}

interface DashScopeWsMessage {
	header?: {
		task_id?: string
		event?: string
		error_code?: string
		error_message?: string
	}
	payload?: {
		output?: {
			sentence?: DashScopeSentencePayload
		}
		usage?: {
			duration?: number
		}
	}
}

interface DashScopeVocabResponse {
	output?: {
		vocabulary_id?: string
		vocabulary_list?: Array<{ vocabulary_id?: string; status?: string }>
	}
	code?: string
	message?: string
}

export function buildDashScopeWsUrl(baseUrl: string): string {
	const cleaned = (baseUrl.trim() || DEFAULT_DASHSCOPE_BASE_URL).replace(/\/+$/, '')
	const parsed = new URL(cleaned)
	const proto = parsed.protocol === 'http:' ? 'ws:' : 'wss:'
	return `${proto}//${parsed.host}/api-ws/v1/inference`
}

export function resolveDashScopeLanguageHints(lang?: string): string[] | undefined {
	const trimmed = lang?.trim().toLowerCase() ?? ''
	if (
		!trimmed ||
		trimmed === 'auto' ||
		trimmed === 'multi' ||
		trimmed === 'zh-en' ||
		trimmed === 'none'
	) {
		return undefined
	}
	const primary = trimmed.split(/[-_]/)[0]
	return primary ? [primary] : undefined
}

const CJK_CHAR_RE = /[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/
const DASHSCOPE_ALLOWED_CHARS_RE =
	/^[\x20-\x7E\u3040-\u30FF\u31F0-\u31FF\u3400-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F\uFF66-\uFF9F]+$/
const NON_ASCII_RE = /[^\x20-\x7E]/
const DASHSCOPE_MAX_NON_ASCII_CHARS = 15
const DASHSCOPE_MAX_ASCII_WORDS = 7

/**
 * Normalize and validate hotword text for DashScope `speech-biasing`, which rejects
 * combining Latin diacritics (e.g. `í`, `é`, `ü`), unsupported scripts (e.g. Arabic,
 * Cyrillic, Indic), non-ASCII entries > 15 chars, and ASCII entries > 7 words with
 * HTTP 400 `vocabulary format invalid`.
 * Only strips combining marks on Latin characters so Japanese dakuten/handakuten remain intact.
 */
export function sanitizeDashScopeHotword(raw: string): string {
	const cleaned = raw
		.trim()
		.replace(/[\u00C0-\u024F\u1E00-\u1EFF]/g, (ch) => ch.normalize('NFKD').replace(/\p{M}/gu, ''))
		.replace(/\s+/g, ' ')
		.trim()
	if (!cleaned || !DASHSCOPE_ALLOWED_CHARS_RE.test(cleaned)) return ''
	if (NON_ASCII_RE.test(cleaned)) {
		if ([...cleaned].length > DASHSCOPE_MAX_NON_ASCII_CHARS) return ''
	} else if (cleaned.split(' ').length > DASHSCOPE_MAX_ASCII_WORDS) {
		return ''
	}
	return cleaned
}

// Prefix-tiered weights preserve core P0 recall as glossaries scale toward 500 terms.
export function resolveDashScopeHotwordWeight(rankIndex: number): number {
	if (rankIndex < 50) return 5
	if (rankIndex < 150) return 3
	return 2
}

export function mergeDashScopeWords(rawWords?: readonly DashScopeWordItem[]): ReportedWordTiming[] {
	if (!rawWords || rawWords.length === 0) return []
	const out: ReportedWordTiming[] = []
	for (const item of rawWords) {
		const rawText = item.text ?? ''
		const trimmed = rawText.trim()
		if (!trimmed) continue
		const startMs = Math.max(0, Math.round(item.begin_time ?? 0))
		const endMs = Math.max(startMs, Math.round(item.end_time ?? startMs))
		const hasLeadingSpace = /^\s/.test(rawText)
		const isCjk = CJK_CHAR_RE.test(trimmed)
		const prev = out[out.length - 1]
		const prevIsCjk = prev ? CJK_CHAR_RE.test(prev.word) : false
		const prevEndsPunct = prev ? /[.,!?;:。，！？；：]$/.test(prev.word) : false
		const suffix = item.punctuation ?? ''

		if (prev && !hasLeadingSpace && !isCjk && !prevIsCjk && !prevEndsPunct) {
			prev.word = `${prev.word}${trimmed}${suffix}`
			prev.endMs = Math.max(prev.endMs, endMs)
		} else {
			out.push({
				word: `${trimmed}${suffix}`,
				startMs,
				endMs,
				...(item.speaker_id !== undefined && item.speaker_id !== null
					? { speaker: `spk_${item.speaker_id}` }
					: {}),
			})
		}
	}
	return out
}

export class DashScopeFunAsrAdapter implements AsrModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'dashscope-fun-asr'
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location = 'cloud' as const
	readonly capabilities: ProviderCapabilities = {
		supportsBatch: true,
		supportsStreaming: true,
		supportsPartials: true,
		vadModes: ['server_vad'],
		supportsDiarization: false,
		diarization: { mode: 'none', note: 'Parses speaker_id if emitted' },
		supportsWordTimestamps: true,
		supportsContextualBiasing: true,
		hotwordMaxTerms: DASHSCOPE_FUN_ASR_MAX_HOTWORDS,
		hotwordLimitLabel: `Up to ${DASHSCOPE_FUN_ASR_MAX_HOTWORDS} terms`,
		hotwordMechanism: 'custom_vocabulary',
		outputsFormattedText: true,
		itnToggleable: false,
		supportsCleanMode: true,
		supportsCodeSwitching: true,
		supportsAutoLid: true,
		supportedSampleRates: [8000, 16000],
	}

	private readonly baseUrl: string
	private readonly apiKey: string
	private readonly keySource: 'settings' | 'env' | 'none'
	private readonly fetchFn: typeof globalThis.fetch
	private readonly wsFactory: (url: string, headers: Record<string, string>) => StreamSocketLike
	private readonly handshakeTimeoutMs: number
	private readonly finishTimeoutMs: number
	private vocabSyncQueue: Promise<string | undefined> = Promise.resolve(undefined)
	private lastVocabHash = ''
	private lastVocabId: string | undefined

	constructor(options: DashScopeFunAsrAdapterOptions) {
		this.providerId = options.providerId?.trim() || 'fun-asr-realtime'
		this.modelName = options.model?.trim() || 'fun-asr-realtime'
		this.modelVersion = this.modelName
		this.displayName =
			this.modelName === 'fun-asr-realtime' ? 'Fun-ASR Realtime' : `Fun-ASR (${this.modelName})`
		this.baseUrl = (options.baseUrl?.trim() || DEFAULT_DASHSCOPE_BASE_URL).replace(/\/+$/, '')
		this.apiKey = options.apiKey.trim()
		this.keySource = options.keySource ?? (this.apiKey ? 'settings' : 'none')
		this.fetchFn = options.fetchImpl ?? globalThis.fetch
		this.wsFactory =
			options.wsFactory ??
			((url, headers) =>
				new WebSocket(url, { headers } as unknown as string) as unknown as StreamSocketLike)
		this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 15_000
		this.finishTimeoutMs = options.finishTimeoutMs ?? 20_000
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

	private async ensureVocabularyId(
		hotwords: readonly string[] | undefined,
		signal: AbortSignal,
	): Promise<string | undefined> {
		if (!hotwords || hotwords.length === 0) return undefined
		const deduped: string[] = []
		const seen = new Set<string>()
		for (const raw of hotwords) {
			const cleaned = sanitizeDashScopeHotword(raw)
			if (!cleaned) continue
			const key = cleaned.toLowerCase()
			if (seen.has(key)) continue
			seen.add(key)
			deduped.push(cleaned)
			if (deduped.length >= DASHSCOPE_FUN_ASR_MAX_HOTWORDS) break
		}
		if (deduped.length === 0) return undefined

		const hash = createHash('sha256')
			.update(`${this.modelName}\0${deduped.join('\n')}`)
			.digest('hex')
		if (this.lastVocabHash === hash && this.lastVocabId) {
			return this.lastVocabId
		}

		// Serialize vocabulary slot updates so concurrent samples reuse one Bailian slot without leaking quota.
		const nextSync = this.vocabSyncQueue
			.catch(() => undefined)
			.then(async () => {
				if (this.lastVocabHash === hash && this.lastVocabId) {
					return this.lastVocabId
				}
				const endpoint = `${this.baseUrl}/services/audio/asr/customization`
				const headers = {
					Authorization: `Bearer ${this.apiKey}`,
					'Content-Type': 'application/json',
				}
				const vocabEntries = deduped.map((text, index) => ({
					text,
					weight: resolveDashScopeHotwordWeight(index),
				}))

				let existingId = this.lastVocabId
				if (!existingId) {
					const listRes = await this.fetchFn(endpoint, {
						method: 'POST',
						headers,
						body: JSON.stringify({
							model: 'speech-biasing',
							input: {
								action: 'list_vocabulary',
								prefix: 'speedo',
								page_index: 0,
								page_size: 10,
							},
						}),
						signal,
					})
					if (listRes.ok) {
						const listJson = (await listRes.json()) as DashScopeVocabResponse
						existingId = listJson.output?.vocabulary_list?.[0]?.vocabulary_id
					}
				}

				if (existingId) {
					const updateRes = await this.fetchFn(endpoint, {
						method: 'POST',
						headers,
						body: JSON.stringify({
							model: 'speech-biasing',
							input: {
								action: 'update_vocabulary',
								vocabulary_id: existingId,
								vocabulary: vocabEntries,
							},
						}),
						signal,
					})
					if (updateRes.ok) {
						this.lastVocabId = existingId
						this.lastVocabHash = hash
						return existingId
					}
				}

				const createRes = await this.fetchFn(endpoint, {
					method: 'POST',
					headers,
					body: JSON.stringify({
						model: 'speech-biasing',
						input: {
							action: 'create_vocabulary',
							target_model: this.modelName,
							prefix: 'speedo',
							vocabulary: vocabEntries,
						},
					}),
					signal,
				})
				if (!createRes.ok) {
					const detail = (await createRes.text()).slice(0, 300)
					throw new Error(`DashScope vocabulary HTTP ${createRes.status}: ${detail}`)
				}
				const createJson = (await createRes.json()) as DashScopeVocabResponse
				const createdId = createJson.output?.vocabulary_id
				if (!createdId) {
					throw new Error(
						`DashScope vocabulary creation returned no vocabulary_id (${createJson.message ?? 'unknown'})`,
					)
				}
				this.lastVocabId = createdId
				this.lastVocabHash = hash
				return createdId
			})

		this.vocabSyncQueue = nextSync
		return nextSync
	}

	async transcribeBatch(
		wavBuffer: Uint8Array,
		sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<BatchRawOutput> {
		if (!this.apiKey) {
			throw new Error(
				`DashScope API key is not configured for ${this.providerId} (set it in Settings or DASHSCOPE_API_KEY)`,
			)
		}

		const parsed = parseRiffPcm16MonoWav(wavBuffer)
		const session = await this.openStreamSession(
			{
				sampleId: sampleMeta.sampleId,
				durationMs: parsed.durationMs,
				sampleRate: parsed.sampleRate,
			},
			config,
			signal,
		)

		const finals: string[] = []
		const words: ReportedWordTiming[] = []
		let latestText = ''
		let streamError: string | null = null
		const rawFinals: unknown[] = []

		const readerPromise = (async () => {
			for await (const ev of session.events()) {
				if (ev.type === 'error') {
					streamError = String(
						(ev.rawPayload as { error?: string } | null)?.error ?? 'DashScope stream error',
					)
				} else if (ev.type === 'final') {
					if (ev.segmentText) finals.push(ev.segmentText)
					if (ev.words && ev.words.length > 0) words.push(...ev.words)
					latestText = ev.cumulativeText
					rawFinals.push(ev.rawPayload)
				} else if (ev.type === 'partial' || ev.type === 'endpoint') {
					if (ev.cumulativeText) latestText = ev.cumulativeText
				}
			}
		})()

		try {
			const chunkBytes = Math.round(parsed.sampleRate * 2 * 0.1)
			for (
				let offset = 0, seq = 0;
				offset < parsed.pcmBytes.byteLength;
				offset += chunkBytes, seq++
			) {
				if (signal.aborted) {
					await session.abort()
					throw new DOMException('Aborted', 'AbortError')
				}
				await session.sendAudioChunk(
					parsed.pcmBytes.subarray(
						offset,
						Math.min(offset + chunkBytes, parsed.pcmBytes.byteLength),
					),
					seq,
				)
			}
			await session.finishAudio()
			await readerPromise
		} catch (err) {
			await session.abort()
			await readerPromise.catch(() => {})
			throw err
		}

		if (streamError) {
			throw new Error(`DashScope Fun-ASR error: ${streamError}`)
		}

		const text = (finals.length > 0 ? joinStreamSegments(finals) : latestText).trim()
		return {
			text,
			...(words.length > 0 ? { words } : {}),
			rawPayload: {
				keySource: this.keySource,
				model: this.modelName,
				finals: rawFinals,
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
				`DashScope API key is not configured for ${this.providerId} (set it in Settings or DASHSCOPE_API_KEY)`,
			)
		}

		const vocabularyId = await this.ensureVocabularyId(config.hotwords, signal)
		const wsUrl = buildDashScopeWsUrl(this.baseUrl)
		const taskId = randomUUID().replace(/-/g, '')
		const languageHints = resolveDashScopeLanguageHints(config.language)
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
		let taskFinished = false
		let resolveFinishWaiter: (() => void) | null = null
		let onDrainProgress: (() => void) | null = null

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
				finishHandshake(new Error('Timed out waiting for DashScope task-started'))
			}, this.handshakeTimeoutMs)

			const onAbort = () => {
				ws.close(1000, 'aborted')
				finishHandshake(new DOMException('Aborted', 'AbortError'))
			}
			signal.addEventListener('abort', onAbort, { once: true })

			ws.addEventListener('open', () => {
				const parameters: Record<string, unknown> = {
					format: 'pcm',
					sample_rate: sampleMeta.sampleRate,
					...(languageHints ? { language_hints: languageHints } : {}),
					...(vocabularyId ? { vocabulary_id: vocabularyId } : {}),
					...(config.transcribeStyle === 'clean' ? { disfluency_removal_enabled: true } : {}),
				}
				ws.send(
					JSON.stringify({
						header: {
							action: 'run-task',
							task_id: taskId,
							streaming: 'duplex',
						},
						payload: {
							task_group: 'audio',
							task: 'asr',
							function: 'recognition',
							model: this.modelName,
							parameters,
							input: {},
						},
					}),
				)
			})

			ws.addEventListener('error', (errEv) => {
				const msg =
					typeof errEv.message === 'string' && errEv.message
						? errEv.message
						: 'DashScope WebSocket error'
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
					taskFinished = true
					resolveFinishWaiter?.()
					closeQueue()
				}
			})

			ws.addEventListener('close', () => {
				if (!settled) {
					finishHandshake(new Error('DashScope WebSocket closed before task-started'))
				} else {
					taskFinished = true
					resolveFinishWaiter?.()
					closeQueue()
				}
			})

			ws.addEventListener('message', (msgEv) => {
				const nowMono = performance.now()
				let msg: DashScopeWsMessage
				try {
					msg = JSON.parse(String(msgEv.data ?? '')) as DashScopeWsMessage
				} catch {
					return
				}
				const eventName = msg.header?.event
				if (eventName === 'task-started') {
					finishHandshake()
					return
				}
				if (eventName === 'task-failed') {
					const errMsg = [msg.header?.error_code, msg.header?.error_message]
						.filter(Boolean)
						.join(': ')
					const detail = errMsg || 'DashScope task-failed'
					if (!settled) {
						finishHandshake(new Error(detail))
					} else {
						pushEvent({
							type: 'error',
							cumulativeText: buildCumulative(activeText),
							isFinal: false,
							receivedAtMonoMs: nowMono,
							rawPayload: { error: detail, raw: msg },
						})
						taskFinished = true
						resolveFinishWaiter?.()
						closeQueue()
					}
					return
				}
				if (eventName === 'task-finished') {
					taskFinished = true
					resolveFinishWaiter?.()
					return
				}
				if (eventName === 'result-generated') {
					onDrainProgress?.()
					const sentence = msg.payload?.output?.sentence
					if (!sentence || sentence.heartbeat) return
					const segText = (sentence.text ?? '').trim()
					if (sentence.sentence_end) {
						if (segText) committedSegments.push(segText)
						activeText = ''
						const words = mergeDashScopeWords(sentence.words)
						pushEvent({
							type: 'final',
							cumulativeText: buildCumulative(),
							segmentText: segText,
							isFinal: true,
							...(words.length > 0 ? { words } : {}),
							receivedAtMonoMs: nowMono,
							rawPayload: msg,
						})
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
					}
				}
			})
		})

		const abortListener = () => {
			ws.close(1000, 'aborted')
			taskFinished = true
			resolveFinishWaiter?.()
			closeQueue()
		}
		signal.addEventListener('abort', abortListener, { once: true })
		const { finishTimeoutMs } = this

		return {
			async sendAudioChunk(pcmChunk: Uint8Array, _seq: number): Promise<void> {
				if (ws.readyState !== 1 || pcmChunk.byteLength === 0) return
				;(ws as unknown as { send(data: string | Uint8Array): void }).send(pcmChunk)
			},
			async finishAudio(): Promise<void> {
				if (ws.readyState === 1 && !taskFinished) {
					ws.send(
						JSON.stringify({
							header: {
								action: 'finish-task',
								task_id: taskId,
								streaming: 'duplex',
							},
							payload: { input: {} },
						}),
					)
					await new Promise<void>((resolveWait) => {
						if (taskFinished) {
							resolveWait()
							return
						}
						const maxWaitMs = Math.max(
							finishTimeoutMs * 4,
							Math.round(sampleMeta.durationMs * 1.5) + 30_000,
						)
						let done = false
						const finish = () => {
							if (done) return
							done = true
							clearTimeout(idleTimer)
							clearTimeout(maxTimer)
							onDrainProgress = null
							resolveFinishWaiter = null
							resolveWait()
						}
						let idleTimer = setTimeout(finish, finishTimeoutMs)
						const maxTimer = setTimeout(finish, maxWaitMs)
						onDrainProgress = () => {
							if (done) return
							clearTimeout(idleTimer)
							idleTimer = setTimeout(finish, finishTimeoutMs)
						}
						resolveFinishWaiter = finish
					})
				}
				pushEvent({
					type: 'endpoint',
					cumulativeText: buildCumulative(activeText),
					isFinal: true,
					receivedAtMonoMs: performance.now(),
					rawPayload: { endpoint: 'dashscope_task_finished' },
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
				taskFinished = true
				resolveFinishWaiter?.()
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
