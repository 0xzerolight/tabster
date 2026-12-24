// Undo and redo across the two kinds of edit: note commands, undone from copies
// of the bars around the caret, and steps that change the score's shape. Undoing
// the first kind puts new beat and note objects into the score, so nothing may
// depend on the old ones.

import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { exportGp7 } from '#lib/player/gp7.js';
import { fixtureText } from '#lib/server/testing.js';
import { standardTuning } from '#lib/tunings.js';
import { performAction, type ActionInput, type EditorAction } from './actions';
import { Editor } from './editor';
import type { Score } from './model';
import { describeScore, editorFor, guitarTex, loadTex } from './testing';
import { instrumentChangeAt, trackSpecOf } from './tracks';

const settings = new alphaTab.Settings();

/**
 * Reads a score beside one being edited. alphaTab numbers beats and notes from 0
 * again for every score it reads, and its Guitar Pro writer goes by those
 * numbers: without putting the counters back, the next edit would reuse some.
 */
function beside<T>(read: () => T): T {
	const { Note, Beat, Voice, Bar } = alphaTab.model as unknown as Record<
		string,
		Record<string, number>
	>;
	const ids = [
		Note.globalNoteId,
		Beat._globalBeatId,
		Voice._globalVoiceId,
		Bar._globalBarId
	] as const;
	try {
		return read();
	} finally {
		[Note.globalNoteId, Beat._globalBeatId, Voice._globalVoiceId, Bar._globalBarId] = ids;
	}
}

/** The score saved as the draft is (which throws when a note is on no string) and opened again. */
const reopened = (score: Score) =>
	alphaTab.importer.ScoreLoader.loadScoreFromBytes(exportGp7(score, settings), settings);

/** What the edited score is when it is opened again. */
const saved = (score: Score) => beside(() => reopened(score));

/** An editor on a tab that was saved once, as most are when they are edited. */
const savedEditor = (tex: string) => new Editor(reopened(loadTex(tex)), settings, 0);

/** The score as alphaTab serialises it, without the ids of the objects. */
function serialised(score: Score): string {
	return JSON.stringify(
		JSON.parse(alphaTab.model.JsonConverter.scoreToJson(score)),
		(key, value: unknown) => (key === 'id' || key.endsWith('noteid') ? undefined : value)
	);
}

function at(editor: Editor, bar: number, beat = 0, track = editor.caret.track): Editor {
	if (track !== editor.caret.track) editor.setTrack(track);
	editor.caret = { ...editor.caret, bar, beat };
	return editor;
}

/** The programs a track plays, as "tick:program". */
function programs(score: Score, track = 0): string[] {
	const midi = new alphaTab.midi.MidiFile();
	const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midi, true);
	new alphaTab.midi.MidiFileGenerator(score, settings, handler).generate();
	const channel = score.tracks[track].playbackInfo.primaryChannel;
	return midi.events
		.filter((event) => event.type === alphaTab.midi.MidiEventType.ProgramChange)
		.map((event) => event as alphaTab.midi.ProgramChangeEvent)
		.filter((event) => event.channel === channel)
		.map((event) => `${event.tick}:${event.program}`);
}

const BAR = 3840;
const notesOf = (score: Score, bar: number, beat = 0) =>
	score.tracks[0].staves[0].bars[bar].voices[0].beats[beat].notes;

