import { describe, expect, it } from 'vitest';
import { familyOf, touchOf, touchSensitive } from './families';

describe('familyOf', () => {
	it('names the family of every General MIDI program', () => {
		const family = (programs: number[]) => programs.map(familyOf);
		expect(family([0, 3, 6, 7])).toEqual(['piano', 'piano', 'piano', 'piano']);
		expect(family([4, 5])).toEqual(['electricPiano', 'electricPiano']);
		expect(family([8, 15, 47, 108, 114])).toEqual(Array(5).fill('mallets'));
		expect(family([16, 18, 19, 20, 21, 23])).toEqual([
			'organ',
			'organ',
			'pipeOrgan',
			'freeReed',
			'freeReed',
			'freeReed'
		]);
		expect(family([24, 31, 104, 107])).toEqual(Array(4).fill('guitar'));
		expect(family([32, 39])).toEqual(['bass', 'bass']);
		expect(family([40, 44, 110])).toEqual(['bowed', 'bowed', 'bowed']);
		expect(family([45, 46])).toEqual(['plucked', 'plucked']);
		expect(family([48, 51, 55])).toEqual(['ensemble', 'ensemble', 'ensemble']);
		expect(family([52, 54, 85, 91])).toEqual(Array(4).fill('voice'));
		expect(family([56, 63])).toEqual(['brass', 'brass']);
		expect(family([64, 79, 109, 111])).toEqual(Array(4).fill('wind'));
		expect(family([80, 84, 86, 87])).toEqual(Array(4).fill('lead'));
		expect(family([88, 90, 92, 103])).toEqual(Array(4).fill('pad'));
		expect(family([119, 127, 200, -1])).toEqual(Array(4).fill('other'));
		for (let program = 0; program < 128; program++) expect(familyOf(program)).toBeTypeOf('string');
	});
});

describe('touchOf', () => {
	it('strums a guitar, strikes keys and plucked strings, starts the rest together', () => {
		expect(touchOf('guitar')).toBe('strummed');
		expect(
			['piano', 'electricPiano', 'mallets', 'plucked'].map((f) => touchOf(f as never))
		).toEqual(Array(4).fill('struck'));
		expect(['bass', 'organ', 'bowed', 'voice', 'lead'].map((f) => touchOf(f as never))).toEqual(
			Array(5).fill('together')
		);
	});

	it('knows an organ plays every note alike', () => {
		expect(touchSensitive('organ')).toBe(false);
		expect(touchSensitive('pipeOrgan')).toBe(false);
		expect(touchSensitive('freeReed')).toBe(false);
		expect(touchSensitive('piano')).toBe(true);
	});
});
