import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The tuner against the production build. Chromium's fake microphone plays a
// WAV generated here, looped: 197 Hz, which is G3 (196 Hz) 8.8 cents sharp,
// with the harmonics of a plucked string. Two seconds hold a whole number of
// its periods, so the loop has no seam. The browser starts with that file, so
// the WAV is written when this file loads, before the browser launches.

const TONE = 197;

function wav(frequency: number, seconds = 2, sampleRate = 48000): Buffer {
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
	const partials = [
		[1, 0.8],
		[2, 1],
		[3, 0.5],
		[4, 0.3],
		[5, 0.15]
	];
	for (let index = 0; index < samples; index++) {
		const t = index / sampleRate;
		let value = 0;
		for (const [harmonic, amplitude] of partials) {
			value += amplitude * Math.sin(2 * Math.PI * frequency * harmonic * t);
		}
		buffer.writeInt16LE(Math.round(value * 0.25 * 32767), 44 + index * 2);
	}
	return buffer;
}

const capture = join(mkdtempSync(join(tmpdir(), 'tabster-tuner-')), 'g3.wav');
writeFileSync(capture, wav(TONE));

test.use({
	launchOptions: {
		args: [
			'--autoplay-policy=no-user-gesture-required',
			'--host-resolver-rules=MAP tabster.test 127.0.0.1',
			'--use-fake-device-for-media-stream',
			'--use-fake-ui-for-media-stream',
			`--use-file-for-fake-audio-capture=${capture}`
		]
	}
});

const tuner = (page: Page) => page.getByRole('region', { name: 'Tuner' });
const value = async (page: Page, name: string) =>
	(await tuner(page).getAttribute(`data-${name}`)) ?? '';
const strings = (page: Page) => tuner(page).getByRole('list', { name: 'Strings' });
const cents = async (page: Page) => Number(await value(page, 'cents'));
/** The cents the tone is off G3 against a reference pitch. */
const expected = (reference: number) =>
	Math.round(1200 * Math.log2(TONE / (196 * (reference / 440))));

test.beforeEach(async ({ request }) => {
	const response = await request.patch('/api/preferences/tuner', {
		data: { reference: 440, mode: 'strings', tuning: [40, 45, 50, 55, 59, 64] }
	});
	expect(response.status()).toBe(200);
});

test('names the note the microphone hears, its string and how far off it is', async ({
	page,
	request
}) => {
	await page.goto('/');
	await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tuner' }).click();
	await expect(page).toHaveURL(/\/tuner$/);
	await expect(page.getByLabel('Tuning')).toHaveValue('6:0');
	await page.getByRole('button', { name: 'Start tuner' }).click();
	await expect(tuner(page)).toHaveAttribute('data-state', 'listening');

	// G3 is the third string of a guitar in standard tuning.
	await expect(tuner(page)).toHaveAttribute('data-note', 'G3', { timeout: 10_000 });
	await expect(tuner(page)).toHaveAttribute('data-string', '3');
	await expect.poll(() => cents(page)).toBeGreaterThanOrEqual(expected(440) - 2);
	await expect.poll(() => cents(page)).toBeLessThanOrEqual(expected(440) + 2);
	await expect(tuner(page).getByRole('status')).toHaveText(
		/^G3, string 3, (7|8|9|10|11) cents sharp$/
	);
	await expect(strings(page).locator('[aria-current]')).toHaveText(/G3/);

	// Chromatic: the nearest note, no string.
	await page.getByRole('button', { name: 'Chromatic' }).click();
	await expect(tuner(page)).toHaveAttribute('data-string', '');
	await expect(tuner(page)).toHaveAttribute('data-note', 'G3');
	await expect(page.getByLabel('Tuning')).toHaveCount(0);

	// Against A4 = 442 Hz the same tone is in tune; the setting is remembered.
	const reference = page.getByLabel('Reference pitch (A4) in hertz');
	await reference.fill('442');
	await reference.press('Enter');
	await expect.poll(() => cents(page)).toBeLessThanOrEqual(expected(442) + 2);
	await expect.poll(() => cents(page)).toBeGreaterThanOrEqual(expected(442) - 2);
	await expect(tuner(page).getByRole('status')).toHaveText('G3, In tune');
	await expect
		.poll(async () => (await (await request.get('/api/preferences/tuner')).json()) as unknown)
		.toEqual({ reference: 442, mode: 'chromatic', tuning: [40, 45, 50, 55, 59, 64] });

	await page.getByRole('button', { name: 'Stop' }).click();
	await expect(tuner(page)).toHaveAttribute('data-state', 'idle');
	await expect(tuner(page)).toHaveAttribute('data-note', '');
});

