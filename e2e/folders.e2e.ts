import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Importing a folder: from the server's import folder (TABSTER_IMPORT_DIR,
// which playwright.config.ts points at .e2e-data/import) and from the
// browser. The library is shared, so each test's tabs carry a token.

type Fixture = 'ode-to-joy' | 'scarborough-fair' | 'greensleeves' | 'amazing-grace';

const fixture = (name: Fixture) =>
	readFileSync(new URL(`./fixtures/${name}.alphatex`, import.meta.url), 'utf8');

let counter = 0;
const unique = () => `f2e${Date.now().toString(36)}${(counter++).toString(36)}`;

/** A fixture whose title carries the token. */
const tagged = (name: Fixture, token: string) =>
	fixture(name).replace(/\\title "([^"]*)"/, `\\title "$1 ${token}"`);

const IMPORT_DIR = fileURLToPath(new URL('../.e2e-data/import/', import.meta.url));

function put(relative: string, content: string | Buffer) {
	const file = path.join(IMPORT_DIR, relative);
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, content);
}

test('imports a folder from the server, with progress and a summary', async ({ page }) => {
	const token = unique();
	// The folder holds only this test's files.
	rmSync(IMPORT_DIR, { recursive: true, force: true });
	put(`Classical/ode ${token}.alphatex`, tagged('ode-to-joy', token));
	put(`Folk/Ballads/fair ${token}.alphatex`, tagged('scarborough-fair', token));
	put(`Folk/Ballads/copy of ode ${token}.alphatex`, tagged('ode-to-joy', token));
	put('Folk/broken.gp5', Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]));
	put('Folk/cover.jpg', 'not a tab');

	await page.goto('/');
	await page.getByRole('button', { name: 'Add tabs' }).click();
	await page.getByRole('button', { name: 'Import a server folder…' }).click();
	const dialog = page.getByRole('dialog', { name: 'Import folder' });
	await expect(dialog).toContainText(IMPORT_DIR.replace(/\/$/, ''));
	// "Import again" once an earlier test or run has imported.
	await dialog.getByRole('button', { name: /^(Start import|Import again)$/ }).click();

	const progress = dialog.getByRole('region', { name: 'Import progress' });
	await expect(progress).toHaveAttribute('data-state', 'done');
	await expect(progress).toHaveAttribute('data-total', '4');
	await expect(progress).toHaveAttribute('data-imported', '2');
	await expect(progress).toHaveAttribute('data-duplicates', '1');
	await expect(progress).toHaveAttribute('data-rejected', '1');
	await expect(progress).toHaveAttribute('data-skipped', '1');
	await expect(progress).toContainText('2 tabs imported, 1 duplicate, 1 rejected');
	const problems = dialog.getByRole('list', { name: 'Files not imported' }).getByRole('listitem');
	await expect(problems.filter({ hasText: 'Folk/broken.gp5' })).toContainText(
		'Not a file alphaTab can read'
	);
	await expect(
		problems.filter({ hasText: `Folk/Ballads/copy of ode ${token}.alphatex` })
	).toContainText(`Already in the library as “Ode to Joy ${token}”`);

	// The library refreshed behind the dialog.
	await dialog.getByRole('button', { name: 'Close' }).click();
	await page.getByRole('searchbox', { name: 'Search the library' }).fill(token);
	await expect(page.locator('tbody tr')).toHaveCount(2);

	// Again: everything is already there.
	await page.getByRole('button', { name: 'Add tabs' }).click();
	await page.getByRole('button', { name: 'Import a server folder…' }).click();
	await expect(progress).toHaveAttribute('data-state', 'done');
	await dialog.getByRole('button', { name: 'Import again' }).click();
	await expect(progress).toHaveAttribute('data-state', 'done');
	await expect(progress).toHaveAttribute('data-imported', '0');
	await expect(progress).toHaveAttribute('data-duplicates', '3');
	await expect(page.locator('tbody tr')).toHaveCount(2);
});

test('uploads the tab files of a folder chosen in the browser', async ({ page }) => {
	const token = unique();
	const folder = fileURLToPath(new URL(`../.e2e-data/upload-${token}/Set/`, import.meta.url));
	const write = (relative: string, content: string) => {
		mkdirSync(path.dirname(path.join(folder, relative)), { recursive: true });
		writeFileSync(path.join(folder, relative), content);
	};
	write('ode.alphatex', tagged('ode-to-joy', token));
	write('More/fair.alphatex', tagged('scarborough-fair', token));
	write('cover.png', 'not a tab');
	write('.hidden.alphatex', tagged('amazing-grace', token));

	await page.goto('/');
	await page.getByLabel('Upload a folder of tab files').setInputFiles(folder);
	const uploads = page.getByRole('region', { name: 'Uploads' }).getByRole('listitem');
	await expect(uploads.filter({ hasText: 'Set/ode.alphatex' })).toContainText('Imported');
	await expect(uploads.filter({ hasText: 'Set/More/fair.alphatex' })).toContainText('Imported');
	await expect(uploads).toHaveCount(2);
	await page.getByRole('searchbox', { name: 'Search the library' }).fill(token);
	await expect(page.locator('tbody tr')).toHaveCount(2);
	rmSync(path.dirname(folder), { recursive: true, force: true });
});
