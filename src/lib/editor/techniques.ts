// Playing techniques on the note at the caret (or its beat, for tapping):
// hammer-on/pull-off, slides, bends, vibrato, palm mute, harmonics, tapping,
// dead and ghost notes, let ring and accents. Each command is a toggle, as in
// Guitar Pro: applying what the note already has takes it off. Commands that
// take a variant (a slide kind, a bend preset...) replace another variant.
//
// alphaTab derives what links notes (a hammer-on's or a slide's destination)
// when the staff is finished, and drops the effect when there is no following
// note on the string; those commands do nothing on a note without one.

import * as alphaTab from '@coderline/alphatab';
import type { Command, Outcome, Target } from './commands';
import type { Beat, Note } from './model';

const { AccentuationType, BendType, HarmonicType, SlideInType, SlideOutType, VibratoType } =
	alphaTab.model;

export type SlideKind = 'shift' | 'legato' | 'outDown' | 'outUp' | 'inBelow' | 'inAbove';

/** Slide kinds and how Guitar Pro names them, in its menu's order. */
export const SLIDES: readonly { kind: SlideKind; label: string }[] = [
	{ kind: 'shift', label: 'Shift slide' },
	{ kind: 'legato', label: 'Legato slide' },
	{ kind: 'outDown', label: 'Slide out downwards' },
	{ kind: 'outUp', label: 'Slide out upwards' },
	{ kind: 'inBelow', label: 'Slide in from below' },
	{ kind: 'inAbove', label: 'Slide in from above' }
];

const SLIDE_OUT: Partial<Record<SlideKind, alphaTab.model.SlideOutType>> = {
	shift: SlideOutType.Shift,
	legato: SlideOutType.Legato,
	outDown: SlideOutType.OutDown,
	outUp: SlideOutType.OutUp
};

const SLIDE_IN: Partial<Record<SlideKind, alphaTab.model.SlideInType>> = {
	inBelow: SlideInType.IntoFromBelow,
	inAbove: SlideInType.IntoFromAbove
};

export type BendShape = 'bend' | 'bendRelease' | 'prebend' | 'prebendRelease';

export const BEND_SHAPES: readonly { shape: BendShape; label: string }[] = [
	{ shape: 'bend', label: 'Bend' },
	{ shape: 'bendRelease', label: 'Bend and release' },
	{ shape: 'prebend', label: 'Pre-bend' },
	// On a note tied from a bend, alphaTab draws and plays this as a release.
	{ shape: 'prebendRelease', label: 'Pre-bend and release' }
];

/** Bend amounts in quarter tones (alphaTab's unit): ¼, ½, full, 1½ and 2 tones. */
export const BEND_AMOUNTS: readonly { amount: number; label: string }[] = [
	{ amount: 1, label: '¼' },
	{ amount: 2, label: '½' },
	{ amount: 4, label: 'Full' },
	{ amount: 6, label: '1½' },
	{ amount: 8, label: '2' }
];

export interface BendSpec {
	shape: BendShape;
	/** Quarter tones. */
	amount: number;
}

export const DEFAULT_BEND: BendSpec = { shape: 'bend', amount: 4 };

/**
 * The bend points of a preset, as offset (0 to 60, the note's length) and
 * value (quarter tones). They are the shapes alphaTab keeps after finishing a
 * note and after a round trip through a Guitar Pro 7 file.
 */
export function bendPoints({ shape, amount }: BendSpec): [number, number][] {
	switch (shape) {
		case 'bend':
			return [
				[0, 0],
				[30, amount]
			];
		case 'bendRelease':
			return [
				[0, 0],
				[15, amount],
				[30, amount],
				[45, 0]
			];
		case 'prebend':
			return [
				[0, amount],
				[60, amount]
			];
		case 'prebendRelease':
			return [
				[0, amount],
				[30, 0]
			];
	}
}

/** The preset a note's bend matches; null without a bend or for another shape. */
export function bendOf(note: Note): BendSpec | null {
	const points = note.bendPoints;
	if (!note.hasBend || !points) return null;
	for (const { shape } of BEND_SHAPES) {
		for (const { amount } of BEND_AMOUNTS) {
			const preset = bendPoints({ shape, amount });
			if (
				preset.length === points.length &&
				preset.every(
					([offset, value], i) => points[i].offset === offset && points[i].value === value
				)
			) {
				return { shape, amount };
			}
		}
	}
	return null;
}

