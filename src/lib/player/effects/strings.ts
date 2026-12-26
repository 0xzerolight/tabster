// What a fretting hand does to a sounding note beyond bending it (moves.ts),
// in alphaTab's synthesizer: a slide takes some of its sound and scrapes over
// the frets of a wound string, and a vibrato shakes in seconds whatever the
// playback speed. hook.ts hands it the controllers and has it stand around
// each voice while that is rendered.
//
// A scrape wakes the string's top end for a moment: the attack of the note's
// own sample, its lows left out, is added to it, as loud as the note's own top
// end would be by then had no hand moved it, and some more.

import { ALL_KEYS, readDecibels, readShake, Shaking, type Shake } from '../moves';
import {
	gainOf,
	JOIN,
	stepOf,
	TopEnd,
	type Playing,
	type SlurRegion,
	type SlurVoice,
	type Top
} from './slur';

/** A sample with what tunes it: semitones and cents beside the key it answers. */
interface StringRegion extends SlurRegion {
	transpose: number;
	tune: number;
}

export interface StringVoice extends Playing {
	region: StringRegion | null;
	playingPreset: number;
	playingKey: number;
	playingChannel: number;
	/** Which note-on started it, counted by the synthesizer. */
	playIndex: number;
}

export interface StringSynth {
	outSampleRate: number;
	_voices: StringVoice[];
	_transpositionPitches: Map<number, number>;
	_liveTranspositionPitches: Map<number, number>;
}

/** Seconds a voice takes to change how loud it is, and to come back from a vibrato, at most. */
const EASE = 0.012;
/**
 * What a scrape is heard in: a finger's noise on the winding, not the note. A
 * low string's lows are 60 dB over that, so little of them may slip through.
 */
const SCRAPES: Top = { hertz: 2000, edges: [0.541, 1.307] };
/** Seconds into a sample a scrape starts: past the pick's click, as a finger pulls a string off (slur.ts). */
const SCRAPES_FROM = 0.014;
/** Decibels a second a scrape dies away by, and the seconds after which there is nothing left of it. */
const SCRAPE_FADES = 100;
const SCRAPE = 0.4;

/**
 * A voice at the pitch it was struck at. A sample played eight frets higher
 * has some ten decibels more above `SCRAPES`' edge, and as much lower twenty
 * less: a real finger's noise does not follow the pitch.
 */
const unmoved = (voice: StringVoice): SlurVoice => ({
	...voice,
	pitchInputTimecents: 100 * (voice.playingKey + voice.region!.transpose) + voice.region!.tune
});

/** The scrape of a finger over one fret. */
class Scrape {
	/** Another has begun: it gives way to that one. */
	leaving = false;
	readonly #top: TopEnd;
	readonly #fades: number;
	readonly #eases: number;
	readonly #frames: number;
	#gain: number;
	#share = 0;
	#at = 0;

	constructor(voice: StringVoice, rise: number, sampleRate: number) {
		const { offset, sampleRate: rate } = voice.region!;
		const from = offset + SCRAPES_FROM * rate;
		const now = TopEnd.level(unmoved(voice), voice.sourceSamplePosition, sampleRate, SCRAPES);
		this.#top = new TopEnd(voice, from, sampleRate, SCRAPES);
		this.#gain = 10 ** ((now + rise - TopEnd.level(voice, from, sampleRate, SCRAPES)) / 20);
		this.#fades = 10 ** (-SCRAPE_FADES / 20 / sampleRate);
		this.#eases = 1 / (JOIN * sampleRate);
		this.#frames = SCRAPE * sampleRate;
	}

	get over(): boolean {
		return this.#at >= this.#frames || (this.leaving && this.#share <= 0);
	}

