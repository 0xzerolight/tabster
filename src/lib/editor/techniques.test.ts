import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import type { Editor } from './editor';
import { barFill, type Note, type Score } from './model';
import { bendOf, naturalHarmonicValue, techniquesAt, techniquesOf } from './techniques';
import { editorFor, guitarTex, reopened, serialised } from './testing';
import { midiOfScore, played, Q } from '#lib/player/testing.js';
import { trackSpecOf } from './tracks';
import { standardTuning } from '#lib/tunings.js';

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

	it('links a note to the first beat of the next bar, but no further', () => {
		const editor = at(editorFor(guitarTex(':4 5.1 7.2 5.3 r | 5.1 7.2 r r')), 0, 0);
		checkToggle(editor, () => editor.run('hammer'), ['hammer']);
		const undone = editor.history.top;
		at(editor, 0, 1, 2);
		expect(editor.run('hammer')).toBeNull();
		expect(editor.run('slide', 'legato')).toBeNull();
		expect(editor.history.top).toBe(undone);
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

	it('palm mutes and rings every note of the beat, from any string', () => {
		const editor = at(editorFor(guitarTex(':4 (3.1 3.2 5.3) 7.1 r r')), 0, 0, 2);
		const names = () => editor.target()!.beat.notes.map((note) => techniquesOf(note.beat, note));
		editor.run('letRing');
		expect(names()).toEqual([['letRing'], ['letRing'], ['letRing']]);
		// A chord that has it on some notes gets it on all, then loses it.
		noteAt(editor.score, 0, 0, 1).isLetRing = false;
		at(editor, 0, 0, 6);
		expect(techniquesAt(editor.target()!.beat, null)).toEqual([]);
		editor.run('letRing');
		expect(names()).toEqual([['letRing'], ['letRing'], ['letRing']]);
		expect(techniquesAt(editor.target()!.beat, null)).toEqual(['letRing']);
		editor.run('letRing');
		editor.run('palmMute');
		expect(names()).toEqual([['palmMute'], ['palmMute'], ['palmMute']]);
		editor.undo();
		expect(names()).toEqual([[], [], []]);
		expect(at(editor, 0, 2).run('letRing')).toBeNull();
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

	it('makes a grace note of a beat, and a beat of the rhythm in use again', () => {
		const editor = at(melody(), 0, 1);
		editor.run('setDuration', 16);
		checkToggle(editor, () => editor.run('graceNote'), ['grace']);
		const beats = () => editor.score.tracks[0].staves[0].bars[0].voices[0].beats;
		expect(beats()[1].graceType).toBe(alphaTab.model.GraceType.BeforeBeat);
		expect(barFill(beats()[0].voice.bar)).toBe('short');
		// A grace note takes no time of its own: its length is not the editor's to set.
		for (const change of [
			() => editor.run('setDuration', 4),
			() => editor.run('shorter'),
			() => editor.run('dot'),
			() => editor.run('triplet')
		]) {
			expect(change()).toBeNull();
		}
		editor.run('graceNote');
		expect(caretTechniques(editor)).toEqual([]);
		expect(beats()[1].duration).toBe(16);
	});

	it('makes no grace note of a rest', () => {
		expect(at(melody(), 0, 3).run('graceNote')).toBeNull();
	});

	it('picks a beat in tremolo, at three speeds', () => {
		const editor = at(melody(), 0, 0);
		checkToggle(editor, () => editor.run('tremolo', 32), ['tremolo:32']);
		checkToggle(editor, () => editor.run('tremolo', 16), ['tremolo:16']);
		checkToggle(editor, () => editor.run('tremolo', 8), ['tremolo:8']);
		editor.run('tremolo', 8);
		expect(caretTechniques(editor)).toEqual([]);
	});

	it('writes pick strokes and strums, down and up', () => {
		const editor = at(editorFor(guitarTex(':4 (3.1 3.2 5.3) 7.1 r r')), 0, 0);
		checkToggle(editor, () => editor.run('pickStroke', 'down'), ['stroke:down']);
		checkToggle(editor, () => editor.run('pickStroke', 'up'), ['stroke:up']);
		editor.run('pickStroke', 'up');
		checkToggle(editor, () => editor.run('strum', 'down'), ['strum:down']);
		checkToggle(editor, () => editor.run('strum', 'up'), ['strum:up']);
		editor.run('strum', 'up');
		expect(caretTechniques(editor)).toEqual([]);
		const reread = (() => {
			editor.run('strum', 'down');
			return roundTrip(editor.score).tracks[0].staves[0].bars[0].voices[0].beats[0];
		})();
		expect(reread.brushType).toBe(alphaTab.model.BrushType.BrushDown);
		expect(reread.brushDuration).toBe(60);
		// One string is no strum, a rest has no stroke.
		expect(at(editor, 0, 1).run('strum', 'down')).toBeNull();
		expect(at(editor, 0, 2).run('pickStroke', 'down')).toBeNull();
		expect(at(editor, 0, 2).run('tremolo', 16)).toBeNull();
	});

	it('marks a note staccato, beside an accent', () => {
		const editor = at(melody(), 0, 0);
		editor.run('accent', 'heavy');
		checkToggle(editor, () => editor.run('staccato'), ['staccato', 'accent:heavy']);
		editor.run('staccato');
		expect(caretTechniques(editor)).toEqual(['accent:heavy']);
	});

	it('trills with a fret above, which follows the note and the tuning', () => {
		const editor = at(editorFor(guitarTex('\\capo 2 :4 5.1 7.1 5.2 r')), 0, 0);
		checkToggle(editor, () => editor.run('trill', 1), ['trill:1']);
		checkToggle(editor, () => editor.run('trill', 2), ['trill:2']);
		const note = () => noteAt(editor.score, 0, 0, 1);
		expect(note().trillFret).toBe(7);
		// As a Guitar Pro 7 file has it: sixteenths.
		expect(note().trillSpeed).toBe(16);
		editor.run('setFret', 9);
		expect(note().trillFret).toBe(11);
		const { tuning, ...spec } = trackSpecOf(editor.score.tracks[0]);
		const before = serialised(editor.score);
		editor.editTrack({ ...spec, capo: 0, tuning: tuning.map((each) => each - 2) });
		expect(note().trillFret).toBe(11);
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
		editor.run('trill', 2);
		expect(caretTechniques(editor)).toEqual([]);
	});

	it('pastes a trill at the same frets into a track tuned otherwise', () => {
		const editor = at(editorFor(guitarTex(':4 5.1 7.1 5.2 r')), 0, 0);
		editor.run('trill', 2);
		editor.copyBars(null);
		editor.addTrack({
			name: 'Low',
			instrument: 30,
			tuning: standardTuning(6).map((n) => n - 5),
			capo: 0
		});
		editor.pasteBars();
		const [pasted] = editor.score.tracks[1].staves[0].bars[0].voices[0].beats[0].notes;
		expect([pasted.fret, pasted.trillFret]).toEqual([5, 7]);
	});

	it('does nothing to a string without a note', () => {
		const editor = at(melody(), 0, 0, 4);
		for (const run of [
			() => editor.run('ghostNote'),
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

describe('the sound of a technique added in the editor', () => {
	/** The notes of an edited tab as the synthesizer plays them: [tick, key], and until when. */
	function sounds(editor: Editor) {
		const notes = played(midiOfScore(editor.score));
		// The same on every play, and when the tab is opened again.
		expect(played(midiOfScore(editor.score))).toEqual(notes);
		expect(played(midiOfScore(reopened(editor.score)))).toEqual(notes);
		for (const note of notes) {
			expect(note.velocity).toBeGreaterThan(0);
			expect(note.end).toBeGreaterThan(note.tick);
		}
		const starts = notes.map(({ tick, key }) => `${tick}:${key}`);
		expect(new Set(starts).size).toBe(starts.length);
		return notes;
	}
	const ticksOf = (notes: { tick: number }[]) => notes.map((note) => note.tick);

	it('plays a grace note just before the next beat, once', () => {
		const editor = at(editorFor(guitarTex(':4 5.1 3.1 8.1 r')), 0, 1);
		editor.run('graceNote');
		const notes = sounds(editor);
		expect(notes.map((note) => note.key)).toEqual([69, 67, 72]);
		expect(ticksOf(notes)).toEqual([0, Q - 120, Q]);
		expect(notes[0].end).toBeLessThanOrEqual(Q - 120);
		// Before the song's first beat, too.
		const first = at(editorFor(guitarTex(':4 3.1 5.1 r r')), 0, 0);
		first.run('graceNote');
		expect(ticksOf(sounds(first))).toEqual([-120, 0]);
	});

	it('repeats a tremolo-picked note through its beat', () => {
		const editor = at(editorFor(guitarTex(':4 5.1 7.1 r r')), 0, 0);
		editor.run('tremolo', 16);
		const notes = sounds(editor);
		expect(notes.map((note) => note.key)).toEqual([69, 69, 69, 69, 71]);
		expect(ticksOf(notes)).toEqual([0, 240, 480, 720, Q]);
		editor.run('tremolo', 32);
		expect(sounds(editor)).toHaveLength(9);
		editor.run('tremolo', 8);
		expect(sounds(editor)).toHaveLength(3);
	});

	it('trills between the note and the fret above', () => {
		const editor = at(editorFor(guitarTex('\\capo 2 :4 5.1 7.1 r r')), 0, 0);
		editor.run('trill', 2);
		const notes = sounds(editor);
		expect(notes.map((note) => note.key)).toEqual([71, 73, 71, 73, 73]);
		expect(ticksOf(notes)).toEqual([0, 240, 480, 720, Q]);
	});

	it('strums a chord string after string, down from the lowest and up from the highest', () => {
		const editor = at(editorFor(guitarTex(':4 (0.6 2.5 2.4) r r r')), 0, 0);
		editor.run('strum', 'down');
		expect(sounds(editor).map(({ tick, key }) => [tick, key])).toEqual([
			[0, 40],
			[30, 47],
			[60, 52]
		]);
		editor.run('strum', 'up');
		expect(sounds(editor).map(({ tick, key }) => [tick, key])).toEqual([
			[0, 52],
			[30, 47],
			[60, 40]
		]);
	});

	it('cuts a staccato note short', () => {
		const editor = at(editorFor(guitarTex(':4 5.1 7.1 r r')), 0, 0);
		const [whole] = sounds(editor);
		editor.run('staccato');
		const [short] = sounds(editor);
		expect(short.end).toBeLessThanOrEqual(whole.end / 2);
	});
});
