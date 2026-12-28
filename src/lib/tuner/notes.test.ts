import { describe, expect, it } from 'vitest';
import { TUNING_PRESETS } from '#lib/tunings.js';
import {
	createSmoother,
	frequencyOf,
	midiOf,
	nearestNote,
	nearestString,
	stringNumber,
	stringReading,
	tuneText
} from './notes';

const E_STANDARD = TUNING_PRESETS[6][0].notes;

describe('notes and cents', () => {
	it('converts between frequencies and MIDI notes against A4', () => {
		expect(midiOf(440)).toBe(69);
		expect(midiOf(880)).toBe(81);
		expect(frequencyOf(40)).toBeCloseTo(82.407, 3);
		expect(midiOf(frequencyOf(28.5))).toBeCloseTo(28.5, 10);
		expect(midiOf(432, 432)).toBe(69);
		expect(frequencyOf(69, 442)).toBe(442);
	});

	it('finds the nearest note and the cents off it', () => {
		expect(nearestNote(440)).toEqual({ midi: 69, cents: 0 });
		const sharp = nearestNote(frequencyOf(40.12));
		expect(sharp.midi).toBe(40);
		expect(sharp.cents).toBeCloseTo(12, 6);
		const flat = nearestNote(frequencyOf(62.7));
		expect(flat.midi).toBe(63);
		expect(flat.cents).toBeCloseTo(-30, 6);
		// Past half a semitone up is the next note; just short of it is not.
		expect(nearestNote(frequencyOf(45.51)).midi).toBe(46);
		expect(nearestNote(frequencyOf(45.49)).midi).toBe(45);
	});

	it('reads against the reference pitch', () => {
		expect(nearestNote(432).cents).toBeCloseTo(-31.77, 2);
		expect(nearestNote(432, 432)).toEqual({ midi: 69, cents: 0 });
		// A4 = 442: an open A string at 110 Hz is flat.
		expect(nearestNote(110, 442).cents).toBeCloseTo(-7.85, 2);
	});

	it('finds the nearest string of a tuning, however far off', () => {
		expect(nearestString(frequencyOf(40.3), E_STANDARD)).toMatchObject({ index: 0, midi: 40 });
		expect(nearestString(frequencyOf(40.3), E_STANDARD)!.cents).toBeCloseTo(30, 6);
		// A D string tuned a whole tone down is still nearer D than A.
		expect(nearestString(frequencyOf(48), E_STANDARD)).toMatchObject({ index: 2, midi: 50 });
		expect(nearestString(frequencyOf(48), E_STANDARD)!.cents).toBeCloseTo(-200, 6);
		// The high E, an octave and more above the B string.
		expect(nearestString(330, E_STANDARD)).toMatchObject({ index: 5, midi: 64 });
		expect(nearestString(330, [])).toBeNull();
		// Drop D's low string.
		expect(nearestString(73.4, [38, 45, 50, 55, 59, 64])).toMatchObject({ index: 0, midi: 38 });
	});

	it('reads against one string, though another is nearer', () => {
		// A new B string, three semitones flat: nearest is G, a semitone too low.
		const slack = frequencyOf(56);
		expect(nearestString(slack, E_STANDARD)).toMatchObject({ index: 3, midi: 55 });
		const reading = stringReading(slack, E_STANDARD, 4);
		expect(reading).toMatchObject({ index: 4, midi: 59 });
		expect(reading.cents).toBeCloseTo(-300, 6);
		expect(stringReading(442, [69], 0, 442).cents).toBeCloseTo(0, 6);
	});

	it('counts strings from the highest, as guitarists do', () => {
		expect(stringNumber(0, 6)).toBe(6);
		expect(stringNumber(5, 6)).toBe(1);
		expect(stringNumber(0, 4)).toBe(4);
	});

	it('says what to do', () => {
		expect(tuneText(0)).toBe('In tune');
		expect(tuneText(-4.9)).toBe('In tune');
		expect(tuneText(5)).toBe('In tune');
		expect(tuneText(-12.4)).toBe('12 cents flat');
		expect(tuneText(31.6)).toBe('32 cents sharp');
		expect(tuneText(-200)).toBe('200 cents flat');
		// The cents said a moment ago, kept while the reading wavers.
		expect(tuneText(26.9, 26)).toBe('26 cents sharp');
		expect(tuneText(4.9, 6)).toBe('In tune');
	});
});

describe('createSmoother', () => {
	it('answers the median, so one stray frame does not move the reading', () => {
		const smoother = createSmoother(5, 3);
		expect(smoother.push(110)).toBe(110);
		expect(smoother.push(110.2)).toBe(110.2);
		expect(smoother.push(110.1)).toBe(110.1);
		expect(smoother.push(111)).toBe(110.2);
		expect(smoother.push(110.1)).toBe(110.1);
	});

	it('keeps the reading through a stray octave', () => {
		const smoother = createSmoother();
		const heard = [82.4, 82.4, 82.4, 164.8, 82.4, 164.8, 164.8, 82.4, 164.8];
		expect(heard.map((frequency) => smoother.push(frequency))).toEqual(heard.map(() => 82.4));
	});

	it('starts afresh on a new string once three frames in a row agree on it', () => {
		const smoother = createSmoother();
		smoother.push(110);
		smoother.push(110);
		expect([147, 147.2, 147.1].map((frequency) => smoother.push(frequency))).toEqual([
			110, 110, 147.1
		]);
		// Strays that do not agree with each other are no new string.
		expect([294, 98, 294, 98].map((frequency) => smoother.push(frequency))).toEqual([
			147.1, 147.1, 147.1, 147.1
		]);
	});

	it('holds the reading through a few frames without pitch, then lets it go', () => {
		const smoother = createSmoother(5, 3);
		smoother.push(82.4);
		expect(smoother.push(null)).toBe(82.4);
		expect(smoother.push(null)).toBe(82.4);
		expect(smoother.push(null)).toBeNull();
		expect(smoother.push(null)).toBeNull();
		expect(smoother.push(98)).toBe(98);
	});
});
