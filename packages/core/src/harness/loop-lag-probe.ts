import { quantile } from '../scoring/stream-analyzer.ts'

export interface LoopLagReport {
	sampleCount: number
	p50Ms: number
	p99Ms: number
	maxMs: number
}

export class LoopLagProbe {
	private readonly intervalMs: number
	private readonly lags: number[] = []
	private timer: ReturnType<typeof setInterval> | null = null
	private expectedNextMs = 0

	constructor(intervalMs = 2) {
		this.intervalMs = intervalMs
	}

	start(): void {
		if (this.timer !== null) return
		this.lags.length = 0
		this.expectedNextMs = performance.now() + this.intervalMs
		this.timer = setInterval(() => {
			const now = performance.now()
			const lag = Math.max(0, now - this.expectedNextMs)
			this.lags.push(lag)
			this.expectedNextMs = now + this.intervalMs
		}, this.intervalMs)
	}

	stop(): LoopLagReport {
		if (this.timer !== null) {
			clearInterval(this.timer)
			this.timer = null
		}
		return this.snapshot()
	}

	snapshot(): LoopLagReport {
		if (this.lags.length === 0) {
			return { sampleCount: 0, p50Ms: 0, p99Ms: 0, maxMs: 0 }
		}
		let maxMs = 0
		for (const v of this.lags) {
			if (v > maxMs) maxMs = v
		}
		return {
			sampleCount: this.lags.length,
			p50Ms: Number((quantile(this.lags, 0.5) ?? 0).toFixed(3)),
			p99Ms: Number((quantile(this.lags, 0.99) ?? 0).toFixed(3)),
			maxMs: Number(maxMs.toFixed(3)),
		}
	}
}
