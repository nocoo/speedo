import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import {
	type AiEvaluationRecord,
	type AiEvaluationScope,
	type AiEvaluationStructured,
	type AiEvaluationTrack,
	type AiTriggerSource,
	type AsrModelAdapter,
	type AudioArbitrationOutcome,
	type AudioArbitrationRecord,
	type AuditTag,
	type CaseCrossRunOutcome,
	type DatasetCard,
	type DatasetGlossaryRecord,
	type DatasetRunSelector,
	type DeploymentLocation,
	type DimensionStatus,
	type EvalGroupRecord,
	type EvalInvokeConfig,
	type EvalMode,
	type EvalRunRecord,
	type EvalRunStatus,
	extractModelParams,
	type ManifestSample,
	type PlaygroundSessionRecord,
	type PlaygroundSourceKind,
	type PlaygroundTargetResult,
	type ProviderCapabilities,
	type RunDimensionRecord,
	type SampleExtMetrics,
	type SampleScoreRecord,
	type SemanticJudgeSeverity,
	type SemanticJudgmentRecord,
	type SliceAggregateRecord,
	type SliceExtMetrics,
	SUITE_GLOSSARY_MAX_TERMS,
	type SuiteGlossaryEntry,
	VOCAB_NONE_ID,
	type VocabKind,
	type VocabProvenance,
	type VocabVersionRecord,
} from '@speedo/shared'

import {
	buildVocabSnapshotHash,
	computeRunDimensionsFromAggregates,
	computeVocabId,
} from '../scoring/dimensions.ts'
import {
	EVAL_RUNS_V8_COLUMNS,
	migrateDatabaseV7ToV8InPlace,
	MODEL_EXCLUDED_RUNS_V8_DDL,
	RUN_DIMENSIONS_V8_DDL,
	seedVocabNoneRow,
	VOCAB_VERSIONS_V8_DDL,
} from './migrate-v8.ts'
import { decodeSampleScoreBlob, encodeSampleScoreBlob } from './score-blobs.ts'
import { TtsEvalStore } from './tts-store.ts'

export const EVAL_DB_SCHEMA_VERSION = 8

export interface StoredProviderRecord {
	providerId: string
	adapterKind: string
	displayName: string
	modelName: string
	modelVersion: string
	location: DeploymentLocation
	capabilities: ProviderCapabilities
	defaultConfig: EvalInvokeConfig
	createdAt: string
	updatedAt: string
}

const CORE_TABLES_V2_DDL = `
	CREATE TABLE IF NOT EXISTS datasets (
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

	CREATE TABLE IF NOT EXISTS dataset_samples (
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

	CREATE TABLE IF NOT EXISTS providers (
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

	CREATE TABLE IF NOT EXISTS eval_runs (
		run_id TEXT PRIMARY KEY,
		dataset_id TEXT NOT NULL REFERENCES datasets(dataset_id),
		provider_id TEXT NOT NULL REFERENCES providers(provider_id),
		mode TEXT NOT NULL CHECK (mode IN ('batch', 'streaming')),
		group_id TEXT,
		selector_json TEXT NOT NULL,
		selected_sample_count INTEGER NOT NULL,
		selected_samples_sha256 TEXT NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'aborted', 'harness_saturated')),
		config_fingerprint TEXT NOT NULL,
		invoke_config_json TEXT NOT NULL,
		normalizer_version TEXT NOT NULL,
		semantic_judge_version TEXT,
		env_snapshot_json TEXT NOT NULL,
		batch_wall_ms REAL,
		trace_dir TEXT NOT NULL,
		started_at TEXT NOT NULL,
		completed_at TEXT,
		scored_at TEXT
	);

	CREATE TABLE IF NOT EXISTS eval_groups (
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

	CREATE TABLE IF NOT EXISTS playground_sessions (
		session_id TEXT PRIMARY KEY,
		title TEXT NOT NULL,
		source_kind TEXT NOT NULL CHECK (source_kind IN ('dataset_sample', 'upload_wav', 'mic_recording')),
		dataset_id TEXT,
		sample_id TEXT,
		duration_ms INTEGER NOT NULL,
		sample_rate INTEGER NOT NULL CHECK (sample_rate IN (8000, 16000)),
		audio_path TEXT NOT NULL,
		ref_formatted TEXT,
		ref_spoken TEXT,
		hotwords_json TEXT NOT NULL,
		outputs_json TEXT NOT NULL,
		created_at TEXT NOT NULL
	);

	CREATE TABLE IF NOT EXISTS dataset_notes (
		dataset_id TEXT PRIMARY KEY,
		note TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL
	);

	CREATE TABLE IF NOT EXISTS dataset_glossaries (
		dataset_id TEXT PRIMARY KEY,
		terms_json TEXT NOT NULL,
		source TEXT NOT NULL CHECK (source IN ('ai', 'manual')),
		summary TEXT NOT NULL DEFAULT '',
		model_used TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL
	);

	CREATE TABLE IF NOT EXISTS model_excluded_runs (
		run_id TEXT PRIMARY KEY,
		excluded_at TEXT NOT NULL
	);

	CREATE TABLE IF NOT EXISTS semantic_judgments (
		pair_hash TEXT PRIMARY KEY,
		judge_model TEXT NOT NULL,
		prompt_version TEXT NOT NULL,
		severity TEXT NOT NULL CHECK (severity IN ('equivalent', 'minor', 'moderate', 'critical')),
		sem_weight REAL NOT NULL,
		suspected_dirty_gt INTEGER NOT NULL DEFAULT 0,
		reason TEXT NOT NULL DEFAULT '',
		judged_at TEXT NOT NULL
	);
`

const SAMPLE_SCORES_V5_COLUMNS = `
	run_id TEXT NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
	sample_id TEXT NOT NULL,
	call_status TEXT NOT NULL CHECK (call_status IN ('ok', 'empty', 'timeout', 'error')),
	error_message TEXT,
	hyp_raw TEXT,
	hyp_normalized TEXT,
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
	tail3_exact_match INTEGER,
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
	ext_metrics_json TEXT,
	audit_tag TEXT CHECK (audit_tag IN ('dirty_ground_truth', 'norm_missing_rule', 'confirmed_model_bug')),
	audit_note TEXT,
	PRIMARY KEY (run_id, sample_id)
`

const SAMPLE_SCORE_BLOBS_DDL = `
	CREATE TABLE IF NOT EXISTS sample_score_blobs (
		run_id TEXT NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
		sample_id TEXT NOT NULL,
		payload_zstd BLOB NOT NULL,
		PRIMARY KEY (run_id, sample_id)
	) WITHOUT ROWID;
`

const SLICE_AGGREGATES_V2_COLUMNS = `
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
	tail3_exact_match_rate REAL,
	false_emission_rate REAL,
	looping_rate REAL,
	rtfx_throughput REAL,
	rtfx_sample_p50 REAL,
	rtfx_sample_p95 REAL,
	rtfx_engine REAL,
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
	ext_metrics_json TEXT,
	PRIMARY KEY (run_id, slice_key)
`

const AI_EVALUATIONS_V2_COLUMNS = `
	eval_id TEXT PRIMARY KEY,
	scope TEXT NOT NULL CHECK (scope IN ('run', 'group', 'model', 'suite', 'case')),
	target_id TEXT NOT NULL,
	track TEXT CHECK (track IS NULL OR track IN ('batch', 'streaming', 'all')),
	evidence_hash TEXT,
	trigger_source TEXT NOT NULL DEFAULT 'manual' CHECK (trigger_source IN ('auto', 'manual')),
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
`

const INDEXES_V5_DDL = `
	CREATE INDEX IF NOT EXISTS idx_runs_dataset_mode ON eval_runs(dataset_id, mode);
	CREATE INDEX IF NOT EXISTS idx_runs_provider ON eval_runs(provider_id, started_at DESC);
	CREATE INDEX IF NOT EXISTS idx_runs_started_at ON eval_runs(started_at DESC);
	CREATE INDEX IF NOT EXISTS idx_runs_dataset_started ON eval_runs(dataset_id, started_at DESC);
	CREATE INDEX IF NOT EXISTS idx_slice_agg_key_run ON run_slice_aggregates(slice_key, run_id);
	CREATE INDEX IF NOT EXISTS idx_sample_scores_err ON sample_scores(run_id, norm_error_rate DESC);
	CREATE INDEX IF NOT EXISTS idx_sample_scores_sample ON sample_scores(sample_id, run_id);
	CREATE INDEX IF NOT EXISTS idx_ai_evals_scope_target ON ai_evaluations(scope, target_id, created_at DESC);
	CREATE INDEX IF NOT EXISTS idx_ai_evals_evidence_hash ON ai_evaluations(scope, target_id, evidence_hash);
	CREATE INDEX IF NOT EXISTS idx_playground_created ON playground_sessions(created_at DESC);
	CREATE INDEX IF NOT EXISTS idx_semantic_judgments_prompt ON semantic_judgments(prompt_version, judged_at DESC);
`

const TTS_TABLES_V6_DDL = `
	CREATE TABLE IF NOT EXISTS tts_datasets (
		dataset_id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		version TEXT NOT NULL,
		manifest_sha256 TEXT NOT NULL,
		sample_count INTEGER NOT NULL,
		manifest_path TEXT NOT NULL,
		created_at TEXT NOT NULL
	);

	CREATE TABLE IF NOT EXISTS tts_runs (
		run_id TEXT PRIMARY KEY,
		dataset_id TEXT NOT NULL REFERENCES tts_datasets(dataset_id),
		provider_id TEXT NOT NULL,
		voice_id TEXT NOT NULL,
		mode TEXT NOT NULL CHECK (mode IN ('sync', 'async_longform', 'streaming')),
		selector_json TEXT NOT NULL,
		selected_sample_count INTEGER NOT NULL,
		selected_samples_sha256 TEXT NOT NULL,
		repeat_count INTEGER NOT NULL DEFAULT 1,
		stt_judge_policy TEXT NOT NULL,
		audio_judge_policy TEXT NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'aborted')),
		invoke_config_json TEXT NOT NULL,
		artifact_dir TEXT NOT NULL,
		started_at TEXT NOT NULL,
		completed_at TEXT,
		scored_at TEXT
	);

	CREATE TABLE IF NOT EXISTS tts_sample_scores (
		run_id TEXT NOT NULL REFERENCES tts_runs(run_id) ON DELETE CASCADE,
		sample_id TEXT NOT NULL,
		repeat_index INTEGER NOT NULL DEFAULT 0,
		call_status TEXT NOT NULL CHECK (call_status IN ('ok', 'empty', 'timeout', 'error', 'corrupt_audio')),
		error_message TEXT,
		audio_rel_path TEXT,
		sample_rate INTEGER,
		audio_duration_ms REAL,
		wall_elapsed_ms REAL,
		ttfa_ms REAL,
		rtf REAL,
		engine_decode_ms REAL,
		lufs_integrated REAL,
		true_peak_dbtp REAL,
		intra_clip_lufs_range_lu REAL,
		noise_floor_dbfs REAL,
		speech_rms_dbfs REAL,
		snr_db REAL,
		hf_noise_ratio REAL,
		leading_silence_ms REAL,
		trailing_silence_ms REAL,
		silence_ratio REAL,
		max_internal_pause_ms REAL,
		abnormal_pause_count INTEGER NOT NULL DEFAULT 0,
		timbre_shift_count INTEGER NOT NULL DEFAULT 0,
		max_timbre_jump REAL,
		max_pitch_jump_st REAL,
		env_floor_jump_db REAL,
		dnsmos_sig REAL,
		dnsmos_bak REAL,
		dnsmos_ovrl REAL,
		utmos_score REAL,
		speaker_sim_ref REAL,
		speaker_sim_intra_min REAL,
		spurious_speaker_count INTEGER,
		detected_speaker_count INTEGER,
		anomaly_spans_json TEXT NOT NULL DEFAULT '[]',
		defect_flags_json TEXT NOT NULL DEFAULT '[]',
		stt_model_used TEXT,
		stt_hyp_raw TEXT,
		stt_hyp_normalized TEXT,
		stt_norm_mer REAL,
		stt_fmt_mer REAL,
		stt_alignment_json TEXT,
		stt_semantic_severity TEXT,
		stt_ambiguous INTEGER NOT NULL DEFAULT 0,
		audio_judge_backend TEXT,
		audio_judge_model TEXT,
		audio_judge_overall REAL,
		audio_judge_consistency REAL,
		audio_judge_json TEXT,
		PRIMARY KEY (run_id, sample_id, repeat_index)
	);

	CREATE TABLE IF NOT EXISTS tts_run_slice_aggregates (
		run_id TEXT NOT NULL REFERENCES tts_runs(run_id) ON DELETE CASCADE,
		slice_key TEXT NOT NULL,
		sample_count INTEGER NOT NULL,
		failure_rate REAL NOT NULL,
		ttfa_p50_ms REAL,
		ttfa_p95_ms REAL,
		rtf_p50 REAL,
		rtf_p95 REAL,
		stt_norm_mer REAL,
		stt_fmt_mer REAL,
		lufs_mean REAL,
		lufs_std_lu REAL,
		lufs_spread_lu REAL,
		lufs_p95_p05_lu REAL,
		clipping_rate REAL,
		noise_floor_p90_dbfs REAL,
		snr_p10_db REAL,
		noisy_floor_rate REAL,
		edge_silence_fail_rate REAL,
		abnormal_pause_rate REAL,
		timbre_shift_rate REAL,
		dnsmos_ovrl_mean REAL,
		dnsmos_bak_mean REAL,
		utmos_mean REAL,
		speaker_sim_ref_mean REAL,
		audio_judge_mean REAL,
		audio_judge_consistency_mean REAL,
		human_mos_mean REAL,
		human_rated_count INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (run_id, slice_key)
	);

	CREATE TABLE IF NOT EXISTS tts_human_ratings (
		run_id TEXT NOT NULL REFERENCES tts_runs(run_id) ON DELETE CASCADE,
		sample_id TEXT NOT NULL,
		repeat_index INTEGER NOT NULL DEFAULT 0,
		score_0_5 REAL NOT NULL CHECK (score_0_5 >= 0 AND score_0_5 <= 5),
		defect_tags_json TEXT NOT NULL DEFAULT '[]',
		note TEXT,
		rated_at TEXT NOT NULL,
		PRIMARY KEY (run_id, sample_id, repeat_index)
	);

	CREATE TABLE IF NOT EXISTS tts_ab_votes (
		vote_id TEXT PRIMARY KEY,
		dataset_id TEXT NOT NULL REFERENCES tts_datasets(dataset_id),
		sample_id TEXT NOT NULL,
		run_a_id TEXT NOT NULL REFERENCES tts_runs(run_id) ON DELETE CASCADE,
		run_b_id TEXT NOT NULL REFERENCES tts_runs(run_id) ON DELETE CASCADE,
		winner TEXT NOT NULL CHECK (winner IN ('a', 'b', 'tie', 'both_bad')),
		source TEXT NOT NULL CHECK (source IN ('human', 'audio_llm_pairwise')),
		loudness_matched INTEGER NOT NULL DEFAULT 1,
		note TEXT,
		created_at TEXT NOT NULL
	);

	CREATE TABLE IF NOT EXISTS tts_playground_sessions (
		session_id TEXT PRIMARY KEY,
		title TEXT NOT NULL,
		prompt_text TEXT NOT NULL,
		language TEXT NOT NULL,
		instruct TEXT,
		outputs_json TEXT NOT NULL,
		created_at TEXT NOT NULL
	);

	CREATE TABLE IF NOT EXISTS tts_excluded_runs (
		run_id TEXT PRIMARY KEY REFERENCES tts_runs(run_id) ON DELETE CASCADE,
		excluded_at TEXT NOT NULL
	);

	CREATE INDEX IF NOT EXISTS idx_tts_runs_dataset ON tts_runs(dataset_id, started_at DESC);
	CREATE INDEX IF NOT EXISTS idx_tts_runs_provider ON tts_runs(provider_id, voice_id, started_at DESC);
	CREATE INDEX IF NOT EXISTS idx_tts_ab_dataset ON tts_ab_votes(dataset_id, source);
`

