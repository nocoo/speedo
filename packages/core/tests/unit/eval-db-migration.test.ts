import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { AiEvaluationRecord, SampleScoreRecord, SliceAggregateRecord } from '@speedo/shared'

import { AppSettingsStore } from '../../src/db/app-settings.ts'
import { EVAL_DB_SCHEMA_VERSION, EvalDatabase } from '../../src/db/eval-db.ts'
import { decodeSampleScoreBlob, encodeSampleScoreBlob } from '../../src/db/score-blobs.ts'

const tempDirs: string[] = []

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'speedo-db-v2-'))
	tempDirs.push(dir)
	return dir
}

afterEach(() => {
	for (const dir of tempDirs.splice(0, tempDirs.length)) {
		rmSync(dir, { recursive: true, force: true })
	}
})

const LEGACY_V1_DDL = `
	CREATE TABLE datasets (
		dataset_id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		version TEXT NOT NULL,
		manifest_sha256 TEXT NOT NULL,
		sample_count INTEGER NOT NULL,
		speech_sample_count INTEGER NOT NULL,
		non_speech_count INTEGER NOT NULL,
		total_duration_ms INTEGER NOT NULL,
		manifest_path TEXT NOT NULL,
		created_at TEXT NOT NULL
	);
	CREATE TABLE dataset_samples (
		dataset_id TEXT NOT NULL REFERENCES datasets(dataset_id) ON DELETE CASCADE,
		sample_id TEXT NOT NULL,
		tier TEXT NOT NULL CHECK (tier IN ('tier0_smoke', 'tier1_golden', 'tier2_stress')),
		speaker_id TEXT NOT NULL,
		language TEXT NOT NULL,
		duration_ms INTEGER NOT NULL,
		sample_rate INTEGER NOT NULL CHECK (sample_rate IN (8000, 16000)),
		speech_onset_ms REAL,
		speech_offset_ms REAL,
		is_non_speech INTEGER NOT NULL DEFAULT 0,
		tags_json TEXT NOT NULL,
		ground_truth_json TEXT NOT NULL,
		word_alignments_json TEXT NOT NULL,
		audio_rel_path TEXT NOT NULL,
		audio_sha256 TEXT NOT NULL,
		PRIMARY KEY (dataset_id, sample_id)
	);
	CREATE TABLE providers (
		provider_id TEXT PRIMARY KEY,
		adapter_kind TEXT NOT NULL,
		display_name TEXT NOT NULL,
		model_name TEXT NOT NULL,
		model_version TEXT NOT NULL,
		location TEXT NOT NULL CHECK (location IN ('cloud', 'local')),
		capabilities_json TEXT NOT NULL,
		default_config_json TEXT NOT NULL,
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL
	);
	CREATE TABLE eval_runs (
		run_id TEXT PRIMARY KEY,
		dataset_id TEXT NOT NULL REFERENCES datasets(dataset_id),
		provider_id TEXT NOT NULL REFERENCES providers(provider_id),
		mode TEXT NOT NULL CHECK (mode IN ('batch', 'streaming')),
		selector_json TEXT NOT NULL,
		selected_sample_count INTEGER NOT NULL,
		selected_samples_sha256 TEXT NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'aborted', 'harness_saturated')),
		config_fingerprint TEXT NOT NULL,
		invoke_config_json TEXT NOT NULL,
		normalizer_version TEXT NOT NULL,
		env_snapshot_json TEXT NOT NULL,
		batch_wall_ms REAL,
		trace_dir TEXT NOT NULL,
		started_at TEXT NOT NULL,
		completed_at TEXT,
		scored_at TEXT
	);
	CREATE TABLE sample_scores (
		run_id TEXT NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
		sample_id TEXT NOT NULL,
		call_status TEXT NOT NULL CHECK (call_status IN ('ok', 'empty', 'timeout', 'error')),
		error_message TEXT,
		hyp_raw TEXT,
		hyp_normalized TEXT,
		norm_alignment_json TEXT,
		fmt_alignment_json TEXT,
		norm_s INTEGER,
		norm_d INTEGER,
		norm_i INTEGER,
		norm_n INTEGER,
		norm_error_rate REAL,
		fmt_s INTEGER,
		fmt_d INTEGER,
		fmt_i INTEGER,
		fmt_n INTEGER,
		fmt_error_rate REAL,
		entity_total INTEGER NOT NULL DEFAULT 0,
		entity_hits INTEGER NOT NULL DEFAULT 0,
		biased_err INTEGER,
		biased_n INTEGER,
		unbiased_err INTEGER,
		unbiased_n INTEGER,
		punct_tp INTEGER,
		punct_fp INTEGER,
		punct_fn INTEGER,
		itn_forbid_total INTEGER,
		itn_forbid_preserved INTEGER,
		tail3_exact_match INTEGER,
		wbe_abs_err_sum_ms REAL,
		wbe_matched_count INTEGER,
		wts_ref_count INTEGER,
		wts_hyp_count INTEGER,
		wts_tp_20ms INTEGER,
		wts_tp_50ms INTEGER,
		wts_tp_100ms INTEGER,
		false_emission INTEGER NOT NULL DEFAULT 0,
		has_looping INTEGER NOT NULL DEFAULT 0,
		wall_elapsed_ms REAL,
		engine_decode_ms REAL,
		ttft_ms REAL,
		wfc_median_ms REAL,
		stable_latency_median_ms REAL,
		endpoint_latency_ms REAL,
		premature_cutoff INTEGER NOT NULL DEFAULT 0,
		ne_formatted REAL,
		ne_normalized REAL,
		word_timings_json TEXT,
		audit_tag TEXT CHECK (audit_tag IN ('dirty_ground_truth', 'norm_missing_rule', 'confirmed_model_bug')),
		audit_note TEXT,
		PRIMARY KEY (run_id, sample_id)
	);
	CREATE TABLE run_slice_aggregates (
		run_id TEXT NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
		slice_key TEXT NOT NULL,
		sample_count INTEGER NOT NULL,
		speech_sample_count INTEGER NOT NULL,
		failure_rate REAL NOT NULL,
		empty_rate REAL NOT NULL,
		norm_mer REAL,
		fmt_mer REAL,
		sub_rate REAL,
		del_rate REAL,
		ins_rate REAL,
		entity_fnr REAL,
		b_wer REAL,
		u_wer REAL,
		punct_f1 REAL,
		itn_fspr REAL,
		tail3_exact_match_rate REAL,
		wbe_mae_ms REAL,
		wts_f1_20ms REAL,
		wts_f1_50ms REAL,
		wts_f1_100ms REAL,
		false_emission_rate REAL,
		looping_rate REAL,
		rtfx_throughput REAL,
		rtfx_sample_p50 REAL,
		rtfx_sample_p95 REAL,
		rtfx_engine REAL,
		longform_mer_degradation REAL,
		ttft_p50_ms REAL,
		ttft_p90_ms REAL,
		ttft_p95_ms REAL,
		ttft_p99_ms REAL,
		wfc_p50_ms REAL,
		wfc_p90_ms REAL,
		wfc_p95_ms REAL,
		stable_latency_p50_ms REAL,
		stable_latency_p90_ms REAL,
		stable_latency_p95_ms REAL,
		stable_latency_p99_ms REAL,
		endpoint_p50_ms REAL,
		endpoint_p95_ms REAL,
		premature_cutoff_rate REAL,
		ne_formatted_mean REAL,
		ne_normalized_mean REAL,
		PRIMARY KEY (run_id, slice_key)
	);
	CREATE TABLE eval_groups (
		group_id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		description TEXT NOT NULL,
		dataset_id TEXT NOT NULL REFERENCES datasets(dataset_id),
		selector_json TEXT NOT NULL,
		selected_samples_sha256 TEXT NOT NULL,
		baseline_run_id TEXT,
		run_ids_json TEXT NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'partial_failed')),
		created_at TEXT NOT NULL,
		completed_at TEXT
	);
	CREATE TABLE ai_evaluations (
		eval_id TEXT PRIMARY KEY,
		scope TEXT NOT NULL CHECK (scope IN ('run', 'group')),
		target_id TEXT NOT NULL,
		title TEXT NOT NULL,
		judge_model TEXT NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
		verdict_level TEXT,
		headline TEXT,
		structured_json TEXT,
		markdown_report TEXT,
		error_message TEXT,
		elapsed_ms REAL,
		evidence_path TEXT NOT NULL,
		created_at TEXT NOT NULL
	);
	CREATE TABLE dataset_notes (
		dataset_id TEXT PRIMARY KEY,
		note TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL
	);
	CREATE TABLE model_excluded_runs (
		run_id TEXT PRIMARY KEY,
		excluded_at TEXT NOT NULL
	);
`

