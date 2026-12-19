import { Button } from '@nocoo/basalt/components/button'
import { Volume2 } from '@nocoo/basalt/icons'
import type { AlignmentStep, ManifestSample, WordAlignment } from '@speedo/shared'
import { Fragment } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import {
	buildInteractiveDiffTokens,
	type InteractiveDiffToken,
	type StepTextMapping,
} from '../viewmodels/replay-inspector.state.ts'
import { InfoBadge } from './MetricBadges.tsx'

function markToneClasses(op: AlignmentStep['op'], mode: 'hover' | 'play' | null): string {
	const ringWeight = mode === 'play' ? 'ring-1' : 'ring-2'
	if (op === 'sub') {
		return `rounded-basalt-sm bg-red-500/20 px-0.5 font-medium text-red-950 ${ringWeight} ring-red-500/60 transition-colors dark:bg-red-500/30 dark:text-red-100`
	}
	if (op === 'del') {
		return `rounded-basalt-sm bg-amber-500/25 px-0.5 font-medium text-amber-950 ${ringWeight} ring-amber-500/60 transition-colors dark:bg-amber-500/30 dark:text-amber-100`
	}
	if (op === 'ins') {
		return `rounded-basalt-sm bg-purple-500/20 px-0.5 font-medium text-purple-950 ${ringWeight} ring-purple-500/60 transition-colors dark:bg-purple-500/30 dark:text-purple-100`
	}
	return mode === 'play'
		? 'rounded-basalt-sm bg-basalt-primary/15 px-0.5 text-basalt-foreground ring-1 ring-basalt-primary/45 transition-colors'
		: 'rounded-basalt-sm bg-basalt-primary/20 px-0.5 font-medium text-basalt-foreground ring-1 ring-basalt-primary/60 transition-colors'
}

function caretToneClasses(op: AlignmentStep['op']): string {
	if (op === 'del') {
		return 'bg-amber-500 shadow-[0_0_0_2px_rgba(245,158,11,0.28)]'
	}
	if (op === 'ins') {
		return 'bg-purple-500 shadow-[0_0_0_2px_rgba(168,85,247,0.28)]'
	}
	return 'bg-basalt-primary shadow-[0_0_0_2px_rgba(59,130,246,0.25)]'
}

export function HighlightedTranscript({
	text,
	mapping,
	activeStepIndex,
	highlightMode,
	emptyFallback,
	testId,
}: {
	text: string
	mapping: readonly StepTextMapping[]
	activeStepIndex: number | null
	highlightMode: 'hover' | 'play' | null
	emptyFallback?: string
	testId?: string
}) {
	if (!text) {
		return <span data-testid={testId}>{emptyFallback ?? ''}</span>
	}

	const activeEntry = activeStepIndex !== null ? (mapping[activeStepIndex] ?? null) : null

	if (!activeEntry) {
		return <span data-testid={testId}>{text}</span>
	}

	if (activeEntry.spans.length > 0) {
		const sorted = [...activeEntry.spans]
			.map((s) => ({
				start: Math.max(0, Math.min(text.length, s.start)),
				end: Math.max(0, Math.min(text.length, s.end)),
			}))
			.filter((s) => s.end > s.start)
			.sort((a, b) => a.start - b.start)

		if (sorted.length === 0) {
			return <span data-testid={testId}>{text}</span>
		}

		const markClass = markToneClasses(activeEntry.op, highlightMode)
		const pieces: Array<{ key: string; content: string; highlighted: boolean }> = []
		let cursor = 0
		for (let i = 0; i < sorted.length; i++) {
			const span = sorted[i]
			if (!span) continue
			const s = Math.max(cursor, span.start)
			if (s > cursor) {
				pieces.push({
					key: `t-${cursor}`,
					content: text.slice(cursor, s),
					highlighted: false,
				})
			}
			if (span.end > s) {
				pieces.push({
					key: `m-${s}-${span.end}`,
					content: text.slice(s, span.end),
					highlighted: true,
				})
				cursor = span.end
			}
		}
		if (cursor < text.length) {
			pieces.push({
				key: `t-${cursor}`,
				content: text.slice(cursor),
				highlighted: false,
			})
		}

		return (
			<span data-testid={testId}>
				{pieces.map((p) =>
					p.highlighted ? (
						<mark
							key={p.key}
							data-highlight-mark={activeEntry.op}
							data-highlight-mode={highlightMode ?? 'hover'}
							className={markClass}
						>
							{p.content}
						</mark>
					) : (
						<Fragment key={p.key}>{p.content}</Fragment>
					),
				)}
			</span>
		)
	}

	if (activeEntry.caretOffset !== null) {
		const caret = Math.max(0, Math.min(text.length, activeEntry.caretOffset))
		const before = text.slice(0, caret)
		const after = text.slice(caret)
		return (
			<span data-testid={testId}>
				{before}
				<span
					aria-hidden="true"
					data-highlight-caret={activeEntry.op}
					data-highlight-mode={highlightMode ?? 'hover'}
					className={`mx-0.5 inline-block h-[1.05em] w-0.5 rounded-full align-text-bottom ${caretToneClasses(activeEntry.op)}`}
				/>
				{after}
			</span>
		)
	}

	return <span data-testid={testId}>{text}</span>
}

