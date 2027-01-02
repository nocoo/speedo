import { LayerCard } from '@nocoo/basalt/components/layer-card'
import { Skeleton } from '@nocoo/basalt/components/skeleton'
import { StatGrid } from '@nocoo/basalt/components/stat-card'

import { useI18n } from '../i18n/I18nProvider.tsx'
import { getWorkspaceLabel, type WorkspaceRoute } from '../viewmodels/navigation.state.ts'

const SLOT_IDS = [
	's0',
	's1',
	's2',
	's3',
	's4',
	's5',
	's6',
	's7',
	's8',
	's9',
	's10',
	's11',
	's12',
	's13',
	's14',
	's15',
] as const

function slots(count: number): readonly string[] {
	return SLOT_IDS.slice(0, count)
}

const BAR_HEIGHT_ITEMS: readonly { id: string; pct: number }[] = [
	{ id: 'b0', pct: 42 },
	{ id: 'b1', pct: 68 },
	{ id: 'b2', pct: 54 },
	{ id: 'b3', pct: 82 },
	{ id: 'b4', pct: 36 },
	{ id: 'b5', pct: 74 },
	{ id: 'b6', pct: 60 },
	{ id: 'b7', pct: 48 },
	{ id: 'b8', pct: 88 },
	{ id: 'b9', pct: 64 },
	{ id: 'b10', pct: 52 },
	{ id: 'b11', pct: 70 },
]

const SCATTER_POINTS: readonly { id: string; left: string; top: string; size: number }[] = [
	{ id: 'p0', left: '14%', top: '72%', size: 28 },
	{ id: 'p1', left: '22%', top: '58%', size: 34 },
	{ id: 'p2', left: '31%', top: '44%', size: 30 },
	{ id: 'p3', left: '42%', top: '62%', size: 26 },
	{ id: 'p4', left: '48%', top: '34%', size: 36 },
	{ id: 'p5', left: '58%', top: '48%', size: 30 },
	{ id: 'p6', left: '67%', top: '28%', size: 32 },
	{ id: 'p7', left: '76%', top: '52%', size: 28 },
	{ id: 'p8', left: '84%', top: '38%', size: 34 },
]

const HBAR_ITEMS: readonly { id: string; width: string }[] = [
	{ id: 'hb0', width: '86%' },
	{ id: 'hb1', width: '72%' },
	{ id: 'hb2', width: '64%' },
	{ id: 'hb3', width: '54%' },
	{ id: 'hb4', width: '46%' },
	{ id: 'hb5', width: '38%' },
	{ id: 'hb6', width: '30%' },
]

const TOKEN_ITEMS: readonly { id: string; width: number }[] = [
	{ id: 't0', width: 64 },
	{ id: 't1', width: 48 },
	{ id: 't2', width: 86 },
	{ id: 't3', width: 52 },
	{ id: 't4', width: 74 },
	{ id: 't5', width: 40 },
	{ id: 't6', width: 92 },
	{ id: 't7', width: 58 },
	{ id: 't8', width: 66 },
	{ id: 't9', width: 44 },
	{ id: 't10', width: 78 },
	{ id: 't11', width: 54 },
]

function PageHeaderSkeleton({
	actionWidths = [],
	pillActions = false,
	withFilters = false,
}: {
	actionWidths?: readonly number[]
	pillActions?: boolean
	withFilters?: boolean
}) {
	const actionItems = actionWidths.map((w, i) => ({ id: SLOT_IDS[i] ?? `a${w}`, width: w }))
	return (
		<div className="min-w-0 shrink-0 space-y-basalt-layout">
			<div className="space-y-basalt-space-lg">
				<div className="flex flex-col gap-basalt-layout md:flex-row md:items-center md:justify-between">
					<Skeleton variant="line" width={200} height={28} className="max-w-full" />
					{actionItems.length > 0 ? (
						<div className="flex shrink-0 flex-wrap items-center gap-2">
							{actionItems.map((item) => (
								<Skeleton
									key={`hdr-act-${item.id}`}
									variant="block"
									width={item.width}
									height={34}
									className={
										pillActions ? 'max-w-full rounded-basalt-full' : 'max-w-full rounded-basalt-md'
									}
								/>
							))}
						</div>
					) : null}
				</div>
				<Skeleton variant="line" width="52%" height={16} />
			</div>
			{withFilters ? (
				<div className="flex flex-wrap items-center gap-3">
					<Skeleton
						variant="block"
						width={260}
						height={34}
						className="max-w-full rounded-basalt-full"
					/>
					<Skeleton
						variant="block"
						width={300}
						height={34}
						className="max-w-full rounded-basalt-md"
					/>
				</div>
			) : null}
		</div>
	)
}

function StatCardsRowSkeleton({ count = 4 }: { count?: 2 | 3 | 4 }) {
	return (
		<StatGrid columns={count}>
			{slots(count).map((id) => (
				<LayerCard key={`stat-sk-${id}`} padding="md">
					<div className="space-y-3">
						<div className="flex items-center justify-between gap-2">
							<Skeleton variant="line" width="46%" height={13} />
							<Skeleton variant="block" width={64} height={20} className="rounded-basalt-full" />
						</div>
						<Skeleton variant="line" width="38%" height={26} />
						<Skeleton variant="line" width="68%" height={12} />
					</div>
				</LayerCard>
			))}
		</StatGrid>
	)
}

