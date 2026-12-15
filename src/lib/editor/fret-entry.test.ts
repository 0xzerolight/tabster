import { describe, expect, it } from 'vitest';
import { TWO_DIGIT_WINDOW, typeDigit, type FretEntry } from './fret-entry';

/** Types digits at the given times (ms) in one place; returns the fret after each. */
function typed(digits: [number, number][], place = 'a'): number[] {
	let previous: FretEntry | null = null;
	return digits.map(([digit, time]) => {
		const result = typeDigit(previous, digit, place, time);
		previous = result.entry;
		return result.fret;
	});
}

describe('two-digit fret entry', () => {
	it('joins a second digit typed soon after into 10 to 24', () => {
		expect(
			typed([
				[1, 0],
				[0, 200]
			])
		).toEqual([1, 10]);
		expect(
			typed([
				[2, 0],
				[4, 200]
			])
		).toEqual([2, 24]);
		expect(
			typed([
				[1, 0],
				[9, TWO_DIGIT_WINDOW]
			])
		).toEqual([1, 19]);
	});

	it('starts again when the result would pass 24 or the first digit is 0', () => {
		expect(
			typed([
				[2, 0],
				[5, 100]
			])
		).toEqual([2, 5]);
		expect(
			typed([
				[3, 0],
				[1, 100]
			])
		).toEqual([3, 1]);
		expect(
			typed([
				[0, 0],
				[7, 100]
			])
		).toEqual([0, 7]);
	});

	it('starts again after the window and after a two-digit fret', () => {
		expect(
			typed([
				[1, 0],
				[2, TWO_DIGIT_WINDOW + 1]
			])
		).toEqual([1, 2]);
		expect(
			typed([
				[1, 0],
				[2, 100],
				[3, 200]
			])
		).toEqual([1, 12, 3]);
	});

	it('starts again in another place and says when it extends', () => {
		const first = typeDigit(null, 1, 'a', 0);
		expect(first.extends).toBe(false);
		expect(typeDigit(first.entry, 2, 'b', 100)).toMatchObject({ fret: 2, extends: false });
		expect(typeDigit(first.entry, 2, 'a', 100)).toMatchObject({ fret: 12, extends: true });
	});
});
