import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { chordRooms, placeChords } from './chord-labels';
import type { ChordMark } from './chords';
import { EMPTY_BAR_TICKS, narrowEmptyBars } from './empty-bars';
import { applyNotation } from './notation';
import { drawn } from './testing';

/** Seven pixels a letter. */
const width = (text: string) => text.length * 7;

/** A guitar that rests through its bars but for the last, and two chords in each of them. */
const BARS = 12;
const score = () =>
	alphaTab.importer.ScoreLoader.loadAlphaTex(`\\track "Guitar" \\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2) ${':1 r | '.repeat(BARS - 1)} :1 3.3 |`);
const marks = Array.from({ length: BARS }, (_, bar): ChordMark[] => [
	{ bar, start: 0, name: 'Fmaj7/A' },
	{ bar, start: 1920, name: 'C#m7b5' }
]).flat();

describe('placeChords', () => {
	const place = (room: boolean, wide = 1100) => {
		const song = score();
		applyNotation(song, 'tab');
		narrowEmptyBars(song, undefined, room ? () => chordRooms(marks, width) : undefined);
		const { lookup } = drawn(song, { width: wide });
		return { lookup, labels: placeChords(lookup, song.tracks[0], marks, width, 1) };
	};

	it.each([true, false])('sets the names of a line side by side (room for them: %s)', (room) => {
		const { labels } = place(room);
		expect(labels.map((label) => label.name)).toEqual(marks.map((mark) => mark.name));
		labels.slice(1).forEach((label, index) => {
			const before = labels[index];
			if (label.y === before.y) expect(label.x).toBeGreaterThan(before.x + width(before.name));
		});
	});

	it('keeps each over its bar, and on the page, where bars have the room', () => {
		for (const wide of [1100, 400]) {
			const { lookup, labels } = place(true, wide);
			for (const { bar, x, name } of labels) {
				const { x: left, w } = lookup.findMasterBarByIndex(bar)!.realBounds;
				expect(x).toBeGreaterThanOrEqual(left);
				expect(x + width(name)).toBeLessThanOrEqual(left + w + 1);
			}
		}
	});

	it('leaves names that are apart where their chords start', () => {
		const song = score();
		const { lookup } = drawn(song);
		const [label] = placeChords(lookup, song.tracks[0], [marks[0]], width, 1);
		const [rest] = song.tracks[0].staves[0].bars[0].voices[0].beats;
		expect(label.x).toBe(lookup.findBeat(rest)!.visualBounds.x);
	});
});

describe('the room for chord names in a resting bar', () => {
	it('is taken only by the bars that have some, while they are shown', () => {
		const song = score();
		const lengths = () =>
			song.tracks[0].staves[0].bars.map((bar) => bar.voices[0].beats[0].overrideDisplayDuration);
		narrowEmptyBars(song, undefined, () => chordRooms(marks.slice(0, 2), width));
		const [named, other] = lengths();
		expect(named).toBeGreaterThan(EMPTY_BAR_TICKS);
		expect(other).toBe(EMPTY_BAR_TICKS);
		// A bar with notes keeps its own width.
		expect(lengths().at(-1)).toBeUndefined();
		narrowEmptyBars(song);
		expect(lengths()[0]).toBe(EMPTY_BAR_TICKS);
	});
});
