// The count-in, inside alphaTab's synthesizer. alphaTab clicks it on the
// metronome's channel: this keeps it audible whatever the metronome is told
// meanwhile, and has a new volume reach it at once (none ends it, and the song
// goes on).
//
// It wraps methods of alphaTab's internal player and sequencer, as the effects
// do (effects/hook.ts), and is put in where they are (vite.config.ts).

import type * as AlphaTab from '@coderline/alphatab';
import { silentOutput } from './effects/hook';

/** The part of alphaTab this needs: its main module or its core one. */
type Core = Pick<typeof AlphaTab, 'synth'>;

interface Synth {
	/** The channel of the metronome's and the count-in's clicks, and their volume. */
	setupMetronomeChannel: (channel: number, volume: number) => void;
}

interface Sequencer {
	isPlayingCountIn: boolean;
	/** Back to the song. */
	resetCountIn: () => void;
	metronomeChannel: number;
	currentTime: number;
}

/** alphaTab's player (its AlphaSynth), as far as this reaches into it. */
interface Player {
	synthesizer: Synth;
	sequencer: Sequencer;
	/** `PLAYING` or paused. */
	state: number;
	metronomeVolume: number;
	countInVolume: number;
	/** Set, it seeks: what is made but not played yet is dropped. */
	timePosition: number;
	_playInternal: () => void;
}

/** alphaTab's `PlayerState.Playing`: this imports nothing of alphaTab's but types. */
const PLAYING = 1;

/** Wraps the setter of a property that an object has or inherits. */
function wrapSetter<T extends object>(
	proto: T,
	name: keyof T & string,
	set: (target: T, value: number, original: (value: number) => void) => void
): void {
	let from: object | null = proto;
	while (from && !Object.hasOwn(from, name)) from = Object.getPrototypeOf(from) as object | null;
	const found = from && Object.getOwnPropertyDescriptor(from, name);
	if (!found?.set) {
		throw new Error(`alphaTab's player has no ${name}: Tabster's count-in needs updating.`);
	}
	Object.defineProperty(proto, name, {
		...found,
		set(this: T, value: number) {
			set(this, value, (each) => found.set?.call(this, each));
		}
	});
}

/** The clicks of the count-in that plays, if one does, at its own volume. */
function keepClicks({ sequencer, synthesizer, countInVolume }: Player): void {
	if (sequencer.isPlayingCountIn) {
		synthesizer.setupMetronomeChannel(sequencer.metronomeChannel, countInVolume);
	}
}

const PATCHED = new WeakSet<object>();

/**
 * Puts it into a copy of alphaTab, for every synthesizer made from then on.
 * Doing it again changes nothing.
 */
export function installCountIn(alphaTab: Core): void {
	const probe = new alphaTab.synth.AlphaSynth(silentOutput(44100), 0) as unknown as Player;
	const proto = Object.getPrototypeOf(probe) as Player;
	if (PATCHED.has(proto)) return;
	PATCHED.add(proto);
	if (typeof proto._playInternal !== 'function') {
		throw new Error("alphaTab's player has no _playInternal: Tabster's count-in needs updating.");
	}

	wrapSetter(proto, 'metronomeVolume', (player, value, original) => {
		original(value);
		keepClicks(player);
	});
	wrapSetter(proto, 'countInVolume', (player, value, original) => {
		original(value);
		if (value > 0) {
			keepClicks(player);
			return;
		}
		if (!player.sequencer.isPlayingCountIn) return;
		// Turned off: the song now, as alphaTab goes on to it after the last click.
		player.sequencer.resetCountIn();
		player.timePosition = player.sequencer.currentTime;
		if (player.state === PLAYING) player._playInternal();
	});
}
