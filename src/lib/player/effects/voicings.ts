// What each instrument's sound goes through on its way to the mix.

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
}

const gain = (decibels: number) => 10 ** (decibels / 20);

/** A kit sits in the room; a bass stays almost dry, or the low end blurs. */
const DRUMS: Voicing = { send: gain(-14) };
const BASS: Voicing = { send: gain(-24) };
const OTHER: Voicing = { send: gain(-16) };

/** The voicing of a General MIDI program, or of a drum kit. */
export function voicingOf(program: number, percussion: boolean): Voicing {
	if (percussion) return DRUMS;
	if (program >= 32 && program <= 39) return BASS;
	return OTHER;
}
