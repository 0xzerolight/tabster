import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import type { Editor } from './editor';
import type { Note, Score } from './model';
import { bendOf, naturalHarmonicValue, techniquesOf } from './techniques';
import { editorFor, guitarTex } from './testing';

/** Puts the caret on a bar and beat (from 0) and a string as alphaTex counts it (1 the highest). */
function at(editor: Editor, bar: number, beat: number, string = 1): Editor {
	editor.caret = { ...editor.caret, bar, beat, string: 7 - string };
	return editor;
}

const melody = () => editorFor(guitarTex(':4 5.1 7.1 5.2 r | :4 3.3 5.3 r r'));

/** The techniques of the caret's note, as the page shows them. */
function caretTechniques(editor: Editor): string[] {
	const target = editor.target()!;
	return techniquesOf(target.beat, target.note);
}

function noteAt(score: Score, bar: number, beat: number, string: number): Note {
	const found = score.tracks[0].staves[0].bars[bar].voices[0].beats[beat].notes.find(
		(note) => note.string === 7 - string
	);
	if (!found) throw new Error('no note there');
	return found;
}

/** The score after a Guitar Pro 7 round trip. */
function roundTrip(score: Score): Score {
	const bytes = new alphaTab.exporter.Gp7Exporter().export(score, null);
	return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes);
}

/**
 * Runs `apply` at the caret, checks the caret's techniques, undo, redo, and
 * that a Guitar Pro 7 file keeps them.
 */
function checkToggle(editor: Editor, apply: () => unknown, expected: string[]) {
	const before = caretTechniques(editor);
	apply();
	const after = caretTechniques(editor);
	for (const name of expected) expect(after).toContain(name);
	editor.undo();
	expect(caretTechniques(editor)).toEqual(before);
	editor.redo();
	expect(caretTechniques(editor)).toEqual(after);
	const { bar, beat, string } = editor.caret;
	const reread = roundTrip(editor.score);
	const note = reread.tracks[0].staves[0].bars[bar].voices[0].beats[beat].notes.find(
		(each) => each.string === string
	)!;
	expect(techniquesOf(note.beat, note)).toEqual(after);
}

