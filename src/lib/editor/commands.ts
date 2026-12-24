// The editing commands: plain functions on alphaTab's model at the caret.
//
// A command gets a `Target` (the score, the caret and what is under it) and
// an argument, changes the model in place and returns an `Outcome`: false
// when there was nothing to do (no undo step is made), otherwise where the
// caret goes. It does not finish the score, redraw or record undo: `Editor.run`
// copies the bars around the caret first, runs the command, finishes the
// staff (`refinish`) and records the before and after copies as one undo step.
//
// To add a command: write it here, add it to COMMANDS, then give it an action
// (actions.ts), a key (keys.ts) and, if it needs one, a toolbar button. The
// playing techniques live in techniques.ts and are spread into COMMANDS.

import * as alphaTab from '@coderline/alphatab';
import { beatAt, type Caret } from './caret';
import {
	DURATIONS,
	Duration,
	emptyBeat,
	freeTicks,
	insertBeat,
	longestFitting,
	MAX_FRET,
	newNote,
	noteOn,
	removeBeat,
	restBeat,
	type Bar,
	type Beat,
	type Note,
	type Score,
	type Settings,
	type Staff,
	type Voice
} from './model';
import { naturalHarmonicValue, TECHNIQUE_COMMANDS } from './techniques';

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
	/** The note on the caret's string, if the beat has one. */
	note: Note | null;
}

/** false: nothing changed. Otherwise the caret afterwards (unchanged when left out). */
export type Outcome = false | { caret?: Caret };

export interface Command<A = void> {
	run(target: Target, arg: A): Outcome;
	/** The bars it changes (default: the caret's bar); undo copies these and their neighbours. */
	bars?(target: Target, arg: A): [number, number];
}

export function target(score: Score, staff: Staff, caret: Caret, settings: Settings | null) {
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
		note: noteOn(beat, caret.string)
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

function setDuration({ beat }: Target, duration: Duration): Outcome {
	if (!DURATIONS.includes(duration)) return false;
	if (beat.duration === duration && !beat.isEmpty) return false;
	beat.duration = duration;
	// An empty bar's placeholder becomes a real rest of that length.
	beat.isEmpty = false;
	return {};
}

/** The next duration in a direction: +1 shorter (quarter to eighth), -1 longer. */
export function stepDuration(duration: Duration, direction: 1 | -1): Duration {
	const index = DURATIONS.indexOf(duration);
	if (index < 0) return direction > 0 ? DURATIONS[DURATIONS.length - 1] : DURATIONS[0];
	return DURATIONS[Math.min(DURATIONS.length - 1, Math.max(0, index + direction))];
}

export const COMMANDS = {
	/** Sets the fret on the caret's string, adding the note if there is none; a tied note is untied. */
	setFret: {
		run({ beat, note, caret }, fret: number) {
			if (!Number.isInteger(fret) || fret < 0 || fret > MAX_FRET) return false;
			if (note) {
				if (note.fret === fret && !note.isTieDestination) return false;
				note.isTieDestination = false;
				note.fret = fret;
				// A natural harmonic is drawn and played at its node, which follows the fret.
				if (note.harmonicType === alphaTab.model.HarmonicType.Natural) {
					note.harmonicValue = naturalHarmonicValue(fret);
				}
			} else {
				beat.addNote(newNote(caret.string, fret));
			}
			beat.isEmpty = false;
			return {};
		}
	} satisfies Command<number>,

	/** Removes the note on the caret's string; a beat left without notes is a rest. */
	deleteNote: {
		run({ beat, note }) {
			if (!note) return false;
			beat.removeNote(note);
			return {};
		}
	} satisfies Command,

	/** Sets the beat's duration, whole to 64th. */
	setDuration: { run: setDuration } satisfies Command<Duration>,

	/** Halves the duration (Guitar Pro's +): quarter to eighth. */
	shorter: {
		run: (target) => setDuration(target, stepDuration(target.beat.duration, 1))
	} satisfies Command,

	/** Doubles the duration (Guitar Pro's −): quarter to half. */
	longer: {
		run: (target) => setDuration(target, stepDuration(target.beat.duration, -1))
	} satisfies Command,

	/** Dots the beat, or removes its dot. */
	dot: {
		run({ beat }) {
			beat.dots = beat.dots > 0 ? 0 : 1;
			beat.isEmpty = false;
			return {};
		}
	} satisfies Command,

	/** Makes the beat a rest: its notes are removed. */
	rest: {
		run({ beat }) {
			if (beat.notes.length === 0 && !beat.isEmpty) return false;
			for (const note of [...beat.notes]) beat.removeNote(note);
			beat.isEmpty = false;
			return {};
		}
	} satisfies Command,

	/**
	 * Ties the note on the caret's string to the previous note on that string,
	 * or unties it. Without a note there, adds one tied to the previous note.
	 * Nothing happens when there is no previous note to tie to.
	 */
	tie: {
		run({ beat, note, caret }) {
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
				beat.addNote(tied);
				beat.isEmpty = false;
			}
			return {};
		}
	} satisfies Command,

	/** Makes the beat part of a triplet (three in the time of two), or a plain beat again. */
	triplet: {
		run({ beat }) {
			if (beat.hasTuplet) {
				beat.tupletNumerator = -1;
				beat.tupletDenominator = -1;
			} else {
				beat.tupletNumerator = 3;
				beat.tupletDenominator = 2;
			}
			beat.isEmpty = false;
			return {};
		}
	} satisfies Command,

	/** Inserts a rest of the caret beat's length before it; the caret moves onto the new rest. */
	insertBeat: {
		run({ voice, beat, caret }) {
			const rest = restBeat(beat.isEmpty ? Duration.Quarter : beat.duration);
			if (!beat.isEmpty) rest.dots = beat.dots;
			insertBeat(voice, caret.beat, rest);
			if (beat.isEmpty) {
				removeBeat(voice, beat);
				handOverChanges(beat, rest);
			}
			return { caret };
		}
	} satisfies Command,

	/** Deletes the caret's beat; a bar left without beats is empty. */
	deleteBeat: {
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
	 * Adds a rest after the bar's last beat that fills as much of the free time
	 * as it can, no longer than the caret beat; the caret moves onto it.
	 */
	appendBeat: {
		run({ bar, voice, beat, caret }) {
			const duration = longestFitting(freeTicks(bar), beat.duration);
			if (duration === null) return false;
			voice.addBeat(restBeat(duration));
			return { caret: { ...caret, beat: voice.beats.length - 1 } };
		}
	} satisfies Command,

	...TECHNIQUE_COMMANDS
};

export type CommandName = keyof typeof COMMANDS;

/** The argument a command takes (undefined for most). */
export type CommandArg<N extends CommandName> = Parameters<(typeof COMMANDS)[N]['run']>[1];
