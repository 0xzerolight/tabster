import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { LYRICS } from './lyrics';
import { applyNotation } from './notation';
import { readOverlay, roomUnder, showsRhythmRow } from './overlay';
import { RHYTHM } from './rhythm';

type Lookup = alphaTab.rendering.BoundsLookup;
type Staff = alphaTab.model.Staff;

const load = () => alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('saints'));

/**
 * alphaTab's lookup for the first `count` bars of a staff on one line, as it
 * would lay them out: bars 200 wide, the staff from 20 to 80, the line's
 * bounds reaching the row's `room` further, the beats spread evenly.
 */
function lineOf(staff: Staff, count: number, room: number): Lookup {
	const bars = staff.bars.slice(0, count).map((bar, index) => {
		const x = index * 200;
		const beats = bar.voices[0].beats;
		return {
			index,
			visualBounds: { x, y: 20, w: 200, h: 60 + room },
			bars: [
				{
					bar,
					visualBounds: { x, y: 20, w: 200, h: 60 },
					beats: beats.map((beat, at) => ({ beat, onNotesX: x + 40 + at * 40 }))
				}
			]
		};
	});
	return { staffSystems: [{ bars }] } as unknown as Lookup;
}

describe('showsRhythmRow and roomUnder', () => {
	it('gives the row to a staff drawn as tablature alone', () => {
		const score = load();
		const staff = score.tracks[0].staves[0];
		applyNotation(score, 'tab');
		expect(showsRhythmRow(staff)).toBe(true);
		applyNotation(score, 'both');
		expect(showsRhythmRow(staff)).toBe(false);
		applyNotation(score, 'score');
		expect(showsRhythmRow(staff)).toBe(false);
	});

	it('leaves room for the row, the words, both or neither', () => {
		expect(roomUnder(false, 0)).toBe(0);
		expect(roomUnder(true, 0)).toBe(RHYTHM.height);
		expect(roomUnder(false, 1)).toBe(LYRICS.height);
		expect(roomUnder(true, 1)).toBe(RHYTHM.height + LYRICS.height);
		// Each further verse makes it a line taller.
		expect(roomUnder(false, 3)).toBe(LYRICS.height + 2 * LYRICS.line);
	});
});

