import type * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { CURSOR, cursorHandler, staffSpan } from './cursor';

type MasterBarBounds = alphaTab.rendering.MasterBarBounds;
type BeatBounds = alphaTab.rendering.BeatBounds;

/**
 * A bar as alphaTab reports it: the line of notation from 0 to 200 (labels
 * above the staff, the rhythm row under it), each staff between its own lines.
 */
function barOf(...staves: { y: number; h: number }[]): MasterBarBounds {
	return {
		visualBounds: { x: 100, y: 0, w: 300, h: 200 },
		bars: staves.map(({ y, h }) => ({ visualBounds: { x: 100, y, w: 300, h } }))
	} as unknown as MasterBarBounds;
}

describe('staffSpan', () => {
	it('covers a staff between its lines, with a little room', () => {
		expect(staffSpan(barOf({ y: 60, h: 55 }), 1)).toEqual({
			y: 60 - CURSOR.pad,
			h: 55 + CURSOR.pad * 2
		});
	});

	it('reaches from the highest staff to the lowest', () => {
		expect(staffSpan(barOf({ y: 110, h: 55 }, { y: 40, h: 36 }), 1)).toEqual({
			y: 40 - CURSOR.pad,
			h: 125 + CURSOR.pad * 2
		});
	});

	it('leaves room in step with the zoom', () => {
		expect(staffSpan(barOf({ y: 120, h: 110 }), 2)).toEqual({
			y: 120 - CURSOR.pad * 2,
			h: 110 + CURSOR.pad * 4
		});
	});
});

describe('cursorHandler', () => {
	it('puts the bar cursor on the staff, not on the whole line', () => {
		const placed: number[][] = [];
		const barCursor = {
			setBounds: (...bounds: number[]) => placed.push(bounds)
		} as unknown as alphaTab.platform.IContainer;
		const beat = {
			barBounds: { masterBarBounds: barOf({ y: 60, h: 55 }) }
		} as unknown as BeatBounds;
		cursorHandler(() => 1).placeBarCursor(barCursor, beat);
		expect(placed).toEqual([[100, 60 - CURSOR.pad, 300, 55 + CURSOR.pad * 2]]);
	});
});
