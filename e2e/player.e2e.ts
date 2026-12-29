import {
	expect,
	test,
	type APIRequestContext,
	type Download,
	type Locator,
	type Page
} from '@playwright/test';
import { readFileSync } from 'node:fs';
import { KITS } from '../src/lib/player/banks.ts';
import { CLICKS, PACKS, SOUNDFONT } from '../src/lib/player/sound-set.ts';

// The player page against the production build. Each test uploads its own
// copy of a fixture (its title tagged with a token) and starts from the
// default player preferences, which are global.

/** The file of the piano's sounds, which frere-jacques needs beside the main one. */
const KEYS = PACKS.find((pack) => pack.programs.includes(0))!.file;

type Fixture =
	'ode-to-joy' | 'scarborough-fair' | 'greensleeves' | 'amazing-grace' | 'saints' | 'frere-jacques';

const fixture = (name: Fixture) =>
	readFileSync(new URL(`./fixtures/${name}.alphatex`, import.meta.url), 'utf8');

let counter = 0;
const unique = () => `p2e${Date.now().toString(36)}${(counter++).toString(36)}`;

interface Uploaded {
	id: number;
	title: string;
	text: string;
}

async function upload(
	request: APIRequestContext,
	name: Fixture,
	change = (text: string) => text
): Promise<Uploaded> {
	const token = unique();
	const text = change(fixture(name)).replace(/\\title "([^"]*)"/, `\\title "$1 ${token}"`);
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: `${name}.alphatex`, mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	const { id, title } = (await response.json()) as { id: number; title: string };
	return { id, title, text };
}

const player = (page: Page) => page.locator('.player');

/**
 * Opens a tab and waits until it is drawn, its cursor is placed and the
 * synthesizer is ready. alphaTab places the cursor an animation frame after it
 * reports the render finished; until then its bar cursor is a 1×1 box at the
 * notation's top left, which a test must not measure.
 */
async function open(page: Page, id: number | string, origin = '') {
	await page.goto(`${origin}/tab/${id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect
		.poll(async () => (await page.locator('.at-cursor-bar').boundingBox())?.height ?? 0)
		.toBeGreaterThan(1);
}

const attribute = async (page: Page, name: string) =>
	(await player(page).getAttribute(`data-${name}`)) ?? '';
const number = async (page: Page, name: string) => Number(await attribute(page, name));
const notation = (page: Page) => page.locator('.alphatab .at-surface');

/** A mono 8-bit WAV of silence. */
function silence(seconds: number, sampleRate = 8000): Buffer {
	const samples = seconds * sampleRate;
	const header = Buffer.alloc(44);
	header.write('RIFF', 0);
	header.writeUInt32LE(36 + samples, 4);
	header.write('WAVEfmt ', 8);
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20);
	header.writeUInt16LE(1, 22);
	header.writeUInt32LE(sampleRate, 24);
	header.writeUInt32LE(sampleRate, 28);
	header.writeUInt16LE(1, 32);
	header.writeUInt16LE(8, 34);
	header.write('data', 36);
	header.writeUInt32LE(samples, 40);
	return Buffer.concat([header, Buffer.alloc(samples, 128)]);
}

/** Waits for the next finished render after `action`. */
async function redraw(page: Page, action: () => Promise<unknown>) {
	const before = await number(page, 'render-count');
	await action();
	await expect.poll(() => number(page, 'render-count')).toBeGreaterThan(before);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
}

/** Presses Play by `press` and says where playback began: `attribute` as it turns to playing. */
async function playedFrom(page: Page, press: () => Promise<unknown>, attribute = 'data-time') {
	await player(page).evaluate((element, name) => {
		(window as unknown as { began: Promise<number> }).began = new Promise((resolve) => {
			const observer = new MutationObserver(() => {
				if (element.getAttribute('data-playback') !== 'playing') return;
				observer.disconnect();
				resolve(Number(element.getAttribute(name)));
			});
			observer.observe(element, { attributes: true, attributeFilter: ['data-playback'] });
		});
	}, attribute);
	await press();
	return page.evaluate(() => (window as unknown as { began: Promise<number> }).began);
}

/**
 * Whether each of the page's workers (alphaTab's renderer and its
 * synthesizer's) carries Tabster's effects (src/lib/player/effects/hook.ts):
 * with alphaTab's own worker the tab would play just as well, only dry.
 */
const effects = (page: Page) =>
	Promise.all(
		page
			.workers()
			.map((worker) =>
				worker.evaluate(() => (globalThis as { tabsterEffects?: boolean }).tabsterEffects === true)
			)
	);

/** On a narrow window the zoom is in the player's sheet ("More"). */
async function zoomInSheet(page: Page, zoom: string) {
	await page.getByRole('button', { name: 'More', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Player controls' });
	await redraw(page, () => sheet.getByLabel('Zoom').selectOption(zoom));
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(sheet).toHaveCount(0);
}

/** The current bar's box, from alphaTab's bar cursor. */
async function barBox(page: Page) {
	const box = await page.locator('.at-cursor-bar').boundingBox();
	if (!box) throw new Error('no bar cursor');
	return box;
}

/** The View menu (tab or sheet, chords, layout, zoom, theme), opened. */
async function viewMenu(page: Page) {
	const menu = page.getByRole('dialog', { name: 'View' });
	if (!(await menu.isVisible())) {
		await page.getByRole('button', { name: 'View', exact: true }).click();
	}
	return menu;
}

/** Tab, Sheet and Both, the first of the View menu, opened. */
const notationMenu = async (page: Page) =>
	(await viewMenu(page)).getByRole('group', { name: 'Notation' });

/** A button of the View menu's chords ("Detect chords", "Chords view"), with the menu open. */
async function chordsMenu(page: Page, name: 'Detect chords' | 'Chords view') {
	return (await viewMenu(page)).getByRole('button', { name });
}

/** The More menu (print, download, revisions…), opened. */
async function moreMenu(page: Page) {
	const menu = page.getByRole('dialog', { name: 'More' });
	if (!(await menu.isVisible())) {
		await page.getByRole('button', { name: 'More', exact: true }).click();
	}
	return menu;
}

/** The downloads, which the More menu shows in place of its rows. */
async function openDownloads(page: Page) {
	await (await moreMenu(page)).getByRole('button', { name: 'Download' }).click();
	const downloads = page.getByRole('dialog', { name: 'Download' });
	await expect(downloads).toBeVisible();
	return downloads;
}

async function downloaded(
	page: Page,
	name: string | RegExp
): Promise<{ file: Download; bytes: Buffer }> {
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('dialog', { name: 'Download' }).getByRole('button', { name }).click()
	]);
	return { file, bytes: readFileSync(await file.path()) };
}

const resetAppearance = async (request: APIRequestContext) =>
	expect(
		(
			await request.patch('/api/preferences/appearance', {
				data: { theme: 'system', accent: 'blue' }
			})
		).status()
	).toBe(200);

test.beforeEach(async ({ request }) => {
	const response = await request.patch('/api/preferences/player', {
		data: {
			metronome: false,
			countIn: false,
			layout: 'page',
			zoom: 100,
			masterVolume: 100,
			clickVolume: 100,
			detectChords: false,
			autoSwitch: false
		}
	});
	expect(response.status()).toBe(200);
	await resetAppearance(request);
});

test('draws the tab, plays and pauses it with one button and goes back to the start @every-browser', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await expect(page.getByRole('heading', { name: tab.title })).toBeVisible();
	await expect(notation(page).locator('svg').first()).toBeVisible();
	await expect(page.getByLabel('Position')).toContainText('0:00 / 0:16');
	await expect(page.getByLabel('Position')).toContainText('Bar 1 / 8');

	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(500);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	expect(await number(page, 'time')).toBeGreaterThan(0);
	// The synthesizer played through Tabster's effects, into an audio worklet here.
	expect(await page.evaluate(() => window.isSecureContext)).toBe(true);
	expect(await effects(page)).toEqual([true, true]);

	// One button plays and pauses; Backspace goes back to the start.
	await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);
	await page.keyboard.press('Backspace');
	await expect(player(page)).toHaveAttribute('data-time', '0');
	await expect(player(page)).toHaveAttribute('data-bar', '0');
});

/** Ode to Joy with its first two bars, four seconds, played twice. */
const repeated = (text: string) =>
	text.replace(
		':4 0.1 0.1 1.1 3.1 | 3.1 1.1 0.1 3.2 |',
		'\\ro :4 0.1 0.1 1.1 3.1 | \\rc 2 3.1 1.1 0.1 3.2 |'
	);

test('pausing while bars play for the second time stays there', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy', repeated);
	await open(page, tab.id);
	await expect(page.getByLabel('Position')).toContainText('0:00 / 0:20');
	await page.keyboard.press('Space');
	await expect.poll(() => number(page, 'time'), { timeout: 10_000 }).toBeGreaterThan(4700);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	// At the start of the beat it was in, half a second long.
	const onBeat = async () => {
		const time = await number(page, 'time');
		return time % 500 === 0 ? time : -1;
	};
	await expect.poll(onBeat).toBeGreaterThanOrEqual(4500);
	const paused = await onBeat();
	expect(await playedFrom(page, () => page.keyboard.press('Space'))).toBe(paused);
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(paused + 200);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
});

test('Left and Right go through a repeat as it plays', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy', repeated);
	await open(page, tab.id);
	const at = async (beat: number) => {
		await expect(player(page)).toHaveAttribute('data-time', String(beat * 500));
		const bar = Math.floor(beat / 4);
		await expect(player(page)).toHaveAttribute('data-bar', String(bar < 4 ? bar % 2 : bar - 2));
	};
	for (let beat = 1; beat <= 17; beat++) {
		await page.keyboard.press('ArrowRight');
		await at(beat);
	}
	for (let beat = 16; beat >= 0; beat--) {
		await page.keyboard.press('ArrowLeft');
		await at(beat);
	}
	await page.keyboard.press('ArrowLeft');
	await at(0);
});

test('the last chord’s echo dies away before the song is over, the cursor on its last bar', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await page.goto(`/tab/${tab.id}?bar=8`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-bar', '7');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	/** The bars shown until playback stops, and how long the time stood at the song's end before that. */
	const end = await player(page).evaluate(
		(element) =>
			new Promise<{ bars: string[]; waited: number }>((resolve) => {
				const bars = new Set<string>();
				let ended = Infinity;
				const observer = new MutationObserver(() => {
					const { playback, bar, time, endTime } = element.dataset;
					if (playback === 'stopped') {
						observer.disconnect();
						resolve({ bars: [...bars], waited: performance.now() - ended });
						return;
					}
					// The cursor goes back to the start just before playback is said to have stopped.
					if (time !== '0') bars.add(bar ?? '');
					if (time === endTime && ended === Infinity) ended = performance.now();
				});
				observer.observe(element, { attributes: true });
			})
	);
	expect(end.bars).toEqual(['7']);
	// A second of the room, less what the browser heard before it said so.
	expect(end.waited).toBeGreaterThan(700);
	await expect(player(page)).toHaveAttribute('data-end-time', '16000');
	await expect(player(page)).toHaveAttribute('data-bar', '0');
});

test('a source chosen during the last echo plays the song from its start', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	const attached = await request.post(`/api/tabs/${tab.id}/audio`, {
		multipart: {
			label: 'Recording',
			file: { name: 'recording.wav', mimeType: 'audio/wav', buffer: silence(16) }
		}
	});
	expect(attached.status()).toBe(201);
	const { id } = (await attached.json()) as { id: number };
	await page.goto(`/tab/${tab.id}?bar=8`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-bar', '7');
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.getByRole('button', { name: /^Audio source: / }).click();
	await expect(player(page)).toHaveAttribute('data-time', '16000');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page
		.getByRole('dialog', { name: 'Audio source' })
		.getByRole('button', { name: /^Recording/ })
		.click();
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${id}`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready');
	await expect(player(page)).toHaveAttribute('data-bar', '0');
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect.poll(() => number(page, 'media-time')).toBeGreaterThan(500);
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect(player(page)).toHaveAttribute('data-bar', '0');
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
});

test('scrolls the notation to keep the playing line in view', async ({ page, request }) => {
	await page.setViewportSize({ width: 480, height: 640 });
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await zoomInSheet(page, '150');
	const viewport = page.locator('.viewport');
	const scrollTop = () => viewport.evaluate((element) => element.scrollTop);
	const start = await scrollTop();
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	await page.getByRole('button', { name: '200%' }).click();
	await page.keyboard.press('Escape');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-bar', '4', { timeout: 10_000 });
	await page.keyboard.press('Space');
	await expect.poll(scrollTop).toBeGreaterThan(start + 100);
	// The cursor's bar is inside the visible part of the notation.
	const [bar, view] = await Promise.all([barBox(page), viewport.boundingBox()]);
	expect(bar.y).toBeGreaterThanOrEqual(view!.y - 1);
	expect(bar.y + bar.height).toBeLessThanOrEqual(view!.y + view!.height + 1);
});

/** Ode to Joy played three times over, twice as fast: 24 bars, two to a line on a narrow window. */
const threeTimes = (text: string) =>
	text
		.replace('\\tempo 120', '\\tempo 240')
		.replace(/(?<=\(E4 B3 G3 D3 A2 E2\)\n)(:4.*\n:4.*\n)/, '$1$1$1');

/** Whether the cursor's bar is inside the visible part of the notation. */
async function cursorInView(page: Page) {
	const [bar, view] = await Promise.all([barBox(page), page.locator('.viewport').boundingBox()]);
	return bar.y >= view!.y - 1 && bar.y + bar.height <= view!.y + view!.height + 1;
}

test('a new line scrolls the notation only when it or the next one is out of view', async ({
	page,
	request
}) => {
	await page.setViewportSize({ width: 480, height: 680 });
	const tab = await upload(request, 'ode-to-joy', threeTimes);
	await open(page, tab.id);
	const viewport = page.locator('.viewport');
	const scrollTop = () => viewport.evaluate((element) => element.scrollTop);
	const top = async () => (await barBox(page)).y - (await viewport.boundingBox())!.y;
	expect(await scrollTop()).toBe(0);
	const first = await top();
	await page.keyboard.press('Space');
	// The second and the third line, each with the next one below it.
	for (const bar of [2, 4]) {
		await expect.poll(() => number(page, 'bar'), { timeout: 10_000 }).toBeGreaterThan(bar);
		await expect.poll(top).toBeGreaterThan(first);
		expect(await scrollTop()).toBe(0);
	}
	// A line further down comes to the top, with room for the marks over it.
	await expect.poll(scrollTop, { timeout: 10_000 }).toBeGreaterThan(0);
	await expect.poll(top).toBeLessThan(first + 20);
	await page.keyboard.press('Space');
	expect(await top()).toBeGreaterThan(16);
});

