import type { Database } from 'bun:sqlite'

import type {
	AlignmentStep,
	TtsAbVoteRecord,
	TtsAnomalySpan,
	TtsAudioJudgeAxisScores,
	TtsCallStatus,
	TtsDatasetRecord,
	TtsDefectFlag,
	TtsHumanDefectTag,
	TtsHumanRatingRecord,
	TtsMode,
	TtsPlaygroundOutputItem,
	TtsPlaygroundSessionRecord,
	TtsRunRecord,
	TtsRunSelector,
	TtsRunSliceAggregateRecord,
	TtsRunStatus,
	TtsSampleScoreRecord,
} from '@speedo/shared'

export class TtsEvalStore {
	constructor(
		private readonly db: Database,
		private readonly onWrite: () => void,
	) {}

	upsertDataset(record: TtsDatasetRecord): void {
		this.db
			.query(
				`
				INSERT INTO tts_datasets (
					dataset_id, name, version, manifest_sha256, sample_count, manifest_path, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(dataset_id) DO UPDATE SET
					name = excluded.name,
					version = excluded.version,
					manifest_sha256 = excluded.manifest_sha256,
					sample_count = excluded.sample_count,
					manifest_path = excluded.manifest_path
			`,
			)
			.run(
				record.datasetId,
				record.name,
				record.version,
				record.manifestSha256,
				record.sampleCount,
				record.manifestPath,
				record.createdAt,
			)
		this.onWrite()
	}

	getDataset(datasetId: string): TtsDatasetRecord | null {
		const row = this.db
			.query<Record<string, unknown>, [string]>('SELECT * FROM tts_datasets WHERE dataset_id = ?')
			.get(datasetId)
		return row ? this.mapDatasetRow(row) : null
	}

	listDatasets(): TtsDatasetRecord[] {
		return this.db
			.query<Record<string, unknown>, []>('SELECT * FROM tts_datasets ORDER BY dataset_id ASC')
			.all()
			.map((row) => this.mapDatasetRow(row))
	}

	upsertRun(run: TtsRunRecord): void {
		this.db
			.query(
				`
				INSERT INTO tts_runs (
					run_id, dataset_id, provider_id, voice_id, mode, selector_json,
					selected_sample_count, selected_samples_sha256, repeat_count,
					stt_judge_policy, audio_judge_policy, status, invoke_config_json,
					artifact_dir, started_at, completed_at, scored_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(run_id) DO UPDATE SET
					status = excluded.status,
					completed_at = excluded.completed_at,
					scored_at = excluded.scored_at,
					stt_judge_policy = excluded.stt_judge_policy,
					audio_judge_policy = excluded.audio_judge_policy,
					invoke_config_json = excluded.invoke_config_json
			`,
			)
			.run(
				run.runId,
				run.datasetId,
				run.providerId,
				run.voiceId,
				run.mode,
				JSON.stringify(run.selector),
				run.selectedSampleCount,
				run.selectedSamplesSha256,
				run.repeatCount,
				run.sttJudgePolicy,
				run.audioJudgePolicy,
				run.status,
				JSON.stringify(run.invokeConfig),
				run.artifactDir,
				run.startedAt,
				run.completedAt,
				run.scoredAt,
			)
		this.onWrite()
	}

	getRun(runId: string): TtsRunRecord | null {
		const row = this.db
			.query<Record<string, unknown>, [string]>('SELECT * FROM tts_runs WHERE run_id = ?')
			.get(runId)
		return row ? this.mapRunRow(row) : null
	}

	listRuns(datasetId?: string): TtsRunRecord[] {
		const rows = datasetId
			? this.db
					.query<Record<string, unknown>, [string]>(
						'SELECT * FROM tts_runs WHERE dataset_id = ? ORDER BY started_at DESC',
					)
					.all(datasetId)
			: this.db
					.query<Record<string, unknown>, []>('SELECT * FROM tts_runs ORDER BY started_at DESC')
					.all()
		return rows.map((row) => this.mapRunRow(row))
	}

	upsertSampleScore(score: TtsSampleScoreRecord): void {
		this.prepareInsertSampleScore().run(...this.sampleScoreParams(score))
		this.onWrite()
	}

