import { expect, test } from '@playwright/test'

test.describe('Shell Navigation, Cases Filtering & 30-per-Page Pagination', () => {
	test.describe.configure({ mode: 'serial' })

	test('navigates all 7 workspaces and toggles dark/light theme', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/')
		await expect(page).toHaveURL(/\/stt\/leaderboard$/)
		await page.goto('/stt/cases')
		await expect(page.getByRole('heading', { name: 'Cases', exact: true }).first()).toBeVisible()
		await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Workbench')
		// ContentIsland fills the full width without a centered 1440px cap
		await expect(page.locator('[data-basalt-island] .max-w-\\[1440px\\]')).toHaveCount(0)
		await expect(page.getByText('mfa_01').first()).toBeVisible()

		const githubLink = page.getByRole('link', { name: /GitHub repository/i })
		await expect(githubLink).toBeVisible()
		await expect(githubLink).toHaveAttribute('href', 'https://github.com/nocoo/speedo')
		await expect(githubLink).toHaveAttribute('target', '_blank')

		const hexlyLink = page.getByRole('link', { name: /Speedo on hexly\.ai/i })
		await expect(hexlyLink).toBeVisible()
		await expect(hexlyLink).toHaveAttribute('href', 'https://hexly.ai/projects/speedo')
		await expect(hexlyLink).toHaveAttribute('target', '_blank')

		const sidebarLogo = page.getByTestId('sidebar-logo').first()
		await expect(sidebarLogo).toBeVisible()
		const logoReady = await sidebarLogo.evaluate(
			(el) => el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0,
		)
		expect(logoReady).toBe(true)

		// Top-right header keeps only ProjectLinks + ThemeToggle (no normalizer badge or Rescore All)
		const appHeader = page.locator('header[data-basalt-header]')
		await expect(appHeader.getByText(/^norm-ts-v/i)).toHaveCount(0)
		await expect(appHeader.getByRole('button', { name: 'Rescore All' })).toHaveCount(0)

		// Sidebar telemetry deck surfaces status, spectrum, 2x2 counts, and Rosō prism ring (paused when idle)
		const telemetryDeck = page.getByRole('region', { name: 'Workbench telemetry' })
		await expect(telemetryDeck).toBeVisible()
		await expect(telemetryDeck).toHaveAttribute('data-status', 'ready')
		await expect(telemetryDeck).not.toHaveClass(/is-running/)
		await expect(telemetryDeck.locator('.speedo-telemetry-ring')).toBeAttached()
		await expect(
			telemetryDeck.getByRole('img', { name: 'Recent run quality spectrum' }),
		).toBeVisible()
		const normBadge = telemetryDeck.getByText(/^norm-ts-v/i).first()
		await normBadge.hover()
		await expect(page.getByRole('tooltip').filter({ hasText: /Text normalizer/ })).toBeVisible()

		await page.mouse.move(10, 10)
		await expect(page.getByRole('tooltip').filter({ hasText: /Text normalizer/ })).toBeHidden()

		const mfaPill = page.getByText('1 Aligned', { exact: true }).first()
		await mfaPill.hover()
		await expect(page.getByRole('tooltip').filter({ hasText: /Forced Aligner/ })).toBeVisible()
		await page.mouse.move(10, 10)
		for (const assetPath of [
			'/favicon.ico',
			'/favicon.png',
			'/apple-touch-icon.png',
			'/logo-64.png',
			'/logo-128.png',
		]) {
			const res = await page.request.get(assetPath)
			expect(res.status(), assetPath).toBe(200)
			expect(res.headers()['content-type'] ?? '').toMatch(/^image\//)
		}

		const themeBtn = page.getByRole('button', {
			name: /Switch to (dark|light) theme|Use system theme/i,
		})
		const initialHtmlClass = (await page.locator('html').getAttribute('class')) ?? ''
		await themeBtn.click()
		// ThemeProvider cycles system -> light -> dark -> system; click until theme flips from light.
		let toggledHtmlClass = (await page.locator('html').getAttribute('class')) ?? ''
		if (toggledHtmlClass === initialHtmlClass) {
			await themeBtn.click()
			toggledHtmlClass = (await page.locator('html').getAttribute('class')) ?? ''
		}
		expect(toggledHtmlClass).not.toBe(initialHtmlClass)
		await themeBtn.click()

		for (const label of [
			'Suites',
			'Models',
			'Playground',
			'Eval Runs',
			'Leaderboard',
			'Replay & Compare',
			'Bad Cases',
			'AI Reports',
			'Settings',
			'Cases',
		]) {
			await page.getByRole('button', { name: label, exact: true }).first().click()
			await expect(page.getByRole('heading', { name: label, exact: true }).first()).toBeVisible()
		}

		expect(consoleErrors).toEqual([])
	})

	test('displays Suites Recharts analytics and persists user notes across reloads', async ({
		page,
	}) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/stt/suites')
		await expect(page.getByRole('heading', { name: 'Suites', exact: true }).first()).toBeVisible()
		await expect(page.locator('.recharts-responsive-container').first()).toBeVisible()

		// Initially selects E2E Paged 35 (highest case count, untested) -> shows empty state
		await expect(page.getByText('No evaluation runs on this suite yet')).toBeVisible()

		// Select E2E Synthetic Smoke to verify Evaluated Models & All Runs history panel
		await page.getByRole('button', { name: 'E2E Synthetic Smoke', exact: true }).click()
		const suiteModelsTable = page.locator('table[aria-label="Suite evaluated models"]')
		await expect(suiteModelsTable).toBeVisible()
		await expect(suiteModelsTable).toContainText('Speedo Mock ASR')
		await page.getByRole('radio', { name: 'All Runs', exact: true }).click()
		await expect(page.locator('table[aria-label="Suite run history"]')).toBeVisible()
		await page.getByRole('radio', { name: 'By Model', exact: true }).click()
		await expect(suiteModelsTable).toBeVisible()

		// Switch back to E2E Paged 35 (default after reload) and save note
		await page.getByRole('button', { name: 'E2E Paged 35', exact: true }).click()
		await expect(page.getByText('No evaluation runs on this suite yet')).toBeVisible()

		const noteBox = page.getByPlaceholder(/Document use cases/)
		await expect(noteBox).toBeVisible()
		await noteBox.fill('重点关注中英混说与静音红线表现')
		await page.getByRole('button', { name: 'Save Note', exact: true }).click()
		await expect(page.getByText(/Saved note/i)).toBeVisible()

		await page.reload()
		await expect(page.getByPlaceholder(/Document use cases/)).toHaveValue(
			'重点关注中英混说与静音红线表现',
		)
		await expect(page.getByText('Note', { exact: true }).first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})

	test('filters slices, plays 206 MFA word audio, and paginates 30 cases per page', async ({
		page,
	}) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/stt/cases')
		await page.getByRole('button', { name: 'entity_and_itn 2' }).click()
		await expect(page.getByText('ent_02').first()).toBeVisible()
		await page.getByRole('button', { name: 'Reset', exact: true }).click()

		await page.getByText('Hello Speedo workbench.').first().click()
		const [wordAudioRes] = await Promise.all([
			page.waitForResponse(
				(res) => res.url().includes('/api/stt/datasets/') && res.url().includes('/audio/'),
			),
			page.getByRole('button', { name: /hello 80ms/i }).click(),
		])
		expect(wordAudioRes.status()).toBe(206)

		await page.getByRole('combobox').first().click()
		await page.getByRole('option', { name: /e2e-paged-35 \(35\)/i }).click()

		const topPager = page.getByRole('navigation', { name: 'Cases pagination top' })
		const bottomPager = page.getByRole('navigation', { name: 'Cases pagination bottom' })
		await expect(topPager).toBeVisible()
		await expect(bottomPager).toBeVisible()
		await expect(page.getByText('1–30 of 35').first()).toBeVisible()
		await expect(page.getByText(/Page 1 \/ 2/).first()).toBeVisible()

		await topPager.getByRole('button', { name: 'Next page', exact: true }).click()
		await expect(page.getByText('31–35 of 35').first()).toBeVisible()
		await expect(page.getByText('pg_35').first()).toBeVisible()

		await bottomPager.getByRole('button', { name: 'Previous page', exact: true }).click()
		await expect(page.getByText('1–30 of 35').first()).toBeVisible()

		const searchBox = page.getByPlaceholder(/Search ID, transcript, entity/i)
		await searchBox.fill('pg_35')
		await expect(page.getByText('pg_35').first()).toBeVisible()
		await page.getByRole('button', { name: 'Clear search', exact: true }).click()
		await expect(page.getByText('1–30 of 35').first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})

	test('toggles top-right zh/en locale switcher and persists across reload', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/stt/leaderboard')
		const localeToggle = page.getByTestId('locale-toggle')
		await expect(localeToggle).toBeVisible()
		await expect(localeToggle).toHaveAttribute('data-locale', 'en')
		await expect(page.locator('html')).toHaveAttribute('lang', 'en')
		await expect(
			page.getByRole('heading', { name: 'Leaderboard', exact: true }).first(),
		).toBeVisible()

		await localeToggle.click()
		await expect(localeToggle).toHaveAttribute('data-locale', 'zh')
		await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
		await expect(page.getByText('工作台', { exact: true }).first()).toBeVisible()
		await expect(page.getByRole('button', { name: '评测集', exact: true }).first()).toBeVisible()
		await expect(page.getByRole('button', { name: '用例', exact: true }).first()).toBeVisible()
		await expect(page.getByRole('heading', { name: '排行榜', exact: true }).first()).toBeVisible()

		const telemetryDeck = page.getByRole('region', { name: '工作台遥测' })
		const normBadge = telemetryDeck.getByText(/^norm-ts-v/i).first()
		await normBadge.hover()
		await expect(page.getByRole('tooltip').filter({ hasText: /文本归一化引擎版本/ })).toBeVisible()
		await page.mouse.move(10, 10)

		await page.reload()
		await expect(page.getByTestId('locale-toggle')).toHaveAttribute('data-locale', 'zh')
		await expect(page.getByRole('heading', { name: '排行榜', exact: true }).first()).toBeVisible()

		await page.getByTestId('locale-toggle').click()
		await expect(page.getByTestId('locale-toggle')).toHaveAttribute('data-locale', 'en')
		await expect(
			page.getByRole('heading', { name: 'Leaderboard', exact: true }).first(),
		).toBeVisible()
		await expect(page.getByText('Workbench', { exact: true }).first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})
})