/** Writes down the frequency of every oscillator the page starts. */
const recordTones = (page: Page) =>
	page.addInitScript(() => {
		const tones: number[] = [];
		Object.assign(window, { tones });
		const oscillator = OscillatorNode.prototype as {
			start: (this: OscillatorNode, when?: number) => void;
		};
		const start = oscillator.start;
		oscillator.start = function (when) {
			tones.push(Math.round(this.frequency.value));
			start.call(this, when);
		};
	});
const tones = (page: Page) => page.evaluate(() => (window as unknown as { tones: number[] }).tones);

test('a click on a string holds it as the target and plays its note', async ({ page }) => {
	await recordTones(page);
	await page.goto('/tuner');
	await page.getByRole('button', { name: 'Start tuner' }).click();
	await expect(tuner(page)).toHaveAttribute('data-string', '3', { timeout: 10_000 });

	// Held, the B string is the target, though the G string is nearer.
	const b = page.getByRole('button', { name: 'String 2, B3' });
	await expect(b).toHaveAttribute('aria-pressed', 'false');
	await b.click();
	await expect(b).toHaveAttribute('aria-pressed', 'true');
	expect(await tones(page)).toEqual([247]);
	await expect(tuner(page)).toHaveAttribute('data-string', '2');
	// The microphone hears the tone too, so it does not count until that is over.
	await expect(tuner(page)).toHaveAttribute('data-cents', '');
	await expect.poll(() => cents(page)).toBeLessThanOrEqual(expected(440) - 400 + 2);
	expect(await cents(page)).toBeGreaterThanOrEqual(expected(440) - 400 - 2);
	await expect(tuner(page)).toHaveAttribute('data-string', '2');

	// Another click: the nearest string again, without a tone.
	await b.click();
	await expect(b).toHaveAttribute('aria-pressed', 'false');
	await expect(tuner(page)).toHaveAttribute('data-string', '3');
	expect(await tones(page)).toEqual([247]);

	// Another tuning has other strings: none is held.
	await b.click();
	await page.getByLabel('Tuning').selectOption('6:1');
	await expect(strings(page).locator('[aria-pressed="true"]')).toHaveCount(0);
	await expect(tuner(page)).toHaveAttribute('data-string', '3');
});

test('tells a screen reader the reading at most about once a second', async ({ page }) => {
	// A microphone whose pitch wanders all the time.
	await page.addInitScript(() => {
		navigator.mediaDevices.getUserMedia = () => {
			const context = new AudioContext();
			const oscillator = new OscillatorNode(context, { frequency: 196 });
			const wander = new OscillatorNode(context, { frequency: 0.5 });
			const depth = new GainNode(context, { gain: 4 });
			wander.connect(depth).connect(oscillator.frequency);
			const out = context.createMediaStreamDestination();
			oscillator.connect(out);
			oscillator.start();
			wander.start();
			return Promise.resolve(out.stream);
		};
	});
	await page.goto('/tuner');
	await page.getByRole('button', { name: 'Start tuner' }).click();
	await expect(tuner(page).getByRole('status')).toHaveText(/cents (flat|sharp)/, {
		timeout: 10_000
	});
	await expect(tuner(page).locator('[aria-live]')).toHaveCount(0);
	const times = await tuner(page)
		.getByRole('status')
		.evaluate(
			(status) =>
				new Promise<number[]>((resolve) => {
					const at: number[] = [];
					new MutationObserver(() => {
						at.push(performance.now());
						if (at.length === 4) resolve(at);
					}).observe(status, { childList: true, characterData: true, subtree: true });
				})
		);
	for (let index = 1; index < times.length; index++) {
		expect(times[index] - times[index - 1]).toBeGreaterThan(900);
	}
});

