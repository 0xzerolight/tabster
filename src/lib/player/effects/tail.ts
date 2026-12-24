// What a song still sounds like once its last bar is over: the room and the
// hall dying away. alphaTab ends the song with its last tick and has nothing
// more to play; the player (hook.ts `patchPlayer`) and the downloads
// (synth-export.ts) both go on with this, so that they end alike.

/** Seconds that follow the song's end: the room dying away, */
const TAIL = 1;
/** and as many more at most, for as long as the hall is still heard: louder than this, as a gain. */
const HALL_TAIL = 3;
const HEARD = 10 ** (-70 / 20);
/** Frames alphaTab's synthesizer makes at a time. */
export const BLOCK = 64;

/** One of alphaTab's synthesizers, as far as this needs it. */
export interface Synthesizer {
	synthesize(buffer: Float32Array, offset: number, frames: number): unknown;
}

/** The end of one play of a song. */
export class Tail {
	/** The blocks left of either. */
	#tail: number;
	#more: number;
	#heard = true;

	constructor(sampleRate: number) {
		this.#tail = Math.ceil((TAIL * sampleRate) / BLOCK);
		this.#more = Math.ceil((HALL_TAIL * sampleRate) / BLOCK);
	}

	/** Whether nothing is heard any more. */
	get over(): boolean {
		return this.#tail === 0 && (this.#more === 0 || !this.#heard);
	}

	/** What the effects of a synthesizer without voices hold, in interleaved stereo: `asked` blocks at most. */
	render(synthesizer: Synthesizer, asked: number): Float32Array {
		const blocks = Math.max(1, Math.min(this.#tail > 0 ? this.#tail : this.#more, asked));
		if (this.#tail > 0) this.#tail -= blocks;
		else this.#more -= blocks;
		const samples = new Float32Array(blocks * BLOCK * 2);
		for (let at = 0; at < samples.length; at += BLOCK * 2) {
			synthesizer.synthesize(samples, at, BLOCK);
		}
		this.#heard = samples.some((sample) => Math.abs(sample) > HEARD);
		return samples;
	}
}
