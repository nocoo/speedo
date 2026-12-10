import { useId } from 'react'

const GEMINI_SPARKLE_PATH =
	'M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z'

const OPENAI_BLOSSOM_PATH =
	'M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z'

const QWEN_STAR_PATH =
	'M12.604 1.34c.393.69.784 1.382 1.174 2.075a.18.18 0 00.157.091h5.552c.174 0 .322.11.446.327l1.454 2.57c.19.337.24.478.024.837-.26.43-.513.864-.76 1.3l-.367.658c-.106.196-.223.28-.04.512l2.652 4.637c.172.301.111.494-.043.77-.437.785-.882 1.564-1.335 2.34-.159.272-.352.375-.68.37-.777-.016-1.552-.01-2.327.016a.099.099 0 00-.081.05 575.097 575.097 0 01-2.705 4.74c-.169.293-.38.363-.725.364-.997.003-2.002.004-3.017.002a.537.537 0 01-.465-.271l-1.335-2.323a.09.09 0 00-.083-.049H4.982c-.285.03-.553-.001-.805-.092l-1.603-2.77a.543.543 0 01-.002-.54l1.207-2.12a.198.198 0 000-.197 550.951 550.951 0 01-1.875-3.272l-.79-1.395c-.16-.31-.173-.496.095-.965.465-.813.927-1.625 1.387-2.436.132-.234.304-.334.584-.335a338.3 338.3 0 012.589-.001.124.124 0 00.107-.063l2.806-4.895a.488.488 0 01.422-.246c.524-.001 1.053 0 1.583-.006L11.704 1c.341-.003.724.032.9.34zm-3.432.403a.06.06 0 00-.052.03L6.254 6.788a.157.157 0 01-.135.078H3.253c-.056 0-.07.025-.041.074l5.81 10.156c.025.042.013.062-.034.063l-2.795.015a.218.218 0 00-.2.116l-1.32 2.31c-.044.078-.021.118.068.118l5.716.008c.046 0 .08.02.104.061l1.403 2.454c.046.081.092.082.139 0l5.006-8.76.783-1.382a.055.055 0 01.096 0l1.424 2.53a.122.122 0 00.107.062l2.763-.02a.04.04 0 00.035-.02.041.041 0 000-.04l-2.9-5.086a.108.108 0 010-.113l.293-.507 1.12-1.977c.024-.041.012-.062-.035-.062H9.2c-.059 0-.073-.026-.043-.077l1.434-2.505a.107.107 0 000-.114L9.225 1.774a.06.06 0 00-.053-.031zm6.29 8.02c.046 0 .058.02.034.06l-.832 1.465-2.613 4.585a.056.056 0 01-.05.029.058.058 0 01-.05-.029L8.498 9.841c-.02-.034-.01-.052.028-.054l.216-.012 6.722-.012z'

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

/**
 * Pure 24x24 SVG vector glyph group for embedding inside both `<VendorLogo>` and
 * Recharts custom SVG point shapes. Pass a unique `uid` when rendering multiple
 * instances in the same SVG so gradient IDs do not collide.
 */
export function VendorLogoGlyph({
	vendorId,
	vendorName = vendorId,
	uid = 'vg',
}: {
	vendorId: string
	vendorName?: string
	uid?: string
}) {
	const id = vendorId.toLowerCase()

	if (id === 'microsoft' || id === 'microsoft-ai' || id === 'mai') {
		return (
			<g>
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
			</g>
		)
	}

	if (id === 'google' || id === 'gemini') {
		return (
			<g>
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
			</g>
		)
	}

	if (id === 'openai' || id === 'whisper') {
		return (
			<g>
				<path d={OPENAI_BLOSSOM_PATH} fill="hsl(var(--basalt-foreground))" fillRule="evenodd" />
			</g>
		)
	}

	if (id === 'local') {
		return (
			<g>
				<rect x="2" y="2" width="20" height="20" rx="5" fill="#10B981" fillOpacity="0.16" />
				<path
					d="M6.5 13V11M9.5 16V8M12.5 18V6M15.5 15V9M18.5 13V11"
					stroke="#10B981"
					strokeWidth="2"
					strokeLinecap="round"
				/>
			</g>
		)
	}

	if (id === 'deepgram') {
		return (
			<g>
				<rect x="2" y="2" width="20" height="20" rx="5" fill="#13EF93" fillOpacity="0.16" />
				<path d="M8 7h4.2a5 5 0 0 1 0 10H8V7Z" fill="none" stroke="#059669" strokeWidth="2.1" />
			</g>
		)
	}

	if (id === 'assemblyai') {
		return (
			<g>
				<rect x="2" y="2" width="20" height="20" rx="5" fill="#2563EB" fillOpacity="0.14" />
				<path d="M12 6.5L17.2 17H14.5L12 11.7L9.5 17H6.8L12 6.5Z" fill="#2563EB" />
			</g>
		)
	}

	if (id === 'elevenlabs') {
		return (
			<g>
				<rect
					x="2"
					y="2"
					width="20"
					height="20"
					rx="5"
					fill="hsl(var(--basalt-foreground))"
					fillOpacity="0.08"
				/>
				<rect x="8.2" y="6.5" width="2.5" height="11" rx="1" fill="hsl(var(--basalt-foreground))" />
				<rect
					x="13.3"
					y="6.5"
					width="2.5"
					height="11"
					rx="1"
					fill="hsl(var(--basalt-foreground))"
				/>
			</g>
		)
	}

	if (id === 'qwen') {
		return (
			<g>
				<defs>
					<linearGradient id={`${uid}-qwen`} x1="0%" y1="0%" x2="100%" y2="100%">
						<stop offset="0%" stopColor="#6D4AFF" />
						<stop offset="100%" stopColor="#937BFF" />
					</linearGradient>
				</defs>
				<path d={QWEN_STAR_PATH} fill={`url(#${uid}-qwen)`} fillRule="nonzero" />
			</g>
		)
	}

	if (id === 'speedo') {
		return (
			<g>
				<rect x="2" y="2" width="20" height="20" rx="5" fill="#F59E0B" fillOpacity="0.18" />
				<path d="M13.5 5.5L7.5 13h4.3L10.5 18.5l6-7.5h-4.3l1.3-5.5Z" fill="#D97706" />
			</g>
		)
	}

	return (
		<g>
			<rect
				x="2"
				y="2"
				width="20"
				height="20"
				rx="5"
				fill="hsl(var(--basalt-primary))"
				fillOpacity="0.16"
			/>
			<text
				x="12"
				y="15"
				textAnchor="middle"
				fontSize="9"
				fontWeight="700"
				fontFamily="var(--basalt-font-mono)"
				fill="hsl(var(--basalt-primary))"
			>
				{getVendorMonogram(vendorName)}
			</text>
		</g>
	)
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
	const boxStyle = { width: size, height: size }

	return (
		<svg
			viewBox="0 0 24 24"
			style={boxStyle}
			aria-hidden="true"
			className={`shrink-0 ${className}`}
		>
			<VendorLogoGlyph vendorId={vendorId} vendorName={vendorName} uid={uid} />
		</svg>
	)
}
