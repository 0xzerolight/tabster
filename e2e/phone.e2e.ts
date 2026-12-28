import {
	expect,
	test,
	type APIRequestContext,
	type CDPSession,
	type Locator,
	type Page
} from '@playwright/test';
import { readFileSync } from 'node:fs';

// The app on a phone, upright and on its side: no page scrolls sideways, the
// notation has most of the screen, the transport sits along the bottom and
// the other controls are in a sheet, and touch does what the mouse does.

type Fixture = 'ode-to-joy' | 'saints';

let counter = 0;
const unique = () => `ph2e${Date.now().toString(36)}${(counter++).toString(36)}`;

async function upload(request: APIRequestContext, name: Fixture, change = (text: string) => text) {
	const text = change(
		readFileSync(new URL(`./fixtures/${name}.alphatex`, import.meta.url), 'utf8')
	).replace(/\\title "([^"]*)"/, `\\title "$1 ${unique()}"`);
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: `${name}.alphatex`, mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	return (await response.json()) as { id: number; title: string };
}

// The library opens with the filters last chosen, for every test after this one too.
test.afterEach(async ({ request }) => {
	const none = { instrument: '', tuning: '', difficulty: '', favourites: false, learned: '' };
	expect((await request.patch('/api/preferences/library', { data: none })).ok()).toBe(true);
});

const player = (page: Page) => page.locator('.player');
const number = async (page: Page, name: string) =>
	Number((await player(page).getAttribute(`data-${name}`)) ?? '');

/** Waits until the tab is drawn, its cursor placed and the synthesizer ready. */
async function ready(page: Page) {
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect
		.poll(async () => (await page.locator('.at-cursor-bar').boundingBox())?.height ?? 0)
		.toBeGreaterThan(1);
}

/** How far the page reaches past the window's right edge (0: no sideways scroll). */
const overflow = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** The cursor's bar, from alphaTab's bar cursor. */
async function barBox(page: Page) {
	const box = await page.locator('.at-cursor-bar').boundingBox();
	if (!box) throw new Error('no bar cursor');
	return box;
}

type Box = { x: number; y: number; width: number; height: number };

/** The notation's scroll once it has stopped (alphaTab scrolls to the cursor's line). */
async function settledScroll(page: Page): Promise<number> {
	const read = () => page.locator('.viewport').evaluate((element) => element.scrollTop);
	let last = NaN;
	await expect
		.poll(
			async () => {
				const now = await read();
				const same = now === last;
				last = now;
				return same;
			},
			{ intervals: [150] }
		)
		.toBe(true);
	return last;
}

/** The cursor's bar where it is in the notation, whatever the notation's scroll. */
async function cursorBar(page: Page): Promise<Box> {
	const scroll = await settledScroll(page);
	const box = await barBox(page);
	return { ...box, y: box.y + scroll };
}

/** Where the middle of a bar of the notation is on the screen now. */
async function centre(page: Page, bar: Box): Promise<[number, number]> {
	const scroll = await settledScroll(page);
	return [bar.x + bar.width / 2, bar.y + bar.height / 2 - scroll];
}

/** The first two bars, found by moving the cursor with keys (only to find them). */
async function firstBars(page: Page): Promise<[Box, Box]> {
	const first = await cursorBar(page);
	while ((await number(page, 'bar')) < 1) {
		const time = await number(page, 'time');
		await page.keyboard.press('ArrowRight');
		await expect.poll(() => number(page, 'time')).toBeGreaterThan(time);
	}
	await expect(player(page)).toHaveAttribute('data-bar', '1');
	// alphaTab moves its bar cursor a frame after the position changes.
	let second = first;
	await expect
		.poll(async () => {
			second = await cursorBar(page);
			return second.x !== first.x || second.y !== first.y;
		})
		.toBe(true);
	return [first, second];
}

/** One finger held at a point, moved, lifted: CDP's touch events. */
async function touch(cdp: CDPSession, type: 'touchStart' | 'touchMove', x: number, y: number) {
	await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y }] });
}

const sizes = [
	{ name: 'upright', viewport: { width: 390, height: 844 } },
	{ name: 'on its side', viewport: { width: 844, height: 390 } }
];