test('scrolling by hand stops the notation following the cursor, until Play', async ({
	page,
	request
}) => {
	await page.setViewportSize({ width: 480, height: 640 });
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await zoomInSheet(page, '150');
	const viewport = page.locator('.viewport');
	const scrollTop = () => viewport.evaluate((element) => element.scrollTop);
	await expect(player(page)).toHaveAttribute('data-follow', 'on');
	// Scrolling while nothing plays changes nothing.
	const box = (await viewport.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.wheel(0, 300);
	await expect.poll(scrollTop).toBeGreaterThan(100);
	await expect(player(page)).toHaveAttribute('data-follow', 'on');

	// Play goes back to the cursor's line; while it plays, the notation stays
	// where the reader puts it.
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(scrollTop).toBe(0);
	await page.mouse.wheel(0, 900);
	await expect(player(page)).toHaveAttribute('data-follow', 'off');
	const put = 900;
	await expect.poll(scrollTop).toBe(put);
	await expect(player(page)).toHaveAttribute('data-bar', '2', { timeout: 10_000 });
	expect(await scrollTop()).toBe(put);

	// Play again follows the cursor, back up to its line.
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-follow', 'on');
	await expect.poll(scrollTop, { timeout: 10_000 }).toBeLessThan(put - 100);
	await page.keyboard.press('Space');
});

test('the notation goes to the cursor on Play, when a key moves it, at the end and on opening', async ({
	page,
	request
}) => {
	await page.setViewportSize({ width: 480, height: 500 });
	const tab = await upload(request, 'ode-to-joy', threeTimes);
	await open(page, tab.id);
	const viewport = page.locator('.viewport');
	const scrollTop = () => viewport.evaluate((element) => element.scrollTop);
	const inView = () => expect.poll(() => cursorInView(page)).toBe(true);
	const scrollAway = async () => {
		await viewport.hover();
		await page.mouse.wheel(0, 3000);
		await expect.poll(scrollTop).toBeGreaterThan(400);
		await expect.poll(() => cursorInView(page)).toBe(false);
	};

	await scrollAway();
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	expect(await number(page, 'bar')).toBe(0);
	await inView();
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');

	for (const key of ['Backspace', 'ArrowRight']) {
		await scrollAway();
		await page.keyboard.press(key);
		await inView();
	}

	// A link to a bar, whose song then plays to its end; bars remembered to loop.
	await open(page, `${tab.id}?bar=24`);
	await inView();
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect(player(page)).toHaveAttribute('data-playback', 'stopped', { timeout: 10_000 });
	await expect(player(page)).toHaveAttribute('data-bar', '0');
	await inView();
	const saved = await request.patch(`/api/tabs/${tab.id}/state`, {
		data: { loop: { start: 20, end: 21 } }
	});
	expect(saved.status()).toBe(200);
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-bar', '20');
	await inView();
});

test('Page Down, End and the scrollbar stop the notation following the cursor too', async ({
	page,
	request
}) => {
	await page.setViewportSize({ width: 480, height: 640 });
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await zoomInSheet(page, '150');
	const viewport = page.locator('.viewport');
	const scrollTop = () => viewport.evaluate((element) => element.scrollTop);
	const restart = async () => {
		await page.keyboard.press('Space');
		await expect(player(page)).toHaveAttribute('data-playback', 'paused');
		await page.keyboard.press('Backspace');
		await expect(player(page)).toHaveAttribute('data-time', '0');
		await page.keyboard.press('Space');
		await expect(player(page)).toHaveAttribute('data-playback', 'playing');
		await expect(player(page)).toHaveAttribute('data-follow', 'on');
	};
	// Keys scroll what was clicked last. Nothing plays yet: nothing to stop.
	await notation(page).click({ position: { x: 60, y: 60 } });
	await page.keyboard.press('PageDown');
	await expect(player(page)).toHaveAttribute('data-follow', 'on');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.keyboard.press('PageDown');
	await expect(player(page)).toHaveAttribute('data-follow', 'off');
	await expect.poll(scrollTop).toBeGreaterThan(100);

	await restart();
	await page.keyboard.press('End');
	await expect(player(page)).toHaveAttribute('data-follow', 'off');

	// Headless Chromium draws no scrollbars: a press on one reaches the page as
	// a press on the viewport itself, never on the notation in it.
	await restart();
	await notation(page).dispatchEvent('pointerdown');
	await expect(player(page)).toHaveAttribute('data-follow', 'on');
	await viewport.dispatchEvent('pointerdown');
	await expect(player(page)).toHaveAttribute('data-follow', 'off');
	await page.keyboard.press('Space');
});

test('keeps the screen awake while the tab plays', async ({ page, request }) => {
	// The browser's wake lock, replaced by one that writes down what it is asked.
	await page.addInitScript(() => {
		const asked: string[] = [];
		(window as unknown as { asked: string[] }).asked = asked;
		Object.defineProperty(navigator, 'wakeLock', {
			configurable: true,
			value: {
				request: (type: string) => {
					asked.push(`request ${type}`);
					return Promise.resolve({
						release: () => {
							asked.push('release');
							return Promise.resolve();
						}
					});
				}
			}
		});
	});
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	const asked = () => page.evaluate(() => (window as unknown as { asked: string[] }).asked);
	expect(await asked()).toEqual([]);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(asked).toEqual(['request screen']);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	await expect.poll(asked).toEqual(['request screen', 'release']);
});

test('media keys play and pause the tab, and the browser is told its title', async ({
	page,
	request
}) => {
	// What the page asks of the browser's media controls, which a test cannot press.
	await page.addInitScript(() => {
		const handlers: Record<string, (() => void) | null> = {};
		(window as unknown as { handlers: typeof handlers }).handlers = handlers;
		const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
		navigator.mediaSession.setActionHandler = (action, handler) => {
			handlers[action] = handler as (() => void) | null;
			set(action, handler);
		};
	});
	const press = (action: 'play' | 'pause') =>
		page.evaluate(
			(name) => (window as unknown as { handlers: Record<string, () => void> }).handlers[name](),
			action
		);
	const session = () =>
		page.evaluate(() => {
			const { metadata, playbackState } = navigator.mediaSession;
			const { handlers } = window as unknown as { handlers: Record<string, unknown> };
			return {
				title: metadata?.title ?? null,
				artist: metadata?.artist ?? null,
				playbackState,
				actions: Object.keys(handlers).filter((action) => handlers[action])
			};
		});
	const tab = await upload(request, 'ode-to-joy');
	const { artist } = (await (await request.get(`/api/tabs/${tab.id}`)).json()) as {
		artist: string;
	};
	await open(page, tab.id);
	expect(await session()).toEqual({
		title: tab.title,
		artist,
		playbackState: 'paused',
		actions: ['play', 'pause']
	});

	await press('play');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(async () => (await session()).playbackState).toBe('playing');
	// Each key says what it wants: play again does not pause.
	await press('play');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(300);
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await press('pause');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	await expect.poll(async () => (await session()).playbackState).toBe('paused');
	await press('pause');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');

	// Another tab takes over; the library has nothing to play.
	const other = await upload(request, 'amazing-grace');
	await page.getByRole('link', { name: 'Library' }).click();
	await expect(page).toHaveURL(/\/$/);
	await expect.poll(session).toEqual({
		title: null,
		artist: null,
		playbackState: 'none',
		actions: []
	});
	await page.goto(`/?q=${encodeURIComponent(other.title)}`);
	await page.getByRole('link', { name: other.title }).click();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect.poll(async () => (await session()).title).toBe(other.title);
});

test('shows a loading state for the sounds and an error for a file that cannot load', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(`**${SOUNDFONT}`, async (route) => {
		await held;
		await route.continue();
	});
	await page.goto(`/tab/${tab.id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(page.getByText(/Loading sounds…/)).toBeVisible();
	release();
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(page.getByText(/Loading sounds…/)).toHaveCount(0);

	await page.route('**/api/tabs/*/file', (route) => route.fulfill({ status: 500, body: 'broken' }));
	await page.reload();
	await expect(player(page)).toHaveAttribute('data-status', 'error');
	await expect(page.getByRole('alert')).toContainText('The tab file could not be loaded');
	// No sounds are on their way then: the dock does not say they load, on a phone neither.
	await expect(page.getByText(/Loading sounds…/)).toHaveCount(0);
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(page.locator('.player.compact')).toBeVisible();
	await expect(page.getByText(/Loading sounds…/)).toHaveCount(0);
	await expect(page.locator('.readout')).toHaveCount(0);
	// The narrower notation is drawn anew, a moment after the resize: the error stays.
	await expect
		.poll(() => page.locator('.alphatab').evaluate((element) => element.clientWidth))
		.toBeLessThanOrEqual(390);
	await expect(player(page)).toHaveAttribute('data-status', 'error');
	await expect(page.getByRole('alert')).toContainText('The tab file could not be loaded');
});

/** The pack that holds the piano of the Frère Jacques fixture. */
test('Play while the sounds load starts the tab once they are ready', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(`**${SOUNDFONT}`, async (route) => {
		await held;
		await route.continue();
	});
	await page.goto(`/tab/${tab.id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'loading');
	const play = page.getByRole('button', { name: 'Play', exact: true });
	const pause = page.getByRole('button', { name: 'Pause', exact: true });
	// Asked for by key or button, and taken back the same way.
	await page.keyboard.press('Space');
	await expect(pause).toBeEnabled();
	await pause.click();
	await play.click();
	await expect(pause).toBeEnabled();
	await expect(player(page)).toHaveAttribute('data-playback', 'stopped');
	// What the dock says from here on.
	await page.locator('.dock').evaluate((dock) => {
		const said: string[] = [];
		(window as unknown as { said: string[] }).said = said;
		new MutationObserver(() => {
			const text = dock.querySelector('.audio')?.textContent?.trim() ?? '';
			if (text !== said.at(-1)) said.push(text);
		}).observe(dock, { subtree: true, childList: true, characterData: true });
	});
	release();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing', { timeout: 15_000 });
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(500);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	// Downloaded, the sounds are still made ready for a while: it does not look stuck.
	const said = await page.evaluate(() => (window as unknown as { said: string[] }).said);
	expect(said.slice(-2)).toEqual(['Preparing sounds…', '']);
	expect(said).not.toContain('Loading sounds… 100%');
});

test('a double-click while the sounds load plays from there once they are ready', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(`**${SOUNDFONT}`, async (route) => {
		await held;
		await route.continue();
	});
	await page.goto(`/tab/${tab.id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'loading');
	const first = await barBox(page);
	const pause = page.getByRole('button', { name: 'Pause', exact: true });
	// A second one does not take it back, as a second press of Play does.
	for (let times = 0; times < 2; times++) {
		await page.mouse.dblclick(first.x + first.width * 2.2, first.y + first.height / 2);
		await expect(player(page)).toHaveAttribute('data-bar', '2');
		await expect(pause).toBeEnabled();
	}
	await expect(player(page)).toHaveAttribute('data-playback', 'stopped');
	release();
	expect(await playedFrom(page, () => expect(pause).toBeEnabled(), 'data-bar')).toBe(2);
	await pause.click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
});

test('fetches sounds that could not be loaded again: on Try again, and when the connection is back', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'frere-jacques');
	let down = true;
	for (const file of [SOUNDFONT, KEYS]) {
		await page.route(`**${file}`, (route) => (down ? route.abort() : route.continue()));
	}
	await page.goto(`/tab/${tab.id}`);
	const problem = page.getByRole('alert').filter({ hasText: 'The sounds could not be loaded' });
	// The song has a length once the synthesizer has started, and with it the
	// sounds were asked for one more time: nothing asks by itself after that.
	await expect(player(page)).toHaveAttribute('data-end-time', /^[1-9]/);
	await expect(problem).toBeVisible();
	await expect(player(page)).toHaveAttribute('data-audio', 'error');
	await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeDisabled();
	// Still down: it says so again.
	const again = page.waitForRequest(`**${SOUNDFONT}`);
	await problem.getByRole('button', { name: 'Try again' }).click();
	await again;
	await expect(problem).toBeVisible();
	down = false;
	await problem.getByRole('button', { name: 'Try again' }).click();
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(problem).toHaveCount(0);

	down = true;
	await page.reload();
	await expect(player(page)).toHaveAttribute('data-end-time', /^[1-9]/);
	await expect(problem).toBeVisible();
	down = false;
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(problem).toHaveCount(0);
	await page.keyboard.press('Space');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(300);
	await page.keyboard.press('Space');
});

test('leaving a tab before its file arrives stops fetching it', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	const file = `/api/tabs/${tab.id}/file`;
	await page.goto('/');
	// The file never arrives.
	await page.route(`**${file}`, () => {});
	const asked = page.waitForRequest(`**${file}`);
	await page.getByRole('link', { name: tab.title }).click();
	await asked;
	const dropped = page.waitForEvent('requestfailed', (failed) => failed.url().endsWith(file));
	await page.goBack();
	await dropped;
});

/** The files of Tabster's sounds the page asks for from now on, by path. */
function soundRequests(page: Page): string[] {
	const paths: string[] = [];
	page.on('request', (request) => {
		const path = new URL(request.url()).pathname;
		if (path.startsWith('/sounds/')) paths.push(path);
	});
	return paths;
}

test('fetches a pack of sounds only for a tab that plays its instruments, on a plain-http host too', async ({
	page,
	request,
	baseURL
}) => {
	const guitars = await upload(request, 'ode-to-joy');
	const piano = await upload(request, 'frere-jacques');
	const asked = soundRequests(page);
	await open(page, guitars.id);
	expect([...asked].sort()).toEqual([CLICKS, SOUNDFONT].sort());

	for (const origin of ['', `http://tabster.test:${new URL(baseURL!).port}`]) {
		asked.length = 0;
		await open(page, piano.id, origin);
		expect([...asked].sort()).toEqual([CLICKS, KEYS, SOUNDFONT].sort());
		await page.getByRole('button', { name: 'Play', exact: true }).click();
		await expect(player(page)).toHaveAttribute('data-playback', 'playing');
		await expect.poll(() => number(page, 'time')).toBeGreaterThan(500);
		await page.getByRole('button', { name: 'Pause', exact: true }).click();
		await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	}
});

test('waits for every file of a tab’s sounds, whichever arrives first', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'frere-jacques');
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(`**${SOUNDFONT}`, async (route) => {
		await held;
		await route.continue();
	});
	const pack = page.waitForResponse((response) => new URL(response.url()).pathname === KEYS);
	await page.goto(`/tab/${tab.id}`);
	await (await pack).finished();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	// The pack is here, the file every song loads is not: nothing to play yet.
	await expect(page.getByText(/Loading sounds…/)).toBeVisible();
	await expect(player(page)).toHaveAttribute('data-audio', 'loading');
	release();
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(500);
});

test('a WAV download holds the sounds of a pack', async ({ page, request }) => {
	const tab = await upload(request, 'frere-jacques');
	await open(page, tab.id);
	await openDownloads(page);
	const { bytes } = await downloaded(page, 'WAV audio (.wav)');
	expect(bytes.subarray(0, 4).toString('latin1')).toBe('RIFF');
	// The first second, where the piano plays alone: 16-bit stereo at 44.1 kHz.
	const samples = new Int16Array(bytes.buffer, bytes.byteOffset + 44, 2 * 44_100);
	expect(samples.some((sample) => Math.abs(sample) > 100)).toBe(true);
});

test('a track named after an instrument no file can name plays as it: in a WAV and on a share link', async ({
	page,
	request,
	browser
}) => {
	const plain = await upload(request, 'frere-jacques');
	await open(page, plain.id);
	await expect(player(page)).toHaveAttribute('data-track-sounds', 'own own');
	await openDownloads(page);
	const written = (await downloaded(page, 'WAV audio (.wav)')).bytes;

	const tab = await upload(request, 'frere-jacques', (text) =>
		text.replace('\\track "Guitar"', '\\track "12-string"')
	);
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-track-sounds', 'own twelve');
	await openDownloads(page);
	const paired = (await downloaded(page, 'WAV audio (.wav)')).bytes;
	expect(paired.subarray(0, 4).toString('latin1')).toBe('RIFF');
	expect(paired.equals(written)).toBe(false);

	const share = await request.post(`/api/tabs/${tab.id}/share`);
	expect(share.status()).toBe(201);
	const { token } = (await share.json()) as { token: string };
	const visitor = await browser.newContext();
	const shared = await visitor.newPage();
	await shared.goto(`/s/${token}`);
	await expect(shared.locator('.player')).toHaveAttribute('data-status', 'ready');
	await expect(shared.locator('.player')).toHaveAttribute('data-track-sounds', 'own twelve');
	await visitor.close();
});

test('the track button and its list name each track’s instrument', async ({ page, request }) => {
	const text = `\\title "Instruments ${unique()}"
\\tempo 100
\\track "Lead" { instrument overdrivenguitar }
\\staff { tabs }
\\tuning (D4 A3 F3 C3 G2 D2)
0.1 |
\\track "Steel" { instrument acousticguitarsteel }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
\\capo 2
0.1 |
\\track "Uke" { instrument acousticguitarnylon }
\\staff { tabs }
\\tuning (A4 E4 C4 G4)
0.1 |
\\track "Drums (brushes)" { instrument percussion }
\\staff { score }
\\articulation defaults
KickHit |
\\track "Vocals" { instrument altosax }
\\staff { score }
C4 |
\\track "Clean" { instrument overdrivenguitar }
\\staff { tabs }
0.1 {instrument electricguitarclean} |
\\track "Loud uke" { instrument acousticguitarnylon }
\\staff { tabs }
\\tuning (A4 E4 C4 G4)
0.1 {instrument distortionguitar} |`;
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'band.alphatex', mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	await open(page, ((await response.json()) as { id: number }).id);
	// "Loud uke" starts on a distortion guitar: it plays as one, as its label says.
	await expect(player(page)).toHaveAttribute(
		'data-track-sounds',
		'own own ukulele brush own own own'
	);

	const button = page.getByRole('button', { name: /^Track:/ });
	await expect(button).toHaveText(/Lead\s*Overdriven Guitar\s*$/);
	await button.click();
	const tracks = page.getByRole('dialog', { name: 'Tracks' });
	await expect(tracks.getByRole('listitem')).toHaveText([
		/^\s*Lead\s*Overdriven Guitar\s*$/,
		/^\s*Steel\s*Acoustic Guitar \(steel\), capo 2\s*$/,
		/^\s*Uke\s*Ukulele\s*$/,
		/^\s*Drums \(brushes\)\s*Brush kit\s*$/,
		/^\s*Vocals\s*Vocals\s*$/,
		// The sound they switch to on their first beat, not the one they name.
		/^\s*Clean\s*Electric Guitar \(clean\)\s*$/,
		/^\s*Loud uke\s*Distortion Guitar\s*$/
	]);
	// Every sound is as the file and its names say: nothing to choose here but the track.
	await expect(tracks.getByRole('combobox')).toHaveCount(0);
	await redraw(page, () => tracks.getByRole('button', { name: /^Uke/ }).click());
	await expect(button).toHaveText(/Uke\s*Ukulele\s*$/);
	await button.click();
	await redraw(page, () => tracks.getByRole('button', { name: /^Clean/ }).click());
	await expect(button).toHaveText(/Clean\s*Electric Guitar \(clean\)\s*$/);
});

