// The bars alphaTab plays for bars marked "repeat the previous bar" (or the
// previous two): a bar with such a sign has no notes of its own.
//
// Pure (no DOM): imports alphaTab's core module, as realism.ts does.

import * as alphaTab from '@coderline/alphatab/core';

type Bar = alphaTab.model.Bar;

/** The bar whose notes a bar plays, as alphaTab's MidiFileGenerator finds it: itself, unless it has a repeat sign. */
export function playedBar(bar: Bar): Bar {
	const { None, Simple } = alphaTab.model.SimileMark;
	if (bar.simileMark === None) return bar;
	const repeated =
		bar.simileMark === Simple ? bar.previousBar : (bar.previousBar?.previousBar ?? null);
	return repeated ? playedBar(repeated) : bar;
}
