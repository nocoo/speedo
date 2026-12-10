import {
	Badge,
	type BadgeProps,
	type BadgeTone,
	type BadgeVariant,
} from '@nocoo/basalt/components/badge'
import { Code } from '@nocoo/basalt/components/code'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nocoo/basalt/components/tooltip'
import type { EvalRunRecord } from '@speedo/shared'
import type { ReactNode } from 'react'
import { formatEvalModeLabel } from '../viewmodels/badge-format.state.ts'
import {
	describeMerTooltip,
	describeMetricLabelTooltip,
} from '../viewmodels/badge-tooltips.state.ts'
import { resolveModelIdentity } from '../viewmodels/model-identity.state.ts'
import {
	formatRunTimestamp,
	getRunSwatch,
	hasHotwordsConfig,
} from '../viewmodels/run-identity.state.ts'
import { useModelCatalog } from './ModelCatalogContext.tsx'
import { VendorLogo } from './VendorLogo.tsx'

export function InfoTooltip({
	tooltip,
	side = 'top',
	className,
	children,
}: {
	tooltip?: ReactNode
	side?: 'top' | 'right' | 'bottom' | 'left'
	className?: string
	children: ReactNode
}) {
	if (!tooltip) return <>{children}</>
	return (
		<Tooltip disableHoverableContent>
			<TooltipTrigger asChild>
				<span className={className ?? 'inline-flex max-w-full shrink-0 cursor-help'}>
					{children}
				</span>
			</TooltipTrigger>
			<TooltipContent
				side={side}
				sideOffset={6}
				className="max-w-xs text-left text-basalt-xs leading-snug"
			>
				{tooltip}
			</TooltipContent>
		</Tooltip>
	)
}

export function InfoBadge({
	tooltip,
	side = 'top',
	...props
}: BadgeProps & {
	tooltip?: ReactNode
	side?: 'top' | 'right' | 'bottom' | 'left'
}) {
	return (
		<InfoTooltip tooltip={tooltip} side={side}>
			<Badge {...props} />
		</InfoTooltip>
	)
}

export function MerBadge({
	rate,
	pct,
	prefix,
	variant = 'soft',
	tooltip,
}: {
	rate?: number | null | undefined
	pct?: number | null | undefined
	prefix?: string
	variant?: BadgeVariant
	tooltip?: ReactNode
}) {
	const resolvedPct =
		pct !== undefined && pct !== null
			? pct
			: rate !== undefined && rate !== null
				? rate * 100
				: null

	const tip = tooltip ?? describeMerTooltip(prefix, resolvedPct)

	if (resolvedPct === null || !Number.isFinite(resolvedPct)) {
		return (
			<InfoBadge tooltip={tip} tone="neutral" variant={variant} className="tabular-nums">
				{prefix ? `${prefix} N/A` : 'N/A'}
			</InfoBadge>
		)
	}

	const tone: BadgeTone = resolvedPct <= 5 ? 'success' : resolvedPct <= 15 ? 'warning' : 'danger'

	return (
		<InfoBadge
			tooltip={tip}
			tone={tone}
			variant={variant}
			className="shrink-0 whitespace-nowrap tabular-nums"
		>
			{prefix ? `${prefix} ` : ''}
			{resolvedPct.toFixed(2)}%
		</InfoBadge>
	)
}

export function MetricPill({
	label,
	value,
	tone = 'neutral',
	variant = 'outline',
	tooltip,
}: {
	label?: string
	value: ReactNode
	tone?: BadgeTone
	variant?: BadgeVariant
	tooltip?: ReactNode
}) {
	const tip = tooltip ?? (label ? describeMetricLabelTooltip(label) : undefined)
	return (
		<InfoBadge
			tooltip={tip}
			tone={tone}
			variant={variant}
			className="shrink-0 whitespace-nowrap tabular-nums"
		>
			{label ? <span className="text-basalt-muted-foreground">{label}</span> : null}
			<span>{value}</span>
		</InfoBadge>
	)
}

export function CountPill({
	count,
	tone = 'neutral',
	variant = 'soft',
	tooltip,
}: {
	count: ReactNode
	tone?: BadgeTone
	variant?: BadgeVariant
	tooltip?: ReactNode
}) {
	return (
		<InfoBadge
			tooltip={tooltip}
			tone={tone}
			variant={variant}
			className="shrink-0 whitespace-nowrap tabular-nums"
		>
			{count}
		</InfoBadge>
	)
}

