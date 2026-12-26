import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import {
	LYRICS,
	lyricLines,
	lyricStaff,
	placeLyrics,
	sungIn,
	widthForRooms,
	wordRooms,
	type LyricBar
} from './lyrics';

const load = (name: 'saints' | 'ode-to-joy') =>
	alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText(name));

describe('lyricStaff', () => {
	it("is the shown track's staff when it has words, else the first that has", () => {
		const score = load('saints');
		const lead = score.tracks[0].staves[0];
		expect(lyricStaff(score, 0)).toBe(lead);
		// The rhythm guitar and the bass carry none: the lead's words show under them.
		expect(lyricStaff(score, 1)).toBe(lead);
		expect(lyricStaff(score, 2)).toBe(lead);
	});

	it('is null for a song without words', () => {
		expect(lyricStaff(load('ode-to-joy'), 0)).toBeNull();
	});
});

describe('lyricLines and sungIn', () => {
	// Guitar Pro's lyrics lines, each from a bar of its own: none, bar 1, bar 2.
	const staff = alphaTab.importer.ScoreLoader.loadAlphaTex(`
		\\track "Voice" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
		\\lyrics ""
		\\lyrics "first verse"
		\\lyrics 1 "sec ond"
		:2 3.3 3.3 | :2 3.3 3.3 |
	`).tracks[0].staves[0];

	it('reads the lines that have words, whichever they are', () => {
		expect(lyricLines(staff)).toEqual([1, 2]);
		expect(lyricLines(load('ode-to-joy').tracks[0].staves[0])).toEqual([]);
	});

	it("reads one line's syllables in a bar and when each is sung", () => {
		expect(sungIn(staff.bars[0], 1)).toEqual([
			{ tick: 0, text: 'first' },
			{ tick: 1920, text: 'verse' }
		]);
		expect(sungIn(staff.bars[0], 2)).toEqual([]);
		expect(sungIn(staff.bars[1], 1)).toEqual([]);
		expect(sungIn(staff.bars[1], 2).map((word) => word.text)).toEqual(['sec', 'ond']);
	});
});

describe('the joining signs of a file’s words', () => {
	const [voice, silent] = alphaTab.importer.ScoreLoader.loadAlphaTex(
		`
		\\track "Voice" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
		:4 3.3 { lyrics "might+hurt" } 3.3 { lyrics "man+" } 3.3 { lyrics "Aaah_" } 3.3 { lyrics "____" } |
		\\track "Other" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
		:2 3.3 { lyrics "__" } 3.3 { lyrics "+" } |
	`
	).tracks.map((track) => track.staves[0]);

	it('are not shown: a plus joins two words, underscores hold the last one', () => {
		expect(sungIn(voice.bars[0], 0).map((word) => word.text)).toEqual([
			'might hurt',
			'man',
			'Aaah'
		]);
		// The file keeps them.
		expect(voice.bars[0].voices[0].beats[0].lyrics).toEqual(['might+hurt']);
	});

	it('are no words of their own', () => {
		expect(lyricLines(silent)).toEqual([]);
	});
});

describe('wordRooms and widthForRooms', () => {
	/** The room for a bar of a voice, ten pixels a letter. */
	const room = (notes: string, bar = 0) => {
		const staff = alphaTab.importer.ScoreLoader.loadAlphaTex(
			`\\track "Voice" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)\n${notes}`
		).tracks[0].staves[0];
		const rooms = wordRooms(staff.bars[bar], lyricLines(staff), (text) => text.length * 10);
		return widthForRooms(rooms, staff.bars[bar].masterBar.calculateDuration());
	};

	it('is none for a bar without words', () => {
		expect(room(':1 3.3 | :1 3.3 { lyrics "oh" } |')).toBe(0);
	});

	it('holds the words of a bar side by side', () => {
		const word = '3.3 { lyrics "word" }';
		expect(room(`:4 ${word} ${word} ${word} ${word} |`)).toBe(4 * (40 + LYRICS.gap));
	});

	it('is wide enough for a word sung late in the bar to end in it', () => {
		// A half of "saints" and the gap in the bar's last eighth.
		expect(room(':1 3.3 | :2 r :4 r :8 r 3.3 { lyrics "saints" } |', 1)).toBe(
			8 * (30 + LYRICS.gap)
		);
		// One on the last sixteenth takes no more: it may hang over the bar line.
		expect(room(':1 3.3 | :2 r :4 r :8 r :16 r 3.3 { lyrics "saints" } |', 1)).toBe(
			8 * (30 + LYRICS.gap)
		);
	});

	it('is that of the line that needs the most', () => {
		const two = `:1 3.3 { lyrics 0 "a" lyrics 1 "longer" } |`;
		expect(room(two)).toBe(60 + LYRICS.gap);
	});
});

describe('placeLyrics', () => {
	const bar = (more: Partial<LyricBar>): LyricBar => ({
		left: 100,
		right: 300,
		duration: 3840,
		marks: [],
		words: [],
		...more
	});
	/** Ten pixels a letter. */
	const width = (text: string) => text.length * 10;

	it('centres a word on the beat it is sung on', () => {
		const words = placeLyrics(
			[
				{
					y: 50,
					bars: [
						bar({
							marks: [
								{ tick: 0, x: 120 },
								{ tick: 1920, x: 220 }
							],
							words: [
								{ tick: 0, text: 'Oh' },
								{ tick: 1920, text: 'when' }
							]
						})
					]
				}
			],
			width,
			1
		);
		expect(words).toEqual([
			{ x: 110, y: 50, text: 'Oh' },
			{ x: 200, y: 50, text: 'when' }
		]);
	});

	it('places a word between the beats of a track that plays other notes', () => {
		// The shown track plays one note at the start; the word falls half-way through the bar.
		const [word] = placeLyrics(
			[
				{
					y: 0,
					bars: [bar({ marks: [{ tick: 0, x: 100 }], words: [{ tick: 1920, text: 'go' }] })]
				}
			],
			width,
			1
		);
		expect(word.x).toBe(200 - 10);
	});

	it('moves the last words of a line back from its right edge', () => {
		const late = bar({
			marks: [
				{ tick: 0, x: 120 },
				{ tick: 1920, x: 250 },
				{ tick: 2880, x: 280 }
			],
			words: [
				{ tick: 0, text: 'go' },
				{ tick: 1920, text: 'march' },
				{ tick: 2880, text: 'ing' }
			]
		});
		// The last word ends at the edge, 300, and the one before it makes way.
		expect(placeLyrics([{ y: 0, bars: [late] }], width, 1).map((word) => word.x)).toEqual([
			110,
			270 - LYRICS.gap - 50,
			270
		]);
		// Only the line's edge counts: words may stand under the next bar.
		const next = bar({ left: 300, right: 400 });
		expect(placeLyrics([{ y: 0, bars: [late, next] }], width, 1).map((word) => word.x)).toEqual([
			110,
			225,
			275 + LYRICS.gap
		]);
	});

	it('pushes a word right of the one before it, and starts each line afresh', () => {
		const crowded = bar({
			marks: [
				{ tick: 0, x: 120 },
				{ tick: 480, x: 130 }
			],
			words: [
				{ tick: 0, text: 'march' },
				{ tick: 480, text: 'ing' }
			]
		});
		const words = placeLyrics(
			[
				{ y: 10, bars: [crowded] },
				{ y: 90, bars: [crowded] }
			],
			width,
			1
		);
		expect(words.map((word) => word.x)).toEqual([95, 145 + LYRICS.gap, 95, 145 + LYRICS.gap]);
		expect(words.map((word) => word.y)).toEqual([10, 10, 90, 90]);
	});
});
