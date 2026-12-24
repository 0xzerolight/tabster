import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import type { Editor } from './editor';
import { emptyBeat, newNote, type Score } from './model';
import { describeBeat, describeScore, describeStaff, editorFor, guitarTex } from './testing';

const ode = () => editorFor(fixtureText('ode-to-joy'));

function at(editor: Editor, bar: number, track = editor.caret.track): Editor {
	editor.setTrack(track);
	editor.caret = { ...editor.caret, bar, beat: 0 };
	return editor;
}

/** Every track's bars, so a change in another track shows. */
const everything = (score: Score) =>
	score.tracks.map((track) => `${track.staves[0].bars.length}: ${describeStaff(track.staves[0])}`);

const bars = (score: Score, track = 0) => describeScore(score, track).split(' | ');

/** Draws the first track without a page; the error, if there is one. */
function draw(score: Score): Error | null {
	const settings = new alphaTab.Settings();
	settings.core.engine = 'svg';
	settings.core.enableLazyLoading = false;
	const renderer = new alphaTab.rendering.ScoreRenderer(settings);
	renderer.width = 900;
	let problem: Error | null = null;
	renderer.error.on((error) => (problem = error));
	renderer.renderScore(score, [0]);
	return problem;
}

describe('copy and paste bars', () => {
	it('pastes the selected bars over the caret bar and those after it, and undoes it', () => {
		const editor = ode();
		const before = everything(editor.score);
		const original = bars(editor.score);
		expect(editor.copyBars({ start: 0, end: 1 })).toBe(true);
		expect(editor.clipboard?.bars).toHaveLength(2);
		// Copying changes nothing.
		expect(everything(editor.score)).toEqual(before);

		const change = at(editor, 4).pasteBars()!;
		expect(change.firstBar).toBe(1);
		expect(change.caret).toMatchObject({ bar: 4, beat: 0 });
		const pasted = bars(editor.score);
		expect(pasted.slice(4, 6)).toEqual(original.slice(0, 2));
		expect(pasted.slice(6)).toEqual(original.slice(6));
		expect(everything(editor.score).slice(1)).toEqual(before.slice(1));

		editor.undo();
		expect(everything(editor.score)).toEqual(before);
		editor.redo();
		expect(bars(editor.score)).toEqual(pasted);
	});

	it('copies the caret bar without a selection, and pastes it again and again', () => {
		const editor = at(ode(), 2);
		editor.copyBars(null);
		const third = bars(editor.score)[2];
		at(editor, 0).pasteBars();
		at(editor, 1).pasteBars();
		expect(bars(editor.score).slice(0, 3)).toEqual([third, third, third]);
	});

	it('adds bars to every track when the paste runs past the end', () => {
		const editor = ode();
		const before = everything(editor.score);
		editor.copyBars({ start: 0, end: 2 });
		at(editor, 7).pasteBars();
		expect(editor.score.masterBars).toHaveLength(10);
		expect(bars(editor.score).slice(7)).toEqual(bars(editor.score).slice(0, 3));
		for (const track of [1, 2]) {
			expect(editor.score.tracks[track].staves[0].bars).toHaveLength(10);
		}
		expect(bars(editor.score, 1).slice(8)).toEqual(['1:e', '1:e']);
		editor.undo();
		expect(everything(editor.score)).toEqual(before);
		editor.redo();
		expect(editor.score.masterBars).toHaveLength(10);
	});

	it('cuts bars: copies them and leaves them empty', () => {
		const editor = ode();
		const original = bars(editor.score);
		const change = at(editor, 1).cutBars({ start: 1, end: 2 })!;
		expect(change.firstBar).toBe(0);
		expect(bars(editor.score).slice(1, 3)).toEqual(['1:e', '1:e']);
		expect(editor.score.tracks[1].staves[0].bars[1].voices[0].beats[0].isEmpty).toBe(false);
		at(editor, 5).pasteBars();
		expect(bars(editor.score).slice(5, 7)).toEqual(original.slice(1, 3));
		editor.undo();
		editor.undo();
		expect(bars(editor.score)).toEqual(original);
		// Cutting empty bars changes nothing, but still copies them.
		editor.cutBars({ start: 1, end: 2 });
		expect(editor.cutBars({ start: 1, end: 2 })).toBeNull();
		expect(editor.clipboard?.bars).toHaveLength(2);
	});

	it('keeps strings counted from the top in a track with fewer strings', () => {
		const editor = editorFor(guitarTex(':4 0.1 2.2 3.5 5.6'));
		editor.copyBars(null);
		editor.addTrack({ name: 'Bass', instrument: 33, tuning: [28, 33, 38, 43], capo: 0 });
		at(editor, 0, 1).pasteBars();
		// Strings 5 and 6 of the guitar are not on the bass.
		expect(bars(editor.score, 1)).toEqual(['4:0.1, 4:2.2, 4:r, 4:r']);
	});

	it('empties the voices the copy does not have, and undo brings them back', () => {
		const editor = editorFor(guitarTex(':4 0.1 0.1 0.1 0.1 | :4 1.1 1.1 1.1 1.1'));
		const bar = editor.score.tracks[0].staves[0].bars[1];
		const second = new alphaTab.model.Voice();
		const beat = emptyBeat();
		beat.isEmpty = false;
		beat.addNote(newNote(1, 7));
		second.addBeat(beat);
		bar.addVoice(second);
		editor.copyBars(null);
		at(editor, 1).pasteBars();
		expect(bar.voices).toHaveLength(2);
		expect(bar.voices[1].beats.map(describeBeat)).toEqual(['1:e']);
		editor.undo();
		expect(bar.voices[1].beats.map(describeBeat)).toEqual(['1:7.6']);

		// A copy with two voices adds the second to a bar that has one.
		editor.copyBars({ start: 1, end: 1 });
		at(editor, 0).pasteBars();
		const first = editor.score.tracks[0].staves[0].bars[0];
		expect(first.voices).toHaveLength(2);
		editor.undo();
		expect(first.voices).toHaveLength(1);
	});

	it('pastes slurred notes without half a slur, which standard notation cannot draw', () => {
		const editor = editorFor(guitarTex(':4 3.1{slur s1} 5.1 7.1{slur s1} r | :1 r | :1 r'));
		const staff = editor.score.tracks[0].staves[0];
		staff.showStandardNotation = true;
		editor.copyBars(null);
		at(editor, 1).pasteBars();
		expect(draw(editor.score)).toBeNull();
		expect(staff.bars[1].voices[0].beats[2].notes[0].isSlurDestination).toBe(false);

		// The copied bar keeps its slur, also when it is cut and that is undone.
		const slur = () => staff.bars[0].voices[0].beats[0].notes[0].slurDestination;
		at(editor, 0).cutBars(null);
		editor.undo();
		expect(slur()).toBe(staff.bars[0].voices[0].beats[2].notes[0]);
		expect(slur()?.isSlurDestination).toBe(true);
		expect(draw(editor.score)).toBeNull();
	});

	it('does not paste a guitar’s bars into drums, or a drum track’s into a guitar', () => {
		const editor = at(ode(), 0, 0);
		const before = everything(editor.score);
		editor.copyBars(null);
		expect(at(editor, 0, 2).pasteBars()).toBeNull();
		editor.copyBars(null);
		expect(at(editor, 0, 0).pasteBars()).toBeNull();
		expect(everything(editor.score)).toEqual(before);
	});
});

