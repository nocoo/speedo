import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type {
	AiEvaluationRecord,
	AiEvaluationScope,
	AiEvaluationTrack,
	AiTriggerSource,
	RunStreamSseEvent,
} from '@speedo/shared'

import { sha256Hex } from '../dataset/loader.ts'
import type { AppSettingsStore } from '../db/app-settings.ts'
import type { EvalDatabase } from '../db/eval-db.ts'
import {
	buildEvaluatedTitle,
	buildMagpiePrompt,
	invokeMagpieJudge,
	type MagpieEvidenceInput,
} from './magpie-judge.ts'

export interface AiEvalQueueOptions {
	evalDb: EvalDatabase
	settingsStore: AppSettingsStore
	evaluationsRoot: string
	mockEnabled: boolean
	broadcast: (event: RunStreamSseEvent) => void
	invokeJudgeImpl?: typeof invokeMagpieJudge
}

export interface AiEvalQueueJobInput {
	scope: AiEvaluationScope
	targetId: string
	track?: AiEvaluationTrack | null
	triggerSource: AiTriggerSource
	force?: boolean
	evidence: MagpieEvidenceInput
}

export interface AiEvalQueueEnqueueResult {
	evaluation: AiEvaluationRecord
	cached: boolean
	queued: boolean
	completion: Promise<AiEvalQueueRunResult>
}

export interface AiEvalQueueRunResult {
	evaluation: AiEvaluationRecord
	cached: boolean
}

interface PendingTask {
	key: string
	evalId: string
	evidencePath: string
	evidenceHash: string
	job: AiEvalQueueJobInput
	initialRecord: AiEvaluationRecord
	resolve: (res: AiEvalQueueRunResult) => void
}

export class AiEvalQueue {
	private readonly evalDb: EvalDatabase
	private readonly settingsStore: AppSettingsStore
	private readonly evaluationsRoot: string
	private readonly mockEnabled: boolean
	private readonly broadcast: (event: RunStreamSseEvent) => void
	private readonly invokeJudge: typeof invokeMagpieJudge

	private readonly pending: PendingTask[] = []
	private readonly inFlight = new Map<
		string,
		{ evaluation: AiEvaluationRecord; completion: Promise<AiEvalQueueRunResult> }
	>()
	private activeCount = 0
	private idleWaiters: Array<() => void> = []

	constructor(options: AiEvalQueueOptions) {
		this.evalDb = options.evalDb
		this.settingsStore = options.settingsStore
		this.evaluationsRoot = options.evaluationsRoot
		this.mockEnabled = options.mockEnabled
		this.broadcast = options.broadcast
		this.invokeJudge = options.invokeJudgeImpl ?? invokeMagpieJudge
		mkdirSync(this.evaluationsRoot, { recursive: true })
	}

	private taskKey(
		scope: AiEvaluationScope,
		targetId: string,
		track?: AiEvaluationTrack | null,
	): string {
		return `${scope}::${targetId}::${track ?? ''}`
	}

	enqueue(job: AiEvalQueueJobInput): AiEvalQueueEnqueueResult {
		const track = job.track ?? null
		const key = this.taskKey(job.scope, job.targetId, track)
		const existingFlight = this.inFlight.get(key)
		if (existingFlight) {
			return {
				evaluation: existingFlight.evaluation,
				cached: false,
				queued: true,
				completion: existingFlight.completion,
			}
		}

		const promptPayload = buildMagpiePrompt(job.evidence)
		const evidenceHash = sha256Hex(promptPayload)

		if (!job.force) {
			const cachedEval = this.evalDb.getLatestAiEvaluation(job.scope, job.targetId, track)
			if (
				cachedEval &&
				cachedEval.status === 'completed' &&
				cachedEval.evidenceHash === evidenceHash
			) {
				return {
					evaluation: cachedEval,
					cached: true,
					queued: false,
					completion: Promise.resolve({ evaluation: cachedEval, cached: true }),
				}
			}
		}

		const settings = this.settingsStore.get()
		const evalId = `aieval_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}_${randomBytes(3).toString('hex')}`
		const evidencePath = join(this.evaluationsRoot, `${evalId}.json`)
		const title = buildEvaluatedTitle(job.evidence)
		const judgeModel = settings.magpie.model || 'group/workflow'
		const initialRecord: AiEvaluationRecord = {
			evalId,
			scope: job.scope,
			targetId: job.targetId,
			track,
			evidenceHash,
			triggerSource: job.triggerSource,
			title,
			judgeModel,
			status: 'running',
			verdictLevel: null,
			headline: null,
			structured: null,
			markdownReport: null,
			errorMessage: null,
			elapsedMs: null,
			createdAt: new Date().toISOString(),
		}
		this.evalDb.insertAiEvaluation(initialRecord, evidencePath)
		this.broadcast({
			type: 'ai_eval_started',
			evalId,
			scope: job.scope,
			targetId: job.targetId,
			...(track ? { track } : {}),
			triggerSource: job.triggerSource,
		})

		let resolveFn!: (res: AiEvalQueueRunResult) => void
		const completion = new Promise<AiEvalQueueRunResult>((resolve) => {
			resolveFn = resolve
		})

		this.inFlight.set(key, { evaluation: initialRecord, completion })
		this.pending.push({
			key,
			evalId,
			evidencePath,
			evidenceHash,
			job,
			initialRecord,
			resolve: resolveFn,
		})
		this.pump()

		return {
			evaluation: initialRecord,
			cached: false,
			queued: true,
			completion,
		}
	}

