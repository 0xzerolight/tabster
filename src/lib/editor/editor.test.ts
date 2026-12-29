import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { drawn } from '#lib/player/testing.js';
import { fixtureText } from '#lib/server/testing.js';
import type { Editor } from './editor';
import { barFill, Duration, emptyBeat, freeTicks, type Score } from './model';
import { describeScore, editorFor, guitarTex, reopened } from './testing';

/** Puts the caret on a bar and beat (from 0) and a string as alphaTex counts it (1 the highest). */
function at(editor: Editor, bar: number, beat: number, string = 1): Editor {
	editor.caret = { ...editor.caret, bar, beat, string: 7 - string };
	return editor;
}

const twoBars = () => editorFor(guitarTex(':4 0.1 1.1 3.1 5.2 | 3.2 0.2 (2.3 3.4) r'));

describe('set fret', () => {
	it('changes the fret of the note on the caret string', () => {
		const editor = at(twoBars(), 0, 1);
		expect(editor.run('setFret', 7)).toEqual({ firstBar: 0, caret: editor.caret });
		expect(describeScore(editor.score)).toBe(
			'4:0.1, 4:7.1, 4:3.1, 4:5.2 | 4:3.2, 4:0.2, 4:2.3 3.4, 4:r'
		);
	});

	it('adds a note on an empty string, and turns a rest into a note', () => {
		const editor = at(twoBars(), 0, 0, 3);
		editor.run('setFret', 2);
		at(editor, 1, 3, 6).run('setFret', 0);
		expect(describeScore(editor.score)).toBe(
			'4:0.1 2.3, 4:1.1, 4:3.1, 4:5.2 | 4:3.2, 4:0.2, 4:2.3 3.4, 4:0.6'
		);
	});

	it('fills an empty bar and unties a tied note', () => {
		const editor = editorFor(guitarTex(':4 5.1 -.1 r r | :1 r'));
		at(editor, 1, 0).run('deleteBeat');
		expect(describeScore(editor.score)).toBe('4:5.1, 4:-5.1, 4:r, 4:r | 1:e');
		editor.run('setFret', 3);
		at(editor, 0, 1).run('setFret', 7);
		expect(describeScore(editor.score)).toBe('4:5.1, 4:7.1, 4:r, 4:r | 4:3.1');
	});

	it('does nothing for the fret the note has or one out of range', () => {
		const editor = at(twoBars(), 0, 0);
		expect(editor.run('setFret', 0)).toBeNull();
		expect(editor.run('setFret', 25)).toBeNull();
		expect(editor.run('setFret', -1)).toBeNull();
		expect(editor.history.canUndo).toBe(false);
	});
});