const AUDIO_ARBITRATIONS_V7_DDL = `
	CREATE TABLE IF NOT EXISTS audio_arbitrations (
		arb_hash TEXT PRIMARY KEY,
		dataset_id TEXT NOT NULL,
		sample_id TEXT NOT NULL,
		audio_sha256 TEXT NOT NULL,
		judge_model TEXT NOT NULL,
		prompt_version TEXT NOT NULL,
		audio_severity TEXT NOT NULL CHECK (audio_severity IN ('equivalent', 'minor', 'moderate', 'critical')),
		audio_severity_prob REAL NOT NULL,
		severity_probs_json TEXT NOT NULL,
		hyp_faithfulness REAL NOT NULL,
		faithfulness_confidence REAL NOT NULL,
		dirty_gt_prob REAL NOT NULL,
		non_speech_hallucination_prob REAL NOT NULL,
		outcome TEXT NOT NULL CHECK (outcome IN (
			'gt_defective_hyp_faithful',
			'phonetic_equivalent',
			'gt_defective_contains_speech',
			'confirmed_hallucination',
			'confirmed_error',
			'inconclusive'
		)),
		input_tokens INTEGER,
		elapsed_ms REAL,
		arbitrated_at TEXT NOT NULL
	);

	CREATE INDEX IF NOT EXISTS idx_audio_arbitrations_prompt
		ON audio_arbitrations(prompt_version, arbitrated_at DESC);
	CREATE INDEX IF NOT EXISTS idx_audio_arbitrations_sample
		ON audio_arbitrations(dataset_id, sample_id);
`

export class EvalDatabase {
	readonly dbPath: string
	readonly db: Database
	readonly tts: TtsEvalStore
	private writeSeq = 0

	constructor(dbPath: string) {
		this.dbPath = resolve(dbPath)
		mkdirSync(dirname(this.dbPath), { recursive: true })
		this.db = new Database(this.dbPath)
		this.db.run('PRAGMA journal_mode = WAL;')
		this.db.run('PRAGMA busy_timeout = 15000;')
		this.db.run('PRAGMA synchronous = NORMAL;')
		this.db.run('PRAGMA foreign_keys = ON;')
		this.db.run('PRAGMA cache_size = -64000;')
		this.db.run('PRAGMA temp_store = MEMORY;')
		this.db.run('PRAGMA mmap_size = 268435456;')
		this.migrate()
		this.tts = new TtsEvalStore(this.db, () => {
			this.writeSeq++
		})
	}

	getCacheToken(): string {
		const row = this.db.query<{ data_version: number }, []>('PRAGMA data_version').get()
		return `${row?.data_version ?? 0}:${this.writeSeq}`
	}

	getSchemaVersion(): number {
		const row = this.db.query<{ user_version: number }, []>('PRAGMA user_version').get()
		return Number(row?.user_version ?? 0)
	}

	private tableExists(name: string): boolean {
		const row = this.db
			.query<{ name: string }, [string]>(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
			)
			.get(name)
		return Boolean(row)
	}

	private migrate(): void {
		const currentVersion = this.getSchemaVersion()
		if (currentVersion >= EVAL_DB_SCHEMA_VERSION) return

		if (!this.tableExists('eval_runs')) {
			this.db.run(`
				CREATE TABLE IF NOT EXISTS datasets (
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

				CREATE TABLE IF NOT EXISTS dataset_samples (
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

				CREATE TABLE IF NOT EXISTS providers (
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
			`)
			this.db.run(VOCAB_VERSIONS_V8_DDL)
			seedVocabNoneRow(this.db)
			this.db.run(`CREATE TABLE IF NOT EXISTS eval_runs (${EVAL_RUNS_V8_COLUMNS});`)
			this.db.run(`
				CREATE TABLE IF NOT EXISTS eval_groups (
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

				CREATE TABLE IF NOT EXISTS playground_sessions (
					session_id TEXT PRIMARY KEY,
					title TEXT NOT NULL,
					source_kind TEXT NOT NULL CHECK (source_kind IN ('dataset_sample', 'upload_wav', 'mic_recording')),
					dataset_id TEXT,
					sample_id TEXT,
					duration_ms INTEGER NOT NULL,
					sample_rate INTEGER NOT NULL CHECK (sample_rate IN (8000, 16000)),
					audio_path TEXT NOT NULL,
					ref_formatted TEXT,
					ref_spoken TEXT,
					hotwords_json TEXT NOT NULL,
					outputs_json TEXT NOT NULL,
					created_at TEXT NOT NULL
				);

				CREATE TABLE IF NOT EXISTS dataset_notes (
					dataset_id TEXT PRIMARY KEY,
					note TEXT NOT NULL DEFAULT '',
					updated_at TEXT NOT NULL
				);

				CREATE TABLE IF NOT EXISTS semantic_judgments (
					pair_hash TEXT PRIMARY KEY,
					judge_model TEXT NOT NULL,
					prompt_version TEXT NOT NULL,
					severity TEXT NOT NULL CHECK (severity IN ('equivalent', 'minor', 'moderate', 'critical')),
					sem_weight REAL NOT NULL,
					suspected_dirty_gt INTEGER NOT NULL DEFAULT 0,
					reason TEXT NOT NULL DEFAULT '',
					judged_at TEXT NOT NULL
				);
			`)
			this.db.run(MODEL_EXCLUDED_RUNS_V8_DDL)
			this.db.run(`CREATE TABLE IF NOT EXISTS sample_scores (${SAMPLE_SCORES_V5_COLUMNS});`)
			this.db.run(SAMPLE_SCORE_BLOBS_DDL)
			this.db.run(
				`CREATE TABLE IF NOT EXISTS run_slice_aggregates (${SLICE_AGGREGATES_V2_COLUMNS});`,
			)
			this.db.run(RUN_DIMENSIONS_V8_DDL)
			this.db.run(`CREATE TABLE IF NOT EXISTS ai_evaluations (${AI_EVALUATIONS_V2_COLUMNS});`)
			this.db.run(INDEXES_V5_DDL)
			this.db.run('CREATE INDEX IF NOT EXISTS idx_runs_vocab ON eval_runs(vocab_id);')
			this.db.run(TTS_TABLES_V6_DDL)
			this.db.run(AUDIO_ARBITRATIONS_V7_DDL)
			this.db.run(`PRAGMA user_version = ${EVAL_DB_SCHEMA_VERSION};`)
			return
		}

		if (currentVersion < 2) {
			this.migrateLegacyToV2()
		}
		if (this.getSchemaVersion() < 3) {
			this.migrateV2ToV3()
		}
		if (this.getSchemaVersion() < 4) {
			this.migrateV3ToV4()
		}
		if (this.getSchemaVersion() < 5) {
			this.migrateV4ToV5()
		}
		if (this.getSchemaVersion() < 6) {
			this.migrateV5ToV6()
		}
		if (this.getSchemaVersion() < 7) {
			this.migrateV6ToV7()
		}
		if (this.getSchemaVersion() < 8) {
			this.migrateV7ToV8()
		}
	}

	private migrateV7ToV8(): void {
		migrateDatabaseV7ToV8InPlace(this.db)
	}

	private migrateV6ToV7(): void {
		const tx = this.db.transaction(() => {
			this.db.run(AUDIO_ARBITRATIONS_V7_DDL)
			this.db.run('PRAGMA user_version = 7;')
		})
		tx()
	}

	private migrateV5ToV6(): void {
		const tx = this.db.transaction(() => {
			this.db.run(TTS_TABLES_V6_DDL)
			this.db.run('PRAGMA user_version = 6;')
		})
		tx()
	}

	private migrateV4ToV5(): void {
		this.db.run('PRAGMA foreign_keys = OFF;')
		let shouldVacuum = false
		try {
			const tx = this.db.transaction(() => {
				this.db.run(SAMPLE_SCORE_BLOBS_DDL)
				if (this.tableExists('sample_scores')) {
					const scoreCols = new Set(
						this.db
							.query<{ name: string }, []>('PRAGMA table_info(sample_scores)')
							.all()
							.map((c) => c.name),
					)
					if (scoreCols.has('norm_alignment_json')) {
						const insBlob = this.db.query(
							'INSERT OR REPLACE INTO sample_score_blobs (run_id, sample_id, payload_zstd) VALUES (?, ?, ?)',
						)
						const legacyIter = this.db
							.query<
								{
									run_id: string
									sample_id: string
									norm_alignment_json: string | null
									fmt_alignment_json: string | null
									word_timings_json: string | null
								},
								[]
							>(
								'SELECT run_id, sample_id, norm_alignment_json, fmt_alignment_json, word_timings_json FROM sample_scores',
							)
							.iterate()

						for (const row of legacyIter) {
							const normRaw = row.norm_alignment_json
							const fmtRaw = row.fmt_alignment_json
							const wtRaw = row.word_timings_json
							const hasNorm = Boolean(normRaw && normRaw !== '[]')
							const hasFmt = Boolean(fmtRaw && fmtRaw !== '[]')
							const hasWt = Boolean(wtRaw && wtRaw !== '[]')
							if (!hasNorm && !hasFmt && !hasWt) continue
							const blob = encodeSampleScoreBlob({
								normAlignment: hasNorm ? JSON.parse(normRaw as string) : [],
								fmtAlignment: hasFmt ? JSON.parse(fmtRaw as string) : [],
								wordTimings: hasWt ? JSON.parse(wtRaw as string) : [],
							})
							insBlob.run(row.run_id, row.sample_id, blob)
						}

						const extExpr = scoreCols.has('ext_metrics_json') ? 'ext_metrics_json' : 'NULL'
						this.db.run(`CREATE TABLE sample_scores_v5 (${SAMPLE_SCORES_V5_COLUMNS});`)
						this.db.run(`
							INSERT INTO sample_scores_v5 (
								run_id, sample_id, call_status, error_message, hyp_raw, hyp_normalized,
								norm_s, norm_d, norm_i, norm_n, norm_error_rate,
								fmt_s, fmt_d, fmt_i, fmt_n, fmt_error_rate, entity_total, entity_hits, tail3_exact_match,
								false_emission, has_looping, wall_elapsed_ms, engine_decode_ms, ttft_ms, wfc_median_ms,
								stable_latency_median_ms, endpoint_latency_ms, premature_cutoff, ne_formatted,
								ne_normalized, ext_metrics_json, audit_tag, audit_note
							)
							SELECT
								run_id, sample_id, call_status, error_message, hyp_raw, hyp_normalized,
								norm_s, norm_d, norm_i, norm_n, norm_error_rate,
								fmt_s, fmt_d, fmt_i, fmt_n, fmt_error_rate, entity_total, entity_hits, tail3_exact_match,
								false_emission, has_looping, wall_elapsed_ms, engine_decode_ms, ttft_ms, wfc_median_ms,
								stable_latency_median_ms, endpoint_latency_ms, premature_cutoff, ne_formatted,
								ne_normalized, ${extExpr}, audit_tag, audit_note
							FROM sample_scores;
						`)
						this.db.run('DROP TABLE sample_scores;')
						this.db.run('ALTER TABLE sample_scores_v5 RENAME TO sample_scores;')
						shouldVacuum = true
					}
				} else {
					this.db.run(`CREATE TABLE sample_scores (${SAMPLE_SCORES_V5_COLUMNS});`)
				}
				this.db.run(INDEXES_V5_DDL)
				this.db.run('PRAGMA user_version = 5;')
			})
			tx()
		} finally {
			this.db.run('PRAGMA foreign_keys = ON;')
		}

		const fkViolations = this.db
			.query<Record<string, unknown>, []>('PRAGMA foreign_key_check')
			.all()
		if (fkViolations.length > 0) {
			throw new Error(`SQLite foreign_key_check failed after v5 migration (${fkViolations.length})`)
		}
		if (shouldVacuum) {
			const freelist = this.db.query<{ freelist_count: number }, []>('PRAGMA freelist_count').get()
			if ((freelist?.freelist_count ?? 0) > 1000) {
				this.db.run('VACUUM;')
			}
		}
	}

