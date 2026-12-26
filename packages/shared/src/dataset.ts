import type { SpeakerTurnSegment } from './provider.ts'

export type DatasetTier = 'tier0_smoke' | 'tier1_golden' | 'tier2_stress'

export type AlignmentSource = 'mfa_gold' | 'qwen3_fa_80ms'

export type ProbeScriptFamily =
	| 'Latn'
	| 'Hans'
	| 'Hant'
	| 'Jpan'
	| 'Hang'
	| 'Arab'
	| 'Hebr'
	| 'Cyrl'
	| 'Grek'
	| 'Deva'
	| 'Beng'
	| 'Gujr'
	| 'Guru'
	| 'Orya'
	| 'Taml'
	| 'Telu'
	| 'Knda'
	| 'Mlym'
	| 'Sinh'
	| 'Thai'
	| 'Laoo'
	| 'Khmr'
	| 'Mymr'
	| 'Geor'
	| 'Armn'

export interface ProbeContractSpec {
	expectedScript?: ProbeScriptFamily
	noInternalScriptSpaces?: boolean
	checkCjkLatinSpacing?: boolean
	compoundTargets?: string[]
	forbiddenTranslations?: string[]
	bgForbiddenTerms?: string[]
	distractorTerms?: string[]
	postGapRequiredTerms?: string[]
	acceptedEquivalents?: Array<{ source: string; variants: string[] }>
	refVerbatim?: string
	refClean?: string
	fillerTerms?: string[]
}

export interface AlignmentMeta {
	source: AlignmentSource
	model: string
	resolutionMs: number
	zeroDurationCount: number
	clampedCount: number
	monotonicRepaired: boolean
	healthScore: number
	chunked?: boolean
	alignedAt: string
}

export interface WordAlignment {
	unit: string
	startMs: number
	endMs: number
}

export interface SampleSourceRef {
	datasetId: string
	sampleId: string
}

export interface ManifestSample {
	sampleId: string
	sourceRef?: SampleSourceRef
	tier: DatasetTier
	audio: {
		relativePath: string
		sha256: string
		durationMs: number
		sampleRate: 8000 | 16000
		speechOnsetMs: number | null
		speechOffsetMs: number | null
	}
	groundTruth: {
		language: string
		refFormatted: string
		refSpoken: string
		entities: string[]
		itnSpans?: {
			requireItn: string[]
			forbidItn: string[]
		}
		speakerTurns?: SpeakerTurnSegment[]
		probeContract?: ProbeContractSpec
		isNonSpeechFixture: boolean
	}
	wordAlignments: WordAlignment[]
	alignmentMeta?: AlignmentMeta
	tags: {
		slice: string
		subslice: string
		domain: string
		acoustic: string
		phenomena: string[]
		speakerId: string
		source: string
		hasWordAlignments: boolean
	}
}

export interface DatasetCard {
	datasetId: string
	name: string
	version: string
	description: string
	manifestFile: string
	slicesIndexFile?: string
	manifestSha256: string
	sampleCount: number
	speechSampleCount: number
	nonSpeechCount: number
	mfaWordAlignedSamples: number
	totalDurationMs: number
	audioFormat: string
	alignerInfo: string
	tierBreakdown: Record<string, number>
	sliceBreakdown: Record<string, number>
	subsliceBreakdown?: Record<string, number>
	languageBreakdown: Record<string, number>
	composedFrom?: string[]
	createdAt: string
}

export const SUITE_GLOSSARY_MAX_TERMS = 1000

export type GlossaryTermTier = 'P0' | 'P1' | 'P2' | 'P3'

export type GlossaryTermCategory =
	'person' | 'organization' | 'product' | 'term' | 'location' | 'title' | 'acronym' | 'other'

export interface SuiteGlossaryEntry {
	term: string
	tier: GlossaryTermTier
	category: GlossaryTermCategory
	lang?: string
	rationale?: string
}

export interface SuiteGlossaryFile {
	schemaVersion: '1.0'
	datasetId: string
	version: string
	source: 'ai' | 'manual'
	summary: string
	updatedAt: string
	terms: string[]
	entries?: SuiteGlossaryEntry[]
}

