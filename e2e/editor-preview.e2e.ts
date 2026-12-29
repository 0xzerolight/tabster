import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Notes typed or clicked in the tab editor sound at once. What the page tells
// the synthesizer's worker is counted, and what that answers with is listened
// to. Each test uploads its own copy of Ode to Joy; its lead guitar's first
// three bars are 0 0 1 3 | 3 1 0 3 | 1 1 3 0, all on the top string but the
// 3 of bar 2's end and the first three of bar 3.

/** What went to the synthesizer and came back, kept by the page. */
interface Heard {
	/** The commands it was told, without their "alphaSynth.". */
	told: string[];
	/** The loudest sample it made since this was last set to 0. */
	peak: number;
	/** The ticks of the notes it played. */
	ticks: number[];
}
type Listening = Window & { heard: Heard };

async function listen(page: Page) {
	await page.addInitScript(() => {
		const heard: Heard = { told: [], peak: 0, ticks: [] };
		(window as unknown as Listening).heard = heard;
		const NOTE_ON = 128;
		// eslint-disable-next-line @typescript-eslint/unbound-method -- called on its worker below
		const post = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
		Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
			const { cmd } = (args[0] ?? {}) as { cmd?: string };
			if (cmd?.startsWith('alphaSynth.') && !cmd.includes('.output.'))
				heard.told.push(cmd.replace('alphaSynth.', ''));
			post.apply(this, args);
			// alphaTab asks for none when it makes its player.
			if (cmd === 'alphaSynth.loadMidi')
				post.call(this, { cmd: 'alphaSynth.setMidiEventsPlayedFilter', value: [NOTE_ON] });
			if (cmd !== 'alphaSynth.initialize') return;
			this.addEventListener('message', ({ data }: MessageEvent) => {
				const answer = data as {
					cmd: string;
					samples?: Float32Array;
					events?: (Map<string, number> | { tick: number })[];
				};
				if (answer.cmd === 'alphaSynth.output.addSamples') {
					for (const value of answer.samples!) heard.peak = Math.max(heard.peak, Math.abs(value));
				} else if (answer.cmd === 'alphaSynth.midiEventsPlayed') {
					for (const event of answer.events!)
						heard.ticks.push(event instanceof Map ? event.get('tick')! : event.tick);
				}
			});
		};
	});
}

const heard = (page: Page) => page.evaluate(() => (window as unknown as Listening).heard);
const notes = async (page: Page) =>
	(await heard(page)).told.filter((cmd) => cmd === 'playOneTimeMidiFile').length;
/** How many notes sounded by themselves for `action`. */
async function sounded(page: Page, action: () => Promise<unknown>) {
	const before = await notes(page);
	await action();
	return (await notes(page)) - before;
}
/** Waits until something sounds, from here on. */
async function hears(page: Page, action: () => Promise<unknown>) {
	await page.evaluate(() => void ((window as unknown as Listening).heard.peak = 0));
	await action();
	await expect.poll(async () => (await heard(page)).peak).toBeGreaterThan(0.005);
}

let counter = 0;

