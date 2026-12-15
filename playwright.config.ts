import { defineConfig, devices } from '@playwright/test';

const port = 4173;

// The browser tests run against the production build (`node build`), never the
// dev server: alphaTab's worker, audio worklet, font and SoundFont paths are
// what a build breaks. The server gets its own throwaway data directory, wiped
// at every start, so no test ever touches ./data.
export default defineConfig({
	testDir: 'e2e',
	testMatch: '**/*.e2e.ts',
	// One server and one database are shared by every test.
	fullyParallel: false,
	workers: 1,
	forbidOnly: !!process.env.CI,
	reporter: process.env.CI ? 'github' : 'list',
	use: {
		baseURL: `http://127.0.0.1:${port}`,
		// Headless Chromium refuses to start audio without a user gesture.
		launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] }
	},
	projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
	webServer: {
		command: 'rm -rf .e2e-data && node build',
		port,
		reuseExistingServer: false,
		env: {
			PORT: String(port),
			HOST: '127.0.0.1',
			TABSTER_DATA_DIR: '.e2e-data',
			BODY_SIZE_LIMIT: '50M'
		}
	}
});
