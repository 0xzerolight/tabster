import { expect, test } from '@playwright/test';

test('the production build serves the app and its health check', async ({ page, request }) => {
	await page.goto('/');
	await expect(page).toHaveTitle(/tabster/);
	await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();

	const health = await request.get('/healthz');
	expect(health.status()).toBe(200);
	expect(await health.json()).toEqual({ status: 'ok' });
});

test('the build ships the notation font and the SoundFont alphaTab needs', async ({ request }) => {
	for (const path of ['/font/Bravura.woff2', '/soundfont/sonivox.sf2']) {
		const response = await request.get(path);
		expect(response.status(), path).toBe(200);
		expect((await response.body()).byteLength, path).toBeGreaterThan(100_000);
	}
});
