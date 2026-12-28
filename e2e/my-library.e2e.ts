import * as alphaTab from '@coderline/alphatab';
import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Favourites, learned marks, difficulty, playlists and filters
// against the production build. The library is shared with every other
// browser test, so each test uploads its own tabs, tagged with a token that
// also makes them searchable.

type Fixture = 'ode-to-joy' | 'scarborough-fair' | 'greensleeves' | 'amazing-grace';

const fixture = (name: Fixture) =>
	readFileSync(new URL(`./fixtures/${name}.alphatex`, import.meta.url), 'utf8');

let counter = 0;
const unique = () => `m2e${Date.now().toString(36)}${(counter++).toString(36)}`;

interface Uploaded {
	id: number;
	title: string;
}

/** Uploads a fixture with the token in its title (or, without a title, as its title). */
async function upload(request: APIRequestContext, name: Fixture, token: string): Promise<Uploaded> {
	let text = fixture(name);
	text = text.includes('\\title')
		? text.replace(/\\title "([^"]*)"/, `\\title "$1 ${token}"`)
		: `\\title "${name} ${token}"\n${text}`;
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: `${name}.alphatex`, mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	const { id, title } = (await response.json()) as Uploaded;
	return { id, title };
}

const rows = (page: Page) => page.locator('tbody tr');
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });
const player = (page: Page) => page.locator('.player');

// The library opens with the filters last chosen, for every test after this one too.
test.afterEach(async ({ request }) => {
	const none = { instrument: '', tuning: '', difficulty: '', favourites: false, learned: '' };
	expect((await request.patch('/api/preferences/library', { data: none })).ok()).toBe(true);
});

/** The library, searched for the token. */
async function library(page: Page, token: string, params = '') {
	await page.goto(`/?q=${token}${params}`);
	await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
}

