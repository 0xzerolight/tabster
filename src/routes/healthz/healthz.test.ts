import { afterEach, describe, expect, it } from 'vitest';
import { closeLibrary, useLibrary } from '#lib/server/library.js';
import { createTestLibrary, type TestLibrary } from '#lib/server/testing.js';
import { GET } from './+server';

const call = () => GET({} as Parameters<typeof GET>[0]) as Response;

describe('GET /healthz', () => {
	let test: TestLibrary | undefined;

	afterEach(() => {
		useLibrary(null);
		test?.cleanup();
		test = undefined;
	});

	it('answers ok when the database answers', async () => {
		test = createTestLibrary();
		useLibrary(test.library);
		const response = call();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: 'ok' });
	});

	it('answers 503 when no library is open', async () => {
		const response = call();
		expect(response.status).toBe(503);
		expect(await response.json()).toMatchObject({ status: 'error' });
	});

	it('answers 503 when the database is closed', async () => {
		test = createTestLibrary();
		closeLibrary(test.library);
		useLibrary(test.library);
		const response = call();
		expect(response.status).toBe(503);
		expect(await response.json()).toMatchObject({ status: 'error' });
	});
});
