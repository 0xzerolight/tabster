// The editing commands: plain functions on alphaTab's model at the caret.
//
// A command gets a `Target` (the score, the caret and what is under it) and
// an argument, changes the model in place and returns an `Outcome`: false
// when there was nothing to do (no undo step is made), otherwise where the
// caret goes. It does not finish the score, redraw or record undo: `Editor.run`
// copies the bars around the caret first, runs the command, finishes the
// staff (`refinish`) and records the before and after copies as one undo step.
//
// A command with `each` also works on a selection: `Editor` runs it on every
// note or beat selected, each a `Target` of its own, as one undo step.
//
// To add a command: write it here, add it to COMMANDS, then give it an action
// (actions.ts), a key (keys.ts) and, if it needs one, a toolbar button. The
// playing techniques live in techniques.ts and are spread into COMMANDS.

import * as alphaTab from '@coderline/alphatab';
import { beatAt, type Caret } from './caret';
import { hitOn, newHit } from './drums';
import {
	DURATIONS,
	Duration,
	emptyBeat,
	insertBeat,
	MAX_FRET,
	newNote,
	noteOn,
	removeBeat,
	restBeat,
	rhythmThatFits,
	type Bar,
	type Beat,
	type Note,
	type Rhythm,
	type Score,
	type Settings,
	type Staff,
	type Voice
} from './model';
import { naturalHarmonicValue, setFretOf, TECHNIQUE_COMMANDS } from './techniques';

/** What a command works on: the caret and the parts of the score under it. */
export interface Target {
	score: Score;
	settings: Settings | null;
	staff: Staff;
	caret: Caret;
	bar: Bar;
	/** The bar's first voice, the one the editor edits. */
	voice: Voice;
	beat: Beat;
	/** The note on the caret's string, or the hit of its piece, if the beat has one. */
	note: Note | null;
	/** The rhythm in use: what new beats get, an empty bar's first beat among them. */
	rhythm: Rhythm;
}

/** false: nothing changed. Otherwise the caret afterwards (unchanged when left out). */
export type Outcome = false | { caret?: Caret };

export interface Command<A = void> {
	run(target: Target, arg: A): Outcome;
	/**
	 * What it runs on: with a selection every selected note ('note', 'chord') or
	 * beat ('beat'), otherwise the caret's; for 'chord', every note of the caret's
	 * beat. Without it the command runs at the caret and the selection goes.
	 */
	each?: 'note' | 'chord' | 'beat';
	/**
	 * For one that toggles: whether the target has what it gives. On several
	 * targets it is given to those without it, and only when none can take it
	 * is it taken off.
	 */
	has?(target: Target, arg: A): boolean;
}

export function target(
	score: Score,
	staff: Staff,
	caret: Caret,
	settings: Settings | null,
	rhythm: Rhythm
) {
	const bar = staff.bars[caret.bar];
	const beat = beatAt(staff, caret);
	return {
		score,
		settings,
		staff,
		caret,
		bar,
		voice: bar.voices[0],
		beat,
		note: staff.isPercussion ? hitOn(beat, caret.piece) : noteOn(beat, caret.string),
		rhythm
	} satisfies Target;
}

/** How far back alphaTab looks for a note to tie to, in bars. */
const TIE_REACH = 3;

/** The note a tie on this string at this beat would continue, if any. */
export function tieOriginFor(beat: Beat, string: number): Note | null {
	let previous = beat.previousBeat;
	while (previous && previous.voice.bar.index >= beat.voice.bar.index - TIE_REACH) {
		const note = noteOn(previous, string);
		if (note) return note;
		previous = previous.previousBeat;
	}
	return null;
}

/** Whether the notes are tied, but for those with no note to tie to. */
export function allTied(notes: Note[]): boolean {
	return (
		notes.some((note) => note.isTieDestination) &&
		notes.every((note) => note.isTieDestination || !tieOriginFor(note.beat, note.string))
	);
}

/**
 * Gives the instrument, volume and balance changes of a beat that goes to the
 * one that plays next: they go on until the next change, not only on that beat.
 * A change of the same kind there replaces them.
 */
