// Typing frets, as in Guitar Pro: a digit sets the fret at the caret, and a
// second digit typed soon after at the same place makes a two-digit fret when
// the result is a fret the editor allows (1 then 2 is 12; 3 then 5 is 5).

import { MAX_FRET } from './model';

/** How soon the second digit must follow the first, in milliseconds. */
export const TWO_DIGIT_WINDOW = 1000;

/** The last digit typed: where, when, and the fret it made. */
export interface FretEntry {
	/** Identifies the caret position (track, bar, beat, string). */
	place: string;
	time: number;
	fret: number;
}

export interface FretResult {
	fret: number;
	/** Whether this digit extended the previous one (the two make one undo step). */
	extends: boolean;
	entry: FretEntry;
}

/** The fret a digit makes, given the previous digit typed (if any). */
export function typeDigit(
	previous: FretEntry | null,
	digit: number,
	place: string,
	time: number
): FretResult {
	const combined = previous ? previous.fret * 10 + digit : -1;
	const extend =
		previous !== null &&
		previous.place === place &&
		time - previous.time <= TWO_DIGIT_WINDOW &&
		previous.fret > 0 &&
		previous.fret < 10 &&
		combined <= MAX_FRET;
	const fret = extend ? combined : digit;
	return { fret, extends: extend, entry: { place, time, fret } };
}
