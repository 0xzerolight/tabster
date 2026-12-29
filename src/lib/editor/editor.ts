// The editor: a score, a caret on one track, the selection from its anchor to the
// caret (selection.ts) and the undo history. Every
// change goes through `run` (a command from commands.ts), `undo` or `redo`,
// and each returns a `Change` saying where to redraw from and where the caret
// is; the page applies it to the screen and the synthesizer (session.svelte.ts).
// No DOM here.

import * as alphaTab from '@coderline/alphatab';
import {
	beatAt,
	caretDown,
	caretLeft,
	caretOn,
	caretRight,
	caretUp,
	clampCaret,
	JUMPS,
	sameCaret,
	startCaret,
	type Caret
} from './caret';
import {
	COMMANDS,
	target,
	tieChain,
	type Command,
	type CommandArg,
	type CommandName,
	type Outcome,
	type Target
} from './commands';
import { ON_DRUMS } from './drums';
import { typeDigit, type FretEntry } from './fret-entry';
import { History, type Change, type HistoryEntry } from './history';
import {
	editableStaff,
	ensureBeats,
	refinish,
	rhythmOf,
	type Beat,
	type Note,
	type Rhythm,
	type Score,
	type Settings,
	type Staff
} from './model';
import type { BarRange } from '#lib/player/loop.js';
import {
	clearBarsStep,
	copyBars,
	copyBeats,
	pasteBeatsStep,
	pasteStep,
	type Clip
} from './clipboard';
import { chordStep, lyricsStep, sectionStep, type LyricsText } from './names';
import { selectedBeats, selectionEnds, type Place } from './selection';
import { captureBars, putBars, redrawFrom, restoreBars, type BarsSnapshot } from './snapshot';
import {
	addTrackStep,
	deleteTrackStep,
	editTrackStep,
	instrumentChangeStep,
	type TrackSpec
} from './tracks';
import type { TimeSignature } from '#lib/music.js';
import {
	deleteBarStep,
	endingsStep,
	insertBarStep,
	refinishScore,
	repeatEndStep,
	repeatStartStep,
	tempoStep,
	timeSignatureStep,
	tripletFeelStep,
	type ScoreStep
} from './structure';

export type { Change } from './history';

/**
 * How many bars on each side of an edit undo copies: alphaTab links ties,
 * hammer-ons and slides up to three bars apart, and `finish` may change the
 * linked notes when one end is edited.
 */
export const LINK_REACH = 3;

/** One edit of a range of bars of one staff: the bars before and after it. */
class BarsEdit implements HistoryEntry {
	constructor(
		readonly staff: Staff,
		readonly settings: Settings | null,
		readonly before: BarsSnapshot,
		public after: BarsSnapshot,
		readonly caretBefore: Caret,
		public caretAfter: Caret
	) {}

	get firstBar(): number {
		return Math.min(redrawFrom(this.before), redrawFrom(this.after));
	}

	undo(): Change {
		restoreBars(this.staff, this.before, this.settings);
		return { firstBar: this.firstBar, caret: this.caretBefore };
	}

	redo(): Change {
		restoreBars(this.staff, this.after, this.settings);
		return { firstBar: this.firstBar, caret: this.caretAfter };
	}

	absorb(next: HistoryEntry): boolean {
		if (
			!(next instanceof BarsEdit) ||
			next.staff !== this.staff ||
			next.before.first !== this.before.first ||
			next.before.bars.length !== this.before.bars.length
		) {
			return false;
		}
		this.after = next.after;
		this.caretAfter = next.caretAfter;
		return true;
	}
}

/** Copies of the bars a step touches and of those `LINK_REACH` around them, per staff. */
function captureTouched({ touches }: ScoreStep): Map<Staff, BarsSnapshot> {
	const copies = new Map<Staff, BarsSnapshot>();
	if (!touches) return copies;
	for (const staff of touches.staves) {
		const from = Math.max(0, touches.first - LINK_REACH);
		const to = Math.min(staff.bars.length - 1, touches.last + LINK_REACH);
		copies.set(staff, captureBars(staff, from, to));
	}
	return copies;
}