	private migrateV3ToV4(): void {
		const tx = this.db.transaction(() => {
			this.db.run(`
				CREATE TABLE IF NOT EXISTS dataset_glossaries (
					dataset_id TEXT PRIMARY KEY,
					terms_json TEXT NOT NULL,
					source TEXT NOT NULL CHECK (source IN ('ai', 'manual')),
					summary TEXT NOT NULL DEFAULT '',
					model_used TEXT NOT NULL DEFAULT '',
					updated_at TEXT NOT NULL
				);
			`)
			this.db.run('PRAGMA user_version = 4;')
		})
		tx()
	}

	private migrateV2ToV3(): void {
		const tx = this.db.transaction(() => {
			const runCols = this.db
				.query<{ name: string }, []>('PRAGMA table_info(eval_runs)')
				.all()
				.map((c) => c.name)
			if (!runCols.includes('semantic_judge_version')) {
				this.db.run('ALTER TABLE eval_runs ADD COLUMN semantic_judge_version TEXT;')
			}
			this.db.run(`
				CREATE TABLE IF NOT EXISTS semantic_judgments (
					pair_hash TEXT PRIMARY KEY,
					judge_model TEXT NOT NULL,
					prompt_version TEXT NOT NULL,
					severity TEXT NOT NULL CHECK (severity IN ('equivalent', 'minor', 'moderate', 'critical')),
					sem_weight REAL NOT NULL,
					suspected_dirty_gt INTEGER NOT NULL DEFAULT 0,
					reason TEXT NOT NULL DEFAULT '',
					judged_at TEXT NOT NULL
				);
			`)
			this.db.run(
				'CREATE INDEX IF NOT EXISTS idx_semantic_judgments_prompt ON semantic_judgments(prompt_version, judged_at DESC);',
			)
			this.db.run('PRAGMA user_version = 3;')
		})
		tx()
	}

	private migrateLegacyToV2(): void {
		this.db.run('PRAGMA foreign_keys = OFF;')
		try {
			const tx = this.db.transaction(() => {
				this.db.run(CORE_TABLES_V2_DDL)

				const runCols = this.db
					.query<{ name: string }, []>('PRAGMA table_info(eval_runs)')
					.all()
					.map((c) => c.name)
				if (!runCols.includes('group_id')) {
					this.db.run('ALTER TABLE eval_runs ADD COLUMN group_id TEXT;')
				}
				if (!runCols.includes('semantic_judge_version')) {
					this.db.run('ALTER TABLE eval_runs ADD COLUMN semantic_judge_version TEXT;')
				}

				if (this.tableExists('sample_scores')) {
					const scoreCols = new Set(
						this.db
							.query<{ name: string }, []>('PRAGMA table_info(sample_scores)')
							.all()
							.map((c) => c.name),
					)
					const extExpr = scoreCols.has('ext_metrics_json') ? 'ext_metrics_json' : 'NULL'
					this.db.run(SAMPLE_SCORE_BLOBS_DDL)
					if (scoreCols.has('norm_alignment_json')) {
						const insBlob = this.db.query(
							'INSERT OR REPLACE INTO sample_score_blobs (run_id, sample_id, payload_zstd) VALUES (?, ?, ?)',
						)
						const legacyRows = this.db
							.query<
								{
									run_id: string
									sample_id: string
									norm_alignment_json: string | null
									fmt_alignment_json: string | null
									word_timings_json: string | null
								},
								[]
							>(
								'SELECT run_id, sample_id, norm_alignment_json, fmt_alignment_json, word_timings_json FROM sample_scores',
							)
							.iterate()
						for (const row of legacyRows) {
							const hasNorm = Boolean(row.norm_alignment_json && row.norm_alignment_json !== '[]')
							const hasFmt = Boolean(row.fmt_alignment_json && row.fmt_alignment_json !== '[]')
							const hasWt = Boolean(row.word_timings_json && row.word_timings_json !== '[]')
							if (!hasNorm && !hasFmt && !hasWt) continue
							insBlob.run(
								row.run_id,
								row.sample_id,
								encodeSampleScoreBlob({
									normAlignment: hasNorm ? JSON.parse(row.norm_alignment_json as string) : [],
									fmtAlignment: hasFmt ? JSON.parse(row.fmt_alignment_json as string) : [],
									wordTimings: hasWt ? JSON.parse(row.word_timings_json as string) : [],
								}),
							)
						}
					}
					this.db.run(`CREATE TABLE sample_scores_v2 (${SAMPLE_SCORES_V5_COLUMNS});`)
					this.db.run(`
						INSERT INTO sample_scores_v2 (
							run_id, sample_id, call_status, error_message, hyp_raw, hyp_normalized,
							norm_s, norm_d, norm_i, norm_n, norm_error_rate,
							fmt_s, fmt_d, fmt_i, fmt_n, fmt_error_rate, entity_total, entity_hits, tail3_exact_match,
							false_emission, has_looping, wall_elapsed_ms, engine_decode_ms, ttft_ms, wfc_median_ms,
							stable_latency_median_ms, endpoint_latency_ms, premature_cutoff, ne_formatted,
							ne_normalized, ext_metrics_json, audit_tag, audit_note
						)
						SELECT
							run_id, sample_id, call_status, error_message, hyp_raw, hyp_normalized,
							norm_s, norm_d, norm_i, norm_n, norm_error_rate,
							fmt_s, fmt_d, fmt_i, fmt_n, fmt_error_rate, entity_total, entity_hits, tail3_exact_match,
							false_emission, has_looping, wall_elapsed_ms, engine_decode_ms, ttft_ms, wfc_median_ms,
							stable_latency_median_ms, endpoint_latency_ms, premature_cutoff, ne_formatted,
							ne_normalized, ${extExpr}, audit_tag, audit_note
						FROM sample_scores;
					`)
					this.db.run('DROP TABLE sample_scores;')
					this.db.run('ALTER TABLE sample_scores_v2 RENAME TO sample_scores;')
				} else {
					this.db.run(`CREATE TABLE sample_scores (${SAMPLE_SCORES_V5_COLUMNS});`)
					this.db.run(SAMPLE_SCORE_BLOBS_DDL)
				}

				if (this.tableExists('run_slice_aggregates')) {
					const sliceCols = new Set(
						this.db
							.query<{ name: string }, []>('PRAGMA table_info(run_slice_aggregates)')
							.all()
							.map((c) => c.name),
					)
					const extExpr = sliceCols.has('ext_metrics_json') ? 'ext_metrics_json' : 'NULL'
					this.db.run(`CREATE TABLE run_slice_aggregates_v2 (${SLICE_AGGREGATES_V2_COLUMNS});`)
					this.db.run(`
						INSERT INTO run_slice_aggregates_v2 (
							run_id, slice_key, sample_count, speech_sample_count, failure_rate, empty_rate,
							norm_mer, fmt_mer, sub_rate, del_rate, ins_rate, entity_fnr, tail3_exact_match_rate,
							false_emission_rate, looping_rate, rtfx_throughput, rtfx_sample_p50, rtfx_sample_p95,
							rtfx_engine, ttft_p50_ms, ttft_p90_ms, ttft_p95_ms, ttft_p99_ms, wfc_p50_ms, wfc_p90_ms,
							wfc_p95_ms, stable_latency_p50_ms, stable_latency_p90_ms, stable_latency_p95_ms,
							stable_latency_p99_ms, endpoint_p50_ms, endpoint_p95_ms, premature_cutoff_rate,
							ne_formatted_mean, ne_normalized_mean, ext_metrics_json
						)
						SELECT
							run_id, slice_key, sample_count, speech_sample_count, failure_rate, empty_rate,
							norm_mer, fmt_mer, sub_rate, del_rate, ins_rate, entity_fnr, tail3_exact_match_rate,
							false_emission_rate, looping_rate, rtfx_throughput, rtfx_sample_p50, rtfx_sample_p95,
							rtfx_engine, ttft_p50_ms, ttft_p90_ms, ttft_p95_ms, ttft_p99_ms, wfc_p50_ms, wfc_p90_ms,
							wfc_p95_ms, stable_latency_p50_ms, stable_latency_p90_ms, stable_latency_p95_ms,
							stable_latency_p99_ms, endpoint_p50_ms, endpoint_p95_ms, premature_cutoff_rate,
							ne_formatted_mean, ne_normalized_mean, ${extExpr}
						FROM run_slice_aggregates;
					`)
					this.db.run('DROP TABLE run_slice_aggregates;')
					this.db.run('ALTER TABLE run_slice_aggregates_v2 RENAME TO run_slice_aggregates;')
				} else {
					this.db.run(`CREATE TABLE run_slice_aggregates (${SLICE_AGGREGATES_V2_COLUMNS});`)
				}

				if (this.tableExists('ai_evaluations')) {
					const aiCols = new Set(
						this.db
							.query<{ name: string }, []>('PRAGMA table_info(ai_evaluations)')
							.all()
							.map((c) => c.name),
					)
					const trackExpr = aiCols.has('track') ? 'track' : 'NULL'
					const hashExpr = aiCols.has('evidence_hash') ? 'evidence_hash' : 'NULL'
					const triggerExpr = aiCols.has('trigger_source') ? 'trigger_source' : "'manual'"
					this.db.run(`CREATE TABLE ai_evaluations_v2 (${AI_EVALUATIONS_V2_COLUMNS});`)
					this.db.run(`
						INSERT INTO ai_evaluations_v2 (
							eval_id, scope, target_id, track, evidence_hash, trigger_source, title, judge_model,
							status, verdict_level, headline, structured_json, markdown_report, error_message,
							elapsed_ms, evidence_path, created_at
						)
						SELECT
							eval_id, scope, target_id, ${trackExpr}, ${hashExpr}, ${triggerExpr}, title, judge_model,
							status, verdict_level, headline, structured_json, markdown_report, error_message,
							elapsed_ms, evidence_path, created_at
						FROM ai_evaluations;
					`)
					this.db.run('DROP TABLE ai_evaluations;')
					this.db.run('ALTER TABLE ai_evaluations_v2 RENAME TO ai_evaluations;')
				} else {
					this.db.run(`CREATE TABLE ai_evaluations (${AI_EVALUATIONS_V2_COLUMNS});`)
				}

				this.db.run(INDEXES_V5_DDL)
				this.db.run('PRAGMA user_version = 2;')
			})
			tx()
		} finally {
			this.db.run('PRAGMA foreign_keys = ON;')
		}

		const fkViolations = this.db
			.query<Record<string, unknown>, []>('PRAGMA foreign_key_check')
			.all()
		if (fkViolations.length > 0) {
			throw new Error(`SQLite foreign_key_check failed after v2 migration (${fkViolations.length})`)
		}
	}

