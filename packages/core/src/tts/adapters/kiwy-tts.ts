import type {
	TtsProviderCapabilities,
	TtsSynthesisRequest,
	TtsSynthesisResult,
	TtsVoiceDescriptor,
} from '@speedo/shared'
import { parseNativeRiffWav } from '../../audio/wav.ts'
import type { TtsInvokeConfig, TtsModelAdapter, TtsProbeResult } from './types.ts'

export interface KiwyTtsAdapterOptions {
	providerId: string
	displayName: string
	modelName: string
	baseUrl: string
	capabilities?: Partial<TtsProviderCapabilities>
	fetchImpl?: typeof globalThis.fetch
}

interface KiwyVoiceApiItem {
	id: string
	displayName?: string
	language?: string
	gender?: string
	audioSha256?: string
	referenceText?: string
	transcriptVerified?: boolean
	compatibleFamilies?: string[]
}

interface KiwyJobRecord {
	id: string
	status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
	error?: string
	warnings?: string[]
	decodeMs?: number
}

export function resolveKiwyRootUrl(v1BaseUrl: string): string {
	return v1BaseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')
}

export function estimateTtsTokens(text: string): number {
	let tokens = 0
	for (const ch of text) {
		const code = ch.codePointAt(0) ?? 0
		// CJK characters count conservatively ~1.2 tokens; ASCII words/spaces ~0.4 tokens per char
		tokens += code >= 0x2e80 ? 1.2 : 0.4
	}
	return Math.ceil(tokens)
}

function normalizeVoiceGender(raw?: string): TtsVoiceDescriptor['gender'] {
	if (raw === 'female' || raw === 'male' || raw === 'neutral') return raw
	return 'unknown'
}