function TableCardSkeleton({
	rows = 6,
	columns = 6,
	headerActionWidths = [160],
	pillHeaderActions = false,
	titleWidth = 170,
}: {
	rows?: number
	columns?: number
	headerActionWidths?: readonly number[]
	pillHeaderActions?: boolean
	titleWidth?: number
}) {
	const colSlots = slots(columns)
	const rowSlots = slots(rows)
	const actionItems = headerActionWidths.map((w, i) => ({ id: SLOT_IDS[i] ?? `ta${w}`, width: w }))
	return (
		<LayerCard className="w-full">
			<LayerCard.Header divided>
				<div className="flex items-center gap-2">
					<Skeleton variant="line" width={titleWidth} height={18} />
					<Skeleton variant="block" width={48} height={20} className="rounded-basalt-full" />
				</div>
				{actionItems.length > 0 ? (
					<div className="flex flex-wrap items-center gap-2">
						{actionItems.map((item) => (
							<Skeleton
								key={`tbl-act-${item.id}`}
								variant="block"
								width={item.width}
								height={34}
								className={
									pillHeaderActions
										? 'max-w-full rounded-basalt-full'
										: 'max-w-full rounded-basalt-md'
								}
							/>
						))}
					</div>
				) : null}
			</LayerCard.Header>
			<div className="divide-y divide-basalt-border/60 overflow-x-auto">
				<div
					className="grid min-w-0 grid-cols-1 gap-3 bg-basalt-muted/20 px-basalt-card py-3"
					style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
				>
					{colSlots.map((cId) => (
						<Skeleton key={`th-${cId}`} variant="line" width="60%" height={12} />
					))}
				</div>
				{rowSlots.map((rId) => (
					<div
						key={`tr-${rId}`}
						className="grid min-w-0 grid-cols-1 items-center gap-3 px-basalt-card py-3"
						style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
					>
						{colSlots.map((cId, cIdx) => (
							<Skeleton
								key={`td-${rId}-${cId}`}
								variant="line"
								width={cIdx === 0 ? '82%' : cIdx === columns - 1 ? '55%' : '68%'}
								height={14}
							/>
						))}
					</div>
				))}
			</div>
		</LayerCard>
	)
}

export function LeaderboardChartCardSkeleton({ variant }: { variant: 'frontier' | 'anatomy' }) {
	const { t } = useI18n()
	const isFrontier = variant === 'frontier'
	return (
		<LayerCard className="w-full" aria-busy="true" aria-label={t('common.skeleton.loadingChart')}>
			<LayerCard.Header divided>
				<div className="flex flex-wrap items-center gap-2">
					<Skeleton variant="line" width={isFrontier ? 148 : 228} height={18} />
					<Skeleton variant="block" width={42} height={22} className="rounded-basalt-full" />
				</div>
				<Skeleton
					variant="block"
					width={isFrontier ? 248 : 164}
					height={34}
					className="rounded-basalt-full"
				/>
			</LayerCard.Header>
			<LayerCard.Body className="space-y-3">
				<div className="flex flex-wrap items-center gap-4">
					{slots(4).map((id) => (
						<div key={`leg-${id}`} className="flex items-center gap-2">
							<Skeleton variant="circle" width={8} height={8} />
							<Skeleton variant="line" width={isFrontier ? 110 : 72} height={12} />
						</div>
					))}
				</div>
				{isFrontier ? (
					<div className="relative h-115 w-full overflow-hidden rounded-basalt-md border border-basalt-border/50 bg-basalt-background/30 p-6">
						<div className="flex h-full flex-col justify-between">
							{slots(5).map((id) => (
								<div
									key={`grid-h-${id}`}
									className="border-t border-dashed border-basalt-border/40"
								/>
							))}
						</div>
						{SCATTER_POINTS.map((pt) => (
							<div
								key={pt.id}
								className="absolute -translate-x-1/2 -translate-y-1/2"
								style={{ left: pt.left, top: pt.top }}
							>
								<Skeleton variant="circle" width={pt.size} height={pt.size} />
							</div>
						))}
					</div>
				) : (
					<div className="flex h-95 w-full items-end gap-3 overflow-hidden rounded-basalt-md border border-basalt-border/50 bg-basalt-background/30 px-6 pb-10 pt-8">
						{BAR_HEIGHT_ITEMS.map((bar) => (
							<div
								key={bar.id}
								className="flex h-full flex-1 flex-col items-center justify-end gap-2"
							>
								<Skeleton
									variant="block"
									width="100%"
									height={`${bar.pct}%`}
									className="rounded-b-none rounded-t-basalt-sm"
								/>
								<Skeleton variant="circle" width={18} height={18} />
							</div>
						))}
					</div>
				)}
			</LayerCard.Body>
		</LayerCard>
	)
}

