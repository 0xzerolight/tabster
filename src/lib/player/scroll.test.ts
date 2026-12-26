import type * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { MARGIN, NotationScroll } from './scroll';

type BeatBounds = alphaTab.rendering.BeatBounds;
type MasterBarBounds = alphaTab.rendering.MasterBarBounds;

/** Ten lines of two bars, 100 high, the first 30 down: what stands over it. Each bar is 200 wide. */
function page() {
	const lookup = { staffSystems: [] as unknown[] };
	const bars: MasterBarBounds[] = [];
	for (let index = 0; index < 10; index++) {
		const line = {
			index,
			realBounds: { x: 20, y: 30 + index * 100, w: 400, h: 100 },
			boundsLookup: lookup
		};
		lookup.staffSystems.push(line);
		for (const x of [40, 240]) {
			bars.push({
				index: bars.length,
				staffSystemBounds: line,
				visualBounds: { x, y: line.realBounds.y, w: 200, h: 100 }
			} as unknown as MasterBarBounds);
		}
	}
	return bars;
}

/** The horizontal layout: every bar on one line. */
function strip() {
	const line = {
		index: 0,
		realBounds: { x: 20, y: 30, w: 2000, h: 100 },
		boundsLookup: { staffSystems: [] as unknown[] }
	};
	line.boundsLookup.staffSystems.push(line);
	return Array.from(
		{ length: 10 },
		(_, index) =>
			({
				index,
				staffSystemBounds: line,
				visualBounds: { x: 60 + index * 200, y: 30, w: 200, h: 100 }
			}) as unknown as MasterBarBounds
	);
}

/** A bar's beats are 50 wide. */
function scroller(bars: MasterBarBounds[], { height = 350, width = 500, horizontal = false } = {}) {
	const viewport = { scrollTop: 0, scrollLeft: 0, clientWidth: width, clientHeight: height };
	const scrollTo = (to: ScrollToOptions) => {
		viewport.scrollTop = to.top ?? viewport.scrollTop;
		viewport.scrollLeft = to.left ?? viewport.scrollLeft;
	};
	const at = { follows: true };
	const scroll = new NotationScroll({
		viewport: Object.assign(viewport, { scrollTo }) as unknown as HTMLElement,
		scale: () => 1,
		horizontal: () => horizontal,
		follows: () => at.follows
	});
	const beatOf = (bar: number, beat: number) =>
		({
			barBounds: { masterBarBounds: bars[bar] },
			realBounds: { x: bars[bar].visualBounds.x + beat * 50, w: 50 }
		}) as unknown as BeatBounds;
	const scrolled = () => (horizontal ? viewport.scrollLeft : viewport.scrollTop);
	/** The cursor on a beat of a bar during playback. */
	const playBeat = (bar: number, beat: number) => {
		scroll.onBeatCursorUpdating(beatOf(bar, beat));
		return scrolled();
	};
	const play = (bar: number) => playBeat(bar, 0);
	const reveal = (bar: number, beat?: number) => {
		scroll.reveal(bars[bar], beat === undefined ? undefined : beatOf(bar, beat));
		return scrolled();
	};
	const pause = (bar: number, beat: number) => {
		scroll.forceScrollTo(beatOf(bar, beat));
		return scrolled();
	};
	return { viewport, at, play, playBeat, reveal, pause };
}

describe('NotationScroll during playback', () => {
	it('stays while the line and the next one are in view', () => {
		// Lines end at 130, 230, 330 and 430; 350 are shown.
		const { play } = scroller(page());
		expect([0, 1, 2, 3].map(play)).toEqual([0, 0, 0, 0]);
	});

	it('brings a line to the top, with its margin, once the next one is out of view', () => {
		const { play } = scroller(page());
		play(2);
		expect(play(4)).toBe(230 - MARGIN);
		// The next line is the second one shown now, and the one after it is too.
		expect(play(6)).toBe(230 - MARGIN);
		expect(play(8)).toBe(430 - MARGIN);
	});

	it('goes back up to a line that is out of view, the first with all that is over it', () => {
		const { play } = scroller(page());
		play(16);
		expect(play(8)).toBe(430 - MARGIN);
		expect(play(0)).toBe(0);
	});

	it('minds the playing line alone where two do not fit', () => {
		const { play } = scroller(page(), { height: 150 });
		expect(play(0)).toBe(0);
		expect(play(2)).toBe(130 - MARGIN);
	});

	it('leaves the notation alone within a line, and while it does not follow', () => {
		const { play, viewport, at } = scroller(page());
		play(0);
		viewport.scrollTop = 500;
		expect(play(1)).toBe(500);
		at.follows = false;
		expect(play(2)).toBe(500);
		at.follows = true;
		expect(play(4)).toBe(230 - MARGIN);
	});

	it('brings each bar to the left edge in the horizontal layout, the first with its tuning letters', () => {
		const { play } = scroller(strip(), { horizontal: true });
		expect([0, 1, 2, 0].map(play)).toEqual([0, 260 - MARGIN, 460 - MARGIN, 0]);
	});

	it('goes on within a bar wider than the window, by the beat that would pass its edge', () => {
		// Bars of four beats; 160 are shown, so two of them behind the margin.
		const { playBeat } = scroller(strip(), { horizontal: true, width: 160 });
		const bar = (index: number) => [0, 1, 2, 3].map((beat) => playBeat(index, beat));
		expect(bar(1)).toEqual([260 - MARGIN, 260 - MARGIN, 360 - MARGIN, 360 - MARGIN]);
		// Repeated alone, it starts at its left edge again.
		expect(bar(1)).toEqual([260 - MARGIN, 260 - MARGIN, 360 - MARGIN, 360 - MARGIN]);
		expect(bar(2)).toEqual([460 - MARGIN, 460 - MARGIN, 560 - MARGIN, 560 - MARGIN]);
	});

	it('stays there when playback pauses and goes on', () => {
		const { playBeat, pause, reveal, viewport } = scroller(strip(), {
			horizontal: true,
			width: 160
		});
		for (const beat of [0, 1, 2, 3]) playBeat(1, beat);
		expect(pause(1, 3)).toBe(360 - MARGIN);
		expect(reveal(1, 3)).toBe(360 - MARGIN);
		// Scrolled away meanwhile, it comes back to the beat.
		viewport.scrollLeft = 0;
		expect(reveal(1, 3)).toBe(410 - MARGIN);
		expect(playBeat(1, 3)).toBe(410 - MARGIN);
	});
});

describe('NotationScroll.reveal', () => {
	it('moves nothing while the bar is in view, whatever is under it', () => {
		const { reveal, viewport } = scroller(page());
		viewport.scrollTop = 110;
		expect(reveal(6)).toBe(110);
	});

	it('brings the line of a bar out of view to the top', () => {
		const { reveal } = scroller(page());
		expect(reveal(19)).toBe(930 - MARGIN);
		expect(reveal(1)).toBe(0);
	});

	it('brings a bar out of view to the left edge in the horizontal layout', () => {
		const { reveal } = scroller(strip(), { horizontal: true });
		expect([1, 5, 6, 0].map(reveal)).toEqual([0, 1060 - MARGIN, 1060 - MARGIN, 0]);
	});
});
