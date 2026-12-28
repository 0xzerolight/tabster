import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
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

/** Tabs named "First …", "Second …" with the token, made through the API; their ids in that order. */
async function seed(request: APIRequestContext, token: string, names: string[]) {
	const ids: number[] = [];
	for (const name of names) {
		const response = await request.post('/api/tabs', {
			multipart: {
				file: {
					name: 'tab.alphatex',
					mimeType: 'text/plain',
					buffer: Buffer.from(
						fixture('ode-to-joy').replace(/\\title "[^"]*"/, `\\title "${name} ${token}"`)
					)
				}
			}
		});
		expect(response.status()).toBe(201);
		ids.push(((await response.json()) as { id: number }).id);
	}
	return ids;
}

/** Opens the library at an address and waits until its scripts run (they give each date its local form). */
async function openLibrary(page: Page, address: string, count: number) {
	await page.goto(address);
	await expect(rows(page)).toHaveCount(count);
	await expect(rows(page).locator('time.pending')).toHaveCount(0);
}

/** Holds back what the pages load until the returned function lets it go: a slow connection. */
async function holdAnswers(page: Page) {
	let release = () => {};
	const released = new Promise<void>((resolve) => (release = resolve));
	await page.route(/__data\.json/, async (route) => {
		await released;
		// A page that no longer wants it has cancelled it.
		await route.continue().catch(() => {});
	});
	return release;
}

// The library opens with the filters last chosen, for every test after this one too.
test.afterEach(async ({ request }) => {
	const none = { instrument: '', tuning: '', difficulty: '', favourites: false, learned: '' };
	expect((await request.patch('/api/preferences/library', { data: none })).ok()).toBe(true);
});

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

test('the Appearance menu takes the height a low window leaves it', async ({ page }) => {
	// A phone on its side, where 70% of the height was too little for its rows.
	await page.setViewportSize({ width: 844, height: 310 });
	await page.goto('/my');
	const menu = page.getByRole('dialog', { name: 'Appearance' });
	await expect(async () => {
		await page.getByRole('button', { name: 'Appearance', exact: true }).click();
		await expect(menu).toBeVisible({ timeout: 1000 });
	}).toPass();
	await expect(menu.getByRole('button', { name: 'About Tabster…' })).toBeInViewport({ ratio: 1 });
});

test('About Tabster, in the Appearance menu, names the version, the source and the credits', async ({
	page,
	request
}) => {
	const { version } = JSON.parse(
		readFileSync(new URL('../package.json', import.meta.url), 'utf8')
	) as { version: string };
	await page.goto('/my');
	const about = page.getByRole('dialog', { name: 'About Tabster' });
	await expect(async () => {
		await page.getByRole('button', { name: 'Appearance', exact: true }).click();
		await page.getByRole('button', { name: 'About Tabster' }).click({ timeout: 1000 });
	}).toPass();
	await expect(about).toContainText(`Version ${version}.`);
	await expect(about.getByRole('link', { name: 'Source code' })).toHaveAttribute(
		'href',
		'https://github.com/0xzerolight/tabster'
	);
	for (const name of ['alphaTab', 'LAME', 'Inter', 'Bravura']) {
		await expect(about.getByRole('link', { name })).toBeVisible();
	}
	const credits = await about.getByRole('link', { name: 'The sounds' }).getAttribute('href');
	const sounds = await request.get(new URL(credits!, page.url()).href);
	expect(await sounds.text()).toContain("Tabster's sounds");
	await page.keyboard.press('Escape');
	await expect(about).toHaveCount(0);
});

