// What a fretting hand does to a sounding note beyond bending it (moves.ts),
// in alphaTab's synthesizer: a slide takes the note up from the recording of
// the fret it goes to and loses some of its sound, and a vibrato shakes in
// seconds whatever the playback speed. hook.ts hands it the controllers and
// has it stand around each voice while that is rendered.

import { ALL_KEYS, readFade, readGrip, readShake, Shaking, type Shake } from '../moves';

export interface StringRegion {
	samples: Float32Array;
	offset: number;
	end: number;
	loopMode: number;
	loopStart: number;
	loopEnd: number;
	sampleRate: number;
	loKey: number;
	hiKey: number;
	loVel: number;
	hiVel: number;
	pitchKeyCenter: number;
}

export interface StringVoice {
	playingPreset: number;
	playingKey: number;
	playingChannel: number;
	playIndex: number;
	region: StringRegion | null;
	sourceSamplePosition: number;
	loopStart: number;
	loopEnd: number;
	noteGainDb: number;
	pitchInputTimecents: number;
	pitchOutputFactor: number;
	updatePitchRatio: (channel: unknown, sampleRate: number) => void;
}

export interface StringSynth {
	outSampleRate: number;
	presets: { regions: StringRegion[] | null }[] | null;
	_voices: StringVoice[];
	_channels: { channelList: unknown[] } | null;
	_transpositionPitches: Map<number, number>;
	_liveTranspositionPitches: Map<number, number>;
}

/** Seconds over which one recording gives way to another. */
const CROSS = 0.009;
/** Seconds of each recording their levels are told from. */
const HEARD = 0.02;
/** Seconds a voice takes to change how loud it is, and to come back from a vibrato, at most. */
const EASE = 0.012;
/** The build keeps this much of a sample before its attack. */
const LEAD = 0.004;

/** The recording a voice has left, until the new one has taken over. */
interface Leaving {
	samples: Float32Array;
	at: number;
	step: number;
	gain: number;
	frame: number;
}

class Moved {
	readonly playIndex: number;
	/** Frames since it was struck. */
	age = 0;
	wanted = 0;
	lost = 0;
	shaking: Shaking | null = null;
	cents = 0;
	leaving: Leaving | null = null;
	constructor(playIndex: number) {
		this.playIndex = playIndex;
	}
}

const power = (samples: Float32Array, from: number, frames: number) => {
	const start = Math.max(0, Math.floor(from));
	const end = Math.min(samples.length, start + frames);
	let sum = 0;
	for (let i = start; i < end; i++) sum += samples[i] * samples[i];
	return sum / Math.max(1, end - start);
};

/** One synthesizer's moved strings. */
export class Strings {
	readonly #voices = new WeakMap<StringVoice, Moved>();
	#scratch = new Float32Array(0);

	#of(voice: StringVoice): Moved {
		let moved = this.#voices.get(voice);
		if (!moved || moved.playIndex !== voice.playIndex) {
			moved = new Moved(voice.playIndex);
			this.#voices.set(voice, moved);
		}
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
		const { key, decibels } = readFade(value);
		for (const voice of this.#playing(synth, channel, key)) this.#of(voice).wanted = decibels;
	}

