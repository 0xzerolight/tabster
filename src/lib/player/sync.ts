// Sync points: where bars start in an attached audio, so the cursor follows
// it. Shared by the server (validation, storage) and the player (the maths
// below). A point names a bar by its masterbar index and its occurrence (the
// nth time playback reaches it, repeats counted) and gives the time in the
// audio, in whole milliseconds. Between two points alphaTab stretches the
// tab's own timing linearly; after the last it goes on at the last stretch's
// pace (the tab's tempo with one point). Without a point for bar 1 it starts
// at 0:00.

import type { SyncPoint } from '#lib/types.js';

export const MAX_SYNC_POINTS = 5000;
export const MAX_SYNC_BAR = 99_999;
export const MAX_SYNC_OCCURRENCE = 999;
/** 24 hours: no recording is longer. */
export const MAX_SYNC_TIME = 24 * 60 * 60 * 1000;

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const wholeIn = (value: unknown, max: number): value is number =>
	Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;

const byTime = (a: SyncPoint, b: SyncPoint) =>
	a.time - b.time || a.bar - b.bar || a.occurrence - b.occurrence;

/** The key naming a point's bar: "bar:occurrence". */
export const syncKey = (point: Pick<SyncPoint, 'bar' | 'occurrence'>) =>
	`${point.bar}:${point.occurrence}`;

/**
 * Checks a list of sync points as the API takes it: at most MAX_SYNC_POINTS
 * objects `{ bar, occurrence, time }` of whole numbers in range, one per bar
 * and occurrence. Returns them in time order, or the problem.
 */
export function checkSync(value: unknown): { sync: SyncPoint[] } | { error: string } {
	if (!Array.isArray(value)) return { error: 'sync must be a list of sync points.' };
	if (value.length > MAX_SYNC_POINTS) {
		return { error: `sync can have at most ${MAX_SYNC_POINTS} points.` };
	}
	const seen = new Set<string>();
	const sync: SyncPoint[] = [];
	for (const [index, item] of value.entries()) {
		const where = `sync point ${index + 1}`;
		if (!isObject(item)) return { error: `${where} must be an object.` };
		const unknown = Object.keys(item).find((key) => !['bar', 'occurrence', 'time'].includes(key));
		if (unknown) return { error: `${where} has an unknown field "${unknown}".` };
		const { bar, occurrence, time } = item;
		if (!wholeIn(bar, MAX_SYNC_BAR)) {
			return { error: `${where}: bar must be a whole number from 0 to ${MAX_SYNC_BAR}.` };
		}
		if (!wholeIn(occurrence, MAX_SYNC_OCCURRENCE)) {
			return {
				error: `${where}: occurrence must be a whole number from 0 to ${MAX_SYNC_OCCURRENCE}.`
			};
		}
		if (!wholeIn(time, MAX_SYNC_TIME)) {
			return { error: `${where}: time must be whole milliseconds from 0 to ${MAX_SYNC_TIME}.` };
		}
		const point = { bar, occurrence, time };
		const key = syncKey(point);
		if (seen.has(key))
			return { error: `${where} repeats bar ${bar + 1} (occurrence ${occurrence}).` };
		seen.add(key);
		sync.push(point);
	}
	return { sync: sync.sort(byTime) };
}

/** A stored list read back: its valid points in time order; never throws. */
export function readSync(stored: unknown): SyncPoint[] {
	if (!Array.isArray(stored)) return [];
	const points = stored.filter(
		(item): item is SyncPoint =>
			isObject(item) &&
			wholeIn(item.bar, MAX_SYNC_BAR) &&
			wholeIn(item.occurrence, MAX_SYNC_OCCURRENCE) &&
			wholeIn(item.time, MAX_SYNC_TIME)
	);
	const seen = new Set<string>();
	return points
		.filter((point) => !seen.has(syncKey(point)) && seen.add(syncKey(point)))
		.map(({ bar, occurrence, time }) => ({ bar, occurrence, time }))
		.sort(byTime);
}

/** One bar as playback reaches it: its masterbar index, which time (from 0), and its ticks. */
export interface PlayedBar {
	bar: number;
	occurrence: number;
	start: number;
	end: number;
}

/**
 * The bars in the order playback reaches them, repeats included, with each
 * bar's occurrence counted: from alphaTab's tick lookups (`tickCache.masterBars`).
 */
export function playedBars(
	lookups: readonly { bar: number; start: number; end: number }[]
): PlayedBar[] {
	const counts = new Map<number, number>();
	return lookups.map(({ bar, start, end }) => {
		const occurrence = counts.get(bar) ?? 0;
		counts.set(bar, occurrence + 1);
		return { bar, occurrence, start, end };
	});
}

/** Where a point's bar is in the played order; -1 when playback never reaches it. */
export function playIndex(
	played: readonly PlayedBar[],
	point: Pick<SyncPoint, 'bar' | 'occurrence'>
) {
	return played.findIndex(
		(entry) => entry.bar === point.bar && entry.occurrence === point.occurrence
	);
}

/**
 * The barline nearest a tick: the start of the bar under it, or of the next
 * bar once the tick is past the middle. "This bar starts now" marks that one,
 * so a cursor a little early or late still names the bar being heard.
 */
