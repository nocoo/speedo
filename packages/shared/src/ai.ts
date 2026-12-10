import type { AuditTag } from './run.ts'
import type { SemanticErrorSeverity, UnexpectedBehaviorKey } from './scoring.ts'

export type AiEvaluationScope = 'run' | 'group' | 'model' | 'suite' | 'case'
export type AiTriggerSource = 'auto' | 'manual'
export type AiEvaluationTrack = 'batch' | 'streaming' | 'all'

export interface AiEvaluationRootCause {
	category: string
	severity: 'high' | 'medium' | 'low'
	summary: string
	sampleIds: string[]
}

export interface AiEvaluationScenarioRoute {
	scenario: string
	recommendedProvider: string
	rationale: string
}

export interface AiEvaluationRubricScores {
	overall: number
	accuracy: number
	terminology?: number | null
	formatting?: number | null
	entity?: number | null
	number?: number | null
	stability?: number | null
}

export interface AiEvaluationUnexpectedBehavior {
	behavior: UnexpectedBehaviorKey
	ratePct: number
	assessment: string
	sampleIds: string[]
}

export interface AiCaseVerdictItem {
	sampleId: string
	providerId?: string
	runId?: string
	severity: Exclude<SemanticErrorSeverity, 'none'>
	rationale: string
	suggestedAuditTag?: AuditTag | null
}

export interface AiEvaluationStructured {
	verdictLevel: 'pass' | 'conditional' | 'fail' | 'comparative'
	headline: string
	strengths: string[]
	rootCauses: AiEvaluationRootCause[]
	recommendations: string[]
	recommendedRunId?: string | null
	scenarioRouting?: AiEvaluationScenarioRoute[]
	rubricScores?: AiEvaluationRubricScores
	unexpectedBehaviors?: AiEvaluationUnexpectedBehavior[]
	caseVerdicts?: AiCaseVerdictItem[]
}

export interface AiEvaluationRecord {
	evalId: string
	scope: AiEvaluationScope
	targetId: string
	track?: AiEvaluationTrack | null
	evidenceHash?: string | null
	triggerSource?: AiTriggerSource
	title: string
	judgeModel: string
	status: 'running' | 'completed' | 'failed'
	verdictLevel: string | null
	headline: string | null
	structured: AiEvaluationStructured | null
	markdownReport: string | null
	errorMessage: string | null
	elapsedMs: number | null
	createdAt: string
}
