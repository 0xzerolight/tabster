// The server's hooks, run as SvelteKit runs them, on a temp data directory.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeLibrary, getLibrary, useLibrary } from '#lib/server/library.js';
import { handle, init } from './hooks.server';
import { load } from './routes/+layout.server';

const env = vi.hoisted((): Record<string, string | undefined> => ({
	BODY_SIZE_LIMIT: undefined,
	ORIGIN: undefined,
	TABSTER_DATA_DIR: undefined,
	TABSTER_IMPORT_DIR: undefined
}));
vi.mock('$app/env/private', () => env);
/** Whether `vite dev` runs, which has no limit of its own, or the built server. */
const app = vi.hoisted(() => ({ dev: false }));
vi.mock('$app/env', () => app);

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'tabster-hooks-'));
	env.TABSTER_DATA_DIR = dir;
	env.BODY_SIZE_LIMIT = undefined;
	app.dev = false;
});

afterEach(() => {
	closeLibrary(getLibrary());
	useLibrary(null);
	rmSync(dir, { recursive: true, force: true });
});

describe('init', () => {
	it.each([
		['200M', 200 * 1024 * 1024],
		['10M', 10 * 1024 * 1024],
		// What the Node adapter lets through then.
		[undefined, 512 * 1024]
	])('takes files up to BODY_SIZE_LIMIT (%s) and tells the pages', async (limit, bytes) => {
		env.BODY_SIZE_LIMIT = limit;
		await init();
		expect(getLibrary().maxFileBytes).toBe(bytes);
		expect(load({} as never)).toMatchObject({ maxFileBytes: bytes });
	});

	it('takes files up to 50 MB under vite dev', async () => {
		app.dev = true;
		await init();
		expect(getLibrary().maxFileBytes).toBe(50 * 1024 * 1024);
	});
});

describe('handle', () => {
	/** The answer to a request SvelteKit would answer with `response`. */
	async function answer(headers: HeadersInit, method = 'GET', response = new Response('ok')) {
		const request = new Request('http://localhost/tab/1', { method, headers });
		return handle({
			event: { request, url: new URL(request.url) } as never,
			resolve: () => Promise.resolve(response)
		});
	}

	it('lets no other site show Tabster in a frame, whatever the answer', async () => {
		await init();
		const page = await answer({ host: 'localhost' });
		const missing = await answer({ host: 'localhost' }, 'GET', new Response(null, { status: 404 }));
		const wrongHost = await answer({ host: 'evil.example' });
		const crossSite = await answer(
			{ host: 'localhost', origin: 'http://evil.example', 'content-type': 'text/plain' },
			'POST'
		);
		expect([page, missing, wrongHost, crossSite].map((each) => each.status)).toEqual([
			200, 404, 403, 403
		]);
		for (const { headers } of [page, missing, wrongHost, crossSite]) {
			expect(headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
		}
	});
});
