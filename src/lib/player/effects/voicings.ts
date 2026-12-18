// What each instrument's sound goes through on its way to the mix.

import type { AmpSettings } from './amp';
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
	/** The amp the track plays through: its samples are a guitar's own signal. */
	amp?: AmpSettings;
	/**
	 * A string plucked softly is duller, and a sample turned down is only
	 * quieter: its notes go through a low-pass filter that closes from `top`
	 * hertz by `cents` for each step of velocity a note is played under the
	 * dynamic its sample was recorded at.
	 */
	duller?: { top: number; cents: number };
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
const ACOUSTIC: Voicing = { send: gain(-16), duller: { top: 13000, cents: 41 } };
/**
 * The electric guitars are one guitar through four amps (the SoundFont holds
 * its signal once, see scripts/sounds/tabster.json); a distorted one fills
 * the room by itself and is sent there less. General MIDI's muted guitar is
 * the clean amp's.
 */
const AMPED: Record<number, Voicing> = {
	26: { send: gain(-16), amp: AMPS.jazz },
	27: { send: gain(-16), amp: AMPS.clean },
	28: { send: gain(-16), amp: AMPS.clean },
	29: { send: gain(-19), amp: AMPS.overdrive },
	30: { send: gain(-19), amp: AMPS.distortion }
};

/** The voicing of a General MIDI program, or of a drum kit. */
export function voicingOf(program: number, percussion: boolean): Voicing {
	if (percussion) return DRUMS;
	if (program in AMPED) return AMPED[program];
	if (program === 24 || program === 25) return ACOUSTIC;
	if (program >= 32 && program <= 39) return BASS;
	return OTHER;
}
