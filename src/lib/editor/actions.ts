// What the editor's keys and toolbar buttons do: each action has a name for
// the help panel and tooltips and runs on the editor. Keys are bound to
// actions in keys.ts; the page applies the change an action returns.

import type { Editor, EditorChange } from './editor';
import type { Duration } from './model';

export interface ActionInput {
	/** The digit of `fret`, the duration of `duration`. */
	value?: number;
	/** When the key was pressed, in milliseconds (two-digit frets). */
	time?: number;
}

export interface EditorActionInfo {
	/** What it does, for the help panel and tooltips. */
	label: string;
	run(editor: Editor, input: ActionInput): EditorChange | null;
}

export const EDITOR_ACTIONS = {
	fret: {
		label: 'Fret (two digits quickly for 10–24)',
		run: (editor, { value = 0, time = Date.now() }) => editor.typeDigit(value, time)
	},
	deleteNote: { label: 'Delete the note', run: (editor) => editor.run('deleteNote') },
	duration: {
		label: 'Duration',
		run: (editor, { value }) => editor.run('setDuration', value as Duration)
	},
	shorter: { label: 'Shorter duration', run: (editor) => editor.run('shorter') },
	longer: { label: 'Longer duration', run: (editor) => editor.run('longer') },
	dot: { label: 'Dotted', run: (editor) => editor.run('dot') },
	rest: { label: 'Rest', run: (editor) => editor.run('rest') },
	tie: { label: 'Tie to the previous note', run: (editor) => editor.run('tie') },
	triplet: { label: 'Triplet', run: (editor) => editor.run('triplet') },
	insertBeat: { label: 'Insert a beat', run: (editor) => editor.run('insertBeat') },
	deleteBeat: { label: 'Delete the beat', run: (editor) => editor.run('deleteBeat') },
	undo: { label: 'Undo', run: (editor) => editor.undo() },
	redo: { label: 'Redo', run: (editor) => editor.redo() },
	left: { label: 'Previous beat', run: (editor) => editor.move('left') },
	right: {
		label: 'Next beat (adds a rest in a bar with time left)',
		run: (editor) => editor.move('right')
	},
	up: { label: 'String above', run: (editor) => editor.move('up') },
	down: { label: 'String below', run: (editor) => editor.move('down') }
} satisfies Record<string, EditorActionInfo>;

export type EditorAction = keyof typeof EDITOR_ACTIONS;

export function performAction(
	editor: Editor,
	action: EditorAction,
	input: ActionInput = {}
): EditorChange | null {
	return (EDITOR_ACTIONS[action] as EditorActionInfo).run(editor, input);
}