	upsertDataset(card: DatasetCard, manifestPath: string, samples: ManifestSample[]): void {
		const insertDs = this.db.query(`
			INSERT INTO datasets (
				dataset_id, name, version, manifest_sha256, sample_count,
				speech_sample_count, non_speech_count, total_duration_ms, manifest_path, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(dataset_id) DO UPDATE SET
				name = excluded.name,
				version = excluded.version,
				manifest_sha256 = excluded.manifest_sha256,
				sample_count = excluded.sample_count,
				speech_sample_count = excluded.speech_sample_count,
				non_speech_count = excluded.non_speech_count,
				total_duration_ms = excluded.total_duration_ms,
				manifest_path = excluded.manifest_path
		`)
		const deleteSamples = this.db.query('DELETE FROM dataset_samples WHERE dataset_id = ?')
		const insertSample = this.db.query(`
			INSERT INTO dataset_samples (
				dataset_id, sample_id, tier, speaker_id, language, duration_ms, sample_rate,
				speech_onset_ms, speech_offset_ms, is_non_speech, tags_json, ground_truth_json,
				word_alignments_json, audio_rel_path, audio_sha256
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`)

		const tx = this.db.transaction(() => {
			insertDs.run(
				card.datasetId,
				card.name,
				card.version,
				card.manifestSha256,
				card.sampleCount,
				card.speechSampleCount,
				card.nonSpeechCount,
				card.totalDurationMs,
				manifestPath,
				card.createdAt,
			)
			deleteSamples.run(card.datasetId)
			for (const s of samples) {
				insertSample.run(
					card.datasetId,
					s.sampleId,
					s.tier,
					s.tags.speakerId,
					s.groundTruth.language,
					s.audio.durationMs,
					s.audio.sampleRate,
					s.audio.speechOnsetMs,
					s.audio.speechOffsetMs,
					s.groundTruth.isNonSpeechFixture ? 1 : 0,
					JSON.stringify(s.tags),
					JSON.stringify(s.groundTruth),
					JSON.stringify(s.wordAlignments),
					s.audio.relativePath,
					s.audio.sha256,
				)
			}
		})
		tx()
		this.writeSeq++
	}

	getDatasetManifestSha256(datasetId: string): string | null {
		const row = this.db
			.query<{ manifest_sha256: string }, [string]>(
				'SELECT manifest_sha256 FROM datasets WHERE dataset_id = ?',
			)
			.get(datasetId)
		return row?.manifest_sha256 ?? null
	}

	upsertProvider(adapter: AsrModelAdapter, defaultConfig: EvalInvokeConfig = {}): void {
		const now = new Date().toISOString()
		this.db
			.query(
				`
				INSERT INTO providers (
					provider_id, adapter_kind, display_name, model_name, model_version,
					location, capabilities_json, default_config_json, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(provider_id) DO UPDATE SET
					adapter_kind = excluded.adapter_kind,
					display_name = excluded.display_name,
					model_name = excluded.model_name,
					model_version = excluded.model_version,
					location = excluded.location,
					capabilities_json = excluded.capabilities_json,
					default_config_json = excluded.default_config_json,
					updated_at = excluded.updated_at
			`,
			)
			.run(
				adapter.providerId,
				adapter.adapterKind,
				adapter.displayName,
				adapter.modelName,
				adapter.modelVersion,
				adapter.location,
				JSON.stringify(adapter.capabilities),
				JSON.stringify(defaultConfig),
				now,
				now,
			)
		this.writeSeq++
	}

	listStoredProviders(): StoredProviderRecord[] {
		const rows = this.db
			.query<
				{
					provider_id: string
					adapter_kind: string
					display_name: string
					model_name: string
					model_version: string
					location: DeploymentLocation
					capabilities_json: string
					default_config_json: string
					created_at: string
					updated_at: string
				},
				[]
			>(
				`
				SELECT
					provider_id, adapter_kind, display_name, model_name, model_version,
					location, capabilities_json, default_config_json, created_at, updated_at
				FROM providers
				ORDER BY provider_id ASC
			`,
			)
			.all()
		return rows.map((row) => ({
			providerId: row.provider_id,
			adapterKind: row.adapter_kind,
			displayName: row.display_name,
			modelName: row.model_name,
			modelVersion: row.model_version,
			location: row.location,
			capabilities: JSON.parse(row.capabilities_json) as ProviderCapabilities,
			defaultConfig: JSON.parse(row.default_config_json) as EvalInvokeConfig,
			createdAt: row.created_at,
			updatedAt: row.updated_at,
		}))
	}

	insertRun(run: EvalRunRecord): void {
		const extractedParams = extractModelParams(run.invokeConfig, run.mode)
		const modelParamsKey = run.modelParamsKey ?? extractedParams.key
		const modelParams = run.modelParams ?? extractedParams.params

		let vocabId = run.vocabId ?? VOCAB_NONE_ID
		let vocabProvenance: VocabProvenance = run.vocabProvenance ?? 'none'
		const rawHw = run.invokeConfig.hotwords ?? []
		if (!run.vocabId && rawHw.length > 0) {
			const src = run.invokeConfig.hotwordSource
			const kind: VocabKind =
				src === 'suite_glossary'
					? 'suite_glossary'
					: src === 'suite_glossary+custom'
						? 'suite_glossary_plus_custom'
						: 'custom'
			const saved = this.upsertVocabVersion({
				datasetId: kind === 'custom' ? null : run.datasetId,
				kind,
				terms: rawHw,
				source: 'manual',
				setActive: false,
			})
			vocabId = saved.vocabId
			vocabProvenance = 'exact'
		} else if (vocabId === VOCAB_NONE_ID) {
			seedVocabNoneRow(this.db)
		}

		const dsCountRow = this.db
			.query<{ sample_count: number }, [string]>(
				'SELECT sample_count FROM datasets WHERE dataset_id = ?',
			)
			.get(run.datasetId)
		const dsCount = dsCountRow?.sample_count ?? 0
		const isFullSuite =
			run.isFullSuite !== undefined
				? run.isFullSuite
				: dsCount <= 0 || run.selectedSampleCount >= Math.ceil(dsCount * 0.9)

		this.db
			.query(
				`
				INSERT INTO eval_runs (
					run_id, dataset_id, provider_id, mode, group_id, selector_json, selected_sample_count,
					selected_samples_sha256, status, config_fingerprint, invoke_config_json,
					normalizer_version, semantic_judge_version, env_snapshot_json, batch_wall_ms, trace_dir, started_at,
					completed_at, scored_at, model_params_key, model_params_json, vocab_id, vocab_provenance, is_full_suite
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			`,
			)
			.run(
				run.runId,
				run.datasetId,
				run.providerId,
				run.mode,
				run.groupId ?? null,
				JSON.stringify(run.selector),
				run.selectedSampleCount,
				run.selectedSamplesSha256,
				run.status,
				run.configFingerprint,
				JSON.stringify(run.invokeConfig),
				run.normalizerVersion,
				run.semanticJudgeVersion ?? null,
				JSON.stringify(run.envSnapshot),
				run.batchWallMs,
				run.traceDir,
				run.startedAt,
				run.completedAt,
				run.scoredAt,
				modelParamsKey,
				JSON.stringify(modelParams),
				vocabId,
				vocabProvenance,
				isFullSuite ? 1 : 0,
			)
		this.writeSeq++
	}

	updateRunExecutionState(
		runId: string,
		status: EvalRunStatus,
		batchWallMs: number | null,
		envSnapshot: Record<string, unknown>,
	): void {
		this.db
			.query(
				`
				UPDATE eval_runs
				SET status = ?, batch_wall_ms = ?, env_snapshot_json = ?, completed_at = ?
				WHERE run_id = ?
			`,
			)
			.run(status, batchWallMs, JSON.stringify(envSnapshot), new Date().toISOString(), runId)
		this.writeSeq++
	}

	replaceRunScores(
		runId: string,
		normalizerVersion: string,
		sampleScores: SampleScoreRecord[],
		sliceAggregates: SliceAggregateRecord[],
		selectedSamplesSha256?: string,
		dimensions?: readonly RunDimensionRecord[],
	): void {
		const existingAudits = new Map<string, { tag: AuditTag | null; note: string | null }>()
		const auditRows = this.db
			.query<
				{ sample_id: string; audit_tag: AuditTag | null; audit_note: string | null },
				[string]
			>(
				'SELECT sample_id, audit_tag, audit_note FROM sample_scores WHERE run_id = ? AND (audit_tag IS NOT NULL OR audit_note IS NOT NULL)',
			)
			.all(runId)
		for (const row of auditRows) {
			existingAudits.set(row.sample_id, { tag: row.audit_tag, note: row.audit_note })
		}

		const delScores = this.db.query('DELETE FROM sample_scores WHERE run_id = ?')
		const delBlobs = this.db.query('DELETE FROM sample_score_blobs WHERE run_id = ?')
		const delAggs = this.db.query('DELETE FROM run_slice_aggregates WHERE run_id = ?')
		const insScore = this.db.query(`
			INSERT INTO sample_scores (
				run_id, sample_id, call_status, error_message, hyp_raw, hyp_normalized,
				norm_s, norm_d, norm_i, norm_n, norm_error_rate,
				fmt_s, fmt_d, fmt_i, fmt_n, fmt_error_rate, entity_total, entity_hits, tail3_exact_match,
				false_emission, has_looping, wall_elapsed_ms, engine_decode_ms, ttft_ms, wfc_median_ms,
				stable_latency_median_ms, endpoint_latency_ms, premature_cutoff, ne_formatted,
				ne_normalized, ext_metrics_json, audit_tag, audit_note
			) VALUES (
				?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?, ?
			)
		`)
		const insBlob = this.db.query(
			'INSERT INTO sample_score_blobs (run_id, sample_id, payload_zstd) VALUES (?, ?, ?)',
		)
		const insAgg = this.db.query(`
			INSERT INTO run_slice_aggregates (
				run_id, slice_key, sample_count, speech_sample_count, failure_rate, empty_rate,
				norm_mer, fmt_mer, sub_rate, del_rate, ins_rate, entity_fnr, tail3_exact_match_rate,
				false_emission_rate, looping_rate, rtfx_throughput, rtfx_sample_p50, rtfx_sample_p95,
				rtfx_engine, ttft_p50_ms, ttft_p90_ms, ttft_p95_ms, ttft_p99_ms, wfc_p50_ms, wfc_p90_ms,
				wfc_p95_ms, stable_latency_p50_ms, stable_latency_p90_ms, stable_latency_p95_ms,
				stable_latency_p99_ms, endpoint_p50_ms, endpoint_p95_ms, premature_cutoff_rate,
				ne_formatted_mean, ne_normalized_mean, ext_metrics_json
			) VALUES (
				?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?
			)
		`)
		const updRun = selectedSamplesSha256
			? this.db.query(
					'UPDATE eval_runs SET normalizer_version = ?, semantic_judge_version = ?, selected_samples_sha256 = ?, scored_at = ? WHERE run_id = ?',
				)
			: this.db.query(
					'UPDATE eval_runs SET normalizer_version = ?, semantic_judge_version = ?, scored_at = ? WHERE run_id = ?',
				)
		const updGroupSha = selectedSamplesSha256
			? this.db.query(
					'UPDATE eval_groups SET selected_samples_sha256 = ? WHERE group_id = (SELECT group_id FROM eval_runs WHERE run_id = ?) AND group_id IS NOT NULL',
				)
			: null
		const allSlice = sliceAggregates.find((a) => a.sliceKey === 'ALL')
		const semanticJudgeVersion = allSlice?.extMetrics?.semanticJudgeVersion ?? null
		const scoredAtIso = new Date().toISOString()
		const resolvedDimensions =
			dimensions ??
			computeRunDimensionsFromAggregates({
				runId,
				sliceAggregates,
				normalizerVersion,
				semanticPromptVersion: semanticJudgeVersion ?? undefined,
				computedAt: scoredAtIso,
			})
		const insDim = this.db.query(`
			INSERT INTO run_dimensions (
				run_id, dimension_id, slice_key, status, value, evaluator_version,
				evaluated_count, eligible_count, details_json, computed_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(run_id, dimension_id, slice_key) DO UPDATE SET
				status = excluded.status,
				value = excluded.value,
				evaluator_version = excluded.evaluator_version,
				evaluated_count = excluded.evaluated_count,
				eligible_count = excluded.eligible_count,
				details_json = excluded.details_json,
				computed_at = excluded.computed_at
		`)

		const tx = this.db.transaction(() => {
			delScores.run(runId)
			delBlobs.run(runId)
			delAggs.run(runId)
			for (const s of sampleScores) {
				const preserved = existingAudits.get(s.sampleId)
				insScore.run(
					runId,
					s.sampleId,
					s.callStatus,
					s.errorMessage,
					s.hypRaw,
					s.hypNormalized,
					s.normS,
					s.normD,
					s.normI,
					s.normN,
					s.normErrorRate,
					s.fmtS,
					s.fmtD,
					s.fmtI,
					s.fmtN,
					s.fmtErrorRate,
					s.entityTotal,
					s.entityHits,
					s.tail3ExactMatch,
					s.falseEmission,
					s.hasLooping,
					s.wallElapsedMs,
					s.engineDecodeMs,
					s.ttftMs,
					s.wfcMedianMs,
					s.stableLatencyMedianMs,
					s.endpointLatencyMs,
					s.prematureCutoff,
					s.neFormatted,
					s.neNormalized,
					s.extMetrics ? JSON.stringify(s.extMetrics) : null,
					s.auditTag ?? preserved?.tag ?? null,
					s.auditNote ?? preserved?.note ?? null,
				)
				if (s.normAlignment.length > 0 || s.fmtAlignment.length > 0 || s.wordTimings.length > 0) {
					insBlob.run(
						runId,
						s.sampleId,
						encodeSampleScoreBlob({
							normAlignment: s.normAlignment,
							fmtAlignment: s.fmtAlignment,
							wordTimings: s.wordTimings,
						}),
					)
				}
			}
			for (const a of sliceAggregates) {
				insAgg.run(
					runId,
					a.sliceKey,
					a.sampleCount,
					a.speechSampleCount,
					a.failureRate,
					a.emptyRate,
					a.normMer,
					a.fmtMer,
					a.subRate,
					a.delRate,
					a.insRate,
					a.entityFnr,
					a.tail3ExactMatchRate,
					a.falseEmissionRate,
					a.loopingRate,
					a.rtfxThroughput,
					a.rtfxSampleP50,
					a.rtfxSampleP95,
					a.rtfxEngine,
					a.ttftP50Ms,
					a.ttftP90Ms,
					a.ttftP95Ms,
					a.ttftP99Ms,
					a.wfcP50Ms,
					a.wfcP90Ms,
					a.wfcP95Ms,
					a.stableLatencyP50Ms,
					a.stableLatencyP90Ms,
					a.stableLatencyP95Ms,
					a.stableLatencyP99Ms,
					a.endpointP50Ms,
					a.endpointP95Ms,
					a.prematureCutoffRate,
					a.neFormattedMean,
					a.neNormalizedMean,
					a.extMetrics ? JSON.stringify(a.extMetrics) : null,
				)
			}
			for (const d of resolvedDimensions) {
				insDim.run(
					runId,
					d.dimensionId,
					d.sliceKey,
					d.status,
					d.value,
					d.evaluatorVersion,
					d.evaluatedCount,
					d.eligibleCount,
					JSON.stringify(d.details),
					d.computedAt,
				)
			}
			if (selectedSamplesSha256) {
				updRun.run(
					normalizerVersion,
					semanticJudgeVersion,
					selectedSamplesSha256,
					scoredAtIso,
					runId,
				)
				updGroupSha?.run(selectedSamplesSha256, runId)
			} else {
				updRun.run(normalizerVersion, semanticJudgeVersion, scoredAtIso, runId)
			}
		})
		tx()
		this.writeSeq++
	}

