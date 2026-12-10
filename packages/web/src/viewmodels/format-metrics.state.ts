export function formatRatePct(rate: number | null | undefined, digits = 2): string {
	if (rate === null || rate === undefined || !Number.isFinite(rate)) return '—'
	return `${(rate * 100).toFixed(digits)}%`
}

export function formatPctValue(pct: number | null | undefined, digits = 1): string {
	if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—'
	return `${pct.toFixed(digits)}%`
}

export function formatNormalizedErasurePct(ne: number | null | undefined): string {
	if (ne === null || ne === undefined || !Number.isFinite(ne)) return '—'
	return `${(ne * 100).toFixed(1)}%`
}

export function formatLatencyMs(ms: number | null | undefined): string {
	if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—'
	return `${Math.round(ms)}ms`
}
