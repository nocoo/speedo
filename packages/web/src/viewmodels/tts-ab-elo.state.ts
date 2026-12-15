import type { TtsAbVoteRecord } from '@speedo/shared'

export const DEFAULT_TARGET_LUFS = -16

export interface LoudnessMatchGain {
	gainDb: number
	linearGain: number
	applied: boolean
}

export interface TtsEloStanding {
	runId: string
	label: string
	elo: number
	ci95Low: number
	ci95High: number
	wins: number
	losses: number
	ties: number
	bothBad: number
	matches: number
}

export interface ComputeBradleyTerryOptions {
	sourceFilter?: 'all' | 'human' | 'audio_llm_pairwise'
	runLabels?: Readonly<Record<string, string>>
	iterations?: number
	seed?: string
}

export function computeLoudnessMatchGainDb(
	lufsIntegrated: number | null | undefined,
	targetLufs = DEFAULT_TARGET_LUFS,
): LoudnessMatchGain {
	if (lufsIntegrated === null || lufsIntegrated === undefined || !Number.isFinite(lufsIntegrated)) {
		return { gainDb: 0, linearGain: 1, applied: false }
	}
	const rawDelta = targetLufs - lufsIntegrated
	const clamped = Math.max(-18, Math.min(18, Number(rawDelta.toFixed(2))))
	const linearGain = Number((10 ** (clamped / 20)).toFixed(4))
	return {
		gainDb: clamped,
		linearGain,
		applied: true,
	}
}

function createSeededRng(seedStr: string): (limit: number) => number {
	let h = 2166136261
	for (let i = 0; i < seedStr.length; i++) {
		h ^= seedStr.charCodeAt(i)
		h = Math.imul(h, 16777619)
	}
	let state = h >>> 0
	return (limit: number) => {
		state ^= state << 13
		state ^= state >>> 17
		state ^= state << 5
		return ((state >>> 0) / 4294967296) * limit
	}
}

function solveBradleyTerryScores(
	runIds: readonly string[],
	votes: readonly TtsAbVoteRecord[],
): Map<string, number> {
	const n = runIds.length
	const scores = new Map<string, number>()

	const idxById = new Map(runIds.map((id, idx) => [id, idx]))
	const wins = new Float64Array(n)
	const comps = Array.from({ length: n }, () => new Float64Array(n))

	for (const v of votes) {
		const a = idxById.get(v.runAId)
		const b = idxById.get(v.runBId)
		if (a === undefined || b === undefined || a === b || v.winner === 'both_bad') continue
		const rowA = comps.at(a)
		const rowB = comps.at(b)
		if (!rowA || !rowB) continue
		rowA[b] = (rowA[b] ?? 0) + 1
		rowB[a] = (rowB[a] ?? 0) + 1
		if (v.winner === 'a') {
			wins[a] = (wins[a] ?? 0) + 1
		} else if (v.winner === 'b') {
			wins[b] = (wins[b] ?? 0) + 1
		} else {
			wins[a] = (wins[a] ?? 0) + 0.5
			wins[b] = (wins[b] ?? 0) + 0.5
		}
	}

	// Mild Jeffreys-style anchor pseudo-ties prevent divergence for 100%-win components
	const PRIOR_STRENGTH = 0.25
	const strengths = Array<number>(n).fill(1)

	for (let iter = 0; iter < 60; iter++) {
		let maxChange = 0
		for (let i = 0; i < n; i++) {
			const sI = strengths.at(i) ?? 1
			let denom = (2 * PRIOR_STRENGTH) / (sI + 1)
			const row = comps.at(i)
			for (let j = 0; j < n; j++) {
				const cIJ = row?.at(j) ?? 0
				if (i === j || cIJ === 0) continue
				const sJ = strengths.at(j) ?? 1
				denom += cIJ / (sI + sJ)
			}
			const next = Math.max(1e-6, ((wins[i] ?? 0) + PRIOR_STRENGTH) / denom)
			const relDiff = Math.abs(next - sI) / Math.max(1e-9, sI)
			if (relDiff > maxChange) maxChange = relDiff
			strengths[i] = next
		}
		// Normalize geometric mean to 1
		const logSum = strengths.reduce((acc, s) => acc + Math.log(s), 0)
		const scale = Math.exp(-logSum / n)
		for (let i = 0; i < n; i++) {
			strengths[i] = (strengths.at(i) ?? 1) * scale
		}
		if (maxChange < 1e-6) break
	}

	const eloScale = 400 / Math.LN10
	for (let i = 0; i < n; i++) {
		const id = runIds[i]
		if (id) {
			scores.set(id, 1500 + eloScale * Math.log(strengths.at(i) ?? 1))
		}
	}
	return scores
}

