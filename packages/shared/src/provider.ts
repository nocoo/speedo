import type { SuiteSourceConfig } from './dataset.ts'

export type DeploymentLocation = 'cloud' | 'local'
export type EvalMode = 'batch' | 'streaming'
export type StreamingVadMode = 'server_vad' | 'client_rms'
export type TranscribeStyle = 'verbatim' | 'clean'
export type HotwordMechanism =
	'phrase_list' | 'custom_vocabulary' | 'prompt' | 'initial_prompt' | 'none'
export type HotwordSource = 'none' | 'suite_glossary' | 'custom' | 'suite_glossary+custom'

export type DiarizationMode =
	'none' | 'native_batch' | 'native_streaming' | 'native_both' | 'paired_local'

export type DiarizationGranularity = 'turn' | 'word'
export type VadModeCapability = 'server_vad' | 'client_rms' | 'server_eot'
export type CapabilityExclusionTarget = 'hotwords' | 'wordTimestamps' | 'diarization'

export interface DiarizationSpec {
	mode: DiarizationMode
	maxSpeakers?: number | null
	maxDurationSec?: number | null
	granularity?: DiarizationGranularity
	mutuallyExclusiveWith?: CapabilityExclusionTarget[]
	pairedDiarizerId?: string
	note?: string
}

export interface ProviderCapabilities {
	// Execution & Streaming
	supportsBatch: boolean
	supportsStreaming: boolean
	supportsPartials: boolean
	vadModes?: VadModeCapability[]
	maxAudioDurationSec?: number | null
	maxFileSizeMb?: number | null

	// Transcript & Attribution Features
	supportsDiarization: boolean
	diarization?: DiarizationSpec
	supportsWordTimestamps: boolean
	wordTimestampsExclusions?: CapabilityExclusionTarget[]
	supportsContextualBiasing: boolean
	hotwordMaxTerms?: number | null
	hotwordLimitLabel?: string
	hotwordMechanism?: HotwordMechanism
	outputsFormattedText: boolean
	itnToggleable: boolean
	supportsCleanMode: boolean

	// Language & Audio Inputs
	supportsCodeSwitching: boolean
	supportsAutoLid: boolean
	supportedSampleRates: number[]
	supportsMultichannel?: boolean
}

export interface ProviderRuntimeProfile {
	runner: string
	memoryFootprintMb?: number
	quantization?: string
}

export interface ProviderGovernanceProfile {
	license: string
	zeroDataRetention: boolean
}

export interface EvalInvokeConfig {
	language?: string
	forceSampleLocale?: boolean
	hotwords?: string[]
	hotwordSource?: HotwordSource
	enableItn?: boolean
	transcribeStyle?: TranscribeStyle
	concurrency?: number
	chunkMs?: number
	timeoutMs?: number
	vadMode?: StreamingVadMode
	extraParams?: Record<string, string | number | boolean>
}

export interface ReportedWordTiming {
	word: string
	startMs: number
	endMs: number
	confidence?: number
	speaker?: string
}

export interface SpeakerTurnSegment {
	speaker: string
	text: string
	startMs?: number
	endMs?: number
}

export interface BatchRawOutput {
	text: string
	words?: ReportedWordTiming[]
	speakerTurns?: SpeakerTurnSegment[]
	engineReportedDecodeMs?: number
	rawPayload: unknown
}

export type StreamEventType = 'partial' | 'final' | 'endpoint' | 'error'

export interface StreamNormalizedEvent {
	type: StreamEventType
	cumulativeText: string
	segmentText?: string
	segmentId?: string
	isFinal: boolean
	words?: ReportedWordTiming[]
	receivedAtMonoMs: number
	rawPayload: unknown
}

export interface StreamSessionHandle {
	sendAudioChunk(pcmChunk: Uint8Array, seq: number): Promise<void>
	finishAudio(): Promise<void>
	abort(): Promise<void>
	events(): AsyncIterable<StreamNormalizedEvent>
}

export interface SampleInvokeMeta {
	sampleId: string
	durationMs: number
	sampleRate: 8000 | 16000
}

