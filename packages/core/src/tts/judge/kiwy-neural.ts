import type { TtsAnomalySpan, TtsDefectFlag } from '@speedo/shared'

import { normalizeAnyPcmWavTo16kMono } from '../../audio/wav.ts'

export interface KiwyDiarizationPurityResult {
	detectedSpeakerCount: number
	spuriousSpeakerCount: number
	spans: TtsAnomalySpan[]
	defectFlags: TtsDefectFlag[]
}

export interface KiwyNeuralQualityResult {
	dnsmosSig: number | null
	dnsmosBak: number | null
	dnsmosOvrl: number | null
	utmosScore: number | null
}

export interface KiwySpeakerSimilarityResult {
	speakerSimRef: number | null
	speakerSimIntraMin: number | null
}

interface KiwyDiarizationApiResponse {
	speakers?: string[]
	segments?: Array<{
		startMs: number
		endMs: number
		speaker: string
		overlap?: boolean
	}>
}

function buildAudioFormData(wavBytes: Uint8Array, fields: Record<string, string>): FormData {
	const copy = new Uint8Array(wavBytes.byteLength)
	copy.set(wavBytes)
	const form = new FormData()
	form.append('file', new Blob([copy], { type: 'audio/wav' }), 'sample.wav')
	for (const [k, v] of Object.entries(fields)) {
		form.append(k, v)
	}
	return form
}

export async function runKiwyDiarizationPurity(options: {
	wavBytes: Uint8Array
	expectedSpeakers: 1 | 2
	kiwyBaseUrl: string
	mockEnabled: boolean
	fetchImpl?: typeof globalThis.fetch
	signal?: AbortSignal
}): Promise<KiwyDiarizationPurityResult | null> {
	if (options.mockEnabled) {
		return {
			detectedSpeakerCount: options.expectedSpeakers,
			spuriousSpeakerCount: 0,
			spans: [],
			defectFlags: [],
		}
	}

	const fetchFn = options.fetchImpl ?? globalThis.fetch
	const baseUrl = options.kiwyBaseUrl.replace(/\/+$/, '')
	try {
		const { wavBuffer: wav16k } = normalizeAnyPcmWavTo16kMono(options.wavBytes)
		const res = await fetchFn(`${baseUrl}/audio/diarization`, {
			method: 'POST',
			headers: { 'X-Kiwy-Caller': 'speedo' },
			body: buildAudioFormData(wav16k, { model: 'diarization/default', prefix: 'speaker' }),
			signal: options.signal,
		})
		if (!res.ok) return null
		const payload = (await res.json()) as KiwyDiarizationApiResponse
		const segments = Array.isArray(payload.segments) ? payload.segments : []

		const durationBySpeaker = new Map<string, number>()
		for (const seg of segments) {
			const dur = Math.max(0, Number(seg.endMs) - Number(seg.startMs))
			durationBySpeaker.set(seg.speaker, (durationBySpeaker.get(seg.speaker) ?? 0) + dur)
		}
		const ranked = [...durationBySpeaker.entries()].sort((a, b) => b[1] - a[1])
		const detectedSpeakerCount = ranked.length || (payload.speakers?.length ?? 0)

		if (options.expectedSpeakers === 1) {
			const secondarySpeakers = new Set(
				ranked
					.slice(1)
					.filter(([, dur]) => dur > 800)
					.map(([spk]) => spk),
			)
			const spans: TtsAnomalySpan[] = segments
				.filter((seg) => secondarySpeakers.has(seg.speaker))
				.map((seg) => ({
					startMs: Math.round(seg.startMs),
					endMs: Math.round(seg.endMs),
					durationMs: Math.max(0, Math.round(seg.endMs - seg.startMs)),
					kind: 'spurious_speaker_swap' as const,
					severity: 'flag' as const,
					detail: `Secondary speaker '${seg.speaker}' detected`,
				}))
			return {
				detectedSpeakerCount,
				spuriousSpeakerCount: secondarySpeakers.size,
				spans,
				defectFlags: secondarySpeakers.size > 0 ? ['spurious_speaker_swap'] : [],
			}
		}

		// Two-speaker dialogue check
		const spans: TtsAnomalySpan[] =
			detectedSpeakerCount < 2
				? [
						{
							startMs: 0,
							endMs: Math.round(segments.reduce((acc, s) => Math.max(acc, s.endMs), 0)),
							durationMs: Math.round(segments.reduce((acc, s) => Math.max(acc, s.endMs), 0)),
							kind: 'spurious_speaker_swap',
							severity: 'warning',
							detail: `Expected 2 speakers, detected ${detectedSpeakerCount}`,
						},
					]
				: []
		return {
			detectedSpeakerCount,
			spuriousSpeakerCount: Math.max(0, detectedSpeakerCount - 2),
			spans,
			defectFlags: [],
		}
	} catch {
		return null
	}
}

