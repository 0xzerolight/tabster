import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { EMPTY_BAR_TICKS, narrowEmptyBars, widenBars } from './empty-bars';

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
