import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type {
	AsrModelAdapter,
	AuditTag,
	DatasetCard,
	DatasetRunSelector,
	EvalInvokeConfig,
	EvalMode,
	EvalRunRecord,
	EvalRunStatus,
	ManifestSample,
	SampleScoreRecord,
	SliceAggregateRecord,
} from '@speedo/shared'

export class EvalDatabase {
	readonly dbPath: string
	readonly db: Database

	constructor(dbPath: string) {
		this.dbPath = resolve(dbPath)
		mkdirSync(dirname(this.dbPath), { recursive: true })
		this.db = new Database(this.dbPath)
		this.db.run('PRAGMA journal_mode = WAL;')
		this.db.run('PRAGMA synchronous = NORMAL;')
		this.db.run('PRAGMA foreign_keys = ON;')
		this.migrate()
	}

	private migrate(): void {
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

			CREATE TABLE IF NOT EXISTS eval_runs (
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

			CREATE TABLE IF NOT EXISTS sample_scores (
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

			CREATE TABLE IF NOT EXISTS run_slice_aggregates (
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

			CREATE INDEX IF NOT EXISTS idx_runs_dataset_mode ON eval_runs(dataset_id, mode);
			CREATE INDEX IF NOT EXISTS idx_runs_provider ON eval_runs(provider_id, started_at DESC);
			CREATE INDEX IF NOT EXISTS idx_sample_scores_err ON sample_scores(run_id, norm_error_rate DESC);
		`)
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
	}

	upsertProvider(adapter: AsrModelAdapter, defaultConfig: EvalInvokeConfig = {}): void {
		const now = new Date().toISOString()
		this.db
			.query(`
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
			`)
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
	}

	insertRun(run: EvalRunRecord): void {
		this.db
			.query(`
				INSERT INTO eval_runs (
					run_id, dataset_id, provider_id, mode, selector_json, selected_sample_count,
					selected_samples_sha256, status, config_fingerprint, invoke_config_json,
					normalizer_version, env_snapshot_json, batch_wall_ms, trace_dir, started_at,
					completed_at, scored_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			`)
			.run(
				run.runId,
				run.datasetId,
				run.providerId,
				run.mode,
				JSON.stringify(run.selector),
				run.selectedSampleCount,
				run.selectedSamplesSha256,
				run.status,
				run.configFingerprint,
				JSON.stringify(run.invokeConfig),
				run.normalizerVersion,
				JSON.stringify(run.envSnapshot),
				run.batchWallMs,
				run.traceDir,
				run.startedAt,
				run.completedAt,
				run.scoredAt,
			)
	}

	updateRunExecutionState(
		runId: string,
		status: EvalRunStatus,
		batchWallMs: number | null,
		envSnapshot: Record<string, unknown>,
	): void {
		this.db
			.query(`
				UPDATE eval_runs
				SET status = ?, batch_wall_ms = ?, env_snapshot_json = ?, completed_at = ?
				WHERE run_id = ?
			`)
			.run(status, batchWallMs, JSON.stringify(envSnapshot), new Date().toISOString(), runId)
	}

	replaceRunScores(
		runId: string,
		normalizerVersion: string,
		sampleScores: SampleScoreRecord[],
		sliceAggregates: SliceAggregateRecord[],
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
		const delAggs = this.db.query('DELETE FROM run_slice_aggregates WHERE run_id = ?')
		const insScore = this.db.query(`
			INSERT INTO sample_scores (
				run_id, sample_id, call_status, error_message, hyp_raw, hyp_normalized,
				norm_alignment_json, fmt_alignment_json, norm_s, norm_d, norm_i, norm_n, norm_error_rate,
				fmt_s, fmt_d, fmt_i, fmt_n, fmt_error_rate, entity_total, entity_hits, tail3_exact_match,
				false_emission, has_looping, wall_elapsed_ms, engine_decode_ms, ttft_ms, wfc_median_ms,
				stable_latency_median_ms, endpoint_latency_ms, premature_cutoff, ne_formatted,
				ne_normalized, word_timings_json, audit_tag, audit_note
			) VALUES (
				?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?, ?
			)
		`)
		const insAgg = this.db.query(`
			INSERT INTO run_slice_aggregates (
				run_id, slice_key, sample_count, speech_sample_count, failure_rate, empty_rate,
				norm_mer, fmt_mer, sub_rate, del_rate, ins_rate, entity_fnr, tail3_exact_match_rate,
				false_emission_rate, looping_rate, rtfx_throughput, rtfx_sample_p50, rtfx_sample_p95,
				rtfx_engine, ttft_p50_ms, ttft_p90_ms, ttft_p95_ms, ttft_p99_ms, wfc_p50_ms, wfc_p90_ms,
				wfc_p95_ms, stable_latency_p50_ms, stable_latency_p90_ms, stable_latency_p95_ms,
				stable_latency_p99_ms, endpoint_p50_ms, endpoint_p95_ms, premature_cutoff_rate,
				ne_formatted_mean, ne_normalized_mean
			) VALUES (
				?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?
			)
		`)
		const updRun = this.db.query(
			'UPDATE eval_runs SET normalizer_version = ?, scored_at = ? WHERE run_id = ?',
		)

		const tx = this.db.transaction(() => {
			delScores.run(runId)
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
					JSON.stringify(s.normAlignment),
					JSON.stringify(s.fmtAlignment),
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
					JSON.stringify(s.wordTimings),
					s.auditTag ?? preserved?.tag ?? null,
					s.auditNote ?? preserved?.note ?? null,
				)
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
				)
			}
			updRun.run(normalizerVersion, new Date().toISOString(), runId)
		})
		tx()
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
		return rows.map((r) => ({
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
		}))
	}

	getSampleScores(runId: string): SampleScoreRecord[] {
		const rows = this.db
			.query<Record<string, unknown>, [string]>(
				'SELECT * FROM sample_scores WHERE run_id = ? ORDER BY COALESCE(norm_error_rate, -1) DESC, sample_id ASC',
			)
			.all(runId)
		return rows.map((r) => ({
			runId: String(r.run_id),
			sampleId: String(r.sample_id),
			callStatus: r.call_status as SampleScoreRecord['callStatus'],
			errorMessage: (r.error_message as string | null) ?? null,
			hypRaw: (r.hyp_raw as string | null) ?? null,
			hypNormalized: (r.hyp_normalized as string | null) ?? null,
			normAlignment: JSON.parse((r.norm_alignment_json as string) || '[]'),
			fmtAlignment: JSON.parse((r.fmt_alignment_json as string) || '[]'),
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
			wordTimings: JSON.parse((r.word_timings_json as string) || '[]'),
			auditTag: (r.audit_tag as AuditTag | null) ?? null,
			auditNote: (r.audit_note as string | null) ?? null,
		}))
	}

	close(): void {
		this.db.close()
	}

	private mapRunRow(row: Record<string, unknown>): EvalRunRecord {
		return {
			runId: String(row.run_id),
			datasetId: String(row.dataset_id),
			providerId: String(row.provider_id),
			mode: row.mode as EvalMode,
			selector: JSON.parse(String(row.selector_json)) as DatasetRunSelector,
			selectedSampleCount: Number(row.selected_sample_count),
			selectedSamplesSha256: String(row.selected_samples_sha256),
			status: row.status as EvalRunStatus,
			configFingerprint: String(row.config_fingerprint),
			invokeConfig: JSON.parse(String(row.invoke_config_json)) as EvalInvokeConfig,
			normalizerVersion: String(row.normalizer_version),
			envSnapshot: JSON.parse(String(row.env_snapshot_json)) as Record<string, unknown>,
			batchWallMs: (row.batch_wall_ms as number | null) ?? null,
			traceDir: String(row.trace_dir),
			startedAt: String(row.started_at),
			completedAt: (row.completed_at as string | null) ?? null,
			scoredAt: (row.scored_at as string | null) ?? null,
		}
	}
}
