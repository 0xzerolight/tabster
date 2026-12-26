// Tuning presets for fretted instruments of 4 to 10 strings, as MIDI notes
// from the lowest string (the bottom line of the tab) to the highest, and the
// limits of a track's fields. Shared by the new-tab form, the editor's track
// dialog and the server's checks; no alphaTab here.

export interface TuningPreset {
	name: string;
	/** MIDI notes, lowest string first. */
	notes: number[];
}

export const MIN_STRINGS = 4;
export const MAX_STRINGS = 10;
export const MAX_CAPO = 24;
/** Longest track name. */
export const NAME_MAX_LENGTH = 100;
/** Longest title or artist of a new tab, as for an edited one. */
export const TITLE_MAX_LENGTH = 500;
/** The notes a custom tuning offers: C0 to C7. */
export const TUNING_RANGE = { min: 12, max: 96 } as const;

export const TUNING_PRESETS: Record<number, TuningPreset[]> = {
	4: [
		{ name: 'Bass standard', notes: [28, 33, 38, 43] },
		{ name: 'Bass drop D', notes: [26, 33, 38, 43] },
		{ name: 'Bass Eb standard', notes: [27, 32, 37, 42] },
		{ name: 'Bass D standard', notes: [26, 31, 36, 41] },
		{ name: 'Bass drop C', notes: [24, 31, 36, 41] },
		{ name: 'Bass B standard', notes: [23, 28, 33, 38] },
		{ name: 'Ukulele (G C E A)', notes: [67, 60, 64, 69] },
		{ name: 'Ukulele low G', notes: [55, 60, 64, 69] },
		{ name: 'Baritone ukulele', notes: [50, 55, 59, 64] },
		{ name: 'Tenor banjo', notes: [48, 55, 62, 69] },
		{ name: 'Mandolin', notes: [55, 62, 69, 76] }
	],
	5: [
		{ name: 'Bass B standard', notes: [23, 28, 33, 38, 43] },
		{ name: 'Bass high C', notes: [28, 33, 38, 43, 48] },
		{ name: 'Banjo open G', notes: [67, 50, 55, 59, 62] }
	],
	6: [
		{ name: 'E standard', notes: [40, 45, 50, 55, 59, 64] },
		{ name: 'Drop D', notes: [38, 45, 50, 55, 59, 64] },
		{ name: 'Eb standard', notes: [39, 44, 49, 54, 58, 63] },
		{ name: 'D standard', notes: [38, 43, 48, 53, 57, 62] },
		{ name: 'Drop C#', notes: [37, 44, 49, 54, 58, 63] },
		{ name: 'C# standard', notes: [37, 42, 47, 52, 56, 61] },
		{ name: 'Drop C', notes: [36, 43, 48, 53, 57, 62] },
		{ name: 'C standard', notes: [36, 41, 46, 51, 55, 60] },
		{ name: 'Drop B', notes: [35, 42, 47, 52, 56, 61] },
		{ name: 'B standard', notes: [35, 40, 45, 50, 54, 59] },
		{ name: 'Drop A', notes: [33, 40, 45, 50, 54, 59] },
		{ name: 'DADGAD', notes: [38, 45, 50, 55, 57, 62] },
		{ name: 'Open G', notes: [38, 43, 50, 55, 59, 62] },
		{ name: 'Open D', notes: [38, 45, 50, 54, 57, 62] },
		{ name: 'Open E', notes: [40, 47, 52, 56, 59, 64] },
		{ name: 'Open C', notes: [36, 43, 48, 55, 60, 64] },
		{ name: 'Bass 6-string', notes: [23, 28, 33, 38, 43, 48] }
	],
	7: [
		{ name: 'B standard', notes: [35, 40, 45, 50, 55, 59, 64] },
		{ name: 'Drop A', notes: [33, 40, 45, 50, 55, 59, 64] },
		{ name: 'A standard', notes: [33, 38, 43, 48, 53, 57, 62] }
	],
	8: [
		{ name: 'F# standard', notes: [30, 35, 40, 45, 50, 55, 59, 64] },
		{ name: 'Drop E', notes: [28, 35, 40, 45, 50, 55, 59, 64] }
	],
	9: [{ name: 'C# standard', notes: [25, 30, 35, 40, 45, 50, 55, 59, 64] }],
	10: [{ name: 'G# standard', notes: [20, 25, 30, 35, 40, 45, 50, 55, 59, 64] }]
};

/** The first preset of a string count: its standard tuning. */
export function standardTuning(strings: number): number[] {
	return [...(TUNING_PRESETS[strings]?.[0].notes ?? TUNING_PRESETS[6][0].notes)];
}

/** The preset with exactly these notes, if any. */
export function findPreset(notes: readonly number[]): TuningPreset | null {
	return (
		TUNING_PRESETS[notes.length]?.find(
			(preset) =>
				preset.notes.length === notes.length &&
				preset.notes.every((note, index) => note === notes[index])
		) ?? null
	);
}

/** Whether a General MIDI program is a bass (they default to 4 strings). */
export const isBassProgram = (program: number) => program >= 32 && program <= 39;

/**
 * The tunings alphaTab's Guitar Pro writer gives a staff without strings
 * (piano, voice), highest string first as alphaTab has them: Guitar Pro needs
 * a string and a fret on every note. A track's first staff gets six strings,
 * the others five (alphaTab's `Tuning.getDefaultTuningFor`).
 */
export const STAND_IN_TUNINGS = {
	first: [64, 59, 55, 50, 45, 40],
	other: [43, 38, 33, 28, 23]
} as const;

/**
 * The name Tabster gives a chosen tuning that equals a stand-in one. A Guitar
 * Pro file keeps a tuning's name, and alphaTab calls its stand-in "Guitar
 * Standard Tuning".
 */
export const CHOSEN_TUNING = 'E standard';

/** What says whether an alphaTab staff is fretted. */
export interface StaffShape {
	/** The staff's place in its track. */
	index: number;
	isPercussion: boolean;
	/** Highest string first; empty without strings. */
	tuning: readonly number[];
	/** What the file or alphaTab calls the tuning. */
	tuningName: string;
	/** Whether the file shows it as tablature; on a score that is drawn see player/notation.ts `hasTablature`. */
	showTablature: boolean;
	track: { playbackInfo: { program: number } };
}

/** Whether a General MIDI program is a guitar or a bass. */
export const isGuitarOrBass = (program: number) => program >= 24 && program <= 39;

/**
 * Whether a staff has strings to draw as tablature and to edit: not
 * percussion, with a tuning, on a guitar or a bass. On another instrument the
 * tuning must have the name of a chosen one, or the file show tablature:
 * Guitar Pro keeps a tuning on every singer and violin. And it must not be
 * the stand-in one of a staff without strings that went through a Guitar Pro
 * file (the editor saves one).
 */
export function isFretted(staff: StaffShape): boolean {
	if (staff.isPercussion || staff.tuning.length === 0) return false;
	const { program } = staff.track.playbackInfo;
	if (isGuitarOrBass(program) || staff.tuningName === CHOSEN_TUNING) return true;
	return staff.showTablature && !isStandIn(program, staff.tuning, staff.index);
}

/**
 * Whether a tuning (highest string first) is the one a staff without strings
 * gets in a Guitar Pro file: the staff's instrument and its place in the track.
 */
export function isStandIn(program: number, tuning: readonly number[], index: number): boolean {
	if (isGuitarOrBass(program)) return false;
	const standIn = index === 0 ? STAND_IN_TUNINGS.first : STAND_IN_TUNINGS.other;
	return tuning.length === standIn.length && tuning.every((note, at) => note === standIn[at]);
}