test('the dial keeps the last reading for a moment after its sound has gone', async ({ page }) => {
	// A microphone that can fall silent.
	await page.addInitScript(() => {
		navigator.mediaDevices.getUserMedia = () => {
			const context = new AudioContext();
			const oscillator = new OscillatorNode(context, { frequency: 197 });
			const level = new GainNode(context);
			const out = context.createMediaStreamDestination();
			oscillator.connect(level).connect(out);
			oscillator.start();
			Object.assign(window, { hush: () => (level.gain.value = 0) });
			return Promise.resolve(out.stream);
		};
	});
	await page.goto('/tuner');
	await expect(tuner(page)).toHaveAttribute('data-dial', '');
	await page.getByRole('button', { name: 'Start tuner' }).click();
	await expect(tuner(page)).toHaveAttribute('data-note', 'G3', { timeout: 10_000 });
	const meter = tuner(page).getByRole('meter', { name: 'Cents off' });
	const shown = async () => Number(await meter.getAttribute('aria-valuenow'));
	await expect.poll(shown).toBeGreaterThanOrEqual(expected(440) - 2);
	expect(await shown()).toBeLessThanOrEqual(expected(440) + 2);

	// Nothing is read any more; the dial still names the note, then lets it go.
	await page.evaluate(() => (window as unknown as { hush: () => void }).hush());
	await expect(tuner(page)).toHaveAttribute('data-note', '');
	await expect(tuner(page)).toHaveAttribute('data-dial', 'G3');
	await expect(meter).toHaveAttribute('aria-valuenow', '0');
	await expect(tuner(page)).toHaveAttribute('data-dial', '');
});

test('lets the microphone go when the page is left while the browser asks for it', async ({
	page
}) => {
	// The permission prompt stays open until the test answers it.
	await page.addInitScript(() => {
		const devices = navigator.mediaDevices;
		const ask = devices.getUserMedia.bind(devices);
		const asked = window as unknown as { allow?: () => void; track?: MediaStreamTrack };
		devices.getUserMedia = async (constraints) => {
			await new Promise<void>((allow) => (asked.allow = allow));
			const stream = await ask(constraints);
			asked.track = stream.getAudioTracks()[0];
			return stream;
		};
	});
	await page.goto('/tuner');
	await page.getByRole('button', { name: 'Start tuner' }).click();
	await expect(tuner(page)).toHaveAttribute('data-state', 'starting');
	await page
		.getByRole('navigation', { name: 'Main' })
		.getByRole('link', { name: 'Library' })
		.click();
	await expect(tuner(page)).toHaveCount(0);

	await page.evaluate(() => (window as unknown as { allow: () => void }).allow());
	await expect
		.poll(() =>
			page.evaluate(() => (window as unknown as { track?: MediaStreamTrack }).track?.readyState)
		)
		.toBe('ended');
});