/** Opens a tab's player and waits until it is drawn and the opening is recorded. */
async function openTab(page: Page, id: number) {
	const recorded = page.waitForResponse(
		(response) => response.url().endsWith('/api/history') && response.request().method() === 'POST'
	);
	await page.goto(`/tab/${id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	expect((await recorded).status()).toBe(204);
}

/** Opens a playlist in My tabs, again until the page answers clicks. */
async function openPlaylist(page: Page, name: string) {
	const toggle = page.getByRole('button', { name });
	await expect(async () => {
		if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
		await expect(toggle).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 });
	}).toPass();
}

/** Runs `action` and waits until the server has answered its mark request and the page has drawn the result. */
async function saved(
	page: Page,
	id: number,
	mark: 'favourite' | 'learned',
	action: () => Promise<unknown>
) {
	const answered = page.waitForResponse((response) =>
		response.url().endsWith(`/api/tabs/${id}/${mark}`)
	);
	await action();
	expect((await answered).ok()).toBe(true);
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
}

test('favourites and learned marks from a library row and from the player', async ({
	page,
	request
}) => {
	const token = unique();
	const ode = await upload(request, 'ode-to-joy', token);
	await library(page, token);

	const star = page.getByRole('button', { name: `Favourite ${ode.title}` });
	await expect(star).toHaveAttribute('aria-pressed', 'false');
	await star.click();
	await expect(star).toHaveAttribute('aria-pressed', 'true');
	await page.reload();
	await expect(star).toHaveAttribute('aria-pressed', 'true');
	await page.getByRole('link', { name: 'My tabs' }).click();
	await expect(page.getByRole('list', { name: 'Favourites' })).toContainText(ode.title);

	await openTab(page, ode.id);
	const playerStar = page.getByRole('button', { name: `Favourite ${ode.title}` });
	const learned = page.getByRole('button', { name: `Learned ${ode.title}` });
	await expect(playerStar).toHaveAttribute('aria-pressed', 'true');
	// The star is beside the title; the learned mark is in the More menu.
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await expect(learned).toHaveAttribute('aria-pressed', 'false');
	// Each mark keeps its new state once the server has saved it: read after
	// the answer and a frame, not while the request is still out.
	await saved(page, ode.id, 'learned', () => learned.click());
	await expect(learned).toHaveAttribute('aria-pressed', 'true');
	await saved(page, ode.id, 'favourite', () => playerStar.click());
	await expect(playerStar).toHaveAttribute('aria-pressed', 'false');

	await library(page, token);
	await expect(page.getByRole('button', { name: `Learned ${ode.title}` })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(star).toHaveAttribute('aria-pressed', 'false');
	await page.getByRole('button', { name: `Learned ${ode.title}` }).click();
	await expect(page.getByRole('button', { name: `Learned ${ode.title}` })).toHaveAttribute(
		'aria-pressed',
		'false'
	);
	await page.reload();
	await expect(page.getByRole('button', { name: `Learned ${ode.title}` })).toHaveAttribute(
		'aria-pressed',
		'false'
	);
});

test('a mark or a difficulty the server does not save says so in words', async ({
	page,
	request
}) => {
	const token = unique();
	const ode = await upload(request, 'ode-to-joy', token);
	await library(page, token);
	const refuse = (route: Route) => route.fulfill({ status: 500, body: '{}' });
	const marks = `**/api/tabs/${ode.id}/*`;
	await page.route(marks, refuse);
	const message = page.getByRole('alert').filter({ hasText: 'could not save' });

	const star = page.getByRole('button', { name: `Favourite ${ode.title}` });
	// Again until the page answers clicks.
	await expect(async () => {
		await star.click();
		await expect(message).toBeVisible({ timeout: 1000 });
	}).toPass();
	await expect(message).toHaveText('The server could not save this mark; try again.');
	await expect(message).toBeInViewport({ ratio: 1 });
	await expect(star).toHaveAttribute('aria-pressed', 'false');
	// One message, about the last mark that failed.
	await page.getByRole('button', { name: `Learned ${ode.title}` }).click();
	await expect(message).toHaveCount(1);
	await message.getByRole('button', { name: 'Dismiss' }).click();
	await expect(message).toHaveCount(0);

	// A mark that is saved after all takes its message away.
	await star.click();
	await expect(message).toBeVisible();
	await page.unroute(marks);
	await star.click();
	await expect(star).toHaveAttribute('aria-pressed', 'true');
	await expect(message).toHaveCount(0);

	await openTab(page, ode.id);
	await page.route(`**/api/tabs/${ode.id}`, refuse);
	await page.getByRole('button', { name: 'More', exact: true }).click();
	const difficulty = page.getByRole('combobox', { name: 'Difficulty' });
	await difficulty.selectOption('advanced');
	await expect(message).toHaveText('The server could not save the difficulty; try again.');
	await expect(message).toBeInViewport({ ratio: 1 });
	await expect(difficulty).toHaveValue('');
});

test('sets a difficulty from the edit dialog and from the player', async ({ page, request }) => {
	const token = unique();
	const grace = await upload(request, 'amazing-grace', token);
	await library(page, token);
	await expect(row(page, grace.title)).not.toContainText('Beginner');

	await page.getByRole('button', { name: `Edit ${grace.title}` }).click();
	const dialog = page.getByRole('dialog', { name: 'Edit tab' });
	await dialog.getByLabel('Difficulty').selectOption('beginner');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog).toBeHidden();
	await expect(row(page, grace.title)).toContainText('Beginner');

	await openTab(page, grace.id);
	const more = page.getByRole('button', { name: 'More', exact: true });
	await more.click();
	const difficulty = page.getByRole('combobox', { name: 'Difficulty' });
	await expect(difficulty).toHaveValue('beginner');
	const saved = page.waitForResponse(
		(response) => response.url().endsWith(`/api/tabs/${grace.id}`) && response.ok()
	);
	await difficulty.selectOption('advanced');
	await saved;
	await page.reload();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await more.click();
	await expect(difficulty).toHaveValue('advanced');
	await library(page, token);
	await expect(row(page, grace.title)).toContainText('Advanced');

	const filters = page.getByRole('group', { name: 'Filters' });
	await filters.getByLabel('Difficulty').selectOption('advanced');
	await expect(page).toHaveURL(/difficulty=advanced/);
	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page)).toContainText(grace.title);
	await filters.getByLabel('Difficulty').selectOption('beginner');
	await expect(rows(page)).toHaveCount(0);
	await expect(page.getByText(`No tabs match “${token}” and these filters.`)).toBeVisible();
	await page.getByRole('link', { name: 'Clear the filters' }).click();
	await expect(rows(page)).toHaveCount(1);
	await expect(page).toHaveURL(new RegExp(`\\?q=${token}$`));
});

test('a link opens a tab at a bar; in a playlist the next song starts when one ends', async ({
	page,
	request
}) => {
	const token = unique();
	const ode = await upload(request, 'ode-to-joy', token);
	const grace = await upload(request, 'amazing-grace', token);
	const created = await request.post('/api/playlists', { data: { name: `Run ${token}` } });
	expect(created.status()).toBe(201);
	const { id: playlist } = (await created.json()) as { id: number };
	for (const tab of [ode, grace]) {
		const added = await request.post(`/api/playlists/${playlist}/tabs`, {
			data: { tabId: tab.id }
		});
		expect(added.status()).toBe(201);
	}

	// Bar 8 of 8, the last: the song is over two seconds after Play.
	await page.goto(`/tab/${ode.id}?playlist=${playlist}&bar=8`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-bar', '7');
	await expect(page.getByLabel('Position')).toContainText('Bar 8 / 8');
	await page.keyboard.press('f');
	await expect(player(page)).toHaveAttribute('data-fullscreen', 'on');
	await page.getByRole('button', { name: 'Play', exact: true }).click();

	// The next tab of the playlist opens and plays by itself, over the whole screen still.
	await expect(page).toHaveURL(new RegExp(`/tab/${grace.id}\\?playlist=${playlist}$`), {
		timeout: 15_000
	});
	await expect(page.getByRole('heading', { name: grace.title, level: 1 })).toBeVisible();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing', { timeout: 15_000 });
	await expect(page.getByRole('navigation', { name: 'Playlist' })).toContainText('2 of 2');
	await expect(player(page)).toHaveAttribute('data-fullscreen', 'on');
	const height = await page.evaluate(() => window.innerHeight);
	expect((await player(page).boundingBox())!.height).toBe(height);
	await page.keyboard.press('f');
	await expect(player(page)).toHaveAttribute('data-fullscreen', 'off');
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');

	// A bar the tab does not have, or no number at all, opens at the start.
	await page.goto(`/tab/${ode.id}?bar=99`);
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(player(page)).toHaveAttribute('data-bar', '0');
});

test('a playlist: add two tabs, reorder, open one and move to the next', async ({
	page,
	request
}) => {
	const token = unique();
	const ode = await upload(request, 'ode-to-joy', token);
	const grace = await upload(request, 'amazing-grace', token);
	const name = `Set ${token}`;
	const dialog = page.getByRole('dialog', { name: 'Add to playlist' });

	// The first from a library row, into a new playlist.
	await library(page, token);
	await page.getByRole('button', { name: `Add ${ode.title} to a playlist` }).click();
	await dialog.getByLabel('New playlist').fill(name);
	await dialog.getByRole('button', { name: 'Create and add' }).click();
	await expect(dialog.getByRole('checkbox', { name })).toBeChecked();
	await dialog.getByRole('button', { name: 'Done' }).click();
	await expect(dialog).toBeHidden();

	// The second from its player.
	await openTab(page, grace.id);
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page.getByRole('button', { name: 'Add to playlist…' }).click();
	await dialog.getByRole('checkbox', { name }).check();
	await expect(dialog.getByRole('checkbox', { name })).toBeChecked();
	await expect(dialog.getByRole('listitem').filter({ hasText: name })).toContainText('2');
	await dialog.getByRole('button', { name: 'Done' }).click();

	// It opens in My tabs, under its name, and closes there.
	await page.goto('/my');
	const toggle = page.getByRole('button', { name });
	const entries = page.getByRole('list', { name: `Tabs in ${name}` }).getByRole('listitem');
	await expect(entries).toHaveCount(0);
	await openPlaylist(page, name);
	await expect(page).toHaveURL(/\/my$/);
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await expect(entries).toHaveCount(0);
	await toggle.click();
	await expect(entries).toHaveCount(2);
	await expect(entries.nth(0)).toContainText(ode.title);
	await page.getByRole('button', { name: `Move ${grace.title} up` }).click();
	await expect(entries.nth(0)).toContainText(grace.title);
	await page.reload();
	await expect(entries.nth(0)).toContainText(grace.title);
	await expect(entries.nth(1)).toContainText(ode.title);

	// Open the first and step to the next: the player is replaced by the next tab's.
	await entries.nth(0).getByRole('link', { name: grace.title }).click();
	await expect(page).toHaveURL(new RegExp(`/tab/${grace.id}\\?playlist=\\d+$`));
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-track-count', '1');
	const steps = page.getByRole('navigation', { name: 'Playlist' });
	await expect(steps).toContainText('1 of 2');
	await expect(steps.getByRole('link', { name: /^Previous/ })).toHaveCount(0);
	await steps.getByRole('link', { name: `Next: ${ode.title}` }).click();
	await expect(page).toHaveURL(new RegExp(`/tab/${ode.id}\\?playlist=\\d+$`));
	await expect(page.getByRole('heading', { name: ode.title, level: 1 })).toBeVisible();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-track-count', '3');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(steps).toContainText('2 of 2');
	await expect(steps.getByRole('link', { name: `Previous: ${grace.title}` })).toBeVisible();
	await expect(steps.getByRole('link', { name: /^Next/ })).toHaveCount(0);

	// Its name leads to My tabs, where it is open.
	await steps.getByRole('link', { name, exact: true }).click();
	await expect(page).toHaveURL(/\/my#playlist-\d+$/);
	await expect(entries).toHaveCount(2);
	await expect(toggle).toBeInViewport();
});

test('My tabs makes, renames and deletes a playlist, and is as it was on the way back from a tab', async ({
	page,
	request
}) => {
	// High enough a page to scroll.
	await page.setViewportSize({ width: 1000, height: 400 });
	const token = unique();
	const tab = await upload(request, 'ode-to-joy', token);
	const other = await request.post('/api/playlists', { data: { name: `Other ${token}` } });
	expect(other.status()).toBe(201);
	await page.goto('/my');
	await openPlaylist(page, `Other ${token}`);

	// A new one is open at once, beside those that are, and has the focus.
	await page.getByLabel('New playlist').fill(`New ${token}`);
	await page.getByRole('button', { name: 'New playlist' }).click();
	const made = page.getByRole('button', { name: `New ${token}` });
	await expect(made).toHaveAttribute('aria-expanded', 'true');
	await expect(made).toBeFocused();
	await expect(page.getByText('This playlist is empty.')).toHaveCount(2);

	const entry = page.getByRole('listitem').filter({ has: made });
	await entry.getByRole('button', { name: 'Rename' }).click();
	const renaming = page.getByRole('dialog', { name: 'Rename playlist' });
	await renaming.getByLabel('Name').fill(`Set ${token}`);
	await renaming.getByRole('button', { name: 'Save' }).click();
	const renamed = page.getByRole('button', { name: `Set ${token}` });
	await expect(renamed).toHaveAttribute('aria-expanded', 'true');

	// To a tab and back: the same playlists are open, at the same place in the page.
	const id = (await page.getByRole('listitem').filter({ has: renamed }).getAttribute('id'))!;
	await request.post(`/api/playlists/${id.replace('playlist-', '')}/tabs`, {
		data: { tabId: tab.id }
	});
	await page.reload();
	await expect(renamed).toHaveAttribute('aria-expanded', 'true');
	const first = page.getByRole('list', { name: `Tabs in Set ${token}` }).getByRole('link');
	await first.scrollIntoViewIfNeeded();
	const view = page.locator('.page');
	const settled = async () => {
		let last = -1;
		await expect(async () => {
			const top = await view.evaluate((element) => element.scrollTop);
			const still = top === last;
			last = top;
			expect(still).toBe(true);
		}).toPass();
		return last;
	};
	const top = await settled();
	expect(top).toBeGreaterThan(0);
	await first.click();
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await page.goBack();
	await expect(renamed).toHaveAttribute('aria-expanded', 'true');
	await expect(page.getByRole('button', { name: `Other ${token}` })).toHaveAttribute(
		'aria-expanded',
		'true'
	);
	expect(await settled()).toBe(top);

	// Deleted: the focus goes to another playlist, and the tab stays.
	await page
		.getByRole('listitem')
		.filter({ has: renamed })
		.getByRole('button', { name: 'Delete' })
		.click();
	await page
		.getByRole('dialog', { name: 'Delete playlist?' })
		.getByRole('button', { name: 'Delete' })
		.click();
	await expect(renamed).toHaveCount(0);
	await expect(page.locator('.toggle:focus')).toHaveCount(1);
	expect((await request.get(`/api/tabs/${tab.id}`)).ok()).toBe(true);
});

test('a tab moves through a playlist by keyboard, its button keeping the focus', async ({
	page,
	request
}) => {
	const token = unique();
	const tabs = [
		await upload(request, 'ode-to-joy', token),
		await upload(request, 'scarborough-fair', token),
		await upload(request, 'amazing-grace', token)
	];
	const created = await request.post('/api/playlists', { data: { name: `Keys ${token}` } });
	const { id } = (await created.json()) as { id: number };
	for (const tab of tabs) {
		await request.post(`/api/playlists/${id}/tabs`, { data: { tabId: tab.id } });
	}
	await page.goto(`/my#playlist-${id}`);
	const entries = page.getByRole('list', { name: `Tabs in Keys ${token}` }).getByRole('listitem');
	const last = tabs[2].title;
	const up = page.getByRole('button', { name: `Move ${last} up` });
	const down = page.getByRole('button', { name: `Move ${last} down` });
	await expect(entries.nth(2)).toContainText(last);

	// A press while the move is on its way is ignored, and the focus stays.
	let requests = 0;
	let answer = () => {};
	const held = new Promise<void>((done) => (answer = done));
	await page.route(`**/api/playlists/${id}/tabs/*`, async (route) => {
		requests++;
		await held;
		await route.continue();
	});
	// Again until the page answers keys.
	await expect(async () => {
		await up.press('Enter');
		await expect(up).toHaveAttribute('aria-disabled', 'true', { timeout: 1000 });
	}).toPass();
	await expect(up).toBeFocused();
	await page.keyboard.press('Enter');
	answer();
	await expect(entries.nth(1)).toContainText(last);
	await expect(up).toHaveAttribute('aria-disabled', 'false');
	await expect(up).toBeFocused();
	expect(requests).toBe(1);

	// To the top, where Up has nothing left to do but keeps the place.
	await page.keyboard.press('Enter');
	await expect(entries.nth(0)).toContainText(last);
	await expect(up).toBeDisabled();
	await expect(up).toBeFocused();
	await page.keyboard.press('Enter');
	await down.press('Enter');
	await expect(entries.nth(1)).toContainText(last);
	await expect(down).toBeFocused();
	expect(requests).toBe(3);
});

