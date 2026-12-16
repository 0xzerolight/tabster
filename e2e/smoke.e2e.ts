import { expect, test } from '@playwright/test';
import { SOUNDFONT } from '../src/lib/player/sound-set.ts';

test('the production build serves the app and its health check', async ({ page, request }) => {
	await page.goto('/');
	await expect(page).toHaveTitle(/Tabster/);
	await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();

	const health = await request.get('/healthz');
	expect(health.status()).toBe(200);
	expect(await health.json()).toEqual({ status: 'ok' });
});

test('the build ships the notation font and the SoundFont alphaTab needs', async ({ request }) => {
	for (const path of ['/font/Bravura.woff2', SOUNDFONT]) {
		const response = await request.get(path);
		expect(response.status(), path).toBe(200);
		expect((await response.body()).byteLength, path).toBeGreaterThan(100_000);
	}
});

test('the server refuses a public host name a DNS-rebinding page could own', async ({
	request
}) => {
	const port = new URL(test.info().project.use.baseURL!).port;
	for (const path of ['/api/tabs', '/healthz', '/']) {
		const refused = await request.get(path, { headers: { host: `attacker.example:${port}` } });
		expect(refused.status(), path).toBe(403);
		expect(await refused.text(), path).toContain('ORIGIN');
	}
	const local = await request.get('/healthz', { headers: { host: `tabster.test:${port}` } });
	expect(local.status()).toBe(200);
});
