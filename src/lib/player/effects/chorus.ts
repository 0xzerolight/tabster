// A chorus for a track's sound: each side is mixed with a copy of itself
// that a slow sweep delays now more, now less, so that the copy's pitch
// drifts a little under and over the sound's own, as a second player's
// would. An electric piano, a pad and synthesizer strings are heard through
// one on records; alphaTab's synthesizer has none.
//
// The sweep counts from the last `clear`, so the same passage sounds the same
// after every seek.
//
// Pure arithmetic on typed arrays: the same in the player's worker, the export
// worker and Node.

export interface ChorusSettings {
	/** Sweeps a second. */
	hertz: number;
	/** Seconds the copy is behind the sound: in the middle of a sweep, and how far a sweep moves it either way. */
	delay: number;
	depth: number;
	/** How loud the copy is beside the sound, as a gain. */
	mix: number;
}

export class Chorus {
	readonly #lines: [Float32Array, Float32Array];
	readonly #delay: number;
	readonly #depth: number;
	readonly #step: number;
	readonly #dry: number;
	readonly #wet: number;
	#at = 0;
	/** Frames since the sweep started. */
	#frame = 0;

	constructor(sampleRate: number, settings: ChorusSettings) {
		this.#delay = settings.delay * sampleRate;
		this.#depth = settings.depth * sampleRate;
		const length = Math.ceil(this.#delay + this.#depth) + 3;
		this.#lines = [new Float32Array(length), new Float32Array(length)];
		this.#step = (2 * Math.PI * settings.hertz) / sampleRate;
		// As loud with the copy as without.
		this.#dry = 1 / Math.sqrt(1 + settings.mix ** 2);
		this.#wet = settings.mix * this.#dry;
	}

	/** Frames it still sounds for after what goes in has stopped. */
	get tail(): number {
		return this.#lines[0].length;
	}

	/** Forgets what it holds and starts its sweep anew. */
	clear(): void {
		for (const line of this.#lines) line.fill(0);
		this.#at = 0;
		this.#frame = 0;
	}

	/** Works on `frames` of interleaved stereo from the start of `buffer`, in place. */
	run(buffer: Float32Array, frames: number): void {
		const [left, right] = this.#lines;
		const length = left.length;
		let at = this.#at;
		for (let frame = 0; frame < frames; frame++) {
			const angle = this.#step * this.#frame++;
			left[at] = buffer[2 * frame];
			right[at] = buffer[2 * frame + 1];
			// The right side's sweep is a quarter of the way ahead: the two never drift alike.
			buffer[2 * frame] =
				this.#dry * buffer[2 * frame] +
				this.#wet * tap(left, at, this.#delay + this.#depth * Math.sin(angle));
			buffer[2 * frame + 1] =
				this.#dry * buffer[2 * frame + 1] +
				this.#wet * tap(right, at, this.#delay + this.#depth * Math.cos(angle));
			if (++at === length) at = 0;
		}
		this.#at = at;
	}
}

/** What went into a delay line `delay` frames (not whole ones) before the frame at `at`. */
export function tap(line: Float32Array, at: number, delay: number): number {
	const whole = Math.floor(delay);
	const part = delay - whole;
	let near = at - whole;
	if (near < 0) near += line.length;
	const far = near === 0 ? line.length - 1 : near - 1;
	return line[near] + part * (line[far] - line[near]);
}
