import { expect, test, type Page } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The library is shared by every browser test, so each test uploads its own
// copies of the fixtures, made unique (and searchable) by a token in the title.

type Fixture = 'ode-to-joy' | 'scarborough-fair' | 'greensleeves';

const fixture = (name: Fixture) =>
	readFileSync(new URL(`./fixtures/${name}.alphatex`, import.meta.url), 'utf8');

let counter = 0;
const unique = () => `e2e${Date.now().toString(36)}${(counter++).toString(36)}`;

interface Upload {
	name: string;
	mimeType: string;
	buffer: Buffer;
}

/** A fixture whose title ends with the token; Greensleeves has none and gets a comment. */
function tabFile(name: Fixture, token: string, filename = `${name}.alphatex`): Upload {
	const text = fixture(name);
	const tagged = text.includes('\\title')
		? text.replace(/\\title "([^"]*)"/, (_, title: string) => `\\title "${title} ${token}"`)
		: `${text}\n// ${token}\n`;
	return { name: filename, mimeType: 'text/plain', buffer: Buffer.from(tagged) };
}

const fileInput = (page: Page) => page.getByLabel('Upload tab files');
const uploadEntry = (page: Page, filename: string) =>
	page.getByRole('region', { name: 'Uploads' }).getByRole('listitem').filter({ hasText: filename });
const rows = (page: Page) => page.locator('tbody tr');
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search the library' });

async function searchFor(page: Page, text: string) {
	await search(page).fill(text);
	await expect(page).toHaveURL(
		new RegExp(`[?&]q=${encodeURIComponent(text).replace(/%20/g, '\\+')}`)
	);
}

test('uploads files through the page, lists them and searches them', async ({ page }) => {
	const token = unique();
	await page.goto('/');
	await fileInput(page).setInputFiles([
		tabFile('ode-to-joy', token),
		tabFile('scarborough-fair', token)
	]);

	await expect(uploadEntry(page, 'ode-to-joy.alphatex')).toContainText('Imported');
	await expect(uploadEntry(page, 'scarborough-fair.alphatex')).toContainText('Imported');
	await expect(page.getByRole('link', { name: `Ode to Joy ${token}` })).toBeVisible();
	await expect(page.getByRole('link', { name: `Scarborough Fair ${token}` })).toBeVisible();

	const ode = rows(page).filter({ hasText: `Ode to Joy ${token}` });
	await expect(ode).toContainText('Ludwig van Beethoven');
	await expect(ode).toContainText('E Standard');
	await expect(rows(page).filter({ hasText: `Scarborough Fair ${token}` })).toContainText('DADGAD');

	await searchFor(page, token);
	await expect(rows(page)).toHaveCount(2);
	await searchFor(page, `scarb ${token}`);
	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page)).toContainText(`Scarborough Fair ${token}`);
	await searchFor(page, `${token} nomatch`);
	await expect(rows(page)).toHaveCount(0);
	await expect(page.getByText(`No tabs match “${token} nomatch”.`)).toBeVisible();
});

test('Escape closes the Add tabs and Appearance menus, back on their buttons', async ({ page }) => {
	await page.goto('/');
	for (const name of ['Add tabs', 'Appearance']) {
		const button = page.getByRole('button', { name, exact: true });
		const menu = page.getByRole('dialog', { name, exact: true });
		// From inside the menu, and once Tab has moved on past it.
		for (const place of [menu.getByRole('button').first(), page.getByRole('link').last()]) {
			await expect(async () => {
				await button.press('Enter');
				await expect(menu).toBeVisible({ timeout: 1000 });
			}).toPass();
			await place.focus();
			await page.keyboard.press('Escape');
			await expect(menu).toHaveCount(0);
			await expect(button).toBeFocused();
		}
	}
});

