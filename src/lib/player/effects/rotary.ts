// The rotating speaker of an electric organ (a Leslie cabinet): the sound is
// split in two, the high part plays through a horn that turns and the low
// part through a drum that turns a little slower. As each turns towards the
// listener and away, its sound grows louder and softer and its pitch rises and
// falls. An organ's samples stand still without it.
//
// Each side of the mix hears the cabinet from a quarter turn further round.
// The turning counts from the last `clear`, so the same passage sounds the
// same after every seek.
//
// Pure arithmetic on typed arrays: the same in the player's worker, the export
// worker and Node.

import { tap } from './chorus';
import { Biquad } from './filters';

export interface RotarySettings {
	/** Turns a second of the horn and of the drum. */
	horn: number;
	drum: number;
}

/** A cabinet turning slowly (its "chorale") and fast (its "tremolo"). */
export const ROTARY = {
	slow: { horn: 0.8, drum: 0.67 },
	fast: { horn: 6.7, drum: 5.7 }
} as const satisfies Record<string, RotarySettings>;

/** The horn plays what is above this, in hertz; the drum the rest. */
const CROSSOVER = 800;
/** Seconds the horn's and the drum's sound comes sooner and later as they turn: their mouths' way round, at the speed of sound. */
const HORN_REACH = 0.00045;
const DRUM_REACH = 0.00012;
/** The share by which each is louder facing the listener and softer facing away. */
const HORN_SWELL = 0.35;
const DRUM_SWELL = 0.2;

/** One side's split: two filters in a row for each part, so that the two parts add up to the sound again. */
const split = (sampleRate: number) => ({
	low: [0, 1].map(() => new Biquad().lowPass(sampleRate, CROSSOVER)),
	high: [0, 1].map(() => new Biquad().highPass(sampleRate, CROSSOVER))
});

export class Rotary {
	readonly #horn: [Float32Array, Float32Array];
	readonly #drum: [Float32Array, Float32Array];
	readonly #splits: ReturnType<typeof split>[];
	readonly #hornStep: number;
	readonly #drumStep: number;
	readonly #hornReach: number;
	readonly #drumReach: number;
	#low = new Float64Array(0);
	#high = new Float64Array(0);
	#at = 0;
	#frame = 0;

	constructor(sampleRate: number, settings: RotarySettings) {
		this.#hornReach = HORN_REACH * sampleRate;
		this.#drumReach = DRUM_REACH * sampleRate;
		const length = Math.ceil(2 * this.#hornReach) + 3;
		this.#horn = [new Float32Array(length), new Float32Array(length)];
		this.#drum = [new Float32Array(length), new Float32Array(length)];
		this.#splits = [split(sampleRate), split(sampleRate)];
		this.#hornStep = (2 * Math.PI * settings.horn) / sampleRate;
		this.#drumStep = (2 * Math.PI * settings.drum) / sampleRate;
	}

	/** Frames it still sounds for after what goes in has stopped: its filters ring longer than its delays. */
	get tail(): number {
		return 64 * this.#horn[0].length;
	}

	/** Forgets what it holds and starts turning anew. */
	clear(): void {
		for (const line of [...this.#horn, ...this.#drum]) line.fill(0);
		for (const { low, high } of this.#splits)
			for (const filter of [...low, ...high]) filter.clear();
		this.#at = 0;
		this.#frame = 0;
	}

	/** Works on `frames` of interleaved stereo from the start of `buffer`, in place. */
	run(buffer: Float32Array, frames: number): void {
		if (this.#low.length < frames) {
			this.#low = new Float64Array(frames);
			this.#high = new Float64Array(frames);
		}
		const low = this.#low;
		const high = this.#high;
		const length = this.#horn[0].length;
		for (let side = 0; side < 2; side++) {
			for (let frame = 0; frame < frames; frame++) {
				low[frame] = high[frame] = buffer[2 * frame + side];
			}
			for (const filter of this.#splits[side].low) filter.run(low, frames);
			for (const filter of this.#splits[side].high) filter.run(high, frames);
			const horn = this.#horn[side];
			const drum = this.#drum[side];
			// The right side hears each a quarter turn later.
			const behind = (side * Math.PI) / 2;
			let at = this.#at;
			for (let frame = 0; frame < frames; frame++) {
				const hornAngle = this.#hornStep * (this.#frame + frame) - behind;
				const drumAngle = this.#drumStep * (this.#frame + frame) - behind;
				horn[at] = high[frame];
				drum[at] = low[frame];
				// Nearest, so soonest and loudest, when it faces the listener.
				const above = tap(horn, at, this.#hornReach * (1 - Math.cos(hornAngle)));
				const below = tap(drum, at, this.#drumReach * (1 - Math.cos(drumAngle)));
				buffer[2 * frame + side] =
					above * (1 + HORN_SWELL * Math.cos(hornAngle)) +
					below * (1 + DRUM_SWELL * Math.cos(drumAngle));
				if (++at === length) at = 0;
			}
		}
		this.#at = (this.#at + frames) % length;
		this.#frame += frames;
	}
}
