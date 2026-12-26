// Where the pitch button goes on the drawn notation: over the tuning letters
// at the start of the first line, left of the tempo mark and the section's
// name, which start over the first beat. A staff without letters (drums, a
// piano, the sheet) has it at the same place, over its clef. The page draws
// it over the notation, so it is never part of the score.

import type * as alphaTab from '@coderline/alphatab';

/** The button's left edge, top and height, relative to alphaTab's element. */
export interface PitchPlace {
	x: number;
	y: number;
	height: number;
}

const BUTTON = {
	/** Its height in pixels; it follows the zoom only this far, to stay readable and out of the way. */
	height: 20,
	scale: { min: 0.75, max: 1.25 },
	/**
	 * From the top line of the staff to the button, at 100% zoom: the bar number
	 * and the clef's top are there. With staves under each other the number
	 * stands higher, over the bracket that joins them.
	 */
	clear: 14,
	clearStacked: 26,
	/** Between it and the page's edge, in pixels. */
	margin: 5
};

/** What alphaTab leaves above the first staff at 100% zoom: a visible tempo mark, or the bar number alone. */
const ABOVE = { tempo: 25, number: 11 };

const buttonHeight = (scale: number) =>
	BUTTON.height * Math.min(BUTTON.scale.max, Math.max(BUTTON.scale.min, scale));

/**
 * The room to add above the first line for the button, at 100% zoom, where
 * what alphaTab leaves there (`padding`, its own round the notation in pixels at
 * any zoom, and the marks over the first bar) is too little: no tempo mark, or
 * staves under each other.
 */
export function pitchRoom(track: alphaTab.model.Track, scale: number, padding: number): number {
	const tempo = track.score.masterBars[0]?.tempoAutomations.some((change) => change.isVisible);
	const there = padding / scale + (tempo ? ABOVE.tempo : ABOVE.number);
	const staves = track.staves.flatMap((staff) =>
		[staff.showStandardNotation, staff.showTablature].filter(Boolean)
	);
	const clear = staves.length > 1 ? BUTTON.clearStacked : BUTTON.clear;
	return Math.max(0, Math.ceil((buttonHeight(scale) + BUTTON.margin) / scale + clear - there));
}

/** The button's place on the notation as alphaTab last drew it; null while nothing is drawn. */
export function pitchPlace(
	lookup: alphaTab.rendering.BoundsLookup,
	scale: number
): PitchPlace | null {
	const line = lookup.staffSystems[0];
	const staves = line?.bars[0]?.bars ?? [];
	if (!staves.length) return null;
	const height = buttonHeight(scale);
	const clear = staves.length > 1 ? BUTTON.clearStacked : BUTTON.clear;
	return {
		x: line.realBounds.x,
		y: staves[0].visualBounds.y - clear * scale - height,
		height
	};
}
