import type {
	AsrModelAdapter,
	BatchRawOutput,
	EvalInvokeConfig,
	ProviderCapabilities,
	ReportedWordTiming,
	SampleInvokeMeta,
	SpeakerTurnSegment,
} from '@speedo/shared'

import { type FetchRetryOptions, fetchWithRetry } from './http-retry.ts'

export interface GeminiTranscribeBatchAdapterOptions {
	providerId: string
	model: string
	baseUrl?: string
	apiKey: string
	keySource?: 'settings' | 'env' | 'magpie' | 'none'
	fetchImpl?: typeof globalThis.fetch
	retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>
}

interface GeminiTranscribeWord {
	word?: string
	startOffset?: string
	endOffset?: string
}

interface GeminiAudioTranscriptionPart {
	text?: string
	speakerLabel?: string
	languageCode?: string
	words?: GeminiTranscribeWord[]
}

interface GeminiTranscribeResponse {
	candidates?: Array<{
		content?: {
			parts?: Array<{
				text?: string
				audioTranscription?: GeminiAudioTranscriptionPart
			}>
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

const DIARIZATION_MAX_DURATION_MS = 15 * 60_000

const LANG_TO_BCP47: Record<string, string> = {
	en: 'en-US',
	zh: 'zh-CN',
	ja: 'ja-JP',
	ko: 'ko-KR',
	fr: 'fr-FR',
	de: 'de-DE',
	es: 'es-ES',
	ar: 'ar-SA',
}

export function mapGeminiLanguageCodes(language?: string): string[] | undefined {
	if (!language) return undefined
	const cleaned = language.trim()
	if (!cleaned || cleaned === 'auto' || cleaned === 'none' || cleaned === 'zh-en') {
		return undefined
	}
	const lower = cleaned.toLowerCase()
	if (LANG_TO_BCP47[lower]) return [LANG_TO_BCP47[lower]]
	if (/^[a-z]{2,3}-[A-Za-z]{2,4}$/.test(cleaned)) return [cleaned]
	return undefined
}

export function parseProtoDurationMs(offset: string | undefined): number | null {
	if (!offset) return null
	const match = /^(-?\d+(?:\.\d+)?)s$/i.exec(offset.trim())
	if (!match?.[1]) return null
	const sec = Number.parseFloat(match[1])
	return Number.isFinite(sec) ? Math.round(sec * 1000) : null
}

function joinTranscriptParts(segments: readonly string[]): string {
	let acc = ''
	for (const seg of segments) {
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

export class GeminiTranscribeBatchAdapter implements AsrModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'gemini-transcribe-batch'
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location = 'cloud' as const
	readonly capabilities: ProviderCapabilities = {
		supportsBatch: true,
		supportsStreaming: false,
		supportsPartials: false,
		maxAudioDurationSec: 28800,
		supportsDiarization: true,
		diarization: {
			mode: 'native_batch',
			maxSpeakers: 8,
			maxDurationSec: 900,
			granularity: 'turn',
			mutuallyExclusiveWith: ['hotwords'],
		},
		supportsWordTimestamps: true,
		wordTimestampsExclusions: ['hotwords'],
		supportsContextualBiasing: true,
		hotwordMaxTerms: 1000,
		hotwordLimitLabel: 'Up to 1,000 terms',
		hotwordMechanism: 'custom_vocabulary',
		outputsFormattedText: true,
		itnToggleable: false,
		supportsCleanMode: false,
		supportsCodeSwitching: true,
		supportsAutoLid: false,
		supportedSampleRates: [16000],
	}

	private readonly baseUrl: string
	private readonly apiKey: string
	private readonly keySource: 'settings' | 'env' | 'magpie' | 'none'
	private readonly fetchFn: typeof globalThis.fetch
	private readonly retryOptions?: Omit<FetchRetryOptions, 'signal' | 'onAuthExpired'>

	constructor(options: GeminiTranscribeBatchAdapterOptions) {
		this.providerId = options.providerId.trim()
		this.modelName = options.model.trim()
		this.modelVersion = this.modelName
		this.displayName =
			this.modelName === 'gemini-transcribe-1'
				? 'Gemini Transcribe 1'
				: `Gemini Transcribe (${this.modelName})`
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
		sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<BatchRawOutput> {
		if (!this.apiKey) {
			throw new Error(
				`Gemini API key is not configured for ${this.providerId} (set it in Settings, GEMINI_API_KEY, or ~/.config/magpie/providers.json)`,
			)
		}

		const audioBase64 = Buffer.from(wavBuffer).toString('base64')
		const endpoint = `${this.baseUrl}/models/${encodeURIComponent(this.modelName)}:generateContent`
		const languageCodes = mapGeminiLanguageCodes(config.language)
		const hotwords = config.hotwords?.map((w) => w.trim()).filter(Boolean) ?? []

		// Gemini Transcribe API forbids combining customVocabulary with wordTimestamp or diarization.
		const audioTranscriptionConfig: Record<string, unknown> = {
			mode: 'VERBATIM',
			...(languageCodes ? { languageCodes } : {}),
			...(hotwords.length > 0
				? { customVocabulary: hotwords.slice(0, 1000) }
				: {
						wordTimestamp: true,
						...(sampleMeta.durationMs <= DIARIZATION_MAX_DURATION_MS ? { diarization: true } : {}),
					}),
		}

		const bodyJson = JSON.stringify({
			contents: [
				{
					role: 'user',
					parts: [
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
				audioTranscriptionConfig,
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
			throw new Error(`Gemini Transcribe HTTP ${res.status}: ${errText.slice(0, 300)}`)
		}

		const payload = (await res.json()) as GeminiTranscribeResponse
		const parts = payload.candidates?.[0]?.content?.parts ?? []

		const textSegments: string[] = []
		const words: ReportedWordTiming[] = []
		const speakerTurns: SpeakerTurnSegment[] = []

		for (const part of parts) {
			const tr = part.audioTranscription
			const partText = (tr?.text ?? part.text ?? '').trim()
			if (partText) textSegments.push(partText)

			let partStartMs: number | undefined
			let partEndMs: number | undefined
			for (const w of tr?.words ?? []) {
				const token = w.word?.trim()
				const startMs = parseProtoDurationMs(w.startOffset)
				const endMs = parseProtoDurationMs(w.endOffset)
				if (token && startMs !== null && endMs !== null) {
					words.push({ word: token, startMs, endMs })
					if (partStartMs === undefined || startMs < partStartMs) partStartMs = startMs
					if (partEndMs === undefined || endMs > partEndMs) partEndMs = endMs
				}
			}

			if (tr?.speakerLabel && partText) {
				speakerTurns.push({
					speaker: tr.speakerLabel,
					text: partText,
					...(partStartMs !== undefined ? { startMs: partStartMs } : {}),
					...(partEndMs !== undefined ? { endMs: partEndMs } : {}),
				})
			}
		}

		return {
			text: joinTranscriptParts(textSegments),
			...(words.length > 0 ? { words } : {}),
			...(speakerTurns.length > 0 ? { speakerTurns } : {}),
			rawPayload: {
				keySource: this.keySource,
				modelVersion: payload.modelVersion || this.modelVersion,
				finishReason: payload.candidates?.[0]?.finishReason,
				usageMetadata: payload.usageMetadata,
			},
		}
	}
}
