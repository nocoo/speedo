import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import {
	DOMAIN_MESSAGE_BUCKETS,
	LOCALE_STORAGE_KEY,
	type MessageKey,
	MESSAGES,
	resolveInitialLocale,
	translate,
} from '../../src/i18n/index.ts'

function extractPlaceholders(template: string): string[] {
	const matches = template.match(/\{(\w+)\}/g) ?? []
	return [...new Set(matches)].sort()
}

describe('Web i18n Core & Dictionary Guardrails', () => {
	test('resolves initial locale from stored preference or navigator language', () => {
		expect(LOCALE_STORAGE_KEY).toBe('speedo.locale')
		expect(resolveInitialLocale('zh', 'en-US')).toBe('zh')
		expect(resolveInitialLocale('en', 'zh-CN')).toBe('en')
		expect(resolveInitialLocale(null, 'zh-CN')).toBe('zh')
		expect(resolveInitialLocale(undefined, 'zh-TW')).toBe('zh')
		expect(resolveInitialLocale('invalid', 'en-US')).toBe('en')
		expect(resolveInitialLocale(null, null)).toBe('en')
	})

	test('translates static and interpolated messages cleanly across en and zh', () => {
		expect(translate('en', 'nav.leaderboard')).toBe('Leaderboard')
		expect(translate('zh', 'nav.leaderboard')).toBe('排行榜')
		expect(translate('en', 'header.links.hexly', { name: 'Speedo' })).toBe('Speedo on hexly.ai')
		expect(translate('zh', 'header.links.hexly', { name: 'Speedo' })).toBe(
			'在 hexly.ai 查看 Speedo',
		)
		// Keeps placeholder intact when param is omitted
		expect(translate('en', 'header.links.hexly', {})).toBe('{name} on hexly.ai')
		// Fallback to key string for an unknown runtime key
		expect(translate('en', 'non.existent.key' as MessageKey)).toBe('non.existent.key')
	})

	test('enforces exact en/zh key parity, non-empty values, placeholder parity, and unique keys across buckets', () => {
		const seenKeys = new Map<string, string>()

		for (const [bucketName, bucket] of Object.entries(DOMAIN_MESSAGE_BUCKETS)) {
			const enKeys = Object.keys(bucket.en)
			const zhKeys = Object.keys(bucket.zh)
			expect(enKeys.sort()).toEqual(zhKeys.sort())

			for (const key of enKeys) {
				const prevBucket = seenKeys.get(key)
				expect(prevBucket, `Duplicate i18n key "${key}" in ${bucketName} and ${prevBucket}`).toBe(
					undefined,
				)
				seenKeys.set(key, bucketName)

				const enVal = (bucket.en as Record<string, string>)[key] ?? ''
				const zhVal = (bucket.zh as Record<string, string>)[key] ?? ''
				expect(enVal.trim().length, `Empty en value for ${key}`).toBeGreaterThan(0)
				expect(zhVal.trim().length, `Empty zh value for ${key}`).toBeGreaterThan(0)
				expect(
					extractPlaceholders(zhVal),
					`Placeholder mismatch between en and zh for ${key}`,
				).toEqual(extractPlaceholders(enVal))
			}
		}

		expect(Object.keys(MESSAGES.en).sort()).toEqual(Object.keys(MESSAGES.zh).sort())
	})

	test('keeps code key references and dictionary entries 100% synchronized (no unknown or dead keys)', () => {
		const webSrcRoot = resolve(import.meta.dir, '../../src')
		const i18nDirPrefix = `${resolve(webSrcRoot, 'i18n')}/`

		function walkSourceFiles(dir: string): string[] {
			const files: string[] = []
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const fullPath = join(dir, entry.name)
				if (entry.isDirectory()) {
					files.push(...walkSourceFiles(fullPath))
				} else if (
					(entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
					!fullPath.startsWith(i18nDirPrefix)
				) {
					files.push(fullPath)
				}
			}
			return files
		}

		const sourceFiles = walkSourceFiles(webSrcRoot)
		expect(sourceFiles.length).toBeGreaterThan(20)

		const allSourceText = sourceFiles.map((file) => readFileSync(file, 'utf8')).join('\n')

		// 1. Every literal key passed to t('...') or translate(locale, '...') must exist in both locales.
		const unknownReferenced: string[] = []
		const callRegex = /\b(?:t|translate)\(\s*(?:[^,)]+,\s*)?(['"])([a-zA-Z0-9_.-]+)\1/g
		for (const match of allSourceText.matchAll(callRegex)) {
			const key = match[2] ?? ''
			if (key && !(key in MESSAGES.en)) {
				unknownReferenced.push(key)
			}
		}
		expect(unknownReferenced).toEqual([])

		// 2. Every dictionary key in MESSAGES.en must appear as a quoted literal in web source files.
		const quotedLiterals = new Set<string>()
		for (const match of allSourceText.matchAll(/(['"])([a-zA-Z0-9_.-]+\.[a-zA-Z0-9_.-]+)\1/g)) {
			const literal = match[2]
			if (literal) quotedLiterals.add(literal)
		}

		const unusedKeys = Object.keys(MESSAGES.en).filter((key) => !quotedLiterals.has(key))
		expect(unusedKeys).toEqual([])
	})
})
