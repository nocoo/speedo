import type { AuditTag } from '@speedo/shared'

export type BadCaseBucketTab = 'redlines' | 'format_divergence' | 'entities' | 'confusions'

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
