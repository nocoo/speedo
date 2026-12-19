import type { HotwordMechanism, ProviderCapabilities } from '@speedo/shared'

import { type Locale, type MessageKey, translate } from '../i18n/index.ts'

export type BadgeToneValue = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

function formatCompactCount(n: number): string {
	if (n >= 1000 && n % 1000 === 0) return `${n / 1000}k`
	return n.toLocaleString('en-US')
}

const HOTWORD_MECH_KEYS: Record<string, MessageKey> = {
	phrase_list: 'badge.hotword.mech.phraseList',
	custom_vocabulary: 'badge.hotword.mech.customVocabulary',
	initial_prompt: 'badge.hotword.mech.initialPrompt',
	prompt: 'badge.hotword.mech.prompt',
}

export function formatHotwordMechanismLabel(
	mechanism: HotwordMechanism | undefined,
	locale: Locale = 'en',
): string {
	const key = mechanism ? HOTWORD_MECH_KEYS[mechanism] : undefined
	return translate(locale, key ?? 'badge.hotword.mech.notSupported')
}

export function formatHotwordCapacityShort(
	capabilities: ProviderCapabilities,
	locale: Locale = 'en',
): string {
	if (!capabilities.supportsContextualBiasing) return translate(locale, 'badge.hotword.noVocab')
	if (capabilities.hotwordMaxTerms && capabilities.hotwordMaxTerms > 0) {
		return translate(locale, 'badge.hotword.vocabCount', {
			count: formatCompactCount(capabilities.hotwordMaxTerms),
		})
	}
	if (capabilities.hotwordMechanism === 'initial_prompt') {
		return translate(locale, 'badge.hotword.vocabTokens')
	}
	if (capabilities.hotwordMechanism === 'prompt') {
		return translate(locale, 'badge.hotword.vocabPrompt')
	}
	return translate(locale, 'badge.hotword.vocabDefault')
}

export function formatHotwordCapacityFull(
	capabilities: ProviderCapabilities,
	locale: Locale = 'en',
): string {
	if (!capabilities.supportsContextualBiasing) {
		return translate(locale, 'badge.hotword.mech.notSupported')
	}
	const limit =
		capabilities.hotwordLimitLabel ??
		(capabilities.hotwordMaxTerms && capabilities.hotwordMaxTerms > 0
			? translate(locale, 'badge.hotword.upToTerms', {
					count: capabilities.hotwordMaxTerms.toLocaleString('en-US'),
				})
			: translate(locale, 'badge.hotword.contextPrompt'))
	const mech = capabilities.hotwordMechanism
		? formatHotwordMechanismLabel(capabilities.hotwordMechanism, locale)
		: null
	return mech
		? translate(locale, 'badge.hotword.supportedWithMech', { limit, mech })
		: translate(locale, 'badge.hotword.supported', { limit })
}

