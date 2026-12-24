// The history endpoint, called directly with a Request on a temp library.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLibrary, type Library } from '#lib/server/library.js';
import { importFile } from '#lib/server/tabs.js';
import { createTestLibrary, variant, type TestLibrary } from '#lib/server/testing.js';
import type { HistoryItem } from '#lib/types.js';
import { DELETE, GET, POST } from './history/+server';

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

function event<E>(request: Request): E {
	return { request, params: {}, url: new URL(request.url) } as unknown as E;
}

const HISTORY_URL = 'http://localhost/api/history';

async function newTab(tag: string): Promise<number> {
	const result = await importFile(library, variant('greensleeves', tag), `${tag}.alphatex`);
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab.id;
}

const post = (body: string, type = 'application/json') =>
	Promise.resolve(
		POST(
			event<Parameters<typeof POST>[0]>(
				new Request(HISTORY_URL, { method: 'POST', headers: { 'content-type': type }, body })
			)
		)
	);

const list = async () =>
	(await (
		await GET(event<Parameters<typeof GET>[0]>(new Request(HISTORY_URL)))
	).json()) as HistoryItem[];

describe('/api/history', () => {
	it('records opened tabs with 204 and lists them newest first', async () => {
		const a = await newTab('A');
		const b = await newTab('B');
		expect((await post(JSON.stringify({ tabId: a }))).status).toBe(204);
		expect((await post(JSON.stringify({ tabId: b }))).status).toBe(204);
		expect((await post(JSON.stringify({ tabId: a }))).status).toBe(204);
		expect((await list()).map((item) => item.id)).toEqual([a, b]);
	});

	it('answers 400, 404 and 415 for bad requests', async () => {
		expect((await post(JSON.stringify({ tabId: 'x' }))).status).toBe(400);
		expect((await post(JSON.stringify([1]))).status).toBe(400);
		expect((await post('{')).status).toBe(400);
		expect((await post(JSON.stringify({ tabId: 9999 }))).status).toBe(404);
		expect((await post('tabId=1', 'application/x-www-form-urlencoded')).status).toBe(415);
	});

	it('clears with 204', async () => {
		await post(JSON.stringify({ tabId: await newTab('A') }));
		const response = await DELETE(
			event<Parameters<typeof DELETE>[0]>(new Request(HISTORY_URL, { method: 'DELETE' }))
		);
		expect(response.status).toBe(204);
		expect(await list()).toEqual([]);
	});
});