	replaceRunSampleScores(runId: string, scores: readonly TtsSampleScoreRecord[]): void {
		const delStmt = this.db.query('DELETE FROM tts_sample_scores WHERE run_id = ?')
		const insStmt = this.prepareInsertSampleScore()
		const tx = this.db.transaction(() => {
			// Preserve tts_human_ratings verbatim across every Rescore
			delStmt.run(runId)
			for (const score of scores) {
				insStmt.run(...this.sampleScoreParams(score))
			}
		})
		tx()
		this.onWrite()
	}

	getSampleScore(runId: string, sampleId: string, repeatIndex = 0): TtsSampleScoreRecord | null {
		const row = this.db
			.query<Record<string, unknown>, [string, string, number]>(
				'SELECT * FROM tts_sample_scores WHERE run_id = ? AND sample_id = ? AND repeat_index = ?',
			)
			.get(runId, sampleId, repeatIndex)
		return row ? this.mapSampleScoreRow(row) : null
	}

	listSampleScores(runId: string): TtsSampleScoreRecord[] {
		return this.db
			.query<Record<string, unknown>, [string]>(
				'SELECT * FROM tts_sample_scores WHERE run_id = ? ORDER BY sample_id ASC, repeat_index ASC',
			)
			.all(runId)
			.map((row) => this.mapSampleScoreRow(row))
	}

	replaceRunSliceAggregates(
		runId: string,
		aggregates: readonly TtsRunSliceAggregateRecord[],
	): void {
		const delStmt = this.db.query('DELETE FROM tts_run_slice_aggregates WHERE run_id = ?')
		const insStmt = this.db.query(`
			INSERT INTO tts_run_slice_aggregates (
				run_id, slice_key, sample_count, failure_rate, ttfa_p50_ms, ttfa_p95_ms,
				rtf_p50, rtf_p95, stt_norm_mer, stt_fmt_mer, lufs_mean, lufs_std_lu,
				lufs_spread_lu, lufs_p95_p05_lu, clipping_rate, noise_floor_p90_dbfs,
				snr_p10_db, noisy_floor_rate, edge_silence_fail_rate, abnormal_pause_rate,
				timbre_shift_rate, dnsmos_ovrl_mean, dnsmos_bak_mean, utmos_mean,
				speaker_sim_ref_mean, audio_judge_mean, audio_judge_consistency_mean,
				human_mos_mean, human_rated_count
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`)
		const tx = this.db.transaction(() => {
			delStmt.run(runId)
			for (const agg of aggregates) {
				insStmt.run(
					agg.runId,
					agg.sliceKey,
					agg.sampleCount,
					agg.failureRate,
					agg.ttfaP50Ms,
					agg.ttfaP95Ms,
					agg.rtfP50,
					agg.rtfP95,
					agg.sttNormMer,
					agg.sttFmtMer,
					agg.lufsMean,
					agg.lufsStdLu,
					agg.lufsSpreadLu,
					agg.lufsP95P05Lu,
					agg.clippingRate,
					agg.noiseFloorP90Dbfs,
					agg.snrP10Db,
					agg.noisyFloorRate,
					agg.edgeSilenceFailRate,
					agg.abnormalPauseRate,
					agg.timbreShiftRate,
					agg.dnsmosOvrlMean,
					agg.dnsmosBakMean,
					agg.utmosMean,
					agg.speakerSimRefMean,
					agg.audioJudgeMean,
					agg.audioJudgeConsistencyMean,
					agg.humanMosMean,
					agg.humanRatedCount,
				)
			}
		})
		tx()
		this.onWrite()
	}

	listRunSliceAggregates(runId: string): TtsRunSliceAggregateRecord[] {
		return this.db
			.query<Record<string, unknown>, [string]>(
				'SELECT * FROM tts_run_slice_aggregates WHERE run_id = ? ORDER BY slice_key ASC',
			)
			.all(runId)
			.map((row) => this.mapSliceAggregateRow(row))
	}