test('a nylon guitar tuned as a ukulele plays as one', async ({ page, request }) => {
	const text = `\\title "Open strings ${unique()}"
\\tempo 100
\\track "Track 1" { instrument acousticguitarnylon }
\\staff { tabs }
\\tuning (A4 E4 C4 G4)
:4 0.4 0.3 0.2 0.1 | (0.4 0.3 0.2 3.1).1 |`;
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'uke.alphatex', mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	const { id } = (await response.json()) as { id: number };
	await open(page, id);
	await expect(player(page)).toHaveAttribute('data-track-sounds', 'ukulele');
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(300);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
});

test('a drum track named after a kit plays it, from a file fetched for it', async ({
	page,
	request
}) => {
	const drums = (track: string) => `\\title "Kit ${unique()}"
\\tempo 120
\\track "${track}" { instrument percussion }
\\staff { score }
\\clef neutral
\\articulation defaults
:8 (KickHit HiHatClosed) HiHatClosed (SnareHit HiHatClosed) HiHatClosed (KickHit HiHatClosed) HiHatClosed (SnareHit HiHatClosed) HiHatClosed |
:4 (KickHit CrashMediumHit) RideMiddle HighTomHit LowTomHit |`;
	const uploaded = async (track: string) => {
		const response = await request.post('/api/tabs', {
			multipart: {
				file: { name: 'kit.alphatex', mimeType: 'text/plain', buffer: Buffer.from(drums(track)) }
			}
		});
		expect(response.status()).toBe(201);
		return ((await response.json()) as { id: number }).id;
	};
	const brush = PACKS.find((pack) => pack.kits?.includes(KITS.brush))!.file;
	const jazz = PACKS.find((pack) => pack.kits?.includes(KITS.jazz))!.file;

	const id = await uploaded('Drums');
	const asked = soundRequests(page);
	await open(page, id);
	await expect(player(page)).toHaveAttribute('data-track-sounds', 'own');
	expect([...asked].sort()).toEqual([CLICKS, SOUNDFONT].sort());
	await openDownloads(page);
	const standard = (await downloaded(page, 'WAV audio (.wav)')).bytes;
	await page.keyboard.press('Escape');

	asked.length = 0;
	await open(page, await uploaded('Drums (brushes)'));
	await expect(player(page)).toHaveAttribute('data-track-sounds', 'brush');
	expect([...asked].sort()).toEqual([brush, CLICKS, SOUNDFONT].sort());
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(500);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await openDownloads(page);
	const brushed = (await downloaded(page, 'WAV audio (.wav)')).bytes;
	expect(brushed.subarray(0, 4).toString('latin1')).toBe('RIFF');
	expect(brushed.equals(standard)).toBe(false);

	asked.length = 0;
	await open(page, await uploaded('Drums (jazz kit)'));
	await expect(player(page)).toHaveAttribute('data-track-sounds', 'jazz');
	expect([...asked].sort()).toEqual([CLICKS, jazz, SOUNDFONT].sort());
});

test('changes the playback speed', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-end-time', '16000');

	await page.getByRole('button', { name: 'Speed 100%' }).click();
	const dialog = page.getByRole('dialog', { name: 'Playback speed' });
	await dialog.getByRole('button', { name: '50%', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-speed', '50');
	// The synthesizer plays the song in twice the time.
	await expect(player(page)).toHaveAttribute('data-end-time', '32000');
	await expect(dialog.getByRole('slider', { name: 'Speed' })).toHaveValue('50');
	// The tab is written at 120: half of it is what plays.
	await expect(player(page)).toHaveAttribute('data-tempo', '120');
	const tempo = dialog.getByRole('spinbutton', { name: 'Tempo (BPM)' });
	await expect(tempo).toHaveValue('60');

	// The preset speeds, one for each of the slider's steps, stand six in a row between its edges.
	const slider = (await dialog.getByRole('slider', { name: 'Speed' }).boundingBox())!;
	const boxes = await dialog
		.getByRole('group', { name: 'Preset speeds' })
		.getByRole('button')
		.evaluateAll((buttons) =>
			buttons.map((button) => {
				const { left, right, top } = button.getBoundingClientRect();
				return { left, right, top };
			})
		);
	expect(boxes[0].left).toBeCloseTo(slider.x, 0);
	expect(boxes[5].right).toBeCloseTo(slider.x + slider.width, 0);
	expect(boxes.map(({ top }) => boxes.filter((box) => box.top === top).length)).toEqual([
		6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 5, 5, 5, 5, 5
	]);

	await dialog.getByRole('slider', { name: 'Speed' }).fill('200');
	await expect(player(page)).toHaveAttribute('data-speed', '200');
	await expect(player(page)).toHaveAttribute('data-end-time', '8000');
	await expect(tempo).toHaveValue('240');
});

test('the speed slider moves in steps, from any speed', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	const dialog = page.getByRole('dialog', { name: 'Playback speed' });
	const slider = dialog.getByRole('slider', { name: 'Speed' });
	await expect(slider).toBeFocused();
	for (const [key, speed] of [
		['ArrowLeft', '92'],
		['ArrowDown', '83'],
		['ArrowRight', '92'],
		['ArrowUp', '100'],
		['ArrowRight', '125'],
		['Home', '15'],
		['ArrowRight', '18'],
		['End', '200']
	]) {
		await page.keyboard.press(key);
		await expect(player(page)).toHaveAttribute('data-speed', speed);
		await expect(slider).toHaveValue(speed);
	}

	// Dragged past a step and not as far as the next, the knob stays at the step.
	for (const wish of ['60', '61']) {
		await slider.fill(wish);
		await expect(player(page)).toHaveAttribute('data-speed', '58');
		await expect(slider).toHaveValue('58');
	}

	// From a speed between two steps, the next one.
	await dialog.getByRole('button', { name: '1% faster' }).click();
	await expect(slider).toHaveValue('59');
	await slider.press('ArrowLeft');
	await expect(player(page)).toHaveAttribute('data-speed', '58');
});

test('sets the speed by the percent, by the tempo and down to 15%', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	const dialog = page.getByRole('dialog', { name: 'Playback speed' });
	const tempo = dialog.getByRole('spinbutton', { name: 'Tempo (BPM)' });
	await expect(tempo).toHaveValue('120');

	await dialog.getByRole('button', { name: '1% slower' }).click();
	await expect(player(page)).toHaveAttribute('data-speed', '99');
	await dialog.getByRole('button', { name: '1% faster' }).click();
	await dialog.getByRole('button', { name: '1% faster' }).click();
	await expect(player(page)).toHaveAttribute('data-speed', '101');

	// 92 of the 120 written is 76.7%, played at the nearest whole percent.
	await tempo.fill('92');
	await tempo.press('Enter');
	await expect(player(page)).toHaveAttribute('data-speed', '77');
	await expect(tempo).toHaveValue('92');
	await expect(dialog.getByRole('slider', { name: 'Speed' })).toHaveValue('77');

	// Slower than the slowest speed is the slowest, and the field says so each time.
	for (const wish of ['10', '3']) {
		await tempo.fill(wish);
		await tempo.press('Enter');
		await expect(player(page)).toHaveAttribute('data-speed', '15');
		await expect(tempo).toHaveValue('18');
	}
	await expect(dialog.getByRole('button', { name: '1% slower' })).toBeDisabled();
	await expect(player(page)).toHaveAttribute('data-end-time', '106667');
	await page.keyboard.press('Escape');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(300);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	expect(await (await request.get(`/api/tabs/${tab.id}/state`)).json()).toMatchObject({
		speed: 15
	});
});

test('leaves the tempo field alone while it is typed in, whatever the song’s tempo does', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy', (text) =>
		text.replace('3.1 | 3.1', '3.1 | \\tempo 90 3.1')
	);
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	const dialog = page.getByRole('dialog', { name: 'Playback speed' });
	const tempo = dialog.getByRole('spinbutton', { name: 'Tempo (BPM)' });
	await expect(tempo).toHaveValue('120');
	// The slider has the focus, and leaves Space to the player.
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await tempo.press('ControlOrMeta+a');
	await tempo.press('1');
	await expect(player(page)).toHaveAttribute('data-tempo', '90');
	await expect(tempo).toHaveValue('1');
	await page.keyboard.type('35');
	await page.keyboard.press('Enter');
	await expect(player(page)).toHaveAttribute('data-speed', '150');
	await expect(tempo).toHaveValue('135');

	// Left alone, it follows the song again.
	await page.keyboard.press('Escape');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	await page.keyboard.press('Backspace');
	await expect(player(page)).toHaveAttribute('data-tempo', '120');
	await page.keyboard.press('s');
	await expect(tempo).toHaveValue('180');
	// Also when the tempo changed while it had the focus.
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await tempo.focus();
	await expect(player(page)).toHaveAttribute('data-tempo', '90');
	await expect(tempo).toHaveValue('180');
	await dialog.getByRole('slider', { name: 'Speed' }).focus();
	await expect(tempo).toHaveValue('135');
	await page.keyboard.press('Space');
});

test('speeds up while looping: a step after so many repeats, up to the target', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	const dialog = page.getByRole('dialog', { name: 'Playback speed' });
	const trainer = dialog.getByRole('checkbox', { name: 'Speed up while looping' });
	const field = (name: string) => dialog.getByRole('spinbutton', { name });
	// Without bars to repeat there is nothing to train on.
	await expect(trainer).toBeDisabled();
	await expect(dialog.getByText('Select the bars to repeat')).toBeVisible();
	await page.keyboard.press('Escape');
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '1-1');
	await expect(player(page)).toHaveAttribute('data-loop', 'on');

	await page.keyboard.press('s');
	for (const [name, value] of [
		['Start %', '150'],
		['Target %', '190'],
		['Step %', '25'],
		['Repeats', '2']
	]) {
		await field(name).fill(value);
		await field(name).press('Enter');
	}
	await expect(player(page)).toHaveAttribute('data-trainer', 'off');
	await trainer.check();
	await expect(player(page)).toHaveAttribute('data-trainer', '150:0');
	await expect(player(page)).toHaveAttribute('data-speed', '150');
	await page.keyboard.press('Escape');

	// Every speed and repeat it went through, as "speed:repeats done at it".
	await player(page).evaluate((element) => {
		const seen: string[] = [];
		(window as unknown as { seen: string[] }).seen = seen;
		new MutationObserver(() =>
			seen.push(`${element.getAttribute('data-trainer')} at ${element.getAttribute('data-speed')}`)
		).observe(element, { attributes: true, attributeFilter: ['data-trainer'] });
	});
	const seen = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-trainer', '190:0', { timeout: 20_000 });
	expect(await seen()).toEqual(['150:1 at 150', '175:0 at 175', '175:1 at 175', '190:0 at 190']);
	// It goes on there: the loop comes round, the speed stays.
	const passes = () =>
		player(page).evaluate(
			(element) =>
				new Promise<string>((resolve) => {
					let last = Number(element.getAttribute('data-time'));
					const observer = new MutationObserver(() => {
						const time = Number(element.getAttribute('data-time'));
						if (time < last - 200) {
							observer.disconnect();
							resolve(element.getAttribute('data-trainer') ?? '');
						}
						last = time;
					});
					observer.observe(element, { attributes: true, attributeFilter: ['data-time'] });
				})
		);
	expect(await passes()).toBe('190:0');
	expect(await passes()).toBe('190:0');
	await expect(player(page)).toHaveAttribute('data-speed', '190');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.keyboard.press('Space');

	// A speed chosen by hand, no loop and no bars each end it; the speed stays.
	await page.keyboard.press('s');
	await dialog.getByRole('button', { name: '50%', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-trainer', 'off');
	await expect(trainer).not.toBeChecked();
	await trainer.check();
	await expect(player(page)).toHaveAttribute('data-trainer', '150:0');
	await page.keyboard.press('Escape');
	await page.keyboard.press('l');
	await expect(player(page)).toHaveAttribute('data-loop', 'off');
	await expect(player(page)).toHaveAttribute('data-trainer', 'off');
	await expect(player(page)).toHaveAttribute('data-speed', '150');
	await page.keyboard.press('l');
	await page.keyboard.press('s');
	await trainer.check();
	await expect(player(page)).toHaveAttribute('data-trainer', '150:0');
	await page.keyboard.press('Escape');
	await page.keyboard.press('Escape');
	await expect(player(page)).toHaveAttribute('data-selection', '');
	await expect(player(page)).toHaveAttribute('data-trainer', 'off');

	// The numbers are remembered, that it was on is not.
	await page.keyboard.press('Shift+ArrowRight');
	await page.keyboard.press('s');
	await trainer.check();
	await expect(player(page)).toHaveAttribute('data-trainer', '150:0');
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-trainer', 'off');
	await page.keyboard.press('s');
	await expect(trainer).not.toBeChecked();
	await expect(field('Start %')).toHaveValue('150');
	await expect(field('Target %')).toHaveValue('190');
	await expect(field('Step %')).toHaveValue('25');
	await expect(field('Repeats')).toHaveValue('2');
});

test('a new speed or place during the count-in is counted in anew, then the song plays', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	const preferences = { countIn: true, trainer: { start: 60, target: 100, step: 5, every: 1 } };
	expect((await request.patch('/api/preferences/player', { data: preferences })).ok()).toBe(true);
	await open(page, tab.id);
	const plays = async () => {
		await expect.poll(() => number(page, 'time'), { timeout: 10_000 }).toBeGreaterThan(200);
		await expect(player(page)).toHaveAttribute('data-bar', '0');
		await page.getByRole('button', { name: 'Pause', exact: true }).click();
		await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	};
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '1-1');
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	const dialog = page.getByRole('dialog', { name: 'Playback speed' });

	// The slider has the focus, and leaves Space to the player.
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await dialog.getByRole('button', { name: '1% slower' }).click();
	await expect(player(page)).toHaveAttribute('data-speed', '99');
	expect(await number(page, 'time')).toBe(0);
	await plays();

	await page.keyboard.press('Backspace');
	await expect(player(page)).toHaveAttribute('data-time', '0');
	await page.keyboard.press('s');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await dialog.getByRole('checkbox', { name: 'Speed up while looping' }).check();
	await expect(player(page)).toHaveAttribute('data-trainer', '60:0');
	expect(await number(page, 'time')).toBe(0);
	await plays();

	// Backspace while it counts in for bar 3.
	await page.goto(`/tab/${tab.id}?bar=3`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.keyboard.press('Backspace');
	await expect(player(page)).toHaveAttribute('data-time', '0');
	await plays();
});

