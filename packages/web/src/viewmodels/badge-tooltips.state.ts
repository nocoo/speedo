import type { ProviderCapabilities } from '@speedo/shared'

import { type Locale, type MessageKey, translate } from '../i18n/index.ts'
import {
	formatDiarizationFull,
	formatExclusionsLabel,
	formatSampleRates,
} from './badge-format.state.ts'
import type { RunVocabInfo } from './run-identity.state.ts'

const METRIC_LABEL_KEYS: Record<string, MessageKey> = {
	TTFT: 'tooltip.metric.ttft',
	P90: 'tooltip.metric.p90',
	WFC: 'tooltip.metric.wfc',
	NE: 'tooltip.metric.ne',
	Wall: 'tooltip.metric.wall',
	'Best MER': 'tooltip.metric.bestMer',
	t: 'tooltip.metric.t',
	Sent: 'tooltip.metric.sent',
	Rev: 'tooltip.metric.rev',
	Erased: 'tooltip.metric.erased',
}

const SLICE_KEYS: Record<string, MessageKey> = {
	en_mfa_latency: 'tooltip.slice.enMfaLatency',
	zhen_codeswitch: 'tooltip.slice.zhenCodeswitch',
	entity_and_itn: 'tooltip.slice.entityAndItn',
	multilingual_parallel: 'tooltip.slice.multilingualParallel',
	redline_and_longform: 'tooltip.slice.redlineAndLongform',
}

const UNEXPECTED_BEHAVIOR_KEYS: Record<string, MessageKey> = {
	RepeatingInput: 'tooltip.unexpected.repeatingInput',
	NoMeaningfulOutput: 'tooltip.unexpected.noMeaningfulOutput',
	Hallucination: 'tooltip.unexpected.hallucination',
	IncorrectLanguage: 'tooltip.unexpected.incorrectLanguage',
	PrematureCutoff: 'tooltip.unexpected.prematureCutoff',
}

const AUDIT_TAG_KEYS: Record<string, MessageKey> = {
	dirty_ground_truth: 'tooltip.auditTag.dirtyGroundTruth',
	norm_missing_rule: 'tooltip.auditTag.normMissingRule',
	confirmed_model_bug: 'tooltip.auditTag.confirmedModelBug',
}

const REDLINE_REASON_KEYS: Record<string, MessageKey> = {
	'Empty Hypothesis': 'tooltip.redlineReason.emptyHypothesis',
	'False Emission (Non-Speech Hallucination)': 'tooltip.redlineReason.falseEmission',
	'5-Gram Looping': 'tooltip.redlineReason.looping',
	'Premature Cutoff / Tail-3 Truncation': 'tooltip.redlineReason.prematureCutoff',
}

const VERDICT_KEYS: Record<string, MessageKey> = {
	pass: 'tooltip.verdict.pass',
	conditional: 'tooltip.verdict.conditional',
	fail: 'tooltip.verdict.fail',
	comparative: 'tooltip.verdict.comparative',
	statistically_better: 'tooltip.verdict.statisticallyBetter',
	statistically_worse: 'tooltip.verdict.statisticallyWorse',
	not_significant: 'tooltip.verdict.notSignificant',
	win: 'tooltip.verdict.win',
	tie: 'tooltip.verdict.tie',
	loss: 'tooltip.verdict.loss',
}

const ROOT_CAUSE_KEYS: Record<string, MessageKey> = {
	acoustic: 'tooltip.rootCause.acoustic',
	codeswitch: 'tooltip.rootCause.codeswitch',
	entity_hotword: 'tooltip.rootCause.entityHotword',
	itn_punctuation: 'tooltip.rootCause.itnPunctuation',
	streaming_endpoint: 'tooltip.rootCause.streamingEndpoint',
	guardrail: 'tooltip.rootCause.guardrail',
}

const CALL_STATUS_KEYS: Record<string, MessageKey> = {
	ok: 'tooltip.callStatus.ok',
	empty: 'tooltip.callStatus.empty',
	timeout: 'tooltip.callStatus.timeout',
	error: 'tooltip.callStatus.error',
	completed: 'tooltip.callStatus.completed',
	running: 'tooltip.callStatus.running',
	failed: 'tooltip.callStatus.failed',
	harness_saturated: 'tooltip.callStatus.harnessSaturated',
}

const LANGUAGE_KEYS: Record<string, MessageKey> = {
	en: 'tooltip.language.en',
	zh: 'tooltip.language.zh',
	'zh-en': 'tooltip.language.zhEn',
	ja: 'tooltip.language.ja',
	fr: 'tooltip.language.fr',
	es: 'tooltip.language.es',
}

