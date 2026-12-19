import type {
	TtsProviderCapabilities,
	TtsSynthesisRequest,
	TtsSynthesisResult,
	TtsVoiceDescriptor,
} from '@speedo/shared'

import { type FetchRetryOptions, fetchWithRetry } from '../../adapters/http-retry.ts'
import { parseNativeRiffWav } from '../../audio/wav.ts'
import { parseSampleRateFromMime, wrapRawPcm16MonoWav } from './pcm-utils.ts'
import type { TtsInvokeConfig, TtsModelAdapter, TtsProbeResult } from './types.ts'

interface GeminiVoiceSeed {
	voiceId: string
	gender: 'female' | 'male'
	trait: string
}

const GEMINI_VOICE_SEEDS: readonly GeminiVoiceSeed[] = [
	{ voiceId: 'Achernar', gender: 'female', trait: 'Soft' },
	{ voiceId: 'Achird', gender: 'male', trait: 'Friendly' },
	{ voiceId: 'Algenib', gender: 'male', trait: 'Gravelly' },
	{ voiceId: 'Algieba', gender: 'male', trait: 'Smooth' },
	{ voiceId: 'Alnilam', gender: 'male', trait: 'Firm' },
	{ voiceId: 'Aoede', gender: 'female', trait: 'Breezy' },
	{ voiceId: 'Autonoe', gender: 'female', trait: 'Bright' },
	{ voiceId: 'Callirrhoe', gender: 'female', trait: 'Easy-going' },
	{ voiceId: 'Charon', gender: 'male', trait: 'Informative' },
	{ voiceId: 'Despina', gender: 'female', trait: 'Smooth' },
	{ voiceId: 'Enceladus', gender: 'male', trait: 'Breathy' },
	{ voiceId: 'Erinome', gender: 'female', trait: 'Clear' },
	{ voiceId: 'Fenrir', gender: 'male', trait: 'Excitable' },
	{ voiceId: 'Gacrux', gender: 'female', trait: 'Mature' },
	{ voiceId: 'Iapetus', gender: 'male', trait: 'Clear' },
	{ voiceId: 'Kore', gender: 'female', trait: 'Firm' },
	{ voiceId: 'Laomedeia', gender: 'female', trait: 'Upbeat' },
	{ voiceId: 'Leda', gender: 'female', trait: 'Youthful' },
	{ voiceId: 'Orus', gender: 'male', trait: 'Firm' },
	{ voiceId: 'Puck', gender: 'male', trait: 'Upbeat' },
	{ voiceId: 'Pulcherrima', gender: 'female', trait: 'Forward' },
	{ voiceId: 'Rasalgethi', gender: 'male', trait: 'Informative' },
	{ voiceId: 'Sadachbia', gender: 'male', trait: 'Lively' },
	{ voiceId: 'Sadaltager', gender: 'male', trait: 'Knowledgeable' },
	{ voiceId: 'Schedar', gender: 'male', trait: 'Even' },
	{ voiceId: 'Sulafat', gender: 'female', trait: 'Warm' },
	{ voiceId: 'Umbriel', gender: 'male', trait: 'Easy-going' },
	{ voiceId: 'Vindemiatrix', gender: 'female', trait: 'Gentle' },
	{ voiceId: 'Zephyr', gender: 'female', trait: 'Bright' },
	{ voiceId: 'Zubenelgenubi', gender: 'male', trait: 'Casual' },
]

export function buildGeminiVoiceDescriptors(providerId = 'gemini-tts'): TtsVoiceDescriptor[] {
	return GEMINI_VOICE_SEEDS.map((v) => ({
		voiceId: v.voiceId,
		providerId,
		displayName: v.voiceId,
		gender: v.gender,
		languages: ['en', 'zh', 'zh-en', 'multi'],
		traits: [v.trait],
		isCloned: false,
	}))
}

export const GEMINI_TTS_VOICES: TtsVoiceDescriptor[] = buildGeminiVoiceDescriptors('gemini-tts')

export interface GeminiTtsAdapterOptions {
	providerId: string
	displayName: string
	model: string
	baseUrl?: string
	apiKey: string
	fetchImpl?: typeof globalThis.fetch
	retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>
}

interface GeminiInlineAudioResponse {
	candidates?: Array<{
		content?: {
			parts?: Array<{
				inlineData?: { mimeType?: string; data?: string }
				text?: string
			}>
		}
	}>
}

