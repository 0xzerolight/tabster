import * as alphaTab from '@coderline/alphatab';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The revisions screen against the production build. Each test uploads its
// own copy of Ode to Joy and saves an edit of bar 3 as revision 2 through the
// draft endpoints, then lists, compares, restores, downloads and deletes.

let counter = 0;
const unique = () => `rv${Date.now().toString(36)}${(counter++).toString(36)}`;

const fixture = () =>
	readFileSync(new URL('./fixtures/ode-to-joy.alphatex', import.meta.url), 'utf8').replace(
		/\\title "([^"]*)"/,
		`\\title "$1 ${unique()}"`
	);

/** Uploads the tab and saves revision 2, whose lead guitar plays fret 12 on bar 3's first beat. */
async function tabWithTwoRevisions(request: APIRequestContext): Promise<number> {
	const text = fixture();
	const uploaded = await request.post('/api/tabs', {
		multipart: {
			file: { name: 'ode-to-joy.alphatex', mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(uploaded.status()).toBe(201);
	const id = ((await uploaded.json()) as { id: number }).id;

	const score = alphaTab.importer.ScoreLoader.loadAlphaTex(text);
	score.tracks[0].staves[0].bars[2].voices[0].beats[0].notes[0].fret = 12;
	const bytes = new alphaTab.exporter.Gp7Exporter().export(score, null);
	const draft = await request.put(`/api/tabs/${id}/draft`, {
		headers: { 'content-type': 'application/x-guitar-pro' },
		data: Buffer.from(bytes)
	});
	expect(draft.ok()).toBe(true);
	const saved = await request.post(`/api/tabs/${id}/revisions`, {
		data: { from: 'draft', note: 'Bar 3 up an octave' }
	});
	expect(saved.status()).toBe(201);
	return id;
}

const row = (page: Page, number: number) => page.locator(`tr[data-revision="${number}"]`);
const compare = (page: Page) => page.getByRole('region', { name: 'Compare revisions' });
const pane = (page: Page, number: number) =>
	compare(page).getByRole('figure', { name: `Revision ${number}`, exact: true });

async function currentRevision(request: APIRequestContext, id: number) {
	const response = await request.get(`/api/tabs/${id}`);
	return ((await response.json()) as { revision: { number: number; source: string } }).revision;
}

test('lists the revisions and compares one with the one before', async ({ page, request }) => {
	const id = await tabWithTwoRevisions(request);
	await page.goto(`/tab/${id}`);
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page.getByRole('link', { name: 'Revisions' }).click();
	await expect(page).toHaveURL(new RegExp(`/tab/${id}/revisions$`));

	await expect(page.locator('tbody tr')).toHaveCount(2);
	await expect(row(page, 2)).toHaveAttribute('data-current', 'yes');
	await expect(row(page, 2)).toContainText('Editor');
	await expect(row(page, 2)).toContainText('Bar 3 up an octave');
	await expect(row(page, 1)).toContainText('Upload');
	await expect(row(page, 1).getByRole('button', { name: 'Compare' })).toBeDisabled();

	await row(page, 2).getByRole('button', { name: 'Compare' }).click();
	await expect(compare(page)).toHaveAttribute('data-status', 'ready');
	await expect(compare(page)).toHaveAttribute('data-changed-older', '3');
	await expect(compare(page)).toHaveAttribute('data-changed-newer', '3');
	await expect(compare(page).getByRole('status')).toHaveText(
		'Changed in revision 1: bar 3; revision 2: bar 3.'
	);
	// Side by side, each with its changed bar marked once drawn.
	for (const number of [1, 2]) {
		await expect(pane(page, number)).toHaveAttribute('data-changed-bars', '3');
		await expect(pane(page, number).locator('.changed')).toHaveCount(1);
	}
	// The bass did not change.
	await compare(page).getByRole('combobox', { name: 'Track' }).selectOption('1');
	await expect(compare(page).getByRole('status')).toHaveText('No bars changed.');
	await expect(pane(page, 2).locator('.changed')).toHaveCount(0);

	// A narrow screen shows one revision at a time.
	await page.setViewportSize({ width: 600, height: 800 });
	await compare(page).getByRole('combobox', { name: 'Track' }).selectOption('0');
	await expect(pane(page, 2)).toBeVisible();
	await expect(pane(page, 1)).toHaveCount(0);
	await compare(page).getByRole('button', { name: 'Revision 1' }).click();
	await expect(pane(page, 1).locator('.changed')).toHaveCount(1);
	await expect(pane(page, 2)).toHaveCount(0);

	await compare(page).getByRole('button', { name: 'Close' }).click();
	await expect(compare(page)).toHaveCount(0);
});

test('a narrow window shows a revision’s note on a line of its own', async ({ page, request }) => {
	const id = await tabWithTwoRevisions(request);
	for (const width of [390, 800]) {
		await page.setViewportSize({ width, height: 800 });
		await page.goto(`/tab/${id}/revisions`);
		const note = row(page, 2).getByText('Bar 3 up an octave');
		await expect(note).toBeVisible();
		const date = await row(page, 2).locator('.date').boundingBox();
		const box = await note.boundingBox();
		expect(box!.y).toBeGreaterThanOrEqual(date!.y + date!.height);
		await expect(row(page, 2).getByRole('button', { name: 'Compare' })).toBeInViewport();
		// The upload has no note and leaves no empty line for one.
		await expect(row(page, 1).locator('.remark')).toBeHidden();
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			)
		).toBe(0);
	}
});

test('compares each track with itself after one was deleted', async ({ page, request }) => {
	const id = await tabWithTwoRevisions(request);
	// Revision 3 is revision 2 without its first track.
	const file = await request.get(`/api/tabs/${id}/file`);
	const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(await file.body()));
	score.tracks.splice(0, 1);
	score.tracks.forEach((track, index) => (track.index = index));
	const draft = await request.put(`/api/tabs/${id}/draft`, {
		headers: { 'content-type': 'application/x-guitar-pro' },
		data: Buffer.from(new alphaTab.exporter.Gp7Exporter().export(score, null))
	});
	expect(draft.ok()).toBe(true);
	const saved = await request.post(`/api/tabs/${id}/revisions`, { data: { from: 'draft' } });
	expect(saved.status()).toBe(201);

	await page.goto(`/tab/${id}/revisions`);
	await row(page, 3).getByRole('button', { name: 'Compare' }).click();
	await expect(compare(page)).toHaveAttribute('data-status', 'ready');
	// It opens on the deleted track, the only change: revision 2 shows it, revision 3 has none.
	const tracks = compare(page).getByRole('combobox', { name: 'Track' });
	await expect(tracks.locator('option')).toHaveText([
		/^\s*1\. Bass\s*$/,
		/^\s*2\. Drums\s*$/,
		/^\s*3\. Lead Guitar \(changed\)\s*$/
	]);
	await expect(tracks).toHaveValue('2');
	await expect(pane(page, 2)).toBeVisible();
	await expect(compare(page)).toContainText('Revision 3 does not have this track.');

	// The bass is the second track of the one and the first of the other: both panes draw it.
	await tracks.selectOption('0');
	await expect(compare(page).getByRole('status')).toHaveText('No bars changed.');
	const frets = (number: number) =>
		pane(page, number).locator('text[style*="dominant-baseline: middle"]');
	await expect(frets(3).first()).toBeVisible();
	const bass = await frets(3).allTextContents();
	await expect(frets(2)).toHaveText(bass);
});

test('dates are in the browser’s time zone, not in the server’s UTC', async ({
	browser,
	request,
	baseURL
}) => {
	const id = await tabWithTwoRevisions(request);
	const { title, createdAt } = (await (await request.get(`/api/tabs/${id}`)).json()) as {
		title: string;
		createdAt: string;
	};
	expect((await request.post('/api/history', { data: { tabId: id } })).ok()).toBe(true);
	// 25 hours apart: at any moment at least one has another day than UTC.
	for (const timezoneId of ['Pacific/Kiritimati', 'Pacific/Midway']) {
		const context = await browser.newContext({ baseURL, timezoneId });
		const page = await context.newPage();
		const format = (options: Intl.DateTimeFormatOptions) =>
			new Intl.DateTimeFormat('en-GB', {
				day: 'numeric',
				month: 'short',
				year: 'numeric',
				timeZone: timezoneId,
				...options
			}).format(new Date(createdAt));
		await page.goto(`/tab/${id}/revisions`);
		await expect(row(page, 1).locator('time')).toHaveText(
			format({ hour: '2-digit', minute: '2-digit' })
		);
		await page.goto(`/?q=${encodeURIComponent(title)}`);
		await expect(page.locator('tbody tr time').first()).toHaveText(format({}));
		await page.goto('/my');
		const opened = page
			.getByRole('list', { name: 'History' })
			.getByRole('listitem')
			.filter({ hasText: title });
		await expect(opened.locator('time')).toHaveText(format({}));
		await context.close();
	}

	// What the server wrote is not shown before the browser has put it in its own time.
	const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
	const page = await context.newPage();
	await page.goto(`/tab/${id}/revisions`);
	await expect(row(page, 1)).toBeVisible();
	await expect(row(page, 1).locator('time')).toBeHidden();
	await context.close();
});

test('uploads a corrected file as the next revision', async ({ page, request }) => {
	const id = await tabWithTwoRevisions(request);
	const learned = await request.put(`/api/tabs/${id}/learned`);
	expect(learned.ok()).toBe(true);
	await page.goto(`/tab/${id}/revisions`);
	const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixture());
	score.tracks[0].staves[0].bars[2].voices[0].beats[0].notes[0].fret = 11;
	const corrected = {
		name: 'corrected.gp',
		mimeType: 'application/octet-stream',
		buffer: Buffer.from(new alphaTab.exporter.Gp7Exporter().export(score, null))
	};

	// The button opens the browser's file picker.
	const picking = page.waitForEvent('filechooser');
	await page.getByRole('button', { name: 'Upload a new revision…' }).click();
	const picker = await picking;
	await picker.setFiles({
		name: 'shopping.txt',
		mimeType: 'text/plain',
		buffer: Buffer.from('Milk\nEggs\n')
	});
	await expect(page.getByRole('alert')).toContainText('Not a file alphaTab can read');
	await expect(page.locator('tbody tr')).toHaveCount(2);

	await page.getByLabel('Upload a new revision', { exact: true }).setInputFiles(corrected);
	await expect(page.getByRole('status')).toHaveText('“corrected.gp” is revision 3 now.');
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(row(page, 3)).toHaveAttribute('data-current', 'yes');
	await expect(row(page, 3)).toContainText('Upload');

	// The same tab, with its mark, plays the new file.
	expect(await (await request.get(`/api/tabs/${id}`)).json()).toMatchObject({
		learned: true,
		revision: { number: 3, source: 'upload' }
	});
	await page.getByRole('link', { name: 'Back to the tab' }).click();
	await expect(page.locator('.player')).toHaveAttribute('data-revision', '3');
	await expect(page.locator('.player')).toHaveAttribute('data-status', 'ready');
});

