import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { LYRICS, lyricStaff, placeLyrics, type LyricBar } from './lyrics';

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
