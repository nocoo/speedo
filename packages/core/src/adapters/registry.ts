import type {
	AsrModelAdapter,
	ProviderDescriptor,
	ProviderProbeResult,
	SpeedoAppSettings,
} from '@speedo/shared'
import { AZURE_AI_SCOPE, AzCliTokenProvider, isAllowedAzureAiHost } from './azure-auth.ts'
import { AzureMaiBatchAdapter } from './azure-mai-batch.ts'
import { AzureMaiStreamAdapter, type StreamSocketLike } from './azure-mai-stream.ts'
import { DeterministicMockAdapter } from './mock.ts'
import { OpenAiWhisperHttpAdapter } from './openai-whisper-http.ts'

export function listProviderDescriptors(
	settings: SpeedoAppSettings,
	mockEnabled = false,
): ProviderDescriptor[] {
	const azureConfigured = isAllowedAzureAiHost(settings.azureMai.host)
	const providers: ProviderDescriptor[] = [
		{
			providerId: 'azure-mai-2.5',
			adapterKind: 'azure-mai-fast',
			displayName: `Azure AI Foundry (${settings.azureMai.fastModel || 'MAI-Transcribe-2.5'})`,
			modelName: settings.azureMai.fastModel || 'MAI-Transcribe-2.5',
			modelVersion: `${settings.azureMai.fastModel || 'MAI-Transcribe-2.5'}@2025-10-15`,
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
		},
		{
			providerId: 'azure-mai-2-stream',
			adapterKind: 'azure-mai-realtime-ws',
			displayName: 'Azure MAI-Transcribe-2 (Streaming)',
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
		},
		{
			providerId: 'local-whisper-http',
			adapterKind: 'openai-whisper-http',
			displayName: `Local Whisper (${settings.localWhisper.model})`,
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
		},
	]

	if (mockEnabled) {
		providers.push({
			providerId: 'mock',
			adapterKind: 'mock',
			displayName: 'Deterministic Mock ASR (Test)',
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
		})
	}

	return providers
}

export function resolveProviderAdapter(
	providerId: string,
	settings: SpeedoAppSettings,
	options?: {
		mockEnabled?: boolean
		behaviors?: Record<
			string,
			{
				batchText?: string
				partials?: Array<{ afterChunk: number; text: string; isFinal?: boolean }>
			}
		>
	},
): AsrModelAdapter {
	if (providerId === 'azure-mai-2.5') {
		return new AzureMaiBatchAdapter({
			host: settings.azureMai.host,
			tenantId: settings.azureMai.tenantId,
			model: settings.azureMai.fastModel,
		})
	}
	if (providerId === 'azure-mai-2-stream') {
		return new AzureMaiStreamAdapter({
			host: settings.azureMai.host,
			tenantId: settings.azureMai.tenantId,
			streamingDeployment: settings.azureMai.streamingDeployment,
		})
	}
	if (providerId === 'local-whisper-http') {
		return new OpenAiWhisperHttpAdapter({
			baseUrl: settings.localWhisper.baseUrl,
			model: settings.localWhisper.model,
		})
	}
	if (providerId === 'mock' || options?.mockEnabled) {
		return new DeterministicMockAdapter({
			providerId: 'mock',
			behaviors: options?.behaviors,
		})
	}
	throw new Error(
		`Unknown provider '${providerId}'. Supported: azure-mai-2.5, azure-mai-2-stream, local-whisper-http, mock`,
	)
}

export async function probeProviderConnection(
	providerId: string,
	settings: SpeedoAppSettings,
	mockEnabled = false,
	fetchImpl: typeof globalThis.fetch = globalThis.fetch,
	deps?: {
		getToken?: (tenantId: string) => Promise<string>
		wsFactory?: (url: string, headers: Record<string, string>) => StreamSocketLike
	},
): Promise<ProviderProbeResult> {
	const t0 = performance.now()
	if (providerId === 'mock' || (mockEnabled && providerId !== 'magpie-judge')) {
		return {
			providerId,
			ok: true,
			latencyMs: Number((performance.now() - t0).toFixed(1)),
			detail: mockEnabled
				? 'Deterministic mock harness active (SPEEDO_MOCK_PROVIDERS=1)'
				: 'Deterministic mock adapter ready',
		}
	}

	if (providerId === 'magpie-judge') {
		if (mockEnabled) {
			return {
				providerId,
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
					providerId,
					ok: false,
					latencyMs,
					detail: `HTTP ${res.status} from ${settings.magpie.baseUrl}`,
				}
			}
			const payload = (await res.json()) as { data?: Array<{ id?: string }> }
			const ids = (payload.data ?? []).map((m) => m.id).filter(Boolean)
			const hasTarget = ids.includes(settings.magpie.model)
			return {
				providerId,
				ok: hasTarget,
				latencyMs,
				detail: hasTarget
					? `Magpie online (${ids.length} models, '${settings.magpie.model}' available)`
					: `Magpie online, but model '${settings.magpie.model}' not listed`,
			}
		} catch (err) {
			return {
				providerId,
				ok: false,
				latencyMs: Number((performance.now() - t0).toFixed(1)),
				detail: err instanceof Error ? err.message : String(err),
			}
		}
	}

	if (providerId === 'local-whisper-http') {
		try {
			const res = await fetchImpl(`${settings.localWhisper.baseUrl}/models`, {
				signal: AbortSignal.timeout(3000),
			})
			const latencyMs = Number((performance.now() - t0).toFixed(1))
			if (!res.ok) {
				return {
					providerId,
					ok: false,
					latencyMs,
					detail: `HTTP ${res.status} at ${settings.localWhisper.baseUrl}`,
				}
			}
			return {
				providerId,
				ok: true,
				latencyMs,
				detail: `Local Whisper endpoint reachable (${settings.localWhisper.baseUrl})`,
			}
		} catch (err) {
			return {
				providerId,
				ok: false,
				latencyMs: Number((performance.now() - t0).toFixed(1)),
				detail: `Offline (${err instanceof Error ? err.message : String(err)})`,
			}
		}
	}

	if (providerId === 'azure-mai-2.5' || providerId === 'azure-mai-2-stream') {
		if (!isAllowedAzureAiHost(settings.azureMai.host)) {
			return {
				providerId,
				ok: false,
				latencyMs: Number((performance.now() - t0).toFixed(1)),
				detail: 'Azure MAI host is not configured or invalid',
			}
		}
		try {
			const token = deps?.getToken
				? await deps.getToken(settings.azureMai.tenantId)
				: await new AzCliTokenProvider(settings.azureMai.tenantId).getToken(AZURE_AI_SCOPE)
			if (providerId === 'azure-mai-2.5') {
				return {
					providerId,
					ok: true,
					latencyMs: Number((performance.now() - t0).toFixed(1)),
					detail: `Entra ID token OK (len=${token.length}), fastModel=${settings.azureMai.fastModel}`,
				}
			}

			// Verify real WebSocket session.updated handshake against MAI Realtime endpoint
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
						const msg = JSON.parse(String(ev.data)) as { type?: string; session?: { id?: string } }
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
				providerId,
				ok: true,
				latencyMs: Number((performance.now() - t0).toFixed(1)),
				detail,
			}
		} catch (err) {
			return {
				providerId,
				ok: false,
				latencyMs: Number((performance.now() - t0).toFixed(1)),
				detail: err instanceof Error ? err.message : String(err),
			}
		}
	}

	return {
		providerId,
		ok: false,
		latencyMs: 0,
		detail: `Unknown provider '${providerId}'`,
	}
}
