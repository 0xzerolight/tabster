// The clicks of the metronome and the count-in, inside alphaTab's synthesizer.
// alphaTab plays the standard kit's, a drum machine's, alike on every beat:
// this has it play Tabster's own (banks.ts `CLICK_KIT`), whose harder strike
// is the first beat of a bar.
//
// It wraps methods of alphaTab's internal synthesizer, as the effects do
// (effects/hook.ts), and is put in where they are (vite.config.ts).

import type * as AlphaTab from '@coderline/alphatab';
import { CLICK_KIT } from './banks';
import { silentOutput } from './effects/hook';

/** The part of alphaTab this needs: its main module or its core one. */
type Core = Pick<typeof AlphaTab, 'synth'>;

/** What alphaTab's sequencer hands its synthesizer: of a click, `event` says which beat of the bar it is, from 0. */
interface SynthEvent {
	isMetronome: boolean;
	event: { metronomeNumerator?: number };
}

/** alphaTab's TinySoundFont, as far as this reaches into it. */
interface Synth {
	_metronomeChannel: number;
	setupMetronomeChannel: (this: Synth, channel: number, volume: number) => void;
	channelSetPresetNumber: (channel: number, program: number, kit: boolean) => boolean;
	dispatchEvent: (this: Synth, event: SynthEvent) => void;
	channelNoteOn: (this: Synth, channel: number, key: number, velocity: number) => void;
}

/**
 * Whether the click each synthesizer was handed last is a bar's first. It
 * plays what it is handed within the same block, far shorter than a beat.
 */
const FIRST = new WeakMap<object, boolean>();
const PATCHED = new WeakSet<object>();

/**
 * Puts them into a copy of alphaTab, for every synthesizer made from then on.
 * Doing it again changes nothing.
 */
export function installClicks(alphaTab: Core): void {
	const probe = new alphaTab.synth.AlphaSynth(silentOutput(44100), 0) as unknown as {
		synthesizer: Synth;
	};
	const proto = Object.getPrototypeOf(probe.synthesizer) as Synth;
	if (PATCHED.has(proto)) return;
	PATCHED.add(proto);
	const { setupMetronomeChannel, dispatchEvent, channelNoteOn } = proto;
	if (!setupMetronomeChannel || !dispatchEvent || !channelNoteOn) {
		throw new Error(
			"alphaTab's synthesizer clicks in another way: Tabster's clicks need updating."
		);
	}

	proto.setupMetronomeChannel = function (channel, volume) {
		setupMetronomeChannel.call(this, channel, volume);
		if (volume > 0) this.channelSetPresetNumber(channel, CLICK_KIT, true);
	};

	proto.dispatchEvent = function (event) {
		if (event.isMetronome) FIRST.set(this, event.event.metronomeNumerator === 0);
		dispatchEvent.call(this, event);
	};

	proto.channelNoteOn = function (channel, key, velocity) {
		const first = channel === this._metronomeChannel && FIRST.get(this);
		channelNoteOn.call(this, channel, key, first ? 1 : velocity);
	};
}