export function SliceChartSkeleton({ height = 280 }: { height?: number }) {
	const { t } = useI18n()
	return (
		<output
			aria-busy="true"
			aria-label={t('common.skeleton.loadingSliceChart')}
			className="flex w-full flex-col justify-between rounded-basalt-md border border-basalt-border/50 bg-basalt-background/30 p-4"
			style={{ height }}
		>
			{HBAR_ITEMS.map((item) => (
				<div key={item.id} className="flex items-center gap-3">
					<Skeleton variant="line" width={116} height={12} className="max-w-full shrink-0" />
					<Skeleton
						variant="block"
						width={item.width}
						height={16}
						className="rounded-r-basalt-sm"
					/>
				</div>
			))}
		</output>
	)
}

export function CasesListSkeleton({ rows = 8 }: { rows?: number }) {
	const { t } = useI18n()
	return (
		<output
			aria-busy="true"
			aria-label={t('common.skeleton.loadingSuiteCases')}
			className="block divide-y divide-basalt-border/60"
		>
			{slots(rows).map((id, idx) => (
				<div key={`case-row-${id}`} className="flex items-center gap-3 px-basalt-card py-3">
					<Skeleton variant="block" width={28} height={28} className="shrink-0 rounded-basalt-md" />
					<div className="min-w-0 flex-1 space-y-2">
						<Skeleton variant="line" width={idx % 2 === 0 ? '78%' : '64%'} height={14} />
						<div className="flex flex-wrap items-center gap-2">
							<Skeleton variant="line" width={112} height={12} className="max-w-full" />
							<Skeleton variant="block" width={68} height={18} className="rounded-basalt-full" />
							<Skeleton variant="block" width={48} height={18} className="rounded-basalt-full" />
						</div>
					</div>
					<Skeleton variant="line" width={40} height={13} className="shrink-0" />
				</div>
			))}
		</output>
	)
}

export function CrossModelHistorySkeleton({ rows = 3 }: { rows?: number }) {
	const { t } = useI18n()
	return (
		<output
			aria-busy="true"
			aria-label={t('common.skeleton.loadingCrossModel')}
			className="block space-y-2"
		>
			{slots(rows).map((id) => (
				<div
					key={`cm-row-${id}`}
					className="space-y-2 rounded-basalt-sm border border-basalt-border/60 bg-basalt-background/40 px-3 py-2"
				>
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<Skeleton variant="circle" width={16} height={16} />
							<Skeleton variant="line" width={108} height={13} className="max-w-full" />
							<Skeleton variant="block" width={46} height={18} className="rounded-basalt-full" />
						</div>
						<Skeleton variant="block" width={60} height={18} className="rounded-basalt-full" />
					</div>
					<Skeleton variant="line" width="84%" height={12} />
				</div>
			))}
		</output>
	)
}

export function ExecutedCasesListSkeleton({ rows = 5 }: { rows?: number }) {
	const { t } = useI18n()
	return (
		<output
			aria-busy="true"
			aria-label={t('common.skeleton.loadingExecutedCases')}
			className="block space-y-3"
		>
			{slots(rows).map((id) => (
				<div
					key={`exec-case-${id}`}
					className="space-y-2 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap items-center gap-2">
							<Skeleton variant="line" width={132} height={14} className="max-w-full" />
							<Skeleton variant="block" width={74} height={20} className="rounded-basalt-full" />
							<Skeleton variant="block" width={54} height={20} className="rounded-basalt-full" />
						</div>
						<div className="flex items-center gap-2">
							<Skeleton variant="block" width={66} height={22} className="rounded-basalt-full" />
							<Skeleton variant="block" width={64} height={28} className="rounded-basalt-md" />
						</div>
					</div>
					<Skeleton variant="line" width="90%" height={13} />
					<Skeleton variant="line" width="76%" height={13} />
				</div>
			))}
		</output>
	)
}

export function SliceBreakdownSkeleton({ rows = 5 }: { rows?: number }) {
	return <TableCardSkeleton rows={rows} columns={6} headerActionWidths={[]} titleWidth={148} />
}

export function CompareContentSkeleton() {
	const { t } = useI18n()
	return (
		<output
			aria-busy="true"
			aria-label={t('common.skeleton.loadingRunComparison')}
			className="block space-y-basalt-layout"
		>
			<div className="flex flex-wrap items-center gap-2">
				<Skeleton
					variant="block"
					width={186}
					height={24}
					className="max-w-full rounded-basalt-full"
				/>
				<Skeleton
					variant="block"
					width={140}
					height={24}
					className="max-w-full rounded-basalt-full"
				/>
			</div>
			<StatCardsRowSkeleton count={4} />
			<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-2">
				<LayerCard>
					<LayerCard.Header divided>
						<Skeleton variant="line" width={196} height={18} className="max-w-full" />
						<Skeleton variant="block" width={48} height={20} className="rounded-basalt-full" />
					</LayerCard.Header>
					<LayerCard.Body>
						<SliceChartSkeleton height={360} />
					</LayerCard.Body>
				</LayerCard>
				<LayerCard>
					<LayerCard.Header divided>
						<Skeleton variant="line" width={184} height={18} className="max-w-full" />
						<Skeleton variant="block" width={48} height={20} className="rounded-basalt-full" />
					</LayerCard.Header>
					<LayerCard.Body>
						<SliceChartSkeleton height={360} />
					</LayerCard.Body>
				</LayerCard>
			</div>
			<TableCardSkeleton rows={5} columns={5} headerActionWidths={[]} titleWidth={168} />
		</output>
	)
}

