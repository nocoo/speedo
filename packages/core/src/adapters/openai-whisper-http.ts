import type {
	AsrModelAdapter,
	BatchRawOutput,
	EvalInvokeConfig,
	ProviderCapabilities,
	ReportedWordTiming,
	SampleInvokeMeta,
} from '@speedo/shared'

export const WHISPER_INITIAL_PROMPT_SAFE_MAX_TERMS = 35
export const WHISPER_INITIAL_PROMPT_SAFE_MAX_CHARS = 300

export function buildBoundedHotwordPrompt(
	hotwords: readonly string[] | undefined,
	options?: { maxTerms?: number; maxChars?: number },
): string {
	if (!hotwords || hotwords.length === 0) return ''
	const maxTerms =
		options?.maxTerms !== undefined && options.maxTerms > 0
			? options.maxTerms
			: Number.POSITIVE_INFINITY
	const maxChars =
		options?.maxChars !== undefined && options.maxChars > 0
			? options.maxChars
			: Number.POSITIVE_INFINITY

	const seen = new Set<string>()
	const selected: string[] = []
	let currentChars = 0
	for (const raw of hotwords) {
		const clean = raw.trim().replace(/\s+/g, ' ')
		if (!clean) continue
		const key = clean.toLowerCase()
		if (seen.has(key)) continue
		const addedLen = selected.length === 0 ? clean.length : clean.length + 2
		if (selected.length >= maxTerms) break
		if (selected.length > 0 && currentChars + addedLen > maxChars) break
		seen.add(key)
		selected.push(clean)
		currentChars += addedLen
	}
	return selected.join(', ')
}

export interface OpenAiWhisperHttpAdapterOptions {
	providerId?: string
	displayName?: string
	baseUrl: string
	model: string
	capabilities?: Partial<ProviderCapabilities>
	maxPromptTerms?: number
	maxPromptChars?: number
	fetchImpl?: typeof globalThis.fetch
}

interface OpenAiTranscriptionVerboseJson {
	text?: string
	duration?: number
	words?: Array<{ word?: string; start?: number; end?: number }>
}

