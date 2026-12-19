import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'

import type { TtsHumanRatingRecord, TtsSampleScoreRecord } from '@speedo/shared'

import {
	aggregateTtsRunSlices,
	analyzeTtsAudio,
	buildPcm16Wav,
	computeHfNoiseRatio,
	computeSpectralCentroidHz,
	estimatePitchYin,
	extractMfcc13,
	fftRadix2,
	measureLoudnessBs1770,
	parseNativeRiffWav,
} from '../../src/index.ts'

function makePrng(seed = 123456): () => number {
	let state = seed >>> 0
	return () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0
		return (state / 0xffffffff) * 2 - 1
	}
}

function synthSpeechLikeTone(
	samples: Float32Array,
	sampleRate: number,
	startSec: number,
	endSec: number,
	f0Hz: number,
	amp: number,
	brightBoost = 0,
): void {
	const s0 = Math.max(0, Math.floor(startSec * sampleRate))
	const s1 = Math.min(samples.length, Math.floor(endSec * sampleRate))
	for (let i = s0; i < s1; i++) {
		const t = i / sampleRate
		const env =
			Math.min(1, (i - s0) / Math.max(1, sampleRate * 0.01)) *
			Math.min(1, (s1 - i) / Math.max(1, sampleRate * 0.01))
		const carrier =
			0.55 * Math.sin(2 * Math.PI * f0Hz * t) +
			0.3 * Math.sin(2 * Math.PI * f0Hz * 2 * t) +
			(0.15 + brightBoost * 0.3) * Math.sin(2 * Math.PI * f0Hz * 4 * t) +
			brightBoost * 0.35 * Math.sin(2 * Math.PI * f0Hz * 7 * t)
		samples[i] = (samples[i] ?? 0) + amp * env * carrier
	}
}

function addWhiteNoise(
	samples: Float32Array,
	startSec: number,
	endSec: number,
	sampleRate: number,
	rmsDb: number,
	rand: () => number,
): void {
	const rms = 10 ** (rmsDb / 20)
	const scale = rms * Math.sqrt(3)
	const s0 = Math.max(0, Math.floor(startSec * sampleRate))
	const s1 = Math.min(samples.length, Math.floor(endSec * sampleRate))
	for (let i = s0; i < s1; i++) {
		samples[i] = (samples[i] ?? 0) + rand() * scale
	}
}

function buildCustomWavHeader(params: {
	formatTag: number
	subFormatTag?: number
	channels: number
	sampleRate: number
	bitsPerSample: number
	dataBytes: Uint8Array
	withJunkChunk?: boolean
}): Uint8Array {
	const fmtSize = params.formatTag === 0xfffe ? 40 : 16
	const junkSize = params.withJunkChunk ? 11 : 0 // odd size tests RIFF pad byte
	const junkBlock = params.withJunkChunk ? 8 + junkSize + 1 : 0
	const total = 12 + (8 + fmtSize) + junkBlock + (8 + params.dataBytes.byteLength)
	const out = new Uint8Array(total)
	const view = new DataView(out.buffer)
	const ascii = (off: number, str: string) => {
		for (let i = 0; i < str.length; i++) out[off + i] = str.charCodeAt(i)
	}
	ascii(0, 'RIFF')
	view.setUint32(4, total - 8, true)
	ascii(8, 'WAVE')
	let pos = 12
	if (params.withJunkChunk) {
		ascii(pos, 'JUNK')
		view.setUint32(pos + 4, junkSize, true)
		pos += junkBlock
	}
	ascii(pos, 'fmt ')
	view.setUint32(pos + 4, fmtSize, true)
	view.setUint16(pos + 8, params.formatTag, true)
	view.setUint16(pos + 10, params.channels, true)
	view.setUint32(pos + 12, params.sampleRate, true)
	const blockAlign = params.channels * (params.bitsPerSample / 8)
	view.setUint32(pos + 16, params.sampleRate * blockAlign, true)
	view.setUint16(pos + 20, blockAlign, true)
	view.setUint16(pos + 22, params.bitsPerSample, true)
	if (params.formatTag === 0xfffe) {
		view.setUint16(pos + 24, 22, true)
		view.setUint16(pos + 26, params.bitsPerSample, true)
		view.setUint16(pos + 32, params.subFormatTag ?? 1, true)
	}
	pos += 8 + fmtSize
	ascii(pos, 'data')
	view.setUint32(pos + 4, params.dataBytes.byteLength, true)
	out.set(params.dataBytes, pos + 8)
	return out
}

