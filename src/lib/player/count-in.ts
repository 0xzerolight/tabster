// The count-in, inside alphaTab's synthesizer. alphaTab clicks it on the
// metronome's channel, at the tempo of the last bar it played: this keeps it
// audible whatever the metronome is told meanwhile, has a new volume reach it
// at once (none ends it, and the song goes on), and takes the tempo of the
// place it leads to.
//
// It wraps methods of alphaTab's internal player and sequencer, as the effects
// do (effects/hook.ts), and is put in where they are (vite.config.ts).

import type * as AlphaTab from '@coderline/alphatab';
import { silentOutput } from './effects/hook';

/** The part of alphaTab this needs: its main module or its core one. */
type Core = Pick<typeof AlphaTab, 'synth'>;

interface Synth {
	/** The tempo of the last tempo change it played. */
	currentTempo: number;
	/** The channel of the metronome's and the count-in's clicks, and their volume. */
	setupMetronomeChannel: (channel: number, volume: number) => void;
}

interface Sequencer {
	_synthesizer: Synth;
	/** Where the song is, in milliseconds at full speed, and the tempo there. */
	_mainState: { currentTime: number; currentTempo: number };
	/** Has a state's tempo be that of a time. */
	_updateCurrentTempo: (state: Sequencer['_mainState'], time: number) => void;
	isPlayingCountIn: boolean;
	startCountIn: (this: Sequencer) => void;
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
	const sequencer = Object.getPrototypeOf(probe.sequencer) as Sequencer;
	if (
		typeof proto._playInternal !== 'function' ||
		typeof sequencer.startCountIn !== 'function' ||
		typeof sequencer._updateCurrentTempo !== 'function'
	) {
		throw new Error("alphaTab's player counts in another way: Tabster's count-in needs updating.");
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

	const startCountIn = sequencer.startCountIn;
	sequencer.startCountIn = function (this: Sequencer) {
		// Until it plays the bar, the synthesizer has not heard of a new tempo at its
		// start. At some speeds the bar's time, divided and multiplied by them, comes
		// out a hair before it: hence the millisecond, which alphaTab allows for too.
		const song = this._mainState;
		this._updateCurrentTempo(song, song.currentTime + 1);
		this._synthesizer.currentTempo = song.currentTempo;
		startCountIn.call(this);
	};
}
