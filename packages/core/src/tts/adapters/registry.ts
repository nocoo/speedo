import type { SpeedoAppSettings, TtsProviderDescriptor, TtsVoiceDescriptor } from '@speedo/shared'
import { DEFAULT_KIWY_BASE_URL } from '../../db/app-settings.ts'
import { KiwyTtsAdapter } from './kiwy-tts.ts'
import { MOCK_TTS_VOICES, MockTtsAdapter } from './mock-tts.ts'
import type { TtsModelAdapter, TtsProbeResult } from './types.ts'

export interface TtsRegistryOptions {
	env?: Record<string, string | undefined>
	fetchImpl?: typeof globalThis.fetch
	voices?: TtsVoiceDescriptor[]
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
