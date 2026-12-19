import type {
	EvalMode,
	HotwordSource,
	ProviderDescriptor,
	RunSummaryItem,
	SelectorPreviewCaseItem,
	SelectorPreviewResponse,
} from '@speedo/shared'

import { type Locale, translate } from '../i18n/index.ts'
import { formatShortRunId } from './run-identity.state.ts'

export interface RunPlanSpecInput {
	id: string
	providerId: string
	mode: EvalMode
	hotwords: string[]
	hotwordSource?: HotwordSource
}

export interface RunPlanWarning {
	id: string
	level: 'error' | 'warning' | 'info'
	message: string
}

export interface SpecPlanEstimate {
	specId: string
	providerId: string
	displayName: string
	mode: EvalMode
	location: 'cloud' | 'local'
	configured: boolean
	supportedMode: boolean
	hotwordsCount: number
	hotwordSource: HotwordSource
	hotwordsSupported: boolean
	hotwordMaxTerms: number | null
	estimatedWallMs: number
	speedBasis: string
	ratePerHourUsd: number
	estimatedCostUsd: number
	pricingBasis: string
	duplicateRunId: string | null
}

export interface EvalExecutionPlan {
	suiteId: string
	suiteName: string
	groupName: string
	isGroup: boolean
	matchedCount: number
	speechCount: number
	nonSpeechCount: number
	mfaAlignedCount: number
	totalDurationMs: number
	minDurationMs: number
	maxDurationMs: number
	avgDurationMs: number
	totalAudioMinutes: number
	sliceCounts: Record<string, number>
	languageCounts: Record<string, number>
	selectedSamplesSha256: string
	cases: SelectorPreviewCaseItem[]
	specEstimates: SpecPlanEstimate[]
	totalEstimatedWallMs: number
	totalEstimatedCostUsd: number
	totalApiCalls: number
	warnings: RunPlanWarning[]
	canConfirm: boolean
}

export function resolveProviderPricing(
	provider: ProviderDescriptor | undefined,
	locale: Locale = 'en',
): {
	ratePerHourUsd: number
	pricingBasis: string
} {
	if (!provider) {
		return { ratePerHourUsd: 0, pricingBasis: translate(locale, 'runs.plan.localFree') }
	}
	return {
		ratePerHourUsd: provider.pricing.ratePerHourUsd,
		pricingBasis: provider.pricing.unitLabel,
	}
}

function medianPositive(values: number[]): number | null {
	const sorted = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b)
	if (sorted.length === 0) return null
	const mid = Math.floor(sorted.length / 2)
	if (sorted.length % 2 === 1) return sorted[mid] ?? null
	const left = sorted[mid - 1] ?? 0
	const right = sorted[mid] ?? 0
	return (left + right) / 2
}

function resolveFallbackRtfx(provider: ProviderDescriptor | undefined): number {
	if (!provider) return 15
	if (provider.providerId === 'mock' || provider.adapterKind === 'mock') return 500
	switch (provider.adapterKind) {
		case 'azure-mai-fast':
			return 25
		case 'gemini-transcribe-batch':
			return 22
		case 'gemini-stt':
			return 18
		case 'openai-whisper-http':
			return 12
		default:
			return 15
	}
}

export function estimateSpecWallMs(
	params: {
		mode: EvalMode
		totalDurationMs: number
		matchedCount: number
		provider: ProviderDescriptor | undefined
		runs: readonly RunSummaryItem[]
	},
	locale: Locale = 'en',
): { estimatedWallMs: number; speedBasis: string } {
	const { mode, totalDurationMs, matchedCount, provider, runs } = params
	if (matchedCount === 0) {
		return { estimatedWallMs: 0, speedBasis: translate(locale, 'runs.plan.speedBasis.noCases') }
	}
	if (mode === 'streaming') {
		return {
			estimatedWallMs: Math.round(totalDurationMs + matchedCount * 1500),
			speedBasis: translate(locale, 'runs.plan.speedBasis.streaming'),
		}
	}

	const providerId = provider?.providerId ?? ''
	const histRtfx = runs
		.filter(
			(r) =>
				r.run.providerId === providerId &&
				r.run.mode === 'batch' &&
				r.run.status === 'completed' &&
				r.overall !== null &&
				r.overall.rtfxThroughput !== null &&
				Number.isFinite(r.overall.rtfxThroughput) &&
				r.overall.rtfxThroughput > 0,
		)
		.map((r) => r.overall?.rtfxThroughput ?? 0)

	const observedRtfx = medianPositive(histRtfx)
	if (observedRtfx !== null) {
		const warmupMs = providerId === 'mock' ? 0 : 1500
		return {
			estimatedWallMs: Math.round(totalDurationMs / observedRtfx + matchedCount * 120 + warmupMs),
			speedBasis: translate(locale, 'runs.plan.speedBasis.observed', {
				rtfx: observedRtfx.toFixed(1),
				count: histRtfx.length,
			}),
		}
	}

	const fallbackRtfx = resolveFallbackRtfx(provider)
	const warmupMs = providerId === 'mock' ? 0 : 1500
	return {
		estimatedWallMs: Math.round(totalDurationMs / fallbackRtfx + matchedCount * 120 + warmupMs),
		speedBasis: translate(locale, 'runs.plan.speedBasis.estimated', { rtfx: fallbackRtfx }),
	}
}

