import type {
	TtsDefectFlag,
	TtsProviderCapabilities,
	TtsSynthesisRequest,
	TtsSynthesisResult,
	TtsVoiceDescriptor,
} from '@speedo/shared'

import { buildPcm16Wav } from '../../audio/wav.ts'
import type { TtsInvokeConfig, TtsModelAdapter, TtsProbeResult } from './types.ts'

export const MOCK_TTS_VOICES: TtsVoiceDescriptor[] = [
	{
		voiceId: 'mock-clean',
		providerId: 'mock-tts',
		displayName: 'Mock Studio Clean',
		gender: 'female',
		languages: ['zh', 'en', 'zh-en'],
		traits: ['studio', '44.1kHz'],
		isCloned: false,
	},
	{
		voiceId: 'mock-noisy',
		providerId: 'mock-tts',
		displayName: 'Mock Noisy Floor',
		gender: 'male',
		languages: ['zh', 'en'],
		traits: ['defect:noisy_floor'],
		isCloned: false,
	},
	{
		voiceId: 'mock-pause',
		providerId: 'mock-tts',
		displayName: 'Mock Abnormal Pause',
		gender: 'female',
		languages: ['zh', 'en'],
		traits: ['defect:abnormal_pause'],
		isCloned: false,
	},
	{
		voiceId: 'mock-timbre-shift',
		providerId: 'mock-tts',
		displayName: 'Mock Timbre Shift',
		gender: 'male',
		languages: ['zh', 'en'],
		traits: ['defect:timbre_shift'],
		isCloned: false,
	},
	{
		voiceId: 'mock-env-shift',
		providerId: 'mock-tts',
		displayName: 'Mock Env Shift',
		gender: 'neutral',
		languages: ['zh', 'en'],
		traits: ['defect:env_shift'],
		isCloned: false,
	},
	{
		voiceId: 'mock-eos-hang',
		providerId: 'mock-tts',
		displayName: 'Mock EOS Hang',
		gender: 'female',
		languages: ['zh', 'en'],
		traits: ['defect:eos_hang'],
		isCloned: false,
	},
	{
		voiceId: 'mock-clipping',
		providerId: 'mock-tts',
		displayName: 'Mock Clipping',
		gender: 'male',
		languages: ['zh', 'en'],
		traits: ['defect:clipping'],
		isCloned: false,
	},
	{
		voiceId: 'mock-loudness-drift',
		providerId: 'mock-tts',
		displayName: 'Mock Loudness Drift',
		gender: 'female',
		languages: ['zh', 'en'],
		traits: ['defect:loudness_inconsistent'],
		isCloned: false,
	},
]

const VOICE_DEFECT_MAP: Record<string, TtsDefectFlag> = {
	'mock-noisy': 'noisy_floor',
	'mock-pause': 'abnormal_pause',
	'mock-timbre-shift': 'timbre_shift',
	'mock-env-shift': 'env_shift',
	'mock-eos-hang': 'eos_hang',
	'mock-clipping': 'clipping',
}

function deterministicNoiseSample(index: number): number {
	const x = Math.sin((index + 1) * 12.9898) * 43758.5453
	return (x - Math.floor(x)) * 2 - 1
}

function renderSpeechSegment(
	out: Float32Array,
	sampleRate: number,
	startSample: number,
	durationMs: number,
	f0Hz: number,
	amp: number,
): number {
	const count = Math.round((durationMs / 1000) * sampleRate)
	for (let i = 0; i < count && startSample + i < out.length; i++) {
		const t = i / sampleRate
		const env = Math.min(1, t / 0.02) * Math.min(1, (durationMs / 1000 - t) / 0.02)
		const harmonic =
			0.65 * Math.sin(2 * Math.PI * f0Hz * t) +
			0.25 * Math.sin(2 * Math.PI * f0Hz * 2 * t) +
			0.1 * Math.sin(2 * Math.PI * f0Hz * 3 * t)
		out[startSample + i] = harmonic * amp * Math.max(0.15, env)
	}
	return startSample + count
}

const MOCK_TTS_CAPABILITIES: TtsProviderCapabilities = {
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
}

export class MockTtsAdapter implements TtsModelAdapter {
	readonly providerId = 'mock-tts'
	readonly adapterKind = 'mock-tts'
	readonly displayName = 'Mock TTS (Deterministic)'
	readonly modelName = 'mock-tts-v1'
	readonly modelVersion = '1.0.0'
	readonly location = 'local' as const
	readonly defaultConcurrency = 2
	readonly capabilities: TtsProviderCapabilities

