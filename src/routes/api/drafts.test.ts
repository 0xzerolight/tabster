// The draft and revision endpoints, called directly with a Request on a temp library.

import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDraft } from '#lib/server/drafts.js';
import { useLibrary, type Library } from '#lib/server/library.js';
import { getTab, importFile } from '#lib/server/tabs.js';
import {
	createTestLibrary,
	fixtureBytes,
	fixtureGp7,
	type TestLibrary
} from '#lib/server/testing.js';
import type { Draft, Revision } from '#lib/types.js';
import * as draft from './tabs/[id]/draft/+server';
import * as revisions from './tabs/[id]/revisions/+server';

let test: TestLibrary;
let library: Library;
let tabId: number;

beforeEach(async () => {
	test = createTestLibrary({ maxFileBytes: 64 * 1024 });
	library = test.library;
	useLibrary(library);
	const result = await importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	tabId = result.tab.id;
});

afterEach(() => {
	useLibrary(null);
	test.cleanup();
});

function event<E>(request: Request, id: string | number): E {
	return { request, params: { id: String(id) }, url: new URL(request.url) } as unknown as E;
}

const GP = 'application/x-guitar-pro';

function edited(fret: number): Uint8Array<ArrayBuffer> {
	const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(fixtureGp7('ode-to-joy'));
	score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0].fret = fret;
	return new Uint8Array(new alphaTab.exporter.Gp7Exporter().export(score, null));
}

function call(method: 'GET' | 'PUT' | 'DELETE', id: string | number, init: RequestInit = {}) {
	const request = new Request(`http://localhost/api/tabs/${id}/draft`, { method, ...init });
	const handler = draft[method] as (event: unknown) => Response | Promise<Response>;
	return Promise.resolve(handler(event(request, id)));
}

const put = (id: string | number, body: BodyInit, type = GP) =>
	call('PUT', id, { body, headers: { 'content-type': type } });

function saveRevision(id: string | number, body: unknown, type = 'application/json') {
	const request = new Request(`http://localhost/api/tabs/${id}/revisions`, {
		method: 'POST',
		headers: { 'content-type': type },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	return Promise.resolve(revisions.POST(event<Parameters<typeof revisions.POST>[0]>(request, id)));
}

describe('/api/tabs/[id]/draft', () => {
	it('saves, reads and discards the draft', async () => {
		expect((await call('GET', tabId)).status).toBe(404);
		const bytes = edited(5);
		const saved = await put(tabId, bytes);
		expect(saved.status).toBe(200);
		expect(await saved.json()).toMatchObject({
			tabId,
			size: bytes.length
		} satisfies Partial<Draft>);

		const read = await call('GET', tabId);
		expect(read.status).toBe(200);
		expect(read.headers.get('content-type')).toBe(GP);
		expect(read.headers.get('cache-control')).toBe('no-store');
		expect(new Uint8Array(await read.arrayBuffer())).toEqual(bytes);
		expect((await put(tabId, edited(6), 'application/octet-stream')).status).toBe(200);

		expect((await call('DELETE', tabId)).status).toBe(204);
		const gone = await call('DELETE', tabId);
		expect(gone.status).toBe(404);
		expect(await gone.json()).toEqual({ message: 'This tab has no draft.' });
	});

	it('refuses what cannot be a draft with the reason', async () => {
		const notGp = await put(tabId, fixtureBytes('ode-to-joy'));
		expect(notGp.status).toBe(422);
		expect(await notGp.json()).toEqual({
			message: 'A draft must be a Guitar Pro 7 file (.gp), as the editor saves it.'
		});
		expect((await put(tabId, new Uint8Array(0))).status).toBe(422);
		expect((await put(tabId, new Uint8Array(65 * 1024))).status).toBe(413);
		expect((await put(tabId, edited(5), 'text/plain')).status).toBe(415);
		expect(getDraft(library, tabId)).toBeNull();
	});

	it('answers 404 for an unknown tab and 400 for a bad id', async () => {
		expect(await (await call('GET', 999)).json()).toEqual({ message: 'No tab with this id.' });
		expect((await put(999, edited(5))).status).toBe(404);
		expect((await call('DELETE', 999)).status).toBe(404);
		expect((await call('GET', 'abc')).status).toBe(400);
		expect((await put('abc', edited(5))).status).toBe(400);
		expect((await call('DELETE', 'abc')).status).toBe(400);
	});
});

describe('POST /api/tabs/[id]/revisions', () => {
	it('saves the draft as the next revision', async () => {
		await put(tabId, edited(5));
		const response = await saveRevision(tabId, { from: 'draft', note: 'new intro' });
		expect(response.status).toBe(201);
		const revision = (await response.json()) as Revision;
		expect(revision).toMatchObject({ number: 2, source: 'edit', format: 'gp', note: 'new intro' });
		expect(getTab(library, tabId)!.revision.id).toBe(revision.id);
		expect(getDraft(library, tabId)).toBeNull();
		// Nothing left to save.
		const again = await saveRevision(tabId, { from: 'draft' });
		expect(again.status).toBe(409);
		expect(await again.json()).toEqual({ message: 'This tab has no draft to save.' });
	});

	it('refuses malformed requests', async () => {
		await put(tabId, edited(5));
		expect((await saveRevision(tabId, { from: 'upload' })).status).toBe(400);
		expect((await saveRevision(tabId, { from: 'draft', note: 5 })).status).toBe(400);
		expect((await saveRevision(tabId, { from: 'draft', extra: 1 })).status).toBe(400);
		expect((await saveRevision(tabId, { from: 'draft', note: 'x'.repeat(501) })).status).toBe(400);
		expect((await saveRevision(tabId, '{nope')).status).toBe(400);
		expect((await saveRevision(tabId, [])).status).toBe(400);
		expect((await saveRevision(tabId, { from: 'draft' }, 'text/plain')).status).toBe(415);
		expect((await saveRevision(999, { from: 'draft' })).status).toBe(404);
		expect((await saveRevision('abc', { from: 'draft' })).status).toBe(400);
		expect(getDraft(library, tabId)).not.toBeNull();
	});
});
