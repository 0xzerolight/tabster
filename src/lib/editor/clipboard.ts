// Copy, cut and paste of whole bars or of selected beats of one track, as Guitar
// Pro does. Copying bars keeps detached copies of their beats (every voice);
// pasting them replaces the bars from the caret's on, adding bars at the end of
// the score (in every track) when the copy runs past it; cutting copies and
// leaves the bars empty. Copied beats go in at the caret, or over the selected
// ones, and nothing else moves to another bar. Pasted notes keep their string
// counted from the top, so a copy from a six-string track fits a seven-string
// one; notes on strings the target does not have are left out. Drum bars and
// beats go into drum tracks only, as hits of the same pieces.

import * as alphaTab from '@coderline/alphatab';
import { moveHits } from './drums';
import { adoptChord } from './names';
import { captureBars, cloneBeat, type BarsSnapshot } from './snapshot';
import {
	emptyBeat,
	insertBeat,
	lastChanges,
	removeBeat,
	type Bar,
	type Beat,
	type Score,
	type Staff
} from './model';
import {
	blankColumn,
	insertColumns,
	removeColumns,
	type BarColumn,
	type ScoreStep
} from './structure';
import { shiftStrings } from './tracks';
import { beatAt, type Caret } from './caret';
import type { Place } from './selection';

/** The staff a copy came from: its open strings, chords and pieces. */
interface ClipSource {
	open: number[];
	/** The chords by the id the beats have. */
	chords: ReadonlyMap<string, alphaTab.model.Chord>;
	/** The pieces the copied hits refer to; null when they are notes on strings. */
	articulations: BarsSnapshot['articulations'] | null;
}

/** Copied bars: per bar, per voice, detached beats. */
export interface BarsClip extends ClipSource {
	bars: Beat[][][];
	beats?: undefined;
}

/** Copied beats of the first voice, detached, one run whichever bars they were in. */
export interface BeatsClip extends ClipSource {
	beats: Beat[];
	bars?: undefined;
}

export type Clip = BarsClip | BeatsClip;

/** The pitch of each open string, the highest first, with the capo on. */
const openStrings = (staff: Staff) => staff.tuning.map((pitch) => pitch + staff.capo);

/** Whether a copy can go into a staff: hits into drums, notes on strings into strings. */
export const fits = (clip: ClipSource, staff: Staff) =>
	(clip.articulations !== null) === staff.isPercussion;

const sourceOf = (staff: Staff): ClipSource => ({
	open: openStrings(staff),
	chords: new Map(staff.chords),
	articulations: staff.isPercussion ? [...staff.track.percussionArticulations] : null
});

/** Copies bars `first` to `last` (inclusive) of the staff. */
export const copyBars = (staff: Staff, first: number, last: number): BarsClip => ({
	bars: captureBars(staff, first, last).bars,
	...sourceOf(staff)
});

/** Copies beats of the staff but for the placeholders of empty bars; null when there is nothing else. */
export function copyBeats(staff: Staff, selected: Beat[]): BeatsClip | null {
	const beats = selected.filter((beat) => !beat.isEmpty).map(cloneBeat);
	return beats.length > 0 ? { beats, ...sourceOf(staff) } : null;
}

/**
 * Puts beats into every voice of a bar (an empty beat where there are none) in
 * place of its own. Instrument, volume and balance changes are kept on beats but
 * go on until the next change, so they are the bar's, not its notes': the last
 * of each kind in the old beats moves to the new first beat, and changes on
 * `beats` must have been taken off.
 */
function replaceBeats(bar: Bar, beats: Beat[][]): void {
	const changes = lastChanges(bar.voices.flatMap((voice) => voice.beats));
	bar.voices.forEach((voice, index) => {
		voice.beats = [];
		for (const beat of beats[index] ?? [emptyBeat()]) voice.addBeat(beat);
	});
	bar.voices[0].beats[0].automations = changes;
}

/** Leaves bars `first` to `last` of the staff empty (every voice); false when they already are. */
export function clearBarsStep(staff: Staff, first: number, last: number): ScoreStep | false {
	const bars = () => staff.bars.slice(first, last + 1);
	if (
		bars().every((bar) => bar.voices.every((voice) => voice.beats.every((beat) => beat.isEmpty)))
	) {
		return false;
	}
	return {
		apply: () => bars().forEach((bar) => replaceBeats(bar, [])),
		revert: () => {},
		touches: { staves: [staff], first, last },
		firstBar: first
	};
}

/**
 * A copied beat for another staff: its notes on the same strings, counted from
 * the top (a trill keeps its frets), or its hits on the same pieces, without
 * instrument, volume and balance changes.
 */
function fitBeat(beat: Beat, clip: ClipSource, staff: Staff): Beat {
	const copy = cloneBeat(beat);
	copy.automations = [];
	if (clip.articulations) {
		moveHits(copy, clip.articulations, staff.track);
		return copy;
	}
	const from = clip.open;
	const to = openStrings(staff);
	shiftStrings(copy, to.length - from.length);
	for (const note of copy.notes) {
		if (!note.isTrill) continue;
		const string = to.length - note.string;
		note.trillValue += to[string] - from[string];
	}
	return copy;
}

/** `fitBeat` for each beat, their chords put among `chords`, which are to become the staff's. */
const fitWithChords =
	(clip: ClipSource, staff: Staff, chords: Map<string, alphaTab.model.Chord>) => (beat: Beat) => {
		const copy = fitBeat(beat, clip, staff);
		const chord = clip.chords.get(copy.chordId ?? '');
		copy.chordId = chord ? adoptChord(staff, chords, chord) : null;
		return copy;
	};

