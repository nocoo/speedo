import { Database } from 'bun:sqlite'
import { randomBytes } from 'node:crypto'
import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

import {
	type AiAutomationSettings,
	DEFAULT_AUDIO_ARBITRATION_MODEL,
	type LarkyKeySource,
	type LocalEngineSettings,
	type RedactedAppSettings,
	type SpeedoAppSettings,
	type SuiteSourceConfig,
	UMER_WEIGHT_PRESETS,
	type UmerWeightConfig,
} from '@speedo/shared'

import {
	buildLarkyMaiVoiceTtsUrl,
	buildLarkyMaiVoiceVoicesUrl,
	isAllowedLarkyGatewayUrl,
	maskLarkyApiKey,
	normalizeLarkyGatewayUrl,
	readLarkyConfigFromEnvFile,
} from '../adapters/larky-auth.ts'
import { expandHomePath } from '../config/paths.ts'

function clampAiConcurrency(value: number | undefined, fallback = 1): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
	return Math.min(4, Math.max(1, Math.floor(value)))
}

function mergeAiAutomation(
	base: AiAutomationSettings,
	patch?: Partial<AiAutomationSettings>,
): AiAutomationSettings {
	return {
		autoAnalyzeRun:
			typeof patch?.autoAnalyzeRun === 'boolean' ? patch.autoAnalyzeRun : base.autoAnalyzeRun,
		autoAnalyzeGroup:
			typeof patch?.autoAnalyzeGroup === 'boolean' ? patch.autoAnalyzeGroup : base.autoAnalyzeGroup,
		maxConcurrency: clampAiConcurrency(patch?.maxConcurrency, base.maxConcurrency),
	}
}

function normalizeSuiteSources(raw?: readonly Partial<SuiteSourceConfig>[]): SuiteSourceConfig[] {
	if (!Array.isArray(raw)) return []
	const seenPaths = new Set<string>()
	const seenIds = new Set<string>()
	const out: SuiteSourceConfig[] = []
	for (const item of raw) {
		const rawPath = typeof item?.path === 'string' ? item.path.trim() : ''
		if (!rawPath) continue
		const resolved = resolve(expandHomePath(rawPath))
		if (seenPaths.has(resolved)) continue
		seenPaths.add(resolved)
		let id = typeof item?.id === 'string' && item.id.trim() ? item.id.trim() : ''
		if (!id || seenIds.has(id)) {
			id = `src_${randomBytes(4).toString('hex')}`
		}
		seenIds.add(id)
		const label =
			typeof item?.label === 'string' && item.label.trim()
				? item.label.trim()
				: basename(resolved) || resolved
		out.push({
			id,
			path: resolved,
			label,
			enabled: typeof item?.enabled === 'boolean' ? item.enabled : true,
			addedAt:
				typeof item?.addedAt === 'string' && item.addedAt.trim()
					? item.addedAt.trim()
					: new Date().toISOString(),
		})
	}
	return out
}

export type GeminiKeySource = 'settings' | 'env' | 'magpie' | 'none'

export interface ResolvedGeminiCredentials {
	apiKey: string
	baseUrl: string
	source: GeminiKeySource
}

const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
const DEFAULT_SPERO_BASE_URL = 'https://api.spero.audio/v1'
const DEFAULT_DASHSCOPE_BASE_URL = 'https://dashscope.aliyuncs.com/api/v1'
export const DEFAULT_KIWY_BASE_URL = 'http://127.0.0.1:37070/v1'

export type SperoKeySource = 'settings' | 'env' | 'none'
export type DashScopeKeySource = 'settings' | 'env' | 'none'

export interface ResolvedSperoCredentials {
	apiKey: string
	baseUrl: string
	model: string
	source: SperoKeySource
}

export interface ResolvedDashScopeCredentials {
	apiKey: string
	baseUrl: string
	model: string
	source: DashScopeKeySource
}

export interface ResolvedLarkyMaiCredentials {
	baseUrl: string
	apiKey: string
	source: LarkyKeySource
}

export function resolveLarkyMaiCredentials(
	settings: SpeedoAppSettings,
	env: Record<string, string | undefined> = process.env,
	larkyConfigPath?: string,
): ResolvedLarkyMaiCredentials {
	const fileConfig = readLarkyConfigFromEnvFile(larkyConfigPath, env)
	const baseUrl = normalizeLarkyGatewayUrl(
		settings.azureMai.baseUrl.trim() || env.LARKY_MAI_BASE_URL?.trim() || fileConfig?.baseUrl || '',
	)
	const savedKey = settings.azureMai.apiKey.trim()
	if (savedKey) {
		return { baseUrl, apiKey: savedKey, source: 'settings' }
	}
	const envKey = env.LARKY_API_KEY?.trim() || ''
	if (envKey) {
		return { baseUrl, apiKey: envKey, source: 'env' }
	}
	if (fileConfig?.apiKey) {
		return { baseUrl, apiKey: fileConfig.apiKey, source: 'file' }
	}
	return { baseUrl, apiKey: '', source: 'none' }
}

