// Helpers on alphaTab's score model for the editor: what can be edited, bar
// fullness, new beats and notes, and `refinish`, which brings a staff's derived
// state up to date after a change. No DOM here: Vitest runs all of it in Node.
//
// alphaTab derives a lot when a score is finished: beat chains across bars,
// tie origins (a tied note copies its origin's fret), hammer-on and slide
// destinations, tuplet groups, playback ticks. `finish` never clears links it
// set before, and the renderer serialises them by note id, so a link to a note
// that was removed breaks the next render. `refinish` clears every link that
// is derived from positions, then finishes the staff as an import would.

import * as alphaTab from '@coderline/alphatab';
import { hasTablature } from '#lib/player/notation.js';

export type Score = alphaTab.model.Score;
export type Track = alphaTab.model.Track;
export type Staff = alphaTab.model.Staff;
export type Bar = alphaTab.model.Bar;
export type Voice = alphaTab.model.Voice;
export type Beat = alphaTab.model.Beat;
export type Note = alphaTab.model.Note;
export type Settings = alphaTab.Settings;

export const Duration = alphaTab.model.Duration;
export type Duration = alphaTab.model.Duration;

/** The durations the editor sets, longest first: whole to 64th. */
export const DURATIONS: readonly Duration[] = [
	Duration.Whole,
	Duration.Half,
	Duration.Quarter,
	Duration.Eighth,
	Duration.Sixteenth,
	Duration.ThirtySecond,
	Duration.SixtyFourth
];

export const DURATION_NAMES: Record<number, string> = {
	[Duration.Whole]: 'Whole',
	[Duration.Half]: 'Half',
	[Duration.Quarter]: 'Quarter',
	[Duration.Eighth]: 'Eighth',
	[Duration.Sixteenth]: '16th',
	[Duration.ThirtySecond]: '32nd',
	[Duration.SixtyFourth]: '64th'
};

/** The highest fret the editor enters (Guitar Pro's two-digit entry goes to 24 here). */
export const MAX_FRET = 24;

/** Ticks of a quarter note in alphaTab's model. */
export const QUARTER_TICKS = 960;

/** The editable staff of a track: its first, when it is fretted (see `hasTablature`) or a drum staff. */
export function editableStaff(track: Track | undefined): Staff | null {
	const staff = track?.staves[0];
	if (!staff || !(staff.isPercussion || hasTablature(staff))) return null;
	return staff;
}

export function stringCount(staff: Staff): number {
	return staff.tuning.length;
}

/** Ticks of a plain duration (no dots, no tuplet); a negative one is that many whole notes (-2, a breve). */
export function durationTicks(duration: number): number {
	const whole = QUARTER_TICKS * 4;
	return duration < 0 ? whole * -duration : whole / duration;
}

/** The length of a beat as written: its duration, dots and tuplet. */
export type Rhythm = Pick<Beat, 'duration' | 'dots' | 'tupletNumerator' | 'tupletDenominator'>;

/** A duration without dots or tuplet (alphaTab writes "no tuplet" as -1). */
export function plainRhythm(duration: Duration): Rhythm {
	return { duration, dots: 0, tupletNumerator: -1, tupletDenominator: -1 };
}

export function rhythmOf(beat: Rhythm): Rhythm {
	const { duration, dots, tupletNumerator, tupletDenominator } = beat;
	return { duration, dots, tupletNumerator, tupletDenominator };
}

/**
 * Ticks a beat lasts as written. Not rounded: seven notes of a septuplet add
 * up to their whole only with their fractions.
 */
export function beatTicks(beat: Rhythm) {
	let ticks = durationTicks(beat.duration);
	if (beat.dots === 1) ticks *= 1.5;
	else if (beat.dots === 2) ticks *= 1.75;
	if (beat.tupletNumerator > 0 && beat.tupletDenominator > 0) {
		ticks = (ticks * beat.tupletDenominator) / beat.tupletNumerator;
	}
	return ticks;
}

/** The length of a bar from its time signature, in ticks. */
export function barLength(bar: Bar): number {
	return bar.masterBar.calculateDuration();
}

/** What the first voice of a bar fills, in whole ticks (grace beats take no time). */
export function voiceTicks(voice: Voice): number {
	if (voice.beats.every((beat) => beat.isEmpty)) return 0;
	let total = 0;
	for (const beat of voice.beats) {
		if (beat.graceType !== alphaTab.model.GraceType.None) continue;
		total += beat.isFullBarRest ? barLength(voice.bar) : beatTicks(beat);
	}
	return Math.round(total);
}

