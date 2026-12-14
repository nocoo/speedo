import { defineConfig, devices } from '@playwright/test'

const e2ePort = Number.parseInt(process.env.SPEEDO_E2E_PORT ?? '27069', 10)
const e2eBaseUrl = `http://127.0.0.1:${e2ePort}`

export default defineConfig({
	testDir: './tests/e2e',
	fullyParallel: false,
	workers: 2,
	retries: 0,
	timeout: 30_000,
	reporter: [['line'], ['html', { open: 'never' }]],
	use: {
		baseURL: e2eBaseUrl,
		locale: 'en-US',
		trace: 'on-first-retry',
	},
	projects: [
		{
			name: 'chromium',
			use: {
				...devices['Desktop Chrome'],
				viewport: { width: 1440, height: 900 },
			},
		},
	],
	webServer: {
		command: `SPEEDO_MOCK_PROVIDERS=1 SPEEDO_E2E_PORT=${e2ePort} bun run scripts/e2e-server.ts`,
		url: `${e2eBaseUrl}/api/live`,
		reuseExistingServer: false,
		timeout: 30_000,
	},
})
