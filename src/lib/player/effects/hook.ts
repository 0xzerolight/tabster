// Tabster's effects, inside alphaTab's synthesizer. alphaTab adds every voice
// straight into one buffer and has no effects; this gathers each track's
// voices on a bus of its own first, so a track can go through its own chain
// (voicings.ts: a chorus, an organ's rotating speaker), sends the buses to
// one room and one hall (reverb.ts) and limits the sum (limiter.ts). The
// metronome's and the count-in's clicks (clicks.ts) go past all of it.
// It gives each drum track a channel of its own, which alphaTab plays all on
// one: their volumes, mutes, solos and kits are theirs alone (banks.ts).
// It also carries a string's sound on into a note hammered, pulled or tapped
// on it (slur.ts), and moves a sounding string as the fretting hand does
// (strings.ts).
//
// An electric guitar's bus goes through an amp (amp.ts). Its voices play into
// it as the guitar gives them, in mono and at the level of the note alone;
// the track's volume, its place between the speakers and the master volume
// come after the amp, as a mixing desk's would: turning a track down must not
// clean its sound up.
//
// alphaTab has no extension point for this: it wraps methods of its internal
// synthesizer (a TinySoundFont port) and voice classes, found through a
// synthesizer made for the purpose. `installEffects` fails if one is missing,
// and hook*.test.ts play through all of them, so an alphaTab update that
// renames one cannot pass unnoticed.
//
// It runs wherever the synthesizer does: alphaTab's player worker (vite.config.ts
// puts it in that worker's entry), the export worker and Node (synth-export.ts).
// It imports nothing of alphaTab's but types, so it joins whichever copy of
// alphaTab it is handed.

import type * as AlphaTab from '@coderline/alphatab';
import {
	BANKS,
	CONTROLLERS,
	DRUM_CHANNEL,
	DRUM_TRACKS,
	MAX_TAKES,
	SLUR_FROM,
	type Slur
} from '../banks';
import { TRIMS } from '../sound-set';
import { Amp, type AmpSettings } from './amp';
import { Chorus } from './chorus';
import { Limiter } from './limiter';
import { HALL, Reverb } from './reverb';
import { Rotary } from './rotary';
import {
	highsOf,
	Join,
	joinAt,
	leastOn,
	levelAt,
	PICK,
	RISES,
	SLURS,
	soundingAt,
	TopEnd
} from './slur';
import { Strings, type StringSynth } from './strings';
import { Tail } from './tail';
import { voicingOf, type Voicing } from './voicings';

/** The part of alphaTab this needs: its main module or its core one. */
type Core = Pick<typeof AlphaTab, 'synth'>;

interface Preset {
	presetNumber: number;
	bank: number;
	regions: Region[] | null;
}

/** A sample as a preset plays it: where it starts and ends in its frames, its tuning, the keys and velocities it answers, its filter. */
interface Region {
	samples: Float32Array;
	offset: number;
	end: number;
	sampleRate: number;
	transpose: number;
	tune: number;
	attenuation: number;
	loKey: number;
	hiKey: number;
	loVel: number;
	hiVel: number;
	initialFilterFc: number;
	modEnvToFilterFc: number;
	modLfoToFilterFc: number;
}

interface Voice {
	playingPreset: number;
	playingKey: number;
	pitchInputTimecents: number;
	pitchOutputFactor: number;
	ampEnv: { level: number; nextSegment: (segment: number, sampleRate: number) => void };
	playingChannel: number;
	/** Which note-on started it, counted by the synthesizer. */
	playIndex: number;
	region: Region | null;
	/** Where it is in its sample, in the sample's frames. */
	sourceSamplePosition: number;
	lowPass: { active: boolean; setup: (frequency: number) => void };
	noteGainDb: number;
	panFactorLeft: number;
	panFactorRight: number;
	mixVolume: number;
	kill: () => void;
	render: (
		this: Voice,
		synth: Synth,
		out: Float32Array,
		offset: number,
		frames: number,
		muted: boolean
	) => void;
}

/** A channel's volume (in decibels, and the mixer's as a gain) and its place between the speakers (-0.5 to 0.5). */
interface Channel {
	gainDb: number;
	panOffset: number;
	mixVolume: number;
}

/** A MIDI event for the synthesizer: those of a channel say which, those of a program change its program. */
interface MidiEvent {
	track: number;
	channel?: number;
	program?: number;
}

