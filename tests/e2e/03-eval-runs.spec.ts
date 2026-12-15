import { expect, test } from '@playwright/test'

test.describe('Eval Runs Live Execution & Group Creation', () => {
	test.describe.configure({ mode: 'serial' })

	test('displays 12-hue run swatches and launches live batch run via SSE', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/stt/runs')
		await expect(
			page.getByRole('heading', { name: 'Eval Runs', exact: true }).first(),
		).toBeVisible()
		await expect(page.locator('table[aria-label="Eval runs"] tbody tr')).toHaveCount(3)

		const swatches = await page.locator('[data-run-swatch]').count()
		expect(swatches).toBeGreaterThanOrEqual(3)
		expect(await page.locator('[data-run-swatch] svg').count()).toBeGreaterThanOrEqual(3)
		expect(await page.locator('[data-suite-icon]').count()).toBeGreaterThanOrEqual(3)

		await page.locator('table[aria-label="Eval runs"] tbody [data-run-swatch]').first().hover()
		await expect(page.getByText(/Unified MER|Rule MER/).first()).toBeVisible()
		await expect(page.getByRole('button', { name: 'View Run Details' }).first()).toBeVisible()

		await page.locator('table[aria-label="Eval runs"] tbody [data-suite-icon]').first().hover()
		await expect(page.getByRole('button', { name: 'View Suite Details' }).first()).toBeVisible()
		await expect(page.getByRole('button', { name: 'Browse Suite Cases' }).first()).toBeVisible()

		await page.getByRole('button', { name: 'Slices', exact: true }).click()
		await page.getByRole('option', { name: /en_mfa_latency/i }).click()
		await page.getByRole('option', { name: /entity_and_itn/i }).click()
		await page.keyboard.press('Escape')
		await expect(page.getByRole('button', { name: 'Slices', exact: true })).toContainText(
			'2 slices selected',
		)
		await page.getByRole('button', { name: 'Clear', exact: true }).click()
		await expect(page.getByRole('button', { name: 'Slices', exact: true })).toContainText(
			'All slices',
		)

		await page.getByRole('button', { name: 'Review Plan', exact: true }).click()
		await expect(
			page.getByRole('heading', { name: 'Execution Plan', exact: true }).first(),
		).toBeVisible()
		const planBreadcrumbs = page.getByRole('navigation', { name: 'Breadcrumb' })
		await expect(planBreadcrumbs).toContainText('Workbench')
		await expect(planBreadcrumbs.getByRole('link', { name: 'Eval Runs' })).toBeVisible()
		await expect(page.getByRole('button', { name: 'Back to Edit', exact: true })).toBeVisible()
		await expect(page.getByText('Estimated Cost').first()).toBeVisible()
		await expect(page.getByText('Included Cases').first()).toBeVisible()
		await expect(page.locator('table[aria-label="Execution plan models"] tbody tr')).toHaveCount(1)

		await page.getByRole('button', { name: 'Confirm & Start Run', exact: true }).click()
		await expect(
			page.getByRole('heading', { name: 'Run Progress', exact: true }).first(),
		).toBeVisible()
		await expect(
			page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Eval Runs' }),
		).toBeVisible()
		await expect(page.locator('.speedo-telemetry-shell')).toBeAttached()
		await expect(page.getByText('Completed Cases').first()).toBeVisible()
		await expect(
			page.getByRole('button', { name: 'Open Replay & Compare', exact: true }),
		).toBeVisible({ timeout: 15_000 })

		await page.getByRole('button', { name: 'Back to Eval Runs', exact: true }).click()
		await expect(page.locator('table[aria-label="Eval runs"] tbody tr')).toHaveCount(4, {
			timeout: 15_000,
		})

		expect(consoleErrors).toEqual([])
	})

	test('forms a comparison group from existing runs', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/stt/runs')
		const checkboxes = page.getByRole('checkbox')
		await checkboxes.nth(0).click()
		await checkboxes.nth(1).click()
		await page.getByRole('button', { name: 'Create Group (2)', exact: true }).click()
		await expect(page.getByText('Smoke Comparison Group')).toHaveCount(0)
		await expect(page.getByText(/E2E Synthetic Smoke · Speedo Mock ASR/i).first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})
})
