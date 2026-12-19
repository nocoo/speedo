import { createHash } from 'node:crypto'

import { type AlignmentStep, AUDIO_ARBITRATION_PROMPT_VERSION } from '@speedo/shared'

export const SEMANTIC_JUDGE_PROMPT_VERSION = 'sem-judge-v1.0.0'

/**
 * Computes a global content-addressed SHA-256 key for a (dataset, sample, audio, ref, hyp, model)
 * tuple so audio arbitrations are reused across runs sharing the exact sample & transcript.
 */
export function computeAudioArbitrationHash(params: {
	datasetId: string
	sampleId: string
	audioSha256: string
	refFormatted: string
	hypRaw: string
	judgeModel: string
	promptVersion?: string
}): string {
	const payload = [
		params.datasetId.trim(),
		params.sampleId.trim(),
		params.audioSha256.trim(),
		params.refFormatted.trim(),
		params.hypRaw.trim(),
		params.judgeModel.trim(),
		(params.promptVersion ?? AUDIO_ARBITRATION_PROMPT_VERSION).trim(),
	].join('\u001f')
	return createHash('sha256').update(payload).digest('hex')
}

/**
 * Computes a global content-addressed SHA-256 key for a (reference, hypothesis) pair
 * scoped by language, normalizer version, and semantic judge prompt version.
 * Identical outputs across runs and models share one cached verdict permanently.
 */
export function computeSemanticPairHash(params: {
	language: string
	normalizerVersion: string
	promptVersion?: string
	refFormatted: string
	hypRaw: string
}): string {
	const payload = [
		params.language.trim().toLowerCase(),
		params.normalizerVersion.trim(),
		(params.promptVersion ?? SEMANTIC_JUDGE_PROMPT_VERSION).trim(),
		params.refFormatted.trim(),
		params.hypRaw.trim(),
	].join('\u001f')
	return createHash('sha256').update(payload).digest('hex')
}

/**
 * Extracts compact human- and LLM-readable alignment diff spans (e.g. "sub:foo->bar",
 * "del:not", "ins:uh") from an alignment step list, capped for prompt token efficiency.
 */
export function buildCompactDiffSpans(steps: readonly AlignmentStep[], maxSpans = 24): string[] {
	const diffs: string[] = []
	for (const st of steps) {
		if (st.op === 'eq') continue
		if (st.op === 'sub') {
			diffs.push(`sub:${st.ref ?? ''}->${st.hyp ?? ''}`)
		} else if (st.op === 'del') {
			diffs.push(`del:${st.ref ?? ''}`)
		} else if (st.op === 'ins') {
			diffs.push(`ins:${st.hyp ?? ''}`)
		}
		if (diffs.length >= maxSpans) break
	}
	return diffs
}