const SOURCE_KIND_KEYS: Record<string, MessageKey> = {
	dataset_sample: 'tooltip.sourceKind.datasetSample',
	upload_wav: 'tooltip.sourceKind.uploadWav',
	mic_recording: 'tooltip.sourceKind.micRecording',
}

const EDIT_OP_KEYS: Record<string, MessageKey> = {
	sub: 'tooltip.editOp.sub',
	del: 'tooltip.editOp.del',
	ins: 'tooltip.editOp.ins',
}

const STREAM_EVENT_KEYS: Record<string, MessageKey> = {
	partial: 'tooltip.streamEvent.partial',
	final: 'tooltip.streamEvent.final',
	endpoint: 'tooltip.streamEvent.endpoint',
	error: 'tooltip.streamEvent.error',
}

export function describeMerTooltip(
	prefix?: string,
	pct?: number | null,
	locale: Locale = 'en',
): string {
	const trackKey: MessageKey =
		prefix === 'Uni'
			? 'tooltip.mer.trackUni'
			: prefix === 'Rule' || prefix === 'Norm'
				? 'tooltip.mer.trackRule'
				: prefix === 'Fmt'
					? 'tooltip.mer.trackFmt'
					: 'tooltip.mer.trackDefault'
	const trackDesc = translate(locale, trackKey)

	if (pct === null || pct === undefined || !Number.isFinite(pct)) {
		return translate(locale, 'tooltip.mer.na', { trackDesc })
	}
	const levelKey: MessageKey =
		pct <= 5
			? 'tooltip.mer.levelExcellent'
			: pct <= 15
				? 'tooltip.mer.levelModerate'
				: 'tooltip.mer.levelHigh'
	return translate(locale, 'tooltip.mer.value', {
		trackDesc,
		pct: pct.toFixed(2),
		level: translate(locale, levelKey),
	})
}

export function describeMetricLabelTooltip(
	label: string,
	locale: Locale = 'en',
): string | undefined {
	const key = METRIC_LABEL_KEYS[label]
	return key ? translate(locale, key) : undefined
}

export function describeNormalizerTooltip(version: string, locale: Locale = 'en'): string {
	return translate(locale, 'tooltip.normalizer', { version })
}

export function describeLoopLagTooltip(
	health: 'idle' | 'healthy' | 'elevated' | 'saturated',
	p99Ms: number | null,
	locale: Locale = 'en',
): string {
	const stateKey: MessageKey =
		health === 'saturated'
			? 'tooltip.loopLag.saturated'
			: health === 'elevated'
				? 'tooltip.loopLag.elevated'
				: health === 'healthy'
					? 'tooltip.loopLag.healthy'
					: 'tooltip.loopLag.idle'
	const value =
		p99Ms !== null ? translate(locale, 'tooltip.loopLag.p99', { ms: p99Ms.toFixed(1) }) : ''
	return translate(locale, 'tooltip.loopLag.body', {
		value,
		state: translate(locale, stateKey),
	})
}

export function describeMfaTooltip(count?: number, locale: Locale = 'en'): string {
	const detail = count !== undefined ? translate(locale, 'tooltip.mfa.withCount', { count }) : ''
	return translate(locale, 'tooltip.mfa.base', { detail })
}

export function describeParetoTooltip(locale: Locale = 'en'): string {
	return translate(locale, 'tooltip.pareto')
}

export function describeScore5Tooltip(score5: number, locale: Locale = 'en'): string {
	return translate(locale, 'tooltip.score5', { score: score5.toFixed(2) })
}

export function describeRtfxTooltip(rtfx: number, locale: Locale = 'en'): string {
	return translate(locale, 'tooltip.rtfx', {
		rtfx: rtfx.toFixed(2),
		rtfxShort: rtfx.toFixed(1),
		secPerMin: (60 / Math.max(rtfx, 0.01)).toFixed(1),
	})
}

export function describeModeTooltip(mode: string, locale: Locale = 'en'): string {
	if (mode === 'streaming' || mode === 'stream') {
		return translate(locale, 'tooltip.mode.streaming')
	}
	return translate(locale, 'tooltip.mode.batch')
}

