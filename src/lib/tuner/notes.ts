// The tuner's maths: a frequency as a note and cents from it (against the
// reference pitch, A4 = 440 Hz unless set otherwise), the nearest string of a
// tuning, and a steadier reading from a run of frames. No DOM.

import { noteName } from '#lib/music.js';

/** The reference pitch A4 in hertz: its default and the range the setting allows. */
export const REFERENCE = { default: 440, min: 415, max: 466 } as const;

/** Within this many cents of the target counts as in tune. */
export const IN_TUNE_CENTS = 5;

/** A4's MIDI note number. */
const A4 = 69;

/** The MIDI note number of a frequency, with a fraction: 440 Hz is 69, 452.9 Hz about 69.5. */
export function midiOf(frequency: number, reference: number = REFERENCE.default): number {
	return A4 + 12 * Math.log2(frequency / reference);
}

/** The frequency of a MIDI note number. */
export function frequencyOf(midi: number, reference: number = REFERENCE.default): number {
	return reference * 2 ** ((midi - A4) / 12);
}

export interface NoteReading {
	/** The nearest note's MIDI number. */
	midi: number;
	/** Its name with octave: "E2", "Bb3". */
	name: string;
	/** How far the frequency is from it: negative flat, positive sharp. */
	cents: number;
}

/** The nearest note of the chromatic scale and how many cents off it a frequency is. */
export function nearestNote(frequency: number, reference: number = REFERENCE.default): NoteReading {
	const exact = midiOf(frequency, reference);
	const midi = Math.round(exact);
	return { midi, name: noteName(midi), cents: (exact - midi) * 100 };
}

export interface StringReading {
	/** The string's index in the tuning, lowest string first (as the presets list them). */
	index: number;
	/** Its open note. */
	midi: number;
	/** How far the frequency is from it, which may be more than half a semitone. */
	cents: number;
}

/** A frequency against one string of a tuning (MIDI notes, lowest first). */
export function stringReading(
	frequency: number,
	strings: readonly number[],
	index: number,
	reference: number = REFERENCE.default
): StringReading {
	const midi = strings[index];
	return { index, midi, cents: (midiOf(frequency, reference) - midi) * 100 };
}

/** The string of a tuning (MIDI notes, lowest first) a frequency is nearest to; null without strings. */
export function nearestString(
	frequency: number,
	strings: readonly number[],
	reference: number = REFERENCE.default
): StringReading | null {
	const exact = midiOf(frequency, reference);
	let best: StringReading | null = null;
	for (let index = 0; index < strings.length; index++) {
		const cents = (exact - strings[index]) * 100;
		if (!best || Math.abs(cents) < Math.abs(best.cents)) {
			best = { index, midi: strings[index], cents };
		}
	}
	return best;
}

/** What to do about the reading, in words: "In tune", "12 cents flat", "1 cent sharp". */
export function tuneText(cents: number): string {
	const rounded = Math.round(cents);
	if (Math.abs(cents) <= IN_TUNE_CENTS) return 'In tune';
	const size = Math.abs(rounded);
	return `${size} ${size === 1 ? 'cent' : 'cents'} ${rounded < 0 ? 'flat' : 'sharp'}`;
}

/** A string's number as guitarists count them: 1 is the highest. */
export const stringNumber = (index: number, count: number) => count - index;

/** This many frames in a row must agree on a new pitch before the reading moves to it. */
const NEW_PITCH_FRAMES = 3;

/** Whether two frequencies are more than a semitone apart. */
const apart = (a: number, b: number) => Math.abs(12 * Math.log2(a / b)) > 1;

export interface Smoother {
	/** Adds a frame's frequency (null: no pitch in it); answers the steady reading, or null. */
	push(frequency: number | null): number | null;
}

/**
 * Steadies the readings: the median of the last `size` frequencies, so one
 * stray frame (a harmonic as the string is plucked) does not move the
 * display. Frequencies more than a semitone from the median start afresh (a
 * new string) once a few in a row agree, and after `hold` frames without a
 * pitch the reading is gone.
 */
export function createSmoother(size = 5, hold = 6): Smoother {
	let recent: number[] = [];
	/** The latest frames in a row that agree on a pitch away from the reading. */
	let fresh: number[] = [];
	let misses = 0;
	const median = () => {
		const sorted = [...recent].sort((a, b) => a - b);
		return sorted[Math.floor(sorted.length / 2)];
	};
	return {
		push(frequency) {
			if (frequency === null) {
				fresh = [];
				misses++;
				if (misses >= hold) recent = [];
				return recent.length ? median() : null;
			}
			misses = 0;
			if (recent.length && apart(frequency, median())) {
				if (fresh.length && apart(frequency, fresh[0])) fresh = [];
				fresh.push(frequency);
				if (fresh.length < NEW_PITCH_FRAMES) return median();
				recent = fresh;
				fresh = [];
				return median();
			}
			fresh = [];
			recent.push(frequency);
			if (recent.length > size) recent.shift();
			return median();
		}
	};
}
