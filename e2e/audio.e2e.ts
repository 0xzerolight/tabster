import * as alphaTab from '@coderline/alphatab';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Playing a tab against real audio, against the production build: attached
// audio files (generated here: clicks on a sine, never a recording), the
// sync editor, the practice tools on audio, the shared page, and YouTube.
// YouTube is never reached: its IFrame API script is answered by a fake
// whose player advances its own clock.

const fixture = (name: string) =>
	readFileSync(new URL(`./fixtures/${name}.alphatex`, import.meta.url), 'utf8');

let counter = 0;
const unique = () => `a2e${Date.now().toString(36)}${(counter++).toString(36)}`;

interface Uploaded {
	id: number;
	title: string;
}

/** Ode to Joy: 8 bars of 4/4 at 120 bpm, so bar n starts at 2(n-1) seconds. */
async function upload(
	request: APIRequestContext,
	name = 'ode-to-joy',
	change = (text: string) => text
): Promise<Uploaded> {
	const text = change(fixture(name)).replace(/\\title "([^"]*)"/, `\\title "$1 ${unique()}"`);
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: `${name}.alphatex`, mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	return (await response.json()) as Uploaded;
}

/** A mono 16-bit WAV: a quiet 220 Hz tone with a click every half second. */
function wav(seconds: number, sampleRate = 8000): Buffer {
	const samples = Math.round(seconds * sampleRate);
	const buffer = Buffer.alloc(44 + samples * 2);
	buffer.write('RIFF', 0);
	buffer.writeUInt32LE(36 + samples * 2, 4);
	buffer.write('WAVEfmt ', 8);
	buffer.writeUInt32LE(16, 16);
	buffer.writeUInt16LE(1, 20);
	buffer.writeUInt16LE(1, 22);
	buffer.writeUInt32LE(sampleRate, 24);
	buffer.writeUInt32LE(sampleRate * 2, 28);
	buffer.writeUInt16LE(2, 32);
	buffer.writeUInt16LE(16, 34);
	buffer.write('data', 36);
	buffer.writeUInt32LE(samples * 2, 40);
	const click = sampleRate / 2;
	for (let index = 0; index < samples; index++) {
		const t = index / sampleRate;
		const clicking = index % click < sampleRate * 0.02;
		const value =
			0.1 * Math.sin(2 * Math.PI * 220 * t) +
			(clicking ? 0.5 * Math.sin(2 * Math.PI * 1000 * t) : 0);
		buffer.writeInt16LE(Math.round(value * 32767), 44 + index * 2);
	}
	return buffer;
}

interface Attached {
	id: number;
	label: string;
	sync: { bar: number; occurrence: number; time: number }[];
}

async function attachFile(request: APIRequestContext, tabId: number, label: string, seconds = 30) {
	const response = await request.post(`/api/tabs/${tabId}/audio`, {
		multipart: {
			file: { name: 'take.wav', mimeType: 'audio/wav', buffer: wav(seconds) },
			label
		}
	});
	expect(response.status()).toBe(201);
	return (await response.json()) as Attached;
}

async function attachYouTube(request: APIRequestContext, tabId: number, id: string, label: string) {
	const response = await request.post(`/api/tabs/${tabId}/audio`, {
		data: { youtube: `https://www.youtube.com/watch?v=${id}`, label }
	});
	expect(response.status()).toBe(201);
	return (await response.json()) as Attached;
}

async function remember(request: APIRequestContext, tabId: number, state: object) {
	const response = await request.patch(`/api/tabs/${tabId}/state`, { data: state });
	expect(response.status()).toBe(200);
}

const player = (page: Page) => page.locator('.player');
const number = async (page: Page, name: string) =>
	Number((await player(page).getAttribute(`data-${name}`)) ?? '');

/** Opens a tab and waits until it is drawn and what plays is ready. */
async function open(page: Page, id: number) {
	await page.goto(`/tab/${id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	// alphaTab places its cursor an animation frame after the render (1×1 until then).
	await expect
		.poll(async () => (await page.locator('.at-cursor-bar').boundingBox())?.height ?? 0)
		.toBeGreaterThan(1);
}

/** Chooses a source in the player's source menu. */
async function choose(page: Page, label: string | RegExp) {
	await page.getByRole('button', { name: /^Audio source: / }).click();
	await page
		.getByRole('dialog', { name: 'Audio source' })
		.getByRole('button', { name: typeof label === 'string' ? new RegExp(`^${label}`) : label })
		.click();
}

/** The downloads, which the More menu shows in place of its rows. */
async function openDownloads(page: Page) {
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'More' })
		.getByRole('button', { name: 'Download' })
		.click();
	return page.getByRole('dialog', { name: 'Download' });
}

test.beforeEach(async ({ request }) => {
	const response = await request.patch('/api/preferences/player', {
		data: { metronome: false, countIn: false, layout: 'page', zoom: 100, audioVolume: 100 }
	});
	expect(response.status()).toBe(200);
});

test('attaches an audio file, plays the tab against it and back on the synth', async ({
	page,
	request
}) => {
	const tab = await upload(request);
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-audio-source', 'synth');

	await page.getByRole('button', { name: 'Audio source: Synth' }).click();
	await page.getByRole('button', { name: 'Attach or manage audio…' }).click();
	const dialog = page.getByRole('dialog', { name: 'Audio' });
	await dialog.getByRole('textbox', { name: 'Label' }).fill('Original');
	await dialog
		.getByLabel('Audio file')
		.setInputFiles({ name: 'take.wav', mimeType: 'audio/wav', buffer: wav(30) });
	await dialog.getByRole('button', { name: 'Attach', exact: true }).click();
	await expect(dialog.getByRole('textbox', { name: 'Label of Original' })).toBeVisible();
	await dialog.getByRole('button', { name: 'Close' }).click();
	const [attached] = (await (await request.get(`/api/tabs/${tab.id}/audio`)).json()) as Attached[];
	expect(attached.label).toBe('Original');

	await choose(page, 'Original');
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${attached.id}`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(page.getByRole('button', { name: 'Audio source: Original' })).toBeVisible();

	// The synthesizer's tools stay in view, off, and the source picker says why.
	for (const name of ['Pitch 0', 'Solo', 'Mute', 'Count-in', 'Metronome', 'Mixer']) {
		await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
	}
	await page.getByRole('button', { name: 'Audio source: Original' }).click();
	await expect(
		page.getByText('Pitch, solo, mute, count-in, metronome and mixer: synth only')
	).toBeVisible();
	await page.keyboard.press('Escape');
	// The audio downloads are made with the synth.
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'More' })
		.getByRole('button', { name: 'Download' })
		.click();
	const downloads = page.getByRole('dialog', { name: 'Download' });
	for (const name of ['WAV audio (.wav)', 'MP3 audio (.mp3)']) {
		await expect(downloads.getByRole('button', { name })).toBeDisabled();
	}
	await expect(downloads.getByText('Made with the synth: choose it as the source')).toHaveCount(2);
	await expect(downloads.getByRole('button', { name: 'Guitar Pro (.gp)' })).toBeEnabled();
	await page.keyboard.press('Escape');
	await page.keyboard.press('n');
	await expect(page.getByRole('button', { name: 'Metronome' })).toHaveAttribute(
		'aria-pressed',
		'false'
	);
	await expect(page.getByRole('slider', { name: 'Audio volume' })).toHaveValue('100');

	// The audio plays and the cursor follows it.
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect(player(page)).toHaveAttribute('data-bar', '1', { timeout: 10_000 });
	expect(await number(page, 'media-time')).toBeGreaterThan(1500);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	const paused = await number(page, 'media-time');
	expect(Math.abs((await number(page, 'time')) - paused)).toBeLessThan(250);

	// Back on the synth, at the same place, with its tools.
	await choose(page, 'Synth');
	await expect(player(page)).toHaveAttribute('data-audio-source', 'synth');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-bar', '1');
	await expect(page.getByRole('button', { name: 'Count-in', exact: true })).toBeEnabled();
	await expect(page.getByRole('slider', { name: 'Audio volume' })).toHaveCount(0);
	const again = await openDownloads(page);
	await expect(again.getByText('The whole song at 100% speed')).toHaveCount(2);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(paused + 300);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
});

