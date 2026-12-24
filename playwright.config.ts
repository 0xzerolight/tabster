import { defineConfig, devices } from '@playwright/test';

// Another port for a second copy of the suite running beside this one (a git worktree).
const port = Number(process.env.TABSTER_E2E_PORT ?? 4173);

const chromium = {
	name: 'chromium',
	use: {
		...devices['Desktop Chrome'],
		launchOptions: {
			args: [
				// Headless Chromium refuses to start audio without a user gesture.
				'--autoplay-policy=no-user-gesture-required',
				// tabster.test reaches this server as a plain-http, non-localhost host:
				// an insecure context, as on a LAN address (e2e/player.e2e.ts).
				'--host-resolver-rules=MAP tabster.test 127.0.0.1'
			]
		}
	}
};

// The GitHub workflow runs a few tests in Firefox and Safari's engine too: the
// smoke tests and those tagged @every-browser. `make e2e` stays with Chromium.
const otherBrowsers = !!process.env.TABSTER_E2E_OTHER_BROWSERS;
const grep = /smoke\.e2e\.ts|@every-browser/;
const others = [
	{ name: 'firefox', grep, use: { ...devices['Desktop Firefox'] } },
	{ name: 'webkit', grep, use: { ...devices['Desktop Safari'] } }
];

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
		// The service worker would keep pages and data between a test's visits and
		// answer requests that page.route() is meant to see; the offline test
		// (e2e/offline.e2e.ts) lets it in.
		serviceWorkers: 'block',
		// In CI a failed test keeps its trace in test-results/, which the job uploads.
		trace: process.env.CI ? 'retain-on-failure' : 'off'
	},
	projects: otherBrowsers ? others : [chromium],
	webServer: {
		command: 'rm -rf .e2e-data && node build',
		port,
		reuseExistingServer: false,
		env: {
			PORT: String(port),
			HOST: '127.0.0.1',
			TABSTER_DATA_DIR: '.e2e-data',
			// The folder "Import folder" reads; e2e/folders.e2e.ts fills it.
			TABSTER_IMPORT_DIR: '.e2e-data/import',
			BODY_SIZE_LIMIT: '50M'
		}
	}
});
