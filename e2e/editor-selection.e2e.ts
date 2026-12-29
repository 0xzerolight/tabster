import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Selecting beats in the tab editor and changing all of them at once. Each test
// uploads its own copy of Ode to Joy; its lead guitar's first two bars are
// 0 0 1 3 | 3 1 0 3, all on the top string but the last 3.

/** How many open strings and first frets it has: all its lines are drawn once these are there. */
const ZEROS = 9;
const ONES = 10;

let counter = 0;

async function openEditor(page: Page, request: APIRequestContext) {
	const token = `es${Date.now().toString(36)}${(counter++).toString(36)}`;
	const text = readFileSync(
		new URL('./fixtures/ode-to-joy.alphatex', import.meta.url),
		'utf8'
	).replace(/\\title "([^"]*)"/, `\\title "$1 ${token}"`);
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'ode-to-joy.alphatex', mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	const { id } = (await response.json()) as { id: number };
	await page.goto(`/tab/${id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	// The redraw lets clicks find notes.
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
}

const player = (page: Page) => page.locator('.player');
const toolbar = (page: Page) => page.getByRole('region', { name: 'Tab editor' });
/** The fret numbers with a value: centred on their string, unlike the bar numbers above the staff. */
const fret = (page: Page, value: number) =>
	page.locator('.alphatab .at-surface text[style*="dominant-baseline: middle"]', {
		hasText: new RegExp(`^${value}$`)
	});
const selects = (page: Page, range: string) =>
	expect(player(page)).toHaveAttribute('data-caret-selection', range);
const techniques = (page: Page, names: string) =>
	expect(player(page)).toHaveAttribute('data-caret-techniques', names);

/** Waits for the next finished render after `action`. */
async function redraw(page: Page, action: () => Promise<unknown>) {
	const before = Number(await player(page).getAttribute('data-render-count'));
	await action();
	await expect
		.poll(async () => Number(await player(page).getAttribute('data-render-count')))
		.toBeGreaterThan(before);
}

test('Shift+click selects notes, which change together and are undone together', async ({
	page,
	request
}) => {
	await openEditor(page, request);
	await fret(page, 1).first().click();
	await selects(page, '');
	await fret(page, 1)
		.nth(1)
		.click({ modifiers: ['Shift'] });
	await selects(page, '1:3-2:2');
	await expect(player(page)).toHaveAttribute('data-caret', '2:2:1');
	await expect(page.locator('.selected-beats')).toHaveCount(1);
	await expect(toolbar(page).getByText('4 beats selected')).toBeVisible();

	await redraw(page, () => page.keyboard.press('v'));
	await techniques(page, 'vibrato:slight');
	await redraw(page, () => page.keyboard.press('Control+z'));
	await techniques(page, '');
	await selects(page, '');

	// Delete takes all of them off, and one undo brings them back.
	await expect(fret(page, 1)).toHaveCount(ONES);
	await fret(page, 1).nth(1).click();
	await fret(page, 1)
		.first()
		.click({ modifiers: ['Shift'] });
	await selects(page, '1:3-2:2');
	await expect(player(page)).toHaveAttribute('data-caret', '1:3:1');
	await redraw(page, () => page.keyboard.press('Delete'));
	await expect(fret(page, 1)).toHaveCount(ONES - 2);
	await redraw(page, () => page.keyboard.press('Control+z'));
	await expect(fret(page, 1)).toHaveCount(ONES);
});

test('a click on the same note again leaves no selection', async ({ page, request }) => {
	await openEditor(page, request);
	await fret(page, 3).first().click();
	await fret(page, 1)
		.nth(1)
		.click({ modifiers: ['Shift'] });
	await selects(page, '1:4-2:2');
	await fret(page, 1).nth(1).click();
	await selects(page, '');
	await expect(page.locator('.selected-beats')).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-caret', '2:2:1');
});

test('Shift and the arrows select, and Escape ends it before the looped bars', async ({
	page,
	request
}) => {
	await openEditor(page, request);
	const quarter = toolbar(page).getByRole('button', { name: 'Quarter' });
	const eighth = toolbar(page).getByRole('button', { name: 'Eighth' });
	const dotted = toolbar(page).getByRole('button', { name: 'Dotted' });
	await page.keyboard.press('Shift+ArrowRight');
	await page.keyboard.press('Shift+ArrowRight');
	await selects(page, '1:1-1:3');
	// The player's own meaning of these keys (more bars) waits until the editor closes.
	await expect(player(page)).toHaveAttribute('data-selection', '');
	await expect(quarter).toHaveAttribute('aria-pressed', 'true');
	await redraw(page, () => eighth.click());
	await redraw(page, () => page.keyboard.press('.'));
	await selects(page, '1:1-1:3');
	await expect(eighth).toHaveAttribute('aria-pressed', 'true');
	await expect(dotted).toHaveAttribute('aria-pressed', 'true');
	// The fourth beat is a plain quarter: nothing is common to all four.
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-caret-duration', '');
	await expect(eighth).toHaveAttribute('aria-pressed', 'false');
	await expect(quarter).toHaveAttribute('aria-pressed', 'false');
	await expect(dotted).toHaveAttribute('aria-pressed', 'false');

	// Bars selected by a drag stay for a second Escape.
	await page.keyboard.press('Escape');
	await selects(page, '');
	const from = (await fret(page, 1).nth(1).boundingBox())!;
	const to = (await fret(page, 2).or(fret(page, 1)).nth(3).boundingBox())!;
	await page.mouse.move(from.x + 3, from.y + 3);
	await page.mouse.down();
	await page.mouse.move(to.x + 3, to.y + 3, { steps: 4 });
	await page.mouse.up();
	await expect(player(page)).toHaveAttribute('data-selection', '2-3');
	await page.keyboard.press('Shift+ArrowLeft');
	await selects(page, '2:1-2:2');
	await page.keyboard.press('Escape');
	await selects(page, '');
	await expect(player(page)).toHaveAttribute('data-selection', '2-3');
	await page.keyboard.press('Escape');
	await expect(player(page)).toHaveAttribute('data-selection', '');
});

test('Ctrl+A selects the track, for bends, hammer-ons and no bend', async ({ page, request }) => {
	await openEditor(page, request);
	await page.keyboard.press('Control+a');
	await selects(page, '1:1-8:3');
	await redraw(page, () => page.keyboard.press('b'));
	await techniques(page, 'bend:bend:4');
	await redraw(page, () => page.keyboard.press('h'));
	// The last notes have none after them on their string: that does not count.
	await techniques(page, 'hammer bend:bend:4');
	await toolbar(page).getByRole('button', { name: 'Bend', exact: true }).click();
	await redraw(page, () => page.getByRole('button', { name: 'No bend' }).click());
	await techniques(page, 'hammer');
});

test('let ring goes on the whole chord, and 0 takes an open string off', async ({
	page,
	request
}) => {
	await openEditor(page, request);
	await expect(fret(page, 0)).toHaveCount(ZEROS);
	await expect(player(page)).toHaveAttribute('data-caret', '1:1:1');
	await redraw(page, () => page.keyboard.press('0'));
	await expect(player(page)).toHaveAttribute('data-caret-fret', '');
	await expect(fret(page, 0)).toHaveCount(ZEROS - 1);
	await redraw(page, () => page.keyboard.press('0'));
	await expect(player(page)).toHaveAttribute('data-caret-fret', '0');
	await expect(fret(page, 0)).toHaveCount(ZEROS);

	// A second string, then let ring: both notes have it, whichever the caret is on.
	await page.keyboard.press('ArrowDown');
	await redraw(page, () => page.keyboard.press('0'));
	const letRing = toolbar(page).getByRole('button', { name: 'Let ring' });
	await redraw(page, () => letRing.click());
	await expect(letRing).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('ArrowUp');
	await techniques(page, 'letRing');
	await page.keyboard.press('ArrowRight');
	await techniques(page, '');
});

test('hits of a drum track are selected and deleted together', async ({ page, request }) => {
	await openEditor(page, request);
	await page
		.getByRole('button', { name: /Track:/ })
		.first()
		.click();
	await redraw(page, () =>
		page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name: /Drums/ }).click()
	);
	await expect(player(page)).toHaveAttribute('data-caret-piece', 'Snare');
	await page.keyboard.press('Shift+ArrowRight');
	await selects(page, '1:1-1:2');
	await redraw(page, () => page.keyboard.press('Delete'));
	await expect(toolbar(page).getByRole('button', { name: 'Rest' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
});