export function buildEvalExecutionPlan(
	params: {
		suiteId: string
		suiteName: string
		groupName: string
		preview: SelectorPreviewResponse
		specs: readonly RunPlanSpecInput[]
		providers: readonly ProviderDescriptor[]
		runs: readonly RunSummaryItem[]
	},
	locale: Locale = 'en',
): EvalExecutionPlan {
	const { suiteId, suiteName, groupName, preview, specs, providers, runs } = params
	const totalAudioMinutes = preview.totalDurationMs / 60_000
	const totalAudioHours = preview.totalDurationMs / 3_600_000
	const warnings: RunPlanWarning[] = []
	const seenSpecKeys = new Set<string>()

	const specEstimates: SpecPlanEstimate[] = specs.map((spec) => {
		const provider = providers.find((p) => p.providerId === spec.providerId)
		const configured = provider ? provider.configured : false
		const supportedMode = provider
			? spec.mode === 'batch'
				? provider.capabilities.supportsBatch
				: provider.capabilities.supportsStreaming
			: false
		const hotwordsSupported = provider ? provider.capabilities.supportsContextualBiasing : false
		const { ratePerHourUsd, pricingBasis } = resolveProviderPricing(provider, locale)
		const estimatedCostUsd = Number((totalAudioHours * ratePerHourUsd).toFixed(4))
		const { estimatedWallMs, speedBasis } = estimateSpecWallMs(
			{
				mode: spec.mode,
				totalDurationMs: preview.totalDurationMs,
				matchedCount: preview.matchedCount,
				provider,
				runs,
			},
			locale,
		)
		const specHotwordsKey = [...spec.hotwords]
			.map((w) => w.trim().toLowerCase())
			.filter(Boolean)
			.sort()
			.join(',')
		const duplicateRun = runs.find((r) => {
			if (
				r.run.providerId !== spec.providerId ||
				r.run.mode !== spec.mode ||
				r.run.status !== 'completed' ||
				r.run.selectedSamplesSha256 !== preview.selectedSamplesSha256
			) {
				return false
			}
			const runHotwordsKey = [...(r.run.invokeConfig.hotwords ?? [])]
				.map((w) => w.trim().toLowerCase())
				.filter(Boolean)
				.sort()
				.join(',')
			return runHotwordsKey === specHotwordsKey
		})
		const duplicateRunId = duplicateRun?.run.runId ?? null
		const hotwordMaxTerms = provider?.capabilities.hotwordMaxTerms ?? null
		const hotwordSource: HotwordSource =
			spec.hotwords.length === 0 ? 'none' : (spec.hotwordSource ?? 'custom')

		const dedupeKey = `${spec.providerId}:${spec.mode}:${specHotwordsKey}`
		if (seenSpecKeys.has(dedupeKey)) {
			warnings.push({
				id: `dup-spec-${spec.id}`,
				level: 'warning',
				message: translate(locale, 'runs.plan.warn.dupSpec', {
					providerId: spec.providerId,
					mode: spec.mode,
				}),
			})
		}
		seenSpecKeys.add(dedupeKey)

		if (!configured) {
			warnings.push({
				id: `unconfigured-${spec.id}`,
				level: 'error',
				message: translate(locale, 'runs.plan.warn.unconfigured', {
					providerId: spec.providerId,
				}),
			})
		}
		if (provider && !supportedMode) {
			warnings.push({
				id: `unsupported-mode-${spec.id}`,
				level: 'error',
				message: translate(locale, 'runs.plan.warn.unsupportedMode', {
					providerId: spec.providerId,
					mode: spec.mode,
				}),
			})
		}
		if (spec.hotwords.length > 0 && provider && !hotwordsSupported) {
			warnings.push({
				id: `hotwords-unsupported-${spec.id}`,
				level: 'warning',
				message: translate(locale, 'runs.plan.warn.hotwordsUnsupported', {
					providerId: spec.providerId,
					count: spec.hotwords.length,
				}),
			})
		} else if (
			spec.hotwords.length > 0 &&
			hotwordMaxTerms !== null &&
			hotwordMaxTerms > 0 &&
			spec.hotwords.length > hotwordMaxTerms
		) {
			warnings.push({
				id: `hotwords-exceed-limit-${spec.id}`,
				level: 'warning',
				message: translate(locale, 'runs.plan.warn.hotwordsExceedLimit', {
					providerId: spec.providerId,
					limit: hotwordMaxTerms.toLocaleString('en-US'),
					count: spec.hotwords.length,
				}),
			})
		}
		if (duplicateRunId) {
			warnings.push({
				id: `already-run-${spec.id}`,
				level: 'info',
				message: translate(locale, 'runs.plan.warn.alreadyRun', {
					providerId: spec.providerId,
					mode: spec.mode,
					shortRunId: formatShortRunId(duplicateRunId),
				}),
			})
		}

		return {
			specId: spec.id,
			providerId: spec.providerId,
			displayName: provider?.displayName ?? spec.providerId,
			mode: spec.mode,
			location: provider?.location ?? 'cloud',
			configured,
			supportedMode,
			hotwordsCount: spec.hotwords.length,
			hotwordSource,
			hotwordsSupported,
			hotwordMaxTerms,
			estimatedWallMs,
			speedBasis,
			ratePerHourUsd,
			estimatedCostUsd,
			pricingBasis,
			duplicateRunId,
		}
	})

	if (preview.matchedCount === 0) {
		warnings.push({
			id: 'empty-selector',
			level: 'error',
			message: translate(locale, 'runs.plan.warn.emptySelector'),
		})
	}
	if (specs.length === 0) {
		warnings.push({
			id: 'no-specs',
			level: 'error',
			message: translate(locale, 'runs.plan.warn.noSpecs'),
		})
	}
	if (specs.some((s) => s.mode === 'streaming') && preview.mfaAlignedCount === 0) {
		warnings.push({
			id: 'streaming-no-mfa',
			level: 'warning',
			message: translate(locale, 'runs.plan.warn.streamingNoMfa'),
		})
	}
	if (preview.maxDurationMs >= 300_000) {
		warnings.push({
			id: 'long-case',
			level: 'warning',
			message: translate(locale, 'runs.plan.warn.longCase', {
				duration: formatEstimatedDuration(preview.maxDurationMs).replace(/^~/, ''),
			}),
		})
	}

	const totalEstimatedWallMs = specEstimates.reduce((acc, s) => acc + s.estimatedWallMs, 0)
	const totalEstimatedCostUsd = Number(
		specEstimates.reduce((acc, s) => acc + s.estimatedCostUsd, 0).toFixed(4),
	)
	if (totalEstimatedWallMs >= 600_000) {
		warnings.push({
			id: 'long-wall-time',
			level: 'warning',
			message: translate(locale, 'runs.plan.warn.longWallTime', {
				duration: formatEstimatedDuration(totalEstimatedWallMs),
			}),
		})
	}

	const hasBlockingError = warnings.some((w) => w.level === 'error')

	return {
		suiteId,
		suiteName,
		groupName,
		isGroup: specs.length > 1,
		matchedCount: preview.matchedCount,
		speechCount: preview.speechCount,
		nonSpeechCount: preview.nonSpeechCount,
		mfaAlignedCount: preview.mfaAlignedCount,
		totalDurationMs: preview.totalDurationMs,
		minDurationMs: preview.minDurationMs,
		maxDurationMs: preview.maxDurationMs,
		avgDurationMs: preview.avgDurationMs,
		totalAudioMinutes,
		sliceCounts: preview.sliceCounts,
		languageCounts: preview.languageCounts,
		selectedSamplesSha256: preview.selectedSamplesSha256,
		cases: preview.cases,
		specEstimates,
		totalEstimatedWallMs,
		totalEstimatedCostUsd,
		totalApiCalls: preview.matchedCount * specs.length,
		warnings,
		canConfirm: !hasBlockingError,
	}
}

