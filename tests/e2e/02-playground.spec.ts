import { expect, test } from '@playwright/test'

function buildTinyMono16kWavBuffer(): Buffer {
	const frames = 800 // 50ms at 16kHz
	const dataBytes = frames * 2
	const buf = Buffer.alloc(44 + dataBytes)
	buf.write('RIFF', 0, 'ascii')
	buf.writeUInt32LE(36 + dataBytes, 4)
	buf.write('WAVE', 8, 'ascii')
	buf.write('fmt ', 12, 'ascii')
	buf.writeUInt32LE(16, 16)
	buf.writeUInt16LE(1, 20)
	buf.writeUInt16LE(1, 22)
	buf.writeUInt32LE(16000, 24)
	buf.writeUInt32LE(32000, 28)
	buf.writeUInt16LE(2, 32)
	buf.writeUInt16LE(16, 34)
	buf.write('data', 36, 'ascii')
	buf.writeUInt32LE(dataBytes, 40)
	return buf
}

test.describe('Playground Live Execution & Audio Upload', () => {
	test.describe.configure({ mode: 'serial' })

	test('runs Case batch target and persists History 1', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/?view=playground')
		await expect(
			page.getByRole('heading', { name: 'Playground', exact: true }).last(),
		).toBeVisible()

		await page.getByRole('button', { name: /^Run \(\d+\)$/i }).click()
		await expect(page.getByRole('heading', { name: /History\s*1/i })).toBeVisible()

		expect(consoleErrors).toEqual([])
	})

	test('uploads WAV file cleanly, plays uploaded audio, and checks Mic tab', async ({ page }) => {
		const consoleErrors: string[] = []
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text())
		})

		await page.goto('/?view=playground')
		await page.getByRole('tab', { name: 'Upload', exact: true }).click()
		await page.locator('input[type="file"]').setInputFiles({
			name: 'upload_e2e.wav',
			mimeType: 'audio/wav',
			buffer: buildTinyMono16kWavBuffer(),
		})
		await page.getByRole('button', { name: /^Run \(\d+\)$/i }).click()
		await expect(page.getByRole('heading', { name: /History\s*2/i })).toBeVisible()
		await expect(page.getByText('upload_e2e.wav').first()).toBeVisible()

		const [playRes] = await Promise.all([
			page.waitForResponse(
				(res) => res.url().includes('/api/playground/') && res.url().includes('/audio'),
			),
			page.getByRole('button', { name: 'Play Audio', exact: true }).click(),
		])
		expect([200, 206]).toContain(playRes.status())
		await page.getByRole('button', { name: 'Stop', exact: true }).click()

		await page.getByRole('tab', { name: 'Mic', exact: true }).click()
		await expect(page.getByRole('button', { name: 'Record Mic', exact: true })).toBeVisible()

		expect(consoleErrors).toEqual([])
	})
})