test('says so when the microphone is unplugged, and starts again', async ({ page }) => {
	await page.addInitScript(() => {
		const devices = navigator.mediaDevices;
		const ask = devices.getUserMedia.bind(devices);
		devices.getUserMedia = async (constraints) => {
			const stream = await ask(constraints);
			Object.assign(window, { track: stream.getAudioTracks()[0] });
			return stream;
		};
	});
	await page.goto('/tuner');
	await page.getByRole('button', { name: 'Start tuner' }).click();
	await expect(tuner(page)).toHaveAttribute('data-note', 'G3', { timeout: 10_000 });
	// What the browser does when the device goes away.
	await page.evaluate(() => {
		const { track } = window as unknown as { track: MediaStreamTrack };
		track.stop();
		track.dispatchEvent(new Event('ended'));
	});
	await expect(tuner(page).getByRole('alert')).toHaveText('The microphone was disconnected.');
	await expect(tuner(page)).toHaveAttribute('data-state', 'error');
	await expect(tuner(page)).toHaveAttribute('data-note', '');
	await page.getByRole('button', { name: 'Start tuner' }).click();
	await expect(tuner(page)).toHaveAttribute('data-note', 'G3', { timeout: 10_000 });
	await expect(tuner(page).getByRole('alert')).toHaveCount(0);
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });

	test('the chosen tuning reads whole', async ({ page }) => {
		await page.goto('/tuner');
		const tuning = page.getByLabel('Tuning');
		await expect(tuning.locator('option:checked')).toHaveText('E standard (E A D G B E)');
		/** What the select lacks of the width the name takes. */
		const lacking = await tuning.evaluate((select: HTMLSelectElement) => {
			const copy = select.cloneNode(true) as HTMLSelectElement;
			copy.replaceChildren(select.selectedOptions[0].cloneNode(true));
			copy.style.cssText = 'position: absolute; width: max-content';
			select.after(copy);
			const needed = copy.getBoundingClientRect().width;
			copy.remove();
			return needed - select.getBoundingClientRect().width;
		});
		expect(lacking).toBeLessThanOrEqual(0);
		const top = async (name: string) => (await page.getByLabel(name).boundingBox())!.y;
		expect(await top('Tuning')).toBeGreaterThan(await top('Reference pitch (A4) in hertz'));
	});
});

test('opens from the player on the shown track’s tuning', async ({ page, request }) => {
	const text = readFileSync(
		new URL('./fixtures/scarborough-fair.alphatex', import.meta.url),
		'utf8'
	).replace(/\\title "([^"]*)"/, `\\title "$1 tuner${Date.now().toString(36)}"`);
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'scarborough.alphatex', mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	const { id } = (await response.json()) as { id: number };
	await page.goto(`/tab/${id}`);
	await expect(page.locator('.player')).toHaveAttribute('data-status', 'ready');
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page.locator('.player').getByRole('link', { name: 'Tuner' }).click();
	await expect(page).toHaveURL(/\/tuner\?tuning=38%2C45%2C50%2C55%2C57%2C62&name=/);

	const tuning = page.getByLabel('Tuning');
	await expect(tuning).toHaveValue('tab');
	await expect(tuning.locator('option:checked')).toHaveText(/DADGAD/);
	await expect(strings(page).getByRole('listitem')).toHaveText([
		/D2/,
		/A2/,
		/D3/,
		/G3/,
		/A3/,
		/D4/
	]);
	await page.getByRole('button', { name: 'Start tuner' }).click();
	await expect(tuner(page)).toHaveAttribute('data-note', 'G3', { timeout: 10_000 });
	await expect(tuner(page)).toHaveAttribute('data-string', '3');
	// Opening it from a tab chooses nothing for next time.
	expect(await (await request.get('/api/preferences/tuner')).json()).toMatchObject({
		tuning: [40, 45, 50, 55, 59, 64]
	});
});

test('without a secure connection explains the microphone and still plays the strings', async ({
	page,
	baseURL
}) => {
	await recordTones(page);
	const port = new URL(baseURL!).port;
	await page.goto(`http://tabster.test:${port}/tuner`);
	await expect(tuner(page)).toHaveAttribute('data-state', 'insecure');
	await expect(tuner(page).getByRole('note')).toContainText('secure connection');
	await expect(tuner(page).getByRole('note')).toContainText(`tabster.test:${port}`);
	await expect(page.getByRole('button', { name: 'Start tuner' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Chromatic' })).toHaveCount(0);

	// Pressed while its note sounds; then a click plays it again.
	const g = page.getByRole('button', { name: 'String 3, G3' });
	await g.click();
	await expect(g).toHaveAttribute('aria-pressed', 'true');
	await expect(g).toHaveAttribute('aria-pressed', 'false');
	await g.click();
	await expect(g).toHaveAttribute('aria-pressed', 'true');
	expect(await tones(page)).toEqual([196, 196]);
});
