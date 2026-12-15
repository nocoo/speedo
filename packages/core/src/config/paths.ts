import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

export function expandHomePath(rawPath: string, homeDir = homedir()): string {
	const trimmed = rawPath.trim()
	if (trimmed === '~') return homeDir
	if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
		return join(homeDir, trimmed.slice(2))
	}
	return trimmed
}

export function resolveSpeedoHome(
	env: Record<string, string | undefined> = process.env,
	explicitDataDir?: string,
	homeDir = homedir(),
): string {
	const explicit = explicitDataDir?.trim()
	if (explicit) return resolve(expandHomePath(explicit, homeDir))
	const envDir = env.SPEEDO_DATA_DIR?.trim() || env.SPEEDO_HOME?.trim()
	if (envDir) return resolve(expandHomePath(envDir, homeDir))
	return join(homeDir, '.speedo')
}

export function resolveBuiltinSuitesDir(
	env: Record<string, string | undefined> = process.env,
	explicitDir?: string | null,
	homeDir = homedir(),
): string | null {
	if (explicitDir === null) return null
	if (explicitDir !== undefined) {
		const trimmed = explicitDir.trim()
		return trimmed ? resolve(expandHomePath(trimmed, homeDir)) : null
	}
	if (env.SPEEDO_BUILTIN_SUITES_DIR !== undefined) {
		const trimmed = env.SPEEDO_BUILTIN_SUITES_DIR.trim()
		return trimmed ? resolve(expandHomePath(trimmed, homeDir)) : null
	}
	const repoRoot = resolve(import.meta.dir, '../../../..')
	const candidate = join(repoRoot, 'suites')
	return existsSync(candidate) ? candidate : null
}

export function parseEnvSuitePaths(
	env: Record<string, string | undefined> = process.env,
	homeDir = homedir(),
): string[] {
	const raw = env.SPEEDO_SUITE_PATHS?.trim()
	if (!raw) return []
	return raw
		.split(delimiter)
		.map((entry) => entry.trim())
		.filter(Boolean)
		.map((entry) => resolve(expandHomePath(entry, homeDir)))
}

export function resolveRunTraceDir(
	storedTraceDir: string,
	runsRoot: string,
	runId: string,
): string {
	const resolvedStored = resolve(storedTraceDir)
	if (existsSync(resolvedStored)) return resolvedStored
	const fallback = join(resolve(runsRoot), runId, 'traces')
	return existsSync(fallback) ? fallback : resolvedStored
}

export function resolveBuiltinTtsSuitesDir(
	env: Record<string, string | undefined> = process.env,
	explicitDir?: string | null,
	homeDir = homedir(),
): string | null {
	if (explicitDir === null) return null
	if (explicitDir !== undefined) {
		const trimmed = explicitDir.trim()
		return trimmed ? resolve(expandHomePath(trimmed, homeDir)) : null
	}
	if (env.SPEEDO_BUILTIN_TTS_SUITES_DIR !== undefined) {
		const trimmed = env.SPEEDO_BUILTIN_TTS_SUITES_DIR.trim()
		return trimmed ? resolve(expandHomePath(trimmed, homeDir)) : null
	}
	const repoRoot = resolve(import.meta.dir, '../../../..')
	const candidate = join(repoRoot, 'tts-suites')
	return existsSync(candidate) ? candidate : null
}

export function parseEnvTtsSuitePaths(
	env: Record<string, string | undefined> = process.env,
	homeDir = homedir(),
): string[] {
	const raw = env.SPEEDO_TTS_SUITE_PATHS?.trim()
	if (!raw) return []
	return raw
		.split(delimiter)
		.map((entry) => entry.trim())
		.filter(Boolean)
		.map((entry) => resolve(expandHomePath(entry, homeDir)))
}

export function resolveTtsRunArtifactDir(
	storedArtifactDir: string,
	ttsRunsRoot: string,
	runId: string,
): string {
	const resolvedStored = resolve(storedArtifactDir)
	if (existsSync(resolvedStored)) return resolvedStored
	const fallback = join(resolve(ttsRunsRoot), runId)
	return existsSync(fallback) ? fallback : resolvedStored
}
