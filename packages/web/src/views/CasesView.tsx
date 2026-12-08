import { Badge } from '@nocoo/basalt/components/badge'
import { Button } from '@nocoo/basalt/components/button'
import { DataTable, type DataTableColumn } from '@nocoo/basalt/components/data-table'
import { Input } from '@nocoo/basalt/components/input'
import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { PageHeader } from '@nocoo/basalt/components/page-header'
import { SectionRule } from '@nocoo/basalt/components/section-rule'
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
					className="h-auto px-1.5 py-0.5 text-xs font-mono"
				>
					{row.sampleId}
				</Button>
			),
			sortValue: (row) => row.sampleId,
		},
		{
			id: 'slice',
			header: 'Slice / Subslice',
			accessor: (row) => (
				<div className="flex items-center gap-1.5">
					<TagBadge name={row.tags.slice} size="sm" />
					<span className="text-xs text-basalt-muted-foreground">{row.tags.subslice}</span>
				</div>
			),
			sortValue: (row) => `${row.tags.slice}:${row.tags.subslice}`,
		},
		{
			id: 'language',
			header: 'Lang',
			accessor: (row) => (
				<Badge tone={row.groundTruth.isNonSpeechFixture ? 'warning' : 'neutral'} variant="soft">
					{row.groundTruth.language}
				</Badge>
			),
			sortValue: (row) => row.groundTruth.language,
		},
		{
			id: 'duration',
			header: 'Dur',
			textAlign: 'end',
			accessor: (row) => (
				<span className="tabular-nums text-xs">{(row.audio.durationMs / 1000).toFixed(1)}s</span>
			),
			sortValue: (row) => row.audio.durationMs,
		},
		{
			id: 'mfa',
			header: 'MFA',
			accessor: (row) =>
				row.tags.hasWordAlignments ? (
					<Badge tone="success" variant="soft">
						{row.wordAlignments.length}w
					</Badge>
				) : (
					<span className="text-xs text-basalt-muted-foreground">—</span>
				),
			sortValue: (row) => row.wordAlignments.length,
		},
		{
			id: 'ref',
			header: 'Formatted Reference',
			wrap: true,
			accessor: (row) => (
				<span className="line-clamp-2 text-xs">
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
		<div className="space-y-6">
			<PageHeader
				title="Cases Explorer"
				description="Read-only hierarchical browser for local audio datasets, MFA word alignments, and dual-track ground truth. Datasets are managed on disk via CLI/skills."
				actions={
					<div className="flex flex-wrap items-center gap-2">
						<Select
							value={filter.datasetId}
							onValueChange={(val) => setFilter(defaultCasesFilter(val))}
						>
							<SelectTrigger className="w-[210px]">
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

			<div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
				<LayerCard className="xl:col-span-4" padding="md">
					<LayerCard.Header divided>
						<div className="min-w-0 space-y-1">
							<LayerCard.Title>Dataset Hierarchy & Filters</LayerCard.Title>
							<LayerCard.Description>
								Tier → Slice → Subslice tree navigation (read-only)
							</LayerCard.Description>
						</div>
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4 pt-4">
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
								<SelectTrigger>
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
								<SelectTrigger>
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
							<span className="text-xs font-medium">MFA Word-Aligned Only</span>
							<Switch
								checked={filter.onlyMfa}
								onCheckedChange={(checked) => setFilter((prev) => ({ ...prev, onlyMfa: checked }))}
							/>
						</div>

						<div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
							<Button
								type="button"
								variant={filter.tier === 'all' && filter.slice === 'all' ? 'secondary' : 'ghost'}
								size="sm"
								onClick={() =>
									setFilter((prev) => ({ ...prev, tier: 'all', slice: 'all', subslice: 'all' }))
								}
								className="w-full justify-between"
							>
								<span>All Tiers & Slices</span>
								<span className="tabular-nums">{samples.length}</span>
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
										className="w-full justify-between font-semibold"
									>
										<span>{tierNode.tier}</span>
										<span className="tabular-nums">{tierNode.count}</span>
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
												className="w-full justify-between text-xs"
											>
												<span className="truncate">{sliceNode.slice}</span>
												<span className="tabular-nums">{sliceNode.count}</span>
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
													className="w-full justify-between pl-4 text-xs text-basalt-muted-foreground"
												>
													<span className="truncate">{sub.subslice}</span>
													<span className="tabular-nums">{sub.count}</span>
												</Button>
											))}
										</div>
									))}
								</div>
							))}
						</div>
					</LayerCard.Body>
				</LayerCard>

				<div className="space-y-6 xl:col-span-8">
					<LayerCard padding="md">
						<LayerCard.Header divided>
							<div className="min-w-0 space-y-1">
								<LayerCard.Title>
									{selectedSample ? selectedSample.sampleId : 'Select a Case'}
								</LayerCard.Title>
								<LayerCard.Description>
									{selectedSample
										? `${selectedSample.tags.slice} · ${selectedSample.tags.subslice} · ${selectedSample.groundTruth.language} · ${(selectedSample.audio.durationMs / 1000).toFixed(2)}s`
										: 'Choose any sample below to inspect audio and dual-track ground truth'}
								</LayerCard.Description>
							</div>
						</LayerCard.Header>
						{selectedSample ? (
							<LayerCard.Body className="space-y-4 pt-4">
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
									<LayerCard.Well outlined className="space-y-1 p-3">
										<div className="text-xs font-medium text-basalt-muted-foreground">
											Formatted Reference (Track B)
										</div>
										<p className="text-sm leading-relaxed">
											{selectedSample.groundTruth.isNonSpeechFixture
												? '(Non-Speech Fixture — expected empty output)'
												: selectedSample.groundTruth.refFormatted}
										</p>
									</LayerCard.Well>
									<LayerCard.Well outlined className="space-y-1 p-3">
										<div className="text-xs font-medium text-basalt-muted-foreground">
											Spoken Reference (Track A)
										</div>
										<p className="text-sm leading-relaxed">
											{selectedSample.groundTruth.isNonSpeechFixture
												? '(Empty)'
												: selectedSample.groundTruth.refSpoken}
										</p>
									</LayerCard.Well>
								</div>

								<div className="flex flex-wrap items-center gap-2 text-xs">
									<span className="text-basalt-muted-foreground">Entities:</span>
									{selectedSample.groundTruth.entities.length > 0 ? (
										selectedSample.groundTruth.entities.map((ent) => (
											<TagBadge key={ent} name={ent} size="sm" />
										))
									) : (
										<span className="text-basalt-muted-foreground">None</span>
									)}
									<span className="ml-2 text-basalt-muted-foreground">
										Acoustic: {selectedSample.tags.acoustic} · Onset:{' '}
										{selectedSample.audio.speechOnsetMs !== null
											? `${Math.round(selectedSample.audio.speechOnsetMs)}ms`
											: 'N/A'}{' '}
										· Offset:{' '}
										{selectedSample.audio.speechOffsetMs !== null
											? `${Math.round(selectedSample.audio.speechOffsetMs)}ms`
											: 'N/A'}
									</span>
								</div>

								<SectionRule
									variant="label"
									title="MFA Physical Word Boundaries (click word to hear HTTP 206 audio slice)"
								/>
								<MfaWordChips
									words={selectedSample.wordAlignments}
									durationMs={selectedSample.audio.durationMs}
									onPlayWord={handlePlayWord}
								/>
							</LayerCard.Body>
						) : (
							<LayerCard.Empty
								title="No matching cases"
								description="Adjust your tier, slice, or search filters."
							/>
						)}
					</LayerCard>

					<LayerCard padding="md">
						<LayerCard.Header divided>
							<LayerCard.Title>Filtered Cases ({filteredSamples.length})</LayerCard.Title>
						</LayerCard.Header>
						<LayerCard.Body className="pt-3">
							<DataTable
								data={filteredSamples}
								columns={columns}
								loading={loading}
								pageSize={8}
								density="compact"
								getRowId={(r) => r.sampleId}
								aria-label="Dataset cases table"
							/>
						</LayerCard.Body>
					</LayerCard>
				</div>
			</div>
		</div>
	)
}
