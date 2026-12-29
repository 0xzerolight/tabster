// What the editor's keys and toolbar buttons do: each action has a name for
// the help panel and tooltips and runs on the editor. Keys are bound to
// actions in keys.ts; the page applies the change an action returns.

import { ON_DRUMS } from './drums';
import type { Editor, EditorChange } from './editor';
import type { Duration } from './model';
import type { LyricsText } from './names';
import type { TimeSignature } from '#lib/music.js';
import type {
	AccentKind,
	BendSpec,
	HarmonicKind,
	SlideKind,
	StrokeDirection,
	TremoloSpeed,
	VibratoKind
} from './techniques';
import type { BarRange } from '#lib/player/loop.js';
import type { TrackSpec } from './tracks';

export interface ActionInput {
	/** The digit of `fret`, the duration of `duration`. */
	value?: number;
	/** When the key was pressed, in milliseconds (two-digit frets). */
	time?: number;
	/** A toolbar menu's choice: a slide kind, a bend preset... (the key's default otherwise); the bars to copy or cut. */
	variant?: unknown;
	/** Whether Shift was held with a key that moves the caret: it takes the selection with it. */
	extend?: boolean;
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
	hit: { label: 'Hit, or take the hit off', run: (editor) => editor.run('hit') },
	deleteNote: {
		label: 'Delete the note, or the beat if it is a rest',
		run: (editor) => editor.run('deleteNote')
	},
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
	tuplet: {
		label: 'Tuplet of 5, 6 or 7',
		run: (editor, { value = 0 }) => editor.run('tuplet', value)
	},
	insertBeat: { label: 'Insert a beat', run: (editor) => editor.run('insertBeat') },
	deleteBeat: { label: 'Delete the beat', run: (editor) => editor.run('deleteBeat') },
	hammer: { label: 'Hammer-on or pull-off', run: (editor) => editor.run('hammer') },
	slide: {
		label: 'Shift slide',
		run: (editor, { variant }) => editor.run('slide', (variant as SlideKind) ?? 'shift')
	},
	legatoSlide: { label: 'Legato slide', run: (editor) => editor.run('slide', 'legato') },
	bend: {
		label: 'Bend (a full bend; presets in the menu)',
		run: (editor, { variant }) => editor.run('bend', variant as BendSpec | null | undefined)
	},
	vibrato: {
		label: 'Vibrato',
		run: (editor, { variant }) => editor.run('vibrato', (variant as VibratoKind) ?? 'slight')
	},
	wideVibrato: { label: 'Wide vibrato', run: (editor) => editor.run('vibrato', 'wide') },
	palmMute: { label: 'Palm mute', run: (editor) => editor.run('palmMute') },
	harmonic: {
		label: 'Natural harmonic (others in the menu)',
		run: (editor, { variant }) => editor.run('harmonic', (variant as HarmonicKind) ?? 'natural')
	},
	tap: { label: 'Tapping', run: (editor) => editor.run('tap') },
	deadNote: { label: 'Dead note', run: (editor) => editor.run('deadNote') },
	ghostNote: { label: 'Ghost note', run: (editor) => editor.run('ghostNote') },
	letRing: { label: 'Let ring', run: (editor) => editor.run('letRing') },
	accent: {
		label: 'Accent',
		run: (editor, { variant }) => editor.run('accent', (variant as AccentKind) ?? 'normal')
	},
	staccato: { label: 'Staccato', run: (editor) => editor.run('staccato') },
	graceNote: {
		label: 'Grace note, played just before the next beat',
		run: (editor) => editor.run('graceNote')
	},
	tremolo: {
		label: 'Tremolo picking',
		run: (editor, { variant }) => editor.run('tremolo', (variant as TremoloSpeed) ?? 32)
	},
	pickStroke: {
		label: 'Pick stroke',
		run: (editor, { variant }) => editor.run('pickStroke', (variant as StrokeDirection) ?? 'down')
	},
	strum: {
		label: 'Strum',
		run: (editor, { variant }) => editor.run('strum', (variant as StrokeDirection) ?? 'down')
	},
	trill: {
		label: 'Trill',
		run: (editor, { variant }) => editor.run('trill', (variant as number) ?? 2)
	},
	insertBarBefore: {
		label: 'Insert a bar before this one',
		run: (editor) => editor.insertBar('before')
	},
	insertBarAfter: {
		label: 'Insert a bar after this one',
		run: (editor) => editor.insertBar('after')
	},
	deleteBar: { label: 'Delete the bar (in every track)', run: (editor) => editor.deleteBar() },
	timeSignature: {
		label: 'Time signature',
		run: (editor, { variant }) => editor.setTimeSignature(variant as TimeSignature)
	},
	tempo: { label: 'Tempo', run: (editor, { value = 0 }) => editor.setTempo(value) },
	repeatStart: { label: 'Repeat start', run: (editor) => editor.toggleRepeatStart() },
	repeatEnd: { label: 'Repeat end', run: (editor, { value = 0 }) => editor.setRepeatEnd(value) },
	endings: {
		label: 'Alternate ending',
		run: (editor, { variant }) => editor.setEndings(variant as number[])
	},
	tripletFeel: {
		label: 'Triplet feel',
		run: (editor, { value = 0 }) => editor.setTripletFeel(value)
	},
	section: {
		label: 'Section name',
		run: (editor, { variant }) => editor.setSection(variant as string)
	},
	chordName: {
		label: 'Chord name',
		run: (editor, { variant }) => editor.setChord(variant as string)
	},
	lyrics: {
		label: 'Lyrics',
		run: (editor, { variant }) => editor.setLyrics(variant as LyricsText[])
	},
	copy: {
		label: 'Copy the selected notes or bars (or this bar)',
		run: (editor, { variant }) => {
			if (editor.selection) editor.copyBeats();
			else editor.copyBars(variant as BarRange | null);
			return null;
		}
	},
	cut: {
		label: 'Cut the selected notes or bars (or this bar)',
		run: (editor, { variant }) =>
			editor.selection ? editor.cutBeats() : editor.cutBars(variant as BarRange | null)
	},
	paste: {
		label: 'Paste the notes here, or the bars from this bar on',
		run: (editor) => (editor.clipboard?.beats ? editor.pasteBeats() : editor.pasteBars())
	},
	addTrack: {
		label: 'Add a track',
		run: (editor, { variant }) => editor.addTrack(variant as TrackSpec)
	},
	editTrack: {
		label: 'Track settings',
		run: (editor, { variant }) => editor.editTrack(variant as TrackSpec)
	},
	deleteTrack: { label: 'Delete the track', run: (editor) => editor.deleteTrack() },
	instrumentChange: {
		label: 'Change the instrument from this bar',
		run: (editor, { variant }) => editor.setInstrumentChange(variant as number | null)
	},
	undo: { label: 'Undo', run: (editor) => editor.undo() },
	redo: { label: 'Redo', run: (editor) => editor.redo() },
	left: { label: 'Previous beat', run: (editor, { extend }) => editor.move('left', extend) },
	right: {
		label: 'Next beat (adds a rest in a bar with time left, and a bar at the end)',
		run: (editor, { extend }) => editor.move('right', extend)
	},
	up: { label: 'String above', run: (editor) => editor.move('up') },
	down: { label: 'String below', run: (editor) => editor.move('down') },
	previousBar: {
		label: 'Previous bar',
		run: (editor, { extend }) => editor.move('previousBar', extend)
	},
	nextBar: { label: 'Next bar', run: (editor, { extend }) => editor.move('nextBar', extend) },
	barStart: {
		label: 'First beat of the bar',
		run: (editor, { extend }) => editor.move('barStart', extend)
	},
	barEnd: {
		label: 'Last beat of the bar',
		run: (editor, { extend }) => editor.move('barEnd', extend)
	},
	firstBar: {
		label: 'Start of the song',
		run: (editor, { extend }) => editor.move('firstBar', extend)
	},
	lastBar: {
		label: 'End of the song',
		run: (editor, { extend }) => editor.move('lastBar', extend)
	},
	fretUp: { label: 'One fret higher', run: (editor) => editor.run('changeFret', 1) },
	fretDown: { label: 'One fret lower', run: (editor) => editor.run('changeFret', -1) },
	stringUp: {
		label: 'Same note on the string above',
		run: (editor) => editor.run('changeString', 1)
	},
	stringDown: {
		label: 'Same note on the string below',
		run: (editor) => editor.run('changeString', -1)
	},
	selectAll: { label: 'Select the whole track', run: (editor) => editor.selectAll() }
} satisfies Record<string, EditorActionInfo>;

export type EditorAction = keyof typeof EDITOR_ACTIONS;

export function performAction(
	editor: Editor,
	action: EditorAction,
	input: ActionInput = {}
): EditorChange | null {
	if (editor.staff?.isPercussion && !ON_DRUMS.has(action)) return null;
	return EDITOR_ACTIONS[action].run(editor, input);
}