export function ReplayCaseSkeleton() {
	const { t } = useI18n()
	return (
		<output
			aria-busy="true"
			aria-label={t('common.skeleton.loadingReplayCase')}
			className="block space-y-basalt-layout"
		>
			<LayerCard>
				<LayerCard.Header divided>
					<div className="flex flex-wrap items-center gap-2">
						<Skeleton
							variant="block"
							width={116}
							height={24}
							className="max-w-full rounded-basalt-full"
						/>
						<Skeleton variant="line" width={148} height={16} className="max-w-full" />
						<Skeleton variant="block" width={78} height={22} className="rounded-basalt-full" />
						<Skeleton variant="block" width={68} height={22} className="rounded-basalt-full" />
					</div>
					<div className="flex items-center gap-2">
						<Skeleton variant="block" width={94} height={28} className="rounded-basalt-md" />
						<Skeleton variant="block" width={54} height={28} className="rounded-basalt-md" />
					</div>
				</LayerCard.Header>
				<LayerCard.Body className="space-y-4">
					<AlignmentDiffSkeleton />
					<div className="grid grid-cols-2 gap-3 md:grid-cols-4">
						{slots(4).map((id) => (
							<div
								key={`rep-m-${id}`}
								className="space-y-2 rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-3"
							>
								<Skeleton variant="line" width="54%" height={12} />
								<Skeleton variant="line" width="44%" height={18} />
							</div>
						))}
					</div>
				</LayerCard.Body>
			</LayerCard>
		</output>
	)
}

export function AlignmentDiffSkeleton() {
	const { t } = useI18n()
	return (
		<output
			aria-busy="true"
			aria-label={t('common.skeleton.loadingTokenAlignment')}
			className="block space-y-3 rounded-basalt-md border border-basalt-border/70 bg-basalt-background/40 p-4"
		>
			<div className="flex items-center justify-between gap-2">
				<Skeleton variant="line" width={136} height={12} className="max-w-full" />
				<Skeleton variant="line" width={92} height={12} />
			</div>
			<div className="flex flex-wrap gap-2">
				{TOKEN_ITEMS.map((tok) => (
					<Skeleton
						key={tok.id}
						variant="block"
						width={tok.width}
						height={24}
						className="rounded-basalt-sm"
					/>
				))}
			</div>
		</output>
	)
}

export function BadCasesContentSkeleton() {
	const { t } = useI18n()
	return (
		<output
			aria-busy="true"
			aria-label={t('common.skeleton.loadingBadCases')}
			className="block space-y-basalt-layout-lg"
		>
			<StatCardsRowSkeleton count={4} />
			<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-12">
				<LayerCard className="min-w-0 xl:col-span-5">
					<LayerCard.Header divided>
						<Skeleton variant="line" width={186} height={18} className="max-w-full" />
						<Skeleton variant="block" width={68} height={22} className="rounded-basalt-full" />
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4">
						<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
							{slots(4).map((id) => (
								<div
									key={`bc-m-${id}`}
									className="space-y-2 rounded-basalt-md border border-basalt-border/60 bg-basalt-background/40 p-3"
								>
									<Skeleton variant="line" width="72%" height={11} />
									<Skeleton variant="line" width="58%" height={18} />
								</div>
							))}
						</div>
						<div className="space-y-2">
							<div className="flex items-center justify-between">
								<Skeleton variant="line" width={132} height={12} className="max-w-full" />
								<Skeleton variant="line" width={116} height={12} className="max-w-full" />
							</div>
							<Skeleton variant="block" width="100%" height={10} className="rounded-full" />
						</div>
					</LayerCard.Body>
				</LayerCard>
				<LayerCard className="min-w-0 xl:col-span-7">
					<LayerCard.Header divided>
						<Skeleton variant="line" width={236} height={18} className="max-w-full" />
						<Skeleton variant="block" width={40} height={20} className="rounded-basalt-full" />
					</LayerCard.Header>
					<LayerCard.Body className="space-y-3">
						{slots(5).map((id) => (
							<div key={`ub-${id}`} className="space-y-2">
								<div className="flex items-center justify-between gap-2">
									<Skeleton variant="line" width={164} height={13} className="max-w-full" />
									<Skeleton
										variant="block"
										width={72}
										height={20}
										className="rounded-basalt-full"
									/>
								</div>
								<Skeleton variant="block" width="100%" height={6} className="rounded-full" />
							</div>
						))}
					</LayerCard.Body>
				</LayerCard>
			</div>
			<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
				<div className="min-w-0 space-y-3 xl:col-span-8">
					<div className="flex items-center gap-2">
						{[
							{ id: 'tab0', w: 96 },
							{ id: 'tab1', w: 108 },
							{ id: 'tab2', w: 88 },
							{ id: 'tab3', w: 102 },
						].map((t) => (
							<Skeleton
								key={t.id}
								variant="block"
								width={t.w}
								height={34}
								className="rounded-basalt-md"
							/>
						))}
					</div>
					<TableCardSkeleton rows={6} columns={4} headerActionWidths={[]} titleWidth={132} />
				</div>
				<LayerCard className="min-w-0 xl:col-span-4">
					<LayerCard.Header divided>
						<Skeleton variant="line" width={92} height={18} />
					</LayerCard.Header>
					<LayerCard.Body className="space-y-4">
						{slots(3).map((id) => (
							<div key={`tag-f-${id}`} className="space-y-2">
								<Skeleton variant="line" width={72} height={13} />
								<Skeleton variant="block" width="100%" height={34} className="rounded-basalt-md" />
							</div>
						))}
						<Skeleton variant="block" width="100%" height={34} className="rounded-basalt-md" />
					</LayerCard.Body>
				</LayerCard>
			</div>
		</output>
	)
}

