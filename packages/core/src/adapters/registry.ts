import type {
	AsrModelAdapter,
	LocalEngineSettings,
	ProviderCapabilities,
	ProviderConfigGroup,
	ProviderDescriptor,
	ProviderGovernanceProfile,
	ProviderProbeResult,
	ProviderRuntimeProfile,
	SpeedoAppSettings,
} from '@speedo/shared'

import {
	DEFAULT_KIWY_BASE_URL,
	resolveDashScopeCredentials,
	resolveGeminiCredentials,
	resolveLarkyMaiCredentials,
	resolveSperoCredentials,
} from '../db/app-settings.ts'
import { AzureMaiBatchAdapter } from './azure-mai-batch.ts'
import { AzureMaiStreamAdapter, type StreamSocketLike } from './azure-mai-stream.ts'
import { DASHSCOPE_FUN_ASR_MAX_HOTWORDS, DashScopeFunAsrAdapter } from './dashscope-fun-asr.ts'
import { GeminiSttAdapter } from './gemini-stt.ts'
import { GeminiTranscribeBatchAdapter } from './gemini-transcribe-batch.ts'
import { GeminiTranscribeLiveAdapter } from './gemini-transcribe-live.ts'
import {
	buildLarkyAuthHeaders,
	buildLarkyMaiBatchUrl,
	buildLarkyMaiStreamUrl,
	isAllowedLarkyGatewayUrl,
} from './larky-auth.ts'
import { DeterministicMockAdapter } from './mock.ts'
import {
	OpenAiWhisperHttpAdapter,
	WHISPER_INITIAL_PROMPT_SAFE_MAX_CHARS,
	WHISPER_INITIAL_PROMPT_SAFE_MAX_TERMS,
} from './openai-whisper-http.ts'
import { SperoOdesaAdapter } from './spero-odesa.ts'

export interface RegistryResolveOptions {
	mockEnabled?: boolean
	magpieProvidersPath?: string
	larkyConfigPath?: string
	fetchImpl?: typeof globalThis.fetch
	behaviors?: Record<
		string,
		{
			batchText?: string
			partials?: Array<{ afterChunk: number; text: string; isFinal?: boolean }>
		}
	>
}

export interface RegistryProbeDeps {
	wsFactory?: (url: string, headers: Record<string, string>) => StreamSocketLike
	magpieProvidersPath?: string
	larkyConfigPath?: string
}

interface ProviderRegistration {
	providerId: string
	includeInList?: (mockEnabled: boolean) => boolean
	describe: (
		settings: SpeedoAppSettings,
		options?: { magpieProvidersPath?: string; larkyConfigPath?: string },
	) => ProviderDescriptor
	create: (settings: SpeedoAppSettings, options?: RegistryResolveOptions) => AsrModelAdapter
	probe: (
		settings: SpeedoAppSettings,
		mockEnabled: boolean,
		fetchImpl: typeof globalThis.fetch,
		deps?: RegistryProbeDeps,
	) => Promise<ProviderProbeResult>
}

