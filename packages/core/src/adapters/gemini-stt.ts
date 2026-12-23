import type {
	AsrModelAdapter,
	BatchRawOutput,
	EvalInvokeConfig,
	ProviderCapabilities,
	SampleInvokeMeta,
} from '@speedo/shared'

import { type FetchRetryOptions, fetchWithRetry } from './http-retry.ts'

export interface GeminiSttAdapterOptions {
	providerId: string
	model: string
	baseUrl?: string
	apiKey: string
	keySource?: 'settings' | 'env' | 'magpie' | 'none'
	fetchImpl?: typeof globalThis.fetch
	retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>
}

interface GeminiGenerateContentResponse {
	candidates?: Array<{
		content?: {
			parts?: Array<{ text?: string }>
		}
		finishReason?: string
	}>
	modelVersion?: string
	usageMetadata?: {
		promptTokenCount?: number
		candidatesTokenCount?: number
		totalTokenCount?: number
	}
}

export function buildGeminiSttPrompt(config: EvalInvokeConfig): string {
	const lines = [
		'Transcribe the spoken speech in this audio verbatim.',
		'Output ONLY the exact transcript text with standard punctuation; omit commentary, timestamps, speaker labels, and markdown.',
		'Preserve code-switching across languages and write numbers/entities naturally.',
	]
	if (config.language && config.language !== 'auto' && config.language !== 'none') {
		lines.push(`Primary language hint: ${config.language}.`)
	}
	if (config.hotwords && config.hotwords.length > 0) {
		lines.push(
			`Domain terms / named entities (spell accurately when spoken): ${config.hotwords.slice(0, 500).join(', ')}.`,
		)
	}
	return lines.join(' ')
}

export class GeminiSttAdapter implements AsrModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'gemini-stt'
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location = 'cloud' as const
	readonly capabilities: ProviderCapabilities = {
		supportsBatch: true,
		supportsStreaming: false,
		supportsPartials: false,
		supportsDiarization: false,
		diarization: { mode: 'none' },
		supportsWordTimestamps: false,
		supportsContextualBiasing: true,
		hotwordMaxTerms: 500,
		hotwordLimitLabel: 'Up to 500 terms (Prompt)',
		hotwordMechanism: 'prompt',
		outputsFormattedText: true,
		itnToggleable: false,
		supportsCleanMode: false,
		supportsCodeSwitching: true,
		supportsAutoLid: true,
		supportedSampleRates: [16000],
	}

	private readonly baseUrl: string
	private readonly apiKey: string
	private readonly keySource: 'settings' | 'env' | 'magpie' | 'none'
	private readonly fetchFn: typeof globalThis.fetch
	private readonly retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>

	constructor(options: GeminiSttAdapterOptions) {
		this.providerId = options.providerId.trim()
		this.modelName = options.model.trim()
		this.modelVersion = this.modelName
		this.displayName = `Google Gemini (${this.modelName})`
		this.baseUrl = (
			options.baseUrl?.trim() || 'https://generativelanguage.googleapis.com/v1beta'
		).replace(/\/+$/, '')
		this.apiKey = options.apiKey.trim()
		this.keySource = options.keySource ?? (this.apiKey ? 'settings' : 'none')
		this.fetchFn = options.fetchImpl ?? globalThis.fetch
		this.retryOptions = options.retryOptions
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
		if (!this.apiKey) {
			throw new Error(
				`Gemini API key is not configured for ${this.providerId} (set it in Settings, GEMINI_API_KEY, or ~/.config/magpie/providers.json)`,
			)
		}

		const audioBase64 = Buffer.from(wavBuffer).toString('base64')
		const prompt = buildGeminiSttPrompt(config)
		const endpoint = `${this.baseUrl}/models/${encodeURIComponent(this.modelName)}:generateContent`

		const bodyJson = JSON.stringify({
			contents: [
				{
					role: 'user',
					parts: [
						{ text: prompt },
						{
							inlineData: {
								mimeType: 'audio/wav',
								data: audioBase64,
							},
						},
					],
				},
			],
			generationConfig: {
				temperature: 0,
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
					body: bodyJson,
					signal,
				}),
			{
				...this.retryOptions,
				signal,
			},
		)

		if (!res.ok) {
			const errText = await res.text()
			throw new Error(`Gemini STT HTTP ${res.status}: ${errText.slice(0, 300)}`)
		}

		const payload = (await res.json()) as GeminiGenerateContentResponse
		const parts = payload.candidates?.[0]?.content?.parts ?? []
		const text = parts
			.map((p) => p.text ?? '')
			.join('')
			.trim()

		return {
			text,
			rawPayload: {
				keySource: this.keySource,
				modelVersion: payload.modelVersion || this.modelVersion,
				finishReason: payload.candidates?.[0]?.finishReason,
				usageMetadata: payload.usageMetadata,
			},
		}
	}
}