/** alphaTab's TinySoundFont, as far as this reaches into it. */
interface Synth {
	outSampleRate: number;
	globalGainDb: number;
	presets: Preset[] | null;
	/** `activeChannel`: the channel of the note-on being played. */
	_channels: { channelList: Channel[]; activeChannel: number } | null;
	_voices: Voice[];
	_voicePlayIndex: number;
	_metronomeChannel: number;
	_fillWorkingBuffer: (
		this: Synth,
		buffer: Float32Array | null,
		offset: number,
		frames: number
	) => unknown;
	synthesize: (buffer: Float32Array, offset: number, frames: number) => unknown;
	processMidiMessage: (this: Synth, event: MidiEvent) => void;
	channelMidiControl: (this: Synth, channel: number, controller: number, value: number) => void;
	noteOn: (this: Synth, preset: number, key: number, velocity: number) => void;
	loadPresets: (this: Synth, ...args: unknown[]) => void;
	/** A program change: `kit` for the drum channel. */
	channelSetPresetNumber: (this: Synth, channel: number, program: number, kit?: boolean) => boolean;
	/** Going back in the song: every voice ended, every channel as new. */
	resetSoft: (this: Synth) => void;
	/** A block that is not heard: every voice killed. */
	synthesizeSilent: (this: Synth, frames: number) => void;
	/** The channel of the metronome's and the count-in's clicks, and their volume. */
	setupMetronomeChannel: (channel: number, volume: number) => void;
}

/** alphaTab's player (its AlphaSynth), as far as this reaches into it. */
interface Player {
	synthesizer: Synth;
	sequencer: {
		/** Whether it plays the song, not the count-in. */
		isPlayingMain: boolean;
		/** Whether all of it has been made: the output plays the last of it half a second later. */
		isFinished: boolean;
		isLooping: boolean;
		/** The bars to play, when not all. */
		mainPlaybackRange: unknown;
		currentEndTick: number;
		/** Whether it plays the count-in; its own place and end stand in for the song's then. */
		isPlayingCountIn: boolean;
		startCountIn: () => void;
		/** Back to the song. */
		resetCountIn: () => void;
		metronomeChannel: number;
		/** Where the song is, or the count-in while that plays, in milliseconds. */
		currentTime: number;
	};
	output: { addSamples: (samples: Float32Array) => void };
	/** `PLAYING` or paused. */
	state: number;
	/** Where in the song the output is. */
	tickPosition: number;
	countInVolume: number;
	/** Where the output is, in milliseconds. Set, it seeks: what is made but not played yet is dropped. */
	timePosition: number;
	_timePosition: number;
	updateTimePosition: (time: number, isSeek: boolean) => void;
	updatePlaybackSpeed: (this: Player, speed: number) => void;
	/** The samples the output has yet to play. */
	_notPlayedSamples: number;
	/** The output has room for a buffer. */
	onSampleRequest: (this: Player) => void;
	/** The output has played so many frames. */
	_onSamplesPlayed: (this: Player, frames: number) => void;
	/** The output has played some: is the song over? */
	checkForFinish: (this: Player) => void;
	pause: (this: Player) => void;
	/** Stopped, or its song over: it goes back to the start. */
	stop: (this: Player) => void;
}

/** alphaTab's `PlayerState.Playing`: this imports nothing of alphaTab's but types. */
const PLAYING = 1;
/** alphaTab's bank for drum kits. */
const PERCUSSION_BANK = 128;
/** What a bus is told apart by, beside its channel: its program, or this for a kit. */
const KIT = 128;
const SOUNDS = 256;

/**
 * The gain into an amp. Its settings are fitted to samples at full level, and
 * alphaTab plays a forte note (velocity 95, the most common) at 95/127 of
 * that: a forte note goes in as the amp was fitted, softer and louder ones
 * below and above it.
 */
const FORTE = 127 / 95;
/** Seconds an amp goes on after its last note: what its filters and its gate still hold. */
const RING = 0.25;
/** Below this many decibels alphaTab plays nothing. */
const SILENT = -100;

/** A track's voices of one sound, gathered before they join the mix. */
class Bus {
	buffer = new Float32Array(0);
	/** Whether a voice played into it in this block. */
	used = false;
	/** With an amp, a chorus or a rotating speaker: the frames it still sounds for without a voice. */
	ringing = 0;
	/** With an amp: whether its track is muted. */
	muted = false;
	/** With an amp: whether it holds nothing, its track not being heard. */
	resting = false;
	readonly channel: number;
	readonly voicing: Voicing;
	readonly amp: Amp | null;
	/** What the bus goes through as it is, in stereo, before it joins the mix. */
	readonly insert: Chorus | Rotary | null;
	/** With an amp: the gain that levels its program beside the others. */
	readonly trim: number;

	constructor(channel: number, voicing: Voicing, sampleRate: number, trim: number) {
		this.channel = channel;
		this.voicing = voicing;
		this.amp = voicing.amp ? new Amp(sampleRate, voicing.amp) : null;
		this.insert = voicing.rotary
			? new Rotary(sampleRate, voicing.rotary)
			: voicing.chorus
				? new Chorus(sampleRate, voicing.chorus)
				: null;
		this.trim = trim;
	}
}

