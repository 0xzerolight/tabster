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

/**
 * A sound a track is told to play in place of its program's own, which no
 * file says: its strings in pairs as a twelve-string guitar's are (the two
 * highest in unison, the others an octave apart), all of them in unison (a
 * mandolin), or a ukulele.
 */
export type TrackSound = 'twelve' | 'unison' | 'ukulele';
export const TRACK_SOUNDS: readonly TrackSound[] = ['twelve', 'unison', 'ukulele'];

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
