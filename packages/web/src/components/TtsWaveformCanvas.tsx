import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import type { TtsAnomalySpan } from '@speedo/shared'
import { useMemo } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import { useTtsWaveformPeaks } from '../services/use-tts-hooks.ts'
import { formatTtsDefectLabel } from '../viewmodels/badge-format.state.ts'
import { projectAnomalySpans, type TtsWaveformMarker } from '../viewmodels/tts-replay.state.ts'

const BAR_COUNT = 96
const BAR_SLOT_IDS = Array.from({ length: BAR_COUNT }, (_, n) => `wf_slot_${n}`)

function markerBgClass(tone: TtsWaveformMarker['tone']): string {
	switch (tone) {
		case 'warning':
			return 'bg-basalt-tag-warning/65 border-basalt-tag-warning-border'
		case 'danger':
			return 'bg-basalt-tag-danger/65 border-basalt-tag-danger-border'
		case 'info':
			return 'bg-basalt-tag-violet/65 border-basalt-tag-violet-border'
	}
}

export function TtsWaveformCanvas({
	audioUrl,
	durationMs,
	currentSec,
	anomalySpans,
	onSeekSec,
	onSeekSpan,
}: {
	audioUrl: string | null
	durationMs: number
	currentSec: number
	anomalySpans: readonly TtsAnomalySpan[]
	onSeekSec: (sec: number) => void
	onSeekSpan: (startSec: number, endSec: number) => void
}) {
	const { t } = useI18n()
	const peaks = useTtsWaveformPeaks(audioUrl, 96)
	const markers = useMemo(
		() => projectAnomalySpans(anomalySpans, durationMs),
		[anomalySpans, durationMs],
	)

	const durationSec = Math.max(0.01, durationMs / 1000)
	const playheadPct = Math.max(0, Math.min(100, (currentSec / durationSec) * 100))

	const bars =
		peaks.length > 0
			? peaks
			: Array.from({ length: BAR_COUNT }, (_, i) => 0.14 + 0.18 * Math.abs(Math.sin((i + 1) * 0.4)))

	return (
		<div className="space-y-2.5">
			<div
				className="relative h-28 w-full overflow-hidden rounded-basalt-md border border-basalt-border/75 bg-basalt-background/50 px-2 py-2"
				aria-label={t('tts.waveform.ariaLabel')}
			>
				{/* Anomaly bands behind waveform bars */}
				{markers.map((m) => (
					<button
						key={m.id}
						type="button"
						title={m.detail ?? formatTtsDefectLabel(m.kind)}
						aria-label={`${formatTtsDefectLabel(m.kind)} ${Math.round(m.startMs)}ms`}
						style={{ left: `${m.leftPct}%`, width: `${m.widthPct}%` }}
						onClick={() => onSeekSpan(m.seekStartSec, m.seekEndSec)}
						className={`absolute inset-y-0 z-10 cursor-pointer border-x transition-opacity hover:opacity-90 ${markerBgClass(m.tone)}`}
					/>
				))}

				{/* Clickable amplitude bars */}
				<div className="relative z-20 flex h-full w-full items-center gap-[2px]">
					{bars.map((peak, idx) => {
						const slotId = BAR_SLOT_IDS[idx] ?? `wf_slot_${idx}`
						const pct = ((idx + 0.5) / bars.length) * 100
						const played = pct <= playheadPct
						const seekTarget = (idx / bars.length) * durationSec
						return (
							<button
								key={slotId}
								type="button"
								tabIndex={-1}
								aria-label={`${seekTarget.toFixed(1)}s`}
								onClick={() => onSeekSec(seekTarget)}
								className="flex h-full flex-1 cursor-pointer items-center justify-center p-0 focus:outline-none"
							>
								<span
									style={{ height: `${Math.round(Math.max(10, Math.min(100, peak * 92)))}%` }}
									className={`w-full rounded-[1px] transition-colors ${
										played
											? 'bg-basalt-primary'
											: 'bg-basalt-muted-foreground/40 hover:bg-basalt-muted-foreground/70'
									}`}
								/>
							</button>
						)
					})}
				</div>

				{/* Vertical playhead */}
				<div
					aria-hidden="true"
					style={{ left: `${playheadPct}%` }}
					className="pointer-events-none absolute inset-y-0 z-30 w-[2px] bg-basalt-foreground shadow-sm"
				/>
			</div>

			{markers.length > 0 ? (
				<div className="flex flex-wrap items-center gap-1.5">
					<span className="text-basalt-xs text-basalt-muted-foreground">
						{t('tts.waveform.markersHint')}:
					</span>
					{markers.map((m) => (
						<Button
							key={`btn_${m.id}`}
							type="button"
							variant="outline"
							size="sm"
							className="h-6 gap-1.5 px-2 text-basalt-xs"
							onClick={() => onSeekSpan(m.seekStartSec, m.seekEndSec)}
						>
							<Badge tone={m.tone} variant="soft" className="px-1 py-0 text-[10px]">
								{formatTtsDefectLabel(m.kind)}
							</Badge>
							<span className="font-basalt-mono tabular-nums">
								{(m.startMs / 1000).toFixed(1)}s
							</span>
						</Button>
					))}
				</div>
			) : null}
		</div>
	)
}
