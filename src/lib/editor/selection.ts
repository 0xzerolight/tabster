// The selection: the beats of the first voice from its anchor to the caret, both
// among them, in the order of the score and on all strings. Pure functions; the
// editor holds the anchor.

import type { Caret } from './caret';
import { isGrace } from './commands';
import type { Beat, Duration, Staff } from './model';

/** A beat's place in the first voice, from 0. */
export type Place = Pick<Caret, 'bar' | 'beat'>;

/** The first and the last selected beat, whichever of them the caret is on. */
export function selectionEnds(anchor: Place, caret: Place): [Place, Place] {
	const before = caret.bar - anchor.bar || caret.beat - anchor.beat;
	return before < 0 ? [caret, anchor] : [anchor, caret];
}

export function selectedBeats(staff: Staff, anchor: Place, caret: Place): Beat[] {
	const [first, last] = selectionEnds(anchor, caret);
	return staff.bars.slice(first.bar, last.bar + 1).flatMap((bar) =>
		bar.voices[0].beats.filter(({ index }) => {
			if (bar.index === first.bar && index < first.beat) return false;
			return bar.index < last.bar || index <= last.beat;
		})
	);
}

/**
 * What the selected beats have in common: the duration (null when they differ),
 * the dot, the tuplet and being rests. Empty bars count for nothing, nor do
 * grace notes for their length, which is not the editor's to set.
 */
export function sharedRhythm(selected: Beat[]) {
	const beats = selected.filter((beat) => !beat.isEmpty);
	const timed = beats.filter((beat) => !isGrace(beat));
	const same = <T>(values: T[]): T | null =>
		values.length > 0 && values.every((value) => value === values[0]) ? values[0] : null;
	return {
		duration: same<Duration>(timed.map((beat) => beat.duration)),
		dotted: same(timed.map((beat) => beat.dots > 0)) ?? false,
		tuplet: Math.max(0, same(timed.map((beat) => beat.tupletNumerator)) ?? 0),
		rest: same(beats.map((beat) => beat.notes.length === 0)) ?? false
	};
}
