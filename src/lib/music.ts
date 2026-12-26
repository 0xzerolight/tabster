// Names for notes, tunings and General MIDI instruments, and the limits of
// time signatures and tempo. Shared by the server (track metadata, checks) and
// the browser (labels, forms); no alphaTab here, so the library page stays light.

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
/** A note on its own, and the root of a tuning, as guitarists mostly say them: "C#", "Eb". */
const ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const pitchClass = (midi: number) => ((midi % 12) + 12) % 12;

/** MIDI note number to a note name with octave: 40 is "E2", 63 is "Eb4". */
export function noteName(midi: number): string {
	return spell(midi, ROOTS);
}

const spell = (midi: number, names: string[]) =>
	`${names[pitchClass(midi)]}${Math.floor(midi / 12) - 1}`;

/** The MIDI note number of a note name with octave, spelt with a sharp or a flat; NaN for other text. */
export function noteNumber(name: string): number {
	const letter = noteLetter(name);
	const step = Math.max(SHARPS.indexOf(letter), FLATS.indexOf(letter));
	return step === -1 ? NaN : (Number(name.slice(letter.length)) + 1) * 12 + step;
}

/** A pitch class (or any MIDI note) as guitarists name tuning roots and chords: "C#", "Eb", "F#". */
export function pitchClassName(midi: number): string {
	return ROOTS[pitchClass(midi)];
}

/** Strips the octave: "Eb4" is "Eb". */
export function noteLetter(name: string): string {
	return name.replace(/-?\d+$/, '');
}

interface TuningShape {
	/** Semitones between neighbouring strings, lowest pair first. */
	intervals: number[];
	/** The string the tuning is named after, counted from the lowest. */
	root: number | ((lowest: number) => number);
	/** The tuning's name from its root's, and its strings' letters. */
	name: (root: string, letters: string[]) => string;
}

const standard = (root: string) => `${root} Standard`;
const drop = (root: string) => `Drop ${root}`;
const open = (root: string) => `Open ${root}`;

// "Standard" is named after the string that plays the part of a guitar's low E
// (the second string of a 5-string bass or a 7-string guitar), so a 7-string in
// standard tuning is "E Standard" like a 6-string.
const SHAPES: TuningShape[] = [
	{ intervals: [5, 5, 5], root: 0, name: standard },
	// B E A D G, or E A D G C (a bass with a high C): from about a bass's low E
	// upwards the lowest string is the E string itself.
	{ intervals: [5, 5, 5, 5], root: (lowest) => (lowest >= 26 ? 0 : 1), name: standard },
	{ intervals: [5, 5, 5, 5, 5], root: 1, name: standard },
	{ intervals: [5, 5, 5, 4, 5], root: 0, name: standard },
	{ intervals: [5, 5, 5, 5, 4, 5], root: 1, name: standard },
	{ intervals: [5, 5, 5, 5, 5, 4, 5], root: 2, name: standard },
	{ intervals: [5, 5, 5, 5, 5, 5, 4, 5], root: 3, name: standard },
	{ intervals: [5, 5, 5, 5, 5, 5, 5, 4, 5], root: 4, name: standard },
	{ intervals: [7, 5, 5], root: 0, name: drop },
	{ intervals: [7, 5, 5, 5], root: 0, name: drop },
	{ intervals: [7, 5, 5, 4, 5], root: 0, name: drop },
	{ intervals: [7, 5, 5, 5, 4, 5], root: 0, name: drop },
	{ intervals: [7, 5, 5, 5, 5, 4, 5], root: 0, name: drop },
	// DADGAD and its transpositions, named by their letters.
	{ intervals: [7, 5, 5, 2, 5], root: 0, name: (_, letters) => letters.join('') },
	// Open D (D A D F# A D), Open E, ...
	{ intervals: [7, 5, 4, 3, 5], root: 0, name: open },
	// Open G (D G D G B D), Open A, ...
	{ intervals: [5, 7, 5, 4, 3], root: 1, name: open },
	// Open C (C G C G C E)
	{ intervals: [7, 5, 7, 5, 4], root: 0, name: open }
];

