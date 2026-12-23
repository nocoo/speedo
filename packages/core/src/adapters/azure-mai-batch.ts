import type {
	AsrModelAdapter,
	BatchRawOutput,
	EvalInvokeConfig,
	LarkyKeySource,
	ProviderCapabilities,
	ReportedWordTiming,
	SampleInvokeMeta,
	SpeakerTurnSegment,
} from '@speedo/shared'

import { type FetchRetryOptions, fetchWithRetry } from './http-retry.ts'
import {
	buildLarkyAuthHeaders,
	buildLarkyMaiBatchUrl,
	isAllowedLarkyGatewayUrl,
	normalizeLarkyGatewayUrl,
} from './larky-auth.ts'

export interface AzureMaiBatchAdapterOptions {
	providerId?: string
	baseUrl: string
	apiKey: string
	keySource?: LarkyKeySource
	model?: string
	maxHotwords?: number
	apiVersion?: string
	enableDiarization?: boolean
	fetchImpl?: typeof globalThis.fetch
	retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>
}

interface MaiFastTranscriptionPayload {
	durationMilliseconds?: number
	combinedPhrases?: Array<{ text?: string }>
	phrases?: Array<{
		speaker?: number
		offsetMilliseconds?: number
		durationMilliseconds?: number
		text?: string
		locale?: string
		confidence?: number
		words?: Array<{
			text?: string
			offsetMilliseconds?: number
			durationMilliseconds?: number
		}>
	}>
}

export class AzureMaiBatchAdapter implements AsrModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'azure-mai-fast'
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location = 'cloud' as const
	readonly capabilities: ProviderCapabilities

	private readonly baseUrl: string
	private readonly apiKey: string
	private readonly maxHotwords: number
	private readonly apiVersion: string
	private readonly enableDiarization: boolean
	private readonly fetchFn: typeof globalThis.fetch
	private readonly retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>

	constructor(options: AzureMaiBatchAdapterOptions) {
		this.baseUrl = normalizeLarkyGatewayUrl(options.baseUrl)
		this.apiKey = options.apiKey.trim()
		this.modelName = options.model?.trim() || 'MAI-Transcribe-2.5'
		this.maxHotwords =
			options.maxHotwords ?? (this.modelName.toLowerCase().includes('2.5') ? 10_000 : 200)
		this.apiVersion = options.apiVersion?.trim() || '2025-10-15'
		this.modelVersion = `${this.modelName}@${this.apiVersion}`
		this.providerId = options.providerId?.trim() || 'azure-mai-2.5'
		this.displayName = `Azure MAI via Larky (${this.modelName})`
		this.enableDiarization = options.enableDiarization ?? true
		this.fetchFn = options.fetchImpl ?? globalThis.fetch
		this.retryOptions = options.retryOptions
		this.capabilities = {
			supportsBatch: true,
			supportsStreaming: false,
			supportsPartials: false,
			supportsDiarization: this.enableDiarization,
			diarization: this.enableDiarization
				? { mode: 'native_batch', granularity: 'turn' }
				: { mode: 'none' },
			supportsWordTimestamps: false,
			supportsContextualBiasing: true,
			hotwordMaxTerms: this.maxHotwords,
			hotwordLimitLabel: `Up to ${this.maxHotwords.toLocaleString('en-US')} terms`,
			hotwordMechanism: 'phrase_list',
			outputsFormattedText: true,
			itnToggleable: false,
			supportsCleanMode: true,
			supportsCodeSwitching: true,
			supportsAutoLid: true,
			supportedSampleRates: [16000],
		}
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
		_sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<BatchRawOutput> {
		if (!isAllowedLarkyGatewayUrl(this.baseUrl)) {
			throw new Error(
				`Invalid or unconfigured Larky MAI gateway URL '${this.baseUrl}'. Set LARKY_MAI_BASE_URL or configure ~/.config/larky/keys/speedo.env.`,
			)
		}
		if (!this.apiKey) {
			throw new Error(
				'Larky API key is not configured. Set LARKY_API_KEY, configure Settings, or provision ~/.config/larky/keys/speedo.env.',
			)
		}

		const safeBytes = new Uint8Array(wavBuffer.byteLength)
		safeBytes.set(wavBuffer)

		// Verified MAI-Transcribe-2.5 contract:
		// 1. Omit `locales` by default to activate native 65-language LID + code-switching.
		// 2. Never pass `diarization.maxSpeakers` (rejected with HTTP 400).
		const enhancedMode: Record<string, unknown> = {
			enabled: true,
			model: this.modelName,
		}
		if (config.transcribeStyle) {
			enhancedMode.modelOptions = {
				transcribeStyle: config.transcribeStyle,
			}
		}
		const definition: Record<string, unknown> = {
			enhancedMode,
		}
		if (this.enableDiarization) {
			definition.diarization = { enabled: true }
		}
		if (config.language && config.language !== 'multi' && config.language !== 'zh-en') {
			const singleLocale = mapSingleLocale(config.language)
			if (singleLocale) {
				definition.locales = [singleLocale]
			}
		}
		if (config.hotwords && config.hotwords.length > 0) {
			definition.phraseList = {
				phrases: config.hotwords.slice(0, this.maxHotwords),
			}
		}
		const definitionJson = JSON.stringify(definition)
		const url = buildLarkyMaiBatchUrl(this.baseUrl, this.apiVersion)
		const headers = buildLarkyAuthHeaders(this.apiKey)

		const res = await fetchWithRetry(
			async () => {
				const form = new FormData()
				form.append('audio', new Blob([safeBytes], { type: 'audio/wav' }), 'audio.wav')
				form.append('definition', definitionJson)
				return this.fetchFn(url, {
					method: 'POST',
					headers,
					redirect: 'manual',
					body: form,
					signal,
				})
			},
			{
				...this.retryOptions,
				signal,
			},
		)

		if (!res.ok) {
			const detail = await res.text()
			throw new Error(`${this.modelName} HTTP ${res.status}: ${detail.slice(0, 300)}`)
		}

		const payload = (await res.json()) as MaiFastTranscriptionPayload
		const combined = (payload.combinedPhrases ?? [])
			.map((c) => (c.text ?? '').trim())
			.filter(Boolean)
			.join(' ')
		const fromPhrases = (payload.phrases ?? [])
			.map((p) => (p.text ?? '').trim())
			.filter(Boolean)
			.join(' ')
		const text = combined || fromPhrases
		const speakerTurns: SpeakerTurnSegment[] = []
		const words: ReportedWordTiming[] = []
		for (const p of payload.phrases ?? []) {
			const pText = (p.text ?? '').trim()
			const startMs = Math.round(p.offsetMilliseconds ?? 0)
			const endMs = Math.round(startMs + (p.durationMilliseconds ?? 0))
			if (p.speaker !== undefined && pText) {
				speakerTurns.push({
					speaker: `spk_${p.speaker}`,
					startMs,
					endMs,
					text: pText,
				})
			}
			for (const w of p.words ?? []) {
				const wordText = (w.text ?? '').trim()
				if (!wordText || typeof w.offsetMilliseconds !== 'number') continue
				const wStart = Math.round(w.offsetMilliseconds)
				const wEnd = Math.round(wStart + (w.durationMilliseconds ?? 0))
				words.push({ word: wordText, startMs: wStart, endMs: wEnd })
			}
		}

		return {
			text,
			...(words.length > 0 ? { words } : {}),
			...(speakerTurns.length > 0 ? { speakerTurns } : {}),
			rawPayload: {
				meta: {
					requestId:
						res.headers.get('ms-azure-ai-mai-request-id') ?? res.headers.get('apim-request-id'),
					servedModel: res.headers.get('ms-azure-ai-mai-model'),
					region: res.headers.get('x-ms-region'),
				},
				body: payload,
			},
		}
	}
}

