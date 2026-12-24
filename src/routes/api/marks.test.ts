// The favourite and learned endpoints and the difficulty field of PATCH
// /api/tabs/[id], called directly with a Request on a temp library.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLibrary, type Library } from '#lib/server/library.js';
import { getTab, importFile } from '#lib/server/tabs.js';
import { createTestLibrary, fixtureBytes, type TestLibrary } from '#lib/server/testing.js';
import { PATCH } from './tabs/[id]/+server';
import * as favourite from './tabs/[id]/favourite/+server';
import * as learned from './tabs/[id]/learned/+server';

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

function event<E>(request: Request, params: Record<string, string> = {}): E {
	return { request, params, url: new URL(request.url) } as unknown as E;
}

async function newTab(): Promise<number> {
	const result = await importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab.id;
}

const ENDPOINTS = { favourite, learned } as const;

function mark(name: keyof typeof ENDPOINTS, method: 'PUT' | 'DELETE', id: string | number) {
	const request = new Request(`http://localhost/api/tabs/${id}/${name}`, { method });
	const handler = ENDPOINTS[name][method];
	return Promise.resolve(
		handler(event<Parameters<typeof handler>[0]>(request, { id: String(id) }))
	);
}

describe.each(['favourite', 'learned'] as const)('PUT/DELETE /api/tabs/[id]/%s', (name) => {
	it('sets and clears the mark with 204, repeatably', async () => {
		const id = await newTab();
		expect((await mark(name, 'PUT', id)).status).toBe(204);
		expect((await mark(name, 'PUT', id)).status).toBe(204);
		expect(getTab(library, id)![name]).toBe(true);
		expect((await mark(name, 'DELETE', id)).status).toBe(204);
		expect((await mark(name, 'DELETE', id)).status).toBe(204);
		expect(getTab(library, id)![name]).toBe(false);
	});

	it('answers 400 for a malformed id and 404 for an unknown tab', async () => {
		expect((await mark(name, 'PUT', 'abc')).status).toBe(400);
		expect((await mark(name, 'DELETE', '0')).status).toBe(400);
		const missing = await mark(name, 'PUT', 9999);
		expect(missing.status).toBe(404);
		expect(await missing.json()).toEqual({ message: 'No tab with this id.' });
	});
});

describe('PATCH /api/tabs/[id] difficulty', () => {
	const patch = (id: number, body: unknown) =>
		Promise.resolve(
			PATCH(
				event<Parameters<typeof PATCH>[0]>(
					new Request(`http://localhost/api/tabs/${id}`, {
						method: 'PATCH',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify(body)
					}),
					{ id: String(id) }
				)
			)
		);

	it('sets and clears it', async () => {
		const id = await newTab();
		const set = await patch(id, { difficulty: 'advanced' });
		expect(set.status).toBe(200);
		expect(await set.json()).toMatchObject({ id, difficulty: 'advanced' });
		expect(await (await patch(id, { difficulty: null })).json()).toMatchObject({
			difficulty: null
		});
	});

	it('answers 400 for an unknown level', async () => {
		const response = await patch(await newTab(), { difficulty: 'expert' });
		expect(response.status).toBe(400);
	});
});