/** One synthesizer's effects. */
export class Effects {
	/** Off: the synthesizer plays as alphaTab's does, for a test to compare with. */
	enabled = true;
	room = true;
	limiter = true;
	/**
	 * Decibels each program with an amp is turned up after it, by program: the
	 * SoundFont's (sound-set.ts), unless another one's are set before a note
	 * plays.
	 */
	trims: Readonly<Record<number, number>> = TRIMS;
	/**
	 * Amps that stand in for the ones of some programs with an amp
	 * (voicings.ts), by program: for trying one out on the sound bench. Set
	 * before a note plays.
	 */
	amps: Readonly<Record<number, AmpSettings>> = {};

	readonly #sampleRate: number;
	readonly #reverb: Reverb;
	readonly #hall: Reverb;
	readonly #limiter: Limiter;
	readonly #buses = new Map<number, Bus>();
	/** Whether anything has gone through them since they were last cleared. */
	#sounded = false;
	/** The channel each channel's track gathers on (CONTROLLERS.bus). */
	readonly #gathers = new Map<number, number>();
	/** How each channel's next note is slurred, and from how much higher a key (CONTROLLERS). */
	readonly #slurs = new Map<number, { kind: Slur; up: number | null }>();
	/** The sound of each of the synthesizer's presets: its program, or KIT. */
	#presets: Preset[] | null = null;
	#sounds: number[] = [];
	/** What the fretting hands do to the notes. */
	readonly strings = new Strings();
	#send = new Float32Array(0);
	#hallSend = new Float32Array(0);
	#mono = new Float64Array(0);

	constructor(sampleRate: number) {
		this.#sampleRate = sampleRate;
		this.#reverb = new Reverb(sampleRate);
		this.#hall = new Reverb(sampleRate, HALL);
		this.#limiter = new Limiter(sampleRate);
	}

	gather(channel: number, on: number): void {
		this.#gathers.set(channel, on);
	}

	/** The channel a channel's track gathers on. */
	trackOf(channel: number): number {
		return this.#gathers.get(channel) ?? channel;
	}

	/** A channel's next note is the fretting hand's. */
	slur(channel: number, kind: Slur, up: number | null): void {
		this.#slurs.set(channel, { kind, up });
	}

	/** How the note a channel now plays is slurred: said once, for that note alone. */
	slurOf(channel: number): { kind: Slur; up: number | null } | undefined {
		const slur = this.#slurs.get(channel);
		this.#slurs.delete(channel);
		return slur;
	}