describe('two-digit frets', () => {
	it('makes 10 to 24 from two digits typed in quick succession', () => {
		const editor = at(twoBars(), 0, 0);
		editor.typeDigit(1, 1000);
		editor.typeDigit(2, 1500);
		expect(editor.target()?.note?.fret).toBe(12);
		// One undo takes both digits back.
		editor.undo();
		expect(editor.target()?.note?.fret).toBe(0);
	});

	it('starts a new fret when the second digit is late, far, or would pass 24', () => {
		const editor = at(twoBars(), 0, 0);
		editor.typeDigit(1, 0);
		editor.typeDigit(2, 5000);
		expect(editor.target()?.note?.fret).toBe(2);
		editor.typeDigit(3, 9000);
		expect(editor.target()?.note?.fret).toBe(3);
		editor.typeDigit(5, 9100);
		expect(editor.target()?.note?.fret).toBe(5);
		editor.typeDigit(2, 12000);
		editor.typeDigit(4, 12100);
		expect(editor.target()?.note?.fret).toBe(24);
		// A third digit replaces a two-digit fret.
		editor.typeDigit(1, 12200);
		expect(editor.target()?.note?.fret).toBe(1);
	});

	it('takes an open string off with a second 0, and puts it back with a third', () => {
		const editor = at(twoBars(), 0, 0, 2);
		editor.typeDigit(0, 0);
		expect(describeScore(editor.score)).toMatch(/^4:0\.1 0\.2,/);
		editor.typeDigit(0, 100);
		expect(describeScore(editor.score)).toMatch(/^4:0\.1,/);
		at(editor, 0, 0).typeDigit(0, 200);
		expect(describeScore(editor.score)).toMatch(/^4:r,/);
		editor.undo();
		expect(describeScore(editor.score)).toMatch(/^4:0\.1,/);
		// The second digit of a 10 is no open string, and a 0 on another fret sets it.
		editor.typeDigit(1, 1000);
		editor.typeDigit(0, 1100);
		expect(editor.target()?.note?.fret).toBe(10);
		editor.typeDigit(0, 9000);
		expect(editor.target()?.note?.fret).toBe(0);
	});

	it('unties a tied open string with a 0', () => {
		const editor = at(editorFor(guitarTex(':4 0.1 -.1 r r')), 0, 1);
		editor.typeDigit(0, 0);
		expect(describeScore(editor.score)).toBe('4:0.1, 4:0.1, 4:r, 4:r');
	});

	it('does not join digits typed on different notes', () => {
		const editor = at(twoBars(), 0, 0);
		editor.typeDigit(1, 0);
		editor.move('right');
		editor.typeDigit(2, 100);
		expect(describeScore(editor.score)).toMatch(/^4:1\.1, 4:2\.1,/);
		editor.undo();
		editor.undo();
		expect(describeScore(editor.score)).toMatch(/^4:0\.1, 4:1\.1,/);
	});
});

describe('delete note', () => {
	it('removes the note on the caret string; a beat without notes is a rest', () => {
		const editor = at(twoBars(), 1, 2, 3);
		editor.run('deleteNote');
		expect(describeScore(editor.score)).toMatch(/4:3\.4, 4:r$/);
		at(editor, 1, 2, 4).run('deleteNote');
		expect(describeScore(editor.score)).toMatch(/4:0\.2, 4:r, 4:r$/);
	});

	it('does nothing on a string without a note', () => {
		expect(at(twoBars(), 0, 0, 2).run('deleteNote')).toBeNull();
	});

	it('unties the note that was tied to it', () => {
		const editor = at(editorFor(guitarTex(':4 5.1 -.1 7.2 r')), 0, 0);
		editor.run('deleteNote');
		expect(describeScore(editor.score)).toBe('4:r, 4:5.1, 4:7.2, 4:r');
		editor.undo();
		expect(describeScore(editor.score)).toBe('4:5.1, 4:-5.1, 4:7.2, 4:r');
	});
});

