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

function markerFillClass(tone: TtsWaveformMarker['tone']): string {
	switch (tone) {
		case 'warning':
			return 'text-basalt-tag-warning/65'
		case 'danger':
			return 'text-basalt-tag-danger/65'
		case 'info':
			return 'text-basalt-tag-violet/65'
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

	const viewWidth = 960
	const viewHeight = 100
	const slotWidth = viewWidth / bars.length
	const barWidth = Math.max(4, slotWidth - 2)
	const playheadX = (playheadPct / 100) * viewWidth

	return (
		<div className="space-y-3">
			<div className="relative h-28 w-full overflow-hidden rounded-basalt-md border border-basalt-border/75 bg-basalt-background/50 p-2">
				<svg
					viewBox={`0 0 ${viewWidth} ${viewHeight}`}
					preserveAspectRatio="none"
					role="img"
					aria-label={t('tts.waveform.ariaLabel')}
					className="size-full cursor-pointer"
					onClick={(e) => {
						const rect = e.currentTarget.getBoundingClientRect()
						if (rect.width <= 0) return
						const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
						onSeekSec(ratio * durationSec)
					}}
				>
					{/* Anomaly bands behind waveform bars */}
					{markers.map((m) => (
						<rect
							key={m.id}
							x={(m.leftPct / 100) * viewWidth}
							y={0}
							width={Math.max(4, (m.widthPct / 100) * viewWidth)}
							height={viewHeight}
							fill="currentColor"
							className={`cursor-pointer transition-opacity hover:opacity-90 ${markerFillClass(m.tone)}`}
							onClick={(e) => {
								e.stopPropagation()
								onSeekSpan(m.seekStartSec, m.seekEndSec)
							}}
						>
							<title>{m.detail ?? formatTtsDefectLabel(m.kind)}</title>
						</rect>
					))}

					{/* Amplitude bars */}
					{bars.map((peak, idx) => {
						const slotId = BAR_SLOT_IDS[idx] ?? `wf_slot_${idx}`
						const pct = ((idx + 0.5) / bars.length) * 100
						const played = pct <= playheadPct
						const barHeight = Math.round(Math.max(10, Math.min(92, peak * 92)))
						const y = (viewHeight - barHeight) / 2
						const x = idx * slotWidth + (slotWidth - barWidth) / 2
						return (
							<rect
								key={slotId}
								x={x}
								y={y}
								width={barWidth}
								height={barHeight}
								rx={1}
								fill="currentColor"
								className={played ? 'text-basalt-primary' : 'text-basalt-muted-foreground/40'}
							/>
						)
					})}

					{/* Vertical playhead */}
					<line
						x1={playheadX}
						y1={0}
						x2={playheadX}
						y2={viewHeight}
						stroke="currentColor"
						strokeWidth={2}
						className="text-basalt-foreground"
					/>
				</svg>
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
