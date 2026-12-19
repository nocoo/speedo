import type {
	TtsProviderCapabilities,
	TtsSynthesisRequest,
	TtsSynthesisResult,
	TtsVoiceDescriptor,
} from '@speedo/shared'

import { type FetchRetryOptions, fetchWithRetry } from '../../adapters/http-retry.ts'
import { buildLarkyAuthHeaders, isAllowedLarkyGatewayUrl } from '../../adapters/larky-auth.ts'
import { parseNativeRiffWav } from '../../audio/wav.ts'
import { readResponseBytesWithTtfa } from './pcm-utils.ts'
import type { TtsInvokeConfig, TtsModelAdapter, TtsProbeResult } from './types.ts'

export const MAI_VOICE_21_VOICES: TtsVoiceDescriptor[] = [
	{
		voiceId: 'zh-CN-Bo:MAI-Voice-2.1',
		providerId: 'larky-mai-voice',
		displayName: 'Bo (MAI-Voice-2.1)',
		gender: 'male',
		languages: ['zh', 'zh-en'],
		traits: ['中文', '高保真'],
		isCloned: false,
	},
	{
		voiceId: 'zh-CN-Grant:MAI-Voice-2.1',
		providerId: 'larky-mai-voice',
		displayName: 'Grant (MAI-Voice-2.1)',
		gender: 'male',
		languages: ['zh', 'en', 'zh-en'],
		traits: ['中文', '高保真'],
		isCloned: false,
	},
	{
		voiceId: 'zh-CN-Harper:MAI-Voice-2.1',
		providerId: 'larky-mai-voice',
		displayName: 'Harper (MAI-Voice-2.1)',
		gender: 'female',
		languages: ['zh', 'en', 'zh-en'],
		traits: ['中文', '高保真'],
		isCloned: false,
	},
	{
		voiceId: 'zh-CN-Lan:MAI-Voice-2.1',
		providerId: 'larky-mai-voice',
		displayName: 'Lan (MAI-Voice-2.1)',
		gender: 'female',
		languages: ['zh', 'zh-en'],
		traits: ['中文', '高保真'],
		isCloned: false,
	},
	{
		voiceId: 'zh-CN-Mei:MAI-Voice-2.1',
		providerId: 'larky-mai-voice',
		displayName: 'Mei (MAI-Voice-2.1)',
		gender: 'female',
		languages: ['zh', 'zh-en'],
		traits: ['中文', '高保真'],
		isCloned: false,
	},
]

function escapeXml(raw: string): string {
	return raw
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;')
}

export function normalizeMaiVoice21Id(rawVoiceId: string): string {
	const cleaned = rawVoiceId.trim() || 'zh-CN-Bo:MAI-Voice-2.1'
	if (/flash/i.test(cleaned)) {
		throw new Error(
			`Flash MAI-Voice variants are forbidden in Speedo ('${cleaned}'); use MAI-Voice-2.1 only`,
		)
	}
	const colonIdx = cleaned.indexOf(':')
	if (colonIdx > 0) {
		const speaker = cleaned.slice(0, colonIdx).trim()
		const model = cleaned.slice(colonIdx + 1).trim()
		if (model !== 'MAI-Voice-2.1') {
			throw new Error(
				`Unsupported MAI-Voice model '${model}' in '${cleaned}'; only MAI-Voice-2.1 is allowed`,
			)
		}
		return `${speaker}:MAI-Voice-2.1`
	}
	return `${cleaned}:MAI-Voice-2.1`
}

export function buildMaiVoiceSsml(
	rawVoiceId: string,
	text: string,
	language: string,
	instruct?: string,
): string {
	const voiceName = normalizeMaiVoice21Id(rawVoiceId)
	const xmlLang = language.trim().toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN'
	const escapedBody = escapeXml(text)
	const style = instruct?.trim()
	const inner = style
		? `<mstts:express-as style="${escapeXml(style)}">${escapedBody}</mstts:express-as>`
		: escapedBody
	return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${xmlLang}"><voice name="${escapeXml(voiceName)}">${inner}</voice></speak>`
}

export interface LarkyMaiVoiceAdapterOptions {
	providerId?: string
	ttsUrl: string
	voicesUrl: string
	apiKey: string
	fetchImpl?: typeof globalThis.fetch
	retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>
}

interface AzureVoiceListEntry {
	ShortName?: string
	DisplayName?: string
	Locale?: string
	Gender?: string
}