describe('duration', () => {
	it('sets the duration from whole to 64th', () => {
		const editor = at(twoBars(), 0, 0);
		editor.run('setDuration', Duration.Eighth);
		expect(describeScore(editor.score)).toMatch(/^8:0\.1, 4:1\.1/);
		expect(editor.run('setDuration', Duration.Eighth)).toBeNull();
		expect(editor.run('setDuration', Duration.OneHundredTwentyEighth)).toBeNull();
	});

	it('steps shorter and longer, stopping at 64th and whole', () => {
		const editor = at(twoBars(), 0, 0);
		const duration = () => editor.target()?.beat.duration;
		editor.run('shorter');
		expect(duration()).toBe(8);
		for (let i = 0; i < 6; i++) editor.run('shorter');
		expect(duration()).toBe(64);
		expect(editor.run('shorter')).toBeNull();
		for (let i = 0; i < 6; i++) editor.run('longer');
		expect(duration()).toBe(1);
		expect(editor.run('longer')).toBeNull();
	});

	it('marks bars that are too short or too long, as Guitar Pro does', () => {
		const editor = at(twoBars(), 0, 0);
		const bar = () => editor.score.tracks[0].staves[0].bars[0];
		expect(barFill(bar())).toBe('full');
		editor.run('shorter');
		expect(barFill(bar())).toBe('short');
		editor.run('longer');
		editor.run('longer');
		expect(barFill(bar())).toBe('long');
	});

	it.each([
		['a septuplet', ':16 {tu 7} 1.1 1.1 1.1 1.1 1.1 1.1 1.1 :4 r r r'],
		['a nonuplet', ':32 {tu 9} 1.1 1.1 1.1 1.1 1.1 1.1 1.1 1.1 1.1 :4 r r r'],
		['a breve', '\\ts 4 2 :-2 3.1'],
		['a pickup with a septuplet', '\\ac :16 {tu 7} 1.1 1.1 1.1 1.1 1.1 1.1 1.1']
	])('counts a bar with %s as full', (_, bars) => {
		const [bar] = editorFor(guitarTex(bars)).score.tracks[0].staves[0].bars;
		expect(barFill(bar)).toBe('full');
		expect(freeTicks(bar)).toBe(0);
	});

	it('marks a bar whose septuplet lacks a note, or has a breve too many', () => {
		const fill = (bars: string) =>
			barFill(editorFor(guitarTex(bars)).score.tracks[0].staves[0].bars[0]);
		expect(fill(':16 {tu 7} 1.1 1.1 1.1 1.1 1.1 1.1 :4 r r r')).toBe('short');
		expect(fill(':-2 3.1')).toBe('long');
	});
});

describe('dot', () => {
	it('dots the beat and takes the dot off again', () => {
		const editor = at(twoBars(), 0, 2);
		editor.run('dot');
		expect(describeScore(editor.score)).toMatch(/^4:0\.1, 4:1\.1, 4d:3\.1, 4:5\.2 \|/);
		expect(barFill(editor.score.tracks[0].staves[0].bars[0])).toBe('long');
		editor.run('dot');
		expect(describeScore(editor.score)).toMatch(/^4:0\.1, 4:1\.1, 4:3\.1, 4:5\.2 \|/);
	});
});

describe('rest', () => {
	it('turns the beat into a rest, all its notes removed', () => {
		const editor = at(twoBars(), 1, 2);
		editor.run('rest');
		expect(describeScore(editor.score)).toMatch(/\| 4:3\.2, 4:0\.2, 4:r, 4:r$/);
		expect(editor.run('rest')).toBeNull();
	});

	it('turns an empty bar into a whole rest', () => {
		const editor = at(editorFor(guitarTex(':4 0.1 0.1 0.1 0.1 | :1 3.2')), 1, 0, 2);
		editor.run('deleteBeat');
		expect(describeScore(editor.score)).toMatch(/\| 1:e$/);
		editor.run('rest');
		expect(describeScore(editor.score)).toMatch(/\| 1:r$/);
	});
});

describe('tie', () => {
	it('ties a note to the previous note on its string, which it follows', () => {
		const editor = at(editorFor(guitarTex(':4 5.1 7.1 r r')), 0, 1);
		editor.run('tie');
		expect(describeScore(editor.score)).toBe('4:5.1, 4:-5.1, 4:r, 4:r');
		at(editor, 0, 0).run('setFret', 9);
		expect(describeScore(editor.score)).toBe('4:9.1, 4:-9.1, 4:r, 4:r');
		at(editor, 0, 1).run('tie');
		expect(describeScore(editor.score)).toBe('4:9.1, 4:9.1, 4:r, 4:r');
	});

	it('adds a tied note on an empty string, across the bar line', () => {
		const editor = at(editorFor(guitarTex(':4 r r r 3.2 | :4 r r r r')), 1, 0, 2);
		editor.run('tie');
		expect(describeScore(editor.score)).toBe('4:r, 4:r, 4:r, 4:3.2 | 4:-3.2, 4:r, 4:r, 4:r');
		expect(editor.score.tracks[0].staves[0].bars[1].voices[0].beats[0].notes[0].tieOrigin).toBe(
			editor.score.tracks[0].staves[0].bars[0].voices[0].beats[3].notes[0]
		);
	});

	it('does nothing without a previous note on the string', () => {
		expect(at(editorFor(guitarTex(':4 5.1 r r r')), 0, 1, 2).run('tie')).toBeNull();
	});
});

