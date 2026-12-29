import { describe, expect, it } from 'vitest';
import { performAction, type EditorAction } from './actions';
import type { Editor } from './editor';
import { techniquesOf } from './techniques';
import { describeScore, drumTex, editorFor, guitarTex, saved, serialised } from './testing';

/** Puts the caret on a bar and beat (from 0) and a string as alphaTex counts it (1 the highest). */
function at(editor: Editor, bar: number, beat: number, string = 1): Editor {
	editor.caret = { ...editor.caret, bar, beat, string: 7 - string };
	return editor;
}

/** Selects from the caret to a beat. */
function selectTo(editor: Editor, bar: number, beat: number): Editor {
	editor.place(editor.staff!.bars[bar].voices[0].beats[beat], undefined, true);
	return editor;
}

const place = ({ caret }: Editor) => `${caret.bar + 1}:${caret.beat + 1}`;
const selection = (editor: Editor) =>
	editor.selection?.map(({ bar, beat }) => `${bar + 1}:${beat + 1}`).join('-') ?? '';

/** Runs an action that changes the score; one undo takes it back, and a save keeps it. */
function change(editor: Editor, action: EditorAction): string {
	const before = serialised(editor.score);
	expect(performAction(editor, action)?.firstBar).not.toBeNull();
	const changed = describeScore(editor.score);
	const after = serialised(editor.score);
	// An empty bar's placeholder comes back with another duration.
	const bars = (text: string) => text.replace(/\d+:e/g, 'e');
	expect(bars(describeScore(saved(editor.score)))).toBe(bars(changed));
	editor.undo();
	expect(serialised(editor.score)).toBe(before);
	editor.redo();
	expect(serialised(editor.score)).toBe(after);
	return changed;
}

/** Runs an action that has nothing it can do. */
function refuse(editor: Editor, action: EditorAction): void {
	const before = serialised(editor.score);
	expect(performAction(editor, action)).toBeNull();
	expect(serialised(editor.score)).toBe(before);
	expect(editor.history.canUndo).toBe(false);
}

describe('jumps', () => {
	const bars = () => editorFor(guitarTex(':4 0.1 1.1 3.1 | 5.2 7.2 8.2 5.2 | 3.1 1.1'));

	it.each<[EditorAction, string, string]>([
		['previousBar', '1:1', '1:1-2:3'],
		['nextBar', '3:1', '2:3-3:1'],
		['barStart', '2:1', '2:1-2:3'],
		['barEnd', '2:4', '2:3-2:4'],
		['firstBar', '1:1', '1:1-2:3'],
		['lastBar', '3:2', '2:3-3:2']
	])('%s goes to %s, and with Shift selects %s', (action, to, selected) => {
		const editor = at(bars(), 1, 2, 3);
		performAction(editor, action);
		expect([place(editor), selection(editor), editor.caret.string]).toEqual([to, '', 4]);
		performAction(at(editor, 1, 2, 3), action, { extend: true });
		expect([place(editor), selection(editor)]).toEqual([to, selected]);
		performAction(editor, action);
		expect(selection(editor)).toBe('');
	});

	it('stop at the ends and add nothing to a bar with time left', () => {
		const editor = at(bars(), 0, 1);
		performAction(editor, 'previousBar');
		expect(place(editor)).toBe('1:1');
		expect(performAction(editor, 'previousBar')).toBeNull();
		performAction(editor, 'lastBar');
		expect(performAction(editor, 'nextBar')).toBeNull();
		expect(place(editor)).toBe('3:2');
		expect(editor.history.canUndo).toBe(false);
	});

	it('keep the piece on a drum track, where no fret or string changes', () => {
		const editor = editorFor(drumTex(':4 36 38 36 38 | 36 38 36 38'));
		const { piece } = editor.caret;
		performAction(editor, 'lastBar');
		expect([place(editor), editor.caret.piece]).toEqual(['2:4', piece]);
		for (const action of ['fretUp', 'fretDown', 'stringUp', 'stringDown'] as const) {
			refuse(editor, action);
		}
	});
});