export function nearestBarStart(played: readonly PlayedBar[], tick: number): PlayedBar | null {
	if (played.length === 0) return null;
	const index = played.findIndex((entry) => tick < entry.end);
	if (index < 0) return played[played.length - 1];
	const entry = played[index];
	const past = tick - entry.start > (entry.end - entry.start) / 2;
	return past && index + 1 < played.length ? played[index + 1] : entry;
}

/** The points in played order (time order for points in order), unreached ones last. */
export function inPlayOrder(points: readonly SyncPoint[], played: readonly PlayedBar[]) {
	const order = (point: SyncPoint) => {
		const index = playIndex(played, point);
		return index < 0 ? Number.MAX_SAFE_INTEGER : index;
	};
	return [...points].sort((a, b) => order(a) - order(b) || byTime(a, b));
}

/**
 * Sets the time of a bar's point, adding it if needed. Points that would be
 * out of order with it (an earlier bar at the same time or later, a later bar
 * at the same time or earlier) are dropped: the newest mark wins. Points of
 * bars that playback never reaches are kept as they are.
 */
export function placePoint(
	points: readonly SyncPoint[],
	point: SyncPoint,
	played: readonly PlayedBar[]
): SyncPoint[] {
	const at = playIndex(played, point);
	if (at < 0) return [...points];
	const time = Math.max(0, Math.round(point.time));
	const kept = points.filter((other) => {
		if (syncKey(other) === syncKey(point)) return false;
		const index = playIndex(played, other);
		if (index < 0) return true;
		return index < at ? other.time < time : other.time > time;
	});
	return inPlayOrder([...kept, { bar: point.bar, occurrence: point.occurrence, time }], played);
}

/**
 * Moves a point to a new time, kept at least 1 ms after the point before it
 * and before the point after it (in played order), and not below 0.
 */
export function movePoint(
	points: readonly SyncPoint[],
	key: string,
	time: number,
	played: readonly PlayedBar[]
): SyncPoint[] {
	const ordered = inPlayOrder(points, played);
	const index = ordered.findIndex((point) => syncKey(point) === key);
	if (index < 0) return ordered;
	const reached = playIndex(played, ordered[index]) >= 0;
	const before = reached ? ordered[index - 1] : undefined;
	const after = reached ? ordered[index + 1] : undefined;
	const low = before ? before.time + 1 : 0;
	const afterReached = after && playIndex(played, after) >= 0;
	const high = afterReached ? after.time - 1 : MAX_SYNC_TIME;
	const clamped = Math.min(high, Math.max(low, Math.round(time)));
	return ordered.map((point, at) => (at === index ? { ...point, time: clamped } : point));
}

/** Nudges a point by `delta` milliseconds, within its neighbours (see movePoint). */
export function nudgePoint(
	points: readonly SyncPoint[],
	key: string,
	delta: number,
	played: readonly PlayedBar[]
): SyncPoint[] {
	const point = points.find((candidate) => syncKey(candidate) === key);
	return point ? movePoint(points, key, point.time + delta, played) : [...points];
}

export function removePoint(points: readonly SyncPoint[], key: string): SyncPoint[] {
	return points.filter((point) => syncKey(point) !== key);
}

/** Whether two lists have the same points, in any order. */
export function sameSync(a: readonly SyncPoint[], b: readonly SyncPoint[]): boolean {
	const times = new Map(b.map((point) => [syncKey(point), point.time]));
	return a.length === b.length && a.every((point) => times.get(syncKey(point)) === point.time);
}

/** When bar 1 (its first time) starts in the audio: its point's time, or 0. */
export function barOneTime(points: readonly SyncPoint[]): number {
	return points.find((point) => point.bar === 0 && point.occurrence === 0)?.time ?? 0;
}

/** alphaTab's FlatSyncPoint, for `score.applyFlatSyncPoints`. */
export interface FlatPoint {
	barIndex: number;
	barPosition: number;
	barOccurence: number;
	millisecondOffset: number;
}

/**
 * What alphaTab gets for a list of points: the ones playback reaches, in
 * played order, each later in the audio than the one before (others are
 * dropped), at the start of their bar; and bar 1 at 0:00 unless a point
 * places it (or a point sits at 0:00 already).
 */
export function flatSyncPoints(points: readonly SyncPoint[], played: readonly PlayedBar[]) {
	const flat: FlatPoint[] = [];
	let last = -1;
	for (const point of inPlayOrder(points, played)) {
		if (playIndex(played, point) < 0 || point.time <= last) continue;
		last = point.time;
		flat.push({
			barIndex: point.bar,
			barPosition: 0,
			barOccurence: point.occurrence,
			millisecondOffset: point.time
		});
	}
	const first = played[0];
	const placed = flat.some(
		(point) => point.barIndex === first?.bar && point.barOccurence === first?.occurrence
	);
	if (first && !placed && (flat[0]?.millisecondOffset ?? 1) > 0) {
		flat.unshift({
			barIndex: first.bar,
			barPosition: 0,
			barOccurence: first.occurrence,
			millisecondOffset: 0
		});
	}
	return flat;
}

/** Whether two lists of alphaTab sync points are the same, in any order. */
export function sameFlatPoints(a: readonly FlatPoint[], b: readonly FlatPoint[]): boolean {
	const key = (point: FlatPoint) =>
		`${point.barIndex}:${point.barOccurence}:${point.barPosition}:${point.millisecondOffset}`;
	const keys = (points: readonly FlatPoint[]) => points.map(key).sort().join(' ');
	return a.length === b.length && keys(a) === keys(b);
}
