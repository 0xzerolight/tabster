// History: the tabs whose player was opened, newest first, one entry per tab.
// Only the most recent HISTORY_LIMIT are kept.

import type { HistoryItem } from '#lib/types.js';
import type { Library } from './library';
import { now } from './revisions';
import { itemsByIds } from './tabs';

export const HISTORY_LIMIT = 100;

/**
 * Records that the tab was opened now: it moves to the top of the history.
 * The oldest entries beyond the limit go. False when the tab does not exist.
 */
export function recordOpened(library: Library, tabId: number): boolean {
	const { db } = library;
	return db.transaction(() => {
		if (!db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(tabId)) return false;
		db.prepare(
			`INSERT INTO history (tab_id, seq, opened_at)
			 VALUES (@tabId, (SELECT coalesce(max(seq), 0) + 1 FROM history), @now)
			 ON CONFLICT (tab_id) DO UPDATE SET seq = excluded.seq, opened_at = excluded.opened_at`
		).run({ tabId, now: now() });
		db.prepare(
			`DELETE FROM history WHERE seq <= (SELECT seq FROM history ORDER BY seq DESC LIMIT 1 OFFSET ?)`
		).run(HISTORY_LIMIT);
		return true;
	})();
}

/** The history, most recently opened first. */
export function listHistory(library: Library): HistoryItem[] {
	const rows = library.db
		.prepare('SELECT tab_id, opened_at FROM history ORDER BY seq DESC')
		.all() as { tab_id: number; opened_at: string }[];
	const openedAt = new Map(rows.map((row) => [row.tab_id, row.opened_at]));
	return itemsByIds(
		library,
		rows.map((row) => row.tab_id)
	).map((item) => ({ ...item, openedAt: openedAt.get(item.id)! }));
}

/** Forgets every entry. */
export function clearHistory(library: Library): void {
	library.db.prepare('DELETE FROM history').run();
}
