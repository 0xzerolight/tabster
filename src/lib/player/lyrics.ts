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

/**
 * A syllable as it is read, from the file's: Guitar Pro has a plus between two
 * words on one note and underscores where a syllable is held. alphaTab's own
 * reader of lyrics does the same.
 */
const shownText = (text: string) =>
	text
		.replaceAll('+', ' ')
		.replace(/[_\s]+$/, '')
		.trim();

/** The syllables of one line of the lyrics in a bar. */
export function sungIn(bar: Bar, line: number): Syllable[] {
	return (bar.voices[0]?.beats ?? []).flatMap((beat) => {
		const text = shownText(beat.lyrics?.[line] ?? '');
		return text ? [{ tick: beat.playbackStart, text }] : [];
	});
}

/** The lines of a staff's lyrics that have words, by number, in order. */
export function lyricLines(staff: Staff): number[] {
	const lines = new Set<number>();
	for (const bar of staff.bars) {
		for (const beat of bar.voices[0]?.beats ?? []) {
			beat.lyrics?.forEach((text, line) => shownText(text) && lines.add(line));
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

/** The pixels that must follow a moment of a bar for the words from it on to stay in the bar. */
export interface WordRoom {
	tick: number;
	room: number;
}

/**
 * The room the words of the given lines need in a bar, in the pixels of
 * `width`, with the words placed as `placeLyrics` does; none without words.
 */
export function wordRooms(
	bar: Bar,
	lines: readonly number[],
	width: (text: string) => number
): WordRoom[] {
	return lines.flatMap((line) => {
		const rooms: WordRoom[] = [];
		// From the last word back: what stands from each one to the bar's end.
		let taken = 0;
		for (const { tick, text } of sungIn(bar, line).reverse()) {
			const size = width(text);
			rooms.push({ tick, room: taken + size / 2 + LYRICS.gap });
			taken += size + LYRICS.gap;
		}
		// The first word may be pushed to where the bar starts.
		return taken ? [...rooms, { tick: 0, room: taken }] : [];
	});
}

/**
 * What a stretch of a bar is taken as after a moment, of its whole: a word
 * sung later than its last eighth may hang over the bar's end, so a single
 * upbeat word does not make a bar wide.
 */
export const shareAfter = (passed: number) => Math.max(1 - passed, 1 / 8);

/**
 * The room a bar needs from its first beat to its end for the words of the
 * given lines to stay in it (`wordRooms`), over a bar whose time is spread
 * evenly; 0 without words.
 */
export function roomForWords(
	bar: Bar,
	lines: readonly number[],
	width: (text: string) => number
): number {
	const duration = bar.masterBar.calculateDuration();
	return Math.max(
		0,
		...wordRooms(bar, lines, width).map(({ tick, room }) => room / shareAfter(tick / duration))
	);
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
 * one before it when they would touch, and the last ones back from the line's
 * right edge if they all fit on the line. `width` measures a word as drawn.
 */
export function placeLyrics(
	lines: readonly LyricLine[],
	width: (text: string) => number,
	scale: number
): LyricWord[] {
	const gap = LYRICS.gap * scale;
	return lines.flatMap((line) => {
		const words: (LyricWord & { size: number })[] = [];
		let taken = -Infinity;
		for (const bar of line.bars) {
			if (!bar.words.length) continue;
			const at = across(bar, 8 * scale);
			for (const word of bar.words) {
				const size = width(word.text);
				const x = Math.max(at(word.tick) - size / 2, taken + gap);
				words.push({ x, y: line.y, text: word.text, size });
				taken = x + size;
			}
		}
		const first = line.bars[0];
		const last = line.bars[line.bars.length - 1];
		const total = words.reduce((sum, { size }) => sum + size + gap, -gap);
		if (words.length && total <= last.right - first.left) {
			let end = last.right;
			for (const word of words.toReversed()) {
				word.x = Math.min(word.x, end - word.size);
				end = word.x - gap;
			}
		}
		return words.map(({ x, y, text }) => ({ x: Math.round(x * 100) / 100, y, text }));
	});
}