export function ExecutionPlanSkeleton() {
	const { t } = useI18n()
	return (
		<output
			aria-busy="true"
			aria-label={t('common.skeleton.preparingPlan')}
			className="block w-full space-y-basalt-layout-lg"
		>
			<PageHeaderSkeleton actionWidths={[116, 136]} />
			<StatCardsRowSkeleton count={4} />
			<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
				<div className="min-w-0 xl:col-span-7">
					<TableCardSkeleton rows={4} columns={5} headerActionWidths={[]} titleWidth={164} />
				</div>
				<LayerCard className="min-w-0 xl:col-span-5">
					<LayerCard.Header divided>
						<Skeleton variant="line" width={148} height={18} className="max-w-full" />
					</LayerCard.Header>
					<LayerCard.Body className="space-y-3">
						{slots(5).map((id) => (
							<Skeleton
								key={`plan-s-${id}`}
								variant="block"
								width="100%"
								height={44}
								className="rounded-basalt-md"
							/>
						))}
					</LayerCard.Body>
				</LayerCard>
			</div>
		</output>
	)
}

export function PlaygroundHistorySkeleton({ rows = 4 }: { rows?: number }) {
	const { t } = useI18n()
	return (
		<output
			aria-busy="true"
			aria-label={t('common.skeleton.loadingPlaygroundHistory')}
			className="block space-y-2"
		>
			{slots(rows).map((id, idx) => (
				<div
					key={`pg-h-${id}`}
					className="flex h-9 items-center justify-between gap-2 rounded-basalt-md border border-basalt-border/60 px-3"
				>
					<Skeleton variant="line" width={idx % 2 === 0 ? '48%' : '58%'} height={13} />
					<div className="flex items-center gap-2">
						<Skeleton variant="block" width={64} height={18} className="rounded-basalt-full" />
						<Skeleton variant="line" width={72} height={12} />
					</div>
				</div>
			))}
		</output>
	)
}