function handOverChanges(from: Beat, to: Beat | null): void {
	if (!to) return;
	const own = new Set(to.automations.map((automation) => automation.type));
	const handed = from.automations.filter((automation) => !own.has(automation.type));
	// In the next bar the change is at the start, not where it was in its own bar.
	if (to.voice.bar !== from.voice.bar) for (const each of handed) each.ratioPosition = 0;
	to.automations.unshift(...handed);
}

/** Makes the placeholder of an empty bar a real beat, of the rhythm in use. */
function fillEmpty({ beat, rhythm }: Target): void {
	if (!beat.isEmpty) return;
	Object.assign(beat, rhythm);
	beat.isEmpty = false;
}

/** Whether a beat is a grace note, whose length alphaTab sets. */
export const isGrace = (beat: Beat) => beat.graceType !== alphaTab.model.GraceType.None;

function setDuration(target: Target, duration: Duration): Outcome {
	const { beat } = target;
	if (!DURATIONS.includes(duration) || isGrace(beat)) return false;
	if (beat.duration === duration && !beat.isEmpty) return false;
	fillEmpty(target);
	beat.duration = duration;
	return {};
}

/** The next duration in a direction: +1 shorter (quarter to eighth), -1 longer. */
export function stepDuration(duration: Duration, direction: 1 | -1): Duration {
	const index = DURATIONS.indexOf(duration);
	if (index < 0) return direction > 0 ? DURATIONS[DURATIONS.length - 1] : DURATIONS[0];
	return DURATIONS[Math.min(DURATIONS.length - 1, Math.max(0, index + direction))];
}

const step = (target: Target, direction: 1 | -1) => {
	const { duration } = target.beat.isEmpty ? target.rhythm : target.beat;
	return setDuration(target, stepDuration(duration, direction));
};

/** The tuplets the editor sets: how many notes are played in the time of how many. */
export const TUPLETS: Record<number, number> = { 3: 2, 5: 4, 6: 4, 7: 4 };

const inTuplet = ({ beat }: Target, notes: number) =>
	beat.tupletNumerator === notes && beat.tupletDenominator === TUPLETS[notes];

function setTuplet(target: Target, notes: number): Outcome {
	const { beat } = target;
	if (!(notes in TUPLETS) || isGrace(beat)) return false;
	fillEmpty(target);
	const same = inTuplet(target, notes);
	beat.tupletNumerator = same ? -1 : notes;
	beat.tupletDenominator = same ? -1 : TUPLETS[notes];
	return {};
}