test('a click moves the cursor, a double-click plays from there, a drag loops bars', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	const first = await barBox(page);
	const middle = first.y + first.height / 2;

	// A click in the third bar moves the cursor there.
	await page.mouse.click(first.x + first.width * 2.5, middle);
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	expect(await number(page, 'time')).toBeGreaterThanOrEqual(4000);
	await expect(player(page)).toHaveAttribute('data-playback', 'stopped');

	// A double-click in the second bar plays from there.
	await page.mouse.dblclick(first.x + first.width * 1.5, middle);
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	expect(await number(page, 'bar')).toBeGreaterThanOrEqual(1);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');

	// A drag from the first bar into the second selects both and loops them.
	await page.mouse.move(first.x + first.width * 0.3, middle);
	await page.mouse.down();
	await page.mouse.move(first.x + first.width * 0.9, middle, { steps: 4 });
	await page.mouse.move(first.x + first.width * 1.5, middle, { steps: 4 });
	await page.mouse.up();
	await expect(player(page)).toHaveAttribute('data-selection', '1-2');
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await expect(page.getByRole('button', { name: 'Loop' })).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.selection > div')).not.toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-time', '0');

	// At double speed the two bars take two seconds; playback wraps to the first.
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	await page.getByRole('button', { name: '200%' }).click();
	// Escape closes the panel only: the bars stay selected.
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'Playback speed' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Speed 200%' })).toBeFocused();
	await expect(player(page)).toHaveAttribute('data-selection', '1-2');
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-bar', '1');
	await expect(player(page)).toHaveAttribute('data-bar', '0');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect(player(page)).toHaveAttribute('data-bar', '1');
	await page.getByRole('button', { name: 'Pause', exact: true }).click();

	// The button that drops the selection goes with it: the focus moves to Loop.
	await page.getByRole('button', { name: 'Clear the selection' }).press('Enter');
	await expect(player(page)).toHaveAttribute('data-selection', '');
	await expect(page.getByRole('button', { name: 'Loop' })).toBeFocused();
	await page.mouse.move(first.x + first.width * 0.3, middle);
	await page.mouse.down();
	await page.mouse.move(first.x + first.width * 1.5, middle, { steps: 4 });
	await page.mouse.up();
	await expect(player(page)).toHaveAttribute('data-selection', '1-2');

	// A click outside the selection drops it.
	await page.mouse.click(first.x + first.width * 3.5, middle);
	await expect(player(page)).toHaveAttribute('data-selection', '');
	await expect(page.locator('.selection > div')).toHaveCount(0);
});

test('the Sections menu jumps to a section and loops one', async ({ page, request }) => {
	await page.setViewportSize({ width: 1280, height: 560 });
	const plain = await upload(request, 'ode-to-joy');
	await open(page, plain.id);
	await expect(page.getByRole('button', { name: 'Sections' })).toHaveCount(0);

	const tab = await upload(request, 'saints');
	await open(page, tab.id);
	const view = await viewMenu(page);
	await redraw(page, () => view.getByLabel('Zoom').selectOption('200'));
	await page.keyboard.press('Escape');
	const button = page.getByRole('button', { name: 'Sections' });
	const menu = page.getByRole('dialog', { name: 'Sections' });
	await button.click();
	await expect(menu.getByRole('listitem')).toHaveText([
		/Verse\s*Bar 1/,
		/Break\s*Bar 3/,
		/Verse\s*Bar 5/
	]);

	// Its first bar is under the cursor, and in view.
	await menu
		.getByRole('button', { name: /^Verse/ })
		.last()
		.click();
	await expect(menu).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-bar', '4');
	await expect(player(page)).toHaveAttribute('data-selection', '');
	const inView = async () => {
		const [bar, view] = [await barBox(page), (await page.locator('.viewport').boundingBox())!];
		return bar.y >= view.y - 1 && bar.y < view.y + view.height;
	};
	await expect.poll(inView).toBe(true);

	// Looping one selects its bars, up to the next section.
	await button.click();
	await menu.getByRole('button', { name: 'Loop Break' }).click();
	await expect(player(page)).toHaveAttribute('data-selection', '3-4');
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	await expect.poll(inView).toBe(true);
	// The same bars again turn a loop switched off back on.
	await page.keyboard.press('l');
	await expect(player(page)).toHaveAttribute('data-loop', 'off');
	await button.click();
	await menu.getByRole('button', { name: 'Loop Break' }).click();
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await expect(player(page)).toHaveAttribute('data-selection', '3-4');

	// A section outside the selected bars drops them, as a click there does.
	await button.click();
	await menu
		.getByRole('button', { name: /^Verse/ })
		.first()
		.click();
	await expect(player(page)).toHaveAttribute('data-bar', '0');
	await expect(player(page)).toHaveAttribute('data-selection', '');
	// The last one runs to the song's end.
	await button.click();
	await menu.getByRole('button', { name: 'Loop Verse' }).last().click();
	await expect(player(page)).toHaveAttribute('data-selection', '5-8');
	await expect(player(page)).toHaveAttribute('data-bar', '4');
});

test('Solo and Mute in the dock are the shown track’s, as in the mixer', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	const mixer = page.getByRole('dialog', { name: 'Mixer' });
	for (const action of ['Solo', 'Mute']) {
		const button = page.locator('.dock').getByRole('button', { name: action, exact: true });
		await expect(button).toHaveAttribute('aria-pressed', 'false');
		await button.click();
		await expect(button).toHaveAttribute('aria-pressed', 'true');

		await page.getByRole('button', { name: 'Mixer' }).click();
		const inMixer = mixer.getByRole('button', { name: `${action} Lead Guitar` });
		await expect(inMixer).toHaveAttribute('aria-pressed', 'true');
		await inMixer.click();
		await expect(button).toHaveAttribute('aria-pressed', 'false');
		await mixer.getByRole('button', { name: `${action} Bass` }).click();
		await expect(button).toHaveAttribute('aria-pressed', 'false');
		await page.keyboard.press('Escape');
	}

	// Another track shown: its own state.
	await page.getByRole('button', { name: 'Track: Lead Guitar' }).click();
	await page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name: /Bass/ }).click();
	for (const action of ['Solo', 'Mute']) {
		await expect(
			page.locator('.dock').getByRole('button', { name: action, exact: true })
		).toHaveAttribute('aria-pressed', 'true');
	}
});

test('showing another track clears the solo of the others, not their mute', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	const mixer = page.getByRole('dialog', { name: 'Mixer' });
	const inMixer = (name: string) => mixer.getByRole('button', { name, exact: true });
	const solo = page.locator('.dock').getByRole('button', { name: 'Solo', exact: true });
	await solo.click();
	await page.getByRole('button', { name: 'Mixer' }).click();
	await inMixer('Solo Drums').click();
	await inMixer('Mute Drums').click();
	await page.keyboard.press('Escape');

	await page.getByRole('button', { name: 'Track: Lead Guitar' }).click();
	await page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name: /Bass/ }).click();
	await expect(solo).toHaveAttribute('aria-pressed', 'false');
	await solo.click();

	await page.getByRole('button', { name: 'Mixer' }).click();
	await expect(inMixer('Solo Bass')).toHaveAttribute('aria-pressed', 'true');
	await expect(inMixer('Solo Lead Guitar')).toHaveAttribute('aria-pressed', 'false');
	await expect(inMixer('Solo Drums')).toHaveAttribute('aria-pressed', 'false');
	await expect(inMixer('Mute Drums')).toHaveAttribute('aria-pressed', 'true');
});

test('the mixer mutes and solos tracks and sets volumes', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Mixer' }).click();
	const mixer = page.getByRole('dialog', { name: 'Mixer' });
	await expect(mixer.getByRole('row')).toHaveCount(3);

	const mute = mixer.getByRole('button', { name: 'Mute Bass' });
	await mute.click();
	await expect(mute).toHaveAttribute('aria-pressed', 'true');
	const solo = mixer.getByRole('button', { name: 'Solo Drums' });
	await solo.click();
	await expect(solo).toHaveAttribute('aria-pressed', 'true');
	await expect(mixer.getByRole('row', { name: /Lead Guitar/ })).toHaveClass(/silent/);
	await expect(mixer.getByRole('row', { name: /Drums/ })).not.toHaveClass(/silent/);

	await mixer.getByRole('slider', { name: 'Volume: Bass' }).fill('40');
	await expect(mixer.getByRole('slider', { name: 'Volume: Bass' })).toHaveValue('40');
	await mixer.getByRole('slider', { name: 'Master volume' }).fill('60');

	// Playback still runs with the mix applied.
	await page.keyboard.press('Escape');
	await expect(mixer).toBeHidden();
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(300);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
});

test('two drum tracks have a mixer channel each', async ({ page, request }) => {
	// What the page tells the synthesizer's worker of its channels.
	await page.addInitScript(() => {
		const told: string[] = [];
		(window as unknown as { told: string[] }).told = told;
		// eslint-disable-next-line @typescript-eslint/unbound-method -- called on its worker below
		const post = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
		Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
			const message = args[0] as { cmd?: string; channel?: number } | undefined;
			const setting = /setChannel(Mute|Solo|Volume)$/.exec(message?.cmd ?? '')?.[1];
			if (setting) told.push(`${setting} ${message?.channel}`);
			post.apply(this, args);
		};
	});
	const drums = (name: string, hit: string) => `\\track "${name}" { instrument percussion }
\\staff { score }
\\clef neutral
\\articulation defaults
:4 ${hit} ${hit} ${hit} ${hit} |
`;
	const response = await request.post('/api/tabs', {
		multipart: {
			file: {
				name: 'two-kits.alphatex',
				mimeType: 'text/plain',
				buffer: Buffer.from(
					`\\title "Two kits ${unique()}"\n\\tempo 120\n${drums('Drums', 'KickHit')}${drums('Percussion', 'HiHatClosed')}`
				)
			}
		}
	});
	expect(response.status()).toBe(201);
	await open(page, ((await response.json()) as { id: number }).id);
	await page.getByRole('button', { name: 'Mixer' }).click();
	const mixer = page.getByRole('dialog', { name: 'Mixer' });
	/** What the synthesizer is told by one control. */
	const told = async (work: () => Promise<unknown>) => {
		await page.evaluate(() => void ((window as unknown as { told: string[] }).told.length = 0));
		await work();
		return page.evaluate(() => [...(window as unknown as { told: string[] }).told]);
	};
	const channels: string[] = [];
	for (const name of ['Drums', 'Percussion']) {
		const [mute, solo, volume] = [
			await told(() => mixer.getByRole('button', { name: `Mute ${name}` }).click()),
			await told(() => mixer.getByRole('button', { name: `Solo ${name}` }).click()),
			await told(() => mixer.getByRole('slider', { name: `Volume: ${name}` }).fill('40'))
		];
		const channel = mute[0].split(' ')[1];
		expect([mute, solo, volume]).toEqual([
			[`Mute ${channel}`],
			[`Solo ${channel}`],
			[`Volume ${channel}`]
		]);
		channels.push(channel);
	}
	expect(channels[0]).not.toBe(channels[1]);
});

test('shifts the pitch and remembers it', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Pitch 0' }).click();
	const shift = page.getByLabel('Pitch shift');
	await expect(shift).toHaveText('0');
	await page.getByRole('button', { name: 'Pitch up' }).click();
	await page.getByRole('button', { name: 'Pitch up' }).click();
	await expect(shift).toHaveText('+2');
	await page.getByRole('button', { name: 'Pitch down' }).click();
	await page.getByRole('button', { name: 'Pitch down' }).click();
	await page.getByRole('button', { name: 'Pitch down' }).click();
	await expect(shift).toHaveText('−1');
	await expect(player(page)).toHaveAttribute('data-pitch', '-1');
	await page.keyboard.press('Escape');
	await expect(page.getByRole('button', { name: 'Pitch −1' })).toBeVisible();

	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(300);
	await page.keyboard.press('Space');

	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	const state = await request.get(`/api/tabs/${tab.id}/state`);
	expect(await state.json()).toMatchObject({ pitch: -1 });
});

test('the pitch button stands over the tuning letters at the start of the first line', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'saints');
	await open(page, tab.id);
	const button = page.locator('.viewport').getByRole('button', { name: /^Pitch [+−\d]/ });
	const box = async (what: Locator) => (await what.boundingBox())!;
	const middle = (at: { y: number; height: number }) => at.y + at.height / 2;
	const letters = notation(page).locator('text', { hasText: /^[A-G]$/ });
	const first = async (text: RegExp) =>
		box(notation(page).locator('text', { hasText: text }).first());
	/** Over the first letter, and left of the tempo mark and the first section's name. */
	const placed = async () => {
		// The page opens with it in sight: no scrolling to the first bar cuts it off.
		await expect(button).toBeInViewport({ ratio: 1 });
		const at = await box(button);
		const letter = await box(letters.first());
		// A letter's box is taller than the letter.
		expect(at.y + at.height).toBeLessThan(middle(letter));
		expect(letter.y - (at.y + at.height)).toBeLessThan(at.height);
		expect(at.x).toBeLessThanOrEqual(letter.x + 1);
		expect(at.x + at.width).toBeLessThanOrEqual((await first(/^Verse$/)).x);
		expect(at.x + at.width).toBeLessThanOrEqual((await first(/= 160$/)).x);
	};
	await placed();
	expect(await box(button)).toMatchObject({ height: 20 });

	// It shows a shift, and keeps its place with it, at another zoom too.
	await button.click();
	for (let step = 0; step < 2; step++) {
		await page.getByRole('button', { name: 'Pitch up' }).click();
	}
	await expect(button).toHaveText('+2');
	await placed();
	await page.keyboard.press('Escape');
	const menu = await viewMenu(page);
	for (const zoom of ['50', '200']) {
		await redraw(page, () => menu.getByLabel('Zoom').selectOption(zoom));
		await placed();
	}
	await redraw(page, () => menu.getByLabel('Zoom').selectOption('100'));
	await redraw(page, () => menu.getByLabel('Layout').selectOption('horizontal'));
	await placed();
	await redraw(page, () => menu.getByLabel('Layout').selectOption('page'));

	// Without letters it is over the start of the first staff all the same.
	await redraw(page, () => menu.getByRole('button', { name: 'Sheet' }).click());
	const staff = await barBox(page);
	const sheet = await box(button);
	expect(sheet.y + sheet.height).toBeLessThanOrEqual(staff.y);
	expect(Math.abs(sheet.x - staff.x)).toBeLessThan(2);

	// It scrolls with the notation, and goes while the chords cover it.
	await page.keyboard.press('Escape');
	await redraw(page, () => page.setViewportSize({ width: 700, height: 330 }));
	const before = middle(await box(button));
	await page.locator('.viewport').hover();
	await page.mouse.wheel(0, 40);
	await expect.poll(async () => middle(await box(button))).toBeLessThan(before - 20);
	await redraw(page, () => page.setViewportSize({ width: 1280, height: 720 }));
	await (await chordsMenu(page, 'Chords view')).click();
	await expect(player(page)).toHaveAttribute('data-view', 'chords');
	await expect(button).toHaveCount(0);
});

test('without a tempo mark the pitch button is clear of the letters and the bar number, at every zoom', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'saints', (text) =>
		text.replace(/\\tempo \S+/, '').replace('\\section "Verse"', '')
	);
	await open(page, tab.id);
	const button = page.locator('.viewport').getByRole('button', { name: 'Pitch 0' });
	const drawn = notation(page).locator('text');
	const box = async (what: Locator) => (await what.boundingBox())!;
	/** From the page's edge to the button, and from it to the topmost of these marks: a text's box has room round it. */
	const above = async () => (await box(button)).y - (await box(notation(page))).y;
	const under = async (mark: RegExp) => {
		const { y, height } = await box(button);
		const marks = drawn.filter({ hasText: mark });
		await expect(marks.first()).toBeVisible();
		const boxes = await Promise.all((await marks.all()).map(box));
		return Math.min(...boxes.map((at) => at.y + at.height * 0.2)) - y - height;
	};
	const menu = await viewMenu(page);
	for (const shown of ['Tab', 'Sheet', 'Both']) {
		const choice = menu.getByRole('button', { name: shown, exact: true });
		if (shown !== 'Tab') await redraw(page, () => choice.click());
		for (const zoom of ['50', '75', '150', '200', '100']) {
			await redraw(page, () => menu.getByLabel('Zoom').selectOption(zoom));
			const places = [];
			// Changed to while the tab is shown, the horizontal layout has it at the same place.
			for (const layout of ['page', 'horizontal']) {
				const select = menu.getByLabel('Layout');
				if (layout === 'horizontal') await redraw(page, () => select.selectOption(layout));
				const where = `${shown}, ${layout}, ${zoom}%`;
				const at = { above: await above(), number: await under(/^1$/) };
				expect(at.above, where).toBeGreaterThanOrEqual(4);
				expect(at.number, where).toBeGreaterThan(0);
				if (shown !== 'Sheet') expect(await under(/^[A-G]$/), where).toBeGreaterThan(0);
				places.push(at);
			}
			expect(places[1].above).toBeCloseTo(places[0].above, 0);
			expect(places[1].number).toBeCloseTo(places[0].number, 0);
			await redraw(page, () => menu.getByLabel('Layout').selectOption('page'));
		}
	}
});

