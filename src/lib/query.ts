// The library listing's URL parameters (`?q=&sort=&dir=&page=`), read on the
// server and written by the page's links.

import type { LibrarySort, SortDirection } from '#lib/types.js';

export const PAGE_SIZE = 50;

export interface ListQuery {
	/** Free text; every word must prefix-match a word of the title, artist or album. */
	q: string;
	sort: LibrarySort;
	dir: SortDirection;
	/** 1-based. */
	page: number;
	pageSize: number;
}

const SORTS: LibrarySort[] = ['title', 'artist', 'added'];

const DEFAULT_DIRECTION: Record<LibrarySort, SortDirection> = {
	title: 'asc',
	artist: 'asc',
	added: 'desc'
};

export const DEFAULT_QUERY: ListQuery = {
	q: '',
	sort: 'added',
	dir: 'desc',
	page: 1,
	pageSize: PAGE_SIZE
};

/** The direction a column sorts in when first chosen: names A-Z, newest first. */
export function defaultDirection(sort: LibrarySort): SortDirection {
	return DEFAULT_DIRECTION[sort];
}

/** Reads `q`, `sort`, `dir` and `page`, falling back to the defaults for anything invalid. */
export function listQueryFromParams(params: URLSearchParams): ListQuery {
	const sortParam = params.get('sort') as LibrarySort | null;
	const sort = sortParam && SORTS.includes(sortParam) ? sortParam : DEFAULT_QUERY.sort;
	const dirParam = params.get('dir');
	const dir = dirParam === 'asc' || dirParam === 'desc' ? dirParam : DEFAULT_DIRECTION[sort];
	const page = Number(params.get('page'));
	return {
		q: (params.get('q') ?? '').slice(0, 200),
		sort,
		dir,
		page: Number.isSafeInteger(page) && page > 0 ? page : 1,
		pageSize: PAGE_SIZE
	};
}

/** `?q=...&sort=...` for a query, leaving out what equals the defaults; "" when all do. */
export function searchString(
	query: Pick<ListQuery, 'q' | 'sort' | 'dir' | 'page'>
): '' | `?${string}` {
	const params = new URLSearchParams();
	// Kept as typed, spaces included, so the search box and the URL agree.
	if (query.q.trim()) params.set('q', query.q);
	if (query.sort !== DEFAULT_QUERY.sort) params.set('sort', query.sort);
	if (query.dir !== DEFAULT_DIRECTION[query.sort]) params.set('dir', query.dir);
	if (query.page > 1) params.set('page', String(query.page));
	const search = params.toString();
	return search ? `?${search}` : '';
}
