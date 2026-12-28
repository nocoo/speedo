import {
	type EvalRunRecord,
	type HotwordSource,
	VOCAB_NONE_ID,
	type VocabProvenance,
	type VocabVersionRecord,
} from '@speedo/shared'

export type VocabFilterMode = 'all' | 'baseline' | 'vocab'

export interface RunVocabInfo {
	hasVocab: boolean
	count: number
	source: HotwordSource
	vocabId?: string
	versionLabel?: string | null
	isActive?: boolean
	hasLangBuckets?: boolean
	provenance?: VocabProvenance
	shortLabel: string
	label: string
	previewTerms: string[]
}

export interface RunSwatch {
	readonly id: string
	readonly label: string
	readonly tokenVar: string
	readonly cssColor: string
}

export const RUN_SWATCHES = [
	{
		id: 'blue',
		label: 'Blue',
		tokenVar: '--basalt-chart-1',
		cssColor: 'hsl(var(--basalt-chart-1))',
	},
	{
		id: 'vermilion',
		label: 'Vermilion',
		tokenVar: '--basalt-chart-12',
		cssColor: 'hsl(var(--basalt-chart-12))',
	},
	{
		id: 'teal',
		label: 'Teal',
		tokenVar: '--basalt-chart-3',
		cssColor: 'hsl(var(--basalt-chart-3))',
	},
	{
		id: 'cobalt',
		label: 'Cobalt',
		tokenVar: '--basalt-chart-16',
		cssColor: 'hsl(var(--basalt-chart-16))',
	},
	{
		id: 'gold',
		label: 'Gold',
		tokenVar: '--basalt-chart-21',
		cssColor: 'hsl(var(--basalt-chart-21))',
	},
	{
		id: 'purple',
		label: 'Purple',
		tokenVar: '--basalt-chart-15',
		cssColor: 'hsl(var(--basalt-chart-15))',
	},
	{
		id: 'green',
		label: 'Green',
		tokenVar: '--basalt-chart-5',
		cssColor: 'hsl(var(--basalt-chart-5))',
	},
	{
		id: 'rose',
		label: 'Rose',
		tokenVar: '--basalt-chart-2',
		cssColor: 'hsl(var(--basalt-chart-2))',
	},
	{
		id: 'cyan',
		label: 'Cyan',
		tokenVar: '--basalt-chart-9',
		cssColor: 'hsl(var(--basalt-chart-9))',
	},
	{
		id: 'emerald',
		label: 'Emerald',
		tokenVar: '--basalt-chart-10',
		cssColor: 'hsl(var(--basalt-chart-10))',
	},
	{
		id: 'tangerine',
		label: 'Tangerine',
		tokenVar: '--basalt-chart-22',
		cssColor: 'hsl(var(--basalt-chart-22))',
	},
	{
		id: 'lime',
		label: 'Lime',
		tokenVar: '--basalt-chart-11',
		cssColor: 'hsl(var(--basalt-chart-11))',
	},
] as const satisfies readonly RunSwatch[]

export function hashRunSwatchIndex(runId: string): number {
	const suffix = runId.match(/^(?:run|tts)_\d{14}_([a-zA-Z0-9]+)$/)?.[1] ?? runId
	const key = `${suffix}::${runId}`
	let h = 0x517cc1b7
	for (let i = 0; i < key.length; i += 1) {
		h = Math.imul(h ^ key.charCodeAt(i), 0x85ebca6b)
		h = ((h << 13) | (h >>> 19)) >>> 0
	}
	h ^= key.length
	h ^= h >>> 16
	h = Math.imul(h, 0x85ebca6b)
	h ^= h >>> 13
	h = Math.imul(h, 0xc2b2ae35)
	h ^= h >>> 16
	return (h >>> 0) % RUN_SWATCHES.length
}

export function getRunSwatch(runId: string): RunSwatch {
	return RUN_SWATCHES[hashRunSwatchIndex(runId)] ?? RUN_SWATCHES[0]
}

