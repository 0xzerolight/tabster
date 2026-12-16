// Up and Down move the cursor a line of the notation up or down, to the same
// place across the page, as a text cursor moves between lines. Here is the
// geometry, on bars as alphaTab laid them out (its bounds lookup).

/** A bar on a line of the notation: its index in the score and where it is across. */
export interface LineBar {
	index: number;
	x: number;
	w: number;
}

/** Where the cursor lands: a bar, and the position across to look for a beat at. */
export interface LineTarget {
	bar: number;
	x: number;
}

/**
 * The bar on the next line up (-1) or down (1) that is below or above `x`,
 * where the cursor is now (in `bar`): the nearest bar when the line is
 * shorter, with `x` kept inside it. Null on the first line going up, the
 * last going down, or when the bar is on no line.
 */
export function lineStep(
	lines: readonly (readonly LineBar[])[],
	bar: number,
	x: number,
	direction: -1 | 1
): LineTarget | null {
	const current = lines.findIndex((line) => line.some((each) => each.index === bar));
	const target = current < 0 ? undefined : lines[current + direction];
	if (!target?.length) return null;
	const under =
		target.find((each) => x >= each.x && x < each.x + each.w) ??
		(x < target[0].x ? target[0] : target[target.length - 1]);
	return { bar: under.index, x: Math.min(Math.max(x, under.x), under.x + under.w - 1) };
}
