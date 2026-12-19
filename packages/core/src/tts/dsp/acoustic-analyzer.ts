import type {
	TtsAcousticMetrics,
	TtsAnomalySpan,
	TtsDefectFlag,
	WordAlignment,
} from '@speedo/shared'

import { parseNativeRiffWav } from '../../audio/wav.ts'
import { quantile } from '../../scoring/stream-analyzer.ts'
import { measureLoudnessBs1770 } from './loudness.ts'
import {
	computeHfNoiseRatio,
	computeSpectralCentroidHz,
	estimatePitchYin,
	extractMfcc13,
} from './spectral.ts'

export interface AnalyzeTtsAudioOptions {
	text?: string
	wordTimings?: readonly WordAlignment[]
	isMultiParagraph?: boolean
}

interface InternalPauseSpan {
	startMs: number
	endMs: number
	durationMs: number
}

interface VoicedWindowFeature {
	startMs: number
	endMs: number
	mfcc: number[]
	f0St: number | null
	centroidHz: number
	seamPause?: InternalPauseSpan
}

const DIGITAL_ZERO_DBFS = -90

function frameRmsDbfs(mono: Float32Array, start: number, len: number): number {
	let sum = 0
	const end = Math.min(mono.length, start + len)
	const count = Math.max(1, end - start)
	for (let i = start; i < end; i++) {
		const v = mono[i] ?? 0
		sum += v * v
	}
	const rms = Math.sqrt(sum / count)
	return rms > 1e-10 ? 20 * Math.log10(rms) : -200
}

function collectFrameRms(mono: Float32Array, winSamples: number, hopSamples: number): number[] {
	const out: number[] = []
	for (let s = 0; s + winSamples <= mono.length; s += hopSamples) {
		out.push(frameRmsDbfs(mono, s, winSamples))
	}
	if (out.length === 0 && mono.length > 0) {
		out.push(frameRmsDbfs(mono, 0, mono.length))
	}
	return out
}

function findEdgeActiveBounds(
	framesDb: readonly number[],
	threshDb: number,
	minRun = 3,
): { firstIdx: number; lastIdx: number } | null {
	let firstIdx = -1
	let streak = 0
	for (let i = 0; i < framesDb.length; i++) {
		if ((framesDb[i] ?? -200) > threshDb) {
			streak++
			if (streak >= minRun) {
				firstIdx = i - minRun + 1
				break
			}
		} else {
			streak = 0
		}
	}
	if (firstIdx < 0) return null

	let lastIdx = -1
	streak = 0
	for (let i = framesDb.length - 1; i >= 0; i--) {
		if ((framesDb[i] ?? -200) > threshDb) {
			streak++
			if (streak >= minRun) {
				lastIdx = i + minRun - 1
				break
			}
		} else {
			streak = 0
		}
	}
	return { firstIdx, lastIdx: Math.max(firstIdx, lastIdx) }
}

function cosineDistance(a: readonly number[], b: readonly number[]): number {
	let dot = 0
	let na = 0
	let nb = 0
	for (let i = 0; i < a.length; i++) {
		const va = a[i] ?? 0
		const vb = b[i] ?? 0
		dot += va * vb
		na += va * va
		nb += vb * vb
	}
	const denom = Math.sqrt(na) * Math.sqrt(nb)
	return denom > 1e-12 ? Math.max(0, 1 - dot / denom) : 0
}