/** Takes a step back: the shape first, then the beats, whose bars are numbered as before it. */
function takeBack(
	score: Score,
	settings: Settings | null,
	step: ScoreStep,
	before: Map<Staff, BarsSnapshot>
): void {
	step.revert();
	for (const [staff, bars] of before) putBars(staff, bars);
	refinishScore(score, settings);
}

/**
 * A change to the score's shape: the step (structure.ts), copies of the bars it
 * touches from before it, and the carets around it.
 */
class ScoreEdit implements HistoryEntry {
	constructor(
		readonly score: Score,
		readonly settings: Settings | null,
		readonly step: ScoreStep,
		readonly before: Map<Staff, BarsSnapshot>,
		readonly caretBefore: Caret,
		readonly caretAfter: Caret
	) {}

	/**
	 * The bars copied around those the step touches are drawn again too: an arc
	 * from one of them may have lost its other end, and after undo what is on
	 * screen refers to their old beats.
	 */
	get firstBar(): number {
		return Math.min(this.step.firstBar, ...[...this.before.values()].map(redrawFrom));
	}

	undo(): Change {
		takeBack(this.score, this.settings, this.step, this.before);
		return { firstBar: this.firstBar, caret: this.caretBefore, tracks: this.step.tracks };
	}

	redo(): Change {
		this.step.apply();
		refinishScore(this.score, this.settings);
		return { firstBar: this.firstBar, caret: this.caretAfter, tracks: this.step.tracks };
	}
}

/**
 * Runs a command on its targets, in the order of the score. One that toggles is
 * given to the targets without it, and taken off when none of those can take it.
 */
function runOn<A>(command: Command<A>, targets: Target[], arg: A): Outcome {
	if (command.can && !command.can(targets, arg)) return false;
	const having = new Set(targets.filter((each) => command.has?.(each, arg)));
	const runOnAll = (some: Target[]) =>
		some.map((each) => command.run(each, arg)).filter((outcome) => outcome !== false);
	const given = runOnAll(targets.filter((each) => !having.has(each)));
	return (given.length > 0 ? given : runOnAll([...having]))[0] ?? false;
}

export type Direction = 'left' | 'right' | 'up' | 'down' | keyof typeof JUMPS;

/** A caret move or a score change: `firstBar` is null when only the caret or the selection changed. */
export interface EditorChange {
	caret: Caret;
	firstBar: number | null;
	/** Whether tracks were added, removed or changed. */
	tracks?: boolean;
}

export class Editor {
	readonly score: Score;
	readonly history = new History();
	/** The bars or beats copied or cut last, for pasting. */
	clipboard: Clip | null = null;
	#caret: Caret;
	/** The other end of the selection; null without one. */
	#anchor: Caret | null = null;
	/** The rhythm last used: of the last beat the caret was on, or the last one chosen. */
	#rhythm: Rhythm | null = null;
	#settings: Settings | null;
	#digit: FretEntry | null = null;
	#digitEdit: HistoryEntry | null = null;
	/** The last change was a paste at the end of the song: the next one goes after the caret's beat. */
	#pastedAtEnd = false;

	constructor(score: Score, settings: Settings | null, track: number) {
		this.score = score;
		this.#settings = settings;
		// Not on any track yet: setTrack starts the caret on the top line of the first beat.
		this.#caret = { track: -1, bar: 0, beat: 0, string: 1 };
		this.setTrack(track);
	}

	get caret(): Caret {
		return this.#caret;
	}

	/** The rhythm in use follows the caret, but not over empty bars and bars of rest. */
	set caret(caret: Caret) {
		this.#caret = caret;
		const beat = this.#beat;
		if (beat && !beat.isFullBarRest) this.#useRhythm(beat);
	}

	/** The beat under the caret; null when the track cannot be edited. */
	get #beat(): Beat | null {
		const staff = this.staff;
		return staff && beatAt(staff, this.#caret);
	}