describe('tuplets', () => {
	it.each([5, 6, 7])('types %i sixteenths into a quarter, drawn as one group', (count) => {
		const editor = editorFor(guitarTex('r | 5.1'));
		editor.run('setDuration', 16);
		editor.run('tuplet', count);
		for (let note = 0; note < count; note++) {
			if (note > 0) editor.move('right');
			editor.typeDigit(note, note * 10_000);
		}
		const notes = (score: Score) => score.tracks[0].staves[0].bars[0].voices[0].beats;
		// A quarter of the bar is full.
		expect(freeTicks(notes(editor.score)[0].voice.bar)).toBe(3 * 960);
		for (const score of [editor.score, reopened(editor.score)]) {
			const beats = notes(score);
			expect(beats).toHaveLength(count);
			for (const beat of beats) {
				expect(beat).toMatchObject({ duration: 16, tupletNumerator: count, tupletDenominator: 4 });
				// The same object: compared as a value, the whole score hangs on it.
				expect(beat.tupletGroup).toBe(beats[0].tupletGroup);
			}
			const { rhythm } = drawn(score).overlay;
			expect(rhythm!.tuplets.map(({ text }) => text)).toEqual([String(count)]);
			// Two beams, each from the first note to the last.
			const lines = rhythm!.beams
				.match(/M[\d.]+ [\d.]+H[\d.]+/g)!
				.map((line) => line.split(/[MH ]/));
			const stems = rhythm!.stems.match(/M[\d.]+/g)!.map((stem) => stem.slice(1));
			expect(lines.map(([, from, , to]) => [from, to])).toEqual([
				[stems[0], stems[count - 1]],
				[stems[0], stems[count - 1]]
			]);
		}
	});

	it('changes one into another, and takes it off when chosen again', () => {
		const editor = editorFor(guitarTex(':8 3.1 5.1 7.1 r'));
		editor.run('triplet');
		editor.run('tuplet', 5);
		const beat = () => editor.target()!.beat;
		expect(beat()).toMatchObject({ tupletNumerator: 5, tupletDenominator: 4 });
		editor.run('triplet');
		expect(beat()).toMatchObject({ tupletNumerator: 3, tupletDenominator: 2 });
		editor.run('tuplet', 3);
		expect(beat().hasTuplet).toBe(false);
		expect(editor.run('tuplet', 11)).toBeNull();
	});
});

describe('triplet', () => {
	it('makes the beat a triplet and back', () => {
		const editor = at(editorFor(guitarTex(':8 0.1 1.1 3.1 0.1 1.1 3.1 r r')), 0, 0);
		editor.run('triplet');
		editor.move('right');
		editor.run('triplet');
		editor.move('right');
		editor.run('triplet');
		expect(describeScore(editor.score)).toBe(
			'8t:0.1, 8t:1.1, 8t:3.1, 8:0.1, 8:1.1, 8:3.1, 8:r, 8:r'
		);
		const beats = editor.score.tracks[0].staves[0].bars[0].voices[0].beats;
		expect(beats[0].tupletGroup).toBe(beats[2].tupletGroup);
		expect(beats[1].playbackStart).toBe(320);
		at(editor, 0, 1).run('triplet');
		expect(describeScore(editor.score)).toMatch(/^8t:0\.1, 8:1\.1, 8t:3\.1,/);
	});
});