test('a running audio download shows outside the menu, is cancelled there and says why it failed', async ({
	page,
	request
}) => {
	const tab = await upload(request);
	await open(page, tab.id);
	// The workers that render the song, which cannot get on without its sounds.
	const rendering = () =>
		page.workers().filter((worker) => worker.url().includes('synth-export')).length;
	await page.route('**/sounds/*.sf3', () => {});
	await (await openDownloads(page)).getByRole('button', { name: 'WAV audio (.wav)' }).click();
	const making = page.getByText('Making the WAV audio file… 0%');
	await expect(making).toBeVisible();
	await expect.poll(rendering).toBe(1);

	// The menu closes; the download goes on, and the menu still knows of it.
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'Download' })).toHaveCount(0);
	await expect(making).toBeVisible();
	const menu = await openDownloads(page);
	await expect(menu.getByText('Making… 0%')).toBeVisible();
	await expect(menu.getByRole('button', { name: 'MP3 audio (.mp3)' })).toBeDisabled();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(making).toHaveCount(0);
	await expect.poll(rendering).toBe(0);

	// What went wrong shows there too, with the menu closed.
	await page.unroute('**/sounds/*.sf3');
	let fail = () => {};
	const failing = new Promise<void>((resolve) => (fail = resolve));
	await page.route('**/sounds/*.sf3', async (route) => {
		await failing;
		await route.fulfill({ status: 500 });
	});
	await (await openDownloads(page)).getByRole('button', { name: 'MP3 audio (.mp3)' }).click();
	await page.keyboard.press('Escape');
	await expect(page.getByText('Making the MP3 audio file… 0%')).toBeVisible();
	fail();
	const failure = page.getByRole('alert');
	await expect(failure).toContainText('The MP3 audio file could not be made:');
	await expect.poll(rendering).toBe(0);
	await failure.getByRole('button', { name: 'Dismiss' }).click();
	await expect(failure).toHaveCount(0);

	// Leaving the tab stops it.
	await page.unroute('**/sounds/*.sf3');
	await page.route('**/sounds/*.sf3', () => {});
	await (await openDownloads(page)).getByRole('button', { name: 'WAV audio (.wav)' }).click();
	await expect.poll(rendering).toBe(1);
	await page.keyboard.press('Escape');
	await page.getByRole('link', { name: 'Library', exact: true }).click();
	await expect(player(page)).toHaveCount(0);
	await expect.poll(rendering).toBe(0);
});

test('remembers the source, and the editor plays the synth', async ({ page, request }) => {
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Backing track');
	await open(page, tab.id);
	await choose(page, 'Backing track');
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
	await expect
		.poll(
			async () =>
				((await (await request.get(`/api/tabs/${tab.id}/state`)).json()) as { source: string })
					.source
		)
		.toBe(`audio:${audio.id}`);

	await page.reload();
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);

	// The editor plays the synth while it is open; closing it brings the audio back.
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(player(page)).toHaveAttribute('data-audio-source', 'synth');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await page.getByRole('button', { name: 'Audio source: Synth' }).click();
	const menu = page.getByRole('dialog', { name: 'Audio source' });
	await expect(menu.getByText('The editor plays the synth.')).toBeVisible();
	await expect(menu.getByRole('button', { name: /^Backing track/ })).toBeDisabled();
	await page.keyboard.press('Escape');
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });

	// Removing the playing source leaves the synth.
	page.once('dialog', (confirm) => void confirm.accept());
	await page.getByRole('button', { name: 'Audio source: Backing track' }).click();
	await page.getByRole('button', { name: 'Attach or manage audio…' }).click();
	await page.getByRole('button', { name: 'Remove Backing track' }).click();
	await expect(
		page.getByRole('dialog', { name: 'Audio' }).getByText('No audio attached yet.')
	).toBeVisible();
	await expect(player(page)).toHaveAttribute('data-audio-source', 'synth');
	expect(await (await request.get(`/api/tabs/${tab.id}/audio`)).json()).toEqual([]);
});

