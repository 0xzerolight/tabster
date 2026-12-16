// The filters and curves the amp (amp.ts) is made of. Each keeps its own
// state and works through a block of samples in place, in one tight loop: a
// chain is then a few passes over a block, which a browser runs far faster
// than a chain of calls for every sample.
//
// Pure (no DOM, no alphaTab).

/** A block of samples being worked on. */
export type Block = Float32Array | Float64Array;

/** State below this is nothing: left alone, it shrinks into numbers a processor handles a hundred times slower. */
const TINY = 1e-18;
const settled = (state: number) => (Math.abs(state) < TINY ? 0 : state);

/** A second-order filter, as Robert Bristow-Johnson's "Audio EQ Cookbook" derives them. */
export class Biquad {
	#b0 = 1;
	#b1 = 0;
	#b2 = 0;
	#a1 = 0;
	#a2 = 0;
	#z1 = 0;
	#z2 = 0;

	#set(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): this {
		this.#b0 = b0 / a0;
		this.#b1 = b1 / a0;
		this.#b2 = b2 / a0;
		this.#a1 = a1 / a0;
		this.#a2 = a2 / a0;
		return this;
	}

	/** Passes what lies below `hertz`; `q` 0.707 is the flattest. */
	lowPass(sampleRate: number, hertz: number, q = Math.SQRT1_2): this {
		const w = (2 * Math.PI * Math.min(hertz, 0.45 * sampleRate)) / sampleRate;
		const alpha = Math.sin(w) / (2 * q);
		const cos = Math.cos(w);
		return this.#set((1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
	}

	/** Passes what lies above `hertz`. */
	highPass(sampleRate: number, hertz: number, q = Math.SQRT1_2): this {
		const w = (2 * Math.PI * Math.min(hertz, 0.45 * sampleRate)) / sampleRate;
		const alpha = Math.sin(w) / (2 * q);
		const cos = Math.cos(w);
		return this.#set((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
	}

	/** Lifts (or cuts) a band around `hertz` by `decibels`; the higher `q`, the narrower. */
	peak(sampleRate: number, hertz: number, q: number, decibels: number): this {
		const w = (2 * Math.PI * Math.min(hertz, 0.45 * sampleRate)) / sampleRate;
		const a = 10 ** (decibels / 40);
		const alpha = Math.sin(w) / (2 * q);
		const cos = Math.cos(w);
		return this.#set(
			1 + alpha * a,
			-2 * cos,
			1 - alpha * a,
			1 + alpha / a,
			-2 * cos,
			1 - alpha / a
		);
	}

	run(block: Block, frames: number): void {
		const b0 = this.#b0;
		const b1 = this.#b1;
		const b2 = this.#b2;
		const a1 = this.#a1;
		const a2 = this.#a2;
		let z1 = this.#z1;
		let z2 = this.#z2;
		for (let i = 0; i < frames; i++) {
			const x = block[i];
			const y = b0 * x + z1;
			z1 = b1 * x - a1 * y + z2;
			z2 = b2 * x - a2 * y;
			block[i] = y;
		}
		this.#z1 = settled(z1);
		this.#z2 = settled(z2);
	}

	/** How much it lets through at a frequency, as a gain. */
	gainAt(sampleRate: number, hertz: number): number {
		const w = (2 * Math.PI * hertz) / sampleRate;
		const top = Math.hypot(
			this.#b0 + this.#b1 * Math.cos(w) + this.#b2 * Math.cos(2 * w),
			this.#b1 * Math.sin(w) + this.#b2 * Math.sin(2 * w)
		);
		const bottom = Math.hypot(
			1 + this.#a1 * Math.cos(w) + this.#a2 * Math.cos(2 * w),
			this.#a1 * Math.sin(w) + this.#a2 * Math.sin(2 * w)
		);
		return top / bottom;
	}

	clear(): void {
		this.#z1 = 0;
		this.#z2 = 0;
	}
}

/** A first-order filter: a gentle low pass, or the high pass that is the rest. */
export class OnePole {
	readonly #coefficient: number;
	#state = 0;

	constructor(sampleRate: number, hertz: number) {
		this.#coefficient = 1 - Math.exp((-2 * Math.PI * hertz) / sampleRate);
	}

	low(block: Block, frames: number): void {
		const coefficient = this.#coefficient;
		let state = this.#state;
		for (let i = 0; i < frames; i++) {
			state += coefficient * (block[i] - state);
			block[i] = state;
		}
		this.#state = settled(state);
	}

	high(block: Block, frames: number): void {
		const coefficient = this.#coefficient;
		let state = this.#state;
		for (let i = 0; i < frames; i++) {
			state += coefficient * (block[i] - state);
			block[i] -= state;
		}
		this.#state = settled(state);
	}

	clear(): void {
		this.#state = 0;
	}
}

/**
 * The all-pass coefficients of a half-band filter in two branches (Laurent de
 * Soras's HIIR design for three coefficients): it passes the lower half of
 * the band and rejects the top of the upper half, what would fold back onto
 * the sounds of a guitar amp, by 60 dB and more.
 */
const HALF_BAND = [[0.08143002318, 0.7097708001], [0.3156598402]];

/** One branch of the half-band filter: all-pass sections in a row, each with its last input and output. */
class Branch {
	readonly #coefficients: number[];
	readonly #x: Float64Array;
	readonly #y: Float64Array;

