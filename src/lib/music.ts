// Names for notes, tunings and General MIDI instruments, and the limits of
// time signatures and tempo. Shared by the server (track metadata, checks) and
// the browser (labels, forms); no alphaTab here, so the library page stays light.

/** Pitch-class spelling of note names, as alphaTab spells them. */
const NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Pitch-class spelling of tuning roots, as guitarists say them: "C# Standard", "Drop C#". */
const ROOT_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const pitchClass = (midi: number) => ((midi % 12) + 12) % 12;

/** MIDI note number to a note name with octave: 40 is "E2", 63 is "Eb4". */
export function noteName(midi: number): string {
	return `${NOTE_NAMES[pitchClass(midi)]}${Math.floor(midi / 12) - 1}`;
}

/** A pitch class (or any MIDI note) as guitarists name tuning roots and chords: "C#", "Eb", "F#". */
export function pitchClassName(midi: number): string {
	return ROOT_NAMES[pitchClass(midi)];
}

/** Strips the octave: "Eb4" is "Eb". */
export function noteLetter(name: string): string {
	return name.replace(/-?\d+$/, '');
}

interface TuningShape {
	/** Semitones between neighbouring strings, lowest pair first. */
	intervals: number[];
	/** Names the tuning from its strings (lowest first). */
	name: (strings: number[]) => string;
}

const root = pitchClassName;

// "Standard" is named after the string that plays the part of a guitar's low E
// (the second string of a 5-string bass or a 7-string guitar), so a 7-string in
// standard tuning is "E Standard" like a 6-string.
const standard = (eString: number) => (strings: number[]) => `${root(strings[eString])} Standard`;
const drop = (strings: number[]) => `Drop ${root(strings[0])}`;

const SHAPES: TuningShape[] = [
	{ intervals: [5, 5, 5], name: standard(0) },
	// B E A D G, or E A D G C (a bass with a high C): from about a bass's low E
	// upwards the lowest string is the E string itself.
	{
		intervals: [5, 5, 5, 5],
		name: (strings) => standard(strings[0] >= 26 ? 0 : 1)(strings)
	},
	{ intervals: [5, 5, 5, 5, 5], name: standard(1) },
	{ intervals: [5, 5, 5, 4, 5], name: standard(0) },
	{ intervals: [5, 5, 5, 5, 4, 5], name: standard(1) },
	{ intervals: [5, 5, 5, 5, 5, 4, 5], name: standard(2) },
	{ intervals: [7, 5, 5], name: drop },
	{ intervals: [7, 5, 5, 5], name: drop },
	{ intervals: [7, 5, 5, 4, 5], name: drop },
	{ intervals: [7, 5, 5, 5, 4, 5], name: drop },
	{ intervals: [7, 5, 5, 5, 5, 4, 5], name: drop },
	// DADGAD and its transpositions, named by their letters.
	{
		intervals: [7, 5, 5, 2, 5],
		name: (strings) => strings.map((midi) => NOTE_NAMES[pitchClass(midi)]).join('')
	},
	// Open D (D A D F# A D), Open E, ...
	{ intervals: [7, 5, 4, 3, 5], name: (strings) => `Open ${root(strings[0])}` },
	// Open G (D G D G B D), Open A, ...
	{ intervals: [5, 7, 5, 4, 3], name: (strings) => `Open ${root(strings[1])}` },
	// Open C (C G C G C E)
	{ intervals: [7, 5, 7, 5, 4], name: (strings) => `Open ${root(strings[0])}` }
];

/**
 * A human name for a tuning given as MIDI notes from the lowest string to the
 * highest: "E Standard", "Eb Standard", "Drop D", "DADGAD", "Open G". Null when
 * the tuning is not one of the recognised shapes.
 */
export function tuningName(strings: number[]): string | null {
	if (strings.length < 2) return null;
	const intervals = strings.slice(1).map((midi, index) => midi - strings[index]);
	const shape = SHAPES.find(
		(candidate) =>
			candidate.intervals.length === intervals.length &&
			candidate.intervals.every((interval, index) => interval === intervals[index])
	);
	return shape ? shape.name(strings) : null;
}