export const COMMANDS = {
	/** Sets the fret on the caret's string, adding the note if there is none; a tied note is untied. */
	setFret: {
		run(target, fret: number) {
			const { beat, note, caret } = target;
			if (!Number.isInteger(fret) || fret < 0 || fret > MAX_FRET) return false;
			if (note) {
				if (note.fret === fret && !note.isTieDestination) return false;
				note.isTieDestination = false;
				setFretOf(note, fret);
				// A natural harmonic is drawn and played at its node, which follows the fret.
				if (note.harmonicType === alphaTab.model.HarmonicType.Natural) {
					note.harmonicValue = naturalHarmonicValue(fret);
				}
			} else {
				fillEmpty(target);
				beat.addNote(newNote(caret.string, fret));
			}
			return {};
		}
	} satisfies Command<number>,

	/** On a drum staff: adds a hit of the caret's piece to the beat, or takes it off; without hits it is a rest. */
	hit: {
		run(target) {
			const { beat, note, caret } = target;
			if (caret.piece === undefined) return false;
			if (note) {
				beat.removeNote(note);
				return {};
			}
			const hit = newHit(beat, caret.piece);
			if (!hit) return false;
			fillEmpty(target);
			beat.addNote(hit);
			return {};
		}
	} satisfies Command,

	/** Removes the note on the caret's string; a beat left without notes is a rest. */
	deleteNote: {
		each: 'note',
		run({ beat, note }) {
			if (!note) return false;
			beat.removeNote(note);
			return {};
		}
	} satisfies Command,

	/** Sets the beat's duration, whole to 64th. */
	setDuration: { each: 'beat', run: setDuration } satisfies Command<Duration>,

	/** Halves the duration (Guitar Pro's +): quarter to eighth. */
	shorter: {
		each: 'beat',
		run: (target) => step(target, 1)
	} satisfies Command,

	/** Doubles the duration (Guitar Pro's −): quarter to half. */
	longer: {
		each: 'beat',
		run: (target) => step(target, -1)
	} satisfies Command,

	/** Dots the beat, or removes its dot. */
	dot: {
		each: 'beat',
		has: ({ beat }) => beat.dots > 0,
		run(target) {
			const { beat } = target;
			if (isGrace(beat)) return false;
			fillEmpty(target);
			beat.dots = beat.dots > 0 ? 0 : 1;
			return {};
		}
	} satisfies Command,

	/** Makes the beat a rest: its notes are removed. */
	rest: {
		each: 'beat',
		run(target) {
			const { beat } = target;
			if (beat.notes.length === 0 && !beat.isEmpty) return false;
			for (const note of [...beat.notes]) beat.removeNote(note);
			fillEmpty(target);
			return {};
		}
	} satisfies Command,

	/**
	 * Ties the note on the caret's string to the previous note on that string,
	 * or unties it. Without a note there, adds one tied to the previous note.
	 * Nothing happens when there is no previous note to tie to. With a selection
	 * it adds no notes.
	 */
	tie: {
		each: 'note',
		has: ({ note }) => note?.isTieDestination ?? false,
		run(target) {
			const { beat, note, caret } = target;
			if (note?.isTieDestination) {
				note.isTieDestination = false;
				return {};
			}
			const origin = tieOriginFor(beat, caret.string);
			if (!origin) return false;
			if (note) {
				note.isTieDestination = true;
			} else {
				const tied = newNote(caret.string, origin.fret);
				tied.isTieDestination = true;
				fillEmpty(target);
				beat.addNote(tied);
			}
			return {};
		}
	} satisfies Command,

	/** Makes the beat part of a triplet (three in the time of two), or a plain beat again. */
	triplet: {
		each: 'beat',
		has: (target) => inTuplet(target, 3),
		run: (target) => setTuplet(target, 3)
	} satisfies Command,

	/** Makes the beat part of a tuplet of so many notes (TUPLETS), or a plain beat again. */
	tuplet: { each: 'beat', has: inTuplet, run: setTuplet } satisfies Command<number>,

	/** Inserts a rest of the rhythm in use before the caret's beat; the caret moves onto it. */
	insertBeat: {
		run({ voice, beat, caret, rhythm }) {
			const rest = restBeat(rhythm);
			insertBeat(voice, caret.beat, rest);
			// What changes at the start of the bar still does.
			if (caret.beat === 0 || beat.isEmpty) {
				handOverChanges(beat, rest);
				beat.automations = [];
			}
			if (beat.isEmpty) removeBeat(voice, beat);
			return { caret };
		}
	} satisfies Command,

	/** Deletes the caret's beat; a bar left without beats is empty. */
	deleteBeat: {
		each: 'beat',
		run({ voice, beat, caret }) {
			if (voice.beats.length === 1 && beat.isEmpty) return false;
			removeBeat(voice, beat);
			if (voice.beats.length === 0) {
				const empty = emptyBeat();
				voice.addBeat(empty);
				handOverChanges(beat, empty);
			} else {
				handOverChanges(beat, beat.nextBeat);
			}
			return { caret: { ...caret, beat: Math.min(caret.beat, voice.beats.length - 1) } };
		}
	} satisfies Command,

	/**
	 * Adds a rest of the rhythm in use after the bar's last beat, or one that
	 * fits the time left; the caret moves onto it.
	 */
	appendBeat: {
		run({ bar, voice, caret, rhythm }) {
			const fitting = rhythmThatFits(bar, rhythm);
			if (!fitting) return false;
			voice.addBeat(restBeat(fitting));
			return { caret: { ...caret, beat: voice.beats.length - 1 } };
		}
	} satisfies Command,

	...TECHNIQUE_COMMANDS
};

export type CommandName = keyof typeof COMMANDS;

/** The argument a command takes (undefined for most). */
export type CommandArg<N extends CommandName> = Parameters<(typeof COMMANDS)[N]['run']>[1];
