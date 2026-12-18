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
 * Seconds of each sample a legato sound leaves out at its start: the pick.
 * The build cuts every sample so that its attack starts at the same point, so
 * one number does for all. The synthesizer skips them (effects/hook.ts):
 * alphaTab drops a SoundFont's own start offsets for compressed samples.
 */
export const LEGATO_SKIP = 0.025;
