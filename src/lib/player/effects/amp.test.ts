import { describe, expect, it } from 'vitest';
import { Amp, BANDS, type AmpSettings } from './amp';
import { AMPS } from './voicing-data';

const RATE = 44100;

/** A clean amp and a distorting one, their speakers flat: what is tested is the amp, not a fit. */
const CLEAN: AmpSettings = {
	drive: 0,
	tight: 30,
	push: 0,
	stages: 0,
	gain: 0,
	bias: 0,
	smooth: 8000,
	power: -12,
	sag: 0,
	lowCut: 20,
	highCut: 18000,
	steep: false,
	bands: BANDS.map(() => 0)
};
const DRIVEN: AmpSettings = {
	...CLEAN,
	drive: 20,
	tight: 60,
	push: 6,
	stages: 3,
	gain: 20,
	bias: 0.2,
	power: 0,
	sag: 1
};

function tones(hertz: number[], seconds: number, level: number): Float64Array {
	const audio = new Float64Array(Math.round(seconds * RATE));
	for (let i = 0; i < audio.length; i++) {
		for (const tone of hertz) audio[i] += level * Math.sin((2 * Math.PI * tone * i) / RATE);
	}
	return audio;
}

function through(settings: AmpSettings, audio: Float64Array, block = audio.length): Float64Array {
	const amp = new Amp(RATE, settings);
	const out = audio.slice();
	for (let at = 0; at < out.length; at += block) {
		const frames = Math.min(block, out.length - at);
		amp.run(out.subarray(at, at + frames), frames);
	}
	return out;
}

/** The level of one frequency in a signal, in decibels, its first tenth of a second left out. */
function levelAt(audio: Float64Array, hertz: number): number {
	const from = Math.round(0.1 * RATE);
	let re = 0;
	let im = 0;
	for (let i = from; i < audio.length; i++) {
		re += audio[i] * Math.cos((2 * Math.PI * hertz * i) / RATE);
		im += audio[i] * Math.sin((2 * Math.PI * hertz * i) / RATE);
	}
	return 20 * Math.log10((2 * Math.hypot(re, im)) / (audio.length - from) + 1e-12);
}

const peak = (audio: Float64Array) =>
	audio.reduce((max, value) => Math.max(max, Math.abs(value)), 0);

/** The distortion as it was fitted when its valves worked at twice the sample rate. */
const FITTED: AmpSettings = {
	drive: 30,
	tight: 109,
	push: 5.3,
	stages: 3,
	gain: 20,
	bias: 0.39,
	smooth: 17846,
	power: -7.7,
	sag: 0.58,
	lowCut: 60,
	highCut: 4500,
	steep: false,
	bands: [3.9, 9.7, -0.4, -2.8, -7, -4.8, -6.3, -0.7, 1.3, 4.6, 1.5]
};

/**
 * How far what an amp adds that belongs to no note is under the note and its
 * overtones, in decibels, for one tone of a whole number of hertz: over one
 * second, in which the tone and each overtone fit a whole number of times.
 */
function offPitch(settings: AmpSettings, hertz: number): number {
	const out = through(settings, tones([hertz], 1.2, 0.3)).subarray(Math.round(0.2 * RATE));
	let total = 0;
	for (let i = 0; i < RATE; i++) total += out[i] ** 2;
	let overtones = 0;
	for (let tone = hertz; tone < RATE / 2; tone += hertz) {
		let re = 0;
		let im = 0;
		for (let i = 0; i < RATE; i++) {
			re += out[i] * Math.cos((2 * Math.PI * tone * i) / RATE);
			im += out[i] * Math.sin((2 * Math.PI * tone * i) / RATE);
		}
		overtones += (2 * (re * re + im * im)) / RATE;
	}
	return 10 * Math.log10(Math.max(total - overtones, 1e-20) / overtones);
}

