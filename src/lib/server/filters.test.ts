import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ListQuery } from '#lib/query.js';
import type { Tab } from '#lib/types.js';
import type { Library } from './library';
import { setMark } from './marks';
import { filterOptions, importFile, listTabs, updateTab } from './tabs';
import {
	createTestLibrary,
	fixtureBytes,
	variant,
	type Fixture,
	type TestLibrary
} from './testing';

// The fixtures' tracks: Ode to Joy has guitar and bass in E Standard and
// drums; Scarborough Fair a guitar in DADGAD and a flute; Greensleeves (no
// title, named from the file) guitar and bass in Drop D; Amazing Grace a
// guitar in E Standard.

let test: TestLibrary;
let library: Library;
/** The fixtures these tests import (the library's filters are checked against them). */
let tabs: Record<Exclude<Fixture, 'saints'>, Tab>;

async function imported(bytes: Uint8Array, filename: string): Promise<Tab> {
	const result = await importFile(library, bytes, filename);
	if (result.status !== 'imported') throw new Error(`expected an import, got ${result.status}`);
	return result.tab;
}

beforeEach(async () => {
	test = createTestLibrary();
	library = test.library;
	tabs = {
		'ode-to-joy': await imported(fixtureBytes('ode-to-joy'), 'ode.alphatex'),
		'scarborough-fair': await imported(fixtureBytes('scarborough-fair'), 'fair.alphatex'),
		greensleeves: await imported(
			fixtureBytes('greensleeves'),
			'Traditional - Greensleeves.alphatex'
		),
		'amazing-grace': await imported(fixtureBytes('amazing-grace'), 'grace.alphatex')
	};
});

afterEach(() => test.cleanup());

const titles = (query: Partial<ListQuery>) =>
	listTabs(library, { sort: 'title', dir: 'asc', ...query }).items.map((item) => item.title);

