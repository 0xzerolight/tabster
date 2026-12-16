import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { artistTabs, listArtists } from './artists';
import type { Library } from './library';
import { importFile, updateTab } from './tabs';
import { createTestLibrary, variant, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;

beforeEach(() => {
	test = createTestLibrary();
	library = test.library;
});

afterEach(() => test.cleanup());

/** A tab named from its filename: "Artist - Title". */
function imported(artist: string, title: string): number {
	const filename = artist ? `${artist} - ${title}.alphatex` : `${title}.alphatex`;
	const result = importFile(library, variant('greensleeves', `${artist}/${title}`), filename);
	if (result.status !== 'imported') throw new Error(`expected an import, got ${result.status}`);
	return result.tab.id;
}

describe('artists', () => {
	beforeEach(() => {
		imported('Traditional', 'Greensleeves');
		imported('Traditional', 'Scarborough Fair');
		imported('Beethoven', 'Ode to Joy');
		imported('', 'Untitled');
		const lower = imported('Beethoven', 'Für Elise');
		updateTab(library, lower, { artist: 'beethoven' });
		// A slash in a filename is a folder, so this artist is set by hand.
		updateTab(library, imported('', 'Riff'), { artist: 'AC/DC' });
	});

	it('lists artists A-Z with their tab counts, ignoring case and blank artists', () => {
		expect(listArtists(library)).toEqual([
			{ name: 'AC/DC', tabCount: 1 },
			{ name: expect.stringMatching(/^beethoven$/i) as unknown, tabCount: 2 },
			{ name: 'Traditional', tabCount: 2 }
		]);
	});

	it('lists an artist’s tabs A-Z by title, whatever the case', () => {
		const titles = (name: string) => artistTabs(library, name).map((item) => item.title);
		expect(titles('Traditional')).toEqual(['Greensleeves', 'Scarborough Fair']);
		expect(titles('BEETHOVEN')).toEqual(['Für Elise', 'Ode to Joy']);
		expect(titles('AC/DC')).toEqual(['Riff']);
		expect(titles('Nobody')).toEqual([]);
		expect(titles('')).toEqual([]);
		expect(listArtists(library).some((artist) => artist.name === '')).toBe(false);
	});
});
