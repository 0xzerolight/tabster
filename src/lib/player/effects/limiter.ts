// The last step of the synthesizer's mix: a limiter, so a dense tab cannot
// clip. alphaTab adds its voices up and hands the sum to the sound card, and
// a band at forte goes past full scale.
//
// It looks ahead: the sound is held back a millisecond and a half, and the
// gain is already down when a peak comes out, then rises slowly again. Below
// the ceiling nothing changes but that delay.

/** Frames the sound is held back; the gain's fall takes as long. */
const LOOK_AHEAD = 64;
/** Seconds the gain takes to come most of the way back. */
const RELEASE = 0.15;
/** The highest level let through: 1 dB under full scale. */
export const CEILING = 10 ** (-1 / 20);

export class Limiter {
	/** The frames held back, interleaved stereo. */
	readonly #held = new Float32Array(2 * (LOOK_AHEAD - 1));
	#heldAt = 0;
	/** The gain each of the last frames asks for, and the lowest of them kept at hand (a queue of positions). */
	readonly #needs = new Float64Array(LOOK_AHEAD);
	readonly #queue = new Int32Array(LOOK_AHEAD);
	#queueStart = 0;
	#queueLength = 0;
	#frame = 0;
	/** The gain after its slow rise, and the last of them, whose mean is the gain applied. */
	#risen = 1;
	readonly #recent = new Float64Array(LOOK_AHEAD).fill(1);
	#sum = LOOK_AHEAD;
	readonly #release: number;

	constructor(sampleRate: number) {
		this.#release = 1 - Math.exp(-1 / (RELEASE * sampleRate));
	}

	/** Forgets what it held back. */
	clear(): void {
		this.#held.fill(0);
		this.#heldAt = 0;
		this.#queueStart = 0;
		this.#queueLength = 0;
		this.#frame = 0;
		this.#risen = 1;
		this.#recent.fill(1);
		this.#sum = LOOK_AHEAD;
	}

	/** Limits `frames` of interleaved stereo from `offset`, in place. */
	process(buffer: Float32Array, offset: number, frames: number): void {
		const held = this.#held;
		const needs = this.#needs;
		const queue = this.#queue;
		const recent = this.#recent;
		for (let i = 0; i < frames; i++) {
			const left = buffer[offset + 2 * i];
			const right = buffer[offset + 2 * i + 1];
			const peak = Math.max(Math.abs(left), Math.abs(right));
			const need = peak > CEILING ? CEILING / peak : 1;

			// The lowest gain asked for over the last LOOK_AHEAD frames: the queue
			// holds the frames that may still be it, the lowest first.
			const slot = this.#frame % LOOK_AHEAD;
			needs[slot] = need;
			while (
				this.#queueLength > 0 &&
				needs[queue[(this.#queueStart + this.#queueLength - 1) % LOOK_AHEAD]] >= need
			) {
				this.#queueLength--;
			}
			queue[(this.#queueStart + this.#queueLength) % LOOK_AHEAD] = slot;
			this.#queueLength++;
			// The frame that has just left the window had this slot.
			if (this.#queueLength > 1 && queue[this.#queueStart] === slot) {
				this.#queueStart = (this.#queueStart + 1) % LOOK_AHEAD;
				this.#queueLength--;
			}
			const lowest = needs[queue[this.#queueStart]];

			this.#risen = Math.min(lowest, this.#risen + (1 - this.#risen) * this.#release);
			this.#sum += this.#risen - recent[slot];
			recent[slot] = this.#risen;
			// The mean of gains that are all low enough for the frame coming out;
			// the sum is taken anew now and then, so rounding cannot add up.
			if (slot === 0) {
				let sum = 0;
				for (let k = 0; k < LOOK_AHEAD; k++) sum += recent[k];
				this.#sum = sum;
			}
			const gain = Math.min(1, this.#sum / LOOK_AHEAD);

			const at = this.#heldAt;
			buffer[offset + 2 * i] = held[at] * gain;
			buffer[offset + 2 * i + 1] = held[at + 1] * gain;
			held[at] = left;
			held[at + 1] = right;
			this.#heldAt = at + 2 === held.length ? 0 : at + 2;
			this.#frame++;
		}
	}
}