test('a tab with a pack of sounds plays on the synth after real audio, and in the editor', async ({
	page,
	request
}) => {
	// Frère Jacques has a piano, whose sounds are a pack beside the SoundFont.
	const tab = await upload(request, 'frere-jacques');
	const audio = await attachFile(request, tab.id, 'Backing track');
	await remember(request, tab.id, { source: `audio:${audio.id}` });
	const sounds: string[] = [];
	page.on('request', (asked) => {
		const path = new URL(asked.url()).pathname;
		if (path.endsWith('.sf3')) sounds.push(path);
	});
	const plays = async () => {
		await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
		const from = await number(page, 'time');
		await page.getByRole('button', { name: 'Play', exact: true }).click();
		await expect(player(page)).toHaveAttribute('data-playback', 'playing');
		await expect.poll(() => number(page, 'time')).toBeGreaterThan(from + 300);
		await page.getByRole('button', { name: 'Pause', exact: true }).click();
		await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	};

	// The recording plays: no synthesizer, so none of its sounds are fetched.
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
	expect(sounds).toEqual([]);

	// A synthesizer made later gets the SoundFont, the clicks and the pack.
	await choose(page, 'Synth');
	await expect(player(page)).toHaveAttribute('data-audio-source', 'synth');
	await plays();
	expect(new Set(sounds).size).toBe(3);

	// Back on the recording, the editor makes another synthesizer.
	await choose(page, 'Backing track');
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await page.getByRole('button', { name: /Track:/ }).click();
	await page
		.getByRole('dialog', { name: 'Tracks' })
		.getByRole('button', { name: /Guitar/ })
		.click();
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(player(page)).toHaveAttribute('data-audio-source', 'synth');
	await plays();
});

test('syncs the audio: bar 1, points marked while listening, nudged and deleted', async ({
	page,
	request
}) => {
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Original');
	await remember(request, tab.id, { source: `audio:${audio.id}`, speed: 100 });
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
	const saved = async () =>
		((await (await request.get(`/api/tabs/${tab.id}/audio/${audio.id}`)).json()) as Attached).sync;

	// Without sync points bar 1 is at 0:00 at the tab's tempo: bar 3 at 4 s.
	for (let beat = 0; beat < 8; beat++) await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	await expect.poll(() => number(page, 'media-time')).toBeCloseTo(4000, -1);

	await page.getByRole('button', { name: 'Sync', exact: true }).click();
	const editor = page.getByRole('region', { name: 'Sync editor' });
	const barOne = editor.getByRole('spinbutton', { name: 'Bar 1 starts at (seconds)' });
	await expect(barOne).toHaveValue('0.000');
	await barOne.fill('1');
	await barOne.press('Enter');
	await expect(player(page)).toHaveAttribute('data-sync-count', '1');
	// The paused audio moves with the cursor's bar: bar 3 is now at 5 s.
	await expect.poll(() => number(page, 'media-time')).toBeCloseTo(5000, -1);
	await editor.getByRole('button', { name: 'Bar 1 later' }).click();
	await expect.poll(() => number(page, 'media-time')).toBeCloseTo(5010, -1);
	await expect(barOne).toHaveValue('1.010');
	await expect.poll(saved).toEqual([{ bar: 0, occurrence: 0, time: 1010 }]);

	// "Bar starts now" while the audio plays marks the barline nearest the cursor.
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-bar', '3', { timeout: 10_000 });
	await editor.getByRole('button', { name: 'Bar starts now' }).click();
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-sync-count', '2');
	const points = editor.getByRole('list', { name: 'Sync points' }).getByRole('listitem');
	await expect(points).toHaveCount(1);
	await expect.poll(async () => (await saved()).length).toBe(2);
	const marked = (await saved()).find((point) => point.bar > 0);
	expect(marked?.bar).toBeGreaterThanOrEqual(3);
	expect(marked?.bar).toBeLessThanOrEqual(4);
	// The audio follows the tab's timing, so the mark lands near the bar's own time.
	expect(Math.abs(marked!.time - (1010 + marked!.bar * 2000))).toBeLessThan(400);

	// Nudged and typed; the list keeps them in bar order.
	const name = `Bar ${marked!.bar + 1}`;
	await editor.getByRole('button', { name: `${name} later` }).click();
	await expect
		.poll(async () => (await saved()).find((point) => point.bar > 0)?.time)
		.toBe(marked!.time + 10);
	const time = editor.getByRole('spinbutton', { name: `${name} starts at (seconds)` });
	await time.fill(((1010 + marked!.bar * 2000 + 500) / 1000).toFixed(3));
	await time.press('Enter');
	await expect
		.poll(async () => (await saved()).find((point) => point.bar > 0)?.time)
		.toBe(1010 + marked!.bar * 2000 + 500);
	await expect(player(page)).toHaveAttribute('data-sync-save', 'idle');

	// Reloaded, the points are the source's, from the server.
	await page.reload();
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-sync-count', '2');
	await page.getByRole('button', { name: 'Sync', exact: true }).click();
	await expect(barOne).toHaveValue('1.010');
	await editor.getByRole('button', { name: `Delete ${name}` }).click();
	await expect(player(page)).toHaveAttribute('data-sync-count', '1');
	await expect(editor.getByText('No more points')).toBeVisible();
	await expect.poll(saved).toEqual([{ bar: 0, occurrence: 0, time: 1010 }]);
	await editor.getByRole('button', { name: 'Done' }).click();
	await expect(editor).toHaveCount(0);

	// A Guitar Pro download keeps the file's own sync points (none), not the source's.
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'More' })
		.getByRole('button', { name: 'Download' })
		.click();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page
			.getByRole('dialog', { name: 'Download' })
			.getByRole('button', { name: /^Guitar Pro/ })
			.click()
	]);
	const exported = alphaTab.importer.ScoreLoader.loadScoreFromBytes(
		new Uint8Array(readFileSync(await download.path()))
	);
	expect(exported.exportFlatSyncPoints()).toEqual([]);
	await expect(player(page)).toHaveAttribute('data-sync-count', '1');
});