describe('insert and delete beat', () => {
	it('inserts a rest of the same length before the caret beat', () => {
		const editor = at(twoBars(), 0, 2);
		editor.run('dot');
		editor.run('insertBeat');
		expect(describeScore(editor.score)).toMatch(/^4:0\.1, 4:1\.1, 4d:r, 4d:3\.1, 4:5\.2 \|/);
		expect(editor.caret).toMatchObject({ bar: 0, beat: 2 });
	});

	it('deletes the caret beat; the caret stays in the bar', () => {
		const editor = at(twoBars(), 1, 3);
		editor.run('deleteBeat');
		expect(describeScore(editor.score)).toMatch(/\| 4:3\.2, 4:0\.2, 4:2\.3 3\.4$/);
		expect(editor.caret).toMatchObject({ bar: 1, beat: 2 });
	});

	it('leaves an empty bar when its last beat goes, and replaces it on insert', () => {
		const editor = at(editorFor(guitarTex(':1 5.1 | :1 r')), 0, 0);
		editor.run('deleteBeat');
		expect(describeScore(editor.score)).toBe('1:e | 1:r');
		expect(editor.run('deleteBeat')).toBeNull();
		editor.run('insertBeat');
		expect(describeScore(editor.score)).toBe('1:r | 1:r');
	});
});

describe('the rhythm in use', () => {
	const last = (editor: Editor) => describeScore(editor.score).split(' | ').at(-1);

	it('is that of the first note in an empty bar', () => {
		const editor = at(editorFor(guitarTex(':8 5.1 5.1 5.1 5.1 5.1 5.1 5.1 5.1 | r')), 0, 7);
		at(editor, 1, 0).cutBars(null);
		at(editor, 0, 7).move('right');
		expect(editor.rhythm).toMatchObject({ duration: 8, dots: 0 });
		editor.run('setFret', 3);
		expect(last(editor)).toBe('8:3.1');
		editor.move('right');
		expect(last(editor)).toBe('8:3.1, 8:r');
		editor.undo();
		editor.undo();
		expect(last(editor)).toBe('1:e');
		editor.redo();
		expect(last(editor)).toBe('8:3.1');
	});

	it('goes on with a dot and a triplet', () => {
		const editor = editorFor(guitarTex(':4 5.1 | r'));
		editor.run('setDuration', Duration.Eighth);
		editor.run('triplet');
		for (let beat = 0; beat < 3; beat++) editor.move('right');
		expect(describeScore(editor.score)).toMatch(/^8t:5\.1, 8t:r, 8t:r, 8t:r \|/);
		editor.run('triplet');
		editor.run('dot');
		editor.move('right');
		expect(describeScore(editor.score)).toMatch(/8t:r, 8d:r, 8d:r \|/);
		// The same for a tied note, a rest and an inserted beat.
		editor.insertBar('after');
		editor.run('tie');
		expect(describeScore(editor.score).split(' | ')[1]).toBe('8d:-5.1');
		editor.insertBar('after');
		editor.run('rest');
		expect(describeScore(editor.score).split(' | ')[2]).toBe('8d:r');
		editor.insertBar('after');
		editor.run('insertBeat');
		editor.run('insertBeat');
		expect(describeScore(editor.score).split(' | ')[3]).toBe('8d:r, 8d:r');
	});

	it('is changed from in an empty bar, as the toolbar shows it', () => {
		const editor = editorFor(guitarTex(':8 5.1 r r r r r r r'));
		editor.run('dot');
		for (const [name, bar] of [
			['shorter', '16d:r'],
			['dot', '16:r'],
			['triplet', '16t:r']
		] as const) {
			editor.insertBar('after');
			editor.run(name);
			expect(describeScore(editor.score).split(' | ')[editor.caret.bar]).toBe(bar);
		}
		// A whole rest chosen here counts, unlike one the caret only passes.
		editor.insertBar('after');
		editor.run('triplet');
		editor.run('setDuration', Duration.Whole);
		editor.insertBar('after');
		expect(editor.rhythm).toMatchObject({ duration: 1, tupletNumerator: -1 });
	});

	it('is what fits when the bar has less time left, and stays for the next bar', () => {
		const editor = at(editorFor(guitarTex(':4 5.1 {d} 5.1 {d} | 7.1 r r r')), 0, 1);
		editor.move('right');
		expect(describeScore(editor.score)).toMatch(/^4d:5\.1, 4d:5\.1, 4:r \|/);
		editor.insertBar('after');
		editor.run('setFret', 3);
		expect(describeScore(editor.score).split(' | ')[1]).toBe('4d:3.1');
		// Seven in the time of four add up in fractions of a tick.
		const seven = at(editorFor(guitarTex('\\ts 1 4 :16 {tu 7} 1.1 1.1 1.1 1.1 1.1 1.1')), 0, 5);
		seven.move('right');
		const beats = seven.score.tracks[0].staves[0].bars[0].voices[0].beats;
		expect(beats[6]).toMatchObject({ duration: 16, tupletNumerator: 7, tupletDenominator: 4 });
		expect(barFill(beats[6].voice.bar)).toBe('full');
	});

	it('follows the caret over notes, not over bars of rest', () => {
		const editor = editorFor(guitarTex(':8 5.1 5.1 5.1 5.1 5.1 5.1 5.1 5.1 | :1 r | :2 3.1 3.1'));
		at(editor, 0, 7).move('right');
		editor.insertBar('after');
		expect(editor.rhythm).toMatchObject({ duration: 8 });
		editor.move('right');
		editor.insertBar('after');
		expect(editor.rhythm).toMatchObject({ duration: 2 });
	});
});