describe('undo after a note edit was undone', () => {
	const FIVE_BARS = guitarTex(':4 3.3 3.6 r r | 5.1 5.6 r r | 7.3 r r r | 8.3 r r r | 9.3 r r r');

	it('takes a track back to its strings, notes included', () => {
		for (const strings of [7, 5]) {
			const editor = savedEditor(FIVE_BARS);
			const before = serialised(editor.score);
			editor.editTrack({
				...trackSpecOf(editor.score.tracks[0]),
				tuning: standardTuning(strings === 7 ? 7 : 6).slice(strings === 7 ? 0 : 1)
			});
			const edited = serialised(editor.score);
			editor.typeDigit(1, 0);
			editor.undo();
			editor.undo();
			expect(serialised(editor.score)).toBe(before);
			expect(describeScore(saved(editor.score))).toBe(describeScore(editor.score));
			editor.redo();
			expect(serialised(editor.score)).toBe(edited);
		}
	});

	it('takes an instrument change back', () => {
		const editor = at(savedEditor(FIVE_BARS), 1);
		editor.setInstrumentChange(30);
		editor.typeDigit(9, 0);
		editor.undo();
		editor.undo();
		expect(instrumentChangeAt(editor.score.tracks[0], 1)).toBeNull();
		editor.redo();
		expect(instrumentChangeAt(editor.score.tracks[0], 1)).toBe(30);
	});

	it('cuts and pastes the same again on redo', () => {
		for (const action of ['cut', 'paste'] as const) {
			const editor = savedEditor(FIVE_BARS);
			editor.copyBars({ start: 1, end: 2 });
			performAction(editor, action);
			const after = serialised(editor.score);
			editor.typeDigit(9, 0);
			editor.undo();
			editor.undo();
			editor.redo();
			expect(serialised(editor.score)).toBe(after);
		}
	});
});

describe('undo of a bar change beside linked notes', () => {
	it('brings a tie back after its bar was deleted or moved away', () => {
		const editor = savedEditor(guitarTex(':1 3.1 | -.1 | 5.1 | 7.1'));
		const before = describeScore(editor.score);
		editor.deleteBar();
		expect(describeScore(editor.score)).toBe('1:3.1 | 1:5.1 | 1:7.1');
		editor.undo();
		expect(describeScore(editor.score)).toBe(before);

		for (let count = 0; count < 3; count++) editor.insertBar('after');
		expect(describeScore(editor.score)).toBe('1:3.1 | 1:e | 1:e | 1:e | 1:3.1 | 1:5.1 | 1:7.1');
		for (let count = 0; count < 3; count++) editor.undo();
		expect(describeScore(editor.score)).toBe(before);
	});

	it('brings hammer-ons and slides into a cut or deleted bar back, in every track', () => {
		const tex = `${guitarTex(':1 3.1{h} | 5.1 | 5.1{sl} | 7.1 | r | r | r')}
\\track "Second" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
:1 3.2{h} | 5.2 | 5.2{sl} | 7.2 | r | r | r`;
		for (const range of [
			{ start: 1, end: 1 },
			// Wider than the reach of a link.
			{ start: 1, end: 6 }
		]) {
			const editor = savedEditor(tex);
			const before = serialised(editor.score);
			at(editor, 1).cutBars(range);
			expect(notesOf(editor.score, 0)[0].isHammerPullOrigin).toBe(false);
			editor.undo();
			expect(notesOf(editor.score, 0)[0].isHammerPullOrigin).toBe(true);
			expect(serialised(editor.score)).toBe(before);
		}
		for (const bar of [1, 3]) {
			const editor = savedEditor(tex);
			const before = serialised(editor.score);
			at(editor, bar).deleteBar();
			editor.undo();
			expect(serialised(editor.score)).toBe(before);
		}
	});

	it('redraws from the first bar an arc into the changed bars can start in', () => {
		const tex = guitarTex(':1 r | r | r | r | 3.1{h} | 5.1 | 7.1 | r');
		for (const change of ['cut', 'paste', 'deleteBar'] as const) {
			const editor = at(savedEditor(tex), 7);
			editor.copyBars(null);
			expect(notesOf(editor.score, 4)[0].isHammerPullOrigin).toBe(true);
			at(editor, 5);
			expect(performAction(editor, change)?.firstBar).toBe(2);
			// The bars before it have new beats after undo, so they are drawn again as well.
			expect(editor.undo()?.firstBar).toBe(2);
			expect(editor.redo()?.firstBar).toBe(2);
		}
		// A slur can come from any bar.
		const slurred = guitarTex(':1 r | 3.1{slur s1} | r | r | r | r | r | 7.1{slur s1}');
		expect(at(editorFor(slurred), 7).cutBars(null)?.firstBar).toBe(1);
		expect(at(editorFor(slurred), 7).run('deleteBeat')?.firstBar).toBe(1);
	});

	it('brings a slur over the deleted bar back', () => {
		const editor = editorFor(guitarTex(':1 3.1{slur s1} | 5.1 | 7.1 | 8.1 | 9.1 | 7.1{slur s1}'));
		at(editor, 5).deleteBar();
		expect(notesOf(editor.score, 0)[0].slurDestination).toBeNull();
		editor.undo();
		expect(notesOf(editor.score, 0)[0].slurDestination).toBe(notesOf(editor.score, 5)[0]);
		expect(notesOf(editor.score, 5)[0].slurOrigin).toBe(notesOf(editor.score, 0)[0]);
	});
});

