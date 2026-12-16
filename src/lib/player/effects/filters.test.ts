import { describe, expect, it } from 'vitest';
import { Biquad, Curve, OnePole, Oversampler, type Block } from './filters';

const RATE = 44100;
const decibels = (ratio: number) => 20 * Math.log10(ratio);

const sine = (hertz: number, rate: number, frames = rate, level = 1) =>
	Float64Array.from(
		{ length: frames },
		(_, i) => level * Math.sin((2 * Math.PI * hertz * i) / rate)
	);

/** The peak of a block's second half: what a filter lets through once settled. */
function settledPeak(block: Block): number {
	let peak = 0;
	for (let i = block.length >> 1; i < block.length; i++) peak = Math.max(peak, Math.abs(block[i]));
	return peak;
}

/** How much of a sine a filter lets through, in decibels. */
function gain(run: (block: Block, frames: number) => void, hertz: number, rate = RATE): number {
	const block = sine(hertz, rate);
	run(block, block.length);
	return decibels(settledPeak(block));
}

describe('Biquad', () => {
	it('passes and stops what it should, and says so', () => {
		const low = () => new Biquad().lowPass(RATE, 1000);
		expect(gain((block, frames) => low().run(block, frames), 100)).toBeCloseTo(0, 1);
		expect(gain((block, frames) => low().run(block, frames), 1000)).toBeCloseTo(-3, 0);
		expect(gain((block, frames) => low().run(block, frames), 8000)).toBeLessThan(-34);
		expect(decibels(low().gainAt(RATE, 8000))).toBeCloseTo(
			gain((block, frames) => low().run(block, frames), 8000),
			1
		);

		const high = () => new Biquad().highPass(RATE, 1000);
		expect(gain((block, frames) => high().run(block, frames), 100)).toBeLessThan(-38);
		expect(gain((block, frames) => high().run(block, frames), 8000)).toBeCloseTo(0, 1);

		const peak = () => new Biquad().peak(RATE, 2000, 2, 9);
		expect(gain((block, frames) => peak().run(block, frames), 2000)).toBeCloseTo(9, 1);
		expect(gain((block, frames) => peak().run(block, frames), 200)).toBeCloseTo(0, 0);
		expect(decibels(peak().gainAt(RATE, 2000))).toBeCloseTo(9, 2);
	});

	it('is the same filter at another sample rate', () => {
		const at = (rate: number) => {
			const peak = new Biquad().peak(rate, 3000, 1.5, -12);
			return gain((block, frames) => peak.run(block, frames), 2500, rate);
		};
		expect(at(48000)).toBeCloseTo(at(44100), 0);
	});

	it('gives the same samples in blocks of any size', () => {
		const whole = sine(700, RATE, 1000);
		new Biquad().lowPass(RATE, 1000).run(whole, 1000);
		const parts = sine(700, RATE, 1000);
		const filter = new Biquad().lowPass(RATE, 1000);
		for (let at = 0; at < 1000; at += 64) filter.run(parts.subarray(at), Math.min(64, 1000 - at));
		expect(parts).toEqual(whole);
	});
});

describe('OnePole', () => {
	it('splits a signal into its low and its high part', () => {
		expect(gain((block, frames) => new OnePole(RATE, 500).low(block, frames), 500)).toBeCloseTo(
			-3,
			0
		);
		expect(gain((block, frames) => new OnePole(RATE, 500).high(block, frames), 50)).toBeCloseTo(
			-20,
			0
		);
	});
});

describe('Oversampler', () => {
	/** A sine at twice the rate, halved back: what is left of it, in decibels. */
	const halved = (hertz: number) => {
		const out = new Float64Array(RATE);
		new Oversampler().down(sine(hertz, 2 * RATE), out, RATE);
		return decibels(settledPeak(out));
	};

	it('keeps what a guitar amp passes and rejects what would fold onto it', () => {
		for (const hertz of [100, 1000, 5000, 10000]) expect(halved(hertz)).toBeCloseTo(0, 1);
		// 34.1 kHz and up would come back as 10 kHz and below.
		for (const hertz of [34100, 38000, 42000]) expect(halved(hertz)).toBeLessThan(-60);
	});

	it('doubles the rate without images: a sine up and down again is itself, a little later', () => {
		const over = new Oversampler();
		const doubled = new Float64Array(2 * RATE);
		over.up(sine(1000, RATE), doubled, RATE);
		expect(decibels(settledPeak(doubled))).toBeCloseTo(0, 1);
		// At twice the rate 1 kHz moves little from a sample to the next; an image at 43.1 kHz would flip sign.
		let step = 0;
		for (let i = RATE; i < 2 * RATE; i++)
			step = Math.max(step, Math.abs(doubled[i] - doubled[i - 1]));
		expect(step).toBeLessThan(0.08);
		const back = new Float64Array(RATE);
		over.down(doubled, back, RATE);
		expect(decibels(settledPeak(back))).toBeCloseTo(0, 1);
	});
});

describe('Curve', () => {
	it('gives the average of tanh, pushed off centre by its bias, over each step of its input', () => {
		const bias = 0.3;
		const integral = (x: number) => Math.log(Math.cosh(x + bias)) - x * Math.tanh(bias);
		for (const perCycle of [4000, 100, 12]) {
			const input = Float64Array.from({ length: 2 * perCycle }, (_, i) =>
				Math.sin((2 * Math.PI * (i + 1)) / perCycle)
			);
			const output = input.slice();
			new Curve(bias).run(output, output.length, 3);
			let last = 0;
			let worst = 0;
			input.forEach((value, i) => {
				const x = 3 * value;
				// Over a step too small to divide by, the average is the value half way.
				const average =
					Math.abs(x - last) < 0.02
						? Math.tanh((x + last) / 2 + bias) - Math.tanh(bias)
						: (integral(x) - integral(last)) / (x - last);
				worst = Math.max(worst, Math.abs(output[i] - average));
				last = x;
			});
			expect(worst).toBeLessThan(1e-4);
		}
	});

	it('gives out nothing for nothing, and clips to its limits', () => {
		const curve = new Curve(0.3);
		const block = new Float64Array(12);
		curve.run(block, 12, 1);
		expect(Math.max(...block.map(Math.abs))).toBeLessThan(1e-6);
		block.fill(50);
		curve.run(block, 12, 1);
		expect(block[11]).toBeCloseTo(1 - Math.tanh(0.3), 5);
		block.fill(-50);
		curve.run(block, 12, 1);
		expect(block[11]).toBeCloseTo(-1 - Math.tanh(0.3), 5);
	});

	it('folds far less back than the bare curve does', () => {
		// A loud 5 kHz sine into the curve at 88.2 kHz: its 19th overtone, 95 kHz, folds back to 6.8 kHz,
		// where it has no overtone.
		const rate = 2 * RATE;
		const folded = (block: Block) => {
			let re = 0;
			let im = 0;
			block.forEach((value, i) => {
				re += value * Math.cos((2 * Math.PI * 6800 * i) / rate);
				im += value * Math.sin((2 * Math.PI * 6800 * i) / rate);
			});
			return decibels(Math.hypot(re, im) / block.length);
		};
		const smoothed = sine(5000, rate, rate, 8);
		new Curve(0).run(smoothed, smoothed.length, 1);
		expect(folded(smoothed)).toBeLessThan(folded(sine(5000, rate, rate, 8).map(Math.tanh)) - 10);
	});
});
