import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
	buildCanonicalVocabPayload,
	buildDimensionsFromSliceAggregate,
	classifyRunHealth,
	computeWeightedUmer,
	DEFAULT_UMER_WEIGHT_CONFIG,
	extractModelParams,
	type RunDimensionRecord,
	type SampleScoreRecord,
	type SliceAggregateRecord,
	UMER_WEIGHT_PRESETS,
	VOCAB_NONE_ID,
} from '@speedo/shared'

import { runSpeedoCli } from '../../src/cli/commands.ts'
import { AppSettingsStore } from '../../src/db/app-settings.ts'
import { EVAL_DB_SCHEMA_VERSION, EvalDatabase } from '../../src/db/eval-db.ts'
import { migrateLiveDatabaseV7ToV8 } from '../../src/db/migrate-v8.ts'
import {
	buildVocabSnapshotHash,
	computeRunDimensions,
	computeVocabId,
} from '../../src/scoring/dimensions.ts'

const tempDirs: string[] = []
function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'speedo-v8-'))
	tempDirs.push(dir)
	return dir
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()
		if (dir) rmSync(dir, { recursive: true, force: true })
	}
})

describe('Phase 1: 4-Axis Dimensions, Vocab Versions, Weighted UMER & Safe v7->v8 Migration', () => {
	test('extractModelParams isolates behavioral params from hotwords and harness knobs', () => {
		expect(
			extractModelParams(
				{ hotwords: ['Acme'], hotwordSource: 'suite_glossary', concurrency: 8, timeoutMs: 30_000 },
				'batch',
			),
		).toEqual({ key: 'default', params: {}, isDefault: true, label: 'Default' })

		const verbatim = extractModelParams(
			{ transcribeStyle: 'verbatim', enableItn: false, forceSampleLocale: true },
			'batch',
		)
		expect(verbatim.isDefault).toBe(false)
		expect(verbatim.key).toBe('itn=false,locale=force,style=verbatim')
		expect(verbatim.label).toContain('Verbatim')
		expect(verbatim.label).toContain('ITN Off')
		expect(verbatim.label).toContain('Force Locale')

		const streamCustom = extractModelParams(
			{ vadMode: 'client_rms', chunkMs: 200, language: 'ja', extraParams: { beam: 5 } },
			'streaming',
		)
		expect(streamCustom.key).toBe('beam=5,chunk=200ms,lang=ja,vad=client_rms')
		expect(streamCustom.label).toContain('Client RMS')

		// Standard streaming server_vad and Colab hardware telemetry keys stay default
		expect(
			extractModelParams(
				{
					vadMode: 'server_vad',
					extraParams: { backend: 'faster-whisper', dtype: 'float16', gpu: 'L4', gpuWorkers: 3 },
				},
				'streaming',
			),
		).toEqual({ key: 'default', params: {}, isDefault: true, label: 'Default' })
	})

	test('buildCanonicalVocabPayload preserves prefix term order and language buckets', () => {
		const a = buildCanonicalVocabPayload(['Alpha', 'Beta'])
		const b = buildCanonicalVocabPayload(['Beta', 'Alpha'])
		expect(a.canonicalJson).not.toBe(b.canonicalJson)
		expect(a.hasLangBuckets).toBe(false)

		const bucketed = buildCanonicalVocabPayload(
			['Alpha', '融e借', '廣東話', 'CodeMix', 'Fallback'],
			[
				{ term: 'Alpha', tier: 'P0', category: 'product', lang: 'all' },
				{ term: '融e借', tier: 'P0', category: 'product', lang: 'zh-CN,zh-TW' },
				{ term: '廣東話', tier: 'P1', category: 'product', lang: 'yue,multi' },
				{ term: 'CodeMix', tier: 'P1', category: 'product', lang: 'zh-en' },
			],
		)
		expect(bucketed.hasLangBuckets).toBe(true)
		expect(bucketed.canonicalJson).toContain('"zh-hans","zh-hant"')
		expect(bucketed.canonicalJson).toContain('"multi","yue"')
		expect(bucketed.canonicalJson).toContain('"zh-en"')

		// Zero-weight, empty-dim, not_applicable, and classifyRunHealth coverage
		expect(
			computeWeightedUmer({}, { ...DEFAULT_UMER_WEIGHT_CONFIG, weights: { rule_mer: 0 } }).status,
		).toBe('unmeasured')
		expect(computeWeightedUmer(null, DEFAULT_UMER_WEIGHT_CONFIG).status).toBe('missing_dimension')
		const naResult = computeWeightedUmer(
			{
				rule_mer: {
					runId: 'r',
					dimensionId: 'rule_mer',
					sliceKey: 'ALL',
					status: 'computed',
					value: 0.1,
					evaluatorVersion: 'v3',
					evaluatedCount: 1,
					eligibleCount: 1,
					details: {},
					computedAt: '',
				},
				sem_mer: {
					runId: 'r',
					dimensionId: 'sem_mer',
					sliceKey: 'ALL',
					status: 'not_applicable',
					value: null,
					evaluatorVersion: 'v1',
					evaluatedCount: 0,
					eligibleCount: 0,
					details: {},
					computedAt: '',
				},
			},
			DEFAULT_UMER_WEIGHT_CONFIG,
		)
		expect(naResult.status).toBe('complete')
		expect(naResult.value).toBe(0.1)

		expect(
			classifyRunHealth({ status: 'running', selectedSampleCount: 10, isFullSuite: true }, null),
		).toBe('running')
		expect(
			classifyRunHealth(
				{ status: 'harness_saturated', selectedSampleCount: 10, isFullSuite: true },
				null,
			),
		).toBe('saturated')
		expect(
			classifyRunHealth({ status: 'failed', selectedSampleCount: 10, isFullSuite: true }, null),
		).toBe('failed')
		expect(
			classifyRunHealth(
				{ status: 'completed', selectedSampleCount: 10, isFullSuite: true },
				{ failureRate: 1, normMer: null },
			),
		).toBe('failed')
		expect(
			classifyRunHealth(
				{ status: 'completed', selectedSampleCount: 5, isFullSuite: false },
				{ failureRate: 0, normMer: 0.05 },
			),
		).toBe('partial')
		expect(
			classifyRunHealth(
				{ status: 'completed', selectedSampleCount: 10, isFullSuite: true },
				{ failureRate: 0.1, normMer: 0.05 },
			),
		).toBe('has_errors')
		expect(
			classifyRunHealth(
				{ status: 'completed', selectedSampleCount: 10, isFullSuite: true },
				{ failureRate: 0, normMer: 0.05 },
			),
		).toBe('healthy')

		const h1 = buildVocabSnapshotHash(['Alpha', 'Beta'])
		const h2 = buildVocabSnapshotHash(['Beta', 'Alpha'])
		expect(h1.contentSha256).not.toBe(h2.contentSha256)
		expect(computeVocabId('none', null, VOCAB_NONE_ID)).toBe('none')
		expect(computeVocabId('suite_glossary', 'ds1', h1.contentSha256)).toBe(
			`glos:ds1:${h1.contentSha256}`,
		)
		expect(computeVocabId('custom', null, h1.contentSha256)).toBe(`custom:${h1.contentSha256}`)
	})

	test('computeWeightedUmer handles unbounded >100% MER, audio arb separation, and strict vs provisional missingness', () => {
		const dims: Record<string, RunDimensionRecord> = {
			rule_mer: {
				runId: 'r1',
				dimensionId: 'rule_mer',
				sliceKey: 'ALL',
				status: 'computed',
				value: 1.970284,
				evaluatorVersion: 'norm-ts-v3.0.0',
				evaluatedCount: 100,
				eligibleCount: 100,
				details: {},
				computedAt: '2026-12-28T00:00:00Z',
			},
			sem_mer: {
				runId: 'r1',
				dimensionId: 'sem_mer',
				sliceKey: 'ALL',
				status: 'computed',
				value: 1.936314,
				evaluatorVersion: 'sem-judge-v1.0.0',
				evaluatedCount: 100,
				eligibleCount: 100,
				details: { semMerText: 1.95, arbSemMer: 1.936314 },
				computedAt: '2026-12-28T00:00:00Z',
			},
		}

		// Unbounded MER (>100%) must NOT clip terms; display accuracy clips at 0%
		const umer = computeWeightedUmer(dims, DEFAULT_UMER_WEIGHT_CONFIG)
		expect(umer.status).toBe('complete')
		expect(umer.value).toBeCloseTo(0.4 * 1.970284 + 0.6 * 1.936314, 6)
		expect(umer.value).toBeGreaterThan(1.9)
		expect(umer.accuracyPct).toBe(0)
		expect(umer.appliedTerms.find((t) => t.dimensionId === 'sem_mer')?.usedAudioArb).toBe(true)

		// text_only mode reads semMerText instead of arbSemMer
		const textOnly = computeWeightedUmer(dims, UMER_WEIGHT_PRESETS[1]!)
		expect(textOnly.value).toBeCloseTo(0.4 * 1.970284 + 0.6 * 1.95, 6)
		expect(
			textOnly.appliedTerms.find((t) => t.dimensionId === 'sem_mer')?.usedAudioArb,
		).toBeUndefined()

		// Strict missingness returns value = null + dimmed provisionalEstimate; provisional mode uses estimate
		const pendingSem: Record<string, RunDimensionRecord> = {
			rule_mer: { ...dims.rule_mer!, value: 0.12 },
			sem_mer: { ...dims.sem_mer!, status: 'pending', value: null, details: {} },
		}
		const strictRes = computeWeightedUmer(pendingSem, DEFAULT_UMER_WEIGHT_CONFIG)
		expect(strictRes.status).toBe('missing_dimension')
		expect(strictRes.value).toBeNull()
		expect(strictRes.provisionalEstimate).toBe(0.12)
		expect(strictRes.missingDimensions).toEqual(['sem_mer'])

		const provRes = computeWeightedUmer(pendingSem, {
			...DEFAULT_UMER_WEIGHT_CONFIG,
			missingPolicy: 'provisional',
		})
		expect(provRes.status).toBe('missing_dimension')
		expect(provRes.value).toBe(0.12)
		expect(provRes.accuracyPct).toBe(88)

		// classifyRunHealth covers all 6 real states
		expect(classifyRunHealth({ status: 'running', selectedSampleCount: 10 }, null, 100)).toBe(
			'running',
		)
		expect(
			classifyRunHealth({ status: 'harness_saturated', selectedSampleCount: 80 }, null, 80),
		).toBe('saturated')
		expect(
			classifyRunHealth(
				{ status: 'completed', selectedSampleCount: 557 },
				{ failureRate: 1, normMer: null },
				557,
			),
		).toBe('failed')
		expect(
			classifyRunHealth(
				{ status: 'completed', selectedSampleCount: 40, isFullSuite: false },
				{ failureRate: 0, normMer: 0.05 },
				260,
			),
		).toBe('partial')
		expect(
			classifyRunHealth(
				{ status: 'completed', selectedSampleCount: 100, isFullSuite: true },
				{ failureRate: 0.02, normMer: 0.05 },
				100,
			),
		).toBe('has_errors')
		expect(
			classifyRunHealth(
				{ status: 'completed', selectedSampleCount: 100, isFullSuite: true },
				{ failureRate: 0, normMer: 0.05 },
				100,
			),
		).toBe('healthy')
	})

	test('vocab_versions preserves history, model_used, and AppSettingsStore custom UMER presets', () => {
		const dir = makeTempDir()
		const evalDb = new EvalDatabase(join(dir, 'eval.sqlite'))
		const appStore = new AppSettingsStore(join(dir, 'app.sqlite'))
		try {
			const v1 = evalDb.upsertVocabVersion({
				datasetId: 'ds-a',
				kind: 'suite_glossary',
				terms: ['Alpha', 'Beta'],
				versionLabel: 'v1.0.0',
				source: 'manual',
				modelUsed: 'glossary.json@1.0.0',
				setActive: true,
			})
			const v2 = evalDb.upsertVocabVersion({
				datasetId: 'ds-a',
				kind: 'suite_glossary',
				terms: ['Alpha', 'Beta', 'Gamma'],
				versionLabel: 'v2.0.0',
				source: 'manual',
				modelUsed: 'glossary.json@2.0.0',
				setActive: true,
			})
			expect(v1.vocabId).not.toBe(v2.vocabId)
			expect(evalDb.getActiveVocabVersion('ds-a')?.vocabId).toBe(v2.vocabId)
			const all = evalDb.listVocabVersions('ds-a')
			expect(all).toHaveLength(2)
			expect(all.find((x) => x.vocabId === v1.vocabId)?.isActive).toBe(false)
			expect(all.find((x) => x.vocabId === v1.vocabId)?.modelUsed).toBe('glossary.json@1.0.0')

			const presets = appStore.upsertCustomUmerPreset({
				id: 'custom:my_mix',
				label: 'My 30/70',
				weights: { rule_mer: 0.3, sem_mer: 0.7 },
				audioArbMode: 'text_only',
				missingPolicy: 'strict',
			})
			expect(presets.some((p) => p.id === 'custom:my_mix')).toBe(true)
			const afterDel = appStore.deleteCustomUmerPreset('custom:my_mix')
			expect(afterDel.some((p) => p.id === 'custom:my_mix')).toBe(false)
		} finally {
			evalDb.close()
			appStore.close()
		}
	})

	test('patchRunSampleExtMetricsAndDimensions never rewrites sample_score_blobs or wipes audit tags', () => {
		const dir = makeTempDir()
		const evalDb = new EvalDatabase(join(dir, 'eval.sqlite'))
		try {
			evalDb.db.run(
				`INSERT INTO datasets VALUES ('ds1','DS1','1.0','sha',1,1,0,1000,'m.jsonl','2026-12-28T00:00:00Z')`,
			)
			evalDb.db.run(
				`INSERT INTO providers VALUES ('p1','mock','P1','p1','1.0','local','{}','{}','2026-12-28T00:00:00Z','2026-12-28T00:00:00Z')`,
			)
			evalDb.insertRun({
				runId: 'run_keep_blob',
				datasetId: 'ds1',
				providerId: 'p1',
				mode: 'batch',
				selector: { datasetId: 'ds1' },
				selectedSampleCount: 1,
				selectedSamplesSha256: 'sel1',
				status: 'completed',
				configFingerprint: 'fp1',
				invokeConfig: {},
				normalizerVersion: 'norm-ts-v3.0.0',
				envSnapshot: {},
				batchWallMs: 100,
				traceDir: dir,
				startedAt: '2026-12-28T00:00:00Z',
				completedAt: '2026-12-28T00:00:01Z',
				scoredAt: null,
			})
			const baseScore: SampleScoreRecord = {
				runId: 'run_keep_blob',
				sampleId: 's1',
				callStatus: 'ok',
				errorMessage: null,
				hypRaw: 'hello world',
				hypNormalized: 'hello world',
				normAlignment: [{ op: 'eq', ref: 'hello', hyp: 'hello' }],
				fmtAlignment: [],
				normS: 0,
				normD: 0,
				normI: 0,
				normN: 2,
				normErrorRate: 0,
				fmtS: 0,
				fmtD: 0,
				fmtI: 0,
				fmtN: 2,
				fmtErrorRate: 0,
				entityTotal: 0,
				entityHits: 0,
				tail3ExactMatch: 1,
				falseEmission: 0,
				hasLooping: 0,
				wallElapsedMs: 50,
				engineDecodeMs: 10,
				ttftMs: null,
				wfcMedianMs: null,
				stableLatencyMedianMs: null,
				endpointLatencyMs: null,
				prematureCutoff: 0,
				neFormatted: null,
				neNormalized: null,
				wordTimings: [],
				extMetrics: { semErrorRate: 0, semanticJudgeSeverity: 'equivalent' },
			}
			const agg: SliceAggregateRecord = {
				runId: 'run_keep_blob',
				sliceKey: 'ALL',
				sampleCount: 1,
				speechSampleCount: 1,
				failureRate: 0,
				emptyRate: 0,
				normMer: 0.1,
				fmtMer: 0.1,
				subRate: 0.1,
				delRate: 0,
				insRate: 0,
				entityFnr: null,
				tail3ExactMatchRate: 1,
				falseEmissionRate: null,
				loopingRate: 0,
				rtfxThroughput: 10,
				rtfxSampleP50: 10,
				rtfxSampleP95: 10,
				rtfxEngine: 20,
				ttftP50Ms: null,
				ttftP90Ms: null,
				ttftP95Ms: null,
				ttftP99Ms: null,
				wfcP50Ms: null,
				wfcP90Ms: null,
				wfcP95Ms: null,
				stableLatencyP50Ms: null,
				stableLatencyP90Ms: null,
				stableLatencyP95Ms: null,
				stableLatencyP99Ms: null,
				endpointP50Ms: null,
				endpointP95Ms: null,
				prematureCutoffRate: null,
				neFormattedMean: null,
				neNormalizedMean: null,
				extMetrics: null,
			}
			evalDb.replaceRunScores('run_keep_blob', 'norm-ts-v3.0.0', [baseScore], [agg])
			evalDb.updateSampleAudit('run_keep_blob', 's1', 'dirty_ground_truth', 'keep me')

			// Guard sample_score_blobs with a trigger that throws if touched during sem_mer patch!
			evalDb.db.run(`
				CREATE TRIGGER forbid_blob_write BEFORE UPDATE ON sample_score_blobs
				BEGIN SELECT RAISE(ABORT, 'blob updated'); END;
				CREATE TRIGGER forbid_blob_delete BEFORE DELETE ON sample_score_blobs
				BEGIN SELECT RAISE(ABORT, 'blob deleted'); END;
			`)

			const patchedScore: SampleScoreRecord = {
				...baseScore,
				extMetrics: {
					semanticJudgeSeverity: 'minor',
					semErrorRate: 0.03,
					textSemErrorRate: 0.06,
					audioArbOverrodeSemantic: true,
					audioArbOutcome: 'phonetic_equivalent',
				},
			}
			const semDim = buildDimensionsFromSliceAggregate(
				{ ...agg, extMetrics: { semMer: 0.03, semanticJudgeVersion: 'sem-judge-v1.0.0' } },
				'norm-ts-v3.0.0',
				'2026-12-28T00:00:05Z',
			).sem_mer!

			evalDb.patchRunSampleExtMetricsAndDimensions({
				runId: 'run_keep_blob',
				sampleScores: [patchedScore],
				sliceAggregates: [{ ...agg, extMetrics: { semMer: 0.03, unifiedMer: 0.058 } }],
				dimensionId: 'sem_mer',
				dimensionRecords: [semDim],
				semanticJudgeVersion: 'sem-judge-v1.0.0',
			})

			const reloaded = evalDb.getSampleScores('run_keep_blob')
			expect(reloaded[0]?.auditTag).toBe('dirty_ground_truth')
			expect(reloaded[0]?.auditNote).toBe('keep me')
			expect(reloaded[0]?.normAlignment).toHaveLength(1)
			const dims = evalDb.getRunDimensions('run_keep_blob', 'ALL')
			expect(dims.find((d) => d.dimensionId === 'rule_mer')?.value).toBe(0.1)
			expect(dims.find((d) => d.dimensionId === 'sem_mer')?.value).toBe(0.03)
		} finally {
			evalDb.close()
		}
	})

	test('migrateLiveDatabaseV7ToV8 performs WAL-safe clone-and-swap, prunes orphans, verifies 100% parity, and blocks legacy writers', async () => {
		const dir = makeTempDir()
		const dbPath = join(dir, 'eval.sqlite')
		const suitesDir = join(dir, 'suites')
		const dsDir = join(suitesDir, 'ds1')
		rmSync(dsDir, { recursive: true, force: true })
		const raw = new Database(dbPath)
		raw.run(`
			PRAGMA journal_mode = WAL;
			CREATE TABLE datasets (dataset_id TEXT PRIMARY KEY, name TEXT, version TEXT, manifest_sha256 TEXT, sample_count INTEGER, speech_sample_count INTEGER, non_speech_count INTEGER, total_duration_ms INTEGER, manifest_path TEXT, created_at TEXT);
			CREATE TABLE dataset_samples (dataset_id TEXT, sample_id TEXT, tier TEXT, speaker_id TEXT, language TEXT, duration_ms INTEGER, sample_rate INTEGER, speech_onset_ms REAL, speech_offset_ms REAL, is_non_speech INTEGER, tags_json TEXT, ground_truth_json TEXT, word_alignments_json TEXT, audio_rel_path TEXT, audio_sha256 TEXT, PRIMARY KEY (dataset_id, sample_id));
			CREATE TABLE providers (provider_id TEXT PRIMARY KEY, adapter_kind TEXT, display_name TEXT, model_name TEXT, model_version TEXT, location TEXT, capabilities_json TEXT, default_config_json TEXT, created_at TEXT, updated_at TEXT);
			CREATE TABLE eval_runs (run_id TEXT PRIMARY KEY, dataset_id TEXT, provider_id TEXT, mode TEXT, group_id TEXT, selector_json TEXT, selected_sample_count INTEGER, selected_samples_sha256 TEXT, status TEXT, config_fingerprint TEXT, invoke_config_json TEXT, normalizer_version TEXT, semantic_judge_version TEXT, env_snapshot_json TEXT, batch_wall_ms REAL, trace_dir TEXT, started_at TEXT, completed_at TEXT, scored_at TEXT);
			CREATE TABLE eval_groups (group_id TEXT PRIMARY KEY, name TEXT, description TEXT, dataset_id TEXT, selector_json TEXT, selected_samples_sha256 TEXT, baseline_run_id TEXT, run_ids_json TEXT, status TEXT, created_at TEXT, completed_at TEXT);
			CREATE TABLE playground_sessions (session_id TEXT PRIMARY KEY, title TEXT, source_kind TEXT, dataset_id TEXT, sample_id TEXT, duration_ms INTEGER, sample_rate INTEGER, audio_path TEXT, ref_formatted TEXT, ref_spoken TEXT, hotwords_json TEXT, outputs_json TEXT, created_at TEXT);
			CREATE TABLE dataset_notes (dataset_id TEXT PRIMARY KEY, note TEXT, updated_at TEXT);
			CREATE TABLE dataset_glossaries (dataset_id TEXT PRIMARY KEY, terms_json TEXT, source TEXT, summary TEXT, model_used TEXT, updated_at TEXT);
			CREATE TABLE model_excluded_runs (run_id TEXT PRIMARY KEY, excluded_at TEXT);
			CREATE TABLE semantic_judgments (pair_hash TEXT PRIMARY KEY, judge_model TEXT, prompt_version TEXT, severity TEXT, sem_weight REAL, suspected_dirty_gt INTEGER, reason TEXT, judged_at TEXT);
			CREATE TABLE sample_scores (run_id TEXT, sample_id TEXT, call_status TEXT, error_message TEXT, hyp_raw TEXT, hyp_normalized TEXT, norm_s INTEGER, norm_d INTEGER, norm_i INTEGER, norm_n INTEGER, norm_error_rate REAL, fmt_s INTEGER, fmt_d INTEGER, fmt_i INTEGER, fmt_n INTEGER, fmt_error_rate REAL, entity_total INTEGER, entity_hits INTEGER, tail3_exact_match INTEGER, false_emission INTEGER, has_looping INTEGER, wall_elapsed_ms REAL, engine_decode_ms REAL, ttft_ms REAL, wfc_median_ms REAL, stable_latency_median_ms REAL, endpoint_latency_ms REAL, premature_cutoff INTEGER, ne_formatted REAL, ne_normalized REAL, ext_metrics_json TEXT, audit_tag TEXT, audit_note TEXT, PRIMARY KEY (run_id, sample_id));
			CREATE TABLE sample_score_blobs (run_id TEXT, sample_id TEXT, payload_zstd BLOB, PRIMARY KEY (run_id, sample_id)) WITHOUT ROWID;
			CREATE TABLE run_slice_aggregates (run_id TEXT, slice_key TEXT, sample_count INTEGER, speech_sample_count INTEGER, failure_rate REAL, empty_rate REAL, norm_mer REAL, fmt_mer REAL, sub_rate REAL, del_rate REAL, ins_rate REAL, entity_fnr REAL, tail3_exact_match_rate REAL, false_emission_rate REAL, looping_rate REAL, rtfx_throughput REAL, rtfx_sample_p50 REAL, rtfx_sample_p95 REAL, rtfx_engine REAL, ttft_p50_ms REAL, ttft_p90_ms REAL, ttft_p95_ms REAL, ttft_p99_ms REAL, wfc_p50_ms REAL, wfc_p90_ms REAL, wfc_p95_ms REAL, stable_latency_p50_ms REAL, stable_latency_p90_ms REAL, stable_latency_p95_ms REAL, stable_latency_p99_ms REAL, endpoint_p50_ms REAL, endpoint_p95_ms REAL, premature_cutoff_rate REAL, ne_formatted_mean REAL, ne_normalized_mean REAL, ext_metrics_json TEXT, PRIMARY KEY (run_id, slice_key));
			CREATE TABLE ai_evaluations (eval_id TEXT PRIMARY KEY, scope TEXT, target_id TEXT, track TEXT, evidence_hash TEXT, trigger_source TEXT, title TEXT, judge_model TEXT, status TEXT, verdict_level TEXT, headline TEXT, structured_json TEXT, markdown_report TEXT, error_message TEXT, elapsed_ms REAL, evidence_path TEXT, created_at TEXT);
			CREATE TABLE audio_arbitrations (arb_hash TEXT PRIMARY KEY, dataset_id TEXT, sample_id TEXT, audio_sha256 TEXT, judge_model TEXT, prompt_version TEXT, outcome TEXT, hyp_faithfulness REAL, dirty_gt_prob REAL, non_speech_hallucination_prob REAL, audio_severity TEXT, audio_severity_prob REAL, severity_probs_json TEXT, overrode_semantic INTEGER, arbitrated_at TEXT);

			INSERT INTO datasets VALUES ('ds1','DS1','1.0','sha',10,10,0,10000,'m.jsonl','2026-12-01T00:00:00Z');
			INSERT INTO dataset_samples VALUES ('ds1','s1','tier1_golden','spk1','en',1000,16000,0,900,0,'{"slice":"clean","subslice":"s"}','{}','[]','a.wav','asha1');
			INSERT INTO providers VALUES ('p1','mock','P1','p1','1.0','local','{}','{}','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z');
			INSERT INTO dataset_glossaries VALUES ('ds1','["Alpha","Beta"]','manual','Sum','glossary.json@2.0.0','2026-12-20T00:00:00Z');

			-- Run 1: judged with >100% MER + audio arb override + non-default style=verbatim + hotwords
			INSERT INTO eval_runs VALUES ('r_judged','ds1','p1','batch',NULL,'{"datasetId":"ds1"}',10,'sel1','completed','fp1','{"transcribeStyle":"verbatim","hotwords":["Alpha","Beta"],"hotwordSource":"suite_glossary"}','norm-ts-v3.0.0','sem-judge-v1.0.0','{}',100,'/tmp','2026-12-10T00:00:00Z','2026-12-10T00:01:00Z','2026-12-10T00:01:00Z');
			INSERT INTO sample_scores VALUES ('r_judged','s1','ok',NULL,'h','h',2,0,18,10,2.0,0,0,0,10,0,0,0,1,0,0,10,5,NULL,NULL,NULL,NULL,0,NULL,NULL,'{"semanticJudgeSeverity":"equivalent","semErrorRate":0,"textSemErrorRate":1.5,"audioArbOutcome":"phonetic_equivalent","audioArbOverrodeSemantic":true}','confirmed_model_bug','audit-ok');
			INSERT INTO run_slice_aggregates VALUES ('r_judged','ALL',10,10,0,0,1.970284,0.1,0.2,0,1.770284,NULL,1,NULL,0,10,10,10,20,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'{"semMer":1.936314,"unifiedMer":1.949902,"semanticJudgedCount":10,"semanticTotalCount":10,"audioArbWaivedCount":1,"semanticJudgeVersion":"sem-judge-v1.0.0"}');

			-- Run 2: 0/10 failed run with NULL norm_mer + partial subset
			INSERT INTO eval_runs VALUES ('r_null','ds1','p1','batch',NULL,'{"datasetId":"ds1"}',4,'sel2','completed','fp2','{}','norm-ts-v3.0.0',NULL,'{}',100,'/tmp','2026-12-11T00:00:00Z','2026-12-11T00:01:00Z','2026-12-11T00:01:00Z');
			INSERT INTO run_slice_aggregates VALUES ('r_null','ALL',4,4,1.0,0,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,0,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);

			-- Orphan exclusion + valid exclusion
			INSERT INTO model_excluded_runs VALUES ('r_null','2026-12-12T00:00:00Z');
			INSERT INTO model_excluded_runs VALUES ('r_orphan_deleted','2026-12-12T00:00:00Z');
			PRAGMA user_version = 7;
		`)
		raw.close()

		// Dry-run leaves DB untouched at v7
		const dry = migrateLiveDatabaseV7ToV8({ dbPath, dryRun: true })
		expect(dry.dryRun).toBe(true)
		expect(dry.totalRuns).toBe(2)
		expect(dry.orphanExclusionsRemoved).toEqual(['r_orphan_deleted'])

		// Uncooperative legacy v7 writer holding an active write transaction blocks migration cleanly!
		const legacyWriter = new Database(dbPath)
		legacyWriter.run('BEGIN IMMEDIATE;')
		legacyWriter.run(
			"INSERT INTO dataset_notes VALUES ('ds1', 'legacy-write', '2026-12-28T00:00:00Z')",
		)
		expect(() => migrateLiveDatabaseV7ToV8({ dbPath })).toThrow()
		legacyWriter.run('COMMIT;')
		legacyWriter.close()

		// Now run real clone-and-swap migration after legacy writer exits
		const report = migrateLiveDatabaseV7ToV8({ dbPath })
		expect(report.userVersionAfter).toBe(8)
		expect(report.backupPath).toBeTruthy()
		expect(existsSync(report.backupPath!)).toBe(true)
		expect(report.judgedRunsVerified).toBe(1)
		expect(report.nullMerRunsVerified).toBe(1)
		expect(report.orphanExclusionsRemoved).toEqual(['r_orphan_deleted'])
		expect(report.partialRunsTagged).toBe(1)
		expect(report.nonDefaultParamRunsTagged).toBe(1)
		expect(report.maxUmerParityDelta).toBeLessThanOrEqual(1e-6)

		// Verify post-migration DB state & legacy committed write preserved
		const evalDb = new EvalDatabase(dbPath)
		try {
			expect(evalDb.getSchemaVersion()).toBe(EVAL_DB_SCHEMA_VERSION)
			expect(evalDb.listDatasetNotes().ds1?.note).toBe('legacy-write')
			expect(evalDb.listExcludedRunIds()).toEqual(['r_null'])
			const r1 = evalDb.getRun('r_judged')!
			expect(r1.modelParamsKey).toBe('style=verbatim')
			expect(r1.vocabProvenance).toBe('legacy_flat')
			expect(r1.isFullSuite).toBe(true)
			expect(evalDb.getRun('r_null')?.isFullSuite).toBe(false)

			const dims1 = evalDb.getRunDimensions('r_judged', 'ALL')
			const rule1 = dims1.find((d) => d.dimensionId === 'rule_mer')!
			const sem1 = dims1.find((d) => d.dimensionId === 'sem_mer')!
			expect(rule1.value).toBeCloseTo(1.970284, 6)
			expect(sem1.value).toBeCloseTo(1.936314, 6)
			// Pure text semMerText was recovered separately from arbSemMer!
			expect((sem1.details as { semMerText?: number }).semMerText).toBeCloseTo(1.5, 6)
			expect((sem1.details as { arbSemMer?: number }).arbSemMer).toBeCloseTo(1.936314, 6)

			const dimsNull = evalDb.getRunDimensions('r_null', 'ALL')
			expect(dimsNull.find((d) => d.dimensionId === 'rule_mer')?.value).toBeNull()
			expect(dimsNull.find((d) => d.dimensionId === 'rule_mer')?.status).toBe('failed')

			// Audit tags & model_used preserved
			expect(evalDb.getSampleScores('r_judged')[0]?.auditTag).toBe('confirmed_model_bug')
			expect(evalDb.getActiveVocabVersion('ds1')?.modelUsed).toBe('glossary.json@2.0.0')
		} finally {
			evalDb.close()
		}

		// Verify CLI vocab ls & migrate-v8 --dry-run (already v8)
		const lines: string[] = []
		await runSpeedoCli(['vocab', 'ls', '--json'], {
			dataDir: dir,
			builtinSuitesDir: null,
			write: (s) => lines.push(s),
		})
		const vocabList = JSON.parse(lines.join('\n')) as Array<{ vocabId: string }>
		expect(vocabList.some((v) => v.vocabId === 'none')).toBe(true)

		// Also verify computeRunDimensions direct calculation on sample scores
		const directDims = computeRunDimensions({
			runId: 'r_judged',
			sampleScores: [
				{
					runId: 'r_judged',
					sampleId: 's1',
					callStatus: 'ok',
					errorMessage: null,
					hypRaw: 'h',
					hypNormalized: 'h',
					normAlignment: [],
					fmtAlignment: [],
					normS: 1,
					normD: 0,
					normI: 0,
					normN: 10,
					normErrorRate: 0.1,
					fmtS: 0,
					fmtD: 0,
					fmtI: 0,
					fmtN: 10,
					fmtErrorRate: 0,
					entityTotal: 0,
					entityHits: 0,
					tail3ExactMatch: 1,
					falseEmission: 0,
					hasLooping: 0,
					wallElapsedMs: 10,
					engineDecodeMs: 5,
					ttftMs: null,
					wfcMedianMs: null,
					stableLatencyMedianMs: null,
					endpointLatencyMs: null,
					prematureCutoff: 0,
					neFormatted: null,
					neNormalized: null,
					wordTimings: [],
					extMetrics: {
						semanticJudgeSeverity: 'equivalent',
						semErrorRate: 0,
						textSemErrorRate: 0.05,
						audioArbOutcome: 'phonetic_equivalent',
						audioArbOverrodeSemantic: true,
					},
				},
			],
			samplesById: new Map([
				[
					's1',
					{
						sampleId: 's1',
						tier: 'tier1_golden',
						audio: {
							relativePath: 'a.wav',
							sha256: 'sha',
							durationMs: 1000,
							sampleRate: 16000,
							speechOnsetMs: 0,
							speechOffsetMs: 900,
						},
						groundTruth: {
							language: 'en',
							refFormatted: 'a',
							refSpoken: 'a',
							entities: [],
							isNonSpeechFixture: false,
						},
						wordAlignments: [],
						tags: {
							slice: 'clean',
							subslice: 'sub',
							domain: 'd',
							acoustic: 'clean',
							phenomena: [],
							speakerId: 'spk1',
							source: 'src',
							hasWordAlignments: false,
						},
					},
				],
			]),
		})
		const dSem = directDims.find((d) => d.dimensionId === 'sem_mer' && d.sliceKey === 'ALL')!
		expect((dSem.details as { semMerText?: number }).semMerText).toBe(0.05)
		expect((dSem.details as { arbSemMer?: number }).arbSemMer).toBe(0)
		// Write dummy file to silence unused import lint if needed
		writeFileSync(join(dir, 'ok.txt'), 'ok')
	})

	test('migrateLiveDatabaseV7ToV8 reconciles already-v8 DB: merges duplicate flat vocab stubs and drops infra extraParams', () => {
		const dir = makeTempDir()
		const dbPath = join(dir, 'eval.sqlite')
		const suitesDir = join(dir, 'suites')
		const dsDir = join(suitesDir, 'ds_reconcile')
		mkdirSync(dsDir, { recursive: true })
		writeFileSync(
			join(dsDir, 'dataset.json'),
			JSON.stringify({
				datasetId: 'ds_reconcile',
				version: '1.0',
				name: 'Reconcile Suite',
				description: 'test',
				manifestFile: 'manifest.jsonl',
				manifestSha256: 'm1',
				sampleCount: 0,
				speechSampleCount: 0,
				nonSpeechSampleCount: 0,
				totalDurationMs: 0,
				createdAt: '2026-12-28T00:00:00.000Z',
			}),
		)
		writeFileSync(join(dsDir, 'manifest.jsonl'), '')
		writeFileSync(
			join(dsDir, 'glossary.json'),
			JSON.stringify({
				schemaVersion: '1.0',
				datasetId: 'ds_reconcile',
				version: '2.0.0',
				source: 'manual',
				summary: 'Disk bucketed glossary',
				updatedAt: '2026-12-28T00:00:00.000Z',
				terms: ['Alpha', '融e借'],
				entries: [
					{ term: 'Alpha', tier: 'P0', category: 'product', lang: 'en' },
					{ term: '融e借', tier: 'P0', category: 'product', lang: 'zh-hans' },
				],
			}),
		)

		const evalDb = new EvalDatabase(dbPath)
		try {
			evalDb.db.run(
				`INSERT INTO datasets VALUES ('ds_reconcile','Reconcile Suite','1.0','m1',10,10,0,10000,'m.jsonl','2026-12-28T00:00:00Z')`,
			)
			evalDb.db.run(
				`INSERT INTO providers VALUES ('colab-whisper-large-v3','local_whisper_http','Whisper L4','whisper','1.0','local','{}','{}','2026-12-28T00:00:00Z','2026-12-28T00:00:00Z')`,
			)
			// Insert flat stub first (simulating v7->v8 before glossary.json sync)
			const flatSnap = buildVocabSnapshotHash(['Alpha', '融e借'])
			const flatStubId = computeVocabId('suite_glossary', 'ds_reconcile', flatSnap.contentSha256)
			evalDb.db.run(
				`INSERT INTO vocab_versions (
					vocab_id, dataset_id, kind, version_label, content_sha256, term_count, has_lang_buckets,
					terms_json, entries_json, source, model_used, summary, is_active, created_at
				) VALUES (?, 'ds_reconcile', 'suite_glossary', 'v2.0.0', ?, 2, 0, ?, NULL, 'manual', 'glossary.json@2.0.0', 'stub', 0, '2026-12-26T00:00:00.000Z')`,
				[flatStubId, flatSnap.contentSha256, JSON.stringify(['Alpha', '融e借'])],
			)
			// Insert active disk glossary version (with entries)
			evalDb.upsertDatasetGlossary({
				datasetId: 'ds_reconcile',
				terms: ['Alpha', '融e借'],
				entries: [
					{ term: 'Alpha', tier: 'P0', category: 'product', lang: 'en' },
					{ term: '融e借', tier: 'P0', category: 'product', lang: 'zh-hans' },
				],
				versionLabel: 'v2.0.0',
				source: 'manual',
				summary: 'Disk bucketed glossary',
				modelUsed: 'glossary.json@2.0.0',
			})
			const activeVocab = evalDb.getActiveVocabVersion('ds_reconcile')!
			expect(activeVocab.vocabId).not.toBe(flatStubId)

			evalDb.insertRun({
				runId: 'run_reconcile_1',
				datasetId: 'ds_reconcile',
				providerId: 'colab-whisper-large-v3',
				mode: 'batch',
				groupId: null,
				selector: { datasetId: 'ds_reconcile' },
				selectedSampleCount: 10,
				selectedSamplesSha256: 'sha',
				status: 'completed',
				configFingerprint: 'fp',
				invokeConfig: {
					hotwords: ['Alpha', '融e借'],
					hotwordSource: 'suite_glossary',
					extraParams: {
						backend: 'faster-whisper',
						dtype: 'float16',
						gpu: 'NVIDIA L4',
						gpuWorkers: 3,
					},
				},
				normalizerVersion: 'norm-ts-v3.0.0',
				semanticJudgeVersion: null,
				envSnapshot: {},
				batchWallMs: 100,
				traceDir: '/tmp/t',
				startedAt: '2026-12-26T00:00:00.000Z',
				completedAt: '2026-12-26T00:01:00.000Z',
				scoredAt: '2026-12-26T00:01:00.000Z',
				modelParamsKey: 'backend=faster-whisper,dtype=float16,gpu=NVIDIA L4,gpuWorkers=3',
				modelParams: { 'extra.gpu': 'NVIDIA L4' },
				vocabId: flatStubId,
				vocabProvenance: 'legacy_flat',
				isFullSuite: true,
			})
		} finally {
			evalDb.close()
		}

		// Dry-run on already-v8 DB stays read-only
		const dry = migrateLiveDatabaseV7ToV8({ dbPath, datasetsRoot: suitesDir, dryRun: true })
		expect(dry.dryRun).toBe(true)
		expect(dry.userVersionAfter).toBe(8)

		// Live reconcile fixes both model_params_key and duplicate flat stub
		const report = migrateLiveDatabaseV7ToV8({ dbPath, datasetsRoot: suitesDir, dryRun: false })
		expect(report.backupPath).not.toBeNull()
		expect(report.reconcile).toEqual({
			runsReparameterized: 1,
			duplicateVocabStubsMerged: 1,
			runsRelinkedToActiveVocab: 1,
		})

		const checkDb = new EvalDatabase(dbPath)
		try {
			const run = checkDb.getRun('run_reconcile_1')!
			expect(run.modelParamsKey).toBe('default')
			expect(run.modelParams).toEqual({})
			expect(run.vocabProvenance).toBe('legacy_flat')
			const versions = checkDb.listVocabVersions('ds_reconcile')
			expect(versions).toHaveLength(1)
			expect(run.vocabId).toBe(versions[0]!.vocabId)
		} finally {
			checkDb.close()
		}
	})
})
