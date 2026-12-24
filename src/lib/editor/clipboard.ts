// Copy, cut and paste of whole bars of one track, as Guitar Pro does with a
// bar selection: copying keeps detached copies of the bars' beats (every
// voice); pasting replaces the bars from the caret's on, adding bars at the
// end of the score (in every track) when the copy runs past it; cutting copies
// and leaves the bars empty. Pasted notes keep their string counted from the
// top, so a copy from a six-string track fits a seven-string one; notes on
// strings the target does not have are left out. Drum bars go into drum tracks
// only, as hits of the same pieces.

import * as alphaTab from '@coderline/alphatab';
import { moveHits } from './drums';
import { adoptChord } from './names';
import { captureBars, cloneBeat, type BarsSnapshot } from './snapshot';
import { emptyBeat, lastChanges, type Bar, type Beat, type Score, type Staff } from './model';
import {
	blankColumn,
	insertColumns,
	removeColumns,
	type BarColumn,
	type ScoreStep
} from './structure';
import { shiftStrings } from './tracks';
import type { Caret } from './caret';

/** Copied bars: per bar, per voice, detached beats; and the open strings and chords of the staff they came from. */
export interface BarsClip {
	bars: Beat[][][];
	open: number[];
	/** The chords by the id the beats have. */
	chords: ReadonlyMap<string, alphaTab.model.Chord>;
	/** The pieces the copied hits refer to; null when they are notes on strings. */
	articulations: BarsSnapshot['articulations'] | null;
}

/** The pitch of each open string, the highest first, with the capo on. */
const openStrings = (staff: Staff) => staff.tuning.map((pitch) => pitch + staff.capo);

/** Whether copied bars can go into a staff: hits into drums, notes on strings into strings. */
export const fits = (clip: BarsClip, staff: Staff) =>
	(clip.articulations !== null) === staff.isPercussion;

/** Copies bars `first` to `last` (inclusive) of the staff. */
export function copyBars(staff: Staff, first: number, last: number): BarsClip {
	const { bars, articulations } = captureBars(staff, first, last);
	return {
		bars,
		open: openStrings(staff),
		chords: new Map(staff.chords),
		articulations: staff.isPercussion ? articulations : null
	};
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
function fitBeat(beat: Beat, clip: BarsClip, staff: Staff): Beat {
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
			const fit = (beat: Beat) => {
				const copy = fitBeat(beat, clip, staff);
				const chord = clip.chords.get(copy.chordId ?? '');
				copy.chordId = chord ? adoptChord(staff, chords, chord) : null;
				return copy;
			};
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
