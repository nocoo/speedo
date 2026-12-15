import { expect, test } from '@playwright/test'

test.describe('TTS Workbench Domain, 6 Views, Audio Range, Rating Studio & Blind A/B', () => {
	test.describe.configure({ mode: 'serial' })

	test('switches STT -> TTS domain and exercises Suites, Models, Playground & Leaderboard', async ({
		page,
	}) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/')
		await expect(page).toHaveURL(/\/stt\/leaderboard$/)

		await page.getByTestId('domain-switch-tts').click()
		await expect(page).toHaveURL(/\/tts\/leaderboard$/)
		await expect(
			page.getByRole('heading', { name: 'Leaderboard', exact: true }).first(),
		).toBeVisible()
		await expect(page.getByText('Auto Score').first()).toBeVisible()
		await expect(page.getByText('Human MOS').first()).toBeVisible()
		await expect(page.getByText('Blind A/B Elo').first()).toBeVisible()
		await expect(page.locator('.recharts-responsive-container').first()).toBeVisible()
		await expect(page.getByText(/mock-clean/).first()).toBeVisible()
		await expect(page.getByText(/mock-noisy/).first()).toBeVisible()

		// 1. TTS Suites
		await page.locator('aside').getByRole('button', { name: 'Suites', exact: true }).click()
		await expect(page).toHaveURL(/\/tts\/suites/)
		await expect(page.getByText('tts-smoke-v1.0').first()).toBeVisible()
		await expect(page.getByText('tts-podcast-hisfm-v1.0').first()).toBeVisible()
		await page.getByRole('button', { name: 'Preview', exact: true }).first().click()
		await expect(page.getByRole('button', { name: 'Collapse', exact: true }).first()).toBeVisible()

		// 2. TTS Models & Voices
		await page
			.locator('aside')
			.getByRole('button', { name: 'Models & Voices', exact: true })
			.click()
		await expect(page).toHaveURL(/\/tts\/models/)
		await expect(page.getByText('mock-tts').first()).toBeVisible()
		const probeBtn = page.getByRole('button', { name: 'Probe', exact: true }).last()
		await probeBtn.click()
		await expect(page.getByText(/probe OK|Mock TTS/i).first()).toBeVisible()

		await page.getByRole('switch', { name: 'Technical Info' }).click()
		await expect(page.getByText(/id:\s*mock-clean/i).first()).toBeVisible()

		// 3. TTS Playground + Range 206 audio verification
		await page.locator('aside').getByRole('button', { name: 'Playground', exact: true }).click()
		await expect(page).toHaveURL(/\/tts\/playground/)
		await page.getByRole('button', { name: 'Synthesize', exact: true }).click()
		const playAudioSrc = await page
			.locator('audio[src^="/api/tts/playground/"]')
			.first()
			.getAttribute('src')
		expect(playAudioSrc).toBeTruthy()
		if (playAudioSrc) {
			const rangeRes = await page.request.get(playAudioSrc, {
				headers: { Range: 'bytes=0-127' },
			})
			expect(rangeRes.status()).toBe(206)
			expect(rangeRes.headers()['content-range']).toMatch(/^bytes 0-127\//)
		}

		expect(consoleErrors).toEqual([])
	})

	test('runs TTS Eval, saves 0-5 human rating across Rescore, votes Blind A/B, and switches back to STT', async ({
		page,
	}) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		// 4. Launch small Mock TTS eval run
		await page.goto('/tts/runs')
		await expect(page.getByText(/12 matched/i).first()).toBeVisible()
		await page.getByPlaceholder('All').fill('2')
		await expect(page.getByText(/2 matched/i).first()).toBeVisible()

		const initialRows = await page.locator('tbody tr').count()
		expect(initialRows).toBeGreaterThanOrEqual(2)
		await page.getByRole('button', { name: 'Launch Eval Run', exact: true }).click()
		await expect(page.locator('tbody tr')).toHaveCount(initialRows + 1, { timeout: 15_000 })

		// 5. Replay & Rating Studio + 5.0 Anchor + Rescore invariance
		await page.goto('/tts/replay')
		await expect(page.getByText('Sample Diagnostics').first()).toBeVisible()

		await page.getByRole('tab', { name: 'Replay & Rating', exact: true }).click()
		await expect(page.getByText('Real-Podcast 5.0 Anchor').first()).toBeVisible()
		await expect(page.locator('audio[src^="/api/tts/anchors/"]').first()).toBeAttached()

		await page.getByRole('button', { name: '4.5', exact: true }).click()
		await page.getByRole('button', { name: /Save Rating \(4\.5\)/i }).click()
		await expect(page.getByText(/Saved 4\.5\/5 rating/i).first()).toBeVisible()

		// Rescore and confirm human rating survives
		await page.locator('aside').getByRole('button', { name: 'Eval Runs', exact: true }).click()
		await page.locator('main').getByRole('button', { name: 'Rescore All', exact: true }).click()
		await expect(page.getByText(/Rescored \d+ TTS runs offline/i).first()).toBeVisible()

		await page
			.locator('aside')
			.getByRole('button', { name: 'Replay & Blind A/B', exact: true })
			.click()
		await expect(page.getByText(/MOS 4\.5/).first()).toBeVisible()

		// 6. Blind A/B Arena & Bradley-Terry Elo
		await page.getByRole('tab', { name: 'Blind A/B Arena', exact: true }).click()
		const loudnessSwitch = page.getByRole('switch', { name: 'Loudness Match (-16 LUFS)' })
		await expect(loudnessSwitch).toBeChecked()
		await page.getByRole('button', { name: 'Switch to Raw Loudness', exact: true }).click()
		await expect(loudnessSwitch).not.toBeChecked()
		await page.getByRole('button', { name: 'Restore -16 LUFS Match', exact: true }).click()
		await expect(loudnessSwitch).toBeChecked()

		await page.getByRole('button', { name: 'Clip A Better', exact: true }).click()
		await expect(page.getByText('Blind A/B vote recorded').first()).toBeVisible()
		await expect(page.getByText('Bradley-Terry Elo Rankings').first()).toBeVisible()

		// Switch cleanly back to STT workbench
		await page.getByTestId('domain-switch-stt').click()
		await expect(page).toHaveURL(/\/stt\/leaderboard$/)
		await expect(page.getByText('Unified MER').first()).toBeVisible()

		expect(consoleErrors).toEqual([])
	})
})
