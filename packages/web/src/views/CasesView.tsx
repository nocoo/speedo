import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { Code } from '@nocoo/basalt/components/code'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { PageHeader } from '@nocoo/basalt/components/page-header'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@nocoo/basalt/components/select'
import { StatCard, StatGrid } from '@nocoo/basalt/components/stat-card'
import { Switch } from '@nocoo/basalt/components/switch'
import { TagBadge } from '@nocoo/basalt/components/tag-badge'
import { toast } from '@nocoo/basalt/components/toast'
import { FlaskConical, Play, Square } from '@nocoo/basalt/icons'
import type { DatasetCatalogEntry, DatasetRunSelector, ManifestSample } from '@speedo/shared'
import { useEffect, useMemo, useState } from 'react'
import { MfaWordChips } from '../components/DiffTokens.tsx'
import { CountPill, MetricPill } from '../components/MetricBadges.tsx'
import { fetchDatasetDetail } from '../services/api-client.ts'
import {
	playFullAudioUrl,
	playWavSliceRange,
	stopAudioPlayback,
} from '../services/audio-clip-player.ts'
import {
	type CasesFilterState,
	buildDatasetHierarchy,
	casesFilterToRunSelector,
	defaultCasesFilter,
	filterDatasetCases,
	formatDurationCompact,
} from '../viewmodels/cases.state.ts'

