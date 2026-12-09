import { useId } from 'react'

const GEMINI_SPARKLE_PATH =
	'M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z'

function getVendorMonogram(vendorName: string): string {
	const words = vendorName
		.replace(/[^A-Za-z0-9\s]/g, ' ')
		.trim()
		.split(/\s+/)
		.filter(Boolean)
	if (words.length >= 2) {
		return `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}`.toUpperCase()
	}
	return (words[0]?.slice(0, 2) ?? 'AI').toUpperCase()
}

export function VendorLogo({
	vendorId,
	vendorName = vendorId,
	size = 18,
	className = '',
}: {
	vendorId: string
	vendorName?: string
	size?: number
	className?: string
}) {
	const uid = useId()
	const id = vendorId.toLowerCase()
	const boxStyle = { width: size, height: size }

	if (id === 'microsoft' || id === 'microsoft-ai' || id === 'mai') {
		return (
			<svg
				viewBox="0 0 24 24"
				style={boxStyle}
				aria-hidden="true"
				className={`shrink-0 ${className}`}
			>
				<rect x="0" y="0" width="24" height="24" rx="4" fill="#5F4E41" />
				<g transform="translate(0 -0.2)">
					<path
						d="M20.4924 11.4859C20.4924 10.2837 20.5144 9.46752 20.5806 8.27637H19.3344C19.4005 9.46752 19.4226 10.2837 19.4226 11.4859V12.7874C19.4226 13.9896 19.4005 14.8168 19.3344 15.9969H20.5806C20.5144 14.8168 20.4924 13.9896 20.4924 12.7874V11.4859Z"
						fill="#FAF7F0"
					/>
					<path
						d="M15.9979 9.19181L15.6229 8.27637H14.8949C14.7957 8.55208 14.6633 8.87191 14.553 9.13662C13.6817 11.3315 12.5457 13.8682 11.5972 15.9969H12.6008C12.7221 15.5558 12.8876 15.1146 13.053 14.6624C13.1583 14.3908 13.2666 14.1175 13.3772 13.843C13.7352 13.8096 14.1738 13.8021 14.9638 13.8021H15.2947C15.9917 13.8021 16.4157 13.8078 16.7505 13.8314C16.8819 14.1511 17.0132 14.472 17.1449 14.7948C17.2993 15.1808 17.4538 15.6109 17.5641 15.9969H18.9428C18.0383 13.9455 16.8361 11.2322 15.9979 9.19181ZM15.2947 13.1183H14.9638C14.3795 13.1183 13.9876 13.1183 13.6781 13.1058C14.1214 12.0328 14.5919 10.946 15.0536 9.8692C15.0721 9.91109 15.0925 9.95677 15.1155 10.0079C15.5822 11.0416 16.0207 12.0708 16.4525 13.1104C16.1638 13.1183 15.8014 13.1183 15.2947 13.1183Z"
						fill="#FAF7F0"
					/>
					<path
						d="M11.1174 11.4859C11.1174 10.2837 11.1394 9.46752 11.2056 8.27637H9.67248C8.94495 10.3238 8.1 12.3613 7.20209 14.4536C6.24773 12.3551 5.47413 10.4284 4.63203 8.27637H3.17615C3.2313 8.80573 3.26439 9.74323 3.26439 10.3058V13.9676C3.26439 14.4087 3.2313 15.4344 3.17615 15.9969H4.14674C4.09159 15.4344 4.0585 14.4087 4.0585 13.9676L4.06832 9.88673C4.96281 11.9189 5.86016 13.978 6.61733 15.9969H7.45559C8.22285 13.9053 9.12032 11.7437 10.024 9.68358C10.0396 10.2461 10.0475 10.8073 10.0475 11.4859V12.7874C10.0475 13.9896 10.0254 14.8168 9.95925 15.9969H11.2056C11.1394 14.8168 11.1174 13.9896 11.1174 12.7874V11.4859Z"
						fill="#FAF7F0"
					/>
				</g>
			</svg>
		)
	}

	if (id === 'google' || id === 'gemini') {
		return (
			<svg
				viewBox="0 0 24 24"
				style={boxStyle}
				aria-hidden="true"
				className={`shrink-0 ${className}`}
			>
				<defs>
					<linearGradient
						id={`${uid}-g0`}
						gradientUnits="userSpaceOnUse"
						x1="7"
						x2="11"
						y1="15.5"
						y2="12"
					>
						<stop stopColor="#08B962" />
						<stop offset="1" stopColor="#08B962" stopOpacity="0" />
					</linearGradient>
					<linearGradient
						id={`${uid}-g1`}
						gradientUnits="userSpaceOnUse"
						x1="8"
						x2="11.5"
						y1="5.5"
						y2="11"
					>
						<stop stopColor="#F94543" />
						<stop offset="1" stopColor="#F94543" stopOpacity="0" />
					</linearGradient>
					<linearGradient
						id={`${uid}-g2`}
						gradientUnits="userSpaceOnUse"
						x1="3.5"
						x2="17.5"
						y1="13.5"
						y2="12"
					>
						<stop stopColor="#FABC12" />
						<stop offset="0.46" stopColor="#FABC12" stopOpacity="0" />
					</linearGradient>
				</defs>
				<path d={GEMINI_SPARKLE_PATH} fill="#3186FF" />
				<path d={GEMINI_SPARKLE_PATH} fill={`url(#${uid}-g0)`} />
				<path d={GEMINI_SPARKLE_PATH} fill={`url(#${uid}-g1)`} />
				<path d={GEMINI_SPARKLE_PATH} fill={`url(#${uid}-g2)`} />
			</svg>
		)
	}

	if (id === 'openai') {
		return (
			<svg
				viewBox="0 0 24 24"
				style={boxStyle}
				fill="none"
				stroke="currentColor"
				strokeWidth="1.8"
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
				className={`shrink-0 text-basalt-foreground ${className}`}
			>
				<path d="M12 3.2a4.6 4.6 0 0 1 4 2.3l3.1 1.8a4.6 4.6 0 0 1 .4 7.7l-.5 3.6a4.6 4.6 0 0 1-7 3.6L8.9 20a4.6 4.6 0 0 1-6.9-3.9v-3.6a4.6 4.6 0 0 1 2.2-3.9l3.1-1.8A4.6 4.6 0 0 1 12 3.2Z" />
				<circle cx="12" cy="12" r="2.7" />
			</svg>
		)
	}

	if (id === 'local') {
		return (
			<svg
				viewBox="0 0 24 24"
				style={boxStyle}
				aria-hidden="true"
				className={`shrink-0 ${className}`}
			>
				<rect x="2" y="2" width="20" height="20" rx="5" fill="#10B981" fillOpacity="0.14" />
				<path
					d="M6.5 13V11M9.5 16V8M12.5 18V6M15.5 15V9M18.5 13V11"
					stroke="#10B981"
					strokeWidth="2"
					strokeLinecap="round"
				/>
			</svg>
		)
	}

	if (id === 'deepgram') {
		return (
			<svg
				viewBox="0 0 24 24"
				style={boxStyle}
				aria-hidden="true"
				className={`shrink-0 ${className}`}
			>
				<rect x="2" y="2" width="20" height="20" rx="5" fill="#13EF93" fillOpacity="0.16" />
				<path d="M8 7h4.2a5 5 0 0 1 0 10H8V7Z" fill="none" stroke="#059669" strokeWidth="2.1" />
			</svg>
		)
	}

	if (id === 'assemblyai') {
		return (
			<svg
				viewBox="0 0 24 24"
				style={boxStyle}
				aria-hidden="true"
				className={`shrink-0 ${className}`}
			>
				<rect x="2" y="2" width="20" height="20" rx="5" fill="#2563EB" fillOpacity="0.14" />
				<path d="M12 6.5L17.2 17H14.5L12 11.7L9.5 17H6.8L12 6.5Z" fill="#2563EB" />
			</svg>
		)
	}

	if (id === 'elevenlabs') {
		return (
			<svg
				viewBox="0 0 24 24"
				style={boxStyle}
				aria-hidden="true"
				className={`shrink-0 ${className}`}
			>
				<rect x="2" y="2" width="20" height="20" rx="5" fill="currentColor" fillOpacity="0.08" />
				<rect x="8.2" y="6.5" width="2.5" height="11" rx="1" fill="currentColor" />
				<rect x="13.3" y="6.5" width="2.5" height="11" rx="1" fill="currentColor" />
			</svg>
		)
	}

	if (id === 'qwen') {
		return (
			<svg
				viewBox="0 0 24 24"
				style={boxStyle}
				aria-hidden="true"
				className={`shrink-0 ${className}`}
			>
				<rect x="2" y="2" width="20" height="20" rx="5" fill="#6366F1" fillOpacity="0.15" />
				<polygon
					points="12,5.5 17.5,8.7 17.5,15.3 12,18.5 6.5,15.3 6.5,8.7"
					fill="none"
					stroke="#6366F1"
					strokeWidth="2"
				/>
				<circle cx="12" cy="12" r="2" fill="#6366F1" />
			</svg>
		)
	}

	if (id === 'speedo') {
		return (
			<svg
				viewBox="0 0 24 24"
				style={boxStyle}
				aria-hidden="true"
				className={`shrink-0 ${className}`}
			>
				<rect x="2" y="2" width="20" height="20" rx="5" fill="#F59E0B" fillOpacity="0.16" />
				<path d="M13.5 5.5L7.5 13h4.3L10.5 18.5l6-7.5h-4.3l1.3-5.5Z" fill="#D97706" />
			</svg>
		)
	}

	return (
		<span
			style={boxStyle}
			aria-hidden="true"
			className={`inline-flex shrink-0 items-center justify-center rounded-basalt-sm bg-basalt-primary/15 font-mono text-[9px] font-bold text-basalt-primary ${className}`}
		>
			{getVendorMonogram(vendorName)}
		</span>
	)
}
