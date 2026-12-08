import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
	testDir: './tests/e2e',
	fullyParallel: false,
	workers: 1,
	retries: 0,
	timeout: 30_000,
	use: {
		baseURL: 'http://127.0.0.1:27069',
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
		command: 'SPEEDO_MOCK_PROVIDERS=1 SPEEDO_E2E_PORT=27069 bun run scripts/e2e-server.ts',
		url: 'http://127.0.0.1:27069/api/live',
		reuseExistingServer: false,
		timeout: 30_000,
	},
})
