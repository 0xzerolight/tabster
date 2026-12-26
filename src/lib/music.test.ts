import { describe, expect, it } from 'vitest';
import {
	instrumentFamily,
	instrumentName,
	noteLetter,
	noteName,
	noteNumber,
	tuningName,
	tuningNoteName
} from './music';
import { TUNING_PRESETS } from './tunings';

describe('noteName', () => {
	it('names MIDI notes with their octave, middle C being C4', () => {
		expect(noteName(60)).toBe('C4');
		expect(noteName(40)).toBe('E2');
		expect(noteName(63)).toBe('Eb4');
		expect(noteName(23)).toBe('B0');
		expect(noteLetter('Eb4')).toBe('Eb');
	});

	it('spells a note on its own as guitarists mostly do', () => {
		const letters = Array.from({ length: 12 }, (_, step) => noteLetter(noteName(60 + step)));
		expect(letters.join(' ')).toBe('C C# D Eb E F F# G Ab A Bb B');
	});

	it('is read back, in either spelling', () => {
		for (const midi of [0, 23, 40, 61, 63, 127]) expect(noteNumber(noteName(midi))).toBe(midi);
		expect(noteNumber('Db4')).toBe(61);
		expect(noteNumber('G#2')).toBe(44);
		expect(noteNumber('H2')).toBeNaN();
	});
});

describe('tuningName', () => {
	// MIDI notes, lowest string first.
	const cases: [string, number[], string | null][] = [
		['guitar standard', [40, 45, 50, 55, 59, 64], 'E Standard'],
		['half step down', [39, 44, 49, 54, 58, 63], 'Eb Standard'],
		['whole step down', [38, 43, 48, 53, 57, 62], 'D Standard'],
		['C# standard', [37, 42, 47, 52, 56, 61], 'C# Standard'],
		['drop D', [38, 45, 50, 55, 59, 64], 'Drop D'],
		['drop C#', [37, 44, 49, 54, 58, 63], 'Drop C#'],
		['DADGAD', [38, 45, 50, 55, 57, 62], 'DADGAD'],
		['open G', [38, 43, 50, 55, 59, 62], 'Open G'],
		['open D', [38, 45, 50, 54, 57, 62], 'Open D'],
		['open E', [40, 47, 52, 56, 59, 64], 'Open E'],
		['open C', [36, 43, 48, 55, 60, 64], 'Open C'],
		['7-string standard', [35, 40, 45, 50, 55, 59, 64], 'E Standard'],
		['7-string drop A', [33, 40, 45, 50, 55, 59, 64], 'Drop A'],
		['8-string standard', [30, 35, 40, 45, 50, 55, 59, 64], 'E Standard'],
		['4-string bass standard', [28, 33, 38, 43], 'E Standard'],
		['4-string bass drop D', [26, 33, 38, 43], 'Drop D'],
		['5-string bass standard', [23, 28, 33, 38, 43], 'E Standard'],
		['5-string bass, whole step down', [21, 26, 31, 36, 41], 'D Standard'],
		['5-string bass with a high C', [28, 33, 38, 43, 48], 'E Standard'],
		['5-string bass with a high C, whole step down', [26, 31, 36, 41, 46], 'D Standard'],
		['6-string bass standard', [23, 28, 33, 38, 43, 48], 'E Standard'],
		['DADGAD a half step down', [37, 44, 49, 54, 56, 61], 'C#G#C#F#G#C#'],
		['unrecognised', [40, 45, 50, 55, 59, 63], null],
		['one string', [40], null],
		['no strings', [], null]
	];

	it.each(cases)('%s', (_, strings, expected) => {
		expect(tuningName(strings)).toBe(expected);
	});
});

describe('tuningNoteName', () => {
	const letters = (strings: number[]) =>
		strings.map(tuningNoteName(strings)).map(noteLetter).join(' ');

	it.each([
		['Drop C#', [37, 44, 49, 54, 58, 63], 'C# G# C# F# A# D#'],
		['C# standard', [37, 42, 47, 52, 56, 61], 'C# F# B E G# C#'],
		['Eb standard', [39, 44, 49, 54, 58, 63], 'Eb Ab Db Gb Bb Eb'],
		['drop D', [38, 45, 50, 55, 59, 64], 'D A D G B E'],
		['C standard', [36, 41, 46, 51, 55, 60], 'C F Bb Eb G C'],
		['F standard, a bass', [29, 34, 39, 44], 'F Bb Eb Ab'],
		['Drop B', [35, 42, 47, 52, 56, 61], 'B F# B E G# C#'],
		['open D', [38, 45, 50, 54, 57, 62], 'D A D F# A D'],
		['open E', [40, 47, 52, 56, 59, 64], 'E B E G# B E'],
		['8 strings', [30, 35, 40, 45, 50, 55, 59, 64], 'F# B E A D G B E'],
		['10 strings', TUNING_PRESETS[10][0].notes, 'G# C# F# B E A D G B E'],
		['no named tuning', [40, 45, 50, 55, 61, 63], 'E A D G C# Eb']
	])('spells %s one way', (_, strings, expected) => {
		expect(letters(strings)).toBe(expected);
	});

	it('gives every preset whose name has a sharp or a flat notes that agree', () => {
		for (const { name, notes } of Object.values(TUNING_PRESETS).flat()) {
			const lowest = /\b([A-G][#b])/.exec(name)?.[1];
			if (!lowest) continue;
			expect(letters(notes).split(' ')[0], name).toBe(lowest);
			expect(letters(notes), name).not.toMatch(lowest.endsWith('#') ? /b/ : /#/);
		}
	});
});

describe('instruments', () => {
	it('names General MIDI programs and their families', () => {
		expect(instrumentName(29, false)).toBe('Overdriven Guitar');
		expect(instrumentName(33, false)).toBe('Electric Bass (finger)');
		expect(instrumentName(0, true)).toBe('Drums');
		expect(instrumentFamily(25, false)).toBe('Guitar');
		expect(instrumentFamily(33, false)).toBe('Bass');
		expect(instrumentFamily(73, false)).toBe('Pipe');
		expect(instrumentFamily(0, true)).toBe('Drums');
		expect(instrumentName(300, false)).toBe('Gunshot');
	});

	it('calls a track named as a voice Vocals, whatever sound stands in for the singer', () => {
		for (const name of ['Vocals', 'Lead vocal', 'Chester Voice Sample', 'BACKING VOCALS']) {
			expect(instrumentName(65, false, name), name).toBe('Vocals');
			expect(instrumentFamily(65, false, name), name).toBe('Vocals');
		}
		expect(instrumentFamily(65, false, 'Saxophone')).toBe('Reed');
		// A guitar or bass that doubles the singer, and drums, stay what they are.
		expect(instrumentFamily(25, false, 'Guitar (vocal line)')).toBe('Guitar');
		expect(instrumentFamily(33, false, 'Voice bass')).toBe('Bass');
		expect(instrumentFamily(0, true, 'Vocal percussion')).toBe('Drums');
	});
});