test('Download backup, in the Appearance menu, saves the whole library', async ({
	page
}, testInfo) => {
	await page.goto('/my');
	const link = page.getByRole('link', { name: 'Download backup' });
	await expect(async () => {
		await page.getByRole('button', { name: 'Appearance', exact: true }).click();
		await expect(link).toBeVisible({ timeout: 1000 });
	}).toPass();
	const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
	expect(download.suggestedFilename()).toMatch(/^tabster-backup-\d{4}-\d\d-\d\d\.tar$/);
	const file = testInfo.outputPath('backup.tar');
	await download.saveAs(file);
	expect(readFileSync(file).toString('utf8', 0, 10)).toBe('tabster.db');
	await expect(page).toHaveURL(/\/my$/);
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

test('a filter, a search and an order chosen before the last one has loaded all apply', async ({
	page,
	request
}) => {
	const token = unique();
	await seed(request, token, ['Air', 'Bourree']);
	const filters = page.getByRole('group', { name: 'Filters' });
	const chosen = {
		instrument: filters.getByLabel('Instrument'),
		learned: filters.getByLabel('Learned')
	};

	// Two filters.
	await openLibrary(page, `/?q=${token}&sort=title`, 2);
	let release = await holdAnswers(page);
	await chosen.instrument.selectOption('drums');
	await chosen.learned.selectOption('yes');
	release();
	await expect(page).toHaveURL(`/?q=${token}&instrument=drums&learned=yes&sort=title`);
	await expect(chosen.instrument).toHaveValue('drums');
	await expect(page.getByText('these filters.')).toBeVisible();

	// A search, its answer on the way, then a filter and an order.
	await openLibrary(page, `/?q=${token}`, 2);
	release = await holdAnswers(page);
	const asked = page.waitForRequest(/__data\.json.*q=air/);
	await search(page).fill(`air ${token}`);
	await asked;
	await chosen.learned.selectOption('no');
	await page.getByRole('link', { name: 'Title', exact: true }).click();
	release();
	await expect(page).toHaveURL(`/?q=air+${token}&learned=no&sort=title`);
	await expect(rows(page)).toHaveCount(1);
	await expect(search(page)).toHaveValue(`air ${token}`);

	// A filter, its answer on the way, then a search.
	await openLibrary(page, `/?q=${token}`, 2);
	release = await holdAnswers(page);
	await chosen.instrument.selectOption('drums');
	const searched = page.waitForRequest(/__data\.json.*q=air/);
	await search(page).fill(`air ${token}`);
	await searched;
	release();
	await expect(page).toHaveURL(`/?q=air+${token}&instrument=drums`);
	await expect(chosen.instrument).toHaveValue('drums');
	await expect(rows(page)).toHaveCount(1);
});

test('Next and Previous go on from the listing asked for last', async ({ page, request }) => {
	const token = unique();
	const names = Array.from({ length: 51 }, (_, index) => `Air ${index + 1}`);
	await seed(request, token, names);
	const next = page.getByRole('link', { name: 'Next' });

	// A filter, its answer on the way, then Next.
	await openLibrary(page, `/?q=${token}`, 50);
	const release = await holdAnswers(page);
	await page.getByRole('group', { name: 'Filters' }).getByLabel('Learned').selectOption('no');
	await next.click();
	release();
	await expect(page).toHaveURL(`/?q=${token}&learned=no&page=2`);
	await expect(rows(page)).toHaveCount(1);

	// A page past the last shows the last, and Previous the one before that.
	await openLibrary(page, `/?q=${token}&page=9`, 1);
	await page.getByRole('link', { name: 'Previous' }).click();
	await expect(page).toHaveURL(`/?q=${token}`);
	await expect(rows(page)).toHaveCount(50);
});

test('a tab or a page opened right after typing in the search stays open', async ({
	page,
	request
}) => {
	const token = unique();
	await seed(request, token, ['Air', 'Bourree']);
	await page.clock.install();
	/** Past the wait between the last letter and its search. */
	const later = () => page.clock.runFor(300);

	await openLibrary(page, `/?q=${token}`, 2);
	const release = await holdAnswers(page);
	await search(page).fill(`air ${token}`);
	await page.getByRole('link', { name: `Bourree ${token}` }).click();
	await later();
	release();
	await expect(page.getByRole('heading', { name: `Bourree ${token}` })).toBeVisible();
	await expect(page).toHaveURL(/\/tab\/\d+$/);

	await openLibrary(page, `/?q=${token}`, 2);
	await search(page).fill(`air ${token}`);
	await page.getByRole('link', { name: 'My tabs' }).click();
	await expect(page.getByRole('heading', { name: 'My tabs' })).toBeVisible();
	await later();
	await expect(page).toHaveURL(/\/my$/);

	// A filter keeps the page, and with it the words just typed.
	await openLibrary(page, `/?q=${token}`, 2);
	await search(page).fill(`air ${token}`);
	await page.getByRole('combobox', { name: 'Learned' }).selectOption('no');
	await expect(page).toHaveURL(`/?q=air+${token}&learned=no`);
	await expect(rows(page)).toHaveCount(1);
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

test('selects rows, a range with Shift, all of them; another search clears it', async ({
	page,
	request
}) => {
	const token = unique();
	await seed(request, token, ['Air', 'B', 'C', 'D']);
	await page.goto(`/?q=${token}&sort=title`);
	const bar = page.getByRole('region', { name: 'Selected tabs' });
	const box = (name: string) => page.getByRole('checkbox', { name: `Select ${name} ${token}` });
	const all = page.getByRole('checkbox', { name: 'Select all shown' });

	await expect(async () => {
		await box('Air').check();
		await expect(bar).toContainText('1 selected', { timeout: 1000 });
	}).toPass();
	await box('C').click({ modifiers: ['Shift'] });
	await expect(bar).toContainText('3 selected');
	await expect(box('B')).toBeChecked();
	await expect(box('D')).not.toBeChecked();
	expect(await page.evaluate(() => getSelection()?.toString())).toBe('');
	expect(await all.evaluate((input: HTMLInputElement) => input.indeterminate)).toBe(true);

	await box('B').press('Space');
	await expect(bar).toContainText('2 selected');
	await all.click();
	await expect(bar).toContainText('4 selected');
	await bar.getByRole('button', { name: 'Clear the selection' }).click();
	await expect(bar).toHaveCount(0);
	await expect(all).not.toBeChecked();

	await all.click();
	await expect(bar).toContainText('4 selected');
	await searchFor(page, `${token} air`);
	await expect(rows(page)).toHaveCount(1);
	await expect(bar).toHaveCount(0);
	await expect(box('Air')).not.toBeChecked();
});

test('a range with Shift starts at a row ticked in the order shown', async ({ page, request }) => {
	const token = unique();
	await seed(request, token, ['Air', 'B', 'C', 'D']);
	await page.goto(`/?q=${token}&sort=title`);
	const bar = page.getByRole('region', { name: 'Selected tabs' });
	const box = (name: string) => page.getByRole('checkbox', { name: `Select ${name} ${token}` });

	await expect(async () => {
		await box('B').check();
		await expect(bar).toContainText('1 selected', { timeout: 1000 });
	}).toPass();
	await page.getByRole('columnheader', { name: 'Title' }).getByRole('link').click();
	await expect(rows(page).first()).toContainText(`D ${token}`);
	await expect(bar).toHaveCount(0);
	// Another order cleared the selection, and with it the row a range starts at.
	await box('D').click({ modifiers: ['Shift'] });
	await expect(bar).toContainText('1 selected');
	await expect(box('C')).not.toBeChecked();
	await box('B').click({ modifiers: ['Shift'] });
	await expect(bar).toContainText('3 selected');
});

test('sets the artist and the difficulty of several tabs, naming the ones that failed', async ({
	page,
	request
}) => {
	const token = unique();
	const [first, second, third] = await seed(request, token, ['First', 'Second', 'Third']);
	await request.patch(`/api/tabs/${first}`, { data: { artist: 'Betthoven', album: 'Ninth' } });
	await page.goto(`/?q=${token}&sort=title`);
	const bar = page.getByRole('region', { name: 'Selected tabs' });
	await expect(async () => {
		await page.getByRole('checkbox', { name: 'Select all shown' }).check();
		await expect(bar).toContainText('3 selected', { timeout: 1000 });
	}).toPass();

	// Only the field that was changed is sent.
	await bar.getByRole('button', { name: 'Set artist/album' }).click();
	const details = page.getByRole('dialog', { name: 'Set artist and album' });
	await expect(details.getByRole('button', { name: 'Save' })).toBeDisabled();
	await expect(details.getByLabel('Artist')).toHaveAttribute('placeholder', 'Several artists');
	await details.getByLabel('Artist').fill(`Beethoven ${token}`);
	await details.getByRole('button', { name: 'Save' }).click();
	await expect(details).toHaveCount(0);
	await expect(bar).toContainText('3 tabs changed.');
	for (const row of await rows(page).all()) await expect(row).toContainText(`Beethoven ${token}`);
	expect(await (await request.get(`/api/tabs/${first}`)).json()).toMatchObject({ album: 'Ninth' });

	// One of them is gone meanwhile: the others are changed, it is named.
	expect((await request.delete(`/api/tabs/${second}`)).status()).toBe(204);
	await expect(bar).toContainText('3 selected');
	await bar.getByRole('button', { name: 'Set difficulty' }).click();
	const difficulty = page.getByRole('dialog', { name: 'Set difficulty' });
	await difficulty.getByLabel('Difficulty').selectOption('advanced');
	await difficulty.getByRole('button', { name: 'Save' }).click();
	await expect(bar).toContainText('2 tabs changed, 1 failed:');
	await expect(bar.getByRole('listitem')).toHaveText([`“Second ${token}”: No tab with this id.`]);
	await expect(bar).toContainText('2 selected');
	await expect(rows(page).filter({ hasText: 'Advanced' })).toHaveCount(2);
	expect(await (await request.get(`/api/tabs/${third}`)).json()).toMatchObject({
		difficulty: 'advanced'
	});
});

test('adds several tabs to a playlist and deletes several after asking', async ({
	page,
	request
}) => {
	const token = unique();
	const ids = await seed(request, token, ['First', 'Second', 'Third']);
	await request.post('/api/playlists', { data: { name: `Other ${token}` } });
	await page.goto(`/?q=${token}&sort=title`);
	const bar = page.getByRole('region', { name: 'Selected tabs' });
	for (const name of ['First', 'Third']) {
		const box = page.getByRole('checkbox', { name: `Select ${name} ${token}` });
		await expect(async () => {
			await box.check();
			await expect(bar).toContainText(name === 'First' ? '1 selected' : '2 selected', {
				timeout: 1000
			});
		}).toPass();
	}

	const add = page.getByRole('dialog', { name: 'Add to playlist' });
	await bar.getByRole('button', { name: 'Add to playlist' }).click();
	await add.getByRole('combobox').selectOption('new');
	await add.getByRole('textbox').fill(`Set ${token}`);
	await add.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(bar).toContainText(`2 tabs added to “Set ${token}”.`);
	const playlists = (await (await request.get('/api/playlists')).json()) as {
		id: number;
		name: string;
	}[];
	const { id } = playlists.find(({ name }) => name === `Set ${token}`)!;
	const held = (await (await request.get(`/api/playlists/${id}`)).json()) as {
		items: { id: number }[];
	};
	expect(held.items.map((item) => item.id)).toEqual([ids[0], ids[2]]);

	// The bar counts while the requests go out one after another.
	await page.route(/\/api\/tabs\/\d+$/, async (route) => {
		await expect(bar).toContainText('Deleting: ');
		await expect(bar.getByRole('button', { name: 'Delete' })).toBeDisabled();
		await route.continue();
	});
	await bar.getByRole('button', { name: 'Delete' }).click();
	const ask = page.getByRole('dialog', { name: 'Delete tabs?' });
	await expect(ask).toContainText('2 tabs and all their revisions');
	await ask.getByRole('button', { name: 'Cancel' }).click();
	await expect(rows(page)).toHaveCount(3);
	await bar.getByRole('button', { name: 'Delete' }).click();
	await ask.getByRole('button', { name: 'Delete 2 tabs' }).click();
	await expect(bar).toContainText('2 tabs deleted.');
	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page)).toContainText(`Second ${token}`);
	await expect(bar).not.toContainText('selected');
	await bar.getByRole('button', { name: 'Dismiss' }).click();
	await expect(bar).toHaveCount(0);
});

test('the keyboard’s focus stays in the list after a change to several tabs and after deleting', async ({
	page,
	request
}) => {
	const token = unique();
	await seed(request, token, ['Air', 'B', 'C', 'D', 'E']);
	await openLibrary(page, `/?q=${token}&sort=title`, 5);
	const bar = page.getByRole('region', { name: 'Selected tabs' });
	const box = (name: string) => page.getByRole('checkbox', { name: `Select ${name} ${token}` });
	const all = page.getByRole('checkbox', { name: 'Select all shown' });
	const remove = (name: string) => page.getByRole('button', { name: `Delete ${name} ${token}` });

	// A change to the selected tabs: the button that asked for it is still there.
	await box('Air').press('Space');
	await box('B').press('Space');
	const difficulty = bar.getByRole('button', { name: 'Set difficulty' });
	await difficulty.press('Enter');
	const ask = page.getByRole('dialog', { name: 'Set difficulty' });
	await ask.getByLabel('Difficulty').selectOption('advanced');
	await ask.getByRole('button', { name: 'Save' }).press('Enter');
	await expect(bar).toContainText('2 tabs changed.');
	await expect(difficulty).toBeFocused();

	// The bar goes with the selection.
	await bar.getByRole('button', { name: 'Clear the selection' }).press('Enter');
	await expect(bar).toHaveCount(0);
	await expect(all).toBeFocused();

	// The selected tabs are gone, and the bar's buttons with them.
	await box('Air').press('Space');
	await bar.getByRole('button', { name: 'Delete' }).press('Enter');
	await page.getByRole('button', { name: 'Delete 1 tab' }).press('Enter');
	await expect(bar).toContainText('1 tab deleted.');
	await expect(all).toBeFocused();

	// One tab: the row that takes its place, the last one's neighbour, the search.
	for (const [name, next] of [
		['C', 'D'],
		['D', 'E'],
		['E', 'B']
	]) {
		await remove(name).press('Enter');
		await page
			.getByRole('dialog', { name: 'Delete tab?' })
			.getByRole('button', { name: 'Delete' })
			.press('Enter');
		await expect(remove(name)).toHaveCount(0);
		await expect(remove(next)).toBeFocused();
	}
	await all.press('Space');
	await bar.getByRole('button', { name: 'Delete' }).press('Enter');
	await page.getByRole('button', { name: 'Delete 1 tab' }).press('Enter');
	await expect(rows(page)).toHaveCount(0);
	await expect(search(page)).toBeFocused();
});

test('every tick box of the library is of one size', async ({ page, request }) => {
	const token = unique();
	await seed(request, token, ['Riff']);
	await page.goto(`/?q=${token}`);
	for (const name of ['Favourites only', 'Select all shown', `Select Riff ${token}`]) {
		const box = page.getByRole('checkbox', { name });
		expect(await box.boundingBox(), name).toMatchObject({ width: 16, height: 16 });
	}
});

test('the filters, the sort menu and the tick boxes share one left edge', async ({
	page,
	request
}) => {
	const token = unique();
	await seed(request, token, ['Riff']);
	await page.goto(`/?q=${token}`);
	const left = async (what: Locator) => (await what.boundingBox())!.x;
	const filters = page.getByRole('group', { name: 'Filters' });
	const box = page.getByRole('checkbox', { name: `Select Riff ${token}` });

	expect(await left(box)).toBe(await left(filters));
	await page.setViewportSize({ width: 800, height: 600 });
	expect(await left(page.locator('.sort label').last())).toBe(await left(filters));
	expect(await left(box)).toBe(await left(filters));
	await page.setViewportSize({ width: 390, height: 844 });
	const fold = await left(page.getByRole('button', { name: 'Filters' }));
	expect(await left(page.getByRole('checkbox', { name: 'Select all shown' }))).toBe(fold);
	expect(await left(box)).toBe(fold);
});

test('a tuning stays on one line beside a long title', async ({ page, request }) => {
	const token = unique();
	await seed(request, token, ['A very long title '.repeat(12)]);
	await page.goto(`/?q=${token}`);
	const tuning = rows(page).getByText('E Standard', { exact: true });
	const lines = await tuning.evaluate((cell) => {
		const range = document.createRange();
		range.selectNodeContents(cell);
		return new Set([...range.getClientRects()].map((rect) => rect.top)).size;
	});
	expect(lines).toBe(1);
});

test('a browser with text twice as large gets the layouts for narrow windows', async ({
	playwright,
	baseURL,
	request
}) => {
	const token = unique();
	const [id] = await seed(request, token, ['A rather long title for a tab']);
	const browser = await playwright.chromium.launch({
		args: ['--blink-settings=defaultFontSize=32']
	});
	try {
		const page = await browser.newPage({ baseURL, viewport: { width: 1280, height: 800 } });
		/** Every button stands inside the window, and the page does not scroll sideways. */
		const expectInside = async () => {
			await expect(async () => {
				const found = await page.evaluate(() => ({
					page: document.documentElement.scrollWidth,
					cut: [...document.querySelectorAll('main button, main .button')]
						.filter((button) => button.getBoundingClientRect().right > innerWidth)
						.map((button) => button.ariaLabel || button.textContent.trim())
				}));
				expect(found).toEqual({ page: 1280, cut: [] });
			}).toPass({ timeout: 5000 });
		};
		await page.goto(`/?q=${token}`);
		await expect(rows(page)).toHaveCount(1);
		await expectInside();
		await page.goto(`/tab/${id}/revisions`);
		await expect(page.getByRole('link', { name: 'Download' }).first()).toBeVisible();
		await expectInside();
		await page.goto(`/tab/${id}`);
		await expect(page.locator('.player')).toHaveAttribute('data-status', 'ready');
		await expectInside();
		await expect(page.locator('.player')).toHaveClass(/compact/);

		// On a phone the search ends inside the window, and the header's links go
		// under its name: no swipe to find the last one.
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(`/?q=${token}`);
		const box = async (what: Locator) => (await what.boundingBox())!;
		const searched = await box(search(page));
		expect(searched.x + searched.width).toBeLessThanOrEqual(390 - 24);
		for (const name of ['Library', 'My tabs', 'Tuner']) {
			const link = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name });
			await expect(link).toBeInViewport({ ratio: 1 });
		}
		const [name, menu] = [
			await box(page.getByRole('link', { name: 'Tabster' })),
			await box(page.getByRole('button', { name: 'Appearance' }))
		];
		expect(menu.y).toBeLessThan(name.y + name.height);
	} finally {
		await browser.close();
	}
});

