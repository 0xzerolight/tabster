import { describe, expect, it } from 'vitest';
import { DOUBLE_TAP_MS, LONG_PRESS_MS, SLOP, TouchGestures, type Point, type Timer } from './touch';

/** Gestures with a timer the test runs by hand, and the calls they made. */
function setup() {
	const calls: string[] = [];
	let pending: { ms: number; run: () => void } | null = null;
	const timer: Timer = {
		set: (ms, run) => (pending = { ms, run }),
		clear: () => (pending = null)
	};
	const at = (point: Point | null) => (point ? `${point.x},${point.y}` : 'null');
	const gestures = new TouchGestures(
		{
			pressStart: (point) => calls.push(`start ${at(point)}`),
			pressMove: (point) => calls.push(`move ${at(point)}`),
			pressEnd: (point) => calls.push(`end ${at(point)}`),
			doubleTap: (point) => calls.push(`double ${at(point)}`)
		},
		timer
	);
	const hold = () => {
		expect(pending?.ms).toBe(LONG_PRESS_MS);
		const run = pending!.run;
		pending = null;
		run();
	};
	return { gestures, calls, hold, waiting: () => pending !== null };
}

describe('TouchGestures', () => {
	it('a tap is the browser’s (its mouse events seek): nothing here', () => {
		const { gestures, calls, waiting } = setup();
		gestures.start({ x: 10, y: 10 }, 1);
		expect(gestures.touching).toBe(true);
		expect(gestures.end(100)).toBe(false);
		expect(waiting()).toBe(false);
		expect(gestures.touching).toBe(false);
		expect(calls).toEqual([]);
	});

	it('a long press selects, a drag after it extends, lifting ends it', () => {
		const { gestures, calls, hold } = setup();
		gestures.start({ x: 10, y: 10 }, 1);
		expect(gestures.move({ x: 12, y: 11 })).toBe(false);
		hold();
		expect(gestures.move({ x: 80, y: 12 })).toBe(true);
		expect(gestures.move({ x: 150, y: 90 })).toBe(true);
		expect(gestures.end(900)).toBe(true);
		expect(calls).toEqual(['start 10,10', 'move 80,12', 'move 150,90', 'end 150,90']);
	});

	it('a finger that moves before the press is a scroll', () => {
		const { gestures, calls, waiting } = setup();
		gestures.start({ x: 10, y: 10 }, 1);
		expect(gestures.move({ x: 10, y: 10 + SLOP + 1 })).toBe(false);
		expect(waiting()).toBe(false);
		expect(gestures.move({ x: 10, y: 200 })).toBe(false);
		expect(gestures.end(300)).toBe(false);
		expect(calls).toEqual([]);
	});

	it('a double tap plays: two taps close in time and place', () => {
		const { gestures, calls } = setup();
		gestures.start({ x: 50, y: 50 }, 1);
		expect(gestures.end(1000)).toBe(false);
		gestures.start({ x: 55, y: 48 }, 1);
		expect(gestures.end(1000 + DOUBLE_TAP_MS)).toBe(true);
		expect(calls).toEqual(['double 55,48']);
		// A third tap starts again.
		gestures.start({ x: 55, y: 48 }, 1);
		expect(gestures.end(1000 + DOUBLE_TAP_MS + 50)).toBe(false);
		expect(calls).toHaveLength(1);
	});

	it('taps too slow or too far apart are two taps', () => {
		const { gestures, calls } = setup();
		gestures.start({ x: 50, y: 50 }, 1);
		gestures.end(1000);
		gestures.start({ x: 50, y: 50 }, 1);
		gestures.end(1001 + DOUBLE_TAP_MS);
		gestures.start({ x: 50 + SLOP * 4, y: 50 }, 1);
		gestures.end(1100 + DOUBLE_TAP_MS);
		expect(calls).toEqual([]);
	});

	it('a scroll between two taps is no double tap', () => {
		const { gestures, calls } = setup();
		gestures.start({ x: 50, y: 50 }, 1);
		gestures.end(1000);
		gestures.start({ x: 50, y: 50 }, 1);
		gestures.move({ x: 50, y: 120 });
		gestures.end(1100);
		gestures.start({ x: 50, y: 50 }, 1);
		gestures.end(1200);
		expect(calls).toEqual([]);
	});

	it('a second finger leaves the touch to the browser and drops a press', () => {
		const { gestures, calls, hold, waiting } = setup();
		gestures.start({ x: 10, y: 10 }, 1);
		gestures.start({ x: 90, y: 10 }, 2);
		expect(waiting()).toBe(false);
		expect(gestures.touching).toBe(false);
		expect(gestures.move({ x: 0, y: 0 })).toBe(false);
		expect(gestures.end(100)).toBe(false);

		gestures.start({ x: 10, y: 10 }, 1);
		hold();
		gestures.start({ x: 90, y: 10 }, 2);
		expect(calls).toEqual(['start 10,10', 'end null']);
	});

	it('a cancelled press ends with nothing', () => {
		const { gestures, calls, hold } = setup();
		gestures.start({ x: 10, y: 10 }, 1);
		hold();
		gestures.cancel();
		expect(gestures.end(900)).toBe(false);
		expect(calls).toEqual(['start 10,10', 'end null']);
	});
});
