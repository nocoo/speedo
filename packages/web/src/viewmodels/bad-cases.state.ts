import type { AuditTag, BadCaseEditBreakdown } from '@speedo/shared'

import { type Locale, translate } from '../i18n/index.ts'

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

export function getAuditTagOptions(locale: Locale = 'en'): Array<{
	value: AuditTag
	label: string
	description: string
}> {
	return [
		{
			value: 'confirmed_model_bug',
			label: translate(locale, 'badcases.auditTag.confirmedModelBug'),
			description: translate(locale, 'badcases.auditTag.confirmedModelBugDesc'),
		},
		{
			value: 'dirty_ground_truth',
			label: translate(locale, 'badcases.auditTag.dirtyGroundTruth'),
			description: translate(locale, 'badcases.auditTag.dirtyGroundTruthDesc'),
		},
		{
			value: 'norm_missing_rule',
			label: translate(locale, 'badcases.auditTag.normMissingRule'),
			description: translate(locale, 'badcases.auditTag.normMissingRuleDesc'),
		},
	]
}

export const AUDIT_TAG_OPTIONS: Array<{
	value: AuditTag
	label: string
	description: string
}> = getAuditTagOptions('en')

export function formatAuditTagLabel(
	tag: AuditTag | null | undefined,
	locale: Locale = 'en',
): string {
	if (!tag) return translate(locale, 'badcases.auditTag.unreviewed')
	return getAuditTagOptions(locale).find((o) => o.value === tag)?.label ?? tag
}
