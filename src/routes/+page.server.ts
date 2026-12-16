import { listQueryFromParams } from '#lib/query.js';
import { getLibrary } from '#lib/server/library.js';
import { countTabs, filterOptions, listTabs } from '#lib/server/tabs.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url, depends }) => {
	// Uploads, edits and deletes invalidate this to refresh the table.
	depends('app:library');
	const library = getLibrary();
	const query = listQueryFromParams(url.searchParams);
	return {
		query,
		page: listTabs(library, query),
		filters: filterOptions(library),
		libraryEmpty: countTabs(library) === 0
	};
};