test('the dock keeps to one line: a long track name, bars selected, sections, a recording', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'saints', (text) =>
		text.replace('"Lead Guitar"', '"Lead Guitar with a very long name"')
	);
	const attached = await request.post(`/api/tabs/${tab.id}/audio`, {
		multipart: {
			file: { name: 'take.wav', mimeType: 'audio/wav', buffer: silence(16) },
			label: 'A recording with a long name'
		}
	});
	expect(attached.status()).toBe(201);
	const { id } = (await attached.json()) as { id: number };
	for (const source of ['synth', `audio:${id}`]) {
		const saved = await request.patch(`/api/tabs/${tab.id}/state`, {
			data: { source, loop: { start: 4, end: 5 } }
		});
		expect(saved.status()).toBe(200);
		await open(page, tab.id);
		await expect(page.getByText('Bars 5–6')).toBeVisible();
		for (const width of [1280, 1101, 1024, 960, 915, 901, 841, 800, 741, 700, 660, 641]) {
			await page.setViewportSize({ width, height: 768 });
			const dock = await page.locator('.dock').evaluate((element) => ({
				rows: new Set(
					[...element.querySelectorAll('.group')].map((group) => {
						const { top, height } = group.getBoundingClientRect();
						return Math.round(top + height / 2);
					})
				).size,
				right: Math.max(
					...[...element.querySelectorAll('button')].map(
						(button) => button.getBoundingClientRect().right
					)
				),
				name: element.querySelector('.track .name')!.getBoundingClientRect().width
			}));
			const where = `${source} at ${width}`;
			expect(dock.rows, where).toBe(1);
			expect(dock.right, where).toBeLessThanOrEqual(width);
			expect(dock.name, where).toBeGreaterThan(40);
		}
	}
});

test('the dock stays as high and in one line while the sounds load', async ({ page, request }) => {
	const tab = await upload(request, 'saints', (text) =>
		text.replace('"Lead Guitar"', '"Lead Guitar with a very long name"')
	);
	const saved = await request.patch(`/api/tabs/${tab.id}/state`, {
		data: { loop: { start: 4, end: 5 } }
	});
	expect(saved.status()).toBe(200);
	const widths = [1366, 1280, 1024, 960, 841, 840, 741, 740, 641];
	const heights = async () => {
		const all: number[] = [];
		for (const width of widths) {
			await page.setViewportSize({ width, height: 768 });
			all.push((await page.locator('.dock').boundingBox())!.height);
		}
		return all;
	};
	await open(page, tab.id);
	const loaded = await heights();

	// The sounds never come.
	await page.route('**/sounds/**', () => {});
	await page.reload();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	const notice = page.locator('.audio');
	await expect(notice).toHaveText('Loading sounds… 0%');
	expect(await heights()).toEqual(loaded);
	for (const width of widths) {
		await page.setViewportSize({ width, height: 768 });
		const { height } = (await notice.boundingBox())!;
		expect(height, `${width}`).toBeLessThan(20);
		// The track's button still holds what it shows: it runs into nothing.
		const spilt = await page
			.locator('.track button')
			.first()
			.evaluate((button) => {
				const { left, right } = button.getBoundingClientRect();
				const icons = [...button.querySelectorAll('svg')].map((icon) =>
					icon.getBoundingClientRect()
				);
				return icons.some((icon) => icon.width && (icon.left < left || icon.right > right));
			});
		expect(spilt, `${width}`).toBe(false);
	}
});

test('switching the track redraws it, drums included', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	const lead = await notation(page).innerHTML();

	await redraw(page, async () => {
		await page.getByRole('button', { name: 'Track: Lead Guitar' }).click();
		await page
			.getByRole('dialog', { name: 'Tracks' })
			.getByRole('button', { name: /Bass/ })
			.click();
	});
	await expect(player(page)).toHaveAttribute('data-track', '1');
	await expect(page.getByRole('button', { name: 'Track: Bass' })).toBeVisible();
	await expect(page.getByRole('dialog', { name: 'Tracks' })).toBeHidden();
	expect(await notation(page).innerHTML()).not.toBe(lead);

	await redraw(page, async () => {
		await page.keyboard.press('t');
		await page
			.getByRole('dialog', { name: 'Tracks' })
			.getByRole('button', { name: /Drums/ })
			.click();
	});
	await expect(player(page)).toHaveAttribute('data-track', '2');
	await expect(notation(page).locator('svg').first()).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);

	// The other tracks keep playing while one is shown.
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(300);
	await page.keyboard.press('Space');
});

test('Alt+L and the Legend button show the drum legend of a drum track', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	const legend = page.getByRole('dialog', { name: 'Drum legend' });
	await expect(page.getByRole('button', { name: 'Legend' })).toHaveCount(0);
	await page.keyboard.press('Alt+l');
	await expect(legend).toHaveCount(0);

	await redraw(page, async () => {
		await page.keyboard.press('t');
		await page
			.getByRole('dialog', { name: 'Tracks' })
			.getByRole('button', { name: /Drums/ })
			.click();
	});
	await page.keyboard.press('Alt+l');
	await expect(legend).toBeVisible();
	const pieces = legend.getByRole('listitem');
	await expect(pieces).toHaveText([
		/Crash medium \(hit\)\s*Above the staff/,
		/Hi-Hat \(closed\)\s*Above the staff/,
		/Snare \(hit\)\s*2nd space from the top/,
		/Kick \(hit\)\s*Bottom line/
	]);
	// Each piece is drawn on a small staff, in alphaTab's music font.
	await expect(pieces.first().locator('svg line')).toHaveCount(5);
	expect(
		await pieces
			.first()
			.locator('text')
			.evaluate((element) => getComputedStyle(element).fontFamily)
	).toContain('alphaTab');
	await page.keyboard.press('Alt+l');
	await expect(legend).toBeHidden();
	await page.getByRole('button', { name: 'Legend' }).click();
	await expect(legend).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(legend).toBeHidden();

	// Back on a guitar track the legend goes.
	await page.getByRole('button', { name: 'Legend' }).click();
	await redraw(page, async () => {
		await page.getByRole('button', { name: 'Track: Drums' }).click();
		await page
			.getByRole('dialog', { name: 'Tracks' })
			.getByRole('button', { name: /Bass/ })
			.click();
	});
	await expect(legend).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Legend' })).toHaveCount(0);
});

test('switches between tab, sheet and both', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	// It is in the View menu alone, over its other rows.
	const group = page.getByRole('group', { name: 'Notation' });
	await expect(group).toHaveCount(0);
	const menu = await viewMenu(page);
	const chords = (await menu.getByRole('button', { name: 'Detect chords' }).boundingBox())!;
	const place = (await group.boundingBox())!;
	expect(place.y + place.height).toBeLessThanOrEqual(chords.y);
	await expect(group.getByRole('button', { name: 'Tab' })).toHaveAttribute('aria-pressed', 'true');
	const tabView = await notation(page).innerHTML();

	await redraw(page, () => group.getByRole('button', { name: 'Sheet' }).click());
	await expect(player(page)).toHaveAttribute('data-notation', 'score');
	const sheetView = await notation(page).innerHTML();
	expect(sheetView).not.toBe(tabView);

	await redraw(page, () => group.getByRole('button', { name: 'Both' }).click());
	await expect(player(page)).toHaveAttribute('data-notation', 'both');
	expect(await notation(page).innerHTML()).not.toBe(sheetView);

	await redraw(page, () => page.keyboard.press('Shift+N'));
	await expect(player(page)).toHaveAttribute('data-notation', 'tab');
	await expect(group.getByRole('button', { name: 'Tab' })).toHaveAttribute('aria-pressed', 'true');
});

test('the tab view: tuning beside the strings, a rhythm row and the words under the staff, resting bars narrow', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'saints');
	await open(page, tab.id);
	// The open strings are lettered beside the staff, the highest on top; the page
	// names the tab, the notation does not.
	const letters = await notation(page)
		.locator('text', { hasText: /^[A-G]$/ })
		.evaluateAll((texts) =>
			texts
				.map((text) => ({ y: text.getBoundingClientRect().y, letter: text.textContent }))
				.sort((a, b) => a.y - b.y)
				.map((text) => text.letter)
		);
	expect(letters).toEqual(['E', 'B', 'G', 'D', 'A', 'E']);
	await expect(notation(page).locator('text', { hasText: tab.title })).toHaveCount(0);

	// The rhythm row: a stem under each quarter note (bars 1, 5 and 7), none under a whole note.
	const stems = page.locator('.overlay .rhythm .stems');
	const stemCount = async () => ((await stems.getAttribute('d')) ?? '').split('M').length - 1;
	await expect.poll(stemCount).toBe(10);
	const staff = await notation(page).locator('svg').first().boundingBox();
	const row = await stems.boundingBox();
	expect(row!.y).toBeGreaterThan(staff!.y);

	// The song's words under the row.
	const sung = 'Oh when the saints go march ing in Oh when the saints go'.split(' ');
	const words = page.locator('.overlay .lyrics text');
	await expect(words).toHaveText(sung);
	expect((await words.first().boundingBox())!.y).toBeGreaterThan(row!.y);

	// Bars 3 and 4, which the lead rests through, are as narrow as they can be.
	const barStart = async (bar: number) =>
		(await notation(page)
			.locator('text[style*="font:10px"]', { hasText: new RegExp(`^${bar}$`) })
			.boundingBox())!.x;
	const width = async (bar: number) => (await barStart(bar + 1)) - (await barStart(bar));
	const played = await width(2);
	const resting = await width(3);
	expect(resting).toBeLessThan(played / 2);
	expect(await width(4)).toBeLessThan(played / 2);

	// In the editor they get their width back: a rest is a place to type a note.
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect.poll(() => width(3)).toBeGreaterThan(resting * 1.5);
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await expect.poll(() => width(3)).toBeLessThan(played / 2);

	// The words show under a track that carries none, and the sheet has no rhythm row.
	await page.getByRole('button', { name: /Track:/ }).click();
	await redraw(page, () =>
		page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name: /Bass/ }).click()
	);
	await expect(words).toHaveText(sung);
	await expect.poll(stemCount).toBeGreaterThan(0);
	const sheet = (await notationMenu(page)).getByRole('button', { name: 'Sheet' });
	await redraw(page, () => sheet.click());
	await expect(stems).toHaveCount(0);
	await expect(words).toHaveText(sung);

	// With both staves shown the words stand under the lower one, the tab.
	const both = (await notationMenu(page)).getByRole('button', { name: 'Both' });
	await redraw(page, () => both.click());
	await expect(words).toHaveText(sung);
	const staves = await barBox(page);
	expect((await words.first().boundingBox())!.y).toBeGreaterThan(staves.y + staves.height);
});

test('keeps the words sung over a resting track on the page, each under its bar', async ({
	page,
	request
}) => {
	const staff = '\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)';
	const song = 'the long and wind ing road goes on'.split(' ');
	const bar = `:8 ${song.map((word) => `3.3 {lyrics "${word}"}`).join(' ')} |`;
	const text = `\\title "Rests ${unique()}"
\\track "Guitar" { instrument acousticguitarsteel } ${staff} ${':1 r | '.repeat(12)}
\\track "Voice" { instrument acousticguitarsteel } ${staff} ${`${bar} `.repeat(12)}`;
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'rests.alphatex', mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	await page.setViewportSize({ width: 900, height: 700 });
	await open(page, ((await response.json()) as { id: number }).id);
	const words = page.locator('.overlay .lyrics text');
	await expect(words).toHaveText(Array<string[]>(12).fill(song).flat());

	const edges = (texts: Locator) =>
		texts.evaluateAll((all) =>
			all.map((each) => {
				const { x, y, right } = each.getBoundingClientRect();
				return { x, y, right };
			})
		);
	const sung = await edges(words);
	const sheet = (await notation(page).boundingBox())!;
	expect(Math.max(...sung.map(({ right }) => right))).toBeLessThanOrEqual(sheet.x + sheet.width);
	// The first word of each bar stands by that bar's number.
	const numbers = await edges(
		notation(page).locator('text[style*="font:10px"]', { hasText: /^\d+$/ })
	);
	expect(numbers).toHaveLength(12);
	numbers.forEach(({ x, y }, index) => {
		const first = sung[index * song.length];
		expect(Math.abs(first.x - x)).toBeLessThan(40);
		expect(first.y).toBeGreaterThan(y);
	});
});

test('stacks the verses of a song under the staff, clear of the next line, and in the chords view', async ({
	page,
	request
}) => {
	// Eight bars played twice, a verse each time; the file's first line of lyrics is empty.
	const text = `\\title "Verses ${unique()}"
\\track "Voice" { instrument acousticguitarsteel } \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
\\lyrics ""
\\lyrics "${'one two three four '.repeat(8)}"
\\lyrics "${'un deux trois quatre '.repeat(8)}"
\\ro ${':4 3.1 3.2 3.3 3.6 | '.repeat(7)} \\rc 2 :4 3.1 3.2 3.3 3.6 |`;
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'verses.alphatex', mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	await page.setViewportSize({ width: 900, height: 700 });
	await open(page, ((await response.json()) as { id: number }).id);
	const words = page.locator('.overlay .lyrics text');
	await expect(words).toHaveCount(64);

	const boxes = (texts: Locator) =>
		texts.evaluateAll((all) =>
			all.map((each) => {
				const { x, y, right, bottom } = each.getBoundingClientRect();
				return { x, y, right, bottom, text: each.textContent };
			})
		);
	const sung = await boxes(words);
	const first = sung.find((word) => word.text === 'one')!;
	const second = sung.find((word) => word.text === 'un')!;
	expect(second.y).toBeGreaterThan(first.y + 10);
	// Two lines of words under each line of the notation, of which there are several.
	const rows = new Set(sung.map((word) => word.y)).size;
	expect(rows).toBeGreaterThanOrEqual(4);
	expect(rows % 2).toBe(0);
	// No word touches a number or letter of the notation.
	const touching = (await boxes(notation(page).locator('text', { hasText: /\w/ }))).filter((mark) =>
		sung.some(
			(word) =>
				mark.x < word.right && word.x < mark.right && mark.y < word.bottom && word.y < mark.bottom
		)
	);
	expect(touching).toEqual([]);

	await (await chordsMenu(page, 'Chords view')).click();
	const bar = page.getByRole('region', { name: 'Chords view' }).locator('li[data-bar="1"]');
	await expect(bar.locator('.lyrics')).toHaveText(['one two three four', 'un deux trois quatre']);
	await expect(bar).toContainText('Repeat from here');
	await expect(page.locator('.chord-view li[data-bar="8"]')).toContainText(
		'Repeat, played 2 times'
	);
});

test('the cursor tints its bar over the staff lines and rings the beat; a loop covers the same lines', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'saints');
	await open(page, tab.id);
	const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1);

	// The tint stays between the tempo above the staff and the words under its rhythm row.
	const bar = await barBox(page);
	const tempo = await notation(page).locator('text', { hasText: '= 160' }).first().boundingBox();
	const words = await page.locator('.overlay .lyrics text').first().boundingBox();
	expect(bar.y).toBeGreaterThan(tempo!.y + tempo!.height);
	expect(bar.y + bar.height).toBeLessThan(words!.y);

	// The pill is as tall as the tint and stands on the bar's first beat.
	const pill = page.locator('.cursor-pill');
	const ring = (await pill.boundingBox())!;
	near(ring.y, bar.y);
	near(ring.height, bar.height);
	expect(ring.x).toBeGreaterThan(bar.x);
	expect(ring.x + ring.width).toBeLessThan(bar.x + bar.width / 2);
	await expect(page.locator('.at-cursor-beat')).toBeHidden();

	// It moves along the bar as the tab plays.
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect.poll(async () => (await pill.boundingBox())!.x).toBeGreaterThan(ring.x + ring.width);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();

	// A loop's band covers the same lines.
	const middle = bar.y + bar.height / 2;
	await page.mouse.move(bar.x + bar.width * 0.3, middle);
	await page.mouse.down();
	await page.mouse.move(bar.x + bar.width * 0.9, middle, { steps: 4 });
	await page.mouse.move(bar.x + bar.width * 1.2, middle, { steps: 4 });
	await page.mouse.up();
	await expect(player(page)).toHaveAttribute('data-selection', '1-2');
	const band = (await page.locator('.selection > div').first().boundingBox())!;
	near(band.y, bar.y);
	near(band.height, bar.height);

	// In the editor the caret marks the beat, so the pill shows only while playing.
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(pill).toBeHidden();
});

