// A hammer-on (or a tap, which is one) or a pull-off, inside the synthesizer: the string does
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

import type { Slur } from '../banks';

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
	 * Decibels its top end, which the finger strikes or plucks anew, is under
	 * that of a note picked to the level it comes in at: on a low string (key
	 * 45), how much it changes for each key above, and the least of it.
	 */
	highs: { low: number; perKey: number; least: number };
	/** The least it stands beside a picked note, in decibels: from a string that was picked, */
	least: number;
	/** from one it sounded itself, as in a trill, */
	leastInRun: number;
	/** and from one muted by the palm or stopped dead, which it strikes nearly anew. */
	leastMuted: number;
	/** The most it stands beside a picked note. */
	most: number;
	/** Beside a picked note, for a string that was still. */
	still: number;
	/** Seconds into its sample its fresh top end starts: a hammer strikes as a pick does, a finger pulls off without its click. */
	attack: number;
}

export const SLURS: Record<Slur, SlurKind> = {
	hammer: {
		level: -1.3,
		highs: { low: -6, perKey: -0.3, least: -12 },
		least: -18,
		leastInRun: -12,
		leastMuted: -9,
		most: -1.5,
		still: -5,
		attack: 0.004
	},
	pull: {
		level: -3.3,
		highs: { low: -5, perKey: 0, least: -5 },
		least: -20,
		leastInRun: -14,
		leastMuted: -10,
		most: -3,
		still: -6,
		attack: 0.014
	}
};

/** Decibels a key's fresh top end is beside that of a note picked as loud. */
export const highsOf = ({ highs }: SlurKind, key: number): number =>
	Math.max(highs.least, highs.low + Math.max(0, key - 45) * highs.perKey);

/** Decibels a slurred note's fresh top end is above its string's just before, at most. */
export const RISES = 6;

/**
 * The most a note rises above the string it is slurred on, in decibels: one
 * that was picked, and one in a run. A string that has nearly died away is not
 * struck out of its line. In a guitarist's trills one hammer-on in four on a
 * string 25 to 35 dB under its pick comes in 3 to 4 dB above it or more, and
 * one pull-off in four 6 to 10;
 */
const LOUDER = { picked: 4, inRun: 6 } as const;
/** on a string fainter than that they come in at about this beside the pick. */
const FAINT = -27;

/**
 * The least a slurred note stands beside a picked one, in decibels, on a
 * string that stands at `now` beside it.
 */
export const leastOn = ({ least, leastInRun }: SlurKind, now: number, inRun: boolean): number =>
	Math.max(
		FAINT,
		inRun ? Math.min(leastInRun, now + LOUDER.inRun) : Math.min(least, now + LOUDER.picked)
	);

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

/** How far under its level past the pick a sample may have sunk where a slurred note starts, in decibels. */
const SUNK = 12;

/**
 * The latest frame of a sample, `from` at most, at which it still sounds: a
 * short one (a muted guitar's) has died away where a string goes on, and its
 * tail turned up to the string's level is no note.
 */
export function soundingAt(region: SlurRegion, from: number): number {
	const pick = PICK * region.sampleRate;
	const least = levelAt(region, pick) - SUNK;
	let at = from;
	while (at > pick && levelAt(region, at) < least) at -= (WINDOW / 2) * region.sampleRate;
	return Math.max(pick, at);
}

/** Frames of its sample a voice plays in a frame. */
export const stepOf = (voice: SlurVoice) =>
	2 ** (voice.pitchInputTimecents / 1200) * voice.pitchOutputFactor;

