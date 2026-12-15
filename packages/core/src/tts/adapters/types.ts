import type {
	DeploymentLocation,
	TtsDefectFlag,
	TtsMode,
	TtsProviderCapabilities,
	TtsSynthesisRequest,
	TtsSynthesisResult,
	TtsVoiceDescriptor,
} from '@speedo/shared'

export interface TtsInvokeConfig {
	mode?: TtsMode
	kiwyPreset?: 'raw' | 'podcast-target-v2'
	timeoutMs?: number
	mockDefects?: TtsDefectFlag[]
	mockLufsOffsetDb?: number
	mockSttHyp?: string
	mockDualSttDisagree?: boolean
	repeatIndex?: number
	[key: string]: unknown
}

export interface TtsProbeResult {
	providerId: string
	ok: boolean
	latencyMs: number
	detail: string
}

export interface TtsModelAdapter {
	readonly providerId: string
	readonly adapterKind: string
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location: DeploymentLocation
	readonly capabilities: TtsProviderCapabilities
	readonly defaultConcurrency: number
	synthesize(
		request: TtsSynthesisRequest,
		config: TtsInvokeConfig,
		signal: AbortSignal,
	): Promise<TtsSynthesisResult>
	listVoices?(signal?: AbortSignal): Promise<TtsVoiceDescriptor[]>
	probe?(signal?: AbortSignal): Promise<TtsProbeResult>
}
