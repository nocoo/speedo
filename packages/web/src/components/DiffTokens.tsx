import { Button } from '@nocoo/basalt/components/button'
import { Volume2 } from '@nocoo/basalt/icons'
import type { AlignmentStep, ManifestSample, WordAlignment } from '@speedo/shared'
import { useI18n } from '../i18n/I18nProvider.tsx'
import { buildInteractiveDiffTokens } from '../viewmodels/replay-inspector.state.ts'
import { InfoBadge } from './MetricBadges.tsx'

export function AlignmentTokenList({
	steps,
	sample,
	onPlayWindow,
	activeRangeLabel,
}: {
	steps: readonly AlignmentStep[]
	sample: ManifestSample
	onPlayWindow: (clipStartMs: number, clipEndMs: number, label: string) => void
	activeRangeLabel?: string | null
}) {
	const { t } = useI18n()
	const tokens = buildInteractiveDiffTokens(steps, sample, 1500)
	if (tokens.length === 0) {
		return (
			<p className="text-basalt-md text-basalt-muted-foreground">{t('replay.diff.noTokens')}</p>
		)
	}

	return (
		<div className="space-y-2.5">
			<div className="flex flex-wrap items-center gap-1.5">
				{tokens.map((tok) => {
					const toneClass =
						tok.op === 'sub'
							? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
							: tok.op === 'del'
								? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 line-through'
								: tok.op === 'ins'
									? 'border-purple-500/40 bg-purple-500/10 text-purple-700 dark:text-purple-300'
									: 'border-basalt-border/70 bg-basalt-secondary/60 text-basalt-foreground'

					return (
						<Button
							key={`${tok.index}-${tok.op}-${tok.label}`}
							type="button"
							variant="outline"
							size="sm"
							onClick={() =>
								onPlayWindow(
									Math.round(tok.clipStartMs),
									Math.round(tok.clipEndMs),
									`${(tok.clipStartMs / 1000).toFixed(2)}s–${(tok.clipEndMs / 1000).toFixed(2)}s`,
								)
							}
							className={`h-auto rounded-basalt-sm px-2.5 py-1 text-basalt-md font-medium ${toneClass}`}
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
