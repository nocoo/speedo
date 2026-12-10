import { Pagination } from '@nocoo/basalt/components/pagination'
import { computePageBounds, formatPageRangeLabel } from '../viewmodels/pagination.state.ts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './Select.tsx'

export function ListPager({
	page,
	totalItems,
	pageSize,
	onPageChange,
	pageSizeOptions,
	onPageSizeChange,
	ariaLabel = 'Pagination',
	showWhenSinglePage = false,
	className = '',
}: {
	page: number
	totalItems: number
	pageSize: number
	onPageChange: (nextPage: number) => void
	pageSizeOptions?: readonly number[]
	onPageSizeChange?: (nextSize: number) => void
	ariaLabel?: string
	showWhenSinglePage?: boolean
	className?: string
}) {
	const bounds = computePageBounds(page, totalItems, pageSize)
	const minOption =
		pageSizeOptions && pageSizeOptions.length > 0 ? Math.min(...pageSizeOptions) : pageSize
	const canResize = Boolean(pageSizeOptions && onPageSizeChange && totalItems > minOption)

	if (bounds.totalItems === 0) return null
	if (bounds.totalPages <= 1 && !showWhenSinglePage && !canResize) return null

	return (
		<div className={`flex flex-wrap items-center justify-between gap-2 ${className}`}>
			<div className="flex flex-wrap items-center gap-2 text-basalt-sm text-basalt-muted-foreground tabular-nums">
				<span className="font-medium text-basalt-foreground">{formatPageRangeLabel(bounds)}</span>
				<span>
					· Page {bounds.safePage} / {bounds.totalPages}
				</span>
				{canResize && pageSizeOptions && onPageSizeChange ? (
					<Select
						value={String(bounds.pageSize)}
						onValueChange={(v) => {
							const parsed = Number.parseInt(v, 10)
							if (Number.isFinite(parsed) && parsed > 0) {
								onPageSizeChange(parsed)
							}
						}}
					>
						<SelectTrigger
							size="sm"
							aria-label="Rows per page"
							className="h-7 w-[108px] text-basalt-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{pageSizeOptions.map((opt) => (
								<SelectItem key={opt} value={String(opt)}>
									{opt} / page
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				) : null}
			</div>

			{bounds.totalPages > 1 ? (
				<Pagination
					page={bounds.safePage}
					pageCount={bounds.totalPages}
					onPageChange={onPageChange}
					showPageNumbers
					siblingCount={1}
					aria-label={ariaLabel}
				/>
			) : null}
		</div>
	)
}
