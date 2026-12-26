// The audio endpoints and the shared player's audio route, called directly on
// a temp library.

import { isHttpError } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { audioFile } from '#lib/server/audio.js';
import { useLibrary, type Library } from '#lib/server/library.js';
import { createShare, revokeShare } from '#lib/server/shares.js';
import { importFile } from '#lib/server/tabs.js';
import {
	clickTrack,
	createTestLibrary,
	fixtureBytes,
	type TestLibrary
} from '#lib/server/testing.js';
import type { AudioSource } from '#lib/types.js';
import { load as sharedLoad } from '../s/[token]/+page.server';
import { GET as sharedAudio } from '../s/[token]/audio/[audioId]/+server';
import * as list from './tabs/[id]/audio/+server';
import * as one from './tabs/[id]/audio/[audioId]/+server';
import { GET as file } from './tabs/[id]/audio/[audioId]/file/+server';

let test: TestLibrary;
let library: Library;
let tabId: number;

beforeEach(async () => {
	test = createTestLibrary();
	library = test.library;
	useLibrary(library);
	tabId = await imported('ode-to-joy');
});

afterEach(() => {
	useLibrary(null);
	test.cleanup();
});

async function imported(name: 'ode-to-joy' | 'greensleeves'): Promise<number> {
	const result = await importFile(library, fixtureBytes(name), `${name}.alphatex`);
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab.id;
}

type Handler = (event: never) => Response | Promise<Response>;

function call(handler: Handler, path: string, params: Record<string, string>, init?: RequestInit) {
	const request = new Request(`http://localhost${path}`, init);
	return Promise.resolve(handler({ request, params, url: new URL(request.url) } as never));
}

function upload(bytes: Uint8Array, label?: string, id: number | string = tabId) {
	const form = new FormData();
	form.append('file', new File([bytes as Uint8Array<ArrayBuffer>], 'Click track.wav'));
	if (label !== undefined) form.append('label', label);
	return call(
		list.POST,
		`/api/tabs/${id}/audio`,
		{ id: String(id) },
		{ method: 'POST', body: form }
	);
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
	method,
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify(body)
});

const youtube = (body: unknown) =>
	call(list.POST, `/api/tabs/${tabId}/audio`, { id: String(tabId) }, jsonInit('POST', body));

const params = (audioId: number | string, id: number | string = tabId) => ({
	id: String(id),
	audioId: String(audioId)
});
const patch = (audioId: number, body: unknown) =>
	call(one.PATCH, `/api/tabs/${tabId}/audio/${audioId}`, params(audioId), jsonInit('PATCH', body));
const remove = (audioId: number | string, id: number | string = tabId) =>
	call(one.DELETE, `/api/tabs/${id}/audio/${audioId}`, params(audioId, id), { method: 'DELETE' });
const fetchFile = (audioId: number | string, headers: Record<string, string> = {}) =>
	call(file, `/api/tabs/${tabId}/audio/${audioId}/file`, params(audioId), { headers });

describe('/api/tabs/[id]/audio', () => {
	it('attaches a file (201), lists it and serves it with ranges', async () => {
		const bytes = clickTrack(1);
		const created = await upload(bytes, 'Original');
		expect(created.status).toBe(201);
		const audio = (await created.json()) as AudioSource;
		expect(audio).toMatchObject({ tabId, kind: 'file', label: 'Original', mediaType: 'audio/wav' });

		const listed = await call(list.GET, `/api/tabs/${tabId}/audio`, { id: String(tabId) });
		expect(await listed.json()).toEqual([audio]);

		const whole = await fetchFile(audio.id);
		expect(whole.status).toBe(200);
		expect(whole.headers.get('content-type')).toBe('audio/wav');
		expect(new Uint8Array(await whole.arrayBuffer())).toEqual(bytes);
		const part = await fetchFile(audio.id, { range: 'bytes=44-1043' });
		expect(part.status).toBe(206);
		expect(part.headers.get('content-range')).toBe(`bytes 44-1043/${bytes.length}`);
		expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.subarray(44, 1044));
		expect((await fetchFile(audio.id, { range: `bytes=${bytes.length}-` })).status).toBe(416);
	});

	it('attaches a YouTube video from JSON', async () => {
		const created = await youtube({ youtube: 'https://youtu.be/dQw4w9WgXcQ', label: 'Live' });
		expect(created.status).toBe(201);
		const audio = (await created.json()) as AudioSource;
		expect(audio).toMatchObject({ kind: 'youtube', videoId: 'dQw4w9WgXcQ', label: 'Live' });
		expect((await fetchFile(audio.id)).status).toBe(404);
	});

	it('refuses what it cannot attach', async () => {
		expect((await upload(fixtureBytes('ode-to-joy'))).status).toBe(422);
		expect((await youtube({ youtube: 'https://example.com/' })).status).toBe(422);
		expect((await youtube({ link: 'x' })).status).toBe(400);
		expect((await youtube({ youtube: 'dQw4w9WgXcQ', label: 4 })).status).toBe(400);
		expect((await upload(clickTrack(1), undefined, 9999)).status).toBe(404);
		expect((await upload(clickTrack(1), undefined, 'x')).status).toBe(400);
		const text = await call(
			list.POST,
			`/api/tabs/${tabId}/audio`,
			{ id: String(tabId) },
			{
				method: 'POST',
				headers: { 'content-type': 'text/plain' },
				body: 'x'
			}
		);
		expect(text.status).toBe(415);
		const empty = new FormData();
		const none = await call(
			list.POST,
			`/api/tabs/${tabId}/audio`,
			{ id: String(tabId) },
			{
				method: 'POST',
				body: empty
			}
		);
		expect(none.status).toBe(400);
		expect((await call(list.GET, '/api/tabs/9999/audio', { id: '9999' })).status).toBe(404);
	});

	it('answers 413 for a file over the limit', async () => {
		test.cleanup();
		test = createTestLibrary({ maxFileBytes: 10_000 });
		library = test.library;
		useLibrary(library);
		tabId = await imported('ode-to-joy');
		expect((await upload(clickTrack(1))).status).toBe(413);
	});
});

