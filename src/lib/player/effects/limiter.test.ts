import { describe, expect, it } from 'vitest';
import { CEILING, Limiter } from './limiter';

/** Frames the limiter holds the sound back. */
const DELAY = 63;

/** Noise that is the same every run, at a level; every hundredth frame is a spike ten times as high. */
function noise(frames: number, level: number): Float32Array {
	let seed = 7;
	const out = new Float32Array(2 * frames);
	for (let i = 0; i < 2 * frames; i++) {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		out[i] = ((seed / 2 ** 32) * 2 - 1) * level * (i % 200 === 0 ? 10 : 1);
	}
	return out;
}

function limited(input: Float32Array, block: number): Float32Array {
	const limiter = new Limiter(44100);
	const out = input.slice();
	for (let at = 0; at < out.length / 2; at += block) {
		limiter.process(out, 2 * at, Math.min(block, out.length / 2 - at));
	}
	return out;
}

describe('Limiter', () => {
	it('only holds back a sound that stays under the ceiling', () => {
		const input = noise(4000, 0.05);
		const out = limited(input, 64);
		expect(out.subarray(0, 2 * DELAY).every((value) => value === 0)).toBe(true);
		expect(out.subarray(2 * DELAY)).toEqual(input.subarray(0, input.length - 2 * DELAY));
	});

	it('keeps every peak under the ceiling', () => {
		const out = limited(noise(44100, 1.5), 64);
		let peak = 0;
		for (const value of out) peak = Math.max(peak, Math.abs(value));
		expect(peak).toBeLessThanOrEqual(CEILING + 1e-6);
		expect(peak).toBeGreaterThan(0.5);
	});

	it('lets the level back up after a peak has passed', () => {
		const input = new Float32Array(2 * 44100).fill(0.5);
		input[2000] = input[2001] = 4;
		const out = limited(input, 64);
		// Down for the peak, most of the way back a second later.
		expect(Math.abs(out[2000 + 2 * DELAY])).toBeLessThanOrEqual(CEILING + 1e-6);
		expect(out[2 * (1000 + DELAY + 100)]).toBeLessThan(0.3);
		expect(out[out.length - 2]).toBeGreaterThan(0.49);
	});

	it('gives the same sound however it is cut into blocks', () => {
		const input = noise(6000, 1.2);
		const whole = limited(input, 64);
		expect(limited(input, 5)).toEqual(whole);
		expect(limited(input, 999)).toEqual(whole);
	});
});
