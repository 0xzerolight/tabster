import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { CHOSEN_TUNING, isFretted, STAND_IN_TUNINGS } from './tunings';

const staff = (
	program: number,
	tuning: number[],
	index = 0,
	isPercussion = false,
	tuningName = ''
) => ({
	index,
	isPercussion,
	tuning,
	tuningName,
	track: { playbackInfo: { program } }
});

describe('isFretted', () => {
	it("knows alphaTab's stand-in tunings", () => {
		expect(alphaTab.model.Tuning.getDefaultTuningFor(6)?.tunings).toEqual(STAND_IN_TUNINGS.first);
		expect(alphaTab.model.Tuning.getDefaultTuningFor(5)?.tunings).toEqual(STAND_IN_TUNINGS.other);
	});

	it('is a staff with strings, not drums and not one without', () => {
		expect(isFretted(staff(25, [...STAND_IN_TUNINGS.first]))).toBe(true);
		expect(isFretted(staff(33, [43, 38, 33, 28]))).toBe(true);
		expect(isFretted(staff(0, [], 0, true))).toBe(false);
		expect(isFretted(staff(0, []))).toBe(false);
	});

	it('is not a pitched staff given the stand-in tuning by a Guitar Pro file', () => {
		// Piano (both staves of a grand staff), voice, flute.
		expect(isFretted(staff(0, [...STAND_IN_TUNINGS.first]))).toBe(false);
		expect(isFretted(staff(0, [...STAND_IN_TUNINGS.other], 1))).toBe(false);
		expect(isFretted(staff(53, [...STAND_IN_TUNINGS.first]))).toBe(false);
		expect(isFretted(staff(73, [...STAND_IN_TUNINGS.first]))).toBe(false);
		// Guitars and basses keep them; other instruments keep any other tuning.
		expect(isFretted(staff(30, [...STAND_IN_TUNINGS.first]))).toBe(true);
		expect(isFretted(staff(35, [...STAND_IN_TUNINGS.other], 1))).toBe(true);
		expect(isFretted(staff(105, [62, 59, 55, 50, 67]))).toBe(true);
		expect(isFretted(staff(0, [64, 59, 55, 50, 45, 38]))).toBe(true);
		expect(isFretted(staff(0, [...STAND_IN_TUNINGS.first], 1))).toBe(true);
	});

	it('is a staff in the same tuning when the owner chose it', () => {
		expect(isFretted(staff(0, [...STAND_IN_TUNINGS.first], 0, false, CHOSEN_TUNING))).toBe(true);
		expect(
			isFretted(staff(0, [...STAND_IN_TUNINGS.first], 0, false, 'Guitar Standard Tuning'))
		).toBe(false);
	});
});
