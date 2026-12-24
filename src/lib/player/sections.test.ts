import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { sectionsOf } from './sections';

/** A score of so many bars, some of which start a section: `{ bar: [marker, text] }`. */
const score = (bars: number, starts: Record<number, [string, string]>) => ({
	masterBars: Array.from({ length: bars }, (_, bar) => ({
		section: starts[bar] ? { marker: starts[bar][0], text: starts[bar][1] } : null
	}))
});

describe('sectionsOf', () => {
	it('runs each section up to the bar before the next, the last to the end', () => {
		const text =
			'\\section "Verse" 3.3.1 | r | \\section "Break" r | \\section "Outro" r | r | r |';
		expect(
			sectionsOf(alphaTab.importer.ScoreLoader.loadAlphaTex(text, new alphaTab.Settings()))
		).toEqual([
			{ name: 'Verse', range: { start: 0, end: 1 } },
			{ name: 'Break', range: { start: 2, end: 2 } },
			{ name: 'Outro', range: { start: 3, end: 5 } }
		]);
	});

	it('leaves out bars before the first section', () => {
		expect(sectionsOf(score(5, { 2: ['', 'Solo'] }))).toEqual([
			{ name: 'Solo', range: { start: 2, end: 4 } }
		]);
	});

	it('goes by the marker of a section without a text', () => {
		const sections = sectionsOf(score(4, { 0: ['A', ' '], 1: ['B', 'Chorus'], 3: ['', ''] }));
		expect(sections.map(({ name }) => name)).toEqual(['A', 'Chorus', 'Section']);
	});

	it('is empty for a file without sections', () => {
		expect(sectionsOf(score(8, {}))).toEqual([]);
		expect(sectionsOf(score(0, {}))).toEqual([]);
	});
});
