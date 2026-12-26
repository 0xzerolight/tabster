// A hammer-on, a pull-off or a tap, inside the synthesizer: the string does
// not start anew, it goes on sounding at another length. Measured on a
// guitarist's (scripts/sounds/reference.ts): the old pitch gives way to the
// new one within a millisecond, with no gap and no jump of the wave; a
// hammered note comes in at about the string's level and brightness of that
// moment, a pulled one softer but with its top end plucked anew.
//
// So the new note's sample starts where the string's sound has got to: as far
// into itself as the string has rung, at the moment of its wave that joins
// the old note's best, at the old note's level, and the old note is out of
// the way in a few milliseconds.

/** The note's own sample, as far as this reads it. */
export interface SlurRegion {
	samples: Float32Array;
	offset: number;
	end: number;
	sampleRate: number;
}

/** A sounding voice: where it is in its sample, its pitch, its level. */
export interface SlurVoice {
	region: SlurRegion | null;
	sourceSamplePosition: number;
	/** Its pitch, bends and all, in hundredths of a MIDI key. */
	pitchInputTimecents: number;
	/** Frames of its sample it plays in a frame, for each 2^(cents/1200) of its pitch. */
	pitchOutputFactor: number;
	noteGainDb: number;
	ampEnv: { level: number };
}

/** The settings of one kind of slur. */
export interface SlurKind {
	/** Decibels the new note stands above the string just before it. */
	level: number;
	/**
	 * Decibels its top end, which the finger strikes or plucks anew, is under a
	 * picked note's: on a low string (key 45), how much it changes for each key
	 * above, and the least and the most of it.
	 */
	highs: { low: number; perKey: number; least: number; most: number };
	/** The least and the most it stands beside a picked note, in decibels. */
	least: number;
	most: number;
	/** Beside a picked note, for a string that was still. */
	still: number;
	/** Seconds into its sample its fresh top end starts: a hammer strikes as a pick does, a finger pulls off without its click. */
	attack: number;
}

export const SLURS: Record<'hammer' | 'pull' | 'tap', SlurKind> = {
	hammer: {
		level: -1.3,
		highs: { low: -6, perKey: -0.3, least: -12, most: -6 },
		least: -9,
		most: -1.5,
		still: -5,
		attack: 0.004
	},
	pull: {
		level: -3.3,
		highs: { low: -4.5, perKey: 0, least: -4.5, most: -4.5 },
		least: -10,
		most: -3,
		still: -6,
		attack: 0.014
	},
	tap: {
		level: 0,
		highs: { low: -5, perKey: -0.2, least: -10, most: -5 },
		least: -6,
		most: -1.5,
		still: -4,
		attack: 0.004
	}
};

/** Decibels a key's fresh top end is beside a picked note's. */
export const highsOf = ({ highs }: SlurKind, key: number): number =>
	Math.max(highs.least, Math.min(highs.most, highs.low + (key - 45) * highs.perKey));

/** Seconds of the pick at a sample's start no slurred note plays. */
export const PICK = 0.025;
/** Seconds the level of a sample is read over. */
const WINDOW = 0.025;
/** Seconds the old note takes to give way. */
export const JOIN = 0.0025;

const db = (power: number) => 10 * Math.log10(power + 1e-14);

/** The mean power of a sample over `WINDOW` from a frame on, in decibels. */
export function levelAt(region: SlurRegion, from: number): number {
	const start = Math.max(0, Math.round(from));
	const end = Math.min(
		region.end,
		region.samples.length,
		start + Math.round(WINDOW * region.sampleRate)
	);
	let sum = 0;
	for (let i = start; i < end; i++) sum += region.samples[i] ** 2;
	return db(sum / Math.max(1, end - start));
}

/** A voice's period in frames of its sample. */
function periodOf(voice: SlurVoice, sampleRate: number): number {
	const hertz = 440 * 2 ** ((voice.pitchInputTimecents / 100 - 69) / 12);
	const ratio = 2 ** (voice.pitchInputTimecents / 1200) * voice.pitchOutputFactor;
	return (sampleRate / hertz) * ratio;
}

const POINTS = 96;
/** One period of a voice's wave from a frame on, in POINTS points. */
function wave(voice: SlurVoice, from: number, period: number, count: number): Float32Array {
	const { samples } = voice.region!;
	const out = new Float32Array(count);
	for (let i = 0; i < count; i++) {
		const at = from + (i * period) / POINTS;
		const whole = Math.floor(at);
		const a = samples[whole] ?? 0;
		out[i] = a + (at - whole) * ((samples[whole + 1] ?? 0) - a);
	}
	return out;
}