test('the tab keeps room at its sides, in step with the window', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	/** From the window's sides to the notation, whose own 20px come on top. */
	const sides = async () => {
		const [view, sheet] = await Promise.all(
			['.viewport', '.alphatab'].map(async (part) => (await page.locator(part).boundingBox())!)
		);
		return [sheet.x - view.x, view.x + view.width - sheet.x - sheet.width];
	};
	for (const [width, side] of [
		[1280, 36],
		[2048, 70],
		[420, 0]
	]) {
		await page.setViewportSize({ width, height: 720 });
		await expect.poll(async () => Math.abs((await sides())[0] - side)).toBeLessThan(2);
		// A scrollbar may take some of the right.
		const right = (await sides())[1] - side;
		expect(right).toBeGreaterThan(-2);
		expect(right).toBeLessThan(20);
	}

	// One endless line starts at the edge.
	await page.setViewportSize({ width: 1280, height: 720 });
	const view = await viewMenu(page);
	await redraw(page, () => view.getByLabel('Layout').selectOption('horizontal'));
	expect((await sides())[0]).toBeCloseTo(0, 0);
});

test('changes layout and zoom', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	const view = await viewMenu(page);
	await redraw(page, () => view.getByLabel('Layout').selectOption('horizontal'));
	await expect(player(page)).toHaveAttribute('data-layout', 'horizontal');
	await redraw(page, () => view.getByLabel('Zoom').selectOption('150'));
	await expect(player(page)).toHaveAttribute('data-zoom', '150');
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	expect(await (await request.get('/api/preferences/player')).json()).toMatchObject({
		layout: 'horizontal',
		zoom: 150
	});
});

test('plus and minus zoom, F fills the screen and ? lists the keys', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	// Plus is Shift with the equals key here, and a key of its own on the number pad.
	await redraw(page, () => page.keyboard.press('Shift+Equal'));
	await expect(player(page)).toHaveAttribute('data-zoom', '110');
	await redraw(page, () => page.keyboard.press('NumpadAdd'));
	await expect(player(page)).toHaveAttribute('data-zoom', '125');
	await redraw(page, () => page.keyboard.press('Equal'));
	await expect(player(page)).toHaveAttribute('data-zoom', '150');
	await redraw(page, () => page.keyboard.press('Minus'));
	await expect(player(page)).toHaveAttribute('data-zoom', '125');
	await expect((await viewMenu(page)).getByLabel('Zoom')).toHaveValue('125');
	await page.keyboard.press('Escape');
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	expect(await (await request.get('/api/preferences/player')).json()).toMatchObject({ zoom: 125 });

	await expect(player(page)).toHaveAttribute('data-fullscreen', 'off');
	await page.keyboard.press('f');
	await expect(player(page)).toHaveAttribute('data-fullscreen', 'on');
	// A menu and a dialog still open over the whole screen.
	const view = await viewMenu(page);
	await expect(view.getByRole('button', { name: 'Full screen' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await page.keyboard.press('Escape');
	await page.keyboard.press('Shift+Slash');
	const keys = page.getByRole('dialog', { name: 'Player keys' });
	await expect(keys).toBeVisible();
	await expect(keys.getByText('Zoom in')).toBeVisible();
	await expect(keys.getByText('Open or close the tab editor')).toBeVisible();
	// The library's search is the library's: no key and no button for it here.
	await expect(keys.getByText(/search/i)).toHaveCount(0);
	await expect(page.getByRole('button', { name: /search/i })).toHaveCount(0);
	await keys.getByRole('button', { name: 'Close' }).click();
	await expect(keys).toHaveCount(0);
	await page.keyboard.press('f');
	await expect(player(page)).toHaveAttribute('data-fullscreen', 'off');

	// The list is a row of the More menu too.
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'More' })
		.getByRole('button', { name: 'Player keys' })
		.click();
	await expect(keys).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(keys).toHaveCount(0);
});

test('shows the lyrics and chord names in the file', async ({ page, request }) => {
	const tab = await upload(request, 'amazing-grace');
	await open(page, tab.id);
	// The words are the page's own, under the staff; the chord names alphaTab's.
	await expect(page.locator('.overlay .lyrics text', { hasText: 'grace' }).first()).toBeVisible();
	await expect(notation(page).locator('text', { hasText: /^D7$/ }).first()).toBeVisible();
	// Detected chords leave the file's own names as they are.
	const toggle = await chordsMenu(page, 'Detect chords');
	await redraw(page, () => toggle.click());
	await expect.poll(() => notation(page).locator('text', { hasText: /^D7$/ }).count()).toBe(1);
});

test('Detect chords suggests chord names above the tab and leaves the file alone', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'saints');
	await open(page, tab.id);
	await openDownloads(page);
	const before = await downloaded(page, 'Guitar Pro (.gp)');
	await page.keyboard.press('Escape');

	const toggle = await chordsMenu(page, 'Detect chords');
	const suggestions = page.getByRole('list', { name: 'Detected chords' }).getByRole('listitem');
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await expect(suggestions).toHaveCount(0);
	await redraw(page, () => toggle.click());
	await expect(toggle).toHaveAttribute('aria-pressed', 'true');
	await expect(player(page)).toHaveAttribute('data-chords', 'on');
	// One name where the chord changes, from the rhythm guitar and bass under the lead.
	await expect(suggestions).toHaveText(['G', 'C', 'D7', 'G', 'Bm', 'Em', 'D7', 'G']);
	// Above the first line's staff, left to right.
	const staff = await notation(page).locator('svg').first().boundingBox();
	const first = await suggestions.nth(0).boundingBox();
	const second = await suggestions.nth(1).boundingBox();
	expect(first && second && staff).toBeTruthy();
	expect(second!.x).toBeGreaterThan(first!.x);
	expect(first!.y).toBeGreaterThanOrEqual(staff!.y);
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	expect(await (await request.get('/api/preferences/player')).json()).toMatchObject({
		detectChords: true
	});

	// The suggestions are not in the score: the Guitar Pro file is the same.
	await openDownloads(page);
	const after = await downloaded(page, 'Guitar Pro (.gp)');
	await page.keyboard.press('Escape');
	expect(after.bytes.equals(before.bytes)).toBe(true);

	// Remembered, and off again.
	await page.reload();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(suggestions).toHaveCount(8);
	await chordsMenu(page, 'Detect chords');
	await expect(toggle).toHaveAttribute('aria-pressed', 'true');
	await redraw(page, () => toggle.click());
	await expect(suggestions).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-chords', 'off');
});

test('Detect chords keeps the names apart over the bars a track rests through', async ({
	page,
	request
}) => {
	const Fmaj7 = '(F3 A3 C4 E4)';
	const Csm7b5 = '(C#3 G3 B3 E4)';
	const text = `\\title "Resting ${unique()}" \\tempo 120
\\track "Lead" { instrument distortionguitar } \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
${':1 r | '.repeat(12)} :1 3.3 |
\\track "Piano" { instrument acousticgrandpiano } \\staff { score }
${`:2 ${Fmaj7} ${Csm7b5} | `.repeat(13)}`;
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'resting.alphatex', mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	const { id } = (await response.json()) as { id: number };
	await open(page, id);
	const drawnTo = () => notation(page).evaluate((element) => element.clientHeight);
	const narrow = await drawnTo();
	const toggle = await chordsMenu(page, 'Detect chords');
	await redraw(page, () => toggle.click());
	const names = page.getByRole('list', { name: 'Detected chords' }).getByRole('listitem');
	await expect(names).toHaveCount(26);
	const boxes = await names.evaluateAll((items) =>
		items.map((item) => {
			const { left, right, top } = item.getBoundingClientRect();
			return { left, right, top };
		})
	);
	const edge = await notation(page).evaluate((element) => element.getBoundingClientRect().right);
	boxes.forEach((box, index) => {
		expect(box.right).toBeLessThanOrEqual(edge);
		const before = boxes[index - 1];
		if (before?.top === box.top) expect(box.left).toBeGreaterThan(before.right);
	});
	// Off again, the resting bars are as narrow as before.
	await redraw(page, () => toggle.click());
	await expect(names).toHaveCount(0);
	expect(await drawnTo()).toBe(narrow);
});

test('Detect chords waits while the tab editor is open', async ({ page, request }) => {
	const tab = await upload(request, 'saints');
	await open(page, tab.id);
	const toggle = await chordsMenu(page, 'Detect chords');
	await redraw(page, () => toggle.click());
	await page.keyboard.press('Escape');
	const suggestions = page.getByRole('list', { name: 'Detected chords' }).getByRole('listitem');
	await expect(suggestions).toHaveText(['G', 'C', 'D7', 'G', 'Bm', 'Em', 'D7', 'G']);

	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(suggestions).toHaveCount(0);
	// Bar 3, the one with the C, goes: nothing is read again for that.
	for (const caret of ['1:2:1', '1:3:1', '1:4:1', '2:1:1', '3:1:1']) {
		await page.keyboard.press('ArrowRight');
		await expect(player(page)).toHaveAttribute('data-caret', caret);
	}
	await redraw(page, () => page.keyboard.press('Control+Delete'));
	await expect(player(page)).toHaveAttribute('data-bar-count', '7');
	await expect(suggestions).toHaveCount(0);

	// Saved and closed, the chords are those of the tab as it is now.
	await page.getByRole('button', { name: 'Save revision' }).click();
	const dialog = page.getByRole('dialog', { name: 'Save revision' });
	await dialog.getByRole('button', { name: 'Save as revision 2' }).click();
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await expect(suggestions).toHaveText(['G', 'D7', 'G', 'Bm', 'Em', 'D7', 'G']);

	// Off again for the tests after this one.
	await chordsMenu(page, 'Detect chords');
	await redraw(page, () => toggle.click());
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
});

test('the chords view lists the chords, re-names them for a capo and prints alone', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'saints');
	await open(page, tab.id);
	await (await chordsMenu(page, 'Chords view')).click();
	await expect(player(page)).toHaveAttribute('data-view', 'chords');
	await expect(page.getByRole('dialog', { name: 'View' })).toHaveCount(0);
	const view = page.getByRole('region', { name: 'Chords view' });
	const chords = view.locator('.chord');
	// Detected (the file names none), with its sections and lyrics.
	await expect(chords).toHaveText(['G', 'C', 'D7', 'G', 'Bm', 'Em', 'D7', 'G']);
	await expect(view).toContainText('Detected from the notes');
	await expect(view.getByRole('heading', { name: 'Break' })).toBeVisible();
	await expect(view.getByRole('heading', { name: 'Verse' })).toHaveCount(2);
	await expect(view.locator('li[data-bar="7"] .piece')).toHaveText([
		/^Em\s*Oh when$/,
		/^D7\s*the saints$/
	]);

	// How to finger them, each once.
	const diagrams = view.getByRole('list', { name: 'Chord diagrams' }).getByRole('img');
	await expect(diagrams).toHaveCount(5);
	await expect(diagrams.first()).toHaveAccessibleName('G: 3 2 0 0 0 3');

	// With a capo on 2, the shapes played; the capo is remembered for this tab.
	await view.getByRole('combobox', { name: 'Capo' }).selectOption('2');
	await expect(chords).toHaveText(['F', 'Bb', 'C7', 'F', 'Am', 'Dm', 'C7', 'F']);
	await expect(diagrams.first()).toHaveAccessibleName('F: 1 3 3 2 1 1');
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	await page.reload();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await (await chordsMenu(page, 'Chords view')).click();
	await expect(view.getByRole('combobox', { name: 'Capo' })).toHaveValue('2');
	await expect(chords).toHaveText(['F', 'Bb', 'C7', 'F', 'Am', 'Dm', 'C7', 'F']);

	// Print prints the sheet, alone on the page.
	await page.evaluate(() => {
		const counted = window as unknown as { printed: number };
		counted.printed = 0;
		window.print = () => void counted.printed++;
	});
	await (await moreMenu(page)).getByRole('button', { name: 'Print' }).click();
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { printed: number }).printed))
		.toBe(1);
	await page.emulateMedia({ media: 'print' });
	await expect(view.getByRole('heading', { name: tab.title })).toBeVisible();
	await expect(chords.first()).toBeVisible();
	await expect(diagrams.first()).toBeVisible();
	await expect(view.getByRole('combobox', { name: 'Capo' })).toBeHidden();
	await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeHidden();
	await expect(page.getByRole('img', { name: 'Notation' })).toBeHidden();
	await page.emulateMedia({ media: 'screen' });

	// Escape goes back to the notation.
	await page.keyboard.press('Escape');
	await expect(player(page)).toHaveAttribute('data-view', 'notation');
	await expect(view).toHaveCount(0);

	// A file's own chord names come first.
	const grace = await upload(request, 'amazing-grace');
	await open(page, grace.id);
	await (await chordsMenu(page, 'Chords view')).click();
	await expect(chords).toHaveText(['G', 'C', 'D7', 'G']);
	await expect(view).not.toContainText('Detected from the notes');
});

test('the chords view starts at the capo above which the file writes its chords', async ({
	page,
	request
}) => {
	const text = `\\title "Above ${unique()}" \\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2) \\capo 2
:1 (0.5 2.4 2.3 1.2 0.1){ch "Am"} | (3.6 2.5 0.4 0.3 0.2 3.1){ch "G"} | (0.4 2.3 3.2 2.1){ch "D"} |`;
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'capo.alphatex', mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	const { id } = (await response.json()) as { id: number };
	await open(page, id);
	await (await chordsMenu(page, 'Chords view')).click();
	const view = page.getByRole('region', { name: 'Chords view' });
	const capo = view.getByRole('combobox', { name: 'Capo' });
	await expect(capo).toHaveValue('2');
	await expect(view.locator('.chord')).toHaveText(['Am', 'G', 'D']);
	// As they sound; the choice stays for this tab.
	await capo.selectOption('0');
	await expect(view.locator('.chord')).toHaveText(['Bm', 'A', 'E']);
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	await page.reload();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await (await chordsMenu(page, 'Chords view')).click();
	await expect(capo).toHaveValue('0');
});

test('Tab, Sheet, Both and "Back to the tab" leave the chords view', async ({ page, request }) => {
	const tab = await upload(request, 'saints');
	await open(page, tab.id);
	const view = page.getByRole('region', { name: 'Chords view' });
	const show = async () => {
		await (await chordsMenu(page, 'Chords view')).click();
		await expect(view).toBeVisible();
	};

	await show();
	await view.getByRole('button', { name: 'Back to the tab' }).click();
	await expect(view).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'View', exact: true })).toBeFocused();

	// The notation already chosen, another one, and the key that swaps them.
	for (const [name, notation] of [
		['Tab', 'tab'],
		['Sheet', 'score'],
		['Both', 'both']
	]) {
		await show();
		await (await notationMenu(page)).getByRole('button', { name }).click();
		await expect(view).toHaveCount(0);
		await expect(player(page)).toHaveAttribute('data-notation', notation);
	}
	await show();
	await page.keyboard.press('Shift+N');
	await expect(view).toHaveCount(0);

	// Print has no use for the button.
	await show();
	await page.emulateMedia({ media: 'print' });
	await expect(view.getByRole('button', { name: 'Back to the tab' })).toBeHidden();
});