	listDatasetSliceAggregates(
		datasetId: string,
		sliceKeyPrefix = '',
	): Record<string, TtsRunSliceAggregateRecord[]> {
		const likePattern = `${sliceKeyPrefix}%`
		const rows = this.db
			.query<Record<string, unknown>, [string, string]>(
				`SELECT a.*
				 FROM tts_run_slice_aggregates a
				 JOIN tts_runs r ON r.run_id = a.run_id
				 WHERE r.dataset_id = ? AND a.slice_key LIKE ?
				 ORDER BY r.started_at DESC, a.slice_key ASC`,
			)
			.all(datasetId, likePattern)
		const out: Record<string, TtsRunSliceAggregateRecord[]> = {}
		for (const row of rows) {
			const mapped = this.mapSliceAggregateRow(row)
			const bucket = out[mapped.runId] ?? []
			bucket.push(mapped)
			out[mapped.runId] = bucket
		}
		return out
	}

	upsertHumanRating(rating: TtsHumanRatingRecord): void {
		this.db
			.query(
				`
				INSERT INTO tts_human_ratings (
					run_id, sample_id, repeat_index, score_0_5, defect_tags_json, note, rated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(run_id, sample_id, repeat_index) DO UPDATE SET
					score_0_5 = excluded.score_0_5,
					defect_tags_json = excluded.defect_tags_json,
					note = excluded.note,
					rated_at = excluded.rated_at
			`,
			)
			.run(
				rating.runId,
				rating.sampleId,
				rating.repeatIndex,
				rating.score05,
				JSON.stringify(rating.defectTags),
				rating.note,
				rating.ratedAt,
			)
		this.onWrite()
	}

	getHumanRating(runId: string, sampleId: string, repeatIndex = 0): TtsHumanRatingRecord | null {
		const row = this.db
			.query<Record<string, unknown>, [string, string, number]>(
				'SELECT * FROM tts_human_ratings WHERE run_id = ? AND sample_id = ? AND repeat_index = ?',
			)
			.get(runId, sampleId, repeatIndex)
		return row ? this.mapHumanRatingRow(row) : null
	}

	listHumanRatingsForRun(runId: string): TtsHumanRatingRecord[] {
		return this.db
			.query<Record<string, unknown>, [string]>(
				'SELECT * FROM tts_human_ratings WHERE run_id = ? ORDER BY sample_id ASC, repeat_index ASC',
			)
			.all(runId)
			.map((row) => this.mapHumanRatingRow(row))
	}

	deleteHumanRating(runId: string, sampleId: string, repeatIndex = 0): boolean {
		const res = this.db
			.query(
				'DELETE FROM tts_human_ratings WHERE run_id = ? AND sample_id = ? AND repeat_index = ?',
			)
			.run(runId, sampleId, repeatIndex)
		if (res.changes > 0) this.onWrite()
		return res.changes > 0
	}

	insertAbVote(vote: TtsAbVoteRecord): void {
		this.db
			.query(
				`
				INSERT INTO tts_ab_votes (
					vote_id, dataset_id, sample_id, run_a_id, run_b_id,
					winner, source, loudness_matched, note, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			`,
			)
			.run(
				vote.voteId,
				vote.datasetId,
				vote.sampleId,
				vote.runAId,
				vote.runBId,
				vote.winner,
				vote.source,
				vote.loudnessMatched ? 1 : 0,
				vote.note,
				vote.createdAt,
			)
		this.onWrite()
	}

	listAbVotes(filters?: {
		datasetId?: string
		source?: TtsAbVoteRecord['source']
	}): TtsAbVoteRecord[] {
		const clauses: string[] = []
		const params: string[] = []
		if (filters?.datasetId) {
			clauses.push('dataset_id = ?')
			params.push(filters.datasetId)
		}
		if (filters?.source) {
			clauses.push('source = ?')
			params.push(filters.source)
		}
		const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
		return this.db
			.query<Record<string, unknown>, string[]>(
				`SELECT * FROM tts_ab_votes ${where} ORDER BY created_at DESC`,
			)
			.all(...params)
			.map((row) => this.mapAbVoteRow(row))
	}

	insertPlaygroundSession(session: TtsPlaygroundSessionRecord): void {
		this.db
			.query(
				`
				INSERT INTO tts_playground_sessions (
					session_id, title, prompt_text, language, instruct, outputs_json, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?)
			`,
			)
			.run(
				session.sessionId,
				session.title,
				session.promptText,
				session.language,
				session.instruct,
				JSON.stringify(session.outputs),
				session.createdAt,
			)
		this.onWrite()
	}

