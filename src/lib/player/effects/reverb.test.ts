import { describe, expect, it } from 'vitest';
import { HALL, Reverb } from './reverb';

/** Noise that is the same every run. */
function noise(frames: number): Float32Array {
	let seed = 1;
	const out = new Float32Array(2 * frames);
	for (let i = 0; i < frames; i++) {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		out[2 * i] = out[2 * i + 1] = (seed / 2 ** 32) * 2 - 1;
	}
	return out;
}

/** The room's answer to `send`, worked out in blocks of `block` frames. */
function answer(reverb: Reverb, send: Float32Array, block: number): Float32Array {
	const out = new Float32Array(send.length);
	for (let at = 0; at < send.length / 2; at += block) {
		const frames = Math.min(block, send.length / 2 - at);
		reverb.process(send.subarray(2 * at, 2 * (at + frames)), out, 2 * at, frames);
	}
	return out;
}

const power = (audio: Float32Array, from: number, to: number) => {
	let sum = 0;
	for (let i = 2 * from; i < 2 * to; i++) sum += audio[i] ** 2;
	return sum / (2 * (to - from));
};
const decibels = (ratio: number) => 10 * Math.log10(ratio);

describe('Reverb', () => {
	it.each([44100, 48000])('gives noise back about as loud as it was sent, at %i Hz', (rate) => {
		const send = noise(3 * rate);
		const out = answer(new Reverb(rate), send, 64);
		const gain = decibels(power(out, rate, 3 * rate) / power(send, rate, 3 * rate));
		expect(Math.abs(gain)).toBeLessThan(1);
	});

	it('answers after its pre-delay and dies away by 60 dB in about 0.6 seconds', () => {
		const rate = 44100;
		const send = new Float32Array(2 * rate);
		send[0] = send[1] = 1;
		const out = answer(new Reverb(rate), send, 64);
		const window = Math.round(0.05 * rate);
		expect(power(out, 0, Math.round(0.014 * rate))).toBe(0);
		const early = decibels(power(out, window, 2 * window));
		const late = decibels(power(out, 13 * window, 14 * window));
		expect(early - late).toBeGreaterThan(50);
		expect(early - late).toBeLessThan(75);
	});

	it.each([44100, 48000])('gives noise back about as loud from the hall, at %i Hz', (rate) => {
		const send = noise(8 * rate);
		const out = answer(new Reverb(rate, HALL), send, 64);
		const gain = decibels(power(out, 4 * rate, 8 * rate) / power(send, 4 * rate, 8 * rate));
		expect(Math.abs(gain)).toBeLessThan(1);
	});

	it('answers later from the hall, and rings there for about two seconds', () => {
		const rate = 44100;
		const send = new Float32Array(2 * 3 * rate);
		send[0] = send[1] = 1;
		const out = answer(new Reverb(rate, HALL), send, 64);
		expect(power(out, 0, Math.round(0.029 * rate))).toBe(0);
		const window = Math.round(0.1 * rate);
		// From 0.2 s to 1.2 s: half of the 60 dB.
		const early = decibels(power(out, 2 * window, 3 * window));
		const late = decibels(power(out, 12 * window, 13 * window));
		expect(early - late).toBeGreaterThan(24);
		expect(early - late).toBeLessThan(38);
	});

	it('sounds different on each side', () => {
		const rate = 44100;
		const out = answer(new Reverb(rate), noise(rate), 64);
		let both = 0;
		let left = 0;
		let right = 0;
		for (let i = rate / 2; i < rate; i++) {
			both += out[2 * i] * out[2 * i + 1];
			left += out[2 * i] ** 2;
			right += out[2 * i + 1] ** 2;
		}
		expect(Math.abs(both / Math.sqrt(left * right))).toBeLessThan(0.2);
	});

	it('gives the same answer however the sound is cut into blocks', () => {
		const send = noise(8000);
		const whole = answer(new Reverb(44100), send, 64);
		expect(answer(new Reverb(44100), send, 7)).toEqual(whole);
		expect(answer(new Reverb(44100), send, 1000)).toEqual(whole);
	});

	it('rings on after the sound stops, and is silent once cleared', () => {
		const rate = 44100;
		const reverb = new Reverb(rate);
		answer(reverb, noise(rate / 2), 64);
		const silence = new Float32Array(2 * 4096);
		expect(power(answer(reverb, silence, 64), 0, 4096)).toBeGreaterThan(0);
		reverb.clear();
		expect(power(answer(reverb, silence, 64), 0, 4096)).toBe(0);
	});
});
