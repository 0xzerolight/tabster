import { describe, expect, it } from 'vitest';
import {
	clampWhole,
	DEFAULT_PREFERENCES,
	DEFAULT_TAB_STATE,
	PREFERENCE_RULES,
	readState,
	TAB_STATE_RULES,
	validatePatch,
	wantedSource
} from './state';

describe('validatePatch', () => {
	it('accepts any valid subset of the fields', () => {
		expect(validatePatch(TAB_STATE_RULES, { speed: 75 })).toEqual({ patch: { speed: 75 } });
		expect(validatePatch(TAB_STATE_RULES, { track: 2, pitch: -3, notation: 'both' })).toEqual({
			patch: { track: 2, pitch: -3, notation: 'both' }
		});
		expect(
			validatePatch(PREFERENCE_RULES, { metronome: true, layout: 'horizontal', zoom: 150 })
		).toEqual({ patch: { metronome: true, layout: 'horizontal', zoom: 150 } });
	});

	it('takes the limits themselves', () => {
		expect(validatePatch(TAB_STATE_RULES, { speed: 25, pitch: 12 })).toHaveProperty('patch');
		expect(validatePatch(TAB_STATE_RULES, { speed: 200, pitch: -12 })).toHaveProperty('patch');
		expect(validatePatch(PREFERENCE_RULES, { masterVolume: 0, zoom: 50 })).toHaveProperty('patch');
	});

	it.each([
		[{ speed: 24 }, 'speed must be a whole number from 25 to 200.'],
		[{ speed: 201 }, 'speed must be a whole number from 25 to 200.'],
		[{ speed: 62.5 }, 'speed must be a whole number from 25 to 200.'],
		[{ speed: '100' }, 'speed must be a whole number from 25 to 200.'],
		[{ pitch: 13 }, 'pitch must be a whole number from -12 to 12.'],
		[{ track: -1 }, 'track must be a whole number from 0 to 999.'],
		[{ notation: 'sheet' }, 'notation must be one of "tab", "score", "both".']
	])('refuses %j', (body, error) => {
		expect(validatePatch(TAB_STATE_RULES, body)).toEqual({ error });
	});

	it('takes a source: the synth, the file’s audio or an attached source', () => {
		for (const source of ['synth', 'builtin', 'audio:1', 'audio:9007199254740991']) {
			expect(validatePatch(TAB_STATE_RULES, { source })).toEqual({ patch: { source } });
		}
		for (const source of ['', 'audio:0', 'audio:01', 'audio:x', 'audio', 'youtube', 1]) {
			expect(validatePatch(TAB_STATE_RULES, { source })).toEqual({
				error: 'source must be "synth", "builtin" or "audio:<id>".'
			});
		}
		expect(validatePatch(PREFERENCE_RULES, { audioVolume: 40 })).toEqual({
			patch: { audioVolume: 40 }
		});
		expect(validatePatch(PREFERENCE_RULES, { audioVolume: 101 })).toHaveProperty('error');
	});

	it('takes the paper: light, dark or the system’s', () => {
		for (const paper of ['light', 'dark', 'system']) {
			expect(validatePatch(PREFERENCE_RULES, { paper })).toEqual({ patch: { paper } });
		}
		expect(validatePatch(PREFERENCE_RULES, { paper: 'sepia' })).toEqual({
			error: 'paper must be one of "light", "dark", "system".'
		});
		expect(DEFAULT_PREFERENCES.paper).toBe('system');
		expect(readState(PREFERENCE_RULES, DEFAULT_PREFERENCES, { paper: 'dark' }).paper).toBe('dark');
		expect(readState(PREFERENCE_RULES, DEFAULT_PREFERENCES, { paper: 1 }).paper).toBe('system');
	});

	it('takes chord detection on or off, off by default', () => {
		expect(validatePatch(PREFERENCE_RULES, { detectChords: true })).toEqual({
			patch: { detectChords: true }
		});
		expect(validatePatch(PREFERENCE_RULES, { detectChords: 'yes' })).toEqual({
			error: 'detectChords must be true or false.'
		});
		expect(DEFAULT_PREFERENCES.detectChords).toBe(false);
		expect(readState(PREFERENCE_RULES, DEFAULT_PREFERENCES, {}).detectChords).toBe(false);
	});

	it('takes auto-switching tracks on or off, off by default', () => {
		expect(validatePatch(PREFERENCE_RULES, { autoSwitch: false })).toEqual({
			patch: { autoSwitch: false }
		});
		expect(validatePatch(PREFERENCE_RULES, { autoSwitch: null })).toEqual({
			error: 'autoSwitch must be true or false.'
		});
		expect(DEFAULT_PREFERENCES.autoSwitch).toBe(false);
		expect(readState(PREFERENCE_RULES, DEFAULT_PREFERENCES, { autoSwitch: true }).autoSwitch).toBe(
			true
		);
	});

	it('refuses wrong preference values', () => {
		expect(validatePatch(PREFERENCE_RULES, { metronome: 1 })).toEqual({
			error: 'metronome must be true or false.'
		});
		expect(validatePatch(PREFERENCE_RULES, { layout: 'grid' })).toEqual({
			error: 'layout must be one of "page", "horizontal".'
		});
		expect(validatePatch(PREFERENCE_RULES, { masterVolume: 101 })).toEqual({
			error: 'masterVolume must be a whole number from 0 to 100.'
		});
	});

	it('refuses unknown fields, empty patches and non-objects', () => {
		expect(validatePatch(TAB_STATE_RULES, { tempo: 90 })).toEqual({
			error: 'Unknown field "tempo"; the fields are track, speed, pitch, notation, source.'
		});
		expect(validatePatch(TAB_STATE_RULES, { toString: 1 })).toHaveProperty('error');
		expect(validatePatch(TAB_STATE_RULES, {})).toEqual({
			error: 'Nothing to change: send any of track, speed, pitch, notation, source.'
		});
		for (const body of [null, [], 'speed', 3]) {
			expect(validatePatch(TAB_STATE_RULES, body)).toEqual({
				error: 'The body must be a JSON object.'
			});
		}
	});
});