	getPlaygroundSession(sessionId: string): TtsPlaygroundSessionRecord | null {
		const row = this.db
			.query<Record<string, unknown>, [string]>(
				'SELECT * FROM tts_playground_sessions WHERE session_id = ?',
			)
			.get(sessionId)
		return row ? this.mapPlaygroundSessionRow(row) : null
	}

	listPlaygroundSessions(limit = 50): TtsPlaygroundSessionRecord[] {
		return this.db
			.query<Record<string, unknown>, [number]>(
				'SELECT * FROM tts_playground_sessions ORDER BY created_at DESC LIMIT ?',
			)
			.all(limit)
			.map((row) => this.mapPlaygroundSessionRow(row))
	}

	setRunExcluded(runId: string, excluded: boolean): string[] {
		if (excluded) {
			this.db
				.query(
					`
					INSERT INTO tts_excluded_runs (run_id, excluded_at)
					VALUES (?, ?)
					ON CONFLICT(run_id) DO UPDATE SET excluded_at = excluded.excluded_at
				`,
				)
				.run(runId, new Date().toISOString())
		} else {
			this.db.query('DELETE FROM tts_excluded_runs WHERE run_id = ?').run(runId)
		}
		this.onWrite()
		return this.listExcludedRunIds()
	}

	listExcludedRunIds(): string[] {
		return this.db
			.query<{ run_id: string }, []>(
				'SELECT run_id FROM tts_excluded_runs ORDER BY excluded_at DESC',
			)
			.all()
			.map((row) => row.run_id)
	}

	private prepareInsertSampleScore() {
		return this.db.query(`
			INSERT INTO tts_sample_scores (
				run_id, sample_id, repeat_index, call_status, error_message, audio_rel_path,
				sample_rate, audio_duration_ms, wall_elapsed_ms, ttfa_ms, rtf, engine_decode_ms,
				lufs_integrated, true_peak_dbtp, intra_clip_lufs_range_lu, noise_floor_dbfs,
				speech_rms_dbfs, snr_db, hf_noise_ratio, leading_silence_ms, trailing_silence_ms,
				silence_ratio, max_internal_pause_ms, abnormal_pause_count, timbre_shift_count,
				max_timbre_jump, max_pitch_jump_st, env_floor_jump_db, dnsmos_sig, dnsmos_bak,
				dnsmos_ovrl, utmos_score, speaker_sim_ref, speaker_sim_intra_min,
				spurious_speaker_count, detected_speaker_count, anomaly_spans_json, defect_flags_json,
				stt_model_used, stt_hyp_raw, stt_hyp_normalized, stt_norm_mer, stt_fmt_mer,
				stt_alignment_json, stt_semantic_severity, stt_ambiguous, audio_judge_backend,
				audio_judge_model, audio_judge_overall, audio_judge_consistency, audio_judge_json
			) VALUES (
				?, ?, ?, ?, ?, ?,
				?, ?, ?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?, ?
			)
			ON CONFLICT(run_id, sample_id, repeat_index) DO UPDATE SET
				call_status = excluded.call_status,
				error_message = excluded.error_message,
				audio_rel_path = excluded.audio_rel_path,
				sample_rate = excluded.sample_rate,
				audio_duration_ms = excluded.audio_duration_ms,
				wall_elapsed_ms = excluded.wall_elapsed_ms,
				ttfa_ms = excluded.ttfa_ms,
				rtf = excluded.rtf,
				engine_decode_ms = excluded.engine_decode_ms,
				lufs_integrated = excluded.lufs_integrated,
				true_peak_dbtp = excluded.true_peak_dbtp,
				intra_clip_lufs_range_lu = excluded.intra_clip_lufs_range_lu,
				noise_floor_dbfs = excluded.noise_floor_dbfs,
				speech_rms_dbfs = excluded.speech_rms_dbfs,
				snr_db = excluded.snr_db,
				hf_noise_ratio = excluded.hf_noise_ratio,
				leading_silence_ms = excluded.leading_silence_ms,
				trailing_silence_ms = excluded.trailing_silence_ms,
				silence_ratio = excluded.silence_ratio,
				max_internal_pause_ms = excluded.max_internal_pause_ms,
				abnormal_pause_count = excluded.abnormal_pause_count,
				timbre_shift_count = excluded.timbre_shift_count,
				max_timbre_jump = excluded.max_timbre_jump,
				max_pitch_jump_st = excluded.max_pitch_jump_st,
				env_floor_jump_db = excluded.env_floor_jump_db,
				dnsmos_sig = excluded.dnsmos_sig,
				dnsmos_bak = excluded.dnsmos_bak,
				dnsmos_ovrl = excluded.dnsmos_ovrl,
				utmos_score = excluded.utmos_score,
				speaker_sim_ref = excluded.speaker_sim_ref,
				speaker_sim_intra_min = excluded.speaker_sim_intra_min,
				spurious_speaker_count = excluded.spurious_speaker_count,
				detected_speaker_count = excluded.detected_speaker_count,
				anomaly_spans_json = excluded.anomaly_spans_json,
				defect_flags_json = excluded.defect_flags_json,
				stt_model_used = excluded.stt_model_used,
				stt_hyp_raw = excluded.stt_hyp_raw,
				stt_hyp_normalized = excluded.stt_hyp_normalized,
				stt_norm_mer = excluded.stt_norm_mer,
				stt_fmt_mer = excluded.stt_fmt_mer,
				stt_alignment_json = excluded.stt_alignment_json,
				stt_semantic_severity = excluded.stt_semantic_severity,
				stt_ambiguous = excluded.stt_ambiguous,
				audio_judge_backend = excluded.audio_judge_backend,
				audio_judge_model = excluded.audio_judge_model,
				audio_judge_overall = excluded.audio_judge_overall,
				audio_judge_consistency = excluded.audio_judge_consistency,
				audio_judge_json = excluded.audio_judge_json
		`)
	}

