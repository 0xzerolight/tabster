import { describe, expect, it, vi } from 'vitest';

// adapter-node builds event.url from ORIGIN when it is set, so only the Host
// header says which name the browser asked for.
vi.mock('$app/env/private', () => ({
	ORIGIN: 'https://tabs.example.com',
	TABSTER_DATA_DIR: './unused',
	TABSTER_IMPORT_DIR: undefined
}));
vi.mock('#lib/server/library.js', () => ({ initLibrary: () => {} }));

const { handle } = await import('./hooks.server');

async function answer(
	host: string,
	method = 'GET',
	headers: Record<string, string> = {}
): Promise<number> {
	const url = new URL('https://tabs.example.com/api/tabs/1');
	const request = new Request(url, { method, headers: { host, ...headers } });
	const resolve = () => Promise.resolve(new Response('ok'));
	// The hook reads only these two fields of the event.
	const response = await handle({ event: { request, url } as never, resolve });
	return response.status;
}

describe('handle', () => {
	it('refuses a rebinding host even though ORIGIN set the URL', async () => {
		expect(await answer('attacker.example:3000')).toBe(403);
		expect(await answer('attacker.example:3000', 'DELETE')).toBe(403);
	});

	it("answers ORIGIN's name and local addresses", async () => {
		expect(await answer('tabs.example.com')).toBe(200);
		expect(await answer('127.0.0.1:3000')).toBe(200);
	});

	it('takes deletes and uploads from a local address while ORIGIN names another', async () => {
		const origin = 'http://192.168.1.10:3000';
		const form = { origin, 'content-type': 'multipart/form-data; boundary=x' };
		expect(await answer('192.168.1.10:3000', 'DELETE', { origin })).toBe(200);
		expect(await answer('192.168.1.10:3000', 'POST', form)).toBe(200);
		expect(await answer('tabs.example.com', 'DELETE', { origin: 'https://tabs.example.com' })).toBe(
			200
		);
	});

	it('refuses a delete sent by a page on another site', async () => {
		const origin = 'https://evil.example';
		expect(await answer('192.168.1.10:3000', 'DELETE', { origin })).toBe(403);
		expect(await answer('tabs.example.com', 'DELETE', { origin })).toBe(403);
	});
});