export class OpenAiWhisperHttpAdapter implements AsrModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'openai-whisper-http'
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location = 'local' as const
	// Local Whisper serves offline/chunked decoding only; never fake streaming via external sliding windows.
	readonly capabilities: ProviderCapabilities

	private readonly baseUrl: string
	private readonly maxPromptTerms?: number
	private readonly maxPromptChars?: number
	private readonly fetchFn: typeof globalThis.fetch

	constructor(options: OpenAiWhisperHttpAdapterOptions) {
		this.baseUrl = options.baseUrl.replace(/\/+$/, '')
		this.modelName = options.model.trim() || 'whisper-large-v3-turbo'
		this.modelVersion = this.modelName
		this.providerId = options.providerId?.trim() || 'local-whisper-http'
		this.displayName = options.displayName?.trim() || `Local Whisper (${this.modelName})`
		const isInitialPrompt = options.capabilities?.hotwordMechanism === 'initial_prompt'
		this.maxPromptTerms =
			options.maxPromptTerms ??
			(isInitialPrompt ? WHISPER_INITIAL_PROMPT_SAFE_MAX_TERMS : undefined)
		this.maxPromptChars =
			options.maxPromptChars ??
			(isInitialPrompt ? WHISPER_INITIAL_PROMPT_SAFE_MAX_CHARS : undefined)
		this.capabilities = {
			supportsBatch: options.capabilities?.supportsBatch ?? true,
			supportsStreaming: false,
			supportsPartials: false,
			...(options.capabilities?.vadModes ? { vadModes: options.capabilities.vadModes } : {}),
			...(options.capabilities?.maxAudioDurationSec !== undefined
				? { maxAudioDurationSec: options.capabilities.maxAudioDurationSec }
				: {}),
			...(options.capabilities?.maxFileSizeMb !== undefined
				? { maxFileSizeMb: options.capabilities.maxFileSizeMb }
				: {}),
			supportsDiarization: options.capabilities?.supportsDiarization ?? false,
			diarization: options.capabilities?.diarization ?? { mode: 'none' },
			supportsWordTimestamps: options.capabilities?.supportsWordTimestamps ?? true,
			...(options.capabilities?.wordTimestampsExclusions
				? { wordTimestampsExclusions: options.capabilities.wordTimestampsExclusions }
				: {}),
			supportsContextualBiasing: options.capabilities?.supportsContextualBiasing ?? true,
			...(options.capabilities?.hotwordMaxTerms !== undefined
				? { hotwordMaxTerms: options.capabilities.hotwordMaxTerms }
				: {}),
			...(options.capabilities?.hotwordLimitLabel !== undefined
				? { hotwordLimitLabel: options.capabilities.hotwordLimitLabel }
				: {}),
			...(options.capabilities?.hotwordMechanism !== undefined
				? { hotwordMechanism: options.capabilities.hotwordMechanism }
				: {}),
			outputsFormattedText: options.capabilities?.outputsFormattedText ?? true,
			itnToggleable: options.capabilities?.itnToggleable ?? false,
			supportsCleanMode: options.capabilities?.supportsCleanMode ?? false,
			supportsCodeSwitching: options.capabilities?.supportsCodeSwitching ?? true,
			supportsAutoLid: options.capabilities?.supportsAutoLid ?? true,
			supportedSampleRates: options.capabilities?.supportedSampleRates ?? [16000],
			...(options.capabilities?.supportsMultichannel !== undefined
				? { supportsMultichannel: options.capabilities.supportsMultichannel }
				: {}),
		}
		this.fetchFn = options.fetchImpl ?? globalThis.fetch
	}

	async transcribeBatch(
		wavBuffer: Uint8Array,
		sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<BatchRawOutput> {
		const copy = new Uint8Array(wavBuffer.byteLength)
		copy.set(wavBuffer)
		const form = new FormData()
		form.append('file', new Blob([copy], { type: 'audio/wav' }), `${sampleMeta.sampleId}.wav`)
		form.append('model', this.modelName)
		form.append('response_format', 'verbose_json')
		if (this.capabilities.supportsWordTimestamps) {
			form.append('timestamp_granularities[]', 'word')
		}
		if (config.language && config.language !== 'multi' && config.language !== 'zh-en') {
			form.append('language', config.language)
		}
		if (
			this.capabilities.supportsContextualBiasing &&
			config.hotwords &&
			config.hotwords.length > 0
		) {
			const prompt = buildBoundedHotwordPrompt(config.hotwords, {
				maxTerms: this.maxPromptTerms,
				maxChars: this.maxPromptChars,
			})
			if (prompt) {
				form.append('prompt', prompt)
			}
		}

		const res = await this.fetchFn(`${this.baseUrl}/audio/transcriptions`, {
			method: 'POST',
			headers: { 'X-Kiwy-Caller': 'speedo' },
			body: form,
			signal,
		})
		if (!res.ok) {
			const detail = (await res.text()).slice(0, 300)
			throw new Error(`${this.displayName} HTTP ${res.status}: ${detail}`)
		}
		const headerDecodeMs = Number(res.headers.get('x-decode-ms'))
		const engineReportedDecodeMs =
			Number.isFinite(headerDecodeMs) && headerDecodeMs > 0
				? Number(headerDecodeMs.toFixed(2))
				: undefined
		const payload = (await res.json()) as OpenAiTranscriptionVerboseJson
		const words: ReportedWordTiming[] | undefined = Array.isArray(payload.words)
			? payload.words
					.filter(
						(w) =>
							typeof w.word === 'string' &&
							typeof w.start === 'number' &&
							typeof w.end === 'number',
					)
					.map((w) => ({
						word: String(w.word).trim(),
						startMs: Math.round(Number(w.start) * 1000),
						endMs: Math.round(Number(w.end) * 1000),
					}))
			: undefined

		return {
			text: (payload.text ?? '').trim(),
			...(words && words.length > 0 ? { words } : {}),
			...(engineReportedDecodeMs !== undefined ? { engineReportedDecodeMs } : {}),
			rawPayload: payload,
		}
	}
}