function RunIdPill({
	runId,
	providerId,
	showTooltip = true,
}: {
	runId: string
	providerId?: string
	showTooltip?: boolean
}) {
	const { providers, runProviderById } = useModelCatalog()
	const swatch = getRunSwatch(runId)
	const resolvedProviderId = providerId ?? runProviderById.get(runId)
	const identity = resolvedProviderId ? resolveModelIdentity(resolvedProviderId, providers) : null

	const ring = (
		<span
			title={showTooltip ? undefined : runId}
			aria-label={identity ? `Run ${runId} (${identity.canonicalName})` : `Run ${runId}`}
			data-run-swatch={swatch.id}
			className="inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 bg-basalt-card"
			style={{
				borderColor: swatch.cssColor,
				boxShadow: `0 0 0 2px color-mix(in oklch, ${swatch.cssColor} 18%, transparent)`,
				...(identity
					? {}
					: {
							backgroundColor: `color-mix(in oklch, ${swatch.cssColor} 22%, hsl(var(--basalt-card)))`,
						}),
			}}
		>
			{identity ? (
				<VendorLogo vendorId={identity.vendorId} vendorName={identity.vendorName} size={13} />
			) : null}
		</span>
	)

	if (!showTooltip) return ring
	return (
		<InfoTooltip
			tooltip={
				identity
					? `Run：${runId} · ${identity.canonicalName}（圆环边框色标识同一次评测运行，图标标识所属模型）`
					: `Run：${runId}（圆环边框色在全局统一标识同一次评测运行）`
			}
		>
			{ring}
		</InfoTooltip>
	)
}

export function RunBadge({
	runId,
	providerId,
	startedAt,
	showTime = false,
}: {
	runId: string
	providerId?: string
	startedAt?: string | null
	showTime?: boolean
}) {
	const parsedTime = formatRunTimestamp(startedAt ?? '', runId)
	const displayText = parsedTime !== '—' ? parsedTime : showTime ? runId : null

	return (
		<span className="inline-flex items-center gap-1.5 whitespace-nowrap">
			<RunIdPill runId={runId} providerId={providerId} />
			{displayText ? (
				<span className="text-basalt-sm font-medium text-basalt-muted-foreground tabular-nums">
					{displayText}
				</span>
			) : null}
		</span>
	)
}

export function RunSelectOption({
	run,
}: {
	run: Pick<EvalRunRecord, 'runId' | 'providerId' | 'mode' | 'startedAt' | 'invokeConfig'>
}) {
	const { providers } = useModelCatalog()
	const identity = resolveModelIdentity(run.providerId, providers)
	const timeLabel = formatRunTimestamp(run.startedAt, run.runId)
	const hasHw = hasHotwordsConfig(run)
	return (
		<span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap">
			<RunIdPill runId={run.runId} providerId={run.providerId} showTooltip={false} />
			<span className="truncate font-semibold">{identity.canonicalName}</span>
			<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground">
				{formatEvalModeLabel(run.mode)}
				{hasHw ? ' +HW' : ''}
			</span>
			<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground tabular-nums">
				· {timeLabel}
			</span>
		</span>
	)
}

function renderInlineMarkdown(text: string): ReactNode[] {
	const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
	return parts.map((part, idx) => {
		if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
			return (
				<Code key={`${idx}-${part}`} className="text-basalt-sm">
					{part.slice(1, -1)}
				</Code>
			)
		}
		if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
			return (
				<strong key={`${idx}-${part}`} className="font-semibold text-basalt-foreground">
					{part.slice(2, -2)}
				</strong>
			)
		}
		return <span key={`${idx}-${part}`}>{part}</span>
	})
}

function isTableRow(line: string): boolean {
	const trimmed = line.trim()
	return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.includes('|')
}

function isTableSeparator(line: string): boolean {
	const trimmed = line.trim()
	return /^\|[\s:|-]+\|$/.test(trimmed)
}

function parseTableCells(line: string): string[] {
	return line
		.trim()
		.slice(1, -1)
		.split('|')
		.map((c) => c.trim())
}