	/** Adds a block of it to its voice's, in stereo. */
	run(voice: StringVoice, out: Float32Array, frames: number): void {
		const gain = gainOf(voice);
		const step = stepOf(voice);
		for (let i = 0; i < frames; i++) {
			this.#share = this.leaving
				? Math.max(0, this.#share - this.#eases)
				: Math.min(1, this.#share + this.#eases);
			const value = this.#top.next(step) * this.#gain * this.#share * gain;
			this.#gain *= this.#fades;
			out[2 * i] += value * voice.panFactorLeft;
			out[2 * i + 1] += value * voice.panFactorRight;
		}
		this.#at += frames;
	}
}

class Moved {
	readonly playIndex: number;
	wanted = 0;
	lost = 0;
	shaking: Shaking | null = null;
	cents = 0;
	scrapes: Scrape[] = [];
	constructor(playIndex: number) {
		this.playIndex = playIndex;
	}
}

/** One synthesizer's moved strings. */
export class Strings {
	readonly #voices = new WeakMap<StringVoice, Moved>();

	/** What has been done to the note a voice plays, if anything. */
	#moved(voice: StringVoice): Moved | null {
		const moved = this.#voices.get(voice);
		return moved?.playIndex === voice.playIndex ? moved : null;
	}

	#of(voice: StringVoice): Moved {
		let moved = this.#moved(voice);
		if (!moved) this.#voices.set(voice, (moved = new Moved(voice.playIndex)));
		return moved;
	}

	/** The voices a channel's note of a key plays: its last note-on's. */
	#playing(synth: StringSynth, channel: number, key: number): StringVoice[] {
		const mine = synth._voices.filter(
			(voice) => voice.playingPreset !== -1 && voice.playingChannel === channel && voice.region
		);
		if (key === ALL_KEYS) return mine;
		const shifted = key + this.#shift(synth, channel);
		const same = mine.filter((voice) => voice.playingKey === shifted);
		const last = Math.max(...same.map((voice) => voice.playIndex));
		return same.filter((voice) => voice.playIndex === last);
	}

	#shift(synth: StringSynth, channel: number): number {
		return (
			(synth._transpositionPitches.get(channel) ?? 0) +
			(synth._liveTranspositionPitches.get(channel) ?? 0)
		);
	}

	fade(synth: StringSynth, channel: number, value: number): void {
		const { key, decibels } = readDecibels(value);
		for (const voice of this.#playing(synth, channel, key)) this.#of(voice).wanted = decibels;
	}

	shake(synth: StringSynth, channel: number, value: number): void {
		const shake: Shake = readShake(value);
		for (const voice of this.#playing(synth, channel, shake.key))
			this.#of(voice).shaking = shake.hertz > 0 ? new Shaking(shake) : null;
	}

	scrape(synth: StringSynth, channel: number, value: number): void {
		const { key, decibels } = readDecibels(value);
		for (const voice of this.#playing(synth, channel, key)) {
			const { scrapes } = this.#of(voice);
			for (const scrape of scrapes) scrape.leaving = true;
			scrapes.push(new Scrape(voice, decibels, synth.outSampleRate));
		}
	}

	/** How many decibels of its sound a voice has lost to slides. */
	lost(voice: StringVoice): number {
		return this.#moved(voice)?.wanted ?? 0;
	}

	/**
	 * Renders a block of a voice as its hand moves it: `render` plays it, in
	 * stereo, into the buffer it is handed.
	 */
	play(
		synth: StringSynth,
		voice: StringVoice,
		out: Float32Array,
		frames: number,
		muted: boolean,
		render: (out: Float32Array) => void
	): void {
		const moved = this.#moved(voice);
		if (!moved) {
			render(out);
			return;
		}
		const seconds = frames / synth.outSampleRate;
		if (moved.wanted !== moved.lost) {
			const near = Math.abs(moved.wanted - moved.lost) < 0.05;
			moved.lost = near
				? moved.wanted
				: moved.lost + (moved.wanted - moved.lost) * Math.min(1, (3 * seconds) / EASE);
		}
		if (moved.shaking) moved.cents = moved.shaking.move(seconds);
		else if (moved.cents !== 0) {
			moved.cents =
				Math.abs(moved.cents) < 1 ? 0 : moved.cents * (1 - Math.min(1, (3 * seconds) / EASE));
		}
		const { noteGainDb, pitchInputTimecents } = voice;
		voice.noteGainDb -= moved.lost;
		voice.pitchInputTimecents += moved.cents;
		render(out);
		if (moved.scrapes.length > 0) {
			if (!muted && voice.playingPreset !== -1)
				for (const scrape of moved.scrapes) scrape.run(voice, out, frames);
			moved.scrapes = moved.scrapes.filter((scrape) => !scrape.over);
		}
		voice.noteGainDb = noteGainDb;
		voice.pitchInputTimecents = pitchInputTimecents;
	}
}