describe('pedal marks around a deleted bar', () => {
	const PEDALS = `\\track "Piano" { instrument acousticgrandpiano } \\staff { score }
BARS
\\track "Guitar" { instrument acousticguitarsteel } \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
:1 3.1 | 5.1 | 7.1 | 8.1 | 9.1`;
	const piano = (bars: string) =>
		editorFor(
			PEDALS.replace('BARS', () => bars),
			1
		);

	/** The marks of each bar of the piano: D down, H held, U up, and where in the bar. */
	const marks = (score: Score) =>
		score.tracks[0].staves[0].bars.map((bar) =>
			bar.sustainPedals.map((mark) => `${'DHU'[mark.pedalType]}${mark.ratioPosition}`).join(' ')
		);

	const LONG = String.raw`\spd 0 :1 C4 | C4 | \spu 0.5 C4 | \spd 0.25 \spu 0.75 C4 | \spd 0 \spu 1 C4`;

	it('lifts the pedal at the next bar when the bar with the mark goes', () => {
		const editor = piano(LONG);
		const before = serialised(editor.score);
		expect(marks(editor.score)).toEqual(['D0', 'H0', 'U0.5', 'D0.25 U0.75', 'D0 U1']);
		at(editor, 2).deleteBar();
		const after = ['D0', 'H0', 'U0 D0.25 U0.75', 'D0 U1'];
		expect(marks(editor.score)).toEqual(after);
		expect(marks(saved(editor.score))).toEqual(after);
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
		editor.redo();
		expect(marks(editor.score)).toEqual(after);
	});

	it('lifts and presses it again where the next bar starts with a mark', () => {
		const editor = piano(
			String.raw`\spd 0 :1 C4 | \spu 1 C4 | \spd 0 C4 | \spu 0.5 C4 | \spd 0 \spu 1 C4`
		);
		const before = serialised(editor.score);
		at(editor, 1).deleteBar();
		expect(marks(editor.score)).toEqual(['D0', 'U0 D0', 'U0.5', 'D0 U1']);
		expect(marks(saved(editor.score))).toEqual(marks(editor.score));
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
	});

	it('presses it at the next bar when it went down in the deleted one', () => {
		const editor = piano(LONG);
		const before = serialised(editor.score);
		editor.deleteBar();
		expect(marks(editor.score)).toEqual(['D0', 'U0.5', 'D0.25 U0.75', 'D0 U1']);
		editor.undo();
		expect(serialised(editor.score)).toBe(before);

		// Up right at the next bar: nothing of it is left.
		const short = piano(String.raw`:1 C4 | \spd 0.5 C4 | \spu 0 \spd 0.5 C4 | \spu 1 C4 | C4`);
		const whole = serialised(short.score);
		at(short, 1).deleteBar();
		expect(marks(short.score)).toEqual(['', 'D0.5', 'U1', '']);
		short.undo();
		expect(serialised(short.score)).toBe(whole);
	});

	it('leaves the marks alone when the pedal ends the bar as it began it', () => {
		const editor = piano(LONG);
		at(editor, 1).deleteBar();
		expect(marks(editor.score)).toEqual(['D0', 'U0.5', 'D0.25 U0.75', 'D0 U1']);
		at(editor, 2).deleteBar();
		expect(marks(editor.score)).toEqual(['D0', 'U0.5', 'D0 U1']);
		at(editor, 2).deleteBar();
		expect(marks(editor.score)).toEqual(['D0', 'U0.5']);
		editor.undo();
		editor.undo();
		editor.undo();
		expect(marks(editor.score)).toEqual(['D0', 'H0', 'U0.5', 'D0.25 U0.75', 'D0 U1']);
	});
});

