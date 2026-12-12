import type {
	AsrModelAdapter,
	BatchRawOutput,
	EvalInvokeConfig,
	ProviderCapabilities,
	ReportedWordTiming,
	SampleInvokeMeta,
	SpeakerTurnSegment,
} from '@speedo/shared'
import { AZURE_AI_SCOPE, AzCliTokenProvider, isAllowedAzureAiHost } from './azure-auth.ts'
import { type FetchRetryOptions, fetchWithRetry } from './http-retry.ts'

export interface AzureMaiBatchAdapterOptions {
	providerId?: string
	host: string
	tenantId: string
	model?: string
	maxHotwords?: number
	apiVersion?: string
	enableDiarization?: boolean
	tokenProvider?: AzCliTokenProvider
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

	private readonly host: string
	private readonly maxHotwords: number
	private readonly apiVersion: string
	private readonly enableDiarization: boolean
	private readonly tokens: AzCliTokenProvider
	private readonly fetchFn: typeof globalThis.fetch
	private readonly retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>

	constructor(options: AzureMaiBatchAdapterOptions) {
		this.host = options.host.trim()
		this.modelName = options.model?.trim() || 'MAI-Transcribe-2.5'
		this.maxHotwords =
			options.maxHotwords ?? (this.modelName.toLowerCase().includes('2.5') ? 10_000 : 200)
		this.apiVersion = options.apiVersion?.trim() || '2025-10-15'
		this.modelVersion = `${this.modelName}@${this.apiVersion}`
		this.providerId = options.providerId?.trim() || 'azure-mai-2.5'
		this.displayName = `Azure AI Foundry (${this.modelName})`
		this.enableDiarization = options.enableDiarization ?? true
		this.tokens = options.tokenProvider ?? new AzCliTokenProvider(options.tenantId)
		this.fetchFn = options.fetchImpl ?? globalThis.fetch
		this.retryOptions = options.retryOptions
		this.capabilities = {
			supportsBatch: true,
			supportsStreaming: false,
			supportsPartials: false,
			supportsWordTimestamps: false,
			supportsContextualBiasing: true,
			hotwordMaxTerms: this.maxHotwords,
			hotwordLimitLabel: `Up to ${this.maxHotwords.toLocaleString('en-US')} terms`,
			hotwordMechanism: 'phrase_list',
			outputsFormattedText: true,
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
		if (!isAllowedAzureAiHost(this.host)) {
			throw new Error(
				`Invalid Azure AI Foundry host '${this.host}'; expected *.services.ai.azure.com`,
			)
		}

		const safeBytes = new Uint8Array(wavBuffer.byteLength)
		safeBytes.set(wavBuffer)

		// Verified MAI-Transcribe-2.5 contract:
		// 1. Omit `locales` by default to activate native 65-language LID + code-switching.
		// 2. Never pass `diarization.maxSpeakers` (rejected with HTTP 400).
		const definition: Record<string, unknown> = {
			enhancedMode: {
				enabled: true,
				model: this.modelName,
			},
		}
		if (this.enableDiarization) {
			definition.diarization = { enabled: true }
		}
		if (config.language && !config.language.includes('-')) {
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
		const url = `https://${this.host}/speechtotext/transcriptions:transcribe?api-version=${encodeURIComponent(this.apiVersion)}`

		const res = await fetchWithRetry(
			async () => {
				const token = await this.tokens.getToken(AZURE_AI_SCOPE)
				const form = new FormData()
				form.append('audio', new Blob([safeBytes], { type: 'audio/wav' }), 'audio.wav')
				form.append('definition', definitionJson)
				return this.fetchFn(url, {
					method: 'POST',
					headers: {
						Authorization: `Bearer ${token}`,
					},
					redirect: 'manual',
					body: form,
					signal,
				})
			},
			{
				...this.retryOptions,
				signal,
				onAuthExpired: () => this.tokens.invalidate(),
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

function mapSingleLocale(lang: string): string | null {
	const table: Record<string, string> = {
		en: 'en-US',
		zh: 'zh-CN',
		ja: 'ja-JP',
		fr: 'fr-FR',
		es: 'es-ES',
	}
	return table[lang.toLowerCase()] ?? null
}
