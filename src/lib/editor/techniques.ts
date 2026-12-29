// Playing techniques on the note at the caret (hammer-on/pull-off, slides,
// bends, vibrato, palm mute, harmonics, dead and ghost notes, let ring,
// accents, staccato, trills) or on its beat (tapping, grace notes, tremolo
// picking, pick strokes, strums). Each command is a toggle, as in
// Guitar Pro: applying what the note already has takes it off. Commands that
// take a variant (a slide kind, a bend preset...) replace another variant.
// Palm mute and let ring go on every note of the beat.
//
// alphaTab derives what links notes (a hammer-on's or a slide's destination)
// when the staff is finished, and drops the effect when there is no following
// note on the string; those commands do nothing on a note without one.

import * as alphaTab from '@coderline/alphatab';
import type { Command, Target } from './commands';
import { Duration, plainRhythm, type Beat, type Note, type Staff } from './model';

const {
	AccentuationType,
	BendType,
	BrushType,
	GraceType,
	HarmonicType,
	PickStroke,
	SlideInType,
	SlideOutType,
	VibratoType
} = alphaTab.model;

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

/** The notes a tremolo-picked beat repeats in: the three speeds a Guitar Pro file can say. */
export const TREMOLOS = [Duration.Eighth, Duration.Sixteenth, Duration.ThirtySecond] as const;
export type TremoloSpeed = (typeof TREMOLOS)[number];

export type StrokeDirection = 'down' | 'up';

const PICK_STROKES: Record<StrokeDirection, alphaTab.model.PickStroke> = {
	down: PickStroke.Down,
	up: PickStroke.Up
};

const STRUMS: Record<StrokeDirection, alphaTab.model.BrushType> = {
	down: BrushType.BrushDown,
	up: BrushType.BrushUp
};

/** The ticks a strum takes from its first string to its last: Guitar Pro's usual 32nd-note brush. */
const STRUM_TICKS = 60;

/** How many frets above the note a trill goes: a half tone, a whole tone, three half tones. */
export const TRILLS = [1, 2, 3] as const;

/** How many frets above its own the note's trill goes. */
const trillFrets = (note: Note) => note.trillFret - note.fret;

/** Lets a note trill with the fret `frets` above its own (alphaTab keeps the pitch of that fret). */
function setTrill(note: Note, frets: number): void {
	note.trillValue = note.stringTuning + note.fret + frets;
	// The speed a Guitar Pro 7 file is read with: it does not say one.
	note.trillSpeed = Duration.Sixteenth;
}

/** Changes a note's fret, and its string if one is given; a trill stays as many frets above it. */
export function setFretOf(note: Note, fret: number, string = note.string): void {
	const trill = note.isTrill ? trillFrets(note) : null;
	note.string = string;
	note.fret = fret;
	if (trill !== null) setTrill(note, trill);
	// A natural harmonic is drawn and played at its node, which follows the fret.
	if (note.harmonicType === HarmonicType.Natural) note.harmonicValue = naturalHarmonicValue(fret);
}

/** Runs a change of the staff's tuning or capo; every trill stays at its fret. */
export function keepTrillFrets(staff: Staff, retune: () => void): void {
	const trills = staff.bars
		.flatMap((bar) => bar.voices.flatMap((voice) => voice.beats.flatMap((beat) => beat.notes)))
		.filter((note) => note.isTrill)
		.map((note) => ({ note, fret: note.trillFret }));
	retune();
	for (const { note, fret } of trills) note.trillValue = note.stringTuning + fret;
}

export type VibratoKind = 'slight' | 'wide';
export type AccentKind = 'normal' | 'heavy';

const VIBRATOS: Record<VibratoKind, alphaTab.model.VibratoType> = {
	slight: VibratoType.Slight,
	wide: VibratoType.Wide
};

const ACCENTS: Record<AccentKind, alphaTab.model.AccentuationType> = {
	normal: AccentuationType.Normal,
	heavy: AccentuationType.Heavy
};

/** Something a note or a beat (`T`) is given, or loses when it has it. */
interface Toggle<T, A> {
	has(on: T, arg: A): boolean;
	/** Whether one without it can be given it (default: yes). */
	can?(on: T, arg: A): boolean;
	/** `give` is false to take it off. */
	set(on: T, give: boolean, arg: A, target: Target): void;
}

/** Gives it to a note or beat, or takes it off; whether that changed anything. */
function toggle<T, A>(what: Toggle<T, A>, on: T, arg: A, target: Target): boolean {
	const give = !what.has(on, arg);
	if (give && what.can && !what.can(on, arg)) return false;
	what.set(on, give, arg, target);
	return true;
}

/** A command on a note; without one there is nothing to do. */
function onNote<A = undefined>(what: Toggle<Note, A>, each: 'note' | 'chord' = 'note'): Command<A> {
	return {
		each,
		has: ({ note }, arg) => note !== null && what.has(note, arg),
		run: (target, arg) =>
			target.note !== null && toggle(what, target.note, arg, target) ? {} : false
	};
}

