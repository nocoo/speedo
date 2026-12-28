import { Database } from 'bun:sqlite'
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import {
	cleanOrderedVocabTerms,
	computeWeightedUmer,
	DEFAULT_UMER_WEIGHT_CONFIG,
	type EvalInvokeConfig,
	type EvalMode,
	extractModelParams,
	type RunDimensionRecord,
	type SliceAggregateRecord,
	type SliceExtMetrics,
	type SuiteGlossaryEntry,
	type SuiteGlossaryFile,
	VOCAB_NONE_ID,
	type VocabKind,
	type VocabProvenance,
} from '@speedo/shared'

import { loadSuiteGlossaryFile } from '../dataset/glossary.ts'
import {
	buildActiveSuiteSources,
	loadDatasetCatalogFromSources,
	type SuiteSourceInput,
} from '../dataset/loader.ts'
import {
	buildVocabSnapshotHash,
	computeRunDimensionsFromAggregates,
	computeVocabId,
} from '../scoring/dimensions.ts'
import { NORMALIZER_VERSION } from '../scoring/normalizer.ts'
import { SEMANTIC_JUDGE_PROMPT_VERSION } from '../scoring/semantic.ts'

export const VOCAB_VERSIONS_V8_DDL = `
	CREATE TABLE IF NOT EXISTS vocab_versions (
		vocab_id TEXT PRIMARY KEY,
		dataset_id TEXT,
		kind TEXT NOT NULL CHECK (kind IN ('none', 'suite_glossary', 'custom', 'suite_glossary_plus_custom')),
		version_label TEXT NOT NULL,
		content_sha256 TEXT NOT NULL,
		term_count INTEGER NOT NULL,
		has_lang_buckets INTEGER NOT NULL DEFAULT 0 CHECK (has_lang_buckets IN (0, 1)),
		terms_json TEXT NOT NULL,
		entries_json TEXT,
		source TEXT NOT NULL CHECK (source IN ('none', 'manual', 'ai', 'legacy_inferred')),
		model_used TEXT NOT NULL DEFAULT '',
		summary TEXT NOT NULL DEFAULT '',
		is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
		created_at TEXT NOT NULL
	);

	CREATE UNIQUE INDEX IF NOT EXISTS idx_vocab_active_suite
		ON vocab_versions(dataset_id) WHERE is_active = 1 AND dataset_id IS NOT NULL;
	CREATE INDEX IF NOT EXISTS idx_vocab_dataset_created
		ON vocab_versions(dataset_id, created_at DESC);
	CREATE INDEX IF NOT EXISTS idx_vocab_content_sha
		ON vocab_versions(content_sha256);
`

export const RUN_DIMENSIONS_V8_DDL = `
	CREATE TABLE IF NOT EXISTS run_dimensions (
		run_id TEXT NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
		dimension_id TEXT NOT NULL,
		slice_key TEXT NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('computed', 'pending', 'not_applicable', 'stale', 'failed')),
		value REAL,
		evaluator_version TEXT NOT NULL,
		evaluated_count INTEGER NOT NULL DEFAULT 0,
		eligible_count INTEGER NOT NULL DEFAULT 0,
		details_json TEXT NOT NULL DEFAULT '{}',
		computed_at TEXT NOT NULL,
		PRIMARY KEY (run_id, dimension_id, slice_key)
	);

	CREATE INDEX IF NOT EXISTS idx_run_dims_all
		ON run_dimensions(dimension_id, run_id, status, value) WHERE slice_key = 'ALL';
`

export const EVAL_RUNS_V8_COLUMNS = `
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
	scored_at TEXT,
	model_params_key TEXT NOT NULL DEFAULT 'default',
	model_params_json TEXT NOT NULL DEFAULT '{}',
	vocab_id TEXT NOT NULL DEFAULT 'none' REFERENCES vocab_versions(vocab_id),
	vocab_provenance TEXT NOT NULL DEFAULT 'none' CHECK (vocab_provenance IN ('none', 'exact', 'legacy_flat')),
	is_full_suite INTEGER NOT NULL DEFAULT 1 CHECK (is_full_suite IN (0, 1))
`

export const MODEL_EXCLUDED_RUNS_V8_DDL = `
	CREATE TABLE IF NOT EXISTS model_excluded_runs (
		run_id TEXT PRIMARY KEY REFERENCES eval_runs(run_id) ON DELETE CASCADE,
		excluded_at TEXT NOT NULL
	);
`

export function seedVocabNoneRow(db: Database): void {
	db.query(
		`INSERT OR IGNORE INTO vocab_versions (
			vocab_id, dataset_id, kind, version_label, content_sha256, term_count,
			has_lang_buckets, terms_json, entries_json, source, model_used, summary,
			is_active, created_at
		) VALUES (?, NULL, 'none', 'Baseline', ?, 0, 0, '[]', NULL, 'none', '', 'No contextual biasing vocabulary', 0, ?)`,
	).run(VOCAB_NONE_ID, VOCAB_NONE_ID, '1970-01-01T00:00:00.000Z')
}

export interface DiskGlossaryInfo {
	datasetId: string
	file: SuiteGlossaryFile
	flatTermsSha: string
	canonicalSha: string
	hasLangBuckets: boolean
}

