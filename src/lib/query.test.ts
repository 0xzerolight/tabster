import { describe, expect, it } from 'vitest';
import { DEFAULT_QUERY, listQueryFromParams, searchString } from './query';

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