async function openEditor(page: Page, request: APIRequestContext) {
	const token = `ep${Date.now().toString(36)}${(counter++).toString(36)}`;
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
	await listen(page);
	await page.goto(`/tab/${id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	// The redraw lets clicks find notes.
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
}

const player = (page: Page) => page.locator('.player');
/** The fret numbers with a value: centred on their string, unlike the bar numbers above the staff. */
const fret = (page: Page, value: number) =>
	page.locator('.alphatab .at-surface text[style*="dominant-baseline: middle"]', {
		hasText: new RegExp(`^${value}$`)
	});

/** Waits for the next finished render after `action`. */
async function redraw(page: Page, action: () => Promise<unknown>) {
	const before = Number(await player(page).getAttribute('data-render-count'));
	await action();
	await expect
		.poll(async () => Number(await player(page).getAttribute('data-render-count')))
		.toBeGreaterThan(before);
}
const press = (page: Page, key: string) => redraw(page, () => page.keyboard.press(key));

async function showDrums(page: Page) {
	await page
		.getByRole('button', { name: /Track:/ })
		.first()
		.click();
	await redraw(page, () =>
		page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name: /Drums/ }).click()
	);
	await expect(player(page)).toHaveAttribute('data-caret-piece', 'Snare');
}

test('a typed or clicked note sounds once, and nothing else does', async ({ page, request }) => {
	await openEditor(page, request);
	expect(await notes(page)).toBe(0);

	// A new fret, not the one the note has.
	await hears(page, async () => expect(await sounded(page, () => press(page, '5'))).toBe(1));
	expect(await sounded(page, () => page.keyboard.press('ArrowRight'))).toBe(0);
	expect(await sounded(page, () => page.keyboard.press('ArrowLeft'))).toBe(0);
	await page.keyboard.press('ArrowRight');
	// The second beat is an open string: 0 takes it off, then puts it back.
	expect(await sounded(page, () => press(page, '0'))).toBe(0);
	expect(await sounded(page, () => press(page, '0'))).toBe(1);
	expect(await sounded(page, () => press(page, 'x'))).toBe(0);
	// On the empty string below, X writes a note; there again it only changes it.
	await page.keyboard.press('ArrowDown');
	expect(await sounded(page, () => press(page, 'x'))).toBe(1);
	expect(await sounded(page, () => press(page, 'x'))).toBe(0);
	expect(await sounded(page, () => press(page, 'Delete'))).toBe(0);
	expect(await sounded(page, () => press(page, 'Control+z'))).toBe(0);
	expect(await sounded(page, () => press(page, 'Control+Shift+z'))).toBe(0);

	// The first note of bar 3, once the button is up.
	const note = fret(page, 1).nth(2);
	const drawn = async () => (await note.boundingBox()) !== null;
	await expect.poll(drawn).toBe(true);
	const box = (await note.boundingBox())!;
	const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
	await page.mouse.move(x, y);
	expect(await sounded(page, () => page.mouse.down())).toBe(0);
	await expect(player(page)).toHaveAttribute('data-caret', '3:1:2');
	await hears(page, async () => expect(await sounded(page, () => page.mouse.up())).toBe(1));

	// Not what a drag starts on, a Shift+click selects, or a selection's edits change.
	const drag = async () => {
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x + 60, y, { steps: 4 });
		await page.mouse.up();
	};
	expect(await sounded(page, drag)).toBe(0);
	await expect(player(page)).toHaveAttribute('data-selection', '3-3');
	await page.keyboard.press('Escape');
	expect(
		await sounded(page, () =>
			fret(page, 1)
				.nth(3)
				.click({ modifiers: ['Shift'] })
		)
	).toBe(0);
	await expect(player(page)).toHaveAttribute('data-caret-selection', '3:1-3:2');
	expect(await sounded(page, () => press(page, 'x'))).toBe(0);
});

test('nothing sounds over the song, which plays on', async ({ page, request }) => {
	await openEditor(page, request);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	expect(await sounded(page, () => fret(page, 1).nth(2).click())).toBe(0);
	await expect(player(page)).toHaveAttribute('data-caret', '3:1:2');
	await expect.poll(async () => Number(await player(page).getAttribute('data-bar'))).toBe(3);
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	expect(await sounded(page, () => press(page, '5'))).toBe(0);
});

test('Play after a clicked note plays the song from there on', async ({ page, request }) => {
	await openEditor(page, request);
	const BAR_3 = 2 * 4 * 960;
	expect(await sounded(page, () => fret(page, 1).nth(2).click())).toBe(1);
	await page.evaluate(() => void ((window as unknown as Listening).heard.ticks.length = 0));
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect
		.poll(async () => (await heard(page)).ticks.some((tick) => tick > BAR_3 + 960))
		.toBe(true);
	const { ticks, told } = await heard(page);
	expect(Math.min(...ticks)).toBeGreaterThanOrEqual(BAR_3);
	// Between the note and the song's MIDI, made anew, nothing seeks.
	const after = told.slice(told.lastIndexOf('playOneTimeMidiFile') + 1);
	expect(after[0]).toBe('loadMidi');
	expect(after).toContain('setTickPosition');

	// Left alone, the MIDI is made once the note is over, and the cursor stays.
	await page.keyboard.press('Space');
	await expect(player(page)).not.toHaveAttribute('data-playback', 'playing');
	expect(await sounded(page, () => fret(page, 3).first().click())).toBe(1);
	await expect(player(page)).toHaveAttribute('data-midi', 'waiting');
	await expect(player(page)).toHaveAttribute('data-midi', 'current');
	await expect(player(page)).toHaveAttribute('data-time', '1500');
});

test('a hit sounds, of a drum the song had none of too, and not on a muted track', async ({
	page,
	request
}) => {
	await openEditor(page, request);
	await showDrums(page);
	expect(await sounded(page, () => press(page, 'x'))).toBe(1);
	expect(await sounded(page, () => press(page, 'x'))).toBe(0);
	for (let up = 0; up < 20; up++) {
		if ((await player(page).getAttribute('data-caret-piece')) === 'High Tom') break;
		await page.keyboard.press('ArrowUp');
	}
	await expect(player(page)).toHaveAttribute('data-caret-piece', 'High Tom');
	const before = await notes(page);
	await hears(page, () => press(page, 'x'));
	await expect(player(page)).toHaveAttribute('data-caret-hit', 'yes');
	expect(await notes(page)).toBe(before + 1);
	await expect(player(page)).toHaveAttribute('data-playback', 'stopped');

	await page.getByRole('button', { name: 'Mute', exact: true }).click();
	await page.keyboard.press('ArrowRight');
	// What was sounding has ended.
	await expect(player(page)).toHaveAttribute('data-midi', 'current');
	await page.evaluate(() => void ((window as unknown as Listening).heard.peak = 0));
	expect(await sounded(page, () => press(page, 'x'))).toBe(1);
	await expect(player(page)).toHaveAttribute('data-midi', 'current');
	expect((await heard(page)).peak).toBeLessThan(0.0001);
});
