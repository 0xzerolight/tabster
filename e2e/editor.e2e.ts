import * as alphaTab from '@coderline/alphatab';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The tab editor against the production build. Each test uploads its own copy
// of Ode to Joy (title tagged with a token); its lead guitar's first bar is
// 0 0 1 3 on the top string, so the first "3" drawn is bar 1, beat 4.

let counter = 0;
const unique = () => `ed${Date.now().toString(36)}${(counter++).toString(36)}`;

async function upload(
	request: APIRequestContext,
	change = (text: string) => text
): Promise<number> {
	const text = change(
		readFileSync(new URL('./fixtures/ode-to-joy.alphatex', import.meta.url), 'utf8')
	).replace(/\\title "([^"]*)"/, `\\title "$1 ${unique()}"`);
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'ode-to-joy.alphatex', mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	return ((await response.json()) as { id: number }).id;
}

const player = (page: Page) => page.locator('.player');
const notation = (page: Page) => page.locator('.alphatab .at-surface');
/** A fret number drawn on the tab. */
/** The fret numbers with a value: centred on their string, unlike the bar numbers above the staff. */
const fret = (page: Page, value: number) =>
	notation(page).locator('text[style*="dominant-baseline: middle"]', {
		hasText: new RegExp(`^${value}$`)
	});
const editorBar = (page: Page) => page.getByRole('region', { name: 'Tab editor' });

