import { describe, expect, it } from 'vitest';
import { midiOf } from './notes';
import { detectPitch, differenceFunction, fft, frameSize, MIN_FREQUENCY } from './pitch';

// Tones are generated here: pure sines, plucked strings (harmonics that decay
// faster the higher they are), the low strings of a bass, silence and noise.

const RATE = 48000;

/** Cents between two frequencies. */
const cents = (found: number, expected: number) => 1200 * Math.log2(found / expected);

/** A frame of a tone: partials as [harmonic, amplitude], each decaying at its own rate. */
function tone(
	frequency: number,
	partials: [number, number][] = [[1, 1]],
	{ rate = RATE, length = frameSize(rate), decay = 0, offset = 0 } = {}
): Float32Array {
	const frame = new Float32Array(length);
	for (let index = 0; index < length; index++) {
		const t = (index + offset) / rate;
		let value = 0;
		for (const [harmonic, amplitude] of partials) {
			value +=
				amplitude *
				Math.exp(-decay * harmonic * t) *
				Math.sin(2 * Math.PI * frequency * harmonic * t + harmonic);
		}
		frame[index] = 0.3 * value;
	}
	return frame;
}

/** A repeatable pseudo-random source (no flaky noise). */
function random(seed: number) {
	let state = seed >>> 0;
	return () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 2 ** 32;
	};
}

function noise(amplitude: number, length = frameSize(RATE), seed = 7): Float32Array {
	const next = random(seed);
	return Float32Array.from({ length }, () => amplitude * (2 * next() - 1));
}

const add = (a: Float32Array, b: Float32Array) => a.map((value, index) => value + b[index]);

/** A plucked string's spectrum: the second harmonic as loud as the fundamental, then falling. */
const PLUCKED: [number, number][] = [
	[1, 0.8],
	[2, 1],
	[3, 0.6],
	[4, 0.45],
	[5, 0.3],
	[6, 0.2],
	[7, 0.12],
	[8, 0.08]
];

describe('frameSize', () => {
	it('holds two periods of the lowest pitch at common sample rates', () => {
		for (const rate of [44100, 48000, 96000]) {
			const size = frameSize(rate);
			expect(size & (size - 1)).toBe(0);
			expect(size).toBeGreaterThanOrEqual((2 * rate) / MIN_FREQUENCY);
		}
		expect(frameSize(44100)).toBe(4096);
		expect(frameSize(48000)).toBe(4096);
	});
});

describe('fft and the difference function', () => {
	it('inverts itself', () => {
		const next = random(3);
		const re = Float64Array.from({ length: 64 }, () => next() - 0.5);
		const im = new Float64Array(64);
		const original = [...re];
		fft(re, im, false);
		fft(re, im, true);
		re.forEach((value, index) => expect(value).toBeCloseTo(original[index], 10));
		im.forEach((value) => expect(value).toBeCloseTo(0, 10));
	});

	it('matches the difference function summed directly', () => {
		const next = random(11);
		const x = Float64Array.from({ length: 300 }, () => next() - 0.5);
		const tauMax = 120;
		const window = x.length - tauMax;
		const fast = differenceFunction(x, tauMax);
		for (const tau of [1, 2, 17, 64, 119, 120]) {
			let direct = 0;
			for (let j = 0; j < window; j++) direct += (x[j] - x[j + tau]) ** 2;
			expect(fast[tau]).toBeCloseTo(direct, 8);
		}
	});
});

