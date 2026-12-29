import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { performAction, type EditorAction } from './actions';
import type { Editor } from './editor';
import { sharedRhythm } from './selection';
import { sharedTechniques, techniquesOf } from './techniques';
import { describeScore, drumTex, editorFor, guitarTex, serialised } from './testing';

const beatOf = (editor: Editor, bar: number, beat: number) =>
	editor.staff!.bars[bar].voices[0].beats[beat];

/** Selects from one beat (bar and beat from 0) to another, as a click and a Shift+click do. */
function select(editor: Editor, from: [number, number], to: [number, number]): Editor {
	editor.place(beatOf(editor, ...from), 6);
	editor.place(beatOf(editor, ...to), undefined, true);
	return editor;
}

/** The selection as the page's test hook says it, from 1. */
const selection = (editor: Editor) =>
	editor.selection?.map(({ bar, beat }) => `${bar + 1}:${beat + 1}`).join('-') ?? '';

const techniques = (editor: Editor) =>
	editor.staff!.bars.flatMap((bar) =>
		bar.voices[0].beats.flatMap((beat) =>
			beat.notes.map((note) => techniquesOf(beat, note).join(' '))
		)
	);

const twoBars = () => editorFor(guitarTex(':4 0.1 1.1 3.1 5.2 | 3.2 0.2 (2.3 3.4) r'));

describe('selecting', () => {
	it('goes from the caret to a Shift+click, either way, and on from there', () => {
		const editor = select(twoBars(), [0, 2], [1, 1]);
		expect(selection(editor)).toBe('1:3-2:2');
		expect(editor.selectedBeats.map((beat) => beat.notes[0].fret)).toEqual([3, 5, 3, 0]);
		editor.place(beatOf(editor, 0, 0), 6, true);
		expect(selection(editor)).toBe('1:1-1:3');
		expect(editor.caret).toMatchObject({ bar: 0, beat: 0 });
	});

	it('is dropped by a click, also on the beat the caret is on', () => {
		const editor = select(twoBars(), [0, 0], [0, 2]);
		expect(editor.place(beatOf(editor, 0, 2))).toEqual({ caret: editor.caret, firstBar: null });
		expect(selection(editor)).toBe('');
		expect(editor.place(beatOf(editor, 0, 2))).toBeNull();
	});

	it('takes the one beat the caret is on', () => {
		const editor = twoBars();
		expect(editor.place(beatOf(editor, 0, 0), undefined, true)).not.toBeNull();
		expect(selection(editor)).toBe('1:1-1:1');
		expect(editor.place(beatOf(editor, 0, 0), undefined, true)).toBeNull();
	});

	it('grows and shrinks with Shift and the arrows, and goes with a plain arrow', () => {
		const editor = twoBars();
		editor.place(beatOf(editor, 0, 2));
		performAction(editor, 'right', { extend: true });
		performAction(editor, 'right', { extend: true });
		expect(selection(editor)).toBe('1:3-2:1');
		for (let i = 0; i < 3; i++) performAction(editor, 'left', { extend: true });
		expect(selection(editor)).toBe('1:2-1:3');
		performAction(editor, 'left');
		expect(selection(editor)).toBe('');
		expect(editor.caret).toMatchObject({ bar: 0, beat: 0 });
		// An arrow that cannot move the caret still says that the selection went.
		editor.move('right', true);
		editor.move('left', true);
		expect(editor.move('left')).not.toBeNull();
		expect(selection(editor)).toBe('');
		expect(editor.move('left')).toBeNull();
	});

	it('crosses bars that are not full without adding to them, and stops at the last', () => {
		const editor = editorFor(guitarTex(':4 0.1 1.1 | 3.2 | 5.2 7.2'));
		const before = serialised(editor.score);
		for (let i = 0; i < 9; i++) editor.move('right', true);
		expect(selection(editor)).toBe('1:1-3:2');
		expect(editor.move('right', true)).toBeNull();
		expect(serialised(editor.score)).toBe(before);
		const full = editorFor(guitarTex(':2 0.1 1.1'));
		for (let i = 0; i < 3; i++) full.move('right', true);
		expect(selection(full)).toBe('1:1-1:2');
		expect(full.score.masterBars).toHaveLength(1);
	});

	it('is the whole track with Ctrl+A', () => {
		const editor = twoBars();
		performAction(editor, 'selectAll');
		expect(selection(editor)).toBe('1:1-2:4');
		expect(editor.clearSelection()).toBe(true);
		expect(editor.clearSelection()).toBe(false);
	});

	it('goes with another track, a change of the bars, undo, redo and a command at the caret', () => {
		const editor = editorFor(
			`${guitarTex(':4 0.1 1.1 3.1 5.2')}\n\\track "Drums" { instrument percussion } \\staff { score } :1 36`
		);
		for (const drop of [
			() => editor.insertBar('after'),
			() => editor.undo(),
			() => editor.redo(),
			() => editor.typeDigit(7, 0),
			() => editor.run('insertBeat'),
			() => editor.setTrack(1)
		]) {
			editor.selectAll();
			drop();
			expect(selection(editor), String(drop)).toBe('');
		}
	});
});

