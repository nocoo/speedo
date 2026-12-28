import type { AiEvaluationRecord, AiEvaluationScope, AiTriggerSource } from './ai.ts'
import type { DatasetCatalogEntry, SuiteSourceStatus } from './dataset.ts'
import type { UmerWeightConfig, VocabVersionRecord } from './dimensions.ts'
import type { ProviderDescriptor } from './provider.ts'
import type {
	ActiveRunSnapshot,
	EvalGroupRecord,
	EvalRunRecord,
	EvalRunStatus,
	GroupStepProgress,
	PlaygroundSessionRecord,
	RunSummaryItem,
	SampleCallStatus,
} from './run.ts'

export interface OverviewResponse {
	datasets: DatasetCatalogEntry[]
	suiteSources?: SuiteSourceStatus[]
	providers: ProviderDescriptor[]
	runs: RunSummaryItem[]
	groups: EvalGroupRecord[]
	aiEvaluations: AiEvaluationRecord[]
	playgroundSessions: PlaygroundSessionRecord[]
	normalizerVersion: string
	activeRun: ActiveRunSnapshot | null
	excludedRunIds: string[]
	vocabVersions?: VocabVersionRecord[]
	umerPresets?: UmerWeightConfig[]
}

export type RunStreamSseEvent =
	| {
			type: 'snapshot'
			activeRun: ActiveRunSnapshot | null
	  }
	| {
			type: 'group_started'
			group: EvalGroupRecord
			steps?: GroupStepProgress[]
	  }
	| {
			type: 'run_started'
			run: EvalRunRecord
			total: number
			stepIndex?: number
			totalSteps?: number
			groupSteps?: GroupStepProgress[]
	  }
	| {
			type: 'sample_started'
			runId: string
			groupId: string | null
			orderIndex: number
			total: number
			sampleId: string
			slice: string
			language: string
			durationMs: number
			startedAt: string
	  }
	| {
			type: 'sample_progress'
			runId: string
			groupId: string | null
			index: number
			total: number
			sampleId: string
			slice: string
			language: string
			callStatus: SampleCallStatus
			elapsedMs: number
			refFormatted: string
			previewText: string
			normErrorRate: number | null
			fmtErrorRate: number | null
			ttftMs: number | null
			errorMessage?: string
	  }
	| {
			type: 'loop_lag'
			runId: string
			p50Ms: number
			p99Ms: number
			maxMs: number
	  }
	| {
			type: 'run_completed'
			runId: string
			groupId: string | null
			status: EvalRunStatus
			summary: RunSummaryItem
	  }
	| {
			type: 'group_completed'
			group: EvalGroupRecord
	  }
	| {
			type: 'run_failed'
			runId: string | null
			groupId: string | null
			error: string
	  }
	| {
			type: 'rescore_completed'
			runIds: string[]
			elapsedMs: number
			normalizerVersion: string
	  }
	| {
			type: 'ai_eval_started'
			evalId: string
			scope: AiEvaluationScope
			targetId: string
			triggerSource: AiTriggerSource
	  }
	| {
			type: 'ai_eval_delta'
			evalId: string
			scope: AiEvaluationScope
			targetId: string
			delta: string
	  }
	| {
			type: 'ai_eval_completed'
			evaluation: AiEvaluationRecord
	  }
	| {
			type: 'semantic_judge_started'
			runId: string
			totalDiffs: number
			cachedCount: number
			pendingCount: number
	  }
	| {
			type: 'semantic_judge_progress'
			runId: string
			judged: number
			total: number
	  }
	| {
			type: 'semantic_judge_completed'
			runId: string
			status: 'completed' | 'failed'
			semMer: number | null
			unifiedMer: number | null
			criticalErrorRate: number | null
			summary?: RunSummaryItem
			error?: string
	  }
