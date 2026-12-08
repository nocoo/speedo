import { Database } from 'bun:sqlite'
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { RedactedAppSettings, SpeedoAppSettings } from '@speedo/shared'

export function defaultSpeedoSettings(
	env: Record<string, string | undefined> = process.env,
): SpeedoAppSettings {
	return {
		azureMai: {
			host: env.AZURE_MAI_HOST?.trim() || '',
			tenantId: env.AZURE_TENANT_ID?.trim() || '',
			fastModel: env.AZURE_MAI_FAST_MODEL?.trim() || 'MAI-Transcribe-2.5',
			streamingDeployment:
				env.AZURE_MAI_STREAMING_DEPLOYMENT?.trim() || 'mai-transcribe-2-streaming',
		},
		localWhisper: {
			baseUrl: (env.LOCAL_WHISPER_BASE_URL?.trim() || 'http://127.0.0.1:18080/v1').replace(
				/\/+$/,
				'',
			),
			model: env.LOCAL_WHISPER_MODEL?.trim() || 'whisper-large-v3-turbo',
		},
		magpie: {
			baseUrl: (env.MAGPIE_BASE_URL?.trim() || 'http://127.0.0.1:3425/v1').replace(/\/+$/, ''),
			model: env.MAGPIE_MODEL?.trim() || 'group/workflow',
			apiKey: env.MAGPIE_API_KEY?.trim() || 'magpie',
		},
	}
}

export function maskTenantId(tenantId: string): string {
	const trimmed = tenantId.trim()
	if (!trimmed) return ''
	if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}****`
	return `${trimmed.slice(0, 8)}-****-****-${trimmed.slice(-4)}`
}

export function redactSpeedoSettings(settings: SpeedoAppSettings): RedactedAppSettings {
	return {
		azureMai: {
			host: settings.azureMai.host,
			tenantIdMasked: maskTenantId(settings.azureMai.tenantId),
			hasTenantId: Boolean(settings.azureMai.tenantId.trim()),
			fastModel: settings.azureMai.fastModel,
			streamingDeployment: settings.azureMai.streamingDeployment,
		},
		localWhisper: { ...settings.localWhisper },
		magpie: {
			baseUrl: settings.magpie.baseUrl,
			model: settings.magpie.model,
			hasApiKey: Boolean(settings.magpie.apiKey.trim()),
		},
	}
}

export class AppSettingsStore {
	readonly dbPath: string
	private readonly db: Database
	private current: SpeedoAppSettings

	constructor(dbPath: string, env: Record<string, string | undefined> = process.env) {
		this.dbPath = resolve(dbPath)
		mkdirSync(dirname(this.dbPath), { recursive: true })
		this.db = new Database(this.dbPath)
		try {
			chmodSync(this.dbPath, 0o600)
		} catch {
			// Ignore chmod errors on non-POSIX temp mounts
		}

		this.db.run(`
			CREATE TABLE IF NOT EXISTS app_settings (
				key TEXT PRIMARY KEY,
				value_json TEXT NOT NULL,
				updated_at TEXT NOT NULL
			);
		`)

		const defaults = defaultSpeedoSettings(env)
		const row = this.db
			.query<{ value_json: string }, [string]>('SELECT value_json FROM app_settings WHERE key = ?')
			.get('primary')

		if (row) {
			const saved = JSON.parse(row.value_json) as Partial<SpeedoAppSettings>
			this.current = {
				azureMai: { ...defaults.azureMai, ...saved.azureMai },
				localWhisper: { ...defaults.localWhisper, ...saved.localWhisper },
				magpie: { ...defaults.magpie, ...saved.magpie },
			}
		} else {
			this.current = defaults
			this.persist()
		}
	}

	get(): SpeedoAppSettings {
		return structuredClone(this.current)
	}

	getRedacted(): RedactedAppSettings {
		return redactSpeedoSettings(this.current)
	}

	update(patch: {
		azureMai?: Partial<SpeedoAppSettings['azureMai']>
		localWhisper?: Partial<SpeedoAppSettings['localWhisper']>
		magpie?: Partial<SpeedoAppSettings['magpie']>
	}): SpeedoAppSettings {
		const rawTenantPatch = patch.azureMai?.tenantId
		const shouldKeepMaskedTenant =
			rawTenantPatch !== undefined &&
			rawTenantPatch.trim() === maskTenantId(this.current.azureMai.tenantId)
		this.current = {
			azureMai: {
				...this.current.azureMai,
				...patch.azureMai,
				host:
					patch.azureMai?.host !== undefined
						? patch.azureMai.host.trim()
						: this.current.azureMai.host,
				tenantId:
					rawTenantPatch !== undefined && !shouldKeepMaskedTenant
						? rawTenantPatch.trim()
						: this.current.azureMai.tenantId,
			},
			localWhisper: {
				...this.current.localWhisper,
				...patch.localWhisper,
				baseUrl: (patch.localWhisper?.baseUrl?.trim() || this.current.localWhisper.baseUrl).replace(
					/\/+$/,
					'',
				),
			},
			magpie: {
				...this.current.magpie,
				...patch.magpie,
				baseUrl: (patch.magpie?.baseUrl?.trim() || this.current.magpie.baseUrl).replace(/\/+$/, ''),
				model: patch.magpie?.model?.trim() || this.current.magpie.model,
				apiKey:
					patch.magpie?.apiKey !== undefined && patch.magpie.apiKey.trim() !== ''
						? patch.magpie.apiKey.trim()
						: this.current.magpie.apiKey,
			},
		}
		this.persist()
		return this.get()
	}

	syncAzureMaiFromRoso(rosoDbPath = join(homedir(), '.roso', 'app.sqlite')): boolean {
		if (!existsSync(rosoDbPath)) return false
		const rosoDb = new Database(rosoDbPath, { readonly: true })
		try {
			const row = rosoDb
				.query<{ value_json: string }, [string]>(
					'SELECT value_json FROM app_settings WHERE key = ?',
				)
				.get('primary')
			if (!row) return false
			const parsed = JSON.parse(row.value_json) as {
				stt?: {
					maiHost?: string
					azureTenantId?: string
					fastModel?: string
					streamingDeployment?: string
				}
				llm?: {
					baseUrl?: string
					model?: string
				}
			}
			const stt = parsed.stt
			if (!stt?.maiHost) return false
			this.update({
				azureMai: {
					host: stt.maiHost,
					tenantId: stt.azureTenantId ?? this.current.azureMai.tenantId,
					fastModel: stt.fastModel || this.current.azureMai.fastModel,
					streamingDeployment: stt.streamingDeployment || this.current.azureMai.streamingDeployment,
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
		} finally {
			rosoDb.close()
		}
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