describe('techniques', () => {
	it('hammers on to the next note on the string, and takes it off again', () => {
		const editor = at(melody(), 0, 0);
		checkToggle(editor, () => editor.run('hammer'), ['hammer']);
		expect(noteAt(editor.score, 0, 0, 1).hammerPullDestination).toBe(noteAt(editor.score, 0, 1, 1));
		editor.run('hammer');
		expect(caretTechniques(editor)).toEqual([]);
	});

	it('does not hammer on without a following note on the string', () => {
		const editor = at(melody(), 0, 2, 2);
		expect(editor.run('hammer')).toBeNull();
		expect(editor.history.canUndo).toBe(false);
	});

	it('slides: shift and legato to the next note, in and out on their own', () => {
		const editor = at(melody(), 0, 0);
		checkToggle(editor, () => editor.run('slide', 'shift'), ['slide:shift']);
		expect(noteAt(editor.score, 0, 0, 1).slideTarget).toBe(noteAt(editor.score, 0, 1, 1));
		// Another kind of slide out replaces it.
		checkToggle(editor, () => editor.run('slide', 'legato'), ['slide:legato']);
		expect(caretTechniques(editor)).not.toContain('slide:shift');
		checkToggle(editor, () => editor.run('slide', 'inBelow'), ['slide:inBelow', 'slide:legato']);
		at(editor, 0, 2, 2);
		expect(editor.run('slide', 'shift')).toBeNull();
		checkToggle(editor, () => editor.run('slide', 'outDown'), ['slide:outDown']);
		checkToggle(editor, () => editor.run('slide', 'inAbove'), ['slide:inAbove']);
		editor.run('slide', 'outDown');
		editor.run('slide', 'inAbove');
		expect(caretTechniques(editor)).toEqual([]);
	});

	it('bends from the presets; B alone toggles a full bend', () => {
		const editor = at(melody(), 0, 1);
		checkToggle(editor, () => editor.run('bend', undefined), ['bend:bend:4']);
		const note = () => noteAt(editor.score, 0, 1, 1);
		expect(note().bendType).toBe(alphaTab.model.BendType.Bend);
		expect(note().maxBendPoint?.value).toBe(4);
		checkToggle(editor, () => editor.run('bend', { shape: 'bendRelease', amount: 2 }), [
			'bend:bendRelease:2'
		]);
		expect(note().bendType).toBe(alphaTab.model.BendType.BendRelease);
		checkToggle(editor, () => editor.run('bend', { shape: 'prebend', amount: 8 }), [
			'bend:prebend:8'
		]);
		expect(note().bendType).toBe(alphaTab.model.BendType.Prebend);
		checkToggle(editor, () => editor.run('bend', { shape: 'prebendRelease', amount: 6 }), [
			'bend:prebendRelease:6'
		]);
		expect(note().bendType).toBe(alphaTab.model.BendType.PrebendRelease);
		// The preset it has takes the bend off; so does null.
		editor.run('bend', { shape: 'prebendRelease', amount: 6 });
		expect(note().hasBend).toBe(false);
		expect(editor.run('bend', null)).toBeNull();
		editor.run('bend', undefined);
		editor.run('bend', undefined);
		expect(note().hasBend).toBe(false);
	});

	it('names a release after a held bend as alphaTab plays it', () => {
		const editor = at(editorFor(guitarTex(':4 7.2 -.2 r r')), 0, 0, 2);
		editor.run('bend', { shape: 'bend', amount: 4 });
		at(editor, 0, 1, 2).run('bend', { shape: 'prebendRelease', amount: 4 });
		expect(noteAt(editor.score, 0, 1, 2).bendType).toBe(alphaTab.model.BendType.Release);
		expect(bendOf(noteAt(editor.score, 0, 1, 2))).toEqual({ shape: 'prebendRelease', amount: 4 });
	});

	it('toggles vibrato, slight and wide', () => {
		const editor = at(melody(), 0, 0);
		checkToggle(editor, () => editor.run('vibrato', 'slight'), ['vibrato:slight']);
		checkToggle(editor, () => editor.run('vibrato', 'wide'), ['vibrato:wide']);
		editor.run('vibrato', 'wide');
		expect(caretTechniques(editor)).toEqual([]);
	});

	it('toggles palm mute, let ring, dead and ghost notes', () => {
		const editor = at(melody(), 1, 0, 3);
		checkToggle(editor, () => editor.run('palmMute'), ['palmMute']);
		checkToggle(editor, () => editor.run('letRing'), ['letRing']);
		checkToggle(editor, () => editor.run('deadNote'), ['dead']);
		checkToggle(editor, () => editor.run('ghostNote'), ['ghost']);
		expect(caretTechniques(editor)).toEqual(['palmMute', 'dead', 'ghost', 'letRing']);
		for (const name of ['palmMute', 'letRing', 'deadNote', 'ghostNote'] as const) {
			editor.run(name);
		}
		expect(caretTechniques(editor)).toEqual([]);
	});

	it('makes natural and artificial harmonics', () => {
		const editor = at(editorFor(guitarTex(':4 12.1 7.2 5.3 r')), 0, 0);
		checkToggle(editor, () => editor.run('harmonic', 'natural'), ['harmonic:natural']);
		expect(noteAt(editor.score, 0, 0, 1).harmonicValue).toBe(12);
		// A natural harmonic follows a new fret to its node.
		editor.run('setFret', 7);
		expect(noteAt(editor.score, 0, 0, 1).harmonicValue).toBe(7);
		at(editor, 0, 1, 2);
		checkToggle(editor, () => editor.run('harmonic', 'artificial'), ['harmonic:artificial']);
		expect(noteAt(editor.score, 0, 1, 2).harmonicValue).toBe(12);
		// The harmonic sounds an octave above the fretted note.
		const note = noteAt(editor.score, 0, 1, 2);
		expect(note.realValue - note.realValueWithoutHarmonic).toBe(12);
		checkToggle(editor, () => editor.run('harmonic', 'pinch'), ['harmonic:pinch']);
		editor.run('harmonic', 'pinch');
		expect(caretTechniques(editor)).toEqual([]);
		expect(naturalHarmonicValue(10)).toBe(9.6);
	});

	it('toggles accents, normal and heavy', () => {
		const editor = at(melody(), 0, 0);
		checkToggle(editor, () => editor.run('accent', 'normal'), ['accent:normal']);
		checkToggle(editor, () => editor.run('accent', 'heavy'), ['accent:heavy']);
		editor.run('accent', 'heavy');
		expect(caretTechniques(editor)).toEqual([]);
	});

	it('taps a beat with notes', () => {
		const editor = at(melody(), 0, 1);
		checkToggle(editor, () => editor.run('tap'), ['tap']);
		expect(editor.score.tracks[0].staves[0].bars[0].voices[0].beats[1].tap).toBe(true);
		at(editor, 0, 3);
		expect(editor.run('tap')).toBeNull();
	});

	it('does nothing to a string without a note', () => {
		const editor = at(melody(), 0, 0, 4);
		for (const run of [
			() => editor.run('palmMute'),
			() => editor.run('bend', undefined),
			() => editor.run('vibrato', 'slight'),
			() => editor.run('harmonic', 'natural'),
			() => editor.run('slide', 'outUp'),
			() => editor.run('accent', 'normal')
		]) {
			expect(run()).toBeNull();
		}
		expect(editor.history.canUndo).toBe(false);
	});
});
