import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { tuningName } from './music';
import { CHOSEN_TUNING, findPreset, isFretted, STAND_IN_TUNINGS, TUNING_PRESETS } from './tunings';

const staff = (
	program: number,
	tuning: number[],
	index = 0,
	isPercussion = false,
	tuningName = '',
	showTablature = true
) => ({
	index,
	isPercussion,
	tuning,
	tuningName,
	showTablature,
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

	it('is no other instrument’s staff that the file shows without tablature', () => {
		const hidden = (program: number, tuning: number[], name = '') =>
			isFretted(staff(program, tuning, 0, false, name, false));
		// A singer in D standard, bagpipes with a banjo's strings.
		expect(hidden(54, [62, 57, 53, 48, 43, 38])).toBe(false);
		expect(hidden(109, [62, 59, 55, 50, 67])).toBe(false);
		// A guitar and a bass written as a sheet have their strings, and so has a chosen tuning.
		expect(hidden(30, [62, 57, 53, 48, 43, 38])).toBe(true);
		expect(hidden(33, [43, 38, 33, 28])).toBe(true);
		expect(hidden(0, [...STAND_IN_TUNINGS.first], CHOSEN_TUNING)).toBe(true);
	});

	it('is a staff in the same tuning when the owner chose it', () => {
		expect(isFretted(staff(0, [...STAND_IN_TUNINGS.first], 0, false, CHOSEN_TUNING))).toBe(true);
		expect(
			isFretted(staff(0, [...STAND_IN_TUNINGS.first], 0, false, 'Guitar Standard Tuning'))
		).toBe(false);
	});
});

describe('the six-string presets', () => {
	it('hold the low tunings metal is played in', () => {
		expect(findPreset([37, 42, 47, 52, 56, 61])?.name).toBe('C# standard');
		expect(findPreset([35, 40, 45, 50, 54, 59])?.name).toBe('B standard');
		expect(findPreset([33, 40, 45, 50, 54, 59])?.name).toBe('Drop A');
	});

	it('are named as the library names their notes', () => {
		for (const { name, notes } of TUNING_PRESETS[6]) {
			if (name.startsWith('Bass')) continue;
			expect(tuningName(notes)?.toLowerCase(), name).toBe(name.toLowerCase());
		}
	});
});
