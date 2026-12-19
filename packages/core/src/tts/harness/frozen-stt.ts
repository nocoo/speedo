import type { AlignmentStep, TtsManifestSample, WordAlignment } from '@speedo/shared'

import { OpenAiWhisperHttpAdapter } from '../../adapters/openai-whisper-http.ts'
import { normalizeAnyPcmWavTo16kMono } from '../../audio/wav.ts'
import { alignMerUnits } from '../../scoring/mer.ts'
import {
	normalizeFormatted,
	NORMALIZER_VERSION,
	normalizeSpoken,
	tokenizeMerUnits,
} from '../../scoring/normalizer.ts'

export type FrozenSttModelId = 'qwen3-asr-1.7b' | 'whisper-large-v3-turbo'

export interface FrozenSttRoute {
	primaryModel: FrozenSttModelId
	secondaryModel: FrozenSttModelId | null
	apiLanguage?: string
}

export interface SttScoredTextResult {
	hypNormalized: string
	normMer: number | null
	fmtMer: number | null
	alignment: AlignmentStep[] | null
}

export interface FrozenSttRoundTripResult {
	sttModelUsed: FrozenSttModelId
	hypRaw: string
	hypNormalized: string
	normMer: number | null
	fmtMer: number | null
	alignment: AlignmentStep[] | null
	words: WordAlignment[]
	sttAmbiguous: boolean
	secondaryModelUsed: FrozenSttModelId | null
	secondaryHypRaw: string | null
	secondaryNormMer: number | null
}

export function getReferenceSpeechText(
	sample: Pick<TtsManifestSample, 'text' | 'speakers'>,
): string {
	if (sample.speakers && sample.speakers.length > 0) {
		return sample.speakers.map((s) => s.text).join(' ')
	}
	return sample.text
}

export function selectFrozenSttModels(language: string, dualStt: boolean): FrozenSttRoute {
	const norm = language.trim().toLowerCase()
	const isEnglish = norm === 'en' || norm.startsWith('en-')
	if (isEnglish) {
		return {
			primaryModel: 'whisper-large-v3-turbo',
			secondaryModel: dualStt ? 'qwen3-asr-1.7b' : null,
			apiLanguage: 'en',
		}
	}
	const isPureZh =
		norm === 'zh' || norm === 'zh-cn' || norm === 'zh-tw' || norm === 'zh-hk' || norm === 'cmn'
	return {
		primaryModel: 'qwen3-asr-1.7b',
		secondaryModel: dualStt ? 'whisper-large-v3-turbo' : null,
		...(isPureZh ? { apiLanguage: 'zh' } : {}),
	}
}

export function scoreTtsTranscript(
	referenceText: string,
	hypRaw: string,
	language: string,
): SttScoredTextResult {
	const refNorm = normalizeSpoken(referenceText, language)
	const hypNormalized = normalizeSpoken(hypRaw, language)
	const refFmt = normalizeFormatted(referenceText)
	const hypFmt = normalizeFormatted(hypRaw)

	const normAlign = alignMerUnits(
		tokenizeMerUnits(refNorm, false),
		tokenizeMerUnits(hypNormalized, false),
	)
	const fmtAlign = alignMerUnits(tokenizeMerUnits(refFmt, true), tokenizeMerUnits(hypFmt, true))

	return {
		hypNormalized,
		normMer: normAlign.errorRate,
		fmtMer: fmtAlign.errorRate,
		alignment: normAlign.steps,
	}
}

export function isDualSttAmbiguous(
	primaryNormMer: number | null,
	secondaryNormMer: number | null,
): boolean {
	if (primaryNormMer === null || secondaryNormMer === null) return false
	if (
		(primaryNormMer === 0 && secondaryNormMer > 0) ||
		(secondaryNormMer === 0 && primaryNormMer > 0)
	) {
		return true
	}
	return (
		Math.abs(primaryNormMer - secondaryNormMer) >= 0.05 &&
		Math.min(primaryNormMer, secondaryNormMer) <= 0.02
	)
}

