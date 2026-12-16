import { describe, expect, it } from 'vitest';
import { lineStep, type LineBar } from './lines';

/** Lines of bars 100 wide from x = 10; the first bar of the first line is wider (clef, time). */
const lines: LineBar[][] = [
	[
		{ index: 0, x: 10, w: 150 },
		{ index: 1, x: 160, w: 100 },
		{ index: 2, x: 260, w: 100 }
	],
	[
		{ index: 3, x: 10, w: 120 },
		{ index: 4, x: 130, w: 115 },
		{ index: 5, x: 245, w: 115 }
	],
	[{ index: 6, x: 10, w: 140 }]
];

describe('lineStep', () => {
	it('goes to the bar below or above the same place', () => {
		expect(lineStep(lines, 0, 20, 1)).toEqual({ bar: 3, x: 20 });
		expect(lineStep(lines, 1, 200, 1)).toEqual({ bar: 4, x: 200 });
		expect(lineStep(lines, 2, 300, 1)).toEqual({ bar: 5, x: 300 });
		expect(lineStep(lines, 4, 140, -1)).toEqual({ bar: 0, x: 140 });
		expect(lineStep(lines, 5, 270, -1)).toEqual({ bar: 2, x: 270 });
	});

	it('takes the nearest bar on a shorter line, keeping the place inside it', () => {
		expect(lineStep(lines, 5, 300, 1)).toEqual({ bar: 6, x: 149 });
		expect(lineStep(lines, 3, 5, -1)).toEqual({ bar: 0, x: 10 });
	});

	it('stays put on the first line going up and the last going down', () => {
		expect(lineStep(lines, 1, 200, -1)).toBeNull();
		expect(lineStep(lines, 6, 20, 1)).toBeNull();
		expect(lineStep([lines[0]], 0, 20, 1)).toBeNull();
		expect(lineStep(lines, 99, 20, 1)).toBeNull();
	});
});
