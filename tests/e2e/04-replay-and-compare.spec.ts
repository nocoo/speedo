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

		await page.goto('/?view=replay')
		await expect(page.getByRole('tab', { name: 'Leaderboard' })).toBeVisible()
		await expect(page.getByText('Batch Frontier & Multi-Dimensional Error Anatomy')).toBeVisible()

		await page.getByRole('radio', { name: 'Quality', exact: true }).click()
		await expect(page.getByText('Norm MER %').first()).toBeVisible()
		await page.getByRole('radio', { name: 'Error Split', exact: true }).click()
		await expect(page.getByText('Fmt Gap %').first()).toBeVisible()

		const paretoCircles = page.locator('[aria-label="Pareto Frontier scatter chart"] svg circle')
		const circleCount = await paretoCircles.count()
		expect(circleCount).toBeGreaterThan(0)
		await paretoCircles.last().hover({ force: true })
		const tooltipCard = page.locator('[data-slot="chart-tooltip"]')
		await expect(tooltipCard).toBeVisible()
		const bg = await tooltipCard.evaluate((el) => getComputedStyle(el).backgroundColor)
		expect(bg).not.toBe('rgba(0, 0, 0, 0)')
		expect(bg).not.toBe('transparent')

		await page.getByRole('radio', { name: 'Streaming', exact: true }).click()
		await expect(page.getByText('Streaming Frontier & Latency Profile')).toBeVisible()
		await page.getByRole('radio', { name: 'Latency', exact: true }).click()
		await expect(page.getByText('Stable P90').first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})

	test('compares seeded runs with Bootstrap CI and slice deltas', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/?view=replay')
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

		await page.goto('/?view=replay')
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
		await page.getByRole('button', { name: 'Play Timeline', exact: true }).click()

		const [tokenRangeRes] = await Promise.all([
			page.waitForResponse((res) => res.url().includes('/audio/') && res.status() === 206),
			page.getByRole('button', { name: 'speedo', exact: true }).first().click(),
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

		await page.goto('/?view=runs')
		await page.getByRole('button', { name: 'Details', exact: true }).first().click()

		await expect(page.getByRole('tab', { name: 'Run Detail', exact: true })).toHaveAttribute(
			'aria-selected',
			'true',
		)
		await expect(page.getByText('Execution Config & Environment')).toBeVisible()
		await expect(page.getByText('Slice Breakdown')).toBeVisible()
		await expect(page.getByText('Executed Cases')).toBeVisible()

		await page.getByRole('button', { name: 'Replay', exact: true }).first().click()
		await expect(page.getByRole('tab', { name: 'Replay', exact: true })).toHaveAttribute(
			'aria-selected',
			'true',
		)

		await page.getByRole('button', { name: 'Run Detail', exact: true }).click()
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

		expect(consoleErrors).toEqual([])
	})
})