function extractWindowFeature(
	mono: Float32Array,
	sampleRate: number,
	startMs: number,
	endMs: number,
	threshDb: number,
	seamPause?: InternalPauseSpan,
): VoicedWindowFeature | null {
	const startSample = Math.max(0, Math.floor((startMs / 1000) * sampleRate))
	const endSample = Math.min(mono.length, Math.floor((endMs / 1000) * sampleRate))
	const subWin = Math.max(32, Math.round(sampleRate * 0.04))
	const subHop = Math.max(16, Math.round(sampleRate * 0.02))
	if (endSample - startSample < subWin) return null

	const mfccAcc = new Array<number>(13).fill(0)
	const f0Values: number[] = []
	const centroids: number[] = []
	let activeCount = 0
	let totalCount = 0

	for (let s = startSample; s + subWin <= endSample; s += subHop) {
		totalCount++
		if (frameRmsDbfs(mono, s, subWin) <= threshDb) continue
		activeCount++
		const frame = mono.subarray(s, s + subWin)
		const m = extractMfcc13(frame, sampleRate)
		for (let k = 0; k < 13; k++) {
			mfccAcc[k] = (mfccAcc[k] ?? 0) + (m[k] ?? 0)
		}
		centroids.push(computeSpectralCentroidHz(frame, sampleRate))
		const yin = estimatePitchYin(frame, sampleRate)
		if (yin.f0Hz !== null) {
			f0Values.push(12 * Math.log2(yin.f0Hz / 55))
		}
	}

	if (activeCount < 3 || activeCount / Math.max(1, totalCount) < 0.3) return null
	const mfcc = mfccAcc.map((v) => v / activeCount)
	const f0St = quantile(f0Values, 0.5)
	const centroidHz = quantile(centroids, 0.5) ?? 0
	return { startMs, endMs, mfcc, f0St, centroidHz, seamPause }
}

function refineShiftTimestampMs(
	mono: Float32Array,
	sampleRate: number,
	prevWin: VoicedWindowFeature,
	currWin: VoicedWindowFeature,
	threshDb: number,
): number {
	const scanStartMs = prevWin.startMs + 200
	const scanEndMs = currWin.endMs - 200
	if (scanEndMs <= scanStartMs + 100) {
		return Math.round((prevWin.endMs + currWin.startMs) / 2)
	}
	const stepMs = 25
	const winMs = 40
	const subSamples = Math.max(32, Math.round((winMs / 1000) * sampleRate))
	const frameFeats: Array<{ tMs: number; mfcc: number[]; f0St: number | null }> = []

	for (let t = scanStartMs; t <= scanEndMs; t += stepMs) {
		const s0 = Math.floor((t / 1000) * sampleRate)
		if (s0 < 0 || s0 + subSamples > mono.length) continue
		if (frameRmsDbfs(mono, s0, subSamples) <= threshDb) continue
		const sub = mono.subarray(s0, s0 + subSamples)
		const yin = estimatePitchYin(sub, sampleRate)
		frameFeats.push({
			tMs: t + winMs / 2,
			mfcc: extractMfcc13(sub, sampleRate),
			f0St: yin.f0Hz !== null ? 12 * Math.log2(yin.f0Hz / 55) : null,
		})
	}
	if (frameFeats.length < 4) {
		return Math.round((prevWin.endMs + currWin.startMs) / 2)
	}

	let bestSplitT = frameFeats[Math.floor(frameFeats.length / 2)]?.tMs ?? prevWin.endMs
	let bestScore = -1
	for (let split = 2; split <= frameFeats.length - 2; split++) {
		const leftMfcc = new Array<number>(13).fill(0)
		const rightMfcc = new Array<number>(13).fill(0)
		const leftF0: number[] = []
		const rightF0: number[] = []
		for (let i = 0; i < frameFeats.length; i++) {
			const f = frameFeats[i]
			if (!f) continue
			if (i < split) {
				for (let k = 0; k < 13; k++) leftMfcc[k] = (leftMfcc[k] ?? 0) + (f.mfcc[k] ?? 0)
				if (f.f0St !== null) leftF0.push(f.f0St)
			} else {
				for (let k = 0; k < 13; k++) rightMfcc[k] = (rightMfcc[k] ?? 0) + (f.mfcc[k] ?? 0)
				if (f.f0St !== null) rightF0.push(f.f0St)
			}
		}
		for (let k = 0; k < 13; k++) {
			leftMfcc[k] = (leftMfcc[k] ?? 0) / split
			rightMfcc[k] = (rightMfcc[k] ?? 0) / (frameFeats.length - split)
		}
		const dist = cosineDistance(leftMfcc, rightMfcc)
		const lf = quantile(leftF0, 0.5)
		const rf = quantile(rightF0, 0.5)
		const f0Diff = lf !== null && rf !== null ? Math.abs(rf - lf) / 12 : 0
		const score = dist + f0Diff
		if (score > bestScore) {
			bestScore = score
			bestSplitT = frameFeats[split]?.tMs ?? bestSplitT
		}
	}
	return Math.round(bestSplitT)
}

