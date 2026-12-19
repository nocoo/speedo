import type { SpeedoAppSettings, TtsProviderDescriptor, TtsVoiceDescriptor } from '@speedo/shared'

import { isAllowedLarkyGatewayUrl } from '../../adapters/larky-auth.ts'
import {
	DEFAULT_KIWY_BASE_URL,
	resolveGeminiCredentials,
	resolveLarkyMaiVoiceCredentials,
	resolveSperoCredentials,
} from '../../db/app-settings.ts'
import { buildGeminiVoiceDescriptors, GEMINI_TTS_VOICES, GeminiTtsAdapter } from './gemini-tts.ts'
import { KiwyTtsAdapter } from './kiwy-tts.ts'
import { LarkyMaiVoiceAdapter, MAI_VOICE_21_VOICES } from './larky-mai-voice.ts'
import { MOCK_TTS_VOICES, MockTtsAdapter } from './mock-tts.ts'
import { SPERO_TTS_VOICES, SperoTtsAdapter } from './spero-tts.ts'
import type { TtsModelAdapter, TtsProbeResult } from './types.ts'

export interface TtsRegistryOptions {
	env?: Record<string, string | undefined>
	fetchImpl?: typeof globalThis.fetch
	voices?: TtsVoiceDescriptor[]
	magpieProvidersPath?: string
	larkyConfigPath?: string
}

export function resolveKiwyTtsBaseUrl(
	settings: SpeedoAppSettings,
	env: Record<string, string | undefined> = process.env,
): string {
	return (
		env.SPEEDO_KIWY_BASE_URL?.trim() ||
		settings.localEngines?.qwen3Asr?.baseUrl?.trim() ||
		DEFAULT_KIWY_BASE_URL
	).replace(/\/+$/, '')
}

interface TtsProviderRegistration {
	providerId: string
	includeInList?: (mockEnabled: boolean) => boolean
	describe: (
		settings: SpeedoAppSettings,
		mockEnabled: boolean,
		options?: TtsRegistryOptions,
	) => TtsProviderDescriptor
	create: (
		settings: SpeedoAppSettings,
		mockEnabled: boolean,
		options?: TtsRegistryOptions,
	) => TtsModelAdapter
}

const KIWY_LOCAL_PRICING = {
	ratePer1kCharsUsd: 0,
	unitLabel: 'Local MLX',
	billingModel: 'local_free' as const,
	notes: 'Local Apple Silicon MLX inference via Kiwy daemon (:37070)',
}