export function describeHotwordsTooltip(info?: RunVocabInfo | null, locale: Locale = 'en'): string {
	if (!info || !info.hasVocab) {
		return translate(locale, 'tooltip.hotwords.noVocab')
	}
	const srcKey: MessageKey =
		info.source === 'suite_glossary'
			? 'tooltip.hotwords.sourceGlossary'
			: info.source === 'suite_glossary+custom'
				? 'tooltip.hotwords.sourceGlossaryCustom'
				: 'tooltip.hotwords.sourceCustom'
	const preview =
		info.previewTerms.length > 0
			? translate(locale, 'tooltip.hotwords.preview', {
					terms: info.previewTerms.join(', '),
					ellipsis: info.count > info.previewTerms.length ? '…' : '',
				})
			: ''
	return translate(locale, 'tooltip.hotwords.enabled', {
		source: translate(locale, srcKey),
		count: info.count,
		preview,
	})
}

export function describeLocationTooltip(
	location: 'cloud' | 'local',
	locale: Locale = 'en',
): string {
	return translate(
		locale,
		location === 'local' ? 'tooltip.location.local' : 'tooltip.location.cloud',
	)
}

const CAP_KEYS: Record<
	'batch' | 'streaming' | 'partials' | 'hotwords',
	{ name: MessageKey; yes: MessageKey; no: MessageKey }
> = {
	batch: {
		name: 'tooltip.cap.batchName',
		yes: 'tooltip.cap.batchYes',
		no: 'tooltip.cap.batchNo',
	},
	streaming: {
		name: 'tooltip.cap.streamingName',
		yes: 'tooltip.cap.streamingYes',
		no: 'tooltip.cap.streamingNo',
	},
	partials: {
		name: 'tooltip.cap.partialsName',
		yes: 'tooltip.cap.partialsYes',
		no: 'tooltip.cap.partialsNo',
	},
	hotwords: {
		name: 'tooltip.cap.hotwordsName',
		yes: 'tooltip.cap.hotwordsYes',
		no: 'tooltip.cap.hotwordsNo',
	},
}

export function describeProviderCapabilityTooltip(
	cap: 'batch' | 'streaming' | 'partials' | 'hotwords',
	supported: boolean,
	capabilities?: ProviderCapabilities,
	locale: Locale = 'en',
): string {
	if (cap === 'hotwords' && capabilities) {
		if (!supported || !capabilities.supportsContextualBiasing) {
			return translate(locale, 'tooltip.cap.hotwordsUnsupported')
		}
		const limit =
			capabilities.hotwordLimitLabel ?? translate(locale, 'tooltip.cap.hotwordsDefaultLimit')
		const mechKey: MessageKey =
			capabilities.hotwordMechanism === 'phrase_list'
				? 'tooltip.cap.hotwordsPhraseList'
				: capabilities.hotwordMechanism === 'custom_vocabulary'
					? 'tooltip.cap.hotwordsCustomVocabulary'
					: capabilities.hotwordMechanism === 'initial_prompt'
						? 'tooltip.cap.hotwordsInitialPrompt'
						: 'tooltip.cap.hotwordsPrompt'
		return translate(locale, 'tooltip.cap.hotwordsSupported', {
			limit,
			mechNote: translate(locale, mechKey),
		})
	}
	const item = CAP_KEYS[cap]
	return translate(locale, 'tooltip.cap.summary', {
		name: translate(locale, item.name),
		desc: translate(locale, supported ? item.yes : item.no),
	})
}

export function describeDiarizationTooltip(
	capabilities: ProviderCapabilities,
	locale: Locale = 'en',
): string {
	if (capabilities.diarization?.mode === 'paired_local') {
		return translate(locale, 'tooltip.cap.diarizationPaired', {
			id: capabilities.diarization.pairedDiarizerId ?? 'external',
		})
	}
	if (!capabilities.supportsDiarization) {
		return translate(locale, 'tooltip.cap.summary', {
			name: translate(locale, 'tooltip.cap.diarizationName'),
			desc: translate(locale, 'tooltip.cap.diarizationNo'),
		})
	}
	const excl = formatExclusionsLabel(capabilities.diarization?.mutuallyExclusiveWith, locale)
	const extra = excl ? ` · ${excl}` : ''
	return translate(locale, 'tooltip.cap.diarizationYes', {
		mode: formatDiarizationFull(capabilities, locale),
		extra,
	})
}

export function describeWordTimestampsTooltip(
	capabilities: ProviderCapabilities,
	locale: Locale = 'en',
): string {
	if (!capabilities.supportsWordTimestamps) {
		return translate(locale, 'tooltip.cap.summary', {
			name: translate(locale, 'tooltip.cap.wordTimestampsName'),
			desc: translate(locale, 'tooltip.cap.wordTimestampsNo'),
		})
	}
	const excl = formatExclusionsLabel(capabilities.wordTimestampsExclusions, locale)
	const extra = excl ? ` (${excl})` : ''
	return translate(locale, 'tooltip.cap.wordTimestampsYes', { extra })
}

