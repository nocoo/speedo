export const LIST_PAGE_SIZE_OPTIONS = [30, 50, 100] as const

export interface PageBounds {
	safePage: number
	totalPages: number
	startIndex: number
	endIndex: number
	startItem: number
	endItem: number
	totalItems: number
	pageSize: number
}

export function computePageBounds(page: number, totalItems: number, pageSize: number): PageBounds {
	const safePageSize = Number.isFinite(pageSize) ? Math.max(1, Math.floor(pageSize)) : 1
	const safeTotal = Number.isFinite(totalItems) ? Math.max(0, Math.floor(totalItems)) : 0
	const totalPages = Math.max(1, Math.ceil(safeTotal / safePageSize))
	const rawPage = Number.isFinite(page) ? Math.floor(page) : 1
	const safePage = Math.min(totalPages, Math.max(1, rawPage))
	const startIndex = (safePage - 1) * safePageSize
	const endIndex = Math.min(safeTotal, startIndex + safePageSize)
	const startItem = safeTotal === 0 ? 0 : startIndex + 1

	return {
		safePage,
		totalPages,
		startIndex,
		endIndex,
		startItem,
		endItem: endIndex,
		totalItems: safeTotal,
		pageSize: safePageSize,
	}
}

export function formatPageRangeLabel(bounds: PageBounds): string {
	if (bounds.totalItems === 0) return '0 of 0'
	return `${bounds.startItem}–${bounds.endItem} of ${bounds.totalItems}`
}

export function resolveNextKeyboardIndex(
	currentIndex: number,
	totalItems: number,
	key: string,
): number | null {
	if (totalItems <= 0) return null
	if (key === 'ArrowDown' || key === 'j') {
		if (currentIndex < 0) return 0
		return Math.min(totalItems - 1, currentIndex + 1)
	}
	if (key === 'ArrowUp' || key === 'k') {
		if (currentIndex < 0) return 0
		return Math.max(0, currentIndex - 1)
	}
	return null
}

export function pageForItemIndex(index: number, pageSize: number): number {
	const safePageSize = Number.isFinite(pageSize) ? Math.max(1, Math.floor(pageSize)) : 1
	const safeIndex = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0
	return Math.floor(safeIndex / safePageSize) + 1
}