const ACRONYMS = new Set([
	'OK',
	'LLM',
	'MLX',
	'ASR',
	'TTS',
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
	'TN',
	'LUFS',
	'SNR',
	'MOS',
	'RTF',
	'TTFA',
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

function translateMappedLabel(
	raw: string,
	map: Record<string, MessageKey>,
	locale: Locale,
	fallback: (value: string, loc: Locale) => string = (value) => formatTitleToken(value),
): string {
	const key = map[raw.toLowerCase()]
	return key ? translate(locale, key) : fallback(raw, locale)
}

const RUN_STATUS_KEYS: Record<string, MessageKey> = {
	completed: 'badge.runStatus.completed',
	running: 'badge.runStatus.running',
	pending: 'badge.runStatus.pending',
	starting: 'badge.runStatus.starting',
	failed: 'badge.runStatus.failed',
	harness_saturated: 'badge.runStatus.harnessSaturated',
	idle: 'badge.runStatus.idle',
}

export function formatRunStatusLabel(status: string, locale: Locale = 'en'): string {
	return translateMappedLabel(status, RUN_STATUS_KEYS, locale)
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

const CALL_STATUS_KEYS: Record<string, MessageKey> = {
	ok: 'badge.callStatus.ok',
	empty: 'badge.callStatus.empty',
	timeout: 'badge.callStatus.timeout',
	error: 'badge.callStatus.error',
}

export function formatCallStatusLabel(status: string, locale: Locale = 'en'): string {
	return translateMappedLabel(status, CALL_STATUS_KEYS, locale)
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

const EVAL_MODE_KEYS: Record<string, MessageKey> = {
	streaming: 'badge.evalMode.streaming',
	stream: 'badge.evalMode.streaming',
	batch: 'badge.evalMode.batch',
	sync: 'badge.evalMode.sync',
	async_longform: 'badge.evalMode.asyncLongform',
}

export function formatEvalModeLabel(mode: string): string
export function formatEvalModeLabel(mode: string, locale: Locale): string
export function formatEvalModeLabel(mode: string, locale: Locale = 'en'): string {
	// Guard against Array.prototype.map passing index as second argument.
	const safeLocale: Locale = locale === 'zh' || locale === 'en' ? locale : 'en'
	return translateMappedLabel(mode, EVAL_MODE_KEYS, safeLocale)
}

const LOCATION_KEYS: Record<string, MessageKey> = {
	local: 'badge.location.local',
	cloud: 'badge.location.cloud',
}

export function formatLocationLabel(location: string, locale: Locale = 'en'): string {
	return translateMappedLabel(location, LOCATION_KEYS, locale)
}

export function formatLanguageBadgeLabel(
	language: string,
	isNonSpeech?: boolean,
	locale: Locale = 'en',
): string {
	if (isNonSpeech || language.trim().toLowerCase() === 'none') {
		return translate(locale, 'badge.language.nonSpeech')
	}
	return language.trim().toUpperCase()
}

const SOURCE_KIND_KEYS: Record<string, MessageKey> = {
	dataset_sample: 'badge.sourceKind.datasetSample',
	upload_wav: 'badge.sourceKind.uploadWav',
	mic_recording: 'badge.sourceKind.micRecording',
}

export function formatSourceKindLabel(sourceKind: string, locale: Locale = 'en'): string {
	return translateMappedLabel(sourceKind, SOURCE_KIND_KEYS, locale)
}

const VERDICT_KEYS: Record<string, MessageKey> = {
	pass: 'badge.verdict.pass',
	conditional: 'badge.verdict.conditional',
	fail: 'badge.verdict.fail',
	comparative: 'badge.verdict.comparative',
	statistically_better: 'badge.verdict.statisticallyBetter',
	statistically_worse: 'badge.verdict.statisticallyWorse',
	not_significant: 'badge.verdict.notSignificant',
	win: 'badge.verdict.win',
	tie: 'badge.verdict.tie',
	loss: 'badge.verdict.loss',
}

export function formatVerdictLabel(verdict: string, locale: Locale = 'en'): string {
	return translateMappedLabel(verdict, VERDICT_KEYS, locale, formatRunStatusLabel)
}

const SEVERITY_KEYS: Record<string, MessageKey> = {
	high: 'badge.severity.high',
	medium: 'badge.severity.medium',
	low: 'badge.severity.low',
}

export function formatSeverityLabel(severity: string, locale: Locale = 'en'): string {
	return translateMappedLabel(severity, SEVERITY_KEYS, locale)
}

const EVAL_SCOPE_KEYS: Record<string, MessageKey> = {
	run: 'badge.evalScope.run',
	group: 'badge.evalScope.group',
}

export function formatEvalScopeLabel(scope: string, locale: Locale = 'en'): string {
	return translateMappedLabel(scope, EVAL_SCOPE_KEYS, locale)
}

const STREAM_EVENT_KEYS: Record<string, MessageKey> = {
	partial: 'badge.streamEvent.partial',
	final: 'badge.streamEvent.final',
	endpoint: 'badge.streamEvent.endpoint',
	error: 'badge.streamEvent.error',
}

export function formatStreamEventLabel(eventType: string, locale: Locale = 'en'): string {
	return translateMappedLabel(eventType, STREAM_EVENT_KEYS, locale)
}

const KEY_SOURCE_KEYS: Record<string, MessageKey> = {
	file: 'badge.keySource.file',
	magpie: 'badge.keySource.magpie',
	env: 'badge.keySource.env',
	settings: 'badge.keySource.settings',
	none: 'badge.keySource.notSet',
}

export function formatKeySourceLabel(source: string | undefined, locale: Locale = 'en'): string {
	if (!source) return translate(locale, 'badge.keySource.notSet')
	return translateMappedLabel(source, KEY_SOURCE_KEYS, locale)
}

const ROOT_CAUSE_KEYS: Record<string, MessageKey> = {
	acoustic: 'badge.rootCause.acoustic',
	codeswitch: 'badge.rootCause.codeswitch',
	entity_hotword: 'badge.rootCause.entityHotword',
	itn_punctuation: 'badge.rootCause.itnPunctuation',
	streaming_endpoint: 'badge.rootCause.streamingEndpoint',
	guardrail: 'badge.rootCause.guardrail',
}

export function formatRootCauseCategoryLabel(category: string, locale: Locale = 'en'): string {
	return translateMappedLabel(category, ROOT_CAUSE_KEYS, locale)
}

export function formatModelTagLabel(tag: string): string {
	return formatTitleToken(tag)
}

export function formatTtsSliceLabel(slice: string): string {
	return formatTitleToken(slice)
}

export function formatTtsDefectLabel(flag: string): string {
	return formatTitleToken(flag)
}
