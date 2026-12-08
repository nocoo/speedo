import { expect, test } from '@playwright/test'

test.describe('Eval Runs Live Execution & Group Creation', () => {
	test.describe.configure({ mode: 'serial' })

	test('displays 12-hue run swatches and launches live batch run via SSE', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/?view=runs')
		await expect(
			page.getByRole('heading', { name: 'Eval Runs', exact: true }).first(),
		).toBeVisible()
		await expect(page.locator('table[aria-label="Eval runs"] tbody tr')).toHaveCount(3)

		const swatches = await page.locator('[data-run-swatch]').count()
		expect(swatches).toBeGreaterThanOrEqual(3)

		await page.getByRole('button', { name: 'Start Run', exact: true }).click()
		await expect(page.locator('table[aria-label="Eval runs"] tbody tr')).toHaveCount(4, {
			timeout: 15_000,
		})
		await expect(page.getByText('Live Progress').first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})

	test('forms a comparison group from existing runs', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/?view=runs')
		const checkboxes = page.getByRole('checkbox')
		await checkboxes.nth(0).click()
		await checkboxes.nth(1).click()
		await page.getByRole('button', { name: 'Create Group (2)', exact: true }).click()
		await expect(page.getByText('Smoke Evaluation Suite').first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})
})
