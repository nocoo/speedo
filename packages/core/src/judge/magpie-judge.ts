import type {
	AiEvaluationRecord,
	AiEvaluationStructured,
	BadCaseAnalysisReport,
	BootstrapCompareResult,
	EvalGroupRecord,
	EvalRunRecord,
	ManifestSample,
	SampleScoreRecord,
	SliceAggregateRecord,
	StreamTraceRecord,
} from '@speedo/shared'
import { joinStreamSegments } from '../adapters/azure-mai-stream.ts'

export interface StreamTraceSummary {
	completedCount: number
	emptyCompletedCount: number
	distinctItemIds: number
	serverTranscript: string
}

export function summarizeStreamTraceRecords(
	records: readonly StreamTraceRecord[],
): StreamTraceSummary {
	const completed = records.filter(
		(rec): rec is Extract<StreamTraceRecord, { kind: 'event_recv' }> => {
			if (rec.kind !== 'event_recv') return false
			const payload = rec.rawPayload as Record<string, unknown> | undefined
			return typeof payload?.type === 'string' && payload.type.endsWith('.completed')
		},
	)
	const itemIds = new Set<string>()
	const segments: string[] = []
	let emptyCompletedCount = 0

	for (const rec of completed) {
		const payload = rec.rawPayload as Record<string, unknown> | undefined
		const itemId = typeof payload?.item_id === 'string' ? payload.item_id.trim() : ''
		if (itemId) itemIds.add(itemId)
		const transcript = typeof payload?.transcript === 'string' ? payload.transcript.trim() : ''
		if (!transcript) {
			emptyCompletedCount++
		} else {
			segments.push(transcript)
		}
	}

	return {
		completedCount: completed.length,
		emptyCompletedCount,
		distinctItemIds: itemIds.size,
		serverTranscript: joinStreamSegments(segments),
	}
}

export interface MagpieRunEvidenceInput {
	scope: 'run'
	run: EvalRunRecord
	slices: SliceAggregateRecord[]
	badCases: BadCaseAnalysisReport
	samples: Array<{
		sample: ManifestSample
		score: SampleScoreRecord
		streamSummary?: StreamTraceSummary
	}>
}

export interface MagpieGroupEvidenceInput {
	scope: 'group'
	group: EvalGroupRecord
	runs: Array<{
		run: EvalRunRecord
		overall: SliceAggregateRecord | null
		slices: SliceAggregateRecord[]
		badCases: BadCaseAnalysisReport
	}>
	comparisons: BootstrapCompareResult[]
	flipCases: Array<{
		sampleId: string
		slice: string
		language: string
		refFormatted: string
		outcomes: Array<{
			runId: string
			providerId: string
			mode: string
			hypRaw: string | null
			normErrorRate: number | null
		}>
	}>
}

export type MagpieEvidenceInput = MagpieRunEvidenceInput | MagpieGroupEvidenceInput

const SYSTEM_PROMPT = `You are a senior speech recognition (ASR) evaluation architect writing diagnostic conclusions for Speedo.
Given structured evaluation metrics, Bad Case buckets, and sample diffs, produce BOTH:
1. A strict JSON object wrapped inside <verdict_json>...</verdict_json> matching this exact schema:
{
  "verdictLevel": "pass" | "conditional" | "fail" | "comparative",
  "headline": "concise 1-sentence conclusion in Chinese",
  "strengths": ["2-4 concrete bullet strengths in Chinese citing exact metrics/slices"],
  "rootCauses": [
    {
      "category": "acoustic | codeswitch | entity_hotword | itn_punctuation | streaming_endpoint | guardrail",
      "severity": "high" | "medium" | "low",
      "summary": "specific diagnosis in Chinese",
      "sampleIds": ["exact sampleId strings referenced from the evidence"]
    }
  ],
  "recommendations": ["2-4 actionable engineering recommendations in Chinese"],
  "recommendedRunId": "best runId if evaluating a group, else null",
  "scenarioRouting": [
    {
      "scenario": "e.g. Realtime Meeting / Batch Subtitles / Code-Switch Tech",
      "recommendedProvider": "providerId or config",
      "rationale": "short Chinese rationale"
    }
  ],
  "rubricScores": {
    "overall": 4.5,
    "accuracy": 4.6,
    "terminology": 4.2,
    "formatting": 4.0,
    "entity": 3.8,
    "number": 4.4,
    "stability": 5.0
  },
  "unexpectedBehaviors": [
    {
      "behavior": "RepeatingInput | NoMeaningfulOutput | Hallucination | IncorrectLanguage | PrematureCutoff",
      "ratePct": 0.0,
      "assessment": "concise Chinese assessment grounded in evidence",
      "sampleIds": ["affected sampleId strings if any"]
    }
  ]
}
2. Immediately after </verdict_json>, a well-structured Chinese Markdown diagnostic report with headings, concise comparison tables, exact sampleId citations, and concrete next steps.
Rules:
- Only cite metrics, sampleIds, and hypotheses that appear verbatim in the evidence. Use null for rubric dimensions without measurement evidence (e.g. entity when entityTotalOccurrences=0).
- Analyze S/D/I edit error shapes (SUB=acoustic/homophone/entity, DEL=truncation/VAD, INS=hallucination/duplication) together with SER (widespread vs outlier-driven).
- Explicitly separate reference-format divergence (spoken_only_gt, Traditional vs Simplified Chinese script mismatch, CJK CER mode, ALL-CAPS/punctuationless ground truth) from acoustic errors.
- Classify streaming duplication or truncation under "streaming_endpoint" rather than "acoustic", and audit all non-zero unexpectedBehaviors from diagnostics.`

