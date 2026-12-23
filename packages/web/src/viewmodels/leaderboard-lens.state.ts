import type { DatasetCatalogEntry } from '@speedo/shared'

import { type Locale, type MessageKey, translate } from '../i18n/index.ts'
import type { OperatingRegimeDefinition } from './leaderboard-insights.state.ts'

export type FocusLensId = 'en' | 'zh' | 'ja' | 'meetings' | 'redline'
export type LeaderboardLensId = 'overall' | FocusLensId

const FOCUS_LENS_ORDER: readonly FocusLensId[] = ['en', 'zh', 'ja', 'meetings', 'redline']

export const LENS_LABEL_KEYS: Record<LeaderboardLensId, MessageKey> = {
	overall: 'leaderboard.lens.overall',
	en: 'leaderboard.lens.en',
	zh: 'leaderboard.lens.zh',
	ja: 'leaderboard.lens.ja',
	meetings: 'leaderboard.lens.meetings',
	redline: 'leaderboard.lens.redline',
}

export interface FocusLensOption {
	id: FocusLensId
	datasetId: string
	sampleCount: number
	description: string
}

export function isFocusSuite(dataset: DatasetCatalogEntry): boolean {
	return dataset.datasetId.startsWith('focus-') || (dataset.composedFrom?.length ?? 0) > 0
}

function focusLensOf(datasetId: string): FocusLensId | null {
	for (const id of FOCUS_LENS_ORDER) {
		if (datasetId.startsWith(`focus-${id}-`)) return id
	}
	return null
}

export function resolveFocusLensOptions(
	datasets: readonly DatasetCatalogEntry[],
): FocusLensOption[] {
	const latest = new Map<FocusLensId, DatasetCatalogEntry>()
	for (const ds of datasets) {
		const lens = focusLensOf(ds.datasetId)
		if (!lens) continue
		const cur = latest.get(lens)
		if (!cur || ds.datasetId.localeCompare(cur.datasetId, undefined, { numeric: true }) > 0) {
			latest.set(lens, ds)
		}
	}
	return FOCUS_LENS_ORDER.flatMap((id) => {
		const ds = latest.get(id)
		return ds
			? [
					{
						id,
						datasetId: ds.datasetId,
						sampleCount: ds.sampleCount,
						description: ds.description ?? '',
					},
				]
			: []
	})
}

export function focusLensPrimaryMetric(id: FocusLensId): 'mer' | 'false_emission' {
	return id === 'redline' ? 'false_emission' : 'mer'
}

export function buildFocusRegimes(
	options: readonly FocusLensOption[],
	locale: Locale = 'en',
): OperatingRegimeDefinition[] {
	return options.map((opt) => {
		const label = translate(locale, LENS_LABEL_KEYS[opt.id])
		return {
			id: `focus_${opt.id}`,
			label,
			shortLabel: label,
			description: opt.description,
			vocabMode: 'baseline',
			datasetIds: [opt.datasetId],
			primaryMetric: focusLensPrimaryMetric(opt.id),
			lensId: opt.id,
		}
	})
}

export function computeCappedAxisMax(values: readonly number[]): number | null {
	const sorted = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b)
	if (sorted.length < 4) return null
	const max = sorted[sorted.length - 1] ?? 0
	const p90 = sorted[Math.floor((sorted.length - 1) * 0.9)] ?? max
	const cap = Math.ceil((p90 * 1.25) / 10) * 10
	return max > cap ? cap : null
}