/**
 * Whether the first voice fills its bar: Guitar Pro allows bars that are too
 * short or too long and marks them, and so does the editor. A pickup bar and a
 * bar with nothing in it count as full.
 */
export type BarFill = 'full' | 'short' | 'long';

export function barFill(bar: Bar): BarFill {
	const voice = bar.voices[0];
	if (!voice || voice.beats.every((beat) => beat.isEmpty)) return 'full';
	if (bar.masterBar.isAnacrusis) return 'full';
	const filled = voiceTicks(voice);
	const length = barLength(bar);
	if (filled > length) return 'long';
	if (filled < length) return 'short';
	return 'full';
}

/** The ticks still free in a bar's first voice (0 when full or too long). */
export function freeTicks(bar: Bar): number {
	if (bar.masterBar.isAnacrusis) return 0;
	return Math.max(0, barLength(bar) - voiceTicks(bar.voices[0]));
}

/** The longest plain duration that fits in `ticks`, no longer than `limit`; null if none does. */
export function longestFitting(ticks: number, limit: Duration): Duration | null {
	for (const duration of DURATIONS) {
		if (duration < limit) continue;
		if (durationTicks(duration) <= ticks) return duration;
	}
	return null;
}

/**
 * The rhythm of a beat added to the end of a bar: the one in use when the bar
 * has that much time left, otherwise the longest plain duration that fits, no
 * longer than it; null when none does.
 */
export function rhythmThatFits(bar: Bar, inUse: Rhythm): Rhythm | null {
	const free = freeTicks(bar);
	// Whole ticks, as the bar's time is counted: the last note of a septuplet fits.
	if (Math.round(beatTicks(inUse)) <= free) return inUse;
	const duration = longestFitting(free, inUse.duration);
	return duration === null ? null : plainRhythm(duration);
}

/** A rest of the given rhythm. */
export function restBeat(rhythm: Rhythm): Beat {
	const beat = new alphaTab.model.Beat();
	Object.assign(beat, rhythmOf(rhythm));
	beat.isEmpty = false;
	return beat;
}

/** The single empty beat of a bar with nothing in it. */
export function emptyBeat(): Beat {
	const beat = new alphaTab.model.Beat();
	beat.duration = Duration.Whole;
	beat.isEmpty = true;
	return beat;
}

export function noteOn(beat: Beat, string: number): Note | null {
	return beat.notes.find((note) => note.string === string) ?? null;
}

export function newNote(string: number, fret: number): Note {
	const note = new alphaTab.model.Note();
	note.string = string;
	note.fret = fret;
	return note;
}

/** Inserts a beat into a voice at an index; `refinish` re-chains it. */
export function insertBeat(voice: Voice, index: number, beat: Beat): void {
	beat.voice = voice;
	voice.beats.splice(index, 0, beat);
	voice.beats.forEach((each, position) => (each.index = position));
}

export function removeBeat(voice: Voice, beat: Beat): void {
	const index = voice.beats.indexOf(beat);
	if (index >= 0) voice.beats.splice(index, 1);
	voice.beats.forEach((each, position) => (each.index = position));
}

/**
 * The last instrument, volume and balance change of each kind on some beats:
 * the ones that go on after them.
 */
export function lastChanges(beats: Beat[]): alphaTab.model.Automation[] {
	const last = new Map<alphaTab.model.AutomationType, alphaTab.model.Automation>();
	for (const automation of beats.flatMap((beat) => beat.automations)) {
		const other = last.get(automation.type);
		if (!other || automation.ratioPosition >= other.ratioPosition) {
			last.set(automation.type, automation);
		}
	}
	return [...last.values()];
}

/** Gives every voice of the staff at least one beat, as the editor needs a place for the caret. */
export function ensureBeats(staff: Staff): void {
	for (const bar of staff.bars) {
		for (const voice of bar.voices) {
			if (voice.beats.length === 0) voice.addBeat(emptyBeat());
		}
	}
}

/** Every note of a staff, all voices. */
function* notesOf(staff: Staff): Generator<Note> {
	for (const bar of staff.bars) {
		for (const voice of bar.voices) {
			for (const beat of voice.beats) yield* beat.notes;
		}
	}
}

/**
 * Clears the links alphaTab derives from positions on every beat and note of
 * the staff, keeps the explicit ones (slurs) whose notes are still there, and
 * finishes the staff again. Call after any change to the staff's beats or notes.
 */
