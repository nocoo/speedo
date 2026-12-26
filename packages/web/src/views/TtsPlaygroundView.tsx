import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { Checkbox } from '@nocoo/basalt/components/checkbox'
import { Empty } from '@nocoo/basalt/components/empty'
import { Field } from '@nocoo/basalt/components/field'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { Textarea } from '@nocoo/basalt/components/textarea'
import { toast } from '@nocoo/basalt/components/toast'
import { Play } from '@nocoo/basalt/icons'
import type { TtsMode, TtsPlaygroundSessionRecord, TtsProviderDescriptor } from '@speedo/shared'
import { useEffect, useId, useState } from 'react'

import { CountPill, InfoBadge, MetricPill } from '../components/MetricBadges.tsx'
import { ModelChip, ModelLabel } from '../components/ModelChip.tsx'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '../components/Select.tsx'
import { TtsAudioPlayer } from '../components/TtsAudioPlayer.tsx'
import { WorkspacePageHeader } from '../components/WorkspacePageHeader.tsx'
import { useI18n } from '../i18n/I18nProvider.tsx'
import { ttsPlaygroundAudioUrl, useTtsPlaygroundActions } from '../services/use-tts-hooks.ts'
import { formatLanguageBadgeLabel, formatTtsDefectLabel } from '../viewmodels/badge-format.state.ts'

const LANGUAGES = ['zh-en', 'zh', 'en', 'ja', 'ko'] as const

interface TargetOption {
	key: string
	providerId: string
	displayName: string
	voiceId: string
	voiceName: string
	mode: TtsMode
}

