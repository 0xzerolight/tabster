// Comparing two revisions of a score: which bars of a track changed. Each bar
// becomes a fingerprint (its master bar and the track's bars in every staff,
// as alphaTab serialises them, minus ids and absolute positions), and the two
// fingerprint lists are aligned by their longest common subsequence: a bar in
// neither the common prefix, the common suffix nor that subsequence changed.
// An inserted bar shows as changed in the newer revision only, a deleted one
// in the older only, and the bars after them line up again.
//
// Formats fill the model differently (an alphaTex upload and the editor's
// Guitar Pro 7 save of it differ in fields nobody changed), so each score is
// first written as Guitar Pro 7 and read back, as the editor's saves are; that
// round trip gives the same model twice in a row. The note groups are corrected
// as for a save: a file and its first save do not differ by them.

import * as alphaTab from '@coderline/alphatab';
import { correctBeaming } from '#lib/player/beaming.js';
import { withPlayedSyncPoints } from '#lib/player/gp7.js';
import type { Score } from './model';

type Json = Map<string, unknown>;

/** Keys that differ between equal bars: object ids and positions in the whole song. */
const IGNORED = new Set(['id', 'start']);

/**
 * A stable string of a serialised alphaTab object, keys sorted, the ignored
 * keys left out, and the ids of linked notes too: one more note renumbers all
 * those after it. That a note is hammered on, tied or slid stays in it.
 */
function print(value: unknown, ignored: ReadonlySet<string>): string {
	if (value instanceof Map) {
		const entries = [...(value as Json).entries()]
			.filter(([key]) => !ignored.has(key) && !key.endsWith('noteid'))
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return `{${entries.map(([key, item]) => `${key}:${print(item, ignored)}`).join(',')}}`;
	}
	if (Array.isArray(value)) return `[${value.map((item) => print(item, ignored)).join(',')}]`;
	if (value === undefined) return 'u';
	// The points of a bend come out of a file a hair off what went in.
	if (typeof value === 'number') return String(Math.round(value * 1e6) / 1e6);
	return JSON.stringify(value) ?? 'u';
}

const asArray = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : []);
const asMap = (value: unknown) =>
	value instanceof Map ? (value as Json) : new Map<string, unknown>();

/** A score's serialised form, from which tracks and bars are fingerprinted. */
export interface ScoreJson {
	masterBars: string[];
	tracks: { name: string; settings: string; bars: string[] }[];
}

/**
 * The score's fingerprints, read from its Guitar Pro 7 round trip. `without`
 * names more keys to leave out, for a caller that compares less.
 */
export function scoreJson(score: Score, without: readonly string[] = []): ScoreJson {
	const ignored = new Set([...IGNORED, ...without]);
	const stringify = (value: unknown) => print(value, ignored);
	correctBeaming(score);
	const bytes = withPlayedSyncPoints(score, () =>
		new alphaTab.exporter.Gp7Exporter().export(score, null)
	);
	const normal = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes);
	const json = asMap(alphaTab.model.JsonConverter.scoreToJsObject(normal));
	const masterBars = asArray(json.get('masterbars')).map(stringify);
	const tracks = asArray(json.get('tracks')).map((value, index) => {
		const track = asMap(value);
		const staves = asArray(track.get('staves')).map(asMap);
		const playback = asMap(track.get('playbackinfo'));
		const settings = stringify([
			track.get('name'),
			playback.get('program'),
			...staves.map((staff) => [
				staff.get('capo'),
				staff.get('stringtuning'),
				staff.get('ispercussion')
			])
		]);
		const bars = masterBars.map(
			(master, bar) =>
				`${master}|${staves.map((staff) => stringify(asArray(staff.get('bars'))[bar])).join('|')}`
		);
		return { name: score.tracks[index]?.name ?? '', settings, bars };
	});
	return { masterBars, tracks };
}

