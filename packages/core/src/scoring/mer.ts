import type { AlignmentStep, AlignOp, WordAlignment } from '@speedo/shared'

export interface EditAlignmentResult {
	s: number
	d: number
	i: number
	n: number
	errorRate: number | null
	steps: AlignmentStep[]
}

const FULL_DP_CELL_LIMIT = 250_000

function toCodePoints(str: string): Uint32Array {
	const out = new Uint32Array(str.length)
	let len = 0
	for (let i = 0; i < str.length; i++) {
		const cp = str.codePointAt(i) as number
		out[len++] = cp
		if (cp > 0xffff) i++
	}
	return len === out.length ? out : out.subarray(0, len)
}

export function computeCharEditDistance(refStr: string, hypStr: string): number {
	if (refStr === hypStr) return 0
	const refUnits = toCodePoints(refStr)
	const hypUnits = toCodePoints(hypStr)
	let n = refUnits.length
	let m = hypUnits.length
	if (n === 0) return m
	if (m === 0) return n

	let start = 0
	const minLen = n < m ? n : m
	while (start < minLen && refUnits[start] === hypUnits[start]) {
		start++
	}
	while (n > start && m > start && refUnits[n - 1] === hypUnits[m - 1]) {
		n--
		m--
	}

	const rn = n - start
	const rm = m - start
	if (rn === 0) return rm
	if (rm === 0) return rn

	if (rn * rm > FULL_DP_CELL_LIMIT) {
		const halfWidth = Math.min(Math.max(rn, rm), Math.max(128, Math.abs(rn - rm) + 128))
		const INF = 0x3fffffff
		let prev = new Int32Array(rm + 1)
		let curr = new Int32Array(rm + 1)
		prev.fill(INF)
		const initMax = Math.min(rm, halfWidth)
		for (let j = 0; j <= initMax; j++) prev[j] = j

		for (let i = 1; i <= rn; i++) {
			const cMin = Math.max(1, i - halfWidth)
			const cMax = Math.min(rm, i + halfWidth)
			curr.fill(INF, Math.max(0, cMin - 1), Math.min(rm + 1, cMax + 2))
			if (i <= halfWidth) curr[0] = i
			const rTok = refUnits[start + i - 1]
			for (let j = cMin; j <= cMax; j++) {
				const cost = rTok === hypUnits[start + j - 1] ? 0 : 1
				const diag = (prev[j - 1] ?? INF) + cost
				const del = (prev[j] ?? INF) + 1
				const ins = (curr[j - 1] ?? INF) + 1
				let best = diag < del ? diag : del
				if (ins < best) best = ins
				curr[j] = best
			}
			const tmp = prev
			prev = curr
			curr = tmp
		}
		return prev[rm] ?? rm
	}

	let prev = new Int32Array(rm + 1)
	let curr = new Int32Array(rm + 1)
	for (let j = 0; j <= rm; j++) prev[j] = j

	for (let i = 1; i <= rn; i++) {
		curr[0] = i
		const rTok = refUnits[start + i - 1]
		for (let j = 1; j <= rm; j++) {
			const cost = rTok === hypUnits[start + j - 1] ? 0 : 1
			const diag = (prev[j - 1] ?? 0) + cost
			const del = (prev[j] ?? 0) + 1
			const ins = (curr[j - 1] ?? 0) + 1
			let best = diag < del ? diag : del
			if (ins < best) best = ins
			curr[j] = best
		}
		const tmp = prev
		prev = curr
		curr = tmp
	}
	return prev[rm] ?? 0
}

