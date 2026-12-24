import { describe, expect, it } from 'vitest';
import {
	beamCount,
	beamGroups,
	cutOff,
	RHYTHM,
	rhythmRow,
	type RhythmBar,
	type RhythmBeat
} from './rhythm';

const beat = (x: number, start: number, duration: number, more: Partial<RhythmBeat> = {}) => ({
	x,
	start,
	duration,
	dots: 0,
	rest: false,
	tuplet: 0,
	tupletGroup: -1,
	...more
});
const bar = (beats: RhythmBeat[], groups = [960]): RhythmBar => ({ bottom: 100, groups, beats });

/** The row's top and the stems' ends at 100% zoom, under a staff that ends at 100. */
const TOP = 100 + RHYTHM.gap;
const END = TOP + RHYTHM.stem;

describe('beamCount and beamGroups', () => {
	it('counts the beams of a note value', () => {
		expect([1, 2, 4, 8, 16, 32, 64].map(beamCount)).toEqual([0, 0, 0, 1, 2, 3, 4]);
	});

	it('beams a quarter together, a dotted quarter in compound time', () => {
		for (const numerator of [2, 3, 4, 5]) expect(beamGroups(numerator, 4)).toEqual([960]);
		expect(beamGroups(2, 2)).toEqual([960]);
		expect(beamGroups(2, 8)).toEqual([960]);
		for (const numerator of [3, 6, 9, 12]) expect(beamGroups(numerator, 8)).toEqual([1440]);
		for (const numerator of [3, 6, 9, 12]) expect(beamGroups(numerator, 16)).toEqual([720]);
	});

	it('beams an odd metre in its uneven groups', () => {
		expect(beamGroups(5, 8)).toEqual([1440, 960]);
		expect(beamGroups(7, 8)).toEqual([1920, 1440]);
		expect(beamGroups(5, 16)).toEqual([720, 480]);
		expect(beamGroups(7, 16)).toEqual([960, 720]);
	});
});

describe('cutOff', () => {
	it('is what whole ticks lose of a tuplet’s note, nothing where it divides evenly', () => {
		expect(cutOff(8, 0, 3, 2)).toBe(0);
		expect(cutOff(16, 0, 5, 4)).toBe(0);
		expect(cutOff(16, 1, 3, 2)).toBe(0);
		// 960 / 7 is 137 and a seventh; dotted, 1440 / 7 is 205 and five sevenths.
		expect(cutOff(16, 0, 7, 4)).toBeCloseTo(1 / 7);
		expect(cutOff(16, 1, 7, 4)).toBeCloseTo(5 / 7);
	});
});

