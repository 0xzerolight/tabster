import { describe, expect, it } from 'vitest';
import {
	bendTime,
	fretTimes,
	packDecibels,
	packShake,
	packStill,
	readDecibels,
	readShake,
	scrapeRise,
	Shaking,
	slideLoss,
	slideSeconds
} from './moves';

const shake = {
	key: 64,
	hertz: 5,
	cents: 40,
	way: 'up',
	delay: 0.1,
	seed: 1234
} as const;

/** The vibrato's cents every millisecond of two seconds. */
const shaken = (of: Parameters<typeof packShake>[0]) => {
	const shaking = new Shaking(readShake(packShake(of)));
	return Array.from({ length: 2000 }, () => shaking.move(0.001));
};

describe('moves', () => {
	it('carries what a hand does in one controller value', () => {
		expect(readDecibels(packDecibels(62, 2.5))).toEqual({ key: 62, decibels: 2.5 });
		const read = readShake(packShake(shake));
		expect([read.key, read.way]).toEqual([64, 'up']);
		expect(read.hertz).toBeCloseTo(5, 1);
		expect(read.cents).toBeCloseTo(40, 0);
		expect(readShake(packStill(64)).cents).toBe(0);
	});

	it('shakes at a hand’s rate, unevenly, the same on every play', () => {
		const cents = shaken(shake);
		expect(cents.slice(0, 90).every((value) => Math.abs(value) < 0.5)).toBe(true);
		expect(Math.min(...cents)).toBeGreaterThan(-0.5);
		const tops = cents.flatMap((value, i) =>
			i > 0 && value > 5 && value >= cents[i - 1] && value > (cents[i + 1] ?? value) ? [i] : []
		);
		expect((tops.length - 1) / ((tops.at(-1)! - tops[0]) / 1000)).toBeCloseTo(5, 0);
		expect(new Set(tops.map((i) => cents[i].toFixed(1))).size).toBeGreaterThan(3);
		expect(shaken(shake)).toEqual(cents);
		expect(Math.max(...shaken({ ...shake, way: 'down' }))).toBeLessThan(0.5);
	});

	it('crosses frets as measured on a real guitar', () => {
		expect(slideSeconds(1)).toBeCloseTo(0.007, 3);
		expect(slideSeconds(2)).toBeGreaterThan(0.035);
		expect(slideSeconds(8)).toBeLessThan(0.14);
		const times = fretTimes(8, slideSeconds(8));
		expect(times).toEqual(times.toSorted((a, b) => a - b));
		// Down the neck a slide loses more of the string.
		expect(slideLoss(2, true)).toBeGreaterThan(slideLoss(2, false));
		// In a long one the finger scrapes less on each fret on the way up, and more on the way down.
		expect(scrapeRise(8, false)).toBeLessThan(scrapeRise(2, false));
		expect(scrapeRise(8, true)).toBeGreaterThan(scrapeRise(2, true));
		expect(scrapeRise(20, false)).toBe(scrapeRise(8, false));
		expect([bendTime(0), bendTime(0.5), bendTime(1)]).toEqual([0, 0.5, 1]);
	});
});
