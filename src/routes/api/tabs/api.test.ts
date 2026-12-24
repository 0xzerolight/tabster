// The /api/tabs handlers, called directly with a Request on a temp library.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLibrary, type Library } from '#lib/server/library.js';
import { importFile } from '#lib/server/tabs.js';
import {
	createTestLibrary,
	fixtureBytes,
	fixtureGp7,
	type TestLibrary
} from '#lib/server/testing.js';
import type { Tab, UploadResult } from '#lib/types.js';
import { POST } from './+server';
import { DELETE, GET, PATCH } from './[id]/+server';
import { GET as GET_FILE } from './[id]/file/+server';

type Event = Parameters<typeof POST>[0];

let test: TestLibrary;
let library: Library;

beforeEach(() => {
	test = createTestLibrary({ maxFileBytes: 64 * 1024 });
	library = test.library;
	useLibrary(library);
});

afterEach(() => {
	useLibrary(null);
	test.cleanup();
});

/** A RequestEvent with what the handlers read; the type comes from the handler it is passed to. */
function event<E = Event>(request: Request, params: Record<string, string> = {}): E {
	return { request, params, url: new URL(request.url) } as unknown as E;
}

function upload(bytes: Uint8Array<ArrayBuffer> | null, name = 'tab.alphatex'): Promise<Response> {
	const form = new FormData();
	if (bytes) form.append('file', new File([bytes], name));
	const request = new Request('http://localhost/api/tabs', { method: 'POST', body: form });
	return Promise.resolve(POST(event(request)));
}

async function existing(): Promise<Tab> {
	const result = await importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab;
}

function tabRequest<E = Parameters<typeof GET>[0]>(
	id: string | number,
	init?: RequestInit,
	path = ''
): E {
	return event<E>(new Request(`http://localhost/api/tabs/${id}${path}`, init), { id: String(id) });
}

describe('POST /api/tabs', () => {
	it('answers 201 with the new tab', async () => {
		const response = await upload(fixtureBytes('ode-to-joy'));
		expect(response.status).toBe(201);
		const body = (await response.json()) as UploadResult;
		expect(body).toEqual({
			status: 'imported',
			id: expect.any(Number) as unknown,
			title: 'Ode to Joy',
			artist: 'Ludwig van Beethoven'
		});
		expect(response.headers.get('location')).toBe(`/api/tabs/${(body as { id: number }).id}`);
	});

	it('imports a Guitar Pro file and names a tab without a title from its filename', async () => {
		expect((await upload(fixtureGp7('scarborough-fair'), 'x.gp')).status).toBe(201);
		const response = await upload(fixtureBytes('greensleeves'), 'Traditional - Greensleeves.tex');
		expect(await response.json()).toMatchObject({ title: 'Greensleeves', artist: 'Traditional' });
	});

	it('answers 409 with the existing tab for a duplicate', async () => {
		const first = (await (await upload(fixtureBytes('ode-to-joy'))).json()) as { id: number };
		const response = await upload(fixtureBytes('ode-to-joy'), 'again.alphatex');
		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({
			status: 'duplicate',
			id: first.id,
			title: 'Ode to Joy',
			artist: 'Ludwig van Beethoven',
			reason: 'Already in the library as “Ode to Joy” by Ludwig van Beethoven.'
		});
	});

	it('answers 422 with the reason for a file alphaTab cannot read', async () => {
		for (const bytes of [new Uint8Array(0), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2])]) {
			const response = await upload(bytes, 'junk.gp5');
			expect(response.status).toBe(422);
			expect(await response.json()).toEqual({
				status: 'rejected',
				reason: expect.any(String) as unknown
			});
		}
	});

	it('answers 413 for a file over the limit', async () => {
		const response = await upload(new Uint8Array(64 * 1024 + 1), 'big.gp5');
		expect(response.status).toBe(413);
		expect(await response.json()).toEqual({
			status: 'rejected',
			reason: 'The file is larger than 0.1 MB.'
		});
	});

	it('answers 400 without exactly one file and 415 for another content type', async () => {
		expect((await upload(null)).status).toBe(400);
		const two = new FormData();
		two.append('file', new File([fixtureBytes('ode-to-joy')], 'a.alphatex'));
		two.append('file', new File([fixtureBytes('greensleeves')], 'b.alphatex'));
		const request = new Request('http://localhost/api/tabs', { method: 'POST', body: two });
		expect((await POST(event(request))).status).toBe(400);
		const text = new FormData();
		text.append('file', 'not a file');
		const textRequest = new Request('http://localhost/api/tabs', { method: 'POST', body: text });
		expect((await POST(event(textRequest))).status).toBe(400);
		const plain = new Request('http://localhost/api/tabs', {
			method: 'POST',
			headers: { 'content-type': 'text/plain' },
			body: 'tab'
		});
		expect((await POST(event(plain))).status).toBe(415);
	});
});

