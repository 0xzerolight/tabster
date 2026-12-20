// The spaces of the synthesizer's mix. alphaTab's synthesizer has no effects,
// and samples recorded close and dry sound like a line-out without one: a
// small room is the air a listener expects around a guitar, a bass and a kit;
// a hall is where strings, a choir and a church organ are heard.
//
// A feedback delay network: eight delay lines whose outputs are mixed through
// a Hadamard matrix and fed back, darker each time round, after a pre-delay
// and four all-pass filters that smear the first echoes. What is sent in is
// summed to mono; the answer is stereo.
//
// Pure arithmetic on typed arrays: the same in the player's worker, the export
// worker and Node.

/** A space a sound is sent to. */
export interface Space {
	/** Seconds the tail takes to fall by 60 dB. */
	decay: number;
	/** Seconds before the space answers. */
	preDelay: number;
	/** How many times as long as the room's its delay lines are: how far apart its walls. */
	size: number;
	/** What is sent in is kept between these, in hertz: no boom, no hiss. */
	lowCut: number;
	highCut: number;
	/** The tail loses what is above this, in hertz, each time round. */
	damping: number;
	/** Brings noise sent in at full level back out at the same loudness. */
	level: number;
}

/** A room a few metres across. */
export const ROOM: Space = {
	decay: 0.6,
	preDelay: 0.015,
	size: 1,
	lowCut: 150,
	highCut: 7000,
	damping: 5000,
	level: 0.47
};

/** A concert hall: its far wall answers later, and it rings for two seconds. */
export const HALL: Space = {
	decay: 2,
	preDelay: 0.03,
	size: 2.3,
	lowCut: 120,
	highCut: 6000,
	damping: 3500,
	level: 0.49
};

/** The all-pass filters: seconds of delay and feedback (Dattorro's input diffusers). */
const DIFFUSERS: readonly (readonly [number, number])[] = [
	[0.00477, 0.75],
	[0.00359, 0.75],
	[0.01273, 0.625],
	[0.0093, 0.625]
];
/** The room's delay lines, in seconds. */
const LINES = [0.0193, 0.0239, 0.0291, 0.0317, 0.0371, 0.0419, 0.0437, 0.0479] as const;

/** Which lines each side hears with their sign turned, so the two sides differ. */
const LEFT = [1, -1, 1, -1, 1, -1, 1, -1] as const;
const RIGHT = [1, 1, -1, -1, 1, 1, -1, -1] as const;

/** A one-pole filter's coefficient for a corner in hertz. */
const pole = (hertz: number, sampleRate: number) =>
	1 - Math.exp((-2 * Math.PI * hertz) / sampleRate);

export class Reverb {
	readonly #pre: Float32Array;
	readonly #diffusers: { buffer: Float32Array; gain: number }[];
	readonly #lines: Float32Array[];
	readonly #gains: number[];
	readonly #lowCut: number;
	readonly #highCut: number;
	readonly #damping: number;
	/** Positions in the pre-delay, each diffuser and each line. */
	readonly #at: Int32Array;
	/** Filter memories: low cut, high cut, then one per line. Float32, so a dying tail ends at zero. */
	readonly #memory = new Float32Array(2 + LINES.length);
	readonly #mixed = new Float64Array(LINES.length);
	/** Frames of silence sent in a row; past the tail, there is nothing to work out. */
	#quiet = Infinity;
	readonly #tail: number;
	readonly #level: number;

	constructor(sampleRate: number, space: Space = ROOM) {
		const frames = (seconds: number) => Math.max(1, Math.round(seconds * sampleRate));
		this.#pre = new Float32Array(frames(space.preDelay));
		this.#diffusers = DIFFUSERS.map(([seconds, gain]) => ({
			buffer: new Float32Array(frames(seconds)),
			gain
		}));
		// Odd lengths share fewer factors, so the lines' echoes do not pile up.
		this.#lines = LINES.map((seconds) => new Float32Array(frames(seconds * space.size) | 1));
		this.#gains = this.#lines.map((line) => 10 ** ((-3 * line.length) / sampleRate / space.decay));
		this.#lowCut = pole(space.lowCut, sampleRate);
		this.#highCut = pole(space.highCut, sampleRate);
		this.#damping = pole(space.damping, sampleRate);
		this.#at = new Int32Array(1 + DIFFUSERS.length + LINES.length);
		this.#tail = Math.round(3 * space.decay * sampleRate);
		this.#level = space.level;
	}

	/** Forgets everything still ringing. */
	clear(): void {
		this.#pre.fill(0);
		for (const diffuser of this.#diffusers) diffuser.buffer.fill(0);
		for (const line of this.#lines) line.fill(0);
		this.#memory.fill(0);
		this.#quiet = Infinity;
	}

	/**
	 * Adds the room's answer to what is sent in (`frames` of interleaved stereo
	 * from the start of `send`) to `out`, interleaved stereo from `offset`.
	 */
	process(send: Float32Array, out: Float32Array, offset: number, frames: number): void {
		let silent = true;
		for (let i = 0; i < 2 * frames; i++) {
			if (send[i] !== 0) {
				silent = false;
				break;
			}
		}
		this.#quiet = silent ? this.#quiet + frames : 0;
		if (this.#quiet > this.#tail) return;

		const pre = this.#pre;
		const diffusers = this.#diffusers;
		const lines = this.#lines;
		const gains = this.#gains;
		const at = this.#at;
		const memory = this.#memory;
		const mixed = this.#mixed;
		const count = lines.length;
		const first = 1 + diffusers.length;
		const scale = 1 / Math.sqrt(count);
		const level = this.#level;
		for (let frame = 0; frame < frames; frame++) {
			let x = (send[2 * frame] + send[2 * frame + 1]) / 2;
			memory[0] += this.#lowCut * (x - memory[0]);
			x -= memory[0];
			memory[1] += this.#highCut * (x - memory[1]);
			x = memory[1];

			const delayed = pre[at[0]];
			pre[at[0]] = x;
			if (++at[0] === pre.length) at[0] = 0;
			x = delayed;

			for (let d = 0; d < diffusers.length; d++) {
				const { buffer, gain } = diffusers[d];
				const position = at[1 + d];
				const y = buffer[position] - gain * x;
				buffer[position] = x + gain * y;
				if (position + 1 === buffer.length) at[1 + d] = 0;
				else at[1 + d] = position + 1;
				x = y;
			}

			let left = 0;
			let right = 0;
			for (let i = 0; i < count; i++) {
				const heard = lines[i][at[first + i]];
				left += LEFT[i] * heard;
				right += RIGHT[i] * heard;
				memory[2 + i] += this.#damping * (heard - memory[2 + i]);
				mixed[i] = memory[2 + i] * gains[i];
			}
			// The Hadamard matrix, as three rounds of sums and differences.
			for (let span = 1; span < count; span *= 2) {
				for (let i = 0; i < count; i += 2 * span) {
					for (let j = i; j < i + span; j++) {
						const a = mixed[j];
						const b = mixed[j + span];
						mixed[j] = a + b;
						mixed[j + span] = a - b;
					}
				}
			}
			for (let i = 0; i < count; i++) {
				const line = lines[i];
				const position = at[first + i];
				line[position] = x + mixed[i] * scale;
				at[first + i] = position + 1 === line.length ? 0 : position + 1;
			}
			out[offset + 2 * frame] += left * level;
			out[offset + 2 * frame + 1] += right * level;
		}
	}
}