export function loadDiskGlossariesMap(
	datasetsRoot?: string | readonly string[] | readonly SuiteSourceInput[],
): Map<string, DiskGlossaryInfo> {
	const map = new Map<string, DiskGlossaryInfo>()
	if (!datasetsRoot) return map
	try {
		const sources: SuiteSourceInput[] =
			typeof datasetsRoot === 'string'
				? buildActiveSuiteSources({ builtinSuitesDir: datasetsRoot })
				: datasetsRoot.map((item, idx) =>
						typeof item === 'string'
							? {
									id: `src_${idx}`,
									kind: idx === 0 ? 'builtin' : 'external',
									label: item,
									path: item,
									enabled: true,
								}
							: item,
					)
		const { datasetDirs } = loadDatasetCatalogFromSources(sources)
		for (const [datasetId, dir] of datasetDirs) {
			const file = loadSuiteGlossaryFile(dir)
			if (!file) continue
			const flat = buildVocabSnapshotHash(file.terms)
			const canonical = buildVocabSnapshotHash(file.terms, file.entries)
			map.set(datasetId, {
				datasetId,
				file,
				flatTermsSha: flat.contentSha256,
				canonicalSha: canonical.contentSha256,
				hasLangBuckets: canonical.hasLangBuckets,
			})
		}
	} catch {
		// Best-effort disk glossary discovery during migration
	}
	return map
}

export interface V8MigrationReport {
	dryRun: boolean
	dbPath: string
	backupPath: string | null
	totalRuns: number
	totalSlices: number
	judgedRunsVerified: number
	nullMerRunsVerified: number
	orphanExclusionsRemoved: string[]
	vocabVersionsCreated: number
	dimensionsWritten: number
	partialRunsTagged: number
	nonDefaultParamRunsTagged: number
	audioArbRunsSeparated: number
	maxUmerParityDelta: number
	maxRuleMerParityDelta: number
	userVersionAfter: number
	elapsedMs: number
	reconcile?: V8ReconcileStats
}

function tableExists(db: Database, name: string): boolean {
	const row = db
		.query<{ name: string }, [string]>(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
		)
		.get(name)
	return Boolean(row)
}

function computePureTextSemMerBySliceForRun(
	db: Database,
	runId: string,
	datasetId: string,
): Map<string, number | null> {
	const rows = db
		.query<
			{
				sample_id: string
				call_status: string
				norm_n: number | null
				ext_metrics_json: string | null
				tier: string | null
				language: string | null
				is_non_speech: number | null
				tags_json: string | null
			},
			[string, string]
		>(
			`SELECT ss.sample_id, ss.call_status, ss.norm_n, ss.ext_metrics_json,
			        ds.tier, ds.language, ds.is_non_speech, ds.tags_json
			 FROM sample_scores ss
			 LEFT JOIN dataset_samples ds ON ds.dataset_id = ? AND ds.sample_id = ss.sample_id
			 WHERE ss.run_id = ?`,
		)
		.all(datasetId, runId)

	const sliceSums = new Map<string, { err: number; n: number; judged: number; eligible: number }>()
	const addSlice = (key: string, err: number | null, n: number) => {
		const cur = sliceSums.get(key) ?? { err: 0, n: 0, judged: 0, eligible: 0 }
		cur.eligible++
		if (err !== null) {
			cur.judged++
			cur.err += err * n
			cur.n += n
		}
		sliceSums.set(key, cur)
	}

	for (const r of rows) {
		if (r.is_non_speech) continue
		if (r.call_status === 'timeout' || r.call_status === 'error') continue
		if (r.norm_n === null || r.norm_n <= 0) continue

		const ext = r.ext_metrics_json
			? (JSON.parse(r.ext_metrics_json) as {
					semanticJudgeSeverity?: string | null
					semErrorRate?: number | null
					textSemErrorRate?: number | null
				})
			: null
		const hasJudge =
			ext?.semanticJudgeSeverity !== undefined &&
			ext.semanticJudgeSeverity !== null &&
			ext.semErrorRate !== undefined &&
			ext.semErrorRate !== null
		const pureTextErr = hasJudge
			? ext?.textSemErrorRate !== undefined && ext.textSemErrorRate !== null
				? ext.textSemErrorRate
				: (ext?.semErrorRate ?? null)
			: null

		const tags = r.tags_json
			? (JSON.parse(r.tags_json) as { slice?: string; subslice?: string })
			: {}
		addSlice('ALL', pureTextErr, r.norm_n)
		if (r.tier) addSlice(`tier:${r.tier}`, pureTextErr, r.norm_n)
		if (tags.slice) addSlice(`slice:${tags.slice}`, pureTextErr, r.norm_n)
		if (tags.subslice) addSlice(`subslice:${tags.subslice}`, pureTextErr, r.norm_n)
		if (r.language) addSlice(`lang:${r.language}`, pureTextErr, r.norm_n)
	}

	const out = new Map<string, number | null>()
	for (const [key, s] of sliceSums) {
		if (s.eligible > 0 && s.judged === s.eligible && s.n > 0) {
			out.set(key, Number((s.err / s.n).toFixed(6)))
		}
	}
	return out
}

