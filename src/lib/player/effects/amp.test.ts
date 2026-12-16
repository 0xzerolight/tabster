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

	it('plays every fitted sound: none silent, none past full scale by much', () => {
		for (const [name, settings] of Object.entries(AMPS)) {
			const out = through(settings, tones([110, 165, 220], 0.5, 0.3));
			expect(peak(out), name).toBeGreaterThan(0.01);
			expect(peak(out), name).toBeLessThan(8);
			expect(out.every(Number.isFinite), name).toBe(true);
		}
	});
});
