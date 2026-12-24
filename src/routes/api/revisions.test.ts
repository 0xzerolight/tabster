// The revision endpoints (list, restore, delete, download), called directly
// with a Request on a temp library.

import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLibrary, type Library } from '#lib/server/library.js';
import { addRevision } from '#lib/server/revisions.js';
import { getTab, importFile } from '#lib/server/tabs.js';
import {
	createTestLibrary,
	fixtureBytes,
	fixtureGp7,
	type TestLibrary
} from '#lib/server/testing.js';
import type { Revision } from '#lib/types.js';
import * as revisions from './tabs/[id]/revisions/+server';
import * as one from './tabs/[id]/revisions/[number]/+server';
import * as file from './tabs/[id]/revisions/[number]/file/+server';

let test: TestLibrary;
let library: Library;
let tabId: number;

beforeEach(async () => {
	test = createTestLibrary();
	library = test.library;
	useLibrary(library);
	const result = await importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	tabId = result.tab.id;
	await addRevision(library, tabId, fixtureBytes('scarborough-fair'), {
		source: 'edit',
		note: 'two'
	});
});

afterEach(() => {
	useLibrary(null);
	test.cleanup();
});

function event<E>(request: Request, params: Record<string, string>): E {
	return { request, params, url: new URL(request.url) } as unknown as E;
}

const list = (id: string | number) =>
	Promise.resolve(
		revisions.GET(
			event(new Request(`http://localhost/api/tabs/${id}/revisions`), { id: String(id) })
		)
	);