/** The frame within a period of `from` where a new voice's wave goes on from the old one's best. */
export function joinAt(old: SlurVoice, fresh: SlurVoice, from: number, sampleRate: number): number {
	const period = periodOf(fresh, sampleRate);
	const before = wave(old, old.sourceSamplePosition, periodOf(old, sampleRate), POINTS);
	const after = wave(fresh, from, period, 2 * POINTS);
	let best = -Infinity;
	let at = 0;
	for (let shift = 0; shift < POINTS; shift++) {
		let both = 0;
		let power = 0;
		for (let i = 0; i < POINTS; i++) {
			both += before[i] * after[i + shift];
			power += after[i + shift] ** 2;
		}
		const match = both / Math.sqrt(power + 1e-12);
		if (match > best) {
			best = match;
			at = shift;
		}
	}
	return from + (at * period) / POINTS;
}

/** What a slurred voice's render needs of it. */
export interface Playing extends SlurVoice {
	panFactorLeft: number;
	panFactorRight: number;
	mixVolume: number;
}

/** A second-order high-pass (Butterworth). */
class HighPass {
	readonly #b0: number;
	readonly #a1: number;
	readonly #a2: number;
	#z1 = 0;
	#z2 = 0;
	constructor(hertz: number, sampleRate: number) {
		const k = Math.tan((Math.PI * hertz) / sampleRate);
		const norm = 1 / (1 + Math.SQRT2 * k + k * k);
		this.#b0 = norm;
		this.#a1 = 2 * (k * k - 1) * norm;
		this.#a2 = (1 - Math.SQRT2 * k + k * k) * norm;
	}
	run(x: number): number {
		const y = x * this.#b0 + this.#z1;
		this.#z1 = -2 * this.#b0 * x + this.#z2 - this.#a1 * y;
		this.#z2 = this.#b0 * x - this.#a2 * y;
		return y;
	}
}

/** The top end of a note's own sample from its start, played with the note from further into it. */
export interface Fresh {
	/** Where it starts, in frames of the sample. */
	from: number;
	/** Its gain beside the note's own. */
	gain: number;
	/** What is under this many hertz is left out. */
	hertz: number;
}

/** What a slurred voice's render goes through: its way in or out, and its fresh top end. */
export class Join {
	readonly leaving: boolean;
	readonly #frames: number;
	readonly #fresh: Fresh | null;
	readonly #high: HighPass | null;
	#at = 0;
	#place: number;

	constructor(leaving: boolean, sampleRate: number, fresh: Fresh | null = null) {
		this.leaving = leaving;
		this.#frames = Math.round(JOIN * sampleRate);
		this.#fresh = fresh;
		this.#high = fresh && new HighPass(fresh.hertz, sampleRate);
		this.#place = fresh?.from ?? 0;
	}

	/** Whether the voice has gone. */
	get over(): boolean {
		return this.leaving && this.#at >= this.#frames;
	}

	/** Adds a block of the voice, in stereo, to `out`. */
	run(
		voice: Playing,
		block: Float32Array,
		out: Float32Array,
		offset: number,
		frames: number,
		muted: boolean
	): void {
		const region = voice.region;
		const fresh = this.#fresh;
		const high = this.#high;
		const gain =
			fresh && !muted
				? fresh.gain * 10 ** (voice.noteGainDb / 20) * voice.ampEnv.level * voice.mixVolume
				: 0;
		const step = 2 ** (voice.pitchInputTimecents / 1200) * voice.pitchOutputFactor;
		for (let i = 0; i < frames; i++) {
			const share = Math.min(1, (this.#at + 0.5) / this.#frames);
			this.#at++;
			let left = block[2 * i];
			let right = block[2 * i + 1];
			if (high && region && this.#place < region.end - 1) {
				const whole = Math.floor(this.#place);
				const a = region.samples[whole];
				const value = high.run(a + (this.#place - whole) * (region.samples[whole + 1] - a)) * gain;
				left += value * voice.panFactorLeft;
				right += value * voice.panFactorRight;
				this.#place += step;
			}
			const way = this.leaving ? 1 - share : share;
			out[offset + 2 * i] += left * way;
			out[offset + 2 * i + 1] += right * way;
		}
	}
}
