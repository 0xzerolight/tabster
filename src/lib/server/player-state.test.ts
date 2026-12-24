import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '#lib/appearance.js';
import { DEFAULT_PREFERENCES, DEFAULT_TAB_STATE } from '#lib/player/state.js';
import { MIGRATIONS } from './db';
import type { Library } from './library';
import {
	getAppearance,
	getPlayerPreferences,
	getTabState,
	saveAppearance,
	savePlayerPreferences,
	saveTabState
} from './player-state';
import { deleteTab, importFile } from './tabs';
import { createTestLibrary, fixtureBytes, type Fixture, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;

beforeEach(() => {
	test = createTestLibrary();
	library = test.library;
});

afterEach(() => test.cleanup());

async function newTab(fixture: Fixture = 'ode-to-joy'): Promise<number> {
	const result = await importFile(library, fixtureBytes(fixture), `${fixture}.alphatex`);
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab.id;
}

describe('tab state', () => {
	it('is the defaults until something is saved', async () => {
		expect(getTabState(library, await newTab())).toEqual(DEFAULT_TAB_STATE);
	});

	it('merges saved changes and keeps them per tab', async () => {
		const first = await newTab();
		const second = await importFile(library, fixtureBytes('greensleeves'), 'g.alphatex');
		if (second.status !== 'imported') throw new Error(second.status);
		expect(saveTabState(library, first, { speed: 60 })).toEqual({
			...DEFAULT_TAB_STATE,
			speed: 60
		});
		expect(saveTabState(library, first, { track: 2, notation: 'score' })).toEqual({
			...DEFAULT_TAB_STATE,
			speed: 60,
			track: 2,
			notation: 'score'
		});
		expect(getTabState(library, first)).toMatchObject({ speed: 60, track: 2, notation: 'score' });
		expect(getTabState(library, second.tab.id)).toEqual(DEFAULT_TAB_STATE);
	});

	it('is null for a tab that does not exist', () => {
		expect(getTabState(library, 999)).toBeNull();
		expect(saveTabState(library, 999, { speed: 50 })).toBeNull();
		expect(library.db.prepare('SELECT count(*) FROM tab_states').pluck().get()).toBe(0);
	});

	it('goes with its tab', async () => {
		const id = await newTab();
		saveTabState(library, id, { pitch: 3 });
		deleteTab(library, id);
		expect(library.db.prepare('SELECT count(*) FROM tab_states').pluck().get()).toBe(0);
	});

	it('keeps "never chosen" apart from a chosen source, for states saved before the difference', async () => {
		const old = await newTab();
		const attached = await newTab('greensleeves');
		const chosen = await newTab('amazing-grace');
		const store = (id: number, state: object) =>
			library.db
				.prepare('UPDATE tab_states SET state = ? WHERE tab_id = ?')
				.run(JSON.stringify(state), id);
		for (const id of [old, attached, chosen]) saveTabState(library, id, { speed: 80 });
		// As the older version saved them: "synth" from the defaults, chosen or not.
		store(old, { track: 0, speed: 80, pitch: 0, notation: 'tab', source: 'synth' });
		store(attached, { track: 0, speed: 80, pitch: 0, notation: 'tab', source: 'audio:4' });
		library.db.exec(MIGRATIONS[9].sql);

		expect(getTabState(library, old)).toEqual({ ...DEFAULT_TAB_STATE, speed: 80 });
		expect(getTabState(library, old)).not.toHaveProperty('source');
		expect(getTabState(library, attached)).toMatchObject({ source: 'audio:4' });
		// From now on a source is saved only when it is chosen, the synth included.
		expect(getTabState(library, chosen)).not.toHaveProperty('source');
		expect(saveTabState(library, chosen, { source: 'synth' })).toMatchObject({ source: 'synth' });
		expect(saveTabState(library, chosen, { pitch: 1 })).toMatchObject({ source: 'synth' });
	});

	it('reads a stored document with a broken field as the defaults for that field', async () => {
		const id = await newTab();
		library.db
			.prepare("INSERT INTO tab_states (tab_id, state, updated_at) VALUES (?, ?, '')")
			.run(id, JSON.stringify({ speed: 999, pitch: 2 }));
		expect(getTabState(library, id)).toEqual({ ...DEFAULT_TAB_STATE, pitch: 2 });
	});
});

describe('player preferences', () => {
	it('are the defaults until something is saved', () => {
		expect(getPlayerPreferences(library)).toEqual(DEFAULT_PREFERENCES);
	});

	it('merge saved changes', () => {
		savePlayerPreferences(library, { metronome: true });
		expect(savePlayerPreferences(library, { zoom: 150, layout: 'horizontal' })).toEqual({
			...DEFAULT_PREFERENCES,
			metronome: true,
			zoom: 150,
			layout: 'horizontal'
		});
		expect(getPlayerPreferences(library)).toMatchObject({ metronome: true, zoom: 150 });
	});
});

describe('appearance', () => {
	it('is the system’s theme in blue until something is saved', () => {
		expect(getAppearance(library)).toEqual(DEFAULT_APPEARANCE);
	});

	it('merges saved changes', () => {
		saveAppearance(library, { theme: 'dark' });
		expect(saveAppearance(library, { accent: 'rust' })).toEqual({ theme: 'dark', accent: 'rust' });
		expect(getAppearance(library)).toEqual({ theme: 'dark', accent: 'rust' });
		// It is its own document: the player's preferences stay as they were.
		expect(getPlayerPreferences(library)).toEqual(DEFAULT_PREFERENCES);
	});
});