function setBend(note: Note, spec: BendSpec | null): void {
	note.bendPoints = null;
	note.maxBendPoint = null;
	note.bendType = BendType.None;
	if (!spec) return;
	// A custom bend: finishing the note names its type from the points (and the tie before it).
	for (const [offset, value] of bendPoints(spec)) {
		note.addBendPoint(new alphaTab.model.BendPoint(offset, value));
	}
}

export type HarmonicKind = 'natural' | 'artificial' | 'pinch' | 'tap' | 'semi';

export const HARMONICS: readonly { kind: HarmonicKind; label: string }[] = [
	{ kind: 'natural', label: 'Natural harmonic' },
	{ kind: 'artificial', label: 'Artificial harmonic' },
	{ kind: 'pinch', label: 'Pinch harmonic' },
	{ kind: 'tap', label: 'Tapped harmonic' },
	{ kind: 'semi', label: 'Semi-harmonic' }
];

const HARMONIC_TYPES: Record<HarmonicKind, alphaTab.model.HarmonicType> = {
	natural: HarmonicType.Natural,
	artificial: HarmonicType.Artificial,
	pinch: HarmonicType.Pinch,
	tap: HarmonicType.Tap,
	semi: HarmonicType.Semi
};

/**
 * Where a natural harmonic on this fret is touched, as alphaTab stores it
 * (its importers do the same): the node's position, rounded to the nodes that
 * sound; frets without a node take the 12th.
 */
export function naturalHarmonicValue(fret: number): number {
	switch (fret) {
		case 2:
			return 2.4;
		case 3:
			return 3.2;
		case 4:
		case 5:
		case 7:
		case 9:
		case 12:
		case 16:
		case 17:
		case 19:
		case 24:
			return fret;
		case 8:
			return 8.2;
		case 10:
			return 9.6;
		case 14:
		case 15:
			return 14.7;
		case 21:
		case 22:
			return 21.7;
		default:
			return 12;
	}
}

/** The frets an artificial (pinch, tapped, semi) harmonic sounds above the fretted note: an octave. */
export const ARTIFICIAL_HARMONIC_OFFSET = 12;

export function harmonicOf(note: Note): HarmonicKind | null {
	const entry = Object.entries(HARMONIC_TYPES).find(([, type]) => type === note.harmonicType);
	return entry ? (entry[0] as HarmonicKind) : null;
}

export type VibratoKind = 'slight' | 'wide';
export type AccentKind = 'normal' | 'heavy';

/** The note commands work on: the caret's; without one there is nothing to do. */
function onNote(change: (note: Note, target: Target) => boolean) {
	return (target: Target): Outcome => {
		if (!target.note) return false;
		return change(target.note, target) ? {} : false;
	};
}

/** A command that switches a boolean of the note at the caret. */
function noteToggle(field: 'isPalmMute' | 'isLetRing' | 'isDead' | 'isGhost') {
	return {
		run: onNote((note) => {
			note[field] = !note[field];
			return true;
		})
	};
}

/** Whether the note has a following note on its string for a link (alphaTab looks 3 bars ahead). */
function hasNextOnString(note: Note): boolean {
	return alphaTab.model.Note.nextNoteOnSameLine(note) !== null;
}

