import { describe, expect, it } from 'vitest';
import { instrumentFamily, instrumentName, noteLetter, noteName, tuningName } from './music';

describe('noteName', () => {
	it('names MIDI notes with their octave, middle C being C4', () => {
		expect(noteName(60)).toBe('C4');
		expect(noteName(40)).toBe('E2');
		expect(noteName(63)).toBe('Eb4');
		expect(noteName(23)).toBe('B0');
		expect(noteLetter('Eb4')).toBe('Eb');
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
		['unrecognised', [40, 45, 50, 55, 59, 63], null],
		['one string', [40], null],
		['no strings', [], null]
	];

	it.each(cases)('%s', (_, strings, expected) => {
		expect(tuningName(strings)).toBe(expected);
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
});
