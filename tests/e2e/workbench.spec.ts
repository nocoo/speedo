import { expect, test } from '@playwright/test'

test.describe('Speedo M2 Workbench Smoke E2E (L4)', () => {
	test('navigates all 6 workspaces + Settings, exercises 206 audio, stream scrubber, audit tag, and Magpie reports', async ({
		page,
	}) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/?view=cases')
		await expect(page.getByRole('heading', { name: 'Cases', exact: true }).first()).toBeVisible()
		await expect(page.getByText('mfa_01').first()).toBeVisible()

		// Verify clicking an MFA word triggers HTTP 206 audio range request
		const [wordAudioRes] = await Promise.all([
			page.waitForResponse(
				(res) => res.url().includes('/api/datasets/') && res.url().includes('/audio/'),
			),
			page.getByRole('button', { name: /hello 80ms/i }).click(),
		])
		expect(wordAudioRes.status()).toBe(206)

		// Playground live run + persisted history
		await page.getByRole('button', { name: 'Playground', exact: true }).first().click()
		await expect(
			page.getByRole('heading', { name: 'Playground', exact: true }).last(),
		).toBeVisible()
		await page.getByRole('button', { name: /^Run \(\d+\)$/i }).click()
		await expect(page.getByRole('heading', { name: /History\s*1/i })).toBeVisible()

		// Replay & Compare: Leaderboard -> Compare -> Replay + Stream Timeline Scrubber
		await page.getByRole('button', { name: 'Replay & Compare', exact: true }).click()
		await expect(page.getByRole('tab', { name: 'Leaderboard' })).toBeVisible()
		await page.getByRole('tab', { name: 'Compare' }).click()
		await expect(page.getByText(/Comparability Guard: PASS/i)).toBeVisible()
		await expect(page.getByText(/95% Bootstrap CI/i)).toBeVisible()

		await page.getByRole('tab', { name: 'Replay' }).click()
		await expect(page.getByText(/Stream Timeline/i)).toBeVisible()
		await page.getByRole('button', { name: 'Play Timeline' }).click()
		const [tokenRangeRes] = await Promise.all([
			page.waitForResponse((res) => res.url().includes('/audio/') && res.status() === 206),
			page.getByRole('button', { name: 'kubernetes', exact: true }).first().click(),
		])
		expect(tokenRangeRes.status()).toBe(206)

		// Bad Cases & Audit Tagging
		await page.getByRole('button', { name: 'Bad Cases', exact: true }).click()
		await expect(
			page.getByRole('heading', { name: 'Bad Cases', exact: true }).first(),
		).toBeVisible()
		await page.getByPlaceholder('Sample ID').fill('mfa_01')
		await page.getByRole('button', { name: 'Save Tag' }).click()
		await expect(page.getByText(/Saved audit tag/i).first()).toBeVisible()

		// Eval Runs + Zero-Cost Rescore
		await page.getByRole('button', { name: 'Eval Runs', exact: true }).click()
		await expect(
			page.getByRole('heading', { name: 'Eval Runs', exact: true }).first(),
		).toBeVisible()
		await page.getByRole('button', { name: 'Rescore All' }).first().click()
		await expect(page.getByText(/Rescored/i).first()).toBeVisible()

		// Magpie AI Reports
		await page.getByRole('button', { name: 'AI Reports', exact: true }).click()
		await expect(
			page.getByRole('heading', { name: 'AI Reports', exact: true }).first(),
		).toBeVisible()
		await page.getByRole('button', { name: 'Run AI Judge' }).click()
		await expect(page.getByRole('heading', { name: /Reports\s*2/i })).toBeVisible()

		// Settings + Probe
		await page.getByRole('button', { name: 'Settings', exact: true }).click()
		await expect(page.getByRole('heading', { name: 'Settings', exact: true }).first()).toBeVisible()
		await page.getByRole('button', { name: 'Test', exact: true }).first().click()
		await expect(page.getByText(/OK \(/i).first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})
})