/** A voice holding the single empty beat. */
function emptyVoice(): alphaTab.model.Voice {
	const voice = new alphaTab.model.Voice();
	voice.addBeat(emptyBeat());
	return voice;
}

/**
 * Pastes the clip into the caret's staff from the caret's bar on. Bars past
 * the end of the score are added to every track first. A bar with more
 * voices than the clip keeps them, empty. A clip with more voices than the
 * staff gives every bar of the staff the extra voices, empty: alphaTab links
 * each voice to the same voice of the next bar, so a staff's bars must all
 * have them. False when the clip does not fit the staff.
 */
export function pasteStep(
	score: Score,
	staff: Staff,
	caret: Caret,
	clip: BarsClip
): ScoreStep | false {
	if (!fits(clip, staff)) return false;
	const first = caret.bar;
	const missing = Math.max(0, first + clip.bars.length - score.masterBars.length);
	const like = score.masterBars.length - 1;
	const added: BarColumn[] = Array.from({ length: missing }, () => blankColumn(score, like));
	const existing = clip.bars.length - missing;
	const voices = Math.max(...clip.bars.map((bar) => bar.length));
	const chordsBefore = staff.chords;
	const voicesBefore = staff.bars.map((bar) => bar.voices.length);
	return {
		apply() {
			insertColumns(score, score.masterBars.length, added);
			for (const bar of staff.bars) {
				while (bar.voices.length < voices) bar.addVoice(emptyVoice());
			}
			const chords = new Map(chordsBefore);
			const fit = fitWithChords(clip, staff, chords);
			clip.bars.forEach((voices, offset) => {
				const beats = voices.map((voice) => voice.map(fit));
				replaceBeats(staff.bars[first + offset], beats);
			});
			if (chords.size) staff.chords = chords;
		},
		revert() {
			staff.chords = chordsBefore;
			removeColumns(score, score.masterBars.length - missing, missing);
			staff.bars.forEach((bar, index) => bar.voices.splice(voicesBefore[index]));
		},
		touches: { staves: [staff], first, last: first + existing - 1 },
		firstBar: first,
		caret: { ...caret, bar: first, beat: 0 }
	};
}

/** Moves the changes of beats before it to a beat; of each kind the last counts, its own after theirs. */
function takeChanges(beat: Beat, from: Beat[]): void {
	// alphaTab works a position of 0 out again from the beat.
	for (const change of from.flatMap((each) => each.automations)) change.ratioPosition = 0;
	const changes = lastChanges([...from, beat]);
	for (const each of from) each.automations = [];
	beat.automations = changes;
}

/**
 * Pastes copied beats in place of the selected ones, all where the first of
 * those was; without a selection before the caret's beat (with `behind`, after
 * it), or in place of it when it is a rest or the placeholder of an empty bar. No
 * other beat changes its bar, so a bar may become too long, or empty. The caret
 * goes to the beat after them; `atEnd` when there is none, and it stays on the
 * last of them. False when the clip does not fit the staff.
 */
export function pasteBeatsStep(
	staff: Staff,
	caret: Caret,
	clip: BeatsClip,
	selected: Beat[],
	behind = false
): (ScoreStep & { atEnd: boolean }) | false {
	if (!fits(clip, staff)) return false;
	const under = beatAt(staff, caret);
	const instead = under.notes.length === 0 && !behind;
	const over = selected.length > 0 ? selected : instead ? [under] : [];
	// By their places: undo and redo put other copies of the beats there.
	const replaced = over.map((beat): Place => ({ bar: beat.voice.bar.index, beat: beat.index }));
	const first = replaced[0] ?? { bar: caret.bar, beat: caret.beat + (behind ? 1 : 0) };
	const chordsBefore = staff.chords;
	const after = first.beat + clip.beats.length;
	const left =
		staff.bars[first.bar].voices[0].beats.length -
		replaced.filter(({ bar }) => bar === first.bar).length;
	let next: Place = { bar: first.bar, beat: after };
	const barEnds = after >= left + clip.beats.length;
	const atEnd = barEnds && first.bar === staff.bars.length - 1;
	if (atEnd) next = { bar: first.bar, beat: after - 1 };
	else if (barEnds) next = { bar: first.bar + 1, beat: 0 };
	return {
		apply() {
			const chords = new Map(chordsBefore);
			const beats = clip.beats.map(fitWithChords(clip, staff, chords));
			if (chords.size) staff.chords = chords;
			const voice = staff.bars[first.bar].voices[0];
			const old = replaced.map(({ bar, beat }) => staff.bars[bar].voices[0].beats[beat]);
			const oldIn = (from: alphaTab.model.Voice) => old.filter((beat) => beat.voice === from);
			// Changes go on until the next one, so they are the bar's, not its notes' (see
			// replaceBeats): those of the old beats stay in their bars, and what changes at
			// the start of the bar still does.
			const giving = old.length > 0 ? oldIn(voice) : first.beat === 0 ? [voice.beats[0]] : [];
			takeChanges(beats[0], giving);

			beats.forEach((beat, index) => insertBeat(voice, first.beat + index, beat));
			for (const beat of old) removeBeat(beat.voice, beat);
			for (const later of new Set(old.map((beat) => beat.voice))) {
				if (later === voice) continue;
				if (later.beats.length === 0) later.addBeat(emptyBeat());
				takeChanges(later.beats[0], oldIn(later));
			}
		},
		revert() {
			staff.chords = chordsBefore;
		},
		touches: { staves: [staff], first: first.bar, last: (replaced.at(-1) ?? first).bar },
		firstBar: first.bar,
		caret: { ...caret, ...next },
		atEnd
	};
}
