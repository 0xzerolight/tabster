// Tabster's effects, inside alphaTab's synthesizer. alphaTab adds every voice
// straight into one buffer and has no effects; this gathers each track's
// voices on a bus of its own first, so a track can go through its own chain
// (voicings.ts), sends the buses to one room (reverb.ts) and limits the sum
// (limiter.ts). The metronome and the count-in stay as alphaTab plays them.
//
// alphaTab has no extension point for this: it wraps methods of its internal
// synthesizer (a TinySoundFont port) and voice classes, found through a
// synthesizer made for the purpose. `installEffects` fails if one is missing,
// and hook.test.ts plays through all of them, so an alphaTab update that
// renames one cannot pass unnoticed.
//
// It runs wherever the synthesizer does: alphaTab's player worker (vite.config.ts
// puts it in that worker's entry), the export worker and Node (synth-export.ts).
// It imports nothing of alphaTab's but types, so it joins whichever copy of
// alphaTab it is handed.

import type * as AlphaTab from '@coderline/alphatab';
import { Limiter } from './limiter';
import { Reverb } from './reverb';
import { BUS_CONTROLLER, voicingOf, type Voicing } from './voicings';

/** The part of alphaTab this needs: its main module or its core one. */
type Core = Pick<typeof AlphaTab, 'synth'>;

interface Preset {
	presetNumber: number;
	bank: number;
}

interface Voice {
	playingPreset: number;
	playingChannel: number;
	render: (
		this: Voice,
		synth: Synth,
		out: Float32Array,
		offset: number,
		frames: number,
		muted: boolean
	) => void;
}

/** alphaTab's TinySoundFont, as far as this reaches into it. */
interface Synth {
	outSampleRate: number;
	presets: Preset[] | null;
	_voices: Voice[];
	_metronomeChannel: number;
	_fillWorkingBuffer: (
		this: Synth,
		buffer: Float32Array | null,
		offset: number,
		frames: number
	) => unknown;
	channelMidiControl: (this: Synth, channel: number, controller: number, value: number) => void;
	noteOn: (this: Synth, preset: number, key: number, velocity: number) => void;
}

/** alphaTab's bank for drum kits. */
const PERCUSSION_BANK = 128;

/** A track's voices, gathered before they join the mix. */
class Bus {
	buffer = new Float32Array(0);
	/** Whether a voice played into it in this block. */
	used = false;
	preset = -1;
	voicing: Voicing = voicingOf(0, false);
}

/** One synthesizer's effects. */
export class Effects {
	/** Off: the synthesizer plays as alphaTab's does, for a test to compare with. */
	enabled = true;
	room = true;
	limiter = true;

	readonly #reverb: Reverb;
	readonly #limiter: Limiter;
	readonly #buses = new Map<number, Bus>();
	/** The channel each channel's track gathers on (BUS_CONTROLLER). */
	readonly #gathers = new Map<number, number>();
	#send = new Float32Array(0);

	constructor(sampleRate: number) {
		this.#reverb = new Reverb(sampleRate);
		this.#limiter = new Limiter(sampleRate);
	}

	gather(channel: number, on: number): void {
		this.#gathers.set(channel, on);
	}

	/** Forgets every sound still ringing: playback goes on elsewhere. */
	clear(): void {
		this.#reverb.clear();
		this.#limiter.clear();
		for (const bus of this.#buses.values()) {
			bus.buffer.fill(0);
			bus.used = false;
		}
	}

	/** The bus a voice plays into, sized for a block of `frames`. */
	busOf(synth: Synth, voice: Voice, frames: number): Bus {
		const channel = this.#gathers.get(voice.playingChannel) ?? voice.playingChannel;
		let bus = this.#buses.get(channel);
		if (!bus) {
			bus = new Bus();
			this.#buses.set(channel, bus);
		}
		if (bus.buffer.length < 2 * frames) bus.buffer = new Float32Array(2 * frames);
		if (bus.preset !== voice.playingPreset) {
			bus.preset = voice.playingPreset;
			const preset = synth.presets?.[voice.playingPreset];
			if (preset) bus.voicing = voicingOf(preset.presetNumber, preset.bank === PERCUSSION_BANK);
		}
		bus.used = true;
		return bus;
	}

	/** Adds the buses, the room's answer to them and the limiter to a block alphaTab has filled. */
	mix(out: Float32Array, offset: number, frames: number): void {
		if (this.#send.length < 2 * frames) this.#send = new Float32Array(2 * frames);
		const send = this.#send;
		for (const bus of this.#buses.values()) {
			if (!bus.used) continue;
			bus.used = false;
			const buffer = bus.buffer;
			const level = bus.voicing.send;
			for (let i = 0; i < 2 * frames; i++) {
				const value = buffer[i];
				out[offset + i] += value;
				send[i] += value * level;
				buffer[i] = 0;
			}
		}
		if (this.room) this.#reverb.process(send, out, offset, frames);
		send.fill(0, 0, 2 * frames);
		if (this.limiter) this.#limiter.process(out, offset, frames);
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

function patchSynth(proto: Synth): void {
	for (const method of ['_fillWorkingBuffer', 'channelMidiControl', 'noteOn'] as const) {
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
		effects.mix(buffer, offset, frames);
		return processed;
	};

	const control = proto.channelMidiControl;
	proto.channelMidiControl = function (this: Synth, channel, controller, value) {
		if (controller === BUS_CONTROLLER) effectsOf(this).gather(channel, value);
		else control.call(this, channel, controller, value);
	};

	// Voices are made by the first note: their class is patched then, before
	// the block that note starts in is filled.
	const noteOn = proto.noteOn;
	proto.noteOn = function (this: Synth, preset, key, velocity) {
		noteOn.call(this, preset, key, velocity);
		if (this._voices.length === 0) return;
		patchVoice(Object.getPrototypeOf(this._voices[0]) as Voice);
		proto.noteOn = noteOn;
	};
}

function patchVoice(proto: Voice): void {
	if (PATCHED.has(proto)) return;
	if (typeof proto.render !== 'function') {
		throw new Error("alphaTab's voices have no render: Tabster's effects need updating.");
	}
	PATCHED.add(proto);
	const render = proto.render;
	proto.render = function (this: Voice, synth, out, offset, frames, muted) {
		if (!filling || this.playingChannel === synth._metronomeChannel) {
			render.call(this, synth, out, offset, frames, muted);
			return;
		}
		render.call(this, synth, filling.busOf(synth, this, frames).buffer, 0, frames, muted);
	};
}

/**
 * Puts the effects into a copy of alphaTab: every synthesizer it makes from
 * then on plays through them. Doing it again changes nothing.
 */
export function installEffects(alphaTab: Core): void {
	const probe = new alphaTab.synth.AlphaSynth(silentOutput(44100), 0) as unknown as {
		synthesizer: Synth;
	};
	const proto = Object.getPrototypeOf(probe.synthesizer) as Synth;
	if (PATCHED.has(proto)) return;
	PATCHED.add(proto);
	patchSynth(proto);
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
