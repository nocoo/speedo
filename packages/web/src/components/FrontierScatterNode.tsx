import { chart } from '@nocoo/basalt/components/chart'

import { VendorLogoGlyph } from './VendorLogo.tsx'

export function FrontierScatterNode({
	cx,
	cy,
	runId,
	vendorId,
	vendorName,
	color,
	radius = 17,
	optimal = false,
	alert = false,
	hasVocab = false,
	clampTag = null,
	uidPrefix = 'frontier',
	onClick,
}: {
	cx: number
	cy: number
	runId: string
	vendorId: string
	vendorName: string
	color: string
	radius?: number
	optimal?: boolean
	alert?: boolean
	hasVocab?: boolean
	clampTag?: string | null
	uidPrefix?: string
	onClick?: () => void
}) {
	const iconSize = Math.round(radius * 1.18)
	const iconOffset = iconSize / 2
	const iconScale = iconSize / 24

	return (
		<g
			data-frontier-node={runId}
			data-frontier-clamped={clampTag ? 'true' : undefined}
			role={onClick ? 'button' : undefined}
			tabIndex={onClick ? 0 : undefined}
			onClick={onClick}
			onKeyDown={
				onClick
					? (e) => {
							if (e.key === 'Enter' || e.key === ' ') {
								e.preventDefault()
								onClick()
							}
						}
					: undefined
			}
			className="cursor-pointer focus:outline-none"
		>
			<circle cx={cx} cy={cy} r={radius + 5} fill={color} fillOpacity={0.14} />
			{alert ? (
				<circle
					cx={cx}
					cy={cy}
					r={radius + 3.5}
					fill="none"
					stroke={chart.crimson}
					strokeWidth={1.75}
					strokeDasharray="3 2"
				/>
			) : optimal ? (
				<circle
					cx={cx}
					cy={cy}
					r={radius + 3.5}
					fill="none"
					stroke={chart.jade}
					strokeWidth={1.75}
					strokeDasharray="4 2"
				/>
			) : null}
			<circle
				cx={cx}
				cy={cy}
				r={radius}
				fill="hsl(var(--basalt-card))"
				stroke={color}
				strokeWidth={2.5}
			/>
			<g transform={`translate(${cx - iconOffset}, ${cy - iconOffset}) scale(${iconScale})`}>
				<VendorLogoGlyph
					vendorId={vendorId}
					vendorName={vendorName}
					uid={`${uidPrefix}-${runId}`}
				/>
			</g>
			{hasVocab ? (
				<circle
					cx={cx + radius * 0.74}
					cy={cy - radius * 0.74}
					r={4.5}
					fill={chart.purple}
					stroke="hsl(var(--basalt-card))"
					strokeWidth={1.75}
				/>
			) : null}
			{clampTag ? (
				<g transform={`translate(${cx}, ${cy + radius + 13})`}>
					<rect
						x={-22}
						y={-8}
						width={44}
						height={15}
						rx={7.5}
						fill="hsl(var(--basalt-card))"
						stroke={chart.crimson}
						strokeWidth={1}
					/>
					<text textAnchor="middle" y={3} fontSize={9.5} fontWeight={600} fill={chart.crimson}>
						{clampTag}
					</text>
				</g>
			) : null}
		</g>
	)
}
