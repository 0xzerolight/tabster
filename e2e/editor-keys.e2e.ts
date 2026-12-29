import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The editor's keys beyond the arrows and the digits: jumps over bars, notes
// moved by fret and by string, Delete on a rest and X on an empty string. Each
// test uploads its own copy of Ode to Joy; its lead guitar's first two bars are
// 0 0 1 3 | 3 1 0 3, all on the top string but the last 3.

let counter = 0;

async function openEditor(page: Page, request: APIRequestContext) {
	const token = `ek${Date.now().toString(36)}${(counter++).toString(36)}`;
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
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await caretAt(page, '1:1:1');
}

const player = (page: Page) => page.locator('.player');
const toolbar = (page: Page) => page.getByRole('region', { name: 'Tab editor' });
/** The caret's bar, beat and string, each from 1, the top string first. */
const caretAt = (page: Page, place: string) =>
	expect(player(page)).toHaveAttribute('data-caret', place);
const caretFret = (page: Page, fret: string) =>
	expect(player(page)).toHaveAttribute('data-caret-fret', fret);
const selects = (page: Page, range: string) =>
	expect(player(page)).toHaveAttribute('data-caret-selection', range);

/** Waits for the next finished render after `action`. */
async function redraw(page: Page, action: () => Promise<unknown>) {
	const before = Number(await player(page).getAttribute('data-render-count'));
	await action();
	await expect
		.poll(async () => Number(await player(page).getAttribute('data-render-count')))
		.toBeGreaterThan(before);
}

test('Home, End and Ctrl with the arrows jump, and select with Shift', async ({
	page,
	request
}) => {
	await openEditor(page, request);
	const { keyboard } = page;
	await keyboard.press('End');
	await caretAt(page, '1:4:1');
	await keyboard.press('Control+ArrowRight');
	await caretAt(page, '2:1:1');
	await keyboard.press('Control+End');
	await caretAt(page, '8:3:1');
	await expect(page.locator('.caret-beat').first()).toBeInViewport();
	await keyboard.press('Home');
	await caretAt(page, '8:1:1');
	await keyboard.press('Control+ArrowLeft');
	await caretAt(page, '7:1:1');
	await keyboard.press('Control+Home');
	await caretAt(page, '1:1:1');
	await selects(page, '');

	await keyboard.press('Shift+End');
	await selects(page, '1:1-1:4');
	await keyboard.press('Control+Shift+ArrowRight');
	await selects(page, '1:1-2:1');
	await keyboard.press('Control+Shift+End');
	await selects(page, '1:1-8:3');
	await keyboard.press('Control+Shift+Home');
	await selects(page, '1:1-1:1');
	await keyboard.press('End');
	await selects(page, '');
	await expect(player(page)).toHaveAttribute('data-draft', 'none');
});

test('Shift with Up and Down changes the fret, Ctrl the string', async ({ page, request }) => {
	await openEditor(page, request);
	const { keyboard } = page;
	// The open string goes no lower, and nothing selected does while it is among it.
	await keyboard.press('Shift+ArrowDown');
	await keyboard.press('Shift+End');
	await keyboard.press('Shift+ArrowDown');
	await expect(player(page)).toHaveAttribute('data-draft', 'none');
	await redraw(page, () => keyboard.press('Shift+ArrowUp'));
	await selects(page, '1:1-1:4');
	await caretFret(page, '4');

	await redraw(page, () => keyboard.press('Control+ArrowDown'));
	await caretAt(page, '1:4:2');
	await caretFret(page, '9');
	await selects(page, '1:1-1:4');
	await keyboard.press('Home');
	await caretFret(page, '6');
	await redraw(page, () => keyboard.press('Control+ArrowUp'));
	await caretAt(page, '1:1:1');
	await caretFret(page, '1');

	for (let i = 0; i < 3; i++) await redraw(page, () => keyboard.press('Control+z'));
	await caretAt(page, '1:4:1');
	await caretFret(page, '3');
	await keyboard.press('Home');
	await caretFret(page, '0');
});

test('Delete takes the note, then its rest, and a held key only the note', async ({
	page,
	request
}) => {
	await openEditor(page, request);
	const { keyboard } = page;
	const rest = toolbar(page).getByRole('button', { name: 'Rest' });
	await keyboard.press('End');
	await keyboard.press('ArrowLeft');
	await caretFret(page, '1');
	// Each further `down` is the key repeating.
	await redraw(page, async () => {
		for (let i = 0; i < 5; i++) await keyboard.down('Delete');
		await keyboard.up('Delete');
	});
	await caretAt(page, '1:3:1');
	await caretFret(page, '');
	await expect(rest).toHaveAttribute('aria-pressed', 'true');
	await redraw(page, () => keyboard.press('Delete'));
	await caretAt(page, '1:3:1');
	await caretFret(page, '3');
	await redraw(page, () => keyboard.press('Control+z'));
	await expect(rest).toHaveAttribute('aria-pressed', 'true');
});

test('X writes a dead note on an empty string', async ({ page, request }) => {
	await openEditor(page, request);
	await page.keyboard.press('ArrowDown');
	await caretFret(page, '');
	await redraw(page, () => page.keyboard.press('x'));
	await expect(player(page)).toHaveAttribute('data-caret-techniques', 'dead');
	await caretAt(page, '1:1:2');
	await redraw(page, () => page.keyboard.press('Control+z'));
	await caretFret(page, '');
});

test('the Editor keys panel names them, and on drums only the jumps', async ({ page, request }) => {
	await openEditor(page, request);
	const keys = page.getByRole('dialog', { name: 'Editor keys' });
	await toolbar(page).getByRole('button', { name: 'Editor keys' }).click();
	await expect(keys).toContainText('Ctrl+Home (Shift selects)');
	await expect(keys).toContainText('One fret higher');
	await expect(keys).toContainText('Same note on the string above');
	await page.keyboard.press('Escape');

	await page
		.getByRole('button', { name: /Track:/ })
		.first()
		.click();
	await redraw(page, () =>
		page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name: /Drums/ }).click()
	);
	await expect(player(page)).toHaveAttribute('data-caret-piece', 'Snare');
	await page.keyboard.press('Control+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-caret', /^2:1:/);
	await page.keyboard.press('Shift+ArrowUp');
	await page.keyboard.press('Control+ArrowUp');
	await expect(player(page)).toHaveAttribute('data-caret-piece', 'Snare');
	await expect(player(page)).toHaveAttribute('data-draft', 'none');
	await toolbar(page).getByRole('button', { name: 'Editor keys' }).click();
	await expect(keys).toContainText('Ctrl+Home (Shift selects)');
	await expect(keys).not.toContainText('One fret higher');
	await expect(keys).not.toContainText('Same note on the string above');
});