	async runAndWait(job: AiEvalQueueJobInput): Promise<AiEvalQueueRunResult> {
		return this.enqueue(job).completion
	}

	async waitForIdle(): Promise<void> {
		if (this.activeCount === 0 && this.pending.length === 0) return
		await new Promise<void>((resolve) => {
			this.idleWaiters.push(resolve)
		})
	}

	private notifyIdleIfEmpty(): void {
		if (this.activeCount === 0 && this.pending.length === 0) {
			const waiters = this.idleWaiters
			this.idleWaiters = []
			for (const fn of waiters) fn()
		}
	}

	private pump(): void {
		const maxConcurrency = Math.max(
			1,
			Math.min(4, this.settingsStore.get().aiAutomation.maxConcurrency || 2),
		)
		while (this.activeCount < maxConcurrency && this.pending.length > 0) {
			const next = this.pending.shift()
			if (!next) break
			this.activeCount++
			void this.executeTask(next)
		}
	}

	private async executeTask(task: PendingTask): Promise<void> {
		const settings = this.settingsStore.get()
		const t0 = performance.now()
		try {
			const out = await this.invokeJudge({
				baseUrl: settings.magpie.baseUrl,
				model: task.initialRecord.judgeModel,
				apiKey: settings.magpie.apiKey,
				input: task.job.evidence,
				mockMode: this.mockEnabled,
				onDelta: (delta) => {
					this.broadcast({
						type: 'ai_eval_delta',
						evalId: task.evalId,
						scope: task.job.scope,
						targetId: task.job.targetId,
						delta,
					})
				},
			})
			const elapsedMs = Number((performance.now() - t0).toFixed(1))
			this.evalDb.completeAiEvaluation({
				evalId: task.evalId,
				status: 'completed',
				verdictLevel: out.structured.verdictLevel,
				headline: out.structured.headline,
				structured: out.structured,
				markdownReport: out.markdownReport,
				errorMessage: null,
				elapsedMs,
			})
			const finalEval = this.evalDb.getAiEvaluation(task.evalId) ?? task.initialRecord
			try {
				writeFileSync(
					task.evidencePath,
					`${JSON.stringify({ evaluation: finalEval, evidenceHash: task.evidenceHash, promptPayload: JSON.parse(out.promptPayload) }, null, 2)}\n`,
				)
			} catch {
				// Best-effort evidence dump; DB row already holds full verdict and report
			}
			this.broadcast({ type: 'ai_eval_completed', evaluation: finalEval })
			task.resolve({ evaluation: finalEval, cached: false })
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err)
			const elapsedMs = Number((performance.now() - t0).toFixed(1))
			this.evalDb.completeAiEvaluation({
				evalId: task.evalId,
				status: 'failed',
				verdictLevel: null,
				headline: null,
				structured: null,
				markdownReport: null,
				errorMessage: msg,
				elapsedMs,
			})
			const failedEval = this.evalDb.getAiEvaluation(task.evalId) ?? task.initialRecord
			this.broadcast({ type: 'ai_eval_completed', evaluation: failedEval })
			task.resolve({ evaluation: failedEval, cached: false })
		} finally {
			this.inFlight.delete(task.key)
			this.activeCount--
			this.pump()
			this.notifyIdleIfEmpty()
		}
	}
}
