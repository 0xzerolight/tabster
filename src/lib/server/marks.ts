// Favourite and learned: on/off marks on a tab, stored as the time they were
// set (NULL when off) in `tabs.favourited_at` and `tabs.learned_at`.

import type { RequestHandler } from '@sveltejs/kit';
import type { Mark } from '#lib/marks.js';
import type { LibraryItem } from '#lib/types.js';
import { apiError, parseId } from './http';
import { getLibrary, type Library } from './library';
import { now } from './revisions';
import { itemsByIds } from './tabs';

const COLUMNS: Record<Mark, string> = {
	favourite: 'favourited_at',
	learned: 'learned_at'
};

/**
 * Sets or clears a mark. Setting one already set keeps its original time, so
 * lists ordered by it do not reshuffle. False when the tab does not exist.
 */
export function setMark(library: Library, tabId: number, mark: Mark, on: boolean): boolean {
	const column = COLUMNS[mark];
	const value = on ? `coalesce(${column}, @now)` : 'NULL';
	const { changes } = library.db
		.prepare(`UPDATE tabs SET ${column} = ${value} WHERE id = @id`)
		.run({ id: tabId, ...(on ? { now: now() } : {}) });
	return changes > 0;
}

/**
 * `PUT` sets the mark, `DELETE` clears it; both answer 204, and are safe to
 * repeat. 400 for a malformed id, 404 for an unknown tab.
 */
export function markHandlers(mark: Mark): { PUT: RequestHandler; DELETE: RequestHandler } {
	const handler =
		(on: boolean): RequestHandler =>
		({ params }) => {
			const id = parseId(params.id);
			if (id === null) return apiError(400, 'The tab id must be a positive whole number.');
			return setMark(getLibrary(), id, mark, on)
				? new Response(null, { status: 204 })
				: apiError(404, 'No tab with this id.');
		};
	return { PUT: handler(true), DELETE: handler(false) };
}

/** The tabs with the mark, most recently marked first. */
export function listMarked(library: Library, mark: Mark): LibraryItem[] {
	const column = COLUMNS[mark];
	const ids = library.db
		.prepare(`SELECT id FROM tabs WHERE ${column} IS NOT NULL ORDER BY ${column} DESC, id DESC`)
		.pluck()
		.all() as number[];
	return itemsByIds(library, ids);
}