describe('Amp', () => {
	it('passes a quiet guitar through a clean amp as it is, only louder or softer', () => {
		const quiet = through(CLEAN, tones([440], 0.5, 0.01));
		const louder = through(CLEAN, tones([440], 0.5, 0.02));
		expect(levelAt(louder, 440) - levelAt(quiet, 440)).toBeCloseTo(6.02, 1);
		// No overtones to speak of.
		expect(levelAt(quiet, 1320)).toBeLessThan(levelAt(quiet, 440) - 60);
	});

	it('distorts the notes of a chord together: a fifth growls an octave below its root', () => {
		const root = tones([220], 1, 0.3);
		const fifth = tones([330], 1, 0.3);
		const together = through(DRIVEN, tones([220, 330], 1, 0.3));
		const alone = through(DRIVEN, fifth);
		const apart = through(DRIVEN, root).map((value, i) => value + alone[i]);
		expect(levelAt(together, 110)).toBeGreaterThan(levelAt(apart, 110) + 20);
		expect(levelAt(together, 110)).toBeGreaterThan(levelAt(together, 220) - 30);
	});

	it('holds a hot signal: however hard it is driven, what comes out stays in bounds', () => {
		const loud = through(DRIVEN, tones([110, 165, 220], 0.5, 1));
		expect(peak(loud)).toBeGreaterThan(0.5);
		expect(peak(loud)).toBeLessThan(2);
		// And nothing lingers below hearing: no offset left by the valves' bias.
		const mean = loud.reduce((sum, value) => sum + value, 0) / loud.length;
		expect(Math.abs(mean)).toBeLessThan(0.01);
	});

	it('closes on the hiss a silent guitar leaves', () => {
		const note = through(DRIVEN, tones([220], 0.5, 10 ** (-40 / 20)));
		const hiss = through(DRIVEN, tones([220], 0.5, 10 ** (-80 / 20)));
		expect(levelAt(note, 220) - levelAt(hiss, 220)).toBeGreaterThan(50);
		// A clean amp has no gate: it would only cut tails short.
		const clean = through(CLEAN, tones([220], 0.5, 10 ** (-80 / 20)));
		const cleanNote = through(CLEAN, tones([220], 0.5, 10 ** (-40 / 20)));
		expect(levelAt(cleanNote, 220) - levelAt(clean, 220)).toBeCloseTo(40, 0);
	});

	it('sounds the same whatever the size of the blocks it is given', () => {
		const audio = tones([110, 165], 0.3, 0.4);
		const whole = through(DRIVEN, audio);
		for (const block of [64, 37, 1]) {
			const split = through(DRIVEN, audio, block);
			let farthest = 0;
			for (let i = 0; i < whole.length; i++)
				farthest = Math.max(farthest, Math.abs(split[i] - whole[i]));
			expect(farthest).toBeLessThan(1e-9);
		}
	});

	it('forgets what it held when cleared', () => {
		const audio = tones([110, 165], 0.2, 0.4);
		const amp = new Amp(RATE, DRIVEN);
		const first = audio.slice();
		amp.run(first, first.length);
		amp.clear();
		const silence = new Float64Array(1024);
		amp.run(silence, silence.length);
		expect(peak(silence)).toBe(0);
		amp.clear();
		const again = audio.slice();
		amp.run(again, again.length);
		expect(again).toEqual(first);
	});

	it('adds next to nothing that belongs to no note, even over a high one through three stages', () => {
		// The E two octaves above the first string: its overtones reach furthest past the sample rate.
		expect(offPitch(FITTED, 1319)).toBeLessThan(-60);
		expect(offPitch(FITTED, 659)).toBeLessThan(-60);
	});

	it('keeps the tone a three-stage sound had at twice the sample rate', () => {
		// What that amp put out of this chord, tone by tone, in decibels.
		const before: [number, number][] = [
			[55, -32.3],
			[110, -13.76],
			[165, -15.77],
			[220, -13.34],
			[275, -21.53],
			[440, -35.22],
			[550, -29.63],
			[660, -36.32],
			[880, -34.11],
			[1100, -42.91],
			[1320, -38.84],
			[1760, -43.14],
			[2640, -48.41],
			[3300, -42.63],
			[3960, -44.15]
		];
		const out = through(FITTED, tones([110, 165, 220], 1, 0.3));
		for (const [hertz, level] of before) {
			expect(Math.abs(levelAt(out, hertz) - level), `${hertz} Hz`).toBeLessThan(0.5);
		}
	});

	it('plays a two-stage sound as it did: its valves still work at twice the sample rate', () => {
		const out = through({ ...DRIVEN, stages: 2 }, tones([110, 165, 220], 0.5, 0.3));
		expect(out[1000]).toBeCloseTo(0.17431396625103995, 12);
		expect(out[5000]).toBeCloseTo(0.20151946377808916, 12);
		expect(out[20000]).toBeCloseTo(0.06248789796742252, 12);
	});

	it('plays every fitted sound: none silent, none past full scale by much', () => {
		for (const [name, settings] of Object.entries(AMPS)) {
			const out = through(settings, tones([110, 165, 220], 0.5, 0.3));
			expect(peak(out), name).toBeGreaterThan(0.01);
			expect(peak(out), name).toBeLessThan(8);
			expect(out.every(Number.isFinite), name).toBe(true);
		}
	});
});
