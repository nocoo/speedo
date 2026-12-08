import { Database } from 'bun:sqlite'
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { SpeedoAppSettings } from '@speedo/shared'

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
			}
		} else {
			this.current = defaults
			this.persist()
		}
	}

	get(): SpeedoAppSettings {
		return structuredClone(this.current)
	}

	update(patch: {
		azureMai?: Partial<SpeedoAppSettings['azureMai']>
		localWhisper?: Partial<SpeedoAppSettings['localWhisper']>
	}): SpeedoAppSettings {
		this.current = {
			azureMai: {
				...this.current.azureMai,
				...patch.azureMai,
				host:
					patch.azureMai?.host !== undefined
						? patch.azureMai.host.trim()
						: this.current.azureMai.host,
				tenantId:
					patch.azureMai?.tenantId !== undefined
						? patch.azureMai.tenantId.trim()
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