/** The General MIDI program names, by program number. */
export const GM_PROGRAMS = [
	'Acoustic Grand Piano',
	'Bright Acoustic Piano',
	'Electric Grand Piano',
	'Honky-tonk Piano',
	'Electric Piano 1',
	'Electric Piano 2',
	'Harpsichord',
	'Clavinet',
	'Celesta',
	'Glockenspiel',
	'Music Box',
	'Vibraphone',
	'Marimba',
	'Xylophone',
	'Tubular Bells',
	'Dulcimer',
	'Drawbar Organ',
	'Percussive Organ',
	'Rock Organ',
	'Church Organ',
	'Reed Organ',
	'Accordion',
	'Harmonica',
	'Tango Accordion',
	'Acoustic Guitar (nylon)',
	'Acoustic Guitar (steel)',
	'Electric Guitar (jazz)',
	'Electric Guitar (clean)',
	'Electric Guitar (muted)',
	'Overdriven Guitar',
	'Distortion Guitar',
	'Guitar Harmonics',
	'Acoustic Bass',
	'Electric Bass (finger)',
	'Electric Bass (pick)',
	'Fretless Bass',
	'Slap Bass 1',
	'Slap Bass 2',
	'Synth Bass 1',
	'Synth Bass 2',
	'Violin',
	'Viola',
	'Cello',
	'Contrabass',
	'Tremolo Strings',
	'Pizzicato Strings',
	'Orchestral Harp',
	'Timpani',
	'String Ensemble 1',
	'String Ensemble 2',
	'Synth Strings 1',
	'Synth Strings 2',
	'Choir Aahs',
	'Voice Oohs',
	'Synth Voice',
	'Orchestra Hit',
	'Trumpet',
	'Trombone',
	'Tuba',
	'Muted Trumpet',
	'French Horn',
	'Brass Section',
	'Synth Brass 1',
	'Synth Brass 2',
	'Soprano Sax',
	'Alto Sax',
	'Tenor Sax',
	'Baritone Sax',
	'Oboe',
	'English Horn',
	'Bassoon',
	'Clarinet',
	'Piccolo',
	'Flute',
	'Recorder',
	'Pan Flute',
	'Blown Bottle',
	'Shakuhachi',
	'Whistle',
	'Ocarina',
	'Lead 1 (square)',
	'Lead 2 (sawtooth)',
	'Lead 3 (calliope)',
	'Lead 4 (chiff)',
	'Lead 5 (charang)',
	'Lead 6 (voice)',
	'Lead 7 (fifths)',
	'Lead 8 (bass + lead)',
	'Pad 1 (new age)',
	'Pad 2 (warm)',
	'Pad 3 (polysynth)',
	'Pad 4 (choir)',
	'Pad 5 (bowed)',
	'Pad 6 (metallic)',
	'Pad 7 (halo)',
	'Pad 8 (sweep)',
	'FX 1 (rain)',
	'FX 2 (soundtrack)',
	'FX 3 (crystal)',
	'FX 4 (atmosphere)',
	'FX 5 (brightness)',
	'FX 6 (goblins)',
	'FX 7 (echoes)',
	'FX 8 (sci-fi)',
	'Sitar',
	'Banjo',
	'Shamisen',
	'Koto',
	'Kalimba',
	'Bagpipe',
	'Fiddle',
	'Shanai',
	'Tinkle Bell',
	'Agogo',
	'Steel Drums',
	'Woodblock',
	'Taiko Drum',
	'Melodic Tom',
	'Synth Drum',
	'Reverse Cymbal',
	'Guitar Fret Noise',
	'Breath Noise',
	'Seashore',
	'Bird Tweet',
	'Telephone Ring',
	'Helicopter',
	'Applause',
	'Gunshot'
];

/** The General MIDI families, eight programs each. */
const GM_FAMILIES = [
	'Piano',
	'Chromatic Percussion',
	'Organ',
	'Guitar',
	'Bass',
	'Strings',
	'Ensemble',
	'Brass',
	'Reed',
	'Pipe',
	'Synth Lead',
	'Synth Pad',
	'Synth Effects',
	'Ethnic',
	'Percussive',
	'Sound Effects'
];

const clampProgram = (program: number) => Math.min(127, Math.max(0, Math.trunc(program) || 0));

/** "Overdriven Guitar", "Electric Bass (finger)", "Drums". */
export function instrumentName(program: number, isPercussion: boolean): string {
	return isPercussion ? 'Drums' : GM_PROGRAMS[clampProgram(program)];
}

/** "Guitar", "Bass", "Drums", "Piano", ... */
export function instrumentFamily(program: number, isPercussion: boolean): string {
	return isPercussion ? 'Drums' : GM_FAMILIES[clampProgram(program) >> 3];
}

/** An instrument family as the library filters by it. */
export interface InstrumentFamily {
	/** For URLs: "guitar", "chromatic-percussion". */
	slug: string;
	name: string;
	/** Its General MIDI programs, first and last; null for drums (percussion tracks). */
	programs: [number, number] | null;
}

const slug = (name: string) => name.toLowerCase().replace(/\s+/g, '-');

/** Drums, then the General MIDI families in program order. */
export const INSTRUMENT_FAMILIES: readonly InstrumentFamily[] = [
	{ slug: 'drums', name: 'Drums', programs: null },
	...GM_FAMILIES.map((name, index): InstrumentFamily => ({
		slug: slug(name),
		name,
		programs: [index * 8, index * 8 + 7]
	}))
];

export function familyBySlug(value: string): InstrumentFamily | null {
	return INSTRUMENT_FAMILIES.find((family) => family.slug === value) ?? null;
}

/** The family a track belongs to, by its index in INSTRUMENT_FAMILIES. */
export function familyIndex(program: number, isPercussion: boolean): number {
	return isPercussion ? 0 : (clampProgram(program) >> 3) + 1;
}

export interface TimeSignature {
	numerator: number;
	denominator: number;
}

export const DENOMINATORS = [1, 2, 4, 8, 16, 32] as const;
export const MAX_NUMERATOR = 32;

export function validTimeSignature({ numerator, denominator }: TimeSignature): boolean {
	return (
		Number.isInteger(numerator) &&
		numerator >= 1 &&
		numerator <= MAX_NUMERATOR &&
		(DENOMINATORS as readonly number[]).includes(denominator)
	);
}

/** Beats per minute (quarter notes) a tempo may have. */
export const TEMPO_LIMITS = { min: 20, max: 400 } as const;
