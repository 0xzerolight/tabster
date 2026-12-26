// Where the detected chord names go on the drawn notation ("Detect chords"):
// above the shown track's first staff, at the beat where each chord starts.
// alphaTab leaves room for them above every line while detection is on
// (`CHORD_ROOM`); the page draws them over the notation, so they are never
// part of the score.

import type * as alphaTab from '@coderline/alphatab';
import type { ChordMark } from './chords';
import { keepApart, type WordRoom } from './lyrics';

/** The room above each line of the notation for the names, at 100% zoom. */
export const CHORD_ROOM = 22;

/** The names' size and weight, and the least gap between two, at 100% zoom. */
export const CHORD_TEXT = { size: 12, weight: 600, gap: 6 } as const;

/** What a bar needs for the names that start in it to stand side by side. */
export function chordRooms(
	marks: readonly ChordMark[],
	width: (name: string) => number
): (bar: number) => WordRoom[] {
	const rooms = new Map<number, WordRoom[]>();
	// From the last name back: what stands from each one to the bar's end.
	for (const { bar, start, name } of marks.toReversed()) {
		const after = rooms.get(bar) ?? [];
		const room = (after.at(-1)?.room ?? 0) + width(name) + CHORD_TEXT.gap;
		rooms.set(bar, [...after, { tick: start, room }]);
	}
	return (bar) => rooms.get(bar) ?? [];
}

/** A chord name and where its left edge and top go, relative to alphaTab's element. */
export interface ChordLabel {
	x: number;
	y: number;
	name: string;
	/** The master bar, from 0. */
	bar: number;
}

/**
 * The labels for the marks, on the shown track as alphaTab last drew it: where
 * their chords start, but none over another. `width` measures a name as drawn
 * at the zoom `scale`.
 */
export function placeChords(
	lookup: alphaTab.rendering.BoundsLookup,
	track: alphaTab.model.Track,
	marks: readonly ChordMark[],
	width: (name: string) => number,
	scale: number
): ChordLabel[] {
	return lookup.staffSystems.flatMap(({ bars }) => {
		const labels = bars.flatMap((bar) =>
			marks
				.filter((mark) => mark.bar === bar.index)
				.map(({ start, name }) => {
					const beat = track.staves[0]?.bars[bar.index]?.voices[0]?.beats.find(
						(each) => each.playbackStart === start
					);
					const bounds = beat ? lookup.findBeat(beat) : null;
					// Without a beat starting there (a note held across), the place in the bar by time.
					const duration = track.score.masterBars[bar.index]?.calculateDuration() ?? 0;
					const { x: left, y, w } = bar.realBounds;
					const x = bounds
						? bounds.visualBounds.x
						: left + (duration > 0 ? (start / duration) * w : 0);
					return { x, y, name, bar: bar.index, size: width(name) };
				})
		);
		if (!labels.length) return [];
		const first = bars[0].realBounds;
		const last = bars[bars.length - 1].realBounds;
		const line = { left: first.x, right: last.x + last.w, gap: CHORD_TEXT.gap * scale };
		keepApart(labels, line);
		return labels.map(({ x, y, name, bar }) => ({ x, y, name, bar }));
	});
}