test('removing a tab from a playlist leaves the focus on the next row’s button', async ({
	page,
	request
}) => {
	const token = unique();
	const [ode, fair, grace] = [
		await upload(request, 'ode-to-joy', token),
		await upload(request, 'scarborough-fair', token),
		await upload(request, 'amazing-grace', token)
	];
	const created = await request.post('/api/playlists', { data: { name: `Keys ${token}` } });
	const { id } = (await created.json()) as { id: number };
	for (const tab of [ode, fair, grace]) {
		await request.post(`/api/playlists/${id}/tabs`, { data: { tabId: tab.id } });
	}
	await page.goto(`/my#playlist-${id}`);
	const remove = (tab: { title: string }) =>
		page.getByRole('button', { name: `Remove ${tab.title} from the playlist` });

	// Again until the page answers keys.
	await expect(async () => {
		await remove(ode).press('Enter', { timeout: 1000 });
		await expect(remove(ode)).toHaveCount(0, { timeout: 1000 });
	}).toPass();
	await expect(remove(fair)).toBeFocused();
	await remove(grace).press('Enter');
	await expect(remove(grace)).toHaveCount(0);
	await expect(remove(fair)).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.getByText('This playlist is empty.')).toBeVisible();
	await expect(page.getByRole('button', { name: `Keys ${token}` })).toBeFocused();
});