export function formatEstimatedCost(usd: number): string {
	if (!Number.isFinite(usd) || usd <= 0) return '$0.00'
	if (usd < 0.01) return `$${usd.toFixed(4)}`
	if (usd < 1) return `$${usd.toFixed(3)}`
	return `$${usd.toFixed(2)}`
}

export function formatEstimatedDuration(ms: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return '0s'
	if (ms < 1000) return '<1s'
	const totalSec = Math.round(ms / 1000)
	if (totalSec < 60) return `~${totalSec}s`
	const mins = Math.floor(totalSec / 60)
	const secs = totalSec % 60
	if (mins < 60) return secs > 0 ? `~${mins}m ${secs}s` : `~${mins}m`
	const hours = Math.floor(mins / 60)
	const remMins = mins % 60
	return remMins > 0 ? `~${hours}h ${remMins}m` : `~${hours}h`
}

export function filterAndSortPlanCases(
	cases: readonly SelectorPreviewCaseItem[],
	query: string,
	sortBy: 'order' | 'longest',
): SelectorPreviewCaseItem[] {
	const trimmed = query.trim().toLowerCase()
	const filtered = trimmed
		? cases.filter(
				(c) =>
					c.sampleId.toLowerCase().includes(trimmed) ||
					c.slice.toLowerCase().includes(trimmed) ||
					c.language.toLowerCase().includes(trimmed),
			)
		: [...cases]

	if (sortBy === 'longest') {
		return [...filtered].sort((a, b) => b.durationMs - a.durationMs)
	}
	return filtered
}