export interface ResolvedLarkyMaiVoiceCredentials {
	baseUrl: string
	ttsUrl: string
	voicesUrl: string
	apiKey: string
	source: LarkyKeySource
}

export function resolveLarkyMaiVoiceCredentials(
	settings: SpeedoAppSettings,
	env: Record<string, string | undefined> = process.env,
	larkyConfigPath?: string,
): ResolvedLarkyMaiVoiceCredentials {
	const baseCreds = resolveLarkyMaiCredentials(settings, env, larkyConfigPath)
	const fileConfig = readLarkyConfigFromEnvFile(larkyConfigPath, env)
	let fallbackOriginBase = ''
	if (isAllowedLarkyGatewayUrl(baseCreds.baseUrl)) {
		fallbackOriginBase = `${new URL(baseCreds.baseUrl).origin}/mai-voice-eval`
	}
	const baseUrl = normalizeLarkyGatewayUrl(
		env.LARKY_MAI_VOICE_BASE_URL?.trim() || fileConfig?.maiVoiceBaseUrl || fallbackOriginBase,
	)
	const ttsUrl = normalizeLarkyGatewayUrl(
		env.LARKY_MAI_VOICE_TTS_URL?.trim() ||
			fileConfig?.maiVoiceTtsUrl ||
			(baseUrl ? buildLarkyMaiVoiceTtsUrl(baseUrl) : ''),
	)
	const voicesUrl = normalizeLarkyGatewayUrl(
		env.LARKY_MAI_VOICE_VOICES_URL?.trim() ||
			fileConfig?.maiVoiceVoicesUrl ||
			(baseUrl ? buildLarkyMaiVoiceVoicesUrl(baseUrl) : ''),
	)
	return {
		baseUrl,
		ttsUrl,
		voicesUrl,
		apiKey: baseCreds.apiKey,
		source: baseCreds.source,
	}
}

interface MagpieConfigCacheEntry {
	mtimeMs: number
	size: number
	value: { apiKey: string; baseUrl?: string } | null
}

const magpieConfigCache = new Map<string, MagpieConfigCacheEntry>()

export function readGeminiConfigFromMagpie(
	providersPath = join(homedir(), '.config', 'magpie', 'providers.json'),
): { apiKey: string; baseUrl?: string } | null {
	let stats: ReturnType<typeof statSync>
	try {
		stats = statSync(providersPath)
	} catch {
		magpieConfigCache.delete(providersPath)
		return null
	}
	const cached = magpieConfigCache.get(providersPath)
	if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
		return cached.value
	}
	try {
		const raw = readFileSync(providersPath, 'utf8')
		const parsed = JSON.parse(raw) as unknown
		const list = Array.isArray(parsed)
			? parsed
			: typeof parsed === 'object' &&
				  parsed !== null &&
				  Array.isArray((parsed as { providers?: unknown[] }).providers)
				? (parsed as { providers: unknown[] }).providers
				: []
		const googleEntry =
			list.find(
				(item): item is Record<string, unknown> =>
					typeof item === 'object' &&
					item !== null &&
					(item as { id?: unknown }).id === 'google' &&
					typeof (item as { key?: unknown }).key === 'string',
			) ??
			list.find(
				(item): item is Record<string, unknown> =>
					typeof item === 'object' &&
					item !== null &&
					typeof (item as { gemini?: unknown }).gemini === 'string' &&
					typeof (item as { key?: unknown }).key === 'string',
			)
		if (!googleEntry) {
			magpieConfigCache.set(providersPath, {
				mtimeMs: stats.mtimeMs,
				size: stats.size,
				value: null,
			})
			return null
		}
		const apiKey = typeof googleEntry.key === 'string' ? googleEntry.key.trim() : ''
		if (!apiKey) {
			magpieConfigCache.set(providersPath, {
				mtimeMs: stats.mtimeMs,
				size: stats.size,
				value: null,
			})
			return null
		}
		const baseUrl =
			typeof googleEntry.gemini === 'string' && googleEntry.gemini.trim()
				? googleEntry.gemini.trim().replace(/\/+$/, '')
				: undefined
		const value = { apiKey, ...(baseUrl ? { baseUrl } : {}) }
		magpieConfigCache.set(providersPath, { mtimeMs: stats.mtimeMs, size: stats.size, value })
		return value
	} catch {
		magpieConfigCache.set(providersPath, { mtimeMs: stats.mtimeMs, size: stats.size, value: null })
		return null
	}
}

