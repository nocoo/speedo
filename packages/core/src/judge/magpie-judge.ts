import type {
	AiCaseVerdictItem,
	AiEvaluationRecord,
	AiEvaluationStructured,
	AiEvaluationTrack,
	BadCaseAnalysisReport,
	BootstrapCompareResult,
	CaseCrossRunOutcome,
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

export interface MagpieModelEvidenceInput {
	scope: 'model'
	providerId: string
	displayName: string
	track: AiEvaluationTrack
	excludedRunCount: number
	runs: Array<{
		run: EvalRunRecord
		overall: SliceAggregateRecord | null
		badCaseSummary: BadCaseAnalysisReport['summary']
	}>
	suiteBreakdown: Array<{
		datasetId: string
		mode: string
		runCount: number
		avgNormMerPct: number | null
		avgFmtMerPct: number | null
		medianRtfx: number | null
		ttftP50Ms: number | null
		neNormalizedPct: number | null
	}>
	topRecurringBadCases: Array<{
		datasetId: string
		sampleId: string
		mode: string
		refFormatted: string
		hypRaw: string
		normMerPct: number
	}>
}

export interface MagpieSuiteEvidenceInput {
	scope: 'suite'
	datasetId: string
	datasetName: string
	sampleCount: number
	slices: Record<string, number>
	modelLeaderboard: Array<{
		providerId: string
		mode: string
		runId: string
		normMerPct: number | null
		fmtMerPct: number | null
		rtfxThroughput: number | null
		ttftP50Ms: number | null
		neNormalizedPct: number | null
	}>
	sliceDifficulty: Array<{
		sliceKey: string
		runCount: number
		meanNormMerPct: number
		spreadNormMerPct: number
	}>
	suspectedDirtyGtCases: Array<{
		sampleId: string
		slice: string
		language: string
		refFormatted: string
		evaluatedModelCount: number
		minNormMerPct: number
		meanNormMerPct: number
		sampleHypotheses: Array<{ providerId: string; hypRaw: string }>
	}>
}

export interface MagpieCaseEvidenceInput {
	scope: 'case'
	datasetId: string
	sampleId: string
	sample: ManifestSample
	outcomes: CaseCrossRunOutcome[]
}

export type MagpieEvidenceInput =
	| MagpieRunEvidenceInput
	| MagpieGroupEvidenceInput
	| MagpieModelEvidenceInput
	| MagpieSuiteEvidenceInput
	| MagpieCaseEvidenceInput

const SYSTEM_PROMPT = `You are a senior speech recognition (ASR) evaluation architect writing diagnostic conclusions for Speedo.
Given structured evaluation metrics, Bad Case buckets, cross-model outcomes, and sample diffs across one of 5 scopes (single_run_evaluation, group_evaluation, model_portrait_evaluation, suite_health_evaluation, case_forensic_evaluation), produce BOTH:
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
  "recommendedRunId": "best runId if evaluating a group/suite, else null",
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
  ],
  "caseVerdicts": [
    {
      "sampleId": "exact sampleId",
      "providerId": "optional providerId",
      "runId": "optional runId",
      "severity": "critical_semantic | minor_semantic | formatting_itn | suspected_dirty_gt",
      "rationale": "concise Chinese diagnosis of semantic impact vs harmless formatting",
      "suggestedAuditTag": "gt_error | audio_defect | norm_missing_rule | confirmed_model_bug | null"
    }
  ]
}
2. Immediately after </verdict_json>, a well-structured Chinese Markdown diagnostic report with headings, concise comparison tables, exact sampleId citations, and concrete next steps.
Rules:
- Only cite metrics, sampleIds, and hypotheses that appear verbatim in the evidence. Use null for rubric dimensions without measurement evidence (e.g. entity when entityTotalOccurrences=0).
- Analyze S/D/I edit error shapes (SUB=acoustic/homophone/entity, DEL=truncation/VAD, INS=hallucination/duplication) together with SER (widespread vs outlier-driven).
- Explicitly separate reference-format divergence (spoken_only_gt, Traditional vs Simplified Chinese script mismatch, CJK CER mode, ALL-CAPS/punctuationless ground truth) from acoustic errors.
- Classify streaming duplication, flicker (NE), or truncation/VAD endpoint issues under "streaming_endpoint" rather than "acoustic", and audit all non-zero unexpectedBehaviors from diagnostics.
- On suite_health_evaluation, evaluate slice discrimination power and explicitly flag suspected dirty ground truth where all models fail similarly.
- On case_forensic_evaluation, compare every model's hypothesis semantically against the reference and emit concrete caseVerdicts with suggestedAuditTag.`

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
		...(s.endpointP50Ms !== null ? { endpointP50Ms: s.endpointP50Ms } : {}),
		...(s.endpointP95Ms !== null ? { endpointP95Ms: s.endpointP95Ms } : {}),
		...(s.neNormalizedMean !== null ? { neNormalizedMean: s.neNormalizedMean } : {}),
		...(s.neFormattedMean !== null ? { neFormattedMean: s.neFormattedMean } : {}),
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
				endpointLatencyMs: score.endpointLatencyMs,
				neNormalized: score.neNormalized,
				neFormatted: score.neFormatted,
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

	if (input.scope === 'group') {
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

	if (input.scope === 'model') {
		return JSON.stringify(
			{
				scope: 'model_portrait_evaluation',
				providerId: input.providerId,
				displayName: input.displayName,
				track: input.track,
				excludedRunCount: input.excludedRunCount,
				runCount: input.runs.length,
				runs: input.runs.slice(0, 20).map((r) => ({
					runId: r.run.runId,
					datasetId: r.run.datasetId,
					mode: r.run.mode,
					invokeConfig: r.run.invokeConfig,
					overall: r.overall ? compactSlice(r.overall) : null,
					badCaseSummary: r.badCaseSummary,
				})),
				suiteBreakdown: input.suiteBreakdown,
				topRecurringBadCases: input.topRecurringBadCases.slice(0, 12),
			},
			null,
			2,
		)
	}

	if (input.scope === 'suite') {
		return JSON.stringify(
			{
				scope: 'suite_health_evaluation',
				datasetId: input.datasetId,
				datasetName: input.datasetName,
				sampleCount: input.sampleCount,
				slices: input.slices,
				modelLeaderboard: input.modelLeaderboard,
				sliceDifficulty: input.sliceDifficulty,
				suspectedDirtyGtCases: input.suspectedDirtyGtCases.slice(0, 12),
			},
			null,
			2,
		)
	}

	return JSON.stringify(
		{
			scope: 'case_forensic_evaluation',
			datasetId: input.datasetId,
			sampleId: input.sampleId,
			sample: {
				tier: input.sample.tier,
				durationMs: input.sample.audio.durationMs,
				language: input.sample.groundTruth.language,
				refFormatted: input.sample.groundTruth.refFormatted,
				refSpoken: input.sample.groundTruth.refSpoken,
				entities: input.sample.groundTruth.entities,
				isNonSpeechFixture: input.sample.groundTruth.isNonSpeechFixture,
				slice: input.sample.tags.slice,
				subslice: input.sample.tags.subslice,
				acoustic: input.sample.tags.acoustic,
				phenomena: input.sample.tags.phenomena,
			},
			crossRunOutcomes: input.outcomes.slice(0, 20).map(({ run, score }) => ({
				runId: run.runId,
				providerId: run.providerId,
				mode: run.mode,
				callStatus: score.callStatus,
				hypRaw: score.hypRaw,
				hypNormalized: score.hypNormalized,
				normMerPct:
					score.normErrorRate !== null ? Number((score.normErrorRate * 100).toFixed(2)) : null,
				fmtMerPct:
					score.fmtErrorRate !== null ? Number((score.fmtErrorRate * 100).toFixed(2)) : null,
				ttftMs: score.ttftMs,
				stableLatencyMedianMs: score.stableLatencyMedianMs,
				neNormalized: score.neNormalized,
				auditTag: score.auditTag,
			})),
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

	const caseVerdicts: AiCaseVerdictItem[] | undefined = Array.isArray(parsed?.caseVerdicts)
		? parsed.caseVerdicts.filter(
				(item): item is AiCaseVerdictItem =>
					Boolean(item) &&
					typeof item === 'object' &&
					typeof item.sampleId === 'string' &&
					typeof item.rationale === 'string',
			)
		: undefined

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
		...(caseVerdicts && caseVerdicts.length > 0 ? { caseVerdicts } : {}),
	}

	return {
		structured,
		markdownReport: markdownReport || rawContent.trim(),
	}
}

function buildMockJudgeOutput(input: MagpieEvidenceInput): string {
	if (input.scope === 'model') {
		const firstCase = input.topRecurringBadCases[0]?.sampleId
		return `<verdict_json>
{
  "verdictLevel": "conditional",
  "headline": "离线模型画像（${input.displayName} · ${input.track}）：共纳入 ${input.runs.length} 个 Run，整体稳定性良好。",
  "strengths": ["在 ${input.suiteBreakdown.length} 个 Suite 上具备可复现的基线表现", "离线与实时能力边界清晰"],
  "rootCauses": [
    {
      "category": "entity_hotword",
      "severity": "medium",
      "summary": "跨套件高频错误集中在专名与口语格式差异。",
      "sampleIds": ${JSON.stringify(firstCase ? [firstCase] : [])}
    }
  ],
  "recommendations": ["针对目标业务场景对比 Batch 与 Streaming 退化差值", "为核心业务实体配置 hotwords 词表"],
  "recommendedRunId": ${JSON.stringify(input.runs[0]?.run.runId ?? null)},
  "scenarioRouting": [{"scenario": "${input.track === 'streaming' ? 'Realtime Transcription' : 'Offline Batch'}", "recommendedProvider": "${input.providerId}", "rationale": "基于已纳入 Run 的综合表现推荐"}]
}
</verdict_json>
## 模型综合画像诊断（Mock）

- 模型：\`${input.displayName}\` (\`${input.providerId}\`)
- 评估轨道：\`${input.track}\` · 纳入 Run 数：${input.runs.length}`
	}

	if (input.scope === 'suite') {
		const dirty = input.suspectedDirtyGtCases[0]?.sampleId
		return `<verdict_json>
{
  "verdictLevel": "comparative",
  "headline": "Suite 诊断（${input.datasetName}）：已覆盖 ${input.modelLeaderboard.length} 次模型评测，切片区分度清晰。",
  "strengths": ["包含 ${input.sampleCount} 条评测样本并形成多模型对比基线", "可有效区分不同模型的声学与格式能力"],
  "rootCauses": [
    {
      "category": "itn_punctuation",
      "severity": "low",
      "summary": "部分高误差样本存在疑似参考标注或格式口径差异，建议人工抽查。",
      "sampleIds": ${JSON.stringify(dirty ? [dirty] : [])}
    }
  ],
  "recommendations": ["优先复核所有模型一致性报错的疑似脏 GT 样本", "为高区分度切片补充更多代表性模型评测"],
  "recommendedRunId": ${JSON.stringify(input.modelLeaderboard[0]?.runId ?? null)},
  "scenarioRouting": []
}
</verdict_json>
## Suite 健康度与区分度诊断（Mock）

- 数据集：\`${input.datasetName}\` (\`${input.datasetId}\`)
- 已参评记录：${input.modelLeaderboard.length} · 疑似脏 GT：${input.suspectedDirtyGtCases.length}`
	}

	if (input.scope === 'case') {
		const verdicts: AiCaseVerdictItem[] =
			input.outcomes.length > 0
				? input.outcomes.slice(0, 6).map(({ run, score }) => ({
						sampleId: input.sampleId,
						providerId: run.providerId,
						runId: run.runId,
						severity:
							(score.normErrorRate ?? 0) >= 0.3
								? 'critical_semantic'
								: (score.normErrorRate ?? 0) > 0
									? 'minor_semantic'
									: 'formatting_itn',
						rationale: `${run.providerId} (${run.mode}) Norm MER ${score.normErrorRate !== null ? `${(score.normErrorRate * 100).toFixed(1)}%` : 'N/A'}`,
						suggestedAuditTag: (score.normErrorRate ?? 0) >= 0.3 ? 'confirmed_model_bug' : null,
					}))
				: [
						{
							sampleId: input.sampleId,
							severity: 'minor_semantic',
							rationale: '当前 Case 尚无历史模型评测记录。',
							suggestedAuditTag: null,
						},
					]
		return `<verdict_json>
{
  "verdictLevel": "comparative",
  "headline": "Case 跨模型取证（${input.sampleId}）：对比 ${input.outcomes.length} 次运行结果，已标定语义误差等级。",
  "strengths": ["跨模型输出对齐清晰，可快速定位单模型缺陷与共性标注问题"],
  "rootCauses": [
    {
      "category": "itn_punctuation",
      "severity": "low",
      "summary": "离线 Mock 取证：建议结合原音频复核高误差模型输出。",
      "sampleIds": ${JSON.stringify([input.sampleId])}
    }
  ],
  "recommendations": ["按下方建议标签一键标记 confirmed_model_bug 或 gt_error"],
  "recommendedRunId": ${JSON.stringify(input.outcomes[0]?.run.runId ?? null)},
  "caseVerdicts": ${JSON.stringify(verdicts)}
}
</verdict_json>
## Case 跨模型逐句取证（Mock）

- 目标 Case：\`${input.datasetId}::${input.sampleId}\`
- 历史评测对比次数：${input.outcomes.length}`
	}

	const isGroup = input.scope === 'group'
	const firstSampleId =
		input.scope === 'run' ? input.samples[0]?.sample.sampleId : input.flipCases[0]?.sampleId
	const bestRunId = input.scope === 'group' ? (input.runs[0]?.run.runId ?? null) : input.run.runId
	return `<verdict_json>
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

- 目标范围：\`${input.scope}\`
- 关联样本：${firstSampleId ? `\`${firstSampleId}\`` : '无'}`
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
		const mockRaw = buildMockJudgeOutput(params.input)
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
	switch (input.scope) {
		case 'run':
			return `Run · ${input.run.providerId} (${input.run.mode}) · ${input.run.datasetId}`
		case 'group':
			return `Group · ${input.group.name}`
		case 'model':
			return `Model · ${input.displayName}${input.track !== 'all' ? ` (${input.track})` : ''}`
		case 'suite':
			return `Suite · ${input.datasetName}`
		case 'case':
			return `Case · ${input.datasetId} / ${input.sampleId}`
	}
}

export type PersistedAiEvalBundle = {
	evaluation: AiEvaluationRecord
	promptPayload: string
}
