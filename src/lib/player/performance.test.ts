import { describe, expect, it } from 'vitest';
import { chance, Performer, type Chord } from './performance';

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

describe('Performer: strums', () => {
	const six = [1, 2, 3, 4, 5, 6];
	const chord = (over: Partial<Chord> = {}): Chord => ({
		tick: 960,
		strings: six,
		spacing: 0,
		up: false,
		...over
	});
	const delays = (of: Chord) => {
		const performer = new Performer(0);
		return of.strings.map((string) => performer.strum(of, string).delay);
	};

	it('strikes a chord by itself from its lowest string in 8 to 15 ms, evenly', () => {
		for (let tick = 0; tick < 50 * 960; tick += 960) {
			const times = delays(chord({ tick }));
			expect(times[0]).toBe(0);
			expect(times[5]).toBeGreaterThanOrEqual(0.008);
			expect(times[5]).toBeLessThanOrEqual(0.015);
			expect(times[3] - times[2]).toBeCloseTo(times[5] / 5, 6);
		}
	});

	it('strikes an upstroke from the highest string', () => {
		const times = delays(chord({ up: true }));
		expect(times[5]).toBe(0);
		expect(times.every((time, i) => i === 5 || time > times[i + 1])).toBe(true);
	});

	it('crosses the strings of a run in 11% of the way down and up, 40 ms at most', () => {
		// Sixteenths at 120: an eighth of a second apart.
		expect(delays(chord({ spacing: 0.125 }))[5]).toBeCloseTo(0.0275, 6);
		expect(delays(chord({ spacing: 0.5 }))[5]).toBeCloseTo(0.04, 6);
		// Three strings are two fifths of the way across six.
		expect(delays(chord({ spacing: 0.5, strings: [1, 2, 3] }))[2]).toBeCloseTo(0.016, 6);
	});

	it('strikes each string a little softer than the one before', () => {
		const performer = new Performer(0);
		const gains = six.map((string) => performer.strum(chord(), string).gain);
		expect(gains[0]).toBe(0);
		gains.slice(1).forEach((gain, i) => expect(gain).toBeCloseTo(-0.4 * (i + 1), 6));
	});
});

describe('Performer: strength', () => {
	const performer = new Performer(0);
	const plain = Array.from({ length: 500 }, (_, i) => performer.strength(3, i * 240, false, false));

	it('differs a little from note to note, the same every time', () => {
		expect(Math.min(...plain)).toBeGreaterThanOrEqual(-0.7);
		expect(Math.max(...plain)).toBeLessThanOrEqual(0.7);
		expect(Math.max(...plain) - Math.min(...plain)).toBeGreaterThan(1);
		expect(new Performer(0).strength(3, 240, false, false)).toBe(plain[1]);
	});

	it('leans on a bar’s first beat and lightens an upstroke', () => {
		expect(performer.strength(3, 240, true, false)).toBeCloseTo(plain[1] + 1, 6);
		expect(performer.strength(3, 240, false, true)).toBeCloseTo(plain[1] - 1.5, 6);
	});
});

describe('Performer: hands', () => {
	const performer = new Performer(0);
	const delays = Array.from({ length: 500 }, (_, i) => performer.spread(-60 - (i % 24), i * 240));

	it('strikes a key up to 8 ms after its chord’s moment, never before, the same every time', () => {
		expect(Math.min(...delays)).toBeGreaterThanOrEqual(0);
		expect(Math.max(...delays)).toBeLessThanOrEqual(0.008);
		expect(Math.max(...delays) - Math.min(...delays)).toBeGreaterThan(0.006);
		expect(new Performer(0).spread(-61, 240)).toBe(delays[1]);
	});
});
