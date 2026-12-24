// The playlist endpoints, called directly with a Request on a temp library.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLibrary, type Library } from '#lib/server/library.js';
import { addToPlaylist, createPlaylist, playlistItems } from '#lib/server/playlists.js';
import { importFile } from '#lib/server/tabs.js';
import { createTestLibrary, variant, type TestLibrary } from '#lib/server/testing.js';
import type { Playlist, PlaylistDetail } from '#lib/types.js';
import * as collection from './playlists/+server';
import * as single from './playlists/[id]/+server';
import * as entries from './playlists/[id]/tabs/+server';
import * as entry from './playlists/[id]/tabs/[tabId]/+server';

let test: TestLibrary;
let library: Library;

beforeEach(() => {
	test = createTestLibrary();
	library = test.library;
	useLibrary(library);
});

afterEach(() => {
	useLibrary(null);
	test.cleanup();
});

type Handler = (event: never) => Response | Promise<Response>;

function call(
	handler: Handler,
	path: string,
	params: Record<string, string> = {},
	init: RequestInit = {}
): Promise<Response> {
	const request = new Request(`http://localhost${path}`, init);
	const event = { request, params, url: new URL(request.url) } as never;
	return Promise.resolve(handler(event));
}

const json = (method: string, body: unknown, type = 'application/json'): RequestInit => ({
	method,
	headers: { 'content-type': type },
	body: typeof body === 'string' ? body : JSON.stringify(body)
});

async function newTab(tag: string): Promise<number> {
	const result = await importFile(library, variant('greensleeves', tag), `${tag}.alphatex`);
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab.id;
}

describe('GET/POST /api/playlists', () => {
	it('creates with 201 and lists, with hasTab for ?tab=', async () => {
		const created = await call(
			collection.POST,
			'/api/playlists',
			{},
			json('POST', { name: 'Set' })
		);
		expect(created.status).toBe(201);
		const playlist = (await created.json()) as Playlist;
		expect(playlist).toMatchObject({ name: 'Set', tabCount: 0 });
		expect(created.headers.get('location')).toBe(`/api/playlists/${playlist.id}`);

		const tab = await newTab('A');
		addToPlaylist(library, playlist.id, tab);
		const listed = (await (
			await call(collection.GET, `/api/playlists?tab=${tab}`)
		).json()) as Playlist[];
		expect(listed).toEqual([expect.objectContaining({ id: playlist.id, hasTab: true })]);
		expect((await call(collection.GET, '/api/playlists?tab=x')).status).toBe(400);
		expect((await call(collection.GET, '/api/playlists')).status).toBe(200);
	});

	it('answers 400 and 415 for bad bodies', async () => {
		expect(
			(await call(collection.POST, '/api/playlists', {}, json('POST', { name: ' ' }))).status
		).toBe(400);
		expect((await call(collection.POST, '/api/playlists', {}, json('POST', '{'))).status).toBe(400);
		expect(
			(await call(collection.POST, '/api/playlists', {}, json('POST', 'name=x', 'text/plain')))
				.status
		).toBe(415);
	});
});

describe('GET/PATCH/DELETE /api/playlists/[id]', () => {
	it('reads, renames and deletes', async () => {
		const { id } = createPlaylist(library, 'Set');
		const tab = await newTab('A');
		addToPlaylist(library, id, tab);
		const params = { id: String(id) };
		const read = await call(single.GET, `/api/playlists/${id}`, params);
		expect(read.status).toBe(200);
		expect(((await read.json()) as PlaylistDetail).items.map((item) => item.id)).toEqual([tab]);

		const renamed = await call(
			single.PATCH,
			`/api/playlists/${id}`,
			params,
			json('PATCH', { name: 'Gig' })
		);
		expect(renamed.status).toBe(200);
		expect(await renamed.json()).toMatchObject({ id, name: 'Gig' });
		expect(
			(await call(single.PATCH, `/api/playlists/${id}`, params, json('PATCH', {}))).status
		).toBe(400);

		expect(
			(await call(single.DELETE, `/api/playlists/${id}`, params, { method: 'DELETE' })).status
		).toBe(204);
		expect(
			(await call(single.DELETE, `/api/playlists/${id}`, params, { method: 'DELETE' })).status
		).toBe(404);
	});

	it('answers 400 for a malformed id and 404 for an unknown one', async () => {
		expect((await call(single.GET, '/api/playlists/x', { id: 'x' })).status).toBe(400);
		expect((await call(single.GET, '/api/playlists/9999', { id: '9999' })).status).toBe(404);
		expect(
			(
				await call(
					single.PATCH,
					'/api/playlists/9999',
					{ id: '9999' },
					json('PATCH', { name: 'x' })
				)
			).status
		).toBe(404);
	});
});

describe('/api/playlists/[id]/tabs', () => {
	it('adds with 201, then 200 when already there; 404 for unknown playlist or tab', async () => {
		const { id } = createPlaylist(library, 'Set');
		const tab = await newTab('A');
		const params = { id: String(id) };
		const add = () =>
			call(entries.POST, `/api/playlists/${id}/tabs`, params, json('POST', { tabId: tab }));
		const first = await add();
		expect(first.status).toBe(201);
		expect(await first.json()).toMatchObject({ id, tabCount: 1 });
		expect((await add()).status).toBe(200);
		expect(
			(
				await call(
					entries.POST,
					'/api/playlists/9999/tabs',
					{ id: '9999' },
					json('POST', { tabId: tab })
				)
			).status
		).toBe(404);
		expect(
			(await call(entries.POST, `/api/playlists/${id}/tabs`, params, json('POST', { tabId: 9999 })))
				.status
		).toBe(404);
		expect(
			(await call(entries.POST, `/api/playlists/${id}/tabs`, params, json('POST', { tabId: 'a' })))
				.status
		).toBe(400);
	});

	it('moves and removes entries', async () => {
		const { id } = createPlaylist(library, 'Set');
		const [a, b] = [await newTab('A'), await newTab('B')];
		addToPlaylist(library, id, a);
		addToPlaylist(library, id, b);
		const params = { id: String(id), tabId: String(b) };
		const path = `/api/playlists/${id}/tabs/${b}`;

		const moved = await call(entry.PATCH, path, params, json('PATCH', { position: 1 }));
		expect(moved.status).toBe(200);
		expect(await moved.json()).toEqual({ tabIds: [b, a] });
		expect((await call(entry.PATCH, path, params, json('PATCH', { position: '1' }))).status).toBe(
			400
		);
		expect(
			(
				await call(
					entry.PATCH,
					`/api/playlists/${id}/tabs/9999`,
					{ id: String(id), tabId: '9999' },
					json('PATCH', { position: 1 })
				)
			).status
		).toBe(404);

		expect((await call(entry.DELETE, path, params, { method: 'DELETE' })).status).toBe(204);
		expect((await call(entry.DELETE, path, params, { method: 'DELETE' })).status).toBe(404);
		expect(
			(
				await call(
					entry.DELETE,
					'/api/playlists/x/tabs/1',
					{ id: 'x', tabId: '1' },
					{ method: 'DELETE' }
				)
			).status
		).toBe(400);
		expect(playlistItems(library, id).map((item) => item.id)).toEqual([a]);
	});
});