test('Undo in the sync editor takes back each change, the last one first', async ({
	page,
	request
}) => {
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Original');
	const url = `/api/tabs/${tab.id}/audio/${audio.id}`;
	const saved = async () => ((await (await request.get(url)).json()) as Attached).sync;
	const placed = [
		{ bar: 0, occurrence: 0, time: 500 },
		{ bar: 1, occurrence: 0, time: 2400 },
		{ bar: 2, occurrence: 0, time: 4600 }
	];
	expect((await request.patch(url, { data: { sync: placed } })).status()).toBe(200);
	await remember(request, tab.id, { source: `audio:${audio.id}`, speed: 100 });
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Sync', exact: true }).click();
	const editor = page.getByRole('region', { name: 'Sync editor' });
	const undo = editor.getByRole('button', { name: 'Undo' });
	await expect(undo).toBeDisabled();

	// "Bar 1 starts now" pressed in bar 5 leaves none of the points before it.
	const bar = await page.locator('.at-cursor-bar').boundingBox();
	await page.mouse.click(bar!.x + bar!.width * 4.5, bar!.y + bar!.height / 2);
	await expect.poll(() => number(page, 'media-time')).toBeGreaterThan(6000);
	await editor.getByRole('button', { name: 'Bar 1 starts now' }).click();
	await expect(player(page)).toHaveAttribute('data-sync-count', '1');
	await expect.poll(async () => (await saved()).length).toBe(1);
	const barOne = editor.getByRole('spinbutton', { name: 'Bar 1 starts at (seconds)' });
	const marked = Number(await barOne.inputValue());
	await editor.getByRole('button', { name: 'Bar 1 later' }).click();
	await expect(barOne).toHaveValue((marked + 0.01).toFixed(3));
	// Typing the time it has is no change.
	await barOne.fill(String(marked + 0.01));
	await barOne.press('Enter');

	await undo.click();
	await expect(barOne).toHaveValue(marked.toFixed(3));
	await undo.click();
	await expect(player(page)).toHaveAttribute('data-sync-count', '3');
	await expect(barOne).toHaveValue('0.500');
	await expect(undo).toBeDisabled();
	await expect.poll(saved).toEqual(placed);
});

test('sync points changed in another window are shown, not saved over', async ({
	page,
	request
}) => {
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Original');
	const url = `/api/tabs/${tab.id}/audio/${audio.id}`;
	const saved = async () => ((await (await request.get(url)).json()) as Attached).sync;
	await remember(request, tab.id, { source: `audio:${audio.id}`, speed: 100 });
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Sync', exact: true }).click();
	const editor = page.getByRole('region', { name: 'Sync editor' });
	const barOne = editor.getByRole('spinbutton', { name: 'Bar 1 starts at (seconds)' });
	const later = editor.getByRole('button', { name: 'Bar 1 later' });
	// Two saves of its own, one after the other, are no conflict.
	for (const time of [10, 20]) {
		await later.click();
		await expect.poll(async () => (await saved())[0]?.time).toBe(time);
		await expect(player(page)).toHaveAttribute('data-sync-save', 'idle');
	}

	const elsewhere = [
		{ bar: 0, occurrence: 0, time: 500 },
		{ bar: 2, occurrence: 0, time: 4600 }
	];
	expect((await request.patch(url, { data: { sync: elsewhere } })).status()).toBe(200);
	await later.click();
	await expect(player(page)).toHaveAttribute('data-sync-save', 'conflict');
	await expect(editor.getByRole('status')).toHaveText(/changed in another window/);
	await expect(player(page)).toHaveAttribute('data-sync-count', '2');
	await expect(barOne).toHaveValue('0.500');
	expect(await saved()).toEqual(elsewhere);

	// From there it goes on.
	await later.click();
	await expect.poll(async () => (await saved()).map((point) => point.time)).toEqual([510, 4600]);
	await expect(player(page)).toHaveAttribute('data-sync-save', 'idle');
});

test('sync points follow their bars into a revision saved from the editor', async ({
	page,
	request
}) => {
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Original');
	const saved = async () =>
		((await (await request.get(`/api/tabs/${tab.id}/audio/${audio.id}`)).json()) as Attached).sync;
	const patched = await request.patch(`/api/tabs/${tab.id}/audio/${audio.id}`, {
		data: {
			sync: [
				{ bar: 0, occurrence: 0, time: 500 },
				{ bar: 2, occurrence: 0, time: 4500 }
			]
		}
	});
	expect(patched.status()).toBe(200);
	await remember(request, tab.id, { source: `audio:${audio.id}`, speed: 100 });
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-sync-count', '2');

	// A new bar before the first, saved as revision 2: every point is one bar later.
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(player(page)).toHaveAttribute('data-caret', /^1:/);
	await page.keyboard.press('Shift+Insert');
	await expect(player(page)).toHaveAttribute('data-bar-count', '9');
	const toolbar = page.getByRole('region', { name: 'Tab editor' });
	await toolbar.getByRole('button', { name: 'Save revision' }).click();
	await page
		.getByRole('dialog', { name: 'Save revision' })
		.getByRole('button', { name: 'Save as revision 2' })
		.click();
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	expect(await saved()).toEqual([
		{ bar: 1, occurrence: 0, time: 500 },
		{ bar: 3, occurrence: 0, time: 4500 }
	]);

	// The open player has them on the new bars too, without a reload.
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await page.getByRole('button', { name: 'Sync', exact: true }).click();
	const editor = page.getByRole('region', { name: 'Sync editor' });
	const starts = (bar: number) =>
		editor.getByRole('spinbutton', { name: `Bar ${bar} starts at (seconds)` });
	await expect(starts(2)).toHaveValue('0.500');
	await expect(starts(4)).toHaveValue('4.500');
	await expect(starts(3)).toHaveCount(0);
	// The cursor on the new bar 4 puts the audio where the old bar 3 started.
	for (let beat = 0; beat < 9; beat++) await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-bar', '3');
	await expect.poll(() => number(page, 'media-time')).toBeCloseTo(4500, -1);
});

