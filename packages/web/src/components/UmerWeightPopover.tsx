import { Button } from '@nocoo/basalt/components/button'
import { Input } from '@nocoo/basalt/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '@nocoo/basalt/components/popover'
import { Slider } from '@nocoo/basalt/components/slider'
import { TAG_COLORS } from '@nocoo/basalt/components/tag-badge'
import { toast } from '@nocoo/basalt/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { SlidersHorizontal, Trash2 } from '@nocoo/basalt/icons'
import { UMER_WEIGHT_PRESETS, type UmerWeightConfig } from '@speedo/shared'
import { useState } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
import { useUmerPresetMutation } from '../services/use-speedo-hooks.ts'
import { formatUmerWeightSummary, normalizeRuleSemWeights } from '../viewmodels/four-axis.state.ts'

const BUILTIN_IDS = new Set(UMER_WEIGHT_PRESETS.map((p) => p.id))

export function UmerWeightPopover({
	value,
	presets,
	onChange,
	onPresetsChanged,
}: {
	value: UmerWeightConfig
	presets: readonly UmerWeightConfig[]
	onChange: (next: UmerWeightConfig) => void
	onPresetsChanged?: (nextPresets: UmerWeightConfig[]) => void
}) {
	const { t } = useI18n()
	const [draftName, setDraftName] = useState('')
	const { savePreset, removePreset, saving } = useUmerPresetMutation()

	const allPresets = presets.length > 0 ? presets : UMER_WEIGHT_PRESETS
	const r = Math.max(0, value.weights.rule_mer ?? 0)
	const s = Math.max(0, value.weights.sem_mer ?? 0)
	const total = r + s
	const rulePct = total > 0 ? Math.round((r / total) * 100) : 40
	const semPct = 100 - rulePct
	const weightSummary = formatUmerWeightSummary(value)

	const handleRuleSliderChange = (vals: number[]) => {
		const nextRule = vals[0] ?? rulePct
		onChange({
			...value,
			id: `custom:live_${nextRule}_${100 - nextRule}`,
			label: `UMER (${nextRule}/${100 - nextRule})`,
			weights: normalizeRuleSemWeights(nextRule),
		})
	}

	const handleSavePreset = async () => {
		const label = draftName.trim()
		if (!label) return
		try {
			const slug = label
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '_')
				.replace(/^_|_$/g, '')
			const nextPreset: UmerWeightConfig = {
				...value,
				id: `custom:${slug || Date.now()}`,
				label,
			}
			const res = await savePreset(nextPreset)
			onPresetsChanged?.(res.presets)
			onChange(nextPreset)
			setDraftName('')
			toast.success(t('leaderboard.umer.savedToast', { label }))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const handleDeletePreset = async (presetId: string) => {
		try {
			const res = await removePreset(presetId)
			onPresetsChanged?.(res.presets)
			if (value.id === presetId && res.presets[0]) {
				onChange(res.presets[0])
			}
			toast.success(t('leaderboard.umer.deletedToast'))
		} catch (err) {
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	return (
		<Popover>
			<PopoverTrigger asChild>
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="gap-2 tabular-nums"
					data-testid="umer-weight-trigger"
				>
					<SlidersHorizontal className="size-3.5 text-basalt-muted-foreground" />
					<span>{t('leaderboard.umer.triggerLabel', { weights: weightSummary })}</span>
					{value.audioArbMode === 'text_only' ? (
						<span
							className={`rounded-basalt-sm border px-1.5 py-0 text-basalt-xs ${TAG_COLORS.info.className}`}
						>
							Text
						</span>
					) : null}
					{value.missingPolicy === 'provisional' ? (
						<span
							className={`rounded-basalt-sm border px-1.5 py-0 text-basalt-xs ${TAG_COLORS.amber.className}`}
						>
							Est
						</span>
					) : null}
				</Button>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-80 space-y-3 p-4">
				<div className="space-y-1">
					<div className="text-basalt-sm font-semibold text-basalt-foreground">
						{t('leaderboard.umer.title')}
					</div>
					<p className="text-basalt-xs text-basalt-muted-foreground">
						{t('leaderboard.umer.subtitle')}
					</p>
				</div>

				{/* Presets */}
				<div className="space-y-1.5">
					<div className="text-basalt-xs font-medium text-basalt-muted-foreground">
						{t('leaderboard.umer.presets')}
					</div>
					<div className="flex flex-wrap gap-1.5">
						{allPresets.map((preset) => {
							const active = value.id === preset.id
							const isCustom = !BUILTIN_IDS.has(preset.id)
							return (
								<div key={preset.id} className="inline-flex items-center gap-0.5">
									<Button
										type="button"
										size="sm"
										variant={active ? 'default' : 'outline'}
										className="h-7 px-2 text-basalt-xs"
										onClick={() => onChange(preset)}
									>
										{preset.label}
									</Button>
									{isCustom ? (
										<Button
											type="button"
											size="sm"
											variant="ghost"
											className="size-7 p-0 text-basalt-muted-foreground hover:text-basalt-danger"
											aria-label={t('leaderboard.umer.deletePresetAria', {
												label: preset.label,
											})}
											onClick={() => void handleDeletePreset(preset.id)}
										>
											<Trash2 className="size-3.5" />
										</Button>
									) : null}
								</div>
							)
						})}
					</div>
				</div>

				{/* Weight Slider */}
				<div className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-muted/30 p-3">
					<div className="flex items-center justify-between text-basalt-xs font-medium tabular-nums">
						<span>{t('leaderboard.umer.ruleWeight', { pct: rulePct })}</span>
						<span>{t('leaderboard.umer.semWeight', { pct: semPct })}</span>
					</div>
					<Slider
						min={0}
						max={100}
						step={5}
						value={[rulePct]}
						onValueChange={handleRuleSliderChange}
						labels={[t('leaderboard.umer.ruleWeight', { pct: rulePct })]}
					/>
				</div>

				{/* Audio Arb Mode */}
				<div className="space-y-1.5">
					<div className="text-basalt-xs font-medium text-basalt-muted-foreground">
						{t('leaderboard.umer.audioArbLabel')}
					</div>
					<ToggleGroup
						type="single"
						value={value.audioArbMode}
						className="w-full"
						onValueChange={(v) => {
							if (v === 'prefer_available' || v === 'text_only') {
								onChange({ ...value, audioArbMode: v })
							}
						}}
					>
						<ToggleGroupItem value="prefer_available" className="flex-1 text-basalt-xs">
							{t('leaderboard.umer.audioArbPrefer')}
						</ToggleGroupItem>
						<ToggleGroupItem value="text_only" className="flex-1 text-basalt-xs">
							{t('leaderboard.umer.audioArbTextOnly')}
						</ToggleGroupItem>
					</ToggleGroup>
				</div>

				{/* Missing Policy */}
				<div className="space-y-1.5">
					<div className="text-basalt-xs font-medium text-basalt-muted-foreground">
						{t('leaderboard.umer.missingPolicyLabel')}
					</div>
					<ToggleGroup
						type="single"
						value={value.missingPolicy ?? 'strict'}
						className="w-full"
						onValueChange={(v) => {
							if (v === 'strict' || v === 'provisional') {
								onChange({ ...value, missingPolicy: v })
							}
						}}
					>
						<ToggleGroupItem value="strict" className="flex-1 text-basalt-xs">
							{t('leaderboard.umer.policyStrict')}
						</ToggleGroupItem>
						<ToggleGroupItem value="provisional" className="flex-1 text-basalt-xs">
							{t('leaderboard.umer.policyProvisional')}
						</ToggleGroupItem>
					</ToggleGroup>
				</div>

				{/* Save Custom Preset */}
				{onPresetsChanged ? (
					<div className="flex items-center gap-2 border-t border-basalt-border/60 pt-3">
						<Input
							size="sm"
							className="min-w-0 flex-1"
							value={draftName}
							onChange={(e) => setDraftName(e.target.value)}
							placeholder={t('leaderboard.umer.savePresetPlaceholder')}
							onKeyDown={(e) => {
								if (e.key === 'Enter') void handleSavePreset()
							}}
						/>
						<Button
							type="button"
							size="sm"
							variant="secondary"
							className="shrink-0 whitespace-nowrap"
							disabled={saving || !draftName.trim()}
							onClick={() => void handleSavePreset()}
						>
							{t('leaderboard.umer.savePresetBtn')}
						</Button>
					</div>
				) : null}
			</PopoverContent>
		</Popover>
	)
}