function mkBaseScore(
	runId: string,
	sampleId: string,
	repeatIndex: number,
	lufsIntegrated: number,
	flags: TtsSampleScoreRecord['defectFlags'] = [],
): TtsSampleScoreRecord {
	return {
		runId,
		sampleId,
		repeatIndex,
		callStatus: 'ok',
		errorMessage: null,
		audioRelPath: `audio/${sampleId}__r${repeatIndex}.wav`,
		sampleRate: 44100,
		audioDurationMs: 3000,
		wallElapsedMs: 300,
		ttfaMs: 120 + repeatIndex * 20,
		rtf: 0.1,
		engineDecodeMs: 250,
		lufsIntegrated,
		truePeakDbtp: -1.5,
		intraClipLufsRangeLu: 1.5,
		noiseFloorDbfs: -60,
		speechRmsDbfs: -18,
		snrDb: 42,
		hfNoiseRatio: 0.04,
		leadingSilenceMs: 50,
		trailingSilenceMs: 100,
		silenceRatio: 0.05,
		maxInternalPauseMs: 200,
		abnormalPauseCount: flags.includes('abnormal_pause') ? 1 : 0,
		timbreShiftCount: flags.includes('timbre_shift') ? 1 : 0,
		maxTimbreJump: 0.05,
		maxPitchJumpSt: 0.8,
		envFloorJumpDb: 1.0,
		dnsmosSig: 4.1,
		dnsmosBak: 4.2,
		dnsmosOvrl: 4.0,
		utmosScore: 4.15,
		speakerSimRef: 0.88,
		speakerSimIntraMin: 0.82,
		spuriousSpeakerCount: 0,
		detectedSpeakerCount: 1,
		anomalySpans: [],
		defectFlags: flags,
		sttModelUsed: 'qwen3-asr-1.7b',
		sttHypRaw: 'ok',
		sttHypNormalized: 'ok',
		sttNormMer: 0.02,
		sttFmtMer: 0.03,
		sttAlignment: null,
		sttSemanticSeverity: 'none',
		sttAmbiguous: false,
		audioJudgeBackend: 'kiwy',
		audioJudgeModel: 'qwen-audio-3.1-jev-4bit',
		audioJudgeOverall: 4.4,
		audioJudgeConsistency: 4.6,
		audioJudge: null,
	}
}