test('speed, loop and seeking work on audio', async ({ page, request }) => {
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Original');
	await remember(request, tab.id, { source: `audio:${audio.id}`, speed: 100 });
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);

	// A click on a beat seeks the audio there.
	const bar = await page.locator('.at-cursor-bar').boundingBox();
	await page.mouse.click(bar!.x + bar!.width * 2.5, bar!.y + bar!.height / 2);
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	expect(await number(page, 'media-time')).toBeGreaterThanOrEqual(4000);
	expect(await number(page, 'media-time')).toBeLessThan(6000);
	await page.keyboard.press('Backspace');
	await expect.poll(() => number(page, 'media-time')).toBe(0);

	// The speed is the audio's playback rate.
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	await page.getByRole('button', { name: '200%' }).click();
	await page.keyboard.press('Escape');
	await expect(player(page)).toHaveAttribute('data-media-rate', '2');

	// Bars 1-2 looped at double speed: the audio wraps to bar 1.
	await page.keyboard.press('Shift+ArrowRight');
	await page.keyboard.press('Shift+ArrowRight');
	await expect(player(page)).toHaveAttribute('data-selection', '1-2');
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await page.evaluate(() => {
		const element = document.querySelector('.player')!;
		const seen: number[] = [];
		(window as unknown as { seenBars: number[] }).seenBars = seen;
		new MutationObserver(() => seen.push(Number(element.getAttribute('data-bar')))).observe(
			element,
			{ attributes: true, attributeFilter: ['data-bar'] }
		);
	});
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-bar', '1');
	await expect(player(page)).toHaveAttribute('data-bar', '0', { timeout: 5_000 });
	await expect(player(page)).toHaveAttribute('data-bar', '1');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	const seen = await page.evaluate(() => (window as unknown as { seenBars: number[] }).seenBars);
	expect(Math.max(...seen)).toBeLessThanOrEqual(2);
	expect(await number(page, 'media-time')).toBeLessThan(4500);

	// The volume slider is the audio's, remembered for every tab.
	await page.getByRole('slider', { name: 'Audio volume' }).fill('40');
	await expect
		.poll(
			async () =>
				((await (await request.get('/api/preferences/player')).json()) as { audioVolume: number })
					.audioVolume
		)
		.toBe(40);
});

test('pausing while bars play for the second time leaves the recording there', async ({
	page,
	request
}) => {
	const tab = await upload(request, 'ode-to-joy', (text) =>
		text.replace(
			':4 0.1 0.1 1.1 3.1 | 3.1 1.1 0.1 3.2 |',
			'\\ro :4 0.1 0.1 1.1 3.1 | \\rc 2 3.1 1.1 0.1 3.2 |'
		)
	);
	const audio = await attachFile(request, tab.id, 'Original');
	await remember(request, tab.id, { source: `audio:${audio.id}` });
	await open(page, tab.id);
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect.poll(() => number(page, 'media-time'), { timeout: 10_000 }).toBeGreaterThan(4700);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	expect(await number(page, 'media-time')).toBeGreaterThan(4400);
	expect(await number(page, 'time')).toBeGreaterThan(4400);
	expect(await number(page, 'bar')).toBeLessThan(2);
});

test('a recording speeds up while looping, also where it ends before the bars do', async ({
	page,
	request
}) => {
	// 5 seconds of the tab's 16: it ends in the middle of bar 3.
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Short', 5);
	const trainer = { start: 150, target: 200, step: 25, every: 1 };
	expect((await request.patch('/api/preferences/player', { data: { trainer } })).ok()).toBe(true);
	for (const loop of [
		{ start: 0, end: 0 },
		{ start: 1, end: 2 }
	]) {
		await remember(request, tab.id, {
			source: `audio:${audio.id}`,
			speed: 100,
			loop,
			looping: true
		});
		await open(page, tab.id);
		await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
		await expect(player(page)).toHaveAttribute('data-bar', String(loop.start));
		await page.getByRole('button', { name: 'Speed 100%' }).click();
		await page.getByRole('checkbox', { name: 'Speed up while looping' }).check();
		await expect(player(page)).toHaveAttribute('data-media-rate', '1.5');
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'Play', exact: true }).click();
		await expect(player(page)).toHaveAttribute('data-trainer', '175:0', { timeout: 10_000 });
		await expect(player(page)).toHaveAttribute('data-trainer', '200:0', { timeout: 10_000 });
		await expect(player(page)).toHaveAttribute('data-media-rate', '2');
		await expect(player(page)).toHaveAttribute('data-playback', 'playing');
		await page.getByRole('button', { name: 'Pause', exact: true }).click();
		// The page saves the speed the trainer reached a moment after it: the
		// next round's state must be written after that, not under it.
		await expect(player(page)).toHaveAttribute('data-save', 'idle');
	}
});

/** Records every bar the cursor is in from now on; read with `seenBars`. */
async function watchBars(page: Page) {
	await page.evaluate(() => {
		const element = document.querySelector('.player')!;
		const seen: number[] = [];
		(window as unknown as { seenBars: number[] }).seenBars = seen;
		new MutationObserver(() => seen.push(Number(element.getAttribute('data-bar')))).observe(
			element,
			{ attributes: true, attributeFilter: ['data-bar'] }
		);
	});
}

const seenBars = (page: Page) =>
	page.evaluate(() => (window as unknown as { seenBars: number[] }).seenBars);