/** The bars (0-based) that changed between two lists of bar fingerprints. */
export function changedBars(
	older: string[],
	newer: string[]
): { older: number[]; newer: number[] } {
	let start = 0;
	while (start < older.length && start < newer.length && older[start] === newer[start]) start++;
	let olderEnd = older.length;
	let newerEnd = newer.length;
	while (olderEnd > start && newerEnd > start && older[olderEnd - 1] === newer[newerEnd - 1]) {
		olderEnd--;
		newerEnd--;
	}
	const a = older.slice(start, olderEnd);
	const b = newer.slice(start, newerEnd);
	// lengths[i * (m + 1) + j]: the longest common subsequence of a[i..] and b[j..].
	const n = a.length;
	const m = b.length;
	const lengths = new Uint32Array((n + 1) * (m + 1));
	const at = (i: number, j: number) => i * (m + 1) + j;
	for (let i = n - 1; i >= 0; i--) {
		for (let j = m - 1; j >= 0; j--) {
			lengths[at(i, j)] =
				a[i] === b[j]
					? lengths[at(i + 1, j + 1)] + 1
					: Math.max(lengths[at(i + 1, j)], lengths[at(i, j + 1)]);
		}
	}
	const keptA = new Set<number>();
	const keptB = new Set<number>();
	for (let i = 0, j = 0; i < n && j < m;) {
		if (a[i] === b[j]) {
			keptA.add(i++);
			keptB.add(j++);
		} else if (lengths[at(i + 1, j)] >= lengths[at(i, j + 1)]) i++;
		else j++;
	}
	const changed = (count: number, kept: Set<number>) =>
		Array.from({ length: count }, (_, index) => index)
			.filter((index) => !kept.has(index))
			.map((index) => index + start);
	return { older: changed(n, keptA), newer: changed(m, keptB) };
}

/** What changed in one track between two revisions. */
export interface TrackChanges {
	/** The track's index in the older revision; null when it has no such track. */
	olderTrack: number | null;
	/** The same for the newer revision. */
	newerTrack: number | null;
	name: string;
	/** Changed bars of the older revision's track, 0-based; empty when it has no such track. */
	older: number[];
	newer: number[];
	/** Name, instrument, tuning or capo differ, or the track is only in one revision. */
	settings: boolean;
}

/**
 * The older track each newer one is compared with, null for none. Tracks come
 * and go between revisions, so an index alone does not say which is which: the
 * unchanged tracks are paired first, then those of the same settings, then of
 * the same name, and only the rest by index.
 */
function pairTracks(older: ScoreJson['tracks'], newer: ScoreJson['tracks']): (number | null)[] {
	const keys: ((track: ScoreJson['tracks'][number], index: number) => string | number)[] = [
		(track) => [track.settings, ...track.bars].join('|'),
		(track) => track.settings,
		(track) => track.name,
		(_, index) => index
	];
	const pairs: (number | null)[] = newer.map(() => null);
	for (const key of keys) {
		const olderKeys = older.map(key);
		newer.map(key).forEach((wanted, index) => {
			if (pairs[index] !== null) return;
			const match = olderKeys.findIndex((each, at) => each === wanted && !pairs.includes(at));
			if (match >= 0) pairs[index] = match;
		});
	}
	return pairs;
}

/**
 * The changes of every track: the newer revision's in their order, then those
 * only the older one has. A track only one revision has changed throughout.
 */
export function compareScores(older: ScoreJson, newer: ScoreJson): TrackChanges[] {
	const pairs = pairTracks(older.tracks, newer.tracks);
	const compare = (olderTrack: number | null, newerTrack: number | null): TrackChanges => {
		const before = olderTrack === null ? undefined : older.tracks[olderTrack];
		const after = newerTrack === null ? undefined : newer.tracks[newerTrack];
		const bars = changedBars(before?.bars ?? [], after?.bars ?? []);
		return {
			olderTrack,
			newerTrack,
			name: after?.name ?? before?.name ?? '',
			older: bars.older,
			newer: bars.newer,
			settings: before?.settings !== after?.settings
		};
	};
	const gone = older.tracks.map((_, index) => index).filter((index) => !pairs.includes(index));
	return [
		...pairs.map((olderTrack, newerTrack) => compare(olderTrack, newerTrack)),
		...gone.map((olderTrack) => compare(olderTrack, null))
	];
}

/** "2, 5–7, 9" from 0-based bar indices, numbered from 1. */
export function barList(bars: number[]): string {
	const ranges: string[] = [];
	for (let index = 0; index < bars.length;) {
		let end = index;
		while (end + 1 < bars.length && bars[end + 1] === bars[end] + 1) end++;
		ranges.push(end === index ? `${bars[index] + 1}` : `${bars[index] + 1}–${bars[end] + 1}`);
		index = end + 1;
	}
	return ranges.join(', ');
}