describe('rhythmRow', () => {
	it('draws a stem under every quarter note and no beam', () => {
		const row = rhythmRow([bar([beat(10, 0, 4), beat(50, 960, 4)])], 1);
		expect(row.stems).toBe(`M10 ${TOP}v${RHYTHM.stem}M50 ${TOP}v${RHYTHM.stem}`);
		expect(row.beams).toBe('');
		expect(row.rests).toEqual([]);
	});

	it('gives a half note a short stem and a whole note none', () => {
		const row = rhythmRow([bar([beat(10, 0, 2)]), bar([beat(90, 0, 1)])], 1);
		expect(row.stems).toBe(`M10 ${TOP}v7.7`);
	});

	it('joins the eighths of one beat along the bottom, and not across beats', () => {
		const row = rhythmRow(
			[bar([beat(10, 0, 8), beat(30, 480, 8), beat(50, 960, 8), beat(70, 1440, 8)])],
			1
		);
		const y = END - RHYTHM.beam / 2;
		expect(row.beams).toBe(`M10 ${y}H30M50 ${y}H70`);
	});

	it('beams three eighths together in 6/8', () => {
		const eighths = [0, 480, 960].map((start, index) => beat(10 + index * 20, start, 8));
		const y = END - RHYTHM.beam / 2;
		expect(rhythmRow([bar(eighths, [1440])], 1).beams).toBe(`M10 ${y}H50`);
	});

	it('goes on with the metre’s groups in a bar that holds too much', () => {
		const eighths = [0, 1, 2, 3, 4, 5, 6].map((at) => beat(at * 20, at * 480, 8));
		const y = END - RHYTHM.beam / 2;
		expect(rhythmRow([bar(eighths, [1440, 960])], 1).beams).toBe(
			`M0 ${y}H40M60 ${y}H80M100 ${y}H120`
		);
	});

	it('adds a second beam for sixteenths, a stub where only one note has it', () => {
		const row = rhythmRow([bar([beat(10, 0, 8, { dots: 1 }), beat(40, 720, 16)])], 1);
		const first = END - RHYTHM.beam / 2;
		const second = first - RHYTHM.beamGap;
		// The lone sixteenth ends its group: its stub points back.
		expect(row.beams).toBe(`M10 ${first}H40M${40 - RHYTHM.flag} ${second}H40`);
		expect(row.dots).not.toBe('');
	});

	it('flags a lone eighth, forwards', () => {
		const row = rhythmRow([bar([beat(10, 0, 8), beat(40, 480, 4)])], 1);
		expect(row.beams).toBe(`M10 ${END - RHYTHM.beam / 2}H${10 + RHYTHM.flag}`);
	});

	it('breaks a beam at a rest and draws the rest', () => {
		const row = rhythmRow(
			[bar([beat(10, 0, 8), beat(30, 480, 8, { rest: true }), beat(50, 960, 4)])],
			1
		);
		expect(row.rests).toHaveLength(1);
		expect(row.rests[0]).toMatchObject({ x: 30, text: '\uE4E6' });
		expect(row.stems).toBe(`M10 ${TOP}v${RHYTHM.stem}M50 ${TOP}v${RHYTHM.stem}`);
	});

	it('leaves a bar the track rests through empty, unless its rests are asked for', () => {
		const resting = [bar([beat(10, 0, 1, { rest: true })])];
		const row = rhythmRow(resting, 1);
		expect(row).toEqual({ stems: '', beams: '', dots: '', rests: [], tuplets: [] });
		expect(rhythmRow(resting, 1, true).rests).toMatchObject([{ x: 10, text: '\uE4E3' }]);
	});

	it('numbers a tuplet once, under the middle of its notes', () => {
		const triplet = [0, 320, 640].map((start, index) =>
			beat(10 + index * 20, start, 8, { tuplet: 3, tupletGroup: 0 })
		);
		expect(rhythmRow([bar(triplet)], 1).tuplets).toEqual([{ x: 30, y: END + 10, text: '3' }]);
	});

	it('numbers a triplet of quarters or halves, which has no beam', () => {
		const quarters = [0, 640, 1280].map((start, index) =>
			beat(10 + index * 30, start, 4, { tuplet: 3, tupletGroup: 0 })
		);
		const halves = [0, 1280, 2560].map((start, index) =>
			beat(10 + index * 50, start, 2, { tuplet: 3, tupletGroup: 0 })
		);
		expect(rhythmRow([bar(quarters)], 1).tuplets).toEqual([{ x: 40, y: END + 10, text: '3' }]);
		expect(rhythmRow([bar(halves)], 1).tuplets).toEqual([{ x: 60, y: END + 10, text: '3' }]);
	});

	it('numbers a tuplet with a rest in it once, and each of two tuplets', () => {
		const broken = [
			beat(10, 0, 8, { tuplet: 3, tupletGroup: 0 }),
			beat(30, 320, 8, { tuplet: 3, tupletGroup: 0, rest: true }),
			beat(50, 640, 8, { tuplet: 3, tupletGroup: 0 }),
			beat(70, 960, 4)
		];
		expect(rhythmRow([bar(broken)], 1).tuplets).toEqual([{ x: 30, y: END + 10, text: '3' }]);
		// Six sixteenths of one beat in two triplets: one beam, two numbers.
		const two = [0, 1, 2, 3, 4, 5].map((index) =>
			beat(10 + index * 10, index * 160, 16, { tuplet: 3, tupletGroup: index < 3 ? 0 : 1 })
		);
		expect(rhythmRow([bar(two)], 1).tuplets.map((tuplet) => tuplet.x)).toEqual([20, 50]);
	});

	it('dots a dotted rest, beside the rest', () => {
		const plain = rhythmRow([bar([beat(10, 0, 4), beat(50, 960, 4, { rest: true })])], 1);
		expect(plain.dots).toBe('');
		const dotted = rhythmRow([bar([beat(10, 0, 4), beat(50, 960, 4, { rest: true, dots: 1 })])], 1);
		const y = TOP + RHYTHM.stem * 0.62 - 2;
		expect(dotted.dots).toBe(`M55.3 ${y}a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0`);
		expect(dotted.rests).toHaveLength(1);
	});

	it('grows with the zoom', () => {
		const row = rhythmRow([bar([beat(10, 0, 4)])], 2);
		expect(row.stems).toBe(`M10 ${100 + RHYTHM.gap * 2}v${RHYTHM.stem * 2}`);
	});
});
