import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { TAG_COLORS, TagBadge } from '@nocoo/basalt/components/tag-badge'
import { ToggleGroup, ToggleGroupItem } from '@nocoo/basalt/components/toggle-group'
import { AlertTriangle, CheckCircle2, Info, Play } from '@nocoo/basalt/icons'
import { useMemo, useState } from 'react'

import { useI18n } from '../i18n/I18nProvider.tsx'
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
	filterAndSortPlanCases,
	formatEstimatedCost,
	formatEstimatedDuration,
	type SpecPlanEstimate,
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
	const { locale, t } = useI18n()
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
				return <CountPill count={`#${idx + 1}`} tooltip={t('runs.builder.queueOrderTooltip')} />
			},
		},
		{
			id: 'model',
			header: t('runs.planReview.colModel'),
			wrap: true,
			accessor: (s) => (
				<div className="space-y-1">
					<div className="flex flex-wrap items-center gap-1.5">
						<ModelChip providerId={s.providerId} size="md" />
						<InfoBadge
							tone={s.mode === 'streaming' ? 'info' : 'neutral'}
							variant="soft"
							tooltip={describeModeTooltip(s.mode, locale)}
						>
							{formatEvalModeLabel(s.mode, locale)}
						</InfoBadge>
						<InfoBadge
							tone={s.location === 'local' ? 'success' : 'neutral'}
							variant="outline"
							tooltip={describeLocationTooltip(s.location, locale)}
						>
							{formatLocationLabel(s.location, locale)}
						</InfoBadge>
						{s.hotwordsCount > 0 ? (
							<InfoBadge
								tone={
									s.hotwordMaxTerms && s.hotwordsCount > s.hotwordMaxTerms ? 'warning' : 'neutral'
								}
								variant={
									s.hotwordMaxTerms && s.hotwordsCount > s.hotwordMaxTerms ? 'soft' : 'outline'
								}
								className={`tabular-nums ${
									s.hotwordMaxTerms && s.hotwordsCount > s.hotwordMaxTerms
										? TAG_COLORS.warning.className
										: TAG_COLORS.violet.className
								}`}
							>
								{s.hotwordSource === 'suite_glossary'
									? t('runs.planReview.vocabGlossary', { count: s.hotwordsCount })
									: s.hotwordSource === 'suite_glossary+custom'
										? t('runs.planReview.vocabGlossaryPlus', { count: s.hotwordsCount })
										: t('runs.planReview.vocabCustom', { count: s.hotwordsCount })}
							</InfoBadge>
						) : (
							<InfoBadge tone="neutral" variant="outline">
								{t('runs.planReview.vocabBaseline')}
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
							{t('runs.planReview.alreadyRunReplay', {
								shortId: formatShortRunId(s.duplicateRunId),
							})}
						</Button>
					) : null}
				</div>
			),
		},
		{
			id: 'audio',
			header: t('runs.planReview.colAudio'),
			textAlign: 'end',
			accessor: () => (
				<div className="space-y-0.5 text-right">
					<div className="text-basalt-md font-medium tabular-nums">
						{formatDurationCompact(plan.totalDurationMs)}
					</div>
					<div className="text-basalt-xs text-basalt-muted-foreground tabular-nums">
						{t('runs.planReview.callsCount', { count: plan.matchedCount })}
					</div>
				</div>
			),
		},
		{
			id: 'time',
			header: t('runs.planReview.colEstTime'),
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
			header: t('runs.planReview.colEstCost'),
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
			header: t('runs.planReview.colReadiness'),
			accessor: (s) => (
				<InfoBadge tone={s.configured && s.supportedMode ? 'success' : 'danger'} variant="soft" dot>
					{!s.configured
						? t('runs.planReview.statusUnconfigured')
						: !s.supportedMode
							? t('runs.planReview.statusUnsupported')
							: t('runs.planReview.statusReady')}
				</InfoBadge>
			),
		},
	]

	return (
		<div className="w-full space-y-basalt-layout-lg">
			<WorkspacePageHeader
				back={{ label: t('runs.planReview.backToEdit'), onClick: onBack, disabled: launching }}
				title={t('runs.planReview.title')}
				description={
					plan.isGroup
						? t('runs.planReview.descGroup', {
								groupName: plan.groupName,
								suiteName: plan.suiteName,
								cases: plan.matchedCount,
								models: plan.specEstimates.length,
							})
						: t('runs.planReview.descSingle', {
								suiteName: plan.suiteName,
								cases: plan.matchedCount,
								model: plan.specEstimates[0]
									? resolveCanonicalModelName(plan.specEstimates[0].providerId)
									: '',
							})
				}
				actions={
					<Button
						type="button"
						disabled={launching || activeRunLocked || !plan.canConfirm}
						onClick={onConfirm}
					>
						<Play className="mr-1.5 size-3.5" />
						{activeRunLocked
							? t('runs.planReview.runActive')
							: launching
								? t('runs.planReview.starting')
								: plan.isGroup
									? t('runs.planReview.confirmGroup', { count: plan.specEstimates.length })
									: t('runs.planReview.confirmSingle')}
					</Button>
				}
			/>

			<StatGrid columns={4}>
				<StatCard
					label={t('runs.planReview.selectedCases')}
					value={plan.matchedCount}
					subtitle={t('runs.planReview.speechBreakdown', {
						speech: plan.speechCount,
						nonSpeech: plan.nonSpeechCount,
					})}
					trendContent={
						<InfoBadge
							tone="info"
							variant="soft"
							tooltip={describeMfaTooltip(plan.mfaAlignedCount, locale)}
						>
							{t('runs.builder.mfaCount', { count: plan.mfaAlignedCount })}
						</InfoBadge>
					}
				/>
				<StatCard
					label={t('runs.planReview.audioLength')}
					value={formatDurationCompact(plan.totalDurationMs)}
					subtitle={t('runs.planReview.audioLengthSub', {
						avg: formatDurationCompact(plan.avgDurationMs),
						max: formatDurationCompact(plan.maxDurationMs),
					})}
					trendContent={
						<MetricPill
							value={t('runs.planReview.audioMinutes', { min: plan.totalAudioMinutes.toFixed(1) })}
							tooltip={t('runs.planReview.audioMinutesTooltip')}
						/>
					}
				/>
				<StatCard
					label={t('runs.planReview.estimatedDuration')}
					value={formatEstimatedDuration(plan.totalEstimatedWallMs)}
					subtitle={t('runs.planReview.estimatedDurationSub', {
						models: plan.specEstimates.length,
						calls: plan.totalApiCalls,
					})}
					trendContent={
						<MetricPill
							value={t(
								plan.specEstimates.length === 1
									? 'runs.planReview.runCountOne'
									: 'runs.planReview.runCountMany',
								{ count: plan.specEstimates.length },
							)}
							tone="info"
							tooltip={t('runs.planReview.estimatedDurationTooltip')}
						/>
					}
				/>
				<StatCard
					label={t('runs.planReview.estimatedCost')}
					value={formatEstimatedCost(plan.totalEstimatedCostUsd)}
					subtitle={
						plan.totalEstimatedCostUsd > 0
							? t('runs.planReview.costCloudSub')
							: t('runs.planReview.costFreeSub')
					}
					trendContent={
						<InfoBadge
							tone={plan.totalEstimatedCostUsd > 0 ? 'warning' : 'success'}
							variant="soft"
							tooltip={t('runs.planReview.costTooltip')}
						>
							{plan.totalEstimatedCostUsd > 0
								? t('runs.planReview.estUsd')
								: t('runs.planReview.freeBadge')}
						</InfoBadge>
					}
				/>
			</StatGrid>

			{plan.warnings.length > 0 ? (
				<LayerCard>
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<LayerCard.Title>{t('runs.planReview.advisoriesTitle')}</LayerCard.Title>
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
											{t('runs.planReview.levelBlocked')}
										</span>
									) : w.level === 'warning' ? (
										<span className="inline-flex items-center gap-1">
											<AlertTriangle className="size-3" />
											{t('runs.planReview.levelWatch')}
										</span>
									) : (
										<span className="inline-flex items-center gap-1">
											<Info className="size-3" />
											{t('runs.planReview.levelInfo')}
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
						<LayerCard.Title>{t('runs.planReview.modelsTableTitle')}</LayerCard.Title>
						<CountPill count={plan.specEstimates.length} />
					</div>
					<InfoBadge tone="success" variant="soft" dot>
						<CheckCircle2 className="mr-1 size-3" />
						{plan.canConfirm
							? t('runs.planReview.readyToLaunch')
							: t('runs.planReview.actionRequired')}
					</InfoBadge>
				</LayerCard.Header>
				<DataTable
					edge="attached"
					data={plan.specEstimates}
					columns={modelColumns}
					density="compact"
					getRowId={(s) => s.specId}
					aria-label={t('runs.planReview.modelsTableAria')}
				/>
				<LayerCard.Footer className="text-basalt-xs text-basalt-muted-foreground">
					{t('runs.planReview.costFootnote')}
				</LayerCard.Footer>
			</LayerCard>

			<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
				<LayerCard className="xl:col-span-5">
					<LayerCard.Header divided>
						<LayerCard.Title>{t('runs.planReview.suiteBreakdownTitle')}</LayerCard.Title>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4">
						<div className="space-y-2">
							<div className="flex flex-wrap items-center justify-between gap-2 text-basalt-sm">
								<span className="text-basalt-muted-foreground">{t('runs.builder.suite')}</span>
								<SuiteChip datasetId={plan.suiteId} size="sm" />
							</div>
							<div className="flex flex-wrap items-center justify-between gap-2 text-basalt-sm">
								<span className="text-basalt-muted-foreground">
									{t('runs.planReview.caseSetHash')}
								</span>
								<Code className="text-basalt-xs">{plan.selectedSamplesSha256.slice(0, 12)}</Code>
							</div>
							<div className="flex flex-wrap items-center justify-between gap-2 text-basalt-sm">
								<span className="text-basalt-muted-foreground">
									{t('runs.planReview.minAvgMaxLength')}
								</span>
								<span className="font-medium tabular-nums">
									{formatDurationCompact(plan.minDurationMs)} /{' '}
									{formatDurationCompact(plan.avgDurationMs)} /{' '}
									{formatDurationCompact(plan.maxDurationMs)}
								</span>
							</div>
						</div>

						<div className="space-y-2 border-t border-basalt-border/60 pt-3">
							<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
								{t('runs.planReview.slicesHeader', { count: sliceEntries.length })}
							</div>
							<div className="flex flex-wrap gap-2">
								{sliceEntries.map(([sliceName, count]) => (
									<InfoTooltip key={sliceName} tooltip={describeSliceTooltip(sliceName, locale)}>
										<TagBadge name={`${sliceName} (${count})`} size="sm" />
									</InfoTooltip>
								))}
							</div>
						</div>

						<div className="space-y-2 border-t border-basalt-border/60 pt-3">
							<div className="text-basalt-xs font-medium uppercase tracking-wide text-basalt-muted-foreground">
								{t('runs.planReview.languagesHeader', { count: languageEntries.length })}
							</div>
							<div className="flex flex-wrap gap-2">
								{languageEntries.map(([lang, count]) => (
									<InfoBadge
										key={lang}
										tone={lang === 'none' ? 'warning' : 'neutral'}
										variant="soft"
										tooltip={describeLanguageTooltip(lang, lang === 'none', locale)}
									>
										{formatLanguageBadgeLabel(lang, lang === 'none', locale)}: {count}
									</InfoBadge>
								))}
							</div>
						</div>
					</LayerCard.Body>
				</LayerCard>

				<LayerCard className="xl:col-span-7">
					<LayerCard.Header divided>
						<div className="flex items-center gap-2">
							<LayerCard.Title>{t('runs.planReview.includedCasesTitle')}</LayerCard.Title>
							<CountPill
								count={`${filteredCases.length}/${plan.cases.length}`}
								tooltip={t('runs.planReview.includedCasesTooltip')}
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
								<ToggleGroupItem value="order">{t('runs.planReview.sortOrder')}</ToggleGroupItem>
								<ToggleGroupItem value="longest">
									{t('runs.planReview.sortLongest')}
								</ToggleGroupItem>
							</ToggleGroup>
							<SearchInput
								value={caseQuery}
								onValueChange={setCaseQuery}
								placeholder={t('runs.planReview.filterPlaceholder')}
								className="w-56"
							/>
						</div>
					</LayerCard.Header>
					<LayerCard.Body>
						<div className="max-h-96 space-y-2 overflow-y-auto pr-1">
							{filteredCases.length === 0 ? (
								<div className="py-6 text-center text-basalt-sm text-basalt-muted-foreground">
									{t('runs.planReview.noCasesMatch')}
								</div>
							) : (
								filteredCases.map((c, idx) => (
									<div
										key={c.sampleId}
										className="flex flex-wrap items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 px-3 py-2"
									>
										<div className="flex min-w-0 flex-wrap items-center gap-2">
											<CountPill count={`#${idx + 1}`} />
											<Code className="text-basalt-sm">{c.sampleId}</Code>
											<InfoTooltip tooltip={describeSliceTooltip(c.slice, locale)}>
												<TagBadge name={c.slice} size="sm" />
											</InfoTooltip>
											<InfoBadge
												tone={c.isNonSpeech ? 'warning' : 'neutral'}
												variant="outline"
												tooltip={describeLanguageTooltip(c.language, c.isNonSpeech, locale)}
											>
												{formatLanguageBadgeLabel(c.language, c.isNonSpeech, locale)}
											</InfoBadge>
											{c.hasWordAlignments ? (
												<InfoBadge
													tone="success"
													variant="soft"
													tooltip={describeMfaTooltip(undefined, locale)}
												>
													MFA
												</InfoBadge>
											) : null}
										</div>
										<MetricPill
											value={formatDurationCompact(c.durationMs)}
											tooltip={t('runs.planReview.caseDurationTooltip')}
										/>
									</div>
								))
							)}
						</div>
					</LayerCard.Body>
				</LayerCard>
			</div>
		</div>
	)
}