export function computeBradleyTerryElo(
	votes: readonly TtsAbVoteRecord[],
	options?: ComputeBradleyTerryOptions,
): TtsEloStanding[] {
	const sourceFilter = options?.sourceFilter ?? 'all'
	const filtered = sourceFilter === 'all' ? votes : votes.filter((v) => v.source === sourceFilter)
	if (filtered.length === 0) return []

	const counts = new Map<
		string,
		{ wins: number; losses: number; ties: number; bothBad: number; matches: number }
	>()
	const ensure = (id: string) => {
		let entry = counts.get(id)
		if (!entry) {
			entry = { wins: 0, losses: 0, ties: 0, bothBad: 0, matches: 0 }
			counts.set(id, entry)
		}
		return entry
	}

	for (const v of filtered) {
		const a = ensure(v.runAId)
		const b = ensure(v.runBId)
		a.matches += 1
		b.matches += 1
		if (v.winner === 'a') {
			a.wins += 1
			b.losses += 1
		} else if (v.winner === 'b') {
			b.wins += 1
			a.losses += 1
		} else if (v.winner === 'tie') {
			a.ties += 1
			b.ties += 1
		} else {
			a.bothBad += 1
			b.bothBad += 1
		}
	}

	const runIds = [...counts.keys()].sort()
	const pointMap = solveBradleyTerryScores(runIds, filtered)

	const iterations = Math.max(10, options?.iterations ?? 2000)
	const rng = createSeededRng(options?.seed ?? 'tts-bradley-terry-v1')
	const samplesById = new Map<string, number[]>(runIds.map((id) => [id, []]))
	const nVotes = filtered.length

	const fallbackVote = filtered[0]
	for (let it = 0; it < iterations; it++) {
		const resample: TtsAbVoteRecord[] = []
		for (let k = 0; k < nVotes; k++) {
			const picked = filtered[Math.floor(rng(nVotes))] ?? fallbackVote
			if (picked) resample.push(picked)
		}
		const bootMap = solveBradleyTerryScores(runIds, resample)
		for (const id of runIds) {
			samplesById.get(id)?.push(bootMap.get(id) ?? 1500)
		}
	}

	const standings: TtsEloStanding[] = runIds.map((runId) => {
		const stat = counts.get(runId) ?? { wins: 0, losses: 0, ties: 0, bothBad: 0, matches: 0 }
		const elo = Number((pointMap.get(runId) ?? 1500).toFixed(1))
		const boot = (samplesById.get(runId) ?? [elo]).slice().sort((a, b) => a - b)
		const loIdx = Math.max(0, Math.floor((boot.length - 1) * 0.025))
		const hiIdx = Math.min(boot.length - 1, Math.ceil((boot.length - 1) * 0.975))
		const ci95Low = Number((boot[loIdx] ?? elo).toFixed(1))
		const ci95High = Number((boot[hiIdx] ?? elo).toFixed(1))
		return {
			runId,
			label: options?.runLabels?.[runId] ?? runId,
			elo,
			ci95Low,
			ci95High,
			...stat,
		}
	})

	return standings.sort((a, b) => b.elo - a.elo || a.runId.localeCompare(b.runId))
}