export function resolveGeminiCredentials(
	settings: SpeedoAppSettings,
	env: Record<string, string | undefined> = process.env,
	magpieProvidersPath?: string,
): ResolvedGeminiCredentials {
	const magpieConfig = readGeminiConfigFromMagpie(magpieProvidersPath)
	const baseUrl = (
		settings.gemini.baseUrl.trim() ||
		env.GEMINI_BASE_URL?.trim() ||
		magpieConfig?.baseUrl ||
		DEFAULT_GEMINI_BASE_URL
	).replace(/\/+$/, '')

	const savedKey = settings.gemini.apiKey.trim()
	if (savedKey) {
		return { apiKey: savedKey, baseUrl, source: 'settings' }
	}
	const envKey = env.GEMINI_API_KEY?.trim() || ''
	if (envKey) {
		return { apiKey: envKey, baseUrl, source: 'env' }
	}
	if (magpieConfig?.apiKey) {
		return { apiKey: magpieConfig.apiKey, baseUrl, source: 'magpie' }
	}
	return { apiKey: '', baseUrl, source: 'none' }
}

export function resolveSperoCredentials(
	settings: SpeedoAppSettings,
	env: Record<string, string | undefined> = process.env,
): ResolvedSperoCredentials {
	const baseUrl = (
		settings.spero.baseUrl.trim() ||
		env.SPERO_BASE_URL?.trim() ||
		DEFAULT_SPERO_BASE_URL
	).replace(/\/+$/, '')
	const model = settings.spero.model.trim() || env.SPERO_MODEL?.trim() || 'odesa-1-pro'

	const savedKey = settings.spero.apiKey.trim()
	if (savedKey) {
		return { apiKey: savedKey, baseUrl, model, source: 'settings' }
	}
	const envKey = env.SPERO_API_KEY?.trim() || ''
	if (envKey) {
		return { apiKey: envKey, baseUrl, model, source: 'env' }
	}
	return { apiKey: '', baseUrl, model, source: 'none' }
}

export function resolveDashScopeCredentials(
	settings: SpeedoAppSettings,
	env: Record<string, string | undefined> = process.env,
): ResolvedDashScopeCredentials {
	const baseUrl = (
		settings.dashscope?.baseUrl?.trim() ||
		env.DASHSCOPE_BASE_URL?.trim() ||
		DEFAULT_DASHSCOPE_BASE_URL
	).replace(/\/+$/, '')
	const model =
		settings.dashscope?.model?.trim() || env.DASHSCOPE_MODEL?.trim() || 'fun-asr-realtime'

	const savedKey = settings.dashscope?.apiKey?.trim() || ''
	if (savedKey) {
		return { apiKey: savedKey, baseUrl, model, source: 'settings' }
	}
	const envKey = env.DASHSCOPE_API_KEY?.trim() || ''
	if (envKey) {
		return { apiKey: envKey, baseUrl, model, source: 'env' }
	}
	return { apiKey: '', baseUrl, model, source: 'none' }
}

function mergeLocalEngines(
	base: Record<string, LocalEngineSettings>,
	patch?: Record<string, Partial<LocalEngineSettings>>,
): Record<string, LocalEngineSettings> {
	const merged: Record<string, LocalEngineSettings> = {}
	for (const [id, entry] of Object.entries(base)) {
		merged[id] = {
			baseUrl: entry.baseUrl.trim().replace(/\/+$/, ''),
			model: entry.model.trim(),
		}
	}
	if (!patch) return merged
	for (const [id, partial] of Object.entries(patch)) {
		const prev = merged[id]
		const nextUrl = (partial?.baseUrl?.trim() || prev?.baseUrl || '').replace(/\/+$/, '')
		const nextModel = partial?.model?.trim() || prev?.model || ''
		if (nextUrl || nextModel) {
			merged[id] = { baseUrl: nextUrl, model: nextModel }
		}
	}
	return merged
}

