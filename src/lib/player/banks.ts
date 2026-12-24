// The banks of Tabster's SoundFont beyond General MIDI's bank 0: the build
// fills them (scripts/sounds/build.ts), realism.ts switches to them note by
// note, and the synthesizer's effects (effects/hook.ts) know the legato ones
// by number.

/**
 * Where a program's sounds beyond its own (bank 0) go: the first bank of its
 * further takes and of each technique sound. A take's bank is that plus its
 * number, from 0. No General MIDI, GS or XG file uses these banks for a
 * melodic program.
 */
export const BANKS = { plain: 70, palmMute: 80, dead: 90, harmonic: 100, legato: 110 } as const;

/** The takes a program may have: the banks from one kind of sound to the next. */
export const MAX_TAKES = 10;

/**
 * Where the sounds go that a track may be told to play in place of its
 * program's own (realism.ts `TrackSound`): its strings in pairs, tuned in
 * unison or an octave apart (a twelve-string guitar, a mandolin), and the
 * ukulele, which General MIDI has no program for and tabs write as a nylon
 * guitar. These are the last banks there are, so each has only the takes
 * that fit before the next (`EXTRA_TAKES`).
 */
export const EXTRAS = { unison: 120, octave: 123, ukulele: 126 } as const;
export type Extra = keyof typeof EXTRAS;
export const EXTRA_TAKES: Readonly<Record<Extra, number>> = { unison: 3, octave: 3, ukulele: 2 };

/** The channel General MIDI keeps for drums. */
export const DRUM_CHANNEL = 9;

/**
 * Where the channels of a song's drum tracks start in the synthesizer, one
 * for each track by its index: far above those alphaTab gives the others.
 * alphaTab plays every drum track on `DRUM_CHANNEL`, and a channel has one
 * volume, mute, solo and kit. Each of its MIDI events says which track it is
 * of, by which the synthesizer sorts them out (effects/hook.ts); in the MIDI
 * itself they stay on the drum channel, by which alphaTab tells drums.
 */
export const DRUM_TRACKS = 256;

/** The channels a track sounds on in the synthesizer: what its volume, mute and solo are set on. */
export function channelsOf(track: {
	readonly index: number;
	readonly playbackInfo: { readonly primaryChannel: number; readonly secondaryChannel: number };
}): Set<number> {
	const { primaryChannel, secondaryChannel } = track.playbackInfo;
	return new Set(
		[primaryChannel, secondaryChannel].map((channel) =>
			channel === DRUM_CHANNEL ? DRUM_TRACKS + track.index : channel
		)
	);
}

/**
 * The drum kits of Tabster's sounds, each with General MIDI's program for
 * it: the standard kit every file plays unless it says another, and those a
 * drum track may be told to play in its place, each in a file of its own
 * (sound-files.ts). The build's recipe has exactly these.
 */
export const KITS = { standard: 0, jazz: 32, brush: 40 } as const;
export type Kit = keyof typeof KITS;
export const KIT_SOUNDS = Object.keys(KITS) as Kit[];

/**
 * A sound a string track is told to play in place of its program's own, which
 * no file says: its strings in pairs as a twelve-string guitar's are (the two
 * highest in unison, the others an octave apart), all of them in unison (a
 * mandolin), or a ukulele.
 */
export type StringSound = 'twelve' | 'unison' | 'ukulele';
export const STRING_SOUNDS: readonly StringSound[] = ['twelve', 'unison', 'ukulele'];

/** A sound a track is told to play in place of its own: a string track one of `STRING_SOUNDS`, a drum track a kit. */
export type TrackSound = StringSound | Kit;
export const TRACK_SOUNDS: readonly TrackSound[] = [...STRING_SOUNDS, ...KIT_SOUNDS];

export const isKit = (sound: TrackSound): sound is Kit => sound in KITS;

/**
 * Seconds of each sample a legato sound leaves out at its start: the pick.
 * The build cuts every sample so that its attack starts at the same point, so
 * one number does for all. The synthesizer skips them (effects/hook.ts):
 * alphaTab drops a SoundFont's own start offsets for compressed samples.
 */
export const LEGATO_SKIP = 0.025;

/**
 * The controller realism.ts sends right before a hammered or pulled note: how
 * long its string has rung since the note before it was struck, from 0 to 127
 * for `LEGATO_AGE` seconds. The synthesizer starts the note that much further
 * into its sample (effects/hook.ts), where its level and its brightness have
 * sunk as the string's have. General MIDI leaves controller 103 undefined.
 */
export const AGE_CONTROLLER = 103;

/** The seconds a string has rung that a hammered or pulled note counts at most: a guitarist's measured ones had rung that long. */
export const LEGATO_AGE = 0.5;

/**
 * Decibels a hammered note is turned up: the legato sounds are that much
 * softer than a picked note's (the recipe's legato gain), which a note that
 * starts where its string's level has sunk to does not need. It then comes in
 * at about the level of the string before it, as a guitarist's do
 * (scripts/sounds/reference.ts).
 */
export const HAMMER_ON = 2.4;

/** Decibels a pull-off is softer than a hammer-on (measured likewise): the finger plucks the string as it leaves. */
export const PULL_OFF = -2.7;