function classifyPauseLimitMs(
	pause: InternalPauseSpan,
	options?: AnalyzeTtsAudioOptions,
): { limitMs: number; surroundingText?: string } {
	const words = options?.wordTimings
	const text = options?.text
	if (!words || words.length === 0 || !text) {
		return {
			limitMs: options?.isMultiParagraph || text?.includes('\n') ? 1500 : 900,
		}
	}

	let prevWordIdx = -1
	for (let i = 0; i < words.length; i++) {
		const w = words[i]
		if (w && w.startMs <= pause.startMs + 40) {
			prevWordIdx = i
		}
	}
	if (prevWordIdx < 0) {
		return { limitMs: 600 }
	}

	let cursor = 0
	let afterPrevIdx = 0
	const lowerText = text.toLowerCase()
	for (let i = 0; i <= prevWordIdx; i++) {
		const unit = (words[i]?.unit ?? '').trim()
		if (!unit) continue
		const found = lowerText.indexOf(unit.toLowerCase(), cursor)
		if (found >= 0) {
			cursor = found + unit.length
			if (i === prevWordIdx) afterPrevIdx = cursor
		}
	}

	const nextUnit = (words[prevWordIdx + 1]?.unit ?? '').trim()
	let gapSlice: string
	if (nextUnit) {
		const nextIdx = lowerText.indexOf(nextUnit.toLowerCase(), afterPrevIdx)
		gapSlice =
			nextIdx >= afterPrevIdx
				? text.slice(afterPrevIdx, nextIdx)
				: text.slice(afterPrevIdx, afterPrevIdx + 8)
	} else {
		gapSlice = text.slice(afterPrevIdx, afterPrevIdx + 8)
	}

	const ctxStart = Math.max(0, afterPrevIdx - 16)
	const ctxEnd = Math.min(text.length, afterPrevIdx + 20)
	const surroundingText = text.slice(ctxStart, ctxEnd).replace(/\s+/g, ' ').trim()

	if (gapSlice.includes('\n')) return { limitMs: 1800, surroundingText }
	if (/[.。?？!！]/.test(gapSlice)) return { limitMs: 1200, surroundingText }
	return { limitMs: 600, surroundingText }
}