	#useRhythm(beat: Beat): void {
		if (beat.isEmpty || beat.graceType !== alphaTab.model.GraceType.None) return;
		this.#rhythm = rhythmOf(beat);
	}

	/** The rhythm of the caret's beat; in an empty bar, the one its first beat will get. */
	get rhythm(): Rhythm | null {
		const beat = this.#beat;
		return beat && rhythmOf(beat.isEmpty ? (this.#rhythm ?? beat) : beat);
	}

	/** The staff the caret is on, or null when the track cannot be edited (neither strings nor drums). */
	get staff(): Staff | null {
		return editableStaff(this.score.tracks[this.caret.track]);
	}

	get editable(): boolean {
		return this.staff !== null;
	}

	/** Where the first and the last selected beat are; null without a selection. */
	get selection(): [Place, Place] | null {
		return this.#anchor && selectionEnds(this.#anchor, this.#caret);
	}

	/** The selected beats, empty bars' placeholders among them; none without a selection. */
	get selectedBeats(): Beat[] {
		const staff = this.staff;
		return staff && this.#anchor ? selectedBeats(staff, this.#anchor, this.#caret) : [];
	}

	/** Selects every beat of the caret's track, the caret on the last. */
	selectAll(): EditorChange | null {
		this.#forget();
		const staff = this.staff;
		if (!staff) return null;
		this.#anchor = { ...this.caret, bar: 0, beat: 0 };
		this.caret = clampCaret(staff, { ...this.caret, bar: Infinity, beat: Infinity });
		return { caret: this.caret, firstBar: null };
	}

	/** Drops the selection; whether there was one. */
	clearSelection(): boolean {
		const had = this.#anchor !== null;
		this.#anchor = null;
		return had;
	}

	/** Puts the caret on another track, at the same bar where it can. */
	setTrack(track: number): void {
		this.#forget();
		this.clearSelection();
		const staff = editableStaff(this.score.tracks[track]);
		if (!staff) {
			this.caret = { ...this.caret, track };
			return;
		}
		ensureBeats(staff);
		refinish(staff, this.#settings);
		const start = startCaret(staff, track);
		this.caret =
			this.caret.track === track
				? clampCaret(staff, this.caret)
				: clampCaret(staff, { ...start, bar: this.caret.bar });
	}

	/** What a command would work on now; null when the track cannot be edited. */
	target(): Target | null {
		const staff = this.staff;
		if (!staff) return null;
		const rhythm = this.#rhythm ?? rhythmOf(beatAt(staff, this.caret));
		return target(this.score, staff, this.caret, this.#settings, rhythm);
	}

	/**
	 * Runs a command on the selection or at the caret (see `Command.each`) and
	 * records it for undo, as one step. Returns null when the command had nothing
	 * to do (and nothing was recorded).
	 */
	run<N extends CommandName>(
		name: N,
		...args: CommandArg<N> extends undefined ? [] : [CommandArg<N>]
	): Change | null {
		this.#forget();
		return this.#run(name, args[0] as CommandArg<N>, false);
	}

	/**
	 * A digit typed at the caret: a fret, or the second digit of one (Guitar Pro's
	 * two-digit entry). A 0 on an open string takes the note off again.
	 */
	typeDigit(digit: number, time: number): Change | null {
		this.clearSelection();
		this.#pastedAtEnd = false;
		const place = `${this.caret.track}:${this.caret.bar}:${this.caret.beat}:${this.caret.string}`;
		const result = typeDigit(this.#digit, digit, place, time);
		const note = this.target()?.note;
		const open = note?.fret === 0 && !note.isTieDestination && !note.isDead;
		const change =
			open && result.fret === 0
				? this.#run('deleteNote', undefined, false)
				: this.#run('setFret', result.fret, result.extends);
		this.#digit = result.entry;
		return change;
	}

	/**
	 * Moves the caret; Right from the end of a bar with time left adds a rest
	 * there, and from the end of a full last bar with notes a bar in every track.
	 * With `extend`, every move but Up and Down moves the end of the selection
	 * instead, over the beats there are; without, the selection goes.
	 */
	move(direction: Direction, extend = false): EditorChange | null {
		this.#forget();
		const staff = this.staff;
		if (!staff) return null;
		if (extend && direction !== 'up' && direction !== 'down') {
			return this.#extend(staff, direction);
		}
		const dropped = this.clearSelection();
		let next: Caret | 'append' | 'addBar';
		switch (direction) {
			case 'left':
				next = caretLeft(staff, this.caret);
				break;
			case 'right':
				next = caretRight(staff, this.caret, this.#rhythm ?? beatAt(staff, this.caret));
				break;
			case 'up':
				next = caretUp(staff, this.caret);
				break;
			case 'down':
				next = caretDown(staff, this.caret);
				break;
			default:
				next = JUMPS[direction](staff, this.caret);
		}
		if (next === 'append') return this.#run('appendBeat', undefined, false);
		if (next === 'addBar') return this.insertBar('after');
		if (sameCaret(next, this.caret) && !dropped) return null;
		this.caret = next;
		return { caret: next, firstBar: null };
	}

	/** Moves the caret and selects up to it, from where it was unless something is selected. */
	#extend(staff: Staff, direction: Exclude<Direction, 'up' | 'down'>): EditorChange | null {
		const { caret } = this;
		let next: Caret | 'append' | 'addBar';
		if (direction === 'left') next = caretLeft(staff, caret);
		else if (direction === 'right')
			next = caretRight(staff, caret, this.#rhythm ?? beatAt(staff, caret));
		else next = JUMPS[direction](staff, caret);
		// Selecting adds nothing: a bar that is not full ends with its last beat.
		if (typeof next === 'string') {
			const last = caret.bar === staff.bars.length - 1;
			next = last ? caret : { ...caret, bar: caret.bar + 1, beat: 0 };
		}
		if (this.#anchor && sameCaret(next, caret)) return null;
		this.#anchor ??= caret;
		this.caret = next;
		return { caret: next, firstBar: null };
	}

	/**
	 * Puts the caret on a clicked beat, and on a clicked note's string or, by its
	 * key, a clicked hit's piece. A beat of another voice puts it on the first
	 * voice's beat at that time. With `extend` everything from where the caret (or
	 * the selection) was up to there is selected; without, nothing is any more.
	 */
	place(beat: Beat, on?: number | string, extend = false): EditorChange | null {
		this.#forget();
		const staff = this.staff;
		if (!staff || beat.voice.bar.staff !== staff) return null;
		const bar = staff.bars[beat.voice.bar.index];
		let onFirst = bar.voices[0].beats[0];
		for (const candidate of bar.voices[0].beats) {
			if (candidate.displayStart <= beat.displayStart) onFirst = candidate;
		}
		const chosen = beat.voice.index === 0 ? beat : onFirst;
		const line = typeof on === 'string' ? { piece: on } : on === undefined ? {} : { string: on };
		const next = clampCaret(staff, caretOn(chosen, { ...this.caret, ...line }));
		const anchor = extend ? (this.#anchor ?? this.caret) : null;
		if (sameCaret(next, this.caret) && anchor === this.#anchor) return null;
		this.#anchor = anchor;
		this.caret = next;
		return { caret: next, firstBar: null };
	}

	/**
	 * Applies a change to the score's shape (a step from structure.ts) and
	 * records it for undo. Null when there is nothing to change. A step that
	 * fails, or leaves a score alphaTab cannot finish, is taken back and its
	 * error thrown: the score stays as it was.
	 */
	change(step: ScoreStep | false | null): Change | null {
		this.#forget();
		if (!step) return null;
		const caretBefore = this.caret;
		const before = captureTouched(step);
		try {
			step.apply();
			refinishScore(this.score, this.#settings);
		} catch (error) {
			takeBack(this.score, this.#settings, step, before);
			throw error;
		}
		this.clearSelection();
		this.caret = this.#settle(step.caret ?? this.caret);
		const edit = new ScoreEdit(this.score, this.#settings, step, before, caretBefore, this.caret);
		this.history.push(edit);
		return { firstBar: edit.firstBar, caret: this.caret, tracks: step.tracks };
	}

	/** Inserts an empty bar in every track, before or after the caret's bar. */
	insertBar(where: 'before' | 'after'): Change | null {
		return this.change(insertBarStep(this.score, this.caret, where));
	}

	/** Deletes the caret's bar in every track (never the only bar). */
	deleteBar(): Change | null {
		return this.change(deleteBarStep(this.score, this.caret));
	}

	/** Sets the time signature from the caret's bar to the next change. */
	setTimeSignature(signature: TimeSignature): Change | null {
		return this.change(timeSignatureStep(this.score, this.caret.bar, signature));
	}

	/** Sets the tempo at the start of the caret's bar. */
	setTempo(bpm: number): Change | null {
		return this.change(tempoStep(this.score, this.caret.bar, bpm));
	}

	/** Starts a repeat at the caret's bar, or removes it. */
	toggleRepeatStart(): Change | null {
		return this.change(repeatStartStep(this.score, this.caret.bar));
	}

	/** Ends a repeat at the caret's bar, played `count` times; 0 removes it. */
	setRepeatEnd(count: number): Change | null {
		return this.change(repeatEndStep(this.score, this.caret.bar, count));
	}

	/** Starts an ending at the caret's bar for these passes of its repeat; none: no ending. */
	setEndings(passes: readonly number[]): Change | null {
		return this.change(endingsStep(this.score, this.caret.bar, passes));
	}

	/** Sets the triplet feel from the caret's bar to the next change. */
	setTripletFeel(feel: alphaTab.model.TripletFeel): Change | null {
		return this.change(tripletFeelStep(this.score, this.caret.bar, feel));
	}

	/** Names the section that starts at the caret's bar; an empty name takes it off. */
	setSection(name: string): Change | null {
		return this.change(sectionStep(this.score, this.caret.bar, name));
	}

	/** Names the chord over the caret's beat; an empty name takes it off. */
	setChord(name: string): Change | null {
		const { staff } = this;
		return this.change(staff && chordStep(staff, this.caret, name));
	}

	/** Sets the lines of the caret's track's lyrics. */
	setLyrics(lines: readonly LyricsText[]): Change | null {
		const { staff } = this;
		return this.change(staff && lyricsStep(staff, lines));
	}

	/** The bars of the caret's staff in `range` (all bars of the score), or the caret's bar. */
	#barRange(range: BarRange | null): [number, number] {
		if (!range) return [this.caret.bar, this.caret.bar];
		const last = this.score.masterBars.length - 1;
		const first = Math.min(Math.max(0, range.start), last);
		return [first, Math.min(Math.max(first, range.end), last)];
	}

	/** Copies the bars of the range (or the caret's bar) of the caret's track; false if it cannot be edited. */
	copyBars(range: BarRange | null): boolean {
		const staff = this.staff;
		if (!staff) return false;
		this.#forget();
		const [first, last] = this.#barRange(range);
		this.clipboard = copyBars(staff, first, last);
		return true;
	}

	/** Copies the bars, then leaves them empty. */
	cutBars(range: BarRange | null): Change | null {
		const staff = this.staff;
		if (!staff || !this.copyBars(range)) return null;
		const [first, last] = this.#barRange(range);
		return this.change(clearBarsStep(staff, first, last));
	}

	/** Pastes the copied bars over the caret's bar and those after it. */
	pasteBars(): Change | null {
		const staff = this.staff;
		if (!staff || !this.clipboard?.bars) return null;
		return this.change(pasteStep(this.score, staff, this.caret, this.clipboard));
	}

	/** Copies the selected beats; false, the clipboard as it was, when there are none but of empty bars. */
	copyBeats(): boolean {
		const { staff } = this;
		const clip = staff && copyBeats(staff, this.selectedBeats);
		if (!clip) return false;
		this.#forget();
		this.clipboard = clip;
		return true;
	}

	/** Copies the selected beats, then makes them rests. */
	cutBeats(): Change | null {
		return this.copyBeats() ? this.run('rest') : null;
	}

	/** Pastes the copied beats over the selected ones, or at the caret; again and again, one after the other. */
	pasteBeats(): Change | null {
		const { staff } = this;
		if (!staff || !this.clipboard?.beats) return null;
		const { caret, clipboard, selectedBeats } = this;
		const step = pasteBeatsStep(staff, caret, clipboard, selectedBeats, this.#pastedAtEnd);
		const change = this.change(step);
		this.#pastedAtEnd = step && step.atEnd;
		return change;
	}

	/** Adds a fretted or a drum track after the others, the caret on it. */
	addTrack(spec: TrackSpec): Change | null {
		return this.change(addTrackStep(this.score, spec));
	}

	/** Changes the caret's track: name, instrument, tuning, capo. */
	editTrack(spec: TrackSpec): Change | null {
		return this.change(editTrackStep(this.score, this.caret, spec));
	}

	/** Deletes the caret's track (never the only one). */
	deleteTrack(): Change | null {
		return this.change(deleteTrackStep(this.score, this.caret));
	}

	/** Another instrument from the caret's bar on; null removes the change there. */
	setInstrumentChange(program: number | null): Change | null {
		return this.change(instrumentChangeStep(this.score, this.caret, program));
	}

	undo(): Change | null {
		this.#forget();
		return this.#apply(this.history.undo());
	}

	redo(): Change | null {
		this.#forget();
		return this.#apply(this.history.redo());
	}

	#apply(change: Change | null): Change | null {
		if (!change) return null;
		this.clearSelection();
		this.caret = this.#settle(change.caret);
		return { ...change, caret: this.caret };
	}

	/** The caret kept inside the score: on an existing track and bar, and its beats and strings. */
	#settle(caret: Caret): Caret {
		const track = Math.min(Math.max(0, caret.track), this.score.tracks.length - 1);
		const staff = editableStaff(this.score.tracks[track]);
		if (staff) return clampCaret(staff, { ...caret, track });
		const bar = Math.min(Math.max(0, caret.bar), this.score.masterBars.length - 1);
		return { ...caret, track, bar };
	}

	/** Whatever is done next does not go on from the last digit or paste. */
	#forget(): void {
		this.#digit = null;
		this.#digitEdit = null;
		this.#pastedAtEnd = false;
	}

	/** The targets of a command, in the order of the score (see `Command.each`). */
	#targets(at: Target, each: Command['each']): Target[] {
		if (!this.#anchor && each !== 'chord' && each !== 'chain') return [at];
		const on = (beat: Beat, note: Note | null = null): Target => {
			const place = { ...at.caret, bar: beat.voice.bar.index, beat: beat.index };
			if (note) place.string = note.string;
			return { ...target(this.score, at.staff, place, this.#settings, at.rhythm), note };
		};
		const beats = this.#anchor ? this.selectedBeats.filter((beat) => !beat.isEmpty) : [at.beat];
		if (each === 'beat') return beats.map((beat) => on(beat));
		if (each !== 'chain') return beats.flatMap((beat) => beat.notes.map((note) => on(beat, note)));
		const notes = this.#anchor ? beats.flatMap((beat) => beat.notes) : at.note ? [at.note] : [];
		return [...new Set(notes.flatMap(tieChain))]
			.map((note) => on(note.beat, note))
			.sort((a, b) => a.caret.bar - b.caret.bar || a.caret.beat - b.caret.beat);
	}

	#run<N extends CommandName>(name: N, arg: CommandArg<N>, merge: boolean): Change | null {
		const at = this.target();
		if (!at || (at.staff.isPercussion && !ON_DRUMS.has(name))) return null;
		const command = COMMANDS[name] as Command<CommandArg<N>>;
		if (!command.each) this.clearSelection();
		const targets = this.#targets(at, command.each);
		if (targets.length === 0) return null;
		const { staff } = at;
		const from = Math.max(0, targets[0].caret.bar - LINK_REACH);
		const to = Math.min(staff.bars.length - 1, targets.at(-1)!.caret.bar + LINK_REACH);
		const before = captureBars(staff, from, to);
		const caretBefore = this.caret;
		const outcome = runOn(command, targets, arg);
		if (!outcome) return null;
		if (name === 'deleteBeat') this.clearSelection();
		refinish(staff, this.#settings);
		// The caret stays on its note, which may be on another string now.
		const string = (!staff.isPercussion && at.note?.string) || this.caret.string;
		this.#caret = clampCaret(staff, outcome.caret ?? { ...this.caret, string });
		// A rest added on the way is only as long as the bar has room for.
		if (name !== 'appendBeat') this.#useRhythm(beatAt(staff, this.caret));
		const entry = new BarsEdit(
			staff,
			this.#settings,
			before,
			captureBars(staff, from, to),
			caretBefore,
			this.caret
		);
		const top = merge ? this.#digitEdit : null;
		this.history.push(entry, top);
		if (!(top && this.history.top === top)) this.#digitEdit = entry;
		return { firstBar: entry.firstBar, caret: this.caret };
	}
}

/** A fresh `Settings` for using the editor outside a player (tests, the server). */
export function defaultSettings(): Settings {
	return new alphaTab.Settings();
}
