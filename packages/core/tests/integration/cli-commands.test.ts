import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { DatasetCard, DatasetCatalog, ManifestSample } from '@speedo/shared'

import { buildCanonicalPcm16MonoWav, sha256Hex } from '../../src/index.ts'

const cleanupDirs: string[] = []
const CLI_ENTRY = resolve('packages/core/src/cli/index.ts')

afterEach(() => {
	for (;;) {
		const dir = cleanupDirs.pop()
		if (!dir) break
		rmSync(dir, { recursive: true, force: true })
	}
})

function seedCliWorkspace(): { dataDir: string; datasetId: string } {
	const dataDir = mkdtempSync(join(tmpdir(), 'speedo-cli-l3-'))
	cleanupDirs.push(dataDir)

	const datasetId = 'cli-smoke-v1'
	const dsDir = join(dataDir, 'datasets', datasetId)
	const audioDir = join(dsDir, 'audio')
	mkdirSync(audioDir, { recursive: true })

	const wav = buildCanonicalPcm16MonoWav(new Uint8Array(1600), 16000) // 50ms
	writeFileSync(join(audioDir, 'c1.wav'), wav)
	const sha = sha256Hex(wav)

	const samples: ManifestSample[] = [
		{
			sampleId: 'c1',
			tier: 'tier0_smoke',
			audio: {
				relativePath: 'audio/c1.wav',
				sha256: sha,
				durationMs: 50,
				sampleRate: 16000,
				speechOnsetMs: 10,
				speechOffsetMs: 40,
			},
			groundTruth: {
				language: 'en',
				refFormatted: 'Hello CLI.',
				refSpoken: 'hello cli',
				entities: [],
				isNonSpeechFixture: false,
			},
			wordAlignments: [],
			tags: {
				slice: 'en_mfa_latency',
				subslice: 'cli',
				domain: 'tech',
				acoustic: 'clean',
				phenomena: [],
				speakerId: 'spk_cli',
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
		name: 'CLI Smoke Dataset',
		version: '1.0',
		description: 'L3 CLI test fixture',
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
	return { dataDir, datasetId }
}

function runCli(args: string[], dataDir: string) {
	return Bun.spawnSync(['bun', 'run', CLI_ENTRY, ...args], {
		env: {
			...process.env,
			SPEEDO_DATA_DIR: dataDir,
			SPEEDO_BUILTIN_SUITES_DIR: join(dataDir, 'datasets'),
			SPEEDO_MOCK_PROVIDERS: '1',
		},
		stdout: 'pipe',
		stderr: 'pipe',
	})
}

describe('Speedo CLI Subprocess Contract (L3)', () => {
	test('executes help, datasets, status, dry-run, batch/streaming runs, runs, show, rescore, and rejects invalid args', () => {
		const { dataDir, datasetId } = seedCliWorkspace()

		const helpRes = runCli(['--help'], dataDir)
		expect(helpRes.exitCode).toBe(0)
		expect(helpRes.stdout.toString()).toContain('Speedo CLI')

		const dsRes = runCli(['datasets'], dataDir)
		expect(dsRes.exitCode).toBe(0)
		expect(dsRes.stdout.toString()).toContain(datasetId)

		const dryRes = runCli(['run', '--dataset', datasetId, '--dry-run'], dataDir)
		expect(dryRes.exitCode).toBe(0)
		expect(JSON.parse(dryRes.stdout.toString()).matchedSamples).toBe(1)

		const batchRes = runCli(
			['run', '--provider', 'mock', '--dataset', datasetId, '--mode', 'batch', '--no-warmup'],
			dataDir,
		)
		expect(batchRes.exitCode).toBe(0)
		const batchOut = batchRes.stdout.toString()
		expect(batchOut).toContain('Run Completed:')
		const runIdMatch = batchOut.match(/Run Completed:\s+(run_\S+)/)
		const batchRunId = runIdMatch?.[1]
		expect(batchRunId).toBeDefined()

		const streamRes = runCli(
			[
				'run',
				'--provider',
				'mock',
				'--dataset',
				datasetId,
				'--mode',
				'streaming',
				'--chunk-ms',
				'100',
				'--no-warmup',
			],
			dataDir,
		)
		expect(streamRes.exitCode).toBe(0)
		expect(streamRes.stdout.toString()).toContain('Run Completed:')

		const listRes = runCli(['runs'], dataDir)
		expect(listRes.exitCode).toBe(0)
		expect(listRes.stdout.toString()).toContain(batchRunId ?? '')

		const showRes = runCli(['show', batchRunId ?? ''], dataDir)
		expect(showRes.exitCode).toBe(0)
		expect(showRes.stdout.toString()).toContain('Per-Sample Details')

		const rescoreRes = runCli(['rescore', '--all'], dataDir)
		expect(rescoreRes.exitCode).toBe(0)
		expect(rescoreRes.stdout.toString()).toContain('Zero-Cost Rescore finished')

		const statusRes = runCli(['status'], dataDir)
		expect(statusRes.exitCode).toBe(0)
		expect(JSON.parse(statusRes.stdout.toString()).totalRuns).toBe(2)

		expect(runCli(['unknown-subcmd'], dataDir).exitCode).toBe(1)
		expect(runCli(['show'], dataDir).exitCode).toBe(1)
		expect(runCli(['rescore'], dataDir).exitCode).toBe(1)
	})
})
