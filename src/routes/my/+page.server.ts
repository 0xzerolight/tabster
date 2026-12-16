import { listHistory } from '#lib/server/history.js';
import { getLibrary } from '#lib/server/library.js';
import { listMarked } from '#lib/server/marks.js';
import { listPlaylists } from '#lib/server/playlists.js';
import { listEdited } from '#lib/server/tabs.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ depends }) => {
	// Marks, playlist changes and clearing the history invalidate this.
	depends('app:my');
	const library = getLibrary();
	return {
		favourites: listMarked(library, 'favourite'),
		playlists: listPlaylists(library),
		history: listHistory(library),
		learned: listMarked(library, 'learned'),
		edited: listEdited(library)
	};
};