export async function fetchKiwyVoices(
	baseUrl: string,
	providerId: string,
	fetchImpl: typeof globalThis.fetch = globalThis.fetch,
	signal?: AbortSignal,
): Promise<TtsVoiceDescriptor[]> {
	const rootUrl = resolveKiwyRootUrl(baseUrl)
	const res = await fetchImpl(`${rootUrl}/api/voices`, {
		headers: { 'X-Kiwy-Caller': 'speedo' },
		signal,
	})
	if (!res.ok) {
		throw new Error(`Kiwy /api/voices HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
	}
	const payload = (await res.json()) as { voices?: KiwyVoiceApiItem[] }
	const list = Array.isArray(payload.voices) ? payload.voices : []
	return list.map((v) => ({
		voiceId: v.id,
		providerId,
		displayName: v.displayName?.trim() || v.id,
		gender: normalizeVoiceGender(v.gender),
		languages: v.language ? [v.language] : ['zh', 'en'],
		traits: [...(v.transcriptVerified ? ['verified'] : []), ...(v.compatibleFamilies ?? [])],
		isCloned: true,
		...(v.referenceText ? { referenceText: v.referenceText } : {}),
		...(v.audioSha256 ? { sha256: v.audioSha256 } : {}),
	}))
}

async function readStreamWithTtfa(
	res: Response,
	startMonoMs: number,
): Promise<{ bytes: Uint8Array; ttfaMs: number | null }> {
	if (!res.body || typeof res.body.getReader !== 'function') {
		const buf = new Uint8Array(await res.arrayBuffer())
		return {
			bytes: buf,
			ttfaMs: buf.byteLength > 44 ? Number((performance.now() - startMonoMs).toFixed(2)) : null,
		}
	}
	const reader = res.body.getReader()
	const chunks: Uint8Array[] = []
	let totalBytes = 0
	let ttfaMs: number | null = null
	try {
		for (;;) {
			const { done, value } = await reader.read()
			if (done) break
			if (value && value.byteLength > 0) {
				chunks.push(value)
				totalBytes += value.byteLength
				if (ttfaMs === null && totalBytes > 44) {
					ttfaMs = Number((performance.now() - startMonoMs).toFixed(2))
				}
			}
		}
	} finally {
		reader.releaseLock()
	}
	const merged = new Uint8Array(totalBytes)
	let offset = 0
	for (const chunk of chunks) {
		merged.set(chunk, offset)
		offset += chunk.byteLength
	}
	return { bytes: merged, ttfaMs }
}

function parseOptionalNumberHeader(headers: Headers, name: string): number | undefined {
	const raw = headers.get(name)
	if (!raw) return undefined
	const val = Number(raw)
	return Number.isFinite(val) && val >= 0 ? Number(val.toFixed(2)) : undefined
}

function parseWarningsHeader(headers: Headers): string[] {
	const raw = headers.get('x-kiwy-warnings')
	if (!raw) return []
	return raw
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
}

export class KiwyTtsAdapter implements TtsModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'kiwy-tts'
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location = 'local' as const
	readonly capabilities: TtsProviderCapabilities
	readonly defaultConcurrency = 1

	private readonly v1BaseUrl: string
	private readonly rootUrl: string
	private readonly fetchFn: typeof globalThis.fetch

	constructor(options: KiwyTtsAdapterOptions) {
		this.providerId = options.providerId
		this.displayName = options.displayName
		this.modelName = options.modelName
		this.modelVersion = options.modelName
		this.v1BaseUrl = options.baseUrl.replace(/\/+$/, '')
		this.rootUrl = resolveKiwyRootUrl(this.v1BaseUrl)
		this.fetchFn = options.fetchImpl ?? globalThis.fetch
		this.capabilities = {
			supportsSync: options.capabilities?.supportsSync ?? true,
			supportsStreamingAudio: options.capabilities?.supportsStreamingAudio ?? false,
			supportsStreamingTextIn: options.capabilities?.supportsStreamingTextIn ?? false,
			supportsAsyncLongform: options.capabilities?.supportsAsyncLongform ?? true,
			supportsVoiceCloning: options.capabilities?.supportsVoiceCloning ?? true,
			supportsPresetVoices: options.capabilities?.supportsPresetVoices ?? true,
			supportsMultiSpeaker: options.capabilities?.supportsMultiSpeaker ?? false,
			supportsInstruct: options.capabilities?.supportsInstruct ?? false,
			nativeSampleRates: options.capabilities?.nativeSampleRates ?? [44100],
			maxSyncTokens: options.capabilities?.maxSyncTokens ?? 160,
		}
	}

	async listVoices(signal?: AbortSignal): Promise<TtsVoiceDescriptor[]> {
		return fetchKiwyVoices(this.v1BaseUrl, this.providerId, this.fetchFn, signal)
	}

	async probe(signal?: AbortSignal): Promise<TtsProbeResult> {
		const start = performance.now()
		try {
			const liveRes = await this.fetchFn(`${this.rootUrl}/api/live`, { signal })
			if (!liveRes.ok) {
				return {
					providerId: this.providerId,
					ok: false,
					latencyMs: Math.round(performance.now() - start),
					detail: `Kiwy /api/live HTTP ${liveRes.status}`,
				}
			}
			const modelsRes = await this.fetchFn(`${this.v1BaseUrl}/models`, {
				headers: { 'X-Kiwy-Caller': 'speedo' },
				signal,
			})
			if (!modelsRes.ok) {
				return {
					providerId: this.providerId,
					ok: false,
					latencyMs: Math.round(performance.now() - start),
					detail: `Kiwy /v1/models HTTP ${modelsRes.status}`,
				}
			}
			const payload = (await modelsRes.json()) as { data?: Array<{ id?: string }> }
			const ids = (payload.data ?? []).map((m) => m.id).filter(Boolean)
			const hasModel = ids.includes(this.modelName)
			return {
				providerId: this.providerId,
				ok: hasModel,
				latencyMs: Math.round(performance.now() - start),
				detail: hasModel
					? `Kiwy reachable (${this.modelName})`
					: `Kiwy reachable, but '${this.modelName}' missing from /v1/models`,
			}
		} catch (err) {
			return {
				providerId: this.providerId,
				ok: false,
				latencyMs: Math.round(performance.now() - start),
				detail: err instanceof Error ? err.message : String(err),
			}
		}
	}

	async synthesize(
		request: TtsSynthesisRequest,
		config: TtsInvokeConfig,
		signal: AbortSignal,
	): Promise<TtsSynthesisResult> {
		const maxSync = this.capabilities.maxSyncTokens ?? 160
		const estTokens = estimateTtsTokens(request.text)
		const forceAsync = config.mode === 'async_longform' || estTokens > maxSync

		if (forceAsync && this.capabilities.supportsAsyncLongform) {
			return this.synthesizeAsyncLongform(request, config, signal, [])
		}

		const startMonoMs = performance.now()
		const body: Record<string, unknown> = {
			model: this.modelName,
			voice: request.voiceId || 'liufei',
			input: request.text,
			response_format: 'wav',
		}
		if (request.instruct) body.instructions = request.instruct
		if (request.seed !== undefined) body.seed = request.seed

		const res = await this.fetchFn(`${this.v1BaseUrl}/audio/speech`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Kiwy-Caller': 'speedo',
			},
			body: JSON.stringify(body),
			signal,
		})

		if (!res.ok) {
			const detail = (await res.text()).slice(0, 400)
			if (
				res.status === 400 &&
				detail.includes('input_too_long_for_sync') &&
				this.capabilities.supportsAsyncLongform
			) {
				return this.synthesizeAsyncLongform(request, config, signal, ['fallback_async_longform'])
			}
			throw new Error(`${this.displayName} sync TTS HTTP ${res.status}: ${detail}`)
		}

		const { bytes, ttfaMs } = await readStreamWithTtfa(res, startMonoMs)
		const wallElapsedMs = Number((performance.now() - startMonoMs).toFixed(2))
		const wav = parseNativeRiffWav(bytes)
		const engineDecodeMs = parseOptionalNumberHeader(res.headers, 'x-decode-ms')
		const kiwyQueueMs = parseOptionalNumberHeader(res.headers, 'x-kiwy-queue-ms')
		const warnings = parseWarningsHeader(res.headers)

		return {
			wavBytes: bytes,
			sampleRate: wav.sampleRate,
			durationMs: Math.round(wav.durationMs),
			wallElapsedMs,
			ttfaMs,
			...(engineDecodeMs !== undefined ? { engineDecodeMs } : {}),
			...(kiwyQueueMs !== undefined ? { kiwyQueueMs } : {}),
			warnings,
		}
	}

	private async synthesizeAsyncLongform(
		request: TtsSynthesisRequest,
		config: TtsInvokeConfig,
		signal: AbortSignal,
		extraWarnings: string[],
	): Promise<TtsSynthesisResult> {
		const startMonoMs = performance.now()
		const body: Record<string, unknown> = {
			model: this.modelName,
			voice: request.voiceId || 'liufei',
			input: request.text,
			// Default to 'raw' so post-processing normalization does not alter acoustic floor/LUFS metrics
			preset: config.kiwyPreset ?? 'raw',
			verifySttModel: null,
		}
		if (request.instruct) body.instructions = request.instruct
		if (request.seed !== undefined) body.seed = request.seed

		const submitRes = await this.fetchFn(`${this.rootUrl}/api/jobs/tts`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Kiwy-Caller': 'speedo',
			},
			body: JSON.stringify(body),
			signal,
		})
		if (!submitRes.ok) {
			const detail = (await submitRes.text()).slice(0, 400)
			throw new Error(`${this.displayName} job submit HTTP ${submitRes.status}: ${detail}`)
		}

		const submitPayload = (await submitRes.json()) as { job: KiwyJobRecord }
		const jobId = submitPayload.job.id
		let finalJob = submitPayload.job

		if (
			finalJob.status !== 'completed' &&
			finalJob.status !== 'failed' &&
			finalJob.status !== 'cancelled'
		) {
			finalJob = await this.waitForJobCompletion(jobId, signal)
		}

		if (finalJob.status !== 'completed') {
			throw new Error(
				`${this.displayName} longform job ${jobId} ${finalJob.status}: ${finalJob.error ?? 'unknown error'}`,
			)
		}

		const wavRes = await this.fetchFn(`${this.rootUrl}/api/jobs/${jobId}/artifacts/master.wav`, {
			headers: { 'X-Kiwy-Caller': 'speedo' },
			signal,
		})
		if (!wavRes.ok) {
			const detail = (await wavRes.text()).slice(0, 300)
			throw new Error(`${this.displayName} artifact download HTTP ${wavRes.status}: ${detail}`)
		}

		const wavBytes = new Uint8Array(await wavRes.arrayBuffer())
		const wallElapsedMs = Number((performance.now() - startMonoMs).toFixed(2))
		const wav = parseNativeRiffWav(wavBytes)

		return {
			wavBytes,
			sampleRate: wav.sampleRate,
			durationMs: Math.round(wav.durationMs),
			wallElapsedMs,
			ttfaMs: null,
			...(finalJob.decodeMs !== undefined ? { engineDecodeMs: finalJob.decodeMs } : {}),
			warnings: [...extraWarnings, ...(finalJob.warnings ?? [])],
			rawMetadata: { jobId },
		}
	}

	private async waitForJobCompletion(jobId: string, signal: AbortSignal): Promise<KiwyJobRecord> {
		let latest: KiwyJobRecord | null = null
		try {
			const sseRes = await this.fetchFn(`${this.rootUrl}/api/jobs/${jobId}/events`, {
				headers: { 'X-Kiwy-Caller': 'speedo' },
				signal,
			})
			if (sseRes.ok && sseRes.body) {
				const reader = sseRes.body.getReader()
				const decoder = new TextDecoder()
				let buffer = ''
				try {
					for (;;) {
						const { done, value } = await reader.read()
						if (done) break
						buffer += decoder.decode(value, { stream: true })
						const frames = buffer.split('\n\n')
						buffer = frames.pop() ?? ''
						for (const frame of frames) {
							for (const line of frame.split('\n')) {
								if (!line.startsWith('data:')) continue
								const jsonStr = line.slice(5).trim()
								if (!jsonStr) continue
								const parsed = JSON.parse(jsonStr) as KiwyJobRecord
								latest = parsed
								if (
									parsed.status === 'completed' ||
									parsed.status === 'failed' ||
									parsed.status === 'cancelled'
								) {
									return parsed
								}
							}
						}
					}
				} finally {
					reader.releaseLock()
				}
			}
		} catch (err) {
			if (signal.aborted) throw err
		}

		if (
			latest &&
			(latest.status === 'completed' || latest.status === 'failed' || latest.status === 'cancelled')
		) {
			return latest
		}

		const pollRes = await this.fetchFn(`${this.rootUrl}/api/jobs/${jobId}`, {
			headers: { 'X-Kiwy-Caller': 'speedo' },
			signal,
		})
		if (!pollRes.ok) {
			throw new Error(`Kiwy job status HTTP ${pollRes.status} for ${jobId}`)
		}
		const payload = (await pollRes.json()) as { job: KiwyJobRecord }
		return payload.job
	}
}
