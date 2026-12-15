import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

const BLOCKED_METADATA_HOSTS = new Set([
	'metadata.google.internal',
	'metadata.goog',
	'0.0.0.0',
	'fd00:ec2::254',
	'[fd00:ec2::254]',
])

function isBlockedHost(hostname: string): boolean {
	const host = hostname.toLowerCase().replace(/\.$/, '')
	if (!host) return true
	if (BLOCKED_METADATA_HOSTS.has(host)) return true
	if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) return true
	const unwrapped = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
	if (unwrapped.startsWith('fe80:')) return true
	if (/^::ffff:(?:169\.254\.|a9fe:)/.test(unwrapped)) return true
	return false
}

export function normalizeLarkyGatewayUrl(rawUrl: string): string {
	return rawUrl.trim().replace(/\/+$/, '')
}

export function isAllowedLarkyGatewayUrl(rawUrl: string): boolean {
	const cleaned = normalizeLarkyGatewayUrl(rawUrl)
	if (!cleaned) return false
	let parsed: URL
	try {
		parsed = new URL(cleaned)
	} catch {
		return false
	}
	if (parsed.username || parsed.password) return false
	const hostname = parsed.hostname.toLowerCase()
	if (isBlockedHost(hostname)) return false
	if (parsed.protocol === 'https:') return true
	if (parsed.protocol === 'http:') return LOOPBACK_HOSTS.has(hostname)
	return false
}

export function buildLarkyMaiBatchUrl(baseUrl: string, apiVersion = '2025-10-15'): string {
	const clean = normalizeLarkyGatewayUrl(baseUrl)
	return `${clean}/speechtotext/transcriptions:transcribe?api-version=${encodeURIComponent(apiVersion)}`
}

export function buildLarkyMaiStreamUrl(baseUrl: string): string {
	const clean = normalizeLarkyGatewayUrl(baseUrl)
		.replace(/^https:/i, 'wss:')
		.replace(/^http:/i, 'ws:')
	return `${clean}/mai/v1/realtime?intent=transcription`
}

export function buildLarkyMaiVoiceTtsUrl(baseUrl: string): string {
	const clean = normalizeLarkyGatewayUrl(baseUrl)
	return `${clean}/tts/cognitiveservices/v1`
}

export function buildLarkyMaiVoiceVoicesUrl(baseUrl: string): string {
	const clean = normalizeLarkyGatewayUrl(baseUrl)
	return `${clean}/tts/cognitiveservices/voices/list`
}

export function buildLarkyAuthHeaders(apiKey: string): Record<string, string> {
	return { 'api-key': apiKey.trim() }
}

export function maskLarkyApiKey(apiKey: string): string {
	const trimmed = apiKey.trim()
	if (!trimmed) return ''
	if (trimmed.length <= 6) return `${trimmed.slice(0, 2)}****`
	const prefixLen = trimmed.startsWith('lky_') ? 8 : 4
	return `${trimmed.slice(0, Math.min(prefixLen, trimmed.length - 2))}****`
}

export interface LarkyEnvFileConfig {
	baseUrl: string
	apiKey: string
	maiVoiceBaseUrl?: string
	maiVoiceTtsUrl?: string
	maiVoiceVoicesUrl?: string
}

interface LarkyConfigCacheEntry {
	mtimeMs: number
	size: number
	value: LarkyEnvFileConfig | null
}

const larkyConfigCache = new Map<string, LarkyConfigCacheEntry>()

function parseEnvFile(raw: string): Record<string, string> {
	const out: Record<string, string> = {}
	for (const lineRaw of raw.split(/\r?\n/)) {
		const line = lineRaw.trim()
		if (!line || line.startsWith('#')) continue
		const eq = line.indexOf('=')
		if (eq <= 0) continue
		const key = line.slice(0, eq).trim()
		let val = line.slice(eq + 1).trim()
		if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
			val = val.slice(1, -1)
		}
		out[key] = val
	}
	return out
}

export function isIsolatedTestEnv(env: Record<string, string | undefined> = process.env): boolean {
	return (
		env.NODE_ENV === 'test' || process.env.NODE_ENV === 'test' || env.SPEEDO_MOCK_PROVIDERS === '1'
	)
}

export function resolveDefaultLarkyConfigPath(
	env: Record<string, string | undefined> = process.env,
): string | null {
	if (env.LARKY_CONFIG_PATH?.trim()) return env.LARKY_CONFIG_PATH.trim()
	if (env.LARKY_CONFIG_DIR?.trim()) {
		return join(env.LARKY_CONFIG_DIR.trim(), 'keys', 'speedo.env')
	}
	if (isIsolatedTestEnv(env)) return null
	return join(homedir(), '.config', 'larky', 'keys', 'speedo.env')
}

export function readLarkyConfigFromEnvFile(
	configPath?: string,
	env: Record<string, string | undefined> = process.env,
): LarkyEnvFileConfig | null {
	const resolvedPath =
		configPath !== undefined ? configPath.trim() : (resolveDefaultLarkyConfigPath(env) ?? '')
	if (!resolvedPath) return null

	let stats: ReturnType<typeof statSync>
	try {
		stats = statSync(resolvedPath)
	} catch {
		larkyConfigCache.delete(resolvedPath)
		return null
	}
	const cached = larkyConfigCache.get(resolvedPath)
	if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
		return cached.value
	}
	try {
		const parsed = parseEnvFile(readFileSync(resolvedPath, 'utf8'))
		const baseUrl = normalizeLarkyGatewayUrl(parsed.LARKY_MAI_BASE_URL ?? '')
		const apiKey = (parsed.LARKY_API_KEY ?? '').trim()
		const maiVoiceBaseUrl = normalizeLarkyGatewayUrl(parsed.LARKY_MAI_VOICE_BASE_URL ?? '')
		const maiVoiceTtsUrl = normalizeLarkyGatewayUrl(parsed.LARKY_MAI_VOICE_TTS_URL ?? '')
		const maiVoiceVoicesUrl = normalizeLarkyGatewayUrl(parsed.LARKY_MAI_VOICE_VOICES_URL ?? '')
		if (!baseUrl && !apiKey && !maiVoiceBaseUrl) {
			larkyConfigCache.set(resolvedPath, {
				mtimeMs: stats.mtimeMs,
				size: stats.size,
				value: null,
			})
			return null
		}
		const value: LarkyEnvFileConfig = {
			baseUrl,
			apiKey,
			...(maiVoiceBaseUrl ? { maiVoiceBaseUrl } : {}),
			...(maiVoiceTtsUrl ? { maiVoiceTtsUrl } : {}),
			...(maiVoiceVoicesUrl ? { maiVoiceVoicesUrl } : {}),
		}
		larkyConfigCache.set(resolvedPath, { mtimeMs: stats.mtimeMs, size: stats.size, value })
		return value
	} catch {
		larkyConfigCache.set(resolvedPath, { mtimeMs: stats.mtimeMs, size: stats.size, value: null })
		return null
	}
}
