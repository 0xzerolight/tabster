import { describe, expect, it } from 'vitest';
import { relabel } from './labels';

describe('relabel', () => {
	it('letters a let-ring line as Songsterr does', () => {
		expect(relabel('LetRing')).toBe('let ring');
	});

	it('writes the accidentals of a chord name as text', () => {
		expect(relabel('F♯m')).toBe('F#m');
		expect(relabel('B♭7/E♭')).toBe('Bb7/Eb');
	});

	it('leaves everything else as it is', () => {
		for (const text of ['P.M.', 'Verse 1', '12', '']) expect(relabel(text)).toBe(text);
	});
});
