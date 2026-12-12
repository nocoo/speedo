export interface FetchRetryOptions {
	signal?: AbortSignal
	maxAttempts?: number
	baseDelayMs?: number
	maxDelayMs?: number
	onAuthExpired?: () => void
	sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>
	randomFn?: () => number
}

export function isRetryableHttpStatus(status: number): boolean {
	return status === 429 || status === 502 || status === 503 || status === 504
}

export function parseRetryAfterMs(header: string | null, nowMs = Date.now()): number | null {
	if (!header) return null
	const trimmed = header.trim()
	if (!trimmed) return null
	const seconds = Number(trimmed)
	if (Number.isFinite(seconds) && seconds >= 0) {
		return Math.round(seconds * 1000)
	}
	const dateMs = Date.parse(trimmed)
	if (Number.isFinite(dateMs)) {
		return Math.max(0, dateMs - nowMs)
	}
	return null
}

export function isAbortError(err: unknown, signal?: AbortSignal): boolean {
	if (signal?.aborted) return true
	if (err instanceof DOMException && err.name === 'AbortError') return true
	if (err instanceof Error && err.name === 'AbortError') return true
	return false
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) {
		return Promise.reject(new DOMException('Aborted', 'AbortError'))
	}
	if (ms <= 0) return Promise.resolve()
	return new Promise<void>((resolve, reject) => {
		const onAbort = () => {
			clearTimeout(timer)
			reject(new DOMException('Aborted', 'AbortError'))
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener('abort', onAbort)
			resolve()
		}, ms)
		signal?.addEventListener('abort', onAbort, { once: true })
	})
}

export async function fetchWithRetry(
	doFetch: (attempt: number) => Promise<Response>,
	options: FetchRetryOptions = {},
): Promise<Response> {
	const maxAttempts = Math.max(1, options.maxAttempts ?? 5)
	const baseDelayMs = Math.max(1, options.baseDelayMs ?? 800)
	const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 20_000)
	const sleepFn = options.sleepFn ?? sleepWithAbort
	const randomFn = options.randomFn ?? Math.random
	let authRetried = false

	for (let attempt = 1; ; attempt++) {
		try {
			const res = await doFetch(attempt)
			if (res.status === 401 && options.onAuthExpired && !authRetried) {
				authRetried = true
				try {
					await res.text()
				} catch {
					// Ignore body drain errors on 401 before refreshing auth
				}
				options.onAuthExpired()
				continue
			}
			if (isRetryableHttpStatus(res.status) && attempt < maxAttempts) {
				const retryAfter = parseRetryAfterMs(res.headers.get('retry-after'))
				try {
					await res.text()
				} catch {
					// Ignore body drain errors before retry backoff
				}
				const expDelay = baseDelayMs * 2 ** (attempt - 1)
				const jittered = Math.round(expDelay * (0.75 + 0.5 * randomFn()))
				const waitMs = Math.min(maxDelayMs, retryAfter !== null ? retryAfter : jittered)
				await sleepFn(waitMs, options.signal)
				continue
			}
			return res
		} catch (err) {
			if (isAbortError(err, options.signal) || attempt >= maxAttempts) {
				throw err
			}
			const expDelay = baseDelayMs * 2 ** (attempt - 1)
			const waitMs = Math.min(maxDelayMs, Math.round(expDelay * (0.75 + 0.5 * randomFn())))
			await sleepFn(waitMs, options.signal)
		}
	}
}
