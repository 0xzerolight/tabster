import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Copying, cutting and pasting selected beats in the tab editor. Each test
// uploads its own copy of Ode to Joy; its lead guitar's first two bars are
// 0 0 1 3 | 3 1 0 3, all on the top string but the last 3.

let counter = 0;

async function openEditor(page: Page, request: APIRequestContext) {
	const token = `ec${Date.now().toString(36)}${(counter++).toString(36)}`;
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
}

const player = (page: Page) => page.locator('.player');
const toolbar = (page: Page) => page.getByRole('region', { name: 'Tab editor' });
const clipboard = (page: Page, holds: string) =>
	expect(player(page)).toHaveAttribute('data-clipboard', holds);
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

async function press(page: Page, key: string, times = 1) {
	for (let time = 0; time < times; time++) await page.keyboard.press(key);
}

/** The frets on the top string from the caret on ('' for a rest); the caret goes along. */
async function frets(page: Page, count: number): Promise<string[]> {
	const read: string[] = [];
	for (let beat = 0; beat < count; beat++) {
		if (beat > 0) await page.keyboard.press('ArrowRight');
		read.push((await player(page).getAttribute('data-caret-fret'))!);
	}
	return read;
}

test('copies selected beats and pastes them before the caret and over others', async ({
	page,
	request
}) => {
	await openEditor(page, request);
	// 1 3 of bar 1, before the second beat of bar 2.
	await press(page, 'ArrowRight', 2);
	await press(page, 'Shift+ArrowRight');
	await selects(page, '1:3-1:4');
	await press(page, 'Control+c');
	await clipboard(page, 'beats:2');
	await press(page, 'ArrowRight', 2);
	await expect(player(page)).toHaveAttribute('data-caret', '2:2:1');
	await redraw(page, () => page.keyboard.press('Control+v'));
	await expect(player(page)).toHaveAttribute('data-caret', '2:4:1');
	await expect(toolbar(page).getByText('Bar too full')).toBeVisible();
	await press(page, 'ArrowLeft', 3);
	expect(await frets(page, 5)).toEqual(['3', '1', '3', '1', '0']);
	await redraw(page, () => page.keyboard.press('Control+z'));
	await expect(toolbar(page).getByText('Bar too full')).toHaveCount(0);

	// Over the first two beats of the song, which the caret then follows.
	await press(page, 'ArrowLeft', 6);
	await expect(player(page)).toHaveAttribute('data-caret', '1:1:1');
	await press(page, 'Shift+ArrowRight');
	await selects(page, '1:1-1:2');
	await redraw(page, () => page.keyboard.press('Control+v'));
	await selects(page, '');
	await expect(player(page)).toHaveAttribute('data-caret', '1:3:1');
	await press(page, 'ArrowLeft', 2);
	expect(await frets(page, 4)).toEqual(['1', '3', '1', '3']);
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
});

test('the Bar menu says what is copied, cut and pasted', async ({ page, request }) => {
	await openEditor(page, request);
	const open = () => toolbar(page).getByRole('button', { name: 'Bar', exact: true }).click();
	const menu = page.getByRole('dialog', { name: 'Bar' });
	const item = (name: string) => menu.getByRole('button', { name, exact: true });
	await open();
	await expect(item('Copy bar 1')).toBeEnabled();
	await expect(item('Paste')).toBeDisabled();
	await page.keyboard.press('Escape');

	await press(page, 'Shift+ArrowRight', 2);
	await open();
	await expect(item('Copy 3 beats')).toBeEnabled();
	await redraw(page, () => item('Cut 3 beats').click());
	await clipboard(page, 'beats:3');
	// Rests are left, still selected.
	await selects(page, '1:1-1:3');
	await expect(toolbar(page).getByRole('button', { name: 'Rest' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await open();
	await redraw(page, () => item('Paste 3 beats').click());
	await expect(player(page)).toHaveAttribute('data-caret', '1:4:1');
	await press(page, 'ArrowLeft', 3);
	expect(await frets(page, 4)).toEqual(['0', '0', '1', '3']);

	// Guitar notes do not go into drums, and stay copied.
	const tracks = async (name: RegExp) => {
		await page
			.getByRole('button', { name: /Track:/ })
			.first()
			.click();
		await redraw(page, () =>
			page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name }).click()
		);
	};
	await tracks(/Drums/);
	await clipboard(page, '0');
	await tracks(/Lead Guitar/);
	await clipboard(page, 'beats:3');

	// Without a selection it is bars again.
	await press(page, 'Control+c');
	await clipboard(page, '1');
	await open();
	await expect(item('Paste 1 bar')).toBeEnabled();
});
