import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, DEFAULT_TAB_STATE } from '#lib/player/state.js';
import type { Library } from './library';
import {
	getPlayerPreferences,
	getTabState,
	savePlayerPreferences,
	saveTabState
} from './player-state';
import { deleteTab, importFile } from './tabs';
import { createTestLibrary, fixtureBytes, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;

beforeEach(() => {
	test = createTestLibrary();
	library = test.library;
});

afterEach(() => test.cleanup());

function newTab(): number {
	const result = importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab.id;
}

describe('tab state', () => {
	it('is the defaults until something is saved', () => {
		expect(getTabState(library, newTab())).toEqual(DEFAULT_TAB_STATE);
	});

	it('merges saved changes and keeps them per tab', () => {
		const first = newTab();
		const second = importFile(library, fixtureBytes('greensleeves'), 'g.alphatex');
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

	it('goes with its tab', () => {
		const id = newTab();
		saveTabState(library, id, { pitch: 3 });
		deleteTab(library, id);
		expect(library.db.prepare('SELECT count(*) FROM tab_states').pluck().get()).toBe(0);
	});

	it('reads a stored document with a broken field as the defaults for that field', () => {
		const id = newTab();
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