describe('paste from a track with more voices', () => {
	// Lead has a second voice; Rhythm has one.
	const tex = String.raw`\title "Paste" \tempo 100
\track "Lead" { instrument acousticguitarsteel }
\staff { tabs }
\tuning (E4 B3 G3 D3 A2 E2)
\voice
:4 0.1 1.2 2.3 3.4 | :4 0.1 1.2 2.3 3.4 | :4 0.1 1.2 2.3 3.4
\voice
:1 0.6 | :1 0.5 | :1 0.6
\track "Rhythm" { instrument acousticguitarsteel }
\staff { tabs }
\tuning (E4 B3 G3 D3 A2 E2)
:1 3.6 | :1 5.6 | :1 7.6`;

	const voiceCounts = (score: Score, track: number) =>
		score.tracks[track].staves[0].bars.map((bar) => bar.voices.length);
	const exportable = (score: Score) =>
		new alphaTab.exporter.Gp7Exporter().export(score, null).byteLength > 0;

	it('gives every bar of the staff the extra voice, and undo takes it away again', () => {
		const editor = editorFor(tex);
		const rhythm = describeScore(editor.score, 1);
		editor.copyBars({ start: 0, end: 0 });
		expect(at(editor, 0, 1).pasteBars()).not.toBeNull();
		expect(voiceCounts(editor.score, 1)).toEqual([2, 2, 2]);
		expect(bars(editor.score, 1)).toEqual(['4:0.1, 4:1.2, 4:2.3, 4:3.4', '1:5.6', '1:7.6']);
		expect(editor.score.tracks[1].staves[0].bars[0].voices[1].beats.map(describeBeat)).toEqual([
			'1:0.6'
		]);
		expect(exportable(editor.score)).toBe(true);

		editor.undo();
		expect(voiceCounts(editor.score, 1)).toEqual([1, 1, 1]);
		expect(describeScore(editor.score, 1)).toBe(rhythm);
		expect(exportable(editor.score)).toBe(true);
		editor.redo();
		expect(voiceCounts(editor.score, 1)).toEqual([2, 2, 2]);
		expect(exportable(editor.score)).toBe(true);
	});

	it('gives bars added at the end the extra voice too', () => {
		const editor = editorFor(tex);
		editor.copyBars({ start: 0, end: 1 });
		at(editor, 2, 1).pasteBars();
		expect(voiceCounts(editor.score, 1)).toEqual([2, 2, 2, 2]);
		expect(voiceCounts(editor.score, 0)).toEqual([2, 2, 2, 2]);
		expect(exportable(editor.score)).toBe(true);
		editor.undo();
		expect(voiceCounts(editor.score, 1)).toEqual([1, 1, 1]);
		expect(editor.score.masterBars).toHaveLength(3);
	});
});