describe('caret movement', () => {
	it('moves between beats within a bar and across bar lines', () => {
		const editor = at(twoBars(), 0, 2);
		editor.move('right');
		expect(editor.caret).toMatchObject({ bar: 0, beat: 3 });
		editor.move('right');
		expect(editor.caret).toMatchObject({ bar: 1, beat: 0 });
		editor.move('left');
		expect(editor.caret).toMatchObject({ bar: 0, beat: 3 });
	});

	it('moves between strings and stops at the outer ones', () => {
		const editor = at(twoBars(), 0, 0, 1);
		expect(editor.move('up')).toBeNull();
		editor.move('down');
		expect(editor.caret.string).toBe(5);
		for (let i = 0; i < 6; i++) editor.move('down');
		expect(editor.caret.string).toBe(1);
		expect(editor.move('down')).toBeNull();
	});

	it('stays at the start of the score', () => {
		const editor = at(twoBars(), 0, 0);
		expect(editor.move('left')).toBeNull();
		expect(editor.caret).toMatchObject({ bar: 0, beat: 0 });
	});

	it('adds a bar in every track: right from the end of a full last bar with notes', () => {
		const tex = `${guitarTex('\\ts 3 4 :4 0.1 1.1 | 0.1 1.1 3.1')}
\\track "Second" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2) :4 0.6 r r | 0.6 r r`;
		const editor = at(editorFor(tex), 1, 1, 2);
		expect(editor.move('right')).toMatchObject({ firstBar: null });
		expect(editor.move('right')).toMatchObject({ caret: { bar: 2, beat: 0, string: 5 } });
		expect(describeScore(editor.score)).toMatch(/\| 4:0\.1, 4:1\.1, 4:3\.1 \| 1:e$/);
		expect(describeScore(editor.score, 1)).toMatch(/\| 1:e$/);
		expect(editor.score.masterBars[2].timeSignatureNumerator).toBe(3);
		// Not another one after the empty bar, nor after one of rests.
		expect(editor.move('right')).toBeNull();
		editor.run('rest');
		for (let press = 0; press < 3; press++) editor.move('right');
		expect(editor.score.masterBars).toHaveLength(3);
		expect(editor.move('right')).toBeNull();
		while (editor.score.masterBars.length > 2) expect(editor.undo()).not.toBeNull();
		expect(editor.history.canUndo).toBe(false);
		expect(editor.caret).toMatchObject({ bar: 1, beat: 2 });
		editor.redo();
		expect(editor.score.masterBars).toHaveLength(3);
		expect(editor.caret).toMatchObject({ bar: 2, beat: 0 });
	});

	it('fills a bar with time left: right from its last beat adds a rest', () => {
		const editor = at(editorFor(guitarTex(':4 0.1 1.1 | :4 r r r r')), 0, 1);
		const change = editor.move('right');
		expect(change?.firstBar).toBe(0);
		expect(describeScore(editor.score)).toMatch(/^4:0\.1, 4:1\.1, 4:r \|/);
		expect(editor.caret).toMatchObject({ bar: 0, beat: 2 });
		// Only what still fits: a half note leaves room for a quarter rest.
		editor.run('setDuration', Duration.Half);
		editor.move('right');
		expect(describeScore(editor.score)).toMatch(/^4:0\.1, 4:1\.1, 2:r \|/);
		expect(editor.caret).toMatchObject({ bar: 1, beat: 0 });
		// The rest it added is undone like any edit.
		editor.undo();
		editor.undo();
		expect(describeScore(editor.score)).toMatch(/^4:0\.1, 4:1\.1 \|/);
	});

	it('goes on to the next bar when the time left is too short for a rest', () => {
		// A full bar with a septuplet: nothing to add.
		const full = ':16 {tu 7} 1.1 1.1 1.1 1.1 1.1 1.1 1.1 :4 r r r | 1.1 r r r';
		const editor = at(editorFor(guitarTex(full)), 0, 9);
		expect(editor.move('right')).toMatchObject({ firstBar: null });
		expect(editor.caret).toMatchObject({ bar: 1, beat: 0 });
		// An unfinished triplet leaves a twelfth of the bar: a 16th and a 64th rest, then on.
		const unfinished = ':8 {tu 3} 1.1 1.1 :8 1.1 1.1 1.1 1.1 1.1 1.1 | 1.1 r r r';
		const next = at(editorFor(guitarTex(unfinished)), 0, 7);
		for (let press = 0; press < 3; press++) next.move('right');
		expect(next.caret).toMatchObject({ bar: 1, beat: 0 });
		expect(describeScore(next.score)).toMatch(/8:1\.1, 16:r, 64:r \|/);
	});

	it('puts the caret on a clicked beat, and a clicked note’s string', () => {
		const editor = twoBars();
		const staff = editor.score.tracks[0].staves[0];
		editor.place(staff.bars[1].voices[0].beats[2], 3);
		expect(editor.caret).toMatchObject({ bar: 1, beat: 2, string: 3 });
		editor.place(staff.bars[0].voices[0].beats[1]);
		expect(editor.caret).toMatchObject({ bar: 0, beat: 1, string: 3 });
	});
});

