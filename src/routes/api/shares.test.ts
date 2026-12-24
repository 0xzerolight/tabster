// The share link endpoints and the shared player's routes, called directly on
// a temp library.

import { isHttpError } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attachAudioFile, listAudio } from '#lib/server/audio.js';
import { useLibrary, type Library } from '#lib/server/library.js';
import { importFile } from '#lib/server/tabs.js';
import {
	clickTrack,
	createTestLibrary,
	fixtureBytes,
	type TestLibrary
} from '#lib/server/testing.js';
import type { Share } from '#lib/types.js';
import { load } from '../s/[token]/+page.server';
import { GET as sharedFile } from '../s/[token]/file/+server';
import * as share from './tabs/[id]/share/+server';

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
});

afterEach(() => {
	useLibrary(null);
	test.cleanup();
});

type Handler = (event: never) => Response | Promise<Response>;

function call(handler: Handler, path: string, params: Record<string, string>, init?: RequestInit) {
	const request = new Request(`http://localhost${path}`, init);
	return Promise.resolve(handler({ request, params, url: new URL(request.url) } as never));
}

const shareCall = (method: 'GET' | 'POST' | 'DELETE', id: number | string = tabId) =>
	call(share[method], `/api/tabs/${id}/share`, { id: String(id) }, { method });

/** What a handler or load throws, if anything. */
async function thrown(run: () => unknown): Promise<unknown> {
	try {
		await run();
	} catch (error) {
		return error;
	}
	return null;
}

describe('/api/tabs/[id]/share', () => {
	it('creates (201), repeats (200), reads, and revokes (204)', async () => {
		expect((await shareCall('GET')).status).toBe(404);
		const created = await shareCall('POST');
		expect(created.status).toBe(201);
		const body = (await created.json()) as Share;
		expect(body.token).toMatch(/^[\w-]{32}$/);
		const again = await shareCall('POST');
		expect(again.status).toBe(200);
		expect(await again.json()).toEqual(body);
		expect(await (await shareCall('GET')).json()).toEqual(body);
		expect((await shareCall('DELETE')).status).toBe(204);
		expect((await shareCall('DELETE')).status).toBe(404);
		expect((await shareCall('GET')).status).toBe(404);
	});

	it('answers 400 for a malformed id and 404 for an unknown tab', async () => {
		expect((await shareCall('POST', 'x')).status).toBe(400);
		expect((await shareCall('GET', 0)).status).toBe(400);
		expect((await shareCall('POST', 9999)).status).toBe(404);
	});
});

describe('/s/[token]', () => {
	it('loads the tab and its file while the link lives, and 404 once revoked', async () => {
		const { token } = (await (await shareCall('POST')).json()) as Share;
		const event = { params: { token } } as unknown as Parameters<typeof load>[0];
		expect(await load(event)).toMatchObject({ token, extension: 'alphatex', tab: { id: tabId } });

		const file = await call(sharedFile, `/s/${token}/file`, { token });
		expect(file.status).toBe(200);
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(fixtureBytes('ode-to-joy'));
		const etag = file.headers.get('etag')!;
		const cached = await call(
			sharedFile,
			`/s/${token}/file`,
			{ token },
			{
				headers: { 'if-none-match': etag }
			}
		);
		expect(cached.status).toBe(304);

		await shareCall('DELETE');
		expect(isHttpError(await thrown(() => load(event)), 404)).toBe(true);
		expect(
			isHttpError(await thrown(() => call(sharedFile, `/s/${token}/file`, { token })), 404)
		).toBe(true);
	});

	it('says what the attached audio is, not when it was added', async () => {
		attachAudioFile(library, tabId, clickTrack(1), { label: 'Clicks' });
		const [audio] = listAudio(library, tabId);
		const { token } = (await (await shareCall('POST')).json()) as Share;
		const event = { params: { token } } as unknown as Parameters<typeof load>[0];
		expect(await load(event)).toMatchObject({ audio: [{ ...audio, createdAt: '' }] });
	});

	it('answers 404 for an unknown token', async () => {
		const token = 'A'.repeat(32);
		const event = { params: { token } } as unknown as Parameters<typeof load>[0];
		expect(isHttpError(await thrown(() => load(event)), 404)).toBe(true);
		expect(
			isHttpError(await thrown(() => call(sharedFile, `/s/${token}/file`, { token })), 404)
		).toBe(true);
	});
});