test('filters by favourites, instrument and tuning, with the search, in the URL', async ({
	page,
	request
}) => {
	const token = unique();
	const ode = await upload(request, 'ode-to-joy', token);
	const fair = await upload(request, 'scarborough-fair', token);
	const grace = await upload(request, 'amazing-grace', token);
	await library(page, token);
	await expect(rows(page)).toHaveCount(3);
	const filters = page.getByRole('group', { name: 'Filters' });

	// Favourite a tab, then show favourites only.
	await page.getByRole('button', { name: `Favourite ${fair.title}` }).click();
	await expect(page.getByRole('button', { name: `Favourite ${fair.title}` })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await filters.getByLabel('Favourites only').check();
	await expect(page).toHaveURL(/favourites=yes/);
	await expect(page).toHaveURL(new RegExp(`q=${token}`));
	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page)).toContainText(fair.title);
	await page.reload();
	await expect(filters.getByLabel('Favourites only')).toBeChecked();
	await expect(rows(page)).toHaveCount(1);
	await filters.getByLabel('Favourites only').uncheck();
	await expect(rows(page)).toHaveCount(3);

	// Instrument: a tab matches when one of its tracks is of that family.
	await filters.getByLabel('Instrument').selectOption('drums');
	await expect(page).toHaveURL(/instrument=drums/);
	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page)).toContainText(ode.title);
	await filters.getByLabel('Instrument').selectOption('pipe');
	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page)).toContainText(fair.title);
	await filters.getByLabel('Instrument').selectOption('');
	await expect(rows(page)).toHaveCount(3);

	// Tuning, then tuning and instrument on the same track.
	await filters.getByLabel('Tuning').selectOption('DADGAD');
	await expect(page).toHaveURL(/tuning=DADGAD/);
	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page)).toContainText(fair.title);
	await filters.getByLabel('Tuning').selectOption('E Standard');
	await expect(rows(page)).toHaveCount(2);
	await expect(row(page, grace.title)).toBeVisible();
	await filters.getByLabel('Instrument').selectOption('bass');
	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page)).toContainText(ode.title);

	// Sorting keeps the filters; clearing them keeps the search.
	await page.getByRole('link', { name: 'Title' }).click();
	await expect(page).toHaveURL(/sort=title/);
	await expect(page).toHaveURL(/instrument=bass/);
	await expect(rows(page)).toHaveCount(1);
	await filters.getByRole('link', { name: 'Clear filters' }).click();
	await expect(rows(page)).toHaveCount(3);
	await expect(page).toHaveURL(new RegExp(`q=${token}`));
	await expect(page).not.toHaveURL(/instrument=/);
});

