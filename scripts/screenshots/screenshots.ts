import * as alphaTab from '@coderline/alphatab';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The README's screenshots, in .github/screenshots/. The library holds only
// public-domain pieces: the demo beside this file (Ode to Joy, four tracks)
// and the browser tests' fixtures. Run with `make screenshots`, which builds
// first; look at every picture before committing it.

const out = (name: string) =>
	new URL(`../../.github/screenshots/${name}.png`, import.meta.url).pathname;

const demo = readFileSync(new URL('./ode-to-joy.alphatex', import.meta.url), 'utf8');
const fixture = (name: string) =>
	readFileSync(new URL(`../../e2e/fixtures/${name}.alphatex`, import.meta.url), 'utf8');

async function upload(request: APIRequestContext, name: string, text: string): Promise<number> {
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: `${name}.alphatex`, mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	return ((await response.json()) as { id: number }).id;
}

async function ok(response: Promise<{ ok(): boolean; url(): string }>) {
	const done = await response;
	expect(done.ok(), done.url()).toBe(true);
}

const player = (page: Page) => page.locator('.player');

/** Opens a tab and waits until it is drawn, its cursor placed and its sound ready. */
async function open(page: Page, id: number) {
	await page.goto(`/tab/${id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 30_000 });
	await expect
		.poll(async () => (await page.locator('.at-cursor-bar').boundingBox())?.height ?? 0)
		.toBeGreaterThan(1);
}

/**
 * Takes the shot with the pointer parked off every control; with `upTo`, only
 * down to a little below that element.
 */
async function shot(page: Page, name: string, upTo?: Locator) {
	const { width, height } = page.viewportSize()!;
	await page.mouse.move(0, height / 2);
	await page.evaluate(() => document.fonts.ready);
	const bottom = upTo && (await upTo.boundingBox());
	const clip = bottom ? { x: 0, y: 0, width, height: bottom.y + bottom.height + 24 } : undefined;
	await page.screenshot({ path: out(name), clip });
}

test('README screenshots', async ({ page, request, browser }) => {
	await ok(
		request.patch('/api/preferences/appearance', { data: { theme: 'dark', accent: 'blue' } })
	);
	await ok(request.patch('/api/preferences/player', { data: { detectChords: true, zoom: 125 } }));

	// The library, newest first: the demo is uploaded last so it leads.
	const grace = await upload(request, 'amazing-grace', fixture('amazing-grace'));
	const greensleeves = await upload(request, 'greensleeves', fixture('greensleeves'));
	const scarborough = await upload(request, 'scarborough-fair', fixture('scarborough-fair'));
	const saints = await upload(request, 'saints', fixture('saints'));
	const id = await upload(request, 'ode-to-joy', demo);
	await ok(
		request.patch(`/api/tabs/${greensleeves}`, {
			data: { title: 'Greensleeves', artist: 'Traditional' }
		})
	);
	const difficulty = { [grace]: 'beginner', [saints]: 'beginner', [scarborough]: 'intermediate' };
	for (const [tab, level] of Object.entries(difficulty)) {
		await ok(request.patch(`/api/tabs/${tab}`, { data: { difficulty: level } }));
	}
	await ok(request.patch(`/api/tabs/${id}`, { data: { difficulty: 'intermediate' } }));
	for (const tab of [id, saints]) await ok(request.put(`/api/tabs/${tab}/favourite`));
	await ok(request.put(`/api/tabs/${grace}/learned`));
	await ok(request.patch(`/api/tabs/${id}/state`, { data: { speed: 80 } }));

	await page.goto('/');
	await expect(page.locator('tbody tr')).toHaveCount(5);
	await shot(page, 'library', page.locator('table'));

	// The player: bars 5-6 looped at 80%, chord names above the tab.
	await open(page, id);
	// One beat at a time: a key pressed while the cursor still moves is dropped.
	for (let beat = 0; beat < 15; beat++) {
		const time = await player(page).getAttribute('data-time');
		await page.keyboard.press('ArrowRight');
		await expect(player(page)).not.toHaveAttribute('data-time', time!);
	}
	await expect(player(page)).toHaveAttribute('data-bar', '4');
	await page.keyboard.press('Shift+ArrowRight');
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '5-6');
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await expect(
		page.getByRole('list', { name: 'Detected chords' }).getByRole('listitem').first()
	).toBeVisible();
	await shot(page, 'player');

	// Choosing the chords view closes the menu (Escape would leave the view too).
	await page.getByRole('button', { name: 'View', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'View' })
		.getByRole('button', { name: 'Chords view' })
		.click();
	await expect(player(page)).toHaveAttribute('data-view', 'chords');
	await expect(page.getByRole('dialog', { name: 'View' })).toHaveCount(0);
	await shot(page, 'chords');

	// The editor, its caret on the bend in bar 7.
	await open(page, id);
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(player(page)).toHaveAttribute('data-caret', '1:1:1');
	for (let beat = 0; beat < 26; beat++) await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowDown');
	await expect(player(page)).toHaveAttribute('data-caret', '7:4:2');
	await shot(page, 'editor');
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'off');

	// Light theme, tab and sheet music together.
	await ok(request.patch('/api/preferences/appearance', { data: { theme: 'light' } }));
	await ok(request.patch(`/api/tabs/${id}/state`, { data: { notation: 'both' } }));
	await open(page, id);
	await shot(page, 'player-light');
	await ok(request.patch('/api/preferences/appearance', { data: { theme: 'dark' } }));
	await ok(request.patch(`/api/tabs/${id}/state`, { data: { notation: 'tab' } }));

	// Revision 2 plays bar 3 on the G string; the revisions screen compares it.
	const score = alphaTab.importer.ScoreLoader.loadAlphaTex(demo);
	const bar3 = score.tracks[0].staves[0].bars[2].voices[0].beats;
	bar3.forEach((beat, index) => {
		beat.notes[0].string = 4;
		beat.notes[0].fret = [5, 5, 7, 9][index];
	});
	const bytes = new alphaTab.exporter.Gp7Exporter().export(score, null);
	await ok(
		request.put(`/api/tabs/${id}/draft`, {
			headers: { 'content-type': 'application/x-guitar-pro' },
			data: Buffer.from(bytes)
		})
	);
	await ok(
		request.post(`/api/tabs/${id}/revisions`, {
			data: { from: 'draft', note: 'Bar 3 on the G string' }
		})
	);
	await page.goto(`/tab/${id}/revisions`);
	await page.locator('tr[data-revision="2"]').getByRole('button', { name: 'Compare' }).click();
	const compare = page.getByRole('region', { name: 'Compare revisions' });
	await expect(compare).toHaveAttribute('data-status', 'ready');
	await expect(compare.locator('.changed')).toHaveCount(2);
	await shot(page, 'revisions');

	// A phone, upright, at the usual zoom.
	await ok(request.patch('/api/preferences/player', { data: { zoom: 100 } }));
	const phone = await browser.newContext({
		baseURL: test.info().project.use.baseURL,
		viewport: { width: 390, height: 844 },
		deviceScaleFactor: 2,
		isMobile: true,
		hasTouch: true,
		serviceWorkers: 'block'
	});
	const phonePage = await phone.newPage();
	await open(phonePage, id);
	await shot(phonePage, 'phone');
	await phone.close();
});