function formatCanonicalGeminiName(rawModel: string): string {
	const cleaned = rawModel.trim()
	if (!cleaned) return 'Gemini'
	if (cleaned.toLowerCase() === 'gemini-2.5-flash') return 'Gemini 2.5 Flash'
	if (cleaned.toLowerCase() === 'gemini-3.8-flash') return 'Gemini 3.8 Flash'
	if (cleaned.toLowerCase() === 'gemini-transcribe-1') return 'Gemini Transcribe 1'
	if (cleaned.toLowerCase() === 'gemini-transcribe-live-1') return 'Gemini Transcribe Live 1'
	return cleaned
		.split('-')
		.map((part) => (/^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
		.join(' ')
}

function formatCanonicalWhisperName(rawModel: string): string {
	const cleaned = rawModel.trim()
	if (!cleaned) return 'Whisper'
	if (cleaned.toLowerCase() === 'whisper-large-v3-turbo') return 'Whisper Large v3 Turbo'
	return cleaned
		.split(/[-_]+/)
		.map((part) =>
			/^v?\d/i.test(part) ? part.toLowerCase() : part.charAt(0).toUpperCase() + part.slice(1),
		)
		.join(' ')
}

function formatCanonicalQwen3AsrName(rawModel: string): string {
	const cleaned = rawModel.trim()
	if (!cleaned) return 'Qwen3-ASR'
	const lower = cleaned.toLowerCase()
	if (lower === 'qwen3-asr-1.7b') return 'Qwen3-ASR 1.7B'
	if (lower === 'qwen3-asr-1.7b-8bit') return 'Qwen3-ASR 1.7B (8-bit)'
	if (lower === 'qwen3-asr-1.7b-4bit') return 'Qwen3-ASR 1.7B (4-bit)'
	if (lower === 'qwen3-asr-0.6b') return 'Qwen3-ASR 0.6B'
	return cleaned
		.split(/[-_]+/)
		.map((part) => {
			if (part.toLowerCase() === 'asr') return 'ASR'
			if (/^\d+(?:\.\d+)?b$/i.test(part)) return part.toUpperCase()
			return part.charAt(0).toUpperCase() + part.slice(1)
		})
		.join(' ')
}

function formatCanonicalCohereTranscribeName(rawModel: string): string {
	const cleaned = rawModel.trim()
	if (!cleaned) return 'Cohere Transcribe 2'
	const lower = cleaned.toLowerCase()
	if (lower === 'cohere-transcribe-2.0' || lower === 'cohere-transcribe-2') {
		return 'Cohere Transcribe 2'
	}
	if (lower === 'cohere-transcribe-2.0-nano' || lower === 'cohere-transcribe-2-nano') {
		return 'Cohere Transcribe 2 Nano'
	}
	return cleaned
		.split(/[-_]+/)
		.map((part) => (/^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
		.join(' ')
}

function makeLocalOpenAiHttpRegistration(opts: {
	providerId: string
	formatDisplayName: (model: string) => string
	capabilities: ProviderCapabilities
	runtime: ProviderRuntimeProfile
	governance: ProviderGovernanceProfile
	description: string
	tags: string[]
	supportedLanguages: string[]
	vendorId: string
	vendorName: string
	family: string
	configGroup: ProviderConfigGroup
	probeLabel: string
	maxPromptTerms?: number
	maxPromptChars?: number
	pickConfig: (settings: SpeedoAppSettings) => LocalEngineSettings
}): ProviderRegistration {
	return {
		providerId: opts.providerId,
		describe: (settings) => {
			const cfg = opts.pickConfig(settings)
			const displayName = opts.formatDisplayName(cfg.model)
			return {
				providerId: opts.providerId,
				adapterKind: 'openai-whisper-http',
				displayName,
				modelName: cfg.model,
				modelVersion: cfg.model,
				location: 'local',
				capabilities: opts.capabilities,
				configured: Boolean(cfg.baseUrl.trim()),
				statusNote: `Batch HTTP @ ${cfg.baseUrl}`,
				description: opts.description,
				tags: opts.tags,
				supportedLanguages: opts.supportedLanguages,
				pricing: {
					ratePerHourUsd: 0,
					unitLabel: 'Local (Free)',
					billingModel: 'local_free',
					notes: 'On-device inference via local OpenAI-compatible HTTP endpoint',
				},
				integration: {
					vendorId: opts.vendorId,
					vendorName: opts.vendorName,
					family: opts.family,
					protocol: 'OpenAI Audio Transcriptions HTTP',
					authMethod: 'Local HTTP (No Auth)',
					configGroup: opts.configGroup,
					endpointSummary: `${cfg.baseUrl}/audio/transcriptions`,
				},
				runtime: opts.runtime,
				governance: opts.governance,
			}
		},
		create: (settings, options) => {
			const cfg = opts.pickConfig(settings)
			return new OpenAiWhisperHttpAdapter({
				providerId: opts.providerId,
				displayName: opts.formatDisplayName(cfg.model),
				baseUrl: cfg.baseUrl,
				model: cfg.model,
				capabilities: opts.capabilities,
				maxPromptTerms: opts.maxPromptTerms,
				maxPromptChars: opts.maxPromptChars,
				fetchImpl: options?.fetchImpl,
			})
		},
		probe: async (settings, _mockEnabled, fetchImpl) => {
			const t0 = performance.now()
			const cfg = opts.pickConfig(settings)
			try {
				const res = await fetchImpl(`${cfg.baseUrl}/models`, {
					headers: { 'X-Kiwy-Caller': 'speedo' },
					signal: AbortSignal.timeout(3000),
				})
				const latencyMs = Number((performance.now() - t0).toFixed(1))
				if (!res.ok) {
					return {
						providerId: opts.providerId,
						ok: false,
						latencyMs,
						detail: `HTTP ${res.status} at ${cfg.baseUrl}`,
					}
				}
				return {
					providerId: opts.providerId,
					ok: true,
					latencyMs,
					detail: `${opts.probeLabel} endpoint reachable (${cfg.baseUrl})`,
				}
			} catch (err) {
				return {
					providerId: opts.providerId,
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: `Offline (${err instanceof Error ? err.message : String(err)})`,
				}
			}
		},
	}
}

function makeAzureBatchRegistration(opts: {
	providerId: string
	defaultModel: string
	maxHotwords: number
	description: string
	tags: string[]
	pickModel: (settings: SpeedoAppSettings) => string
}): ProviderRegistration {
	const resolveModel = (settings: SpeedoAppSettings) =>
		opts.pickModel(settings).trim() || opts.defaultModel

	return {
		providerId: opts.providerId,
		describe: (settings, options) => {
			const creds = resolveLarkyMaiCredentials(settings, process.env, options?.larkyConfigPath)
			const larkyConfigured = isAllowedLarkyGatewayUrl(creds.baseUrl) && Boolean(creds.apiKey)
			const model = resolveModel(settings)
			return {
				providerId: opts.providerId,
				adapterKind: 'azure-mai-fast',
				displayName: model,
				modelName: model,
				modelVersion: `${model}@2025-10-15`,
				location: 'cloud',
				capabilities: {
					supportsBatch: true,
					supportsStreaming: false,
					supportsPartials: false,
					supportsDiarization: true,
					diarization: {
						mode: 'native_batch',
						granularity: 'turn',
					},
					supportsWordTimestamps: false,
					supportsContextualBiasing: true,
					hotwordMaxTerms: opts.maxHotwords,
					hotwordLimitLabel: `Up to ${opts.maxHotwords.toLocaleString('en-US')} terms`,
					hotwordMechanism: 'phrase_list',
					outputsFormattedText: true,
					itnToggleable: false,
					supportsCleanMode: true,
					supportsCodeSwitching: true,
					supportsAutoLid: true,
					supportedSampleRates: [16000],
				},
				configured: larkyConfigured,
				statusNote: larkyConfigured
					? `Larky Gateway (${creds.source})`
					: 'Larky MAI gateway URL or API key missing',
				description: opts.description,
				tags: opts.tags,
				supportedLanguages: ['en', 'zh', 'zh-en', 'ja', 'fr', 'es', 'de'],
				pricing: {
					ratePerHourUsd: 0.36,
					unitLabel: '$0.36 / hr',
					billingModel: 'per_hour',
					notes: 'Azure Speech Fast Transcription reference audio-hour rate',
				},
				integration: {
					vendorId: 'microsoft',
					vendorName: 'Microsoft Azure',
					family: 'MAI-Transcribe',
					protocol: 'REST Multipart via Larky Gateway',
					authMethod: `Larky API Key (api-key · ${creds.source})`,
					configGroup: 'azureMai',
					endpointSummary: creds.baseUrl
						? buildLarkyMaiBatchUrl(creds.baseUrl)
						: '<unconfigured>/speechtotext/transcriptions:transcribe',
				},
				runtime: { runner: 'Larky Gateway' },
				governance: { license: 'Commercial API', zeroDataRetention: false },
			}
		},
		create: (settings, options) => {
			const creds = resolveLarkyMaiCredentials(settings, process.env, options?.larkyConfigPath)
			return new AzureMaiBatchAdapter({
				providerId: opts.providerId,
				baseUrl: creds.baseUrl,
				apiKey: creds.apiKey,
				keySource: creds.source,
				model: resolveModel(settings),
				maxHotwords: opts.maxHotwords,
				fetchImpl: options?.fetchImpl,
			})
		},
		probe: async (settings, _mockEnabled, fetchImpl, deps) => {
			const t0 = performance.now()
			const creds = resolveLarkyMaiCredentials(settings, process.env, deps?.larkyConfigPath)
			if (!isAllowedLarkyGatewayUrl(creds.baseUrl)) {
				return {
					providerId: opts.providerId,
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: 'Larky MAI gateway URL is not configured or invalid',
				}
			}
			if (!creds.apiKey) {
				return {
					providerId: opts.providerId,
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: 'Larky API key is missing',
				}
			}
			try {
				const healthUrl = `${new URL(creds.baseUrl).origin}/healthz`
				const res = await fetchImpl(healthUrl, {
					redirect: 'manual',
					signal: AbortSignal.timeout(4000),
				})
				const latencyMs = Number((performance.now() - t0).toFixed(1))
				if (!res.ok) {
					return {
						providerId: opts.providerId,
						ok: false,
						latencyMs,
						detail: `Larky gateway HTTP ${res.status} at ${healthUrl} (key=${creds.source})`,
					}
				}
				return {
					providerId: opts.providerId,
					ok: true,
					latencyMs,
					detail: `Larky gateway OK (key=${creds.source}, model=${resolveModel(settings)})`,
				}
			} catch (err) {
				return {
					providerId: opts.providerId,
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: err instanceof Error ? err.message : String(err),
				}
			}
		},
	}
}

function makeGeminiRegistration(opts: {
	providerId: string
	defaultModel: string
	description: string
	tags: string[]
	pickModel: (settings: SpeedoAppSettings) => string
	variant?: 'multimodal' | 'transcribe_batch' | 'transcribe_live'
}): ProviderRegistration {
	const variant = opts.variant ?? 'multimodal'
	const resolveModel = (settings: SpeedoAppSettings) =>
		opts.pickModel(settings).trim() || opts.defaultModel

	const adapterKind =
		variant === 'transcribe_batch'
			? 'gemini-transcribe-batch'
			: variant === 'transcribe_live'
				? 'gemini-transcribe-live'
				: 'gemini-stt'

	const capabilities: ProviderCapabilities =
		variant === 'transcribe_batch'
			? {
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
			: variant === 'transcribe_live'
				? {
						supportsBatch: false,
						supportsStreaming: true,
						supportsPartials: true,
						vadModes: ['server_vad'],
						supportsDiarization: false,
						diarization: { mode: 'none' },
						supportsWordTimestamps: false,
						supportsContextualBiasing: true,
						hotwordMaxTerms: 1000,
						hotwordLimitLabel: 'Up to 1,000 terms',
						hotwordMechanism: 'custom_vocabulary',
						outputsFormattedText: true,
						itnToggleable: false,
						supportsCleanMode: false,
						supportsCodeSwitching: true,
						supportsAutoLid: false,
						supportedSampleRates: [8000, 16000],
					}
				: {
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

	const pricing =
		variant === 'transcribe_batch'
			? {
					ratePerHourUsd: 0.19,
					unitLabel: '$0.19 / hr',
					billingModel: 'per_audio_token' as const,
					notes: '$1.25/1M audio input + $7.50/1M text output (~$0.0032/min · ~$0.19/hr)',
				}
			: variant === 'transcribe_live'
				? {
						ratePerHourUsd: 0.38,
						unitLabel: '$0.38 / hr',
						billingModel: 'per_audio_token' as const,
						notes: '$2.50/1M audio input + $15.00/1M text output (~$0.0064/min · ~$0.38/hr)',
					}
				: {
						ratePerHourUsd: 0.12,
						unitLabel: '$0.12 / hr',
						billingModel: 'per_audio_token' as const,
						notes: '~32 audio tokens/sec @ $1.00/1M audio input tokens (~$0.12/hr)',
					}

	const family = variant === 'multimodal' ? 'Gemini Multimodal' : 'Gemini Transcribe'
	const protocol =
		variant === 'transcribe_live'
			? 'WebSocket (Live API BidiGenerateContent)'
			: variant === 'transcribe_batch'
				? 'REST JSON (generateContent audioTranscriptionConfig)'
				: 'REST JSON (generateContent inline audio)'

	return {
		providerId: opts.providerId,
		describe: (settings, options) => {
			const model = resolveModel(settings)
			const creds = resolveGeminiCredentials(settings, process.env, options?.magpieProvidersPath)
			const configured = Boolean(creds.apiKey)
			return {
				providerId: opts.providerId,
				adapterKind,
				displayName: formatCanonicalGeminiName(model),
				modelName: model,
				modelVersion: model,
				location: 'cloud',
				capabilities,
				configured,
				statusNote: configured
					? `Gemini API key (${creds.source})`
					: 'Gemini API key missing (Settings / GEMINI_API_KEY / Magpie)',
				description: opts.description,
				tags: opts.tags,
				supportedLanguages: ['en', 'zh', 'zh-en', 'ja', 'ko', 'fr', 'es', 'de', 'ar'],
				pricing,
				integration: {
					vendorId: 'google',
					vendorName: 'Google DeepMind',
					family,
					protocol,
					authMethod: `API Key (x-goog-api-key · ${creds.source})`,
					configGroup: 'gemini',
					endpointSummary: `${creds.baseUrl}/models/${model}`,
				},
				runtime: { runner: 'Managed Cloud' },
				governance: { license: 'Commercial API', zeroDataRetention: false },
			}
		},
		create: (settings, options) => {
			const model = resolveModel(settings)
			const creds = resolveGeminiCredentials(settings, process.env, options?.magpieProvidersPath)
			if (variant === 'transcribe_batch') {
				return new GeminiTranscribeBatchAdapter({
					providerId: opts.providerId,
					model,
					baseUrl: creds.baseUrl,
					apiKey: creds.apiKey,
					keySource: creds.source,
					fetchImpl: options?.fetchImpl,
				})
			}
			if (variant === 'transcribe_live') {
				return new GeminiTranscribeLiveAdapter({
					providerId: opts.providerId,
					model,
					baseUrl: creds.baseUrl,
					apiKey: creds.apiKey,
					keySource: creds.source,
				})
			}
			return new GeminiSttAdapter({
				providerId: opts.providerId,
				model,
				baseUrl: creds.baseUrl,
				apiKey: creds.apiKey,
				keySource: creds.source,
				fetchImpl: options?.fetchImpl,
			})
		},
		probe: async (settings, _mockEnabled, fetchImpl, deps) => {
			const t0 = performance.now()
			const model = resolveModel(settings)
			const creds = resolveGeminiCredentials(settings, process.env, deps?.magpieProvidersPath)
			if (!creds.apiKey) {
				return {
					providerId: opts.providerId,
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: 'Gemini API key is missing',
				}
			}
			try {
				const url = `${creds.baseUrl}/models/${encodeURIComponent(model)}`
				const res = await fetchImpl(url, {
					headers: { 'x-goog-api-key': creds.apiKey },
					signal: AbortSignal.timeout(4000),
				})
				const latencyMs = Number((performance.now() - t0).toFixed(1))
				if (!res.ok) {
					return {
						providerId: opts.providerId,
						ok: false,
						latencyMs,
						detail: `HTTP ${res.status} for ${model} (${creds.source})`,
					}
				}
				return {
					providerId: opts.providerId,
					ok: true,
					latencyMs,
					detail: `Gemini ${model} reachable (key=${creds.source})`,
				}
			} catch (err) {
				return {
					providerId: opts.providerId,
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: err instanceof Error ? err.message : String(err),
				}
			}
		},
	}
}

const PROVIDER_REGISTRATIONS: ProviderRegistration[] = [
	makeAzureBatchRegistration({
		providerId: 'azure-mai-2.5',
		defaultModel: 'MAI-Transcribe-2.5',
		maxHotwords: 10_000,
		description:
			'Azure MAI-Transcribe 2.5 high-accuracy batch Fast Transcription model with formatted ITN and contextual hotword biasing.',
		tags: ['batch', 'multilingual', 'hotwords', 'fast'],
		pickModel: (s) => s.azureMai.fastModel,
	}),
	makeAzureBatchRegistration({
		providerId: 'azure-mai-2',
		defaultModel: 'MAI-Transcribe-2',
		maxHotwords: 200,
		description:
			'Azure MAI-Transcribe 2 baseline batch Fast Transcription model for regression benchmarking against MAI-2.5.',
		tags: ['batch', 'multilingual', 'hotwords', 'baseline'],
		pickModel: (s) => s.azureMai.mai2Model,
	}),
	{
		providerId: 'azure-mai-2-stream',
		describe: (settings, options) => {
			const creds = resolveLarkyMaiCredentials(settings, process.env, options?.larkyConfigPath)
			const larkyConfigured = isAllowedLarkyGatewayUrl(creds.baseUrl) && Boolean(creds.apiKey)
			return {
				providerId: 'azure-mai-2-stream',
				adapterKind: 'azure-mai-realtime-ws',
				displayName: 'MAI-Transcribe-2 Realtime',
				modelName: 'MAI-Transcribe-2-Streaming',
				modelVersion: settings.azureMai.streamingDeployment || 'mai-transcribe-2-streaming',
				location: 'cloud',
				capabilities: {
					supportsBatch: false,
					supportsStreaming: true,
					supportsPartials: true,
					vadModes: ['server_vad', 'client_rms'],
					supportsDiarization: false,
					diarization: { mode: 'none' },
					supportsWordTimestamps: false,
					supportsContextualBiasing: false,
					hotwordMaxTerms: 0,
					hotwordLimitLabel: 'Not Supported',
					hotwordMechanism: 'none',
					outputsFormattedText: true,
					itnToggleable: false,
					supportsCleanMode: false,
					supportsCodeSwitching: true,
					supportsAutoLid: true,
					supportedSampleRates: [16000],
				},
				configured: larkyConfigured,
				statusNote: larkyConfigured
					? `Larky WebSocket (${settings.azureMai.streamingDeployment} · ${creds.source})`
					: 'Larky MAI gateway URL or API key missing',
				description:
					'Azure MAI-Transcribe 2 realtime WebSocket streaming deployment emitting partial deltas and final turns at 16kHz PCM16.',
				tags: ['streaming', 'partials', 'realtime', 'websocket'],
				supportedLanguages: ['en', 'zh', 'zh-en', 'ja', 'fr', 'es'],
				pricing: {
					ratePerHourUsd: 1.0,
					unitLabel: '$1.00 / hr',
					billingModel: 'per_hour',
					notes: 'Azure Realtime Streaming transcription reference audio-hour rate',
				},
				integration: {
					vendorId: 'microsoft',
					vendorName: 'Microsoft Azure',
					family: 'MAI-Transcribe',
					protocol: 'WebSocket Realtime via Larky Gateway (16kHz PCM16)',
					authMethod: `Larky API Key (api-key · ${creds.source})`,
					configGroup: 'azureMai',
					endpointSummary: creds.baseUrl
						? buildLarkyMaiStreamUrl(creds.baseUrl)
						: '<unconfigured>/mai/v1/realtime?intent=transcription',
				},
				runtime: { runner: 'Larky Gateway' },
				governance: { license: 'Commercial API', zeroDataRetention: false },
			}
		},
		create: (settings, options) => {
			const creds = resolveLarkyMaiCredentials(settings, process.env, options?.larkyConfigPath)
			return new AzureMaiStreamAdapter({
				baseUrl: creds.baseUrl,
				apiKey: creds.apiKey,
				keySource: creds.source,
				streamingDeployment: settings.azureMai.streamingDeployment,
			})
		},
		probe: async (settings, _mockEnabled, _fetchImpl, deps) => {
			const t0 = performance.now()
			const creds = resolveLarkyMaiCredentials(settings, process.env, deps?.larkyConfigPath)
			if (!isAllowedLarkyGatewayUrl(creds.baseUrl)) {
				return {
					providerId: 'azure-mai-2-stream',
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: 'Larky MAI gateway URL is not configured or invalid',
				}
			}
			if (!creds.apiKey) {
				return {
					providerId: 'azure-mai-2-stream',
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: 'Larky API key is missing',
				}
			}
			try {
				const wsUrl = buildLarkyMaiStreamUrl(creds.baseUrl)
				const headers = buildLarkyAuthHeaders(creds.apiKey)
				const ws = deps?.wsFactory
					? deps.wsFactory(wsUrl, headers)
					: (new WebSocket(wsUrl, {
							headers,
						} as unknown as string[]) as unknown as StreamSocketLike)
				const detail = await new Promise<string>((resolve, reject) => {
					const timer = setTimeout(() => {
						ws.close()
						reject(new Error('WebSocket handshake timed out'))
					}, 10_000)
					ws.addEventListener('open', () => {
						ws.send(
							JSON.stringify({
								type: 'session.update',
								event_id: 'speedo-probe-1',
								session: {
									type: 'transcription',
									audio: {
										input: {
											format: { type: 'audio/pcm', rate: 16000 },
											transcription: { model: settings.azureMai.streamingDeployment },
											turn_detection: null,
										},
									},
								},
							}),
						)
					})
					ws.addEventListener('message', (ev) => {
						try {
							const msg = JSON.parse(String(ev.data)) as { type?: string }
							if (msg.type === 'session.updated') {
								clearTimeout(timer)
								ws.close(1000, 'probe-ok')
								resolve(
									`Larky WS session.updated OK (${settings.azureMai.streamingDeployment}, key=${creds.source})`,
								)
							}
						} catch {
							// Ignore non-JSON frames during probe
						}
					})
					ws.addEventListener('error', () => {
						clearTimeout(timer)
						reject(new Error('WebSocket connection error'))
					})
				})
				return {
					providerId: 'azure-mai-2-stream',
					ok: true,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail,
				}
			} catch (err) {
				return {
					providerId: 'azure-mai-2-stream',
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: err instanceof Error ? err.message : String(err),
				}
			}
		},
	},
	makeGeminiRegistration({
		providerId: 'gemini-transcribe-1',
		defaultModel: 'gemini-transcribe-1',
		variant: 'transcribe_batch',
		description:
			'Google Gemini Transcribe 1 dedicated batch ASR supporting up to 8h audio, word-level timestamps, speaker diarization (up to 8 speakers <15m), and 1,000-term custom vocabulary.',
		tags: ['batch', 'word-timestamps', 'diarization', 'longform', 'hotwords'],
		pickModel: (s) => s.gemini.transcribeModel,
	}),
	makeGeminiRegistration({
		providerId: 'gemini-transcribe-live-1',
		defaultModel: 'gemini-transcribe-live-1',
		variant: 'transcribe_live',
		description:
			'Google Gemini Transcribe Live 1 real-time streaming ASR via Live API WebSocket, built for cascaded voice agents, 8kHz telephony, noisy short replies, and alphanumerics.',
		tags: ['streaming', 'realtime', 'telephony-8khz', 'partials', 'hotwords'],
		pickModel: (s) => s.gemini.transcribeLiveModel,
	}),
	makeGeminiRegistration({
		providerId: 'gemini-2.5-flash',
		defaultModel: 'gemini-2.5-flash',
		description:
			'Google Gemini 2.5 Flash multimodal audio transcription via generateContent with prompt-guided hotword conditioning.',
		tags: ['batch', 'multimodal', 'hotwords', 'low-cost'],
		pickModel: (s) => s.gemini.flashModel,
	}),
	makeGeminiRegistration({
		providerId: 'gemini-3.8-flash',
		defaultModel: 'gemini-3.8-flash',
		description:
			'Google Gemini 3.8 Flash latest fast multimodal audio model supporting bilingual code-switching and instruction biasing.',
		tags: ['batch', 'multimodal', 'hotwords', 'latest'],
		pickModel: (s) => s.gemini.latestModel,
	}),
	{
		providerId: 'odesa-1-pro',
		describe: (settings) => {
			const creds = resolveSperoCredentials(settings, process.env)
			const configured = Boolean(creds.apiKey)
			return {
				providerId: 'odesa-1-pro',
				adapterKind: 'spero-odesa',
				displayName: creds.model === 'odesa-1-pro' ? 'Odesa-1 Pro' : `Spero (${creds.model})`,
				modelName: creds.model,
				modelVersion: creds.model,
				location: 'cloud',
				capabilities: {
					supportsBatch: true,
					supportsStreaming: true,
					supportsPartials: true,
					vadModes: ['server_eot'],
					maxAudioDurationSec: 3600,
					maxFileSizeMb: 25,
					supportsDiarization: false,
					diarization: { mode: 'none' },
					supportsWordTimestamps: false,
					supportsContextualBiasing: true,
					hotwordMaxTerms: null,
					hotwordLimitLabel: '1,000 chars',
					hotwordMechanism: 'prompt',
					outputsFormattedText: true,
					itnToggleable: true,
					supportsCleanMode: false,
					supportsCodeSwitching: true,
					supportsAutoLid: true,
					supportedSampleRates: [16000],
				},
				configured,
				statusNote: configured
					? `Spero API key (${creds.source})`
					: 'Spero API key missing (Settings / SPERO_API_KEY)',
				description:
					'SperoAI Odesa-1 Pro 27B MoE ASR model supporting 36 languages, auto code-switching, OpenAI-compatible batch REST, and 16kHz binary WebSocket streaming.',
				tags: ['batch', 'streaming', 'partials', 'multilingual', 'hotwords', 'cloud'],
				supportedLanguages: ['en', 'zh', 'zh-en', 'ja', 'ko', 'fr', 'es', 'de', 'ar'],
				pricing: {
					ratePerHourUsd: 0.09,
					unitLabel: '$0.09 / hr',
					billingModel: 'per_hour',
					notes: 'Spero Cloud Odesa-1 Pro flat rate ($0.09/hr, zero data retention)',
				},
				integration: {
					vendorId: 'spero',
					vendorName: 'Spero',
					family: 'Odesa-1',
					protocol: 'OpenAI Multipart + Binary WebSocket',
					authMethod: `Bearer Token (sp_live_* · ${creds.source})`,
					configGroup: 'spero',
					endpointSummary: `${creds.baseUrl}/audio/transcriptions`,
					docsUrl: 'https://spero.audio/docs',
				},
				runtime: { runner: 'Managed Cloud' },
				governance: { license: 'Commercial API', zeroDataRetention: true },
			}
		},
		create: (settings, options) => {
			const creds = resolveSperoCredentials(settings, process.env)
			return new SperoOdesaAdapter({
				providerId: 'odesa-1-pro',
				baseUrl: creds.baseUrl,
				model: creds.model,
				apiKey: creds.apiKey,
				keySource: creds.source,
				fetchImpl: options?.fetchImpl,
			})
		},
		probe: async (settings, _mockEnabled, fetchImpl) => {
			const t0 = performance.now()
			const creds = resolveSperoCredentials(settings, process.env)
			if (!creds.apiKey) {
				return {
					providerId: 'odesa-1-pro',
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: 'Spero API key is missing',
				}
			}
			try {
				const res = await fetchImpl(`${creds.baseUrl}/models`, {
					headers: { Authorization: `Bearer ${creds.apiKey}` },
					signal: AbortSignal.timeout(4000),
				})
				const latencyMs = Number((performance.now() - t0).toFixed(1))
				if (!res.ok) {
					return {
						providerId: 'odesa-1-pro',
						ok: false,
						latencyMs,
						detail: `HTTP ${res.status} at ${creds.baseUrl}/models (${creds.source})`,
					}
				}
				return {
					providerId: 'odesa-1-pro',
					ok: true,
					latencyMs,
					detail: `Spero ${creds.model} reachable (key=${creds.source})`,
				}
			} catch (err) {
				return {
					providerId: 'odesa-1-pro',
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: err instanceof Error ? err.message : String(err),
				}
			}
		},
	},
	{
		providerId: 'fun-asr-realtime',
		describe: (settings) => {
			const creds = resolveDashScopeCredentials(settings, process.env)
			const configured = Boolean(creds.apiKey)
			return {
				providerId: 'fun-asr-realtime',
				adapterKind: 'dashscope-fun-asr',
				displayName:
					creds.model === 'fun-asr-realtime' ? 'Fun-ASR Realtime' : `Fun-ASR (${creds.model})`,
				modelName: creds.model,
				modelVersion: creds.model,
				location: 'cloud',
				capabilities: {
					supportsBatch: true,
					supportsStreaming: true,
					supportsPartials: true,
					vadModes: ['server_vad'],
					supportsDiarization: false,
					diarization: { mode: 'none', note: 'Parses speaker_id if emitted' },
					supportsWordTimestamps: true,
					supportsContextualBiasing: true,
					hotwordMaxTerms: DASHSCOPE_FUN_ASR_MAX_HOTWORDS,
					hotwordLimitLabel: `Up to ${DASHSCOPE_FUN_ASR_MAX_HOTWORDS} terms`,
					hotwordMechanism: 'custom_vocabulary',
					outputsFormattedText: true,
					itnToggleable: false,
					supportsCleanMode: true,
					supportsCodeSwitching: true,
					supportsAutoLid: true,
					supportedSampleRates: [8000, 16000],
				},
				configured,
				statusNote: configured
					? `DashScope API key (${creds.source})`
					: 'DashScope API key missing (Settings / DASHSCOPE_API_KEY)',
				description:
					'Alibaba Tongyi Lab Fun-ASR Realtime (Fun-Realtime-ASR-preview) end-to-end streaming ASR via Bailian duplex WebSocket with word timestamps, 8k/16kHz PCM, ITN, and speech-biasing hotwords.',
				tags: [
					'batch',
					'streaming',
					'partials',
					'word-timestamps',
					'multilingual',
					'hotwords',
					'cloud',
				],
				supportedLanguages: ['zh', 'en', 'zh-en', 'ja', 'ko', 'fr', 'es', 'de', 'ar'],
				pricing: {
					ratePerHourUsd: 0.165,
					unitLabel: '¥1.19 (~$0.17) / hr',
					billingModel: 'per_hour',
					notes: 'Alibaba Cloud Bailian Fun-ASR Realtime (¥0.00033/s)',
				},
				integration: {
					vendorId: 'qwen',
					vendorName: 'Alibaba Tongyi',
					family: 'Fun-ASR',
					protocol: 'DashScope Duplex WebSocket',
					authMethod: `Bearer Token (sk-* · ${creds.source})`,
					configGroup: 'dashscope',
					endpointSummary: `${creds.baseUrl.replace(/^http/, 'ws').replace(/\/api\/v1$/, '')}/api-ws/v1/inference`,
					docsUrl: 'https://help.aliyun.com/zh/model-studio/fun-asr-realtime-websocket-api',
				},
				runtime: { runner: 'Managed Cloud' },
				governance: { license: 'Commercial API', zeroDataRetention: false },
			}
		},
		create: (settings, options) => {
			const creds = resolveDashScopeCredentials(settings, process.env)
			return new DashScopeFunAsrAdapter({
				providerId: 'fun-asr-realtime',
				baseUrl: creds.baseUrl,
				model: creds.model,
				apiKey: creds.apiKey,
				keySource: creds.source,
				fetchImpl: options?.fetchImpl,
			})
		},
		probe: async (settings, _mockEnabled, fetchImpl) => {
			const t0 = performance.now()
			const creds = resolveDashScopeCredentials(settings, process.env)
			if (!creds.apiKey) {
				return {
					providerId: 'fun-asr-realtime',
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: 'DashScope API key is missing',
				}
			}
			try {
				const res = await fetchImpl(`${creds.baseUrl}/models?page_no=1&page_size=1`, {
					headers: { Authorization: `Bearer ${creds.apiKey}` },
					signal: AbortSignal.timeout(4000),
				})
				const latencyMs = Number((performance.now() - t0).toFixed(1))
				if (!res.ok) {
					return {
						providerId: 'fun-asr-realtime',
						ok: false,
						latencyMs,
						detail: `HTTP ${res.status} at ${creds.baseUrl}/models (${creds.source})`,
					}
				}
				return {
					providerId: 'fun-asr-realtime',
					ok: true,
					latencyMs,
					detail: `DashScope ${creds.model} reachable (key=${creds.source})`,
				}
			} catch (err) {
				return {
					providerId: 'fun-asr-realtime',
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: err instanceof Error ? err.message : String(err),
				}
			}
		},
	},
	makeLocalOpenAiHttpRegistration({
		providerId: 'local-whisper-http',
		formatDisplayName: formatCanonicalWhisperName,
		capabilities: {
			supportsBatch: true,
			supportsStreaming: false,
			supportsPartials: false,
			supportsDiarization: false,
			diarization: { mode: 'none' },
			supportsWordTimestamps: true,
			supportsContextualBiasing: true,
			hotwordMaxTerms: null,
			hotwordLimitLabel: '224 tokens (safe P0 ≤35 terms / 300 chars)',
			hotwordMechanism: 'initial_prompt',
			outputsFormattedText: true,
			itnToggleable: false,
			supportsCleanMode: false,
			supportsCodeSwitching: true,
			supportsAutoLid: true,
			supportedSampleRates: [16000],
		},
		runtime: { runner: 'Kiwy MLX', memoryFootprintMb: 1800, quantization: 'fp16' },
		governance: { license: 'MIT', zeroDataRetention: true },
		description:
			'Local Apple Silicon MLX Whisper / OpenAI-compatible HTTP transcription server with word timestamps and zero API cost.',
		tags: ['local', 'offline', 'word-timestamps', 'free'],
		supportedLanguages: ['en', 'zh', 'zh-en', 'ja', 'fr', 'es', 'de'],
		vendorId: 'openai',
		vendorName: 'OpenAI',
		family: 'Whisper (MLX)',
		configGroup: 'localWhisper',
		probeLabel: 'Local Whisper',
		maxPromptTerms: WHISPER_INITIAL_PROMPT_SAFE_MAX_TERMS,
		maxPromptChars: WHISPER_INITIAL_PROMPT_SAFE_MAX_CHARS,
		pickConfig: (s) => s.localWhisper,
	}),
	makeLocalOpenAiHttpRegistration({
		providerId: 'qwen3-asr',
		formatDisplayName: formatCanonicalQwen3AsrName,
		capabilities: {
			supportsBatch: true,
			supportsStreaming: false,
			supportsPartials: false,
			supportsDiarization: false,
			diarization: { mode: 'none' },
			supportsWordTimestamps: false,
			supportsContextualBiasing: true,
			hotwordMaxTerms: null,
			hotwordLimitLabel: 'Context Prompt',
			hotwordMechanism: 'prompt',
			outputsFormattedText: true,
			itnToggleable: false,
			supportsCleanMode: false,
			supportsCodeSwitching: true,
			supportsAutoLid: true,
			supportedSampleRates: [16000],
		},
		runtime: { runner: 'Kiwy MLX', memoryFootprintMb: 4200, quantization: 'bf16' },
		governance: { license: 'Apache-2.0', zeroDataRetention: true },
		description:
			'Local Apple Silicon MLX Qwen3-ASR multilingual batch transcription server via OpenAI-compatible HTTP with zero API cost.',
		tags: ['local', 'offline', 'mlx', 'multilingual', 'free'],
		supportedLanguages: ['en', 'zh', 'zh-en', 'ja', 'fr', 'es', 'de'],
		vendorId: 'qwen',
		vendorName: 'Qwen',
		family: 'Qwen3-ASR (MLX)',
		configGroup: 'localEngine',
		probeLabel: 'Qwen3-ASR',
		pickConfig: (s) =>
			s.localEngines['qwen3-asr'] ?? {
				baseUrl: DEFAULT_KIWY_BASE_URL,
				model: 'qwen3-asr-1.7b',
			},
	}),
	makeLocalOpenAiHttpRegistration({
		providerId: 'cohere-transcribe-2',
		formatDisplayName: formatCanonicalCohereTranscribeName,
		capabilities: {
			supportsBatch: true,
			supportsStreaming: false,
			supportsPartials: false,
			supportsDiarization: false,
			diarization: { mode: 'none' },
			supportsWordTimestamps: true,
			supportsContextualBiasing: false,
			hotwordMaxTerms: 0,
			hotwordLimitLabel: 'Not Supported',
			hotwordMechanism: 'none',
			outputsFormattedText: true,
			itnToggleable: false,
			supportsCleanMode: false,
			supportsCodeSwitching: false,
			supportsAutoLid: true,
			supportedSampleRates: [16000],
		},
		runtime: { runner: 'Kiwy MLX', memoryFootprintMb: 4600, quantization: 'bf16' },
		governance: { license: 'Apache-2.0', zeroDataRetention: true },
		description:
			'Local Apple Silicon MLX Cohere Transcribe 2 (2B BF16, ~4.3 GB, ~79x RTFx) Apache 2.0 Conformer ASR with 14-language auto-LID and native word-level timestamps.',
		tags: ['local', 'offline', 'mlx', 'word-timestamps', 'multilingual', 'free'],
		supportedLanguages: [
			'ar',
			'de',
			'el',
			'en',
			'es',
			'fr',
			'it',
			'ja',
			'ko',
			'nl',
			'pl',
			'pt',
			'vi',
			'zh',
		],
		vendorId: 'cohere',
		vendorName: 'Cohere',
		family: 'Cohere Transcribe 2 (MLX)',
		configGroup: 'localEngine',
		probeLabel: 'Cohere Transcribe 2',
		pickConfig: (s) =>
			s.localEngines['cohere-transcribe-2'] ?? {
				baseUrl: DEFAULT_KIWY_BASE_URL,
				model: 'cohere-transcribe-2.0',
			},
	}),
	makeLocalOpenAiHttpRegistration({
		providerId: 'cohere-transcribe-2-nano',
		formatDisplayName: formatCanonicalCohereTranscribeName,
		capabilities: {
			supportsBatch: true,
			supportsStreaming: false,
			supportsPartials: false,
			supportsDiarization: false,
			diarization: { mode: 'none' },
			supportsWordTimestamps: true,
			supportsContextualBiasing: false,
			hotwordMaxTerms: 0,
			hotwordLimitLabel: 'Not Supported',
			hotwordMechanism: 'none',
			outputsFormattedText: true,
			itnToggleable: false,
			supportsCleanMode: false,
			supportsCodeSwitching: false,
			supportsAutoLid: true,
			supportedSampleRates: [16000],
		},
		runtime: { runner: 'Kiwy MLX', memoryFootprintMb: 933, quantization: 'bf16' },
		governance: { license: 'Apache-2.0', zeroDataRetention: true },
		description:
			'Local Apple Silicon MLX Cohere Transcribe 2 Nano (450M BF16, ~933 MB, ~162x RTFx) ultra-fast Apache 2.0 Conformer ASR with 14-language auto-LID and native word-level timestamps.',
		tags: ['local', 'offline', 'mlx', 'word-timestamps', 'multilingual', 'nano', 'free'],
		supportedLanguages: [
			'ar',
			'de',
			'el',
			'en',
			'es',
			'fr',
			'it',
			'ja',
			'ko',
			'nl',
			'pl',
			'pt',
			'vi',
			'zh',
		],
		vendorId: 'cohere',
		vendorName: 'Cohere',
		family: 'Cohere Transcribe 2 (MLX)',
		configGroup: 'localEngine',
		probeLabel: 'Cohere Transcribe 2 Nano',
		pickConfig: (s) =>
			s.localEngines['cohere-transcribe-2-nano'] ?? {
				baseUrl: DEFAULT_KIWY_BASE_URL,
				model: 'cohere-transcribe-2.0-nano',
			},
	}),
	{
		providerId: 'mock',
		includeInList: (mockEnabled) => mockEnabled,
		describe: () => ({
			providerId: 'mock',
			adapterKind: 'mock',
			displayName: 'Speedo Mock ASR',
			modelName: 'deterministic-mock',
			modelVersion: '1.0.0',
			location: 'local',
			capabilities: {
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
			},
			configured: true,
			statusNote: 'Deterministic offline test harness',
			description:
				'Deterministic in-process mock adapter for L3/L4 automated verification and reproducible offline pipeline testing.',
			tags: ['test', 'deterministic', 'batch', 'streaming'],
			supportedLanguages: ['en', 'zh', 'zh-en', 'none'],
			pricing: {
				ratePerHourUsd: 0,
				unitLabel: 'Mock (Free)',
				billingModel: 'local_free',
				notes: 'In-process deterministic harness (SPEEDO_MOCK_PROVIDERS=1)',
			},
			integration: {
				vendorId: 'speedo',
				vendorName: 'Speedo Harness',
				family: 'Deterministic Mock',
				protocol: 'In-Process Mock Adapter',
				authMethod: 'None',
				configGroup: 'none',
				endpointSummary: 'in-process://deterministic-mock',
			},
			runtime: { runner: 'In-Process' },
			governance: { license: 'MIT', zeroDataRetention: true },
		}),
		create: (_settings, options) =>
			new DeterministicMockAdapter({
				providerId: 'mock',
				behaviors: options?.behaviors,
			}),
		probe: async (_settings, mockEnabled) => ({
			providerId: 'mock',
			ok: true,
			latencyMs: 0.1,
			detail: mockEnabled
				? 'Deterministic mock harness active (SPEEDO_MOCK_PROVIDERS=1)'
				: 'Deterministic mock adapter ready',
		}),
	},
]

const REGISTRATION_MAP = new Map<string, ProviderRegistration>(
	PROVIDER_REGISTRATIONS.map((reg) => [reg.providerId, reg]),
)

export function listProviderDescriptors(
	settings: SpeedoAppSettings,
	mockEnabled = false,
	options?: { magpieProvidersPath?: string; larkyConfigPath?: string },
): ProviderDescriptor[] {
	return PROVIDER_REGISTRATIONS.filter(
		(reg) => !reg.includeInList || reg.includeInList(mockEnabled),
	).map((reg) => reg.describe(settings, options))
}

export function resolveProviderAdapter(
	providerId: string,
	settings: SpeedoAppSettings,
	options?: RegistryResolveOptions,
): AsrModelAdapter {
	const registration = REGISTRATION_MAP.get(providerId)
	if (options?.mockEnabled) {
		const desc = registration?.describe(settings, options)
		return new DeterministicMockAdapter({
			providerId: desc?.providerId ?? 'mock',
			displayName: desc?.displayName,
			capabilities: desc?.capabilities,
			behaviors: options.behaviors,
		})
	}
	if (registration) {
		return registration.create(settings, options)
	}
	const supported = PROVIDER_REGISTRATIONS.map((r) => r.providerId).join(', ')
	throw new Error(`Unknown provider '${providerId}'. Supported: ${supported}`)
}

async function probeMagpieJudge(
	settings: SpeedoAppSettings,
	mockEnabled: boolean,
	fetchImpl: typeof globalThis.fetch,
): Promise<ProviderProbeResult> {
	const t0 = performance.now()
	if (mockEnabled) {
		return {
			providerId: 'magpie-judge',
			ok: true,
			latencyMs: 1.0,
			detail: `Mock Magpie judge ready (${settings.magpie.model})`,
		}
	}
	try {
		const headers: Record<string, string> = {}
		if (settings.magpie.apiKey.trim()) {
			headers.Authorization = `Bearer ${settings.magpie.apiKey.trim()}`
		}
		const res = await fetchImpl(`${settings.magpie.baseUrl}/models`, {
			headers,
			signal: AbortSignal.timeout(4000),
		})
		const latencyMs = Number((performance.now() - t0).toFixed(1))
		if (!res.ok) {
			return {
				providerId: 'magpie-judge',
				ok: false,
				latencyMs,
				detail: `HTTP ${res.status} from ${settings.magpie.baseUrl}`,
			}
		}
		const payload = (await res.json()) as { data?: Array<{ id?: string }> }
		const ids = (payload.data ?? []).map((m) => m.id).filter(Boolean)
		const hasTarget = ids.includes(settings.magpie.model)
		return {
			providerId: 'magpie-judge',
			ok: hasTarget,
			latencyMs,
			detail: hasTarget
				? `Magpie online (${ids.length} models, '${settings.magpie.model}' available)`
				: `Magpie online, but model '${settings.magpie.model}' not listed`,
		}
	} catch (err) {
		return {
			providerId: 'magpie-judge',
			ok: false,
			latencyMs: Number((performance.now() - t0).toFixed(1)),
			detail: err instanceof Error ? err.message : String(err),
		}
	}
}

export async function probeProviderConnection(
	providerId: string,
	settings: SpeedoAppSettings,
	mockEnabled = false,
	fetchImpl: typeof globalThis.fetch = globalThis.fetch,
	deps?: RegistryProbeDeps,
): Promise<ProviderProbeResult> {
	const t0 = performance.now()
	if (providerId === 'magpie-judge') {
		return probeMagpieJudge(settings, mockEnabled, fetchImpl)
	}
	if (providerId === 'mock' || mockEnabled) {
		return {
			providerId,
			ok: true,
			latencyMs: Number((performance.now() - t0).toFixed(1)),
			detail: mockEnabled
				? 'Deterministic mock harness active (SPEEDO_MOCK_PROVIDERS=1)'
				: 'Deterministic mock adapter ready',
		}
	}

	const registration = REGISTRATION_MAP.get(providerId)
	if (registration) {
		return registration.probe(settings, mockEnabled, fetchImpl, deps)
	}

	return {
		providerId,
		ok: false,
		latencyMs: 0,
		detail: `Unknown provider '${providerId}'`,
	}
}
