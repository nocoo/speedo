import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const WEB_SRC = resolve(import.meta.dir, '../../src')

function listTsFiles(dir: string, suffix: string): string[] {
	return readdirSync(dir)
		.filter((name) => name.endsWith(suffix))
		.sort()
		.map((name) => join(dir, name))
}

describe('Web MVVM Architecture Boundaries', () => {
	test('views and components never import api-client directly or call raw fetch()', () => {
		const targets = [
			...listTsFiles(join(WEB_SRC, 'views'), '.tsx'),
			...listTsFiles(join(WEB_SRC, 'components'), '.tsx'),
		]
		expect(targets.length).toBeGreaterThan(10)

		const violations: string[] = []
		for (const file of targets) {
			const content = readFileSync(file, 'utf8')
			const rel = file.slice(WEB_SRC.length + 1)
			if (/from\s+['"][^'"]*services\/(?:api-client|tts-api-client)(?:\.ts)?['"]/.test(content)) {
				violations.push(`${rel}: direct import of services/*api-client`)
			}
			if (/\bfetch\s*\(/.test(content)) {
				violations.push(`${rel}: raw fetch() call`)
			}
		}

		expect(violations).toEqual([])
	})

	test('pure *.state.ts ViewModels stay zero-DOM, zero-React, and zero-network', () => {
		const stateFiles = listTsFiles(join(WEB_SRC, 'viewmodels'), '.state.ts')
		expect(stateFiles.length).toBeGreaterThan(10)

		const violations: string[] = []
		for (const file of stateFiles) {
			const content = readFileSync(file, 'utf8')
			const rel = file.slice(WEB_SRC.length + 1)
			if (/from\s+['"]react(?:-dom)?['"]/.test(content)) {
				violations.push(`${rel}: imports React`)
			}
			if (/from\s+['"][^'"]*services\/(?:api-client|tts-api-client)/.test(content)) {
				violations.push(`${rel}: imports *api-client`)
			}
			if (/\b(?:document\.|fetch\s*\()/.test(content)) {
				violations.push(`${rel}: references DOM document or fetch()`)
			}
		}

		expect(violations).toEqual([])
	})
})