test.describe('a narrow phone', () => {
	test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

	test('the editor’s menus of techniques show every choice', async ({ page, request }) => {
		const tab = await upload(request, 'ode-to-joy');
		await page.goto(`/tab/${tab.id}`);
		await ready(page);
		await page.getByRole('button', { name: 'More', exact: true }).tap();
		const sheet = page.getByRole('dialog', { name: 'Player controls' });
		await sheet.getByRole('button', { name: 'Edit', exact: true }).tap();
		await expect(player(page)).toHaveAttribute('data-editor', 'on');
		for (const name of ['Bend', 'Other techniques']) {
			await page.getByRole('button', { name, exact: true }).tap();
			const menu = page.getByRole('dialog', { name, exact: true });
			await expect(menu).toBeInViewport();
			expect(await menu.evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
			await page.keyboard.press('Escape');
			await expect(menu).toHaveCount(0);
		}
	});
});

for (const { name, viewport } of sizes) {
	test.describe(`a phone ${name}`, () => {
		test.use({ viewport, hasTouch: true, isMobile: true });

		test('the player gives the notation most of the screen and plays by touch', async ({
			page,
			request
		}) => {
			const tab = await upload(request, 'saints');
			await page.goto(`/tab/${tab.id}`);
			await ready(page);
			expect(await overflow(page)).toBe(0);
			// The app's header gives way; the player's back link leads to the library.
			await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
			await expect(page.getByRole('link', { name: 'Library' })).toBeVisible();
			const notation = await page.locator('.viewport').boundingBox();
			expect(notation!.height).toBeGreaterThanOrEqual(viewport.height / 2);

			// The transport is along the bottom.
			const play = page.getByRole('button', { name: 'Play', exact: true });
			const playBox = await play.boundingBox();
			expect(playBox!.y + playBox!.height).toBeGreaterThan(viewport.height - 70);
			await play.tap();
			await expect(player(page)).toHaveAttribute('data-playback', 'playing');
			await expect.poll(() => number(page, 'time')).toBeGreaterThan(200);
			await page.getByRole('button', { name: 'Pause', exact: true }).tap();
			await expect(player(page)).toHaveAttribute('data-playback', 'paused');

			// Speed is on the bar; the rest is in the sheet.
			await page.getByRole('button', { name: 'Speed 100%' }).tap();
			await page.getByRole('button', { name: '75%', exact: true }).tap();
			await expect(player(page)).toHaveAttribute('data-speed', '75');
			await page.getByRole('button', { name: 'Speed 75%' }).tap();
			await expect(page.getByRole('dialog', { name: 'Playback speed' })).toHaveCount(0);
			for (const hidden of ['Mixer', 'Solo', 'Mute', 'Count-in', 'Download', 'Edit']) {
				await expect(page.getByRole('button', { name: hidden, exact: true })).toHaveCount(0);
			}
			await page.getByRole('button', { name: 'More', exact: true }).tap();
			const sheet = page.getByRole('dialog', { name: 'Player controls' });
			await expect(sheet).toBeVisible();
			for (const control of [
				'Mixer',
				'Solo',
				'Mute',
				'Count-in',
				'Metronome',
				'Edit',
				'Print',
				'Download'
			]) {
				await expect(sheet.getByRole('button', { name: control, exact: true })).toBeVisible();
			}
			await sheet.getByRole('button', { name: 'Mixer', exact: true }).tap();
			await expect(sheet.getByRole('dialog', { name: 'Mixer' })).toBeVisible();
			// The tab's own view settings (global ones would reach other tests).
			const both = sheet.getByRole('button', { name: 'Both', exact: true });
			await both.scrollIntoViewIfNeeded();
			await expect(both).toBeInViewport();
			const renders = await number(page, 'render-count');
			await both.tap();
			await expect.poll(() => number(page, 'render-count')).toBeGreaterThan(renders);
			await expect(player(page)).toHaveAttribute('data-notation', 'both');
			await expect(sheet.getByLabel('Zoom')).toBeVisible();
			expect(await overflow(page)).toBe(0);
			await sheet.getByRole('button', { name: 'Close' }).tap();
			await expect(sheet).toHaveCount(0);
			await expect(player(page)).toHaveAttribute('data-status', 'ready');
		});

		test('touch: a tap seeks, a long press and drag selects bars to loop, a double tap plays', async ({
			page,
			request
		}) => {
			const tab = await upload(request, 'ode-to-joy');
			await page.goto(`/tab/${tab.id}`);
			await ready(page);
			const [first, second] = await firstBars(page);

			// A tap moves the cursor to the beat tapped.
			await page.touchscreen.tap(...(await centre(page, first)));
			await expect(player(page)).toHaveAttribute('data-bar', '0');
			await page.touchscreen.tap(...(await centre(page, second)));
			await expect(player(page)).toHaveAttribute('data-bar', '1');
			await expect(player(page)).toHaveAttribute('data-playback', 'stopped');

			// A double tap plays from there.
			const there = await centre(page, second);
			await page.touchscreen.tap(...there);
			await page.touchscreen.tap(...there);
			await expect(player(page)).toHaveAttribute('data-playback', 'playing');
			await expect.poll(() => number(page, 'time')).toBeGreaterThan(2000);
			await page.getByRole('button', { name: 'Pause', exact: true }).tap();
			await expect(player(page)).toHaveAttribute('data-playback', 'paused');
			expect(await number(page, 'bar')).toBeGreaterThanOrEqual(1);
			// Back to the start, at the top of the notation, where the first bars are.
			await page.keyboard.press('Backspace');
			await expect(player(page)).toHaveAttribute('data-time', '0');
			await page.locator('.viewport').evaluate((element) => element.scrollTo(0, 0));

			// A long press in the first bar selects it; dragging on adds the second.
			const [x, y] = await centre(page, first);
			const to = await centre(page, second);
			const cdp = await page.context().newCDPSession(page);
			await touch(cdp, 'touchStart', x, y);
			await expect(page.locator('.selection > div')).not.toHaveCount(0);
			await touch(cdp, 'touchMove', x + first.width * 0.3, y);
			await touch(cdp, 'touchMove', ...to);
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await expect(player(page)).toHaveAttribute('data-selection', '1-2');
			await expect(player(page)).toHaveAttribute('data-loop', 'on');
			await expect(page.getByRole('button', { name: 'Loop' })).toHaveAttribute(
				'aria-pressed',
				'true'
			);
			await expect(page.getByText('Bars 1–2')).toBeVisible();
			// Pressing did not scroll the notation.
			expect(await centre(page, first)).toEqual([x, y]);

			// Loop off and on by touch.
			await page.getByRole('button', { name: 'Loop' }).tap();
			await expect(player(page)).toHaveAttribute('data-loop', 'off');
			await page.getByRole('button', { name: 'Loop' }).tap();
			await expect(player(page)).toHaveAttribute('data-loop', 'on');

			// The selection's × drops it.
			await page.getByRole('button', { name: 'Clear the selection' }).tap();
			await expect(player(page)).toHaveAttribute('data-selection', '');
			await expect(page.locator('.selection > div')).toHaveCount(0);
		});

		test('the speed trainer and the sections are in reach', async ({ page, request }) => {
			const tab = await upload(request, 'saints');
			await page.goto(`/tab/${tab.id}`);
			await ready(page);

			// The sections are in the sheet, which gives way to the bars chosen.
			await page.getByRole('button', { name: 'More', exact: true }).tap();
			const sheet = page.getByRole('dialog', { name: 'Player controls' });
			await sheet.getByRole('button', { name: 'Sections' }).tap();
			await sheet.getByRole('button', { name: 'Loop Break' }).tap();
			await expect(sheet).toHaveCount(0);
			await expect(player(page)).toHaveAttribute('data-selection', '3-4');

			await page.getByRole('button', { name: 'Speed 100%' }).tap();
			const speed = page.getByRole('dialog', { name: 'Playback speed' });
			await expect(speed.getByRole('spinbutton', { name: 'Tempo (BPM)' })).toBeInViewport();
			const trainer = speed.getByRole('checkbox', { name: 'Speed up while looping' });
			await trainer.scrollIntoViewIfNeeded();
			await trainer.tap();
			await expect(player(page)).not.toHaveAttribute('data-trainer', 'off');
			expect(await overflow(page)).toBe(0);
			expect(await speed.evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
			await page.getByRole('button', { name: /^Speed \d+%/ }).tap();
			await expect(speed).toHaveCount(0);
		});

		test('the track and the pitch are in reach without the sheet', async ({ page, request }) => {
			const tab = await upload(request, 'ode-to-joy');
			await page.goto(`/tab/${tab.id}`);
			await ready(page);
			await page.locator('.dock').getByRole('button', { name: 'Track: Lead Guitar' }).tap();
			const tracks = page.getByRole('dialog', { name: 'Tracks' });
			await expect(tracks).toBeInViewport({ ratio: 1 });
			await tracks.getByRole('button', { name: /Bass/ }).tap();
			await expect(player(page)).toHaveAttribute('data-track', '1');

			// The small button over the tuning letters takes a tap just beside it.
			const pitch = page.locator('.viewport').getByRole('button', { name: 'Pitch 0' });
			const box = (await pitch.boundingBox())!;
			await page.touchscreen.tap(box.x + box.width / 2, box.y - 8);
			const panel = page.getByRole('dialog', { name: 'Pitch' });
			await expect(panel).toBeInViewport({ ratio: 1 });
			await panel.getByRole('button', { name: 'Pitch up' }).tap();
			await expect(player(page)).toHaveAttribute('data-pitch', '1');
			expect(await overflow(page)).toBe(0);
		});

		test('the audio dialog fits with audio attached', async ({ page, request }) => {
			const tab = await upload(request, 'saints');
			const attached = await request.post(`/api/tabs/${tab.id}/audio`, {
				data: { youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', label: 'Demo' }
			});
			expect(attached.status()).toBe(201);
			await page.goto(`/tab/${tab.id}`);
			await ready(page);
			await page.getByRole('button', { name: 'More', exact: true }).tap();
			await page.getByRole('button', { name: /^Audio source: / }).tap();
			await page.getByRole('button', { name: 'Attach or manage audio…' }).tap();
			const dialog = page.getByRole('dialog', { name: 'Audio', exact: true });
			await expect(dialog.getByRole('button', { name: 'Remove Demo' })).toBeVisible();
			expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
		});

		test('the editor: its tools scroll sideways, a fret pad stands in for the keys', async ({
			page,
			request
		}) => {
			const tab = await upload(request, 'ode-to-joy');
			await page.goto(`/tab/${tab.id}`);
			await ready(page);
			await page.getByRole('button', { name: 'More', exact: true }).tap();
			const sheet = page.getByRole('dialog', { name: 'Player controls' });
			await sheet.getByRole('button', { name: 'Edit', exact: true }).tap();
			await expect(player(page)).toHaveAttribute('data-editor', 'on');
			await expect(sheet).toHaveCount(0);
			await expect(player(page)).not.toHaveAttribute('data-caret', '');
			expect(await overflow(page)).toBe(0);
			const tools = page.locator('.editor .tools');
			expect(await tools.evaluate((row) => row.scrollWidth > row.clientWidth)).toBe(true);

			const pad = page.getByRole('group', { name: 'Fret pad' });
			const caret = (await player(page).getAttribute('data-caret')) ?? '';
			await pad.getByRole('button', { name: '7', exact: true }).tap();
			await expect(player(page)).toHaveAttribute('data-caret-fret', '7');
			await pad.getByRole('button', { name: 'String below' }).tap();
			await expect(player(page)).not.toHaveAttribute('data-caret', caret);
			await pad.getByRole('button', { name: 'String above' }).tap();
			await expect(player(page)).toHaveAttribute('data-caret', caret);

			// A menu in the row that scrolls opens whole, over the notation.
			await page.getByRole('button', { name: 'Bend', exact: true }).tap();
			const bends = page.getByRole('dialog', { name: 'Bend' });
			await expect(bends).toBeInViewport();
			await bends.getByRole('button', { name: 'Bend, full', exact: true }).tap();
			await expect(bends).toHaveCount(0);
			await expect(player(page)).toHaveAttribute('data-caret-techniques', /bend/);
			await page.getByRole('button', { name: 'Other techniques' }).tap();
			const other = page.getByRole('dialog', { name: 'Other techniques' });
			await expect(other).toBeInViewport({ ratio: 1 });
			await other.getByRole('button', { name: 'Staccato', exact: true }).tap();
			await expect(player(page)).toHaveAttribute('data-caret-techniques', /staccato/);

			// The last row of the Bar menu, and the dialog it opens.
			await tools.getByRole('button', { name: 'Bar', exact: true }).tap();
			await page.getByRole('button', { name: 'Chord name…' }).tap();
			const chord = page.getByRole('dialog', { name: 'Chord name' });
			await chord.getByRole('textbox').fill('Am7');
			await chord.getByRole('button', { name: 'Apply' }).tap();
			await expect(page.locator('.alphatab').getByText('Am7', { exact: true })).toHaveCount(1);

			await pad.getByRole('button', { name: 'Delete the note' }).tap();
			await expect(player(page)).toHaveAttribute('data-caret-fret', '');
			expect(await overflow(page)).toBe(0);

			// Undo and Redo are in reach without scrolling the tools.
			await tools.evaluate((row) => (row.scrollLeft = 0));
			const undo = page.getByRole('button', { name: 'Undo', exact: true });
			const redo = page.getByRole('button', { name: 'Redo', exact: true });
			await expect(undo).toBeInViewport({ ratio: 1 });
			await expect(redo).toBeInViewport({ ratio: 1 });
			await undo.tap();
			await expect(player(page)).toHaveAttribute('data-caret-fret', '7');
			await redo.tap();
			await expect(player(page)).toHaveAttribute('data-caret-fret', '');

			// Done, on the editor's first line, is the way out.
			const done = page.getByRole('button', { name: 'Done', exact: true });
			const doneBox = await done.boundingBox();
			const toolbar = await page.locator('.editor').boundingBox();
			expect(doneBox!.y - toolbar!.y).toBeLessThan(12);
			await done.tap();
			await expect(player(page)).toHaveAttribute('data-editor', 'off');
		});

		test('the editor on a drum track: a Hit button stands in for the frets', async ({
			page,
			request
		}) => {
			const tab = await upload(request, 'ode-to-joy');
			await page.goto(`/tab/${tab.id}`);
			await ready(page);
			await page.getByRole('button', { name: /^Track:/ }).tap();
			await page
				.getByRole('dialog', { name: 'Tracks' })
				.getByRole('button', { name: /Drums/ })
				.tap();
			await expect(player(page)).toHaveAttribute('data-track', '2');
			await page.getByRole('button', { name: 'More', exact: true }).tap();
			await page
				.getByRole('dialog', { name: 'Player controls' })
				.getByRole('button', { name: 'Edit', exact: true })
				.tap();
			await expect(player(page)).toHaveAttribute('data-caret-piece', 'Snare');
			await expect(page.getByRole('group', { name: 'Fret pad' })).toHaveCount(0);

			const pad = page.getByRole('group', { name: 'Drum pad' });
			const hit = pad.getByRole('button', { name: 'Hit', exact: true });
			await expect(hit).toBeInViewport({ ratio: 1 });
			await hit.tap();
			await expect(player(page)).toHaveAttribute('data-caret-hit', 'yes');
			await expect(hit).toHaveAttribute('aria-pressed', 'true');
			await pad.getByRole('button', { name: 'Piece above' }).tap();
			await expect(player(page)).toHaveAttribute('data-caret-piece', 'High Tom');
			await pad.getByRole('button', { name: 'Undo', exact: true }).tap();
			await expect(player(page)).toHaveAttribute('data-caret-piece', 'Snare');
			await expect(player(page)).toHaveAttribute('data-caret-hit', 'no');
			expect(await overflow(page)).toBe(0);
		});

		test('the sheet keeps its buttons in place, shows its downloads and gives the focus back', async ({
			page,
			request
		}) => {
			const tab = await upload(request, 'ode-to-joy');
			await page.goto(`/tab/${tab.id}`);
			await ready(page);
			const more = page.getByRole('button', { name: 'More', exact: true });
			await more.tap();
			const sheet = page.getByRole('dialog', { name: 'Player controls' });

			// A panel opens under the row of buttons: a second tap in the same place closes it.
			for (const [name, title] of [
				[/^Audio source: /, 'Audio source'],
				['Mixer', 'Mixer']
			] as const) {
				const button = sheet.getByRole('button', { name }).first();
				const panel = sheet.getByRole('dialog', { name: title });
				const before = (await button.boundingBox())!;
				await button.tap();
				await expect(panel).toBeVisible();
				expect(await button.boundingBox()).toEqual(before);
				const box = (await panel.boundingBox())!;
				expect(box.y).toBeGreaterThanOrEqual(before.y + before.height);
				await page.touchscreen.tap(before.x + before.width / 2, before.y + before.height / 2);
				await expect(panel).toHaveCount(0);
			}

			const download = sheet.getByRole('button', { name: 'Download', exact: true });
			const back = sheet.getByRole('button', { name: 'Back', exact: true });
			await download.tap();
			await expect(sheet.getByRole('link', { name: /^Original file/ })).toBeInViewport({
				ratio: 1
			});
			// The focus stays in the sheet, so its keys go on working.
			await expect(back).toBeFocused();
			await back.tap();
			await expect(download).toBeFocused();
			await download.tap();
			await expect(back).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(sheet).toHaveCount(0);
			await expect(more).toBeFocused();

			await more.tap();
			await sheet.getByRole('button', { name: 'Close', exact: true }).tap();
			await expect(sheet).toHaveCount(0);
			await expect(more).toBeFocused();
		});

		test('the mixer in the sheet fits: volume, mute and solo of a track with a long name', async ({
			page,
			request
		}) => {
			const tab = await upload(request, 'ode-to-joy', (text) =>
				text.replace('"Lead Guitar"', '"Lead Guitar with a very long name"')
			);
			await page.goto(`/tab/${tab.id}`);
			await ready(page);
			await page.getByRole('button', { name: 'More', exact: true }).tap();
			const sheet = page.getByRole('dialog', { name: 'Player controls' });
			await sheet.getByRole('button', { name: 'Mixer' }).tap();
			const panel = sheet.getByRole('dialog', { name: 'Mixer' });
			for (const width of [viewport.width, Math.min(viewport.width, 320)]) {
				await page.setViewportSize({ width, height: viewport.height });
				const box = (await panel.boundingBox())!;
				for (const name of ['Volume: Lead', 'Mute Lead', 'Solo Lead', 'Solo Drums']) {
					const control = (await panel.getByLabel(name).boundingBox())!;
					expect(control.width, name).toBeGreaterThan(20);
					expect(control.x + control.width, name).toBeLessThan(box.x + box.width);
				}
				const track = (await panel.getByRole('rowheader').first().boundingBox())!;
				expect(track.width).toBeGreaterThan(70);
			}
		});

		test('large system text: the track button shortens its name and nothing is cut off', async ({
			page,
			request
		}) => {
			const tab = await upload(request, 'ode-to-joy');
			await page.goto(`/tab/${tab.id}`);
			await ready(page);
			for (const size of [160, 200]) {
				await page.evaluate((percent) => {
					document.documentElement.style.fontSize = `${percent}%`;
				}, size);
				const track = page.getByRole('button', { name: /^Track:/ });
				await expect(track).toBeInViewport({ ratio: 1 });
				for (const bar of ['.top', '.dock']) {
					expect(
						await page
							.locator(bar)
							.evaluate((element) => element.scrollWidth - element.clientWidth),
						`${bar} at ${size}%`
					).toBe(0);
				}
				// A part of its name is still there.
				const box = (await track.boundingBox())!;
				const name = (await track.getByText('Lead Guitar').boundingBox())!;
				expect(name.width).toBeGreaterThan(20);
				expect(name.x + name.width).toBeLessThanOrEqual(box.x + box.width);
			}
			expect(await overflow(page)).toBe(0);
		});

		test('a small button takes a tap just beside it, and never its neighbour’s', async ({
			page,
			request
		}) => {
			const tab = await upload(request, 'ode-to-joy');
			await page.goto(`/tab/${tab.id}`);
			await ready(page);
			await page.getByRole('button', { name: 'More', exact: true }).tap();
			const sheet = page.getByRole('dialog', { name: 'Player controls' });
			/** The accessible name of the button a finger at this point of the target's box hits. */
			const hit = (target: Locator, side: 'above' | 'right', distance: number) =>
				target.evaluate(
					(element, [where, by]) => {
						element.scrollIntoView({ block: 'center' });
						const box = element.getBoundingClientRect();
						const x = where === 'right' ? box.right + by : box.x + box.width / 2;
						const y = where === 'above' ? box.top - by : box.y + box.height / 2;
						return document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label');
					},
					[side, distance] as const
				);
			const close = sheet.getByRole('button', { name: 'Close', exact: true });
			expect(await hit(close, 'above', 3)).toBe('Close');
			expect(await hit(close, 'right', 3)).toBe('Close');
			const blue = sheet.getByRole('button', { name: 'Blue' });
			expect(await hit(blue, 'above', 7)).toBe('Blue');
			expect(await hit(blue, 'right', 5)).toBe('Green');
			const light = sheet.getByRole('button', { name: 'Light' });
			expect(await hit(light, 'above', 5)).toBe('Light');
			expect(await hit(light, 'right', 3)).toBe('Dark');
		});

		test('the library is a list whose filters fold away, and a tab opens from it', async ({
			page,
			request
		}) => {
			const tab = await upload(request, 'ode-to-joy');
			await page.goto(`/?q=${encodeURIComponent(tab.title)}`);
			expect(await overflow(page)).toBe(0);
			await expect(page.getByRole('link', { name: tab.title })).toBeVisible();

			const filters = page.getByRole('group', { name: 'Filters' });
			await expect(filters).toBeHidden();
			await page.getByRole('button', { name: 'Filters', exact: true }).tap();
			await expect(filters).toBeVisible();
			await filters.getByLabel('Learned').selectOption('no');
			await expect(page).toHaveURL(/learned=no/);
			await expect(page.getByRole('button', { name: 'Filters (1 on)' })).toBeVisible();
			// The columns that do not fit give way to a sort menu.
			await page.getByLabel('Sort').selectOption('opened:asc');
			await expect(page).toHaveURL(/sort=opened&dir=asc|dir=asc&sort=opened/);
			await expect(page.getByRole('link', { name: tab.title })).toBeVisible();
			expect(await overflow(page)).toBe(0);
			await page.getByRole('link', { name: tab.title }).tap();
			await ready(page);
		});

		test('every page fits: no sideways scroll, the main button in view', async ({
			page,
			request
		}) => {
			const tab = await upload(request, 'ode-to-joy');
			const playlist = (await (
				await request.post('/api/playlists', { data: { name: `Phone ${unique()}` } })
			).json()) as { id: number };
			await request.post(`/api/playlists/${playlist.id}/tabs`, { data: { tabId: tab.id } });
			// The playlist after another page: only its address loaded anew opens it.
			const pages: [string, () => ReturnType<Page['getByRole']>][] = [
				['/my', () => page.getByRole('heading', { name: 'My tabs', level: 1 })],
				[`/tab/${tab.id}/revisions`, () => page.getByRole('link', { name: 'Download' })],
				[
					`/my#playlist-${playlist.id}`,
					() => page.getByRole('link', { name: 'Open the first tab' })
				],
				['/tuner', () => page.getByRole('button', { name: 'Start tuner' })]
			];
			for (const [path, main] of pages) {
				await page.goto(path);
				await expect(main()).toBeInViewport();
				expect(await overflow(page), path).toBe(0);
			}
		});

		test('a playlist’s bar is one line: its name shortened, the place in it whole', async ({
			page,
			request
		}) => {
			const tabs = [
				await upload(request, 'ode-to-joy'),
				await upload(request, 'saints'),
				await upload(request, 'ode-to-joy')
			];
			const name = `Practice songs with a rather long name ${unique()}`;
			const created = await request.post('/api/playlists', { data: { name } });
			const { id } = (await created.json()) as { id: number };
			for (const tab of tabs) {
				await request.post(`/api/playlists/${id}/tabs`, { data: { tabId: tab.id } });
			}
			await page.goto(`/tab/${tabs[1].id}?playlist=${id}`);
			await ready(page);
			const bar = page.getByRole('navigation', { name: 'Playlist' });
			expect((await bar.boundingBox())!.height).toBeLessThan(40);
			const place = bar.getByText('2 of 3', { exact: true });
			expect((await place.boundingBox())!.height).toBeLessThan(24);
			for (const link of ['Previous: ', 'Next: ']) {
				await expect(bar.getByRole('link', { name: link })).toBeInViewport({ ratio: 1 });
			}
			expect(await overflow(page)).toBe(0);
		});

		test('a shared tab plays on a phone, its controls within reach', async ({ page, request }) => {
			const tab = await upload(request, 'ode-to-joy');
			const share = (await (await request.post(`/api/tabs/${tab.id}/share`)).json()) as {
				token: string;
			};
			await page.goto(`/s/${share.token}`);
			await ready(page);
			expect(await overflow(page)).toBe(0);
			const notation = await page.locator('.viewport').boundingBox();
			expect(notation!.height).toBeGreaterThanOrEqual(viewport.height / 2);
			await page.getByRole('button', { name: 'Play', exact: true }).tap();
			await expect(player(page)).toHaveAttribute('data-playback', 'playing');
			await page.getByRole('button', { name: 'Pause', exact: true }).tap();
			await page.getByRole('button', { name: 'More', exact: true }).tap();
			const sheet = page.getByRole('dialog', { name: 'Player controls' });
			await expect(sheet.getByRole('button', { name: 'Download' })).toBeVisible();
			await expect(sheet.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
			await expect(sheet.getByRole('link')).toHaveCount(0);
		});
	});
}
