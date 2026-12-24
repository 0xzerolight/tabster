import { describe, expect, it } from 'vitest';
import type { SyncPoint } from '#lib/types.js';
import {
	barOneTime,
	checkSync,
	flatSyncPoints,
	inPlayOrder,
	movePoint,
	nearestBarStart,
	nudgePoint,
	placePoint,
	playedBars,
	readSync,
	removePoint,
	sameFlatPoints,
	sameSync,
	syncKey
} from './sync';

// Four bars of 1920 ticks; bars 1-2 (0-based) repeat once: 0 1 2 1 2 3.
const played = playedBars(
	[0, 1, 2, 1, 2, 3].map((bar, index) => ({ bar, start: index * 1920, end: (index + 1) * 1920 }))
);

const point = (bar: number, occurrence: number, time: number): SyncPoint => ({
	bar,
	occurrence,
	time
});

describe('sameSync', () => {
	it('compares two lists in any order', () => {
		const list = [point(0, 0, 250), point(2, 0, 4000), point(2, 1, 9000)];
		expect(sameSync(list, [...list].reverse())).toBe(true);
		expect(sameSync([], [])).toBe(true);
		expect(sameSync(list, list.slice(1))).toBe(false);
		expect(sameSync(list, [list[0], list[1], point(2, 1, 9001)])).toBe(false);
		expect(sameSync(list, [list[0], list[1], point(3, 0, 9000)])).toBe(false);
	});
});

describe('checkSync and readSync', () => {
	it('accepts whole-number points, one per bar and occurrence, sorted by time', () => {
		expect(checkSync([point(2, 0, 4000), point(0, 0, 250), point(2, 1, 9000)])).toEqual({
			sync: [point(0, 0, 250), point(2, 0, 4000), point(2, 1, 9000)]
		});
		expect(checkSync([])).toEqual({ sync: [] });
	});

	it('refuses anything else with the reason', () => {
		const bad: unknown[] = [
			'x',
			[1],
			[{ bar: -1, occurrence: 0, time: 0 }],
			[{ bar: 0.5, occurrence: 0, time: 0 }],
			[{ bar: 0, occurrence: 1000, time: 0 }],
			[{ bar: 0, occurrence: 0, time: 1.5 }],
			[{ bar: 0, occurrence: 0, time: -1 }],
			[{ bar: 0, occurrence: 0 }],
			[{ bar: 0, occurrence: 0, time: 0, extra: 1 }],
			[point(1, 0, 10), point(1, 0, 20)],
			new Array(5001).fill(0).map((_, index) => point(index, 0, index))
		];
		for (const value of bad) {
			expect(checkSync(value), JSON.stringify(value).slice(0, 60)).toHaveProperty('error');
		}
	});

	it('reads back stored points leniently', () => {
		expect(readSync(null)).toEqual([]);
		expect(readSync([point(3, 0, 50), { bar: 'x' }, point(1, 0, 10), point(3, 0, 70)])).toEqual([
			point(1, 0, 10),
			point(3, 0, 50)
		]);
	});
});

describe('played bars', () => {
	it('counts each bar’s occurrences in playing order', () => {
		expect(played.map((entry) => syncKey(entry))).toEqual([
			'0:0',
			'1:0',
			'2:0',
			'1:1',
			'2:1',
			'3:0'
		]);
		expect(played[3]).toEqual({ bar: 1, occurrence: 1, start: 5760, end: 7680 });
	});

	it('finds the barline nearest a tick', () => {
		expect(nearestBarStart(played, 0)).toMatchObject({ bar: 0, occurrence: 0 });
		expect(nearestBarStart(played, 900)).toMatchObject({ bar: 0, occurrence: 0 });
		expect(nearestBarStart(played, 1000)).toMatchObject({ bar: 1, occurrence: 0 });
		expect(nearestBarStart(played, 5700)).toMatchObject({ bar: 1, occurrence: 1 });
		expect(nearestBarStart(played, 6000)).toMatchObject({ bar: 1, occurrence: 1 });
		// Past the middle of the last bar there is no next one.
		expect(nearestBarStart(played, 11_000)).toMatchObject({ bar: 3, occurrence: 0 });
		expect(nearestBarStart(played, 99_999)).toMatchObject({ bar: 3 });
		expect(nearestBarStart([], 0)).toBeNull();
	});
});

