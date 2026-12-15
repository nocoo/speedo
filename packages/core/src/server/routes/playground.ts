import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
	EvalInvokeConfig,
	ManifestSample,
	PlaygroundSessionRecord,
	PlaygroundTargetResult,
	PlaygroundTargetSpec,
	StreamTraceRecord,
} from '@speedo/shared'
import { resolveProviderAdapter } from '../../adapters/registry.ts'
import { normalizeAnyPcmWavTo16kMono, parseRiffPcm16MonoWav } from '../../audio/wav.ts'
import { scoreAdhocSampleText } from '../../scoring/engine.ts'
import { normalizeSpoken, tokenizeMerUnits } from '../../scoring/normalizer.ts'
import { computeNormalizedErasure } from '../../scoring/stream-analyzer.ts'
import { type SpeedoRouteContext, errorResponse, jsonResponse } from '../http-helpers.ts'

function makePlaygroundErrorOutput(params: {
	providerId: string
	displayName: string
	mode: 'batch' | 'streaming'
	wallElapsedMs: number
	errorMessage: string
	streamRecords?: StreamTraceRecord[]
}): PlaygroundTargetResult {
	return {
		providerId: params.providerId,
		displayName: params.displayName,
		mode: params.mode,
		callStatus: 'error',
		wallElapsedMs: params.wallElapsedMs,
		ttftMs: null,
		neCount: null,
		text: '',
		hypNormalized: '',
		normErrorRate: null,
		fmtErrorRate: null,
		normAlignment: [],
		fmtAlignment: [],
		streamRecords: params.streamRecords ?? [],
		errorMessage: params.errorMessage,
	}
}

