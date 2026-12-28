// What the player remembers: per-tab state and the global player preferences,
// stored as JSON documents (see #lib/player/state.ts for the fields); and three
// more preferences documents: the tuner's settings (#lib/tuner/settings.ts),
// the app's appearance (#lib/appearance.ts) and the library's filters
// (#lib/query.ts).

import { APPEARANCE_RULES, DEFAULT_APPEARANCE, type Appearance } from '#lib/appearance.js';
import {
	DEFAULT_PREFERENCES,
	DEFAULT_TAB_STATE,
	PREFERENCE_RULES,
	readState,
	TAB_STATE_RULES,
	type PlayerPreferences,
	type Rules,
	type TabState
} from '#lib/player/state.js';
import { DEFAULT_SAVED_FILTERS, SAVED_FILTER_RULES, type SavedFilters } from '#lib/query.js';
import { DEFAULT_TUNER, TUNER_RULES, type TunerSettings } from '#lib/tuner/settings.js';
import type { Library } from './library';
import { now } from './revisions';

function parse(json: string | undefined): unknown {
	if (json === undefined) return undefined;
	try {
		return JSON.parse(json);
	} catch {
		return undefined;
	}
}

function tabExists(library: Library, tabId: number): boolean {
	return library.db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(tabId) !== undefined;
}

function readTabState(library: Library, tabId: number): TabState {
	const json = library.db
		.prepare('SELECT state FROM tab_states WHERE tab_id = ?')
		.pluck()
		.get(tabId) as string | undefined;
	return readState(TAB_STATE_RULES, DEFAULT_TAB_STATE, parse(json));
}

/** A tab's player state (the defaults until something is saved); null when the tab does not exist. */
export function getTabState(library: Library, tabId: number): TabState | null {
	return tabExists(library, tabId) ? readTabState(library, tabId) : null;
}

/** Applies a validated patch and returns the whole state; null when the tab does not exist. */
export function saveTabState(
	library: Library,
	tabId: number,
	patch: Partial<TabState>
): TabState | null {
	return library.db.transaction(() => {
		if (!tabExists(library, tabId)) return null;
		const state = { ...readTabState(library, tabId), ...patch };
		library.db
			.prepare(
				`INSERT INTO tab_states (tab_id, state, updated_at) VALUES (?, ?, ?)
				 ON CONFLICT (tab_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`
			)
			.run(tabId, JSON.stringify(state), now());
		return state;
	})();
}

/** A named preferences document: its stored fields over the defaults. */
function readPreferences<T extends object>(
	library: Library,
	name: string,
	rules: Rules<T>,
	defaults: T
): T {
	const json = library.db
		.prepare('SELECT value FROM preferences WHERE name = ?')
		.pluck()
		.get(name) as string | undefined;
	return readState(rules, defaults, parse(json));
}

/** Applies a validated patch to a named preferences document and returns all of it. */
function writePreferences<T extends object>(
	library: Library,
	name: string,
	rules: Rules<T>,
	defaults: T,
	patch: Partial<T>
): T {
	return library.db.transaction(() => {
		const preferences = { ...readPreferences(library, name, rules, defaults), ...patch };
		library.db
			.prepare(
				`INSERT INTO preferences (name, value, updated_at) VALUES (?, ?, ?)
				 ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
			)
			.run(name, JSON.stringify(preferences), now());
		return preferences;
	})();
}

const PLAYER = 'player';
const TUNER = 'tuner';
const APPEARANCE = 'appearance';
const LIBRARY = 'library';

/** The global player preferences (the defaults until something is saved). */
export function getPlayerPreferences(library: Library): PlayerPreferences {
	return readPreferences(library, PLAYER, PREFERENCE_RULES, DEFAULT_PREFERENCES);
}

/** Applies a validated patch and returns all the preferences. */
export function savePlayerPreferences(
	library: Library,
	patch: Partial<PlayerPreferences>
): PlayerPreferences {
	return writePreferences(library, PLAYER, PREFERENCE_RULES, DEFAULT_PREFERENCES, patch);
}

/** The tuner's settings (the defaults until something is saved). */
export function getTunerSettings(library: Library): TunerSettings {
	return readPreferences(library, TUNER, TUNER_RULES, DEFAULT_TUNER);
}

/** Applies a validated patch and returns all the tuner's settings. */
export function saveTunerSettings(library: Library, patch: Partial<TunerSettings>): TunerSettings {
	return writePreferences(library, TUNER, TUNER_RULES, DEFAULT_TUNER, patch);
}

/** The app's theme and highlight colour (the defaults until something is saved). */
export function getAppearance(library: Library): Appearance {
	return readPreferences(library, APPEARANCE, APPEARANCE_RULES, DEFAULT_APPEARANCE);
}

/** Applies a validated patch and returns the whole appearance. */
export function saveAppearance(library: Library, patch: Partial<Appearance>): Appearance {
	return writePreferences(library, APPEARANCE, APPEARANCE_RULES, DEFAULT_APPEARANCE, patch);
}

/** The filters the library opens with (none until some are saved). */
export function getSavedFilters(library: Library): SavedFilters {
	return readPreferences(library, LIBRARY, SAVED_FILTER_RULES, DEFAULT_SAVED_FILTERS);
}

/** Applies a validated patch and returns all the saved filters. */
export function saveFilters(library: Library, patch: Partial<SavedFilters>): SavedFilters {
	return writePreferences(library, LIBRARY, SAVED_FILTER_RULES, DEFAULT_SAVED_FILTERS, patch);
}
