import { describe, expect, it } from 'vitest';
import {
	DEFAULT_QUERY,
	DEFAULT_SAVED_FILTERS,
	filterString,
	hasFilters,
	libraryQuery,
	listQueryFromParams,
	searchString
} from './query';

const parse = (search: string) => listQueryFromParams(new URLSearchParams(search));

describe('listQueryFromParams', () => {
	it('defaults to newest first, page 1', () => {
		expect(parse('')).toEqual(DEFAULT_QUERY);
	});

	it('reads valid parameters and gives each sort its own default direction', () => {
		expect(parse('q=ode&sort=title&page=3')).toMatchObject({
			q: 'ode',
			sort: 'title',
			dir: 'asc',
			page: 3
		});
		expect(parse('sort=artist&dir=desc')).toMatchObject({ sort: 'artist', dir: 'desc' });
		expect(parse('sort=opened')).toMatchObject({ sort: 'opened', dir: 'desc' });
		expect(parse('sort=difficulty')).toMatchObject({ sort: 'difficulty', dir: 'asc' });
	});

	it('ignores invalid parameters', () => {
		expect(parse('sort=tempo&dir=up&page=-2')).toEqual(DEFAULT_QUERY);
		expect(parse('page=1.5').page).toBe(1);
		expect(parse('page=abc').page).toBe(1);
	});
});

describe('searchString', () => {
	it('leaves out defaults', () => {
		expect(searchString(DEFAULT_QUERY)).toBe('');
		expect(searchString({ q: 'ode', sort: 'title', dir: 'asc', page: 1 })).toBe(
			'?q=ode&sort=title'
		);
		expect(searchString({ q: '  ', sort: 'added', dir: 'desc', page: 1 })).toBe('');
		expect(searchString({ q: '', sort: 'added', dir: 'asc', page: 2 })).toBe('?dir=asc&page=2');
	});

	it('round-trips through listQueryFromParams', () => {
		const query = { q: 'für elise', sort: 'artist' as const, dir: 'desc' as const, page: 4 };
		expect(parse(searchString(query).slice(1))).toMatchObject(query);
	});
});

describe('filters', () => {
	it('read and write instrument, tuning, difficulty, favourites and learned', () => {
		const query = parse(
			'instrument=bass&tuning=Drop+D&difficulty=advanced&favourites=yes&learned=no&q=ode&page=2'
		);
		expect(query).toMatchObject({
			instrument: 'bass',
			tuning: 'Drop D',
			difficulty: 'advanced',
			favourites: true,
			learned: 'no',
			q: 'ode',
			page: 2
		});
		expect(searchString(query)).toBe(
			'?q=ode&instrument=bass&tuning=Drop+D&difficulty=advanced&favourites=yes&learned=no&page=2'
		);
		expect(parse(searchString(query).slice(1))).toEqual(query);
		expect(parse('difficulty=unrated&learned=yes')).toMatchObject({
			difficulty: 'unrated',
			learned: 'yes'
		});
	});

	it('read and write an artist, kept as written', () => {
		const query = parse('artist=Ludwig+van+Beethoven&sort=title');
		expect(query).toMatchObject({ artist: 'Ludwig van Beethoven', sort: 'title' });
		expect(searchString(query)).toBe('?artist=Ludwig+van+Beethoven&sort=title');
		expect(hasFilters(query)).toBe(true);
		expect(parse(`artist=${'x'.repeat(201)}`).artist).toBe('');
	});

	it('drop invalid values', () => {
		expect(
			parse(`instrument=banjo&difficulty=hard&favourites=1&learned=maybe&tuning=${'x'.repeat(61)}`)
		).toEqual(DEFAULT_QUERY);
		expect(parse('instrument=synth-lead').instrument).toBe('synth-lead');
	});

	it('tell whether any is on', () => {
		expect(hasFilters(DEFAULT_QUERY)).toBe(false);
		expect(hasFilters({ ...DEFAULT_QUERY, favourites: true })).toBe(true);
		expect(hasFilters({ ...DEFAULT_QUERY, tuning: 'DADGAD' })).toBe(true);
	});
});

describe('libraryQuery', () => {
	const saved = { ...DEFAULT_SAVED_FILTERS, learned: 'no' as const };
	const open = (search: string) => libraryQuery(new URLSearchParams(search), saved);

	it('opens the bare address with the saved filters', () => {
		expect(open('')).toEqual({ ...DEFAULT_QUERY, learned: 'no' });
	});

	it('leaves an address that says what it lists as it is', () => {
		expect(open('q=ode').learned).toBe('');
		expect(open('learned=yes').learned).toBe('yes');
		expect(open('artist=Traditional').learned).toBe('');
	});

	it('shows everything once the filters are cleared', () => {
		expect(open(filterString(DEFAULT_QUERY).slice(1))).toEqual(DEFAULT_QUERY);
		expect(filterString({ ...DEFAULT_QUERY, learned: 'no' })).toBe('?learned=no');
	});
});