test('the chords view keeps the playing bar in view, until it is scrolled by hand', async ({
	page,
	request
}) => {
	// A phone on its side: the sheet's lines do not all fit.
	await page.setViewportSize({ width: 700, height: 330 });
	const tab = await upload(request, 'saints');
	await open(page, tab.id);
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Player controls' })
		.getByRole('button', { name: 'Chords view' })
		.click();
	const view = page.getByRole('region', { name: 'Chords view' });
	const scrollTop = () => view.evaluate((element) => element.scrollTop);
	const box = (await view.boundingBox())!;
	const last = (await view.locator('li').last().boundingBox())!;
	expect(await scrollTop()).toBe(0);
	expect(last.y).toBeGreaterThan(box.y + box.height);

	// The song goes on past the first screen of chords, and the sheet with it.
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(scrollTop, { timeout: 20_000 }).toBeGreaterThan(50);
	const playing = (await view.locator('li.playing').boundingBox())!;
	expect(playing.y).toBeGreaterThanOrEqual(box.y - 1);
	expect(playing.y + playing.height).toBeLessThanOrEqual(box.y + box.height + 1);

	// Scrolled back up by hand, it stays there while the song goes on.
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.wheel(0, -2000);
	await expect(player(page)).toHaveAttribute('data-follow', 'off');
	await expect.poll(scrollTop).toBe(0);
	const bar = await number(page, 'bar');
	await expect.poll(() => number(page, 'bar'), { timeout: 10_000 }).toBeGreaterThan(bar);
	expect(await scrollTop()).toBe(0);

	// By its scrollbar too, which headless Chromium does not draw: a press at the
	// view's right edge, on nothing in it. One on the margins is no scrolling.
	const press = (x: 'left' | 'right') =>
		view.evaluate((element, edge) => {
			const clientX = element.getBoundingClientRect()[edge];
			element.dispatchEvent(new PointerEvent('pointerdown', { clientX, bubbles: true }));
		}, x);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-follow', 'on');
	await press('left');
	await expect(player(page)).toHaveAttribute('data-follow', 'on');
	await press('right');
	await expect(player(page)).toHaveAttribute('data-follow', 'off');
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
});

test("Songsterr's keyboard shortcuts", async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	const pressed = (name: string) => page.getByRole('button', { name, exact: true });

	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(300);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	// Space with focus on a button still plays or pauses, once.
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	await page.getByRole('button', { name: 'Loop' }).focus();
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect(player(page)).toHaveAttribute('data-loop', 'off');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	// Reached with Tab, the button is what Space presses, as Enter does.
	await page.keyboard.press('Tab');
	await page.keyboard.press('Shift+Tab');
	await expect(page.getByRole('button', { name: 'Loop' })).toBeFocused();
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-loop', 'off');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	// Clicked, it is not: Space plays, whatever the button did.
	await page.getByRole('button', { name: 'Loop' }).click();
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	await page.getByRole('button', { name: 'Loop' }).click();
	await expect(player(page)).toHaveAttribute('data-loop', 'off');
	await page.keyboard.press('Backspace');
	await expect(player(page)).toHaveAttribute('data-time', '0');

	// Left/Right step through the shown track's beats (a quarter note is 500 ms here).
	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-time', '500');
	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-time', '1000');
	await page.keyboard.press('ArrowLeft');
	await expect(player(page)).toHaveAttribute('data-time', '500');
	await page.keyboard.press('Backspace');
	await expect(player(page)).toHaveAttribute('data-time', '0');

	await page.keyboard.press('t');
	await expect(page.getByRole('dialog', { name: 'Tracks' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'Tracks' })).toBeHidden();

	// S opens the speed slider with focus on it; keys there belong to the slider.
	await page.keyboard.press('s');
	const speed = page.getByRole('dialog', { name: 'Playback speed' }).getByRole('slider');
	await expect(speed).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-speed', '125');
	await page.keyboard.press('c');
	await page.keyboard.press('l');
	await expect(pressed('Count-in')).toHaveAttribute('aria-pressed', 'false');
	await expect(player(page)).toHaveAttribute('data-loop', 'off');
	// But Space, which a slider has no use for.
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'Playback speed' })).toBeHidden();

	await page.keyboard.press('l');
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await page.keyboard.press('l');
	await expect(player(page)).toHaveAttribute('data-loop', 'off');

	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '1-1');
	await page.keyboard.press('Shift+ArrowRight');
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '1-3');
	await page.keyboard.press('Shift+ArrowLeft');
	await expect(player(page)).toHaveAttribute('data-selection', '1-2');
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await page.keyboard.press('Escape');
	await expect(player(page)).toHaveAttribute('data-selection', '');

	await page.keyboard.press('m');
	await page.keyboard.press('Alt+m');
	await page.getByRole('button', { name: 'Mixer' }).click();
	const mixer = page.getByRole('dialog', { name: 'Mixer' });
	await expect(mixer.getByRole('button', { name: 'Mute Lead Guitar' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(mixer.getByRole('button', { name: 'Solo Lead Guitar' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await page.keyboard.press('m');
	await expect(mixer.getByRole('button', { name: 'Mute Lead Guitar' })).toHaveAttribute(
		'aria-pressed',
		'false'
	);
	await page.keyboard.press('Escape');

	await page.keyboard.press('c');
	await expect(pressed('Count-in')).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('n');
	await expect(pressed('Metronome')).toHaveAttribute('aria-pressed', 'true');
	await redraw(page, () => page.keyboard.press('Shift+N'));
	await expect(player(page)).toHaveAttribute('data-notation', 'score');

	// E opens and closes the tab editor (e2e/editor.e2e.ts).
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'off');

	const [popup] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(popup.locator('.at-surface svg').first()).toBeAttached();
	await popup.close();
});

test('Space held a moment too long plays, without pressing the button that was clicked', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Loop', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	// Pressed again while down, a key repeats.
	for (let press = 0; press < 3; press++) await page.keyboard.down('Space');
	await page.keyboard.up('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');

	// Reached with Tab, the button is what Space presses.
	await page.keyboard.press('Shift+Tab');
	await page.keyboard.press('Tab');
	for (let press = 0; press < 3; press++) await page.keyboard.down('Space');
	await page.keyboard.up('Space');
	await expect(player(page)).toHaveAttribute('data-loop', 'off');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
});

test('Up and Down move the cursor a line of the notation, outside the editor', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	const first = await barBox(page);
	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-time', '500');

	// Down: the bar under the cursor on the next line, the first of that line here.
	await page.keyboard.press('ArrowDown');
	await expect.poll(() => number(page, 'bar')).toBeGreaterThan(1);
	const bar = await number(page, 'bar');
	await expect.poll(async () => (await barBox(page)).y).toBeGreaterThan(first.y + first.height);
	const below = await barBox(page);
	expect(below.x).toBeLessThan(first.x + first.width);
	// The last line: nowhere further down.
	await page.keyboard.press('ArrowDown');
	await expect(player(page)).toHaveAttribute('data-bar', String(bar));

	// Up: back to the first line, then nowhere further up.
	await page.keyboard.press('ArrowUp');
	await expect(player(page)).toHaveAttribute('data-bar', '0');
	await expect.poll(async () => (await barBox(page)).y).toBe(first.y);
	await page.keyboard.press('ArrowUp');
	await expect(player(page)).toHaveAttribute('data-bar', '0');

	// In the editor Up and Down move between strings instead.
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	const caret = await attribute(page, 'caret');
	await page.keyboard.press('ArrowDown');
	await expect(player(page)).not.toHaveAttribute('data-caret', caret);
	expect((await attribute(page, 'caret')).split(':')[0]).toBe(caret.split(':')[0]);
	await expect(player(page)).toHaveAttribute('data-bar', '0');
});

test('Down keeps the cursor’s line in view', async ({ page, request }) => {
	await page.setViewportSize({ width: 480, height: 640 });
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await zoomInSheet(page, '150');
	const viewport = page.locator('.viewport');
	for (let line = 0; line < 3; line++) {
		const bar = await number(page, 'bar');
		await page.keyboard.press('ArrowDown');
		await expect.poll(() => number(page, 'bar')).toBeGreaterThan(bar);
	}
	await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
	await expect
		.poll(async () => {
			const [bar, view] = await Promise.all([barBox(page), viewport.boundingBox()]);
			return bar.y >= view!.y - 1 && bar.y + bar.height <= view!.y + view!.height + 1;
		})
		.toBe(true);
});

test('auto-switch shows another guitar while the chosen one rests, during playback', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'saints');
	await open(page, tab.id);
	const play = page.getByRole('button', { name: 'Play', exact: true });
	const bar = () => number(page, 'bar');
	// Off: the lead guitar stays drawn as its rest (bars 3 and 4) starts.
	await play.click();
	await expect.poll(bar, { timeout: 10_000, intervals: [100] }).toBeGreaterThanOrEqual(2);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-shown-track', '0');

	// On (remembered): the rhythm guitar stands in, then the lead guitar is back.
	await page.getByRole('button', { name: 'Track: Lead Guitar' }).click();
	await page
		.getByRole('dialog', { name: 'Tracks' })
		.getByRole('checkbox', { name: /Switch tracks automatically/ })
		.check();
	await page.keyboard.press('Escape');
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	expect(await (await request.get('/api/preferences/player')).json()).toMatchObject({
		autoSwitch: true
	});
	await play.click();
	await expect(player(page)).toHaveAttribute('data-shown-track', '1');
	await expect(page.getByRole('button', { name: 'Track: Rhythm Guitar' })).toBeVisible();
	await expect(player(page)).toHaveAttribute('data-track', '0');
	await expect(player(page)).toHaveAttribute('data-shown-track', '0', { timeout: 10_000 });
	// Read once on purpose: the bar and the shown track change in the same update.
	expect(await bar()).toBeGreaterThanOrEqual(4);
	await expect(page.getByRole('button', { name: 'Track: Lead Guitar' })).toBeVisible();
	expect(
		((await (await request.get(`/api/tabs/${tab.id}/state`)).json()) as { track: number }).track
	).toBe(0);
});

test('auto-switch: M, Alt+M, Left and Right act on the track shown', async ({ page, request }) => {
	// The rhythm guitar strums quarters in bars 3 and 4, where the lead guitar rests a whole bar.
	const tab = await upload(request, 'saints', (text) =>
		text
			.replace(':1 (3.5 2.4 0.3 1.2 0.1) |', ':4 (3.5 2.4) (3.5 2.4) (3.5 2.4) (3.5 2.4) |')
			.replace(' :1 (0.4 2.3 1.2 2.1) |', ' :4 (0.4 2.3) (0.4 2.3) (0.4 2.3) (0.4 2.3) |')
	);
	const kept = await request.patch('/api/preferences/player', { data: { autoSwitch: true } });
	expect(kept.status()).toBe(200);
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-shown-track', '1', { timeout: 10_000 });
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	await expect(player(page)).toHaveAttribute('data-shown-track', '1');
	await expect(player(page)).toHaveAttribute('data-track', '0');

	// Bar 3 starts at 3 s, a beat is 375 ms: Left to its start, then beat by beat.
	await expect
		.poll(async () => {
			const time = await number(page, 'time');
			if (time > 3000) {
				await page.keyboard.press('ArrowLeft');
				// The page tells the new time a moment later: a second press would go too far.
				await expect.poll(() => number(page, 'time')).toBeLessThan(time);
			}
			return number(page, 'time');
		})
		.toBe(3000);
	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-time', '3375');
	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-time', '3750');
	await page.keyboard.press('ArrowLeft');
	await expect(player(page)).toHaveAttribute('data-time', '3375');
	await expect(player(page)).toHaveAttribute('data-shown-track', '1');

	await page.keyboard.press('m');
	await page.keyboard.press('Alt+m');
	await page.getByRole('button', { name: 'Mixer' }).click();
	const mixer = page.getByRole('dialog', { name: 'Mixer' });
	for (const action of ['Mute', 'Solo']) {
		await expect(mixer.getByRole('button', { name: `${action} Rhythm Guitar` })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await expect(mixer.getByRole('button', { name: `${action} Lead Guitar` })).toHaveAttribute(
			'aria-pressed',
			'false'
		);
	}
});

test('prints through alphaTab’s print view', async ({ page, request }) => {
	const tab = await upload(request, 'scarborough-fair');
	await open(page, tab.id);
	const print = (await moreMenu(page)).getByRole('button', { name: 'Print' });
	const [popup] = await Promise.all([page.waitForEvent('popup'), print.click()]);
	await expect(popup).toHaveTitle(`${tab.title} - Traditional`);
	await expect(popup.locator('.at-surface svg').first()).toBeAttached();
	await popup.close();
});

test('a printed tab has its rests, which the page draws itself on screen', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'saints');
	await open(page, tab.id);
	const print = (await moreMenu(page)).getByRole('button', { name: 'Print' });
	const [popup] = await Promise.all([page.waitForEvent('popup'), print.click()]);
	// alphaTab's signs of a quarter rest (bars 1 and 5) and a whole one (bars 3 and 4).
	const rests = (sheet: Page) => sheet.locator('.at-surface text', { hasText: /[\ue4e3\ue4e5]/ });
	await expect(rests(popup)).toHaveCount(4);
	await expect(rests(page)).toHaveCount(0);
	await popup.close();
});

test('downloads Guitar Pro, MIDI, WAV and the original file', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await openDownloads(page);

	const gp = await downloaded(page, 'Guitar Pro (.gp)');
	expect(gp.file.suggestedFilename()).toBe(`Ludwig van Beethoven - ${tab.title}.gp`);
	const reimport = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'export.gp', mimeType: 'application/octet-stream', buffer: gp.bytes }
		}
	});
	expect(reimport.status()).toBe(201);
	const imported = (await reimport.json()) as { id: number; title: string };
	expect(imported.title).toBe(tab.title);
	const copy = (await (await request.get(`/api/tabs/${imported.id}`)).json()) as {
		tracks: { name: string }[];
	};
	expect(copy.tracks.map((track) => track.name)).toEqual(['Lead Guitar', 'Bass', 'Drums']);

	const midi = await downloaded(page, 'MIDI (.mid)');
	expect(midi.file.suggestedFilename()).toMatch(/\.mid$/);
	expect(midi.bytes.subarray(0, 4).toString('latin1')).toBe('MThd');

	const wav = await downloaded(page, 'WAV audio (.wav)');
	expect(wav.file.suggestedFilename()).toMatch(/\.wav$/);
	expect(wav.bytes.subarray(0, 4).toString('latin1')).toBe('RIFF');
	expect(wav.bytes.subarray(8, 12).toString('latin1')).toBe('WAVE');
	// 16 seconds of 16-bit stereo at 44.1 kHz, and not silence.
	expect(wav.bytes.length).toBeGreaterThan(44 + 16 * 44_100 * 4 * 0.9);
	const samples = new Int16Array(wav.bytes.buffer, wav.bytes.byteOffset + 44, 200_000);
	expect(samples.some((sample) => Math.abs(sample) > 100)).toBe(true);

	const [original] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('link', { name: 'Original file (.alphatex)' }).click()
	]);
	expect(original.suggestedFilename()).toBe(`Ludwig van Beethoven - ${tab.title}.alphatex`);
	expect(readFileSync(await original.path(), 'utf8')).toBe(tab.text);
});

test('downloads an MP3 of the synth’s audio', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	const dialog = await openDownloads(page);
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		dialog.getByRole('button', { name: 'MP3 audio (.mp3)' }).click()
	]);
	await expect(dialog.getByRole('status')).toHaveCount(0);
	expect(file.suggestedFilename()).toBe(`Ludwig van Beethoven - ${tab.title}.mp3`);
	const bytes = readFileSync(await file.path());
	// An ID3 tag or an MPEG audio frame (11 sync bits) first.
	const id3 = bytes.subarray(0, 3).toString('latin1') === 'ID3';
	expect(id3 || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)).toBe(true);
	// 16 seconds at 192 kbit/s.
	const expected = (16 * 192_000) / 8;
	expect(bytes.length).toBeGreaterThan(expected * 0.9);
	expect(bytes.length).toBeLessThan(expected * 1.3);
	// The browser decodes it to 16 seconds of sound, not silence.
	const decoded = await page.evaluate(async (base64) => {
		const data = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
		const context = new OfflineAudioContext(2, 44_100, 44_100);
		const audio = await context.decodeAudioData(data.buffer);
		const samples = audio.getChannelData(0);
		let peak = 0;
		for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
		return { duration: audio.duration, peak };
	}, bytes.toString('base64'));
	expect(decoded.duration).toBeGreaterThan(15.5);
	expect(decoded.duration).toBeLessThan(17.5);
	expect(decoded.peak).toBeGreaterThan(0.01);
});