	private sampleScoreParams(s: TtsSampleScoreRecord) {
		return [
			s.runId,
			s.sampleId,
			s.repeatIndex,
			s.callStatus,
			s.errorMessage,
			s.audioRelPath,
			s.sampleRate,
			s.audioDurationMs,
			s.wallElapsedMs,
			s.ttfaMs,
			s.rtf,
			s.engineDecodeMs,
			s.lufsIntegrated,
			s.truePeakDbtp,
			s.intraClipLufsRangeLu,
			s.noiseFloorDbfs,
			s.speechRmsDbfs,
			s.snrDb,
			s.hfNoiseRatio,
			s.leadingSilenceMs,
			s.trailingSilenceMs,
			s.silenceRatio,
			s.maxInternalPauseMs,
			s.abnormalPauseCount,
			s.timbreShiftCount,
			s.maxTimbreJump,
			s.maxPitchJumpSt,
			s.envFloorJumpDb,
			s.dnsmosSig,
			s.dnsmosBak,
			s.dnsmosOvrl,
			s.utmosScore,
			s.speakerSimRef,
			s.speakerSimIntraMin,
			s.spuriousSpeakerCount,
			s.detectedSpeakerCount,
			JSON.stringify(s.anomalySpans),
			JSON.stringify(s.defectFlags),
			s.sttModelUsed,
			s.sttHypRaw,
			s.sttHypNormalized,
			s.sttNormMer,
			s.sttFmtMer,
			s.sttAlignment ? JSON.stringify(s.sttAlignment) : null,
			s.sttSemanticSeverity,
			s.sttAmbiguous ? 1 : 0,
			s.audioJudgeBackend,
			s.audioJudgeModel,
			s.audioJudgeOverall,
			s.audioJudgeConsistency,
			s.audioJudge ? JSON.stringify(s.audioJudge) : null,
		] as const
	}

	private mapDatasetRow(row: Record<string, unknown>): TtsDatasetRecord {
		return {
			datasetId: String(row.dataset_id),
			name: String(row.name),
			version: String(row.version),
			manifestSha256: String(row.manifest_sha256),
			sampleCount: Number(row.sample_count),
			manifestPath: String(row.manifest_path),
			createdAt: String(row.created_at),
		}
	}