/** A command on a beat; one without notes has nothing to play that way. */
function onBeat<A = undefined>(what: Toggle<Beat, A>): Command<A> {
	return {
		each: 'beat',
		has: ({ beat }, arg) => what.has(beat, arg),
		run: (target, arg) =>
			target.beat.notes.length > 0 && toggle(what, target.beat, arg, target) ? {} : false
	};
}

/** A command that switches a boolean of the note. */
function noteToggle(
	field: 'isPalmMute' | 'isLetRing' | 'isDead' | 'isGhost' | 'isStaccato',
	each?: 'chord'
) {
	return onNote(
		{
			has: (note) => note[field],
			set: (note, give) => {
				note[field] = give;
			}
		},
		each
	);
}

/**
 * Whether a link from a note to a later one stays: alphaTab searches three bars
 * for it, but while it finishes a bar the next one is known by its first beat only.
 */
const inReach = ({ beat }: Note, to: Note | null) =>
	to !== null &&
	(to.beat.voice === beat.voice ||
		(to.beat.index === 0 && to.beat.voice.bar.index === beat.voice.bar.index + 1));

/** Whether the note has a following note on its string for a slide. */
const hasNextOnString = (note: Note) => inReach(note, alphaTab.model.Note.nextNoteOnSameLine(note));

const canHammer = (note: Note) =>
	inReach(note, alphaTab.model.Note.findHammerPullDestination(note));

/** Whether the slide goes to the next note on the string. */
const linksNotes = (kind: SlideKind) => kind === 'shift' || kind === 'legato';

/** One string struck is no strum. */
const canStrum = (beat: Beat) => beat.notes.length > 1;

export const TECHNIQUE_COMMANDS = {
	/** Hammer-on or pull-off to the next note on the string. */
	hammer: onNote({
		has: (note) => note.isHammerPullOrigin,
		can: canHammer,
		set: (note, give) => {
			note.isHammerPullOrigin = give;
		}
	}),

	/**
	 * A slide: shift and legato slides go to the next note on the string;
	 * slides out of and into the note stand alone. A note can slide in and out.
	 */
	slide: onNote<SlideKind>({
		has: (note, kind) =>
			note.slideInType === SLIDE_IN[kind] || note.slideOutType === SLIDE_OUT[kind],
		can: (note, kind) => !linksNotes(kind) || hasNextOnString(note),
		set: (note, give, kind) => {
			const into = SLIDE_IN[kind];
			const out = SLIDE_OUT[kind];
			if (into !== undefined) note.slideInType = give ? into : SlideInType.None;
			if (out !== undefined) note.slideOutType = give ? out : SlideOutType.None;
		}
	}),

	/**
	 * A bend from the presets. Without a preset: a full bend, or none when the
	 * note is bent. A preset the note already has takes the bend off; null always does.
	 */
	bend: onNote<BendSpec | null | undefined>({
		has: (note, spec) => {
			if (!spec) return spec === undefined && note.hasBend;
			const own = bendOf(note);
			return own?.shape === spec.shape && own.amount === spec.amount;
		},
		can: (note, spec) => spec !== null || note.hasBend,
		set: (note, give, spec = DEFAULT_BEND) => setBend(note, give ? spec : null)
	}),

	vibrato: onNote<VibratoKind>({
		has: (note, kind) => note.vibrato === VIBRATOS[kind],
		set: (note, give, kind) => {
			note.vibrato = give ? VIBRATOS[kind] : VibratoType.None;
		}
	}),

	palmMute: noteToggle('isPalmMute', 'chord'),
	letRing: noteToggle('isLetRing', 'chord'),
	deadNote: noteToggle('isDead'),
	ghostNote: noteToggle('isGhost'),

	harmonic: onNote<HarmonicKind>({
		has: (note, kind) => note.harmonicType === HARMONIC_TYPES[kind],
		set: (note, give, kind) => {
			note.harmonicType = give ? HARMONIC_TYPES[kind] : HarmonicType.None;
			if (!give) note.harmonicValue = 0;
			else if (kind === 'natural') note.harmonicValue = naturalHarmonicValue(note.fret);
			else note.harmonicValue = ARTIFICIAL_HARMONIC_OFFSET;
		}
	}),

	accent: onNote<AccentKind>({
		has: (note, kind) => note.accentuated === ACCENTS[kind],
		set: (note, give, kind) => {
			note.accentuated = give ? ACCENTS[kind] : AccentuationType.None;
		}
	}),

	/** Tapping (right hand): alphaTab keeps it on the beat. */
	tap: onBeat({
		has: (beat) => beat.tap,
		set: (beat, give) => {
			beat.tap = give;
		}
	}),

	/**
	 * A grace note: the beat takes no time of its own and is played quickly
	 * just before the next one. alphaTab sets its length; made a plain beat
	 * again, it gets the rhythm in use.
	 */
	graceNote: onBeat({
		has: (beat) => beat.graceType !== GraceType.None,
		set: (beat, give, _, { rhythm }) => {
			beat.graceType = give ? GraceType.BeforeBeat : GraceType.None;
			Object.assign(beat, give ? plainRhythm(Duration.Eighth) : rhythm);
		}
	}),

	/** Tremolo picking: the beat's notes struck over and over, in the given notes. */
	tremolo: onBeat<TremoloSpeed>({
		has: (beat, speed) => beat.tremoloPicking?.marks === TREMOLOS.indexOf(speed) + 1,
		set: (beat, give, speed) => {
			beat.tremoloPicking = undefined;
			if (!give) return;
			beat.tremoloPicking = new alphaTab.model.TremoloPickingEffect();
			beat.tremoloPicking.marks = TREMOLOS.indexOf(speed) + 1;
		}
	}),

	/** Which way the pick strikes the beat. */
	pickStroke: onBeat<StrokeDirection>({
		has: (beat, direction) => beat.pickStroke === PICK_STROKES[direction],
		set: (beat, give, direction) => {
			beat.pickStroke = give ? PICK_STROKES[direction] : PickStroke.None;
		}
	}),

	/** A chord struck string after string: down from the lowest, up from the highest. */
	strum: onBeat<StrokeDirection>({
		has: (beat, direction) => beat.brushType === STRUMS[direction],
		can: canStrum,
		set: (beat, give, direction) => {
			beat.brushType = give ? STRUMS[direction] : BrushType.None;
			beat.brushDuration = give ? STRUM_TICKS : 0;
		}
	}),

	/** Played short. */
	staccato: noteToggle('isStaccato'),

	/** A trill: the note and the one some frets above it, turn about. */
	trill: onNote<number>({
		has: (note, frets) => note.isTrill && trillFrets(note) === frets,
		set: (note, give, frets) => {
			if (give) setTrill(note, frets);
			else note.trillValue = -1;
		}
	})
};

