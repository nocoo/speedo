import type { DeploymentLocation, ProviderDescriptor } from '@speedo/shared'

export interface CanonicalModelIdentity {
	providerId: string
	canonicalName: string
	vendorId: string
	vendorName: string
	family: string
	location: DeploymentLocation
}

const CANONICAL_FALLBACK_NAMES: Record<string, string> = {
	'azure-mai-2.5': 'MAI-Transcribe-2.5',
	'azure-mai-2': 'MAI-Transcribe-2',
	'azure-mai-2-stream': 'MAI-Transcribe-2 Realtime',
	'gemini-transcribe-1': 'Gemini Transcribe 1',
	'gemini-transcribe-live-1': 'Gemini Transcribe Live 1',
	'gemini-2.5-flash': 'Gemini 2.5 Flash',
	'gemini-3.8-flash': 'Gemini 3.8 Flash',
	'odesa-1-pro': 'Odesa-1 Pro',
	'fun-asr-realtime': 'Fun-ASR Realtime',
	'local-whisper-http': 'Whisper Large v3 Turbo',
	'qwen3-asr': 'Qwen3-ASR 1.7B',
	'cohere-transcribe-2': 'Cohere Transcribe 2',
	'cohere-transcribe-2-nano': 'Cohere Transcribe 2 Nano',
	'kiwy-fish-s2-pro': 'Fish Audio S2 Pro (Kiwy)',
	'kiwy-fish-drama-3': 'Fish Drama 3 (Kiwy)',
	'larky-mai-voice': 'MAI-Voice-2.1 (Larky)',
	'gemini-tts': 'Gemini 2.5 Flash TTS',
	'gemini-tts-pro': 'Gemini 2.5 Pro TTS',
	'spero-tts': 'Spero TTS v1',
	'mock-tts': 'Speedo Mock TTS',
	mock: 'Speedo Mock ASR',
}

export function resolveCanonicalModelName(
	providerId: string,
	provider?: { displayName?: string },
): string {
	if (provider?.displayName) return provider.displayName
	return CANONICAL_FALLBACK_NAMES[providerId] ?? providerId
}

export function inferVendorFromProviderId(providerId: string): {
	vendorId: string
	vendorName: string
	family: string
	location: DeploymentLocation
} {
	const id = providerId.toLowerCase()
	if (id.startsWith('azure') || id.includes('mai-')) {
		return {
			vendorId: 'microsoft',
			vendorName: 'Microsoft Azure',
			family: 'MAI-Transcribe',
			location: 'cloud',
		}
	}
	if (id.startsWith('gemini') || id.includes('google')) {
		return {
			vendorId: 'google',
			vendorName: 'Google DeepMind',
			family: 'Gemini',
			location: 'cloud',
		}
	}
	if (id.includes('whisper') || id.includes('openai') || id.includes('gpt')) {
		return {
			vendorId: 'openai',
			vendorName: 'OpenAI',
			family: id.includes('whisper') ? 'Whisper (MLX)' : 'Audio',
			location: id.startsWith('local') || id.includes('whisper') ? 'local' : 'cloud',
		}
	}
	if (id.startsWith('local')) {
		return {
			vendorId: 'local',
			vendorName: 'Open Source / Local',
			family: 'Local ASR',
			location: 'local',
		}
	}
	if (id.includes('deepgram') || id.includes('nova')) {
		return {
			vendorId: 'deepgram',
			vendorName: 'Deepgram',
			family: 'Nova',
			location: 'cloud',
		}
	}
	if (id.includes('assembly')) {
		return {
			vendorId: 'assemblyai',
			vendorName: 'AssemblyAI',
			family: 'Universal',
			location: 'cloud',
		}
	}
	if (id.includes('eleven')) {
		return {
			vendorId: 'elevenlabs',
			vendorName: 'ElevenLabs',
			family: 'Scribe',
			location: 'cloud',
		}
	}
	if (id.includes('fun-asr') || id.includes('dashscope')) {
		return {
			vendorId: 'qwen',
			vendorName: 'Alibaba Tongyi',
			family: 'Fun-ASR',
			location: 'cloud',
		}
	}
	if (id.includes('qwen')) {
		return {
			vendorId: 'qwen',
			vendorName: 'Qwen',
			family: id.includes('qwen3-asr') ? 'Qwen3-ASR (MLX)' : 'Qwen Audio',
			location: id.includes('qwen3-asr') ? 'local' : 'cloud',
		}
	}
	if (id.includes('cohere')) {
		return {
			vendorId: 'cohere',
			vendorName: 'Cohere',
			family: 'Cohere Transcribe 2 (MLX)',
			location: 'local',
		}
	}
	if (id.includes('odesa') || id.includes('spero')) {
		return {
			vendorId: 'spero',
			vendorName: 'Spero',
			family: 'Odesa-1',
			location: 'cloud',
		}
	}
	if (id.includes('fish') || id.startsWith('kiwy')) {
		return {
			vendorId: 'fish',
			vendorName: 'Fish Audio (Kiwy)',
			family: 'Fish Speech (MLX)',
			location: 'local',
		}
	}
	if (id === 'mock' || id === 'mock-tts') {
		return {
			vendorId: 'speedo',
			vendorName: 'Speedo Harness',
			family: id === 'mock-tts' ? 'Deterministic Mock TTS' : 'Deterministic Mock',
			location: 'local',
		}
	}
	return {
		vendorId: 'custom',
		vendorName: 'External Vendor',
		family: 'ASR',
		location: 'cloud',
	}
}

export function resolveModelIdentity(
	providerId: string,
	providers?: readonly ProviderDescriptor[],
): CanonicalModelIdentity {
	const provider = providers?.find((p) => p.providerId === providerId)
	if (provider) {
		return {
			providerId,
			canonicalName: provider.displayName,
			vendorId: provider.integration.vendorId,
			vendorName: provider.integration.vendorName,
			family: provider.integration.family,
			location: provider.location,
		}
	}
	const inferred = inferVendorFromProviderId(providerId)
	return {
		providerId,
		canonicalName: resolveCanonicalModelName(providerId),
		vendorId: inferred.vendorId,
		vendorName: inferred.vendorName,
		family: inferred.family,
		location: inferred.location,
	}
}
