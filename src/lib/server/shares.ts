// Share links: `/s/<token>` opens a read-only player for one tab. The token is
// 24 random bytes (192 bits) in base64url, so it cannot be guessed; a tab has
// at most one live token.

import { randomBytes } from 'node:crypto';
import type { AudioSource, Share, Tab } from '#lib/types.js';
import { listAudio } from './audio';
import type { Library } from './library';
import { now } from './revisions';
import { getTab } from './tabs';

/** What a token looks like; anything else is not looked up. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

interface ShareRow {
	token: string;
	created_at: string;
}

const toShare = (row: ShareRow): Share => ({ token: row.token, createdAt: row.created_at });

/** The tab's live share link, if it has one. */
export function getShare(library: Library, tabId: number): Share | null {
	const row = library.db
		.prepare('SELECT token, created_at FROM shares WHERE tab_id = ?')
		.get(tabId) as ShareRow | undefined;
	return row ? toShare(row) : null;
}

/**
 * The tab's share link, made now unless it has one already (`created` says
 * which). Null when the tab does not exist.
 */
export function createShare(
	library: Library,
	tabId: number
): { share: Share; created: boolean } | null {
	return library.db.transaction(() => {
		const existing = getShare(library, tabId);
		if (existing) return { share: existing, created: false };
		if (!library.db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(tabId)) return null;
		const row = library.db
			.prepare(
				'INSERT INTO shares (token, tab_id, created_at) VALUES (?, ?, ?) RETURNING token, created_at'
			)
			.get(randomBytes(24).toString('base64url'), tabId, now()) as ShareRow;
		return { share: toShare(row), created: true };
	})();
}

/** Revokes the tab's link: its token stops working. False when it had none. */
export function revokeShare(library: Library, tabId: number): boolean {
	return library.db.prepare('DELETE FROM shares WHERE tab_id = ?').run(tabId).changes > 0;
}

/**
 * The tab a live token opens; null for an unknown, revoked or malformed token.
 * Whoever has the link reads all of it, so it holds only what the player
 * shows: the owner's note, marks and dates are left blank.
 */
export function sharedTab(library: Library, token: string): Tab | null {
	if (!TOKEN_PATTERN.test(token)) return null;
	const tabId = library.db
		.prepare('SELECT tab_id FROM shares WHERE token = ?')
		.pluck()
		.get(token) as number | undefined;
	const tab = tabId === undefined ? null : getTab(library, tabId);
	if (!tab) return null;
	const { revision } = tab;
	return {
		id: tab.id,
		title: tab.title,
		artist: tab.artist,
		album: tab.album,
		tracks: tab.tracks,
		revision: {
			id: revision.id,
			tabId: revision.tabId,
			number: revision.number,
			hash: revision.hash,
			size: revision.size,
			format: revision.format,
			tempo: revision.tempo,
			barCount: revision.barCount,
			source: 'upload',
			note: '',
			createdAt: ''
		},
		revisionCount: 1,
		lastRevisionNumber: revision.number,
		createdAt: '',
		updatedAt: '',
		difficulty: null,
		favourite: false,
		learned: false
	};
}

/** The attached audio of a shared tab, likewise only what the player uses. */
export function sharedAudio(library: Library, tabId: number): AudioSource[] {
	return listAudio(library, tabId).map((audio) => ({
		id: audio.id,
		tabId: audio.tabId,
		kind: audio.kind,
		label: audio.label,
		mediaType: audio.mediaType,
		size: audio.size,
		videoId: audio.videoId,
		sync: audio.sync,
		createdAt: ''
	}));
}