export function defaultSpeedoSettings(
	env: Record<string, string | undefined> = process.env,
): SpeedoAppSettings {
	return {
		azureMai: {
			baseUrl: normalizeLarkyGatewayUrl(env.LARKY_MAI_BASE_URL?.trim() || ''),
			apiKey: env.LARKY_API_KEY?.trim() || '',
			fastModel: env.AZURE_MAI_FAST_MODEL?.trim() || 'MAI-Transcribe-2.5',
			mai2Model: env.AZURE_MAI_2_MODEL?.trim() || 'MAI-Transcribe-2',
			streamingDeployment:
				env.AZURE_MAI_STREAMING_DEPLOYMENT?.trim() || 'mai-transcribe-2-streaming',
		},
		gemini: {
			baseUrl: (env.GEMINI_BASE_URL?.trim() || DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, ''),
			flashModel: env.GEMINI_FLASH_MODEL?.trim() || 'gemini-2.5-flash',
			latestModel: env.GEMINI_LATEST_MODEL?.trim() || 'gemini-3.8-flash',
			transcribeModel: env.GEMINI_TRANSCRIBE_MODEL?.trim() || 'gemini-transcribe-1',
			transcribeLiveModel: env.GEMINI_TRANSCRIBE_LIVE_MODEL?.trim() || 'gemini-transcribe-live-1',
			apiKey: env.GEMINI_API_KEY?.trim() || '',
		},
		spero: {
			baseUrl: (env.SPERO_BASE_URL?.trim() || DEFAULT_SPERO_BASE_URL).replace(/\/+$/, ''),
			model: env.SPERO_MODEL?.trim() || 'odesa-1-pro',
			apiKey: env.SPERO_API_KEY?.trim() || '',
		},
		dashscope: {
			baseUrl: (env.DASHSCOPE_BASE_URL?.trim() || DEFAULT_DASHSCOPE_BASE_URL).replace(/\/+$/, ''),
			model: env.DASHSCOPE_MODEL?.trim() || 'fun-asr-realtime',
			apiKey: env.DASHSCOPE_API_KEY?.trim() || '',
		},
		localWhisper: {
			baseUrl: (env.LOCAL_WHISPER_BASE_URL?.trim() || DEFAULT_KIWY_BASE_URL).replace(/\/+$/, ''),
			model: env.LOCAL_WHISPER_MODEL?.trim() || 'whisper-large-v3-turbo',
		},
		localEngines: {
			'qwen3-asr': {
				baseUrl: (env.QWEN3_ASR_BASE_URL?.trim() || DEFAULT_KIWY_BASE_URL).replace(/\/+$/, ''),
				model: env.QWEN3_ASR_MODEL?.trim() || 'qwen3-asr-1.7b',
			},
			'cohere-transcribe-2': {
				baseUrl: (env.COHERE_ASR_BASE_URL?.trim() || DEFAULT_KIWY_BASE_URL).replace(/\/+$/, ''),
				model: env.COHERE_ASR_2_MODEL?.trim() || 'cohere-transcribe-2.0',
			},
			'cohere-transcribe-2-nano': {
				baseUrl: (env.COHERE_ASR_BASE_URL?.trim() || DEFAULT_KIWY_BASE_URL).replace(/\/+$/, ''),
				model: env.COHERE_ASR_2_NANO_MODEL?.trim() || 'cohere-transcribe-2.0-nano',
			},
		},
		magpie: {
			baseUrl: (env.MAGPIE_BASE_URL?.trim() || 'http://127.0.0.1:3425/v1').replace(/\/+$/, ''),
			model: env.MAGPIE_MODEL?.trim() || 'group/workflow',
			decisionModel: env.MAGPIE_DECISION_MODEL?.trim() || DEFAULT_AUDIO_ARBITRATION_MODEL,
			apiKey: env.MAGPIE_API_KEY?.trim() || 'magpie',
		},
		aiAutomation: {
			autoAnalyzeRun: env.SPEEDO_AUTO_AI_RUN !== '0',
			autoAnalyzeGroup: env.SPEEDO_AUTO_AI_GROUP !== '0',
			maxConcurrency: clampAiConcurrency(
				env.SPEEDO_AI_CONCURRENCY ? Number.parseInt(env.SPEEDO_AI_CONCURRENCY, 10) : undefined,
				1,
			),
		},
		suiteSources: [],
	}
}