test('a closed dialog gives the focus back to the button, or the menu, it came from', async ({
	page
}) => {
	const token = unique();
	await page.goto('/');
	await fileInput(page).setInputFiles(tabFile('ode-to-joy', token));
	await expect(uploadEntry(page, 'ode-to-joy.alphatex')).toContainText('Imported');

	const edit = page.getByRole('button', { name: `Edit Ode to Joy ${token}` });
	for (const close of ['Escape', 'Cancel']) {
		await edit.press('Enter');
		const dialog = page.getByRole('dialog', { name: 'Edit tab' });
		await expect(dialog).toBeVisible();
		if (close === 'Escape') await page.keyboard.press('Escape');
		else await dialog.getByRole('button', { name: 'Cancel' }).press('Enter');
		await expect(dialog).toHaveCount(0);
		await expect(edit).toBeFocused();
	}

	// The menu's row is gone with its menu: the menu's button stands in for it.
	const menu = page.getByRole('button', { name: 'Add tabs', exact: true });
	await menu.press('Enter');
	await page.getByRole('button', { name: 'New blank tab…' }).press('Enter');
	await expect(page.getByRole('dialog', { name: 'New tab' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'New tab' })).toHaveCount(0);
	await expect(menu).toBeFocused();
});

test('sorts the table by title', async ({ page }) => {
	const token = unique();
	await page.goto('/');
	await fileInput(page).setInputFiles([
		tabFile('scarborough-fair', token),
		tabFile('ode-to-joy', token)
	]);
	await expect(uploadEntry(page, 'ode-to-joy.alphatex')).toContainText('Imported');
	await searchFor(page, token);
	await expect(rows(page)).toHaveCount(2);

	await page.getByRole('link', { name: 'Title' }).click();
	await expect(page).toHaveURL(/sort=title/);
	await expect(rows(page).first()).toContainText('Ode to Joy');
	await page.getByRole('link', { name: 'Title' }).click();
	await expect(page).toHaveURL(/dir=desc/);
	await expect(rows(page).first()).toContainText('Scarborough Fair');
});

test('an artist’s name shows that artist’s tabs; Difficulty and Opened sort the table', async ({
	page,
	request
}) => {
	const token = unique();
	await page.goto('/');
	await fileInput(page).setInputFiles([
		tabFile('scarborough-fair', token),
		tabFile('ode-to-joy', token)
	]);
	await expect(uploadEntry(page, 'ode-to-joy.alphatex')).toContainText('Imported');
	await searchFor(page, token);
	await expect(rows(page)).toHaveCount(2);

	// Hardest first: the rated tab leads, the unrated one comes last either way.
	const ode = rows(page).filter({ hasText: 'Ode to Joy' });
	const href = await ode.getByRole('link', { name: `Ode to Joy ${token}` }).getAttribute('href');
	const id = href!.split('/').pop()!;
	expect(
		(await request.patch(`/api/tabs/${id}`, { data: { difficulty: 'advanced' } })).status()
	).toBe(200);
	await page.getByRole('link', { name: 'Difficulty' }).click();
	await expect(page).toHaveURL(/sort=difficulty/);
	await expect(rows(page).first()).toContainText('Ode to Joy');
	await expect(rows(page).first()).toContainText('Advanced');

	// Last opened first.
	expect((await request.post('/api/history', { data: { tabId: Number(id) } })).ok()).toBe(true);
	await page.getByRole('link', { name: 'Opened' }).click();
	await expect(page).toHaveURL(/sort=opened/);
	await expect(rows(page).first()).toContainText('Ode to Joy');
	await expect(rows(page).first().locator('time')).toHaveCount(2);
	await expect(rows(page).last().locator('time')).toHaveCount(1);

	// The artist's name leads to that artist's tabs, without the search.
	await ode.getByRole('link', { name: 'Ludwig van Beethoven' }).click();
	await expect(page).toHaveURL(/artist=Ludwig\+van\+Beethoven/);
	await expect(page).not.toHaveURL(/[?&]q=/);
	await expect(rows(page).filter({ hasText: token })).toHaveCount(1);
	await expect(rows(page).filter({ hasNotText: 'Ludwig van Beethoven' })).toHaveCount(0);
	const filters = page.getByRole('group', { name: 'Filters' });
	await filters.getByRole('link', { name: 'Artist: Ludwig van Beethoven' }).click();
	await expect(page).not.toHaveURL(/artist=/);
});

