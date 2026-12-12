export const AZURE_AI_SCOPE = 'https://ai.azure.com/.default'

const ALLOWED_AZURE_SUFFIXES = [
	'.services.ai.azure.com',
	'.openai.azure.com',
	'.cognitiveservices.azure.com',
]

export function isAllowedAzureAiHost(host: string): boolean {
	const cleaned = host.trim().toLowerCase().replace(/\.$/, '')
	if (!cleaned || cleaned.includes('/') || cleaned.includes(':')) return false
	return ALLOWED_AZURE_SUFFIXES.some((suffix) => cleaned.endsWith(suffix))
}

export type FetchAzTokenFn = (
	tenantId: string,
	scope: string,
) => Promise<{ accessToken: string; expiresAtMs?: number }>

export class AzCliTokenProvider {
	private cachedToken = ''
	private expiresAtMs = 0
	private inflight: Promise<string> | null = null
	private readonly tenantId: string
	private readonly customFetch?: FetchAzTokenFn

	constructor(tenantId: string, customFetch?: FetchAzTokenFn) {
		this.tenantId = tenantId.trim()
		this.customFetch = customFetch
	}

	invalidate(): void {
		this.cachedToken = ''
		this.expiresAtMs = 0
	}

	async getToken(scope = AZURE_AI_SCOPE): Promise<string> {
		if (this.cachedToken && Date.now() + 120_000 < this.expiresAtMs) {
			return this.cachedToken
		}
		if (this.inflight) {
			return this.inflight
		}
		this.inflight = this.acquireFreshToken(scope).finally(() => {
			this.inflight = null
		})
		return this.inflight
	}

	private async acquireFreshToken(scope: string): Promise<string> {
		if (this.customFetch) {
			const res = await this.customFetch(this.tenantId, scope)
			this.cachedToken = res.accessToken.trim()
			this.expiresAtMs = res.expiresAtMs ?? Date.now() + 15 * 60_000
			return this.cachedToken
		}

		const args = ['az', 'account', 'get-access-token', '--scope', scope, '--output', 'json']
		if (this.tenantId) {
			args.push('--tenant', this.tenantId)
		}

		const proc = Bun.spawn(args, {
			stdout: 'pipe',
			stderr: 'pipe',
		})
		const [stdoutText, stderrText, exitCode] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		])

		if (exitCode !== 0) {
			throw new Error(
				`az account get-access-token failed (exit ${exitCode}): ${stderrText.trim().slice(0, 240)}`,
			)
		}

		const parsed = JSON.parse(stdoutText) as { accessToken?: string; expiresOn?: string }
		if (!parsed.accessToken?.trim()) {
			throw new Error('az account get-access-token returned an empty accessToken')
		}
		this.cachedToken = parsed.accessToken.trim()
		const parsedExpiry = parsed.expiresOn ? new Date(parsed.expiresOn).getTime() : Number.NaN
		this.expiresAtMs = Number.isFinite(parsedExpiry) ? parsedExpiry : Date.now() + 30 * 60_000
		return this.cachedToken
	}
}
