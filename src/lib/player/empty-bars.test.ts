import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { EMPTY_BAR_TICKS, narrowEmptyBars, widenBars, withFileWidths } from './empty-bars';
import { applyNotation } from './notation';
import { drawn, wordWidth } from './testing';

const load = () => alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('saints'));
const beatsOf = (score: alphaTab.model.Score, track: number, bar: number) =>
	score.tracks[track].staves[0].bars[bar].voices[0].beats;
const overrides = (score: alphaTab.model.Score, track: number) =>
	score.tracks[track].staves[0].bars.map((bar) => bar.voices[0].beats[0].overrideDisplayDuration);

describe('narrowEmptyBars', () => {
	it('gives the bars a track rests through a short note’s width and leaves the others', () => {
		const score = load();
		narrowEmptyBars(score);
		// The lead guitar rests in bars 3 and 4.
		expect(overrides(score, 0)).toEqual([
			undefined,
			undefined,
			EMPTY_BAR_TICKS,
			EMPTY_BAR_TICKS,
			undefined,
			undefined,
			undefined,
			undefined
		]);
		expect(overrides(score, 1).every((override) => override === undefined)).toBe(true);
	});

	it('keeps room for the words sung in a bar the shown track rests through', () => {
		// The rhythm guitar rests through bar 1 ("Oh when the") and bar 3, which has no words.
		const score = load();
		for (const bar of [0, 2]) {
			const [beat] = beatsOf(score, 1, bar);
			for (const note of [...beat.notes]) beat.removeNote(note);
			beatsOf(score, 1, bar).splice(1);
		}
		score.finish(new alphaTab.Settings());
		narrowEmptyBars(score, (text) => text.length * 10);
		const [sung, , silent] = overrides(score, 1);
		expect(sung).toBeGreaterThan(EMPTY_BAR_TICKS * 10);
		expect(silent).toBe(EMPTY_BAR_TICKS);
		// Without the words (print, two revisions compared) it is as narrow as the other.
		narrowEmptyBars(score);
		expect(overrides(score, 1)[0]).toBe(EMPTY_BAR_TICKS);
	});

	it('leaves playback alone: the rests keep their length', () => {
		const score = load();
		const before = beatsOf(score, 0, 2).map((beat) => beat.playbackDuration);
		narrowEmptyBars(score);
		expect(beatsOf(score, 0, 2).map((beat) => beat.playbackDuration)).toEqual(before);
	});

	it('shares the width among the rests of a bar', () => {
		const score = load();
		const bar = score.tracks[0].staves[0].bars[2];
		const second = new alphaTab.model.Beat();
		second.isEmpty = false;
		bar.voices[0].addBeat(second);
		narrowEmptyBars(score);
		expect(bar.voices[0].beats.map((beat) => beat.overrideDisplayDuration)).toEqual([
			EMPTY_BAR_TICKS / 2,
			EMPTY_BAR_TICKS / 2
		]);
	});

	it('gives a bar that got notes its width back', () => {
		const score = load();
		narrowEmptyBars(score);
		const [rest] = beatsOf(score, 0, 2);
		const note = new alphaTab.model.Note();
		note.fret = 3;
		note.string = 2;
		rest.addNote(note);
		score.finish(new alphaTab.Settings());
		narrowEmptyBars(score);
		expect(rest.overrideDisplayDuration).toBeUndefined();
	});

	it('keeps a display length the file set and never takes it off', () => {
		const score = load();
		const [rest] = beatsOf(score, 0, 2);
		rest.overrideDisplayDuration = 480;
		narrowEmptyBars(score);
		expect(rest.overrideDisplayDuration).toBe(480);
		widenBars(score);
		expect(rest.overrideDisplayDuration).toBe(480);
	});
});

