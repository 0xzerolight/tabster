// Where the detected chord names go on the drawn notation ("Detect chords"):
// above the shown track's first staff, at the beat where each chord starts.
// alphaTab leaves room for them above every line while detection is on
// (`CHORD_ROOM`); the page draws them over the notation, so they are never
// part of the score.

import type * as alphaTab from '@coderline/alphatab';
import type { ChordMark } from './chords';

/** The room above each line of the notation for the names, at 100% zoom. */
export const CHORD_ROOM = 22;

/** A chord name and where its left edge and top go, relative to alphaTab's element. */
export interface ChordLabel {
	x: number;
	y: number;
	name: string;
	/** The master bar, from 0. */
	bar: number;
}

/** The labels for the marks, on the shown track as alphaTab last drew it. */
export function placeChords(
	lookup: alphaTab.rendering.BoundsLookup,
	track: alphaTab.model.Track,
	marks: readonly ChordMark[]
): ChordLabel[] {
	const labels: ChordLabel[] = [];
	for (const mark of marks) {
		const bar = lookup.findMasterBarByIndex(mark.bar);
		if (!bar) continue;
		const beat = track.staves[0]?.bars[mark.bar]?.voices[0]?.beats.find(
			(each) => each.playbackStart === mark.start
		);
		const bounds = beat ? lookup.findBeat(beat) : null;
		// Without a beat starting there (a note held across), the place in the bar by time.
		const duration = track.score.masterBars[mark.bar]?.calculateDuration() ?? 0;
		const x = bounds
			? bounds.visualBounds.x
			: bar.realBounds.x + (duration > 0 ? (mark.start / duration) * bar.realBounds.w : 0);
		labels.push({ x, y: bar.realBounds.y, name: mark.name, bar: mark.bar });
	}
	return labels;
}