export function describeSampleRatesTooltip(
	rates: readonly number[],
	locale: Locale = 'en',
): string {
	return translate(locale, 'tooltip.cap.sampleRates', {
		rates: formatSampleRates(rates),
	})
}

export function describeFeatureFlagTooltip(
	feature: 'codeSwitching' | 'cleanMode' | 'itnToggleable',
	locale: Locale = 'en',
): string {
	const keyMap: Record<typeof feature, MessageKey> = {
		codeSwitching: 'tooltip.cap.codeSwitching',
		cleanMode: 'tooltip.cap.cleanMode',
		itnToggleable: 'tooltip.cap.itnToggleable',
	}
	return translate(locale, keyMap[feature])
}

export function describeLarkyKeySourceTooltip(
	source: string | undefined,
	hasKey: boolean,
	maskedPrefix?: string,
	locale: Locale = 'en',
): string {
	if (!hasKey || source === 'none' || !source) {
		return translate(locale, 'tooltip.larkyKey.none')
	}
	const prefixNote = maskedPrefix
		? translate(locale, 'tooltip.larkyKey.prefixNote', { prefix: maskedPrefix })
		: ''
	if (source === 'settings') {
		return translate(locale, 'tooltip.larkyKey.settings', { prefixNote })
	}
	if (source === 'env') {
		return translate(locale, 'tooltip.larkyKey.env', { prefixNote })
	}
	return translate(locale, 'tooltip.larkyKey.file', { prefixNote })
}

export function describeKeySourceTooltip(
	source: string | undefined,
	hasKey: boolean,
	locale: Locale = 'en',
): string {
	if (!hasKey || source === 'none' || !source) {
		return translate(locale, 'tooltip.geminiKey.none')
	}
	if (source === 'settings') return translate(locale, 'tooltip.geminiKey.settings')
	if (source === 'env') return translate(locale, 'tooltip.geminiKey.env')
	return translate(locale, 'tooltip.geminiKey.magpie')
}

export function describeCallStatusTooltip(status: string, locale: Locale = 'en'): string {
	const key = CALL_STATUS_KEYS[status]
	return key ? translate(locale, key) : translate(locale, 'tooltip.callStatus.fallback', { status })
}

export function describeLanguageTooltip(
	lang: string,
	isNonSpeech?: boolean,
	locale: Locale = 'en',
): string {
	if (isNonSpeech || lang === 'none') {
		return translate(locale, 'tooltip.language.nonSpeech')
	}
	const key = LANGUAGE_KEYS[lang]
	return key ? translate(locale, key) : translate(locale, 'tooltip.language.fallback', { lang })
}

export function describeSliceTooltip(slice: string, locale: Locale = 'en'): string {
	const key = SLICE_KEYS[slice]
	return key ? translate(locale, key) : translate(locale, 'tooltip.slice.fallback', { slice })
}

export function describeSourceKindTooltip(sourceKind: string, locale: Locale = 'en'): string {
	const key = SOURCE_KIND_KEYS[sourceKind]
	return key
		? translate(locale, key)
		: translate(locale, 'tooltip.sourceKind.fallback', { sourceKind })
}

export function describeRedlineGuardTooltip(
	passed: boolean,
	reasons?: readonly string[],
	locale: Locale = 'en',
): string {
	if (passed) {
		return translate(locale, 'tooltip.redlineGuard.pass')
	}
	const sep = locale === 'zh' ? '；' : '; '
	const detail =
		reasons && reasons.length > 0
			? translate(locale, 'tooltip.redlineGuard.detail', { reasons: reasons.join(sep) })
			: ''
	return translate(locale, 'tooltip.redlineGuard.fail', { detail })
}

export function describeRedlineReasonTooltip(reason: string, locale: Locale = 'en'): string {
	const key = REDLINE_REASON_KEYS[reason]
	if (key) return translate(locale, key)
	if (reason.startsWith('Call Failure')) {
		return translate(locale, 'tooltip.redlineReason.callFailure', { reason })
	}
	return translate(locale, 'tooltip.redlineReason.fallback', { reason })
}

export function describeAuditTagTooltip(
	tag: string | null | undefined,
	locale: Locale = 'en',
): string {
	if (!tag || tag === 'none') {
		return translate(locale, 'tooltip.auditTag.unaudited')
	}
	const key = AUDIT_TAG_KEYS[tag]
	return key ? translate(locale, key) : translate(locale, 'tooltip.auditTag.fallback', { tag })
}