export const TECHNIQUE_COMMANDS = {
	/** Hammer-on or pull-off to the next note on the string. */
	hammer: {
		run: onNote((note) => {
			if (note.isHammerPullOrigin) {
				note.isHammerPullOrigin = false;
				return true;
			}
			if (!alphaTab.model.Note.findHammerPullDestination(note)) return false;
			note.isHammerPullOrigin = true;
			return true;
		})
	} satisfies Command,

	/**
	 * A slide: shift and legato slides go to the next note on the string;
	 * slides out of and into the note stand alone. A note can slide in and out.
	 */
	slide: {
		run(target: Target, kind: SlideKind) {
			return onNote((note) => {
				const into = SLIDE_IN[kind];
				if (into !== undefined) {
					note.slideInType = note.slideInType === into ? SlideInType.None : into;
					return true;
				}
				const out = SLIDE_OUT[kind];
				if (out === undefined) return false;
				if (note.slideOutType === out) {
					note.slideOutType = SlideOutType.None;
					return true;
				}
				if ((kind === 'shift' || kind === 'legato') && !hasNextOnString(note)) return false;
				note.slideOutType = out;
				return true;
			})(target);
		}
	} satisfies Command<SlideKind>,

	/**
	 * A bend from the presets. Without a preset: a full bend, or none when the
	 * note is bent. A preset the note already has takes the bend off; null always does.
	 */
	bend: {
		run(target: Target, spec: BendSpec | null | undefined) {
			return onNote((note) => {
				const current = note.hasBend;
				if (spec === null) {
					if (!current) return false;
					setBend(note, null);
					return true;
				}
				if (spec === undefined) {
					setBend(note, current ? null : DEFAULT_BEND);
					return true;
				}
				const same = bendOf(note);
				setBend(
					note,
					same && same.shape === spec.shape && same.amount === spec.amount ? null : spec
				);
				return true;
			})(target);
		}
	} satisfies Command<BendSpec | null | undefined>,

	vibrato: {
		run(target: Target, kind: VibratoKind) {
			return onNote((note) => {
				const type = kind === 'wide' ? VibratoType.Wide : VibratoType.Slight;
				note.vibrato = note.vibrato === type ? VibratoType.None : type;
				return true;
			})(target);
		}
	} satisfies Command<VibratoKind>,

	palmMute: noteToggle('isPalmMute'),
	letRing: noteToggle('isLetRing'),
	deadNote: noteToggle('isDead'),
	ghostNote: noteToggle('isGhost'),

	harmonic: {
		run(target: Target, kind: HarmonicKind) {
			return onNote((note) => {
				const type = HARMONIC_TYPES[kind];
				if (type === undefined) return false;
				if (note.harmonicType === type) {
					note.harmonicType = HarmonicType.None;
					note.harmonicValue = 0;
					return true;
				}
				note.harmonicType = type;
				note.harmonicValue =
					kind === 'natural' ? naturalHarmonicValue(note.fret) : ARTIFICIAL_HARMONIC_OFFSET;
				return true;
			})(target);
		}
	} satisfies Command<HarmonicKind>,

	accent: {
		run(target: Target, kind: AccentKind) {
			return onNote((note) => {
				const type = kind === 'heavy' ? AccentuationType.Heavy : AccentuationType.Normal;
				note.accentuated = note.accentuated === type ? AccentuationType.None : type;
				return true;
			})(target);
		}
	} satisfies Command<AccentKind>,

	/** Tapping (right hand): alphaTab keeps it on the beat. */
	tap: {
		run({ beat }: Target) {
			if (beat.isEmpty || beat.notes.length === 0) return false;
			beat.tap = !beat.tap;
			return {};
		}
	} satisfies Command
};

/**
 * What the caret's note and beat carry, as names the toolbar and the browser
 * tests read: "hammer", "slide:shift", "bend:bend:4", "vibrato:wide"...
 */
export function techniquesOf(beat: Beat, note: Note | null): string[] {
	const found: string[] = [];
	if (beat.tap) found.push('tap');
	if (!note) return found;
	if (note.isHammerPullOrigin) found.push('hammer');
	for (const { kind } of SLIDES) {
		if (SLIDE_OUT[kind] === note.slideOutType || SLIDE_IN[kind] === note.slideInType) {
			found.push(`slide:${kind}`);
		}
	}
	if (note.hasBend) {
		const bend = bendOf(note);
		found.push(bend ? `bend:${bend.shape}:${bend.amount}` : 'bend:custom');
	}
	if (note.vibrato === VibratoType.Slight) found.push('vibrato:slight');
	if (note.vibrato === VibratoType.Wide) found.push('vibrato:wide');
	if (note.isPalmMute) found.push('palmMute');
	const harmonic = harmonicOf(note);
	if (harmonic) found.push(`harmonic:${harmonic}`);
	if (note.isDead) found.push('dead');
	if (note.isGhost) found.push('ghost');
	if (note.isLetRing) found.push('letRing');
	if (note.accentuated === AccentuationType.Normal) found.push('accent:normal');
	if (note.accentuated === AccentuationType.Heavy) found.push('accent:heavy');
	return found;
}
