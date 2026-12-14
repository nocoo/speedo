import type { SuiteSourceStatus } from '@speedo/shared'

export type SuiteSourceBadgeTone = 'success' | 'warning' | 'danger' | 'neutral'

export interface SuiteSourcesSummary {
	totalSources: number
	externalCount: number
	enabledExternalCount: number
	builtinSuiteCount: number
	externalSuiteCount: number
	missingCount: number
}

export interface FolderBreadcrumbSegment {
	label: string
	path: string
}

export function summarizeSuiteSources(sources: readonly SuiteSourceStatus[]): SuiteSourcesSummary {
	let externalCount = 0
	let enabledExternalCount = 0
	let builtinSuiteCount = 0
	let externalSuiteCount = 0
	let missingCount = 0

	for (const src of sources) {
		if (src.kind === 'builtin') {
			builtinSuiteCount += src.suiteCount
		} else {
			externalCount++
			if (src.enabled) {
				enabledExternalCount++
				externalSuiteCount += src.suiteCount
			}
		}
		if (src.enabled && !src.exists) {
			missingCount++
		}
	}

	return {
		totalSources: sources.length,
		externalCount,
		enabledExternalCount,
		builtinSuiteCount,
		externalSuiteCount,
		missingCount,
	}
}

export function deriveSuiteSourceTone(source: SuiteSourceStatus): SuiteSourceBadgeTone {
	if (!source.enabled) return 'neutral'
	if (!source.exists || source.error) return 'danger'
	if (source.suiteCount === 0) return 'warning'
	return 'success'
}

export function formatSourceShortPath(fullPath: string): string {
	const trimmed = fullPath.trim()
	if (!trimmed) return ''
	return trimmed.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~')
}

export function deriveDefaultSourceLabel(rawPath: string): string {
	const trimmed = rawPath.trim()
	if (!trimmed) return 'Suites'
	if (trimmed === '/') return '/'
	const cleaned = trimmed.replace(/[\\/]+$/, '')
	if (!cleaned) return '/'
	const parts = cleaned.split(/[\\/]/).filter(Boolean)
	const tail = parts[parts.length - 1] ?? cleaned
	if (tail === 'suites' && parts.length >= 2) {
		return parts[parts.length - 2] ?? tail
	}
	return tail
}

export function buildFolderBreadcrumbs(currentPath: string): FolderBreadcrumbSegment[] {
	const cleaned = currentPath.trim()
	if (!cleaned) return []
	if (cleaned === '/') return [{ label: '/', path: '/' }]
	const normalized = cleaned.replace(/\/+$/, '')
	const parts = normalized.split('/').filter(Boolean)
	const out: FolderBreadcrumbSegment[] = [{ label: '/', path: '/' }]
	let acc = ''
	for (const part of parts) {
		acc = `${acc}/${part}`
		out.push({ label: part, path: acc })
	}
	return out
}