function alignMerUnitsBanded(
	refUnits: readonly string[],
	hypUnits: readonly string[],
	refWordTimings?: readonly (WordAlignment | undefined)[],
): EditAlignmentResult {
	const n = refUnits.length
	const m = hypUnits.length
	const INF = 0x3fffffff
	const halfWidth = Math.min(Math.max(n, m), Math.max(128, Math.abs(n - m) + 128))
	const bandCols = halfWidth * 2 + 1
	const dp = new Int32Array((n + 1) * bandCols)
	dp.fill(INF)

	const cellIdx = (r: number, c: number): number => {
		const delta = c - r + halfWidth
		if (delta < 0 || delta >= bandCols) return -1
		return r * bandCols + delta
	}

	const getDp = (r: number, c: number): number => {
		const idx = cellIdx(r, c)
		return idx >= 0 ? (dp[idx] ?? INF) : INF
	}

	for (let c = Math.max(0, n - halfWidth); c <= Math.min(m, n + halfWidth); c++) {
		const idx = cellIdx(n, c)
		if (idx >= 0) dp[idx] = m - c
	}
	for (let r = n - 1; r >= 0; r--) {
		const cMin = Math.max(0, r - halfWidth)
		const cMax = Math.min(m, r + halfWidth)
		for (let c = cMax; c >= cMin; c--) {
			const idx = cellIdx(r, c)
			if (idx < 0) continue
			if (c === m) {
				dp[idx] = n - r
				continue
			}
			const isEq = refUnits[r] === hypUnits[c]
			const diag = getDp(r + 1, c + 1) + (isEq ? 0 : 1)
			const del = getDp(r + 1, c) + 1
			const ins = getDp(r, c + 1) + 1
			dp[idx] = Math.min(diag, del, ins)
		}
	}

	const steps: AlignmentStep[] = []
	let r = 0
	let c = 0
	let sCount = 0
	let dCount = 0
	let iCount = 0

	while (r < n || c < m) {
		const curCost = getDp(r, c)
		if (r < n && c < m) {
			const isEq = refUnits[r] === hypUnits[c]
			const diagCost = getDp(r + 1, c + 1) + (isEq ? 0 : 1)
			if (isEq && diagCost === curCost) {
				const timing = refWordTimings?.[r]
				steps.push({
					op: 'eq',
					ref: refUnits[r],
					hyp: hypUnits[c],
					...(timing ? { startMs: timing.startMs, endMs: timing.endMs } : {}),
				})
				r++
				c++
				continue
			}
			if (!isEq && diagCost === curCost) {
				sCount++
				const timing = refWordTimings?.[r]
				steps.push({
					op: 'sub',
					ref: refUnits[r],
					hyp: hypUnits[c],
					...(timing ? { startMs: timing.startMs, endMs: timing.endMs } : {}),
				})
				r++
				c++
				continue
			}
		}

		if (r < n && (c === m || getDp(r + 1, c) + 1 === curCost)) {
			dCount++
			const timing = refWordTimings?.[r]
			steps.push({
				op: 'del',
				ref: refUnits[r],
				...(timing ? { startMs: timing.startMs, endMs: timing.endMs } : {}),
			})
			r++
			continue
		}

		iCount++
		steps.push({ op: 'ins', hyp: hypUnits[c] })
		c++
	}

	return {
		s: sCount,
		d: dCount,
		i: iCount,
		n,
		errorRate: n > 0 ? (sCount + dCount + iCount) / n : null,
		steps,
	}
}