describe('POST /api/tabs with JSON: a new blank tab', () => {
	const create = (body: unknown) =>
		Promise.resolve(
			POST(
				event(
					new Request('http://localhost/api/tabs', {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: typeof body === 'string' ? body : JSON.stringify(body)
					})
				)
			)
		);
	const track = { instrument: 33, tuning: [28, 33, 38, 43], capo: 2 };

	it('creates the tab with its first revision and answers 201 with it', async () => {
		const response = await create({
			title: ' My  song ',
			artist: 'Me',
			track,
			tempo: 96,
			timeSignature: { numerator: 3, denominator: 4 }
		});
		expect(response.status).toBe(201);
		const tab = (await response.json()) as Tab;
		expect(response.headers.get('location')).toBe(`/api/tabs/${tab.id}`);
		expect(tab).toMatchObject({
			title: 'My song',
			artist: 'Me',
			revisionCount: 1,
			revision: { number: 1, source: 'edit', note: 'New tab', format: 'gp', tempo: 96, barCount: 4 }
		});
		expect(tab.tracks).toEqual([
			{
				position: 0,
				name: 'Electric Bass (finger)',
				instrument: 33,
				isPercussion: false,
				stringCount: 4,
				tuning: ['E1', 'A1', 'D2', 'G2'],
				tuningName: 'E Standard',
				capo: 2
			}
		]);
		const file = await GET_FILE(tabRequest<Parameters<typeof GET_FILE>[0]>(tab.id, {}, '/file'));
		expect(file.status).toBe(200);
	});

	it('answers 400 for a missing title, a bad track, tempo or time signature', async () => {
		const good = { title: 'Song', track };
		expect((await create('{')).status).toBe(400);
		expect((await create({ ...good, title: '  ' })).status).toBe(400);
		expect((await create({ ...good, track: { ...track, tuning: [40, 45] } })).status).toBe(400);
		expect((await create({ ...good, track: { ...track, instrument: 128 } })).status).toBe(400);
		expect((await create({ ...good, track: { ...track, capo: 30 } })).status).toBe(400);
		expect((await create({ ...good, tempo: 5 })).status).toBe(400);
		expect(
			(await create({ ...good, timeSignature: { numerator: 4, denominator: 3 } })).status
		).toBe(400);
		expect((await create({ ...good, extra: 1 })).status).toBe(400);
		expect(
			((await (await create({ ...good, tempo: 5 })).json()) as { message: string }).message
		).toMatch(/tempo/);
		expect((await create(good)).status).toBe(201);
	});
});

describe('GET /api/tabs/[id]', () => {
	it('answers the tab as JSON', async () => {
		const tab = await existing();
		const response = await GET(tabRequest(tab.id));
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(tab);
	});

	it('answers 404 for an unknown id and 400 for a malformed one', async () => {
		expect((await GET(tabRequest(9999))).status).toBe(404);
		for (const id of ['abc', '0', '-1', '1.5', '01', '99999999999999999999']) {
			const response = await GET(tabRequest(id));
			expect(response.status, id).toBe(400);
			expect(await response.json()).toEqual({ message: expect.any(String) as unknown });
		}
	});
});

describe('PATCH /api/tabs/[id]', () => {
	const patch = (id: string | number, body: string, type = 'application/json') =>
		PATCH(tabRequest(id, { method: 'PATCH', headers: { 'content-type': type }, body }));

	it('changes title, artist and album', async () => {
		const tab = await existing();
		const response = await patch(tab.id, JSON.stringify({ title: 'Hymn', album: 'Ninth' }));
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			id: tab.id,
			title: 'Hymn',
			artist: 'Ludwig van Beethoven',
			album: 'Ninth'
		});
	});

	it('answers 400 for a bad body, 415 for non-JSON and 404 for an unknown tab', async () => {
		const tab = await existing();
		for (const body of ['{', '[]', '{}', '{"title":""}', '{"title":1}', '{"tempo":"x"}']) {
			expect((await patch(tab.id, body)).status, body).toBe(400);
		}
		expect((await patch(tab.id, 'title=x', 'application/x-www-form-urlencoded')).status).toBe(415);
		expect((await patch(9999, '{"title":"x"}')).status).toBe(404);
		expect((await patch('x', '{"title":"x"}')).status).toBe(400);
	});
});

describe('DELETE /api/tabs/[id]', () => {
	it('answers 204, then 404', async () => {
		const tab = await existing();
		const response = await DELETE(tabRequest(tab.id, { method: 'DELETE' }));
		expect(response.status).toBe(204);
		expect((await GET(tabRequest(tab.id))).status).toBe(404);
		expect((await DELETE(tabRequest(tab.id, { method: 'DELETE' }))).status).toBe(404);
		expect((await DELETE(tabRequest('nope', { method: 'DELETE' }))).status).toBe(400);
	});
});

describe('GET /api/tabs/[id]/file', () => {
	it('answers the current file with type, ETag and filename', async () => {
		const tab = await existing();
		const response = await GET_FILE(tabRequest(tab.id, {}, '/file'));
		expect(response.status).toBe(200);
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(fixtureBytes('ode-to-joy'));
		expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
		expect(response.headers.get('etag')).toBe(`"${tab.revision.hash}"`);
		expect(response.headers.get('content-disposition')).toBe(
			`attachment; filename="Ludwig van Beethoven - Ode to Joy.alphatex"; filename*=UTF-8''Ludwig%20van%20Beethoven%20-%20Ode%20to%20Joy.alphatex`
		);
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
	});

	it('answers 304 when the ETag still matches', async () => {
		const tab = await existing();
		const etag = `"${tab.revision.hash}"`;
		const response = await GET_FILE(
			tabRequest(tab.id, { headers: { 'if-none-match': `"other", ${etag}` } }, '/file')
		);
		expect(response.status).toBe(304);
		expect(response.headers.get('etag')).toBe(etag);
	});

	it('serves Guitar Pro files as such and answers 404 and 400', async () => {
		const result = await importFile(library, fixtureGp7('greensleeves'), 'Greensleeves.gp');
		if (result.status !== 'imported') throw new Error(result.status);
		const response = await GET_FILE(tabRequest(result.tab.id, {}, '/file'));
		expect(response.headers.get('content-type')).toBe('application/x-guitar-pro');
		expect(response.headers.get('content-disposition')).toContain('filename="Greensleeves.gp"');
		expect((await GET_FILE(tabRequest(9999, {}, '/file'))).status).toBe(404);
		expect((await GET_FILE(tabRequest('x', {}, '/file'))).status).toBe(400);
	});
});