export interface AsrModelAdapter {
	readonly providerId: string
	readonly adapterKind: string
	readonly displayName: string
	readonly modelName: string
	readonly modelVersion: string
	readonly location: DeploymentLocation
	readonly capabilities: ProviderCapabilities
	warmup?(sampleWavBuffer: Uint8Array, config: EvalInvokeConfig): Promise<void>
	transcribeBatch?(
		wavBuffer: Uint8Array,
		sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<BatchRawOutput>
	openStreamSession?(
		sampleMeta: SampleInvokeMeta,
		config: EvalInvokeConfig,
		signal: AbortSignal,
	): Promise<StreamSessionHandle>
}

export interface LocalEngineSettings {
	baseUrl: string
	model: string
}

export interface AiAutomationSettings {
	autoAnalyzeRun: boolean
	autoAnalyzeGroup: boolean
	maxConcurrency: number
}

export type LarkyKeySource = 'settings' | 'env' | 'file' | 'none'

export interface SpeedoAppSettings {
	azureMai: {
		baseUrl: string
		apiKey: string
		fastModel: string
		mai2Model: string
		streamingDeployment: string
	}
	gemini: {
		baseUrl: string
		flashModel: string
		latestModel: string
		transcribeModel: string
		transcribeLiveModel: string
		apiKey: string
	}
	spero: {
		baseUrl: string
		model: string
		apiKey: string
	}
	dashscope: {
		baseUrl: string
		model: string
		apiKey: string
	}
	localWhisper: {
		baseUrl: string
		model: string
	}
	localEngines: Record<string, LocalEngineSettings>
	magpie: {
		baseUrl: string
		model: string
		decisionModel: string
		apiKey: string
	}
	aiAutomation: AiAutomationSettings
	suiteSources: SuiteSourceConfig[]
}

export interface RedactedAppSettings {
	azureMai: {
		baseUrl: string
		apiKeyMasked: string
		hasApiKey: boolean
		keySource: LarkyKeySource
		fastModel: string
		mai2Model: string
		streamingDeployment: string
	}
	gemini: {
		baseUrl: string
		flashModel: string
		latestModel: string
		transcribeModel: string
		transcribeLiveModel: string
		hasApiKey: boolean
		keySource: 'settings' | 'env' | 'magpie' | 'none'
	}
	spero: {
		baseUrl: string
		model: string
		hasApiKey: boolean
		keySource: 'settings' | 'env' | 'none'
	}
	dashscope: {
		baseUrl: string
		model: string
		hasApiKey: boolean
		keySource: 'settings' | 'env' | 'none'
	}
	localWhisper: {
		baseUrl: string
		model: string
	}
	localEngines: Record<string, LocalEngineSettings>
	magpie: {
		baseUrl: string
		model: string
		decisionModel: string
		hasApiKey: boolean
	}
	aiAutomation: AiAutomationSettings
	suiteSources: SuiteSourceConfig[]
}

export interface ProviderPricingInfo {
	ratePerHourUsd: number
	unitLabel: string
	billingModel: 'per_hour' | 'per_audio_token' | 'local_free'
	notes: string
}

export type ProviderConfigGroup =
	'azureMai' | 'gemini' | 'spero' | 'dashscope' | 'localWhisper' | 'localEngine' | 'none'

export interface ProviderIntegrationSpec {
	vendorId: string
	vendorName: string
	family: string
	protocol: string
	authMethod: string
	configGroup: ProviderConfigGroup
	endpointSummary: string
	docsUrl?: string
}

export interface ProviderDescriptor {
	providerId: string
	adapterKind: string
	displayName: string
	modelName: string
	modelVersion: string
	location: DeploymentLocation
	capabilities: ProviderCapabilities
	configured: boolean
	statusNote: string
	description: string
	tags: string[]
	supportedLanguages: string[]
	pricing: ProviderPricingInfo
	integration: ProviderIntegrationSpec
	runtime?: ProviderRuntimeProfile
	governance?: ProviderGovernanceProfile
}

export interface ProviderProbeResult {
	providerId: string
	ok: boolean
	latencyMs: number
	detail: string
}
