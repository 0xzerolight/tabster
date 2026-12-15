// What the player remembers: per-tab state and the global player preferences,
// stored as JSON documents (see #lib/player/state.ts for the fields).

import {
	DEFAULT_PREFERENCES,
	DEFAULT_TAB_STATE,
	PREFERENCE_RULES,
	readState,
	TAB_STATE_RULES,
	type PlayerPreferences,
	type TabState
} from '#lib/player/state.js';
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

const PLAYER = 'player';

/** The global player preferences (the defaults until something is saved). */
export function getPlayerPreferences(library: Library): PlayerPreferences {
	const json = library.db
		.prepare('SELECT value FROM preferences WHERE name = ?')
		.pluck()
		.get(PLAYER) as string | undefined;
	return readState(PREFERENCE_RULES, DEFAULT_PREFERENCES, parse(json));
}

/** Applies a validated patch and returns all the preferences. */
export function savePlayerPreferences(
	library: Library,
	patch: Partial<PlayerPreferences>
): PlayerPreferences {
	return library.db.transaction(() => {
		const preferences = { ...getPlayerPreferences(library), ...patch };
		library.db
			.prepare(
				`INSERT INTO preferences (name, value, updated_at) VALUES (?, ?, ?)
				 ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
			)
			.run(PLAYER, JSON.stringify(preferences), now());
		return preferences;
	})();
}