describe('undo and redo', () => {
	it('undoes and redoes every step, to any depth', () => {
		const editor = at(twoBars(), 0, 0);
		const original = describeScore(editor.score);
		editor.run('setFret', 5);
		editor.run('dot');
		at(editor, 1, 2, 3).run('deleteNote');
		editor.run('insertBeat');
		const edited = describeScore(editor.score);
		expect(edited).toBe('4d:5.1, 4:1.1, 4:3.1, 4:5.2 | 4:3.2, 4:0.2, 4:r, 4:3.4, 4:r');

		for (let i = 0; i < 4; i++) expect(editor.undo()).not.toBeNull();
		expect(describeScore(editor.score)).toBe(original);
		expect(editor.undo()).toBeNull();
		expect(editor.caret).toMatchObject({ bar: 0, beat: 0 });

		for (let i = 0; i < 4; i++) expect(editor.redo()).not.toBeNull();
		expect(describeScore(editor.score)).toBe(edited);
		expect(editor.redo()).toBeNull();
		expect(editor.caret).toMatchObject({ bar: 1, beat: 2 });
	});

	it('drops the undone steps when something new is done', () => {
		const editor = at(twoBars(), 0, 0);
		editor.run('setFret', 5);
		editor.run('setFret', 6);
		editor.undo();
		expect(editor.history.canRedo).toBe(true);
		editor.run('rest');
		expect(editor.history.canRedo).toBe(false);
		expect(describeScore(editor.score)).toMatch(/^4:r, /);
		editor.undo();
		editor.undo();
		expect(describeScore(editor.score)).toMatch(/^4:0\.1, /);
	});

	it('brings back what finishing the score changed around an edit', () => {
		// Deleting a hammer-on's destination drops the hammer-on; undo restores both.
		const editor = at(editorFor(guitarTex(':4 5.1{h} 7.1 r r')), 0, 1);
		const origin = () => editor.score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0];
		expect(origin().isHammerPullOrigin).toBe(true);
		editor.run('deleteNote');
		expect(origin().isHammerPullOrigin).toBe(false);
		editor.undo();
		expect(origin().isHammerPullOrigin).toBe(true);
		expect(origin().hammerPullDestination?.fret).toBe(7);
	});
});