	/**
	 * Forgets every sound still ringing, and starts every sweep and turning
	 * speaker anew: playback goes on elsewhere, and sounds the same from there
	 * every time. alphaTab seeks in as many silent blocks as there are events on
	 * the way: there is something to forget at the first alone.
	 */
	clear(): void {
		if (!this.#sounded) return;
		this.#sounded = false;
		this.#reverb.clear();
		this.#hall.clear();
		this.#limiter.clear();
		for (const bus of this.#buses.values()) {
			bus.buffer.fill(0);
			bus.used = false;
			bus.ringing = 0;
			bus.amp?.clear();
			bus.insert?.clear();
		}
	}

	/** The bus a voice plays into, sized for a block of `frames`. */
	busOf(synth: Synth, voice: Voice, frames: number): Bus {
		if (this.#presets !== synth.presets) {
			this.#presets = synth.presets;
			this.#sounds = [];
		}
		let sound = this.#sounds[voice.playingPreset];
		if (sound === undefined) {
			const preset = synth.presets?.[voice.playingPreset];
			sound = !preset ? 0 : preset.bank === PERCUSSION_BANK ? KIT : preset.presetNumber;
			this.#sounds[voice.playingPreset] = sound;
		}
		const channel = this.#gathers.get(voice.playingChannel) ?? voice.playingChannel;
		const key = channel * SOUNDS + sound;
		let bus = this.#buses.get(key);
		if (!bus) {
			const voicing = voicingOf(sound, sound === KIT);
			const amp = voicing.amp && this.amps[sound];
			bus = new Bus(
				channel,
				amp ? { ...voicing, amp } : voicing,
				this.#sampleRate,
				10 ** ((this.trims[sound] ?? 0) / 20)
			);
			this.#buses.set(key, bus);
		}
		if (bus.buffer.length < 2 * frames) bus.buffer = new Float32Array(2 * frames);
		bus.used = true;
		return bus;
	}

	/** Adds the buses, the room's answer to them and the limiter to a block alphaTab has filled. */
	mix(synth: Synth, out: Float32Array, offset: number, frames: number): void {
		this.#sounded = true;
		if (this.#send.length < 2 * frames) {
			this.#send = new Float32Array(2 * frames);
			this.#hallSend = new Float32Array(2 * frames);
		}
		const send = this.#send;
		const hallSend = this.#hallSend;
		for (const bus of this.#buses.values()) {
			if (bus.amp) {
				this.#amplify(synth, bus, bus.amp, out, offset, frames);
				continue;
			}
			if (bus.insert) {
				// It still holds some of the sound when the last voice has ended.
				if (bus.used) bus.ringing = bus.insert.tail;
				else if (bus.ringing <= 0) continue;
				else bus.ringing -= frames;
				if (bus.buffer.length < 2 * frames) bus.buffer = new Float32Array(2 * frames);
				bus.insert.run(bus.buffer, frames);
			} else if (!bus.used) continue;
			bus.used = false;
			const buffer = bus.buffer;
			const level = bus.voicing.send;
			const hall = bus.voicing.hall ?? 0;
			for (let i = 0; i < 2 * frames; i++) {
				const value = buffer[i];
				out[offset + i] += value;
				send[i] += value * level;
				hallSend[i] += value * hall;
				buffer[i] = 0;
			}
		}
		if (this.room) {
			this.#reverb.process(send, out, offset, frames);
			this.#hall.process(hallSend, out, offset, frames);
		}
		send.fill(0, 0, 2 * frames);
		hallSend.fill(0, 0, 2 * frames);
		if (this.limiter) this.#limiter.process(out, offset, frames);
	}

	/** A bus through its amp, then at its track's volume and place into the mix. */
	#amplify(
		synth: Synth,
		bus: Bus,
		amp: Amp,
		out: Float32Array,
		offset: number,
		frames: number
	): void {
		if (bus.used) bus.ringing = Math.round(RING * this.#sampleRate);
		else if (bus.ringing <= 0) return;
		else bus.ringing -= frames;
		bus.used = false;
		if (bus.buffer.length < 2 * frames) bus.buffer = new Float32Array(2 * frames);
		const buffer = bus.buffer;
		const channel = synth._channels?.channelList[bus.channel];
		const decibels = synth.globalGainDb + (channel?.gainDb ?? 0);
		const gain =
			bus.muted || decibels <= SILENT
				? 0
				: 10 ** (decibels / 20) * (channel?.mixVolume ?? 1) * bus.trim;
		if (gain === 0) {
			// Nobody hears it: the amp, by far the most work there is, rests until somebody does.
			buffer.fill(0, 0, 2 * frames);
			bus.ringing = 0;
			if (!bus.resting) amp.clear();
			bus.resting = true;
			return;
		}
		bus.resting = false;
		if (this.#mono.length < frames) this.#mono = new Float64Array(frames);
		const mono = this.#mono;
		// Its voices played into the left half alone.
		for (let i = 0; i < frames; i++) {
			mono[i] = buffer[2 * i] * FORTE;
			buffer[2 * i] = 0;
		}
		amp.run(mono, frames);

		const pan = Math.max(-0.5, Math.min(0.5, channel?.panOffset ?? 0));
		const left = gain * Math.sqrt(0.5 - pan);
		const right = gain * Math.sqrt(0.5 + pan);
		const send = this.#send;
		const level = bus.voicing.send;
		for (let i = 0; i < frames; i++) {
			const value = mono[i];
			out[offset + 2 * i] += value * left;
			out[offset + 2 * i + 1] += value * right;
			send[2 * i] += value * left * level;
			send[2 * i + 1] += value * right * level;
		}
	}
}

const EFFECTS = new WeakMap<object, Effects>();
/** The effects of the synthesizer now filling a block, for its voices. */
let filling: Effects | null = null;

/** The effects of one of alphaTab's synthesizers (a TinySoundFont). */
export function effectsOf(synthesizer: unknown): Effects {
	const synth = synthesizer as Synth;
	let effects = EFFECTS.get(synth);
	if (!effects) {
		effects = new Effects(synth.outSampleRate);
		EFFECTS.set(synth, effects);
	}
	return effects;
}

const PATCHED = new WeakSet<object>();
/** Seconds into its sample a string's age counts at most. */
const OLDEST = 0.5;
/** And that of a string that was still: it sounds as dull as one that has rung a while. */
const STILL = 0.3;
/** What the voices of slurred notes, and those they take over from, go through. */
const JOINS = new WeakMap<Voice, Join>();
/** The program each channel of a synthesizer was last told to play, and whether as a drum kit. */
const PROGRAMS = new WeakMap<object, Map<number, { program: number; kit: boolean }>>();

function patchSynth(proto: Synth): void {
	for (const method of [
		'_fillWorkingBuffer',
		'processMidiMessage',
		'channelMidiControl',
		'noteOn',
		'loadPresets',
		'channelSetPresetNumber',
		'resetSoft',
		'synthesizeSilent'
	] as const) {
		if (typeof proto[method] !== 'function') {
			throw new Error(`alphaTab's synthesizer has no ${method}: Tabster's effects need updating.`);
		}
	}
	const fill = proto._fillWorkingBuffer;
	proto._fillWorkingBuffer = function (this: Synth, buffer, offset, frames) {
		const effects = effectsOf(this);
		if (!effects.enabled) return fill.call(this, buffer, offset, frames);
		if (!buffer) {
			// alphaTab's silent pass: it is seeking, and kills every voice.
			effects.clear();
			return fill.call(this, buffer, offset, frames);
		}
		filling = effects;
		let processed: unknown;
		try {
			processed = fill.call(this, buffer, offset, frames);
		} finally {
			filling = null;
		}
		effects.mix(this, buffer, offset, frames);
		return processed;
	};

	// Each drum track on a channel of its own (banks.ts `DRUM_TRACKS`), where the
	// mixer reaches it alone and its hits are no other track's.
	const processMessage = proto.processMidiMessage;
	proto.processMidiMessage = function (this: Synth, event) {
		if (event.channel !== DRUM_CHANNEL) {
			processMessage.call(this, event);
			return;
		}
		const channel = DRUM_TRACKS + event.track;
		// alphaTab would take the program for a melodic one there.
		if (event.program !== undefined) this.channelSetPresetNumber(channel, event.program, true);
		else processMessage.call(this, Object.create(event, { channel: { value: channel } }));
	};

	const control = proto.channelMidiControl;
	proto.channelMidiControl = function (this: Synth, channel, controller, value) {
		const synth = this as unknown as StringSynth;
		const { bus, hammer, pull, scrape, fade, shake } = CONTROLLERS;
		const up = value === 0 ? null : value - SLUR_FROM;
		if (controller === bus) effectsOf(this).gather(channel, value);
		else if (controller === hammer) effectsOf(this).slur(channel, 'hammer', up);
		else if (controller === pull) effectsOf(this).slur(channel, 'pull', up);
		else if (controller === scrape) effectsOf(this).strings.scrape(synth, channel, value);
		else if (controller === fade) effectsOf(this).strings.fade(synth, channel, value);
		else if (controller === shake) effectsOf(this).strings.shake(synth, channel, value);
		else control.call(this, channel, controller, value);
	};

	// Going back to the very start makes no silent pass: alphaTab only ends
	// the voices there.
	const resetSoft = proto.resetSoft;
	proto.resetSoft = function (this: Synth) {
		resetSoft.call(this);
		effectsOf(this).clear();
	};

	const setProgram = proto.channelSetPresetNumber;
	proto.channelSetPresetNumber = function (this: Synth, channel, program, kit = false) {
		const told = PROGRAMS.get(this) ?? new Map<number, { program: number; kit: boolean }>();
		PROGRAMS.set(this, told.set(channel, { program, kit }));
		return setProgram.call(this, channel, program, kit);
	};

	const loadPresets = proto.loadPresets;
	proto.loadPresets = function (this: Synth, ...args) {
		loadPresets.apply(this, args);
		for (const preset of this.presets ?? []) {
			if (preset.bank !== PERCUSSION_BANK) coverKeys(preset.regions ?? []);
		}
		// alphaTab finds a channel's sound when the channel is told its program,
		// and not again: one told before the file that holds its sound was loaded
		// (a seek while the sounds are on their way) would stay silent.
		for (const [channel, { program, kit }] of PROGRAMS.get(this) ?? []) {
			setProgram.call(this, channel, program, kit);
		}
	};

	// Voices are made by the first note: their class is patched then, before
	// the block that note starts in is filled.
	const noteOn = proto.noteOn;
	proto.noteOn = function (this: Synth, preset, key, velocity) {
		noteOn.call(this, preset, key, velocity);
		const slur = effectsOf(this).slurOf(this._channels?.activeChannel ?? -1);
		if (this._voices.length === 0) return;
		patchVoice(Object.getPrototypeOf(this._voices[0]) as Voice);
		for (const voice of this._voices) {
			if (voice.playIndex === this._voicePlayIndex - 1) JOINS.delete(voice);
		}
		soften(this, preset, velocity);
		if (slur && velocity > 0) slurred(this, slur.kind, slur.up);
	};
}

/** What each player that has come to the end of its song has yet to play: its effects dying away. */
const TAILS = new WeakMap<object, Tail>();
/** The blocks a player makes for one request. */
const REQUEST = 32;

/**
 * The end of the song a player has made to the last bar; null before that,
 * and while it plays bars over again or some bars alone, which end where the
 * next pass starts.
 */
function tailOf(player: Player): Tail | null {
	const { isPlayingMain, isFinished, isLooping, mainPlaybackRange } = player.sequencer;
	if (!isPlayingMain || !isFinished || isLooping || mainPlaybackRange) {
		TAILS.delete(player);
		return null;
	}
	let tail = TAILS.get(player);
	if (!tail) TAILS.set(player, (tail = new Tail(player.synthesizer.outSampleRate)));
	return tail;
}

/**
 * Seeks, or changes the speed, as the song does. alphaTab counts in on the
 * song's clock: a seek during the count-in moves that clock, but neither the
 * count-in nor the clicks already on their way to the output. The clock then
 * misses the count-in's end, so the song never starts; and a new speed, which
 * seeks to where the clock is, takes the song to the count-in's place. So the
 * count-in is left for it, and begins again after it, at the speed there is
 * now. Paused, it is left for good: Play counts in anew.
 */
function outsideCountIn(player: Player, seek: () => void): void {
	const { sequencer } = player;
	if (!sequencer.isPlayingCountIn) {
		seek();
		return;
	}
	sequencer.resetCountIn();
	player._timePosition = sequencer.currentTime;
	seek();
	if (player.state !== PLAYING) return;
	// As alphaTab's play does.
	sequencer.startCountIn();
	player.synthesizer.setupMetronomeChannel(sequencer.metronomeChannel, player.countInVolume);
	player.updateTimePosition(0, true);
}

/** Finds a property's getter and setter, on an object or on what it inherits from. */
function accessor(from: object, name: string): PropertyDescriptor | undefined {
	for (let at: object | null = from; at; at = Object.getPrototypeOf(at) as object | null) {
		const found = Object.getOwnPropertyDescriptor(at, name);
		if (found) return found;
	}
	return undefined;
}

/**
 * Lets the last chord's echo die away at the end of the song, as a download
 * does (tail.ts): alphaTab's player falls silent with the last bar. The song
 * is over, for the page and for a playlist, once that has been heard; the
 * cursor and the time wait at the end of the last bar meanwhile.
 *
 * And has a stopped player, or one whose song is over, start anew, as one that
 * seeks back does. alphaTab sets its time to the start before it seeks there,
 * so that seek finds nothing to do, and the next play would begin with the
 * last one's room, sweeps, bent channels and dying voices.
 *
 * And has a seek or a new speed during the count-in reach the song
 * (`outsideCountIn`).
 *
 * And keeps a stopped song where a seek put it: the output's word of what it
 * played before that can come after it, and would move the song on.
 */
function patchPlayer(proto: Player): void {
	for (const method of [
		'onSampleRequest',
		'_onSamplesPlayed',
		'checkForFinish',
		'pause',
		'stop',
		'updatePlaybackSpeed',
		'updateTimePosition'
	] as const) {
		if (typeof proto[method] !== 'function') {
			throw new Error(`alphaTab's player has no ${method}: Tabster's effects need updating.`);
		}
	}
	const position = accessor(proto, 'timePosition');
	if (!position?.set) {
		throw new Error("alphaTab's player has no timePosition: Tabster's effects need updating.");
	}
	Object.defineProperty(proto, 'timePosition', {
		...position,
		set(this: Player, time: number) {
			outsideCountIn(this, () => position.set?.call(this, time));
		}
	});
	const setSpeed = proto.updatePlaybackSpeed;
	proto.updatePlaybackSpeed = function (this: Player, speed) {
		outsideCountIn(this, () => setSpeed.call(this, speed));
	};

	const request = proto.onSampleRequest;
	proto.onSampleRequest = function (this: Player) {
		const tail = this.state === PLAYING ? tailOf(this) : null;
		if (!tail || tail.over) {
			request.call(this);
			return;
		}
		const samples = tail.render(this.synthesizer, REQUEST);
		this._notPlayedSamples += samples.length;
		this.output.addSamples(samples);
	};

	const samplesPlayed = proto._onSamplesPlayed;
	proto._onSamplesPlayed = function (this: Player, frames) {
		// A seek drops what was yet to play: with nothing made since, this is older.
		if (this.state !== PLAYING && this._notPlayedSamples <= 0) return;
		samplesPlayed.call(this, frames);
	};

	const checkForFinish = proto.checkForFinish;
	proto.checkForFinish = function (this: Player) {
		// Not before the output was given all of the tail, however fast it plays.
		if (tailOf(this)?.over ?? true) checkForFinish.call(this);
	};

	const pause = proto.pause;
	proto.pause = function (this: Player) {
		// Paused while only the echo is left, the song is over: Play starts it again.
		if (
			this.state === PLAYING &&
			tailOf(this) &&
			this.tickPosition >= this.sequencer.currentEndTick
		)
			this.stop();
		else pause.call(this);
	};

	const stop = proto.stop;
	proto.stop = function (this: Player) {
		this.synthesizer.synthesizeSilent(64);
		this.synthesizer.resetSoft();
		stop.call(this);
	};
}

/**
 * Lets an instrument's lowest and highest recordings, those of each layer of
 * its samples, play every key beyond them too. Its recordings end where the
 * real one's range does, or sooner, and a tab may go further (a low voice's
 * line written for a flute): alphaTab plays nothing for a key no recording
 * answers.
 */
function coverKeys(regions: readonly Region[]): void {
	const inLayerOf = (a: Region, b: Region) => a.loVel <= b.hiVel && b.loVel <= a.hiVel;
	const lowest = regions.filter(
		(region) => !regions.some((other) => other.loKey < region.loKey && inLayerOf(region, other))
	);
	const highest = regions.filter(
		(region) => !regions.some((other) => other.hiKey > region.hiKey && inLayerOf(region, other))
	);
	for (const region of lowest) region.loKey = 0;
	for (const region of highest) region.hiKey = 127;
}

/** General MIDI's muted guitar: its own sound is a palm mute. */
const MUTED_GUITAR = 28;
/** Whether a sound is a string's that the palm mutes or a finger stops dead. */
const isMuted = (preset: Preset | undefined) =>
	!!preset &&
	(preset.presetNumber === MUTED_GUITAR ||
		[BANKS.palmMute, BANKS.dead].some(
			(bank) => preset.bank >= bank && preset.bank < bank + MAX_TAKES
		));

/**
 * Joins the voices a note-on just started to the string's sound they take over
 * (slur.ts): the note `up` keys above the new one on the same track.
 */
function slurred(synth: Synth, kind: Slur, up: number | null): void {
	const effects = effectsOf(synth);
	const settings = SLURS[kind];
	const played = synth._voicePlayIndex - 1;
	const fresh = synth._voices.filter((v) => v.playingPreset !== -1 && v.playIndex === played);
	const key = fresh[0] && fresh[0].playingKey + (up ?? 0);
	const track = fresh[0] && effects.trackOf(fresh[0].playingChannel);
	let old: Voice[] = [];
	if (up !== null) {
		for (const voice of synth._voices) {
			if (voice.playingPreset === -1 || voice.playIndex === played || voice.playingKey !== key)
				continue;
			if (effects.trackOf(voice.playingChannel) !== track || !voice.region) continue;
			if (JOINS.get(voice)?.leaving) continue;
			if (old[0] && voice.playIndex < old[0].playIndex) continue;
			old = old[0] && voice.playIndex === old[0].playIndex ? [...old, voice] : [voice];
		}
	}
	const rate = synth.outSampleRate;
	for (const [i, voice] of fresh.entries()) {
		const region = voice.region;
		if (!region) continue;
		const from = old[i] ?? old[0];
		const pick = PICK * region.sampleRate;
		const picked = levelAt(region, pick) + voice.noteGainDb;
		let level = picked + settings.still;
		let at = STILL * region.sampleRate;
		/** The most its fresh top end may be, in decibels. */
		let highest = Infinity;
		if (from?.region) {
			const age = from.sourceSamplePosition / from.region.sampleRate;
			at = Math.max(PICK, Math.min(OLDEST, age)) * region.sampleRate;
			const lost = effects.strings.lost(from);
			const gain = from.noteGainDb + 20 * Math.log10(from.ampEnv.level + 1e-6) - lost;
			const now = levelAt(from.region, from.sourceSamplePosition) + gain;
			const muted = isMuted(synth.presets?.[from.playingPreset]);
			const lowest = muted
				? settings.leastMuted
				: leastOn(settings, now + lost - picked, JOINS.has(from));
			level = Math.max(
				picked + lowest - lost,
				Math.min(picked + settings.most, now + settings.level)
			);
			if (!muted) highest = TopEnd.level(from, from.sourceSamplePosition, rate) + gain + RISES;
		}
		at = soundingAt(region, at);
		if (from?.region) at = joinAt(from, voice, at, rate);
		at = Math.min(at, region.end - 1);
		voice.sourceSamplePosition = at;
		const highs = Math.min(
			level - levelAt(region, pick) + highsOf(settings, voice.pitchInputTimecents / 100),
			highest - TopEnd.level(voice, pick, rate)
		);
		voice.noteGainDb = level - levelAt(region, at);
		voice.ampEnv.nextSegment(2, rate);
		JOINS.set(
			voice,
			new Join(false, rate, {
				top: new TopEnd(voice, region.offset + settings.attack * region.sampleRate, rate),
				gain: 10 ** ((highs - voice.noteGainDb) / 20)
			})
		);
	}
	for (const voice of old) JOINS.set(voice, new Join(true, synth.outSampleRate));
}

/** The velocity alphaTab plays forte at, the loudest a layer of samples counts as recorded at, */
const FORTE_VELOCITY = 95;
/** and the velocities of its dynamics: the softest, and the step from one to the next. */
const SOFTEST_VELOCITY = 15;
const DYNAMIC_STEP = 16;

/**
 * The velocity a layer of samples that answers velocities up to `hiVel` was
 * recorded at: the loudest dynamic alphaTab plays within it, forte at most.
 * Of two layers split between mezzo-piano and mezzo-forte, the louder is
 * forte and the softer mezzo-piano.
 */
export function recordedAt(hiVel: number): number {
	const steps = Math.floor((hiVel - SOFTEST_VELOCITY) / DYNAMIC_STEP);
	return Math.min(FORTE_VELOCITY, SOFTEST_VELOCITY + Math.max(0, steps) * DYNAMIC_STEP);
}
/** A frequency in the cents a SoundFont counts filter cutoffs in, and back. */
const cents = (hertz: number) => 1200 * Math.log2(hertz / 8.176);
const hertz = (cents: number) => 8.176 * 2 ** (cents / 1200);

/**
 * Plays the voices a note-on just started duller, the further its velocity
 * is under the dynamic their samples were recorded at (voicings.ts `duller`).
 * A SoundFont says this with a modulator, which alphaTab does not read. Not
 * for a sound whose filter moves as it plays (a palm mute): alphaTab sets
 * that one anew for every block.
 */
function soften(synth: Synth, presetIndex: number, velocity: number): void {
	const preset = synth.presets?.[presetIndex];
	if (!preset) return;
	const duller = voicingOf(preset.presetNumber, preset.bank === PERCUSSION_BANK).duller;
	if (!duller) return;
	if (typeof synth._voicePlayIndex !== 'number') {
		throw new Error(
			"alphaTab's synthesizer does not count its notes: Tabster's effects need updating."
		);
	}
	const played = (velocity * 127) | 0;
	for (const voice of synth._voices) {
		const region = voice.region;
		if (voice.playingPreset !== presetIndex || voice.playIndex !== synth._voicePlayIndex - 1)
			continue;
		if (!region || region.modEnvToFilterFc !== 0 || region.modLfoToFilterFc !== 0) continue;
		const recorded = recordedAt(region.hiVel);
		if (played >= recorded) continue;
		const cutoff =
			Math.min(region.initialFilterFc, cents(duller.top)) - duller.cents * (recorded - played);
		voice.lowPass.active = true;
		voice.lowPass.setup(hertz(cutoff) / synth.outSampleRate);
	}
}

function patchVoice(proto: Voice): void {
	if (PATCHED.has(proto)) return;
	if (typeof proto.render !== 'function') {
		throw new Error("alphaTab's voices have no render: Tabster's effects need updating.");
	}
	PATCHED.add(proto);
	const play = proto.render;
	let block = new Float32Array(0);
	/** The voice's own render, through its join if it is slurred. */
	const render = function (
		this: Voice,
		synth: Synth,
		out: Float32Array,
		offset: number,
		frames: number,
		muted: boolean
	): void {
		const join = JOINS.get(this);
		if (!join) {
			play.call(this, synth, out, offset, frames, muted);
			return;
		}
		if (block.length < 2 * frames) block = new Float32Array(2 * frames);
		block.fill(0, 0, 2 * frames);
		play.call(this, synth, block, 0, frames, muted);
		join.run(this, block, out, offset, frames, muted);
		if (join.over) this.kill();
	};
	proto.render = function (this: Voice, synth, out, offset, frames, muted) {
		if (!filling || this.playingChannel === synth._metronomeChannel) {
			render.call(this, synth, out, offset, frames, muted);
			return;
		}
		const bus = filling.busOf(synth, this, frames);
		const { strings } = filling;
		const played = () =>
			strings.play(synth as unknown as StringSynth, this, bus.buffer, frames, muted, (into) =>
				render.call(this, synth, into, 0, frames, muted)
			);
		if (!bus.amp) {
			played();
			return;
		}
		// Into an amp: the note alone, in the left half. What its channel and the
		// master volume added to it comes after the amp (Effects.mix).
		const { noteGainDb, panFactorLeft, panFactorRight, mixVolume } = this;
		const channel = synth._channels?.channelList[this.playingChannel];
		this.noteGainDb = noteGainDb - synth.globalGainDb - (channel?.gainDb ?? 0);
		this.panFactorLeft = 1;
		this.panFactorRight = 0;
		this.mixVolume = 1;
		bus.muted = muted;
		try {
			played();
		} finally {
			this.noteGainDb = noteGainDb;
			this.panFactorLeft = panFactorLeft;
			this.panFactorRight = panFactorRight;
			this.mixVolume = mixVolume;
		}
	};
}

/**
 * Puts the effects into a copy of alphaTab: every synthesizer it makes from
 * then on plays through them. Doing it again changes nothing.
 */
export function installEffects(alphaTab: Core): void {
	const probe = new alphaTab.synth.AlphaSynth(silentOutput(44100), 0) as unknown as Player;
	const proto = Object.getPrototypeOf(probe.synthesizer) as Synth;
	if (PATCHED.has(proto)) return;
	PATCHED.add(proto);
	patchSynth(proto);
	patchPlayer(Object.getPrototypeOf(probe) as Player);
	// For the browser tests: this worker's synthesizer plays through the effects.
	(globalThis as { tabsterEffects?: boolean }).tabsterEffects = true;
}

/** An output that plays nothing, for a synthesizer that is not there to be heard. */
export function silentOutput(sampleRate: number): AlphaTab.synth.ISynthOutput {
	const emitter = { on: () => () => {}, off: () => {} };
	return {
		sampleRate,
		ready: emitter,
		samplesPlayed: emitter,
		sampleRequest: emitter,
		open: () => {},
		play: () => {},
		pause: () => {},
		destroy: () => {},
		addSamples: () => {},
		resetSamples: () => {},
		activate: () => {}
	} as unknown as AlphaTab.synth.ISynthOutput;
}
