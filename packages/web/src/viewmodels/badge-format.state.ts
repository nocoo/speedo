import type { HotwordMechanism, ProviderCapabilities } from '@speedo/shared'

export type BadgeToneValue = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

function formatCompactCount(n: number): string {
	if (n >= 1000 && n % 1000 === 0) return `${n / 1000}k`
	return n.toLocaleString('en-US')
}

export function formatHotwordMechanismLabel(mechanism: HotwordMechanism | undefined): string {
	switch (mechanism) {
		case 'phrase_list':
			return 'Native Phrase List'
		case 'custom_vocabulary':
			return 'Custom Vocabulary'
		case 'initial_prompt':
			return 'Decoder Initial Prompt'
		case 'prompt':
			return 'Prompt Conditioning'
		default:
			return 'Not Supported'
	}
}

export function formatHotwordCapacityShort(capabilities: ProviderCapabilities): string {
	if (!capabilities.supportsContextualBiasing) return 'No Vocab'
	if (capabilities.hotwordMaxTerms && capabilities.hotwordMaxTerms > 0) {
		return `Vocab · ${formatCompactCount(capabilities.hotwordMaxTerms)}`
	}
	if (capabilities.hotwordMechanism === 'initial_prompt') return 'Vocab · 224 tok'
	if (capabilities.hotwordMechanism === 'prompt') return 'Vocab · Prompt'
	return 'Vocab'
}

export function formatHotwordCapacityFull(capabilities: ProviderCapabilities): string {
	if (!capabilities.supportsContextualBiasing) return 'Not Supported'
	const limit =
		capabilities.hotwordLimitLabel ??
		(capabilities.hotwordMaxTerms && capabilities.hotwordMaxTerms > 0
			? `Up to ${capabilities.hotwordMaxTerms.toLocaleString('en-US')} terms`
			: 'Context Prompt')
	const mech = capabilities.hotwordMechanism
		? formatHotwordMechanismLabel(capabilities.hotwordMechanism)
		: null
	return mech ? `Supported · ${limit} (${mech})` : `Supported · ${limit}`
}

const ACRONYMS = new Set([
	'OK',
	'LLM',
	'MLX',
	'ASR',
	'ITN',
	'MFA',
	'HTTP',
	'WS',
	'WAV',
	'AI',
	'WER',
	'MER',
	'CER',
	'HW',
])

function formatTitleToken(raw: string): string {
	const cleaned = raw.trim()
	if (!cleaned) return ''
	return cleaned
		.split(/[_-\s]+/)
		.filter(Boolean)
		.map((part) => {
			const upper = part.toUpperCase()
			if (ACRONYMS.has(upper)) return upper
			return `${part.slice(0, 1).toUpperCase()}${part.slice(1).toLowerCase()}`
		})
		.join(' ')
}

export function formatRunStatusLabel(status: string): string {
	switch (status.toLowerCase()) {
		case 'completed':
			return 'Completed'
		case 'running':
			return 'Running'
		case 'pending':
			return 'Pending'
		case 'starting':
			return 'Starting'
		case 'failed':
			return 'Failed'
		case 'harness_saturated':
			return 'Harness Saturated'
		case 'idle':
			return 'Idle'
		default:
			return formatTitleToken(status)
	}
}

export function getRunStatusTone(status: string): BadgeToneValue {
	switch (status.toLowerCase()) {
		case 'completed':
			return 'success'
		case 'running':
		case 'starting':
			return 'info'
		case 'harness_saturated':
			return 'warning'
		case 'failed':
			return 'danger'
		default:
			return 'neutral'
	}
}

export function formatCallStatusLabel(status: string): string {
	switch (status.toLowerCase()) {
		case 'ok':
			return 'OK'
		case 'empty':
			return 'Empty'
		case 'timeout':
			return 'Timeout'
		case 'error':
			return 'Error'
		default:
			return formatTitleToken(status)
	}
}