	/**
	 * Non-destructive single-dimension writer: upserts ONLY the specified dimension rows
	 * in run_dimensions without touching other dimensions, sample_scores, or sample_score_blobs.
	 */
	upsertRunDimensions(
		runId: string,
		dimensionId: string,
		records: readonly RunDimensionRecord[],
	): void {
		const delDim = this.db.query('DELETE FROM run_dimensions WHERE run_id = ? AND dimension_id = ?')
		const insDim = this.db.query(`
			INSERT INTO run_dimensions (
				run_id, dimension_id, slice_key, status, value, evaluator_version,
				evaluated_count, eligible_count, details_json, computed_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`)
		const tx = this.db.transaction(() => {
			delDim.run(runId, dimensionId)
			for (const d of records) {
				insDim.run(
					runId,
					dimensionId,
					d.sliceKey,
					d.status,
					d.value,
					d.evaluatorVersion,
					d.evaluatedCount,
					d.eligibleCount,
					JSON.stringify(d.details),
					d.computedAt,
				)
			}
		})
		tx()
		this.writeSeq++
	}

	/**
	 * Non-destructive update for semantic judging & audio arbitration:
	 * patches sample_scores.ext_metrics_json IN PLACE (never touching sample_score_blobs or audit_tag/audit_note!),
	 * upserts ONLY the affected dimension in run_dimensions, and updates slice aggregates.
	 */
	patchRunSampleExtMetricsAndDimensions(params: {
		runId: string
		sampleScores: readonly SampleScoreRecord[]
		sliceAggregates: readonly SliceAggregateRecord[]
		dimensionId: string
		dimensionRecords: readonly RunDimensionRecord[]
		semanticJudgeVersion?: string | null
	}): void {
		const updSampleExt = this.db.query(
			'UPDATE sample_scores SET ext_metrics_json = ? WHERE run_id = ? AND sample_id = ?',
		)
		const delAggs = this.db.query('DELETE FROM run_slice_aggregates WHERE run_id = ?')
		const insAgg = this.db.query(`
			INSERT INTO run_slice_aggregates (
				run_id, slice_key, sample_count, speech_sample_count, failure_rate, empty_rate,
				norm_mer, fmt_mer, sub_rate, del_rate, ins_rate, entity_fnr, tail3_exact_match_rate,
				false_emission_rate, looping_rate, rtfx_throughput, rtfx_sample_p50, rtfx_sample_p95,
				rtfx_engine, ttft_p50_ms, ttft_p90_ms, ttft_p95_ms, ttft_p99_ms, wfc_p50_ms, wfc_p90_ms,
				wfc_p95_ms, stable_latency_p50_ms, stable_latency_p90_ms, stable_latency_p95_ms,
				stable_latency_p99_ms, endpoint_p50_ms, endpoint_p95_ms, premature_cutoff_rate,
				ne_formatted_mean, ne_normalized_mean, ext_metrics_json
			) VALUES (
				?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?
			)
		`)
		const delDim = this.db.query('DELETE FROM run_dimensions WHERE run_id = ? AND dimension_id = ?')
		const insDim = this.db.query(`
			INSERT INTO run_dimensions (
				run_id, dimension_id, slice_key, status, value, evaluator_version,
				evaluated_count, eligible_count, details_json, computed_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`)
		const updRun = this.db.query(
			'UPDATE eval_runs SET semantic_judge_version = COALESCE(?, semantic_judge_version), scored_at = ? WHERE run_id = ?',
		)
		const allSlice = params.sliceAggregates.find((a) => a.sliceKey === 'ALL')
		const semVer = params.semanticJudgeVersion ?? allSlice?.extMetrics?.semanticJudgeVersion ?? null
		const nowIso = new Date().toISOString()

		const tx = this.db.transaction(() => {
			for (const s of params.sampleScores) {
				updSampleExt.run(
					s.extMetrics ? JSON.stringify(s.extMetrics) : null,
					params.runId,
					s.sampleId,
				)
			}
			delAggs.run(params.runId)
			for (const a of params.sliceAggregates) {
				insAgg.run(
					params.runId,
					a.sliceKey,
					a.sampleCount,
					a.speechSampleCount,
					a.failureRate,
					a.emptyRate,
					a.normMer,
					a.fmtMer,
					a.subRate,
					a.delRate,
					a.insRate,
					a.entityFnr,
					a.tail3ExactMatchRate,
					a.falseEmissionRate,
					a.loopingRate,
					a.rtfxThroughput,
					a.rtfxSampleP50,
					a.rtfxSampleP95,
					a.rtfxEngine,
					a.ttftP50Ms,
					a.ttftP90Ms,
					a.ttftP95Ms,
					a.ttftP99Ms,
					a.wfcP50Ms,
					a.wfcP90Ms,
					a.wfcP95Ms,
					a.stableLatencyP50Ms,
					a.stableLatencyP90Ms,
					a.stableLatencyP95Ms,
					a.stableLatencyP99Ms,
					a.endpointP50Ms,
					a.endpointP95Ms,
					a.prematureCutoffRate,
					a.neFormattedMean,
					a.neNormalizedMean,
					a.extMetrics ? JSON.stringify(a.extMetrics) : null,
				)
			}
			delDim.run(params.runId, params.dimensionId)
			for (const d of params.dimensionRecords) {
				insDim.run(
					params.runId,
					params.dimensionId,
					d.sliceKey,
					d.status,
					d.value,
					d.evaluatorVersion,
					d.evaluatedCount,
					d.eligibleCount,
					JSON.stringify(d.details),
					d.computedAt,
				)
			}
			updRun.run(semVer, nowIso, params.runId)
		})
		tx()
		this.writeSeq++
	}

	getRunDimensions(runId: string, sliceKey?: string): RunDimensionRecord[] {
		const rows = sliceKey
			? this.db
					.query<Record<string, unknown>, [string, string]>(
						'SELECT * FROM run_dimensions WHERE run_id = ? AND slice_key = ? ORDER BY dimension_id ASC',
					)
					.all(runId, sliceKey)
			: this.db
					.query<Record<string, unknown>, [string]>(
						'SELECT * FROM run_dimensions WHERE run_id = ? ORDER BY dimension_id ASC, CASE WHEN slice_key = "ALL" THEN 0 ELSE 1 END, slice_key ASC',
					)
					.all(runId)
		return rows.map((r) => this.mapRunDimensionRow(r))
	}

	listOverallRunDimensions(): Record<string, Record<string, RunDimensionRecord>> {
		const rows = this.db
			.query<Record<string, unknown>, []>("SELECT * FROM run_dimensions WHERE slice_key = 'ALL'")
			.all()
		const out: Record<string, Record<string, RunDimensionRecord>> = {}
		for (const row of rows) {
			const rec = this.mapRunDimensionRow(row)
			let bucket = out[rec.runId]
			if (!bucket) {
				bucket = {}
				out[rec.runId] = bucket
			}
			bucket[rec.dimensionId] = rec
		}
		return out
	}

	private mapRunDimensionRow(row: Record<string, unknown>): RunDimensionRecord {
		return {
			runId: String(row.run_id),
			dimensionId: String(row.dimension_id),
			sliceKey: String(row.slice_key),
			status: row.status as DimensionStatus,
			value: row.value !== null && row.value !== undefined ? Number(row.value) : null,
			evaluatorVersion: String(row.evaluator_version),
			evaluatedCount: Number(row.evaluated_count ?? 0),
			eligibleCount: Number(row.eligible_count ?? 0),
			details: row.details_json
				? (JSON.parse(String(row.details_json)) as Record<string, unknown>)
				: {},
			computedAt: String(row.computed_at),
		}
	}

	getRun(runId: string): EvalRunRecord | null {
		const row = this.db
			.query<Record<string, unknown>, [string]>('SELECT * FROM eval_runs WHERE run_id = ?')
			.get(runId)
		return row ? this.mapRunRow(row) : null
	}

	listRuns(): EvalRunRecord[] {
		const rows = this.db
			.query<Record<string, unknown>, []>('SELECT * FROM eval_runs ORDER BY started_at DESC')
			.all()
		return rows.map((r) => this.mapRunRow(r))
	}

	getSliceAggregates(runId: string): SliceAggregateRecord[] {
		const rows = this.db
			.query<Record<string, unknown>, [string]>(
				'SELECT * FROM run_slice_aggregates WHERE run_id = ? ORDER BY CASE WHEN slice_key = "ALL" THEN 0 ELSE 1 END, slice_key ASC',
			)
			.all(runId)
		return rows.map((r) => this.mapSliceAggregateRow(r))
	}

	listOverallSliceAggregates(): Record<string, SliceAggregateRecord> {
		const rows = this.db
			.query<Record<string, unknown>, []>(
				"SELECT * FROM run_slice_aggregates WHERE slice_key = 'ALL'",
			)
			.all()
		const out: Record<string, SliceAggregateRecord> = {}
		for (const row of rows) {
			const mapped = this.mapSliceAggregateRow(row)
			out[mapped.runId] = mapped
		}
		return out
	}

	listDatasetSliceAggregates(
		datasetId: string,
		slicePrefix = 'slice:',
	): Record<string, SliceAggregateRecord[]> {
		const rows = this.db
			.query<Record<string, unknown>, [string, string]>(
				`SELECT a.*
				 FROM run_slice_aggregates a
				 INNER JOIN eval_runs r ON r.run_id = a.run_id
				 WHERE r.dataset_id = ? AND a.slice_key LIKE ?
				 ORDER BY a.run_id ASC, a.slice_key ASC`,
			)
			.all(datasetId, `${slicePrefix}%`)
		const grouped: Record<string, SliceAggregateRecord[]> = {}
		for (const row of rows) {
			const mapped = this.mapSliceAggregateRow(row)
			const bucket = grouped[mapped.runId]
			if (bucket) bucket.push(mapped)
			else grouped[mapped.runId] = [mapped]
		}
		return grouped
	}

	listSliceAggregatesForAllRuns(): Record<string, SliceAggregateRecord[]> {
		const rows = this.db
			.query<Record<string, unknown>, []>(
				'SELECT * FROM run_slice_aggregates ORDER BY run_id ASC, CASE WHEN slice_key = "ALL" THEN 0 ELSE 1 END, slice_key ASC',
			)
			.all()
		const grouped: Record<string, SliceAggregateRecord[]> = {}
		for (const row of rows) {
			const mapped = this.mapSliceAggregateRow(row)
			const bucket = grouped[mapped.runId]
			if (bucket) bucket.push(mapped)
			else grouped[mapped.runId] = [mapped]
		}
		return grouped
	}