describe('commands on a selection', () => {
	it('stay with it, one undo each', () => {
		const editor = select(twoBars(), [0, 1], [1, 0]);
		editor.run('setDuration', 8);
		editor.run('dot');
		expect(selection(editor)).toBe('1:2-2:1');
		expect(describeScore(editor.score)).toBe(
			'4:0.1, 8d:1.1, 8d:3.1, 8d:5.2 | 8d:3.2, 4:0.2, 4:2.3 3.4, 4:r'
		);
		editor.undo();
		expect(describeScore(editor.score)).toMatch(/^4:0\.1, 8:1\.1, 8:3\.1, 8:5\.2 \| 8:3\.2, 4/);
		editor.undo();
		expect(describeScore(editor.score)).toBe(describeScore(twoBars().score));
		editor.redo();
		expect(describeScore(editor.score)).toMatch(/^4:0\.1, 8:1\.1/);
	});

	it('step every duration from its own', () => {
		const editor = select(editorFor(guitarTex(':4 0.1 :8 1.1 3.1 :2 5.2')), [0, 0], [0, 3]);
		editor.run('shorter');
		expect(describeScore(editor.score)).toBe('8:0.1, 16:1.1, 16:3.1, 4:5.2');
	});

	it('give a technique to the notes without it, then take it off all of them', () => {
		const editor = select(twoBars(), [0, 0], [1, 3]);
		editor.place(beatOf(editor, 0, 1), 6);
		editor.run('ghostNote');
		select(editor, [0, 0], [1, 3]);
		editor.run('ghostNote');
		expect(new Set(techniques(editor))).toEqual(new Set(['ghost']));
		editor.run('ghostNote');
		expect(new Set(techniques(editor))).toEqual(new Set(['']));
	});

	it('leave out those that cannot take it, and still take it off', () => {
		const editor = select(editorFor(guitarTex(':4 1.1 3.1 r 5.2')), [0, 0], [0, 3]);
		// Only the first note has one after it on its string.
		editor.run('hammer');
		expect(techniques(editor)).toEqual(['hammer', '', '']);
		expect(sharedTechniques(editor.selectedBeats)).toEqual(['hammer']);
		editor.run('hammer');
		expect(techniques(editor)).toEqual(['', '', '']);
	});

	it.each<[EditorAction, unknown?]>([
		...(['hammer', 'legatoSlide', 'bend', 'vibrato', 'palmMute', 'letRing', 'tap'] as const).map(
			(action): [EditorAction] => [action]
		),
		...(['deadNote', 'ghostNote', 'staccato', 'accent', 'harmonic'] as const).map(
			(action): [EditorAction] => [action]
		),
		['slide', 'shift'],
		['slide', 'inBelow'],
		['tremolo', 16],
		['pickStroke', 'up'],
		['trill', 1]
	])('give a whole song %s %s and take it off again', (action, variant) => {
		const editor = editorFor(fixtureText('ode-to-joy'));
		editor.selectAll();
		performAction(editor, action, { variant });
		expect(sharedTechniques(editor.selectedBeats)).toHaveLength(1);
		performAction(editor, action, { variant });
		expect(new Set(techniques(editor))).toEqual(new Set(['']));
	});

	it('toggle tap and dot over a rest and a grace note', () => {
		const editor = select(editorFor(guitarTex(':8 1.1 {gr} 3.1 r 5.2')), [0, 0], [0, 3]);
		const beats = () => editor.selectedBeats;
		editor.run('tap');
		expect(beats().map((beat) => beat.tap)).toEqual([true, true, false, true]);
		expect(sharedTechniques(beats())).toEqual(['tap']);
		editor.run('tap');
		expect(beats().some((beat) => beat.tap)).toBe(false);
		editor.run('dot');
		expect(beats().map((beat) => beat.dots)).toEqual([0, 1, 1, 1]);
		expect(sharedRhythm(beats())).toEqual({ duration: 8, dotted: true, tuplet: 0, rest: false });
		editor.run('dot');
		expect(beats().map((beat) => beat.dots)).toEqual([0, 0, 0, 0]);
	});

	it('take every bend off with no bend', () => {
		const editor = select(twoBars(), [0, 0], [0, 3]);
		expect(editor.run('bend', null)).toBeNull();
		editor.run('bend', undefined);
		expect(techniques(editor).slice(0, 4)).toEqual(Array(4).fill('bend:bend:4'));
		editor.place(beatOf(editor, 0, 0), 6);
		editor.run('bend', { shape: 'prebend', amount: 2 });
		select(editor, [0, 0], [0, 3]).run('bend', null);
		expect(techniques(editor).slice(0, 4)).toEqual(['', '', '', '']);
	});

	it('tie the notes there are to those before them', () => {
		const editor = select(
			editorFor(guitarTex(':4 5.1 5.1 (5.1 3.2) r | 5.1 r r r')),
			[0, 0],
			[1, 1]
		);
		editor.run('tie');
		expect(describeScore(editor.score)).toBe(
			'4:5.1, 4:-5.1, 4:-5.1 3.2, 4:r | 4:-5.1, 4:r, 4:r, 4:r'
		);
		editor.run('tie');
		expect(describeScore(editor.score)).toBe('4:5.1, 4:5.1, 4:5.1 3.2, 4:r | 4:5.1, 4:r, 4:r, 4:r');
	});

	it('leave empty bars empty', () => {
		const editor = editorFor(guitarTex(':4 0.1 1.1 3.1 5.2 | :1 r | :4 7.1 r r r'));
		editor.place(beatOf(editor, 1, 0));
		editor.run('deleteBeat');
		editor.selectAll();
		editor.run('setDuration', 8);
		expect(describeScore(editor.score)).toBe(
			'8:0.1, 8:1.1, 8:3.1, 8:5.2 | 1:e | 8:7.1, 8:r, 8:r, 8:r'
		);
		expect(sharedRhythm(editor.selectedBeats)).toMatchObject({ duration: 8, rest: false });
		editor.run('rest');
		expect(sharedRhythm(editor.selectedBeats)).toMatchObject({ duration: 8, rest: true });
	});

	it('delete the notes, or the beats, which ends the selection', () => {
		const editor = select(twoBars(), [0, 2], [1, 2]);
		editor.run('deleteNote');
		expect(describeScore(editor.score)).toBe('4:0.1, 4:1.1, 4:r, 4:r | 4:r, 4:r, 4:r, 4:r');
		expect(selection(editor)).toBe('1:3-2:3');
		editor.undo();
		select(editor, [0, 2], [1, 2]).run('deleteBeat');
		expect(describeScore(editor.score)).toBe('4:0.1, 4:1.1 | 4:r');
		expect(selection(editor)).toBe('');
		expect(editor.caret).toMatchObject({ bar: 0, beat: 1 });
		editor.undo();
		expect(describeScore(editor.score)).toBe(describeScore(twoBars().score));
		editor.selectAll();
		editor.run('deleteBeat');
		expect(describeScore(editor.score)).toBe('1:e | 1:e');
	});

	it('keep the instrument change of deleted beats', () => {
		const tex = guitarTex(':4 0.1 1.1{instrument 30} 3.1 5.2 | 7.1 r r r');
		const programs = (editor: Editor) =>
			[0, 1].map((bar) =>
				editor.staff!.bars[bar].voices[0].beats.map((beat) =>
					beat.automations.map((each) => each.value).join()
				)
			);
		const editor = select(editorFor(tex), [0, 1], [0, 2]);
		const before = serialised(editor.score);
		editor.run('deleteBeat');
		expect(programs(editor)).toEqual([
			['25', '30'],
			['', '', '', '']
		]);
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
		select(editor, [0, 1], [1, 0]).run('deleteBeat');
		expect(programs(editor)).toEqual([['25'], ['30', '', '']]);
	});

	it('change rhythms and take off hits on a drum track, and no more', () => {
		const editor = editorFor(drumTex(':4 (36 42) 38 r 36'));
		editor.selectAll();
		editor.run('setDuration', 8);
		expect(describeScore(editor.score)).toBe('8:36 42, 8:38, 8:r, 8:36');
		expect(editor.run('letRing')).toBeNull();
		expect(selection(editor)).toBe('1:1-1:4');
		editor.run('deleteNote');
		expect(describeScore(editor.score)).toBe('8:r, 8:r, 8:r, 8:r');
	});
});