export function redactSpeedoSettings(
	settings: SpeedoAppSettings,
	env: Record<string, string | undefined> = process.env,
	magpieProvidersPath?: string,
	larkyConfigPath?: string,
): RedactedAppSettings {
	const resolvedLarky = resolveLarkyMaiCredentials(settings, env, larkyConfigPath)
	const resolvedGemini = resolveGeminiCredentials(settings, env, magpieProvidersPath)
	const resolvedSpero = resolveSperoCredentials(settings, env)
	const resolvedDashScope = resolveDashScopeCredentials(settings, env)
	return {
		azureMai: {
			baseUrl: resolvedLarky.baseUrl,
			apiKeyMasked: maskLarkyApiKey(resolvedLarky.apiKey),
			hasApiKey: Boolean(resolvedLarky.apiKey),
			keySource: resolvedLarky.source,
			fastModel: settings.azureMai.fastModel,
			mai2Model: settings.azureMai.mai2Model,
			streamingDeployment: settings.azureMai.streamingDeployment,
		},
		gemini: {
			baseUrl: resolvedGemini.baseUrl,
			flashModel: settings.gemini.flashModel,
			latestModel: settings.gemini.latestModel,
			transcribeModel: settings.gemini.transcribeModel,
			transcribeLiveModel: settings.gemini.transcribeLiveModel,
			hasApiKey: Boolean(resolvedGemini.apiKey),
			keySource: resolvedGemini.source,
		},
		spero: {
			baseUrl: resolvedSpero.baseUrl,
			model: resolvedSpero.model,
			hasApiKey: Boolean(resolvedSpero.apiKey),
			keySource: resolvedSpero.source,
		},
		dashscope: {
			baseUrl: resolvedDashScope.baseUrl,
			model: resolvedDashScope.model,
			hasApiKey: Boolean(resolvedDashScope.apiKey),
			keySource: resolvedDashScope.source,
		},
		localWhisper: { ...settings.localWhisper },
		localEngines: mergeLocalEngines(settings.localEngines),
		magpie: {
			baseUrl: settings.magpie.baseUrl,
			model: settings.magpie.model,
			decisionModel: settings.magpie.decisionModel || DEFAULT_AUDIO_ARBITRATION_MODEL,
			hasApiKey: Boolean(settings.magpie.apiKey.trim()),
		},
		aiAutomation: { ...settings.aiAutomation },
		suiteSources: settings.suiteSources.map((s) => ({ ...s })),
	}
}

function queryRosoPrimarySettingsJson(target: string, readonly = true): string | null {
	const rosoDb = readonly ? new Database(target, { readonly: true }) : new Database(target)
	try {
		const row = rosoDb
			.query<{ value_json: string }, [string]>('SELECT value_json FROM app_settings WHERE key = ?')
			.get('primary')
		return row?.value_json ?? null
	} finally {
		rosoDb.clearQueryCache()
		rosoDb.close()
	}
}

function queryRosoFromTempSnapshot(rosoDbPath: string): string | null {
	const snapDir = mkdtempSync(join(tmpdir(), 'speedo-roso-snap-'))
	try {
		const snapDbPath = join(snapDir, basename(rosoDbPath) || 'app.sqlite')
		copyFileSync(rosoDbPath, snapDbPath)
		chmodSync(snapDbPath, 0o600)
		for (const suffix of ['-wal', '-journal']) {
			const sidecar = `${rosoDbPath}${suffix}`
			if (existsSync(sidecar)) {
				const snapSidecar = `${snapDbPath}${suffix}`
				copyFileSync(sidecar, snapSidecar)
				chmodSync(snapSidecar, 0o600)
			}
		}
		// Replay WAL/journal in a private writable directory so read-only dirs still yield fresh state.
		return queryRosoPrimarySettingsJson(snapDbPath, false)
	} finally {
		rmSync(snapDir, { recursive: true, force: true })
	}
}

export class AppSettingsStore {
	private readonly db: Database
	private readonly env: Record<string, string | undefined>
	private readonly magpieProvidersPath?: string
	private readonly larkyConfigPath?: string
	private current: SpeedoAppSettings
	private version = 1

