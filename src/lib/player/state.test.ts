import { describe, expect, it } from 'vitest';
import {
	clampWhole,
	DEFAULT_PREFERENCES,
	DEFAULT_TAB_STATE,
	nearestSpeedStep,
	nextSpeedStep,
	PREFERENCE_RULES,
	readState,
	speedForTempo,
	TAB_STATE_RULES,
	trackKey,
	trackPlaces,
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
		expect(validatePatch(TAB_STATE_RULES, { speed: 15, pitch: 12 })).toHaveProperty('patch');
		expect(validatePatch(TAB_STATE_RULES, { speed: 200, pitch: -12 })).toHaveProperty('patch');
		expect(validatePatch(PREFERENCE_RULES, { masterVolume: 0, zoom: 50 })).toHaveProperty('patch');
	});

	it.each([
		[{ speed: 14 }, 'speed must be a whole number from 15 to 200.'],
		[{ speed: 201 }, 'speed must be a whole number from 15 to 200.'],
		[{ speed: 62.5 }, 'speed must be a whole number from 15 to 200.'],
		[{ speed: '100' }, 'speed must be a whole number from 15 to 200.'],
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
		expect(validatePatch(PREFERENCE_RULES, { clickVolume: 30 })).toEqual({
			patch: { clickVolume: 30 }
		});
		expect(validatePatch(PREFERENCE_RULES, { clickVolume: -1 })).toHaveProperty('error');
		expect(DEFAULT_PREFERENCES.clickVolume).toBe(100);
	});

	it('takes each track’s mixer channel and the bars to loop', () => {
		const mixer = [
			{ volume: 40, mute: true, solo: false },
			{ volume: 100, mute: false, solo: true }
		];
		expect(validatePatch(TAB_STATE_RULES, { mixer })).toEqual({ patch: { mixer } });
		for (const wrong of [
			[{ volume: 101, mute: false, solo: false }],
			[{ volume: 50, mute: false }],
			[{ volume: 50, mute: false, solo: false, pan: 0 }],
			[{ volume: 50, mute: 'no', solo: false }],
			{ volume: 50, mute: false, solo: false }
		]) {
			expect(validatePatch(TAB_STATE_RULES, { mixer: wrong })).toHaveProperty('error');
		}

		const loop = { start: 2, end: 5 };
		expect(validatePatch(TAB_STATE_RULES, { loop, looping: true })).toEqual({
			patch: { loop, looping: true }
		});
		expect(validatePatch(TAB_STATE_RULES, { loop: null })).toEqual({ patch: { loop: null } });
		for (const wrong of [{ start: 5, end: 2 }, { start: 0 }, { start: -1, end: 2 }, [0, 2], 3]) {
			expect(validatePatch(TAB_STATE_RULES, { loop: wrong })).toHaveProperty('error');
		}
		expect(validatePatch(TAB_STATE_RULES, { looping: 1 })).toHaveProperty('error');
		expect(validatePatch(TAB_STATE_RULES, { chordsCapo: 11 })).toEqual({
			patch: { chordsCapo: 11 }
		});
		for (const wrong of [12, -1, 2.5, '2']) {
			expect(validatePatch(TAB_STATE_RULES, { chordsCapo: wrong })).toHaveProperty('error');
		}
		// Absent until changed: every track at full volume, the whole song, once.
		expect(DEFAULT_TAB_STATE).not.toHaveProperty('mixer');
		expect(DEFAULT_TAB_STATE).not.toHaveProperty('loop');
		expect(readState(TAB_STATE_RULES, DEFAULT_TAB_STATE, { mixer, loop }).loop).toEqual(loop);
	});

	it('takes the tracks the mixer is for', () => {
		const tracks = [trackKey('Lead Guitar', 30), trackKey(' Drums ', 'kit')];
		expect(tracks).toEqual(['30:Lead Guitar', 'kit:Drums']);
		expect(validatePatch(TAB_STATE_RULES, { tracks })).toEqual({ patch: { tracks } });
		for (const wrong of [[1], ['x'.repeat(121)], 'kit:Drums']) {
			expect(validatePatch(TAB_STATE_RULES, { tracks: wrong })).toHaveProperty('error');
		}
		expect(trackKey('x'.repeat(200), 0)).toHaveLength(120);
		expect(DEFAULT_TAB_STATE).not.toHaveProperty('tracks');
	});

	it('no longer takes a paper: the theme is the app’s (#lib/appearance.ts)', () => {
		expect(validatePatch(PREFERENCE_RULES, { paper: 'dark' })).toHaveProperty('error');
		// A document saved while there was one still reads.
		expect(readState(PREFERENCE_RULES, DEFAULT_PREFERENCES, { paper: 'dark', zoom: 150 })).toEqual({
			...DEFAULT_PREFERENCES,
			zoom: 150
		});
	});

	it('no longer takes a sound for each track: its name and its tuning say it', () => {
		const sounds = ['auto', 'twelve'];
		expect(validatePatch(TAB_STATE_RULES, { sounds })).toHaveProperty('error');
		// A state saved while there was a choice still reads.
		expect(readState(TAB_STATE_RULES, DEFAULT_TAB_STATE, { sounds, speed: 80 })).toEqual({
			...DEFAULT_TAB_STATE,
			speed: 80
		});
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
			error:
				'Unknown field "tempo"; the fields are track, speed, pitch, notation, source, tracks, mixer, loop, looping, chordsCapo.'
		});
		expect(validatePatch(TAB_STATE_RULES, { toString: 1 })).toHaveProperty('error');
		expect(validatePatch(TAB_STATE_RULES, {})).toEqual({
			error:
				'Nothing to change: send any of track, speed, pitch, notation, source, tracks, mixer, loop, looping, chordsCapo.'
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

describe('trackPlaces', () => {
	const [guitar, bass, drums] = ['30:Guitar', '33:Bass', 'kit:Drums'];

	it('finds each track where it was, when the tracks are the same', () => {
		expect(trackPlaces([guitar, bass, drums], [guitar, bass, drums])).toEqual([0, 1, 2]);
	});

	it('finds a draft’s tracks among its revision’s, and the revision’s among the draft’s', () => {
		expect(trackPlaces([guitar, bass, drums], [bass, drums])).toEqual([1, 2]);
		expect(trackPlaces([bass, drums], [guitar, bass, drums])).toEqual([-1, 0, 1]);
		expect(trackPlaces([guitar, bass], [bass, '24:Rhythm', guitar])).toEqual([1, -1, 0]);
	});

	it('gives tracks of one name and instrument their entries in order, each once', () => {
		expect(trackPlaces([guitar, bass, guitar], [guitar, guitar, guitar])).toEqual([0, 2, -1]);
	});
});

describe('the speed trainer’s numbers', () => {
	it('are remembered together, each within its limits', () => {
		const trainer = { start: 50, target: 110, step: 3, every: 4 };
		expect(validatePatch(PREFERENCE_RULES, { trainer })).toEqual({ patch: { trainer } });
		expect(readState(PREFERENCE_RULES, DEFAULT_PREFERENCES, { trainer }).trainer).toEqual(trainer);
		for (const wrong of [
			{ ...trainer, start: 14 },
			{ ...trainer, target: 201 },
			{ ...trainer, step: 0 },
			{ ...trainer, every: 1.5 },
			{ start: 50, target: 110, step: 3 },
			null
		]) {
			expect(validatePatch(PREFERENCE_RULES, { trainer: wrong })).toEqual({
				error:
					'trainer must be { start, target, step, every }, whole numbers: ' +
					'start from 15 to 200, target from 15 to 200, step from 1 to 50, every from 1 to 50.'
			});
		}
		// A document saved before there was a trainer.
		expect(readState(PREFERENCE_RULES, DEFAULT_PREFERENCES, { zoom: 150 }).trainer).toEqual({
			start: 60,
			target: 100,
			step: 5,
			every: 2
		});
	});
});

describe('the speed slider’s steps', () => {
	it('snaps to the nearest', () => {
		expect([15, 20, 54, 55, 60, 97, 112, 113, 200].map(nearestSpeedStep)).toEqual([
			15, 18, 50, 58, 58, 100, 100, 125, 200
		]);
	});

	it('goes a step up or down, also from between two, and stops at the ends', () => {
		expect([15, 50, 77, 100, 200].map((speed) => nextSpeedStep(speed, 1))).toEqual([
			18, 58, 83, 125, 200
		]);
		expect([15, 50, 77, 100, 200].map((speed) => nextSpeedStep(speed, -1))).toEqual([
			15, 42, 75, 92, 175
		]);
	});
});

describe('speedForTempo', () => {
	it('is the nearest whole percent of the tempo written', () => {
		expect(speedForTempo(92, 120, 100)).toBe(77);
		expect(speedForTempo(120, 120, 77)).toBe(100);
		expect(speedForTempo(60, 92.5, 100)).toBe(65);
	});

	it('stays within the speeds there are', () => {
		expect(speedForTempo(1, 120, 100)).toBe(15);
		expect(speedForTempo(999, 120, 100)).toBe(200);
	});

	it('goes a percent up or down where a beat a minute is less than that', () => {
		// 1% of 280 is 2.8: one up from 280 is 281, which is nearest to 100% again.
		expect(speedForTempo(281, 280, 100)).toBe(101);
		expect(speedForTempo(279, 280, 100)).toBe(99);
		expect(speedForTempo(280, 280, 100)).toBe(100);
		// What the field shows is rounded: 77% of 120 is 92.4.
		expect(speedForTempo(92, 120, 77)).toBe(77);
	});
});
