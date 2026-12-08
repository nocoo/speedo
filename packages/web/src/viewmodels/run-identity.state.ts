import type { TagColor } from '@nocoo/basalt/components/tag-badge'
import type { EvalRunRecord } from '@speedo/shared'

export const RUN_COLOR_PALETTE = [
	'blue',
	'violet',
	'teal',
	'amber',
	'rose',
	'info',
	'success',
	'warning',
] as const satisfies readonly TagColor[]

export function hashRunColor(runId: string): (typeof RUN_COLOR_PALETTE)[number] {
	let hash = 0x811c9dc5
	for (let i = 0; i < runId.length; i += 1) {
		hash = Math.imul(hash ^ runId.charCodeAt(i), 16777619)
	}
	return RUN_COLOR_PALETTE[(hash >>> 0) % RUN_COLOR_PALETTE.length] ?? 'blue'
}

export function formatShortRunId(runId: string): string {
	const structured = runId.match(/^run_\d{14}_([a-zA-Z0-9]+)$/)
	if (structured?.[1]) {
		return `#${structured[1]}`
	}
	if (runId.length > 8) {
		return `#${runId.slice(-6)}`
	}
	return `#${runId}`
}

function pad2(n: number): string {
	return String(n).padStart(2, '0')
}

export function formatRunTimestamp(isoOrId: string, fallbackRunId?: string): string {
	let date: Date | null = null
	if (isoOrId) {
		const parsed = new Date(isoOrId)
		if (!Number.isNaN(parsed.getTime())) {
			date = parsed
		}
	}
	if (!date && fallbackRunId) {
		const match = fallbackRunId.match(/^run_(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_/)
		if (match) {
			const [, y, m, d, hh, mm, ss] = match
			const utcDate = new Date(
				Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)),
			)
			if (!Number.isNaN(utcDate.getTime())) {
				date = utcDate
			}
		}
	}
	if (!date) return '—'
	return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function hasHotwordsConfig(run: Pick<EvalRunRecord, 'invokeConfig'>): boolean {
	return Boolean(run.invokeConfig?.hotwords && run.invokeConfig.hotwords.length > 0)
}