describe('Native WAV Parser & ITU-R BS.1770-4 Loudness', () => {
	test('parses PCM16, PCM24, Float32, WAVEFORMATEXTENSIBLE, JUNK chunks, and guards malformed headers', () => {
		const fs = 44100
		const left = new Float32Array(fs / 10)
		const right = new Float32Array(fs / 10)
		for (let i = 0; i < left.length; i++) {
			left[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / fs)
			right[i] = -0.5 * Math.sin((2 * Math.PI * 440 * i) / fs)
		}
		const stereoWav = buildPcm16Wav([left, right], fs)
		const parsedStereo = parseNativeRiffWav(stereoWav)
		expect(parsedStereo.sampleRate).toBe(44100)
		expect(parsedStereo.channels).toBe(2)
		expect(Math.round(parsedStereo.durationMs)).toBe(100)

		// 24-bit PCM mono with odd-length JUNK chunk
		const pcm24 = new Uint8Array(300 * 3)
		for (let i = 0; i < 300; i++) {
			const val = i % 2 === 0 ? 0x100000 : -0x100000
			pcm24[i * 3] = val & 0xff
			pcm24[i * 3 + 1] = (val >> 8) & 0xff
			pcm24[i * 3 + 2] = (val >> 16) & 0xff
		}
		const wav24 = buildCustomWavHeader({
			formatTag: 1,
			channels: 1,
			sampleRate: 48000,
			bitsPerSample: 24,
			dataBytes: pcm24,
			withJunkChunk: true,
		})
		const parsed24 = parseNativeRiffWav(wav24)
		expect(parsed24.bitsPerSample).toBe(24)
		expect(parsed24.sampleRate).toBe(48000)

		// Float32 WAVEFORMATEXTENSIBLE
		const floatBytes = new Uint8Array(160 * 4)
		new Float32Array(floatBytes.buffer).fill(0.25)
		const wavF32 = buildCustomWavHeader({
			formatTag: 0xfffe,
			subFormatTag: 3,
			channels: 1,
			sampleRate: 24000,
			bitsPerSample: 32,
			dataBytes: floatBytes,
		})
		const parsedF32 = parseNativeRiffWav(wavF32)
		expect(parsedF32.bitsPerSample).toBe(32)
		expect(parsedF32.mono[10]).toBeCloseTo(0.25, 4)

		expect(() => parseNativeRiffWav(new Uint8Array(10))).toThrow(/too small/)
		const badMagic = new Uint8Array(44)
		expect(() => parseNativeRiffWav(badMagic)).toThrow(/Invalid RIFF/)
		const unsupportedFmt = buildCustomWavHeader({
			formatTag: 6,
			channels: 1,
			sampleRate: 16000,
			bitsPerSample: 8,
			dataBytes: new Uint8Array(8),
		})
		expect(() => parseNativeRiffWav(unsupportedFmt)).toThrow(/Unsupported WAV format/)
		expect(() => buildPcm16Wav([], 0)).toThrow(/Invalid channelData/)
	})

	test('matches ffmpeg ebur128 reference within ±0.1 LU across 16k, 22.05k, 24k, 44.1k, and 48kHz (mono + stereo)', () => {
		const ffmpegBin = Bun.which('ffmpeg')
		const measureWithFfmpeg = (wav: Uint8Array): number | null => {
			if (!ffmpegBin) return null
			const res = spawnSync(
				ffmpegBin,
				[
					'-hide_banner',
					'-f',
					'wav',
					'-i',
					'pipe:0',
					'-af',
					'ebur128=peak=true',
					'-f',
					'null',
					'-',
				],
				{ input: Buffer.from(wav) },
			)
			expect(res.status).toBe(0)
			const stderr = res.stderr.toString()
			const sumIdx = stderr.indexOf('Summary:')
			expect(sumIdx).toBeGreaterThan(-1)
			const match = stderr.slice(sumIdx).match(/I:\s+(-?\d+\.\d+)\s+LUFS/)
			const ffLufs = Number(match?.[1])
			expect(Number.isFinite(ffLufs)).toBe(true)
			return ffLufs
		}

		// Golden values captured from `ffmpeg -af ebur128=peak=true` for these deterministic waveforms;
		// when ffmpeg is installed on PATH, live cross-validation runs alongside the reference check.
		const monoCases: ReadonlyArray<{ sampleRate: number; expectedEbur128Lufs: number }> = [
			{ sampleRate: 16000, expectedEbur128Lufs: -19.3 },
			{ sampleRate: 22050, expectedEbur128Lufs: -19.3 },
			{ sampleRate: 24000, expectedEbur128Lufs: -19.3 },
			{ sampleRate: 44100, expectedEbur128Lufs: -19.4 },
			{ sampleRate: 48000, expectedEbur128Lufs: -19.4 },
		]

		for (const { sampleRate, expectedEbur128Lufs } of monoCases) {
			const frames = sampleRate * 4
			const mono = new Float32Array(frames)
			synthSpeechLikeTone(mono, sampleRate, 0.2, 2.0, 180, 0.35, 0.2)
			synthSpeechLikeTone(mono, sampleRate, 2.2, 3.8, 220, 0.12, 0.1)
			const wav = buildPcm16Wav(mono, sampleRate)

			const parsed = parseNativeRiffWav(wav)
			const measured = measureLoudnessBs1770(parsed.channelData, parsed.sampleRate)
			expect(measured.lufsIntegrated).not.toBeNull()
			expect(Math.abs((measured.lufsIntegrated ?? 0) - expectedEbur128Lufs)).toBeLessThanOrEqual(
				0.1,
			)
			expect(measured.intraClipLufsRangeLu).not.toBeNull()
			expect(measured.truePeakDbtp).toBeLessThan(-1)

			const liveFfLufs = measureWithFfmpeg(wav)
			if (liveFfLufs !== null) {
				expect(Math.abs((measured.lufsIntegrated ?? 0) - liveFfLufs)).toBeLessThanOrEqual(0.1)
			}
		}

		// Stereo check at 44.1 kHz
		const ch0 = new Float32Array(44100 * 3)
		const ch1 = new Float32Array(44100 * 3)
		synthSpeechLikeTone(ch0, 44100, 0.1, 2.9, 190, 0.25, 0)
		synthSpeechLikeTone(ch1, 44100, 0.1, 2.9, 190, 0.2, 0)
		const stWav = buildPcm16Wav([ch0, ch1], 44100)
		const stMeasured = measureLoudnessBs1770([ch0, ch1], 44100)
		expect(Math.abs((stMeasured.lufsIntegrated ?? 0) - -17.7)).toBeLessThanOrEqual(0.1)
		const stLiveFf = measureWithFfmpeg(stWav)
		if (stLiveFf !== null) {
			expect(Math.abs((stMeasured.lufsIntegrated ?? 0) - stLiveFf)).toBeLessThanOrEqual(0.1)
		}

		// BS.1770-4 linearity & channel-summing invariants: -6 dB gain -> -6.0 LU; identical stereo -> +3.01 LU
		const refSine = new Float32Array(48000 * 2)
		const halfSine = new Float32Array(48000 * 2)
		for (let i = 0; i < refSine.length; i++) {
			const s = 0.2 * Math.sin((2 * Math.PI * 997 * i) / 48000)
			refSine[i] = s
			halfSine[i] = s * 0.5
		}
		const monoRefLufs = measureLoudnessBs1770([refSine], 48000).lufsIntegrated ?? 0
		const halfRefLufs = measureLoudnessBs1770([halfSine], 48000).lufsIntegrated ?? 0
		const stereoRefLufs = measureLoudnessBs1770([refSine, refSine], 48000).lufsIntegrated ?? 0
		expect(monoRefLufs - halfRefLufs).toBeCloseTo(20 * Math.log10(2), 2)
		expect(stereoRefLufs - monoRefLufs).toBeCloseTo(10 * Math.log10(2), 2)

		// Short <400ms clip & silent clip edge cases
		const shortClip = new Float32Array(400)
		synthSpeechLikeTone(shortClip, 16000, 0, 0.025, 220, 0.5, 0)
		expect(measureLoudnessBs1770([shortClip], 16000).lufsIntegrated).not.toBeNull()
		expect(measureLoudnessBs1770([new Float32Array(8000)], 16000)).toEqual({
			lufsIntegrated: null,
			truePeakDbtp: null,
			intraClipLufsRangeLu: null,
		})
	})
})