/** A voice's period in frames of its sample. */
function periodOf(voice: SlurVoice, sampleRate: number): number {
	const hertz = 440 * 2 ** ((voice.pitchInputTimecents / 100 - 69) / 12);
	return (sampleRate / hertz) * stepOf(voice);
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

/** The gain a voice plays its sample at, before its place between the speakers. */
export const gainOf = (voice: Playing) =>
	10 ** (voice.noteGainDb / 20) * voice.ampEnv.level * voice.mixVolume;

/** A second-order high-pass; `q` says how it bends at its edge. */
class HighPass {
	readonly #b0: number;
	readonly #a1: number;
	readonly #a2: number;
	#z1 = 0;
	#z2 = 0;
	constructor(hertz: number, q: number, sampleRate: number) {
		const k = Math.tan((Math.PI * hertz) / sampleRate);
		const norm = 1 / (1 + k / q + k * k);
		this.#b0 = norm;
		this.#a1 = 2 * (k * k - 1) * norm;
		this.#a2 = (1 - k / q + k * k) * norm;
	}
	run(x: number): number {
		const y = x * this.#b0 + this.#z1;
		this.#z1 = -2 * this.#b0 * x + this.#z2 - this.#a1 * y;
		this.#z2 = this.#b0 * x - this.#a2 * y;
		return y;
	}
}

/** What counts as a sound's top end: what is above `hertz`, let through by a high-pass of each of these `edges` (Butterworth: one of 0.707 is of the second order). */
export interface Top {
	hertz: number;
	edges: readonly number[];
}

/** The top end of a slurred note: from its fifth overtone or so. */
const topOf = (voice: SlurVoice): Top => ({
	hertz: Math.max(
		600,
		Math.min(2500, 5 * 440 * 2 ** ((voice.pitchInputTimecents / 100 - 69) / 12))
	),
	edges: [Math.SQRT1_2]
});

/** The top end of a voice's sample, from a frame of it on, as the voice plays it. */
export class TopEnd {
	readonly #region: SlurRegion;
	readonly #highs: readonly HighPass[];
	#place: number;

	constructor(voice: SlurVoice, from: number, sampleRate: number, { hertz, edges } = topOf(voice)) {
		this.#region = voice.region!;
		this.#highs = edges.map((q) => new HighPass(hertz, q, sampleRate));
		this.#place = from;
	}

	/** Its next frame, for a voice that plays `step` frames of its sample in one. */
	next(step: number): number {
		const { samples, end } = this.#region;
		if (this.#place >= end - 1) return 0;
		const whole = Math.floor(this.#place);
		const a = samples[whole];
		let value = a + (this.#place - whole) * (samples[whole + 1] - a);
		for (const high of this.#highs) value = high.run(value);
		this.#place += step;
		return value;
	}

	/**
	 * The mean power of a voice's top end over `WINDOW` from a frame of its
	 * sample on, in decibels, before the voice's own gain.
	 */
	static level(voice: SlurVoice, from: number, sampleRate: number, part = topOf(voice)): number {
		const step = stepOf(voice);
		// The filter needs a moment to settle: a start is not a click of the note's.
		const settling = Math.min(Math.round(from / step), Math.round(0.005 * sampleRate));
		const top = new TopEnd(voice, from - settling * step, sampleRate, part);
		for (let i = 0; i < settling; i++) top.next(step);
		const frames = Math.round(WINDOW * sampleRate);
		let sum = 0;
		for (let i = 0; i < frames; i++) sum += top.next(step) ** 2;
		return db(sum / frames);
	}
}

/** What a slurred voice's render goes through: its way in or out, and its fresh top end, at its gain beside the note's own. */
export class Join {
	readonly leaving: boolean;
	readonly #frames: number;
	readonly #fresh: { top: TopEnd; gain: number } | null;
	#at = 0;

	constructor(
		leaving: boolean,
		sampleRate: number,
		fresh: { top: TopEnd; gain: number } | null = null
	) {
		this.leaving = leaving;
		this.#frames = Math.round(JOIN * sampleRate);
		this.#fresh = fresh;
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
		const fresh = this.#fresh;
		const gain = fresh && !muted ? fresh.gain * gainOf(voice) : 0;
		const step = stepOf(voice);
		for (let i = 0; i < frames; i++) {
			const share = Math.min(1, (this.#at + 0.5) / this.#frames);
			this.#at++;
			let left = block[2 * i];
			let right = block[2 * i + 1];
			if (fresh) {
				const value = fresh.top.next(step) * gain;
				left += value * voice.panFactorLeft;
				right += value * voice.panFactorRight;
			}
			const way = this.leaving ? 1 - share : share;
			out[offset + 2 * i] += left * way;
			out[offset + 2 * i + 1] += right * way;
		}
	}
}