export function WorkspaceRouteSkeleton({ route }: { route: WorkspaceRoute }) {
	const { locale, t } = useI18n()
	return (
		<output
			aria-busy="true"
			aria-label={t('common.skeleton.loadingRoute', {
				route: getWorkspaceLabel(route, locale),
			})}
			className="block w-full space-y-basalt-layout-lg"
		>
			{route === 'leaderboard' || route === 'tts-leaderboard' ? (
				<>
					<PageHeaderSkeleton actionWidths={[220, 148, 176]} pillActions />
					<div className="grid grid-cols-1 gap-basalt-layout md:grid-cols-2 xl:grid-cols-3">
						{slots(6).map((id) => (
							<div
								key={`champ-${id}`}
								className="flex flex-col justify-between gap-3 rounded-basalt-lg border border-basalt-border/80 bg-basalt-card p-4"
							>
								<div className="flex items-start justify-between gap-2">
									<div className="min-w-0 flex-1 space-y-2">
										<Skeleton
											variant="block"
											width={132}
											height={22}
											className="max-w-full rounded-basalt-sm"
										/>
										<Skeleton variant="line" width="84%" height={12} />
									</div>
									<div className="flex shrink-0 flex-col items-end space-y-1">
										<Skeleton variant="line" width={64} height={22} />
										<Skeleton variant="line" width={72} height={11} />
									</div>
								</div>
								<div className="flex items-center justify-between gap-2 border-t border-basalt-border/50 pt-3">
									<div className="flex min-w-0 flex-1 items-center gap-2">
										<Skeleton
											variant="block"
											width={24}
											height={24}
											className="shrink-0 rounded-basalt-sm"
										/>
										<Skeleton variant="line" width={116} height={14} className="max-w-full" />
									</div>
									<div className="flex shrink-0 flex-col items-end space-y-1">
										<Skeleton variant="line" width={92} height={11} />
										<Skeleton variant="line" width={108} height={11} className="max-w-full" />
									</div>
								</div>
							</div>
						))}
					</div>
					<LayerCard className="w-full">
						<LayerCard.Header divided>
							<div className="flex items-center gap-2">
								<Skeleton variant="line" width={268} height={18} className="max-w-full" />
								<Skeleton variant="block" width={76} height={22} className="rounded-basalt-full" />
							</div>
							<Skeleton
								variant="block"
								width={276}
								height={34}
								className="max-w-full rounded-basalt-full"
							/>
						</LayerCard.Header>
						<div className="divide-y divide-basalt-border/60 overflow-x-auto">
							<div className="grid grid-cols-[36px_2fr_1.1fr_0.75fr_1fr_1.4fr_1.1fr] items-center gap-3 bg-basalt-muted/30 px-4 py-3">
								{slots(7).map((cId) => (
									<Skeleton key={`pr-h-${cId}`} variant="line" width="65%" height={11} />
								))}
							</div>
							{slots(5).map((rId) => (
								<div
									key={`pr-r-${rId}`}
									className="grid grid-cols-[36px_2fr_1.1fr_0.75fr_1fr_1.4fr_1.1fr] items-start gap-3 px-4 py-4"
								>
									<Skeleton variant="circle" width={24} height={24} />
									<div className="space-y-2">
										<div className="flex items-center gap-2">
											<Skeleton
												variant="block"
												width={18}
												height={18}
												className="rounded-basalt-sm"
											/>
											<Skeleton variant="line" width={132} height={15} className="max-w-full" />
										</div>
										<Skeleton
											variant="block"
											width={76}
											height={18}
											className="rounded-basalt-full"
										/>
										<Skeleton variant="line" width={148} height={11} className="max-w-full" />
									</div>
									<div className="flex flex-col items-end space-y-2">
										<Skeleton
											variant="block"
											width={54}
											height={22}
											className="rounded-basalt-sm"
										/>
										<Skeleton variant="line" width={92} height={11} />
									</div>
									<div className="flex justify-end">
										<Skeleton
											variant="block"
											width={56}
											height={22}
											className="rounded-basalt-sm"
										/>
									</div>
									<div className="flex flex-col items-end space-y-1">
										<Skeleton variant="line" width={72} height={13} />
										<Skeleton variant="line" width={58} height={11} />
									</div>
									<div className="space-y-2">
										<Skeleton
											variant="block"
											width={108}
											height={20}
											className="max-w-full rounded-basalt-sm"
										/>
										<Skeleton
											variant="block"
											width={92}
											height={20}
											className="rounded-basalt-sm"
										/>
									</div>
									<Skeleton variant="line" width="76%" height={12} />
								</div>
							))}
						</div>
					</LayerCard>
					<TableCardSkeleton
						rows={6}
						columns={7}
						headerActionWidths={[172]}
						pillHeaderActions
						titleWidth={184}
					/>
					<LayerCard className="w-full">
						<LayerCard.Body className="flex flex-wrap items-center gap-2">
							{[
								{ id: 'f0', w: 220, pill: false },
								{ id: 'f1', w: 224, pill: true },
								{ id: 'f2', w: 196, pill: true },
								{ id: 'f3', w: 140, pill: false },
								{ id: 'f4', w: 96, pill: false },
							].map((item) => (
								<Skeleton
									key={item.id}
									variant="block"
									width={item.w}
									height={34}
									className={item.pill ? 'rounded-basalt-full' : 'rounded-basalt-md'}
								/>
							))}
						</LayerCard.Body>
					</LayerCard>
					<LeaderboardChartCardSkeleton variant="frontier" />
				</>
			) : route === 'suites' || route === 'tts-suites' ? (
				<>
					<PageHeaderSkeleton actionWidths={[124, 108]} />
					<StatCardsRowSkeleton count={4} />
					<div className="grid grid-cols-1 gap-basalt-layout xl:grid-cols-12">
						<LayerCard className="min-w-0 xl:col-span-7">
							<LayerCard.Header divided>
								<Skeleton variant="line" width={172} height={18} className="max-w-full" />
							</LayerCard.Header>
							<LayerCard.Body>
								<SliceChartSkeleton height={260} />
							</LayerCard.Body>
						</LayerCard>
						<LayerCard className="min-w-0 xl:col-span-5">
							<LayerCard.Header divided>
								<Skeleton variant="line" width={156} height={18} className="max-w-full" />
							</LayerCard.Header>
							<LayerCard.Body>
								<SliceChartSkeleton height={260} />
							</LayerCard.Body>
						</LayerCard>
					</div>
					<TableCardSkeleton rows={6} columns={6} headerActionWidths={[180]} titleWidth={144} />
				</>
			) : route === 'cases' ? (
				<>
					<PageHeaderSkeleton actionWidths={[296, 128]} />
					<LayerCard>
						<LayerCard.Body className="space-y-3">
							<div className="flex flex-wrap items-center gap-2">
								<Skeleton
									variant="block"
									width={280}
									height={34}
									className="max-w-full flex-1 rounded-basalt-md"
								/>
								<Skeleton
									variant="block"
									width={152}
									height={34}
									className="max-w-full rounded-basalt-md"
								/>
								<Skeleton
									variant="block"
									width={136}
									height={34}
									className="max-w-full rounded-basalt-md"
								/>
								<Skeleton
									variant="block"
									width={148}
									height={34}
									className="max-w-full rounded-basalt-md"
								/>
								<Skeleton variant="block" width={88} height={34} className="rounded-basalt-md" />
							</div>
							<div className="flex flex-wrap gap-2 border-t border-basalt-border/60 pt-3">
								{[
									{ id: 'c0', w: 72 },
									{ id: 'c1', w: 108 },
									{ id: 'c2', w: 124 },
									{ id: 'c3', w: 96 },
									{ id: 'c4', w: 114 },
									{ id: 'c5', w: 88 },
								].map((item) => (
									<Skeleton
										key={item.id}
										variant="block"
										width={item.w}
										height={28}
										className="rounded-basalt-md"
									/>
								))}
							</div>
						</LayerCard.Body>
					</LayerCard>
					<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
						<LayerCard className="min-w-0 xl:col-span-7">
							<LayerCard.Header divided>
								<Skeleton variant="line" width={92} height={18} />
							</LayerCard.Header>
							<CasesListSkeleton rows={8} />
						</LayerCard>
						<LayerCard className="min-w-0 xl:col-span-5">
							<LayerCard.Header divided>
								<Skeleton variant="line" width={144} height={18} className="max-w-full" />
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								<Skeleton variant="block" width="100%" height={76} className="rounded-basalt-md" />
								<Skeleton variant="block" width="100%" height={116} className="rounded-basalt-md" />
								<CrossModelHistorySkeleton rows={3} />
							</LayerCard.Body>
						</LayerCard>
					</div>
				</>
			) : route === 'models' || route === 'tts-models' ? (
				<>
					<PageHeaderSkeleton actionWidths={[124]} />
					<StatCardsRowSkeleton count={4} />
					<LayerCard>
						<LayerCard.Body className="space-y-3">
							<div className="flex flex-wrap items-center gap-3">
								<Skeleton
									variant="block"
									width={280}
									height={34}
									className="max-w-full flex-1 rounded-basalt-md"
								/>
								<Skeleton
									variant="block"
									width={160}
									height={34}
									className="max-w-full rounded-basalt-md"
								/>
								<Skeleton
									variant="block"
									width={180}
									height={34}
									className="max-w-full rounded-basalt-md"
								/>
								<Skeleton
									variant="block"
									width={120}
									height={34}
									className="max-w-full rounded-basalt-full"
								/>
							</div>
							<div className="flex flex-wrap items-center gap-2">
								<Skeleton
									variant="block"
									width={360}
									height={34}
									className="max-w-full rounded-basalt-full"
								/>
								<Skeleton
									variant="block"
									width={260}
									height={34}
									className="max-w-full rounded-basalt-full"
								/>
							</div>
						</LayerCard.Body>
					</LayerCard>
					<div className="grid grid-cols-1 gap-basalt-layout md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
						{slots(8).map((id) => (
							<LayerCard key={`mdl-${id}`}>
								<LayerCard.Header divided>
									<div className="flex items-center gap-3">
										<Skeleton
											variant="block"
											width={36}
											height={36}
											className="rounded-basalt-md"
										/>
										<div className="space-y-2">
											<Skeleton variant="line" width={128} height={15} className="max-w-full" />
											<Skeleton variant="line" width={88} height={12} />
										</div>
									</div>
								</LayerCard.Header>
								<LayerCard.Body className="space-y-3">
									<div className="grid grid-cols-3 gap-2">
										{slots(3).map((mId) => (
											<Skeleton
												key={`mm-${id}-${mId}`}
												variant="block"
												width="100%"
												height={48}
												className="rounded-basalt-sm"
											/>
										))}
									</div>
									<div className="flex items-center gap-2">
										<Skeleton
											variant="block"
											width="100%"
											height={28}
											className="rounded-basalt-md"
										/>
										<Skeleton
											variant="block"
											width="100%"
											height={28}
											className="rounded-basalt-md"
										/>
									</div>
								</LayerCard.Body>
							</LayerCard>
						))}
					</div>
				</>
			) : route === 'playground' || route === 'tts-playground' ? (
				<>
					<PageHeaderSkeleton />
					<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
						<LayerCard className="min-w-0 xl:col-span-5">
							<LayerCard.Header divided>
								<Skeleton variant="line" width={132} height={18} className="max-w-full" />
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								<Skeleton variant="block" width="100%" height={34} className="rounded-basalt-md" />
								<Skeleton variant="block" width="100%" height={34} className="rounded-basalt-md" />
								<Skeleton variant="block" width="100%" height={34} className="rounded-basalt-md" />
								<Skeleton variant="block" width="100%" height={124} className="rounded-basalt-md" />
								<Skeleton variant="block" width="100%" height={34} className="rounded-basalt-md" />
							</LayerCard.Body>
						</LayerCard>
						<div className="min-w-0 space-y-basalt-layout xl:col-span-7">
							<LayerCard>
								<LayerCard.Header divided>
									<Skeleton variant="line" width={120} height={18} className="max-w-full" />
								</LayerCard.Header>
								<LayerCard.Body className="space-y-4">
									<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
										<Skeleton
											variant="block"
											width="100%"
											height={140}
											className="rounded-basalt-md"
										/>
										<Skeleton
											variant="block"
											width="100%"
											height={140}
											className="rounded-basalt-md"
										/>
									</div>
								</LayerCard.Body>
							</LayerCard>
							<LayerCard>
								<LayerCard.Header divided>
									<Skeleton variant="line" width={92} height={18} />
								</LayerCard.Header>
								<LayerCard.Body>
									<PlaygroundHistorySkeleton rows={4} />
								</LayerCard.Body>
							</LayerCard>
						</div>
					</div>
				</>
			) : route === 'runs' || route === 'tts-runs' ? (
				<>
					<PageHeaderSkeleton />
					<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
						<LayerCard className="min-w-0 xl:col-span-4">
							<LayerCard.Header divided>
								<Skeleton variant="line" width={144} height={18} className="max-w-full" />
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								{slots(4).map((id) => (
									<div key={`run-cfg-${id}`} className="space-y-2">
										<Skeleton variant="line" width={96} height={13} />
										<Skeleton
											variant="block"
											width="100%"
											height={34}
											className="rounded-basalt-md"
										/>
									</div>
								))}
								<Skeleton variant="block" width="100%" height={34} className="rounded-basalt-md" />
							</LayerCard.Body>
						</LayerCard>
						<div className="min-w-0 space-y-basalt-layout xl:col-span-8">
							<TableCardSkeleton rows={7} columns={6} headerActionWidths={[120]} titleWidth={136} />
						</div>
					</div>
				</>
			) : route === 'run-progress' ? (
				<>
					<PageHeaderSkeleton actionWidths={[116, 116]} />
					<StatCardsRowSkeleton count={4} />
					<LayerCard>
						<LayerCard.Header divided>
							<Skeleton variant="line" width={156} height={18} className="max-w-full" />
						</LayerCard.Header>
						<LayerCard.Body>
							<ExecutedCasesListSkeleton rows={5} />
						</LayerCard.Body>
					</LayerCard>
				</>
			) : route === 'replay' || route === 'tts-replay' ? (
				<>
					<PageHeaderSkeleton actionWidths={[116, 176, 98]} />
					<div className="flex items-center gap-2">
						{[
							{ id: 'rt0', w: 92 },
							{ id: 'rt1', w: 102 },
							{ id: 'rt2', w: 82 },
						].map((item) => (
							<Skeleton
								key={item.id}
								variant="block"
								width={item.w}
								height={34}
								className="rounded-basalt-md"
							/>
						))}
					</div>
					<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
						<Skeleton variant="block" width="100%" height={34} className="rounded-basalt-md" />
						<Skeleton variant="block" width="100%" height={34} className="rounded-basalt-md" />
					</div>
					<ReplayCaseSkeleton />
				</>
			) : route === 'bad-cases' ? (
				<>
					<PageHeaderSkeleton actionWidths={[360]} />
					<BadCasesContentSkeleton />
				</>
			) : route === 'ai-reports' ? (
				<>
					<PageHeaderSkeleton actionWidths={[126]} withFilters />
					<div className="grid grid-cols-1 items-start gap-basalt-layout xl:grid-cols-12">
						<LayerCard className="min-w-0 xl:col-span-4">
							<LayerCard.Header divided>
								<Skeleton variant="line" width={124} height={18} className="max-w-full" />
							</LayerCard.Header>
							<LayerCard.Body className="space-y-3">
								{slots(5).map((id) => (
									<Skeleton
										key={`ai-item-${id}`}
										variant="block"
										width="100%"
										height={68}
										className="rounded-basalt-md"
									/>
								))}
							</LayerCard.Body>
						</LayerCard>
						<LayerCard className="min-w-0 xl:col-span-8">
							<LayerCard.Header divided>
								<Skeleton variant="line" width={220} height={18} className="max-w-full" />
							</LayerCard.Header>
							<LayerCard.Body className="space-y-4">
								<Skeleton variant="block" width="100%" height={72} className="rounded-basalt-md" />
								<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
									<Skeleton
										variant="block"
										width="100%"
										height={140}
										className="rounded-basalt-md"
									/>
									<Skeleton
										variant="block"
										width="100%"
										height={140}
										className="rounded-basalt-md"
									/>
								</div>
								<Skeleton variant="block" width="100%" height={200} className="rounded-basalt-md" />
							</LayerCard.Body>
						</LayerCard>
					</div>
				</>
			) : (
				<>
					<PageHeaderSkeleton actionWidths={[108, 112]} />
					<LayerCard>
						<LayerCard.Header divided>
							<Skeleton variant="line" width={180} height={18} className="max-w-full" />
							<Skeleton
								variant="block"
								width={148}
								height={28}
								className="max-w-full rounded-basalt-md"
							/>
						</LayerCard.Header>
						<LayerCard.Body>
							<Skeleton variant="line" width="76%" height={16} />
						</LayerCard.Body>
					</LayerCard>
					<LayerCard>
						<LayerCard.Header divided>
							<Skeleton variant="line" width={216} height={18} className="max-w-full" />
						</LayerCard.Header>
						<LayerCard.Body className="space-y-4">
							<div className="grid grid-cols-1 gap-basalt-layout md:grid-cols-2">
								<Skeleton variant="block" width="100%" height={34} className="rounded-basalt-md" />
								<Skeleton variant="block" width="100%" height={34} className="rounded-basalt-md" />
							</div>
							<div className="grid grid-cols-1 gap-4 md:grid-cols-3">
								<Skeleton variant="block" width="100%" height={60} className="rounded-basalt-sm" />
								<Skeleton variant="block" width="100%" height={60} className="rounded-basalt-sm" />
								<Skeleton variant="block" width="100%" height={60} className="rounded-basalt-sm" />
							</div>
						</LayerCard.Body>
					</LayerCard>
				</>
			)}
		</output>
	)
}