const DEAD_SAMPLE_COLS = [
	'biased_err',
	'biased_n',
	'unbiased_err',
	'unbiased_n',
	'punct_tp',
	'punct_fp',
	'punct_fn',
	'itn_forbid_total',
	'itn_forbid_preserved',
	'wbe_abs_err_sum_ms',
	'wbe_matched_count',
	'wts_ref_count',
	'wts_hyp_count',
	'wts_tp_20ms',
	'wts_tp_50ms',
	'wts_tp_100ms',
]

const DEAD_SLICE_COLS = [
	'b_wer',
	'u_wer',
	'punct_f1',
	'itn_fspr',
	'wbe_mae_ms',
	'wts_f1_20ms',
	'wts_f1_50ms',
	'wts_f1_100ms',
	'longform_mer_degradation',
]

describe('EvalDatabase v2 Schema, Lossless Migration & Cross-Run Queries', () => {
	test('creates clean v2 schema without dead columns and with cross-run sample index', () => {
		const dir = makeTempDir()
		const evalDb = new EvalDatabase(join(dir, 'eval.sqlite'))
		try {
			expect(EVAL_DB_SCHEMA_VERSION).toBe(8)
			expect(evalDb.getSchemaVersion()).toBe(8)

			const vocabCols = evalDb.db
				.query<{ name: string }, []>('PRAGMA table_info(vocab_versions)')
				.all()
				.map((c) => c.name)
			expect(vocabCols).toContain('vocab_id')
			expect(vocabCols).toContain('content_sha256')
			expect(vocabCols).toContain('model_used')
			expect(vocabCols).toContain('is_active')

			const dimCols = evalDb.db
				.query<{ name: string }, []>('PRAGMA table_info(run_dimensions)')
				.all()
				.map((c) => c.name)
			expect(dimCols).toContain('dimension_id')
			expect(dimCols).toContain('status')
			expect(dimCols).toContain('value')

			const runCols = evalDb.db
				.query<{ name: string }, []>('PRAGMA table_info(eval_runs)')
				.all()
				.map((c) => c.name)
			expect(runCols).toContain('semantic_judge_version')
			expect(runCols).toContain('model_params_key')
			expect(runCols).toContain('vocab_id')
			expect(runCols).toContain('vocab_provenance')
			expect(runCols).toContain('is_full_suite')

			const semCols = evalDb.db
				.query<{ name: string }, []>('PRAGMA table_info(semantic_judgments)')
				.all()
				.map((c) => c.name)
			expect(semCols).toEqual([
				'pair_hash',
				'judge_model',
				'prompt_version',
				'severity',
				'sem_weight',
				'suspected_dirty_gt',
				'reason',
				'judged_at',
			])

			const sampleCols = evalDb.db
				.query<{ name: string }, []>('PRAGMA table_info(sample_scores)')
				.all()
				.map((c) => c.name)
			expect(sampleCols).toContain('ext_metrics_json')
			expect(sampleCols).not.toContain('norm_alignment_json')
			expect(sampleCols).not.toContain('fmt_alignment_json')
			expect(sampleCols).not.toContain('word_timings_json')
			for (const dead of DEAD_SAMPLE_COLS) {
				expect(sampleCols).not.toContain(dead)
			}

			const blobCols = evalDb.db
				.query<{ name: string }, []>('PRAGMA table_info(sample_score_blobs)')
				.all()
				.map((c) => c.name)
			expect(blobCols).toEqual(['run_id', 'sample_id', 'payload_zstd'])

			const sliceIndexes = evalDb.db
				.query<{ name: string }, []>('PRAGMA index_list(run_slice_aggregates)')
				.all()
				.map((idx) => idx.name)
			expect(sliceIndexes).toContain('idx_slice_agg_key_run')

			const sliceCols = evalDb.db
				.query<{ name: string }, []>('PRAGMA table_info(run_slice_aggregates)')
				.all()
				.map((c) => c.name)
			expect(sliceCols).toContain('ext_metrics_json')
			for (const dead of DEAD_SLICE_COLS) {
				expect(sliceCols).not.toContain(dead)
			}

			const indexes = evalDb.db
				.query<{ name: string }, []>('PRAGMA index_list(sample_scores)')
				.all()
				.map((idx) => idx.name)
			expect(indexes).toContain('idx_sample_scores_sample')
		} finally {
			evalDb.close()
		}
	})

	test('migrates populated legacy v1 database losslessly to v2 and enables 5-scope AI & cross-run queries', () => {
		const dir = makeTempDir()
		const dbPath = join(dir, 'legacy-eval.sqlite')

		const raw = new Database(dbPath)
		raw.run('PRAGMA foreign_keys = ON;')
		raw.run(LEGACY_V1_DDL)
		raw.run(
			`INSERT INTO datasets VALUES ('ds-a', 'Dataset A', '1.0', 'shaA', 2, 2, 0, 4000, '/tmp/a', '2026-01-01T00:00:00Z')`,
		)
		raw.run(
			`INSERT INTO datasets VALUES ('ds-b', 'Dataset B', '1.0', 'shaB', 1, 1, 0, 2000, '/tmp/b', '2026-01-01T00:00:00Z')`,
		)
		raw.run(
			`INSERT INTO providers VALUES ('p1', 'mock', 'Model One', 'm1', 'v1', 'cloud', '{}', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
		)
		raw.run(
			`INSERT INTO providers VALUES ('p2', 'mock', 'Model Two', 'm2', 'v1', 'local', '{}', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
		)
		raw.run(
			`INSERT INTO eval_runs VALUES ('run_1', 'ds-a', 'p1', 'batch', '{"datasetId":"ds-a"}', 2, 'sha1', 'completed', 'cfg1', '{}', 'norm-ts-v1.0.0', '{}', 500, '/tmp/t1', '2026-01-01T01:00:00Z', '2026-01-01T01:01:00Z', '2026-01-01T01:01:01Z')`,
		)
		raw.run(
			`INSERT INTO eval_runs VALUES ('run_2', 'ds-a', 'p2', 'streaming', '{"datasetId":"ds-a"}', 2, 'sha1', 'completed', 'cfg2', '{}', 'norm-ts-v1.0.0', '{}', NULL, '/tmp/t2', '2026-01-02T01:00:00Z', '2026-01-02T01:01:00Z', '2026-01-02T01:01:01Z')`,
		)
		raw.run(
			`INSERT INTO eval_runs VALUES ('run_other', 'ds-b', 'p1', 'batch', '{"datasetId":"ds-b"}', 1, 'sha2', 'completed', 'cfg3', '{}', 'norm-ts-v1.0.0', '{}', 200, '/tmp/t3', '2026-01-03T01:00:00Z', '2026-01-03T01:01:00Z', '2026-01-03T01:01:01Z')`,
		)
		raw.run(
			`INSERT INTO sample_scores (run_id, sample_id, call_status, hyp_raw, hyp_normalized, norm_alignment_json, fmt_alignment_json, norm_error_rate, entity_total, entity_hits, false_emission, has_looping, premature_cutoff, word_timings_json, audit_tag, audit_note)
			 VALUES ('run_1', 's1', 'ok', 'Hello world.', 'hello world', '[{"op":"eq","ref":"hello","hyp":"hello","startMs":0,"endMs":200},{"op":"sub","ref":"there","hyp":"world","startMs":200,"endMs":400},{"op":"del","ref":"now","startMs":400,"endMs":500},{"op":"ins","hyp":"ok"}]', '[{"op":"eq","ref":"Hello","hyp":"Hello"}]', 0.1, 1, 1, 0, 0, 0, '[{"unit":"hello","endMs":200,"wfcMs":120,"stableLatencyMs":150}]', 'dirty_ground_truth', 'verified by ear')`,
		)
		raw.run(
			`INSERT INTO sample_scores (run_id, sample_id, call_status, hyp_raw, hyp_normalized, norm_alignment_json, fmt_alignment_json, norm_error_rate, entity_total, entity_hits, false_emission, has_looping, premature_cutoff, word_timings_json)
			 VALUES ('run_2', 's1', 'ok', 'Hello worlds.', 'hello worlds', '[]', '[]', 0.25, 1, 0, 0, 0, 0, '[]')`,
		)
		raw.run(
			`INSERT INTO sample_scores (run_id, sample_id, call_status, hyp_raw, hyp_normalized, norm_alignment_json, fmt_alignment_json, norm_error_rate, entity_total, entity_hits, false_emission, has_looping, premature_cutoff, word_timings_json)
			 VALUES ('run_other', 's1', 'ok', 'Other dataset', 'other dataset', '[]', '[]', 0.0, 0, 0, 0, 0, 0, '[]')`,
		)
		raw.run(
			`INSERT INTO run_slice_aggregates (run_id, slice_key, sample_count, speech_sample_count, failure_rate, empty_rate, norm_mer)
			 VALUES ('run_1', 'ALL', 2, 2, 0, 0, 0.1), ('run_2', 'ALL', 2, 2, 0, 0, 0.25)`,
		)
		raw.run(
			`INSERT INTO eval_groups VALUES ('grp_1', 'Legacy Group', '', 'ds-a', '{"datasetId":"ds-a"}', 'sha1', 'run_1', '["run_1","run_2"]', 'completed', '2026-01-02T02:00:00Z', '2026-01-02T02:05:00Z')`,
		)
		raw.run(
			`INSERT INTO ai_evaluations VALUES ('ai_legacy', 'run', 'run_1', 'Legacy Eval', 'group/workflow', 'completed', 'pass', 'Good', '{"verdictLevel":"pass","headline":"Good","strengths":[],"rootCauses":[],"recommendations":[]}', '# Report', NULL, 1200, '/tmp/ai.json', '2026-01-02T03:00:00Z')`,
		)
		raw.run(`INSERT INTO dataset_notes VALUES ('ds-a', 'Important note', '2026-01-02T04:00:00Z')`)
		raw.run(`INSERT INTO model_excluded_runs VALUES ('run_2', '2026-01-02T05:00:00Z')`)
		raw.close()

		const migrated = new EvalDatabase(dbPath)
		try {
			expect(migrated.getSchemaVersion()).toBe(8)
			expect(migrated.db.query('PRAGMA foreign_key_check').all()).toEqual([])

			// Verify dataset_glossaries CRUD on migrated DB
			expect(migrated.getDatasetGlossary('ds-a')).toBeNull()
			const savedGlossary = migrated.upsertDatasetGlossary({
				datasetId: 'ds-a',
				terms: ['OneDrive', 'Han-Yi'],
				source: 'ai',
				summary: 'Meeting entities',
				modelUsed: 'group/workflow',
			})
			expect(savedGlossary.terms).toEqual(['OneDrive', 'Han-Yi'])
			expect(migrated.getDatasetGlossary('ds-a')?.summary).toBe('Meeting entities')
			expect(migrated.listDatasetGlossaries()['ds-a']?.terms).toEqual(['OneDrive', 'Han-Yi'])
			expect(migrated.deleteDatasetGlossary('ds-a')).toBe(true)
			expect(migrated.getDatasetGlossary('ds-a')).toBeNull()

			expect(migrated.listRuns()).toHaveLength(3)
			expect(migrated.listGroups()).toHaveLength(1)
			expect(migrated.listDatasetNotes()['ds-a']?.note).toBe('Important note')
			expect(migrated.listExcludedRunIds()).toEqual(['run_2'])

			const run1Scores = migrated.getSampleScores('run_1')
			expect(run1Scores[0]?.auditTag).toBe('dirty_ground_truth')
			expect(run1Scores[0]?.auditNote).toBe('verified by ear')
			expect(run1Scores[0]?.normAlignment).toHaveLength(4)
			expect(run1Scores[0]?.normAlignment[0]?.startMs).toBe(0)
			expect(run1Scores[0]?.wordTimings).toHaveLength(1)

			const run1Lite = migrated.getSampleScores('run_1', { includeAlignments: false })
			expect(run1Lite[0]?.normAlignment).toEqual([])
			expect(run1Lite[0]?.fmtAlignment).toEqual([])
			expect(run1Lite[0]?.wordTimings).toEqual([])

			const singleScore = migrated.getSampleScore('run_1', 's1')
			expect(singleScore?.normAlignment).toHaveLength(4)
			expect(migrated.getSampleScore('run_1', 'missing')).toBeNull()

			expect(Object.keys(migrated.listOverallSliceAggregates()).sort()).toEqual(['run_1', 'run_2'])
			expect(migrated.listDatasetSliceAggregates('ds-a', 'ALL').run_1?.[0]?.sliceKey).toBe('ALL')

			// Verify cross-run query filters by datasetId and orders by startedAt DESC
			const crossRun = migrated.getSampleScoresAcrossRuns('ds-a', 's1')
			expect(crossRun.map((x) => x.run.runId)).toEqual(['run_2', 'run_1'])
			expect(crossRun[1]?.score.auditTag).toBe('dirty_ground_truth')

			// Verify extMetrics round-trip while preserving auditTag/auditNote
			const updatedScore: SampleScoreRecord = {
				...(run1Scores[0] as SampleScoreRecord),
				extMetrics: {
					biasedErr: 1,
					biasedN: 4,
					punctTp: 3,
					punctFp: 1,
					punctFn: 0,
					semanticSeverity: 'formatting_itn',
				},
			}
			const updatedAgg: SliceAggregateRecord = {
				...(migrated.getSliceAggregates('run_1')[0] as SliceAggregateRecord),
				extMetrics: {
					bWer: 0.25,
					uWer: 0.05,
					punctF1: 0.85,
					tcpWer: 0.12,
				},
			}
			migrated.replaceRunScores('run_1', 'norm-ts-v1.0.0', [updatedScore], [updatedAgg])
			const rereadScore = migrated.getSampleScores('run_1')[0]
			expect(rereadScore?.auditTag).toBe('dirty_ground_truth')
			expect(rereadScore?.extMetrics?.biasedErr).toBe(1)
			expect(rereadScore?.extMetrics?.semanticSeverity).toBe('formatting_itn')
			expect(migrated.getSliceAggregates('run_1')[0]?.extMetrics?.tcpWer).toBe(0.12)

			// Verify legacy AI evaluation preserved + all 5 scopes work
			const legacyAi = migrated.getAiEvaluation('ai_legacy')
			expect(legacyAi?.scope).toBe('run')
			expect(legacyAi?.triggerSource).toBe('manual')
			expect(legacyAi?.evidenceHash).toBeNull()

			const newScopes: Array<{ scope: AiEvaluationRecord['scope']; targetId: string }> = [
				{ scope: 'model', targetId: 'p1' },
				{ scope: 'suite', targetId: 'ds-a' },
				{ scope: 'case', targetId: 'ds-a::s1' },
			]
			for (const [idx, item] of newScopes.entries()) {
				migrated.insertAiEvaluation(
					{
						evalId: `ai_new_${idx}`,
						scope: item.scope,
						targetId: item.targetId,
						track: item.scope === 'model' ? 'batch' : null,
						evidenceHash: `hash_${idx}`,
						triggerSource: 'auto',
						title: `Eval ${item.scope}`,
						judgeModel: 'group/workflow',
						status: 'completed',
						verdictLevel: 'pass',
						headline: `Headline ${item.scope}`,
						structured: null,
						markdownReport: '# OK',
						errorMessage: null,
						elapsedMs: 100,
						createdAt: `2026-01-03T0${idx}:00:00Z`,
					},
					`/tmp/ai_${idx}.json`,
				)
			}

			expect(migrated.listAiEvaluations({ scope: 'model' })).toHaveLength(1)
			const latestModel = migrated.getLatestAiEvaluation('model', 'p1', 'batch')
			expect(latestModel?.evalId).toBe('ai_new_0')
			expect(latestModel?.evidenceHash).toBe('hash_0')
			expect(latestModel?.triggerSource).toBe('auto')
			expect(migrated.getLatestAiEvaluation('model', 'p1', 'streaming')).toBeNull()
			expect(migrated.getLatestAiEvaluation('case', 'ds-a::s1')?.evalId).toBe('ai_new_2')
		} finally {
			migrated.close()
		}

		// Verify idempotent re-open and semantic_judgments cache CRUD
		const reopened = new EvalDatabase(dbPath)
		try {
			expect(reopened.getSchemaVersion()).toBe(8)
			expect(reopened.listAiEvaluations()).toHaveLength(4)
			reopened.upsertSemanticJudgments([
				{
					pairHash: 'hash_a',
					judgeModel: 'group/workflow',
					promptVersion: 'sem-judge-v1.0.0',
					severity: 'equivalent',
					semWeight: 0,
					suspectedDirtyGt: false,
					reason: 'Same meaning',
					judgedAt: '2026-12-11T00:00:00Z',
				},
				{
					pairHash: 'hash_b',
					judgeModel: 'group/workflow',
					promptVersion: 'sem-judge-v1.0.0',
					severity: 'critical',
					semWeight: 1,
					suspectedDirtyGt: true,
					reason: 'Dropped negation',
					judgedAt: '2026-12-11T00:00:01Z',
				},
			])
			reopened.upsertSemanticJudgments([])
			expect(reopened.getSemanticJudgmentMap('sem-judge-v1.0.0').size).toBe(2)
			expect(reopened.getSemanticJudgmentMap().size).toBe(2)
			expect(reopened.getSemanticCacheStats()).toEqual({
				totalCached: 2,
				bySeverity: { equivalent: 1, minor: 0, moderate: 0, critical: 1 },
				dirtyGtCount: 1,
			})
		} finally {
			reopened.close()
		}
	})

	test('AppSettingsStore defaults and clamps aiAutomation on legacy saved settings', () => {
		const dir = makeTempDir()
		const settingsPath = join(dir, 'app.sqlite')
		const raw = new Database(settingsPath)
		raw.run(`
			CREATE TABLE app_settings (
				key TEXT PRIMARY KEY,
				value_json TEXT NOT NULL,
				updated_at TEXT NOT NULL
			);
		`)
		raw.run(
			`INSERT INTO app_settings VALUES ('primary', '{"azureMai":{"baseUrl":"https://larky.example.com/mai"}}', '2026-01-01T00:00:00Z')`,
		)
		raw.close()

		const store = new AppSettingsStore(settingsPath, {})
		try {
			expect(store.get().aiAutomation).toEqual({
				autoAnalyzeRun: true,
				autoAnalyzeGroup: true,
				maxConcurrency: 1,
			})
			expect(store.getRedacted().aiAutomation).toEqual({
				autoAnalyzeRun: true,
				autoAnalyzeGroup: true,
				maxConcurrency: 1,
			})

			const updated = store.update({
				aiAutomation: { autoAnalyzeRun: false, maxConcurrency: 99 },
			})
			expect(updated.aiAutomation).toEqual({
				autoAnalyzeRun: false,
				autoAnalyzeGroup: true,
				maxConcurrency: 4,
			})

			const clampedLow = store.update({
				aiAutomation: { maxConcurrency: 0 },
			})
			expect(clampedLow.aiAutomation.maxConcurrency).toBe(1)
		} finally {
			store.close()
		}
	})

	test('migrates populated v4 database losslessly to v5 and encodes/decodes sample score blobs', () => {
		const emptyDecoded = decodeSampleScoreBlob(null)
		expect(emptyDecoded).toEqual({ normAlignment: [], fmtAlignment: [], wordTimings: [] })
		expect(decodeSampleScoreBlob(new Uint8Array(0))).toEqual({
			normAlignment: [],
			fmtAlignment: [],
			wordTimings: [],
		})
		const encoded = encodeSampleScoreBlob({
			normAlignment: [
				{ op: 'eq', ref: 'a', hyp: 'a' },
				{ op: 'eq', ref: 'b', hyp: 'b', startMs: 10, endMs: 20 },
				{ op: 'sub', ref: 'c', hyp: 'd' },
				{ op: 'sub', ref: 'e', hyp: 'f', startMs: 20, endMs: 40 },
				{ op: 'del', ref: 'g' },
				{ op: 'del', ref: 'h', startMs: 40, endMs: 60 },
				{ op: 'ins', hyp: 'i' },
			],
			fmtAlignment: [{ op: 'eq', ref: 'A', hyp: 'A' }],
			wordTimings: [{ unit: 'a', endMs: 10, wfcMs: 5, stableLatencyMs: 8 }],
		})
		const decoded = decodeSampleScoreBlob(encoded.buffer)
		expect(decoded.normAlignment).toHaveLength(7)
		expect(decoded.fmtAlignment).toEqual([{ op: 'eq', ref: 'A', hyp: 'A' }])
		expect(decoded.wordTimings).toEqual([{ unit: 'a', endMs: 10, wfcMs: 5, stableLatencyMs: 8 }])

		const dir = makeTempDir()
		const dbPath = join(dir, 'v4-eval.sqlite')
		const raw = new Database(dbPath)
		raw.run(LEGACY_V1_DDL)
		raw.run('ALTER TABLE eval_runs ADD COLUMN group_id TEXT;')
		raw.run('ALTER TABLE eval_runs ADD COLUMN semantic_judge_version TEXT;')
		raw.run('ALTER TABLE sample_scores ADD COLUMN ext_metrics_json TEXT;')
		raw.run('ALTER TABLE ai_evaluations ADD COLUMN track TEXT;')
		raw.run('ALTER TABLE ai_evaluations ADD COLUMN evidence_hash TEXT;')
		raw.run("ALTER TABLE ai_evaluations ADD COLUMN trigger_source TEXT NOT NULL DEFAULT 'manual';")
		raw.run(`
			CREATE TABLE playground_sessions (
				session_id TEXT PRIMARY KEY,
				mode TEXT NOT NULL,
				source_kind TEXT NOT NULL,
				audio_path TEXT NOT NULL,
				duration_ms INTEGER NOT NULL,
				sample_rate INTEGER NOT NULL,
				provider_ids_json TEXT NOT NULL,
				results_json TEXT NOT NULL,
				created_at TEXT NOT NULL
			);
			CREATE TABLE semantic_judgments (
				pair_hash TEXT PRIMARY KEY,
				judge_model TEXT NOT NULL,
				prompt_version TEXT NOT NULL,
				severity TEXT NOT NULL,
				sem_weight REAL NOT NULL,
				suspected_dirty_gt INTEGER NOT NULL DEFAULT 0,
				reason TEXT NOT NULL DEFAULT '',
				judged_at TEXT NOT NULL
			);
			CREATE TABLE dataset_glossaries (
				dataset_id TEXT PRIMARY KEY,
				terms_json TEXT NOT NULL,
				source TEXT NOT NULL,
				summary TEXT NOT NULL DEFAULT '',
				model_used TEXT NOT NULL DEFAULT '',
				updated_at TEXT NOT NULL
			);
		`)
		raw.run(
			`INSERT INTO datasets VALUES ('ds-v4', 'V4', '1.0', 'sha', 1, 1, 0, 1000, '/tmp/v4', '2026-01-01T00:00:00Z')`,
		)
		raw.run(
			`INSERT INTO providers VALUES ('p1', 'mock', 'P1', 'm1', 'v1', 'local', '{}', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
		)
		raw.run(
			`INSERT INTO eval_runs (run_id, dataset_id, provider_id, mode, selector_json, selected_sample_count, selected_samples_sha256, status, config_fingerprint, invoke_config_json, normalizer_version, env_snapshot_json, batch_wall_ms, trace_dir, started_at)
			 VALUES ('r_v4', 'ds-v4', 'p1', 'batch', '{"datasetId":"ds-v4"}', 2, 'sha1', 'completed', 'cfg', '{}', 'norm-ts-v3.0.0', '{}', 100, '/tmp/t', '2026-01-01T00:00:00Z')`,
		)
		raw.run(
			`INSERT INTO sample_scores (run_id, sample_id, call_status, hyp_raw, hyp_normalized, norm_alignment_json, fmt_alignment_json, norm_error_rate, entity_total, entity_hits, false_emission, has_looping, premature_cutoff, word_timings_json)
			 VALUES
			 ('r_v4', 's_v4', 'ok', 'hi', 'hi', '[{"op":"eq","ref":"hi","hyp":"hi"}]', '[{"op":"eq","ref":"hi","hyp":"hi"}]', 0, 0, 0, 0, 0, 0, '[]'),
			 ('r_v4', 's_v4_empty', 'empty', '', '', '[]', '[]', NULL, 0, 0, 0, 0, 0, '[]')`,
		)
		raw.run('PRAGMA user_version = 4;')
		raw.close()

		const upgraded = new EvalDatabase(dbPath)
		try {
			expect(upgraded.getSchemaVersion()).toBe(8)
			const tok1 = upgraded.getCacheToken()
			upgraded.upsertDatasetNote('ds-v4', 'note')
			const tok2 = upgraded.getCacheToken()
			expect(tok2).not.toBe(tok1)
			const full = upgraded.getSampleScore('r_v4', 's_v4')
			expect(full?.normAlignment).toEqual([{ op: 'eq', ref: 'hi', hyp: 'hi' }])
			const emptyRow = upgraded.getSampleScore('r_v4', 's_v4_empty')
			expect(emptyRow?.normAlignment).toEqual([])
		} finally {
			upgraded.close()
		}
	})

	test('migrates v5 database to v6 with isolated tts_* tables and preserves human ratings across rescore', () => {
		const dir = makeTempDir()
		const dbPath = join(dir, 'v5-eval.sqlite')
		const first = new EvalDatabase(dbPath)
		first.db.run(`
			DROP TABLE IF EXISTS tts_excluded_runs;
			DROP TABLE IF EXISTS tts_playground_sessions;
			DROP TABLE IF EXISTS tts_ab_votes;
			DROP TABLE IF EXISTS tts_human_ratings;
			DROP TABLE IF EXISTS tts_run_slice_aggregates;
			DROP TABLE IF EXISTS tts_sample_scores;
			DROP TABLE IF EXISTS tts_runs;
			DROP TABLE IF EXISTS tts_datasets;
			PRAGMA user_version = 5;
		`)
		first.upsertDatasetNote('ds-keep', 'STT intact')
		first.close()

		const db = new EvalDatabase(dbPath)
		try {
			expect(db.getSchemaVersion()).toBe(8)
			expect(db.listDatasetNotes()['ds-keep']?.note).toBe('STT intact')

			db.tts.upsertDataset({
				datasetId: 'tts-smoke-v1.0',
				name: 'TTS Smoke',
				version: '1.0.0',
				manifestSha256: 'sha-tts-1',
				sampleCount: 2,
				manifestPath: '/tmp/tts/manifest.jsonl',
				createdAt: '2026-12-15T00:00:00Z',
			})
			expect(db.tts.getDataset('missing')).toBeNull()
			expect(db.tts.getDataset('tts-smoke-v1.0')?.sampleCount).toBe(2)
			expect(db.tts.listDatasets()).toHaveLength(1)

			db.tts.upsertRun({
				runId: 'tts_run_1',
				datasetId: 'tts-smoke-v1.0',
				providerId: 'kiwy-fish-s2-pro',
				voiceId: 'liufei',
				mode: 'sync',
				selector: { datasetId: 'tts-smoke-v1.0' },
				selectedSampleCount: 2,
				selectedSamplesSha256: 'sel-sha',
				repeatCount: 2,
				sttJudgePolicy: 'auto:zh=qwen3-asr-1.7b,en=whisper-large-v3-turbo',
				audioJudgePolicy: 'dual:<=30s=kiwy-jev,>30s=gemini-audio',
				status: 'completed',
				invokeConfig: { concurrency: 1 },
				artifactDir: '/tmp/tts/run1',
				startedAt: '2026-12-15T01:00:00Z',
				completedAt: '2026-12-15T01:01:00Z',
				scoredAt: '2026-12-15T01:01:05Z',
			})
			expect(db.tts.getRun('missing')).toBeNull()
			expect(db.tts.getRun('tts_run_1')?.voiceId).toBe('liufei')
			expect(db.tts.listRuns('tts-smoke-v1.0')).toHaveLength(1)
			expect(db.tts.listRuns()).toHaveLength(1)

			const scoreA = {
				runId: 'tts_run_1',
				sampleId: 's1',
				repeatIndex: 0,
				callStatus: 'ok' as const,
				errorMessage: null,
				audioRelPath: 'audio/s1__r0.wav',
				sampleRate: 44100,
				audioDurationMs: 2500,
				wallElapsedMs: 400,
				ttfaMs: 120,
				rtf: 0.16,
				engineDecodeMs: 320,
				lufsIntegrated: -16.1,
				truePeakDbtp: -1.4,
				intraClipLufsRangeLu: 2.1,
				noiseFloorDbfs: -62,
				speechRmsDbfs: -18,
				snrDb: 44,
				hfNoiseRatio: 0.03,
				leadingSilenceMs: 40,
				trailingSilenceMs: 80,
				silenceRatio: 0.08,
				maxInternalPauseMs: 220,
				abnormalPauseCount: 0,
				timbreShiftCount: 0,
				maxTimbreJump: 0.08,
				maxPitchJumpSt: 1.2,
				envFloorJumpDb: 1.1,
				dnsmosSig: null,
				dnsmosBak: null,
				dnsmosOvrl: null,
				utmosScore: null,
				speakerSimRef: null,
				speakerSimIntraMin: null,
				spuriousSpeakerCount: null,
				detectedSpeakerCount: 1,
				anomalySpans: [],
				defectFlags: [],
				sttModelUsed: 'qwen3-asr-1.7b',
				sttHypRaw: '你好世界',
				sttHypNormalized: '你好世界',
				sttNormMer: 0,
				sttFmtMer: 0,
				sttAlignment: [{ op: 'eq' as const, ref: '你好', hyp: '你好' }],
				sttSemanticSeverity: 'none',
				sttAmbiguous: false,
				audioJudgeBackend: null,
				audioJudgeModel: null,
				audioJudgeOverall: null,
				audioJudgeConsistency: null,
				audioJudge: null,
			}
			db.tts.upsertSampleScore(scoreA)
			expect(db.tts.getSampleScore('tts_run_1', 'missing')).toBeNull()
			expect(db.tts.getSampleScore('tts_run_1', 's1')?.lufsIntegrated).toBe(-16.1)

			db.tts.upsertHumanRating({
				runId: 'tts_run_1',
				sampleId: 's1',
				repeatIndex: 0,
				score05: 4.5,
				defectTags: ['robotic'],
				note: 'Very clear overall',
				ratedAt: '2026-12-15T01:02:00Z',
			})
			expect(db.tts.getHumanRating('tts_run_1', 'missing')).toBeNull()
			expect(db.tts.listHumanRatingsForRun('tts_run_1')).toHaveLength(1)

			// Rescore replaces sample scores and slice aggregates, NEVER touching tts_human_ratings
			db.tts.replaceRunSampleScores('tts_run_1', [{ ...scoreA, lufsIntegrated: -15.9 }])
			expect(db.tts.getSampleScore('tts_run_1', 's1')?.lufsIntegrated).toBe(-15.9)
			expect(db.tts.listSampleScores('tts_run_1')).toHaveLength(1)
			expect(db.tts.getHumanRating('tts_run_1', 's1')?.score05).toBe(4.5)
			expect(db.tts.deleteHumanRating('tts_run_1', 's1')).toBe(true)
			expect(db.tts.deleteHumanRating('tts_run_1', 's1')).toBe(false)

			db.tts.replaceRunSliceAggregates('tts_run_1', [
				{
					runId: 'tts_run_1',
					sliceKey: 'ALL',
					sampleCount: 1,
					failureRate: 0,
					ttfaP50Ms: 120,
					ttfaP95Ms: 120,
					rtfP50: 0.16,
					rtfP95: 0.16,
					sttNormMer: 0,
					sttFmtMer: 0,
					lufsMean: -15.9,
					lufsStdLu: 0,
					lufsSpreadLu: 0,
					lufsP95P05Lu: 0,
					clippingRate: 0,
					noiseFloorP90Dbfs: -62,
					snrP10Db: 44,
					noisyFloorRate: 0,
					edgeSilenceFailRate: 0,
					abnormalPauseRate: 0,
					timbreShiftRate: 0,
					dnsmosOvrlMean: null,
					dnsmosBakMean: null,
					utmosMean: null,
					speakerSimRefMean: null,
					audioJudgeMean: null,
					audioJudgeConsistencyMean: null,
					humanMosMean: 4.5,
					humanRatedCount: 1,
				},
			])
			expect(db.tts.listRunSliceAggregates('tts_run_1')).toHaveLength(1)
			expect(db.tts.listDatasetSliceAggregates('tts-smoke-v1.0', 'ALL').tts_run_1).toHaveLength(1)

			db.tts.insertAbVote({
				voteId: 'vote_1',
				datasetId: 'tts-smoke-v1.0',
				sampleId: 's1',
				runAId: 'tts_run_1',
				runBId: 'tts_run_1',
				winner: 'a',
				source: 'human',
				loudnessMatched: true,
				note: 'A sounded warmer',
				createdAt: '2026-12-15T01:03:00Z',
			})
			expect(db.tts.listAbVotes({ datasetId: 'tts-smoke-v1.0', source: 'human' })).toHaveLength(1)
			expect(db.tts.listAbVotes()).toHaveLength(1)

			db.tts.insertPlaygroundSession({
				sessionId: 'pg_tts_1',
				title: 'Podcast intro',
				promptText: 'Welcome to the daily podcast',
				language: 'en',
				instruct: 'warm',
				outputs: [],
				createdAt: '2026-12-15T01:04:00Z',
			})
			expect(db.tts.getPlaygroundSession('missing')).toBeNull()
			expect(db.tts.getPlaygroundSession('pg_tts_1')?.title).toBe('Podcast intro')
			expect(db.tts.listPlaygroundSessions()).toHaveLength(1)

			expect(db.tts.setRunExcluded('tts_run_1', true)).toEqual(['tts_run_1'])
			expect(db.tts.setRunExcluded('tts_run_1', false)).toEqual([])

			// Audio Arbitration v7 table CRUD + stats
			expect(db.getAudioArbitrationStats().totalCached).toBe(0)
			db.upsertAudioArbitrations([
				{
					arbHash: 'arb_1',
					datasetId: 'baseline-100-v1.0',
					sampleId: 'zhen_ascend_005',
					audioSha256: 'sha_audio_5',
					judgeModel: 'google/models/gemini-decision-2',
					promptVersion: 'audio-arb-v1.0.0',
					audioSeverity: 'equivalent',
					audioSeverityProb: 0.65,
					severityProbs: { equivalent: 0.65, minor: 0.16, moderate: 0.07, critical: 0.12 },
					hypFaithfulness: 3.58,
					faithfulnessConfidence: 0.73,
					dirtyGtProb: 0.98,
					nonSpeechHallucinationProb: 0.01,
					outcome: 'gt_defective_hyp_faithful',
					inputTokens: 759,
					elapsedMs: 1200,
					arbitratedAt: '2026-12-16T00:00:00Z',
				},
			])
			const arbMap = db.getAudioArbitrationMap('audio-arb-v1.0.0')
			expect(arbMap.get('arb_1')?.outcome).toBe('gt_defective_hyp_faithful')
			const arbStats = db.getAudioArbitrationStats()
			expect(arbStats.totalCached).toBe(1)
			expect(arbStats.confirmedDirtyGtCount).toBe(1)
			expect(arbStats.avgFaithfulness).toBeCloseTo(3.58, 2)
		} finally {
			db.close()
		}
	})
})