describe('library filters', () => {
	it('filter by instrument family: a tab matches when one of its tracks does', () => {
		expect(titles({ instrument: 'drums' })).toEqual(['Ode to Joy']);
		expect(titles({ instrument: 'bass' })).toEqual(['Greensleeves', 'Ode to Joy']);
		expect(titles({ instrument: 'pipe' })).toEqual(['Scarborough Fair']);
		expect(titles({ instrument: 'guitar' })).toHaveLength(4);
		expect(titles({ instrument: 'piano' })).toEqual([]);
	});

	it('list a singer as Vocals, not as the instrument that plays the part', async () => {
		const track = (name: string, program: number) =>
			`\\track "${name}" \\staff { score } \\instrument ${program}\nC4 D4 E4 F4`;
		const tab = async (title: string, tracks: string) =>
			imported(new TextEncoder().encode(`\\title "${title}"\n${tracks}`), `${title}.tex`);
		await tab('Sung', track('Lead Vocals', 65));
		await tab('Blown', track('Tenor', 66));
		await tab('Both', `${track('voice', 56)}\n${track('Tenor', 66)}`);

		const instruments = Object.fromEntries(
			listTabs(library).items.map((item) => [item.title, item.instruments])
		);
		expect(instruments).toMatchObject({
			Sung: ['Vocals'],
			Blown: ['Reed'],
			Both: ['Vocals', 'Reed']
		});
		expect(titles({ instrument: 'vocals' })).toEqual(['Both', 'Sung']);
		expect(titles({ instrument: 'reed' })).toEqual(['Blown', 'Both']);
		expect(titles({ instrument: 'brass' })).toEqual([]);
		expect(filterOptions(library).instruments.map((family) => family.name)).toEqual([
			'Guitar',
			'Bass',
			'Drums',
			'Pipe',
			'Reed',
			'Vocals'
		]);
	});

	it('filter by tuning name, ignoring case', () => {
		expect(titles({ tuning: 'DADGAD' })).toEqual(['Scarborough Fair']);
		expect(titles({ tuning: 'drop d' })).toEqual(['Greensleeves']);
		expect(titles({ tuning: 'E Standard' })).toEqual(['Amazing Grace', 'Ode to Joy']);
		expect(titles({ tuning: 'Open G' })).toEqual([]);
	});

	it('need one track with both the instrument and the tuning', () => {
		expect(titles({ instrument: 'bass', tuning: 'E Standard' })).toEqual(['Ode to Joy']);
		expect(titles({ instrument: 'bass', tuning: 'Drop D' })).toEqual(['Greensleeves']);
		expect(titles({ instrument: 'drums', tuning: 'E Standard' })).toEqual([]);
	});

	it('filter by difficulty, unrated included', () => {
		updateTab(library, tabs['ode-to-joy'].id, { difficulty: 'beginner' });
		updateTab(library, tabs['amazing-grace'].id, { difficulty: 'advanced' });
		expect(titles({ difficulty: 'beginner' })).toEqual(['Ode to Joy']);
		expect(titles({ difficulty: 'advanced' })).toEqual(['Amazing Grace']);
		expect(titles({ difficulty: 'intermediate' })).toEqual([]);
		expect(titles({ difficulty: 'unrated' })).toEqual(['Greensleeves', 'Scarborough Fair']);
	});

	it('filter by favourites and by learned or not', () => {
		setMark(library, tabs['scarborough-fair'].id, 'favourite', true);
		setMark(library, tabs['ode-to-joy'].id, 'favourite', true);
		setMark(library, tabs['ode-to-joy'].id, 'learned', true);
		expect(titles({ favourites: true })).toEqual(['Ode to Joy', 'Scarborough Fair']);
		expect(titles({ learned: 'yes' })).toEqual(['Ode to Joy']);
		expect(titles({ learned: 'no' })).toEqual([
			'Amazing Grace',
			'Greensleeves',
			'Scarborough Fair'
		]);
		expect(titles({ favourites: true, learned: 'no' })).toEqual(['Scarborough Fair']);
	});

	it('combine with search, sorting and paging', () => {
		setMark(library, tabs['greensleeves'].id, 'favourite', true);
		expect(titles({ q: 'traditional' })).toEqual(['Greensleeves', 'Scarborough Fair']);
		expect(titles({ q: 'traditional', instrument: 'bass' })).toEqual(['Greensleeves']);
		expect(titles({ q: 'traditional', favourites: true })).toEqual(['Greensleeves']);
		expect(titles({ q: 'traditional', tuning: 'DADGAD', instrument: 'drums' })).toEqual([]);

		const first = listTabs(library, {
			instrument: 'guitar',
			sort: 'title',
			dir: 'desc',
			pageSize: 3,
			page: 1
		});
		expect(first).toMatchObject({ total: 4, pageCount: 2, page: 1 });
		expect(first.items.map((item) => item.title)).toEqual([
			'Scarborough Fair',
			'Ode to Joy',
			'Greensleeves'
		]);
		const second = listTabs(library, {
			instrument: 'guitar',
			sort: 'title',
			dir: 'desc',
			pageSize: 3,
			page: 9
		});
		expect(second.page).toBe(2);
		expect(second.items.map((item) => item.title)).toEqual(['Amazing Grace']);
	});
});

describe('filterOptions', () => {
	it('offers guitar, bass and drums, the other families present, and the tunings present', () => {
		expect(filterOptions(library)).toEqual({
			instruments: [
				{ slug: 'guitar', name: 'Guitar' },
				{ slug: 'bass', name: 'Bass' },
				{ slug: 'drums', name: 'Drums' },
				{ slug: 'pipe', name: 'Pipe' }
			],
			tunings: ['DADGAD', 'Drop D', 'E Standard']
		});
	});

	it('offers guitar, bass and drums in an empty library', () => {
		const empty = createTestLibrary();
		try {
			expect(filterOptions(empty.library)).toEqual({
				instruments: [
					{ slug: 'guitar', name: 'Guitar' },
					{ slug: 'bass', name: 'Bass' },
					{ slug: 'drums', name: 'Drums' }
				],
				tunings: []
			});
		} finally {
			empty.cleanup();
		}
	});
});

describe('sorting by artist', () => {
	it('puts tabs without an artist last in both directions', async () => {
		await imported(variant('greensleeves', 'no artist'), 'Untitled.alphatex');
		const artists = (dir: 'asc' | 'desc') =>
			listTabs(library, { sort: 'artist', dir }).items.map((item) => item.artist);
		expect(artists('asc')).toEqual([
			'John Newton',
			'Ludwig van Beethoven',
			'Traditional',
			'Traditional',
			''
		]);
		expect(artists('desc')).toEqual([
			'Traditional',
			'Traditional',
			'Ludwig van Beethoven',
			'John Newton',
			''
		]);
	});
});