function compactSlice(s: SliceAggregateRecord) {
	return {
		sliceKey: s.sliceKey,
		samples: s.sampleCount,
		normMerPct: s.normMer !== null ? Number((s.normMer * 100).toFixed(2)) : null,
		fmtMerPct: s.fmtMer !== null ? Number((s.fmtMer * 100).toFixed(2)) : null,
		entityFnrPct: s.entityFnr !== null ? Number((s.entityFnr * 100).toFixed(2)) : null,
		falseEmissionPct:
			s.falseEmissionRate !== null ? Number((s.falseEmissionRate * 100).toFixed(2)) : null,
		rtfxThroughput: s.rtfxThroughput,
		...(s.ttftP50Ms !== null ? { ttftP50Ms: s.ttftP50Ms } : {}),
		...(s.wfcP50Ms !== null ? { wfcP50Ms: s.wfcP50Ms } : {}),
		...(s.stableLatencyP90Ms !== null ? { stableLatencyP90Ms: s.stableLatencyP90Ms } : {}),
		...(s.neNormalizedMean !== null ? { neNormalizedMean: s.neNormalizedMean } : {}),
	}
}

export function buildMagpiePrompt(input: MagpieEvidenceInput): string {
	if (input.scope === 'run') {
		const topBadSamples = input.samples
			.filter(
				({ score, sample }) =>
					!sample.groundTruth.isNonSpeechFixture && (score.normErrorRate ?? 0) > 0,
			)
			.sort((a, b) => (b.score.normErrorRate ?? 0) - (a.score.normErrorRate ?? 0))
			.slice(0, 10)
			.map(({ sample, score, streamSummary }) => ({
				sampleId: sample.sampleId,
				slice: sample.tags.slice,
				language: sample.groundTruth.language,
				phenomena: sample.tags.phenomena,
				refFormatted: sample.groundTruth.refFormatted,
				refSpoken: sample.groundTruth.refSpoken,
				hypRaw: score.hypRaw,
				normErrorRate: Number(((score.normErrorRate ?? 0) * 100).toFixed(2)),
				fmtErrorRate: Number(((score.fmtErrorRate ?? 0) * 100).toFixed(2)),
				hasLooping: Boolean(score.hasLooping),
				prematureCutoff: Boolean(score.prematureCutoff),
				ttftMs: score.ttftMs,
				wfcMedianMs: score.wfcMedianMs,
				neNormalized: score.neNormalized,
				...(streamSummary ? { streamSummary } : {}),
			}))

		return JSON.stringify(
			{
				scope: 'single_run_evaluation',
				run: {
					runId: input.run.runId,
					datasetId: input.run.datasetId,
					providerId: input.run.providerId,
					mode: input.run.mode,
					selectedSampleCount: input.run.selectedSampleCount,
					invokeConfig: input.run.invokeConfig,
					status: input.run.status,
				},
				slices: input.slices.map(compactSlice),
				badCaseSummary: input.badCases.summary,
				diagnostics: input.badCases.diagnostics ?? null,
				redlineBreaches: input.badCases.redlineBreaches.slice(0, 6),
				entityMisses: input.badCases.entityMisses.slice(0, 8),
				topConfusions: input.badCases.topConfusions.slice(0, 10),
				topBadSamples,
			},
			null,
			2,
		)
	}

	return JSON.stringify(
		{
			scope: 'group_evaluation',
			group: {
				groupId: input.group.groupId,
				name: input.group.name,
				datasetId: input.group.datasetId,
				baselineRunId: input.group.baselineRunId,
			},
			runs: input.runs.map((r) => ({
				runId: r.run.runId,
				providerId: r.run.providerId,
				mode: r.run.mode,
				invokeConfig: r.run.invokeConfig,
				overall: r.overall ? compactSlice(r.overall) : null,
				badCaseSummary: r.badCases.summary,
				diagnostics: r.badCases.diagnostics ?? null,
				keySlices: r.slices
					.filter((s) => s.sliceKey.startsWith('slice:') || s.sliceKey === 'ALL')
					.map(compactSlice),
			})),
			pairedBootstrapVsBaseline: input.comparisons,
			topFlipCases: input.flipCases.slice(0, 10),
		},
		null,
		2,
	)
}

