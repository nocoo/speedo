import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { AlertTriangle, CheckCircle2, Info, Play } from '@nocoo/basalt/icons'
import { useMemo, useState } from 'react'
import {
	formatEvalModeLabel,
	formatLanguageBadgeLabel,
	formatLocationLabel,
} from '../viewmodels/badge-format.state.ts'
import {
	describeLanguageTooltip,
	describeLocationTooltip,
	describeMfaTooltip,
	describeModeTooltip,
	describeSliceTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { formatDurationCompact } from '../viewmodels/cases.state.ts'
import { resolveCanonicalModelName } from '../viewmodels/model-identity.state.ts'
import { formatShortRunId } from '../viewmodels/run-identity.state.ts'
import {
	type EvalExecutionPlan,
	type SpecPlanEstimate,
	filterAndSortPlanCases,
	formatEstimatedCost,
	formatEstimatedDuration,
} from '../viewmodels/run-plan.state.ts'
import { CountPill, InfoBadge, InfoTooltip, MetricPill } from './MetricBadges.tsx'
import { ModelChip } from './ModelChip.tsx'
import { SearchInput } from './SearchInput.tsx'
import { SuiteChip } from './SuiteChip.tsx'
import { WorkspacePageHeader } from './WorkspacePageHeader.tsx'

export function RunPlanReview({
	plan,
	launching,
	activeRunLocked,
	onBack,
	onConfirm,
	onOpenReplay,
}: {
	plan: EvalExecutionPlan
	launching: boolean
	activeRunLocked: boolean
	onBack: () => void
	onConfirm: () => void
	onOpenReplay: (runId: string) => void
}) {
	const [caseQuery, setCaseQuery] = useState('')
	const [caseSort, setCaseSort] = useState<'order' | 'longest'>('order')

	const filteredCases = useMemo(
		() => filterAndSortPlanCases(plan.cases, caseQuery, caseSort),
		[plan.cases, caseQuery, caseSort],
	)

	const sliceEntries = Object.entries(plan.sliceCounts).sort((a, b) => b[1] - a[1])
	const languageEntries = Object.entries(plan.languageCounts).sort((a, b) => b[1] - a[1])

	const modelColumns: DataTableColumn<SpecPlanEstimate>[] = [
		{
			id: 'order',
			header: '#',
			width: '52px',
			sortable: false,
			accessor: (s) => {
				const idx = plan.specEstimates.indexOf(s)
				return <CountPill count={`#${idx + 1}`} tooltip="队列串行执行顺序" />
			},
		},
		{
			id: 'model',
			header: 'Model',
			wrap: true,
			accessor: (s) => (
				<div className="space-y-1">
					<div className="flex flex-wrap items-center gap-1.5">
						<ModelChip providerId={s.providerId} size="md" />
						<InfoBadge
							tone={s.mode === 'streaming' ? 'info' : 'neutral'}
							variant="soft"
							tooltip={describeModeTooltip(s.mode)}
						>
							{formatEvalModeLabel(s.mode)}
						</InfoBadge>
						<InfoBadge
							tone={s.location === 'local' ? 'success' : 'neutral'}
							variant="outline"
							tooltip={describeLocationTooltip(s.location)}
						>
							{formatLocationLabel(s.location)}
						</InfoBadge>
						{s.hotwordsCount > 0 ? (
							<InfoBadge
								tone={s.hotwordMaxTerms && s.hotwordsCount > s.hotwordMaxTerms ? 'warning' : 'info'}
								variant="soft"
								className="border border-violet-500/30 bg-violet-500/12 text-violet-700 dark:text-violet-300 tabular-nums"
							>
								{s.hotwordSource === 'suite_glossary'
									? `Glossary · ${s.hotwordsCount}`
									: s.hotwordSource === 'suite_glossary+custom'
										? `Glossary+ · ${s.hotwordsCount}`
										: `Vocab · ${s.hotwordsCount}`}
							</InfoBadge>
						) : (
							<InfoBadge tone="neutral" variant="outline">
								Baseline
							</InfoBadge>
						)}
					</div>
					{s.duplicateRunId ? (
						<Button
							type="button"
							size="sm"
							variant="ghost"
							className="h-auto px-1.5 py-0.5 text-basalt-xs"
							onClick={() => {
								if (s.duplicateRunId) onOpenReplay(s.duplicateRunId)
							}}
						>
							Already run {formatShortRunId(s.duplicateRunId)} · Open Replay
						</Button>
					) : null}
				</div>
			),
		},
		{
			id: 'audio',
			header: 'Audio',
			textAlign: 'end',
			accessor: () => (
				<div className="space-y-0.5 text-right">
					<div className="text-basalt-md font-medium tabular-nums">
						{formatDurationCompact(plan.totalDurationMs)}
					</div>
					<div className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
						{plan.matchedCount} calls
					</div>
				</div>
			),
		},
		{
			id: 'time',
			header: 'Est. Time',
			textAlign: 'end',
			accessor: (s) => (
				<div className="space-y-0.5 text-right">
					<div className="text-basalt-md font-semibold tabular-nums">
						{formatEstimatedDuration(s.estimatedWallMs)}
					</div>
					<div className="text-basalt-xs text-basalt-muted-foreground">{s.speedBasis}</div>
				</div>
			),
		},
		{
			id: 'cost',
			header: 'Est. Cost',
			textAlign: 'end',
			accessor: (s) => (
				<div className="space-y-0.5 text-right">
					<div className="text-basalt-md font-semibold tabular-nums">
						{formatEstimatedCost(s.estimatedCostUsd)}
					</div>
					<div className="text-basalt-xs text-basalt-muted-foreground">{s.pricingBasis}</div>
				</div>
			),
		},
		{
			id: 'status',
			header: 'Readiness',
			accessor: (s) => (
				<InfoBadge tone={s.configured && s.supportedMode ? 'success' : 'danger'} variant="soft" dot>
					{!s.configured ? 'Unconfigured' : !s.supportedMode ? 'Unsupported' : 'Ready'}
				</InfoBadge>
			),
		},
	]

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				back={{ label: 'Back to Edit', onClick: onBack, disabled: launching }}
				title="Execution Plan"
				description={
					plan.isGroup
						? `${plan.groupName} · ${plan.suiteName} (${plan.matchedCount} cases · ${plan.specEstimates.length} models)`
						: `${plan.suiteName} · ${plan.matchedCount} cases · ${plan.specEstimates[0] ? resolveCanonicalModelName(plan.specEstimates[0].providerId) : ''}`
				}
				actions={
					<Button
						type="button"
						size="sm"
						disabled={launching || activeRunLocked || !plan.canConfirm}
						onClick={onConfirm}
					>
						<Play className="mr-1.5 size-3.5" />
						{activeRunLocked
							? 'Run Active...'
							: launching
								? 'Starting...'
								: plan.isGroup
									? `Confirm & Start Group (${plan.specEstimates.length})`
									: 'Confirm & Start Run'}
					</Button>
				}
			/>

			<StatGrid columns={4}>
				<StatCard
					label="Selected Cases"
					value={plan.matchedCount}
					subtitle={`${plan.speechCount} speech · ${plan.nonSpeechCount} non-speech`}
					trendContent={
						<InfoBadge
							tone="info"
							variant="soft"
							tooltip={describeMfaTooltip(plan.mfaAlignedCount)}
						>
							{plan.mfaAlignedCount} MFA
						</InfoBadge>
					}
				/>
				<StatCard
					label="Audio Length"
					value={formatDurationCompact(plan.totalDurationMs)}
					subtitle={`avg ${formatDurationCompact(plan.avgDurationMs)} · max ${formatDurationCompact(plan.maxDurationMs)}`}
					trendContent={
						<MetricPill
							value={`${plan.totalAudioMinutes.toFixed(1)} min`}
							tooltip="本次计划选中 Case 的累计音频时长（计费按音频时长估算）"
						/>
					}
				/>
				<StatCard
					label="Estimated Duration"
					value={formatEstimatedDuration(plan.totalEstimatedWallMs)}
					subtitle={`${plan.specEstimates.length} model(s) · ${plan.totalApiCalls} calls`}
					trendContent={
						<MetricPill
							value={`${plan.specEstimates.length} run${plan.specEstimates.length > 1 ? 's' : ''}`}
							tone="info"
							tooltip="基于历史实测 RTFx 或流式 1.0x 实时倍率估算的总墙钟耗时"
						/>
					}
				/>
				<StatCard
					label="Estimated Cost"
					value={formatEstimatedCost(plan.totalEstimatedCostUsd)}
					subtitle={
						plan.totalEstimatedCostUsd > 0
							? 'Reference estimate (cloud API)'
							: 'Local / Mock (Free)'
					}
					trendContent={
						<InfoBadge
							tone={plan.totalEstimatedCostUsd > 0 ? 'warning' : 'success'}
							variant="soft"
							tooltip="参考费率按音频分钟数估算（实际账单以云厂商计费页为准）"
						>
							{plan.totalEstimatedCostUsd > 0 ? 'Est. USD' : 'Free'}
						</InfoBadge>
					}
				/>
			</StatGrid>

			{plan.warnings.length > 0 ? (
				<LayerCard>
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<LayerCard.Title>Pre-Flight Advisories</LayerCard.Title>
							<CountPill count={plan.warnings.length} />
						</div>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-2">
						{plan.warnings.map((w) => (
							<div
								key={w.id}
								className="flex items-start gap-2.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 px-3 py-2 text-basalt-sm"
							>
								<InfoBadge
									tone={w.level === 'error' ? 'danger' : w.level === 'warning' ? 'warning' : 'info'}
									variant="soft"
									dot
									className="mt-0.5 shrink-0"
								>
									{w.level === 'error' ? (
										<span className="inline-flex items-center gap-1">
											<AlertTriangle className="size-3" />
											Blocked
										</span>
									) : w.level === 'warning' ? (
										<span className="inline-flex items-center gap-1">
											<AlertTriangle className="size-3" />
											Watch
										</span>
									) : (
										<span className="inline-flex items-center gap-1">
											<Info className="size-3" />
											Info
										</span>
									)}
								</InfoBadge>
								<span className="leading-basalt-relaxed text-basalt-foreground">{w.message}</span>
							</div>
						))}
					</LayerCard.Body>
				</LayerCard>
			) : null}

			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex items-center gap-2">
						<LayerCard.Title>Models Time & Cost Breakdown</LayerCard.Title>
						<CountPill count={plan.specEstimates.length} />
					</div>
					<InfoBadge tone="success" variant="soft" dot>
						<CheckCircle2 className="mr-1 size-3" />
						{plan.canConfirm ? 'Ready to Launch' : 'Action Required'}
					</InfoBadge>
				</LayerCard.Header>
				<DataTable
					edge="attached"
					data={plan.specEstimates}
					columns={modelColumns}
					density="compact"
					getRowId={(s) => s.specId}
					aria-label="Execution plan models"
				/>
				<LayerCard.Body className="border-t border-basalt-border/60 py-2.5 text-basalt-xs text-basalt-muted-foreground">
					Cost estimates use reference per-audio-minute rates for cloud models and $0.00 for local
					inference. Batch runtime uses observed historical RTFx when prior runs exist for that
					model.
				</LayerCard.Body>
			</LayerCard>

			<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
				<LayerCard className="xl:col-span-5">
					<LayerCard.Header divided>
						<LayerCard.Title>Suite & Slice Breakdown</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4">
						<div className="space-y-1.5">
							<div className="flex flex-wrap items-center justify-between gap-2 text-basalt-sm">
								<span className="text-basalt-muted-foreground">Suite</span>
								<SuiteChip datasetId={plan.suiteId} size="sm" />
							</div>
							<div className="flex flex-wrap items-center justify-between gap-2 text-basalt-sm">
								<span className="text-basalt-muted-foreground">Case Set Hash</span>
								<Code className="text-basalt-xs">{plan.selectedSamplesSha256.slice(0, 12)}</Code>
							</div>
							<div className="flex flex-wrap items-center justify-between gap-2 text-basalt-sm">
								<span className="text-basalt-muted-foreground">Min / Avg / Max Length</span>
								<span className="font-medium tabular-nums">
									{formatDurationCompact(plan.minDurationMs)} /{' '}
									{formatDurationCompact(plan.avgDurationMs)} /{' '}
									{formatDurationCompact(plan.maxDurationMs)}
								</span>
							</div>
						</div>

						<div className="space-y-1.5 border-t border-basalt-border/60 pt-3">
							<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
								Slices ({sliceEntries.length})
							</div>
							<div className="flex flex-wrap gap-1.5">
								{sliceEntries.map(([sliceName, count]) => (
									<InfoTooltip key={sliceName} tooltip={describeSliceTooltip(sliceName)}>
										<TagBadge name={`${sliceName} (${count})`} size="sm" />
									</InfoTooltip>
								))}
							</div>
						</div>

						<div className="space-y-1.5 border-t border-basalt-border/60 pt-3">
							<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
								Languages ({languageEntries.length})
							</div>
							<div className="flex flex-wrap gap-1.5">
								{languageEntries.map(([lang, count]) => (
									<InfoBadge
										key={lang}
										tone={lang === 'none' ? 'warning' : 'neutral'}
										variant="soft"
										tooltip={describeLanguageTooltip(lang, lang === 'none')}
									>
										{formatLanguageBadgeLabel(lang, lang === 'none')}: {count}
									</InfoBadge>
								))}
							</div>
						</div>
					</LayerCard.Body>
				</LayerCard>

				<LayerCard className="xl:col-span-7">
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<LayerCard.Title>Included Cases</LayerCard.Title>
							<CountPill
								count={`${filteredCases.length}/${plan.cases.length}`}
								tooltip="本次计划实际包含并排序展示的 Case 清单"
							/>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<ToggleGroup
								type="single"
								value={caseSort}
								onValueChange={(v) => {
									if (v === 'order' || v === 'longest') setCaseSort(v)
								}}
							>
								<ToggleGroupItem value="order">Order</ToggleGroupItem>
								<ToggleGroupItem value="longest">Longest</ToggleGroupItem>
							</ToggleGroup>
							<SearchInput
								value={caseQuery}
								onValueChange={setCaseQuery}
								placeholder="Filter case ID, slice, lang..."
								className="w-56"
							/>
						</div>
					</LayerCard.Header>
					<LayerCard.Body className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
						{filteredCases.length === 0 ? (
							<div className="py-6 text-center text-basalt-sm text-basalt-muted-foreground">
								No cases match the current filter.
							</div>
						) : (
							filteredCases.map((c, idx) => (
								<div
									key={c.sampleId}
									className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 px-3 py-2"
								>
									<div className="flex min-w-0 flex-wrap items-center gap-1.5">
										<CountPill count={`#${idx + 1}`} />
										<Code className="text-basalt-sm">{c.sampleId}</Code>
										<InfoTooltip tooltip={describeSliceTooltip(c.slice)}>
											<TagBadge name={c.slice} size="sm" />
										</InfoTooltip>
										<InfoBadge
											tone={c.isNonSpeech ? 'warning' : 'neutral'}
											variant="outline"
											tooltip={describeLanguageTooltip(c.language, c.isNonSpeech)}
										>
											{formatLanguageBadgeLabel(c.language, c.isNonSpeech)}
										</InfoBadge>
										{c.hasWordAlignments ? (
											<InfoBadge tone="success" variant="soft" tooltip={describeMfaTooltip()}>
												MFA
											</InfoBadge>
										) : null}
									</div>
									<MetricPill
										value={formatDurationCompact(c.durationMs)}
										tooltip="单条 Case 音频时长"
									/>
								</div>
							))
						)}
					</LayerCard.Body>
				</LayerCard>
			</div>
		</div>
	)
}