export async function handlePlaygroundRoute(
	req: Request,
	pathname: string,
	ctx: SpeedoRouteContext,
): Promise<Response | null> {
	if (req.method === 'GET' && pathname === '/api/stt/playground') {
		return jsonResponse({ sessions: ctx.evalDb.listPlaygroundSessions(50) })
	}

	if (req.method !== 'POST' || pathname !== '/api/stt/playground/run') {
		return null
	}

	let sourceKind: PlaygroundSessionRecord['sourceKind'] = 'dataset_sample'
	let datasetId: string | null = null
	let sampleId: string | null = null
	let title = 'Live Playground Session'
	let targets: PlaygroundTargetSpec[] = []
	let hotwords: string[] = []
	let uploadedWav: Uint8Array | null = null

	const ctype = req.headers.get('content-type') ?? ''
	if (ctype.includes('multipart/form-data')) {
		const form = await req.formData()
		sourceKind = String(
			form.get('sourceKind') ?? 'upload_wav',
		) as PlaygroundSessionRecord['sourceKind']
		datasetId = form.get('datasetId') ? String(form.get('datasetId')) : null
		sampleId = form.get('sampleId') ? String(form.get('sampleId')) : null
		title = String(form.get('title') ?? '').trim() || 'Live Playground Session'
		targets = JSON.parse(String(form.get('targets') ?? '[]')) as PlaygroundTargetSpec[]
		const hwRaw = String(form.get('hotwords') ?? '').trim()
		hotwords = hwRaw
			? hwRaw
					.split(',')
					.map((h) => h.trim())
					.filter(Boolean)
			: []
		const audioFile = form.get('audio')
		if (audioFile instanceof Blob) {
			uploadedWav = new Uint8Array(await audioFile.arrayBuffer())
		}
	} else {
		const body = (await req.json()) as {
			sourceKind?: PlaygroundSessionRecord['sourceKind']
			datasetId?: string
			sampleId?: string
			title?: string
			targets: PlaygroundTargetSpec[]
			hotwords?: string[]
		}
		sourceKind = body.sourceKind ?? 'dataset_sample'
		datasetId = body.datasetId ?? null
		sampleId = body.sampleId ?? null
		title = body.title?.trim() || 'Live Playground Session'
		targets = body.targets ?? []
		hotwords = body.hotwords ?? []
	}

	if (targets.length === 0) {
		return errorResponse('Select at least one provider target', 400)
	}

	const sessionId = `play_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}_${randomBytes(3).toString('hex')}`
	const sessionDir = join(ctx.playgroundRoot, sessionId)
	mkdirSync(sessionDir, { recursive: true })

	let wavBytes: Uint8Array
	let parsedWav: ReturnType<typeof parseRiffPcm16MonoWav>
	let referenceSample: ManifestSample | null = null

	if (sourceKind === 'dataset_sample' && datasetId && sampleId) {
		const bundle = ctx.getBundle(datasetId)
		const found = bundle.samples.find((s) => s.sampleId === sampleId)
		if (!found) return errorResponse('Dataset sample not found', 404)
		referenceSample = found
		const rawAudio = new Uint8Array(readFileSync(join(bundle.datasetDir, found.audio.relativePath)))
		wavBytes = rawAudio
		parsedWav = parseRiffPcm16MonoWav(rawAudio)
		if (title === 'Live Playground Session') {
			title = `${found.sampleId} (${found.groundTruth.language})`
		}
	} else if (uploadedWav) {
		const normalized = normalizeAnyPcmWavTo16kMono(uploadedWav)
		wavBytes = normalized.wavBuffer
		parsedWav = normalized.parsed
	} else {
		return errorResponse('Missing audio input or dataset sample', 400)
	}

	const audioFilePath = join(sessionDir, 'audio.wav')
	writeFileSync(audioFilePath, wavBytes)

	const settings = ctx.settingsStore.get()
	const outputs: PlaygroundTargetResult[] = []

	for (const target of targets) {
		const adapter = resolveProviderAdapter(target.providerId, settings, {
			mockEnabled: ctx.mockEnabled,
		})
		const invokeConfig: EvalInvokeConfig = {
			chunkMs: 100,
			...(hotwords.length > 0 ? { hotwords } : {}),
		}

		if (target.mode === 'batch') {
			if (!adapter.capabilities.supportsBatch || !adapter.transcribeBatch) {
				outputs.push(
					makePlaygroundErrorOutput({
						providerId: adapter.providerId,
						displayName: adapter.displayName,
						mode: 'batch',
						wallElapsedMs: 0,
						errorMessage: `Provider '${adapter.providerId}' does not support batch mode`,
					}),
				)
				continue
			}
			const t0 = performance.now()
			try {
				const out = await adapter.transcribeBatch(
					wavBytes,
					{
						sampleId: referenceSample?.sampleId ?? sessionId,
						durationMs: parsedWav.durationMs,
						sampleRate: parsedWav.sampleRate,
					},
					invokeConfig,
					AbortSignal.timeout(90_000),
				)
				const elapsed = Number((performance.now() - t0).toFixed(1))
				const score = referenceSample
					? scoreAdhocSampleText({
							runId: sessionId,
							sample: referenceSample,
							rawText: out.text,
							wallElapsedMs: elapsed,
							engineDecodeMs: out.engineReportedDecodeMs,
						})
					: null
				outputs.push({
					providerId: adapter.providerId,
					displayName: adapter.displayName,
					mode: 'batch',
					callStatus: out.text.trim() ? 'ok' : 'empty',
					wallElapsedMs: elapsed,
					ttftMs: null,
					neCount: null,
					text: out.text,
					hypNormalized: score?.hypNormalized ?? out.text,
					normErrorRate: score?.normErrorRate ?? null,
					fmtErrorRate: score?.fmtErrorRate ?? null,
					normAlignment: score?.normAlignment ?? [],
					fmtAlignment: score?.fmtAlignment ?? [],
					streamRecords: [],
				})
			} catch (err) {
				outputs.push(
					makePlaygroundErrorOutput({
						providerId: adapter.providerId,
						displayName: adapter.displayName,
						mode: 'batch',
						wallElapsedMs: Number((performance.now() - t0).toFixed(1)),
						errorMessage: err instanceof Error ? err.message : String(err),
					}),
				)
			}
		} else {
			if (!adapter.capabilities.supportsStreaming || !adapter.openStreamSession) {
				outputs.push(
					makePlaygroundErrorOutput({
						providerId: adapter.providerId,
						displayName: adapter.displayName,
						mode: 'streaming',
						wallElapsedMs: 0,
						errorMessage: `Provider '${adapter.providerId}' does not support streaming mode`,
					}),
				)
				continue
			}
			const tStart = performance.now()
			const streamRecords: StreamTraceRecord[] = []
			try {
				const chunkMs = 100
				const session = await adapter.openStreamSession(
					{
						sampleId: referenceSample?.sampleId ?? sessionId,
						durationMs: parsedWav.durationMs,
						sampleRate: parsedWav.sampleRate,
					},
					invokeConfig,
					AbortSignal.timeout(90_000),
				)
				const t0 = performance.now()
				streamRecords.push({
					kind: 'session_open',
					sampleId: referenceSample?.sampleId ?? sessionId,
					t0MonoMs: Number(t0.toFixed(3)),
					sampleRate: parsedWav.sampleRate,
					chunkMs,
				})
				let recvSeq = 0
				let latestText = ''
				let firstPartialOffset: number | null = null
				const recvDone = (async () => {
					for await (const ev of session.events()) {
						recvSeq++
						const offset = Number((ev.receivedAtMonoMs - t0).toFixed(3))
						if (firstPartialOffset === null && ev.cumulativeText.trim()) {
							firstPartialOffset = offset
						}
						latestText = ev.cumulativeText
						streamRecords.push({
							kind: 'event_recv',
							seq: recvSeq,
							recvOffsetMs: offset,
							eventType: ev.type,
							isFinal: ev.isFinal,
							...(ev.segmentId ? { segmentId: ev.segmentId } : {}),
							cumulativeText: ev.cumulativeText,
							...(ev.words ? { words: ev.words } : {}),
							rawPayload: ev.rawPayload,
						})
					}
				})()

				const bytesPerChunk = Math.floor((parsedWav.sampleRate * 2 * chunkMs) / 1000)
				const chunks: Array<{ bytes: Uint8Array; audioEndMs: number; isTail: boolean }> = []
				for (let off = 0; off < parsedWav.pcmBytes.byteLength; off += bytesPerChunk) {
					const slice = parsedWav.pcmBytes.subarray(
						off,
						Math.min(parsedWav.pcmBytes.byteLength, off + bytesPerChunk),
					)
					chunks.push({
						bytes: slice,
						audioEndMs: Number(
							(((off + slice.byteLength) / (parsedWav.sampleRate * 2)) * 1000).toFixed(1),
						),
						isTail: false,
					})
				}
				const lastEnd = chunks[chunks.length - 1]?.audioEndMs ?? 0
				for (let k = 1; k <= 6; k++) {
					chunks.push({
						bytes: new Uint8Array(bytesPerChunk),
						audioEndMs: lastEnd + k * chunkMs,
						isTail: true,
					})
				}
				for (let seq = 0; seq < chunks.length; seq++) {
					const ch = chunks[seq]
					if (!ch) continue
					const dueMono = t0 + ch.audioEndMs
					const wait = dueMono - performance.now()
					if (wait > 0.5) await Bun.sleep(wait)
					await session.sendAudioChunk(ch.bytes, seq)
					const sentOffsetMs = Number((performance.now() - t0).toFixed(3))
					streamRecords.push({
						kind: 'chunk_sent',
						seq,
						audioEndMs: ch.audioEndMs,
						dueOffsetMs: ch.audioEndMs,
						sentOffsetMs,
						lagMs: Math.max(0, Number((sentOffsetMs - ch.audioEndMs).toFixed(3))),
						isTailSilence: ch.isTail,
					})
				}
				await session.finishAudio()
				streamRecords.push({
					kind: 'eos_sent',
					sentOffsetMs: Number((performance.now() - t0).toFixed(3)),
				})
				await recvDone
				streamRecords.push({
					kind: 'session_close',
					callStatus: latestText.trim() ? 'ok' : 'empty',
					totalSentChunks: chunks.length,
					lateChunks: 0,
				})

				const score = referenceSample
					? scoreAdhocSampleText({
							runId: sessionId,
							sample: referenceSample,
							rawText: latestText,
							wallElapsedMs: Number((performance.now() - tStart).toFixed(1)),
							streamRecords,
							supportsPartials: adapter.capabilities.supportsPartials,
						})
					: null

				const rawNe =
					score?.neNormalized ??
					computeNormalizedErasure(
						streamRecords
							.filter(
								(r): r is Extract<StreamTraceRecord, { kind: 'event_recv' }> =>
									r.kind === 'event_recv' && r.cumulativeText.trim().length > 0,
							)
							.map((r) => tokenizeMerUnits(normalizeSpoken(r.cumulativeText, 'en'), false)),
					)

				outputs.push({
					providerId: adapter.providerId,
					displayName: adapter.displayName,
					mode: 'streaming',
					callStatus: latestText.trim() ? 'ok' : 'empty',
					wallElapsedMs: Number((performance.now() - tStart).toFixed(1)),
					ttftMs: score?.ttftMs ?? firstPartialOffset,
					neCount: rawNe !== null && Number.isFinite(rawNe) ? Number(rawNe.toFixed(4)) : null,
					text: latestText,
					hypNormalized: score?.hypNormalized ?? latestText,
					normErrorRate: score?.normErrorRate ?? null,
					fmtErrorRate: score?.fmtErrorRate ?? null,
					normAlignment: score?.normAlignment ?? [],
					fmtAlignment: score?.fmtAlignment ?? [],
					streamRecords,
				})
			} catch (err) {
				outputs.push(
					makePlaygroundErrorOutput({
						providerId: adapter.providerId,
						displayName: adapter.displayName,
						mode: 'streaming',
						wallElapsedMs: Number((performance.now() - tStart).toFixed(1)),
						streamRecords,
						errorMessage: err instanceof Error ? err.message : String(err),
					}),
				)
			}
		}
	}

	const sessionRecord: PlaygroundSessionRecord = {
		sessionId,
		title,
		sourceKind,
		datasetId,
		sampleId,
		durationMs: parsedWav.durationMs,
		sampleRate: parsedWav.sampleRate,
		refFormatted: referenceSample?.groundTruth.refFormatted ?? null,
		refSpoken: referenceSample?.groundTruth.refSpoken ?? null,
		hotwords,
		outputs,
		createdAt: new Date().toISOString(),
	}
	ctx.evalDb.insertPlaygroundSession(sessionRecord, audioFilePath)
	return jsonResponse({ session: sessionRecord }, 201)
}
