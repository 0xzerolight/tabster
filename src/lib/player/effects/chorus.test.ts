import { describe, expect, it } from 'vitest';
import { Chorus, tap, type ChorusSettings } from './chorus';
import { Rotary, ROTARY } from './rotary';

const RATE = 44100;
const SETTINGS: ChorusSettings = { hertz: 0.6, delay: 0.012, depth: 0.0025, mix: 0.7 };

/** Noise that is the same every run, the same on both sides. */
function noise(frames: number): Float32Array {
	let seed = 1;
	const out = new Float32Array(2 * frames);
	for (let i = 0; i < frames; i++) {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		out[2 * i] = out[2 * i + 1] = (seed / 2 ** 32) * 2 - 1;
	}
	return out;
}

/** A tone at full level on both sides. */
function tone(hertz: number, frames: number): Float32Array {
	const out = new Float32Array(2 * frames);
	for (let i = 0; i < frames; i++) {
		out[2 * i] = out[2 * i + 1] = Math.sin((2 * Math.PI * hertz * i) / RATE);
	}
	return out;
}

/** What an effect makes of a sound, worked out in blocks of `block` frames. */
function through(
	effect: { run(buffer: Float32Array, frames: number): void },
	sound: Float32Array,
	block: number
): Float32Array {
	const out = sound.slice();
	for (let at = 0; at < out.length / 2; at += block) {
		const frames = Math.min(block, out.length / 2 - at);
		effect.run(out.subarray(2 * at, 2 * (at + frames)), frames);
	}
	return out;
}

const power = (audio: Float32Array, which: number, from = 0, to = audio.length / 2) => {
	let sum = 0;
	for (let i = from; i < to; i++) sum += audio[2 * i + which] ** 2;
	return sum / (to - from);
};
const decibels = (ratio: number) => 10 * Math.log10(ratio);

describe('tap', () => {
	it('reads a delay line between its frames', () => {
		const line = Float32Array.from([0, 10, 20, 30]);
		expect(tap(line, 3, 0)).toBe(30);
		expect(tap(line, 3, 1)).toBe(20);
		expect(tap(line, 3, 1.5)).toBe(15);
		// Round the end of the line.
		expect(tap(line, 1, 2)).toBe(30);
		expect(tap(line, 0, 0.5)).toBe(15);
	});
});

describe('Chorus', () => {
	it('gives a sound back about as loud as it went in', () => {
		const sound = noise(2 * RATE);
		const out = through(new Chorus(RATE, SETTINGS), sound, 64);
		expect(Math.abs(decibels(power(out, 0) / power(sound, 0)))).toBeLessThan(1);
	});

	it('makes the two sides of one sound differ', () => {
		const out = through(new Chorus(RATE, SETTINGS), noise(RATE), 64);
		let apart = 0;
		for (let i = 0; i < RATE; i++) apart = Math.max(apart, Math.abs(out[2 * i] - out[2 * i + 1]));
		expect(apart).toBeGreaterThan(0.1);
	});

	it('gives the same answer however the sound is cut into blocks', () => {
		const sound = noise(8000);
		const whole = through(new Chorus(RATE, SETTINGS), sound, 64);
		expect(through(new Chorus(RATE, SETTINGS), sound, 7)).toEqual(whole);
		expect(through(new Chorus(RATE, SETTINGS), sound, 1000)).toEqual(whole);
	});

	it('rings on for its delay, and starts its sweep anew once cleared', () => {
		const chorus = new Chorus(RATE, SETTINGS);
		const sound = noise(RATE);
		const first = through(chorus, sound, 64);
		expect(power(through(chorus, new Float32Array(2 * 64), 64), 0)).toBeGreaterThan(0);
		expect(chorus.tail).toBeGreaterThan(0.012 * RATE);
		expect(through(chorus, sound, 64)).not.toEqual(first);
		chorus.clear();
		expect(through(chorus, sound, 64)).toEqual(first);
		chorus.clear();
		expect(power(through(chorus, new Float32Array(2 * 4096), 64), 0)).toBe(0);
	});
});