describe('readOverlay', () => {
	const wordWidth = (text: string) => text.length * 6;

	it('draws the row under a tab staff and the words under the row', () => {
		const score = load();
		applyNotation(score, 'tab');
		const staff = score.tracks[0].staves[0];
		const room = roomUnder(true, 0);
		const overlay = readOverlay(lineOf(staff, 2, room), {
			scale: 1,
			room,
			lyrics: staff,
			wordWidth
		});
		// Bar 1: a rest and three quarter notes; bar 2: a whole note (no stem).
		const top = 80 + RHYTHM.gap;
		expect(overlay.rhythm?.stems).toBe(
			[80, 120, 160].map((x) => `M${x} ${top}v${RHYTHM.stem}`).join('')
		);
		expect(overlay.rhythm?.rests).toHaveLength(1);
		expect(overlay.lyrics.map((word) => word.text)).toEqual(['Oh', 'when', 'the', 'saints']);
		const baseline = 80 + RHYTHM.height + LYRICS.baseline;
		expect(overlay.lyrics.every((word) => word.y === baseline)).toBe(true);
		// Each word is centred under its note.
		expect(overlay.lyrics[0].x).toBe(80 - wordWidth('Oh') / 2);
	});

	it('draws no row with the sheet shown, and the words under everything alphaTab drew', () => {
		const score = load();
		applyNotation(score, 'score');
		const staff = score.tracks[0].staves[0];
		const room = roomUnder(false, 0);
		const overlay = readOverlay(lineOf(staff, 1, room), {
			scale: 1,
			room,
			lyrics: staff,
			wordWidth
		});
		expect(overlay.rhythm).toBeNull();
		expect(overlay.lyrics[0].y).toBe(80 + LYRICS.baseline);
	});

	it('puts the lead’s words under another track, at the moments they are sung', () => {
		const score = load();
		applyNotation(score, 'tab');
		const lead = score.tracks[0].staves[0];
		const rhythm = score.tracks[1].staves[0];
		const room = roomUnder(true, 0);
		const overlay = readOverlay(lineOf(rhythm, 1, room), {
			scale: 1,
			room,
			lyrics: lead,
			wordWidth
		});
		// The rhythm guitar plays one chord in the bar; the words spread across it.
		const xs = overlay.lyrics.map((word) => word.x);
		expect(overlay.lyrics.map((word) => word.text)).toEqual(['Oh', 'when', 'the']);
		expect(xs).toEqual([...xs].sort((a, b) => a - b));
		expect(xs[2]).toBeGreaterThan(100);
	});

	it('numbers each tuplet as alphaTab groups it, and dots a dotted rest', () => {
		// A triplet of quarters and a half note; a dotted quarter rest, an eighth, two eighth triplets.
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(`
			\\track "Guitar" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
			:4 3.3{tu 3} 3.3{tu 3} 3.3{tu 3} :2 3.3 |
			:4 r{d} :8 3.3 :8 3.3{tu 3} r{tu 3} 3.3{tu 3} 3.3{tu 3} 3.3{tu 3} 3.3{tu 3} |
		`);
		applyNotation(score, 'tab');
		const staff = score.tracks[0].staves[0];
		const room = roomUnder(true, 0);
		const row = readOverlay(lineOf(staff, 2, room), {
			scale: 1,
			room,
			lyrics: null,
			wordWidth
		}).rhythm!;
		// Bar 1's beats are at 40, 80, 120, 160; bar 2's eight at 240, 280, … 520.
		expect(row.tuplets.map(({ x, text }) => [x, text])).toEqual([
			[80, '3'],
			[360, '3'],
			[480, '3']
		]);
		expect(row.rests.map((rest) => rest.x)).toEqual([240, 360]);
		expect(row.dots.match(/M/g)).toHaveLength(1);
		expect(row.dots.startsWith('M245.3 ')).toBe(true);
	});

	it('stacks the verses, each line of lyrics at its own height', () => {
		// Two verses under a repeated bar, the first line of the file empty; a third from bar 2.
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(`
			\\track "Voice" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
			\\lyrics ""
			\\lyrics "one two"
			\\lyrics "uno dos"
			\\lyrics 1 "three four"
			\\ro \\rc 2 :2 3.3 3.3 | :2 3.3 3.3 |
		`);
		applyNotation(score, 'tab');
		const staff = score.tracks[0].staves[0];
		const room = roomUnder(true, 0);
		const { lyrics } = readOverlay(lineOf(staff, 2, room), {
			scale: 2,
			room,
			lyrics: staff,
			wordWidth
		});
		const at = (line: number) => 80 + room + 2 * (LYRICS.baseline + line * LYRICS.line);
		expect(lyrics.map(({ y, text }) => [y, text])).toEqual([
			[at(0), 'one'],
			[at(0), 'two'],
			[at(1), 'uno'],
			[at(1), 'dos'],
			[at(2), 'three'],
			[at(2), 'four']
		]);
		// The verses sing the same notes: their words stand under each other.
		expect(lyrics[2].x).toBe(lyrics[0].x);
	});

	it('has no words without a staff to take them from', () => {
		const score = load();
		applyNotation(score, 'tab');
		const staff = score.tracks[0].staves[0];
		const room = roomUnder(true, 0);
		const overlay = readOverlay(lineOf(staff, 2, room), {
			scale: 1,
			room,
			lyrics: null,
			wordWidth
		});
		expect(overlay.lyrics).toEqual([]);
		expect(overlay.rhythm).not.toBeNull();
	});
});
