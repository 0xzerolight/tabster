// The player state endpoints, called directly with a Request on a temp library.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '#lib/appearance.js';
import { DEFAULT_PREFERENCES, DEFAULT_TAB_STATE } from '#lib/player/state.js';
import { DEFAULT_SAVED_FILTERS } from '#lib/query.js';
import { useLibrary, type Library } from '#lib/server/library.js';
import { importFile } from '#lib/server/tabs.js';
import { createTestLibrary, fixtureBytes, type TestLibrary } from '#lib/server/testing.js';
import { DEFAULT_TUNER } from '#lib/tuner/settings.js';
import * as appearance from './preferences/appearance/+server';
import * as filters from './preferences/library/+server';
import * as preferences from './preferences/player/+server';
import * as tuner from './preferences/tuner/+server';
import * as state from './tabs/[id]/state/+server';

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

const patch = (body: unknown, type = 'application/json'): RequestInit => ({
	method: 'PATCH',
	headers: { 'content-type': type },
	body: typeof body === 'string' ? body : JSON.stringify(body)
});

function tabState(id: string | number, init?: RequestInit) {
	const request = new Request(`http://localhost/api/tabs/${id}/state`, init);
	const params = { id: String(id) };
	return Promise.resolve(
		init?.method === 'PATCH'
			? state.PATCH(event<Parameters<typeof state.PATCH>[0]>(request, params))
			: state.GET(event<Parameters<typeof state.GET>[0]>(request, params))
	);
}

function playerPreferences(init?: RequestInit) {
	const request = new Request('http://localhost/api/preferences/player', init);
	return Promise.resolve(
		init?.method === 'PATCH'
			? preferences.PATCH(event<Parameters<typeof preferences.PATCH>[0]>(request))
			: preferences.GET(event<Parameters<typeof preferences.GET>[0]>(request))
	);
}

function appearanceSettings(init?: RequestInit) {
	const request = new Request('http://localhost/api/preferences/appearance', init);
	return Promise.resolve(
		init?.method === 'PATCH'
			? appearance.PATCH(event<Parameters<typeof appearance.PATCH>[0]>(request))
			: appearance.GET(event<Parameters<typeof appearance.GET>[0]>(request))
	);
}

function tunerSettings(init?: RequestInit) {
	const request = new Request('http://localhost/api/preferences/tuner', init);
	return Promise.resolve(
		init?.method === 'PATCH'
			? tuner.PATCH(event<Parameters<typeof tuner.PATCH>[0]>(request))
			: tuner.GET(event<Parameters<typeof tuner.GET>[0]>(request))
	);
}

function savedFilters(init?: RequestInit) {
	const request = new Request('http://localhost/api/preferences/library', init);
	return Promise.resolve(
		init?.method === 'PATCH'
			? filters.PATCH(event<Parameters<typeof filters.PATCH>[0]>(request))
			: filters.GET(event<Parameters<typeof filters.GET>[0]>(request))
	);
}

async function newTab(): Promise<number> {
	const result = await importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab.id;
}

describe('GET/PATCH /api/tabs/[id]/state', () => {
	it('answers the defaults, then the saved state', async () => {
		const id = await newTab();
		const before = await tabState(id);
		expect(before.status).toBe(200);
		expect(await before.json()).toEqual(DEFAULT_TAB_STATE);

		const saved = await tabState(id, patch({ speed: 70, track: 1 }));
		expect(saved.status).toBe(200);
		expect(await saved.json()).toEqual({ ...DEFAULT_TAB_STATE, speed: 70, track: 1 });
		expect(await (await tabState(id)).json()).toEqual({
			...DEFAULT_TAB_STATE,
			speed: 70,
			track: 1
		});
	});

	it('refuses invalid changes with the reason', async () => {
		const id = await newTab();
		const response = await tabState(id, patch({ speed: 10 }));
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			message: 'speed must be a whole number from 15 to 200.'
		});
		expect((await tabState(id, patch('{nope'))).status).toBe(400);
		expect((await tabState(id, patch({ speed: 50 }, 'text/plain'))).status).toBe(415);
	});

	it('answers 404 for an unknown tab and 400 for a bad id', async () => {
		expect((await tabState(999)).status).toBe(404);
		expect((await tabState(999, patch({ speed: 50 }))).status).toBe(404);
		expect((await tabState('abc')).status).toBe(400);
		expect((await tabState('abc', patch({ speed: 50 }))).status).toBe(400);
	});
});

