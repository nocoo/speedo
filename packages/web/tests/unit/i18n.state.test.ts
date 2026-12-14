import { describe, expect, test } from 'bun:test'
import {
	DOMAIN_MESSAGE_BUCKETS,
	LOCALE_STORAGE_KEY,
	MESSAGES,
	type MessageKey,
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
})