	private mapSliceAggregateRow(r: Record<string, unknown>): SliceAggregateRecord {
		return {
			runId: String(r.run_id),
			sliceKey: String(r.slice_key),
			sampleCount: Number(r.sample_count),
			speechSampleCount: Number(r.speech_sample_count),
			failureRate: Number(r.failure_rate),
			emptyRate: Number(r.empty_rate),
			normMer: r.norm_mer as number | null,
			fmtMer: r.fmt_mer as number | null,
			subRate: r.sub_rate as number | null,
			delRate: r.del_rate as number | null,
			insRate: r.ins_rate as number | null,
			entityFnr: r.entity_fnr as number | null,
			tail3ExactMatchRate: r.tail3_exact_match_rate as number | null,
			falseEmissionRate: r.false_emission_rate as number | null,
			loopingRate: r.looping_rate as number | null,
			rtfxThroughput: r.rtfx_throughput as number | null,
			rtfxSampleP50: r.rtfx_sample_p50 as number | null,
			rtfxSampleP95: r.rtfx_sample_p95 as number | null,
			rtfxEngine: r.rtfx_engine as number | null,
			ttftP50Ms: r.ttft_p50_ms as number | null,
			ttftP90Ms: r.ttft_p90_ms as number | null,
			ttftP95Ms: r.ttft_p95_ms as number | null,
			ttftP99Ms: r.ttft_p99_ms as number | null,
			wfcP50Ms: r.wfc_p50_ms as number | null,
			wfcP90Ms: r.wfc_p90_ms as number | null,
			wfcP95Ms: r.wfc_p95_ms as number | null,
			stableLatencyP50Ms: r.stable_latency_p50_ms as number | null,
			stableLatencyP90Ms: r.stable_latency_p90_ms as number | null,
			stableLatencyP95Ms: r.stable_latency_p95_ms as number | null,
			stableLatencyP99Ms: r.stable_latency_p99_ms as number | null,
			endpointP50Ms: r.endpoint_p50_ms as number | null,
			endpointP95Ms: r.endpoint_p95_ms as number | null,
			prematureCutoffRate: r.premature_cutoff_rate as number | null,
			neFormattedMean: r.ne_formatted_mean as number | null,
			neNormalizedMean: r.ne_normalized_mean as number | null,
			extMetrics: r.ext_metrics_json
				? (JSON.parse(String(r.ext_metrics_json)) as SliceExtMetrics)
				: null,
		}
	}

	updateSampleAudit(
		runId: string,
		sampleId: string,
		auditTag: AuditTag | null,
		auditNote: string | null,
	): boolean {
		const res = this.db
			.query(
				'UPDATE sample_scores SET audit_tag = ?, audit_note = ? WHERE run_id = ? AND sample_id = ?',
			)
			.run(auditTag, auditNote, runId, sampleId)
		if (res.changes > 0) this.writeSeq++
		return res.changes > 0
	}

	upsertGroup(group: EvalGroupRecord): void {
		this.db
			.query(
				`
				INSERT INTO eval_groups (
					group_id, name, description, dataset_id, selector_json, selected_samples_sha256,
					baseline_run_id, run_ids_json, status, created_at, completed_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(group_id) DO UPDATE SET
					name = excluded.name,
					description = excluded.description,
					baseline_run_id = excluded.baseline_run_id,
					run_ids_json = excluded.run_ids_json,
					status = excluded.status,
					completed_at = excluded.completed_at
			`,
			)
			.run(
				group.groupId,
				group.name,
				group.description,
				group.datasetId,
				JSON.stringify(group.selector),
				group.selectedSamplesSha256,
				group.baselineRunId,
				JSON.stringify(group.runIds),
				group.status,
				group.createdAt,
				group.completedAt,
			)
		this.writeSeq++
	}

	getGroup(groupId: string): EvalGroupRecord | null {
		const row = this.db
			.query<Record<string, unknown>, [string]>('SELECT * FROM eval_groups WHERE group_id = ?')
			.get(groupId)
		return row ? this.mapGroupRow(row) : null
	}

	listGroups(): EvalGroupRecord[] {
		const rows = this.db
			.query<Record<string, unknown>, []>('SELECT * FROM eval_groups ORDER BY created_at DESC')
			.all()
		return rows.map((r) => this.mapGroupRow(r))
	}

	insertAiEvaluation(record: AiEvaluationRecord, evidencePath: string): void {
		this.db
			.query(
				`
				INSERT INTO ai_evaluations (
					eval_id, scope, target_id, track, evidence_hash, trigger_source, title, judge_model,
					status, verdict_level, headline, structured_json, markdown_report, error_message,
					elapsed_ms, evidence_path, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			`,
			)
			.run(
				record.evalId,
				record.scope,
				record.targetId,
				record.track ?? null,
				record.evidenceHash ?? null,
				record.triggerSource ?? 'manual',
				record.title,
				record.judgeModel,
				record.status,
				record.verdictLevel,
				record.headline,
				record.structured ? JSON.stringify(record.structured) : null,
				record.markdownReport,
				record.errorMessage,
				record.elapsedMs,
				evidencePath,
				record.createdAt,
			)
		this.writeSeq++
	}

	completeAiEvaluation(params: {
		evalId: string
		status: 'completed' | 'failed'
		verdictLevel: string | null
		headline: string | null
		structured: AiEvaluationStructured | null
		markdownReport: string | null
		errorMessage: string | null
		elapsedMs: number
		evidenceHash?: string | null
	}): void {
		this.db
			.query(
				`
				UPDATE ai_evaluations
				SET status = ?, verdict_level = ?, headline = ?, structured_json = ?,
					markdown_report = ?, error_message = ?, elapsed_ms = ?,
					evidence_hash = COALESCE(?, evidence_hash)
				WHERE eval_id = ?
			`,
			)
			.run(
				params.status,
				params.verdictLevel,
				params.headline,
				params.structured ? JSON.stringify(params.structured) : null,
				params.markdownReport,
				params.errorMessage,
				params.elapsedMs,
				params.evidenceHash ?? null,
				params.evalId,
			)
		this.writeSeq++
	}

	getAiEvaluation(evalId: string): AiEvaluationRecord | null {
		const row = this.db
			.query<Record<string, unknown>, [string]>('SELECT * FROM ai_evaluations WHERE eval_id = ?')
			.get(evalId)
		return row ? this.mapAiEvalRow(row) : null
	}

	getLatestAiEvaluation(
		scope: AiEvaluationScope,
		targetId: string,
		track?: AiEvaluationTrack | null,
	): AiEvaluationRecord | null {
		const row =
			track !== undefined && track !== null
				? this.db
						.query<Record<string, unknown>, [string, string, string]>(
							'SELECT * FROM ai_evaluations WHERE scope = ? AND target_id = ? AND track = ? ORDER BY created_at DESC LIMIT 1',
						)
						.get(scope, targetId, track)
				: this.db
						.query<Record<string, unknown>, [string, string]>(
							'SELECT * FROM ai_evaluations WHERE scope = ? AND target_id = ? ORDER BY created_at DESC LIMIT 1',
						)
						.get(scope, targetId)
		return row ? this.mapAiEvalRow(row) : null
	}

	listAiEvaluations(filter?: {
		scope?: AiEvaluationScope
		targetId?: string
		track?: AiEvaluationTrack
	}): AiEvaluationRecord[] {
		const conditions: string[] = []
		const args: string[] = []
		if (filter?.scope) {
			conditions.push('scope = ?')
			args.push(filter.scope)
		}
		if (filter?.targetId) {
			conditions.push('target_id = ?')
			args.push(filter.targetId)
		}
		if (filter?.track) {
			conditions.push('track = ?')
			args.push(filter.track)
		}
		const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
		const rows = this.db
			.query<Record<string, unknown>, string[]>(
				`SELECT * FROM ai_evaluations ${whereClause} ORDER BY created_at DESC`,
			)
			.all(...args)
		return rows.map((r) => this.mapAiEvalRow(r))
	}

	insertPlaygroundSession(session: PlaygroundSessionRecord, audioPath: string): void {
		this.db
			.query(
				`
				INSERT INTO playground_sessions (
					session_id, title, source_kind, dataset_id, sample_id, duration_ms, sample_rate,
					audio_path, ref_formatted, ref_spoken, hotwords_json, outputs_json, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			`,
			)
			.run(
				session.sessionId,
				session.title,
				session.sourceKind,
				session.datasetId,
				session.sampleId,
				session.durationMs,
				session.sampleRate,
				audioPath,
				session.refFormatted,
				session.refSpoken,
				JSON.stringify(session.hotwords),
				JSON.stringify(session.outputs),
				session.createdAt,
			)
		this.writeSeq++
	}

	getPlaygroundSession(
		sessionId: string,
	): { session: PlaygroundSessionRecord; audioPath: string } | null {
		const row = this.db
			.query<Record<string, unknown>, [string]>(
				'SELECT * FROM playground_sessions WHERE session_id = ?',
			)
			.get(sessionId)
		return row ? { session: this.mapPlaygroundRow(row), audioPath: String(row.audio_path) } : null
	}

	listPlaygroundSessions(limit = 50): PlaygroundSessionRecord[] {
		const rows = this.db
			.query<Record<string, unknown>, [number]>(
				'SELECT * FROM playground_sessions ORDER BY created_at DESC LIMIT ?',
			)
			.all(limit)
		return rows.map((r) => this.mapPlaygroundRow(r))
	}

	getSampleScores(runId: string, options?: { includeAlignments?: boolean }): SampleScoreRecord[] {
		const includeAlignments = options?.includeAlignments ?? true
		const rows = includeAlignments
			? this.db
					.query<Record<string, unknown>, [string]>(
						`SELECT s.*, b.payload_zstd AS __payload_zstd
						 FROM sample_scores s
						 LEFT JOIN sample_score_blobs b ON b.run_id = s.run_id AND b.sample_id = s.sample_id
						 WHERE s.run_id = ?
						 ORDER BY COALESCE(s.norm_error_rate, -1) DESC, s.sample_id ASC`,
					)
					.all(runId)
			: this.db
					.query<Record<string, unknown>, [string]>(
						'SELECT * FROM sample_scores WHERE run_id = ? ORDER BY COALESCE(norm_error_rate, -1) DESC, sample_id ASC',
					)
					.all(runId)
		return rows.map((r) => this.mapSampleScoreRow(r, includeAlignments))
	}

	getSampleScore(runId: string, sampleId: string): SampleScoreRecord | null {
		const row = this.db
			.query<Record<string, unknown>, [string, string]>(
				`SELECT s.*, b.payload_zstd AS __payload_zstd
				 FROM sample_scores s
				 LEFT JOIN sample_score_blobs b ON b.run_id = s.run_id AND b.sample_id = s.sample_id
				 WHERE s.run_id = ? AND s.sample_id = ?`,
			)
			.get(runId, sampleId)
		return row ? this.mapSampleScoreRow(row, true) : null
	}

	getSampleScoresAcrossRuns(
		datasetId: string,
		sampleId: string,
		options?: { includeAlignments?: boolean },
	): CaseCrossRunOutcome[] {
		const includeAlignments = options?.includeAlignments ?? true
		const blobSelect = includeAlignments ? ', b.payload_zstd AS __payload_zstd' : ''
		const blobJoin = includeAlignments
			? 'LEFT JOIN sample_score_blobs b ON b.run_id = s.run_id AND b.sample_id = s.sample_id'
			: ''
		const rows = this.db
			.query<Record<string, unknown>, [string, string]>(
				`
				SELECT
					s.*${blobSelect},
					r.dataset_id AS __r_dataset_id,
					r.provider_id AS __r_provider_id,
					r.mode AS __r_mode,
					r.group_id AS __r_group_id,
					r.selector_json AS __r_selector_json,
					r.selected_sample_count AS __r_selected_sample_count,
					r.selected_samples_sha256 AS __r_selected_samples_sha256,
					r.status AS __r_status,
					r.config_fingerprint AS __r_config_fingerprint,
					r.invoke_config_json AS __r_invoke_config_json,
					r.normalizer_version AS __r_normalizer_version,
					r.semantic_judge_version AS __r_semantic_judge_version,
					r.env_snapshot_json AS __r_env_snapshot_json,
					r.batch_wall_ms AS __r_batch_wall_ms,
					r.trace_dir AS __r_trace_dir,
					r.started_at AS __r_started_at,
					r.completed_at AS __r_completed_at,
					r.scored_at AS __r_scored_at
				FROM sample_scores s
				${blobJoin}
				INNER JOIN eval_runs r ON r.run_id = s.run_id
				WHERE r.dataset_id = ? AND s.sample_id = ?
				ORDER BY r.started_at DESC, r.run_id DESC
			`,
			)
			.all(datasetId, sampleId)
		return rows.map((row) => ({
			run: this.mapRunRow({
				run_id: row.run_id,
				dataset_id: row.__r_dataset_id,
				provider_id: row.__r_provider_id,
				mode: row.__r_mode,
				group_id: row.__r_group_id,
				selector_json: row.__r_selector_json,
				selected_sample_count: row.__r_selected_sample_count,
				selected_samples_sha256: row.__r_selected_samples_sha256,
				status: row.__r_status,
				config_fingerprint: row.__r_config_fingerprint,
				invoke_config_json: row.__r_invoke_config_json,
				normalizer_version: row.__r_normalizer_version,
				semantic_judge_version: row.__r_semantic_judge_version,
				env_snapshot_json: row.__r_env_snapshot_json,
				batch_wall_ms: row.__r_batch_wall_ms,
				trace_dir: row.__r_trace_dir,
				started_at: row.__r_started_at,
				completed_at: row.__r_completed_at,
				scored_at: row.__r_scored_at,
			}),
			score: this.mapSampleScoreRow(row, includeAlignments),
		}))
	}