export function alignMerUnits(
	refUnits: readonly string[],
	hypUnits: readonly string[],
	refWordTimings?: readonly (WordAlignment | undefined)[],
): EditAlignmentResult {
	const n = refUnits.length
	const m = hypUnits.length
	if (n * m > FULL_DP_CELL_LIMIT) {
		return alignMerUnitsBanded(refUnits, hypUnits, refWordTimings)
	}
	const cols = m + 1
	// Suffix DP table so forward trace from (0, 0) -> (n, m) resolves ties left-greedily
	// (prevents streaming partial prefixes from matching a repeated token later in the sentence).
	const dp = new Int32Array((n + 1) * cols)

	for (let r = n - 1; r >= 0; r--) {
		dp[r * cols + m] = n - r
	}
	for (let c = m - 1; c >= 0; c--) {
		dp[n * cols + c] = m - c
	}

	for (let r = n - 1; r >= 0; r--) {
		const refTok = refUnits[r]
		for (let c = m - 1; c >= 0; c--) {
			const isEq = refTok === hypUnits[c]
			const diag = (dp[(r + 1) * cols + (c + 1)] ?? 0) + (isEq ? 0 : 1)
			const del = (dp[(r + 1) * cols + c] ?? 0) + 1
			const ins = (dp[r * cols + (c + 1)] ?? 0) + 1
			dp[r * cols + c] = Math.min(diag, del, ins)
		}
	}

	const steps: AlignmentStep[] = []
	let r = 0
	let c = 0
	let sCount = 0
	let dCount = 0
	let iCount = 0

	while (r < n || c < m) {
		const curCost = dp[r * cols + c] ?? 0
		if (r < n && c < m) {
			const isEq = refUnits[r] === hypUnits[c]
			const diagCost = (dp[(r + 1) * cols + (c + 1)] ?? 0) + (isEq ? 0 : 1)
			if (isEq && diagCost === curCost) {
				const timing = refWordTimings?.[r]
				steps.push({
					op: 'eq',
					ref: refUnits[r],
					hyp: hypUnits[c],
					...(timing ? { startMs: timing.startMs, endMs: timing.endMs } : {}),
				})
				r++
				c++
				continue
			}
			if (!isEq && diagCost === curCost) {
				sCount++
				const timing = refWordTimings?.[r]
				steps.push({
					op: 'sub',
					ref: refUnits[r],
					hyp: hypUnits[c],
					...(timing ? { startMs: timing.startMs, endMs: timing.endMs } : {}),
				})
				r++
				c++
				continue
			}
		}

		if (r < n && (c === m || (dp[(r + 1) * cols + c] ?? 0) + 1 === curCost)) {
			dCount++
			const timing = refWordTimings?.[r]
			steps.push({
				op: 'del',
				ref: refUnits[r],
				...(timing ? { startMs: timing.startMs, endMs: timing.endMs } : {}),
			})
			r++
			continue
		}

		iCount++
		const op: AlignOp = 'ins'
		steps.push({
			op,
			hyp: hypUnits[c],
		})
		c++
	}

	const errorRate = n > 0 ? (sCount + dCount + iCount) / n : null
	return {
		s: sCount,
		d: dCount,
		i: iCount,
		n,
		errorRate,
		steps,
	}
}

export function detect5GramLooping(units: readonly string[]): boolean {
	const gramLen = 5
	const minConsecutiveRepeats = 4
	if (units.length < gramLen * minConsecutiveRepeats) return false

	for (let start = 0; start <= units.length - gramLen * minConsecutiveRepeats; start++) {
		let repeats = 1
		while (start + (repeats + 1) * gramLen <= units.length) {
			let matches = true
			for (let k = 0; k < gramLen; k++) {
				if (units[start + k] !== units[start + repeats * gramLen + k]) {
					matches = false
					break
				}
			}
			if (!matches) break
			repeats++
			if (repeats >= minConsecutiveRepeats) return true
		}
	}
	return false
}

export function countEntityHits(
	hypFormatted: string,
	entities: readonly string[],
): { total: number; hits: number } {
	const valid = entities.map((e) => e.trim()).filter(Boolean)
	if (valid.length === 0) return { total: 0, hits: 0 }

	const lowerHyp = hypFormatted.normalize('NFKC').toLowerCase()
	const compactHyp = lowerHyp.replace(/\s+/g, '')
	let hits = 0
	for (const ent of valid) {
		const needle = ent.normalize('NFKC').toLowerCase()
		if (lowerHyp.includes(needle) || compactHyp.includes(needle.replace(/\s+/g, ''))) {
			hits++
		}
	}
	return { total: valid.length, hits }
}

export function checkTail3ExactMatch(
	steps: readonly AlignmentStep[],
	refLen: number,
): number | null {
	if (refLen === 0) return null
	const targetTail = Math.min(3, refLen)
	let seenRef = 0
	let matched = 0

	for (let idx = steps.length - 1; idx >= 0 && seenRef < targetTail; idx--) {
		const step = steps[idx]
		if (!step || step.op === 'ins') continue
		seenRef++
		if (step.op === 'eq') matched++
	}
	return matched === targetTail ? 1 : 0
}
