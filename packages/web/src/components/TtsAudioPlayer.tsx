import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { Slider } from '@nocoo/basalt/components/slider'
import { Pause, Play, Volume2, VolumeX } from '@nocoo/basalt/icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '../i18n/I18nProvider.tsx'
import {
	applyElementLoudnessGain,
	registerActiveTtsAudio,
	releaseTtsAudio,
} from '../services/tts-audio-engine.ts'
import { computeLoudnessMatchGainDb } from '../viewmodels/tts-ab-elo.state.ts'

const SPEEDS = [0.75, 1, 1.25, 1.5] as const

function formatPlayerTime(sec: number): string {
	if (!Number.isFinite(sec) || sec < 0) return '0:00'
	const total = Math.floor(sec)
	const m = Math.floor(total / 60)
	const s = total % 60
	return `${m}:${String(s).padStart(2, '0')}`
}

export interface TtsSeekRequest {
	seq: number
	startSec: number
	endSec?: number
}

export function TtsAudioPlayer({
	src,
	title,
	subtitle,
	lufsIntegrated,
	loudnessMatch = false,
	durationHintMs,
	seekRequest,
	onTimeUpdate,
	compact = false,
	className = '',
}: {
	src: string
	title?: string
	subtitle?: string
	lufsIntegrated?: number | null
	loudnessMatch?: boolean
	durationHintMs?: number | null
	seekRequest?: TtsSeekRequest | null
	onTimeUpdate?: (currentSec: number, durationSec: number) => void
	compact?: boolean
	className?: string
}) {
	const { t } = useI18n()
	const audioRef = useRef<HTMLAudioElement>(null)
	const stopAtSecRef = useRef<number | null>(null)
	const [playing, setPlaying] = useState(false)
	const [currentSec, setCurrentSec] = useState(0)
	const [durationSec, setDurationSec] = useState(() =>
		durationHintMs && durationHintMs > 0 ? durationHintMs / 1000 : 0,
	)
	const [speedIdx, setSpeedIdx] = useState(1)
	const [muted, setMuted] = useState(false)

	const gainInfo = useMemo(() => computeLoudnessMatchGainDb(lufsIntegrated), [lufsIntegrated])

	useEffect(() => {
		if (!src) return
		setPlaying(false)
		setCurrentSec(0)
		setDurationSec(durationHintMs && durationHintMs > 0 ? durationHintMs / 1000 : 0)
		stopAtSecRef.current = null
	}, [src, durationHintMs])

	useEffect(() => {
		const el = audioRef.current
		if (!el) return
		applyElementLoudnessGain(el, gainInfo.linearGain, loudnessMatch && gainInfo.applied)
	}, [gainInfo.applied, gainInfo.linearGain, loudnessMatch])

	useEffect(() => {
		const el = audioRef.current
		if (!el) return
		el.playbackRate = SPEEDS[speedIdx] ?? 1
	}, [speedIdx])

	useEffect(() => {
		const el = audioRef.current
		if (!el) return
		el.muted = muted
	}, [muted])

	useEffect(() => {
		const el = audioRef.current
		return () => {
			if (el) {
				el.pause()
				releaseTtsAudio(el)
			}
		}
	}, [])

	const togglePlay = useCallback(async () => {
		const el = audioRef.current
		if (!el) return
		if (!el.paused) {
			el.pause()
			setPlaying(false)
			return
		}
		stopAtSecRef.current = null
		registerActiveTtsAudio(el, () => setPlaying(false))
		applyElementLoudnessGain(el, gainInfo.linearGain, loudnessMatch && gainInfo.applied)
		try {
			await el.play()
			setPlaying(true)
		} catch {
			setPlaying(false)
		}
	}, [gainInfo.applied, gainInfo.linearGain, loudnessMatch])

	useEffect(() => {
		if (!seekRequest) return
		const el = audioRef.current
		if (!el) return
		stopAtSecRef.current = seekRequest.endSec ?? null
		const seekAndPlay = async () => {
			registerActiveTtsAudio(el, () => setPlaying(false))
			applyElementLoudnessGain(el, gainInfo.linearGain, loudnessMatch && gainInfo.applied)
			const target = Math.max(0, seekRequest.startSec)
			if (Number.isFinite(el.duration) && el.duration > 0) {
				el.currentTime = Math.min(el.duration, target)
			} else {
				el.currentTime = target
			}
			setCurrentSec(el.currentTime)
			try {
				await el.play()
				setPlaying(true)
			} catch {
				setPlaying(false)
			}
		}
		void seekAndPlay()
	}, [seekRequest, gainInfo.applied, gainInfo.linearGain, loudnessMatch])

	const effectiveDuration = Math.max(0.01, durationSec || 0)
	const speed = SPEEDS[speedIdx] ?? 1

	return (
		<div
			className={`flex flex-col gap-2 rounded-basalt-md border border-basalt-border/75 bg-basalt-card/85 ${
				compact ? 'px-3 py-2' : 'px-3.5 py-2.5'
			} ${className}`}
		>
			{/* biome-ignore lint/a11y/useMediaCaption: evaluated TTS clips display synchronized script text inline */}
			<audio
				ref={audioRef}
				src={src}
				preload="none"
				onLoadedMetadata={(e) => {
					const dur = e.currentTarget.duration
					if (Number.isFinite(dur) && dur > 0) setDurationSec(dur)
				}}
				onTimeUpdate={(e) => {
					const el = e.currentTarget
					const cur = el.currentTime
					const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : durationSec
					if (stopAtSecRef.current !== null && cur >= stopAtSecRef.current) {
						stopAtSecRef.current = null
						el.pause()
						setPlaying(false)
					}
					setCurrentSec(cur)
					if (dur > 0) setDurationSec(dur)
					onTimeUpdate?.(cur, dur)
				}}
				onPause={() => setPlaying(false)}
				onEnded={() => {
					stopAtSecRef.current = null
					setPlaying(false)
					setCurrentSec(durationSec)
				}}
			/>

			{title || subtitle ? (
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="min-w-0 flex-1">
						{title ? (
							<div className="truncate text-basalt-sm font-medium text-basalt-foreground">
								{title}
							</div>
						) : null}
						{subtitle ? (
							<div className="truncate text-basalt-xs text-basalt-muted-foreground">{subtitle}</div>
						) : null}
					</div>
					{loudnessMatch && gainInfo.applied ? (
						<Badge tone="info" variant="soft" className="tabular-nums text-basalt-xs">
							{gainInfo.gainDb >= 0 ? `+${gainInfo.gainDb}` : gainInfo.gainDb} dB
						</Badge>
					) : lufsIntegrated !== undefined && lufsIntegrated !== null ? (
						<Badge tone="neutral" variant="soft" className="tabular-nums text-basalt-xs">
							{lufsIntegrated.toFixed(1)} LUFS
						</Badge>
					) : null}
				</div>
			) : null}

			<div className="flex items-center gap-2.5">
				<Button
					type="button"
					variant="outline"
					size="icon"
					className="size-8 shrink-0"
					aria-label={playing ? t('tts.player.pause') : t('tts.player.play')}
					onClick={() => void togglePlay()}
				>
					{playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
				</Button>

				<div className="min-w-0 flex-1">
					<Slider
						min={0}
						max={effectiveDuration}
						step={0.05}
						value={[Math.min(currentSec, effectiveDuration)]}
						aria-label={t('tts.player.scrubAria')}
						onValueChange={(vals) => {
							const next = vals[0]
							if (next === undefined || !audioRef.current) return
							stopAtSecRef.current = null
							audioRef.current.currentTime = next
							setCurrentSec(next)
							onTimeUpdate?.(next, durationSec)
						}}
					/>
				</div>

				<span className="shrink-0 font-basalt-mono text-basalt-xs tabular-nums text-basalt-muted-foreground">
					{formatPlayerTime(currentSec)} / {formatPlayerTime(durationSec)}
				</span>

				<Button
					type="button"
					variant="ghost"
					size="sm"
					className="h-7 shrink-0 px-2 font-basalt-mono text-basalt-xs tabular-nums"
					aria-label={t('tts.player.speedAria')}
					onClick={() => setSpeedIdx((prev) => (prev + 1) % SPEEDS.length)}
				>
					{speed}x
				</Button>

				<Button
					type="button"
					variant="ghost"
					size="icon"
					className="size-7 shrink-0"
					aria-label={muted ? t('tts.player.unmute') : t('tts.player.mute')}
					onClick={() => setMuted((prev) => !prev)}
				>
					{muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
				</Button>
			</div>
		</div>
	)
}