	private mapSampleScoreRow(
		r: Record<string, unknown>,
		includeAlignments = true,
	): SampleScoreRecord {
		const decoded = includeAlignments
			? decodeSampleScoreBlob(r.__payload_zstd as Uint8Array | ArrayBuffer | null | undefined)
			: { normAlignment: [], fmtAlignment: [], wordTimings: [] }
		return {
			runId: String(r.run_id),
			sampleId: String(r.sample_id),
			callStatus: r.call_status as SampleScoreRecord['callStatus'],
			errorMessage: (r.error_message as string | null) ?? null,
			hypRaw: (r.hyp_raw as string | null) ?? null,
			hypNormalized: (r.hyp_normalized as string | null) ?? null,
			normAlignment: decoded.normAlignment,
			fmtAlignment: decoded.fmtAlignment,
			normS: r.norm_s as number | null,
			normD: r.norm_d as number | null,
			normI: r.norm_i as number | null,
			normN: r.norm_n as number | null,
			normErrorRate: r.norm_error_rate as number | null,
			fmtS: r.fmt_s as number | null,
			fmtD: r.fmt_d as number | null,
			fmtI: r.fmt_i as number | null,
			fmtN: r.fmt_n as number | null,
			fmtErrorRate: r.fmt_error_rate as number | null,
			entityTotal: Number(r.entity_total ?? 0),
			entityHits: Number(r.entity_hits ?? 0),
			tail3ExactMatch: r.tail3_exact_match as number | null,
			falseEmission: Number(r.false_emission ?? 0),
			hasLooping: Number(r.has_looping ?? 0),
			wallElapsedMs: r.wall_elapsed_ms as number | null,
			engineDecodeMs: r.engine_decode_ms as number | null,
			ttftMs: r.ttft_ms as number | null,
			wfcMedianMs: r.wfc_median_ms as number | null,
			stableLatencyMedianMs: r.stable_latency_median_ms as number | null,
			endpointLatencyMs: r.endpoint_latency_ms as number | null,
			prematureCutoff: Number(r.premature_cutoff ?? 0),
			neFormatted: r.ne_formatted as number | null,
			neNormalized: r.ne_normalized as number | null,
			wordTimings: decoded.wordTimings,
			extMetrics: r.ext_metrics_json
				? (JSON.parse(String(r.ext_metrics_json)) as SampleExtMetrics)
				: null,
			auditTag: (r.audit_tag as AuditTag | null) ?? null,
			auditNote: (r.audit_note as string | null) ?? null,
		}
	}

	listDatasetNotes(): Record<string, { note: string; updatedAt: string }> {
		const rows = this.db
			.query<{ dataset_id: string; note: string; updated_at: string }, []>(
				'SELECT dataset_id, note, updated_at FROM dataset_notes',
			)
			.all()
		const out: Record<string, { note: string; updatedAt: string }> = {}
		for (const row of rows) {
			out[row.dataset_id] = { note: row.note, updatedAt: row.updated_at }
		}
		return out
	}

	upsertDatasetNote(
		datasetId: string,
		note: string,
	): { datasetId: string; note: string; updatedAt: string } {
		const clean = note.trim().slice(0, 4000)
		const updatedAt = new Date().toISOString()
		this.db
			.query(
				`INSERT INTO dataset_notes (dataset_id, note, updated_at)
				 VALUES (?, ?, ?)
				 ON CONFLICT(dataset_id) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at`,
			)
			.run(datasetId, clean, updatedAt)
		this.writeSeq++
		return { datasetId, note: clean, updatedAt }
	}

	private mapVocabRow(row: Record<string, unknown>): VocabVersionRecord {
		return {
			vocabId: String(row.vocab_id),
			datasetId: (row.dataset_id as string | null) ?? null,
			kind: row.kind as VocabKind,
			versionLabel: String(row.version_label),
			contentSha256: String(row.content_sha256),
			termCount: Number(row.term_count),
			hasLangBuckets: Number(row.has_lang_buckets) > 0,
			terms: JSON.parse(String(row.terms_json || '[]')) as string[],
			...(row.entries_json
				? { entries: JSON.parse(String(row.entries_json)) as SuiteGlossaryEntry[] }
				: {}),
			source: row.source as VocabVersionRecord['source'],
			modelUsed: String(row.model_used ?? ''),
			summary: String(row.summary ?? ''),
			isActive: Number(row.is_active) > 0,
			createdAt: String(row.created_at),
		}
	}

	getVocabVersion(vocabId: string): VocabVersionRecord | null {
		const row = this.db
			.query<Record<string, unknown>, [string]>('SELECT * FROM vocab_versions WHERE vocab_id = ?')
			.get(vocabId)
		return row ? this.mapVocabRow(row) : null
	}

	getActiveVocabVersion(datasetId: string): VocabVersionRecord | null {
		const row = this.db
			.query<Record<string, unknown>, [string]>(
				'SELECT * FROM vocab_versions WHERE dataset_id = ? AND is_active = 1 LIMIT 1',
			)
			.get(datasetId)
		return row ? this.mapVocabRow(row) : null
	}

	listVocabVersions(datasetId?: string): VocabVersionRecord[] {
		const rows = datasetId
			? this.db
					.query<Record<string, unknown>, [string]>(
						'SELECT * FROM vocab_versions WHERE dataset_id = ? ORDER BY is_active DESC, created_at DESC',
					)
					.all(datasetId)
			: this.db
					.query<Record<string, unknown>, []>(
						"SELECT * FROM vocab_versions ORDER BY CASE WHEN vocab_id = 'none' THEN 0 ELSE 1 END, dataset_id ASC, is_active DESC, created_at DESC",
					)
					.all()
		return rows.map((r) => this.mapVocabRow(r))
	}

	upsertVocabVersion(input: {
		datasetId: string | null
		kind: VocabKind
		terms: readonly string[]
		entries?: readonly SuiteGlossaryEntry[]
		versionLabel?: string
		source: 'none' | 'manual' | 'ai' | 'legacy_inferred'
		summary?: string
		modelUsed?: string
		setActive?: boolean
		createdAt?: string
	}): VocabVersionRecord {
		const snap = buildVocabSnapshotHash(
			input.terms.slice(0, SUITE_GLOSSARY_MAX_TERMS),
			input.entries,
		)
		if (snap.terms.length === 0 || input.kind === 'none') {
			seedVocabNoneRow(this.db)
			return this.getVocabVersion(VOCAB_NONE_ID)!
		}
		const targetDatasetId = input.kind === 'custom' ? null : input.datasetId
		const vocabId = computeVocabId(input.kind, targetDatasetId, snap.contentSha256)
		const summary = (input.summary ?? '').trim().slice(0, 600)
		const modelUsed = (input.modelUsed ?? '').trim().slice(0, 120)
		const createdAt = input.createdAt || new Date().toISOString()
		const shouldActivate = Boolean(input.setActive && targetDatasetId)

		const existing = this.getVocabVersion(vocabId)
		const defaultLabel =
			input.versionLabel?.trim() ||
			existing?.versionLabel ||
			(input.kind === 'custom'
				? `Custom (${snap.terms.length}t)`
				: input.kind === 'suite_glossary_plus_custom'
					? `Glossary+ (${snap.terms.length}t)`
					: 'v1.0.0')

		const tx = this.db.transaction(() => {
			if (shouldActivate && targetDatasetId) {
				this.db
					.query('UPDATE vocab_versions SET is_active = 0 WHERE dataset_id = ? AND is_active = 1')
					.run(targetDatasetId)
			}
			this.db
				.query(
					`
					INSERT INTO vocab_versions (
						vocab_id, dataset_id, kind, version_label, content_sha256, term_count,
						has_lang_buckets, terms_json, entries_json, source, model_used, summary,
						is_active, created_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
					ON CONFLICT(vocab_id) DO UPDATE SET
						version_label = COALESCE(NULLIF(excluded.version_label, ''), vocab_versions.version_label),
						entries_json = COALESCE(excluded.entries_json, vocab_versions.entries_json),
						has_lang_buckets = MAX(vocab_versions.has_lang_buckets, excluded.has_lang_buckets),
						source = CASE WHEN excluded.source = 'legacy_inferred' THEN vocab_versions.source ELSE excluded.source END,
						model_used = CASE WHEN excluded.model_used != '' THEN excluded.model_used ELSE vocab_versions.model_used END,
						summary = CASE WHEN excluded.summary != '' THEN excluded.summary ELSE vocab_versions.summary END,
						is_active = CASE WHEN ? = 1 THEN 1 ELSE vocab_versions.is_active END
				`,
				)
				.run(
					vocabId,
					targetDatasetId,
					input.kind,
					defaultLabel,
					snap.contentSha256,
					snap.terms.length,
					snap.hasLangBuckets ? 1 : 0,
					JSON.stringify(snap.terms),
					input.entries && input.entries.length > 0 ? JSON.stringify(input.entries) : null,
					input.source,
					modelUsed,
					summary,
					shouldActivate ? 1 : 0,
					createdAt,
					shouldActivate ? 1 : 0,
				)
		})
		tx()
		this.writeSeq++
		return this.getVocabVersion(vocabId)!
	}

	listDatasetGlossaries(): Record<string, DatasetGlossaryRecord> {
		const rows = this.db
			.query<Record<string, unknown>, []>(
				'SELECT * FROM vocab_versions WHERE dataset_id IS NOT NULL AND is_active = 1',
			)
			.all()
		const out: Record<string, DatasetGlossaryRecord> = {}
		for (const row of rows) {
			const v = this.mapVocabRow(row)
			if (!v.datasetId) continue
			out[v.datasetId] = {
				datasetId: v.datasetId,
				terms: v.terms,
				source: v.source === 'ai' ? 'ai' : 'manual',
				summary: v.summary,
				modelUsed: v.modelUsed,
				updatedAt: v.createdAt,
			}
		}
		return out
	}

	getDatasetGlossary(datasetId: string): DatasetGlossaryRecord | null {
		const v = this.getActiveVocabVersion(datasetId)
		if (!v || !v.datasetId) return null
		return {
			datasetId: v.datasetId,
			terms: v.terms,
			source: v.source === 'ai' ? 'ai' : 'manual',
			summary: v.summary,
			modelUsed: v.modelUsed,
			updatedAt: v.createdAt,
		}
	}

	upsertDatasetGlossary(input: {
		datasetId: string
		terms: readonly string[]
		entries?: readonly SuiteGlossaryEntry[]
		versionLabel?: string
		source: 'ai' | 'manual'
		summary?: string
		modelUsed?: string
	}): DatasetGlossaryRecord {
		const saved = this.upsertVocabVersion({
			datasetId: input.datasetId,
			kind: 'suite_glossary',
			terms: input.terms,
			entries: input.entries,
			versionLabel: input.versionLabel,
			source: input.source,
			summary: input.summary,
			modelUsed: input.modelUsed,
			setActive: true,
		})
		return {
			datasetId: input.datasetId,
			terms: saved.terms,
			source: input.source,
			summary: saved.summary,
			modelUsed: saved.modelUsed,
			updatedAt: saved.createdAt,
		}
	}

	deleteDatasetGlossary(datasetId: string): boolean {
		const res = this.db
			.query('UPDATE vocab_versions SET is_active = 0 WHERE dataset_id = ? AND is_active = 1')
			.run(datasetId)
		if (res.changes > 0) this.writeSeq++
		return res.changes > 0
	}

	listExcludedRunIds(): string[] {
		return this.db
			.query<{ run_id: string }, []>(
				'SELECT run_id FROM model_excluded_runs ORDER BY excluded_at DESC',
			)
			.all()
			.map((row) => row.run_id)
	}

	setRunExcluded(runId: string, excluded: boolean): string[] {
		if (excluded) {
			this.db
				.query(
					`INSERT INTO model_excluded_runs (run_id, excluded_at)
					 VALUES (?, ?)
					 ON CONFLICT(run_id) DO UPDATE SET excluded_at = excluded.excluded_at`,
				)
				.run(runId, new Date().toISOString())
		} else {
			this.db.query('DELETE FROM model_excluded_runs WHERE run_id = ?').run(runId)
		}
		this.writeSeq++
		return this.listExcludedRunIds()
	}