	private mapRunRow(row: Record<string, unknown>): TtsRunRecord {
		return {
			runId: String(row.run_id),
			datasetId: String(row.dataset_id),
			providerId: String(row.provider_id),
			voiceId: String(row.voice_id),
			mode: row.mode as TtsMode,
			selector: JSON.parse(String(row.selector_json)) as TtsRunSelector,
			selectedSampleCount: Number(row.selected_sample_count),
			selectedSamplesSha256: String(row.selected_samples_sha256),
			repeatCount: Number(row.repeat_count),
			sttJudgePolicy: String(row.stt_judge_policy),
			audioJudgePolicy: String(row.audio_judge_policy),
			status: row.status as TtsRunStatus,
			invokeConfig: JSON.parse(String(row.invoke_config_json)) as Record<string, unknown>,
			artifactDir: String(row.artifact_dir),
			startedAt: String(row.started_at),
			completedAt: (row.completed_at as string | null) ?? null,
			scoredAt: (row.scored_at as string | null) ?? null,
		}
	}

	private mapSampleScoreRow(row: Record<string, unknown>): TtsSampleScoreRecord {
		return {
			runId: String(row.run_id),
			sampleId: String(row.sample_id),
			repeatIndex: Number(row.repeat_index),
			callStatus: row.call_status as TtsCallStatus,
			errorMessage: (row.error_message as string | null) ?? null,
			audioRelPath: (row.audio_rel_path as string | null) ?? null,
			sampleRate: nullableNum(row.sample_rate),
			audioDurationMs: nullableNum(row.audio_duration_ms),
			wallElapsedMs: nullableNum(row.wall_elapsed_ms),
			ttfaMs: nullableNum(row.ttfa_ms),
			rtf: nullableNum(row.rtf),
			engineDecodeMs: nullableNum(row.engine_decode_ms),
			lufsIntegrated: nullableNum(row.lufs_integrated),
			truePeakDbtp: nullableNum(row.true_peak_dbtp),
			intraClipLufsRangeLu: nullableNum(row.intra_clip_lufs_range_lu),
			noiseFloorDbfs: nullableNum(row.noise_floor_dbfs),
			speechRmsDbfs: nullableNum(row.speech_rms_dbfs),
			snrDb: nullableNum(row.snr_db),
			hfNoiseRatio: nullableNum(row.hf_noise_ratio),
			leadingSilenceMs: nullableNum(row.leading_silence_ms),
			trailingSilenceMs: nullableNum(row.trailing_silence_ms),
			silenceRatio: nullableNum(row.silence_ratio),
			maxInternalPauseMs: nullableNum(row.max_internal_pause_ms),
			abnormalPauseCount: Number(row.abnormal_pause_count ?? 0),
			timbreShiftCount: Number(row.timbre_shift_count ?? 0),
			maxTimbreJump: nullableNum(row.max_timbre_jump),
			maxPitchJumpSt: nullableNum(row.max_pitch_jump_st),
			envFloorJumpDb: nullableNum(row.env_floor_jump_db),
			dnsmosSig: nullableNum(row.dnsmos_sig),
			dnsmosBak: nullableNum(row.dnsmos_bak),
			dnsmosOvrl: nullableNum(row.dnsmos_ovrl),
			utmosScore: nullableNum(row.utmos_score),
			speakerSimRef: nullableNum(row.speaker_sim_ref),
			speakerSimIntraMin: nullableNum(row.speaker_sim_intra_min),
			spuriousSpeakerCount: nullableNum(row.spurious_speaker_count),
			detectedSpeakerCount: nullableNum(row.detected_speaker_count),
			anomalySpans: JSON.parse(String(row.anomaly_spans_json || '[]')) as TtsAnomalySpan[],
			defectFlags: JSON.parse(String(row.defect_flags_json || '[]')) as TtsDefectFlag[],
			sttModelUsed: (row.stt_model_used as string | null) ?? null,
			sttHypRaw: (row.stt_hyp_raw as string | null) ?? null,
			sttHypNormalized: (row.stt_hyp_normalized as string | null) ?? null,
			sttNormMer: nullableNum(row.stt_norm_mer),
			sttFmtMer: nullableNum(row.stt_fmt_mer),
			sttAlignment: row.stt_alignment_json
				? (JSON.parse(String(row.stt_alignment_json)) as AlignmentStep[])
				: null,
			sttSemanticSeverity: (row.stt_semantic_severity as string | null) ?? null,
			sttAmbiguous: Number(row.stt_ambiguous ?? 0) > 0,
			audioJudgeBackend: (row.audio_judge_backend as string | null) ?? null,
			audioJudgeModel: (row.audio_judge_model as string | null) ?? null,
			audioJudgeOverall: nullableNum(row.audio_judge_overall),
			audioJudgeConsistency: nullableNum(row.audio_judge_consistency),
			audioJudge: row.audio_judge_json
				? (JSON.parse(String(row.audio_judge_json)) as TtsAudioJudgeAxisScores)
				: null,
		}
	}