describe('detectPitch', () => {
	it('finds pure sines within half a cent, from a bass low B to a high E', () => {
		for (const frequency of [30.87, 41.2, 82.41, 110, 146.83, 196, 246.94, 329.63, 440, 659.26]) {
			const found = detectPitch(tone(frequency), RATE);
			expect(found, `${frequency} Hz`).not.toBeNull();
			expect(Math.abs(cents(found!.frequency, frequency)), `${frequency} Hz`).toBeLessThan(0.5);
			expect(found!.clarity).toBeGreaterThan(0.9);
		}
	});

	it('finds higher sines within two cents', () => {
		for (const frequency of [880, 1318.51, 2000]) {
			const found = detectPitch(tone(frequency), RATE);
			expect(Math.abs(cents(found!.frequency, frequency)), `${frequency} Hz`).toBeLessThan(2);
		}
	});

	it('works at 44.1 kHz and 96 kHz', () => {
		for (const rate of [44100, 96000]) {
			const found = detectPitch(tone(110, PLUCKED, { rate }), rate);
			expect(Math.abs(cents(found!.frequency, 110)), `${rate} Hz`).toBeLessThan(1);
		}
	});

	it('names a plucked string by its fundamental, not its louder second harmonic', () => {
		// Every open string of a guitar in standard tuning, a few cents off.
		for (const frequency of [82.41, 110, 146.83, 196, 246.94, 329.63].map((f) => f * 1.004)) {
			const found = detectPitch(tone(frequency, PLUCKED, { decay: 1.5 }), RATE);
			expect(found, `${frequency} Hz`).not.toBeNull();
			expect(Math.abs(cents(found!.frequency, frequency)), `${frequency} Hz`).toBeLessThan(1);
		}
	});

	it('names a fundamental that is weaker than its harmonics', () => {
		const weak: [number, number][] = [
			[1, 0.25],
			[2, 1],
			[3, 0.8],
			[4, 0.6],
			[5, 0.3]
		];
		const found = detectPitch(tone(98, weak), RATE);
		expect(Math.abs(cents(found!.frequency, 98))).toBeLessThan(1);
	});

	it('finds the low E of a bass and the low B of a five-string', () => {
		const bass: [number, number][] = [
			[1, 0.7],
			[2, 1],
			[3, 0.5],
			[4, 0.3]
		];
		for (const frequency of [41.2, 30.87]) {
			const found = detectPitch(tone(frequency, bass, { decay: 0.8 }), RATE);
			expect(found, `${frequency} Hz`).not.toBeNull();
			expect(Math.round(midiOf(found!.frequency))).toBe(Math.round(midiOf(frequency)));
			expect(Math.abs(cents(found!.frequency, frequency))).toBeLessThan(1);
		}
	});

	it('finds a low A tuned flat and the low G# of a 10-string', () => {
		for (const rate of [44100, 48000]) {
			for (const frequency of [27.3, 26.5, 25.96]) {
				const found = detectPitch(tone(frequency, PLUCKED, { rate }), rate);
				expect(found, `${frequency} Hz at ${rate}`).not.toBeNull();
				expect(Math.abs(cents(found!.frequency, frequency))).toBeLessThan(1);
			}
		}
	});

	it('still finds a tone under some noise', () => {
		const found = detectPitch(add(tone(196, PLUCKED), noise(0.03)), RATE);
		expect(Math.abs(cents(found!.frequency, 196))).toBeLessThan(2);
	});

	it('gives no pitch for silence, a hiss below the gate, or noise', () => {
		expect(detectPitch(new Float32Array(frameSize(RATE)), RATE)).toBeNull();
		expect(detectPitch(noise(0.002), RATE)).toBeNull();
		for (const seed of [1, 2, 3, 4, 5]) {
			expect(detectPitch(noise(0.5, frameSize(RATE), seed), RATE), `seed ${seed}`).toBeNull();
		}
	});

	it('gives no pitch for a hum below the lowest note', () => {
		expect(detectPitch(tone(15), RATE)).toBeNull();
		// Just below it, where the dip is still falling at the longest period searched.
		expect(detectPitch(tone(MIN_FREQUENCY * 0.995), RATE)).toBeNull();
	});

	it('ignores a DC offset', () => {
		const shifted = tone(220).map((value) => value + 0.4);
		expect(Math.abs(cents(detectPitch(shifted, RATE)!.frequency, 220))).toBeLessThan(0.5);
	});
});