export function CasesView({
	datasets,
	initialDatasetId,
	initialSampleId,
	onTestInPlayground,
	onLaunchSelector,
}: {
	datasets: readonly DatasetCatalogEntry[]
	initialDatasetId?: string
	initialSampleId?: string
	onTestInPlayground: (datasetId: string, sampleId: string) => void
	onLaunchSelector: (selector: DatasetRunSelector) => void
}) {
	const fallbackDataset = initialDatasetId ?? datasets[0]?.datasetId ?? 'smoke-v1.0'
	const [filter, setFilter] = useState<CasesFilterState>(() => defaultCasesFilter(fallbackDataset))
	const [samples, setSamples] = useState<ManifestSample[]>([])
	const [facets, setFacets] = useState<{
		tiers: string[]
		slices: string[]
		subslices: string[]
		languages: string[]
	}>({ tiers: [], slices: [], subslices: [], languages: [] })
	const [loading, setLoading] = useState(false)
	const [selectedSampleId, setSelectedSampleId] = useState<string | null>(initialSampleId ?? null)
	const [playingState, setPlayingState] = useState<string | null>(null)

	useEffect(() => {
		if (initialDatasetId && initialDatasetId !== filter.datasetId) {
			setFilter(defaultCasesFilter(initialDatasetId))
		}
	}, [initialDatasetId, filter.datasetId])

	useEffect(() => {
		let cancelled = false
		setLoading(true)
		fetchDatasetDetail(filter.datasetId)
			.then((detail) => {
				if (cancelled) return
				setSamples(detail.samples)
				setFacets({
					tiers: detail.facets.tiers,
					slices: detail.facets.slices,
					subslices: detail.facets.subslices,
					languages: detail.facets.languages,
				})
				setSelectedSampleId((prev) => {
					if (prev && detail.samples.some((s) => s.sampleId === prev)) return prev
					return detail.samples[0]?.sampleId ?? null
				})
			})
			.catch((err) => {
				if (!cancelled) toast.danger(err instanceof Error ? err.message : String(err))
			})
			.finally(() => {
				if (!cancelled) setLoading(false)
			})
		return () => {
			cancelled = true
		}
	}, [filter.datasetId])

	useEffect(() => () => stopAudioPlayback(), [])

	const hierarchy = useMemo(() => buildDatasetHierarchy(samples), [samples])
	const filteredSamples = useMemo(() => filterDatasetCases(samples, filter), [samples, filter])

	const selectedSample = useMemo(
		() =>
			filteredSamples.find((s) => s.sampleId === selectedSampleId) ?? filteredSamples[0] ?? null,
		[filteredSamples, selectedSampleId],
	)

	const totalFilteredDuration = useMemo(
		() => filteredSamples.reduce((acc, s) => acc + s.audio.durationMs, 0),
		[filteredSamples],
	)

	const columns: DataTableColumn<ManifestSample>[] = [
		{
			id: 'sampleId',
			header: 'Sample ID',
			accessor: (row) => (
				<Button
					type="button"
					variant={selectedSample?.sampleId === row.sampleId ? 'secondary' : 'ghost'}
					size="sm"
					onClick={() => setSelectedSampleId(row.sampleId)}
					className="h-auto px-1.5 py-0.5"
				>
					<Code className="text-basalt-sm">{row.sampleId}</Code>
				</Button>
			),
			sortValue: (row) => row.sampleId,
		},
		{
			id: 'slice',
			header: 'Slice / Subslice',
			accessor: (row) => (
				<div className="flex flex-col items-start gap-1">
					<TagBadge name={row.tags.slice} size="sm" />
					<span className="text-basalt-xs text-basalt-muted-foreground">{row.tags.subslice}</span>
				</div>
			),
			sortValue: (row) => `${row.tags.slice}:${row.tags.subslice}`,
		},
		{
			id: 'meta',
			header: 'Lang · Dur · MFA',
			accessor: (row) => (
				<div className="flex items-center gap-1">
					<Badge tone={row.groundTruth.isNonSpeechFixture ? 'warning' : 'neutral'} variant="soft">
						{row.groundTruth.language}
					</Badge>
					<MetricPill value={`${(row.audio.durationMs / 1000).toFixed(1)}s`} />
					{row.tags.hasWordAlignments ? (
						<Badge tone="success" variant="soft" className="tabular-nums">
							{row.wordAlignments.length}w
						</Badge>
					) : null}
				</div>
			),
			sortValue: (row) => row.audio.durationMs,
		},
		{
			id: 'ref',
			header: 'Formatted Reference',
			wrap: true,
			accessor: (row) => (
				<span className="line-clamp-2 text-basalt-md text-basalt-foreground">
					{row.groundTruth.isNonSpeechFixture
						? '(Non-Speech Redline Fixture)'
						: row.groundTruth.refFormatted}
				</span>
			),
		},
	]

	const handlePlayFull = async () => {
		if (!selectedSample) return
		try {
			const url = `/api/datasets/${encodeURIComponent(filter.datasetId)}/audio/${encodeURIComponent(selectedSample.sampleId)}`
			setPlayingState('Full utterance')
			await playFullAudioUrl(url, () => setPlayingState(null))
		} catch (err) {
			setPlayingState(null)
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	const handlePlayWord = async (startMs: number, endMs: number, label: string) => {
		if (!selectedSample) return
		try {
			const url = `/api/datasets/${encodeURIComponent(filter.datasetId)}/audio/${encodeURIComponent(selectedSample.sampleId)}`
			setPlayingState(label)
			await playWavSliceRange({
				url,
				clipStartMs: startMs,
				clipEndMs: endMs,
				sampleRate: selectedSample.audio.sampleRate,
				totalDurationMs: selectedSample.audio.durationMs,
				onEnded: () => setPlayingState(null),
			})
		} catch (err) {
			setPlayingState(null)
			toast.danger(err instanceof Error ? err.message : String(err))
		}
	}

	return (
		<div className="space-y-basalt-layout">
			<PageHeader
				title="Cases Explorer"
				description="Read-only hierarchical browser for local audio datasets, MFA word alignments, and dual-track ground truth. Datasets are managed on disk via CLI/skills."
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<Select
							value={filter.datasetId}
							onValueChange={(val) => setFilter(defaultCasesFilter(val))}
						>
							<SelectTrigger className="w-[220px] [&>span]:truncate">
								<SelectValue placeholder="Dataset" />
							</SelectTrigger>
							<SelectContent>
								{datasets.map((d) => (
									<SelectItem key={d.datasetId} value={d.datasetId}>
										{d.datasetId} ({d.sampleCount})
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<Button
							type="button"
							size="sm"
							onClick={() => onLaunchSelector(casesFilterToRunSelector(filter))}
							disabled={filteredSamples.length === 0}
						>
							<Play className="mr-1.5 size-3.5" />
							Run Eval ({filteredSamples.length})
						</Button>
					</div>
				}
			/>

			<StatGrid columns={4}>
				<StatCard
					label="Matched Cases"
					value={filteredSamples.length}
					subtitle={`of ${samples.length} in ${filter.datasetId}`}
				/>
				<StatCard
					label="Total Audio"
					value={formatDurationCompact(totalFilteredDuration)}
					subtitle="16kHz PCM16 Mono WAV"
				/>
				<StatCard
					label="MFA Word-Aligned"
					value={filteredSamples.filter((s) => s.tags.hasWordAlignments).length}
					subtitle="Physical word boundary anchors"
				/>
				<StatCard
					label="Non-Speech Fixtures"
					value={filteredSamples.filter((s) => s.groundTruth.isNonSpeechFixture).length}
					subtitle="Silence / Noise redline probes"
				/>
			</StatGrid>

			<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-12">
				<LayerCard className="xl:col-span-4">
					<LayerCard.Header divided>
						<div className="min-w-0 space-y-0.5">
							<LayerCard.Title>Dataset Hierarchy & Filters</LayerCard.Title>
							<LayerCard.Description>
								Tier → Slice → Subslice tree navigation (read-only)
							</LayerCard.Description>
						</div>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-3.5">
						<Input
							value={filter.search}
							onChange={(e) => setFilter((prev) => ({ ...prev, search: e.target.value }))}
							placeholder="Search sampleId, transcript, entity..."
						/>
						<div className="grid grid-cols-2 gap-2">
							<Select
								value={filter.language}
								onValueChange={(v) => setFilter((prev) => ({ ...prev, language: v }))}
							>
								<SelectTrigger className="[&>span]:truncate">
									<SelectValue placeholder="Language" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">All languages</SelectItem>
									{facets.languages.map((lang) => (
										<SelectItem key={lang} value={lang}>
											{lang}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<Select
								value={filter.fixtureMode}
								onValueChange={(v) =>
									setFilter((prev) => ({
										...prev,
										fixtureMode: v as CasesFilterState['fixtureMode'],
									}))
								}
							>
								<SelectTrigger className="[&>span]:truncate">
									<SelectValue placeholder="Fixtures" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="include">Include Fixtures</SelectItem>
									<SelectItem value="exclude">Speech Only</SelectItem>
									<SelectItem value="only">Fixtures Only</SelectItem>
								</SelectContent>
							</Select>
						</div>
						<div className="flex items-center justify-between rounded-basalt-md border border-basalt-border/70 px-3 py-2">
							<span className="text-basalt-md font-medium">MFA Word-Aligned Only</span>
							<Switch
								checked={filter.onlyMfa}
								onCheckedChange={(checked) => setFilter((prev) => ({ ...prev, onlyMfa: checked }))}
							/>
						</div>

						<div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
							<Button
								type="button"
								variant={filter.tier === 'all' && filter.slice === 'all' ? 'secondary' : 'ghost'}
								size="sm"
								onClick={() =>
									setFilter((prev) => ({ ...prev, tier: 'all', slice: 'all', subslice: 'all' }))
								}
								className="w-full justify-between text-basalt-md"
							>
								<span>All Tiers & Slices</span>
								<CountPill count={samples.length} />
							</Button>
							{hierarchy.map((tierNode) => (
								<div key={tierNode.tier} className="space-y-1 border-l border-basalt-border pl-2">
									<Button
										type="button"
										variant={
											filter.tier === tierNode.tier && filter.slice === 'all'
												? 'secondary'
												: 'ghost'
										}
										size="sm"
										onClick={() =>
											setFilter((prev) => ({
												...prev,
												tier: tierNode.tier,
												slice: 'all',
												subslice: 'all',
											}))
										}
										className="w-full justify-between text-basalt-md font-semibold"
									>
										<span className="truncate">{tierNode.tier}</span>
										<CountPill count={tierNode.count} />
									</Button>
									{tierNode.slices.map((sliceNode) => (
										<div key={sliceNode.slice} className="space-y-0.5 pl-2">
											<Button
												type="button"
												variant={
													filter.slice === sliceNode.slice && filter.subslice === 'all'
														? 'secondary'
														: 'ghost'
												}
												size="sm"
												onClick={() =>
													setFilter((prev) => ({
														...prev,
														tier: tierNode.tier,
														slice: sliceNode.slice,
														subslice: 'all',
													}))
												}
												className="w-full justify-between text-basalt-md"
											>
												<span className="truncate">{sliceNode.slice}</span>
												<CountPill count={sliceNode.count} />
											</Button>
											{sliceNode.subslices.map((sub) => (
												<Button
													key={sub.subslice}
													type="button"
													variant={filter.subslice === sub.subslice ? 'secondary' : 'ghost'}
													size="sm"
													onClick={() =>
														setFilter((prev) => ({
															...prev,
															tier: tierNode.tier,
															slice: sliceNode.slice,
															subslice: sub.subslice,
														}))
													}
													className="w-full justify-between pl-4 text-basalt-sm text-basalt-muted-foreground"
												>
													<span className="truncate">{sub.subslice}</span>
													<CountPill count={sub.count} />
												</Button>
											))}
										</div>
									))}
								</div>
							))}
						</div>
					</LayerCard.Body>
				</LayerCard>

				<div className="space-y-basalt-layout xl:col-span-8">
					<LayerCard>
						<LayerCard.Header divided>
							<div className="min-w-0 space-y-1">
								<LayerCard.Title className="flex flex-wrap items-center gap-2">
									{selectedSample ? (
										<>
											<Code className="text-basalt-md">{selectedSample.sampleId}</Code>
											<TagBadge name={selectedSample.tags.slice} size="sm" />
											<Badge tone="neutral" variant="outline">
												{selectedSample.tags.subslice}
											</Badge>
										</>
									) : (
										'Select a Case'
									)}
								</LayerCard.Title>
								<LayerCard.Description>
									{selectedSample
										? 'Audio playback, dual-track ground truth & MFA physical word alignment anchors'
										: 'Choose any sample below to inspect audio and dual-track ground truth'}
								</LayerCard.Description>
							</div>
							{selectedSample ? (
								<div className="flex shrink-0 flex-wrap items-center gap-1.5">
									<Badge
										tone={selectedSample.groundTruth.isNonSpeechFixture ? 'warning' : 'neutral'}
										variant="soft"
									>
										{selectedSample.groundTruth.language}
									</Badge>
									<MetricPill
										label="Dur"
										value={`${(selectedSample.audio.durationMs / 1000).toFixed(2)}s`}
									/>
								</div>
							) : null}
						</LayerCard.Header>
						{selectedSample ? (
							<LayerCard.Body className="space-y-4">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex flex-wrap items-center gap-2">
										<Button type="button" size="sm" onClick={handlePlayFull}>
											<Play className="mr-1.5 size-3.5" />
											Play Full Utterance
										</Button>
										<Button
											type="button"
											size="sm"
											variant="outline"
											onClick={() => {
												stopAudioPlayback()
												setPlayingState(null)
											}}
										>
											<Square className="mr-1.5 size-3.5" />
											Stop
										</Button>
										{playingState ? (
											<Badge tone="info" variant="soft" dot>
												Playing: {playingState}
											</Badge>
										) : null}
									</div>
									<Button
										type="button"
										size="sm"
										variant="secondary"
										onClick={() => onTestInPlayground(filter.datasetId, selectedSample.sampleId)}
									>
										<FlaskConical className="mr-1.5 size-3.5" />
										Test Case in Playground
									</Button>
								</div>

								<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
									<div className="space-y-1.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5">
										<div className="text-basalt-sm font-medium text-basalt-muted-foreground">
											Formatted Reference (Track B)
										</div>
										<p className="text-basalt-base leading-basalt-relaxed">
											{selectedSample.groundTruth.isNonSpeechFixture
												? '(Non-Speech Fixture — expected empty output)'
												: selectedSample.groundTruth.refFormatted}
										</p>
									</div>
									<div className="space-y-1.5 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-3.5">
										<div className="text-basalt-sm font-medium text-basalt-muted-foreground">
											Spoken Reference (Track A)
										</div>
										<p className="text-basalt-base leading-basalt-relaxed">
											{selectedSample.groundTruth.isNonSpeechFixture
												? '(Empty)'
												: selectedSample.groundTruth.refSpoken}
										</p>
									</div>
								</div>

								<div className="flex flex-wrap items-center gap-2">
									<MetricPill label="Tier" value={selectedSample.tier} />
									<MetricPill label="Acoustic" value={selectedSample.tags.acoustic} />
									<MetricPill
										label="Onset"
										value={
											selectedSample.audio.speechOnsetMs !== null
												? `${Math.round(selectedSample.audio.speechOnsetMs)}ms`
												: 'N/A'
										}
									/>
									<MetricPill
										label="Offset"
										value={
											selectedSample.audio.speechOffsetMs !== null
												? `${Math.round(selectedSample.audio.speechOffsetMs)}ms`
												: 'N/A'
										}
									/>
									{selectedSample.groundTruth.entities.map((ent) => (
										<TagBadge key={ent} name={ent} size="sm" />
									))}
								</div>

								<div className="space-y-2 border-t border-basalt-border/60 pt-3">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<span className="text-basalt-sm font-medium text-basalt-muted-foreground">
											MFA Physical Word Boundaries
										</span>
										<span className="text-basalt-sm text-basalt-muted-foreground">
											Click word to hear HTTP 206 audio slice
										</span>
									</div>
									<MfaWordChips
										words={selectedSample.wordAlignments}
										durationMs={selectedSample.audio.durationMs}
										onPlayWord={handlePlayWord}
									/>
								</div>
							</LayerCard.Body>
						) : (
							<LayerCard.Empty
								title="No matching cases"
								description="Adjust your tier, slice, or search filters."
							/>
						)}
					</LayerCard>

					<LayerCard>
						<LayerCard.Header divided>
							<div className="flex items-center gap-2">
								<LayerCard.Title>Filtered Cases</LayerCard.Title>
								<CountPill count={filteredSamples.length} />
							</div>
						</LayerCard.Header>
						<DataTable
							edge="attached"
							data={filteredSamples}
							columns={columns}
							loading={loading}
							pageSize={filteredSamples.length > 10 ? 10 : undefined}
							density="compact"
							getRowId={(r) => r.sampleId}
							aria-label="Dataset cases table"
						/>
					</LayerCard>
				</div>
			</div>
		</div>
	)
}