describe('Podcast Acoustic Diagnostics (All 4 Defect Modes) & Spectral Primitives', () => {
	test('computes FFT, 13-dim MFCC, YIN F0, HF noise ratio, and spectral centroid cleanly', () => {
		const fs = 16000
		const frame = new Float32Array(512)
		for (let i = 0; i < frame.length; i++) {
			frame[i] = 0.5 * Math.sin((2 * Math.PI * 196 * i) / fs)
		}
		const mfcc = extractMfcc13(frame, fs)
		expect(mfcc).toHaveLength(13)
		const yin = estimatePitchYin(frame, fs)
		expect(yin.f0Hz).not.toBeNull()
		expect(Math.abs((yin.f0Hz ?? 0) - 196)).toBeLessThan(3)
		expect(yin.periodicity).toBeGreaterThan(0.8)
		expect(computeHfNoiseRatio(frame, fs, 4000)).toBeLessThan(0.05)
		expect(computeSpectralCentroidHz(frame, fs)).toBeGreaterThan(150)

		expect(() => fftRadix2(new Float64Array(6), new Float64Array(6))).toThrow(/power of 2/)
		expect(estimatePitchYin(new Float32Array(64), fs).f0Hz).toBeNull()
	})

	test('passes clean speech and detects noisy floor even with digital zero edge padding', () => {
		const fs = 24000
		const clean = new Float32Array(fs * 2.5)
		synthSpeechLikeTone(clean, fs, 0.12, 1.0, 145, 0.35, 0)
		synthSpeechLikeTone(clean, fs, 1.25, 2.35, 150, 0.35, 0)
		const cleanRes = analyzeTtsAudio(buildPcm16Wav(clean, fs))
		expect(cleanRes.defectFlags).toEqual([])
		expect(cleanRes.leadingSilenceMs).toBeLessThanOrEqual(160)
		expect(cleanRes.trailingSilenceMs).toBeLessThanOrEqual(200)

		// Silent clip returns clean null SNR/speech without throwing
		const silentClip = analyzeTtsAudio(buildPcm16Wav(new Float32Array(fs), fs))
		expect(silentClip.speechRmsDbfs).toBeNull()
		expect(silentClip.snrDb).toBeNull()
		expect(silentClip.silenceRatio).toBe(1)

		// Inject -35 dBFS hiss inside [0.4, 2.1] while keeping [0, 0.4] and [2.1, 2.5] digital zero!
		const rand = makePrng(42)
		const noisy = new Float32Array(fs * 2.5)
		synthSpeechLikeTone(noisy, fs, 0.45, 1.1, 145, 0.35, 0)
		synthSpeechLikeTone(noisy, fs, 1.4, 2.05, 148, 0.35, 0)
		addWhiteNoise(noisy, 0.45, 2.05, fs, -35, rand)
		const noisyRes = analyzeTtsAudio(buildPcm16Wav(noisy, fs))
		expect(noisyRes.defectFlags).toContain('noisy_floor')
		expect(noisyRes.noiseFloorDbfs).toBeGreaterThan(-40)
		expect(noisyRes.hfNoiseRatio).toBeGreaterThan(0.2)
	})

	test('detects excessive edge silence, eos_hang, and clipping precisely', () => {
		const fs = 16000
		const clipSamples = new Float32Array(fs * 4)
		synthSpeechLikeTone(clipSamples, fs, 0.7, 1.8, 150, 1.4, 0) // 700ms leading, 2200ms trailing (>2000ms eos_hang), > -0.3 dBTP clip
		const res = analyzeTtsAudio(buildPcm16Wav(clipSamples, fs))
		expect(res.defectFlags).toContain('excessive_edge_silence')
		expect(res.defectFlags).toContain('eos_hang')
		expect(res.defectFlags).toContain('clipping')
		expect(Math.abs(res.leadingSilenceMs - 700)).toBeLessThanOrEqual(40)
		expect(Math.abs(res.trailingSilenceMs - 2200)).toBeLessThanOrEqual(40)
	})

	test('distinguishes expected punctuation pauses from mid-clause abnormal pauses within <= 100ms', () => {
		const fs = 16000
		const audio = new Float32Array(fs * 4.5)
		// word0 "Hello" [0.1, 0.45], sentence gap 1000ms (allowed <=1200ms),
		// word1 "world" [1.45, 1.9], mid-clause gap 850ms (>600ms FLAG!), word2 "now" [2.75, 3.8]
		synthSpeechLikeTone(audio, fs, 0.1, 0.45, 150, 0.35, 0)
		synthSpeechLikeTone(audio, fs, 1.45, 1.9, 150, 0.35, 0)
		synthSpeechLikeTone(audio, fs, 2.75, 3.8, 150, 0.35, 0)
		const wav = buildPcm16Wav(audio, fs)

		const alignedRes = analyzeTtsAudio(wav, {
			text: 'Hello. world now',
			wordTimings: [
				{ unit: 'Hello', startMs: 100, endMs: 450 },
				{ unit: 'world', startMs: 1450, endMs: 1900 },
				{ unit: 'now', startMs: 2750, endMs: 3800 },
			],
		})
		expect(alignedRes.defectFlags).toContain('abnormal_pause')
		expect(alignedRes.abnormalPauseCount).toBe(1)
		const pauseSpan = alignedRes.anomalySpans.find((s) => s.kind === 'abnormal_pause')
		expect(pauseSpan).toBeDefined()
		expect(Math.abs((pauseSpan?.startMs ?? 0) - 1900)).toBeLessThanOrEqual(100)
		expect(pauseSpan?.surroundingText).toContain('world')

		// Without alignment: 1000ms gap triggers pure-DSP single-sentence >900ms threshold
		const fallbackRes = analyzeTtsAudio(wav, { isMultiParagraph: false })
		expect(fallbackRes.defectFlags).toContain('abnormal_pause')
		expect(fallbackRes.abnormalPauseCount).toBe(1)
	})

	test('detects mid-utterance timbre shift and recording environment jump within <= 100ms', () => {
		const fs = 24000
		// 4.5s clip: male-like F0 115Hz warm [0.1..2.0], abrupt female-like F0 255Hz bright [2.0..4.3]
		const timbreBuf = new Float32Array(fs * 4.5)
		synthSpeechLikeTone(timbreBuf, fs, 0.1, 2.0, 115, 0.3, 0)
		synthSpeechLikeTone(timbreBuf, fs, 2.0, 4.3, 255, 0.3, 0.9)
		const timbreRes = analyzeTtsAudio(buildPcm16Wav(timbreBuf, fs))
		expect(timbreRes.defectFlags).toContain('timbre_shift')
		expect(timbreRes.maxPitchJumpSt).toBeGreaterThan(10)
		const tSpan = timbreRes.anomalySpans.find((s) => s.kind === 'timbre_shift')
		expect(tSpan).toBeDefined()
		expect(Math.abs((tSpan?.startMs ?? 0) - 2000)).toBeLessThanOrEqual(100)

		// Environment jump: pause 1 at [0.8..1.2] has -60 dBFS floor; pause 2 at [2.0..2.4] has -42 dBFS floor
		const rand = makePrng(99)
		const envBuf = new Float32Array(fs * 3.5)
		synthSpeechLikeTone(envBuf, fs, 0.1, 0.8, 160, 0.35, 0)
		addWhiteNoise(envBuf, 0.1, 1.9, fs, -60, rand)
		synthSpeechLikeTone(envBuf, fs, 1.2, 2.0, 160, 0.35, 0)
		addWhiteNoise(envBuf, 1.95, 3.4, fs, -42, rand)
		synthSpeechLikeTone(envBuf, fs, 2.4, 3.3, 160, 0.35, 0)
		const envRes = analyzeTtsAudio(buildPcm16Wav(envBuf, fs))
		expect(envRes.defectFlags).toContain('env_shift')
		expect(envRes.envFloorJumpDb).toBeGreaterThan(8)
		const eSpan = envRes.anomalySpans.find((s) => s.kind === 'env_shift')
		expect(eSpan).toBeDefined()
		expect(Math.abs((eSpan?.startMs ?? 0) - 2000)).toBeLessThanOrEqual(100)
	})

	test('aggregates run-level LUFS spread, repeat jitter, and human MOS accurately', () => {
		const scores: TtsSampleScoreRecord[] = [
			mkBaseScore('r1', 's1', 0, -14.0, ['noisy_floor']),
			mkBaseScore('r1', 's1', 1, -21.0, []),
			mkBaseScore('r1', 's2', 0, -16.0, ['abnormal_pause']),
		]
		const ratings: TtsHumanRatingRecord[] = [
			{
				runId: 'r1',
				sampleId: 's1',
				repeatIndex: 0,
				score05: 3.5,
				defectTags: ['noisy_floor'],
				note: null,
				ratedAt: '2026-12-15T00:00:00Z',
			},
			{
				runId: 'r1',
				sampleId: 's2',
				repeatIndex: 0,
				score05: 4.5,
				defectTags: [],
				note: null,
				ratedAt: '2026-12-15T00:00:00Z',
			},
		]
		const summary = aggregateTtsRunSlices(
			'r1',
			scores,
			(id) => (id === 's1' ? ['slice:longform'] : ['slice:short']),
			ratings,
		)
		expect(summary.repeatLufsSpreadLu).toBeCloseTo(7.0, 3)
		expect(summary.loudnessInconsistent).toBe(true)
		const all = summary.slices.find((s) => s.sliceKey === 'ALL')
		expect(all?.lufsSpreadLu).toBeCloseTo(7.0, 3)
		expect(all?.humanMosMean).toBeCloseTo(4.0, 3)
		expect(all?.humanRatedCount).toBe(2)
		expect(all?.noisyFloorRate).toBeCloseTo(1 / 3, 3)
		expect(all?.abnormalPauseRate).toBeCloseTo(1 / 3, 3)
	})
})