	private mapSliceAggregateRow(row: Record<string, unknown>): TtsRunSliceAggregateRecord {
		return {
			runId: String(row.run_id),
			sliceKey: String(row.slice_key),
			sampleCount: Number(row.sample_count),
			failureRate: Number(row.failure_rate),
			ttfaP50Ms: nullableNum(row.ttfa_p50_ms),
			ttfaP95Ms: nullableNum(row.ttfa_p95_ms),
			rtfP50: nullableNum(row.rtf_p50),
			rtfP95: nullableNum(row.rtf_p95),
			sttNormMer: nullableNum(row.stt_norm_mer),
			sttFmtMer: nullableNum(row.stt_fmt_mer),
			lufsMean: nullableNum(row.lufs_mean),
			lufsStdLu: nullableNum(row.lufs_std_lu),
			lufsSpreadLu: nullableNum(row.lufs_spread_lu),
			lufsP95P05Lu: nullableNum(row.lufs_p95_p05_lu),
			clippingRate: nullableNum(row.clipping_rate),
			noiseFloorP90Dbfs: nullableNum(row.noise_floor_p90_dbfs),
			snrP10Db: nullableNum(row.snr_p10_db),
			noisyFloorRate: nullableNum(row.noisy_floor_rate),
			edgeSilenceFailRate: nullableNum(row.edge_silence_fail_rate),
			abnormalPauseRate: nullableNum(row.abnormal_pause_rate),
			timbreShiftRate: nullableNum(row.timbre_shift_rate),
			dnsmosOvrlMean: nullableNum(row.dnsmos_ovrl_mean),
			dnsmosBakMean: nullableNum(row.dnsmos_bak_mean),
			utmosMean: nullableNum(row.utmos_mean),
			speakerSimRefMean: nullableNum(row.speaker_sim_ref_mean),
			audioJudgeMean: nullableNum(row.audio_judge_mean),
			audioJudgeConsistencyMean: nullableNum(row.audio_judge_consistency_mean),
			humanMosMean: nullableNum(row.human_mos_mean),
			humanRatedCount: Number(row.human_rated_count ?? 0),
		}
	}

	private mapHumanRatingRow(row: Record<string, unknown>): TtsHumanRatingRecord {
		return {
			runId: String(row.run_id),
			sampleId: String(row.sample_id),
			repeatIndex: Number(row.repeat_index),
			score05: Number(row.score_0_5),
			defectTags: JSON.parse(String(row.defect_tags_json || '[]')) as TtsHumanDefectTag[],
			note: (row.note as string | null) ?? null,
			ratedAt: String(row.rated_at),
		}
	}

	private mapAbVoteRow(row: Record<string, unknown>): TtsAbVoteRecord {
		return {
			voteId: String(row.vote_id),
			datasetId: String(row.dataset_id),
			sampleId: String(row.sample_id),
			runAId: String(row.run_a_id),
			runBId: String(row.run_b_id),
			winner: row.winner as TtsAbVoteRecord['winner'],
			source: row.source as TtsAbVoteRecord['source'],
			loudnessMatched: Number(row.loudness_matched ?? 1) > 0,
			note: (row.note as string | null) ?? null,
			createdAt: String(row.created_at),
		}
	}

	private mapPlaygroundSessionRow(row: Record<string, unknown>): TtsPlaygroundSessionRecord {
		return {
			sessionId: String(row.session_id),
			title: String(row.title),
			promptText: String(row.prompt_text),
			language: String(row.language),
			instruct: (row.instruct as string | null) ?? null,
			outputs: JSON.parse(String(row.outputs_json || '[]')) as TtsPlaygroundOutputItem[],
			createdAt: String(row.created_at),
		}
	}
}

function nullableNum(v: unknown): number | null {
	return v === null || v === undefined ? null : Number(v)
}