/** Opens a tab and waits until it is drawn and the synthesizer is ready. */
async function open(page: Page, id: number) {
	await page.goto(`/tab/${id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
}

/** Waits for the next finished render after `action`. */
async function redraw(page: Page, action: () => Promise<unknown>) {
	const before = Number(await player(page).getAttribute('data-render-count'));
	await action();
	await expect
		.poll(async () => Number(await player(page).getAttribute('data-render-count')))
		.toBeGreaterThan(before);
}

/** Opens the editor and waits for the redraw that lets clicks find notes. */
async function enterEditor(page: Page) {
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
}

/** Bar 1, beat 4, top string (fret 3) becomes 12. */
async function editFirstBar(page: Page) {
	await fret(page, 3).first().click();
	await expect(player(page)).toHaveAttribute('data-caret', '1:4:1');
	await expect(player(page)).toHaveAttribute('data-caret-fret', '3');
	await redraw(page, async () => {
		await page.keyboard.press('1');
		await page.keyboard.press('2');
	});
	await expect(player(page)).toHaveAttribute('data-caret-fret', '12');
	await expect(fret(page, 12)).toHaveCount(1);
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

/** Saves the draft as revision 2, loads the page again and opens the editor. */
async function saveAndReopen(page: Page, id: number) {
	await editorBar(page).getByRole('button', { name: 'Save revision' }).click();
	await page.getByRole('button', { name: 'Save as revision 2' }).click();
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await expect(player(page)).toHaveAttribute('data-draft', 'none');
	await open(page, id);
	await enterEditor(page);
}

async function revisionOf(request: APIRequestContext, id: number) {
	const response = await request.get(`/api/tabs/${id}`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { revision: { number: number; source: string; note: string } })
		.revision;
}

test('edits a note, undoes and redoes it, and keeps the draft over a reload', async ({
	page,
	request
}) => {
	const id = await upload(request);
	await open(page, id);
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await expect(player(page)).toHaveAttribute('data-draft', 'none');

	await enterEditor(page);
	await expect(player(page)).toHaveAttribute('data-caret', '1:1:1');
	await expect(editorBar(page).getByRole('status').first()).toBeVisible();
	await editFirstBar(page);

	// Both digits are one edit: one undo brings back the 3.
	await redraw(page, () => page.keyboard.press('Control+z'));
	await expect(player(page)).toHaveAttribute('data-caret-fret', '3');
	await expect(fret(page, 12)).toHaveCount(0);
	await expect(editorBar(page).getByRole('button', { name: 'Redo' })).toBeEnabled();
	await redraw(page, () => page.keyboard.press('Control+Shift+z'));
	await expect(player(page)).toHaveAttribute('data-caret-fret', '12');
	await expect(fret(page, 12)).toHaveCount(1);

	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
	await expect(editorBar(page).getByText('Draft saved')).toBeVisible();
	const draft = await request.get(`/api/tabs/${id}/draft`);
	expect(draft.status()).toBe(200);

	// After a reload the page says there is a draft, and plays the saved revision.
	await open(page, id);
	await expect(page.getByText('This tab has an unsaved draft')).toBeVisible();
	await expect(player(page)).toHaveAttribute('data-source', 'revision');
	await expect(fret(page, 12)).toHaveCount(0);

	// The editor opens the draft.
	await enterEditor(page);
	await expect(player(page)).toHaveAttribute('data-source', 'draft');
	await expect(fret(page, 12)).toHaveCount(1);
	await expect(player(page)).toHaveAttribute('data-revision', '1');

	// Outside the editor the saved revision is back, and it plays.
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await expect(player(page)).toHaveAttribute('data-source', 'revision');
	await expect(fret(page, 12)).toHaveCount(0);
	await expect(fret(page, 3).first()).toBeVisible();
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect
		.poll(async () => Number(await player(page).getAttribute('data-time')))
		.toBeGreaterThan(0);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
});

test('plays an edit from the caret, with bars selected too', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	// Bar 5, beat 4 (9.5 s in): the seventh 3 of the lead guitar.
	const edit = async (digit: string) => {
		await redraw(page, () => page.keyboard.press(digit));
		await expect(player(page)).toHaveAttribute('data-caret', '5:4:1');
		await expect(player(page)).toHaveAttribute('data-caret-fret', digit);
	};
	await fret(page, 3).nth(6).click();
	await edit('7');
	expect(await playedFrom(page, () => page.keyboard.press('Space'))).toBeGreaterThanOrEqual(9490);

	// An edit while it plays stops it, at the caret as well.
	await edit('8');
	await expect(player(page)).toHaveAttribute('data-playback', 'stopped');
	await expect(player(page)).toHaveAttribute('data-time', '9500');
	expect(await playedFrom(page, () => page.keyboard.press('Space'))).toBeGreaterThanOrEqual(9490);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');

	// Bars 5 and 6 selected (from 8 s in): from the caret, not from the first of them.
	const state = await request.patch(`/api/tabs/${id}/state`, {
		data: { loop: { start: 4, end: 5 }, looping: true }
	});
	expect(state.status()).toBe(200);
	await open(page, id);
	await expect(player(page)).toHaveAttribute('data-selection', '5-6');
	await enterEditor(page);
	await fret(page, 8).click();
	await edit('9');
	expect(await playedFrom(page, () => page.keyboard.press('Space'))).toBeGreaterThanOrEqual(9490);
});

test('plays what was typed just before Play, from the caret', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	// Bar 8 is the last one, and full: 16 s in all.
	await expect(fret(page, 1)).toHaveCount(10);
	await fret(page, 1).last().click();
	await expect(player(page)).toHaveAttribute('data-caret', '8:3:2');
	await expect(player(page)).toHaveAttribute('data-bar', '7');
	await expect(player(page)).toHaveAttribute('data-end-time', '16000');

	// On to a new bar, a note and Play, all at once: nothing has paused yet.
	const press = () =>
		player(page).evaluate((element) => {
			const keys = [
				['ArrowRight', 'ArrowRight'],
				['7', 'Digit7'],
				[' ', 'Space']
			];
			for (const [key, code] of keys) {
				const init = { key, code, bubbles: true, cancelable: true };
				element.dispatchEvent(new KeyboardEvent('keydown', init));
			}
		});
	expect(await playedFrom(page, press, 'data-bar')).toBe(8);
	await expect(player(page)).toHaveAttribute('data-end-time', '18000');
	await expect(player(page)).toHaveAttribute('data-midi', 'current');
	await expect(fret(page, 7)).toHaveCount(1);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', /paused|stopped/);

	// Without Play the song's sound waits for a pause in the typing, and the
	// cursor (unseen under the caret) then goes to the caret's new beat.
	const waited = player(page).evaluate(
		(element) =>
			new Promise<(string | null)[]>((resolve) => {
				const seen: (string | null)[] = [];
				const observer = new MutationObserver(() => {
					seen.push(element.getAttribute('data-midi'));
					if (seen.length === 2) resolve(seen);
				});
				observer.observe(element, { attributes: true, attributeFilter: ['data-midi'] });
			})
	);
	await fret(page, 3).first().click();
	await expect(player(page)).toHaveAttribute('data-caret', '1:4:1');
	await page.keyboard.press('Control+Insert');
	await page.keyboard.press('9');
	expect(await waited).toEqual(['waiting', 'current']);
	await expect(player(page)).toHaveAttribute('data-time', '1500');
	const centre = async () => {
		const caret = page.locator('.caret-beat');
		const x = await page
			.locator('.cursor-pill')
			.evaluate((pill) =>
				Number(/translate\(([-\d.]+)px/.exec((pill as HTMLElement).style.transform)?.[1])
			);
		const [left, width] = await caret.evaluate((element) => [
			parseFloat((element as HTMLElement).style.left),
			parseFloat((element as HTMLElement).style.width)
		]);
		return Math.abs(x - (left + width / 2));
	};
	await expect.poll(centre).toBeLessThan(8);
});

/** Sixty bars of one note each, a section on every tenth. */
async function uploadLong(request: APIRequestContext): Promise<number> {
	const bars = Array.from({ length: 60 }, (_, bar) =>
		bar % 10 ? '3.1.1' : `\\section "Part ${bar / 10 + 1}" 3.1.1`
	);
	const tex = `\\title "Long ${unique()}" \\tempo 120
\\track "Guitar" { instrument acousticguitarsteel } \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
${bars.join(' | ')}`;
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'long.alphatex', mimeType: 'text/plain', buffer: Buffer.from(tex) }
		}
	});
	expect(response.status()).toBe(201);
	return ((await response.json()) as { id: number }).id;
}

test('the page follows the caret where it moves, edits and undoes', async ({ page, request }) => {
	await page.setViewportSize({ width: 1280, height: 560 });
	const id = await uploadLong(request);
	await open(page, id);
	await enterEditor(page);
	const viewport = page.locator('.viewport');
	/** How far the caret reaches out of the notation's view, in pixels. */
	const outside = async () => {
		const [caret, view] = [
			(await page.locator('.caret-beat').boundingBox())!,
			(await viewport.boundingBox())!
		];
		return Math.max(
			view.y - caret.y,
			caret.y + caret.height - view.y - view.height,
			view.x - caret.x,
			caret.x + caret.width - view.x - view.width
		);
	};
	const scrolled = () => viewport.evaluate((element) => [element.scrollLeft, element.scrollTop]);
	const start = await scrolled();
	const walk = async (key: string, presses: number, bar: number) => {
		for (let press = 0; press < presses; press++) await page.keyboard.press(key);
		await expect(player(page)).toHaveAttribute('data-caret', `${bar}:1:1`);
	};

	// Within the first line nothing moves; down the page it keeps up.
	await walk('ArrowRight', 1, 2);
	expect(await scrolled()).toEqual(start);
	await walk('ArrowRight', 48, 50);
	await expect.poll(outside).toBeLessThanOrEqual(1);
	expect((await scrolled())[1]).toBeGreaterThan(0);
	await walk('ArrowLeft', 10, 40);
	await expect.poll(outside).toBeLessThanOrEqual(1);

	// Scrolled away by hand, the next note and its undo bring the caret back.
	const away = async () => {
		await viewport.evaluate((element) => (element.scrollTop = 0));
		expect(await outside()).toBeGreaterThan(1);
	};
	await away();
	await redraw(page, () => page.keyboard.press('7'));
	await expect(player(page)).toHaveAttribute('data-caret-fret', '7');
	await expect.poll(outside).toBeLessThanOrEqual(1);
	await away();
	await redraw(page, () => page.keyboard.press('Control+z'));
	await expect(player(page)).toHaveAttribute('data-caret-fret', '3');
	await expect.poll(outside).toBeLessThanOrEqual(1);

	// One long line: sideways.
	await page.getByRole('button', { name: 'View', exact: true }).click();
	const layout = page.getByRole('dialog', { name: 'View' }).getByLabel('Layout');
	await redraw(page, () => layout.selectOption('horizontal'));
	await page.keyboard.press('Escape');
	await walk('ArrowRight', 10, 50);
	await expect.poll(outside).toBeLessThanOrEqual(1);
	expect((await scrolled())[0]).toBeGreaterThan(0);
	await walk('ArrowLeft', 45, 5);
	await expect.poll(outside).toBeLessThanOrEqual(1);
	const back = await request.patch('/api/preferences/player', { data: { layout: 'page' } });
	expect(back.status()).toBe(200);
});

test('in the horizontal layout a click finds the string it is on, without a tempo mark too', async ({
	page,
	request
}) => {
	const id = await upload(request, (text) => text.replace(/\\tempo \S+/, ''));
	const layout = (name: string) =>
		request.patch('/api/preferences/player', { data: { layout: name } });
	expect((await layout('horizontal')).status()).toBe(200);
	await open(page, id);
	await enterEditor(page);
	const note = fret(page, 3).first();
	await note.click();
	await expect(player(page)).toHaveAttribute('data-caret', '1:4:1');
	await expect(player(page)).toHaveAttribute('data-caret-fret', '3');
	// The caret is over the number.
	const middle = async (what: Locator) => {
		const { y, height } = (await what.boundingBox())!;
		return y + height / 2;
	};
	const caret = await middle(page.locator('.caret-string'));
	expect(Math.abs(caret - (await middle(note)))).toBeLessThan(3);
	expect((await layout('page')).status()).toBe(200);
});

test('a section chosen from the menu takes the caret along', async ({ page, request }) => {
	const id = await uploadLong(request);
	await open(page, id);
	await enterEditor(page);
	await page.keyboard.press('ArrowDown');
	const jump = async (section: string) => {
		await page.getByRole('button', { name: 'Sections' }).click();
		const menu = page.getByRole('dialog', { name: 'Sections' });
		await menu.getByRole('button', { name: new RegExp(`^${section}`) }).click();
	};
	await jump('Part 3');
	await expect(player(page)).toHaveAttribute('data-caret', '21:1:2');
	await expect(player(page)).toHaveAttribute('data-bar', '20');
	await redraw(page, () => page.keyboard.press('9'));
	await expect(player(page)).toHaveAttribute('data-caret', '21:1:2');
	await expect(player(page)).toHaveAttribute('data-caret-fret', '9');

	// While the song plays the caret stays where it is.
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await jump('Part 5');
	await expect(player(page)).toHaveAttribute('data-bar', '40');
	await expect(player(page)).toHaveAttribute('data-caret', '21:1:2');
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
});

test('undo shows the track it changes', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	await redraw(page, () => page.keyboard.press('7'));
	await expect(fret(page, 7)).toHaveCount(1);
	await page.getByRole('button', { name: /Track:/ }).click();
	await redraw(page, () =>
		page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name: /Bass/ }).click()
	);
	await page.keyboard.press('Escape');
	await expect(player(page)).toHaveAttribute('data-track', '1');
	await expect(fret(page, 7)).toHaveCount(0);

	await redraw(page, () => page.keyboard.press('Control+z'));
	await expect(player(page)).toHaveAttribute('data-track', '0');
	await expect(player(page)).toHaveAttribute('data-caret', '1:1:1');
	await expect(player(page)).toHaveAttribute('data-caret-fret', '0');
	await expect(page.locator('.caret-beat')).toBeVisible();
	// What is typed next is on the track shown.
	await redraw(page, () => page.keyboard.press('9'));
	await expect(fret(page, 9)).toHaveCount(1);
});

test('a draft made from another revision asks before it opens', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	await editFirstBar(page);
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'off');

	// Revision 1 is restored as revision 2 while the draft from revision 1 waits.
	const restored = await request.post(`/api/tabs/${id}/revisions`, {
		data: { from: 'revision', revision: 1 }
	});
	expect(restored.status()).toBe(201);
	await open(page, id);
	await expect(page.getByText('This tab has an unsaved draft made from revision 1.')).toBeVisible();

	// E asks; Cancel leaves everything as it is.
	const question = page.getByRole('dialog', { name: 'Draft from another revision' });
	await page.keyboard.press('e');
	await expect(question).toContainText('This draft was made from revision 1.');
	await expect(question).toContainText('Revision 2 is the current one now');
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await question.getByRole('button', { name: 'Cancel' }).click();
	await expect(question).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-editor', 'off');

	// The notice's button asks too; opening it anyway opens the draft.
	await page.getByRole('button', { name: 'Open the draft' }).click();
	await redraw(page, () => question.getByRole('button', { name: 'Open the draft' }).click());
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(player(page)).toHaveAttribute('data-source', 'draft');
	await expect(fret(page, 12)).toHaveCount(1);
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'off');

	// Nothing went: after a reload it asks again, and discarding opens revision 2.
	expect((await request.get(`/api/tabs/${id}/draft`)).status()).toBe(200);
	await open(page, id);
	await page.keyboard.press('e');
	await redraw(page, () => question.getByRole('button', { name: 'Discard the draft' }).click());
	await expect(question).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(player(page)).toHaveAttribute('data-source', 'revision');
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await expect(fret(page, 12)).toHaveCount(0);
	expect((await request.get(`/api/tabs/${id}/draft`)).status()).toBe(404);
	expect((await revisionOf(request, id)).number).toBe(2);
});

/** A tab with changes that no save of the editor keeps. */
async function uploadFading(request: APIRequestContext): Promise<number> {
	const tex = `\\title "Fading ${unique()}" \\tempo 120
\\track "Guitar" { instrument acousticguitarsteel } \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
:4 3.1 5.1 7.1{volume 4} 5.1 | 3.1{volume 12} r 5.1{instrument 30} r`;
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'fading.alphatex', mimeType: 'text/plain', buffer: Buffer.from(tex) }
		}
	});
	expect(response.status()).toBe(201);
	return ((await response.json()) as { id: number }).id;
}

const keepsNot = (page: Page) =>
	page.getByRole('dialog', { name: 'This tab has changes the editor cannot keep' });

test('warns before a tab with changes that no save keeps is edited', async ({ page, request }) => {
	const id = await uploadFading(request);
	await open(page, id);

	// E asks first; Cancel leaves the editor closed and the tab as it is.
	const question = keepsNot(page);
	await page.keyboard.press('e');
	await expect(question.getByRole('listitem')).toHaveText([
		'2 volume changes inside tracks are lost.',
		'1 instrument change in the middle of a bar moves to the start of its bar.'
	]);
	await expect(question).toContainText('Revision 1, the file as it is now, stays in Revisions');
	await question.getByRole('button', { name: 'Cancel' }).click();
	await expect(question).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-editor', 'off');

	// Edited anyway, and saved as revision 2: from then on there is nothing to lose.
	await page.getByRole('button', { name: 'Edit', exact: true }).click();
	await redraw(page, () => question.getByRole('button', { name: 'Edit anyway' }).click());
	await expect(question).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await redraw(page, () => page.keyboard.press('9'));
	await editorBar(page).getByRole('button', { name: 'Save revision' }).click();
	const save = page.getByRole('dialog', { name: 'Save revision' });
	await save.getByRole('button', { name: 'Save as revision 2' }).click();
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await enterEditor(page);
	await expect(question).toHaveCount(0);
	await expect(fret(page, 9)).toHaveCount(1);
	await open(page, id);
	await enterEditor(page);
	await expect(question).toHaveCount(0);
});

test('warns of them too when discarding the draft brings them back', async ({ page, request }) => {
	const id = await uploadFading(request);
	const question = keepsNot(page);
	await open(page, id);
	await page.keyboard.press('e');
	await redraw(page, () => question.getByRole('button', { name: 'Edit anyway' }).click());
	await redraw(page, () => page.keyboard.press('9'));
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');

	// The draft has nothing left to lose, so it opens unasked.
	await open(page, id);
	await enterEditor(page);
	await expect(question).toHaveCount(0);
	await expect(fret(page, 9)).toHaveCount(1);

	await editorBar(page).getByRole('button', { name: 'Discard draft' }).click();
	const confirm = page.getByRole('dialog', { name: 'Discard the draft?' });
	await redraw(page, () => confirm.getByRole('button', { name: 'Discard' }).click());
	await expect(question).toContainText('2 volume changes inside tracks are lost.');
	await expect(confirm).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await question.getByRole('button', { name: 'Cancel' }).click();
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await expect(player(page)).toHaveAttribute('data-source', 'revision');
	await expect(player(page)).toHaveAttribute('data-draft', 'none');
	await expect(fret(page, 9)).toHaveCount(0);

	await page.keyboard.press('e');
	await redraw(page, () => question.getByRole('button', { name: 'Edit anyway' }).click());
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await redraw(page, () => page.keyboard.press('9'));
	await expect(fret(page, 9)).toHaveCount(1);
});

test('asks which version stays when the tab changed in another window', async ({
	page,
	context,
	request
}) => {
	const id = await upload(request);
	const other = await context.newPage();
	await open(page, id);
	await enterEditor(page);
	await open(other, id);
	await enterEditor(other);
	await editFirstBar(other);
	await expect(player(other)).toHaveAttribute('data-draft', 'saved');

	// This window has not seen that draft: its own first edit asks.
	const question = page.getByRole('dialog', { name: 'This tab changed elsewhere' });
	await page.keyboard.press('9');
	await expect(question).toContainText('A newer draft of this tab was saved in another window');
	await expect(player(page)).toHaveAttribute('data-draft', 'error');
	await redraw(page, () => question.getByRole('button', { name: 'Load the newer draft' }).click());
	await expect(question).toHaveCount(0);
	await expect(fret(page, 12)).toHaveCount(1);
	await expect(fret(page, 9)).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');

	// Revision 1 is restored as revision 2 elsewhere; the edits here are kept over it.
	const restored = await request.post(`/api/tabs/${id}/revisions`, {
		data: { from: 'revision', revision: 1 }
	});
	expect(restored.status()).toBe(201);
	await page.keyboard.press('9');
	await expect(question).toContainText('Revision 2 is the current one now');
	await expect(question).toContainText('Your edits here were made from revision 1');
	await question.getByRole('button', { name: 'Keep my edits' }).click();
	await expect(question).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await expect(fret(page, 9)).toHaveCount(1);
	const draft = await request.get(`/api/tabs/${id}/draft`);
	expect(JSON.parse(draft.headers()['x-draft'])).toMatchObject({ baseRevisionNumber: 1 });
});

test('a link saves the last edits first, and asks only when that fails', async ({
	page,
	request
}) => {
	const id = await upload(request);
	const asked: string[] = [];
	let answer = false;
	page.on('dialog', (dialog) => {
		asked.push(dialog.message());
		void (answer ? dialog.accept() : dialog.dismiss());
	});
	const { title } = (await (await request.get(`/api/tabs/${id}`)).json()) as { title: string };
	const search = `/?q=${encodeURIComponent(title)}`;
	/** Opens the tab from the library by its link, so Back stays inside the app too. */
	const start = async () => {
		await page.goto(search);
		await page.getByRole('link', { name: title }).click();
		await expect(player(page)).toHaveAttribute('data-status', 'ready');
		await page.keyboard.press('e');
		await expect(player(page)).toHaveAttribute('data-editor', 'on');
		await expect(player(page)).toHaveAttribute('data-caret', '1:1:1');
	};
	const library = page.getByRole('link', { name: 'Library' });
	const fretOf = async () => {
		const draft = await request.get(`/api/tabs/${id}/draft`);
		const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(
			new Uint8Array(await draft.body())
		);
		return score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0].fret;
	};

	await start();
	await page.keyboard.press('7');
	await expect(player(page)).toHaveAttribute('data-draft', 'pending');
	await library.click();
	await expect(page).toHaveURL(/\/$/);
	expect(asked).toEqual([]);
	expect(await fretOf()).toBe(7);

	// Back, too.
	await start();
	await page.keyboard.press('8');
	await expect(player(page)).toHaveAttribute('data-draft', 'pending');
	await page.evaluate(() => history.back());
	await expect(page).toHaveURL(/\?q=/);
	// The browser shows that address already while the app holds the page for the save.
	await expect(player(page)).toHaveCount(0);
	expect(asked).toEqual([]);
	expect(await fretOf()).toBe(8);

	// A server that does not take them: stay, or leave without them.
	await start();
	await page.route('**/draft', (route) =>
		route.request().method() === 'PUT' ? route.abort() : route.fallback()
	);
	await page.keyboard.press('9');
	await library.click();
	await expect.poll(() => asked).toEqual([expect.stringContaining('could not be saved')]);
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	answer = true;
	await library.click();
	await expect(page).toHaveURL(/\/$/);
	expect(asked).toHaveLength(2);
	expect(await fretOf()).toBe(8);
});

test('sends the last edits as soon as the page is hidden', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	await page.keyboard.press('7');
	await expect(player(page)).toHaveAttribute('data-draft', 'pending');
	// Within the same turn: the autosave's own timer has no part in it.
	const sent = await page.evaluate(async () => {
		const requests: string[] = [];
		const fetch = window.fetch.bind(window);
		window.fetch = (input, init) => {
			requests.push(`${init?.method} ${input as string}`);
			return fetch(input, init);
		};
		Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));
		await new Promise((resolve) => setTimeout(resolve, 0));
		return requests;
	});
	expect(sent).toEqual([`PUT /api/tabs/${id}/draft`]);
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
});

test('saves the draft as the next revision', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);

	// Keys alone: Right to beat 4, then a fret.
	for (let beat = 1; beat < 4; beat++) await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-caret', '1:4:1');
	await redraw(page, () => page.keyboard.press('5'));
	await expect(player(page)).toHaveAttribute('data-caret-fret', '5');

	await editorBar(page).getByRole('button', { name: 'Save revision' }).click();
	const form = page.getByRole('dialog', { name: 'Save revision' });
	await form.getByRole('textbox').fill('Fifth fret');
	await form.getByRole('button', { name: 'Save as revision 2' }).click();
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await expect(player(page)).toHaveAttribute('data-draft', 'none');
	await expect(editorBar(page).getByText('Revision 2')).toBeVisible();

	const revision = await revisionOf(request, id);
	expect(revision).toMatchObject({ number: 2, source: 'edit', note: 'Fifth fret' });
	expect((await request.get(`/api/tabs/${id}/draft`)).status()).toBe(404);
	const file = await request.get(`/api/tabs/${id}/file`);
	expect(file.status()).toBe(200);
	const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(await file.body()));
	const beats = score.tracks[0].staves[0].bars[0].voices[0].beats;
	expect(beats.map((beat) => beat.notes.map((note) => note.fret))).toEqual([[0], [0], [1], [5]]);

	// The saved revision is what the player has now, in and out of the editor.
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await expect(player(page)).toHaveAttribute('data-source', 'revision');
	await open(page, id);
	await expect(page.getByText('This tab has an unsaved draft')).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await expect(fret(page, 5)).toHaveCount(1);
});

test('a revision saved from Share is not edited as the one before it', async ({
	page,
	request
}) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	await editFirstBar(page);
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-source', 'revision');
	await expect(fret(page, 12)).toHaveCount(0);

	// The draft becomes revision 2, whose file does not arrive: revision 1 stays in the player.
	await page.route('**/file', (route) => route.abort());
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page.getByRole('button', { name: 'Share', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Share this tab' });
	await dialog.getByRole('button', { name: 'Save revision' }).click();
	await expect(dialog.getByRole('status')).toHaveText(/the link shows revision 2/);
	await dialog.getByRole('button', { name: 'Close' }).click();
	await expect(page.getByText(/The saved revision could not be loaded/)).toBeVisible();

	await page.keyboard.press('e');
	await expect(page.getByText(/another version of this tab.*Reload the page/)).toBeVisible();
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await page.unroute('**/file');
	await open(page, id);
	await enterEditor(page);
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await expect(fret(page, 12)).toHaveCount(1);
});

test('names the number the next revision gets after the newest was deleted', async ({
	page,
	request
}) => {
	const id = await upload(request);
	const restored = await request.post(`/api/tabs/${id}/revisions`, {
		data: { from: 'revision', revision: 1 }
	});
	expect(restored.status()).toBe(201);
	expect((await request.delete(`/api/tabs/${id}/revisions/2`)).ok()).toBe(true);

	// Revision 1 is current again, but the number 2 is used up.
	await open(page, id);
	await enterEditor(page);
	await expect(player(page)).toHaveAttribute('data-revision', '1');
	await editFirstBar(page);
	await editorBar(page).getByRole('button', { name: 'Save revision' }).click();
	const form = page.getByRole('dialog', { name: 'Save revision' });
	await form.getByRole('button', { name: 'Save as revision 3' }).click();
	await expect(player(page)).toHaveAttribute('data-revision', '3');
	expect((await revisionOf(request, id)).number).toBe(3);
});

test('discards a draft', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	await editFirstBar(page);
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');

	await editorBar(page).getByRole('button', { name: 'Discard draft' }).click();
	const confirm = page.getByRole('dialog', { name: 'Discard the draft?' });
	await redraw(page, () => confirm.getByRole('button', { name: 'Discard' }).click());
	await expect(confirm).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-draft', 'none');
	await expect(player(page)).toHaveAttribute('data-source', 'revision');
	await expect(player(page)).toHaveAttribute('data-revision', '1');
	await expect(fret(page, 12)).toHaveCount(0);
	expect((await request.get(`/api/tabs/${id}/draft`)).status()).toBe(404);
	expect((await revisionOf(request, id)).number).toBe(1);

	// Still in the editor, on the saved revision.
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await fret(page, 3).first().click();
	await expect(player(page)).toHaveAttribute('data-caret-fret', '3');
});

/** The filled note heads drawn: snares, kicks and toms. */
const heads = (page: Page) => notation(page).locator('text', { hasText: '\ue0a4' });

test('adds hits to a drum track with a key and saves them as a revision', async ({
	page,
	request
}) => {
	const id = await upload(request);
	await open(page, id);
	await page.getByRole('button', { name: /Track:/ }).click();
	await redraw(page, () =>
		page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name: /Drums/ }).click()
	);
	await enterEditor(page);
	await expect(player(page)).toHaveAttribute('data-editable', 'yes');
	await expect(player(page)).toHaveAttribute('data-caret-piece', 'Snare');
	await expect(player(page)).toHaveAttribute('data-caret-hit', 'no');
	await expect(player(page)).toHaveAttribute('data-caret-instrument', '');
	await expect(editorBar(page).getByLabel('Caret', { exact: true })).toHaveText(
		/Bar 1 · Beat 1 ·\s+Snare · No hit/
	);

	// A snare on the first beat, beside its kick. The fixture has 28 quarter-note
	// kicks and snares; while the page is being drawn again there are none to count.
	const before = 28;
	await expect(heads(page)).toHaveCount(before);
	await redraw(page, () => page.keyboard.press('x'));
	await expect(player(page)).toHaveAttribute('data-caret-hit', 'yes');
	await expect(heads(page)).toHaveCount(before + 1);

	// The caret's marker is on the new note head: a click there finds the snare again.
	const [column, , row] = (await player(page).getAttribute('data-caret'))!.split(':');
	expect(column).toBe('1');
	await page.keyboard.press('ArrowUp');
	await expect(player(page)).toHaveAttribute('data-caret-piece', 'High Tom');
	await page.keyboard.press('ArrowDown');
	await expect(player(page)).toHaveAttribute('data-caret', `1:1:${row}`);
	const marker = (await page.locator('.caret-string').boundingBox())!;
	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-caret', `1:2:${row}`);
	await page.keyboard.press('ArrowUp');
	await page.mouse.click(marker.x + marker.width / 2, marker.y + marker.height / 2);
	await expect(player(page)).toHaveAttribute('data-caret', `1:1:${row}`);

	// What is for strings is off, and its keys do nothing here or in the player.
	await expect(editorBar(page).getByRole('button', { name: 'Tie' })).toBeDisabled();
	await expect(editorBar(page).getByRole('button', { name: 'Slide' })).toBeDisabled();
	await expect(editorBar(page).getByRole('button', { name: 'Dotted' })).toBeEnabled();
	const drawn = await player(page).getAttribute('data-render-count');
	for (const key of ['5', 's', 'l', 'p']) await page.keyboard.press(key);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await editorBar(page).getByRole('button', { name: 'Editor keys' }).click();
	const keys = page.getByRole('dialog', { name: 'Editor keys' });
	await expect(keys).toContainText('Hit, or take the hit off');
	await expect(keys).toContainText('Piece above');
	await expect(keys).not.toContainText('Fret');
	await expect(keys).not.toContainText('Vibrato');
	await page.keyboard.press('Escape');
	expect(await player(page).getAttribute('data-render-count')).toBe(drawn);

	// The last hits of a beat taken off leave a rest.
	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-caret-hit', 'yes');
	await redraw(page, () => page.keyboard.press('r'));
	await expect(player(page)).toHaveAttribute('data-caret-hit', 'no');
	await expect(editorBar(page).getByRole('button', { name: 'Rest' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await redraw(page, () => page.keyboard.press('Control+z'));
	await expect(player(page)).toHaveAttribute('data-caret-hit', 'yes');

	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
	await editorBar(page).getByRole('button', { name: 'Save revision' }).click();
	await page
		.getByRole('dialog', { name: 'Save revision' })
		.getByRole('button', { name: /Save as revision/ })
		.click();
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await open(page, id);
	await expect(player(page)).toHaveAttribute('data-track', '2');
	await expect(heads(page)).toHaveCount(before + 1);
	await enterEditor(page);
	await expect(player(page)).toHaveAttribute('data-caret-piece', 'Snare');
	await expect(player(page)).toHaveAttribute('data-caret-hit', 'yes');
});

test('adds techniques with keys and from the menus, and undoes them', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	await fret(page, 3).first().click();
	await expect(player(page)).toHaveAttribute('data-caret', '1:4:1');
	await expect(player(page)).toHaveAttribute('data-caret-techniques', '');

	// P: palm mute, drawn as "P.M." over the tab.
	await redraw(page, () => page.keyboard.press('p'));
	await expect(player(page)).toHaveAttribute('data-caret-techniques', 'palmMute');
	await expect(notation(page).locator('text', { hasText: /^P\.M\.$/ })).toHaveCount(1);

	// A full bend from the Bend menu, drawn with its amount.
	await editorBar(page).getByRole('button', { name: 'Bend', exact: true }).click();
	const menu = page.getByRole('dialog', { name: 'Bend' });
	await redraw(page, () => menu.getByRole('button', { name: 'Bend, full', exact: true }).click());
	await expect(menu).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-caret-techniques', 'bend:bend:4 palmMute');
	await expect(notation(page).locator('text', { hasText: /^full$/ })).toHaveCount(1);
	await expect(editorBar(page).getByRole('button', { name: 'P.M.' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);

	// H needs a following note on the string: bar 2 starts with one.
	await redraw(page, () => page.keyboard.press('h'));
	await expect(player(page)).toHaveAttribute(
		'data-caret-techniques',
		'hammer bend:bend:4 palmMute'
	);

	await redraw(page, () => page.keyboard.press('Control+z'));
	await redraw(page, () => page.keyboard.press('Control+z'));
	await expect(player(page)).toHaveAttribute('data-caret-techniques', 'palmMute');
	await expect(notation(page).locator('text', { hasText: /^full$/ })).toHaveCount(0);
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
});

test('adds a grace note, a trill and strokes from the Other menu, kept in the saved revision', async ({
	page,
	request
}) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	const other = async (choice: string) => {
		await editorBar(page).getByRole('button', { name: 'Other techniques' }).click();
		const menu = page.getByRole('dialog', { name: 'Other techniques' });
		await menu.getByRole('button', { name: choice, exact: true }).click();
		await expect(menu).toHaveCount(0);
	};
	const techniques = (names: string) =>
		expect(player(page)).toHaveAttribute('data-caret-techniques', names);

	await redraw(page, () => other('Trill, 2 frets up'));
	await techniques('trill:2');
	// Drawn with the fret it goes to.
	await expect(notation(page).locator('text', { hasText: /^\(2\)$/ })).toHaveCount(1);
	await redraw(page, () => other('Pick stroke down'));
	await redraw(page, () => other('Staccato'));
	await techniques('stroke:down staccato trill:2');

	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-caret', '1:2:1');
	await redraw(page, () => other('Tremolo picking, 16th notes'));
	await techniques('tremolo:16');

	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-caret', '1:3:1');
	await redraw(page, () => page.keyboard.press('g'));
	await techniques('grace');
	await expect(editorBar(page).getByText('Bar not full')).toBeVisible();

	await saveAndReopen(page, id);
	await techniques('stroke:down staccato trill:2');
	await page.keyboard.press('ArrowRight');
	await techniques('tremolo:16');
	await page.keyboard.press('ArrowRight');
	await techniques('grace');
});

test('inserts and deletes bars, and sets time signature, tempo and repeats', async ({
	page,
	request
}) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	await expect(player(page)).toHaveAttribute('data-bar-count', '8');
	const barMenu = async (item: string) => {
		await editorBar(page).getByRole('button', { name: 'Bar', exact: true }).click();
		await page.getByRole('dialog', { name: 'Bar' }).getByRole('button', { name: item }).click();
	};

	await redraw(page, () => barMenu('Insert bar after'));
	await expect(player(page)).toHaveAttribute('data-bar-count', '9');
	await expect(player(page)).toHaveAttribute('data-caret', '2:1:1');
	await redraw(page, () => page.keyboard.press('7'));
	await expect(fret(page, 7)).toHaveCount(1);

	// Ctrl+Delete deletes the bar in every track; Shift+Insert inserts one before the caret's.
	await redraw(page, () => page.keyboard.press('Control+Delete'));
	await expect(player(page)).toHaveAttribute('data-bar-count', '8');
	await expect(fret(page, 7)).toHaveCount(0);
	await redraw(page, () => page.keyboard.press('Shift+Insert'));
	await expect(player(page)).toHaveAttribute('data-bar-count', '9');
	await expect(player(page)).toHaveAttribute('data-caret', '2:1:1');

	await barMenu('Time signature…');
	const time = page.getByRole('dialog', { name: 'Time signature' });
	await time.getByRole('spinbutton', { name: 'Beats' }).fill('3');
	await time.getByRole('combobox', { name: 'Note value' }).selectOption('4');
	await redraw(page, () => time.getByRole('button', { name: 'Apply' }).click());
	await expect(player(page)).toHaveAttribute('data-caret-time-signature', '3/4');

	await barMenu('Tempo…');
	const tempo = page.getByRole('dialog', { name: 'Tempo' });
	await tempo.getByRole('spinbutton').fill('90');
	await redraw(page, () => tempo.getByRole('button', { name: 'Apply' }).click());
	await expect(player(page)).toHaveAttribute('data-caret-tempo', '90');

	await redraw(page, () => barMenu('Repeat start'));
	await barMenu('Repeat end…');
	const repeat = page.getByRole('dialog', { name: 'Repeat end' });
	await repeat.getByRole('combobox').selectOption('3');
	await redraw(page, () => repeat.getByRole('button', { name: 'Apply' }).click());
	await expect(player(page)).toHaveAttribute('data-caret-repeat', 'start end:3');

	for (let step = 0; step < 4; step++) {
		await redraw(page, () => page.keyboard.press('Control+z'));
	}
	await expect(player(page)).toHaveAttribute('data-caret-repeat', '');
	await expect(player(page)).toHaveAttribute('data-caret-tempo', '120');
	await expect(player(page)).toHaveAttribute('data-caret-time-signature', '4/4');
	await redraw(page, () => page.keyboard.press('Control+z'));
	await expect(player(page)).toHaveAttribute('data-bar-count', '8');
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
});

/** Applies a dialog of the Bar or Track menu, filled in by `fill`. */
async function fromMenu(
	page: Page,
	menu: 'Bar' | 'Track',
	item: string,
	fill: (dialog: Locator) => Promise<unknown>
) {
	await editorBar(page).getByRole('button', { name: menu, exact: true }).click();
	await page.getByRole('dialog', { name: menu }).getByRole('button', { name: item }).click();
	const dialog = page.getByRole('dialog', { name: item.replace('…', '') });
	await fill(dialog);
	await redraw(page, () => dialog.getByRole('button', { name: 'Apply' }).click());
}

test('Space plays after a dialog filled in with Tab and Enter', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	const bar = editorBar(page).getByRole('button', { name: 'Bar', exact: true });
	const menu = page.getByRole('dialog', { name: 'Bar', exact: true });

	await bar.click();
	await menu.getByRole('button', { name: 'Tempo…' }).click();
	const tempo = page.getByRole('dialog', { name: 'Tempo' });
	await tempo.getByRole('spinbutton').fill('150');
	await page.keyboard.press('Tab');
	await page.keyboard.press('Tab');
	await expect(tempo.getByRole('button', { name: 'Apply' })).toBeFocused();
	await redraw(page, () => page.keyboard.press('Enter'));
	await expect(player(page)).toHaveAttribute('data-caret-tempo', '150');
	await expect(bar).toBeFocused();
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect(menu).toBeHidden();
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');

	// Reached with Tab on the page itself, the button is what Space presses.
	await page.keyboard.press('Tab');
	await page.keyboard.press('Shift+Tab');
	await expect(bar).toBeFocused();
	await page.keyboard.press('Space');
	await expect(menu).toBeVisible();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');
});

test('the toolbar takes two rows on a laptop', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	const beats = editorBar(page).getByRole('group', { name: 'Beats' });
	/** The buttons of each row: a new row starts under everything of the one before. */
	const rows = () =>
		editorBar(page).evaluate((toolbar) => {
			const boxes = [...toolbar.querySelectorAll('button')]
				.map((button) => ({ button, box: button.getBoundingClientRect() }))
				.filter(({ box }) => box.height > 0)
				.sort((a, b) => a.box.top - b.box.top);
			const found: { bottom: number; names: string[] }[] = [];
			for (const { button, box } of boxes) {
				if (!found.length || box.top >= found.at(-1)!.bottom) {
					found.push({ bottom: box.bottom, names: [] });
				}
				const row = found.at(-1)!;
				row.bottom = Math.max(row.bottom, box.bottom);
				row.names.push(button.getAttribute('aria-label') ?? button.textContent.trim());
			}
			return found.map(({ names }) => names);
		});
	for (const width of [1366, 1280]) {
		await page.setViewportSize({ width, height: 720 });
		await expect.poll(async () => (await rows()).length).toBe(2);
		expect((await rows())[0]).toEqual(
			expect.arrayContaining(['Insert beat', 'Delete beat', 'Bar', 'Track'])
		);
	}
	await redraw(page, () => beats.getByRole('button', { name: 'Insert beat' }).click());
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
	await expect.poll(async () => (await rows()).length).toBe(2);
});

test('writes first and second endings, a triplet feel and a quintuplet, kept in the saved revision', async ({
	page,
	request
}) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	const barDialog = (item: string, fill: (dialog: Locator) => Promise<unknown>) =>
		fromMenu(page, 'Bar', item, fill);
	const drawnText = (text: RegExp) => notation(page).locator('text', { hasText: text });
	const row = page.locator('.rhythm text');

	// Five sixteenths' first note: the number stands under it.
	await redraw(page, async () => {
		await editorBar(page).getByRole('button', { name: 'Tuplet', exact: true }).click();
		await page.getByRole('button', { name: '5 in the time of 4' }).click();
	});
	await expect(row.filter({ hasText: /^5$/ })).toHaveCount(1);
	await redraw(page, () => page.keyboard.press('Control+z'));
	await expect(row.filter({ hasText: /^5$/ })).toHaveCount(0);

	await barDialog('Triplet feel…', (dialog) =>
		dialog.getByRole('combobox').selectOption({ label: 'Swung eighths (triplet feel)' })
	);
	await barDialog('Repeat end…', (dialog) => dialog.getByRole('combobox').selectOption('2'));
	await barDialog('Alternate ending…', (dialog) =>
		dialog.getByRole('checkbox', { name: '1' }).check()
	);
	await expect(player(page)).toHaveAttribute('data-caret-repeat', 'end:2 ending:1');
	for (let beat = 0; beat < 4; beat++) await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-caret', '2:1:1');
	await barDialog('Alternate ending…', (dialog) =>
		dialog.getByRole('checkbox', { name: '2' }).check()
	);
	await expect(player(page)).toHaveAttribute('data-caret-repeat', 'ending:2');
	await expect(drawnText(/^1\. $/)).toHaveCount(1);
	await expect(drawnText(/^2\. $/)).toHaveCount(1);

	await saveAndReopen(page, id);
	await expect(player(page)).toHaveAttribute('data-caret-repeat', 'end:2 ending:1');
	await expect(editorBar(page).getByText('Triplet feel')).toBeVisible();
	await expect(drawnText(/^2\. $/)).toHaveCount(1);
});

test('names a section and a chord and writes lyrics, kept in the saved revision', async ({
	page,
	request
}) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	const drawnText = (text: string) => notation(page).getByText(text, { exact: true });
	const words = page.locator('.lyrics text');

	await fromMenu(page, 'Bar', 'Section name…', (dialog) =>
		dialog.getByRole('textbox').fill('Theme & more')
	);
	await expect(drawnText('Theme & more')).toHaveCount(1);
	await fromMenu(page, 'Bar', 'Chord name…', (dialog) => dialog.getByRole('textbox').fill('Cadd9'));
	await expect(drawnText('Cadd9')).toHaveCount(1);
	// The dialog starts with what is there; changed, it is another chord.
	await fromMenu(page, 'Bar', 'Chord name…', async (dialog) => {
		await expect(dialog.getByRole('textbox')).toHaveValue('Cadd9');
		await dialog.getByRole('textbox').fill('C/G');
	});
	await expect(drawnText('Cadd9')).toHaveCount(0);

	await fromMenu(page, 'Track', 'Lyrics…', async (dialog) => {
		await dialog.getByRole('textbox', { name: 'Line 1' }).fill('Joy-ful _ sing');
		await dialog.getByRole('button', { name: 'Add a line' }).click();
		const second = dialog.getByRole('textbox', { name: 'Line 2' });
		await second.fill('la '.repeat(500));
		await expect(dialog.getByRole('status')).toContainText('no note left');
		await second.fill('Glad-ly');
		await expect(dialog.getByRole('status')).toHaveCount(0);
		await dialog.getByRole('spinbutton', { name: 'Line 2 from bar' }).fill('2');
	});
	await expect(words).toHaveText(['Joy-', 'ful', 'sing', 'Glad-', 'ly']);

	await saveAndReopen(page, id);
	await expect(drawnText('Theme & more')).toHaveCount(1);
	await expect(drawnText('C/G')).toHaveCount(1);
	await expect(words).toHaveText(['Joy-', 'ful', 'sing', 'Glad-', 'ly']);

	// The chords view reads them as well.
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await page.getByRole('button', { name: 'View', exact: true }).click();
	await page.getByRole('button', { name: 'Chords view' }).click();
	const sheet = page.getByRole('region', { name: 'Chords view' });
	await expect(sheet.getByRole('heading', { name: 'Theme & more' })).toBeVisible();
	await expect(sheet.getByText('C/G', { exact: true }).first()).toBeVisible();
	// The bars without a name of their own keep the detected ones.
	await expect(sheet).toContainText('the others are detected from the notes');
	expect(await sheet.locator('.chord').count()).toBeGreaterThan(1);
	await expect(sheet.getByText('Joyful sing')).toBeVisible();
});

test('creates a new blank tab, types notes into it and saves a revision', async ({
	page,
	request
}) => {
	const title = `Blank ${unique()}`;
	await page.goto('/');
	await page.getByRole('button', { name: 'Add tabs' }).click();
	await page.getByRole('button', { name: 'New blank tab…' }).click();
	const form = page.getByRole('dialog', { name: 'New tab' });
	await form.getByRole('textbox', { name: 'Title' }).fill(title);
	await form.getByRole('textbox', { name: 'Artist' }).fill('Nobody');
	await form.getByRole('combobox', { name: 'Tuning' }).selectOption('Drop D');
	await expect(form.getByText('D2 A2 D3 G3 B3 E4')).toBeVisible();
	await form.getByRole('spinbutton', { name: 'Tempo (BPM)' }).fill('90');
	await form.getByRole('spinbutton', { name: 'Beats per bar' }).fill('3');
	await form.getByRole('button', { name: 'Create' }).click();

	// The new tab opens straight in the editor, caret on its first beat.
	await expect(page).toHaveURL(/\/tab\/\d+\?edit$/);
	const id = Number(/\/tab\/(\d+)/.exec(page.url())?.[1]);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(player(page)).toHaveAttribute('data-revision', '1');
	await expect(player(page)).toHaveAttribute('data-bar-count', '4');
	await expect(player(page)).toHaveAttribute('data-caret', '1:1:1');
	await expect(player(page)).toHaveAttribute('data-caret-time-signature', '3/4');
	await expect(player(page)).toHaveAttribute('data-caret-tempo', '90');
	await expect(page.getByRole('heading', { name: title })).toBeVisible();

	await redraw(page, () => page.keyboard.press('5'));
	await expect(player(page)).toHaveAttribute('data-caret-fret', '5');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowDown');
	await redraw(page, () => page.keyboard.press('7'));
	await expect(player(page)).toHaveAttribute('data-caret', '1:2:2');
	await expect(fret(page, 5)).toHaveCount(1);
	await expect(fret(page, 7)).toHaveCount(1);

	await editorBar(page).getByRole('button', { name: 'Save revision' }).click();
	const save = page.getByRole('dialog', { name: 'Save revision' });
	await save.getByRole('button', { name: 'Save as revision 2' }).click();
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await expect(player(page)).toHaveAttribute('data-draft', 'none');

	const tab = (await (await request.get(`/api/tabs/${id}`)).json()) as {
		title: string;
		artist: string;
		revision: { number: number; source: string };
	};
	expect(tab).toMatchObject({ title, artist: 'Nobody', revision: { number: 2, source: 'edit' } });
	const file = await request.get(`/api/tabs/${id}/file`);
	const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(await file.body()));
	expect(score.tempo).toBe(90);
	expect(score.masterBars[0].timeSignatureNumerator).toBe(3);
	expect([...score.tracks[0].staves[0].tuning].reverse()).toEqual([38, 45, 50, 55, 59, 64]);
	const beats = score.tracks[0].staves[0].bars[0].voices[0].beats;
	expect(beats.map((beat) => beat.notes.map((note) => [note.string, note.fret]))).toEqual([
		[[6, 5]],
		[[5, 7]]
	]);
});

test('writes on past the last bar in the same rhythm, on any instrument', async ({
	page,
	request
}) => {
	const response = await request.post('/api/tabs', {
		data: {
			title: `Banjo ${unique()}`,
			track: { name: '', instrument: 105, tuning: [40, 45, 50, 55, 59, 64], capo: 0 },
			timeSignature: { numerator: 1, denominator: 4 }
		}
	});
	expect(response.status()).toBe(201);
	const { id } = (await response.json()) as { id: number };
	await page.goto(`/tab/${id}?edit`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(player(page)).toHaveAttribute('data-editable', 'yes');
	await expect(player(page)).toHaveAttribute('data-caret', '1:1:1');

	// Eighths, two to a bar, through the four bars: the duration is chosen once.
	await redraw(page, () => page.keyboard.press('5'));
	await redraw(page, () => page.keyboard.press('+'));
	for (let bar = 1; bar <= 4; bar++) {
		await expect(player(page)).toHaveAttribute('data-caret', `${bar}:1:1`);
		await expect(player(page)).toHaveAttribute('data-caret-duration', '8');
		await redraw(page, () => page.keyboard.press('7'));
		await redraw(page, () => page.keyboard.press('ArrowRight'));
		await expect(player(page)).toHaveAttribute('data-caret', `${bar}:2:1`);
		await page.keyboard.press('ArrowRight');
	}
	await expect(player(page)).toHaveAttribute('data-caret', '5:1:1');
	await expect(player(page)).toHaveAttribute('data-bar-count', '5');
	await expect(player(page)).toHaveAttribute('data-caret-duration', '8');
	await redraw(page, () => page.keyboard.press('Control+z'));
	await expect(player(page)).toHaveAttribute('data-bar-count', '4');
	await expect(player(page)).toHaveAttribute('data-caret', '4:2:1');

	// Still editable once the draft is loaded from the server.
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
	await open(page, id);
	await enterEditor(page);
	await expect(player(page)).toHaveAttribute('data-source', 'draft');
	await expect(player(page)).toHaveAttribute('data-editable', 'yes');
	await expect(fret(page, 7)).toHaveCount(4);
});

test('adds a track, changes its settings and instrument, deletes tracks, and undoes it', async ({
	page,
	request
}) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	await expect(player(page)).toHaveAttribute('data-track-count', '3');
	const trackMenu = async (item: string) => {
		await editorBar(page).getByRole('button', { name: 'Track', exact: true }).click();
		await page.getByRole('dialog', { name: 'Track' }).getByRole('button', { name: item }).click();
	};

	await trackMenu('Add track…');
	const add = page.getByRole('dialog', { name: 'Add track' });
	await add.getByRole('textbox', { name: 'Track name' }).fill('Rhythm');
	await add.getByRole('combobox', { name: 'Strings' }).selectOption('7');
	await expect(add.getByRole('combobox', { name: 'Tuning' })).toHaveValue('B standard');
	await redraw(page, () => add.getByRole('button', { name: 'Add track' }).click());
	await expect(player(page)).toHaveAttribute('data-track-count', '4');
	await expect(player(page)).toHaveAttribute('data-track', '3');
	await expect(player(page)).toHaveAttribute('data-editable', 'yes');
	await expect(player(page)).toHaveAttribute('data-caret', '1:1:1');
	await expect(page.getByRole('button', { name: /Track:/ })).toContainText('Rhythm');
	await redraw(page, () => page.keyboard.press('5'));
	await expect(fret(page, 5)).toHaveCount(1);

	await trackMenu('Track settings…');
	const settings = page.getByRole('dialog', { name: 'Track settings' });
	await expect(settings.getByRole('textbox', { name: 'Track name' })).toHaveValue('Rhythm');
	await settings.getByRole('spinbutton', { name: 'Capo' }).fill('2');
	await redraw(page, () => settings.getByRole('button', { name: 'Apply' }).click());
	await page.getByRole('button', { name: /Track:/ }).click();
	await expect(
		page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name: /Rhythm/ })
	).toContainText('Acoustic Guitar (steel), capo 2');
	await page.keyboard.press('Escape');

	await trackMenu('Instrument change…');
	const instrument = page.getByRole('dialog', { name: 'Instrument change' });
	await instrument.getByRole('combobox').selectOption({ label: 'Distortion Guitar' });
	await redraw(page, () => instrument.getByRole('button', { name: 'Apply' }).click());
	await expect(player(page)).toHaveAttribute('data-caret-instrument', '30');
	await expect(editorBar(page)).toContainText('Distortion Guitar from here');

	// Undo walks back through the instrument change, the settings, the note and the track.
	for (let step = 0; step < 4; step++) {
		await redraw(page, () => page.keyboard.press('Control+z'));
	}
	await expect(player(page)).toHaveAttribute('data-track-count', '3');
	await expect(player(page)).toHaveAttribute('data-track', '0');

	// A drum track can be deleted too.
	await page.getByRole('button', { name: /Track:/ }).click();
	await redraw(page, () =>
		page.getByRole('dialog', { name: 'Tracks' }).getByRole('button', { name: /Drums/ }).click()
	);
	await expect(player(page)).toHaveAttribute('data-track', '2');
	await trackMenu('Delete track');
	const confirm = page.getByRole('dialog', { name: 'Delete track?' });
	await expect(confirm).toContainText('“Drums”');
	await redraw(page, () => confirm.getByRole('button', { name: 'Delete track' }).click());
	await expect(player(page)).toHaveAttribute('data-track-count', '2');
	await expect(player(page)).toHaveAttribute('data-track', '1');
	await expect(page.getByRole('button', { name: /Track:/ })).toContainText('Bass');
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');

	const draft = await request.get(`/api/tabs/${id}/draft`);
	const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(
		new Uint8Array(await draft.body())
	);
	expect(score.tracks.map((track) => track.name)).toEqual(['Lead Guitar', 'Bass']);
});

test('no track stays silent for a solo of a track that moved or was deleted', async ({
	page,
	request
}) => {
	// The loudest sample the synthesizer's worker has made.
	await page.addInitScript(() => {
		const state = window as unknown as { loudest: number };
		state.loudest = 0;
		window.Worker = class extends Worker {
			constructor(url: string | URL, options?: WorkerOptions) {
				super(url, options);
				this.addEventListener('message', ({ data }: MessageEvent) => {
					const { cmd, samples } = data as { cmd?: string; samples?: Float32Array };
					if (cmd !== 'alphaSynth.output.addSamples' || !samples) return;
					for (const sample of samples) {
						state.loudest = Math.max(state.loudest, Math.abs(sample));
					}
				});
			}
		};
	});
	const id = await upload(request);
	await open(page, id);
	const mixer = page.getByRole('dialog', { name: 'Mixer' });
	const inMixer = async (button: string, pressed: string) => {
		await page.getByRole('button', { name: 'Mixer' }).click();
		await mixer.getByRole('button', { name: button }).click();
		await expect(mixer.getByRole('button', { name: button })).toHaveAttribute(
			'aria-pressed',
			pressed
		);
		await page.keyboard.press('Escape');
		await expect(mixer).toBeHidden();
	};
	const deleteTrack = async (left: string) => {
		await editorBar(page).getByRole('button', { name: 'Track', exact: true }).click();
		await page
			.getByRole('dialog', { name: 'Track' })
			.getByRole('button', { name: 'Delete track' })
			.click();
		const confirm = page.getByRole('dialog', { name: 'Delete track?' });
		await redraw(page, () => confirm.getByRole('button', { name: 'Delete track' }).click());
		await expect(player(page)).toHaveAttribute('data-track-count', left);
	};
	const sounds = async () => {
		await page.evaluate(() => void ((window as unknown as { loudest: number }).loudest = 0));
		await page.getByRole('button', { name: 'Play', exact: true }).click();
		await expect(player(page)).toHaveAttribute('data-playback', 'playing');
		await expect
			.poll(() => page.evaluate(() => (window as unknown as { loudest: number }).loudest))
			.toBeGreaterThan(0.01);
		await page.getByRole('button', { name: 'Pause', exact: true }).click();
		await expect(player(page)).toHaveAttribute('data-playback', 'paused');
	};

	// The drums, solo, move up a place when the guitar goes.
	await inMixer('Solo Drums', 'true');
	await enterEditor(page);
	await deleteTrack('2');
	await inMixer('Solo Drums', 'false');
	await sounds();

	// The bass is deleted while it is solo.
	await inMixer('Solo Bass', 'true');
	await deleteTrack('1');
	await sounds();
});

test('adds a drum track to a tab and plays it', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);
	await editorBar(page).getByRole('button', { name: 'Track', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Track' })
		.getByRole('button', { name: 'Add track…' })
		.click();
	const add = page.getByRole('dialog', { name: 'Add track' });
	await add.getByRole('combobox', { name: 'Instrument' }).selectOption({ label: 'Drums' });
	await expect(add.getByRole('combobox', { name: 'Tuning' })).toHaveCount(0);
	await add.getByRole('textbox', { name: 'Track name' }).fill('Brushes');
	await redraw(page, () => add.getByRole('button', { name: 'Add track' }).click());
	await expect(player(page)).toHaveAttribute('data-track-count', '4');
	await expect(player(page)).toHaveAttribute('data-track', '3');
	await expect(player(page)).toHaveAttribute('data-editable', 'yes');
	await expect(player(page)).toHaveAttribute('data-caret-piece', 'Snare');

	await redraw(page, () => page.keyboard.press('x'));
	await expect(heads(page)).toHaveCount(1);
	await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-caret', /^1:2:/);
	await page.keyboard.press('ArrowUp');
	await redraw(page, () => page.keyboard.press('x'));
	await expect(heads(page)).toHaveCount(2);

	await expect(player(page)).toHaveAttribute('data-audio', 'ready');
	const from = Number(await player(page).getAttribute('data-time'));
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect
		.poll(async () => Number(await player(page).getAttribute('data-time')))
		.toBeGreaterThan(from);
	await page.keyboard.press('Space');
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');

	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
	const draft = await request.get(`/api/tabs/${id}/draft`);
	const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(
		new Uint8Array(await draft.body())
	);
	expect(score.tracks[3].name).toBe('Brushes');
	expect(score.tracks[3].isPercussion).toBe(true);
	const { beats } = score.tracks[3].staves[0].bars[0].voices[0];
	expect(beats.map((beat) => beat.notes.map((note) => note.realValue))).toEqual([[38], [48]]);
});

test('starts a new tab with drums', async ({ page }) => {
	const title = `Beat ${unique()}`;
	await page.goto('/');
	await page.getByRole('button', { name: 'Add tabs' }).click();
	await page.getByRole('button', { name: 'New blank tab…' }).click();
	const form = page.getByRole('dialog', { name: 'New tab' });
	await form.getByRole('textbox', { name: 'Title' }).fill(title);
	await form.getByRole('combobox', { name: 'Instrument' }).selectOption({ label: 'Drums' });
	await form.getByRole('button', { name: 'Create' }).click();
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(player(page)).toHaveAttribute('data-caret-piece', 'Snare');
	await redraw(page, () => page.keyboard.press('x'));
	await expect(heads(page)).toHaveCount(1);
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
});

test('a track keeps its mixer channel while a draft has other tracks than the revision', async ({
	page,
	request
}) => {
	const id = await upload(request);
	await open(page, id);
	// The bass muted.
	await page.getByRole('button', { name: 'Mixer' }).click();
	const mixer = page.getByRole('dialog', { name: 'Mixer' });
	await mixer.getByRole('button', { name: 'Mute Bass' }).click();
	await page.keyboard.press('Escape');

	// The draft loses its first track.
	await enterEditor(page);
	await editorBar(page).getByRole('button', { name: 'Track', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Track' })
		.getByRole('button', { name: 'Delete track' })
		.click();
	await redraw(page, () =>
		page
			.getByRole('dialog', { name: 'Delete track?' })
			.getByRole('button', { name: 'Delete track' })
			.click()
	);
	await expect(player(page)).toHaveAttribute('data-track-count', '2');
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');

	const asLeft = async () => {
		await expect(player(page)).toHaveAttribute('data-track-count', '3');
		await page.getByRole('button', { name: 'Mixer' }).click();
		await expect(mixer.getByRole('button', { name: 'Mute Lead Guitar' })).toHaveAttribute(
			'aria-pressed',
			'false'
		);
		await expect(mixer.getByRole('button', { name: 'Mute Bass' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await page.keyboard.press('Escape');
	};
	// Outside the editor the revision's three tracks are back, each as it was left.
	await redraw(page, () => page.keyboard.press('e'));
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await asLeft();
	await open(page, id);
	await asLeft();
	// And in the editor again, the draft's two.
	await enterEditor(page);
	await expect(player(page)).toHaveAttribute('data-track-count', '2');
});

test('a deleted track that comes back is mixed as it was', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	const mixer = page.getByRole('dialog', { name: 'Mixer' });
	const mute = mixer.getByRole('button', { name: 'Mute Lead Guitar' });
	const volume = mixer.getByRole('slider', { name: 'Volume: Lead Guitar' });
	await page.getByRole('button', { name: 'Mixer' }).click();
	await mute.click();
	await volume.fill('40');
	await page.keyboard.press('Escape');
	const asLeft = async () => {
		await expect(player(page)).toHaveAttribute('data-track-count', '3');
		await page.getByRole('button', { name: 'Mixer' }).click();
		await expect(mute).toHaveAttribute('aria-pressed', 'true');
		await expect(volume).toHaveValue('40');
		await page.keyboard.press('Escape');
	};
	const deleteTrack = async () => {
		await editorBar(page).getByRole('button', { name: 'Track', exact: true }).click();
		await page
			.getByRole('dialog', { name: 'Track' })
			.getByRole('button', { name: 'Delete track' })
			.click();
		const confirm = page.getByRole('dialog', { name: 'Delete track?' });
		await redraw(page, () => confirm.getByRole('button', { name: 'Delete track' }).click());
		await expect(player(page)).toHaveAttribute('data-track-count', '2');
	};

	await enterEditor(page);
	await deleteTrack();
	await redraw(page, () => page.keyboard.press('Control+z'));
	await asLeft();

	await deleteTrack();
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
	// Another track's volume is saved without it.
	await page.getByRole('button', { name: 'Mixer' }).click();
	await mixer.getByRole('slider', { name: 'Volume: Bass' }).fill('70');
	await page.keyboard.press('Escape');
	await editorBar(page).getByRole('button', { name: 'Discard draft' }).click();
	await redraw(page, () =>
		page
			.getByRole('dialog', { name: 'Discard the draft?' })
			.getByRole('button', { name: 'Discard' })
			.click()
	);
	await asLeft();
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	await open(page, id);
	await asLeft();
});

test('undoing added bars faster than they are drawn breaks nothing', async ({ page, request }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	const response = await request.post('/api/tabs', {
		data: {
			title: `Quick ${unique()}`,
			track: { name: '', instrument: 25, tuning: [40, 45, 50, 55, 59, 64], capo: 0 },
			timeSignature: { numerator: 1, denominator: 4 }
		}
	});
	expect(response.status()).toBe(201);
	const { id } = (await response.json()) as { id: number };
	await open(page, id);
	await enterEditor(page);
	await expect(player(page)).toHaveAttribute('data-caret', '1:1:1');
	await expect(player(page)).toHaveAttribute('data-bar-count', '4');
	// A note a bar, on past the last one.
	for (let note = 0; note < 30; note++) {
		await page.keyboard.press('5');
		await page.keyboard.press('ArrowRight');
	}
	await expect(player(page)).toHaveAttribute('data-bar-count', '31');
	await expect(fret(page, 5)).toHaveCount(30);
	const undo = page.getByRole('button', { name: 'Undo' });
	while (await undo.isEnabled()) await page.keyboard.press('Control+z');
	await expect(player(page)).toHaveAttribute('data-bar-count', '4');
	await expect(fret(page, 5)).toHaveCount(0);
	expect(errors).toEqual([]);
});

test('copies, cuts and pastes bars with the keys', async ({ page, request }) => {
	const id = await upload(request);
	await open(page, id);
	await enterEditor(page);

	// Bar 1 (0 0 1 3 on the top string) over bar 2 (3 1 0, then 3 on the second string).
	await page.keyboard.press('Control+c');
	await expect(player(page)).toHaveAttribute('data-clipboard', '1');
	for (let beat = 0; beat < 4; beat++) await page.keyboard.press('ArrowRight');
	await expect(player(page)).toHaveAttribute('data-caret', '2:1:1');
	await expect(player(page)).toHaveAttribute('data-caret-fret', '3');
	await redraw(page, () => page.keyboard.press('Control+v'));
	await expect(player(page)).toHaveAttribute('data-caret', '2:1:1');
	await expect(player(page)).toHaveAttribute('data-caret-fret', '0');
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');

	// Cut leaves the bar empty; undo brings the paste back.
	await redraw(page, () => page.keyboard.press('Control+x'));
	await expect(player(page)).toHaveAttribute('data-caret-fret', '');
	await redraw(page, () => page.keyboard.press('Control+z'));
	await expect(player(page)).toHaveAttribute('data-caret-fret', '0');

	await editorBar(page).getByRole('button', { name: 'Bar', exact: true }).click();
	await expect(
		page.getByRole('dialog', { name: 'Bar' }).getByRole('button', { name: 'Paste 1 bar' })
	).toBeEnabled();
});
