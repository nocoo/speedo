import type { AuditTag, BadCaseEditBreakdown } from '@speedo/shared'

export type BadCaseBucketTab = 'redlines' | 'format_divergence' | 'entities' | 'confusions'

export interface EditMixSegments {
	subPct: number
	delPct: number
	insPct: number
	totalEdits: number
}

export function computeEditMixSegments(breakdown: BadCaseEditBreakdown): EditMixSegments {
	const total = breakdown.totalEdits
	if (total <= 0) {
		return { subPct: 0, delPct: 0, insPct: 0, totalEdits: 0 }
	}
	return {
		subPct: Number(((breakdown.substitutions / total) * 100).toFixed(1)),
		delPct: Number(((breakdown.deletions / total) * 100).toFixed(1)),
		insPct: Number(((breakdown.insertions / total) * 100).toFixed(1)),
		totalEdits: total,
	}
}

export const AUDIT_TAG_OPTIONS: Array<{
	value: AuditTag
	label: string
	description: string
}> = [
	{
		value: 'confirmed_model_bug',
		label: 'Confirmed Model Bug',
		description: 'Acoustic error, missed entity, hallucination, or looping caused by ASR model.',
	},
	{
		value: 'dirty_ground_truth',
		label: 'Dirty Ground Truth',
		description: 'Reference text in dataset needs correction on disk via CLI/skill.',
	},
	{
		value: 'norm_missing_rule',
		label: 'Normalizer Rule Gap',
		description: 'Spoken-equivalent text flagged due to missing ITN/number expansion rule.',
	},
]

export function formatAuditTagLabel(tag: AuditTag | null | undefined): string {
	if (!tag) return 'Unreviewed'
	return AUDIT_TAG_OPTIONS.find((o) => o.value === tag)?.label ?? tag
}