	constructor(
		dbPath: string,
		env: Record<string, string | undefined> = process.env,
		magpieProvidersPath?: string,
		larkyConfigPath?: string,
	) {
		this.db = new Database(dbPath)
		this.env = env
		this.magpieProvidersPath = magpieProvidersPath
		this.larkyConfigPath = larkyConfigPath
		this.db.run(`
			CREATE TABLE IF NOT EXISTS app_settings (
				key TEXT PRIMARY KEY,
				value_json TEXT NOT NULL,
				updated_at TEXT NOT NULL
			)
		`)

		const defaults = defaultSpeedoSettings(env)
		const row = this.db
			.query<{ value_json: string }, [string]>('SELECT value_json FROM app_settings WHERE key = ?')
			.get('primary')

		if (row) {
			const saved = JSON.parse(row.value_json) as Partial<SpeedoAppSettings>
			const savedAzure = saved.azureMai as Partial<SpeedoAppSettings['azureMai']> | undefined
			this.current = {
				azureMai: {
					baseUrl: normalizeLarkyGatewayUrl(savedAzure?.baseUrl || defaults.azureMai.baseUrl),
					apiKey: (savedAzure?.apiKey ?? defaults.azureMai.apiKey).trim(),
					fastModel: savedAzure?.fastModel?.trim() || defaults.azureMai.fastModel,
					mai2Model: savedAzure?.mai2Model?.trim() || defaults.azureMai.mai2Model,
					streamingDeployment:
						savedAzure?.streamingDeployment?.trim() || defaults.azureMai.streamingDeployment,
				},
				gemini: { ...defaults.gemini, ...saved.gemini },
				spero: { ...defaults.spero, ...saved.spero },
				dashscope: { ...defaults.dashscope, ...saved.dashscope },
				localWhisper: { ...defaults.localWhisper, ...saved.localWhisper },
				localEngines: mergeLocalEngines(defaults.localEngines, saved.localEngines),
				magpie: { ...defaults.magpie, ...saved.magpie },
				aiAutomation: mergeAiAutomation(defaults.aiAutomation, saved.aiAutomation),
				suiteSources: normalizeSuiteSources(saved.suiteSources),
			}
		} else {
			this.current = defaults
			this.persist()
		}
	}

	get(): SpeedoAppSettings {
		return structuredClone(this.current)
	}

	getVersion(): number {
		return this.version
	}

	getRedacted(): RedactedAppSettings {
		return redactSpeedoSettings(
			this.current,
			this.env,
			this.magpieProvidersPath,
			this.larkyConfigPath,
		)
	}

	update(patch: {
		azureMai?: Partial<SpeedoAppSettings['azureMai']>
		gemini?: Partial<SpeedoAppSettings['gemini']>
		spero?: Partial<SpeedoAppSettings['spero']>
		dashscope?: Partial<SpeedoAppSettings['dashscope']>
		localWhisper?: Partial<SpeedoAppSettings['localWhisper']>
		localEngines?: Record<string, Partial<LocalEngineSettings>>
		magpie?: Partial<SpeedoAppSettings['magpie']>
		aiAutomation?: Partial<AiAutomationSettings>
		suiteSources?: SuiteSourceConfig[]
	}): SpeedoAppSettings {
		const rawBaseUrl = patch.azureMai?.baseUrl
		const nextBaseUrl =
			rawBaseUrl === undefined
				? this.current.azureMai.baseUrl
				: normalizeLarkyGatewayUrl(rawBaseUrl)
		if (nextBaseUrl && !isAllowedLarkyGatewayUrl(nextBaseUrl)) {
			throw new Error(
				`Invalid Larky MAI gateway URL '${nextBaseUrl}': use https:// or loopback http:// without credentials or metadata IPs`,
			)
		}
		const rawAzureKey = patch.azureMai?.apiKey?.trim()
		const shouldKeepMaskedAzureKey =
			Boolean(rawAzureKey) && rawAzureKey === maskLarkyApiKey(this.current.azureMai.apiKey)
		const nextAzureKey =
			!rawAzureKey || shouldKeepMaskedAzureKey ? this.current.azureMai.apiKey : rawAzureKey
		const nextGeminiKey = patch.gemini?.apiKey?.trim()
		const nextSperoKey = patch.spero?.apiKey?.trim()
		const nextDashScopeKey = patch.dashscope?.apiKey?.trim()
		const nextMagpieKey = patch.magpie?.apiKey?.trim()
		this.current = {
			azureMai: {
				baseUrl: nextBaseUrl,
				apiKey: nextAzureKey,
				fastModel: patch.azureMai?.fastModel?.trim() || this.current.azureMai.fastModel,
				mai2Model: patch.azureMai?.mai2Model?.trim() || this.current.azureMai.mai2Model,
				streamingDeployment:
					patch.azureMai?.streamingDeployment?.trim() || this.current.azureMai.streamingDeployment,
			},
			gemini: {
				...this.current.gemini,
				...patch.gemini,
				baseUrl: (patch.gemini?.baseUrl?.trim() || this.current.gemini.baseUrl).replace(/\/+$/, ''),
				flashModel: patch.gemini?.flashModel?.trim() || this.current.gemini.flashModel,
				latestModel: patch.gemini?.latestModel?.trim() || this.current.gemini.latestModel,
				transcribeModel:
					patch.gemini?.transcribeModel?.trim() || this.current.gemini.transcribeModel,
				transcribeLiveModel:
					patch.gemini?.transcribeLiveModel?.trim() || this.current.gemini.transcribeLiveModel,
				apiKey: nextGeminiKey || this.current.gemini.apiKey,
			},
			spero: {
				...this.current.spero,
				...patch.spero,
				baseUrl: (patch.spero?.baseUrl?.trim() || this.current.spero.baseUrl).replace(/\/+$/, ''),
				model: patch.spero?.model?.trim() || this.current.spero.model,
				apiKey: nextSperoKey || this.current.spero.apiKey,
			},
			dashscope: {
				...this.current.dashscope,
				...patch.dashscope,
				baseUrl: (patch.dashscope?.baseUrl?.trim() || this.current.dashscope.baseUrl).replace(
					/\/+$/,
					'',
				),
				model: patch.dashscope?.model?.trim() || this.current.dashscope.model,
				apiKey: nextDashScopeKey || this.current.dashscope.apiKey,
			},
			localWhisper: {
				...this.current.localWhisper,
				...patch.localWhisper,
				baseUrl: (patch.localWhisper?.baseUrl?.trim() || this.current.localWhisper.baseUrl).replace(
					/\/+$/,
					'',
				),
				model: patch.localWhisper?.model?.trim() || this.current.localWhisper.model,
			},
			localEngines: mergeLocalEngines(this.current.localEngines, patch.localEngines),
			magpie: {
				...this.current.magpie,
				...patch.magpie,
				baseUrl: (patch.magpie?.baseUrl?.trim() || this.current.magpie.baseUrl).replace(/\/+$/, ''),
				model: patch.magpie?.model?.trim() || this.current.magpie.model,
				decisionModel:
					patch.magpie?.decisionModel?.trim() ||
					this.current.magpie.decisionModel ||
					DEFAULT_AUDIO_ARBITRATION_MODEL,
				apiKey: nextMagpieKey || this.current.magpie.apiKey,
			},
			aiAutomation: mergeAiAutomation(this.current.aiAutomation, patch.aiAutomation),
			suiteSources:
				patch.suiteSources !== undefined
					? normalizeSuiteSources(patch.suiteSources)
					: this.current.suiteSources.map((s) => ({ ...s })),
		}
		this.version++
		this.persist()
		return this.get()
	}

