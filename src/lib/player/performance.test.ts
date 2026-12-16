import { describe, expect, it } from 'vitest';
import { chance, Performer } from './performance';

describe('chance', () => {
	it('gives the same number from 0 to 1 for the same seeds, every time', () => {
		expect(chance(3, 960, 2)).toBe(chance(3, 960, 2));
		expect(chance(3, 960, 2)).not.toBe(chance(3, 961, 2));
		const values = Array.from({ length: 1000 }, (_, i) => chance(1, i * 240, -40));
		expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
		expect(Math.max(...values)).toBeLessThan(1);
		// Spread out, not bunched: about half fall in each half.
		const low = values.filter((value) => value < 0.5).length;
		expect(low).toBeGreaterThan(420);
		expect(low).toBeLessThan(580);
	});
});

describe('Performer: takes', () => {
	const tails = [6, 6, 3, 3];
	const run = (seconds: number, string: (i: number) => number = () => 6) => {
		const performer = new Performer(0);
		return Array.from({ length: 200 }, (_, i) =>
			performer.take(string(i), i * 240, seconds, tails)
		);
	};

	it('never plays the same take twice running on a string, and uses them all', () => {
		const takes = run(0.25);
		expect(takes.every((take, i) => take !== takes[i - 1])).toBe(true);
		expect(new Set(takes)).toEqual(new Set([0, 1, 2, 3]));
	});

	it('keeps each string’s last take apart', () => {
		const takes = run(0.25, (i) => (i % 2 ? 5 : 6));
		expect(takes.every((take, i) => take !== takes[i - 2])).toBe(true);
	});

	it('plays a note a short take would not last with a full one, turn about', () => {
		// 3 s of sample at a quarter of the speed, less what a bend takes.
		expect(new Set(run(0.5))).toEqual(new Set([0, 1, 2, 3]));
		const long = run(0.6);
		expect(new Set(long)).toEqual(new Set([0, 1]));
		expect(long.every((take, i) => take !== long[i - 1])).toBe(true);
	});

	it('plays the only take there is', () => {
		const performer = new Performer(0);
		expect([0, 1, 2].map((i) => performer.take(6, i * 240, 0.1, [6]))).toEqual([0, 0, 0]);
	});

	it('is the same performance every time, another for another track', () => {
		expect(run(0.25)).toEqual(run(0.25));
		const other = new Performer(1);
		const takes = Array.from({ length: 200 }, (_, i) => other.take(6, i * 240, 0.25, tails));
		expect(takes).not.toEqual(run(0.25));
	});
});
