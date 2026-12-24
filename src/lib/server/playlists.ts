// Playlists: named, ordered lists of tabs, each tab at most once per list.

import type { LibraryItem, Playlist, PlaylistPosition } from '#lib/types.js';
import { nextId } from './db';
import type { Library } from './library';
import { now } from './revisions';
import { itemsByIds } from './tabs';

export const PLAYLIST_NAME_MAX_LENGTH = 200;

interface PlaylistRow {
	id: number;
	name: string;
	created_at: string;
	updated_at: string;
	tab_count: number;
	has_tab?: 0 | 1;
}

/** Playlists with their tab counts, and any extra columns. */
const selectPlaylists = (extra = '') => `SELECT p.id, p.name, p.created_at, p.updated_at,
	(SELECT count(*) FROM playlist_tabs e WHERE e.playlist_id = p.id) AS tab_count${extra}
	FROM playlists p`;

function toPlaylist(row: PlaylistRow): Playlist {
	return {
		id: row.id,
		name: row.name,
		tabCount: row.tab_count,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		...(row.has_tab === undefined ? {} : { hasTab: row.has_tab === 1 })
	};
}

/** Checks a body `{ name }`: a string, not blank once trimmed, not too long. */
export function validatePlaylistName(body: unknown): { name: string } | { error: string } {
	const value =
		typeof body === 'object' && body !== null && !Array.isArray(body)
			? (body as Record<string, unknown>).name
			: undefined;
	if (typeof value !== 'string') return { error: 'Send { "name": "<the playlist name>" }.' };
	const name = value.replace(/\s+/g, ' ').trim();
	if (name === '') return { error: 'The name cannot be empty.' };
	if (name.length > PLAYLIST_NAME_MAX_LENGTH) {
		return { error: `The name is longer than ${PLAYLIST_NAME_MAX_LENGTH} characters.` };
	}
	return { name };
}

export function createPlaylist(library: Library, name: string): Playlist {
	const createdAt = now();
	const { id } = library.db
		.prepare(
			`INSERT INTO playlists (id, name, created_at, updated_at)
			 VALUES (${nextId('playlists')}, ?, ?, ?) RETURNING id`
		)
		.get(name, createdAt, createdAt) as { id: number };
	return getPlaylist(library, id)!;
}

export function getPlaylist(library: Library, id: number): Playlist | null {
	const row = library.db.prepare(`${selectPlaylists()} WHERE p.id = ?`).get(id) as
		PlaylistRow | undefined;
	return row ? toPlaylist(row) : null;
}

/** Every playlist, by name; with a tab id, each says whether that tab is in it. */
export function listPlaylists(library: Library, tabId?: number): Playlist[] {
	const hasTab =
		tabId === undefined
			? ''
			: `, EXISTS (SELECT 1 FROM playlist_tabs e WHERE e.playlist_id = p.id AND e.tab_id = @tabId) AS has_tab`;
	const rows = library.db
		.prepare(`${selectPlaylists(hasTab)} ORDER BY plain_text(p.name), p.id`)
		.all(tabId === undefined ? {} : { tabId }) as PlaylistRow[];
	return rows.map(toPlaylist);
}

const touch = (library: Library, id: number) =>
	library.db.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(now(), id);

/** Renames a playlist; null when it does not exist. */
export function renamePlaylist(library: Library, id: number, name: string): Playlist | null {
	const { changes } = library.db
		.prepare('UPDATE playlists SET name = ?, updated_at = ? WHERE id = ?')
		.run(name, now(), id);
	return changes ? getPlaylist(library, id) : null;
}

/** Deletes a playlist (never its tabs); false when it does not exist. */
export function deletePlaylist(library: Library, id: number): boolean {
	return library.db.prepare('DELETE FROM playlists WHERE id = ?').run(id).changes > 0;
}

/** The tab ids of a playlist, in order. */
function tabIds(library: Library, id: number): number[] {
	return library.db
		.prepare('SELECT tab_id FROM playlist_tabs WHERE playlist_id = ? ORDER BY position, added_at')
		.pluck()
		.all(id) as number[];
}

/** A playlist's tabs in order, as library rows. */
export function playlistItems(library: Library, id: number): LibraryItem[] {
	return itemsByIds(library, tabIds(library, id));
}

export type AddResult = 'added' | 'present' | 'no-playlist' | 'no-tab';

/** Appends a tab to a playlist; a tab already in it stays where it is. */
export function addToPlaylist(library: Library, playlistId: number, tabId: number): AddResult {
	const { db } = library;
	return db.transaction((): AddResult => {
		if (!getPlaylist(library, playlistId)) return 'no-playlist';
		if (!db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(tabId)) return 'no-tab';
		const { changes } = db
			.prepare(
				`INSERT INTO playlist_tabs (playlist_id, tab_id, position, added_at)
				 VALUES (@playlistId, @tabId,
				         (SELECT coalesce(max(position), -1) + 1 FROM playlist_tabs WHERE playlist_id = @playlistId),
				         @now)
				 ON CONFLICT DO NOTHING`
			)
			.run({ playlistId, tabId, now: now() });
		if (!changes) return 'present';
		touch(library, playlistId);
		return 'added';
	})();
}

/** Takes a tab out of a playlist; false when it was not in it. */
export function removeFromPlaylist(library: Library, playlistId: number, tabId: number): boolean {
	const { changes } = library.db
		.prepare('DELETE FROM playlist_tabs WHERE playlist_id = ? AND tab_id = ?')
		.run(playlistId, tabId);
	if (changes) touch(library, playlistId);
	return changes > 0;
}

/**
 * Moves a tab to a 1-based position in its playlist (clamped to the list) and
 * returns the new order of tab ids; null when the tab is not in the playlist.
 */
export function moveInPlaylist(
	library: Library,
	playlistId: number,
	tabId: number,
	position: number
): number[] | null {
	const { db } = library;
	return db.transaction(() => {
		const order = tabIds(library, playlistId);
		const from = order.indexOf(tabId);
		if (from === -1) return null;
		order.splice(from, 1);
		const to = Math.min(Math.max(Math.trunc(position) - 1, 0), order.length);
		order.splice(to, 0, tabId);
		const update = db.prepare(
			'UPDATE playlist_tabs SET position = ? WHERE playlist_id = ? AND tab_id = ?'
		);
		order.forEach((id, index) => update.run(index, playlistId, id));
		touch(library, playlistId);
		return order;
	})();
}

/** Where a tab is in a playlist and its neighbours; null when it is not in it. */
export function playlistPosition(
	library: Library,
	playlistId: number,
	tabId: number
): PlaylistPosition | null {
	const playlist = getPlaylist(library, playlistId);
	if (!playlist) return null;
	const order = tabIds(library, playlistId);
	const index = order.indexOf(tabId);
	if (index === -1) return null;
	const neighbour = (id: number | undefined) => {
		if (id === undefined) return null;
		const title = library.db
			.prepare('SELECT title FROM tabs WHERE id = ?')
			.pluck()
			.get(id) as string;
		return { id, title };
	};
	return {
		playlist: { id: playlist.id, name: playlist.name },
		position: index + 1,
		count: order.length,
		previous: neighbour(order[index - 1]),
		next: neighbour(order[index + 1])
	};
}
