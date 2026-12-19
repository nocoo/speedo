import type {
	TtsProviderCapabilities,
	TtsSynthesisRequest,
	TtsSynthesisResult,
	TtsVoiceDescriptor,
} from '@speedo/shared'

import { type FetchRetryOptions, fetchWithRetry } from '../../adapters/http-retry.ts'
import { parseNativeRiffWav } from '../../audio/wav.ts'
import { readResponseBytesWithTtfa } from './pcm-utils.ts'
import type { TtsInvokeConfig, TtsModelAdapter, TtsProbeResult } from './types.ts'

export const SPERO_TTS_VOICES: TtsVoiceDescriptor[] = [
	{
		voiceId: 'spero-f1',
		providerId: 'spero-tts',
		displayName: 'Spero F1',
		gender: 'female',
		languages: ['en', 'zh'],
		traits: ['Expressive', 'Streaming'],
		isCloned: false,
	},
	{
		voiceId: 'spero-m1',
		providerId: 'spero-tts',
		displayName: 'Spero M1',
		gender: 'male',
		languages: ['en', 'zh'],
		traits: ['Balanced'],
		isCloned: false,
	},
]

export interface SperoTtsAdapterOptions {
	providerId?: string
	baseUrl?: string
	model?: string
	apiKey: string
	fetchImpl?: typeof globalThis.fetch
	retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>
}

export class SperoTtsAdapter implements TtsModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'spero-tts'
	readonly displayName = 'Spero TTS (spero-v1)'
	readonly modelName: string
	readonly modelVersion: string
	readonly location = 'cloud' as const
	readonly defaultConcurrency = 2
	readonly capabilities: TtsProviderCapabilities = {
		supportsSync: true,
		supportsStreamingAudio: true,
		supportsStreamingTextIn: false,
		supportsAsyncLongform: false,
		supportsVoiceCloning: false,
		supportsPresetVoices: true,
		supportsMultiSpeaker: false,
		supportsInstruct: false,
		nativeSampleRates: [24000],
		maxSyncTokens: null,
	}

	private readonly baseUrl: string
	private readonly apiKey: string
	private readonly fetchFn: typeof globalThis.fetch
	private readonly retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>

	constructor(options: SperoTtsAdapterOptions) {
		this.providerId = options.providerId?.trim() || 'spero-tts'
		this.modelName = options.model?.trim() || 'spero-v1'
		this.modelVersion = this.modelName
		this.baseUrl = (options.baseUrl?.trim() || 'https://api.spero.audio/v1').replace(/\/+$/, '')
		this.apiKey = options.apiKey.trim()
		this.fetchFn = options.fetchImpl ?? globalThis.fetch
		this.retryOptions = options.retryOptions
	}

	async listVoices(): Promise<TtsVoiceDescriptor[]> {
		return SPERO_TTS_VOICES
	}

	async probe(signal?: AbortSignal): Promise<TtsProbeResult> {
		const start = performance.now()
		if (!this.apiKey) {
			return {
				providerId: this.providerId,
				ok: false,
				latencyMs: 0,
				detail: 'Spero API key is not configured',
			}
		}
		try {
			const res = await this.fetchFn(`${this.baseUrl}/models`, {
				headers: { Authorization: `Bearer ${this.apiKey}` },
				signal,
			})
			const latencyMs = Math.round(performance.now() - start)
			if (res.status === 401 || res.status === 403) {
				return {
					providerId: this.providerId,
					ok: false,
					latencyMs,
					detail: `Spero auth failed (HTTP ${res.status})`,
				}
			}
			if (!res.ok) {
				return {
					providerId: this.providerId,
					ok: false,
					latencyMs,
					detail: `Spero /models HTTP ${res.status}`,
				}
			}
			return {
				providerId: this.providerId,
				ok: true,
				latencyMs,
				detail: `Spero TTS ready (${this.modelName})`,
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
		_config: TtsInvokeConfig,
		signal: AbortSignal,
	): Promise<TtsSynthesisResult> {
		if (!this.apiKey) {
			throw new Error(`Spero API key is not configured for ${this.providerId}`)
		}
		const startMonoMs = performance.now()
		const body = JSON.stringify({
			model: this.modelName,
			input: request.text,
			voice: request.voiceId || 'spero-f1',
			response_format: 'wav',
		})
		const res = await fetchWithRetry(
			() =>
				this.fetchFn(`${this.baseUrl}/audio/speech`, {
					method: 'POST',
					headers: {
						Authorization: `Bearer ${this.apiKey}`,
						'Content-Type': 'application/json',
					},
					body,
					signal,
				}),
			{ ...this.retryOptions, signal },
		)

		if (!res.ok) {
			const detail = (await res.text()).slice(0, 300)
			throw new Error(`${this.displayName} HTTP ${res.status}: ${detail}`)
		}

		const { bytes, ttfaMs } = await readResponseBytesWithTtfa(res, startMonoMs)
		const wallElapsedMs = Number((performance.now() - startMonoMs).toFixed(2))
		const wav = parseNativeRiffWav(bytes)

		return {
			wavBytes: bytes,
			sampleRate: wav.sampleRate,
			durationMs: Math.round(wav.durationMs),
			wallElapsedMs,
			ttfaMs,
			warnings: [],
		}
	}
}
