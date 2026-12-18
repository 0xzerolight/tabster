import { defineConfig } from '@playwright/test';

const port = 4174;

// Takes the README's screenshots (.github/screenshots/) from the production
// build: `make screenshots`. Like the browser tests, the server gets its own
// throwaway data directory, wiped at every start, so ./data is never touched.
export default defineConfig({
	testDir: '.',
	testMatch: 'screenshots.ts',
	fullyParallel: false,
	workers: 1,
	timeout: 120_000,
	reporter: 'list',
	use: {
		baseURL: `http://127.0.0.1:${port}`,
		browserName: 'chromium',
		viewport: { width: 1280, height: 800 },
		serviceWorkers: 'block',
		launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] }
	},
	webServer: {
		command: 'rm -rf .screenshots-data && node build',
		cwd: '../..',
		port,
		reuseExistingServer: false,
		env: {
			PORT: String(port),
			HOST: '127.0.0.1',
			TABSTER_DATA_DIR: '.screenshots-data',
			BODY_SIZE_LIMIT: '50M'
		}
	}
});
