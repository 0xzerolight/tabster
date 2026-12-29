import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { programAt } from '#lib/player/program.js';
import { performAction, type EditorAction } from './actions';
import type { Editor } from './editor';
import { emptyBeat, newNote, type Score } from './model';
import { chordName } from './names';
import { techniquesOf } from './techniques';
import {
	describeBeat,
	describeScore,
	describeStaff,
	drumTex,
	editorFor,
	guitarTex,
	saved,
	serialised
} from './testing';

const { Instrument, Volume } = alphaTab.model.AutomationType;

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

describe('copy and paste selected beats', () => {
	const beatOf = (editor: Editor, bar: number, beat: number) =>
		editor.staff!.bars[bar].voices[0].beats[beat];

	/** Puts the caret on a beat (bar and beat from 0), and selects from there to another. */
	function select(editor: Editor, from: [number, number], to?: [number, number]): Editor {
		editor.place(beatOf(editor, ...from), 6);
		if (to) editor.place(beatOf(editor, ...to), undefined, true);
		return editor;
	}

	const copy = (editor: Editor) => performAction(editor, 'copy', { variant: null });
	const cut = (editor: Editor) => performAction(editor, 'cut', { variant: null });
	const paste = (editor: Editor) => performAction(editor, 'paste');
	/** The frets of each copied beat, with its duration. */
	const copied = (editor: Editor) =>
		editor.clipboard?.beats?.map(
			(beat) => `${beat.duration}:${beat.notes.map((note) => note.fret).join(' ')}`
		);

	const TWO = guitarTex(':4 0.1 1.1 :8 3.1 5.1 :4 r | :4 7.1 (8.2 9.3) r 10.1');

	it('goes in before the caret, again and again, and undoes', () => {
		const editor = select(editorFor(TWO), [0, 1], [0, 2]);
		const before = serialised(editor.score);
		expect(copy(editor)).toBeNull();
		expect(editor.clipboard?.beats).toHaveLength(2);
		expect(serialised(editor.score)).toBe(before);
		// The copy stays as it was when the notes it was made of change.
		editor.run('setDuration', 16);
		editor.undo();

		expect(paste(select(editor, [1, 1]))).toMatchObject({ caret: { bar: 1, beat: 3 } });
		expect(paste(editor)).toMatchObject({ caret: { bar: 1, beat: 5 } });
		expect(bars(editor.score)[1]).toBe('4:7.1, 4:1.1, 8:3.1, 4:1.1, 8:3.1, 4:8.2 9.3, 4:r, 4:10.1');
		const after = serialised(editor.score);
		editor.undo();
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
		editor.redo();
		editor.redo();
		expect(serialised(editor.score)).toBe(after);
		expect(describeScore(saved(editor.score))).toBe(describeScore(editor.score));
	});

	it('goes in place of a rest or an empty bar, and the caret on to the next bar', () => {
		const editor = select(editorFor(guitarTex(':4 0.1 1.1 3.1 r | :1 r | 7.1')), [1, 0]);
		editor.run('deleteBeat');
		copy(select(editor, [0, 0], [0, 2]));
		select(editor, [0, 3]);
		expect(paste(editor)?.caret).toMatchObject({ bar: 1, beat: 0 });
		expect(paste(editor)?.caret).toMatchObject({ bar: 2, beat: 0 });
		expect(describeScore(editor.score)).toBe(
			'4:0.1, 4:1.1, 4:3.1, 4:0.1, 4:1.1, 4:3.1 | 4:0.1, 4:1.1, 4:3.1 | 1:7.1'
		);
		// With nothing after it, the caret stays on the last pasted beat.
		select(editor, [2, 0]).run('rest');
		expect(paste(editor)?.caret).toMatchObject({ bar: 2, beat: 2 });
	});

	/** The only bar with its two notes and, after them, a copy of both. */
	function pastedAtEnd(tex = ':8 1.1 2.1'): Editor {
		const editor = select(editorFor(guitarTex(tex)), [0, 0], [0, 1]);
		copy(editor);
		select(editor, [0, 1]);
		performAction(editor, 'right');
		paste(editor);
		return editor;
	}

	it('goes in after the last paste at the end of the song, each one undo', () => {
		const editor = pastedAtEnd();
		const twice = '8:1.1, 8:2.1, 8:1.1, 8:2.1';
		expect(describeScore(editor.score)).toBe(twice);
		expect(paste(editor)?.caret).toMatchObject({ bar: 0, beat: 5 });
		expect(paste(editor)?.caret).toMatchObject({ bar: 0, beat: 7 });
		expect(describeScore(editor.score)).toBe(`${twice}, ${twice}`);
		editor.undo();
		expect(describeScore(editor.score)).toBe(`${twice}, 8:1.1, 8:2.1`);
		editor.undo();
		expect(describeScore(editor.score)).toBe(twice);
		editor.redo();
		editor.redo();
		expect(describeScore(editor.score)).toBe(`${twice}, ${twice}`);
		// A copy that ends with a rest keeps it.
		const rests = pastedAtEnd(':8 1.1 r');
		paste(rests);
		expect(describeScore(rests.score)).toBe('8:1.1, 8:r, 8:1.1, 8:r, 8:1.1, 8:r');
	});

	it('goes in before the last beat again once anything else is done', () => {
		const before = '8:1.1, 8:2.1, 8:1.1, 8:1.1, 8:2.1, ';
		const pasted = (...doing: ((editor: Editor) => unknown)[]) => {
			const editor = pastedAtEnd();
			for (const each of doing) each(editor);
			paste(editor);
			return describeScore(editor.score);
		};
		const key = (action: EditorAction, value?: number) => (editor: Editor) =>
			performAction(editor, action, { value, time: 0 });
		expect(pasted(key('left'), key('right'))).toBe(`${before}8:2.1`);
		expect(pasted(key('down'))).toBe(`${before}8:2.1`);
		expect(pasted(key('fret', 5))).toBe(`${before}8:5.1`);
		expect(pasted(key('duration', 4))).toBe(`${before}4:2.1`);
		expect(pasted(key('dot'), key('undo'))).toBe(`${before}8:2.1`);
		// A paste before a last beat that was there already leaves nothing to go on from.
		const editor = select(editorFor(TWO), [0, 0], [0, 1]);
		copy(editor);
		paste(select(editor, [1, 3]));
		paste(editor);
		expect(bars(editor.score)[1]).toBe('4:7.1, 4:8.2 9.3, 4:r, 4:0.1, 4:1.1, 4:0.1, 4:1.1, 4:10.1');
	});

	it('goes over what is selected, more or fewer beats, over a bar line too', () => {
		const editor = select(editorFor(TWO), [0, 2], [0, 3]);
		copy(editor);
		select(editor, [1, 0], [1, 2]);
		expect(paste(editor)?.caret).toMatchObject({ bar: 1, beat: 2 });
		expect(editor.selection).toBeNull();
		expect(bars(editor.score)[1]).toBe('8:3.1, 8:5.1, 4:10.1');
		editor.undo();
		const before = serialised(editor.score);
		paste(select(editor, [0, 4], [1, 3]));
		expect(describeScore(editor.score)).toBe('4:0.1, 4:1.1, 8:3.1, 8:5.1, 8:3.1, 8:5.1 | 1:e');
		expect(editor.caret).toMatchObject({ bar: 1, beat: 0 });
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
	});

	it('leaves empty bars out, and with nothing else keeps the last copy', () => {
		const editor = editorFor(guitarTex(':4 0.1 1.1 3.1 5.1 | :1 r | :1 r | :2 7.1 8.1'));
		for (const bar of [1, 2]) select(editor, [bar, 0]).run('deleteBeat');
		copy(select(editor, [0, 3], [3, 0]));
		expect(copied(editor)).toEqual(['4:5', '2:7']);
		select(editor, [1, 0], [2, 0]);
		copy(editor);
		expect(cut(editor)).toBeNull();
		expect(editor.clipboard?.beats).toHaveLength(2);
		paste(editor);
		expect(describeScore(editor.score)).toBe(
			'4:0.1, 4:1.1, 4:3.1, 4:5.1 | 4:5.1, 2:7.1 | 1:e | 2:7.1, 2:8.1'
		);
	});

	it('leaves rests when cut, still selected to paste over, as one step', () => {
		const editor = select(editorFor(TWO), [0, 1], [1, 0]);
		const before = serialised(editor.score);
		cut(editor);
		expect(describeScore(editor.score)).toBe(
			'4:0.1, 4:r, 8:r, 8:r, 4:r | 4:r, 4:8.2 9.3, 4:r, 4:10.1'
		);
		expect(editor.selectedBeats).toHaveLength(5);
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
		expect(copied(editor)).toEqual(['4:1', '8:3', '8:5', '4:', '4:7']);
	});

	it('is of bars without a selection, one clipboard for both', () => {
		const editor = select(editorFor(TWO), [0, 0], [0, 1]);
		copy(editor);
		copy(select(editor, [0, 0]));
		expect(editor.clipboard?.bars).toHaveLength(1);
		expect(editor.clipboard?.beats).toBeUndefined();
		paste(select(editor, [1, 0]));
		expect(bars(editor.score)[1]).toBe(bars(editor.score)[0]);
	});

	/** The instruments a bar's beats change to ('' for none). */
	const programs = (editor: Editor, bar: number) =>
		editor.staff!.bars[bar].voices[0].beats.map((beat) =>
			beat.automations.map((each) => each.value).join()
		);

	it('keeps the instrument changes of the beats it goes over or before', () => {
		const tex = guitarTex(
			':4 0.1 1.1 3.1 5.1 | 7.1 8.1{instrument 30} 7.1 8.1 | 9.1{instrument 40} r r r'
		);
		const editor = select(editorFor(tex), [0, 0], [0, 1]);
		const before = serialised(editor.score);
		copy(editor);
		const undone = () => {
			editor.undo();
			expect(serialised(editor.score)).toBe(before);
		};
		paste(select(editor, [1, 1], [1, 2]));
		expect(programs(editor, 1)).toEqual(['', '30', '', '']);
		undone();
		// Those of a later bar stay in it.
		paste(select(editor, [1, 0], [2, 0]));
		expect(programs(editor, 1)).toEqual(['30', '']);
		expect(programs(editor, 2)).toEqual(['40', '', '']);
		undone();
		paste(select(editor, [2, 0]));
		expect(programs(editor, 2)).toEqual(['40', '', '', '', '', '']);
		undone();
		paste(select(editor, [1, 1]));
		expect(programs(editor, 1)).toEqual(['', '', '', '30', '', '']);
		undone();
		// The copy brings none of its own.
		copy(select(editor, [2, 0], [2, 1]));
		paste(select(editor, [0, 2]));
		expect(programs(editor, 0)).toEqual(['25', '', '', '', '', '']);
		undone();
		// In an empty bar the change was on its placeholder.
		select(editor, [2, 0], [2, 3]).run('deleteBeat');
		expect(programs(editor, 2)).toEqual(['40']);
		paste(editor);
		expect(programs(editor, 2)).toEqual(['40', '']);
	});

	it('leaves the changes of the bars after a bar line in them', () => {
		const tex = guitarTex(
			':4 1.1 2.1 3.1 4.1 | 5.1{instrument 30 volume 8} 6.1 7.1{instrument 33} 8.1 | 1.1{instrument 40} 2.1 3.1 4.1'
		);
		const editor = select(editorFor(tex), [0, 0], [0, 1]);
		const before = serialised(editor.score);
		const played = (score: Score) =>
			score.tracks[0].staves[0].bars.map((bar) => bar.voices[0].beats.map(programAt).join(' '));
		const undone = () => {
			editor.undo();
			expect(serialised(editor.score)).toBe(before);
		};
		copy(editor);

		paste(select(editor, [0, 2], [1, 0]));
		expect(describeScore(editor.score)).toBe(
			'4:1.1, 4:2.1, 4:1.1, 4:2.1 | 4:6.1, 4:7.1, 4:8.1 | 4:1.1, 4:2.1, 4:3.1, 4:4.1'
		);
		expect(played(editor.score)).toEqual(['25 25 25 25', '30 33 33', '40 40 40 40']);
		const [{ automations }] = editor.staff!.bars[1].voices[0].beats;
		expect(automations.map(({ type }) => type).sort()).toEqual([Volume, Instrument].sort());
		undone();

		// On the beat left there its own change counts, not the one before it.
		paste(select(editor, [0, 2], [1, 1]));
		expect(programs(editor, 1)[0]).toContain('33');
		undone();

		// A bar left empty has them on its placeholder, the last of each kind.
		paste(select(editor, [0, 2], [2, 0]));
		expect(describeScore(editor.score)).toBe(
			'4:1.1, 4:2.1, 4:1.1, 4:2.1 | 1:e | 4:2.1, 4:3.1, 4:4.1'
		);
		expect(played(editor.score)).toEqual(['25 25 25 25', '33', '40 40 40']);
		expect(played(saved(editor.score))).toEqual(played(editor.score));
		undone();
	});

	it('takes techniques and chords into a track with other strings', () => {
		const editor = editorFor(guitarTex(':4 0.1{v} 2.2 3.5 5.6'));
		editor.setChord('Am7');
		copy(select(editor, [0, 0], [0, 2]));
		editor.addTrack({ name: 'Bass', instrument: 33, tuning: [28, 33, 38, 43], capo: 0 });
		at(editor, 0, 1);
		const before = serialised(editor.score);
		paste(editor);
		expect(bars(editor.score, 1)).toEqual(['4:0.1, 4:2.2, 4:r']);
		const beat = beatOf(editor, 0, 0);
		expect(techniquesOf(beat, beat.notes[0])).toEqual(['vibrato:slight']);
		expect(chordName(beat)).toBe('Am7');
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
	});

	it('takes hits to the same pieces of another drum track, and into no guitar', () => {
		const editor = editorFor(`${drumTex(':4 38 (42 63) 36 38')}
\\track "Other" { instrument percussion } \\staff { score } :4 36 36 36 36
\\track "Guitar" { instrument acousticguitarsteel } \\staff { tabs } :4 0.1 0.1 0.1 0.1`);
		const before = serialised(editor.score);
		copy(select(editor, [0, 0], [0, 1]));
		paste(at(editor, 0, 1));
		expect(bars(editor.score, 1)).toEqual(['4:38, 4:42 63, 4:36, 4:36, 4:36, 4:36']);
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
		expect(paste(at(editor, 0, 2))).toBeNull();
	});
});
