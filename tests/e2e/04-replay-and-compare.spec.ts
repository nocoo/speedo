import { expect, test } from '@playwright/test'

test.describe('Replay & Compare Multi-Dimensional Leaderboard, Bootstrap Compare & Stream Scrubber', () => {
	test.describe.configure({ mode: 'serial' })

	test('renders full-width multi-dimensional Leaderboard charts & opaque ChartTooltip', async ({
		page,
	}) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/stt/leaderboard')
		await expect(
			page.getByRole('heading', { name: 'Leaderboard', exact: true }).first(),
		).toBeVisible()
		await expect(page.getByText('Model Power Rankings · Strengths & Trade-offs')).toBeVisible()
		await expect(page.getByText('Operating Regimes Matrix')).toBeVisible()
		await page.getByRole('radio', { name: 'By Suite', exact: true }).click()
		await expect(page.getByText('Model × Suite Coverage Matrix')).toBeVisible()
		await page.getByRole('radio', { name: 'Vocab Δ', exact: true }).click()
		await page.getByRole('radio', { name: 'By Condition', exact: true }).click()
		expect(await page.getByRole('button', { name: '+ Run' }).count()).toBe(0)
		await expect(page.getByText('Batch Frontier').first()).toBeVisible()
		await expect(page.getByText('Multi-Dimensional Error Anatomy').first()).toBeVisible()

		await page.getByRole('radio', { name: 'Quality', exact: true }).click()
		await expect(page.getByText('Unified MER %').first()).toBeVisible()
		await page.getByRole('radio', { name: 'Error Split', exact: true }).click()
		await expect(page.getByText('Fmt Gap %').first()).toBeVisible()

		await page.getByRole('radio', { name: 'Best / Model', exact: true }).click()
		await page.getByRole('button', { name: 'Reset', exact: true }).click()
		await page.getByRole('radio', { name: 'All Runs', exact: true }).click()

		const frontierChart = page.locator('[aria-label="Pareto Frontier scatter chart"] svg')
		const paretoNodes = frontierChart.locator('[data-frontier-node]')
		expect(await paretoNodes.count()).toBeGreaterThan(0)
		expect(
			await frontierChart
				.locator('text')
				.filter({ hasText: /^#[0-9a-zA-Z]+$/ })
				.count(),
		).toBe(0)
		await paretoNodes.last().hover({ force: true })
		const tooltipCard = page.locator('[data-slot="chart-tooltip"]')
		await expect(tooltipCard).toBeVisible()
		const bg = await tooltipCard.evaluate((el) => getComputedStyle(el).backgroundColor)
		expect(bg).not.toBe('rgba(0, 0, 0, 0)')
		expect(bg).not.toBe('transparent')

		await page.getByRole('radio', { name: 'Streaming', exact: true }).click()
		await expect(page.getByText('Streaming Frontier').first()).toBeVisible()
		await expect(page.getByText('Streaming Latency Profile').first()).toBeVisible()
		await page.getByRole('radio', { name: 'Latency', exact: true }).click()
		await expect(page.getByText('Stable P90').first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})

	test('compares seeded runs with Bootstrap CI and slice deltas', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/stt/replay')
		await page.getByRole('tab', { name: 'Compare' }).click()
		await expect(page.getByText(/Comparability Guard: PASS/i)).toBeVisible()
		await expect(page.getByText(/95% Bootstrap CI/i)).toBeVisible()
		await expect(page.getByText('Slice Δ MER (%)')).toBeVisible()
		await page.getByRole('radio', { name: 'Wins', exact: true }).click()
		await page.getByRole('radio', { name: 'All', exact: true }).click()

		expect(consoleErrors).toEqual([])
	})

	test('replays streaming timeline and seeks 206 Range token audio clips', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/stt/replay')
		await page.getByRole('tab', { name: 'Replay' }).click()
		await page.locator('button[role="combobox"]').first().click()
		await page
			.getByRole('option', { name: /stream/i })
			.first()
			.click()
		await page.locator('button[role="combobox"]').nth(1).click()
		await page
			.getByRole('option', { name: /mfa_01/i })
			.first()
			.click()
		await expect(page.getByText('Stream Timeline')).toBeVisible()
		await expect(page.getByTestId('mer-derivation-section')).toBeVisible()
		await expect(page.getByTestId('audio-transport-strip')).toBeVisible()

		const speedoTokenBtn = page.getByRole('button', { name: 'speedo', exact: true }).first()
		await speedoTokenBtn.hover()
		await expect(
			page.getByTestId('replay-ref-transcript').locator('[data-highlight-mark]').first(),
		).toBeVisible()
		await expect(
			page.getByTestId('replay-hyp-transcript').locator('[data-highlight-mark]').first(),
		).toBeVisible()

		await page.getByRole('button', { name: 'Play Timeline', exact: true }).click()

		const [tokenRangeRes] = await Promise.all([
			page.waitForResponse((res) => res.url().includes('/audio/') && res.status() === 206),
			speedoTokenBtn.click(),
		])
		expect(tokenRangeRes.status()).toBe(206)

		expect(consoleErrors).toEqual([])
	})

	test('drills down from Eval Runs into Run Detail and pivots to Replay and Compare', async ({
		page,
	}) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/stt/runs')
		await page.getByRole('button', { name: 'Details', exact: true }).first().click()

		await expect(page.getByRole('tab', { name: 'Run Detail', exact: true })).toHaveAttribute(
			'aria-selected',
			'true',
		)
		await expect(page.getByRole('button', { name: 'Back to Eval Runs', exact: true })).toBeVisible()
		await expect(page.getByText('Completed', { exact: true }).first()).toBeVisible()
		await expect(page.getByText('Redlines Pass', { exact: true }).first()).toBeVisible()
		await expect(page.getByText('Batch', { exact: true }).first()).toBeVisible()
		await expect(page.getByText('Execution Config & Environment')).toBeVisible()
		await expect(page.getByText('Slice Breakdown')).toBeVisible()
		await expect(page.getByText('Executed Cases')).toBeVisible()

		await page.getByRole('button', { name: 'Replay', exact: true }).first().click()
		await expect(page.getByRole('tab', { name: 'Replay', exact: true })).toHaveAttribute(
			'aria-selected',
			'true',
		)
		await expect(
			page.getByRole('button', { name: 'Back to Run Detail', exact: true }),
		).toBeVisible()

		await page.goBack()
		await expect(page.getByRole('tab', { name: 'Run Detail', exact: true })).toHaveAttribute(
			'aria-selected',
			'true',
		)
		await page.getByRole('button', { name: 'Back to Eval Runs', exact: true }).click()
		await expect(page).toHaveURL(/\/stt\/runs$/)
		await expect(
			page.getByRole('heading', { name: 'Eval Runs', exact: true }).first(),
		).toBeVisible()

		await page.getByRole('button', { name: 'Details', exact: true }).first().click()
		await expect(page.getByRole('tab', { name: 'Run Detail', exact: true })).toHaveAttribute(
			'aria-selected',
			'true',
		)

		await page.getByRole('button', { name: 'Compare', exact: true }).first().click()
		await expect(page.getByRole('tab', { name: 'Compare', exact: true })).toHaveAttribute(
			'aria-selected',
			'true',
		)
		await expect(page.getByText(/95% Bootstrap CI/i)).toBeVisible()

		await page.goto('/stt/suites')
		await page.getByRole('button', { name: 'E2E Synthetic Smoke', exact: true }).click()
		await expect(page).toHaveURL(/\/stt\/suites\?datasetId=e2e-smoke-v1/)
		await page.getByRole('radio', { name: 'All Runs', exact: true }).click()
		await expect(page).toHaveURL(/tab=runs/)
		await page.getByRole('button', { name: 'Details', exact: true }).first().click()
		await expect(page.getByRole('button', { name: 'Back to Suites', exact: true })).toBeVisible()
		await page.getByRole('button', { name: 'Back to Suites', exact: true }).click()
		await expect(page).toHaveURL(/\/stt\/suites\?datasetId=e2e-smoke-v1&tab=runs/)
		await expect(page.getByRole('radio', { name: 'All Runs', exact: true })).toHaveAttribute(
			'aria-checked',
			'true',
		)
		await page.goto('/stt/leaderboard')
		await page.getByRole('radio', { name: 'Streaming', exact: true }).click()
		await expect(page).toHaveURL(/\/stt\/leaderboard\?track=streaming/)
		await page.getByRole('button', { name: 'Details', exact: true }).first().click()
		await expect(
			page.getByRole('button', { name: 'Back to Leaderboard', exact: true }),
		).toBeVisible()
		await page.getByRole('button', { name: 'Back to Leaderboard', exact: true }).click()
		await expect(page).toHaveURL(/\/stt\/leaderboard\?track=streaming/)
		await expect(page.getByRole('radio', { name: 'Streaming', exact: true })).toHaveAttribute(
			'aria-checked',
			'true',
		)

		expect(consoleErrors).toEqual([])
	})
})
