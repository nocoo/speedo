import type {
	AsrModelAdapter,
	BatchRawOutput,
	EvalInvokeConfig,
	ProviderCapabilities,
	ReportedWordTiming,
	SampleInvokeMeta,
} from '@speedo/shared'

export interface OpenAiWhisperHttpAdapterOptions {
	providerId?: string
	baseUrl: string
	model: string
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
	readonly capabilities: ProviderCapabilities = {
		supportsBatch: true,
		supportsStreaming: false,
		supportsPartials: false,
		supportsWordTimestamps: true,
		supportsContextualBiasing: true,
		outputsFormattedText: true,
	}

	private readonly baseUrl: string
	private readonly fetchFn: typeof globalThis.fetch

	constructor(options: OpenAiWhisperHttpAdapterOptions) {
		this.baseUrl = options.baseUrl.replace(/\/+$/, '')
		this.modelName = options.model.trim() || 'whisper-large-v3-turbo'
		this.modelVersion = this.modelName
		this.providerId = options.providerId?.trim() || 'local-whisper-http'
		this.displayName = `Local Whisper (${this.modelName})`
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
		form.append('timestamp_granularities[]', 'word')
		if (config.language && config.language !== 'multi') {
			form.append('language', config.language)
		}
		if (config.hotwords && config.hotwords.length > 0) {
			form.append('prompt', config.hotwords.join(', '))
		}

		const t0 = performance.now()
		const res = await this.fetchFn(`${this.baseUrl}/audio/transcriptions`, {
			method: 'POST',
			body: form,
			signal,
		})
		if (!res.ok) {
			const detail = (await res.text()).slice(0, 300)
			throw new Error(`Local Whisper HTTP ${res.status}: ${detail}`)
		}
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
			engineReportedDecodeMs: Number((performance.now() - t0).toFixed(2)),
			rawPayload: payload,
		}
	}
}
