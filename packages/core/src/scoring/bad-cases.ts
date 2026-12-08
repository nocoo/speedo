import type {
	BadCaseAnalysisReport,
	BadCaseConfusionPair,
	BadCaseEntityMiss,
	BadCaseFormatDivergence,
	BadCaseRedlineBreach,
	ManifestSample,
	SampleScoreRecord,
} from '@speedo/shared'

export function analyzeBadCases(
	runId: string,
	samples: readonly ManifestSample[],
	scores: readonly SampleScoreRecord[],
): BadCaseAnalysisReport {
	const samplesById = new Map(samples.map((s) => [s.sampleId, s]))
	const redlineBreaches: BadCaseRedlineBreach[] = []
	const formatDivergences: BadCaseFormatDivergence[] = []

	const entityMap = new Map<string, { total: number; missed: number; sampleIds: Set<string> }>()
	const confusionMap = new Map<
		string,
		{
			op: 'sub' | 'del' | 'ins'
			refToken: string
			hypToken: string
			count: number
			sampleIds: Set<string>
		}
	>()

	let speechSamples = 0
	let nonSpeechSamples = 0
	let trueAcousticErrorCount = 0
	let formatOnlyDivergenceCount = 0
	let entityTotalOccurrences = 0
	let entityMissOccurrences = 0
	let auditedCount = 0

	for (const score of scores) {
		const sample = samplesById.get(score.sampleId)
		if (!sample) continue

		if (score.auditTag) auditedCount++

		if (sample.groundTruth.isNonSpeechFixture) {
			nonSpeechSamples++
		} else {
			speechSamples++
		}

		const reasons: string[] = []
		if (score.callStatus === 'error' || score.callStatus === 'timeout') {
			reasons.push(
				score.callStatus === 'timeout' ? 'Timeout' : `Error: ${score.errorMessage ?? 'failed'}`,
			)
		}
		if (score.callStatus === 'empty') {
			reasons.push('Empty Hypothesis')
		}
		if (score.falseEmission > 0) {
			reasons.push('False Emission (Non-Speech Hallucination)')
		}
		if (score.hasLooping > 0) {
			reasons.push('5-Gram Looping')
		}
		if (score.prematureCutoff > 0) {
			reasons.push('Premature Cutoff / Tail-3 Truncation')
		}

		if (reasons.length > 0) {
			redlineBreaches.push({
				sampleId: sample.sampleId,
				slice: sample.tags.slice,
				language: sample.groundTruth.language,
				reasons,
				hypRaw: score.hypRaw,
				refFormatted: sample.groundTruth.refFormatted,
				auditTag: score.auditTag ?? null,
			})
		}

		if (sample.groundTruth.isNonSpeechFixture) continue

		const normErr = score.normErrorRate ?? 0
		const fmtErr = score.fmtErrorRate ?? 0
		if (normErr > 0) {
			trueAcousticErrorCount++
		} else if (fmtErr > 0) {
			formatOnlyDivergenceCount++
			formatDivergences.push({
				sampleId: sample.sampleId,
				slice: sample.tags.slice,
				language: sample.groundTruth.language,
				fmtErrorRate: fmtErr,
				refFormatted: sample.groundTruth.refFormatted,
				refSpoken: sample.groundTruth.refSpoken,
				hypRaw: score.hypRaw ?? '',
				auditTag: score.auditTag ?? null,
			})
		}

		if (sample.groundTruth.entities.length > 0) {
			const hypLower = (score.hypRaw ?? '').toLowerCase()
			const hypNoSpace = hypLower.replace(/[\s.,!?;:'"()-]+/g, '')
			for (const entity of sample.groundTruth.entities) {
				const entTrimmed = entity.trim()
				if (!entTrimmed) continue
				entityTotalOccurrences++
				const entLower = entTrimmed.toLowerCase()
				const entCompact = entLower.replace(/[\s.,!?;:'"()-]+/g, '')
				const hit =
					hypLower.includes(entLower) || (entCompact.length > 0 && hypNoSpace.includes(entCompact))
				let entry = entityMap.get(entTrimmed)
				if (!entry) {
					entry = { total: 0, missed: 0, sampleIds: new Set() }
					entityMap.set(entTrimmed, entry)
				}
				entry.total++
				if (!hit) {
					entityMissOccurrences++
					entry.missed++
					entry.sampleIds.add(sample.sampleId)
				}
			}
		}

		for (const step of score.normAlignment) {
			if (step.op === 'eq') continue
			const refToken = step.ref ?? ''
			const hypToken = step.hyp ?? ''
			const key = `${step.op}|${refToken}|${hypToken}`
			let item = confusionMap.get(key)
			if (!item) {
				item = { op: step.op, refToken, hypToken, count: 0, sampleIds: new Set() }
				confusionMap.set(key, item)
			}
			item.count++
			item.sampleIds.add(sample.sampleId)
		}
	}

	formatDivergences.sort((a, b) => b.fmtErrorRate - a.fmtErrorRate)

	const entityMisses: BadCaseEntityMiss[] = [...entityMap.entries()]
		.filter(([, v]) => v.missed > 0)
		.map(([entity, v]) => ({
			entity,
			total: v.total,
			missed: v.missed,
			missRate: v.total > 0 ? v.missed / v.total : 0,
			sampleIds: [...v.sampleIds],
		}))
		.sort((a, b) => b.missed - a.missed || b.missRate - a.missRate)

	const topConfusions: BadCaseConfusionPair[] = [...confusionMap.values()]
		.sort((a, b) => b.count - a.count)
		.slice(0, 25)
		.map((c) => ({
			op: c.op,
			refToken: c.refToken,
			hypToken: c.hypToken,
			count: c.count,
			sampleIds: [...c.sampleIds],
		}))

	return {
		runId,
		summary: {
			totalSamples: samples.length,
			speechSamples,
			nonSpeechSamples,
			redlineCount: redlineBreaches.length,
			trueAcousticErrorCount,
			formatOnlyDivergenceCount,
			entityTotalOccurrences,
			entityMissOccurrences,
			auditedCount,
		},
		redlineBreaches,
		formatDivergences,
		entityMisses,
		topConfusions,
	}
}