describe('GET/PATCH /api/preferences/player', () => {
	it('answers the defaults, then the saved preferences', async () => {
		expect(await (await playerPreferences()).json()).toEqual(DEFAULT_PREFERENCES);
		const saved = await playerPreferences(patch({ countIn: true, masterVolume: 40 }));
		expect(saved.status).toBe(200);
		expect(await saved.json()).toEqual({ ...DEFAULT_PREFERENCES, countIn: true, masterVolume: 40 });
		expect(await (await playerPreferences()).json()).toMatchObject({ countIn: true });
	});

	it('refuses invalid changes with the reason', async () => {
		const response = await playerPreferences(patch({ layout: 'grid' }));
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			message: 'layout must be one of "page", "horizontal".'
		});
		expect((await playerPreferences(patch({ zoom: 100 }, 'text/plain'))).status).toBe(415);
		expect((await playerPreferences(patch('not json'))).status).toBe(400);
	});
});

describe('GET/PATCH /api/preferences/tuner', () => {
	it('answers the defaults, then the saved settings, apart from the player’s', async () => {
		expect(await (await tunerSettings()).json()).toEqual(DEFAULT_TUNER);
		expect(DEFAULT_TUNER).toEqual({
			reference: 440,
			mode: 'strings',
			tuning: [40, 45, 50, 55, 59, 64]
		});
		const saved = await tunerSettings(patch({ reference: 432, tuning: [26, 33, 38, 43] }));
		expect(saved.status).toBe(200);
		expect(await saved.json()).toEqual({
			reference: 432,
			mode: 'strings',
			tuning: [26, 33, 38, 43]
		});
		expect(await (await tunerSettings(patch({ mode: 'chromatic' }))).json()).toMatchObject({
			reference: 432,
			mode: 'chromatic'
		});
		expect(await (await playerPreferences()).json()).toEqual(DEFAULT_PREFERENCES);
	});

	it('refuses invalid changes with the reason', async () => {
		const low = await tunerSettings(patch({ reference: 400 }));
		expect(low.status).toBe(400);
		expect(await low.json()).toEqual({
			message: 'reference must be a whole number from 415 to 466.'
		});
		for (const tuning of [[], [40, 200], 'E A D', Array.from({ length: 11 }, () => 40)]) {
			expect((await tunerSettings(patch({ tuning }))).status, JSON.stringify(tuning)).toBe(400);
		}
		expect((await tunerSettings(patch({ mode: 'bass' }))).status).toBe(400);
		expect((await tunerSettings(patch({ reference: 440 }, 'text/plain'))).status).toBe(415);
	});
});

describe('GET/PATCH /api/preferences/appearance', () => {
	it('answers the defaults, then what was saved', async () => {
		expect(await (await appearanceSettings()).json()).toEqual(DEFAULT_APPEARANCE);
		const saved = await appearanceSettings(patch({ theme: 'dark' }));
		expect(saved.status).toBe(200);
		expect(await saved.json()).toEqual({ theme: 'dark', accent: 'blue' });
		await appearanceSettings(patch({ accent: 'green' }));
		expect(await (await appearanceSettings()).json()).toEqual({ theme: 'dark', accent: 'green' });
	});

	it('refuses an unknown theme, colour or field, and a body that is not JSON', async () => {
		for (const body of [{ theme: 'sepia' }, { accent: 'amber' }, { paper: 'dark' }, 'nope']) {
			const response = await appearanceSettings(patch(body));
			expect(response.status).toBe(400);
			expect(await response.json()).toHaveProperty('message');
		}
		expect((await appearanceSettings(patch('{}', 'text/plain'))).status).toBe(415);
		expect(await (await appearanceSettings()).json()).toEqual(DEFAULT_APPEARANCE);
	});
});

describe('GET/PATCH /api/preferences/library', () => {
	it('answers no filters, then what was saved, one filter apart from another', async () => {
		expect(await (await savedFilters()).json()).toEqual(DEFAULT_SAVED_FILTERS);
		await savedFilters(patch({ learned: 'no' }));
		const saved = await savedFilters(patch({ instrument: 'bass', favourites: true }));
		expect(saved.status).toBe(200);
		expect(await saved.json()).toEqual({
			...DEFAULT_SAVED_FILTERS,
			learned: 'no',
			instrument: 'bass',
			favourites: true
		});
		await savedFilters(patch(DEFAULT_SAVED_FILTERS));
		expect(await (await savedFilters()).json()).toEqual(DEFAULT_SAVED_FILTERS);
	});

	it('refuses an unknown value or field, and a body that is not JSON', async () => {
		for (const body of [
			{ learned: 'maybe' },
			{ instrument: 'kazoo' },
			{ tuning: 'x'.repeat(61) },
			{ difficulty: 'hard' },
			{ favourites: 'yes' },
			{ artist: 'Traditional' },
			'nope'
		]) {
			expect((await savedFilters(patch(body))).status, JSON.stringify(body)).toBe(400);
		}
		expect((await savedFilters(patch('{}', 'text/plain'))).status).toBe(415);
	});
});
