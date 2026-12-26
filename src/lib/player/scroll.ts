// How the notation scrolls with the playback cursor, as on Songsterr: when
// playback moves to a new line, only if that line and the next are not both in
// view, so the eye can read ahead; then the new line comes to the top. In the
// horizontal layout each bar comes to the left edge as it starts, and in a bar
// wider than the window each beat that would pass its right edge. alphaTab
// scrolls at every line, wherever it is on the screen, so Tabster takes its
// scrolling over (its scroll handler hook); alphaTab still says where the
// cursor is.

import type * as alphaTab from '@coderline/alphatab';

type BeatBounds = alphaTab.rendering.BeatBounds;
type MasterBarBounds = alphaTab.rendering.MasterBarBounds;
type StaffSystemBounds = alphaTab.rendering.StaffSystemBounds;

/**
 * Kept above a line at the top and left of a bar at the edge, at 100% zoom:
 * marks like "P.M." and the bar's number reach over what alphaTab counts as theirs.
 */
export const MARGIN = 16;

/** The scrolling element, as far as this reads and scrolls it. */
type Viewport = Pick<
	HTMLElement,
	'scrollTop' | 'scrollLeft' | 'clientWidth' | 'clientHeight' | 'scrollTo'
>;

export interface ScrollOptions {
	viewport: Viewport;
	/** The zoom, 1 for 100%. */
	scale: () => number;
	/** Whether the whole song is one line. */
	horizontal: () => boolean;
	/** Whether the notation goes with the cursor now. */
	follows: () => boolean;
}

/** Whether a stretch is wholly shown; the browser may round where it scrolled to. */
const shown = (start: number, end: number, scroll: number, size: number) =>
	start >= scroll - 1 && end <= scroll + size + 1;

export class NotationScroll implements alphaTab.IScrollHandler {
	#options: ScrollOptions;
	/** Where the line (in the horizontal layout: the bar) playing last starts. */
	#playing = -1;
	/** In the horizontal layout: what is at the left edge, or on its way there. */
	#edge = 0;

	constructor(options: ScrollOptions) {
		this.#options = options;
	}

	/**
	 * Brings a bar into view: its line to the top, or itself to the left edge,
	 * unless it is in view. Of a bar wider than the window, the beat given.
	 */
	reveal(bar: MasterBarBounds, beat?: BeatBounds): void {
		const { viewport } = this.#options;
		const line = bar.staffSystemBounds!;
		const top = this.#top(line);
		if (!shown(top, bottom(line), viewport.scrollTop, viewport.clientHeight)) {
			viewport.scrollTop = top;
		}
		const { x, w } = bar.visualBounds;
		const start = this.#left(bar);
		const part =
			beat && x + w - start > viewport.clientWidth
				? beat.realBounds
				: { x: start, w: x + w - start };
		if (!this.#across(part, viewport.scrollLeft)) viewport.scrollLeft = this.#left(bar, beat);
		this.#edge = viewport.scrollLeft;
	}

	/** alphaTab asks for the cursor when playback pauses. */
	forceScrollTo(beat: BeatBounds): void {
		if (this.#options.follows()) this.reveal(beat.barBounds.masterBarBounds, beat);
	}

	onBeatCursorUpdating(beat: BeatBounds): void {
		const { viewport, horizontal, follows } = this.#options;
		if (!follows()) return;
		const bar = beat.barBounds.masterBarBounds;
		const line = bar.staffSystemBounds!;
		const place = horizontal() ? bar.visualBounds.x : line.realBounds.y;
		const inView = !horizontal() || this.#across(beat.realBounds, this.#edge);
		if (place === this.#playing && inView) return;
		this.#playing = place;
		if (horizontal()) {
			this.#edge = this.#left(bar, beat);
			viewport.scrollTo({ left: this.#edge, behavior: 'smooth' });
			return;
		}
		const top = this.#top(line);
		const next = line.boundsLookup.staffSystems[line.index + 1];
		// Where two lines do not fit, the one playing alone decides.
		const both = next && bottom(next) - top <= viewport.clientHeight;
		if (!shown(top, bottom(both ? next : line), viewport.scrollTop, viewport.clientHeight)) {
			viewport.scrollTo({ top, behavior: 'smooth' });
		}
	}

	[Symbol.dispose](): void {}

	/** Where the notation is scrolled to for a line to be at the top: the first with all that is over it. */
	#top(line: StaffSystemBounds): number {
		return line.index === 0 ? 0 : this.#before(line.realBounds.y);
	}

	/**
	 * And for a bar to be at the left edge: the first with the tuning letters
	 * before it. For the beat instead where the window ends before it does.
	 */
	#left(bar: MasterBarBounds, beat?: BeatBounds): number {
		const start = bar.index === 0 ? 0 : this.#before(bar.visualBounds.x);
		return !beat || this.#across(beat.realBounds, start) ? start : this.#before(beat.realBounds.x);
	}

	/** Whether the window, scrolled so far, shows something from side to side. */
	#across({ x, w }: { x: number; w: number }, scroll: number): boolean {
		return shown(x, x + w, scroll, this.#options.viewport.clientWidth);
	}

	#before(edge: number): number {
		return Math.floor(edge - MARGIN * this.#options.scale());
	}
}

const bottom = (line: StaffSystemBounds) => line.realBounds.y + line.realBounds.h;