export function AlignmentTokenList({
	steps,
	sample,
	onPlayWindow,
	activeRangeLabel,
	tokens: tokensProp,
	hoveredIndex = null,
	onHoverIndexChange,
	playingIndex = null,
	playingApproxNeighbors,
	errorsOnly = false,
}: {
	steps: readonly AlignmentStep[]
	sample: ManifestSample
	onPlayWindow: (clipStartMs: number, clipEndMs: number, label: string) => void
	activeRangeLabel?: string | null
	tokens?: readonly InteractiveDiffToken[]
	hoveredIndex?: number | null
	onHoverIndexChange?: (index: number | null) => void
	playingIndex?: number | null
	playingApproxNeighbors?: ReadonlySet<number>
	errorsOnly?: boolean
}) {
	const { t } = useI18n()
	const tokens = tokensProp ?? buildInteractiveDiffTokens(steps, sample, 1500)
	if (tokens.length === 0) {
		return (
			<p className="text-basalt-md text-basalt-muted-foreground">{t('replay.diff.noTokens')}</p>
		)
	}

	const visibleTokens = errorsOnly ? tokens.filter((tok) => tok.op !== 'eq') : tokens

	return (
		<div className="space-y-2.5">
			{visibleTokens.length === 0 ? (
				<InfoBadge tone="success" variant="soft">
					{t('replay.diff.noErrorsInTrack')}
				</InfoBadge>
			) : (
				<div className="flex flex-wrap items-center gap-1.5">
					{visibleTokens.map((tok) => {
						const isPlaying = playingIndex === tok.index
						const isApproxNeighbor = !isPlaying && Boolean(playingApproxNeighbors?.has(tok.index))
						const isHovered = hoveredIndex === tok.index

						const toneClass =
							tok.op === 'sub'
								? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
								: tok.op === 'del'
									? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 line-through'
									: tok.op === 'ins'
										? 'border-purple-500/40 bg-purple-500/10 text-purple-700 dark:text-purple-300'
										: 'border-basalt-border/70 bg-basalt-secondary/60 text-basalt-foreground'

						const stateClass = isPlaying
							? 'ring-2 ring-basalt-primary ring-offset-1 ring-offset-basalt-card border-basalt-primary bg-basalt-primary/15 shadow-sm'
							: isHovered
								? 'ring-2 ring-basalt-foreground/50 ring-offset-1 ring-offset-basalt-card'
								: isApproxNeighbor
									? 'ring-1 ring-basalt-primary/45 bg-basalt-primary/10'
									: ''

						return (
							<Button
								key={`${tok.index}-${tok.op}-${tok.label}`}
								type="button"
								variant="outline"
								size="sm"
								data-token-index={tok.index}
								data-token-op={tok.op}
								data-token-hovered={isHovered ? 'true' : undefined}
								data-token-playing={isPlaying ? 'active' : isApproxNeighbor ? 'approx' : undefined}
								onMouseEnter={() => onHoverIndexChange?.(tok.index)}
								onMouseLeave={() => onHoverIndexChange?.(null)}
								onFocus={() => onHoverIndexChange?.(tok.index)}
								onBlur={() => onHoverIndexChange?.(null)}
								onClick={() =>
									onPlayWindow(
										Math.round(tok.clipStartMs),
										Math.round(tok.clipEndMs),
										`${(tok.clipStartMs / 1000).toFixed(2)}s–${(tok.clipEndMs / 1000).toFixed(2)}s`,
									)
								}
								className={`h-auto rounded-basalt-sm px-2.5 py-1 text-basalt-md font-medium transition-all ${toneClass} ${stateClass}`}
								title={t('replay.diff.playClipTitle', {
									startMs: Math.round(tok.clipStartMs),
									endMs: Math.round(tok.clipEndMs),
								})}
							>
								{tok.label}
							</Button>
						)
					})}
				</div>
			)}
			{activeRangeLabel ? (
				<InfoBadge
					tone="info"
					variant="soft"
					dot
					className="tabular-nums"
					tooltip={t('replay.diff.playingRangeTooltip')}
				>
					<Volume2 className="mr-1 size-3.5" />
					{t('replay.diff.playingRange', { range: activeRangeLabel })}
				</InfoBadge>
			) : null}
		</div>
	)
}

export function MfaWordChips({
	words,
	durationMs,
	onPlayWord,
}: {
	words: readonly WordAlignment[]
	durationMs: number
	onPlayWord: (startMs: number, endMs: number, unit: string) => void
}) {
	const { t } = useI18n()
	if (words.length === 0) {
		return (
			<InfoBadge tone="neutral" variant="soft" tooltip={t('replay.mfa.noWordTimestampsTooltip')}>
				{t('replay.mfa.noWordTimestamps')}
			</InfoBadge>
		)
	}
	return (
		<div className="flex flex-wrap gap-1.5">
			{words.map((w, i) => (
				<Button
					key={`${w.unit}-${w.startMs}-${i}`}
					type="button"
					variant="outline"
					size="sm"
					onClick={() =>
						onPlayWord(
							Math.max(0, w.startMs - 250),
							Math.min(durationMs, w.endMs + 250),
							`${w.unit} (${Math.round(w.startMs)}–${Math.round(w.endMs)}ms)`,
						)
					}
					className="h-auto rounded-basalt-sm px-2.5 py-1 text-basalt-md font-medium tabular-nums"
				>
					<span>{w.unit}</span>
					<span className="ml-1.5 rounded-basalt-sm bg-basalt-secondary px-1.5 py-0.5 font-mono text-basalt-xs text-basalt-muted-foreground tabular-nums">
						{Math.round(w.startMs)}ms
					</span>
				</Button>
			))}
		</div>
	)
}
