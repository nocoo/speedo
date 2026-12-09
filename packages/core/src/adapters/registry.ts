import type {
	AsrModelAdapter,
	ProviderDescriptor,
	ProviderProbeResult,
	SpeedoAppSettings,
} from '@speedo/shared'
import { resolveGeminiCredentials } from '../db/app-settings.ts'
import { AZURE_AI_SCOPE, AzCliTokenProvider, isAllowedAzureAiHost } from './azure-auth.ts'
import { AzureMaiBatchAdapter } from './azure-mai-batch.ts'
import { AzureMaiStreamAdapter, type StreamSocketLike } from './azure-mai-stream.ts'
import { GeminiSttAdapter } from './gemini-stt.ts'
import { DeterministicMockAdapter } from './mock.ts'
import { OpenAiWhisperHttpAdapter } from './openai-whisper-http.ts'

export interface RegistryResolveOptions {
	mockEnabled?: boolean
	magpieProvidersPath?: string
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
	getToken?: (tenantId: string) => Promise<string>
	wsFactory?: (url: string, headers: Record<string, string>) => StreamSocketLike
	magpieProvidersPath?: string
}

interface ProviderRegistration {
	providerId: string
	includeInList?: (mockEnabled: boolean) => boolean
	describe: (
		settings: SpeedoAppSettings,
		options?: { magpieProvidersPath?: string },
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

function makeAzureBatchRegistration(opts: {
	providerId: string
	defaultModel: string
	description: string
	tags: string[]
	pickModel: (settings: SpeedoAppSettings) => string
}): ProviderRegistration {
	const resolveModel = (settings: SpeedoAppSettings) =>
		opts.pickModel(settings).trim() || opts.defaultModel

	return {
		providerId: opts.providerId,
		describe: (settings) => {
			const azureConfigured = isAllowedAzureAiHost(settings.azureMai.host)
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
					supportsWordTimestamps: false,
					supportsContextualBiasing: true,
					outputsFormattedText: true,
				},
				configured: azureConfigured,
				statusNote: azureConfigured ? 'Entra ID (az CLI) ready' : 'Azure host not configured',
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
					protocol: 'REST Multipart (Fast Transcription)',
					authMethod: 'Entra ID (az CLI)',
					configGroup: 'azureMai',
					endpointSummary: `https://${settings.azureMai.host || '<unconfigured>'}/speechtotext/transcriptions:transcribe`,
				},
			}
		},
		create: (settings, options) =>
			new AzureMaiBatchAdapter({
				providerId: opts.providerId,
				host: settings.azureMai.host,
				tenantId: settings.azureMai.tenantId,
				model: resolveModel(settings),
				fetchImpl: options?.fetchImpl,
			}),
		probe: async (settings, _mockEnabled, _fetchImpl, deps) => {
			const t0 = performance.now()
			if (!isAllowedAzureAiHost(settings.azureMai.host)) {
				return {
					providerId: opts.providerId,
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: 'Azure MAI host is not configured or invalid',
				}
			}
			try {
				const token = deps?.getToken
					? await deps.getToken(settings.azureMai.tenantId)
					: await new AzCliTokenProvider(settings.azureMai.tenantId).getToken(AZURE_AI_SCOPE)
				return {
					providerId: opts.providerId,
					ok: true,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: `Entra ID token OK (len=${token.length}), model=${resolveModel(settings)}`,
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
}): ProviderRegistration {
	const resolveModel = (settings: SpeedoAppSettings) =>
		opts.pickModel(settings).trim() || opts.defaultModel

	return {
		providerId: opts.providerId,
		describe: (settings, options) => {
			const model = resolveModel(settings)
			const creds = resolveGeminiCredentials(settings, process.env, options?.magpieProvidersPath)
			const configured = Boolean(creds.apiKey)
			return {
				providerId: opts.providerId,
				adapterKind: 'gemini-stt',
				displayName: formatCanonicalGeminiName(model),
				modelName: model,
				modelVersion: model,
				location: 'cloud',
				capabilities: {
					supportsBatch: true,
					supportsStreaming: false,
					supportsPartials: false,
					supportsWordTimestamps: false,
					supportsContextualBiasing: true,
					outputsFormattedText: true,
				},
				configured,
				statusNote: configured
					? `Gemini API key (${creds.source})`
					: 'Gemini API key missing (Settings / GEMINI_API_KEY / Magpie)',
				description: opts.description,
				tags: opts.tags,
				supportedLanguages: ['en', 'zh', 'zh-en', 'ja', 'fr', 'es', 'de'],
				pricing: {
					ratePerHourUsd: 0.12,
					unitLabel: '$0.12 / hr',
					billingModel: 'per_audio_token',
					notes: '~32 audio tokens/sec @ $1.00/1M audio input tokens (~$0.12/hr)',
				},
				integration: {
					vendorId: 'google',
					vendorName: 'Google DeepMind',
					family: 'Gemini Multimodal',
					protocol: 'REST JSON (generateContent inline audio)',
					authMethod: `API Key (x-goog-api-key · ${creds.source})`,
					configGroup: 'gemini',
					endpointSummary: `${creds.baseUrl}/models/${model}`,
				},
			}
		},
		create: (settings, options) => {
			const model = resolveModel(settings)
			const creds = resolveGeminiCredentials(settings, process.env, options?.magpieProvidersPath)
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
		description:
			'Azure MAI-Transcribe 2.5 high-accuracy batch Fast Transcription model with formatted ITN and contextual hotword biasing.',
		tags: ['batch', 'multilingual', 'hotwords', 'fast'],
		pickModel: (s) => s.azureMai.fastModel,
	}),
	makeAzureBatchRegistration({
		providerId: 'azure-mai-2',
		defaultModel: 'MAI-Transcribe-2',
		description:
			'Azure MAI-Transcribe 2 baseline batch Fast Transcription model for regression benchmarking against MAI-2.5.',
		tags: ['batch', 'multilingual', 'hotwords', 'baseline'],
		pickModel: (s) => s.azureMai.mai2Model,
	}),
	{
		providerId: 'azure-mai-2-stream',
		describe: (settings) => {
			const azureConfigured = isAllowedAzureAiHost(settings.azureMai.host)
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
					supportsWordTimestamps: false,
					supportsContextualBiasing: false,
					outputsFormattedText: true,
				},
				configured: azureConfigured,
				statusNote: azureConfigured
					? `WebSocket (${settings.azureMai.streamingDeployment})`
					: 'Azure host not configured',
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
					protocol: 'WebSocket Realtime (16kHz PCM16)',
					authMethod: 'Entra ID (az CLI)',
					configGroup: 'azureMai',
					endpointSummary: `wss://${settings.azureMai.host || '<unconfigured>'}/mai/v1/realtime?intent=transcription`,
				},
			}
		},
		create: (settings) =>
			new AzureMaiStreamAdapter({
				host: settings.azureMai.host,
				tenantId: settings.azureMai.tenantId,
				streamingDeployment: settings.azureMai.streamingDeployment,
			}),
		probe: async (settings, _mockEnabled, _fetchImpl, deps) => {
			const t0 = performance.now()
			if (!isAllowedAzureAiHost(settings.azureMai.host)) {
				return {
					providerId: 'azure-mai-2-stream',
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: 'Azure MAI host is not configured or invalid',
				}
			}
			try {
				const token = deps?.getToken
					? await deps.getToken(settings.azureMai.tenantId)
					: await new AzCliTokenProvider(settings.azureMai.tenantId).getToken(AZURE_AI_SCOPE)
				const wsUrl = `wss://${settings.azureMai.host}/mai/v1/realtime?intent=transcription`
				const ws = deps?.wsFactory
					? deps.wsFactory(wsUrl, { Authorization: `Bearer ${token}` })
					: (new WebSocket(wsUrl, {
							headers: { Authorization: `Bearer ${token}` },
						} as unknown as string) as unknown as StreamSocketLike)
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
								resolve(`WebSocket session.updated OK (${settings.azureMai.streamingDeployment})`)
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
		providerId: 'local-whisper-http',
		describe: (settings) => ({
			providerId: 'local-whisper-http',
			adapterKind: 'openai-whisper-http',
			displayName: formatCanonicalWhisperName(settings.localWhisper.model),
			modelName: settings.localWhisper.model,
			modelVersion: settings.localWhisper.model,
			location: 'local',
			capabilities: {
				supportsBatch: true,
				supportsStreaming: false,
				supportsPartials: false,
				supportsWordTimestamps: true,
				supportsContextualBiasing: true,
				outputsFormattedText: true,
			},
			configured: Boolean(settings.localWhisper.baseUrl.trim()),
			statusNote: `Batch HTTP @ ${settings.localWhisper.baseUrl}`,
			description:
				'Local Apple Silicon MLX Whisper / OpenAI-compatible HTTP transcription server with word timestamps and zero API cost.',
			tags: ['local', 'offline', 'word-timestamps', 'free'],
			supportedLanguages: ['en', 'zh', 'zh-en', 'ja', 'fr', 'es', 'de'],
			pricing: {
				ratePerHourUsd: 0,
				unitLabel: 'Local (Free)',
				billingModel: 'local_free',
				notes: 'On-device inference via local OpenAI-compatible HTTP endpoint',
			},
			integration: {
				vendorId: 'local',
				vendorName: 'Open Source / Local',
				family: 'Whisper (MLX / OpenAI HTTP)',
				protocol: 'OpenAI Audio Transcriptions HTTP',
				authMethod: 'Local HTTP (No Auth)',
				configGroup: 'localWhisper',
				endpointSummary: `${settings.localWhisper.baseUrl}/audio/transcriptions`,
			},
		}),
		create: (settings, options) =>
			new OpenAiWhisperHttpAdapter({
				baseUrl: settings.localWhisper.baseUrl,
				model: settings.localWhisper.model,
				fetchImpl: options?.fetchImpl,
			}),
		probe: async (settings, _mockEnabled, fetchImpl) => {
			const t0 = performance.now()
			try {
				const res = await fetchImpl(`${settings.localWhisper.baseUrl}/models`, {
					signal: AbortSignal.timeout(3000),
				})
				const latencyMs = Number((performance.now() - t0).toFixed(1))
				if (!res.ok) {
					return {
						providerId: 'local-whisper-http',
						ok: false,
						latencyMs,
						detail: `HTTP ${res.status} at ${settings.localWhisper.baseUrl}`,
					}
				}
				return {
					providerId: 'local-whisper-http',
					ok: true,
					latencyMs,
					detail: `Local Whisper endpoint reachable (${settings.localWhisper.baseUrl})`,
				}
			} catch (err) {
				return {
					providerId: 'local-whisper-http',
					ok: false,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: `Offline (${err instanceof Error ? err.message : String(err)})`,
				}
			}
		},
	},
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
				supportsWordTimestamps: false,
				supportsContextualBiasing: true,
				outputsFormattedText: true,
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
	options?: { magpieProvidersPath?: string },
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
	if (registration) {
		return registration.create(settings, options)
	}
	if (options?.mockEnabled) {
		return new DeterministicMockAdapter({
			providerId: 'mock',
			behaviors: options.behaviors,
		})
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
