import { libraryQuery } from '#lib/query.js';
import { getLibrary } from '#lib/server/library.js';
import { getSavedFilters } from '#lib/server/player-state.js';
import { countTabs, filterOptions, listTabs } from '#lib/server/tabs.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url, depends }) => {
	// Uploads, edits and deletes invalidate this to refresh the table.
	depends('app:library');
	const library = getLibrary();
	const savedFilters = getSavedFilters(library);
	const query = libraryQuery(url.searchParams, savedFilters);
	return {
		query,
		savedFilters,
		page: listTabs(library, query),
		filters: filterOptions(library),
		libraryEmpty: countTabs(library) === 0
	};
};
