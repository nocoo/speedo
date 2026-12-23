import type {
	AsrModelAdapter,
	BatchRawOutput,
	EvalInvokeConfig,
	ProviderCapabilities,
	SampleInvokeMeta,
	StreamNormalizedEvent,
	StreamSessionHandle,
} from '@speedo/shared'

export interface MockSampleBehavior {
	batchText?: string
	engineDecodeMs?: number
	failMode?: 'timeout' | 'error'
	partials?: Array<{ afterChunk: number; text: string; isFinal?: boolean }>
}

export class DeterministicMockAdapter implements AsrModelAdapter {
	readonly providerId: string
	readonly adapterKind = 'mock'
	readonly displayName: string
	readonly modelName = 'deterministic-mock'
	readonly modelVersion = '1.0.0'
	readonly location = 'local' as const
	readonly capabilities: ProviderCapabilities

	private readonly behaviors: ReadonlyMap<string, MockSampleBehavior>

	constructor(options?: {
		providerId?: string
		displayName?: string
		capabilities?: Partial<ProviderCapabilities>
		behaviors?: Record<string, MockSampleBehavior>
	}) {
		this.providerId = options?.providerId ?? 'deterministic-mock'
		this.displayName = options?.displayName ?? 'Deterministic Mock ASR'
		this.capabilities = {
			supportsBatch: true,
			supportsStreaming: true,
			supportsPartials: true,
			vadModes: ['server_vad'],
			supportsDiarization: false,
			diarization: { mode: 'none' },
			supportsWordTimestamps: false,
			supportsContextualBiasing: true,
			hotwordMaxTerms: 1000,
			hotwordLimitLabel: 'Up to 1,000 terms',
			hotwordMechanism: 'phrase_list',
			outputsFormattedText: true,
			itnToggleable: false,
			supportsCleanMode: false,
			supportsCodeSwitching: true,
			supportsAutoLid: true,
			supportedSampleRates: [16000],
			...options?.capabilities,
		}
		this.behaviors = new Map(Object.entries(options?.behaviors ?? {}))
	}

	async warmup(): Promise<void> {}

	async transcribeBatch(
		_wavBuffer: Uint8Array,
		sampleMeta: SampleInvokeMeta,
		_config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<BatchRawOutput> {
		if (signal.aborted) {
			throw new DOMException('Aborted', 'AbortError')
		}
		const behavior = this.behaviors.get(sampleMeta.sampleId)
		if (behavior?.failMode === 'timeout') {
			await new Promise((_, reject) => {
				signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {
					once: true,
				})
			})
		}
		if (behavior?.failMode === 'error') {
			throw new Error(`Simulated provider error on ${sampleMeta.sampleId}`)
		}
		return {
			text: behavior?.batchText ?? '',
			engineReportedDecodeMs: behavior?.engineDecodeMs ?? 12,
			rawPayload: { mock: true, sampleId: sampleMeta.sampleId },
		}
	}

	async openStreamSession(
		sampleMeta: SampleInvokeMeta,
		_config: EvalInvokeConfig,
		_signal: AbortSignal,
	): Promise<StreamSessionHandle> {
		const behavior = this.behaviors.get(sampleMeta.sampleId)
		const queue: StreamNormalizedEvent[] = []
		let closed = false
		let notify: (() => void) | null = null

		const pushEvent = (ev: StreamNormalizedEvent) => {
			queue.push(ev)
			if (notify) {
				const fn = notify
				notify = null
				fn()
			}
		}

		return {
			async sendAudioChunk(_pcmChunk: Uint8Array, seq: number): Promise<void> {
				if (behavior?.failMode === 'error' && seq === 1) {
					pushEvent({
						type: 'error',
						cumulativeText: '',
						isFinal: false,
						receivedAtMonoMs: performance.now(),
						rawPayload: { error: 'simulated_stream_error' },
					})
					return
				}
				const matching = (behavior?.partials ?? []).filter((p) => p.afterChunk === seq)
				for (const item of matching) {
					pushEvent({
						type: item.isFinal ? 'final' : 'partial',
						cumulativeText: item.text,
						isFinal: Boolean(item.isFinal),
						receivedAtMonoMs: performance.now(),
						rawPayload: { seq },
					})
				}
			},
			async finishAudio(): Promise<void> {
				if (
					behavior?.batchText !== undefined &&
					!(behavior.partials ?? []).some((p) => p.isFinal)
				) {
					pushEvent({
						type: 'final',
						cumulativeText: behavior.batchText,
						isFinal: true,
						receivedAtMonoMs: performance.now(),
						rawPayload: { eos: true },
					})
				}
				closed = true
				if (notify) {
					const fn = notify
					notify = null
					fn()
				}
			},
			async abort(): Promise<void> {
				closed = true
				if (notify) {
					const fn = notify
					notify = null
					fn()
				}
			},
			async *events(): AsyncIterable<StreamNormalizedEvent> {
				while (!closed || queue.length > 0) {
					const nextEv = queue.shift()
					if (nextEv) {
						yield nextEv
						continue
					}
					await new Promise<void>((resolve) => {
						notify = resolve
					})
				}
			},
		}
	}
}