/**
 * What a note and its beat carry, as names the toolbar and the browser tests
 * read: "hammer", "slide:shift", "bend:bend:4", "vibrato:wide"...
 */
export function techniquesOf(beat: Beat, note: Note | null): string[] {
	return [...beatTechniques(beat), ...(note ? noteTechniques(note) : [])];
}

function beatTechniques(beat: Beat): string[] {
	const found: string[] = [];
	if (beat.tap) found.push('tap');
	if (beat.graceType !== GraceType.None) found.push('grace');
	const tremolo = TREMOLOS[(beat.tremoloPicking?.marks ?? 0) - 1];
	if (tremolo) found.push(`tremolo:${tremolo}`);
	for (const direction of ['down', 'up'] as const) {
		if (beat.pickStroke === PICK_STROKES[direction]) found.push(`stroke:${direction}`);
		if (beat.brushType === STRUMS[direction]) found.push(`strum:${direction}`);
	}
	return found;
}

function noteTechniques(note: Note): string[] {
	const found: string[] = [];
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
	if (note.isStaccato) found.push('staccato');
	if (note.isTrill) found.push(`trill:${trillFrets(note)}`);
	if (note.accentuated === AccentuationType.Normal) found.push('accent:normal');
	if (note.accentuated === AccentuationType.Heavy) found.push('accent:heavy');
	return found;
}

/** What goes on every note of a beat at once (see TECHNIQUE_COMMANDS). */
const ON_CHORDS = ['palmMute', 'letRing'];

/** What the caret's note and beat carry; what goes on whole chords, when every note of the beat has it. */
export function techniquesAt(beat: Beat, note: Note | null): string[] {
	const notes = beat.notes.map(noteTechniques);
	const whole = ON_CHORDS.filter(
		(name) => notes.length > 0 && notes.every((names) => names.includes(name))
	);
	const own = techniquesOf(beat, note).filter(
		(name) => !ON_CHORDS.includes(name) || whole.includes(name)
	);
	return [...new Set([...own, ...whole])];
}

/** The techniques that all of them have, but for those that cannot take one. */
function shared<T>(
	all: T[],
	techniques: (on: T) => string[],
	takes: (on: T, name: string) => boolean
): string[] {
	const found = all.map((on) => ({ on, names: techniques(on) }));
	return [...new Set(found.flatMap(({ names }) => names))].filter((name) =>
		found.every(({ on, names }) => names.includes(name) || !takes(on, name))
	);
}

/** What the notes of all these beats carry: those a command would take off. */
export function sharedTechniques(beats: Beat[]): string[] {
	const played = beats.filter((beat) => beat.notes.length > 0);
	return [
		...shared(played, beatTechniques, (beat, name) => !name.startsWith('strum:') || canStrum(beat)),
		...shared(
			played.flatMap((beat) => beat.notes),
			noteTechniques,
			(note, name) => {
				if (name === 'hammer') return canHammer(note);
				return !['slide:shift', 'slide:legato'].includes(name) || hasNextOnString(note);
			}
		)
	];
}
