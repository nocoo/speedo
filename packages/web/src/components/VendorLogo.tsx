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
	const id = vendorId.toLowerCase()
	const boxStyle = { width: size, height: size }

	if (id === 'microsoft') {
		return (
			<svg
				viewBox="0 0 24 24"
				style={boxStyle}
				aria-hidden="true"
				className={`shrink-0 ${className}`}
			>
				<rect x="2" y="2" width="9" height="9" rx="1.2" fill="#F25022" />
				<rect x="13" y="2" width="9" height="9" rx="1.2" fill="#7FBA00" />
				<rect x="2" y="13" width="9" height="9" rx="1.2" fill="#00A4EF" />
				<rect x="13" y="13" width="9" height="9" rx="1.2" fill="#FFB900" />
			</svg>
		)
	}

	if (id === 'google') {
		return (
			<svg
				viewBox="0 0 24 24"
				style={boxStyle}
				aria-hidden="true"
				className={`shrink-0 ${className}`}
			>
				<defs>
					<linearGradient id="speedo-gemini-mark" x1="0%" y1="0%" x2="100%" y2="100%">
						<stop offset="0%" stopColor="#4285F4" />
						<stop offset="55%" stopColor="#8B5CF6" />
						<stop offset="100%" stopColor="#EC4899" />
					</linearGradient>
				</defs>
				<path
					fill="url(#speedo-gemini-mark)"
					d="M12 2C12.7 7.1 16.9 11.3 22 12C16.9 12.7 12.7 16.9 12 22C11.3 16.9 7.1 12.7 2 12C7.1 11.3 11.3 7.1 12 2Z"
				/>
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