describe('/api/tabs/[id]/audio/[audioId]', () => {
	it('renames, stores sync points, and removes (204)', async () => {
		const audio = (await (await upload(clickTrack(1))).json()) as AudioSource;
		const renamed = await patch(audio.id, { label: 'Backing track' });
		expect(renamed.status).toBe(200);
		expect(await renamed.json()).toMatchObject({ label: 'Backing track' });
		const sync = [{ bar: 0, occurrence: 0, time: 250 }];
		expect(await (await patch(audio.id, { sync })).json()).toMatchObject({ sync });
		const read = await call(one.GET, `/api/tabs/${tabId}/audio/${audio.id}`, params(audio.id));
		expect(await read.json()).toMatchObject({ label: 'Backing track', sync });

		const hash = audioFile(library, tabId, audio.id)!.hash;
		expect((await remove(audio.id)).status).toBe(204);
		expect((await remove(audio.id)).status).toBe(404);
		expect((await fetchFile(audio.id)).status).toBe(404);
		expect(
			library.db.prepare('SELECT 1 FROM audio_sources WHERE hash = ?').get(hash)
		).toBeUndefined();
	});

	it('answers 409 with the source when its sync points are no longer those sent as `from`', async () => {
		const audio = (await (await upload(clickTrack(1))).json()) as AudioSource;
		const sync = [{ bar: 0, occurrence: 0, time: 250 }];
		expect((await patch(audio.id, { sync, from: [] })).status).toBe(200);
		const refused = await patch(audio.id, { sync: [], from: [{ ...sync[0], time: 1 }] });
		expect(refused.status).toBe(409);
		expect(await refused.json()).toMatchObject({ id: audio.id, sync });
	});

	it('answers 400 for bad input and 404 for another tab’s source', async () => {
		const audio = (await (await upload(clickTrack(1))).json()) as AudioSource;
		expect((await patch(audio.id, { label: '' })).status).toBe(400);
		expect((await patch(audio.id, { sync: [{ bar: 0 }] })).status).toBe(400);
		const notJson = await call(one.PATCH, '/x', params(audio.id), { method: 'PATCH', body: '{}' });
		expect(notJson.status).toBe(415);
		expect((await patch(9999, { label: 'x' })).status).toBe(404);
		expect((await remove('x')).status).toBe(400);
		const other = await imported('greensleeves');
		expect((await remove(audio.id, other)).status).toBe(404);
	});
});

describe('/s/[token] audio', () => {
	/** What a handler or load throws, if anything. */
	async function thrown(run: () => unknown): Promise<unknown> {
		try {
			await run();
		} catch (error) {
			return error;
		}
		return null;
	}

	it('lists and serves the shared tab’s audio, nothing else, until revoked', async () => {
		const audio = (await (await upload(clickTrack(1))).json()) as AudioSource;
		const other = await imported('greensleeves');
		const foreign = (await (await upload(clickTrack(2), 'Other', other)).json()) as AudioSource;
		const { token } = createShare(library, tabId)!.share;

		const event = { params: { token } } as unknown as Parameters<typeof sharedLoad>[0];
		expect(await sharedLoad(event)).toMatchObject({ audio: [{ id: audio.id }] });
		const get = (audioId: number, headers: Record<string, string> = {}) =>
			call(
				sharedAudio,
				`/s/${token}/audio/${audioId}`,
				{ token, audioId: String(audioId) },
				{
					headers
				}
			);
		const part = await get(audio.id, { range: 'bytes=0-3' });
		expect(part.status).toBe(206);
		expect(new TextDecoder().decode(await part.arrayBuffer())).toBe('RIFF');

		const notFound = (error: unknown) => isHttpError(error) && error.status === 404;
		expect(notFound(await thrown(() => get(foreign.id)))).toBe(true);
		revokeShare(library, tabId);
		expect(notFound(await thrown(() => get(audio.id)))).toBe(true);
	});
});