describe('editing points', () => {
	const points = [point(0, 0, 1000), point(2, 0, 5000), point(2, 1, 9000)];

	it('orders points by where playback reaches them', () => {
		expect(inPlayOrder([point(2, 1, 9000), point(9, 0, 1), point(0, 0, 1000)], played)).toEqual([
			point(0, 0, 1000),
			point(2, 1, 9000),
			point(9, 0, 1)
		]);
	});

	it('places a point and drops the ones out of order with it', () => {
		expect(placePoint(points, point(1, 1, 7000), played)).toEqual([
			point(0, 0, 1000),
			point(2, 0, 5000),
			point(1, 1, 7000),
			point(2, 1, 9000)
		]);
		// Bar 2's second time marked before its first: the first time goes.
		expect(placePoint(points, point(2, 1, 4000), played)).toEqual([
			point(0, 0, 1000),
			point(2, 1, 4000)
		]);
		// A bar marked again moves.
		expect(placePoint(points, point(0, 0, 1500.4), played)[0]).toEqual(point(0, 0, 1500));
		// Bars playback never reaches are not placed.
		expect(placePoint(points, point(7, 0, 100), played)).toEqual(points);
	});

	it('nudges and moves a point between its neighbours', () => {
		expect(nudgePoint(points, '2:0', 10, played)[1]).toEqual(point(2, 0, 5010));
		expect(nudgePoint(points, '2:0', -10, played)[1]).toEqual(point(2, 0, 4990));
		expect(nudgePoint(points, '2:0', 99_999, played)[1]).toEqual(point(2, 0, 8999));
		expect(nudgePoint(points, '2:0', -99_999, played)[1]).toEqual(point(2, 0, 1001));
		expect(nudgePoint(points, '0:0', -5000, played)[0]).toEqual(point(0, 0, 0));
		expect(movePoint(points, '2:1', 12_345.6, played)[2]).toEqual(point(2, 1, 12_346));
		expect(nudgePoint(points, '3:0', 10, played)).toEqual(points);
	});

	it('removes a point and reads bar 1’s time', () => {
		expect(removePoint(points, '2:0')).toEqual([point(0, 0, 1000), point(2, 1, 9000)]);
		expect(barOneTime(points)).toBe(1000);
		expect(barOneTime(removePoint(points, '0:0'))).toBe(0);
	});
});

describe('flatSyncPoints', () => {
	const flat = (bar: number, occurrence: number, time: number) => ({
		barIndex: bar,
		barPosition: 0,
		barOccurence: occurrence,
		millisecondOffset: time
	});

	it('starts bar 1 at 0:00 without data, and where a point puts it', () => {
		expect(flatSyncPoints([], played)).toEqual([flat(0, 0, 0)]);
		expect(flatSyncPoints([point(0, 0, 1200)], played)).toEqual([flat(0, 0, 1200)]);
		expect(flatSyncPoints([point(2, 0, 4000)], played)).toEqual([flat(0, 0, 0), flat(2, 0, 4000)]);
	});

	it('keeps only the points playback reaches, in order', () => {
		expect(
			flatSyncPoints(
				[point(2, 1, 3000), point(2, 0, 5000), point(9, 0, 100), point(3, 0, 12_000)],
				played
			)
		).toEqual([flat(0, 0, 0), flat(2, 0, 5000), flat(3, 0, 12_000)]);
		// A first point at 0:00 leaves no room for the assumed bar 1.
		expect(flatSyncPoints([point(1, 0, 0)], played)).toEqual([flat(1, 0, 0)]);
	});

	it('compares lists in any order and field order', () => {
		const exported = { barIndex: 2, barOccurence: 0, barPosition: 0, millisecondOffset: 4000 };
		expect(sameFlatPoints([flat(0, 0, 0), flat(2, 0, 4000)], [exported, flat(0, 0, 0)])).toBe(true);
		expect(sameFlatPoints([flat(0, 0, 0)], [flat(0, 0, 1)])).toBe(false);
		expect(sameFlatPoints([flat(0, 0, 0)], [])).toBe(false);
	});
});
