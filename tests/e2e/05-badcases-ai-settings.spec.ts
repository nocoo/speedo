import { expect, test } from '@playwright/test'

test.describe('Bad Cases Diagnostics, AI Reports & Settings Probes', () => {
	test.describe.configure({ mode: 'serial' })

	test('inspects all Bad Cases buckets and persists audit tags across Rescore All', async ({
		page,
	}) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/?view=bad-cases')
		await expect(
			page.getByRole('heading', { name: 'Bad Cases', exact: true }).first(),
		).toBeVisible()

		for (const tabName of ['Redlines', 'Formatting', 'Entities', 'Confusions']) {
			await page.getByRole('tab', { name: new RegExp(`^${tabName}`, 'i') }).click()
		}

		await page.getByPlaceholder('Case ID').fill('sil_04')
		await page.getByPlaceholder('Optional note').fill('Verified hallucination in E2E')
		await page.getByRole('button', { name: 'Save Tag', exact: true }).click()
		await expect(page.getByText(/Saved audit tag/i).first()).toBeVisible()

		await page.getByRole('button', { name: 'Rescore All', exact: true }).first().click()
		await expect(page.getByText(/Rescored/i).first()).toBeVisible()
		await expect(page.getByText('1 tagged').first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})

	test('generates Group and Single Run AI Judge evaluations', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/?view=ai-reports')
		await expect(
			page.getByRole('heading', { name: 'AI Reports', exact: true }).first(),
		).toBeVisible()
		await page.getByRole('button', { name: 'Run AI Judge', exact: true }).click()
		await expect(page.getByRole('heading', { name: /Reports\s*2/i })).toBeVisible()

		await page.getByRole('radio', { name: 'Single Run', exact: true }).click()
		await page.getByRole('button', { name: 'Run AI Judge', exact: true }).click()
		await expect(page.getByRole('heading', { name: /Reports\s*3/i })).toBeVisible()

		expect(consoleErrors).toEqual([])
	})

	test('browses Models catalog, probes, saves scoped integration, and runs in-place transcribe', async ({
		page,
	}) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/?view=models')
		await expect(page.getByRole('heading', { name: 'Models', exact: true }).first()).toBeVisible()
		await expect(page.getByText('Registered Models').first()).toBeVisible()

		await page.getByRole('button', { name: 'Test', exact: true }).first().click()
		await expect(page.getByText(/OK \(/i).first()).toBeVisible()

		await page.getByRole('radio', { name: 'Table', exact: true }).click()
		await expect(page.locator('table[aria-label="Models catalog table"]')).toBeVisible()
		await page.getByRole('radio', { name: 'Cards', exact: true }).click()

		await page.getByRole('tab', { name: 'Integration', exact: true }).click()
		await expect(page.getByText('Protocol').first()).toBeVisible()

		await page.getByRole('tab', { name: 'Test', exact: true }).click()
		await page.getByRole('button', { name: 'Run Quick Transcribe', exact: true }).click()
		await expect(page.getByText(/Completed quick transcribe/i).first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})

	test('probes Magpie and saves Settings with link to Models', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/?view=settings')
		await expect(page.getByRole('heading', { name: 'Settings', exact: true }).first()).toBeVisible()
		await expect(
			page.getByRole('button', { name: 'Open Models Catalog', exact: true }),
		).toBeVisible()
		await page.getByRole('button', { name: 'Test Magpie', exact: true }).click()
		await expect(page.getByText(/Magpie:/i).first()).toBeVisible()
		await page.getByRole('button', { name: 'Save', exact: true }).click()
		await expect(page.getByText(/Settings saved/i).first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})
})
