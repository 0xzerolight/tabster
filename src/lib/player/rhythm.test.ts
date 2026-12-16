import { describe, expect, it } from 'vitest';
import { beamCount, beamGroup, RHYTHM, rhythmRow, type RhythmBar, type RhythmBeat } from './rhythm';

const beat = (x: number, start: number, duration: number, more: Partial<RhythmBeat> = {}) => ({
	x,
	start,
	duration,
	dots: 0,
	rest: false,
	tuplet: 0,
	...more
});
const bar = (beats: RhythmBeat[], group = 960): RhythmBar => ({ bottom: 100, group, beats });

/** The row's top and the stems' ends at 100% zoom, under a staff that ends at 100. */
const TOP = 100 + RHYTHM.gap;
const END = TOP + RHYTHM.stem;

describe('beamCount and beamGroup', () => {
	it('counts the beams of a note value', () => {
		expect([1, 2, 4, 8, 16, 32, 64].map(beamCount)).toEqual([0, 0, 0, 1, 2, 3, 4]);
	});

	it('beams a quarter together, a dotted quarter in compound time', () => {
		expect(beamGroup(4, 4)).toBe(960);
		expect(beamGroup(3, 4)).toBe(960);
		expect(beamGroup(3, 8)).toBe(960);
		for (const numerator of [6, 9, 12]) expect(beamGroup(numerator, 8)).toBe(1440);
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
		expect(rhythmRow([bar(eighths, 1440)], 1).beams).toBe(`M10 ${y}H50`);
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
			beat(10 + index * 20, start, 8, { tuplet: 3 })
		);
		expect(rhythmRow([bar(triplet)], 1).tuplets).toEqual([{ x: 30, y: END + 10, text: '3' }]);
	});

	it('grows with the zoom', () => {
		const row = rhythmRow([bar([beat(10, 0, 4)])], 2);
		expect(row.stems).toBe(`M10 ${100 + RHYTHM.gap * 2}v${RHYTHM.stem * 2}`);
	});
});