const REGISTRATIONS: TtsProviderRegistration[] = [
	{
		providerId: 'kiwy-fish-s2-pro',
		describe: (settings, _mockEnabled, options) => ({
			providerId: 'kiwy-fish-s2-pro',
			adapterKind: 'kiwy-tts',
			displayName: 'Fish S2 Pro (Kiwy Local)',
			modelName: 'fish-s2-pro',
			modelVersion: 'fish-s2-pro',
			location: 'local',
			capabilities: {
				supportsSync: true,
				supportsStreamingAudio: false,
				supportsStreamingTextIn: false,
				supportsAsyncLongform: true,
				supportsVoiceCloning: true,
				supportsPresetVoices: true,
				supportsMultiSpeaker: false,
				supportsInstruct: true,
				nativeSampleRates: [44100],
				maxSyncTokens: 160,
			},
			configured: true,
			statusNote: `Kiwy @ ${resolveKiwyTtsBaseUrl(settings, options?.env)}`,
			description:
				'Lightweight on-demand (~7.5 GiB) Fish Speech S2 Pro synthesis via Kiwy loopback gateway.',
			tags: ['local', 'mlx', 'fish-s2-pro', 'podcast'],
			supportedLanguages: ['zh', 'en', 'zh-en', 'ja'],
			voices: options?.voices ?? [],
			pricing: KIWY_LOCAL_PRICING,
			integration: {
				vendorId: 'kiwy',
				vendorName: 'Kiwy Local MLX',
				family: 'Fish Speech',
				protocol: 'OpenAI Audio + Kiwy Longform Jobs',
				authMethod: 'Loopback 127.0.0.1',
				configGroup: 'localEngines',
				endpointSummary: `${resolveKiwyTtsBaseUrl(settings, options?.env)}/audio/speech`,
			},
		}),
		create: (settings, _mockEnabled, options) =>
			new KiwyTtsAdapter({
				providerId: 'kiwy-fish-s2-pro',
				displayName: 'Fish S2 Pro (Kiwy Local)',
				modelName: 'fish-s2-pro',
				baseUrl: resolveKiwyTtsBaseUrl(settings, options?.env),
				capabilities: {
					supportsSync: true,
					supportsAsyncLongform: true,
					supportsVoiceCloning: true,
					supportsPresetVoices: true,
					supportsMultiSpeaker: false,
					supportsInstruct: true,
					nativeSampleRates: [44100],
					maxSyncTokens: 160,
				},
				fetchImpl: options?.fetchImpl,
			}),
	},
	{
		providerId: 'kiwy-fish-drama-3',
		describe: (settings, _mockEnabled, options) => ({
			providerId: 'kiwy-fish-drama-3',
			adapterKind: 'kiwy-tts',
			displayName: 'Fish Drama 3 (Kiwy Local)',
			modelName: 'fish-drama-3',
			modelVersion: 'fish-drama-3',
			location: 'local',
			capabilities: {
				supportsSync: true,
				supportsStreamingAudio: false,
				supportsStreamingTextIn: false,
				supportsAsyncLongform: true,
				supportsVoiceCloning: true,
				supportsPresetVoices: true,
				supportsMultiSpeaker: true,
				supportsInstruct: true,
				nativeSampleRates: [44100],
				maxSyncTokens: 160,
			},
			configured: true,
			statusNote: `Kiwy @ ${resolveKiwyTtsBaseUrl(settings, options?.env)}`,
			description:
				'Flagship exclusive (~44 GiB) Fish Drama 3 podcast & multi-speaker synthesis via Kiwy.',
			tags: ['local', 'mlx', 'fish-drama-3', 'multi-speaker'],
			supportedLanguages: ['zh', 'en', 'zh-en'],
			voices: options?.voices ?? [],
			pricing: KIWY_LOCAL_PRICING,
			integration: {
				vendorId: 'kiwy',
				vendorName: 'Kiwy Local MLX',
				family: 'Fish Drama',
				protocol: 'OpenAI Audio + Kiwy Longform Jobs',
				authMethod: 'Loopback 127.0.0.1',
				configGroup: 'localEngines',
				endpointSummary: `${resolveKiwyTtsBaseUrl(settings, options?.env)}/audio/speech`,
			},
		}),
		create: (settings, _mockEnabled, options) =>
			new KiwyTtsAdapter({
				providerId: 'kiwy-fish-drama-3',
				displayName: 'Fish Drama 3 (Kiwy Local)',
				modelName: 'fish-drama-3',
				baseUrl: resolveKiwyTtsBaseUrl(settings, options?.env),
				capabilities: {
					supportsSync: true,
					supportsAsyncLongform: true,
					supportsVoiceCloning: true,
					supportsPresetVoices: true,
					supportsMultiSpeaker: true,
					supportsInstruct: true,
					nativeSampleRates: [44100],
					maxSyncTokens: 160,
				},
				fetchImpl: options?.fetchImpl,
			}),
	},
	{
		providerId: 'larky-mai-voice',
		describe: (settings, _mockEnabled, options) => {
			const creds = resolveLarkyMaiVoiceCredentials(
				settings,
				options?.env,
				options?.larkyConfigPath,
			)
			const configured = Boolean(creds.apiKey && isAllowedLarkyGatewayUrl(creds.ttsUrl))
			return {
				providerId: 'larky-mai-voice',
				adapterKind: 'larky-mai-voice',
				displayName: 'MAI-Voice-2.1 (Larky Gateway)',
				modelName: 'MAI-Voice-2.1',
				modelVersion: 'MAI-Voice-2.1',
				location: 'cloud',
				capabilities: {
					supportsSync: true,
					supportsStreamingAudio: false,
					supportsStreamingTextIn: false,
					supportsAsyncLongform: false,
					supportsVoiceCloning: false,
					supportsPresetVoices: true,
					supportsMultiSpeaker: false,
					supportsInstruct: true,
					nativeSampleRates: [24000],
					maxSyncTokens: null,
				},
				configured,
				statusNote: configured
					? `Key source: ${creds.source}`
					: 'Configure Larky gateway URL & API key',
				description:
					'Microsoft Foundry MAI-Voice-2.1 flagship high-fidelity Chinese/bilingual voices via Larky.',
				tags: ['cloud', 'mai-voice-2.1', 'larky', 'ssml'],
				supportedLanguages: ['zh', 'en', 'zh-en'],
				voices: MAI_VOICE_21_VOICES,
				pricing: {
					ratePer1kCharsUsd: 0.015,
					unitLabel: '$0.015 / 1k',
					billingModel: 'per_char',
					notes: 'Azure AI Foundry MAI-Voice-2.1 (Flash variants disabled)',
				},
				integration: {
					vendorId: 'microsoft',
					vendorName: 'Microsoft Foundry MAI (Larky)',
					family: 'MAI-Voice',
					protocol: 'SSML over HTTPS',
					authMethod: 'Larky api-key header',
					configGroup: 'azureMai',
					endpointSummary:
						creds.ttsUrl || 'https://larky.hexly.ai/mai-voice-eval/tts/cognitiveservices/v1',
				},
			}
		},
		create: (settings, _mockEnabled, options) => {
			const creds = resolveLarkyMaiVoiceCredentials(
				settings,
				options?.env,
				options?.larkyConfigPath,
			)
			return new LarkyMaiVoiceAdapter({
				ttsUrl: creds.ttsUrl,
				voicesUrl: creds.voicesUrl,
				apiKey: creds.apiKey,
				fetchImpl: options?.fetchImpl,
			})
		},
	},
	{
		providerId: 'gemini-tts',
		describe: (settings, _mockEnabled, options) => {
			const creds = resolveGeminiCredentials(settings, options?.env, options?.magpieProvidersPath)
			const configured = Boolean(creds.apiKey)
			return {
				providerId: 'gemini-tts',
				adapterKind: 'gemini-tts',
				displayName: 'Gemini 2.5 Flash TTS',
				modelName: 'gemini-2.5-flash-preview-tts',
				modelVersion: 'gemini-2.5-flash-preview-tts',
				location: 'cloud',
				capabilities: {
					supportsSync: true,
					supportsStreamingAudio: false,
					supportsStreamingTextIn: false,
					supportsAsyncLongform: false,
					supportsVoiceCloning: false,
					supportsPresetVoices: true,
					supportsMultiSpeaker: true,
					supportsInstruct: true,
					nativeSampleRates: [24000],
					maxSyncTokens: null,
				},
				configured,
				statusNote: configured ? `Key source: ${creds.source}` : 'Configure Gemini API key',
				description:
					'Google Gemini 2.5 Flash TTS supporting 30 preset voices, multi-speaker dialogue, and style prompts.',
				tags: ['cloud', 'gemini', '30-voices', 'multi-speaker'],
				supportedLanguages: ['en', 'zh', 'zh-en', 'multi'],
				voices: GEMINI_TTS_VOICES,
				pricing: {
					ratePer1kCharsUsd: 0.01,
					unitLabel: 'Token audio',
					billingModel: 'per_audio_min',
					notes: 'Gemini 2.5 Flash native 24 kHz PCM audio generation',
				},
				integration: {
					vendorId: 'google',
					vendorName: 'Google Gemini',
					family: 'Gemini TTS',
					protocol: 'generateContent AUDIO',
					authMethod: 'x-goog-api-key',
					configGroup: 'gemini',
					endpointSummary: `${creds.baseUrl}/models/gemini-2.5-flash-preview-tts:generateContent`,
				},
			}
		},
		create: (settings, _mockEnabled, options) => {
			const creds = resolveGeminiCredentials(settings, options?.env, options?.magpieProvidersPath)
			return new GeminiTtsAdapter({
				providerId: 'gemini-tts',
				displayName: 'Gemini 2.5 Flash TTS',
				model: 'gemini-2.5-flash-preview-tts',
				baseUrl: creds.baseUrl,
				apiKey: creds.apiKey,
				fetchImpl: options?.fetchImpl,
			})
		},
	},
	{
		providerId: 'gemini-tts-pro',
		describe: (settings, _mockEnabled, options) => {
			const creds = resolveGeminiCredentials(settings, options?.env, options?.magpieProvidersPath)
			const configured = Boolean(creds.apiKey)
			return {
				providerId: 'gemini-tts-pro',
				adapterKind: 'gemini-tts',
				displayName: 'Gemini 2.5 Pro TTS',
				modelName: 'gemini-2.5-pro-preview-tts',
				modelVersion: 'gemini-2.5-pro-preview-tts',
				location: 'cloud',
				capabilities: {
					supportsSync: true,
					supportsStreamingAudio: false,
					supportsStreamingTextIn: false,
					supportsAsyncLongform: false,
					supportsVoiceCloning: false,
					supportsPresetVoices: true,
					supportsMultiSpeaker: true,
					supportsInstruct: true,
					nativeSampleRates: [24000],
					maxSyncTokens: null,
				},
				configured,
				statusNote: configured ? `Key source: ${creds.source}` : 'Configure Gemini API key',
				description:
					'Google Gemini 2.5 Pro TTS flagship voice & multi-speaker podcast synthesis model.',
				tags: ['cloud', 'gemini', 'pro', 'multi-speaker'],
				supportedLanguages: ['en', 'zh', 'zh-en', 'multi'],
				voices: buildGeminiVoiceDescriptors('gemini-tts-pro'),
				pricing: {
					ratePer1kCharsUsd: 0.02,
					unitLabel: 'Token audio',
					billingModel: 'per_audio_min',
					notes: 'Gemini 2.5 Pro native 24 kHz PCM audio generation',
				},
				integration: {
					vendorId: 'google',
					vendorName: 'Google Gemini',
					family: 'Gemini TTS',
					protocol: 'generateContent AUDIO',
					authMethod: 'x-goog-api-key',
					configGroup: 'gemini',
					endpointSummary: `${creds.baseUrl}/models/gemini-2.5-pro-preview-tts:generateContent`,
				},
			}
		},
		create: (settings, _mockEnabled, options) => {
			const creds = resolveGeminiCredentials(settings, options?.env, options?.magpieProvidersPath)
			return new GeminiTtsAdapter({
				providerId: 'gemini-tts-pro',
				displayName: 'Gemini 2.5 Pro TTS',
				model: 'gemini-2.5-pro-preview-tts',
				baseUrl: creds.baseUrl,
				apiKey: creds.apiKey,
				fetchImpl: options?.fetchImpl,
			})
		},
	},
	{
		providerId: 'spero-tts',
		describe: (settings, _mockEnabled, options) => {
			const creds = resolveSperoCredentials(settings, options?.env)
			const configured = Boolean(creds.apiKey)
			return {
				providerId: 'spero-tts',
				adapterKind: 'spero-tts',
				displayName: 'Spero TTS (spero-v1)',
				modelName: 'spero-v1',
				modelVersion: 'spero-v1',
				location: 'cloud',
				capabilities: {
					supportsSync: true,
					supportsStreamingAudio: true,
					supportsStreamingTextIn: false,
					supportsAsyncLongform: false,
					supportsVoiceCloning: false,
					supportsPresetVoices: true,
					supportsMultiSpeaker: false,
					supportsInstruct: false,
					nativeSampleRates: [24000],
					maxSyncTokens: null,
				},
				configured,
				statusNote: configured ? `Key source: ${creds.source}` : 'Configure Spero API key',
				description: 'Spero Voice Lab streaming-capable TTS via OpenAI-compatible speech API.',
				tags: ['cloud', 'spero', 'streaming-audio'],
				supportedLanguages: ['en', 'zh'],
				voices: SPERO_TTS_VOICES,
				pricing: {
					ratePer1kCharsUsd: 0.015,
					unitLabel: 'Cloud API',
					billingModel: 'per_char',
					notes: 'Reuses settings.spero.apiKey',
				},
				integration: {
					vendorId: 'spero',
					vendorName: 'Spero Audio',
					family: 'Spero TTS',
					protocol: 'OpenAI /audio/speech',
					authMethod: 'Bearer Token',
					configGroup: 'spero',
					endpointSummary: `${creds.baseUrl}/audio/speech`,
				},
			}
		},
		create: (settings, _mockEnabled, options) => {
			const creds = resolveSperoCredentials(settings, options?.env)
			return new SperoTtsAdapter({
				baseUrl: creds.baseUrl,
				apiKey: creds.apiKey,
				fetchImpl: options?.fetchImpl,
			})
		},
	},
	{
		providerId: 'mock-tts',
		includeInList: (mockEnabled) => mockEnabled,
		describe: () => ({
			providerId: 'mock-tts',
			adapterKind: 'mock-tts',
			displayName: 'Mock TTS (Deterministic)',
			modelName: 'mock-tts-v1',
			modelVersion: '1.0.0',
			location: 'local',
			capabilities: {
				supportsSync: true,
				supportsStreamingAudio: false,
				supportsStreamingTextIn: false,
				supportsAsyncLongform: true,
				supportsVoiceCloning: false,
				supportsPresetVoices: true,
				supportsMultiSpeaker: true,
				supportsInstruct: true,
				nativeSampleRates: [44100, 24000],
				maxSyncTokens: 160,
			},
			configured: true,
			statusNote: 'SPEEDO_MOCK_PROVIDERS=1',
			description: 'Deterministic synthetic PCM16 TTS adapter with controllable acoustic defects.',
			tags: ['mock', 'deterministic', 'offline'],
			supportedLanguages: ['zh', 'en', 'zh-en'],
			voices: MOCK_TTS_VOICES,
			pricing: {
				ratePer1kCharsUsd: 0,
				unitLabel: 'Mock',
				billingModel: 'local_free',
				notes: 'Synthetic offline test fixture adapter',
			},
			integration: {
				vendorId: 'speedo-mock',
				vendorName: 'Speedo Test Harness',
				family: 'Mock TTS',
				protocol: 'In-process',
				authMethod: 'None',
				configGroup: 'localEngines',
				endpointSummary: 'mock://tts',
			},
		}),
		create: () => new MockTtsAdapter(),
	},
]