export interface GlossaryLintIssue {
	severity: 'error' | 'warning'
	code:
		| 'over_capacity'
		| 'empty_term'
		| 'duplicate_term'
		| 'banned_generic'
		| 'short_latin_term'
		| 'sentence_fragment'
		| 'zero_hit'
		| 'spaced_acronym_only'
		| 'substring_overlap'
		| 'diacritic_term'
		| 'uncovered_slice'
		| 'unbucketed_multilingual'
	term?: string
	detail: string
}

export interface GlossaryLintReport {
	termCount: number
	maxTerms: number
	speechSampleCount: number
	hitTermCount: number
	zeroHitCount: number
	multiHitTermCount: number
	coveredClipCount: number
	clipCoveragePct: number
	entityTotalOccurrences: number
	entityCoveredOccurrences: number
	entityRecallPct: number | null
	sliceCoverage: Record<string, { covered: number; total: number }>
	tierBreakdown: Record<GlossaryTermTier, number>
	prefixBudgets: {
		top80Chars: number
		top120ApproxTokens: number
		top200Count: number
		top500Count: number
		top1000Count: number
	}
	errors: GlossaryLintIssue[]
	warnings: GlossaryLintIssue[]
	ok: boolean
}

export interface DatasetGlossaryRecord {
	datasetId: string
	terms: string[]
	source: 'ai' | 'manual'
	summary: string
	modelUsed: string
	updatedAt: string
}

export type SuiteSourceKind = 'builtin' | 'external'

export interface SuiteSourceConfig {
	id: string
	path: string
	label?: string
	enabled: boolean
	addedAt: string
}

export interface SuiteSourceStatus {
	id: string
	kind: SuiteSourceKind
	path: string
	resolvedPath: string | null
	label: string
	enabled: boolean
	exists: boolean
	datasetIds: string[]
	suiteCount: number
	error?: string
}

export interface FolderBrowseEntry {
	name: string
	path: string
	suiteCount: number
	isSuiteRoot: boolean
}

export interface FolderBrowseResponse {
	currentPath: string
	parentPath: string | null
	detectedSuites: number
	resolvedSuiteRoot: string | null
	entries: FolderBrowseEntry[]
}

export interface NativeFolderPickResponse {
	supported: boolean
	cancelled: boolean
	path: string | null
	resolvedSuiteRoot: string | null
	detectedSuites: number
	error?: string
}

export interface DatasetCatalogEntry {
	datasetId: string
	name: string
	description?: string
	version: string
	relativeDir: string
	manifestSha256: string
	sampleCount: number
	speechSampleCount: number
	nonSpeechCount: number
	mfaWordAlignedSamples: number
	totalDurationMs: number
	tiers: Record<string, number>
	slices: Record<string, number>
	languages: Record<string, number>
	composedFrom?: string[]
	createdAt: string
	note?: string
	noteUpdatedAt?: string | null
	glossary?: DatasetGlossaryRecord | null
	sourceKind?: SuiteSourceKind
	sourceId?: string
	sourceLabel?: string
	sourcePath?: string
}

export interface DatasetCatalog {
	schemaVersion: string
	updatedAt: string
	datasets: DatasetCatalogEntry[]
}

export interface DatasetRunSelector {
	datasetId: string
	tiers?: DatasetTier[]
	slices?: string[]
	subslices?: string[]
	languages?: string[]
	domains?: string[]
	acoustics?: string[]
	phenomena?: string[]
	requireWordAlignments?: boolean
	fixtureMode?: 'include' | 'exclude' | 'only'
	sampleIds?: string[]
	limitPerSlice?: number
	maxSamples?: number
}

export interface SelectorPreviewCaseItem {
	sampleId: string
	slice: string
	language: string
	durationMs: number
	isNonSpeech: boolean
	hasWordAlignments: boolean
}

export interface SelectorPreviewResponse {
	matchedCount: number
	speechCount: number
	nonSpeechCount: number
	mfaAlignedCount: number
	totalDurationMs: number
	minDurationMs: number
	maxDurationMs: number
	avgDurationMs: number
	sliceCounts: Record<string, number>
	languageCounts: Record<string, number>
	selectedSamplesSha256: string
	sampleIds: string[]
	cases: SelectorPreviewCaseItem[]
}

export interface DatasetDetailResponse {
	card: DatasetCard
	facets: {
		tiers: string[]
		slices: string[]
		subslices: string[]
		languages: string[]
		domains: string[]
		acoustics: string[]
		phenomena: string[]
	}
	samples: ManifestSample[]
}
