// The folder import endpoint, called directly on temp libraries.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { folderImportFinished, resetFolderImport } from '#lib/server/folder-import.js';
import { closeLibrary, openLibrary, useLibrary, type Library } from '#lib/server/library.js';
import { fixtureBytes } from '#lib/server/testing.js';
import type { FolderImport } from '#lib/types.js';
import { GET, POST } from './import-folder/+server';

let dir: string;
let library: Library | null = null;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'tabster-import-api-'));
});

afterEach(async () => {
	await folderImportFinished();
	resetFolderImport();
	useLibrary(null);
	if (library) closeLibrary(library);
	library = null;
	rmSync(dir, { recursive: true, force: true });
});

function open(importDir: string | null) {
	library = openLibrary(path.join(dir, 'data'), { importDir });
	useLibrary(library);
}

const URL_PATH = 'http://localhost/api/import-folder';
const event = <E>(method: string) => {
	const request = new Request(URL_PATH, { method });
	return { request, params: {}, url: new URL(request.url) } as unknown as E;
};
const get = async () =>
	(await (await GET(event<Parameters<typeof GET>[0]>('GET'))).json()) as {
		folder: string | null;
		job: FolderImport | null;
	};
const post = () => Promise.resolve(POST(event<Parameters<typeof POST>[0]>('POST')));

describe('/api/import-folder', () => {
	it('says when no folder is set, and refuses to start with 409', async () => {
		open(null);
		expect(await get()).toEqual({ folder: null, job: null });
		const response = await post();
		expect(response.status).toBe(409);
		expect(((await response.json()) as { message: string }).message).toMatch(/TABSTER_IMPORT_DIR/);
	});

	it('answers 409 for a folder that does not exist', async () => {
		open(path.join(dir, 'missing'));
		expect((await post()).status).toBe(409);
	});

	it('starts with 202, refuses a second run with 409, and reports the result', async () => {
		const folder = path.join(dir, 'import');
		mkdirSync(path.join(folder, 'nested'), { recursive: true });
		writeFileSync(path.join(folder, 'nested', 'ode.alphatex'), fixtureBytes('ode-to-joy'));
		writeFileSync(path.join(folder, 'junk.gp'), 'junk');
		open(folder);

		const started = await post();
		expect(started.status).toBe(202);
		expect(await started.json()).toMatchObject({ folder, job: { state: 'scanning' } });
		expect((await post()).status).toBe(409);
		await folderImportFinished();

		const { job } = await get();
		expect(job).toMatchObject({ state: 'done', total: 2, imported: 1, rejected: 1 });
		expect(job!.entries).toEqual([
			{ path: 'junk.gp', status: 'rejected', reason: expect.any(String) as unknown }
		]);
	});
});
