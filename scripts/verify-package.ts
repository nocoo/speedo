import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { DatasetCard, DatasetCatalog, ManifestSample } from '@speedo/shared'

import { buildCanonicalPcm16MonoWav, sha256Hex } from '../packages/core/src/index.ts'

async function pickEphemeralPort(): Promise<number> {
	return await new Promise((resolvePort, reject) => {
		const srv = createServer()
		srv.listen(0, '127.0.0.1', () => {
			const addr = srv.address()
			if (!addr || typeof addr === 'string') {
				srv.close()
				reject(new Error('Failed to bind ephemeral TCP port'))
				return
			}
			const { port } = addr
			srv.close(() => resolvePort(port))
		})
	})
}

function seedIsolatedPackageVault(dataDir: string): string {
	const datasetId = 'p1-smoke-v1'
	const dsDir = join(dataDir, 'datasets', datasetId)
	const audioDir = join(dsDir, 'audio')
	mkdirSync(audioDir, { recursive: true })

	const wav = buildCanonicalPcm16MonoWav(new Uint8Array(1600), 16000)
	writeFileSync(join(audioDir, 'p1.wav'), wav)
	const sha = sha256Hex(wav)

	const samples: ManifestSample[] = [
		{
			sampleId: 'p1',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/p1.wav',
				sha256: sha,
				durationMs: 50,
				sampleRate: 16000,
				speechOnsetMs: 10,
				speechOffsetMs: 40,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Hello Speedo package.',
				refSpoken: 'hello speedo package',
				entities: ['Speedo'],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'p1',
				domain: 'tech',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk_p1',
				source: 'synthetic',
				hasWordAlignments: false,
			},
		},
	]

	const manifest = `${samples.map((s) => JSON.stringify(s)).join('\n')}\n`
	writeFileSync(join(dsDir, 'manifest.jsonl'), manifest)
	const manifestSha256 = sha256Hex(manifest)

	const card: DatasetCard = {
		datasetId,
		name: 'P1 Smoke Dataset',
		version: '1.0',
		description: 'P1 package verification fixture',
		manifestFile: 'manifest.jsonl',
		manifestSha256,
		sampleCount: 1,
		speechSampleCount: 1,
		nonSpeechCount: 0,
		mfaWordAlignedSamples: 0,
		totalDurationMs: 50,
		audioFormat: '16kHz PCM16 Mono WAV',
		alignerInfo: 'synthetic',
		tierBreakdown: { tier0_smoke: 1 },
		sliceBreakdown: { en_mfa_latency: 1 },
		languageBreakdown: { en: 1 },
		createdAt: new Date().toISOString(),
	}
	writeFileSync(join(dsDir, 'dataset.json'), JSON.stringify(card, null, 2))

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
				sampleCount: 1,
				speechSampleCount: 1,
				nonSpeechCount: 0,
				mfaWordAlignedSamples: 0,
				totalDurationMs: 50,
				tiers: card.tierBreakdown,
				slices: card.sliceBreakdown,
				languages: card.languageBreakdown,
				createdAt: card.createdAt,
			},
		],
	}
	writeFileSync(join(dataDir, 'datasets', 'catalog.json'), JSON.stringify(catalog, null, 2))
	return datasetId
}

async function main(): Promise<void> {
	const staticDir = resolve('packages/web/dist')
	const indexHtmlPath = join(staticDir, 'index.html')
	if (!existsSync(indexHtmlPath)) {
		throw new Error(
			`P1 verification requires prebuilt web artifact at ${indexHtmlPath}. Run 'bun run build' (B1) first.`,
		)
	}

	const indexHtml = readFileSync(indexHtmlPath, 'utf8')
	const assetPaths = [...indexHtml.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(
		(m) => m[1] ?? '',
	)
	if (assetPaths.length === 0) {
		throw new Error(`No /assets/* bundle references found in ${indexHtmlPath}`)
	}

	const dataDir = mkdtempSync(join(tmpdir(), 'speedo-p1-'))
	const cliEntry = resolve('packages/core/src/cli/index.ts')
	let serverProc: ReturnType<typeof Bun.spawn> | null = null

	try {
		const datasetId = seedIsolatedPackageVault(dataDir)
		const childEnv = {
			...process.env,
			SPEEDO_DATA_DIR: dataDir,
			SPEEDO_BUILTIN_SUITES_DIR: join(dataDir, 'datasets'),
			SPEEDO_MOCK_PROVIDERS: '1',
		}

		for (const args of [
			['datasets'],
			['run', '--provider', 'mock', '--dataset', datasetId, '--mode', 'batch', '--no-warmup'],
			['rescore', '--all'],
		]) {
			const res = Bun.spawnSync(['bun', 'run', cliEntry, ...args], {
				env: childEnv,
				stdout: 'pipe',
				stderr: 'pipe',
			})
			if (res.exitCode !== 0) {
				throw new Error(`CLI '${args.join(' ')}' failed: ${res.stderr.toString()}`)
			}
		}

		const port = await pickEphemeralPort()
		serverProc = Bun.spawn(
			['bun', 'run', cliEntry, 'serve', '--port', String(port), '--static-dir', staticDir],
			{
				env: childEnv,
				stdout: 'pipe',
				stderr: 'pipe',
			},
		)

		const baseUrl = `http://127.0.0.1:${port}`
		let liveReady = false
		for (let i = 0; i < 40; i++) {
			try {
				const liveRes = await fetch(`${baseUrl}/api/live`)
				if (liveRes.ok) {
					const payload = (await liveRes.json()) as { ok?: boolean }
					if (payload.ok) {
						liveReady = true
						break
					}
				}
			} catch {
				// Retry while daemon starts
			}
			await Bun.sleep(150)
		}
		if (!liveReady) {
			throw new Error(`Speedo packaged daemon failed to answer /api/live on ${baseUrl}`)
		}

		const overviewRes = await fetch(`${baseUrl}/api/stt/overview`)
		if (!overviewRes.ok) throw new Error(`/api/stt/overview returned ${overviewRes.status}`)
		const overview = (await overviewRes.json()) as { runs?: unknown[] }
		if (!overview.runs || overview.runs.length !== 1) {
			throw new Error(
				`Expected 1 CLI-created run in /api/stt/overview, got ${overview.runs?.length}`,
			)
		}

		const htmlRes = await fetch(`${baseUrl}/`)
		if (!htmlRes.ok) throw new Error(`/ returned ${htmlRes.status}`)
		const servedHtml = await htmlRes.text()
		if (!servedHtml.includes('<div id="root">')) {
			throw new Error('Served index.html missing <div id="root"> mount node')
		}

		for (const assetPath of assetPaths) {
			const assetRes = await fetch(`${baseUrl}${assetPath}`)
			if (!assetRes.ok) {
				throw new Error(`Built asset ${assetPath} failed with HTTP ${assetRes.status}`)
			}
			const assetBody = await assetRes.text()
			if (!assetBody.trim()) {
				throw new Error(`Built asset ${assetPath} returned empty content`)
			}
		}

		console.log(
			`P1 verification passed: CLI lifecycle, /api/live, /api/stt/overview, HTML shell, and ${assetPaths.length} built assets verified on ${baseUrl}`,
		)
	} finally {
		if (serverProc) {
			serverProc.kill()
			await serverProc.exited
		}
		rmSync(dataDir, { recursive: true, force: true })
	}
}

main().catch((err) => {
	console.error(
		`P1 package verification failed: ${err instanceof Error ? err.message : String(err)}`,
	)
	process.exit(1)
})
