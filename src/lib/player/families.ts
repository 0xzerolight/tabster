// The kind of instrument each General MIDI program is. How its notes are
// sounded (realism.ts), how its vibrato shakes (bends.ts) and what its sound
// goes through on the way to the mix (effects/voicings.ts) follow from it.
//
// Pure (no DOM, no alphaTab).

export type Family =
	/** Struck strings with a pedal: pianos, harpsichord, clavinet. */
	| 'piano'
	| 'electricPiano'
	/** Bars, bells and tuned drums struck once: celesta to dulcimer, timpani, kalimba, steel drums. */
	| 'mallets'
	/** Drawbar, percussive and rock organs: through a rotating speaker. */
	| 'organ'
	/** The church organ: in a hall. */
	| 'pipeOrgan'
	/** Reeds a bellows or the breath blows: the reed organ, accordions, the harmonica. */
	| 'freeReed'
	/** Guitars and what is strummed like one: sitar, banjo, shamisen, koto. */
	| 'guitar'
	| 'bass'
	/** A bow on one instrument: violin to contrabass, tremolo strings, fiddle. */
	| 'bowed'
	/** Strings plucked one by one: pizzicato strings, the harp. */
	| 'plucked'
	/** String sections, real and synthesized, and the orchestra hit. */
	| 'ensemble'
	/** Choirs and the synthesizer sounds that stand for a singer. */
	| 'voice'
	| 'brass'
	/** Saxophones, reeds, flutes and pipes. */
	| 'wind'
	| 'lead'
	/** Pads and the synthesizer's effect sounds. */
	| 'pad'
	| 'other';

/** The first program of each run of one family, in order. */
const RUNS: readonly (readonly [number, Family])[] = [
	[0, 'piano'],
	[4, 'electricPiano'],
	[6, 'piano'],
	[8, 'mallets'],
	[16, 'organ'],
	[19, 'pipeOrgan'],
	[20, 'freeReed'],
	[24, 'guitar'],
	[32, 'bass'],
	[40, 'bowed'],
	[45, 'plucked'],
	[47, 'mallets'],
	[48, 'ensemble'],
	[52, 'voice'],
	[55, 'ensemble'],
	[56, 'brass'],
	[64, 'wind'],
	[80, 'lead'],
	[85, 'voice'],
	[86, 'lead'],
	[88, 'pad'],
	[91, 'voice'],
	[92, 'pad'],
	[104, 'guitar'],
	[108, 'mallets'],
	[109, 'wind'],
	[110, 'bowed'],
	[111, 'wind'],
	[112, 'mallets'],
	[119, 'other']
];

const FAMILIES: readonly Family[] = Array.from(
	{ length: 128 },
	(_, program) => RUNS.findLast(([first]) => first <= program)![1]
);

/** The family of a General MIDI program (0 to 127). */
export function familyOf(program: number): Family {
	return FAMILIES[program] ?? 'other';
}

/**
 * How a family's player sounds several notes written at one moment: a pick
 * strums them one after the other, hands strike keys (or pluck strings) a
 * few milliseconds apart, everything else starts them together.
 */
export type Touch = 'strummed' | 'struck' | 'together';

export function touchOf(family: Family): Touch {
	switch (family) {
		case 'guitar':
			return 'strummed';
		case 'piano':
		case 'electricPiano':
		case 'mallets':
		case 'plucked':
			return 'struck';
		default:
			return 'together';
	}
}

/**
 * Whether a family's notes are louder the harder each is played: an organ's
 * are not, nor those of reeds a bellows blows.
 */
export function touchSensitive(family: Family): boolean {
	return family !== 'organ' && family !== 'pipeOrgan' && family !== 'freeReed';
}