	getSemanticJudgmentMap(
		promptVersion?: string,
		judgeModel?: string,
	): Map<string, SemanticJudgmentRecord> {
		const rows =
			promptVersion && judgeModel
				? this.db
						.query<Record<string, unknown>, [string, string]>(
							'SELECT * FROM semantic_judgments WHERE prompt_version = ? AND judge_model = ?',
						)
						.all(promptVersion, judgeModel)
				: promptVersion
					? this.db
							.query<Record<string, unknown>, [string]>(
								'SELECT * FROM semantic_judgments WHERE prompt_version = ?',
							)
							.all(promptVersion)
					: this.db.query<Record<string, unknown>, []>('SELECT * FROM semantic_judgments').all()
		const map = new Map<string, SemanticJudgmentRecord>()
		for (const row of rows) {
			const rec: SemanticJudgmentRecord = {
				pairHash: String(row.pair_hash),
				judgeModel: String(row.judge_model),
				promptVersion: String(row.prompt_version),
				severity: row.severity as SemanticJudgeSeverity,
				semWeight: Number(row.sem_weight),
				suspectedDirtyGt: Number(row.suspected_dirty_gt) > 0,
				reason: String(row.reason ?? ''),
				judgedAt: String(row.judged_at),
			}
			map.set(rec.pairHash, rec)
		}
		return map
	}

	upsertSemanticJudgments(records: readonly SemanticJudgmentRecord[]): void {
		if (records.length === 0) return
		const stmt = this.db.query(`
			INSERT INTO semantic_judgments (
				pair_hash, judge_model, prompt_version, severity, sem_weight, suspected_dirty_gt, reason, judged_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(pair_hash) DO UPDATE SET
				judge_model = excluded.judge_model,
				prompt_version = excluded.prompt_version,
				severity = excluded.severity,
				sem_weight = excluded.sem_weight,
				suspected_dirty_gt = excluded.suspected_dirty_gt,
				reason = excluded.reason,
				judged_at = excluded.judged_at
		`)
		const tx = this.db.transaction(() => {
			for (const r of records) {
				stmt.run(
					r.pairHash,
					r.judgeModel,
					r.promptVersion,
					r.severity,
					r.semWeight,
					r.suspectedDirtyGt ? 1 : 0,
					r.reason,
					r.judgedAt,
				)
			}
		})
		tx()
		this.writeSeq++
	}

	getSemanticCacheStats(): {
		totalCached: number
		bySeverity: Record<SemanticJudgeSeverity, number>
		dirtyGtCount: number
	} {
		const bySeverity: Record<SemanticJudgeSeverity, number> = {
			equivalent: 0,
			minor: 0,
			moderate: 0,
			critical: 0,
		}
		const rows = this.db
			.query<{ severity: SemanticJudgeSeverity; cnt: number; dirty: number }, []>(
				'SELECT severity, COUNT(*) AS cnt, SUM(suspected_dirty_gt) AS dirty FROM semantic_judgments GROUP BY severity',
			)
			.all()
		let totalCached = 0
		let dirtyGtCount = 0
		for (const row of rows) {
			if (row.severity in bySeverity) {
				bySeverity[row.severity] = Number(row.cnt)
			}
			totalCached += Number(row.cnt)
			dirtyGtCount += Number(row.dirty ?? 0)
		}
		return { totalCached, bySeverity, dirtyGtCount }
	}

	getAudioArbitrationMap(promptVersion?: string): Map<string, AudioArbitrationRecord> {
		const rows = promptVersion
			? this.db
					.query<Record<string, unknown>, [string]>(
						'SELECT * FROM audio_arbitrations WHERE prompt_version = ?',
					)
					.all(promptVersion)
			: this.db.query<Record<string, unknown>, []>('SELECT * FROM audio_arbitrations').all()
		const map = new Map<string, AudioArbitrationRecord>()
		for (const row of rows) {
			let severityProbs: Record<SemanticJudgeSeverity, number> = {
				equivalent: 0,
				minor: 0,
				moderate: 0,
				critical: 0,
			}
			try {
				const parsed = JSON.parse(String(row.severity_probs_json ?? '{}')) as Record<
					string,
					unknown
				>
				severityProbs = {
					equivalent: Number(parsed.equivalent ?? 0),
					minor: Number(parsed.minor ?? 0),
					moderate: Number(parsed.moderate ?? 0),
					critical: Number(parsed.critical ?? 0),
				}
			} catch {
				// Keep zeroed defaults if JSON is malformed.
			}
			const rec: AudioArbitrationRecord = {
				arbHash: String(row.arb_hash),
				datasetId: String(row.dataset_id),
				sampleId: String(row.sample_id),
				audioSha256: String(row.audio_sha256),
				judgeModel: String(row.judge_model),
				promptVersion: String(row.prompt_version),
				audioSeverity: row.audio_severity as SemanticJudgeSeverity,
				audioSeverityProb: Number(row.audio_severity_prob),
				severityProbs,
				hypFaithfulness: Number(row.hyp_faithfulness),
				faithfulnessConfidence: Number(row.faithfulness_confidence),
				dirtyGtProb: Number(row.dirty_gt_prob),
				nonSpeechHallucinationProb: Number(row.non_speech_hallucination_prob),
				outcome: row.outcome as AudioArbitrationOutcome,
				inputTokens:
					row.input_tokens !== null && row.input_tokens !== undefined
						? Number(row.input_tokens)
						: null,
				elapsedMs:
					row.elapsed_ms !== null && row.elapsed_ms !== undefined ? Number(row.elapsed_ms) : null,
				arbitratedAt: String(row.arbitrated_at),
			}
			map.set(rec.arbHash, rec)
		}
		return map
	}

	upsertAudioArbitrations(records: readonly AudioArbitrationRecord[]): void {
		if (records.length === 0) return
		const stmt = this.db.query(`
			INSERT INTO audio_arbitrations (
				arb_hash, dataset_id, sample_id, audio_sha256, judge_model, prompt_version,
				audio_severity, audio_severity_prob, severity_probs_json,
				hyp_faithfulness, faithfulness_confidence, dirty_gt_prob, non_speech_hallucination_prob,
				outcome, input_tokens, elapsed_ms, arbitrated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(arb_hash) DO UPDATE SET
				dataset_id = excluded.dataset_id,
				sample_id = excluded.sample_id,
				audio_sha256 = excluded.audio_sha256,
				judge_model = excluded.judge_model,
				prompt_version = excluded.prompt_version,
				audio_severity = excluded.audio_severity,
				audio_severity_prob = excluded.audio_severity_prob,
				severity_probs_json = excluded.severity_probs_json,
				hyp_faithfulness = excluded.hyp_faithfulness,
				faithfulness_confidence = excluded.faithfulness_confidence,
				dirty_gt_prob = excluded.dirty_gt_prob,
				non_speech_hallucination_prob = excluded.non_speech_hallucination_prob,
				outcome = excluded.outcome,
				input_tokens = excluded.input_tokens,
				elapsed_ms = excluded.elapsed_ms,
				arbitrated_at = excluded.arbitrated_at
		`)
		const tx = this.db.transaction(() => {
			for (const r of records) {
				stmt.run(
					r.arbHash,
					r.datasetId,
					r.sampleId,
					r.audioSha256,
					r.judgeModel,
					r.promptVersion,
					r.audioSeverity,
					r.audioSeverityProb,
					JSON.stringify(r.severityProbs),
					r.hypFaithfulness,
					r.faithfulnessConfidence,
					r.dirtyGtProb,
					r.nonSpeechHallucinationProb,
					r.outcome,
					r.inputTokens,
					r.elapsedMs,
					r.arbitratedAt,
				)
			}
		})
		tx()
		this.writeSeq++
	}

	getAudioArbitrationStats(): {
		totalCached: number
		byOutcome: Record<AudioArbitrationOutcome, number>
		avgFaithfulness: number | null
		confirmedDirtyGtCount: number
	} {
		const byOutcome: Record<AudioArbitrationOutcome, number> = {
			gt_defective_hyp_faithful: 0,
			phonetic_equivalent: 0,
			gt_defective_contains_speech: 0,
			confirmed_hallucination: 0,
			confirmed_error: 0,
			inconclusive: 0,
		}
		const rows = this.db
			.query<{ outcome: AudioArbitrationOutcome; cnt: number }, []>(
				'SELECT outcome, COUNT(*) AS cnt FROM audio_arbitrations GROUP BY outcome',
			)
			.all()
		let totalCached = 0
		for (const row of rows) {
			if (row.outcome in byOutcome) {
				byOutcome[row.outcome] = Number(row.cnt)
			}
			totalCached += Number(row.cnt)
		}
		const agg = this.db
			.query<{ avg_faith: number | null }, []>(
				'SELECT AVG(hyp_faithfulness) AS avg_faith FROM audio_arbitrations',
			)
			.get()
		const confirmedDirtyGtCount =
			byOutcome.gt_defective_hyp_faithful + byOutcome.gt_defective_contains_speech
		return {
			totalCached,
			byOutcome,
			avgFaithfulness:
				agg?.avg_faith !== null && agg?.avg_faith !== undefined
					? Number(Number(agg.avg_faith).toFixed(3))
					: null,
			confirmedDirtyGtCount,
		}
	}

	close(): void {
		this.db.close()
	}

	private mapRunRow(row: Record<string, unknown>): EvalRunRecord {
		const invokeConfig = JSON.parse(String(row.invoke_config_json)) as EvalInvokeConfig
		const mode = row.mode as EvalMode
		const fallbackParams = extractModelParams(invokeConfig, mode)
		return {
			runId: String(row.run_id),
			datasetId: String(row.dataset_id),
			providerId: String(row.provider_id),
			mode,
			groupId: (row.group_id as string | null) ?? null,
			selector: JSON.parse(String(row.selector_json)) as DatasetRunSelector,
			selectedSampleCount: Number(row.selected_sample_count),
			selectedSamplesSha256: String(row.selected_samples_sha256),
			status: row.status as EvalRunStatus,
			configFingerprint: String(row.config_fingerprint),
			invokeConfig,
			normalizerVersion: String(row.normalizer_version),
			semanticJudgeVersion: (row.semantic_judge_version as string | null) ?? null,
			envSnapshot: JSON.parse(String(row.env_snapshot_json)) as Record<string, unknown>,
			batchWallMs: (row.batch_wall_ms as number | null) ?? null,
			traceDir: String(row.trace_dir),
			startedAt: String(row.started_at),
			completedAt: (row.completed_at as string | null) ?? null,
			scoredAt: (row.scored_at as string | null) ?? null,
			modelParamsKey: row.model_params_key ? String(row.model_params_key) : fallbackParams.key,
			modelParams: row.model_params_json
				? (JSON.parse(String(row.model_params_json)) as Record<string, string | number | boolean>)
				: fallbackParams.params,
			vocabId: row.vocab_id ? String(row.vocab_id) : VOCAB_NONE_ID,
			vocabProvenance: (row.vocab_provenance as VocabProvenance | undefined) ?? 'none',
			isFullSuite: row.is_full_suite !== undefined ? Number(row.is_full_suite) > 0 : true,
		}
	}

	private mapGroupRow(row: Record<string, unknown>): EvalGroupRecord {
		return {
			groupId: String(row.group_id),
			name: String(row.name),
			description: String(row.description),
			datasetId: String(row.dataset_id),
			selector: JSON.parse(String(row.selector_json)) as DatasetRunSelector,
			selectedSamplesSha256: String(row.selected_samples_sha256),
			baselineRunId: (row.baseline_run_id as string | null) ?? null,
			runIds: JSON.parse(String(row.run_ids_json)) as string[],
			status: row.status as EvalGroupRecord['status'],
			createdAt: String(row.created_at),
			completedAt: (row.completed_at as string | null) ?? null,
		}
	}

	private mapAiEvalRow(row: Record<string, unknown>): AiEvaluationRecord {
		return {
			evalId: String(row.eval_id),
			scope: row.scope as AiEvaluationScope,
			targetId: String(row.target_id),
			track: (row.track as AiEvaluationTrack | null) ?? null,
			evidenceHash: (row.evidence_hash as string | null) ?? null,
			triggerSource: (row.trigger_source as AiTriggerSource | undefined) ?? 'manual',
			title: String(row.title),
			judgeModel: String(row.judge_model),
			status: row.status as AiEvaluationRecord['status'],
			verdictLevel: (row.verdict_level as string | null) ?? null,
			headline: (row.headline as string | null) ?? null,
			structured: row.structured_json
				? (JSON.parse(String(row.structured_json)) as AiEvaluationStructured)
				: null,
			markdownReport: (row.markdown_report as string | null) ?? null,
			errorMessage: (row.error_message as string | null) ?? null,
			elapsedMs: (row.elapsed_ms as number | null) ?? null,
			createdAt: String(row.created_at),
		}
	}

	private mapPlaygroundRow(row: Record<string, unknown>): PlaygroundSessionRecord {
		return {
			sessionId: String(row.session_id),
			title: String(row.title),
			sourceKind: row.source_kind as PlaygroundSourceKind,
			datasetId: (row.dataset_id as string | null) ?? null,
			sampleId: (row.sample_id as string | null) ?? null,
			durationMs: Number(row.duration_ms),
			sampleRate: Number(row.sample_rate) as 8000 | 16000,
			refFormatted: (row.ref_formatted as string | null) ?? null,
			refSpoken: (row.ref_spoken as string | null) ?? null,
			hotwords: JSON.parse((row.hotwords_json as string) || '[]') as string[],
			outputs: JSON.parse((row.outputs_json as string) || '[]') as PlaygroundTargetResult[],
			createdAt: String(row.created_at),
		}
	}
}