test('restores, downloads and deletes revisions, never the last one', async ({ page, request }) => {
	const id = await tabWithTwoRevisions(request);
	await page.goto(`/tab/${id}/revisions`);

	await row(page, 1).getByRole('button', { name: 'Restore' }).click();
	await expect(page.getByRole('status')).toHaveText('Revision 1 is restored as revision 3.');
	await expect(row(page, 3)).toHaveAttribute('data-current', 'yes');
	await expect(row(page, 3)).toContainText('Restored from revision 1');
	await expect(row(page, 3).getByRole('button', { name: 'Restore' })).toBeDisabled();
	expect(await currentRevision(request, id)).toMatchObject({ number: 3, source: 'restore' });

	const href = await row(page, 2).getByRole('link', { name: 'Download' }).getAttribute('href');
	expect(href).toBe(`/api/tabs/${id}/revisions/2/file`);
	const file = await request.get(href!);
	expect(file.status()).toBe(200);
	const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(await file.body()));
	expect(score.tracks[0].staves[0].bars[2].voices[0].beats[0].notes[0].fret).toBe(12);

	// Deleting the current revision makes the one before it current.
	await row(page, 3).getByRole('button', { name: 'Delete' }).click();
	const confirm = page.getByRole('dialog', { name: 'Delete revision 3?' });
	await expect(confirm).toContainText('revision 2 becomes current');
	// Red, as every button that deletes is.
	await expect(confirm.getByRole('button', { name: 'Delete revision 3' })).toHaveClass(/danger/);
	await confirm.getByRole('button', { name: 'Delete revision 3' }).click();
	await expect(page.getByRole('status')).toHaveText(
		'Revision 3 is deleted; revision 2 is current now.'
	);
	await expect(row(page, 3)).toHaveCount(0);
	await expect(row(page, 2)).toHaveAttribute('data-current', 'yes');
	expect(await currentRevision(request, id)).toMatchObject({ number: 2 });

	await row(page, 1).getByRole('button', { name: 'Delete' }).click();
	await page.getByRole('dialog', { name: 'Delete revision 1?' }).getByRole('button').last().click();
	await expect(page.getByRole('status')).toHaveText('Revision 1 is deleted.');
	await expect(page.locator('tbody tr')).toHaveCount(1);
	await expect(row(page, 2).getByRole('button', { name: 'Delete' })).toBeDisabled();

	// The player plays what is current now.
	await page.getByRole('link', { name: 'Back to the tab' }).click();
	await expect(page.locator('.player')).toHaveAttribute('data-revision', '2');
});