export function parseMagpieJudgeResponse(rawContent: string): {
	structured: AiEvaluationStructured
	markdownReport: string
} {
	const tagMatch = rawContent.match(/<verdict_json>\s*([\s\S]*?)\s*<\/verdict_json>/i)
	let jsonStr = tagMatch?.[1]?.trim() ?? ''
	let markdownReport = rawContent

	if (tagMatch) {
		markdownReport = rawContent.replace(tagMatch[0], '').trim()
	} else {
		const fenceMatch = rawContent.match(/```json\s*([\s\S]*?)\s*```/i)
		if (fenceMatch?.[1]) {
			jsonStr = fenceMatch[1].trim()
			markdownReport = rawContent.replace(fenceMatch[0], '').trim()
		}
	}

	let parsed: Partial<AiEvaluationStructured> | null = null
	if (jsonStr) {
		try {
			parsed = JSON.parse(jsonStr) as Partial<AiEvaluationStructured>
		} catch {
			parsed = null
		}
	}

	const structured: AiEvaluationStructured = {
		verdictLevel: parsed?.verdictLevel ?? 'conditional',
		headline: parsed?.headline?.trim() || 'Magpie 评估已完成，详细结论见下方分析报告。',
		strengths: Array.isArray(parsed?.strengths) ? parsed.strengths.map(String) : [],
		rootCauses: Array.isArray(parsed?.rootCauses) ? parsed.rootCauses : [],
		recommendations: Array.isArray(parsed?.recommendations)
			? parsed.recommendations.map(String)
			: [],
		recommendedRunId: parsed?.recommendedRunId ?? null,
		...(Array.isArray(parsed?.scenarioRouting) ? { scenarioRouting: parsed.scenarioRouting } : {}),
		...(parsed?.rubricScores &&
		typeof parsed.rubricScores === 'object' &&
		typeof parsed.rubricScores.overall === 'number'
			? { rubricScores: parsed.rubricScores }
			: {}),
		...(Array.isArray(parsed?.unexpectedBehaviors)
			? { unexpectedBehaviors: parsed.unexpectedBehaviors }
			: {}),
	}

	return {
		structured,
		markdownReport: markdownReport || rawContent.trim(),
	}
}

