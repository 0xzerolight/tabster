import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { chordShapes, commonShape } from './chord-shapes';

const load = (tex: string) => alphaTab.importer.ScoreLoader.loadAlphaTex(tex);

/** The kinds of chord detection names, as intervals above the root. */
const KINDS: Record<string, number[]> = {
	'': [0, 4, 7],
	m: [0, 3, 7],
	'5': [0, 7],
	'7': [0, 4, 7, 10],
	m7: [0, 3, 7, 10],
	maj7: [0, 4, 7, 11],
	sus4: [0, 5, 7],
	sus2: [0, 2, 7],
	'7sus4': [0, 5, 7, 10],
	'6': [0, 4, 7, 9],
	m6: [0, 3, 7, 9],
	add9: [0, 2, 4, 7],
	madd9: [0, 2, 3, 7],
	'9': [0, 2, 4, 7, 10],
	m9: [0, 2, 3, 7, 10],
	maj9: [0, 2, 4, 7, 11],
	dim: [0, 3, 6],
	m7b5: [0, 3, 6, 10],
	dim7: [0, 3, 6, 9],
	aug: [0, 4, 8],
	mMaj7: [0, 3, 7, 11]
};
const ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const SLASHES =
	'C/D C/E C/G C/B D/F# D/A D/C Dm/A Dm/F E/G# E/B Em/B Em/D Em/G F/A F/C F/G F#m/E G/A G/B G/D G/F G/F# A/C# A/E A/G Am/C Am/E Am/G B/D# Bm/A Bm/F#'.split(
		' '
	);

/** What a shape sounds in standard tuning, lowest string first. */
const sounding = (frets: number[]) =>
	frets.flatMap((fret, string) => (fret < 0 ? [] : [[40, 45, 50, 55, 59, 64][string] + fret]));

const written = (frets: number[] | undefined) =>
	frets?.map((fret) => (fret < 0 ? 'x' : fret)).join(' ');

describe('commonShape', () => {
	it.each(Object.keys(KINDS))('sounds every root of "%s" right, its root lowest', (kind) => {
		ROOTS.forEach((letter, root) => {
			const shape = commonShape(letter + kind);
			expect(shape, letter + kind).not.toBeNull();
			const notes = sounding(shape!.frets);
			expect(Math.min(...notes) % 12, letter + kind).toBe(root);
			const intervals = new Set(notes.map((note) => (note - root) % 12));
			// The fifth is the one note a shape may leave out.
			for (const interval of KINDS[kind]) {
				if (interval !== 7 || kind === '5') expect(intervals, letter + kind).toContain(interval);
			}
			for (const interval of intervals) expect(KINDS[kind], letter + kind).toContain(interval);
			// A hand spans four frets, and every one of them is on the diagram.
			const held = shape!.frets.filter((fret) => fret > 0);
			expect(Math.max(...held) - Math.min(...held), letter + kind).toBeLessThan(4);
			expect(Math.max(...held), letter + kind).toBeLessThanOrEqual(12);
			expect(Math.min(...held)).toBeGreaterThanOrEqual(shape!.firstFret);
			expect(Math.max(...held)).toBeLessThan(shape!.firstFret + shape!.rows);
		});
	});

	it.each(SLASHES)('sounds %s right, over its bass', (name) => {
		const [, root, kind, bass] = /^([A-G]#?)(m?)\/(.*)$/.exec(name)!;
		const notes = sounding(commonShape(name)!.frets);
		const pitch = (letter: string) =>
			ROOTS.indexOf(letter === 'G#' ? 'Ab' : letter === 'D#' ? 'Eb' : letter);
		expect(notes[0] % 12).toBe(pitch(bass));
		expect(notes[0]).toBe(Math.min(...notes));
		const chord = KINDS[kind].map((interval) => (pitch(root) + interval) % 12);
		for (const note of chord) expect(notes.map((each) => each % 12)).toContain(note);
		for (const note of notes.slice(1)) expect([...chord, pitch(bass)]).toContain(note % 12);
	});

	it('knows the shapes players expect, whatever the spelling', () => {
		const frets = (name: string) => written(commonShape(name)?.frets);
		expect(frets('G')).toBe('3 2 0 0 0 3');
		expect(frets('F')).toBe('1 3 3 2 1 1');
		expect(frets('Bm')).toBe('x 2 4 4 3 2');
		expect(frets('G#m')).toBe('4 6 6 4 4 4');
		expect(frets('Abm')).toBe(frets('G#m'));
		expect(frets('Dbmaj7')).toBe('x 4 6 5 6 4');
		expect(frets('CM7')).toBe(frets('Cmaj7'));
		expect(frets('Bsus')).toBe(frets('Bsus4'));
		expect(commonShape('Bm')).toMatchObject({
			firstFret: 1,
			rows: 4,
			barres: [{ fret: 2, from: 1, to: 5 }]
		});
		expect(commonShape('G#m')).toMatchObject({
			firstFret: 4,
			barres: [{ fret: 4, from: 0, to: 5 }]
		});
	});

	it('has none for a chord outside its tables', () => {
		for (const name of ['G13', 'Bb/C', 'N.C.', '']) expect(commonShape(name)).toBeNull();
	});
});

describe('chordShapes', () => {
	const song = (head: string, bars = ':1 3.1{ch "G"} |') =>
		load(`\\track "Guitar" { instrument acousticguitarsteel } \\staff { tabs } ${head} ${bars}`);
	const STANDARD = '\\tuning (E4 B3 G3 D3 A2 E2)';

	it('takes the file’s own shape first, and the common one for the rest', () => {
		const shapes = chordShapes(
			song(
				`${STANDARD} \\chord ("G" 3 3 4 5 5 3) { firstfret 3 barre 3 } \\chord ("Bb7/D" 6 6 7 6 5 x)`
			)
		);
		expect(shapes('G')).toEqual({
			frets: [3, 5, 5, 4, 3, 3],
			firstFret: 3,
			rows: 4,
			barres: [{ fret: 3, from: 0, to: 5 }]
		});
		expect(written(shapes('C')?.frets)).toBe('x 3 2 0 1 0');
		expect(written(shapes('Bb7/D')?.frets)).toBe('x 5 6 7 6 6');
		expect(shapes('G13')).toBeNull();
	});

	it('leaves out a diagram the file says not to show', () => {
		const score = song(
			`${STANDARD} \\chord ("G" 3 1 2 2 0 x) { showdiagram false } \\chord ("C" 3 5 5 5 3 x)`
		);
		const shapes = chordShapes(score);
		expect(written(shapes('G')?.frets)).toBe('3 2 0 0 0 3');
		expect(written(shapes('C')?.frets)).toBe('x 3 5 5 5 3');
	});

	it('has only the file’s own shapes in another tuning, or without a guitar', () => {
		const dropped = chordShapes(
			song('\\tuning (E4 B3 G3 D3 A2 D2) \\chord ("D5" x x x 0 0 0)', ':1 (0.6 0.5 0.4){ch "D5"} |')
		);
		expect(written(dropped('D5')?.frets)).toBe('0 0 0 x x x');
		expect(dropped('G')).toBeNull();
		const piano = load(
			'\\track "Piano" { instrument acousticgrandpiano } \\staff { score } :1 (C4 E4 G4) |'
		);
		expect(chordShapes(piano)('C')).toBeNull();
	});

	it('draws no diagram from a chord that has only a name', () => {
		expect(written(chordShapes(song(STANDARD))('G')?.frets)).toBe('3 2 0 0 0 3');
	});
});
