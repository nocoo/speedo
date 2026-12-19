import { describe, expect, test } from 'bun:test'

import type { SuiteSourceStatus } from '@speedo/shared'

import {
	buildFolderBreadcrumbs,
	deriveDefaultSourceLabel,
	deriveSuiteSourceTone,
	formatSourceShortPath,
	summarizeSuiteSources,
} from '../../src/viewmodels/suite-sources.state.ts'

describe('Suite Sources ViewModel (suite-sources.state.ts)', () => {
	test('summarizes builtin and external sources and derives badge tones', () => {
		const sources: SuiteSourceStatus[] = [
			{
				id: 'builtin',
				kind: 'builtin',
				path: '/Users/demo/speedo/suites',
				resolvedPath: '/Users/demo/speedo/suites',
				label: 'Built-in Suites',
				enabled: true,
				exists: true,
				datasetIds: ['smoke-v1.0', 'baseline-100-v1.0'],
				suiteCount: 2,
			},
			{
				id: 'src_teams',
				kind: 'external',
				path: '/Users/demo/work/teams-eval-cases',
				resolvedPath: '/Users/demo/work/teams-eval-cases/suites',
				label: 'teams-eval-cases',
				enabled: true,
				exists: true,
				datasetIds: ['acs-teams-meetings-v1.0'],
				suiteCount: 10,
			},
			{
				id: 'src_empty',
				kind: 'external',
				path: '/tmp/empty',
				resolvedPath: '/tmp/empty',
				label: 'Empty',
				enabled: true,
				exists: true,
				datasetIds: [],
				suiteCount: 0,
			},
			{
				id: 'src_missing',
				kind: 'external',
				path: '/tmp/missing',
				resolvedPath: null,
				label: 'Missing',
				enabled: true,
				exists: false,
				datasetIds: [],
				suiteCount: 0,
				error: 'Directory not found',
			},
			{
				id: 'src_off',
				kind: 'external',
				path: '/tmp/paused',
				resolvedPath: '/tmp/paused',
				label: 'Paused',
				enabled: false,
				exists: true,
				datasetIds: [],
				suiteCount: 0,
			},
		]

		const summary = summarizeSuiteSources(sources)
		expect(summary).toEqual({
			totalSources: 5,
			externalCount: 4,
			enabledExternalCount: 3,
			builtinSuiteCount: 2,
			externalSuiteCount: 10,
			missingCount: 1,
		})

		const [s0, , s2, s3, s4] = sources
		if (!s0 || !s2 || !s3 || !s4) throw new Error('Expected test fixtures')
		expect(deriveSuiteSourceTone(s0)).toBe('success')
		expect(deriveSuiteSourceTone(s2)).toBe('warning')
		expect(deriveSuiteSourceTone(s3)).toBe('danger')
		expect(deriveSuiteSourceTone(s4)).toBe('neutral')
	})

	test('formats short paths, default labels, and folder breadcrumbs cleanly', () => {
		expect(formatSourceShortPath('')).toBe('')
		expect(formatSourceShortPath('/Users/nocoo/workspace/work/teams/teams-eval-cases')).toBe(
			'~/workspace/work/teams/teams-eval-cases',
		)
		expect(formatSourceShortPath('/home/alice/evals')).toBe('~/evals')
		expect(formatSourceShortPath('/opt/suites')).toBe('/opt/suites')

		expect(deriveDefaultSourceLabel('/Users/nocoo/work/teams-eval-cases/suites/')).toBe(
			'teams-eval-cases',
		)
		expect(deriveDefaultSourceLabel('/Users/nocoo/work/teams-eval-cases')).toBe('teams-eval-cases')
		expect(deriveDefaultSourceLabel('/')).toBe('/')
		expect(deriveDefaultSourceLabel('')).toBe('Suites')

		expect(buildFolderBreadcrumbs('')).toEqual([])
		expect(buildFolderBreadcrumbs('/')).toEqual([{ label: '/', path: '/' }])
		expect(buildFolderBreadcrumbs('/Users/nocoo/workspace/')).toEqual([
			{ label: '/', path: '/' },
			{ label: 'Users', path: '/Users' },
			{ label: 'nocoo', path: '/Users/nocoo' },
			{ label: 'workspace', path: '/Users/nocoo/workspace' },
		])
	})
})