describe('one fret up or down', () => {
	it('moves the note under the caret', () => {
		const editor = at(editorFor(guitarTex(':4 (1.1 3.2) r r r')), 0, 0);
		expect(change(editor, 'fretUp')).toBe('4:2.1 3.2, 4:r, 4:r, 4:r');
		expect(change(at(editor, 0, 0, 2), 'fretDown')).toBe('4:2.1 2.2, 4:r, 4:r, 4:r');
		expect(performAction(at(editor, 0, 0, 3), 'fretUp')).toBeNull();
		expect(performAction(at(editor, 0, 1), 'fretUp')).toBeNull();
	});

	it('moves everything selected, or nothing when one would leave the neck', () => {
		const editor = selectTo(
			at(editorFor(guitarTex(':4 1.1 (3.1 5.2) r 24.3 | :1 1.1')), 0, 0),
			0,
			2
		);
		expect(change(editor, 'fretUp')).toBe('4:2.1, 4:4.1 6.2, 4:r, 4:24.3 | 1:1.1');
		const low = at(editorFor(guitarTex(':4 0.1 (3.1 5.2) r 24.3')), 0, 0);
		refuse(selectTo(low, 0, 3), 'fretDown');
		refuse(low, 'fretUp');
		expect(selection(low)).toBe('1:1-1:4');
	});

	it('takes the whole tied note, also from one tied to it', () => {
		const editor = at(editorFor(guitarTex(':2 r 5.1 | :1 -.1 | -.1 | :1 5.1')), 1, 0);
		expect(change(editor, 'fretDown')).toBe('2:r, 2:4.1 | 1:-4.1 | 1:-4.1 | 1:5.1');
		selectTo(at(editor, 0, 0), 2, 0);
		expect(change(editor, 'fretUp')).toBe('2:r, 2:5.1 | 1:-5.1 | 1:-5.1 | 1:5.1');
	});

	it('keeps a trill as far above the note and a natural harmonic at its node', () => {
		const editor = at(editorFor(guitarTex(':4 5.1 7.2 r r')), 0, 0);
		editor.run('trill', 2);
		performAction(editor, 'fretUp');
		expect(editor.target()?.note).toMatchObject({ fret: 6, trillFret: 8 });
		at(editor, 0, 1, 2).run('harmonic', 'natural');
		performAction(editor, 'fretUp');
		expect(editor.target()?.note).toMatchObject({ fret: 8, harmonicValue: 8.2 });
	});
});