describe('readState', () => {
	it('fills what is missing with the defaults', () => {
		expect(readState(TAB_STATE_RULES, DEFAULT_TAB_STATE, undefined)).toEqual(DEFAULT_TAB_STATE);
		expect(readState(TAB_STATE_RULES, DEFAULT_TAB_STATE, { speed: 60 })).toEqual({
			...DEFAULT_TAB_STATE,
			speed: 60
		});
	});

	it('drops invalid and unknown stored fields instead of failing', () => {
		expect(
			readState(PREFERENCE_RULES, DEFAULT_PREFERENCES, {
				zoom: 9000,
				metronome: true,
				retired: 'x'
			})
		).toEqual({ ...DEFAULT_PREFERENCES, metronome: true });
		expect(readState(PREFERENCE_RULES, DEFAULT_PREFERENCES, 'garbage')).toEqual(
			DEFAULT_PREFERENCES
		);
	});

	it('returns a copy, never the defaults object', () => {
		const state = readState(TAB_STATE_RULES, DEFAULT_TAB_STATE, null);
		state.speed = 50;
		expect(DEFAULT_TAB_STATE.speed).toBe(100);
	});
});

describe('wantedSource', () => {
	it('plays the audio in the file until a source is chosen', () => {
		const state = readState(TAB_STATE_RULES, DEFAULT_TAB_STATE, { speed: 80 });
		expect(state).not.toHaveProperty('source');
		expect(wantedSource(state, true)).toBe('builtin');
		expect(wantedSource(state, false)).toBe('synth');
	});

	it('keeps the source the owner chose, the synth included', () => {
		expect(wantedSource({ source: 'synth' }, true)).toBe('synth');
		expect(wantedSource({ source: 'audio:3' }, true)).toBe('audio:3');
		expect(wantedSource({ source: 'builtin' }, true)).toBe('builtin');
	});
});

describe('clampWhole', () => {
	it('rounds and clamps', () => {
		expect(clampWhole(62.4, { min: 25, max: 200 })).toBe(62);
		expect(clampWhole(10, { min: 25, max: 200 })).toBe(25);
		expect(clampWhole(500, { min: 25, max: 200 })).toBe(200);
	});
});
