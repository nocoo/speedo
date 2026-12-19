import { existsSync, statSync } from 'node:fs'

import type { RunStreamSseEvent } from '@speedo/shared'

import type { LoadedDatasetBundle } from '../dataset/loader.ts'
import type { AppSettingsStore } from '../db/app-settings.ts'
import type { EvalDatabase } from '../db/eval-db.ts'
import type { AiEvalQueue } from '../judge/ai-queue.ts'

export interface SpeedoRouteContext {
	evalDb: EvalDatabase
	settingsStore: AppSettingsStore
	aiQueue: AiEvalQueue
	runsRoot: string
	playgroundRoot: string
	evaluationsRoot: string
	mockEnabled: boolean
	getBundle: (datasetId: string) => LoadedDatasetBundle
	broadcast: (event: RunStreamSseEvent) => void
}

export function isSafeSegment(value: string): boolean {
	return /^[A-Za-z0-9._-]+$/.test(value) && !value.includes('..')
}

export interface CachedJsonPayload {
	json: string
	gzip: Uint8Array<ArrayBuffer> | null
}

const GZIP_MIN_BYTES = 2048

export function acceptsGzip(req?: Request): boolean {
	if (!req) return false
	const enc = req.headers.get('accept-encoding')
	return Boolean(enc && /\bgzip\b/i.test(enc))
}

export function buildCachedJsonPayload(data: unknown): CachedJsonPayload {
	const json = JSON.stringify(data)
	const gzip =
		json.length >= GZIP_MIN_BYTES
			? (Bun.gzipSync(Buffer.from(json)) as Uint8Array<ArrayBuffer>)
			: null
	return { json, gzip }
}

export function cachedJsonResponse(
	payload: CachedJsonPayload,
	req?: Request,
	status = 200,
): Response {
	if (payload.gzip && acceptsGzip(req)) {
		return new Response(payload.gzip, {
			status,
			headers: {
				'Content-Type': 'application/json; charset=utf-8',
				'Content-Encoding': 'gzip',
				Vary: 'Accept-Encoding',
				'Cache-Control': 'no-store',
			},
		})
	}
	return new Response(payload.json, {
		status,
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'no-store',
		},
	})
}

export function jsonResponse(data: unknown, status = 200, req?: Request): Response {
	const json = JSON.stringify(data)
	if (json.length >= GZIP_MIN_BYTES && acceptsGzip(req)) {
		return new Response(Bun.gzipSync(Buffer.from(json)), {
			status,
			headers: {
				'Content-Type': 'application/json; charset=utf-8',
				'Content-Encoding': 'gzip',
				Vary: 'Accept-Encoding',
				'Cache-Control': 'no-store',
			},
		})
	}
	return new Response(json, {
		status,
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'no-store',
		},
	})
}

export function errorResponse(message: string, status = 400): Response {
	return jsonResponse({ error: message }, status)
}

export async function readOptionalJson<T extends Record<string, unknown>>(
	req: Request,
): Promise<T> {
	try {
		return (await req.json()) as T
	} catch {
		return {} as T
	}
}

export function serveWavWithRange(req: Request, audioPath: string): Response {
	if (!existsSync(audioPath)) {
		return errorResponse('Audio file not found', 404)
	}
	const stats = statSync(audioPath)
	const total = stats.size
	const rangeHeader = req.headers.get('range')

	const baseHeaders: Record<string, string> = {
		'Content-Type': 'audio/wav',
		'Accept-Ranges': 'bytes',
		'Cache-Control': 'public, max-age=3600',
	}

	if (!rangeHeader) {
		return new Response(req.method === 'HEAD' ? null : Bun.file(audioPath), {
			status: 200,
			headers: {
				...baseHeaders,
				'Content-Length': String(total),
			},
		})
	}

	const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
	if (!match) {
		return new Response(null, {
			status: 416,
			headers: { 'Content-Range': `bytes */${total}` },
		})
	}

	const rawStart = match[1] ?? ''
	const rawEnd = match[2] ?? ''
	let start: number
	let end: number

	if (rawStart === '' && rawEnd !== '') {
		const suffixLen = Number.parseInt(rawEnd, 10)
		if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
			return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } })
		}
		start = Math.max(0, total - suffixLen)
		end = total - 1
	} else if (rawStart !== '') {
		start = Number.parseInt(rawStart, 10)
		end = rawEnd !== '' ? Number.parseInt(rawEnd, 10) : total - 1
	} else {
		return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } })
	}

	if (
		!Number.isFinite(start) ||
		!Number.isFinite(end) ||
		start < 0 ||
		end >= total ||
		start > end
	) {
		return new Response(null, {
			status: 416,
			headers: { 'Content-Range': `bytes */${total}` },
		})
	}

	const chunkLength = end - start + 1
	return new Response(req.method === 'HEAD' ? null : Bun.file(audioPath).slice(start, end + 1), {
		status: 206,
		headers: {
			...baseHeaders,
			'Content-Range': `bytes ${start}-${end}/${total}`,
			'Content-Length': String(chunkLength),
		},
	})
}
