// The editor's caret: a place in the first voice of one track's staff. Moving
// it is pure arithmetic on the score; nothing here changes the model.

import { knownPiece, pieceBeside } from './drums';
import { rhythmThatFits, stringCount, type Beat, type Rhythm, type Staff } from './model';

export interface Caret {
	/** The track's index in the score. */
	track: number;
	/** The bar's index, from 0. */
	bar: number;
	/** The beat's index in the bar's first voice, from 0. */
	beat: number;
	/**
	 * The string as alphaTab numbers it: 1 is the lowest (the bottom line of
	 * the tab), the string count the highest (the top line). On a drum staff
	 * the caret is on a piece instead.
	 */
	string: number;
	/** The piece of the kit (a `KitPiece`'s key): on a drum staff only. */
	piece?: string;
}

export function sameCaret(a: Caret, b: Caret): boolean {
	return (
		a.track === b.track &&
		a.bar === b.bar &&
		a.beat === b.beat &&
		a.string === b.string &&
		a.piece === b.piece
	);
}

/** The beat under the caret. */
export function beatAt(staff: Staff, caret: Caret): Beat {
	return staff.bars[caret.bar].voices[0].beats[caret.beat];
}

/** The caret moved inside the staff: bar, beat and string within their ranges, on a drum staff a piece it knows. */
export function clampCaret(staff: Staff, caret: Caret): Caret {
	const bar = Math.min(Math.max(0, caret.bar), staff.bars.length - 1);
	const beats = staff.bars[bar].voices[0].beats.length;
	const inside: Caret = {
		track: caret.track,
		bar,
		beat: Math.min(Math.max(0, caret.beat), beats - 1),
		string: Math.min(Math.max(1, caret.string), stringCount(staff))
	};
	if (staff.isPercussion) inside.piece = knownPiece(staff.track, caret.piece);
	return inside;
}

/** Where the caret starts: the first beat, on the top line (the highest string) or the snare. */
export function startCaret(staff: Staff, track: number): Caret {
	return clampCaret(staff, { track, bar: 0, beat: 0, string: stringCount(staff) });
}

/** The caret placed on a beat of the staff (from a click). */
export function caretOn(beat: Beat, { track, string, piece }: Caret): Caret {
	return { track, bar: beat.voice.bar.index, beat: beat.index, string, piece };
}

/**
 * The caret one beat to the left: the previous beat of the bar, or the last
 * beat of the previous bar. It stays at the first beat of the score.
 */
export function caretLeft(staff: Staff, caret: Caret): Caret {
	if (caret.beat > 0) return { ...caret, beat: caret.beat - 1 };
	if (caret.bar === 0) return caret;
	const bar = caret.bar - 1;
	return { ...caret, bar, beat: staff.bars[bar].voices[0].beats.length - 1 };
}

/**
 * The caret one beat to the right: the next beat of the bar. From the last
 * beat of a bar with time left in it, 'append' (Guitar Pro moves on to the
 * free space there; the editor adds a rest of the rhythm in use); from the last
 * beat of a full bar, or one with less time left than any rest takes, the first beat of
 * the next bar. After the last bar, 'addBar' (Guitar Pro adds one there), but
 * only when it has notes: the caret stays in an empty bar or one of rests.
 */
export function caretRight(
	staff: Staff,
	caret: Caret,
	rhythm: Rhythm
): Caret | 'append' | 'addBar' {
	const bar = staff.bars[caret.bar];
	const beats = bar.voices[0].beats;
	if (caret.beat < beats.length - 1) return { ...caret, beat: caret.beat + 1 };
	const rest = rhythmThatFits(bar, rhythm);
	if (rest !== null && !beats.every((beat) => beat.isEmpty)) return 'append';
	if (caret.bar === staff.bars.length - 1) {
		const notes = bar.voices.some((voice) => voice.beats.some((beat) => beat.notes.length > 0));
		return notes ? 'addBar' : caret;
	}
	return { ...caret, bar: caret.bar + 1, beat: 0 };
}

/** The caret on the piece above (-1) or below (1) its own. */
const besidePiece = (staff: Staff, caret: Caret, by: 1 | -1): Caret => ({
	...caret,
	piece: pieceBeside(staff.track, knownPiece(staff.track, caret.piece), by)
});

/** Up: one string or piece higher, toward the top line. It stops at the top. */
export function caretUp(staff: Staff, caret: Caret): Caret {
	if (staff.isPercussion) return besidePiece(staff, caret, -1);
	return { ...caret, string: Math.min(caret.string + 1, stringCount(staff)) };
}

/** Down: one string or piece lower, toward the bottom line. It stops at the bottom. */
export function caretDown(staff: Staff, caret: Caret): Caret {
	if (staff.isPercussion) return besidePiece(staff, caret, 1);
	return { ...caret, string: Math.max(caret.string - 1, 1) };
}

/** The caret at the start of the bar `by` further on; it stays where there is none. */
const barBeside = (staff: Staff, caret: Caret, by: 1 | -1): Caret => {
	const bar = Math.max(0, caret.bar + by);
	return bar < staff.bars.length ? { ...caret, bar, beat: 0 } : caret;
};

/** The moves further than a beat. From within the first bar, `previousBar` goes to its start. */
export const JUMPS = {
	previousBar: (staff, caret) => barBeside(staff, caret, -1),
	nextBar: (staff, caret) => barBeside(staff, caret, 1),
	barStart: (_, caret) => ({ ...caret, beat: 0 }),
	barEnd: (staff, caret) => clampCaret(staff, { ...caret, beat: Infinity }),
	firstBar: (_, caret) => ({ ...caret, bar: 0, beat: 0 }),
	lastBar: (staff, caret) => clampCaret(staff, { ...caret, bar: Infinity, beat: Infinity })
} satisfies Record<string, (staff: Staff, caret: Caret) => Caret>;

/** The string as a guitarist counts it: 1 is the highest (the top line of the tab). */
export function displayString(staff: Staff, string: number): number {
	return stringCount(staff) - string + 1;
}