export function SimpleMarkdownView({ markdown }: { markdown: string }) {
	const lines = markdown.replace(/\r\n/g, '\n').split('\n')
	const blocks: ReactNode[] = []
	let i = 0

	while (i < lines.length) {
		const rawLine = lines[i] ?? ''
		const trimmed = rawLine.trim()

		if (!trimmed) {
			i += 1
			continue
		}

		if (trimmed.startsWith('```')) {
			const codeLines: string[] = []
			i += 1
			while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
				codeLines.push(lines[i] ?? '')
				i += 1
			}
			if (i < lines.length) i += 1
			blocks.push(
				<pre
					key={`code-${i}`}
					className="overflow-x-auto rounded-basalt-md border border-basalt-border/70 bg-basalt-background/60 p-3 font-mono text-basalt-sm leading-relaxed text-basalt-foreground"
				>
					{codeLines.join('\n')}
				</pre>,
			)
			continue
		}

		const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/)
		if (headingMatch) {
			const level = headingMatch[1]?.length ?? 2
			const headingText = headingMatch[2] ?? ''
			blocks.push(
				<h4
					key={`h-${i}`}
					className={
						level <= 2
							? 'pt-2 text-basalt-lg font-semibold text-basalt-foreground'
							: 'pt-1.5 text-basalt-base font-semibold text-basalt-foreground'
					}
				>
					{renderInlineMarkdown(headingText)}
				</h4>,
			)
			i += 1
			continue
		}

		if (
			isTableRow(trimmed) &&
			i + 1 < lines.length &&
			isTableSeparator((lines[i + 1] ?? '').trim())
		) {
			const headerLine = i
			const headers = parseTableCells(trimmed).map((label, colOffset) => ({
				key: `h-${headerLine}-${colOffset}-${label}`,
				label,
			}))
			i += 2
			const rows: Array<{ key: string; cells: string[] }> = []
			while (i < lines.length && isTableRow((lines[i] ?? '').trim())) {
				const rawRow = lines[i] ?? ''
				rows.push({ key: `row-${i}-${rawRow}`, cells: parseTableCells(rawRow) })
				i += 1
			}
			blocks.push(
				<div
					key={`tbl-${i}`}
					className="overflow-x-auto rounded-basalt-md border border-basalt-border/70"
				>
					<table className="w-full border-collapse text-left text-basalt-md">
						<thead className="border-b border-basalt-border bg-basalt-control text-basalt-sm font-medium text-basalt-muted-foreground">
							<tr>
								{headers.map((h) => (
									<th key={h.key} className="px-3 py-2">
										{renderInlineMarkdown(h.label)}
									</th>
								))}
							</tr>
						</thead>
						<tbody className="divide-y divide-basalt-border/60">
							{rows.map((row) => (
								<tr key={row.key}>
									{headers.map((h, cIdx) => (
										<td key={`${row.key}-${h.key}`} className="px-3 py-2 text-basalt-foreground">
											{renderInlineMarkdown(row.cells[cIdx] ?? '')}
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				</div>,
			)
			continue
		}

		if (/^[-*+]\s+/.test(trimmed)) {
			const items: Array<{ key: string; text: string }> = []
			while (i < lines.length && /^[-*+]\s+/.test((lines[i] ?? '').trim())) {
				const text = (lines[i] ?? '').trim().replace(/^[-*+]\s+/, '')
				items.push({ key: `li-${i}-${text}`, text })
				i += 1
			}
			blocks.push(
				<ul
					key={`ul-${i}`}
					className="list-disc space-y-1.5 pl-5 text-basalt-base leading-basalt-relaxed text-basalt-foreground"
				>
					{items.map((item) => (
						<li key={item.key}>{renderInlineMarkdown(item.text)}</li>
					))}
				</ul>,
			)
			continue
		}

		if (/^\d+\.\s+/.test(trimmed)) {
			const items: Array<{ key: string; text: string }> = []
			while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
				const text = (lines[i] ?? '').trim().replace(/^\d+\.\s+/, '')
				items.push({ key: `oli-${i}-${text}`, text })
				i += 1
			}
			blocks.push(
				<ol
					key={`ol-${i}`}
					className="list-decimal space-y-1.5 pl-5 text-basalt-base leading-basalt-relaxed text-basalt-foreground"
				>
					{items.map((item) => (
						<li key={item.key}>{renderInlineMarkdown(item.text)}</li>
					))}
				</ol>,
			)
			continue
		}

		if (trimmed.startsWith('>')) {
			const quoteLines: string[] = []
			while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
				quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''))
				i += 1
			}
			blocks.push(
				<blockquote
					key={`bq-${i}`}
					className="border-l-2 border-basalt-primary/50 pl-3 text-basalt-base leading-basalt-relaxed text-basalt-muted-foreground"
				>
					{renderInlineMarkdown(quoteLines.join(' '))}
				</blockquote>,
			)
			continue
		}

		const paraLines: string[] = [trimmed]
		i += 1
		while (i < lines.length) {
			const next = (lines[i] ?? '').trim()
			if (
				!next ||
				next.startsWith('#') ||
				next.startsWith('```') ||
				next.startsWith('>') ||
				/^[-*+]\s+/.test(next) ||
				/^\d+\.\s+/.test(next) ||
				isTableRow(next)
			) {
				break
			}
			paraLines.push(next)
			i += 1
		}
		blocks.push(
			<p key={`p-${i}`} className="text-basalt-base leading-basalt-relaxed text-basalt-foreground">
				{renderInlineMarkdown(paraLines.join(' '))}
			</p>,
		)
	}

	return <div className="space-y-3">{blocks}</div>
}
