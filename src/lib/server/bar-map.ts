// Where the bars of one stored file are in another, by what every track plays
// in them (compare.ts, as the revisions page compares them): a bar is the same
// bar under a new tempo or repeat mark. It takes seconds for a long song, so
// it runs in the worker thread (score-worker.ts); sync-remap.ts uses the map.

import { changedBars, scoreJson, type ScoreJson } from '#lib/editor/compare.js';
import type { Score } from './score';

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

/**
 * The map of {@link mapBars} between two scores. Each is read when its turn
 * comes and let go after: a long song's model takes hundreds of megabytes.
 */
export function barMapOf(readOlder: () => Score, readNewer: () => Score): number[] {
	const older = scoreJson(readOlder(), POSITIONAL);
	const newer = scoreJson(readNewer(), POSITIONAL);
	const tracks = Math.min(older.tracks.length, newer.tracks.length);
	return mapBars(barPrints(older, tracks), barPrints(newer, tracks));
}