test('the share dialog says a draft is not in the link, and saves it as a revision', async ({
	page,
	request
}) => {
	const ode = await upload(request, 'ode-to-joy', unique());
	const fretOf = (bytes: Buffer) =>
		alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes)).tracks[0].staves[0]
			.bars[0].voices[0].beats[0].notes[0].fret;
	await openTab(page, ode.id);
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-caret', '1:1:1');
	await page.keyboard.press('7');
	await expect(player(page)).toHaveAttribute('data-draft', 'saved');
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	await expect(player(page)).toHaveAttribute('data-source', 'revision');

	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page.getByRole('button', { name: 'Share', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Share this tab' });
	await expect(dialog).toContainText('The link shows revision 1, without the draft’s edits.');
	await dialog.getByRole('button', { name: 'Create link' }).click();
	const link = dialog.getByRole('textbox', { name: 'Share link' });
	await expect(link).toHaveValue(/\/s\//);
	await dialog.getByRole('button', { name: 'Save revision' }).click();
	await expect(dialog.getByRole('status')).toHaveText(
		'The draft is saved: the link shows revision 2.'
	);
	await expect(dialog.getByRole('button', { name: 'Save revision' })).toHaveCount(0);
	const shared = await request.get(`${await link.inputValue()}/file`);
	expect(fretOf(await shared.body())).toBe(7);

	// The player behind the dialog plays the new revision too.
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await expect(player(page)).toHaveAttribute('data-draft', 'none');
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await dialog.getByRole('button', { name: 'Close' }).click();
	await expect(page.getByText('This tab has an unsaved draft')).toHaveCount(0);
});

test('a share link opens a read-only player that plays, until it is revoked', async ({
	page,
	request,
	browser
}) => {
	const token = unique();
	const ode = await upload(request, 'ode-to-joy', token);
	const stateBefore: unknown = await (await request.get(`/api/tabs/${ode.id}/state`)).json();
	const preferencesBefore: unknown = await (await request.get('/api/preferences/player')).json();
	const appearanceBefore: unknown = await (await request.get('/api/preferences/appearance')).json();

	await openTab(page, ode.id);
	const more = page.getByRole('button', { name: 'More', exact: true });
	await more.click();
	await page.getByRole('button', { name: 'Share', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Share this tab' });
	await dialog.getByRole('button', { name: 'Create link' }).click();
	const link = dialog.getByRole('textbox', { name: 'Share link' });
	await expect(link).toHaveValue(/\/s\/[\w-]{32}$/);
	const url = await link.inputValue();
	const prefix = new URL(url).pathname;
	await dialog.getByRole('button', { name: 'Close' }).click();
	await more.click();
	await expect(page.getByRole('button', { name: 'Shared', exact: true })).toBeVisible();
	await page.keyboard.press('Escape');

	// A fresh browser: no cookies, nothing from the owner's session.
	const visitor = await browser.newContext();
	const shared = await visitor.newPage();
	const requested: string[] = [];
	shared.on('request', (sent) => requested.push(new URL(sent.url()).pathname));
	expect((await shared.goto(url))?.status()).toBe(200);
	const view = shared.locator('.player');
	await expect(view).toHaveAttribute('data-status', 'ready');
	await expect(view).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
	await expect(shared.getByRole('heading', { name: ode.title, level: 1 })).toBeVisible();

	// Read-only: no editor, no marks, no way into the library.
	await expect(shared.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
	await expect(shared.getByRole('button', { name: `Favourite ${ode.title}` })).toHaveCount(0);
	await shared.getByRole('button', { name: 'More', exact: true }).click();
	const menu = shared.getByRole('dialog', { name: 'More' });
	await expect(menu.getByRole('button', { name: 'Download' })).toBeVisible();
	for (const name of ['Share', 'Add to playlist…', `Learned ${ode.title}`]) {
		await expect(shared.getByRole('button', { name, exact: true })).toHaveCount(0);
	}
	await expect(shared.getByRole('link')).toHaveCount(0);
	await shared.keyboard.press('Escape');
	await expect(shared.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
	await shared.keyboard.press('e');
	await expect(view).toHaveAttribute('data-editor', 'off');

	// It plays, and the practice tools work without saving anything.
	const viewButton = shared.getByRole('button', { name: 'View', exact: true });
	await viewButton.click();
	await shared.getByRole('button', { name: 'Sheet', exact: true }).click();
	await expect(view).toHaveAttribute('data-notation', 'score');
	await shared.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(view).toHaveAttribute('data-playback', 'playing');
	await expect.poll(async () => Number(await view.getAttribute('data-time'))).toBeGreaterThan(500);
	await shared.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(view).toHaveAttribute('data-playback', 'paused');

	// So do the chord tools, auto-switch and the theme.
	await viewButton.click();
	const options = shared.getByRole('dialog', { name: 'View' });
	await options.getByRole('button', { name: 'Detect chords' }).click();
	await expect(view).toHaveAttribute('data-chords', 'on');
	await options.getByRole('button', { name: 'Chords view' }).click();
	await expect(shared.getByRole('region', { name: 'Chords view' })).toBeVisible();
	await shared.keyboard.press('Escape');
	await expect(view).toHaveAttribute('data-view', 'notation');
	await shared.getByRole('button', { name: 'Track: Lead Guitar' }).click();
	await shared
		.getByRole('dialog', { name: 'Tracks' })
		.getByRole('checkbox', { name: /Switch tracks automatically/ })
		.check();
	await shared.keyboard.press('Escape');
	await viewButton.click();
	await options.getByRole('button', { name: 'Dark', exact: true }).click();
	await expect(view).toHaveAttribute('data-theme', 'dark');
	await expect(shared.locator('html')).toHaveAttribute('data-theme', 'dark');
	await options.getByRole('button', { name: 'Green', exact: true }).click();
	await expect(shared.locator('html')).toHaveAttribute('data-accent', 'green');
	expect(requested.filter((path) => path.startsWith('/api/'))).toEqual([]);
	expect(
		requested.filter((path) => !/^\/(_app|font|sounds)\//.test(path) && !path.startsWith(prefix))
	).toEqual([]);
	expect(await (await request.get(`/api/tabs/${ode.id}/state`)).json()).toEqual(stateBefore);
	expect(await (await request.get('/api/preferences/player')).json()).toEqual(preferencesBefore);
	expect(await (await request.get('/api/preferences/appearance')).json()).toEqual(appearanceBefore);

	// Revoked: the page and the file are gone.
	await more.click();
	await page.getByRole('button', { name: 'Shared', exact: true }).click();
	await dialog.getByRole('button', { name: 'Revoke link' }).click();
	await expect(dialog.getByRole('button', { name: 'Create link' })).toBeVisible();
	const after = await visitor.newPage();
	expect((await after.goto(url))?.status()).toBe(404);
	await expect(after.getByRole('heading', { name: 'Not found' })).toBeVisible();
	await expect(after.getByText('This link does not work')).toBeVisible();
	// The visitor is not led to the library.
	await expect(after.getByRole('link')).toHaveCount(0);
	await expect(after.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
	expect((await after.request.get(`${url}/file`)).status()).toBe(404);
	await visitor.close();
});

test('the library opens with the filters last chosen, until they are cleared', async ({
	page,
	request
}) => {
	const token = unique();
	const ode = await upload(request, 'ode-to-joy', token);
	const fair = await upload(request, 'scarborough-fair', token);
	expect((await request.put(`/api/tabs/${ode.id}/learned`)).status()).toBe(204);
	const learned = page.getByRole('group', { name: 'Filters' }).getByLabel('Learned');
	/** Runs `action` and waits until its choice is on the server. */
	const chosen = async (action: () => Promise<unknown>) => {
		const answered = page.waitForResponse('**/api/preferences/library');
		await action();
		expect((await answered).ok()).toBe(true);
	};

	await page.goto('/');
	await expect(row(page, ode.title)).toBeVisible();
	await chosen(() => learned.selectOption('no'));
	await expect(row(page, ode.title)).toHaveCount(0);

	// A new visit, and the way back from another page.
	await page.goto('/');
	await expect(learned).toHaveValue('no');
	await expect(row(page, fair.title)).toBeVisible();
	await expect(row(page, ode.title)).toHaveCount(0);
	await page.getByRole('link', { name: 'My tabs' }).click();
	await expect(page.getByRole('heading', { name: 'My tabs' })).toBeVisible();
	await page.getByRole('link', { name: 'Library' }).click();
	await expect(learned).toHaveValue('no');
	await expect(row(page, ode.title)).toHaveCount(0);

	// A search from there keeps the filter.
	await page.getByRole('searchbox', { name: 'Search the library' }).fill(token);
	await expect(page).toHaveURL(`/?q=${token}&learned=no`);
	await expect(rows(page)).toHaveCount(1);

	await page.goto('/');
	await chosen(() => page.getByRole('link', { name: 'Clear filters' }).click());
	await expect(row(page, ode.title)).toBeVisible();
	await expect(learned).toHaveValue('');
	await page.goto('/');
	await expect(learned).toHaveValue('');
	await expect(row(page, ode.title)).toBeVisible();
});
