import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Favourites, learned marks, difficulty, history, playlists, filters and
// artist pages against the production build. The library is shared with every
// other browser test, so each test uploads its own tabs, tagged with a token
// that also makes them searchable.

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
async function upload(
	request: APIRequestContext,
	name: Fixture,
	token: string,
	artist?: string
): Promise<Uploaded> {
	let text = fixture(name);
	text = text.includes('\\title')
		? text.replace(/\\title "([^"]*)"/, `\\title "$1 ${token}"`)
		: `\\title "${name} ${token}"\n${text}`;
	if (artist !== undefined) {
		text = text.includes('\\artist')
			? text.replace(/\\artist "([^"]*)"/, `\\artist "${artist}"`)
			: `\\artist "${artist}"\n${text}`;
	}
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

/** The library, searched for the token. */
async function library(page: Page, token: string, params = '') {
	await page.goto(`/?q=${token}${params}`);
	await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
}

async function openTab(page: Page, id: number) {
	await page.goto(`/tab/${id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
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

	await openTab(page, ode.id);
	const playerStar = page.getByRole('button', { name: `Favourite ${ode.title}` });
	const learned = page.getByRole('button', { name: `Learned ${ode.title}` });
	await expect(playerStar).toHaveAttribute('aria-pressed', 'true');
	await expect(learned).toHaveAttribute('aria-pressed', 'false');
	await learned.click();
	await expect(learned).toHaveAttribute('aria-pressed', 'true');
	await playerStar.click();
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
	const difficulty = page.getByRole('combobox', { name: 'Difficulty' });
	await expect(difficulty).toHaveValue('beginner');
	const saved = page.waitForResponse(
		(response) => response.url().endsWith(`/api/tabs/${grace.id}`) && response.ok()
	);
	await difficulty.selectOption('advanced');
	await saved;
	await page.reload();
	await expect(difficulty).toHaveValue('advanced');
	await library(page, token);
	await expect(row(page, grace.title)).toContainText('Advanced');
});