	constructor() {
		this.capabilities = MOCK_TTS_CAPABILITIES
	}

	async listVoices(): Promise<TtsVoiceDescriptor[]> {
		return MOCK_TTS_VOICES
	}

	async probe(): Promise<TtsProbeResult> {
		return {
			providerId: this.providerId,
			ok: true,
			latencyMs: 1,
			detail: 'Mock TTS deterministic engine ready',
		}
	}

	async synthesize(
		request: TtsSynthesisRequest,
		config: TtsInvokeConfig,
		signal: AbortSignal,
	): Promise<TtsSynthesisResult> {
		if (signal.aborted) {
			throw new Error('MockTtsAdapter aborted before synthesis')
		}

		const sampleRate = 24000
		const defects = new Set<TtsDefectFlag>(config.mockDefects ?? [])
		const mapped = VOICE_DEFECT_MAP[request.voiceId]
		if (mapped) defects.add(mapped)

		const leadMs = defects.has('excessive_edge_silence') ? 650 : 80
		const pause1Ms = defects.has('abnormal_pause') ? 1350 : 250
		const pause2Ms = defects.has('env_shift') ? 260 : 220
		const trailMs = defects.has('eos_hang')
			? 2300
			: defects.has('excessive_edge_silence')
				? 1250
				: 100
		const segMs = 650
		const totalMs = leadMs + segMs + pause1Ms + segMs + pause2Ms + segMs + trailMs
		const totalSamples = Math.round((totalMs / 1000) * sampleRate)
		const buf = new Float32Array(totalSamples)

		const lufsOffset =
			config.mockLufsOffsetDb ??
			(request.voiceId === 'mock-loudness-drift' ? ((config.repeatIndex ?? 0) - 1) * 5.5 : 0)
		const gainMult = 10 ** (lufsOffset / 20)
		const baseAmp = Math.min(0.95, 0.35 * gainMult)

		const s1Start = Math.round((leadMs / 1000) * sampleRate)
		const s1End = renderSpeechSegment(buf, sampleRate, s1Start, segMs, 165, baseAmp)
		const s2Start = s1End + Math.round((pause1Ms / 1000) * sampleRate)
		const f0Seg2 = defects.has('timbre_shift') ? 290 : 172
		const s2End = renderSpeechSegment(buf, sampleRate, s2Start, segMs, f0Seg2, baseAmp)
		const s3Start = s2End + Math.round((pause2Ms / 1000) * sampleRate)
		const s3End = renderSpeechSegment(buf, sampleRate, s3Start, segMs, 168, baseAmp)

		if (defects.has('noisy_floor')) {
			for (let i = 0; i < buf.length; i++) {
				buf[i] = (buf[i] ?? 0) + 0.035 * deterministicNoiseSample(i)
			}
		} else if (defects.has('env_shift')) {
			// Clean floor in first pause, lifted -34 dBFS floor in second pause
			for (let i = s2End; i < s3Start; i++) {
				buf[i] = 0.025 * deterministicNoiseSample(i)
			}
		} else {
			// Realistic -70 dBFS studio room dither so clean pauses measure true floor instead of syllable tails
			for (let i = 0; i < buf.length; i++) {
				buf[i] = (buf[i] ?? 0) + 0.0004 * deterministicNoiseSample(i)
			}
		}

		if (defects.has('clipping')) {
			for (let i = s1Start; i < Math.min(s1End, s1Start + 400); i++) {
				const v = buf[i] ?? 0
				buf[i] = v >= 0 ? 1.0 : -1.0
			}
			// Also ensure true peak overshoots via saturated square burst
			for (let i = s3Start; i < Math.min(s3End, s3Start + 600); i++) {
				buf[i] = Math.sin((i - s3Start) * 0.25) >= 0 ? 1.0 : -1.0
			}
		}

		const wavBytes = buildPcm16Wav(buf, sampleRate)
		const isAsync = config.mode === 'async_longform'
		return {
			wavBytes,
			sampleRate,
			durationMs: Math.round((buf.length / sampleRate) * 1000),
			wallElapsedMs: isAsync ? 85 : 42,
			ttfaMs: isAsync ? null : 18,
			warnings: [],
		}
	}
}