export async function invokeMagpieJudge(params: {
	baseUrl: string
	model: string
	apiKey: string
	input: MagpieEvidenceInput
	mockMode?: boolean
	onDelta?: (delta: string) => void
	fetchImpl?: typeof globalThis.fetch
}): Promise<{
	structured: AiEvaluationStructured
	markdownReport: string
	promptPayload: string
}> {
	const promptPayload = buildMagpiePrompt(params.input)

	if (params.mockMode) {
		const isGroup = params.input.scope === 'group'
		const firstSampleId =
			params.input.scope === 'run'
				? params.input.samples[0]?.sample.sampleId
				: params.input.flipCases[0]?.sampleId
		const bestRunId =
			params.input.scope === 'group'
				? (params.input.runs[0]?.run.runId ?? null)
				: params.input.run.runId
		const mockRaw = `<verdict_json>
{
  "verdictLevel": "${isGroup ? 'comparative' : 'conditional'}",
  "headline": "离线 Mock 评审：双轨准确率与红线整体达标，可聚焦专名与句尾稳定性持续优化。",
  "strengths": ["Normalized 音字轨保持较高还原度", "非语音红线误触发率为 0%"],
  "rootCauses": [
    {
      "category": "itn_punctuation",
      "severity": "low",
      "summary": "主要误差来自书面标点或口语 ITN 格式分歧，非纯声学错识。",
      "sampleIds": ${JSON.stringify(firstSampleId ? [firstSampleId] : [])}
    }
  ],
  "recommendations": ["针对未命中实体补充 hotwords 上下文词表", "结合 Audio Diff Inspector 点词复核高风险切片"],
  "recommendedRunId": ${JSON.stringify(bestRunId)},
  "scenarioRouting": ${isGroup ? '[{"scenario": "General Offline", "recommendedProvider": "mock", "rationale": "吞吐与准确率均衡"}]' : '[]'}
}
</verdict_json>
## Magpie 离线诊断报告（Mock）

- 目标范围：\`${params.input.scope}\`
- 关联样本：${firstSampleId ? `\`${firstSampleId}\`` : '无'}`
		params.onDelta?.(mockRaw)
		return { ...parseMagpieJudgeResponse(mockRaw), promptPayload }
	}

	const fetchFn = params.fetchImpl ?? globalThis.fetch
	const headers: Record<string, string> = { 'Content-Type': 'application/json' }
	if (params.apiKey.trim()) {
		headers.Authorization = `Bearer ${params.apiKey.trim()}`
	}

	const res = await fetchFn(`${params.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
		method: 'POST',
		headers,
		body: JSON.stringify({
			model: params.model || 'group/workflow',
			stream: true,
			messages: [
				{ role: 'system', content: SYSTEM_PROMPT },
				{
					role: 'user',
					content: `请基于以下 Speedo 实测评估证据，输出 <verdict_json> 结构化结论和完整的中文 Markdown 诊断报告：\n\n${promptPayload}`,
				},
			],
		}),
		signal: AbortSignal.timeout(240_000),
	})

	if (!res.ok) {
		throw new Error(`Magpie HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
	}

	const contentType = res.headers.get('content-type') ?? ''
	let assembled = ''

	if (contentType.includes('text/event-stream') && res.body) {
		const reader = res.body.getReader()
		const decoder = new TextDecoder()
		let buffer = ''
		while (true) {
			const { value, done } = await reader.read()
			if (done) break
			buffer += decoder.decode(value, { stream: true })
			let nlIdx = buffer.indexOf('\n')
			while (nlIdx >= 0) {
				const line = buffer.slice(0, nlIdx).trim()
				buffer = buffer.slice(nlIdx + 1)
				if (line.startsWith('data:')) {
					const dataStr = line.slice(5).trim()
					if (dataStr && dataStr !== '[DONE]') {
						const chunk = JSON.parse(dataStr) as {
							error?: { message?: string }
							choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>
						}
						// Local Magpie gateway may surface upstream failures inside HTTP 200 stream payloads.
						if (chunk.error) {
							throw new Error(`Magpie upstream error: ${String(chunk.error.message ?? 'unknown')}`)
						}
						const delta =
							chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content ?? ''
						if (delta) {
							assembled += delta
							params.onDelta?.(delta)
						}
					}
				}
				nlIdx = buffer.indexOf('\n')
			}
		}
	} else {
		const json = (await res.json()) as {
			error?: { message?: string }
			choices?: Array<{ message?: { content?: string | null } }>
		}
		if (json.error) {
			throw new Error(`Magpie upstream error: ${String(json.error.message ?? 'unknown')}`)
		}
		assembled = (json.choices?.[0]?.message?.content ?? '').trim()
		if (assembled) params.onDelta?.(assembled)
	}

	if (!assembled.trim()) {
		throw new Error('Magpie returned empty response content')
	}

	return {
		...parseMagpieJudgeResponse(assembled),
		promptPayload,
	}
}

export function buildEvaluatedTitle(input: MagpieEvidenceInput): string {
	return input.scope === 'run'
		? `Run · ${input.run.providerId} (${input.run.mode}) · ${input.run.datasetId}`
		: `Group · ${input.group.name}`
}

export type PersistedAiEvalBundle = {
	evaluation: AiEvaluationRecord
	promptPayload: string
}
