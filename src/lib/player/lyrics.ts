// The song's words under the staff, whichever track is shown. alphaTab draws
// lyrics only on the track that carries them (usually the vocals), so its own
// are switched off and the page draws these over the notation: each syllable
// where its moment of the bar falls among the shown track's beats. A file may
// have several lines of lyrics (Guitar Pro five, each from a bar of its own):
// the verses are stacked, a line always at the same height, as alphaTab does.

import type * as alphaTab from '@coderline/alphatab';

type Staff = alphaTab.model.Staff;
type Bar = alphaTab.model.Bar;
type Score = alphaTab.model.Score;

/**
 * The room one line of words takes under the staff and each further one, their
 * size, how far under the room's top their baseline is and the least gap
 * between two words, in pixels at 100% zoom.
 */
export const LYRICS = { height: 20, line: 16, size: 12, baseline: 14, gap: 4 } as const;

/** A syllable and when in the bar it is sung. */
export interface Syllable {
	tick: number;
	text: string;
}

/** The syllables of one line of the lyrics in a bar. */
export function sungIn(bar: Bar, line: number): Syllable[] {
	return (bar.voices[0]?.beats ?? []).flatMap((beat) => {
		const text = beat.lyrics?.[line]?.trim();
		return text ? [{ tick: beat.playbackStart, text }] : [];
	});
}

/** The lines of a staff's lyrics that have words, by number, in order. */
export function lyricLines(staff: Staff): number[] {
	const lines = new Set<number>();
	for (const bar of staff.bars) {
		for (const beat of bar.voices[0]?.beats ?? []) {
			beat.lyrics?.forEach((text, line) => text.trim() && lines.add(line));
		}
	}
	return [...lines].sort((a, b) => a - b);
}

/** The staff whose words are shown: the shown track's, else the first track's that has any. */
export function lyricStaff(score: Score, shown: number): Staff | null {
	const own = score.tracks[shown]?.staves[0];
	if (own && lyricLines(own).length) return own;
	for (const track of score.tracks) {
		for (const staff of track.staves) if (lyricLines(staff).length) return staff;
	}
	return null;
}

/** A moment of a bar and where it is drawn. */
export interface TimeMark {
	tick: number;
	x: number;
}

/** One bar of a line of the notation. */
export interface LyricBar {
	left: number;
	right: number;
	/** The bar's length in ticks. */
	duration: number;
	/** The shown track's beats: when each starts and where it is drawn. */
	marks: TimeMark[];
	/** The syllables sung in the bar and when. */
	words: Syllable[];
}

/** One line of the lyrics under one line of the notation. */
export interface LyricLine {
	/** The baseline of the words. */
	y: number;
	bars: LyricBar[];
}

/** A word and where its left edge goes. */
export interface LyricWord {
	x: number;
	y: number;
	text: string;
}

/** Where a moment of the bar falls: between the beats drawn around it. */
function across(bar: LyricBar, inset: number): (tick: number) => number {
	const marks = [...bar.marks].sort((a, b) => a.tick - b.tick);
	if (!marks.length || marks[0].tick > 0) marks.unshift({ tick: 0, x: bar.left + inset });
	marks.push({ tick: Math.max(bar.duration, marks[marks.length - 1].tick), x: bar.right });
	return (tick) => {
		for (let index = 1; index < marks.length; index++) {
			const from = marks[index - 1];
			const to = marks[index];
			if (tick > to.tick) continue;
			const share = to.tick === from.tick ? 0 : (tick - from.tick) / (to.tick - from.tick);
			return from.x + (to.x - from.x) * share;
		}
		return bar.right;
	};
}

/**
 * The words of each line, centred on their moment, each pushed right of the
 * one before it when they would touch. `width` measures a word as drawn.
 */
export function placeLyrics(
	lines: readonly LyricLine[],
	width: (text: string) => number,
	scale: number
): LyricWord[] {
	const words: LyricWord[] = [];
	for (const line of lines) {
		let taken = -Infinity;
		for (const bar of line.bars) {
			if (!bar.words.length) continue;
			const at = across(bar, 8 * scale);
			for (const word of bar.words) {
				const size = width(word.text);
				const x = Math.max(at(word.tick) - size / 2, taken + LYRICS.gap * scale);
				words.push({ x: Math.round(x * 100) / 100, y: line.y, text: word.text });
				taken = x + size;
			}
		}
	}
	return words;
}