test('a recording shorter than the tab loops, and stops at the start, at its own end', async ({
	page,
	request
}) => {
	// 5 seconds of the tab's 16: it ends in the middle of bar 3.
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Short', 5);
	await remember(request, tab.id, { source: `audio:${audio.id}`, speed: 100 });
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);

	// Looping without a selection: from the recording's end to bar 1, still playing.
	await page.getByRole('button', { name: 'Loop', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await watchBars(page);
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect
		.poll(() => seenBars(page), { timeout: 20_000 })
		.toEqual(expect.arrayContaining([1, 2, 0]));
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect(player(page)).toHaveAttribute('data-bar', '1', { timeout: 10_000 });
	await page.getByRole('button', { name: 'Loop', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-loop', 'off');

	// Without the loop it stops there, back at the start.
	await expect(player(page)).toHaveAttribute('data-playback', 'stopped', { timeout: 20_000 });
	await expect(player(page)).toHaveAttribute('data-bar', '0');
	expect(await number(page, 'media-time')).toBe(0);
	// Bars 1 and 2 of each pass, and part of bar 3; never past it.
	expect(await seenBars(page)).toEqual([1, 2, 0, 1, 2, 0]);

	// Bars 2 to 4 selected: from the recording's end to bar 2, not to bar 1.
	await remember(request, tab.id, { loop: { start: 1, end: 3 }, looping: true });
	await page.reload();
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-selection', '2-4');
	await expect(player(page)).toHaveAttribute('data-bar', '1');
	await watchBars(page);
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect.poll(() => seenBars(page), { timeout: 20_000 }).toEqual([2, 1, 2]);
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
});

test('Play past the end of a recording is the end of the song, not its start', async ({
	page,
	request
}) => {
	// 5 seconds of the tab's 16: a click further on puts the cursor past it.
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Short', 5);
	await remember(request, tab.id, { source: `audio:${audio.id}`, speed: 100 });
	await open(page, tab.id);
	const { x, y, width, height } = (await page.locator('.at-cursor-bar').boundingBox())!;
	const past = async () => {
		await page.mouse.click(x + width * 4.5, y + height / 2);
		await expect.poll(() => number(page, 'time')).toBeGreaterThan(5000);
	};

	await past();
	await watchBars(page);
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-bar', '0');
	await expect(player(page)).toHaveAttribute('data-playback', 'stopped');
	expect(await number(page, 'media-time')).toBe(0);
	expect(await seenBars(page)).toEqual([0]);

	// With the loop on, playing goes on from bar 1.
	await past();
	await page.getByRole('button', { name: 'Loop', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-loop', 'on');
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-bar', '0');
	await expect(player(page)).toHaveAttribute('data-bar', '1', { timeout: 10_000 });
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
});

test('in a playlist the next song starts when a recording ends before its tab', async ({
	page,
	request
}) => {
	const tab = await upload(request);
	const next = await upload(request, 'frere-jacques');
	const audio = await attachFile(request, tab.id, 'Short', 1);
	await remember(request, tab.id, { source: `audio:${audio.id}`, speed: 100 });
	const created = await request.post('/api/playlists', { data: { name: `Short ${unique()}` } });
	const { id: playlist } = (await created.json()) as { id: number };
	for (const { id } of [tab, next]) {
		const added = await request.post(`/api/playlists/${playlist}/tabs`, { data: { tabId: id } });
		expect(added.status()).toBe(201);
	}

	await page.goto(`/tab/${tab.id}?playlist=${playlist}`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`/tab/${next.id}\\?playlist=${playlist}$`), {
		timeout: 15_000
	});
	await expect(player(page)).toHaveAttribute('data-playback', 'playing', { timeout: 15_000 });
});

test('the cursor stays when the source changes again before the last one is ready', async ({
	page,
	request
}) => {
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Original');
	await remember(request, tab.id, { source: `audio:${audio.id}`, speed: 100 });
	// A synth whose sounds do not arrive is never ready.
	await page.route('**/sounds/*.sf3', () => {});
	await open(page, tab.id);
	const bar = await page.locator('.at-cursor-bar').boundingBox();
	await page.mouse.click(bar!.x + bar!.width * 2.5, bar!.y + bar!.height / 2);
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	const time = await number(page, 'time');
	expect(time).toBeGreaterThanOrEqual(4000);

	await choose(page, 'Synth');
	await expect(player(page)).toHaveAttribute('data-audio-source', 'synth');
	await expect(player(page)).toHaveAttribute('data-audio', 'loading');
	await choose(page, 'Original');
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-bar', '2');
	await expect(player(page)).toHaveAttribute('data-time', String(time));
	await expect(player(page)).toHaveAttribute('data-media-time', String(time));
});

test('leaving a tab while the editor closes leaves its player alone', async ({ page, request }) => {
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Original');
	await remember(request, tab.id, { source: `audio:${audio.id}` });
	await page.goto('/');
	await page.getByRole('link', { name: tab.title }).click();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await page.keyboard.press('7');
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');

	// Closing loads the saved revision, which arrives only once the tab is left.
	let arrive = () => {};
	const left = new Promise<void>((resolve) => (arrive = resolve));
	await page.route(`**/api/tabs/${tab.id}/file`, async (route) => {
		await left;
		await route.continue();
	});
	const asked = page.waitForRequest(`**/api/tabs/${tab.id}/file`);
	await page.keyboard.press('e');
	await asked;
	await page.goBack();
	await expect(player(page)).toHaveCount(0);
	const errors: Error[] = [];
	page.on('pageerror', (error) => errors.push(error));
	const arrived = page.waitForResponse(`**/api/tabs/${tab.id}/file`);
	arrive();
	await (await arrived).finished();
	// The page has taken the file in by the time it has asked for something else.
	await page.evaluate(async () => {
		await (await fetch('/healthz')).text();
		await new Promise((resolve) => setTimeout(resolve));
	});
	expect(errors).toEqual([]);
});

test('a share link offers the attached audio, from the share link only', async ({
	request,
	browser
}) => {
	const tab = await upload(request);
	const audio = await attachFile(request, tab.id, 'Original');
	const share = await request.post(`/api/tabs/${tab.id}/share`);
	const { token } = (await share.json()) as { token: string };
	const stateBefore: unknown = await (await request.get(`/api/tabs/${tab.id}/state`)).json();

	const visitor = await browser.newContext();
	const shared = await visitor.newPage();
	const requested: string[] = [];
	shared.on('request', (sent) => requested.push(new URL(sent.url()).pathname));
	await shared.goto(`/s/${token}`);
	await expect(player(shared)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await choose(shared, 'Original');
	await expect(player(shared)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
	await expect(player(shared)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(shared.getByRole('button', { name: 'Sync', exact: true })).toHaveCount(0);
	await expect(shared.getByRole('button', { name: 'Attach or manage audio…' })).toHaveCount(0);
	await shared.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(shared)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(shared, 'media-time')).toBeGreaterThan(500);
	await shared.getByRole('button', { name: 'Pause', exact: true }).click();

	expect(requested).toContain(`/s/${token}/audio/${audio.id}`);
	expect(requested.filter((path) => path.startsWith('/api/'))).toEqual([]);
	expect(
		requested.filter(
			(path) => !/^\/(_app|font|sounds)\//.test(path) && !path.startsWith(`/s/${token}`)
		)
	).toEqual([]);
	expect(await (await request.get(`/api/tabs/${tab.id}/state`)).json()).toEqual(stateBefore);
	await visitor.close();
});

test('plays the audio a Guitar Pro file carries on its own, with its sync points', async ({
	page,
	request
}) => {
	// A Guitar Pro file with a recording and bar 1 at 0.5 s, as Guitar Pro 8 saves one.
	const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
		fixture('ode-to-joy').replace(/\\title "([^"]*)"/, `\\title "$1 ${unique()}"`)
	);
	score.backingTrack = new alphaTab.model.BackingTrack();
	score.backingTrack.rawAudioFile = new Uint8Array(wav(30));
	score.applyFlatSyncPoints([
		{ barIndex: 0, barOccurence: 0, barPosition: 0, millisecondOffset: 500 }
	]);
	const bytes = new alphaTab.exporter.Gp7Exporter().export(score, null);
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'ode.gp', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) }
		}
	});
	expect(response.status()).toBe(201);
	const tab = (await response.json()) as Uploaded;

	// Nothing chosen yet: the file's own audio plays, and nothing is saved for it.
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-audio-source', 'builtin');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	expect(await (await request.get(`/api/tabs/${tab.id}/state`)).json()).not.toHaveProperty(
		'source'
	);
	// The file's sync points: bar 1 is half a second in. They are not edited here.
	await expect.poll(() => number(page, 'media-time')).toBeCloseTo(500, -1);
	await expect(page.getByRole('button', { name: 'Sync', exact: true })).toHaveCount(0);
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-bar', '1', { timeout: 10_000 });
	expect(await number(page, 'media-time')).toBeGreaterThan(2000);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');

	// The synth, once chosen, stays chosen.
	await choose(page, 'Synth');
	await expect(player(page)).toHaveAttribute('data-audio-source', 'synth');
	await expect
		.poll(
			async () =>
				((await (await request.get(`/api/tabs/${tab.id}/state`)).json()) as { source?: string })
					.source
		)
		.toBe('synth');
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-audio-source', 'synth');
});