function restore(id: string | number, body: unknown) {
	const request = new Request(`http://localhost/api/tabs/${id}/revisions`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	return Promise.resolve(revisions.POST(event(request, { id: String(id) })));
}

function remove(id: string | number, number: string | number) {
	const request = new Request(`http://localhost/api/tabs/${id}/revisions/${number}`, {
		method: 'DELETE'
	});
	return Promise.resolve(one.DELETE(event(request, { id: String(id), number: String(number) })));
}

function download(id: string | number, number: string | number, init?: RequestInit) {
	const request = new Request(`http://localhost/api/tabs/${id}/revisions/${number}/file`, init);
	return Promise.resolve(file.GET(event(request, { id: String(id), number: String(number) })));
}

describe('GET /api/tabs/[id]/revisions', () => {
	it('lists the revisions newest first', async () => {
		const response = await list(tabId);
		expect(response.status).toBe(200);
		const body = (await response.json()) as Revision[];
		expect(body.map((revision) => [revision.number, revision.source, revision.note])).toEqual([
			[2, 'edit', 'two'],
			[1, 'upload', '']
		]);
		expect((await list(9999)).status).toBe(404);
		expect((await list('x')).status).toBe(400);
	});
});

describe('POST /api/tabs/[id]/revisions from a revision', () => {
	it('restores a revision as the newest one', async () => {
		const response = await restore(tabId, { from: 'revision', revision: 1 });
		expect(response.status).toBe(201);
		const revision = (await response.json()) as Revision;
		expect(revision).toMatchObject({
			number: 3,
			source: 'restore',
			note: 'Restored from revision 1'
		});
		expect(getTab(library, tabId)!.revision).toEqual(revision);
		expect((await restore(tabId, { from: 'revision', revision: 2, note: 'Back' })).status).toBe(
			201
		);
	});

	it('refuses an unknown revision and malformed requests', async () => {
		expect((await restore(tabId, { from: 'revision', revision: 9 })).status).toBe(404);
		expect((await restore(tabId, { from: 'revision' })).status).toBe(400);
		expect((await restore(tabId, { from: 'revision', revision: 1.5 })).status).toBe(400);
		expect((await restore(tabId, { from: 'revision', revision: '1' })).status).toBe(400);
		expect((await restore(tabId, { from: 'draft', revision: 1 })).status).toBe(400);
		expect((await restore(9999, { from: 'revision', revision: 1 })).status).toBe(404);
		expect(getTab(library, tabId)!.revisionCount).toBe(2);
	});
});

describe('POST /api/tabs/[id]/revisions with a file', () => {
	function upload(id: string | number, ...files: (Uint8Array<ArrayBuffer> | string)[]) {
		const body = new FormData();
		for (const file of files) {
			body.append('file', typeof file === 'string' ? file : new File([file], 'corrected.gp'));
		}
		const request = new Request(`http://localhost/api/tabs/${id}/revisions`, {
			method: 'POST',
			body
		});
		return Promise.resolve(revisions.POST(event(request, { id: String(id) })));
	}

	it('stores it as the next revision of the same tab', async () => {
		const before = getTab(library, tabId)!;
		const bytes = fixtureGp7('greensleeves');
		const response = await upload(tabId, bytes);
		expect(response.status).toBe(201);
		const revision = (await response.json()) as Revision;
		expect(revision).toMatchObject({ number: 3, source: 'upload', format: 'gp', note: '' });
		const tab = getTab(library, tabId)!;
		expect(tab.revision).toEqual(revision);
		// The tab keeps the names it has in the library.
		expect([tab.title, tab.artist]).toEqual([before.title, before.artist]);
		expect(new Uint8Array(await (await download(tabId, 3)).arrayBuffer())).toEqual(bytes);
	});

	it('refuses what cannot be one with the reason', async () => {
		const shopping = await upload(tabId, new TextEncoder().encode('Milk\nEggs'));
		expect(shopping.status).toBe(422);
		expect(await shopping.json()).toMatchObject({
			message: expect.stringMatching(/^Not a/) as unknown
		});
		expect((await upload(tabId, new Uint8Array(0))).status).toBe(422);
		expect((await upload(tabId)).status).toBe(400);
		expect((await upload(tabId, 'text')).status).toBe(400);
		const file = fixtureBytes('greensleeves');
		expect((await upload(tabId, file, file)).status).toBe(400);
		expect((await upload(9999, file)).status).toBe(404);
		library.maxFileBytes = 10;
		expect((await upload(tabId, file)).status).toBe(413);
		expect(getTab(library, tabId)!.revisionCount).toBe(2);
	});
});

describe('DELETE /api/tabs/[id]/revisions/[number]', () => {
	it('deletes the current revision, the previous one becomes current, and keeps the last', async () => {
		const response = await remove(tabId, 2);
		expect(response.status).toBe(200);
		const { current } = (await response.json()) as { current: Revision };
		expect(current.number).toBe(1);
		expect(getTab(library, tabId)!.revision).toEqual(current);
		expect((await remove(tabId, 2)).status).toBe(404);
		const only = await remove(tabId, 1);
		expect(only.status).toBe(409);
		expect(await only.json()).toEqual({
			message: 'A tab keeps at least one revision; this is its only one.'
		});
		expect((await remove(tabId, 'x')).status).toBe(400);
	});

	it('answers 500 with the reason, deleting nothing, when the file cannot be archived', async () => {
		writeFileSync(library.archiveDir, 'not a folder');
		const response = await remove(tabId, 2);
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({
			message:
				'“revision 2.alphatex” could not be copied to the archive folder (ENOTDIR), so nothing was deleted.'
		});
		expect(getTab(library, tabId)!.revisionCount).toBe(2);
	});
});

describe('GET /api/tabs/[id]/revisions/[number]/file', () => {
	it('answers that revision’s file, named after it', async () => {
		const response = await download(tabId, 1);
		expect(response.status).toBe(200);
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(fixtureBytes('ode-to-joy'));
		expect(response.headers.get('content-disposition')).toContain(
			'filename="Ludwig van Beethoven - Ode to Joy (revision 1).alphatex"'
		);
		const etag = response.headers.get('etag')!;
		expect((await download(tabId, 1, { headers: { 'if-none-match': etag } })).status).toBe(304);
		expect(new Uint8Array(await (await download(tabId, 2)).arrayBuffer())).toEqual(
			fixtureBytes('scarborough-fair')
		);
		expect((await download(tabId, 3)).status).toBe(404);
		expect((await download(9999, 1)).status).toBe(404);
		expect((await download(tabId, 0)).status).toBe(400);
	});
});