describe('editable tracks', () => {
	it('edits tracks with strings or drums only', () => {
		const editor = editorFor(
			`${fixtureText('ode-to-joy')}
\\track "Piano" { instrument acousticgrandpiano } \\staff { score } C4 | r | r | r | r | r | r | r`,
			3
		);
		expect(editor.editable).toBe(false);
		expect(editor.run('setFret', 3)).toBeNull();
		expect(editor.move('right')).toBeNull();
		editor.setTrack(2);
		expect(editor.editable).toBe(true);
		editor.setTrack(1);
		expect(editor.editable).toBe(true);
		expect(editor.caret).toMatchObject({ track: 1, bar: 0, beat: 0, string: 4 });
	});
});

describe('Guitar Pro round trip', () => {
	it('keeps the edits in the file Gp7Exporter writes', () => {
		const editor = at(editorFor(fixtureText('ode-to-joy')), 2, 1, 2);
		editor.typeDigit(1, 0);
		editor.typeDigit(5, 10);
		editor.run('dot');
		at(editor, 3, 0).run('tie');
		const bytes = new alphaTab.exporter.Gp7Exporter().export(editor.score, null);
		const reread = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes);
		expect(describeScore(reread)).toBe(describeScore(editor.score));
		const beat = reread.tracks[0].staves[0].bars[2].voices[0].beats[1];
		expect(beat.notes[0].fret).toBe(15);
		expect(beat.dots).toBe(1);
	});
});

describe('a change alphaTab cannot finish', () => {
	it('is taken back whole: the score, the caret and the history stay as they were', () => {
		const editor = editorFor(guitarTex(':4 0.1 1.1 2.1 3.1 | :4 0.1 1.1 2.1 3.1 | :1 0.6'));
		const before = describeScore(editor.score);
		const caret = editor.caret;
		const bar = editor.score.tracks[0].staves[0].bars[0];
		const voice = new alphaTab.model.Voice();
		voice.addBeat(emptyBeat());
		// A second voice in the first bar only: alphaTab links it to a voice the next bar lacks.
		const step = {
			apply: () => bar.addVoice(voice),
			revert: () => void bar.voices.splice(1),
			firstBar: 0
		};
		expect(() => editor.change(step)).toThrow();
		expect(bar.voices).toHaveLength(1);
		expect(describeScore(editor.score)).toBe(before);
		expect(editor.caret).toEqual(caret);
		expect(editor.history.canUndo).toBe(false);
		expect(
			new alphaTab.exporter.Gp7Exporter().export(editor.score, null).byteLength
		).toBeGreaterThan(0);
		// The editor goes on working.
		expect(editor.insertBar('after')).not.toBeNull();
		expect(editor.history.canUndo).toBe(true);
	});
});