/** The shape of a tuning and the name of its root; null when it is not a recognised one. */
function shapeOf(strings: readonly number[]): { shape: TuningShape; root: string } | null {
	const intervals = strings.slice(1).map((midi, index) => midi - strings[index]);
	const shape = SHAPES.find(
		(candidate) =>
			candidate.intervals.length === intervals.length &&
			candidate.intervals.every((interval, index) => interval === intervals[index])
	);
	if (!shape) return null;
	const at = typeof shape.root === 'number' ? shape.root : shape.root(strings[0]);
	return { shape, root: pitchClassName(strings[at]) };
}

/**
 * Names the notes of a tuning (its strings as MIDI notes, lowest first) with
 * their octave, spelt as its own name is: all sharps in Drop C#, all flats in
 * Eb Standard. A root without either goes by its key: D, E, A and B have
 * sharps, C, F and G flats. A tuning without a name has notes as on their own.
 */
export function tuningNoteName(strings: readonly number[]): (midi: number) => string {
	const root = shapeOf(strings)?.root;
	const names = !root ? ROOTS : /#|^[DEAB]$/.test(root) ? SHARPS : FLATS;
	return (midi) => spell(midi, names);
}

/**
 * A human name for a tuning given as MIDI notes from the lowest string to the
 * highest: "E Standard", "Eb Standard", "Drop D", "DADGAD", "Open G". Null when
 * the tuning is not one of the recognised shapes.
 */
export function tuningName(strings: readonly number[]): string | null {
	const found = shapeOf(strings);
	if (!found) return null;
	const name = tuningNoteName(strings);
	return found.shape.name(
		found.root,
		strings.map((midi) => noteLetter(name(midi)))
	);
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

const VOCALS = 'Vocals';

/**
 * Whether a track is a singer's: MIDI has no program for one, so files give
 * the part a saxophone, a flute or a trumpet, and only its name tells. The
 * library's filter asks the same in SQL (server/tabs.ts).
 */
function isVocals(program: number, isPercussion: boolean, name: string): boolean {
	const fretted = clampProgram(program) >= 24 && clampProgram(program) <= 39;
	return !isPercussion && !fretted && /vocal|voice/i.test(name);
}

/** "Overdriven Guitar", "Electric Bass (finger)", "Drums"; "Vocals" where the track's `name` says so. */
export function instrumentName(program: number, isPercussion: boolean, name = ''): string {
	if (isVocals(program, isPercussion, name)) return VOCALS;
	return isPercussion ? 'Drums' : GM_PROGRAMS[clampProgram(program)];
}

/** "Guitar", "Bass", "Drums", "Piano", ...; "Vocals" where the track's `name` says so. */
export function instrumentFamily(program: number, isPercussion: boolean, name = ''): string {
	return INSTRUMENT_FAMILIES[familyIndex(program, isPercussion, name)].name;
}

/** An instrument family as the library filters by it. */
export interface InstrumentFamily {
	/** For URLs: "guitar", "chromatic-percussion". */
	slug: string;
	name: string;
	/** Its General MIDI programs, first and last; null for drums (percussion tracks) and vocals (tracks named so). */
	programs: [number, number] | null;
}

const slug = (name: string) => name.toLowerCase().replace(/\s+/g, '-');

/** Drums, then the General MIDI families in program order, then vocals. */
export const INSTRUMENT_FAMILIES: readonly InstrumentFamily[] = [
	{ slug: 'drums', name: 'Drums', programs: null },
	...GM_FAMILIES.map((name, index): InstrumentFamily => ({
		slug: slug(name),
		name,
		programs: [index * 8, index * 8 + 7]
	})),
	{ slug: slug(VOCALS), name: VOCALS, programs: null }
];

export function familyBySlug(value: string): InstrumentFamily | null {
	return INSTRUMENT_FAMILIES.find((family) => family.slug === value) ?? null;
}

/** The family a track belongs to, by its index in INSTRUMENT_FAMILIES. */
export function familyIndex(program: number, isPercussion: boolean, name = ''): number {
	if (isVocals(program, isPercussion, name)) return INSTRUMENT_FAMILIES.length - 1;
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
