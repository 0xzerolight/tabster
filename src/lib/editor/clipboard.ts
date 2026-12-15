// Copy, cut and paste of whole bars of one track, as Guitar Pro does with a
// bar selection: copying keeps detached copies of the bars' beats (every
// voice); pasting replaces the bars from the caret's on, adding bars at the
// end of the score (in every track) when the copy runs past it; cutting copies
// and leaves the bars empty. Pasted notes keep their string counted from the
// top, so a copy from a six-string track fits a seven-string one; notes on
// strings the target does not have are left out.

import * as alphaTab from '@coderline/alphatab';
import { captureBars, cloneBeat } from './snapshot';
import { emptyBeat, type Beat, type Score, type Staff } from './model';
import {
	blankColumn,
	insertColumns,
	removeColumns,
	type BarColumn,
	type ScoreStep
} from './structure';
import type { Caret } from './caret';

/** Copied bars: per bar, per voice, detached beats; and the strings of the staff they came from. */
export interface BarsClip {
	bars: Beat[][][];
	strings: number;
}

/** Copies bars `first` to `last` (inclusive) of the staff. */
export function copyBars(staff: Staff, first: number, last: number): BarsClip {
	return {
		bars: captureBars(staff, first, last).bars,
		strings: staff.tuning.length
	};
}

/** Each voice's beats taken out, the voices kept; put back by `putBeats`. */
type Beats = Beat[][];

function takeBeats(staff: Staff, bar: number): Beats {
	return staff.bars[bar].voices.map((voice) => voice.beats);
}

function putBeats(staff: Staff, bar: number, beats: Beats): void {
	const target = staff.bars[bar];
	target.voices.forEach((voice, index) => {
		voice.beats = [];
		for (const beat of beats[index] ?? [emptyBeat()]) voice.addBeat(beat);
	});
}

/** Leaves bars `first` to `last` of the staff empty (every voice); false when they already are. */
export function clearBarsStep(staff: Staff, first: number, last: number): ScoreStep | false {
	const bars = staff.bars.slice(first, last + 1);
	if (bars.every((bar) => bar.voices.every((voice) => voice.beats.every((beat) => beat.isEmpty)))) {
		return false;
	}
	const before = bars.map((bar) => takeBeats(staff, bar.index));
	const after = bars.map((bar) => bar.voices.map(() => [emptyBeat()]));
	return {
		apply: () => after.forEach((beats, offset) => putBeats(staff, first + offset, beats)),
		revert: () => before.forEach((beats, offset) => putBeats(staff, first + offset, beats)),
		firstBar: first
	};
}

/** A copied beat for a staff with `strings` strings, from one with `from` (counted from the top). */
function fitBeat(beat: Beat, from: number, strings: number): Beat {
	const copy = cloneBeat(beat);
	const shift = strings - from;
	if (shift === 0) return copy;
	for (const note of [...copy.notes]) {
		if (note.string + shift < 1) copy.removeNote(note);
		else note.string += shift;
	}
	return copy;
}

/**
 * Pastes the clip into the caret's staff from the caret's bar on. Bars past
 * the end of the score are added to every track first. A bar with more
 * voices than the clip keeps them, empty.
 */
export function pasteStep(score: Score, staff: Staff, caret: Caret, clip: BarsClip): ScoreStep {
	const first = caret.bar;
	const missing = Math.max(0, first + clip.bars.length - score.masterBars.length);
	const like = score.masterBars.length - 1;
	const added: BarColumn[] = Array.from({ length: missing }, () => blankColumn(score, like));
	const existing = clip.bars.length - missing;
	const before = Array.from({ length: existing }, (_, offset) => {
		const bar = staff.bars[first + offset];
		return { voices: bar.voices.length, beats: takeBeats(staff, first + offset) };
	});
	// The pasted beats: built once, so redo puts back the same objects undo took out.
	const pasted = clip.bars.map((voices) =>
		voices.map((beats) => beats.map((beat) => fitBeat(beat, clip.strings, staff.tuning.length)))
	);
	return {
		apply() {
			insertColumns(score, score.masterBars.length, added);
			pasted.forEach((voices, offset) => {
				const bar = staff.bars[first + offset];
				while (bar.voices.length < voices.length) bar.addVoice(new alphaTab.model.Voice());
				putBeats(staff, first + offset, voices);
			});
		},
		revert() {
			before.forEach(({ voices, beats }, offset) => {
				const bar = staff.bars[first + offset];
				bar.voices.splice(voices);
				putBeats(staff, first + offset, beats);
			});
			removeColumns(score, score.masterBars.length - missing, missing);
		},
		firstBar: first,
		caret: { ...caret, bar: first, beat: 0 }
	};
}