// A stand-in for YouTube's IFrame Player API: one player per video, whose
// clock runs while it plays, at its rate. Video "blockedVid0" fails with
// error 150 (embedding refused), as YouTube reports it.
const FAKE_IFRAME_API = `(() => {
	const PLAYING = 1, PAUSED = 2, CUED = 5;
	class Player {
		constructor(element, options) {
			this.options = options;
			this.state = CUED;
			this.base = 0;
			this.since = 0;
			this.rate = 1;
			this.volume = 100;
			const frame = document.createElement('iframe');
			frame.title = 'YouTube video ' + options.videoId;
			element.replaceWith(frame);
			this.frame = frame;
			window.fakeYouTube = this;
			setTimeout(() => {
				if (options.videoId === 'blockedVid0') options.events.onError({ data: 150, target: this });
				else options.events.onReady({ target: this });
			}, 50);
		}
		now() {
			return this.state === PLAYING
				? this.base + ((performance.now() - this.since) / 1000) * this.rate
				: this.base;
		}
		emit(name, data) {
			setTimeout(() => this.options.events[name]?.({ data, target: this }), 0);
		}
		setState(state) {
			this.state = state;
			this.emit('onStateChange', state);
		}
		getCurrentTime() { return this.now(); }
		getDuration() { return 60; }
		getPlayerState() { return this.state; }
		getAvailablePlaybackRates() { return [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]; }
		getPlaybackRate() { return this.rate; }
		setPlaybackRate(rate) {
			if (rate === this.rate) return;
			this.base = this.now();
			this.since = performance.now();
			this.rate = rate;
			this.emit('onPlaybackRateChange', rate);
		}
		setVolume(volume) { this.volume = volume; }
		seekTo(seconds) {
			this.base = seconds;
			this.since = performance.now();
			// As on YouTube, a seek starts a video that is not paused.
			if (this.state !== PLAYING && this.state !== PAUSED) this.setState(PLAYING);
		}
		playVideo() {
			if (this.state === PLAYING) return;
			this.base = this.now();
			this.since = performance.now();
			this.setState(PLAYING);
		}
		pauseVideo() {
			if (this.state !== PLAYING) return;
			this.base = this.now();
			this.setState(PAUSED);
		}
		destroy() { this.frame.remove(); }
	}
	window.YT = { Player };
	window.onYouTubeIframeAPIReady?.();
})();`;

/** Serves the fake API for YouTube's script and refuses anything else from YouTube. */
async function fakeYouTube(page: Page) {
	const loads: string[] = [];
	await page.route('https://www.youtube.com/iframe_api', (route) => {
		loads.push(route.request().url());
		return route.fulfill({ contentType: 'text/javascript', body: FAKE_IFRAME_API });
	});
	await page.route(
		/^https?:\/\/([^/]+\.)?(youtube|youtube-nocookie|ytimg|googlevideo)\.com\//,
		(route) =>
			route.request().url() === 'https://www.youtube.com/iframe_api'
				? route.fallback()
				: route.abort()
	);
	return loads;
}

