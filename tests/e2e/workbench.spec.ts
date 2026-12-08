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
		await expect(page.getByRole('heading', { name: 'Cases Explorer' }).last()).toBeVisible()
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
		await page.getByRole('button', { name: 'Playground', exact: true }).click()
		await expect(page.getByRole('heading', { name: 'Model Playground' }).last()).toBeVisible()
		await page.getByRole('button', { name: /Run Live Test/i }).click()
		await expect(
			page.getByRole('heading', { name: /Persisted Playground History\s*1/i }),
		).toBeVisible()

		// Replay & Compare: Bootstrap CI + Sentence Replay + Stream Timeline Scrubber
		await page.getByRole('button', { name: 'Replay & Compare', exact: true }).click()
		await expect(page.getByText(/Comparability Guard: PASS/i)).toBeVisible()
		await expect(page.getByText(/95% Paired Bootstrap CI/i)).toBeVisible()

		await page.getByRole('tab', { name: 'Sentence-by-Sentence Replay' }).click()
		await expect(page.getByText(/Streaming Timeline Scrubber/i)).toBeVisible()
		await page.getByRole('button', { name: 'Play Timeline' }).click()
		const [tokenRangeRes] = await Promise.all([
			page.waitForResponse((res) => res.url().includes('/audio/') && res.status() === 206),
			page.getByRole('button', { name: 'kubernetes', exact: true }).first().click(),
		])
		expect(tokenRangeRes.status()).toBe(206)

		// Bad Cases & Audit Tagging
		await page.getByRole('button', { name: 'Bad Cases', exact: true }).click()
		await expect(page.getByRole('heading', { name: 'Bad Case Studio' }).last()).toBeVisible()
		await page.getByPlaceholder(/Sample ID/i).fill('mfa_01')
		await page.getByRole('button', { name: 'Save Audit Attribution' }).click()
		await expect(page.getByText(/Saved audit tag/i).first()).toBeVisible()

		// Live & Runs + Zero-Cost Rescore
		await page.getByRole('button', { name: 'Live & Runs', exact: true }).click()
		await expect(
			page.getByRole('heading', { name: 'Live Execution & Runs Manager' }).last(),
		).toBeVisible()
		await page.getByRole('button', { name: 'Zero-Cost Rescore All' }).first().click()
		await expect(page.getByText(/Rescored/i).first()).toBeVisible()

		// Magpie AI Reports
		await page.getByRole('button', { name: 'AI Reports', exact: true }).click()
		await expect(page.getByRole('heading', { name: /Magpie AI Reports/i }).last()).toBeVisible()
		await page.getByRole('button', { name: /Evaluate with group\/workflow/i }).click()
		await expect(page.getByRole('heading', { name: /Saved AI Reports\s*2/i })).toBeVisible()

		// Settings + Probe
		await page.getByRole('button', { name: 'Settings', exact: true }).click()
		await expect(page.getByRole('heading', { name: 'Providers & Settings' }).last()).toBeVisible()
		await page.getByRole('button', { name: 'Test Connection' }).first().click()
		await expect(page.getByText(/OK \(/i).first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})
})