test.describe('a library row on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('its buttons go under the title when the text is large', async ({ page, request }) => {
		const token = unique();
		await seed(request, token, ['Riff']);
		await page.goto(`/?q=${token}`);
		const box = async (name: string) => {
			const found = await rows(page).getByRole('button', { name }).boundingBox();
			return found!;
		};
		const title = async () => (await rows(page).locator('td.title').boundingBox())!;
		expect((await box('Delete')).y).toBeLessThan((await title()).y + (await title()).height);

		// The phone's text size setting, which app.html lets scale the root's.
		for (const [scale, rem] of [
			['160%', 25.6],
			['200%', 32]
		] as const) {
			await page.addStyleTag({ content: `html { font-size: ${scale} !important; }` });
			await expect
				.poll(async () => (await box('Delete')).y - (await title()).y - (await title()).height)
				.toBeGreaterThanOrEqual(0);
			expect((await title()).width).toBeGreaterThan(7 * rem);
			expect((await box('Favourite')).y).toBeLessThan((await title()).y + (await title()).height);
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth - document.documentElement.clientWidth
				)
			).toBe(0);
		}
	});

	test('its buttons take a finger just over and under them', async ({ page, request }) => {
		const token = unique();
		await seed(request, token, ['Riff']);
		await page.goto(`/?q=${token}`);
		const buttons = rows(page).getByRole('button');
		await expect(buttons).toHaveCount(5);
		for (const button of await buttons.all()) {
			// A hit test: a tap through Playwright would be moved to the nearest button.
			const found = await button.evaluate((element) => {
				const { x, y, width, height, bottom } = element.getBoundingClientRect();
				const hit = (at: number) => element.contains(document.elementFromPoint(x + width / 2, at));
				return { height, over: hit(y - 3), under: hit(bottom + 3) };
			});
			expect(found).toEqual({ height: 36, over: true, under: true });
		}
	});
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

test('rejects a file built to take all the memory, and the server goes on', async ({ page }) => {
	// Under 30 bytes, for a hundred million beats: the thread that reads files
	// ends at its memory limit, which takes a while.
	test.setTimeout(120_000);
	const token = unique();
	await page.goto('/');
	await fileInput(page).setInputFiles([
		{
			name: 'bomb.alphatex',
			mimeType: 'text/plain',
			buffer: Buffer.from(`:4 3.3*100000000 // ${unique()}`)
		},
		tabFile('ode-to-joy', token)
	]);
	const entry = uploadEntry(page, 'bomb.alphatex');
	await expect(entry).toContainText('Rejected', { timeout: 90_000 });
	await expect(entry).toContainText('takes too much memory or time to read');
	await expect(uploadEntry(page, 'ode-to-joy.alphatex')).toContainText('Imported', {
		timeout: 15_000
	});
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