describe('instrument, volume and balance changes stay with the bar', () => {
	const TWO = `\\title "Two" \\tempo 120
\\track "Bass" { instrument electricbassfinger } \\staff { tabs } \\tuning (G2 D2 A1 E1)
:4 3.1{volume 9 balance 3} 3.2 r r | 5.1 r r r | r.1 | r.1
\\track "Guitar" { instrument acousticguitarsteel } \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
:4 3.1 3.2 r r | 5.1 r r r | 6.1{instrument 30 volume 7} r r r | 7.1 r r r`;

	it('pastes bars without the changes of the track they were copied from', () => {
		// Before the first save: alphaTab's Guitar Pro files leave volume changes out.
		const editor = editorFor(TWO);
		editor.copyBars({ start: 0, end: 1 });
		const before = programs(editor.score, 1);
		at(editor, 1, 0, 1).pasteBars();
		expect(programs(editor.score, 1)).toEqual(before);
		expect(programs(saved(editor.score), 1)).toContain(`${2 * BAR}:30`);
		// Bar 3 keeps its own changes under the pasted notes.
		expect(
			editor.score.tracks[1].staves[0].bars[2].voices[0].beats[0].automations.map(
				({ type, value }) => [type, value]
			)
		).toEqual(
			expect.arrayContaining([
				[alphaTab.model.AutomationType.Instrument, 30],
				[alphaTab.model.AutomationType.Volume, 7]
			])
		);
		// Past the end of the score as well.
		at(editor, 3).pasteBars();
		expect(programs(editor.score, 1)).toEqual(before);
	});

	it('keeps an instrument change when its bar is cut or its beat deleted', () => {
		const tex = guitarTex(':4 3.1 5.1 r r | 5.1 7.1 r r | 7.1 r r r');
		for (const action of ['cut', 'deleteBeat'] as const) {
			const editor = at(savedEditor(tex), 1);
			editor.setInstrumentChange(30);
			performAction(editor, action);
			expect(instrumentChangeAt(editor.score.tracks[0], 1)).toBe(30);
			expect(programs(editor.score)).toContain(`${BAR}:30`);
			expect(programs(saved(editor.score))).toContain(`${BAR}:30`);
			editor.undo();
			expect(instrumentChangeAt(editor.score.tracks[0], 1)).toBe(30);
		}
	});

	it('keeps a change when the only beat of a bar is deleted or replaced', () => {
		const editor = at(savedEditor(guitarTex(':1 3.1 | 5.1 | 7.1')), 1);
		editor.setInstrumentChange(30);
		editor.run('deleteBeat');
		expect(describeScore(editor.score)).toBe('1:3.1 | 1:e | 1:7.1');
		expect(instrumentChangeAt(editor.score.tracks[0], 1)).toBe(30);
		editor.run('insertBeat');
		expect(describeScore(editor.score)).toBe('1:3.1 | 1:r | 1:7.1');
		expect(instrumentChangeAt(editor.score.tracks[0], 1)).toBe(30);
	});

	it('gives a change in the middle of a bar to the beat that plays next', () => {
		// As alphaTex and older Guitar Pro files have it.
		const tex = guitarTex(':4 3.1 5.1{instrument 30} 7.1 8.1{instrument 26} | 5.1 7.1 r r');
		const cut = editorFor(tex);
		cut.cutBars(null);
		expect(programs(cut.score).at(-1)).toBe('0:26');

		const last = at(editorFor(tex), 0, 3);
		last.run('deleteBeat');
		expect(programs(last.score)).toEqual(['0:25', '960:30', `${BAR}:26`]);
		at(last, 0, 1).run('deleteBeat');
		expect(programs(last.score)).toEqual(['0:25', '960:30', `${BAR}:26`]);
		// The change there already replaces the deleted one.
		at(last, 1, 0).setInstrumentChange(29);
		at(last, 0, 1).run('deleteBeat');
		expect(programs(last.score)).toEqual(['0:25', `${BAR}:29`]);
	});

	it('gives the changes of a deleted bar to the bar that takes its place', () => {
		const editor = at(savedEditor(guitarTex(':1 3.1 | 5.1 | 7.1 | 8.1')), 1);
		editor.setInstrumentChange(30);
		const before = serialised(editor.score);
		editor.typeDigit(9, 0);
		editor.deleteBar();
		for (const score of [editor.score, saved(editor.score)]) {
			expect(instrumentChangeAt(score.tracks[0], 1)).toBe(30);
			expect(programs(score)).toEqual(['0:25', `${BAR}:30`]);
		}
		const after = serialised(editor.score);
		editor.undo();
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
		editor.redo();
		editor.redo();
		expect(serialised(editor.score)).toBe(after);
		// A bar with a change of its own keeps that one.
		at(editor, 2).setInstrumentChange(27);
		at(editor, 1).deleteBar();
		expect(programs(editor.score)).toEqual(['0:25', `${BAR}:27`]);
	});

	it('gives the last change in a deleted bar on, of each kind and in every track', () => {
		const editor = at(editorFor(TWO), 0, 0, 1);
		editor.setInstrumentChange(26);
		editor.deleteBar();
		const changes = (track: number) =>
			editor.score.tracks[track].staves[0].bars[0].voices[0].beats[0].automations.map(
				({ type, value }) => [type, value]
			);
		const { Instrument, Volume, Balance } = alphaTab.model.AutomationType;
		expect(changes(0)).toEqual(
			expect.arrayContaining([
				[Instrument, 33],
				[Volume, 9],
				[Balance, 3]
			])
		);
		expect(changes(1)).toEqual([[Instrument, 26]]);

		const inside = editorFor(
			guitarTex(':4 3.1 5.1{instrument 30} 7.1 8.1{instrument 26} | 5.1 7.1 r r')
		);
		inside.deleteBar();
		expect(programs(inside.score).at(-1)).toBe('0:26');
	});

	it('gives a track a new instrument up to its first change', () => {
		const editor = savedEditor(guitarTex(':1 3.1 | 5.1 | 7.1 | 8.1'));
		editor.insertBar('before');
		at(editor, 3).setInstrumentChange(27);
		const before = programs(editor.score);
		editor.editTrack({ ...trackSpecOf(editor.score.tracks[0]), instrument: 30 });
		for (const score of [editor.score, saved(editor.score)]) {
			const played = programs(score);
			expect(played.filter((each) => each.endsWith(':25'))).toEqual([]);
			expect(played.at(-1)).toBe(`${3 * BAR}:27`);
		}
		editor.undo();
		expect(programs(editor.score)).toEqual(before);
	});
});