export function TtsPlaygroundView({
	providers,
	initialSessions,
	initialDraft,
	onSessionCreated,
}: {
	providers: readonly TtsProviderDescriptor[]
	initialSessions: readonly TtsPlaygroundSessionRecord[]
	initialDraft?: {
		text?: string
		language?: string
		instruct?: string
		providerId?: string
		voiceId?: string
	} | null
	onSessionCreated: () => void
}) {
	const targetIdPrefix = useId()
	const { locale, t } = useI18n()
	const { sessions, running, synthesize } = useTtsPlaygroundActions(initialSessions)
	const [promptText, setPromptText] = useState(
		initialDraft?.text || '今天我们来聊聊本地语音合成与播客音频评测标准。',
	)
	const [language, setLanguage] = useState(initialDraft?.language || 'zh-en')
	const [instruct, setInstruct] = useState(initialDraft?.instruct || '')
	const [activeSession, setActiveSession] = useState<TtsPlaygroundSessionRecord | null>(
		initialSessions[0] ?? null,
	)
	const [voiceByProvider, setVoiceByProvider] = useState<Record<string, string>>(() => {
		const initial: Record<string, string> = {}
		for (const p of providers) {
			if (p.voices[0]) initial[p.providerId] = p.voices[0].voiceId
		}
		if (initialDraft?.providerId && initialDraft.voiceId) {
			initial[initialDraft.providerId] = initialDraft.voiceId
		}
		return initial
	})

	const availableTargets: (TargetOption & { voices: TtsProviderDescriptor['voices'] })[] =
		providers.flatMap((p) => {
			const voice = p.voices[0]
			if (!voice) return []
			const vId = voiceByProvider[p.providerId] ?? voice.voiceId
			const vObj = p.voices.find((v) => v.voiceId === vId) ?? voice
			return [
				{
					key: p.providerId,
					providerId: p.providerId,
					displayName: p.displayName,
					voiceId: vObj.voiceId,
					voiceName: vObj.displayName,
					mode: p.capabilities.supportsSync ? 'sync' : 'async_longform',
					voices: p.voices,
				},
			]
		})

	const [selectedTargetKeys, setSelectedTargetKeys] = useState<string[]>(() => {
		if (initialDraft?.providerId) {
			const match = availableTargets.find((opt) => opt.providerId === initialDraft.providerId)
			if (match) return [match.key]
		}
		const mockOpt = availableTargets.find((opt) => opt.providerId === 'mock-tts')
		if (mockOpt) return [mockOpt.key]
		const configuredFirst = availableTargets.find((opt) =>
			providers.some((p) => p.providerId === opt.providerId && p.configured),
		)
		return configuredFirst
			? [configuredFirst.key]
			: availableTargets[0]
				? [availableTargets[0].key]
				: []
	})

	useEffect(() => {
		if (!initialDraft) return
		if (initialDraft.text) setPromptText(initialDraft.text)
		if (initialDraft.language) setLanguage(initialDraft.language)
		if (initialDraft.instruct !== undefined) setInstruct(initialDraft.instruct)
		if (initialDraft.providerId) {
			const voice =
				initialDraft.voiceId ??
				providers.find((p) => p.providerId === initialDraft.providerId)?.voices[0]?.voiceId
			if (voice) {
				setVoiceByProvider((prev) => ({
					...prev,
					[initialDraft.providerId as string]: voice,
				}))
				setSelectedTargetKeys([initialDraft.providerId])
			}
		}
	}, [initialDraft, providers])

	const toggleTarget = (key: string) => {
		setSelectedTargetKeys((prev) =>
			prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
		)
	}

	const handleSynthesize = async () => {
		const targets = availableTargets
			.filter((opt) => selectedTargetKeys.includes(opt.key))
			.map((opt) => ({
				providerId: opt.providerId,
				voiceId: opt.voiceId,
				mode: opt.mode,
			}))
		if (!promptText.trim() || targets.length === 0) {
			toast.warning(t('tts.playground.missingInputToast'))
			return
		}
		try {
			const created = await synthesize({
				promptText: promptText.trim(),
				language,
				...(instruct.trim() ? { instruct: instruct.trim() } : {}),
				targets,
			})
			setActiveSession(created)
			onSessionCreated()
			toast.success(t('tts.playground.doneToast', { count: created.outputs.length }))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	return (
		<div className="space-y-basalt-layout-lg">
			<WorkspacePageHeader
				title={t('nav.tts.playground')}
				description={t('tts.playground.subtitle')}
			/>

			<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-12">
				<LayerCard className="xl:col-span-5">
					<LayerCard.Header divided>
						<span className="font-semibold text-basalt-foreground">
							{t('tts.playground.composerTitle')}
						</span>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4">
						<Field label={t('tts.playground.promptLabel')}>
							<Textarea
								rows={4}
								value={promptText}
								onChange={(e) => setPromptText(e.target.value)}
								placeholder={t('tts.playground.promptPlaceholder')}
							/>
						</Field>

						<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<Field label={t('tts.playground.languageLabel')}>
								<Select value={language} onValueChange={setLanguage}>
									<SelectTrigger>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{LANGUAGES.map((lang) => (
											<SelectItem key={lang} value={lang}>
												{formatLanguageBadgeLabel(lang, false, locale)}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</Field>
							<Field label={t('tts.playground.instructLabel')}>
								<Input
									value={instruct}
									onChange={(e) => setInstruct(e.target.value)}
									placeholder={t('tts.playground.instructPlaceholder')}
								/>
							</Field>
						</div>

						<Field label={t('tts.playground.targetsLabel')}>
							<div className="space-y-2">
								{availableTargets.map((opt) => {
									const checked = selectedTargetKeys.includes(opt.key)
									const cbId = `${targetIdPrefix}_${opt.key}`
									return (
										<div
											key={opt.key}
											className="flex items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/70 px-3 py-2 text-xs hover:bg-basalt-muted/20"
										>
											<div className="flex min-w-0 items-center gap-2">
												<Checkbox
													id={cbId}
													checked={checked}
													onCheckedChange={() => toggleTarget(opt.key)}
												/>
												<label htmlFor={cbId} className="min-w-0 cursor-pointer">
													<ModelLabel providerId={opt.providerId} size="sm" />
												</label>
											</div>
											{opt.voices.length > 1 ? (
												<Select
													value={opt.voiceId}
													onValueChange={(nextVoice) =>
														setVoiceByProvider((prev) => ({
															...prev,
															[opt.providerId]: nextVoice,
														}))
													}
												>
													<SelectTrigger size="sm" className="w-36 shrink-0">
														<SelectValue />
													</SelectTrigger>
													<SelectContent>
														{opt.voices.map((v) => (
															<SelectItem key={v.voiceId} value={v.voiceId}>
																{v.displayName}
															</SelectItem>
														))}
													</SelectContent>
												</Select>
											) : (
												<Badge tone="neutral" variant="soft" className="shrink-0">
													{opt.voiceName}
												</Badge>
											)}
										</div>
									)
								})}
							</div>
						</Field>

						<Button
							type="button"
							disabled={running}
							className="w-full"
							onClick={() => void handleSynthesize()}
						>
							<Play className="size-3.5" />
							{running ? t('tts.playground.synthesizing') : t('tts.playground.synthesizeBtn')}
						</Button>
					</LayerCard.Body>
				</LayerCard>

				<div className="space-y-basalt-layout xl:col-span-7">
					<LayerCard>
						<LayerCard.Header divided>
							<span className="font-semibold text-basalt-foreground">
								{t('tts.playground.outputsTitle')}
							</span>
							{activeSession ? <CountPill count={activeSession.outputs.length} /> : null}
						</LayerCard.Header>
						<LayerCard.Body className="space-y-3">
							{!activeSession ? (
								<Empty title={t('tts.playground.emptyOutputs')} size="sm" />
							) : (
								activeSession.outputs.map((out) => (
									<div
										key={out.targetKey}
										className="space-y-2 rounded-basalt-md border border-basalt-border/75 bg-basalt-background/40 p-3.5"
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div className="flex min-w-0 items-center gap-2">
												<ModelChip providerId={out.providerId} size="sm" />
												<Badge tone="neutral" variant="soft" className="font-basalt-mono">
													{out.voiceId}
												</Badge>
											</div>
											<div className="flex flex-wrap items-center gap-1.5 font-basalt-mono text-xs">
												{out.ttfaMs !== undefined && out.ttfaMs !== null ? (
													<MetricPill
														label="TTFA"
														value={`${Math.round(out.ttfaMs)}ms`}
														tone="info"
													/>
												) : null}
												{out.sampleRate ? (
													<MetricPill
														value={`${(out.sampleRate / 1000).toFixed(1).replace(/\.0$/, '')}kHz`}
													/>
												) : null}
												{out.acoustic?.lufsIntegrated !== null &&
												out.acoustic?.lufsIntegrated !== undefined ? (
													<MetricPill
														label="LUFS"
														value={out.acoustic.lufsIntegrated.toFixed(1)}
														variant="soft"
													/>
												) : null}
												{out.acoustic?.snrDb !== null && out.acoustic?.snrDb !== undefined ? (
													<MetricPill
														label="SNR"
														value={`${out.acoustic.snrDb.toFixed(1)}dB`}
														tone={out.acoustic.snrDb >= 25 ? 'success' : 'warning'}
														variant="soft"
													/>
												) : null}
											</div>
										</div>

										{out.callStatus === 'ok' && out.audioRelPath ? (
											<TtsAudioPlayer
												compact
												src={ttsPlaygroundAudioUrl(activeSession.sessionId, out.targetKey)}
												durationHintMs={out.durationMs}
												lufsIntegrated={out.acoustic?.lufsIntegrated}
											/>
										) : (
											<div className="text-xs text-basalt-danger">
												{out.errorMessage || out.callStatus}
											</div>
										)}

										{out.acoustic && out.acoustic.defectFlags.length > 0 ? (
											<div className="flex flex-wrap gap-1">
												{out.acoustic.defectFlags.map((flag) => (
													<InfoBadge
														key={flag}
														tone="warning"
														variant="soft"
														className="text-[11px]"
													>
														{formatTtsDefectLabel(flag)}
													</InfoBadge>
												))}
											</div>
										) : null}
									</div>
								))
							)}
						</LayerCard.Body>
					</LayerCard>

					<LayerCard>
						<LayerCard.Header divided>
							<span className="font-semibold text-basalt-foreground">
								{t('tts.playground.historyTitle')}
							</span>
							<CountPill count={sessions.length} />
						</LayerCard.Header>
						<LayerCard.Body className="space-y-2">
							{sessions.length === 0 ? (
								<p className="text-basalt-sm text-basalt-muted-foreground">
									{t('tts.playground.emptyHistory')}
								</p>
							) : (
								sessions.slice(0, 8).map((sess) => {
									const isActive = activeSession?.sessionId === sess.sessionId
									return (
										<Button
											key={sess.sessionId}
											type="button"
											variant={isActive ? 'secondary' : 'ghost'}
											size="sm"
											aria-pressed={isActive}
											onClick={() => setActiveSession(sess)}
											className="h-auto w-full justify-between gap-3 text-left"
										>
											<span className="truncate font-medium text-basalt-foreground">
												{sess.title}
											</span>
											<div className="flex shrink-0 items-center gap-2">
												<Badge tone="neutral" variant="soft" className="tabular-nums">
													{sess.outputs.length}
												</Badge>
												<InfoBadge tone="info" variant="soft">
													{formatLanguageBadgeLabel(sess.language, false, locale)}
												</InfoBadge>
											</div>
										</Button>
									)
								})
							)}
						</LayerCard.Body>
					</LayerCard>
				</div>
			</div>
		</div>
	)
}
