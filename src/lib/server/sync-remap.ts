// Sync points name bars by their index, so they belong to one file. When
// another file becomes a tab's current revision (a saved draft, a restore, a
// deleted revision), each point follows its bar into the new file: the two
// files' bars are aligned as the revisions page compares them (compare.ts),
// by what every track plays in them: a bar is the same bar under a new tempo
// or repeat mark. A bar both files have keeps its points; bars changed
// between two such bars pair up by position; a bar that is gone takes its
// points with it. A point keeps its occurrence (which pass of a repeat it
// marks): one the new file never plays is ignored by the player, like any
// point playback never reaches.

import { changedBars, scoreJson, type ScoreJson } from '#lib/editor/compare.js';
import { readSync } from '#lib/player/sync.js';
import type { SyncPoint } from '#lib/types.js';
import { readBlob } from './blobs';
import type { Library } from './library';
import { parseScore } from './score';

/**
 * What a Guitar Pro file writes on a track's first beat whichever bar is
 * first (the track's instrument), so not part of what that bar plays.
 */
const POSITIONAL = ['automations'];

/**
 * A fingerprint per bar of the whole score: what the tracks both files have
 * play in it, without the master bar's part (tempo, repeats, section).
 */
function barPrints(score: ScoreJson, tracks: number): string[] {
	return score.masterBars.map((master, bar) =>
		score.tracks
			.slice(0, tracks)
			.map((track) => track.bars[bar].slice(master.length + 1))
			.join('#')
	);
}

/**
 * Where each bar of the older list is in the newer one; -1 for a bar that is
 * gone. Bars the two lists share map onto each other in order; a run of
 * changed bars between them pairs up by position, as far as both sides go.
 */
export function mapBars(older: string[], newer: string[]): number[] {
	const changed = changedBars(older, newer);
	const gone = new Set(changed.older);
	const added = new Set(changed.newer);
	const map = new Array<number>(older.length).fill(-1);
	let from = 0;
	let to = 0;
	for (;;) {
		let fromEnd = from;
		while (fromEnd < older.length && gone.has(fromEnd)) fromEnd++;
		let toEnd = to;
		while (toEnd < newer.length && added.has(toEnd)) toEnd++;
		const pairs = Math.min(fromEnd - from, toEnd - to);
		for (let index = 0; index < pairs; index++) map[from + index] = to + index;
		// The bar after the run is one both have, or both lists are at their end.
		if (fromEnd >= older.length || toEnd >= newer.length) return map;
		map[fromEnd] = toEnd;
		from = fromEnd + 1;
		to = toEnd + 1;
	}
}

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
	tabId: number,
	olderHash: string,
	newerHash: string
): void {
	if (olderHash === newerHash) return;
	const rows = library.db
		.prepare("SELECT id, sync FROM audio_sources WHERE tab_id = ? AND sync != '[]'")
		.all(tabId) as { id: number; sync: string }[];
	if (rows.length === 0) return;
	const prints = (hash: string) =>
		scoreJson(parseScore(readBlob(library.blobDir, hash)).score, POSITIONAL);
	const older = prints(olderHash);
	const newer = prints(newerHash);
	const tracks = Math.min(older.tracks.length, newer.tracks.length);
	const map = mapBars(barPrints(older, tracks), barPrints(newer, tracks));
	const update = library.db.prepare('UPDATE audio_sources SET sync = ? WHERE id = ?');
	for (const row of rows) {
		const points = readSync(JSON.parse(row.sync));
		const moved = remapSync(points, map);
		update.run(JSON.stringify(moved), row.id);
	}
}