export async function runKiwyNeuralQuality(options: {
	wavBytes: Uint8Array
	kiwyBaseUrl: string
	mockEnabled: boolean
	fetchImpl?: typeof globalThis.fetch
	signal?: AbortSignal
}): Promise<KiwyNeuralQualityResult | null> {
	if (options.mockEnabled) {
		return {
			dnsmosSig: 4.1,
			dnsmosBak: 4.2,
			dnsmosOvrl: 4.0,
			utmosScore: 4.15,
		}
	}
	const fetchFn = options.fetchImpl ?? globalThis.fetch
	const baseUrl = options.kiwyBaseUrl.replace(/\/+$/, '')
	try {
		const res = await fetchFn(`${baseUrl}/audio/quality`, {
			method: 'POST',
			headers: { 'X-Kiwy-Caller': 'speedo' },
			body: buildAudioFormData(options.wavBytes, {}),
			signal: options.signal,
		})
		if (!res.ok) return null
		const payload = (await res.json()) as {
			dnsmos_sig?: number
			dnsmos_bak?: number
			dnsmos_ovrl?: number
			utmos?: number
			dnsmosSig?: number
			dnsmosBak?: number
			dnsmosOvrl?: number
			utmosScore?: number
		}
		return {
			dnsmosSig: payload.dnsmosSig ?? payload.dnsmos_sig ?? null,
			dnsmosBak: payload.dnsmosBak ?? payload.dnsmos_bak ?? null,
			dnsmosOvrl: payload.dnsmosOvrl ?? payload.dnsmos_ovrl ?? null,
			utmosScore: payload.utmosScore ?? payload.utmos ?? null,
		}
	} catch {
		return null
	}
}

export async function runKiwySpeakerSimilarity(options: {
	wavBytes: Uint8Array
	voiceId: string
	kiwyBaseUrl: string
	mockEnabled: boolean
	fetchImpl?: typeof globalThis.fetch
	signal?: AbortSignal
}): Promise<KiwySpeakerSimilarityResult | null> {
	if (options.mockEnabled) {
		return {
			speakerSimRef: 0.86,
			speakerSimIntraMin: 0.82,
		}
	}
	const fetchFn = options.fetchImpl ?? globalThis.fetch
	const baseUrl = options.kiwyBaseUrl.replace(/\/+$/, '')
	try {
		const res = await fetchFn(`${baseUrl}/audio/speaker-similarity`, {
			method: 'POST',
			headers: { 'X-Kiwy-Caller': 'speedo' },
			body: buildAudioFormData(options.wavBytes, { voiceId: options.voiceId }),
			signal: options.signal,
		})
		if (!res.ok) return null
		const payload = (await res.json()) as {
			speakerSimRef?: number
			speakerSimIntraMin?: number
			simRef?: number
			simIntraMin?: number
		}
		return {
			speakerSimRef: payload.speakerSimRef ?? payload.simRef ?? null,
			speakerSimIntraMin: payload.speakerSimIntraMin ?? payload.simIntraMin ?? null,
		}
	} catch {
		return null
	}
}