const MAI_LOCALE_MAP: Readonly<Record<string, string>> = {
	af: 'af-ZA',
	ar: 'ar-SA',
	as: 'as-IN',
	az: 'az-AZ',
	bg: 'bg-BG',
	bn: 'bn-IN',
	bs: 'bs-BA',
	ca: 'ca-ES',
	cs: 'cs-CZ',
	cy: 'cy-GB',
	da: 'da-DK',
	de: 'de-DE',
	el: 'el-GR',
	en: 'en-US',
	es: 'es-ES',
	et: 'et-EE',
	fa: 'fa-IR',
	fi: 'fi-FI',
	fil: 'fil-PH',
	fr: 'fr-FR',
	gl: 'gl-ES',
	gu: 'gu-IN',
	he: 'he-IL',
	hi: 'hi-IN',
	hr: 'hr-HR',
	hu: 'hu-HU',
	hy: 'hy-AM',
	id: 'id-ID',
	is: 'is-IS',
	it: 'it-IT',
	ja: 'ja-JP',
	jv: 'jv-ID',
	kk: 'kk-KZ',
	kn: 'kn-IN',
	ko: 'ko-KR',
	lt: 'lt-LT',
	lv: 'lv-LV',
	mk: 'mk-MK',
	ml: 'ml-IN',
	mr: 'mr-IN',
	ms: 'ms-MY',
	my: 'my-MM',
	nb: 'nb-NO',
	ne: 'ne-NP',
	nl: 'nl-NL',
	or: 'or-IN',
	pa: 'pa-IN',
	pl: 'pl-PL',
	pt: 'pt-BR',
	ro: 'ro-RO',
	ru: 'ru-RU',
	sk: 'sk-SK',
	sl: 'sl-SI',
	sr: 'sr-RS',
	sv: 'sv-SE',
	sw: 'sw-KE',
	ta: 'ta-IN',
	te: 'te-IN',
	th: 'th-TH',
	tr: 'tr-TR',
	uk: 'uk-UA',
	ur: 'ur-PK',
	vi: 'vi-VN',
	yue: 'yue-CN',
	zh: 'zh-CN',
	'zh-tw': 'zh-TW',
	'zh-hant': 'zh-TW',
	'zh-hant-tw': 'zh-TW',
	'zh-hk': 'zh-HK',
	'zh-hant-hk': 'zh-HK',
	'zh-cn': 'zh-CN',
	'en-us': 'en-US',
	'en-gb': 'en-GB',
	'en-in': 'en-IN',
	'en-au': 'en-AU',
	'en-sg': 'en-SG',
	'en-za': 'en-ZA',
	'en-ie': 'en-IE',
	'en-ca': 'en-CA',
	'en-nz': 'en-NZ',
	'sr-cyrl': 'sr-RS',
	'sr-latn': 'sr-Latn-RS',
}

function mapSingleLocale(lang: string): string | null {
	const cleaned = lang.trim().toLowerCase()
	if (!cleaned) return null
	const direct = MAI_LOCALE_MAP[cleaned]
	if (direct) return direct
	// Allow explicit BCP-47 region tags only when their base language is supported by MAI-2.5.
	const parts = cleaned.split('-')
	if (
		parts.length === 2 &&
		parts[0] &&
		parts[1] &&
		parts[1].length === 2 &&
		parts[0] in MAI_LOCALE_MAP
	) {
		return `${parts[0]}-${parts[1].toUpperCase()}`
	}
	return null
}
