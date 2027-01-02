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

		await page.goto('/stt/bad-cases')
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

		await page.goto('/stt/ai-reports')
		await expect(
			page.getByRole('heading', { name: 'AI Reports', exact: true }).first(),
		).toBeVisible()
		const subtitleMetrics = await page.locator('[data-slot="page-header"] p').evaluate((el) => ({
			maxWidth: getComputedStyle(el).maxWidth,
			height: el.getBoundingClientRect().height,
		}))
		expect(subtitleMetrics.maxWidth).toBe('none')
		expect(subtitleMetrics.height).toBeLessThanOrEqual(28)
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

		await page.goto('/stt/models')
		await expect(page.getByRole('heading', { name: 'Models', exact: true }).first()).toBeVisible()
		await expect(page.getByText('Registered Models').first()).toBeVisible()
		await expect(page.getByText('MAI-Transcribe-2.5', { exact: true }).first()).toBeVisible()
		await expect(page.getByText('Speedo Mock ASR', { exact: true }).first()).toBeVisible()
		expect(await page.locator('svg').count()).toBeGreaterThan(2)
		expect(await page.locator('svg rect[fill="#5F4E41"]').count()).toBeGreaterThan(0)
		expect(await page.locator('svg path[fill="#3186FF"]').count()).toBeGreaterThan(0)
		expect(await page.locator('svg stop[stop-color="#08B962"]').count()).toBeGreaterThan(0)
		expect(await page.locator('svg path[fill-rule="evenodd"]').count()).toBeGreaterThan(0)
		expect(await page.locator('svg stop[stop-color="#6D4AFF"]').count()).toBeGreaterThan(0)

		await page.getByRole('button', { name: 'Test', exact: true }).first().click()
		await expect(page.getByText(/OK \(/i).first()).toBeVisible()

		await page.getByRole('radio', { name: 'Table', exact: true }).click()
		await expect(page.locator('table[aria-label="Models catalog table"]')).toBeVisible()
		await expect(
			page.locator('table[aria-label="Models catalog table"] th', { hasText: 'Diarization' }),
		).toBeVisible()
		await page.getByRole('radio', { name: 'Cards', exact: true }).click()

		// Multi-facet AND filter: Cloud + Batch + Diarization
		await page.getByRole('radio', { name: 'Cloud', exact: true }).click()
		await page.getByRole('radio', { name: 'Batch', exact: true }).click()
		await page.getByRole('button', { name: 'Diarization', exact: true }).click()
		await expect(page.getByText('Gemini Transcribe 1', { exact: true }).first()).toBeVisible()
		await expect(page.getByText('Speedo Mock ASR', { exact: true })).toHaveCount(0)
		await page.getByRole('button', { name: 'Reset', exact: true }).click()
		await expect(page.getByText('Speedo Mock ASR', { exact: true }).first()).toBeVisible()

		// Open Inspect slide-over Sheet drawer
		await expect(page.getByRole('dialog')).toHaveCount(0)
		await page.getByRole('button', { name: 'Inspect', exact: true }).first().click()
		const sheetDialog = page.getByRole('dialog')
		await expect(sheetDialog).toBeVisible()
		const sheetLayout = await sheetDialog.evaluate((el) => {
			const body = el.querySelector('[data-slot="sheet-body"]')
			return {
				sheetPaddingLeft: getComputedStyle(el).paddingLeft,
				hasSheetBody: Boolean(body),
				bodyOverflowY: body ? getComputedStyle(body).overflowY : null,
			}
		})
		expect(sheetLayout.sheetPaddingLeft).toBe('24px')
		expect(sheetLayout.hasSheetBody).toBe(true)
		expect(sheetLayout.bodyOverflowY).toBe('auto')

		await sheetDialog.getByRole('tab', { name: 'Integration', exact: true }).click()
		await expect(sheetDialog.getByText('Protocol').first()).toBeVisible()

		await sheetDialog.getByRole('tab', { name: 'Test', exact: true }).click()
		await sheetDialog.getByRole('button', { name: 'Run Quick Transcribe', exact: true }).click()
		await expect(page.getByText(/Completed quick transcribe/i).first()).toBeVisible({
			timeout: 15_000,
		})
		await expect(sheetDialog.getByText(/Ref:/i).first()).toBeVisible()

		await page.keyboard.press('Escape')
		await expect(page.getByRole('dialog')).toHaveCount(0)

		// Open Speedo Mock ASR detail page and verify clean URL + breadcrumbs + leading Back button
		await page.getByRole('button', { name: 'Speedo Mock ASR', exact: true }).first().click()
		await expect(page).toHaveURL(/\/stt\/models\/mock$/)
		await expect(page.getByRole('heading', { name: /Speedo Mock ASR/i }).first()).toBeVisible()
		const modelBreadcrumbs = page.getByRole('navigation', { name: 'Breadcrumb' })
		await expect(modelBreadcrumbs).toContainText('Workbench')
		await expect(modelBreadcrumbs.getByRole('link', { name: 'Models' })).toBeVisible()
		await expect(page.getByRole('button', { name: 'Back to Models', exact: true })).toBeVisible()
		await expect(page.getByText('8-Axis Performance Radar (0–5)').first()).toBeVisible()
		await expect(page.getByText('8-Dimension Performance Metrics').first()).toBeVisible()
		await expect(page.getByText('Unexpected Behavior Analysis').first()).toBeVisible()
		await expect(page.getByText('Runs History & Average Inclusion').first()).toBeVisible()

		const firstSwitch = page.getByRole('switch').first()
		await expect(firstSwitch).toBeVisible()
		await firstSwitch.click()
		await expect(page.getByText('Excluded (1)').first()).toBeVisible()
		await expect(page.getByText(/Excluded$/).first()).toBeVisible()

		await page.reload()
		await expect(page).toHaveURL(/\/stt\/models\/mock$/)
		await expect(page.getByText('Excluded (1)').first()).toBeVisible()
		await page.getByRole('button', { name: 'Include All', exact: true }).click()
		await expect(page.getByText('Excluded (0)').first()).toBeVisible()

		await page
			.getByRole('navigation', { name: 'Breadcrumb' })
			.getByRole('link', { name: 'Models' })
			.click()
		await expect(page).toHaveURL(/\/stt\/models$/)

		// Hover popup Model Card on Eval Runs page and click through to Model Detail
		await page.goto('/stt/runs')
		const mockChip = page.getByRole('button', { name: /Speedo Mock ASR/i }).first()
		await expect(mockChip).toBeVisible()
		await mockChip.hover()
		const openModelBtn = page.getByRole('button', { name: /View Model Details/i }).first()
		await expect(openModelBtn).toBeVisible()
		await openModelBtn.click()
		await expect(page).toHaveURL(/\/stt\/models\/mock$/)
		await expect(page.getByRole('heading', { name: /Speedo Mock ASR/i }).first()).toBeVisible()

		// Clicking ancestor breadcrumb link navigates via SPA back to Models catalog
		await page
			.getByRole('navigation', { name: 'Breadcrumb' })
			.getByRole('link', { name: 'Models' })
			.click()
		await expect(page).toHaveURL(/\/stt\/models$/)
		await expect(page.getByRole('heading', { name: 'Models', exact: true }).first()).toBeVisible()

		// Navigate to Gemini Transcribe 1 Specs tab and verify 4 structured cards + mutual-exclusion banner
		await page.getByRole('button', { name: 'Gemini Transcribe 1', exact: true }).first().click()
		await expect(page).toHaveURL(/\/stt\/models\/gemini-transcribe-1$/)
		await page.getByRole('tab', { name: 'Model Card & Specs', exact: true }).click()
		await expect(page.getByText('Execution & Streaming').first()).toBeVisible()
		await expect(page.getByText('Transcript & Speaker Features').first()).toBeVisible()
		await expect(page.getByText('Languages & Audio Inputs').first()).toBeVisible()
		await expect(page.getByText('Runtime, Cost & Governance').first()).toBeVisible()
		await expect(page.getByText('Feature Mutual Exclusion').first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})

	test('probes Magpie and saves Settings with link to Models', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/settings')
		await expect(page.getByRole('heading', { name: 'Settings', exact: true }).first()).toBeVisible()
		await expect(
			page.locator('main').getByRole('button', { name: 'Rescore All', exact: true }),
		).toBeVisible()
		await expect(
			page.getByRole('button', { name: 'Open Models Catalog', exact: true }),
		).toBeVisible()
		await expect(page.getByText('Larky MAI Gateway').first()).toBeVisible()
		await page
			.getByPlaceholder('https://larky.example.com/mai')
			.fill('https://larky.example.com/mai')
		await page.getByPlaceholder(/lky_\.\.\./i).fill('lky_e2e_secret_token')
		await page.getByRole('button', { name: 'Save Gateway', exact: true }).click()
		await expect(page.getByText(/Larky MAI gateway settings saved/i).first()).toBeVisible()
		await expect(page.getByText(/lky_e2e_\*\*\*\*/i).first()).toBeVisible()
		await page.getByRole('button', { name: 'Test Magpie', exact: true }).click()
		await expect(page.getByText(/Magpie:/i).first()).toBeVisible()
		await page.getByRole('button', { name: 'Save', exact: true }).click()
		await expect(page.getByText(/Settings saved/i).first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})
})