describe('a bar of long notes under many words', () => {
	const words = (count: number) =>
		Array.from({ length: count }, () => '3.3 { lyrics "everything" }').join(' ');
	/** Two tracks: a voice, and strings (or the notes given) holding notes under it. */
	const song = (bars: number, held = ':1 3.3', count = 8) =>
		alphaTab.importer.ScoreLoader.loadAlphaTex(`
			\\track "Voice" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
			${`:8 ${words(count)} | `.repeat(bars)}
			\\track "Strings" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
			${`${held} | `.repeat(bars)}
		`);

	it('is as wide as they need, so none runs off the page', () => {
		const score = song(8);
		applyNotation(score, 'tab');
		narrowEmptyBars(score, wordWidth);
		for (const width of [1100, 600]) {
			const { overlay } = drawn(score, { track: 1, width });
			expect(overlay.lyrics).toHaveLength(64);
			for (const { x, text } of overlay.lyrics) {
				expect(x + wordWidth(text)).toBeLessThanOrEqual(width - 20 + 1);
			}
		}
	});

	it('keeps its notes in step: every length of the bar grows alike', () => {
		const score = song(1, ':2 3.3 :4 3.3 3.3');
		narrowEmptyBars(score, wordWidth);
		const lengths = beatsOf(score, 1, 0).map((beat) => beat.overrideDisplayDuration!);
		expect(lengths[0]).toBeGreaterThan(1920);
		expect(lengths).toEqual([lengths[0], lengths[0] / 2, lengths[0] / 2]);
	});

	it('grows at its end alone where notes before it are beamed', () => {
		// alphaTab beams by the lengths it is given.
		const score = song(8, ':8 3.3 3.3 3.3 3.3 :2 r');
		applyNotation(score, 'both');
		narrowEmptyBars(score, wordWidth);
		const lengths = beatsOf(score, 1, 0).map((beat) => beat.overrideDisplayDuration);
		expect(lengths.slice(0, 4)).toEqual([undefined, undefined, undefined, undefined]);
		expect(lengths[4]).toBeGreaterThan(1920);
		for (const { x, text } of drawn(score, { track: 1, width: 600 }).overlay.lyrics) {
			expect(x + wordWidth(text)).toBeLessThanOrEqual(581);
		}
	});

	it('is left alone where the words fit, where only beamed notes are, and without words', () => {
		const natural = (score: alphaTab.model.Score, track: number) =>
			expect(overrides(score, track).every((override) => override === undefined)).toBe(true);
		const short = song(2, ':1 3.3', 1);
		narrowEmptyBars(short, wordWidth);
		natural(short, 1);
		const beamed = song(2, ':8 3.3 3.3 3.3 3.3 3.3 3.3 3.3 3.3');
		narrowEmptyBars(beamed, wordWidth);
		natural(beamed, 1);
		const score = song(2);
		narrowEmptyBars(score, wordWidth);
		expect(overrides(score, 1)[0]).toBeGreaterThan(3840);
		narrowEmptyBars(score);
		natural(score, 1);
	});

	it('is played as written, also from a copy of the score', () => {
		const score = song(1);
		narrowEmptyBars(score, wordWidth);
		const { JsonConverter } = alphaTab.model;
		const copy = () =>
			beatsOf(
				JsonConverter.jsObjectToScore(
					withFileWidths(score, () => JsonConverter.scoreToJsObject(score)),
					new alphaTab.Settings()
				),
				1,
				0
			)[0];
		const [held] = beatsOf(score, 1, 0);
		const wide = held.overrideDisplayDuration;
		expect(copy().playbackDuration).toBe(3840);
		expect(held.overrideDisplayDuration).toBe(wide);
		// A length of the file's own (MusicXML) comes back.
		widenBars(score);
		held.overrideDisplayDuration = 3840;
		narrowEmptyBars(score, wordWidth);
		expect(held.overrideDisplayDuration).toBe(wide);
		widenBars(score);
		expect(held.overrideDisplayDuration).toBe(3840);
	});
});

describe('widenBars', () => {
	it('takes every narrowing off, for editing', () => {
		const score = load();
		narrowEmptyBars(score);
		widenBars(score);
		expect(overrides(score, 0).every((override) => override === undefined)).toBe(true);
		// And narrows again afterwards.
		narrowEmptyBars(score);
		expect(overrides(score, 0)[2]).toBe(EMPTY_BAR_TICKS);
	});
});
