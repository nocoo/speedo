import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DatasetCard, DatasetCatalog, ManifestSample } from '@speedo/shared'

import { buildCanonicalPcm16MonoWav } from '../../src/audio/wav.ts'
import { sha256Hex } from '../../src/dataset/loader.ts'
import { createSpeedoServer } from '../../src/server/app.ts'

function createToneWav(durationMs: number): Uint8Array {
	const sampleRate = 16000
	const frames = Math.floor((sampleRate * durationMs) / 1000)
	const pcm = new Uint8Array(frames * 2)
	const view = new DataView(pcm.buffer)
	for (let i = 0; i < frames; i++) {
		view.setInt16(i * 2, Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 6000), true)
	}
	return buildCanonicalPcm16MonoWav(pcm, sampleRate)
}

function seedIsolatedDataDir(): { dir: string; datasetId: string; sampleId: string } {
	const dir = mkdtempSync(join(tmpdir(), 'speedo-srv-l3-'))
	const datasetId = 'srv-test-v1'
	const dsDir = join(dir, 'datasets', datasetId)
	const audioDir = join(dsDir, 'audio')
	mkdirSync(audioDir, { recursive: true })

	const wav1 = createToneWav(600)
	const wav2 = createToneWav(500)
	writeFileSync(join(audioDir, 's1.wav'), wav1)
	writeFileSync(join(audioDir, 's2.wav'), wav2)

	const samples: ManifestSample[] = [
		{
			sampleId: 's1',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/s1.wav',
				sha256: sha256Hex(wav1),
				durationMs: 600,
				sampleRate: 16000,
				speechOnsetMs: 80,
				speechOffsetMs: 520,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Hello Speedo workbench.',
				refSpoken: 'hello speedo workbench',
				entities: ['Speedo'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [
				{ unit: 'hello', startMs: 80, endMs: 220 },
				{ unit: 'speedo', startMs: 230, endMs: 380 },
				{ unit: 'workbench', startMs: 390, endMs: 520 },
			],
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'librispeech_clean',
				domain: 'tech',
				acoustic: 'clean',
				phenomena: ['entity'],
				speakerId: 'spk_a',
				source: 'synthetic',
				hasWordAlignments: true,
			},
		},
		{
			sampleId: 's2',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/s2.wav',
				sha256: sha256Hex(wav2),
				durationMs: 500,
				sampleRate: 16000,
				speechOnsetMs: null,
				speechOffsetMs: null,
			},
			groundTruth: {
				language: 'none',
				refFormatted: '',
				refSpoken: '',
				entities: [],
				isNonSpeechFixture: true,
			},
			wordAlignments: [],
			tags: {
				slice: 'redline_and_longform',
				subslice: 'redline_nonspeech',
				domain: 'synthetic',
				acoustic: 'silence',
				phenomena: ['silence'],
				speakerId: 'spk_sys',
				source: 'synthetic',
				hasWordAlignments: false,
			},
		},
	]

	const manifestRaw = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifestRaw)
	const manifestSha256 = sha256Hex(manifestRaw)

	const card: DatasetCard = {
		datasetId,
		name: 'Server L3 Test Dataset',
		version: '1.0',
		description: 'Synthetic isolated fixture',
		manifestFile: 'manifest.jsonl',
		manifestSha256,
		sampleCount: 2,
		speechSampleCount: 1,
		nonSpeechCount: 1,
		mfaWordAlignedSamples: 1,
		totalDurationMs: 1100,
		audioFormat: '16kHz PCM16 Mono WAV',
		alignerInfo: 'synthetic',
		tierBreakdown: { tier0_smoke: 2 },
		sliceBreakdown: { en_mfa_latency: 1, redline_and_longform: 1 },
		languageBreakdown: { en: 1, none: 1 },
		createdAt: new Date().toISOString(),
	}
	writeFileSync(join(dsDir, 'dataset.json'), `${JSON.stringify(card, null, 2)}\n`)

	const catalog: DatasetCatalog = {
		schemaVersion: '1.0',
		updatedAt: new Date().toISOString(),
		datasets: [
			{
				datasetId,
				name: card.name,
				version: card.version,
				relativeDir: datasetId,
				manifestSha256,
				sampleCount: 2,
				speechSampleCount: 1,
				nonSpeechCount: 1,
				mfaWordAlignedSamples: 1,
				totalDurationMs: 1100,
				tiers: card.tierBreakdown,
				slices: card.sliceBreakdown,
				languages: card.languageBreakdown,
				createdAt: card.createdAt,
			},
		],
	}
	writeFileSync(join(dir, 'datasets', 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`)
	return { dir, datasetId, sampleId: 's1' }
}

describe('Speedo HTTP + SSE + Range + Magpie Mock Server (L3)', () => {
	test('serves dataset, 206 audio range, groups, bad cases, audit across rescore, playground, and ai eval', async () => {
		const { dir, datasetId, sampleId } = seedIsolatedDataDir()
		const handle = createSpeedoServer({
			port: 0,
			hostname: '127.0.0.1',
			dataDir: dir,
			builtinSuitesDir: join(dir, 'datasets'),
			mockProviders: true,
		})

		try {
			// 1. Live & Overview & Read-only Dataset detail
			const live = await fetch(`${handle.url}/api/live`).then((r) => r.json())
			expect(live.ok).toBe(true)

			const legacyOverview = await fetch(`${handle.url}/api/overview`)
			expect(legacyOverview.status).toBe(404)

			const dsRes = await fetch(`${handle.url}/api/stt/datasets/${datasetId}`)
			expect(dsRes.status).toBe(200)
			const dsJson = await dsRes.json()
			expect(dsJson.samples.length).toBe(2)

			// 2. HTTP 206 Partial Content byte range audio streaming & traversal guard
			const rangeRes = await fetch(
				`${handle.url}/api/stt/datasets/${datasetId}/audio/${sampleId}`,
				{
					headers: { Range: 'bytes=44-363' },
				},
			)
			expect(rangeRes.status).toBe(206)
			expect(rangeRes.headers.get('accept-ranges')).toBe('bytes')
			expect(rangeRes.headers.get('content-range')).toMatch(/^bytes 44-363\//)
			const sliceBytes = new Uint8Array(await rangeRes.arrayBuffer())
			expect(sliceBytes.byteLength).toBe(320)

			const badRange = await fetch(
				`${handle.url}/api/stt/datasets/${datasetId}/audio/${sampleId}`,
				{
					headers: { Range: 'bytes=99999999-999999999' },
				},
			)
			expect(badRange.status).toBe(416)

			const trav = await fetch(
				`${handle.url}/api/stt/datasets/${datasetId}/audio/..%2F..%2Fapp.sqlite`,
			)
			expect(trav.status).toBe(400)

			// 3. Settings redaction
			await fetch(`${handle.url}/api/settings`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					azureMai: {
						baseUrl: 'https://larky.example.com/mai',
						apiKey: 'lky_test_secret_key',
					},
				}),
			})
			const getSettings = await fetch(`${handle.url}/api/settings`).then((r) => r.json())
			expect(getSettings.settings.azureMai.baseUrl).toBe('https://larky.example.com/mai')
			expect(getSettings.settings.azureMai.hasApiKey).toBe(true)
			expect(getSettings.settings.azureMai.apiKeyMasked).toBe('lky_test****')
			expect(getSettings.settings.azureMai.apiKey).toBeUndefined()

			// 4. Launch EvalGroup via POST /api/stt/groups & wait via SSE for group_completed
			const sseAbort = new AbortController()
			const sseRes = await fetch(`${handle.url}/api/stt/runs/events`, { signal: sseAbort.signal })
			expect(sseRes.status).toBe(200)

			const groupLaunch = await fetch(`${handle.url}/api/stt/groups`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					name: 'L3 Batch vs Streaming Group',
					selector: { datasetId },
					specs: [
						{ providerId: 'mock', mode: 'batch' },
						{ providerId: 'mock', mode: 'streaming', invokeConfig: { chunkMs: 100 } },
					],
				}),
			})
			expect(groupLaunch.status).toBe(202)
			const launchPayload = await groupLaunch.json()
			const groupId = launchPayload.group.groupId as string

			const reader = sseRes.body?.getReader()
			expect(reader).toBeTruthy()
			const dec = new TextDecoder()
			let buf = ''
			let completedGroupRuns: string[] = []
			const deadline = Date.now() + 10_000
			while (Date.now() < deadline && reader) {
				const { value, done } = await reader.read()
				if (done) break
				buf += dec.decode(value, { stream: true })
				if (buf.includes('event: group_completed')) {
					const m = buf.match(/event: group_completed\ndata: (.+)\n/)
					if (m?.[1]) {
						const parsed = JSON.parse(m[1]) as { group: { runIds: string[] } }
						completedGroupRuns = parsed.group.runIds
						break
					}
				}
			}
			sseAbort.abort()
			expect(completedGroupRuns.length).toBe(2)

			const [runA, runB] = completedGroupRuns
			expect(runA).toBeDefined()
			expect(runB).toBeDefined()

			// 5. Audit Tag persistence across Zero-Cost Rescore
			const auditRes = await fetch(`${handle.url}/api/stt/runs/${runA}/samples/${sampleId}/audit`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ auditTag: 'confirmed_model_bug', auditNote: 'verified in L3' }),
			})
			expect(auditRes.status).toBe(200)

			const rescoreRes = await fetch(`${handle.url}/api/stt/runs/rescore`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ all: true }),
			})
			expect(rescoreRes.status).toBe(200)

			const badCasesRes = await fetch(`${handle.url}/api/stt/runs/${runA}/bad-cases`).then((r) =>
				r.json(),
			)
			expect(badCasesRes.summary.auditedCount).toBe(1)

			// 6. Playground multi-model session persistence
			const playRes = await fetch(`${handle.url}/api/stt/playground/run`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					sourceKind: 'dataset_sample',
					datasetId,
					sampleId,
					targets: [{ providerId: 'mock', mode: 'batch' }],
				}),
			})
			expect(playRes.status).toBe(201)
			const playJson = await playRes.json()
			expect(playJson.session.outputs.length).toBe(1)

			const playAudio = await fetch(
				`${handle.url}/api/stt/playground/${playJson.session.sessionId}/audio`,
				{
					headers: { Range: 'bytes=44-143' },
				},
			)
			expect(playAudio.status).toBe(206)

			// 7. Magpie AI Evaluation (mock mode) persisted for Group replay
			const aiRes = await fetch(`${handle.url}/api/stt/ai-evaluations`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ scope: 'group', targetId: groupId }),
			})
			expect(aiRes.status).toBe(201)
			const aiJson = await aiRes.json()
			expect(aiJson.evaluation.status).toBe('completed')
			expect(aiJson.evaluation.structured.verdictLevel).toBe('comparative')

			// 8. Selector preview, compare, run samples & trace, from-runs group, multipart WAV upload, and probes over real HTTP
			const previewRes = await fetch(`${handle.url}/api/stt/datasets/preview-selector`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ datasetId, fixtureMode: 'exclude' }),
			})
			expect(previewRes.status).toBe(200)
			expect((await previewRes.json()).matchedCount).toBe(1)

			const compareRes = await fetch(`${handle.url}/api/stt/compare`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ baselineRunId: runA, candidateRunId: runB, metric: 'norm' }),
			})
			expect(compareRes.status).toBe(200)
			expect((await compareRes.json()).guard.comparable).toBe(true)

			const samplesRes = await fetch(`${handle.url}/api/stt/runs/${runB}/samples`)
			expect(samplesRes.status).toBe(200)
			expect((await samplesRes.json()).samples.length).toBe(2)

			const traceRes = await fetch(`${handle.url}/api/stt/runs/${runB}/traces/${sampleId}`)
			expect(traceRes.status).toBe(200)
			expect((await traceRes.json()).kind).toBe('streaming')

			const fromRunsRes = await fetch(`${handle.url}/api/stt/groups/from-runs`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					name: 'Pinned L3 Group',
					runIds: [runA, runB],
					baselineRunId: runA,
				}),
			})
			expect(fromRunsRes.status).toBe(201)

			// Build stereo 48kHz WAV and verify multipart upload downsamples to 16kHz mono
			const stereoFrames = 4800 // 100ms
			const stereoWav = new Uint8Array(44 + stereoFrames * 4)
			const stView = new DataView(stereoWav.buffer)
			const putStr = (off: number, s: string) => {
				for (let i = 0; i < s.length; i++) stereoWav[off + i] = s.charCodeAt(i)
			}
			putStr(0, 'RIFF')
			stView.setUint32(4, stereoWav.byteLength - 8, true)
			putStr(8, 'WAVE')
			putStr(12, 'fmt ')
			stView.setUint32(16, 16, true)
			stView.setUint16(20, 1, true)
			stView.setUint16(22, 2, true)
			stView.setUint32(24, 48000, true)
			stView.setUint32(28, 48000 * 4, true)
			stView.setUint16(32, 4, true)
			stView.setUint16(34, 16, true)
			putStr(36, 'data')
			stView.setUint32(40, stereoFrames * 4, true)

			const form = new FormData()
			form.set('sourceKind', 'mic_recording')
			form.set('title', 'Mic Stereo 48k')
			form.set('targets', JSON.stringify([{ providerId: 'mock', mode: 'batch' }]))
			form.set('audio', new Blob([stereoWav], { type: 'audio/wav' }), 'mic.wav')
			const uploadRes = await fetch(`${handle.url}/api/stt/playground/run`, {
				method: 'POST',
				body: form,
			})
			expect(uploadRes.status).toBe(201)
			const uploadJson = await uploadRes.json()
			expect(uploadJson.session.sampleRate).toBe(16000)

			// Single run POST /api/stt/runs + SSE run_completed
			const singleAbort = new AbortController()
			const singleSse = await fetch(`${handle.url}/api/stt/runs/events`, {
				signal: singleAbort.signal,
			})
			const singleLaunch = await fetch(`${handle.url}/api/stt/runs`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ providerId: 'mock', mode: 'batch', selector: { datasetId } }),
			})
			expect(singleLaunch.status).toBe(202)
			const singleReader = singleSse.body?.getReader()
			let singleBuf = ''
			while (singleReader) {
				const { value, done } = await singleReader.read()
				if (done) break
				singleBuf += dec.decode(value, { stream: true })
				if (singleBuf.includes('event: run_completed')) break
			}
			singleAbort.abort()
			expect(singleBuf).toContain('event: run_completed')

			// Provider probes
			const mockProbe = await fetch(`${handle.url}/api/stt/providers/mock/probe`, {
				method: 'POST',
			}).then((r) => r.json())
			expect(mockProbe.ok).toBe(true)
			const magpieProbe = await fetch(`${handle.url}/api/stt/providers/magpie-judge/probe`, {
				method: 'POST',
			}).then((r) => r.json())
			expect(magpieProbe.ok).toBe(true)
		} finally {
			handle.stop()
			rmSync(dir, { recursive: true, force: true })
		}
	})
})