	addSuiteSource(rawPath: string, label?: string): SuiteSourceConfig {
		const trimmed = rawPath.trim()
		if (!trimmed) throw new Error('Suite source path is required')
		const resolved = resolve(expandHomePath(trimmed))
		const existing = this.current.suiteSources.find((s) => s.path === resolved)
		if (existing) {
			if (!existing.enabled || (label?.trim() && label.trim() !== existing.label)) {
				this.updateSuiteSource(existing.id, {
					enabled: true,
					...(label?.trim() ? { label: label.trim() } : {}),
				})
				const refreshed = this.current.suiteSources.find((s) => s.id === existing.id)
				if (refreshed) return { ...refreshed }
			}
			return { ...existing }
		}
		const entry: SuiteSourceConfig = {
			id: `src_${randomBytes(4).toString('hex')}`,
			path: resolved,
			label: label?.trim() || basename(resolved) || resolved,
			enabled: true,
			addedAt: new Date().toISOString(),
		}
		this.update({ suiteSources: [...this.current.suiteSources, entry] })
		return { ...entry }
	}

	updateSuiteSource(
		id: string,
		patch: { enabled?: boolean; label?: string },
	): SuiteSourceConfig | null {
		const idx = this.current.suiteSources.findIndex((s) => s.id === id)
		if (idx < 0) return null
		const next = this.current.suiteSources.map((s, i) =>
			i === idx
				? {
						...s,
						enabled: typeof patch.enabled === 'boolean' ? patch.enabled : s.enabled,
						label: patch.label?.trim() ? patch.label.trim() : s.label,
					}
				: s,
		)
		this.update({ suiteSources: next })
		const updated = this.current.suiteSources.find((s) => s.id === id)
		return updated ? { ...updated } : null
	}

	removeSuiteSource(idOrPath: string): boolean {
		const trimmed = idOrPath.trim()
		const resolved = trimmed ? resolve(expandHomePath(trimmed)) : ''
		const next = this.current.suiteSources.filter((s) => s.id !== trimmed && s.path !== resolved)
		if (next.length === this.current.suiteSources.length) return false
		this.update({ suiteSources: next })
		return true
	}