export function getCallStatusTone(status: string): BadgeToneValue {
	switch (status.toLowerCase()) {
		case 'ok':
			return 'success'
		case 'empty':
			return 'warning'
		case 'timeout':
		case 'error':
			return 'danger'
		default:
			return 'neutral'
	}
}

export function formatEvalModeLabel(mode: string): string {
	switch (mode.toLowerCase()) {
		case 'streaming':
		case 'stream':
			return 'Streaming'
		case 'batch':
			return 'Batch'
		default:
			return formatTitleToken(mode)
	}
}

export function formatLocationLabel(location: string): string {
	switch (location.toLowerCase()) {
		case 'local':
			return 'Local'
		case 'cloud':
			return 'Cloud'
		default:
			return formatTitleToken(location)
	}
}

export function formatLanguageBadgeLabel(language: string, isNonSpeech?: boolean): string {
	if (isNonSpeech || language.trim().toLowerCase() === 'none') {
		return 'Non-Speech'
	}
	return language.trim().toUpperCase()
}

export function formatSourceKindLabel(sourceKind: string): string {
	switch (sourceKind.toLowerCase()) {
		case 'dataset_sample':
			return 'Suite Case'
		case 'upload_wav':
			return 'WAV Upload'
		case 'mic_recording':
			return 'Mic Recording'
		default:
			return formatTitleToken(sourceKind)
	}
}

export function formatVerdictLabel(verdict: string): string {
	switch (verdict.toLowerCase()) {
		case 'pass':
			return 'Pass'
		case 'conditional':
			return 'Conditional'
		case 'fail':
			return 'Fail'
		case 'comparative':
			return 'Comparative'
		case 'statistically_better':
			return 'Statistically Better'
		case 'statistically_worse':
			return 'Statistically Worse'
		case 'not_significant':
			return 'Not Significant'
		case 'win':
			return 'Win'
		case 'tie':
			return 'Tie'
		case 'loss':
			return 'Loss'
		default:
			return formatRunStatusLabel(verdict)
	}
}

export function formatSeverityLabel(severity: string): string {
	switch (severity.toLowerCase()) {
		case 'high':
			return 'High'
		case 'medium':
			return 'Medium'
		case 'low':
			return 'Low'
		default:
			return formatTitleToken(severity)
	}
}

export function formatEvalScopeLabel(scope: string): string {
	switch (scope.toLowerCase()) {
		case 'run':
			return 'Run'
		case 'group':
			return 'Group'
		default:
			return formatTitleToken(scope)
	}
}

export function formatStreamEventLabel(eventType: string): string {
	switch (eventType.toLowerCase()) {
		case 'partial':
			return 'Partial'
		case 'final':
			return 'Final'
		case 'endpoint':
			return 'Endpoint'
		case 'error':
			return 'Error'
		default:
			return formatTitleToken(eventType)
	}
}

export function formatKeySourceLabel(source: string | undefined): string {
	if (!source) return 'Not Set'
	switch (source.toLowerCase()) {
		case 'file':
			return 'Larky File'
		case 'magpie':
			return 'Magpie'
		case 'env':
			return 'Env'
		case 'settings':
			return 'Settings'
		case 'none':
			return 'Not Set'
		default:
			return formatTitleToken(source)
	}
}

export function formatRootCauseCategoryLabel(category: string): string {
	switch (category.toLowerCase()) {
		case 'acoustic':
			return 'Acoustic'
		case 'codeswitch':
			return 'Code-Switch'
		case 'entity_hotword':
			return 'Entity & Hotword'
		case 'itn_punctuation':
			return 'ITN & Punctuation'
		case 'streaming_endpoint':
			return 'Streaming Endpoint'
		case 'guardrail':
			return 'Guardrail'
		default:
			return formatTitleToken(category)
	}
}

export function formatModelTagLabel(tag: string): string {
	return formatTitleToken(tag)
}