export function migrateDatabaseV7ToV8InPlace(
	db: Database,
	options?: { diskGlossaries?: ReadonlyMap<string, DiskGlossaryInfo> },
): Omit<V8MigrationReport, 'dryRun' | 'dbPath' | 'backupPath' | 'elapsedMs'> {
	const diskGlossaries = options?.diskGlossaries ?? new Map<string, DiskGlossaryInfo>()
	const nowIso = new Date().toISOString()

	const runRows = db
		.query<
			{
				run_id: string
				dataset_id: string
				provider_id: string
				mode: EvalMode
				group_id: string | null
				selector_json: string
				selected_sample_count: number
				selected_samples_sha256: string
				status: string
				config_fingerprint: string
				invoke_config_json: string
				normalizer_version: string
				semantic_judge_version: string | null
				env_snapshot_json: string
				batch_wall_ms: number | null
				trace_dir: string
				started_at: string
				completed_at: string | null
				scored_at: string | null
			},
			[]
		>('SELECT * FROM eval_runs ORDER BY started_at ASC')
		.all()

	const datasetCounts = new Map<string, number>()
	for (const ds of db
		.query<{ dataset_id: string; sample_count: number }, []>(
			'SELECT dataset_id, sample_count FROM datasets',
		)
		.all()) {
		datasetCounts.set(ds.dataset_id, Number(ds.sample_count))
	}

	const legacyGlossaries = tableExists(db, 'dataset_glossaries')
		? db
				.query<
					{
						dataset_id: string
						terms_json: string
						source: string
						summary: string
						model_used: string
						updated_at: string
					},
					[]
				>('SELECT * FROM dataset_glossaries')
				.all()
		: []

	const legacyExcludedRows = tableExists(db, 'model_excluded_runs')
		? db
				.query<{ run_id: string; excluded_at: string }, []>(
					'SELECT run_id, excluded_at FROM model_excluded_runs',
				)
				.all()
		: []
	const existingRunIds = new Set(runRows.map((r) => r.run_id))
	const orphanExclusionsRemoved = legacyExcludedRows
		.filter((e) => !existingRunIds.has(e.run_id))
		.map((e) => e.run_id)
	const validExclusions = legacyExcludedRows.filter((e) => existingRunIds.has(e.run_id))

	// Pre-compute vocab_versions rows
	interface PlannedVocab {
		vocabId: string
		datasetId: string | null
		kind: VocabKind
		versionLabel: string
		contentSha256: string
		termCount: number
		hasLangBuckets: boolean
		terms: string[]
		entries?: SuiteGlossaryEntry[]
		source: 'none' | 'manual' | 'ai' | 'legacy_inferred'
		modelUsed: string
		summary: string
		isActive: boolean
		createdAt: string
	}

	const plannedVocabs = new Map<string, PlannedVocab>()
	const activeByDataset = new Map<string, string>()

	// 1. Disk glossaries take active pointer priority (have full version + entries + lang buckets)
	for (const [datasetId, info] of diskGlossaries) {
		const snap = buildVocabSnapshotHash(info.file.terms, info.file.entries)
		if (snap.terms.length === 0) continue
		const vocabId = computeVocabId('suite_glossary', datasetId, snap.contentSha256)
		const dbMatch = legacyGlossaries.find((g) => g.dataset_id === datasetId)
		plannedVocabs.set(vocabId, {
			vocabId,
			datasetId,
			kind: 'suite_glossary',
			versionLabel: `v${info.file.version}`,
			contentSha256: snap.contentSha256,
			termCount: snap.terms.length,
			hasLangBuckets: snap.hasLangBuckets,
			terms: snap.terms,
			entries: info.file.entries,
			source: info.file.source,
			modelUsed: dbMatch?.model_used || `glossary.json@${info.file.version}`,
			summary: info.file.summary || dbMatch?.summary || '',
			isActive: true,
			createdAt: info.file.updatedAt || dbMatch?.updated_at || nowIso,
		})
		activeByDataset.set(datasetId, vocabId)
	}

	// 2. Legacy dataset_glossaries rows (preserves DB-only glossaries & all model_used metadata)
	for (const g of legacyGlossaries) {
		const rawTerms = JSON.parse(g.terms_json || '[]') as string[]
		const snap = buildVocabSnapshotHash(rawTerms)
		if (snap.terms.length === 0) continue
		const diskInfo = diskGlossaries.get(g.dataset_id)
		// If disk glossary matches flat terms identically, metadata was already preserved on the disk vocab row
		if (diskInfo && diskInfo.flatTermsSha === snap.contentSha256) {
			const activeId = activeByDataset.get(g.dataset_id)
			const activeRec = activeId ? plannedVocabs.get(activeId) : undefined
			if (activeRec && g.model_used && !activeRec.modelUsed) {
				activeRec.modelUsed = g.model_used
			}
			continue
		}
		const vocabId = computeVocabId('suite_glossary', g.dataset_id, snap.contentSha256)
		const isActive = !activeByDataset.has(g.dataset_id)
		const modelVersionMatch = /glossary\.json@(.+)$/.exec(g.model_used || '')
		const label = modelVersionMatch?.[1]
			? `v${modelVersionMatch[1]}`
			: isActive
				? 'v1.0.0'
				: 'hist-db'
		if (!plannedVocabs.has(vocabId)) {
			plannedVocabs.set(vocabId, {
				vocabId,
				datasetId: g.dataset_id,
				kind: 'suite_glossary',
				versionLabel: label,
				contentSha256: snap.contentSha256,
				termCount: snap.terms.length,
				hasLangBuckets: false,
				terms: snap.terms,
				source: g.source === 'ai' ? 'ai' : 'manual',
				modelUsed: g.model_used ?? '',
				summary: g.summary ?? '',
				isActive,
				createdAt: g.updated_at || nowIso,
			})
			if (isActive) activeByDataset.set(g.dataset_id, vocabId)
		}
	}

	// 3. Historical runs (chronological hist-1, hist-2, ... numbering per suite)
	const histCounterByDataset = new Map<string, number>()
	const runAugments = new Map<
		string,
		{
			modelParamsKey: string
			modelParamsJson: string
			vocabId: string
			vocabProvenance: VocabProvenance
			isFullSuite: number
		}
	>()

	let partialRunsTagged = 0
	let nonDefaultParamRunsTagged = 0

	for (const r of runRows) {
		const invokeConfig = JSON.parse(r.invoke_config_json || '{}') as EvalInvokeConfig
		const modelParams = extractModelParams(invokeConfig, r.mode)
		if (!modelParams.isDefault) nonDefaultParamRunsTagged++

		const dsCount = datasetCounts.get(r.dataset_id) ?? 0
		const isFull = dsCount <= 0 || r.selected_sample_count >= Math.ceil(dsCount * 0.9) ? 1 : 0
		if (isFull === 0) partialRunsTagged++

		const rawHw = Array.isArray(invokeConfig.hotwords) ? invokeConfig.hotwords : []
		const flatSnap = buildVocabSnapshotHash(rawHw)

		let vocabId = VOCAB_NONE_ID
		let vocabProvenance: VocabProvenance = 'none'

		if (flatSnap.terms.length > 0) {
			vocabProvenance = 'legacy_flat'
			const rawSrc = invokeConfig.hotwordSource
			const kind: VocabKind =
				rawSrc === 'suite_glossary'
					? 'suite_glossary'
					: rawSrc === 'suite_glossary+custom'
						? 'suite_glossary_plus_custom'
						: 'custom'

			const diskInfo = diskGlossaries.get(r.dataset_id)
			if (
				kind === 'suite_glossary' &&
				diskInfo &&
				diskInfo.flatTermsSha === flatSnap.contentSha256
			) {
				// Associate with the matching disk glossary version while keeping eval_runs.vocab_provenance = 'legacy_flat'
				vocabId =
					activeByDataset.get(r.dataset_id) ??
					computeVocabId(kind, r.dataset_id, flatSnap.contentSha256)
			} else {
				const targetDatasetId = kind === 'custom' ? null : r.dataset_id
				vocabId = computeVocabId(kind, targetDatasetId, flatSnap.contentSha256)
				if (!plannedVocabs.has(vocabId)) {
					let versionLabel: string
					if (kind === 'custom') {
						versionLabel = `Custom (${flatSnap.terms.length}t)`
					} else if (kind === 'suite_glossary_plus_custom') {
						versionLabel = `Glossary+ (${flatSnap.terms.length}t)`
					} else {
						const nextIdx = (histCounterByDataset.get(r.dataset_id) ?? 0) + 1
						histCounterByDataset.set(r.dataset_id, nextIdx)
						versionLabel = `hist-${nextIdx}`
					}
					plannedVocabs.set(vocabId, {
						vocabId,
						datasetId: targetDatasetId,
						kind,
						versionLabel,
						contentSha256: flatSnap.contentSha256,
						termCount: flatSnap.terms.length,
						hasLangBuckets: false,
						terms: flatSnap.terms,
						source: 'legacy_inferred',
						modelUsed: '',
						summary: '',
						isActive: false,
						createdAt: r.started_at || nowIso,
					})
				}
			}
		}

		runAugments.set(r.run_id, {
			modelParamsKey: modelParams.key,
			modelParamsJson: JSON.stringify(modelParams.params),
			vocabId,
			vocabProvenance,
			isFullSuite: isFull,
		})
	}

	// 4. Read existing slice aggregates for all runs to build run_dimensions cleanly
	const aggRows = db
		.query<Record<string, unknown>, []>(
			'SELECT * FROM run_slice_aggregates ORDER BY run_id ASC, CASE WHEN slice_key = "ALL" THEN 0 ELSE 1 END, slice_key ASC',
		)
		.all()
	const aggsByRun = new Map<string, SliceAggregateRecord[]>()
	for (const r of aggRows) {
		const mapped: SliceAggregateRecord = {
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
		const bucket = aggsByRun.get(mapped.runId)
		if (bucket) bucket.push(mapped)
		else aggsByRun.set(mapped.runId, [mapped])
	}

	// Detect runs with audio arbitration overrides so we separate pure text semMerText cleanly
	const runsWithAudioArb = new Set(
		db
			.query<{ run_id: string }, []>(
				"SELECT DISTINCT run_id FROM sample_scores WHERE ext_metrics_json LIKE '%textSemErrorRate%' OR ext_metrics_json LIKE '%audioArbOutcome%'",
			)
			.all()
			.map((x) => x.run_id),
	)

	const dimensionRowsToInsert: RunDimensionRecord[] = []
	let judgedRunsVerified = 0
	let nullMerRunsVerified = 0
	let maxUmerParityDelta = 0
	let maxRuleMerParityDelta = 0

	for (const r of runRows) {
		const slices = aggsByRun.get(r.run_id) ?? []
		const pureTextMap = runsWithAudioArb.has(r.run_id)
			? computePureTextSemMerBySliceForRun(db, r.run_id, r.dataset_id)
			: undefined

		const dims = computeRunDimensionsFromAggregates({
			runId: r.run_id,
			sliceAggregates: slices,
			normalizerVersion: r.normalizer_version || NORMALIZER_VERSION,
			semanticPromptVersion: r.semantic_judge_version || SEMANTIC_JUDGE_PROMPT_VERSION,
			computedAt: r.scored_at || r.completed_at || r.started_at || nowIso,
			pureTextSemMerBySlice: pureTextMap,
		})
		for (const d of dims) dimensionRowsToInsert.push(d)

		// Verify numerical parity for this run's ALL slice
		const allAgg = slices.find((s) => s.sliceKey === 'ALL')
		const allRule = dims.find((d) => d.sliceKey === 'ALL' && d.dimensionId === 'rule_mer')
		const allSem = dims.find((d) => d.sliceKey === 'ALL' && d.dimensionId === 'sem_mer')
		if (allAgg) {
			if (allAgg.normMer === null) {
				if (allRule?.value !== null) {
					throw new Error(`Parity failure: run ${r.run_id} expected NULL rule_mer`)
				}
				nullMerRunsVerified++
			} else if (allRule?.value !== null && allRule?.value !== undefined) {
				const delta = Math.abs(allAgg.normMer - allRule.value)
				if (delta > 1e-5) {
					throw new Error(
						`Parity failure: run ${r.run_id} rule_mer delta ${delta} (${allAgg.normMer} vs ${allRule.value})`,
					)
				}
				if (delta > maxRuleMerParityDelta) maxRuleMerParityDelta = delta
			}

			const legacyUnified = allAgg.extMetrics?.unifiedMer
			if (legacyUnified !== undefined && legacyUnified !== null) {
				const computed = computeWeightedUmer(
					{ rule_mer: allRule, sem_mer: allSem },
					DEFAULT_UMER_WEIGHT_CONFIG,
				)
				if (computed.value === null) {
					throw new Error(`Parity failure: judged run ${r.run_id} produced null weighted UMER`)
				}
				const delta = Math.abs(legacyUnified - computed.value)
				if (delta > 1e-5) {
					throw new Error(
						`Parity failure: judged run ${r.run_id} UMER delta ${delta} (${legacyUnified} vs ${computed.value})`,
					)
				}
				if (delta > maxUmerParityDelta) maxUmerParityDelta = delta
				judgedRunsVerified++
			}
		}
	}

	// 5. Execute schema rebuild & data insertion atomically
	db.run('PRAGMA foreign_keys = OFF;')
	try {
		const tx = db.transaction(() => {
			db.run(VOCAB_VERSIONS_V8_DDL)
			seedVocabNoneRow(db)

			const insVocab = db.query(`
				INSERT INTO vocab_versions (
					vocab_id, dataset_id, kind, version_label, content_sha256, term_count,
					has_lang_buckets, terms_json, entries_json, source, model_used, summary,
					is_active, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			`)
			for (const v of plannedVocabs.values()) {
				insVocab.run(
					v.vocabId,
					v.datasetId,
					v.kind,
					v.versionLabel,
					v.contentSha256,
					v.termCount,
					v.hasLangBuckets ? 1 : 0,
					JSON.stringify(v.terms),
					v.entries ? JSON.stringify(v.entries) : null,
					v.source,
					v.modelUsed,
					v.summary,
					v.isActive ? 1 : 0,
					v.createdAt,
				)
			}

			// Rebuild eval_runs with canonical v8 columns (without cascading delete!)
			db.run(`CREATE TABLE eval_runs_v8 (${EVAL_RUNS_V8_COLUMNS});`)
			const insRun = db.query(`
				INSERT INTO eval_runs_v8 (
					run_id, dataset_id, provider_id, mode, group_id, selector_json, selected_sample_count,
					selected_samples_sha256, status, config_fingerprint, invoke_config_json,
					normalizer_version, semantic_judge_version, env_snapshot_json, batch_wall_ms, trace_dir,
					started_at, completed_at, scored_at,
					model_params_key, model_params_json, vocab_id, vocab_provenance, is_full_suite
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			`)
			for (const r of runRows) {
				const aug = runAugments.get(r.run_id)!
				insRun.run(
					r.run_id,
					r.dataset_id,
					r.provider_id,
					r.mode,
					r.group_id,
					r.selector_json,
					r.selected_sample_count,
					r.selected_samples_sha256,
					r.status,
					r.config_fingerprint,
					r.invoke_config_json,
					r.normalizer_version,
					r.semantic_judge_version,
					r.env_snapshot_json,
					r.batch_wall_ms,
					r.trace_dir,
					r.started_at,
					r.completed_at,
					r.scored_at,
					aug.modelParamsKey,
					aug.modelParamsJson,
					aug.vocabId,
					aug.vocabProvenance,
					aug.isFullSuite,
				)
			}
			db.run('DROP TABLE eval_runs;')
			db.run('ALTER TABLE eval_runs_v8 RENAME TO eval_runs;')
			db.run('CREATE INDEX IF NOT EXISTS idx_runs_dataset_mode ON eval_runs(dataset_id, mode);')
			db.run(
				'CREATE INDEX IF NOT EXISTS idx_runs_provider ON eval_runs(provider_id, started_at DESC);',
			)
			db.run('CREATE INDEX IF NOT EXISTS idx_runs_started_at ON eval_runs(started_at DESC);')
			db.run(
				'CREATE INDEX IF NOT EXISTS idx_runs_dataset_started ON eval_runs(dataset_id, started_at DESC);',
			)
			db.run('CREATE INDEX IF NOT EXISTS idx_runs_vocab ON eval_runs(vocab_id);')

			// Rebuild model_excluded_runs with FK & pruned orphans
			db.run('DROP TABLE IF EXISTS model_excluded_runs;')
			db.run(MODEL_EXCLUDED_RUNS_V8_DDL)
			const insExcl = db.query(
				'INSERT INTO model_excluded_runs (run_id, excluded_at) VALUES (?, ?)',
			)
			for (const e of validExclusions) {
				insExcl.run(e.run_id, e.excluded_at)
			}

			// Create & populate run_dimensions
			db.run(RUN_DIMENSIONS_V8_DDL)
			const insDim = db.query(`
				INSERT INTO run_dimensions (
					run_id, dimension_id, slice_key, status, value, evaluator_version,
					evaluated_count, eligible_count, details_json, computed_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			`)
			for (const d of dimensionRowsToInsert) {
				insDim.run(
					d.runId,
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

			// Drop legacy mutable glossary table (all rows migrated to vocab_versions)
			db.run('DROP TABLE IF EXISTS dataset_glossaries;')

			db.run('PRAGMA user_version = 8;')
		})
		tx()
	} finally {
		db.run('PRAGMA foreign_keys = ON;')
	}

	const fkViolations = db.query('PRAGMA foreign_key_check').all()
	if (fkViolations.length > 0) {
		throw new Error(
			`Foreign key check failed after v8 migration (${fkViolations.length} violations)`,
		)
	}

	return {
		totalRuns: runRows.length,
		totalSlices: aggRows.length,
		judgedRunsVerified,
		nullMerRunsVerified,
		orphanExclusionsRemoved,
		vocabVersionsCreated: plannedVocabs.size + 1,
		dimensionsWritten: dimensionRowsToInsert.length,
		partialRunsTagged,
		nonDefaultParamRunsTagged,
		audioArbRunsSeparated: runsWithAudioArb.size,
		maxUmerParityDelta: Number(maxUmerParityDelta.toFixed(9)),
		maxRuleMerParityDelta: Number(maxRuleMerParityDelta.toFixed(9)),
		userVersionAfter: 8,
	}
}

export interface V8ReconcileStats {
	runsReparameterized: number
	duplicateVocabStubsMerged: number
	runsRelinkedToActiveVocab: number
}

/**
 * Idempotently reconcile an already-v8 database against current disk glossaries and
 * refined extractModelParams() rules:
 * 1. Re-derives eval_runs.model_params_key / model_params_json from invoke_config_json.
 * 2. Merges any inactive flat (entries_json IS NULL) suite_glossary stub whose flat terms
 *    match the dataset's active disk glossary (entries_json IS NOT NULL), repointing runs
 *    to the active vocab_id while keeping vocab_provenance = 'legacy_flat'.
 */
export function reconcileV8DatabaseInPlace(
	db: Database,
	diskGlossaries: ReadonlyMap<string, DiskGlossaryInfo>,
): V8ReconcileStats {
	let runsReparameterized = 0
	let duplicateVocabStubsMerged = 0
	let runsRelinkedToActiveVocab = 0

	const tx = db.transaction(() => {
		const runs = db
			.query<
				{
					run_id: string
					mode: EvalMode
					invoke_config_json: string | null
					model_params_key: string
					model_params_json: string
				},
				[]
			>(
				'SELECT run_id, mode, invoke_config_json, model_params_key, model_params_json FROM eval_runs',
			)
			.all()

		const updateParamsStmt = db.prepare(
			'UPDATE eval_runs SET model_params_key = ?, model_params_json = ? WHERE run_id = ?',
		)
		for (const row of runs) {
			let cfg: EvalInvokeConfig | null = null
			if (row.invoke_config_json) {
				try {
					cfg = JSON.parse(row.invoke_config_json) as EvalInvokeConfig
				} catch {
					cfg = null
				}
			}
			const extracted = extractModelParams(cfg, row.mode)
			const nextJson = JSON.stringify(extracted.params)
			if (row.model_params_key !== extracted.key || row.model_params_json !== nextJson) {
				updateParamsStmt.run(extracted.key, nextJson, row.run_id)
				runsReparameterized++
			}
		}

		// Sync active disk glossaries and merge any duplicate flat inactive stubs for the same dataset
		const activeRows = db
			.query<
				{
					vocab_id: string
					dataset_id: string
					terms_json: string
					entries_json: string | null
				},
				[]
			>(
				"SELECT vocab_id, dataset_id, terms_json, entries_json FROM vocab_versions WHERE kind = 'suite_glossary' AND is_active = 1 AND dataset_id IS NOT NULL",
			)
			.all()

		const activeByDataset = new Map(activeRows.map((r) => [r.dataset_id, r]))
		for (const [datasetId, info] of diskGlossaries) {
			const disk = info.file
			const snap = buildVocabSnapshotHash(disk.terms, disk.entries)
			const diskVocabId = computeVocabId('suite_glossary', datasetId, snap.contentSha256)
			const existing = db
				.query<{ vocab_id: string }, [string]>(
					'SELECT vocab_id FROM vocab_versions WHERE vocab_id = ?',
				)
				.get(diskVocabId)
			if (!existing) {
				db.run(
					"UPDATE vocab_versions SET is_active = 0 WHERE dataset_id = ? AND kind = 'suite_glossary' AND is_active = 1",
					[datasetId],
				)
				db.run(
					`INSERT INTO vocab_versions (
						vocab_id, dataset_id, version_label, kind, content_sha256, terms_json, entries_json,
						term_count, has_lang_buckets, source, summary, model_used, is_active, created_at
					) VALUES (?, ?, ?, 'suite_glossary', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
					[
						diskVocabId,
						datasetId,
						`v${disk.version}`,
						snap.contentSha256,
						JSON.stringify(snap.terms),
						disk.entries && disk.entries.length > 0 ? JSON.stringify(disk.entries) : null,
						snap.terms.length,
						snap.hasLangBuckets ? 1 : 0,
						disk.source,
						disk.summary,
						`glossary.json@${disk.version}`,
						disk.updatedAt,
					],
				)
			} else {
				db.run(
					"UPDATE vocab_versions SET is_active = CASE WHEN vocab_id = ? THEN 1 ELSE 0 END WHERE dataset_id = ? AND kind = 'suite_glossary'",
					[diskVocabId, datasetId],
				)
			}
			activeByDataset.set(datasetId, {
				vocab_id: diskVocabId,
				dataset_id: datasetId,
				terms_json: JSON.stringify(snap.terms),
				entries_json: disk.entries && disk.entries.length > 0 ? JSON.stringify(disk.entries) : null,
			})
		}

		for (const [datasetId, active] of activeByDataset) {
			const activeFlatKey = JSON.stringify(
				cleanOrderedVocabTerms(JSON.parse(active.terms_json) as string[]),
			)
			const stubs = db
				.query<
					{ vocab_id: string; terms_json: string; entries_json: string | null },
					[string, string]
				>(
					"SELECT vocab_id, terms_json, entries_json FROM vocab_versions WHERE dataset_id = ? AND kind = 'suite_glossary' AND vocab_id != ? AND is_active = 0 AND entries_json IS NULL",
				)
				.all(datasetId, active.vocab_id)

			for (const stub of stubs) {
				let stubTerms: string[]
				try {
					stubTerms = JSON.parse(stub.terms_json) as string[]
				} catch {
					continue
				}
				if (JSON.stringify(cleanOrderedVocabTerms(stubTerms)) !== activeFlatKey) continue
				const res = db
					.prepare('UPDATE eval_runs SET vocab_id = ? WHERE vocab_id = ?')
					.run(active.vocab_id, stub.vocab_id)
				runsRelinkedToActiveVocab += Number(res.changes ?? 0)
				db.run('DELETE FROM vocab_versions WHERE vocab_id = ?', [stub.vocab_id])
				duplicateVocabStubsMerged++
			}
		}
	})
	tx()

	return {
		runsReparameterized,
		duplicateVocabStubsMerged,
		runsRelinkedToActiveVocab,
	}
}

export function migrateLiveDatabaseV7ToV8(options: {
	dbPath: string
	datasetsRoot?: string | readonly string[] | readonly SuiteSourceInput[]
	backupDir?: string
	dryRun?: boolean
}): V8MigrationReport {
	const t0 = performance.now()
	const resolvedDbPath = resolve(options.dbPath)
	if (!existsSync(resolvedDbPath)) {
		throw new Error(`Database not found: ${resolvedDbPath}`)
	}

	const diskGlossaries = loadDiskGlossariesMap(options.datasetsRoot)

	if (options.dryRun) {
		const ro = new Database(resolvedDbPath, { readonly: true })
		try {
			const uv = Number(
				ro.query<{ user_version: number }, []>('PRAGMA user_version').get()?.user_version ?? 0,
			)
			if (uv >= 8) {
				const totalRuns = Number(
					ro.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM eval_runs').get()?.n ?? 0,
				)
				const totalSlices = Number(
					ro.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM run_slice_aggregates').get()?.n ??
						0,
				)
				const dims = Number(
					ro.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM run_dimensions').get()?.n ?? 0,
				)
				const vocabs = Number(
					ro.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM vocab_versions').get()?.n ?? 0,
				)
				return {
					dryRun: true,
					dbPath: resolvedDbPath,
					backupPath: null,
					totalRuns,
					totalSlices,
					judgedRunsVerified: 0,
					nullMerRunsVerified: 0,
					orphanExclusionsRemoved: [],
					vocabVersionsCreated: vocabs,
					dimensionsWritten: dims,
					partialRunsTagged: 0,
					nonDefaultParamRunsTagged: 0,
					audioArbRunsSeparated: 0,
					maxUmerParityDelta: 0,
					maxRuleMerParityDelta: 0,
					userVersionAfter: uv,
					elapsedMs: Number((performance.now() - t0).toFixed(1)),
				}
			}

			// Readonly audit via in-memory preview without touching disk
			const totalRuns = Number(
				ro.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM eval_runs').get()?.n ?? 0,
			)
			const totalSlices = Number(
				ro.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM run_slice_aggregates').get()?.n ?? 0,
			)
			const orphans = ro
				.query<{ run_id: string }, []>(
					'SELECT e.run_id FROM model_excluded_runs e LEFT JOIN eval_runs r ON r.run_id = e.run_id WHERE r.run_id IS NULL',
				)
				.all()
				.map((x) => x.run_id)
			const judged = Number(
				ro
					.query<{ n: number }, []>(
						"SELECT COUNT(*) AS n FROM run_slice_aggregates WHERE slice_key = 'ALL' AND json_extract(ext_metrics_json, '$.unifiedMer') IS NOT NULL",
					)
					.get()?.n ?? 0,
			)
			const nullMer = Number(
				ro
					.query<{ n: number }, []>(
						"SELECT COUNT(*) AS n FROM run_slice_aggregates WHERE slice_key = 'ALL' AND norm_mer IS NULL",
					)
					.get()?.n ?? 0,
			)
			return {
				dryRun: true,
				dbPath: resolvedDbPath,
				backupPath: null,
				totalRuns,
				totalSlices,
				judgedRunsVerified: judged,
				nullMerRunsVerified: nullMer,
				orphanExclusionsRemoved: orphans,
				vocabVersionsCreated: diskGlossaries.size + 1,
				dimensionsWritten: totalSlices * 2,
				partialRunsTagged: 0,
				nonDefaultParamRunsTagged: 0,
				audioArbRunsSeparated: 0,
				maxUmerParityDelta: 0,
				maxRuleMerParityDelta: 0,
				userVersionAfter: 8,
				elapsedMs: Number((performance.now() - t0).toFixed(1)),
			}
		} finally {
			ro.close()
		}
	}

	const backupDir = resolve(options.backupDir ?? join(dirname(resolvedDbPath), 'backups'))
	mkdirSync(backupDir, { recursive: true })
	const stamp = new Date().toISOString().replace(/[:.]/g, '-')
	const backupPath = join(backupDir, `eval.v7.${stamp}.sqlite`)
	const stagingPath = `${resolvedDbPath}.v8.staging`
	if (existsSync(stagingPath)) rmSync(stagingPath, { force: true })

	// Step 1: Acquire SQLite EXCLUSIVE locking mode on production DB (blocks uncooperative legacy v7 writers!)
	const prod = new Database(resolvedDbPath)
	try {
		const currentVersion = Number(
			prod.query<{ user_version: number }, []>('PRAGMA user_version').get()?.user_version ?? 0,
		)
		if (currentVersion >= 8) {
			prod.run('PRAGMA busy_timeout = 2000;')
			prod.run('PRAGMA foreign_keys = ON;')
			const reconcileBackupPath = join(backupDir, `eval.v8-reconcile.${stamp}.sqlite`)
			const escapedReconcileBackup = reconcileBackupPath.replace(/'/g, "''")
			prod.run(`VACUUM INTO '${escapedReconcileBackup}';`)
			const reconcile = reconcileV8DatabaseInPlace(prod, diskGlossaries)
			const totalRuns = Number(
				prod.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM eval_runs').get()?.n ?? 0,
			)
			const totalSlices = Number(
				prod.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM run_slice_aggregates').get()?.n ??
					0,
			)
			const dims = Number(
				prod.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM run_dimensions').get()?.n ?? 0,
			)
			const vocabs = Number(
				prod.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM vocab_versions').get()?.n ?? 0,
			)
			prod.close()
			return {
				dryRun: false,
				dbPath: resolvedDbPath,
				backupPath: reconcileBackupPath,
				totalRuns,
				totalSlices,
				judgedRunsVerified: 0,
				nullMerRunsVerified: 0,
				orphanExclusionsRemoved: [],
				vocabVersionsCreated: vocabs,
				dimensionsWritten: dims,
				partialRunsTagged: 0,
				nonDefaultParamRunsTagged: 0,
				audioArbRunsSeparated: 0,
				maxUmerParityDelta: 0,
				maxRuleMerParityDelta: 0,
				userVersionAfter: currentVersion,
				elapsedMs: Number((performance.now() - t0).toFixed(1)),
				reconcile,
			}
		}

		prod.run('PRAGMA busy_timeout = 2000;')
		prod.run('PRAGMA locking_mode = EXCLUSIVE;')
		prod.run('BEGIN EXCLUSIVE; COMMIT;')
		const ck = prod
			.query<{ busy: number; log: number; checkpointed: number }, []>(
				'PRAGMA wal_checkpoint(TRUNCATE)',
			)
			.get()
		if (!ck || ck.busy !== 0 || ck.log !== ck.checkpointed) {
			throw new Error(
				`Cannot migrate: active writer or uncheckpointed WAL frames detected (busy=${ck?.busy}, log=${ck?.log}, checkpointed=${ck?.checkpointed}). Stop Speedo dev/prod server first.`,
			)
		}

		// Step 2: WAL-safe consistent snapshot via VACUUM INTO (runs cleanly outside a transaction while EXCLUSIVE lock stays held!)
		const escapedBackup = backupPath.replace(/'/g, "''")
		prod.run(`VACUUM INTO '${escapedBackup}';`)
		const st = statSync(resolvedDbPath)
		const prodSizeBefore = st.size
		const prodMtimeBefore = st.mtimeMs

		// Step 3: Stage migration on same-filesystem clone
		copyFileSync(backupPath, stagingPath)
		const staging = new Database(stagingPath)
		let stats: Omit<V8MigrationReport, 'dryRun' | 'dbPath' | 'backupPath' | 'elapsedMs'>
		try {
			staging.run('PRAGMA journal_mode = WAL;')
			staging.run('PRAGMA synchronous = NORMAL;')
			staging.run('PRAGMA foreign_keys = ON;')
			stats = migrateDatabaseV7ToV8InPlace(staging, { diskGlossaries })

			// Step 4: Checkpoint staging cleanly into standalone DELETE-journal file and verify
			const stCk = staging
				.query<{ busy: number; log: number; checkpointed: number }, []>(
					'PRAGMA wal_checkpoint(TRUNCATE)',
				)
				.get()
			if (!stCk || stCk.busy !== 0 || stCk.log !== stCk.checkpointed) {
				throw new Error('Staging WAL checkpoint incomplete; aborting before swap')
			}
			staging.run('PRAGMA journal_mode = DELETE;')
		} finally {
			staging.close()
		}

		// Reopen standalone staging file to verify integrity & user_version before swap
		const verifyStaging = new Database(stagingPath, { readonly: true })
		try {
			const uv = Number(
				verifyStaging.query<{ user_version: number }, []>('PRAGMA user_version').get()
					?.user_version ?? 0,
			)
			if (uv !== 8) throw new Error(`Staging user_version expected 8, got ${uv}`)
			const integrity = verifyStaging
				.query<{ integrity_check: string }, []>('PRAGMA integrity_check')
				.get()
			if (integrity?.integrity_check !== 'ok') {
				throw new Error(`Staging integrity_check failed: ${integrity?.integrity_check}`)
			}
			const fk = verifyStaging.query('PRAGMA foreign_key_check').all()
			if (fk.length > 0) {
				throw new Error(`Staging foreign_key_check failed (${fk.length} violations)`)
			}
		} finally {
			verifyStaging.close()
		}

		// Step 5: Re-verify production file unchanged, close prod, atomic rename swap
		const stAfter = statSync(resolvedDbPath)
		if (stAfter.size !== prodSizeBefore || stAfter.mtimeMs !== prodMtimeBefore) {
			throw new Error('Production DB changed unexpectedly during staging; aborting swap')
		}
		prod.close()

		for (const suffix of ['-wal', '-shm']) {
			const sidecar = `${resolvedDbPath}${suffix}`
			if (existsSync(sidecar)) rmSync(sidecar, { force: true })
			const stageSidecar = `${stagingPath}${suffix}`
			if (existsSync(stageSidecar)) rmSync(stageSidecar, { force: true })
		}

		renameSync(stagingPath, resolvedDbPath)

		// Reopen swapped production DB in WAL mode and verify user_version = 8
		const swapped = new Database(resolvedDbPath)
		try {
			swapped.run('PRAGMA journal_mode = WAL;')
			swapped.run('PRAGMA foreign_keys = ON;')
			const uv = Number(
				swapped.query<{ user_version: number }, []>('PRAGMA user_version').get()?.user_version ?? 0,
			)
			if (uv !== 8) throw new Error(`Post-swap user_version expected 8, got ${uv}`)
		} finally {
			swapped.close()
		}

		return {
			dryRun: false,
			dbPath: resolvedDbPath,
			backupPath,
			...stats,
			elapsedMs: Number((performance.now() - t0).toFixed(1)),
		}
	} catch (err) {
		try {
			prod.close()
		} catch {
			// already closed
		}
		if (existsSync(stagingPath)) rmSync(stagingPath, { force: true })
		throw err
	}
}
