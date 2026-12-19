import type { ManifestSample, RunStreamSseEvent, RunSummaryItem } from '@speedo/shared'

import type { AppSettingsStore } from '../db/app-settings.ts'
import type { EvalDatabase } from '../db/eval-db.ts'
import { type FetchLike, judgeRunSemantics, type RunSemanticJudgeResult } from './semantic-judge.ts'

export interface SemanticJudgeQueueOptions {
	evalDb: EvalDatabase
	settingsStore: AppSettingsStore
	mockEnabled: boolean
	resolveRunSamples: (runId: string) => ManifestSample[] | null
	buildRunSummary?: (runId: string) => RunSummaryItem | undefined
	broadcast: (event: RunStreamSseEvent) => void
	fetchImpl?: FetchLike
	onRunJudged?: (runId: string) => void
}

interface PendingSemanticTask {
	runId: string
	force: boolean
	resolve: (result: RunSemanticJudgeResult | null) => void
	reject: (err: Error) => void
}

/**
 * Concurrency-limited background queue for Magpie semantic judging.
 * Mirrors AiEvalQueue: deduplicates in-flight runs, respects aiAutomation.maxConcurrency,
 * broadcasts live SSE progress, and triggers downstream run analysis on completion.
 */
export class SemanticJudgeQueue {
	private readonly evalDb: EvalDatabase
	private readonly settingsStore: AppSettingsStore
	private readonly mockEnabled: boolean
	private readonly resolveRunSamples: (runId: string) => ManifestSample[] | null
	private readonly buildRunSummary?: (runId: string) => RunSummaryItem | undefined
	private readonly broadcast: (event: RunStreamSseEvent) => void
	private readonly fetchImpl?: FetchLike
	private readonly onRunJudged?: (runId: string) => void

	private readonly pending: PendingSemanticTask[] = []
	private readonly inFlight = new Map<string, Promise<RunSemanticJudgeResult | null>>()
	private activeCount = 0
	private idleWaiters: Array<() => void> = []

	constructor(options: SemanticJudgeQueueOptions) {
		this.evalDb = options.evalDb
		this.settingsStore = options.settingsStore
		this.mockEnabled = options.mockEnabled
		this.resolveRunSamples = options.resolveRunSamples
		this.buildRunSummary = options.buildRunSummary
		this.broadcast = options.broadcast
		this.fetchImpl = options.fetchImpl
		this.onRunJudged = options.onRunJudged
	}

	enqueue(
		runId: string,
		options?: { force?: boolean },
	): { queued: boolean; completion: Promise<RunSemanticJudgeResult | null> } {
		const existing = this.inFlight.get(runId)
		if (existing) {
			return { queued: true, completion: existing }
		}

		let resolveFn!: (result: RunSemanticJudgeResult | null) => void
		let rejectFn!: (err: Error) => void
		const completion = new Promise<RunSemanticJudgeResult | null>((resolve, reject) => {
			resolveFn = resolve
			rejectFn = reject
		})

		this.inFlight.set(runId, completion)
		this.pending.push({
			runId,
			force: Boolean(options?.force),
			resolve: resolveFn,
			reject: rejectFn,
		})
		this.pump()
		return { queued: true, completion }
	}

	async runAndWait(
		runId: string,
		options?: { force?: boolean },
	): Promise<RunSemanticJudgeResult | null> {
		return this.enqueue(runId, options).completion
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
			Math.min(4, this.settingsStore.get().aiAutomation.maxConcurrency || 1),
		)
		while (this.activeCount < maxConcurrency && this.pending.length > 0) {
			const next = this.pending.shift()
			if (!next) break
			this.activeCount++
			void this.executeTask(next)
		}
	}

	private async executeTask(task: PendingSemanticTask): Promise<void> {
		const samples = this.resolveRunSamples(task.runId)
		if (!samples) {
			this.inFlight.delete(task.runId)
			this.activeCount--
			task.resolve(null)
			this.pump()
			this.notifyIdleIfEmpty()
			return
		}

		const settings = this.settingsStore.get()
		try {
			const res = await judgeRunSemantics({
				evalDb: this.evalDb,
				runId: task.runId,
				samples,
				baseUrl: settings.magpie.baseUrl,
				model: settings.magpie.model || 'group/workflow',
				apiKey: settings.magpie.apiKey,
				audioArbModel: settings.magpie.decisionModel,
				mockMode: this.mockEnabled,
				force: task.force,
				fetchImpl: this.fetchImpl,
				onStart: (info) => {
					this.broadcast({
						type: 'semantic_judge_started',
						runId: task.runId,
						totalDiffs: info.totalDiffs,
						cachedCount: info.cachedCount,
						pendingCount: info.pendingCount,
					})
				},
				onProgress: (info) => {
					this.broadcast({
						type: 'semantic_judge_progress',
						runId: task.runId,
						judged: info.judged,
						total: info.total,
					})
				},
			})
			this.broadcast({
				type: 'semantic_judge_completed',
				runId: task.runId,
				status: 'completed',
				semMer: res.semMer,
				unifiedMer: res.unifiedMer,
				criticalErrorRate: res.criticalErrorRate,
				summary: this.buildRunSummary?.(task.runId),
			})
			this.onRunJudged?.(task.runId)
			task.resolve(res)
		} catch (err) {
			const error = err instanceof Error ? err : new Error(String(err))
			this.broadcast({
				type: 'semantic_judge_completed',
				runId: task.runId,
				status: 'failed',
				semMer: null,
				unifiedMer: null,
				criticalErrorRate: null,
				error: error.message,
			})
			task.reject(error)
		} finally {
			this.inFlight.delete(task.runId)
			this.activeCount--
			this.pump()
			this.notifyIdleIfEmpty()
		}
	}
}