test('opens a tab from the library', async ({ page }) => {
	const token = unique();
	await page.goto('/');
	await fileInput(page).setInputFiles(tabFile('ode-to-joy', token));
	await expect(uploadEntry(page, 'ode-to-joy.alphatex')).toContainText('Imported');

	await page.getByRole('link', { name: `Ode to Joy ${token}` }).click();
	await expect(page).toHaveURL(/\/tab\/\d+$/);
	await expect(page.getByRole('heading', { name: `Ode to Joy ${token}` })).toBeVisible();
	await expect(page.locator('.player')).toHaveAttribute('data-status', 'ready');
	await page.getByRole('button', { name: /^Track:/ }).click();
	const tracks = page.getByRole('dialog', { name: 'Tracks' }).getByRole('listitem');
	await expect(tracks).toHaveCount(3);
	await expect(tracks.nth(2)).toContainText('Drums');
});

test('an unknown tab answers 404', async ({ page }) => {
	const response = await page.goto('/tab/999999999');
	expect(response?.status()).toBe(404);
	await expect(page).toHaveTitle('Not found · Tabster');
	await expect(page.getByText('No tab with this id.')).toBeVisible();
	// The player's page has no header: the error page has the way back.
	await page.getByRole('link', { name: 'Library', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();

	expect((await page.goto('/no-such-page'))?.status()).toBe(404);
	await expect(page.getByText('There is no page at this address.')).toBeVisible();
});

test('edits a title', async ({ page }) => {
	const token = unique();
	await page.goto('/');
	await fileInput(page).setInputFiles(
		tabFile('greensleeves', token, `Folk ${token} - Greensleeves.alphatex`)
	);
	await expect(uploadEntry(page, 'Greensleeves.alphatex')).toContainText('Imported');
	await searchFor(page, token);
	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page)).toContainText('Greensleeves');
	await expect(rows(page)).toContainText(`Folk ${token}`);

	await page.getByRole('button', { name: 'Edit Greensleeves' }).click();
	const dialog = page.getByRole('dialog', { name: 'Edit tab' });
	await dialog.getByLabel('Title').fill('Lady Greensleeves');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog).toBeHidden();
	await expect(rows(page)).toContainText('Lady Greensleeves');

	await page.reload();
	await expect(rows(page)).toContainText('Lady Greensleeves');
});

test('deletes a tab after confirming, keeping its file in the archive', async ({ page }) => {
	const token = unique();
	const upload = tabFile('scarborough-fair', token);
	await page.goto('/');
	await fileInput(page).setInputFiles(upload);
	await expect(uploadEntry(page, 'scarborough-fair.alphatex')).toContainText('Imported');
	await searchFor(page, token);
	await expect(rows(page)).toHaveCount(1);

	const remove = page.getByRole('button', { name: `Delete Scarborough Fair ${token}` });
	const dialog = page.getByRole('dialog', { name: 'Delete tab?' });
	await remove.click();
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toBeHidden();
	await expect(rows(page)).toHaveCount(1);

	await remove.click();
	await expect(dialog).toContainText('Its files and audio move to the archive folder');
	await dialog.getByRole('button', { name: 'Delete' }).click();
	await expect(dialog).toBeHidden();
	await expect(rows(page)).toHaveCount(0);
	await expect(page.getByText(`No tabs match “${token}”.`)).toBeVisible();

	// The server's archive (playwright.config.ts: TABSTER_DATA_DIR=.e2e-data).
	const archive = fileURLToPath(new URL('../.e2e-data/archive/', import.meta.url));
	const folder = readdirSync(archive).find((name) =>
		name.startsWith(`Traditional - Scarborough Fair ${token} (tab `)
	);
	expect(folder).toBeDefined();
	expect(readdirSync(path.join(archive, folder!))).toEqual(['revision 1.alphatex']);
	expect(readFileSync(path.join(archive, folder!, 'revision 1.alphatex'))).toEqual(upload.buffer);
});

