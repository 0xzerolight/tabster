// The library listing's URL parameters (`?q=&sort=&dir=&page=` and the
// filters), read on the server and written by the page's links.

import { isDifficulty } from '#lib/marks.js';
import { familyBySlug } from '#lib/music.js';
import type { Difficulty, LibrarySort, SortDirection } from '#lib/types.js';

export const PAGE_SIZE = 50;

/** A difficulty, or "unrated" for tabs without one. */
export type DifficultyFilter = Difficulty | 'unrated';
export type LearnedFilter = 'yes' | 'no';

/** What the library is narrowed to; each is off when empty or false. */
export interface ListFilters {
	/** An instrument family's slug ("guitar", "bass", "drums"): a tab with a track of it. */
	instrument: string;
	/** A tuning name ("Drop D"): a tab with a track in it. */
	tuning: string;
	difficulty: DifficultyFilter | '';
	/** Favourites only. */
	favourites: boolean;
	learned: LearnedFilter | '';
	/** An artist's name as the library has it: that artist's tabs. */
	artist: string;
}

export interface ListQuery extends ListFilters {
	/** Free text; every word must prefix-match a word of the title, artist or album. */
	q: string;
	sort: LibrarySort;
	dir: SortDirection;
	/** 1-based. */
	page: number;
	pageSize: number;
}

const SORTS: LibrarySort[] = ['title', 'artist', 'added', 'opened', 'difficulty'];

const DEFAULT_DIRECTION: Record<LibrarySort, SortDirection> = {
	title: 'asc',
	artist: 'asc',
	added: 'desc',
	opened: 'desc',
	difficulty: 'asc'
};

export const NO_FILTERS: ListFilters = {
	instrument: '',
	tuning: '',
	difficulty: '',
	favourites: false,
	learned: '',
	artist: ''
};

export const DEFAULT_QUERY: ListQuery = {
	q: '',
	sort: 'added',
	dir: 'desc',
	page: 1,
	pageSize: PAGE_SIZE,
	...NO_FILTERS
};

/** Longest tuning name a filter takes. */
const TUNING_MAX_LENGTH = 60;
const ARTIST_MAX_LENGTH = 200;

/** The direction a column sorts in when first chosen: names A-Z, newest first, easiest first. */
export function defaultDirection(sort: LibrarySort): SortDirection {
	return DEFAULT_DIRECTION[sort];
}

/** Whether any filter is on. */
export function hasFilters(filters: ListFilters): boolean {
	return (
		filters.instrument !== '' ||
		filters.tuning !== '' ||
		filters.difficulty !== '' ||
		filters.favourites ||
		filters.learned !== '' ||
		filters.artist !== ''
	);
}

/** Reads the parameters, falling back to the defaults for anything invalid. */
export function listQueryFromParams(params: URLSearchParams): ListQuery {
	const sortParam = params.get('sort') as LibrarySort | null;
	const sort = sortParam && SORTS.includes(sortParam) ? sortParam : DEFAULT_QUERY.sort;
	const dirParam = params.get('dir');
	const dir = dirParam === 'asc' || dirParam === 'desc' ? dirParam : DEFAULT_DIRECTION[sort];
	const page = Number(params.get('page'));
	const instrument = params.get('instrument') ?? '';
	const tuning = (params.get('tuning') ?? '').trim();
	const difficulty = params.get('difficulty');
	const learned = params.get('learned');
	const artist = (params.get('artist') ?? '').trim();
	return {
		q: (params.get('q') ?? '').slice(0, 200),
		sort,
		dir,
		page: Number.isSafeInteger(page) && page > 0 ? page : 1,
		pageSize: PAGE_SIZE,
		instrument: familyBySlug(instrument) ? instrument : '',
		tuning: tuning.length <= TUNING_MAX_LENGTH ? tuning : '',
		difficulty: difficulty === 'unrated' || isDifficulty(difficulty) ? difficulty : '',
		favourites: params.get('favourites') === 'yes',
		learned: learned === 'yes' || learned === 'no' ? learned : '',
		artist: artist.length <= ARTIST_MAX_LENGTH ? artist : ''
	};
}

/**
 * `?q=...&sort=...` for a query, leaving out what equals the defaults (and
 * filters left out); "" when all do.
 */
export function searchString(
	query: Pick<ListQuery, 'q' | 'sort' | 'dir' | 'page'> & Partial<ListFilters>
): '' | `?${string}` {
	const params = new URLSearchParams();
	// Kept as typed, spaces included, so the search box and the URL agree.
	if (query.q.trim()) params.set('q', query.q);
	if (query.instrument) params.set('instrument', query.instrument);
	if (query.tuning) params.set('tuning', query.tuning);
	if (query.difficulty) params.set('difficulty', query.difficulty);
	if (query.favourites) params.set('favourites', 'yes');
	if (query.learned) params.set('learned', query.learned);
	if (query.artist) params.set('artist', query.artist);
	if (query.sort !== DEFAULT_QUERY.sort) params.set('sort', query.sort);
	if (query.dir !== DEFAULT_DIRECTION[query.sort]) params.set('dir', query.dir);
	if (query.page > 1) params.set('page', String(query.page));
	const search = params.toString();
	return search ? `?${search}` : '';
}