export class GeminiTtsAdapter implements TtsModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'gemini-tts'
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location = 'cloud' as const
	readonly defaultConcurrency = 2
	readonly capabilities: TtsProviderCapabilities = {
		supportsSync: true,
		supportsStreamingAudio: false,
		supportsStreamingTextIn: false,
		supportsAsyncLongform: false,
		supportsVoiceCloning: false,
		supportsPresetVoices: true,
		supportsMultiSpeaker: true,
		supportsInstruct: true,
		nativeSampleRates: [24000],
		maxSyncTokens: null,
	}

	private readonly baseUrl: string
	private readonly apiKey: string
	private readonly fetchFn: typeof globalThis.fetch
	private readonly retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>

	constructor(options: GeminiTtsAdapterOptions) {
		this.providerId = options.providerId
		this.displayName = options.displayName
		this.modelName = options.model.trim() || 'gemini-2.5-flash-preview-tts'
		this.modelVersion = this.modelName
		this.baseUrl = (
			options.baseUrl?.trim() || 'https://generativelanguage.googleapis.com/v1beta'
		).replace(/\/+$/, '')
		this.apiKey = options.apiKey.trim()
		this.fetchFn = options.fetchImpl ?? globalThis.fetch
		this.retryOptions = options.retryOptions
	}

	async listVoices(): Promise<TtsVoiceDescriptor[]> {
		return buildGeminiVoiceDescriptors(this.providerId)
	}

	async probe(signal?: AbortSignal): Promise<TtsProbeResult> {
		const start = performance.now()
		if (!this.apiKey) {
			return {
				providerId: this.providerId,
				ok: false,
				latencyMs: 0,
				detail: 'Gemini API key is not configured',
			}
		}
		try {
			const res = await this.fetchFn(
				`${this.baseUrl}/models/${encodeURIComponent(this.modelName)}`,
				{
					headers: { 'x-goog-api-key': this.apiKey },
					signal,
				},
			)
			const latencyMs = Math.round(performance.now() - start)
			if (!res.ok) {
				return {
					providerId: this.providerId,
					ok: false,
					latencyMs,
					detail: `Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`,
				}
			}
			return {
				providerId: this.providerId,
				ok: true,
				latencyMs,
				detail: `Gemini TTS ready (${this.modelName})`,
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
			throw new Error(`Gemini API key is not configured for ${this.providerId}`)
		}

		const startMonoMs = performance.now()
		const promptText = request.instruct?.trim()
			? `${request.instruct.trim()}\n\n${request.text}`
			: request.text

		const speechConfig =
			request.speakers && request.speakers.length >= 2
				? {
						multiSpeakerVoiceConfig: {
							speakerVoiceConfigs: request.speakers.map((s) => ({
								speaker: s.speakerTag,
								voiceConfig: {
									prebuiltVoiceConfig: { voiceName: s.voiceId || 'Kore' },
								},
							})),
						},
					}
				: {
						voiceConfig: {
							prebuiltVoiceConfig: { voiceName: request.voiceId || 'Kore' },
						},
					}

		const endpoint = `${this.baseUrl}/models/${encodeURIComponent(this.modelName)}:generateContent`
		const body = JSON.stringify({
			contents: [{ parts: [{ text: promptText }] }],
			generationConfig: {
				responseModalities: ['AUDIO'],
				speechConfig,
			},
		})
		const res = await fetchWithRetry(
			() =>
				this.fetchFn(endpoint, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						'x-goog-api-key': this.apiKey,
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

		const payload = (await res.json()) as GeminiInlineAudioResponse
		const parts = payload.candidates?.[0]?.content?.parts ?? []
		const audioPart = parts.find((p) => typeof p.inlineData?.data === 'string' && p.inlineData.data)
		if (!audioPart?.inlineData?.data) {
			throw new Error(`${this.displayName} returned empty AUDIO inlineData`)
		}

		const wallElapsedMs = Number((performance.now() - startMonoMs).toFixed(2))
		const mimeType = audioPart.inlineData.mimeType ?? 'audio/L16;codec=pcm;rate=24000'
		const rawBytes = new Uint8Array(Buffer.from(audioPart.inlineData.data, 'base64'))
		const isWav =
			mimeType.toLowerCase().includes('wav') ||
			(rawBytes[0] === 0x52 && rawBytes[1] === 0x49 && rawBytes[2] === 0x46 && rawBytes[3] === 0x46)
		const wavBytes = isWav
			? rawBytes
			: wrapRawPcm16MonoWav(rawBytes, parseSampleRateFromMime(mimeType, 24000))
		const wav = parseNativeRiffWav(wavBytes)

		return {
			wavBytes,
			sampleRate: wav.sampleRate,
			durationMs: Math.round(wav.durationMs),
			wallElapsedMs,
			ttfaMs: null,
			warnings: [],
		}
	}
}