test('reports the same file uploaded again as a duplicate', async ({ page }) => {
	const token = unique();
	const file = tabFile('ode-to-joy', token);
	await page.goto('/');
	await fileInput(page).setInputFiles(file);
	await expect(uploadEntry(page, 'ode-to-joy.alphatex')).toContainText('Imported');

	await fileInput(page).setInputFiles({ ...file, name: 'ode-to-joy copy.alphatex' });
	const again = uploadEntry(page, 'ode-to-joy copy.alphatex');
	await expect(again).toContainText('Duplicate');
	await expect(again).toContainText(`Already in the library as “Ode to Joy ${token}”`);

	await searchFor(page, token);
	await expect(rows(page)).toHaveCount(1);
});

test('rejects a file that is not a tab, with the reason', async ({ page }) => {
	await page.goto('/');
	await fileInput(page).setInputFiles({
		name: 'shopping.txt',
		mimeType: 'text/plain',
		buffer: Buffer.from(`Milk\nEggs\nBread ${unique()}\n`)
	});
	const entry = uploadEntry(page, 'shopping.txt');
	await expect(entry).toContainText('Rejected');
	await expect(entry).toContainText('Not a file alphaTab can read');
});

test('an upload started from further down the page scrolls its list into view', async ({
	page
}) => {
	const token = unique();
	await page.setViewportSize({ width: 1280, height: 320 });
	await page.goto('/');
	await fileInput(page).setInputFiles(
		Array.from({ length: 12 }, (_, copy) => tabFile('ode-to-joy', `${token} ${copy}`))
	);
	const uploads = page.getByRole('region', { name: 'Uploads' });
	await expect(uploads).toContainText('12 imported');
	await uploads.getByRole('button', { name: 'Clear' }).click();
	await expect(uploads).toHaveCount(0);

	const list = page.locator('.page');
	await list.evaluate((element) =>
		element.scrollTo({ top: element.scrollHeight, behavior: 'instant' })
	);
	await expect(page.getByRole('heading', { name: 'Library' })).not.toBeInViewport();
	await fileInput(page).setInputFiles({
		name: 'late.gp',
		mimeType: 'application/octet-stream',
		buffer: Buffer.from('not a tab')
	});
	await expect(uploadEntry(page, 'late.gp')).toContainText('Rejected');
	await expect(uploadEntry(page, 'late.gp')).toBeInViewport({ ratio: 1 });
});

test('uploads files dropped on the page', async ({ page }) => {
	const token = unique();
	const file = tabFile('ode-to-joy', token, 'dropped.alphatex');
	await page.goto('/');
	const dataTransfer = await page.evaluateHandle(
		({ name, text }) => {
			const transfer = new DataTransfer();
			transfer.items.add(new File([text], name, { type: 'text/plain' }));
			return transfer;
		},
		{ name: file.name, text: file.buffer.toString('utf8') }
	);
	await page.dispatchEvent('body', 'dragenter', { dataTransfer });
	await expect(page.getByText('Drop tab files to upload them')).toBeVisible();
	await page.dispatchEvent('body', 'drop', { dataTransfer });
	await expect(page.getByText('Drop tab files to upload them')).toBeHidden();
	await expect(uploadEntry(page, 'dropped.alphatex')).toContainText('Imported');
	await expect(page.getByRole('link', { name: `Ode to Joy ${token}` })).toBeVisible();
});
