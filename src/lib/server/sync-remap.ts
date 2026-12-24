// Sync points name bars by their index, so they belong to one file. When
// another file becomes a tab's current revision (a saved draft, a restore, a
// deleted revision), each point follows its bar into the new file, by the map
// of bar-map.ts: a bar both files have keeps its points; bars changed
// between two such bars pair up by position; a bar that is gone takes its
// points with it. A point keeps its occurrence (which pass of a repeat it
// marks): one the new file never plays is ignored by the player, like any
// point playback never reaches.

import { readSync } from '#lib/player/sync.js';
import type { SyncPoint } from '#lib/types.js';
import type { FileFacts } from './file-facts';
import type { Library } from './library';

/** The points on the bars of the newer file; points of bars that are gone are left out. */
export function remapSync(points: readonly SyncPoint[], map: readonly number[]): SyncPoint[] {
	return points.flatMap((point) => {
		const bar = map[point.bar] ?? -1;
		return bar < 0 ? [] : [{ ...point, bar }];
	});
}

/**
 * Moves the sync points of a tab's audio from the bars of one stored file to
 * those of another: call it where the tab's current revision changes, inside
 * that transaction. Tabs without sync points cost nothing.
 */
export function followBars(
	library: Library,
	facts: FileFacts,
	tabId: number,
	olderHash: string,
	newerHash: string
): void {
	if (olderHash === newerHash) return;
	const rows = library.db
		.prepare("SELECT id, sync FROM audio_sources WHERE tab_id = ? AND sync != '[]'")
		.all(tabId) as { id: number; sync: string }[];
	if (rows.length === 0) return;
	const map = facts.barMap(olderHash, newerHash);
	const update = library.db.prepare('UPDATE audio_sources SET sync = ? WHERE id = ?');
	for (const row of rows) {
		update.run(JSON.stringify(remapSync(readSync(JSON.parse(row.sync)), map)), row.id);
	}
}
