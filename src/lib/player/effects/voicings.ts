// What each instrument's sound goes through on its way to the mix.

import { familyOf, type Family } from '../families';
import type { AmpSettings } from './amp';
import type { ChorusSettings } from './chorus';
import type { RotarySettings } from './rotary';
import { AMPS } from './voicing-data';

/**
 * The controller realism.ts writes on each channel of a track, with the
 * channel the track's sound gathers on. alphaTab plays a track on two channels
 * (bent notes go to the second) and its synthesizer knows nothing of tracks;
 * it ignores controllers it does not know, and this one is free in MIDI.
 */
export const BUS_CONTROLLER = 102;

export interface Voicing {
	/** How much of the sound is sent to the room, as a gain. */
	send: number;
	/** How much of it is sent to the hall, as a gain: none for most. */
	hall?: number;
	/** The amp the track plays through: its samples are a guitar's own signal. */
	amp?: AmpSettings;
	/**
	 * A string plucked softly is duller, and a sample turned down is only
	 * quieter: its notes go through a low-pass filter that closes from `top`
	 * hertz by `cents` for each step of velocity a note is played under the
	 * dynamic its sample was recorded at.
	 */
	duller?: { top: number; cents: number };
	/** The chorus the track's sound goes through. */
	chorus?: ChorusSettings;
	/** The rotating speaker an organ plays through. */
	rotary?: RotarySettings;
}

/**
 * Decibels the electric guitar's soft layer goes into its amp below the loud
 * one. The SoundFont's source stores every take at full level, so the takes
 * do not tell; and alphaTab plays a note's velocity as a gain, which makes a
 * mezzo-piano only 2 dB softer than a mezzo-forte. This widens that step to
 * what the two layers' picking would give.
 */
export const SOFT_LAYER = -3;

const gain = (decibels: number) => 10 ** (decibels / 20);

/** A kit sits in the room; a bass stays almost dry, or the low end blurs. */
const DRUMS: Voicing = { send: gain(-14) };
const BASS: Voicing = { send: gain(-24) };
const OTHER: Voicing = { send: gain(-16) };
/**
 * The nylon and steel guitars' sources recorded (nearly) every note at one
 * strength. Each written dynamic under it (16 steps of velocity) takes about
 * half an octave off the top: mezzo-piano is cut from 6 kHz, piano from 4 kHz.
 */
const SOFTER = { top: 13000, cents: 41 };
const ACOUSTIC: Voicing = { send: gain(-16), duller: SOFTER };
/**
 * The other programs whose source recorded one strength of an instrument
 * that is duller played softly (scripts/sounds/tabster.json, `layers: 1`):
 * tremolo strings, the harp, piccolo, flute, recorder and ocarina.
 */
const ONE_STRENGTH: readonly number[] = [44, 46, 72, 73, 74, 79];
/**
 * The electric guitars are one guitar through four amps (the SoundFont holds
 * its signal once, see scripts/sounds/tabster.json); a distorted one fills
 * the room by itself and is sent there less. General MIDI's muted guitar is
 * the clean amp's, its guitar harmonics the distorted one's.
 */
const AMPED: Record<number, Voicing> = {
	26: { send: gain(-16), amp: AMPS.jazz },
	27: { send: gain(-16), amp: AMPS.clean },
	28: { send: gain(-16), amp: AMPS.clean },
	29: { send: gain(-19), amp: AMPS.overdrive },
	30: { send: gain(-19), amp: AMPS.distortion },
	31: { send: gain(-19), amp: AMPS.distortion }
};

/** A slow, shallow chorus: an electric piano's, and what widens a pad. */
const CHORUS: ChorusSettings = { hertz: 0.6, delay: 0.012, depth: 0.0025, mix: 0.7 };

/**
 * Each family's place: struck and blown instruments in the room, a little of
 * the hall on those an orchestra holds, and bowed strings, voices, pads and
 * the church organ in the hall, where they are heard. The organs' samples
 * were recorded through their rotating speaker: they get none here.
 */
const FAMILIES: Record<Family, Voicing> = {
	piano: { send: gain(-18), hall: gain(-24) },
	electricPiano: { send: gain(-18), chorus: CHORUS },
	mallets: { send: gain(-16), hall: gain(-22) },
	organ: { send: gain(-18) },
	pipeOrgan: { send: gain(-30), hall: gain(-11) },
	freeReed: { send: gain(-17) },
	guitar: OTHER,
	bass: BASS,
	bowed: { send: gain(-22), hall: gain(-14) },
	plucked: { send: gain(-20), hall: gain(-16) },
	ensemble: { send: gain(-26), hall: gain(-12) },
	voice: { send: gain(-26), hall: gain(-12) },
	brass: { send: gain(-19), hall: gain(-17) },
	wind: { send: gain(-18), hall: gain(-18) },
	lead: { send: gain(-18) },
	pad: { send: gain(-26), hall: gain(-13), chorus: CHORUS },
	other: OTHER
};

/** Synthesizer strings are heard through a chorus. */
const SYNTH_STRINGS: Voicing = { ...FAMILIES.ensemble, chorus: CHORUS };

const PROGRAMS: readonly Voicing[] = Array.from({ length: 128 }, (_, program) => {
	if (program in AMPED) return AMPED[program];
	if (program === 24 || program === 25) return ACOUSTIC;
	if (program === 50 || program === 51) return SYNTH_STRINGS;
	const family = FAMILIES[familyOf(program)];
	return ONE_STRENGTH.includes(program) ? { ...family, duller: SOFTER } : family;
});

/** The voicing of a General MIDI program, or of a drum kit. */
export function voicingOf(program: number, percussion: boolean): Voicing {
	return percussion ? DRUMS : (PROGRAMS[program] ?? OTHER);
}