	syncAzureMaiFromRoso(rosoDbPath = join(homedir(), '.roso', 'app.sqlite')): boolean {
		if (!existsSync(rosoDbPath)) return false
		let rawJson: string | null
		try {
			rawJson = queryRosoPrimarySettingsJson(rosoDbPath)
		} catch {
			try {
				rawJson = queryRosoFromTempSnapshot(rosoDbPath)
			} catch {
				return false
			}
		}
		if (!rawJson) return false
		let parsed: {
			stt?: {
				maiBaseUrl?: string
				maiApiKey?: string
				fastModel?: string
				maiFastModel?: string
				streamingDeployment?: string
				maiStreamingDeployment?: string
			}
			llm?: {
				baseUrl?: string
				model?: string
			}
		}
		try {
			parsed = JSON.parse(rawJson) as typeof parsed
		} catch {
			return false
		}
		const stt = parsed.stt
		const nextBaseUrl = normalizeLarkyGatewayUrl(stt?.maiBaseUrl ?? '')
		if (!nextBaseUrl || !isAllowedLarkyGatewayUrl(nextBaseUrl)) return false
		this.update({
			azureMai: {
				baseUrl: nextBaseUrl,
				...(stt?.maiApiKey?.trim() ? { apiKey: stt.maiApiKey.trim() } : {}),
				fastModel:
					stt?.fastModel?.trim() || stt?.maiFastModel?.trim() || this.current.azureMai.fastModel,
				streamingDeployment:
					stt?.streamingDeployment?.trim() ||
					stt?.maiStreamingDeployment?.trim() ||
					this.current.azureMai.streamingDeployment,
			},
			...(parsed.llm?.baseUrl
				? {
						magpie: {
							baseUrl: parsed.llm.baseUrl,
							model: parsed.llm.model || this.current.magpie.model,
						},
					}
				: {}),
		})
		return true
	}

	listUmerPresets(): UmerWeightConfig[] {
		const custom = this.listCustomUmerPresets()
		return [...UMER_WEIGHT_PRESETS, ...custom]
	}

	listCustomUmerPresets(): UmerWeightConfig[] {
		const row = this.db
			.query<{ value_json: string }, []>(
				"SELECT value_json FROM app_settings WHERE key = 'umer_presets'",
			)
			.get()
		if (!row) return []
		try {
			const parsed = JSON.parse(row.value_json) as UmerWeightConfig[]
			return Array.isArray(parsed) ? parsed : []
		} catch {
			return []
		}
	}

	upsertCustomUmerPreset(input: UmerWeightConfig): UmerWeightConfig[] {
		const id = input.id.trim().startsWith('custom:')
			? input.id.trim()
			: `custom:${input.id.trim() || randomBytes(4).toString('hex')}`
		const cleanWeights: Record<string, number> = {}
		let sum = 0
		for (const [k, v] of Object.entries(input.weights)) {
			if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
				cleanWeights[k] = Number(v.toFixed(4))
				sum += v
			}
		}
		if (sum <= 0) {
			throw new Error('UMER preset weights must sum to a positive number')
		}
		const clean: UmerWeightConfig = {
			id,
			label: (input.label || id).trim().slice(0, 64),
			weights: cleanWeights,
			audioArbMode: input.audioArbMode === 'text_only' ? 'text_only' : 'prefer_available',
			missingPolicy: input.missingPolicy === 'provisional' ? 'provisional' : 'strict',
		}
		const existing = this.listCustomUmerPresets().filter((p) => p.id !== id)
		const next = [...existing, clean]
		this.db
			.query(
				`INSERT INTO app_settings (key, value_json, updated_at)
				 VALUES ('umer_presets', ?, ?)
				 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
			)
			.run(JSON.stringify(next), new Date().toISOString())
		return this.listUmerPresets()
	}

	deleteCustomUmerPreset(id: string): UmerWeightConfig[] {
		const next = this.listCustomUmerPresets().filter((p) => p.id !== id)
		this.db
			.query(
				`INSERT INTO app_settings (key, value_json, updated_at)
				 VALUES ('umer_presets', ?, ?)
				 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
			)
			.run(JSON.stringify(next), new Date().toISOString())
		return this.listUmerPresets()
	}

	close(): void {
		this.db.close()
	}

	private persist(): void {
		this.db
			.query(
				`INSERT INTO app_settings (key, value_json, updated_at)
				 VALUES ('primary', ?, ?)
				 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
			)
			.run(JSON.stringify(this.current), new Date().toISOString())
	}
}