	constructor(coefficients: number[]) {
		this.#coefficients = coefficients;
		this.#x = new Float64Array(coefficients.length);
		this.#y = new Float64Array(coefficients.length);
	}

	/** Filters every `step`-th sample of `from` (from `start`) into every `stride`-th of `to` (from `offset`), adding when `add`. */
	run(
		from: Block,
		start: number,
		step: number,
		to: Block,
		offset: number,
		stride: number,
		frames: number,
		add: boolean
	): void {
		const coefficients = this.#coefficients;
		const x = this.#x;
		const y = this.#y;
		for (let i = 0; i < frames; i++) {
			let sample = from[start + i * step];
			for (let c = 0; c < coefficients.length; c++) {
				const out = (sample - y[c]) * coefficients[c] + x[c];
				x[c] = sample;
				y[c] = out;
				sample = out;
			}
			if (add) to[offset + i * stride] = 0.5 * (to[offset + i * stride] + sample);
			else to[offset + i * stride] = sample;
		}
		for (let c = 0; c < y.length; c++) y[c] = settled(y[c]);
	}

	clear(): void {
		this.#x.fill(0);
		this.#y.fill(0);
	}
}

/**
 * Twice the sample rate and back: a curve bends a signal into overtones, and
 * those above half the sample rate would fold back down as tones that belong
 * to no note. At twice the rate they have room, and are filtered off on the
 * way back.
 */
export class Oversampler {
	readonly #up = HALF_BAND.map((coefficients) => new Branch(coefficients));
	readonly #down = HALF_BAND.map((coefficients) => new Branch(coefficients));

	/** `frames` samples of `from` as twice as many in `to`. */
	up(from: Block, to: Block, frames: number): void {
		this.#up[0].run(from, 0, 1, to, 0, 2, frames, false);
		this.#up[1].run(from, 0, 1, to, 1, 2, frames, false);
	}

	/** Twice `frames` samples of `from` as `frames` in `to`. */
	down(from: Block, to: Block, frames: number): void {
		this.#down[0].run(from, 1, 2, to, 0, 1, frames, false);
		this.#down[1].run(from, 0, 2, to, 0, 1, frames, true);
	}

	clear(): void {
		for (const branch of [...this.#up, ...this.#down]) branch.clear();
	}
}

/** How far the curve's tables reach, and their steps per unit. */
const REACH = 12;
const STEPS = 1024;
const TANH = new Float64Array(2 * REACH * STEPS + 2);
const LOG_COSH = new Float64Array(2 * REACH * STEPS + 2);
for (let i = 0; i < TANH.length; i++) {
	const x = i / STEPS - REACH;
	TANH[i] = Math.tanh(x);
	// ln cosh x, written so that it holds for large x.
	LOG_COSH[i] = Math.abs(x) + Math.log1p(Math.exp(-2 * Math.abs(x))) - Math.LN2;
}

/** Steps of the input smaller than this are too small to divide by. */
const SMALL_STEP = 0.02;

/**
 * A valve's curve: tanh, pushed off centre by `bias` so that the two halves
 * of a wave clip differently (which adds the even overtones a valve has).
 * What comes out is the curve's average over the step from the last input to
 * this one (its integral's difference over the step's width), not its value
 * at this one: that smooths away most of the overtones too high for the
 * sample rate, where the curve bends sharply.
 */
export class Curve {
	readonly #bias: number;
	readonly #offset: number;
	#last = 0;
	#lastIntegral = 0;

	constructor(bias: number) {
		this.#bias = bias;
		// From the table, as every sample is: silence then comes out as silence exactly.
		const at = (Math.max(-REACH, Math.min(REACH, bias)) + REACH) * STEPS;
		const index = at | 0;
		this.#offset = TANH[index] + (TANH[index + 1] - TANH[index]) * (at - index);
		this.clear();
	}

	/** Each sample times `gain` through the curve, in place. */
	run(block: Block, frames: number, gain: number): void {
		const bias = this.#bias;
		const offset = this.#offset;
		let last = this.#last;
		let lastIntegral = this.#lastIntegral;
		for (let i = 0; i < frames; i++) {
			const x = block[i] * gain;
			const u = x + bias;
			let integral: number;
			if (u <= -REACH || u >= REACH) {
				integral = Math.abs(u) - Math.LN2;
			} else {
				const at = (u + REACH) * STEPS;
				const index = at | 0;
				integral = LOG_COSH[index] + (LOG_COSH[index + 1] - LOG_COSH[index]) * (at - index);
			}
			integral -= x * offset;
			const step = x - last;
			if (step < SMALL_STEP && step > -SMALL_STEP) {
				const middle = (x + last) / 2 + bias;
				if (middle <= -REACH) block[i] = -1 - offset;
				else if (middle >= REACH) block[i] = 1 - offset;
				else {
					const at = (middle + REACH) * STEPS;
					const index = at | 0;
					block[i] = TANH[index] + (TANH[index + 1] - TANH[index]) * (at - index) - offset;
				}
			} else {
				block[i] = (integral - lastIntegral) / step;
			}
			last = x;
			lastIntegral = integral;
		}
		this.#last = last;
		this.#lastIntegral = lastIntegral;
	}

	clear(): void {
		this.#last = 0;
		this.#lastIntegral =
			Math.abs(this.#bias) + Math.log1p(Math.exp(-2 * Math.abs(this.#bias))) - Math.LN2;
	}
}