export class LarkyMaiVoiceAdapter implements TtsModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'larky-mai-voice'
	readonly displayName = 'MAI-Voice-2.1 (Larky Gateway)'
	readonly modelName = 'MAI-Voice-2.1'
	readonly modelVersion = 'MAI-Voice-2.1'
	readonly location = 'cloud' as const
	readonly defaultConcurrency = 2
	readonly capabilities: TtsProviderCapabilities = {
		supportsSync: true,
		supportsStreamingAudio: false,
		supportsStreamingTextIn: false,
		supportsAsyncLongform: false,
		supportsVoiceCloning: false,
		supportsPresetVoices: true,
		supportsMultiSpeaker: false,
		supportsInstruct: true,
		nativeSampleRates: [24000],
		maxSyncTokens: null,
	}

	private readonly ttsUrl: string
	private readonly voicesUrl: string
	private readonly apiKey: string
	private readonly fetchFn: typeof globalThis.fetch
	private readonly retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>

	constructor(options: LarkyMaiVoiceAdapterOptions) {
		this.providerId = options.providerId?.trim() || 'larky-mai-voice'
		this.ttsUrl = options.ttsUrl.trim()
		this.voicesUrl = options.voicesUrl.trim()
		this.apiKey = options.apiKey.trim()
		this.fetchFn = options.fetchImpl ?? globalThis.fetch
		this.retryOptions = options.retryOptions
	}

	async listVoices(signal?: AbortSignal): Promise<TtsVoiceDescriptor[]> {
		if (!this.apiKey || !this.voicesUrl || !isAllowedLarkyGatewayUrl(this.voicesUrl)) {
			return MAI_VOICE_21_VOICES
		}
		try {
			const res = await this.fetchFn(this.voicesUrl, {
				headers: buildLarkyAuthHeaders(this.apiKey),
				signal,
			})
			if (!res.ok) return MAI_VOICE_21_VOICES
			const rows = (await res.json()) as AzureVoiceListEntry[]
			if (!Array.isArray(rows) || rows.length === 0) return MAI_VOICE_21_VOICES
			const filtered = rows
				.filter((r) => typeof r.ShortName === 'string' && !/flash/i.test(r.ShortName))
				.filter((r) => String(r.ShortName).includes('MAI-Voice-2.1'))
				.map((r) => {
					const rawGender = (r.Gender ?? '').toLowerCase()
					const gender: TtsVoiceDescriptor['gender'] =
						rawGender === 'female' ? 'female' : rawGender === 'male' ? 'male' : 'unknown'
					return {
						voiceId: String(r.ShortName),
						providerId: this.providerId,
						displayName: r.DisplayName?.trim() || String(r.ShortName),
						gender,
						languages: r.Locale ? [r.Locale] : ['zh-CN'],
						traits: ['中文', '高保真'],
						isCloned: false,
					}
				})
			return filtered.length > 0 ? filtered : MAI_VOICE_21_VOICES
		} catch {
			return MAI_VOICE_21_VOICES
		}
	}

	async probe(signal?: AbortSignal): Promise<TtsProbeResult> {
		const start = performance.now()
		if (!isAllowedLarkyGatewayUrl(this.ttsUrl)) {
			return {
				providerId: this.providerId,
				ok: false,
				latencyMs: 0,
				detail: 'Larky MAI-Voice URL is missing or invalid',
			}
		}
		if (!this.apiKey) {
			return {
				providerId: this.providerId,
				ok: false,
				latencyMs: 0,
				detail: 'Larky API key is not configured',
			}
		}
		try {
			const res = await this.fetchFn(this.voicesUrl, {
				headers: buildLarkyAuthHeaders(this.apiKey),
				signal,
			})
			const latencyMs = Math.round(performance.now() - start)
			if (!res.ok) {
				return {
					providerId: this.providerId,
					ok: false,
					latencyMs,
					detail: `Larky MAI-Voice HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`,
				}
			}
			return {
				providerId: this.providerId,
				ok: true,
				latencyMs,
				detail: 'Larky MAI-Voice-2.1 gateway ready',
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
		if (!isAllowedLarkyGatewayUrl(this.ttsUrl)) {
			throw new Error('Larky MAI-Voice gateway URL is invalid or unconfigured')
		}
		if (!this.apiKey) {
			throw new Error('Larky API key is not configured for MAI-Voice-2.1')
		}

		const ssml = buildMaiVoiceSsml(
			request.voiceId,
			request.text,
			request.language,
			request.instruct,
		)
		const startMonoMs = performance.now()
		const res = await fetchWithRetry(
			() =>
				this.fetchFn(this.ttsUrl, {
					method: 'POST',
					headers: {
						...buildLarkyAuthHeaders(this.apiKey),
						'Content-Type': 'application/ssml+xml',
						'X-Microsoft-OutputFormat': 'riff-24khz-16bit-mono-pcm',
						'User-Agent': 'speedo-tts-eval',
					},
					body: ssml,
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