export function formatShortRunId(runId: string): string {
	const structured = runId.match(/^(?:run|tts)_\d{14}_([a-zA-Z0-9]+)$/)
	if (structured?.[1]) {
		return `#${structured[1]}`
	}
	if (runId.length > 8) {
		return `#${runId.slice(-6)}`
	}
	return `#${runId}`
}

function pad2(n: number): string {
	return String(n).padStart(2, '0')
}

export function formatRunTimestamp(isoOrId: string, fallbackRunId?: string): string {
	let date: Date | null = null
	if (isoOrId) {
		const parsed = new Date(isoOrId)
		if (!Number.isNaN(parsed.getTime())) {
			date = parsed
		}
	}
	if (!date && fallbackRunId) {
		const match = fallbackRunId.match(/^(?:run|tts)_(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_/)
		if (match) {
			const [, y, m, d, hh, mm, ss] = match
			const utcDate = new Date(
				Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)),
			)
			if (!Number.isNaN(utcDate.getTime())) {
				date = utcDate
			}
		}
	}
	if (!date) return '—'
	return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function hasHotwordsConfig(run: Pick<EvalRunRecord, 'invokeConfig'>): boolean {
	return Boolean(run.invokeConfig?.hotwords && run.invokeConfig.hotwords.length > 0)
}

export function getRunVocabInfo(
	run: Pick<EvalRunRecord, 'invokeConfig' | 'vocabId' | 'vocabProvenance'>,
	vocab?: VocabVersionRecord | null,
): RunVocabInfo {
	const terms = (run.invokeConfig?.hotwords ?? vocab?.terms ?? [])
		.map((t) => t.trim())
		.filter(Boolean)
	const count = vocab && vocab.kind !== 'none' ? vocab.termCount : terms.length
	const vocabId = run.vocabId ?? vocab?.vocabId ?? (count === 0 ? VOCAB_NONE_ID : 'custom')
	const provenance: VocabProvenance = run.vocabProvenance ?? (count === 0 ? 'none' : 'exact')

	if (count === 0 || vocabId === VOCAB_NONE_ID) {
		return {
			hasVocab: false,
			count: 0,
			source: 'none',
			vocabId: VOCAB_NONE_ID,
			versionLabel: 'Baseline',
			isActive: false,
			hasLangBuckets: false,
			provenance: 'none',
			shortLabel: 'Baseline',
			label: 'No Vocab',
			previewTerms: [],
		}
	}

	const source: HotwordSource =
		run.invokeConfig?.hotwordSource ??
		(vocab?.kind === 'suite_glossary' ? 'suite_glossary' : 'custom')
	const versionLabel = vocab?.versionLabel ?? null
	const isActive = Boolean(vocab?.isActive)
	const hasLangBuckets = Boolean(vocab?.hasLangBuckets)

	const shortLabel =
		versionLabel && vocab?.kind === 'suite_glossary'
			? `${versionLabel} · ${count}`
			: versionLabel && vocab?.kind === 'custom'
				? `Custom · ${count}`
				: source === 'suite_glossary'
					? `Glossary · ${count}`
					: source === 'suite_glossary+custom'
						? `Glossary+ · ${count}`
						: `Vocab · ${count}`
	const label =
		versionLabel && vocab?.kind === 'suite_glossary'
			? `Suite Glossary ${versionLabel} (${count} terms)`
			: source === 'suite_glossary'
				? `Suite Glossary (${count} terms)`
				: source === 'suite_glossary+custom'
					? `Suite Glossary + Custom (${count} terms)`
					: `Custom Vocab (${count} terms)`
	return {
		hasVocab: true,
		count,
		source,
		vocabId,
		versionLabel,
		isActive,
		hasLangBuckets,
		provenance,
		shortLabel,
		label,
		previewTerms: (vocab?.terms ?? terms).slice(0, 10),
	}
}

export function matchesVocabFilter(
	run: Pick<EvalRunRecord, 'invokeConfig'>,
	filter: VocabFilterMode | undefined,
): boolean {
	if (!filter || filter === 'all') return true
	const hasVocab = hasHotwordsConfig(run)
	return filter === 'vocab' ? hasVocab : !hasVocab
}