export function analyzeTtsAudio(
	wavBuffer: Uint8Array,
	options?: AnalyzeTtsAudioOptions,
): TtsAcousticMetrics {
	const wav = parseNativeRiffWav(wavBuffer)
	const { sampleRate, channels, durationMs, channelData, mono } = wav
	const loudness = measureLoudnessBs1770(channelData, sampleRate)
	const anomalySpans: TtsAnomalySpan[] = []
	const defectFlags = new Set<TtsDefectFlag>()

	if (loudness.truePeakDbtp !== null && loudness.truePeakDbtp > -0.3) {
		defectFlags.add('clipping')
		anomalySpans.push({
			startMs: 0,
			endMs: Math.round(durationMs),
			durationMs: Math.round(durationMs),
			kind: 'clipping',
			severity: 'flag',
			value: Number(loudness.truePeakDbtp.toFixed(2)),
			detail: `True peak ${loudness.truePeakDbtp.toFixed(2)} dBTP > -0.3 dBTP`,
		})
	}

	const frame10 = Math.max(1, Math.round(sampleRate * 0.01))
	const rms10 = collectFrameRms(mono, frame10, frame10)
	const nonZero10 = rms10.filter((v) => v > DIGITAL_ZERO_DBFS)
	const roughFloorP10 = quantile(nonZero10, 0.1) ?? -90
	const roughSpeechP75 = quantile(nonZero10, 0.75) ?? -24
	const dynamicRangeDb = roughSpeechP75 - roughFloorP10
	const adaptiveFloor =
		dynamicRangeDb >= 8
			? Math.max(-45, roughFloorP10 + 12, roughSpeechP75 - 18)
			: Math.max(-45, roughFloorP10 + 12)
	const speechThreshDbfs = Math.min(roughSpeechP75 - 8, adaptiveFloor)

	const bounds = findEdgeActiveBounds(rms10, speechThreshDbfs, 3)
	if (!bounds) {
		return {
			sampleRate,
			channels,
			durationMs: Math.round(durationMs),
			lufsIntegrated: loudness.lufsIntegrated,
			truePeakDbtp: loudness.truePeakDbtp,
			intraClipLufsRangeLu: loudness.intraClipLufsRangeLu,
			noiseFloorDbfs: roughFloorP10,
			speechRmsDbfs: null,
			snrDb: null,
			hfNoiseRatio: null,
			leadingSilenceMs: Math.round(durationMs),
			trailingSilenceMs: 0,
			silenceRatio: 1,
			maxInternalPauseMs: 0,
			abnormalPauseCount: 0,
			timbreShiftCount: 0,
			maxTimbreJump: null,
			maxPitchJumpSt: null,
			envFloorJumpDb: null,
			anomalySpans,
			defectFlags: [...defectFlags],
		}
	}

	const leadingSilenceMs = Math.round(bounds.firstIdx * 10)
	const activeEndMs = Math.min(durationMs, Math.round((bounds.lastIdx + 1) * 10))
	const trailingSilenceMs = Math.max(0, Math.round(durationMs - activeEndMs))

	if (leadingSilenceMs > 300) {
		const isFlag = leadingSilenceMs > 500
		if (isFlag) defectFlags.add('excessive_edge_silence')
		anomalySpans.push({
			startMs: 0,
			endMs: leadingSilenceMs,
			durationMs: leadingSilenceMs,
			kind: 'leading_silence',
			severity: isFlag ? 'flag' : 'warning',
			value: leadingSilenceMs,
		})
	}
	if (trailingSilenceMs > 600) {
		const isFlag = trailingSilenceMs > 1000
		if (isFlag) defectFlags.add('excessive_edge_silence')
		if (trailingSilenceMs > 2000) defectFlags.add('eos_hang')
		anomalySpans.push({
			startMs: Math.round(durationMs - trailingSilenceMs),
			endMs: Math.round(durationMs),
			durationMs: trailingSilenceMs,
			kind: 'trailing_silence',
			severity: isFlag ? 'flag' : 'warning',
			value: trailingSilenceMs,
		})
	}

	const envStartSample = Math.floor((leadingSilenceMs / 1000) * sampleRate)
	const envEndSample = Math.min(mono.length, Math.ceil((activeEndMs / 1000) * sampleRate))
	const envMono = mono.subarray(envStartSample, envEndSample)
	const win20 = Math.max(2, Math.round(sampleRate * 0.02))
	const hop10 = Math.max(1, Math.round(sampleRate * 0.01))
	const envRms20 = collectFrameRms(envMono, win20, hop10)
	const envNonZero = envRms20.filter((v) => v > DIGITAL_ZERO_DBFS)
	const envActive = envNonZero.filter((v) => v > speechThreshDbfs)
	const speechRmsDbfs = quantile(envActive.length > 0 ? envActive : envNonZero, 0.75)
	const pauseFloorCeiling =
		speechRmsDbfs !== null ? Math.min(speechThreshDbfs, speechRmsDbfs - 14) : speechThreshDbfs
	const envPauseNonZero = envNonZero.filter((v) => v <= pauseFloorCeiling)
	// When all inter-word pauses are pure digital zero (<= -90 dBFS), report -90 dBFS instead of speech syllables
	const noiseFloorDbfs =
		envPauseNonZero.length >= 3
			? (quantile(envPauseNonZero, 0.25) ?? DIGITAL_ZERO_DBFS)
			: envPauseNonZero.length > 0
				? (quantile(envPauseNonZero, 0.5) ?? DIGITAL_ZERO_DBFS)
				: DIGITAL_ZERO_DBFS
	const snrDb = speechRmsDbfs !== null ? speechRmsDbfs - noiseFloorDbfs : null

	const hfValues: number[] = []
	if (speechRmsDbfs !== null) {
		const pauseCeiling = Math.min(speechThreshDbfs, speechRmsDbfs - 14)
		for (let i = 0; i < envRms20.length; i++) {
			const db = envRms20[i] ?? -200
			if (db > DIGITAL_ZERO_DBFS && db < pauseCeiling) {
				const s = i * hop10
				if (s + win20 <= envMono.length) {
					hfValues.push(computeHfNoiseRatio(envMono.subarray(s, s + win20), sampleRate))
				}
			}
		}
	}
	const hfNoiseRatio = quantile(hfValues, 0.5)

	if (noiseFloorDbfs > -40 || (snrDb !== null && snrDb < 22)) {
		defectFlags.add('noisy_floor')
	}

	const silentFrames = rms10.filter((v) => v <= speechThreshDbfs).length
	const silenceRatio = rms10.length > 0 ? silentFrames / rms10.length : 0

	const internalPauses: InternalPauseSpan[] = []
	let pauseStartIdx = -1
	for (let i = bounds.firstIdx; i <= bounds.lastIdx; i++) {
		if ((rms10[i] ?? -200) <= speechThreshDbfs) {
			if (pauseStartIdx < 0) pauseStartIdx = i
		} else if (pauseStartIdx >= 0) {
			const pauseFrames = i - pauseStartIdx
			if (pauseFrames >= 15) {
				internalPauses.push({
					startMs: pauseStartIdx * 10,
					endMs: i * 10,
					durationMs: pauseFrames * 10,
				})
			}
			pauseStartIdx = -1
		}
	}

	let maxInternalPauseMs = 0
	let abnormalPauseCount = 0
	for (const p of internalPauses) {
		if (p.durationMs > maxInternalPauseMs) maxInternalPauseMs = p.durationMs
		const classified = classifyPauseLimitMs(p, options)
		if (p.durationMs > classified.limitMs) {
			abnormalPauseCount++
			defectFlags.add('abnormal_pause')
			anomalySpans.push({
				startMs: p.startMs,
				endMs: p.endMs,
				durationMs: p.durationMs,
				kind: 'abnormal_pause',
				severity: 'flag',
				value: p.durationMs,
				...(classified.surroundingText ? { surroundingText: classified.surroundingText } : {}),
			})
		}
	}

	// Environment noise floor jumps across consecutive internal pauses
	const pauseFloors: Array<{ pause: InternalPauseSpan; floorDb: number }> = []
	for (const p of internalPauses) {
		const s0 = Math.floor(((p.startMs + 20) / 1000) * sampleRate)
		const s1 = Math.min(mono.length, Math.floor(((p.endMs - 20) / 1000) * sampleRate))
		if (s1 - s0 < win20) continue
		const subRms = collectFrameRms(mono.subarray(s0, s1), win20, hop10).filter(
			(v) => v > DIGITAL_ZERO_DBFS,
		)
		const med = quantile(subRms, 0.5)
		if (med !== null) pauseFloors.push({ pause: p, floorDb: med })
	}

	let envFloorJumpDb: number | null = null
	for (let i = 1; i < pauseFloors.length; i++) {
		const prev = pauseFloors[i - 1]
		const curr = pauseFloors[i]
		if (!prev || !curr) continue
		const jump = Math.abs(curr.floorDb - prev.floorDb)
		if (envFloorJumpDb === null || jump > envFloorJumpDb) envFloorJumpDb = jump
		if (jump > 8.0) {
			defectFlags.add('env_shift')
			anomalySpans.push({
				startMs: curr.pause.startMs,
				endMs: curr.pause.endMs,
				durationMs: curr.pause.durationMs,
				kind: 'env_shift',
				severity: 'flag',
				value: Number(jump.toFixed(1)),
				detail: `Pause floor jump ${jump.toFixed(1)} dB`,
			})
		}
	}

	// Layer 1 sliding 1.0s windows (0.5s hop) + pre/post pause seams for timbre shift
	const windows: VoicedWindowFeature[] = []
	for (let t = leadingSilenceMs; t + 1000 <= activeEndMs; t += 500) {
		const feat = extractWindowFeature(mono, sampleRate, t, t + 1000, speechThreshDbfs)
		if (feat) windows.push(feat)
	}

	const adjacentPairs: Array<{ prev: VoicedWindowFeature; curr: VoicedWindowFeature }> = []
	for (let i = 1; i < windows.length; i++) {
		const prev = windows[i - 1]
		const curr = windows[i]
		if (prev && curr) adjacentPairs.push({ prev, curr })
	}
	for (const p of internalPauses) {
		const pre = extractWindowFeature(
			mono,
			sampleRate,
			Math.max(leadingSilenceMs, p.startMs - 800),
			p.startMs,
			speechThreshDbfs,
			p,
		)
		const post = extractWindowFeature(
			mono,
			sampleRate,
			p.endMs,
			Math.min(activeEndMs, p.endMs + 800),
			speechThreshDbfs,
			p,
		)
		if (pre && post) adjacentPairs.push({ prev: pre, curr: post })
	}

	const mfccDists = adjacentPairs.map((pair) => cosineDistance(pair.prev.mfcc, pair.curr.mfcc))
	const meanDist =
		mfccDists.length > 0 ? mfccDists.reduce((a, b) => a + b, 0) / mfccDists.length : 0
	const varDist =
		mfccDists.length > 0
			? mfccDists.reduce((a, d) => a + (d - meanDist) ** 2, 0) / mfccDists.length
			: 0
	const stdDist = Math.max(0.02, Math.sqrt(varDist))

	let maxTimbreJump: number | null = null
	let maxPitchJumpSt: number | null = null
	const rawShiftTimes: Array<{ tMs: number; pitchSt: number; cosDist: number }> = []

	for (let i = 0; i < adjacentPairs.length; i++) {
		const pair = adjacentPairs[i]
		const cosDist = mfccDists[i] ?? 0
		if (!pair) continue
		if (maxTimbreJump === null || cosDist > maxTimbreJump) maxTimbreJump = cosDist
		const zScore = (cosDist - meanDist) / stdDist
		const pitchJumpSt =
			pair.prev.f0St !== null && pair.curr.f0St !== null
				? Math.abs(pair.curr.f0St - pair.prev.f0St)
				: 0
		if (pair.prev.f0St !== null && pair.curr.f0St !== null) {
			if (maxPitchJumpSt === null || pitchJumpSt > maxPitchJumpSt) maxPitchJumpSt = pitchJumpSt
		}

		const mfccTrigger =
			(mfccDists.length >= 4 && zScore > 2.8 && cosDist > 0.25) ||
			(mfccDists.length < 4 && cosDist > 0.3)
		if (mfccTrigger || pitchJumpSt > 4.0) {
			const tMs = pair.curr.seamPause
				? pair.curr.seamPause.endMs
				: refineShiftTimestampMs(mono, sampleRate, pair.prev, pair.curr, speechThreshDbfs)
			rawShiftTimes.push({ tMs, pitchSt: pitchJumpSt, cosDist })
		}
	}

	rawShiftTimes.sort((a, b) => a.tMs - b.tMs)
	let timbreShiftCount = 0
	let lastShiftMs = -1000
	for (const shift of rawShiftTimes) {
		if (shift.tMs - lastShiftMs < 400) continue
		lastShiftMs = shift.tMs
		timbreShiftCount++
		defectFlags.add('timbre_shift')
		anomalySpans.push({
			startMs: shift.tMs,
			endMs: Math.min(Math.round(durationMs), shift.tMs + 100),
			durationMs: 100,
			kind: 'timbre_shift',
			severity: 'flag',
			value: Number((shift.pitchSt > 4 ? shift.pitchSt : shift.cosDist).toFixed(2)),
			detail: `Timbre jump (F0 Δ=${shift.pitchSt.toFixed(1)} st, MFCC cos=${shift.cosDist.toFixed(2)})`,
		})
	}

	anomalySpans.sort((a, b) => a.startMs - b.startMs)

	return {
		sampleRate,
		channels,
		durationMs: Math.round(durationMs),
		lufsIntegrated: loudness.lufsIntegrated,
		truePeakDbtp: loudness.truePeakDbtp,
		intraClipLufsRangeLu: loudness.intraClipLufsRangeLu,
		noiseFloorDbfs,
		speechRmsDbfs,
		snrDb,
		hfNoiseRatio,
		leadingSilenceMs,
		trailingSilenceMs,
		silenceRatio,
		maxInternalPauseMs,
		abnormalPauseCount,
		timbreShiftCount,
		maxTimbreJump,
		maxPitchJumpSt,
		envFloorJumpDb,
		anomalySpans,
		defectFlags: [...defectFlags],
	}
}