describe('Rotary', () => {
	/** The loudest and the softest tenth of a second of one side of a sound, as a ratio. */
	const swell = (audio: Float32Array) => {
		const window = RATE / 100;
		const levels: number[] = [];
		for (let from = RATE / 10; from + window <= audio.length / 2; from += window) {
			levels.push(power(audio, 0, from, from + window));
		}
		return decibels(Math.max(...levels) / Math.min(...levels));
	};

	it('swells a high tone as its horn turns, and a low one less', () => {
		const high = swell(through(new Rotary(RATE, ROTARY.fast), tone(2000, 2 * RATE), 64));
		const low = swell(through(new Rotary(RATE, ROTARY.fast), tone(150, 2 * RATE), 64));
		// 35% louder to 35% softer is 6.3 dB; 20% either way 3.5 dB.
		expect(high).toBeGreaterThan(5);
		expect(high).toBeLessThan(7.5);
		expect(low).toBeGreaterThan(2);
		expect(low).toBeLessThan(high - 1.5);
	});

	it('lets every tone through about as loud: its two parts add up to the sound again', () => {
		const [deep, low, between, high, top] = [100, 300, 800, 2000, 6000].map((hertz) => {
			const sound = tone(hertz, 3 * RATE);
			// Over many turns: the swells even out.
			const out = through(new Rotary(RATE, ROTARY.fast), sound, 64);
			return decibels(power(out, 0, RATE / 2) / power(sound, 0, RATE / 2));
		});
		for (const gain of [deep, low, high, top]) expect(Math.abs(gain)).toBeLessThan(1);
		// Where horn and drum both play, they drift in and out of step, as a cabinet's do.
		expect(between).toBeGreaterThan(-3);
		expect(between).toBeLessThan(1);
	});

	it('turns as fast as it is set: the swell comes round at the horn’s rate', () => {
		const out = through(new Rotary(RATE, ROTARY.fast), tone(2000, 3 * RATE), 64);
		const window = Math.round(RATE / 200);
		const levels: number[] = [];
		for (let from = 0; from + window <= out.length / 2; from += window) {
			levels.push(power(out, 0, from, from + window));
		}
		const mean = levels.reduce((sum, level) => sum + level, 0) / levels.length;
		let crossings = 0;
		for (let i = 1; i < levels.length; i++) {
			if (levels[i - 1] < mean && levels[i] >= mean) crossings++;
		}
		expect(crossings / 3).toBeGreaterThan(ROTARY.fast.horn - 0.5);
		expect(crossings / 3).toBeLessThan(ROTARY.fast.horn + 0.5);
	});

	it('raises and lowers the pitch as the horn comes and goes', () => {
		const out = through(new Rotary(RATE, ROTARY.fast), tone(2000, RATE), 64);
		// The time between upward zero crossings is not always a 2 kHz cycle's.
		const cycles: number[] = [];
		let last = -1;
		for (let i = RATE / 10 + 1; i < RATE; i++) {
			if (out[2 * (i - 1)] < 0 && out[2 * i] >= 0) {
				const at = i - out[2 * i] / (out[2 * i] - out[2 * (i - 1)]);
				if (last >= 0) cycles.push(at - last);
				last = at;
			}
		}
		const cycle = RATE / 2000;
		expect(Math.min(...cycles)).toBeLessThan(cycle * 0.995);
		expect(Math.max(...cycles)).toBeGreaterThan(cycle * 1.005);
	});

	it('is heard from a different side of the cabinet on each side', () => {
		const out = through(new Rotary(RATE, ROTARY.slow), tone(2000, RATE), 64);
		let apart = 0;
		for (let i = 0; i < RATE; i++) apart = Math.max(apart, Math.abs(out[2 * i] - out[2 * i + 1]));
		expect(apart).toBeGreaterThan(0.1);
	});

	it('gives the same answer however the sound is cut into blocks, and anew once cleared', () => {
		const sound = noise(8000);
		const rotary = new Rotary(RATE, ROTARY.fast);
		const whole = through(rotary, sound, 64);
		expect(through(new Rotary(RATE, ROTARY.fast), sound, 7)).toEqual(whole);
		expect(through(rotary, sound, 64)).not.toEqual(whole);
		rotary.clear();
		expect(through(rotary, sound, 64)).toEqual(whole);
		rotary.clear();
		expect(power(through(rotary, new Float32Array(2 * 4096), 64), 0)).toBe(0);
	});
});