export function listTtsProviderDescriptors(
	settings: SpeedoAppSettings,
	mockEnabled: boolean,
	options?: TtsRegistryOptions,
): TtsProviderDescriptor[] {
	return REGISTRATIONS.filter((r) => !r.includeInList || r.includeInList(mockEnabled)).map((r) =>
		r.describe(settings, mockEnabled, options),
	)
}

export function resolveTtsProviderAdapter(
	providerId: string,
	settings: SpeedoAppSettings,
	mockEnabled: boolean,
	options?: TtsRegistryOptions,
): TtsModelAdapter {
	const reg = REGISTRATIONS.find((r) => r.providerId === providerId)
	if (!reg) {
		throw new Error(`Unknown TTS provider '${providerId}'`)
	}
	if (providerId === 'mock-tts' && !mockEnabled) {
		throw new Error('mock-tts requires SPEEDO_MOCK_PROVIDERS=1')
	}
	return reg.create(settings, mockEnabled, options)
}

export async function listTtsVoicesForProvider(
	providerId: string,
	settings: SpeedoAppSettings,
	mockEnabled: boolean,
	options?: TtsRegistryOptions,
	signal?: AbortSignal,
): Promise<TtsVoiceDescriptor[]> {
	const adapter = resolveTtsProviderAdapter(providerId, settings, mockEnabled, options)
	if (!adapter.listVoices) return []
	return adapter.listVoices(signal)
}

export async function probeTtsProviderConnection(
	providerId: string,
	settings: SpeedoAppSettings,
	mockEnabled: boolean,
	options?: TtsRegistryOptions,
	signal?: AbortSignal,
): Promise<TtsProbeResult> {
	const adapter = resolveTtsProviderAdapter(providerId, settings, mockEnabled, options)
	if (!adapter.probe) {
		return {
			providerId,
			ok: true,
			latencyMs: 0,
			detail: 'No live probe defined',
		}
	}
	return adapter.probe(signal)
}
