// The artist pages' loads, on a temp library.

import { isHttpError } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLibrary } from '#lib/server/library.js';
import { importFile } from '#lib/server/tabs.js';
import { createTestLibrary, fixtureBytes, type TestLibrary } from '#lib/server/testing.js';
import { load as loadIndex } from './+page.server';
import { load as loadArtist } from './[name]/+page.server';

let test: TestLibrary;

beforeEach(() => {
	test = createTestLibrary();
	useLibrary(test.library);
	importFile(test.library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
});

afterEach(() => {
	useLibrary(null);
	test.cleanup();
});

const artist = (name: string) =>
	loadArtist({ params: { name }, depends: () => {} } as unknown as Parameters<
		typeof loadArtist
	>[0]);

describe('artist pages', () => {
	it('list the artists', async () => {
		const data = await loadIndex({} as Parameters<typeof loadIndex>[0]);
		expect(data).toEqual({ artists: [{ name: 'Ludwig van Beethoven', tabCount: 1 }] });
	});

	it('show an artist’s tabs under the spelling the tabs use', async () => {
		const data = await artist('ludwig VAN beethoven');
		expect(data).toMatchObject({ name: 'Ludwig van Beethoven', items: [{ title: 'Ode to Joy' }] });
	});

	it('answer 404 for an artist without tabs', async () => {
		const failure = await Promise.resolve()
			.then(() => artist('Nobody'))
			.catch((error: unknown) => error);
		expect(isHttpError(failure, 404)).toBe(true);
	});
});