test('the theme follows the choice or the system, colours the notation, is remembered and never printed', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await page.emulateMedia({ colorScheme: 'light' });
	await open(page, tab.id);
	const html = page.locator('html');
	const background = () =>
		page.locator('.viewport').evaluate((element) => getComputedStyle(element).backgroundColor);
	/**
	 * Notation drawn in the dark theme's ink (alphaTab writes no fill for black);
	 * polled, since alphaTab puts a finished render into the page a little later.
	 */
	const lightInk = (surface = notation(page)) => surface.locator('[fill="#e8eaed" i]').count();
	let view = await viewMenu(page);
	const theme = (name: string) => view.getByRole('button', { name, exact: true });
	await expect(theme('System')).toHaveAttribute('aria-pressed', 'true');
	await expect(html).toHaveAttribute('data-theme', 'light');
	await expect.poll(background).toBe('rgb(255, 255, 255)');
	await expect.poll(() => lightInk()).toBe(0);

	// Following the system: dark when it is.
	await redraw(page, () => page.emulateMedia({ colorScheme: 'dark' }));
	await expect(html).toHaveAttribute('data-theme', 'dark');
	await expect.poll(background).toBe('rgb(22, 23, 26)');
	await expect.poll(() => lightInk()).toBeGreaterThan(10);
	await redraw(page, () => theme('Light').click());
	await expect(html).toHaveAttribute('data-theme', 'light');
	await expect.poll(() => lightInk()).toBe(0);

	// Chosen dark on a light system, remembered for every browser.
	await page.emulateMedia({ colorScheme: 'light' });
	await redraw(page, () => theme('Dark').click());
	await expect(html).toHaveAttribute('data-theme', 'dark');
	await expect.poll(() => lightInk()).toBeGreaterThan(10);
	await expect
		.poll(async () => (await (await request.get('/api/preferences/appearance')).json()) as unknown)
		.toEqual({ theme: 'dark', accent: 'blue' });
	await page.reload();
	await expect(html).toHaveAttribute('data-theme', 'dark');
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect.poll(() => lightInk()).toBeGreaterThan(10);
	view = await viewMenu(page);
	await expect(theme('Dark')).toHaveAttribute('aria-pressed', 'true');

	// The highlight colour is a choice too: the play button and the cursor take it.
	const play = page.getByRole('button', { name: 'Play', exact: true });
	const colour = () => play.evaluate((element) => getComputedStyle(element).backgroundColor);
	await expect.poll(colour).toBe('rgb(91, 157, 255)');
	await view.getByRole('button', { name: 'Rust', exact: true }).click();
	await expect(html).toHaveAttribute('data-accent', 'rust');
	await expect.poll(colour).toBe('rgb(229, 138, 90)');
	await expect
		.poll(async () => (await (await request.get('/api/preferences/appearance')).json()) as unknown)
		.toEqual({ theme: 'dark', accent: 'rust' });
	await page.keyboard.press('Escape');

	// Print is in the light theme's colours.
	const print = (await moreMenu(page)).getByRole('button', { name: 'Print' });
	const [popup] = await Promise.all([page.waitForEvent('popup'), print.click()]);
	const printed = popup.locator('.at-surface');
	await expect(printed.locator('svg').first()).toBeAttached();
	await expect(printed.locator('text').first()).toBeAttached();
	expect(await lightInk(printed)).toBe(0);
	await popup.close();
	// The theme is the server's: the other tests get the default one back.
	await resetAppearance(request);
});

test('remembers the track, speed and preferences after a reload', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	await page.getByRole('button', { name: '75%', exact: true }).click();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Track: Lead Guitar' }).click();
	await page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name: /Bass/ }).click();
	await page.getByRole('button', { name: 'Metronome', exact: true }).click();
	await page.getByRole('button', { name: 'Count-in', exact: true }).click();
	await page.getByRole('button', { name: 'Mixer' }).click();
	const clicks = page.getByRole('dialog', { name: 'Mixer' }).getByRole('slider', {
		name: 'Click volume'
	});
	await clicks.fill('30');
	await page.keyboard.press('Escape');
	await expect(player(page)).toHaveAttribute('data-save', 'idle');

	await page.reload();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-speed', '75');
	await expect(player(page)).toHaveAttribute('data-track', '1');
	await expect(page.getByRole('button', { name: 'Track: Bass' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Speed 75%' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Metronome', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(page.getByRole('button', { name: 'Count-in', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-end-time', String(Math.round(16_000 / 0.75)));
	await page.getByRole('button', { name: 'Mixer' }).click();
	await expect(clicks).toHaveValue('30');
});

test('keeps the cursor among the selected bars, so the loop always comes round', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	// Into the third bar (four quarter notes of half a second a bar), then that
	// bar and the next. Each step starts from where the player says the cursor is.
	for (let beat = 1; beat <= 8; beat++) {
		await page.keyboard.press('ArrowRight');
		await expect(player(page)).toHaveAttribute('data-time', String(beat * 500));
	}
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	await page.keyboard.press('Shift+ArrowRight');
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '3-4');
	await expect(player(page)).toHaveAttribute('data-time', '4000');

	// Left at the first selected beat goes nowhere: from outside the bars the
	// synthesizer would play them once and then run on in silence.
	await page.keyboard.press('ArrowLeft');
	await expect(player(page)).toHaveAttribute('data-time', '4000');
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	await page.getByRole('button', { name: '200%' }).click();
	await page.keyboard.press('Escape');
	await player(page).evaluate((element) => {
		const bars: number[] = [];
		(window as unknown as { bars: number[] }).bars = bars;
		new MutationObserver(() => bars.push(Number(element.getAttribute('data-bar')))).observe(
			element,
			{ attributes: true, attributeFilter: ['data-bar'] }
		);
	});
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-bar', '3');
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	await expect(player(page)).toHaveAttribute('data-bar', '3');
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	await expect(player(page)).toHaveAttribute('data-bar', '3');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	// Not even for a moment, as the loop comes round, is it said to be in another bar.
	const bars = await page.evaluate(() => (window as unknown as { bars: number[] }).bars);
	expect(bars.slice(0, 5)).toEqual([3, 2, 3, 2, 3]);

	// Right past the last selected beat stays in the last bar, and Play wraps from there.
	// (The beats at twice the speed: four quarters, then a dotted quarter, an eighth and a half.)
	await page.keyboard.press('Backspace');
	await expect(player(page)).toHaveAttribute('data-time', '2000');
	for (const time of [2250, 2500, 2750, 3000, 3375, 3500]) {
		await page.keyboard.press('ArrowRight');
		await expect(player(page)).toHaveAttribute('data-time', String(time));
	}
	for (let past = 0; past < 2; past++) await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-bar', '3');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-save', 'idle');

	// A link to one of the remembered bars keeps them; a link to another bar drops them.
	await page.goto(`/tab/${tab.id}?bar=4`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-selection', '3-4');
	await expect(player(page)).toHaveAttribute('data-bar', '3');
	await page.goto(`/tab/${tab.id}?bar=1`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-selection', '');
	await expect(player(page)).toHaveAttribute('data-bar', '0');
});

test('a longer or shorter loop leaves the cursor where it is', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await page.keyboard.press('Shift+ArrowRight');
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '1-2');
	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-time', '500');
	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-time', '1000');
	for (const [key, bars] of [
		['Shift+ArrowRight', '1-3'],
		['Shift+ArrowRight', '1-4'],
		['Shift+ArrowLeft', '1-3']
	]) {
		await page.keyboard.press(key);
		await expect(player(page)).toHaveAttribute('data-selection', bars);
		await expect(player(page)).toHaveAttribute('data-time', '1000');
	}
	expect(await playedFrom(page, () => page.keyboard.press('Space'))).toBe(1000);

	// While it plays, too: it goes on in the second bar, not again through the first.
	await expect(player(page)).toHaveAttribute('data-bar', '1');
	await player(page).evaluate((element) => {
		const times: number[] = [];
		(window as unknown as { times: number[] }).times = times;
		new MutationObserver(() => times.push(Number(element.getAttribute('data-time')))).observe(
			element,
			{ attributes: true, attributeFilter: ['data-time'] }
		);
	});
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '1-4');
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	const times = await page.evaluate(() => (window as unknown as { times: number[] }).times);
	// (alphaTab reports the first bar's start in passing.)
	expect(times.filter((time) => time > 0 && time < 1900)).toEqual([]);

	// A loop that ends before the cursor starts again from its first bar.
	await page.keyboard.press('Shift+ArrowLeft');
	await page.keyboard.press('Shift+ArrowLeft');
	await page.keyboard.press('Shift+ArrowLeft');
	await expect(player(page)).toHaveAttribute('data-selection', '1-1');
	await expect(player(page)).toHaveAttribute('data-time', '0');
});

test('a loop made longer between two answers of the synthesizer keeps the cursor', async ({
	page,
	request
}) => {
	// Told other bars, alphaTab's synthesizer answers twice: the cursor is on
	// the first of them, then back where the player put it. A key press can
	// come between the two; this presses Shift+Right right after the first.
	await page.addInitScript(() => {
		type Add = (
			this: Worker,
			type: string,
			listener: EventListenerOrEventListenerObject,
			options?: boolean | AddEventListenerOptions
		) => void;
		const add = Object.getOwnPropertyDescriptor(EventTarget.prototype, 'addEventListener')!
			.value as Add;
		Worker.prototype.addEventListener = function (
			this: Worker,
			type: string,
			listener: EventListenerOrEventListenerObject,
			options?: boolean | AddEventListenerOptions
		) {
			const heard = (event: Event) => {
				if (typeof listener === 'function') listener.call(this, event);
				else listener.handleEvent(event);
				const data = (event as MessageEvent).data as {
					cmd?: string;
					args?: { isSeek: boolean; currentTick: number };
				};
				const armed = window as unknown as { pressAfterJump?: boolean };
				if (
					armed.pressAfterJump &&
					data?.cmd === 'alphaSynth.positionChanged' &&
					data.args?.isSeek &&
					data.args.currentTick <= 1
				) {
					armed.pressAfterJump = false;
					window.dispatchEvent(
						new KeyboardEvent('keydown', {
							key: 'ArrowRight',
							code: 'ArrowRight',
							shiftKey: true,
							bubbles: true,
							cancelable: true
						})
					);
				}
			};
			add.call(this, type, type === 'message' ? heard : listener, options);
		} as Add;
	});
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await page.keyboard.press('Shift+ArrowRight');
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '1-2');
	for (const time of ['500', '1000']) {
		await page.keyboard.press('ArrowRight');
		await expect(player(page)).toHaveAttribute('data-time', time);
	}
	await page.evaluate(() => {
		(window as unknown as { pressAfterJump: boolean }).pressAfterJump = true;
	});
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '1-4');
	await expect
		.poll(() =>
			page.evaluate(() => (window as unknown as { pressAfterJump: boolean }).pressAfterJump)
		)
		.toBe(false);
	await expect(player(page)).toHaveAttribute('data-time', '1000');
});

test('a setting changed over a link to the next song of a playlist holds there', async ({
	page,
	request
}) => {
	const ode = await upload(request, 'ode-to-joy');
	const grace = await upload(request, 'amazing-grace');
	const created = await request.post('/api/playlists', { data: { name: `Set ${unique()}` } });
	expect(created.status()).toBe(201);
	const { id: playlist } = (await created.json()) as { id: number };
	for (const tab of [ode, grace]) {
		const added = await request.post(`/api/playlists/${playlist}/tabs`, {
			data: { tabId: tab.id }
		});
		expect(added.ok()).toBe(true);
	}
	const metronome = page.getByRole('button', { name: 'Metronome' });
	const saved = () =>
		page.waitForResponse(
			(response) =>
				response.request().method() === 'PATCH' &&
				new URL(response.url()).pathname === '/api/preferences/player'
		);

	await page.goto(`/tab/${ode.id}?playlist=${playlist}`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	// The next song's page is loaded as the pointer reaches its link.
	const next = page.getByRole('navigation', { name: 'Playlist' }).getByRole('link', {
		name: /^Next: /
	});
	const loaded = page.waitForResponse((response) =>
		response.url().includes(`/tab/${grace.id}/__data.json`)
	);
	await next.hover();
	await (await loaded).finished();
	const on = saved();
	await page.keyboard.press('n');
	await expect(metronome).toHaveAttribute('aria-pressed', 'true');
	await on;
	await next.click();
	await expect(page).toHaveURL(new RegExp(`/tab/${grace.id}\\?`));
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(metronome).toHaveAttribute('aria-pressed', 'true');

	// Once saved it is the server's, which another browser may change.
	const off = saved();
	await page.keyboard.press('n');
	await expect(metronome).toHaveAttribute('aria-pressed', 'false');
	await off;
	await page.getByRole('link', { name: 'Library' }).click();
	await expect(page).toHaveURL(/\/$/);
	expect(
		(await request.patch('/api/preferences/player', { data: { metronome: true } })).status()
	).toBe(200);
	await page.getByRole('link', { name: ode.title }).click();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(metronome).toHaveAttribute('aria-pressed', 'true');
});

test('remembers the mixer and the bars to loop after a reload', async ({ page, request }) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Mixer' }).click();
	const mixer = page.getByRole('dialog', { name: 'Mixer' });
	await mixer.getByRole('button', { name: 'Mute Bass' }).click();
	await mixer.getByRole('slider', { name: 'Volume: Lead Guitar' }).fill('40');
	await page.keyboard.press('Escape');
	// Into the third bar (four quarter notes of half a second a bar), then that
	// bar and the next. Each step starts from where the player says the cursor is.
	for (let beat = 1; beat <= 8; beat++) {
		await page.keyboard.press('ArrowRight');
		await expect(player(page)).toHaveAttribute('data-time', String(beat * 500));
	}
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	await page.keyboard.press('Shift+ArrowRight');
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '3-4');
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	expect(await (await request.get(`/api/tabs/${tab.id}/state`)).json()).toMatchObject({
		mixer: [
			{ volume: 40, mute: false, solo: false },
			{ volume: 100, mute: true, solo: false },
			{ volume: 100, mute: false, solo: false }
		],
		loop: { start: 2, end: 3 },
		looping: true
	});

	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-selection', '3-4');
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	// The cursor waits at the first of the bars, and they are drawn selected.
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	await expect(page.locator('.selection > div').first()).toBeVisible();
	await page.getByRole('button', { name: 'Mixer' }).click();
	await expect(mixer.getByRole('button', { name: 'Mute Bass' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(mixer.getByRole('slider', { name: 'Volume: Lead Guitar' })).toHaveValue('40');
	await page.keyboard.press('Escape');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(4300);
	await page.keyboard.press('Space');

	// Turning the loop off and dropping the bars is remembered too.
	await page.keyboard.press('l');
	await expect(player(page)).toHaveAttribute('data-loop', 'off');
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	expect(await (await request.get(`/api/tabs/${tab.id}/state`)).json()).toMatchObject({
		looping: false
	});
});

test('says when a change could not be saved, and saves it on Try again', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy');
	await open(page, tab.id);
	let down = true;
	await page.route(`**/api/tabs/${tab.id}/state`, (route) =>
		down && route.request().method() === 'PATCH'
			? route.fulfill({ status: 500, body: '' })
			: route.continue()
	);
	const notice = page.getByRole('alert').filter({ hasText: 'could not be saved' });
	await expect(notice).toHaveCount(0);
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	await page.getByRole('button', { name: '50%', exact: true }).click();
	await page.keyboard.press('Escape');
	await expect(notice).toBeVisible();
	await expect(player(page)).toHaveAttribute('data-save', 'error');
	// A later change waits with it.
	await page.keyboard.press('l');
	await expect(notice).toBeVisible();
	await expect(player(page)).toHaveAttribute('data-save', 'error');

	down = false;
	await notice.getByRole('button', { name: 'Try again' }).click();
	await expect(notice).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	expect(await (await request.get(`/api/tabs/${tab.id}/state`)).json()).toMatchObject({
		speed: 50,
		looping: true
	});
});

test('plays over plain http on a host that is not localhost', async ({
	page,
	request,
	baseURL
}) => {
	const tab = await upload(request, 'scarborough-fair');
	// playwright.config.ts maps tabster.test to this machine.
	const origin = `http://tabster.test:${new URL(baseURL!).port}`;
	await open(page, tab.id, origin);
	// No AudioWorklet here: alphaTab falls back to its ScriptProcessor output.
	expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
	expect(await page.evaluate(() => 'audioWorklet' in AudioContext.prototype)).toBe(false);

	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(500);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	expect(await effects(page)).toEqual([true, true]);

	// Saving works from this host too.
	await page.getByRole('button', { name: 'Pitch 0' }).click();
	await page.getByRole('button', { name: 'Pitch up' }).click();
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	expect(await (await request.get(`/api/tabs/${tab.id}/state`)).json()).toMatchObject({ pitch: 1 });
});