describe('the same note on another string', () => {
	it('keeps the pitch and what is on the note, and the caret follows', () => {
		const editor = at(editorFor(guitarTex(':4 5.2 9.3 r r')), 0, 0, 2);
		editor.run('trill', 2);
		editor.run('vibrato', 'wide');
		const pitch = editor.target()!.note!.realValue;
		expect(change(editor, 'stringUp')).toBe('4:0.1, 4:9.3, 4:r, 4:r');
		const { note, beat } = editor.target()!;
		expect(note).toMatchObject({ realValue: pitch, trillFret: 2 });
		expect(techniquesOf(beat, note)).toEqual(['vibrato:wide', 'trill:2']);
		expect(editor.caret.string).toBe(6);
		expect(performAction(editor, 'stringUp')).toBeNull();
		editor.undo();
		expect(editor.caret.string).toBe(5);
		// From the B string to the G string there are four frets, not five.
		expect(change(at(editor, 0, 0, 2), 'stringDown')).toBe('4:9.3, 4:9.3, 4:r, 4:r');
	});

	it('is refused off the neck and where the string is taken', () => {
		refuse(at(editorFor(guitarTex(':4 4.2 r r r')), 0, 0, 2), 'stringUp');
		refuse(at(editorFor(guitarTex(':4 21.2 r r r')), 0, 0, 2), 'stringDown');
		refuse(at(editorFor(guitarTex(':4 5.6 r r r')), 0, 0, 6), 'stringDown');
		refuse(at(editorFor(guitarTex(':4 (7.1 7.2) r r r')), 0, 0, 2), 'stringUp');
		refuse(at(editorFor(guitarTex(':4 r r r r')), 0, 0, 2), 'stringUp');
	});

	it('moves a selection together, its chords too, or not at all', () => {
		const editor = selectTo(at(editorFor(guitarTex(':4 (7.2 7.3) r 9.4 5.1')), 0, 0, 2), 0, 2);
		expect(change(editor, 'stringUp')).toBe('4:2.1 3.2, 4:r, 4:4.3, 4:5.1');
		expect(selection(editor)).toBe('');
		selectTo(at(editor, 0, 0, 2), 0, 2);
		expect(change(editor, 'stringDown')).toBe('4:7.2 7.3, 4:r, 4:9.4, 4:5.1');
		refuse(selectTo(at(editorFor(guitarTex(':4 7.2 7.2 2.2 7.2')), 0, 0, 2), 0, 3), 'stringUp');
	});

	it('moves a note tied over bars with all of it', () => {
		// On both strings an earlier note of another fret, which no tie may take for its own.
		const tex = guitarTex(':4 1.1 1.2 r 7.2 | :1 -.2 | -.2 | -.2 | -.2 | :4 -.2 3.2 3.1 r');
		for (const bar of [0, 2, 5]) {
			const editor = at(editorFor(tex), bar, bar === 0 ? 3 : 0, 2);
			expect(change(editor, 'stringUp')).toBe(
				'4:1.1, 4:1.2, 4:r, 4:2.1 | 1:-2.1 | 1:-2.1 | 1:-2.1 | 1:-2.1 | 4:-2.1, 4:3.2, 4:3.1, 4:r'
			);
			expect(editor.caret.string).toBe(6);
			expect(change(editor, 'stringDown')).toBe(describeScore(editorFor(tex).score));
		}
	});

	it('is refused where a tie would take another note for its own', () => {
		// Between a note and the one tied to it, the string it would go to has a note.
		const over = guitarTex(':4 7.2 3.1 -.2 r');
		refuse(at(editorFor(over), 0, 0, 2), 'stringUp');
		refuse(at(editorFor(over), 0, 2, 2), 'stringUp');
		// The note would come between two that are tied.
		const between = guitarTex(':4 3.1 7.2 -.1 r');
		refuse(at(editorFor(between), 0, 1, 2), 'stringUp');
		// Both together keep their ties.
		const both = selectTo(at(editorFor(guitarTex(':4 7.3 8.2 -.3 -.2')), 0, 0, 3), 0, 1);
		expect(change(both, 'stringUp')).toBe('4:3.2, 4:3.1, 4:-3.2, 4:-3.1');
	});
});

describe('delete on a rest', () => {
	it('removes the beat, the last one leaving an empty bar', () => {
		const editor = at(editorFor(guitarTex(':4 1.1 3.1 | :1 5.1')), 0, 0);
		expect(change(editor, 'deleteNote')).toBe('4:r, 4:3.1 | 1:5.1');
		expect(change(editor, 'deleteNote')).toBe('4:3.1 | 1:5.1');
		performAction(editor, 'deleteNote');
		expect(change(editor, 'deleteNote')).toBe('1:e | 1:5.1');
		expect(performAction(editor, 'deleteNote')).toBeNull();
	});

	it('leaves the beat when the note is on another string, and with a selection', () => {
		refuse(at(editorFor(guitarTex(':4 1.1 r r r')), 0, 0, 2), 'deleteNote');
		refuse(selectTo(at(editorFor(guitarTex(':4 1.1 r r r')), 0, 1), 0, 2), 'deleteNote');
	});

	it('removes the beat on a drum track too', () => {
		const editor = editorFor(drumTex(':4 38 36 r r'));
		performAction(editor, 'deleteNote');
		performAction(editor, 'deleteNote');
		expect(describeScore(editor.score)).toBe('4:36, 4:r, 4:r');
	});
});