test('plays against a YouTube video: loaded on demand, speeds snapped, cursor follows', async ({
	page,
	request
}) => {
	const tab = await upload(request);
	const video = await attachYouTube(request, tab.id, 'tabsterTest', 'Playthrough');
	await remember(request, tab.id, { source: 'synth', speed: 85 });
	const loads = await fakeYouTube(page);
	await open(page, tab.id);
	await expect(page.getByRole('region', { name: 'Video' })).toBeHidden();
	expect(loads).toEqual([]);

	await choose(page, 'Playthrough');
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${video.id}`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	expect(loads).toHaveLength(1);
	await expect(
		page.getByRole('region', { name: 'Video' }).locator('iframe[title="YouTube video tabsterTest"]')
	).toBeVisible();

	// 85% is not a YouTube rate: the nearest, 75%, plays and is remembered.
	await expect(player(page)).toHaveAttribute('data-speed', '75');
	await expect(player(page)).toHaveAttribute('data-media-rate', '0.75');
	expect(
		await page.evaluate(
			() => (window as unknown as { fakeYouTube: { rate: number } }).fakeYouTube.rate
		)
	).toBe(0.75);
	await expect
		.poll(
			async () =>
				((await (await request.get(`/api/tabs/${tab.id}/state`)).json()) as { speed: number }).speed
		)
		.toBe(75);
	await page.getByRole('button', { name: 'Speed 75%' }).click();
	const speeds = page.getByRole('dialog', { name: 'Playback speed' });
	await expect(speeds.getByText('YouTube plays these speeds only.')).toBeVisible();
	// It cannot speed up by the percent.
	await expect(speeds.getByRole('checkbox', { name: 'Speed up while looping' })).toBeDisabled();
	await expect(speeds.getByText('Not with a YouTube video')).toBeVisible();
	await expect(speeds.getByRole('group', { name: 'Preset speeds' }).getByRole('button')).toHaveText(
		['25%', '50%', '75%', '100%', '125%', '150%', '175%', '200%']
	);
	await speeds.getByRole('button', { name: '200%' }).click();
	await page.keyboard.press('Escape');
	await expect(player(page)).toHaveAttribute('data-media-rate', '2');

	// It plays; the cursor follows the video's clock.
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect(player(page)).toHaveAttribute('data-bar', '2', { timeout: 10_000 });
	expect(await number(page, 'media-time')).toBeGreaterThan(4000);

	// A rate chosen in YouTube's own menu becomes the speed.
	await page.evaluate(() =>
		(
			window as unknown as { fakeYouTube: { setPlaybackRate(rate: number): void } }
		).fakeYouTube.setPlaybackRate(1.5)
	);
	await expect(player(page)).toHaveAttribute('data-speed', '150');

	// Paused in YouTube's own controls, the player pauses too.
	await page.evaluate(() =>
		(window as unknown as { fakeYouTube: { pauseVideo(): void } }).fakeYouTube.pauseVideo()
	);
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	const at = await number(page, 'media-time');
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect.poll(() => number(page, 'media-time')).toBeGreaterThan(at + 300);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();

	// Back on the synth the video goes, and every speed is offered again.
	await choose(page, 'Synth');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(page.getByRole('region', { name: 'Video' })).toBeHidden();
	await expect(page.locator('iframe[title^="YouTube video"]')).toHaveCount(0);
});

test('a YouTube video shorter than the tab loops, and stops at the start, at its end', async ({
	page,
	request
}) => {
	const tab = await upload(request);
	const video = await attachYouTube(request, tab.id, 'tabsterTest', 'Playthrough');
	await remember(request, tab.id, { source: `audio:${video.id}`, speed: 100, looping: true });
	await fakeYouTube(page);
	await open(page, tab.id);
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${video.id}`);
	/** The video is over where it is now, as YouTube reports it. */
	const end = () =>
		page.evaluate(() => {
			const ENDED = 0;
			const { fakeYouTube } = window as unknown as {
				fakeYouTube: { base: number; now(): number; setState(state: number): void };
			};
			fakeYouTube.base = fakeYouTube.now();
			fakeYouTube.setState(ENDED);
		});

	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-bar', '1', { timeout: 10_000 });
	await end();
	await expect(player(page)).toHaveAttribute('data-bar', '0');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect(player(page)).toHaveAttribute('data-bar', '1', { timeout: 10_000 });

	await page.getByRole('button', { name: 'Loop', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-loop', 'off');
	await end();
	await expect(player(page)).toHaveAttribute('data-playback', 'stopped');
	await expect(player(page)).toHaveAttribute('data-bar', '0');
	expect(await number(page, 'media-time')).toBe(0);
});

test('a YouTube video that cannot play falls back to the synth with a message', async ({
	page,
	request
}) => {
	const tab = await upload(request);
	await attachYouTube(request, tab.id, 'blockedVid0', 'Blocked');
	const fine = await attachYouTube(request, tab.id, 'tabsterTest', 'Playthrough');
	await fakeYouTube(page);
	await open(page, tab.id);

	await choose(page, 'Blocked');
	await expect(page.getByRole('alert')).toContainText(
		'The video’s owner does not allow it to be played outside YouTube. The synth plays instead.'
	);
	await expect(player(page)).toHaveAttribute('data-audio-source', 'synth');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(page.getByRole('region', { name: 'Video' })).toBeHidden();
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await page.getByRole('button', { name: 'Pause', exact: true }).click();

	// Another video plays; the message goes.
	await choose(page, 'Playthrough');
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${fine.id}`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(page.getByRole('alert')).toHaveCount(0);

	// YouTube out of reach: the same fallback.
	const offline = await page.context().newPage();
	await offline.route(/^https?:\/\/([^/]+\.)?youtube\.com\//, (route) => route.abort());
	await remember(request, tab.id, { source: `audio:${fine.id}` });
	await offline.goto(`/tab/${tab.id}`);
	await expect(offline.getByRole('alert')).toContainText(
		'YouTube could not be reached. The synth plays instead.'
	);
	await expect(player(offline)).toHaveAttribute('data-audio-source', 'synth');
	await expect(player(offline)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await offline.close();
});