export interface RunFrozenSttOptions {
	wavBytes: Uint8Array
	sample: TtsManifestSample
	kiwyBaseUrl: string
	dualStt: boolean
	mockEnabled: boolean
	mockSttHyp?: string
	mockDualSttDisagree?: boolean
	fetchImpl?: typeof globalThis.fetch
	signal: AbortSignal
}

export async function runFrozenSttRoundTrip(
	options: RunFrozenSttOptions,
): Promise<FrozenSttRoundTripResult> {
	const route = selectFrozenSttModels(options.sample.language, options.dualStt)
	const refText = getReferenceSpeechText(options.sample)

	if (options.mockEnabled) {
		const hypRaw = options.mockSttHyp ?? refText
		const scored = scoreTtsTranscript(refText, hypRaw, options.sample.language)
		const secondaryHypRaw =
			options.dualStt && options.mockDualSttDisagree ? '' : options.dualStt ? refText : null
		const secondaryNormMer =
			secondaryHypRaw !== null
				? scoreTtsTranscript(refText, secondaryHypRaw, options.sample.language).normMer
				: null
		return {
			sttModelUsed: route.primaryModel,
			hypRaw,
			...scored,
			words: [],
			sttAmbiguous: isDualSttAmbiguous(scored.normMer, secondaryNormMer),
			secondaryModelUsed: route.secondaryModel,
			secondaryHypRaw,
			secondaryNormMer,
		}
	}

	// Downsample strictly in-memory for STT API; persisted native-rate WAV on disk is never modified.
	const { wavBuffer: wav16k, parsed: parsed16k } = normalizeAnyPcmWavTo16kMono(options.wavBytes)
	const sampleMeta = {
		sampleId: options.sample.sampleId,
		durationMs: parsed16k.durationMs,
		sampleRate: parsed16k.sampleRate,
	}
	const primaryAdapter = new OpenAiWhisperHttpAdapter({
		providerId: `frozen-stt-${route.primaryModel}`,
		baseUrl: options.kiwyBaseUrl,
		model: route.primaryModel,
		capabilities: {
			supportsWordTimestamps: route.primaryModel === 'whisper-large-v3-turbo',
			supportsContextualBiasing: false,
		},
		fetchImpl: options.fetchImpl,
	})

	const primaryOut = await primaryAdapter.transcribeBatch(
		wav16k,
		sampleMeta,
		{
			language: route.apiLanguage ?? 'multi',
			extraParams: { temperature: 0 },
		},
		options.signal,
	)

	const primaryScored = scoreTtsTranscript(refText, primaryOut.text, options.sample.language)
	const words: WordAlignment[] = (primaryOut.words ?? []).map((w) => ({
		unit: w.word,
		startMs: w.startMs,
		endMs: w.endMs,
	}))

	let secondaryHypRaw: string | null = null
	let secondaryNormMer: number | null = null
	if (route.secondaryModel) {
		const secondaryAdapter = new OpenAiWhisperHttpAdapter({
			providerId: `frozen-stt-${route.secondaryModel}`,
			baseUrl: options.kiwyBaseUrl,
			model: route.secondaryModel,
			capabilities: {
				supportsWordTimestamps: false,
				supportsContextualBiasing: false,
			},
			fetchImpl: options.fetchImpl,
		})
		const secOut = await secondaryAdapter.transcribeBatch(
			wav16k,
			sampleMeta,
			{
				language: route.apiLanguage ?? 'multi',
				extraParams: { temperature: 0 },
			},
			options.signal,
		)
		secondaryHypRaw = secOut.text
		secondaryNormMer = scoreTtsTranscript(refText, secOut.text, options.sample.language).normMer
	}

	return {
		sttModelUsed: route.primaryModel,
		hypRaw: primaryOut.text,
		...primaryScored,
		words,
		sttAmbiguous: isDualSttAmbiguous(primaryScored.normMer, secondaryNormMer),
		secondaryModelUsed: route.secondaryModel,
		secondaryHypRaw,
		secondaryNormMer,
	}
}

export { NORMALIZER_VERSION }