export function describeEditOpTooltip(op: string, locale: Locale = 'en'): string {
	const key = EDIT_OP_KEYS[op.toLowerCase()]
	return key ? translate(locale, key) : translate(locale, 'tooltip.editOp.fallback', { op })
}

export function describeCerModeTooltip(locale: Locale = 'en'): string {
	return translate(locale, 'tooltip.cerMode')
}

export function describeUnexpectedBehaviorTooltip(key: string, locale: Locale = 'en'): string {
	const msgKey = UNEXPECTED_BEHAVIOR_KEYS[key]
	return msgKey
		? translate(locale, msgKey)
		: translate(locale, 'tooltip.unexpected.fallback', { key })
}

export function describeComparabilityTooltip(
	comparable: boolean,
	hardBlocks?: readonly string[],
	locale: Locale = 'en',
): string {
	if (comparable) {
		return translate(locale, 'tooltip.comparability.pass')
	}
	const sep = locale === 'zh' ? '；' : '; '
	const detail =
		hardBlocks && hardBlocks.length > 0
			? translate(locale, 'tooltip.comparability.detail', { reasons: hardBlocks.join(sep) })
			: ''
	return translate(locale, 'tooltip.comparability.fail', { detail })
}

export function describeDisclosureTooltip(text: string, locale: Locale = 'en'): string {
	if (text.includes('Cross-track')) return translate(locale, 'tooltip.disclosure.crossTrack')
	if (text.includes('hotwords')) return translate(locale, 'tooltip.disclosure.hotwords')
	if (text.includes('ITN')) return translate(locale, 'tooltip.disclosure.itn')
	if (text.includes('Formatted')) return translate(locale, 'tooltip.disclosure.formatted')
	return translate(locale, 'tooltip.disclosure.fallback', { text })
}

export function describeVerdictTooltip(verdict: string, locale: Locale = 'en'): string {
	const key = VERDICT_KEYS[verdict]
	return key ? translate(locale, key) : translate(locale, 'tooltip.verdict.fallback', { verdict })
}

export function describeWinTieLossTooltip(
	kind: 'win' | 'tie' | 'loss',
	count: number,
	locale: Locale = 'en',
): string {
	const key: MessageKey =
		kind === 'win'
			? 'tooltip.winTieLoss.win'
			: kind === 'tie'
				? 'tooltip.winTieLoss.tie'
				: 'tooltip.winTieLoss.loss'
	return translate(locale, key, { count })
}

export function describeRootCauseCategoryTooltip(category: string, locale: Locale = 'en'): string {
	const key = ROOT_CAUSE_KEYS[category]
	return key
		? translate(locale, key)
		: translate(locale, 'tooltip.rootCause.fallback', { category })
}

export function describeSeverityTooltip(severity: string, locale: Locale = 'en'): string {
	const key: MessageKey =
		severity === 'high'
			? 'tooltip.severity.high'
			: severity === 'medium'
				? 'tooltip.severity.medium'
				: 'tooltip.severity.low'
	return translate(locale, key)
}

export function describeStreamEventTypeTooltip(eventType: string, locale: Locale = 'en'): string {
	const key = STREAM_EVENT_KEYS[eventType]
	return key
		? translate(locale, key)
		: translate(locale, 'tooltip.streamEvent.fallback', { eventType })
}

export function describeStreamWordStateTooltip(
	state: 'current' | 'spoken' | 'upcoming',
	unit: string,
	startMs: number,
	endMs: number,
	locale: Locale = 'en',
	timing?: {
		wfcMs?: number | null
		stableLatencyMs?: number | null
		revisionLagMs?: number | null
	},
): string {
	const key: MessageKey =
		state === 'current'
			? 'tooltip.streamWord.current'
			: state === 'spoken'
				? 'tooltip.streamWord.spoken'
				: 'tooltip.streamWord.upcoming'
	const base = translate(locale, key, {
		unit,
		startMs: Math.round(startMs),
		endMs: Math.round(endMs),
	})
	if (timing && (timing.wfcMs != null || timing.stableLatencyMs != null)) {
		const timingNote = translate(locale, 'tooltip.streamWord.latencyNote', {
			wfc: timing.wfcMs != null ? `${Math.round(timing.wfcMs)}ms` : '—',
			stable: timing.stableLatencyMs != null ? `${Math.round(timing.stableLatencyMs)}ms` : '—',
			lag: timing.revisionLagMs != null ? `+${Math.round(timing.revisionLagMs)}ms` : '—',
		})
		return `${base}${timingNote}`
	}
	return base
}
