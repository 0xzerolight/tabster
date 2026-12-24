// The song's sections (Intro, Verse, Solo…) as its file marks them: the bar
// each starts at, and so the bars it has.

import type { BarRange } from './loop';

export interface Section {
	name: string;
	range: BarRange;
}

/** The parts of a score this reads; alphaTab's fits. */
interface Marked {
	masterBars: readonly { section: { marker: string; text: string } | null }[];
}

/** Every section up to the bar before the next, the last one to the song's end. */
export function sectionsOf({ masterBars }: Marked): Section[] {
	const sections: Section[] = [];
	masterBars.forEach(({ section }, bar) => {
		if (section) {
			const name = section.text.trim() || section.marker.trim() || 'Section';
			sections.push({ name, range: { start: bar, end: bar } });
		} else {
			const last = sections.at(-1);
			if (last) last.range.end = bar;
		}
	});
	return sections;
}