	shake(synth: StringSynth, channel: number, value: number): void {
		const shake: Shake = readShake(value);
		for (const voice of this.#playing(synth, channel, shake.key))
			this.#of(voice).shaking = shake.hertz > 0 ? new Shaking(shake) : null;
	}

	/** How many decibels of its sound a voice has lost to slides. */
	lost(voice: StringVoice): number {
		const moved = this.#voices.get(voice);
		return moved?.playIndex === voice.playIndex ? moved.wanted : 0;
	}

	/** Takes a note up from another key's recording, as loud as it is. */
	grip(synth: StringSynth, channel: number, value: number): void {
		const { key, from, age } = readGrip(value);
		const wanted = from + this.#shift(synth, channel);
		for (const voice of this.#playing(synth, channel, key)) {
			const old = voice.region!;
			const region = synth.presets?.[voice.playingPreset]?.regions?.find(
				(other) =>
					other.loKey <= wanted &&
					other.hiKey >= wanted &&
					other.loVel === old.loVel &&
					other.hiVel === old.hiVel
			);
			if (!region) continue;
			const moved = this.#of(voice);
			const step = 2 ** (voice.pitchInputTimecents / 1200) * voice.pitchOutputFactor;
			const seconds = age ?? moved.age / synth.outSampleRate;
			const at = Math.min(
				region.offset + Math.round((LEAD + seconds) * region.sampleRate),
				region.offset + ((region.end - region.offset) >> 1)
			);
			const was = power(old.samples, voice.sourceSamplePosition, HEARD * old.sampleRate);
			const is = power(region.samples, at, HEARD * region.sampleRate);
			const level = Math.max(-24, Math.min(12, 10 * Math.log10((was + 1e-12) / (is + 1e-12))));
			moved.leaving = {
				samples: old.samples,
				at: voice.sourceSamplePosition,
				step,
				gain: 10 ** (-level / 20),
				frame: 0
			};
			voice.region = region;
			voice.sourceSamplePosition = at;
			const loops = region.loopMode !== 0 && region.loopStart < region.loopEnd;
			voice.loopStart = loops ? region.loopStart : 0;
			voice.loopEnd = loops ? region.loopEnd : 0;
			voice.noteGainDb += level;
			voice.updatePitchRatio(synth._channels!.channelList[channel], synth.outSampleRate);
		}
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
		render: (out: Float32Array) => void
	): void {
		const moved = this.#voices.get(voice);
		if (!moved || moved.playIndex !== voice.playIndex) {
			// Its age is counted from its first block.
			this.#of(voice).age = frames;
			render(out);
			return;
		}
		const seconds = frames / synth.outSampleRate;
		moved.age += frames;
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
		if (moved.leaving) this.#cross(synth, moved, voice, out, frames, render);
		else render(out);
		voice.noteGainDb = noteGainDb;
		voice.pitchInputTimecents = pitchInputTimecents;
	}

	/** A block in which one recording gives way to the next: the old one's sound is played in the new one's place, at its gain. */
	#cross(
		synth: StringSynth,
		moved: Moved,
		voice: StringVoice,
		out: Float32Array,
		frames: number,
		render: (out: Float32Array) => void
	): void {
		const leaving = moved.leaving!;
		if (this.#scratch.length < 2 * frames) this.#scratch = new Float32Array(2 * frames);
		const scratch = this.#scratch.fill(0, 0, 2 * frames);
		const over = CROSS * synth.outSampleRate;
		render(scratch);
		const ended = voice.playingPreset === -1;
		const share = (i: number) => Math.min(1, (leaving.frame + i) / over);
		for (let i = 0; i < frames; i++) {
			out[2 * i] += scratch[2 * i] * Math.sin((share(i) * Math.PI) / 2);
			out[2 * i + 1] += scratch[2 * i + 1] * Math.sin((share(i) * Math.PI) / 2);
		}
		if (!ended) {
			const gainNow = envelopeGain(voice) * leaving.gain;
			const { samples } = leaving;
			const db = voice.noteGainDb > -100 ? 10 ** (voice.noteGainDb / 20) : 0;
			const { panFactorLeft, panFactorRight, mixVolume } = voice as unknown as Panned;
			for (let i = 0; i < frames; i++) {
				const at = Math.floor(leaving.at);
				if (at + 1 >= samples.length) break;
				const part = leaving.at - at;
				const value =
					(samples[at] * (1 - part) + samples[at + 1] * part) *
					db *
					gainNow *
					mixVolume *
					Math.cos((share(i) * Math.PI) / 2);
				out[2 * i] += value * panFactorLeft;
				out[2 * i + 1] += value * panFactorRight;
				leaving.at += leaving.step;
			}
		}
		leaving.frame += frames;
		if (leaving.frame >= over || ended) moved.leaving = null;
	}
}

interface Panned {
	panFactorLeft: number;
	panFactorRight: number;
	mixVolume: number;
}
const envelopeGain = (voice: StringVoice) =>
	(voice as unknown as { ampEnv: { level: number } }).ampEnv.level;
