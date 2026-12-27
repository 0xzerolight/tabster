import { getLibrary } from '#lib/server/library.js';
import { listMarked } from '#lib/server/marks.js';
import { listPlaylists, playlistItems } from '#lib/server/playlists.js';
import { listEdited } from '#lib/server/tabs.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ depends }) => {
	// Marks and playlist changes invalidate this.
	depends('app:my');
	const library = getLibrary();
	return {
		favourites: listMarked(library, 'favourite'),
		playlists: listPlaylists(library).map((playlist) => ({
			...playlist,
			items: playlistItems(library, playlist.id)
		})),
		learned: listMarked(library, 'learned'),
		edited: listEdited(library)
	};
};
