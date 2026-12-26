// Loop selections are whole bars, as on Songsterr: a drag across the notation
// selects the bars it touches, and Shift+Left/Right move the right edge.

/** Master bar indices from 0, both ends included. */
export interface BarRange {
	start: number;
	end: number;
}

/** The bars between two bars, in either order. */
export function barRange(from: number, to: number): BarRange {
	return { start: Math.min(from, to), end: Math.max(from, to) };
}

export function containsBar(range: BarRange | null, bar: number): boolean {
	return range !== null && bar >= range.start && bar <= range.end;
}

export function sameRange(a: BarRange | null, b: BarRange | null): boolean {
	return a === b || (a !== null && b !== null && a.start === b.start && a.end === b.end);
}

/**
 * Moves the right edge of a selection by `delta` bars, keeping it within the
 * score and never left of the start, so a selection is at least one bar.
 * Without a selection, moving right selects the current bar; moving left does
 * nothing.
 */
export function moveLoopEnd(
	range: BarRange | null,
	currentBar: number,
	delta: number,
	barCount: number
): BarRange | null {
	if (barCount < 1) return null;
	const last = barCount - 1;
	if (range === null) {
		if (delta <= 0) return null;
		const bar = Math.min(Math.max(currentBar, 0), last);
		return { start: bar, end: bar };
	}
	const start = Math.min(Math.max(range.start, 0), last);
	const end = Math.min(Math.max(range.end + delta, start), last);
	return { start, end };
}

/** Where a bar plays, in MIDI ticks: its first play-through. */
export interface BarTicks {
	start: number;
	end: number;
}

/**
 * The tick range alphaTab plays for a selection: to the very end of its last
 * bar, or a loop comes round early. A note that starts the next bar does not
 * sound: alphaTab's synthesizer plays nothing from the range's end on.
 */
export function rangeTicks(
	range: BarRange,
	ticksOf: (bar: number) => BarTicks
): { startTick: number; endTick: number } {
	const startTick = ticksOf(range.start).start;
	return { startTick, endTick: Math.max(startTick + 1, ticksOf(range.end).end) };
}

/**
 * A cursor position kept inside the ticks a selection plays. alphaTab's
 * synthesizer moves the sound into its playback range but goes on reporting
 * the position it was asked for, so from outside the range it never notices
 * the range's end: the bars sound once, then playback runs on in silence. A
 * position on the end tick itself is silent at once.
 */
export function withinRange(tick: number, ticks: { startTick: number; endTick: number }): number {
	return Math.min(Math.max(tick, ticks.startTick), ticks.endTick - 1);
}