export function refinish(staff: Staff, settings: Settings | null): void {
	clearDerived(staff);
	finishPickups(staff.track.score, () => {
		// A shared data bag makes alphaTab resolve ties again (without one it skips them).
		staff.finish(settings as Settings, new Map());
	});
}

/**
 * Runs `finish` (of a staff or of the whole score) with the pickup bars as long
 * as their notes. alphaTab makes such a bar as long as its longest voice and a
 * whole-bar rest as long as its bar, so the rests of the other tracks would
 * hold it at the length it had. The bars after a pickup start where it ends.
 */
export function finishPickups(score: Score, finish: () => void): void {
	const rests = score.masterBars
		.filter((masterBar) => masterBar.isAnacrusis)
		.flatMap(({ index }) => score.tracks.flatMap((track) => track.staves.map((s) => s.bars[index])))
		.flatMap((bar) => bar.voices.flatMap((voice) => voice.beats))
		.filter((beat) => beat.isFullBarRest);
	for (const rest of rests) rest.playbackDuration = 0;
	finish();
	if (score.masterBars.some((masterBar) => masterBar.isAnacrusis)) {
		const shared = new Map<string, unknown>();
		for (const masterBar of score.masterBars) masterBar.finish(shared);
	}
	for (const rest of rests) {
		rest.playbackDuration = rest.displayDuration = barLength(rest.voice.bar);
	}
}

/** Clears what alphaTab derives from positions on every beat, note and pedal mark of the staff (see refinish). */
export function clearDerived(staff: Staff): void {
	const live = new Set(notesOf(staff));
	for (const bar of staff.bars) {
		for (const mark of bar.sustainPedals) {
			mark.previousPedalMarker = null;
			mark.nextPedalMarker = null;
		}
		for (const voice of bar.voices) {
			voice.beats.forEach((beat, index) => {
				beat.index = index;
				beat.voice = voice;
				beat.previousBeat = null;
				beat.nextBeat = null;
				beat.tupletGroup = null;
				beat.isLetRing = false;
				beat.isPalmMute = false;
				beat.isEffectSlurOrigin = false;
				beat.effectSlurOrigin = null;
				beat.effectSlurDestination = null;
				beat.noteStringLookup.clear();
				beat.noteValueLookup.clear();
				beat.notes.forEach((note, position) => {
					note.index = position;
					note.beat = beat;
					if (note.string >= 0) beat.noteStringLookup.set(note.string, note);
					clearDerivedLinks(note, live);
				});
			});
		}
	}
}

function clearDerivedLinks(note: Note, live: Set<Note>): void {
	note.tieOrigin = null;
	note.tieDestination = null;
	note.hammerPullOrigin = null;
	note.hammerPullDestination = null;
	note.slideTarget = null;
	note.slideOrigin = null;
	note.letRingDestination = null;
	note.palmMuteDestination = null;
	note.bendOrigin = null;
	note.isEffectSlurOrigin = false;
	note.hasEffectSlur = false;
	note.effectSlurOrigin = null;
	note.effectSlurDestination = null;
	// Internal to alphaTab (not in its typings), derived like the rest.
	const internal = note as unknown as { effectSlur: unknown; effectSlurSegment: unknown };
	internal.effectSlur = null;
	internal.effectSlurSegment = null;
	// Slurs are set by the importer, not derived: kept while both notes exist.
	if (note.slurOrigin && !live.has(note.slurOrigin)) {
		note.slurOrigin = null;
		note.isSlurDestination = false;
	}
	if (note.slurDestination && !live.has(note.slurDestination)) note.slurDestination = null;
}

/**
 * Reads a score beside one being edited. alphaTab numbers beats and notes from 0
 * again for every score it reads, and its Guitar Pro writer goes by those
 * numbers: without putting the counters back, the next edit would reuse some.
 */
export function beside<T>(read: () => T): T {
	const { Note, Beat, Voice, Bar } = alphaTab.model as unknown as Record<
		string,
		Record<string, number>
	>;
	const ids = [
		Note.globalNoteId,
		Beat._globalBeatId,
		Voice._globalVoiceId,
		Bar._globalBarId
	] as const;
	try {
		return read();
	} finally {
		[Note.globalNoteId, Beat._globalBeatId, Voice._globalVoiceId, Bar._globalBarId] = ids;
	}
}