describe('a dead note', () => {
	it('is written on an empty string, a rest or an empty bar', () => {
		const editor = at(editorFor(guitarTex(':4 1.1 r r r | :1 r')), 0, 0, 2);
		const dead = () => editor.target()?.note?.isDead;
		expect(change(editor, 'deadNote')).toBe('4:1.1 0.2, 4:r, 4:r, 4:r | 1:r');
		expect(dead()).toBe(true);
		change(at(editor, 0, 1), 'deadNote');
		expect(dead()).toBe(true);
		at(editor, 1, 0).run('deleteBeat');
		expect(change(editor, 'deadNote')).toBe('4:1.1 0.2, 4:0.1, 4:r, 4:r | 4:0.1');
		expect(dead()).toBe(true);
	});

	it('is no open string for a 0, and keeps its fret when the notes around it move', () => {
		const editor = at(editorFor(guitarTex(':4 3.2 r 5.2 r')), 0, 1, 2);
		performAction(editor, 'deadNote');
		expect(performAction(editor, 'fret', { value: 0, time: 0 })).toBeNull();
		expect(editor.target()?.note).toMatchObject({ fret: 0, isDead: true });
		expect(performAction(editor, 'fretUp')).toBeNull();
		selectTo(at(editor, 0, 0, 2), 0, 2);
		expect(change(editor, 'fretDown')).toBe('4:2.2, 4:0.2, 4:4.2, 4:r');
	});

	it('keeps the notes tied to it at its fret too', () => {
		const tex = guitarTex(':4 0.1{x} -.1 3.2 r');
		for (const action of ['fretUp', 'fretDown'] as const) {
			refuse(at(editorFor(tex), 0, 0), action);
			refuse(at(editorFor(tex), 0, 1), action);
			refuse(selectTo(at(editorFor(tex), 0, 0), 0, 1), action);
		}
		const among = selectTo(at(editorFor(tex), 0, 0), 0, 2);
		expect(change(among, 'fretDown')).toBe('4:0.1, 4:-0.1, 4:2.2, 4:r');

		const editor = at(editorFor(guitarTex(':4 5.1 -.1 r r')), 0, 0);
		performAction(editor, 'deadNote');
		const { top } = editor.history;
		expect(performAction(editor, 'fretUp')).toBeNull();
		expect(performAction(selectTo(editor, 0, 1), 'fretUp')).toBeNull();
		expect(editor.history.top).toBe(top);
		editor.undo();
		expect(editor.history.canUndo).toBe(false);
	});

	it('goes to the next string wherever its fret would be, alone and among others', () => {
		const editor = at(editorFor(guitarTex(':4 7.2 r 24.2{x} r')), 0, 1, 2);
		performAction(editor, 'deadNote');
		expect(change(editor, 'stringUp')).toBe('4:7.2, 4:0.1, 4:24.2, 4:r');
		expect(editor.target()?.note?.isDead).toBe(true);
		expect(editor.caret.string).toBe(6);
		expect(change(at(editor, 0, 2, 2), 'stringDown')).toBe('4:7.2, 4:0.1, 4:24.3, 4:r');
		editor.undo();
		editor.undo();
		selectTo(at(editor, 0, 0, 2), 0, 2);
		expect(change(editor, 'stringUp')).toBe('4:2.1, 4:0.1, 4:19.1, 4:r');
		// A string that is taken still refuses it.
		refuse(at(editorFor(guitarTex(':4 (3.1 0.2{x}) r r r')), 0, 0, 2), 'stringUp');
	});

	it('goes there with the notes tied to it', () => {
		for (const [tex, action, moved] of [
			[':4 0.2{x} -.2 r r', 'stringUp', '4:0.1, 4:-0.1, 4:r, 4:r'],
			[':4 24.2{x} -.2 r r', 'stringDown', '4:24.3, 4:-24.3, 4:r, 4:r']
		] as const) {
			for (const beat of [0, 1]) {
				const editor = at(editorFor(guitarTex(tex)), 0, beat, 2);
				expect(change(editor, action)).toBe(moved);
				const [dead, tied] = editor.staff!.bars[0].voices[0].beats.map(({ notes }) => notes[0]);
				expect(dead.isDead).toBe(true);
				expect(tied.tieOrigin).toBe(dead);
			}
		}
	});

	it('still comes from the note there is, and goes on none by a selection', () => {
		const editor = at(editorFor(guitarTex(':4 5.1 r 7.2 r')), 0, 0);
		performAction(editor, 'deadNote');
		expect(editor.target()?.note).toMatchObject({ fret: 5, isDead: true });
		performAction(selectTo(editor, 0, 3), 'deadNote');
		expect(describeScore(editor.score)).toBe('4:5.1, 4:r, 4:7.2, 4:r');
		expect(editor.selectedBeats.flatMap(({ notes }) => notes.map((n) => n.isDead))).toEqual([
			true,
			true
		]);
	});
});