describe('note edits mixed with every kind of step', () => {
	const RICH = `${guitarTex(`:8 5.2{h} 7.2 8.2{sl} 5.2 :4 5.3{lr} 7.3{b (0 4)} |
:8 {tu 3} 5.2{pm} 5.2{pm} 5.2{pm} :4 5.6 (5.2{t} 5.3).2 r | :2 7.1{v} -.1{h} | :2 5.1{instrument 30} -.6 | :1 3.6 | -.6 | -.6{sl} | 5.6`)}
\\track "Rhythm" { instrument electricbassfinger } \\staff { tabs } \\tuning (G2 D2 A1 E1)
:2 3.1 5.1{h} | 7.1 7.2 | :1 3.1 | -.1 | -.1{sl} | 5.1 | 3.3 | -.3`;

	type Step = [EditorAction, ActionInput?];

	/** Does the steps, undoes and redoes them all and undoes them again, comparing the score at every point. */
	function run(editor: Editor, steps: Step[]): void {
		const states = [serialised(editor.score)];
		// What is saved must be the same as well; writing it throws when a link or a string is wrong.
		const files = [serialised(saved(editor.score))];
		steps.forEach(([action, input], index) => {
			// Far apart in time, so digits are not joined into one fret.
			const change = performAction(editor, action, { time: index * 10_000, ...input });
			if (action === 'copy') return;
			expect(change, `${index}: ${action}`).not.toBeNull();
			states.push(serialised(editor.score));
			files.push(serialised(saved(editor.score)));
		});
		const same = (index: number, label: string) =>
			expect(serialised(editor.score) === states[index], `${label} ${index}`).toBe(true);
		for (let index = states.length - 2; index >= 0; index--) {
			editor.undo();
			same(index, 'undo to');
			expect(serialised(saved(editor.score)) === files[index], `file after ${index}`).toBe(true);
		}
		expect(editor.history.canUndo).toBe(false);
		for (let index = 1; index < states.length; index++) {
			editor.redo();
			same(index, 'redo to');
		}
		expect(editor.history.canRedo).toBe(false);
		expect(serialised(saved(editor.score)) === files.at(-1)).toBe(true);
		for (let index = states.length - 2; index >= 0; index--) {
			editor.undo();
			same(index, 'undo again to');
		}
	}

	const guitar = { name: 'Lead', instrument: 29, capo: 0 };
	const STEPS: Step[] = [
		['fret', { value: 9 }],
		['editTrack', { variant: { ...guitar, tuning: standardTuning(7) } }],
		['fret', { value: 4 }],
		['editTrack', { variant: { ...guitar, instrument: 26, tuning: [45, 50, 55, 59, 64] } }],
		['deleteBeat'],
		['instrumentChange', { variant: 40 }],
		['fret', { value: 3 }],
		['copy', { variant: { start: 1, end: 4 } }],
		['insertBarBefore'],
		['fret', { value: 1 }],
		['paste'],
		['fret', { value: 2 }],
		['cut', { variant: { start: 1, end: 2 } }],
		['paste'],
		['dot'],
		['deleteBar'],
		['deleteBeat'],
		['insertBarAfter'],
		['fret', { value: 6 }],
		['paste'],
		['deleteBar'],
		['instrumentChange', { variant: 41 }],
		['rest'],
		['editTrack', { variant: { ...guitar, instrument: 30, tuning: standardTuning(6) } }],
		['fret', { value: 8 }],
		['timeSignature', { variant: { numerator: 3, denominator: 4 } }],
		['deleteTrack'],
		['fret', { value: 5 }],
		['cut', { variant: { start: 0, end: 2 } }],
		['fret', { value: 7 }]
	];

	// Each reads some sixty Guitar Pro files, which takes seconds on a busy machine.
	const slow = { timeout: 30_000 };

	it.each([0, 3, 7])('undoes and redoes all of it, from bar index %i', slow, (bar) => {
		run(at(savedEditor(RICH), bar), STEPS);
	});

	it('undoes and redoes all of it before the first save', slow, () => {
		run(at(editorFor(RICH), 3), STEPS);
	});

	it('undoes and redoes all of it in a tab with drums', slow, () => {
		run(at(editorFor(fixtureText('ode-to-joy')), 3), STEPS);
	});

	it('undoes and redoes edits on both sides of a slur', slow, () => {
		run(editorFor(guitarTex(':1 3.1{slur s1} | 5.1 | 7.1 | 8.1 | 9.1 | 7.1{slur s1}')), [
			['fret', { value: 9 }],
			['insertBarAfter'],
			['fret', { value: 4 }],
			['deleteBar'],
			['cut'],
			['fret', { value: 3 }]
		]);
	});
});
