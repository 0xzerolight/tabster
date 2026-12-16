// Artists: the tabs grouped by their artist field, ignoring case. Tabs
// without an artist belong to none.

import type { Artist, LibraryItem } from '#lib/types.js';
import type { Library } from './library';
import { itemsByIds } from './tabs';

/** Every artist with their number of tabs, A-Z. */
export function listArtists(library: Library): Artist[] {
	return library.db
		.prepare(
			`SELECT artist AS name, count(*) AS tabCount FROM tabs WHERE artist != ''
			 GROUP BY artist COLLATE NOCASE ORDER BY artist COLLATE NOCASE`
		)
		.all() as Artist[];
}

/** An artist's tabs, A-Z by title; empty when there are none. */
export function artistTabs(library: Library, name: string): LibraryItem[] {
	const ids = library.db
		.prepare(
			`SELECT id FROM tabs WHERE artist = ? COLLATE NOCASE AND artist != ''
			 ORDER BY title COLLATE NOCASE, id`
		)
		.pluck()
		.all(name) as number[];
	return itemsByIds(library, ids);
}
